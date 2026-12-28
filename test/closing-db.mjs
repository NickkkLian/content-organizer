// A small imitation of the browser's storage for tests: IndexedDB whose open connections the browser can end in the middle of a session (an
// iPhone does that to a page in the background), and a localStorage beside it. Both outlive a page; page() gives the next one.
import vm from 'node:vm';
export function storage() {
  const databases = new Map(), local = new Map(), open = new Set(); let refuse = 0, silent = false; const held = [];
  const indexedDB = {deleteDatabase(name) { databases.delete(name); return {}; }, open(name) {
    const request = {};
    const answer = () => {
      if (silent) return held.push(answer);   // neither an answer nor an error, until answer() is called
      if (refuse > 0) { refuse--; request.error = new Error('refused'); return request.onerror?.({target: request}); }
      const fresh = !databases.has(name); if (fresh) databases.set(name, new Map()); const stores = databases.get(name);
      const connection = {ended: false, objectStoreNames: {contains: (s) => stores.has(s)}, createObjectStore(s, o) { stores.set(s, {path: o?.keyPath, rows: new Map()}); }, close() { this.ended = true; open.delete(this); },
        transaction(names) {
          if (this.ended) throw Object.assign(new Error('The database connection is closing.'), {name: 'InvalidStateError'});
          const steps = []; let stopped = false;
          const ask = (work) => { const q = {}; steps.push([q, work]); return q; };
          const t = {error: null, commit() {}, abort() { stopped = true; setTimeout(() => t.onabort?.(), 0); }, objectStore(s = names) {
            const {path, rows} = stores.get(s), keyOf = (v) => JSON.stringify(Array.isArray(path) ? path.map((p) => v[p]) : v[path]);
            return {get: (k) => ask(() => structuredClone(rows.get(JSON.stringify(k)))), getAll: () => ask(() => [...rows.values()].map((v) => structuredClone(v))),
              put: (v, k) => { const copy = structuredClone(v), key = path ? keyOf(copy) : JSON.stringify(k); return ask(() => { rows.set(key, copy); }); },
              delete: (k) => ask(() => { rows.delete(JSON.stringify(k)); }), clear: () => ask(() => { rows.clear(); })};
          }};
          const next = () => { if (stopped) return; if (!steps.length) return t.oncomplete?.(); const [q, work] = steps.shift(); q.result = work(); q.onsuccess?.({target: q}); setTimeout(next, 0); };
          setTimeout(next, 0); return t;
        }};
      open.add(connection); request.result = connection; if (fresh) request.onupgradeneeded?.({target: request}); request.onsuccess?.({target: request});
    };
    setTimeout(answer, 0);
    return request;
  }};
  const localStorage = {getItem: (k) => local.has(k) ? local.get(k) : null, setItem: (k, v) => { local.set(k, String(v)); }, removeItem: (k) => { local.delete(k); }, key: (i) => [...local.keys()][i] ?? null, get length() { return local.size; }};
  return {local, databases, endConnections() { for (const c of open) c.ended = true; open.clear(); }, refuseOpens(n) { refuse = n; }, silence() { silent = true; }, answer() { silent = false; held.splice(0).forEach((run) => run()); },
    page(more = {}) { const c = vm.createContext({indexedDB, localStorage, setTimeout, clearTimeout, structuredClone, TextEncoder, console: {warn() {}, log() {}}, ...more}); c.window = c; return c; }};
}
