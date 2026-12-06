/* ============================================================
   Badminton 2v2, 2v1 & 1v1 — Manager
   Main application logic (App object defined in i18n.js)
   ============================================================ */

App.VERSION = (document.querySelector('meta[name="version"]') || {}).content || 'dev';


// ============================================================
// ANALYTICS — Google Analytics event tracking
// ============================================================
App.Analytics = {
  track: function(event, params) {
    if (typeof gtag === 'function') {
      gtag('event', event, params || {});
    }
  }
};

// ============================================================
// UTILS — Helper functions
// ============================================================
App.Utils = {
  generateId: function(prefix) {
    return prefix + '_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
  },

  generateSessionId: function() {
    return 'bf-' + Math.random().toString(36).substr(2, 7);
  },

  updateUrlSession: function(sessionId) {
    if (typeof history === 'undefined' || !history.replaceState) return;
    var url = new URL(window.location.href);
    url.searchParams.set('session', sessionId);
    history.replaceState(null, '', url.toString());
  },

  formatTime: function(ms) {
    if (!ms || ms <= 0) return '0:00';
    var totalSec = Math.floor(ms / 1000);
    var min = Math.floor(totalSec / 60);
    var sec = totalSec % 60;
    return min + ':' + (sec < 10 ? '0' : '') + sec;
  },

  formatWaitMinutes: function(ms) {
    if (!ms || ms < 0) return App.t('waitNew');
    var min = Math.floor(ms / 60000);
    if (min < 1) return App.t('waitNew');
    return min + App.t('waitMin');
  },

  formatDate: function(date) {
    var d = date instanceof Date ? date : new Date(date);
    var dd = String(d.getDate()).padStart(2, '0');
    var mm = String(d.getMonth() + 1).padStart(2, '0');
    var yyyy = d.getFullYear();
    return dd + '.' + mm + '.' + yyyy;
  },

  getISODate: function(date) {
    var d = date instanceof Date ? date : new Date(date);
    return d.toISOString().split('T')[0];
  },

  formatTimestamp: function(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    return d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0');
  },

  getDeviceInfo: function() {
    var ua = navigator.userAgent || '';
    return {
      ua: ua,
      screen: screen.width + 'x' + screen.height,
      ts: Date.now()
    };
  }
};

