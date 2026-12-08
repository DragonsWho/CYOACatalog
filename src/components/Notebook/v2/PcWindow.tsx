// PC notebook (lab: pcWindow): one floating window instead of the column and the folded bar (author, round 7).
// Grab it by anything that is not a control and move it; pull any edge or corner to resize it. It sticks to a
// screen edge only when brought closer than MAG px (no forced docking spots any more); a stuck side loses its
// border and rounding. What it shows follows its size (WinTier): S – the points and the input line, M – + the
// head (build menu, ⚙) and the build, L – + the full points rows and the dice. Place and size: prefs.win.
// Round 8: the tier changes when the window is resized, not when points are added; S never gets smaller than
// its cells; the top follows the site header when that scrolls away (no gap above a window stuck to the top).
// winBar: pulled shorter than S, the window drops the input line – XS, just the points (for clickable games
// where the cards count by themselves); pulled taller, the line is back. Remembered as prefs.win.bar.

import { ReactNode, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as RPointerEvent } from 'react';
import { Box } from '@mui/material';
import { NbWin, setNbPrefs, useNbPrefs } from './prefs';
import { FG, PANEL_BD, PANEL_BG, Z } from './look';

export type WinTier = 'XS' | 'S' | 'M' | 'L';
export type WinCorner = 'tl' | 'tr' | 'bl' | 'br';
export interface WinCtx {
  tier: WinTier;
  fading: boolean;     // being resized below the build's room: let go and it shrinks to the points + line
  corner: WinCorner;   // where the visible resize grip is (the head keeps that corner free)
  menuUp: boolean;     // the head's menus open above the window (no room under it)
  cols: number;        // − / + cells per line in S / M
  toolsSide: boolean;  // S / M: the die and ⋯ stand beside a single line of cells (else stacked)
  split: boolean;      // winSplit: a wide window – points and dice on the left, the build and the line on the right
  paneW: number;       // split: the left side's width
}

const MAG = 18;        // closer than this to a screen edge = stuck to it
const SPLIT_W = 700;   // winSplit: from this width the window has two sides
export const WIN_MIN_W = 280;
const MIN_H = 48;
const RAD = 12;
// rough heights of the parts for the size → tier thresholds: stable numbers, so the tier never flips while typing
const HEAD_H = 42, LINE_H = 58, STRIP_H = 14, LOG_MIN = 110, LOG_L = 150, CHIP_W = 90, CHIP_H = 34, TOOL = 32, GAP = 4;
const TOTAL_W = 52, TOTAL_H = 28; // ptsFold: one folded total ("24s") and a line of them

// winTone: lighter, like the site's old CYOA Calc window (#3b3b3b there); the pieces inside read these
const TONE = {
  '--nb-panel': '#333333', '--nb-field': '#262626', '--nb-row': 'rgba(255,255,255,.065)', '--nb-bd': '#484848',
  '--nb-btn': 'rgba(255,255,255,.08)', '--nb-btn-bd': 'rgba(255,255,255,.2)', '--nb-menu': '#3b3b3b',
} as const;

interface Vp { vw: number; vh: number; top: number }
interface Rect { x: number; y: number; w: number; h: number }
type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// the screen minus the scrollbar; top = the bottom of the site header while it is on screen (it scrolls away
// on long pages – then 0)
function readVp(): Vp {
  const d = document.documentElement;
  const head = document.querySelector('.MuiAppBar-root') ?? document.querySelector('header');
  const b = head ? head.getBoundingClientRect().bottom : 0;
  return { vw: d.clientWidth, vh: d.clientHeight, top: b > 0 ? Math.round(b) : 0 };
}

export function winWidth(w: NbWin, vw: number): number {
  return w.l != null && w.r != null ? Math.max(WIN_MIN_W, vw - w.l - w.r) : clamp(w.w, WIN_MIN_W, Math.max(WIN_MIN_W, vw));
}

