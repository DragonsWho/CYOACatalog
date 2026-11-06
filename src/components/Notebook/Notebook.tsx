// Notebook frame: wraps a page. PC (≥1200px) – a column on the LEFT that pushes the page (the right
// edge belongs to the chat drawer). Phone/narrow – a score bar above the safe area + a sheet opened
// by tap (no swipe-up from the screen bottom: that is the OS's gesture zone).
// Concept: wiki/reports/2026-10-12_notebook-concept-v2.md.

import { ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Button, ButtonBase, Chip, Collapse, Dialog, DialogActions, DialogContent, Divider, IconButton, InputBase, ListItemIcon, Menu, MenuItem,
  Snackbar, Stack, Tooltip, Typography, alpha, useMediaQuery, useTheme,
} from '@mui/material';
import KeyboardArrowUp from '@mui/icons-material/KeyboardArrowUp';
import KeyboardArrowDown from '@mui/icons-material/KeyboardArrowDown';
import Undo from '@mui/icons-material/Undo';
import CasinoOutlined from '@mui/icons-material/CasinoOutlined';
import ContentCopy from '@mui/icons-material/ContentCopy';
import ImageOutlined from '@mui/icons-material/ImageOutlined';
import LinkIcon from '@mui/icons-material/Link';
import Add from '@mui/icons-material/Add';
import CallSplit from '@mui/icons-material/CallSplit';
import Close from '@mui/icons-material/Close';
import BookmarkAddOutlined from '@mui/icons-material/BookmarkAddOutlined';
import MenuBook from '@mui/icons-material/MenuBookOutlined';
import ChevronLeft from '@mui/icons-material/ChevronLeft';
import Edit from '@mui/icons-material/EditOutlined';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import { createPortal } from 'react-dom';
import { useVisualViewportScale } from '../../utils/useVisualViewportScale';
import type { BundleManifest } from '../StaticViewer/bundle';
import { roll } from './parse';
import type { Intent } from './parse';
import {
  Currency, GameMeta, Note, NbData, Ref, RunState, activeRunId, addCurrency, addNote, chipToken, createRun, deleteNote, deleteRun, deriveRun,
  encodeBuild, fmt, forkRun, redoLast, gameRuns, patchNote, push, refsOf, renameCurrency, renameRun, restoreNote, runAsText, setActive, setStart, undo, useNb,
} from './store';
import { CurrencyEditor, JournalRow, MentionInput, NoteRow, RunComposer, ago, buzz } from './parts';
import { renderBuildCard } from './buildImage';

export interface NbCtx {
  game: GameMeta | null;
  manifest: BundleManifest | null; // static games: picks, build image
  onJump: (page: number, b: number[]) => void;
  onOpenGame: (id: string) => void;
  buildLink?: (code: string) => string;
}

// ---------------------------------------------------------------- toasts (any module can raise one)

export interface Toast { text: ReactNode; action?: { label: string; fn: () => void }; at: number }
let toastSink: ((t: Toast) => void) | null = null;
export function nbToast(text: ReactNode, action?: Toast['action']) { toastSink?.({ text, action, at: Date.now() }); }

// "open the editor of this currency" from outside (a pick that created a new currency)
const UiCtx = createContext<{ editCurrency: (id: string) => void; openSheet: (tab?: Tab) => void }>({ editCurrency: () => {}, openSheet: () => {} });
export const useNbUi = () => useContext(UiCtx);
let externalEdit: ((id: string) => void) | null = null;
export function nbEditCurrency(id: string) { externalEdit?.(id); }

// The page's own controls (pages, language, reading mode) live in the SAME bottom bar as the score:
// one bar, never two stacked. <NbBarSlot> portals them in; on PC they float as a small pill.
const BarCtx = createContext<HTMLElement | null>(null);
export function NbBarSlot({ children }: { children: ReactNode }) {
  const el = useContext(BarCtx);
  return el ? createPortal(children, el) : null;
}

type Tab = 'run' | 'desk';
const SHEET_H = 0.62;

function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const f = () => setInset(Math.max(0, window.innerHeight - vv.height - vv.offsetTop));
    vv.addEventListener('resize', f);
    vv.addEventListener('scroll', f);
    return () => { vv.removeEventListener('resize', f); vv.removeEventListener('scroll', f); };
  }, []);
  return inset;
}

