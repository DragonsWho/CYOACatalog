// Notebook v2 UI (lab). Phone: a lazy points bar (− value +) over the safe area; tap ✎ for the sheet
// with the build and the input line. PC (wide): a column on the LEFT (the right edge is the chat's).
// Spec: wiki/components/notebook-build-format.md. Built for an open phone keyboard: the sheet sits on
// top of it (visualViewport) and a row of buttons above the keyboard types the awkward characters.
// Lab variants (lab/flags.ts): every switch keeps the previous design working while it is off.

import { Fragment, ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as RKeyboardEvent } from 'react';
import {
  Box, Button, ButtonBase, ButtonGroup, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, InputBase, Menu, MenuItem, Snackbar, Stack,
  TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import Undo from '@mui/icons-material/Undo';
import Close from '@mui/icons-material/Close';
import EditNote from '@mui/icons-material/EditNote';
import ContentCopy from '@mui/icons-material/ContentCopy';
import NorthEast from '@mui/icons-material/NorthEast';
import Add from '@mui/icons-material/Add';
import KeyboardArrowDown from '@mui/icons-material/KeyboardArrowDown';
import ChatBubbleOutline from '@mui/icons-material/ChatBubbleOutline';
import Casino from '@mui/icons-material/Casino';
import History from '@mui/icons-material/History';
import ArrowBack from '@mui/icons-material/ArrowBack';
import Settings from '@mui/icons-material/SettingsOutlined';
import DoNotTouchOutlined from '@mui/icons-material/DoNotTouchOutlined';
import { setStaticMode } from '../../../utils/staticMode';
import EditOutlined from '@mui/icons-material/EditOutlined';
import VisibilityOutlined from '@mui/icons-material/VisibilityOutlined';
import ChevronLeft from '@mui/icons-material/ChevronLeft';
import ChevronRight from '@mui/icons-material/ChevronRight';
import VisibilityOff from '@mui/icons-material/VisibilityOffOutlined';
import SwapHoriz from '@mui/icons-material/SwapHoriz';
import OpenInFull from '@mui/icons-material/OpenInFull';
import DragIndicator from '@mui/icons-material/DragIndicator';
import { FreeList, loadFree } from './FreeOrder';
import MoreHoriz from '@mui/icons-material/MoreHoriz';
import AlignHorizontalLeft from '@mui/icons-material/AlignHorizontalLeft';
import AlignHorizontalRight from '@mui/icons-material/AlignHorizontalRight';
import RestartAlt from '@mui/icons-material/RestartAlt';
import UnfoldLess from '@mui/icons-material/UnfoldLess';
import UnfoldMore from '@mui/icons-material/UnfoldMore';
import StickyNote from '@mui/icons-material/StickyNote2Outlined';
import FitScreen from '@mui/icons-material/FitScreen';
import AspectRatio from '@mui/icons-material/AspectRatio';
import ZoomOutMap from '@mui/icons-material/ZoomOutMap';
import ContentPaste from '@mui/icons-material/ContentPaste';
import AutoStoriesOutlined from '@mui/icons-material/AutoStoriesOutlined';
import StyleOutlined from '@mui/icons-material/StyleOutlined';
import Checklist from '@mui/icons-material/Checklist';
import CheckBox from '@mui/icons-material/CheckBox';
import CheckBoxOutlineBlank from '@mui/icons-material/CheckBoxOutlineBlank';
import IndeterminateCheckBox from '@mui/icons-material/IndeterminateCheckBox';
import DriveFileMoveOutlined from '@mui/icons-material/DriveFileMoveOutlined';
import { mkAsk, useMkSignal } from '../../Markup/ask';
import { useMk } from '../../Markup/store';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import type { BundleManifest } from '../../StaticViewer/bundle';
import {
  Cost, Cur, cardName, Intent, Issue, MINUS, Parsed, autoShort, fmt, isCardLine, nameForUnit, parseLine, parseMd, renderIntent, renderMd, resolveUnit, rollDice, round2, sgn, unitOf,
} from './format';
import {
  CardRef, CurState, Group, Line, Pos, Run, State, activeRun, addCurrency, addPick, buildText, deleteRun, derive, dropIds, editLine, editNote, ensureRun, moveToSec, newRun,
  patchCurrency, push, restore, restoreRun, rollParts, runsOf, secStatus, setView, snapshot as snapshotData, switchRun, teachUnit, undoLast, useNb2,
} from './store';
import { FromLine, NbShare, PasteDialog, PostDialog, SaveIcon, runTag } from './ShareUi';
import { setMdRead } from './share';
import Md from './Md';
import GoToDialog, { NbNav } from './GoTo';
import { nbRegisterHost } from './bridge';
import { GLOW_COLORS, PIN_AURAS, PIN_COLORS, PIN_SIZES, PinAura, flashPin, glowOf, onEditAsk, pinsOf, resetPinLook, setPinLook, takeEdit, usePinLook } from './pins';
// dot: a note's dot will pulse there; box: a card's frame (page fractions x0 y0 x1 y1) pulses – no band across the page
export interface JumpOpts { dot?: boolean; box?: [number, number, number, number] }
import { Sugg, filterSugg, filterSuggScreen, normLabel, ocrSuggestions, screenSugg } from './suggest';
import { useGameLab } from '../../GameLab/flags';
import { useNbLab } from './lab/flags';
import { PC_W, WIN_DEF, setNbPrefs, useNbPrefs } from './prefs';
import PcWindow, { WinCtx } from './PcWindow';
import { usePin } from './pin';
import { useHold } from './hold';
import CurPanel, { CurMode } from './CurPanel';
import { DICE_DEFAULT, DiceRow, Fresh, PointsList, ROW_LABEL_W, SheetTools, addPointsRow, quickRoll } from './Points';
import {
  BAR_BG, BTN_BD, BTN_BG, FG, FIELD_BG, Field, LINE, MENU_BG, Num, ORANGE, PANEL_BD, PANEL_BG, PmBtn, RED, SqBtn, ToastLine, ToastMsg, Z, negLine, negText,
} from './look';

export interface NbGame { id: string; title: string; link: string }
// The game page's view modes for static pages (CyoaPage/GameContent): fit the page column / the screen width / 1:1
export type GameView = 'fit' | 'wide' | 'orig';
export interface ViewCtl { mode: GameView; onMode: (m: GameView) => void }
export interface NbProps {
  game: NbGame;
  manifest: BundleManifest | null;
  wide: boolean;                       // PC column instead of the bar + sheet
  getPos: () => Pos | null;            // what is on screen now (static pages); null on interactive
  onJump: (pos: Pos, o?: JumpOpts) => void;
  view?: ViewCtl;                      // lab gameZoom: the page's view modes, shown in the notebook's head on PC
  share?: NbShare;                     // posting to the game's comments, logging in (the page knows how)
  nav?: NbNav;                         // lab goTo: the game's pages (small pictures) and recognised chapters
}
export type { NbShare };

const COARSE = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
const STEPS = [1, 5, 10];
const pd = (e: { preventDefault: () => void }) => e.preventDefault(); // keep the keyboard up

function useKeyboardInset(): { inset: number; height: number } {
  const [v, setV] = useState({ inset: 0, height: typeof window !== 'undefined' ? window.innerHeight : 800 });
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const f = () => setV({ inset: Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)), height: Math.round(vv.height) });
    f();
    vv.addEventListener('resize', f);
    vv.addEventListener('scroll', f);
    return () => { vv.removeEventListener('resize', f); vv.removeEventListener('scroll', f); };
  }, []);
  return v;
}

const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
// buildTools: the folded sections of a build (lower-case titles), per browser
function foldsOf(run: string): ReadonlySet<string> {
  try { const a: unknown = JSON.parse(lsGet(`nb2.fold.${run}`) ?? '[]'); return new Set(Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : []); } catch { return new Set(); }
}

// ---------------------------------------------------------------- lazy series: +1 +1 +1 = one entry

interface Pending { cur: string; delta: number; pos: Pos | null }
interface Series { pending: Pending | null; bump: (c: CurState, delta: number) => void; flush: () => void }

// a series of taps on one currency = ONE entry, written when the fingers rest / the view moves on
function useSeries(run: () => string, getPos: () => Pos | null): Series {
  const [pending, setPending] = useState<Pending | null>(null);
  const pendRef = useRef<Pending | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    const p = pendRef.current;
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    pendRef.current = null;
    setPending(null);
    if (!p || !p.delta) return;
    addPick(run(), { label: '', costs: [{ cur: p.cur, delta: p.delta }], times: 1, memo: '', sec: null, src: 'bar', pos: p.pos ?? undefined });
  }, [run]);
  useEffect(() => () => { flush(); }, [flush]);
  useEffect(() => {
    const onScroll = () => {
      const was = pendRef.current?.pos;
      if (!was) return;
      const now = getPos();
      if (now && (now.page !== was.page || Math.abs(now.y - was.y) > 0.25)) flush();
    };
    // capture: the game may scroll in its own frame (lab: ownZoom), scroll events don't bubble
    document.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => document.removeEventListener('scroll', onScroll, { capture: true });
  }, [flush, getPos]);
  const bump = useCallback((c: CurState, delta: number) => {
    if (pendRef.current && pendRef.current.cur !== c.id) flush();
    const base = pendRef.current ?? { cur: c.id, delta: 0, pos: getPos() };
    const next = { ...base, delta: round2(base.delta + delta) };
    pendRef.current = next;
    setPending(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 2500);
    try { navigator.vibrate?.(8); } catch { /* no haptics */ }
  }, [flush, getPos]);
  return { pending, bump, flush };
}

// ---------------------------------------------------------------- the notebook

