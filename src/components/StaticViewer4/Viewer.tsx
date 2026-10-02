// Static viewer, lab4 iteration (/static-lab4). Same bundle and page layers as v1 (StaticViewer/),
// the phone-first shell of lab2/lab3, and:
// - one tracker screen: counters, the run journal (choices, dice, notes, changes — each can carry a
//   comment), the die and a note field. The run copies as one text;
// - choice marks by the bundle's card layout (cards.py): tap a card, or a priced option inside it;
//   every price on it is counted, a new currency gets its own counter;
// - a mark's box can be fixed by hand (corner handles snapping to the card outlines).
// Bundle v2: tiles up to 1920 wide; the whole original only where the screen needs more pixels,
// never on touch devices.

import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Drawer, FormControlLabel, MenuItem, Select, ToggleButton,
  ToggleButtonGroup, Typography, useMediaQuery,
} from '@mui/material';
import TranslateIcon from '@mui/icons-material/Translate';

import { AuthContext } from '../../pocketbase/pocketbase';
import {
  BakedEdits, BundleManifest, BundlePage, fetchBundleJson, fetchManifest, guessLang, LANG_NAMES, OverlayPatch, sortLangs, STATIC_JUMP_EVENT,
} from '../StaticViewer/bundle';
import type { OverlayPara } from '../StaticViewer/overlay';
import { createNote, deleteNote, fetchNotes, NoteAnchor, PageNote } from '../StaticViewer/notes';
import type { PageHighlight, ViewMode } from '../StaticViewer/StaticPage';
import {
  DownloadDialog, EditorPanel, lsGet, lsSet, NewNoteDialog, NoteCard, NotesRail, PageNavDialog, RAIL_W, SearchDialog,
} from '../StaticViewer/StaticViewer';
import StaticPage, { PickAction, tileTierW } from './StaticPage';
import Dock, { quietDock } from './Dock';
import Tracker, { TrackerInset } from './Tracker';
import { MoreSheet, SettingsDialog } from './Settings';
import { buzz, TrackerLayout, useViewerPrefs } from './prefs';
import { useTrackerGesture } from './gestures';
import { chargeText, fmt, PickEntry, useTrackerState } from './tracker';
import type { Box4 } from './picks';
import { LayoutBar, LayoutTool } from './LayoutEditor';
import { useLayout } from './layout';
import { fitBox, PxBox, splitBox } from './layoutPixels';
import type { LayoutCtl } from './StaticPage';
import PickToast, { PickToastMsg } from './PickToast';

const PAGE_STEP = 20;
const COLUMN_MAX = 1200;
const NO_NOTES: PageNote[] = [];
const NO_PICKS: PickEntry[] = [];
const FOCUS_Z = 1130; // over the AppBar (1100), under dock (1140) / tracker (1150) / dialogs (1300)
const MODES: ViewMode[] = ['fit', 'wide', 'orig'];
const NO_INSET: TrackerInset = { bottom: 0, side: null, width: 0 };

function anyModalOpen() {
  return !!document.querySelector('.MuiModal-root:not(.MuiModal-hidden)');
}

interface Props {
  bundleKey: string;
  gameId?: string | null;
  commentsAnchorId?: string;
  initialLang?: string | null;
}

