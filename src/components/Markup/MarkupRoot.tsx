// Everything of the markup that floats over the game page: the card layers' styles, the numbers rising over the
// points, a card's popover, the "Fix this card" sheet, the group's sheet, the frame editor, the markup mode's bar, the look settings,
// the list of edits, and the offer to fix a card after the player corrected its line in the build. One per game
// page; the card layers themselves sit inside the pages (CardLayer) and read the same store.

import { ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, ButtonBase, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ChatBubbleOutline from '@mui/icons-material/ChatBubbleOutline';
import CloseIcon from '@mui/icons-material/Close';
import EditOutlined from '@mui/icons-material/EditOutlined';
import CurrencyExchange from '@mui/icons-material/CurrencyExchange';
import HistoryIcon from '@mui/icons-material/History';
import NorthEast from '@mui/icons-material/NorthEast';
import PlaceOutlined from '@mui/icons-material/PlaceOutlined';
import RemoveIcon from '@mui/icons-material/Remove';
import StyleOutlined from '@mui/icons-material/StyleOutlined';
import ThumbDownOutlined from '@mui/icons-material/ThumbDownOutlined';
import ThumbUpOutlined from '@mui/icons-material/ThumbUpOutlined';
import TuneOutlined from '@mui/icons-material/TuneOutlined';
import UndoIcon from '@mui/icons-material/Undo';
import { AuthContext } from '../../pocketbase/pocketbase';
import LookPicker from './LookPicker';
import { useGameLab } from '../GameLab/flags';
import { nbHost } from '../Notebook/v2/bridge';
import { BAR_BG, FG, MENU_BG, PANEL_BD, PANEL_BG, Z } from '../Notebook/v2/look';
import { EditEv, PickEv, useNb2 } from '../Notebook/v2/store';
import type { BundleManifest } from '../StaticViewer/bundle';
import { mkSignal, onMkAsk } from './ask';
import FixSheet from './FixSheet';
import { Floats } from './floats';
import FrameEditor from './FrameEditor';
import GroupSheet from './GroupSheet';
import { givesIn, MkCard, MkOp, Price, isSwap, mkId, opText, pickText, priceText, ruleLine, rulesOf, samePrice, upName, upsText, viewCard } from './model';
import { PageCut } from './PageCanvas';
import { cursOf, dropTake, dropUp, priceOf, reprice, sameCosts, stateOf, takeCard, takeUp, takenOf, upNext, upTop } from './play';
import { MkPrefs, SendWait, mkBefore, mkClose, mkEdit, mkFlush, mkLoggedIn, mkOpen, mkLentFrom, mkQueued, mkResend, mkSetBuild, mkSetPrefs, mkState, mkSyncFrom, mkUi, mkUndo, mkVoted, useMk } from './store';
import { Level, SrvCard, SrvGroup, SrvNote, SrvRow, SrvState, decideEdit, fetchFeed, fetchPages, myLevel, srvTime, voteEdit, withdrawEdit } from './sync';
import { ACCENT, BAD, Btn, DIM, GroupIcon, INFO, Label, OK, RuleIcon, Seg, Tag, Tick, WARN } from './ui';
import MkSafe from './Safe';
import UnitSwap from './UnitSwap';

// a plain value goes before each color-mix(): browsers without it (Safari < 16.2) keep the plain one
const CSS = `
.mk-c{container-type:inline-size;position:absolute;box-sizing:border-box;border-radius:6px;pointer-events:auto;cursor:pointer;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;outline-offset:-2px;transition:background-color .12s}
.mk-f-always .mk-c{outline:1.5px solid rgba(255,255,255,.5);outline:1.5px solid color-mix(in srgb,var(--mk,#fff) 50%,transparent);box-shadow:inset 0 0 0 3.5px rgba(0,0,0,.28)}
@media (hover:hover){.mk-f-touch .mk-c:hover{outline:2px solid var(--mk,#fff);box-shadow:inset 0 0 0 4px rgba(0,0,0,.32)}}
.mk-f-touch .mk-c:active,.mk-c.mk-wait{outline:2px solid var(--mk,#fff);box-shadow:inset 0 0 0 4px rgba(0,0,0,.32)}
.mk-layer .mk-c.mk-p-outline{outline:3px solid var(--mk);outline-offset:-3px;box-shadow:inset 0 0 0 5px rgba(0,0,0,.4)}
.mk-layer .mk-c.mk-p-tint{outline:2px solid var(--mk);background:rgba(255,255,255,.22);background:color-mix(in srgb,var(--mk) 24%,transparent);box-shadow:none}
.mk-layer .mk-c.mk-p-check{outline:1.5px solid var(--mk);box-shadow:none}
.mk-check{position:absolute;top:4px;right:4px;width:22px;height:22px;border-radius:11px;background:var(--mk,#64b5f6);color:#111;display:flex;align-items:center;justify-content:center;pointer-events:none;box-shadow:0 1px 4px rgba(0,0,0,.5)}
.mk-check svg{font-size:16px}
.mk-step{position:absolute;top:4px;right:4px;display:flex;align-items:center;height:28px;border-radius:14px;background:rgba(14,14,14,.92);border:1px solid var(--mk);color:#fff;box-shadow:0 2px 8px rgba(0,0,0,.5);cursor:default}
.mk-step b{font:800 13px/1 system-ui,sans-serif;color:var(--mk);min-width:24px;text-align:center}
.mk-step button{all:unset;width:30px;height:28px;display:flex;align-items:center;justify-content:center;cursor:pointer;border-radius:14px;touch-action:manipulation}
.mk-step button:active{background:rgba(255,255,255,.18)}
.mk-step button:disabled{opacity:.3;cursor:default}
.mk-pay{top:auto;right:auto;bottom:4px;left:4px}
.mk-pay button{width:auto;padding:0 10px;font:700 12px/1 system-ui,sans-serif;color:var(--mk);white-space:nowrap}
.mk-step svg{font-size:17px}
.mk-layer .mk-c.mk-dim{background:rgba(8,8,10,.58)}
.mk-layer .mk-c.mk-off{-webkit-backdrop-filter:grayscale(1) brightness(.8);backdrop-filter:grayscale(1) brightness(.8);background:rgba(110,110,110,.12);cursor:default}
@media (hover:hover){.mk-f-touch .mk-c.mk-off:hover{outline:none;box-shadow:none}}
.mk-f-touch .mk-c.mk-off:active{outline:none;box-shadow:none}
.mk-badge{position:absolute;top:3px;left:3px;display:flex;align-items:center;gap:.15em;font-size:11px;font-size:clamp(8px,7cqw,13px);height:1.55em;padding:0 .36em;border-radius:.45em;background:rgba(14,14,14,.86);color:#cfcfcf;pointer-events:none}
.mk-badge svg{vertical-align:0;font-size:1em}
.mk-badge.mk-b-unmet{background:#ffa726;color:#111}
.mk-badge.mk-b-clash{background:#ef5350;color:#fff}
.mk-markup .mk-c{box-shadow:inset 0 0 0 3.5px rgba(0,0,0,.3)}
.mk-markup .mk-c.mk-auto{outline:1.5px dashed rgba(255,255,255,.85)}
.mk-markup .mk-c.mk-edited{outline:2px solid #ffa726}
.mk-markup .mk-c.mk-mine{outline:2px solid #81c784}
.mk-markup .mk-c.mk-gone{outline:1.5px dashed #ef5350;background:repeating-linear-gradient(45deg,rgba(239,83,80,.18) 0 8px,transparent 8px 16px)}
@media (hover:hover){.mk-markup .mk-c:hover{background:rgba(255,255,255,.08)}}
.mk-head{position:absolute;left:0;right:0;top:0;display:flex;flex-wrap:wrap;align-items:baseline;gap:0 7px;padding:2px 6px 3px;max-height:68px;overflow:hidden;background:rgba(12,12,14,.88);color:#f0f0f0;font:600 11.5px/16px system-ui,sans-serif;border-radius:5px 5px 0 0;border-bottom:1px solid rgba(255,255,255,.16);pointer-events:none}
.mk-head b{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.mk-head i{font-style:normal;font-weight:800;white-space:nowrap;color:#4fc3f7}
.mk-head i.mk-gain{color:#81c784}
.mk-head i.mk-x{color:#cfcfcf;font-weight:700}
.mk-head .mk-rule{flex-basis:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#b9c2c9;font-weight:500}
.mk-head .mk-grp{flex-basis:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--g);font-weight:700}
.mk-markup .mk-c.mk-ing{box-shadow:inset 4px 0 0 var(--g),inset 0 0 0 3.5px rgba(0,0,0,.3)}
.mk-layer .mk-c.mk-open{outline:3px solid var(--g,#fff);background:rgba(255,255,255,.14);background:color-mix(in srgb,var(--g,#fff) 16%,transparent)}
.mk-layer .mk-c.mk-out{opacity:.5}
.mk-g{all:unset;position:absolute;z-index:2;box-sizing:border-box;display:flex;align-items:center;gap:5px;height:24px;padding:0 8px 0 6px;border-radius:7px;background:rgba(12,12,14,.92);border:1.5px solid var(--g);color:var(--g);font:700 12px/1 system-ui,sans-serif;white-space:nowrap;max-width:72%;cursor:pointer;pointer-events:auto;box-shadow:0 2px 8px rgba(0,0,0,.5);-webkit-tap-highlight-color:transparent}
.mk-g b{overflow:hidden;text-overflow:ellipsis;color:#fff}
.mk-g i{font-style:normal;font-weight:600;flex-shrink:0}
.mk-g svg{vertical-align:0;flex-shrink:0}
.mk-g.mk-g-up{transform:translateY(calc(-100% - 3px))}
@media (max-width:600px){.mk-head .mk-grp{display:none}.mk-g{height:22px;font-size:11px}}
.mk-g.mk-g-on,.mk-g.mk-g-on b{background:var(--g);color:#111}
@media (hover:hover){.mk-g:hover{background:#000}.mk-g.mk-g-on:hover{background:var(--g)}}
.mk-badge b{font:800 .85em/1 system-ui,sans-serif;margin-right:.08em}
.mk-edited .mk-head{border-bottom-color:#ffa726}
.mk-mine .mk-head{border-bottom-color:#81c784}
.mk-gone .mk-head b{text-decoration:line-through;color:#ef9a9a}
.mk-layer .mk-c.mk-sel{outline:3px solid #fff;box-shadow:0 0 0 2px rgba(0,0,0,.6),0 0 14px rgba(255,255,255,.45);z-index:1}
.mk-pointing .mk-c{outline:1.5px dashed rgba(100,181,246,.9);box-shadow:none}
.mk-layer .mk-c.mk-pointed{outline:3px solid #64b5f6;background:rgba(100,181,246,.24)}
.mk-check.mk-check-pt{background:#64b5f6}
.mk-layer .mk-c.mk-off2{cursor:default}
.mk-poly{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none}
.mk-poly polygon{fill:none;stroke:transparent;stroke-width:3px;vector-effect:non-scaling-stroke;stroke-linejoin:round}
.mk-f-always .mk-shp .mk-poly polygon{stroke:rgba(255,255,255,.55)}
@media (hover:hover){.mk-f-touch .mk-shp:hover .mk-poly polygon{stroke:var(--mk,#fff)}}
.mk-markup .mk-poly polygon{stroke:#ffb300;stroke-dasharray:6 4}
.mk-left{position:absolute;z-index:2;transform:translate(6px,-50%);display:flex;align-items:center;gap:3px;height:20px;padding:0 7px 0 5px;border-radius:10px;background:rgba(12,12,14,.86);color:#e0e0e0;border:1px solid rgba(255,255,255,.25);font:700 11.5px/1 system-ui,sans-serif;white-space:nowrap;pointer-events:none;box-shadow:0 1px 5px rgba(0,0,0,.45)}
.mk-left svg{font-size:13px}
.mk-left.mk-left-full{color:#111;background:var(--mk,#81c784);border-color:transparent}
.mk-left.mk-left-over{color:#fff;background:#ef5350;border-color:transparent}
.mk-top{display:none}
[data-sv-plain] .mk-top{display:block}
.mk-flash{position:absolute;inset:0;border-radius:6px;border:3px solid #ffb300;animation:mkFlash 1.8s ease-out forwards;pointer-events:none}
@keyframes mkFlash{0%{opacity:1}70%{opacity:1}100%{opacity:0}}
`;

const cssEsc = (s: string) => (window.CSS?.escape ? window.CSS.escape(s) : s.replace(/["\\]/g, '\\$&'));
const pageAtLine = (): number => {
  const line = window.innerHeight * 0.4;
  const ps = [...document.querySelectorAll<HTMLElement>('[data-game-pages] > [data-page]')];
  for (let i = 0; i < ps.length; i++) { const r = ps[i].getBoundingClientRect(); if (r.top <= line && r.bottom >= line) return i; }
  return 0;
};
export function showCard(id: string) {
  document.querySelector<HTMLElement>(`[data-mk-card="${cssEsc(id)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  mkUi({ flash: { id, n: Date.now() } });
}

export default function MarkupRoot({ game, manifest, wide }: { game: string; manifest: BundleManifest; wide: boolean }) {
  const mk = useMk();
  const gl = useGameLab();
  const d = useNb2();
  const { user } = useContext(AuthContext);
  useEffect(() => { mkOpen(game, manifest); return () => mkClose(); }, [game, manifest]);
  useEffect(() => { if (user?.id) mkLoggedIn(); }, [user?.id]);
  useEffect(() => { const st = stateOf(game); mkSetBuild(takenOf(st), cursOf(st)); }, [d, game]);
  // the build follows the markup: a discount that came with a later card, a fixed price, a regrouped card
  const follow = gl('rePrice');
  const floats = gl('ptsFloat');
  useEffect(() => { if (follow && mk.ready && mk.game === game) reprice(game, { floats }); }, [follow, floats, game, mk.ready, mk.game, mk.ctx]);
  const live = mk.game === game && mk.ready;
  useEffect(() => {
    if (!live) return undefined;
    mkSignal({ live: true });
    const off = onMkAsk((ask) => {
      const what = ask === 'toggle' ? (mkState().ui.mode === 'markup' ? 'play' : 'markup') : ask;
      if (what === 'markup') mkUi({ mode: 'markup', panel: null, pop: null });
      else if (what === 'play') mkUi({ mode: 'play', panel: null, pop: null, fix: null, grp: null, point: null });
      else mkUi({ panel: what, pop: null });
    });
    return () => { off(); mkSignal({ live: false, mode: 'play' }); };
  }, [live]);
  useEffect(() => { if (live) mkSignal({ mode: mk.ui.mode }); }, [live, mk.ui.mode]);
  // ?mk=<page>~<card id> (the desk's "Show the place"): scroll to that page, then flash the card once it is drawn
  useEffect(() => {
    if (!live) return undefined;
    const u = new URL(window.location.href);
    const at = u.searchParams.get('mk');
    if (!at) return undefined;
    u.searchParams.delete('mk');
    window.history.replaceState(window.history.state, '', u.pathname + u.search + u.hash);
    const cut = at.indexOf('~');
    const p = Number(cut < 0 ? at : at.slice(0, cut));
    const id = cut < 0 ? '' : at.slice(cut + 1);
    document.querySelectorAll<HTMLElement>('[data-game-pages] > [data-page]')[p]?.scrollIntoView({ block: 'start' });
    if (!id) return undefined;
    let tries = 0;
    const t = window.setInterval(() => {
      const el = document.querySelector(`[data-mk-card="${cssEsc(id)}"]`);
      if (el || ++tries > 25) { window.clearInterval(t); if (el) showCard(id); }
    }, 200);
    return () => window.clearInterval(t);
  }, [live]);
  // Esc closes what is open, one thing at a time (the frame editor and a card's popover have their own)
  useEffect(() => {
    if (!live) return undefined;
    const key = (e: KeyboardEvent) => {
      const u = mkState().ui;
      if (e.key !== 'Escape' || u.frame || u.pop || u.point) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT')) { el.blur(); return; }
      if (u.panel) mkUi({ panel: null });
      else if (u.fix || u.grp) mkUi({ fix: null, grp: null });
      else if (u.mode === 'markup') mkUi({ mode: 'play' });
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [live]);
  if (!live) return <style>{CSS}</style>;
  return (
    <>
      <style>{CSS}</style>
      <Floats />
      <ModeBar wide={wide} />
      <CardPopover />
      <FixSheet wide={wide} />
      <GroupSheet wide={wide} />
      <FrameEditor wide={wide} />
      {mk.ui.panel === 'prefs' && <PrefsPanel wide={wide} />}
      {mk.ui.panel === 'edits' && <EditsPanel wide={wide} />}
      {mk.ui.panel === 'units' && <UnitsPanel wide={wide} />}
      <BuildFixPrompt game={game} />
    </>
  );
}

// a price in the colours the notebook gives points: what is spent is blue, what is gained is green
function PriceText({ c, size = 13 }: { c: Price[]; size?: number }) {
  if (!c.length) return <Box component="span" sx={{ fontSize: size, fontWeight: 700, color: DIM }}>free</Box>;
  return (
    <Box component="span" sx={{ fontSize: size, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
      {c.map((p, i) => <Box key={i} component="span" sx={{ color: p[0] > 0 ? OK : '#4fc3f7', mr: i < c.length - 1 ? 0.75 : 0 }}>{priceText([p])}</Box>)}
    </Box>
  );
}

// ---------------------------------------------------------------- a card's popover (long press / right click)

function CardPopover() {
  const mk = useMk();
  const gl = useGameLab();
  const pop = mk.ui.pop;
  const card = pop ? mk.byId.get(pop.id) : null;
  const el = useRef<HTMLDivElement | null>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!pop || !el.current) { setAt(null); return; }
    const r = el.current.getBoundingClientRect();
    const vw = window.innerWidth; const vh = window.innerHeight;
    const left = Math.max(8, Math.min(vw - r.width - 8, pop.x - r.width / 2));
    const below = pop.y + 18 + r.height < vh - 70;
    setAt({ left, top: below ? pop.y + 18 : Math.max(8, pop.y - 18 - r.height) });
  }, [pop, card, mk.taken]);
  useEffect(() => {
    if (!pop) return undefined;
    const away = (e: PointerEvent) => { if (!(e.target as Element | null)?.closest?.('[data-mk-pop]')) mkUi({ pop: null }); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') mkUi({ pop: null }); };
    let moved = 0;
    const scroll = () => { moved += 1; if (moved > 6) mkUi({ pop: null }); };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key);
    document.addEventListener('scroll', scroll, { capture: true, passive: true });
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key); document.removeEventListener('scroll', scroll, { capture: true }); };
  }, [pop]);
  if (!pop || !card || !mk.game) return null;
  const game = mk.game;
  const floats = gl('ptsFloat');
  const t = mk.taken.get(card.id);
  const v = viewCard(card, mk.ctx);
  const many = card.takes !== 1;
  const full = !!t && card.takes > 0 && t.times >= card.takes;
  const swap = gl('grpSwap');
  const where = { at: { x: pop.x, y: pop.y }, floats, swap };
  const stuck = swap ? v.hard : v.state !== 'ok'; // something stands in the way of one more take
  const locked = stuck && mk.prefs.unmet === 'lock';
  const ups = card.ups?.length ? card.ups : null; // its levels, bought one after another on the taken card
  const nextUp = upNext(t);
  const topUp = upTop(t);
  const cn = (i: string) => mk.byId.get(i)?.n || '?';
  const gn = (i: string) => mk.ctx.groups.get(i)?.n || 'group';
  const all = rulesOf(card, mk.ctx.groups); // its own and its groups'
  return (
    <Box ref={el} data-mk-pop sx={{
      position: 'fixed', left: at?.left ?? 0, top: at?.top ?? 0, visibility: at ? 'visible' : 'hidden', zIndex: Z + 8, width: 280, maxWidth: 'calc(100vw - 16px)',
      bgcolor: MENU_BG, color: FG, border: `1px solid ${PANEL_BD}`, borderRadius: '10px', boxShadow: '0 8px 24px rgba(0,0,0,.6)', overflow: 'hidden',
    }}>
      <Box sx={{ px: 1.25, pt: 1, pb: 0.9 }}>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 1 }}>
          <Typography sx={{ flex: 1, minWidth: 0, fontSize: 14.5, fontWeight: 700, lineHeight: 1.25 }}>{card.n || 'Unnamed card'}</Typography>
          <PriceText c={v.price} size={14} />
        </Box>
        {(v.mods.length > 0 || many) && (
          <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.3 }}>
            {v.mods.length ? <Box component="span" sx={{ color: OK }}>{v.mods.join(', ')}</Box> : null}{v.mods.length && many ? ' · ' : ''}{many ? (card.takes ? `up to ×${card.takes}` : 'any number of times') : ''}
          </Typography>
        )}
      </Box>
      {(v.why.length > 0 || all.length > 0 || card.hints.length > 0 || v.grps.length > 0) && (
        <Box sx={{ px: 1.25, py: 0.9, borderTop: `1px solid ${PANEL_BD}`, display: 'flex', flexDirection: 'column', gap: 0.6 }}>
          {v.why.map((w) => <Typography key={w} sx={{ fontSize: 12.5, fontWeight: 700, lineHeight: 1.3, color: v.state === 'clash' ? BAD : WARN }}>{w}</Typography>)}
          {v.grps.map((x) => (
            <Box key={x.g.id} sx={{ fontSize: 12.5, lineHeight: 1.4 }}>
              <Box component="span" sx={{ color: x.g.col }}><GroupIcon max={x.max} size={14} /></Box> <b>{x.g.n || 'Group'}</b>
              <Box component="span" sx={{ color: DIM }}> – {pickText(x.g, x.max)}{x.max > 0 ? ` · ${x.taken} of ${x.max} taken` : ''}</Box>
            </Box>
          ))}
          {all.map(({ r, g }) => (
            <Box key={`${g?.id ?? ''}${r.id}`} sx={{ fontSize: 12.5, lineHeight: 1.4 }}>
              <Box component="span" sx={{ color: DIM }}><RuleIcon k={r.k} size={14} /></Box> <b>{ruleLine(r, cn, gn, givesIn(card.c, r.unit))}</b>{r.t && ruleLine(r, cn, gn, givesIn(card.c, r.unit)).indexOf(r.t) < 0 ? <Box component="span" sx={{ color: DIM }}> – {r.t}</Box> : null}
              {g && <Box component="span" sx={{ color: DIM }}> · for all of <Box component="span" sx={{ color: g.col }}>{g.n || 'its group'}</Box></Box>}
              {(r.cards ?? []).length > 0 && (
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.4 }}>
                  {(r.cards ?? []).map((id) => (
                    <ButtonBase key={id} onClick={() => { mkUi({ pop: null }); showCard(id); }} sx={{ height: 24, px: 0.9, gap: 0.35, borderRadius: 99, fontSize: 12, border: `1px solid ${mk.takenSet.has(id) ? OK : 'rgba(100,181,246,.5)'}`, color: mk.takenSet.has(id) ? OK : '#90caf9' }}>
                      {mk.byId.get(id)?.n ?? '?'}<NorthEast sx={{ fontSize: 13 }} />
                    </ButtonBase>
                  ))}
                </Box>
              )}
            </Box>
          ))}
          {card.hints.map((h) => <Typography key={h} sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.3 }}>{h}</Typography>)}
        </Box>
      )}
      {ups && (
        <Box sx={{ px: 1.25, py: 0.75, borderTop: `1px solid ${PANEL_BD}`, display: 'flex', flexDirection: 'column', gap: 0.4 }}>
          {ups.map((u, i) => {
            const own = !!t?.up?.[i]?.length;
            return (
              <Box key={i} sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minHeight: 28, fontSize: 12.5, lineHeight: 1.3 }}>
                <Box component="span" sx={{ color: own ? OK : DIM, fontWeight: 800, width: 14, textAlign: 'center', flexShrink: 0 }}>{own ? '✓' : '↑'}</Box>
                <Box sx={{ flex: 1, minWidth: 0, color: own ? FG : 'text.secondary' }}><b>{upName(u, i)}</b></Box>
                <PriceText c={u.c} size={12.5} />
                {t && i === nextUp && <Btn small icon={<AddIcon />} onClick={() => takeUp(game, card, t, where)}>Take</Btn>}
                {t && i === topUp && <Btn small kind="ghost" icon={<CloseIcon />} label="Remove this upgrade" onClick={() => dropUp(game, card, t, where)} />}
              </Box>
            );
          })}
          {!t && <Typography sx={{ fontSize: 11.5, color: DIM, lineHeight: 1.3 }}>Upgrades – after the card is taken</Typography>}
        </Box>
      )}
      <Box sx={{ display: 'flex', gap: 0.6, alignItems: 'center', px: 1, py: 0.9, borderTop: `1px solid ${PANEL_BD}`, bgcolor: 'rgba(255,255,255,.03)' }}>
        {!t && !locked && <Btn small kind="primary" icon={<AddIcon />} onClick={() => { takeCard(game, card, v, where); if (!many) mkUi({ pop: null }); }}>{stuck ? 'Take anyway' : 'Take'}</Btn>}
        {!t && locked && <Typography sx={{ fontSize: 12, color: DIM, lineHeight: 1.25, pl: 0.25 }}>Cannot be taken now</Typography>}
        {t && <Btn small icon={<RemoveIcon />} onClick={() => { dropTake(game, card, t, { ...where, all: !many }); if (!many || t.times <= 1) mkUi({ pop: null }); }}>{many && t.times > 1 ? 'One less' : 'Remove'}</Btn>}
        {t && many && <Btn small icon={<AddIcon />} off={full || locked} onClick={() => takeCard(game, card, v, where)}>One more</Btn>}
        {t && many && <Typography sx={{ fontSize: 13, fontWeight: 800, color: mk.look }}>×{t.times}</Typography>}
        <Box sx={{ flex: 1 }} />
        <Btn small icon={<EditOutlined />} onClick={() => mkUi({ pop: null, fix: card.id })}>Fix</Btn>
      </Box>
    </Box>
  );
}

// ---------------------------------------------------------------- markup mode: the bar on top

function useHeadBottom(): number {
  const [b, setB] = useState(0);
  useEffect(() => {
    let raf = 0;
    const f = () => { raf = 0; setB(Math.max(0, Math.round(document.querySelector('header')?.getBoundingClientRect().bottom ?? 0))); };
    const ask = () => { if (!raf) raf = requestAnimationFrame(f); };
    f();
    document.addEventListener('scroll', ask, { capture: true, passive: true });
    window.addEventListener('resize', ask);
    return () => { cancelAnimationFrame(raf); document.removeEventListener('scroll', ask, { capture: true }); window.removeEventListener('resize', ask); };
  }, []);
  return b;
}

function ModeBar({ wide }: { wide: boolean }) {
  const mk = useMk();
  const top = useHeadBottom();
  if (mk.ui.mode !== 'markup' || mk.ui.frame || mk.ui.point) return null;
  const mine = mk.ops.length;
  const waits = mkQueued(mk);
  return (
    <Box data-mk-bar sx={{
      position: 'fixed', top: top + 6, left: '50%', transform: 'translateX(-50%)', zIndex: Z + 4, display: 'flex', alignItems: 'center', gap: 0.6, pl: 1, pr: 0.6, height: 40,
      bgcolor: BAR_BG, color: FG, border: `1px solid ${PANEL_BD}`, borderRadius: '10px', boxShadow: '0 6px 20px rgba(0,0,0,.55)', maxWidth: 'calc(100vw - 12px)',
    }}>
      <StyleOutlined sx={{ fontSize: 18, color: ACCENT }} />
      {wide && <Typography sx={{ fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap', pr: 0.5 }}>Fixing cards <Box component="span" sx={{ fontWeight: 400, color: DIM }}>– click a card</Box></Typography>}
      <Btn small icon={<AddIcon />} onClick={() => mkUi({ frame: { page: pageAtLine(), id: null, draw: true }, fix: null, grp: null })}>{wide ? 'New card' : 'Card'}</Btn>
      <Btn small icon={<GroupIcon max={0} />} label="Group cards: pick one of them, up to N…" onClick={() => mkUi({ grp: { id: `g-${mkId()}`, fresh: true, cards: [] }, fix: null, pop: null })}>{wide ? 'New group' : 'Group'}</Btn>
      <Btn small icon={<HistoryIcon />} label={waits ? `${waits} not sent yet` : undefined} onClick={() => mkUi({ panel: 'edits' })}>
        Edits{mine ? ` ${mine}` : ''}
        {waits > 0 && <Box component="span" sx={{ ml: 0.6, px: 0.5, borderRadius: '5px', fontSize: 11, fontWeight: 800, color: '#111', bgcolor: mk.wait && mk.wait.why !== 'limit' ? BAD : WARN }}>{waits}</Box>}
      </Btn>
      <Btn small icon={<CurrencyExchange />} label="Currencies: rename one on many cards" onClick={() => mkUi({ panel: 'units', fix: null, grp: null })} />
      <Btn small icon={<TuneOutlined />} label="Cards look" onClick={() => mkUi({ panel: 'prefs' })} />
      <Btn small kind="primary" onClick={() => mkUi({ mode: 'play', fix: null, grp: null })}>Done</Btn>
    </Box>
  );
}

// ---------------------------------------------------------------- panels

function Panel({ wide, title, onClose, children, w = 420, head }: { wide: boolean; title: string; onClose: () => void; children: ReactNode; w?: number; head?: ReactNode }) {
  return (
    <>
      <Box onClick={onClose} sx={{ position: 'fixed', inset: 0, zIndex: Z + 14, bgcolor: 'rgba(0,0,0,.5)' }} />
      <Box data-mk-panel sx={{
        position: 'fixed', zIndex: Z + 15, bgcolor: PANEL_BG, color: FG, display: 'flex', flexDirection: 'column', boxShadow: '0 10px 40px rgba(0,0,0,.7)',
        ...(wide
          ? { left: '50%', top: '50%', transform: 'translate(-50%, -50%)', width: w, maxHeight: '84vh', border: `1px solid ${PANEL_BD}`, borderRadius: '12px' }
          : { left: 0, right: 0, bottom: 0, maxHeight: '86vh', '@supports (height: 1dvh)': { maxHeight: '86dvh' }, borderTop: `1px solid ${PANEL_BD}`, borderRadius: '14px 14px 0 0' }),
      }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, pl: 1.5, pr: 0.5, height: 46, flexShrink: 0, borderBottom: `1px solid ${PANEL_BD}` }}>
          <Typography noWrap sx={{ fontSize: 14.5, fontWeight: 700 }}>{title}</Typography>
          <Box sx={{ flex: 1, minWidth: 0, display: 'flex', justifyContent: 'flex-end' }}>{head}</Box>
          <Btn kind="ghost" icon={<CloseIcon />} label="Close" onClick={onClose} />
        </Box>
        <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', px: 1.5, pb: wide ? 1.25 : 'calc(env(safe-area-inset-bottom) + 12px)' }}>{children}</Box>
      </Box>
    </>
  );
}

function Choice<K extends 'frames' | 'picked' | 'rules' | 'unmet'>({ k, label, sub, options, first }: { k: K; label: string; sub: string; options: [MkPrefs[K], string][]; first?: boolean }) {
  const mk = useMk();
  return (
    <Box sx={{ py: 1.1, borderTop: first ? 0 : `1px solid ${PANEL_BD}` }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 1, mb: 0.7 }}>
        <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>{label}</Typography>
        <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.3 }}>{sub}</Typography>
      </Box>
      <Seg grow value={mk.prefs[k] as string} onChange={(v) => mkSetPrefs({ [k]: v } as Partial<MkPrefs>)} options={options as [string, string][]} />
    </Box>
  );
}

// a tick with a title and a line under it
function Check({ on, onClick, title, sub, plain }: { on: boolean; onClick: () => void; title: string; sub: string; plain?: boolean }) {
  return (
    <Box component="button" type="button" role="checkbox" aria-checked={on} onClick={onClick} sx={{ all: 'unset', boxSizing: 'border-box', width: '100%', display: 'flex', alignItems: 'center', gap: 1, py: plain ? 0.7 : 1.1, borderTop: plain ? 0 : `1px solid ${PANEL_BD}`, cursor: 'pointer' }}>
      <Tick on={on} />
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 13, fontWeight: 700, lineHeight: 1.25 }}>{title}</Typography>
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary', lineHeight: 1.25 }}>{sub}</Typography>
      </Box>
    </Box>
  );
}

// the game's colour of outlines and picks, one for everyone: a choice is suggested to all and goes out once people agree
const LOOKS = ['#ffffff', '#212121', '#64b5f6', '#26c6da', '#66bb6a', '#ffca28', '#ffa726', '#ef5350', '#f06292', '#ab47bc'];
function GameLook() {
  const mk = useMk();
  const pick = (col: string) => {
    if (col === mk.look) return;
    const made = mkEdit({ op: 'look', col, card: '', page: 0, why: 'Frame colour', share: true });
    nbHost()?.toast?.('Colour suggested to everyone', () => mkUndo(made.map((o) => o.id)));
  };
  return (
    <Box sx={{ py: 1.1, borderTop: `1px solid ${PANEL_BD}` }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 1, mb: 0.8 }}>
        <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>Game’s colour</Typography>
        <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.3 }}>outlines and picks, for everyone</Typography>
      </Box>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
        {LOOKS.map((c) => (
          <ButtonBase key={c} aria-label={`Colour ${c}`} onClick={() => pick(c)} sx={{
            width: 28, height: 28, borderRadius: '50%', bgcolor: c, border: '2px solid rgba(255,255,255,.25)',
            boxShadow: c === mk.look ? `0 0 0 2px ${PANEL_BG}, 0 0 0 4px #fff` : 'none',
          }} />
        ))}
      </Box>
    </Box>
  );
}

