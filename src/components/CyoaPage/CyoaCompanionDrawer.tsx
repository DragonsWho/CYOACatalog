// The classic CYOA Calc of static games: counters, a dice roller and free notes, saved in this browser
// (`cyoa_save_<gameId>` = {counters, notes}; other trackers keep their own fields in the same key). It is the page's
// calculator when the notebook is off: ?beta=0, or static mode (utils/staticMode) – then its head has the way back.
// Everything stays inside the window: the notes scroll in their own box, counter rows wrap on a narrow screen, the
// PC window never leaves the screen (it was dragged or sized past an edge and lost; long notes spilled out of it).

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { thinScrollbar } from '../../styles/scrollbar';
import {
  Box,
  Typography,
  IconButton,
  Button,
  Paper,
  Tooltip,
  useMediaQuery,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  InputBase,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { useVisualViewportScale } from '../../utils/useVisualViewportScale';
import {
  Add as AddIcon,
  Remove as RemoveIcon,
  DeleteOutline as DeleteIcon,
  Save as SaveIcon,
  Error as ErrorIcon,
  Calculate as CalculateIcon,
  Close as CloseIcon,
  DragIndicator as DragIcon,
  SouthEast as ResizeIcon,
  Casino as DiceIcon,
  TouchAppOutlined as CardsIcon,
} from '@mui/icons-material';

// Calculator layer: above the site AppBar (1100) — the floating window can be dragged anywhere and
// must not go UNDER the header — but below quick chat (ChatDrawer backdrop 1199, drawer 1200).
// Previously button 1200 / window 1300 covered the open chat on static game pages. Change only
// together with ChatDrawer.
const CALC_BUTTON_Z = 1140;
const CALC_WINDOW_Z = 1150;

const MIN_W = 300;
const MIN_H = 360;
const EDGE = 8;          // the window keeps this far from the screen's edges
const WIN_KEY = 'cyoa_calc_win'; // the PC window's place and size, for every game

interface Counter {
  id: number;
  name: string;
  value: number;
}

interface GameState {
  counters: Counter[];
  notes: string;
}

interface Win { left: number; top: number; width: number; height: number }

interface CyoaCompanionDrawerProps {
  gameId: string;
  onNotebook?: () => void; // static mode: back to the notebook and the card taps
}

// the window inside the screen: smaller first (down to the minimum), then moved
function fitWin(w: Win): Win {
  if (typeof window === 'undefined') return w;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.max(Math.min(MIN_W, vw - 2 * EDGE), Math.min(w.width, vw - 2 * EDGE));
  const height = Math.max(Math.min(MIN_H, vh - 2 * EDGE), Math.min(w.height, vh - 2 * EDGE));
  const left = Math.min(Math.max(EDGE, w.left), Math.max(EDGE, vw - width - EDGE));
  const top = Math.min(Math.max(EDGE, w.top), Math.max(EDGE, vh - height - EDGE));
  return { left, top, width, height };
}

function loadWin(): Win {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const def: Win = { width: 340, height: 520, left: vw - 340 - 20, top: vh - 520 - 100 };
  try {
    const o = JSON.parse(localStorage.getItem(WIN_KEY) || 'null');
    if (o && [o.left, o.top, o.width, o.height].every((v) => typeof v === 'number' && Number.isFinite(v))) return fitWin(o);
  } catch { /* storage off or junk */ }
  return fitWin(def);
}

// how far the on-screen keyboard (or the browser's bottom bar) covers the layout viewport's bottom
function useBottomInset(on: boolean): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!on || !vv) return undefined;
    const f = () => setInset(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    f();
    vv.addEventListener('resize', f);
    vv.addEventListener('scroll', f);
    return () => { vv.removeEventListener('resize', f); vv.removeEventListener('scroll', f); };
  }, [on]);
  return inset;
}

