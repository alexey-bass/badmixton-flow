var { describe, it, beforeEach } = require('node:test');
var assert = require('node:assert');
var { loadApp, createMockElement } = require('./helpers');

var App = loadApp();

// Regression for the printed schedule of 4.12.2026 (21 players / 5 courts,
// 12 rounds), where three rounds came out broken after pending games were
// edited by hand:
//   R3 - a player listed in "Pauza" while also playing on K2
//   R5 - one player on K3 and K5 at once, two players in "Pauza"
//   R6 - one player on K3 and K5 at once, two players in "Pauza"
// The edit modal offers every present player as "available", including the
// ones already in another game of the same round, and saving copied them in
// without touching that other game.

function createShuffleSession(playerCount, courtCount) {
  App.Session.create('Test', 'shuffle');
  var numbers = [];
  for (var c = 1; c <= courtCount; c++) numbers.push(c);
  App.Session.initCourts(numbers);
  var ids = [];
  for (var i = 0; i < playerCount; i++) {
    var id = App.Players.add('P' + (i + 1));
    App.Players.markPresent(id);
    ids.push(id);
  }
  return ids;
}

function roundGames(round) {
  return App.state.schedule.filter(function(e) { return e.round === round; });
}

function pidsOf(entry) {
  return entry.teamA.concat(entry.teamB);
}

// The round invariant, checked independently of App.Shuffle.findRoundConflicts:
// every present player is in exactly one game of the round or on its bench,
// never both and never twice. benchSizes overrides the expected bench size
// (default 1 for 21 players on 5 courts) for the rounds it names.
function assertRoundsValid(playerIds, benchSizes) {
  var rounds = {};
  App.state.schedule.forEach(function(e) { rounds[e.round] = true; });
  Object.keys(rounds).forEach(function(key) {
    var round = Number(key);
    var label = 'round ' + (round + 1) + ': ';
    var seen = {};
    roundGames(round).forEach(function(e) {
      pidsOf(e).forEach(function(pid) {
        assert.ok(!seen[pid], label + App.state.players[pid].name + ' is on two courts at once');
        seen[pid] = true;
      });
    });
    var bench = App.Shuffle.getRoundBench(round);
    bench.forEach(function(pid) {
      assert.ok(!seen[pid], label + App.state.players[pid].name + ' is benched and playing');
    });
    var expectedBench = benchSizes && benchSizes[round] !== undefined ? benchSizes[round] : 1;
    assert.strictEqual(bench.length, expectedBench, label + 'bench size');
    assert.strictEqual(Object.keys(seen).length + bench.length, playerIds.length,
      label + 'every player is either playing or benched');
    roundGames(round).forEach(function(e) {
      assert.deepStrictEqual(e.bench.slice().sort(), bench.slice().sort(),
        label + 'all games of the round store the same bench');
    });
  });
  assert.deepStrictEqual(App.Shuffle.findRoundConflicts(), [], 'findRoundConflicts reports nothing');
}

// Open the real edit modal for a pending game and return hooks to click
// chips and press OK, without a DOM.
function openEditModal(gameId) {
  var handlers = { click: null, save: null };
  var toasts = [];
  App.UI.showModal = function(html) { document.getElementById('modalContent').innerHTML = html; };
  App.UI.hideModal = function() {};
  App.UI.renderAll = function() {};
  App.UI.showToast = function(msg) { toasts.push(msg); };
  App.UI._customSwapTarget = null;

  document.getElementById('modalContent').addEventListener = function(type, fn) { handlers.click = fn; };
  document.getElementById('btnScheduleEditSave').addEventListener = function(type, fn) { handlers.save = fn; };
  var area = document.getElementById('customSplitArea');
  area.querySelector = function() { return createMockElement(); };
  area.querySelectorAll = function() { return []; };

  App.UI._showScheduleEditModal(gameId);
  assert.ok(handlers.click && handlers.save, 'edit modal bound its handlers');

  return {
    html: document.getElementById('modalContent').innerHTML,
    toasts: toasts,
    tap: function(pid) {
      var chip = createMockElement({ dataset: { pid: pid } });
      handlers.click({ target: { closest: function() { return chip; } } });
    },
    save: function() { handlers.save(); }
  };
}

