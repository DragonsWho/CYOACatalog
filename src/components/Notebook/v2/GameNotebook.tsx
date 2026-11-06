// The notebook on a real static game page – the site's beta (utils/beta). What the lab page (NotebookLab2) does
// around NotebookV2, for a catalogue game, with every lab variant on (GameDetails provides NB_ALL): the account's
// notebook and the old calculator's saves (site.ts), posting builds to this game's comments, jumps into the game's
// pages, the chapter bar over them, "Go to" with the pages' small pictures. The page's own part (room for the
// window, the view modes, exact-size pages) stays in GameDetails / GameContent.

import { useCallback, useContext, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import NotebookV2, { GameView, NbGame, ViewCtl } from './NotebookV2';
import { nbSiteStart } from './site';
import { nbWatch } from './sync';
import { Pos, activeRun, derive, placeOfLine, useNb2 } from './store';
import type { NbShare } from './ShareUi';
import type { NbNav } from './GoTo';
import { useHeadHide } from './lab/headHide';
import { useGameLab } from '../../GameLab/flags';
import ChapterBar, { BarChapter, BarMark, BarPart } from '../../CyoaPage/ChapterBar';
import { postComment } from '../../CyoaPage/Comments/commentsApi';
import { announceBuildPosted } from '../../../utils/cheat';
import { cfImage } from '../../../utils/cfImage';
import { AuthContext, Game } from '../../../pocketbase/pocketbase';
import type { BundleManifest } from '../../StaticViewer/bundle';

const MID = 0.4; // the reading line: what is under 40% of the screen's height is "here"
const pageBoxes = () => [...document.querySelectorAll<HTMLElement>('[data-game-pages] > [data-page]')];

export default function GameNotebook({ game, pagesGame, wide, exact, view, onView, onComments, commentsEl, similarEl, barRight = 0, manifest = null, scroller = null }: {
  game: Game;                  // the card: one notebook per card
  pagesGame: Game;             // whose pages are on screen (a language variant's, or the card's own)
  wide: boolean;               // the PC window, not the phone's bar and sheet
  exact: boolean;              // the pages hold their exact size: the chapter bar can tell the truth
  view: GameView; onView: (v: GameView) => void;
  onComments: () => void;      // the icon row's jump to the thread
  commentsEl: () => HTMLElement | null;
  similarEl: () => HTMLElement | null;
  barRight?: number;           // the PC window docked on the right: the bar stands left of it
  manifest?: BundleManifest | null; // game lab: the static viewer v2 bundle – card names and prices from its OCR
  scroller?: HTMLElement | null;      // own zoom: the page lives in this full-screen scroller, not the window
}) {
  const { user } = useContext(AuthContext);
  const gl = useGameLab();
  const navigate = useNavigate();
  useEffect(() => { nbSiteStart(); }, []);
  useEffect(() => nbWatch(game.id), [game.id]);
  useHeadHide(!wide, scroller); // headHide: on a phone the site's header slides away while reading down

  const nbGame = useMemo<NbGame>(() => ({ id: game.id, title: game.title, link: `cyoa.cafe/game/${game.slug || game.id}` }), [game.id, game.title, game.slug]);

  const getPos = useCallback((): Pos | null => {
    const line = window.innerHeight * MID;
    const ps = pageBoxes();
    for (let i = 0; i < ps.length; i++) {
      const r = ps[i].getBoundingClientRect();
      if (r.top <= line && r.bottom >= line) return { page: i, y: Math.round(((line - r.top) / r.height) * 1000) / 1000 };
    }
    return null;
  }, []);
  const onJump = useCallback((p: Pos) => {
    const el = pageBoxes()[p.page];
    if (!el) return;
    const r = el.getBoundingClientRect();
    // a page's top ("Go to") right under the site's header; a pick's place at the reading line
    const head = Math.max(0, document.querySelector('header')?.getBoundingClientRect().bottom ?? 0);
    const by = r.top + p.y * r.height - (p.y === 0 ? head + 8 : window.innerHeight * MID);
    // far: at once – a smooth ride past many pages would load them on the way
    (scroller ?? window).scrollBy({ top: by, behavior: Math.abs(by) > window.innerHeight * 2 ? 'instant' as ScrollBehavior : 'smooth' });
    // the spot, for a moment
    const mark = document.createElement('div');
    mark.style.cssText = `position:absolute;left:0;right:0;top:calc(${p.y * 100}% - 40px);height:80px;border:3px solid #ffa726;border-radius:8px;pointer-events:none;z-index:2;transition:opacity .6s ease 1s`;
    el.append(mark);
    requestAnimationFrame(() => requestAnimationFrame(() => { mark.style.opacity = '0'; }));
    window.setTimeout(() => mark.remove(), 1800);
  }, [scroller]);

  const viewCtl = useMemo<ViewCtl>(() => ({ mode: view, onMode: (v) => onView(v === view && v !== 'fit' ? 'fit' : v) }), [view, onView]);

  const share = useMemo<NbShare>(() => ({
    post: user ? async (body) => { await postComment(game.id, body); announceBuildPosted(game.id); } : undefined,
    login: () => navigate('/login'),
    showComments: () => window.setTimeout(onComments, 50),
  }), [user, game.id, navigate, onComments]);

  // "Go to": the pages' previews where the whole set is there (cyoa_pages_preview runs parallel to the pages),
  // else a small copy cut by Cloudflare; chapters where the game's text was recognised (cyoa_pages_meta)
  const files = useMemo(() => pagesGame.cyoa_pages ?? [], [pagesGame.cyoa_pages]);
  const chapters = useMemo<BarChapter[] | null>(() => {
    const ch = pagesGame.cyoa_pages_meta?.chapters;
    if (!ch?.length) return null;
    const out = ch.map((c) => ({ title: c.t, page: files.indexOf(c.f), y: c.y })).filter((c) => c.page >= 0 && c.title);
    return out.length ? out : null;
  }, [pagesGame.cyoa_pages_meta, files]);
  const nav = useMemo<NbNav>(() => {
    const base = `/api/files/${pagesGame.collectionId || 'games'}/${pagesGame.id}`;
    const prev = pagesGame.cyoa_pages_preview ?? [];
    const full = prev.length === files.length;
    return { pages: files.map((f, i) => ({ thumb: full && prev[i] ? `${base}/${prev[i]}` : cfImage(`${base}/${f}`, { width: 240, quality: 60 }) })), chapters };
  }, [pagesGame.collectionId, pagesGame.id, pagesGame.cyoa_pages_preview, files, chapters]);

  // the open build's picks on the bar (lab barPicks)
  const nbData = useNb2();
  const marks = useMemo<BarMark[] | undefined>(() => {
    const r = activeRun(nbData, game.id);
    const st = r ? derive(nbData, r) : null;
    if (!st) return undefined;
    const out: BarMark[] = [];
    for (const g of st.groups) for (const l of g.lines) {
      if (l.adjust || l.note) continue;
      const at = placeOfLine(l);
      if (!at) continue;
      const cur = st.curs.find((c) => c.id === l.costs[0]?.cur);
      out.push({ page: at.page, y: at.y, color: cur?.color ?? '#e0e0e0', label: l.roll ? `🎲 ${l.label}` : l.label || 'unnamed' });
    }
    return out;
  }, [nbData, game.id]);
  const after = useMemo<BarPart[]>(() => [{ label: 'More games', el: similarEl }, { label: 'Comments', el: commentsEl }], [similarEl, commentsEl]);

  return (
    <>
      <NotebookV2 key={game.id} game={nbGame} manifest={manifest} wide={wide} getPos={getPos} onJump={onJump} view={viewCtl} share={share} nav={nav} />
      {exact && <ChapterBar key={`${pagesGame.id}:${files.length}`} pages={pageBoxes} chapters={chapters} marks={marks} after={after} right={barRight} scroller={scroller} holdScrub={gl('barHold')} />}
    </>
  );
}