function PrefsPanel({ wide }: { wide: boolean }) {
  const mk = useMk();
  const lib = useGameLab()('cardStyles');
  const n = mk.cards.filter((c) => !c.gone).length;
  return (
    <Panel wide={wide} title="Cards look" onClose={() => mkUi({ panel: null })}>
      <Choice first k="frames" label="Outlines" sub="where the marked cards are" options={[['off', 'Hidden'], ['touch', 'On touch'], ['always', 'Always']]} />
      {lib ? <>
        <LookPicker which="pick" />
        <Check plain on={mk.prefs.chk} onClick={() => mkSetPrefs({ chk: !mk.prefs.chk })} title="Check mark" sub="a tick in the corner of a picked card" />
        <Choice k="unmet" label="Tap on a card that does not fit" sub="a requirement is unmet, a group is full" options={[['lock', 'Nothing happens'], ['take', 'Take anyway']]} />
        {mk.prefs.unmet === 'lock' && <LookPicker which="off" />}
      </> : <>
        <Choice k="picked" label="Picked cards" sub="a card in your build" options={[['outline', 'Outline'], ['tint', 'Tint'], ['check', 'Check mark']]} />
        <Choice k="unmet" label="Cards that do not fit" sub="a requirement is unmet, a group is full" options={[['lock', 'Grey, no tap'], ['take', 'Take anyway']]} />
      </>}
      <GameLook />
      <Choice k="rules" label="Rule marks" sub="icons in a card’s corner" options={[['off', 'Off'], ['badge', 'Badge'], ['dim', 'Dim misfits']]} />
      {mk.prefs.rules === 'dim' && <Check on={mk.prefs.byTrust} onClick={() => mkSetPrefs({ byTrust: !mk.prefs.byTrust })} title="Dim only where people checked the markup" sub="experimental – unchecked games show badges at most" />}
      <Box sx={{ pt: 1.1, borderTop: `1px solid ${PANEL_BD}` }}>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 1 }}>
          <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>Numbers over the points</Typography>
          <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.3 }}>“+12”, “−5” when a card is taken</Typography>
        </Box>
        <Check plain on={mk.prefs.flBar} onClick={() => mkSetPrefs({ flBar: !mk.prefs.flBar })} title="While the build is folded away" sub="the bar on a phone, a folded window" />
        <Check plain on={mk.prefs.flOpen} onClick={() => mkSetPrefs({ flOpen: !mk.prefs.flOpen })} title="While the build’s list is open" sub="there the new line shows itself" />
      </Box>
      <Typography sx={{ fontSize: 12, color: 'text.secondary', pt: 1, borderTop: `1px solid ${PANEL_BD}`, lineHeight: 1.4 }}>
        {n} cards are marked here. Tap one to take it, tap again to put it back; hold it (or right-click) for its rules.
      </Typography>
    </Panel>
  );
}