// ============================================================
// STORAGE — localStorage + export/import
// ============================================================
App.Storage = {
  SESSION_PREFIX: 'bs_',
  SETTINGS_KEY: 'badminton_settings',
  INDEX_KEY: 'bs_index',
  LAST_KEY: 'bs_last',

  // Returns the localStorage key suffix for the current session
  _keySuffix: function() {
    if (App.state && App.state.sessionId) {
      return App.state.sessionId;
    }
    return App.state ? App.state.date : App.Utils.getISODate(new Date());
  },

  // Set when the last local save failed (shown on the Debug tab); null after
  // a successful save. The toast is shown once per failure streak (#99).
  lastSaveError: null,
  _saveErrorToasted: false,

  save: function() {
    if (!App.state) return;
    App.state.lastModified = Date.now();
    var suffix = this._keySuffix();
    var key = this.SESSION_PREFIX + suffix;
    var self = this;
    var write = function() {
      localStorage.setItem(key, JSON.stringify(App.state));
      localStorage.setItem(self.LAST_KEY, suffix);
      // Update session index
      var index = self.getIndex();
      if (index.indexOf(suffix) === -1) {
        index.unshift(suffix);
        localStorage.setItem(self.INDEX_KEY, JSON.stringify(index));
      }
    };
    try {
      write();
      this.lastSaveError = null;
      this._saveErrorToasted = false;
      return;
    } catch (e) {
      console.error('Save error:', e);
    }
    // Storage is probably full: evict old sessions and try once more
    try {
      this.pruneOldSessions(7);
      write();
      this.lastSaveError = null;
      this._saveErrorToasted = false;
      return;
    } catch (e2) {
      console.error('Save retry error:', e2);
      this.lastSaveError = { time: Date.now(), message: String((e2 && e2.message) || e2) };
      if (!this._saveErrorToasted && App.UI && typeof App.UI.showToast === 'function') {
        this._saveErrorToasted = true;
        App.UI.showToast(App.t('saveFailed'));
      }
    }
  },

  load: function(identifier) {
    var key = this.SESSION_PREFIX + (identifier || App.Utils.getISODate(new Date()));
    var data = localStorage.getItem(key);
    if (data) {
      try {
        var parsed = JSON.parse(data);
        return this._ensureState(parsed);
      } catch (e) {
        console.error('Load error:', e);
      }
    }
    return null;
  },

  // Ensure all required state fields exist (migration/corruption safety)
  // Schedule entries carry the round they belong to and that round's bench.
  // Older sessions (and entries written by older clients) lack both, so
  // reconstruct them: walk the schedule in order and start a new round when
  // a player would repeat or the round already holds one game per court.
  _ensureScheduleRounds: function(state) {
    var courtCount = Object.values(state.courts || {}).filter(function(c) { return c.active; }).length || 1;
    var presentIds = Object.values(state.players || {}).filter(function(p) { return p.present; }).map(function(p) { return p.id; });
    // Keys come from synced data, so use prototype-less maps (no __proto__ pollution)
    var current = -1, seen = Object.create(null), count = 0;
    state.schedule.forEach(function(e) {
      if (!Array.isArray(e.teamA)) e.teamA = [];
      if (!Array.isArray(e.teamB)) e.teamB = [];
      var pids = e.teamA.concat(e.teamB);
      if (typeof e.round === 'number') {
        if (e.round !== current) { current = e.round; seen = Object.create(null); count = 0; }
      } else {
        var clash = pids.some(function(pid) { return seen[pid]; });
        if (current === -1 || clash || count >= courtCount) { current++; seen = Object.create(null); count = 0; }
        e.round = current;
      }
      pids.forEach(function(pid) { seen[pid] = true; });
      count++;
    });
    var roundPlayers = Object.create(null);
    state.schedule.forEach(function(e) {
      var set = roundPlayers[e.round] || (roundPlayers[e.round] = Object.create(null));
      e.teamA.concat(e.teamB).forEach(function(pid) { set[pid] = true; });
    });
    state.schedule.forEach(function(e) {
      if (!Array.isArray(e.bench)) {
        e.bench = presentIds.filter(function(pid) { return !roundPlayers[e.round][pid]; });
      }
    });
  },

  _ensureState: function(state) {
    if (!state || typeof state !== 'object') return null;
    if (!state.players || typeof state.players !== 'object') state.players = {};
    if (!Array.isArray(state.waitingQueue)) state.waitingQueue = [];
    if (!state.courts || typeof state.courts !== 'object') state.courts = {};
    if (!state.matches || typeof state.matches !== 'object') state.matches = {};
    if (!state.settings || typeof state.settings !== 'object') {
      state.settings = { syncEnabled: false };
    }
    // Migrate: promote syncSessionId to sessionId, then remove from settings
    if (state.settings.syncSessionId) {
      if (!state.sessionId) state.sessionId = state.settings.syncSessionId;
      delete state.settings.syncSessionId;
    }
    if (state.settings.locked === undefined) state.settings.locked = false;
    if (state.settings.autoLockTime === undefined) state.settings.autoLockTime = null;
    if (state.settings.clearQueueOnLock === undefined) state.settings.clearQueueOnLock = false;
    if (state.settings.showResults === undefined) state.settings.showResults = true;
    if (state.settings.resultsLimit === undefined) state.settings.resultsLimit = null;
    if (!state.nextPlayerNumber) state.nextPlayerNumber = 1;
    if (!state.date) state.date = App.Utils.getISODate(new Date());
    if (state.name === undefined) state.name = '';
    if (state.isAdmin === undefined) state.isAdmin = true;
    if (!state.sessionId) state.sessionId = App.Utils.generateSessionId();
    if (!state.mode) state.mode = 'queue';
    if (!Array.isArray(state.schedule)) state.schedule = [];
    App.Storage._ensureScheduleRounds(state);
    // Ensure player fields (migration)
    Object.values(state.players).forEach(function(p) {
      if (!p.partnerHistory) p.partnerHistory = {};
      if (!p.opponentHistory) p.opponentHistory = {};
      if (p.wins === undefined) p.wins = 0;
      if (p.losses === undefined) p.losses = 0;
      if (p.pointsScored === undefined) p.pointsScored = 0;
      if (p.pointsConceded === undefined) p.pointsConceded = 0;
      if (p.totalWaitTime === undefined) p.totalWaitTime = 0;
      if (p.waitCount === undefined) p.waitCount = 0;
      // Migrate wishedPartner (single) → wishedPartners (array)
      if (!Array.isArray(p.wishedPartners)) {
        if (p.wishedPartner) {
          p.wishedPartners = [p.wishedPartner];
        } else {
          p.wishedPartners = [];
        }
      }
      if (!Array.isArray(p.wishesFulfilled)) {
        p.wishesFulfilled = p.wishFulfilled && p.wishedPartner ? [p.wishedPartner] : [];
      }
      delete p.wishedPartner;
      delete p.wishFulfilled;
    });
    return state;
  },

  getIndex: function() {
    try {
      return JSON.parse(localStorage.getItem(this.INDEX_KEY)) || [];
    } catch (e) {
      return [];
    }
  },

  // Iterate bs_<id> entries (skipping the active session and metadata keys)
  // and delete any for which `predicate(parsedState)` returns true. Corrupt
  // entries are skipped, not deleted. Rewrites bs_index after deletions.
  // Returns the number deleted.
  _pruneSessions: function(predicate, keepSessionId) {
    var keep = keepSessionId || (App.state && App.state.sessionId) || null;
    var prefix = this.SESSION_PREFIX;
    var prefixLen = prefix.length;
    var indexKey = this.INDEX_KEY;
    var lastKey = this.LAST_KEY;

    // Snapshot keys first — removeItem during iteration shifts indices.
    var keys = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf(prefix) === 0 && k !== indexKey && k !== lastKey) {
        keys.push(k);
      }
    }

    var deleted = 0;
    for (var j = 0; j < keys.length; j++) {
      var key = keys[j];
      var suffix = key.substring(prefixLen);
      if (keep && suffix === keep) continue;
      var raw = localStorage.getItem(key);
      if (!raw) continue;
      var parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (e) {
        // Corrupt entry — leave for manual cleanup rather than silently drop.
        continue;
      }
      if (predicate(parsed)) {
        localStorage.removeItem(key);
        deleted++;
      }
    }

    if (deleted > 0) {
      var index = this.getIndex();
      var pruned = index.filter(function(suffix) {
        return localStorage.getItem(prefix + suffix) !== null;
      });
      if (pruned.length !== index.length) {
        try {
          localStorage.setItem(indexKey, JSON.stringify(pruned));
        } catch (e) {
          console.error('Index update error:', e);
        }
      }
    }

    return deleted;
  },

  // Delete bs_<id> entries older than maxAgeDays. Active session is always
  // kept. Old sessions still live on Firebase if they were synced — this is
  // a local-cache eviction, not data loss. Returns the number deleted.
  pruneOldSessions: function(maxAgeDays, keepSessionId) {
    var cutoff = Date.now() - (maxAgeDays * 24 * 60 * 60 * 1000);
    return this._pruneSessions(function(parsed) {
      var ts = null;
      if (typeof parsed.lastModified === 'number') {
        ts = parsed.lastModified;
      } else if (typeof parsed.date === 'string') {
        var t = Date.parse(parsed.date);
        if (!isNaN(t)) ts = t;
      }
      return ts !== null && ts < cutoff;
    }, keepSessionId);
  },

  // Delete bs_<id> entries that have no players, matches, or schedule —
  // shells created on page load that never had any data added. Active
  // session is always kept. Returns the number deleted.
  pruneEmptySessions: function(keepSessionId) {
    return this._pruneSessions(function(parsed) {
      var hasPlayers = parsed.players && Object.keys(parsed.players).length > 0;
      var hasMatches = parsed.matches && Object.keys(parsed.matches).length > 0;
      var hasSchedule = Array.isArray(parsed.schedule) && parsed.schedule.length > 0;
      return !hasPlayers && !hasMatches && !hasSchedule;
    }, keepSessionId);
  },

  getSettings: function() {
    try {
      return JSON.parse(localStorage.getItem(this.SETTINGS_KEY)) || {};
    } catch (e) {
      return {};
    }
  },

  saveSettings: function(settings) {
    localStorage.setItem(this.SETTINGS_KEY, JSON.stringify(settings));
  },

  exportJSON: function() {
    var blob = new Blob([JSON.stringify(App.state, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = App.Storage.SESSION_PREFIX + App.Storage._keySuffix() + '.json';
    a.click();
    URL.revokeObjectURL(url);
    App.Analytics.track('export_data');
    App.UI.showToast(App.t('exportDone'));
  },

  importJSON: function(file) {
    var reader = new FileReader();
    reader.onload = function(e) {
      try {
        var data = JSON.parse(e.target.result);
        if (data && data.version && data.players && data.courts) {
          // Exports from older versions lack newer fields — migrate like a load (#74)
          App.state = App.Storage._ensureState(data);
          App.save();
          App.UI.renderAll();
          App.Analytics.track('import_data');
          App.UI.showToast(App.t('importDone'));
        } else {
          App.UI.showToast(App.t('invalidFile'));
        }
      } catch (err) {
        App.UI.showToast(App.t('fileReadError'));
      }
    };
    reader.readAsText(file);
  }
};

// ============================================================
// SESSION — Session management
// ============================================================
App.Session = {
  create: function(name, mode) {
    var today = new Date();
    var dateStr = App.Utils.getISODate(today);

    App.state = {
      version: 1,
      sessionId: App.Utils.generateSessionId(),
      date: dateStr,
      name: name || '',
      mode: mode || 'queue',
      players: {},
      waitingQueue: [],
      courts: {},
      matches: {},
      schedule: [],
      settings: {
        syncEnabled: false,
        locked: false,
        autoLockTime: null,
        clearQueueOnLock: false,
        showResults: true,
        resultsLimit: null
      },
      creatorInfo: App.Utils.getDeviceInfo(),
      nextPlayerNumber: 1,
      lastModified: Date.now(),
      isAdmin: true // session creator is admin
    };

    App.save();
    return App.state;
  },

  resetToday: function() {
    // Reset day stats but keep players
    var players = App.state.players;
    Object.keys(players).forEach(function(id) {
      players[id].present = false;
      players[id].gamesPlayed = 0;
      players[id].lastGameEndTime = 0;
      players[id].queueEntryTime = 0;
      players[id].partnerHistory = {};
      players[id].opponentHistory = {};
      players[id].wishesFulfilled = [];
      players[id].number = 0;
      // Results and wait stats belong to the day too (#71)
      players[id].wins = 0;
      players[id].losses = 0;
      players[id].pointsScored = 0;
      players[id].pointsConceded = 0;
      players[id].totalWaitTime = 0;
      players[id].waitCount = 0;
    });
    App.state.waitingQueue = [];
    App.state.matches = {};
    App.state.schedule = [];
    App.state.nextPlayerNumber = 1;

    // Reset courts
    Object.keys(App.state.courts).forEach(function(id) {
      App.state.courts[id].occupied = false;
      App.state.courts[id].currentMatch = null;
      App.state.courts[id].gameStartTime = null;
    });

    App.save();
    App.UI.renderAll();
    App.UI.showToast(App.t('dayReset'));
  },

  // Returns false (and changes nothing) when a court with a game in progress
  // would be dropped: its players would stay 'on court' forever with no court
  // to finish or cancel the game on (#65).
  initCourts: function(numbers) {
    var keep = {};
    numbers.forEach(function(num) { keep['c_' + num] = true; });
    var blocked = Object.values(App.state.courts).some(function(c) { return c.occupied && !keep[c.id]; });
    if (blocked) return false;

    var newCourts = {};
    numbers.forEach(function(num) {
      var id = 'c_' + num;
      // Preserve existing court if it exists
      if (App.state.courts[id]) {
        newCourts[id] = App.state.courts[id];
        newCourts[id].displayNumber = num;
      } else {
        newCourts[id] = {
          id: id,
          displayNumber: num,
          active: true,
          occupied: false,
          currentMatch: null,
          gameStartTime: null
        };
      }
    });
    App.state.courts = newCourts;
    App.save();
    return true;
  }
};

// ============================================================
// LOCK — Session lock/unlock, auto-lock timer
// ============================================================
App.Lock = {
  isLocked: function() {
    return App.state && App.state.settings.locked === true;
  },

  // View-only (#108): a device that joined someone else's session (viewer
  // role, its changes never push) is always read-only; otherwise the
  // per-device flag (Session tab checkbox or ?view=1) applies in player mode.
  // Admin mode is behind the password, so it lifts the local flag.
  isViewOnly: function() {
    if (App.state && App.state.isAdmin === false) return true;
    return localStorage.getItem('badminton_viewonly') === '1' &&
      localStorage.getItem('badminton_mode') !== 'admin';
  },

  // Lock or view-only: no mutations from this device right now
  isReadOnly: function() {
    return this.isLocked() || this.isViewOnly();
  },

  lock: function() {
    App.state.settings.locked = true;
    if (App.state.settings.clearQueueOnLock) {
      App.state.waitingQueue = [];
    }
    App.save();
    App.UI.applyLockState();
    if (App.state.settings.clearQueueOnLock) App.UI.renderAll();
    App.UI.showToast(App.t('sessionLocked'));
    App.Analytics.track('session_lock');
  },

  unlock: function() {
    App.state.settings.locked = false;
    // A fired auto-lock is spent. Otherwise App.save() → checkAutoLock() would
    // re-lock in the same tick because the clock is still past the set time (#64).
    if (this._autoLockDue()) {
      App.state.settings.autoLockTime = null;
      if (App.UI.renderDashboard) App.UI.renderDashboard();
    }
    App.save();
    App.UI.applyLockState();
    App.UI.showToast(App.t('sessionUnlocked'));
    App.Analytics.track('session_unlock');
  },

  // True when an auto-lock time is set and the clock has reached it
  _autoLockDue: function() {
    if (!App.state) return false;
    var autoTime = App.state.settings.autoLockTime;
    if (!autoTime) return false;
    var parts = autoTime.split(':');
    var lockMinutes = parseInt(parts[0]) * 60 + parseInt(parts[1]);
    var now = new Date();
    var nowMinutes = now.getHours() * 60 + now.getMinutes();
    return nowMinutes >= lockMinutes;
  },

  checkAutoLock: function() {
    if (!App.state || App.state.settings.locked) return;
    if (this._autoLockDue()) {
      App.state.settings.locked = true;
      if (App.state.settings.clearQueueOnLock) {
        App.state.waitingQueue = [];
      }
      App.save();
      App.UI.applyLockState();
      if (App.state.settings.clearQueueOnLock) App.UI.renderAll();
      App.UI.showToast(App.t('sessionAutoLocked'));
      App.Analytics.track('session_auto_lock');
    }
  }
};

// ============================================================
// PLAYERS — Player management
// ============================================================
App.Players = {
  // Canonical form of a typed name: trimmed, runs of whitespace collapsed.
  // Used for storage and for duplicate checks so 'Ola  Z' and 'Ola Z' are
  // the same player (#101).
  normalizeName: function(name) {
    return String(name || '').replace(/\s+/g, ' ').trim();
  },

  add: function(name) {
    name = this.normalizeName(name);
    if (!name) return null;

    var id = App.Utils.generateId('p');
    App.state.players[id] = {
      id: id,
      number: 0, // number assigned on mark present
      name: name,
      present: false,
      gamesPlayed: 0,
      lastGameEndTime: 0,
      queueEntryTime: 0,
      partnerHistory: {},
      opponentHistory: {},
      wishedPartners: [],
      wishesFulfilled: [],
      wins: 0,
      losses: 0,
      pointsScored: 0,
      pointsConceded: 0,
      totalWaitTime: 0,
      waitCount: 0
    };

    App.save();
    return id;
  },

  remove: function(playerId) {
    // Remove from queue
    App.Queue.remove(playerId);
    // Cannot delete if on court
    if (this.isOnCourt(playerId)) {
      App.UI.showToast(App.t('cantDeletePlaying'));
      return false;
    }
    // Take the player out of pending/ready games first (downgrade or drop) (#69)
    if (App.Shuffle.isShuffleMode()) App.Shuffle.handlePlayerAbsent(playerId);
    delete App.state.players[playerId];
    // Remove wishes targeting this player
    Object.values(App.state.players).forEach(function(p) {
      var idx = p.wishedPartners.indexOf(playerId);
      if (idx !== -1) {
        p.wishedPartners.splice(idx, 1);
        var fi = p.wishesFulfilled.indexOf(playerId);
        if (fi !== -1) p.wishesFulfilled.splice(fi, 1);
      }
    });
    App.save();
    return true;
  },

  removeAll: function() {
    var ids = Object.keys(App.state.players);
    var removed = 0;
    var shuffle = App.Shuffle.isShuffleMode();
    ids.forEach(function(id) {
      if (!App.Players.isOnCourt(id)) {
        App.Queue.remove(id);
        if (shuffle) App.Shuffle.handlePlayerAbsent(id);
        delete App.state.players[id];
        removed++;
      }
    });
    // Clean up wishes targeting removed players
    Object.values(App.state.players).forEach(function(p) {
      p.wishedPartners = p.wishedPartners.filter(function(wid) { return !!App.state.players[wid]; });
      p.wishesFulfilled = p.wishesFulfilled.filter(function(wid) { return !!App.state.players[wid]; });
    });
    if (removed > 0) App.save();
    return removed;
  },

  markPresent: function(playerId) {
    var p = App.state.players[playerId];
    if (!p) return;
    if (p.present) return; // already marked

    p.present = true;
    p.number = App.state.nextPlayerNumber++;
    p.queueEntryTime = Date.now();

    // In shuffle mode: don't add to queue, player is just available
    if (!App.Shuffle.isShuffleMode()) {
      App.Queue.add(playerId);
    }
    App.save();
  },

  markAbsent: function(playerId) {
    var p = App.state.players[playerId];
    if (!p) return;
    if (this.isOnCourt(playerId)) {
      App.UI.showToast(App.t('playerOnCourt'));
      return;
    }
    p.present = false;

    if (App.Shuffle.isShuffleMode()) {
      // Downgrade/remove affected pending games
      var affected = App.Shuffle.handlePlayerAbsent(playerId);
      if (affected > 0) {
        App.UI.showToast(App.t('gamesAffected').replace('{n}', affected));
      }
    } else {
      App.Queue.remove(playerId);
    }
    App.save();
  },

  setWish: function(playerId, partnerId) {
    var p = App.state.players[playerId];
    if (!p) return;
    if (!Array.isArray(p.wishedPartners)) p.wishedPartners = [];
    if (!Array.isArray(p.wishesFulfilled)) p.wishesFulfilled = [];
    if (!partnerId) {
      // Clear all wishes
      p.wishedPartners = [];
      p.wishesFulfilled = [];
    } else {
      var idx = p.wishedPartners.indexOf(partnerId);
      if (idx !== -1) {
        // Remove wish (toggle off)
        p.wishedPartners.splice(idx, 1);
        var fi = p.wishesFulfilled.indexOf(partnerId);
        if (fi !== -1) p.wishesFulfilled.splice(fi, 1);
      } else {
        // Add wish
        p.wishedPartners.push(partnerId);
      }
    }
    App.save();
  },

  rename: function(playerId, newName) {
    newName = this.normalizeName(newName);
    if (!newName) return false;
    var p = App.state.players[playerId];
    if (!p) return false;
    p.name = newName;
    App.save();
    return true;
  },

  renumber: function() {
    var players = Object.values(App.state.players);
    var present = players.filter(function(p) { return p.present; }).sort(function(a, b) {
      return a.number - b.number;
    });
    // Reset absent players' numbers
    players.forEach(function(p) {
      if (!p.present) p.number = 0;
    });
    // Renumber present players sequentially
    var num = 1;
    present.forEach(function(p) {
      p.number = num++;
    });
    App.state.nextPlayerNumber = num;
    App.save();
  },

  isOnCourt: function(playerId) {
    var matches = App.state.matches;
    return Object.values(matches).some(function(m) {
      return m.status === 'playing' &&
        (m.teamA.indexOf(playerId) !== -1 || m.teamB.indexOf(playerId) !== -1);
    });
  },

  getCourtId: function(playerId) {
    var matches = App.state.matches;
    var match = Object.values(matches).find(function(m) {
      return m.status === 'playing' &&
        (m.teamA.indexOf(playerId) !== -1 || m.teamB.indexOf(playerId) !== -1);
    });
    return match ? match.courtId : null;
  },

  getStatus: function(playerId) {
    var p = App.state.players[playerId];
    if (!p || !p.present) return 'absent';
    if (this.isOnCourt(playerId)) return 'playing';
    if (App.state.waitingQueue.indexOf(playerId) !== -1) return 'waiting';
    return 'present';
  },

  getPresent: function() {
    return Object.values(App.state.players).filter(function(p) { return p.present; });
  },

  getSorted: function() {
    return Object.values(App.state.players).sort(function(a, b) {
      // Present players first, then by number
      if (a.present !== b.present) return a.present ? -1 : 1;
      if (a.number && b.number) return a.number - b.number;
      return a.name.localeCompare(b.name);
    });
  }
};

// ============================================================
// QUEUE — Queue management
// ============================================================
App.Queue = {
  add: function(playerId) {
    if (App.state.waitingQueue.indexOf(playerId) !== -1) return; // already in queue
    if (App.Players.isOnCourt(playerId)) return; // on court
    var p = App.state.players[playerId];
    if (p) p.queueEntryTime = Date.now();

    // New players (0 games) are inserted after other zero-games players
    // but before anyone who has already played
    if (p && p.gamesPlayed === 0) {
      var insertAt = this._findNewPlayerInsertIndex();
      App.state.waitingQueue.splice(insertAt, 0, playerId);
    } else {
      App.state.waitingQueue.push(playerId);
    }
  },

  _findNewPlayerInsertIndex: function() {
    var queue = App.state.waitingQueue;
    for (var i = 0; i < queue.length; i++) {
      var p = App.state.players[queue[i]];
      if (p && p.gamesPlayed > 0) return i;
    }
    return queue.length;
  },

  remove: function(playerId) {
    var idx = App.state.waitingQueue.indexOf(playerId);
    if (idx !== -1) {
      App.state.waitingQueue.splice(idx, 1);
    }
  },

  move: function(playerId, newIndex) {
    this.remove(playerId);
    if (newIndex < 0) newIndex = 0;
    if (newIndex > App.state.waitingQueue.length) newIndex = App.state.waitingQueue.length;
    App.state.waitingQueue.splice(newIndex, 0, playerId);
    App.save();
  },

  moveToEnd: function(playerId) {
    this.remove(playerId);
    App.state.waitingQueue.push(playerId);
    App.save();
  },

  addMultipleToEnd: function(playerIds) {
    var self = this;
    playerIds.forEach(function(id) {
      self.remove(id); // remove if already present
    });
    playerIds.forEach(function(id) {
      App.state.waitingQueue.push(id);
      var p = App.state.players[id];
      if (p) p.queueEntryTime = Date.now();
    });
  },

  getPosition: function(playerId) {
    return App.state.waitingQueue.indexOf(playerId);
  }
};

// ============================================================
// COURTS — Court and game management
// ============================================================
App.Courts = {
  startGame: function(courtId, teamA, teamB) {
    var court = App.state.courts[courtId];
    if (!court) return null;
    if (court.occupied) {
      App.UI.showToast(App.t('courtOccupied'));
      return null;
    }

    // Validate team sizes (1-2 per team, 2-4 total, all unique)
    var allPlayers = teamA.concat(teamB);
    var unique = new Set(allPlayers);
    if (teamA.length < 1 || teamA.length > 2 || teamB.length < 1 || teamB.length > 2) return null;
    if (unique.size !== allPlayers.length || allPlayers.length < 2) {
      App.UI.showToast(App.t('playersDuplicate'));
      return null;
    }
    // Every id must be a real player (a deleted player can linger in synced
    // or hand-edited schedule data) (#69)
    for (var u = 0; u < allPlayers.length; u++) {
      if (!App.state.players[allPlayers[u]]) {
        App.UI.showToast(App.t('playerUnknown'));
        return null;
      }
    }

    // Check none of them are already on court
    for (var i = 0; i < allPlayers.length; i++) {
      if (App.Players.isOnCourt(allPlayers[i])) {
        var pName = App.state.players[allPlayers[i]].name;
        App.UI.showToast(pName + App.t('alreadyOnCourt'));
        return null;
      }
    }

    // Accumulate wait time before removing from queue. Remember what was
    // added so a cancel can give it back, and clear the entry time so a
    // restart or the next shuffle game does not count the same wait again (#73).
    var now = Date.now();
    var waitBefore = {};
    allPlayers.forEach(function(pid) {
      var p = App.state.players[pid];
      if (p && p.queueEntryTime) {
        var waited = Math.max(0, now - p.queueEntryTime);
        p.totalWaitTime = (p.totalWaitTime || 0) + waited;
        p.waitCount = (p.waitCount || 0) + 1;
        waitBefore[pid] = waited;
        p.queueEntryTime = 0;
      }
    });

    // Remove all 4 from queue
    allPlayers.forEach(function(pid) {
      App.Queue.remove(pid);
    });

    // Create match
    var matchId = App.Utils.generateId('m');
    App.state.matches[matchId] = {
      id: matchId,
      startTime: now,
      endTime: null,
      courtId: courtId,
      teamA: teamA,
      teamB: teamB,
      score: null,
      status: 'playing',
      waitBefore: waitBefore
    };

    court.occupied = true;
    court.currentMatch = matchId;
    court.gameStartTime = now;

    // In shuffle mode: update schedule entry
    if (App.Shuffle.isShuffleMode()) {
      var schEntry = App.state.schedule.find(function(e) {
        return e.courtId === courtId && e.status === 'ready';
      });
      if (schEntry) {
        schEntry.status = 'playing';
        schEntry.matchId = matchId;
      }
    }

    App.save();
    App.UI.showToast(App.t('gameStartedOn') + court.displayNumber);
    return matchId;
  },

  finishGame: function(courtId, score, winner) {
    var court = App.state.courts[courtId];
    if (!court || !court.currentMatch) {
      App.UI.showToast(App.t('noActiveGame'));
      return;
    }

    var match = App.state.matches[court.currentMatch];
    if (!match || match.status !== 'playing') return;

    match.status = 'finished';
    match.endTime = Date.now();
    match.winner = winner || null; // 'teamA' | 'teamB' | 'draw' | null

    // Update player stats
    var allPlayers = match.teamA.concat(match.teamB);
    allPlayers.forEach(function(pid) {
      var p = App.state.players[pid];
      if (!p) return;
      p.gamesPlayed++;
      p.lastGameEndTime = match.endTime;
    });

    // Determine winners/losers from score or declared winner
    var result = App.Courts._matchResult(match, score, winner);
    // Store the score only when it parsed, in canonical "N-M" form
    match.score = result.scoreA !== null ? result.scoreA + '-' + result.scoreB : null;

    // Points count whenever a score was entered, draws included (#72)
    if (result.scoreA !== null) {
      App.Courts._applyPoints(match.teamA, result.scoreA, result.scoreB, +1);
      App.Courts._applyPoints(match.teamB, result.scoreB, result.scoreA, +1);
    }
    if (result.winnersTeam) {
      result.winnersTeam.forEach(function(pid) {
        var p = App.state.players[pid];
        if (p) p.wins = (p.wins || 0) + 1;
      });
      result.losersTeam.forEach(function(pid) {
        var p = App.state.players[pid];
        if (p) p.losses = (p.losses || 0) + 1;
      });
    }

    // Update partner and opponent history
    [match.teamA, match.teamB].forEach(function(team) {
      if (team.length === 2) App.Courts._updatePairStats(team[0], team[1], 'partner');
    });
    match.teamA.forEach(function(pa) {
      match.teamB.forEach(function(pb) {
        App.Courts._updatePairStats(pa, pb, 'opponent');
      });
    });

    // Check "play together" wishes
    this._checkWishes(match.teamA);
    this._checkWishes(match.teamB);

    // Free up the court
    court.occupied = false;
    court.currentMatch = null;
    court.gameStartTime = null;

    if (App.Shuffle.isShuffleMode()) {
      // Update schedule entry status
      var schEntry = App.state.schedule.find(function(e) { return e.matchId === match.id; });
      if (schEntry) schEntry.status = 'finished';
      // Nobody re-enters a queue in shuffle mode: the wait for the next game
      // starts now, not at arrival (#73)
      allPlayers.forEach(function(pid) {
        var p = App.state.players[pid];
        if (p) p.queueEntryTime = match.endTime;
      });
      // Auto-assign next game to this court
      App.Shuffle.assignNextToCourt(courtId);
    } else {
      // Queue mode: players go to end of queue
      App.Queue.addMultipleToEnd(allPlayers);
    }

    App.save();
    App.UI.showToast(App.t('gameFinishedOn') + court.displayNumber + App.t('gameFinishedSuffix'));
  },

  cancelGame: function(courtId) {
    var court = App.state.courts[courtId];
    if (!court || !court.currentMatch) return;

    var match = App.state.matches[court.currentMatch];
    if (!match) return;

    match.status = 'cancelled';
    match.endTime = Date.now();

    // The game did not happen: give back the wait that startGame counted and
    // resume the original wait, so a restart does not count it twice (#73)
    var waitBefore = match.waitBefore || {};
    match.teamA.concat(match.teamB).forEach(function(pid) {
      var p = App.state.players[pid];
      if (!p) return;
      if (waitBefore[pid] !== undefined) {
        p.totalWaitTime = Math.max(0, (p.totalWaitTime || 0) - waitBefore[pid]);
        p.waitCount = Math.max(0, (p.waitCount || 0) - 1);
        p.queueEntryTime = match.startTime - waitBefore[pid];
      } else if (!p.queueEntryTime) {
        p.queueEntryTime = match.startTime;
      }
    });

    if (App.Shuffle.isShuffleMode()) {
      // Revert schedule entry to pending
      var schEntry = App.state.schedule.find(function(e) { return e.matchId === match.id; });
      if (schEntry) {
        schEntry.status = 'pending';
        schEntry.courtId = null;
        schEntry.matchId = null;
      }
    } else {
      // Return players to front of queue
      var allPlayers = match.teamA.concat(match.teamB);
      allPlayers.reverse().forEach(function(pid) {
        App.Queue.remove(pid);
        App.state.waitingQueue.unshift(pid);
      });
    }

    court.occupied = false;
    court.currentMatch = null;
    court.gameStartTime = null;

    App.save();
    App.UI.showToast(App.t('gameCancelled'));
  },

  // Parse a finished match into winners/losers and numeric scores.
  // A score wins over a declared winner; an equal score is a draw with points.
  _matchResult: function(match, score, winner) {
    var r = { winnersTeam: null, losersTeam: null, scoreA: null, scoreB: null };
    // Only "N-M" with non-negative integers is a score; anything else (e.g.
    // "-5-3" typed into a number input) is ignored so a declared winner still
    // counts and no phantom trophy is shown (#92)
    if (score && /^\s*\d+\s*[-:]\s*\d+\s*$/.test(String(score))) {
      var parts = String(score).split(/[-:]/).map(function(s) { return parseInt(s.trim(), 10); });
      if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
        r.scoreA = parts[0];
        r.scoreB = parts[1];
        if (r.scoreA !== r.scoreB) {
          r.winnersTeam = r.scoreA > r.scoreB ? match.teamA : match.teamB;
          r.losersTeam = r.scoreA > r.scoreB ? match.teamB : match.teamA;
        }
      }
    } else if (winner === 'teamA') {
      r.winnersTeam = match.teamA;
      r.losersTeam = match.teamB;
    } else if (winner === 'teamB') {
      r.winnersTeam = match.teamB;
      r.losersTeam = match.teamA;
    }
    return r;
  },

  // Add (sign +1) or remove (sign -1) a team's points for one match
  _applyPoints: function(team, scored, conceded, sign) {
    team.forEach(function(pid) {
      var p = App.state.players[pid];
      if (!p) return;
      p.pointsScored = Math.max(0, (p.pointsScored || 0) + sign * scored);
      p.pointsConceded = Math.max(0, (p.pointsConceded || 0) + sign * conceded);
    });
  },

  _updatePairStats: function(id1, id2, type) {
    var p1 = App.state.players[id1];
    var p2 = App.state.players[id2];
    if (!p1 || !p2) return;

    if (type === 'partner') {
      if (!p1.partnerHistory) p1.partnerHistory = {};
      if (!p2.partnerHistory) p2.partnerHistory = {};
      p1.partnerHistory[id2] = (p1.partnerHistory[id2] || 0) + 1;
      p2.partnerHistory[id1] = (p2.partnerHistory[id1] || 0) + 1;
    } else {
      if (!p1.opponentHistory) p1.opponentHistory = {};
      if (!p2.opponentHistory) p2.opponentHistory = {};
      p1.opponentHistory[id2] = (p1.opponentHistory[id2] || 0) + 1;
      p2.opponentHistory[id1] = (p2.opponentHistory[id1] || 0) + 1;
    }
  },

  _checkWishes: function(teamIds) {
    teamIds.forEach(function(pid) {
      var p = App.state.players[pid];
      if (!p || !Array.isArray(p.wishedPartners)) return;
      p.wishedPartners.forEach(function(wishId) {
        if (teamIds.indexOf(wishId) !== -1 && p.wishesFulfilled.indexOf(wishId) === -1) {
          p.wishesFulfilled.push(wishId);
        }
      });
    });
  },

  getAvailable: function() {
    return Object.values(App.state.courts).filter(function(c) {
      return c.active && !c.occupied;
    });
  },

  getGameDuration: function(courtId) {
    var court = App.state.courts[courtId];
    if (!court || !court.gameStartTime) return 0;
    return Date.now() - court.gameStartTime;
  }
};

// ============================================================
// MATCHES — Match history
// ============================================================
App.Matches = {
  getFinished: function() {
    return Object.values(App.state.matches)
      .filter(function(m) { return m.status === 'finished'; })
      .sort(function(a, b) { return b.endTime - a.endTime; });
  },

  getFiltered: function(courtFilter, playerFilter) {
    var matches = this.getFinished();
    if (courtFilter && courtFilter !== 'all') {
      matches = matches.filter(function(m) { return m.courtId === courtFilter; });
    }
    if (playerFilter && playerFilter !== 'all') {
      matches = matches.filter(function(m) {
        return m.teamA.indexOf(playerFilter) !== -1 || m.teamB.indexOf(playerFilter) !== -1;
      });
    }
    return matches;
  },

  // Outcome of a finished match from its stored score/winner. A parsable
  // score decides; otherwise the declared winner. Used by History, the
  // Schedule tab, the printout and the win-streak highlight (#106).
  resultOf: function(m) {
    var r = { winnerSide: null, draw: false, score: m.score || null };
    var parsed = App.Courts._matchResult(m, m.score, null);
    if (parsed.scoreA !== null) {
      if (parsed.scoreA === parsed.scoreB) r.draw = true;
      else r.winnerSide = parsed.scoreA > parsed.scoreB ? 'teamA' : 'teamB';
    } else if (m.winner === 'teamA' || m.winner === 'teamB') {
      r.winnerSide = m.winner;
    } else if (m.winner === 'draw') {
      r.draw = true;
    }
    return r;
  },

  undoLast: function() {
    var finished = this.getFinished();
    if (finished.length === 0) {
      App.UI.showToast(App.t('noFinishedMatches'));
      return;
    }

    var last = finished[0]; // most recent
    var allPlayers = last.teamA.concat(last.teamB);

    // Revert stats
    allPlayers.forEach(function(pid) {
      var p = App.state.players[pid];
      if (!p) return;
      if (p.gamesPlayed > 0) p.gamesPlayed--;
    });

    // Revert win/loss/points (mirror of finishGame, draws included)
    var result = App.Courts._matchResult(last, last.score, last.winner);
    if (result.scoreA !== null) {
      App.Courts._applyPoints(last.teamA, result.scoreA, result.scoreB, -1);
      App.Courts._applyPoints(last.teamB, result.scoreB, result.scoreA, -1);
    }
    if (result.winnersTeam) {
      result.winnersTeam.forEach(function(pid) {
        var p = App.state.players[pid];
        if (p && p.wins > 0) p.wins--;
      });
      result.losersTeam.forEach(function(pid) {
        var p = App.state.players[pid];
        if (p && p.losses > 0) p.losses--;
      });
    }

    // Revert partner history
    [last.teamA, last.teamB].forEach(function(team) {
      if (team.length === 2) App.Matches._undoPairStats(team[0], team[1], 'partner');
    });
    last.teamA.forEach(function(pa) {
      last.teamB.forEach(function(pb) {
        App.Matches._undoPairStats(pa, pb, 'opponent');
      });
    });

    // Delete match
    var lastMatchId = last.id;
    delete App.state.matches[lastMatchId];

    // lastGameEndTime falls back to the player's previous finished game
    allPlayers.forEach(function(pid) {
      var p = App.state.players[pid];
      if (!p) return;
      var prev = 0;
      Object.values(App.state.matches).forEach(function(m) {
        if (m.status !== 'finished' || !(m.endTime > prev)) return;
        if (m.teamA.indexOf(pid) !== -1 || m.teamB.indexOf(pid) !== -1) prev = m.endTime;
      });
      p.lastGameEndTime = prev;
    });

    if (App.Shuffle.isShuffleMode()) {
      var schEntry = App.state.schedule.find(function(e) { return e.matchId === lastMatchId; });
      if (schEntry) {
        schEntry.matchId = null;
        var court = schEntry.courtId ? App.state.courts[schEntry.courtId] : null;
        if (court && !court.occupied) {
          // finishGame already assigned the next game to this court: send it
          // back to pending so the court holds exactly one ready game (#70)
          App.state.schedule.forEach(function(e) {
            if (e !== schEntry && e.status === 'ready' && e.courtId === schEntry.courtId) {
              e.status = 'pending';
              e.courtId = null;
            }
          });
          schEntry.status = 'ready';
        } else {
          // Court busy or gone: back to the pending pool
          schEntry.status = 'pending';
          schEntry.courtId = null;
        }
      }
    } else {
      // Return to the front of the queue — only players who can play now.
      // Someone already on another court or marked absent must not be queued (#70)
      var back = allPlayers.filter(function(pid) {
        var p = App.state.players[pid];
        return p && p.present && !App.Players.isOnCourt(pid);
      });
      back.forEach(function(pid) {
        App.Queue.remove(pid);
      });
      back.reverse().forEach(function(pid) {
        App.state.waitingQueue.unshift(pid);
      });
    }

    App.save();
    App.UI.renderAll();
    App.UI.showToast(App.t('lastMatchUndone'));
  },

  _undoPairStats: function(id1, id2, type) {
    var p1 = App.state.players[id1];
    var p2 = App.state.players[id2];
    if (!p1 || !p2) return;

    var h1 = type === 'partner' ? p1.partnerHistory : p1.opponentHistory;
    var h2 = type === 'partner' ? p2.partnerHistory : p2.opponentHistory;

    if (h1[id2]) { h1[id2]--; if (h1[id2] <= 0) delete h1[id2]; }
    if (h2[id1]) { h2[id1]--; if (h2[id1] <= 0) delete h2[id1]; }
  }
};

// ============================================================
// SUGGEST — Lineup suggestion algorithm
// ============================================================
App.Suggest = {
  forCourt: function(courtId) {
    var queue = App.state.waitingQueue;
    var players = App.state.players;

    // Only present players from queue
    var candidates = queue
      .map(function(id) { return players[id]; })
      .filter(function(p) { return p && p.present; });

    if (candidates.length < 2) {
      return {
        players: null,
        explanation: App.t('notEnoughPlayers') + candidates.length + App.t('notEnoughPlayersSuffix')
      };
    }

    // Step 1: score each candidate
    var avgGames = this._averageGames();
    var scored = candidates.map(function(player, queueIndex) {
      var score = 0;
      var reasons = [];

      // Queue position is the main factor
      score += queueIndex * 100;

      // Penalty for games above average
      var gamesDiff = player.gamesPlayed - avgGames;
      if (gamesDiff > 0) {
        score += gamesDiff * 50;
      }

      // Bonus for unfulfilled wishes
      if (Array.isArray(player.wishedPartners)) {
        player.wishedPartners.forEach(function(wishId) {
          if (player.wishesFulfilled.indexOf(wishId) === -1) {
            var partner = players[wishId];
            if (partner && partner.present) {
              score -= 80;
              reasons.push(App.t('wantsPlayWith') + partner.name);
            }
          }
        });
      }

      return { player: player, score: score, reasons: reasons, queueIndex: queueIndex };
    });

    // Sort by score
    scored.sort(function(a, b) { return a.score - b.score; });

    // Step 2: pick top N (4 if available, else 3, else 2)
    var gameSize = Math.min(4, candidates.length);
    var selected = scored.slice(0, gameSize);

    // Try to include one wished partner (only when picking 4). The partner
    // replaces the lowest-ranked selected player other than the wisher, and
    // only one wish is honoured per suggestion (#81)
    if (gameSize === 4) {
      var pulled = false;
      for (var i = 0; i < selected.length && !pulled; i++) {
        var sel = selected[i];
        if (!Array.isArray(sel.player.wishedPartners)) continue;
        var unfulfilled = sel.player.wishedPartners.filter(function(wid) {
          return sel.player.wishesFulfilled.indexOf(wid) === -1;
        });
        for (var w = 0; w < unfulfilled.length; w++) {
          var wishId = unfulfilled[w];
          var alreadyIn = selected.some(function(s) { return s.player.id === wishId; });
          if (!alreadyIn) {
            var wishCandidate = scored.find(function(s) {
              return s.player.id === wishId && selected.indexOf(s) === -1;
            });
            if (wishCandidate && wishCandidate.queueIndex < candidates.length * 0.75) {
              var dropIdx = -1;
              for (var d = selected.length - 1; d >= 0; d--) {
                if (selected[d] !== sel) { dropIdx = d; break; }
              }
              selected[dropIdx] = wishCandidate;
              selected.sort(function(a, b) { return a.score - b.score; });
              pulled = true;
              break;
            }
          }
        }
      }

      // Step 2b: diversify — avoid re-grouping players from the same recent match
      selected = this._diversifySelection(selected, scored);
    }

    var gamePlayers = selected.map(function(s) { return s.player; });

    // Step 3: best team split
    var split = this.splitTeams(gamePlayers);

    // Step 4: explanation
    var explanation = this._buildExplanation(selected, split, gamePlayers);

    return {
      players: gamePlayers.map(function(p) { return p.id; }),
      teamA: split.teamA,
      teamB: split.teamB,
      explanation: explanation,
      allSplits: split.allSplits
    };
  },

  // Split 2-4 players into 2 teams, choosing the best option
  splitTeams: function(gamePlayers) {
    var ids = gamePlayers.map(function(p) { return p.id; });
    var splits;

    if (ids.length === 4) {
      // 2v2: 3 possible splits
      splits = [
        { teamA: [ids[0], ids[1]], teamB: [ids[2], ids[3]] },
        { teamA: [ids[0], ids[2]], teamB: [ids[1], ids[3]] },
        { teamA: [ids[0], ids[3]], teamB: [ids[1], ids[2]] }
      ];
    } else if (ids.length === 3) {
      // 2v1: 3 possible splits (each player takes a turn solo)
      splits = [
        { teamA: [ids[0], ids[1]], teamB: [ids[2]] },
        { teamA: [ids[0], ids[2]], teamB: [ids[1]] },
        { teamA: [ids[1], ids[2]], teamB: [ids[0]] }
      ];
    } else {
      // 1v1: only 1 split
      splits = [
        { teamA: [ids[0]], teamB: [ids[1]] }
      ];
    }

    var self = this;
    var scoredSplits = splits.map(function(split) {
      var penalty = 0;
      var reasons = [];

      // Penalty for pair repeats (only for 2-player teams)
      [split.teamA, split.teamB].forEach(function(team) {
        if (team.length < 2) return;
        var count = self._pairCount(team[0], team[1]);
        if (count > 0) {
          penalty += count * 30;
          var n0 = App.state.players[team[0]].name;
          var n1 = App.state.players[team[1]].name;
          reasons.push(n0 + ' + ' + n1 + App.t('alreadyPaired') + count + App.t('timesN'));
        }
      });

      // Penalty for opponent repeats
      split.teamA.forEach(function(pa) {
        split.teamB.forEach(function(pb) {
          var count = self._opponentCount(pa, pb);
          if (count > 1) {
            penalty += (count - 1) * 15;
          }
        });
      });

      // Bonus for "play together" wish (only for 2-player teams)
      [split.teamA, split.teamB].forEach(function(team) {
        if (team.length < 2) return;
        var p0 = App.state.players[team[0]];
        var p1 = App.state.players[team[1]];
        var p0Wants = Array.isArray(p0.wishedPartners) && p0.wishedPartners.indexOf(p1.id) !== -1 && p0.wishesFulfilled.indexOf(p1.id) === -1;
        var p1Wants = Array.isArray(p1.wishedPartners) && p1.wishedPartners.indexOf(p0.id) !== -1 && p1.wishesFulfilled.indexOf(p0.id) === -1;
        if (p0Wants || p1Wants) {
          penalty -= 100;
          reasons.push(App.t('wishLabel') + p0.name + ' + ' + p1.name);
        }
      });

      return {
        teamA: split.teamA,
        teamB: split.teamB,
        penalty: penalty,
        reasons: reasons,
        label: self._splitLabel(split)
      };
    });

    scoredSplits.sort(function(a, b) { return a.penalty - b.penalty; });

    return {
      teamA: scoredSplits[0].teamA,
      teamB: scoredSplits[0].teamB,
      reasons: scoredSplits[0].reasons,
      allSplits: scoredSplits
    };
  },

  _splitLabel: function(split) {
    var nameA = split.teamA.map(function(id) { return App.state.players[id].name; }).join(' + ');
    var nameB = split.teamB.map(function(id) { return App.state.players[id].name; }).join(' + ');
    return nameA + '  vs  ' + nameB;
  },

  _pairCount: function(id1, id2) {
    var p = App.state.players[id1];
    return p ? (p.partnerHistory[id2] || 0) : 0;
  },

  _opponentCount: function(id1, id2) {
    var p = App.state.players[id1];
    return p ? (p.opponentHistory[id2] || 0) : 0;
  },

  _averageGames: function() {
    var present = App.Players.getPresent();
    if (present.length === 0) return 0;
    var total = present.reduce(function(s, p) { return s + p.gamesPlayed; }, 0);
    return total / present.length;
  },

  // If 3+ of the selected 4 were in the same recent match, swap the
  // lowest-priority overlapping player with the best available candidate
  // who wasn't in that match. Repeat until no match has 3+ overlap.
  _diversifySelection: function(selected, scored) {
    var recentMatches = App.Matches.getFinished().slice(0, 10);
    if (recentMatches.length === 0) return selected;

    var maxPasses = 4; // safety limit
    for (var pass = 0; pass < maxPasses; pass++) {
      var swapped = false;
      for (var m = 0; m < recentMatches.length; m++) {
        var matchPlayerIds = recentMatches[m].teamA.concat(recentMatches[m].teamB);
        var overlap = selected.filter(function(s) {
          return matchPlayerIds.indexOf(s.player.id) !== -1;
        });

        if (overlap.length < 3) continue;

        // Pick the overlapping player with the worst score (highest = worst)
        overlap.sort(function(a, b) { return b.score - a.score; });
        var toReplace = overlap[0];

        // Find best replacement: not already selected, not in this match
        var selectedIds = selected.map(function(s) { return s.player.id; });
        var replacement = null;
        for (var r = 0; r < scored.length; r++) {
          var cand = scored[r];
          if (selectedIds.indexOf(cand.player.id) !== -1) continue;
          if (matchPlayerIds.indexOf(cand.player.id) !== -1) continue;
          replacement = cand;
          break;
        }

        if (replacement) {
          var idx = selected.indexOf(toReplace);
          selected[idx] = replacement;
          selected.sort(function(a, b) { return a.score - b.score; });
          swapped = true;
          break; // restart match checks with new selection
        }
      }
      if (!swapped) break;
    }

    return selected;
  },

  _buildExplanation: function(selected, split, gamePlayers) {
    var lines = [];
    var names = gamePlayers.map(function(p) { return p.number + ' ' + p.name; });
    lines.push(App.t('selectedPlayers') + names.join(', '));

    // Reason for selection
    var allInQueueOrder = selected.every(function(s, i) {
      return i === 0 || s.queueIndex >= selected[i-1].queueIndex;
    });
    if (allInQueueOrder && selected[0].queueIndex === 0) {
      lines.push(App.t('firstInQueue'));
    }

    // Wishes
    selected.forEach(function(s) {
      if (s.reasons.length > 0) {
        lines.push(s.player.name + ': ' + s.reasons.join(', '));
      }
    });

    // Split reasons
    if (split.reasons && split.reasons.length > 0) {
      split.reasons.forEach(function(r) { lines.push(r); });
    }

    return lines.join('\n');
  }
};

// ============================================================
// SHUFFLE — Shuffle mode: batch game generation & scheduling
// ============================================================
App.Shuffle = {
  isShuffleMode: function() {
    return App.state && App.state.mode === 'shuffle';
  },

  // Generate `count` games using offline simulated annealing.
  // Builds a randomized round-based seed schedule, then runs stochastic
  // hill-climbing with lexicographic objective to minimize partner/opponent
  // repeats, bench spread, and max consecutive benches. See ALGO.md.
  generate: function(count, salt) {
    var prep = this._prepareGeneration(count, salt);
    if (!prep) return 0;
    this._runSA(prep.state, prep.rng, prep.iterations);
    return this._commitGeneration(prep);
  },

  // Everything generate() needs before the annealing runs, or null when
  // nothing can be generated (toast already shown).
  _prepareGeneration: function(count, salt) {
    var present = App.Players.getPresent();
    if (present.length < 2) {
      App.UI.showToast(App.t('noPlayersForShuffle'));
      return null;
    }

    var courtCount = Object.values(App.state.courts).filter(function(c) { return c.active; }).length || 1;
    var gameSizes = this._computeRoundFormat(present.length, courtCount);
    if (gameSizes.length === 0) return null;

    var gamesPerRound = gameSizes.length;
    var rounds = Math.ceil(count / gamesPerRound);

    // Base history from real player stats + non-finished schedule entries.
    var hist = this._buildVirtualHistory(present);

    // Collect groups of 4 that have already played together (finished matches
    // + pending/ready schedule entries). SA penalizes re-grouping these.
    var baseGroups = {};
    App.Matches.getFinished().forEach(function(m) {
      var all = m.teamA.concat(m.teamB);
      if (all.length === 4) baseGroups[all.slice().sort().join(',')] = true;
    });
    App.state.schedule.forEach(function(e) {
      var all = e.teamA.concat(e.teamB);
      if (all.length === 4) baseGroups[all.slice().sort().join(',')] = true;
    });

    // Deterministic RNG: same inputs → same schedule (tests & reproducibility).
    var seedVal = this._computeSeed(count, present, salt);
    var rng = this._seededRandom(seedVal);

    // Build randomized round-based seed schedule, then optimize via SA.
    var seedData = this._seedSchedule(present, gameSizes, rounds, rng);
    var state = this._initSAState(seedData, hist.vPartner, hist.vOpponent, present, gameSizes, rounds);
    state.baseGroups = baseGroups;
    // Starting games-played (real + pre-scheduled) so SA balances globally,
    // not just within this generate() call. Critical for late arrivals.
    state.baseGamesPlayed = hist.vGames;
    // Starting solo-count (real + pre-scheduled) so SA distributes the 1-vs-2
    // disadvantage fairly across everyone, including across generate() calls.
    state.baseSolo = hist.vSolo || {};
    // Starting 1v1-count — at tight configs (e.g. 14p/4c = one 1v1 per round)
    // SA must spread the odd-format slot evenly, or the same players keep
    // getting the short game every session.
    state.baseOneVOne = hist.v1v1 || {};

    var iterations = Math.max(2000, Math.min(20000, gamesPerRound * rounds * 400));
    return { state: state, rng: rng, iterations: iterations, count: count };
  },

  // Commit the optimized games to the schedule, truncating to exactly `count`.
  // Each entry records its round (continuing from the rounds already in the
  // schedule) and that round's bench, so the board, bench counts and print
  // never have to re-derive rounds from court count (#77).
  _commitGeneration: function(prep) {
    var state = prep.state;
    var count = prep.count;
    var generated = 0;
    var startRound = this._nextRound();
    for (var gi = 0; gi < state.games.length && generated < count; gi++) {
      var g = state.games[gi];
      var cleanA = g.teamA.filter(function(x) { return x != null; });
      var cleanB = g.teamB.filter(function(x) { return x != null; });
      if (cleanA.length + cleanB.length < 2) continue;
      var entry = {
        id: App.Utils.generateId('sg'),
        teamA: cleanA,
        teamB: cleanB,
        round: startRound + g.round,
        bench: (state.benchByRound[g.round] || []).filter(function(x) { return x != null; }),
        status: 'pending',
        courtId: null,
        matchId: null
      };
      App.state.schedule.push(entry);
      generated++;
    }

    if (generated > 0) {
      App.save();
      App.UI.showToast(App.t('scheduleGenerated') + generated);
    }
    return generated;
  },

  generating: false,

  // Chunked generation for the UI (#96): the annealing runs in ~30 ms slices
  // between timeouts so the page keeps painting and the progress modal
  // updates. Same seed and loop as generate(), so the schedule is identical.
  // onProgress(fraction) is called after every slice; onDone(generated) once.
  generateAsync: function(count, salt, onProgress, onDone) {
    var self = this;
    if (this.generating) {
      App.UI.showToast(App.t('scheduleGenerationBusy'));
      if (onDone) onDone(0);
      return false;
    }
    var prep = this._prepareGeneration(count, salt);
    if (!prep) {
      if (onDone) onDone(0);
      return false;
    }
    this.generating = true;
    var ctx = this._saBegin(prep.state, prep.rng, prep.iterations);
    if (onProgress) onProgress(0);
    var tick = function() {
      var done = self._saStep(ctx, ctx.maxIters, Date.now() + 30);
      if (onProgress) onProgress(ctx.iter / ctx.maxIters);
      if (!done) {
        setTimeout(tick, 0);
        return;
      }
      self._saFinish(ctx);
      self.generating = false;
      var generated = self._commitGeneration(prep);
      if (onDone) onDone(generated);
    };
    setTimeout(tick, 0);
    return true;
  },

  generateRoundsAsync: function(rounds, salt, onProgress, onDone) {
    var gpr = this.gamesPerRound();
    if (gpr === 0) {
      if (onDone) onDone(0);
      return false;
    }
    return this.generateAsync(gpr * Math.max(1, rounds | 0), salt, onProgress, onDone);
  },

  reshuffleAsync: function(onProgress, onDone) {
    var rounds = this._removeOpenEntries();
    return this.generateRoundsAsync(rounds, Date.now(), onProgress, onDone);
  },

  // Build virtual history from real player stats + non-finished schedule entries.
  // Used as the base partner/opponent counts for the SA objective.
  _buildVirtualHistory: function(present) {
    var vGames = {};
    var vPartner = {};
    var vOpponent = {};
    var vSolo = {};
    var v1v1 = {};
    present.forEach(function(p) {
      vGames[p.id] = p.gamesPlayed;
      vSolo[p.id] = 0;
      v1v1[p.id] = 0;
      vPartner[p.id] = {};
      Object.keys(p.partnerHistory || {}).forEach(function(k) {
        vPartner[p.id][k] = p.partnerHistory[k];
      });
      vOpponent[p.id] = {};
      Object.keys(p.opponentHistory || {}).forEach(function(k) {
        vOpponent[p.id][k] = p.opponentHistory[k];
      });
    });

    // Count past solo appearances (1 player vs 2 opponents) from finished
    // matches so base history flows into SA's soloCount objective.
    App.Matches.getFinished().forEach(function(m) {
      if (m.teamA.length === 1 && m.teamB.length === 2 && vSolo[m.teamA[0]] !== undefined) {
        vSolo[m.teamA[0]]++;
      } else if (m.teamB.length === 1 && m.teamA.length === 2 && vSolo[m.teamB[0]] !== undefined) {
        vSolo[m.teamB[0]]++;
      }
      if (m.teamA.length === 1 && m.teamB.length === 1) {
        if (v1v1[m.teamA[0]] !== undefined) v1v1[m.teamA[0]]++;
        if (v1v1[m.teamB[0]] !== undefined) v1v1[m.teamB[0]]++;
      }
    });

    App.state.schedule.forEach(function(entry) {
      if (entry.status === 'finished') return;
      var all = entry.teamA.concat(entry.teamB);
      all.forEach(function(pid) {
        if (vGames[pid] !== undefined) vGames[pid]++;
      });
      [entry.teamA, entry.teamB].forEach(function(team) {
        if (team.length === 2) {
          var a = team[0], b2 = team[1];
          if (vPartner[a]) vPartner[a][b2] = (vPartner[a][b2] || 0) + 1;
          if (vPartner[b2]) vPartner[b2][a] = (vPartner[b2][a] || 0) + 1;
        }
      });
      if (entry.teamA.length === 1 && entry.teamB.length === 2 && vSolo[entry.teamA[0]] !== undefined) {
        vSolo[entry.teamA[0]]++;
      } else if (entry.teamB.length === 1 && entry.teamA.length === 2 && vSolo[entry.teamB[0]] !== undefined) {
        vSolo[entry.teamB[0]]++;
      }
      if (entry.teamA.length === 1 && entry.teamB.length === 1) {
        if (v1v1[entry.teamA[0]] !== undefined) v1v1[entry.teamA[0]]++;
        if (v1v1[entry.teamB[0]] !== undefined) v1v1[entry.teamB[0]]++;
      }
      entry.teamA.forEach(function(pa) {
        entry.teamB.forEach(function(pb) {
          if (vOpponent[pa]) vOpponent[pa][pb] = (vOpponent[pa][pb] || 0) + 1;
          if (vOpponent[pb]) vOpponent[pb][pa] = (vOpponent[pb][pa] || 0) + 1;
        });
      });
    });

    return { vGames: vGames, vPartner: vPartner, vOpponent: vOpponent, vSolo: vSolo, v1v1: v1v1 };
  },

  // Decide how many games fit per round and each game's size (player count).
  // Matches the old greedy behavior: prefer 2v2, use 2v1/1v1 for leftovers.
  _computeRoundFormat: function(N, C) {
    var games = [];
    var rem = N;
    var cLeft = C;
    while (cLeft > 0 && rem >= 2) {
      if (rem >= 4) { games.push(4); rem -= 4; }
      else if (rem === 3) { games.push(3); rem -= 3; }
      else { games.push(2); rem -= 2; }
      cLeft--;
    }
    return games;
  },

  // Xorshift32 PRNG — tiny, deterministic, no dependencies.
  _seededRandom: function(seed) {
    var s = (seed | 0) || 0x9E3779B9;
    return function() {
      s ^= s << 13; s |= 0;
      s ^= s >>> 17; s |= 0;
      s ^= s << 5;  s |= 0;
      return ((s >>> 0) / 4294967296);
    };
  },

  // Stable integer hash of generation inputs — same inputs produce same seed,
  // so tests and debug sessions are reproducible.
  _computeSeed: function(count, present, salt) {
    var h = 2166136261 >>> 0;
    function mix(str) {
      for (var i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
      }
    }
    mix('c' + count);
    var ids = present.map(function(p) { return p.id; }).slice().sort();
    ids.forEach(function(id) { mix('|' + id); });
    mix('|s' + (App.state && App.state.schedule ? App.state.schedule.length : 0));
    if (salt) mix('|x' + salt); // reshuffle: same inputs must give a new schedule (#76)
    return h;
  },

  // Build a randomized initial schedule of `rounds` rounds.
  // Each round: shuffle player IDs, assign first playersPerRound to games,
  // rest to bench. SA will optimize from here.
  _seedSchedule: function(present, gameSizes, rounds, rng) {
    var playerIds = present.map(function(p) { return p.id; });
    var allGames = [];
    var allBench = [];
    var playersPerRound = gameSizes.reduce(function(a, b) { return a + b; }, 0);

    for (var r = 0; r < rounds; r++) {
      var shuffled = playerIds.slice();
      for (var i = shuffled.length - 1; i > 0; i--) {
        var j = Math.floor(rng() * (i + 1));
        var tmp = shuffled[i]; shuffled[i] = shuffled[j]; shuffled[j] = tmp;
      }
      var playing = shuffled.slice(0, playersPerRound);
      var bench = shuffled.slice(playersPerRound);
      var roundGames = [];
      var offset = 0;
      for (var g = 0; g < gameSizes.length; g++) {
        var sz = gameSizes[g];
        var slice = playing.slice(offset, offset + sz);
        offset += sz;
        if (sz === 4) {
          roundGames.push({ teamA: [slice[0], slice[1]], teamB: [slice[2], slice[3]] });
        } else if (sz === 3) {
          roundGames.push({ teamA: [slice[0], slice[1]], teamB: [slice[2]] });
        } else if (sz === 2) {
          roundGames.push({ teamA: [slice[0]], teamB: [slice[1]] });
        }
      }
      allGames.push(roundGames);
      allBench.push(bench);
    }
    return { games: allGames, bench: allBench };
  },

  // Split game size into [teamA size, teamB size].
  _splitGameSize: function(sz) {
    if (sz === 4) return [2, 2];
    if (sz === 3) return [2, 1];
    if (sz === 2) return [1, 1];
    return [0, 0];
  },

  // Initialize the mutable SA state from the seed schedule.
  _initSAState: function(seedData, basePartner, baseOpponent, present, gameSizes, rounds) {
    var self = this;
    var N = present.length;
    var playerIds = present.map(function(p) { return p.id; });
    var gamesPerRound = gameSizes.length;
    var playersPerRound = gameSizes.reduce(function(a, b) { return a + b; }, 0);
    var benchSize = N - playersPerRound;

    var state = {
      present: present,
      playerIds: playerIds,
      N: N,
      rounds: rounds,
      gameSizes: gameSizes,
      gamesPerRound: gamesPerRound,
      benchSize: benchSize,
      games: [],
      benchByRound: [],
      positions: [],
      partnerCount: {},
      opponentCount: {},
      benchCount: {},
      roundSlotList: null
    };

    // Seed counts from base (committed/pending history)
    playerIds.forEach(function(id) {
      state.partnerCount[id] = {};
      state.opponentCount[id] = {};
      state.benchCount[id] = 0;
      playerIds.forEach(function(other) {
        if (id === other) return;
        state.partnerCount[id][other] = (basePartner[id] && basePartner[id][other]) || 0;
        state.opponentCount[id][other] = (baseOpponent[id] && baseOpponent[id][other]) || 0;
      });
    });

    // Place seed games and update counts
    for (var r = 0; r < rounds; r++) {
      state.positions.push({});
      var roundGames = seedData.games[r];
      for (var g = 0; g < gamesPerRound; g++) {
        var sg = roundGames[g];
        var gameObj = { round: r, teamA: sg.teamA.slice(), teamB: sg.teamB.slice() };
        state.games.push(gameObj);
        self._applyGameCountDelta(state, gameObj.teamA, gameObj.teamB, +1);
        gameObj.teamA.forEach(function(pid, pos) {
          state.positions[r][pid] = { game: g, team: 'A', pos: pos };
        });
        gameObj.teamB.forEach(function(pid, pos) {
          state.positions[r][pid] = { game: g, team: 'B', pos: pos };
        });
      }
      state.benchByRound.push(seedData.bench[r].slice());
      seedData.bench[r].forEach(function(pid, pos) {
        state.positions[r][pid] = { bench: true, pos: pos };
        state.benchCount[pid]++;
      });
    }

    // Precompute slot list per round for fast move proposal
    state.roundSlotList = [];
    for (var rr = 0; rr < rounds; rr++) {
      var list = [];
      for (var gg = 0; gg < gamesPerRound; gg++) {
        var split = self._splitGameSize(gameSizes[gg]);
        for (var pa = 0; pa < split[0]; pa++) list.push({ game: gg, team: 'A', pos: pa });
        for (var pb = 0; pb < split[1]; pb++) list.push({ game: gg, team: 'B', pos: pb });
      }
      for (var bb = 0; bb < benchSize; bb++) list.push({ bench: true, pos: bb });
      state.roundSlotList.push(list);
    }

    return state;
  },

  // Apply a ±1 delta to partner/opponent counts for a game's players.
  _applyGameCountDelta: function(state, teamA, teamB, delta) {
    for (var i = 0; i < teamA.length; i++) {
      for (var j = i + 1; j < teamA.length; j++) {
        var a = teamA[i], b = teamA[j];
        if (a == null || b == null) continue;
        state.partnerCount[a][b] += delta;
        state.partnerCount[b][a] += delta;
      }
    }
    for (var i = 0; i < teamB.length; i++) {
      for (var j = i + 1; j < teamB.length; j++) {
        var a = teamB[i], b = teamB[j];
        if (a == null || b == null) continue;
        state.partnerCount[a][b] += delta;
        state.partnerCount[b][a] += delta;
      }
    }
    for (var i = 0; i < teamA.length; i++) {
      for (var j = 0; j < teamB.length; j++) {
        var a = teamA[i], b = teamB[j];
        if (a == null || b == null) continue;
        state.opponentCount[a][b] += delta;
        state.opponentCount[b][a] += delta;
      }
    }
  },

  // Read the player at a given (round, slot).
  _getPlayerAtSlot: function(state, r, slot) {
    if (slot.bench) return state.benchByRound[r][slot.pos];
    var game = state.games[r * state.gamesPerRound + slot.game];
    if (slot.team === 'A') return game.teamA[slot.pos];
    return game.teamB[slot.pos];
  },

  // Remove a player from a slot, updating counts and positions.
  _removeFromSlot: function(state, r, pid, slot) {
    if (slot.bench) {
      state.benchByRound[r][slot.pos] = null;
      state.benchCount[pid]--;
      delete state.positions[r][pid];
      return;
    }
    var game = state.games[r * state.gamesPerRound + slot.game];
    var myTeam = slot.team === 'A' ? game.teamA : game.teamB;
    var otherTeam = slot.team === 'A' ? game.teamB : game.teamA;
    for (var i = 0; i < myTeam.length; i++) {
      if (i === slot.pos) continue;
      var tm = myTeam[i];
      if (tm == null) continue;
      state.partnerCount[pid][tm]--;
      state.partnerCount[tm][pid]--;
    }
    for (var j = 0; j < otherTeam.length; j++) {
      var op = otherTeam[j];
      if (op == null) continue;
      state.opponentCount[pid][op]--;
      state.opponentCount[op][pid]--;
    }
    myTeam[slot.pos] = null;
    delete state.positions[r][pid];
  },

  // Add a player to a slot, updating counts and positions.
  _addToSlot: function(state, r, pid, slot) {
    if (slot.bench) {
      state.benchByRound[r][slot.pos] = pid;
      state.benchCount[pid]++;
      state.positions[r][pid] = { bench: true, pos: slot.pos };
      return;
    }
    var game = state.games[r * state.gamesPerRound + slot.game];
    var myTeam = slot.team === 'A' ? game.teamA : game.teamB;
    var otherTeam = slot.team === 'A' ? game.teamB : game.teamA;
    myTeam[slot.pos] = pid;
    state.positions[r][pid] = { game: slot.game, team: slot.team, pos: slot.pos };
    for (var i = 0; i < myTeam.length; i++) {
      if (i === slot.pos) continue;
      var tm = myTeam[i];
      if (tm == null) continue;
      state.partnerCount[pid][tm]++;
      state.partnerCount[tm][pid]++;
    }
    for (var j = 0; j < otherTeam.length; j++) {
      var op = otherTeam[j];
      if (op == null) continue;
      state.opponentCount[pid][op]++;
      state.opponentCount[op][pid]++;
    }
  },

  // Apply a within-round swap. `move` is its own inverse, so re-apply to undo.
  _applySwap: function(state, move) {
    var r = move.round;
    var pA = this._getPlayerAtSlot(state, r, move.slotA);
    var pB = this._getPlayerAtSlot(state, r, move.slotB);
    if (pA === pB) return;
    this._removeFromSlot(state, r, pA, move.slotA);
    this._removeFromSlot(state, r, pB, move.slotB);
    this._addToSlot(state, r, pA, move.slotB);
    this._addToSlot(state, r, pB, move.slotA);
  },

  // Propose a within-round swap of two distinct slots. Filters no-ops
  // (same slot, or both in the same team of the same game).
  _proposeMove: function(state, rng) {
    var r = Math.floor(rng() * state.rounds);
    var slots = state.roundSlotList[r];
    if (slots.length < 2) return null;
    var iA = Math.floor(rng() * slots.length);
    var iB = Math.floor(rng() * (slots.length - 1));
    if (iB >= iA) iB++;
    var slotA = slots[iA];
    var slotB = slots[iB];
    // Same-team swap inside one game does nothing.
    if (!slotA.bench && !slotB.bench && slotA.game === slotB.game && slotA.team === slotB.team) {
      return null;
    }
    return { round: r, slotA: slotA, slotB: slotB };
  },

  // Compute the lexicographic objective tuple.
  // Lower is better on the first differing component.
  _lexTuple: function(state) {
    var ids = state.playerIds;
    var N = state.N;

    var maxPartner = 0, totalPartnerRepeats = 0;
    var maxOpp = 0, totalOppRepeats = 0;
    for (var i = 0; i < N; i++) {
      var a = ids[i];
      for (var j = i + 1; j < N; j++) {
        var b = ids[j];
        var pc = state.partnerCount[a][b] || 0;
        if (pc > maxPartner) maxPartner = pc;
        if (pc > 1) totalPartnerRepeats += pc - 1;
        var oc = state.opponentCount[a][b] || 0;
        if (oc > maxOpp) maxOpp = oc;
        if (oc > 1) totalOppRepeats += oc - 1;
      }
    }

    // Games-played spread = (base + new games) max − min. New games per player
    // = rounds − benchCount (everyone is in every round, playing or benching).
    var minG = Infinity, maxG = -Infinity;
    var baseG = state.baseGamesPlayed || {};
    for (var k = 0; k < N; k++) {
      var id = ids[k];
      var newGames = state.rounds - (state.benchCount[id] || 0);
      var totalG = (baseG[id] || 0) + newGames;
      if (totalG < minG) minG = totalG;
      if (totalG > maxG) maxG = totalG;
    }
    var spread = maxG - minG;

    var maxConsec = 0;
    for (var p = 0; p < N; p++) {
      var id = ids[p];
      var streak = 0;
      for (var rr = 0; rr < state.rounds; rr++) {
        var pos = state.positions[rr][id];
        if (pos && pos.bench) {
          streak++;
          if (streak > maxConsec) maxConsec = streak;
        } else {
          streak = 0;
        }
      }
    }

    // Solo (1-vs-2) fairness — in 2v1 games one player plays alone against
    // two. With tight configs (e.g. 15 players on 4 courts = 3×2v2 + 1×2v1
    // per round) there's a solo slot every round and it MUST be spread
    // evenly, otherwise the same few players keep getting the short end.
    var maxSolo = 0, totalSoloRepeats = 0;
    var baseSolo = state.baseSolo || {};
    var soloCount = {};
    for (var si = 0; si < ids.length; si++) soloCount[ids[si]] = baseSolo[ids[si]] || 0;
    // 1v1 fairness — mirrors solo tracking. At configs like 14p/4c (one 1v1
    // per round) SA must spread the short format evenly and avoid placing
    // the same player in 1v1 in back-to-back rounds.
    var max1v1 = 0, total1v1Repeats = 0, maxConsec1v1 = 0;
    var base1v1 = state.baseOneVOne || {};
    var count1v1 = {};
    var rounds1v1 = {}; // pid -> { round -> true } for this SA state's new games
    for (var oi = 0; oi < ids.length; oi++) {
      count1v1[ids[oi]] = base1v1[ids[oi]] || 0;
      rounds1v1[ids[oi]] = {};
    }
    for (var sgi = 0; sgi < state.games.length; sgi++) {
      var sgm = state.games[sgi];
      var aLen = 0, bLen = 0, aSolo = null, bSolo = null;
      for (var sk = 0; sk < sgm.teamA.length; sk++) if (sgm.teamA[sk] != null) { aLen++; aSolo = sgm.teamA[sk]; }
      for (var sk2 = 0; sk2 < sgm.teamB.length; sk2++) if (sgm.teamB[sk2] != null) { bLen++; bSolo = sgm.teamB[sk2]; }
      if (aLen === 1 && bLen === 2 && aSolo != null) soloCount[aSolo]++;
      else if (bLen === 1 && aLen === 2 && bSolo != null) soloCount[bSolo]++;
      else if (aLen === 1 && bLen === 1 && aSolo != null && bSolo != null) {
        count1v1[aSolo]++;
        count1v1[bSolo]++;
        var rIdx1 = Math.floor(sgi / state.gamesPerRound);
        rounds1v1[aSolo][rIdx1] = true;
        rounds1v1[bSolo][rIdx1] = true;
      }
    }
    for (var spi = 0; spi < ids.length; spi++) {
      var sc = soloCount[ids[spi]];
      if (sc > maxSolo) maxSolo = sc;
      if (sc > 1) totalSoloRepeats += sc - 1;
    }
    // Aggregate 1v1 distribution (max, spread vs min) and consecutive streaks.
    var min1v1 = Infinity;
    for (var oci = 0; oci < ids.length; oci++) {
      var occ = count1v1[ids[oci]];
      if (occ > max1v1) max1v1 = occ;
      if (occ < min1v1) min1v1 = occ;
      if (occ > 1) total1v1Repeats += occ - 1;
    }
    if (min1v1 === Infinity) min1v1 = 0;
    var spread1v1 = max1v1 - min1v1;
    for (var pci = 0; pci < ids.length; pci++) {
      var id1v1 = ids[pci];
      var streak1v1 = 0;
      for (var rc = 0; rc < state.rounds; rc++) {
        if (rounds1v1[id1v1][rc]) {
          streak1v1++;
          if (streak1v1 > maxConsec1v1) maxConsec1v1 = streak1v1;
        } else {
          streak1v1 = 0;
        }
      }
    }

    // Group regrouping — same 4 players play together again (possibly with a
    // different team split). Penalize against committed history and within
    // the current schedule. This is bad UX even when partnerships don't repeat.
    var groupRepeats = 0;
    var seenGroups = {};
    var baseGroups = state.baseGroups || {};
    for (var gi = 0; gi < state.games.length; gi++) {
      var gm = state.games[gi];
      var all4 = gm.teamA.concat(gm.teamB);
      if (all4.length !== 4) continue;
      // Skip games with nulls (incomplete) — shouldn't happen at tuple-compute time
      var hasNull = false;
      for (var kk = 0; kk < all4.length; kk++) if (all4[kk] == null) { hasNull = true; break; }
      if (hasNull) continue;
      var gkey = all4.slice().sort().join(',');
      if (baseGroups[gkey]) groupRepeats++;
      if (seenGroups[gkey]) groupRepeats++;
      seenGroups[gkey] = true;
    }

    // Auto-assign "stuck" count: for every possible "first finisher" in round
    // r-1, does at least one game in round r exist that's disjoint from the
    // other round-r-1 games (still playing)? Count failures. For the test
    // case of one court finishing mid-round, we need this specific coverage —
    // not just "some game fits some scenario" but "every scenario has a fit".
    var stuck = 0;
    var gpr = state.gamesPerRound;
    for (var r = 1; r < state.rounds; r++) {
      var prevBase = (r - 1) * gpr;
      var currBase = r * gpr;
      for (var prev = 0; prev < gpr; prev++) {
        // Players still playing if game `prev` finishes first
        var stillPlaying = {};
        for (var o = 0; o < gpr; o++) {
          if (o === prev) continue;
          var og = state.games[prevBase + o];
          for (var k = 0; k < og.teamA.length; k++) {
            if (og.teamA[k] != null) stillPlaying[og.teamA[k]] = true;
          }
          for (var k2 = 0; k2 < og.teamB.length; k2++) {
            if (og.teamB[k2] != null) stillPlaying[og.teamB[k2]] = true;
          }
        }
        // Look for any round-r game that can be assigned now (disjoint from stillPlaying)
        var foundFit = false;
        for (var g = 0; g < gpr; g++) {
          var curr = state.games[currBase + g];
          var currPids = curr.teamA.concat(curr.teamB);
          var conflict = false;
          for (var cp = 0; cp < currPids.length; cp++) {
            if (currPids[cp] == null) continue;
            if (stillPlaying[currPids[cp]]) { conflict = true; break; }
          }
          if (!conflict) { foundFit = true; break; }
        }
        if (!foundFit) stuck++;
      }
    }

    var unfulfilled = 0;
    for (var q = 0; q < N; q++) {
      var pl = state.present[q];
      if (!Array.isArray(pl.wishedPartners)) continue;
      for (var w = 0; w < pl.wishedPartners.length; w++) {
        var wid = pl.wishedPartners[w];
        if (pl.wishesFulfilled && pl.wishesFulfilled.indexOf(wid) !== -1) continue;
        if (!state.partnerCount[pl.id] || !(wid in state.partnerCount[pl.id])) continue;
        if ((state.partnerCount[pl.id][wid] || 0) === 0) unfulfilled++;
      }
    }

    // Solo / 1v1 fairness lead the tuple. In tight configs (e.g. 15p/4c = one
    // 2v1 per round, or 14p/4c = one 1v1 per round) a player stuck in the
    // odd format repeatedly is far more visible than a partner repeat among
    // 60+ partnerships, so format-fairness outweighs partner/opponent repeats.
    //
    // For 1v1: minimize max count first, then spread (max − min), then
    // consecutive streaks. This gets the fair distribution (every player
    // within 1 slot of each other) without forcing same-player back-to-back.
    //
    // Group repeats (same 4 players in a game again) rank above opponent
    // repeats — "we're all on this court again" is very noticeable, while
    // "that same person is across the net" barely registers if the partners
    // keep changing.
    return [maxSolo, totalSoloRepeats, max1v1, spread1v1, total1v1Repeats, maxConsec1v1, maxPartner, totalPartnerRepeats, groupRepeats, maxOpp, totalOppRepeats, spread, maxConsec, stuck, unfulfilled];
  },

  _lexCmp: function(a, b) {
    for (var i = 0; i < a.length; i++) {
      if (a[i] < b[i]) return -1;
      if (a[i] > b[i]) return 1;
    }
    return 0;
  },

  // Snapshot the mutable parts of state so we can restore after a rejected move.
  _snapshotState: function(state) {
    var snap = {
      games: state.games.map(function(g) {
        return { round: g.round, teamA: g.teamA.slice(), teamB: g.teamB.slice() };
      }),
      benchByRound: state.benchByRound.map(function(b) { return b.slice(); }),
      positions: state.positions.map(function(p) {
        var c = {};
        Object.keys(p).forEach(function(k) {
          var v = p[k];
          c[k] = { game: v.game, team: v.team, pos: v.pos, bench: v.bench };
        });
        return c;
      }),
      partnerCount: {},
      opponentCount: {},
      benchCount: {}
    };
    Object.keys(state.partnerCount).forEach(function(id) {
      snap.partnerCount[id] = Object.assign({}, state.partnerCount[id]);
      snap.opponentCount[id] = Object.assign({}, state.opponentCount[id]);
      snap.benchCount[id] = state.benchCount[id];
    });
    return snap;
  },

  _restoreState: function(state, snap) {
    state.games = snap.games.map(function(g) {
      return { round: g.round, teamA: g.teamA.slice(), teamB: g.teamB.slice() };
    });
    state.benchByRound = snap.benchByRound.map(function(b) { return b.slice(); });
    state.positions = snap.positions.map(function(p) {
      var c = {};
      Object.keys(p).forEach(function(k) {
        var v = p[k];
        c[k] = { game: v.game, team: v.team, pos: v.pos, bench: v.bench };
      });
      return c;
    });
    state.partnerCount = {};
    state.opponentCount = {};
    state.benchCount = {};
    Object.keys(snap.partnerCount).forEach(function(id) {
      state.partnerCount[id] = Object.assign({}, snap.partnerCount[id]);
      state.opponentCount[id] = Object.assign({}, snap.opponentCount[id]);
      state.benchCount[id] = snap.benchCount[id];
    });
  },

  // SA main loop: stochastic hill-climb with lateral moves and stagnation restarts.
  // The annealing loop is split into begin / step / finish so the UI can run
  // it in time-boxed slices and keep painting (#96). _runSA() runs it in one
  // go for tests and scripts; both paths consume the RNG identically, so the
  // result is the same for the same inputs.
  _saBegin: function(state, rng, maxIters) {
    var currentTuple = this._lexTuple(state);
    return {
      state: state,
      rng: rng,
      maxIters: maxIters,
      iter: 0,
      currentTuple: currentTuple,
      bestTuple: currentTuple.slice(),
      bestSnap: this._snapshotState(state),
      stagnant: 0,
      stagnantLimit: Math.max(500, Math.floor(maxIters / 10))
    };
  },

  // Run up to `n` iterations, stopping early once `deadline` (ms timestamp)
  // has passed. Returns true when all iterations are done.
  _saStep: function(ctx, n, deadline) {
    var state = ctx.state;
    var rng = ctx.rng;
    var end = Math.min(ctx.maxIters, ctx.iter + (n || ctx.maxIters));
    for (; ctx.iter < end; ctx.iter++) {
      if (deadline && (ctx.iter & 63) === 0 && Date.now() > deadline) break;
      var move = this._proposeMove(state, rng);
      if (!move) continue;
      this._applySwap(state, move);
      var newTuple = this._lexTuple(state);
      var cmp = this._lexCmp(newTuple, ctx.currentTuple);
      if (cmp < 0) {
        ctx.currentTuple = newTuple;
        ctx.stagnant = 0;
        if (this._lexCmp(newTuple, ctx.bestTuple) < 0) {
          ctx.bestTuple = newTuple.slice();
          ctx.bestSnap = this._snapshotState(state);
        }
      } else if (cmp === 0) {
        // Lateral move — accept with 50% probability to escape plateaus.
        if (rng() < 0.5) {
          ctx.currentTuple = newTuple;
        } else {
          this._applySwap(state, move);
        }
        ctx.stagnant++;
      } else {
        this._applySwap(state, move);
        ctx.stagnant++;
      }

      if (ctx.stagnant >= ctx.stagnantLimit) {
        // Restart from best seen, perturb with a few random swaps.
        this._restoreState(state, ctx.bestSnap);
        ctx.currentTuple = ctx.bestTuple.slice();
        for (var p = 0; p < 3; p++) {
          var pm = this._proposeMove(state, rng);
          if (pm) this._applySwap(state, pm);
        }
        ctx.currentTuple = this._lexTuple(state);
        ctx.stagnant = 0;
      }
    }
    return ctx.iter >= ctx.maxIters;
  },

  // Always return the best state seen.
  _saFinish: function(ctx) {
    if (this._lexCmp(ctx.currentTuple, ctx.bestTuple) > 0) {
      this._restoreState(ctx.state, ctx.bestSnap);
    }
  },

  _runSA: function(state, rng, maxIters) {
    var ctx = this._saBegin(state, rng, maxIters);
    this._saStep(ctx);
    this._saFinish(ctx);
  },

  // Number of games that fit in one round for the current present players
  // and active courts (e.g. 13 players / 4 courts = 3, not 4).
  gamesPerRound: function() {
    var present = App.Players.getPresent();
    var courtCount = Object.values(App.state.courts).filter(function(c) { return c.active; }).length || 1;
    return this._computeRoundFormat(present.length, courtCount).length;
  },

  // Generate `rounds` whole rounds. "Add N rounds" must not request
  // courtCount * N games: when players < 4 * courts a round has fewer games
  // than courts, and a plain game count would truncate the last round and
  // leave later batches misaligned with round boundaries (#82).
  generateRounds: function(rounds, salt) {
    var gpr = this.gamesPerRound();
    if (gpr === 0) return 0;
    return this.generate(gpr * Math.max(1, rounds | 0), salt);
  },

  // Generate one more round
  continueShuffle: function() {
    return this.generateRounds(1);
  },

  // Regenerate all pending/ready entries: same number of rounds, new draw
  reshuffle: function() {
    var rounds = this._removeOpenEntries();
    return this.generateRounds(rounds, Date.now());
  },

  // Drop pending/ready entries; returns how many rounds they spanned (min 1)
  _removeOpenEntries: function() {
    var self = this;
    var removed = App.state.schedule.filter(function(e) {
      return e.status === 'pending' || e.status === 'ready';
    });
    App.state.schedule = App.state.schedule.filter(function(e) {
      return e.status !== 'pending' && e.status !== 'ready';
    });
    // Reset courts that had ready games
    Object.values(App.state.courts).forEach(function(c) {
      if (!c.occupied && c._scheduleId) {
        delete c._scheduleId;
      }
    });
    var rounds = {};
    removed.forEach(function(e) { rounds[self._roundOf(e)] = true; });
    return Math.max(1, Object.keys(rounds).length);
  },

  _roundOf: function(e) {
    return typeof e.round === 'number' ? e.round : 0;
  },

  // Assign the next playable pending game to this court (status → ready).
  // Never skips a round: only games of the earliest round that still has
  // pending games are considered. A game whose players are busy is picked up
  // as soon as they are free instead of being starved by later rounds (#68).
  assignNextToCourt: function(courtId) {
    var self = this;
    var court = App.state.courts[courtId];
    if (!court || court.occupied) return null;

    // Collect players already busy in ready/playing schedule entries
    var busyPids = {};
    App.state.schedule.forEach(function(e) {
      if (e.status === 'ready' || e.status === 'playing') {
        e.teamA.concat(e.teamB).forEach(function(pid) { busyPids[pid] = true; });
      }
    });

    var pending = App.state.schedule.filter(function(e) { return e.status === 'pending'; });
    if (pending.length === 0) return null;
    var minRound = pending.reduce(function(m, e) { return Math.min(m, self._roundOf(e)); }, Infinity);
    // First game of the current round whose players are all free
    var entry = null;
    for (var i = 0; i < pending.length; i++) {
      if (self._roundOf(pending[i]) !== minRound) continue;
      var all = pending[i].teamA.concat(pending[i].teamB);
      var allFree = all.every(function(pid) { return !busyPids[pid]; });
      if (allFree) {
        entry = pending[i];
        break;
      }
    }
    if (!entry) return null;

    entry.status = 'ready';
    entry.courtId = courtId;
    return entry;
  },

  // Start a pending game on a free court right now (coach's choice). The
  // entry is marked ready only for the duration of the start, so a refused
  // start (players busy elsewhere) leaves it pending instead of stuck ready.
  startPendingOnCourt: function(scheduleId, courtId) {
    var entry = App.state.schedule.find(function(e) { return e.id === scheduleId; });
    if (!entry || entry.status !== 'pending') return null;
    entry.status = 'ready';
    entry.courtId = courtId;
    var matchId = App.Courts.startGame(courtId, entry.teamA, entry.teamB);
    if (!matchId) {
      entry.status = 'pending';
      entry.courtId = null;
    }
    return matchId;
  },

  // Assign pending games to all free courts
  autoAssignAll: function() {
    var self = this;
    var freeCourts = Object.values(App.state.courts).filter(function(c) {
      return c.active && !c.occupied;
    });
    var assigned = 0;
    freeCourts.forEach(function(court) {
      var hasReady = App.state.schedule.some(function(e) {
        return e.courtId === court.id && (e.status === 'ready' || e.status === 'playing');
      });
      if (hasReady) return;
      if (self.assignNextToCourt(court.id)) assigned++;
    });
    if (assigned > 0) App.save();
    return assigned;
  },

  // Check if all players in a scheduled game are free (not on other courts)
  arePlayersReady: function(scheduleId) {
    var entry = App.state.schedule.find(function(e) { return e.id === scheduleId; });
    if (!entry) return false;
    var all = entry.teamA.concat(entry.teamB);
    return all.every(function(pid) {
      return !App.Players.isOnCourt(pid);
    });
  },

  // Return pending + ready entries, in order
  getPending: function() {
    return App.state.schedule.filter(function(e) {
      return e.status === 'pending' || e.status === 'ready';
    });
  },

  // Return next N pending entries (not yet assigned to court)
  getUpcoming: function(limit) {
    var pending = App.state.schedule.filter(function(e) { return e.status === 'pending'; });
    return limit ? pending.slice(0, limit) : pending;
  },

  // Move a pending game to new position among pending entries
  reorder: function(gameId, newIndex) {
    var entry = null;
    var oldIdx = -1;
    var pendingIndices = [];
    App.state.schedule.forEach(function(e, i) {
      if (e.status === 'pending') pendingIndices.push(i);
      if (e.id === gameId) { entry = e; oldIdx = i; }
    });
    if (!entry || entry.status !== 'pending') return;

    // Remove from current position
    App.state.schedule.splice(oldIdx, 1);

    // Recalculate pending positions after removal
    pendingIndices = [];
    App.state.schedule.forEach(function(e, i) {
      if (e.status === 'pending') pendingIndices.push(i);
    });

    // Insert at the right position
    var insertAt;
    if (newIndex >= pendingIndices.length) {
      insertAt = pendingIndices.length > 0 ? pendingIndices[pendingIndices.length - 1] + 1 : App.state.schedule.length;
    } else {
      insertAt = pendingIndices[newIndex] !== undefined ? pendingIndices[newIndex] : App.state.schedule.length;
    }
    App.state.schedule.splice(insertAt, 0, entry);
    App.save();
  },

  // Round index for the next batch: one past the highest round in the schedule.
  _nextRound: function() {
    var max = -1;
    App.state.schedule.forEach(function(e) {
      if (typeof e.round === 'number' && e.round > max) max = e.round;
    });
    return max + 1;
  },

  // Bench (pause) player ids for a round: the bench lists stored on the
  // round's entries, limited to players who are present now.
  getRoundBench: function(round) {
    App.Storage._ensureScheduleRounds(App.state);
    var seen = Object.create(null), out = [];
    App.state.schedule.forEach(function(e) {
      if (e.round !== round || !Array.isArray(e.bench)) return;
      e.bench.forEach(function(pid) {
        var p = App.state.players[pid];
        if (p && p.present && !seen[pid]) { seen[pid] = true; out.push(pid); }
      });
    });
    return out;
  },

  // Bench for a brand-new round: everyone present who is not in the game.
  _benchFor: function(teamA, teamB) {
    var inGame = teamA.concat(teamB);
    return App.Players.getPresent().map(function(p) { return p.id; })
      .filter(function(pid) { return inGame.indexOf(pid) === -1; });
  },

  // After a pending game's teams changed, move players between the game and
  // the round's bench so the stored bench lists stay consistent. A player who
  // is still in any game of the round is never listed as benched.
  _syncRoundBench: function(entry, oldPids) {
    var newPids = entry.teamA.concat(entry.teamB);
    var removed = oldPids.filter(function(pid) { return newPids.indexOf(pid) === -1; });
    var inRound = Object.create(null);
    App.state.schedule.forEach(function(e) {
      if (e.round !== entry.round) return;
      e.teamA.concat(e.teamB).forEach(function(pid) { inRound[pid] = true; });
    });
    App.state.schedule.forEach(function(e) {
      if (e.round !== entry.round) return;
      if (!Array.isArray(e.bench)) e.bench = [];
      removed.forEach(function(pid) { if (e.bench.indexOf(pid) === -1) e.bench.push(pid); });
      e.bench = e.bench.filter(function(pid) { return !inRound[pid]; });
    });
  },

  // Players booked more than once in a round, or both playing and benched in
  // it: [{ round, playerId, games, benched }]. Empty for a valid schedule.
  // A finished game does not count — its players are free to play again.
  findRoundConflicts: function() {
    var rounds = Object.create(null), order = [];
    App.state.schedule.forEach(function(e) {
      var r = rounds[e.round];
      if (!r) { r = rounds[e.round] = { games: Object.create(null), bench: Object.create(null), pids: [] }; order.push(e.round); }
      if (e.status !== 'finished') {
        e.teamA.concat(e.teamB).forEach(function(pid) {
          if (!r.games[pid]) { r.games[pid] = 0; r.pids.push(pid); }
          r.games[pid]++;
        });
      }
      (e.bench || []).forEach(function(pid) { r.bench[pid] = true; });
    });
    var out = [];
    order.forEach(function(round) {
      var r = rounds[round];
      r.pids.forEach(function(pid) {
        var benched = !!r.bench[pid];
        if (r.games[pid] > 1 || benched) out.push({ round: round, playerId: pid, games: r.games[pid], benched: benched });
      });
    });
    return out;
  },

  // Apply edited teams to a pending game while keeping its round valid: a
  // player brought in from another pending game of the same round trades
  // places with a player who left this game, so nobody ends up on two courts
  // at once. Returns false (and changes nothing) when that is not possible.
  updateGameTeams: function(gameId, teamA, teamB) {
    var entry = App.state.schedule.find(function(e) { return e.id === gameId; });
    if (!entry || entry.status !== 'pending') return false;
    var newPids = teamA.concat(teamB);
    if (teamA.length === 0 || teamB.length === 0) return false;
    var dup = newPids.some(function(pid, i) { return newPids.indexOf(pid) !== i; });
    if (dup) return false;

    var oldPids = entry.teamA.concat(entry.teamB);
    var incoming = newPids.filter(function(pid) { return oldPids.indexOf(pid) === -1; });
    var outgoing = oldPids.filter(function(pid) { return newPids.indexOf(pid) === -1; });

    var trades = [];
    for (var i = 0; i < incoming.length; i++) {
      var pid = incoming[i];
      var other = App.state.schedule.find(function(e) {
        return e !== entry && e.round === entry.round && e.status !== 'finished' &&
          (e.teamA.indexOf(pid) !== -1 || e.teamB.indexOf(pid) !== -1);
      });
      if (!other) continue;
      if (other.status !== 'pending' || outgoing.length === 0) return false;
      trades.push({ game: other, inPid: outgoing.shift(), outPid: pid });
    }

    trades.forEach(function(t) {
      var team = t.game.teamA.indexOf(t.outPid) !== -1 ? t.game.teamA : t.game.teamB;
      team[team.indexOf(t.outPid)] = t.inPid;
    });
    entry.teamA = teamA.slice();
    entry.teamB = teamB.slice();
    this._syncRoundBench(entry, oldPids);
    App.save();
    return true;
  },

  // Swap a player in a pending game
  swapPlayer: function(gameId, oldPid, newPid) {
    var entry = App.state.schedule.find(function(e) { return e.id === gameId; });
    if (!entry || entry.status !== 'pending') return false;
    if (entry.teamA.indexOf(oldPid) === -1 && entry.teamB.indexOf(oldPid) === -1) return false;
    var swap = function(pid) { return pid === oldPid ? newPid : pid; };
    return this.updateGameTeams(gameId, entry.teamA.map(swap), entry.teamB.map(swap));
  },

  // Remove a pending game
  removeGame: function(gameId) {
    var idx = App.state.schedule.findIndex(function(e) { return e.id === gameId; });
    if (idx === -1) return false;
    var entry = App.state.schedule[idx];
    if (entry.status !== 'pending') return false;
    App.state.schedule.splice(idx, 1);
    App.save();
    return true;
  },

  // Handle player becoming absent — downgrade or remove affected pending/ready games
  // Returns number of affected games
  handlePlayerAbsent: function(playerId) {
    var toRemove = [];
    var affected = 0;
    App.state.schedule.forEach(function(entry) {
      if (entry.status !== 'pending' && entry.status !== 'ready') return;
      var inA = entry.teamA.indexOf(playerId);
      var inB = entry.teamB.indexOf(playerId);
      if (inA === -1 && inB === -1) return;

      affected++;
      var all = entry.teamA.concat(entry.teamB);
      var remaining = all.filter(function(pid) { return pid !== playerId; });

      if (remaining.length < 2) {
        // Not enough players — mark for removal
        toRemove.push(entry.id);
      } else {
        // Downgrade: rebuild teams from remaining players
        var players = remaining.map(function(pid) { return App.state.players[pid]; }).filter(Boolean);
        var split = App.Suggest.splitTeams(players);
        entry.teamA = split.teamA;
        entry.teamB = split.teamB;
        // If was ready, revert to pending
        if (entry.status === 'ready') {
          entry.status = 'pending';
          entry.courtId = null;
        }
      }
    });

    toRemove.forEach(function(id) {
      var idx = App.state.schedule.findIndex(function(e) { return e.id === id; });
      if (idx !== -1) App.state.schedule.splice(idx, 1);
    });

    if (toRemove.length > 0 || App.state.schedule.length > 0) {
      App.save();
    }
    return affected;
  },

  // Remove all pending and ready entries
  clearPending: function() {
    App.state.schedule = App.state.schedule.filter(function(e) {
      return e.status !== 'pending' && e.status !== 'ready';
    });
    App.save();
  },

  // Get schedule stats
  getStats: function() {
    var total = App.state.schedule.length;
    var pending = 0, ready = 0, playing = 0, finished = 0;
    App.state.schedule.forEach(function(e) {
      if (e.status === 'pending') pending++;
      else if (e.status === 'ready') ready++;
      else if (e.status === 'playing') playing++;
      else if (e.status === 'finished') finished++;
    });
    return { total: total, pending: pending, ready: ready, playing: playing, finished: finished };
  },

  // Bench (pause) count per player over rounds whose games are all finished.
  // Uses the round and bench stored on each entry, so a late arrival is not
  // counted as benched for rounds generated before they turned up.
  getBenchCounts: function() {
    var counts = {};
    if (!App.state || App.state.mode !== 'shuffle' || !App.state.schedule || App.state.schedule.length === 0) return counts;
    // Entries written by older clients may lack round/bench — reconstruct first
    App.Storage._ensureScheduleRounds(App.state);
    var rounds = Object.create(null);
    App.state.schedule.forEach(function(e) {
      var r = rounds[e.round] || (rounds[e.round] = { allFinished: true, bench: Object.create(null) });
      if (e.status !== 'finished') r.allFinished = false;
      (e.bench || []).forEach(function(pid) { r.bench[pid] = true; });
    });
    Object.keys(rounds).forEach(function(k) {
      if (!rounds[k].allFinished) return;
      Object.keys(rounds[k].bench).forEach(function(pid) {
        if (App.state.players[pid]) counts[pid] = (counts[pid] || 0) + 1;
      });
    });
    return counts;
  }
};

// ============================================================
// SYNC — Firebase Realtime Database
// ============================================================
App.Sync = {
  db: null,
  ref: null,
  connected: false,
  _listener: null,
  _pushCount: 0,
  _pendingRemote: null,

  // Detach the current listener (if any) without touching session state.
  // Called before every (re)connect so switching sessions never leaves the
  // previous session's listener alive to merge its updates into the new one (#67).
  _detach: function() {
    if (this._listener && this.ref) {
      this.ref.off('value', this._listener);
    }
    this._listener = null;
    this._pendingRemote = null;
    this.connected = false;
  },

  init: function(sessionId, asAdmin, callback) {
    // Check if Firebase SDK is loaded
    if (typeof firebase === 'undefined' || !firebase.database) {
      App.UI.showToast(App.t('firebaseNotLoaded'));
      if (callback) callback(false);
      return false;
    }

    // Initialize Firebase (if not already)
    if (!firebase.apps.length) {
      if (typeof FIREBASE_CONFIG === 'undefined' || !FIREBASE_CONFIG.apiKey || !FIREBASE_CONFIG.databaseURL) {
        App.UI.showToast(App.t('configureFirebase'));
        if (callback) callback(false);
        return false;
      }
      firebase.initializeApp(FIREBASE_CONFIG);
    }

    this._detach();
    this.db = firebase.database();
    this.ref = this.db.ref('sessions/' + sessionId);

    var self = this;

    // Non-admin: verify session exists before joining
    if (!asAdmin) {
      this.ref.once('value').then(function(snapshot) {
        if (!snapshot.exists()) {
          App.UI.showToast(App.t('sessionNotFound'));
          self.ref = null;
          if (callback) callback(false);
          return;
        }
        self._connect(sessionId, false);
        if (callback) callback(true);
      }).catch(function() {
        App.UI.showToast(App.t('sessionNotFound'));
        self.ref = null;
        if (callback) callback(false);
      });
      return true; // async — result via callback
    }

    // Admin: connect immediately (creates session on first push)
    this._connect(sessionId, true);
    if (callback) callback(true);
    return true;
  },

  _connect: function(sessionId, asAdmin) {
    // The role is kept in the local copy of the state (never overwritten by
    // _merge), so a reload reconnects with the same role (#66).
    App.state.isAdmin = !!asAdmin;

    var self = this;
    this._initialLoad = true;
    // Mark connected before attaching: the SDK may deliver the first value
    // synchronously and the initial-load branch pushes through push(), which
    // refuses while not connected.
    this.connected = true;

    // Listen for changes
    this._listener = this.ref.on('value', function(snapshot) {
      var remote = snapshot.val();

      if (self._initialLoad) {
        self._initialLoad = false;
        if (!asAdmin) {
          // Joining device always takes the remote state
          if (remote) self._applyRemote(remote);
          return;
        }
        // Admin: adopt a newer remote copy (this device was closed while
        // another kept working) instead of overwriting it; otherwise publish
        // the local state, which also creates the session on first connect.
        if (remote && remote.lastModified > App.state.lastModified) {
          self._applyRemote(remote);
        } else {
          self.push();
        }
        return;
      }

      if (self._pushCount > 0) {
        // Own echo or a concurrent remote write: keep the latest and decide
        // once the push has settled, instead of dropping it for good (#79)
        self._pendingRemote = remote;
        return;
      }

      if (remote && remote.lastModified > App.state.lastModified) {
        self._applyRemote(remote);
      }
    });

    this._updateStatus('connected', sessionId);

    if (asAdmin) {
      App.state.settings.syncEnabled = true;
      App.Storage.save(); // save locally only; the push happens on initial load
    }
    // Joining device: flags and local save are applied by _merge once the
    // remote state arrives, so the pre-join local session is left untouched (#78)
  },

  _applyRemote: function(remote) {
    this._merge(remote);
    this._blink();
    App.UI.renderAll();
  },

  // A remote update that arrived while a push was in flight
  _applyPendingRemote: function() {
    // Wait for the last in-flight push; only then take the pending update
    if (this._pushCount > 0 || !this.connected) return;
    var remote = this._pendingRemote;
    this._pendingRemote = null;
    if (remote && remote.lastModified > App.state.lastModified) {
      this._applyRemote(remote);
    }
  },

  push: function() {
    if (!this.ref || !this.connected) return;
    this._pushCount++;
    this._blink();
    var self = this;
    this.ref.set(App.state).then(function() {
      self._pushCount--;
      self._applyPendingRemote();
    }).catch(function(err) {
      self._pushCount--;
      console.error('Sync push error:', err);
      self._applyPendingRemote();
    });
  },

  _merge: function(remote) {
    // Preserve local data that should not be overwritten
    var localIsAdmin = App.state.isAdmin;
    var remoteModified = remote.lastModified;
    App.state = App.Storage._ensureState(remote);
    App.state.isAdmin = localIsAdmin;
    App.state.settings.syncEnabled = true;
    // Save to localStorage without bumping lastModified — preserve the remote
    // timestamp so future comparisons use the sender's clock, avoiding clock
    // skew between devices that would silently drop updates. Also make this
    // the last-opened session so a reload lands on it (#78).
    var suffix = App.Storage._keySuffix();
    var key = App.Storage.SESSION_PREFIX + suffix;
    try {
      localStorage.setItem(key, JSON.stringify(App.state));
      localStorage.setItem(App.Storage.LAST_KEY, suffix);
      var index = App.Storage.getIndex();
      if (index.indexOf(suffix) === -1) {
        index.unshift(suffix);
        localStorage.setItem(App.Storage.INDEX_KEY, JSON.stringify(index));
      }
    } catch (e) {
      console.error('Merge save error:', e);
    }
    App.state.lastModified = remoteModified;
  },

  disconnect: function() {
    this._detach();
    App.state.settings.syncEnabled = false;
    App.save();
    this._updateStatus('disconnected');
  },

  _lastSyncTime: null,

  _blink: function() {
    var indicator = document.getElementById('syncIndicator');
    if (indicator.hidden) return;
    this._lastSyncTime = new Date();
    indicator.classList.remove('blink');
    // Force reflow to restart animation
    void indicator.offsetWidth;
    indicator.classList.add('blink');
  },

  _updateStatus: function(status, sessionId) {
    var el = document.getElementById('syncStatus');
    var indicator = document.getElementById('syncIndicator');
    var btnDisconnect = document.getElementById('btnDisconnect');

    if (status === 'connected') {
      el.textContent = App.t('connectedToSession') + (sessionId || App.state.sessionId);
      el.className = 'sync-status connected';
      indicator.hidden = false;
      indicator.className = 'sync-indicator';
      btnDisconnect.hidden = false;
    } else {
      el.textContent = App.t('disconnectedMsg');
      el.className = 'sync-status';
      indicator.hidden = true;
      btnDisconnect.hidden = true;
    }
  },

  // Reconnect with the role this device had (admin unless told otherwise),
  // so a reloaded viewer does not come back as admin and overwrite the
  // live session with its stale copy (#66).
  autoConnect: function(sessionId, asAdmin) {
    var self = this;
    var admin = asAdmin !== false;
    if (typeof firebase !== 'undefined' && firebase.database) {
      this.init(sessionId, admin, function(ok) {
        if (ok) {
          App.UI.renderSync();
        }
      });
      return;
    }
    // Poll for Firebase SDK (loaded via defer)
    var attempts = 0;
    var maxAttempts = 20; // 500ms × 20 = 10s
    var timer = setInterval(function() {
      attempts++;
      if (typeof firebase !== 'undefined' && firebase.database) {
        clearInterval(timer);
        self.init(sessionId, admin, function(ok) {
          if (ok) {
            App.UI.renderSync();
          }
        });
      } else if (attempts >= maxAttempts) {
        clearInterval(timer);
        // Give up silently — session works locally
      }
    }, 500);
  }
};

// ============================================================
// SAVE — Wrapper for save + sync
// ============================================================
App.save = function() {
  App.Storage.save();
  if (App.state.settings.syncEnabled && App.Sync.connected) {
    App.Sync.push();
  }
  App.Lock.checkAutoLock();
};

// ============================================================
// UI — Interface rendering
// ============================================================
App.UI = {
  currentTab: 'board',
  timerInterval: null,

  init: function() {
    this._bindTabs();
    this._bindDashboard();
    this._bindPlayers();
    this._bindCourts();
    this._bindHistory();
    this._bindSync();
    this._bindDebug();
    this._bindModeToggle();
    this._bindWakeLock();
    this._bindFullscreen();
    this._bindZoom();
    this._bindViewOnly();
    this._bindHelp();
    this.startTimers();
  },

  // --- Tabs ---
  _bindTabs: function() {
    var self = this;
    document.getElementById('tabNav').addEventListener('click', function(e) {
      var tab = e.target.closest('.tab');
      if (!tab) return;
      self.showTab(tab.dataset.tab);
    });
  },

  showTab: function(tabName) {
    this.currentTab = tabName;
    App.Analytics.track('tab_switch', { tab_name: tabName });

    // Active tab
    document.querySelectorAll('.tab').forEach(function(t) {
      t.classList.toggle('active', t.dataset.tab === tabName);
    });

    // Active panel
    document.querySelectorAll('.panel').forEach(function(p) {
      p.classList.toggle('active', p.id === 'panel-' + tabName);
    });

    // Render current tab
    this.renderCurrentTab();
  },

  renderCurrentTab: function() {
    switch (this.currentTab) {
      case 'board': this.renderBoard(); break;
      case 'dashboard': this.renderDashboard(); break;
      case 'players': this.renderPlayers(); break;
      case 'queue': this.renderQueue(); break;
      case 'courts': this.renderCourts(); break;
      case 'history': this.renderHistory(); break;
      case 'results': this.renderResults(); break;
      case 'sync': this.renderSync(); break;
      case 'debug': this.renderDebug(); break;
    }
  },

  renderAll: function() {
    this.renderSessionName();
    this._applyShuffleModeUI();
    this.renderCurrentTab();
    this.applyLockState();
    this._applyViewOnly();
    this._applyResultsTabVisibility();
    this._applyZoom();
    this.cacheTimerElements();
  },

  _applyShuffleModeUI: function() {
    if (!document.querySelectorAll) return;
    // Update tab label: Queue → Schedule when in shuffle mode
    var queueTabs = document.querySelectorAll('.tab[data-tab="queue"]');
    if (queueTabs && queueTabs.length > 0) {
      queueTabs[0].textContent = App.Shuffle.isShuffleMode() ? App.t('tabSchedule') : App.t('tabQueue');
    }
  },

  renderSessionName: function() {
    var headerEl = document.getElementById('sessionNameHeader');
    if (!headerEl) return;
    var sessionName = App.state.name;
    if (sessionName) {
      headerEl.textContent = sessionName;
      headerEl.hidden = false;
    } else {
      headerEl.textContent = '';
      headerEl.hidden = true;
    }
  },

  _applyZoom: function() {
    if (!document.body || !document.body.style) return;
    var zoom = parseFloat(localStorage.getItem('badminton_zoom')) || 1;
    document.body.style.zoom = zoom === 1 ? '' : zoom;
  },

  _applyResultsTabVisibility: function() {
    if (!App.state || !document.body || !document.body.classList) return;
    var show = App.state.settings.showResults;
    var isAdmin = !document.body.classList.contains('player-mode');
    var tab = document.querySelector('.tab[data-tab="results"]');
    if (tab) {
      // In player mode, respect the setting; in admin mode, always show
      tab.style.display = (!show && !isAdmin) ? 'none' : '';
    }
  },

  _applyViewOnly: function() {
    var viewOnly = App.Lock.isViewOnly();
    var cl = document.body && document.body.classList;
    if (cl) {
      if (viewOnly) cl.add('view-only'); else cl.remove('view-only');
    }
    var icon = document.getElementById('viewOnlyIndicator');
    if (icon) icon.hidden = !viewOnly;
    var cb = document.getElementById('viewOnlyDevice');
    if (cb) cb.checked = localStorage.getItem('badminton_viewonly') === '1';
  },

  applyLockState: function() {
    var locked = App.Lock.isLocked();
    if (document.body && document.body.classList) {
      document.body.classList.toggle('session-locked', locked);
    }
    var lockIcon = document.getElementById('lockIndicator');
    if (lockIcon) lockIcon.hidden = !locked;
  },

  // --- Dashboard ---
  _bindDashboard: function() {
    var self = this;
    document.getElementById('btnNewSession').addEventListener('click', function() {
      var html = '<h2>' + App.t('newSession') + '</h2>';
      html += '<p style="margin-bottom:12px; color:var(--text-secondary); font-size:13px;">' + App.t('confirmNewSession') + '</p>';
      html += '<label style="font-size:13px; color:var(--text-secondary);">' + App.t('sessionNameLabel') + '</label>';
      html += '<input type="text" id="sessionNameInput" placeholder="' + App.t('sessionNamePlaceholder') + '" style="display:block; width:100%; box-sizing:border-box; padding:12px; border:1px solid var(--border); border-radius:var(--radius-sm); font-size:16px; margin:6px 0 12px;">';
      html += '<label style="font-size:13px; color:var(--text-secondary);">' + App.t('numberOfCourts') + '</label>';
      html += '<select id="sessionCourtCount" style="display:block; width:100%; box-sizing:border-box; padding:12px; border:1px solid var(--border); border-radius:var(--radius-sm); font-size:16px; margin:6px 0 12px;">';
      for (var cc = 1; cc <= 10; cc++) {
        html += '<option value="' + cc + '"' + (cc === 4 ? ' selected' : '') + '>' + cc + '</option>';
      }
      html += '</select>';
      html += '<label style="font-size:13px; color:var(--text-secondary);">' + App.t('sessionMode') + '</label>';
      html += '<div style="display:flex; gap:8px; margin:6px 0 16px;">';
      html += '<label style="flex:1; display:flex; flex-direction:column; gap:4px; padding:10px 12px; border:2px solid var(--border); border-radius:var(--radius-sm); cursor:pointer;" id="modeQueueLabel">';
      html += '<div style="display:flex; align-items:center; gap:6px;"><input type="radio" name="sessionMode" value="queue" checked> <strong>' + App.t('modeQueue') + '</strong></div>';
      html += '<div style="font-size:12px; color:var(--text-secondary); padding-left:22px;">' + App.t('modeQueueDesc') + '</div>';
      html += '</label>';
      html += '<label style="flex:1; display:flex; flex-direction:column; gap:4px; padding:10px 12px; border:2px solid var(--border); border-radius:var(--radius-sm); cursor:pointer;" id="modeShuffleLabel">';
      html += '<div style="display:flex; align-items:center; gap:6px;"><input type="radio" name="sessionMode" value="shuffle"> <strong>' + App.t('modeShuffle') + '</strong></div>';
      html += '<div style="font-size:12px; color:var(--text-secondary); padding-left:22px;">' + App.t('modeShuffleDesc') + '</div>';
      html += '</label>';
      html += '</div>';
      html += '<div class="btn-row">';
      html += '<button class="btn btn-success" id="btnNewSessionOk">' + App.t('ok') + '</button>';
      html += '<button class="btn btn-secondary" id="btnNewSessionCancel">' + App.t('cancelAction') + '</button>';
      html += '</div>';

      self.showModal(html);
      document.getElementById('sessionNameInput').focus();

      // Highlight selected mode
      var modeRadios = document.querySelectorAll('input[name="sessionMode"]');
      modeRadios.forEach(function(r) {
        r.addEventListener('change', function() {
          document.getElementById('modeQueueLabel').style.borderColor = r.value === 'queue' ? 'var(--primary)' : 'var(--border)';
          document.getElementById('modeShuffleLabel').style.borderColor = r.value === 'shuffle' ? 'var(--primary)' : 'var(--border)';
        });
      });
      document.getElementById('modeQueueLabel').style.borderColor = 'var(--primary)';

      document.getElementById('btnNewSessionOk').addEventListener('click', function() {
        var name = document.getElementById('sessionNameInput').value.trim();
        var modeEl = document.querySelector('input[name="sessionMode"]:checked');
        var mode = modeEl ? modeEl.value : 'queue';
        var courtCountEl = document.getElementById('sessionCourtCount');
        var courtCount = courtCountEl ? parseInt(courtCountEl.value, 10) : 4;
        if (isNaN(courtCount) || courtCount < 1 || courtCount > 10) courtCount = 4;
        var courtNumbers = [];
        for (var ci = 1; ci <= courtCount; ci++) courtNumbers.push(ci);
        App.Session.create(name, mode);
        App.Session.initCourts(courtNumbers);
        App.Utils.updateUrlSession(App.state.sessionId);
        App.Sync.autoConnect(App.state.sessionId);
        App.Analytics.track('session_create', { court_count: courtCount, mode: mode });
        App.UI.hideModal();
        App.UI.renderAll();
        App.UI.showToast(App.t('newSessionCreated'));
      });
      document.getElementById('btnNewSessionCancel').addEventListener('click', function() {
        App.UI.hideModal();
      });
      document.getElementById('sessionNameInput').addEventListener('keydown', function(e) {
        if (e.key === 'Enter') document.getElementById('btnNewSessionOk').click();
      });
    });

    document.getElementById('sessionNameHeader').addEventListener('click', function() {
      if (App.Lock.isReadOnly()) return;
      var html = '<h2>' + App.t('sessionNameLabel') + '</h2>';
      html += '<input type="text" id="editSessionNameInput" value="' + App.UI._esc(App.state.name || '') + '" placeholder="' + App.t('sessionNamePlaceholder') + '" style="display:block; width:100%; box-sizing:border-box; padding:12px; border:1px solid var(--border); border-radius:var(--radius-sm); font-size:16px; margin-bottom:16px;">';
      html += '<div class="btn-row">';
      html += '<button class="btn btn-success" id="btnEditSessionNameOk">' + App.t('ok') + '</button>';
      html += '<button class="btn btn-secondary" id="btnEditSessionNameCancel">' + App.t('cancelAction') + '</button>';
      html += '</div>';
      self.showModal(html);
      var input = document.getElementById('editSessionNameInput');
      input.focus();
      input.select();
      document.getElementById('btnEditSessionNameOk').addEventListener('click', function() {
        App.state.name = input.value.trim();
        App.Analytics.track('session_name_changed');
        App.save();
        App.UI.hideModal();
        self.renderSessionName();
      });
      document.getElementById('btnEditSessionNameCancel').addEventListener('click', function() { App.UI.hideModal(); });
      input.addEventListener('keydown', function(e) { if (e.key === 'Enter') document.getElementById('btnEditSessionNameOk').click(); });
    });

    document.getElementById('btnResetToday').addEventListener('click', function() {
      self.showConfirm(App.t('confirmResetDay'), function() {
        App.Session.resetToday();
      });
    });

    document.getElementById('btnExport').addEventListener('click', function() {
      App.Storage.exportJSON();
    });

    document.getElementById('btnImport').addEventListener('click', function() {
      document.getElementById('importFile').click();
    });

    document.getElementById('importFile').addEventListener('change', function(e) {
      if (e.target.files.length) {
        App.Storage.importJSON(e.target.files[0]);
        e.target.value = '';
      }
    });

    document.getElementById('btnApplyCourts').addEventListener('click', function() {
      var input = document.getElementById('courtNumbers').value;
      var numbers = input.split(',').map(function(s) { return parseInt(s.trim()); }).filter(function(n) { return !isNaN(n) && n > 0; });
      if (numbers.length === 0) {
        App.UI.showToast(App.t('enterCourtNumbers'));
        return;
      }
      if (numbers.length > 10) {
        App.UI.showToast(App.t('maxCourts'));
        return;
      }
      if (!App.Session.initCourts(numbers)) {
        App.UI.showToast(App.t('courtOccupiedCannotRemove'));
        return;
      }
      App.save();
      App.UI.renderAll();
      App.UI.showToast(App.t('courtsUpdated') + numbers.join(', '));
    });

    document.getElementById('showResultsTab').addEventListener('change', function() {
      App.state.settings.showResults = this.checked;
      App.Analytics.track('results_tab_toggled', { enabled: this.checked });
      App.save();
      App.UI._applyResultsTabVisibility();
    });

    document.getElementById('resultsLimit').addEventListener('change', function() {
      App.state.settings.resultsLimit = this.value ? parseInt(this.value) : null;
      App.Analytics.track('results_limit_changed', { limit: this.value || 'all' });
      App.save();
    });

    document.getElementById('btnLockSession').addEventListener('click', function() {
      App.Lock.lock();
    });

    document.getElementById('btnUnlockSession').addEventListener('click', function() {
      App.Lock.unlock();
    });

    document.getElementById('clearQueueOnLock').addEventListener('change', function() {
      App.state.settings.clearQueueOnLock = this.checked;
      App.save();
    });

    document.getElementById('autoLockEnabled').addEventListener('change', function() {
      var timeInput = document.getElementById('autoLockTime');
      var status = document.getElementById('autoLockStatus');
      if (this.checked) {
        timeInput.hidden = false;
        timeInput.focus();
        status.hidden = true;
      } else {
        timeInput.hidden = true;
        timeInput.value = '';
        App.state.settings.autoLockTime = null;
        App.save();
        status.textContent = App.t('autoLockDisabled');
        status.className = 'auto-lock-status disabled';
        status.hidden = false;
      }
    });

    document.getElementById('autoLockTime').addEventListener('change', function() {
      var time = this.value || null;
      App.state.settings.autoLockTime = time;
      App.save();
      var status = document.getElementById('autoLockStatus');
      if (time) {
        status.textContent = App.t('autoLockAt') + time;
        status.className = 'auto-lock-status active';
        status.hidden = false;
      } else {
        status.hidden = true;
      }
    });
  },

  renderDashboard: function() {
    var present = App.Players.getPresent();
    var playing = present.filter(function(p) { return App.Players.isOnCourt(p.id); });
    var isShuffle = App.Shuffle.isShuffleMode();
    var activeCourts = Object.values(App.state.courts).filter(function(c) { return c.active; });
    var occupiedCourts = activeCourts.filter(function(c) { return c.occupied; });
    var totalGames = App.Matches.getFinished().length;

    var statsHtml = '<div class="stat-card"><div class="stat-value">' + present.length + '</div><div class="stat-label">' + App.t('statPresent') + '</div></div>' +
      '<div class="stat-card"><div class="stat-value">' + playing.length + '</div><div class="stat-label">' + App.t('statPlaying') + '</div></div>';

    if (isShuffle) {
      var schStats = App.Shuffle.getStats();
      statsHtml += '<div class="stat-card"><div class="stat-value">' + (schStats.pending + schStats.ready) + '</div><div class="stat-label">' + App.t('statScheduled') + '</div></div>';
    } else {
      statsHtml += '<div class="stat-card"><div class="stat-value">' + App.state.waitingQueue.length + '</div><div class="stat-label">' + App.t('statInQueue') + '</div></div>';
    }

    statsHtml += '<div class="stat-card"><div class="stat-value">' + occupiedCourts.length + '/' + activeCourts.length + '</div><div class="stat-label">' + App.t('statCourtsOccupied') + '</div></div>' +
      '<div class="stat-card"><div class="stat-value">' + totalGames + '</div><div class="stat-label">' + App.t('statGamesPlayed') + '</div></div>';

    document.getElementById('statsGrid').innerHTML = statsHtml;

    // Update court numbers in input
    var courtNums = Object.values(App.state.courts).map(function(c) { return c.displayNumber; });
    document.getElementById('courtNumbers').value = courtNums.join(',');

    // Update display settings
    document.getElementById('showResultsTab').checked = App.state.settings.showResults !== false;
    document.getElementById('resultsLimit').value = App.state.settings.resultsLimit || '';

    // Update lock controls
    var locked = App.Lock.isLocked();
    var autoTime = App.state.settings.autoLockTime;
    document.getElementById('btnLockSession').hidden = locked;
    document.getElementById('btnUnlockSession').hidden = !locked;
    document.getElementById('clearQueueOnLock').checked = !!App.state.settings.clearQueueOnLock;
    document.getElementById('autoLockEnabled').checked = !!autoTime;
    document.getElementById('autoLockTime').value = autoTime || '';
    document.getElementById('autoLockTime').hidden = !autoTime;
    var status = document.getElementById('autoLockStatus');
    if (autoTime) {
      status.textContent = App.t('autoLockAt') + autoTime;
      status.className = 'auto-lock-status active';
      status.hidden = false;
    } else {
      status.hidden = true;
    }
  },

  // --- Players ---
  _bindPlayers: function() {
    var self = this;

    document.getElementById('btnAddPlayer').addEventListener('click', function() {
      self._addPlayerFromInput();
    });

    document.getElementById('btnRemoveAllPlayers').addEventListener('click', function() {
      self.showConfirm(App.t('confirmRemoveAll'), function() {
        var removed = App.Players.removeAll();
        if (removed > 0) {
          App.Analytics.track('player_remove_all', { removed_count: removed });
          self.renderPlayers();
          self.renderQueue();
        }
      });
    });

    document.getElementById('btnRenumberPlayers').addEventListener('click', function() {
      if (App.Lock.isReadOnly()) return;
      self.showConfirm(App.t('confirmRenumber'), function() {
        App.Players.renumber();
        App.Analytics.track('players_renumbered');
        App.UI.showToast(App.t('playersRenumbered'));
        self.renderPlayers();
        self.renderQueue();
        self.renderBoard();
      });
    });

    document.getElementById('btnBulkAddPlayers').addEventListener('click', function() {
      if (App.Lock.isReadOnly()) return;
      self._showBulkAddDialog();
    });

    document.getElementById('playerNameInput').addEventListener('keydown', function(e) {
      if (e.key === 'Enter') {
        self._addPlayerFromInput();
      }
    });

    document.getElementById('btnEmojiToggle').addEventListener('click', function() {
      if (App.Lock.isReadOnly()) return;
      var picker = document.getElementById('emojiPicker');
      if (!picker.hidden) {
        self._hideEmojiPicker();
        return;
      }
      var input = document.getElementById('playerNameInput');
      var name = input.value.trim();
      if (!name) return;
      self._showEmojiPicker(name, 'emojiPickName');
    });

    // Event delegation for buttons in the list
    document.getElementById('playerList').addEventListener('click', function(e) {
      if (App.Lock.isReadOnly()) return;
      var btn = e.target.closest('[data-action]');
      if (!btn) return;
      var row = btn.closest('[data-id]');
      if (!row) return;
      var playerId = row.dataset.id;
      var action = btn.dataset.action;

      switch (action) {
        case 'mark-present':
          App.Players.markPresent(playerId);
          App.Analytics.track('player_mark_present', { present_count: App.Players.getPresent().length });
          App.save();
          self.renderPlayers();
          self.renderQueue();
          break;
        case 'mark-absent':
          App.Players.markAbsent(playerId);
          App.save();
          self.renderPlayers();
          self.renderQueue();
          break;
        case 'add-to-queue':
          App.Queue.add(playerId);
          App.save();
          self.renderPlayers();
          self.renderQueue();
          break;
        case 'remove-from-queue':
          App.Queue.remove(playerId);
          App.save();
          self.renderPlayers();
          self.renderQueue();
          break;
        case 'rename':
          self._showRenameDialog(playerId);
          break;
        case 'set-wish':
          self._showWishDialog(playerId);
          break;
        case 'delete':
          self.showConfirm(App.t('confirmDeletePlayer') + App.UI._pname(App.state.players[playerId]) + App.t('confirmDeleteSuffix'), function() {
            App.Players.remove(playerId);
            App.Analytics.track('player_remove');
            App.save();
            self.renderPlayers();
            self.renderQueue();
          });
          break;
      }
    });
  },

  _emojiAnimals: ['🐶','🐱','🐰','🦊','🐼','🐸','🐯','🐨','🦁','🐮','🐷','🐵','🐔','🦄','🐢','🐬','🦋','🐝'],

  _hasNameDuplicate: function(name, excludeId) {
    var lower = App.Players.normalizeName(name).toLowerCase();
    var players = App.state.players;
    for (var id in players) {
      if (id === excludeId) continue;
      if (App.Players.normalizeName(players[id].name).toLowerCase() === lower) return true;
    }
    return false;
  },

  _showEmojiPicker: function(name, hintKey) {
    var self = this;
    var picker = document.getElementById('emojiPicker');
    var hint = document.getElementById('emojiHint');
    var chips = document.getElementById('emojiChips');

    hint.textContent = App.t(hintKey || 'emojiHint');
    var html = '';
    self._emojiAnimals.forEach(function(emoji) {
      html += '<button data-emoji="' + emoji + '">' + emoji + '</button>';
    });
    if (hintKey === 'emojiHint') {
      html += '<button class="emoji-skip" data-emoji="">' + App.t('emojiSkip') + '</button>';
    }
    chips.innerHTML = html;
    picker.hidden = false;

    chips.onclick = function(e) {
      if (App.Lock.isReadOnly()) return;
      var btn = e.target.closest('[data-emoji]');
      if (!btn) return;
      var emoji = btn.dataset.emoji;
      var finalName = emoji ? name + ' ' + emoji : name;
      App.Analytics.track('emoji_pick', { has_emoji: !!emoji });
      self._doAddPlayer(finalName);
      picker.hidden = true;
      chips.onclick = null;
    };
  },

  _hideEmojiPicker: function() {
    var picker = document.getElementById('emojiPicker');
    picker.hidden = true;
  },

  _doAddPlayer: function(name) {
    // Every add path ends here (input, duplicate picker, emoji toggle) — guard
    // once so the picker cannot bypass the lock (#75)
    if (App.Lock.isReadOnly()) return;
    var input = document.getElementById('playerNameInput');
    var id = App.Players.add(name);
    if (id) {
      App.Analytics.track('player_add', { player_count: Object.keys(App.state.players).length });
      input.value = '';
      input.focus();
      this.renderPlayers();
      App.UI.showToast(name + App.t('playerAdded'));
    }
  },

  _addPlayerFromInput: function() {
    if (App.Lock.isReadOnly()) return;
    var input = document.getElementById('playerNameInput');
    var name = input.value.trim();
    if (!name) return;

    if (this._hasNameDuplicate(name)) {
      App.Analytics.track('emoji_duplicate', { name: name });
      this._showEmojiPicker(name);
      return;
    }

    this._hideEmojiPicker();
    this._doAddPlayer(name);
  },

  renderPlayers: function() {
    var players = App.Players.getSorted();
    var html = '';
    var benchCounts = App.Shuffle.getBenchCounts();

    players.forEach(function(p) {
      var status = App.Players.getStatus(p.id);
      var statusClass = 'status-' + (status === 'present' ? 'waiting' : status);
      var statusBadge = '';
      var queuePos = App.Queue.getPosition(p.id);

      switch (status) {
        case 'playing':
          var courtId = App.Players.getCourtId(p.id);
          var courtObj = courtId ? App.state.courts[courtId] : null;
          statusBadge = '<span class="player-status-badge playing">' + App.t('court') + (courtObj ? courtObj.displayNumber : '?') + '</span>';
          break;
        case 'waiting':
          statusBadge = '<span class="player-status-badge waiting">' + App.t('queuePos') + (queuePos + 1) + '</span>';
          break;
        case 'absent':
          statusBadge = '<span class="player-status-badge absent">' + App.t('absent') + '</span>';
          break;
        default:
          statusBadge = '<span class="player-status-badge absent">' + App.t('presentStatus') + '</span>';
      }

      var wishText = '';
      if (Array.isArray(p.wishedPartners) && p.wishedPartners.length > 0) {
        var wishParts = [];
        p.wishedPartners.forEach(function(wid) {
          var wp = App.state.players[wid];
          if (!wp) return;
          var fulfilled = Array.isArray(p.wishesFulfilled) && p.wishesFulfilled.indexOf(wid) !== -1;
          wishParts.push(
            (fulfilled ? '&#10003; ' : '&#9829; ') +
            App.UI._pname(wp) +
            (fulfilled ? App.t('wishFulfilled') : '')
          );
        });
        if (wishParts.length > 0) {
          wishText = '<div class="player-wish">' + wishParts.join(', ') + '</div>';
        }
      }

      html += '<div class="player-row ' + statusClass + '" data-id="' + p.id + '">' +
        '<span class="player-number">' + (p.number || '-') + '</span>' +
        '<div class="player-info">' +
          '<span class="player-name">' + App.UI._pname(p) + '</span>' +
          wishText +
        '</div>' +
        '<span class="player-games">' + App.tGames(p.gamesPlayed) +
          (benchCounts[p.id] ? ' · ' + App.tBench(benchCounts[p.id]) : '') +
        '</span>' +
        statusBadge +
        '<div class="player-actions">';

      if (!p.present) {
        html += '<button class="btn btn-success btn-xs" data-action="mark-present">' + App.t('arrived') + '</button>';
      } else {
        if (status !== 'playing') {
          html += '<button class="btn btn-secondary btn-xs" data-action="mark-absent">' + App.t('left') + '</button>';
        }
        if (status !== 'playing' && queuePos === -1) {
          html += '<button class="btn btn-warning btn-xs" data-action="add-to-queue">' + App.t('toQueue') + '</button>';
        }
        if (queuePos !== -1) {
          html += '<button class="btn btn-secondary btn-xs" data-action="remove-from-queue">' + App.t('fromQueue') + '</button>';
        }
      }

      html += '<button class="btn btn-secondary btn-xs" data-action="rename" title="' + App.t('editPlayerName') + '">&#9998;</button>';
      html += '<button class="btn btn-secondary btn-xs" data-action="set-wish" title="' + App.t('wishPlayWith') + '" style="color:#e11d48">&#9829;</button>';
      if (status !== 'playing') {
        html += '<button class="btn btn-danger btn-xs" data-action="delete" title="' + App.t('deletePlayer') + '">&#10005;</button>';
      }

      html += '</div></div>';
    });

    if (players.length === 0) {
      html = '<div style="text-align:center; color:var(--text-secondary); padding:20px;">' + App.t('addPlayersHint') + '</div>';
    }

    document.getElementById('playerList').innerHTML = html;
  },

  _namePrefixes: ['van', 'von', 'de', 'del', 'den', 'der', 'di', 'du', 'el', 'la', 'le', 'lo', 'al', 'bin', 'ibn', 'mac', 'mc', 'o'],

  _shortenName: function(name) {
    var parts = name.split(/\s+/);
    if (parts.length < 2) return name;

    // Consume leading lowercase prefixes + main last name word
    var lastParts = [];
    var i = 0;
    // Collect lowercase prefixes (van, de, von, ...)
    while (i < parts.length - 1 && this._namePrefixes.indexOf(parts[i].toLowerCase()) !== -1) {
      lastParts.push(parts[i]);
      i++;
    }
    // Next word is the main last name
    if (i < parts.length) {
      lastParts.push(parts[i]);
      i++;
    }
    // Bail out if no first name remains
    if (i >= parts.length) return name;

    var first = parts.slice(i).join(' ');
    // Build initials: prefixes lowercase, main last name uppercase, hyphenated split
    var prefixes = this._namePrefixes;
    var initials = lastParts.map(function(p, idx) {
      var letter = p.split('-').map(function(h) { return h.charAt(0); }).join('-');
      return (idx < lastParts.length - 1 && prefixes.indexOf(p.toLowerCase()) !== -1)
        ? letter.toLowerCase() : letter.toUpperCase();
    }).join('');

    return first + ' ' + initials;
  },

  _showBulkAddDialog: function() {
    var self = this;
    var html = '<h2>' + App.t('bulkAddTitle') + '</h2>';
    html += '<textarea id="bulkAddTextarea" rows="10" placeholder="' + this._esc(App.t('bulkAddHint')) + '" style="display:block; width:100%; box-sizing:border-box; padding:12px; border:1px solid var(--border); border-radius:var(--radius-sm); font-size:16px; font-family:inherit; resize:vertical; margin-bottom:12px;"></textarea>';
    html += '<label style="display:flex; align-items:center; gap:8px; margin-bottom:8px; cursor:pointer;">';
    html += '<input type="checkbox" id="bulkAddShorten" checked>';
    html += '<span>' + App.t('bulkAddShortenNames') + '</span>';
    html += '</label>';
    html += '<label style="display:flex; align-items:center; gap:8px; margin-bottom:16px; cursor:pointer;">';
    html += '<input type="checkbox" id="bulkAddPresent" checked>';
    html += '<span>' + App.t('bulkAddMarkPresent') + '</span>';
    html += '</label>';
    html += '<div class="btn-row">';
    html += '<button class="btn btn-success" id="btnBulkAddSubmit">' + App.t('bulkAddSubmit') + '</button>';
    html += '<button class="btn btn-secondary" id="btnBulkAddCancel">' + App.t('cancelAction') + '</button>';
    html += '</div>';

    this.showModal(html);
    document.getElementById('bulkAddTextarea').focus();

    var doAdd = function() {
      var text = document.getElementById('bulkAddTextarea').value;
      var shortenNames = document.getElementById('bulkAddShorten').checked;
      var markPresent = document.getElementById('bulkAddPresent').checked;
      var lines = text.split(/\n/).map(function(l) { return l.trim(); }).filter(function(l) { return l.length > 0; });
      if (lines.length === 0) return;

      var added = 0;
      var skipped = 0;
      lines.forEach(function(name) {
        if (shortenNames) name = self._shortenName(name);
        if (self._hasNameDuplicate(name)) {
          skipped++;
          return;
        }
        var id = App.Players.add(name);
        if (id) {
          if (markPresent) App.Players.markPresent(id);
          added++;
        }
      });

      if (added > 0) {
        App.Analytics.track('player_bulk_add', { added_count: added, skipped_count: skipped });
        App.save();
        self.renderPlayers();
        self.renderQueue();
        self.renderBoard();
      }
      self.hideModal();
      if (added > 0) {
        var msg = added + App.t('bulkAddDone');
        if (skipped > 0) msg += ' (' + skipped + App.t('bulkAddDuplicateSkipped') + ')';
        self.showToast(msg);
      }
    };

    document.getElementById('btnBulkAddSubmit').addEventListener('click', doAdd);
    document.getElementById('btnBulkAddCancel').addEventListener('click', function() {
      self.hideModal();
    });
  },

  _showRenameDialog: function(playerId) {
    var player = App.state.players[playerId];
    if (!player) return;
    var self = this;

    var html = '<h2>' + App.t('editPlayerName') + '</h2>';
    html += '<input type="text" id="renameInput" value="' + this._esc(player.name) + '" style="display:block; width:100%; box-sizing:border-box; padding:12px; border:1px solid var(--border); border-radius:var(--radius-sm); font-size:16px; margin-bottom:12px;">';
    html += '<div style="margin-bottom:12px;"><button class="btn btn-secondary btn-sm" id="btnRenameEmoji">🐾 ' + App.t('emojiToggleTooltip') + '</button></div>';
    html += '<div id="renameEmojiChips" class="emoji-chips" hidden style="margin-bottom:12px;"></div>';
    html += '<div class="btn-row">';
    html += '<button class="btn btn-success" id="btnRenameSave">' + App.t('ok') + '</button>';
    html += '<button class="btn btn-secondary" id="btnRenameCancel">' + App.t('cancelAction') + '</button>';
    html += '</div>';

    this.showModal(html);

    var input = document.getElementById('renameInput');
    input.focus();
    input.select();

    // Emoji toggle
    var chips = document.getElementById('renameEmojiChips');
    var chipsHtml = '';
    self._emojiAnimals.forEach(function(emoji) {
      chipsHtml += '<button data-emoji="' + emoji + '">' + emoji + '</button>';
    });
    chips.innerHTML = chipsHtml;

    document.getElementById('btnRenameEmoji').addEventListener('click', function() {
      chips.hidden = !chips.hidden;
    });

    chips.onclick = function(e) {
      var btn = e.target.closest('[data-emoji]');
      if (!btn) return;
      input.value = input.value.trim() + ' ' + btn.dataset.emoji;
      input.focus();
    };

    var doRename = function() {
      var newName = input.value;
      if (App.Players.rename(playerId, newName)) {
        App.Analytics.track('player_renamed');
        App.UI.showToast(App.t('playerRenamed'));
        App.UI.hideModal();
        self.renderPlayers();
        self.renderQueue();
        self.renderBoard();
      }
    };

    document.getElementById('btnRenameSave').addEventListener('click', function() { doRename(); });
    document.getElementById('btnRenameCancel').addEventListener('click', function() { App.UI.hideModal(); });
    input.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') doRename();
    });
  },

  _showWishDialog: function(playerId) {
    var player = App.state.players[playerId];
    if (!player) return;
    if (!Array.isArray(player.wishedPartners)) player.wishedPartners = [];

    var present = App.Players.getPresent().filter(function(p) { return p.id !== playerId; });
    var html = '<h2>' + App.t('wishFor') + App.UI._pname(player) + '</h2>';
    html += '<p style="color:var(--text-secondary); font-size:13px; margin-bottom:12px;">' + App.t('selectPartner') + '</p>';
    if (App.Shuffle.isShuffleMode()) {
      html += '<p style="color:var(--warning); font-size:12px; margin-bottom:12px;">' + App.t('wishShuffleHint') + '</p>';
    }
    html += '<div class="modal-player-list" id="wishPlayerList">';

    // "Clear all" option
    html += '<div class="modal-player-item' + (player.wishedPartners.length === 0 ? ' selected' : '') + '" data-wish-id="">' +
      '<span>' + App.t('noWish') + '</span></div>';

    present.forEach(function(p) {
      var selected = player.wishedPartners.indexOf(p.id) !== -1 ? ' selected' : '';
      html += '<div class="modal-player-item' + selected + '" data-wish-id="' + p.id + '">' +
        '<span style="font-weight:700; color:var(--primary); margin-right:6px;">' + (p.number || '-') + '</span>' +
        '<span>' + App.UI._pname(p) + '</span></div>';
    });

    html += '</div>';
    html += '<div class="btn-row"><button class="btn btn-secondary" onclick="App.UI.hideModal()">' + App.t('closeBtn') + '</button></div>';

    this.showModal(html);

    // Selection handler — multi-select toggle
    document.getElementById('modalContent').addEventListener('click', function(e) {
      var item = e.target.closest('.modal-player-item');
      if (!item) return;
      var wishId = item.dataset.wishId;

      if (!wishId) {
        // "No preference" — clear all
        App.Players.setWish(playerId, null);
        App.Analytics.track('wish_set', { wish_count: 0 });
        App.UI.showToast(App.t('wishRemoved'));
      } else {
        // Toggle this partner
        App.Players.setWish(playerId, wishId);
        var isNowWished = player.wishedPartners.indexOf(wishId) !== -1;
        App.Analytics.track('wish_set', { wish_count: player.wishedPartners.length });
        App.UI.showToast(isNowWished ? App.t('wishSet') : App.t('wishRemoved'));
      }

      // Update visual state without closing
      var list = document.getElementById('wishPlayerList');
      if (list) {
        var noWishItem = list.querySelector('[data-wish-id=""]');
        if (noWishItem) {
          noWishItem.classList.toggle('selected', player.wishedPartners.length === 0);
        }
        list.querySelectorAll('[data-wish-id]').forEach(function(el) {
          var wid = el.dataset.wishId;
          if (wid) {
            el.classList.toggle('selected', player.wishedPartners.indexOf(wid) !== -1);
          }
        });
      }

      App.UI.renderPlayers();
    });
  },

  // --- Queue ---
  renderQueue: function() {
    if (App.Shuffle.isShuffleMode()) {
      this._renderScheduleTab();
      return;
    }

    var queue = App.state.waitingQueue;
    var html = '';

    document.getElementById('queueCount').textContent = queue.length;

    queue.forEach(function(pid, idx) {
      var p = App.state.players[pid];
      if (!p) return;

      html += '<div class="queue-item" draggable="true" data-id="' + pid + '" data-index="' + idx + '">' +
        '<span class="drag-handle">&#9776;</span>' +
        '<span class="queue-pos">' + (idx + 1) + '</span>' +
        '<span class="queue-number">#' + (p.number || '?') + '</span>' +
        '<span class="queue-name">' + App.UI._pname(p) + '</span>' +
        '<span class="queue-wait">' + App.tGames(p.gamesPlayed) + '</span>' +
        '<span class="queue-timer" data-queue-start="' + (p.queueEntryTime || 0) + '">' +
          App.Utils.formatWaitMinutes(p.queueEntryTime ? Date.now() - p.queueEntryTime : 0) + '</span>' +
        '<button class="btn btn-secondary btn-xs" data-action="queue-to-end" data-pid="' + pid + '">&darr;</button>' +
        '<button class="btn btn-danger btn-xs" data-action="queue-remove" data-pid="' + pid + '">&#10005;</button>' +
        '</div>';
    });

    if (queue.length === 0) {
      html = '<div style="text-align:center; color:var(--text-secondary); padding:20px;">' + App.t('queueEmpty') + '</div>';
    }

    var queueList = document.getElementById('queueList');
    queueList.innerHTML = html;

    // Bind drag-and-drop and buttons (once — container element persists across renders)
    if (!queueList._bound) {
      App.DnD.init(queueList);
      this._bindQueueActions(queueList);
      queueList._bound = true;
    }
    this.cacheTimerElements();
  },

  _renderScheduleTab: function() {
    var schedule = App.state.schedule;
    var stats = App.Shuffle.getStats();

    document.getElementById('queueCount').textContent = stats.pending + stats.ready;

    // Action buttons
    var hasPending = stats.pending + stats.ready > 0;
    var html = '<div class="btn-row" style="margin-bottom:12px;">';
    html += '<button class="btn btn-primary btn-sm" data-action="schedule-generate" data-rounds="1">' + App.t('shuffleAdd1Round') + '</button>';
    html += '<button class="btn btn-primary btn-sm" data-action="schedule-generate" data-rounds="5">' + App.t('shuffleAdd5Rounds') + '</button>';
    html += '<button class="btn btn-success btn-sm" data-action="schedule-create-game">+ ' + App.t('shuffleCreateGame') + '</button>';
    if (hasPending) {
      html += '<button class="btn btn-warning btn-sm" data-action="schedule-reshuffle">' + App.t('shuffleReshuffle') + '</button>';
      html += '<button class="btn btn-danger btn-sm" data-action="schedule-clear-pending">' + App.t('shuffleClearPending') + '</button>';
    }
    if (schedule.length > 0) {
      html += '<button class="btn btn-secondary btn-sm" data-action="schedule-print">🖨 ' + App.t('printSchedule') + '</button>';
    }
    html += '</div>';

    if (schedule.length === 0) {
      html += '<div style="text-align:center; color:var(--text-secondary); padding:20px;">' + App.t('scheduleEmpty') + '</div>';
    } else {
      // Group by status
      var gameNum = 0;
      schedule.forEach(function(entry) {
        gameNum++;
        var statusClass = entry.status;
        var teamANames = entry.teamA.map(function(pid) {
          var p = App.state.players[pid];
          return p ? ('#' + p.number + '\u00a0' + App.UI._pname(p)) : '?';
        }).join(' + ');
        var teamBNames = entry.teamB.map(function(pid) {
          var p = App.state.players[pid];
          return p ? ('#' + p.number + '\u00a0' + App.UI._pname(p)) : '?';
        }).join(' + ');

        var courtLabel = '';
        if (entry.courtId && App.state.courts[entry.courtId]) {
          courtLabel = ' — ' + App.t('court') + App.state.courts[entry.courtId].displayNumber;
        }

        html += '<div class="schedule-game ' + statusClass + '" data-schedule-id="' + entry.id + '">';
        html += '<div style="display:flex; justify-content:space-between; align-items:center;">';
        html += '<span style="font-size:12px; color:var(--text-secondary);">' + App.t('scheduleGame') + ' ' + gameNum + courtLabel + '</span>';
        if (entry.status === 'pending') {
          html += '<span>';
          html += '<button class="btn btn-secondary btn-xs" data-action="schedule-edit" data-game="' + entry.id + '">&#9998;</button> ';
          html += '<button class="btn btn-danger btn-xs" data-action="schedule-remove" data-game="' + entry.id + '">&#10005;</button>';
          html += '</span>';
        }
        html += '</div>';
        // Finished game: mark the winner, show the score / draw (#106)
        var resultStr = '';
        var finishedMatch = entry.status === 'finished' && entry.matchId ? App.state.matches[entry.matchId] : null;
        if (finishedMatch) {
          var res = App.Matches.resultOf(finishedMatch);
          if (res.winnerSide === 'teamA') teamANames = App.UI._winnerSpan(teamANames);
          if (res.winnerSide === 'teamB') teamBNames = App.UI._winnerSpan(teamBNames);
          if (res.score) resultStr += '  <span style="color:var(--primary)">' + App.UI._esc(res.score) + '</span>';
          if (res.draw) resultStr += '  <span>\uD83E\uDD1D</span>';
        }
        html += '<div style="font-size:14px; font-weight:500;">' + teamANames + ' <span style="color:var(--text-secondary)">vs</span> ' + teamBNames + resultStr + '</div>';
        html += '</div>';
      });
    }

    var queueList = document.getElementById('queueList');
    queueList.innerHTML = html;

    // Bind schedule actions (once)
    if (!queueList._schedBound) {
      this._bindScheduleActions(queueList);
      queueList._schedBound = true;
    }
  },

  // Run a schedule generation behind a progress modal, then auto-assign and
  // re-render. `start(onProgress, onDone)` kicks off an async generator.
  _runGeneration: function(start, after) {
    var self = this;
    this.showModal('<h2>' + App.t('scheduleGenerating') + '</h2>' +
      '<div class="gen-progress"><div class="gen-progress-bar" id="genProgressBar" style="width:0%"></div></div>');
    start(function(fraction) {
      var bar = document.getElementById('genProgressBar');
      if (bar) bar.style.width = Math.round(fraction * 100) + '%';
    }, function(generated) {
      self.hideModal();
      if (after) after(generated);
      App.Shuffle.autoAssignAll();
      self.renderAll();
    });
  },

  _bindScheduleActions: function(container) {
    container.addEventListener('click', function(e) {
      var btn = e.target.closest('[data-action]');
      if (!btn) return;
      // Print is read-only — allow when locked
      if (btn.dataset.action === 'schedule-print') {
        App.Analytics.track('schedule_print');
        App.UI.printSchedule();
        return;
      }
      if (App.Lock.isReadOnly()) return;

      switch (btn.dataset.action) {
        case 'schedule-generate':
          var rounds = parseInt(btn.dataset.rounds, 10) || 1;
          App.UI._runGeneration(function(onProgress, onDone) {
            return App.Shuffle.generateRoundsAsync(rounds, null, onProgress, onDone);
          }, function() {
            App.Analytics.track('shuffle_generate', { rounds: rounds, game_count: App.Shuffle.getPending().length });
          });
          break;
        case 'schedule-reshuffle':
          App.UI.showConfirm(App.t('confirmReshuffle'), function() {
            App.UI._runGeneration(function(onProgress, onDone) {
              return App.Shuffle.reshuffleAsync(onProgress, onDone);
            }, function() {
              App.Analytics.track('shuffle_reshuffle');
            });
          });
          break;
        case 'schedule-edit':
          var editId = btn.dataset.game;
          if (editId) {
            App.Analytics.track('schedule_edit');
            App.UI._showScheduleEditModal(editId);
          }
          break;
        case 'schedule-remove':
          var gameId = btn.dataset.game;
          if (gameId) {
            App.Analytics.track('schedule_game_removed');
            App.Shuffle.removeGame(gameId);
            App.UI.renderQueue();
          }
          break;
        case 'schedule-create-game':
          App.Analytics.track('schedule_create');
          App.UI._showScheduleCreateModal();
          break;
        case 'schedule-clear-pending':
          App.UI.showConfirm(App.t('confirmClearPending'), function() {
            App.Shuffle.clearPending();
            App.UI.renderAll();
          });
          break;
      }
    });
  },

  _bindQueueActions: function(container) {
    var self = this;
    container.addEventListener('click', function(e) {
      if (App.Lock.isReadOnly()) return;
      var btn = e.target.closest('[data-action]');
      if (!btn) return;
      var pid = btn.dataset.pid;
      if (!pid) return;

      switch (btn.dataset.action) {
        case 'queue-to-end':
          App.Queue.moveToEnd(pid);
          self.renderQueue();
          break;
        case 'queue-remove':
          App.Queue.remove(pid);
          App.save();
          self.renderQueue();
          self.renderPlayers();
          break;
      }
    });
  },

  // --- Courts (management) ---
  _bindCourts: function() {
    var self = this;

    document.getElementById('courtsGrid').addEventListener('click', function(e) {
      if (App.Lock.isReadOnly()) return;
      var btn = e.target.closest('[data-action]');
      if (!btn) return;
      var card = btn.closest('[data-court-id]');
      if (!card) return;
      var courtId = card.dataset.courtId;

      switch (btn.dataset.action) {
        case 'suggest':
          self._suggestForCourt(courtId);
          break;
        case 'select-players':
          self._showPlayerSelectForCourt(courtId);
          break;
        case 'finish':
          self._showFinishConfirm(courtId);
          break;
        case 'cancel':
          self.showConfirm(App.t('confirmCancelGame'), function() {
            App.Analytics.track('game_cancel');
            App.Courts.cancelGame(courtId);
            App.UI.renderAll();
          });
          break;
        case 'start-ready':
          var scheduleId = btn.dataset.schedule;
          var entry = App.state.schedule.find(function(e) { return e.id === scheduleId; });
          if (entry && App.Shuffle.arePlayersReady(scheduleId)) {
            App.Courts.startGame(courtId, entry.teamA, entry.teamB);
            App.UI.renderAll();
          }
          break;
      }
    });
  },

  renderCourts: function() {
    var courts = Object.values(App.state.courts).sort(function(a, b) {
      return a.displayNumber - b.displayNumber;
    });

    var html = '';
    courts.forEach(function(court) {
      var match = court.currentMatch ? App.state.matches[court.currentMatch] : null;
      var isOccupied = court.occupied && match && match.status === 'playing';

      html += '<div class="court-card ' + (isOccupied ? 'occupied' : 'free') + '" data-court-id="' + court.id + '">';
      html += '<div class="court-header">';
      html += '<h2>' + App.t('court') + court.displayNumber + '</h2>';

      if (isOccupied) {
        html += '<span class="court-timer" data-start="' + court.gameStartTime + '">' +
          App.Utils.formatTime(Date.now() - court.gameStartTime) + '</span>';
      }
      html += '</div>';

      if (isOccupied) {
        html += App.UI._renderTeams(match);
        html += '<div class="court-actions">';
        html += '<button class="btn btn-success" data-action="finish">' + App.t('finish') + '</button>';
        html += '<button class="btn btn-danger btn-sm" data-action="cancel">' + App.t('cancel') + '</button>';
        html += '</div>';

        // Hints
        html += App.UI._renderCourtHints(match);
      } else if (App.Shuffle.isShuffleMode()) {
        // Shuffle mode: show assigned game or empty
        var readyEntry = App.state.schedule.find(function(e) {
          return e.courtId === court.id && e.status === 'ready';
        });
        if (readyEntry) {
          var allReady = App.Shuffle.arePlayersReady(readyEntry.id);
          var busyCount = readyEntry.teamA.concat(readyEntry.teamB).filter(function(pid) { return App.Players.isOnCourt(pid); }).length;
          html += App.UI._renderScheduleTeams(readyEntry);
          html += '<div style="font-size:12px; color:' + (allReady ? 'var(--success)' : 'var(--warning)') + '; margin:6px 0;">' +
            (allReady ? App.t('allPlayersReady') : App.t('waitingForPlayers').replace('{n}', busyCount)) + '</div>';
          html += '<div class="court-actions">';
          html += '<button class="btn btn-success" data-action="start-ready" data-schedule="' + readyEntry.id + '"' + (allReady ? '' : ' disabled') + '>' + App.t('startGame') + '</button>';
          html += '</div>';
        } else {
          html += '<div class="court-empty">' + App.t('noGameAssigned') + '</div>';
        }
      } else {
        html += '<div class="court-empty">' + App.t('courtFree') + '</div>';
        html += '<div class="court-actions">';
        html += '<button class="btn btn-primary" data-action="suggest">' + App.t('suggestLineup') + '</button>';
        html += '<button class="btn btn-secondary" data-action="select-players">' + App.t('selectManually') + '</button>';
        html += '</div>';
      }

      html += '</div>';
    });

    document.getElementById('courtsGrid').innerHTML = html;
    this.cacheTimerElements();
  },

  _renderScheduleTeams: function(entry) {
    var html = '<div class="court-teams">';
    html += '<div class="team team-a">';
    entry.teamA.forEach(function(pid) {
      var p = App.state.players[pid];
      html += '<span><strong>#' + (p ? p.number : '?') + '</strong>\u00a0' + (p ? App.UI._pname(p) : '?') + '</span>';
    });
    html += '</div>';
    html += '<div class="vs">vs</div>';
    html += '<div class="team team-b">';
    entry.teamB.forEach(function(pid) {
      var p = App.state.players[pid];
      html += '<span><strong>#' + (p ? p.number : '?') + '</strong>\u00a0' + (p ? App.UI._pname(p) : '?') + '</span>';
    });
    html += '</div></div>';
    return html;
  },

  _renderTeams: function(match) {
    var html = '<div class="court-teams">';
    html += '<div class="team team-a">';
    match.teamA.forEach(function(pid) {
      var p = App.state.players[pid];
      html += '<span><strong>#' + (p ? p.number : '?') + '</strong>\u00a0' + (p ? App.UI._pname(p) : '?') + '</span>';
    });
    html += '</div>';
    html += '<div class="vs">vs</div>';
    html += '<div class="team team-b">';
    match.teamB.forEach(function(pid) {
      var p = App.state.players[pid];
      html += '<span><strong>#' + (p ? p.number : '?') + '</strong>\u00a0' + (p ? App.UI._pname(p) : '?') + '</span>';
    });
    html += '</div></div>';
    return html;
  },

  _renderCourtHints: function(match) {
    var hints = [];

    // Check pair repeats (only for 2-player teams)
    [match.teamA, match.teamB].forEach(function(team) {
      if (team.length < 2) return;
      var count = App.Suggest._pairCount(team[0], team[1]);
      if (count > 1) {
        var n0 = App.state.players[team[0]];
        var n1 = App.state.players[team[1]];
        hints.push({ type: 'warn', text: (n0 ? n0.name : '?') + ' + ' + (n1 ? n1.name : '?') + App.t('alreadyPaired') + count + App.t('timesN') });
      }
    });

    // Check wishes (only for 2-player teams)
    [match.teamA, match.teamB].forEach(function(team) {
      if (team.length < 2) return;
      var p0 = App.state.players[team[0]];
      var p1 = App.state.players[team[1]];
      if (p0 && p1) {
        var p0w = Array.isArray(p0.wishedPartners) && p0.wishedPartners.indexOf(p1.id) !== -1;
        var p1w = Array.isArray(p1.wishedPartners) && p1.wishedPartners.indexOf(p0.id) !== -1;
        if (p0w || p1w) {
          hints.push({ type: 'good', text: App.t('wishLabel') + p0.name + ' + ' + p1.name });
        }
      }
    });

    if (hints.length === 0) return '';
    var html = '<div class="court-hints">';
    hints.forEach(function(h) {
      html += '<div class="hint-' + h.type + '">' + App.UI._esc(h.text) + '</div>';
    });
    html += '</div>';
    return html;
  },

  _suggestForCourt: function(courtId) {
    App.Analytics.track('game_suggest', { court_id: courtId });
    var result = App.Suggest.forCourt(courtId);

    if (!result.players) {
      App.UI.showToast(result.explanation);
      return;
    }

    // Show suggestion modal
    var html = '<h2>' + App.t('suggestionFor') + App.state.courts[courtId].displayNumber + '</h2>';
    html += '<div class="suggestion-block">';
    html += '<div class="suggestion-explanation">' + App.UI._esc(result.explanation) + '</div>';
    html += '</div>';

    // Split options
    html += '<h4 style="margin-top:14px;">' + App.t('teamSplit') + '</h4>';
    html += '<div class="team-split-options">';

    var selectedSplit = { teamA: result.teamA, teamB: result.teamB };

    result.allSplits.forEach(function(split, idx) {
      var isSelected = idx === 0;
      html += '<div class="team-split-option' + (isSelected ? ' selected' : '') + '" data-split-idx="' + idx + '">';
      html += '<strong>' + App.UI._esc(split.label) + '</strong>';
      if (split.reasons.length > 0) {
        html += '<div style="font-size:11px; color:var(--text-secondary);">' + split.reasons.map(function(r) { return App.UI._esc(r); }).join('; ') + '</div>';
      }
      html += '</div>';
    });

    // Custom split option
    html += '<div class="team-split-option" data-split-idx="custom">';
    html += '<strong>' + App.t('customSplit') + '</strong>';
    html += '</div>';

    html += '</div>';

    // Custom split area
    html += App.UI._buildCustomSplitHtml(result.teamA, result.teamB);

    html += '<div class="btn-row">';
    html += '<button class="btn btn-success" id="btnConfirmSuggest">' + App.t('startGame') + '</button>';
    html += '<button class="btn btn-secondary" onclick="App.UI.hideModal()">' + App.t('cancelAction') + '</button>';
    html += '</div>';

    this.showModal(html);

    var customArea = document.getElementById('customSplitArea');
    var isCustom = false;

    // Split selection
    document.getElementById('modalContent').addEventListener('click', function(e) {
      var option = e.target.closest('.team-split-option');
      if (option) {
        document.querySelectorAll('.team-split-option').forEach(function(o) { o.classList.remove('selected'); });
        option.classList.add('selected');
        var idx = option.dataset.splitIdx;
        if (idx === 'custom') {
          isCustom = true;
          customArea.classList.add('active');
          App.UI._syncCustomSplit(customArea, selectedSplit);
        } else {
          isCustom = false;
          customArea.classList.remove('active');
          selectedSplit = result.allSplits[parseInt(idx)];
        }
      }

      // Handle chip clicks in custom area
      var chip = e.target.closest('.custom-split-chip');
      if (chip && isCustom) {
        App.UI._handleCustomChipClick(chip, customArea, selectedSplit);
      }
    });

    // Confirm
    document.getElementById('btnConfirmSuggest').addEventListener('click', function() {
      App.Analytics.track('game_start', { split_type: isCustom ? 'custom' : 'suggested', source: 'suggest' });
      App.Courts.startGame(courtId, selectedSplit.teamA, selectedSplit.teamB);
      App.UI.hideModal();
      App.UI.renderAll();
    });
  },

  _buildCustomSplitHtml: function(teamA, teamB) {
    // Gather bench players: present, not on court, not in teamA/teamB
    var onTeam = teamA.concat(teamB);
    var bench = App.state.waitingQueue.filter(function(id) {
      return onTeam.indexOf(id) === -1 && !App.Players.isOnCourt(id);
    });
    // Also add present players not in queue and not on court
    App.Players.getPresent().forEach(function(p) {
      if (onTeam.indexOf(p.id) === -1 && bench.indexOf(p.id) === -1 && !App.Players.isOnCourt(p.id)) {
        bench.push(p.id);
      }
    });

    var html = '<div class="custom-split-area" id="customSplitArea">';
    html += '<div class="custom-split-teams">';
    html += '<div class="custom-split-team custom-split-team-a" id="customTeamA">';
    html += '<h5>Team A</h5>';
    teamA.forEach(function(id) {
      html += '<span class="custom-split-chip" data-pid="' + id + '">' + App.UI._pname(App.state.players[id]) + '</span>';
    });
    html += '</div>';
    html += '<div class="custom-split-team custom-split-team-b" id="customTeamB">';
    html += '<h5>Team B</h5>';
    teamB.forEach(function(id) {
      html += '<span class="custom-split-chip" data-pid="' + id + '">' + App.UI._pname(App.state.players[id]) + '</span>';
    });
    html += '</div>';
    html += '</div>';
    if (bench.length > 0) {
      html += '<div class="custom-split-bench" id="customBench">';
      html += '<h5>' + App.t('customBench') + '</h5>';
      bench.forEach(function(id) {
        html += '<span class="custom-split-chip bench-chip" data-pid="' + id + '">' + App.UI._pname(App.state.players[id]) + '</span>';
      });
      html += '</div>';
    }
    html += '<div class="custom-split-hint">' + App.t('customSplitHint') + '</div>';
    html += '</div>';
    return html;
  },

  _syncCustomSplit: function(area, splitObj) {
    var teamAEl = area.querySelector('#customTeamA') || area.querySelector('.custom-split-team-a');
    var teamBEl = area.querySelector('#customTeamB') || area.querySelector('.custom-split-team-b');
    var benchEl = area.querySelector('#customBench') || area.querySelector('.custom-split-bench');
    var htmlA = '<h5>Team A</h5>';
    splitObj.teamA.forEach(function(id) {
      htmlA += '<span class="custom-split-chip" data-pid="' + id + '">' + App.UI._pname(App.state.players[id]) + '</span>';
    });
    teamAEl.innerHTML = htmlA;

    var htmlB = '<h5>Team B</h5>';
    splitObj.teamB.forEach(function(id) {
      htmlB += '<span class="custom-split-chip" data-pid="' + id + '">' + App.UI._pname(App.state.players[id]) + '</span>';
    });
    teamBEl.innerHTML = htmlB;

    if (benchEl) {
      var onTeam = splitObj.teamA.concat(splitObj.teamB);
      var bench = App.state.waitingQueue.filter(function(id) {
        return onTeam.indexOf(id) === -1 && !App.Players.isOnCourt(id);
      });
      App.Players.getPresent().forEach(function(p) {
        if (onTeam.indexOf(p.id) === -1 && bench.indexOf(p.id) === -1 && !App.Players.isOnCourt(p.id)) {
          bench.push(p.id);
        }
      });
      var htmlBench = '<h5>' + App.t('customBench') + '</h5>';
      bench.forEach(function(id) {
        htmlBench += '<span class="custom-split-chip bench-chip" data-pid="' + id + '">' + App.UI._pname(App.state.players[id]) + '</span>';
      });
      benchEl.innerHTML = htmlBench;
      benchEl.style.display = bench.length > 0 ? '' : 'none';
    }
  },

  _customSwapTarget: null,

  _handleCustomChipClick: function(chip, area, splitObj) {
    var pid = chip.dataset.pid;
    var inA = splitObj.teamA.indexOf(pid) !== -1;
    var inB = splitObj.teamB.indexOf(pid) !== -1;
    var onBench = !inA && !inB;

    if (this._customSwapTarget) {
      var first = this._customSwapTarget;
      var firstInA = splitObj.teamA.indexOf(first) !== -1;
      var firstInB = splitObj.teamB.indexOf(first) !== -1;
      var firstOnBench = !firstInA && !firstInB;

      var swapped = false;

      // Same player clicked again — remove from team to bench (if team has >1)
      if (first === pid && (firstInA || firstInB)) {
        var team = firstInA ? splitObj.teamA : splitObj.teamB;
        if (team.length > 1) {
          team.splice(team.indexOf(first), 1);
          swapped = true;
        }
      } else if (firstInA && inB) {
        // Swap between Team A and Team B
        splitObj.teamA[splitObj.teamA.indexOf(first)] = pid;
        splitObj.teamB[splitObj.teamB.indexOf(pid)] = first;
        swapped = true;
      } else if (firstInB && inA) {
        splitObj.teamB[splitObj.teamB.indexOf(first)] = pid;
        splitObj.teamA[splitObj.teamA.indexOf(pid)] = first;
        swapped = true;
      } else if (firstInA && onBench) {
        // Replace team A player with bench player
        splitObj.teamA[splitObj.teamA.indexOf(first)] = pid;
        swapped = true;
      } else if (firstInB && onBench) {
        // Replace team B player with bench player
        splitObj.teamB[splitObj.teamB.indexOf(first)] = pid;
        swapped = true;
      } else if (firstOnBench && inA) {
        // Replace team A player with bench player
        splitObj.teamA[splitObj.teamA.indexOf(pid)] = first;
        swapped = true;
      } else if (firstOnBench && inB) {
        // Replace team B player with bench player
        splitObj.teamB[splitObj.teamB.indexOf(pid)] = first;
        swapped = true;
      }

      this._customSwapTarget = null;
      area.querySelectorAll('.custom-split-chip').forEach(function(c) { c.classList.remove('swap-selected'); });
      if (swapped) {
        var swapType = (firstOnBench || onBench) ? 'bench' : (first === pid ? 'remove' : 'team');
        App.Analytics.track('custom_split_swap', { swap_type: swapType });
        this._syncCustomSplit(area, splitObj);
      }
    } else {
      // First click — highlight and wait for second
      this._customSwapTarget = pid;
      area.querySelectorAll('.custom-split-chip').forEach(function(c) { c.classList.remove('swap-selected'); });
      chip.classList.add('swap-selected');
    }
  },

  _showPlayerSelectForCourt: function(courtId) {
    var queue = App.state.waitingQueue;
    var allPresent = App.Players.getPresent().filter(function(p) {
      return !App.Players.isOnCourt(p.id);
    });

    var selectedIds = [];

    var html = '<h2>' + App.t('selectPlayersFor') + App.state.courts[courtId].displayNumber + '</h2>';
    html += '<p style="color:var(--text-secondary); font-size:13px; margin-bottom:10px;">' + App.t('select2to4Players') + '</p>';
    html += '<div class="player-select-grid" id="playerSelectGrid">';

    allPresent.forEach(function(p) {
      var inQueue = queue.indexOf(p.id) !== -1;
      html += '<div class="player-select-item" data-pid="' + p.id + '">' +
        '<span class="ps-number">#' + (p.number || '?') + '</span> ' +
        App.UI._pname(p) +
        (inQueue ? '<div style="font-size:10px; color:var(--text-secondary);">' + App.t('inQueueLabel') + '</div>' : '') +
        '</div>';
    });

    html += '</div>';
    html += '<div id="selectedTeamsPreview" style="margin-top:12px;"></div>';
    html += '<div class="btn-row">';
    html += '<button class="btn btn-success" id="btnStartManual" disabled>' + App.t('startGame') + '</button>';
    html += '<button class="btn btn-secondary" onclick="App.UI.hideModal()">' + App.t('cancelAction') + '</button>';
    html += '</div>';

    this.showModal(html);

    var grid = document.getElementById('playerSelectGrid');
    var btnStart = document.getElementById('btnStartManual');
    var preview = document.getElementById('selectedTeamsPreview');
    var chosenSplit = null;
    var currentSplit = null;
    var customArea = null;
    var isCustom = false;

    // Bound once. The preview is re-rendered on every selection change, but
    // adding a listener per render made one chip tap fire N handlers (#80),
    // and the Start handler below must see the same isCustom flag (#62).
    preview.addEventListener('click', function(e2) {
      if (!currentSplit) return;
      var opt = e2.target.closest('.team-split-option');
      if (opt) {
        preview.querySelectorAll('.team-split-option').forEach(function(o) { o.classList.remove('selected'); });
        opt.classList.add('selected');
        var sidx = opt.dataset.sidx;
        if (sidx === 'custom') {
          isCustom = true;
          customArea.classList.add('active');
          App.UI._syncCustomSplit(customArea, chosenSplit);
        } else {
          isCustom = false;
          customArea.classList.remove('active');
          chosenSplit = currentSplit.allSplits[parseInt(sidx)];
        }
      }

      // Handle chip clicks in custom area
      var chip = e2.target.closest('.custom-split-chip');
      if (chip && isCustom) {
        App.UI._handleCustomChipClick(chip, customArea, chosenSplit);
      }
    });

    grid.addEventListener('click', function(e) {
      var item = e.target.closest('.player-select-item');
      if (!item) return;
      var pid = item.dataset.pid;

      var idx = selectedIds.indexOf(pid);
      if (idx !== -1) {
        selectedIds.splice(idx, 1);
        item.classList.remove('selected');
      } else {
        if (selectedIds.length >= 4) {
          App.UI.showToast(App.t('already4Selected'));
          return;
        }
        selectedIds.push(pid);
        item.classList.add('selected');
      }

      btnStart.disabled = selectedIds.length < 2 || selectedIds.length > 4;

      // Show split options when 2-4 selected
      if (selectedIds.length >= 2 && selectedIds.length <= 4) {
        var selPlayers = selectedIds.map(function(id) { return App.state.players[id]; });
        var split = App.Suggest.splitTeams(selPlayers);
        chosenSplit = { teamA: split.teamA, teamB: split.teamB };

        var phtml = '<h4>' + App.t('splitHeading') + '</h4><div class="team-split-options">';
        split.allSplits.forEach(function(s, i) {
          phtml += '<div class="team-split-option' + (i === 0 ? ' selected' : '') + '" data-sidx="' + i + '">' +
            '<strong>' + App.UI._esc(s.label) + '</strong>';
          if (s.reasons.length > 0) {
            phtml += '<div style="font-size:11px; color:var(--text-secondary);">' + s.reasons.map(function(r) { return App.UI._esc(r); }).join('; ') + '</div>';
          }
          phtml += '</div>';
        });
        // Custom split option
        phtml += '<div class="team-split-option" data-sidx="custom">';
        phtml += '<strong>' + App.t('customSplit') + '</strong>';
        phtml += '</div>';
        phtml += '</div>';
        phtml += App.UI._buildCustomSplitHtml(split.teamA, split.teamB);
        preview.innerHTML = phtml;

        currentSplit = split;
        customArea = document.getElementById('customSplitArea');
        isCustom = false;
      } else {
        preview.innerHTML = '';
        chosenSplit = null;
        currentSplit = null;
      }
    });

    btnStart.addEventListener('click', function() {
      if (!chosenSplit) return;
      App.Analytics.track('game_start', { split_type: isCustom ? 'custom' : 'suggested', source: 'manual' });
      App.Courts.startGame(courtId, chosenSplit.teamA, chosenSplit.teamB);
      App.UI.hideModal();
      App.UI.renderAll();
    });
  },

  // --- Board ---
  renderBoard: function() {
    var courts = Object.values(App.state.courts).sort(function(a, b) {
      return a.displayNumber - b.displayNumber;
    });
    var isShuffle = App.Shuffle.isShuffleMode();

    // Toggle layout class for shuffle mode (no sidebar, content below courts)
    var boardLayout = document.querySelector('.board-layout');
    if (boardLayout) boardLayout.classList.toggle('shuffle-layout', isShuffle);

    // Courts
    var html = '';
    var courtPlayerIds = {}; // Track all players shown on courts (for bench calc)
    var previewedPendingIds = {}; // Track pending games already previewed on other free courts
    courts.forEach(function(court) {
      var match = court.currentMatch ? App.state.matches[court.currentMatch] : null;
      var isOccupied = court.occupied && match && match.status === 'playing';

      // In shuffle mode, check for a ready game on this court
      var readyEntry = null;
      if (isShuffle && !isOccupied) {
        readyEntry = App.state.schedule.find(function(e) {
          return e.courtId === court.id && e.status === 'ready';
        });
      }

      var cardClass = isOccupied ? 'occupied' : (readyEntry ? 'ready' : 'free');
      html += '<div class="board-court-card ' + cardClass + '" data-court-id="' + court.id + '">';
      html += '<div class="board-court-header">';
      html += '<h2>' + App.t('court') + court.displayNumber + '</h2>';
      if (isOccupied) {
        html += '<span class="board-court-timer" data-start="' + court.gameStartTime + '">' +
          App.Utils.formatTime(Date.now() - court.gameStartTime) + '</span>';
      }
      html += '</div>';

      if (isOccupied) {
        match.teamA.concat(match.teamB).forEach(function(pid) { courtPlayerIds[pid] = true; });
        html += '<div class="board-court-teams">';
        html += '<div class="board-team board-team-a">';
        match.teamA.forEach(function(pid) {
          var p = App.state.players[pid];
          html += '<span><span class="board-player-num">#' + (p ? p.number : '?') + '</span>\u00a0' + (p ? App.UI._pname(p) : '?') + '</span>';
        });
        html += '</div>';
        html += '<div class="board-vs">vs</div>';
        html += '<div class="board-team board-team-b">';
        match.teamB.forEach(function(pid) {
          var p = App.state.players[pid];
          html += '<span><span class="board-player-num">#' + (p ? p.number : '?') + '</span>\u00a0' + (p ? App.UI._pname(p) : '?') + '</span>';
        });
        html += '</div></div>';

        html += '<div class="board-court-actions">';
        html += '<button class="board-cancel-btn" data-action="board-cancel" data-court="' + court.id + '" title="' + App.t('cancel') + '">&#x21A9;</button>';
        html += '<button class="btn btn-success" data-action="board-finish" data-court="' + court.id + '">' + App.t('boardFinish') + '</button>';
        html += '</div>';
      } else if (readyEntry) {
        // Shuffle mode: ready game assigned to this court
        readyEntry.teamA.concat(readyEntry.teamB).forEach(function(pid) { courtPlayerIds[pid] = true; });
        var allReady = App.Shuffle.arePlayersReady(readyEntry.id);
        html += '<div class="board-court-teams">';
        html += '<div class="board-team board-team-a">';
        readyEntry.teamA.forEach(function(pid) {
          var p = App.state.players[pid];
          var busy = App.Players.isOnCourt(pid);
          html += '<span' + (busy ? ' class="player-busy"' : '') + '><span class="board-player-num">#' + (p ? p.number : '?') + '</span>\u00a0' + (p ? App.UI._pname(p) : '?') + '</span>';
        });
        html += '</div>';
        html += '<div class="board-vs">vs</div>';
        html += '<div class="board-team board-team-b">';
        readyEntry.teamB.forEach(function(pid) {
          var p = App.state.players[pid];
          var busy = App.Players.isOnCourt(pid);
          html += '<span' + (busy ? ' class="player-busy"' : '') + '><span class="board-player-num">#' + (p ? p.number : '?') + '</span>\u00a0' + (p ? App.UI._pname(p) : '?') + '</span>';
        });
        html += '</div></div>';
        var busyCount = readyEntry.teamA.concat(readyEntry.teamB).filter(function(pid) { return App.Players.isOnCourt(pid); }).length;
        html += '<div style="text-align:center; font-size:12px; color:' + (allReady ? 'var(--success)' : 'var(--warning)') + '; margin:6px 0;">' +
          (allReady ? App.t('allPlayersReady') : App.t('waitingForPlayers').replace('{n}', busyCount)) + '</div>';
        html += '<div class="board-court-actions">';
        html += '<button class="btn btn-success" data-action="board-start-ready" data-court="' + court.id + '" data-schedule="' + readyEntry.id + '"' + (allReady ? '' : ' disabled') + '>' + App.t('startGame') + '</button>';
        html += '</div>';
      } else if (isShuffle) {
        // Show next pending game so coach sees what's coming (skip already-previewed ones)
        var nextPending = App.state.schedule.find(function(e) { return e.status === 'pending' && !previewedPendingIds[e.id]; });
        if (nextPending) {
          previewedPendingIds[nextPending.id] = true;
          nextPending.teamA.concat(nextPending.teamB).forEach(function(pid) { courtPlayerIds[pid] = true; });
          // Match assignNextToCourt logic: players in ready/playing entries are busy
          var _busyPids = {};
          App.state.schedule.forEach(function(e) {
            if (e.status === 'ready' || e.status === 'playing') {
              e.teamA.concat(e.teamB).forEach(function(pid) { _busyPids[pid] = true; });
            }
          });
          var _allPids = nextPending.teamA.concat(nextPending.teamB);
          var _busyCount = _allPids.filter(function(pid) { return _busyPids[pid] || App.Players.isOnCourt(pid); }).length;
          html += '<div class="board-court-teams">';
          html += '<div class="board-team board-team-a">';
          nextPending.teamA.forEach(function(pid) {
            var p = App.state.players[pid];
            var busy = _busyPids[pid] || App.Players.isOnCourt(pid);
            html += '<span' + (busy ? ' class="player-busy"' : '') + '><span class="board-player-num">#' + (p ? p.number : '?') + '</span>\u00a0' + (p ? App.UI._pname(p) : '?') + '</span>';
          });
          html += '</div>';
          html += '<div class="board-vs">vs</div>';
          html += '<div class="board-team board-team-b">';
          nextPending.teamB.forEach(function(pid) {
            var p = App.state.players[pid];
            var busy = _busyPids[pid] || App.Players.isOnCourt(pid);
            html += '<span' + (busy ? ' class="player-busy"' : '') + '><span class="board-player-num">#' + (p ? p.number : '?') + '</span>\u00a0' + (p ? App.UI._pname(p) : '?') + '</span>';
          });
          html += '</div></div>';
          if (_busyCount > 0) {
            html += '<div style="text-align:center; font-size:12px; color:var(--warning); margin:6px 0;">' +
              App.t('waitingForPlayers').replace('{n}', _busyCount) + '</div>';
          } else {
            html += '<div style="text-align:center; font-size:12px; color:var(--success); margin:6px 0;">' +
              App.t('allPlayersReady') + '</div>';
            html += '<div class="board-court-actions">';
            html += '<button class="btn btn-success" data-action="board-start-pending" data-court="' + court.id + '" data-schedule="' + nextPending.id + '">' + App.t('startGame') + '</button>';
            html += '</div>';
          }
        } else {
          html += '<div class="court-empty">' + App.t('waitingForSchedule') + '</div>';
        }
      } else {
        html += '<div class="court-empty">' + App.t('boardFree') + '</div>';
        html += '<div class="board-court-actions">';
        html += '<button class="btn btn-primary" data-action="board-suggest" data-court="' + court.id + '">' + App.t('boardSuggest') + '</button>';
        html += '</div>';
      }

      html += '</div>';
    });

    // Rounds: group upcoming games by the round stored on each entry, with
    // that round's stored bench (a round can hold fewer games than courts)
    if (isShuffle) {
      var benchNames = function(round) {
        return App.Shuffle.getRoundBench(round)
          .map(function(pid) { return App.state.players[pid]; })
          .sort(function(a, b) { return (a.number || 999) - (b.number || 999); })
          .map(function(p) { return '#' + p.number + '\u00a0' + App.UI._pname(p); }).join(', ');
      };

      App.Storage._ensureScheduleRounds(App.state);
      var roundMap = {};
      App.state.schedule.forEach(function(entry) {
        var rIdx = entry.round;
        if (!roundMap[rIdx]) roundMap[rIdx] = { pendingGames: [] };
        if (entry.status === 'pending' && !previewedPendingIds[entry.id]) {
          roundMap[rIdx].pendingGames.push(entry);
        }
      });

      // Current round = the round that has playing or ready games
      var currentRoundIdx = -1;
      App.state.schedule.forEach(function(entry) {
        if (currentRoundIdx === -1 && (entry.status === 'playing' || entry.status === 'ready')) {
          currentRoundIdx = entry.round;
        }
      });

      // Current round bench (fixed per round, not per court)
      if (currentRoundIdx >= 0) {
        var currentBenchNames = benchNames(currentRoundIdx);
        if (currentBenchNames) {
          html += '<div class="board-round-bench">' + App.t('printBench') + ': ' + currentBenchNames + '</div>';
        }
      }

      // Upcoming rounds: rounds after current that have pending games to show
      var upcomingRoundKeys = Object.keys(roundMap).map(Number).filter(function(k) {
        return k > currentRoundIdx && roundMap[k].pendingGames.length > 0;
      }).sort(function(a, b) { return a - b; });

      if (upcomingRoundKeys.length > 0) {
        html += '<div class="board-upcoming-heading">' + App.t('nextGames') + '</div>';

        upcomingRoundKeys.forEach(function(roundKey, idx) {
          var round = roundMap[roundKey];

          if (idx > 0) html += '<div class="board-round-separator"></div>';

          // Game cards (only pending, not already on courts)
          round.pendingGames.forEach(function(entry) {
            var teamANames = entry.teamA.map(function(pid) {
              var p = App.state.players[pid];
              return p ? ('#' + p.number + '\u00a0' + App.UI._pname(p)) : '?';
            }).join('  ');
            var teamBNames = entry.teamB.map(function(pid) {
              var p = App.state.players[pid];
              return p ? ('#' + p.number + '\u00a0' + App.UI._pname(p)) : '?';
            }).join('  ');

            html += '<div class="schedule-game pending">' +
              '<span class="sg-team sg-team-a">' + teamANames + '</span>' +
              ' <span class="sg-vs">vs</span> ' +
              '<span class="sg-team sg-team-b">' + teamBNames + '</span>' +
              '</div>';
          });

          // Round bench (stored on the round's entries at generation time)
          var roundBenchNames = benchNames(roundKey);
          if (roundBenchNames) {
            html += '<div class="board-round-bench">' + App.t('printBench') + ': ' + roundBenchNames + '</div>';
          }
        });
      }
    }

    var boardCourtsEl = document.getElementById('boardCourts');
    boardCourtsEl.innerHTML = html;
    boardCourtsEl.style.gridTemplateColumns = '';
    // Each court gets a flex range: at least 220px, at most 480px (enough to
    // avoid truncating typical full names on wide screens). Grid columns grow
    // to fill the available width within those bounds, so with 5 courts the
    // free horizontal space is absorbed by the cards instead of the margins.
    // With 1 court, the cap of 480px prevents absurd stretching. The
    // shuffle-layout break-out CSS lets the grid exceed .content's 1200px cap.
    if (courts.length > 0 && window.matchMedia('(min-width: 1024px)').matches) {
      boardCourtsEl.style.gridTemplateColumns = 'repeat(' + courts.length + ', minmax(220px, 480px))';
    }

    // Sidebar: Queue or Upcoming
    if (isShuffle) {
      var upcoming = App.Shuffle.getUpcoming().filter(function(e) { return !previewedPendingIds[e.id]; });
      // Hide sidebar heading in shuffle mode (content rendered below courts)
      var _bqh = document.querySelector('.board-queue h2'); if (_bqh) _bqh.style.display = 'none';

      var qhtml = '';

      if (upcoming.length === 0 && App.state.schedule.length === 0) {
        qhtml += '<div style="text-align:center; color:var(--text-secondary); padding:12px;">' + App.t('scheduleEmpty') + '</div>';
      }

      // Action buttons
      var hasPendingBoard = upcoming.length > 0 || App.state.schedule.some(function(e) { return e.status === 'ready'; });
      qhtml += '<div style="text-align:center; padding:8px 0; display:flex; gap:6px; justify-content:center; flex-wrap:wrap;">';
      qhtml += '<button class="btn btn-primary btn-sm" data-action="board-continue-shuffle" data-rounds="1">' + App.t('shuffleAdd1Round') + '</button>';
      qhtml += '<button class="btn btn-primary btn-sm" data-action="board-continue-shuffle" data-rounds="5">' + App.t('shuffleAdd5Rounds') + '</button>';
      if (hasPendingBoard) {
        qhtml += '<button class="btn btn-warning btn-sm" data-action="board-reshuffle">' + App.t('shuffleReshuffle') + '</button>';
      }
      qhtml += '</div>';

      document.getElementById('boardQueueList').innerHTML = qhtml;
    } else {
      // Queue mode (original)
      var queue = App.state.waitingQueue;
      var _bqh = document.querySelector('.board-queue h2'); if (_bqh) { _bqh.style.display = ''; _bqh.innerHTML = '<span data-i18n="queue">' + App.t('queue') + '</span> <span class="badge" id="boardQueueCount">' + queue.length + '</span>'; }

      var qhtml = '';
      queue.forEach(function(pid, idx) {
        var p = App.state.players[pid];
        if (!p) return;
        qhtml += '<div class="board-queue-item">' +
          '<span class="bq-pos">' + (idx + 1) + '.</span>' +
          '<span class="bq-number">#' + (p.number || '?') + '</span>' +
          '<span class="bq-name">' + App.UI._pname(p) + '</span>' +
          '<span class="bq-games">' + App.tGames(p.gamesPlayed) + '</span>' +
          '<span class="bq-timer" data-queue-start="' + (p.queueEntryTime || 0) + '">' +
            App.Utils.formatWaitMinutes(p.queueEntryTime ? Date.now() - p.queueEntryTime : 0) + '</span>' +
          '</div>';
      });

      if (queue.length === 0) {
        qhtml = '<div style="text-align:center; color:var(--text-secondary); padding:12px;">' + App.t('queueEmpty') + '</div>';
      }

      document.getElementById('boardQueueList').innerHTML = qhtml;
    }

    // Bind board action buttons (once — container element persists across renders)
    if (!document.getElementById('boardCourts')._bound) {
      this._bindBoardActions();
      document.getElementById('boardCourts')._bound = true;
    }
    // Bind sidebar actions (once)
    if (!document.getElementById('boardQueueList')._bound) {
      this._bindBoardSidebarActions();
      document.getElementById('boardQueueList')._bound = true;
    }
    this.cacheTimerElements();
  },

  _bindBoardActions: function() {
    var self = this;
    document.getElementById('boardCourts').addEventListener('click', function(e) {
      if (App.Lock.isReadOnly()) return;
      var btn = e.target.closest('[data-action]');
      if (!btn) return;
      var courtId = btn.dataset.court;

      switch (btn.dataset.action) {
        case 'board-finish':
          self._showFinishConfirm(courtId);
          break;
        case 'board-cancel':
          self.showConfirm(App.t('confirmCancelGame'), function() {
            App.Analytics.track('game_cancel');
            App.Courts.cancelGame(courtId);
            App.UI.renderAll();
          });
          break;
        case 'board-suggest':
          self._suggestForCourt(courtId);
          break;
        case 'board-start-ready':
          // Start a ready shuffle game
          var scheduleId = btn.dataset.schedule;
          var entry = App.state.schedule.find(function(e) { return e.id === scheduleId; });
          if (entry && App.Shuffle.arePlayersReady(scheduleId)) {
            App.Courts.startGame(courtId, entry.teamA, entry.teamB);
            App.UI.renderAll();
          }
          break;
        case 'board-start-pending':
          // Start a pending game directly on this court
          if (App.Shuffle.startPendingOnCourt(btn.dataset.schedule, courtId)) {
            App.UI.renderAll();
          }
          break;
      }
    });
  },

  _bindBoardSidebarActions: function() {
    document.getElementById('boardQueueList').addEventListener('click', function(e) {
      if (App.Lock.isReadOnly()) return;
      var btn = e.target.closest('[data-action]');
      if (!btn) return;
      switch (btn.dataset.action) {
        case 'board-continue-shuffle':
          var rounds = parseInt(btn.dataset.rounds, 10) || 1;
          App.UI._runGeneration(function(onProgress, onDone) {
            return App.Shuffle.generateRoundsAsync(rounds, null, onProgress, onDone);
          }, function() {
            App.Analytics.track('shuffle_generate', { rounds: rounds, game_count: App.Shuffle.getPending().length });
          });
          break;
        case 'board-reshuffle':
          App.UI.showConfirm(App.t('confirmReshuffle'), function() {
            App.UI._runGeneration(function(onProgress, onDone) {
              return App.Shuffle.reshuffleAsync(onProgress, onDone);
            }, function() {
              App.Analytics.track('shuffle_reshuffle');
            });
          });
          break;
      }
    });
  },

  // --- History ---
  _bindHistory: function() {
    var self = this;

    document.getElementById('historyCourtFilter').addEventListener('change', function() {
      self.renderHistory();
    });

    document.getElementById('historyPlayerFilter').addEventListener('change', function() {
      self.renderHistory();
    });

    document.getElementById('btnUndoLastMatch').addEventListener('click', function() {
      self.showConfirm(App.t('confirmUndoMatch'), function() {
        App.Matches.undoLast();
        App.Analytics.track('match_undo');
      });
    });
  },

  renderHistory: function() {
    // Update filters
    var courtSelect = document.getElementById('historyCourtFilter');
    var playerSelect = document.getElementById('historyPlayerFilter');

    // Save current values
    var currentCourt = courtSelect.value;
    var currentPlayer = playerSelect.value;

    // Update court options
    var courtOpts = '<option value="all">' + App.t('allCourts') + '</option>';
    Object.values(App.state.courts).forEach(function(c) {
      courtOpts += '<option value="' + c.id + '"' +
        (currentCourt === c.id ? ' selected' : '') +
        '>' + App.t('court') + c.displayNumber + '</option>';
    });
    courtSelect.innerHTML = courtOpts;

    // Update player options
    var playerOpts = '<option value="all">' + App.t('allPlayers') + '</option>';
    App.Players.getSorted().forEach(function(p) {
      playerOpts += '<option value="' + p.id + '"' +
        (currentPlayer === p.id ? ' selected' : '') +
        '>' + (p.number || '-') + '. ' + App.UI._esc(p.name) + '</option>';
    });
    playerSelect.innerHTML = playerOpts;

    var matches = App.Matches.getFiltered(courtSelect.value, playerSelect.value);
    var html = '';

    matches.forEach(function(m) {
      var courtObj = App.state.courts[m.courtId];
      var teamANames = m.teamA.map(function(id) {
        var p = App.state.players[id];
        return p ? ('#' + p.number + '\u00a0' + App.UI._pname(p)) : '?';
      });
      var teamBNames = m.teamB.map(function(id) {
        var p = App.state.players[id];
        return p ? ('#' + p.number + '\u00a0' + App.UI._pname(p)) : '?';
      });

      var result = App.Matches.resultOf(m);
      var winnerSide = result.winnerSide;
      var isDraw = result.draw;

      var teamAStr = teamANames.join(' + ');
      var teamBStr = teamBNames.join(' + ');
      if (winnerSide === 'teamA') {
        teamAStr = App.UI._winnerSpan(teamAStr);
      } else if (winnerSide === 'teamB') {
        teamBStr = App.UI._winnerSpan(teamBStr);
      }

      html += '<div class="history-item">';
      html += '<div class="history-item-header">';
      html += '<span>' + App.t('court') + (courtObj ? courtObj.displayNumber : '?') + '</span>';
      html += '<span>' + App.Utils.formatTimestamp(m.startTime) + ' — ' + App.Utils.formatTimestamp(m.endTime) + '</span>';
      html += '</div>';
      html += '<div class="history-item-teams">';
      html += teamAStr + '  <strong>vs</strong>  ' + teamBStr;
      if (m.score) html += '  <span style="color:var(--primary);">' + App.UI._esc(m.score) + '</span>';
      if (isDraw) html += '  <span>\uD83E\uDD1D</span>';
      html += '</div></div>';
    });

    if (matches.length === 0) {
      html = '<div style="text-align:center; color:var(--text-secondary); padding:20px;">' + App.t('noMatches') + '</div>';
    }

    document.getElementById('historyList').innerHTML = html;
  },

  // --- Sync ---
  // --- Results / Leaderboard ---
  renderResults: function() {
    var players = Object.values(App.state.players).filter(function(p) {
      return p.gamesPlayed > 0;
    });

    if (players.length === 0) {
      document.getElementById('resultsContent').innerHTML =
        '<div style="text-align:center; color:var(--text-secondary); padding:24px;">' + App.t('noResultsYet') + '</div>';
      return;
    }

    // Sort by wins desc, then win rate, then points diff
    players.sort(function(a, b) {
      var aWins = a.wins || 0, bWins = b.wins || 0;
      if (bWins !== aWins) return bWins - aWins;
      var aRate = a.gamesPlayed ? aWins / a.gamesPlayed : 0;
      var bRate = b.gamesPlayed ? bWins / b.gamesPlayed : 0;
      if (bRate !== aRate) return bRate - aRate;
      var aDiff = (a.pointsScored || 0) - (a.pointsConceded || 0);
      var bDiff = (b.pointsScored || 0) - (b.pointsConceded || 0);
      return bDiff - aDiff;
    });

    // Apply results limit
    var limit = App.state.settings.resultsLimit;
    if (limit && limit > 0) {
      players = players.slice(0, limit);
    }

    var html = '<table class="results-table">';
    html += '<thead><tr>';
    html += '<th>#</th>';
    html += '<th>' + App.t('resultsPlayer') + '</th>';
    html += '<th>' + App.t('resultsGames') + '</th>';
    html += '<th>W</th>';
    html += '<th>L</th>';
    html += '<th>' + App.t('resultsWinRate') + '</th>';
    html += '<th>' + App.t('resultsPoints') + '</th>';
    html += '<th>+/-</th>';
    html += '</tr></thead><tbody>';

    players.forEach(function(p, idx) {
      var wins = p.wins || 0;
      var losses = p.losses || 0;
      var rate = p.gamesPlayed ? Math.round(100 * wins / p.gamesPlayed) : 0;
      var diff = (p.pointsScored || 0) - (p.pointsConceded || 0);
      var diffStr = diff > 0 ? '+' + diff : '' + diff;
      var diffClass = diff > 0 ? 'positive' : (diff < 0 ? 'negative' : '');
      var medal = idx === 0 ? ' results-gold' : (idx === 1 ? ' results-silver' : (idx === 2 ? ' results-bronze' : ''));

      html += '<tr class="' + medal + ' results-row-clickable" data-player-id="' + p.id + '">';
      html += '<td class="results-rank">' + (idx + 1) + '</td>';
      html += '<td class="results-name">' + App.UI._pname(p) + '</td>';
      html += '<td>' + p.gamesPlayed + '</td>';
      html += '<td class="results-wins">' + wins + '</td>';
      html += '<td class="results-losses">' + losses + '</td>';
      html += '<td>' + rate + '%</td>';
      html += '<td>' + (p.pointsScored || 0) + ':' + (p.pointsConceded || 0) + '</td>';
      html += '<td class="results-diff ' + diffClass + '">' + diffStr + '</td>';
      html += '</tr>';
    });

    html += '</tbody></table>';

    // --- Session Highlights ---
    var highlights = this._buildHighlights(players);
    if (highlights.length > 0) {
      html += '<div class="highlights-section">';
      html += '<h2>' + App.t('sessionHighlights') + '</h2>';
      html += '<div class="highlights-grid">';
      highlights.forEach(function(h) {
        html += '<div class="highlight-card">';
        html += '<div class="highlight-icon">' + h.icon + '</div>';
        html += '<div class="highlight-label">' + h.label + '</div>';
        html += '<div class="highlight-value">' + h.value + '</div>';
        html += '</div>';
      });
      html += '</div></div>';
    }

    var container = document.getElementById('resultsContent');
    container.innerHTML = html;
    container.onclick = function(e) {
      var row = e.target.closest('tr[data-player-id]');
      if (!row) return;
      var playerId = row.dataset.playerId;
      if (playerId && App.state.players[playerId]) {
        App.UI._showPlayerStats(playerId);
      }
    };
  },

  _buildHighlights: function(players) {
    var highlights = [];
    var esc = this._esc.bind(this);
    var pname = this._pname.bind(this);

    // 1. Most active — most games played
    var mostActive = players.reduce(function(a, b) { return b.gamesPlayed > a.gamesPlayed ? b : a; }, players[0]);
    if (mostActive && mostActive.gamesPlayed > 0) {
      highlights.push({
        icon: '🏸',
        label: App.t('hlMostActive'),
        value: pname(mostActive) + ' (' + mostActive.gamesPlayed + ')'
      });
    }

    // 2. Win streak — longest consecutive wins from match history
    var decidedMatches = Object.values(App.state.matches)
      .filter(function(m) { return m.status === 'finished'; })
      .sort(function(a, b) { return a.endTime - b.endTime; });

    if (decidedMatches.length > 0) {
      var streaks = {};
      decidedMatches.forEach(function(m) {
        // A declared winner counts like a scored one; a draw ends streaks (#106)
        var res = App.Matches.resultOf(m);
        var winners, losers;
        if (res.winnerSide === 'teamA') { winners = m.teamA; losers = m.teamB; }
        else if (res.winnerSide === 'teamB') { winners = m.teamB; losers = m.teamA; }
        else if (res.draw) { winners = []; losers = m.teamA.concat(m.teamB); }
        else return;
        winners.forEach(function(pid) {
          if (!streaks[pid]) streaks[pid] = { current: 0, best: 0 };
          streaks[pid].current++;
          if (streaks[pid].current > streaks[pid].best) streaks[pid].best = streaks[pid].current;
        });
        losers.forEach(function(pid) {
          if (!streaks[pid]) streaks[pid] = { current: 0, best: 0 };
          streaks[pid].current = 0;
        });
      });

      var bestStreakPid = null, bestStreak = 0;
      Object.keys(streaks).forEach(function(pid) {
        if (streaks[pid].best > bestStreak) {
          bestStreak = streaks[pid].best;
          bestStreakPid = pid;
        }
      });
      if (bestStreakPid && bestStreak >= 2 && App.state.players[bestStreakPid]) {
        highlights.push({
          icon: '🔥',
          label: App.t('hlWinStreak'),
          value: pname(App.state.players[bestStreakPid]) + ' (' + bestStreak + ')'
        });
      }
    }

    // 3. Top scorer — most points scored
    var hasScores = players.some(function(p) { return (p.pointsScored || 0) > 0; });
    if (hasScores) {
      var topScorer = players.reduce(function(a, b) {
        return (b.pointsScored || 0) > (a.pointsScored || 0) ? b : a;
      }, players[0]);
      if (topScorer && (topScorer.pointsScored || 0) > 0) {
        highlights.push({
          icon: '🎯',
          label: App.t('hlTopScorer'),
          value: pname(topScorer) + ' (' + topScorer.pointsScored + ')'
        });
      }
    }

    // 4. Social butterfly — played with most unique partners
    var mostPartners = players.reduce(function(a, b) {
      var aCount = a.partnerHistory ? Object.keys(a.partnerHistory).length : 0;
      var bCount = b.partnerHistory ? Object.keys(b.partnerHistory).length : 0;
      return bCount > aCount ? b : a;
    }, players[0]);
    var partnerCount = mostPartners && mostPartners.partnerHistory ? Object.keys(mostPartners.partnerHistory).length : 0;
    if (partnerCount >= 2) {
      highlights.push({
        icon: '🦋',
        label: App.t('hlSocialButterfly'),
        value: pname(mostPartners) + ' (' + partnerCount + ')'
      });
    }

    // 5. Rivals — opponent pair that faced each other most
    var rivalBest = { count: 0, a: null, b: null };
    players.forEach(function(p) {
      if (!p.opponentHistory) return;
      Object.keys(p.opponentHistory).forEach(function(oppId) {
        var count = p.opponentHistory[oppId];
        if (count > rivalBest.count && p.id < oppId) {
          rivalBest = { count: count, a: p.id, b: oppId };
        }
      });
    });
    if (rivalBest.count >= 2 && App.state.players[rivalBest.a] && App.state.players[rivalBest.b]) {
      highlights.push({
        icon: '⚔️',
        label: App.t('hlRivals'),
        value: pname(App.state.players[rivalBest.a]) + ' & ' + pname(App.state.players[rivalBest.b]) + ' (' + rivalBest.count + ')'
      });
    }

    // 6. Most patient — longest current wait in queue
    var now = Date.now();
    var queuePlayers = App.state.waitingQueue
      .map(function(pid) { return App.state.players[pid]; })
      .filter(function(p) { return p && p.queueEntryTime; });
    if (queuePlayers.length > 0) {
      var mostPatient = queuePlayers.reduce(function(a, b) {
        return a.queueEntryTime < b.queueEntryTime ? a : b;
      });
      var waitMs = now - mostPatient.queueEntryTime;
      if (waitMs > 60000) {
        highlights.push({
          icon: '⏳',
          label: App.t('hlMostPatient'),
          value: pname(mostPatient) + ' (' + App.Utils.formatTime(waitMs) + ')'
        });
      }
    }

    // 7. Average wait time (across players who have played)
    var waitPlayers = players.filter(function(p) { return (p.waitCount || 0) > 0; });
    if (waitPlayers.length > 0) {
      var totalWait = waitPlayers.reduce(function(sum, p) { return sum + (p.totalWaitTime || 0); }, 0);
      var totalCount = waitPlayers.reduce(function(sum, p) { return sum + (p.waitCount || 0); }, 0);
      var avgWait = totalWait / totalCount;
      if (avgWait > 30000) {
        highlights.push({
          icon: '⏱️',
          label: App.t('hlAvgWaitTime'),
          value: App.Utils.formatTime(avgWait)
        });
      }
    }

    return highlights;
  },

  renderSync: function() {
    var shareLinkEl = document.getElementById('syncShareLink');
    var disconnectBtn = document.getElementById('btnDisconnect');
    var joinRow = document.getElementById('joinSessionRow');
    if (App.Sync.connected) {
      disconnectBtn.hidden = false;
      if (joinRow) joinRow.hidden = true;
      shareLinkEl.hidden = false;
      var url = this._buildShareUrl(App.state.sessionId);
      document.getElementById('syncShareUrl').value = url;
      var viewUrlEl = document.getElementById('syncViewUrl');
      if (viewUrlEl) viewUrlEl.value = this._buildViewUrl(App.state.sessionId);
    } else {
      disconnectBtn.hidden = true;
      if (joinRow) joinRow.hidden = false;
      shareLinkEl.hidden = true;
    }
  },

  _buildShareUrl: function(sessionId) {
    var base = window.location.href.split('?')[0].split('#')[0];
    return base + '?session=' + encodeURIComponent(sessionId);
  },

  // Share link that opens the session in view-only mode (TV, shared tablet)
  _buildViewUrl: function(sessionId) {
    return this._buildShareUrl(sessionId) + '&view=1';
  },

  _bindSync: function() {
    var self = this;

    document.getElementById('btnJoinSession').addEventListener('click', function() {
      var sessionId = document.getElementById('sessionIdInput').value.trim();
      if (!sessionId) {
        App.UI.showToast(App.t('enterSessionId'));
        return;
      }
      App.Sync.init(sessionId, false, function(ok) {
        if (ok) {
          App.Analytics.track('sync_join', { source: 'manual' });
          App.Utils.updateUrlSession(sessionId);
          App.UI.showToast(App.t('connectedToSession') + sessionId);
          self.renderSync();
        }
      });
    });

    document.getElementById('btnDisconnect').addEventListener('click', function() {
      App.Sync.disconnect();
      App.Analytics.track('sync_disconnect');
      App.UI.showToast(App.t('syncDisconnected'));
      self.renderSync();
    });

    document.getElementById('btnCopyLink').addEventListener('click', function() {
      var urlInput = document.getElementById('syncShareUrl');
      navigator.clipboard.writeText(urlInput.value).then(function() {
        App.UI.showToast(App.t('linkCopied'));
      });
    });

    document.getElementById('btnCopyViewLink').addEventListener('click', function() {
      var viewInput = document.getElementById('syncViewUrl');
      navigator.clipboard.writeText(viewInput.value).then(function() {
        App.UI.showToast(App.t('linkCopied'));
      });
    });
  },

  // --- Mode toggle ---
  // --- Finish game confirm ---
  _showScheduleEditModal: function(scheduleId) {
    var entry = App.state.schedule.find(function(e) { return e.id === scheduleId; });
    if (!entry || entry.status !== 'pending') return;

    var splitObj = { teamA: entry.teamA.slice(), teamB: entry.teamB.slice() };

    var html = '<h2>' + App.t('scheduleGame') + '</h2>';
    html += App.UI._buildCustomSplitHtml(splitObj.teamA, splitObj.teamB);
    html += '<div class="btn-row">';
    html += '<button class="btn btn-success" id="btnScheduleEditSave">' + App.t('ok') + '</button>';
    html += '<button class="btn btn-secondary" onclick="App.UI.hideModal()">' + App.t('cancelAction') + '</button>';
    html += '</div>';

    this.showModal(html);

    // Activate the custom split area immediately
    var customArea = document.getElementById('customSplitArea');
    customArea.classList.add('active');
    App.UI._syncCustomSplit(customArea, splitObj);

    // Handle chip clicks
    document.getElementById('modalContent').addEventListener('click', function(e) {
      var chip = e.target.closest('.custom-split-chip');
      if (chip) {
        App.UI._handleCustomChipClick(chip, customArea, splitObj);
      }
    });

    // Save
    document.getElementById('btnScheduleEditSave').addEventListener('click', function() {
      if (!App.Shuffle.updateGameTeams(entry.id, splitObj.teamA, splitObj.teamB)) {
        App.UI.showToast(App.t('scheduleEditConflict'));
        return;
      }
      App.Analytics.track('schedule_edit_saved');
      App.UI.hideModal();
      App.UI.renderAll();
    });
  },

  _showScheduleCreateModal: function() {
    var present = App.Players.getPresent().filter(function(p) {
      return !App.Players.isOnCourt(p.id);
    });
    if (present.length < 2) {
      App.UI.showToast(App.t('notEnoughPlayers'));
      return;
    }

    var selectedIds = [];

    var html = '<h2>' + App.t('shuffleCreateGame') + '</h2>';
    html += '<p style="color:var(--text-secondary); font-size:13px; margin-bottom:10px;">' + App.t('select2to4Players') + '</p>';
    html += '<div class="player-select-grid" id="playerSelectGrid">';
    present.forEach(function(p) {
      html += '<div class="player-select-item" data-pid="' + p.id + '">';
      html += '<span class="player-select-num">#' + p.number + '</span>\u00a0' + App.UI._pname(p);
      html += '</div>';
    });
    html += '</div>';
    html += '<div id="selectedTeamsPreview"></div>';
    html += '<div class="btn-row">';
    html += '<button class="btn btn-success" id="btnScheduleCreate" disabled>' + App.t('ok') + '</button>';
    html += '<button class="btn btn-secondary" onclick="App.UI.hideModal()">' + App.t('cancelAction') + '</button>';
    html += '</div>';

    this.showModal(html);

    var grid = document.getElementById('playerSelectGrid');
    var btnCreate = document.getElementById('btnScheduleCreate');
    var preview = document.getElementById('selectedTeamsPreview');
    var chosenSplit = null;
    var currentSplit = null;

    // Bound once (see #80): the preview is re-rendered per selection change
    preview.addEventListener('click', function(e2) {
      if (!currentSplit) return;
      var opt = e2.target.closest('.team-split-option');
      if (!opt) return;
      preview.querySelectorAll('.team-split-option').forEach(function(o) { o.classList.remove('selected'); });
      opt.classList.add('selected');
      chosenSplit = currentSplit.allSplits[parseInt(opt.dataset.sidx)];
    });

    grid.addEventListener('click', function(e) {
      var item = e.target.closest('.player-select-item');
      if (!item) return;
      var pid = item.dataset.pid;

      var idx = selectedIds.indexOf(pid);
      if (idx !== -1) {
        selectedIds.splice(idx, 1);
        item.classList.remove('selected');
      } else {
        if (selectedIds.length >= 4) {
          App.UI.showToast(App.t('already4Selected'));
          return;
        }
        selectedIds.push(pid);
        item.classList.add('selected');
      }

      btnCreate.disabled = selectedIds.length < 2 || selectedIds.length > 4;

      if (selectedIds.length >= 2 && selectedIds.length <= 4) {
        var selPlayers = selectedIds.map(function(id) { return App.state.players[id]; });
        var split = App.Suggest.splitTeams(selPlayers);
        chosenSplit = { teamA: split.teamA, teamB: split.teamB };

        var phtml = '<h4>' + App.t('splitHeading') + '</h4><div class="team-split-options">';
        split.allSplits.forEach(function(s, i) {
          phtml += '<div class="team-split-option' + (i === 0 ? ' selected' : '') + '" data-sidx="' + i + '">';
          phtml += '<strong>' + App.UI._esc(s.label) + '</strong>';
          if (s.reasons.length > 0) {
            phtml += '<div style="font-size:11px; color:var(--text-secondary);">' + s.reasons.map(function(r) { return App.UI._esc(r); }).join('; ') + '</div>';
          }
          phtml += '</div>';
        });
        phtml += '</div>';
        preview.innerHTML = phtml;
        currentSplit = split;
      } else {
        preview.innerHTML = '';
        chosenSplit = null;
        currentSplit = null;
      }
    });

    btnCreate.addEventListener('click', function() {
      if (!chosenSplit || selectedIds.length < 2) return;
      var entry = {
        id: App.Utils.generateId('sg'),
        teamA: chosenSplit.teamA,
        teamB: chosenSplit.teamB,
        round: App.Shuffle._nextRound(),
        bench: App.Shuffle._benchFor(chosenSplit.teamA, chosenSplit.teamB),
        status: 'pending',
        courtId: null,
        matchId: null
      };
      App.state.schedule.push(entry);
      App.Analytics.track('schedule_game_created', { player_count: selectedIds.length });
      App.Shuffle.autoAssignAll();
      App.save();
      App.UI.hideModal();
      App.UI.renderAll();
    });
  },

  _showFinishConfirm: function(courtId) {
    var court = App.state.courts[courtId];
    if (!court || !court.currentMatch) return;
    var match = App.state.matches[court.currentMatch];
    if (!match) return;

    var teamANames = match.teamA.map(function(pid) {
      var p = App.state.players[pid];
      return p ? App.UI._pname(p) : '?';
    }).join(' & ');
    var teamBNames = match.teamB.map(function(pid) {
      var p = App.state.players[pid];
      return p ? App.UI._pname(p) : '?';
    }).join(' & ');

    var html = '<h2>' + App.t('finishGameTitle') + ' ' + court.displayNumber + '</h2>';
    html += '<p class="finish-hint" style="margin:0 0 12px">' + App.t('declareWinnerHint') + '</p>';

    // Winner declaration buttons
    html += '<div class="finish-winner-row">';
    html += '<button class="btn finish-winner-btn finish-team-a" id="btnWinnerA">';
    html += '<span class="finish-winner-icon">\uD83C\uDFC6</span> ' + teamANames;
    html += '</button>';
    html += '<span class="finish-vs">vs</span>';
    html += '<button class="btn finish-winner-btn finish-team-b" id="btnWinnerB">';
    html += '<span class="finish-winner-icon">\uD83C\uDFC6</span> ' + teamBNames;
    html += '</button>';
    html += '</div>';

    // Draw button
    html += '<button class="btn finish-draw-btn" id="btnDraw">';
    html += '<span class="finish-winner-icon">\uD83E\uDD1D</span> ' + App.t('matchDraw');
    html += '</button>';

    // Score inputs (always visible)
    html += '<div class="finish-score-row">';
    html += '<input type="number" id="finishScoreA" class="score-input" min="0" max="99" placeholder="0">';
    html += '<span class="finish-score-sep">:</span>';
    html += '<input type="number" id="finishScoreB" class="score-input" min="0" max="99" placeholder="0">';
    html += '</div>';
    html += '<p class="finish-hint">' + App.t('scoreOptional') + '</p>';

    // Cancel & Finish buttons
    html += '<div class="btn-row" style="justify-content:center">';
    html += '<button class="btn btn-secondary" id="btnFinishCancel">' + App.t('cancelAction') + '</button>';
    html += '<button class="btn btn-success" id="btnFinishConfirm">' + App.t('finishConfirm') + '</button>';
    html += '</div>';

    this.showModal(html);

    var self = this;
    function doFinish(score, winner) {
      var durationSec = Math.round((Date.now() - (App.state.courts[courtId].gameStartTime || Date.now())) / 1000);
      App.Analytics.track('game_finish', { has_score: !!score, winner: winner || 'score', duration_sec: durationSec });
      App.UI.hideModal();
      App.Courts.finishGame(courtId, score, winner);
      // Retry all free courts (a previously skipped court may now have free players)
      if (App.Shuffle.isShuffleMode()) App.Shuffle.autoAssignAll();
      App.UI.renderAll();
    }

    document.getElementById('btnWinnerA').addEventListener('click', function() { doFinish(null, 'teamA'); });
    document.getElementById('btnWinnerB').addEventListener('click', function() { doFinish(null, 'teamB'); });
    document.getElementById('btnDraw').addEventListener('click', function() { doFinish(null, 'draw'); });

    document.getElementById('btnFinishConfirm').addEventListener('click', function() {
      var scoreA = document.getElementById('finishScoreA').value.trim();
      var scoreB = document.getElementById('finishScoreB').value.trim();
      var score = null;
      var winner = null;
      if (scoreA || scoreB) {
        // Both fields, whole numbers 0–99; number inputs still accept "-5" (#92)
        var valid = /^\d{1,2}$/.test(scoreA) && /^\d{1,2}$/.test(scoreB);
        if (!valid) {
          App.UI.showToast(App.t('scoreInvalid'));
          return;
        }
        score = scoreA + '-' + scoreB;
        var a = parseInt(scoreA, 10), b = parseInt(scoreB, 10);
        if (a > b) winner = 'teamA';
        else if (b > a) winner = 'teamB';
        else winner = 'draw';
      }
      doFinish(score, winner);
    });

    document.getElementById('btnFinishCancel').addEventListener('click', function(e) {
      e.preventDefault();
      App.UI.hideModal();
    });
  },

  // --- Debug ---
  renderDebug: function() {
    var s = App.state;

    // Sync state
    var syncHtml;
    if (App.Sync.connected) {
      var lastSync = App.Sync._lastSyncTime
        ? App.Sync._lastSyncTime.toLocaleTimeString()
        : '—';
      syncHtml = '<table class="debug-table">' +
        '<tr><td>Status</td><td><strong style="color:var(--success)">' + App.t('debugSyncOn') + '</strong></td></tr>' +
        '<tr><td>' + App.t('debugSyncSession') + '</td><td><strong>' + (s.sessionId || '—') + '</strong></td></tr>' +
        '<tr><td>Firebase ref</td><td><code>' + (App.Sync.ref ? App.Sync.ref.toString() : '—') + '</code></td></tr>' +
        '<tr><td>' + App.t('debugLastSync') + '</td><td><strong>' + lastSync + '</strong></td></tr>' +
        '</table>';
    } else {
      syncHtml = '<p style="color:var(--text-secondary)">' + App.t('debugSyncOff') + '</p>';
    }
    document.getElementById('debugSyncInfo').innerHTML = syncHtml;

    // Creator info
    var creatorEl = document.getElementById('debugCreatorInfo');
    if (creatorEl) {
      var ci = s.creatorInfo;
      if (ci) {
        var createdAt = ci.ts ? new Date(ci.ts).toLocaleString() : '—';
        creatorEl.innerHTML = '<table class="debug-table">' +
          '<tr><td>User-Agent</td><td><strong style="word-break:break-all">' + App.UI._esc(ci.ua || '—') + '</strong></td></tr>' +
          '<tr><td>' + App.t('debugCreatorScreen') + '</td><td><strong>' + App.UI._esc(ci.screen || '—') + '</strong></td></tr>' +
          '<tr><td>' + App.t('debugCreatorTime') + '</td><td><strong>' + createdAt + '</strong></td></tr>' +
          '</table>';
      } else {
        creatorEl.innerHTML = '<p style="color:var(--text-secondary)">—</p>';
      }
    }

    // LocalStorage info
    var keys = [];
    var totalSize = 0;
    for (var i = 0; i < localStorage.length; i++) {
      var key = localStorage.key(i);
      var val = localStorage.getItem(key);
      var size = val ? val.length : 0;
      totalSize += size;
      keys.push({ key: key, size: size });
    }
    keys.sort(function(a, b) { return b.size - a.size; });

    var storageHtml = '<table class="debug-table">' +
      '<tr><td>' + App.t('debugStorageKeys') + '</td><td><strong>' + keys.length + '</strong></td></tr>' +
      '<tr><td>' + App.t('debugStorageSize') + '</td><td><strong>' + this._formatBytes(totalSize) + '</strong></td></tr>';
    if (App.Storage.lastSaveError) {
      storageHtml += '<tr><td>' + App.t('debugLastSaveError') + '</td><td><strong style="color:var(--danger)">' +
        App.UI._esc(App.Utils.formatTimestamp(App.Storage.lastSaveError.time) + ' — ' + App.Storage.lastSaveError.message) + '</strong></td></tr>';
    }
    storageHtml += '</table>';
    storageHtml += '<table class="debug-table debug-table-keys">';
    storageHtml += '<tr><th>Key</th><th>Size</th></tr>';
    keys.forEach(function(k) {
      storageHtml += '<tr><td><code>' + App.UI._esc(k.key) + '</code></td><td>' + App.UI._formatBytes(k.size) + '</td></tr>';
    });
    storageHtml += '</table>';
    document.getElementById('debugStorageInfo').innerHTML = storageHtml;

    // Current state JSON
    var stateJson = JSON.stringify(s, null, 2);
    document.getElementById('debugStateJson').textContent = stateJson;
  },

  _formatBytes: function(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  },

  _seedSession: function(names, courtNumbers, lateIndices, mode) {
    var sessionNames = ['Czwartkowy trening', 'Sobotni turniej', 'Wieczorny sparing', 'Poranki z lotką', 'Liga amatorów', 'Trening grupowy'];
    var randomName = sessionNames[Math.floor(Math.random() * sessionNames.length)];
    App.Session.create(randomName, mode);
    App.Session.initCourts(courtNumbers);
    names.forEach(function(name, i) {
      var id = App.Players.add(name);
      if (lateIndices.indexOf(i) === -1) {
        App.Players.markPresent(id);
      }
    });
    App.save();
    App.UI.renderAll();
    App.i18n.apply();
    App.UI.showToast(App.t('debugSeedDone'));
  },

  _bindDebug: function() {
    var self = this;

    var allNames = ['Ola', 'Kasia', 'Tomek', 'Bartek', 'Magda', 'Ania', 'Piotr', 'Zosia', 'Marek', 'Ewa', 'Kamil', 'Natalia', 'Dawid', 'Justyna', 'Łukasz', 'Marta', 'Jakub', 'Alicja', 'Rafał', 'Weronika'];

    function pickNames(count) {
      var shuffled = allNames.slice();
      for (var i = shuffled.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var tmp = shuffled[i]; shuffled[i] = shuffled[j]; shuffled[j] = tmp;
      }
      return shuffled.slice(0, count);
    }

    document.getElementById('btnSeedQueue13').addEventListener('click', function() {
      App.UI.showConfirm(App.t('debugSeedConfirm'), function() {
        self._seedSession(pickNames(13), [1, 2, 3], [12], 'queue');
      });
    });

    document.getElementById('btnSeedShuffle13').addEventListener('click', function() {
      App.UI.showConfirm(App.t('debugSeedConfirm'), function() {
        self._seedSession(pickNames(13), [1, 2, 3], [12], 'shuffle');
      });
    });

    document.getElementById('btnSeedShuffle20').addEventListener('click', function() {
      App.UI.showConfirm(App.t('debugSeedConfirm'), function() {
        self._seedSession(pickNames(20), [1, 2, 3, 4, 5], [18, 19], 'shuffle');
      });
    });

    document.getElementById('btnClearStorage').addEventListener('click', function() {
      App.UI.showConfirm(App.t('debugConfirmClear'), function() {
        localStorage.clear();
        App.UI.showToast(App.t('debugCleared'));
        setTimeout(function() { window.location.reload(); }, 500);
      });
    });
  },

  _wakeLock: null,
  // What the user asked for. The browser releases the lock whenever the tab
  // hides, so the lock object (and the button state it drives) cannot be used
  // to decide whether to re-acquire on return (#93).
  _wakeLockWanted: false,

  _acquireWakeLock: function(btn) {
    var self = this;
    return navigator.wakeLock.request('screen').then(function(lock) {
      self._wakeLock = lock;
      btn.textContent = '\uD83D\uDD06';
      btn.classList.add('active');
      lock.addEventListener('release', function() {
        self._wakeLock = null;
        btn.textContent = '\u2600';
        btn.classList.remove('active');
      });
      return lock;
    }).catch(function() {});
  },

  _bindWakeLock: function() {
    if (!('wakeLock' in navigator)) return;
    var btn = document.getElementById('btnWakeLock');
    btn.hidden = false;
    var self = this;

    btn.addEventListener('click', function() {
      if (self._wakeLockWanted) {
        self._wakeLockWanted = false;
        if (self._wakeLock) self._wakeLock.release();
        self._wakeLock = null;
        btn.textContent = '\u2600';
        btn.classList.remove('active');
        App.Analytics.track('wake_lock_off');
      } else {
        self._wakeLockWanted = true;
        self._acquireWakeLock(btn);
        App.Analytics.track('wake_lock_on');
      }
    });

    // Re-acquire when the page becomes visible again and the user still wants it
    document.addEventListener('visibilitychange', function() {
      if (document.visibilityState === 'visible' && self._wakeLockWanted && !self._wakeLock) {
        self._acquireWakeLock(btn);
      }
    });
  },

  _bindFullscreen: function() {
    var btn = document.getElementById('btnFullscreen');
    var root = document.documentElement;
    var request = root.requestFullscreen || root.webkitRequestFullscreen;
    // iPhone Safari has no element fullscreen: hide the button instead of
    // throwing on tap (#98)
    if (typeof request !== 'function') {
      btn.hidden = true;
      return;
    }
    btn.addEventListener('click', function() {
      try {
        if (!document.fullscreenElement && !document.webkitFullscreenElement) {
          var p = request.call(root);
          if (p && typeof p.catch === 'function') p.catch(function() {});
        } else {
          var exit = document.exitFullscreen || document.webkitExitFullscreen;
          if (typeof exit === 'function') exit.call(document);
        }
      } catch (e) { /* unsupported in this context */ }
    });
    document.addEventListener('fullscreenchange', function() {
      App.Analytics.track('fullscreen_toggle', { active: !!document.fullscreenElement });
      btn.textContent = document.fullscreenElement ? '\u2716' : '\u26F6';
    });
  },

  _zoomLevels: [1, 1.25, 1.5, 2],

  _bindZoom: function() {
    var self = this;
    var btn = document.getElementById('btnZoom');
    self._updateZoomButton(btn);
    btn.addEventListener('click', function() {
      if (App.Lock.isLocked()) return;
      var current = parseFloat(localStorage.getItem('badminton_zoom')) || 1;
      var idx = self._zoomLevels.indexOf(current);
      var next = self._zoomLevels[(idx + 1) % self._zoomLevels.length];
      localStorage.setItem('badminton_zoom', next);
      App.Analytics.track('zoom_changed', { level: next });
      self._applyZoom();
      self._updateZoomButton(btn);
    });
  },

  _updateZoomButton: function(btn) {
    var zoom = parseFloat(localStorage.getItem('badminton_zoom')) || 1;
    btn.textContent = zoom + 'x';
  },

  // --- View-only on this device (#108) ---
  _bindViewOnly: function() {
    var self = this;
    var cb = document.getElementById('viewOnlyDevice');
    cb.checked = localStorage.getItem('badminton_viewonly') === '1';
    cb.addEventListener('change', function() {
      if (cb.checked) {
        localStorage.setItem('badminton_viewonly', '1');
        App.Analytics.track('view_only', { enabled: true });
        // The flag only takes effect in player mode — go there now
        if (self._setMode) self._setMode(false);
        self.showTab('board');
        self.showToast(App.t('viewOnlyEnabled'));
      } else {
        localStorage.removeItem('badminton_viewonly');
        App.Analytics.track('view_only', { enabled: false });
      }
      self._applyViewOnly();
    });
  },

  _bindHelp: function() {
    document.getElementById('btnHelp').addEventListener('click', function() {
      var steps = App.t('helpSteps');
      var html = '<h2>' + App.t('helpTitle') + '</h2>';
      html += '<ol class="help-steps">';
      for (var i = 0; i < steps.length; i++) {
        html += '<li>' + steps[i] + '</li>';
      }
      html += '</ol>';
      html += '<div class="help-icons">';
      var icons = App.t('helpIcons');
      for (var j = 0; j < icons.length; j++) {
        html += '<div class="help-icon-row"><span class="help-icon-sym">' + icons[j][0] + '</span> ' + icons[j][1] + '</div>';
      }
      html += '</div>';
      html += '<p class="help-copyright">' + App.VERSION + ' &middot; &copy; <a href="https://www.linkedin.com/in/alexeybass/" target="_blank" rel="noopener">Alexey Bass</a> &middot; <a href="https://github.com/alexey-bass/badmixton-flow" target="_blank" rel="noopener">GitHub</a></p>';
      html += '<div class="btn-row"><button class="btn btn-secondary" id="btnCloseHelp">' + App.t('close') + '</button></div>';
      App.UI.showModal(html);
      document.getElementById('btnCloseHelp').addEventListener('click', function() {
        App.UI.hideModal();
      });
      App.Analytics.track('help_open');
    });
  },

  _bindModeToggle: function() {
    var self = this;

    var nav = document.getElementById('tabNav');
    var savedMode = localStorage.getItem('badminton_mode');

    function setMode(isAdmin) {
      if (isAdmin) {
        nav.classList.remove('player-mode');
        document.body.classList.remove('player-mode');
        document.getElementById('modeIcon').innerHTML = '&#9881;';
      } else {
        nav.classList.add('player-mode');
        document.body.classList.add('player-mode');
        document.getElementById('modeIcon').innerHTML = '&#9776;';
      }
      localStorage.setItem('badminton_mode', isAdmin ? 'admin' : 'player');
      self._applyResultsTabVisibility();
      self._applyViewOnly();
    }
    self._setMode = setMode;

    // Restore saved mode, default to player
    setMode(savedMode === 'admin');

    document.getElementById('btnToggleMode').addEventListener('click', function() {
      var isPlayerMode = nav.classList.contains('player-mode');

      if (isPlayerMode) {
        // Switching to admin — require password
        self._showPasswordPrompt(function() {
          setMode(true);
          App.Analytics.track('mode_switch', { mode: 'admin' });
        });
      } else {
        setMode(false);
        App.Analytics.track('mode_switch', { mode: 'player' });
        self.showTab('board');
      }
    });
  },

  _showPasswordPrompt: function(onSuccess) {
    var html = '<h2>' + App.t('adminLogin') + '</h2>';
    html += '<div class="form-row" style="margin:12px 0">';
    html += '<input type="password" id="adminPasswordInput" placeholder="' + App.t('passwordPlaceholder') + '" autocomplete="off">';
    html += '</div>';
    html += '<div class="btn-row">';
    html += '<button class="btn btn-primary" id="btnPasswordOk">' + App.t('ok') + '</button>';
    html += '<button class="btn btn-secondary" id="btnPasswordCancel">' + App.t('cancelAction') + '</button>';
    html += '</div>';
    html += '<div id="passwordError" style="color:var(--danger);font-size:13px;margin-top:8px;" hidden></div>';

    this.showModal(html);
    document.getElementById('adminPasswordInput').focus();

    var self = this;

    document.getElementById('btnPasswordOk').addEventListener('click', function() {
      var pwd = document.getElementById('adminPasswordInput').value;
      if (pwd === 'aleks') {
        self.hideModal();
        onSuccess();
      } else {
        var err = document.getElementById('passwordError');
        err.textContent = App.t('wrongPassword');
        err.hidden = false;
        document.getElementById('adminPasswordInput').value = '';
        document.getElementById('adminPasswordInput').focus();
      }
    });

    document.getElementById('adminPasswordInput').addEventListener('keydown', function(e) {
      if (e.key === 'Enter') {
        document.getElementById('btnPasswordOk').click();
      }
    });

    document.getElementById('btnPasswordCancel').addEventListener('click', function() {
      self.hideModal();
    });
  },

  // --- Timers ---
  _cachedCourtTimers: [],
  _cachedQueueTimers: [],

  cacheTimerElements: function() {
    this._cachedCourtTimers = Array.from(document.querySelectorAll('.court-timer, .board-court-timer'));
    this._cachedQueueTimers = Array.from(document.querySelectorAll('.queue-timer, .bq-timer'));
  },

  startTimers: function() {
    if (this.timerInterval) clearInterval(this.timerInterval);
    var self = this;
    this.timerInterval = setInterval(function() {
      var now = Date.now();
      // Update court timers (skip if no active games)
      var hasOccupied = Object.values(App.state.courts).some(function(c) { return c.occupied; });
      if (hasOccupied) {
        self._cachedCourtTimers.forEach(function(el) {
          var start = parseInt(el.dataset.start);
          if (start) {
            el.textContent = App.Utils.formatTime(now - start);
          }
        });
      }
      // Update queue wait timers (skip if queue empty)
      if (App.state.waitingQueue.length > 0) {
        self._cachedQueueTimers.forEach(function(el) {
          var start = parseInt(el.dataset.queueStart);
          if (start) {
            el.textContent = App.Utils.formatWaitMinutes(now - start);
          }
        });
      }
      // Check auto-lock once per minute
      var nowSec = Math.floor(now / 1000);
      if (nowSec % 60 === 0) {
        App.Lock.checkAutoLock();
      }
    }, 1000);
  },

  // --- Modal ---
  showModal: function(html) {
    // Clone-replace to remove stale event listeners from previous modals
    var old = document.getElementById('modalContent');
    var fresh = old.cloneNode(false);
    fresh.innerHTML = html;
    old.parentNode.replaceChild(fresh, old);
    document.getElementById('modalOverlay').hidden = false;
    this._customSwapTarget = null;
  },

  hideModal: function() {
    document.getElementById('modalOverlay').hidden = true;
    document.getElementById('modalContent').innerHTML = '';
  },

  showConfirm: function(message, onConfirm) {
    var html = '<p style="margin-bottom:16px;">' + message + '</p>';
    html += '<div class="btn-row">';
    html += '<button class="btn btn-danger" id="btnConfirmYes">' + App.t('yes') + '</button>';
    html += '<button class="btn btn-secondary" id="btnConfirmNo">' + App.t('no') + '</button>';
    html += '</div>';

    this.showModal(html);

    document.getElementById('btnConfirmYes').addEventListener('click', function() {
      App.UI.hideModal();
      onConfirm();
    });

    document.getElementById('btnConfirmNo').addEventListener('click', function() {
      App.UI.hideModal();
    });
  },

  // --- Toasts ---
  showToast: function(message) {
    var container = document.getElementById('toastContainer');
    var toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(function() {
      toast.remove();
    }, 3000);
  },

  // --- Player Stats ---
  _computePlayerStats: function(playerId) {
    var player = App.state.players[playerId];
    if (!player) return null;

    var matches = Object.values(App.state.matches).filter(function(m) {
      return m.status === 'finished' &&
        (m.teamA.indexOf(playerId) !== -1 || m.teamB.indexOf(playerId) !== -1);
    });

    var h2h = {};
    var pairStats = {};

    matches.forEach(function(m) {
      var onTeamA = m.teamA.indexOf(playerId) !== -1;
      var myTeam = onTeamA ? m.teamA : m.teamB;
      var oppTeam = onTeamA ? m.teamB : m.teamA;

      var won = null;
      if (m.score) {
        var parts = m.score.split('-').map(function(s) { return parseInt(s.trim()); });
        if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
          var teamAWon = parts[0] > parts[1];
          var teamBWon = parts[1] > parts[0];
          if (teamAWon || teamBWon) {
            won = (onTeamA && teamAWon) || (!onTeamA && teamBWon);
          }
        }
      } else if (m.winner === 'teamA' || m.winner === 'teamB') {
        won = (onTeamA && m.winner === 'teamA') || (!onTeamA && m.winner === 'teamB');
      }

      var partners = myTeam.filter(function(id) { return id !== playerId; });
      partners.forEach(function(partnerId) {
        if (!pairStats[partnerId]) pairStats[partnerId] = { games: 0, wins: 0 };
        pairStats[partnerId].games++;
        if (won) pairStats[partnerId].wins++;
      });

      oppTeam.forEach(function(oppId) {
        if (!h2h[oppId]) h2h[oppId] = { games: 0, wins: 0, losses: 0 };
        h2h[oppId].games++;
        if (won === true) h2h[oppId].wins++;
        if (won === false) h2h[oppId].losses++;
      });
    });

    var favoritePartner = null, maxPartnerGames = 0;
    Object.keys(pairStats).forEach(function(pid) {
      if (pairStats[pid].games > maxPartnerGames) {
        maxPartnerGames = pairStats[pid].games;
        favoritePartner = pid;
      }
    });

    var mostCommonOpp = null, maxOppGames = 0;
    Object.keys(h2h).forEach(function(pid) {
      if (h2h[pid].games > maxOppGames) {
        maxOppGames = h2h[pid].games;
        mostCommonOpp = pid;
      }
    });

    var bestPair = null, bestPairRate = 0;
    Object.keys(pairStats).forEach(function(pid) {
      var ps = pairStats[pid];
      if (ps.games >= 2 && ps.wins > 0) {
        var rate = ps.wins / ps.games;
        if (rate > bestPairRate || (rate === bestPairRate && ps.games > (pairStats[bestPair] ? pairStats[bestPair].games : 0))) {
          bestPairRate = rate;
          bestPair = pid;
        }
      }
    });

    var avgWait = (player.waitCount || 0) > 0
      ? (player.totalWaitTime || 0) / player.waitCount
      : 0;

    return {
      player: player,
      matches: matches,
      favoritePartner: favoritePartner,
      favoritePartnerGames: maxPartnerGames,
      mostCommonOpp: mostCommonOpp,
      mostCommonOppGames: maxOppGames,
      bestPair: bestPair,
      bestPairRate: bestPairRate,
      bestPairGames: bestPair ? pairStats[bestPair].games : 0,
      h2h: h2h,
      pairStats: pairStats,
      avgWait: avgWait
    };
  },

  _showPlayerStats: function(playerId) {
    var stats = this._computePlayerStats(playerId);
    if (!stats) return;
    var p = stats.player;
    var esc = this._esc.bind(this);
    var pname = this._pname.bind(this);
    var wins = p.wins || 0;
    var losses = p.losses || 0;
    var rate = p.gamesPlayed ? Math.round(100 * wins / p.gamesPlayed) : 0;
    var diff = (p.pointsScored || 0) - (p.pointsConceded || 0);
    var diffStr = diff > 0 ? '+' + diff : '' + diff;

    var html = '<h2>' + pname(p) + '</h2>';

    // Overview grid
    html += '<div class="ps-section"><div class="ps-stat-grid">';
    html += '<div class="ps-stat"><div class="ps-stat-val">' + p.gamesPlayed + '</div><div class="ps-stat-label">' + App.t('psGamesPlayed') + '</div></div>';
    html += '<div class="ps-stat"><div class="ps-stat-val">' + wins + ' / ' + losses + '</div><div class="ps-stat-label">W / L</div></div>';
    html += '<div class="ps-stat"><div class="ps-stat-val">' + rate + '%</div><div class="ps-stat-label">' + App.t('psWinRate') + '</div></div>';
    html += '<div class="ps-stat"><div class="ps-stat-val">' + (p.pointsScored || 0) + ':' + (p.pointsConceded || 0) + ' (' + diffStr + ')</div><div class="ps-stat-label">' + App.t('psPoints') + '</div></div>';
    if (stats.avgWait > 30000) {
      html += '<div class="ps-stat"><div class="ps-stat-val">' + App.Utils.formatTime(stats.avgWait) + '</div><div class="ps-stat-label">' + App.t('psAvgWait') + '</div></div>';
    }
    html += '</div></div>';

    // Favorite partner
    if (stats.favoritePartner && App.state.players[stats.favoritePartner]) {
      html += '<div class="ps-section ps-highlight">';
      html += '<span class="ps-highlight-icon">🤝</span> ';
      html += '<strong>' + App.t('psFavoritePartner') + ':</strong> ';
      html += pname(App.state.players[stats.favoritePartner]);
      html += ' <span class="ps-subtle">(' + stats.favoritePartnerGames + ' ' + App.t('psTimesPlayed') + ')</span>';
      html += '</div>';
    }

    // Most common opponent
    if (stats.mostCommonOpp && App.state.players[stats.mostCommonOpp]) {
      html += '<div class="ps-section ps-highlight">';
      html += '<span class="ps-highlight-icon">⚔️</span> ';
      html += '<strong>' + App.t('psMostCommonOpponent') + ':</strong> ';
      html += pname(App.state.players[stats.mostCommonOpp]);
      html += ' <span class="ps-subtle">(' + stats.mostCommonOppGames + ' ' + App.t('psTimesPlayed') + ')</span>';
      html += '</div>';
    }

    // Best pair
    if (stats.bestPair && App.state.players[stats.bestPair]) {
      html += '<div class="ps-section ps-highlight">';
      html += '<span class="ps-highlight-icon">🏆</span> ';
      html += '<strong>' + App.t('psBestPair') + ':</strong> ';
      html += pname(App.state.players[stats.bestPair]);
      html += ' <span class="ps-subtle">(' + Math.round(stats.bestPairRate * 100) + '% ' + App.t('psBestPairRate') + ', ' + stats.bestPairGames + ' ' + App.t('psTimesPlayed') + ')</span>';
      html += '</div>';
    }

    // Head-to-head table
    var h2hKeys = Object.keys(stats.h2h).filter(function(pid) {
      return App.state.players[pid];
    }).sort(function(a, b) {
      return stats.h2h[b].games - stats.h2h[a].games;
    });

    if (h2hKeys.length > 0) {
      html += '<div class="ps-section">';
      html += '<h4>' + App.t('psHeadToHead') + '</h4>';
      html += '<table class="ps-h2h-table">';
      html += '<thead><tr><th>' + App.t('psOpponent') + '</th><th>' + App.t('psPlayed') + '</th><th>' + App.t('psRecord') + '</th></tr></thead><tbody>';
      h2hKeys.forEach(function(oppId) {
        var opp = App.state.players[oppId];
        var rec = stats.h2h[oppId];
        html += '<tr>';
        html += '<td>' + pname(opp) + '</td>';
        html += '<td>' + rec.games + '</td>';
        html += '<td><span class="results-wins">' + rec.wins + '</span>-<span class="results-losses">' + rec.losses + '</span></td>';
        html += '</tr>';
      });
      html += '</tbody></table></div>';
    }

    html += '<div class="btn-row"><button class="btn btn-secondary" onclick="App.UI.hideModal()">' + App.t('closeBtn') + '</button></div>';

    this.showModal(html);
    App.Analytics.track('player_stats_view', { player_id: playerId });
  },

  // --- Print schedule ---
  printSchedule: function() {
    var state = App.state;
    var schedule = state.schedule;
    if (!schedule || schedule.length === 0) return;
    // Print in round order (stable sort) so each round's rows are contiguous
    schedule = schedule.slice().sort(function(a, b) { return (a.round || 0) - (b.round || 0); });

    var esc = this._esc;
    var pname = this._pname.bind(this);
    var sessionName = state.name ? esc(state.name) : '';

    var presentPlayers = Object.values(state.players)
      .filter(function(p) { return p.present; })
      .sort(function(a, b) { return a.number - b.number; });

    // Game rows — grouped by the round stored on each entry (round dividers)
    var activeCourts = Object.values(state.courts)
      .filter(function(c) { return c.active; })
      .sort(function(a, b) { return a.displayNumber - b.displayNumber; });
    var courtCount = activeCourts.length || 1;

    // Round layout: size, display number and stored bench per round
    var roundOrder = [];
    var roundInfo = {};
    schedule.forEach(function(entry) {
      if (!roundInfo[entry.round]) {
        roundInfo[entry.round] = { size: 0, display: roundOrder.length, bench: App.Shuffle.getRoundBench(entry.round) };
        roundOrder.push(entry.round);
      }
      roundInfo[entry.round].size++;
    });
    var hasBench = roundOrder.some(function(r) { return roundInfo[r].bench.length > 0; });

    var gameRows = '';
    var roundPos = {};
    schedule.forEach(function(entry) {
      var info = roundInfo[entry.round];
      var posInRound = roundPos[entry.round] = (roundPos[entry.round] === undefined ? 0 : roundPos[entry.round] + 1);
      var teamANames = entry.teamA.map(function(pid) {
        var p = state.players[pid];
        return p ? ('#' + p.number + '\u00a0' + pname(p)) : '?';
      }).join(' + ');
      var teamBNames = entry.teamB.map(function(pid) {
        var p = state.players[pid];
        return p ? ('#' + p.number + '\u00a0' + pname(p)) : '?';
      }).join(' + ');

      var match = entry.matchId ? state.matches[entry.matchId] : null;
      // Virtually assign courts round-robin by schedule position so players
      // can read their court off the printed schedule even before games run.
      // Finished matches override with the actual court the game played on.
      var courtPrefix = App.t('printCourtPrefix');
      var virtualCourt = activeCourts[posInRound % courtCount];
      var courtCell = virtualCourt ? esc(courtPrefix + virtualCourt.displayNumber) : '';
      var scoreCell = '';
      if (match && match.status === 'finished') {
        if (match.courtId && state.courts[match.courtId]) {
          courtCell = esc(courtPrefix + state.courts[match.courtId].displayNumber);
        }
        // Result column: the score, or for a game finished with the team-win
        // button a trophy with the winning team's letter, or the draw label (#106)
        var res = App.Matches.resultOf(match);
        if (res.score) scoreCell = esc(res.score);
        else if (res.winnerSide) scoreCell = '\uD83C\uDFC6 ' + (res.winnerSide === 'teamA' ? 'A' : 'B');
        else if (res.draw) scoreCell = esc(App.t('printDraw'));
      }

      var round = info.display;
      var isFirstInRound = posInRound === 0;
      var rowspan = info.size;
      var isLastRound = round === roundOrder.length - 1;
      var isRoundEnd = courtCount > 1 && posInRound === info.size - 1 && !isLastRound;
      var classes = [];
      if (isRoundEnd) classes.push('round-end');
      // Alternating round tint — pairs rows visually into round-blocks so the
      // eye can locate a round without counting dividers.
      if (round % 2 === 1) classes.push('round-tint');
      var rowClass = classes.length ? ' class="' + classes.join(' ') + '"' : '';

      // The round cell spans all games in the round, so its bottom edge is
      // the round divider — give it the same bold border as the data cells
      // (except on the final round, which has the normal table-end border).
      var roundCellClass = !isLastRound ? ' class="round-cell"' : '';
      var roundLabel = App.t('printRoundPrefix') + (round + 1);
      var roundCell = isFirstInRound
        ? '<td' + roundCellClass + ' style="text-align:center; vertical-align:top; font-weight:700" rowspan="' + rowspan + '">' + esc(roundLabel) + '</td>'
        : '';

      var benchCell = '';
      if (hasBench && isFirstInRound) {
        var benchNames = info.bench.map(function(pid) {
          var p = state.players[pid];
          return p ? ('#' + p.number + '\u00a0' + pname(p)) : '';
        }).filter(Boolean).join(', ');
        var benchCellClass = !isLastRound ? ' class="round-cell"' : '';
        benchCell = '<td' + benchCellClass + ' style="vertical-align:top; font-size:11px" rowspan="' + rowspan + '">' + benchNames + '</td>';
      }

      gameRows += '<tr' + rowClass + '>' +
        roundCell +
        '<td class="court-cell">' + courtCell + '</td>' +
        '<td>' + teamANames + '</td>' +
        '<td>' + teamBNames + '</td>' +
        '<td class="fill">' + scoreCell + '</td>' +
        benchCell +
        '</tr>';
    });

    var html = '<!DOCTYPE html><html><head><meta charset="utf-8">' +
      '<title>' + App.t('printTitle') + '</title>' +
      '<style>' +
      '* { margin:0; padding:0; box-sizing:border-box; }' +
      'body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size:12px; padding:15mm; color:#222; font-variant-numeric:tabular-nums; }' +
      'h1 { font-size:18px; margin-bottom:2px; }' +
      'h1 .subtitle { font-weight:400; }' +
      'table { width:100%; border-collapse:collapse; margin-top:8px; }' +
      'th, td { border:1px solid #ccc; padding:5px 6px; font-size:12px; }' +
      'th { background:#f5f5f5; font-weight:600; text-align:left; border-bottom:2px solid #666; }' +
      'td.fill { min-width:60px; }' +
      'td.court-cell { text-align:center; width:48px; font-weight:700; font-size:13px; font-variant-numeric:tabular-nums; }' +
      'tr { break-inside:avoid; }' +
      'tr.round-end td, td.round-cell { border-bottom:2px solid #666; }' +
      // Alternating per-round background. Print-friendly gray — light enough
      // to save ink, dark enough to read on white paper.
      'tbody tr.round-tint td { background:#f5f5f5; }' +
      '.footer { margin-top:16px; font-size:10px; color:#999; }' +
      '@media print { body { padding:0; } }' +
      '@page { margin:15mm; size:A4 portrait; }' +
      '</style></head><body>' +
      '<h1>' + App.t('printTitle') +
        ' <span class="subtitle">' + App.t('printForPrefix') + ' ' + App.i18n.plural(presentPlayers.length, {
          one: App.t('printPlayersOne'),
          few: App.t('printPlayersFew'),
          many: App.t('printPlayersMany'),
          other: App.t('printPlayersMany')
        }) + '</span>' +
        (sessionName ? ' — ' + sessionName : '') + '</h1>' +
      '<table><thead><tr>' +
      '<th style="width:36px; text-align:center">#</th>' +
      '<th style="width:48px">' + App.t('printCourt') + '</th>' +
      '<th>' + App.t('printTeam') + ' A</th>' +
      '<th>' + App.t('printTeam') + ' B</th>' +
      '<th>' + App.t('printScore') + '</th>' +
      (hasBench ? '<th>' + App.t('printBench') + '</th>' : '') +
      '</tr></thead><tbody>' +
      gameRows +
      '</tbody></table>' +
      '<div class="footer">' + App.t('printTitle') + ' — ' + new Date().toLocaleString() +
      '<br>Badmixton Flow &copy; ' + new Date().getFullYear() + ' — github.com/alexey-bass/badmixton-flow — ' + App.VERSION + '</div>' +
      '</body></html>';

    var w = window.open('', '_blank');
    if (w) {
      w.document.write(html);
      w.document.close();
      w.focus();
      w.print();
    } else {
      App.UI.showToast('Popup blocked');
    }
  },

  // --- Utilities ---
  _pname: function(p) {
    return this._esc(p.name);
  },

  // Winning team markup shared by History and the Schedule tab
  _winnerSpan: function(namesHtml) {
    return '<span style="color:var(--success)">\uD83C\uDFC6 ' + namesHtml + '</span>';
  },

  _esc: function(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
};