export default function NotebookV2({ game, manifest, wide, getPos, onJump, view, share, nav }: NbProps) {
  const lab = useNbLab();
  const mdOn = useGameLab()('mdLine');
  useEffect(() => { setMdRead(mdOn); return () => setMdRead(true); }, [mdOn]);
  const d = useNb2();
  const runId = activeRun(d, game.id);
  const memos = lab('takeMemos');
  const st = useMemo(() => (runId ? derive(d, runId, { memos }) : null), [d, runId, memos]);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<ToastMsg | null>(null);
  const toast = useCallback((text: string, undo?: () => void) => setMsg({ text, undo, n: Date.now() }), []);
  const [curEdit, setCurEdit] = useState<{ cur: CurState | null; focusStart?: boolean } | null>(null);
  const [curMode, setCurMode] = useState<CurMode | null>(null);
  const run = useCallback(() => ensureRun(game.id), [game.id]);
  const series = useSeries(run, getPos);
  // calcMenu: ⚙ in the head; hidden = gone until the game description's button turns it back on
  const prefs = useNbPrefs();
  const off = lab('calcMenu') && prefs.off;
  // pcWindow: one window to move and resize; it replaces the column (pcPanel) and its folded bar
  const pcWin = wide && lab('pcWindow');
  const pcAll = wide && lab('pcPanel') && !pcWin;
  const folded = pcAll && prefs.folded;
  const hideCalc = () => { series.flush(); setNbPrefs({ off: true }); setMsg({ text: 'Calculator hidden – the calculator button by the ♥ under the cover brings it back', undo: () => setNbPrefs({ off: false }), n: Date.now() }); };
  // gameZoom: the game's view modes live in the notebook's head on PC. With no head on screen (calculator hidden,
  // folded into the bar, the window shrunk to S) they stand where they always were – bottom right of the page.
  const zoom = wide && lab('gameZoom') && view ? view : null;
  const [zoomInHead, setZoomInHead] = useState(true);
  const zoomFixed = !!zoom && (off || folded || !zoomInHead);
  const [hintSeen, setHintSeen] = useState(() => lsGet('nb2.hint.cur') === '1');
  const seeHint = () => { lsSet('nb2.hint.cur', '1'); setHintSeen(true); };
  const pts = lab('pointsList');
  const [ptsHint, setPtsHint] = useState(() => lsGet('nb2.hint.pts') === '1');
  const seePtsHint = () => { lsSet('nb2.hint.pts', '1'); setPtsHint(true); };
  const [fresh, setFresh] = useState<Fresh | null>(null);         // pointsList: the row just added, waiting for its name / start
  const [openRow, setOpenRow] = useState<string | null>(null);   // pointsList: the currency whose ⋯ is open
  // ptsMode: points + dice are a mode of the sheet, not always on screen; quickAdd: ✎ = type at once, Add closes
  const ptsM = pts && lab('ptsMode');
  const [sheetMode, setSheetMode] = useState<'log' | 'points'>('log');
  const [quick, setQuick] = useState(false);
  const diceKey = `nb2.dice.${game.id}`;
  const [diceF, setDiceFState] = useState(() => lsGet(diceKey) || DICE_DEFAULT);
  const setDiceF = (f: string) => { lsSet(diceKey, f); setDiceFState(f); };

  // currencies: the sheet's points list (pointsList), the panel (curPanel) or the old dialog
  const onCur = (m: CurMode) => {
    series.flush();
    if (pts) { if (m.k !== 'cur') addPoints(m.k === 'setup' || !st?.curs.length); return; } // a number never opens anything
    if (lab('curPanel')) { setCurMode(m); if (m.k === 'cur') seeHint(); return; }
    if (m.k === 'cur') setCurEdit({ cur: st?.curs.find((c) => c.id === m.id) ?? null });
    else setCurEdit({ cur: null, focusStart: true });
  };
  const openCur = (c: CurState | null, focusStart?: boolean) => {
    if (pts) {
      if (!c) { onCur({ k: st?.curs.length ? 'new' : 'setup' }); return; }
      setOpenRow(c.id); // made from a typed price: its start is one tap away once the keyboard goes down
      if (focusStart) toast(`${c.name} added – set its start under Points`);
      return;
    }
    if (lab('curPanel')) onCur(c ? { k: 'cur', id: c.id } : { k: st?.curs.length ? 'new' : 'setup' });
    else setCurEdit({ cur: c, focusStart });
  };
  // pointsList: like CYOA Calc's "Add Row" – the row appears at once, the cursor in its name (or, the first time, its start)
  // toPts (window): a small window shows the new row in its points mode; a tall one has the rows in sight already
  function addPoints(setup: boolean, toPts = true) {
    series.flush();
    setOpenRow(null);
    setFresh(addPointsRow(run, st, setup));
    if (pcWin ? toPts : ptsM) setSheetMode('points');
    setQuick(false);
    setOpen(true);
  }
  const rollNow = () => { series.flush(); const t = quickRoll(run, diceF, getPos()); if (t) toast(t); };
  const roll = lab('barDice') ? rollNow : undefined;

  const openSheet = () => { series.flush(); setCurMode(null); setSheetMode('log'); setQuick(lab('quickAdd')); setOpen(true); if (pts) seePtsHint(); };
  const closeSheet = () => { setCurMode(null); setFresh(null); setSheetMode('log'); setQuick(false); setOpen(false); };
  // the page's other parts (a build card in the comments) can open the notebook – it un-hides itself for that
  const openRef = useRef<(t?: string) => void>(() => {});
  openRef.current = (t) => { series.flush(); setNbPrefs({ off: false }); setCurMode(null); setSheetMode('log'); setQuick(false); setOpen(true); if (t) toast(t); };
  const jumpRef = useRef(onJump);
  jumpRef.current = onJump;
  useEffect(() => nbRegisterHost({ game: game.id, gameTitle: game.title, open: (t) => openRef.current(t), jump: (p) => jumpRef.current(p), toast }), [game.id, game.title, toast]);
  // quickAdd: the line written from a ✎ tap closes the sheet – back to the game, Undo on the bar
  const onAdded = (said: string, ids: string[]) => {
    if (!quick) return false;
    const r = run();
    closeSheet();
    toast(said.startsWith('🎲') ? said : `✓ ${said}`, () => dropIds(r, ids));
    return true;
  };

  // backClose: system Back closes the top layer (panel, then sheet) instead of leaving the game.
  // A manual close leaves its history entry; the next layer reuses it (the chat drawer's ladder).
  const inPts = open && ptsM && sheetMode === 'points';
  const depth = (open ? 1 : 0) + (curMode ? 1 : 0) + (inPts ? 1 : 0);
  const layer = lab('backClose') && !wide && depth > 0;
  const closeTop = useRef(() => {});
  closeTop.current = () => { if (curMode) setCurMode(null); else if (inPts) setSheetMode('log'); else closeSheet(); };
  useEffect(() => {
    if (!layer) return undefined;
    if (!window.history.state?.nbLayer) window.history.pushState({ ...window.history.state, nbLayer: true }, '');
    const onPop = () => closeTop.current();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [layer, depth]);

  // OCR suggestions load once the notebook is opened (bundles can be 100 pages)
  const [ocr, setOcr] = useState<Sugg[]>([]);
  // a static with no card markup (on the site: no bundle at all) – the head says so where Fix cards would be. While a
  // marked game's bundle loads this is the same icon, greyed; it turns live once the markup is up (mkSignal)
  const unmapped = useGameLab()('cards') && !manifest?.pages.some((p) => p.markup);
  const aiNames = useGameLab()('aiNames'); // game lab: card names + prices read by Sonnet (bundle names files)
  const wantOcr = open || wide || !!curMode;
  useEffect(() => {
    if (!manifest || !wantOcr) return undefined;
    let off = false;
    ocrSuggestions(manifest, aiNames).then((s) => !off && setOcr(s)).catch(() => {});
    return () => { off = true; };
  }, [manifest, wantOcr, aiNames]);
  // what the recognised text prices things in: offered as names when a currency is created
  const ocrUnits = useMemo(() => {
    const n = new Map<string, number>();
    for (const s of ocr) for (const c of s.costs) if (c.unit) { const u = nameForUnit(c.unit); n.set(u, (n.get(u) ?? 0) + 1); }
    return [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([u]) => u);
  }, [ocr]);

  // toasts inside the pinned layer: readable while zoomed; the PC window keeps them by itself, next to the line
  const inline = (lab('zoomPin') && !wide) || pcWin;
  const toastEl = inline && msg ? <ToastLine key={msg.n} t={msg} onDone={() => setMsg(null)} /> : null;
  const hintOn = !open && (st?.curs.length ?? 0) > 0 && (pts ? !ptsHint : lab('curPanel') && !hintSeen && !curMode);
  const hintEl = !hintOn ? null : pts
    ? <HintLine lab="pointsList" text="Rename points, add another kind or roll dice – in the notebook ✎" onClose={seePtsHint} />
    : <HintLine lab="curPanel" text="Tap the number to type an amount, rename, add or remove points" onClose={seeHint} />;
  const above = toastEl || hintEl ? <>{toastEl}{hintEl}</> : null;
  const curPanelEl = curMode ? (
    <CurPanel st={st} run={run} mode={curMode} getPos={getPos} onMode={setCurMode} toast={toast} flush={series.flush}
      area={lab('noAutofill')} showStep={lab('holdRepeat')} found={ocrUnits} />
  ) : null;

  const panelFor = (win?: WinCtx) => (
    <Panel
      st={st} game={game} ocr={ocr} view={d.view} getPos={getPos} onJump={onJump} run={run} toast={toast}
      onClose={wide ? undefined : closeSheet} onCur={onCur} openCur={openCur}
      curPanel={open || wide ? curPanelEl : null}
      runs={runsOf(game.id)} onNewRun={() => newRun(game.id)} onSwitchRun={(r) => switchRun(game.id, r)}
      series={series} found={ocrUnits} fresh={fresh} onAdd={addPoints} onFreshDone={() => setFresh(null)} openRow={openRow} onOpenRow={setOpenRow}
      dice={diceF} onDice={setDiceF} pcAll={pcAll} onHideCalc={lab('calcMenu') ? hideCalc : undefined} zoom={zoom} onZoomInHead={setZoomInHead}
      mode={sheetMode} onMode={(m) => { setSheetMode(m); setQuick(false); }} quick={quick} onBrowse={() => setQuick(false)} onAdded={onAdded}
      share={share} nav={nav} unmapped={unmapped}
      win={win} chips={win && (
        <ChipGrid st={st} series={series} cols={win.cols} side={win.toolsSide} xs={win.tier === 'XS'} rollLabel={diceF} onRoll={rollNow}
          onSetup={() => { series.flush(); setSheetMode('points'); }} onAdd={() => addPoints(true)} />
      )}
    />
  );
  const panel = panelFor();

  let phone: ReactNode = null;
  if (!wide) {
    if (open) phone = lab('sheetFit') ? <FitSheet above={above}>{panel}</FitSheet> : <Sheet above={above}>{panel}</Sheet>;
    else if (lab('slimBar')) {
      phone = <SlimBar st={st} series={series} panel={curPanelEl} above={above} onCur={onCur} onOpen={openSheet} toast={toast}
        numOpens={!pts} onRoll={roll} rollLabel={diceF} />;
    } else {
      phone = <LazyBar st={st} series={series} run={run} getPos={getPos} panel={curPanelEl} above={above} onCur={onCur} onOpen={openSheet} />;
    }
  }

  const right = pcAll && prefs.side === 'right';
  return (
    <>
      {off ? null : pcWin ? (
        <PcWindow key={st?.run.id ?? ''} n={st?.curs.length ?? 0} tone={lab('winTone')} split={lab('winSplit')} fold={lab('ptsFold')} bar={lab('winBar')} toast={toastEl}>{(w) => panelFor(w)}</PcWindow>
      ) : folded ? (
        <FloatBar st={st} series={series} ocr={ocr} run={run} getPos={getPos} toast={toast} onAdd={() => { setNbPrefs({ folded: false }); addPoints(true); }}
          onRoll={roll} rollLabel={diceF} />
      ) : wide ? (
        <Box component="aside" aria-label="Notebook" sx={{
          position: 'fixed', [right ? 'right' : 'left']: 0, top: 0, bottom: 0, width: PC_W, zIndex: Z, bgcolor: 'background.paper',
          [right ? 'borderLeft' : 'borderRight']: 1, borderColor: 'divider', display: 'flex', flexDirection: 'column',
        }}>{panel}</Box>
      ) : phone}
      {zoomFixed && zoom && <ViewModes ctl={zoom} fixed />}
      {curEdit && !off && <CurrencyDialog st={st} run={run} cur={curEdit.cur} focusStart={!!curEdit.focusStart} onClose={() => setCurEdit(null)} />}
      {(!inline || off) && (
        <Snackbar open={!!msg} autoHideDuration={msg?.undo ? 6000 : 2200} onClose={() => setMsg(null)} message={msg?.text} anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
          action={msg?.undo ? <Button size="small" onClick={() => { msg.undo?.(); setMsg(null); }}>Undo</Button> : undefined} />
      )}
    </>
  );
}

// toasts / hints float above a pinned layer without moving it
function Above({ children }: { children: ReactNode }) {
  return (
    <Box sx={{
      position: 'absolute', left: 0, right: 0, bottom: '100%', pb: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.75,
      pointerEvents: 'none', '& > *': { pointerEvents: 'auto' },
    }}>{children}</Box>
  );
}

function HintLine({ text, lab, onClose }: { text: string; lab: string; onClose: () => void }) {
  return (
    <ButtonBase data-lab={lab} onClick={onClose} sx={{
      maxWidth: 'calc(100% - 24px)', px: 1.5, py: 0.75, borderRadius: '10px', bgcolor: '#1b2730', border: '1px solid #4fc3f766', color: '#e3f2fd',
      fontSize: 13, gap: 1, boxShadow: '0 4px 14px rgba(0,0,0,.5)', textAlign: 'left',
    }}>
      <span>{text}</span>
      <Close sx={{ fontSize: 16, opacity: 0.7, flexShrink: 0 }} />
    </ButtonBase>
  );
}

// ---------------------------------------------------------------- phone sheet (sits on the keyboard)

function Sheet({ children, above }: { children: ReactNode; above: ReactNode }) {
  const lab = useNbLab();
  const { inset, height } = useKeyboardInset();
  const [pinRef] = usePin(lab('zoomPin'), { hideFast: lab('fastHide') });
  const kb = inset > 80;
  return (
    <Box ref={pinRef} role="dialog" aria-label="Notebook" sx={{
      position: 'fixed', left: 0, right: 0, bottom: kb ? `${inset}px` : 0, zIndex: Z,
      height: kb ? `${Math.max(200, height - 8)}px` : '72vh', maxHeight: kb ? undefined : '72vh',
      bgcolor: 'background.paper', borderTop: 1, borderColor: 'divider', borderRadius: '14px 14px 0 0',
      boxShadow: '0 -8px 30px rgba(0,0,0,.5)', display: 'flex', flexDirection: 'column',
      pb: kb ? 0 : 'env(safe-area-inset-bottom)',
    }}>{above && <Above>{above}</Above>}{children}</Box>
  );
}

// sheetFit: as tall as what is in it; with the keyboard up the game stays visible above
function FitSheet({ children, above }: { children: ReactNode; above: ReactNode }) {
  const lab = useNbLab();
  const [pinRef, pin] = usePin(lab('zoomPin'), { kb: true, hideFast: lab('fastHide') });
  // round 2: taller – the build must stay readable while typing; a strip of the game stays above
  const max = pin.kb ? Math.max(240, pin.visH - 84) : Math.round(pin.visH * 0.8);
  return (
    <Box ref={pinRef} role="dialog" aria-label="Notebook" data-lab="sheetFit zoomPin" sx={{
      position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: Z, maxHeight: `${max}px`, display: 'flex', flexDirection: 'column', touchAction: 'manipulation',
      bgcolor: PANEL_BG, color: FG, borderTop: `1px solid ${PANEL_BD}`, borderRadius: '14px 14px 0 0', boxShadow: '0 -8px 30px rgba(0,0,0,.5)',
      pb: pin.kb ? 0 : 'env(safe-area-inset-bottom, 0px)',
    }}>{above && <Above>{above}</Above>}{children}</Box>
  );
}

// ---------------------------------------------------------------- slimBar: − 7p + like the cheat menu's point bar

function SlimBar({ st, series, panel, above, onCur, onOpen, onHide, toast, numOpens, onRoll, rollLabel }: {
  st: State | null; series: Series; panel: ReactNode; above: ReactNode; onCur: (m: CurMode) => void; onOpen: () => void;
  onHide?: () => void; toast: (text: string, undo?: () => void) => void;
  numOpens: boolean;      // tap on a number opens its panel (curPanel); pointsList: numbers only show
  onRoll?: () => void;    // barDice: a quick roll of the sheet's formula
  rollLabel: string;
}) {
  const lab = useNbLab();
  const mkSig = useMkSignal();
  const [pinRef, pin] = usePin(lab('zoomPin'), { kb: true, hideFast: lab('fastHide') });
  const hold = lab('holdRepeat');
  const curs = st?.curs ?? [];
  const canUndo = !!st?.lastLive || !!series.pending;
  const undo = () => {
    series.flush();
    const fresh = st ? derive(snapshotData(), st.run.id) : null;
    const last = fresh?.lastLive;
    if (!fresh || !last) return;
    const item = fresh.journal.find((j) => j.ev.id === last.id);
    undoLast(fresh.run.id, fresh);
    toast(`Took back: ${item?.text || 'the last entry'}`, () => restore(fresh.run.id, last.id));
  };
  const [spin, setSpin] = useState(0);
  // bar6: up to 6 currencies in two lines of three, no ↶ (author, round 4); the die (barDice) stands under ✎
  const six = lab('bar6');
  const soft = lab('softPM');
  const n = curs.length;
  const cols = n <= 3 ? Math.max(1, n) : n === 4 ? 2 : 3;
  const rows2 = six && n > cols;
  const pad = six ? 8 : onRoll ? 6 : 8;
  const die = onRoll && (
    <SqBtn data-lab="barDice" label={`Roll ${rollLabel}`} onClick={() => { onRoll(); setSpin((x) => x + 1); }}
      sx={{ width: rows2 ? 34 : 26, ml: six ? 0 : '-2px', color: '#fc3447' }}>
      <Casino key={spin} sx={spin ? { animation: 'nbRoll .4s ease-out', '@keyframes nbRoll': { from: { transform: 'rotate(-200deg) scale(.7)' }, to: { transform: 'none' } } } : undefined} />
    </SqBtn>
  );
  const ctl = (c: CurState) => (
    <CurCtl key={c.id} c={c} pend={series.pending?.cur === c.id ? series.pending.delta : 0} hold={hold} tight={!!onRoll || six} soft={soft}
      onStep={(sign) => series.bump(c, sign * (hold ? c.step ?? 1 : 1))} onNum={numOpens ? () => onCur({ k: 'cur', id: c.id }) : undefined} />
  );
  // game lab barCenter: the points stand in the middle of the SCREEN (not of the room between ✎ and the right edge),
  // shifted only as far as they must when they don't fit
  const centerOn = useGameLab()('barCenter');
  const rowRef = useRef<HTMLDivElement | null>(null);
  const areaRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [dx, setDx] = useState(0);
  useLayoutEffect(() => {
    if (!centerOn) { setDx(0); return undefined; }
    const f = () => {
      const row = rowRef.current, area = areaRef.current, inner = innerRef.current;
      if (!row || !area || !inner) return;
      const rr = row.getBoundingClientRect();
      const ar = area.getBoundingClientRect();
      const want = rr.left + rr.width / 2 - (ar.left + ar.width / 2);
      const room = Math.max(0, (ar.width - inner.offsetWidth) / 2);
      setDx(Math.round(Math.max(-room, Math.min(room, want))));
    };
    f();
    const ro = new ResizeObserver(f);
    for (const r of [rowRef, areaRef, innerRef]) if (r.current) ro.observe(r.current);
    return () => ro.disconnect();
  }, [centerOn, six, n]);
  const count = !n && (
    <ButtonBase onClick={() => onCur({ k: 'setup' })} sx={{ height: 34, px: 1.5, gap: 0.75, borderRadius: '7px', border: `1px solid ${BTN_BD}`, bgcolor: BTN_BG, fontWeight: 700, fontSize: 14 }}>
      <Add sx={{ fontSize: 18 }} />Count points
    </ButtonBase>
  );
  return (
    <Box ref={pinRef} data-lab="slimBar zoomPin" data-nb-bottom="" sx={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: Z }}>
      {above && <Above>{above}</Above>}
      {panel && <Box sx={{ maxHeight: `${Math.max(200, pin.visH - 60)}px`, overflowY: 'auto', overscrollBehavior: 'contain' }}>{panel}</Box>}
      <Box ref={rowRef} sx={{
        // barDice: a little tighter, so two currencies (100g and 20m) still fit one line on a 360px phone
        display: 'flex', alignItems: 'center', gap: !six && onRoll ? '6px' : 1, minHeight: 46,
        pl: `calc(env(safe-area-inset-left, 0px) + ${pad}px)`, pr: `calc(env(safe-area-inset-right, 0px) + ${pad}px)`,
        pt: '6px', pb: 'calc(env(safe-area-inset-bottom, 0px) + 6px)',
        bgcolor: BAR_BG, color: FG, borderTop: `1px solid ${LINE}`, boxShadow: panel ? 'none' : '0 -4px 18px rgba(0,0,0,.45)',
        touchAction: 'manipulation', userSelect: 'none', WebkitUserSelect: 'none',
      }}>
        {six ? (
          <Box sx={{ display: 'flex', flexDirection: rows2 ? 'column' : 'row', gap: rows2 ? '6px' : '4px', flexShrink: 0 }}>
            <SqBtn red label="Open the notebook" onClick={onOpen}><EditNote /></SqBtn>
            {die}
          </Box>
        ) : (
          <>
            <SqBtn red label="Open the notebook" onClick={onOpen}><EditNote /></SqBtn>
            {die}
          </>
        )}
        {centerOn ? (
          <Box ref={areaRef} data-lab="barCenter" sx={{ flex: 1, minWidth: 0, display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
            <Box ref={innerRef} sx={{
              maxWidth: '100%', transform: `translateX(${dx}px)`, alignItems: 'center',
              ...(six ? { display: 'inline-grid', gridTemplateColumns: `repeat(${cols}, auto)`, gap: '6px 10px', justifyItems: 'center' }
                : { display: 'inline-flex', flexWrap: 'wrap', justifyContent: 'center', gap: onRoll ? '8px' : '8px 12px' }),
            }}>
              {curs.map(ctl)}
              {count}
            </Box>
          </Box>
        ) : six ? (
          <Box data-lab="bar6" sx={{ flex: 1, minWidth: 0, display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: '6px 4px', alignItems: 'center', justifyItems: 'center' }}>
            {curs.map(ctl)}
            {count}
          </Box>
        ) : (
          <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: onRoll ? '8px' : '8px 12px' }}>
            {curs.map(ctl)}
            {count}
          </Box>
        )}
        {!six && <SqBtn label="Take back the last entry" onClick={undo} disabled={!canUndo} sx={{ opacity: canUndo ? 1 : 0.35 }}><Undo /></SqBtn>}
        {mkSig.live && (
          <SqBtn data-lab="cards" label={mkSig.mode === 'markup' ? 'Back to playing' : 'Fix the cards'} aria-pressed={mkSig.mode === 'markup'} onClick={() => mkAsk('toggle')}
            sx={mkSig.mode === 'markup' ? { bgcolor: '#fff', color: '#111', borderColor: '#fff' } : undefined}><StyleOutlined /></SqBtn>
        )}
        {onHide && <SqBtn label="Hide the points bar" onClick={onHide}><KeyboardArrowDown /></SqBtn>}
      </Box>
    </Box>
  );
}

function CurCtl({ c, pend, hold, tight, soft, onStep, onNum }: {
  c: CurState; pend: number; hold: boolean; tight?: boolean; soft?: boolean; onStep: (sign: 1 | -1) => void; onNum?: () => void;
}) {
  const minus = useHold(() => onStep(-1), hold);
  const plus = useHold(() => onStep(1), hold);
  const v = round2(c.value + pend);
  const unit = c.short[0] ?? c.name;
  const step = hold ? c.step ?? 1 : 1;
  // pointsList: the number only shows – a finger that misses + must not open anything
  const num = { position: 'relative', height: 32, minWidth: tight ? 32 : 36, px: tight ? '3px' : '5px', borderRadius: '7px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' } as const;
  // narrow cells (die / six in a bar): long numbers get a smaller font instead of breaking the line
  const len = fmt(v).length + unit.length;
  const fs = !tight || len <= 3 ? 18 : len === 4 ? 16.5 : 15;
  const pmW = soft ? (tight ? 26 : 30) : 32;
  const mark = useNbLab()('negMark');
  return (
    <Box data-lab={soft ? 'softPM' : undefined} sx={{
      display: 'inline-flex', alignItems: 'center', gap: soft ? 0 : '3px', flexShrink: 0,
      ...(soft ? { bgcolor: 'rgba(255,255,255,.05)', borderRadius: '10px' } : {}),
    }}>
      <PmBtn soft={soft} w={pmW} label={`${c.name}: minus ${step}`} {...minus}>−</PmBtn>
      <ButtonBase data-nb-cur={c.id} component={onNum ? 'button' : 'span'} disabled={!onNum} onClick={onNum} aria-label={`${c.name} ${fmt(v)}${onNum ? ': type an amount, edit or add points' : ''}`} sx={{
        ...num, ...(onNum ? { '&:active': { bgcolor: BTN_BG } } : { cursor: 'default', '&.Mui-disabled': { pointerEvents: 'none' } }),
      }}>
        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'baseline', ...(mark && v < 0 ? negLine : {}) }}>
          <Num v={v} color={c.color} mark={mark} size={fs} />
          <Box component="span" sx={{ fontWeight: 700, fontSize: unit.length > 2 ? fs - 5 : fs - 3, lineHeight: 1, color: c.color, ml: unit.length > 2 ? '4px' : '1px' }}>{unit}</Box>
        </Box>
        {pend !== 0 && (
          <Box component="span" sx={{
            position: 'absolute', top: -17, left: '50%', transform: 'translateX(-50%)', px: '6px', borderRadius: 99, bgcolor: c.color, color: '#111',
            fontSize: 11.5, fontWeight: 800, lineHeight: 1.45, whiteSpace: 'nowrap', pointerEvents: 'none', boxShadow: '0 2px 6px rgba(0,0,0,.5)',
          }}>{sgn(pend)}</Box>
        )}
      </ButtonBase>
      <PmBtn soft={soft} w={pmW} label={`${c.name}: plus ${step}`} {...plus}>+</PmBtn>
    </Box>
  );
}

// ---------------------------------------------------------------- the first lazy bar: − Points 45 +

function LazyBar({ st, series, run, getPos, panel, above, onCur, onOpen, onHide }: {
  st: State | null; series: Series; run: () => string; getPos: () => Pos | null; panel: ReactNode; above: ReactNode;
  onCur: (m: CurMode) => void; onOpen: () => void; onHide?: () => void;
}) {
  const lab = useNbLab();
  const hold = lab('holdRepeat');
  const zoomPin = lab('zoomPin');
  const [pinRef, pin] = usePin(zoomPin, { hideFast: lab('fastHide') });
  const [step, setStep] = useState(() => Number(lsGet('nb2.step')) || 1);
  const [typing, setTyping] = useState<CurState | null>(null);
  const curs = st?.curs ?? [];
  const pending = series.pending;

  return (
    <Box ref={pinRef} data-lab="zoomPin" data-nb-bottom="" sx={{
      position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: Z, pb: 'calc(env(safe-area-inset-bottom) + 6px)', pt: 0.75, px: 1,
      bgcolor: 'rgba(18,18,18,.94)', borderTop: 1, borderColor: 'divider', backdropFilter: 'blur(6px)', ...(zoomPin ? { touchAction: 'manipulation' } : {}),
    }}>
      {above && <Above>{above}</Above>}
      {panel && <Box sx={{ mx: -1, mt: -0.75, mb: 0.75, maxHeight: `${Math.max(200, pin.visH - 70)}px`, overflowY: 'auto' }}>{panel}</Box>}
      {typing && !panel && <TypeAmount c={typing} onClose={() => setTyping(null)} onApply={(delta, set) => {
        series.flush();
        const r = run();
        if (set != null) push(r, { k: 'adj', cur: typing.id, delta: round2(set - typing.value) });
        else if (delta) addPick(r, { label: '', costs: [{ cur: typing.id, delta }], times: 1, memo: '', sec: null, src: 'bar', pos: getPos() ?? undefined });
        setTyping(null);
      }} />}
      <Stack direction="row" alignItems="center" spacing={0.5}>
        <Stack data-wheel-x direction="row" alignItems="center" spacing={0.5} sx={{ overflowX: 'auto', flex: 1, minWidth: 0, scrollbarWidth: 'none' }}>
          {!curs.length && <Button size="small" startIcon={<Add />} onClick={() => onCur({ k: 'setup' })} sx={{ textTransform: 'none' }}>Count points</Button>}
          {curs.map((c) => (
            <OldChip key={c.id} c={c} pend={pending?.cur === c.id ? pending.delta : 0} hold={hold} step={hold ? c.step ?? 1 : step}
              onStep={(sign) => series.bump(c, sign * (hold ? c.step ?? 1 : step))}
              onNum={() => { series.flush(); if (lab('pointsList')) return; if (lab('curPanel')) onCur({ k: 'cur', id: c.id }); else setTyping(c); }} />
          ))}
        </Stack>
        {!!curs.length && !hold && (
          <Tooltip title="Step of − / +"><Button size="small" onClick={() => { const n = STEPS[(STEPS.indexOf(step) + 1) % STEPS.length]; setStep(n); lsSet('nb2.step', String(n)); }} sx={{ minWidth: 34, px: 0.5, color: 'text.secondary' }}>±{step}</Button></Tooltip>
        )}
        {st?.lastLive && <IconButton aria-label="Take back the last entry" onClick={() => { series.flush(); undoLast(st.run.id, derive(snapshotData(), st.run.id)!); }}><Undo fontSize="small" /></IconButton>}
        <IconButton aria-label="Open the notebook" onClick={onOpen} sx={{ bgcolor: 'action.selected' }}><EditNote /></IconButton>
        {onHide && <IconButton aria-label="Hide the points bar" onClick={onHide}><KeyboardArrowDown /></IconButton>}
      </Stack>
    </Box>
  );
}
function OldChip({ c, pend, hold, step, onStep, onNum }: { c: CurState; pend: number; hold: boolean; step: number; onStep: (sign: 1 | -1) => void; onNum: () => void }) {
  const minus = useHold(() => onStep(-1), hold);
  const plus = useHold(() => onStep(1), hold);
  return (
    <Stack direction="row" alignItems="center" sx={{ border: 1, borderColor: c.color + '66', borderRadius: 99, flexShrink: 0 }}>
      <IconButton size="small" aria-label={`${c.name} minus ${step}`} {...minus} sx={{ width: 36, height: 40, color: c.color, fontWeight: 800, fontSize: 22 }}>−</IconButton>
      <ButtonBase onClick={onNum} aria-label={`${c.name} ${fmt(c.value + pend)}, type an amount`} sx={{ px: 0.25, minWidth: 44, flexDirection: 'column', lineHeight: 1 }}>
        <Typography sx={{ fontSize: 11, color: c.color, opacity: 0.9 }}>{c.short[0] ?? c.name.slice(0, 3)}</Typography>
        <Typography sx={{ fontWeight: 800, fontSize: 17, color: c.value + pend < 0 ? 'error.main' : 'text.primary' }}>{fmt(round2(c.value + pend))}</Typography>
        {pend !== 0 && <Typography sx={{ fontSize: 10, color: c.color, fontWeight: 700 }}>{sgn(pend)}</Typography>}
      </ButtonBase>
      <IconButton size="small" aria-label={`${c.name} plus ${step}`} {...plus} sx={{ width: 36, height: 40, color: c.color, fontWeight: 800, fontSize: 22 }}>+</IconButton>
    </Stack>
  );
}
function TypeAmount({ c, onApply, onClose }: { c: CurState; onApply: (delta: number, set?: number) => void; onClose: () => void }) {
  const [v, setV] = useState('');
  const n = Number(v.replace(',', '.').replace(MINUS, '-'));
  const ok = v.trim() !== '' && Number.isFinite(n);
  return (
    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 0.75 }}>
      <Typography sx={{ color: c.color, fontWeight: 700, fontSize: 14, flexShrink: 0 }}>{c.name}</Typography>
      <InputBase autoFocus value={v} onChange={(e) => setV(e.target.value)} placeholder="20" inputProps={{ inputMode: 'decimal', 'aria-label': `${c.name} amount` }}
        onKeyDown={(e) => { if (e.key === 'Enter' && ok) onApply(-Math.abs(n)); if (e.key === 'Escape') onClose(); }}
        sx={{ flex: 1, minWidth: 50, px: 1, borderRadius: 1.5, bgcolor: 'action.hover', fontSize: 16 }} />
      <Button size="small" variant="contained" disabled={!ok} onClick={() => onApply(-Math.abs(n))} sx={{ minWidth: 0 }}>− spend</Button>
      <Button size="small" variant="outlined" disabled={!ok} onClick={() => onApply(Math.abs(n))} sx={{ minWidth: 0 }}>+ gain</Button>
      <Button size="small" disabled={!ok} onClick={() => onApply(0, n)} sx={{ minWidth: 0 }}>= set</Button>
      <IconButton size="small" onClick={onClose} aria-label="Cancel"><Close fontSize="small" /></IconButton>
    </Stack>
  );
}

