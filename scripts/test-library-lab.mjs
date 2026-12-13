// Run with node scripts/test-library-lab.mjs. No browser, accounts or server needed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: "export * from './model'; export * from './filters'; export * from './MarkControls'; export * from './store'; export * from './shelf'; export * from './notes';",
    resolveDir: 'src/components/Library/lab',
  },
  bundle: true, write: false, format: 'cjs', platform: 'node', external: ['react', 'react-dom', '@mui/material'], mainFields: ['module', 'main'], jsx: 'automatic',
});
const lab = {};
new Function('module', 'require', outputFiles[0].text)(lab, createRequire(import.meta.url));
const { matchesMarks, marks, nextMark, readFilters, MarkControls, homeFilter, sortRows, buildRows, emptyState, groupRows, actions } = lab.exports;

assert.equal(nextMark(null), '1');
assert.equal(nextMark('1'), '-1');
assert.equal(nextMark('-1'), null);
assert.equal(readFilters(new URLSearchParams('built=1&unbuilt=1'), true, true).built, '1');
assert.equal(readFilters(new URLSearchParams('unbuilt=1'), true, true).built, '-1');

for (let i = 0; i < 27; i++) {
  const states = marks.map((_, j) => Math.floor(i / (3 ** j)) % 3);
  const params = new URLSearchParams();
  states.forEach((s, j) => { if (s) params.set(marks[j], s === 1 ? '1' : '-1'); });
  const filters = readFilters(params, true, true);
  for (const compact of [true, false]) {
    const html = renderToStaticMarkup(createElement(MarkControls, { filters, compact, want: true, built: true, all: !i }));
    assert.deepEqual([...html.matchAll(/<button[^>]+value="([^"]+)"/g)].map(m => m[1]), ['library', ...marks]);
    assert.equal(html.includes('aria-label="No build"'), states[2] === 2);
    assert.equal(html.includes('aria-label="Has a build"'), states[2] !== 2);
  }
  for (let bits = 0; bits < 8; bits++) {
    const row = { liked: !!(bits & 1), wantAt: bits & 2, built: !!(bits & 4) };
    const expected = states.every((s, j) => !s || !!(bits & (1 << j)) === (s === 1));
    assert.equal(matchesMarks(row, filters), expected);
  }
}

const games = new Map(['z', 'a', 'c'].map(id => [id, {
  id, title: id, release_date: '2024-01-01', img_or_link: 'link',
  expand: { tags: [{ name: 'Clickable Static' }], authors: [{ name: 'Author' }] },
}]));
const state = emptyState();
state.entries = { z: { want: 1, note: 'Dragon' }, a: { want: 2 }, c: { note: 'Notebook' } };
const flags = { likeDates: true, buildMarks: true, staticBuilds: true, wantBtn: true, notes: true, folders: true, rating: true };
const builds = new Map([['z', { last: 100, n: 1 }]]);
for (const source of ['ib', 'nb']) {
  const S = { st: structuredClone(state), baseLiked: new Set(), ib: new Map(), nb: new Map() };
  S.set = fn => { S.st = fn(S.st); };
  const button = () => actions(S, { flags: new Set([...Object.keys(flags), 'settings']) });
  const current = () => buildRows(games, S.st, S.baseLiked, S.ib, S.nb, { ...flags, moveOnBuild: S.st.prefs.moveOnBuild })
    .find(r => r.id === 'z');
  const check = (want, built) => {
    assert.equal(button().isWanted('z'), want);
    assert.equal(!!current().wantAt, want);
    assert.equal(current().built, built);
    assert.equal(current().e.note, 'Dragon');
  };
  check(true, false);
  S[source] = new Map(builds);
  check(false, true);
  button().setPrefs({ moveOnBuild: false });
  check(true, true);
  button().setPrefs({ moveOnBuild: true });
  check(false, true);
  S[source].clear();
  check(true, false);
  S[source] = new Map(builds);
  button().toggleWant('z');
  check(true, true);
  button().toggleWant('z');
  check(false, true);
  S[source].clear();
  check(false, false);
}
const rows = buildRows(games, state, new Set(['z']), new Map(), builds, { ...flags, moveOnBuild: false });
assert.equal(rows.length, 3);
const params = new URLSearchParams('format=img&authors=Author&tags=Static,-Horror&year=2024&q=dragon&built=1&liked=1&want=1');
const filtered = homeFilter(rows, r => r.g, params, true, r => r.e.note);
assert.deepEqual(filtered.filter(r => matchesMarks(r, readFilters(params, true, true))).map(r => r.id), ['z']);
assert.deepEqual(sortRows(rows, 'order', 1, ['a', 'z', 'c']).map(r => r.id), ['a', 'z', 'c']);
for (const dir of [-1, 1]) {
  const sorted = sortRows(rows, 'build', dir, []);
  assert.equal(sorted[0].id, 'z');
  assert.equal(groupRows(sorted, 'build').at(-1).rows.length, 2);
}
assert.deepEqual(sortRows(rows, 'order', -1, ['a']).map(r => r.id), sortRows(rows, 'order', 1, ['a']).reverse().map(r => r.id));
console.log('Passed: 54 toolbar renders, 216 filter cases, move/copy, replay, build deletion, search and order.');

const { drawOrder, viewParams, unavailableView, NOTES, GROUPS } = lab.exports;
const all = new Set(NOTES.map((n) => n.id));
assert.equal(all.size, NOTES.length);
for (const n of NOTES) assert.ok(GROUPS.includes(n.group) && n.why && n.what && n.sum);

const buildTime = Date.parse('2024-01-02T01:00:00Z');
const dated = (ms) => new Date(ms).toISOString();
const buildGames = new Map([...games].map(([id, g], i) => [id, {
  ...g, bumped_at: dated(buildTime + 10), game_updated_at: dated(buildTime + i - 1),
}]));
const builtAll = new Map([...games.keys()].map((id) => [id, { last: buildTime, n: 1 }]));
const buildFlags = { ...flags, scoped: true, sinceBuild: true, moveOnBuild: true };
const updated = (items) => items.filter((r) => r.updatedAfterBuild).map((r) => r.id);
const buildList = (nb, f = {}) => buildRows(buildGames, state, new Set(), builtAll, nb, { ...buildFlags, ...f });
const later = new Map([['c', { last: buildTime + 100, n: 2 }]]);
assert.deepEqual(updated(buildList(new Map())), ['c']);
assert.deepEqual(updated(buildList(later)), []);
assert.deepEqual(updated(buildList(later, { staticBuilds: false })), ['c']);
assert.deepEqual(updated(buildList(later, { sinceBuild: false })), []);
assert.ok(!buildList(later, { buildMarks: false }).some((r) => r.built));
assert.equal(buildList(later)[0].added, undefined);
assert.equal(buildList(later, { notes: false })[0].e.note, undefined);
assert.equal(state.entries.z.note, 'Dragon');

const deck = ['c', 'a', 'z', 'z'];
for (const random of [0, 0.5, 0.999]) {
  const shuffled = drawOrder(deck, () => random);
  assert.equal(shuffled.length, 3);
  assert.deepEqual(new Set(shuffled), new Set(deck));
}
assert.deepEqual(deck, ['c', 'a', 'z', 'z']);
const view = { integrated: true, params: 'liked=1&built=-1&q=test&tags=RPG&sort=order', shelf: 'f:f1', sort: 'order', dir: 1, updates: false, query: '' };
const query = new URLSearchParams(view.params + '&unrelated=no');
assert.equal(viewParams(query, true).has('unrelated'), false);
assert.equal(viewParams(query, false).toString(), 'built=-1');
const folderIds = new Set(['f1']);
const reason = (v, disabled = []) => unavailableView(v, true, folderIds, (k) => all.has(k) && !disabled.includes(k));
assert.equal(reason(view), '');
assert.ok(reason(view, ['myOrder']));
assert.ok(reason({ ...view, shelf: 'f:gone' }));
assert.ok(reason({ ...view, params: 'built=1' }, ['builtBar']));
assert.ok(reason({ ...view, params: 'liked=-1' }, ['builtBar', 'wantBar']));
assert.ok(reason({ ...view, updates: true }, ['sinceBuild']));

const sandbox = {
  st: emptyState(), baseLiked: new Set(['a', 'z']), ib: new Map([['z', { last: 100, n: 1 }]]), nb: new Map(),
  set(fn) { this.st = fn(this.st); }, notify(message, action) { this.undo = action?.run; },
};
const act = (folderMode = 'labels', flags = all) => actions(sandbox, { choices: { folderMode }, flags });
const f1 = act().addFolder('One');
const f2 = act().addFolder('Two');
sandbox.st.entries = { z: { want: 1, folders: [f1], note: 'Keep me', rating: 9 }, a: { want: 2 } };
act().organize(['z', 'a', 'a'], { kind: 'unbookmark' });
assert.equal(sandbox.st.entries.z.want, 1); // Automatically hidden, still restorable.
assert.equal(sandbox.st.entries.a, undefined);
sandbox.undo();
assert.equal(sandbox.st.entries.a.want, 2);
act().organize(['a', 'z'], { kind: 'bookmark' });
assert.ok(act().isWanted('z'));
assert.equal(sandbox.st.entries.a.want, 2);
sandbox.undo();
assert.ok(!act().isWanted('z'));
act().organize(['z', 'a', 'z'], { kind: 'new', name: 'Batch' });
assert.equal(sandbox.st.folders.length, 3);
assert.equal(sandbox.st.entries.z.folders.length, 2);
assert.equal(sandbox.st.entries.a.folders[0], sandbox.st.folders[2].id);
act().setNote('z', 'Edited later');
act().setView('small');
sandbox.undo();
assert.equal(sandbox.st.entries.z.note, 'Edited later');
assert.equal(sandbox.st.view, 'small');
assert.equal(sandbox.st.folders.length, 2);
assert.deepEqual(sandbox.st.entries.z.folders, [f1]);
act('single').organize(['z'], { kind: 'add', folder: f2 });
assert.deepEqual(sandbox.st.entries.z.folders, [f2]);
sandbox.undo();
assert.deepEqual(sandbox.st.entries.z.folders, [f1]);
act().setOrderOf(f1, ['z']);
act().setShelf('f:' + f1);
act().deleteFolder(f1);
act().toggleFolder('z', f2);
sandbox.undo();
assert.deepEqual(sandbox.st.entries.z.folders, [f1, f2]);
assert.deepEqual(sandbox.st.orders[f1], ['z']);
assert.equal(sandbox.st.shelf, 'f:' + f1);
assert.equal(sandbox.st.entries.z.rating, 9);
act().organize(['z'], { kind: 'remove', folder: f1 });
assert.deepEqual(sandbox.st.entries.z.folders, [f2]);
act().saveView(view, 'Try');
const saved = sandbox.st.views[0];
act().saveView(saved, 'Rename', saved.id);
assert.equal(sandbox.st.views.length, 1);
assert.equal(sandbox.st.views[0].name, 'Rename');
act().deleteView(saved.id);
assert.equal(sandbox.st.views.length, 0);
act('labels', new Set()).organize(['a'], { kind: 'add', folder: f2 });
assert.equal(sandbox.undo, undefined);
console.log('Passed: lab switches, recorded updates, hidden marks, saved views, draw, batch changes and field-level undo.');
