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
