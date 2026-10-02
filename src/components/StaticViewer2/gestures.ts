// The configurable "open tracker" gesture on the page column (prefs.gesture). Listeners exist only
// for the chosen gesture, so 'none' costs no touch handlers at all. Every gesture yields to:
// pinch zoom (2+ fingers / zoomed visual viewport), controls (buttons, inputs, note pins), and
// horizontal scrollers that can actually scroll (1:1 mode).

import { useEffect, useRef } from 'react';
import type { TrackerGesture } from './prefs';

const EDGE = 28; // px from the screen edge left to the OS (Android "back", iOS history swipe)
const SWIPE_MIN = 72;
const TAP_SLOP = 12;
const DOUBLE_MS = 300;
const LONG_MS = 520;

const INTERACTIVE = 'button, a, input, textarea, select, label, [role="button"], [data-no-gesture]';

function zoomed() {
  return !!window.visualViewport && window.visualViewport.scale > 1.05;
}

function inHScroller(el: Element | null): boolean {
  for (let n = el as HTMLElement | null; n && n !== document.body; n = n.parentElement) {
    if (n.dataset?.hscroll !== undefined && n.scrollWidth > n.clientWidth + 2) return true;
  }
  return false;
}

// Takes the element itself (from a callback ref into state), not a RefObject: the target mounts
// after the first render (spinner first), and a ref change would not re-run the effect.
export function useTrackerGesture(
  el: HTMLElement | null,
  gesture: TrackerGesture,
  onFire: () => void,
  enabled = true,
) {
  const fire = useRef(onFire);
  fire.current = onFire;

  useEffect(() => {
    if (!el || !enabled || gesture === 'none') return undefined;
    const skip = (t: EventTarget | null) => !!(t as Element | null)?.closest?.(INTERACTIVE);

    if (gesture === 'swipeRight') {
      let s: { x: number; y: number; t: number } | null = null;
      const start = (e: TouchEvent) => {
        s = null;
        if (e.touches.length !== 1 || zoomed() || skip(e.target) || inHScroller(e.target as Element)) return;
        const t = e.touches[0];
        if (t.clientX < EDGE || t.clientX > window.innerWidth - EDGE) return;
        s = { x: t.clientX, y: t.clientY, t: e.timeStamp };
      };
      const end = (e: TouchEvent) => {
        const a = s;
        s = null;
        if (!a) return;
        const t = e.changedTouches[0];
        const dx = t.clientX - a.x;
        const dy = Math.abs(t.clientY - a.y);
        if (dx > SWIPE_MIN && dx > dy * 1.6 && e.timeStamp - a.t < 700) fire.current();
      };
      el.addEventListener('touchstart', start, { passive: true });
      el.addEventListener('touchend', end, { passive: true });
      return () => { el.removeEventListener('touchstart', start); el.removeEventListener('touchend', end); };
    }

    if (gesture === 'doubleTap') {
      let down: { x: number; y: number; t: number } | null = null;
      let last: { x: number; y: number; t: number } | null = null;
      const start = (e: TouchEvent) => {
        down = e.touches.length === 1 && !skip(e.target) ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: e.timeStamp } : null;
        if (e.touches.length > 1) last = null;
      };
      const end = (e: TouchEvent) => {
        const d = down;
        down = null;
        if (!d || zoomed()) return;
        const t = e.changedTouches[0];
        if (Math.hypot(t.clientX - d.x, t.clientY - d.y) > TAP_SLOP || e.timeStamp - d.t > 250) { last = null; return; }
        if (last && e.timeStamp - last.t < DOUBLE_MS && Math.hypot(t.clientX - last.x, t.clientY - last.y) < 40) {
          last = null;
          fire.current();
        } else last = { x: t.clientX, y: t.clientY, t: e.timeStamp };
      };
      el.addEventListener('touchstart', start, { passive: true });
      el.addEventListener('touchend', end, { passive: true });
      return () => { el.removeEventListener('touchstart', start); el.removeEventListener('touchend', end); };
    }

    if (gesture === 'longPress') {
      let timer: number | undefined;
      let s: { x: number; y: number } | null = null;
      let fired = false;
      const cancel = () => { window.clearTimeout(timer); s = null; };
      const start = (e: TouchEvent) => {
        cancel();
        fired = false;
        if (e.touches.length !== 1 || skip(e.target)) return;
        s = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        timer = window.setTimeout(() => {
          if (!s || zoomed()) return;
          fired = true;
          s = null;
          fire.current();
        }, LONG_MS);
      };
      const move = (e: TouchEvent) => {
        if (s && Math.hypot(e.touches[0].clientX - s.x, e.touches[0].clientY - s.y) > TAP_SLOP) cancel();
      };
      // Non-passive only to swallow the click that follows a fired long press.
      const end = (e: TouchEvent) => {
        cancel();
        if (fired && e.cancelable) e.preventDefault();
        fired = false;
      };
      const ctx = (e: Event) => { if (fired || s) e.preventDefault(); };
      el.addEventListener('touchstart', start, { passive: true });
      el.addEventListener('touchmove', move, { passive: true });
      el.addEventListener('touchend', end, { passive: false });
      el.addEventListener('touchcancel', cancel, { passive: true });
      el.addEventListener('contextmenu', ctx);
      return () => {
        cancel();
        el.removeEventListener('touchstart', start);
        el.removeEventListener('touchmove', move);
        el.removeEventListener('touchend', end);
        el.removeEventListener('touchcancel', cancel);
        el.removeEventListener('contextmenu', ctx);
      };
    }

    // twoFingerTap: both fingers down and up quickly without travelling (a pinch travels).
    let s: { pts: [number, number][]; t: number } | null = null;
    let maxTravel = 0;
    const start = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        s = { pts: [0, 1].map((i) => [e.touches[i].clientX, e.touches[i].clientY] as [number, number]), t: e.timeStamp };
        maxTravel = 0;
      } else if (e.touches.length > 2) s = null;
    };
    const move = (e: TouchEvent) => {
      if (!s) return;
      for (let i = 0; i < Math.min(2, e.touches.length); i++) {
        maxTravel = Math.max(maxTravel, Math.hypot(e.touches[i].clientX - s.pts[i][0], e.touches[i].clientY - s.pts[i][1]));
      }
    };
    const end = (e: TouchEvent) => {
      if (!s || e.touches.length > 0) return;
      const ok = maxTravel < 18 && e.timeStamp - s.t < 350;
      s = null;
      if (ok) fire.current();
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: true });
    el.addEventListener('touchend', end, { passive: true });
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
    };
  }, [el, gesture, enabled]);
}
