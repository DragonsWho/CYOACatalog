// Tracker panel, lab4: everything on one screen — the reader never switches tabs mid-game.
//   top:    the game's counters as chips (rows appear by themselves when a marked choice is priced
//           in a new currency); tap a chip → its editor: − / value with a keypad / +, name;
//   middle: the run journal — choices, dice, notes, counter changes in order; tap a line to
//           comment on it, re-price, jump to it on the page, remove;
//   bottom: the die (tap = roll, ▾ = other dice / formula) and a note field.
// Layouts from prefs: bottom sheet (drag the handle; down to a one-line bar, further closes),
// side panel, floating window. Hidden while pinch-zoomed (fixed layers balloon over zoomed content).

import { PointerEvent as RPointerEvent, ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Box, IconButton, InputBase, Menu, MenuItem, Tooltip, Typography, useMediaQuery } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';
import CloseIcon from '@mui/icons-material/Close';
import UndoIcon from '@mui/icons-material/Undo';
import MoreIcon from '@mui/icons-material/MoreVert';
import SendIcon from '@mui/icons-material/SendRounded';
import CasinoIcon from '@mui/icons-material/Casino';
import ArrowDropUpIcon from '@mui/icons-material/ArrowDropUp';
import ErrorIcon from '@mui/icons-material/ErrorOutline';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import CropIcon from '@mui/icons-material/CropFree';
import CheckIcon from '@mui/icons-material/CheckCircle';
import NoteIcon from '@mui/icons-material/StickyNote2Outlined';
import TrendIcon from '@mui/icons-material/SwapVert';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import BackspaceIcon from '@mui/icons-material/BackspaceOutlined';
import {
  applyEntry, chargeText, Counter, Entry, fmt, PickEntry, roll, RollEntry, runText, TrackerState,
} from './tracker';
import { detectCosts } from './picks';
import { buzz, setPref, TrackerLayout, useViewerPrefs } from './prefs';
import { useVisualViewportScale } from '../../utils/useVisualViewportScale';

export const TRACKER_Z = 1150; // above AppBar (1100), below chat drawer (1199) — same as old calc
const BG = '#16181d';
const MINI_H = 64;
const DICE = ['d4', 'd6', 'd8', 'd10', 'd12', 'd20', 'd100', '2d6', '3d6', '4d6'];

// What the tracker currently covers, so the viewer can pad the column and move the dock.
export interface TrackerInset { bottom: number; side: 'left' | 'right' | null; width: number }

interface Props {
  st: TrackerState;
  title: string;
  layout: TrackerLayout;
  onClose: () => void;
  onSettings: () => void;
  onInset?: (i: TrackerInset) => void;
  onMark?: () => void;
  onJump: (e: PickEntry) => void;
  onAdjust: (e: PickEntry) => void;
  applyCosts: boolean;
}

// Height of whatever covers the bottom of the layout viewport (the iOS keyboard; Android resizes
// the layout viewport itself via interactive-widget=resizes-content, so this stays 0 there).
function useKeyboardInset() {
  const [b, setB] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const on = () => setB(vv.scale > 1.05 ? 0 : Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    vv.addEventListener('resize', on);
    vv.addEventListener('scroll', on);
    return () => { vv.removeEventListener('resize', on); vv.removeEventListener('scroll', on); };
  }, []);
  return b;
}

