// Pointer drag of favorites cards (mouse, touch, pen): live reorder preview, drop on folders / Want to
// play / tier rows. Mouse: press and move 6px. Touch: hold 300 ms, then move (a quick swipe still
// scrolls). Targets are found under the pointer by attributes: [data-drop="folder:<id>" | "want" |
// "tier:<level>"] and [data-card="<game id>"] (+ data-axis="y" for list rows). Empty space inside a
// [data-zone="<drop key>"] snaps to its nearest card, or gives the zone's key when it has none.
// Ctrl or Alt held while dragging = copy (Hit.copy), as in file managers.

import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Box, Stack, Typography } from '@mui/material';
import { useLib } from './flags';

export interface Hit { drop?: string; card?: { id: string; after: boolean; sec?: string }; copy?: boolean }

interface DragApi {
  active: string | null;   // dragged game id
  over: string | null;     // drop key under the pointer
  copy: boolean;           // Ctrl / Alt held
  begin: (e: React.PointerEvent, id: string) => void;
}

const DragCtx = createContext<DragApi>({ active: null, over: null, copy: false, begin: () => {} });
export const useDrag = () => useContext(DragCtx);

export interface StripTarget { key: string; label: string; color: string; icon?: React.ReactNode }

interface Props {
  enabled: boolean;
  children: React.ReactNode;
  onMove: (id: string, hit: Hit) => void;    // the target under the pointer changed
  onDrop: (id: string, hit: Hit) => void;
  onCancel: () => void;
  ghost: (id: string) => React.ReactNode;
  strip: StripTarget[];                       // drop bar shown at the top while dragging
}

const cardHit = (c: HTMLElement, x: number, y: number): Hit => {
  const r = c.getBoundingClientRect();
  const after = c.dataset.axis === 'y' ? y > r.top + r.height / 2 : x > r.left + r.width / 2;
  return { card: { id: c.dataset.card!, after, sec: c.dataset.sec } };
};

function hitAt(x: number, y: number): Hit {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  const d = el?.closest('[data-drop]') as HTMLElement | null;
  if (d?.dataset.drop) return { drop: d.dataset.drop };
  const c = el?.closest('[data-card]') as HTMLElement | null;
  if (c?.dataset.card) return cardHit(c, x, y);
  const z = el?.closest('[data-zone]') as HTMLElement | null;
  if (!z) return {};
  // A gap, the empty end of a row, the space under the last row: the nearest card (rows weigh more).
  const cards = [...z.querySelectorAll<HTMLElement>('[data-card]')];
  if (!cards.length) return { drop: z.dataset.zone };
  const rects = cards.map((it) => it.getBoundingClientRect());
  if (y > Math.max(...rects.map((r) => r.bottom))) return { card: { id: cards[cards.length - 1].dataset.card!, after: true, sec: cards[cards.length - 1].dataset.sec } };
  let best = 0;
  let bd = Infinity;
  rects.forEach((r, i) => {
    const dx = Math.max(r.left - x, 0, x - r.right);
    const dy = Math.max(r.top - y, 0, y - r.bottom);
    const dist = dx * dx + 4 * dy * dy;
    if (dist < bd) { bd = dist; best = i; }
  });
  return cardHit(cards[best], x, y);
}