// − / + cells per line (S / M). Up to what fits beside the die and ⋯ – one line; more – balanced lines
// (4 → 2 + 2, 5 → 3 + 2) with the two buttons stacked at the end.
export function chipLayout(w: number, n: number): { cols: number; rows: number; side: boolean } {
  const inner = w - 16;
  const fit = (room: number) => Math.max(1, Math.floor((room + GAP) / (CHIP_W + GAP)));
  if (n <= fit(inner - (2 * TOOL + GAP) - 8)) return { cols: Math.max(1, n), rows: 1, side: true };
  const rows = Math.ceil(n / fit(inner - TOOL - 8));
  return { cols: Math.ceil(n / rows), rows, side: false };
}

function chipsH(w: number, n: number): number {
  const { rows, side } = chipLayout(w, n);
  return Math.max(rows * CHIP_H + (rows - 1) * 6, side ? CHIP_H : 2 * TOOL + GAP) + 12;
}

// winBar: shorter than this, the input line goes (XS)
const barCut = (w: number, n: number) => 2 + STRIP_H + chipsH(w, n) + LINE_H / 2;

function thresholds(w: number, n: number, folded: boolean) {
  // what stands between the head and the build: the cells, or (ptsFold) a line or two of totals
  const pts = folded ? Math.ceil(n / Math.max(1, Math.floor((w - 16) / TOTAL_W))) * TOTAL_H + 8 : chipsH(w, n);
  const full = 30 + Math.max(1, n) * 44 + 62; // points rows + dice row
  return {
    m: HEAD_H + pts + LOG_MIN + LINE_H,      // room for the head and a few build lines
    live: HEAD_H + pts + LINE_H,             // while resizing: show the build as soon as the head fits
    l: HEAD_H + full + LOG_L + LINE_H,       // room for the full points rows as well
  };
}

function moveTo(r: Rect, dx: number, dy: number, v: Vp): Rect {
  let x = r.x + dx, y = r.y + dy;
  if (Math.abs(x) <= MAG) x = 0;
  if (Math.abs(v.vw - (x + r.w)) <= MAG) x = v.vw - r.w;
  if (Math.abs(y - v.top) <= MAG) y = v.top;
  if (Math.abs(v.vh - (y + r.h)) <= MAG) y = v.vh - r.h;
  return { ...r, x: clamp(x, 0, Math.max(0, v.vw - r.w)), y: clamp(y, v.top, Math.max(v.top, v.vh - r.h)) };
}

// minH: the window can't get shorter than its points and line (S) – the pull stops there, like a wall
function resizeTo(r: Rect, e: Edge, dx: number, dy: number, v: Vp, minH: number): Rect {
  let L = r.x, R = r.x + r.w, T = r.y, B = r.y + r.h;
  const near = (p: number, edge: number) => (Math.abs(p - edge) <= MAG ? edge : p);
  if (e.includes('w')) L = clamp(near(L + dx, 0), 0, R - WIN_MIN_W);
  if (e.includes('e')) R = clamp(near(R + dx, v.vw), L + WIN_MIN_W, v.vw);
  if (e.includes('n')) T = clamp(near(T + dy, v.top), v.top, B - minH);
  if (e.includes('s')) B = clamp(near(B + dy, v.vh), T + minH, v.vh);
  return { x: L, y: T, w: R - L, h: B - T };
}

// a dropped window → which edges hold it: stuck ones at 0, a free one by its distance to the nearer edge
// (a free top: from the top of the screen, so the header scrolling away doesn't move it)
function anchorsOf(r: Rect, v: Vp): NbWin {
  const L = r.x <= 0.5, R = v.vw - (r.x + r.w) <= 0.5, T = r.y - v.top <= 0.5, B = v.vh - (r.y + r.h) <= 0.5;
  const o: NbWin = { l: L ? 0 : null, r: R ? 0 : null, t: T ? 0 : null, b: B ? 0 : null, w: Math.round(r.w), h: Math.round(r.h) };
  if (!L && !R) { if (r.x + r.w / 2 <= v.vw / 2) o.l = Math.round(r.x); else o.r = Math.round(v.vw - r.x - r.w); }
  if (!T && !B) { if (r.y + r.h / 2 <= (v.top + v.vh) / 2) o.t = Math.max(1, Math.round(r.y)); else o.b = Math.round(v.vh - r.y - r.h); }
  return o;
}

