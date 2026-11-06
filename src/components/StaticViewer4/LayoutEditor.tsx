// Card layout editor (phone first). On the page: tap a box to select it; drag it to move, drag a
// knob to resize (edges snap to the neighbours'); the page still scrolls under unselected boxes.
// The bar at the bottom acts on the selection: split (through the emptiest band), merge with
// the next tapped box, fit to content, delete; with nothing selected: new box, undo, reset, approve.

import { memo, PointerEvent as RPointerEvent } from 'react';
import { Box, ButtonBase } from '@mui/material';
import HorizontalSplitIcon from '@mui/icons-material/HorizontalSplit';
import VerticalSplitIcon from '@mui/icons-material/VerticalSplit';
import CallMergeIcon from '@mui/icons-material/CallMerge';
import FitScreenIcon from '@mui/icons-material/FitScreen';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import AddBoxIcon from '@mui/icons-material/AddBox';
import UndoIcon from '@mui/icons-material/Undo';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import ThumbUpAltOutlinedIcon from '@mui/icons-material/ThumbUpAltOutlined';
import CloseIcon from '@mui/icons-material/Close';
import type { PxBox } from './layoutPixels';
import type { LayoutMeta } from './layout';

export type LayoutTool = 'select' | 'add' | 'merge';
type Grip = 'move' | 't' | 'b' | 'l' | 'r' | 'tl' | 'tr' | 'bl' | 'br';

const SEL = '#ffb300';
const area = (b: PxBox) => (b[2] - b[0]) * (b[3] - b[1]);

function boxAt(boxes: PxBox[], x: number, y: number): number {
  let best = -1;
  boxes.forEach((b, i) => {
    if (x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] && (best < 0 || area(b) < area(boxes[best]))) best = i;
  });
  return best;
}

export interface OverlayProps {
  idx: number;
  w: number;
  h: number;
  boxes: PxBox[];
  sel: number | null; // selected box on this page
  tool: LayoutTool;
  pageEl: HTMLDivElement | null;
  onTap: (page: number, x: number, y: number, hit: number) => void;
  onDraw: (page: number, b: PxBox) => void;
  // live = during a drag (no undo snapshot per move); the snapshot is taken by onGrab
  onGrab: (page: number) => void;
  onMove: (page: number, i: number, b: PxBox) => void;
}