// ---------------------------------------------------------------- currencies

// one currency renamed on many cards: in the whole game or on the page being read
function UnitsPanel({ wide }: { wide: boolean }) {
  const mk = useMk();
  const [page] = useState(pageAtLine);
  const [scope, setScope] = useState<'all' | 'page'>('all');
  const cards = useMemo(() => (scope === 'all' ? mk.cards : mk.byPage[page] ?? []), [scope, mk.cards, mk.byPage, page]);
  return (
    <Panel wide={wide} title="Currencies" onClose={() => mkUi({ panel: null })} w={420}
      head={<Seg small value={scope} onChange={setScope} options={[['all', 'Whole game'], ['page', `Page ${page + 1}`]]} />}>
      <Box sx={{ py: 1 }}>
        <UnitSwap key={scope} cards={cards} where={scope === 'all' ? 'in this game' : 'on this page'} />
      </Box>
      <Label sx={{ py: 1, textTransform: 'none', letterSpacing: 0, fontWeight: 500, fontSize: 11.5 }}>
        For one section only: open its group (the chip at its heading) – it has the same tool for its cards.
      </Label>
    </Panel>
  );
}

// ---------------------------------------------------------------- the list of edits

// one action in the list (a group made of five cards is one line: `more` holds the rest). Counts come from the
// server and already hold my vote (`my`); a line of mine made in this browser is `local`.
interface FeedItem {
  op: MkOp; was: SrvCard | undefined; wasG?: SrvGroup; more?: MkOp[]; mine: boolean; local: boolean; by: string;
  up: number; down: number; gup: number; gdown: number; my: number;
  sid?: string; st?: SrvState; checked?: boolean; err?: string; notes?: SrvNote[]; decidedWhy?: string;
}

