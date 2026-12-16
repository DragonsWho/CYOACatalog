// The cards of one page, drawn over it (inside StaticPage's box, in % of the page).
// Play: a tap takes the card into the notebook, a second tap takes it back out; a card that can be taken several
// times gets a − ×2 + pill; a long press / right click opens its popover. A card of a "pick one" group replaces the
// one taken before. A card whose requirement is unmet (or whose group is full) is grey and a tap does nothing (the
// requirement is written on the card); a player who set "take anyway" takes it. Outlines and picks wear the game's colour. Markup mode: every frame is on show with its name, price, group and rules written on its top
// edge, a tap opens the "Fix this card" sheet; every group has a chip at its heading (a hand-made one: over its
// first card) that opens the group's sheet. While a sheet asks to point at cards, a tap only marks them.
// Inside the phone's own zoom a double tap zooms the page: there a tap waits a moment for a second one (cardDtap).

import { CSSProperties, MouseEvent as RMouseEvent, PointerEvent as RPointerEvent, ReactNode, useEffect, useRef } from 'react';
import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';
import CheckIcon from '@mui/icons-material/Check';
import { useGameLab } from '../GameLab/flags';
import { pageZoomed } from '../../utils/pageZoomed';
import { CardView, givesIn, MkCard, MkRule, pickText, priceText, ruleLine, rulesOf, upName, upsText, viewCard } from './model';
import { dropTake, dropUp, paidWith, switchPay, takeCard, takeUp, upNext, upsOwned } from './play';
import { cardLook, mkUi, useMk } from './store';
import { CardStyle, styleCss } from './looks';
import { GroupIcon, RuleIcon, hasRuleIcon } from './ui';

const HOLD_MS = 480;
const DTAP_MS = 340; // a bit over the own zoom's double-tap window (330)
const DTAP_PX = 40;

