// A search of the saved notes says how many more the archive holds, and "nothing found" stands only where nothing is.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const library = createRequire(import.meta.url)('../js/library.js');
const app = fs.readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');

test('archived records that fit the search and the filter are counted', () => {
  const notes = [{ title: 'Noodle bar', archived: true }, { title: 'Noodle shop', archived: true, platform: 'bili' }, { title: 'Noodle stall' }, { title: 'Museum', archived: true }];
  assert.equal(library.archived(notes, 'noodle'), 2);
  assert.equal(library.archived(notes, 'noodle', n => n.platform === 'bili'), 1);
  assert.equal(library.archived(notes, ' '), 0);
});
test('the empty list names the archive instead of "nothing found" when the archive has it', () => {
  const from = app.indexOf('  function archiveButton('), code = app.slice(from, app.indexOf("    if (activePlace === 'archive') return", from)) + '}';
  const c = vm.createContext({ T: (zh, en) => en, esc: String, firstRead: () => false });
  vm.runInContext(code, c);
  assert.match(c.emptyHtml('noodle', 2), /Nothing in Saved for “noodle”.*data-place="archive">2 more in the archive/);
  assert.match(c.emptyHtml('noodle', 0), /Nothing found for “noodle”/);
});