function useViewportSize() {
  const [s, setS] = useState(() => (typeof window !== 'undefined' ? { w: window.innerWidth, h: window.innerHeight } : { w: 1200, h: 800 }));
  useEffect(() => {
    const on = () => setS((o) => (o.w === window.innerWidth && o.h === window.innerHeight ? o : { w: window.innerWidth, h: window.innerHeight }));
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return s;
}

export default function Tracker({ st, title, layout, onClose, onSettings, onInset, onMark, onJump, onAdjust, applyCosts }: Props) {
  const prefs = useViewerPrefs();
  const zoomed = useVisualViewportScale() > 1.05;
  const coarse = useMediaQuery('(pointer: coarse)');
  const [mini, setMini] = useState(false);
  const [rowOpen, setRowOpen] = useState<number | null>(null);
  const { w: vw, h: vh } = useViewportSize();
  const kb = useKeyboardInset();

  // ---- sheet height: drag the handle / header (6px threshold keeps taps working) ----
  const [dragH, setDragH] = useState<number | null>(null);
  const fullH = Math.round(prefs.sheetH * vh);
  const sheetPx = dragH ?? (mini ? MINI_H : fullH);
  const sideW = layout === 'side' ? Math.min(vh < 500 ? 320 : 380, Math.round(vw * (vh < 500 ? 0.5 : 0.88))) : 0;
  const sideLeft = prefs.dockSide === 'left';
  useEffect(() => {
    onInset?.(zoomed ? { bottom: 0, side: null, width: 0 }
      : layout === 'sheet' ? { bottom: dragH === null ? sheetPx : fullH, side: null, width: 0 }
        : layout === 'side' ? { bottom: 0, side: sideLeft ? 'left' : 'right', width: sideW }
          : { bottom: 0, side: null, width: 0 });
  }, [layout, sheetPx, fullH, dragH, sideW, sideLeft, zoomed, onInset]);
  useEffect(() => () => onInset?.({ bottom: 0, side: null, width: 0 }), [onInset]);

  const headerDown = (e: RPointerEvent) => {
    if ((e.target as Element).closest('button, input, textarea, [role="button"]')) return;
    if (layout === 'float') { floatDrag(e, 'move'); return; }
    if (layout !== 'sheet' || e.button > 0) return;
    const y0 = e.clientY;
    const h0 = sheetPx;
    let dragging = false;
    const move = (ev: PointerEvent) => {
      const dy = y0 - ev.clientY;
      if (!dragging && Math.abs(dy) < 6) return;
      dragging = true;
      setDragH(Math.min(vh * 0.92, Math.max(24, h0 + dy)));
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!dragging) return;
      window.addEventListener('click', (c) => { c.stopPropagation(); c.preventDefault(); }, { capture: true, once: true });
      const h = h0 + (y0 - ev.clientY);
      setDragH(null);
      if (h < MINI_H * 0.6) onClose();
      else if (h < vh * 0.2) setMini(true);
      else { setMini(false); setPref('sheetH', Math.min(0.9, Math.max(0.3, h / vh))); }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  // ---- float window (desktop): drag by header, resize by corner. Default: the wider side margin ----
  const defaultFloat = () => {
    const w = 360;
    const h = Math.min(620, window.innerHeight - 120);
    const margin = (window.innerWidth - Math.min(1200, window.innerWidth)) / 2;
    const x = margin >= w + 24 ? window.innerWidth - margin + 12 : Math.max(16, window.innerWidth - w - 24);
    return { x: Math.min(x, window.innerWidth - w - 8), y: 96, w, h };
  };
  const fl = (() => {
    const f = prefs.float ?? defaultFloat();
    const w = Math.min(Math.max(300, f.w), vw - 16);
    const h = Math.min(Math.max(340, f.h), vh - 16);
    return { w, h, x: Math.min(Math.max(8 - w + 80, f.x), vw - 80), y: Math.min(Math.max(0, f.y), vh - 48) };
  })();
  const [flLive, setFlLive] = useState<typeof fl | null>(null);
  const dragOff = useRef<(() => void) | null>(null);
  useEffect(() => () => dragOff.current?.(), []);
  const g = flLive ?? fl;
  const floatDrag = (e: RPointerEvent, kind: 'move' | 'size') => {
    if (layout !== 'float') return;
    e.preventDefault();
    const x0 = e.clientX; const y0 = e.clientY; const s = { ...g };
    let cur = s;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0; const dy = ev.clientY - y0;
      cur = kind === 'move'
        ? { ...s, x: Math.min(window.innerWidth - 80, Math.max(-s.w + 80, s.x + dx)), y: Math.min(window.innerHeight - 40, Math.max(0, s.y + dy)) }
        : { ...s, w: Math.max(300, s.w + dx), h: Math.max(340, s.h + dy) };
      setFlLive(cur);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      dragOff.current = null;
      setFlLive(null);
      if (cur !== s) setPref('float', cur);
    };
    dragOff.current = up;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const frame =
    layout === 'sheet'
      ? {
        left: 0, right: 0, bottom: kb, height: `calc(${sheetPx}px + env(safe-area-inset-bottom))`, maxHeight: `calc(100dvh - ${kb}px)`,
        borderTopLeftRadius: 16, borderTopRightRadius: 16, pb: 'env(safe-area-inset-bottom)',
        transition: dragH === null ? 'height .18s ease-out' : 'none',
      }
      : layout === 'side'
        ? { top: 0, bottom: 0, [sideLeft ? 'left' : 'right']: 0, width: sideW, pt: 'env(safe-area-inset-top)', pb: 'env(safe-area-inset-bottom)' }
        : { left: g.x, top: g.y, width: g.w, height: g.h, borderRadius: 2 };

  const showMini = layout === 'sheet' && mini && dragH === null;
  const row = st.counters.find((c) => c.id === rowOpen) ?? null;
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [copied, setCopied] = useState(false);
  const copyRun = async () => {
    setMenu(null);
    try {
      await navigator.clipboard.writeText(runText(title, st.counters, st.log));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { /* clipboard blocked */ }
  };

  return (
    <Box
      role="region"
      aria-label="Tracker"
      data-no-gesture
      sx={{
        position: 'fixed', zIndex: TRACKER_Z, display: 'flex', flexDirection: 'column',
        bgcolor: BG, color: '#e8e8ea', boxShadow: '0 -6px 28px rgba(0,0,0,.55)',
        border: '1px solid rgba(255,255,255,.08)', overflow: 'hidden', ...frame,
        visibility: zoomed ? 'hidden' : 'visible',
        '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
      }}
    >
      {layout === 'sheet' && (
        <Box onPointerDown={headerDown} sx={{ touchAction: 'none', cursor: 'ns-resize', pt: '6px', pb: '2px', display: 'flex', justifyContent: 'center', flexShrink: 0 }} aria-hidden>
          <Box sx={{ width: 40, height: 4, borderRadius: 2, bgcolor: 'rgba(255,255,255,.3)' }} />
        </Box>
      )}

      {/* header: counters + actions; it is also the drag handle of the sheet / window */}
      <Box
        onPointerDown={headerDown}
        sx={{ display: 'flex', alignItems: 'center', gap: 0.5, px: 0.75, flexShrink: 0, minHeight: 52, cursor: layout === 'float' ? 'grab' : 'default', touchAction: layout === 'sheet' ? 'pan-x' : 'auto', userSelect: 'none' }}
      >
        <Box data-hscroll sx={{ display: 'flex', gap: 0.75, overflowX: 'auto', flex: 1, minWidth: 0, py: 0.75, scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }}>
          {st.counters.map((c) => (
            <Chip key={c.id} c={c} active={rowOpen === c.id} onClick={() => { setRowOpen((o) => (o === c.id ? null : c.id)); setMini(false); }} />
          ))}
          {!showMini && (
            <Box component="button" type="button" aria-label="Add a counter" onClick={() => setRowOpen(st.addRow(st.counters.length ? 'Stat' : 'Points'))}
              sx={btnSx({ minHeight: 40, width: 40, flexShrink: 0, borderStyle: 'dashed', color: 'rgba(255,255,255,.7)' })}>
              <AddIcon fontSize="small" />
            </Box>
          )}
        </Box>
        {st.saveError && <Tooltip title="Could not save (browser storage full or blocked)"><ErrorIcon color="error" fontSize="small" /></Tooltip>}
        {!showMini && st.undoDepth > 0 && <HeadBtn label="Undo" onClick={() => { st.undoLast(); buzz(8); }}><UndoIcon /></HeadBtn>}
        {showMini
          ? <HeadBtn label="Expand tracker" onClick={() => setMini(false)}><ExpandLessIcon /></HeadBtn>
          : layout === 'sheet' && <HeadBtn label="Minimize" onClick={() => { setMini(true); setRowOpen(null); }}><ExpandMoreIcon /></HeadBtn>}
        {!showMini && <HeadBtn label="More" onClick={(e) => setMenu(e.currentTarget)}><MoreIcon /></HeadBtn>}
        <HeadBtn label="Close tracker" onClick={onClose}><CloseIcon /></HeadBtn>
      </Box>
      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)} sx={{ zIndex: TRACKER_Z + 10 }}>
        <MenuItem onClick={copyRun}>{copied ? 'Copied!' : 'Copy the run as text'}</MenuItem>
        {onMark && <MenuItem onClick={() => { setMenu(null); onMark(); }}>Mark choices on the page</MenuItem>}
        <ClearItem st={st} onDone={() => setMenu(null)} />
        <MenuItem onClick={() => { setMenu(null); onSettings(); }}>Viewer settings</MenuItem>
      </Menu>

      {!showMini && (
        <>
          {row && <RowEditor key={row.id} c={row} st={st} coarse={coarse} onClose={() => setRowOpen(null)} />}
          <Journal st={st} title={title} onJump={onJump} onAdjust={onAdjust} onMark={onMark} applyCosts={applyCosts} hidden={!!row && coarse} />
          <Composer st={st} />
        </>
      )}
      {layout === 'float' && (
        <Box
          onPointerDown={(e) => floatDrag(e, 'size')}
          sx={{ position: 'absolute', right: 0, bottom: 0, width: 18, height: 18, cursor: 'nwse-resize', touchAction: 'none',
            background: 'linear-gradient(135deg, transparent 50%, rgba(255,255,255,.25) 50%)' }}
        />
      )}
    </Box>
  );
}

type St = TrackerState;

function HeadBtn({ label, onClick, children }: { label: string; onClick: (e: React.MouseEvent<HTMLElement>) => void; children: ReactNode }) {
  return (
    <Tooltip title={label} disableInteractive>
      <IconButton aria-label={label} onClick={onClick} sx={{ width: 44, height: 44, color: 'inherit', flexShrink: 0 }}>{children}</IconButton>
    </Tooltip>
  );
}

function btnSx(extra: object = {}) {
  return {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 0.5, minHeight: 44,
    border: '1px solid rgba(255,255,255,.16)', borderRadius: 1.5, bgcolor: 'rgba(255,255,255,.05)', color: 'inherit',
    cursor: 'pointer', font: 'inherit', touchAction: 'manipulation', userSelect: 'none', WebkitUserSelect: 'none',
    '&:active': { bgcolor: 'rgba(255,255,255,.14)' }, '&:disabled': { cursor: 'default', opacity: 0.4 },
    '&:focus-visible': { outline: '2px solid #4f8cff', outlineOffset: 1 }, ...extra,
  };
}

// A counter chip: name over a big number; the last change flashes beside it.
function Chip({ c, active, onClick }: { c: Counter; active: boolean; onClick: () => void }) {
  const prev = useRef(c.value);
  const [delta, setDelta] = useState<number | null>(null);
  useEffect(() => {
    if (prev.current === c.value) return undefined;
    setDelta(c.value - prev.current);
    prev.current = c.value;
    const t = window.setTimeout(() => setDelta(null), 1600);
    return () => window.clearTimeout(t);
  }, [c.value]);
  return (
    <Box
      component="button" type="button" onClick={onClick} aria-expanded={active} aria-label={`${c.name}: ${fmt(c.value)}. Change`}
      sx={btnSx({
        flexShrink: 0, minHeight: 40, px: 1.25, py: 0.25, flexDirection: 'column', alignItems: 'flex-start', gap: 0, position: 'relative',
        borderColor: active ? '#4f8cff' : 'rgba(255,255,255,.16)', bgcolor: active ? 'rgba(79,140,255,.16)' : 'rgba(255,255,255,.05)',
      })}
    >
      <Box component="span" sx={{ fontSize: 11, lineHeight: 1.2, color: 'rgba(255,255,255,.65)', maxWidth: 110, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</Box>
      <Box component="span" sx={{ fontSize: 18, lineHeight: 1.15, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{fmt(c.value)}</Box>
      {delta !== null && (
        <Box component="span" aria-hidden sx={{ position: 'absolute', top: 2, right: 4, fontSize: 11, fontWeight: 800, color: delta < 0 ? '#ff9e9e' : '#9be89b' }}>
          {delta > 0 ? '+' : '−'}{fmt(Math.abs(delta))}
        </Box>
      )}
    </Box>
  );
}

// Tap = one step on release (so a scroll that starts on the button changes nothing); hold 350 ms =
// repeat with acceleration; keyboard / screen-reader activation = click with detail 0.
function useRepeat(step: () => void) {
  const t = useRef<number | undefined>(undefined);
  const s0 = useRef<{ x: number; y: number; repeating: boolean } | null>(null);
  const stepRef = useRef(step);
  stepRef.current = step;
  const stop = useCallback(() => { window.clearTimeout(t.current); t.current = undefined; s0.current = null; }, []);
  useEffect(() => {
    window.addEventListener('blur', stop);
    document.addEventListener('visibilitychange', stop);
    return () => { stop(); window.removeEventListener('blur', stop); document.removeEventListener('visibilitychange', stop); };
  }, [stop]);
  return {
    onPointerDown: (e: RPointerEvent) => {
      if (e.button > 0) return;
      stop();
      s0.current = { x: e.clientX, y: e.clientY, repeating: false };
      let delay = 300;
      const tick = () => {
        if (!s0.current) return;
        s0.current.repeating = true;
        stepRef.current();
        delay = Math.max(45, delay * 0.8);
        t.current = window.setTimeout(tick, delay);
      };
      t.current = window.setTimeout(tick, 350);
    },
    onPointerMove: (e: RPointerEvent) => {
      const s = s0.current;
      if (s && !s.repeating && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 8) stop();
    },
    onPointerUp: () => {
      const s = s0.current;
      stop();
      if (s && !s.repeating) stepRef.current();
    },
    onPointerCancel: stop,
    onPointerLeave: stop,
    onClick: (e: React.MouseEvent) => { if (e.detail === 0) stepRef.current(); },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  };
}

// Editor of one counter, between the chips and the journal.
function RowEditor({ c, st, coarse, onClose }: { c: Counter; st: St; coarse: boolean; onClose: () => void }) {
  const [entry, setEntry] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);
  const minus = useRepeat(() => { st.setValue(c.id, (v) => v - 1); buzz(6); });
  const plus = useRepeat(() => { st.setValue(c.id, (v) => v + 1); buzz(6); });
  const parsed = entry.trim() ? applyEntry(c.value, entry) : null;
  const commit = () => {
    if (parsed !== null) { st.setValue(c.id, () => parsed); buzz(10); }
    setEntry('');
  };
  return (
    <Box sx={{ flexShrink: 0, px: 1.25, pb: 1, borderBottom: '1px solid rgba(255,255,255,.08)' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
        <InputBase
          value={c.name} onChange={(e) => st.renameRow(c.id, e.target.value.slice(0, 40))}
          inputProps={{ 'aria-label': 'Counter name', maxLength: 40 }}
          sx={{ flex: 1, minWidth: 60, color: 'inherit', fontSize: 16, fontWeight: 600, '& input': { borderBottom: '1px dashed rgba(255,255,255,.25)' } }}
        />
        <Box component="button" type="button" aria-label={`Minus 1 ${c.name}`} {...minus} sx={btnSx({ width: 48, px: 0 })}><RemoveIcon /></Box>
        {coarse ? (
          <Box aria-live="polite" sx={{ minWidth: 72, textAlign: 'center', fontSize: 22, fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: entry ? '#9fc2ff' : 'inherit' }}>
            {entry || fmt(c.value)}
          </Box>
        ) : (
          <InputBase
            value={entry} onChange={(e) => setEntry(e.target.value)} placeholder={fmt(c.value)} autoFocus
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
            inputProps={{ 'aria-label': `New value or change for ${c.name}`, style: { textAlign: 'center', padding: 0 } }}
            sx={{ width: 88, height: 44, px: 0.5, borderRadius: 1.5, border: '1px solid #4f8cff', bgcolor: 'rgba(79,140,255,.12)', color: 'inherit', fontSize: 20, fontWeight: 800 }}
          />
        )}
        <Box component="button" type="button" aria-label={`Plus 1 ${c.name}`} {...plus} sx={btnSx({ width: 48, px: 0 })}><AddIcon /></Box>
      </Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.5, minHeight: 28 }}>
        <Typography sx={{ fontSize: 13, color: parsed === null && entry.trim() ? '#ff9e9e' : 'rgba(255,255,255,.7)', fontVariantNumeric: 'tabular-nums', flex: 1 }}>
          {entry.trim() ? (parsed === null ? 'Not a number yet' : `${fmt(c.value)} → ${fmt(parsed)}`) : '−35 spends, +10 adds, ×2 doubles, 120 sets'}
        </Typography>
        {st.counters.length > 1 && (
          <Box component="button" type="button" onClick={() => (confirmDel ? (st.removeRow(c.id), onClose()) : setConfirmDel(true))} onBlur={() => setConfirmDel(false)}
            sx={btnSx({ minHeight: 30, px: 1, fontSize: 12, color: confirmDel ? '#ff8a80' : 'rgba(255,255,255,.6)' })}>
            {confirmDel ? 'Delete?' : 'Remove'}
          </Box>
        )}
        <Box component="button" type="button" onClick={onClose} sx={btnSx({ minHeight: 30, px: 1.25, fontSize: 13 })}>Done</Box>
      </Box>
      {coarse && <Keypad entry={entry} setEntry={setEntry} onDone={commit} canCommit={parsed !== null} />}
    </Box>
  );
}

// Own keypad on touch screens: the OS keyboard covers the sheet AND the page with the prices, and
// iOS hides − and × behind a second layer.
function Keypad({ entry, setEntry, onDone, canCommit }: { entry: string; setEntry: (s: string) => void; onDone: () => void; canCommit: boolean }) {
  const key = (k: string) => () => { setEntry(entry + k); buzz(4); };
  const cell = (label: ReactNode, onClick: () => void, aria: string, extra: object = {}) => (
    <Box key={aria} component="button" type="button" aria-label={aria} onClick={onClick} sx={btnSx({ minHeight: 44, fontSize: 19, fontWeight: 700, ...extra })}>{label}</Box>
  );
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 0.75, mt: 0.75 }} role="group" aria-label="Keypad">
      {['7', '8', '9'].map((d) => cell(d, key(d), d))}
      {cell('−', key('-'), 'Minus', { color: '#ff9e9e' })}
      {cell(<BackspaceIcon />, () => setEntry(entry.slice(0, -1)), 'Delete last')}
      {['4', '5', '6'].map((d) => cell(d, key(d), d))}
      {cell('+', key('+'), 'Plus', { color: '#9be89b' })}
      {cell('×', key('*'), 'Times')}
      {['1', '2', '3'].map((d) => cell(d, key(d), d))}
      {cell('0', key('0'), '0')}
      {cell('✓', onDone, 'Apply', { bgcolor: canCommit ? 'rgba(79,140,255,.35)' : undefined, borderColor: canCommit ? '#4f8cff' : undefined })}
    </Box>
  );
}

function ClearItem({ st, onDone }: { st: St; onDone: () => void }) {
  const [sure, setSure] = useState(false);
  if (!st.log.length) return null;
  return (
    <MenuItem onClick={() => { if (sure) { st.clearLog(true); onDone(); } else setSure(true); }} sx={{ color: sure ? '#ff8a80' : undefined }}>
      {sure ? 'Sure? Clear the journal and refund all choices' : 'Start over…'}
    </MenuItem>
  );
}

// ---- the journal ----

function Journal({ st, title, onJump, onAdjust, onMark, applyCosts, hidden }: {
  st: St; title: string; onJump: (e: PickEntry) => void; onAdjust: (e: PickEntry) => void; onMark?: () => void; applyCosts: boolean; hidden: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<string | null>(null);
  const n = st.log.length;
  const lastId = st.log[n - 1]?.id;
  // follow the run: a new line scrolls into view (not when the reader is editing an older one)
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && !open) el.scrollTop = el.scrollHeight;
  }, [lastId, open]);
  if (hidden) return null;
  return (
    <Box ref={ref} role="log" aria-label={`${title}: journal`} sx={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', px: 0.75, py: 0.5 }}>
      {!n && (
        <Box sx={{ p: 1.5, color: 'rgba(255,255,255,.7)', fontSize: 14, lineHeight: 1.6 }}>
          Your run goes here, in one list: choices you mark on the page (with their prices), dice rolls and notes. Tap any line to
          comment on it. <b>⋮ → Copy the run</b> to post it.
          {onMark && (
            <Box component="button" type="button" onClick={onMark} sx={btnSx({ width: '100%', mt: 1.5, fontSize: 15 })}>✓ Mark choices on the page</Box>
          )}
        </Box>
      )}
      {st.log.map((e) => (
        <Line key={e.id} e={e} st={st} open={open === e.id} fresh={e.id === lastId} onToggle={() => setOpen((o) => (o === e.id ? null : e.id))}
          onJump={onJump} onAdjust={onAdjust} applyCosts={applyCosts} />
      ))}
    </Box>
  );
}

function Line({ e, st, open, fresh, onToggle, onJump, onAdjust, applyCosts }: {
  e: Entry; st: St; open: boolean; fresh: boolean; onToggle: () => void; onJump: (e: PickEntry) => void; onAdjust: (e: PickEntry) => void; applyCosts: boolean;
}) {
  const icon = e.kind === 'pick' ? <CheckIcon sx={{ color: '#3ddc84' }} />
    : e.kind === 'roll' ? <CasinoIcon sx={{ color: '#ffcf5c' }} />
      : e.kind === 'note' ? <NoteIcon sx={{ color: '#9fc2ff' }} /> : <TrendIcon sx={{ color: 'rgba(255,255,255,.45)' }} />;
  return (
    <Box sx={{ borderRadius: 1.5, bgcolor: open ? 'rgba(255,255,255,.06)' : 'transparent', mb: 0.25 }}>
      <Box
        component="button" type="button" onClick={onToggle} aria-expanded={open}
        sx={{ display: 'flex', gap: 1, alignItems: 'flex-start', width: '100%', textAlign: 'left', p: 0.75, border: 0, bgcolor: 'transparent', color: 'inherit', font: 'inherit', cursor: 'pointer', borderRadius: 1.5, '&:hover': { bgcolor: 'rgba(255,255,255,.04)' } }}
      >
        <Box sx={{ pt: '1px', display: 'flex', '& svg': { fontSize: 20 } }}>{icon}</Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          {e.kind === 'pick' && (
            <>
              <Typography sx={{ fontSize: 15, fontWeight: 600, lineHeight: 1.3, overflowWrap: 'anywhere' }}>{e.label || `Page ${e.page + 1}`}</Typography>
              {e.charges.some((c) => c.delta) && (
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.25 }}>
                  {e.charges.filter((c) => c.delta).map((c, i) => (
                    <Box key={i} component="span" sx={{ fontSize: 12, fontWeight: 700, px: 0.75, borderRadius: 1, bgcolor: c.delta < 0 ? 'rgba(255,120,120,.14)' : 'rgba(120,220,140,.14)', color: c.delta < 0 ? '#ffb3b3' : '#aef0bd', textDecoration: c.counterId === null ? 'line-through' : 'none' }}>
                      {chargeText(c, st.counters)}
                    </Box>
                  ))}
                </Box>
              )}
            </>
          )}
          {e.kind === 'roll' && <RollLine r={e} fresh={fresh} />}
          {e.kind === 'note' && <Typography sx={{ fontSize: 15, lineHeight: 1.45, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{e.text}</Typography>}
          {e.kind === 'change' && (
            <Typography sx={{ fontSize: 13, color: 'rgba(255,255,255,.6)', fontVariantNumeric: 'tabular-nums' }}>
              {e.name}: {fmt(e.from)} → {fmt(e.to)}
            </Typography>
          )}
          {e.kind !== 'note' && e.note && !open && (
            <Typography sx={{ fontSize: 14, mt: 0.25, color: '#cfd8ff', fontStyle: 'italic', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{e.note}</Typography>
          )}
        </Box>
      </Box>
      {open && <LineEditor e={e} st={st} onJump={onJump} onAdjust={onAdjust} onDone={onToggle} applyCosts={applyCosts} />}
    </Box>
  );
}

// A roll: one small die face per die, the total big; fresh rolls tumble for a moment.
function RollLine({ r, fresh }: { r: RollEntry; fresh: boolean }) {
  const sides = Number(/d(\d+)/.exec(r.f)?.[1] ?? 20);
  const [spin, setSpin] = useState<number[] | null>(() => (fresh && Date.now() - r.at < 400 ? r.parts : null));
  useEffect(() => {
    if (!spin) return undefined;
    let n = 0;
    const t = window.setInterval(() => {
      n++;
      if (n > 7) { window.clearInterval(t); setSpin(null); return; }
      setSpin(r.parts.map(() => 1 + Math.floor(Math.random() * sides)));
    }, 60);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const faces = spin ?? r.parts;
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
      <Typography component="span" sx={{ fontSize: 13, color: 'rgba(255,255,255,.65)', minWidth: 34 }}>{r.f}</Typography>
      <Box aria-hidden sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
        {faces.slice(0, 12).map((v, i) => (
          <Box key={i} sx={{
            minWidth: 26, height: 26, px: 0.5, borderRadius: '7px', display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 13, fontWeight: 800, fontVariantNumeric: 'tabular-nums',
            bgcolor: !spin && v === sides ? '#2f6d43' : !spin && v === 1 ? '#6d2f2f' : '#2a2d35', border: '1px solid rgba(255,255,255,.18)',
            transform: spin ? `rotate(${(v * 37) % 30 - 15}deg)` : 'none', transition: 'transform .06s',
          }}>{v}</Box>
        ))}
        {faces.length > 12 && <Box sx={{ fontSize: 13, alignSelf: 'center' }}>…</Box>}
      </Box>
      {r.mod !== 0 && <Typography component="span" sx={{ fontSize: 13, color: 'rgba(255,255,255,.65)' }}>{r.mod > 0 ? '+' : '−'}{Math.abs(r.mod)}</Typography>}
      <Typography component="span" sx={{ fontSize: 20, fontWeight: 800, ml: 'auto', fontVariantNumeric: 'tabular-nums', opacity: spin ? 0.35 : 1 }}>
        {spin ? '…' : r.total}
      </Typography>
      {/* the result for screen readers, once, without the tumbling */}
      {!spin && <Box component="span" sx={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Rolled {r.f}: {r.total}</Box>}
    </Box>
  );
}

function LineEditor({ e, st, onJump, onAdjust, onDone, applyCosts }: {
  e: Entry; st: St; onJump: (e: PickEntry) => void; onAdjust: (e: PickEntry) => void; onDone: () => void; applyCosts: boolean;
}) {
  const [sure, setSure] = useState(false);
  const priceText = useMemo(() => (e.kind === 'pick' ? e.charges.filter((c) => c.delta).map((c) => chargeText(c, st.counters)).join(', ') : ''), [e, st.counters]);
  const [price, setPrice] = useState(priceText);
  const commitPrice = () => {
    if (e.kind !== 'pick' || price.trim() === priceText) return;
    // the same reader as the page: "-2 Agency, +1 Level" (a bare "-3" goes to the main row)
    const costs = detectCosts(price.replace(/(^|,\s*)([-−+]?\d+)\s*(?=,|$)/g, '$1$2 points'));
    st.repricePick(e.id, costs, applyCosts);
  };
  return (
    <Box sx={{ px: 1, pb: 1, display: 'flex', flexDirection: 'column', gap: 0.75 }}>
      {e.kind === 'note' ? (
        <InputBase
          multiline minRows={2} maxRows={10} value={e.text} onChange={(ev) => st.patchEntry(e.id, { text: ev.target.value })}
          inputProps={{ 'aria-label': 'Note' }} autoFocus
          sx={{ fontSize: 16, color: 'inherit', bgcolor: 'rgba(0,0,0,.3)', borderRadius: 1, p: 1 }}
        />
      ) : (
        <InputBase
          multiline maxRows={6} value={e.note ?? ''} placeholder="Comment: why, what happened…"
          onChange={(ev) => st.patchEntry(e.id, { note: ev.target.value })}
          inputProps={{ 'aria-label': 'Comment' }} autoFocus={e.kind !== 'pick'}
          sx={{ fontSize: 16, color: 'inherit', bgcolor: 'rgba(0,0,0,.3)', borderRadius: 1, p: 1 }}
        />
      )}
      {e.kind === 'pick' && (
        <>
          <InputBase
            value={e.label} onChange={(ev) => st.patchEntry(e.id, { label: ev.target.value.slice(0, 80) })}
            inputProps={{ 'aria-label': 'Choice name' }} placeholder="Choice name"
            sx={{ fontSize: 16, color: 'inherit', borderBottom: '1px dashed rgba(255,255,255,.25)' }}
          />
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Typography sx={{ fontSize: 13, color: 'rgba(255,255,255,.65)' }}>Price</Typography>
            <InputBase
              value={price} onChange={(ev) => setPrice(ev.target.value)} onBlur={commitPrice}
              onKeyDown={(ev) => { if (ev.key === 'Enter') { ev.preventDefault(); commitPrice(); } }}
              placeholder="e.g. −2 Agency, +1 Level" inputProps={{ 'aria-label': 'Price', enterKeyHint: 'done' }}
              sx={{ flex: 1, fontSize: 16, color: 'inherit', borderBottom: '1px dashed rgba(255,255,255,.25)' }}
            />
          </Box>
        </>
      )}
      <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
        {e.kind === 'pick' && <Box component="button" type="button" onClick={() => onJump(e)} sx={btnSx({ px: 1.25, fontSize: 13, minHeight: 36 })}><PlaceIcon fontSize="small" /> Show</Box>}
        {e.kind === 'pick' && <Box component="button" type="button" onClick={() => onAdjust(e)} sx={btnSx({ px: 1.25, fontSize: 13, minHeight: 36 })}><CropIcon fontSize="small" /> Fix the box</Box>}
        <Box sx={{ flex: 1 }} />
        <Box component="button" type="button" onClick={() => (sure ? st.removeEntry(e.id) : setSure(true))} onBlur={() => setSure(false)}
          sx={btnSx({ px: 1.25, fontSize: 13, minHeight: 36, color: sure ? '#ff8a80' : 'rgba(255,255,255,.7)' })}>
          {sure ? (e.kind === 'pick' ? 'Unmark + refund?' : 'Delete?') : e.kind === 'pick' ? 'Unmark' : 'Delete'}
        </Box>
        <Box component="button" type="button" onClick={onDone} sx={btnSx({ px: 1.5, fontSize: 13, minHeight: 36 })}>Done</Box>
      </Box>
    </Box>
  );
}

// ---- the bottom bar: die + note ----

function Composer({ st }: { st: St }) {
  const [text, setText] = useState('');
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [custom, setCustom] = useState('');
  const go = (f: string) => {
    const r = roll(f);
    if (!r) return false;
    st.setFormula(r.f);
    st.addRoll(r);
    buzz([12, 40, 12]);
    return true;
  };
  const send = () => { if (text.trim()) { st.addNote(text); setText(''); } };
  return (
    <Box sx={{ flexShrink: 0, display: 'flex', alignItems: 'flex-end', gap: 0.75, p: 0.75, borderTop: '1px solid rgba(255,255,255,.08)', bgcolor: 'rgba(0,0,0,.18)' }}>
      <Box sx={{ display: 'flex' }}>
        <Box component="button" type="button" onClick={() => go(st.formula)} aria-label={`Roll ${st.formula}`}
          sx={btnSx({ px: 1.25, fontWeight: 800, fontSize: 15, borderTopRightRadius: 0, borderBottomRightRadius: 0, bgcolor: 'rgba(255,207,92,.12)', borderColor: 'rgba(255,207,92,.45)', color: '#ffe3a0' })}>
          <CasinoIcon fontSize="small" />{st.formula}
        </Box>
        <Box component="button" type="button" onClick={(e) => setMenu(e.currentTarget)} aria-label="Other dice"
          sx={btnSx({ px: 0, width: 30, borderLeft: 0, borderTopLeftRadius: 0, borderBottomLeftRadius: 0, bgcolor: 'rgba(255,207,92,.12)', borderColor: 'rgba(255,207,92,.45)', color: '#ffe3a0' })}>
          <ArrowDropUpIcon />
        </Box>
      </Box>
      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)} anchorOrigin={{ vertical: 'top', horizontal: 'left' }} transformOrigin={{ vertical: 'bottom', horizontal: 'left' }} sx={{ zIndex: TRACKER_Z + 10 }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(5, 52px)', gap: 0.75, p: 1 }}>
          {DICE.map((d) => (
            <Box key={d} component="button" type="button" onClick={() => { setMenu(null); go(d); }} sx={btnSx({ fontWeight: 800, fontSize: 14, borderColor: d === st.formula ? '#ffcf5c' : undefined })}>{d}</Box>
          ))}
        </Box>
        <Box sx={{ display: 'flex', gap: 0.75, px: 1, pb: 1 }}>
          <InputBase
            value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="4d6+2"
            onKeyDown={(e) => { if (e.key === 'Enter' && go(custom)) { setMenu(null); setCustom(''); } }}
            inputProps={{ 'aria-label': 'Dice formula', autoCapitalize: 'off', autoCorrect: 'off', spellCheck: false }}
            sx={{ flex: 1, fontSize: 16, px: 1, border: '1px solid rgba(255,255,255,.2)', borderRadius: 1.5 }}
          />
          <Box component="button" type="button" onClick={() => { if (go(custom)) { setMenu(null); setCustom(''); } }} sx={btnSx({ px: 1.5, fontSize: 14 })}>Roll</Box>
        </Box>
      </Menu>
      <InputBase
        multiline maxRows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="Note…"
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
        inputProps={{ 'aria-label': 'Write a note', enterKeyHint: 'send' }}
        sx={{ flex: 1, minHeight: 44, fontSize: 16, color: 'inherit', px: 1.25, py: 0.75, borderRadius: 1.5, bgcolor: 'rgba(255,255,255,.06)', border: '1px solid rgba(255,255,255,.12)' }}
      />
      <IconButton aria-label="Add the note" onClick={send} disabled={!text.trim()} sx={{ width: 44, height: 44, color: '#9fc2ff' }}><SendIcon /></IconButton>
    </Box>
  );
}
