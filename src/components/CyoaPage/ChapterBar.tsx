// The page's scrollbar for a long static game, after the author's own engine (cyoa-engine js/chapters.js): a stripe
// per chapter – or per page where the game has no recognised chapters – with page seams inside a chapter, a thumb
// for the screen, the name under the pointer, a click to go to that chapter / page, a drag to go anywhere. It stands
// in for the browser's scrollbar while it is up. It measures the page boxes themselves, so it is true before any
// picture loads only when the pages hold their exact size (GameContent exactPages, utils/pageDims).

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Box, GlobalStyles } from '@mui/material';
import { createPortal } from 'react-dom';

export interface BarChapter { title: string; page: number; y: number } // y: fraction of the page's height
export interface BarMark { page: number; y: number; color: string; label: string }
export interface BarPart { label: string; el: () => HTMLElement | null } // a labelled part below the game (comments)

// gold to plum, as in the author's engine; stretched over the chapters (or pages), so the last is always plum
export const PALETTE = ['#d2a657', '#c38a3d', '#d9924e', '#c7763b', '#dc7f52', '#c76346', '#d86d60', '#bf5458', '#ce6072',
  '#b2496a', '#bd5884', '#9f437a', '#a75492', '#884184', '#8e529a', '#6f4188', '#73529a', '#554185'];
// colour i of n: the palette stretched over all of them
export const barColor = (i: number, n: number) => PALETTE[Math.round((i * (PALETTE.length - 1)) / Math.max(1, n - 1))];
const NEUTRAL = 'rgba(255,255,255,0.16)';
const Z_BAR = 1090; // over the page, under the site header (1100) and the notebook (1140)

interface Seg { a: number; b: number; color: string | null; label: string; sub?: string; goto: number } // fractions; goto: doc px
interface Layout { segs: Seg[]; seams: number[]; marks: { f: number; color: string; label: string }[]; H: number }

export interface ChapterBarProps {
  pages: () => HTMLElement[];       // the game's page boxes, in order
  chapters?: BarChapter[] | null;   // recognised chapters; none = a stripe per page
  marks?: BarMark[];                // the player's picks (the notebook): dots in their currency's colour
  top?: string;                     // what is above the first page
  after?: BarPart[];                // what is below the last page, in order
  scroller?: HTMLElement | null;    // the game's own scroller (own zoom), else the page
  bottom?: number;                  // px kept free at the bottom (the notebook's bar on a phone)
  right?: number;                   // px from the right edge (a notebook column docked there)
  // touch: a quick swipe that starts on the bar scrolls the page as anywhere else; press-and-hold, then drag = the
  // bar's own drag; a tap = go there (game lab barHold – a thumb flinging near the right edge hit the bar and the page
  // jumped half a screen or did not scroll at all)
  holdScrub?: boolean;
}

