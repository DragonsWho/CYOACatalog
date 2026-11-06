// Keeps a fixed layer at its normal size on the part of the page the player SEES.
// position: fixed follows the LAYOUT viewport: pinch-zoom into a static page (always needed on a phone,
// the art is wide) makes a bottom bar balloon with the game and slide off-screen, and an iPhone keyboard
// covers it. The visual viewport reports both; while it differs from the layout one, the element is put
// on it by a transform and scaled by 1/zoom. Otherwise the element's own CSS places it.
//
// Writes go straight to the element (no React render per frame of a pinch); React only hears what
// changes the layout: keyboard up/down, visible height, zoomed or not.

import { useCallback, useEffect, useRef, useState } from 'react';

export interface PinInfo {
  kb: boolean;     // the on-screen keyboard is up
  visH: number;    // visible height in unzoomed px (what a sheet may take)
  zoomed: boolean;
}

interface Opts {
  hideFast?: boolean;  // while zoomed, fade out as long as the view moves fast (lab: fastHide)
  kb?: boolean;        // also rise above a keyboard that covers the page (iPhone); default = follow zoom
  ax?: number;         // which point of the element sits on the same point of the visible area, 0..1
  ay?: number;
  fullWidth?: boolean; // stretch to the visible width (bars, sheets)
}

const KB_MIN = 150; // the shortest phone keyboard; browser bars coming back are ~100px

// zoom: follow pinch-zoom (lab: zoomPin). Info (kb, visH) is measured either way.
export function usePin<T extends HTMLElement = HTMLDivElement>(zoom: boolean, opts: Opts = {}): [(el: T | null) => void, PinInfo] {
  const { kb: followKb = zoom, ax = 0, ay = 1, fullWidth = true, hideFast = false } = opts;
  const node = useRef<T | null>(null);
  const [info, setInfo] = useState<PinInfo>(() => ({ kb: false, visH: typeof window === 'undefined' ? 800 : window.innerHeight, zoomed: false }));
  const full = useRef(0);
  const wid = useRef(0);
  const pinned = useRef(false);
  const raf = useRef(0);
  // fastHide: the zoomed page is moved by the browser's compositor; a layer placed from script can
  // only follow a frame or more later (≈1 cm on a fast fling). Hidden while fast, shown when it settles.
  const last = useRef<{ x: number; y: number; t: number } | null>(null);
  const hidden = useRef(false);
  const showT = useRef<ReturnType<typeof setTimeout> | null>(null);

  const place = useCallback(() => {
    raf.current = 0;
    const vv = window.visualViewport;
    const s = vv?.scale ?? 1;
    if (window.innerWidth !== wid.current) { wid.current = window.innerWidth; full.current = 0; } // turned
    const visH = vv ? vv.height * s : window.innerHeight;
    // the tallest view seen at this width = the page without a keyboard
    full.current = Math.max(full.current, window.innerHeight, visH);
    const zoomed = s > 1.02;
    // iPhone (and browsers without interactive-widget): the keyboard covers the page and pans the view
    const shifted = !!vv && !zoomed && (vv.offsetTop > 1 || window.innerHeight - vv.height > 1);
    const el = node.current;
    if (el) {
      const st = el.style;
      if (vv && ((zoom && zoomed) || (followKb && shifted))) {
        pinned.current = true;
        st.top = '0px'; st.left = '0px'; st.right = 'auto'; st.bottom = 'auto';
        if (fullWidth) st.width = `${vv.width * s}px`;
        st.transformOrigin = '0 0';
        st.transform = `translate(${vv.offsetLeft + ax * vv.width}px, ${vv.offsetTop + ay * vv.height}px) scale(${1 / s}) translate(${-ax * 100}%, ${-ay * 100}%)`;
      } else if (pinned.current) {
        pinned.current = false;
        st.top = ''; st.left = ''; st.right = ''; st.bottom = ''; st.width = ''; st.transform = ''; st.transformOrigin = '';
      }
      if (hideFast && vv && zoomed) {
        const now = performance.now();
        const p = last.current;
        // on-screen speed of the view, px/ms (offsets are in page px: × zoom)
        const speed = p && now > p.t ? (Math.hypot(vv.offsetLeft - p.x, vv.offsetTop - p.y) * s) / (now - p.t) : 0;
        last.current = { x: vv.offsetLeft, y: vv.offsetTop, t: now };
        if (speed > 0.35) {
          if (!hidden.current) { hidden.current = true; st.transition = 'opacity .08s'; st.opacity = '0'; st.pointerEvents = 'none'; }
          if (showT.current) clearTimeout(showT.current);
          showT.current = setTimeout(() => {
            hidden.current = false;
            if (node.current) { node.current.style.transition = 'opacity .15s'; node.current.style.opacity = ''; node.current.style.pointerEvents = ''; }
          }, 160);
        }
      } else if (hidden.current) {
        hidden.current = false;
        st.opacity = ''; st.pointerEvents = '';
      }
    }
    const next = { kb: full.current - visH > KB_MIN, visH: Math.round(visH / 4) * 4, zoomed };
    setInfo((a) => (a.kb === next.kb && a.visH === next.visH && a.zoomed === next.zoomed ? a : next));
  }, [zoom, followKb, ax, ay, fullWidth, hideFast]);

  useEffect(() => {
    const vv = window.visualViewport;
    const queue = () => { if (!raf.current) raf.current = requestAnimationFrame(place); };
    place();
    vv?.addEventListener('resize', queue);
    vv?.addEventListener('scroll', queue);
    window.addEventListener('resize', queue);
    return () => {
      cancelAnimationFrame(raf.current);
      raf.current = 0;
      if (showT.current) clearTimeout(showT.current);
      vv?.removeEventListener('resize', queue);
      vv?.removeEventListener('scroll', queue);
      window.removeEventListener('resize', queue);
    };
  }, [place]);

  const ref = useCallback((el: T | null) => {
    node.current = el;
    pinned.current = false;
    if (el) place();
  }, [place]);
  return [ref, info];
}