export function DragProvider({ enabled, children, onMove, onDrop, onCancel, ghost, strip }: Props) {
  const { on } = useLib();
  const safe = on('safeDrag');
  const [active, setActive] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [copy, setCopy] = useState(false);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const cbs = useRef({ onMove, onDrop, onCancel });
  cbs.current = { onMove, onDrop, onCancel };

  const begin = useCallback((e: React.PointerEvent, id: string) => {
    if (!enabled || e.button !== 0) return;
    const control = (e.target as HTMLElement).closest('button, input, textarea, [role=button], .MuiChip-root, [data-nodrag]');
    if (control && control !== e.currentTarget) return;
    const s = { id, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, started: false, key: '', last: {} as Hit, timer: 0, raf: 0, copy: e.ctrlKey || e.altKey };
    const mouse = e.pointerType === 'mouse';

    const track = () => {
      const h: Hit = { ...hitAt(s.x, s.y), copy: s.copy };
      const key = `${h.drop ?? (h.card ? `${h.card.id}:${h.card.after}:${h.card.sec ?? ''}` : '')}:${s.copy}`;
      s.last = h;
      setOver(h.drop ?? null);
      if (key !== s.key) { s.key = key; cbs.current.onMove(s.id, h); }
    };
    const setMod = (v: boolean) => {
      if (v === s.copy) return;
      s.copy = v;
      setCopy(v);
      if (s.started) track();
    };
    // Alt alone would open the browser menu bar (Firefox) – not while dragging.
    const key = (ev: KeyboardEvent) => {
      if (!s.started) return;
      if (ev.key === 'Alt' || ev.key === 'Control') ev.preventDefault();
      if (ev.key === 'Escape') { cleanup(); cbs.current.onCancel(); return; }
      setMod(ev.ctrlKey || ev.altKey);
    };
    // Scroll near the top / bottom edge while dragging; re-check the target as the page moves.
    const edge = () => {
      const top = 96;
      const bottom = window.innerHeight - 64;
      const v = s.y < top ? -Math.ceil((top - s.y) / 6) : s.y > bottom ? Math.ceil((s.y - bottom) / 6) : 0;
      if (v) { window.scrollBy(0, v); track(); }
      s.raf = requestAnimationFrame(edge);
    };
    const start = () => {
      s.started = true;
      setActive(id);
      setCopy(s.copy);
      setPos({ x: s.x, y: s.y });
      document.body.style.userSelect = 'none';
      navigator.vibrate?.(12);
      track();
      s.raf = requestAnimationFrame(edge);
    };
    const stopTouchScroll = (ev: TouchEvent) => { if (s.started) ev.preventDefault(); };
    const noMenu = (ev: Event) => { if (s.started || !mouse) ev.preventDefault(); };
    const cleanup = () => {
      window.clearTimeout(s.timer);
      cancelAnimationFrame(s.raf);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('touchmove', stopTouchScroll);
      window.removeEventListener('contextmenu', noMenu);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('keyup', key, true);
      document.body.style.userSelect = '';
      s.started = false;
      setActive(null);
      setOver(null);
      setCopy(false);
    };
    function move(ev: PointerEvent) {
      s.x = ev.clientX;
      s.y = ev.clientY;
      if (mouse) { s.copy = ev.ctrlKey || ev.altKey; setCopy(s.copy); }
      if (!s.started) {
        const d = Math.hypot(s.x - s.x0, s.y - s.y0);
        if (mouse && d > 6) start();
        else if (!mouse && d > 10) cleanup(); // moved before the hold: it is a scroll
        return;
      }
      setPos({ x: s.x, y: s.y });
      track();
    }
    function up(ev: PointerEvent) {
      const was = s.started;
      if (was && safe) s.last = { ...hitAt(ev.clientX, ev.clientY), copy: ev.ctrlKey || ev.altKey };
      cleanup();
      if (!was) return;
      // The release lands on a card link: swallow that one click.
      const swallow = (ev: MouseEvent) => { ev.preventDefault(); ev.stopPropagation(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 250);
      cbs.current.onDrop(s.id, s.last);
    }
    function cancel() {
      const was = s.started;
      cleanup();
      if (was) cbs.current.onCancel();
    }
    if (!mouse) s.timer = window.setTimeout(start, 300);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('touchmove', stopTouchScroll, { passive: false });
    window.addEventListener('contextmenu', noMenu);
    window.addEventListener('keydown', key, true);
    window.addEventListener('keyup', key, true);
  }, [enabled, safe]);

  // Moving the ghost alone should not re-render every game.
  const drag = useMemo(() => ({ active, over, copy, begin }), [active, over, copy, begin]);
  return (
    <DragCtx.Provider value={drag}>
      {children}
      {active && strip.length > 0 && (
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" justifyContent="center"
          sx={{ position: 'fixed', top: 64, left: 0, right: 0, zIndex: 1390, px: 2, py: 1, bgcolor: 'rgba(20,20,20,.92)', borderBottom: '1px solid rgba(255,255,255,.12)', backdropFilter: 'blur(4px)',
            ...(safe && { maxHeight: '28dvh', overflowY: 'auto', '& [data-drop]': { maxWidth: '100%', overflowWrap: 'anywhere' } }) }}>
          <Typography sx={{ fontSize: 12, color: 'text.secondary', alignSelf: 'center', mr: 1 }}>Drop on:</Typography>
          {strip.map((t) => (
            <Box key={t.key} data-drop={t.key}
              sx={{
                display: 'flex', alignItems: 'center', gap: 0.75, px: 1.75, py: 0.9, borderRadius: 2, fontSize: 14, fontWeight: 600,
                border: '2px dashed', borderColor: over === t.key ? t.color : 'rgba(255,255,255,.2)',
                bgcolor: over === t.key ? `${t.color}33` : 'rgba(255,255,255,.04)', color: over === t.key ? '#fff' : '#ccc',
                transform: over === t.key ? 'scale(1.06)' : 'none', transition: 'all .12s',
              }}>
              {t.icon ?? <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: t.color }} />}
              {t.label}
            </Box>
          ))}
        </Stack>
      )}
      {active && (
        <Box sx={{
          position: 'fixed', left: 0, top: 0, zIndex: 1400, pointerEvents: 'none',
          transform: `translate(${pos.x - 36}px, ${pos.y - 40}px) rotate(-3deg)`, filter: 'drop-shadow(0 10px 18px rgba(0,0,0,.7))',
        }}>
          {ghost(active)}
        </Box>
      )}
    </DragCtx.Provider>
  );
}