export default function CardLayer({ page }: { page: number }) {
  const mk = useMk();
  const gl = useGameLab();
  const hold = useRef<{ t: number; x: number; y: number; fired: boolean } | null>(null);
  const touch = useRef(false);
  const wait = useRef<(() => void) | null>(null); // a tap held back: call = do it now
  const p = mk.manifest?.pages[page];
  if (!mk.ready || !mk.game || !p) return null;
  const game = mk.game;
  const cards = mk.byPage[page] ?? [];
  const { prefs, ui } = mk;
  const markup = ui.mode === 'markup';
  const pointing = !!ui.point;
  const floats = gl('ptsFloat');
  const swap = gl('grpSwap');
  const looks = gl('cardStyles');
  const shapes = gl('cardShapes');
  const pickLook = looks ? cardLook(prefs, mk.gstyle, 'pick') : null;
  const offLook = looks ? cardLook(prefs, mk.gstyle, 'off') : null;
  const pickCss = pickLook ? styleCss(pickLook, mk.look) : null;
  const offCss = offLook ? styleCss(offLook, mk.look) : null;
  // byTrust: until people have checked this game's markup (every shared edit looked at), rules never dim
  const rulesLook = prefs.byTrust && prefs.rules === 'dim' && !mk.checked ? 'badge' : prefs.rules;

  const pop = (c: MkCard, x: number, y: number) => mkUi({ pop: { id: c.id, x, y } });
  // does something stand in the way of one more take (a full "one of" group does not, while a new pick replaces the old)
  const stuck = (v: CardView) => (swap ? v.hard : v.state !== 'ok');
  const take = (c: MkCard, v: CardView, x: number, y: number) => {
    if (prefs.unmet !== 'take' && stuck(v)) return false;
    takeCard(game, c, v, { at: { x, y }, floats, swap });
    return true;
  };
  const tap = (c: MkCard, x: number, y: number) => {
    if (ui.point) {
      const ids = ui.point.one ? [c.id] : ui.point.ids.includes(c.id) ? ui.point.ids.filter((i) => i !== c.id) : [...ui.point.ids, c.id];
      mkUi({ point: { ...ui.point, ids } });
      return;
    }
    if (markup) { mkUi({ fix: c.id, pop: null }); return; }
    const t = mk.taken.get(c.id);
    if (t) dropTake(game, c, t, { all: true, at: { x, y }, floats });
    else if (!take(c, viewCard(c, mk.ctx), x, y)) return;
    if (ui.pop) mkUi({ pop: null });
  };

  const clear = () => { if (hold.current) { window.clearTimeout(hold.current.t); } };
  const onDown = (e: RPointerEvent, c: MkCard) => {
    touch.current = e.pointerType === 'touch';
    if (e.pointerType === 'mouse' || pointing || markup) return;
    clear();
    const { clientX: x, clientY: y } = e;
    const t = window.setTimeout(() => {
      if (!hold.current) return;
      hold.current.fired = true;
      try { navigator.vibrate?.(12); } catch { /* no haptics */ }
      pop(c, x, y);
    }, HOLD_MS);
    hold.current = { t, x, y, fired: false };
  };
  const onMove = (e: RPointerEvent) => {
    const h = hold.current;
    if (h && !h.fired && Math.hypot(e.clientX - h.x, e.clientY - h.y) > 10) { clear(); hold.current = null; }
  };
  const onUp = () => { clear(); };
  const onClick = (e: RMouseEvent, c: MkCard) => {
    const fired = hold.current?.fired;
    hold.current = null;
    if (fired) return; // the long press already answered
    const { clientX: x, clientY: y } = e;
    const el = e.currentTarget as HTMLElement;
    if (!touch.current || !gl('cardDtap') || !el.closest('[data-lab="ownZoom"]') || pageZoomed()) { tap(c, x, y); return; } // page zoomed: own zoom is off
    // own zoom: the second tap of a double tap never clicks (the zoom eats it), so the first must wait for it
    wait.current?.();
    el.classList.add('mk-wait');
    const end = () => { window.clearTimeout(t); document.removeEventListener('touchstart', next, true); el.classList.remove('mk-wait'); wait.current = null; };
    const go = () => { end(); tap(c, x, y); };
    const next = (ev: TouchEvent) => {
      const pt = ev.touches[0];
      if (ev.touches.length === 1 && pt && Math.hypot(pt.clientX - x, pt.clientY - y) < DTAP_PX) end(); // a double tap: the zoom's
      else go(); // another place: this tap stands
    };
    const t = window.setTimeout(go, DTAP_MS);
    document.addEventListener('touchstart', next, true);
    wait.current = go;
  };
  const onMenu = (e: RMouseEvent, c: MkCard) => {
    e.preventDefault();
    if (pointing) return;
    if (markup) mkUi({ fix: c.id, pop: null }); else pop(c, e.clientX, e.clientY);
  };

  const cn = (i: string) => mk.byId.get(i)?.n || '?';
  const gn = (i: string) => mk.ctx.groups.get(i)?.n || 'group';
  const line = (r: MkRule, c?: MkCard) => ruleLine(r, cn, gn, !!c && givesIn(c.c, r.unit));
  // a group's chip stands at its heading; a hand-made group has none – over its first card then
  const chips = !markup || pointing ? [] : mk.groups.flatMap((g) => {
    if (g.gone) return [];
    const first = g.b ? null : mk.byId.get(g.cards[0]);
    const at = g.b ? (g.page === page ? { x: g.b[0], y: g.b[1], up: false } : null) : first?.page === page ? { x: first.b[0], y: first.b[1], up: true } : null;
    return at ? [{ g, at }] : [];
  });
  const open = ui.grp?.cards;
  // play: a group with a limit shows how much of it is used, at its heading (grpLeft)
  const left = markup || pointing || !gl('grpLeft') ? [] : mk.groups.flatMap((g) => {
    const max = mk.ctx.max.get(g.id) ?? g.max;
    if (g.gone || max <= 0 || !g.b || g.page !== page) return [];
    return [{ g, n: mk.ctx.inGroup.get(g.id) ?? 0, max }];
  });

  // Text mode (StaticPage data-sv-plain): the recognised text covers the page above this layer, so the picked
  // cards' look is drawn once more over it – no taps there, the text stays selectable and the cards tappable
  const top: ReactNode[] = [];

  return (
    <>
    <div data-mk-layer={page} className={`mk-layer mk-f-${prefs.frames}${markup ? ' mk-markup' : ''}${pointing ? ' mk-pointing' : ''}`} style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 3, ['--mk' as string]: mk.look }}>
      {cards.map((c) => {
        if (c.gone && !markup) return null;
        const t = mk.taken.get(c.id);
        const v = viewCard(c, mk.ctx);
        const gs = c.gs.flatMap((i) => mk.ctx.groups.get(i) ?? []);
        const sel = ui.fix === c.id || ui.pop?.id === c.id;
        const pointed = ui.point?.ids.includes(c.id);
        const st: CSSProperties = {
          left: `${(c.b[0] / p.w) * 100}%`, top: `${(c.b[1] / p.h) * 100}%`,
          width: `${((c.b[2] - c.b[0]) / p.w) * 100}%`, height: `${((c.b[3] - c.b[1]) / p.h) * 100}%`,
        };
        const cls = ['mk-c'];
        let wear: CardStyle | null = null; // the look this card wears now (picked / does not fit), lab cardStyles
        if (markup) cls.push(c.gone ? 'mk-gone' : c.from === 'mine' ? 'mk-mine' : c.edited.length ? 'mk-edited' : 'mk-auto');
        else if (t && pickCss) { cls.push('mk-pk'); Object.assign(st, pickCss); wear = pickLook; }
        else if (t) cls.push(`mk-p-${prefs.picked}`);
        else if (prefs.unmet === 'lock' && !pointing && stuck(v) && offCss) { cls.push('mk-off', 'mk-off2'); Object.assign(st, offCss); wear = offLook; }
        else if (prefs.unmet === 'lock' && !pointing && stuck(v)) cls.push('mk-off');
        // a polygon card (cardShapes): only the inside takes taps and wears the look; the line is drawn by the svg
        const poly = shapes && c.sh && c.sh.length >= 3 ? c.sh : null;
        if (poly && !markup) { st.clipPath = `polygon(${poly.map(([x, y]) => `${x}% ${y}%`).join(',')})`; cls.push('mk-shp'); }
        else if (rulesLook === 'dim' && v.state !== 'ok') cls.push('mk-dim');
        if (sel) cls.push('mk-sel');
        const real = gs.find((g) => !g.tag) ?? gs[0]; // its colour: a group's, a tag's only when it has nothing else
        if (markup && real) { cls.push('mk-ing'); (st as Record<string, string>)['--g'] = real.col; }
        if (open && !pointing) cls.push(open.includes(c.id) ? 'mk-open' : 'mk-out');
        if (pointed) cls.push('mk-pointed');
        const all = rulesOf(c, mk.ctx.groups).map((x) => x.r); // its own rules and its groups'
        const kinds = [...new Set(all.map((r) => r.k))].filter(hasRuleIcon);
        const lims = v.grps.filter((x) => x.max > 0); // its groups with a limit: the badge shows the tightest
        const lim = lims.find((x) => x.over) ?? lims.find((x) => x.full) ?? lims[0] ?? null;
        const badge = !markup && !pointing && rulesLook !== 'off' && (kinds.length > 0 || !!lim);
        const many = c.takes !== 1;
        const full = !!t && c.takes > 0 && t.times >= c.takes;
        // a card with upgrades: its pill counts levels – the card is level 1 – not takes (more takes: its popover)
        const ups = c.ups?.length ? c.ups : null;
        const own = ups ? upsOwned(t) : 0;
        const nextUp = ups && t ? upNext(t) : -1;
        const pill = many || !!ups;
        if (!markup && !pointing && (t || sel)) {
          top.push(
            <div key={c.id} className={cls.join(' ')} style={{ ...st, pointerEvents: 'none', cursor: 'default' }}>
              {t && !pill && (pickCss ? prefs.chk : prefs.picked === 'check') && <span className="mk-check"><CheckIcon /></span>}
            </div>,
          );
        }
        return (
          <div
            key={c.id} data-mk-card={c.id} className={cls.join(' ')} style={st}
            onPointerDown={(e) => onDown(e, c)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
            onClick={(e) => onClick(e, c)} onContextMenu={(e) => onMenu(e, c)}
          >
            {ui.flash?.id === c.id && <span key={ui.flash.n} className="mk-flash" />}
            {poly && (
              <svg className="mk-poly" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
                <polygon points={poly.map(([x, y]) => `${x},${y}`).join(' ')}
                  style={wear && wear.bw > 0 ? { stroke: wear.bc === 'game' ? mk.look : wear.bc, strokeWidth: wear.bw * 2, strokeDasharray: wear.bs === 'dashed' ? '8 5' : wear.bs === 'dotted' ? '2 4' : undefined } : undefined} />
              </svg>
            )}
            {badge && (
              <span className={`mk-badge mk-b-${t ? (lim?.over ? 'clash' : 'ok') : v.state}`} title={[...v.why, ...lims.map((x) => `${x.g.n || 'Group'}: ${pickText(x.g, x.max)}`), ...all.map((r) => line(r, c))].join('\n')}>
                {lim && <><GroupIcon max={lim.max} />{lim.max > 1 && <b>{lim.taken}/{lim.max}</b>}</>}
                {kinds.map((k) => <RuleIcon key={k} k={k} />)}
              </span>
            )}
            {!markup && t && ups && (
              <Stepper>
                <button type="button" aria-label={own ? 'Remove the last upgrade' : 'One less'} onClick={(e) => { e.stopPropagation(); const at = { x: e.clientX, y: e.clientY }; if (own) dropUp(game, c, t, { at, floats }); else dropTake(game, c, t, { at, floats }); }}><RemoveIcon /></button>
                <b title={ups.map((u, i) => `${t.up?.[i]?.length ? '✓' : '·'} ${upName(u, i)} ${priceText(u.c)}`).join('\n')}>Lv {own + 1}/{ups.length + 1}</b>
                <button type="button" aria-label={nextUp < ups.length ? `Upgrade: ${upName(ups[nextUp], nextUp)} ${priceText(ups[nextUp].c)}` : 'All upgrades taken'} disabled={nextUp >= ups.length} onClick={(e) => { e.stopPropagation(); takeUp(game, c, t, { at: { x: e.clientX, y: e.clientY }, floats }); }}><AddIcon /></button>
              </Stepper>
            )}
            {!markup && t && many && !ups && (
              <Stepper>
                <button type="button" aria-label="One less" onClick={(e) => { e.stopPropagation(); dropTake(game, c, t, { at: { x: e.clientX, y: e.clientY }, floats }); }}><RemoveIcon /></button>
                <b>×{t.times}</b>
                <button type="button" aria-label="One more" disabled={full || (prefs.unmet === 'lock' && stuck(v))} onClick={(e) => { e.stopPropagation(); take(c, v, e.clientX, e.clientY); }}><AddIcon /></button>
              </Stepper>
            )}
            {!markup && t && v.pays.length > 1 && gl('altPrice') && (() => {
              const at = paidWith(game, c);
              const next = v.pays[(at + 1) % v.pays.length];
              return (
                <Stepper pay>
                  <button type="button" aria-label={`Pay with ${priceText(next)} instead`} title={`Paid with ${priceText(v.pays[at])} – tap: ${priceText(next)}`}
                    onClick={(e) => { e.stopPropagation(); switchPay(game, c, { at: { x: e.clientX, y: e.clientY }, floats }); }}>
                    ⇄ {priceText(v.pays[at])}
                  </button>
                </Stepper>
              );
            })()}
            {!markup && t && !pill && (pickCss ? prefs.chk : prefs.picked === 'check') && <span className="mk-check"><CheckIcon /></span>}
            {markup && (
              <span className="mk-head">
                <b>{c.n || 'unnamed'}</b>
                {!c.gone && <i className={c.c.some((x) => x[0] > 0) && !c.c.some((x) => x[0] < 0) ? 'mk-gain' : undefined}>{priceText(c.c)}</i>}
                {!c.gone && many && <i className="mk-x">{c.takes ? `×${c.takes}` : '×∞'}</i>}
                {!c.gone && ups && <span className="mk-rule">Levels: {upsText(ups)}</span>}
                {!c.gone && gs.map((g) => <span key={g.id} className="mk-grp" style={{ color: g.col }}><GroupIcon max={g.max} size={12} /> {g.n || 'unnamed group'}{g.max ? ` · ${pickText(g)}` : ''}</span>)}
                {!c.gone && c.rules.map((r) => <span key={r.id} className="mk-rule"><RuleIcon k={r.k} size={12} /> {line(r, c)}</span>)}
              </span>
            )}
            {pointed && <span className="mk-check mk-check-pt"><CheckIcon /></span>}
          </div>
        );
      })}
      {left.map(({ g, n, max }) => (
        <span key={g.id} className={`mk-left${n > max ? ' mk-left-over' : n >= max ? ' mk-left-full' : ''}`}
          title={`${g.n || 'Group'}: ${n} of ${max} taken`}
          style={{ left: `${(Math.min(g.b![2], p.w * 0.86) / p.w) * 100}%`, top: `${(((g.b![1] + g.b![3]) / 2) / p.h) * 100}%` }}>
          {n === max ? <CheckIcon /> : <GroupIcon max={max} size={12} />}<b>{n}/{max}</b>
        </span>
      ))}
      {chips.map(({ g, at }) => (
        <button
          key={g.id} type="button" data-mk-group={g.id} className={`mk-g${at.up ? ' mk-g-up' : ''}${ui.grp?.id === g.id ? ' mk-g-on' : ''}`}
          style={{ left: `${Math.min(60, (at.x / p.w) * 100)}%`, top: `${(at.y / p.h) * 100}%`, maxWidth: `${100 - Math.min(60, (at.x / p.w) * 100)}%`, ['--g' as string]: g.col }}
          onClick={() => mkUi({ grp: { id: g.id, cards: g.cards }, fix: null, pop: null })}
          title={(g.rules ?? []).length ? `For every card here: ${(g.rules ?? []).map((r) => line(r)).join('; ')}` : undefined}
        >
          <GroupIcon max={g.max} size={14} /><b>{g.tag ? '# ' : ''}{g.n || 'unnamed group'}</b><i>{g.tag ? 'tag' : pickText(g)} · {g.cards.length}</i>
          {[...new Set((g.rules ?? []).map((r) => r.k))].filter(hasRuleIcon).map((k) => <RuleIcon key={k} k={k} size={13} />)}
        </button>
      ))}
    </div>
    {top.length > 0 && (
      <div className="mk-layer mk-top" aria-hidden style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 5, ['--mk' as string]: mk.look }}>{top}</div>
    )}
    </>
  );
}

// − ×2 + on a card: its own taps, not the card's (no toggle, no long press), and not the page's double-tap zoom
function Stepper({ children, pay }: { children: ReactNode; pay?: boolean }) {
  const el = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    const n = el.current;
    if (!n) return undefined;
    const stop = (e: Event) => e.stopPropagation();
    // native listeners: the zoom listens on an ancestor directly, React's stopPropagation is too late for it
    n.addEventListener('touchstart', stop, { passive: true });
    n.addEventListener('touchend', stop, { passive: true });
    return () => { n.removeEventListener('touchstart', stop); n.removeEventListener('touchend', stop); };
  }, []);
  return <span ref={el} className={pay ? 'mk-step mk-pay' : 'mk-step'} onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>{children}</span>;
}
