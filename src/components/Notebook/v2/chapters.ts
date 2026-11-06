// Chapters of a static game from its recognised text (a bundle's OCR): section titles are the lines set much bigger
// than the body text – "Perks", "Drawbacks", the game's own title on top. A first guess for the chapter bar and
// "Go to"; a game without OCR has pages only. Done once per bundle (the page texts are the ones the notebook's
// suggestions already fetch).

import { BundleManifest, PageText, fetchBundleJson } from '../../StaticViewer/bundle';
import type { BarChapter } from '../../CyoaPage/ChapterBar';

const BIG = 2.2;      // × the game's typical line height
const PER_PAGE = 6;   // more than this per page on average = the threshold was too low (card titles)

interface Cand { page: number; x: number; x1: number; y0: number; y1: number; h: number; t: string }

const letters = (t: string) => (t.match(/\p{L}/gu) ?? []).length;
// "PERKS & DRAWBACKS" → "Perks & Drawbacks": OCR of a display font is often all caps
const tidy = (t: string) => {
  const s = t.replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}!?)]+$/gu, '').trim();
  return s.length > 3 && s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s(/-])\p{L}/gu, (m) => m.toUpperCase()) : s;
};

export function chaptersFromText(pages: { w: number; h: number; text: PageText | null }[]): BarChapter[] {
  const hs: number[] = [];
  pages.forEach((p) => p.text?.lines.forEach((l) => { if (letters(l.t) >= 2) hs.push(l.b[3] - l.b[1]); }));
  if (hs.length < 20) return [];
  hs.sort((a, b) => a - b);
  const med = hs[Math.floor(hs.length / 2)] || 1;
  const all: Cand[] = [];
  pages.forEach((p, page) => p.text?.lines.forEach((l) => {
    const h = l.b[3] - l.b[1];
    const t = l.t.trim();
    if (h < BIG * med || t.length < 3 || t.length > 48 || letters(t) < t.replace(/\s/g, '').length * 0.6) return;
    all.push({ page, x: l.b[0], x1: l.b[2], y0: l.b[1], y1: l.b[3], h, t });
  }));
  // too many: card titles got in – keep the biggest
  const limit = Math.max(8, pages.length * PER_PAGE);
  const cands = all.length > limit ? [...all].sort((a, b) => b.h - a.h).slice(0, limit) : all;
  cands.sort((a, b) => a.page - b.page || a.y0 - b.y0 || a.x - b.x);
  // one title split into pieces: next to each other on one row, or stacked lines of the same size
  const merged: (Cand & { crowd?: boolean })[] = [];
  for (const c of cands) {
    const prev = merged[merged.length - 1];
    if (prev && prev.page === c.page) {
      const sameRow = Math.abs(c.y0 - prev.y0) < 0.6 * Math.min(c.h, prev.h);
      const near = c.x - prev.x1 < 1.2 * Math.max(c.h, prev.h);
      const stacked = c.y0 - prev.y1 < 0.5 * c.h && c.y0 >= prev.y0 && Math.abs(c.h - prev.h) < 0.3 * prev.h;
      if ((sameRow && near) || stacked) {
        prev.t = `${prev.t} ${c.t}`;
        prev.x1 = Math.max(prev.x1, c.x1);
        prev.y1 = Math.max(prev.y1, c.y1);
        continue;
      }
      // big words apart on one row are card titles in a grid, not a section's title
      if (sameRow) { prev.crowd = true; merged.push({ ...c, crowd: true }); continue; }
    }
    merged.push({ ...c });
  }
  // a running header – the game's name on top of every page – is a chapter once, on the first page
  const key = (t: string) => t.toLowerCase().replace(/[^\p{L}]/gu, '');
  const close = (a: string, b: string) => a === b || (a.length >= 6 && Math.abs(a.length - b.length) <= 2 && dist(a, b) <= 2);
  const tops = merged.filter((c) => c.y0 < pages[c.page].h * 0.06);
  const running = (c: Cand) => {
    if (c.y0 >= pages[c.page].h * 0.06) return false;
    const k = key(c.t);
    const on = new Set(tops.filter((x) => close(key(x.t), k)).map((x) => x.page));
    return on.size >= 3 || (pages.length >= 2 && on.size >= Math.max(2, pages.length * 0.4));
  };
  const out: BarChapter[] = [];
  const seenRunning = new Set<string>();
  for (const c of merged) {
    if (c.crowd) continue;
    const title = tidy(c.t);
    if (title.length < 3 || (out.length && out[out.length - 1].title.toLowerCase() === title.toLowerCase())) continue;
    if (running(c)) {
      const k = key(c.t);
      if ([...seenRunning].some((x) => close(x, k))) continue;
      seenRunning.add(k);
    }
    out.push({ title, page: c.page, y: Math.max(0, c.y0 / pages[c.page].h - 0.004) });
  }
  return out;
}

// edit distance, small strings only
function dist(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length];
}

const cache = new Map<string, Promise<BarChapter[]>>();
export function ocrChapters(m: BundleManifest): Promise<BarChapter[]> {
  const hit = cache.get(m.key);
  if (hit) return hit;
  const job = Promise.all(m.pages.map(async (p) => ({
    w: p.w, h: p.h, text: p.text ? await fetchBundleJson<PageText>(m.key, p.text).catch(() => null) : null,
  }))).then(chaptersFromText).catch(() => []);
  cache.set(m.key, job);
  return job;
}
