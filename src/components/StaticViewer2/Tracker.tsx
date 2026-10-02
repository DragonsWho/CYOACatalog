// Tracker panel (successor of the "CYOA Calc" drawer): points with an inline calculator, dice,
// notes. Three layouts from prefs: bottom sheet (phones; non-modal — the page stays scrollable
// above, so costs can be read while spending), side panel, draggable float window (desktop).

import { PointerEvent as RPointerEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Box, IconButton, InputBase, Tab, Tabs, Tooltip, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';
import CloseIcon from '@mui/icons-material/Close';
import UndoIcon from '@mui/icons-material/Undo';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import CasinoIcon from '@mui/icons-material/Casino';
import SettingsIcon from '@mui/icons-material/TuneRounded';
import ErrorIcon from '@mui/icons-material/ErrorOutline';
import { applyEntry, Counter, fmt, Roll, roll, useTrackerState } from './tracker';
import { buzz, setPref, TrackerLayout, useViewerPrefs } from './prefs';

export const TRACKER_Z = 1150; // above AppBar (1100), below chat drawer (1199) — same as old calc

const QUICK_DICE = ['d4', 'd6', 'd8', 'd10', 'd12', 'd20', 'd100'];
type TabId = 'points' | 'dice' | 'notes';

function lsTab(): TabId {
  try { const t = localStorage.getItem('sv2.trackerTab'); return t === 'dice' || t === 'notes' ? t : 'points'; } catch { return 'points'; }
}

interface Props {
  saveKey: string;
  layout: TrackerLayout;
  onClose: () => void;
  onSettings: () => void;
  // Sheet height in px is reported so the viewer can pad the column (last page scrolls above it).
  onSheetHeight?: (px: number) => void;
}

export default function Tracker({ saveKey, layout, onClose, onSettings, onSheetHeight }: Props) {
  const prefs = useViewerPrefs();
  const st = useTrackerState(saveKey);
  const [tab, setTabRaw] = useState<TabId>(lsTab);
  const setTab = (t: TabId) => { setTabRaw(t); try { localStorage.setItem('sv2.trackerTab', t); } catch { /* */ } };
  const lastRoll = st.rolls[0];

  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [onClose]);

  // ---- sheet height (drag the handle; drag to the bottom closes) ----
  const [dragH, setDragH] = useState<number | null>(null);
  const sheetFrac = dragH ?? prefs.sheetH;
  const vh = typeof window !== 'undefined' ? (window.visualViewport?.height ?? window.innerHeight) : 800;
  useEffect(() => {
    onSheetHeight?.(layout === 'sheet' ? Math.round(sheetFrac * vh) : 0);
  }, [layout, sheetFrac, vh, onSheetHeight]);
  useEffect(() => () => onSheetHeight?.(0), [onSheetHeight]);
  const handleDown = (e: RPointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const y0 = e.clientY;
    const f0 = prefs.sheetH;
    const move = (ev: PointerEvent) => setDragH(Math.min(0.92, Math.max(0.08, f0 + (y0 - ev.clientY) / vh)));
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const f = f0 + (y0 - ev.clientY) / vh;
      setDragH(null);
      if (f < 0.18) onClose();
      else setPref('sheetH', Math.min(0.9, Math.max(0.25, f)));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // ---- float window (desktop): drag by header, resize by corner ----
  const fl = prefs.float ?? { x: Math.max(16, window.innerWidth - 380), y: Math.max(80, window.innerHeight - 600), w: 340, h: 520 };
  const [flLive, setFlLive] = useState<typeof fl | null>(null);
  const g = flLive ?? fl;
  const floatDrag = (e: RPointerEvent, kind: 'move' | 'size') => {
    if (layout !== 'float' || (e.target as Element).closest('button')) return;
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
      setFlLive(null);
      setPref('float', cur);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const sideLeft = prefs.dockSide === 'left';
  const frame =
    layout === 'sheet'
      ? {
        left: 0, right: 0, bottom: 0, height: `${sheetFrac * 100}%`, maxHeight: '100dvh',
        borderTopLeftRadius: 16, borderTopRightRadius: 16, pb: 'env(safe-area-inset-bottom)',
        transition: dragH === null ? 'height .18s ease-out' : 'none',
      }
      : layout === 'side'
        ? { top: 0, bottom: 0, [sideLeft ? 'left' : 'right']: 0, width: 'min(360px, 88vw)', pt: 'env(safe-area-inset-top)', pb: 'env(safe-area-inset-bottom)' }
        : { left: g.x, top: g.y, width: g.w, height: g.h, borderRadius: 2 };

  return (
    <Box
      role="dialog"
      aria-label="Tracker"
      data-no-gesture
      sx={{
        position: 'fixed', zIndex: TRACKER_Z, display: 'flex', flexDirection: 'column',
        bgcolor: 'rgba(22,24,29,.97)', color: '#e8e8ea', boxShadow: '0 -6px 28px rgba(0,0,0,.55)',
        border: '1px solid rgba(255,255,255,.08)', overflow: 'hidden', ...frame,
        '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
      }}
    >
      {layout === 'sheet' && (
        <Box
          onPointerDown={handleDown}
          sx={{ touchAction: 'none', cursor: 'ns-resize', py: '7px', display: 'flex', justifyContent: 'center', flexShrink: 0 }}
          aria-label="Drag to resize"
        >
          <Box sx={{ width: 44, height: 5, borderRadius: 3, bgcolor: 'rgba(255,255,255,.28)' }} />
        </Box>
      )}
      <Box
        onPointerDown={(e) => floatDrag(e, 'move')}
        sx={{ display: 'flex', alignItems: 'center', px: 1, pt: layout === 'sheet' ? 0 : 0.75, cursor: layout === 'float' ? 'grab' : 'default', flexShrink: 0, userSelect: 'none' }}
      >
        <Tabs
          value={tab}
          onChange={(_, v) => setTab(v)}
          sx={{ minHeight: 40, flex: 1, '& .MuiTab-root': { minHeight: 40, minWidth: 0, px: 1.25, textTransform: 'none', fontSize: 15 } }}
        >
          <Tab value="points" label="Points" />
          <Tab value="dice" label="Dice" />
          <Tab value="notes" label="Notes" />
        </Tabs>
        {lastRoll && tab !== 'dice' && (
          <Tooltip title={`${lastRoll.f}: ${lastRoll.parts.join(' + ')}${lastRoll.mod ? ` ${lastRoll.mod > 0 ? '+' : '−'} ${Math.abs(lastRoll.mod)}` : ''}`}>
            <Box onClick={() => setTab('dice')} sx={{ px: 1, py: 0.25, mr: 0.5, borderRadius: 1, bgcolor: 'rgba(255,255,255,.07)', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
              🎲 {lastRoll.total}
            </Box>
          </Tooltip>
        )}
        {st.saveError && <Tooltip title="Could not save (browser storage full or blocked)"><ErrorIcon color="error" fontSize="small" /></Tooltip>}
        <Tooltip title="Viewer settings"><IconButton size="small" onClick={onSettings} sx={{ color: 'inherit' }}><SettingsIcon fontSize="small" /></IconButton></Tooltip>
        <Tooltip title="Close (Esc)"><IconButton size="small" onClick={onClose} sx={{ color: 'inherit' }} aria-label="Close tracker"><CloseIcon fontSize="small" /></IconButton></Tooltip>
      </Box>
      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', px: 1.25, pb: 1.25, pt: 0.5 }}>
        {tab === 'points' && <PointsTab st={st} />}
        {tab === 'dice' && <DiceTab st={st} />}
        {tab === 'notes' && (
          <InputBase
            multiline fullWidth minRows={6} value={st.notes} onChange={(e) => st.setNotes(e.target.value)}
            placeholder={'Build, choices, perks, drawbacks…\nSaved in this browser.'}
            sx={{ height: '100%', alignItems: 'flex-start', p: 1, borderRadius: 1, bgcolor: 'rgba(0,0,0,.25)', color: 'inherit', fontSize: 15, '& textarea': { height: '100% !important', overflow: 'auto !important' } }}
          />
        )}
      </Box>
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

type St = ReturnType<typeof useTrackerState>;

function PointsTab({ st }: { st: St }) {
  const add = () => st.setCounters((c) => [...c, { id: Date.now(), name: c.length ? `Stat ${c.length + 1}` : 'Points', value: 0 }]);
  return (
    <Box>
      {st.counters.map((c) => <CounterRow key={c.id} c={c} st={st} />)}
      <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
        <Box component="button" type="button" onClick={add} sx={btnSx({ flex: 1, fontSize: 14 })}><AddIcon fontSize="small" /> Add row</Box>
        <Box component="button" type="button" disabled={!st.undoDepth} onClick={() => { st.undoLast(); buzz(8); }} sx={btnSx({ px: 1.5, fontSize: 14, opacity: st.undoDepth ? 1 : 0.35 })}>
          <UndoIcon fontSize="small" /> Undo
        </Box>
      </Box>
      <Typography variant="caption" component="p" sx={{ mt: 1, color: 'rgba(255,255,255,.45)', lineHeight: 1.4 }}>
        Tap a number to type: <b>-35</b> spends, <b>+10</b> adds, <b>*2</b> doubles, <b>120-35+5</b> sets. Hold − / + to repeat.
      </Typography>
    </Box>
  );
}

function btnSx(extra: object = {}) {
  return {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 0.5, minHeight: 40,
    border: '1px solid rgba(255,255,255,.14)', borderRadius: 1.5, bgcolor: 'rgba(255,255,255,.04)', color: 'inherit',
    cursor: 'pointer', font: 'inherit', touchAction: 'manipulation', userSelect: 'none',
    '&:active': { bgcolor: 'rgba(255,255,255,.12)' }, '&:disabled': { cursor: 'default' }, ...extra,
  };
}

// Hold-to-repeat with acceleration; a single tap = one step.
function useRepeat(step: () => void) {
  const t = useRef<number | undefined>(undefined);
  const stepRef = useRef(step);
  stepRef.current = step;
  const stop = useCallback(() => { window.clearTimeout(t.current); t.current = undefined; }, []);
  useEffect(() => stop, [stop]);
  const start = (e: RPointerEvent) => {
    e.preventDefault();
    stop();
    stepRef.current();
    let delay = 380;
    const tick = () => { stepRef.current(); delay = Math.max(45, delay * 0.8); t.current = window.setTimeout(tick, delay); };
    t.current = window.setTimeout(tick, delay);
  };
  return { onPointerDown: start, onPointerUp: stop, onPointerLeave: stop, onPointerCancel: stop, onContextMenu: (e: React.MouseEvent) => e.preventDefault() };
}

function CounterRow({ c, st }: { c: Counter; st: St }) {
  const [entry, setEntry] = useState<string | null>(null);
  const [flash, setFlash] = useState<number | null>(null);
  const bump = (d: number) => {
    st.setCounters((cs) => cs.map((x) => (x.id === c.id ? { ...x, value: Math.round((x.value + d) * 100) / 100 } : x)), true);
    buzz(6);
  };
  const minus = useRepeat(() => bump(-1));
  const plus = useRepeat(() => bump(1));
  const parsed = entry !== null ? applyEntry(c.value, entry) : null;
  const commit = () => {
    if (entry !== null && parsed !== null && parsed !== c.value) {
      const d = parsed - c.value;
      st.setCounters((cs) => cs.map((x) => (x.id === c.id ? { ...x, value: parsed } : x)));
      setFlash(d);
      window.setTimeout(() => setFlash(null), 1400);
      buzz(10);
    }
    setEntry(null);
  };
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, py: 0.6, borderBottom: '1px solid rgba(255,255,255,.06)' }}>
      <InputBase
        value={c.name}
        onChange={(e) => st.setCounters((cs) => cs.map((x) => (x.id === c.id ? { ...x, name: e.target.value } : x)), true)}
        placeholder="Name"
        sx={{ flex: 1, minWidth: 60, color: 'inherit', fontSize: 15 }}
        inputProps={{ 'aria-label': 'Counter name', maxLength: 40 }}
      />
      <Box component="button" type="button" aria-label={`Minus 1 ${c.name}`} {...minus} sx={btnSx({ width: 44, px: 0 })}><RemoveIcon /></Box>
      <Box sx={{ position: 'relative', width: 84 }}>
        {entry === null ? (
          <Box
            component="button" type="button" onClick={() => setEntry('')}
            aria-label={`${c.name}: ${fmt(c.value)}. Tap to type`}
            sx={btnSx({ width: '100%', fontSize: 20, fontWeight: 700, fontVariantNumeric: 'tabular-nums', borderColor: 'rgba(255,255,255,.22)' })}
          >
            {fmt(c.value)}
          </Box>
        ) : (
          <InputBase
            autoFocus value={entry} onChange={(e) => setEntry(e.target.value)} onBlur={commit}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } if (e.key === 'Escape') { e.stopPropagation(); setEntry(null); } }}
            placeholder={fmt(c.value)}
            inputProps={{ inputMode: 'text', enterKeyHint: 'done', 'aria-label': 'New value or change', style: { textAlign: 'center', padding: 0 } }}
            sx={{ width: '100%', height: 40, px: 0.5, borderRadius: 1.5, border: '1px solid #4f8cff', bgcolor: 'rgba(79,140,255,.1)', color: 'inherit', fontSize: 18, fontWeight: 700 }}
          />
        )}
        {entry !== null && entry.trim() && (
          <Box sx={{ position: 'absolute', top: '100%', left: 0, right: 0, mt: '2px', textAlign: 'center', fontSize: 12, color: parsed === null ? '#ff8a80' : 'rgba(255,255,255,.6)', zIndex: 1, whiteSpace: 'nowrap' }}>
            {parsed === null ? '?' : `= ${fmt(parsed)}`}
          </Box>
        )}
        {flash !== null && entry === null && (
          <Box sx={{ position: 'absolute', top: -14, right: 0, fontSize: 12, fontWeight: 700, color: flash < 0 ? '#ff8a80' : '#9be89b', pointerEvents: 'none' }}>
            {flash > 0 ? '+' : ''}{fmt(flash)}
          </Box>
        )}
      </Box>
      <Box component="button" type="button" aria-label={`Plus 1 ${c.name}`} {...plus} sx={btnSx({ width: 44, px: 0 })}><AddIcon /></Box>
      <IconButton
        size="small" aria-label={`Delete ${c.name}`}
        onClick={() => st.setCounters((cs) => cs.filter((x) => x.id !== c.id))}
        sx={{ color: 'rgba(255,255,255,.35)', '&:hover': { color: '#ff8a80' } }}
      >
        <DeleteOutlineIcon fontSize="small" />
      </IconButton>
    </Box>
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
    const max = r.parts.length * Number(r.f.split('d')[1]?.split(/[+-]/)[0] || 20) + r.mod;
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
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(56px, 1fr))', gap: 0.75, mb: 1 }}>
        {QUICK_DICE.map((d) => (
          <Box key={d} component="button" type="button" onClick={() => go(d)} sx={btnSx({ fontWeight: 700, fontSize: 15 })}>{d}</Box>
        ))}
      </Box>
      <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
        <InputBase
          value={st.formula} onChange={(e) => { st.setFormula(e.target.value); setBad(false); }}
          onKeyDown={(e) => { if (e.key === 'Enter') go(st.formula); }}
          placeholder="2d6+3"
          inputProps={{ 'aria-label': 'Dice formula', enterKeyHint: 'go', autoCapitalize: 'off', autoCorrect: 'off', spellCheck: false }}
          sx={{ flex: 1, height: 40, px: 1.25, borderRadius: 1.5, border: `1px solid ${bad ? '#ff8a80' : 'rgba(255,255,255,.18)'}`, color: 'inherit', fontSize: 16, fontWeight: 600 }}
        />
        <Box component="button" type="button" onClick={() => go(st.formula)} sx={btnSx({ px: 2, bgcolor: 'rgba(79,140,255,.22)', borderColor: 'rgba(79,140,255,.6)', fontWeight: 700 })}>
          <CasinoIcon fontSize="small" /> Roll
        </Box>
      </Box>
      <Box aria-live="polite" sx={{ textAlign: 'center', my: 1.5, minHeight: 64 }}>
        <Box sx={{ fontSize: 46, fontWeight: 800, lineHeight: 1, fontVariantNumeric: 'tabular-nums', color: rolling !== null ? 'rgba(255,255,255,.4)' : '#fff' }}>
          {rolling ?? last?.total ?? '–'}
        </Box>
        {last && rolling === null && (last.parts.length > 1 || last.mod !== 0) && (
          <Typography variant="caption" sx={{ color: 'rgba(255,255,255,.55)' }}>
            {last.f}: {last.parts.join(' + ')}{last.mod ? ` ${last.mod > 0 ? '+' : '−'} ${Math.abs(last.mod)}` : ''}
          </Typography>
        )}
        {last && rolling === null && last.parts.length === 1 && !last.mod && (
          <Typography variant="caption" sx={{ color: 'rgba(255,255,255,.55)' }}>{last.f}</Typography>
        )}
      </Box>
      {st.rolls.length > 1 && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
          {st.rolls.slice(1, 16).map((r) => (
            <Tooltip key={r.at} title={`${r.f}: ${r.parts.join(' + ')}${r.mod ? ` ${r.mod > 0 ? '+' : '−'} ${Math.abs(r.mod)}` : ''} · tap to roll again`}>
              <Box component="button" type="button" onClick={() => go(r.f)} sx={btnSx({ minHeight: 28, px: 0.75, fontSize: 12, color: 'rgba(255,255,255,.7)' })}>
                {r.f} → <b>&nbsp;{r.total}</b>
              </Box>
            </Tooltip>
          ))}
          <Box component="button" type="button" onClick={() => st.setRolls([])} sx={btnSx({ minHeight: 28, px: 0.75, fontSize: 12, color: 'rgba(255,255,255,.45)' })}>clear</Box>
        </Box>
      )}
    </Box>
  );
}