const ago = (at: number) => { const m = Math.max(1, Math.round((Date.now() - at) / 60e3)); return m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const takesText = (n: number | undefined) => (n == null ? '' : n === 1 ? 'once' : n ? `×${n}` : 'any number');

function StateTag({ it }: { it: FeedItem }) {
  const wait = useMk().wait;
  if (it.local && !it.op.share) return <Tag>only you</Tag>;
  switch (it.st) {
    case 'queued': return <Tag color={wait && wait.why !== 'limit' ? BAD : WARN}>{wait?.why === 'limit' ? 'waits its turn' : wait?.why === 'offline' ? 'waits · offline' : wait ? 'not sent yet' : 'sending…'}</Tag>;
    case 'refused': return <Tag color={BAD}>not sent</Tag>;
    case 'accepted': return <Tag color={OK}>{it.checked ? 'out' : 'out · unchecked'}</Tag>;
    case 'rejected': return <Tag color={BAD}>turned down</Tag>;
    case 'withdrawn': return <Tag>taken back</Tag>;
    case 'reverted': return <Tag color={BAD}>rolled back</Tag>;
    default: return <Tag color={WARN}>waits for a check</Tag>;
  }
}

// one edit as a reviewer sees it: the card, was → now, the reason, who, the state; votes and comments on others',
// "take back" on mine; a trusted player / moderator also decides
function EditRow({ it, guest, level, onGuestVote, onChanged }: { it: FeedItem; guest: boolean; level: Level; onGuestVote: () => void; onChanged: () => void }) {
  const mk = useMk();
  const [vote, setVote] = useState(it.my);
  const [say, setSay] = useState<null | 'comment' | 'reason'>(null);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => setVote(it.my), [it.my]);
  const { op, was } = it;
  const m = mk.manifest!;
  const game = mk.game!;
  const card = mk.byId.get(op.card);
  const isG = op.op === 'sec' || op.op === 'unsec' || op.op === 'grule' || op.op === 'gunrule';
  const swap = isSwap([op, ...(it.more ?? [])]); // a currency renamed on many cards: the reason says which
  // the group as this page has it; else as the server had it before the edit (no list of cards there)
  const live = isG ? mk.groups.find((g) => g.id === op.g) : undefined;
  const grp = live ?? (isG ? it.wasG : undefined);
  const moved = it.more ?? [];
  const lead = isG ? mk.byId.get(live?.cards[0] ?? moved[0]?.card ?? '') : undefined; // a group's line shows its heading, else its first card
  const gname = (id: string) => `“${mk.groups.find((g) => g.id === id)?.n || 'group'}”`;
  const box = op.op === 'box' || op.op === 'add' ? op.b : isG ? grp?.b ?? lead?.b : (card ?? was)?.b;
  const boxPage = isG && !grp?.b && lead ? lead.page : op.page;
  const old = op.op === 'box' ? was?.b : null;
  const swapCards = swap ? new Set([op, ...(it.more ?? [])].map((o) => o.card)).size : 0;
  const kind = swap ? 'Currency' : op.op === 'name' ? 'Name' : op.op === 'cost' ? 'Price' : op.op === 'takes' ? 'Takes' : op.op === 'ups' ? 'Upgrades' : op.op === 'group' ? 'Group'
    : op.op === 'grule' || op.op === 'gunrule' ? 'Rule for every card' : null;
  const rcn = (id: string) => mk.byId.get(id)?.n || '?';
  const rgn = (id: string) => mk.groups.find((g) => g.id === id)?.n || 'group';
  // a group's rules: this line's own, and the ones saved with the group in the same action
  const gruleText = (o: MkOp) => {
    if (o.op === 'grule') return ruleLine(o.rule, rcn, rgn);
    if (o.op !== 'gunrule') return '';
    const r = (it.wasG?.rules ?? []).find((x) => x.id === o.rid);
    return `removed${r ? ` “${ruleLine(r, rcn, rgn)}”` : ' a rule'}`;
  };
  const withRules = moved.filter((o) => o.op === 'grule' || o.op === 'gunrule').map(gruleText);
  // joined / left: every group operation of the action (several cards into one group, or one card's groups)
  const gops = op.op === 'group' ? (moved.length ? [op, ...moved] : [op]).filter((o) => o.op === 'group') : [];
  const gcards = new Set(gops.map((o) => o.card)).size;
  const gtext = [...new Set(gops.map((o) => (o.op === 'group' ? `${o.on ? 'in' : 'out of'} ${gname(o.g)}` : '')))].join(', ');
  const renamed = op.op === 'sec' && !!it.wasG && it.wasG.n !== op.n && pickText(it.wasG) === pickText(op);
  const wasRule = op.op === 'grule' ? it.wasG?.rules?.find((r) => r.id === op.rule.id) : undefined;
  const wasText = swap ? null : op.op === 'grule' ? (wasRule ? ruleLine(wasRule, rcn, rgn) : null) : op.op === 'sec' ? (!it.wasG ? null : renamed ? `“${it.wasG.n}”` : pickText(it.wasG))
    : !was ? null : op.op === 'name' ? `“${was.n}”` : op.op === 'cost' ? priceText(was.c) : op.op === 'takes' ? takesText(was.takes) : op.op === 'ups' ? upsText(was.ups) : null;
  const cardsText = moved.length ? ` · ${moved.filter((o) => o.op === 'group' && o.on).length} in${moved.some((o) => o.op === 'group' && !o.on) ? `, ${moved.filter((o) => o.op === 'group' && !o.on).length} out` : ''}` : '';
  const nowText = swap ? `prices on ${swapCards} cards` : op.op === 'name' ? `“${op.n}”` : op.op === 'cost' ? priceText(op.c) : op.op === 'takes' ? takesText(op.takes) : op.op === 'ups' ? upsText(op.ups) : op.op === 'group' ? gtext
    : op.op === 'sec' ? `${renamed ? `“${op.n}”` : `${it.wasG ? '' : 'new group, '}${pickText(op)}`}${cardsText}${withRules.length ? ` · rules: ${withRules.join(', ')}` : ''}`
      : op.op === 'grule' || op.op === 'gunrule' ? [gruleText(op), ...withRules].join(', ') : opText(op);
  const title = swap ? `${swapCards} cards` : op.op === 'look' ? 'Game’s colour' : op.op === 'style' ? 'Game’s card look' : isG ? (grp?.n ? `Group “${grp.n}”` : 'Group') : op.op === 'group' && gcards > 1 ? `${gcards} cards` : (was ?? card)?.n || 'New card';
  const show = () => { mkUi({ panel: null }); showCard(isG ? lead?.id ?? '' : op.card); };
  const ref = op.ref;
  // counts without my stored vote, plus the one on screen (accounts and guests are counted apart)
  const mineUp = it.my === 1 ? 1 : 0;
  const mineDn = it.my === -1 ? 1 : 0;
  const up = (guest ? it.up : it.up - mineUp + (vote === 1 ? 1 : 0));
  const down = (guest ? it.down : it.down - mineDn + (vote === -1 ? 1 : 0));
  const gup = guest ? it.gup - mineUp + (vote === 1 ? 1 : 0) : it.gup;
  const gdown = guest ? it.gdown - mineDn + (vote === -1 ? 1 : 0) : it.gdown;
  const done = (r: { error?: string }) => { if (r.error) setErr(r.error); else { setErr(''); onChanged(); } };
  const cast = (v: 1 | -1) => {
    if (!it.sid) return;
    const next = vote === v ? 0 : v;
    setVote(next);
    if (guest) onGuestVote();
    const sid = it.sid;
    void voteEdit(game, sid, next).then((r) => { if (!r.error) mkVoted(game, sid, next, { st: it.st, mine: it.mine, op: it.op, more: it.more, at: it.op.at }); done(r); });
  };
  const send = () => {
    if (!it.sid || !text.trim()) return;
    const r = say === 'reason' ? decideEdit(game, it.sid, false, text.trim()) : voteEdit(game, it.sid, vote, text.trim());
    void r.then((x) => { done(x); if (!x.error) { setSay(null); setText(''); } });
  };
  const takeBack = () => {
    if (it.local) mkUndo([op.id, ...moved.map((o) => o.id)]);
    else if (it.sid) void withdrawEdit(game, it.sid).then(done);
  };
  const strong = level === 'mod' || level === 'trusted';
  const open = it.st === 'proposed' || (it.st === 'accepted' && !it.checked);
  const canTakeBack = it.local || it.st === 'proposed' || (it.st === 'accepted' && !it.checked);
  return (
    <Box sx={{ display: 'flex', gap: 1.1, py: 1.1, borderTop: `1px solid ${PANEL_BD}` }}>
      {box && (
        <ButtonBase onClick={show} sx={{ alignSelf: 'flex-start', borderRadius: '6px', flexShrink: 0 }} aria-label="Show on the page">
          <PageCut m={m} page={boxPage} b={old ? [Math.min(old[0], box[0]), Math.min(old[1], box[1]), Math.max(old[2], box[2]), Math.max(old[3], box[3])] : box} maxW={64} maxH={64} pad={6} mark={op.op === 'box' || op.op === 'add' ? box : null} color={op.op === 'add' ? OK : WARN} />
        </ButtonBase>
      )}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
          <Typography noWrap sx={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 700, lineHeight: 1.3 }}>{title} <Box component="span" sx={{ fontWeight: 400, color: DIM }}>· p.{boxPage + 1}</Box></Typography>
          <StateTag it={it} />
        </Box>
        <Typography sx={{ fontSize: 13, lineHeight: 1.35 }}>
          {kind && <Box component="span" sx={{ color: DIM }}>{kind}: </Box>}
          {wasText != null && <><Box component="span" sx={{ color: DIM, textDecoration: 'line-through' }}>{wasText}</Box>{' → '}</>}<b>{nowText}</b>
        </Typography>
        {it.sid && mk.lent[it.sid] && <Typography sx={{ fontSize: 11.5, color: DIM }}>On for you: you voted for it. Gone if it is turned down.</Typography>}
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary', lineHeight: 1.35 }}>
          {op.why} · {it.mine ? 'you' : it.by} · {ago(op.at)}
          {ref && <> · <ButtonBase onClick={() => { mkUi({ panel: null }); if (ref.card) showCard(ref.card); }} sx={{ fontSize: 11.5, color: '#90caf9', verticalAlign: 'baseline', gap: 0.25 }}><PlaceOutlined sx={{ fontSize: 13 }} />{ref.card ? mk.byId.get(ref.card)?.n ?? 'a place' : `page ${ref.page + 1}`}</ButtonBase></>}
          {(gup > 0 || gdown > 0) && <> · guests {gup > 0 && `+${gup}`}{gup > 0 && gdown > 0 && ' '}{gdown > 0 && `−${gdown}`}</>}
        </Typography>
        {it.st === 'refused' ? (
          <Typography sx={{ fontSize: 11.5, lineHeight: 1.35, color: BAD }}>
            The site did not take this edit, so only you see it – nobody can vote on it or get it.{it.err ? <> Why: {it.err}</> : null}
          </Typography>
        ) : (it.err || it.decidedWhy) && <Typography sx={{ fontSize: 11.5, lineHeight: 1.35, color: it.st === 'rejected' || it.st === 'reverted' ? BAD : DIM }}>{it.err || it.decidedWhy}</Typography>}
        {it.notes?.map((n, i) => (
          <Typography key={i} sx={{ fontSize: 12, lineHeight: 1.35, mt: 0.3 }}>
            <b>{n.by}</b>{n.guest && <Box component="span" sx={{ color: DIM }}> (guest)</Box>}{n.v > 0 ? ' (for)' : n.v < 0 ? ' (against)' : ''}: {n.text}
          </Typography>
        ))}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6, mt: 0.7, flexWrap: 'wrap' }}>
          {it.mine ? (<>
            {it.local && it.st === 'refused' && <Btn small kind="primary" onClick={() => mkResend([op.id, ...moved.map((o) => o.id)])}>Send again</Btn>}
            {canTakeBack && <Btn small icon={<UndoIcon />} onClick={takeBack}>Take back</Btn>}
          </>) : it.sid && (
            <>
              {(it.st === 'proposed' || it.st === 'accepted') && <>
                <Btn small on={vote === 1} icon={<ThumbUpOutlined />} label="This edit is right" onClick={() => cast(1)}>{up}</Btn>
                <Btn small on={vote === -1} icon={<ThumbDownOutlined />} label="This edit is wrong" onClick={() => cast(-1)}>{down}</Btn>
              </>}
              <Btn small on={say === 'comment'} icon={<ChatBubbleOutline />} label="Comment" onClick={() => setSay(say === 'comment' ? null : 'comment')} />
              {strong && open && <Btn small kind="primary" onClick={() => void decideEdit(game, it.sid!, true, '').then(done)}>{it.st === 'proposed' ? 'Let it out' : 'Checked'}</Btn>}
              {open && (level === 'mod' || (level === 'trusted' && it.st === 'accepted')) && <Btn small on={say === 'reason'} onClick={() => setSay(say === 'reason' ? null : 'reason')}>{level === 'mod' ? 'Turn down' : 'Hold back'}</Btn>}
            </>
          )}
        </Box>
        {say && (
          <Box sx={{ display: 'flex', gap: 0.6, mt: 0.7 }}>
            <Box component="input" autoFocus value={text} maxLength={say === 'reason' ? 300 : 1000} placeholder={say === 'reason' ? 'Why? The author will see it' : 'A comment'}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setText(e.target.value)} onKeyDown={(e: React.KeyboardEvent) => { if (e.key === 'Enter') send(); }}
              sx={{ flex: 1, minWidth: 0, height: 30, px: 1, borderRadius: '7px', border: `1px solid ${PANEL_BD}`, bgcolor: 'rgba(255,255,255,.05)', color: FG, fontSize: 13, outline: 'none' }} />
            <Btn small kind="primary" onClick={send}>Send</Btn>
          </Box>
        )}
        {err && <Typography sx={{ fontSize: 11.5, color: BAD, mt: 0.4 }}>{err}</Typography>}
      </Box>
    </Box>
  );
}

