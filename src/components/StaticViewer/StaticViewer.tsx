// Static viewer v2 (spec: wiki/components/static-viewer-v2-spec.md). Renders a pre-built bundle:
// - hybrid paging: first PAGE_STEP pages, then "Next 20" / "Show all (N)"; every page box has its
//   exact size up front and tiles load with dwell (useLazyTile), so even "show all" is cheap and a
//   scrollbar fling downloads nothing on the way;
// - page navigator (thumbnails), jump to comments, own search over OCR text + translation (native
//   find only sees mounted pages and breaks on line wraps);
// - translation overlay per language, "peek" (hover shows the original), machine-translation badge;
// - original lossless files for download (the tiles are resized copies);
// - moderators: drag/resize/retext paragraphs, saved to PB and baked into a CDN file server-side;
// - page notes: comments pinned to a rectangle; side rail on wide screens, pins otherwise.

import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Avatar, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Drawer, FormControlLabel, IconButton, InputAdornment, LinearProgress, List, ListItemButton,
  ListItemText, MenuItem, Paper, Select, Slider, Stack, TextField, ToggleButton, ToggleButtonGroup,
  Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import TranslateIcon from '@mui/icons-material/Translate';
import DownloadIcon from '@mui/icons-material/Download';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import VerticalAlignTopIcon from '@mui/icons-material/VerticalAlignTop';
import GridViewIcon from '@mui/icons-material/GridView';
import EditIcon from '@mui/icons-material/Edit';
import StickyNote2OutlinedIcon from '@mui/icons-material/StickyNote2Outlined';
import AddCommentOutlinedIcon from '@mui/icons-material/AddCommentOutlined';
import CloseIcon from '@mui/icons-material/Close';
import HistoryIcon from '@mui/icons-material/History';
import FormatAlignLeftIcon from '@mui/icons-material/FormatAlignLeft';
import FormatAlignCenterIcon from '@mui/icons-material/FormatAlignCenter';
import FormatAlignRightIcon from '@mui/icons-material/FormatAlignRight';

import { AuthContext, authedFetch } from '../../pocketbase/pocketbase';
import {
  BakedEdits, BundleManifest, fetchBundleJson, fetchManifest, fileUrl, guessLang, LANG_NAMES,
  OverlayPatch, PageText, PageTr, sortLangs, STATIC_JUMP_EVENT,
} from './bundle';
import StaticPage, { PageHighlight, ViewMode } from './StaticPage';
import type { OverlayPara } from './overlay';
import { createNote, deleteNote, fetchNotes, NoteAnchor, PageNote } from './notes';

const PAGE_STEP = 20;
export const RAIL_W = 280;
const COLUMN_MAX = 1200;

export function lsGet(k: string): string | null {
  try { return localStorage.getItem(k); } catch { return null; }
}
export function lsSet(k: string, v: string | null) {
  try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ }
}

interface Props {
  bundleKey: string;
  // Game record for notes; falls back to manifest.game.
  gameId?: string | null;
  // Element id of the comments section (for "jump to comments").
  commentsAnchorId?: string;
  initialLang?: string | null;
  // Translation desk (src/components/Translate): click a paragraph to pick it instead of reading,
  // report pages scrolled into view, bump to refetch baked edits after the desk changed a text.
  pickPara?: ((key: string) => void) | null;
  onPageSeen?: (page: number) => void;
  editsReload?: number;
}

interface SearchHit { page: number; box: [number, number, number, number]; before: string; match: string; after: string }

