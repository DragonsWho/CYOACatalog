// /notebook-lab2 – Notebook v2 (the build line format) on a real static bundle or on an "interactive"
// game (no pages). Dev server only. Spec: wiki/components/notebook-build-format.md.
// UI lab (lab/): a floating panel with one switch per proposed change and what the game has
// (plain pictures – most of the catalogue – or recognised text). Data stays in this browser.
// Run: ./lab (serves local bundles), phone over WireGuard – the address ./lab prints.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Box, Button, ButtonBase, Chip, Stack, Typography, useMediaQuery } from '@mui/material';
import Calculate from '@mui/icons-material/Calculate';
import FavoriteBorder from '@mui/icons-material/FavoriteBorder';
import FilterNone from '@mui/icons-material/FilterNone';
import FlagOutlined from '@mui/icons-material/FlagOutlined';
import { BundleManifest, BundlePage, fetchManifest, fileUrl } from '../../StaticViewer/bundle';
import NotebookV2, { GameView, NbGame, ViewCtl } from './NotebookV2';
import { Pos, activeRun, derive, nbConfigure, nbSetOwner, placeOfLine, resetAll, runsOf, switchRun, useNb2 } from './store';
import ChapterBar, { BarChapter, BarMark, BarPart } from '../../CyoaPage/ChapterBar';
import { ocrChapters } from './chapters';
import type { NbNav } from './GoTo';
import { importOldSaves } from './legacy';
import { nbSyncNow, nbSyncStart, nbWatch } from './sync';
import type { NbShare } from './ShareUi';
import { LabAccount, labServerReset, labServerStats, labTransport } from './lab/mockServer';
import LabComments, { addLabComment, labCommentsReset, useLabComments } from './lab/LabComments';
import { CommentsButton, jumpTo, ShowCalcButton } from '../../CyoaPage/GameJumpButtons';
import { NbFlag, NbLabContext } from './lab/flags';
import LabPanel, { DataMode } from './lab/LabPanel';
import { NOTES } from './lab/notes';
import { useOwnZoom } from './lab/ownZoom';
import { PC_FLOAT_H, PC_W, setNbPrefs, useNbPrefs, winColumn } from './prefs';
import { winWidth } from './PcWindow';
import { useHeadHide } from './lab/headHide';

const BUNDLES = [
  { key: 'lab3-crisis-worlds', label: 'Crisis Worlds', hint: 'OCR + cards' },
  { key: 'lab4-royal-academy', label: 'Royal Academy', hint: 'OCR + cards' },
  { key: 'lab2-endless-dusk', label: 'Endless Dusk', hint: 'translations' },
];
const MID = 0.4; // the "reading line": what is under 40% of the screen height is "here"

const LS_FLAGS = 'nb.lab.flags';
const LS_ACCOUNT = 'nb.lab.account';
// the lab's notebook has its own keys (the site's: nb2.data); "logged in" is the lab's fake account `lab`
const LAB_KEY = 'cafe_nb2_lab_v1';
const LEGACY_KEY = `${LAB_KEY}.legacy`;
const readAccount = (): LabAccount => { try { const v = localStorage.getItem(LS_ACCOUNT); return v === 'user' || v === 'offline' || v === 'nostorage' ? v : 'guest'; } catch { return 'guest'; } };
let labAccount: LabAccount = typeof window !== 'undefined' ? readAccount() : 'guest';
if (typeof window !== 'undefined') {
  nbConfigure(LAB_KEY, labAccount === 'guest' ? null : 'lab');
  nbSyncStart(labTransport(() => labAccount));
}
// an old calculator save of this game, as the site's CYOA Calc wrote it (lab oldImport)
function putOldSave(game: string) {
  try {
    localStorage.setItem(`cyoa_save_${game}`, JSON.stringify({
      counters: [{ id: 1, name: 'Points', value: 35 }, { id: 2, name: 'Corruption', value: 4 }],
      notes: 'Origin: Human\nPerks: Telepathy, Agility x2\n\nDrawback: Hunted – the cult is after me\nnext time try the demon route',
    }));
    const m = JSON.parse(localStorage.getItem(LEGACY_KEY) ?? '{}');
    delete m[`cyoa_save_${game}`];
    localStorage.setItem(LEGACY_KEY, JSON.stringify(m));
  } catch { /* storage off */ }
}
const LS_KNOWN = 'nb.lab.known';
const LS_DATA = 'nb.lab.data';
// Either/or variants start unticked, also for a new visitor (the rest starts ticked, like everything new).
const START_OFF: NbFlag[] = [];

