// Choice marks ("picks"): the reader taps an option on the page → it gets a check mark, and its
// price (read from the OCR text layer around the tap) is spent from the matching tracker row.
// Pure helpers only; state lives in tracker.ts, drawing in StaticPage.

import type { PageText, TextPara } from '../StaticViewer/bundle';

export interface Pick {
  id: string;
  page: number;
  b: [number, number, number, number]; // page fractions
  label: string;
  // Signed change to a tracker row: -5 = spends 5. null = no price found / not applied.
  delta: number | null;
  unit: string | null; // currency word from the page ("Magic Points"), matched to a row by name
  counterId: number | null; // row the delta was applied to (refund goes back there)
}

// Price phrasing seen across ~400 OCR'd pages of the catalog (2026-10-02 survey): "Cost: 5 Points",
// "-2 Magic Points", "+1 point" (drawbacks pay), "Gain: 30", "(Free)", "2 points - ...",
// "Costs: 25 Elemental Energy", "Mana Cost: 3", "3bp".
const UNIT = "([a-z$][a-z$']*(?:\\s[a-z][a-z']*){0,2})?";
const RULES: { re: RegExp; sign: -1 | 1 | 0 }[] = [
  { re: new RegExp(`\\bfree\\b`, 'i'), sign: 0 },
  { re: new RegExp(`\\b(?:cost|costs|price|requires?)\\s*[:=]?\\s*[-−+]?\\s*(\\d{1,6})\\s*${UNIT}`, 'i'), sign: -1 },
  { re: new RegExp(`\\b(?:gain|gains|grants?|refund|reward)s?\\s*[:=]?\\s*\\+?\\s*(\\d{1,6})\\s*${UNIT}`, 'i'), sign: 1 },
  { re: new RegExp(`(?:^|[\\s(\\[|])([-−+])\\s?(\\d{1,6})\\s*${UNIT}`, 'i'), sign: 0 }, // explicit sign wins
  { re: new RegExp(`(?:^|[\\s(\\[|])(\\d{1,6})\\s*(points?|pts?|[a-z]{0,2}p)\\b`, 'i'), sign: -1 },
];
// Words after a number that are not a currency ("Age: 18 years", "-2 days").
const NOT_UNIT = /^(years?|days?|hours?|minutes?|months?|weeks?|times?|people|meters?|m|km|kg|lbs?|%|x|th|st|nd|rd|you|your|the|a|an|this|that|and|or|to|of|in|on|for|with)$/i;

const PRE_NOT_UNIT = /^(the|a|an|total|base|its|this|that|their|your|his|her|extra|additional|and|or|no|at|for|with|of)$/i;

export interface Cost { delta: number; unit: string | null }

