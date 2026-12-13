// Notebook v2 line format: one line of the build = "label  prices  comment".
// Spec: wiki/components/notebook-build-format.md. Typed, suggested (OCR) and, later, tapped entries
// all become the same pick; this file only turns text ↔ intent, it never touches storage.
//
//   Telepathy -40p -1m  for the lore      pick, two currencies, comment
//   Telepathy 40p                         no sign = spend → "-40p"
//   Lazy +5                               one currency → unit optional
//   Human / Human 0                       free pick → "Human free"
//   Agility x3 10p                        3 takes, price per take → "Agility ×3 -30p (-10p×3)"
//   +20p / =12p                           adjustment without a card
//   ! text                                note (only "!" as the FIRST char means anything)
//   ## Perks / ## Drawbacks min 3         section (+ how many to pick)
//   d20 / 2d6+1                           dice
//
// Input forgives, output is canonical: render(parse(x)) is what the player sees after Enter, and
// parse(render(x)) == x so a copied build pastes back.

export interface Cur { id: string; name: string; short: string[]; start: number; color: string; step?: number } // step: − / + on the bar
export interface Cost { cur: string; delta: number }

export type Issue =
  | { k: 'ambiguous'; unit: string; tok: number; choices: string[] } // "p" fits Points and Power
  | { k: 'unknown'; unit: string; tok: number; signed: boolean };     // "+5 mana", no Mana yet

export type Intent =
  | { k: 'empty' }
  | { k: 'pick'; label: string; costs: Cost[]; times: number; memo: string }
  | { k: 'adj'; cur: string; delta: number; set?: number }
  | { k: 'roll'; f: string; total?: number }
  | { k: 'note'; text: string }
  | { k: 'sec'; name: string; min?: number; max?: number };

export interface Parsed { intent: Intent; issues: Issue[] }
export interface ParseOpts {
  notUnit?: Set<string>;  // units the player said are just words
  long?: boolean;         // lab longText: nothing typed is dropped – a long free pick keeps its tail as the comment, comments up to 2000
}

export const MINUS = /[−–—]/g;
const NUM = '(\\d+(?:[.,]\\d+)?)';
const PRICE_GLUED = new RegExp(`^([+\\-=]?)${NUM}([A-Za-z$€£¥][\\w$']*)?$`);
const TIMES = /^[x×*](\d{1,3})$/i;
const DICE = /^(\d{0,2})d(\d{1,4})\s*([+-]\s*\d{1,4})?$/i;
const FREE = /^(free|0)$/i;

const num = (s: string) => Number(s.replace(',', '.'));
export const round2 = (v: number) => Math.round(v * 100) / 100;
export function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}
export const sgn = (n: number) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `-${fmt(-n)}` : '0');

// Unit → currency. Exact letters first (short list, then the name), then a name prefix. One hit = sure.
export function resolveUnit(curs: Cur[], unit: string): string[] {
  const u = unit.toLowerCase();
  const exact = curs.filter((c) => c.short.includes(u) || c.name.toLowerCase() === u || singular(c.name.toLowerCase()) === singular(u));
  if (exact.length) return exact.map((c) => c.id);
  return curs.filter((c) => c.name.toLowerCase().startsWith(u)).map((c) => c.id);
}
const singular = (w: string) => (/[a-z]{3,}s$/.test(w) && !/ss$/.test(w) ? w.slice(0, -1) : w);

// The first letter if free, else two, else three — what the bar and the line show for a currency.
export function autoShort(name: string, curs: Cur[]): string {
  const n = name.toLowerCase().replace(/[^a-z$]/g, '') || 'x';
  for (let k = 1; k <= Math.min(3, n.length); k++) {
    const s = n.slice(0, k);
    if (!curs.some((c) => c.short.includes(s) || (k === 1 && c.name.toLowerCase().startsWith(s)))) return s;
  }
  return n.slice(0, 3);
}

// "p" / "pts" / "point" → "Points"; anything else → Capitalised.
export function nameForUnit(unit: string): string {
  if (/^(p|pt|pts|points?)$/i.test(unit)) return 'Points';
  const w = singular(unit.toLowerCase());
  return (w.charAt(0).toUpperCase() + w.slice(1)).slice(0, 30);
}

interface Tok { s: string; i: number }
interface Price { sign: '' | '+' | '-' | '='; v: number; unit: string | null; used: number } // used = tokens eaten