describe('Shuffle: editing a pending game keeps the round valid', function() {
  beforeEach(function() {
    localStorage.clear();
  });

  it('21 players / 5 courts / 12 rounds: generated schedule has no conflicts', function() {
    var ids = createShuffleSession(21, 5);
    App.Shuffle.generateRounds(12);
    assert.strictEqual(App.state.schedule.length, 60);
    assertRoundsValid(ids);
  });

  it('R5/R6 case: picking a player from another court of the same round trades places', function() {
    var ids = createShuffleSession(21, 5);
    App.Shuffle.generateRounds(3);
    var games = roundGames(1);
    var gameA = games[2], gameB = games[4];
    var outPid = gameA.teamB[1];
    var busyPid = gameB.teamB[0];
    var benchBefore = App.Shuffle.getRoundBench(1);

    var modal = openEditModal(gameA.id);
    assert.ok(modal.html.indexOf('data-pid="' + busyPid + '"') !== -1,
      'the modal offers players who are in another game of the round');
    modal.tap(outPid);
    modal.tap(busyPid);
    modal.save();

    assert.ok(gameA.teamB.indexOf(busyPid) !== -1, 'picked player joined the edited game');
    assert.strictEqual(pidsOf(gameB).indexOf(busyPid), -1, 'and left the game they were in');
    assert.strictEqual(gameB.teamB[0], outPid, 'replaced player took their slot');
    assert.deepStrictEqual(App.Shuffle.getRoundBench(1), benchBefore, 'bench is unchanged');
    assertRoundsValid(ids);
  });

  it('R3 case: replacing a double-booked player does not bench them', function() {
    var ids = createShuffleSession(21, 5);
    App.Shuffle.generateRounds(3);
    var games = roundGames(1);
    var gameA = games[0], gameB = games[1];
    var benchPid = gameA.bench[0];
    var dupPid = gameA.teamA[0];

    // Schedule saved by a version without the fix: dupPid sits on two courts,
    // the player they pushed out went to the bench.
    var pushedOut = gameB.teamA[0];
    gameB.teamA[0] = dupPid;
    roundGames(1).forEach(function(e) { e.bench = [benchPid, pushedOut]; });
    assert.strictEqual(App.Shuffle.findRoundConflicts().length, 1, 'conflict is detected');
    assert.deepStrictEqual(App.Shuffle.findRoundConflicts()[0],
      { round: 1, playerId: dupPid, games: 2, benched: false });

    // The coach repairs it by putting a benched player in one of the two slots
    assert.strictEqual(App.Shuffle.swapPlayer(gameA.id, dupPid, benchPid), true);

    assert.deepStrictEqual(App.Shuffle.getRoundBench(1), [pushedOut],
      'the player still on the other court is not listed in the pause');
    assertRoundsValid(ids);
  });

  it('swapPlayer with a player from another court of the round trades places', function() {
    var ids = createShuffleSession(21, 5);
    App.Shuffle.generateRounds(2);
    var games = roundGames(1);
    var outPid = games[0].teamA[0];
    var busyPid = games[3].teamA[1];

    assert.strictEqual(App.Shuffle.swapPlayer(games[0].id, outPid, busyPid), true);

    assert.strictEqual(games[0].teamA[0], busyPid);
    assert.strictEqual(games[3].teamA[1], outPid);
    assertRoundsValid(ids);
  });

  it('a benched player swapped in still replaces the outgoing one on the bench', function() {
    var ids = createShuffleSession(21, 5);
    App.Shuffle.generateRounds(2);
    var game = roundGames(1)[2];
    var benchPid = game.bench[0];
    var outPid = game.teamB[0];

    var modal = openEditModal(game.id);
    modal.tap(outPid);
    modal.tap(benchPid);
    modal.save();

    assert.deepStrictEqual(App.Shuffle.getRoundBench(1), [outPid]);
    assertRoundsValid(ids);
  });

  it('removing a player and then picking one from another court keeps everyone booked once', function() {
    var ids = createShuffleSession(21, 5);
    App.Shuffle.generateRounds(2);
    var games = roundGames(1);
    var gameA = games[1], gameB = games[2];
    var dropped = gameA.teamA[0];
    var outPid = gameA.teamB[0];
    var busyPid = gameB.teamA[0];

    var modal = openEditModal(gameA.id);
    modal.tap(dropped);
    modal.tap(dropped);          // second tap removes from the team (2v2 -> 2v1)
    modal.tap(outPid);
    modal.tap(busyPid);
    modal.save();

    assert.strictEqual(gameA.teamA.length, 1);
    assert.strictEqual(pidsOf(gameB).length, 4, 'the other game stays 2v2');
    assert.strictEqual(pidsOf(gameB).indexOf(busyPid), -1);
    assertRoundsValid(ids, { 1: 2 });
  });

  it('refuses to take a player from a game already assigned to a court', function() {
    var ids = createShuffleSession(21, 5);
    App.Shuffle.generateRounds(2);
    var games = roundGames(1);
    games[4].status = 'ready';
    var before = JSON.stringify(App.state.schedule);
    var outPid = games[0].teamA[0];
    var busyPid = games[4].teamA[0];

    var modal = openEditModal(games[0].id);
    modal.tap(outPid);
    modal.tap(busyPid);
    modal.save();

    assert.strictEqual(JSON.stringify(App.state.schedule), before, 'schedule is untouched');
    assert.deepStrictEqual(modal.toasts, [App.t('scheduleEditConflict')]);
    assert.strictEqual(App.Shuffle.swapPlayer(games[0].id, outPid, busyPid), false);
    assertRoundsValid(ids);
  });

  it('a player whose game of the round is finished may be booked again', function() {
    var ids = createShuffleSession(21, 5);
    App.Shuffle.generateRounds(2);
    var games = roundGames(0);
    games[0].status = 'finished';
    var freePid = games[0].teamA[0];
    var outPid = games[1].teamA[0];

    assert.strictEqual(App.Shuffle.swapPlayer(games[1].id, outPid, freePid), true);

    assert.ok(games[0].teamA.indexOf(freePid) !== -1, 'finished game is not rewritten');
    assert.strictEqual(games[1].teamA[0], freePid);
    assert.deepStrictEqual(App.Shuffle.findRoundConflicts(), []);
    assert.ok(App.Shuffle.getRoundBench(0).indexOf(outPid) !== -1, 'replaced player is benched');
  });

  it('printed schedule shows one paused player per round after edits', function() {
    createShuffleSession(21, 5);
    App.Shuffle.generateRounds(3);
    [0, 1, 2].forEach(function(round) {
      var games = roundGames(round);
      App.Shuffle.swapPlayer(games[0].id, games[0].teamA[0], games[4].teamB[1]);
      App.Shuffle.swapPlayer(games[2].id, games[2].teamB[0], games[2].bench[0]);
    });

    var doc = { _html: '', write: function(h) { this._html += h; }, close: function() {} };
    window.open = function() { return { document: doc, focus: function() {}, print: function() {} }; };
    App.UI.printSchedule();

    var benchCells = doc._html.match(/<td[^>]*rowspan="5"[^>]*>[^<]*#\d+[^<]*<\/td>/g) || [];
    assert.strictEqual(benchCells.length, 3, 'one bench cell per round');
    benchCells.forEach(function(cell) {
      assert.strictEqual((cell.match(/#\d+/g) || []).length, 1, 'one player in the pause: ' + cell);
    });
  });
});

// The printout of 4.12.2026 itself, by player number: [teamA, teamB] for
// courts K1..K5, then the "Pauza" column. R3, R5 and R6 are the broken rounds.
var PRINTOUT = [
  [[[18, 7], [4, 9]], [[11, 13], [20, 16]], [[5, 8], [6, 14]], [[3, 21], [1, 15]], [[17, 19], [12, 10]], [2]],
  [[[11, 19], [9, 14]], [[5, 16], [12, 3]], [[4, 6], [20, 21]], [[17, 10], [13, 18]], [[7, 8], [2, 1]], [15]],
  [[[15, 17], [11, 4]], [[21, 3], [14, 8]], [[20, 5], [1, 9]], [[7, 10], [13, 12]], [[2, 16], [6, 19]], [18, 21]],
  [[[12, 1], [13, 2]], [[18, 9], [15, 8]], [[3, 21], [10, 19]], [[17, 7], [6, 20]], [[5, 14], [16, 4]], [11]],
  [[[19, 14], [1, 18]], [[21, 16], [9, 7]], [[3, 4], [13, 6]], [[15, 5], [20, 17]], [[11, 10], [6, 2]], [8, 12]],
  [[[11, 1], [4, 18]], [[19, 8], [13, 20]], [[12, 16], [21, 3]], [[2, 7], [5, 17]], [[15, 21], [14, 10]], [9, 6]],
  [[[1, 13], [15, 11]], [[14, 21], [2, 17]], [[18, 19], [5, 6]], [[12, 16], [8, 20]], [[9, 3], [10, 4]], [7]],
  [[[12, 19], [15, 18]], [[16, 3], [21, 17]], [[2, 10], [20, 4]], [[8, 11], [7, 13]], [[5, 1], [9, 6]], [14]],
  [[[9, 21], [1, 17]], [[5, 19], [8, 3]], [[6, 7], [14, 15]], [[16, 10], [20, 11]], [[2, 4], [12, 18]], [13]],
  [[[16, 6], [10, 1]], [[13, 9], [2, 14]], [[19, 7], [17, 12]], [[11, 3], [8, 18]], [[15, 20], [5, 21]], [4]],
  [[[21, 6], [11, 18]], [[3, 13], [2, 9]], [[4, 15], [8, 16]], [[12, 20], [1, 14]], [[19, 10], [7, 5]], [17]],
  [[[9, 5], [12, 11]], [[4, 17], [1, 8]], [[16, 15], [2, 18]], [[6, 10], [21, 13]], [[7, 20], [14, 3]], [19]]
];

// Replace the schedule with the printed one. Player #n is ids[n - 1].
function loadPrintout() {
  var ids = createShuffleSession(21, 5);
  function pid(n) { return ids[n - 1]; }
  App.state.schedule = [];
  PRINTOUT.forEach(function(row, round) {
    for (var k = 0; k < 5; k++) {
      App.state.schedule.push({
        id: 'sg-r' + round + '-k' + k,
        teamA: row[k][0].map(pid),
        teamB: row[k][1].map(pid),
        round: round,
        bench: row[5].map(pid),
        status: 'pending',
        courtId: null,
        matchId: null
      });
    }
  });
  return ids;
}

function benchNumbers(ids, round) {
  return App.Shuffle.getRoundBench(round).map(function(id) { return ids.indexOf(id) + 1; });
}

describe('Shuffle: the printed schedule of 4.12.2026', function() {
  beforeEach(function() {
    localStorage.clear();
  });

  it('findRoundConflicts reports R3, R5 and R6 and nothing else', function() {
    var ids = loadPrintout();
    var found = App.Shuffle.findRoundConflicts().map(function(c) {
      return { round: c.round + 1, player: ids.indexOf(c.playerId) + 1, games: c.games, benched: c.benched };
    });
    assert.deepStrictEqual(found, [
      { round: 3, player: 21, games: 1, benched: true },
      { round: 5, player: 6, games: 2, benched: false },
      { round: 6, player: 21, games: 2, benched: false }
    ]);
  });

  it('the edit modal repairs all three rounds', function() {
    var ids = loadPrintout();
    function pid(n) { return ids[n - 1]; }

    // R3: #21 plays on K2 and is listed in the pause. Saving any game of the
    // round (here K1, which #21 is not in) drops them from the pause.
    openEditModal(roundGames(2)[0].id).save();
    assert.deepStrictEqual(benchNumbers(ids, 2), [18]);

    // R5: #6 is on K3 and K5. Give the K5 slot to #8 from the pause.
    var r5 = openEditModal(roundGames(4)[4].id);
    r5.tap(pid(6));
    r5.tap(pid(8));
    r5.save();
    assert.deepStrictEqual(benchNumbers(ids, 4), [12], '#6 still plays on K3, so is not paused');

    // R6: #21 is on K3 and K5. Give the K5 slot to #9 from the pause.
    var r6 = openEditModal(roundGames(5)[4].id);
    r6.tap(pid(21));
    r6.tap(pid(9));
    r6.save();
    assert.deepStrictEqual(benchNumbers(ids, 5), [6], '#21 still plays on K3, so is not paused');

    assertRoundsValid(ids);
  });
});
