// Own zoom for a static game (lab: ownZoom). The page itself never zooms (viewport meta, no pinch on the
// stage, iPhone gesture events blocked; a page that came in zoomed gets the browser's pinch until it is back at 1),
// so fixed layers – the points bar, the sheet – stay glued to
// the screen. With the browser's pinch-zoom they can't: the compositor moves the zoomed page and a layer
// placed from script follows a frame or more late (≈1 cm on a fast fling, author's phone 2026-11-04).
// The game sits in a full-screen scroller: one finger scrolls natively (momentum, diagonals). Two
// fingers: a CSS transform previews the zoom around the fingers; on release the canvas gets its new
// width and the scroll is set so the same spot stays under the fingers. Double tap: 2.5× there / fit.

import { RefObject, useEffect, useRef } from 'react';
import { alog } from '../../../GameLab/arcLog';
import { pageZoomed } from '../../../../utils/pageZoomed';

const MAX = 5;
const DOUBLE = 2.5;

export function useOwnZoom(
  on: boolean,
  stage: RefObject<HTMLDivElement | null>,
  canvas: RefObject<HTMLDivElement | null>,
  base: () => number,                 // canvas width at zoom 1
  zoom: { current: number },
  onZoom: (z: number) => void,        // after each change (React only renders the indicator)
  layout?: (z: number) => void,       // right after the canvas got its width (the game page centres around it)
): { fit: () => void } {
  const fitRef = useRef<() => void>(() => {});
  useEffect(() => {
    const st = stage.current;
    const cv = canvas.current;
    if (!on || !st || !cv) return undefined;

    // no page zoom while the game zooms itself
    const meta = document.querySelector<HTMLMetaElement>('meta[name=viewport]');
    const prev = meta?.content ?? '';
    if (meta) {
      const keep = prev.split(',').map((x) => x.trim()).filter((x) => x && !/^(maximum-scale|minimum-scale|user-scalable)=/.test(x));
      meta.content = [...keep, 'maximum-scale=1', 'user-scalable=no'].join(', ');
    }
    // the page may come in zoomed by the browser (utils/pageZoomed): its pinch stays on until the page is back at 1,
    // or nothing could zoom it out (the stage is pan-only, gestures are blocked)
    const block = (e: Event) => { if (!pageZoomed()) e.preventDefault(); }; // iPhone ignores user-scalable=no
    document.addEventListener('gesturestart', block);
    document.addEventListener('gesturechange', block);
    const vv = window.visualViewport;
    const syncTouch = () => { st.style.touchAction = pageZoomed() ? 'manipulation' : ''; };
    syncTouch();
    vv?.addEventListener('resize', syncTouch);

    const width = (z: number) => { cv.style.width = `${Math.round(base() * z)}px`; layout?.(z); };
    width(zoom.current);

    // content point (cx, cy), in zoom-1 px, ends under the screen point (x, y) at zoom z
    const commit = (z: number, x: number, y: number, cx: number, cy: number) => {
      zoom.current = z;
      width(z);
      cv.style.transition = '';
      cv.style.transform = '';
      // the canvas's place in the stage's content, from rects: it may sit deep inside the stage (the game page)
      const sr = st.getBoundingClientRect();
      const cr = cv.getBoundingClientRect();
      const left = cr.left - sr.left + st.scrollLeft;
      const top = cr.top - sr.top + st.scrollTop;
      st.scrollLeft = left + cx * z - (x - sr.left);
      st.scrollTop = top + cy * z - (y - sr.top);
      alog('zoom', { z: Math.round(z * 100) / 100, x: Math.round(st.scrollLeft), y: Math.round(st.scrollTop) });
      onZoom(z);
    };
    // animate to zoom z keeping the screen point (x, y) in place, then commit
    const glide = (z: number, x: number, y: number) => {
      const z0 = zoom.current;
      const rc = cv.getBoundingClientRect();
      const cx = (x - rc.left) / z0;
      const cy = (y - rc.top) / z0;
      const r = z / z0;
      cv.style.transformOrigin = '0 0';
      cv.style.transition = 'transform .18s ease-out';
      cv.style.transform = `translate(${(x - rc.left) * (1 - r)}px, ${(y - rc.top) * (1 - r)}px) scale(${r})`;
      setTimeout(() => commit(z, x, y, cx, cy), 190);
    };
    fitRef.current = () => {
      const sr = st.getBoundingClientRect();
      glide(1, sr.left + sr.width / 2, sr.top + sr.height / 2);
    };

    let pinch: { d0: number; x0: number; y0: number; z0: number; rx: number; ry: number; r: number; x: number; y: number } | null = null;
    let tap: { t: number; x: number; y: number; moved: boolean } | null = null;
    let lastTap = { t: 0, x: 0, y: 0 };
    let raf = 0;
    const two = (t: TouchList) => ({
      d: Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY),
      x: (t[0].clientX + t[1].clientX) / 2,
      y: (t[0].clientY + t[1].clientY) / 2,
    });
    const draw = () => {
      raf = 0;
      if (!pinch) return;
      const { r, x, y, x0, y0, rx, ry } = pinch;
      cv.style.transformOrigin = '0 0';
      cv.style.transform = `translate(${x - rx - r * (x0 - rx)}px, ${y - ry - r * (y0 - ry)}px) scale(${r})`;
    };
    const start = (e: TouchEvent) => {
      if (pageZoomed()) { pinch = null; tap = null; return; } // the browser's own zoom first
      if (e.touches.length === 2) {
        const g = two(e.touches);
        const rc = cv.getBoundingClientRect();
        pinch = { d0: Math.max(g.d, 1), x0: g.x, y0: g.y, z0: zoom.current, rx: rc.left, ry: rc.top, r: 1, x: g.x, y: g.y };
        tap = null;
      } else if (e.touches.length === 1 && !pinch) {
        tap = { t: performance.now(), x: e.touches[0].clientX, y: e.touches[0].clientY, moved: false };
      } else tap = null;
    };
    const move = (e: TouchEvent) => {
      if (pinch && e.touches.length >= 2) {
        if (e.cancelable) e.preventDefault(); // no scrolling under a pinch
        const g = two(e.touches);
        const z = Math.min(MAX, Math.max(0.85, (pinch.z0 * g.d) / pinch.d0)); // a little under fit, springs back
        pinch.r = z / pinch.z0;
        pinch.x = g.x;
        pinch.y = g.y;
        if (!raf) raf = requestAnimationFrame(draw);
      } else if (tap && e.touches.length === 1) {
        const t = e.touches[0];
        if (Math.hypot(t.clientX - tap.x, t.clientY - tap.y) > 10) tap.moved = true;
      }
    };
    const end = (e: TouchEvent) => {
      if (pinch) {
        if (e.touches.length >= 2) return;
        const p = pinch;
        pinch = null;
        cancelAnimationFrame(raf);
        raf = 0;
        const z = p.z0 * p.r;
        commit(z < 1.08 ? 1 : z, p.x, p.y, (p.x0 - p.rx) / p.z0, (p.y0 - p.ry) / p.z0);
        tap = null;
        return;
      }
      if (!tap || e.touches.length) return;
      const now = performance.now();
      const t = tap;
      tap = null;
      if (t.moved || now - t.t > 260) return;
      if (now - lastTap.t < 330 && Math.hypot(t.x - lastTap.x, t.y - lastTap.y) < 40) {
        lastTap = { t: 0, x: 0, y: 0 };
        if (e.cancelable) e.preventDefault();
        alog('dtap', { x: Math.round(t.x), y: Math.round(t.y) });
        glide(zoom.current > 1.05 ? 1 : DOUBLE, t.x, t.y);
      } else lastTap = { t: now, x: t.x, y: t.y };
    };
    st.addEventListener('touchstart', start, { passive: true });
    st.addEventListener('touchmove', move, { passive: false });
    st.addEventListener('touchend', end, { passive: false });
    st.addEventListener('touchcancel', end, { passive: false });
    const resize = () => { alog('zresize', { w: innerWidth, h: innerHeight }); width(zoom.current); };
    window.addEventListener('resize', resize);
    return () => {
      cancelAnimationFrame(raf);
      st.removeEventListener('touchstart', start);
      st.removeEventListener('touchmove', move);
      st.removeEventListener('touchend', end);
      st.removeEventListener('touchcancel', end);
      window.removeEventListener('resize', resize);
      document.removeEventListener('gesturestart', block);
      document.removeEventListener('gesturechange', block);
      vv?.removeEventListener('resize', syncTouch);
      st.style.touchAction = '';
      if (meta) meta.content = prev;
      cv.style.transform = '';
      cv.style.transition = '';
      cv.style.width = ''; // the game page keeps its canvas when the lab switch goes off
      layout?.(1);
      fitRef.current = () => {};
    };
  }, [on, stage, canvas, base, zoom, onZoom, layout]);
  return { fit: () => fitRef.current() };
}
