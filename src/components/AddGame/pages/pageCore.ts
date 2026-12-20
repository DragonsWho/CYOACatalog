// Turns one uploaded CYOA page into what the catalog stores. Runs inside pageWorker (or inline when
// workers are unavailable). Pages stay LOSSLESS: CYOA pages carry small text.
//  - JPEG / WebP / AVIF / GIF: kept byte for byte (re-encoding a JPEG losslessly only makes it 2–4×
//    bigger; GIF may be animated).
//  - PNG / BMP / other: lossless WebP, unless that comes out bigger than the original.
//  - Taller than WebP's 16383 px: cut into equal parts, each a lossless WebP.
// Every part also gets a small blurry WebP preview, shown while the page streams in.

import { encode } from '@jsquash/webp';

export const PAGE_MAX_SIDE = 16383;
const PREVIEW_W = 480;
const PREVIEW_Q = 35;
const KEEP_AS_IS = /^image\/(jpeg|webp|avif|gif)$/;

export interface PagePart {
  page: Blob;
  converted: boolean; // false: `page` is the uploaded file itself
  preview: Blob | null;
  width: number;
  height: number;
}

async function encodeLossless(canvas: OffscreenCanvas, ctx: OffscreenCanvasRenderingContext2D): Promise<Blob> {
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const buf = await encode(data, { lossless: 1 });
  return new Blob([buf], { type: 'image/webp' });
}

async function makePreview(bitmap: ImageBitmap, sy: number, sh: number): Promise<Blob | null> {
  try {
    const pw = Math.min(PREVIEW_W, bitmap.width);
    const ph = Math.max(1, Math.round((pw * sh) / bitmap.width));
    const c = new OffscreenCanvas(pw, ph);
    const ctx = c.getContext('2d', { alpha: false });
    if (!ctx) return null;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, sy, bitmap.width, sh, 0, 0, pw, ph);
    const buf = await encode(ctx.getImageData(0, 0, pw, ph), { quality: PREVIEW_Q, lossless: 0 });
    return new Blob([buf], { type: 'image/webp' });
  } catch {
    return null;
  }
}

export async function processPageCore(file: Blob, opts: { split: boolean }): Promise<PagePart[]> {
  const bitmap = await createImageBitmap(file);
  try {
    const { width, height } = bitmap;
    if (width > PAGE_MAX_SIDE) throw new Error(`The page is ${width} px wide – the most a page can be is ${PAGE_MAX_SIDE} px.`);

    if (height > PAGE_MAX_SIDE) {
      if (!opts.split) throw new Error(`The page is ${height} px tall – split it first.`);
      const n = Math.ceil(height / PAGE_MAX_SIDE);
      const step = Math.ceil(height / n);
      const parts: PagePart[] = [];
      for (let y = 0; y < height; y += step) {
        const h = Math.min(step, height - y);
        const c = new OffscreenCanvas(width, h);
        const ctx = c.getContext('2d');
        if (!ctx) throw new Error('No 2D canvas');
        ctx.drawImage(bitmap, 0, y, width, h, 0, 0, width, h);
        parts.push({ page: await encodeLossless(c, ctx), converted: true, preview: await makePreview(bitmap, y, h), width, height: h });
      }
      return parts;
    }

    let page: Blob = file;
    let converted = false;
    if (!KEEP_AS_IS.test(file.type)) {
      const c = new OffscreenCanvas(width, height);
      const ctx = c.getContext('2d');
      if (!ctx) throw new Error('No 2D canvas');
      ctx.drawImage(bitmap, 0, 0);
      const webp = await encodeLossless(c, ctx);
      if (webp.size < file.size) {
        page = webp;
        converted = true;
      }
    }
    return [{ page, converted, preview: await makePreview(bitmap, 0, height), width, height }];
  } finally {
    bitmap.close();
  }
}