export function parseLine(raw: string, curs: Cur[], opts: ParseOpts = {}): Parsed {
  const line = raw.replace(MINUS, '-').replace(/\s+/g, ' ').trim();
  const none: Issue[] = [];
  if (!line) return { intent: { k: 'empty' }, issues: none };
  // long: a note is kept as typed – its dashes too (− – — become "-" only for prices)
  if (line.startsWith('!')) return { intent: { k: 'note', text: (opts.long ? raw.replace(/\s+/g, ' ').trim() : line).slice(1).trim() }, issues: none };
  if (line.startsWith('##')) return { intent: parseSection(line.slice(2).trim()), issues: none };
  const dice = /^(\d{0,2}d\d{1,4}(?:\s*[+-]\s*\d{1,4})?)(?:\s*=\s*(-?\d+))?$/i.exec(line);
  if (dice && DICE.test(dice[1])) return { intent: { k: 'roll', f: dice[1].replace(/\s/g, ''), total: dice[2] ? Number(dice[2]) : undefined }, issues: none };

  const toks: Tok[] = line.split(' ').map((s, i) => ({ s, i }));
  const notUnit = opts.notUnit ?? new Set<string>();
  // long: the comment keeps the player's own dashes (the same tokens, before − – — became -)
  const rawToks = raw.replace(/\s+/g, ' ').trim().split(' ');

  // Reads a price at token i: "+5p", "+5 points", "20", "-1 mana". The unit may be the next word only
  // when that word IS a currency (or the line ends there): "Lazy 5 because…" keeps "because" as text.
  const priceAt = (i: number): Price | null => {
    const m = PRICE_GLUED.exec(toks[i].s);
    if (!m) return null;
    const sign = m[1] as Price['sign'];
    let unit = m[3] ?? null;
    if (unit && notUnit.has(unit.toLowerCase())) return null;
    let used = 1;
    if (!unit && i + 1 < toks.length) {
      const w = toks[i + 1].s;
      const wordy = /^[A-Za-z$][\w$']*$/.test(w) && !notUnit.has(w.toLowerCase());
      const known = wordy && resolveUnit(curs, w).length > 0;
      const last = i + 2 === toks.length || isZoneTok(i + 2);
      if (wordy && (known || (sign && last && !TIMES.test(w) && !FREE.test(w)))) { unit = w; used = 2; }
    }
    return { sign, v: num(m[2]), unit, used };
  };
  // Is token i the kind that can sit in the price zone (so a bare number before it is a price too)?
  const isZoneTok = (i: number): boolean => {
    if (i >= toks.length) return false;
    const s = toks[i].s;
    if (TIMES.test(s) || FREE.test(s)) return true;
    const m = PRICE_GLUED.exec(s);
    return !!m && (!!m[1] || !!m[3]);
  };
  // Where the zone starts: the first token that is surely a price, or a bare number that ends the
  // line / is followed by another price ("Level 2 Magic -10p" keeps "Level 2 Magic" as the label).
  let z = -1;
  for (let i = 0; i < toks.length; i++) {
    const s = toks[i].s;
    if (TIMES.test(s) && i > 0) { z = i; break; }
    if (FREE.test(s) && i > 0) { z = i; break; }
    if (s.toLowerCase() === 'free' && i === 0) continue;
    const p = PRICE_GLUED.exec(s);
    if (!p || (p[3] && notUnit.has(p[3].toLowerCase()))) continue;
    if (p[1] || p[3]) { z = i; break; }
    if (i === toks.length - 1 || isZoneTok(i + 1) || (i + 1 < toks.length && resolveUnit(curs, toks[i + 1].s).length > 0)) { z = i; break; }
  }

  if (z < 0) {
    // no prices: a free pick (the label is the whole line). long: past 80 characters the rest is the comment
    if (opts.long && line.length > 80) {
      let n = 0;
      let k = 0;
      while (k < toks.length && n + toks[k].s.length <= 80) { n += toks[k].s.length + 1; k++; }
      // one endless word: its first 80 characters are the name, the rest of it the comment
      const label = k ? toks.slice(0, k).map((t) => t.s).join(' ') : toks[0].s.slice(0, 80);
      const tail = k ? rawToks.slice(k) : [rawToks[0].slice(80), ...rawToks.slice(1)];
      return { intent: { k: 'pick', label, costs: [], times: 1, memo: tail.join(' ').trim().slice(0, 2000) }, issues: none };
    }
    return { intent: { k: 'pick', label: line.slice(0, 80), costs: [], times: 1, memo: '' }, issues: none };
  }

  const label = toks.slice(0, z).map((t) => t.s).join(' ').slice(0, 80);
  let times = 1;
  let free = false;
  const prices: (Price & { tok: number })[] = [];
  let i = z;
  for (; i < toks.length;) {
    const s = toks[i].s;
    const t = TIMES.exec(s);
    if (t) { times = Math.max(1, Math.min(99, Number(t[1]))); i++; continue; }
    if (FREE.test(s) && !(s === '0' && i + 1 < toks.length && resolveUnit(curs, toks[i + 1].s).length)) { free = true; i++; continue; }
    const p = priceAt(i);
    if (!p) break;
    // after the first price, a bare number without a unit starts the comment ("+5p 2 times")
    if (prices.length && !p.sign && !p.unit) break;
    // a bare number after "×3" is the price only at the end of the line or before another price
    if (!prices.length && !p.sign && !p.unit && i > z && !(i + 1 === toks.length || isZoneTok(i + 1))) break;
    prices.push({ ...p, tok: i });
    i += p.used;
  }
  let rest = toks.slice(i).map((t) => t.s).join(' ');
  // "(-10p×3)" right after the zone = the breakdown we render ourselves: the prices before it are totals
  let totals = false;
  const bd = /^\(([^)]*)[x×*](\d{1,3})\)\s*/i.exec(rest);
  if (bd && times > 1 && Number(bd[2]) === times) { totals = true; rest = rest.slice(bd[0].length); }
  const memo = opts.long ? (totals ? rest : rawToks.slice(i).join(' ')).slice(0, 2000) : rest.slice(0, 200);

  // resolve currencies
  const issues: Issue[] = [];
  const costs: Cost[] = [];
  for (const p of prices) {
    let ids: string[];
    if (p.unit) ids = resolveUnit(curs, p.unit);
    else ids = curs.length === 1 ? [curs[0].id] : curs.map((c) => c.id);
    if (!ids.length) { issues.push({ k: 'unknown', unit: p.unit ?? 'points', tok: p.tok, signed: !!p.sign }); continue; }
    if (ids.length > 1) { issues.push({ k: 'ambiguous', unit: p.unit ?? '', tok: p.tok, choices: ids }); continue; }
    if (p.sign === '=') {
      if (label || prices.length > 1) { issues.push({ k: 'unknown', unit: '=', tok: p.tok, signed: true }); continue; }
      return { intent: { k: 'adj', cur: ids[0], delta: 0, set: p.v }, issues };
    }
    const delta = p.sign === '+' ? p.v : -p.v; // no sign = spend (games write "Cost: 40")
    costs.push({ cur: ids[0], delta: round2(totals ? delta : delta * times) });
  }
  if (!label && !free && prices.length === 1 && times === 1 && costs.length === 1 && !memo) {
    return { intent: { k: 'adj', cur: costs[0].cur, delta: costs[0].delta }, issues };
  }
  if (!label && !costs.length && !issues.length) return { intent: { k: 'note', text: line }, issues };
  return { intent: { k: 'pick', label, costs: free ? [] : costs, times, memo }, issues };
}