export default function NotebookFrame({ ctx, children, deskOpenSignal }: { ctx: NbCtx; children: ReactNode; deskOpenSignal?: number }) {
  const theme = useTheme();
  const wide = useMediaQuery('(min-width:1200px)');
  const d = useNb();
  const game = ctx.game;
  const runId = game ? activeRunId(d, game.id) : null;
  const st = useMemo(() => (runId ? deriveRun(d, runId) : null), [d, runId]);

  const [colOpen, setColOpen] = useState(true);
  const [sheet, setSheet] = useState<false | 'half' | 'full'>(false);
  const [tab, setTab] = useState<Tab>(game ? 'run' : 'desk');
  const [editing, setEditing] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [barEl, setBarEl] = useState<HTMLElement | null>(null);
  useEffect(() => { setTab(game ? 'run' : 'desk'); setEditing(null); }, [game]);
  useEffect(() => { toastSink = setToast; return () => { toastSink = null; }; }, []);

  const openSheet = useCallback((t?: Tab) => { if (t) setTab(t); if (wide) setColOpen(true); else setSheet((s) => s || 'half'); }, [wide]);
  const editCurrency = useCallback((id: string) => { setTab('run'); setEditing(id); openSheet(); }, [openSheet]);
  useEffect(() => { externalEdit = editCurrency; return () => { externalEdit = null; }; }, [editCurrency]);
  const firstSignal = useRef(deskOpenSignal);
  useEffect(() => { if (deskOpenSignal !== firstSignal.current) { firstSignal.current = deskOpenSignal; openSheet('desk'); } }, [deskOpenSignal, openSheet]);

  // phone "back" closes the sheet: one dummy history entry while it is open
  const pushed = useRef(false);
  useEffect(() => {
    if (wide) return undefined;
    if (sheet && !pushed.current) { history.pushState({ ...(history.state ?? {}), nbSheet: 1 }, ''); pushed.current = true; }
    if (!sheet && pushed.current) { pushed.current = false; if (history.state?.nbSheet) history.back(); }
    const pop = () => { if (pushed.current) { pushed.current = false; setSheet(false); setEditing(null); } };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, [sheet, wide]);

  const lastDice = useRef('d20');
  const doRoll = useCallback((f?: string) => {
    if (!game) return;
    const r = roll(f ?? lastDice.current);
    if (!r) return;
    lastDice.current = r.f;
    const run = activeRunId(d, game.id) ?? createRun(game.id);
    push(run, { k: 'roll', f: r.f, parts: r.parts, mod: r.mod, total: r.total });
    buzz(14);
    setToast({ text: <>🎲 <b style={{ fontSize: 18 }}>{r.total}</b>&nbsp;&nbsp;<span style={{ opacity: 0.7 }}>{r.f}{r.parts.length > 1 ? ` [${r.parts.join(' ')}]` : ''}</span></>, at: Date.now() });
  }, [d, game]);

  const doUndo = useCallback(() => {
    if (!st?.lastLive) return;
    const e = st.lastLive;
    undo(st.run.id);
    buzz(8);
    setToast({ text: `Took back: ${e.k === 'pick' ? e.label || 'choice' : e.k === 'roll' ? `roll ${e.total}` : e.k === 'note' ? 'note' : 'change'}`, action: { label: 'Redo', fn: () => redoLast(st.run.id) }, at: Date.now() });
  }, [st]);

  // keyboard: N toggles, Ctrl+Z undo, Esc closes (not while typing)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      if (e.key === 'Escape') { if (editing) { setEditing(null); return; } if (sheet) { setSheet(false); return; } }
      if (typing || e.altKey || e.metaKey) return;
      if (e.key.toLowerCase() === 'n' && !e.ctrlKey) { e.preventDefault(); if (wide) setColOpen((o) => !o); else setSheet((s) => (s ? false : 'half')); }
      if (e.key.toLowerCase() === 'z' && e.ctrlKey && !e.shiftKey && st?.lastLive) { e.preventDefault(); doUndo(); }
      if (e.key === '/' && wide) { const c = document.querySelector<HTMLTextAreaElement>('[data-nb-composer]'); if (c) { e.preventDefault(); setColOpen(true); c.focus(); } }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [wide, sheet, editing, st, doUndo]);

  const zoomed = useVisualViewportScale() > 1.05;
  const kb = useKeyboardInset();
  const ui = useMemo(() => ({ editCurrency, openSheet }), [editCurrency, openSheet]);

  const panel = (
    <Panel
      ctx={ctx} d={d} st={st} tab={tab} setTab={setTab} editing={editing} setEditing={setEditing}
      onRoll={doRoll} onUndo={doUndo} lastDice={lastDice.current} compact={!wide}
    />
  );

  const toastEl = (
    <Snackbar
      key={toast?.at} open={!!toast} autoHideDuration={toast?.action ? 5000 : 2600} onClose={(_, r) => r !== 'clickaway' && setToast(null)}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      sx={wide ? undefined : { bottom: `calc(env(safe-area-inset-bottom) + ${sheet ? `${Math.round(SHEET_H * 100)}vh` : '72px'}) !important` }}
      message={toast?.text}
      action={toast?.action && <Button size="small" onClick={() => { toast.action!.fn(); setToast(null); }}>{toast.action.label}</Button>}
    />
  );

  if (wide) {
    return (
      <UiCtx.Provider value={ui}>
        <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 2 }}>
          <Box
            component="aside" aria-label="Notebook"
            sx={{
              position: 'sticky', top: 76, height: 'calc(100vh - 92px)', width: colOpen ? 340 : 60, flexShrink: 0,
              transition: 'width .18s ease', borderRadius: 3, border: `1px solid ${theme.palette.divider}`,
              bgcolor: 'background.paper', overflow: 'hidden', display: 'flex', flexDirection: 'column',
            }}
          >
            {colOpen ? (
              <>
                <Stack direction="row" alignItems="center" sx={{ px: 1, pt: 0.75 }}>
                  <MenuBook fontSize="small" sx={{ opacity: 0.7, mx: 0.75 }} />
                  <Typography variant="subtitle2" sx={{ flex: 1, fontWeight: 800 }}>Notebook</Typography>
                  <Tooltip title="Collapse (N)"><IconButton size="small" onClick={() => setColOpen(false)} aria-label="Collapse notebook"><ChevronLeft /></IconButton></Tooltip>
                </Stack>
                {panel}
              </>
            ) : (
              <Rail st={st} onOpen={() => setColOpen(true)} onEdit={(id) => { setColOpen(true); setTab('run'); setEditing(id); }} />
            )}
          </Box>
          <Box sx={{ flex: 1, minWidth: 0 }}><BarCtx.Provider value={barEl}>{children}</BarCtx.Provider></Box>
        </Box>
        <Box
          ref={setBarEl}
          sx={{
            position: 'fixed', bottom: 16, left: '50%', transform: 'translateX(-50%)', zIndex: 1140, display: 'flex', gap: 0.5, p: 0.5,
            borderRadius: 4, bgcolor: alpha(theme.palette.background.paper, 0.97), border: `1px solid ${theme.palette.divider}`, boxShadow: '0 6px 24px rgba(0,0,0,.4)',
            '&:empty': { display: 'none' },
          }}
        />
        {toastEl}
      </UiCtx.Provider>
    );
  }

  const sheetH = sheet === 'full' ? '92vh' : `${Math.round(SHEET_H * 100)}vh`;
  return (
    <UiCtx.Provider value={ui}>
      <Box sx={{ pb: sheet ? sheetH : '76px' }}><BarCtx.Provider value={barEl}>{children}</BarCtx.Provider></Box>
      {game && !sheet && !zoomed && (
        <ScoreBar
          slotRef={setBarEl} st={st} game={game} onOpen={() => setSheet('half')} onUndo={doUndo} onRoll={() => doRoll()}
          onEdit={(id) => { setTab('run'); setEditing(id); setSheet('half'); }}
        />
      )}
      {sheet && (
        <Box
          role="dialog" aria-label="Notebook"
          sx={{
            position: 'fixed', left: 0, right: 0, bottom: kb, height: sheetH, maxHeight: `calc(100vh - ${kb}px - 40px)`, zIndex: 1150,
            bgcolor: 'background.paper', borderRadius: '18px 18px 0 0', boxShadow: '0 -8px 30px rgba(0,0,0,.45)',
            display: 'flex', flexDirection: 'column', pb: kb ? 0 : 'env(safe-area-inset-bottom)', animation: 'nbUp .18s ease-out',
            '@keyframes nbUp': { from: { transform: 'translateY(30%)', opacity: 0.4 }, to: { transform: 'none', opacity: 1 } },
          }}
        >
          <SheetHandle full={sheet === 'full'} onToggle={() => setSheet((s) => (s === 'full' ? 'half' : 'full'))} onClose={() => { setSheet(false); setEditing(null); }} />
          {panel}
        </Box>
      )}
      {toastEl}
    </UiCtx.Provider>
  );
}


