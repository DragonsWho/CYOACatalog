// Tracker panel (successor of the "CYOA Calc" drawer): points with a built-in keypad calculator,
// the build (choices marked on the page), dice, private notes. Layouts from prefs:
// - sheet: bottom sheet, non-modal (the page stays scrollable above it). Drag the header: up/down
//   resizes, down to a one-line mini bar (points ± and last roll stay at hand), further closes;
// - side: panel along the dock side (phone landscape, tablets) — the viewer pads the column;
// - float: draggable/resizable window (desktop).
// Hidden while pinch-zoomed (fixed layers balloon over zoomed content), state kept.

import { PointerEvent as RPointerEvent, ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Box, IconButton, InputBase, Tab, Tabs, Tooltip, Typography, useMediaQuery } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';
import CloseIcon from '@mui/icons-material/Close';
import UndoIcon from '@mui/icons-material/Undo';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import CasinoIcon from '@mui/icons-material/Casino';
import SettingsIcon from '@mui/icons-material/TuneRounded';
import ErrorIcon from '@mui/icons-material/ErrorOutline';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import BackspaceIcon from '@mui/icons-material/BackspaceOutlined';
import { applyEntry, Counter, fmt, Roll, roll, TrackerState } from './tracker';
import { buildText, Pick } from './picks';
import { buzz, setPref, TrackerLayout, useViewerPrefs } from './prefs';
import { useVisualViewportScale } from '../../utils/useVisualViewportScale';

export const TRACKER_Z = 1150; // above AppBar (1100), below chat drawer (1199) — same as old calc
const BG = '#16181d';
const MINI_H = 60;

const QUICK_DICE = ['d4', 'd6', 'd8', 'd10', 'd12', 'd20', 'd100'];
type TabId = 'points' | 'build' | 'dice' | 'notes';

function lsTab(): TabId {
  try { const t = localStorage.getItem('sv3.trackerTab'); return t === 'dice' || t === 'notes' || t === 'build' ? t : 'points'; } catch { return 'points'; }
}

// What the tracker currently covers, so the viewer can pad the column and move the dock.
export interface TrackerInset { bottom: number; side: 'left' | 'right' | null; width: number }

