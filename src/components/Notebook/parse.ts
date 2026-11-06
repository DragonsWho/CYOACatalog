// Composer line → intent. Strict on purpose (a silent wrong spend is worse than any inconvenience):
// a line is a command only when ALL of it parses; anything else is a note. "+10" with two or more
// currencies is "ambiguous" — the UI asks which one instead of guessing.

import { evalExpr, parseDice, roll } from '../StaticViewer3/tracker';
import { Currency, normName, round2 } from './store';

export type Intent =
  | { k: 'note'; text: string }
  | { k: 'roll'; f: string }
  | { k: 'adj'; cur: Currency; delta: number; to: number }
  | { k: 'set'; cur: Currency; to: number; delta: number }
  | { k: 'ambiguous'; delta: number | null; to: number | null }
  | { k: 'empty' };

const MINUS = /[−–—]/g;

function curByName(list: Currency[], name: string): Currency | undefined {
  const n = normName(name);
  if (!n) return undefined;
  return list.find((c) => normName(c.name) === n) ?? list.find((c) => normName(c.name).startsWith(n) && n.length >= 2);
}

export function parseLine(raw: string, list: Currency[]): Intent {
  const s = raw.replace(MINUS, '-').trim();
  if (!s) return { k: 'empty' };
  if (parseDice(s) && /d/i.test(s)) return { k: 'roll', f: s };
  // "-35 agency" / "+10" / "=12 mana" / "*2 gold"
  let m = /^([+\-=*/])\s*([\d.,()+\-*/ ]+?)\s*([A-Za-z$][\w $'-]{0,39})?$/.exec(s);
  // "agency -35" / "mana = 12"
  if (!m) {
    const r = /^([A-Za-z$][\w $'-]{0,39}?)\s*([+\-=*/])\s*([\d.,()+\-*/ ]+)$/.exec(s);
    if (r) m = [r[0], r[2], r[3], r[1]] as unknown as RegExpExecArray;
  }
  if (!m) return { k: 'note', text: raw.trim() };
  const [, op, expr, name] = m;
  const v = evalExpr(expr);
  if (v === null) return { k: 'note', text: raw.trim() };
  let cur: Currency | undefined;
  if (name) {
    cur = curByName(list, name);
    if (!cur) return { k: 'note', text: raw.trim() }; // unknown word → it was a note after all
  } else if (list.length === 1) cur = list[0];
  if (!cur) {
    if (!list.length) return { k: 'note', text: raw.trim() };
    return op === '=' ? { k: 'ambiguous', delta: null, to: v } : op === '+' || op === '-' ? { k: 'ambiguous', delta: op === '-' ? -v : v, to: null } : { k: 'note', text: raw.trim() };
  }
  let to: number;
  if (op === '=') to = v;
  else if (op === '+') to = cur.value + v;
  else if (op === '-') to = cur.value - v;
  else if (op === '*') to = cur.value * v;
  else to = v === 0 ? cur.value : cur.value / v;
  to = round2(to);
  if (!Number.isFinite(to)) return { k: 'note', text: raw.trim() };
  return op === '=' ? { k: 'set', cur, to, delta: round2(to - cur.value) } : { k: 'adj', cur, delta: round2(to - cur.value), to };
}

export { roll };
