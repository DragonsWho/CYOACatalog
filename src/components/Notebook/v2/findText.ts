// "Find in the game" (lab goTo): the recognised text of every page (the bundle's text files), searched as a whole –
// the browser's Ctrl+F only sees the pages near the screen (the invisible text layer is drawn for those alone).
// The files are fetched on the first search and kept for the page's life.

import { BundleManifest, PageText, fetchBundleJson } from '../../StaticViewer/bundle';

export type Frac = [number, number, number, number]; // x0, y0, x1, y1 as fractions of the page
export interface FindHit { page: number; box: Frac; before: string; match: string; after: string }
export interface GameFind { search: (q: string) => Promise<FindHit[]> }

const LIMIT = 300;
const CTX = 48; // characters of context on each side of a match
const cache = new Map<string, Promise<(PageText | null)[]>>();

function texts(m: BundleManifest): Promise<(PageText | null)[]> {
  let p = cache.get(m.key);
  if (!p) {
    // a few at a time: a long game has dozens of pages, the reading must not stall behind them
    p = (async () => {
      const out: (PageText | null)[] = m.pages.map(() => null);
      let next = 0;
      const worker = async () => {
        while (next < m.pages.length) {
          const i = next++;
          const f = m.pages[i].text;
          if (f) out[i] = await fetchBundleJson<PageText>(m.key, f).catch(() => null);
        }
      };
      await Promise.all(Array.from({ length: 6 }, worker));
      return out;
    })();
    p.catch(() => cache.delete(m.key));
    cache.set(m.key, p);
  }
  return p;
}

export function gameFind(m: BundleManifest | null | undefined): GameFind | undefined {
  if (!m || !m.pages.some((p) => p.text)) return undefined;
  return {
    async search(q) {
      const ql = q.replace(/\s+/g, ' ').trim().toLowerCase();
      if (ql.length < 2) return [];
      const all = await texts(m);
      const hits: FindHit[] = [];
      all.forEach((t, pi) => {
        if (!t || hits.length >= LIMIT) return;
        const { w, h } = m.pages[pi];
        const fr = (b: number[]): Frac => [b[0] / w, b[1] / h, b[2] / w, b[3] / h];
        const lineText = new Map(t.lines.map((l) => [l.b.join(','), l.t]));
        for (const para of t.paras) {
          const src = para.src.replace(/\s/g, ' '); // same length: the indices stay the source's
          const low = src.toLowerCase();
          // where each of its lines starts in the paragraph (lines joined by one space), to frame the match's line
          const starts: number[] = [];
          let acc = 0;
          const known = para.lb.every((b) => { const s = lineText.get(b.join(',')); if (s == null) return false; starts.push(acc); acc += s.length + 1; return true; });
          for (let at = low.indexOf(ql); at >= 0 && hits.length < LIMIT; at = low.indexOf(ql, at + ql.length)) {
            let k = -1;
            if (known && para.lb.length > 1) starts.forEach((s, i) => { if (s <= at) k = i; });
            const box = k >= 0 ? para.lb[k] : para.b;
            const b0 = Math.max(0, at - CTX);
            const a1 = Math.min(src.length, at + ql.length + CTX);
            hits.push({
              page: pi, box: fr(box),
              before: (b0 > 0 ? '…' : '') + src.slice(b0, at).trimStart(),
              match: src.slice(at, at + ql.length),
              after: src.slice(at + ql.length, a1).trimEnd() + (a1 < src.length ? '…' : ''),
            });
          }
          if (hits.length >= LIMIT) break;
        }
      });
      return hits;
    },
  };
}
export const FIND_LIMIT = LIMIT;