function cleanUnit(u: string | undefined): string | null {
  if (!u) return null;
  const words = u.trim().split(/\s+/);
  const out: string[] = [];
  for (const w of words) {
    if (NOT_UNIT.test(w)) break;
    out.push(w);
  }
  const s = out.join(' ').replace(/[^a-z$' ]/gi, '').trim();
  return s ? s : null;
}

export function detectCost(text: string): Cost | null {
  const t = text.replace(/\s+/g, ' ');
  let best: { at: number; cost: Cost } | null = null;
  for (const { re, sign } of RULES) {
    const m = re.exec(t);
    if (!m) continue;
    let cost: Cost;
    if (re === RULES[0].re) cost = { delta: 0, unit: null };
    else if (re === RULES[3].re) {
      const unit = cleanUnit(m[3]);
      // a bare signed number is too ambiguous ("-2 days"); needs a currency-ish word
      if (!unit) continue;
      cost = { delta: (m[1] === '+' ? 1 : -1) * parseInt(m[2], 10), unit };
    } else {
      let unit = cleanUnit(m[2]);
      // "Agency Cost: 1", "Mana Cost: 3": the currency stands before the word "cost"
      if (!unit && sign === -1) {
        const before = /([a-z][a-z']+)\s+$/i.exec(t.slice(0, m.index + (m[0].search(/\S/))));
        if (before && !PRE_NOT_UNIT.test(before[1])) unit = before[1];
      }
      cost = { delta: sign * parseInt(m[1], 10), unit };
    }
    // the earliest match in the text is the option's own price; later ones are usually examples
    if (!best || m.index < best.at) best = { at: m.index, cost };
  }
  return best?.cost ?? null;
}

const area = (b: number[]) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const xOverlap = (a: number[], b: number[]) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));

// The option under a tap: the paragraph containing the point (or the closest within reach), merged
// with short column neighbours within a line or two — a title and its price line are separate OCR
// paragraphs from the option text. Returns the box in page fractions, a label and the price.
export function choiceAt(text: PageText | null, w: number, h: number, fx: number, fy: number):
  { b: [number, number, number, number]; label: string; cost: Cost | null } {
  const x = fx * w;
  const y = fy * h;
  const fallback = () => {
    const bw = Math.min(0.3, 360 / w);
    const bh = Math.min(0.12, 160 / h);
    const cx = Math.min(1 - bw / 2, Math.max(bw / 2, fx));
    const cy = Math.min(1 - bh / 2, Math.max(bh / 2, fy));
    return { b: [cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2] as [number, number, number, number], label: '', cost: null };
  };
  if (!text?.paras.length) return fallback();

  const dist = (p: TextPara) => {
    const dx = Math.max(p.b[0] - x, 0, x - p.b[2]);
    const dy = Math.max(p.b[1] - y, 0, y - p.b[3]);
    return Math.hypot(dx, dy);
  };
  let hit: TextPara | null = null;
  let hd = Infinity;
  for (const p of text.paras) {
    const d = dist(p);
    if (d < hd || (d === hd && hit && area(p.b) < area(hit.b))) { hit = p; hd = d; }
  }
  // tapped on artwork far from any text → a plain box under the finger
  if (!hit || hd > Math.max(60, w * 0.04)) return fallback();

  const lineH = Math.max(8, ...hit.lb.map((l) => l[3] - l[1]));
  const group: TextPara[] = [hit];
  const box = [...hit.b];
  // Grow through same-column neighbours within a line or two, but only SHORT ones (a title, a
  // "Cost: 2" line): prose paragraphs next to each other are usually separate options ("Support: …",
  // "Kill: …" on one card) and must stay apart. The tapped paragraph itself may be anything.
  const short = (p: TextPara) => p.lb.length <= 2 && p.src.replace(/\s+/g, ' ').length <= 48;
  let grew = true;
  while (grew && group.length < 4) {
    grew = false;
    for (const p of text.paras) {
      if (group.includes(p) || !short(p)) continue;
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
  const pad = lineH * 0.5;
  const b: [number, number, number, number] = [
    Math.max(0, (box[0] - pad) / w), Math.max(0, (box[1] - pad) / h),
    Math.min(1, (box[2] + pad) / w), Math.min(1, (box[3] + pad) / h),
  ];
  // label: the tapped paragraph's first line ("Support: You spend…"), unless that is just a price
  // line ("Agency Cost: 1") — then the first non-price line of the group
  const isPrice = (l: string) => l.length < 32 && (detectCost(l) !== null || /^\(?\s*(cost|costs|price|gain|[-−+]?\d)/i.test(l));
  const firstLine = (p: TextPara) => p.src.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  const lines = group.flatMap((p) => p.src.split('\n')).map((l) => l.trim()).filter((l) => l.length > 1);
  const own = firstLine(hit);
  const label = (own && !isPrice(own) ? own : lines.find((l) => !isPrice(l)) ?? lines[0] ?? '').slice(0, 60);
  // price: the tapped paragraph first, then the rest of the group top to bottom
  const cost = detectCost(hit.src) ?? group.map((p) => detectCost(p.src)).find(Boolean) ?? null;
  return { b, label, cost };
}

// Row a price goes to: a row named like the price's currency ("Magic Points" ↔ "magic"). A generic
// or missing unit ("points", "3bp", "Cost: 5") goes to the first row. A specific currency with no
// row of its name ("Agency", "Level") goes nowhere: charging it to "Points" would be wrong — the
// toast offers to start tracking it instead.
const GENERIC_UNIT = /^(points?|pts?|[a-z]{0,2}p)$/i;
export function rowFor<T extends { id: number; name: string }>(rows: T[], unit: string | null): T | undefined {
  if (!rows.length) return undefined;
  if (!unit || GENERIC_UNIT.test(unit.trim())) return rows[0];
  const u = unit.toLowerCase().replace(/\b(points?|pts?)\b/g, '').trim();
  if (!u) return rows[0];
  return rows.find((r) => {
    const n = r.name.toLowerCase();
    return n.includes(u) || u.includes(n.replace(/\b(points?|pts?)\b/g, '').trim() || '\u0000');
  });
}

export function buildText(title: string, picks: Pick[], rows: { name: string; value: number }[]): string {
  const byPage = [...picks].sort((a, b) => a.page - b.page || a.b[1] - b.b[1]);
  const lines = byPage.map((p) => `- ${p.label || `(page ${p.page + 1})`}${p.delta ? ` [${p.delta > 0 ? '+' : ''}${p.delta}${p.unit ? ` ${p.unit}` : ''}]` : ''}`);
  const left = rows.map((r) => `${r.name}: ${r.value}`).join(', ');
  return `${title} – my build\n${lines.join('\n')}${left ? `\n(${left})` : ''}`;
}