function parseSection(s: string): Intent {
  const t = s.replace(/\(\s*\d+\s*\/\s*\d+\s*\)\s*$/, '').trim(); // "(2/3)" from a pasted build
  let m = /^(.*?)\s+min\s*(\d{1,3})(?:\s+max\s*(\d{1,3}))?$/i.exec(t);
  if (m) return { k: 'sec', name: m[1].slice(0, 40), min: +m[2], max: m[3] ? +m[3] : undefined };
  m = /^(.*?)\s+max\s*(\d{1,3})$/i.exec(t);
  if (m) return { k: 'sec', name: m[1].slice(0, 40), max: +m[2] };
  m = /^(.*?)\s+(\d{1,3})\s*-\s*(\d{1,3})$/.exec(t);
  if (m) return { k: 'sec', name: m[1].slice(0, 40), min: +m[2], max: +m[3] };
  m = /^(.*?)\s+(\d{1,3})(\+)?$/.exec(t);
  if (m && m[1]) return m[3] ? { k: 'sec', name: m[1].slice(0, 40), min: +m[2] } : { k: 'sec', name: m[1].slice(0, 40), min: +m[2], max: +m[2] };
  return { k: 'sec', name: t.slice(0, 40) || 'Section' };
}

// ---------------------------------------------------------------- render (canonical)