interface Props {
  st: TrackerState;
  title: string;
  onJump: (p: Pick) => void;
  layout: TrackerLayout;
  onClose: () => void;
  onSettings: () => void;
  onInset?: (i: TrackerInset) => void;
  // start marking choices (the dock is hidden behind a sheet / side tracker)
  onMark?: () => void;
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

function useViewportHeight() {
  const [h, setH] = useState(() => (typeof window !== 'undefined' ? window.innerHeight : 800));
  useEffect(() => {
    const on = () => setH(window.innerHeight);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return h;
}

export default function Tracker({ st, title, onJump, layout, onClose, onSettings, onInset, onMark }: Props) {
  const prefs = useViewerPrefs();
  const zoomed = useVisualViewportScale() > 1.05;
  const coarse = useMediaQuery('(pointer: coarse)');
  const [tab, setTabRaw] = useState<TabId>(lsTab);
  const setTab = (t: TabId) => { setTabRaw(t); try { localStorage.setItem('sv3.trackerTab', t); } catch { /* */ } };
  const [mini, setMini] = useState(false);
  const lastRoll = st.rolls[0];
  const vh = useViewportHeight();
  const kb = useKeyboardInset();
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;

  // ---- sheet height: drag the header (6px threshold keeps tab taps working) ----
  const [dragH, setDragH] = useState<number | null>(null);
  const fullH = Math.round(prefs.sheetH * vh);
  const sheetPx = dragH ?? (mini ? MINI_H : fullH);
  const sideW = layout === 'side' ? Math.min(vh < 500 ? 300 : 360, Math.round(vw * (vh < 500 ? 0.46 : 0.88))) : 0;
  const sideLeft = prefs.dockSide === 'left';
  useEffect(() => {
    onInset?.(zoomed ? { bottom: 0, side: null, width: 0 }
      : layout === 'sheet' ? { bottom: sheetPx, side: null, width: 0 }
        : layout === 'side' ? { bottom: 0, side: sideLeft ? 'left' : 'right', width: sideW }
          : { bottom: 0, side: null, width: 0 });
  }, [layout, sheetPx, sideW, sideLeft, zoomed, onInset]);
  useEffect(() => () => onInset?.({ bottom: 0, side: null, width: 0 }), [onInset]);

  const headerDown = (e: RPointerEvent) => {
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
      // a drag ends in a click on whatever is under the finger — swallow it
      window.addEventListener('click', (c) => { c.stopPropagation(); c.preventDefault(); }, { capture: true, once: true });
      const h = h0 + (y0 - ev.clientY);
      setDragH(null);
      if (h < MINI_H * 0.6) onClose();
      else if (h < vh * 0.2) setMini(true);
      else { setMini(false); setPref('sheetH', Math.min(0.9, Math.max(0.25, h / vh))); }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  // ---- float window (desktop): drag by header, resize by corner. Default: the wider side margin ----
  const defaultFloat = () => {
    const w = 340;
    const h = Math.min(560, window.innerHeight - 120);
    const margin = (window.innerWidth - Math.min(1200, window.innerWidth)) / 2;
    const x = margin >= w + 24 ? window.innerWidth - margin + 12 : Math.max(16, window.innerWidth - w - 24);
    return { x: Math.min(x, window.innerWidth - w - 8), y: 96, w, h };
  };
  // saved on another monitor → clamp into this viewport
  const fl = (() => {
    const f = prefs.float ?? defaultFloat();
    const w = Math.min(Math.max(280, f.w), window.innerWidth - 16);
    const h = Math.min(Math.max(320, f.h), window.innerHeight - 16);
    return { w, h, x: Math.min(Math.max(8 - w + 80, f.x), window.innerWidth - 80), y: Math.min(Math.max(0, f.y), window.innerHeight - 48) };
  })();
  const [flLive, setFlLive] = useState<typeof fl | null>(null);
  // closing mid-drag must not leave window listeners behind
  const dragOff = useRef<(() => void) | null>(null);
  useEffect(() => () => dragOff.current?.(), []);
  const g = flLive ?? fl;
  const floatDrag = (e: RPointerEvent, kind: 'move' | 'size') => {
    if (layout !== 'float' || (e.target as Element).closest('button, [role="tab"], input')) return;
    e.preventDefault();
    const x0 = e.clientX; const y0 = e.clientY; const s = { ...g };
    let cur = s;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0; const dy = ev.clientY - y0;
      cur = kind === 'move'
        ? { ...s, x: Math.min(window.innerWidth - 80, Math.max(-s.w + 80, s.x + dx)), y: Math.min(window.innerHeight - 40, Math.max(0, s.y + dy)) }
        : { ...s, w: Math.max(280, s.w + dx), h: Math.max(320, s.h + dy) };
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

  const main = st.counters[0];
  const showMini = layout === 'sheet' && mini && dragH === null;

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

      {showMini ? (
        <Box onPointerDown={headerDown} sx={{ display: 'flex', alignItems: 'center', gap: 0.5, px: 1, touchAction: 'none', flex: 1, minHeight: 0 }}>
          {main && <MiniCounter c={main} st={st} />}
          <Box sx={{ flex: 1 }} />
          {lastRoll && <RollChip r={lastRoll} onClick={() => { setMini(false); setTab('dice'); }} />}
          <HeadBtn label="Expand tracker" onClick={() => setMini(false)}><ExpandLessIcon /></HeadBtn>
          <HeadBtn label="Close tracker" onClick={onClose}><CloseIcon /></HeadBtn>
        </Box>
      ) : (
        <>
          <Box onPointerDown={headerDown} sx={{ display: 'flex', alignItems: 'center', pl: 0.5, pr: 0.5, cursor: layout === 'float' ? 'grab' : 'default', flexShrink: 0, userSelect: 'none', touchAction: layout === 'sheet' ? 'none' : 'auto' }}>
            <Tabs
              value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons={false}
              sx={{ minHeight: 44, flex: 1, minWidth: 0, '& .MuiTab-root': { minHeight: 44, minWidth: 0, px: 1.25, textTransform: 'none', fontSize: 15 } }}
            >
              <Tab value="points" label="Points" />
              <Tab value="build" label={st.picks.length ? `Build · ${st.picks.length}` : 'Build'} />
              <Tab value="dice" label="Dice" />
              <Tab value="notes" label="My notes" />
            </Tabs>
            {lastRoll && tab !== 'dice' && <RollChip r={lastRoll} onClick={() => setTab('dice')} />}
            {st.saveError && <Tooltip title="Could not save (browser storage full or blocked)"><ErrorIcon color="error" fontSize="small" /></Tooltip>}
            {layout === 'sheet' && <HeadBtn label="Minimize" onClick={() => setMini(true)}><ExpandMoreIcon /></HeadBtn>}
            <HeadBtn label="Viewer settings" onClick={onSettings}><SettingsIcon /></HeadBtn>
            <HeadBtn label="Close tracker" onClick={onClose}><CloseIcon /></HeadBtn>
          </Box>
          <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', px: 1.25, pb: 1.25, pt: 0.5 }}>
            {tab === 'points' && <PointsTab st={st} coarse={coarse} />}
            {tab === 'build' && <BuildTab st={st} title={title} onJump={onJump} onMark={onMark} />}
            {tab === 'dice' && <DiceTab st={st} />}
            {tab === 'notes' && (
              <InputBase
                multiline fullWidth minRows={5} value={st.notes} onChange={(e) => st.setNotes(e.target.value)}
                placeholder={'Only you see these: build ideas, reminders…\nSaved in this browser.'}
                inputProps={{ 'aria-label': 'My notes' }}
                sx={{ alignItems: 'flex-start', p: 1, borderRadius: 1, bgcolor: 'rgba(0,0,0,.3)', color: 'inherit', fontSize: 16 }}
              />
            )}
          </Box>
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

function HeadBtn({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip title={label} disableInteractive>
      <IconButton aria-label={label} onClick={onClick} sx={{ width: 44, height: 44, color: 'inherit' }}>{children}</IconButton>
    </Tooltip>
  );
}

function rollText(r: Roll) {
  return `${r.f}: ${r.parts.join(' + ')}${r.mod ? ` ${r.mod > 0 ? '+' : '−'} ${Math.abs(r.mod)}` : ''} = ${r.total}`;
}

function RollChip({ r, onClick }: { r: Roll; onClick: () => void }) {
  return (
    <Box component="button" type="button" onClick={onClick} aria-label={`Last roll ${rollText(r)}. Open dice`} title={rollText(r)}
      sx={btnSx({ minHeight: 32, px: 1, mx: 0.5, fontWeight: 700, fontSize: 14, gap: 0.5 })}>
      <CasinoIcon sx={{ fontSize: 16 }} />{r.total}
    </Box>
  );
}

function btnSx(extra: object = {}) {
  return {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 0.5, minHeight: 44,
    border: '1px solid rgba(255,255,255,.16)', borderRadius: 1.5, bgcolor: 'rgba(255,255,255,.05)', color: 'inherit',
    cursor: 'pointer', font: 'inherit', touchAction: 'manipulation', userSelect: 'none', WebkitUserSelect: 'none',
    '&:active': { bgcolor: 'rgba(255,255,255,.14)' }, '&:disabled': { cursor: 'default' },
    '&:focus-visible': { outline: '2px solid #4f8cff', outlineOffset: 1 }, ...extra,
  };
}

// Tap = one step on release (so a scroll that starts on the button changes nothing); hold 350 ms =
// repeat with acceleration; keyboard / screen-reader activation = click with detail 0.
function useRepeat(step: () => void) {
  const t = useRef<number | undefined>(undefined);
  const st = useRef<{ x: number; y: number; repeating: boolean } | null>(null);
  const stepRef = useRef(step);
  stepRef.current = step;
  const stop = useCallback(() => { window.clearTimeout(t.current); t.current = undefined; st.current = null; }, []);
  useEffect(() => {
    // a lost pointerup (alt-tab, app switch) must not leave the counter running
    window.addEventListener('blur', stop);
    document.addEventListener('visibilitychange', stop);
    return () => { stop(); window.removeEventListener('blur', stop); document.removeEventListener('visibilitychange', stop); };
  }, [stop]);
  return {
    onPointerDown: (e: RPointerEvent) => {
      if (e.button > 0) return;
      stop();
      st.current = { x: e.clientX, y: e.clientY, repeating: false };
      let delay = 300;
      const tick = () => {
        if (!st.current) return;
        st.current.repeating = true;
        stepRef.current();
        delay = Math.max(45, delay * 0.8);
        t.current = window.setTimeout(tick, delay);
      };
      t.current = window.setTimeout(tick, 350);
    },
    onPointerMove: (e: RPointerEvent) => {
      const s = st.current;
      if (s && !s.repeating && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 8) stop();
    },
    onPointerUp: () => {
      const s = st.current;
      stop();
      if (s && !s.repeating) stepRef.current();
    },
    onPointerCancel: stop,
    onPointerLeave: stop,
    onClick: (e: React.MouseEvent) => { if (e.detail === 0) stepRef.current(); },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  };
}

function bumpRow(st: St, id: number, d: number) {
  st.setCounters((cs) => cs.map((x) => (x.id === id ? { ...x, value: Math.round((x.value + d) * 100) / 100 } : x)), `row:${id}`);
  buzz(6);
}

function MiniCounter({ c, st }: { c: Counter; st: St }) {
  const minus = useRepeat(() => bumpRow(st, c.id, -1));
  const plus = useRepeat(() => bumpRow(st, c.id, 1));
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
      <Typography noWrap sx={{ maxWidth: 110, fontSize: 14, color: 'rgba(255,255,255,.75)' }}>{c.name}</Typography>
      <Box component="button" type="button" aria-label={`Minus 1 ${c.name}`} {...minus} sx={btnSx({ width: 44, px: 0 })}><RemoveIcon /></Box>
      <Box aria-live="polite" sx={{ minWidth: 48, textAlign: 'center', fontSize: 20, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{fmt(c.value)}</Box>
      <Box component="button" type="button" aria-label={`Plus 1 ${c.name}`} {...plus} sx={btnSx({ width: 44, px: 0 })}><AddIcon /></Box>
    </Box>
  );
}

function PointsTab({ st, coarse }: { st: St; coarse: boolean }) {
  const [editing, setEditing] = useState<number | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const add = () => st.setCounters((c) => [...c, { id: Date.now(), name: c.length ? `Stat ${c.length + 1}` : 'Points', value: 0 }]);
  const fresh = st.counters.length === 1 && st.counters[0].value === 0 && !st.picks.length && !st.undoDepth;
  return (
    <Box>
      {st.counters.map((c) => (
        <CounterRow
          key={c.id} c={c} st={st} coarse={coarse} editing={editing === c.id}
          onEdit={(on) => setEditing(on ? c.id : null)}
          recent={recent}
          onCommitted={(entry) => { if (/^[-+*/×÷−]/.test(entry.trim())) setRecent((r) => [entry.trim(), ...r.filter((x) => x !== entry.trim())].slice(0, 5)); }}
        />
      ))}
      {fresh && (
        <Typography variant="body2" sx={{ mt: 1, color: '#ffd28a' }}>Tap the 0 to enter your starting points.</Typography>
      )}
      <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
        <Box component="button" type="button" onClick={add} sx={btnSx({ flex: 1, fontSize: 14 })}><AddIcon fontSize="small" /> Add row</Box>
        <Box component="button" type="button" disabled={!st.undoDepth} onClick={() => { st.undoLast(); buzz(8); }} sx={btnSx({ px: 1.5, fontSize: 14, opacity: st.undoDepth ? 1 : 0.4 })}>
          <UndoIcon fontSize="small" /> Undo
        </Box>
      </Box>
      <Typography variant="caption" component="p" sx={{ mt: 1, color: 'rgba(255,255,255,.6)', lineHeight: 1.45 }}>
        Tap a number to change it: <b>−35</b> spends, <b>+10</b> adds, <b>×2</b> doubles, <b>120−35</b> sets. Hold − / + to repeat.
      </Typography>
    </Box>
  );
}

function CounterRow({ c, st, coarse, editing, onEdit, recent, onCommitted }: {
  c: Counter; st: St; coarse: boolean; editing: boolean; onEdit: (on: boolean) => void; recent: string[]; onCommitted: (entry: string) => void;
}) {
  const [entry, setEntry] = useState('');
  const [flash, setFlash] = useState<number | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const minus = useRepeat(() => bumpRow(st, c.id, -1));
  const plus = useRepeat(() => bumpRow(st, c.id, 1));
  const parsed = entry.trim() ? applyEntry(c.value, entry) : null;
  useEffect(() => { if (!editing) setEntry(''); }, [editing]);

  const commit = (e = entry) => {
    const v = e.trim() ? applyEntry(c.value, e) : null;
    if (v !== null && v !== c.value) {
      const d = v - c.value;
      st.setCounters((cs) => cs.map((x) => (x.id === c.id ? { ...x, value: v } : x)));
      setFlash(d);
      window.setTimeout(() => setFlash(null), 1400);
      buzz(10);
      onCommitted(e);
    }
    onEdit(false);
  };

  return (
    <Box sx={{ borderBottom: '1px solid rgba(255,255,255,.07)', py: 0.6 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
        <InputBase
          value={c.name}
          onChange={(e) => st.setCounters((cs) => cs.map((x) => (x.id === c.id ? { ...x, name: e.target.value } : x)), `name:${c.id}`)}
          placeholder="Name"
          sx={{ flex: 1, minWidth: 60, color: 'inherit', fontSize: 16, '& input': { borderBottom: '1px dashed transparent' }, '& input:hover, & input:focus': { borderBottomColor: 'rgba(255,255,255,.3)' } }}
          inputProps={{ 'aria-label': 'Row name', maxLength: 40 }}
        />
        <Box component="button" type="button" aria-label={`Minus 1 ${c.name}`} {...minus} sx={btnSx({ width: 44, px: 0 })}><RemoveIcon /></Box>
        <Box sx={{ position: 'relative', width: 88 }}>
          {editing && !coarse ? (
            <InputBase
              autoFocus value={entry} onChange={(e) => setEntry(e.target.value)}
              onBlur={() => (parsed !== null ? commit() : onEdit(false))}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } if (e.key === 'Escape') { e.stopPropagation(); onEdit(false); } }}
              placeholder={fmt(c.value)}
              inputProps={{ 'aria-label': `New value or change for ${c.name}`, style: { textAlign: 'center', padding: 0 } }}
              sx={{ width: '100%', height: 44, px: 0.5, borderRadius: 1.5, border: '1px solid #4f8cff', bgcolor: 'rgba(79,140,255,.12)', color: 'inherit', fontSize: 18, fontWeight: 700 }}
            />
          ) : (
            <Box
              component="button" type="button" onClick={() => onEdit(!editing)} aria-expanded={editing}
              aria-label={`${c.name}: ${fmt(c.value)}. Change`}
              sx={btnSx({ width: '100%', fontSize: 20, fontWeight: 800, fontVariantNumeric: 'tabular-nums', borderColor: editing ? '#4f8cff' : 'rgba(255,255,255,.26)', bgcolor: editing ? 'rgba(79,140,255,.12)' : undefined })}
            >
              {editing && entry ? entry : fmt(c.value)}
            </Box>
          )}
          {flash !== null && !editing && (
            <Box aria-hidden sx={{ position: 'absolute', top: -14, right: 0, fontSize: 12, fontWeight: 700, color: flash < 0 ? '#ff9e9e' : '#9be89b', pointerEvents: 'none' }}>
              {flash > 0 ? '+' : ''}{fmt(flash)}
            </Box>
          )}
        </Box>
        <Box component="button" type="button" aria-label={`Plus 1 ${c.name}`} {...plus} sx={btnSx({ width: 44, px: 0 })}><AddIcon /></Box>
        <IconButton
          aria-label={confirmDel ? `Confirm deleting ${c.name}` : `Delete ${c.name}`}
          onClick={() => (confirmDel ? st.setCounters((cs) => cs.filter((x) => x.id !== c.id)) : setConfirmDel(true))}
          onBlur={() => setConfirmDel(false)}
          sx={{ width: 40, height: 44, color: confirmDel ? '#ff8a80' : 'rgba(255,255,255,.55)' }}
        >
          {confirmDel ? <Typography sx={{ fontSize: 11, fontWeight: 800 }}>DEL?</Typography> : <DeleteOutlineIcon fontSize="small" />}
        </IconButton>
      </Box>
      {editing && (
        <Box sx={{ mt: 0.75 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap', minHeight: 28, mb: 0.5 }}>
            <Typography sx={{ fontSize: 14, color: parsed === null && entry.trim() ? '#ff9e9e' : 'rgba(255,255,255,.75)', fontVariantNumeric: 'tabular-nums' }}>
              {entry.trim() ? (parsed === null ? 'Not a number yet' : `${fmt(c.value)} → ${fmt(parsed)}`) : 'Type a change (−35) or a new value'}
            </Typography>
            <Box sx={{ flex: 1 }} />
            {recent.map((r) => (
              <Box key={r} component="button" type="button" onClick={() => commit(r)} sx={btnSx({ minHeight: 30, px: 1, fontSize: 13 })}>{r}</Box>
            ))}
          </Box>
          {coarse && <Keypad entry={entry} setEntry={setEntry} onDone={() => commit()} onCancel={() => onEdit(false)} canCommit={parsed !== null} />}
        </Box>
      )}
    </Box>
  );
}

// Own keypad on touch screens: the OS keyboard covers the sheet AND the page with the prices, and
// iOS hides − and × behind a second layer.
function Keypad({ entry, setEntry, onDone, onCancel, canCommit }: { entry: string; setEntry: (s: string) => void; onDone: () => void; onCancel: () => void; canCommit: boolean }) {
  const key = (k: string) => () => { setEntry(entry + k); buzz(4); };
  const cell = (label: ReactNode, onClick: () => void, aria: string, extra: object = {}) => (
    <Box key={aria} component="button" type="button" aria-label={aria} onClick={onClick} sx={btnSx({ minHeight: 46, fontSize: 20, fontWeight: 700, ...extra })}>{label}</Box>
  );
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 0.75 }} role="group" aria-label="Keypad">
      {['7', '8', '9'].map((d) => cell(d, key(d), d))}
      {cell(<BackspaceIcon />, () => setEntry(entry.slice(0, -1)), 'Delete last')}
      {['4', '5', '6'].map((d) => cell(d, key(d), d))}
      {cell('−', key('-'), 'Minus', { color: '#ff9e9e' })}
      {['1', '2', '3'].map((d) => cell(d, key(d), d))}
      {cell('+', key('+'), 'Plus', { color: '#9be89b' })}
      {cell('Cancel', onCancel, 'Cancel', { fontSize: 14, fontWeight: 600 })}
      {cell('0', key('0'), '0')}
      {cell('×', key('*'), 'Times')}
      {cell('✓', onDone, 'Apply', { bgcolor: canCommit ? 'rgba(79,140,255,.35)' : undefined, borderColor: canCommit ? '#4f8cff' : undefined })}
    </Box>
  );
}

function BuildTab({ st, title, onJump, onMark }: { st: St; title: string; onJump: (p: Pick) => void; onMark?: () => void }) {
  const { pickApply } = useViewerPrefs();
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const picks = [...st.picks].sort((a, b) => a.page - b.page || a.b[1] - b.b[1]);
  if (!picks.length) {
    return (
      <Box sx={{ p: 1 }}>
        <Typography variant="body2" sx={{ color: 'rgba(255,255,255,.7)', lineHeight: 1.55, mb: 1.5 }}>
          Nothing marked yet. Mark the options you take right on the page: they get a check mark{pickApply ? ' and their price is counted' : ''}.
          Your build stays in this browser.
        </Typography>
        {onMark && <Box component="button" type="button" onClick={onMark} sx={btnSx({ width: '100%', fontSize: 15 })}>✓ Mark choices</Box>}
      </Box>
    );
  }
  // per row: "Level +1 · Agency −3"; prices of currencies nobody tracks are listed apart
  const byRow = new Map<number, number>();
  let uncounted = 0;
  for (const k of picks) {
    if (!k.delta) continue;
    if (k.counterId !== null && st.counters.some((c) => c.id === k.counterId)) byRow.set(k.counterId, (byRow.get(k.counterId) ?? 0) + k.delta);
    else uncounted++;
  }
  const sums = [...byRow].filter(([, v]) => v).map(([id, v]) => `${st.counters.find((c) => c.id === id)?.name} ${v > 0 ? '+' : '−'}${fmt(Math.abs(v))}`);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(buildText(title, picks, st.counters));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { /* clipboard blocked */ }
  };
  return (
    <Box>
      {picks.map((k) => (
        <Box key={k.id} sx={{ display: 'flex', alignItems: 'center', gap: 0.5, borderBottom: '1px solid rgba(255,255,255,.07)' }}>
          <IconButton onClick={() => onJump(k)} sx={{ width: 40, height: 44, color: '#3ddc84' }} aria-label={`Show ${k.label || 'choice'} on page ${k.page + 1}`}><PlaceIcon fontSize="small" /></IconButton>
          <InputBase
            value={k.label} placeholder={`Page ${k.page + 1}`}
            onChange={(e) => st.updatePick(k.id, { label: e.target.value }, `label:${k.id}`)}
            sx={{ flex: 1, minWidth: 0, color: 'inherit', fontSize: 16 }} inputProps={{ 'aria-label': 'Choice name', maxLength: 60 }}
          />
          <PriceInput pick={k} onChange={(d) => st.updatePick(k.id, { delta: d }, `price:${k.id}`, pickApply)} />
          {k.unit && !!k.delta && (
            <Typography component="span" title={k.counterId === null ? 'Not counted: no row with this name' : undefined}
              sx={{ maxWidth: 64, fontSize: 11, lineHeight: 1.1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: k.counterId === null ? 'rgba(255,255,255,.4)' : 'rgba(255,255,255,.7)', textDecoration: k.counterId === null ? 'line-through' : 'none' }}>
              {k.unit}
            </Typography>
          )}
          <IconButton aria-label={`Unmark ${k.label || 'choice'}`} onClick={() => st.removePick(k.id)} sx={{ width: 40, height: 44, color: 'rgba(255,255,255,.55)', '&:hover': { color: '#ff8a80' } }}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </Box>
      ))}
      <Typography variant="body2" sx={{ mt: 1, color: 'rgba(255,255,255,.75)' }}>
        {picks.length} choice{picks.length === 1 ? '' : 's'}{sums.length ? ` · ${sums.join(' · ')}` : ''}
        {uncounted > 0 && ` · ${uncounted} not counted (crossed-out currency has no row)`}
      </Typography>
      <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
        <Box component="button" type="button" onClick={copy} sx={btnSx({ flex: 1, fontSize: 14 })}>
          <ContentCopyIcon fontSize="small" /> {copied ? 'Copied!' : 'Copy build as text'}
        </Box>
        <Box component="button" type="button" onClick={() => (confirm ? (st.clearPicks(true), setConfirm(false)) : setConfirm(true))}
          onBlur={() => setConfirm(false)} sx={btnSx({ px: 1.5, fontSize: 14, color: confirm ? '#ff8a80' : 'inherit' })}>
          {confirm ? 'Sure? Refund all' : 'Clear'}
        </Box>
      </Box>
      <Typography variant="caption" component="p" sx={{ mt: 1, color: 'rgba(255,255,255,.6)' }}>
        Wrong price? Edit it here: the difference is settled on its row. Negative = costs.
      </Typography>
    </Box>
  );
}

// Own text while typing: a controlled numeric field can't pass through "-" on its way to "-5".
function PriceInput({ pick, onChange }: { pick: Pick; onChange: (d: number | null) => void }) {
  const shown = pick.delta === null ? '' : pick.delta > 0 ? `+${pick.delta}` : String(pick.delta);
  const [text, setText] = useState<string | null>(null);
  const d = pick.delta;
  return (
    <InputBase
      value={text ?? shown} placeholder="price"
      onFocus={() => setText(shown)}
      onBlur={() => setText(null)}
      onChange={(e) => {
        const v = e.target.value.trim().replace(/[−–]/g, '-');
        if (!/^[-+]?\d{0,6}$/.test(v)) return;
        setText(v);
        if (v === '') onChange(null);
        else if (/\d/.test(v)) onChange(parseInt(v, 10));
      }}
      // "text" not "numeric": the iOS numeric pad has no minus key
      inputProps={{ inputMode: 'text', enterKeyHint: 'done', 'aria-label': 'Price, negative spends', style: { textAlign: 'right', padding: 0 } }}
      sx={{ width: 60, color: d && d < 0 ? '#ff9e9e' : d ? '#9be89b' : 'inherit', fontWeight: 700, fontSize: 16 }}
    />
  );
}

function DiceTab({ st }: { st: St }) {
  const [rolling, setRolling] = useState<number | null>(null);
  const [bad, setBad] = useState(false);
  const anim = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearInterval(anim.current), []);
  const go = (f: string) => {
    const r = roll(f);
    if (!r) { setBad(true); return; }
    setBad(false);
    st.setFormula(f);
    window.clearInterval(anim.current);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { st.setRolls((rs) => [r, ...rs].slice(0, 30)); buzz(15); return; }
    let n = 0;
    const sides = parseInt(r.f.split('d')[1] ?? '20', 10) || 20;
    const max = r.parts.length * sides + r.mod;
    anim.current = window.setInterval(() => {
      setRolling(1 + Math.floor(Math.random() * Math.max(2, max)));
      if (++n >= 7) {
        window.clearInterval(anim.current);
        setRolling(null);
        st.setRolls((rs) => [r, ...rs].slice(0, 30));
        buzz([10, 30, 18]);
      }
    }, 55);
  };
  const last: Roll | undefined = st.rolls[0];
  return (
    <Box>
      {/* result first: it is what the reader waits for, and on small phones the rest scrolls */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 1, minHeight: 56 }}>
        <Box aria-hidden sx={{ fontSize: 44, fontWeight: 800, lineHeight: 1, minWidth: 64, textAlign: 'center', fontVariantNumeric: 'tabular-nums', color: rolling !== null ? 'rgba(255,255,255,.4)' : '#fff' }}>
          {rolling ?? last?.total ?? '–'}
        </Box>
        <Typography variant="body2" sx={{ color: 'rgba(255,255,255,.7)' }}>
          {last && rolling === null ? (last.parts.length > 1 || last.mod ? rollText(last) : last.f) : rolling !== null ? 'Rolling…' : 'Pick a die'}
        </Typography>
        <Box component="span" aria-live="polite" sx={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
          {last && rolling === null ? `Rolled ${last.total}` : ''}
        </Box>
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(44px, 1fr))', gap: 0.5, mb: 1 }}>
        {QUICK_DICE.map((d) => (
          <Box key={d} component="button" type="button" onClick={() => go(d)} sx={btnSx({ fontWeight: 700, fontSize: 14, px: 0 })}>{d}</Box>
        ))}
      </Box>
      <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
        <InputBase
          value={st.formula} onChange={(e) => { st.setFormula(e.target.value); setBad(false); }}
          onKeyDown={(e) => { if (e.key === 'Enter') go(st.formula); }}
          placeholder="2d6+3"
          inputProps={{ 'aria-label': 'Dice formula', enterKeyHint: 'go', autoCapitalize: 'off', autoCorrect: 'off', spellCheck: false }}
          sx={{ flex: 1, height: 44, px: 1.25, borderRadius: 1.5, border: `1px solid ${bad ? '#ff8a80' : 'rgba(255,255,255,.2)'}`, color: 'inherit', fontSize: 16, fontWeight: 600 }}
        />
        <Box component="button" type="button" onClick={() => go(st.formula)} sx={btnSx({ px: 2, bgcolor: 'rgba(79,140,255,.25)', borderColor: 'rgba(79,140,255,.6)', fontWeight: 700 })}>
          <CasinoIcon fontSize="small" /> Roll
        </Box>
      </Box>
      {st.rolls.length > 1 && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 1 }}>
          {st.rolls.slice(1, 16).map((r) => (
            <Box key={r.at} component="button" type="button" onClick={() => go(r.f)} title={`${rollText(r)} · roll again`} sx={btnSx({ minHeight: 30, px: 0.75, fontSize: 12, color: 'rgba(255,255,255,.75)' })}>
              {r.f} → <b>&nbsp;{r.total}</b>
            </Box>
          ))}
          <Box component="button" type="button" onClick={() => st.setRolls([])} sx={btnSx({ minHeight: 30, px: 0.75, fontSize: 12, color: 'rgba(255,255,255,.6)' })}>clear</Box>
        </Box>
      )}
    </Box>
  );
}
