/* Local library. Cloud sync lives in sync.js; both share this data.

   ⚠️ Storage moved to IndexedDB, away from localStorage. Why:
   localStorage quota is **per origin** (~5 MB) and shared with anything else served from the
   same origin. Video notes carry full transcripts and can easily push it over (observed
   2026-08-04: the Save button "did nothing" — the write was being refused by the quota).
   IndexedDB offers hundreds of MB, and on first start the old data is migrated over and
   **removed from localStorage**, handing the quota back.

   The public API stays synchronous (getAll() returns an array): a working copy lives in
   memory, reads come from memory, writes update memory then persist asynchronously.
   Call await init() at startup; if something calls in before init, it temporarily falls
   back to reading localStorage rather than showing a blank page. */
window.XHS = window.XHS || {};
(function (X) {
  'use strict';
  var T = (window.XHS.i18n && window.XHS.i18n.T) || function (zh, en) { return en; };
  var KEY = 'xhs_notes_v1';
  var DKEY = 'xhs_deleted_v1';   // tombstones: deleted ids, so multi-device sync can't "resurrect" them
  var DB = 'xhs_store', STORE = 'kv';
  var mem = null;                // { key: value } in-memory working copy; null = not initialised yet
  var idbOk = false;
  var activeSource=null,documentExtra={},syncedDoc=null,pendingWrites=Promise.resolve(),storageFailure=null,demoMode=false;

  function openDB(){
    return new Promise(function (res) {
      var r;
      try { r = indexedDB.open(DB, 1); } catch (e) { return res(null); }
      r.onupgradeneeded = function () { try { r.result.createObjectStore(STORE); } catch (e) {} };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { res(null); };
      r.onblocked = function () { res(null); };
    });
  }
  // A browser may end the connection in the middle of a session (an iPhone does that to a page in the background): once more with a new one.
  // At most 3 seconds for its answer: the write to the cloud waits for this one. Writes that come meanwhile share the opening, and after the
  // 3 seconds they fail at once; an answer that comes late is used by the next. (Not in openDB: at the start "no answer" would look like "no library".)
  var reopening = null;
  function reopen(){
    return reopening = reopening || Promise.race([
      openDB().then(function (db) { reopening = null; if (db) dbHandle = db; return db; }),
      new Promise(function (res) { setTimeout(res, 3000, null); })
    ]);
  }
  // work(tx) runs in the same step in which the transaction begins, and gives a promise.
  async function transact(mode, work){
    var tx;
    try { tx = dbHandle.transaction(STORE, mode); }
    catch (e) { var db = await reopen(); if (!db) throw e; tx = db.transaction(STORE, mode); }
    return work(tx);
  }
  /* ⚠️ put and get must stay separate. A previous shared helper used
     `result === undefined ? true : result` so that put could report success — which made a
     missing key on get also return true; callers believed they had data, skipped the fallback,
     and the whole chain failed silently. */
  function idbRead(key){                          // rejects when the library cannot be read: that is not an empty library
    return transact('readonly', function (tx) { return new Promise(function (res, rej) {
      var r = tx.objectStore(STORE).get(key);
      r.onsuccess = function () { res(r.result === undefined ? null : r.result); };
      r.onerror = function () { rej(Error('Browser library read failed')); };
    }); });
  }
  function idbGet(key){ return idbRead(key).catch(function () { return null; }); }
  function idbPut(key, val){
    return transact('readwrite', function (tx) { return new Promise(function (res) {
      var r = tx.objectStore(STORE).put(val, key);
      r.onsuccess = function () { res(true); };
      r.onerror = function () { res(false); };
    }); }).catch(function () { return false; });
  }
  function lsRead(key){
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; }
  }

  var ALL_KEYS = [KEY, DKEY, 'xhs_comps_v1', 'xhs_comps_deleted_v1'];
  var dbHandle = null;

  /** Call once at startup: load data into memory; on first run, migrate from localStorage. */
  function init(){
    demoMode=typeof location!=='undefined'&&new URLSearchParams(location.search).get('demo')==='1';
    if(demoMode){mem={};ALL_KEYS.forEach(function(k){mem[k]=[];});activeSource='demo';return Promise.resolve({migrated:0,idb:false});}
    return openDB().then(function (db) {
      dbHandle = db; idbOk = !!db; mem = {};
      if (!db) {                                  // no IndexedDB (private mode etc.) → keep using localStorage
        ALL_KEYS.forEach(function (k) { mem[k] = lsRead(k); });
        return { migrated: 0, idb: false };
      }
      return Promise.all(ALL_KEYS.map(function (k) { return idbGet(k); })).then(function (vals) {
        var migrated = 0, moves = [];
        ALL_KEYS.forEach(function (k, i) {
          if (vals[i] != null) { mem[k] = vals[i]; return; }
          var fromLS = lsRead(k);                 // not in IndexedDB → migrate from localStorage
          mem[k] = fromLS;
          if (fromLS != null) moves.push(idbPut(k, fromLS).then(function (ok) {
            // ⚠️ Remove from localStorage only **after** the write succeeded, or one failure loses the data
            if (ok) { try { localStorage.removeItem(k); migrated++; } catch (e) {} }
          }));
        });
        return Promise.all(moves).then(function () { return { migrated: migrated, idb: true }; });
      });
    }).catch(function () { mem = mem || {}; return { migrated: 0, idb: false }; });
  }

  /** Persist: IndexedDB first; fall back to localStorage only without it (keeping "throw when full") */
  function persist(key, val){
    if (mem) mem[key] = val;
    if(activeSource){persistSource();return;}
    if (idbOk && dbHandle) {
      idbPut(key, val).then(function (ok) {
        if (!ok) console.warn('IndexedDB write failed; data is still in memory and in the cloud:', key);
      });
      return;
    }
    writeKey(key, JSON.stringify(val));
  }
  function readKey(key){
    if (mem && mem[key] != null) return mem[key];
    if (mem && key in mem) return mem[key] == null ? [] : mem[key];
    var v = lsRead(key);                          // called before init
    return v == null ? [] : v;
  }

  function getAll(){
    var v = readKey(KEY);
    return Array.isArray(v) ? v : [];
  }
  /* ⚠️ A failed write must be **thrown**, never swallowed.
     localStorage quota is per origin (~5 MB). This used to be a bare setItem: once the quota was full
     it threw, the caller (the Save button) died before showing "Saved ★", and the symptom was
     "clicking does nothing". Now the original error is attached and rethrown for the caller to show. */
  function writeKey(key, value){
    try { localStorage.setItem(key, value); }
    catch (e) {
      var full = e && (e.name === 'QuotaExceededError' || e.code === 22 || /quota/i.test(e.message || ''));
      var err = new Error(full
        ? T('本机存储已满（每个网址约 5MB）。数据没有丢，先点「同步到云端」把它存进仓库，再清理旧笔记。',
            'Local storage is full (~5 MB per origin). Nothing is lost — sync to the cloud first, then clear old notes.')
        : (T('写入本机存储失败：', 'Local storage write failed: ') + (e && e.message ? e.message : e)));
      err.quota = full; err.cause = e;
      throw err;
    }
  }
  function setAll(list){ persist(KEY, list); }

  function getDeleted(){ var v = readKey(DKEY); return Array.isArray(v) ? v : []; }
  function setDeleted(ids){ persist(DKEY, Array.from(new Set(ids))); }
  function addDeleted(ids){ setDeleted(getDeleted().concat(ids)); }

  function save(note){
    var list = getAll();
    var idx = note.url ? list.findIndex(function (n) { return n.url && n.url === note.url; }) : -1;
    var record = Object.assign({}, note, {
      id: note.id || (Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
      savedAt: new Date().toISOString()           // refreshed on every save: "latest wins" when merging
    });
    if (idx !== -1) list[idx] = Object.assign({}, list[idx], record, { id: list[idx].id });
    else list.unshift(record);
    setAll(list);
    return record;
  }

  function remove(id){
    setAll(getAll().filter(function (n) { return n.id !== id; }));
    addDeleted([id]);                              // tombstone, so the deletion syncs to the cloud / other devices
  }

  function clear(){
    addDeleted(getAll().map(function (n) { return n.id; }));
    setAll([]);
  }

  // After a sync, replace the local cache with the merged result
  function replaceAll(notes){ setAll(notes || []); }

  // Patch one note in place (by id); savedAt is refreshed so "latest wins" across devices
  function update(id, patch){
    setAll(getAll().map(function (n) {
      return n.id === id ? Object.assign({}, n, patch, { savedAt: new Date().toISOString() }) : n;
    }));
  }

  // Archive: flag the given ids and refresh savedAt (syncs with the note; latest wins)
  function setArchived(ids, flag){
    var set = {}; (Array.isArray(ids) ? ids : [ids]).forEach(function (id) { set[id] = 1; });
    setAll(getAll().map(function (n) { return set[n.id] ? Object.assign({}, n, { archived: !!flag, savedAt: new Date().toISOString() }) : n; }));
  }

  // ---------- Compilations (AI-consolidated long-form pieces) ----------
  var CKEY = 'xhs_comps_v1';
  var CDKEY = 'xhs_comps_deleted_v1';

  function getComps(){ var v = readKey(CKEY); return Array.isArray(v) ? v : []; }
  function setComps(list){ persist(CKEY, list); }
  function getCompsDeleted(){ var v = readKey(CDKEY); return Array.isArray(v) ? v : []; }
  function setCompsDeleted(ids){ persist(CDKEY, Array.from(new Set(ids))); }

  function saveComp(comp){
    var list = getComps();
    var rec = Object.assign({}, comp, {
      id: comp.id || ('c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
      savedAt: new Date().toISOString()
    });
    var idx = list.findIndex(function (c) { return c.id === rec.id; });
    if (idx !== -1) list[idx] = rec; else list.unshift(rec);
    setComps(list);
    return rec;
  }
  function removeComp(id){
    setComps(getComps().filter(function (c) { return c.id !== id; }));
    setCompsDeleted(getCompsDeleted().concat([id]));
  }
  function replaceAllComps(list){ setComps(list || []); }

  /* Set while the library on this device could not be written: what it calls the last synced version is then older than the
     last sync, and merging against it would bring back what was taken out since. */
  function staleKey(scope){return 'xhs_stale_v1:'+scope;}
  function storageError(error){
    storageFailure=error;
    try{localStorage.setItem(staleKey(activeSource),'1');}catch(e){}
    if(typeof dispatchEvent==='function')dispatchEvent(new CustomEvent('clipbind-storage-error'));
  }
  function sourceScope(cfg){return cfg&&cfg.owner&&cfg.repo?encodeURIComponent(cfg.owner+'/'+cfg.repo):'offline';}
  function sourceKey(scope){return 'xhs_source_v1:'+scope;}
  function emptyCapsule(){return {version:1,values:Object.fromEntries(ALL_KEYS.map(k=>[k,[]])),extra:{version:1,updatedAt:null}};}
  function checkCapsule(value){
    if(!value||value.version!==1||!value.values||!value.extra||typeof value.extra!=='object'||Array.isArray(value.extra)||ALL_KEYS.some(k=>!Array.isArray(value.values[k])))throw Error('Invalid browser library');
    return value;
  }
  function capsule(){
    const values={};ALL_KEYS.forEach(k=>{const value=mem&&k in mem?mem[k]:lsRead(k);if(value!=null&&!Array.isArray(value))throw Error('Invalid browser collection');values[k]=structuredClone(value||[]);});
    return Object.assign({version:1,values,extra:structuredClone(documentExtra)},syncedDoc&&{synced:syncedDoc});
  }
  function documentOf(value){
    checkCapsule(value);return Object.assign({version:1,updatedAt:null},value.extra,{notes:value.values[KEY],deleted:value.values[DKEY],compilations:value.values['xhs_comps_v1'],deletedComps:value.values['xhs_comps_deleted_v1']});
  }
  function toCapsule(doc){
    if(X.merge.shapeProblems(doc).length)throw Error('Invalid library');
    const normalized=X.merge.normalizeDoc(doc),extra={};Object.keys(doc).forEach(k=>{if(!['notes','deleted','compilations','deletedComps'].includes(k))extra[k]=structuredClone(doc[k]);});
    return checkCapsule({version:1,values:{[KEY]:structuredClone(normalized.notes),[DKEY]:structuredClone(normalized.deleted),xhs_comps_v1:structuredClone(normalized.compilations),xhs_comps_deleted_v1:structuredClone(normalized.deletedComps)},extra});
  }
  function useCapsule(value){checkCapsule(value);mem=structuredClone(value.values);documentExtra=structuredClone(value.extra);syncedDoc=value.synced||null;storageFailure=null;}
  function writeFallback(key,value){
    const raw=JSON.stringify(value);localStorage.setItem(key,raw);if(localStorage.getItem(key)!==raw)throw Error('Browser storage readback failed');
  }
  async function readSource(scope){
    const key=sourceKey(scope),value=idbOk&&dbHandle?await idbRead(key):lsRead(key);
    return value==null?null:checkCapsule(value);
  }
  async function atomicPut(scope,value){
    if(demoMode)return;
    const key=sourceKey(scope);
    if(!idbOk||!dbHandle){writeFallback(key,value);return;}
    await transact('readwrite',tx=>new Promise((resolve,reject)=>{try{tx.objectStore(STORE).put(structuredClone(value),key);tx.oncomplete=resolve;tx.onerror=()=>reject(Error('Browser library write failed'));tx.onabort=()=>reject(Error('Browser library write aborted'));}catch(error){reject(error);}}));
    const saved=await idbRead(key);if(JSON.stringify(saved)!==JSON.stringify(value))throw Error('Browser library readback failed');
    localStorage.removeItem(staleKey(scope));
  }
  function persistSource(){
    const value=capsule(),scope=activeSource;
    if(demoMode)return;
    if(!idbOk||!dbHandle){delete value.synced;try{writeFallback(sourceKey(scope),value);storageFailure=null;}catch(error){storageError(error);throw error;}return;}
    pendingWrites=pendingWrites.catch(()=>{}).then(()=>atomicPut(scope,value)).then(()=>{storageFailure=null;},error=>{storageError(error);throw error;});
    const work=typeof HubSettingsRuntime!=='undefined'?HubSettingsRuntime.track(()=>pendingWrites):pendingWrites;void work.catch(()=>{});
  }
  async function flush(){await pendingWrites;if(storageFailure)throw storageFailure;}
  async function selectSource(cfg,carry){
    if(demoMode)return;
    await pendingWrites.catch(()=>{});if(storageFailure)throw storageFailure;
    const scope=sourceScope(cfg);if(activeSource===scope)return;
    let value=await readSource(scope);if(value&&localStorage.getItem(staleKey(scope)))delete value.synced;
    if(!value){
      if(activeSource===null){
        const marker='co-cache-original-v1';let original=localStorage.getItem(marker);
        if(original===null){localStorage.setItem(marker,scope);if(localStorage.getItem(marker)!==scope)throw Error('Browser source readback failed');original=scope;}
        value=original===scope?capsule():emptyCapsule();
      }else value=emptyCapsule();
    }
    if(carry)value=Object.assign(toCapsule(X.merge.mergeDocs(documentOf(value),carry)),value.synced&&{synced:value.synced});
    await atomicPut(scope,value);activeSource=scope;useCapsule(value);
  }
  async function replaceSnapshot(doc){
    const value=Object.assign(toCapsule(doc),{synced:structuredClone(doc)}),scope=activeSource;if(!scope)throw Error('Browser source not ready');
    await pendingWrites.catch(()=>{});
    pendingWrites=atomicPut(scope,value).then(()=>useCapsule(value),error=>{storageError(error);throw error;});
    await pendingWrites;
  }
  // doc: what the file holds now; sent: this library as the sync took it. What was changed here meanwhile stays.
  async function applyMerged(doc,sent){
    useCapsule(Object.assign(toCapsule(X.merge.mergeDocs(doc,documentOf(capsule()),undefined,sent)),{synced:structuredClone(doc)}));persistSource();await flush();
  }
  // Called before a write to the file: without an answer the write may or may not be there, so no version is known until
  // applyMerged records one. Until then a note is taken whole from the later save, so a change taken back stays taken back.
  // A mark beside the library, not a new copy of it: a second tab's library must not be overwritten by a save that fails.
  async function forgetSynced(){syncedDoc=null;await flush();try{localStorage.setItem(staleKey(activeSource),'1');}catch(e){persistSource();await flush();}}
  async function retryPersistence(){storageFailure=null;persistSource();await flush();}
  X.store = {
    document:()=>documentOf(capsule()),synced:()=>syncedDoc,forgetSynced,source:()=>activeSource,sourceScope,selectSource,replaceSnapshot,applyMerged,flush,retryPersistence,error:()=>Boolean(storageFailure),
    init: init, _idb: function(){ return idbOk; },
    getAll: getAll, save: save, update: update, remove: remove, clear: clear,
    getDeleted: getDeleted, setDeleted: setDeleted, replaceAll: replaceAll,
    archive: function (ids) { setArchived(ids, true); }, unarchive: function (ids) { setArchived(ids, false); },
    getComps: getComps, saveComp: saveComp, removeComp: removeComp, replaceAllComps: replaceAllComps,
    getCompsDeleted: getCompsDeleted, setCompsDeleted: setCompsDeleted
  };
})(window.XHS);
