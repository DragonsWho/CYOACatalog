// Autocomplete for the notebook line: card names + prices.
// Sources: (1) OCR of a static bundle (text layer + card boxes, tools/static_bundle) – only where the
// bundle has them; (2) labels the player already typed in this game. A wrong OCR guess is harmless
// here: the player sees it and picks it or not (unlike tap-to-pick, where it would spend silently).

import { BundleManifest, CardName, PageText, fetchBundleJson } from '../../StaticViewer/bundle';
import { choose } from '../../StaticViewer4/picks';
import type { CardRef } from './store';

export interface Sugg {
  label: string; costs: { delta: number; unit: string | null }[]; card?: CardRef; from: 'ocr' | 'mine';
  at?: { page: number; fy: number }; // OCR: where the card stands (page, fraction of its height) – for "on screen now"
}

const cache = new Map<string, Promise<Sugg[]>>();

export const normLabel = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// names: use the page's names file (card_names.py) where the bundle has one; the typography guess elsewhere
export function ocrSuggestions(m: BundleManifest, names = false): Promise<Sugg[]> {
  const ck = `${m.key}:${names ? 1 : 0}`;
  const hit = cache.get(ck);
  if (hit) return hit;
  const job = (async () => {
    const out: Sugg[] = [];
    const seen = new Set<string>();
    for (let pi = 0; pi < m.pages.length; pi++) {
      const p = m.pages[pi];
      const read = names && p.names ? await fetchBundleJson<CardName[]>(m.key, p.names).catch(() => null) : null;
      if (read) {
        for (const r of read) {
          if (r.k !== 'choice' || r.n.length < 2) continue;
          const key = `${pi}:${normLabel(r.n)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const box: [number, number, number, number] = [r.b[0] / p.w, r.b[1] / p.h, r.b[2] / p.w, r.b[3] / p.h];
          const costs = (r.c ?? []).map(([delta, unit]) => ({ delta, unit }));
          out.push({ label: r.n, costs, card: { key, page: pi, box }, from: 'ocr', at: { page: pi, fy: (box[1] + box[3]) / 2 } });
        }
        continue;
      }
      if (!p.text) continue;
      const [text, cards] = await Promise.all([
        fetchBundleJson<PageText>(m.key, p.text).catch(() => null),
        p.cards ? fetchBundleJson<number[][]>(m.key, p.cards).catch(() => []) : Promise.resolve([] as number[][]),
      ]);
      if (!text) continue;
      // each card once, by its centre; without cards, every priced paragraph
      const spots: [number, number][] = cards.length
        ? cards.map((c) => [(c[0] + c[2]) / 2 / p.w, (c[1] + c[3]) / 2 / p.h])
        : text.paras.map((q) => [(q.b[0] + q.b[2]) / 2 / p.w, (q.b[1] + q.b[3]) / 2 / p.h]);
      for (const [fx, fy] of spots) {
        const h = choose(text, cards, p.w, p.h, fx, fy);
        // ornaments around a card's name ("♦ Thunderstrike ♦") are the layout, not the name
        const label = h.label.replace(/\s+/g, ' ').trim().replace(/^[^\p{L}\p{N}"'(]+|[^\p{L}\p{N}"')!?.]+$/gu, '');
        if (!label || label.length < 2 || (!cards.length && !h.costs.length)) continue;
        // a sentence of story is never a card's name (intro boxes, glued text the split did not catch)
        if (!cardLike({ label, costs: h.costs, from: 'ocr' })) continue;
        const key = `${pi}:${normLabel(label)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ label, costs: h.costs, card: { key, page: pi, box: h.b }, from: 'ocr', at: { page: pi, fy } });
      }
    }
    return out;
  })();
  cache.set(ck, job);
  return job;
}

export function filterSugg(all: Sugg[], typed: string, limit = 6): Sugg[] {
  const q = normLabel(typed);
  if (q.length < 2) return [];
  const starts = all.filter((s) => normLabel(s.label).startsWith(q));
  const inside = all.filter((s) => !starts.includes(s) && normLabel(s.label).includes(q));
  return [...starts, ...inside].slice(0, limit);
}

// Game lab screenSugg: the cards on screen now, nearest to the reading line first. Pages are the game page's boxes
// ([data-game-pages] > [data-page], as the notebook's getPos reads them); a card counts while its centre is visible.
const MID = 0.4;
export function screenRank(all: Sugg[]): { s: Sugg; d: number }[] {
  const boxes = [...document.querySelectorAll<HTMLElement>('[data-game-pages] > [data-page]')];
  if (!boxes.length) return [];
  const vh = window.innerHeight;
  const line = vh * MID;
  const rects = new Map<number, DOMRect>();
  const out: { s: Sugg; d: number }[] = [];
  for (const s of all) {
    if (!s.at) continue;
    let r = rects.get(s.at.page);
    if (!r) { const el = boxes[s.at.page]; if (!el) continue; r = el.getBoundingClientRect(); rects.set(s.at.page, r); }
    const y = r.top + s.at.fy * r.height;
    if (y < 0 || y > vh) continue;
    out.push({ s, d: Math.abs(y - line) });
  }
  return out.sort((a, b) => a.d - b.d);
}

// a card's name, not a paragraph of story or OCR noise: priced, or short with a few letters and no sentence inside
export function cardLike(s: Sugg): boolean {
  const letters = (s.label.match(/\p{L}/gu) ?? []).length;
  if (letters < 4) return false;
  if (s.costs.length) return s.label.length <= 60;
  return s.label.length <= 40 && !/[.!?]\s/.test(s.label);
}

export function screenSugg(all: Sugg[], limit = 6): Sugg[] {
  return screenRank(all.filter(cardLike)).slice(0, limit).map((x) => x.s);
}

// typed matches with the ones on screen first (then the rest in their usual order)
export function filterSuggScreen(all: Sugg[], typed: string, limit = 6): Sugg[] {
  const hits = filterSugg(all, typed, 50);
  if (!hits.length) return hits;
  const near = new Map(screenRank(hits).map((x, i) => [x.s, i]));
  return [...hits].sort((a, b) => (near.get(a) ?? 1e9) - (near.get(b) ?? 1e9)).slice(0, limit);
}