const fromSrv = (r: SrvRow, local: boolean): FeedItem => ({
  op: { ...r.op, at: srvTime(r.at) }, was: r.was ?? undefined, wasG: r.wasG ?? undefined, more: r.more ?? undefined, mine: r.mine, local, by: r.by,
  up: r.up, down: r.down, gup: r.gup, gdown: r.gdown, my: r.my ?? 0, sid: r.id, st: r.state, checked: r.checked, notes: r.notes, decidedWhy: r.decidedWhy,
});

// my edits that wait to go out: how many, why, when they go on by themselves – and that they are safe
const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const inMin = (ms: number) => { const m = Math.max(1, Math.ceil((ms - Date.now()) / 60e3)); return m < 90 ? `${m} min` : `${Math.round(m / 60)} h`; };

function waitText(w: SendWait | null, n: number): { head: string; body: string; bad: boolean } {
  const edits = n === 1 ? '1 edit' : `${n} edits`;
  const when = w?.until ? ` at ${clock(w.until)} (in ${inMin(w.until)})` : '';
  switch (w?.why) {
    case 'limit': return { bad: false, head: `${edits} waiting their turn`,
      body: `You've reached the site's limit of edits per 10 minutes (it keeps spam bots out). Nothing is lost – the rest go out by themselves${when}.` };
    case 'offline': return { bad: true, head: `${edits} not sent – no connection`,
      body: 'They go out by themselves once you are back online.' };
    case 'auth': return { bad: true, head: `${edits} not sent – your login has expired`,
      body: 'Log in again and they go out by themselves.' };
    case 'server': return { bad: true, head: `${edits} not sent – the site failed to save them`,
      body: `${w.msg ? `The site said: “${w.msg}”. ` : ''}Trying again by itself${when}.` };
    default: return { bad: false, head: `Sending ${edits}…`, body: '' };
  }
}

