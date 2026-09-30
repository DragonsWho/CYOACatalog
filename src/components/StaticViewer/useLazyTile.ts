// Tile loading with dwell: a tile loads only after it stays within NEAR of the viewport for DWELL_MS,
// so flinging the scrollbar through 100 pages requests nothing on the way; tiles that drift beyond
// FAR drop their src, freeing the decoded bitmap (the bytes stay in the HTTP cache → cheap to come
// back). Two shared observers for all tiles instead of one per element.

import { RefObject, useEffect, useState } from 'react';

const NEAR = '120% 0px';
const FAR = '400% 0px';
const DWELL_MS = 160;

type Listener = { onNear: (v: boolean) => void; onFar: (v: boolean) => void };
const listeners = new Map<Element, Listener>();
let nearIO: IntersectionObserver | null = null;
let farIO: IntersectionObserver | null = null;

function observers() {
  if (!nearIO && typeof IntersectionObserver !== 'undefined') {
    nearIO = new IntersectionObserver(
      (es) => es.forEach((e) => listeners.get(e.target)?.onNear(e.isIntersecting)),
      { rootMargin: NEAR },
    );
    farIO = new IntersectionObserver(
      (es) => es.forEach((e) => listeners.get(e.target)?.onFar(e.isIntersecting)),
      { rootMargin: FAR },
    );
  }
  return { nearIO, farIO };
}

// Returns whether the tile should currently have its src.
export function useLazyTile(ref: RefObject<Element>, eager = false): boolean {
  const [loaded, setLoaded] = useState(eager);
  useEffect(() => {
    const el = ref.current;
    const { nearIO: n, farIO: f } = observers();
    if (!el || !n || !f) {
      setLoaded(true);
      return;
    }
    let timer: number | undefined;
    listeners.set(el, {
      onNear: (v) => {
        window.clearTimeout(timer);
        if (v) timer = window.setTimeout(() => setLoaded(true), DWELL_MS);
      },
      onFar: (v) => {
        if (!v) {
          window.clearTimeout(timer);
          setLoaded(false);
        }
      },
    });
    n.observe(el);
    f.observe(el);
    return () => {
      window.clearTimeout(timer);
      n.unobserve(el);
      f.unobserve(el);
      listeners.delete(el);
    };
  }, [ref]);
  return loaded;
}

// Page-level "is it anywhere near" (mounts the text/overlay layers); no dwell, no unload lag.
export function useNear(ref: RefObject<Element>, margin = '150% 0px'): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver((es) => setNear(es[0]?.isIntersecting ?? false), { rootMargin: margin });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, margin]);
  return near;
}
