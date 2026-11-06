// Choice marks ("picks"): what is under a tap and what it costs. Pure helpers; state is in
// tracker.ts, drawing in StaticPage.
//
// Where a tap lands, in order:
// 1. a priced option paragraph inside a card ("Support: … +1 Level" on a card with several actions)
//    → that option alone;
// 2. a card from the bundle's card layout (cards.py: panels split by background gaps)
//    → the whole card, priced by its short lines ("Agency Cost: 1", "+2 Infusion", "+24 Agency");
// 3. no card there (art backgrounds, failed detection) → the paragraph under the finger plus its
//    short neighbours (title, price line).

import type { PageText, TextPara } from '../StaticViewer/bundle';

export type Box4 = [number, number, number, number];

// A price as read from the page. delta < 0 spends. unit null / "points" = the main row.
export interface Cost { delta: number; unit: string | null }

export interface Hit {
  b: Box4; // page fractions
  label: string;
  costs: Cost[];
  kind: 'option' | 'card' | 'text' | 'spot';
}

// Phrasing seen across the catalog: "Cost: 5 Points", "Agency Cost: 1", "-2 Magic Points",
// "+1 point" (drawbacks pay), "Gain: 30", "(Free)", "2 points - …", "Costs: 25 Elemental Energy",
// "Mana Cost: 3", "3bp", "+4 Infusion, +22 Agency" (several currencies at once).
const UNIT = "([a-z$][a-z$']*(?:\\s[a-z][a-z']*){0,2})?";
type Rule = { re: RegExp; kind: 'cost' | 'gain' | 'signed' | 'bare' | 'free' };
const RULES: Rule[] = [
  { re: /\bfree\b/gi, kind: 'free' },
  { re: new RegExp(`\\b(?:cost|costs|price|requires?)\\s*[:=]?\\s*[-−+]?\\s*(\\d{1,6})\\s*${UNIT}`, 'gi'), kind: 'cost' },
  { re: new RegExp(`\\b(?:gain|gains|grants?|refund|reward)s?\\s*[:=]?\\s*\\+?\\s*(\\d{1,6})\\s*${UNIT}`, 'gi'), kind: 'gain' },
  { re: new RegExp(`(?:^|[\\s(\\[|,;:])([-−+])\\s?(\\d{1,6})\\s*${UNIT}`, 'gi'), kind: 'signed' },
  { re: new RegExp(`(?:^|[\\s(\\[|])(\\d{1,6})\\s*(points?|pts?|[a-z]{0,2}p)\\b`, 'gi'), kind: 'bare' },
];
// Words after a number that are not a currency ("Age: 18 years", "-2 days").
const NOT_UNIT = /^(years?|days?|hours?|minutes?|months?|weeks?|times?|people|meters?|m|km|kg|lbs?|%|x|th|st|nd|rd|you|your|the|a|an|this|that|and|or|to|of|in|on|for|with|per|each|more|less|cost|costs|price)$/i;
const PRE_NOT_UNIT = /^(the|a|an|total|base|its|this|that|their|your|his|her|extra|additional|and|or|no|at|for|with|of)$/i;