function loadFlags(): Set<NbFlag> {
  const all = NOTES.map((n) => n.id);
  try {
    const v = JSON.parse(localStorage.getItem(LS_FLAGS) ?? 'null');
    if (Array.isArray(v)) {
      const k = JSON.parse(localStorage.getItem(LS_KNOWN) ?? 'null');
      const known = new Set<string>(Array.isArray(k) ? k : all);
      return new Set(all.filter((id) => v.includes(id) || (!known.has(id) && !START_OFF.includes(id))));
    }
  } catch { /* storage off */ }
  return new Set(all.filter((id) => !START_OFF.includes(id)));
}
function loadData(): DataMode {
  try { return localStorage.getItem(LS_DATA) === 'ocr' ? 'ocr' : 'plain'; } catch { return 'plain'; }
}

export default function NotebookLab2() {
  const [params, setParams] = useSearchParams();
  const key = params.get('key') || BUNDLES[0].key;
  const interactive = params.get('scene') === 'interactive';
  const [m, setM] = useState<BundleManifest | null>(null);
  const [err, setErr] = useState(false);
  const [flags, setFlagsState] = useState<Set<NbFlag>>(loadFlags);
  // winWide: the PC window from 720px with a mouse (vertical monitors, a half-screen browser); the phone bar below that
  const winWide = flags.has('pcWindow') && flags.has('winWide');
  const wide = useMediaQuery(winWide ? '(min-width:1200px), (min-width:720px) and (pointer: fine)' : '(min-width:1200px)');
  const [data, setDataState] = useState<DataMode>(loadData);
  const [gen, setGen] = useState(0); // remount the notebook after a reset
  // saveIcon / postBuild: whose notebook it is – a guest (this browser only) or the lab's fake account (mock server)
  const [account, setAccountState] = useState<LabAccount>(labAccount);
  const setAccount = useCallback((a: LabAccount) => {
    labAccount = a;
    setAccountState(a);
    try { localStorage.setItem(LS_ACCOUNT, a); } catch { /* storage off */ }
    nbSetOwner(a === 'guest' ? null : 'lab');
    nbSyncNow(true);
  }, []);
  const labComments = useLabComments();
  const commentsRef = useRef<HTMLDivElement | null>(null);
  // the room the PC column takes (calcMenu: hidden → none; pcPanel: folded strip, either side)
  const prefs = useNbPrefs();
  const calcOff = flags.has('calcMenu') && prefs.off;
  const pcWin = flags.has('pcWindow');
  const pcAll = flags.has('pcPanel') && !pcWin;
  // pcWindow + dockPush: standing along a whole left / right edge, the window takes the old column's room
  const winCol = pcWin && flags.has('dockPush') ? winColumn(prefs.win) : null;
  const floating = wide && !calcOff && (pcWin ? !winCol : pcAll && prefs.folded && prefs.dock[0] === 'b');
  const colW = !wide || calcOff ? 0 : pcWin ? (winCol ? winWidth(prefs.win, document.documentElement.clientWidth) : 0) : pcAll && prefs.folded ? 0 : PC_W;
  const colRight = pcWin ? winCol === 'right' : pcAll && prefs.side === 'right';

  // ownZoom: the game zooms inside its own full-screen scroller, the page never does
  const own = flags.has('ownZoom') && !wide && !interactive;
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  const stageCb = useCallback((el: HTMLDivElement | null) => { stageRef.current = el; setStageEl(el); }, []);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const zoomRef = useRef(1);
  const [zoom, setZoom] = useState(1);
  const [headH, setHeadH] = useState(56);
  useLayoutEffect(() => {
    const h = document.querySelector('header')?.getBoundingClientRect().bottom;
    if (h && h > 0) setHeadH(Math.round(h));
  }, [own]);
  const base = useCallback(() => Math.min(920, (stageRef.current?.clientWidth ?? window.innerWidth) - 16), []);
  const { fit } = useOwnZoom(own, stageRef, canvasRef, base, zoomRef, setZoom);
  useEffect(() => { if (!own) { zoomRef.current = 1; setZoom(1); } }, [own]);
  // headHide: the stage when the game zooms itself, else the page
  const headGone = useHeadHide(flags.has('headHide') && !wide, own ? stageEl : null);
  // the stage covers the page like the page's own background (the footer must not show through)
  useLayoutEffect(() => {
    if (!stageEl) return;
    const b = getComputedStyle(document.body);
    stageEl.style.backgroundColor = b.backgroundColor;
    stageEl.style.backgroundImage = b.backgroundImage;
    stageEl.style.backgroundSize = b.backgroundSize;
    stageEl.style.backgroundRepeat = b.backgroundRepeat;
  }, [stageEl]);

  const setFlags = useCallback((f: Set<NbFlag>) => {
    setFlagsState(f);
    try {
      localStorage.setItem(LS_FLAGS, JSON.stringify([...f]));
      localStorage.setItem(LS_KNOWN, JSON.stringify(NOTES.map((n) => n.id)));
    } catch { /* storage off */ }
  }, []);
  const setData = useCallback((v: DataMode) => {
    setDataState(v);
    try { localStorage.setItem(LS_DATA, v); } catch { /* storage off */ }
  }, []);
  const reset = useCallback(() => {
    if (!window.confirm('Erase all the lab builds and hints?')) return;
    resetAll();
    try {
      Object.keys(localStorage).filter((k) => (k.startsWith('nb2.') && !k.startsWith('nb2.data')) || k.startsWith(`${LAB_KEY}.`) || k.startsWith('cyoa_save_bundle:') || k === 'cyoa_save_lab:interactive')
        .forEach((k) => localStorage.removeItem(k));
    } catch { /* storage off */ }
    labServerReset();
    labCommentsReset();
    setGen((g) => g + 1);
  }, []);

  useEffect(() => {
    if (interactive) return undefined;
    let off = false;
    setM(null); setErr(false);
    fetchManifest(key).then((x) => { if (!off) { if (x) setM(x); else setErr(true); } }).catch(() => !off && setErr(true));
    return () => { off = true; };
  }, [key, interactive]);

  const pageEls = useRef<(HTMLDivElement | null)[]>([]);
  // gameZoom: the game page's view modes (CyoaPage/GameContent) – the column (≤920px), the free width (the notebook's
  // docked column left out), or the game's own pixels with every page scrolling sideways together
  const zoomOn = flags.has('gameZoom') && !interactive && !own && wide; // PC: the phone has its own zoom
  const [view, setView] = useState<GameView>('fit');
  const mode: GameView = zoomOn ? view : 'fit';
  const viewCtl = useMemo<ViewCtl | undefined>(() => (zoomOn
    ? { mode: view, onMode: (v) => setView((p) => (v === p && v !== 'fit' ? 'fit' : v)) } // the active one again = back to fit, as on the game page
    : undefined), [zoomOn, view]);
  const hScroll = useRef(0);
  const ownH = useRef(new WeakSet<HTMLElement>()); // pages we moved: their scroll event is not the player's
  const putH = useCallback((el: HTMLElement) => {
    const prev = el.scrollLeft;
    el.scrollLeft = hScroll.current;
    if (el.scrollLeft !== prev) ownH.current.add(el);
  }, []);
  const onHScroll = useCallback((el: HTMLElement) => {
    if (ownH.current.has(el)) { ownH.current.delete(el); return; }
    if (el.scrollWidth <= el.clientWidth || el.scrollLeft === hScroll.current) return;
    hScroll.current = el.scrollLeft;
    pageEls.current.forEach((x) => { if (x && x !== el) putH(x); });
  }, [putH]);
  // the pages are as wide as their pixels from the first frame (sizes from the manifest): all take the shared place at once
  useLayoutEffect(() => { if (mode === 'orig') pageEls.current.forEach((x) => { if (x) putH(x); }); }, [mode, m, putH]);
  // wider than the column = from screen edge to screen edge, like the game page – minus the notebook's docked column
  const bleedRef = useRef<HTMLDivElement | null>(null);
  const [bleed, setBleed] = useState<{ ml: number; w: number } | null>(null);
  const colL = colW && !colRight ? colW : 0;
  const colR = colW && colRight ? colW : 0;
  useLayoutEffect(() => {
    if (mode === 'fit') { setBleed(null); return undefined; }
    const f = () => {
      const el = bleedRef.current?.parentElement;
      if (!el) return;
      const left = el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft);
      setBleed({ ml: Math.round(colL - left), w: Math.max(0, document.documentElement.clientWidth - colL - colR) });
    };
    f();
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, [mode, colL, colR]);
  const getPos = useCallback((): Pos | null => {
    if (interactive) return null;
    const line = window.innerHeight * MID;
    for (let i = 0; i < pageEls.current.length; i++) {
      const el = pageEls.current[i];
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.top <= line && r.bottom >= line) return { page: i, y: Math.round(((line - r.top) / r.height) * 1000) / 1000 };
    }
    return null;
  }, [interactive]);
  const [flash, setFlash] = useState<Pos | null>(null);
  const onJump = useCallback((p: Pos) => {
    const el = pageEls.current[p.page];
    if (!el) return;
    const r = el.getBoundingClientRect();
    // a page's top ("Go to") right under the header; a pick's place at the reading line
    const head = stageRef.current ? 8 : Math.max(0, document.querySelector('header')?.getBoundingClientRect().bottom ?? 0) + 8;
    const by = r.top + p.y * r.height - (p.y === 0 ? head : window.innerHeight * MID);
    // far: at once – a smooth ride past many pages would only load them (and take long)
    (stageRef.current ?? window).scrollBy({ top: by, behavior: Math.abs(by) > window.innerHeight * 2 ? 'instant' as ScrollBehavior : 'smooth' });
    setFlash(p);
    setTimeout(() => setFlash(null), 1600);
  }, []);

  const game = useMemo<NbGame>(() => (interactive
    ? { id: 'lab:interactive', title: 'Some interactive game', link: 'cyoa.cafe/game/some-interactive-game' }
    : { id: `bundle:${key}`, title: m?.title ?? key, link: `cyoa.cafe/game/${key}` }), [interactive, key, m]);

  // the notebook of the game on screen is pulled from the "account" (other devices' entries), old saves come in
  useEffect(() => nbWatch(game.id), [game.id]);
  const oldOn = flags.has('oldImport');
  useEffect(() => { if (oldOn) importOldSaves(LEGACY_KEY, (g) => g === game.id); }, [oldOn, game.id, account, gen]);
  const oldSave = useCallback(() => {
    putOldSave(game.id);
    importOldSaves(LEGACY_KEY, (g) => g === game.id);
    const made = runsOf(game.id).filter((r) => r.from === 'calc').pop();
    if (made) switchRun(game.id, made.id);
  }, [game.id]);
  // postBuild: the lab "posts" into its own thread below the pages; a guest is offered to log in (the fake account)
  const share = useMemo<NbShare>(() => ({
    post: account === 'guest' ? undefined : async (body) => {
      await new Promise((r) => setTimeout(r, 300));
      if (account === 'offline') throw new Error("Couldn't reach cyoa.cafe – try again in a moment");
      addLabComment('you', body);
    },
    login: () => setAccount('user'),
    showComments: () => window.setTimeout(() => jumpTo(commentsRef.current), 50),
  }), [account, setAccount]);
  const pageBar = flags.has('pageBar');

  // chapterBar / goTo: chapters where the text is recognised (the lab's "OCR" data mode), the pages' small pictures
  const [chapters, setChapters] = useState<BarChapter[] | null>(null);
  useEffect(() => {
    if (!m || data !== 'ocr' || interactive) { setChapters(null); return undefined; }
    let off = false;
    ocrChapters(m).then((c) => { if (!off) setChapters(c.length ? c : null); });
    return () => { off = true; };
  }, [m, data, interactive]);
  const nav = useMemo<NbNav | undefined>(() => (m && !interactive
    ? { pages: m.pages.map((p) => ({ w: p.w, h: p.h, thumb: fileUrl(m.key, p.thumb) })), chapters }
    : undefined), [m, interactive, chapters]);
  // barPicks: the open build's picks on the bar, in their currency's colour
  const nbData = useNb2();
  const picksOn = flags.has('barPicks');
  const marks = useMemo<BarMark[] | undefined>(() => {
    if (!picksOn) return undefined;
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
  }, [picksOn, nbData, game.id]);
  const barPages = useCallback(() => pageEls.current.filter((x): x is HTMLDivElement => !!x), []);
  const barAfter = useMemo<BarPart[]>(() => [{ label: 'Comments', el: () => commentsRef.current }], []);

  const top = (<>
          <Stack direction="row" spacing={1} useFlexGap alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 0.75, mb: 1 }}>
            <Typography sx={{ fontWeight: 800 }}>Notebook lab 2</Typography>
            {BUNDLES.map((b) => (
              <Chip key={b.key} size="small" label={<>{b.label} <span style={{ opacity: 0.6 }}>· {b.hint}</span></>}
                color={!interactive && b.key === key ? 'primary' : 'default'} variant={!interactive && b.key === key ? 'filled' : 'outlined'}
                onClick={() => setParams({ key: b.key })} />
            ))}
            <Chip size="small" label="Interactive (no pages)" color={interactive ? 'primary' : 'default'} variant={interactive ? 'filled' : 'outlined'} onClick={() => setParams({ scene: 'interactive' })} />
            <Button size="small" color="inherit" sx={{ opacity: 0.6, ml: 'auto' }} onClick={reset}>Reset</Button>
          </Stack>
          {/* pageBar: the game page's icon row (CyoaPage/GameAdditionalInfo) – the like, similar and flag stand-ins are
              inert; the comments and the calculator buttons are the real ones (CyoaPage/GameJumpButtons) */}
          {pageBar && (
            <Stack direction="row" alignItems="center" spacing={2} useFlexGap sx={{ mb: 1.5, px: 1.5, py: 0.75, borderRadius: 2, border: 1, borderColor: 'divider', bgcolor: 'rgba(255,255,255,.03)', flexWrap: 'wrap' }}>
              <Stack direction="row" alignItems="center" spacing={0.5} sx={{ opacity: 0.45 }}><FavoriteBorder sx={{ fontSize: 22 }} /><Typography sx={{ fontWeight: 700, fontSize: 14 }}>12</Typography></Stack>
              <CommentsButton count={labComments.length + 1} onClick={() => jumpTo(commentsRef.current)} />
              <FilterNone sx={{ fontSize: 20, opacity: 0.45 }} />
              {calcOff && <ShowCalcButton onClick={() => setNbPrefs({ off: false })} />}
              <FlagOutlined sx={{ fontSize: 20, opacity: 0.45 }} />
              <Typography sx={{ fontSize: 12, color: 'text.secondary', ml: 'auto' }}>the game's icon row: like · comments · similar · calculator · flag</Typography>
            </Stack>
          )}
          {/* calcMenu: stands in for the game's description – the only way back once the player hid the calculator */}
          {calcOff && !pageBar && (
            <Stack data-lab="calcMenu" direction="row" alignItems="center" spacing={1} sx={{ mb: 1, p: 1, borderRadius: 2, border: 1, borderColor: 'divider', bgcolor: 'rgba(255,255,255,.03)' }}>
              <Calculate sx={{ opacity: 0.8 }} />
              <Typography sx={{ flex: 1, fontSize: 14 }}>Points calculator <span style={{ opacity: 0.6 }}>– hidden</span></Typography>
              <Button size="small" variant="outlined" onClick={() => setNbPrefs({ off: false })} sx={{ textTransform: 'none' }}>Turn on</Button>
            </Stack>
          )}
  </>);
  const errEl = err && <Alert severity="warning">Bundle “{key}” is not here – start the site with <code>./lab</code> from the repo root.</Alert>;
  const pagesEl = !interactive && m && m.pages.map((p, i) => (
    <PageImg key={i} bundle={m.key} p={p} refCb={(el) => { pageEls.current[i] = el; }} flashY={flash?.page === i ? flash.y : null}
      mode={mode} onHScroll={onHScroll} />
  ));

  return (
    <NbLabContext.Provider value={flags}>
      {own ? (
        <Box ref={stageCb} data-lab="ownZoom" sx={{
          position: 'fixed', inset: 0, zIndex: 1, overflow: 'auto', overscrollBehavior: 'contain', touchAction: 'pan-x pan-y',
          pt: `${headH}px`, pb: '96px', WebkitTapHighlightColor: 'transparent', bgcolor: '#101010',
        }}>
          <Box sx={{ maxWidth: 920, mx: 'auto', px: 1, py: 1 }}>{top}{errEl}</Box>
          <Box ref={canvasRef} sx={{ mx: 'auto', position: 'relative' }}>{pagesEl}</Box>
          {(pageBar || flags.has('postBuild') || flags.has('loadBuild')) && <Box sx={{ maxWidth: 920, mx: 'auto', px: 1 }}><LabComments ref={commentsRef} /></Box>}
          {zoom > 1 && (
            <ButtonBase onClick={fit} sx={{
              position: 'fixed', top: (headGone ? 0 : headH) + 8, right: 8, zIndex: 2, height: 30, px: 1.25, borderRadius: 99, fontSize: 13, fontWeight: 700, transition: 'top .2s ease',
              bgcolor: 'rgba(14,14,14,.85)', color: '#dcdcdc', border: '1px solid rgba(255,255,255,.16)',
            }}>{zoom.toFixed(1)}× · fit</ButtonBase>
          )}
        </Box>
      ) : (
      <Box data-lab={winCol && wide ? 'dockPush' : undefined} sx={{ [colRight ? 'pr' : 'pl']: `${colW}px`, pb: floating ? `${PC_FLOAT_H}px` : wide ? 2 : '96px', minHeight: '100vh' }}>
        <Box sx={{ maxWidth: 920, mx: 'auto', px: { xs: 1, sm: 2 }, py: 1 }}>
          {top}
          {errEl}
          {interactive && (
            <Box sx={{ height: '70vh', borderRadius: 2, border: 1, borderColor: 'divider', display: 'grid', placeItems: 'center', color: 'text.secondary', p: 2, textAlign: 'center' }}>
              The game iframe would be here. The notebook works the same, only without pages: no “Page N” groups, no jumps.
            </Box>
          )}
          {mode === 'fit' && pagesEl}
        </Box>
        {/* gameZoom: wider than the column – the whole free width (the notebook's docked column is padding above) */}
        {mode !== 'fit' && <Box ref={bleedRef} data-lab="gameZoom" sx={bleed ? { width: bleed.w, ml: `${bleed.ml}px` } : undefined}>{pagesEl}</Box>}
        {(pageBar || flags.has('postBuild') || flags.has('loadBuild')) && (
          <Box sx={{ maxWidth: 920, mx: 'auto', px: { xs: 1, sm: 2 }, pb: 2 }}><LabComments ref={commentsRef} /></Box>
        )}
      </Box>
      )}
        {(interactive || m) && (
          <NotebookV2 key={`${game.id}:${gen}`} game={game} manifest={interactive || data === 'plain' ? null : m} wide={wide} getPos={getPos} onJump={onJump} view={viewCtl} share={share} nav={nav} />
        )}
        {/* chapterBar: the page's scrollbar – a stripe per chapter (recognised text) or per page */}
        {flags.has('chapterBar') && m && !interactive && (
          <ChapterBar key={`${m.key}:${own}`} pages={barPages} chapters={chapters} marks={marks} after={barAfter} scroller={own ? stageEl : null} right={colR} />
        )}
      <LabPanel flags={flags} setFlags={setFlags} data={data} setData={setData} games={BUNDLES.map((b) => ({ key: b.key, label: b.label }))}
        current={interactive ? '' : key} onGame={(k) => setParams({ key: k })} onReset={reset}
        account={account} setAccount={setAccount} onOldSave={oldSave} server={() => { const x = labServerStats(game.id); return `in the "account" for this game: ${x.runs} builds, ${x.events} entries, revision ${x.rev}`; }} />
    </NbLabContext.Provider>
  );
}