// ---------------------------------------------------------------- the panel (sheet or PC column)

function Panel({
  st, game, ocr, view, getPos, onJump, run, toast, onClose, onCur, openCur, curPanel, runs, onNewRun, onSwitchRun,
  series, found, fresh, onAdd, onFreshDone, openRow, onOpenRow, dice, onDice, mode, onMode, quick, onBrowse, onAdded, pcAll, onHideCalc, win, chips,
  zoom, onZoomInHead, share, nav, unmapped,
}: {
  st: State | null; game: NbGame; ocr: Sugg[]; view: 'build' | 'journal'; getPos: () => Pos | null; onJump: (p: Pos, o?: JumpOpts) => void;
  run: () => string; toast: (s: string, undo?: () => void) => void; onClose?: () => void; onCur: (m: CurMode) => void;
  openCur: (c: CurState | null, focusStart?: boolean) => void; curPanel: ReactNode;
  runs: Run[]; onNewRun: () => void; onSwitchRun: (id: string) => void;
  series: Series; found: string[]; fresh: Fresh | null; onAdd: (setup: boolean, toPts?: boolean) => void; onFreshDone: () => void;
  openRow: string | null; onOpenRow: (id: string | null) => void; dice: string; onDice: (f: string) => void;
  mode: 'log' | 'points'; onMode: (m: 'log' | 'points') => void; quick: boolean; onBrowse: () => void;
  onAdded: (said: string, ids: string[]) => boolean;
  pcAll: boolean;               // lab pcPanel on a wide screen: points always on top, fold / side, row icons
  onHideCalc?: () => void;      // lab calcMenu: the ⚙ menu
  win?: WinCtx;                 // lab pcWindow: inside the PC window – what it shows follows its size (tier)
  chips?: ReactNode;            // pcWindow S / M: the − / + cells instead of the points rows
  zoom?: ViewCtl | null;        // lab gameZoom (PC): the game's view modes, in the head
  onZoomInHead?: (shown: boolean) => void; // …and whether the head can show them now (the window's S has no head)
  share?: NbShare;              // lab postBuild: "Post as a comment"; saveIcon: "Log in to keep it"
  nav?: NbNav;                  // lab goTo: "Go to" – the game's pages and chapters
  unmapped?: boolean;           // a static whose cards are not marked up yet: no card taps, no Fix cards (say so)
}) {
  const lab = useNbLab();
  const mkSig = useMkSignal();
  const w = win ?? null;
  // the window is the PC design: always the head, the receipt rows, points rows and dice; the build takes the room left
  const head = lab('sheetHead') || !!w;
  const receipt = lab('receipt') || !!w;
  const fit = lab('sheetFit') && !w;
  const glP = useGameLab();
  const md = glP('mdLine'); // notes are half of the build now: always shown, in the copy and the post
  const bt = glP('buildTools') && receipt; // select several (remove / into a section), fold a section
  const pinsOn = glP('notePins');
  const pinColor = usePinLook(game.id).color;
  const pts = lab('pointsList') || !!w;
  const sheetDice = lab('sheetDice') || !!w;
  // points + dice show while the keyboard is down; typing a build line gives their room to the build
  const [composing, setComposing] = useState(false);
  const [, kbInfo] = usePin(false, { kb: false });
  const ptsM = pts && lab('ptsMode');
  // window S / M: ⋯ by the cells opens the points rows and dice in place of the build (L shows them anyway)
  const inPts = w ? w.tier !== 'L' && mode === 'points' : ptsM && mode === 'points' && !pcAll;
  const small = w?.tier === 'S' || w?.tier === 'XS';
  const { side, foldPts, hideNotes } = useNbPrefs();
  // ptsFold (window M / L): the points fold into totals in the head, the build gets their room – by the button
  // (remembered), or by themselves while a long entry is typed (the field wrapped); a click on a total unfolds
  const [tall, setTall] = useState(false);
  const [peek, setPeek] = useState(false);
  useEffect(() => { if (!tall) setPeek(false); }, [tall]);
  const foldable = lab('ptsFold') && !!w && !small && !w.split && !inPts && (st?.curs.length ?? 0) > 0;
  const folded = foldable && (foldPts || (tall && !peek));
  const unfold = () => { if (foldPts) setNbPrefs({ foldPts: false }); if (tall) setPeek(true); };
  const fold = () => { setPeek(false); setNbPrefs({ foldPts: true }); };
  const tools = (w ? w.tier === 'L' || inPts : pcAll ? pts || sheetDice : ptsM ? inPts : (pts || sheetDice) && !(onClose && composing && kbInfo.kb)) && !folded;
  const [setOpen, setSetOpen] = useState(false);
  const [dotsOpen, setDotsOpen] = useState(false); // notePins: the dots' look
  const [headEl, setHeadEl] = useState<HTMLDivElement | null>(null); // the head, measured (gameZoom)
  const zoomHere = !!zoom && head && !small;
  const zoomTight = useWidthStep(zoomHere ? headEl : null, ZOOM_HEAD_STEPS) < 1 && zoomHere;
  useEffect(() => { onZoomInHead?.(zoomHere); }, [zoomHere, onZoomInHead]);
  const gear = !!onHideCalc || pcAll || !!w;
  const icons = pcAll || !!w;
  const menuUp = w ? w.menuUp : !!onClose;
  useEffect(() => { if (w?.tier === 'L' && mode === 'points') onMode('log'); }, [w?.tier]); // eslint-disable-line react-hooks/exhaustive-deps
  const mark = lab('negMark');
  // recentOrder: while playing the newest entry is last (in sight above the line); the post keeps the game's order
  const recentOn = lab('recentOrder');
  // freeOrder: a third order, the player's own (rows dragged by a handle; FreeOrder.tsx)
  const freeOn = recentOn && lab('freeOrder');
  type Order = 'recent' | 'game' | 'free';
  const [order, setOrderState] = useState<Order>(() => { const o = lsGet('nb2.order'); return o === 'game' || o === 'free' ? o : 'recent'; });
  const setOrder = (o: Order) => { lsSet('nb2.order', o); setOrderState(o); };
  const free = freeOn && order === 'free';
  const recent = recentOn && (order === 'recent' || (order === 'free' && !freeOn));
  const [freeKeys, setFreeKeys] = useState<{ run: string; keys: string[] }>({ run: '', keys: [] });
  const freeSaved = freeKeys.run === (st?.run.id ?? '') ? freeKeys.keys : loadFree(st?.run.id ?? '');
  const blurAll = () => { const a = document.activeElement; if (a instanceof HTMLElement) a.blur(); };
  const [editing, setEditing] = useState<Line | null>(null);
  // notePins: a dot's "Edit" – the line with that key into the input line (the sheet may be opening just now)
  useEffect(() => {
    const look = () => { const k = takeEdit(); if (!k) return; const l = st?.groups.flatMap((g) => g.lines).find((x) => x.key === k); if (l) setEditing(l); };
    look();
    return onEditAsk(look);
  }, [st]);
  const [lineMenu, setLineMenu] = useState<{ el: HTMLElement; line: Line } | null>(null);
  const [rowOpen, setRowOpen] = useState<string | null>(null);
  const [runMenu, setRunMenu] = useState<HTMLElement | null>(null);
  const [runOpen, setRunOpen] = useState(false);
  const [sharing, setSharing] = useState<'post' | 'paste' | null>(null); // lab postBuild / loadBuild dialogs
  const [goOpen, setGoOpen] = useState<false | 'nav' | 'find'>(false); // lab goTo ('find': opened by Ctrl+F)
  const [prefill, setPrefill] = useState<{ text: string; n: number } | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [listEl, setListEl] = useState<HTMLDivElement | null>(null);
  const listCb = useCallback((el: HTMLDivElement | null) => { listRef.current = el; setListEl(el); }, []);
  const curs = st?.curs ?? [];
  const showRolls = lab('buildRolls');
  // buildNotes: the "!" notes are rows of the build, where they were written; the Notes button over the build hides them
  const notesOn = lab('buildNotes');
  const showNotes = notesOn && (md || !hideNotes);
  const noteCount = notesOn && st ? st.groups.reduce((k, g) => k + g.lines.filter((l) => l.note).length, 0) : 0;
  const headStep = useWidthStep(listEl, HEAD_STEPS);
  const crowded = recentOn && noteCount > 0; // all four in the build's head
  const n = st ? st.journal.length : 0;
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); }, [n, view, order, mode, w?.tier, showNotes]);
  // window S: the build is out of sight – say what was written, with Undo
  const added = (said: string, ids: string[]) => {
    if (small) { const r = run(); toast(said.startsWith('🎲') ? said : `✓ ${said}`, () => dropIds(r, ids)); return false; }
    return onAdded(said, ids);
  };

  const copy = async () => {
    if (!st) return;
    // postNotes: the notes go along as they are shown (the Notes button) – the build as the player sees it
    try { await navigator.clipboard.writeText(buildText(st, game.title, game.link, showRolls, (md || lab('postNotes')) && showNotes, md)); toast('Build copied as text'); } catch { toast('Copy failed'); }
  };
  const placeOf = (l: Line): Pos | null => (l.card?.box ? { page: l.card.page, y: l.card.box[1] } : l.pos ?? (l.page != null ? { page: l.page, y: 0 } : null));
  // notePins: a line with a dot – the game goes there and the dot pulses (not the band across the page)
  const showLine = (l: Line) => {
    const p = placeOf(l);
    if (!p) return;
    // a card: its frame pulses (its comment's dot sits on the frame anyway); a note: its dot
    if (l.card?.box) { onJump(p, { box: l.card.box }); return; }
    const dot = pinsOn && pinsOf(st).some((x) => x.key === l.key);
    // (at once: the dot learns before it comes on screen, so its arrival waves give way; the waves wait for the ride)
    if (dot) flashPin(l.key);
    onJump(p, dot ? { dot: true } : undefined);
  };
  const remove = (l: Line) => {
    if (!st) return;
    const ids = dropIds(st.run.id, l.ids);
    toast(`Removed ${l.note ? 'the note' : l.unnamed ? 'the entry' : l.label}`, () => dropIds(st.run.id, ids));
  };
  // buildRolls: rolls are lines of the build, where they were rolled; without it – only the journal has them.
  // buildNotes: the same for the notes, unless the Notes button hid them
  const groups = (st?.groups ?? []).map((g) => ({ ...g, lines: g.lines.filter((l) => (showRolls || !l.roll) && (showNotes || !l.note)) }))
    .filter((g) => g.lines.length || g.sec);
  const hasLines = groups.some((g) => g.lines.length);
  const hasPost = groups.some((g) => g.lines.some((l) => !l.note)); // what "Copy as text" would have: notes never go there
  // buildTools: select several (remove / into a section), fold a section (per build)
  const [selOn, setSelOn] = useState(false);
  const [sel, setSel] = useState<ReadonlySet<string>>(() => new Set());
  const [moveEl, setMoveEl] = useState<HTMLElement | null>(null);
  const [newSec, setNewSec] = useState<string | null>(null);
  const runId = st?.run.id ?? '';
  const [folds, setFolds] = useState<ReadonlySet<string>>(() => foldsOf(runId));
  useEffect(() => { setFolds(foldsOf(runId)); setSel(new Set()); setSelOn(false); }, [runId]);
  useEffect(() => { if (view !== 'build') { setSelOn(false); setSel(new Set()); } }, [view]);
  const toggleFold = (g: Group) => {
    const k = (g.title ?? '').toLowerCase();
    const next = new Set(folds);
    if (next.has(k)) next.delete(k); else next.add(k);
    setFolds(next);
    lsSet(`nb2.fold.${runId}`, JSON.stringify([...next]));
  };
  const shown = groups;
  const shut = (g: Group) => bt && !!g.title && folds.has(g.title.toLowerCase());
  const all = shown.flatMap((g) => g.lines);
  const picked = all.filter((l) => sel.has(l.key));
  const movable = picked.filter((l) => !l.roll && !l.adjust);
  const selState = (ls: Line[]): 'all' | 'some' | 'none' => { const k = ls.filter((l) => sel.has(l.key)).length; return !k ? 'none' : k === ls.length ? 'all' : 'some'; };
  const flip = (ls: Line[]) => {
    const on = selState(ls) === 'all';
    const next = new Set(sel);
    ls.forEach((l) => { if (on) next.delete(l.key); else next.add(l.key); });
    setSel(next);
  };
  const endSel = () => { setSelOn(false); setSel(new Set()); setMoveEl(null); };
  const many = (k: number) => `${k} ${k === 1 ? 'entry' : 'entries'}`;
  const removeSel = () => {
    if (!st || !picked.length) return;
    const r = st.run.id;
    const ids = dropIds(r, picked.flatMap((l) => l.ids));
    toast(`Removed ${many(picked.length)}`, () => dropIds(r, ids));
    endSel();
  };
  const moveSel = (to: string | null) => {
    if (!st || !movable.length) return;
    const r = st.run.id;
    const ids = moveToSec(r, movable.flatMap((l) => l.ids), to);
    toast(to ? `Moved ${many(movable.length)} to “${to}”` : `Took ${many(movable.length)} out of sections`, () => dropIds(r, ids));
    endSel();
  };
  const secNames = [...new Map([...(st?.secs ?? []).map((x) => x.name), ...groups.flatMap((g) => g.lines.map((l) => l.sec ?? ''))]
    .filter(Boolean).map((x) => [x.toLowerCase(), x] as const)).values()];
  const newSecName = (newSec ?? '').replace(/^#+\s*/, '').trim();
  const boxIcon = (st3: 'all' | 'some' | 'none') => (st3 === 'all' ? <CheckBox sx={{ fontSize: 17, color: 'primary.main' }} />
    : st3 === 'some' ? <IndeterminateCheckBox sx={{ fontSize: 17, color: 'primary.main' }} /> : <CheckBoxOutlineBlank sx={{ fontSize: 17 }} />);
  const selRow = (
    <Stack data-lab="buildTools" direction="row" alignItems="center" spacing={0.5} useFlexGap>
      <ButtonBase onClick={() => flip(all)} role="checkbox" aria-checked={selState(all) === 'all' ? true : selState(all) === 'some' ? 'mixed' : false} aria-label="Select all"
        sx={{ ...headBtn(false), gap: 0.5, px: 0.75 }}>{boxIcon(selState(all))}All</ButtonBase>
      <Typography noWrap sx={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 700, color: 'text.secondary' }}>{picked.length ? `${picked.length} selected` : 'Tap entries'}</Typography>
      <ButtonBase disabled={!movable.length} onClick={(e) => setMoveEl(e.currentTarget)} aria-label="Put the selected into a section"
        sx={{ ...headBtn(false), gap: 0.5, px: 0.75, opacity: movable.length ? 1 : 0.4 }}><DriveFileMoveOutlined sx={{ fontSize: 16 }} />Section</ButtonBase>
      <ButtonBase disabled={!picked.length} onClick={removeSel} aria-label="Remove the selected"
        sx={{ ...headBtn(false), gap: 0.5, px: 0.75, color: RED, borderColor: RED + '66', opacity: picked.length ? 1 : 0.4 }}><DeleteOutline sx={{ fontSize: 16 }} />Remove</ButtonBase>
      <ButtonBase onClick={endSel} aria-label="Done selecting" sx={{ ...headBtn(false), px: 0, width: 28 }}><Close sx={{ fontSize: 17 }} /></ButtonBase>
    </Stack>
  );
  const toolBtns = bt ? (<>
    <Tooltip title="Select several: remove them, or put them into a section">
      <ButtonBase data-lab="buildTools" onClick={() => { onBrowse(); setRowOpen(null); setSelOn(true); }} aria-label="Select entries"
        sx={{ ...headBtn(false), px: 0, width: 28 }}><Checklist sx={{ fontSize: 17 }} /></ButtonBase>
    </Tooltip>
  </>) : null;
  // one build row; where: section / page shown under it in the "newest last" order (no group headers there)
  const row = (l: Line, pageGroup: boolean, where: string) => (receipt ? (
    <ReceiptRow key={l.key} l={l} curs={curs} pageGroup={pageGroup} where={where} open={!selOn && rowOpen === l.key} sel={selOn ? sel.has(l.key) : undefined}
      onToggle={() => { onBrowse(); if (selOn) flip([l]); else setRowOpen((k) => (k === l.key ? null : l.key)); }}
      canJump={!!placeOf(l)}
      onEdit={() => { setEditing(l); setRowOpen(null); const p = placeOf(l); if (p && l.unnamed) onJump(p); }}
      onJump={() => showLine(l)}
      onRemove={() => { remove(l); setRowOpen(null); }} icons={icons && !selOn} md={md} pinColor={pinsOn ? pinColor : undefined} />
  ) : (
    <ButtonBase key={l.key} onClick={(e) => { onBrowse(); setLineMenu({ el: e.currentTarget, line: l }); }} sx={{ display: 'flex', width: '100%', justifyContent: 'flex-start', textAlign: 'left', py: 0.5, px: 0.5, borderRadius: 1, bgcolor: editing?.key === l.key ? 'action.selected' : undefined }}>
      <LineView l={l} curs={curs} />
      {placeOf(l) && <NorthEast sx={{ fontSize: 14, opacity: 0.4, ml: 'auto', pl: 0.5 }} />}
    </ButtonBase>
  ));
  // the window lays out like the column but teaches like the fitted sheet: tappable examples
  // (hidden notes are not "empty": the head with the Notes button stays, to bring them back)
  const empty = fit || w ? (view === 'build' ? !hasLines && !noteCount : !st?.journal.length) : !st || (!st.groups.length && !st.journal.length);
  // window M / L: the resize grip in a top corner – the head keeps that corner free
  const gripPad = w && !small && w.corner[0] === 't' ? (w.corner[1] === 'r' ? { pr: 2.75 } : { pl: 2.75 }) : {};

  // window split (winSplit): head on top, then points + dice | build + line side by side
  const split = !!w?.split;
  const ptsHead = inPts ? (
        <Stack data-lab="ptsMode" direction="row" alignItems="center" spacing={0.5} sx={{ px: 1, py: 0.5, borderBottom: `1px solid ${PANEL_BD}`, flexShrink: 0, ...gripPad }}>
          <Button size="small" startIcon={<ArrowBack />} onClick={() => onMode('log')} aria-label="Back to the log" sx={{ textTransform: 'none', color: FG, fontWeight: 700, fontSize: 14, minWidth: 0 }}>{w ? 'Back' : 'Log'}</Button>
          <Typography noWrap sx={{ flex: 1, textAlign: 'center', fontWeight: 800, fontSize: 15 }}>Points{sheetDice ? ' & dice' : ''}</Typography>
          {onClose && <IconButton size="small" onClick={onClose} aria-label="Close the notebook"><Close fontSize="small" /></IconButton>}
          {w && <Box sx={{ width: 56 }} />}
        </Stack>
  ) : null;
  const mainHead = small ? null : head ? (
        <Box ref={setHeadEl} sx={{ position: 'relative', flexShrink: 0 }}>
        <Stack data-lab={w ? 'sheetHead pcWindow' : 'sheetHead'} direction="row" alignItems="center" spacing={0.5} sx={{ px: 1, py: 0.5, borderBottom: `1px solid ${PANEL_BD}`, ...gripPad, ...(w ? { touchAction: 'none' } : {}) }}>
          {/* pcWindow: the old CYOA Calc's grip – the head moves the window */}
          {w && !zoomTight && <DragIndicator aria-hidden sx={{ fontSize: 18, color: 'rgba(255,255,255,.32)', ml: -0.25, mr: -0.25 }} />}
          <ButtonBase data-nb-runmenu onClick={() => { onBrowse(); setSetOpen(false); setRunOpen((o) => !o); }} aria-label="Build: switch, new, journal, copy or post" sx={{ borderRadius: 1, px: 0.5, py: 0.25, flexShrink: 0, ...(zoomHere ? { flexShrink: 1, minWidth: 0 } : {}) }}>
            <Typography noWrap sx={{ fontWeight: 800, fontSize: 15, maxWidth: w ? 180 : 110 }}>{st?.run.name ?? 'Notebook'}</Typography>
            <KeyboardArrowDown fontSize="small" />
          </ButtonBase>
          {/* pointsList: the totals only while the points list is away (typing); a tap brings it back.
              (The window shows its folded totals on a line of their own, under the head.) */}
          <Stack data-wheel-x direction="row" spacing={0.25} sx={{ overflowX: 'auto', minWidth: 0, flex: 1, scrollbarWidth: 'none' }}>
            {!w && !(pts && tools) && curs.map((c) => (
              <ButtonBase key={c.id} data-nb-cur={c.id} onClick={() => (ptsM ? onMode('points') : pts ? blurAll() : onCur({ k: 'cur', id: c.id }))}
                aria-label={`${c.name} ${fmt(c.value)}: ${ptsM ? 'set up the points' : pts ? 'show the points' : 'edit'}`}
                sx={{ px: 0.75, height: 32, borderRadius: '7px', flexShrink: 0, '@media (hover: hover)': { '&:hover': { bgcolor: BTN_BG } } }}>
                <Box component="span" sx={{ display: 'inline-flex', alignItems: 'baseline', ...(mark && c.value < 0 ? negLine : {}) }}>
                  <Num v={c.value} color={c.color} mark={mark} size={16} />
                  <Typography component="span" sx={{ fontWeight: 700, fontSize: 14, lineHeight: 1, color: c.color, ml: '1px', whiteSpace: 'pre' }}>{c.short[0] ?? ` ${c.name}`}</Typography>
                </Box>
              </ButtonBase>
            ))}
            {!curs.length && !pts && (
              <ButtonBase onClick={() => onCur({ k: 'setup' })} sx={{ px: 1, height: 32, borderRadius: '7px', border: `1px solid ${BTN_BD}`, fontSize: 13.5, fontWeight: 700, flexShrink: 0, gap: 0.5 }}>
                <Add sx={{ fontSize: 16 }} />Count points
              </ButtonBase>
            )}
          </Stack>
          {zoomHere && zoom && <ViewModes ctl={zoom} tight={zoomTight} />}
          {/* round 3: runs are called builds now, so the Build | Journal switch moved into the build's menu */}
          {ptsM && !pcAll && !w && (
            // round 6: once there are points the totals themselves open the setup – a word-sized button only ate room
            <ButtonBase data-lab="ptsMode" onClick={() => onAdd(!curs.length)} aria-label={curs.length ? 'Add another kind of points' : 'Add points'} sx={{
              height: 30, px: curs.length ? 0 : 1, width: curs.length ? 30 : undefined, gap: 0.5, borderRadius: '7px', border: `1px solid ${BTN_BD}`, fontSize: 13, fontWeight: 700, color: FG, flexShrink: 0,
            }}>
              <Add sx={{ fontSize: curs.length ? 18 : 16 }} />{!curs.length && 'Add points'}
            </ButtonBase>
          )}
          {foldable && (
            <Tooltip title={folded ? 'Show − / + and the points' : 'Fold the points into this line'}>
              <IconButton data-lab="ptsFold" size="small" onClick={() => { if (folded) unfold(); else fold(); }}
                aria-label={folded ? 'Show − / + and the points' : 'Fold the points into this line'} sx={{ color: 'text.secondary', flexShrink: 0 }}>
                {folded ? <UnfoldMore fontSize="small" /> : <UnfoldLess fontSize="small" />}
              </IconButton>
            </Tooltip>
          )}
          {nav && lab('goTo') && (
            <Tooltip title={nav.find ? 'Go to a page or chapter, find text in the game (Ctrl+F)' : 'Go to a page or chapter'}>
              <IconButton data-lab="goTo" size="small" onClick={() => { onBrowse(); setGoOpen('nav'); }} aria-label={nav.find ? 'Go to, or find in the game' : 'Go to a page or chapter'} sx={{ color: 'text.secondary', flexShrink: 0 }}>
                <AutoStoriesOutlined fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
          {lab('saveIcon') && <SaveIcon onLogin={share?.login} />}
          {mkSig.live && (
            <Tooltip title={mkSig.mode === 'markup' ? 'Back to playing' : 'Fix the cards: frames, names, prices, rules'}>
              <IconButton data-lab="cards" size="small" onClick={() => mkAsk('toggle')} aria-label="Fix the cards" aria-pressed={mkSig.mode === 'markup'}
                sx={{ flexShrink: 0, ...(mkSig.mode === 'markup' ? { color: '#111', bgcolor: '#fff', '&:hover': { bgcolor: '#e8e8e8' } } : { color: 'text.secondary' }) }}>
                <StyleOutlined fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
          {!mkSig.live && unmapped && (
            <Tooltip title="This game’s cards aren’t mapped yet">
              <IconButton data-lab="cards" size="small" aria-label="Fix the cards: not mapped yet" sx={{ flexShrink: 0, color: 'text.disabled' }}
                onClick={() => toast('This game’s cards aren’t mapped yet: card taps and Fix cards come later. Notes and points work as usual.')}>
                <StyleOutlined fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
          {gear && (
            <IconButton data-lab="calcMenu" data-nb-runmenu size="small" onClick={() => { onBrowse(); setRunOpen(false); setSetOpen((o) => !o); }} aria-label="Calculator settings" sx={{ color: setOpen ? '#fff' : 'text.secondary' }}>
              <Settings fontSize="small" />
            </IconButton>
          )}
          {pcAll && (
            <Tooltip title="Fold into a bar at the bottom">
              <IconButton data-lab="pcPanel" size="small" onClick={() => setNbPrefs({ folded: true })} aria-label="Fold into a bar at the bottom" sx={{ color: 'text.secondary' }}>
                {side === 'right' ? <ChevronRight fontSize="small" /> : <ChevronLeft fontSize="small" />}
              </IconButton>
            </Tooltip>
          )}
          {onClose && <IconButton size="small" onClick={onClose} aria-label="Close the notebook"><Close fontSize="small" /></IconButton>}
        </Stack>
        {setOpen && <SettingsMenu up={menuUp} pc={pcAll} win={!!w} onHide={onHideCalc} onClose={() => setSetOpen(false)} onDots={pinsOn ? () => setDotsOpen(true) : undefined} />}
        {dotsOpen && <PinLookDialog game={game.id} onClose={() => setDotsOpen(false)} />}
        {runOpen && (
          <RunMenu up={menuUp} runs={runs} current={st?.run.id} onClose={() => setRunOpen(false)}
            onPick={(id) => { onSwitchRun(id); setRunOpen(false); }} onNew={() => { onNewRun(); setRunOpen(false); }}
            journal={view === 'journal'} onJournal={() => { setView(view === 'journal' ? 'build' : 'journal'); setRunOpen(false); }}
            onCopy={st && hasPost ? () => { setRunOpen(false); copy(); } : undefined}
            post={lab('postBuild') ? (st && hasPost ? () => { setRunOpen(false); setSharing('post'); } : null) : undefined}
            onPaste={lab('loadBuild') ? () => { setRunOpen(false); setSharing('paste'); } : undefined}
            onDelete={lab('loadBuild') && st ? () => {
              setRunOpen(false);
              const id = st.run.id;
              deleteRun(id);
              toast(`Deleted “${st.run.name}”`, () => restoreRun(id));
            } : undefined} />
        )}
        </Box>
      ) : (
        <>
          <Stack direction="row" alignItems="center" spacing={0.5} sx={{ px: 1, pt: 1, pb: 0.5 }}>
            <ButtonBase onClick={(e) => setRunMenu(e.currentTarget)} sx={{ borderRadius: 1, px: 0.5, py: 0.25 }}>
              <Typography noWrap sx={{ fontWeight: 800, fontSize: 15, maxWidth: 140 }}>{st?.run.name ?? 'Notebook'}</Typography>
              <KeyboardArrowDown fontSize="small" />
            </ButtonBase>
            <Box sx={{ flex: 1 }} />
            <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)} sx={{ '& .MuiToggleButton-root': { py: 0.25, px: 1, textTransform: 'none', fontSize: 12 } }}>
              <ToggleButton value="build">Build</ToggleButton>
              <ToggleButton value="journal">Journal</ToggleButton>
            </ToggleButtonGroup>
            <Tooltip title="Copy the build as text (Reddit / Discord)"><span><IconButton size="small" disabled={!st} onClick={copy} aria-label="Copy the build"><ContentCopy fontSize="small" /></IconButton></span></Tooltip>
            {onClose && <IconButton size="small" onClick={onClose} aria-label="Close the notebook"><Close fontSize="small" /></IconButton>}
          </Stack>
          {/* currencies: tap = edit name / letters / start */}
          <Stack direction="row" spacing={0.75} sx={{ px: 1, pb: 0.75, overflowX: 'auto', flexShrink: 0 }}>
            {curs.map((c) => (
              <ButtonBase key={c.id} onClick={() => openCur(c)} sx={{ px: 1, py: 0.25, borderRadius: 99, border: 1, borderColor: c.color + '88', flexShrink: 0 }}>
                <Typography sx={{ fontSize: 13 }}>
                  <span style={{ color: c.color }}>{c.name} ({c.short[0] ?? '–'})</span>{' '}
                  <b style={{ color: c.value < 0 ? '#ef5350' : undefined }}>{fmt(c.value)}</b>
                  <span style={{ opacity: 0.5 }}> / {fmt(c.start)}</span>
                </Typography>
              </ButtonBase>
            ))}
            <ButtonBase onClick={() => openCur(null, true)} sx={{ px: 1, borderRadius: 99, border: 1, borderColor: 'divider', flexShrink: 0 }}>
              <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>+ currency</Typography>
            </ButtonBase>
          </Stack>
        </>
      );
  const runMenuEl = (
      <Menu anchorEl={runMenu} open={!!runMenu} onClose={() => setRunMenu(null)}>
        {runs.map((r) => <MenuItem key={r.id} selected={r.id === st?.run.id} onClick={() => { onSwitchRun(r.id); setRunMenu(null); }}>{r.name}</MenuItem>)}
        <MenuItem onClick={() => { onNewRun(); setRunMenu(null); }}><Add fontSize="small" sx={{ mr: 1 }} />New build</MenuItem>
      </Menu>
  );
  const chipsEl = w && !inPts && w.tier !== 'L' && !folded ? chips : null;
  // ptsFold: the folded points – totals only, wrapping onto a second line rather than scrolling; a click unfolds
  const foldedRow = folded ? (
    <Stack data-lab="ptsFold" direction="row" spacing={0.25} useFlexGap sx={{ px: 1, py: 0.5, flexWrap: 'wrap', rowGap: '2px', borderBottom: `1px solid ${PANEL_BD}`, flexShrink: 0 }}>
      {curs.map((c) => (
        <ButtonBase key={c.id} data-nb-cur={c.id} onClick={unfold} aria-label={`${c.name} ${fmt(c.value)}: show − / + for the points`} title="Show − / +"
          sx={{ px: 0.5, height: 28, borderRadius: '7px', flexShrink: 0, '@media (hover: hover)': { '&:hover': { bgcolor: BTN_BG } } }}>
          <Box component="span" sx={{ display: 'inline-flex', alignItems: 'baseline', ...(mark && c.value < 0 ? negLine : {}) }}>
            <Num v={c.value} color={c.color} mark={mark} size={16} />
            <Typography component="span" sx={{ fontWeight: 700, fontSize: 14, lineHeight: 1, color: c.color, ml: '1px', whiteSpace: 'pre' }}>{c.short[0] ?? ` ${c.name}`}</Typography>
          </Box>
        </ButtonBase>
      ))}
    </Stack>
  ) : null;
  // window L: the points rows give way (scroll) before the build would: it keeps two lines while a long entry grows
  const toolsEl = tools ? (
        <SheetTools full={inPts || split} shrink={!!w && w.tier === 'L' && !split && !inPts}>
          {pts && (
            <PointsList st={st} run={run} series={series} toast={toast} area={lab('noAutofill')} hold={lab('holdRepeat')} soft={lab('softPM')} mark={mark} found={found}
              fresh={fresh} onAdd={(setup) => onAdd(setup, !w || w.tier !== 'L')} onFreshDone={onFreshDone} openRow={openRow} onOpenRow={onOpenRow} emptyRow={lab('ptsEmptyRow')} />
          )}
          {sheetDice && <DiceRow st={st} run={run} getPos={getPos} area={lab('noAutofill')} formula={dice} onFormula={onDice} labelW={lab('ptsEmptyRow') ? ROW_LABEL_W : undefined} />}
        </SheetTools>
  ) : null;
  const curPanelEl = curPanel ? <Box sx={{ flex: '0 1 auto', minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain' }}>{curPanel}</Box> : null;
  const logEl = (
      <Box ref={listCb} data-nb-build="" data-nb-nograb={w ? '' : undefined} sx={{
        overflowY: 'auto', px: 1,
        ...(w ? { flex: 1, minHeight: w.tier === 'L' && !split && !folded ? 88 : 0, borderTop: w.tier === 'L' || split || folded ? 0 : `1px solid ${PANEL_BD}`, transition: 'opacity .15s' }
          : fit ? { flex: '0 1 auto', minHeight: 0 } : { flex: 1, borderTop: 1, borderColor: 'divider' }),
        ...(curPanel || inPts || small ? { display: 'none' } : {}),
        ...(w?.fading ? { opacity: 0.3 } : {}),
      }}>
        {glP('onceIntro') && view === 'build' && !empty && <OnceIntro />}
        {st?.run.from && view === 'build' && <FromLine key={st.run.id} run={st.run} calc={lab('oldImport')} loaded={lab('loadBuild')} />}
        {(recentOn || noteCount > 0 || bt) && view === 'build' && !empty && (
          <Box sx={{ position: 'sticky', top: 0, zIndex: 1, bgcolor: fit || w ? PANEL_BG : 'background.paper', pt: 0.5, pb: 0.25 }}>
          {selOn ? selRow : (
          <Stack data-lab={recentOn ? 'recentOrder' : undefined} direction="row" alignItems="center" spacing={0.5} useFlexGap>
            {/* a narrow build: the word gives its room to the buttons */}
            <Typography noWrap sx={{ flex: 1, minWidth: 0, fontSize: 11.5, fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', color: 'text.secondary', visibility: crowded && headStep < 2 ? 'hidden' : undefined }}>Build</Typography>
            {recentOn && (freeOn ? (['recent', 'game', 'free'] as const) : (['recent', 'game'] as const)).map((o) => (
              <Tooltip key={o} title={o === 'free' ? 'Your own order: drag the rows by their handle' : ''}>
                <ButtonBase data-lab={o === 'free' ? 'freeOrder' : undefined} onClick={() => { onBrowse(); setOrder(o); }} aria-pressed={order === o || (o === 'recent' && recent)} sx={headBtn(order === o || (o === 'recent' && recent))}>
                  {o === 'recent' ? 'Newest last' : o === 'game' ? 'Game order' : 'Free'}
                </ButtonBase>
              </Tooltip>
            ))}
            {noteCount > 0 && !md && (
              <Tooltip title={showNotes ? 'Hide the notes' : 'Show the notes'}>
                <ButtonBase data-lab="buildNotes" onClick={() => { onBrowse(); setNbPrefs({ hideNotes: showNotes }); }} aria-pressed={showNotes}
                  aria-label={`Notes (${noteCount}): ${showNotes ? 'shown – hide them' : 'hidden – show them'}`}
                  sx={{ ...headBtn(showNotes), gap: 0.5, px: 0.75, ml: recentOn ? 0.5 : 0 }}>
                  <StickyNote sx={{ fontSize: 15 }} />{!(crowded && headStep < 1) && 'Notes'}
                  <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums' }}>{noteCount}</Box>
                </ButtonBase>
              </Tooltip>
            )}
            {toolBtns}
          </Stack>
          )}
          </Box>
        )}
        {head && view === 'journal' && (
          <Stack direction="row" alignItems="center" spacing={1} sx={{ position: 'sticky', top: 0, zIndex: 1, bgcolor: fit || w ? PANEL_BG : 'background.paper', py: 0.5 }}>
            <History sx={{ fontSize: 18, opacity: 0.7 }} />
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary', flex: 1, lineHeight: 1.3 }}>Journal – every entry, fix and undo. Tap a crossed-out line to bring it back.</Typography>
            <Button size="small" startIcon={<ArrowBack />} onClick={() => setView('build')} sx={{ textTransform: 'none', flexShrink: 0, color: FG }}>Build</Button>
          </Stack>
        )}
        {empty ? (
          fit || w ? <Empty2 curs={curs} journal={view === 'journal'} pts={pts} notes={notesOn} md={md} onTry={(text) => setPrefill({ text, n: Date.now() })} /> : <Empty />
        ) : view === 'build' && free ? (
          <FreeList run={runId} lines={shown.flatMap((g) => g.lines)} saved={freeSaved} onSaved={(keys) => setFreeKeys({ run: runId, keys })}
            row={(l) => row(l, false, [l.sec, !l.unnamed && l.page != null ? `p.${l.page + 1}` : null].filter(Boolean).join(' · '))} />
        ) : view === 'build' && recent ? (
          shown.flatMap((g) => g.lines).sort((a, b) => a.last - b.last)
            .map((l) => row(l, false, [l.sec, !l.unnamed && l.page != null ? `p.${l.page + 1}` : null].filter(Boolean).join(' · ')))
        ) : view === 'build' ? (
          shown.map((g, gi) => (
            <Fragment key={g.title ?? `loose${gi}`}>
              {g.title && (bt
                ? <GroupHead g={g} curs={curs} shut={shut(g)} onFold={() => toggleFold(g)} sel={selOn ? selState(g.lines) : undefined} onSel={() => flip(g.lines)} />
                : <GroupHead g={g} />)}
              {!shut(g) && g.lines.map((l) => row(l, !g.sec && !!g.title?.startsWith('Page '), ''))}
            </Fragment>
          ))
        ) : (
          st!.journal.map((j) => (
            <ButtonBase key={j.ev.id} onClick={() => { if (j.dropped) restore(st!.run.id, j.ev.id); else { const p = 'pos' in j.ev ? j.ev.pos : undefined; if (p) onJump(p); } }}
              sx={{ display: 'flex', width: '100%', justifyContent: 'flex-start', textAlign: 'left', py: 0.4, px: 0.5, borderRadius: 1, opacity: j.dropped ? 0.45 : 1 }}>
              <Typography sx={{ fontSize: 13.5, fontFamily: 'ui-monospace, monospace', textDecoration: j.dropped ? 'line-through' : undefined, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                <span style={{ opacity: 0.45 }}>{new Date(j.ev.at).toTimeString().slice(0, 5)} </span>{j.text}
              </Typography>
              {j.dropped && <Typography sx={{ fontSize: 11, ml: 'auto', pl: 1, color: 'primary.main', flexShrink: 0 }}>restore</Typography>}
            </ButtonBase>
          ))
        )}
        {view === 'build' && !empty && !hasLines && noteCount > 0 && !showNotes && (
          <ButtonBase data-lab="buildNotes" onClick={() => { onBrowse(); setNbPrefs({ hideNotes: false }); }}
            sx={{ display: 'block', width: '100%', textAlign: 'left', px: 0.5, py: 1, borderRadius: 1, fontSize: 13.5, color: 'text.secondary' }}>
            {noteCount === 1 ? 'Your note is hidden' : `${noteCount} notes are hidden`} – <Box component="span" sx={{ color: FG, textDecoration: 'underline' }}>show</Box>
          </ButtonBase>
        )}
        {(head || receipt) && view === 'build' && hasLines && <Box sx={{ height: 6 }} />}
      </Box>
  );
  const goEl = goOpen && nav ? <GoToDialog nav={nav} current={getPos()?.page ?? null} findFirst={goOpen === 'find'} onJump={(p, box) => { onClose?.(); onJump(p, box ? { box } : undefined); }} onClose={() => setGoOpen(false)} /> : null;
  // Ctrl+F: the browser's find sees only the pages near the screen – the first press opens "Find in the game",
  // a second one (the dialog open) is the browser's again
  const findKeys = !!nav?.find && lab('goTo');
  useEffect(() => {
    if (!findKeys) return undefined;
    const h = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f' || goOpen) return;
      e.preventDefault();
      setGoOpen('find');
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [findKeys, goOpen]);
  const shareEl = sharing === 'post' && st ? <PostDialog st={st} rolls={showRolls} notes={showNotes} share={share} onClose={() => setSharing(null)} toast={toast} />
    : sharing === 'paste' ? <PasteDialog game={game.id} gameTitle={game.title} onClose={() => setSharing(null)} toast={toast} /> : null;
  const lineMenuEl = (
      <>{shareEl}{goEl}
      <Menu anchorEl={moveEl} open={!!moveEl && selOn} onClose={() => setMoveEl(null)}>
        {secNames.map((x) => <MenuItem key={x} onClick={() => moveSel(x)}>{x}</MenuItem>)}
        <MenuItem onClick={() => { setMoveEl(null); setNewSec(''); }}><Add fontSize="small" sx={{ mr: 1 }} />New section…</MenuItem>
        {movable.some((l) => l.sec) && <MenuItem onClick={() => moveSel(null)} sx={{ color: 'text.secondary' }}>Out of sections</MenuItem>}
      </Menu>
      <Dialog open={newSec != null} onClose={() => setNewSec(null)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ pb: 1 }}>New section</DialogTitle>
        <DialogContent>
          <TextField autoFocus fullWidth size="small" placeholder="e.g. Favourites" value={newSec ?? ''} autoComplete="off"
            onChange={(e) => setNewSec(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && newSecName) { e.preventDefault(); moveSel(newSecName); setNewSec(null); } }} />
          <Typography sx={{ mt: 1, fontSize: 12.5, color: 'text.secondary' }}>A section is a heading in your build: it folds, and the copy and the post keep it.</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setNewSec(null)}>Cancel</Button>
          <Button disabled={!newSecName} onClick={() => { moveSel(newSecName); setNewSec(null); }}>Move {many(movable.length)}</Button>
        </DialogActions>
      </Dialog>
      <Menu anchorEl={lineMenu?.el} open={!!lineMenu} onClose={() => setLineMenu(null)}>
        {lineMenu && !lineMenu.line.adjust && !lineMenu.line.roll && <MenuItem onClick={() => { setEditing(lineMenu.line); const p = placeOf(lineMenu.line); if (p && lineMenu.line.unnamed) onJump(p); setLineMenu(null); }}>{lineMenu.line.unnamed ? 'Name it' : 'Edit'}</MenuItem>}
        {lineMenu && placeOf(lineMenu.line) && <MenuItem onClick={() => { showLine(lineMenu.line); setLineMenu(null); }}>Show on the page</MenuItem>}
        {lineMenu && st && <MenuItem onClick={() => { dropIds(st.run.id, lineMenu.line.ids); setLineMenu(null); toast('Removed – Journal can restore it'); }} sx={{ color: 'error.main' }}>Remove{lineMenu.line.times > 1 ? ` (all ${lineMenu.line.times})` : ''}</MenuItem>}
      </Menu>
      </>
  );
  const composerEl = (
      <Box data-nb-nograb={w ? '' : undefined} sx={{ display: curPanel || inPts || w?.tier === 'XS' ? 'none' : 'contents' }}>
        <Composer st={st} ocr={ocr} run={run} getPos={getPos} toast={toast} editing={editing} onDoneEdit={() => setEditing(null)}
          onCurCreated={(c) => openCur(c, true)} prefill={prefill} onFocusChange={setComposing} autoFocus={quick} onAdded={added}
          lines={w ? 4 : 3} onTall={setTall} notes={!notesOn ? 'off' : showNotes ? 'shown' : 'hidden'} />
      </Box>
  );

  if (split) {
    return (
      <>
        {mainHead}
        {runMenuEl}
        {lineMenuEl}
        <Box sx={{ flex: 1, minHeight: 0, display: 'flex' }}>
          <Box data-lab="winSplit" sx={{ width: w!.paneW, flexShrink: 0, minHeight: 0, display: 'flex', flexDirection: 'column', borderRight: `1px solid ${PANEL_BD}` }}>
            {toolsEl}
          </Box>
          <Box sx={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            {curPanelEl}
            {logEl}
            {composerEl}
          </Box>
        </Box>
      </>
    );
  }
  return (
    <>
      {inPts ? ptsHead : mainHead}
      {foldedRow}
      {runMenuEl}
      {chipsEl}
      {toolsEl}
      {curPanelEl}
      {logEl}
      {lineMenuEl}
      {/* window S: the build's room stays empty while it is being pulled bigger */}
      {small && !inPts && <Box sx={{ flex: 1 }} />}
      {composerEl}
    </>
  );
}

// sheetHead: the run's menu inside the sheet (a portal menu would balloon on a zoomed page)
// up: the phone sheet hugs the bottom of the screen, so the menu opens over the game above it
// post: undefined = the lab switch is off (the old "soon" item), null = nothing to post yet
function RunMenu({ up, runs, current, onPick, onNew, journal, onJournal, onCopy, post, onPaste, onDelete, onClose }: {
  up: boolean; runs: Run[]; current?: string; onPick: (id: string) => void; onNew: () => void;
  journal: boolean; onJournal: () => void; onCopy?: () => void; onClose: () => void;
  post?: (() => void) | null; onPaste?: () => void; onDelete?: () => void;
}) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!(e.target as Element | null)?.closest?.('[data-nb-runmenu]')) close.current(); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, []);
  const item = { display: 'flex', width: '100%', justifyContent: 'flex-start', gap: 1, px: 1.5, py: 1, fontSize: 14, textAlign: 'left' } as const;
  const tagSx = { ml: 'auto', pl: 1, fontSize: 11.5, color: 'text.secondary', fontWeight: 400, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 130 } as const;
  return (
    <Box data-nb-runmenu sx={{
      position: 'absolute', ...(up ? { bottom: 'calc(100% + 6px)' } : { top: '100%' }), left: 8, zIndex: 3, minWidth: 240, maxWidth: 'calc(100% - 16px)', py: 0.5,
      bgcolor: MENU_BG, border: `1px solid ${PANEL_BD}`, borderRadius: '10px', boxShadow: '0 8px 24px rgba(0,0,0,.6)', maxHeight: '70vh', overflowY: 'auto',
    }}>
      {runs.map((r) => {
        const tag = (post !== undefined || onPaste) ? runTag(r) : '';
        return (
          <ButtonBase key={r.id} onClick={() => onPick(r.id)} sx={{ ...item, fontWeight: r.id === current ? 800 : 400, color: r.id === current ? '#fff' : FG }}>
            <Box component="span" sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</Box>
            {tag && <Box component="span" data-lab={r.from === 'calc' ? 'oldImport' : 'loadBuild'} sx={tagSx}>{tag}</Box>}
          </ButtonBase>
        );
      })}
      <ButtonBase onClick={onNew} sx={item}><Add sx={{ fontSize: 18 }} />New build</ButtonBase>
      {onPaste && <ButtonBase data-lab="loadBuild" onClick={onPaste} sx={item}><ContentPaste sx={{ fontSize: 18 }} />Paste a build<Box component="span" sx={tagSx}>from a thread</Box></ButtonBase>}
      <Box sx={{ my: 0.5, borderTop: `1px solid ${PANEL_BD}` }} />
      <ButtonBase onClick={onJournal} sx={item}>
        {journal ? <><ArrowBack sx={{ fontSize: 18 }} />Back to the build</> : <><History sx={{ fontSize: 18 }} />Journal<Box component="span" sx={{ ml: 'auto', fontSize: 11.5, color: 'text.secondary' }}>entries, fixes, undo</Box></>}
      </ButtonBase>
      <ButtonBase onClick={onCopy} disabled={!onCopy} sx={{ ...item, opacity: onCopy ? 1 : 0.45 }}><ContentCopy sx={{ fontSize: 18 }} />Copy the build as text</ButtonBase>
      {post === undefined ? (
        <ButtonBase disabled sx={{ ...item, opacity: 0.45 }}><ChatBubbleOutline sx={{ fontSize: 18 }} />Post as a comment<Box component="span" sx={{ ml: 'auto', fontSize: 11.5 }}>soon</Box></ButtonBase>
      ) : (
        <ButtonBase data-lab="postBuild" onClick={post ?? undefined} disabled={!post} sx={{ ...item, opacity: post ? 1 : 0.45 }}>
          <ChatBubbleOutline sx={{ fontSize: 18 }} />Post as a comment
        </ButtonBase>
      )}
      {onDelete && (
        <>
          <Box sx={{ my: 0.5, borderTop: `1px solid ${PANEL_BD}` }} />
          <ButtonBase data-lab="loadBuild" onClick={onDelete} sx={{ ...item, color: '#ef9a9a' }}><DeleteOutline sx={{ fontSize: 18 }} />Delete this build</ButtonBase>
        </>
      )}
    </Box>
  );
}

// calcMenu: the calculator's own settings, under ⚙ (an inline menu, like the build's)
// win (pcWindow): one tap to stand the window along a whole edge, or back to the first window
function SettingsMenu({ up, pc, win, onHide, onClose, onDots }: { up: boolean; pc: boolean; win?: boolean; onHide?: () => void; onClose: () => void; onDots?: () => void }) {
  const close = useRef(onClose);
  close.current = onClose;
  const prefs = useNbPrefs();
  const mkSig = useMkSignal();
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!(e.target as Element | null)?.closest?.('[data-nb-runmenu]')) close.current(); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, []);
  const item = { display: 'flex', width: '100%', justifyContent: 'flex-start', alignItems: 'center', gap: 1, px: 1.5, py: 1, fontSize: 14, textAlign: 'left', color: FG } as const;
  const sub = { display: 'block', fontSize: 11.5, color: 'text.secondary', lineHeight: 1.3 } as const;
  return (
    <Box data-nb-runmenu data-lab="calcMenu" sx={{
      position: 'absolute', ...(up ? { bottom: 'calc(100% + 6px)' } : { top: '100%' }), right: 8, zIndex: 3, width: 270, maxWidth: 'calc(100% - 16px)', py: 0.5,
      bgcolor: MENU_BG, border: `1px solid ${PANEL_BD}`, borderRadius: '10px', boxShadow: '0 8px 24px rgba(0,0,0,.6)',
    }}>
      <Typography sx={{ px: 1.5, pt: 0.5, pb: 0.25, fontSize: 11.5, fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', color: 'text.secondary' }}>Calculator</Typography>
      {win && (
        <Box data-lab="pcWindow">
          <ButtonBase onClick={() => { setNbPrefs({ win: { ...prefs.win, l: 0, r: null, t: 0, b: 0 } }); onClose(); }} sx={item}>
            <AlignHorizontalLeft sx={{ fontSize: 18 }} />
            <span>Along the left edge<Box component="span" sx={sub}>full height, like a side panel</Box></span>
          </ButtonBase>
          <ButtonBase onClick={() => { setNbPrefs({ win: { ...prefs.win, l: null, r: 0, t: 0, b: 0 } }); onClose(); }} sx={item}>
            <AlignHorizontalRight sx={{ fontSize: 18 }} />
            <span>Along the right edge<Box component="span" sx={sub}>full height</Box></span>
          </ButtonBase>
          <ButtonBase onClick={() => { setNbPrefs({ win: WIN_DEF }); onClose(); }} sx={item}>
            <RestartAlt sx={{ fontSize: 18 }} />
            <span>Reset size and place<Box component="span" sx={sub}>a window at the bottom left</Box></span>
          </ButtonBase>
          <Typography sx={{ ...sub, px: 1.5, pb: 0.75 }}>Or drag it anywhere and pull an edge or a corner – it sticks to the screen edges.</Typography>
        </Box>
      )}
      {pc && (
        <>
          <ButtonBase onClick={() => { setNbPrefs({ side: prefs.side === 'right' ? 'left' : 'right' }); onClose(); }} sx={item}>
            <SwapHoriz sx={{ fontSize: 18 }} />Move to the {prefs.side === 'right' ? 'left' : 'right'}
          </ButtonBase>
          <ButtonBase onClick={() => { setNbPrefs({ folded: true }); onClose(); }} sx={item}>
            {prefs.side === 'right' ? <ChevronRight sx={{ fontSize: 18 }} /> : <ChevronLeft sx={{ fontSize: 18 }} />}
            <span>Fold into a bar<Box component="span" sx={sub}>points and the input line at the bottom</Box></span>
          </ButtonBase>
        </>
      )}
      {mkSig.live && (
        <Box data-lab="cards">
          <ButtonBase onClick={() => { onClose(); mkAsk('toggle'); }} sx={item}>
            <EditOutlined sx={{ fontSize: 18 }} />
            <span>{mkSig.mode === 'markup' ? 'Back to playing' : 'Fix the cards'}<Box component="span" sx={sub}>{mkSig.mode === 'markup' ? 'taps take cards again' : 'a wrong frame, name, price or rule'}</Box></span>
          </ButtonBase>
          <ButtonBase onClick={() => { onClose(); mkAsk('prefs'); }} sx={item}>
            <StyleOutlined sx={{ fontSize: 18 }} />
            <span>Cards look<Box component="span" sx={sub}>outlines, picked cards, requirements</Box></span>
          </ButtonBase>
          <ButtonBase onClick={() => { onClose(); mkAsk('edits'); }} sx={item}>
            <History sx={{ fontSize: 18 }} />
            <span>Edits in this game<Box component="span" sx={sub}>everyone’s and yours</Box></span>
          </ButtonBase>
        </Box>
      )}
      {onDots && (
        <ButtonBase data-lab="notePins" onClick={() => { onClose(); onDots(); }} sx={item}>
          <StickyNote sx={{ fontSize: 18 }} />
          <span>Note dots<Box component="span" sx={sub}>size and colour of the dots on the game</Box></span>
        </ButtonBase>
      )}
      {/* static mode: no card taps, the classic calculator (counters, dice, notes); its head has the way back */}
      <ButtonBase data-nb-static onClick={() => { onClose(); setStaticMode(true); }} sx={item}>
        <DoNotTouchOutlined sx={{ fontSize: 18 }} />
        <span>Static mode<Box component="span" sx={sub}>no clickable cards – the classic calculator with dice and notes</Box></span>
      </ButtonBase>
      {onHide && (
        <ButtonBase onClick={() => { onClose(); onHide(); }} sx={item}>
          <VisibilityOff sx={{ fontSize: 18 }} />
          <span>Hide the calculator<Box component="span" sx={sub}>back on from the game's description</Box></span>
        </ButtonBase>
      )}
    </Box>
  );
}

// notePins: the dots' size and colour – the player's default for every game, or this game's own
function PinLookDialog({ game, onClose }: { game: string; onClose: () => void }) {
  const look = usePinLook(game);
  const [here, setHere] = useState(look.own);
  const set = (p: { size?: number; color?: string; aura?: PinAura; glow?: string }) => setPinLook(p, here ? game : null);
  const gameLook = useMk().look;
  const gameGlow = glowOf({ glow: 'game', color: '' }, gameLook);
  const lbl = { fontSize: 12.5, color: 'text.secondary', mb: 0.75 } as const;
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle sx={{ pb: 1 }}>Note dots</DialogTitle>
      <DialogContent>
        <ButtonGroup size="small" fullWidth sx={{ mb: 2 }}>
          <Button variant={!here ? 'contained' : 'outlined'} onClick={() => setHere(false)} sx={{ textTransform: 'none' }}>Every game</Button>
          <Button variant={here ? 'contained' : 'outlined'} onClick={() => setHere(true)} sx={{ textTransform: 'none' }}>Only this game</Button>
        </ButtonGroup>
        <Typography sx={lbl}>Size</Typography>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
          {PIN_SIZES.map((z) => (
            <ButtonBase key={z} onClick={() => set({ size: z })} aria-label={`Size ${z}`} sx={{ width: 48, height: 48, borderRadius: 2, border: '1px solid', borderColor: look.size === z ? '#fff' : 'divider' }}>
              <Box sx={{ width: z, height: z, borderRadius: '50%', bgcolor: look.color, border: '2px solid rgba(0,0,0,.55)' }} />
            </ButtonBase>
          ))}
        </Stack>
        <Typography sx={lbl}>Colour</Typography>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          {PIN_COLORS.map((c) => (
            <ButtonBase key={c} onClick={() => set({ color: c })} aria-label={`Colour ${c}`} sx={{ width: 36, height: 36, borderRadius: '50%', bgcolor: c, border: '3px solid', borderColor: look.color === c ? '#fff' : 'transparent', boxShadow: '0 0 0 1px rgba(0,0,0,.5)' }} />
          ))}
        </Stack>
        <Typography sx={{ ...lbl, mt: 2 }}>Glow colour</Typography>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          {GLOW_COLORS.map((c) => (
            <Tooltip key={c} title={c === 'game' ? "Like this game's cards – picked for contrast on its pages" : ''}>
              <ButtonBase onClick={() => set({ glow: c })} aria-label={c === 'game' ? "Glow like this game's cards" : `Glow ${c}`} sx={{
                height: 36, minWidth: 36, px: c === 'game' ? 1.25 : 0, borderRadius: 99, gap: 0.75, fontSize: 13, color: FG,
                bgcolor: c === 'game' ? 'transparent' : c, border: '3px solid', borderColor: look.glow === c ? '#fff' : c === 'game' ? 'divider' : 'transparent',
              }}>{c === 'game' && <><Box component="span" sx={{ width: 14, height: 14, borderRadius: '50%', bgcolor: gameGlow, boxShadow: `0 0 8px ${gameGlow}` }} />Game's cards</>}</ButtonBase>
            </Tooltip>
          ))}
        </Stack>
        <Typography sx={{ ...lbl, mt: 2 }}>Glow <span style={{ opacity: 0.6 }}>(lab: try them on the page)</span></Typography>
        <Stack direction="row" spacing={0.75} sx={{ flexWrap: 'wrap', rowGap: 0.75 }}>
          {PIN_AURAS.map((a) => (
            <Button key={a.id} size="small" variant={look.aura === a.id ? 'contained' : 'outlined'} color="inherit" onClick={() => set({ aura: a.id })} sx={{ textTransform: 'none', minWidth: 0 }}>{a.name}</Button>
          ))}
        </Stack>
        {import.meta.env.DEV && <Button size="small" href="/dot-lab" target="_blank" sx={{ mt: 1, textTransform: 'none', px: 0 }}>Fine-tune the Aura (dev: /dot-lab) →</Button>}
        {here && look.own && <Button size="small" onClick={() => { resetPinLook(game); setHere(false); }} sx={{ mt: 2, textTransform: 'none' }}>Use my default here</Button>}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Done</Button></DialogActions>
    </Dialog>
  );
}

// pcPanel: the folded column – a floating bar. Grab it anywhere but a control and drop it: it sticks to the nearest
// corner or the middle of the top / bottom edge. − / + like the phone bar, and the input line: the build is out of
// sight but still kept. As wide as what is in it.
const DOCK_TOP = 72; // under the site header
function FloatBar({ st, series, ocr, run, getPos, toast, onAdd, onRoll, rollLabel }: {
  st: State | null; series: Series; ocr: Sugg[]; run: () => string; getPos: () => Pos | null; toast: (s: string, undo?: () => void) => void;
  onAdd: () => void; onRoll?: () => void; rollLabel: string;
}) {
  const lab = useNbLab();
  const { dock } = useNbPrefs();
  const hold = lab('holdRepeat');
  const curs = st?.curs ?? [];
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null); // while dragging: the box's top-left
  // window listeners: the pointer may outrun the box, it must still follow
  const grab = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as Element).closest('button, input, textarea, a, [role="button"]')) return;
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    e.preventDefault();
    const ox = e.clientX - r.left, oy = e.clientY - r.top;
    const clamp = (x: number, y: number) => ({
      x: Math.max(0, Math.min(window.innerWidth - r.width, x - ox)),
      y: Math.max(0, Math.min(window.innerHeight - r.height, y - oy)),
    });
    let last = clamp(e.clientX, e.clientY);
    setAt(last);
    const move = (ev: PointerEvent) => { last = clamp(ev.clientX, ev.clientY); setAt(last); };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const cx = last.x + r.width / 2, cy = last.y + r.height / 2, w = window.innerWidth;
      const h = cx < w / 3 ? 'l' : cx > (w * 2) / 3 ? 'r' : 'c';
      setNbPrefs({ dock: `${cy < window.innerHeight / 2 ? 't' : 'b'}${h}` as typeof dock });
      setAt(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const v = dock[0] === 't' ? { top: DOCK_TOP } : { bottom: 16 };
  const hz = dock[1] === 'l' ? { left: 16 } : dock[1] === 'r' ? { right: 16 } : { left: '50%', transform: 'translateX(-50%)' };
  const place = at ? { left: at.x, top: at.y } : { ...v, ...hz };
  return (
    <Box ref={box} data-nb-float data-lab="pcPanel" role="region" aria-label="Notebook" onPointerDown={grab} sx={{
      position: 'fixed', ...place, zIndex: Z, width: 'max-content', minWidth: 380, maxWidth: 'min(640px, calc(100vw - 32px))',
      bgcolor: PANEL_BG, color: FG, border: `1px solid ${PANEL_BD}`, borderRadius: '12px', boxShadow: '0 10px 30px rgba(0,0,0,.55)', overflow: 'hidden',
      cursor: at ? 'grabbing' : 'grab', userSelect: at ? 'none' : undefined, '& button, & textarea, & input': { cursor: 'auto' },
      '& button': { cursor: 'pointer' },
    }}>
      {/* a grip like a sheet's: says "this moves" without a column of dots */}
      <Box sx={{ height: 10, display: 'flex', justifyContent: 'center', alignItems: 'flex-end' }}>
        <Box sx={{ width: 36, height: 4, borderRadius: 2, bgcolor: 'rgba(255,255,255,.18)' }} />
      </Box>
      <Stack direction="row" alignItems="flex-start" spacing={1} sx={{ px: 1, pt: 0.5, pb: 0.75 }}>
        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
          {curs.map((c) => (
            <CurCtl key={c.id} c={c} pend={series.pending?.cur === c.id ? series.pending.delta : 0} hold={hold} tight={false} soft={lab('softPM')}
              onStep={(sign) => series.bump(c, sign * (hold ? c.step ?? 1 : 1))} />
          ))}
          {!curs.length && (
            <ButtonBase onClick={onAdd} sx={{ height: 32, px: 1.25, gap: 0.5, borderRadius: '7px', border: `1px solid ${BTN_BD}`, fontSize: 13.5, fontWeight: 700 }}>
              <Add sx={{ fontSize: 16 }} />Add points
            </ButtonBase>
          )}
        </Box>
        <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0 }}>
          {onRoll && <SqBtn label={`Roll ${rollLabel}`} onClick={onRoll} sx={{ width: 32, height: 32, color: '#fc3447' }}><Casino /></SqBtn>}
          <SqBtn label="Open the notebook" onClick={() => setNbPrefs({ folded: false })} sx={{ width: 32, height: 32, color: 'text.secondary' }}><OpenInFull sx={{ fontSize: '17px !important' }} /></SqBtn>
        </Stack>
      </Stack>
      <Composer st={st} ocr={ocr} run={run} getPos={getPos} toast={toast} editing={null} onDoneEdit={() => {}} onCurCreated={() => {}} prefill={null}
        onAdded={(said, ids) => { const r = run(); toast(said.startsWith('🎲') ? said : `✓ ${said}`, () => dropIds(r, ids)); return false; }} />
    </Box>
  );
}

// pcWindow S / M: the points as − 7p + cells, as many per line as the window's width takes (PcWindow.chipLayout);
// the die (a quick roll of the dice row's formula) and ⋯ (points & dice: rename, add, start, colour) at the end.
// The numbers only show, like on the phone bar: setup is behind ⋯, or in the full rows of a taller window.
// XS (winBar): one line – the window's grip moves from a strip on top to dots at the left, and the right side
// keeps clear of the corner's resize mark.
function ChipGrid({ st, series, cols, side, xs, rollLabel, onRoll, onSetup, onAdd }: {
  st: State | null; series: Series; cols: number; side: boolean; xs?: boolean; rollLabel: string; onRoll: () => void; onSetup: () => void; onAdd: () => void;
}) {
  const lab = useNbLab();
  const hold = lab('holdRepeat');
  const curs = st?.curs ?? [];
  const [spin, setSpin] = useState(0);
  return (
    <Stack data-lab={xs ? 'pcWindow winBar' : 'pcWindow'} direction="row" alignItems="center" spacing={0.75} sx={{ px: 1, pt: 0.75, pb: 0.75, flexShrink: 0, ...(xs ? { pl: 0.5, pr: '18px' } : {}) }}>
      {xs && (
        <Box aria-hidden sx={{ flexShrink: 0, alignSelf: 'stretch', width: 10, display: 'grid', gridTemplateColumns: 'repeat(2, 3px)', gap: '3px', alignContent: 'center', justifyContent: 'center' }}>
          {[0, 1, 2, 3, 4, 5].map((i) => <Box key={i} sx={{ width: 3, height: 3, borderRadius: '50%', bgcolor: 'rgba(255,255,255,.3)' }} />)}
        </Box>
      )}
      {curs.length ? (
        <Box sx={{ flex: 1, minWidth: 0, display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: '6px 4px', alignItems: 'center', justifyItems: 'center' }}>
          {curs.map((c) => (
            <CurCtl key={c.id} c={c} pend={series.pending?.cur === c.id ? series.pending.delta : 0} hold={hold} tight soft={lab('softPM')}
              onStep={(sign) => series.bump(c, sign * (hold ? c.step ?? 1 : 1))} />
          ))}
        </Box>
      ) : (
        <ButtonBase onClick={onAdd} sx={{ flex: 1, height: 34, gap: 0.75, borderRadius: '8px', border: `1px dashed ${BTN_BD}`, fontSize: 14, fontWeight: 700, color: FG }}>
          <Add sx={{ fontSize: 18 }} />Count points
        </ButtonBase>
      )}
      <Box sx={{ display: 'flex', flexDirection: side ? 'row' : 'column', gap: '4px', flexShrink: 0 }}>
        <SqBtn label={`Roll ${rollLabel}`} onClick={() => { onRoll(); setSpin((x) => x + 1); }} sx={{ width: 32, height: 32, color: '#fc3447' }}>
          <Casino key={spin} sx={spin ? { animation: 'nbRoll .4s ease-out', '@keyframes nbRoll': { from: { transform: 'rotate(-200deg) scale(.7)' }, to: { transform: 'none' } } } : undefined} />
        </SqBtn>
        <SqBtn label="Points and dice: rename, add, start, colour" onClick={onSetup} sx={{ width: 32, height: 32, color: 'text.secondary' }}><MoreHoriz /></SqBtn>
      </Box>
    </Stack>
  );
}

function Empty() {
  return (
    <Box sx={{ p: 1.5, color: 'text.secondary', fontSize: 13.5, lineHeight: 1.7 }}>
      Write what you take, one line each:
      <Box component="pre" sx={{ m: 0, mt: 0.5, fontSize: 13, color: 'text.primary', whiteSpace: 'pre-wrap' }}>{`Telepathy 20p      ← spend (no sign = spend)
Lazy +5p           ← gain
Human              ← free
Agility x3 10p     ← taken 3 times
## Drawbacks min 3 ← section
! remember the dog ← note
d20                ← dice`}</Box>
      One letter is enough for the points (p). Orange = I did not understand, tap the answer.
    </Box>
  );
}

// game lab onceIntro: once per browser (not per game) – the three things to know, instead of a tour
function OnceIntro() {
  const [seen, setSeen] = useState(() => lsGet('nb2.intro') === '1');
  if (seen) return null;
  const li = { fontSize: 13, lineHeight: 1.4, color: 'rgba(255,255,255,.85)' } as const;
  return (
    <Box data-lab="onceIntro" sx={{ mt: 0.75, mb: 1, p: 1.25, borderRadius: '10px', bgcolor: 'rgba(79,195,247,.08)', border: '1px solid rgba(79,195,247,.35)' }}>
      <Typography sx={li}>• <b>Tap a card</b> in the game – it is written here with its price.</Typography>
      <Typography sx={li}>• <b>Type anything</b> – it is a note, pinned where you are reading. Drag its dot on the page to move it.</Typography>
      <Typography sx={li}>• Tap a line here to change a price or remove it. A card by hand: <code>[Name] 20p</code></Typography>
      <Button size="small" onClick={() => { lsSet('nb2.intro', '1'); setSeen(true); }} sx={{ mt: 0.5, textTransform: 'none', px: 0 }}>Got it</Button>
    </Box>
  );
}

// sheetFit: the empty sheet teaches by example; a tap puts the example into the line
function Empty2({ curs, journal, pts, notes, md, onTry }: { curs: Cur[]; journal: boolean; pts: boolean; notes?: boolean; md?: boolean; onTry: (text: string) => void }) {
  const postN = useNbLab()('postNotes'); // the notes go with the post and the copy
  if (journal) return <Typography sx={{ p: 1.5, fontSize: 13.5, color: 'text.secondary' }}>Nothing yet. Every entry, fix and undo will be listed here.</Typography>;
  const u = curs[0]?.short[0] ?? 'p';
  const ex: [string, string][] = md ? [
    [`[Telepathy] 20${u}`, `a card, spend 20${u} – tapping it in the game writes this for you`],
    [`[Lazy] +5${u}`, `a card that gives 5${u}`],
    ['[Human]', 'a free card'],
    ['Pet the **dog**', 'any other text is a note (markdown), with a dot on the page'],
  ] : [
    [`Telepathy 20${u}`, `spend 20${u} – no sign means spend`],
    [`Lazy +5${u}`, `get 5${u}`],
    ['Human', 'a free pick'],
    [`Agility x3 10${u}`, 'taken 3 times, 10 each'],
    ['! ask about the dog', !notes ? 'a note, not in the build' : postN ? 'a note – it goes with the build, where you wrote it' : 'a note for yourself – not in the copied text'],
  ];
  return (
    <Box data-lab="sheetFit" sx={{ px: 0.5, py: 1 }}>
      <Typography sx={{ fontWeight: 700, fontSize: 14.5, mb: 0.5, px: 0.5 }}>{md ? 'Tap cards in the game, write anything here' : 'Write what you take – one line each'}</Typography>
      {ex.map(([t, dsc]) => (
        // a narrow sheet: the explanation goes under the example, not into a thin column beside it
        <ButtonBase key={t} onClick={() => onTry(t)} sx={{ display: 'flex', flexWrap: 'wrap', width: '100%', justifyContent: 'flex-start', alignItems: 'center', columnGap: 1.25, rowGap: 0.25, py: 0.5, px: 0.5, borderRadius: 1, textAlign: 'left', '@media (hover: hover)': { '&:hover': { bgcolor: BTN_BG } } }}>
          <Box component="code" sx={{ fontFamily: 'ui-monospace, monospace', fontSize: 13.5, color: FG, bgcolor: BTN_BG, border: `1px solid ${BTN_BD}`, borderRadius: '6px', px: 0.75, py: '2px', whiteSpace: 'nowrap', flexShrink: 0, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t}</Box>
          <Typography sx={{ flex: '1 1 160px', minWidth: 0, fontSize: 13, color: 'text.secondary', lineHeight: 1.3 }}>{dsc}</Typography>
        </ButtonBase>
      ))}
      <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.75, px: 0.5 }}>
        Tap an example to try it. {curs.length ? (pts ? 'Your points are above – rename them or add another kind there.' : 'Your points are at the top – tap them to change them or add another kind.') : 'Points are created the first time you write a price.'}
      </Typography>
    </Box>
  );
}