export default function ChapterBar({ pages, chapters, marks, top = 'Description', after = [], scroller = null, bottom = 0, right = 0, holdScrub = false }: ChapterBarProps) {
  const barRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [lay, setLay] = useState<Layout | null>(null);
  const layRef = useRef<Layout | null>(null);
  layRef.current = lay;
  const [active, setActive] = useState(-1);
  const coarse = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;

  const scrollTop = useCallback(() => (scroller ? scroller.scrollTop : window.scrollY), [scroller]);
  const viewH = useCallback(() => (scroller ? scroller.clientHeight : window.innerHeight), [scroller]);
  const docTop = useCallback((el: HTMLElement) => el.getBoundingClientRect().top + scrollTop() - (scroller ? scroller.getBoundingClientRect().top : 0), [scroller, scrollTop]);
  const headH = () => Math.max(0, Math.round(document.querySelector('header')?.getBoundingClientRect().bottom ?? 0));

  const measure = useCallback(() => {
    const ps = pages();
    const H = scroller ? scroller.scrollHeight : document.documentElement.scrollHeight;
    if (!ps.length || !H) { setLay(null); return; }
    const tops = ps.map(docTop);
    const hs = ps.map((p) => p.offsetHeight);
    const end = tops[tops.length - 1] + hs[hs.length - 1];
    const f = (y: number) => Math.max(0, Math.min(1, y / H));
    const segs: Seg[] = [];
    const seams: number[] = [];
    if (tops[0] > 4) segs.push({ a: 0, b: f(tops[0]), color: null, label: top, goto: 0 });
    const n = ps.length;
    const color = barColor;
    const ch = (chapters ?? []).filter((c) => c.page >= 0 && c.page < n).sort((x, y) => x.page - y.page || x.y - y.y);
    if (ch.length) {
      // a chapter runs to the next one; the first takes the game's top too
      const at = ch.map((c) => tops[c.page] + c.y * hs[c.page]);
      ch.forEach((c, i) => {
        const a = i === 0 ? tops[0] : at[i];
        const b = i + 1 < ch.length ? at[i + 1] : end;
        if (b - a < 1) return;
        segs.push({ a: f(a), b: f(b), color: color(i, ch.length), label: c.title, sub: `page ${c.page + 1}`, goto: at[i] });
      });
      for (let i = 1; i < n; i++) seams.push(f(tops[i]));
    } else {
      ps.forEach((_, i) => segs.push({ a: f(tops[i]), b: f(i + 1 < n ? tops[i + 1] : end), color: color(i, n), label: `Page ${i + 1}`, sub: `of ${n}`, goto: tops[i] }));
    }
    // below the game: each labelled part down to the next one (the first from the game's end)
    const parts = after.map((p) => ({ label: p.label, el: p.el() })).filter((p): p is { label: string; el: HTMLElement } => !!p.el)
      .map((p) => ({ label: p.label, y: docTop(p.el) })).filter((p) => p.y >= end - 1).sort((x, y) => x.y - y.y);
    parts.forEach((p, i) => {
      const a = i === 0 ? end : p.y;
      const b = i + 1 < parts.length ? parts[i + 1].y : H;
      if (b - a > 1) segs.push({ a: f(a), b: f(b), color: null, label: p.label, goto: p.y });
    });
    if (!parts.length && H - end > 4) segs.push({ a: f(end), b: 1, color: null, label: 'More', goto: end });
    const ms = (marks ?? []).filter((m) => m.page >= 0 && m.page < n).map((m) => ({ f: f(tops[m.page] + m.y * hs[m.page]), color: m.color, label: m.label }));
    setLay({ segs, seams, marks: ms, H });
  }, [pages, scroller, docTop, chapters, marks, top, after]);

  // the thumb and the bar's place follow every scroll without React
  const update = useCallback(() => {
    const bar = barRef.current;
    const th = thumbRef.current;
    const l = layRef.current;
    if (!bar || !th || !l) return;
    bar.style.top = `${headH()}px`;
    // the notebook's bar on a phone grows and shrinks with its rows: the strip ends above it
    const nb = document.querySelector<HTMLElement>('[data-nb-bottom]');
    bar.style.bottom = `${nb ? Math.max(bottom, Math.round(window.innerHeight - nb.getBoundingClientRect().top)) : bottom}px`;
    const bh = bar.clientHeight;
    const H = scroller ? scroller.scrollHeight : document.documentElement.scrollHeight;
    const vh = viewH();
    const y = scrollTop();
    const size = Math.max(24, (vh / H) * bh);
    th.style.height = `${size}px`;
    th.style.top = `${Math.min((y / H) * bh, bh - size)}px`;
    bar.style.visibility = vh >= H - 2 ? 'hidden' : 'visible';
    const probe = (y + vh * 0.3) / H;
    const i = l.segs.findIndex((s) => probe >= s.a && probe < s.b);
    setActive((p) => (p === i ? p : i));
  }, [scroller, scrollTop, viewH, bottom]);

  useLayoutEffect(() => { measure(); }, [measure]);
  useEffect(() => { update(); }, [lay, update]);

  useEffect(() => {
    let raf = 0;
    let rafM = 0;
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; update(); }); };
    const remeasure = () => { if (!rafM) rafM = requestAnimationFrame(() => { rafM = 0; measure(); }); };
    const target: HTMLElement | Window = scroller ?? window;
    target.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', remeasure);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(remeasure) : null;
    const box = pages()[0]?.parentElement;
    if (box) ro?.observe(box);
    // the parts below (similar games, the thread) grow on their own
    ro?.observe(scroller ?? document.getElementById('root') ?? document.body);
    after.forEach((p) => { const el = p.el(); if (el) ro?.observe(el); });
    // the notebook's bar on a phone: the strip ends above it, whatever height its rows give it
    const nb = document.querySelector('[data-nb-bottom]');
    const roNb = nb && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onScroll) : null;
    if (nb) roNb?.observe(nb);
    const late = window.setTimeout(onScroll, 400);
    document.fonts?.ready.then(remeasure).catch(() => {});
    return () => {
      target.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', remeasure);
      ro?.disconnect();
      roNb?.disconnect();
      window.clearTimeout(late);
      cancelAnimationFrame(raf);
      cancelAnimationFrame(rafM);
    };
  }, [scroller, update, measure, pages, after]);

  // the browser's own scrollbar steps aside while this one is up (the page's width math gets told)
  useEffect(() => {
    const root = document.documentElement;
    if (scroller) { scroller.classList.add('nb-no-sb'); return () => scroller.classList.remove('nb-no-sb'); }
    root.classList.add('has-chapter-bar');
    window.dispatchEvent(new Event('resize'));
    return () => { root.classList.remove('has-chapter-bar'); window.dispatchEvent(new Event('resize')); };
  }, [scroller]);

  const goTo = (docY: number) => {
    const target = Math.max(0, docY - (scroller ? 8 : headH() + 8));
    const far = Math.abs(target - scrollTop()) > viewH() * 2;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    (scroller ?? window).scrollTo({ top: target, behavior: far || reduce ? 'instant' as ScrollBehavior : 'smooth' });
  };
  const fracAt = (clientY: number) => {
    const r = barRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientY - r.top) / r.height));
  };
  const segAt = (fr: number) => lay?.segs.findIndex((s) => fr >= s.a && fr < s.b) ?? -1;
  const showTip = (clientY: number) => {
    const tip = tipRef.current;
    const l = layRef.current;
    if (!tip || !l) return;
    const fr = fracAt(clientY);
    const s = l.segs[segAt(fr)];
    if (!s) { tip.hidden = true; return; }
    const bh = barRef.current!.clientHeight;
    const mark = l.marks.find((m) => Math.abs(m.f - fr) * bh < 5);
    tip.textContent = '';
    const name = document.createElement('span');
    name.textContent = s.label;
    tip.append(name);
    const sub = mark ? `· ${mark.label}` : s.sub;
    if (sub) { const x = document.createElement('span'); x.className = 'sub'; x.textContent = ` ${sub}`; tip.append(x); }
    tip.style.setProperty('--c', mark?.color ?? s.color ?? 'rgba(255,255,255,.5)');
    const r = barRef.current!.getBoundingClientRect();
    tip.style.top = `${Math.min(Math.max(clientY, r.top + 16), r.bottom - 16)}px`;
    tip.hidden = false;
  };

  // pointer: a press shows the name (touch), a move of more than 4px is a drag, a release without one goes to the
  // chapter / page under the finger
  const drag = useRef<{ y: number; moved: boolean } | null>(null);
  const touchHold = holdScrub && coarse; // touches go through the touch listeners below instead
  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if (touchHold && e.pointerType === 'touch') return;
    drag.current = { y: e.clientY, moved: false };
    if (e.pointerType !== 'mouse') showTip(e.clientY);
  };
  const onMove = (e: React.PointerEvent) => {
    showTip(e.clientY);
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.abs(e.clientY - d.y) > 4) {
      d.moved = true;
      barRef.current?.setPointerCapture(e.pointerId);
      barRef.current?.classList.add('dragging');
    }
    if (d.moved && layRef.current) {
      const H = layRef.current.H;
      (scroller ?? window).scrollTo({ top: fracAt(e.clientY) * H - viewH() / 2, behavior: 'instant' as ScrollBehavior });
    }
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    barRef.current?.classList.remove('dragging');
    if (e.pointerType !== 'mouse' && tipRef.current) tipRef.current.hidden = true;
    if (d && !d.moved && lay) {
      const s = lay.segs[segAt(fracAt(e.clientY))];
      if (s) goTo(s.goto);
    }
  };

  // holdScrub on touch: the bar lets the page pan (touch-action pan-y); held still for HOLD_MS it takes the finger –
  // from then on its touchmoves are cancelled, so the page stays and the bar drags
  const segAtRef = useRef(segAt); segAtRef.current = segAt;
  const fracAtRef = useRef(fracAt); fracAtRef.current = fracAt;
  const goToRef = useRef(goTo); goToRef.current = goTo;
  const tipFn = useRef(showTip); tipFn.current = showTip;
  const viewHRef = useRef(viewH); viewHRef.current = viewH;
  const stripRef = useRef<HTMLDivElement | null>(null);
  const [stripOn, setStripOn] = useState(false);
  const strip = touchHold && !!scroller; // own zoom: the finger's zone is a sticky strip INSIDE the game's scroller
  useEffect(() => {
    const el = strip ? stripRef.current : barRef.current;
    const bar = barRef.current;
    if (!touchHold || !el || !bar) return undefined;
    const HOLD_MS = 180;
    let st: { y: number; t: number; held: boolean; moved: boolean } | null = null;
    let timer = 0;
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 1) { st = null; return; }
      const y = e.touches[0].clientY;
      st = { y, t: performance.now(), held: false, moved: false };
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!st || st.moved) return;
        st.held = true;
        bar.classList.add('dragging');
        tipFn.current(st.y);
      }, HOLD_MS);
    };
    const move = (e: TouchEvent) => {
      if (!st) return;
      const y = e.touches[0].clientY;
      if (st.held) {
        if (e.cancelable) e.preventDefault(); // the page must not scroll under a drag of the bar
        tipFn.current(y);
        const L = layRef.current;
        if (L) (scroller ?? window).scrollTo({ top: fracAtRef.current(y) * L.H - viewHRef.current() / 2, behavior: 'instant' as ScrollBehavior });
        return;
      }
      if (Math.abs(y - st.y) > 6) { st.moved = true; window.clearTimeout(timer); } // a swipe: the page's, not ours
    };
    const end = (e: TouchEvent) => {
      window.clearTimeout(timer);
      const s0 = st;
      st = null;
      bar.classList.remove('dragging');
      if (tipRef.current) tipRef.current.hidden = true;
      if (!s0 || s0.moved || s0.held) return;
      const L = layRef.current;
      const y = e.changedTouches[0]?.clientY ?? s0.y;
      if (L) { const sg = L.segs[segAtRef.current(fracAtRef.current(y))]; if (sg) goToRef.current(sg.goto); } // a tap
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end, { passive: true });
    el.addEventListener('touchcancel', end, { passive: true });
    return () => {
      window.clearTimeout(timer);
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, [touchHold, scroller, lay, strip, stripOn]);

  if (!lay) return null;
  const w = coarse ? 6 : 10;
  // holdScrub with a game scroller (own zoom): a fixed element chains its scroll to the window, not to the scroller –
  // a swipe that started on the bar panned nothing. So on touch the bar only shows, and the finger's zone is an
  // invisible strip stuck to the scroller's right edge (sticky = in the scroller's scroll chain): a flick from it pans
  // the game with momentum, a hold-and-drag drags the bar, a tap goes there.
  const vw = scroller ? scroller.clientWidth : 0;
  const vh = scroller ? scroller.clientHeight : 0;
  const stripEl = strip && scroller ? createPortal(
    <div ref={(el) => { stripRef.current = el; setStripOn(!!el); }} data-chapter-touch="" aria-hidden style={{
      position: 'sticky', top: 0, bottom: 0, left: Math.max(0, vw - right - 20), width: 20, height: vh, marginTop: -vh,
      zIndex: 1089, touchAction: 'pan-y', WebkitTapHighlightColor: 'transparent',
    }} />, scroller) : null;
  const view = (
    <>
      <GlobalStyles styles={{
        'html.has-chapter-bar': { scrollbarWidth: 'none' },
        'html.has-chapter-bar::-webkit-scrollbar': { display: 'none' },
        '.nb-no-sb': { scrollbarWidth: 'none' },
        '.nb-no-sb::-webkit-scrollbar': { display: 'none' },
      }} />
      <Box ref={barRef} component="nav" aria-label="Chapters and pages" data-chapter-bar=""
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        onPointerLeave={() => { if (!drag.current && tipRef.current) tipRef.current.hidden = true; }}
        sx={{
          position: 'fixed', top: 0, right, bottom, width: w, zIndex: Z_BAR,
          bgcolor: 'rgba(255,255,255,0.05)', borderLeft: '1px solid rgba(255,255,255,0.08)',
          touchAction: touchHold ? 'pan-y' : 'none', userSelect: 'none', cursor: 'pointer', transition: 'width .15s ease',
          ...(strip && { pointerEvents: 'none' }), // the strip in the scroller takes the finger
          '&:hover, &.dragging': { width: coarse ? 14 : 16 },
          // a finger needs more than 6px to find it: an invisible margin to the left
          ...(coarse && !strip && { '&::before': { content: '""', position: 'absolute', top: 0, bottom: 0, left: -14, width: 14 } }),
          '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
        }}>
        {lay.segs.map((s, i) => (
          <Box key={i} sx={{
            position: 'absolute', left: 0, right: 0, top: `${s.a * 100}%`, height: `max(2px, ${(s.b - s.a) * 100}%)`,
            bgcolor: s.color ?? NEUTRAL, opacity: s.color ? (i === active ? 1 : 0.6) : (i === active ? 0.9 : 0.55),
            boxShadow: 'inset 0 -1px 0 rgba(18,18,18,0.75)', transition: 'opacity .15s ease', pointerEvents: 'none',
          }} />
        ))}
        {lay.seams.map((f, i) => (
          <Box key={`s${i}`} sx={{ position: 'absolute', left: 0, right: 0, top: `${f * 100}%`, height: '1px', bgcolor: 'rgba(18,18,18,0.6)', pointerEvents: 'none' }} />
        ))}
        {lay.marks.map((m, i) => (
          <Box key={`m${i}`} sx={{
            position: 'absolute', left: '50%', top: `${m.f * 100}%`, width: 4, height: 4, ml: '-2px', mt: '-2px', borderRadius: '50%',
            bgcolor: m.color, boxShadow: '0 0 0 1px rgba(0,0,0,0.65)', pointerEvents: 'none',
          }} />
        ))}
        <Box ref={thumbRef} sx={{
          position: 'absolute', left: '1px', right: '1px', border: '2px solid rgba(255,255,255,0.6)', borderRadius: '3px',
          bgcolor: 'rgba(255,255,255,0.08)', pointerEvents: 'none',
        }} />
      </Box>
      <Box ref={tipRef} hidden sx={{
        position: 'fixed', right: right + w + 12, transform: 'translateY(-50%)', zIndex: Z_BAR + 1, pointerEvents: 'none',
        px: 1.25, py: 0.6, borderRadius: '6px', bgcolor: '#2b2b2b', color: '#f2f2f2', fontSize: '0.88rem', fontWeight: 700, whiteSpace: 'nowrap',
        border: '1px solid rgba(255,255,255,0.14)', borderLeft: '4px solid var(--c)', boxShadow: '0 3px 12px rgba(0,0,0,0.5)',
        '&[hidden]': { display: 'none' }, '& .sub': { fontWeight: 500, color: 'rgba(255,255,255,0.6)' },
      }} />
    </>
  );
  return <>{view}{stripEl}</>;
}
