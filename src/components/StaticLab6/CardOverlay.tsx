import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useTheme } from '@mui/material/styles';
import type { OverlayProps } from '../StaticViewer4/LayoutEditor';
import type { PxBox } from '../StaticViewer4/layoutPixels';

export default function CardOverlay({
  idx,
  w,
  h,
  boxes,
  sel,
  tool,
  pageEl,
  onTap,
  onDraw,
  onGrab,
  onMove,
}: OverlayProps) {
  const theme = useTheme();
  const [ghost, setGhost] = useState<PxBox | null>(null);
  const cleanup = useRef<() => void>(() => {});
  useEffect(() => () => cleanup.current(), []);
  const rectOf = (el: HTMLElement) => (pageEl || el).getBoundingClientRect();
  const point = (e: { clientX: number; clientY: number }, rect: DOMRect) => [
    Math.max(0, Math.min(w, ((e.clientX - rect.left) / rect.width) * w)),
    Math.max(0, Math.min(h, ((e.clientY - rect.top) / rect.height) * h)),
  ];
  function gesture(e: PointerEvent, grip: string, index?: number) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    cleanup.current();
    const rect = rectOf(e.currentTarget as HTMLElement);
    const origin = point(e, rect);
    const b = index === undefined ? null : boxes[index];
    let moved = false;
    let last: PxBox | null = null;
    const snap = (value: number, axis: number) => {
      const candidates = boxes.flatMap((v, i) => (i === index ? [] : [v[axis], v[axis + 2]]));
      const tolerance = 8 * (axis ? h / rect.height : w / rect.width);
      let best = value;
      let distance = tolerance;
      for (const candidate of candidates) {
        const nextDistance = Math.abs(candidate - value);
        if (nextDistance < distance) {
          best = candidate;
          distance = nextDistance;
        }
      }
      return best;
    };
    const move = (ev: globalThis.PointerEvent) => {
      const p = point(ev, rect),
        dx = p[0] - origin[0],
        dy = p[1] - origin[1];
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
      if (!moved && b) onGrab(idx);
      moved = true;
      if (!b) {
        last = [
          Math.min(origin[0], p[0]),
          Math.min(origin[1], p[1]),
          Math.max(origin[0], p[0]),
          Math.max(origin[1], p[1]),
        ].map(Math.round) as PxBox;
        setGhost(last);
        return;
      }
      const n: PxBox = [...b];
      if (grip === 'move') {
        const bw = b[2] - b[0],
          bh = b[3] - b[1];
        const nx = Math.max(0, Math.min(w - bw, snap(b[0] + dx, 0))),
          ny = Math.max(0, Math.min(h - bh, snap(b[1] + dy, 1)));
        n[0] = nx;
        n[1] = ny;
        n[2] = nx + bw;
        n[3] = ny + bh;
      } else {
        if (grip.includes('w')) n[0] = Math.max(0, Math.min(n[2] - 2, snap(b[0] + dx, 0)));
        if (grip.includes('e')) n[2] = Math.min(w, Math.max(n[0] + 2, snap(b[2] + dx, 0)));
        if (grip.includes('n')) n[1] = Math.max(0, Math.min(n[3] - 2, snap(b[1] + dy, 1)));
        if (grip.includes('s')) n[3] = Math.min(h, Math.max(n[1] + 2, snap(b[3] + dy, 1)));
      }
      onMove(idx, index!, n.map(Math.round) as PxBox);
    };
    const finish = () => {
      cleanup.current();
      setGhost(null);
      if (!b && last && last[2] - last[0] >= 8 && last[3] - last[1] >= 8) onDraw(idx, last);
    };
    const cancel = () => {
      cleanup.current();
      setGhost(null);
    };
    cleanup.current = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', cancel);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', cancel);
  }
  const style = (b: PxBox): React.CSSProperties => ({
    position: 'absolute',
    left: `${(b[0] / w) * 100}%`,
    top: `${(b[1] / h) * 100}%`,
    width: `${((b[2] - b[0]) / w) * 100}%`,
    height: `${((b[3] - b[1]) / h) * 100}%`,
  });
  return (
    <div
      className={`sl6-card-overlay ${tool === 'add' ? 'draw' : ''}`}
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 3,
        touchAction: tool === 'add' ? 'none' : 'pan-x pan-y pinch-zoom',
      }}
      onPointerDown={(e) => {
        if (tool === 'add') gesture(e, 'draw');
      }}
    >
      {boxes.map((b, i) => (
        <div
          key={i}
          style={{
            ...style(b),
            border: `2px ${tool === 'merge' ? 'dashed' : 'solid'} ${sel === i ? theme.palette.primary.main : '#6dc79a'}`,
            background: sel === i ? 'rgba(252,52,71,.1)' : 'rgba(109,199,154,.04)',
            boxSizing: 'border-box',
            borderRadius: 3,
            pointerEvents: tool === 'add' ? 'none' : 'auto',
          }}
        >
          <button
            className="sl6-box-select"
            aria-label={`Select card ${i + 1}`}
            aria-pressed={sel === i}
            onClick={(e) => {
              e.stopPropagation();
              onTap(idx, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2, i);
            }}
            onPointerDown={(e) => {
              if (sel === i && tool === 'select') gesture(e, 'move', i);
            }}
            style={{ touchAction: sel === i ? 'none' : 'pan-y pinch-zoom' }}
          >
            <span>{i + 1}</span>
          </button>
          {sel === i &&
            tool === 'select' &&
            ['nw', 'ne', 'sw', 'se'].map((grip) => (
              <button
                key={grip}
                className={`sl6-grip ${grip}`}
                aria-label={`Resize ${grip} corner of card ${i + 1}`}
                onPointerDown={(e) => gesture(e, grip, i)}
                style={{ background: theme.palette.primary.main }}
              />
            ))}
        </div>
      ))}
      {ghost && (
        <div
          style={{
            ...style(ghost),
            border: `2px dashed ${theme.palette.primary.main}`,
            background: 'rgba(252,52,71,.12)',
            pointerEvents: 'none',
          }}
        />
      )}
    </div>
  );
}