function LayoutOverlayImpl({ idx, w, h, boxes, sel, tool, pageEl, onTap, onDraw, onGrab, onMove }: OverlayProps) {
  const toPx = (e: { clientX: number; clientY: number }, r: DOMRect): [number, number] => [
    Math.min(w, Math.max(0, ((e.clientX - r.left) / r.width) * w)),
    Math.min(h, Math.max(0, ((e.clientY - r.top) / r.height) * h)),
  ];

  const grab = (e: RPointerEvent, grip: Grip) => {
    if (!pageEl || sel === null) return;
    e.stopPropagation();
    e.preventDefault();
    const rect = pageEl.getBoundingClientRect();
    const k = w / rect.width; // page px per screen px
    const b0 = boxes[sel];
    const x0 = e.clientX; const y0 = e.clientY;
    const tol = 10 * k;
    const xs = boxes.flatMap((b, i) => (i === sel ? [] : [b[0], b[2]])).concat([0, w]);
    const ys = boxes.flatMap((b, i) => (i === sel ? [] : [b[1], b[3]])).concat([0, h]);
    const snap = (v: number, opts: number[]) => {
      let best = v; let d = tol;
      for (const o of opts) if (Math.abs(o - v) < d) { d = Math.abs(o - v); best = o; }
      return best;
    };
    const min = 24 * k;
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0) * k; const dy = (ev.clientY - y0) * k;
      if (!moved) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
        moved = true;
        onGrab(idx);
      }
      const n: PxBox = [...b0];
      if (grip === 'move') {
        const bw = b0[2] - b0[0]; const bh = b0[3] - b0[1];
        let nx = Math.min(w - bw, Math.max(0, b0[0] + dx)); let ny = Math.min(h - bh, Math.max(0, b0[1] + dy));
        // either edge may snap
        const sx0 = snap(nx, xs); const sx1 = snap(nx + bw, xs);
        nx = sx0 !== nx ? sx0 : sx1 !== nx + bw ? sx1 - bw : nx;
        const sy0 = snap(ny, ys); const sy1 = snap(ny + bh, ys);
        ny = sy0 !== ny ? sy0 : sy1 !== ny + bh ? sy1 - bh : ny;
        n[0] = nx; n[1] = ny; n[2] = nx + bw; n[3] = ny + bh;
      } else {
        if (grip.includes('l')) n[0] = Math.min(snap(b0[0] + dx, xs), n[2] - min);
        if (grip.includes('r')) n[2] = Math.max(snap(b0[2] + dx, xs), n[0] + min);
        if (grip.includes('t')) n[1] = Math.min(snap(b0[1] + dy, ys), n[3] - min);
        if (grip.includes('b')) n[3] = Math.max(snap(b0[3] + dy, ys), n[1] + min);
      }
      onMove(idx, sel, n.map((v, i) => Math.round(Math.min(i % 2 ? h : w, Math.max(0, v)))) as PxBox);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  // mouse: drag on the page draws a new box; touch keeps scrolling, a tap acts
  const drawStart = (e: RPointerEvent) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || !pageEl) return;
    const rect = pageEl.getBoundingClientRect();
    const [sx, sy] = toPx(e, rect);
    let ghost: HTMLDivElement | null = null;
    const move = (ev: PointerEvent) => {
      const [x, y] = toPx(ev, rect);
      if (!ghost && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 8) return;
      if (!ghost) {
        ghost = document.createElement('div');
        ghost.style.cssText = `position:absolute;border:2px dashed ${SEL};background:rgba(255,179,0,.12);pointer-events:none;z-index:4`;
        pageEl.appendChild(ghost);
      }
      Object.assign(ghost.style, {
        left: `${(Math.min(sx, x) / w) * 100}%`, top: `${(Math.min(sy, y) / h) * 100}%`,
        width: `${(Math.abs(x - sx) / w) * 100}%`, height: `${(Math.abs(y - sy) / h) * 100}%`,
      });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (!ghost) return;
      ghost.remove();
      const [x, y] = toPx(ev, rect);
      const b: PxBox = [Math.round(Math.min(sx, x)), Math.round(Math.min(sy, y)), Math.round(Math.max(sx, x)), Math.round(Math.max(sy, y))];
      if (b[2] - b[0] > 16 && b[3] - b[1] > 16) {
        // the click that follows must not also select/deselect
        window.addEventListener('click', (c) => c.stopPropagation(), { capture: true, once: true });
        onDraw(idx, b);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const knob = (grip: Grip, st: React.CSSProperties, cursor: string) => (
    // 44px touch target around a visible knob
    <div
      key={grip}
      onPointerDown={(e) => grab(e, grip)}
      style={{ position: 'absolute', width: 44, height: 44, margin: -22, touchAction: 'none', cursor, display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2, ...st }}
    >
      <div style={{ width: grip.length === 1 ? 14 : 18, height: grip.length === 1 ? 14 : 18, borderRadius: 9, background: SEL, border: '2px solid #2a1c00', boxShadow: '0 1px 4px rgba(0,0,0,.6)' }} />
    </div>
  );

  const pc = (v: number, t: number) => `${(v / t) * 100}%`;
  const s = sel !== null ? boxes[sel] : null;
  const thin = s && (s[3] - s[1]) / h < 0.03;
  return (
    <div
      style={{ position: 'absolute', inset: 0, zIndex: 3, touchAction: 'pan-x pan-y pinch-zoom', cursor: tool === 'add' ? 'crosshair' : 'pointer', WebkitTapHighlightColor: 'transparent' }}
      onPointerDown={drawStart}
      onClick={(e) => {
        const rect = (pageEl ?? e.currentTarget).getBoundingClientRect();
        const [x, y] = toPx(e, rect);
        onTap(idx, x, y, boxAt(boxes, x, y));
      }}
    >
      {boxes.map((b, i) => (
        <div
          key={i}
          aria-hidden
          style={{
            position: 'absolute', left: pc(b[0], w), top: pc(b[1], h), width: pc(b[2] - b[0], w), height: pc(b[3] - b[1], h),
            border: i === sel ? `2px solid ${SEL}` : tool === 'merge' ? '2px dashed #4f8cff' : '2px solid rgba(61,220,132,.85)',
            background: i === sel ? 'rgba(255,179,0,.14)' : 'rgba(61,220,132,.07)',
            boxShadow: '0 0 0 1px rgba(0,0,0,.5)', borderRadius: 4, pointerEvents: 'none', boxSizing: 'border-box',
          }}
        />
      ))}
      {s && (
        <div
          onPointerDown={(e) => grab(e, 'move')}
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'absolute', left: pc(s[0], w), top: pc(s[1], h), width: pc(s[2] - s[0], w), height: pc(s[3] - s[1], h),
            touchAction: 'none', cursor: 'move',
          }}
        >
          {knob('tl', { left: 0, top: 0 }, 'nwse-resize')}
          {knob('tr', { right: 0, top: 0 }, 'nesw-resize')}
          {knob('bl', { left: 0, bottom: 0 }, 'nesw-resize')}
          {knob('br', { right: 0, bottom: 0 }, 'nwse-resize')}
          {!thin && knob('l', { left: 0, top: '50%' }, 'ew-resize')}
          {!thin && knob('r', { right: 0, top: '50%' }, 'ew-resize')}
          {knob('t', { left: '50%', top: 0 }, 'ns-resize')}
          {knob('b', { left: '50%', bottom: 0 }, 'ns-resize')}
        </div>
      )}
    </div>
  );
}

