// What the reader actually sees of the page on a phone. The on-screen keyboard either shrinks the
// page (Android Chrome with interactive-widget=resizes-content) or covers it and pans the view (iPhone,
// other browsers); dvh follows neither reliably, the visual viewport reports both.
//   h: visible height; bottom: how far the visible area ends above the page's bottom edge (what a
//   bottom: 0 element must rise by); kb: the keyboard is up (the view is much lower than it was).

import { useEffect, useState } from 'react';

export interface VisibleArea { h: number; bottom: number; kb: boolean }

const KB_MIN = 150; // the shortest phone keyboard; browser bars coming back are ~100px

function measure(full: number): VisibleArea {
  const vv = window.visualViewport;
  // pinch zoom shrinks the visual viewport too: not a keyboard, keep the page geometry
  if (!vv || vv.scale > 1.05) return { h: window.innerHeight, bottom: 0, kb: false };
  return {
    h: Math.round(vv.height),
    bottom: Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)),
    kb: full - vv.height > KB_MIN,
  };
}

export function useVisibleArea(on: boolean): VisibleArea {
  const [area, setArea] = useState<VisibleArea>(() => measure(0));
  useEffect(() => {
    if (!on) return undefined;
    const vv = window.visualViewport;
    let full = 0;
    let width = window.innerWidth;
    let raf = 0;
    const update = () => {
      raf = 0;
      if (window.innerWidth !== width) { width = window.innerWidth; full = 0; } // turned: start over
      // the tallest view seen with this width: the page with no keyboard
      full = Math.max(full, window.innerHeight, vv ? vv.height : 0);
      const next = measure(full);
      setArea((a) => (a.h === next.h && a.bottom === next.bottom && a.kb === next.kb ? a : next));
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(update); };
    update();
    vv?.addEventListener('resize', queue);
    vv?.addEventListener('scroll', queue);
    window.addEventListener('resize', queue);
    return () => {
      cancelAnimationFrame(raf);
      vv?.removeEventListener('resize', queue);
      vv?.removeEventListener('scroll', queue);
      window.removeEventListener('resize', queue);
    };
  }, [on]);
  return area;
}

// env(safe-area-inset-bottom) in px, for the lab's keyboard readout.
export function safeAreaBottom(): number {
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;bottom:0;visibility:hidden;padding-bottom:env(safe-area-inset-bottom)';
  document.body.appendChild(el);
  const v = parseFloat(getComputedStyle(el).paddingBottom) || 0;
  el.remove();
  return v;
}
