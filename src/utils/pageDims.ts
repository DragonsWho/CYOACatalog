// Page sizes of a static game before its pictures load, so every page can hold its exact place from the start (the
// chapter bar, "Go to", jumps and the comments link need the real height of the whole game).
// Sources, first that has them all: the record's cyoa_pages_meta.dims (file name → [w, h]; Harvester
// tools/pages_meta fills it), this browser's cache, the first bytes of each page – a WebP / PNG / GIF header holds
// width and height in ~32 bytes of a ~4 MB page (a JPEG's frame header can sit after EXIF: up to 64 KB). File names
// are content-hashed, so a size never changes for a name.

import { useEffect, useState } from 'react';

export type Dims = [number, number];
export interface PagesMeta { v?: number; dims?: Record<string, Dims>; chapters?: { t: string; f: string; y: number }[] }

const str = (b: Uint8Array, a: number, z: number) => String.fromCharCode(...b.subarray(a, z));
const le16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const le24 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const be16 = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const be32 = (b: Uint8Array, i: number) => ((b[i] << 24) >>> 0) + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]);

// null: not enough bytes or not a picture we know; 'jpeg': a JPEG whose frame header is further in
export function parseDims(b: Uint8Array): Dims | null | 'jpeg' {
  if (b.length >= 30 && str(b, 0, 4) === 'RIFF' && str(b, 8, 12) === 'WEBP') {
    const k = str(b, 12, 16);
    if (k === 'VP8L') {
      const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
      return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
    }
    if (k === 'VP8 ') return [le16(b, 26) & 0x3fff, le16(b, 28) & 0x3fff];
    if (k === 'VP8X') return [le24(b, 24) + 1, le24(b, 27) + 1];
    return null;
  }
  if (b.length >= 24 && b[0] === 0x89 && str(b, 1, 4) === 'PNG') return [be32(b, 16), be32(b, 20)];
  if (b.length >= 10 && str(b, 0, 4) === 'GIF8') return [le16(b, 6), le16(b, 8)];
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    // segments up to a start-of-frame (C0–CF without C4 DHT, C8, CC DAC): [FF Cn][len][precision][h][w]
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [be16(b, i + 7), be16(b, i + 5)];
      i += 2 + be16(b, i + 2);
    }
    return 'jpeg';
  }
  return null;
}

// the first n bytes of a file: a Range request, cut short if the server sends the whole file anyway
async function headOf(url: string, n: number): Promise<Uint8Array> {
  const ac = new AbortController();
  const res = await fetch(url, { headers: { Range: `bytes=0-${n - 1}` }, signal: ac.signal });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const rd = res.body.getReader();
  const out = new Uint8Array(n);
  let got = 0;
  try {
    while (got < n) {
      const { done, value } = await rd.read();
      if (done || !value) break;
      out.set(value.subarray(0, n - got), got);
      got += Math.min(value.length, n - got);
    }
  } finally {
    try { ac.abort(); } catch { /* already over */ }
  }
  return out.subarray(0, got);
}

async function dimsOf(url: string): Promise<Dims | null> {
  const first = parseDims(await headOf(url, 32));
  if (first !== 'jpeg') return first;
  const more = parseDims(await headOf(url, 65536));
  return more === 'jpeg' ? null : more;
}

// ---------------------------------------------------------------- this browser's cache

const STORE_NAME = 'cafe.pdims.v1';
const MAX = 4000; // names; ~70 bytes each
let mem: Record<string, Dims> | null = null;
function cache(): Record<string, Dims> {
  if (mem) return mem;
  try { const v = JSON.parse(localStorage.getItem(STORE_NAME) ?? '{}'); mem = v && typeof v === 'object' ? v : {}; } catch { mem = {}; }
  return mem!;
}
function remember(add: Record<string, Dims>) {
  const c = { ...cache(), ...add };
  const names = Object.keys(c);
  const keep = names.length > MAX ? Object.fromEntries(names.slice(names.length - MAX / 2).map((k) => [k, c[k]])) : c;
  mem = keep;
  try { localStorage.setItem(STORE_NAME, JSON.stringify(keep)); } catch { /* full or off: the session keeps them */ }
}

const ok = (d: unknown): d is Dims => Array.isArray(d) && d.length === 2 && d.every((x) => Number.isFinite(x) && x > 0 && x < 100000);

// all sizes or null (one page unknown = the page keeps its old way of loading)
export async function loadPageDims(files: string[], urlOf: (f: string) => string, meta?: PagesMeta | null): Promise<Dims[] | null> {
  const known: Record<string, Dims> = {};
  for (const f of files) {
    const m = meta?.dims?.[f];
    const c = cache()[f];
    if (ok(m)) known[f] = m;
    else if (ok(c)) known[f] = c;
  }
  const missing = files.filter((f) => !known[f]);
  if (missing.length) {
    const found: Record<string, Dims> = {};
    let i = 0;
    let failed = false;
    const worker = async () => {
      while (i < missing.length && !failed) {
        const f = missing[i++];
        try {
          const d = await dimsOf(urlOf(f));
          if (ok(d)) found[f] = d; else failed = true;
        } catch { failed = true; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, missing.length) }, worker));
    if (Object.keys(found).length) remember(found);
    if (failed) return null;
    Object.assign(known, found);
  }
  return files.map((f) => known[f]);
}

// the hook: undefined while it is being found out, null when a page can't be read (or off)
export function usePageDims(files: string[] | undefined, urlOf: (f: string) => string, meta: PagesMeta | null | undefined, on: boolean): Dims[] | null | undefined {
  const [dims, setDims] = useState<{ key: string; d: Dims[] | null } | null>(null);
  const key = on && files?.length ? files.join('|') : '';
  useEffect(() => {
    if (!key || !files) return undefined;
    let off = false;
    loadPageDims(files, urlOf, meta).then((d) => { if (!off) setDims({ key, d }); }).catch(() => { if (!off) setDims({ key, d: null }); });
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!key) return null;
  return dims && dims.key === key ? dims.d : undefined;
}
