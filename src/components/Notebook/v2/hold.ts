// − / + buttons: tap = one step; hold = repeat, faster and faster (holdRepeat in the lab).
// The step lands on pointer UP, not down, and only if the finger stayed put: a swipe that starts on
// the bar is a scroll, not a tap. A hold counts from the first repeat; the click that follows a pointer
// is ignored, keyboard Enter/Space (click with detail 0) still steps. The buttons take touch-action:
// none while holding works, so a slow finger is not turned into a page pan (pointercancel).

import { useCallback, useEffect, useRef } from 'react';
import type { MouseEvent as RMouseEvent, PointerEvent as RPointerEvent } from 'react';

const FIRST = 380;
const SLOP = 12; // px the finger may wander and still be a tap / hold

export function useHold(onStep: () => void, on: boolean) {
  const cb = useRef(onStep);
  cb.current = onStep;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reps = useRef(0);
  const down = useRef<{ x: number; y: number } | null>(null);
  const stop = useCallback(() => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } }, []);
  useEffect(() => stop, [stop]);

  if (!on) return { onClick: () => cb.current() };
  const tick = () => {
    reps.current += 1;
    cb.current();
    try { navigator.vibrate?.(4); } catch { /* no haptics */ }
    timer.current = setTimeout(tick, reps.current < 6 ? 120 : reps.current < 20 ? 70 : 40);
  };
  return {
    style: { touchAction: 'none' as const },
    onPointerDown: (e: RPointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      down.current = { x: e.clientX, y: e.clientY };
      reps.current = 0;
      stop();
      timer.current = setTimeout(tick, FIRST);
    },
    onPointerMove: (e: RPointerEvent) => {
      const d = down.current;
      if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > SLOP) { down.current = null; stop(); }
    },
    onPointerUp: () => {
      if (!down.current) return;
      down.current = null;
      stop();
      if (reps.current === 0) cb.current();
    },
    onPointerCancel: () => { down.current = null; stop(); },
    // touch pointers are captured by the button, so this is a mouse dragged off it: no step
    onPointerLeave: () => { if (down.current) { down.current = null; stop(); } },
    onContextMenu: (e: RMouseEvent) => e.preventDefault(),
    onClick: (e: RMouseEvent) => { if (e.detail === 0) cb.current(); },
  };
}