// gameZoom: the game page's three view modes (same icons and names as CyoaPage/GameContent). In the head: a small
// segmented group. fixed: the page's old group at the bottom right, while the notebook has no head on screen.
const VIEWS: { v: GameView; title: string; Icon: typeof FitScreen }[] = [
  { v: 'fit', title: 'Fit to Container', Icon: FitScreen },
  { v: 'wide', title: 'Fit to Screen Width', Icon: AspectRatio },
  { v: 'orig', title: 'Original Size', Icon: ZoomOutMap },
];
function ViewModes({ ctl, fixed, tight }: { ctl: ViewCtl; fixed?: boolean; tight?: boolean }) {
  if (fixed) {
    return (
      <Box data-lab="gameZoom" sx={{ position: 'fixed', bottom: 'calc(20px + env(safe-area-inset-bottom))', right: 20, zIndex: 1000 }}>
        <ButtonGroup variant="contained" size="small" sx={{ backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: '4px' }}>
          {VIEWS.map(({ v, title, Icon }) => (
            <Tooltip key={v} title={title} placement="top">
              <Button onClick={() => ctl.onMode(v)} aria-pressed={ctl.mode === v}
                sx={{ backgroundColor: ctl.mode === v ? '#4a4a4a' : 'transparent', color: 'white', '&:hover': { backgroundColor: '#636363' } }}>
                <Icon />
              </Button>
            </Tooltip>
          ))}
        </ButtonGroup>
      </Box>
    );
  }
  return (
    <Box data-lab="gameZoom" role="group" aria-label="Game size" sx={{ display: 'flex', flexShrink: 0, border: `1px solid ${BTN_BD}`, borderRadius: '7px', overflow: 'hidden' }}>
      {VIEWS.map(({ v, title, Icon }, i) => (
        <Tooltip key={v} title={title}>
          <ButtonBase onClick={() => ctl.onMode(v)} aria-label={title} aria-pressed={ctl.mode === v} sx={{
            width: tight ? 26 : 30, height: 28, color: ctl.mode === v ? '#fff' : 'text.secondary', bgcolor: ctl.mode === v ? 'rgba(255,255,255,.16)' : 'transparent',
            borderLeft: i ? `1px solid ${BTN_BD}` : 0, '@media (hover: hover)': { '&:hover': { bgcolor: 'rgba(255,255,255,.1)' } },
          }}>
            <Icon sx={{ fontSize: 18 }} />
          </ButtonBase>
        </Tooltip>
      ))}
    </Box>
  );
}

