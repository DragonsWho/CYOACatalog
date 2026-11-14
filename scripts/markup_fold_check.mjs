// Checks that the Go fold (static_markup_fold.go) and the client's applyOps agree on the shared
// fixture: applyOps(auto, ops) must equal applyOps(auto, folded). Run: node scripts/markup_fold_check.mjs
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { deepStrictEqual } from 'node:assert';

const out = await build({ entryPoints: ['src/components/Markup/model.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { applyOps } = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
const fx = JSON.parse(readFileSync('testdata/markup_fold.json', 'utf8'));
const pad = (ops) => ops.map((o, i) => ({ why: '', share: false, ...o, id: o.id ?? `p${i}`, at: o.at ?? 0 }));
const strip = ({ cards, groups }) => ({ cards: cards.map(({ edited, ...c }) => c), groups: groups.map(({ edited, ...g }) => g) });
const full = strip(applyOps(fx.auto.cards, fx.auto.groups, pad(fx.ops)));
const folded = strip(applyOps(fx.auto.cards, fx.auto.groups, pad(fx.folded)));
deepStrictEqual(folded, full);
// and the two-step fold the client really does: (auto + patch) as the base, then my own ops
const base = applyOps(fx.auto.cards, fx.auto.groups, pad(fx.folded));
const mine = pad([{ card: '0:c', page: 0, op: 'del' }]);
deepStrictEqual(strip(applyOps(base.cards, base.groups, mine)), strip(applyOps(fx.auto.cards, fx.auto.groups, pad([...fx.ops, ...mine]))));
console.log(`ok: ${fx.ops.length} ops → ${fx.folded.length} in the patch, same cards and groups`);
