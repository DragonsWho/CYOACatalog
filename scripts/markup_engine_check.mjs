// Checks the engine rules of 2026-12-15 in viewCard (Markup/model.ts): "or pay", price per take, "each N",
// grants, unless, max_groups, limit_as, tags. Run: node scripts/markup_engine_check.mjs
import { build } from 'esbuild';
import { deepStrictEqual, strictEqual } from 'node:assert';

const out = await build({ entryPoints: ['src/components/Markup/model.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { mkCtx, viewCard, ruleLine, unitMatchKey, unitFit, gameUnitList } = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

const card = (id, c, rules = [], gs = [], takes = 1) => ({ id, page: 0, b: [0, 0, 10, 10], n: id, c, takes, rules, hints: [], gs, from: 'auto', edited: [], gone: false });
const group = (id, cards, more = {}) => ({ id, page: 0, n: id, b: null, max: 0, min: 0, free: 0, pool: null, by: 'takes', t: '', cards, col: '', from: 'auto', edited: false, gone: false, ...more });

const cards = [
  card('alt', [[-5, 'CP']], [{ id: 'r1', k: 'alt', t: '', c: [[-10, 'GP']] }]),
  card('steps', [[-5, 'CP']], [{ id: 'r2', k: 'steps', t: '', ns: [5, 30, 60], unit: 'CP' }], [], 0),
  card('bonus', [], [{ id: 'r3', k: 'grants', t: '', n: 1, unit: 'CP', g: 'g1', per: 2 }]),
  card('cheap', [[-5, 'CP']], [{ id: 'r4', k: 'cost_mod', t: '', n: -1, unit: 'CP', g: 'g1', per: 1 }]),
  card('picky', [[-1, 'CP']], [{ id: 'r5', k: 'excludes', t: '', cards: ['alt'], unless: ['key'] }]),
  card('key', [[-1, 'CP']]),
  card('x1', [[-1, 'CP']], [], ['g1', 'tag']), card('x2', [[-1, 'CP']], [], ['g1']), card('x3', [[-1, 'CP']], [], ['g1', 'tag']),
  card('y1', [[-1, 'CP']], [], ['g2']), card('y2', [[-1, 'CP']], [], ['g2']),
  card('a1', [[-2, 'CP']], [], ['ga']), card('b1', [[-2, 'CP']], [], ['gb']),
  card('needtag', [], [{ id: 'r6', k: 'requires', t: '', g: 'tag', n: 2 }]),
];
const mg = { id: 'm', k: 'max_groups', t: '', gs: ['ga', 'gb'], n: 1 };
const groups = [
  group('g1', ['x1', 'x2', 'x3'], { rules: [{ id: 'e', k: 'grants', t: '', n: 1, unit: 'CP', per: 2 }] }),
  group('g2', ['y1', 'y2'], { rules: [{ id: 'l', k: 'limit_as', t: '', g: 'g1' }] }),
  group('ga', ['a1'], { rules: [mg] }), group('gb', ['b1'], { rules: [mg] }),
  group('tag', ['x1', 'x3'], { tag: true }),
];
const ctx = (taken) => mkCtx(cards, groups, new Map(Object.entries(taken)), new Map());
const get = (id) => cards.find((c) => c.id === id);
const view = (id, taken, before, pay) => viewCard(get(id), ctx(taken), before && ctx(before), pay);

// or pay
deepStrictEqual(view('alt', {}).pays.length, 2);
deepStrictEqual(view('alt', {}, undefined, 1).price, [[-10, 'GP']]);
deepStrictEqual(view('alt', {}).price, [[-5, 'CP']]);
// price per take: take 1, 2, 3, 4
for (const [n, want] of [[0, -5], [1, -30], [2, -60], [3, -60]]) deepStrictEqual(view('steps', { steps: n }, { steps: n }).price, [[want, 'CP']]);
// grants +1 CP per two taken in g1 (the card is not in g1)
deepStrictEqual(view('bonus', { x1: 1 }).price, []);
deepStrictEqual(view('bonus', { x1: 1, x2: 1 }).price, [[1, 'CP']]);
deepStrictEqual(view('bonus', { x1: 1, x2: 1, x3: 1 }).price, [[1, 'CP']]);
// −1 per card taken in g1, never below free
deepStrictEqual(view('cheap', { x1: 1, x2: 1 }).price, [[-3, 'CP']]);
deepStrictEqual(view('cheap', { x1: 9, x2: 9 }).price, []);
// a group's grants: every 2nd pick of g1 gives 1 (the 2nd pick's price −1 +1 = 0)
deepStrictEqual(view('x2', { x1: 1, x2: 1 }, { x1: 1 }).price, []);
deepStrictEqual(view('x1', { x1: 1 }, {}).price, [[-1, 'CP']]);
// excludes … unless
strictEqual(view('picky', { alt: 1 }).state, 'clash');
strictEqual(view('picky', { alt: 1, key: 1 }).state, 'ok');
strictEqual(view('alt', { picky: 1 }).state, 'clash'); // the other side too
strictEqual(view('alt', { picky: 1, key: 1 }).state, 'ok');
// limit_as: g2 takes as many as g1 has
strictEqual(view('y1', {}).state, 'unmet');
strictEqual(view('y1', { x1: 1 }).state, 'ok');
strictEqual(view('y2', { x1: 1, y1: 1 }).state, 'unmet');
// max_groups: picks from one of ga, gb
strictEqual(view('b1', {}).state, 'ok');
strictEqual(view('b1', { a1: 1 }).state, 'unmet');
strictEqual(view('b1', { a1: 1, b1: 1 }).state, 'clash');
// a tag: no limit view, rules count it
strictEqual(view('x1', {}).grps.some((g) => g.g.id === 'tag'), false);
strictEqual(view('needtag', { x1: 1 }).state, 'unmet');
strictEqual(view('needtag', { x1: 1, x3: 1 }).state, 'ok');
// words
const nm = (id) => id;
strictEqual(ruleLine(get('picky').rules[0], nm, nm), 'Not with alt – unless key');
strictEqual(ruleLine(get('steps').rules[0], nm, nm), 'Price per take: −5 CP, −30 CP, −60 CP, then the last again');
strictEqual(ruleLine(mg, nm, nm), 'Picks from at most 1 of “ga”, “gb”');
// units: only case and a plural "s" merge (the same cases as mkUnitKey in static_markup_test.go)
for (const [a, b, same] of [['Points', 'point', true], ['spell points', 'Spell  Point', true], ['points X', 'points Z', false], ['Point X', 'Points X', false], ['CP', 'cp', true], ['bus', 'bu', false]]) strictEqual(unitMatchKey(a) === unitMatchKey(b), same, `${a} / ${b}`);
const units = gameUnitList([card('u1', [[-1, 'Points']]), card('u2', [[-1, 'Points']]), card('u3', [[-1, 'points']]), card('u4', [[2, 'Gems']]), card('u5', [[-1, 'points X']])], [{ unit: 'Mana' }]);
deepStrictEqual(units, ['Points', 'Gems', 'points X', 'Mana']); // ties: in the order met
deepStrictEqual(unitFit('POINT', units), { same: 'Points' });
deepStrictEqual(unitFit('Pionts', units), { fresh: 'Pionts', near: ['Points'] });
deepStrictEqual(unitFit('points Z', units), { fresh: 'points Z', near: ['points X'] }); // offered, not merged
deepStrictEqual(unitFit('Favor', units), { fresh: 'Favor', near: [] });
console.log('ok: or pay, price per take, each N, grants, unless, limit_as, max_groups, tags, units');
