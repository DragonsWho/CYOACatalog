// Static viewer v2 data: manifest + lazily fetched per-page JSON (text layer, translations, baked
// moderator edits). Built offline (Harvester tools/static_bundle), served by static_bundle.go:
// /api/static/<key>/manifest.json (stable, purged on change) and /api/static/<key>/f/<name>
// (content-hashed → immutable). Spec: wiki/components/static-viewer-v2-spec.md.

export type Box = [number, number, number, number]; // x0, y0, x1, y1 in ORIGINAL page px

export interface BundleTile {
  h: number; // tile height in original px
  src: Record<string, string>; // tier width → file name
}

export interface BundlePage {
  w: number;
  h: number;
  name: string;
  tiles: BundleTile[];
  thumb: string;
  orig: string; // file name in the bundle, or absolute /api/files/... path
  text?: string;
  cards?: string; // auto-detected card boxes (page px), for choice marks — tools/static_bundle/cards.py
  names?: string; // card names + prices read by an LLM per card box — tools/static_bundle/card_names.py
  markup?: string; // cards of the page (frame, name, prices, rules) from the v3 labelling — tools/static_bundle/markup_layer.py
}

// one item of a page's names file: a choice (name exactly as written, prices) or a section heading; b = page px
export interface CardName { k: 'choice' | 'section'; n: string; c?: [number, string | null][]; b: number[] }

export interface BundleLang {
  files: (string | null)[]; // per page
  by: string;
  reviewed: boolean;
}

export interface BundleManifest {
  v: number;
  key: string;
  game: string | null;
  card?: string;    // a version's bundle: the card it belongs to (key = variant id)
  version?: string; // ...and its version label, for /game/<card>?v=<label>
  title: string;
  srcLang: string;
  source: string;
  pages: BundlePage[];
  langs: Record<string, BundleLang>;
  edits: string | null;
  layout?: string | null; // shared card layout, baked by static_layout.go
  patch?: string | null;  // accepted crowd markup, baked by static_markup.go
}

export interface TextLine { t: string; b: Box }
export interface TextPara {
  id: number;
  src: string;
  b: Box;
  lb: Box[];
  lc: [string, string][];
  bg: string;
  fg: string;
  conf: number;
}
export interface PageText { lines: TextLine[]; paras: TextPara[] }

// Translation of one page: para id → text | null (leave the art alone) | glued paragraph.
export type TrValue = string | null | { t: string; join: number[] };
export type PageTr = Record<string, TrValue>;

// Moderator patch for one paragraph (whitelisted server-side in static_bundle.go). Offsets and box
// are fractions of the page so they survive re-tiling.
export interface OverlayPatch {
  dx?: number;
  dy?: number;
  fs?: number; // font scale
  box?: [number, number, number, number]; // free box (fractions) → text wraps inside it
  text?: string;
  hide?: boolean;
  show?: boolean; // draw even if OCR confidence is low / translation is null
  align?: 'left' | 'center' | 'right';
}
// lang ('*' = every language) → "page.para" → patch
export type BakedEdits = Record<string, Record<string, OverlayPatch>>;

// Fired by the comment thread (📍 chip): {page, b, note} → the viewer scrolls there and opens the note.
export const STATIC_JUMP_EVENT = 'static-viewer:jump';

export const bundleBase = (key: string) => `/api/static/${key}`;

export function fileUrl(key: string, name: string): string {
  return name.startsWith('/') ? name : `${bundleBase(key)}/f/${name}`;
}

const jsonCache = new Map<string, Promise<unknown>>();

// Content-hashed files never change → memoize for the tab's lifetime.
export function fetchBundleJson<T>(key: string, name: string): Promise<T> {
  const url = fileUrl(key, name);
  let p = jsonCache.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return r.json();
    });
    p.catch(() => jsonCache.delete(url));
    jsonCache.set(url, p);
  }
  return p as Promise<T>;
}

export async function fetchManifest(key: string, fresh = false): Promise<BundleManifest | null> {
  const r = await fetch(`${bundleBase(key)}/manifest.json`, fresh ? { cache: 'no-cache' } : undefined);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`manifest ${r.status}`);
  return r.json();
}

// Human names for the language menu (endonyms: the reader looks for their own language).
export const LANG_NAMES: Record<string, string> = {
  en: 'English',
  ko: '한국어',
  ru: '\u0420\u0443\u0441\u0441\u043a\u0438\u0439', // Russian
  de: 'Deutsch',
  'pt-BR': 'Português (BR)',
  pt: 'Português',
  es: 'Español',
  fr: 'Français',
  'zh-Hans': '简体中文',
  zh: '中文',
  ja: '日本語',
  pl: 'Polski',
  it: 'Italiano',
  nl: 'Nederlands',
  tr: 'Türkçe',
  uk: '\u0423\u043a\u0440\u0430\u0457\u043d\u0441\u044c\u043a\u0430', // Ukrainian
};

// Menu order = the author's priority (spec §7), unknown languages after.
export const LANG_ORDER = ['en', 'ko', 'ru', 'de', 'pt-BR', 'es', 'fr', 'zh-Hans', 'ja', 'pl'];

export function sortLangs(langs: string[]): string[] {
  const rank = (l: string) => {
    const i = LANG_ORDER.indexOf(l);
    return i < 0 ? 100 : i;
  };
  return [...langs].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

// Best match of the browser's languages among the available translations (null = original).
export function guessLang(available: string[]): string | null {
  const prefs = typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : [];
  for (const p of prefs) {
    const lc = p.toLowerCase();
    const exact = available.find((a) => a.toLowerCase() === lc);
    if (exact) return exact;
    const base = lc.split('-')[0];
    if (base === 'en') return null;
    const loose = available.find((a) => a.toLowerCase().split('-')[0] === base);
    if (loose) return loose;
  }
  return null;
}
