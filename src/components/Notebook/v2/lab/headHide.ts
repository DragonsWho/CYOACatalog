// Site header out of the way while the player reads down the game (lab: headHide). With our own zoom
// (ownZoom) the game scrolls inside its own frame, so Chrome's address bar never hides – the site's
// header can: it slides up on a scroll down, comes back on a deliberate scroll up or at the top.
// Writes straight to the <header> element; everything is restored on cleanup.

import { useEffect, useState } from 'react';

const HIDE_AFTER = 12;  // px down in one go
const SHOW_AFTER = 40;  // px up in one go: a small jiggle while reading doesn't bring it back

// scroller: the element that scrolls the game, or null for the page itself
export function useHeadHide(on: boolean, scroller: HTMLElement | null): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const head = document.querySelector<HTMLElement>('header');
    if (!on || !head) return undefined;
    const target: HTMLElement | Window = scroller ?? window;
    const y = () => (scroller ? scroller.scrollTop : window.scrollY);
    let last = y();
    let run = 0; // px moved in the current direction
    let gone = false;
    const set = (v: boolean) => {
      if (v === gone) return;
      gone = v;
      head.style.transition = 'transform .2s ease';
      head.style.transform = v ? 'translateY(calc(-100% - 12px))' : ''; // + its shadow
      setHidden(v);
    };
    const onScroll = () => {
      const now = y();
      const d = now - last;
      last = now;
      if (!d) return;
      run = Math.sign(d) === Math.sign(run) ? run + d : d;
      if (now <= head.offsetHeight) set(false);
      else if (run > HIDE_AFTER) set(true);
      else if (run < -SHOW_AFTER) set(false);
    };
    target.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      target.removeEventListener('scroll', onScroll);
      head.style.transform = '';
      head.style.transition = '';
      setHidden(false);
    };
  }, [on, scroller]);
  return hidden;
}
