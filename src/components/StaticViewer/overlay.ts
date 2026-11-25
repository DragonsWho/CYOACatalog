// Translation overlay layout (port of the 2026-09-27 demo). Everything is computed ONCE per
// page+language in original page pixels; the DOM positions it in % and sizes fonts in cqw of the
// page box, so zoom modes and resizes need no relayout.
// Per paragraph: the translated words are re-packed into the ORIGINAL line boxes (greedy wrap,
// shrinking font, then squeezing horizontally), each line painted over a patch of the median
// background colour sampled at build time. Moderator patches (OverlayPatch) shift, scale, hide,
// retext, or turn a paragraph into a free box where text wraps inside a rectangle.

import type { Box, OverlayPatch, PageText, PageTr, TextPara } from './bundle';

export const OVERLAY_FONT =
  'Tahoma, Verdana, "DejaVu Sans", "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans CJK KR", ' +
  '"Microsoft YaHei", "PingFang SC", "Hiragino Sans", "Noto Sans CJK JP", sans-serif';

// OCR of text inside artwork (screenshots, signs) comes back with low confidence: leave it alone.
const MIN_CONF = 0.85;

export interface OverlayLine {
  x0: number; y0: number; x1: number; y1: number;
  text: string;
  f: number; // font px (original page scale)
  sx: number; // horizontal squeeze
  bg: string;
  fg: string;
  align: 'left' | 'center' | 'right';
  bold: boolean;
}

export interface OverlayPara {
  key: string; // "page.id"
  id: number;
  bbox: Box;
  lines: OverlayLine[];
  free: boolean; // rendered from patch.box
  skipped: boolean; // not drawn (low conf / null / hidden) — editor still shows its outline
  src: string;
  text: string;
}

// Text width scales linearly with font size, so every string is measured ONCE at a reference size
// and cached; fitting then only multiplies (the fit loop tries dozens of sizes per paragraph).
const REF = 100;
let ctx: CanvasRenderingContext2D | null = null;
const widthCache = new Map<string, number>();
function unitWidth(t: string, bold = false): number {
  const key = (bold ? 'b|' : '|') + t;
  let w = widthCache.get(key);
  if (w === undefined) {
    if (!ctx) ctx = document.createElement('canvas').getContext('2d');
    if (ctx) {
      ctx.font = `${bold ? 'bold ' : ''}${REF}px ${OVERLAY_FONT}`;
      w = ctx.measureText(t).width / REF;
    } else w = t.length * 0.55;
    if (widthCache.size > 50000) widthCache.clear();
    widthCache.set(key, w);
  }
  return w;
}
function measure(t: string, f: number, bold = false): number {
  return unitWidth(t, bold) * f;
}

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[s.length >> 1] : 0;
};

// Languages written without spaces: wrap at word segments, join without a separator.
const NO_SPACE = /^(zh|ja|th)/;

interface Tok { t: string; br?: boolean }

// Intl.Segmenter isn't in the project's TS lib yet (ES2022); every target browser has it.
type Segmenter = { segment(s: string): Iterable<{ segment: string; isWordLike?: boolean }> };
const SegmenterCtor = (Intl as unknown as {
  Segmenter?: new (lang: string, o: { granularity: 'word' }) => Segmenter;
}).Segmenter;

function tokenize(text: string, lang: string): { toks: Tok[]; sep: string } {
  const toks: Tok[] = [];
  if (NO_SPACE.test(lang) && SegmenterCtor) {
    const seg = new SegmenterCtor(lang, { granularity: 'word' });
    for (const part of text.split('\n')) {
      if (toks.length) toks.push({ t: '', br: true });
      for (const s of seg.segment(part)) {
        const t = s.segment.trim();
        if (!t) continue;
        // punctuation sticks to the previous token (no line may start with 。、」)
        if (!s.isWordLike && toks.length && !toks[toks.length - 1].br && /^[\p{P}\p{S}]+$/u.test(t)) {
          toks[toks.length - 1].t += t;
        } else toks.push({ t });
      }
    }
    return { toks, sep: '' };
  }
  for (const w of text.replace(/\n/g, ' \n ').split(/ +/)) {
    if (!w) continue;
    toks.push(w === '\n' ? { t: '', br: true } : { t: w });
  }
  return { toks, sep: ' ' };
}