// the build head's buttons: Newest last | Game order, and Notes (pressed = on)
function headBtn(on: boolean) {
  return {
    height: 26, px: 1, borderRadius: '7px', fontSize: 12.5, fontWeight: 700, flexShrink: 0,
    border: `1px solid ${on ? 'rgba(255,255,255,.5)' : BTN_BD}`, color: on ? '#fff' : 'text.secondary', bgcolor: on ? BTN_BG : 'transparent',
  } as const;
}
// widths of the build list where its head runs out of room for Build · Newest last · Game order · Notes N:
// below 350 the word "Build" goes, below 300 (a 280px PC window) the Notes button keeps only its icon and number
const HEAD_STEPS = [300, 350] as const;
// the window's head with the game's view modes: below 330 the ⋮⋮ goes and the modes get narrower – the build's name keeps its room
const ZOOM_HEAD_STEPS = [330] as const;
// how many of the widths (ascending) the element reaches; 0 while hidden keeps the last answer
function useWidthStep(el: HTMLElement | null, steps: readonly number[]): number {
  const [step, setStep] = useState(steps.length);
  useLayoutEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const f = () => { const x = el.clientWidth; if (x) setStep(steps.filter((s) => x >= s).length); };
    f();
    const ro = new ResizeObserver(f);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el, steps]);
  return step;
}

