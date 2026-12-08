// The game lab's reading state for one static game: its viewer v2 bundle (if built for this game id and page-for-page
// the same set), the chosen translation, whether it is shown, fast (bundle) or original pages. No-op outside the lab.

import { useEffect, useMemo, useState } from 'react';
import { BundleManifest, fetchManifest, guessLang } from '../StaticViewer/bundle';
import { useGameLab, useInGameLab } from './flags';
import type { Game } from '../../pocketbase/pocketbase';

const lsKeyLang = (id: string) => `gl.lang.${id}`;
// "Text" mode is the reader's habit (they read through a browser translator), not one game's: kept for all games
const LS_PLAIN = 'gl.plainText';
const readPlain = () => { try { return localStorage.getItem(LS_PLAIN) === '1'; } catch { return false; } };

export interface BundleView {
  manifest: BundleManifest;
  lang: string | null;   // the overlay's language; null = the original
  text: boolean;         // the invisible text layer (find / select / copy)
  peek: boolean;         // hover over a translated block shows the original under it
  plain: boolean;        // "Text" mode: the page's own text drawn visibly (select / copy / browser translation)
}

export interface LabReading {
  manifest: BundleManifest | null;    // the bundle, when this game has one
  view: BundleView | null;            // what GameContent draws from the bundle (null = the old pictures)
  dims: [number, number][] | null;    // exact page sizes from the bundle
  lang: string | null; setLang: (l: string | null) => void;
  shown: boolean; setShown: (v: boolean) => void;   // translation on screen, or the original for a moment
  hasText: boolean;                                  // the bundle has a text layer (some page was read)
  plain: boolean; setPlain: (v: boolean) => void;    // "Text" mode (only without a translation)
  fast: boolean; setFast: (v: boolean) => void;     // bundle pages vs the original files
  suggestLang: string | null;                        // autoLang: the browser's language is among the translations
  dismissSuggest: () => void;
}

export function useLabBundle(game: Game | null | undefined): LabReading {
  const inLab = useInGameLab();
  const gl = useGameLab();
  const [manifest, setManifest] = useState<BundleManifest | null>(null);
  const [lang, setLangRaw] = useState<string | null>(null);
  const [shown, setShown] = useState(true);
  const [fast, setFast] = useState(true);
  const [dismissed, setDismissed] = useState(false);
  const [plainRaw, setPlainRaw] = useState(readPlain);
  const id = game?.id;
  const n = game?.cyoa_pages?.length ?? 0;
  // The bundle is a cut copy of the pages at build time: after an edit (reorder, swap) it is stale even
  // with the same count, so it must match the record page by page.
  const pagesKey = (game?.cyoa_pages ?? []).join('\n');

  useEffect(() => {
    setManifest(null);
    if (!inLab || !id || !n) return undefined;
    let off = false;
    fetchManifest(id).then((m) => {
      if (off || !m || m.pages.map((p) => p.name).join('\n') !== pagesKey) return;
      setManifest(m);
      let saved: string | null = null;
      try { saved = localStorage.getItem(lsKeyLang(id)); } catch { /* private mode */ }
      setLangRaw(saved && m.langs[saved] ? saved : null);
    }).catch(() => {});
    return () => { off = true; };
  }, [inLab, id, n, pagesKey]);

  const setPlain = (v: boolean) => {
    setPlainRaw(v);
    try { if (v) localStorage.setItem(LS_PLAIN, '1'); else localStorage.removeItem(LS_PLAIN); } catch { /* private mode */ }
  };

  const setLang = (l: string | null) => {
    setLangRaw(l);
    if (l) setPlain(false);
    setShown(true);
    try { if (id) { if (l) localStorage.setItem(lsKeyLang(id), l); else localStorage.removeItem(lsKeyLang(id)); } } catch { /* private mode */ }
  };

  const on = !!manifest && gl('bundlePages') && fast;
  const overlayLang = on && gl('overlay') && shown ? lang : null;
  const text = gl('textLayer');
  const peek = gl('peek');
  const hasText = !!manifest?.pages.some((p) => p.text);
  const plain = on && hasText && plainRaw && !lang;
  const view = useMemo<BundleView | null>(() => (on && manifest ? { manifest, lang: overlayLang, text, peek, plain } : null), [on, manifest, overlayLang, text, peek, plain]);
  const dims = useMemo<[number, number][] | null>(() => (on && manifest ? manifest.pages.map((p) => [p.w, p.h]) : null), [on, manifest]);
  const autoLang = gl('autoLang');
  const suggestLang = useMemo(() => {
    if (!manifest || !autoLang || lang || dismissed) return null;
    return guessLang(Object.keys(manifest.langs));
  }, [manifest, autoLang, lang, dismissed]);

  return { manifest, view, dims, lang, setLang, shown, setShown, hasText, plain, setPlain, fast, setFast, suggestLang, dismissSuggest: () => setDismissed(true) };
}
