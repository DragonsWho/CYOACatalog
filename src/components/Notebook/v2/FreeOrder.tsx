// freeOrder: the build's third order – the player's own. Rows are dragged by their handle anywhere; a new entry
// goes to the bottom (as in "Newest last"). Only the order is kept, per build, in this browser: the post and
// "Copy as text" still go in the game's order.

import { ReactNode, useRef, useState } from 'react';
import { Box } from '@mui/material';
import DragIndicator from '@mui/icons-material/DragIndicator';
import type { Line } from './store';

const key = (run: string) => `nb2.free.${run}`;
export function loadFree(run: string): string[] {
  try { const a: unknown = JSON.parse(localStorage.getItem(key(run)) ?? '[]'); return Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
}
function saveFree(run: string, keys: string[]) { try { localStorage.setItem(key(run), JSON.stringify(keys)); } catch { /* private mode */ } }

// the saved order first, then whatever is new, by time
export function freeOrder(lines: Line[], saved: string[]): Line[] {
  const by = new Map(lines.map((l) => [l.key, l]));
  const out = saved.map((k) => by.get(k)).filter((l): l is Line => !!l);
  const had = new Set(out.map((l) => l.key));
  return [...out, ...lines.filter((l) => !had.has(l.key)).sort((a, b) => a.last - b.last)];
}

export function FreeList({ run, lines, saved, onSaved, row }: {
  run: string; lines: Line[]; saved: string[]; onSaved: (keys: string[]) => void; row: (l: Line) => ReactNode;
}) {
  const shown = freeOrder(lines, saved);
  const box = useRef<HTMLDivElement | null>(null);
  const [drag, setDragState] = useState<{ key: string; to: number; dy: number } | null>(null);
  // the handlers read the ref: a quick flick sends move / up before React draws the drag's start
  const live = useRef<{ key: string; to: number; dy: number } | null>(null);
  const setDrag = (d: { key: string; to: number; dy: number } | null) => { live.current = d; setDragState(d); };
  const start = useRef(0);

  // where the dragged row would land: the index among the other rows, by their middles
  const slot = (y: number, k: string) => {
    const els = [...(box.current?.querySelectorAll<HTMLElement>('[data-free]') ?? [])].filter((e) => e.dataset.free !== k);
    const i = els.findIndex((e) => { const r = e.getBoundingClientRect(); return y < r.top + r.height / 2; });
    return i < 0 ? els.length : i;
  };
  // the list scrolls under a finger held near its edge
  const scroller = useRef<HTMLElement | null>(null);
  const findScroller = () => {
    let sc: HTMLElement | null = box.current;
    while (sc && !(sc.scrollHeight > sc.clientHeight && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    scroller.current = sc;
  };
  const top = () => scroller.current?.scrollTop ?? 0; // a drag measures in the list's own coordinates: it scrolls under the finger
  const edge = (y: number) => {
    const sc = scroller.current;
    if (!sc) return;
    const page = sc === document.scrollingElement; // the page itself: its edges are the window's
    const r = page ? { top: 0, bottom: window.innerHeight } : sc.getBoundingClientRect();
    if (y < r.top + 28) sc.scrollTop -= 8;
    else if (y > r.bottom - 28) sc.scrollTop += 8;
  };
  const drop = () => {
    const drag = live.current;
    if (!drag) return;
    const rest = shown.filter((l) => l.key !== drag.key).map((l) => l.key);
    rest.splice(drag.to, 0, drag.key);
    // lines hidden right now (notes, rolls) keep their place after the one before them
    const hidden = saved.filter((k) => !rest.includes(k));
    for (const k of hidden) { const i = saved.indexOf(k); const before = saved.slice(0, i).reverse().find((x) => rest.includes(x)); rest.splice(before ? rest.indexOf(before) + 1 : 0, 0, k); }
    saveFree(run, rest);
    onSaved(rest);
    setDrag(null);
  };

  // the row follows the finger; the others stay put and a line shows where it lands
  const others = drag ? shown.filter((l) => l.key !== drag.key) : shown;
  const lineAt = drag ? others[drag.to]?.key ?? '' : null; // '' = after the last one
  const mark = <Box sx={{ height: 2, mx: 0.5, my: '-1px', borderRadius: 1, bgcolor: 'primary.main', position: 'relative', zIndex: 3 }} />;
  return (
    <Box ref={box}>
      {shown.map((l) => {
        const on = drag?.key === l.key;
        return (
          <Box key={l.key}>
            {lineAt === l.key && mark}
            <Box data-free={l.key} sx={{ display: 'flex', alignItems: 'flex-start', position: 'relative', zIndex: on ? 2 : undefined, transition: on ? 'none' : undefined,
              transform: on ? `translateY(${drag!.dy}px)` : undefined, bgcolor: on ? 'background.paper' : undefined, borderRadius: 1, boxShadow: on ? 6 : undefined, opacity: on ? 0.95 : 1 }}>
              <Box aria-label="Drag to move" role="button"
                onPointerDown={(e) => {
                  if (e.button > 0) return;
                  e.preventDefault();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  findScroller();
                  start.current = e.clientY + top();
                  setDrag({ key: l.key, to: shown.findIndex((x) => x.key === l.key), dy: 0 });
                }}
                onPointerMove={(e) => {
                  if (live.current?.key !== l.key) return;
                  edge(e.clientY);
                  setDrag({ key: l.key, to: slot(e.clientY, l.key), dy: e.clientY + top() - start.current });
                }}
                onPointerUp={drop} onPointerCancel={() => setDrag(null)}
                sx={{ touchAction: 'none', cursor: on ? 'grabbing' : 'grab', color: 'text.secondary', opacity: on ? 1 : 0.5, pt: 0.6, px: 0.25, flexShrink: 0, '&:hover': { opacity: 1 } }}>
                <DragIndicator sx={{ fontSize: 18, display: 'block' }} />
              </Box>
              <Box sx={{ flex: 1, minWidth: 0 }}>{row(l)}</Box>
            </Box>
          </Box>
        );
      })}
      {lineAt === '' && mark}
    </Box>
  );
}