// Greedy wrap into line capacities; null = doesn't fit. Line width = sum of word widths + separators
// (kerning across words ignored — sub-pixel at these sizes).
function pack(toks: Tok[], sep: string, caps: number[], f: number, sx: number): string[][] | null {
  const out: string[][] = caps.map(() => []);
  const sepW = sep ? unitWidth(sep) * f * sx : 0;
  let i = 0;
  let used = 0;
  for (const w of toks) {
    if (w.br) {
      if (out[i] && out[i].length) { i++; used = 0; }
      continue;
    }
    const ww = unitWidth(w.t) * f * sx;
    for (;;) {
      if (i >= caps.length) return null;
      const next = out[i].length ? used + sepW + ww : ww;
      if (next <= caps[i]) {
        out[i].push(w.t);
        used = next;
        break;
      }
      if (!out[i].length) return null; // a single word wider than the line
      i++;
      used = 0;
    }
  }
  return out;
}

// Vision line boxes span ascender..descender; glyph size ≈ 0.85 of that.
function fit(toks: Tok[], sep: string, caps: number[], lh: number, M: number, scale: number) {
  // unify sizes across sibling cards: clamp to the page body size unless it is a real title
  const f0 = (lh > 1.6 * M ? lh * 0.85 : Math.min(Math.max(lh, M * 0.85), M * 1.12) * 0.85) * scale;
  const step = Math.max(0.25, f0 / 60);
  for (const sx of [1, 0.88, 0.78]) {
    for (let f = f0; f >= f0 * (sx === 1 ? 0.85 : 0.65); f -= step) {
      const r = pack(toks, sep, caps, f, sx);
      if (r) return { r, f, sx };
    }
  }
  const f = f0 * 0.65;
  return { r: pack(toks, sep, caps.map((c) => c * 1.3), f, 0.78) || caps.map(() => []), f, sx: 0.78 };
}

function alignOf(lb: Box[]): 'left' | 'center' {
  if (lb.length < 2) return 'center';
  const sd = (a: number[]) => {
    const m = a.reduce((x, y) => x + y) / a.length;
    return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length);
  };
  const L = sd(lb.map((b) => b[0]));
  const R = sd(lb.map((b) => b[2]));
  const C = sd(lb.map((b) => (b[0] + b[2]) / 2));
  if (L < 3 || R < 3) return 'left';
  return C < Math.min(L, R) ? 'center' : 'left';
}

// Free box: wrap into as many lines as fit the rectangle, shrinking the font until it does.
function layoutFree(
  toks: Tok[], sep: string, box: Box, f0: number, bg: string, fg: string, align: 'left' | 'center' | 'right',
): OverlayLine[] {
  const W = box[2] - box[0];
  const H = box[3] - box[1];
  for (let f = f0; f >= 4; f *= 0.94) {
    const lh = f * 1.22;
    const n = Math.max(1, Math.floor(H / lh));
    const r = pack(toks, sep, Array(n).fill(W - f * 0.4), f, 1);
    if (r) {
      const used = r.filter((l) => l.length);
      const top = box[1] + (H - used.length * lh) / 2;
      return used.map((l, i) => ({
        x0: box[0], x1: box[2], y0: top + i * lh, y1: top + (i + 1) * lh,
        text: l.join(sep), f, sx: 1, bg, fg, align, bold: false,
      }));
    }
  }
  return [];
}

// "Text" reading mode: the game's own OCR text as real HTML over the page (readable, selectable, and
// translatable by the browser). One block per paragraph, wrapping inside its box: a browser translation
// replaces whole paragraphs and may run longer than the box (it grows downward).
export interface PlainPara {
  key: string;
  b: Box;
  text: string;
  f: number;   // font px (original page scale)
  lh: number;  // line pitch px
  bg: string;
  fg: string;
  align: 'left' | 'center';
}

export function layoutPlain(text: PageText): PlainPara[] {
  const out: PlainPara[] = [];
  for (const p of text.paras) {
    const t = p.src.trim();
    if (!t || p.conf < MIN_CONF || !p.lb.length) continue;
    const lh = median(p.lb.map((b) => b[3] - b[1]));
    const n = p.lb.length;
    const pitch = n > 1 ? (p.lb[n - 1][1] - p.lb[0][1]) / (n - 1) : lh;
    // shrink when our font runs wider than the original lettering (the lines' total width)
    const cap = p.lb.reduce((s, b) => s + (b[2] - b[0]), 0);
    let f = lh * 0.82;
    const need = unitWidth(t.replace(/\n/g, ' ')) * f;
    if (need > cap * 0.96) f = Math.max(f * 0.6, (f * cap * 0.96) / need);
    out.push({ key: String(p.id), b: p.b, text: t, f, lh: Math.max(pitch, f * 1.08), bg: p.bg, fg: p.fg, align: alignOf(p.lb) });
  }
  return out;
}

