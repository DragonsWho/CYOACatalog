// Turns one uploaded CYOA page into what the catalog stores. Runs inside pageWorker (or inline when
// workers are unavailable). Pages stay LOSSLESS: CYOA pages carry small text.
//  - JPEG / WebP / AVIF: kept byte for byte (a lossless WebP of a JPEG is ~3× bigger: measured on 61
//    pipeline pages, 0.19 GB → 0.59 GB).
//  - PNG / BMP / single-frame GIF / other: lossless WebP, unless that comes out bigger (PNG pages
//    shrink to ~0.7×, palette GIFs far more).
//  - Animated GIF: kept as is – a lossless WebP here would freeze it on the first frame.
//  - Taller than WebP's 16383 px: cut into equal parts, each a lossless WebP.
// Every part also gets a small blurry WebP preview, shown while the page streams in.

import { encode } from '@jsquash/webp';

export const PAGE_MAX_SIDE = 16383;
const PREVIEW_W = 480;
const PREVIEW_Q = 35;
const KEEP_AS_IS = /^image\/(jpeg|webp|avif)$/;

// Frames in a GIF (stops counting at 2): walks the block structure, no decode.
export function gifFrameCount(b: Uint8Array): number {
  if (b.length < 13 || b[0] !== 0x47 || b[1] !== 0x49 || b[2] !== 0x46) return 0;
  let i = 13;
  if (b[10] & 0x80) i += 3 * (2 << (b[10] & 7));
  let frames = 0;
  const skipSubBlocks = () => { while (i < b.length && b[i] !== 0) i += b[i] + 1; i++; };
  while (i < b.length) {
    const t = b[i];
    if (t === 0x21) { i += 2; skipSubBlocks(); }
    else if (t === 0x2c) {
      if (++frames > 1) return frames;
      const packed = b[i + 9];
      i += 10;
      if (packed & 0x80) i += 3 * (2 << (packed & 7));
      i++; // LZW minimum code size
      skipSubBlocks();
    } else break; // 0x3B trailer or garbage
  }
  return frames;
}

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
    const animated = file.type === 'image/gif' && gifFrameCount(new Uint8Array(await file.arrayBuffer())) > 1;
    if (!KEEP_AS_IS.test(file.type) && !animated) {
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
