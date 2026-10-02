// Floating dock: the only always-on control over the pages. Side, size, auto-hide and "hidden"
// are prefs; while pinch-zoomed it steps aside (position:fixed drifts over zoomed content).
// Hidden dock leaves a thin edge tab that brings it back for a few seconds.

import { ReactNode, useEffect, useRef, useState } from 'react';
import { Box, Tooltip } from '@mui/material';
import GridViewIcon from '@mui/icons-material/GridViewRounded';
import TaskAltIcon from '@mui/icons-material/TaskAltRounded';
import CasinoIcon from '@mui/icons-material/CasinoOutlined';
import FullscreenIcon from '@mui/icons-material/FullscreenRounded';
import FullscreenExitIcon from '@mui/icons-material/FullscreenExitRounded';
import MoreIcon from '@mui/icons-material/MoreHorizRounded';
import { useViewerPrefs } from './prefs';
import { useVisualViewportScale } from '../../utils/useVisualViewportScale';

export const DOCK_Z = 1140;
const SIZE = { compact: 44, normal: 50, large: 58 } as const; // 44 = smallest comfortable touch target

// Programmatic scrolls (jumps, reading-mode switch, restoring the spot) call this first, so the
// auto-hide doesn't read them as the reader scrolling down.
let quietUntil = 0;
export function quietDock(ms = 600) { quietUntil = performance.now() + ms; }

interface Props {
  current: number;
  total: number;
  scroller: HTMLElement | Window;
  trackerOpen: boolean;
  focus: boolean;
  // A sheet / side tracker covers the dock's spot: the dock steps aside, the tracker has close.
  hiddenByTracker: boolean;
  // Main tracker row, shown on the tracker button so the score is visible with the panel shut.
  trackerValue: string | null;
  picking: boolean;
  picksCount: number;
  onPicking: () => void;
  onPages: () => void;
  onTracker: () => void;
  onFocus: () => void;
  onMore: () => void;
}

function DockBtn({ label, onClick, active, children, size, wide, toggle = true }: { label: string; onClick: () => void; active?: boolean; children: ReactNode; size: number; wide?: boolean; toggle?: boolean }) {
  return (
    <Tooltip title={label} placement="top" disableInteractive>
      <Box
        component="button" type="button" onClick={onClick} aria-label={label} aria-pressed={toggle ? active : undefined}
        sx={{
          position: 'relative', height: size, minWidth: size, px: wide ? 1.25 : 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 0.75,
          border: 0, borderRadius: `${size / 2}px`, bgcolor: active ? 'rgba(79,140,255,.28)' : 'transparent', color: active ? '#cfe0ff' : '#f1f1f3',
          cursor: 'pointer', font: 'inherit', fontSize: size > 44 ? 16 : 14, fontWeight: 600, fontVariantNumeric: 'tabular-nums',
          touchAction: 'manipulation', WebkitTapHighlightColor: 'transparent',
          '&:hover': { bgcolor: active ? 'rgba(79,140,255,.34)' : 'rgba(255,255,255,.09)' },
          '&:active': { transform: 'scale(.94)' }, transition: 'transform .08s, background .15s',
          '& svg': { fontSize: size * 0.5 },
        }}
      >
        {children}
      </Box>
    </Tooltip>
  );
}

