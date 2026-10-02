// Static viewer, lab2 iteration (/static-lab2). Same bundle and page layers as v1 (StaticViewer/),
// different shell, built phone-first:
// - one dock instead of a toolbar + pill + "CYOA Calc" button; secondary actions in a "More" sheet;
// - tracker (points with inline calculator, dice, notes) as sheet / side panel / window, opened by a
//   per-device gesture (prefs.ts) or the dock;
// - reading mode: pages edge to edge over the site chrome (fixed layer — works on iPhone too, plus
//   real fullscreen where the browser allows it);
// - bundle v2: tiles only up to 1920 wide; the original is loaded whole when the screen needs more
//   (desktop 1:1 / full width on big monitors), never automatically on touch devices;
// - pages stay memoized: per-page notes and callbacks are stable, a page change re-renders the dock only.

import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Checkbox, Chip, CircularProgress, Drawer, FormControlLabel, MenuItem, Select, Stack, ToggleButton, ToggleButtonGroup, Typography, useMediaQuery } from '@mui/material';
import TranslateIcon from '@mui/icons-material/Translate';

import { AuthContext } from '../../pocketbase/pocketbase';
import {
  BakedEdits, BundleManifest, fetchBundleJson, fetchManifest, guessLang, LANG_NAMES, OverlayPatch, sortLangs, STATIC_JUMP_EVENT,
} from '../StaticViewer/bundle';
import type { OverlayPara } from '../StaticViewer/overlay';
import { createNote, deleteNote, fetchNotes, NoteAnchor, PageNote } from '../StaticViewer/notes';
import type { PageHighlight, ViewMode } from '../StaticViewer/StaticPage';
import {
  DownloadDialog, EditorPanel, lsGet, lsSet, NewNoteDialog, NoteCard, NotesRail, PageNavDialog, RAIL_W, SearchDialog,
} from '../StaticViewer/StaticViewer';
import StaticPage, { tileTierW } from './StaticPage';
import Dock, { quietDock } from './Dock';
import Tracker from './Tracker';
import { MoreSheet, SettingsDialog } from './Settings';
import { TrackerLayout, useViewerPrefs } from './prefs';
import { useTrackerGesture } from './gestures';

const PAGE_STEP = 20;
const COLUMN_MAX = 1200;
const NO_NOTES: PageNote[] = [];
const FOCUS_Z = 1130; // over the AppBar (1100), under dock (1140) / tracker (1150) / dialogs (1300)

interface Props {
  bundleKey: string;
  gameId?: string | null;
  commentsAnchorId?: string;
  initialLang?: string | null;
}

