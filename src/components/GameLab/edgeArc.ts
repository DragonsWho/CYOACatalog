// Game lab edgeArc (own zoom, phone): zoomed in, the page's content column (head, description, comments) slides to
// the screen's middle as the reader scrolls away from the game – the sideways move rides on the vertical scroll: it
// starts when the game holds only a sliver of the screen and is done at the ceiling / floor. Once the scroll has come
// to rest inside the arc, the shift is written into scrollLeft (no visual change) and the way back to the game is
// straight; going on away from the game finishes the rest of the arc. Normal again once the game is back on screen.
//
// Drawn by a scroll-driven animation (ScrollTimeline on the stage): the compositor moves the column in step with the
// scroll at the screen's own rate. A script on scroll events ran at 10–15 fps during a fling (author, 120 Hz phone).
// Without ScrollTimeline: the same curve from requestAnimationFrame.

import { RefObject, useEffect } from 'react';
import { alog } from './arcLog';

const SMOOTH = 'cubic-bezier(0.4, 0, 0.6, 1)'; // ≈ smoothstep: eases in as the game goes, settles at the edge
const EASE_IN = 'cubic-bezier(0.42, 0, 1, 1)';  // the rest of an arc from a rest point (the smoothstep's tail)
const smooth = (p: number) => p * p * (3 - 2 * p);

type TimelineCtor = new (o: { source: Element; axis: 'block' }) => AnimationTimeline;

interface Geo { maxY: number; upFrom: number; downFrom: number }
interface Lock { y: number; rem: number } // rested at y; rem = what is left of the way to the middle