// buildTools: the head folds its section (a folded one shows how many entries and their sum); in select mode a tap
// selects the whole section, folded or not
function GroupHead({ g, curs, shut, onFold, sel, onSel }: {
  g: Group; curs?: Cur[]; shut?: boolean; onFold?: () => void; sel?: 'all' | 'some' | 'none'; onSel?: () => void;
}) {
  const s = secStatus(g);
  const need = g.sec ? g.sec.min ?? g.sec.max : null;
  const look = { fontSize: 12, fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', color: s === 'short' ? ORANGE : s === 'over' ? 'error.main' : 'text.secondary' } as const;
  const text = <>{g.title}{need != null && ` (${g.count}/${need})`}{s === 'over' && ` – max ${g.sec!.max}`}</>;
  if (!onFold) return <Typography sx={{ mt: 1, mb: 0.25, px: 0.5, ...look }}>{text}</Typography>;
  const sum: Cost[] = [];
  if (shut) for (const l of g.lines) if (!l.roll && !l.note) for (const c of l.costs) { const x = sum.find((y) => y.cur === c.cur); if (x) x.delta = round2(x.delta + c.delta); else sum.push({ ...c }); }
  const chev = shut ? <ChevronRight sx={{ fontSize: 17 }} /> : <KeyboardArrowDown sx={{ fontSize: 17 }} />;
  return (
    <Stack data-lab="buildTools" direction="row" alignItems="center" sx={{ mt: 0.75 }}>
      <ButtonBase onClick={sel ? onSel : onFold} aria-expanded={sel ? undefined : !shut}
        {...(sel ? { role: 'checkbox', 'aria-checked': sel === 'all' ? true : sel === 'some' ? 'mixed' : false } : {})}
        sx={{ flex: 1, minWidth: 0, justifyContent: 'flex-start', gap: 0.5, px: 0.5, py: 0.35, borderRadius: 1, textAlign: 'left', color: look.color }}>
        {sel ? (sel === 'all' ? <CheckBox sx={{ fontSize: 17, color: 'primary.main' }} /> : sel === 'some' ? <IndeterminateCheckBox sx={{ fontSize: 17, color: 'primary.main' }} /> : <CheckBoxOutlineBlank sx={{ fontSize: 17 }} />) : chev}
        <Typography noWrap sx={{ ...look, minWidth: 0 }}>{text}</Typography>
        {shut && <Typography sx={{ fontSize: 12, fontWeight: 700, color: 'text.disabled', flexShrink: 0 }}>· {g.lines.length}</Typography>}
        {shut && sum.length > 0 && curs && <Typography sx={{ ml: 'auto', pl: 1, fontSize: 13, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}><CostSpans costs={sum} curs={curs} /></Typography>}
      </ButtonBase>
      {sel && <IconButton size="small" onClick={onFold} aria-label={shut ? 'Unfold the section' : 'Fold the section'} sx={{ color: 'text.secondary' }}>{chev}</IconButton>}
    </Stack>
  );
}

function CostSpans({ costs, curs }: { costs: Cost[]; curs: Cur[] }) {
  return <>{costs.map((c, i) => { const cur = curs.find((x) => x.id === c.cur); return <span key={i} style={{ color: cur?.color, fontWeight: 700 }}>{i ? ' ' : ''}{sgn(c.delta)}{unitOf(cur)}</span>; })}</>;
}

function LineView({ l, curs }: { l: Line; curs: Cur[] }) {
  if (l.roll) return <Typography sx={{ fontSize: 14.5 }}>🎲 {l.label} = <b>{l.roll.total}</b><span style={{ opacity: 0.55 }}>{rollParts(l.roll)}</span></Typography>;
  if (l.note) return <Typography data-lab="buildNotes" sx={{ fontSize: 14.5, overflowWrap: 'anywhere' }}><StickyNote sx={{ fontSize: 15, verticalAlign: '-3px', mr: 0.5, color: 'text.secondary' }} />{l.label}</Typography>;
  const per = l.times > 1 ? l.costs.map((c) => ({ ...c, delta: round2(c.delta / l.times) })) : null;
  return (
    <Typography sx={{ fontSize: 14.5, wordBreak: 'break-word' }}>
      {l.unnamed ? <i style={{ opacity: 0.6 }}>{l.pos ? `p.${l.pos.page + 1} · unnamed` : 'unnamed'}</i> : l.adjust ? <i style={{ opacity: 0.7 }}>Adjustments</i> : l.label}
      {l.times > 1 && <b> ×{l.times}</b>}{' '}
      {l.costs.length ? <CostSpans costs={l.costs} curs={curs} /> : <span style={{ opacity: 0.55 }}>free</span>}
      {per && per.length > 0 && <span style={{ opacity: 0.55 }}> (<CostSpans costs={per} curs={curs} />×{l.times})</span>}
      {l.memo && <span style={{ opacity: 0.6 }}> {l.memo}</span>}
    </Typography>
  );
}

// receipt: name left, price right, comment under the name; a tap opens the row's actions under it
function ReceiptRow({ l, curs, pageGroup, where = '', open, onToggle, canJump, onEdit, onJump, onRemove, icons, md, pinColor, sel }: {
  l: Line; curs: Cur[]; pageGroup: boolean; where?: string; open: boolean; onToggle: () => void; canJump: boolean; onEdit: () => void; onJump: () => void; onRemove: () => void;
  sel?: boolean;     // buildTools select mode: a checkbox, the tap selects
  md?: boolean;      // game lab mdLine: a note is whole, as typed (its lines too); a comment keeps its lines
  pinColor?: string; // game lab notePins: the dot's colour – a note's mark here, a comment's mark by the card name
  icons?: boolean;   // pcPanel: ✎ and the blue eye always at hand (a mouse has room); the tap still opens Remove
}) {
  const canEdit = !l.adjust && !l.roll;
  const per = l.times > 1 ? l.costs.map((c) => ({ ...c, delta: round2(c.delta / l.times) })) : null;
  const act = { textTransform: 'none', minWidth: 0, px: 1.25, height: 32, color: FG, borderColor: BTN_BD } as const;
  // rowClamp: a paragraph-long name or comment takes two lines until the row is opened; an endless word wraps
  const lab = useNbLab();
  const clamp = lab('rowClamp');
  // takeMemos: a ×N line's comments (derive joins them with " · ", as the post has them) – here one line each
  const memos = lab('takeMemos') && l.times > 1 ? l.memo.split(' · ').filter(Boolean) : l.memo ? [l.memo] : [];
  const two = clamp && !open && !md ? { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' } as const : {};
  const lines = {}; // (mdLine: the markdown keeps the lines itself – pre-wrap would add its newlines between blocks)
  const dot = (c: string, mt: string) => <Box component="span" aria-hidden sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: c, border: '1.5px solid rgba(0,0,0,.5)', flexShrink: 0, mt }} />;
  const wrap = clamp ? { overflowWrap: 'anywhere' } as const : { wordBreak: 'break-word' } as const;
  return (
    <Box data-lab={l.roll ? 'receipt buildRolls' : l.note ? 'receipt buildNotes' : 'receipt'} sx={{ borderRadius: 1, bgcolor: open || sel ? 'rgba(255,255,255,.05)' : undefined }}>
      <Box sx={{ display: 'flex', alignItems: 'flex-start' }}>
      <ButtonBase onClick={onToggle} {...(sel !== undefined ? { role: 'checkbox', 'aria-checked': sel } : {})} sx={{ display: 'flex', flex: 1, minWidth: 0, alignItems: 'flex-start', gap: 1, py: 0.6, px: 0.5, borderRadius: 1, textAlign: 'left' }}>
        {sel !== undefined && (sel ? <CheckBox sx={{ fontSize: 19, color: 'primary.main', flexShrink: 0, mt: '1px' }} /> : <CheckBoxOutlineBlank sx={{ fontSize: 19, color: 'text.secondary', flexShrink: 0, mt: '1px' }} />)}
        {l.note ? (
          // buildNotes: the player's own text, no price; the sheet of paper says "not a pick"
          <Box sx={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'flex-start', gap: 0.75 }}>
            {pinColor ? dot(pinColor, '5px') : <StickyNote sx={{ fontSize: 16, color: 'text.secondary', mt: '2px', flexShrink: 0 }} />}
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography component="div" sx={{ fontSize: 14.5, lineHeight: 1.35, color: md ? 'rgba(255,255,255,.82)' : FG, overflowWrap: 'anywhere', ...two, ...lines }}>{md ? <Md text={l.label} /> : l.label}</Typography>
              {where && <Typography sx={{ fontSize: 11.5, color: 'text.disabled', lineHeight: 1.3 }}>{where}</Typography>}
            </Box>
          </Box>
        ) : l.roll ? (
          <>
            <Box sx={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <Casino sx={{ fontSize: 17, color: 'primary.main' }} />
              <Typography sx={{ fontSize: 15, lineHeight: 1.3 }}>{l.label}</Typography>
              {rollParts(l.roll) && <Typography noWrap sx={{ fontSize: 12, color: 'text.secondary', minWidth: 0 }}>{rollParts(l.roll)}</Typography>}
              {where && <Typography noWrap sx={{ fontSize: 11.5, color: 'text.disabled', minWidth: 0 }}>{where}</Typography>}
            </Box>
            <Typography sx={{ fontSize: 15, lineHeight: 1.3, fontWeight: 800, color: 'primary.main', fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>{l.roll.total}</Typography>
          </>
        ) : (<>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography data-lab={clamp ? 'rowClamp' : undefined} sx={{ fontSize: 15, lineHeight: 1.3, ...wrap, ...two }}>
            {l.unnamed ? <i style={{ opacity: 0.6 }}>{l.pos && !pageGroup ? `p.${l.pos.page + 1} · no name` : 'no name'}</i> : l.adjust ? <i style={{ opacity: 0.7 }}>Adjustments</i> : l.label}
            {l.times > 1 && <b style={{ opacity: 0.8 }}> ×{l.times}</b>}
          </Typography>
          {memos.map((m, i) => (
            <Typography key={i} component="div" data-lab={memos.length > 1 ? 'takeMemos' : undefined} sx={{ fontSize: 12.5, color: 'text.secondary', lineHeight: 1.3, ...wrap, ...two, ...lines, ...(md ? { display: 'flex', alignItems: 'baseline' } : {}) }}>
              {memos.length > 1 && <span style={{ opacity: 0.6 }}>• </span>}{pinColor && i === 0 && <Box component="span" sx={{ display: 'inline-block', width: 7, height: 7, borderRadius: '50%', bgcolor: pinColor, mr: 0.6, verticalAlign: '1px', flexShrink: 0 }} />}{md ? <Box sx={{ minWidth: 0, flex: 1 }}><Md text={m} /></Box> : m}
            </Typography>
          ))}
          {where && <Typography sx={{ fontSize: 11.5, color: 'text.disabled', lineHeight: 1.3 }}>{where}</Typography>}
        </Box>
        <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
          <Typography sx={{ fontSize: 15, lineHeight: 1.3, fontVariantNumeric: 'tabular-nums' }}>
            {l.costs.length ? <CostSpans costs={l.costs} curs={curs} /> : <span style={{ opacity: 0.55 }}>free</span>}
          </Typography>
          {per && per.length > 0 && <Typography sx={{ fontSize: 11.5, color: 'text.secondary', lineHeight: 1.2 }}>(<CostSpans costs={per} curs={curs} />×{l.times})</Typography>}
        </Box>
        </>)}
      </ButtonBase>
      {icons && (
        <Stack data-lab="pcPanel" direction="row" sx={{ flexShrink: 0, pt: '2px' }}>
          <Tooltip title={l.unnamed ? 'Name it' : 'Edit'}><span>
            <IconButton size="small" disabled={!canEdit} onClick={onEdit} aria-label={l.unnamed ? 'Name it' : 'Edit'} sx={{ color: 'text.secondary', visibility: canEdit ? 'visible' : 'hidden' }}><EditOutlined sx={{ fontSize: 17 }} /></IconButton>
          </span></Tooltip>
          <Tooltip title="Show on the page"><span>
            <IconButton size="small" disabled={!canJump} onClick={onJump} aria-label="Show on the page" sx={{ color: 'info.light', visibility: canJump ? 'visible' : 'hidden' }}><VisibilityOutlined sx={{ fontSize: 17 }} /></IconButton>
          </span></Tooltip>
        </Stack>
      )}
      </Box>
      {open && (
        <Stack direction="row" spacing={0.75} sx={{ px: 0.5, pb: 0.75, flexWrap: 'wrap', rowGap: 0.75 }}>
          {canEdit && !icons && <Button size="small" variant="outlined" onClick={onEdit} sx={act}>{l.unnamed ? 'Name it' : 'Edit'}</Button>}
          {canJump && !icons && <Button size="small" variant="outlined" startIcon={<NorthEast />} onClick={onJump} sx={act}>Show on page</Button>}
          <Button size="small" variant="outlined" onClick={onRemove} sx={{ ...act, color: RED, borderColor: RED + '66' }}>Remove{l.times > 1 ? ` all ${l.times}` : ''}</Button>
        </Stack>
      )}
    </Box>
  );
}

// ---------------------------------------------------------------- the input line

function KeyBtn({ children, onClick, color, label, wide }: { children: ReactNode; onClick: () => void; color?: string; label: string; wide?: boolean }) {
  return (
    <ButtonBase onClick={onClick} onMouseDown={pd} aria-label={label} title={label} sx={{
      flexShrink: 0, minWidth: wide ? 50 : 42, height: 30, px: 1, borderRadius: '7px', bgcolor: 'rgba(255,255,255,.08)', color: color ?? FG,
      fontSize: 16, fontWeight: 700, touchAction: 'manipulation', '&:active': { bgcolor: 'rgba(255,255,255,.16)' },
    }}>{children}</ButtonBase>
  );
}

function SuggCost({ s, curs }: { s: Sugg; curs: Cur[] }) {
  if (!s.costs.length) return <span style={{ opacity: 0.5 }}>free</span>;
  return <>{s.costs.map((c, i) => {
    const ids = c.unit ? resolveUnit(curs, c.unit) : curs.length === 1 ? [curs[0].id] : [];
    const cur = ids.length === 1 ? curs.find((x) => x.id === ids[0]) : undefined;
    return <span key={i} style={{ color: cur?.color ?? ORANGE }}>{i ? ' ' : ''}{sgn(c.delta)}{cur ? unitOf(cur) : c.unit ? ` ${c.unit}` : ''}</span>;
  })}</>;
}

// game lab tabHint: the key that takes the first suggestion
function TabKey() {
  return <Box component="kbd" data-lab="tabHint" sx={{ fontSize: 10.5, fontFamily: 'inherit', fontWeight: 700, px: 0.6, py: 0.1, borderRadius: 0.75, border: '1px solid currentColor', opacity: 0.6, lineHeight: 1.4 }}>Tab</Box>;
}

function Composer({ st, ocr, run, getPos, toast, editing, onDoneEdit, onCurCreated, prefill, onFocusChange, autoFocus, onAdded, lines, onTall, notes = 'off' }: {
  st: State | null; ocr: Sugg[]; run: () => string; getPos: () => Pos | null; toast: (s: string, undo?: () => void) => void;
  editing: Line | null; onDoneEdit: () => void; onCurCreated: (c: CurState) => void; prefill: { text: string; n: number } | null;
  onFocusChange?: (focused: boolean) => void;
  autoFocus?: boolean;                                       // quickAdd: the sheet opened from ✎ – type at once
  onAdded?: (said: string, ids: string[]) => boolean;        // quickAdd: true = the sheet closed
  lines?: number;                                            // longText: the field grows up to this many lines, then scrolls
  onTall?: (tall: boolean) => void;                          // ptsFold: the line wrapped onto a second row (a long entry)
  notes?: NotesMode;                                         // buildNotes: where a note goes (the preview says it)
}) {
  const lab = useNbLab();
  const gl = useGameLab();
  const scr = gl('screenSugg');   // game lab: names of the cards on screen now, before typing; on-screen matches first
  const tabHint = gl('tabHint');  // game lab: the first suggestion says "Tab" on a PC
  // game lab mdLine: a card is "_Name_ 20p", everything else is a note pinned here; noteMulti: line breaks stay
  const md = gl('mdLine');
  const multi = gl('noteMulti');
  const area = lab('noAutofill');
  // longText: a long entry is said once – in the field; the preview above is one line, a comment only "+ comment"
  const long = lab('longText');
  const look = lab('inputLook');
  const lean = lab('leanKeys');
  const row = lab('suggRow');
  const [text, setText] = useState('');
  const [focused, setFocused] = useState(false);
  const [card, setCard] = useState<{ ref: CardRef; label: string } | null>(null);
  const [notUnit, setNotUnit] = useState<Set<string>>(new Set());
  const [sec, setSec] = useState<string | null>(null);
  const [secMenu, setSecMenu] = useState<HTMLElement | null>(null);
  const [shake, setShake] = useState(0);
  const [more, setMore] = useState(false);
  const input = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const curs = st?.curs ?? [];
  const caretEnd = () => requestAnimationFrame(() => { const el = input.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });

  // follow the last section the player declared
  const lastSec = st?.currentSec ?? null;
  useEffect(() => { setSec(lastSec); }, [lastSec]);

  // an example from the empty sheet
  useEffect(() => { if (prefill) { setText(prefill.text); caretEnd(); } }, [prefill]);

  // editing a build line → its canonical text in the box (a note: "! text", as it was typed)
  useEffect(() => {
    if (!editing || !st) return;
    const t = md ? (editing.note ? editing.label : editing.unnamed ? ` ${renderIntent({ k: 'pick', label: '', costs: editing.costs, times: editing.times, memo: editing.memo }, st.curs).trim()}` : renderMd({ k: 'pick', label: editing.label, costs: editing.costs, times: editing.times, memo: editing.memo }, st.curs))
      : editing.note ? `! ${editing.label}`
      : editing.unnamed ? ` ${renderIntent({ k: 'pick', label: '', costs: editing.costs, times: editing.times, memo: editing.memo }, st.curs).trim()}` : renderIntent({ k: 'pick', label: editing.label, costs: editing.costs, times: editing.times, memo: editing.memo }, st.curs);
    setText(t);
    requestAnimationFrame(() => { input.current?.focus(); if (editing.unnamed) input.current?.setSelectionRange(0, 0); });
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps

  // a note being edited stays a note whatever is typed (a lost "!" must not turn it into a pick)
  const noteEdit = !!editing?.note;
  const parsed = useMemo<Parsed>(() => (noteEdit
    ? { intent: text.trim() ? { k: 'note', text: md ? text.trim() : text.replace(/\s+/g, ' ').trim().replace(/^!\s*/, '') } : { k: 'empty' }, issues: [] }
    : md ? parseMd(text, curs, { notUnit, long }) : parseLine(text, curs, { notUnit, long })), [text, curs, notUnit, long, noteEdit, md]);
  const it = parsed.intent;
  const issues = parsed.issues;
  const blank = it.k === 'empty' || (it.k === 'note' && !it.text); // a lone "!" writes nothing

  // the suggestion stays attached while the line still starts with its name
  useEffect(() => { if (card && !normLabel(text).startsWith(normLabel(card.label))) setCard(null); }, [text, card]);

  const labelPart = it.k === 'pick' ? it.label : text;
  const mine = useMemo<Sugg[]>(() => (st?.groups ?? []).flatMap((g) => g.lines).filter((l) => !l.unnamed && !l.adjust && !l.roll && !l.note)
    .map((l) => ({ label: l.label, costs: l.costs.map((c) => ({ delta: round2(c.delta / l.times), unit: curs.find((x) => x.id === c.cur)?.short[0] ?? null })), card: l.card, from: 'mine' as const })), [st, curs]);
  // screenSugg: what is on screen changes as the game scrolls under an open line – recount then
  const [scrTick, setScrTick] = useState(0);
  const typedShort = normLabel(labelPart).length < 2;
  useEffect(() => {
    if (!scr || !focused || !ocr.length) return undefined;
    let raf = 0;
    const f = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; setScrTick((n) => n + 1); }); };
    // capture: the game may scroll in its own stage (own zoom) – element scrolls don't bubble
    document.addEventListener('scroll', f, { passive: true, capture: true });
    return () => { document.removeEventListener('scroll', f, { capture: true }); if (raf) cancelAnimationFrame(raf); };
  }, [scr, focused, ocr.length]);
  const suggs = useMemo(() => {
    if (!focused || editing || text.startsWith('!') || text.startsWith('#') || (it.k === 'pick' && (it.costs.length || issues.length))) return [];
    if (md && !isCardLine(text)) return []; // mdLine: names come only after the card mark
    const seen = new Set<string>();
    const once = (xs: Sugg[]) => xs.filter((s) => { const k = normLabel(s.label); if (seen.has(k)) return false; seen.add(k); return true; });
    if (scr && typedShort) return once(screenSugg(ocr));
    return once((scr ? filterSuggScreen : filterSugg)([...mine, ...ocr], labelPart));
  }, [focused, editing, text, it, issues, mine, ocr, labelPart, scr, typedShort, scrTick]); // eslint-disable-line react-hooks/exhaustive-deps
  const pcKeys = typeof window !== 'undefined' && window.matchMedia?.('(pointer: fine)').matches;

  const takeSugg = (s: Sugg) => {
    const zone = s.costs.length ? s.costs.map((c) => `${c.delta > 0 ? '+' : '-'}${fmt(Math.abs(c.delta))}${c.unit ? unitFor(c.unit, curs) : ''}`).join(' ') : 'free';
    setText(md ? `${cardName(s.label)} ${zone === 'free' ? '' : `${zone} `}` : `${s.label} ${zone} `);
    if (s.card) setCard({ ref: s.card, label: s.label });
    caretEnd();
  };

  const apply = () => {
    if (blank) return;
    if (issues.length) { setShake((n) => n + 1); return; }
    const r = run();
    const pos = getPos() ?? undefined;
    const ids = (evs: { id: string }[]) => evs.map((e) => e.id);
    let wrote: string[] = [];
    let said = canonical || text.trim();
    if (editing?.note) {
      if (it.k !== 'note') { setShake((n) => n + 1); return; }
      editNote(r, editing.ids[0], it.text);
      onDoneEdit();
    } else if (editing) {
      if (it.k !== 'pick') { setShake((n) => n + 1); return; }
      editLine(r, editing, { label: it.label, costs: it.costs, times: it.times, memo: it.memo });
      onDoneEdit();
    } else if (it.k === 'pick') {
      wrote = addPick(r, { label: it.label, costs: it.costs, times: it.times, memo: it.memo, sec, src: card ? 'suggest' : 'typed', pos, card: card?.ref });
    } else if (it.k === 'adj') {
      const c = curs.find((x) => x.id === it.cur);
      wrote = ids(push(r, { k: 'adj', cur: it.cur, delta: it.set != null && c ? round2(it.set - c.value) : it.delta, ...(pos ? { pos } : {}) }));
    } else if (it.k === 'roll') {
      const res = rollDice(it.f);
      if (res) {
        const total = it.total ?? res.total;
        wrote = ids(push(r, { k: 'roll', f: it.f, parts: it.total != null ? [it.total] : res.parts, mod: it.total != null ? 0 : res.mod, total, ...(pos ? { pos } : {}) }));
        said = `🎲 ${it.f} = ${total}`;
        toast(said);
      }
    } else if (it.k === 'note') wrote = ids(push(r, { k: 'note', text: it.text, ...(sec ? { sec } : {}), ...(pos ? { pos } : {}) })); // in the section, like a pick
    else if (it.k === 'sec') { wrote = ids(push(r, { k: 'sec', name: it.name, ...(it.min != null ? { min: it.min } : {}), ...(it.max != null ? { max: it.max } : {}) })); setSec(it.name); }
    setText(''); setCard(null); setNotUnit(new Set());
    if (wrote.length && onAdded?.(said, wrote)) return; // quickAdd: written, the sheet is closing
    requestAnimationFrame(() => input.current?.focus());
  };

  // the orange answers
  const answer = (iss: Issue, curId: string) => {
    const c = curs.find((x) => x.id === curId);
    if (!c || !st) return;
    if (iss.unit) teachUnit(st.run.id, c, iss.unit);
    setText((t) => putUnit(t, iss.tok, c.short[0] ?? c.name));
  };
  const createCur = (iss: Extract<Issue, { k: 'unknown' }>) => {
    const r = run();
    const name = nameForUnit(iss.unit);
    const short = iss.unit.length <= 3 && iss.unit !== 'points' ? iss.unit.toLowerCase() : autoShort(name, curs);
    const id = addCurrency(r, st, name, short, 0);
    const fresh = derive(snapshotData(), r)?.curs.find((c) => c.id === id);
    if (fresh) onCurCreated(fresh);
  };

  // buttons above the keyboard: what is deep in a phone keyboard
  // sign: "+" / "×" glued to the number they belong to ("Lazy 5" + "+" → "Lazy +5"; "+" then "5" → "+5")
  // mdLine: the [ ] key – the name typed so far goes into brackets ("Telepathy 20p" → "[Telepathy] 20p"); on a card
  // it takes them off again; on an empty line: "[]" with the caret inside
  const wrapCard = () => {
    const nl = text.indexOf('\n');
    const first = nl < 0 ? text : text.slice(0, nl);
    const tail = nl < 0 ? '' : text.slice(nl);
    let next: string; let caret: number;
    const closed = /^\s*\[([^\]\n]*)\]\s?(.*)$/.exec(first);
    if (closed) { next = [closed[1], closed[2]].filter(Boolean).join(' ') + tail; caret = next.length - tail.length; }
    else if (!first.trim()) { next = `[]${tail}`; caret = 1; }
    else {
      const bare = first.replace(/^\s*\[/, '').trim();
      const p = parseLine(bare, curs, { notUnit });
      const label = p.intent.k === 'pick' && p.intent.label && bare.startsWith(p.intent.label) ? p.intent.label : bare;
      const rest = bare.slice(label.length).trim();
      next = `${cardName(label)} ${rest}`.trimEnd() + (rest ? '' : ' ') + tail;
      caret = next.length - tail.length;
    }
    setText(next);
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(caret, caret); });
  };
  const insert = (s: string, mode: 'raw' | 'word' | 'prefix' | 'sign' = 'raw') => {
    const el = input.current;
    const at = el?.selectionStart ?? text.length;
    let next: string; let caret: number;
    if (mode === 'prefix') {
      const bare = text.replace(/^(!|##)\s*/, '');
      next = text.startsWith(s) ? bare : `${s} ${bare}`;
      caret = next.length;
    } else if (mode === 'sign') {
      const before = text.slice(0, at);
      const m = /(^|\s)([+\-−–—×xX*]?)(\d[\d.,]*)$/.exec(before);
      if (m) {
        const from = at - m[3].length - m[2].length;
        next = text.slice(0, from) + s + m[3] + text.slice(at);
        caret = from + s.length + m[3].length;
      } else {
        const pad = before && !/\s$/.test(before) ? ' ' : '';
        next = before + pad + s + text.slice(at);
        caret = at + pad.length + s.length;
      }
    } else {
      const before = text.slice(0, at);
      const pad = mode === 'word' && before && !/\s$/.test(before) ? ' ' : '';
      const add = pad + s + (mode === 'word' ? ' ' : '');
      next = before + add + text.slice(at);
      caret = at + add.length;
    }
    setText(next);
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(caret, caret); });
  };

  const oldKeys = (
    <Stack direction="row" spacing={0.5} sx={{ px: 1, py: 0.5, overflowX: 'auto', flexShrink: 0, '& button': { minWidth: 38, height: 34, borderRadius: 1.5, fontWeight: 800, fontSize: 15, flexShrink: 0 } }}
      onMouseDown={pd}>
      <Button variant="outlined" color="inherit" onClick={() => insert('-', 'word')}>−</Button>
      <Button variant="outlined" color="inherit" onClick={() => insert('+', 'word')}>+</Button>
      {curs.map((c) => <Button key={c.id} variant="outlined" onClick={() => insert(c.short[0] ?? c.name)} sx={{ color: c.color, borderColor: c.color + '88', textTransform: 'none' }}>{c.short[0] ?? c.name}</Button>)}
      <Button variant="outlined" color="inherit" onClick={() => insert('free', 'word')} sx={{ textTransform: 'none' }}>free</Button>
      <Button variant="outlined" color="inherit" onClick={() => insert('×', 'word')}>×</Button>
      <Button variant="outlined" color="inherit" onClick={() => insert('!', 'prefix')}>!</Button>
      <Button variant="outlined" color="inherit" onClick={() => insert('##', 'prefix')}>##</Button>
      <Button variant="outlined" color="inherit" onClick={() => setText('d20')} sx={{ textTransform: 'none' }}>d20</Button>
    </Stack>
  );
  const postNote = lab('postNotes');
  const leanKeys = (
    <Stack data-lab="leanKeys" data-wheel-x direction="row" spacing={0.75} sx={{ px: 1, pb: 0.5, pt: 0.25, overflowX: 'auto', flexShrink: 0, scrollbarWidth: 'none' }} onMouseDown={pd}>
      <KeyBtn label="Plus: you get points" onClick={() => insert('+', 'sign')}>+</KeyBtn>
      {curs.map((c) => <KeyBtn key={c.id} color={c.color} label={`${c.name}: its letter`} onClick={() => insert(c.short[0] ?? c.name)}>{c.short[0] ?? c.name}</KeyBtn>)}
      {md ? <KeyBtn wide label="A card: its name in brackets, then the price" onClick={wrapCard}>[ ]</KeyBtn>
        : <KeyBtn label={notes === 'off' ? 'Note (not in the build)' : postNote ? 'Note (goes with the build)' : 'Note (not in the copied text)'} onClick={() => insert('!', 'prefix')}>!</KeyBtn>}
      {more && (
        <>
          <KeyBtn wide label="Free pick, then a comment" onClick={() => insert('free', 'word')}>free</KeyBtn>
          <KeyBtn label="Taken several times" onClick={() => insert('×', 'sign')}>×</KeyBtn>
          <KeyBtn label="Section" onClick={() => insert('##', 'prefix')}>##</KeyBtn>
          <KeyBtn wide label="Roll a d20" onClick={() => setText('d20')}>d20</KeyBtn>
        </>
      )}
      <KeyBtn label={more ? 'Fewer keys' : 'More keys'} onClick={() => setMore((m) => !m)}>{more ? '‹' : '⋯'}</KeyBtn>
    </Stack>
  );
  const showKeys = look ? focused && COARSE : focused || COARSE;

  const canonical = it.k !== 'empty' && !issues.length ? (md ? renderMd(it, curs) : renderIntent(it, curs)) : '';
  const norm = (s: string) => s.replace(MINUS, '-').replace(/\s+/g, ' ').trim();
  // longText: "will be written as" only for the part before the comment, and only when that part changes
  const memo = long && it.k === 'pick' ? it.memo : '';
  const typedHead = memo ? norm(text).slice(0, Math.max(0, norm(text).length - norm(memo).length)).trim() : norm(text);
  const canonHead = memo && it.k === 'pick' ? renderIntent({ ...it, memo: '' }, curs) : canonical;
  const showCanon = !!canonical && !(md && it.k === 'note') && (long
    ? norm(canonHead) !== typedHead && !(look && norm(canonHead) === `${typedHead} free`)
    : norm(canonical) !== norm(text) && !(look && norm(canonical) === `${norm(text)} free`));
  // a long free pick: say how to make the tail a comment instead of a name
  const longName = !md && long && it.k === 'pick' && !it.costs.length && !issues.length && it.label.length >= 40 && !/(^|\s)(free|0)(\s|$)/i.test(text);
  const tallRef = useRef(false);
  useLayoutEffect(() => {
    const t = !!text && (input.current?.scrollHeight ?? 0) > 34;
    if (t !== tallRef.current) { tallRef.current = t; onTall?.(t); }
  }, [text, onTall]);
  const oneLine = long ? { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as const : {};
  const keyDown = (e: RKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.key === 'Escape') { setText(''); if (editing) onDoneEdit(); }
    if (e.key === 'Tab' && text.trim() && it.k === 'pick' && !it.costs.length && !/\bfree\b/i.test(text)) { e.preventDefault(); insert('free', 'word'); }
    if (e.key === 'Tab' && suggs.length && !(it.k === 'pick' && it.costs.length)) { e.preventDefault(); takeSugg(suggs[0]); }
  };
  const placeholder = md ? 'A note, or [Card] 20p' : curs.length ? `Telepathy 20${curs[0].short[0] ?? ''}` : 'Telepathy 20p';
  // noteMulti: on a phone Enter in a note is a new line (Add saves it); on a PC Shift+Enter is
  const newline = () => COARSE && !!md && !isCardLine(text) && !text.trimStart().startsWith('#');
  const onFocus = () => { setFocused(true); onFocusChange?.(true); };
  const onBlur = () => setTimeout(() => { setFocused(false); onFocusChange?.(false); }, 150);

  const field = area || look ? (
    <Field area={area || multi} grow={area || multi} multi={multi} newline={newline} maxLines={multi ? 6 : long ? lines ?? 3 : undefined} value={text} onChange={setText} onEnter={apply} onKeyDown={keyDown} inputRef={(el) => { input.current = el; }}
      onFocus={onFocus} onBlur={onBlur} placeholder={placeholder} label="Notebook line" autoCapitalize="sentences" autoFocus={autoFocus} />
  ) : (
    <InputBase
      inputRef={input} value={text} onChange={(e) => setText(e.target.value)} onFocus={onFocus} onBlur={onBlur} autoFocus={autoFocus}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } else keyDown(e); }}
      placeholder={placeholder}
      inputProps={{ 'aria-label': 'Notebook line', autoCapitalize: 'sentences', autoCorrect: 'off', spellCheck: false, enterKeyHint: 'enter' }}
      sx={{ flex: 1, px: 1.25, py: 0.5, borderRadius: 2, bgcolor: 'action.hover', fontSize: 16, border: 1, borderColor: issues.length ? ORANGE : 'transparent' }}
    />
  );

  return (
    <Box data-nb-line sx={{ borderTop: look ? `1px solid ${PANEL_BD}` : 1, borderColor: look ? undefined : 'divider', flexShrink: 0, bgcolor: look ? 'transparent' : 'background.paper' }}>
      {suggs.length > 0 && (row ? (
        <Stack data-lab="suggRow" data-wheel-x direction="row" spacing={0.75} sx={{ px: 1, pt: 0.5, overflowX: 'auto', scrollbarWidth: 'none', flexShrink: 0 }} onMouseDown={pd}>
          {suggs.map((s, i) => (
            <ButtonBase key={`${s.from}:${s.label}:${s.card?.key ?? ''}`} onClick={() => takeSugg(s)} sx={{ flexShrink: 0, height: 28, px: 1.1, gap: 0.6, borderRadius: 99, border: `1px solid ${BTN_BD}`, bgcolor: BTN_BG }}>
              {tabHint && pcKeys && i === 0 && <TabKey />}
              <Typography sx={{ fontSize: 13.5 }}>{s.label}</Typography>
              <Typography component="span" sx={{ fontSize: 12.5, fontWeight: 700 }}><SuggCost s={s} curs={curs} /></Typography>
              <Typography sx={{ fontSize: 11, opacity: 0.5 }}>{s.from === 'ocr' ? `p.${(s.card?.page ?? 0) + 1}` : 'yours'}</Typography>
            </ButtonBase>
          ))}
        </Stack>
      ) : (
        <Box sx={{ maxHeight: 180, overflowY: 'auto', borderBottom: 1, borderColor: 'divider' }} onMouseDown={pd}>
          {suggs.map((s, i) => (
            <ButtonBase key={`${s.from}:${s.label}:${s.card?.key ?? ''}`} onClick={() => takeSugg(s)} sx={{ display: 'flex', width: '100%', justifyContent: 'flex-start', px: 1.25, py: 0.75, gap: 1 }}>
              {tabHint && pcKeys && i === 0 && <TabKey />}
              <Typography sx={{ fontSize: 14.5 }}>{s.label}</Typography>
              <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}><SuggCost s={s} curs={curs} /></Typography>
              <Typography sx={{ fontSize: 11.5, opacity: 0.45, ml: 'auto' }}>{s.from === 'ocr' ? `p.${(s.card?.page ?? 0) + 1}` : 'yours'}</Typography>
            </ButtonBase>
          ))}
        </Box>
      ))}

      {/* live preview: understood / not sure (orange, with answers) / just text */}
      {text.trim() && (
        <Box key={shake} sx={{ px: 1.25, pt: 0.75, fontSize: 13, animation: shake ? 'nbShake .3s' : undefined, '@keyframes nbShake': { '25%': { transform: 'translateX(-6px)' }, '75%': { transform: 'translateX(6px)' } } }}>
          {issues.length ? issues.map((iss, i) => <IssueRow key={i} iss={iss} curs={curs} onAnswer={answer} onCreate={createCur} onText={(u) => setNotUnit((s) => new Set([...s, u.toLowerCase()]))} />)
            : <Preview it={it} st={st} sec={sec} card={!!card} editing={!!editing} was={editing?.costs} long={long} notes={notes} md={md} />}
          {longName && (
            <Typography data-lab="longText" sx={{ fontSize: 12, color: 'text.secondary', ...oneLine }}>
              Long name? Put <b>free</b> after it – the rest becomes a comment
            </Typography>
          )}
          {showCanon && (
            // (inputLook: "free choice: X" above already says what "X free" would)
            <Typography sx={{ fontSize: 12, opacity: 0.55, fontFamily: 'ui-monospace, monospace', ...oneLine }}>
              will be written as: {long ? canonHead : canonical}{memo ? ' + comment' : ''}
            </Typography>
          )}
        </Box>
      )}

      {editing && (
        <Stack direction="row" alignItems="center" sx={{ px: 1.25, pt: 0.5 }}>
          <Typography sx={{ fontSize: 12, color: 'primary.main' }}>{editing.unnamed ? 'Name this entry' : editing.note ? 'Editing the note' : 'Editing'} – {newline() ? 'Save keeps it' : 'Enter saves'}</Typography>
          <Button size="small" onClick={() => { onDoneEdit(); setText(''); }} sx={{ ml: 'auto', minWidth: 0, fontSize: 12 }}>cancel</Button>
        </Stack>
      )}

      <Stack direction="row" alignItems="center" spacing={look ? 0.75 : 0.5} sx={{ px: 1, py: look ? 0.5 : 0.75 }}>
        {(st?.secs.length ?? 0) > 0 && !editing && (
          <>
            <Button size="small" onClick={(e) => setSecMenu(e.currentTarget)} onMouseDown={pd} sx={{ textTransform: 'none', minWidth: 0, px: 0.75, flexShrink: 0, maxWidth: 110 }}>
              <Typography noWrap sx={{ fontSize: 12 }}>→ {sec ?? 'no section'}</Typography>
            </Button>
            <Menu anchorEl={secMenu} open={!!secMenu} onClose={() => setSecMenu(null)}>
              {st!.secs.map((s) => <MenuItem key={s.id} selected={s.name === sec} onClick={() => { setSec(s.name); setSecMenu(null); }}>{s.name}</MenuItem>)}
              <MenuItem selected={!sec} onClick={() => { setSec(null); setSecMenu(null); }}>no section</MenuItem>
            </Menu>
          </>
        )}
        {look ? (
          <Box data-lab="inputLook noAutofill" sx={{
            flex: 1, minWidth: 0, bgcolor: FIELD_BG, border: '1px solid', borderColor: issues.length ? ORANGE : 'rgba(255,255,255,.22)', borderRadius: '10px',
            px: 1.25, py: '8px', '&:focus-within': { borderColor: issues.length ? ORANGE : 'rgba(255,255,255,.6)' }, ...oneLineHint,
          }}>{field}</Box>
        ) : area ? (
          <Box data-lab="noAutofill" sx={{ flex: 1, minWidth: 0, px: 1.25, py: '6px', borderRadius: 2, bgcolor: 'action.hover', border: 1, borderColor: issues.length ? ORANGE : 'transparent', ...oneLineHint }}>{field}</Box>
        ) : field}
        {look ? (
          <Button data-lab="inputLook" variant="contained" disableElevation onClick={apply} onMouseDown={pd} disabled={blank} sx={{
            height: 40, minWidth: 0, px: 2, borderRadius: '10px', fontWeight: 800, textTransform: 'none', fontSize: 15, flexShrink: 0,
            ...(issues.length ? { bgcolor: ORANGE, color: '#111', '&:hover': { bgcolor: ORANGE } } : {}),
          }}>{editing ? 'Save' : 'Add'}</Button>
        ) : (
          <Button variant="contained" onClick={apply} onMouseDown={pd} disabled={blank} sx={{ minWidth: 0, px: 1.5, bgcolor: issues.length ? ORANGE : undefined }}>↵</Button>
        )}
      </Stack>
      {showKeys && (lean ? leanKeys : oldKeys)}
    </Box>
  );
}

