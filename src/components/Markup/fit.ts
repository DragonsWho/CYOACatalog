// Every edit is fitted to the server's limits before it is saved (mirror of markupLim in static_markup_validate.go).
// A sheet may let a player type more than the server takes, and the auto layer's values go back as they are; an edit
// the server refuses is lost for everyone else, and a whole action goes with it. So the boundary cuts and clamps here,
// once, for every sheet. Absurd values only: the limits sit above everything real games have.

import type { MkOp, MkRule, NewOp, Price } from './model';

export const LIM = {
  batchOps: 500, name: 300, ruleText: 1000, why: 200, words: 1000, prices: 16, unit: 80, takes: 99,
  groupNum: 999, ruleCards: 100, shapePts: 64, ups: 9, delta: 1e13,
} as const;

const cut = (s: string | null | undefined, n: number) => { const a = [...(s ?? '')]; return a.length > n ? a.slice(0, n).join('') : (s ?? ''); };
const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 0);
const whole = (v: number, hi: number) => Math.round(clamp(v, 0, hi));
const amount = (v: number) => clamp(v, -LIM.delta, LIM.delta);
const unit = (u: string | null | undefined) => (u == null ? null : cut(u, LIM.unit));

const fitPrice = (c: Price[]): Price[] => c.slice(0, LIM.prices).map(([d, u]): Price => [amount(d), unit(u)]);

function fitRule(r: MkRule): MkRule {
  const out: MkRule = { ...r, t: cut(r.t, LIM.ruleText) };
  if (out.cards) out.cards = out.cards.slice(0, LIM.ruleCards);
  if (out.need != null) out.need = whole(out.need, 99);
  if (out.n != null) out.n = amount(out.n);
  if (out.unit != null) out.unit = unit(out.unit);
  return out;
}

export function fitOp<T extends NewOp | MkOp>(o: T): T {
  const x = { ...o, why: cut(o.why, LIM.why).trim() || 'Fix' } as NewOp;
  switch (x.op) {
    case 'name': x.n = cut(x.n, LIM.name); break;
    case 'add': x.n = cut(x.n, LIM.name); x.c = fitPrice(x.c); break;
    case 'cost': x.c = fitPrice(x.c); break;
    case 'takes': x.takes = whole(x.takes, LIM.takes); break;
    case 'ups': x.ups = x.ups.slice(0, LIM.ups).map((u) => ({ n: cut(u.n, LIM.name).trim(), c: fitPrice(u.c) })); break;
    case 'rule': case 'grule': x.rule = fitRule(x.rule); break;
    case 'shape': x.sh = x.sh.length > LIM.shapePts ? x.sh.slice(0, LIM.shapePts) : x.sh; break;
    case 'ask': case 'mech': x.text = cut(x.text, LIM.words); break;
    case 'sec': {
      x.n = cut(x.n, LIM.name); x.t = cut(x.t, LIM.ruleText);
      x.max = whole(x.max, LIM.groupNum); x.min = whole(x.min, LIM.groupNum); x.free = whole(x.free, LIM.groupNum);
      if (x.max > 0 && x.min > x.max) x.min = x.max;
      if (x.pool) x.pool = { n: amount(x.pool.n), unit: unit(x.pool.unit) };
      break;
    }
    default: break;
  }
  return x as T;
}