export default function StaticViewer4({ bundleKey, gameId: gameIdProp, commentsAnchorId, initialLang }: Props) {
  const { user, isModerator } = useContext(AuthContext);
  const prefs = useViewerPrefs();
  const [manifest, setManifest] = useState<BundleManifest | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [edits, setEdits] = useState<BakedEdits>({});
  // own key: v1 shares 'sv.mode' and its 'orig' means something else on phones
  const [mode, setMode] = useState<ViewMode>(() => {
    const m = lsGet('sv4.mode') as ViewMode;
    return MODES.includes(m) ? m : 'fit';
  });
  const [lang, setLang] = useState<string | null>(null);
  const [peek, setPeek] = useState(() => lsGet('sv.peek') !== '0');
  const [shown, setShown] = useState(PAGE_STEP);
  const [current, setCurrent] = useState(0);
  const [navOpen, setNavOpen] = useState(false);
  const [dlOpen, setDlOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [trackerOpen, setTrackerOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [toast, setToast] = useState<PickToastMsg | null>(null);
  const [inset, setInset] = useState<TrackerInset>(NO_INSET);
  const [focus, setFocus] = useState(false);
  const [resumeAt, setResumeAt] = useState<number | null>(null);
  const [highlight, setHighlight] = useState<PageHighlight | null>(null);
  const [notes, setNotes] = useState<PageNote[]>([]);
  const [notesSupported, setNotesSupported] = useState(false);
  const [notesVisible, setNotesVisible] = useState(() => lsGet('sv.notes') !== '0');
  const [activeNote, setActiveNote] = useState<string | null>(null);
  const [drawingNote, setDrawingNote] = useState(false);
  const [pendingNote, setPendingNote] = useState<NoteAnchor | null>(null);
  const [editing, setEditing] = useState(false);
  const [suggestOff, setSuggestOff] = useState(false);
  const [selected, setSelected] = useState<{ key: string; para?: OverlayPara } | null>(null);
  const [drafts, setDrafts] = useState<Record<string, OverlayPatch>>({});
  const [patchVersion, setPatchVersion] = useState(0);
  const [columnW, setColumnW] = useState(0);
  const canHover = useMediaQuery('(hover: hover)');
  const coarse = useMediaQuery('(pointer: coarse)');
  const landscape = useMediaQuery('(orientation: landscape)');
  const [vw, setVw] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1200));
  const [columnEl, setColumn] = useState<HTMLDivElement | null>(null);
  const focusRef = useRef<HTMLDivElement>(null);
  const pageEls = useRef<Map<number, HTMLDivElement>>(new Map());
  const pendingJump = useRef<{ page: number; y: number } | null>(null);
  const currentRef = useRef(0);
  currentRef.current = current;
  const [scroller, setScroller] = useState<HTMLElement | Window | null>(null);

  // ---- load ----
  useEffect(() => {
    let off = false;
    setManifest(undefined);
    setError(null);
    fetchManifest(bundleKey)
      .then((m) => {
        if (off) return;
        setManifest(m);
        if (!m) return;
        const pick = initialLang ?? lsGet('sv.lang');
        setLang(pick && Object.keys(m.langs).includes(pick) ? pick : null);
        const pos = Number(lsGet(`sv4.pos.${bundleKey}`));
        if (pos > 0 && pos < m.pages.length) setResumeAt(pos);
      })
      .catch((e) => !off && setError(String(e)));
    return () => { off = true; };
  }, [bundleKey, initialLang]);

  useEffect(() => {
    if (!manifest?.edits) { setEdits({}); return undefined; }
    let off = false;
    fetchBundleJson<BakedEdits>(bundleKey, manifest.edits).then((e) => !off && setEdits(e)).catch(() => !off && setEdits({}));
    return () => { off = true; };
  }, [bundleKey, manifest?.edits]);

  const gameId = gameIdProp ?? manifest?.game ?? null;
  // null until the manifest says which game this is — no stray "Points: 0" under the bundle key
  const st = useTrackerState(manifest ? gameId ?? bundleKey : null);
  const picksByPage = useMemo(() => {
    const m = new Map<number, PickEntry[]>();
    for (const k of st.log) {
      if (k.kind !== 'pick') continue;
      const a = m.get(k.page);
      if (a) a.push(k); else m.set(k.page, [k]);
    }
    return m;
  }, [st.log]);
  const picksCount = useMemo(() => st.log.filter((e) => e.kind === 'pick').length, [st.log]);
  const { addPick, removeEntry, patchEntry } = st;
  const applyCosts = prefs.pickApply;
  const onPickToggle = useCallback((a: PickAction) => {
    if ('remove' in a) {
      removeEntry(a.remove);
      buzz(8);
      setToast({ kind: 'removed', at: Date.now() });
      return;
    }
    const { entry, counters } = addPick(a.add.page, a.add.b, a.add.label, a.add.costs, applyCosts);
    buzz(14);
    const detail = entry.charges.filter((c) => c.delta).map((c) => {
      const row = counters.find((x) => x.id === c.counterId);
      return row ? `${chargeText(c, counters)} → ${fmt(row.value)}` : chargeText(c, counters);
    }).join(', ');
    setToast({ kind: 'added', at: Date.now(), pickId: entry.id, label: entry.label, detail: detail || (a.add.costs.length ? 'free' : 'no price found') });
  }, [addPick, removeEntry, applyCosts]);
  // hand fix of a mark's box (from the journal): the tracker steps aside, handles on the page
  const [adjusting, setAdjusting] = useState<string | null>(null);
  const onAdjustBox = useCallback((id: string, b: Box4) => patchEntry(id, { b }), [patchEntry]);

  // ---- shared card layout editor (layout.ts, LayoutEditor.tsx) ----
  const [layoutEdit, setLayoutEdit] = useState(false);
  const [lTool, setLTool] = useState<LayoutTool>('select');
  const [lSel, setLSel] = useState<{ page: number; i: number } | null>(null);
  const [lBusy, setLBusy] = useState(false);
  const lay = useLayout(bundleKey, manifest?.layout, layoutEdit, !!user);
  const layRef = useRef(lay);
  layRef.current = lay;
  const lSelRef = useRef(lSel);
  lSelRef.current = lSel;
  const lToolRef = useRef(lTool);
  lToolRef.current = lTool;
  const hint = useCallback((text: string) => setToast({ kind: 'hint', at: Date.now(), text }), []);
  const addBox = useCallback((page: number, b: PxBox) => {
    const cur = layRef.current.current(page);
    layRef.current.change(page, [...cur, b]);
    setLSel({ page, i: cur.length });
    setLTool('select');
  }, []);
  const onLayoutTap = useCallback((page: number, x: number, y: number, hit: number) => {
    const L = layRef.current;
    const tool = lToolRef.current;
    const sel = lSelRef.current;
    if (tool === 'add') {
      const pg = manifest?.pages[page];
      if (!pg) return;
      const bw = Math.round(pg.w * 0.3); const bh = Math.round(Math.min(pg.h * 0.5, bw * 0.8));
      const x0 = Math.round(Math.min(pg.w - bw, Math.max(0, x - bw / 2))); const y0 = Math.round(Math.min(pg.h - bh, Math.max(0, y - bh / 2)));
      addBox(page, [x0, y0, x0 + bw, y0 + bh]);
      return;
    }
    if (tool === 'merge' && sel) {
      if (sel.page !== page || hit < 0 || hit === sel.i) { hint('Tap another box on the same page to merge with.'); return; }
      const cur = L.current(page);
      const a = cur[sel.i]; const b = cur[hit];
      const u: PxBox = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
      const next = cur.filter((_, j) => j !== sel.i && j !== hit);
      L.change(page, [...next, u]);
      setLSel({ page, i: next.length });
      setLTool('select');
      return;
    }
    setLSel(hit >= 0 ? { page, i: hit } : null);
  }, [manifest, addBox, hint]);
  const onLayoutGrab = useCallback((page: number) => layRef.current.snapshot(page), []);
  const onLayoutMove = useCallback((page: number, i: number, b: PxBox) => {
    const cur = layRef.current.current(page);
    layRef.current.change(page, cur.map((x, j) => (j === i ? b : x)), false);
  }, []);
  const layoutCtl = useMemo<LayoutCtl | null>(() => (layoutEdit ? {
    tool: lTool, sel: lSel, onTap: onLayoutTap, onDraw: addBox, onGrab: onLayoutGrab, onMove: onLayoutMove, onAuto: lay.reportAuto,
  } : null), [layoutEdit, lTool, lSel, onLayoutTap, addBox, onLayoutGrab, onLayoutMove, lay.reportAuto]);
  const layoutBoxes = lay.boxesFor;
  const onSplit = useCallback(async (axis: 'x' | 'y') => {
    const sel = lSelRef.current;
    if (!sel || !manifest) return;
    setLBusy(true);
    try {
      const cur = layRef.current.current(sel.page);
      const [a, b] = await splitBox(bundleKey, manifest.pages[sel.page], cur[sel.i], axis);
      const next = [...cur.slice(0, sel.i), a, b, ...cur.slice(sel.i + 1)];
      layRef.current.change(sel.page, next);
      setLSel({ page: sel.page, i: sel.i });
    } finally { setLBusy(false); }
  }, [bundleKey, manifest]);
  const onFit = useCallback(async () => {
    const sel = lSelRef.current;
    if (!sel || !manifest) return;
    setLBusy(true);
    try {
      const cur = layRef.current.current(sel.page);
      const f = await fitBox(bundleKey, manifest.pages[sel.page], cur[sel.i]);
      if (f.some((v, j) => v !== cur[sel.i][j])) layRef.current.change(sel.page, cur.map((x, j) => (j === sel.i ? f : x)));
      else hint('Nothing to trim: the box already hugs its content.');
    } finally { setLBusy(false); }
  }, [bundleKey, manifest, hint]);
  const onLayoutDelete = useCallback(() => {
    const sel = lSelRef.current;
    if (!sel) return;
    const cur = layRef.current.current(sel.page);
    layRef.current.change(sel.page, cur.filter((_, j) => j !== sel.i));
    setLSel(null);
  }, []);
  const startLayoutEdit = useCallback(() => {
    setPicking(false); setTrackerOpen(false); setAdjusting(null); setEditing(false); setDrawingNote(false);
    setLSel(null); setLTool('select'); setLayoutEdit(true);
  }, []);
  const endLayoutEdit = useCallback(() => { setLayoutEdit(false); setLSel(null); setLTool('select'); }, []);

  const reloadNotes = useCallback(() => {
    if (!gameId) return;
    fetchNotes(gameId).then((r) => { setNotesSupported(r.supported); setNotes(r.notes); }).catch(() => {});
  }, [gameId]);
  useEffect(() => { reloadNotes(); }, [reloadNotes]);
  const notesByPage = useMemo(() => {
    const m = new Map<number, PageNote[]>();
    for (const n of notes) {
      const a = m.get(n.anchor.page);
      if (a) a.push(n); else m.set(n.anchor.page, [n]);
    }
    return m;
  }, [notes]);

  // ---- layout ----
  useLayoutEffect(() => {
    const el = columnEl;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setColumnW(el.clientWidth));
    ro.observe(el);
    // functional update with bail-out: mobile URL-bar resizes fire constantly while scrolling
    const onR = () => setVw((w) => (w === window.innerWidth ? w : window.innerWidth));
    window.addEventListener('resize', onR);
    return () => { ro.disconnect(); window.removeEventListener('resize', onR); };
  }, [columnEl]);

  const total = manifest?.pages.length ?? 0;
  const visibleCount = Math.min(shown, total);
  const maxPageW = useMemo(() => Math.max(1, ...(manifest?.pages.map((p) => p.w) ?? [1])), [manifest]);
  // clientWidth includes the side-tracker padding; srcset must see only the room left for pages
  const sidePad = trackerOpen && inset.side ? inset.width : 0;
  const fitW = Math.min(Math.max(1, (columnW || COLUMN_MAX) - sidePad), maxPageW);
  const wideDesk = !coarse && vw >= 900;
  const eMode: ViewMode = mode === 'orig' && !wideDesk ? 'fit' : mode; // 1:1 is a desktop mode
  const railMode = eMode === 'fit' && !focus && (vw - fitW) / 2 >= RAIL_W + 32;

  useEffect(() => {
    const measure = () => {
      const sbw = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
      document.documentElement.style.setProperty('--scrollbar-width', `${sbw}px`);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  // ---- current page + resume position ----
  useEffect(() => {
    if (!manifest) return undefined;
    const io = new IntersectionObserver(
      (es) => { for (const e of es) if (e.isIntersecting) setCurrent(Number((e.target as HTMLElement).dataset.page)); },
      { rootMargin: '-45% 0px -54% 0px' },
    );
    pageEls.current.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [manifest, visibleCount, eMode, focus]);
  useEffect(() => {
    if (!manifest) return undefined;
    const t = window.setTimeout(() => lsSet(`sv4.pos.${bundleKey}`, current > 0 ? String(current) : null), 800);
    if (current > 0) setResumeAt(null);
    return () => window.clearTimeout(t);
  }, [current, bundleKey, manifest]);

  // ---- pages load on as the reader nears the end of the mounted ones ----
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!sentinel) return undefined;
    const io = new IntersectionObserver((es) => {
      if (es[0]?.isIntersecting) setShown((s) => s + PAGE_STEP);
    }, { rootMargin: '200% 0px' });
    io.observe(sentinel);
    return () => io.disconnect();
    // re-observe per batch: IO only fires on change, a sentinel still in range would stall
  }, [sentinel, visibleCount]);

  // ---- scrolling (window, or the reading-mode layer) ----
  const scrollToPage = useCallback((page: number, yFrac = 0) => {
    const el = pageEls.current.get(page);
    if (!el) { pendingJump.current = { page, y: yFrac }; return; }
    const r = el.getBoundingClientRect();
    quietDock();
    const layer = focusRef.current;
    if (layer && focus) layer.scrollTop += r.top + r.height * yFrac - 8;
    else window.scrollTo({ top: window.scrollY + r.top + r.height * yFrac - 90, behavior: 'auto' });
  }, [focus]);

  const jumpTo = useCallback((page: number, yFrac = 0) => {
    if (page >= shown) {
      setShown(Math.ceil((page + 1) / PAGE_STEP) * PAGE_STEP);
      pendingJump.current = { page, y: yFrac };
    } else scrollToPage(page, yFrac);
  }, [shown, scrollToPage]);

  useEffect(() => {
    const j = pendingJump.current;
    if (j && pageEls.current.has(j.page)) {
      pendingJump.current = null;
      requestAnimationFrame(() => scrollToPage(j.page, j.y));
    }
  }, [visibleCount, scrollToPage]);

  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ page: number; b: [number, number, number, number]; note?: string }>).detail;
      if (!manifest || !d || d.page >= manifest.pages.length) return;
      const p = manifest.pages[d.page];
      setNotesVisible(true);
      if (d.note) setActiveNote(d.note);
      setHighlight({ page: d.page, box: [d.b[0] * p.w, d.b[1] * p.h, d.b[2] * p.w, d.b[3] * p.h], nonce: Date.now() });
      jumpTo(d.page, Math.max(0, d.b[1] - 0.05));
    };
    window.addEventListener(STATIC_JUMP_EVENT, on);
    return () => window.removeEventListener(STATIC_JUMP_EVENT, on);
  }, [manifest, jumpTo]);

  // ---- reading mode: same spot of the same page across the switch, whoever ends it ----
  const spotNow = () => {
    const page = currentRef.current;
    const el = pageEls.current.get(page);
    const r = el?.getBoundingClientRect();
    return { page, y: el && r ? Math.min(1, Math.max(0, (window.innerHeight * 0.3 - r.top) / r.height)) : 0 };
  };
  const fsWanted = useRef(false);
  const setFocusKeep = useCallback((next: boolean) => {
    pendingJump.current = spotNow();
    setFocus(next);
  }, []);
  const toggleFocus = useCallback(() => {
    const next = !focus;
    setFocusKeep(next);
    fsWanted.current = next;
    const de = document.documentElement;
    if (next) {
      if (coarse && de.requestFullscreen && !document.fullscreenElement) {
        // the request is async: if reading mode was left before it resolved, undo it
        de.requestFullscreen({ navigationUI: 'hide' }).then(() => { if (!fsWanted.current) document.exitFullscreen().catch(() => {}); }).catch(() => {});
      }
    } else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }, [focus, coarse, setFocusKeep]);
  useLayoutEffect(() => {
    setScroller(focus && focusRef.current ? focusRef.current : window);
    const j = pendingJump.current;
    if (j) {
      pendingJump.current = null;
      requestAnimationFrame(() => {
        const el = pageEls.current.get(j.page);
        if (!el) return;
        const r = el.getBoundingClientRect();
        const off = r.top + r.height * j.y - window.innerHeight * 0.3;
        quietDock();
        if (focus && focusRef.current) focusRef.current.scrollTop += off;
        else window.scrollBy(0, off);
      });
    }
    if (!focus) return undefined;
    // on <html>, not <body>: MUI modals save and later restore body's overflow and would undo ours
    const de = document.documentElement;
    const prev = de.style.overflow;
    de.style.overflow = 'hidden';
    // system exit from fullscreen (Android back / swipe) ends reading mode, keeping the spot
    const onFs = () => { if (!document.fullscreenElement && coarse) { fsWanted.current = false; setFocusKeep(false); } };
    document.addEventListener('fullscreenchange', onFs);
    return () => { de.style.overflow = prev; document.removeEventListener('fullscreenchange', onFs); };
  }, [focus, coarse, setFocusKeep]);

  const commentsAfterFocus = useRef(false);
  useEffect(() => {
    if (focus || !commentsAfterFocus.current) return;
    commentsAfterFocus.current = false;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const el = commentsAnchorId ? document.getElementById(commentsAnchorId) : null;
      if (el) el.scrollIntoView({ behavior: 'auto', block: 'start' });
    }));
  }, [focus, commentsAnchorId]);
  const jumpToComments = () => {
    const el = commentsAnchorId ? document.getElementById(commentsAnchorId) : null;
    if (focus) { commentsAfterFocus.current = true; toggleFocus(); return; }
    if (el) el.scrollIntoView({ behavior: 'auto', block: 'start' });
    else window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' });
  };
  const toTop = () => { quietDock(); if (focus && focusRef.current) focusRef.current.scrollTop = 0; else window.scrollTo({ top: 0 }); };

  // ---- tracker / gesture ----
  const hintShown = useRef(false);
  const openTracker = useCallback((via: 'dock' | 'gesture') => {
    setTrackerOpen(true);
    if (via === 'dock' && coarse && prefs.gesture !== 'none' && !hintShown.current && lsGet('sv4.gestureHint') !== '1') {
      hintShown.current = true;
      lsSet('sv4.gestureHint', '1');
      const how = { swipeRight: 'a swipe left → right', doubleTap: 'a double-tap', longPress: 'a long press', twoFingerTap: 'a two-finger tap', none: '' }[prefs.gesture];
      setToast({ kind: 'hint', at: Date.now(), text: `Tip: ${how} on the page opens this too. Change it in settings.` });
    }
  }, [coarse, prefs.gesture]);
  const toggleTracker = useCallback(() => (trackerOpen ? setTrackerOpen(false) : openTracker('dock')), [trackerOpen, openTracker]);
  const closeTracker = useCallback(() => setTrackerOpen(false), []);
  const onInset = useCallback((i: TrackerInset) => setInset((o) => (o.bottom === i.bottom && o.side === i.side && o.width === i.width ? o : i)), []);
  // stable: PickToast's timer restarts whenever onClose changes identity
  const closeToast = useCallback(() => setToast(null), []);
  const gestureFire = useCallback(() => setTrackerOpen((v) => !v), []);
  useTrackerGesture(columnEl, prefs.gesture, gestureFire, coarse && !editing && !drawingNote && !picking && !layoutEdit);
  const togglePicking = useCallback(() => { setPicking((v) => !v); setDrawingNote(false); setEditing(false); }, []);

  // ---- system back closes the top layer (dialogs first, then marking → tracker → reading mode).
  // One dummy history entry while anything is open; the right to pop it lives in a ref
  // (history.state would survive F5, the right must not). After a pop closes one layer of
  // several, the depth effect pushes a fresh entry, so the next back closes the next layer. ----
  const layersRef = useRef({ layoutEdit, adjusting: !!adjusting, picking, trackerOpen, focus, settingsOpen, moreOpen, navOpen, searchOpen, dlOpen });
  layersRef.current = { layoutEdit, adjusting: !!adjusting, picking, trackerOpen, focus, settingsOpen, moreOpen, navOpen, searchOpen, dlOpen };
  const depth = [layoutEdit, !!adjusting, picking, trackerOpen, focus, settingsOpen, moreOpen, navOpen, searchOpen, dlOpen].filter(Boolean).length;
  const endLayoutRef = useRef(endLayoutEdit);
  endLayoutRef.current = endLayoutEdit;
  const ownsEntry = useRef(false);
  useEffect(() => {
    if (depth > 0 && !ownsEntry.current) {
      window.history.pushState({ ...window.history.state, svLayer: true }, '');
      ownsEntry.current = true;
    } else if (depth === 0 && ownsEntry.current) {
      ownsEntry.current = false;
      window.history.back();
    }
  }, [depth]);
  // leaving the viewer with a layer open: drop our entry so "back" isn't a dead press
  useEffect(() => () => { if (ownsEntry.current) { ownsEntry.current = false; window.history.back(); } }, []);
  const toggleFocusRef = useRef(toggleFocus);
  toggleFocusRef.current = toggleFocus;
  // open order: back closes the most recently opened layer (tracker opened over marking goes first)
  const order = useRef<string[]>([]);
  const lv = layersRef.current;
  for (const k of Object.keys(lv) as (keyof typeof lv)[]) {
    const i = order.current.indexOf(k);
    if (lv[k] && i < 0) order.current.push(k);
    else if (!lv[k] && i >= 0) order.current.splice(i, 1);
  }
  useEffect(() => {
    const on = () => {
      if (!ownsEntry.current) return;
      ownsEntry.current = false;
      const top = order.current[order.current.length - 1];
      if (top === 'settingsOpen') setSettingsOpen(false);
      else if (top === 'moreOpen') setMoreOpen(false);
      else if (top === 'navOpen') setNavOpen(false);
      else if (top === 'searchOpen') setSearchOpen(false);
      else if (top === 'dlOpen') setDlOpen(false);
      else if (top === 'layoutEdit') endLayoutRef.current();
      else if (top === 'adjusting') setAdjusting(null);
      else if (top === 'picking') setPicking(false);
      else if (top === 'trackerOpen') setTrackerOpen(false);
      else if (top === 'focus') toggleFocusRef.current();
    };
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);

  // ---- keys: one handler, yields to dialogs and text fields; Escape closes the top layer ----
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || anyModalOpen()) return;
      if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      const l = layersRef.current;
      if (e.key === 'Escape') {
        if (l.layoutEdit) { if (lSelRef.current) setLSel(null); else endLayoutRef.current(); }
        else if (l.adjusting) setAdjusting(null);
        else if (l.picking) setPicking(false);
        else if (l.trackerOpen) setTrackerOpen(false);
        else if (l.focus) toggleFocusRef.current();
        return;
      }
      const k = e.key.toLowerCase();
      if (k === 't') { e.preventDefault(); setTrackerOpen((v) => !v); }
      else if (k === '/') { e.preventDefault(); setSearchOpen(true); }
      else if (k === 'g') { e.preventDefault(); setNavOpen(true); }
      else if (k === 'f') { e.preventDefault(); toggleFocusRef.current(); }
      else if (k === 'c') { e.preventDefault(); togglePicking(); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [togglePicking]);

  const trackerLayout: TrackerLayout = prefs.trackerLayout !== 'auto'
    ? prefs.trackerLayout
    : wideDesk ? 'float' : landscape && vw >= 640 ? 'side' : 'sheet';
  const trackerCovers = trackerOpen && trackerLayout !== 'float';

  // ---- patches ----
  const patchFor = useCallback((key: string): OverlayPatch | undefined => {
    if (key in drafts) return drafts[key];
    const a = edits['*']?.[key];
    const b = lang ? edits[lang]?.[key] : undefined;
    return a || b ? { ...a, ...b } : undefined;
  }, [drafts, edits, lang]);
  useEffect(() => { setPatchVersion((v) => v + 1); }, [drafts, edits, lang]);
  const onDraft = useCallback((key: string, patch: OverlayPatch) => setDrafts((d) => ({ ...d, [key]: patch })), []);
  const onSelectPara = useCallback((key: string | null, para?: OverlayPara) => setSelected(key ? { key, para } : null), []);
  const onNoteClick = useCallback((id: string) => setActiveNote((a) => (a === id ? null : id)), []);
  const onNoteRect = useCallback((page: number, b: [number, number, number, number]) => { setDrawingNote(false); setPendingNote({ page, b }); }, []);
  const pageRef = useCallback((i: number, el: HTMLDivElement | null) => { if (el) pageEls.current.set(i, el); else pageEls.current.delete(i); }, []);
  const deleteNoteCb = useCallback(async (n: PageNote) => { await deleteNote(n.id); reloadNotes(); }, [reloadNotes]);
  const userId = user?.id;
  const canDeleteNote = useCallback((n: PageNote) => !!userId && (n.author?.id === userId || isModerator), [userId, isModerator]);

  const chooseLang = (l: string | null) => {
    setLang(l);
    lsSet('sv.lang', l ?? '');
    setDrafts({});
    setSelected(null);
    if (!l) setEditing(false);
  };
  const chooseMode = (m: ViewMode) => { setMode(m); lsSet('sv4.mode', m); };
  const toggleNotes = () => setNotesVisible((v) => { lsSet('sv.notes', v ? '0' : '1'); return !v; });

  const suggested = useMemo(() => {
    if (!manifest || lang || suggestOff || lsGet('sv.lang') !== null) return null;
    return guessLang(Object.keys(manifest.langs));
  }, [manifest, lang, suggestOff]);

  if (error) return <Alert severity="error">Failed to load: {error}</Alert>;
  if (manifest === undefined) return <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>;
  if (manifest === null) return <Alert severity="info">No bundle for “{bundleKey}” yet.</Alert>;

  const langs = sortLangs(Object.keys(manifest.langs));
  const langMeta = lang ? manifest.langs[lang] : null;
  const canNote = !!user && notesSupported && !!gameId;
  const main = st.counters[0];

  return (
    <Box sx={{ width: '100%', '@keyframes svFlash': { '0%': { opacity: 1 }, '70%': { opacity: 1 }, '100%': { opacity: 0 } } }}>
      {(langs.length > 0 || wideDesk) && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center', mb: 1, px: { xs: 1, sm: 0 } }}>
          {langs.length > 0 && (
            <>
              <TranslateIcon fontSize="small" sx={{ opacity: 0.7 }} />
              <Select size="small" value={lang ?? ''} displayEmpty onChange={(e) => chooseLang((e.target.value as string) || null)} sx={{ minWidth: 140 }} inputProps={{ 'aria-label': 'Language' }}>
                <MenuItem value="">Original ({LANG_NAMES[manifest.srcLang] ?? manifest.srcLang})</MenuItem>
                {langs.map((l) => <MenuItem key={l} value={l}>{LANG_NAMES[l] ?? l}</MenuItem>)}
              </Select>
              {langMeta && !langMeta.reviewed && <Chip size="small" color="warning" variant="outlined" label="machine translation" />}
              {lang && canHover && (
                <FormControlLabel
                  sx={{ ml: 0 }}
                  control={<Checkbox size="small" checked={peek} onChange={(e) => { setPeek(e.target.checked); lsSet('sv.peek', e.target.checked ? '1' : '0'); }} />}
                  label={<Typography variant="body2">hover shows original</Typography>}
                />
              )}
            </>
          )}
          <Box sx={{ flex: 1 }} />
          {wideDesk && (
            <ToggleButtonGroup size="small" exclusive value={eMode} onChange={(_, v) => v && chooseMode(v)}>
              <ToggleButton value="fit">Column</ToggleButton>
              <ToggleButton value="wide">Full width</ToggleButton>
              <ToggleButton value="orig">1:1</ToggleButton>
            </ToggleButtonGroup>
          )}
        </Box>
      )}

      {resumeAt !== null && (
        <Alert
          severity="info" sx={{ mb: 1, mx: { xs: 1, sm: 0 } }}
          action={<Button color="inherit" size="small" onClick={() => { jumpTo(resumeAt); setResumeAt(null); }}>Go</Button>}
          onClose={() => setResumeAt(null)}
        >
          Continue from page {resumeAt + 1}?
        </Alert>
      )}
      {suggested && (
        <Alert
          severity="info" icon={<TranslateIcon />} sx={{ mb: 1, mx: { xs: 1, sm: 0 } }}
          action={<Button color="inherit" size="small" onClick={() => chooseLang(suggested)}>Switch</Button>}
          onClose={() => { lsSet('sv.lang', ''); setSuggestOff(true); }}
        >
          This game is available in {LANG_NAMES[suggested] ?? suggested}.
        </Alert>
      )}
      {layoutEdit && (
        <Alert
          severity={lay.save === 'conflict' || lay.save === 'error' || lay.save === 'final' ? 'warning' : 'success'} icon={false}
          sx={{ position: 'fixed', top: 'calc(8px + env(safe-area-inset-top))', left: '50%', transform: 'translateX(-50%)', zIndex: 1145, width: 'min(560px, calc(100vw - 16px))', boxShadow: 6, py: 0 }}
          action={<Button color="inherit" size="small" onClick={endLayoutEdit}>Done</Button>}
        >
          <Box sx={{ fontWeight: 700, fontSize: 14 }}>
            {lTool === 'add' ? `Tap where the new box goes${coarse ? '' : ' (or drag one)'}`
              : lTool === 'merge' ? 'Tap the box to merge with'
                : lSel ? 'Drag to move, knobs to resize' : 'Tap a box to fix it'}
          </Box>
          <Box sx={{ fontSize: 12, opacity: 0.85, lineHeight: 1.3 }}>
            {lay.meta?.status === 'final' ? 'Final · ' : 'Beta · '}
            {{
              idle: lay.mode === 'local' ? 'kept on this device' : 'shared with everyone',
              saving: 'saving…',
              saved: lay.mode === 'shared' ? 'saved for everyone ✓' : 'saved on this device ✓',
              conflict: 'someone changed this page – showing theirs',
              final: 'approved; a moderator can reopen it',
              login: 'on this device only – log in to share',
              error: 'not saved – the next change retries',
            }[lay.save]}
          </Box>
        </Alert>
      )}
      {(picking || drawingNote || adjusting) && !layoutEdit && (
        <Alert
          severity={picking || adjusting ? 'success' : 'info'} icon={false}
          sx={{ position: 'fixed', top: 'calc(8px + env(safe-area-inset-top))', left: '50%', transform: 'translateX(-50%)', zIndex: 1145, width: 'min(560px, calc(100vw - 16px))', boxShadow: 6, py: 0 }}
          action={(
            <Button color="inherit" size="small" onClick={() => (adjusting ? (setAdjusting(null), setTrackerOpen(true)) : picking ? setPicking(false) : setDrawingNote(false))}>
              Done
            </Button>
          )}
        >
          {adjusting
            ? 'Drag the box or its corners; edges stick to the card outlines.'
            : picking
              ? <>
                {`Tap what you take, tap again to unmark.${applyCosts ? ' Prices are counted.' : ''} `}
                {/* wrong box under the finger → fix the shared layout for everyone */}
                <Box component="button" type="button" onClick={startLayoutEdit} sx={{ all: 'unset', cursor: 'pointer', textDecoration: 'underline', fontWeight: 700, whiteSpace: 'nowrap' }}>
                  Boxes wrong? Fix them
                </Box>
              </>
              : 'Tap the spot you want to comment on (or drag a box).'}
        </Alert>
      )}

      {/* same element in both modes: switching reading mode must not remount (and refetch) pages */}
      <Box
        ref={focusRef}
        sx={focus ? {
          position: 'fixed', inset: 0, zIndex: FOCUS_Z, bgcolor: '#000', overflowY: 'auto', overscrollBehavior: 'contain',
          pt: 'env(safe-area-inset-top)', pb: 'calc(72px + env(safe-area-inset-bottom))',
        } : undefined}
      >
        <Box
          ref={setColumn}
          data-hscroll={eMode === 'orig' ? '' : undefined}
          sx={{
            display: 'flex', flexDirection: 'column', gap: { xs: '6px', sm: '12px' },
            alignItems: eMode === 'orig' ? 'flex-start' : 'center',
            // nothing hides behind the tracker: the last page scrolls above the sheet, the side
            // panel narrows the column instead of covering it
            pb: `${layoutEdit ? 80 : trackerCovers ? inset.bottom : 0}px`,
            ...(trackerCovers && inset.side && { [inset.side === 'left' ? 'pl' : 'pr']: `${inset.width}px` }),
            ...(prefs.gesture === 'doubleTap' && coarse && { touchAction: 'manipulation' }),
            ...(prefs.gesture === 'longPress' && coarse && { WebkitTouchCallout: 'none', '& svg, & img': { userSelect: 'none', WebkitUserSelect: 'none' } }),
            ...(eMode === 'wide' && !focus && { width: 'calc(100vw - var(--scrollbar-width, 0px))', position: 'relative', left: '50%', transform: 'translateX(-50%)' }),
            ...(eMode === 'orig' && { overflowX: 'auto', overscrollBehaviorX: 'contain' }),
          }}
        >
          <PageList
            manifest={manifest} count={visibleCount} mode={eMode} fitW={fitW} maxPageW={maxPageW} vw={vw} coarse={coarse}
            lang={lang} patchFor={patchFor} patchVersion={patchVersion} peek={peek} editing={editing}
            selectedPara={selected?.key ?? null} onSelectPara={onSelectPara} onDraft={onDraft}
            notesByPage={notesByPage} notesVisible={notesVisible} activeNote={activeNote} onNoteClick={onNoteClick}
            drawingNote={drawingNote} onNoteRect={onNoteRect} highlight={highlight} pageRef={pageRef}
            picksByPage={picksByPage} picking={picking && !layoutEdit} onPickToggle={onPickToggle} adjusting={adjusting} onAdjustBox={onAdjustBox}
            layoutBoxes={layoutBoxes} layoutCtl={layoutCtl}
            railMode={railMode} onActivateNote={setActiveNote} canDeleteNote={canDeleteNote} onDeleteNote={deleteNoteCb}
          />
          {visibleCount < total && (
            <Box ref={setSentinel} sx={{ py: 3, px: 2, display: 'flex', gap: 1.5, justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap' }}>
              <Typography variant="body2" color="text.secondary">Pages 1–{visibleCount} of {total}</Typography>
              <Button variant="outlined" onClick={() => setShown(total)}>Show all ({total})</Button>
            </Box>
          )}
        </Box>
      </Box>

      {layoutEdit && (
        <LayoutBar
          hasSel={!!lSel} tool={lTool} onTool={(t) => setLTool(t)} busy={lBusy}
          onSplit={onSplit} onFit={onFit} onDelete={onLayoutDelete} onDeselect={() => { setLSel(null); setLTool('select'); }}
          onUndo={() => { lay.undo(); setLSel(null); }} undoDepth={lay.undoDepth}
          onReset={() => { lay.change(current, null); setLSel(null); hint(`Page ${current + 1}: back to the automatic boxes (Undo brings yours back).`); }}
          onApprove={async () => { hint((await lay.approve()) ? 'Thanks! Counted as “looks right”.' : 'Could not send – are you logged in?'); }}
          meta={lay.meta} shared={lay.mode === 'shared'}
        />
      )}
      {scroller && !layoutEdit && (
        <Dock
          current={current} total={total} scroller={scroller} trackerOpen={trackerOpen} focus={focus}
          hiddenByTracker={trackerCovers}
          picking={picking} onPicking={togglePicking} picksCount={picksCount}
          trackerValue={main ? fmt(main.value) : null}
          onPages={() => setNavOpen(true)} onTracker={toggleTracker}
          onFocus={toggleFocus} onMore={() => setMoreOpen(true)}
        />
      )}
      {trackerOpen && (
        <Tracker
          st={st} title={manifest.title} layout={trackerLayout} onClose={closeTracker} applyCosts={applyCosts}
          onJump={(k) => { const p = manifest.pages[k.page]; setHighlight({ page: k.page, box: [k.b[0] * p.w, k.b[1] * p.h, k.b[2] * p.w, k.b[3] * p.h], nonce: Date.now() }); jumpTo(k.page, Math.max(0, k.b[1] - 0.05)); }}
          onAdjust={(k) => { if (trackerLayout !== 'float') setTrackerOpen(false); setPicking(false); setAdjusting(k.id); jumpTo(k.page, Math.max(0, k.b[1] - 0.08)); }}
          onSettings={() => setSettingsOpen(true)} onInset={onInset}
          onMark={() => { setTrackerOpen(false); setPicking(true); setDrawingNote(false); setEditing(false); }}
        />
      )}

      <MoreSheet
        open={moreOpen} onClose={() => setMoreOpen(false)}
        langs={langs} srcLang={manifest.srcLang} lang={lang} onLang={chooseLang} machine={!!langMeta && !langMeta.reviewed}
        mode={eMode} onMode={chooseMode} canOrig={wideDesk} showModes={vw >= 700}
        notesAvailable={!!gameId && notesSupported} notesVisible={notesVisible} onNotes={toggleNotes}
        canNote={canNote} onAddNote={() => { setDrawingNote(true); setPicking(false); setNotesVisible(true); }}
        canEdit={isModerator && !!lang} editing={editing} onEdit={() => { setEditing((v) => !v); setSelected(null); setPicking(false); }}
        onSearch={() => setSearchOpen(true)}
        onDownload={() => setDlOpen(true)} onComments={jumpToComments} onTop={toTop} onSettings={() => setSettingsOpen(true)}
      />
      <PickToast
        msg={toast} bottomInset={trackerCovers ? inset.bottom : 0} onClose={closeToast}
        sideInset={trackerCovers ? inset : NO_INSET}
        // undo exactly what the toast is about, not whatever was done last
        onUndo={() => { if (toast?.kind === 'added') st.removeEntry(toast.pickId); else st.undoLast(); setToast(null); }}
      />
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <PageNavDialog open={navOpen} onClose={() => setNavOpen(false)} manifest={manifest} current={current} onPick={(i) => { setNavOpen(false); jumpTo(i); }} />
      <DownloadDialog open={dlOpen} onClose={() => setDlOpen(false)} manifest={manifest} />
      <SearchDialog
        open={searchOpen} onClose={() => setSearchOpen(false)} manifest={manifest} lang={lang}
        onPick={(h) => {
          setSearchOpen(false);
          const p = manifest.pages[h.page];
          setHighlight({ page: h.page, box: h.box, nonce: Date.now() });
          jumpTo(h.page, Math.max(0, h.box[1] / p.h - 0.08));
        }}
      />

      <Drawer
        anchor="bottom" open={!railMode && !!activeNote && notesVisible} onClose={() => setActiveNote(null)}
        PaperProps={{ sx: { maxHeight: '60vh', p: 2, borderTopLeftRadius: 12, borderTopRightRadius: 12, pb: 'calc(16px + env(safe-area-inset-bottom))' } }}
      >
        {notes.filter((n) => n.id === activeNote).map((n) => (
          <NoteCard key={n.id} note={n} canDelete={canDeleteNote(n)} onDelete={async () => { await deleteNote(n.id); setActiveNote(null); reloadNotes(); }} />
        ))}
      </Drawer>
      <NewNoteDialog
        anchor={pendingNote} onClose={() => setPendingNote(null)}
        onSubmit={async (text) => {
          if (!pendingNote || !gameId) return;
          const id = await createNote(gameId, text, pendingNote);
          setPendingNote(null);
          reloadNotes();
          setActiveNote(id);
        }}
      />
      {editing && selected && lang && (
        <EditorPanel
          bundleKey={bundleKey} lang={lang} paraKey={selected.key} para={selected.para}
          patch={patchFor(selected.key) ?? {}} dirty={selected.key in drafts}
          onChange={(p) => onDraft(selected.key, p)}
          onDiscard={() => setDrafts((d) => { const n = { ...d }; delete n[selected.key]; return n; })}
          onSaved={(name) => {
            setDrafts((d) => { const n = { ...d }; delete n[selected.key]; return n; });
            fetchBundleJson<BakedEdits>(bundleKey, name).then(setEdits).catch(() => {});
            setManifest((m) => (m ? { ...m, edits: name } : m));
          }}
          onClose={() => setSelected(null)}
        />
      )}
    </Box>
  );
}