function SendBanner() {
  const mk = useMk();
  const { user } = useContext(AuthContext);
  const [, tick] = useState(0);
  const n = mkQueued(mk);
  useEffect(() => { if (!n) return undefined; const t = window.setInterval(() => tick((x) => x + 1), 30e3); return () => window.clearInterval(t); }, [n]);
  if (!n) return null;
  const w = mk.wait;
  const t = waitText(w, n);
  const col = t.bad ? BAD : WARN;
  return (
    <Box data-mk-wait sx={{ my: 1, px: 1.1, py: 0.9, borderRadius: '8px', border: `1px solid ${col}`, bgcolor: t.bad ? 'rgba(239,83,80,.08)' : 'rgba(255,167,38,.08)' }}>
      <Typography sx={{ fontSize: 13, fontWeight: 700, color: col }}>{t.head}</Typography>
      {t.body && <Typography sx={{ fontSize: 12.5, lineHeight: 1.4, mt: 0.3 }}>{t.body}</Typography>}
      {w && <Typography sx={{ fontSize: 12, lineHeight: 1.4, mt: 0.4, color: DIM }}>
        They are saved in this browser: closing the page or turning off the computer is fine – open this game again (in this browser) and they go on.
      </Typography>}
      {w && <Box sx={{ display: 'flex', gap: 1, mt: 0.8 }}>
        {w.why === 'auth' && !user
          ? <ButtonBase component={RouterLink} to="/login" sx={{ height: 28, px: 1.1, borderRadius: '7px', fontSize: 12.5, fontWeight: 700, color: '#90caf9', border: '1px solid rgba(100,181,246,.45)' }}>Log in</ButtonBase>
          : <Btn small onClick={() => void mkFlush(true)}>{w.why === 'limit' ? 'Try now' : 'Send now'}</Btn>}
      </Box>}
    </Box>
  );
}

