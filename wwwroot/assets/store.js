/* Seat Planner – storage. Everything is kept in this browser only.
   Uses IndexedDB (room for a whole school's classes; localStorage stops at about 5 MB), and moves
   data saved by earlier versions out of localStorage the first time it runs. Falls back to
   localStorage where IndexedDB isn't available (e.g. some private-browsing modes).
   Also builds and reads backup files. */
(function () {
  "use strict";
  var DB = "seat-planner", STORE = "kv", KEY = "state", LEGACY = "sp-planner-v1";
  var BACKUP_KIND = "seat-planner-backup";
  var dbp = null, mode = "idb";

  function openDb() {
    if (dbp) return dbp;
    dbp = new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error("no IndexedDB")); return; }
      var req;
      try { req = indexedDB.open(DB, 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = function () { req.result.createObjectStore(STORE); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error("IndexedDB failed")); };
      req.onblocked = function () { reject(new Error("IndexedDB blocked")); };
    });
    return dbp;
  }
  function idb(method, value) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, method === "get" ? "readonly" : "readwrite"), os = tx.objectStore(STORE), req;
        req = method === "get" ? os.get(KEY) : method === "put" ? os.put(value, KEY) : os.delete(KEY);
        tx.oncomplete = function () { resolve(req.result); };
        tx.onerror = tx.onabort = function () { reject(tx.error || new Error("IndexedDB write failed")); };
      });
    });
  }
  function readLegacy() {
    try { var s = localStorage.getItem(LEGACY); return s ? JSON.parse(s) : null; } catch (e) { return null; }
  }

  // Resolves with the saved state (or null). Never rejects.
  function load() {
    return idb("get").then(function (s) {
      if (s) return s;
      var old = readLegacy();
      if (!old) return null;
      return idb("put", old).then(function () { try { localStorage.removeItem(LEGACY); } catch (e) {} return old; }, function () { return old; });
    }, function () {
      mode = "local";
      return readLegacy();
    });
  }

  // Other Seat Planner tabs in this browser are told after each save, so they can reload instead of
  // overwriting it with their older copy (the extension opens a new tab for each hand-off).
  var tabId = Math.random().toString(36).slice(2), chan = null, onExternal = null;
  try {
    chan = new BroadcastChannel("seat-planner");
    chan.onmessage = function (e) { if (e.data && e.data.type === "saved" && e.data.tab !== tabId && onExternal) onExternal(); };
  } catch (e) { chan = null; }

  // Saves are queued so that only the latest state is written and writes never overlap.
  var pending = null, writing = false, onError = null;
  function save(state) {
    pending = JSON.parse(JSON.stringify(state)); // a snapshot, so later edits don't change what's being written
    if (!writing) flush();
  }
  function flush() {
    if (!pending) { writing = false; return; }
    var s = pending; pending = null; writing = true;
    var p = mode === "idb" ? idb("put", s) : new Promise(function (resolve) { localStorage.setItem(LEGACY, JSON.stringify(s)); resolve(); });
    p.then(function () {
      if (chan && !pending) { try { chan.postMessage({ type: "saved", tab: tabId }); } catch (e) {} }
      flush();
    }, function (e) {
      if (mode === "idb") { mode = "local"; pending = pending || s; flush(); return; } // try the fallback once
      writing = false;
      if (onError) onError(e);
    });
  }
  function clearAll() {
    pending = null;
    try { localStorage.removeItem(LEGACY); } catch (e) {}
    return idb("delete").catch(function () {}).then(function () { if (chan) { try { chan.postMessage({ type: "saved", tab: tabId }); } catch (e) {} } });
  }
  function busy() { return writing || !!pending; }

  // ---------------------------------------------------------------- backups
  function backup(state) {
    return JSON.stringify({ kind: BACKUP_KIND, version: 1, saved: new Date().toISOString(), state: state });
  }
  function readBackup(text) {
    var o;
    try { o = JSON.parse(text); } catch (e) { return null; }
    if (!o || o.kind !== BACKUP_KIND || !o.state || typeof o.state.classes !== "object") return null;
    return o;
  }

  window.SeatStore = {
    load: load, save: save, clearAll: clearAll, backup: backup, readBackup: readBackup,
    onError: function (fn) { onError = fn; },
    onExternalChange: function (fn) { onExternal = fn; },
    busy: busy,
    mode: function () { return mode; }
  };
})();