export const unitOf = (c: Cur | undefined) => (c ? c.short[0] ?? ` ${c.name}` : '?');

export function priceText(costs: Cost[], curs: Cur[]): string {
  return costs.map((c) => `${sgn(c.delta)}${unitOf(curs.find((x) => x.id === c.cur))}`).join(' ');
}

// total costs + takes → "×3 -30p (-10p×3)" / "-40p -1m" / "free"
export function zoneText(costs: Cost[], times: number, curs: Cur[]): string {
  if (!costs.length) return times > 1 ? `×${times} free` : 'free';
  const tot = priceText(costs, curs);
  if (times <= 1) return tot;
  const per = priceText(costs.map((c) => ({ ...c, delta: round2(c.delta / times) })), curs);
  return `×${times} ${tot} (${per}×${times})`;
}

export function renderPick(label: string, costs: Cost[], times: number, memo: string, curs: Cur[]): string {
  return [label, zoneText(costs, times, curs), memo].filter(Boolean).join(' ');
}

export function renderSection(name: string, min?: number, max?: number): string {
  const cond = min != null && max != null ? (min === max ? ` ${min}` : ` ${min}-${max}`) : min != null ? ` min ${min}` : max != null ? ` max ${max}` : '';
  return `## ${name}${cond}`;
}

export function renderIntent(it: Intent, curs: Cur[]): string {
  switch (it.k) {
    case 'pick': return renderPick(it.label, it.costs, it.times, it.memo, curs);
    case 'adj': return it.set != null ? `=${fmt(it.set)}${unitOf(curs.find((c) => c.id === it.cur))}` : priceText([{ cur: it.cur, delta: it.delta }], curs);
    case 'roll': return it.total != null ? `${it.f} = ${it.total}` : it.f;
    case 'note': return `! ${it.text}`;
    case 'sec': return renderSection(it.name, it.min, it.max);
    default: return '';
  }
}

// ---------------------------------------------------------------- dice

// what the player typed in the dice box → a formula, or null: "20" = d20, "4D6 + 2", "d100-5"
export function diceFormula(s: string): string | null {
  const t = s.replace(/\s/g, '').toLowerCase();
  const f = /^\d{1,4}$/.test(t) ? `d${t}` : t;
  return DICE.test(f) ? f : null;
}

export function rollDice(f: string): { parts: number[]; mod: number; total: number } | null {
  const m = DICE.exec(f.replace(/\s/g, ''));
  if (!m) return null;
  const n = Math.max(1, Math.min(50, m[1] ? Number(m[1]) : 1));
  const sides = Math.max(2, Math.min(1000, Number(m[2])));
  const mod = m[3] ? Number(m[3].replace(/\s/g, '')) : 0;
  const parts = Array.from({ length: n }, () => 1 + Math.floor(Math.random() * sides));
  return { parts, mod, total: parts.reduce((a, b) => a + b, 0) + mod };
}

