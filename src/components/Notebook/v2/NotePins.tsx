// notePins (game lab): the open build's notes as dots on one game page. Hover (mouse) – the note; tap – the note
// with Edit / Remove; drag – move it (a card's comment dot sits on the card's corner and does not move).

import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as RPointerEvent } from 'react';
import { Box, Button, ClickAwayListener, Popper, Typography } from '@mui/material';
import { activeRun, derive, dropIds, movePlace, useNb2 } from './store';
import { useNbHost } from './bridge';
import { Pin, askEdit, glowOf, pinPos, pinsOf, useFlash, usePinLook } from './pins';
import { useMkSignal } from '../../Markup/ask';
import Md from './Md';
import Aura from './Aura';
import Ping from './Ping';
import { AURA_CSS, PING_CSS, PIN_CSS } from './auraCfg';
import { useMk } from '../../Markup/store';

const FINE = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: fine)').matches;

export default function NotePins({ page }: { page: number }) {
  const host = useNbHost();
  const d = useNb2();
  const game = host?.game ?? '';
  const run = game ? activeRun(d, game) : null;
  const pins = useMemo(() => (run ? pinsOf(derive(d, run)).filter((p) => p.page === page) : []), [d, run, page]);
  const mk = useMkSignal();
  const layer = useRef<HTMLDivElement | null>(null);
  if (!run || !pins.length || mk.mode === 'markup') return <div ref={layer} />;
  return (
    <div ref={layer} data-lab="notePins" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 4 }}>
      <style>{PIN_CSS + AURA_CSS + PING_CSS}</style>
      {pins.map((p) => <Dot key={p.key} p={p} run={run} game={game} layer={layer} />)}
    </div>
  );
}

function Dot({ p, run, game, layer }: { p: Pin; run: string; game: string; layer: React.MutableRefObject<HTMLDivElement | null> }) {
  const look = usePinLook(game);
  const host = useNbHost();
  const el = useRef<HTMLDivElement | null>(null);
  // off screen: no glow at all (its layers and sparks would keep the compositor busy for nothing)
  const [seen, setSeen] = useState(false);
  const holder = useRef<HTMLDivElement | null>(null); // (watch the stable holder, not the dot: it may remount)
  useEffect(() => {
    const t = holder.current;
    if (!t || typeof IntersectionObserver === 'undefined') { setSeen(true); return undefined; }
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { rootMargin: '200px' });
    io.observe(t);
    return () => io.disconnect();
  }, []);
  const [hover, setHover] = useState(false);
  const [open, setOpen] = useState(false);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const fl = useFlash();
  const flash = fl?.key === p.key && Date.now() - fl.n < 3500 ? fl.n : 0;
  const down = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  const at = (e: RPointerEvent) => {
    const r = layer.current?.getBoundingClientRect();
    if (!r || !r.width || !r.height) return null;
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const onDown = (e: RPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    down.current = { x: e.clientX, y: e.clientY, moved: false };
    if (!p.fixed) e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: RPointerEvent<HTMLDivElement>) => {
    const s = down.current;
    if (!s || p.fixed) return;
    if (!s.moved && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 5) return;
    s.moved = true;
    setOpen(false);
    const a = at(e);
    if (a) setDrag(a);
  };
  const onUp = (e: RPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const s = down.current;
    down.current = null;
    if (s?.moved && drag) { movePlace(run, p.ids, pinPos(p, drag.x, drag.y)); setDrag(null); return; }
    setDrag(null);
    if (s) setOpen((o) => !o);
  };

  const x = drag?.x ?? p.x;
  const y = drag?.y ?? p.y;
  const size = look.size;
  const mkLook = useMk().look;
  const g = glowOf(look, mkLook);
  const glow = { ['--g8' as string]: `${g}cc`, ['--g6' as string]: `${g}99`, ['--g5' as string]: `${g}80`, ['--g3' as string]: `${g}4d`, ['--g0' as string]: `${g}00` };
  const card = (
    <Box sx={{ maxWidth: 320, maxHeight: 280, overflowY: 'auto', p: 1.25, bgcolor: '#23262b', color: '#eee', borderRadius: '10px', border: `1px solid ${look.color}66`, boxShadow: '0 8px 24px rgba(0,0,0,.6)' }}>
      {p.title && <Typography sx={{ fontSize: 12.5, fontWeight: 700, color: look.color, mb: 0.25 }}>{p.title}</Typography>}
      <Typography component="div" sx={{ fontSize: 14, lineHeight: 1.4, overflowWrap: 'anywhere' }}><Md text={p.text} /></Typography>
      {open && (
        <Box sx={{ display: 'flex', gap: 0.75, mt: 1, alignItems: 'center' }}>
          <Button size="small" variant="outlined" color="inherit" onClick={() => { setOpen(false); askEdit(p.key); host?.open(); }} sx={{ textTransform: 'none', py: 0.25, minWidth: 0 }}>Edit</Button>
          {!p.fixed && (
            <Button size="small" color="error" onClick={() => { setOpen(false); const ids = dropIds(run, p.ids); host?.toast?.('Note removed', () => dropIds(run, ids)); }} sx={{ textTransform: 'none', py: 0.25, minWidth: 0 }}>Remove</Button>
          )}
          {!p.fixed && <Typography sx={{ fontSize: 11.5, opacity: 0.55, ml: 'auto' }}>drag the dot to move it</Typography>}
        </Box>
      )}
    </Box>
  );
  return (
    <>
      <div ref={holder} className="nb-pin-at" style={{ left: `${x * 100}%`, top: `${y * 100}%`, ['--s' as string]: `${size}px`, ...glow }}>
      {look.aura === 'aura' && !drag && seen && <Aura size={size} color={g} cfg={look.cfg} />}
      {!drag && <Ping size={size} color={g} cfg={look.ping} seen={seen} flash={flash} quiet={look.aura !== 'ping'} />}
      <div ref={el} role="button" className="nb-pin" aria-label={p.title ? `Comment on ${p.title}` : 'Your note'}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { down.current = null; setDrag(null); }}
        onClick={(e) => e.stopPropagation()}
        onPointerEnter={() => FINE && setHover(true)} onPointerLeave={() => setHover(false)}
        style={{
          width: size, height: size, transform: `translate(-50%, -50%) scale(${drag ? 1.3 : 1})`,
          // contrast ring: white, a thin dark line outside it, a soft shadow – seen on any page
          borderRadius: '50%', background: look.color, border: look.ping.ring ? `${look.ping.ring}px solid #fff` : 'none',
          boxShadow: `0 0 0 ${look.ping.edge}px rgba(0,0,0,${look.ping.edgeAlpha}), 0 1px ${Math.round(2 + look.ping.shadow * 5)}px rgba(0,0,0,${look.ping.shadow})`,
          pointerEvents: 'auto', touchAction: p.fixed ? 'manipulation' : 'none', cursor: p.fixed ? 'pointer' : drag ? 'grabbing' : 'grab',
          transition: drag ? 'none' : 'transform .12s, opacity .12s',
        }} />
      </div>
      <Popper open={(hover || open) && !drag && !!el.current} anchorEl={el.current} placement="right-start" sx={{ zIndex: 1350 }}
        modifiers={[{ name: 'offset', options: { offset: [0, 10] } }, { name: 'flip', options: { fallbackPlacements: ['left-start', 'bottom', 'top'] } }, { name: 'preventOverflow', options: { padding: 8 } }]}>
        {open ? <ClickAwayListener onClickAway={() => setOpen(false)}><div>{card}</div></ClickAwayListener> : card}
      </Popper>
    </>
  );
}