// ---------------------------------------------------------------------------------------------
// The page column, memoized apart from the shell: dock / tracker / current-page changes must not
// walk N pages. Per-page derived values are computed once per manifest.

interface ListProps {
  manifest: BundleManifest;
  count: number;
  mode: ViewMode;
  fitW: number;
  maxPageW: number;
  vw: number;
  coarse: boolean;
  lang: string | null;
  patchFor: (key: string) => OverlayPatch | undefined;
  patchVersion: number;
  peek: boolean;
  editing: boolean;
  selectedPara: string | null;
  onSelectPara: (key: string | null, para?: OverlayPara) => void;
  onDraft: (key: string, patch: OverlayPatch) => void;
  notesByPage: Map<number, PageNote[]>;
  notesVisible: boolean;
  activeNote: string | null;
  onNoteClick: (id: string) => void;
  drawingNote: boolean;
  onNoteRect: (page: number, b: [number, number, number, number]) => void;
  highlight: PageHighlight | null;
  pageRef: (idx: number, el: HTMLDivElement | null) => void;
  picksByPage: Map<number, PickEntry[]>;
  adjusting: string | null;
  onAdjustBox: (id: string, b: Box4) => void;
  picking: boolean;
  onPickToggle: (a: PickAction) => void;
  layoutBoxes: (page: number) => PxBox[] | null;
  layoutCtl: LayoutCtl | null;
  railMode: boolean;
  onActivateNote: (id: string | null) => void;
  canDeleteNote: (n: PageNote) => boolean;
  onDeleteNote: (n: PageNote) => void;
}

