// "Build card" PNG: the picked cards cropped out of the bundle tiles, in a grid, plus totals.
// That is how CYOA builds get posted (reddit, /tg/, Discord) — today people glue crops by hand.
// Tiles are same-origin (/api/static/...), so the canvas is not tainted.

import { BundleManifest, fileUrl } from '../StaticViewer/bundle';
import type { RunState } from './store';
import { fmt, signed } from './store';

const W = 1080;
const PAD = 32;
const GAP = 18;
const COLS = 2;
const MAX_CROP_H = 520;

const imgCache = new Map<string, Promise<HTMLImageElement>>();
function loadImg(src: string): Promise<HTMLImageElement> {
  let p = imgCache.get(src);
  if (!p) {
    p = new Promise((res, rej) => {
      const i = new Image();
      i.decoding = 'async';
      i.onload = () => res(i);
      i.onerror = () => rej(new Error(`image ${src}`));
      i.src = src;
    });
    imgCache.set(src, p);
  }
  return p;
}

// Crop [x0,y0,x1,y1] (page fractions) of a page into a canvas of width `outW`.
async function crop(m: BundleManifest, pageIdx: number, b: number[], outW: number): Promise<HTMLCanvasElement | null> {
  const page = m.pages[pageIdx];
  if (!page) return null;
  const x0 = b[0] * page.w; const y0 = b[1] * page.h; const x1 = b[2] * page.w; const y1 = b[3] * page.h;
  const scale = Math.min(outW / (x1 - x0), MAX_CROP_H / (y1 - y0));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round((x1 - x0) * scale));
  c.height = Math.max(1, Math.round((y1 - y0) * scale));
  const g = c.getContext('2d')!;
  let top = 0;
  for (const t of page.tiles) {
    const tTop = top; const tBot = top + t.h;
    top = tBot;
    if (tBot <= y0 || tTop >= y1) continue;
    const tier = Math.max(...Object.keys(t.src).map(Number));
    const img = await loadImg(fileUrl(m.key, t.src[String(tier)]));
    const s = img.naturalWidth / page.w; // tile px per page px
    const sy0 = Math.max(y0, tTop); const sy1 = Math.min(y1, tBot);
    g.drawImage(img, x0 * s, (sy0 - tTop) * s, (x1 - x0) * s, (sy1 - sy0) * s, 0, (sy0 - y0) * scale, (x1 - x0) * scale, (sy1 - sy0) * scale);
  }
  return c;
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function ellipsize(g: CanvasRenderingContext2D, s: string, w: number) {
  if (g.measureText(s).width <= w) return s;
  let t = s;
  while (t.length > 1 && g.measureText(`${t}…`).width > w) t = t.slice(0, -1);
  return `${t}…`;
}

export async function renderBuildCard(m: BundleManifest, st: RunState, title: string, link: string): Promise<Blob> {
  const colW = (W - PAD * 2 - GAP * (COLS - 1)) / COLS;
  const crops = await Promise.all(st.picks.map((p) => crop(m, p.page, p.b, colW).catch(() => null)));
  const items = st.picks.map((p, i) => ({ p, c: crops[i] })).filter((x) => x.c) as { p: RunState['picks'][number]; c: HTMLCanvasElement }[];
  const LABEL_H = 34;
  // masonry: each crop goes to the shorter column
  const colY = Array(COLS).fill(0);
  const placed = items.map((it) => {
    const col = colY[0] <= colY[1] ? 0 : 1;
    const y = colY[col];
    colY[col] += it.c.height + LABEL_H + GAP;
    return { ...it, x: PAD + col * (colW + GAP), y };
  });
  const HEAD = 150;
  const FOOT = 70;
  const H = HEAD + Math.max(...colY, 40) + FOOT;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#14161b'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#e9edf3'; g.font = '700 40px system-ui, sans-serif';
  g.fillText(ellipsize(g, title, W - PAD * 2), PAD, 62);
  g.fillStyle = '#8b93a1'; g.font = '500 24px system-ui, sans-serif';
  g.fillText(ellipsize(g, `${st.run.name} · ${st.picks.length} choices`, W - PAD * 2), PAD, 98);
  // totals as pills
  let px = PAD;
  g.font = '700 22px system-ui, sans-serif';
  for (const c of st.currencies) {
    const t = `${c.name} ${fmt(c.value)}/${fmt(c.start)}`;
    const w = g.measureText(t).width + 26;
    if (px + w > W - PAD) break;
    g.fillStyle = c.value < 0 ? '#5a1d24' : '#1f3a2c'; roundRect(g, px, 112, w, 32, 16); g.fill();
    g.fillStyle = c.value < 0 ? '#ff8a96' : '#7ee2a8'; g.fillText(t, px + 13, 136);
    px += w + 10;
  }
  for (const it of placed) {
    const y = HEAD + it.y;
    g.save(); roundRect(g, it.x, y, it.c.width, it.c.height, 10); g.clip();
    g.drawImage(it.c, it.x, y); g.restore();
    g.strokeStyle = '#3ddc84'; g.lineWidth = 3; roundRect(g, it.x, y, it.c.width, it.c.height, 10); g.stroke();
    g.fillStyle = '#e9edf3'; g.font = '600 20px system-ui, sans-serif';
    const cost = it.p.costs.map((c) => `${signed(c.delta)} ${st.currencies.find((x) => x.id === c.cur)?.name ?? ''}`.trim()).join(', ');
    g.fillText(ellipsize(g, `${it.p.label || 'Choice'}${cost ? ` · ${cost}` : ''}`, colW), it.x, y + it.c.height + 25);
  }
  g.fillStyle = '#8b93a1'; g.font = '500 22px system-ui, sans-serif';
  g.fillText(ellipsize(g, link, W - PAD * 2 - 160), PAD, H - 28);
  g.fillStyle = '#e9edf3'; g.font = '800 26px system-ui, sans-serif';
  const brand = 'cyoa.cafe';
  g.fillText(brand, W - PAD - g.measureText(brand).width, H - 28);
  return new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('toBlob'))), 'image/png'));
}