function EditsPanel({ wide }: { wide: boolean }) {
  const mk = useMk();
  const { user } = useContext(AuthContext);
  const [who, setWho] = useState<'all' | 'mine'>('all');
  const [nudge, setNudge] = useState(0); // a guest voted: point at the note
  const [srv, setSrv] = useState<SrvRow[] | null>(null);
  const [next, setNext] = useState('');
  const [level, setLevel] = useState<Level>('guest');
  const game = mk.game;
  const pages = useRef(1); // pages shown: a refresh after a vote keeps "Older edits" open
  // keep = a refresh of every page shown so far (after an action), not a fresh start
  const load = useCallback((keep = false) => {
    if (!game) return;
    if (!keep) pages.current = 1;
    void fetchPages((c) => fetchFeed(game, c), keep ? pages.current : 1).then((f) => { if (!f) return; setSrv(f.items); setNext(f.next); mkSyncFrom(f.items); mkLentFrom(game, f.items); });
    void myLevel().then(setLevel);
  }, [game]);
  useEffect(() => load(), [load, user?.id]);
  const more = () => { if (game && next) void fetchFeed(game, next).then((f) => { if (f) { pages.current++; setSrv((x) => [...(x ?? []), ...f.items]); setNext(f.next); mkSyncFrom(f.items); mkLentFrom(game, f.items); } }); };
  const byOp = useMemo(() => {
    const out = new Map<string, SrvRow>();
    for (const r of srv ?? []) if (r.mine) out.set(r.op.id, r);
    return out;
  }, [srv]);
  const mine = useMemo<FeedItem[]>(() => {
    const out: FeedItem[] = [];
    const folds = new Map<string, FeedItem>();
    // a currency renamed on many cards: the whole action is one line, its ops follow its first
    const byBatch = new Map<string, MkOp[]>();
    for (const o of mk.ops) if (o.batch) byBatch.set(o.batch, [...(byBatch.get(o.batch) ?? []), o]);
    const swaps = new Set([...byBatch].filter(([, l]) => isSwap(l)).map(([b]) => b));
    for (const op of [...mk.ops].reverse()) {
      const swap = !!op.batch && swaps.has(op.batch);
      const key = op.batch && (swap || op.op === 'group' || op.op === 'sec' || op.op === 'unsec') ? op.batch : null;
      let it = key ? folds.get(key) : undefined;
      if (swap && it) { it.more!.push(op); continue; }
      if (!it || op.op !== 'group') {
        const b = mkBefore(op.id);
        if (it) Object.assign(it, { op, was: b.card, wasG: b.group }); // the group's own operation leads the line
        else {
          const sy = mk.sync[op.id];
          const r = byOp.get(op.id);
          it = { op, was: b.card, wasG: b.group, more: [], mine: true, local: true, by: 'you', up: r?.up ?? 0, down: r?.down ?? 0, gup: r?.gup ?? 0, gdown: r?.gdown ?? 0, my: 0,
            sid: sy?.sid, st: sy?.st, checked: sy?.checked, err: sy?.err, notes: r?.notes, decidedWhy: r?.decidedWhy };
          out.push(it);
          if (key) folds.set(key, it);
        }
      }
      if (key && op.op === 'group') it.more!.push(op);
    }
    // mine on the server from another browser
    const here = new Set(mk.ops.map((o) => o.id));
    for (const r of srv ?? []) if (r.mine && !here.has(r.op.id)) out.push(fromSrv(r, false));
    return out;
  }, [mk.ops, mk.sync, byOp, srv]);
  const others = useMemo(() => (srv ?? []).filter((r) => !r.mine).map((r) => fromSrv(r, false)), [srv]);
  const all = useMemo(() => [...mine, ...others].sort((a, b) => b.op.at - a.op.at), [mine, others]);
  const rows = who === 'mine' ? mine : all;
  return (
    <Panel wide={wide} title="Edits in this game" onClose={() => mkUi({ panel: null })} w={480}
      head={<Seg small value={who} onChange={setWho} options={[['all', `All ${all.length}`], ['mine', `Mine ${mine.length}`]]} />}>
      <SendBanner />
      {!user && (
        <Box key={nudge} sx={{ display: 'flex', alignItems: 'center', gap: 1, my: 1, px: 1, py: 0.75, borderRadius: '8px', border: `1px solid ${nudge ? INFO : PANEL_BD}`, bgcolor: 'rgba(100,181,246,.07)', animation: nudge ? 'mkNudge .5s' : undefined, '@keyframes mkNudge': { '30%': { transform: 'translateX(-5px)' }, '60%': { transform: 'translateX(5px)' } } }}>
          <Typography sx={{ flex: 1, fontSize: 12.5, lineHeight: 1.35 }}>You are a guest: your votes are shown but do not decide. Log in and they count.</Typography>
          <ButtonBase component={RouterLink} to="/login" sx={{ height: 28, px: 1.1, borderRadius: '7px', fontSize: 12.5, fontWeight: 700, color: '#90caf9', border: '1px solid rgba(100,181,246,.45)', flexShrink: 0 }}>Log in</ButtonBase>
        </Box>
      )}
      {!rows.length && (
        <Typography sx={{ fontSize: 13.5, py: 3, textAlign: 'center', color: 'text.secondary' }}>
          {who === 'mine' ? 'You have not changed anything here yet.' : 'No edits yet.'}
        </Typography>
      )}
      <Box sx={{ '& > :first-of-type': { borderTop: 0 } }}>{rows.map((it) => <MkSafe key={it.sid ?? it.op.id} what="edit row" line><EditRow it={it} guest={!user} level={level} onGuestVote={() => setNudge((x) => x + 1)} onChanged={() => load(true)} /></MkSafe>)}</Box>
      {next && who === 'all' && <Box sx={{ display: 'flex', justifyContent: 'center', py: 1 }}><Btn small onClick={more}>Older edits</Btn></Box>}
      {rows.length > 0 && <Label sx={{ py: 1, textTransform: 'none', letterSpacing: 0, fontWeight: 500, fontSize: 11.5 }}>
        {srv ? 'Edits for everyone go out once people check them; the rest stay in this browser.' : 'Your edits are kept in this browser for now.'}
      </Label>}
      {game && <Box sx={{ display: 'flex', justifyContent: 'center', gap: 2, pb: 1 }}>
        <ButtonBase component={RouterLink} to={`/markup?game=${game}`} sx={{ fontSize: 12.5, color: '#90caf9' }}>This game on the edits page</ButtonBase>
        <ButtonBase component={RouterLink} to="/markup" sx={{ fontSize: 12.5, color: '#90caf9' }}>All games</ButtonBase>
      </Box>}
    </Panel>
  );
}