export default function StaticViewer({
  bundleKey, gameId: gameIdProp, commentsAnchorId, initialLang, pickPara, onPageSeen, editsReload,
}: Props) {
  const { user, isModerator } = useContext(AuthContext);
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
  const [vw, setVw] = useState(typeof window !== 'undefined' ? window.innerWidth : 1200);
  const columnRef = useRef<HTMLDivElement>(null);
  const pageEls = useRef<Map<number, HTMLDivElement>>(new Map());
  const pendingJump = useRef<{ page: number; y: number } | null>(null);

  // ---- load ----
  useEffect(() => {
    let off = false;
    setManifest(undefined);
    fetchManifest(bundleKey)
      .then((m) => {
        if (off) return;
        setManifest(m);
        if (!m) return;
        const langs = Object.keys(m.langs);
        const pick = initialLang ?? lsGet('sv.lang');
        setLang(pick && langs.includes(pick) ? pick : null);
      })
      .catch((e) => !off && setError(String(e)));
    return () => { off = true; };
  }, [bundleKey, initialLang]);

  useEffect(() => {
    if (!editsReload) return;
    let off = false;
    fetchManifest(bundleKey, true)
      .then((m) => { if (!off && m) setManifest((prev) => (prev ? { ...prev, edits: m.edits } : m)); })
      .catch(() => {});
    return () => { off = true; };
  }, [bundleKey, editsReload]);

  useEffect(() => { onPageSeen?.(current); }, [current, onPageSeen]);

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

  // ---- layout measurements ----
  useLayoutEffect(() => {
    const el = columnRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setColumnW(el.clientWidth));
    ro.observe(el);
    const onR = () => setVw(window.innerWidth);
    window.addEventListener('resize', onR);
    return () => { ro.disconnect(); window.removeEventListener('resize', onR); };
  }, [manifest]);

  const total = manifest?.pages.length ?? 0;
  const visibleCount = Math.min(shown, total);
  const maxPageW = useMemo(() => Math.max(1, ...(manifest?.pages.map((p) => p.w) ?? [1])), [manifest]);
  const fitW = Math.min(columnW || COLUMN_MAX, maxPageW);
  const railMode = mode === 'fit' && (vw - fitW) / 2 >= RAIL_W + 32;
  const sizes = mode === 'orig' ? `${maxPageW}px` : mode === 'wide' ? '100vw' : `${Math.round(fitW)}px`;

  // 100vw includes the scrollbar → "Full width" needs its width as a CSS var (same as GameContent).
  useEffect(() => {
    const measure = () => {
      const sbw = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
      document.documentElement.style.setProperty('--scrollbar-width', `${sbw}px`);
    };
    measure();
    window.addEventListener('resize', measure);
    const ro = new ResizeObserver(measure);
    ro.observe(document.documentElement);
    return () => { window.removeEventListener('resize', measure); ro.disconnect(); };
  }, []);

  // ---- current page tracking ----
  useEffect(() => {
    if (!manifest) return;
    const io = new IntersectionObserver(
      (es) => {
        for (const e of es) {
          if (e.isIntersecting) setCurrent(Number((e.target as HTMLElement).dataset.page));
        }
      },
      { rootMargin: '-45% 0px -54% 0px' },
    );
    pageEls.current.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [manifest, visibleCount, mode]);

  // ---- jumps ----
  const scrollToPage = useCallback((page: number, yFrac = 0) => {
    const el = pageEls.current.get(page);
    if (!el) {
      pendingJump.current = { page, y: yFrac };
      return;
    }
    const r = el.getBoundingClientRect();
    window.scrollTo({ top: window.scrollY + r.top + r.height * yFrac - 90, behavior: 'auto' });
  }, []);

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

  const jumpToComments = () => {
    const el = commentsAnchorId ? document.getElementById(commentsAnchorId) : null;
    if (el) el.scrollIntoView({ behavior: 'auto', block: 'start' });
    else window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' });
  };

  // ---- patches ----
  const patchFor = useCallback((key: string): OverlayPatch | undefined => {
    if (key in drafts) return drafts[key];
    const a = edits['*']?.[key];
    const b = lang ? edits[lang]?.[key] : undefined;
    return a || b ? { ...a, ...b } : undefined;
  }, [drafts, edits, lang]);
  useEffect(() => { setPatchVersion((v) => v + 1); }, [drafts, edits, lang]);

  const onDraft = useCallback((key: string, patch: OverlayPatch) => {
    setDrafts((d) => ({ ...d, [key]: patch }));
  }, []);
  const onSelectPara = useCallback((key: string | null, para?: OverlayPara) => {
    setSelected(key ? { key, para } : null);
  }, []);

  const chooseLang = (l: string | null) => {
    setLang(l);
    lsSet('sv.lang', l ?? '');
    setDrafts({});
    setSelected(null);
    if (!l) setEditing(false);
  };
  const chooseMode = (m: ViewMode) => { setMode(m); lsSet('sv.mode', m); };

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

  const onNoteClick = (id: string) => setActiveNote((a) => (a === id ? null : id));

  return (
    <Box sx={{ width: '100%', '@keyframes svFlash': { '0%': { opacity: 1 }, '70%': { opacity: 1 }, '100%': { opacity: 0 } } }}>
      {/* ---- toolbar ---- */}
      <Paper
        variant="outlined"
        sx={{ p: 1, mb: 1.5, display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center', bgcolor: 'background.paper' }}
      >
        <TranslateIcon fontSize="small" sx={{ opacity: 0.7 }} />
        <Select
          size="small"
          value={lang ?? ''}
          displayEmpty
          onChange={(e) => chooseLang((e.target.value as string) || null)}
          sx={{ minWidth: 150 }}
        >
          <MenuItem value="">Original ({LANG_NAMES[manifest.srcLang] ?? manifest.srcLang})</MenuItem>
          {langs.map((l) => (
            <MenuItem key={l} value={l}>{LANG_NAMES[l] ?? l}</MenuItem>
          ))}
        </Select>
        {langMeta && !langMeta.reviewed && (
          <Chip size="small" color="warning" variant="outlined" label="machine translation" />
        )}
        {lang && canHover && (
          <FormControlLabel
            sx={{ ml: 0 }}
            control={<Checkbox size="small" checked={peek} onChange={(e) => { setPeek(e.target.checked); lsSet('sv.peek', e.target.checked ? '1' : '0'); }} />}
            label={<Typography variant="body2">hover shows original</Typography>}
          />
        )}
        <Box sx={{ flex: 1 }} />
        <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && chooseMode(v)}>
          <ToggleButton value="fit">Column</ToggleButton>
          <ToggleButton value="wide">Full width</ToggleButton>
          <ToggleButton value="orig">1:1</ToggleButton>
        </ToggleButtonGroup>
        <Tooltip title="Search text"><IconButton onClick={() => setSearchOpen(true)}><SearchIcon /></IconButton></Tooltip>
        <Tooltip title="Download originals"><IconButton onClick={() => setDlOpen(true)}><DownloadIcon /></IconButton></Tooltip>
        {gameId && notesSupported && (
          <Tooltip title={notesVisible ? 'Hide page notes' : 'Show page notes'}>
            <IconButton
              color={notesVisible ? 'primary' : 'default'}
              onClick={() => { setNotesVisible((v) => { lsSet('sv.notes', v ? '0' : '1'); return !v; }); }}
            >
              <StickyNote2OutlinedIcon />
            </IconButton>
          </Tooltip>
        )}
        {canNote && (
          <Tooltip title={drawingNote ? 'Cancel' : 'Add a note to a spot: drag a box on the page'}>
            <IconButton color={drawingNote ? 'secondary' : 'default'} onClick={() => { setDrawingNote((v) => !v); setNotesVisible(true); }}>
              <AddCommentOutlinedIcon />
            </IconButton>
          </Tooltip>
        )}
        {isModerator && lang && (
          <Tooltip title="Edit translation boxes (moderators)">
            <IconButton color={editing ? 'warning' : 'default'} onClick={() => { setEditing((v) => !v); setSelected(null); }}>
              <EditIcon />
            </IconButton>
          </Tooltip>
        )}
      </Paper>

      {suggested && (
        <Alert
          severity="info"
          icon={<TranslateIcon />}
          sx={{ mb: 1.5 }}
          action={<Button color="inherit" size="small" onClick={() => chooseLang(suggested)}>Switch</Button>}
          onClose={() => { lsSet('sv.lang', ''); setSuggestOff(true); }}
        >
          This game is available in {LANG_NAMES[suggested] ?? suggested}.
        </Alert>
      )}
      {drawingNote && (
        <Alert severity="info" sx={{ mb: 1.5 }} onClose={() => setDrawingNote(false)}>
          Drag a box over the spot you want to comment on (tap on phones).
        </Alert>
      )}

      {/* ---- pages ---- */}
      <Box
        ref={columnRef}
        sx={{
          display: 'flex', flexDirection: 'column', gap: '12px',
          alignItems: mode === 'orig' ? 'flex-start' : 'center',
          ...(mode === 'wide' && {
            width: 'calc(100vw - var(--scrollbar-width, 0px))',
            position: 'relative', left: '50%', transform: 'translateX(-50%)',
          }),
          ...(mode === 'orig' && { overflowX: 'auto', overscrollBehaviorX: 'contain' }),
        }}
      >
        {manifest.pages.slice(0, visibleCount).map((p, i) => (
          <Box key={i} sx={{ position: 'relative', width: mode === 'fit' ? `min(100%, ${p.w}px)` : mode === 'wide' ? '100%' : 'auto' }}>
            <StaticPage
              bundleKey={bundleKey}
              page={p}
              idx={i}
              mode={mode}
              sizes={sizes}
              lang={lang}
              trFile={lang ? manifest.langs[lang]?.files[i] ?? null : null}
              patchFor={patchFor}
              patchVersion={patchVersion}
              peek={peek}
              editing={editing}
              onPick={pickPara ?? undefined}
              selectedPara={selected?.key ?? null}
              onSelectPara={onSelectPara}
              onDraft={onDraft}
              notes={notes.filter((n) => n.anchor.page === i)}
              notesVisible={notesVisible}
              activeNote={activeNote}
              onNoteClick={onNoteClick}
              drawingNote={drawingNote}
              onNoteRect={(page, b) => { setDrawingNote(false); setPendingNote({ page, b }); }}
              highlight={highlight}
              pageRef={(el) => { if (el) pageEls.current.set(i, el); else pageEls.current.delete(i); }}
            />
            {railMode && notesVisible && (
              <NotesRail
                notes={notes.filter((n) => n.anchor.page === i)}
                active={activeNote}
                onActivate={setActiveNote}
                canDelete={(n) => !!user && (n.author?.id === user.id || isModerator)}
                onDelete={async (n) => { await deleteNote(n.id); reloadNotes(); }}
              />
            )}
          </Box>
        ))}
      </Box>

      {visibleCount < total && (
        <Stack direction="row" spacing={1.5} justifyContent="center" alignItems="center" sx={{ py: 3 }}>
          <Typography variant="body2" color="text.secondary">Pages 1–{visibleCount} of {total}</Typography>
          <Button variant="contained" onClick={() => setShown((s) => s + PAGE_STEP)}>
            Next {Math.min(PAGE_STEP, total - visibleCount)}
          </Button>
          <Button variant="outlined" onClick={() => setShown(total)}>Show all ({total})</Button>
        </Stack>
      )}

      {/* ---- floating navigation ---- */}
      <Paper
        elevation={6}
        sx={{
          position: 'fixed', right: 16, bottom: 'calc(16px + env(safe-area-inset-bottom))', zIndex: 1100,
          display: 'flex', alignItems: 'center', borderRadius: 6, px: 0.5, bgcolor: 'rgba(20,22,26,.88)',
          backdropFilter: 'none',
        }}
      >
        <Tooltip title="Go to page">
          <Button size="small" startIcon={<GridViewIcon />} onClick={() => setNavOpen(true)} sx={{ color: '#fff', minWidth: 0 }}>
            {current + 1}/{total}
          </Button>
        </Tooltip>
        <Tooltip title="Search"><IconButton size="small" sx={{ color: '#fff' }} onClick={() => setSearchOpen(true)}><SearchIcon fontSize="small" /></IconButton></Tooltip>
        <Tooltip title="Jump to comments"><IconButton size="small" sx={{ color: '#fff' }} onClick={jumpToComments}><ChatBubbleOutlineIcon fontSize="small" /></IconButton></Tooltip>
        <Tooltip title="Top"><IconButton size="small" sx={{ color: '#fff' }} onClick={() => window.scrollTo({ top: 0 })}><VerticalAlignTopIcon fontSize="small" /></IconButton></Tooltip>
      </Paper>

      <PageNavDialog
        open={navOpen}
        onClose={() => setNavOpen(false)}
        manifest={manifest}
        current={current}
        onPick={(i) => { setNavOpen(false); jumpTo(i); }}
      />
      <DownloadDialog open={dlOpen} onClose={() => setDlOpen(false)} manifest={manifest} />
      <SearchDialog
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        manifest={manifest}
        lang={lang}
        onPick={(h) => {
          setSearchOpen(false);
          const p = manifest.pages[h.page];
          setHighlight({ page: h.page, box: h.box, nonce: Date.now() });
          jumpTo(h.page, Math.max(0, h.box[1] / p.h - 0.08));
        }}
      />

      {/* pins mode: tapping a pin opens the note in a bottom sheet */}
      <Drawer
        anchor="bottom"
        open={!railMode && !!activeNote && notesVisible}
        onClose={() => setActiveNote(null)}
        PaperProps={{ sx: { maxHeight: '60vh', p: 2, borderTopLeftRadius: 12, borderTopRightRadius: 12 } }}
      >
        {notes.filter((n) => n.id === activeNote).map((n) => (
          <NoteCard
            key={n.id}
            note={n}
            canDelete={!!user && (n.author?.id === user.id || isModerator)}
            onDelete={async () => { await deleteNote(n.id); setActiveNote(null); reloadNotes(); }}
          />
        ))}
      </Drawer>

      <NewNoteDialog
        anchor={pendingNote}
        onClose={() => setPendingNote(null)}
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
          bundleKey={bundleKey}
          lang={lang}
          paraKey={selected.key}
          para={selected.para}
          patch={patchFor(selected.key) ?? {}}
          dirty={selected.key in drafts}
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

// ---------------------------------------------------------------------------------------------

export function NoteCard({ note, canDelete, onDelete }: { note: PageNote; canDelete: boolean; onDelete: () => void }) {
  const a = note.author;
  const avatar = a?.avatar && a.collectionId ? `/api/files/${a.collectionId}/${a.id}/${a.avatar}?thumb=100x100` : undefined;
  return (
    <Box>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
        <Avatar src={avatar} sx={{ width: 22, height: 22, fontSize: 12 }}>{(a?.username ?? '?')[0]?.toUpperCase()}</Avatar>
        <Typography variant="caption" sx={{ fontWeight: 600 }}>{a?.name || a?.username || 'Anonymous'}</Typography>
        <Typography variant="caption" color="text.secondary">{note.created.slice(0, 10)}</Typography>
        <Box sx={{ flex: 1 }} />
        {canDelete && (
          <Button size="small" color="error" onClick={onDelete} sx={{ minWidth: 0, py: 0 }}>Delete</Button>
        )}
      </Stack>
      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{note.content}</Typography>
      {note.replies > 0 && (
        <Typography variant="caption" color="text.secondary">{note.replies} repl{note.replies === 1 ? 'y' : 'ies'} in the comments</Typography>
      )}
    </Box>
  );
}

// Right-hand rail beside the page: each card aims at its anchor's height; overlapping cards push
// down (Google Docs style). Absolutely positioned inside the page wrapper → scrolls with the page.
export function NotesRail({
  notes, active, onActivate, canDelete, onDelete,
}: {
  notes: PageNote[];
  active: string | null;
  onActivate: (id: string | null) => void;
  canDelete: (n: PageNote) => boolean;
  onDelete: (n: PageNote) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const refs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [tops, setTops] = useState<Record<string, number>>({});
  const sorted = useMemo(() => [...notes].sort((a, b) => a.anchor.b[1] - b.anchor.b[1]), [notes]);

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const place = () => {
      const H = el.clientHeight;
      const next: Record<string, number> = {};
      let floor = 0;
      for (const n of sorted) {
        const h = refs.current.get(n.id)?.offsetHeight ?? 60;
        const want = n.anchor.b[1] * H;
        const top = Math.max(want, floor);
        next[n.id] = top;
        floor = top + h + 8;
      }
      setTops(next);
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [sorted]);

  if (!notes.length) return null;
  return (
    <Box ref={wrap} sx={{ position: 'absolute', top: 0, bottom: 0, left: 'calc(100% + 16px)', width: RAIL_W }}>
      {sorted.map((n) => (
        <Paper
          key={n.id}
          ref={(el: HTMLDivElement | null) => { if (el) refs.current.set(n.id, el); else refs.current.delete(n.id); }}
          variant="outlined"
          onMouseEnter={() => onActivate(n.id)}
          onMouseLeave={() => onActivate(null)}
          sx={{
            position: 'absolute', left: 0, right: 0, top: tops[n.id] ?? n.anchor.b[1] * 100 + '%', p: 1,
            bgcolor: active === n.id ? 'rgba(79,140,255,.16)' : 'rgba(30,32,38,.72)',
            borderColor: active === n.id ? '#4f8cff' : 'divider', transition: 'background .15s, border-color .15s',
          }}
        >
          <NoteCard note={n} canDelete={canDelete(n)} onDelete={() => onDelete(n)} />
        </Paper>
      ))}
    </Box>
  );
}

export function NewNoteDialog({
  anchor, onClose, onSubmit,
}: { anchor: NoteAnchor | null; onClose: () => void; onSubmit: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (anchor) { setText(''); setErr(null); } }, [anchor]);
  return (
    <Dialog open={!!anchor} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Note on page {anchor ? anchor.page + 1 : ''}</DialogTitle>
      <DialogContent>
        <TextField
          autoFocus fullWidth multiline minRows={3} value={text} onChange={(e) => setText(e.target.value)}
          placeholder="What about this spot?" inputProps={{ maxLength: 2000 }}
        />
        <Typography variant="caption" color="text.secondary">Posted as a regular comment, pinned to this spot.</Typography>
        {err && <Alert severity="error" sx={{ mt: 1 }}>{err}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          disabled={!text.trim() || busy}
          onClick={async () => {
            setBusy(true);
            setErr(null);
            try { await onSubmit(text.trim()); } catch (e) { setErr(String((e as Error).message ?? e)); }
            setBusy(false);
          }}
        >
          Post
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function PageNavDialog({
  open, onClose, manifest, current, onPick,
}: { open: boolean; onClose: () => void; manifest: BundleManifest; current: number; onPick: (i: number) => void }) {
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle sx={{ display: 'flex', alignItems: 'center' }}>
        Pages <Box sx={{ flex: 1 }} /><IconButton onClick={onClose}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 1.5 }}>
          {manifest.pages.map((p, i) => (
            <Box
              key={i}
              onClick={() => onPick(i)}
              sx={{
                cursor: 'pointer', borderRadius: 1, overflow: 'hidden', position: 'relative',
                outline: i === current ? '2px solid #4f8cff' : '1px solid rgba(255,255,255,.12)',
                aspectRatio: '3 / 4', bgcolor: '#111',
              }}
            >
              <img
                src={fileUrl(manifest.key, p.thumb)} loading="lazy" alt=""
                style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top', display: 'block' }}
              />
              <Box sx={{ position: 'absolute', left: 4, bottom: 4, px: 0.75, borderRadius: 1, bgcolor: 'rgba(0,0,0,.75)', fontSize: 12 }}>
                {i + 1}
              </Box>
            </Box>
          ))}
        </Box>
      </DialogContent>
    </Dialog>
  );
}

export function DownloadDialog({ open, onClose, manifest }: { open: boolean; onClose: () => void; manifest: BundleManifest }) {
  const [busy, setBusy] = useState(false);
  const urls = manifest.pages.map((p) => fileUrl(manifest.key, p.orig));
  const downloadAll = async () => {
    setBusy(true);
    for (let i = 0; i < urls.length; i++) {
      const a = document.createElement('a');
      a.href = urls[i];
      a.download = manifest.pages[i].name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      await new Promise((r) => setTimeout(r, 600));
    }
    setBusy(false);
  };
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Original files</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          The viewer shows resized copies for speed; these are the original lossless pages exactly as uploaded.
        </Typography>
        <List dense sx={{ maxHeight: 360, overflow: 'auto' }}>
          {manifest.pages.map((p, i) => (
            <ListItemButton key={i} component="a" href={urls[i]} download={p.name}>
              <ListItemText primary={`${i + 1}. ${p.name}`} secondary={`${p.w}×${p.h}`} />
              <DownloadIcon fontSize="small" />
            </ListItemButton>
          ))}
        </List>
      </DialogContent>
      <DialogActions>
        <Typography variant="caption" color="text.secondary" sx={{ mr: 'auto', pl: 2 }}>
          The browser may ask to allow multiple downloads.
        </Typography>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" disabled={busy} onClick={downloadAll} startIcon={<DownloadIcon />}>
          Download all ({urls.length})
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function SearchDialog({
  open, onClose, manifest, lang, onPick,
}: { open: boolean; onClose: () => void; manifest: BundleManifest; lang: string | null; onPick: (h: SearchHit) => void }) {
  const [q, setQ] = useState('');
  const [data, setData] = useState<{ texts: (PageText | null)[]; trs: (PageTr | null)[] } | null>(null);
  const [loaded, setLoaded] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    let off = false;
    setData(null);
    setLoaded(0);
    const pages = manifest.pages;
    const trFiles = lang ? manifest.langs[lang]?.files ?? [] : [];
    (async () => {
      const texts: (PageText | null)[] = new Array(pages.length).fill(null);
      const trs: (PageTr | null)[] = new Array(pages.length).fill(null);
      let next = 0;
      let done = 0;
      const worker = async () => {
        while (next < pages.length) {
          const i = next++;
          const tf = pages[i].text;
          const rf = trFiles[i];
          [texts[i], trs[i]] = await Promise.all([
            tf ? fetchBundleJson<PageText>(manifest.key, tf).catch(() => null) : null,
            rf ? fetchBundleJson<PageTr>(manifest.key, rf).catch(() => null) : null,
          ]);
          if (!off) setLoaded(++done);
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      if (!off) setData({ texts, trs });
    })();
    return () => { off = true; };
  }, [open, manifest, lang]);

  const hits = useMemo<SearchHit[]>(() => {
    const needle = q.trim().toLowerCase();
    if (!data || needle.length < 2) return [];
    const out: SearchHit[] = [];
    data.texts.forEach((t, pi) => {
      if (!t) return;
      const tr = data.trs[pi];
      for (const p of t.paras) {
        const v = tr?.[String(p.id)];
        const trText = v == null ? '' : typeof v === 'string' ? v : v.t;
        for (const s of [trText, p.src]) {
          const at = s.toLowerCase().indexOf(needle);
          if (at >= 0) {
            out.push({
              page: pi, box: p.b,
              before: (at > 40 ? '…' : '') + s.slice(Math.max(0, at - 40), at),
              match: s.slice(at, at + needle.length),
              after: s.slice(at + needle.length, at + needle.length + 60) + (s.length > at + needle.length + 60 ? '…' : ''),
            });
            break;
          }
        }
        if (out.length >= 300) return;
      }
    });
    return out;
  }, [q, data]);

  const withText = manifest.pages.filter((p) => p.text).length;
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" TransitionProps={{ onEntered: () => inputRef.current?.focus() }}>
      <DialogTitle>Search in the game</DialogTitle>
      <DialogContent>
        <TextField
          inputRef={inputRef} fullWidth size="small" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder={lang ? `Search original and ${LANG_NAMES[lang] ?? lang}` : 'Search text'}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon /></InputAdornment> }}
        />
        {!data && withText > 0 && <LinearProgress variant="determinate" value={(loaded / manifest.pages.length) * 100} sx={{ mt: 1 }} />}
        {withText === 0 && <Alert severity="info" sx={{ mt: 1 }}>This game has no text layer yet.</Alert>}
        <List dense sx={{ mt: 1, maxHeight: 420, overflow: 'auto' }}>
          {hits.map((h, i) => (
            <ListItemButton key={i} onClick={() => onPick(h)}>
              <ListItemText
                primary={<span>{h.before}<mark>{h.match}</mark>{h.after}</span>}
                secondary={`Page ${h.page + 1}`}
              />
            </ListItemButton>
          ))}
          {data && q.trim().length >= 2 && !hits.length && (
            <Typography variant="body2" color="text.secondary" sx={{ p: 1 }}>Nothing found.</Typography>
          )}
        </List>
      </DialogContent>
    </Dialog>
  );
}

interface EditRow { id: string; lang: string; para: string; patch: OverlayPatch | null; author: string; created: string }

export function EditorPanel({
  bundleKey, lang, paraKey, para, patch, dirty, onChange, onDiscard, onSaved, onClose,
}: {
  bundleKey: string;
  lang: string;
  paraKey: string;
  para?: OverlayPara;
  patch: OverlayPatch;
  dirty: boolean;
  onChange: (p: OverlayPatch) => void;
  onDiscard: () => void;
  onSaved: (editsFile: string) => void;
  onClose: () => void;
}) {
  const [allLangs, setAllLangs] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [history, setHistory] = useState<EditRow[] | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => { setShowHistory(false); setErr(null); }, [paraKey]);

  const save = async (p: OverlayPatch | null) => {
    setBusy(true);
    setErr(null);
    try {
      let body = p;
      if (allLangs && p) {
        // '*' carries geometry only; text stays per language
        const { text: _t, ...geo } = p;
        void _t;
        body = geo;
      }
      const res = await authedFetch(`/api/static/${bundleKey}/edits`, {
        method: 'POST',
        body: JSON.stringify({ lang: allLangs ? '*' : lang, para: paraKey, patch: body }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
      setHistory(null);
      onSaved(j.edits);
    } catch (e) {
      setErr(String((e as Error).message ?? e));
    }
    setBusy(false);
  };

  const loadHistory = async () => {
    setShowHistory((v) => !v);
    if (history) return;
    const res = await authedFetch(`/api/static/${bundleKey}/edits`);
    const j = await res.json().catch(() => ({ items: [] }));
    setHistory(j.items ?? []);
  };

  const fs = patch.fs ?? 1;
  const text = patch.text ?? para?.text ?? '';
  return (
    <Paper
      elevation={12}
      sx={{
        position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: 'calc(72px + env(safe-area-inset-bottom))',
        width: 'min(640px, calc(100vw - 24px))', zIndex: 1200, p: 1.5, bgcolor: 'rgba(24,26,31,.97)',
      }}
    >
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <Typography variant="subtitle2">Paragraph {paraKey}</Typography>
        {dirty && <Chip size="small" color="warning" label="unsaved" />}
        <Box sx={{ flex: 1 }} />
        <Tooltip title="History"><IconButton size="small" onClick={loadHistory}><HistoryIcon fontSize="small" /></IconButton></Tooltip>
        <IconButton size="small" onClick={onClose}><CloseIcon fontSize="small" /></IconButton>
      </Stack>
      {para?.src && (
        <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1, maxHeight: 60, overflow: 'auto' }}>
          {para.src}
        </Typography>
      )}
      <TextField
        fullWidth multiline minRows={2} maxRows={6} size="small" value={text}
        onChange={(e) => onChange({ ...patch, text: e.target.value })}
        helperText="New line = force a line break (a title glued to its description)."
      />
      <Stack direction="row" alignItems="center" spacing={2} sx={{ mt: 1, flexWrap: 'wrap' }}>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ minWidth: 200 }}>
          <Typography variant="caption">Size</Typography>
          <Slider
            size="small" min={0.5} max={1.8} step={0.02} value={fs}
            onChange={(_, v) => onChange({ ...patch, fs: v as number })}
            sx={{ width: 140 }}
          />
          <Typography variant="caption">{Math.round(fs * 100)}%</Typography>
        </Stack>
        <ToggleButtonGroup
          size="small" exclusive value={patch.align ?? null}
          onChange={(_, v) => onChange({ ...patch, align: v ?? undefined })}
        >
          <ToggleButton value="left"><FormatAlignLeftIcon fontSize="small" /></ToggleButton>
          <ToggleButton value="center"><FormatAlignCenterIcon fontSize="small" /></ToggleButton>
          <ToggleButton value="right"><FormatAlignRightIcon fontSize="small" /></ToggleButton>
        </ToggleButtonGroup>
        <FormControlLabel
          control={<Checkbox size="small" checked={!!patch.hide} onChange={(e) => onChange({ ...patch, hide: e.target.checked || undefined, show: undefined })} />}
          label={<Typography variant="caption">keep original (art)</Typography>}
        />
        {para?.skipped && !patch.hide && (
          <FormControlLabel
            control={<Checkbox size="small" checked={!!patch.show} onChange={(e) => onChange({ ...patch, show: e.target.checked || undefined })} />}
            label={<Typography variant="caption">force show</Typography>}
          />
        )}
      </Stack>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>
        Drag the box to move it; the corner handle turns it into a free box where the text wraps.
      </Typography>
      {err && <Alert severity="error" sx={{ mt: 1 }}>{err}</Alert>}
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1, flexWrap: 'wrap' }}>
        <FormControlLabel
          control={<Checkbox size="small" checked={allLangs} onChange={(e) => setAllLangs(e.target.checked)} />}
          label={<Typography variant="caption">position for all languages</Typography>}
        />
        <Box sx={{ flex: 1 }} />
        <Button size="small" disabled={busy} onClick={() => save(null)} color="inherit">Reset to auto</Button>
        {dirty && <Button size="small" disabled={busy} onClick={onDiscard}>Discard</Button>}
        <Button size="small" variant="contained" disabled={busy || !dirty} onClick={() => save(patch)}>Save</Button>
      </Stack>
      {showHistory && (
        <Box sx={{ mt: 1, maxHeight: 180, overflow: 'auto', borderTop: 1, borderColor: 'divider', pt: 1 }}>
          {!history && <CircularProgress size={18} />}
          {history?.filter((h) => h.para === paraKey).map((h) => (
            <Stack key={h.id} direction="row" spacing={1} alignItems="center">
              <Typography variant="caption" sx={{ minWidth: 120 }}>{h.created.slice(0, 16)}</Typography>
              <Typography variant="caption" sx={{ minWidth: 70 }}>{h.author || '—'}</Typography>
              <Typography variant="caption" sx={{ minWidth: 24 }}>{h.lang}</Typography>
              <Typography variant="caption" sx={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {h.patch ? JSON.stringify(h.patch) : 'reset'}
              </Typography>
              <Button size="small" onClick={() => onChange(h.patch ?? {})}>Load</Button>
            </Stack>
          ))}
          {history && !history.some((h) => h.para === paraKey) && (
            <Typography variant="caption" color="text.secondary">No saved edits for this paragraph.</Typography>
          )}
        </Box>
      )}
    </Paper>
  );
}