export default function StaticViewer2({ bundleKey, gameId: gameIdProp, commentsAnchorId, initialLang }: Props) {
  const { user, isModerator } = useContext(AuthContext);
  const prefs = useViewerPrefs();
  const [manifest, setManifest] = useState<BundleManifest | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [edits, setEdits] = useState<BakedEdits>({});
  const [mode, setMode] = useState<ViewMode>(() => (lsGet('sv.mode') as ViewMode) || 'fit');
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
  const [sheetPx, setSheetPx] = useState(0);
  const [focus, setFocus] = useState(false);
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
  const [vp, setVp] = useState(() => ({ w: typeof window !== 'undefined' ? window.innerWidth : 1200, h: typeof window !== 'undefined' ? window.innerHeight : 800 }));
  const [columnEl, setColumn] = useState<HTMLDivElement | null>(null);
  const focusRef = useRef<HTMLDivElement>(null);
  const pageEls = useRef<Map<number, HTMLDivElement>>(new Map());
  const pendingJump = useRef<{ page: number; y: number } | null>(null);
  const [scroller, setScroller] = useState<HTMLElement | Window>(typeof window !== 'undefined' ? window : (null as unknown as Window));

  // ---- load ----
  useEffect(() => {
    let off = false;
    setManifest(undefined);
    fetchManifest(bundleKey)
      .then((m) => {
        if (off) return;
        setManifest(m);
        if (!m) return;
        const pick = initialLang ?? lsGet('sv.lang');
        setLang(pick && Object.keys(m.langs).includes(pick) ? pick : null);
      })
      .catch((e) => !off && setError(String(e)));
    return () => { off = true; };
  }, [bundleKey, initialLang]);

  useEffect(() => {
    if (!manifest?.edits) { setEdits({}); return; }
    fetchBundleJson<BakedEdits>(bundleKey, manifest.edits).then(setEdits).catch(() => setEdits({}));
  }, [bundleKey, manifest?.edits]);

  const gameId = gameIdProp ?? manifest?.game ?? null;
  const reloadNotes = useCallback(() => {
    if (!gameId) return;
    fetchNotes(gameId).then((r) => { setNotesSupported(r.supported); setNotes(r.notes); });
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
    const onR = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onR);
    return () => { ro.disconnect(); window.removeEventListener('resize', onR); };
  }, [columnEl]);

  const total = manifest?.pages.length ?? 0;
  const visibleCount = Math.min(shown, total);
  const maxPageW = useMemo(() => Math.max(1, ...(manifest?.pages.map((p) => p.w) ?? [1])), [manifest]);
  const fitW = Math.min(columnW || COLUMN_MAX, maxPageW);
  const railMode = mode === 'fit' && !focus && (vp.w - fitW) / 2 >= RAIL_W + 32;
  const sizes = mode === 'orig' ? `${maxPageW}px` : mode === 'wide' ? '100vw' : `${Math.round(fitW)}px`;
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;

  useEffect(() => {
    const measure = () => {
      const sbw = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
      document.documentElement.style.setProperty('--scrollbar-width', `${sbw}px`);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  // ---- current page ----
  useEffect(() => {
    if (!manifest) return undefined;
    const io = new IntersectionObserver(
      (es) => { for (const e of es) if (e.isIntersecting) setCurrent(Number((e.target as HTMLElement).dataset.page)); },
      { rootMargin: '-45% 0px -54% 0px' },
    );
    pageEls.current.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [manifest, visibleCount, mode, focus]);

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

  // Reading mode keeps the reader on the same spot of the same page across the switch.
  const toggleFocus = useCallback(() => {
    const el = pageEls.current.get(current);
    const r = el?.getBoundingClientRect();
    const frac = el && r ? Math.min(1, Math.max(0, (Math.min(window.innerHeight * 0.3, r.bottom) - r.top) / r.height)) : 0;
    const next = !focus;
    setFocus(next);
    const de = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    if (next) {
      if (coarse && de.requestFullscreen && !document.fullscreenElement) de.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
    } else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    pendingJump.current = { page: current, y: frac };
  }, [focus, current, coarse]);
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
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onFs = () => { if (!document.fullscreenElement && coarse) setFocus(false); };
    document.addEventListener('fullscreenchange', onFs);
    return () => { document.body.style.overflow = prev; document.removeEventListener('fullscreenchange', onFs); };
  }, [focus, coarse]);

  const jumpToComments = () => {
    if (focus) toggleFocus();
    window.setTimeout(() => {
      const el = commentsAnchorId ? document.getElementById(commentsAnchorId) : null;
      if (el) el.scrollIntoView({ behavior: 'auto', block: 'start' });
      else window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' });
    }, 50);
  };
  const toTop = () => { quietDock(); if (focus && focusRef.current) focusRef.current.scrollTop = 0; else window.scrollTo({ top: 0 }); };

  // ---- tracker / gesture / keys ----
  const toggleTracker = useCallback(() => setTrackerOpen((v) => !v), []);
  const closeTracker = useCallback(() => setTrackerOpen(false), []);
  useTrackerGesture(columnEl, prefs.gesture, toggleTracker, coarse && !editing && !drawingNote);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      if (e.key === 't' || e.key === 'T') { e.preventDefault(); toggleTracker(); }
      else if (e.key === '/') { e.preventDefault(); setSearchOpen(true); }
      else if (e.key === 'g' || e.key === 'G') { e.preventDefault(); setNavOpen(true); }
      else if (e.key === 'f' || e.key === 'F') { e.preventDefault(); toggleFocus(); }
      else if (e.key === 'Escape' && focus) toggleFocus();
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [toggleTracker, toggleFocus, focus]);

  const trackerLayout: TrackerLayout = prefs.trackerLayout !== 'auto'
    ? prefs.trackerLayout
    : !coarse && vp.w >= 900 ? 'float' : vp.w > vp.h && vp.w >= 640 ? 'side' : 'sheet';
  const sheetInset = trackerOpen && trackerLayout === 'sheet' ? sheetPx : 0;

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

  const chooseLang = (l: string | null) => {
    setLang(l);
    lsSet('sv.lang', l ?? '');
    setDrafts({});
    setSelected(null);
    if (!l) setEditing(false);
  };
  const chooseMode = (m: ViewMode) => { setMode(m); lsSet('sv.mode', m); };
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
  const wideDesk = !coarse && vp.w >= 900;

  // Whole original only where the tiles are visibly short of pixels, and never on touch devices
  // (a 2560×16k original decodes to ~160 MB — phones kill the tab).
  const needsHd = (w: number, tierW: number) => {
    if (tierW >= w) return false;
    if (mode === 'orig') return true;
    if (coarse) return false;
    const shownW = mode === 'wide' ? vp.w : Math.min(fitW, w);
    return shownW * dpr > tierW * 1.1;
  };

  const column = (
    <Box
      ref={setColumn}
      data-hscroll={mode === 'orig' ? '' : undefined}
      sx={{
        display: 'flex', flexDirection: 'column', gap: { xs: '6px', sm: '12px' },
        alignItems: mode === 'orig' ? 'flex-start' : 'center',
        pb: `${sheetInset}px`,
        // Gesture side effects: double-tap zoom off (pinch stays), long-press menus/selection off.
        ...(prefs.gesture === 'doubleTap' && coarse && { touchAction: 'manipulation' }),
        ...(prefs.gesture === 'longPress' && coarse && { WebkitTouchCallout: 'none', '& svg, & img': { userSelect: 'none', WebkitUserSelect: 'none' } }),
        ...(mode === 'wide' && !focus && { width: 'calc(100vw - var(--scrollbar-width, 0px))', position: 'relative', left: '50%', transform: 'translateX(-50%)' }),
        ...(mode === 'orig' && { overflowX: 'auto', overscrollBehaviorX: 'contain' }),
      }}
    >
      {manifest.pages.slice(0, visibleCount).map((p, i) => {
        const pn = notesByPage.get(i) ?? NO_NOTES;
        return (
          <Box key={i} sx={{ position: 'relative', width: mode === 'fit' ? `min(100%, ${p.w}px)` : mode === 'wide' ? '100%' : 'auto' }}>
            <StaticPage
              bundleKey={bundleKey} page={p} idx={i} mode={mode} sizes={sizes} lang={lang}
              trFile={lang ? manifest.langs[lang]?.files[i] ?? null : null}
              patchFor={patchFor} patchVersion={patchVersion} peek={peek} editing={editing}
              selectedPara={selected?.key ?? null} onSelectPara={onSelectPara} onDraft={onDraft}
              notes={pn} notesVisible={notesVisible} activeNote={activeNote} onNoteClick={onNoteClick}
              drawingNote={drawingNote} onNoteRect={onNoteRect} highlight={highlight} pageRef={pageRef}
              hd={needsHd(p.w, tileTierW(p))}
            />
            {railMode && notesVisible && pn.length > 0 && (
              <NotesRail
                notes={pn} active={activeNote} onActivate={setActiveNote}
                canDelete={(n) => !!user && (n.author?.id === user.id || isModerator)}
                onDelete={async (n) => { await deleteNote(n.id); reloadNotes(); }}
              />
            )}
          </Box>
        );
      })}
      {visibleCount < total && (
        <Stack direction="row" spacing={1.5} justifyContent="center" alignItems="center" sx={{ py: 3, px: 2, flexWrap: 'wrap', rowGap: 1 }}>
          <Typography variant="body2" color="text.secondary">Pages 1–{visibleCount} of {total}</Typography>
          <Button variant="contained" onClick={() => setShown((s) => s + PAGE_STEP)}>Next {Math.min(PAGE_STEP, total - visibleCount)}</Button>
          <Button variant="outlined" onClick={() => setShown(total)}>Show all ({total})</Button>
        </Stack>
      )}
    </Box>
  );

  return (
    <Box sx={{ width: '100%', '@keyframes svFlash': { '0%': { opacity: 1 }, '70%': { opacity: 1 }, '100%': { opacity: 0 } } }}>
      {/* slim top bar: language first (the reason most readers touch anything), view mode on desktop */}
      {(langs.length > 0 || wideDesk) && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center', mb: 1, px: { xs: 1, sm: 0 } }}>
          {langs.length > 0 && (
            <>
              <TranslateIcon fontSize="small" sx={{ opacity: 0.7 }} />
              <Select size="small" value={lang ?? ''} displayEmpty onChange={(e) => chooseLang((e.target.value as string) || null)} sx={{ minWidth: 140 }}>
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
            <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && chooseMode(v)}>
              <ToggleButton value="fit">Column</ToggleButton>
              <ToggleButton value="wide">Full width</ToggleButton>
              <ToggleButton value="orig">1:1</ToggleButton>
            </ToggleButtonGroup>
          )}
        </Box>
      )}

      {suggested && (
        <Alert
          severity="info" icon={<TranslateIcon />} sx={{ mb: 1 }}
          action={<Button color="inherit" size="small" onClick={() => chooseLang(suggested)}>Switch</Button>}
          onClose={() => { lsSet('sv.lang', ''); setSuggestOff(true); }}
        >
          This game is available in {LANG_NAMES[suggested] ?? suggested}.
        </Alert>
      )}
      {drawingNote && (
        <Alert severity="info" sx={{ mb: 1, position: focus ? 'fixed' : 'static', top: 8, left: 8, right: 8, zIndex: FOCUS_Z + 1 }} onClose={() => setDrawingNote(false)}>
          Tap the spot you want to comment on (or drag a box).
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
        {column}
      </Box>

      <Dock
        current={current} total={total} scroller={scroller} trackerOpen={trackerOpen} focus={focus} bottomInset={sheetInset}
        onPages={() => setNavOpen(true)} onSearch={() => setSearchOpen(true)} onTracker={toggleTracker}
        onFocus={toggleFocus} onMore={() => setMoreOpen(true)}
      />
      {trackerOpen && (
        <Tracker
          saveKey={gameId ?? bundleKey} layout={trackerLayout} onClose={closeTracker}
          onSettings={() => setSettingsOpen(true)} onSheetHeight={setSheetPx}
        />
      )}

      <MoreSheet
        open={moreOpen} onClose={() => setMoreOpen(false)}
        langs={langs} srcLang={manifest.srcLang} lang={lang} onLang={chooseLang} machine={!!langMeta && !langMeta.reviewed}
        mode={mode} onMode={chooseMode} canOrig={wideDesk}
        notesAvailable={!!gameId && notesSupported} notesVisible={notesVisible} onNotes={toggleNotes}
        canNote={canNote} onAddNote={() => { setDrawingNote(true); setNotesVisible(true); }}
        canEdit={isModerator && !!lang} editing={editing} onEdit={() => { setEditing((v) => !v); setSelected(null); }}
        onDownload={() => setDlOpen(true)} onComments={jumpToComments} onTop={toTop} onSettings={() => setSettingsOpen(true)}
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
          <NoteCard
            key={n.id} note={n} canDelete={!!user && (n.author?.id === user.id || isModerator)}
            onDelete={async () => { await deleteNote(n.id); setActiveNote(null); reloadNotes(); }}
          />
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
            fetchBundleJson<BakedEdits>(bundleKey, name).then(setEdits);
            setManifest((m) => (m ? { ...m, edits: name } : m));
          }}
          onClose={() => setSelected(null)}
        />
      )}
    </Box>
  );
}
