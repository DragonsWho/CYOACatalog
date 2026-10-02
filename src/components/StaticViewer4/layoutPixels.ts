// Pixel helpers for the layout editor: where to split a box (the emptiest band near its middle)
// and how to fit a box to its content. Same idea as tools/static_bundle/cards.py: "ink" = differs
// from the background colour taken from the box border. Reads the smallest tile tier (same origin).

import { BundlePage, fileUrl } from '../StaticViewer/bundle';

export type PxBox = [number, number, number, number]; // page px

interface Region { ink: Uint8Array; w: number; h: number; box: PxBox; s: number } // s = canvas px per page px

const MAX_SIDE = 420;
const BG_DIST = 40;
const imgCache = new Map<string, Promise<HTMLImageElement>>();

function loadImg(src: string): Promise<HTMLImageElement> {
  let p = imgCache.get(src);
  if (!p) {
    p = new Promise((res, rej) => {
      const im = new Image();
      im.decoding = 'async';
      im.onload = () => res(im);
      im.onerror = () => { imgCache.delete(src); rej(new Error('tile')); };
      im.src = src;
    });
    imgCache.set(src, p);
  }
  return p;
}

async function region(bundleKey: string, page: BundlePage, box: PxBox): Promise<Region | null> {
  const bw = box[2] - box[0];
  const bh = box[3] - box[1];
  if (bw < 4 || bh < 4) return null;
  const s = Math.min(1, MAX_SIDE / Math.max(bw, bh));
  const cw = Math.max(1, Math.round(bw * s));
  const ch = Math.max(1, Math.round(bh * s));
  const cv = document.createElement('canvas');
  cv.width = cw; cv.height = ch;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  let ty = 0;
  for (const t of page.tiles) {
    const y0 = ty; const y1 = ty + t.h; ty = y1;
    if (y1 <= box[1] || y0 >= box[3]) continue;
    const tier = Math.min(...Object.keys(t.src).map(Number));
    const k = tier / page.w; // image px per page px
    const im = await loadImg(fileUrl(bundleKey, t.src[String(tier)]));
    const sy0 = Math.max(box[1], y0); const sy1 = Math.min(box[3], y1);
    ctx.drawImage(im, box[0] * k, (sy0 - y0) * k, bw * k, (sy1 - sy0) * k, 0, (sy0 - box[1]) * s, cw, (sy1 - sy0) * s);
  }
  const px = ctx.getImageData(0, 0, cw, ch).data;
  // background = the most common (quantized) colour on the region border
  const hist = new Map<number, number>();
  const at = (x: number, y: number) => (y * cw + x) * 4;
  const vote = (x: number, y: number) => {
    const i = at(x, y);
    const q = ((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4);
    hist.set(q, (hist.get(q) ?? 0) + 1);
  };
  for (let x = 0; x < cw; x++) { vote(x, 0); vote(x, ch - 1); }
  for (let y = 0; y < ch; y++) { vote(0, y); vote(cw - 1, y); }
  let bq = 0; let bn = -1;
  hist.forEach((n, q) => { if (n > bn) { bn = n; bq = q; } });
  const br = ((bq >> 8) & 15) * 16 + 8; const bg = ((bq >> 4) & 15) * 16 + 8; const bb = (bq & 15) * 16 + 8;
  const ink = new Uint8Array(cw * ch);
  for (let i = 0, j = 0; j < ink.length; i += 4, j++) {
    const d = Math.abs(px[i] - br) + Math.abs(px[i + 1] - bg) + Math.abs(px[i + 2] - bb);
    ink[j] = d > BG_DIST * 1.5 ? 1 : 0;
  }
  return { ink, w: cw, h: ch, box, s };
}

// Share of ink per row (axis 'y') or column ('x').
function profile(r: Region, axis: 'x' | 'y'): Float32Array {
  const n = axis === 'y' ? r.h : r.w;
  const m = axis === 'y' ? r.w : r.h;
  const out = new Float32Array(n);
  for (let y = 0; y < r.h; y++) {
    for (let x = 0; x < r.w; x++) {
      if (r.ink[y * r.w + x]) out[axis === 'y' ? y : x] += 1;
    }
  }
  for (let i = 0; i < n; i++) out[i] /= m;
  return out;
}

// Empty bands (ink below thr) not touching the ends: [start, end) in profile units.
function bands(p: Float32Array, thr: number): [number, number][] {
  const out: [number, number][] = [];
  let st = -1;
  for (let i = 0; i <= p.length; i++) {
    const empty = i < p.length && p[i] <= thr;
    if (empty && st < 0) st = i;
    if (!empty && st >= 0) { if (st > 0 && i < p.length) out.push([st, i]); st = -1; }
  }
  return out;
}

// Split a box into two along an axis ('y' = one above the other). The cut goes through the
// emptiest band, preferring long bands near the middle; no band → straight through the middle.
export async function splitBox(bundleKey: string, page: BundlePage, box: PxBox, axis: 'x' | 'y'): Promise<[PxBox, PxBox]> {
  const lo = axis === 'y' ? box[1] : box[0];
  const hi = axis === 'y' ? box[3] : box[2];
  let cut0 = (lo + hi) / 2; let cut1 = cut0;
  const r = await region(bundleKey, page, box).catch(() => null);
  if (r) {
    const p = profile(r, axis);
    const n = p.length;
    const margin = Math.max(2, Math.round(n * 0.08));
    let best: [number, number] | null = null; let bs = -1;
    // clean gaps first; on art backgrounds fall back to the faintest band
    const minInk = Math.min(...Array.from(p).slice(margin, n - margin));
    for (const thr of [0.01, 0.04, minInk + 0.03]) {
      for (const [a, b] of bands(p, thr)) {
        const c = (a + b) / 2 / n;
        if (c < 0.12 || c > 0.88) continue;
        const sc = (b - a + 1) * (1 - Math.abs(c - 0.5) * 1.4);
        if (sc > bs) { bs = sc; best = [a, b]; }
      }
      if (best) break;
    }
    if (best) {
      cut0 = lo + best[0] / r.s;
      cut1 = lo + best[1] / r.s;
    }
  }
  cut0 = Math.round(cut0); cut1 = Math.round(Math.max(cut0, cut1));
  return axis === 'y'
    ? [[box[0], box[1], box[2], cut0], [box[0], cut1, box[2], box[3]]]
    : [[box[0], box[1], cut0, box[3]], [cut1, box[1], box[2], box[3]]];
}

// Trim empty margins (rows/columns without ink) — "this card, not the gap around it".
export async function fitBox(bundleKey: string, page: BundlePage, box: PxBox): Promise<PxBox> {
  const r = await region(bundleKey, page, box).catch(() => null);
  if (!r) return box;
  const py = profile(r, 'y'); const px = profile(r, 'x');
  const thr = 0.006;
  let t = 0; while (t < py.length - 1 && py[t] <= thr) t++;
  let b = py.length - 1; while (b > t && py[b] <= thr) b--;
  let l = 0; while (l < px.length - 1 && px[l] <= thr) l++;
  let rr = px.length - 1; while (rr > l && px[rr] <= thr) rr--;
  if (b - t < 3 || rr - l < 3) return box;
  const pad = 2;
  return [
    Math.max(box[0], Math.round(box[0] + l / r.s) - pad), Math.max(box[1], Math.round(box[1] + t / r.s) - pad),
    Math.min(box[2], Math.round(box[0] + (rr + 1) / r.s) + pad), Math.min(box[3], Math.round(box[1] + (b + 1) / r.s) + pad),
  ];
}