// mode (gameZoom): fit – as wide as the column; wide – as the free width; orig – its own pixels, the page a sideways
// scroller (auto margins: centred while it fits, from the left edge when it doesn't)
function PageImg({ bundle, p, refCb, flashY, mode = 'fit', onHScroll }: {
  bundle: string; p: BundlePage; refCb: (el: HTMLDivElement | null) => void; flashY: number | null; mode?: GameView; onHScroll?: (el: HTMLElement) => void;
}) {
  const orig = mode === 'orig';
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const need = Math.min(1920, (orig ? p.w : mode === 'wide' ? vw : Math.min(vw, 920)) * dpr);
  return (
    <Box ref={refCb} onScroll={orig && onHScroll ? (e) => onHScroll(e.currentTarget) : undefined}
      sx={{ position: 'relative', mb: 1, lineHeight: 0, ...(orig ? { overflowX: 'auto', overflowY: 'hidden', overscrollBehaviorX: 'contain' } : {}) }}>
      <Box sx={{ position: 'relative', ...(orig ? { width: p.w, mx: 'auto' } : {}) }}>
        {p.tiles.map((t, j) => {
          const tiers = Object.keys(t.src).map(Number).sort((a, b) => a - b);
          const w = tiers.find((x) => x >= need) ?? tiers[tiers.length - 1];
          return <img key={j} src={fileUrl(bundle, t.src[String(w)])} alt="" loading="lazy" style={{ width: '100%', display: 'block', aspectRatio: `${p.w} / ${t.h}` }} />;
        })}
        {flashY != null && <Box sx={{ position: 'absolute', left: 0, right: 0, top: `calc(${flashY * 100}% - 40px)`, height: 80, border: '3px solid #ffa726', borderRadius: 2, pointerEvents: 'none', animation: 'nbFlash 1.6s', '@keyframes nbFlash': { from: { opacity: 1 }, to: { opacity: 0 } } }} />}
      </Box>
    </Box>
  );
}