// a narrow field: the hint stays on one line and ends in "…" instead of wrapping under itself
const oneLineHint = { '& textarea::placeholder': { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } } as const;

// buildNotes: off = the lab switch is off (notes only in the journal); shown / hidden = the Notes button over the build
type NotesMode = 'off' | 'shown' | 'hidden';

function unitFor(unit: string, curs: Cur[]): string {
  const ids = resolveUnit(curs, unit);
  if (ids.length === 1) return curs.find((c) => c.id === ids[0])?.short[0] ?? unit;
  return /^(points?|pts?)$/i.test(unit) && curs.length === 1 ? curs[0].short[0] ?? 'p' : unit.replace(/\s+/g, '');
}

// put a currency's letters on the price at token `tok` (normalised spacing, same as the parser)
function putUnit(t: string, tok: number, short: string): string {
  const toks = t.replace(MINUS, '-').replace(/\s+/g, ' ').trim().split(' ');
  const s = toks[tok] ?? '';
  const m = /^([+\-=]?\d+(?:[.,]\d+)?)([A-Za-z$€£¥][\w$']*)?$/.exec(s);
  if (!m) return t;
  if (m[2]) toks[tok] = m[1] + short;
  else if (toks[tok + 1] && /^[A-Za-z$][\w$']*$/.test(toks[tok + 1]) && !/^(free|x\d+)$/i.test(toks[tok + 1])) { toks[tok] = m[1] + short; toks.splice(tok + 1, 1); }
  else toks[tok] = m[1] + short;
  return toks.join(' ');
}

function IssueRow({ iss, curs, onAnswer, onCreate, onText }: {
  iss: Issue; curs: Cur[]; onAnswer: (iss: Issue, cur: string) => void; onCreate: (iss: Extract<Issue, { k: 'unknown' }>) => void; onText: (unit: string) => void;
}) {
  if (iss.k === 'ambiguous') {
    return (
      <Stack direction="row" alignItems="center" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap', color: ORANGE }}>
        <Typography sx={{ fontSize: 13, color: ORANGE, fontWeight: 700 }}>{iss.unit ? `“${iss.unit}” – which one?` : 'Which points?'}</Typography>
        {iss.choices.map((id) => { const c = curs.find((x) => x.id === id)!; return <Button key={id} size="small" variant="outlined" onMouseDown={pd} onClick={() => onAnswer(iss, id)} sx={{ color: c.color, borderColor: c.color, textTransform: 'none', py: 0, minWidth: 0 }}>{c.name}</Button>; })}
      </Stack>
    );
  }
  if (iss.unit === '=') return <Typography sx={{ fontSize: 13, color: ORANGE, fontWeight: 700 }}>“=” sets the balance – write it alone: =12p</Typography>;
  const name = nameForUnit(iss.unit);
  return (
    <Stack direction="row" alignItems="center" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
      <Typography sx={{ fontSize: 13, color: ORANGE, fontWeight: 700 }}>{curs.length ? `I don't know “${iss.unit}”` : 'No points yet'}</Typography>
      <Button size="small" variant="outlined" onMouseDown={pd} onClick={() => onCreate(iss)} sx={{ color: ORANGE, borderColor: ORANGE, textTransform: 'none', py: 0 }}>Create “{name}”</Button>
      {iss.unit !== 'points' && <Button size="small" onMouseDown={pd} onClick={() => onText(iss.unit)} sx={{ textTransform: 'none', py: 0, color: 'text.secondary' }}>it's just a word</Button>}
    </Stack>
  );
}

function Preview({ it, st, sec, card, editing, was, long, notes = 'off', md }: {
  it: Intent; st: State | null; sec: string | null; card: boolean; editing: boolean; was?: Cost[]; long?: boolean; notes?: NotesMode; md?: boolean;
}) {
  const mark = useNbLab()('negMark');
  const postN = useNbLab()('postNotes');
  // longText: one line; a long name is cut so the prices after it stay in sight; the comment is only marked
  const one = long ? { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as const : {};
  const cut = (s: string) => (long && s.length > 36 ? `${s.slice(0, 34).trimEnd()}…` : s);
  const said = (memo: string, dim?: boolean) => (!memo ? null : long ? (
    <span data-lab="longText" style={{ opacity: dim ? 0.75 : 0.85 }}> · <ChatBubbleOutline sx={{ fontSize: 13, verticalAlign: '-2px', mr: '2px' }} />comment</span>
  ) : dim ? <span style={{ opacity: 0.7 }}> · comment: {memo}</span> : <> · comment: {memo}</>);
  const curs = st?.curs ?? [];
  const after = (costs: Cost[]) => costs.map((c, i) => {
    const cur = curs.find((x) => x.id === c.cur);
    if (!cur) return null;
    // editing a line: its old price is already in the balance – take it back out first
    const base = round2(cur.value - (was ?? []).filter((w) => w.cur === c.cur).reduce((t, w) => t + w.delta, 0));
    const v = round2(base + c.delta);
    return (
      <span key={i} style={{ color: cur.color }}>{i ? ' · ' : ''}{cur.name} {fmt(base)} → {mark && v < 0
        ? <b style={negText}><span style={{ color: RED }}>−</span>{fmt(-v)}</b>
        : <b style={{ color: v < 0 ? RED : undefined }}>{fmt(v)}</b>}</span>
    );
  });
  const ok = (s: ReactNode) => <Typography component="div" sx={{ fontSize: 13, color: '#9ccc65', ...one }}>✓ {s}</Typography>;
  const plain = (s: ReactNode) => <Typography component="div" sx={{ fontSize: 13, color: 'text.secondary', ...one }}>{s}</Typography>;
  switch (it.k) {
    case 'pick':
      if (!it.costs.length) return plain(<>free choice: <b>{cut(it.label)}</b>{it.times > 1 ? ` ×${it.times}` : ''}{said(it.memo)}{!editing && sec && <> · in {sec}</>}</>);
      return ok(<><b>{cut(it.label) || 'entry'}</b>{it.times > 1 ? ` ×${it.times}` : ''} · {after(it.costs)}{said(it.memo, true)}{!editing && sec && <span style={{ opacity: 0.6 }}> · in {sec}</span>}{card && <span style={{ opacity: 0.6 }}> · linked to the card</span>}</>);
    case 'adj': {
      const cur = curs.find((c) => c.id === it.cur);
      const delta = it.set != null && cur ? round2(it.set - cur.value) : it.delta;
      return ok(<>correction · {after([{ cur: it.cur, delta }])}</>);
    }
    case 'roll': return ok(<>roll {it.f}{it.total != null ? ` = ${it.total}` : ''}</>);
    // buildNotes: the note is a row of the build now – say only that the copied text won't have it, or that it is hidden
    // mdLine: one plain line – what it is and where it goes; a card needs the mark
    case 'note': if (md) return plain(<>note{editing ? '' : ' · pinned here on the page'} · <span style={{ opacity: 0.7 }}>a card? put its name in <b>[ ]</b></span></>);
      return notes === 'off'
      ? plain(<>note (not in the build){long && it.text.length > 60 ? ` · ${it.text.length} characters` : ''}</>)
      : plain(<>note · {notes === 'shown' ? (postN ? 'goes with the build' : 'not in the copied text') : 'hidden – turn Notes on above'}{!editing && sec && <> · in {sec}</>}</>);
    case 'sec': return ok(<>section <b>{it.name}</b>{it.min != null && it.max != null ? (it.min === it.max ? ` · pick ${it.min}` : ` · pick ${it.min}–${it.max}`) : it.min != null ? ` · pick at least ${it.min}` : it.max != null ? ` · pick at most ${it.max}` : ''}</>);
    default: return null;
  }
}

// ---------------------------------------------------------------- currency editor (the first prototype's dialog)

function CurrencyDialog({ st, run, cur, focusStart, onClose }: { st: State | null; run: () => string; cur: CurState | null; focusStart: boolean; onClose: () => void }) {
  const curs = st?.curs ?? [];
  const [name, setName] = useState(cur?.name ?? (curs.length ? '' : 'Points'));
  const [letters, setLetters] = useState(cur ? cur.short.join(', ') : '');
  const [start, setStart] = useState(cur && !(focusStart && !cur.start) ? fmt(cur.start) : '');
  const auto = autoShort(name || 'Points', curs.filter((c) => c.id !== cur?.id));
  const save = () => {
    const short = (letters.trim() ? letters.split(/[,\s]+/) : [auto]).map((s) => s.trim().toLowerCase()).filter(Boolean);
    const s = Number(start.replace(',', '.')) || 0;
    if (cur) patchCurrency(st!.run.id, cur, { name: name.trim() || cur.name, short, start: s });
    else addCurrency(run(), st, name.trim() || 'Points', short[0], s);
    onClose();
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle sx={{ pb: 1 }}>{cur ? 'Currency' : 'New currency'}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5} sx={{ pt: 1 }}>
          <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} size="small" autoFocus={!focusStart} />
          <TextField label="Starting amount" value={start} onChange={(e) => setStart(e.target.value)} size="small" autoFocus={focusStart} inputProps={{ inputMode: 'decimal' }}
            onKeyDown={(e) => { if (e.key === 'Enter') save(); }} helperText="What the game gives you at the start" />
          <TextField label="Letters" value={letters} onChange={(e) => setLetters(e.target.value)} size="small" placeholder={auto}
            helperText={`What you type after a number: 20${(letters.split(/[,\s]+/)[0] || auto)}. Several – with commas.`} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}
