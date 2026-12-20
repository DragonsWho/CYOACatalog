// Width/height of a picked image from its header bytes – no decode. createImageBitmap on every page
// just to read its height decoded the whole static into memory (and the bitmaps were never closed).

import { parseDims, type Dims } from '../../../utils/pageDims';

const cache = new WeakMap<Blob, Promise<Dims | null>>();

async function read(file: Blob): Promise<Dims | null> {
  for (const n of [65536, 1 << 20]) {
    const d = parseDims(new Uint8Array(await file.slice(0, n).arrayBuffer()));
    if (Array.isArray(d)) return d;
    if (d === null || file.size <= n) break;
  }
  try {
    const bmp = await createImageBitmap(file);
    const dims: Dims = [bmp.width, bmp.height];
    bmp.close();
    return dims;
  } catch {
    return null;
  }
}

export function fileDims(file: Blob): Promise<Dims | null> {
  let p = cache.get(file);
  if (!p) {
    p = read(file);
    cache.set(file, p);
  }
  return p;
}
