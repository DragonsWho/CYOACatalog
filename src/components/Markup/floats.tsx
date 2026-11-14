// "+12" / "−5" rising over the points when a tap changed the build – the player sees what a card did to the
// points without opening the build. Green with a plus, red with a minus; a quick run of taps gives a run of them.

import { useEffect, useState } from 'react';
import { Z } from '../Notebook/v2/look';

export interface PointDelta { cur: string; delta: number; unit: string }
interface Fl { id: number; x: number; y: number; text: string; plus: boolean }

let seq = 0;
let push: ((f: Fl[]) => void) | null = null;

const onScreen = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight; };
const esc = (s: string) => (window.CSS?.escape ? window.CSS.escape(s) : s.replace(/["\\]/g, '\\$&'));
const fmt = (v: number) => `${v > 0 ? '+' : '−'}${Math.abs(Math.round(v * 100) / 100)}`;

// at: where the tap was – used when the currency is nowhere on screen (the notebook folded away)
export function floatPoints(deltas: PointDelta[], at?: { x: number; y: number }) {
  if (!push || !deltas.length) return;
  // two frames: a currency this very tap created is drawn only after the notebook rendered
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const out: Fl[] = [];
    deltas.forEach((d, i) => {
      const el = [...document.querySelectorAll(`[data-nb-cur="${esc(d.cur)}"]`)].find(onScreen);
      const r = el?.getBoundingClientRect();
      const jit = (Math.random() - 0.5) * 20;
      if (r) out.push({ id: ++seq, x: r.left + r.width / 2 + jit, y: r.top - 2, text: fmt(d.delta), plus: d.delta > 0 });
      else if (at) out.push({ id: ++seq, x: at.x + jit, y: at.y - 14 - i * 24, text: `${fmt(d.delta)} ${d.unit}`, plus: d.delta > 0 });
    });
    push?.(out);
  }));
}

const CSS = `
.mk-fl{position:absolute;transform:translate(-50%,-100%);font:900 21px/1 system-ui,sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap;
text-shadow:0 1px 0 #000,0 0 2px #000,0 0 9px rgba(0,0,0,.95);animation:mkFl 1.2s cubic-bezier(.2,.7,.3,1) forwards;will-change:transform,opacity}
.mk-fl-p{color:#69f0ae}.mk-fl-m{color:#ff5252}
@keyframes mkFl{0%{opacity:0;transform:translate(-50%,-60%) scale(.6)}12%{opacity:1;transform:translate(-50%,-115%) scale(1.3)}24%{transform:translate(-50%,-135%) scale(1)}72%{opacity:1}100%{opacity:0;transform:translate(-50%,-360%) scale(1)}}
`;

export function Floats() {
  const [list, setList] = useState<Fl[]>([]);
  useEffect(() => {
    push = (f) => setList((l) => [...l.slice(-14), ...f]);
    return () => { push = null; };
  }, []);
  return (
    <div data-mk-floats style={{ position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: Z + 40 }}>
      <style>{CSS}</style>
      {list.map((f) => (
        <span key={f.id} className={`mk-fl ${f.plus ? 'mk-fl-p' : 'mk-fl-m'}`} style={{ left: f.x, top: f.y }} onAnimationEnd={() => setList((l) => l.filter((x) => x.id !== f.id))}>{f.text}</span>
      ))}
    </div>
  );
}