// ---------------------------------------------------------------- phone: score bar + sheet handle

function ScoreBar({ slotRef, st, game, onOpen, onUndo, onRoll, onEdit }: {
  slotRef: (el: HTMLElement | null) => void; st: RunState | null; game: GameMeta; onOpen: () => void; onUndo: () => void; onRoll: () => void; onEdit: (id: string) => void;
}) {
  const theme = useTheme();
  return (
    <Box
      sx={{
        position: 'fixed', left: 8, right: 8, bottom: 'calc(env(safe-area-inset-bottom) + 8px)', zIndex: 1140, height: 52,
        borderRadius: 4, bgcolor: alpha(theme.palette.background.paper, 0.97), border: `1px solid ${theme.palette.divider}`,
        boxShadow: '0 6px 24px rgba(0,0,0,.4)', display: 'flex', alignItems: 'center', pl: 0.5, pr: 0.5, gap: 0.25,
        '& .nb-slot:not(:empty) ~ .nb-dice': { display: 'none' },
      }}
    >
      <Box ref={slotRef} className="nb-slot" sx={{ display: 'flex', alignItems: 'center', gap: 0.25, '&:empty': { display: 'none' } }} />
      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', gap: 0.5, overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }} data-no-gesture>
        {st && st.currencies.length ? st.currencies.map((c) => (
          <ButtonBase
            key={c.id} onClick={() => onEdit(c.id)} aria-label={`${c.name} ${fmt(c.value)}, edit`}
            sx={{ px: 1.25, height: 40, borderRadius: 3, flexShrink: 0, bgcolor: c.value < 0 ? alpha(theme.palette.error.main, 0.18) : 'action.hover', gap: 0.75 }}
          >
            <Typography variant="caption" color="text.secondary" noWrap sx={{ maxWidth: 90 }}>{c.name}</Typography>
            <Typography sx={{ fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: c.value < 0 ? 'error.light' : 'text.primary' }}>{fmt(c.value)}</Typography>
          </ButtonBase>
        )) : (
          <ButtonBase onClick={onOpen} sx={{ px: 1.25, height: 40, borderRadius: 3, justifyContent: 'flex-start', gap: 1 }}>
            <MenuBook fontSize="small" sx={{ opacity: 0.7 }} />
            <Typography variant="body2" color="text.secondary" noWrap sx={{ display: { xs: 'none', sm: 'block' } }}>
              {game.tap ? 'Tap a choice to count it' : 'Notes, dice and points'}
            </Typography>
          </ButtonBase>
        )}
      </Box>
      {st?.lastLive && <IconButton onClick={onUndo} aria-label="Take back the last action" sx={{ width: 44, height: 44 }}><Undo fontSize="small" /></IconButton>}
      <IconButton className="nb-dice" onClick={onRoll} aria-label="Roll the dice" sx={{ width: 44, height: 44 }}><CasinoOutlined fontSize="small" /></IconButton>
      <IconButton onClick={onOpen} aria-label="Open notebook" sx={{ width: 44, height: 44, bgcolor: 'action.selected' }}><KeyboardArrowUp /></IconButton>
    </Box>
  );
}

