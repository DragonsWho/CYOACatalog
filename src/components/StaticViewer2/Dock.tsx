// Floating dock: the only always-on control over the pages. Side, size, auto-hide and "hidden"
// are prefs; while pinch-zoomed it steps aside (position:fixed drifts over zoomed content).
// Hidden dock leaves a thin edge tab that brings it back for a few seconds.

import { ReactNode, useEffect, useRef, useState } from 'react';
import { Box, Tooltip } from '@mui/material';
import GridViewIcon from '@mui/icons-material/GridViewRounded';
import SearchIcon from '@mui/icons-material/SearchRounded';
import CasinoIcon from '@mui/icons-material/CasinoOutlined';
import FullscreenIcon from '@mui/icons-material/FullscreenRounded';
import FullscreenExitIcon from '@mui/icons-material/FullscreenExitRounded';
import MoreIcon from '@mui/icons-material/MoreHorizRounded';
import { useViewerPrefs } from './prefs';
import { useVisualViewportScale } from '../../utils/useVisualViewportScale';

export const DOCK_Z = 1140;
const SIZE = { compact: 38, normal: 46, large: 54 } as const;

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
  // Lifted above the tracker sheet when it is open.
  bottomInset: number;
  onPages: () => void;
  onSearch: () => void;
  onTracker: () => void;
  onFocus: () => void;
  onMore: () => void;
}

function DockBtn({ label, onClick, active, children, size, wide }: { label: string; onClick: () => void; active?: boolean; children: ReactNode; size: number; wide?: boolean }) {
  return (
    <Tooltip title={label} placement="top" disableInteractive>
      <Box
        component="button" type="button" onClick={onClick} aria-label={label} aria-pressed={active}
        sx={{
          height: size, minWidth: size, px: wide ? 1.25 : 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 0.75,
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
  useEffect(() => { setScrollHidden(false); }, [p.trackerOpen, p.focus]);

  useEffect(() => {
    if (!peekUntil) return undefined;
    const t = window.setTimeout(() => setPeekUntil(0), Math.max(0, peekUntil - Date.now()));
    return () => window.clearTimeout(t);
  }, [peekUntil]);

  const peeking = peekUntil > Date.now();
  const hidden = zoomed || (prefs.dockHidden && !peeking) || (scrollHidden && !p.trackerOpen && !peeking);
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
          position: 'fixed', zIndex: DOCK_Z, bottom: `calc(${12 + p.bottomInset}px + env(safe-area-inset-bottom))`, ...pos,
          display: 'flex', alignItems: 'center', gap: '2px', p: '4px', borderRadius: `${size / 2 + 4}px`,
          bgcolor: 'rgba(18,20,24,.9)', boxShadow: '0 4px 18px rgba(0,0,0,.45)', border: '1px solid rgba(255,255,255,.08)',
          transition: 'transform .22s ease, bottom .18s ease-out, opacity .22s', opacity: hidden ? 0 : 1,
          pointerEvents: hidden ? 'none' : 'auto',
          '@media (prefers-reduced-motion: reduce)': { transition: 'opacity .1s' },
        }}
      >
        <DockBtn label="Pages" onClick={p.onPages} size={size} wide>
          <GridViewIcon />{p.current + 1}/{p.total}
        </DockBtn>
        <DockBtn label="Search text" onClick={p.onSearch} size={size}><SearchIcon /></DockBtn>
        <DockBtn label="Tracker: points, dice, notes" onClick={p.onTracker} active={p.trackerOpen} size={size}><CasinoIcon /></DockBtn>
        <DockBtn label={p.focus ? 'Exit reading mode' : 'Reading mode'} onClick={p.onFocus} active={p.focus} size={size}>
          {p.focus ? <FullscreenExitIcon /> : <FullscreenIcon />}
        </DockBtn>
        <DockBtn label="More" onClick={p.onMore} size={size}><MoreIcon /></DockBtn>
      </Box>
      {prefs.dockHidden && !peeking && !zoomed && (
        <Box
          component="button" type="button" aria-label="Show viewer controls" data-no-gesture
          onClick={() => setPeekUntil(Date.now() + 6000)}
          sx={{
            position: 'fixed', zIndex: DOCK_Z, bottom: `calc(${24 + p.bottomInset}px + env(safe-area-inset-bottom))`,
            ...(side === 'left' ? { left: 0, borderRadius: '0 8px 8px 0' } : side === 'right' ? { right: 0, borderRadius: '8px 0 0 8px' } : { left: '50%', transform: 'translateX(-50%)', borderRadius: '8px 8px 0 0', bottom: 0 }),
            width: side === 'center' ? 56 : 12, height: side === 'center' ? 12 : 56, p: 0, border: 0, cursor: 'pointer',
            bgcolor: 'rgba(120,130,150,.35)', '&:hover': { bgcolor: 'rgba(120,130,150,.6)' },
          }}
        />
      )}
    </>
  );
}