// ---------------------------------------------------------------- "you corrected the line – fix the card too?"

interface Offer { n: number; card: MkCard; name?: string; price?: Price[] }

function BuildFixPrompt({ game }: { game: string }) {
  const mk = useMk();
  const gl = useGameLab();
  const d = useNb2();
  const seen = useRef<Set<string> | null>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  const on = gl('cardFixAsk');
  useEffect(() => {
    const edits = d.events.filter((e): e is EditEv => e.k === 'edit' && !e.x?.auto); // not the page's own re-pricing
    if (!seen.current) { seen.current = new Set(edits.map((e) => e.id)); return; }
    const fresh = edits.filter((e) => !seen.current!.has(e.id));
    fresh.forEach((e) => seen.current!.add(e.id));
    if (!on || !fresh.length) return;
    const st = stateOf(game);
    if (!st) return;
    for (const e of fresh.reverse()) {
      const pick = d.events.find((x): x is PickEv => x.id === e.target && x.k === 'pick');
      const card = pick?.card && pick.card.up == null ? mk.byId.get(pick.card.key) : undefined; // an upgrade's line is not the card's price
      if (!card || pick!.run !== st.run.id) continue;
      const name = e.label != null && e.label.trim() && e.label.trim() !== card.n ? e.label.trim() : undefined;
      const price = e.costs && !sameCosts(st, e.costs, card.c) ? priceOf(st, e.costs) : undefined;
      if (price && samePrice(price, card.c)) continue;
      if (!name && !price) continue;
      setOffer({ n: Date.now(), card, name, price });
      return;
    }
  }, [d.events, on, game, mk.byId]);
  useEffect(() => {
    if (!offer) return undefined;
    const t = window.setTimeout(() => setOffer(null), 14000);
    return () => window.clearTimeout(t);
  }, [offer]);
  if (!offer) return null;
  const fix = () => {
    const base = { card: offer.card.id, page: offer.card.page, why: 'Read wrong', share: true };
    const made = mkEdit(...(offer.price ? [{ ...base, op: 'cost' as const, c: offer.price }] : []), ...(offer.name ? [{ ...base, op: 'name' as const, n: offer.name }] : []));
    setOffer(null);
    nbHost()?.toast?.('Card fixed – suggested to everyone', () => mkUndo(made.map((o) => o.id)));
  };
  return (
    <Box data-mk-offer sx={{
      position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: 'calc(env(safe-area-inset-bottom) + 96px)', zIndex: Z + 6, width: 'min(420px, calc(100vw - 16px))',
      bgcolor: MENU_BG, color: FG, border: `1px solid ${PANEL_BD}`, borderRadius: '10px', boxShadow: '0 8px 24px rgba(0,0,0,.6)', p: 1.25, display: 'flex', flexDirection: 'column', gap: 0.9,
    }}>
      <Box>
        <Typography sx={{ fontSize: 13.5, fontWeight: 700, lineHeight: 1.3 }}>Fix the card for everyone?</Typography>
        <Typography sx={{ fontSize: 12.5, lineHeight: 1.35 }}>
          {offer.price
            ? <>The card says <PriceText c={offer.card.c} size={12.5} />, your build <PriceText c={offer.price} size={12.5} />.</>
            : <>The card is “{offer.card.n}”, your build says “{offer.name}”.</>}
          <Box component="span" sx={{ color: DIM }}> A discount or a house rule? Keep it in your build.</Box>
        </Typography>
      </Box>
      <Box sx={{ display: 'flex', gap: 0.6, justifyContent: 'flex-end' }}>
        <Btn small onClick={() => setOffer(null)}>Only my build</Btn>
        <Btn small kind="primary" onClick={fix}>Fix the card</Btn>
      </Box>
    </Box>
  );
}
