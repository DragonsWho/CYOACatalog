// Game lab arcLog: a flight recorder for the zoomed game on a phone. Per-frame scroll samples, touches and the arc's
// decisions go to the dev server (POST /__gl-log, vite.config appends them to a file) to be read back after a session.
// A no-op unless the lab flag is on.

import { useEffect } from 'react';

let on = false;
let buf: string[] = [];
let timer = 0;

const flush = () => {
  timer = 0;
  if (!buf.length) return;
  const body = buf.join('\n') + '\n';
  buf = [];
  fetch('/__gl-log', { method: 'POST', body, keepalive: true }).catch(() => {});
};

export function alog(e: string, d?: Record<string, unknown>): void {
  if (!on) return;
  buf.push(JSON.stringify({ t: Math.round(performance.now()), e, ...d }));
  if (!timer) timer = window.setTimeout(flush, 1000);
}

const r1 = (v: number) => Math.round(v * 10) / 10;

export function useArcLog(enabled: boolean, stage: HTMLElement | null, zoom: { current: number }): void {
  useEffect(() => {
    const st = stage;
    if (!enabled || !st) return undefined;
    on = true;
    const box = st.querySelector<HTMLElement>('[data-own-center]');
    const shift = () => {
      const m = box ? getComputedStyle(box).transform : 'none';
      if (!m || m === 'none') return 0;
      try { return r1(new DOMMatrixReadOnly(m).m41); } catch { return 0; }
    };
    const vv = window.visualViewport;
    alog('start', {
      path: location.pathname, ua: navigator.userAgent, iw: innerWidth, ih: innerHeight, dpr: devicePixelRatio,
      cw: st.clientWidth, ch: st.clientHeight, sw: st.scrollWidth, sh: st.scrollHeight, z: r1(zoom.current),
      st: typeof (window as unknown as { ScrollTimeline?: unknown }).ScrollTimeline, end: typeof window.onscrollend,
    });
    let raf = 0;
    let last = '';
    const sample = () => {
      raf = 0;
      const s = `${Math.round(st.scrollTop)},${Math.round(st.scrollLeft)},${shift()},${st.scrollWidth},${st.scrollHeight},${st.clientHeight}`;
      if (s === last) return;
      last = s;
      const [y, x, sh, sw, shh, ch] = s.split(',').map(Number);
      alog('s', { y, x, sh, sw, shh, ch, z: r1(zoom.current) });
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(sample); };
    const pts = (e: TouchEvent) => [...e.touches].map((t) => [Math.round(t.clientX), Math.round(t.clientY)]);
    let mv = 0;
    const tStart = (e: TouchEvent) => alog('ts', { p: pts(e), tg: (e.target as HTMLElement)?.closest?.('[data-chapter-touch]') ? 'bar' : undefined });
    const tMove = (e: TouchEvent) => { const n = performance.now(); if (n - mv < 16) return; mv = n; alog('tm', { p: pts(e), c: e.defaultPrevented ? 1 : undefined }); };
    const tEnd = (e: TouchEvent) => alog(e.type === 'touchcancel' ? 'tc' : 'te', { p: pts(e) });
    const onEnd = () => alog('end', { y: Math.round(st.scrollTop), x: Math.round(st.scrollLeft), sh: shift() });
    const onResize = () => alog('resize', { iw: innerWidth, ih: innerHeight, vw: vv ? r1(vv.width) : undefined, vh: vv ? r1(vv.height) : undefined, vs: vv ? r1(vv.scale) : undefined, cw: st.clientWidth, ch: st.clientHeight });
    const onWinScroll = () => alog('win', { y: Math.round(scrollY), x: Math.round(scrollX) });
    st.addEventListener('scroll', onScroll, { passive: true });
    st.addEventListener('scrollend', onEnd);
    st.addEventListener('touchstart', tStart, { passive: true, capture: true });
    st.addEventListener('touchmove', tMove, { passive: true, capture: true });
    st.addEventListener('touchend', tEnd, { passive: true, capture: true });
    st.addEventListener('touchcancel', tEnd, { passive: true, capture: true });
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onWinScroll, { passive: true });
    vv?.addEventListener('resize', onResize);
    return () => {
      st.removeEventListener('scroll', onScroll);
      st.removeEventListener('scrollend', onEnd);
      st.removeEventListener('touchstart', tStart, { capture: true });
      st.removeEventListener('touchmove', tMove, { capture: true });
      st.removeEventListener('touchend', tEnd, { capture: true });
      st.removeEventListener('touchcancel', tEnd, { capture: true });
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onWinScroll);
      vv?.removeEventListener('resize', onResize);
      cancelAnimationFrame(raf);
      alog('stop');
      flush();
      on = false;
    };
  }, [enabled, stage, zoom]);
}