// Dice roller accepts a bare face count ("20") or NdM+K ("4d6+2", "d20-1").
function parseDiceFormula(raw: string): { count: number; sides: number; modifier: number } | null {
  const input = raw.trim();
  if (!input) return null;
  const full = input.match(/^(\d*)d(\d+)\s*([+-]\s*\d+)?$/i);
  if (full) {
    const count = Math.max(1, Math.min(50, full[1] ? parseInt(full[1], 10) : 1));
    const sides = Math.max(2, Math.min(1000, parseInt(full[2], 10)));
    const modifier = full[3] ? parseInt(full[3].replace(/\s/g, ''), 10) : 0;
    return { count, sides, modifier };
  }
  const plain = input.match(/^(\d+)$/);
  if (plain) return { count: 1, sides: Math.max(2, Math.min(1000, parseInt(plain[1], 10))), modifier: 0 };
  return null;
}

// a counter's value, typed: "12" sets it, "+5" / "-3" changes it (as the ± buttons do)
function ValueField({ value, onSet }: { value: number; onSet: (v: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text == null) return;
    const t = text.trim().replace(',', '.').replace(/[−–—]/g, '-');
    const n = Number(t);
    if (t !== '' && Number.isFinite(n)) onSet(/^[+-]/.test(t) && t !== '-0' ? value + n : n);
    setText(null);
  };
  const shown = text ?? String(value);
  return (
    <InputBase
      value={shown}
      onFocus={(e) => { setText(String(value)); requestAnimationFrame(() => e.target.select()); }}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setText(null); (e.target as HTMLInputElement).blur(); } }}
      inputProps={{ inputMode: 'decimal', 'aria-label': 'Value: type a number, or +5 / -3 to change it', title: 'Type a number, or +5 / -3 to change it' }}
      sx={{
        width: `${Math.min(9, Math.max(2, shown.length)) + 1.5}ch`, flexShrink: 0, fontWeight: 'bold', fontSize: '1rem',
        '& input': { textAlign: 'center', p: '2px 0', overflow: 'hidden', textOverflow: 'ellipsis' },
      }}
    />
  );
}