// ---------------------------------------------------------------- mdLine (game lab): a card is in brackets, the rest is text
//
//   [Telepathy] 20p for the lore          a card: its name in brackets, then prices, then a comment
//   [Human]                               a free card
//   [Level 2 Magic] x3 10p                the brackets end the name – numbers in it stay in it
//   anything else                         the player's text (markdown), pinned where it was written – lines too
//   ## Perks · d20 · +20p · =12p          exact commands stay commands
//
// "[x]" alone is not markdown (no link after it), so Reddit / Discord show the card as it is. Not a card: a link
// "[text](url)" and a task box "[ ] / [x]". A card's comment may run on over the next lines.
export const CARD_OPEN = '[';
const NOTE_MAX = 4000;
const cleanText = (s: string) => s.replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+$/, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
export function isCardLine(raw: string): boolean {
  const t = raw.trimStart();
  return t.startsWith(CARD_OPEN) && !/^\[[ xX]?\]/.test(t) && !/^\[[^\]\n]*\]\(/.test(t);
}
// "[Name] rest" → name + rest; an unclosed "[Name 20p" (still typing) → null name, the old guess
function cardParts(first: string): { name: string | null; rest: string } {
  const m = /^\[\s*([^\]\n]*?)\s*\](.*)$/.exec(first.trimStart());
  return m ? { name: m[1], rest: m[2].trim() } : { name: null, rest: first.trimStart().slice(1) };
}
export function parseMd(raw: string, curs: Cur[], opts: ParseOpts = {}): Parsed {
  const none: Issue[] = [];
  const all = cleanText(raw);
  if (!all) return { intent: { k: 'empty' }, issues: none };
  const nl = all.indexOf('\n');
  const first = nl < 0 ? all : all.slice(0, nl);
  const more = nl < 0 ? '' : all.slice(nl + 1).trim();
  if (isCardLine(first)) {
    const parts = cardParts(first);
    const { name } = parts;
    // after the brackets the name is over: "[Card] 20 mana" is a price in mana (an unknown one is asked about, as
    // "Telepathy 20mana" is), not the free card's comment "20 mana". Only the first amount; a word the player said
    // is just a word stays apart.
    const rest = name ? parts.rest.replace(/^((?:x\d{1,3}\s+)?[+\-−–—=]?\d+(?:[.,]\d+)?)\s+([A-Za-z$][\w$']*)/i,
      (m, amount: string, w: string) => (opts.notUnit?.has(w.toLowerCase()) || /^(free|x\d+)$/i.test(w) ? m : amount + w)) : parts.rest;
    let p: Parsed;
    if (name == null) {
      if (!rest.trim()) return { intent: { k: 'empty' }, issues: none };
      p = parseLine(rest, curs, { ...opts, long: true });
    } else {
      if (!name) return { intent: { k: 'note', text: all.slice(0, NOTE_MAX) }, issues: none }; // "[] …" – just text
      // the prices after the brackets: parsed behind a stand-in name, so the real one is never guessed at
      p = rest ? parseLine(`X ${rest}`, curs, { ...opts, long: true }) : { intent: { k: 'pick', label: name, costs: [], times: 1, memo: '' }, issues: none };
      if (p.intent.k === 'pick') {
        // no price after it: all of the rest is the comment of a free card
        p = p.intent.label === 'X' || !rest ? { ...p, intent: { ...p.intent, label: name.slice(0, 80) } }
          : { intent: { k: 'pick', label: name.slice(0, 80), costs: [], times: 1, memo: rest }, issues: none };
      } else p = { intent: { k: 'pick', label: name.slice(0, 80), costs: [], times: 1, memo: rest }, issues: none };
      // an issue points at a token of the typed line (the answer buttons put the unit there): "X" stood for the name's words
      const nameToks = first.slice(0, first.indexOf(']') + 1).trim().split(/\s+/).length;
      if (p.issues.length) p = { ...p, issues: p.issues.map((i) => ({ ...i, tok: i.tok - 1 + nameToks })) };
    }
    if (p.intent.k !== 'pick') return p;
    const memo = [p.intent.memo.replace(/^!\s*/, ''), more].filter(Boolean).join('\n').slice(0, 2000);
    return { intent: { ...p.intent, memo }, issues: p.issues };
  }
  if (first.startsWith('!')) return { intent: { k: 'note', text: all.replace(/^!\s*/, '').slice(0, NOTE_MAX) }, issues: none };
  if (!more) {
    const p = parseLine(first, curs, opts);
    const it = p.intent;
    // commands: a section, dice, a correction ("+20p", "=12p", "+5 mana" not known yet)
    if (it.k === 'sec' || it.k === 'roll' || it.k === 'adj') return p;
    if (it.k === 'pick' && !it.label && !it.memo && p.issues.length) return p;
  }
  return { intent: { k: 'note', text: all.slice(0, NOTE_MAX) }, issues: none };
}
export const cardName = (label: string) => `[${label.replace(/[[\]]/g, '')}]`;
// what the line will read after Enter: a card in brackets, a note as typed
export function renderMd(it: Intent, curs: Cur[]): string {
  if (it.k === 'pick' && it.label) return [cardName(it.label), it.costs.length || it.times > 1 ? zoneText(it.costs, it.times, curs) : '', it.memo].filter(Boolean).join(' ');
  if (it.k === 'note') return it.text;
  return renderIntent(it, curs);
}