const CURSOR: Record<Edge | 'move', string> = {
  move: 'grabbing', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize',
};
// the grab zones sit half outside the border; corners win over edges
const ZONES: { e: Edge; sx: Record<string, number | string> }[] = [
  { e: 'n', sx: { top: -4, left: 12, right: 12, height: 8 } },
  { e: 's', sx: { bottom: -4, left: 12, right: 12, height: 8 } },
  { e: 'w', sx: { left: -4, top: 12, bottom: 12, width: 8 } },
  { e: 'e', sx: { right: -4, top: 12, bottom: 12, width: 8 } },
  { e: 'nw', sx: { top: -5, left: -5, width: 17, height: 17 } },
  { e: 'ne', sx: { top: -5, right: -5, width: 17, height: 17 } },
  { e: 'sw', sx: { bottom: -5, left: -5, width: 17, height: 17 } },
  { e: 'se', sx: { bottom: -5, right: -5, width: 17, height: 17 } },
];
const ZONE_OF: Record<WinCorner, Edge> = { tl: 'nw', tr: 'ne', bl: 'sw', br: 'se' };
const FLIP: Record<WinCorner, string> = { br: 'none', bl: 'scaleX(-1)', tr: 'scaleY(-1)', tl: 'rotate(180deg)' };

// controls and the areas that scroll or take text: a press there is theirs, not a grab of the window
const NO_GRAB = 'button, input, textarea, select, a, [role="button"], [role="menu"], [data-nb-nograb]';

