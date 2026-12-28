// The browser may end the connection to the library in the middle of a session. The next note must still be stored on this device, and a
// library that cannot be read must never be taken for an empty one. Made-up notes, the app's own merge.js and store.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { storage } from './closing-db.mjs';
const text = f => fs.readFileSync(new URL('../js/' + f, import.meta.url), 'utf8');
const A = { owner: 'o', repo: 'r', branch: 'main', path: 'notes.json' }, B = { ...A, repo: 'other' };
async function open(disk, source = A) {
  const c = disk.page({ XHS: {}, location: { search: '', pathname: '/' }, URLSearchParams, dispatchEvent() {}, CustomEvent: class {}, setTimeout: (run, ms, ...a) => setTimeout(run, ms / 50, ...a) });
  for (const f of ['merge.js', 'store.js']) vm.runInContext(text(f), c);
  await c.XHS.store.init(); if (source) await c.XHS.store.selectSource(source); return c.XHS.store;
}
const titles = store => [...store.getAll()].map(n => n.title).sort();
test('a note saved after the connection ended is stored, and is there on the next page', async () => {
  const disk = storage(), store = await open(disk);
  store.save({ title: 'first', url: 'https://a.example/1' }); await store.flush(); disk.endConnections();
  store.save({ title: 'second', url: 'https://a.example/2' }); await store.flush(); assert.equal(store.error(), false);
  disk.endConnections(); await store.forgetSynced(); assert.deepEqual(titles(await open(disk)), ['first', 'second']);
});
test('when no new connection opens either, the save is reported, and Retry stores it', async () => {
  const disk = storage(), store = await open(disk); disk.endConnections(); disk.refuseOpens(1);
  store.save({ title: 'late', url: 'https://a.example/3' }); await assert.rejects(store.flush()); assert.equal(store.error(), true);
  await store.retryPersistence(); assert.equal(store.error(), false); assert.deepEqual(titles(await open(disk)), ['late']);
});
test('a new connection that never answers: the save is reported in time, later saves do not wait again, and an answer that comes late is used', async () => {
  const within = (promise, ms) => Promise.race([promise, new Promise(r => setTimeout(r, ms, 'still waiting'))]), failed = store => store.flush().then(() => 'stored', () => 'reported');
  const disk = storage(), store = await open(disk); disk.endConnections(); disk.silence();
  store.save({ title: 'late', url: 'https://a.example/5' }); assert.equal(await within(failed(store), 500), 'reported'); assert.equal(store.error(), true);
  store.save({ title: 'later', url: 'https://a.example/6' }); assert.equal(await within(failed(store), 30), 'reported');
  disk.answer(); await new Promise(r => setTimeout(r, 20)); await store.retryPersistence(); assert.equal(store.error(), false); assert.deepEqual(titles(await open(disk)), ['late', 'later']);
});
test('changing the library after the connection ended reads the other one; if it cannot be read, it is left alone', async () => {
  const disk = storage(), other = await open(disk, B); other.save({ title: 'kept', url: 'https://a.example/4' }); await other.flush();
  const store = await open(disk); disk.endConnections(); await store.selectSource(B); assert.deepEqual(titles(store), ['kept']);
  await store.selectSource(A); disk.endConnections(); disk.refuseOpens(1); await assert.rejects(store.selectSource(B)); assert.deepEqual(titles(await open(disk, B)), ['kept']);
});