const PageList = memo(function PageList(p: ListProps) {
  const tiers = useMemo(() => p.manifest.pages.map(tileTierW), [p.manifest]);
  const sizes = p.mode === 'orig' ? `${p.maxPageW}px` : p.mode === 'wide' ? '100vw' : `${Math.round(p.fitW)}px`;
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  // Whole original only where tiles are visibly short of pixels (10% margin, so resizing around the
  // threshold doesn't flap), never on touch devices: a 2560×16k original decodes to ~160 MB.
  const needsHd = (pg: BundlePage, tierW: number) => {
    if (tierW >= pg.w) return false;
    if (p.mode === 'orig') return true;
    if (p.coarse || !p.fitW) return false;
    const shownW = p.mode === 'wide' ? p.vw : Math.min(p.fitW, pg.w);
    return shownW * dpr > tierW * 1.15;
  };
  return (
    <>
      {p.manifest.pages.slice(0, p.count).map((pg, i) => {
        const pn = p.notesByPage.get(i) ?? NO_NOTES;
        return (
          <Box key={i} sx={{ position: 'relative', width: p.mode === 'fit' ? `min(100%, ${pg.w}px)` : p.mode === 'wide' ? '100%' : 'auto' }}>
            <StaticPage
              bundleKey={p.manifest.key} page={pg} idx={i} mode={p.mode} sizes={sizes} lang={p.lang}
              trFile={p.lang ? p.manifest.langs[p.lang]?.files[i] ?? null : null}
              patchFor={p.patchFor} patchVersion={p.patchVersion} peek={p.peek} editing={p.editing}
              selectedPara={p.selectedPara} onSelectPara={p.onSelectPara} onDraft={p.onDraft}
              notes={pn} notesVisible={p.notesVisible} activeNote={p.activeNote} onNoteClick={p.onNoteClick}
              drawingNote={p.drawingNote} onNoteRect={p.onNoteRect} highlight={p.highlight} pageRef={p.pageRef}
              hd={needsHd(pg, tiers[i])}
              picks={p.picksByPage.get(i) ?? NO_PICKS} picking={p.picking} onPickToggle={p.onPickToggle}
              adjusting={p.adjusting} onAdjustBox={p.onAdjustBox}
              layoutBoxes={p.layoutBoxes(i)} layout={p.layoutCtl}
            />
            {p.railMode && p.notesVisible && pn.length > 0 && (
              <NotesRail notes={pn} active={p.activeNote} onActivate={p.onActivateNote} canDelete={p.canDeleteNote} onDelete={p.onDeleteNote} />
            )}
          </Box>
        );
      })}
    </>
  );
});