// ============================================================
// DND — Drag and Drop for queue
// ============================================================
App.DnD = {
  draggedId: null,

  init: function(container) {
    var self = this;

    container.addEventListener('dragstart', function(e) {
      if (App.Lock.isReadOnly()) return;
      var item = e.target.closest('.queue-item');
      if (!item) return;
      self.draggedId = item.dataset.id;
      item.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', item.dataset.id);
    });

    container.addEventListener('dragend', function(e) {
      var item = e.target.closest('.queue-item');
      if (item) item.classList.remove('dragging');
      container.querySelectorAll('.drag-over').forEach(function(el) {
        el.classList.remove('drag-over');
      });
      self.draggedId = null;
    });

    container.addEventListener('dragover', function(e) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      var item = e.target.closest('.queue-item');
      if (item && item.dataset.id !== self.draggedId) {
        container.querySelectorAll('.drag-over').forEach(function(el) {
          el.classList.remove('drag-over');
        });
        item.classList.add('drag-over');
      }
    });

    container.addEventListener('drop', function(e) {
      e.preventDefault();
      container.querySelectorAll('.drag-over').forEach(function(el) {
        el.classList.remove('drag-over');
      });

      var targetItem = e.target.closest('.queue-item');
      if (!targetItem || !self.draggedId) return;

      var targetId = targetItem.dataset.id;
      if (targetId === self.draggedId) return;

      var targetIndex = parseInt(targetItem.dataset.index);
      App.Queue.move(self.draggedId, targetIndex);
      App.Analytics.track('queue_reorder');
      App.UI.renderQueue();
    });

    // Touch support for mobile
    this._initTouch(container);
  },

  _initTouch: function(container) {
    var self = this;
    var dragItem = null;
    var startY = 0;
    var clone = null;
    var rafPending = false;

    container.addEventListener('touchstart', function(e) {
      if (App.Lock.isReadOnly()) return;
      var handle = e.target.closest('.drag-handle');
      if (!handle) return;
      var item = handle.closest('.queue-item');
      if (!item) return;

      dragItem = item;
      self.draggedId = item.dataset.id;
      startY = e.touches[0].clientY;

      // Create visual clone
      clone = item.cloneNode(true);
      clone.style.position = 'fixed';
      clone.style.zIndex = '1000';
      clone.style.opacity = '0.8';
      clone.style.width = item.offsetWidth + 'px';
      clone.style.pointerEvents = 'none';
      clone.style.left = item.getBoundingClientRect().left + 'px';
      clone.style.top = item.getBoundingClientRect().top + 'px';
      document.body.appendChild(clone);

      item.classList.add('dragging');
    }, { passive: true });

    container.addEventListener('touchmove', function(e) {
      if (!dragItem || !clone) return;
      e.preventDefault();

      var touch = e.touches[0];
      var touchX = touch.clientX;
      var touchY = touch.clientY;
      clone.style.top = touchY - 20 + 'px';

      // Throttle hit-testing to animation frame rate
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(function() {
        rafPending = false;
        if (!clone) return;

        // Find element under finger
        clone.style.display = 'none';
        var elementBelow = document.elementFromPoint(touchX, touchY);
        clone.style.display = '';

        container.querySelectorAll('.drag-over').forEach(function(el) {
          el.classList.remove('drag-over');
        });

        if (elementBelow) {
          var targetItem = elementBelow.closest('.queue-item');
          if (targetItem && targetItem !== dragItem) {
            targetItem.classList.add('drag-over');
          }
        }
      });
    }, { passive: false });

    // Remove the clone and all drag state. Returns the item that was dragged.
    function endDrag() {
      var item = dragItem;
      if (clone) {
        clone.remove();
        clone = null;
      }
      if (item) item.classList.remove('dragging');
      container.querySelectorAll('.drag-over').forEach(function(el) {
        el.classList.remove('drag-over');
      });
      dragItem = null;
      self.draggedId = null;
      return item;
    }

    container.addEventListener('touchend', function(e) {
      if (!dragItem) return;
      var draggedId = self.draggedId;
      var item = endDrag();

      // Find drop target
      var touch = e.changedTouches[0];
      var elementBelow = document.elementFromPoint(touch.clientX, touch.clientY);
      if (elementBelow) {
        var targetItem = elementBelow.closest('.queue-item');
        if (targetItem && targetItem !== item) {
          var targetIndex = parseInt(targetItem.dataset.index);
          App.Queue.move(draggedId, targetIndex);
          App.Analytics.track('queue_reorder');
          App.UI.renderQueue();
        }
      }
    });

    // The OS cancelled the gesture (notification, palm, call): drop the
    // clone and the drag state, never reorder (#94)
    container.addEventListener('touchcancel', function() {
      if (!dragItem) return;
      endDrag();
    });
  }
};