function cleanUnit(u: string | undefined): string | null {
  if (!u) return null;
  const out: string[] = [];
  for (const w of u.trim().split(/\s+/)) {
    if (NOT_UNIT.test(w)) break;
    out.push(w);
  }
  const s = out.join(' ').replace(/[^a-z$' ]/gi, '').trim();
  return s || null;
}

// Every price in the text, left to right. Rules run strongest first; a later rule never reads
// a span an earlier one already took ("Cost: 5 Points" is one price, not also "5 Points").
export function detectCosts(text: string): Cost[] {
  const t = text.replace(/\s+/g, ' ');
  const taken: [number, number][] = [];
  const found: { at: number; c: Cost }[] = [];
  const free = (a: number, b: number) => !taken.some(([x, y]) => a < y && b > x);
  for (const { re, kind } of RULES) {
    re.lastIndex = 0;
    for (let m = re.exec(t); m; m = re.exec(t)) {
      const a = m.index;
      const b = a + m[0].length;
      if (!free(a, b)) continue;
      let c: Cost | null = null;
      if (kind === 'free') c = { delta: 0, unit: null };
      else if (kind === 'signed') {
        const unit = cleanUnit(m[3]);
        // a bare signed number is too ambiguous ("-2 days"); needs a currency-ish word
        if (unit) c = { delta: (m[1] === '+' ? 1 : -1) * parseInt(m[2], 10), unit };
      } else {
        let unit = cleanUnit(m[2]);
        if (!unit && kind === 'cost') {
          // "Agency Cost: 1": the currency stands before the word "cost"
          const before = /([a-z][a-z']+)\s+$/i.exec(t.slice(0, a + m[0].search(/\S/)));
          if (before && !PRE_NOT_UNIT.test(before[1])) unit = before[1];
        }
        c = { delta: (kind === 'gain' ? 1 : -1) * parseInt(m[1], 10), unit };
      }
      if (!c) continue;
      taken.push([a, b]);
      found.push({ at: a, c });
    }
  }
  // "free" next to real prices is a remark ("free for Mages"), not the price
  const real = found.filter((f) => f.c.delta !== 0);
  return (real.length ? real : found).sort((x, y) => x.at - y.at).map((f) => f.c);
}

const area = (b: number[]) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const xOverlap = (a: number[], b: number[]) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
const inside = (b: number[], x: number, y: number, pad = 0) => x >= b[0] - pad && x <= b[2] + pad && y >= b[1] - pad && y <= b[3] + pad;
const mid = (b: number[]) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];

// Paragraphs inside a box. One cut by the box (two glued cards split by hand) keeps only its
// lines whose centre is inside: text.lines carry their own words, para.src is the whole run.
function parasIn(text: PageText | null, box: number[]): TextPara[] {
  const out: TextPara[] = [];
  for (const p of text?.paras ?? []) {
    const ins = p.lb.filter((l) => { const [cx, cy] = mid(l); return inside(box, cx, cy); }).length;
    if (!ins) continue;
    if (ins === p.lb.length) { out.push(p); continue; }
    const ls = (text?.lines ?? []).filter((l) => {
      const [cx, cy] = mid(l.b);
      return inside(box, cx, cy) && inside(p.b, cx, cy);
    });
    if (!ls.length) continue;
    const b = ls.reduce<number[]>((u, l) => [Math.min(u[0], l.b[0]), Math.min(u[1], l.b[1]), Math.max(u[2], l.b[2]), Math.max(u[3], l.b[3])], [...ls[0].b]);
    out.push({ ...p, src: ls.map((l) => l.t).join(' '), b: b as TextPara['b'], lb: ls.map((l) => l.b) });
  }
  return out.sort((a, c) => a.b[1] - c.b[1]);
}
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
// a short line is a title / price line; prose is longer
const isShort = (p: TextPara) => p.lb.length <= 2 && oneLine(p.src).length <= 48;
// "Support: You spend…", "Kill: …" — an action / sub-option with a name
const NAMED = /^([A-Z][\w'’ -]{0,24})\s*[:–-]\s+\S/;

function isPriceLine(s: string) {
  const l = oneLine(s);
  return l.length < 40 && (detectCosts(l).length > 0 || /^\(?\s*(cost|costs|price|gain|[-−+]?\d)/i.test(l));
}

function toFrac(b: number[], w: number, h: number, pad = 0): Box4 {
  return [Math.max(0, (b[0] - pad) / w), Math.max(0, (b[1] - pad) / h), Math.min(1, (b[2] + pad) / w), Math.min(1, (b[3] + pad) / h)];
}

// ornaments around a card's name ("♦ Shapeshifting ♦", "~ Inferno ~") are the layout, not the name
const ORN_EDGES = /^[^\p{L}\p{N}"'(]+|[^\p{L}\p{N}"')!?.]+$/gu;
const unOrn = (s: string) => s.replace(ORN_EDGES, '').trim();

function titleOf(paras: TextPara[]): string {
  const lines = paras.flatMap((p) => p.src.split('\n')).map(oneLine).filter((l) => l.length > 1);
  return unOrn(lines.find((l) => !isPriceLine(l)) ?? lines[0] ?? '').slice(0, 60);
}

// OCR often glues a card's name line onto its description ("♦ Shapeshifting ♦ Once you settle on…"): the name line is
// split off when it looks like one – short, no sentence in it, and set apart by the type: narrower than the next line
// (centred titles), taller, or framed by ornaments. Labels and prices only; the text layer and its ids stay as they are.
const TAIL_WORD = /\s(a|an|the|of|and|or|to|in|on|with|from|for|by|at|as|is|are|was|be|that|your|you|my|his|her|their|its|our|no|not|than|into)$/i;
const ORN = /^[^\p{L}\p{N}\s]+\s*\S.*\S\s*[^\p{L}\p{N}\s]+$/u;
export function splitHead(text: PageText | null, p: TextPara): TextPara[] {
  if (!text || p.lb.length < 2) return [p];
  // the text layer's lines whose centre lies in this line box
  const lineText = (b: number[]) => (text.lines ?? []).filter((l) => { const [lx, ly] = mid(l.b); return inside(b, lx, ly, 2); }).map((l) => l.t).join(' ');
  const first = oneLine(lineText(p.lb[0]));
  if (!first) return [p];
  const name = unOrn(first);
  const words = name.split(/\s+/).filter(Boolean);
  const letters = (name.match(/\p{L}/gu) ?? []).length;
  if (words.length > 6 || name.length > 48 || letters < 2 || /[.;,]\s|[.;,:]$/.test(first)) return [p];
  // a sentence that merely wraps (narrow centred columns): the line starts small, ends on a little word, or the next
  // line goes on in lower case – "The halls of the Imperial Capitol / are almost as a second home…"
  if (/^\p{Ll}/u.test(name) || TAIL_WORD.test(name)) return [p];
  const next = oneLine(lineText(p.lb[1]));
  if (/^[^\p{L}]*\p{Ll}/u.test(next)) return [p];
  const w = (b: number[]) => b[2] - b[0];
  const h = (b: number[]) => b[3] - b[1];
  const restH = p.lb.slice(1).map(h).sort((a, b) => a - b);
  const medH = restH[Math.floor(restH.length / 2)] || h(p.lb[0]);
  const apart = w(p.lb[0]) <= 0.8 * w(p.lb[1]) || h(p.lb[0]) >= 1.1 * medH || ORN.test(first);
  if (!apart) return [p];
  // the rest keeps the paragraph (its src minus the name line, as the lines read)
  const restSrc = p.src.startsWith(first) ? p.src.slice(first.length).trim() : p.lb.slice(1).map(lineText).join(' ');
  const rb = p.lb.slice(1).reduce<number[]>((u, l) => [Math.min(u[0], l[0]), Math.min(u[1], l[1]), Math.max(u[2], l[2]), Math.max(u[3], l[3])], [...p.lb[1]]);
  return [
    { ...p, src: first, b: [...p.lb[0]] as TextPara['b'], lb: [p.lb[0]], lc: p.lc.slice(0, 1) },
    { ...p, src: restSrc, b: rb as TextPara['b'], lb: p.lb.slice(1), lc: p.lc.slice(1) },
  ];
}

function costsOf(paras: TextPara[]): Cost[] {
  return paras.flatMap((p) => detectCosts(p.src));
}

const headsCache = new WeakMap<PageText, PageText>();
function withHeads(t: PageText): PageText {
  let v = headsCache.get(t);
  if (!v) { v = { ...t, paras: t.paras.flatMap((p) => splitHead(t, p)) }; headsCache.set(t, v); }
  return v;
}

export function choose(text0: PageText | null, cards: number[][] | null, w: number, h: number, fx: number, fy: number): Hit {
  const x = fx * w;
  const y = fy * h;
  // a name line glued to its description is its own paragraph here (splitHead)
  const text = text0 ? withHeads(text0) : null;
  const paras = text?.paras ?? [];
  const card = (cards ?? [])
    .filter((c) => inside(c, x, y, 2))
    .sort((a, b) => area(a) - area(b))[0];

  if (card) {
    const inCard = parasIn(text, card);
    // priced prose paragraphs are the card's own options (actions, tiers)
    const options = inCard.filter((p) => !isShort(p) && detectCosts(p.src).length > 0);
    const lineH = Math.max(8, ...inCard.flatMap((p) => p.lb.map((l) => l[3] - l[1])));
    const opt = options.find((p) => inside(p.b, x, y, lineH * 0.4));
    if (opt && (options.length > 1 || NAMED.test(oneLine(opt.src)))) {
      const named = NAMED.exec(oneLine(opt.src));
      const head = titleOf(inCard.filter((p) => !options.includes(p)));
      const own = named ? named[1].trim() : oneLine(opt.src).slice(0, 40);
      return { b: toFrac(opt.b, w, h, lineH * 0.4), label: head ? `${head} – ${own}`.slice(0, 60) : own, costs: detectCosts(opt.src), kind: 'option' };
    }
    const own = inCard.filter((p) => !options.includes(p));
    return { b: toFrac(card, w, h), label: titleOf(own), costs: costsOf(own.filter(isShort)), kind: 'card' };
  }
  return paragraphAt(paras, w, h, x, y);
}

// No card here: the paragraph under the finger (or the closest within reach) with its short
// column neighbours — a title and a price line are separate OCR paragraphs from the option text.
function paragraphAt(paras: TextPara[], w: number, h: number, x: number, y: number): Hit {
  const spot = (): Hit => {
    const bw = Math.min(0.3, 360 / w);
    const bh = Math.min(0.12, 160 / h);
    const cx = Math.min(1 - bw / 2, Math.max(bw / 2, x / w));
    const cy = Math.min(1 - bh / 2, Math.max(bh / 2, y / h));
    return { b: [cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2], label: '', costs: [], kind: 'spot' };
  };
  if (!paras.length) return spot();
  const dist = (p: TextPara) => Math.hypot(Math.max(p.b[0] - x, 0, x - p.b[2]), Math.max(p.b[1] - y, 0, y - p.b[3]));
  let hit: TextPara | null = null;
  let hd = Infinity;
  for (const p of paras) {
    const d = dist(p);
    if (d < hd || (d === hd && hit && area(p.b) < area(hit.b))) { hit = p; hd = d; }
  }
  if (!hit || hd > Math.max(60, w * 0.04)) return spot();
  const lineH = Math.max(8, ...hit.lb.map((l) => l[3] - l[1]));
  const group: TextPara[] = [hit];
  const box = [...hit.b];
  let grew = true;
  while (grew && group.length < 4) {
    grew = false;
    for (const p of paras) {
      if (group.includes(p) || !isShort(p)) continue;
      const ov = xOverlap(p.b, box) / Math.min(p.b[2] - p.b[0], box[2] - box[0]);
      const gap = p.b[1] >= box[3] ? p.b[1] - box[3] : box[1] >= p.b[3] ? box[1] - p.b[3] : 0;
      if (ov > 0.5 && gap < lineH * 1.6) {
        group.push(p);
        box[0] = Math.min(box[0], p.b[0]); box[1] = Math.min(box[1], p.b[1]);
        box[2] = Math.max(box[2], p.b[2]); box[3] = Math.max(box[3], p.b[3]);
        grew = true;
      }
    }
  }
  group.sort((a, b) => a.b[1] - b.b[1]);
  const own = oneLine(hit.src.split('\n')[0] ?? '');
  const label = (own && !isPriceLine(own) ? own : titleOf(group)).slice(0, 60);
  const hc = detectCosts(hit.src);
  return { b: toFrac(box, w, h, lineH * 0.5), label, costs: hc.length ? hc : costsOf(group), kind: 'text' };
}

// Price in a box drawn by hand (desktop drag): all prices of the text inside.
export function costsIn(text: PageText | null, w: number, h: number, b: Box4): { label: string; costs: Cost[] } {
  const ps = parasIn(text, [b[0] * w, b[1] * h, b[2] * w, b[3] * h]);
  return { label: titleOf(ps), costs: costsOf(ps.filter(isShort)).length ? costsOf(ps.filter(isShort)) : costsOf(ps) };
}

// ---- currencies ↔ tracker rows ----

const GENERIC_UNIT = /^(points?|pts?|[a-z]{0,2}p)$/i;
// "Magic Points" → "magic", "Class Levels" → "class level": comparable row names
const singular = (w: string) => (/[a-z]{3,}s$/.test(w) && !/ss$/.test(w) ? w.slice(0, -1) : w);
const norm = (s: string) => s.toLowerCase().replace(/\b(points?|pts?)\b/g, '').replace(/[^a-z$]+/g, ' ').trim().split(' ').map(singular).join(' ');

export function isGeneric(unit: string | null) {
  return !unit || GENERIC_UNIT.test(unit.trim()) || !norm(unit);
}

// Row a price goes to: generic or no unit → the first row; a named currency → the row of that name
// ("Levels" ↔ "Level", "Magic Points" ↔ "Magic"); undefined = no such row yet.
export function rowFor<T extends { id: number; name: string }>(rows: T[], unit: string | null): T | undefined {
  if (!rows.length) return undefined;
  if (isGeneric(unit)) return rows[0];
  const u = norm(unit as string);
  // exact name only: "Class Level" is not "Level"
  return rows.find((r) => norm(r.name) === u);
}

export function unitName(unit: string): string {
  // "Levels" from "+2 Levels" and "Level" from "+1 Level" must be one row
  const words = unit.trim().split(/\s+/);
  const last = words.pop() as string;
  words.push(/[a-z]{3,}s$/i.test(last) && !/ss$/i.test(last) ? last.slice(0, -1) : last);
  return words.join(' ').replace(/^./, (c) => c.toUpperCase()).slice(0, 40);
}