export default function PcWindow({ n, tone, split, fold, bar, toast, children }: {
  n: number; tone: boolean;
  bar?: boolean;                         // lab winBar: below S – the points alone (XS)
  split?: boolean;                       // lab winSplit
  fold?: boolean;                        // lab ptsFold: folded points (prefs.foldPts) leave the build more room
  toast?: ReactNode;                     // shown by the window, over its edge – where the eyes are
  children: (ctx: WinCtx) => ReactNode;
}) {
  const { win, foldPts } = useNbPrefs();
  const [vp, setVp] = useState<Vp>(readVp);
  const vpRef = useRef(vp);
  vpRef.current = vp;
  useLayoutEffect(() => {
    let raf = 0;
    const on = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const v = readVp();
        setVp((o) => (o.vw === v.vw && o.vh === v.vh && o.top === v.top ? o : v));
      });
    };
    on();
    window.addEventListener('resize', on);
    window.addEventListener('scroll', on, { passive: true }); // the header may scroll away (or back)
    return () => { window.removeEventListener('resize', on); window.removeEventListener('scroll', on); if (raf) cancelAnimationFrame(raf); };
  }, []);
  const box = useRef<HTMLDivElement>(null);
  const [mh, setMh] = useState(0); // its own height: S follows its content
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setMh(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // wall: the pull went past the smallest size – the frame lights up to say "no further"
  const [live, setLive] = useState<{ r: Rect; edge: Edge | 'move'; wall?: boolean } | null>(null);
  // the tier follows the window's size and the points it had when last dropped: adding or removing points
  // never flips it under the hands (a new row stays where it was typed in)
  const [nAt, setNAt] = useState(n);
  const nRef = useRef(n);
  nRef.current = n;

  const availH = vp.vh - vp.top;
  const topOf = (t: number) => (t === 0 ? vp.top : Math.max(vp.top, t)); // 0 = under the header; else px from the screen top
  const vStr = win.t != null && win.b != null;
  const w = live ? live.r.w : winWidth(win, vp.vw);
  const want = live ? live.r.h : vStr ? Math.max(MIN_H, vp.vh - win.b! - topOf(win.t!)) : clamp(win.h, MIN_H, Math.max(MIN_H, availH));
  const nTh = live ? n : nAt;
  const folded = !!fold && foldPts;
  const th = thresholds(w, nTh, folded);
  // only pulling the height shows the build early (faded); moving or pulling sideways keeps the tier of the drop
  const resizing = !!live && /[ns]/.test(live.edge);
  const sNat = 2 + STRIP_H + chipsH(w, n) + LINE_H - 6; // S at its natural height (cells + line)
  const big = want >= (resizing ? Math.max(th.live, sNat) : th.m);
  // XS: kept from the drop (prefs.win.bar) – only pulling the height past the cut changes it
  const xs = !!bar && (resizing ? live!.r.h < barCut(w, n) : !!win.bar);
  const tier: WinTier = xs ? 'XS' : !big ? 'S' : want >= th.l && w >= 320 ? 'L' : 'M';
  const auto = tier === 'S' || tier === 'XS'; // as tall as what is in it; while pulled taller, as tall as pulled
  const pulledH = auto && resizing ? live!.r.h : 0;
  const hNow = auto ? Math.max(mh, pulledH) : live ? live.r.h : want;

  // where it stands now (a free side keeps its distance to the nearer screen edge when the screen changes)
  let x: number;
  let y: number | null = null;
  let bottom: number | null = null;
  if (live) {
    x = live.r.x;
    // an S keeps the edge that is not pulled (and a bottom-held one its bottom while its cells re-flow)
    const holdBottom = auto && (resizing ? live.edge.includes('n') : win.b != null && win.t == null);
    if (holdBottom) bottom = vp.vh - (live.r.y + live.r.h);
    else y = live.r.y;
  } else {
    x = win.l != null ? win.l : vp.vw - win.r! - w;
    x = clamp(x, 0, Math.max(0, vp.vw - w));
    if (vStr) y = topOf(win.t!);
    else if (win.t != null) y = clamp(topOf(win.t), vp.top, Math.max(vp.top, vp.vh - hNow));
    else if (auto) bottom = clamp(win.b!, 0, Math.max(0, availH - hNow)); // grows upwards as it fills
    else y = clamp(vp.vh - win.b! - want, vp.top, Math.max(vp.top, vp.vh - want));
  }
  const yNow = y ?? vp.vh - (bottom ?? 0) - hNow;
  const st = { l: x <= 0.5, r: vp.vw - (x + w) <= 0.5, t: yNow - vp.top <= 0.5, b: vp.vh - (yNow + hNow) <= 0.5 };
  const corner = `${st.b && !st.t ? 't' : 'b'}${st.r && !st.l ? 'l' : 'r'}` as WinCorner;
  const below = vp.vh - (yNow + HEAD_H);
  const lay = chipLayout(tier === 'XS' ? w - 12 : w, n); // XS: the grip dots and the corner's room (cells shrink a bit)
  const two = !!split && !auto && w >= SPLIT_W; // the left side always has the full points rows (it scrolls)
  const ctx: WinCtx = {
    tier: two ? 'L' : tier, corner, cols: lay.cols, toolsSide: lay.side, split: two, paneW: clamp(Math.round(w * 0.42), 340, 420),
    fading: resizing && want < th.m,
    menuUp: below < 290 && yNow - vp.top > below,
  };

  const begin = (e: RPointerEvent, edge: Edge | 'move') => {
    if (e.button !== 0) return;
    if (edge === 'move' && (e.target as Element).closest(NO_GRAB)) return;
    const el = box.current;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    const s = el.getBoundingClientRect();
    const r0: Rect = { x: s.left, y: s.top, w: s.width, h: s.height };
    const sx = e.clientX, sy = e.clientY;
    // the floor: its cells for the width being pulled + the input line as it is now (winBar: the cells alone)
    const lineH = bar ? 0 : (el.querySelector('[data-nb-line]') as HTMLElement | null)?.offsetHeight || LINE_H - 6;
    const floor = (wd: number) => Math.max(MIN_H, 2 + (bar ? 0 : STRIP_H) + chipsH(wd, nRef.current) + lineH);
    let last = r0;
    let wall = false;
    let on = edge !== 'move'; // a move starts after a few px: a click on the head stays a click
    let frame = 0;            // one render per frame, however fast the mouse reports
    if (on) setLive({ r: r0, edge });
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (!on) { if (Math.abs(dx) + Math.abs(dy) < 4) return; on = true; }
      if (edge === 'move') last = moveTo(r0, dx, dy, vpRef.current);
      else {
        const free = resizeTo(r0, edge, dx, dy, vpRef.current, MIN_H);
        last = resizeTo(r0, edge, dx, dy, vpRef.current, floor(free.w));
        wall = free.h < last.h - 2;
      }
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; setLive({ r: last, edge, wall }); });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (frame) cancelAnimationFrame(frame);
      if (on) {
        const xsNow = !!bar && (/[ns]/.test(edge) ? last.h < barCut(last.w, nRef.current) : !!win.bar);
        setNbPrefs({ win: { ...anchorsOf(last, vpRef.current), bar: xsNow || undefined } });
        setNAt(nRef.current);
      }
      setLive(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const rad = (a: boolean, b: boolean) => (a || b ? 0 : RAD);
  // the toast: above the window, else under it, else (a whole-height column) inside, over the input line
  const toastAt = yNow - vp.top > 56 ? { bottom: '100%' } : vp.vh - (yNow + hNow) > 56 ? { top: '100%', pt: 1 } : { bottom: LINE_H + 6 };
  return (
    <>
      {/* while moving: one surface over the page, so an iframe under the pointer can't swallow the drag */}
      {live && <Box sx={{ position: 'fixed', inset: 0, zIndex: Z + 1, cursor: CURSOR[live.edge] }} />}
      <Box ref={box} data-lab={tone ? 'pcWindow winTone' : 'pcWindow'} role="region" aria-label="Notebook" onPointerDown={(e) => begin(e, 'move')} sx={{
        position: 'fixed', zIndex: Z, left: x, width: w, ...(y != null ? { top: y } : { bottom: bottom ?? 0 }),
        height: auto ? 'auto' : hNow, minHeight: pulledH || undefined, maxHeight: availH, display: 'flex', flexDirection: 'column',
        bgcolor: PANEL_BG, color: FG, border: tone ? '1px solid rgba(255,255,255,.14)' : `1px solid ${PANEL_BD}`,
        borderLeftWidth: st.l ? 0 : 1, borderRightWidth: st.r ? 0 : 1, borderTopWidth: st.t ? 0 : 1, borderBottomWidth: st.b ? 0 : 1,
        borderRadius: `${rad(st.t, st.l)}px ${rad(st.t, st.r)}px ${rad(st.b, st.r)}px ${rad(st.b, st.l)}px`,
        boxShadow: tone ? '0 14px 44px rgba(0,0,0,.62), 0 2px 8px rgba(0,0,0,.4)' : '0 10px 30px rgba(0,0,0,.55)',
        cursor: 'grab', userSelect: live ? 'none' : undefined, '& [data-nb-nograb]': { cursor: 'auto' },
        ...(tone ? TONE : {}),
        ...(live?.wall ? { borderColor: 'rgba(255,255,255,.55)', boxShadow: '0 0 0 3px rgba(255,255,255,.14), 0 14px 44px rgba(0,0,0,.62)' } : {}),
        transition: 'border-color .12s, box-shadow .12s',
      }}>
        {/* S has no head: a grip like a sheet's says "this moves" (XS: dots at the left, ChipGrid) */}
        {tier === 'S' && (
          <Box sx={{ height: STRIP_H, flexShrink: 0, display: 'flex', justifyContent: 'center', alignItems: 'flex-end', touchAction: 'none' }}>
            <Box sx={{ width: 36, height: 4, borderRadius: 2, bgcolor: 'rgba(255,255,255,.22)' }} />
          </Box>
        )}
        {children(ctx)}
        {toast && (
          <Box data-nb-nograb sx={{
            position: 'absolute', left: 0, right: 0, ...toastAt, zIndex: 5, display: 'flex', justifyContent: 'center',
            pointerEvents: 'none', '& > *': { pointerEvents: 'auto' },
          }}>{toast}</Box>
        )}
        {ZONES.map((z) => (
          <Box key={z.e} data-nb-resize={z.e} onPointerDown={(e) => begin(e, z.e)}
            sx={{ position: 'absolute', zIndex: 4, touchAction: 'none', cursor: CURSOR[z.e], ...z.sx }}>
            {z.e === ZONE_OF[corner] && (
              <Box component="svg" viewBox="0 0 10 10" aria-hidden sx={{
                position: 'absolute', width: 10, height: 10, [corner[0] === 't' ? 'top' : 'bottom']: 7, [corner[1] === 'l' ? 'left' : 'right']: 7,
                transform: FLIP[corner], color: FG, opacity: 0.45, pointerEvents: 'none',
              }}>
                <path d="M9 2.5 L2.5 9 M9 6 L6 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" fill="none" />
              </Box>
            )}
          </Box>
        ))}
      </Box>
    </>
  );
}