function SheetHandle({ full, onToggle, onClose }: { full: boolean; onToggle: () => void; onClose: () => void }) {
  // drag down on the handle (only there – never fights the page scroll) closes
  const y0 = useRef<number | null>(null);
  return (
    <Stack
      direction="row" alignItems="center" sx={{ px: 1, pt: 0.5, touchAction: 'none' }}
      onPointerDown={(e) => { y0.current = e.clientY; }}
      onPointerUp={(e) => { if (y0.current !== null && e.clientY - y0.current > 60) onClose(); y0.current = null; }}
    >
      <IconButton onClick={onToggle} aria-label={full ? 'Smaller' : 'Full height'} size="small">{full ? <KeyboardArrowDown /> : <KeyboardArrowUp />}</IconButton>
      <ButtonBase onClick={onToggle} sx={{ flex: 1, height: 28, borderRadius: 2 }} aria-hidden tabIndex={-1}>
        <Box sx={{ width: 40, height: 5, borderRadius: 3, bgcolor: 'text.disabled' }} />
      </ButtonBase>
      <IconButton onClick={onClose} aria-label="Close notebook" size="small"><Close /></IconButton>
    </Stack>
  );
}

// ---------------------------------------------------------------- PC: collapsed rail

function Rail({ st, onOpen, onEdit }: { st: RunState | null; onOpen: () => void; onEdit: (id: string) => void }) {
  return (
    <Stack alignItems="center" spacing={1} sx={{ py: 1 }}>
      <Tooltip title="Open notebook (N)" placement="right"><IconButton onClick={onOpen} aria-label="Open notebook"><MenuBook /></IconButton></Tooltip>
      {st?.currencies.map((c) => (
        <Tooltip key={c.id} title={c.name} placement="right">
          <ButtonBase onClick={() => onEdit(c.id)} sx={{ flexDirection: 'column', width: 48, py: 0.5, borderRadius: 2, bgcolor: 'action.hover' }}>
            <Typography sx={{ fontSize: 10, opacity: 0.7, maxWidth: 44 }} noWrap>{c.name}</Typography>
            <Typography sx={{ fontWeight: 800, fontSize: 15, color: c.value < 0 ? 'error.light' : 'text.primary' }}>{fmt(c.value)}</Typography>
          </ButtonBase>
        </Tooltip>
      ))}
    </Stack>
  );
}

// ---------------------------------------------------------------- the panel (same on PC and phone)

function Panel({ ctx, d, st, tab, setTab, editing, setEditing, onRoll, onUndo, lastDice, compact }: {
  ctx: NbCtx; d: NbData; st: RunState | null; tab: Tab; setTab: (t: Tab) => void; editing: string | null; setEditing: (id: string | null) => void;
  onRoll: (f?: string) => void; onUndo: () => void; lastDice: string; compact: boolean;
}) {
  const game = ctx.game;
  return (
    <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <Stack direction="row" spacing={0.5} sx={{ px: 1.5, pt: 0.5, pb: 0.75 }}>
        {game && <TabBtn on={tab === 'run'} onClick={() => setTab('run')} label={game.title} />}
        <TabBtn on={tab === 'desk'} onClick={() => setTab('desk')} label="Desk" badge={d.notes.filter((n) => n.pinned && !n.done).length || undefined} />
      </Stack>
      <Divider />
      {tab === 'run' && game ? (
        <RunPanel ctx={ctx} d={d} st={st} game={game} editing={editing} setEditing={setEditing} onRoll={onRoll} onUndo={onUndo} lastDice={lastDice} compact={compact} />
      ) : (
        <Desk ctx={ctx} d={d} />
      )}
    </Box>
  );
}

function TabBtn({ on, onClick, label, badge }: { on: boolean; onClick: () => void; label: string; badge?: number }) {
  return (
    <ButtonBase
      onClick={onClick} aria-pressed={on}
      sx={{ px: 1.25, height: 32, borderRadius: 2, maxWidth: '62%', bgcolor: on ? 'action.selected' : 'transparent', gap: 0.75 }}
    >
      <Typography variant="body2" noWrap sx={{ fontWeight: on ? 800 : 500, color: on ? 'text.primary' : 'text.secondary' }}>{label}</Typography>
      {badge ? <Box sx={{ fontSize: 11, px: 0.6, borderRadius: 1, bgcolor: 'warning.main', color: 'warning.contrastText', fontWeight: 800 }}>{badge}</Box> : null}
    </ButtonBase>
  );
}

// ---------------------------------------------------------------- run panel