export const LayoutOverlay = memo(LayoutOverlayImpl);

function Tool({ label, onClick, children, disabled, active }: { label: string; onClick: () => void; children: React.ReactNode; disabled?: boolean; active?: boolean }) {
  return (
    <ButtonBase
      onClick={onClick} disabled={disabled} aria-label={label} aria-pressed={active}
      sx={{
        flex: 1, minWidth: 0, minHeight: 56, flexDirection: 'column', gap: '2px', borderRadius: 2, px: 0.5,
        color: active ? '#1a1300' : '#e8e8e8', bgcolor: active ? SEL : 'transparent', opacity: disabled ? 0.35 : 1,
        fontSize: 11, lineHeight: 1.1, fontWeight: 600, '& svg': { fontSize: 24 },
        '&:hover': { bgcolor: active ? SEL : 'rgba(255,255,255,.07)' },
      }}
    >
      {children}
      <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>{label}</span>
    </ButtonBase>
  );
}

export function LayoutBar({ hasSel, tool, onTool, onSplit, onFit, onDelete, onDeselect, onUndo, undoDepth, onReset, onApprove, meta, shared, busy }: {
  hasSel: boolean; tool: LayoutTool; onTool: (t: LayoutTool) => void;
  onSplit: (axis: 'x' | 'y') => void; onFit: () => void; onDelete: () => void; onDeselect: () => void;
  onUndo: () => void; undoDepth: number; onReset: () => void; onApprove: () => void;
  meta: LayoutMeta | null; shared: boolean; busy: boolean;
}) {
  return (
    <Box
      data-no-gesture
      role="toolbar"
      aria-label="Layout tools"
      sx={{
        position: 'fixed', zIndex: 1146, left: 0, right: 0, bottom: 0, pb: 'env(safe-area-inset-bottom)',
        bgcolor: 'rgba(18,20,24,.97)', borderTop: '1px solid rgba(255,255,255,.1)', boxShadow: '0 -4px 18px rgba(0,0,0,.45)',
      }}
    >
      <Box sx={{ display: 'flex', gap: 0.5, p: 0.5, maxWidth: 640, mx: 'auto' }}>
        {hasSel ? (
          <>
            <Tool label="Split ↕" onClick={() => onSplit('y')} disabled={busy}><HorizontalSplitIcon /></Tool>
            <Tool label="Split ↔" onClick={() => onSplit('x')} disabled={busy}><VerticalSplitIcon /></Tool>
            <Tool label="Merge" onClick={() => onTool(tool === 'merge' ? 'select' : 'merge')} active={tool === 'merge'}><CallMergeIcon /></Tool>
            <Tool label="Fit" onClick={onFit} disabled={busy}><FitScreenIcon /></Tool>
            <Tool label="Delete" onClick={onDelete}><DeleteOutlineIcon /></Tool>
            <Tool label="Deselect" onClick={onDeselect}><CloseIcon /></Tool>
          </>
        ) : (
          <>
            <Tool label="New box" onClick={() => onTool(tool === 'add' ? 'select' : 'add')} active={tool === 'add'}><AddBoxIcon /></Tool>
            <Tool label="Undo" onClick={onUndo} disabled={!undoDepth}><UndoIcon /></Tool>
            <Tool label="Reset page" onClick={onReset}><RestartAltIcon /></Tool>
            <Tool
              label={meta?.mine ? `OK ✓ ${meta.ok}/${meta.need}` : meta && shared ? `Looks right ${meta.ok}/${meta.need}` : 'Looks right'}
              onClick={onApprove} disabled={!shared || !!meta?.mine || meta?.status === 'final'} active={!!meta?.mine}
            >
              <ThumbUpAltOutlinedIcon />
            </Tool>
          </>
        )}
      </Box>
    </Box>
  );
}
