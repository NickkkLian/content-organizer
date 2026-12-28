// The library on this device could not be written for a while (a browser may end the connection to its storage). What it calls
// the last synced version is then older than the last sync, and a change taken back since must not come back from it.
// The app's own js/merge.js, js/store.js and js/sync.js, stand-ins for storage and GitHub, made-up notes, no network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const code = ['merge.js', 'store.js', 'sync.js'].map(f => fs.readFileSync(new URL('../js/' + f, import.meta.url), 'utf8'));
const CFG = { owner: 'someone', repo: 'some-library' };
const doc = (title, savedAt) => ({ version: 1, updatedAt: null, notes: [{ id: 'a', title, savedAt }], deleted: [], compilations: [], deletedComps: [] });

/** One browser: `page()` opens the app again on the same storage. */
function browser(fetch) {
  const kept = new Map(), small = new Map(), state = { broken: false, silent: false };
  const localStorage = { getItem: k => small.get(k) ?? null, setItem: (k, v) => { small.set(k, String(v)); }, removeItem: k => { small.delete(k); } };
  const later = (o, name) => { queueMicrotask(() => o[name]?.()); return o; };
  const db = { createObjectStore() {}, transaction() {
    if (state.broken) throw Error('the connection to the storage is lost');
    const tx = { objectStore: () => ({ get: k => later({ result: structuredClone(kept.get(k)) }, 'onsuccess'), put: (v, k) => { kept.set(k, structuredClone(v)); return later({}, 'onsuccess'); } }) };
    return later(tx, 'oncomplete');
  } };
  const page = async () => {
    const w = { localStorage, structuredClone, URLSearchParams, location: { search: '', hostname: 'localhost' }, console, indexedDB: { open: () => (state.silent ? {} : later({ result: db }, 'onsuccess')) }, setTimeout: (run, ms, ...a) => setTimeout(run, ms / 50, ...a),
      fetch, TextEncoder, TextDecoder, btoa, atob, HubSettingsRuntime: { track: f => f(), fileRead() {} }, SaveStatus: { run: (file, again, write) => write() } };
    w.window = w.self = w; vm.createContext(w); code.forEach(c => vm.runInContext(c, w));
    await w.XHS.store.init(); await w.XHS.store.selectSource(CFG);
    Object.assign(w.XHS.connection, { current: { ...CFG, token: 'made-up' }, pending: false }); return w.XHS;
  };
  return { state, page };
}
/** One sync as js/sync.js does it: the file merged with this library, and the result taken in. */
const sync = async (X, file) => { const sent = X.store.document(), merged = X.merge.mergeDocs(file, sent, undefined, X.store.synced()); await X.store.applyMerged(merged, sent); return merged; };

test('a change taken back while the device could not write its library stays taken back', async () => {
  const b = browser(), p = await b.page();
  let file = await sync(p, doc('start', '2026-01-01T00:00:00.000Z'));
  p.store.update('a', { title: 'Dinner' }); await p.store.flush();
  b.state.broken = true;
  const lost = { ...file, notes: [{ ...p.store.document().notes[0] }] };      // the sync reached the file, the device could not note it
  await assert.rejects(p.store.applyMerged(lost, p.store.document()));
  file = doc('start', new Date(Date.now() + 1000).toISOString());               // taken back, and synced as well
  b.state.broken = false;
  const q = await b.page();
  assert.equal((await sync(q, file)).notes[0].title, 'start');
});

test('two devices that changed different fields still keep both after an ordinary restart', async () => {
  const b = browser(), p = await b.page();
  const file = await sync(p, doc('start', '2026-01-01T00:00:00.000Z'));
  p.store.update('a', { title: 'Dinner' }); await p.store.flush();
  const q = await b.page(), merged = await sync(q, { ...file, notes: [{ ...file.notes[0], category: 'food', savedAt: '2026-01-02T00:00:00.000Z' }] });
  assert.deepEqual([merged.notes[0].title, merged.notes[0].category], ['Dinner', 'food']);
});

/** content.json on a made-up GitHub. answer(n): what happens to write number n. */
function github(start) {
  const g = { file: start, version: 1, puts: 0, answer: () => '' };
  const reply = (status, body) => new Response(JSON.stringify(body), { status });
  g.fetch = async (url, init = {}) => {
    if (init.method !== 'PUT') return reply(200, { content: Buffer.from(JSON.stringify(g.file)).toString('base64'), sha: 's' + g.version, size: 1 });
    const body = JSON.parse(init.body), how = g.answer(++g.puts);
    if (how === 'another device first') { g.file = { ...g.file, notes: [{ ...g.file.notes[0], category: 'food', savedAt: '2026-01-02T00:00:00.000Z' }] }; g.version++; }
    if (body.sha !== 's' + g.version) return reply(409, { message: 'does not match' });
    g.file = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8')); g.version++;
    if (how === 'answer never comes') throw new TypeError('network timeout');
    return reply(200, { content: { sha: 's' + g.version } });
  };
  return g;
}

test('a title taken back after a save that got no answer does not return at the next start', async () => {
  const hub = github(doc('start', '2026-01-01T00:00:00.000Z')), b = browser(hub.fetch), p = await b.page();
  await p.sync.sync();
  p.store.update('a', { title: 'Dinner' }); await p.store.flush();
  hub.answer = () => 'answer never comes';
  await assert.rejects(p.sync.sync());
  assert.equal(hub.file.notes[0].title, 'Dinner');
  await new Promise(r => setTimeout(r, 5));
  p.store.update('a', { title: 'start' }); await p.store.flush();                // taken back, then the page is closed
  hub.answer = () => '';
  const q = await b.page(); await q.sync.sync();
  assert.deepEqual([q.store.getAll()[0].title, hub.file.notes[0].title], ['start', 'start']);
});

test('the connection ended and a new one never answers: the change still reaches GitHub, and the page knows that this device has not kept it', async () => {
  const hub = github(doc('start', '2026-01-01T00:00:00.000Z')), b = browser(hub.fetch), p = await b.page();
  await p.sync.sync(); b.state.broken = b.state.silent = true;
  p.store.update('a', { title: 'Dinner' });
  await Promise.race([p.sync.sync().catch(() => {}), new Promise(r => setTimeout(r, 1000))]);
  assert.equal(hub.file.notes[0].title, 'Dinner'); assert.equal(p.store.error(), true);
});

test('another device writing in the same moment still keeps both changes', async () => {
  const hub = github(doc('start', '2026-01-01T00:00:00.000Z')), b = browser(hub.fetch), p = await b.page();
  await p.sync.sync();
  p.store.update('a', { title: 'Dinner' }); await p.store.flush();
  const before = hub.puts; hub.answer = n => (n === before + 1 ? 'another device first' : '');
  await p.sync.sync();
  assert.deepEqual([hub.file.notes[0].title, hub.file.notes[0].category], ['Dinner', 'food']);
});