export default function Dock(p: Props) {
  const prefs = useViewerPrefs();
  const zoomed = useVisualViewportScale() > 1.05;
  const size = SIZE[prefs.dockSize];
  const [scrollHidden, setScrollHidden] = useState(false);
  const [peekUntil, setPeekUntil] = useState(0);
  const lastY = useRef(0);

  // Auto-hide: down-scroll of 48px hides, any up-scroll shows; near the top always shown.
  useEffect(() => {
    if (!prefs.dockAutoHide) { setScrollHidden(false); return undefined; }
    const sc = p.scroller;
    const y = () => (sc instanceof Window ? sc.scrollY : sc.scrollTop);
    lastY.current = y();
    let acc = 0;
    let raf = 0;
    const on = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const cur = y();
        const d = cur - lastY.current;
        lastY.current = cur;
        if (cur < 80) { acc = 0; setScrollHidden(false); return; }
        if (performance.now() < quietUntil) { acc = 0; return; }
        acc = Math.sign(d) === Math.sign(acc) ? acc + d : d;
        if (acc > 48) setScrollHidden(true);
        else if (acc < -24) setScrollHidden(false);
      });
    };
    quietDock();
    sc.addEventListener('scroll', on, { passive: true });
    return () => { sc.removeEventListener('scroll', on); cancelAnimationFrame(raf); };
  }, [p.scroller, prefs.dockAutoHide]);

  // Closing the tracker (or any overlay change) brings the dock back: the reader just interacted.
  useEffect(() => { setScrollHidden(false); }, [p.trackerOpen, p.focus, p.picking]);

  useEffect(() => {
    if (!peekUntil) return undefined;
    const t = window.setTimeout(() => setPeekUntil(0), Math.max(0, peekUntil - Date.now()));
    return () => window.clearTimeout(t);
  }, [peekUntil]);

  const peeking = peekUntil > Date.now();
  const hidden = zoomed || p.hiddenByTracker || (prefs.dockHidden && !peeking && !p.picking)
    || (scrollHidden && !p.trackerOpen && !p.picking && !peeking);
  // scrolled away: a small page chip keeps "where am I" on screen (tap = bring the dock back)
  const chip = scrollHidden && hidden && !zoomed && !p.hiddenByTracker && !prefs.dockHidden;
  const side = prefs.dockSide;
  const pos =
    side === 'center' ? { left: '50%', transform: `translateX(-50%) translateY(${hidden ? '160%' : '0'})` }
      : side === 'left' ? { left: 'calc(12px + env(safe-area-inset-left))', transform: `translateY(${hidden ? '160%' : '0'})` }
        : { right: 'calc(12px + env(safe-area-inset-right))', transform: `translateY(${hidden ? '160%' : '0'})` };

  return (
    <>
      <Box
        role="toolbar"
        aria-label="Viewer"
        data-no-gesture
        sx={{
          position: 'fixed', zIndex: DOCK_Z, bottom: 'calc(12px + env(safe-area-inset-bottom))', ...pos,
          display: 'flex', alignItems: 'center', gap: '2px', p: '4px', borderRadius: `${size / 2 + 4}px`,
          bgcolor: 'rgba(18,20,24,.9)', boxShadow: '0 4px 18px rgba(0,0,0,.45)', border: '1px solid rgba(255,255,255,.08)',
          transition: `transform .22s ease, bottom .18s ease-out, opacity .22s, visibility 0s ${hidden ? '.22s' : '0s'}`, opacity: hidden ? 0 : 1,
          // visibility (not just opacity) takes hidden buttons out of the tab order and AT tree
          pointerEvents: hidden ? 'none' : 'auto', visibility: hidden ? 'hidden' : 'visible',
          '@media (prefers-reduced-motion: reduce)': { transition: 'opacity .1s' },
        }}
      >
        <DockBtn label={`Page ${p.current + 1} of ${p.total}`} onClick={p.onPages} size={size} wide toggle={false}>
          <GridViewIcon />{p.current + 1}/{p.total}
        </DockBtn>
        <DockBtn label={p.picking ? 'Done marking choices' : 'Mark choices'} onClick={p.onPicking} active={p.picking} size={size}>
          <TaskAltIcon />
          {p.picksCount > 0 && (
            <Box component="span" sx={{ position: 'absolute', top: 2, right: 2, minWidth: 16, height: 16, px: '3px', borderRadius: 8, bgcolor: '#3ddc84', color: '#06210f', fontSize: 11, lineHeight: '16px', fontWeight: 800 }}>
              {p.picksCount}
            </Box>
          )}
        </DockBtn>
        <DockBtn label={`Tracker: points, dice, notes${p.trackerValue !== null ? ` (${p.trackerValue})` : ''}`} onClick={p.onTracker} active={p.trackerOpen} size={size} wide={p.trackerValue !== null}>
          <CasinoIcon />{p.trackerValue !== null && <Box component="span" sx={{ maxWidth: 64, overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.trackerValue}</Box>}
        </DockBtn>
        <DockBtn label={p.focus ? 'Exit reading mode' : 'Reading mode'} onClick={p.onFocus} size={size} toggle={false}>
          {p.focus ? <FullscreenExitIcon /> : <FullscreenIcon />}
        </DockBtn>
        <DockBtn label="More" onClick={p.onMore} size={size}><MoreIcon /></DockBtn>
      </Box>
      {chip && (
        <Box
          component="button" type="button" aria-label={`Page ${p.current + 1} of ${p.total}, show controls`} data-no-gesture
          onClick={() => setScrollHidden(false)}
          sx={{
            position: 'fixed', zIndex: DOCK_Z, bottom: 'calc(10px + env(safe-area-inset-bottom))',
            ...(side === 'left' ? { left: 'calc(10px + env(safe-area-inset-left))' } : side === 'right' ? { right: 'calc(10px + env(safe-area-inset-right))' } : { left: '50%', transform: 'translateX(-50%)' }),
            px: 1, py: '3px', border: 0, borderRadius: 10, bgcolor: 'rgba(18,20,24,.72)', color: '#e6e6ea', font: 'inherit', fontSize: 12,
            fontVariantNumeric: 'tabular-nums', cursor: 'pointer', WebkitTapHighlightColor: 'transparent',
          }}
        >
          {p.current + 1}/{p.total}
        </Box>
      )}
      {prefs.dockHidden && !peeking && !zoomed && !p.hiddenByTracker && !p.picking && (
        // a pill inset from the edge: a flush edge tab sits in Android's back-gesture zone
        <Box
          component="button" type="button" aria-label="Show viewer controls" data-no-gesture
          onClick={() => setPeekUntil(Date.now() + 6000)}
          sx={{
            position: 'fixed', zIndex: DOCK_Z, bottom: 'calc(12px + env(safe-area-inset-bottom))',
            ...(side === 'left' ? { left: 'calc(12px + env(safe-area-inset-left))' } : side === 'right' ? { right: 'calc(12px + env(safe-area-inset-right))' } : { left: '50%', transform: 'translateX(-50%)' }),
            width: 48, height: 28, p: 0, border: '1px solid rgba(255,255,255,.12)', borderRadius: 14, cursor: 'pointer', color: '#e6e6ea',
            bgcolor: 'rgba(18,20,24,.6)', '&:hover': { bgcolor: 'rgba(18,20,24,.85)' }, display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <MoreIcon fontSize="small" />
        </Box>
      )}
    </>
  );
}