function RunPanel({ ctx, d, st, game, editing, setEditing, onRoll, onUndo, lastDice, compact }: {
  ctx: NbCtx; d: NbData; st: RunState | null; game: GameMeta; editing: string | null; setEditing: (id: string | null) => void;
  onRoll: (f?: string) => void; onUndo: () => void; lastDice: string; compact: boolean;
}) {
  const theme = useTheme();
  const runs = gameRuns(d, game.id);
  const [runMenu, setRunMenu] = useState<HTMLElement | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [image, setImage] = useState<{ url: string; blob: Blob } | null>(null);
  const [busy, setBusy] = useState(false);
  const [newCur, setNewCur] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const n = st?.journal.length ?? 0;
  useEffect(() => { const el = listRef.current; if (el) el.scrollTop = el.scrollHeight; }, [n, st?.run.id]);
  const gameNotes = d.notes.filter((x) => x.game === game.id || refsOf(x.text).some((r) => r.t === 'game' && r.id === game.id));

  const ensure = () => st?.run.id ?? createRun(game.id);
  const onIntent = (it: Intent, pick?: Currency) => {
    const run = ensure();
    if (it.k === 'note') push(run, { k: 'note', text: it.text });
    else if (it.k === 'roll') onRoll(it.f);
    else if (it.k === 'adj' || it.k === 'set') push(run, { k: 'adj', cur: it.cur.id, delta: it.delta });
    else if (it.k === 'ambiguous' && pick) {
      const delta = it.to !== null ? it.to - pick.value : it.delta ?? 0;
      push(run, { k: 'adj', cur: pick.id, delta: Math.round(delta * 100) / 100 });
    }
  };
  const copy = async () => {
    if (!st) return;
    try { await navigator.clipboard.writeText(runAsText(st, game.title)); nbToast('Run copied as text'); } catch { nbToast('Copy failed'); }
  };
  const link = () => {
    if (!st || !ctx.buildLink) return '';
    return ctx.buildLink(encodeBuild(st, game.title));
  };
  const copyLink = async () => {
    const l = link();
    if (!l) return;
    try { await navigator.clipboard.writeText(l); nbToast('Build link copied – it opens your picks over the game'); } catch { nbToast(l); }
  };
  const makeImage = async () => {
    if (!st || !ctx.manifest) return;
    setBusy(true);
    try {
      const blob = await renderBuildCard(ctx.manifest, st, game.title, link().replace(/^https?:\/\//, '').slice(0, 60));
      setImage({ blob, url: URL.createObjectURL(blob) });
    } catch { nbToast('Could not draw the image'); }
    setBusy(false);
  };

  const empty = !st || (st.journal.length === 0 && st.currencies.length === 0);
  return (
    <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {/* run line */}
      <Stack direction="row" alignItems="center" spacing={0.5} sx={{ px: 1.5, pt: 1 }}>
        {renaming && st ? (
          <InputBase
            autoFocus defaultValue={st.run.name} onBlur={(e) => { renameRun(st.run.id, e.target.value); setRenaming(false); }}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
            sx={{ flex: 1, fontWeight: 700 }} inputProps={{ 'aria-label': 'Run name', maxLength: 40 }}
          />
        ) : (
          <ButtonBase onClick={(e) => setRunMenu(e.currentTarget)} sx={{ borderRadius: 2, px: 1, py: 0.5, gap: 0.5, minWidth: 0 }} aria-haspopup="menu">
            {st?.run.parent && <CallSplit sx={{ fontSize: 16, opacity: 0.7 }} />}
            <Typography variant="body2" noWrap sx={{ fontWeight: 800 }}>{st?.run.name ?? 'No run yet'}</Typography>
            <KeyboardArrowDown fontSize="small" sx={{ opacity: 0.6 }} />
          </ButtonBase>
        )}
        <Box sx={{ flex: 1 }} />
        {st && (
          <>
            <Tooltip title="Copy as text"><IconButton size="small" onClick={copy} aria-label="Copy run as text"><ContentCopy fontSize="small" /></IconButton></Tooltip>
            {ctx.manifest && st.picks.length > 0 && (
              <>
                <Tooltip title="Build image (for reddit / Discord)"><span><IconButton size="small" onClick={makeImage} disabled={busy} aria-label="Make build image"><ImageOutlined fontSize="small" /></IconButton></span></Tooltip>
                <Tooltip title="Copy build link"><IconButton size="small" onClick={copyLink} aria-label="Copy build link"><LinkIcon fontSize="small" /></IconButton></Tooltip>
              </>
            )}
          </>
        )}
      </Stack>
      <Menu anchorEl={runMenu} open={!!runMenu} onClose={() => setRunMenu(null)}>
        {runs.map((r) => (
          <MenuItem key={r.id} selected={r.id === st?.run.id} onClick={() => { setActive(game.id, r.id); setRunMenu(null); }}>
            <ListItemIcon>{r.parent ? <CallSplit fontSize="small" /> : <span style={{ width: 20 }} />}</ListItemIcon>
            <Box>
              <Typography variant="body2" sx={{ fontWeight: r.id === st?.run.id ? 800 : 500 }}>{r.name}</Typography>
              <Typography variant="caption" color="text.secondary">{summary(d, r.id)}</Typography>
            </Box>
          </MenuItem>
        ))}
        <Divider />
        <MenuItem onClick={() => { createRun(game.id); setRunMenu(null); }}><ListItemIcon><Add fontSize="small" /></ListItemIcon>New run</MenuItem>
        {st && st.lastLive && <MenuItem onClick={() => { forkRun(st.run.id, st.lastLive!.id); setRunMenu(null); nbToast('Branched – try the other path, the original stays'); }}><ListItemIcon><CallSplit fontSize="small" /></ListItemIcon>Branch from now</MenuItem>}
        {st && <MenuItem onClick={() => { setRenaming(true); setRunMenu(null); }}><ListItemIcon><Edit fontSize="small" /></ListItemIcon>Rename</MenuItem>}
        {st && <MenuItem onClick={() => { const id = st.run.id; setRunMenu(null); deleteRun(id); nbToast('Run deleted'); }}><ListItemIcon><DeleteOutline fontSize="small" /></ListItemIcon>Delete run</MenuItem>}
      </Menu>

      {/* currencies */}
      {st && st.currencies.length > 0 && (
        <Box sx={{ px: 1.5, pt: 0.75 }}>
          <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap', rowGap: 0.75 }}>
            {st.currencies.map((c) => (
              <ButtonBase
                key={c.id} onClick={() => setEditing(editing === c.id ? null : c.id)} aria-expanded={editing === c.id}
                sx={{
                  px: 1.25, py: 0.5, borderRadius: 2.5, gap: 0.75, alignItems: 'baseline',
                  bgcolor: editing === c.id ? alpha(theme.palette.primary.main, 0.18) : c.value < 0 ? alpha(theme.palette.error.main, 0.16) : 'action.hover',
                  outline: editing === c.id ? `2px solid ${theme.palette.primary.main}` : 'none',
                }}
              >
                <Typography variant="caption" color="text.secondary">{c.name}</Typography>
                <Typography sx={{ fontWeight: 800, fontSize: 18, fontVariantNumeric: 'tabular-nums', color: c.value < 0 ? 'error.light' : 'text.primary' }}>{fmt(c.value)}</Typography>
                <Typography variant="caption" color="text.disabled">/{fmt(c.start)}</Typography>
              </ButtonBase>
            ))}
            <Tooltip title="Add a currency"><IconButton size="small" onClick={() => setNewCur(true)} aria-label="Add currency" sx={{ bgcolor: 'action.hover' }}><Add fontSize="small" /></IconButton></Tooltip>
          </Stack>
          <Collapse in={!!editing && st.currencies.some((c) => c.id === editing)} unmountOnExit>
            {editing && st.currencies.find((c) => c.id === editing) && (
              <Box sx={{ mt: 1, p: 1.25, borderRadius: 2.5, bgcolor: 'action.hover' }}>
                <CurrencyEditor
                  key={editing} st={st} cur={st.currencies.find((c) => c.id === editing)!} compact={compact}
                  onApply={(delta) => push(st.run.id, { k: 'adj', cur: editing, delta })}
                  onSetStart={(v) => setStart(st.run.id, editing, v)}
                  onRename={(nm) => renameCurrency(st.run.id, editing, nm)}
                  onJump={(p, b) => ctx.onJump(p, b)}
                />
              </Box>
            )}
          </Collapse>
        </Box>
      )}
      {newCur && <NewCurrency onDone={(name, start) => { setNewCur(false); if (name) { const c = addCurrency(ensure(), name, start); setEditing(null); void c; } }} />}

      {/* notes about this game (Desk notes with its chip) */}
      <GameNotes game={game} notes={gameNotes} ctx={ctx} d={d} />

      {/* journal */}
      <Box ref={listRef} sx={{ flex: 1, minHeight: 60, overflowY: 'auto', px: 0.5, pt: 0.5 }}>
        {empty ? (
          <EmptyRun game={game} onStartManual={() => { const run = ensure(); const c = addCurrency(run, 'Points', 0); setEditing(c); }} />
        ) : st!.journal.map((j) => (
          <JournalRow
            key={j.ev.id} item={j} st={st!} onJump={ctx.onJump}
            onUndo={() => undo(st!.run.id, j.ev.id)}
            onFork={() => { forkRun(st!.run.id, j.ev.id); nbToast('Branched from this point'); }}
          />
        ))}
      </Box>
      <Box sx={{ px: 1.25, pb: 1.25, pt: 0.5, borderTop: `1px solid ${theme.palette.divider}` }}>
        <Stack direction="row" spacing={0.5} sx={{ mb: 0.5 }}>
          {['d20', 'd6', '2d6', 'd100'].map((f) => (
            <Chip key={f} size="small" label={f} variant={f === lastDice ? 'filled' : 'outlined'} onClick={() => onRoll(f)} sx={{ height: 24 }} />
          ))}
          <Box sx={{ flex: 1 }} />
          {st?.lastLive && <Button size="small" startIcon={<Undo fontSize="small" />} onClick={onUndo} sx={{ minWidth: 0, py: 0 }}>Take back</Button>}
        </Stack>
        <RunComposer st={st} onIntent={onIntent} onDice={() => onRoll()} lastDice={lastDice} />
      </Box>

      <Dialog open={!!image} onClose={() => { if (image) URL.revokeObjectURL(image.url); setImage(null); }} maxWidth="sm" fullWidth>
        <DialogContent sx={{ p: 1 }}>
          {image && <img src={image.url} alt="Build card" style={{ width: '100%', display: 'block', borderRadius: 8 }} />}
        </DialogContent>
        <DialogActions>
          <Button onClick={async () => {
            if (!image) return;
            try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': image.blob })]); nbToast('Image copied – paste it into a post'); } catch { nbToast('This browser cannot copy images – use Save'); }
          }}>Copy</Button>
          {typeof navigator !== 'undefined' && 'share' in navigator && (
            <Button onClick={() => image && navigator.share({ files: [new File([image.blob], 'build.png', { type: 'image/png' })], title: game.title }).catch(() => {})}>Share</Button>
          )}
          <Button component="a" href={image?.url} download={`${game.title.replace(/[^\w]+/g, '-').slice(0, 40)}-build.png`} variant="contained">Save</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function summary(d: NbData, run: string): string {
  const s = deriveRun(d, run);
  if (!s) return '';
  const cur = s.currencies.slice(0, 2).map((c) => `${c.name} ${fmt(c.value)}`).join(' · ');
  return [`${s.picks.length} picks`, cur].filter(Boolean).join(' · ');
}

function NewCurrency({ onDone }: { onDone: (name: string, start: number) => void }) {
  const [name, setName] = useState('');
  const [start, setStartV] = useState('');
  return (
    <Stack direction="row" spacing={0.75} sx={{ px: 1.5, pt: 1 }}>
      <InputBase autoFocus placeholder="Name (Mana, Gold…)" value={name} onChange={(e) => setName(e.target.value)} sx={{ flex: 2, px: 1, borderRadius: 1.5, bgcolor: 'action.hover' }} inputProps={{ maxLength: 40, 'aria-label': 'Currency name' }} />
      <InputBase placeholder="Start" value={start} onChange={(e) => setStartV(e.target.value)} sx={{ flex: 1, px: 1, borderRadius: 1.5, bgcolor: 'action.hover' }} inputProps={{ inputMode: 'decimal', 'aria-label': 'Starting amount' }}
        onKeyDown={(e) => { if (e.key === 'Enter') onDone(name.trim(), Number(start) || 0); }} />
      <Button size="small" variant="contained" onClick={() => onDone(name.trim(), Number(start) || 0)}>Add</Button>
      <IconButton size="small" onClick={() => onDone('', 0)} aria-label="Cancel"><Close fontSize="small" /></IconButton>
    </Stack>
  );
}

function EmptyRun({ game, onStartManual }: { game: GameMeta; onStartManual: () => void }) {
  return (
    <Box sx={{ p: 2, textAlign: 'center', color: 'text.secondary' }}>
      {game.tap ? (
        <>
          <Typography sx={{ fontSize: 34, lineHeight: 1 }}>👆</Typography>
          <Typography variant="body2" sx={{ mt: 1, fontWeight: 700, color: 'text.primary' }}>Tap a choice on the page</Typography>
          <Typography variant="body2" sx={{ mt: 0.5 }}>Its price is read from the picture and counted here. Tap again to take it back.</Typography>
        </>
      ) : (
        <>
          <Typography variant="body2" sx={{ fontWeight: 700, color: 'text.primary' }}>This game keeps its own score.</Typography>
          <Typography variant="body2" sx={{ mt: 0.5 }}>Use the notebook for thoughts and dice – or count points by hand.</Typography>
          <Button size="small" sx={{ mt: 1 }} onClick={onStartManual}>Count points by hand</Button>
        </>
      )}
    </Box>
  );
}

function GameNotes({ game, notes, ctx, d }: { game: GameMeta; notes: Note[]; ctx: NbCtx; d: NbData }) {
  const [open, setOpen] = useState(false);
  const [writing, setWriting] = useState(false);
  const preset = useMemo<Ref[]>(() => [{ t: 'game', id: game.id, label: game.title }], [game.id, game.title]);
  const save = () => {
    // "Save for later": a Desk note with this game's chip, open for a word on why
    setOpen(true);
    setWriting(true);
  };
  return (
    <Box sx={{ px: 1.5, pt: 1 }}>
      <Stack direction="row" alignItems="center" spacing={0.5}>
        <ButtonBase onClick={() => setOpen((o) => !o)} sx={{ borderRadius: 1.5, px: 0.5, gap: 0.5, minWidth: 0 }} disabled={!notes.length} aria-expanded={open}>
          <Typography variant="caption" color="text.secondary" noWrap sx={{ fontWeight: 700 }}>
            {notes.length ? `${notes.length} note${notes.length > 1 ? 's' : ''} on this game` : 'No notes yet'}
          </Typography>
          {notes.length > 0 && (open ? <KeyboardArrowUp sx={{ fontSize: 16 }} /> : <KeyboardArrowDown sx={{ fontSize: 16 }} />)}
        </ButtonBase>
        <Box sx={{ flex: 1 }} />
        <Button size="small" color="inherit" startIcon={<BookmarkAddOutlined fontSize="small" />} onClick={save} sx={{ py: 0, whiteSpace: 'nowrap', textTransform: 'none', opacity: 0.85 }}>Save for later</Button>
      </Stack>
      <Collapse in={open} unmountOnExit>
        <Box sx={{ maxHeight: 200, overflowY: 'auto' }}>
          {writing && (
            <Box sx={{ py: 0.5 }}>
              <MentionInput
                autoFocus initial={`${chipToken(preset[0])} `} presetRefs={preset} placeholder="Why? (optional)"
                onSubmit={(t) => { setWriting(false); addNote(t || chipToken(preset[0]), game.id); nbToast('Saved to your Desk'); }}
              />
            </Box>
          )}
          {notes.map((n) => <DeskNote key={n.id} n={n} ctx={ctx} d={d} />)}
        </Box>
      </Collapse>
    </Box>
  );
}

// ---------------------------------------------------------------- Desk

type Filter = 'all' | 'games' | 'done';

function Desk({ ctx, d }: { ctx: NbCtx; d: NbData }) {
  const [filter, setFilter] = useState<Filter>('all');
  const cont = useMemo(() => continueList(d), [d]);
  const notes = useMemo(() => {
    let ns = d.notes;
    if (filter === 'games') ns = ns.filter((n) => n.game || refsOf(n.text).length);
    if (filter === 'done') ns = ns.filter((n) => n.done); else ns = ns.filter((n) => !n.done);
    return [...ns].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updated - a.updated);
  }, [d.notes, filter]);
  const doneCount = d.notes.filter((n) => n.done).length;
  return (
    <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', px: 1.5, pb: 2 }}>
      {cont.length > 0 && (
        <>
          <Typography variant="overline" color="text.secondary" sx={{ display: 'block', mt: 1 }}>Continue</Typography>
          <Box sx={{ display: 'flex', gap: 1, overflowX: 'auto', pb: 0.5, scrollSnapType: 'x mandatory', scrollbarWidth: 'thin' }} data-no-gesture>
            {cont.map((c) => (
              <ButtonBase
                key={c.game.id} onClick={() => ctx.onOpenGame(c.game.id)}
                sx={{ flexShrink: 0, width: 210, scrollSnapAlign: 'start', borderRadius: 2.5, overflow: 'hidden', bgcolor: 'action.hover', display: 'flex', alignItems: 'stretch', textAlign: 'left' }}
              >
                <Box sx={{ width: 64, flexShrink: 0, bgcolor: 'action.selected', backgroundImage: c.game.cover ? `url("${c.game.cover}")` : undefined, backgroundSize: 'cover', backgroundPosition: 'top' }} />
                <Box sx={{ p: 1, minWidth: 0, flex: 1 }}>
                  <Typography variant="body2" noWrap sx={{ fontWeight: 800 }}>{c.game.title}</Typography>
                  <Typography variant="caption" color="text.secondary" component="div" noWrap>
                    {c.game.pos && c.game.pages ? `p.${c.game.pos.page + 1}/${c.game.pages}` : c.game.kind}
                    {c.line ? ` · ${c.line}` : ''}
                  </Typography>
                  <Typography variant="caption" color="text.disabled">{ago(c.at)}</Typography>
                  {c.game.pos && c.game.pages ? (
                    <Box sx={{ mt: 0.5, height: 3, borderRadius: 2, bgcolor: 'action.selected' }}>
                      <Box sx={{ height: 3, borderRadius: 2, bgcolor: 'primary.main', width: `${Math.round(((c.game.pos.page + 1) / c.game.pages) * 100)}%` }} />
                    </Box>
                  ) : null}
                </Box>
              </ButtonBase>
            ))}
          </Box>
        </>
      )}
      <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mt: 1.5, mb: 0.75 }}>
        <Typography variant="overline" color="text.secondary" sx={{ flex: 1 }}>Notes</Typography>
        {(['all', 'games', 'done'] as Filter[]).map((f) => (
          <Chip key={f} size="small" label={f === 'all' ? 'Open' : f === 'games' ? 'With games' : `Done${doneCount ? ` ${doneCount}` : ''}`} variant={filter === f ? 'filled' : 'outlined'} color={filter === f ? 'primary' : 'default'} onClick={() => setFilter(f)} sx={{ height: 24 }} />
        ))}
      </Stack>
      <MentionInput placeholder="Play @game later, check @author…" onSubmit={(t) => { if (t.trim()) { addNote(t); buzz(); } }} />
      <Box sx={{ mt: 1 }}>
        {notes.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>
            {filter === 'done' ? 'Nothing ticked off yet.' : <>A pocket for later: <i>“try @Witch Awakening”</i>, <i>“check what @Grey made”</i>. Type @ to link a game or author.</>}
          </Typography>
        ) : notes.map((n) => <DeskNote key={n.id} n={n} ctx={ctx} d={d} />)}
      </Box>
    </Box>
  );
}