// ============================================================
// INIT — Application startup
// ============================================================
App.init = function() {
  // Initialize i18n first
  App.i18n.init();

  var today = App.Utils.getISODate(new Date());

  // Check for ?session= URL parameter — try localStorage first
  var urlParams = new URLSearchParams(window.location.search);
  var sessionParam = urlParams.get('session');

  // ?view=1 — put this device into view-only player mode (#108)
  if (urlParams.get('view') === '1') {
    localStorage.setItem('badminton_viewonly', '1');
    localStorage.setItem('badminton_mode', 'player');
  }

  var saved = null;
  if (sessionParam) {
    saved = App.Storage.load(sessionParam);
  }
  if (!saved) {
    // Try last session, then today's date (legacy)
    var lastSuffix = localStorage.getItem(App.Storage.LAST_KEY);
    if (lastSuffix) {
      saved = App.Storage.load(lastSuffix);
      // Only restore if it's from today
      if (saved && saved.date !== today) saved = null;
    }
    if (!saved) {
      // Legacy: try date-keyed session
      saved = App.Storage.load(today);
    }
  }
  if (saved) {
    App.state = saved;
  } else {
    // Create new session
    App.Session.create();
    App.Session.initCourts([1, 2, 3, 4]);
  }

  // Evict bs_* entries older than 30 days, plus empty shells created on page
  // load that never had data added. Keeps localStorage from filling up
  // (~3 MB/year at 2 sessions/week vs. browser cap of ~5-10 MB). Synced
  // sessions remain on Firebase, so this is a local-cache trim, not data loss.
  try {
    App.Storage.pruneOldSessions(30);
    App.Storage.pruneEmptySessions();
  } catch (e) {
    console.error('Prune error:', e);
  }

  // Update URL to reflect current session
  App.Utils.updateUrlSession(App.state.sessionId);

  // Initialize UI
  App.UI.init();
  App.UI.renderAll();

  // If ?session= param didn't match localStorage, try Firebase sync
  if (sessionParam && !App.Storage.load(sessionParam)) {
    document.getElementById('sessionIdInput').value = sessionParam;
    App.Sync.init(sessionParam, false, function(ok) {
      if (ok) {
        App.Analytics.track('sync_join', { source: 'url' });
        App.Utils.updateUrlSession(sessionParam);
        App.UI.renderSync();
      }
    });
  } else if (App.state.settings.syncEnabled) {
    App.Sync.autoConnect(App.state.sessionId, App.state.isAdmin !== false);
  }

  // Close modal on overlay click
  document.getElementById('modalOverlay').addEventListener('click', function(e) {
    if (e.target === this) {
      App.UI.hideModal();
    }
  });
};

// Start on DOM ready
document.addEventListener('DOMContentLoaded', App.init);