export function layoutPage(
  pageIdx: number,
  pageW: number,
  pageH: number,
  text: PageText,
  tr: PageTr | null,
  lang: string,
  patches: (key: string) => OverlayPatch | undefined,
): OverlayPara[] {
  const M = median(text.lines.map((l) => l.b[3] - l.b[1]));
  const joined = new Set<number>();
  if (tr) {
    for (const v of Object.values(tr)) {
      if (v && typeof v === 'object') v.join.forEach((i) => joined.add(i));
    }
  }
  const byId = new Map<number, TextPara>(text.paras.map((p) => [p.id, p]));
  const out: OverlayPara[] = [];

  for (const p of text.paras) {
    const key = `${pageIdx}.${p.id}`;
    const patch = patches(key) ?? {};
    const raw = tr ? tr[String(p.id)] : undefined;
    let t: string | null = raw == null ? null : typeof raw === 'string' ? raw : raw.t;
    if (patch.text !== undefined) t = patch.text;
    let lb = p.lb;
    let lc = p.lc;
    if (raw && typeof raw === 'object') {
      for (const j of raw.join) {
        const o = byId.get(j);
        if (o) {
          lb = lb.concat(o.lb);
          lc = lc.concat(o.lc);
        }
      }
    }
    const base: OverlayPara = {
      key, id: p.id, bbox: p.b, lines: [], free: false, skipped: true, src: p.src, text: t ?? '',
    };
    const dead =
      joined.has(p.id) || patch.hide || !t || !t.trim() ||
      (!patch.show && (p.conf < MIN_CONF || (patch.text === undefined && t.trim() === p.src.trim())));
    if (dead) {
      out.push(base);
      continue;
    }
    const { toks, sep } = tokenize(t!, lang);
    const scale = patch.fs ?? 1;
    const dx = (patch.dx ?? 0) * pageW;
    const dy = (patch.dy ?? 0) * pageH;
    const lh = median(lb.map((b) => b[3] - b[1]));

    if (patch.box) {
      const box: Box = [patch.box[0] * pageW, patch.box[1] * pageH, patch.box[2] * pageW, patch.box[3] * pageH];
      const f0 = (lh > 1.6 * M ? lh : Math.min(Math.max(lh, M * 0.85), M * 1.12)) * 0.85 * scale;
      const lines = layoutFree(toks, sep, box, f0, p.bg, p.fg, patch.align ?? alignOf(lb));
      out.push({ ...base, bbox: box, lines, free: true, skipped: false });
      continue;
    }

    const heading = t!.includes('\n');
    const right = Math.max(...lb.map((b) => b[2]));
    const left = Math.min(...lb.map((b) => b[0]));
    const autoAlign = heading && lb.length > 2 ? alignOf(lb.slice(1)) : alignOf(lb);
    const align = patch.align ?? autoAlign;
    const cx = (left + right) / 2;
    // left-aligned lines may grow to the paragraph's right edge; centered/single get slack both ways
    const caps = lb.map((b, i) => {
      const w = b[2] - b[0];
      if (heading && i === 0) return w * 1.15;
      if (align === 'left') return right - b[0];
      return Math.max(w, right - left) + (lb.length === 1 ? w * 0.15 : 0);
    });
    const { r, f, sx } = fit(toks, sep, caps, lh, M, scale);
    const pad = 2;
    const lines: OverlayLine[] = [];
    lb.forEach((bx, i) => {
      const [bg, fg] = lc[i] || [p.bg, p.fg];
      const txt = r[i].join(sep);
      const bold = heading && i === 0;
      const tw = measure(txt, f, bold) * sx;
      let x0 = bx[0];
      let x1 = bx[2];
      const ctr = align === 'center' || bold;
      if (ctr) {
        const c = bold || lb.length === 1 ? (bx[0] + bx[2]) / 2 : cx;
        const half = Math.max(c - bx[0], bx[2] - c, tw / 2);
        x0 = c - half;
        x1 = c + half;
      } else if (align === 'right') {
        x0 = Math.min(x0, bx[2] - tw);
      } else x1 = Math.max(x1, bx[0] + tw);
      x0 = Math.max(x0, pad);
      x1 = Math.min(x1, pageW - pad);
      lines.push({
        x0: x0 - pad + dx, x1: x1 + pad + dx, y0: bx[1] - pad + dy, y1: bx[3] + pad + dy,
        text: txt, f, sx, bg, fg, align: ctr ? 'center' : align === 'right' ? 'right' : 'left', bold,
      });
    });
    const bbox: Box = [
      Math.min(...lines.map((l) => l.x0)), Math.min(...lines.map((l) => l.y0)),
      Math.max(...lines.map((l) => l.x1)), Math.max(...lines.map((l) => l.y1)),
    ];
    out.push({ ...base, bbox, lines, skipped: false });
  }
  return out;
}