export function useEdgeArc(
  on: boolean,
  stage: HTMLElement | null,
  canvas: RefObject<HTMLElement | null>,
  zoom: { current: number },
  headH: number,
  zoomV: number,              // re-arm after each zoom change
  barH = 96,                  // the notebook's bar at the bottom
): void {
  useEffect(() => {
    const st = stage;
    const box = st?.querySelector<HTMLElement>('[data-own-center]');
    if (!on || !st || !box) return undefined;
    const Timeline = (window as unknown as { ScrollTimeline?: TimelineCtor }).ScrollTimeline;

    // the column's current shift (whatever draws it)
    const shiftNow = () => {
      const m = getComputedStyle(box).transform;
      if (!m || m === 'none') return 0;
      try { return new DOMMatrixReadOnly(m).m41; } catch { return 0; }
    };
    const geo = (): Geo | null => {
      const cv = canvas.current;
      if (!cv) return null;
      const sr = st.getBoundingClientRect();
      const cr = cv.getBoundingClientRect();
      const y = st.scrollTop;
      const visH = st.clientHeight - headH - barH;            // between the site's head and the notebook's bar
      const maxY = st.scrollHeight - st.clientHeight;
      const gTop = cr.top - sr.top + y;                        // the game's top / bottom in the stage's content
      const gBot = cr.bottom - sr.top + y;
      // from "the game holds 40% of the screen" to the edge, over at least ~60% of a screen of scrolling (a short head
      // or few comments: else the whole shift lands in the last pixels as a jerk)
      const run = visH * 0.6;
      let upFrom = Math.max(1, gTop - headH - visH * 0.6, Math.min(run, maxY));
      let downFrom = Math.max(0, Math.min(maxY - 1, gBot - headH - visH * 0.4, maxY - run));
      if (upFrom > downFrom) { const m = (upFrom + downFrom) / 2; upFrom = m; downFrom = m; } // a very short page
      return { maxY, upFrom, downFrom };
    };
    // the shift that brings the column's middle to the screen's middle (taken when the arc starts, then frozen: re-aiming
    // every frame fought the browser's own sideways scroll and shook)
    const aim = () => {
      const sr = st.getBoundingClientRect();
      const br = box.getBoundingClientRect();
      return sr.left + st.clientWidth / 2 - (br.left - shiftNow() + br.width / 2);
    };

    let g: Geo | null = null;
    let full = 0;
    let lockUp: Lock | null = null;
    let lockDown: Lock | null = null;
    const zoomed = () => zoom.current > 1.05;
    const inGame = (y: number) => !!g && y >= g.upFrom && y <= g.downFrom;

    // ---- compositor path
    let anim: Animation | null = null;
    const frames = (): Keyframe[] => {
      if (!g || !zoomed() || g.maxY <= 0) return [{ transform: 'none', offset: 0 }, { transform: 'none', offset: 1 }];
      const o = (y: number) => Math.min(1, Math.max(0, y / g!.maxY));
      const x = (v: number) => (Math.abs(v) < 0.5 ? 'none' : `translateX(${v.toFixed(1)}px)`);
      const k: Keyframe[] = [];
      if (lockUp) k.push({ transform: x(lockUp.rem), offset: 0, easing: EASE_IN }, { transform: 'none', offset: o(lockUp.y) });
      else k.push({ transform: x(full), offset: 0, easing: SMOOTH }, { transform: 'none', offset: o(g.upFrom) });
      if (lockDown) k.push({ transform: 'none', offset: o(lockDown.y), easing: EASE_IN }, { transform: x(lockDown.rem), offset: 1 });
      else k.push({ transform: 'none', offset: o(g.downFrom), easing: SMOOTH }, { transform: x(full), offset: 1 });
      return k;
    };
    const apply = () => {
      if (!Timeline) return;
      if (!anim) anim = box.animate(frames(), { timeline: new Timeline({ source: st, axis: 'block' }), fill: 'both', duration: 'auto' } as KeyframeAnimationOptions);
      else (anim.effect as KeyframeEffect).setKeyframes(frames());
    };

    // ---- fallback path (no ScrollTimeline): the same curve from rAF
    let tx = 0;
    const put = (v: number) => { if (Math.abs(v - tx) < 0.5) return; tx = v; box.style.transform = Math.abs(v) < 0.5 ? '' : `translateX(${v.toFixed(1)}px)`; };
    const curve = (y: number): number => {
      if (!g || !zoomed()) return 0;
      if (y < g.upFrom) {
        if (lockUp) return y >= lockUp.y ? 0 : lockUp.rem * (smooth((lockUp.y - y) / lockUp.y));
        return full * smooth((g.upFrom - y) / g.upFrom);
      }
      if (y > g.downFrom && g.maxY > g.downFrom) {
        if (lockDown) return y <= lockDown.y ? 0 : lockDown.rem * smooth((y - lockDown.y) / Math.max(1, g.maxY - lockDown.y));
        return full * smooth((y - g.downFrom) / (g.maxY - g.downFrom));
      }
      return 0;
    };

    // re-arm in the game: fresh geometry and aim, no locks (only here – mid-arc everything stays frozen)
    const rearm = () => {
      g = geo();
      lockUp = null;
      lockDown = null;
      full = zoomed() ? aim() : 0;
      alog('rearm', { y: Math.round(st.scrollTop), x: Math.round(st.scrollLeft), full: Math.round(full), g: g && { m: Math.round(g.maxY), u: Math.round(g.upFrom), d: Math.round(g.downFrom) } });
      if (Timeline) apply(); else put(curve(st.scrollTop));
    };

    const hasEnd = typeof window.onscrollend !== 'undefined';
    let touching = false;
    let idle = 0;
    let lastScroll = 0;
    let raf = 0;
    const settle = () => {
      if (touching || !g || !zoomed()) return;
      const y = st.scrollTop;
      if (inGame(y)) return;
      const s = Timeline ? shiftNow() : tx;
      if (Math.abs(s) < 0.5) return;
      const want = st.scrollLeft - s;
      alog('settle', { y: Math.round(y), x: Math.round(st.scrollLeft), s: Math.round(s), want: Math.round(want), max: st.scrollWidth - st.clientWidth });
      if (want < 0 || want > st.scrollWidth - st.clientWidth) return; // can't be written exactly: keep the arc
      // what is left of the way to the middle, from here on away from the game
      const restOf = (l: Lock | null) => (l ? l.rem : full) - s;
      if (y < g.upFrom) lockUp = { y, rem: restOf(lockUp) };
      else lockDown = { y, rem: restOf(lockDown) };
      // the shift becomes the scroll position in the same task: nothing moves on screen
      st.scrollLeft = want;
      if (Timeline) apply(); else { tx = 0; box.style.transform = ''; put(curve(y)); }
    };
    const frame = () => {
      raf = 0;
      const y = st.scrollTop;
      if (!g || inGame(y)) { if (lockUp || lockDown || !g || Math.abs(aim() - full) > 1) rearm(); return; }
      if (!Timeline) put(curve(y));
    };
    const onScroll = () => {
      lastScroll = performance.now();
      if (!raf) raf = requestAnimationFrame(frame);
      if (!hasEnd) { window.clearTimeout(idle); idle = window.setTimeout(settle, 400); }
    };
    // "rest" = the scroll really ended (momentum included) and no finger is down: writing scrollLeft earlier cuts a fling
    const onEnd = () => { if (!touching) settle(); };
    const onTouchStart = () => { touching = true; window.clearTimeout(idle); };
    const onTouchEnd = () => {
      touching = false;
      window.clearTimeout(idle); // lifted without a fling: no scrollend will come
      idle = window.setTimeout(() => { if (performance.now() - lastScroll > 250) settle(); }, 300);
    };
    // the page grows (comments, pictures): new geometry – only while in the game, mid-arc it would jump
    const ro = new ResizeObserver(() => { alog('ro', { y: Math.round(st.scrollTop) }); if (!g || inGame(st.scrollTop)) rearm(); });
    ro.observe(box);

    st.addEventListener('scroll', onScroll, { passive: true });
    st.addEventListener('scrollend', onEnd);
    st.addEventListener('touchstart', onTouchStart, { passive: true });
    st.addEventListener('touchend', onTouchEnd, { passive: true });
    st.addEventListener('touchcancel', onTouchEnd, { passive: true });
    rearm();
    return () => {
      st.removeEventListener('scroll', onScroll);
      st.removeEventListener('scrollend', onEnd);
      st.removeEventListener('touchstart', onTouchStart);
      st.removeEventListener('touchend', onTouchEnd);
      st.removeEventListener('touchcancel', onTouchEnd);
      ro.disconnect();
      cancelAnimationFrame(raf);
      window.clearTimeout(idle);
      anim?.cancel();
      box.style.transform = '';
    };
  }, [on, stage, canvas, zoom, headH, zoomV, barH]);
}
