// Text helpers for the translation desk. Leftover detection mirrors trLeftover in tr_desk.go; the
// shell/placeholder model mirrors the Harvester extractor (tools/tr_desk/icc_keys.py).

import type { Unit } from './api';

const SCRIPTS: Record<string, RegExp> = {
  ko: /[가-힣ᄀ-ᇿ㄰-㆏]/,
  ja: /[぀-ヿ]/,
  zh: /[一-鿿]/,
  ru: /[\u0400-\u04FF]/,
  uk: /[\u0400-\u04FF]/,
};
const LATIN_WORD = /[A-Za-z]{2,}/;
const TAG = /<[^>]*>/g;

export const scriptRe = (lang: string): RegExp | null => SCRIPTS[lang.split('-')[0]] ?? null;

export function plain(s: string): string {
  return s.replace(TAG, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

// Rendered-ish text for reading: tags out, line breaks kept.
export function readable(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li)>/gi, '\n')
    .replace(TAG, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function isLeftover(srcLang: string, dstLang: string, src: string, cur: string): boolean {
  const text = (cur || src).replace(TAG, ' ');
  const s = scriptRe(srcLang);
  if (s) return s.test(text);
  const d = scriptRe(dstLang);
  if (!d) return false;
  return LATIN_WORD.test(src.replace(TAG, ' ')) && !d.test(text);
}

function tagNames(s: string): string[] {
  return (s.match(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g) ?? [])
    .map((t) => t.replace(/^<(\/?)([a-zA-Z0-9]+).*$/s, '$1$2').toLowerCase())
    .filter((t) => t !== 'br' && t !== '/br')
    .sort();
}

// Warnings shown under the editor. Nothing is blocked: a proofreader may drop a <b> on purpose.
export function checkText(src: string, text: string, unit?: Unit): string[] {
  const out: string[] = [];
  const a = tagNames(src).join(' ');
  const b = tagNames(text).join(' ');
  if (a !== b) out.push('tags');
  for (const tok of Object.keys(unit?.ph ?? {})) if (!text.includes(tok)) out.push('placeholder');
  const words = (s: string) => s.match(/\[[^\]\s]{1,40}\]/g)?.sort().join(' ') ?? '';
  if (words(src) !== words(text)) out.push('words');
  return out;
}

// The rich editor adds formatting on purpose, so there only tags of the original that are gone
// are worth a warning.
export function lostTags(src: string, text: string): boolean {
  const n = new Map<string, number>();
  for (const t of tagNames(src)) n.set(t, (n.get(t) ?? 0) + 1);
  for (const t of tagNames(text)) n.set(t, (n.get(t) ?? 0) - 1);
  return [...n.values()].some((v) => v > 0);
}

// LLM or a hand edit collapsed spacing lines ("\n\n\n\n" → "\n\n") but kept the paragraphs:
// put the source separators back. Same rule as restore_spacing() in tools/tr_desk/desk.py.
export function restoreSpacing(src: string, text: string): string {
  const sep = /\n[ \t]*\n\s*/g;
  const sParts = src.split(sep);
  const sSeps = src.match(sep) ?? [];
  const tParts = text.split(sep);
  if (sParts.length < 2 || tParts.length !== sParts.length) return text;
  let out = tParts[0];
  for (let i = 1; i < tParts.length; i++) out += sSeps[i - 1] + tParts[i];
  return out;
}

// The rich editor (RichText.tsx): markup that may be rendered on the desk's own origin.
const TAGS = new Set([
  'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'DEL', 'INS', 'MARK', 'SMALL', 'BIG', 'SUB', 'SUP', 'SPAN', 'FONT',
  'P', 'DIV', 'BR', 'HR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'CENTER',
  'RUBY', 'RT', 'RP', 'CODE', 'PRE', 'ABBR', 'Q', 'CITE',
]);
const ATTRS = new Set(['style', 'class', 'color', 'face', 'size', 'align', 'title', 'dir', 'lang']);
const BAD_STYLE = /url\s*\(|expression|@import|javascript:|position\s*:|behavior\s*:/i;

// The HTML as the browser normalizes it, when every element and attribute is on the safe list.
// A <template> parses inertly: nothing runs and nothing loads.
export function richSafe(html: string): string | null {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const ok = (n: Node): boolean => Array.from(n.childNodes).every((c) => {
    if (c.nodeType === Node.TEXT_NODE) return true;
    if (c.nodeType !== Node.ELEMENT_NODE) return false;
    const el = c as Element;
    if (!TAGS.has(el.tagName)) return false;
    for (const a of Array.from(el.attributes)) {
      const name = a.name.toLowerCase();
      if (!ATTRS.has(name) || (name === 'style' && BAD_STYLE.test(a.value))) return false;
    }
    return ok(el);
  });
  return ok(tpl.content) ? tpl.innerHTML : null;
}

export function expand(text: string, unit: Unit): string {
  let t = text;
  for (const [tok, val] of Object.entries(unit.ph ?? {})) t = t.split(tok).join(val);
  return t;
}

// u → core text  ⇒  ICC field key → full field text (shell re-attached)
export function composeKeys(units: Unit[], current: (u: Unit) => string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const u of units) {
    const t = current(u);
    if (t == null) continue;
    const core = expand(t, u);
    for (const k of u.keys) {
      if (Array.isArray(k)) out[k[0]] = k[1] + core + k[2];
    }
  }
  return out;
}

export function keyToUnit(units: Unit[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const u of units) for (const k of u.keys) m.set(Array.isArray(k) ? k[0] : k, u.u);
  return m;
}

// The rich editor's palette: the text colours some HTML uses (inline color styles, <font color>), most used
// first, as #rrggbb where it can be.
const NO_COLOR = /^(inherit|initial|unset|revert|currentcolor|transparent)$/;
function normColor(raw: string): string {
  const c = raw.trim().toLowerCase();
  if (!c || NO_COLOR.test(c)) return '';
  const short = /^#([0-9a-f]{3})$/.exec(c);
  if (short) return '#' + short[1].split('').map((x) => x + x).join('');
  if (/^#([0-9a-f]{6}|[0-9a-f]{8}|[0-9a-f]{4})$/.test(c)) return c;
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+)(%?))?\s*\)$/.exec(c);
  if (rgb) {
    if (rgb[4] && (rgb[5] ? +rgb[4] < 100 : +rgb[4] < 1)) return c;
    return '#' + [rgb[1], rgb[2], rgb[3]].map((x) => Math.min(255, +x).toString(16).padStart(2, '0')).join('');
  }
  return /^[a-z]+$/.test(c) ? c : '';
}
export function textColors(htmls: string[]): string[] {
  const n = new Map<string, number>();
  const re = /(?:^|[^-\w])color\s*:\s*(#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|[a-z]+\b(?!\())|<font\b[^>]*\bcolor\s*=\s*["']?(#?\w+)/gi;
  for (const h of htmls) {
    if (!h || !/color/i.test(h)) continue;
    for (const m of h.matchAll(re)) {
      const c = normColor(m[1] ?? m[2] ?? '');
      if (c) n.set(c, (n.get(c) ?? 0) + 1);
    }
  }
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
}

// Lines in the order the running game walks its texts (top to bottom as it shows them),
// not the order the project was cut in (a resync appends its new lines at the end). A line whose
// place the game doesn't have stays right after the line before it.
export function inGameOrder(units: Unit[], walk: Map<string, number>): Unit[] {
  let last = -1;
  const at = units.map((u, i) => {
    const k = u.keys[0];
    const w = walk.get(Array.isArray(k) ? k[0] : k);
    if (w !== undefined) last = w;
    return { u, w: w ?? last + 0.5, i };
  });
  at.sort((x, y) => x.w - y.w || x.i - y.i);
  return at.map((x) => x.u);
}

// ---- quick fix: "bad text \\ better text \\ why" ----

export interface QuickLine {
  line: number;
  raw: string;
  bad: string;
  good: string;
  why: string;
}

// Separator: two backslashes. Korean keyboards often type the backslash as ₩ — accept "₩₩" too.
export function parseQuick(input: string): { lines: QuickLine[]; errors: number[] } {
  const lines: QuickLine[] = [];
  const errors: number[] = [];
  input.split('\n').forEach((raw, i) => {
    if (!raw.trim()) return;
    const parts = raw.split(/\s*(?:\\\\|₩₩|＼＼)\s*/);
    if (parts.length < 2 || !parts[0].trim()) {
      errors.push(i + 1);
      return;
    }
    lines.push({ line: i + 1, raw, bad: parts[0].trim(), good: (parts[1] ?? '').trim(), why: parts.slice(2).join(' ').trim() });
  });
  return { lines, errors };
}

const norm = (s: string) => plain(s).toLowerCase();

export interface QuickMatch {
  u: string;
  cur: string;
  next: string | null; // null: found only in rendered text, needs a manual edit
  exact: boolean;
}

// Finds the lines whose CURRENT translation contains `bad` and builds the replacement text. Raw
// substring first (keeps tags around it), then whole-text match on the rendered text.
export function matchQuick(q: QuickLine, units: Unit[], current: (u: Unit) => string): QuickMatch[] {
  const needle = norm(q.bad);
  if (!needle) return [];
  const out: QuickMatch[] = [];
  for (const u of units) {
    const cur = current(u);
    const n = norm(cur);
    if (!n.includes(needle)) continue;
    let next: string | null = null;
    const idx = cur.indexOf(q.bad);
    if (idx !== -1) next = cur.slice(0, idx) + q.good + cur.slice(idx + q.bad.length);
    else if (n === needle) next = q.good;
    out.push({ u: u.u, cur, next, exact: n === needle });
  }
  out.sort((a, b) => Number(b.exact) - Number(a.exact));
  return out;
}