// Props for a draggable item: pointer start + no native link/image drag + no iOS callout.
export function useDragItem(id: string) {
  const { begin, active } = useDrag();
  return {
    dragging: active === id,
    props: {
      onPointerDown: (e: React.PointerEvent) => begin(e, id),
      onDragStart: (e: React.DragEvent) => e.preventDefault(),
      style: { WebkitTouchCallout: 'none' } as React.CSSProperties,
    },
  };
}

// FLIP: items with [data-card] inside `ref` glide from their old place to the new one after a render.
export function useFlip(ref: React.RefObject<HTMLElement | null>, on: boolean, dragging?: boolean) {
  const prev = useRef(new Map<string, { x: number; y: number }>());
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !on || (dragging !== undefined && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      prev.current.clear(); return;
    }
    const items = [...el.querySelectorAll<HTMLElement>('[data-card]')];
    items.forEach((it) => { it.style.transition = 'none'; it.style.transform = ''; });
    const now = new Map<string, { x: number; y: number }>();
    items.forEach((it) => {
      const r = it.getBoundingClientRect();
      now.set(it.dataset.flip ?? it.dataset.card!, { x: r.left + window.scrollX, y: r.top + window.scrollY });
    });
    const moved: HTMLElement[] = [];
    items.forEach((it) => {
      const k = it.dataset.flip ?? it.dataset.card!; // data-flip: one game shown in two folder sections
      const o = prev.current.get(k);
      const n = now.get(k)!;
      if (dragging !== false && o && (Math.abs(o.x - n.x) > 1 || Math.abs(o.y - n.y) > 1)) {
        it.style.transform = `translate(${o.x - n.x}px, ${o.y - n.y}px)`;
        moved.push(it);
      }
    });
    if (moved.length) {
      void el.offsetWidth;
      moved.forEach((it) => { it.style.transition = 'transform 220ms cubic-bezier(.2,.8,.2,1)'; it.style.transform = ''; });
    }
    prev.current = now;
  });
}