export default function CyoaCompanionDrawer({ gameId, onNotebook }: CyoaCompanionDrawerProps) {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
  // Hide the floating Calc button while pinch-zoomed so it doesn't balloon over content.
  const isZoomed = useVisualViewportScale() > 1.05;

  const [isOpen, setIsOpen] = useState(false);
  const [counters, setCounters] = useState<Counter[]>([]);
  const [notes, setNotes] = useState('');
  const [hasError, setHasError] = useState(false);
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const bottomInset = useBottomInset(isOpen && isMobile);

  const [diceFormula, setDiceFormula] = useState('20');
  const [lastRoll, setLastRoll] = useState<number | null>(null);
  const [lastBreakdown, setLastBreakdown] = useState('');
  const [isRolling, setIsRolling] = useState(false);
  const [rollHistory, setRollHistory] = useState<number[]>([]);
  const rollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [win, setWin] = useState<Win>(loadWin);
  const winRef = useRef(win);
  winRef.current = win;
  const saveWin = () => { try { localStorage.setItem(WIN_KEY, JSON.stringify(winRef.current)); } catch { /* storage off */ } };

  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // the screen got smaller (window resized, phone turned): bring the window back inside
  useEffect(() => {
    if (!isOpen || isMobile) return undefined;
    setWin((w) => fitWin(w));
    const f = () => setWin((w) => fitWin(w));
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, [isOpen, isMobile]);

  useEffect(() => {
    const storageKey = `cyoa_save_${gameId}`;
    try {
      const savedData = localStorage.getItem(storageKey);
      if (savedData) {
        const parsed: GameState = JSON.parse(savedData);
        setCounters(Array.isArray(parsed.counters) ? parsed.counters.filter((c) => c && typeof c === 'object').map((c, i) => ({
          id: typeof c.id === 'number' ? c.id : Date.now() + i,
          name: typeof c.name === 'string' ? c.name : '',
          value: Number.isFinite(Number(c.value)) ? Number(c.value) : 0,
        })) : []);
        setNotes(typeof parsed.notes === 'string' ? parsed.notes : '');
      } else {
        setCounters([{ id: Date.now(), name: 'Points', value: 100 }]);
      }
    } catch (e) {
      console.error('Load error', e);
    }
  }, [gameId]);

  const triggerSave = useCallback(() => {
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(() => {
      try {
        // Keep fields other trackers store in the same key (static viewer's `log`): rewriting only
        // {counters, notes} silently dropped the run journal.
        const key = `cyoa_save_${gameId}`;
        let prev: Record<string, unknown> = {};
        try { const p = JSON.parse(localStorage.getItem(key) || '{}'); if (p && typeof p === 'object' && !Array.isArray(p)) prev = p; } catch { /* corrupt → overwrite */ }
        const stateToSave: GameState = { counters, notes };
        localStorage.setItem(key, JSON.stringify({ ...prev, ...stateToSave }));
        setHasError(false);
      } catch (e) {
        console.error(e);
        setHasError(true);
      }
    }, 1000);
  }, [counters, notes, gameId]);

  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    triggerSave();
  }, [counters, notes, triggerSave]);

  const addCounter = () => setCounters((prev) => [...prev, { id: Date.now(), name: 'New Stat', value: 0 }]);
  const executeDelete = () => {
    if (deleteId !== null) {
      setCounters((prev) => prev.filter((c) => c.id !== deleteId));
      setDeleteId(null);
    }
  };
  // decimals stay tidy: 0.1 + 0.2 shows 0.3
  const tidy = (v: number) => Math.round(v * 1e6) / 1e6;
  const updateVal = (id: number, delta: number) => setCounters((prev) => prev.map((c) => (c.id === id ? { ...c, value: tidy(c.value + delta) } : c)));
  const setVal = (id: number, v: number) => setCounters((prev) => prev.map((c) => (c.id === id ? { ...c, value: tidy(v) } : c)));
  const updateName = (id: number, newName: string) => setCounters((prev) => prev.map((c) => (c.id === id ? { ...c, name: newName } : c)));

  const rollDice = () => {
    const parsed = parseDiceFormula(diceFormula);
    if (!parsed) return;
    const { count, sides, modifier } = parsed;
    if (rollIntervalRef.current) clearInterval(rollIntervalRef.current);
    setIsRolling(true);
    let ticks = 0;
    rollIntervalRef.current = setInterval(() => {
      const preview = Array.from({ length: count }, () => 1 + Math.floor(Math.random() * sides));
      setLastRoll(preview.reduce((a, b) => a + b, 0) + modifier);
      ticks += 1;
      if (ticks >= 8) {
        if (rollIntervalRef.current) clearInterval(rollIntervalRef.current);
        const rolls = Array.from({ length: count }, () => 1 + Math.floor(Math.random() * sides));
        const total = rolls.reduce((a, b) => a + b, 0) + modifier;
        setLastRoll(total);
        setLastBreakdown(
          count > 1 || modifier !== 0
            ? `${rolls.join(' + ')}${modifier ? (modifier > 0 ? ` + ${modifier}` : ` - ${-modifier}`) : ''} = ${total}`
            : '',
        );
        setRollHistory((prev) => [total, ...prev].slice(0, 20));
        setIsRolling(false);
      }
    }, 60);
  };

  useEffect(() => () => {
    if (rollIntervalRef.current) clearInterval(rollIntervalRef.current);
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
  }, []);

  // dragging and resizing: pointer events (mouse and pen), the window stays on screen all the way
  const drag = useRef<null | { kind: 'move' | 'size'; x: number; y: number; w: Win }>(null);
  const onPointerMove = useCallback((e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (d.kind === 'move') setWin(fitWin({ ...d.w, left: d.w.left + dx, top: d.w.top + dy }));
    else {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setWin({
        ...d.w,
        width: Math.max(MIN_W, Math.min(d.w.width + dx, vw - d.w.left - EDGE)),
        height: Math.max(MIN_H, Math.min(d.w.height + dy, vh - d.w.top - EDGE)),
      });
    }
  }, []);
  const onPointerUp = useCallback(() => {
    drag.current = null;
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', onPointerUp);
    document.body.style.userSelect = '';
    setWin((w) => fitWin(w));
    requestAnimationFrame(saveWin);
  }, [onPointerMove]);
  const startDrag = (kind: 'move' | 'size') => (e: React.PointerEvent) => {
    if (isMobile || e.button !== 0) return;
    if (kind === 'move' && (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.stopPropagation();
    drag.current = { kind, x: e.clientX, y: e.clientY, w: winRef.current };
    document.body.style.userSelect = 'none';
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
  };
  useEffect(() => () => {
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', onPointerUp);
  }, [onPointerMove, onPointerUp]);

  const smallBtn = { minWidth: 30, px: 0, py: 0.25, color: 'rgba(255,255,255,0.7)', fontSize: 13 } as const;

  // Opened by button only. Right-to-left swipe no longer opens the calculator: since chat v2
  // (2026-08-06) that gesture opens chat site-wide, and on static game pages one motion opened
  // both. Author's decision: the gesture belongs to chat; calculator via the floating "Calc"
  // button, closed via the header ×.
  const renderContent = () => (
    <>
      <Box
        sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 1, flexShrink: 0, cursor: isMobile ? 'default' : 'grab', touchAction: 'none' }}
        onPointerDown={startDrag('move')}
      >
        {!isMobile && <DragIcon sx={{ color: 'rgba(255,255,255,0.3)', fontSize: 20, flexShrink: 0 }} />}
        <Typography noWrap variant="subtitle1" sx={{ flex: 1, minWidth: 0, fontWeight: 'bold', color: theme.palette.text.primary, userSelect: 'none' }}>
          CYOA Calculator
        </Typography>
        <Tooltip title={hasError ? 'Error saving data!' : 'Saved in this browser'}>
          <Box sx={{ display: 'flex', alignItems: 'center', opacity: 0.8, flexShrink: 0 }}>
            {hasError ? <ErrorIcon color="error" fontSize="small" /> : <SaveIcon color="success" fontSize="small" />}
          </Box>
        </Tooltip>
        {onNotebook && (
          <Tooltip title="Static mode is on. Back to the notebook and clickable cards">
            <Button size="small" startIcon={<CardsIcon />} onClick={onNotebook}
              sx={{ flexShrink: 0, textTransform: 'none', fontSize: 12.5, py: 0.25, px: 1, minWidth: 0, color: '#90caf9', border: '1px solid rgba(100,181,246,.45)', borderRadius: '7px' }}>
              Clickable
            </Button>
          </Tooltip>
        )}
        <IconButton size="small" aria-label="Close the calculator" onClick={() => setIsOpen(false)} sx={{ flexShrink: 0 }}><CloseIcon fontSize="small" /></IconButton>
      </Box>

      {/* counters: shrink and scroll when the window is short, so the notes below always keep their room */}
      <Box sx={{ flex: '0 1 auto', minHeight: 56, maxHeight: '45%', overflowY: 'auto', overflowX: 'hidden', mb: 1, pr: 0.5, ...thinScrollbar }}>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
          {counters.map((counter) => (
            <Paper key={counter.id} elevation={0} sx={{ p: '4px 6px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 0.5, rowGap: 0.25, bgcolor: 'rgba(255,255,255,0.05)' }}>
              <InputBase
                value={counter.name}
                onChange={(e) => updateName(counter.id, e.target.value)}
                placeholder="Name"
                inputProps={{ 'aria-label': 'Counter name' }}
                sx={{ flex: '1 1 70px', minWidth: 0, fontSize: '0.9rem', '& input': { overflow: 'hidden', textOverflow: 'ellipsis' } }}
              />
              {/* ± and delete stay together: a narrow window moves the name onto its own line, not the bin */}
              <Box sx={{ display: 'flex', alignItems: 'center', flexShrink: 0, ml: 'auto', gap: 0.25 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', flexShrink: 0, bgcolor: 'rgba(0,0,0,0.2)', borderRadius: 1, p: '2px' }}>
                <Button size="small" sx={smallBtn} onClick={() => updateVal(counter.id, -5)} aria-label="Minus 5">-5</Button>
                <IconButton size="small" onClick={() => updateVal(counter.id, -1)} aria-label="Minus 1"><RemoveIcon fontSize="small" /></IconButton>
                <ValueField value={counter.value} onSet={(v) => setVal(counter.id, v)} />
                <IconButton size="small" onClick={() => updateVal(counter.id, 1)} aria-label="Plus 1"><AddIcon fontSize="small" /></IconButton>
                <Button size="small" sx={smallBtn} onClick={() => updateVal(counter.id, 5)} aria-label="Plus 5">+5</Button>
              </Box>
              <IconButton size="small" color="error" aria-label="Delete this row" onClick={() => setDeleteId(counter.id)} sx={{ flexShrink: 0 }}><DeleteIcon fontSize="small" /></IconButton>
              </Box>
            </Paper>
          ))}
        </Box>
      </Box>

      <Button variant="outlined" size="small" startIcon={<AddIcon />} onClick={addCounter} fullWidth sx={{ mb: 1, borderColor: 'rgba(255,255,255,0.2)', color: 'text.secondary', flexShrink: 0 }}>Add Row</Button>

      <Paper elevation={0} sx={{ p: '4px 6px', mb: 1, display: 'flex', alignItems: 'center', gap: 0.75, bgcolor: 'rgba(255,255,255,0.05)', flexShrink: 0, minWidth: 0 }}>
        <InputBase
          value={diceFormula}
          onChange={(e) => setDiceFormula(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') rollDice(); }}
          placeholder="d20"
          inputProps={{ 'aria-label': 'Dice: 20, 4d6+2, d100-5', style: { textAlign: 'center', padding: '4px 0' } }}
          sx={{ width: 76, flexShrink: 0, fontSize: '0.85rem', fontWeight: 'bold', bgcolor: 'rgba(0,0,0,0.2)', borderRadius: 1, px: '6px' }}
        />
        <IconButton size="small" color="primary" onClick={rollDice} disabled={isRolling || !parseDiceFormula(diceFormula)} aria-label="Roll the dice" sx={{ flexShrink: 0 }}>
          <DiceIcon fontSize="small" />
        </IconButton>
        {lastRoll === null ? (
          <Typography variant="caption" noWrap sx={{ color: 'text.secondary', minWidth: 0 }}>
            {parseDiceFormula(diceFormula) ? 'Roll Dice' : 'try 20, 4d6+2, d100-5'}
          </Typography>
        ) : (
          <Tooltip title={lastBreakdown}>
            <Box sx={{
              textAlign: 'center', fontWeight: 'bold', fontSize: '1.1rem', flexShrink: 0, px: 0.25,
              color: isRolling ? 'text.secondary' : theme.palette.primary.main, transition: 'color 0.15s',
            }}>
              {lastRoll}
            </Box>
          </Tooltip>
        )}
        {(lastBreakdown || rollHistory.length > 1) && (
          <Typography variant="caption" noWrap title={lastBreakdown || undefined} sx={{ color: 'rgba(255,255,255,0.4)', flex: 1, minWidth: 0 }}>
            {!isRolling && lastBreakdown ? lastBreakdown : rollHistory.slice(1).join(' ')}
          </Typography>
        )}
      </Paper>

      {/* the notes fill what is left and scroll inside themselves: they never push out of the window */}
      <Box
        component="textarea"
        value={notes}
        onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setNotes(e.target.value)}
        aria-label="Notes"
        placeholder={'Notes, inventory, perks...\nRoll dice above – try 20, 4d6+2, d100-5\n(Auto-saved to browser storage)'}
        spellCheck={false}
        sx={{
          flex: '1 1 160px', minHeight: 110, width: '100%', boxSizing: 'border-box', m: 0, p: 1.25, resize: 'none',
          overflowY: 'auto', overflowX: 'hidden', overflowWrap: 'anywhere', whiteSpace: 'pre-wrap',
          bgcolor: 'rgba(0,0,0,0.2)', color: 'text.secondary', border: '1px solid transparent', borderRadius: 1, outline: 'none',
          font: 'inherit', fontSize: isMobile ? 16 : 14, lineHeight: 1.45,
          '&:focus': { borderColor: 'rgba(255,255,255,0.25)', color: 'text.primary' },
          '&::placeholder': { color: 'rgba(255,255,255,0.35)', opacity: 1 },
          ...thinScrollbar,
        }}
      />

      {!isMobile && (
        <Box onPointerDown={startDrag('size')} aria-hidden sx={{ position: 'absolute', bottom: 0, right: 0, width: 20, height: 20, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'nwse-resize', touchAction: 'none', opacity: 0.5, '&:hover': { opacity: 1, color: theme.palette.primary.main } }}>
          <ResizeIcon sx={{ fontSize: 16 }} />
        </Box>
      )}
    </>
  );

  return (
    <>
      <Button
        variant="outlined"
        onClick={() => setIsOpen(!isOpen)}
        startIcon={<CalculateIcon />}
        sx={{
          position: 'fixed', bottom: 50, right: 20, zIndex: CALC_BUTTON_Z,
          borderColor: '#d32f2f', borderWidth: 2, color: '#e7e7e7ee',
          bgcolor: 'rgba(0,0,0,0.75)',
          textTransform: 'none', fontWeight: 'bold', px: 2, py: 0.5, boxShadow: 4,
          '&:hover': { bgcolor: 'rgba(40,0,0,0.9)', borderColor: '#ff5252', borderWidth: 2 },
          transition: 'all 0.2s',
          display: (isOpen && isMobile) || isZoomed ? 'none' : 'flex',
        }}
      >
        CYOA Calc
      </Button>

      {isOpen && (
        <Paper
          data-cyoa-calc
          elevation={12}
          sx={isMobile ? {
            position: 'fixed', top: 0, right: 0, bottom: `${bottomInset}px`,
            width: '85%', maxWidth: '400px', boxSizing: 'border-box', overflow: 'hidden',
            bgcolor: 'rgba(18, 18, 18, 0.97)',
            zIndex: CALC_WINDOW_Z, display: 'flex', flexDirection: 'column', p: 1.5, pb: 'calc(env(safe-area-inset-bottom) + 12px)',
            borderLeft: '1px solid #333',
            animation: 'slideIn 0.3s ease-out',
            '@keyframes slideIn': { from: { transform: 'translateX(100%)' }, to: { transform: 'translateX(0)' } },
          } : {
            position: 'fixed',
            left: `${win.left}px`,
            top: `${win.top}px`,
            width: `${win.width}px`,
            height: `${win.height}px`,
            boxSizing: 'border-box', overflow: 'hidden',
            display: 'flex', flexDirection: 'column',
            bgcolor: 'rgba(30, 30, 30, 0.97)',
            border: '1px solid rgba(255,255,255,0.08)', borderRadius: 2,
            zIndex: CALC_WINDOW_Z, p: 1.5,
            boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
          }}
        >
          {renderContent()}
        </Paper>
      )}

      <Dialog open={deleteId !== null} onClose={() => setDeleteId(null)} PaperProps={{ style: { backgroundColor: '#222', color: 'white' } }}>
        <DialogTitle>Delete Counter?</DialogTitle>
        <DialogContent><DialogContentText sx={{ color: '#aaa' }}>Are you sure you want to remove this row?</DialogContentText></DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteId(null)} sx={{ color: '#aaa' }}>Cancel</Button>
          <Button onClick={executeDelete} color="error" variant="contained">Delete</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