function DeskNote({ n, ctx, d }: { n: Note; ctx: NbCtx; d: NbData }) {
  return (
    <NoteRow
      n={n} games={d.games}
      onToggle={() => patchNote(n.id, { done: !n.done })}
      onPin={() => patchNote(n.id, { pinned: !n.pinned })}
      onEdit={(text) => patchNote(n.id, { text })}
      onDelete={() => { const gone = deleteNote(n.id); if (gone) nbToast('Note deleted', { label: 'Undo', fn: () => restoreNote(gone) }); }}
      onRef={(r) => { if (r.t === 'game') ctx.onOpenGame(r.id); else window.open(`/search?author=${encodeURIComponent(r.label)}`, '_blank'); }}
    />
  );
}

function continueList(d: NbData) {
  const out: { game: GameMeta; at: number; line: string }[] = [];
  for (const g of Object.values(d.games)) {
    const rid = activeRunId(d, g.id);
    const st = rid ? deriveRun(d, rid) : null;
    const lastEv = st?.journal.length ? st.journal[st.journal.length - 1].ev.at : 0;
    const at = Math.max(lastEv, g.pos?.at ?? 0);
    if (!at) continue;
    const line = st?.currencies.slice(0, 2).map((c) => `${c.name} ${fmt(c.value)}`).join(' · ') ?? '';
    out.push({ game: g, at, line });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, 12);
}
