// Translation desk for one game (/translate/<key>): the game on the left (ICC in an iframe with the
// translation shim, static in the static viewer), lines / wall / glossary / progress on the right.
// Texts: source + base files (immutable, cached) + overrides (accepted edits) polled from the feed.
// On a phone the desk is one screen: a slim top bar with a ⋯ menu, the game edge to edge with the
// picker as a square button level with the cheat companion's dice and a full-screen button, the tabs
// as a bottom bar; a picked line opens as a two-step sheet (text → why); the rules full screen.
// lab('…') picks a variant still tried in the UI lab (/translate-lab); outside the lab it is off.

import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import {
  Alert, Badge, BottomNavigation, BottomNavigationAction, Box, Button, ButtonBase, Chip, CircularProgress, Dialog, DialogContent, Drawer, Fab, IconButton, LinearProgress, MenuItem, Select, Snackbar, Stack, Tab,
  Tabs, TextField, Theme, ThemeProvider, ToggleButton, ToggleButtonGroup, Tooltip, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import RefreshIcon from '@mui/icons-material/Refresh';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import ForumOutlinedIcon from '@mui/icons-material/ForumOutlined';
import PublishIcon from '@mui/icons-material/Publish';
import ImageNotReadyIcon from '@mui/icons-material/HideImageOutlined';
import UnfoldMoreIcon from '@mui/icons-material/UnfoldMore';
import MoveDownIcon from '@mui/icons-material/MoveDown';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import CloseIcon from '@mui/icons-material/Close';
import SportsEsportsOutlinedIcon from '@mui/icons-material/SportsEsportsOutlined';
import FormatListBulletedIcon from '@mui/icons-material/FormatListBulleted';
import MenuBookOutlinedIcon from '@mui/icons-material/MenuBookOutlined';
import FullscreenIcon from '@mui/icons-material/Fullscreen';
import FullscreenExitIcon from '@mui/icons-material/FullscreenExit';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import ReplayIcon from '@mui/icons-material/Replay';
import type { SvgIconComponent } from '@mui/icons-material';
import { createTheme } from '@mui/material/styles';
import { AuthContext } from '../../pocketbase/pocketbase';
import StaticViewer from '../StaticViewer/StaticViewer';
import { STATIC_JUMP_EVENT } from '../StaticViewer/bundle';
import { ApiError, ImportJob, ProjectState, SourceFile, Unit, cachedFile, trApi } from './api';
import { Desk, DeskContext, useDesk } from './deskContext';
import DeskTour, { tourSignal } from './DeskTour';
import GameFrame, { CreditsResult, CreditsShow, GameFrameHandle, ViewMode } from './GameFrame';
import GlossaryPanel from './GlossaryPanel';
import HowItWorks from './HowItWorks';
import LinesPanel from './LinesPanel';
import ProgressPanel from './ProgressPanel';
import UnitPanel from './UnitPanel';
import WallPanel from './WallPanel';
import { LANG_LABEL, UiLang, UiLangContext, initialUiLang, storeUiLang, useT } from './i18n';
import { UiToggle } from './TranslateHub';
import { RatingProps, ratingFits } from './rating';
import { deadlineLeft } from './progress';
import { inGameOrder, keyToUnit } from './text';
import { DeadlineIcon, PickIcon, ReadIcon, SignoffIcon } from './icons';
import { safeAreaBottom, useVisibleArea } from './viewport';
import { DeskPathContext, DeskSignInContext, useLab } from './lab/flags';
import { FromGameWelcome, ReleaseBanner } from './release';
import CreditsBox, { CreditsDialog } from './CreditsBox';

type TabId = 'game' | 'lines' | 'wall' | 'glossary' | 'progress';

const FEED_MS = 8000;
const SEEN_FLUSH_MS = 10000;
const LS_PANEL_W = 'tr.panelW';

// Reading sizes in the side panel one step up (module-level: a stable nested theme).
const bigTypo = (o: Theme): Theme => ({
  ...o,
  typography: {
    ...o.typography,
    body2: { ...o.typography.body2, fontSize: '0.95rem' },
    caption: { ...o.typography.caption, fontSize: '0.8125rem' },
    subtitle2: { ...o.typography.subtitle2, fontSize: '0.95rem' },
  },
});

// Day mode: the whole desk in a light theme (the site header above stays dark). Built fresh from
// the light defaults: the site's own overrides are tuned for its dark look.
const dayTheme = (o: Theme): Theme => createTheme({
  palette: {
    mode: 'light',
    primary: { main: o.palette.primary.main },
    secondary: { main: o.palette.secondary.main },
    background: { default: '#f4f2ed', paper: '#ffffff' },
  },
  typography: { fontFamily: o.typography.fontFamily },
  shape: o.shape,
  breakpoints: { values: o.breakpoints.values },
});

const sameTheme = (o: Theme): Theme => o;
// The cheat companion's dice colour (cheat_shim.js FAB_BG), so the two buttons read as one set
const PICK_BG = '#7c1d2b';

// Lab mKbDebug: the numbers behind the sheet's place over the keyboard, for a screenshot from a phone.
function KbReadout({ area }: { area: { h: number; bottom: number; kb: boolean } }) {
  const vv = window.visualViewport;
  return (
    <Typography variant="caption" data-lab="mKbDebug" sx={{ display: 'block', px: 1.5, color: 'warning.light', fontFamily: 'monospace', fontSize: 11 }}>
      {`vv ${Math.round(vv?.height ?? 0)}@${Math.round(vv?.offsetTop ?? 0)} x${(vv?.scale ?? 1).toFixed(2)} · win ${window.innerHeight} · scr ${window.screen.height}`}
      {` · safe ${safeAreaBottom()} · up ${area.bottom} · ${area.kb ? 'KB' : 'no kb'}${document.fullscreenElement ? ' · FS' : ''} · y ${Math.round(window.scrollY)}`}
    </Typography>
  );
}

function headerBottom(): number {
  const el = document.querySelector('header.MuiAppBar-root') as HTMLElement | null;
  return el ? Math.max(0, Math.round(el.getBoundingClientRect().bottom)) : 56;
}

export default function TranslateDesk(rating: RatingProps) {
  const { key = '' } = useParams();
  const [ui, setUi] = useState<UiLang>(initialUiLang);
  return (
    <UiLangContext.Provider value={ui}>
      <DeskBody key={key} projectKey={key} ui={ui} setUi={(l) => { setUi(l); storeUiLang(l); }} {...rating} />
    </UiLangContext.Provider>
  );
}

function DeskBody({ projectKey, ui, setUi, filterMode, onFilterModeChange }: { projectKey: string; ui: UiLang; setUi: (l: UiLang) => void } & RatingProps) {
  const t = useT();
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up('md'));
  const { signedIn } = useContext(AuthContext);
  const lab = useLab();
  const deskPath = useContext(DeskPathContext);
  const labSignIn = useContext(DeskSignInContext);

  const [st, setSt] = useState<ProjectState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [source, setSource] = useState<SourceFile | null>(null);
  const [base, setBase] = useState<Record<string, string>>({});
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [version, setVersion] = useState(0);
  const [feedTick, setFeedTick] = useState(0);
  const [unit, setUnit] = useState<string | null>(null);
  // Phones open on the game: a proofreader reads, taps a line with the picker and fixes it in a sheet.
  const [tab, setTab] = useState<TabId>(() => (window.matchMedia(theme.breakpoints.up('md').replace(/^@media\s*/, '')).matches ? 'lines' : 'game'));
  const [lastPick, setLastPick] = useState<{ u: string; img: string } | null>(null);
  const [frameImages, setFrameImages] = useState<Record<string, string>>({});
  const imageData = useRef(new Map<string, string>()); // tr-img name → data URL (the game frame is another origin)
  const [sheet, setSheet] = useState<string | null>(null); // phone: line open in the bottom sheet over the game
  const [mode, setMode] = useState<ViewMode>('dst');
  const [picking, setPicking] = useState(false);
  const [help, setHelp] = useState(false);
  const [tourRun, setTourRun] = useState(0); // Help → Show the tour again
  const [menu, setMenu] = useState(false); // phone: the ⋯ sheet with what the phone header can't hold
  const [immersive, setImmersive] = useState(false); // phone: the game alone on the screen
  const [toastMsg, setToastMsg] = useState<{ msg: string; sev: 'success' | 'error' | 'info' } | null>(null);
  const [seenVersion, setSeenVersion] = useState(0);
  const [top, setTop] = useState(56);
  const [vw, setVw] = useState(() => window.innerWidth);
  const [panelW, setPanelW] = useState<number>(() => { try { return Number(localStorage.getItem(LS_PANEL_W)) || 0; } catch { return 0; } });
  const [dragging, setDragging] = useState(false);
  const listOrder = useRef<string[]>([]);
  const [present, setPresent] = useState<Set<string> | null>(null);
  const [view, setView] = useState<string[]>([]);
  const [expand, setExpand] = useState(false);
  // the release's credits row shown in the desk's game (CreditsBox on Progress)
  const [creditsShown, setCreditsShown] = useState<CreditsShow | null>(null);
  const [creditsResult, setCreditsResult] = useState<CreditsResult | null>(null);
  const [creditsDialog, setCreditsDialog] = useState(false);
  // the credits are always in the desk's game (ICC), where the release will have them
  const creditsKey = st?.project.kind === 'icc' ? st.project.key : '';
  useEffect(() => {
    if (!creditsKey) return;
    let live = true;
    trApi.credits(creditsKey).then((r) => { if (live) setCreditsShown({ title: r.title, html: r.html, after: r.after, n: Date.now() }); }).catch(() => {});
    return () => { live = false; };
  }, [creditsKey]);
  const [engine, setEngine] = useState('');
  // Follow: the toggle lives in the header; positions go straight to the list (no state per frame)
  const [follow, setFollow] = useState(() => { try { return localStorage.getItem('tr.follow') === '1'; } catch { return false; } });
  const gameTargets = useRef<Record<string, string[]>>({});
  const [targetsVer, setTargetsVer] = useState(0);
  const posSubs = useRef(new Set<(h: number, t: (string | number)[]) => void>());
  const [found, setFound] = useState<{ u?: string; card: string[]; n: number } | null>(null);
  const [dayOn, setDayOn] = useState(() => { try { return localStorage.getItem('tr.day') === '1'; } catch { return false; } });
  const [inlineReq, setInlineReq] = useState<{ u: string; n: number } | null>(null);

  // Rotating a tablet across the breakpoint: wide has no Game tab, phones have no side panel.
  useEffect(() => {
    if (wide) { setTab((v) => (v === 'game' ? 'lines' : v)); setSheet((s) => { if (s) setUnit(s); return null; }); }
  }, [wide]);

  const seen = useRef<Set<string>>(new Set());
  const pendingSeen = useRef<Set<string>>(new Set());
  const since = useRef<string>('');
  const frame = useRef<GameFrameHandle>(null);
  const refreshTimer = useRef<number | undefined>(undefined);

  useLayoutEffect(() => {
    const upd = () => { setTop(headerBottom()); setVw(window.innerWidth); };
    upd();
    window.addEventListener('resize', upd);
    return () => window.removeEventListener('resize', upd);
  }, []);

  // ---- load ----
  const applyState = useCallback((s: ProjectState) => {
    setSt(s);
    setOverrides(s.overrides);
    setVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    let off = false;
    (async () => {
      try {
        const s = await trApi.project(projectKey);
        if (off) return;
        since.current = s.now;
        seen.current = new Set(s.my_seen);
        applyState(s);
        const [src, b] = await Promise.all([
          cachedFile<SourceFile>(projectKey, s.project.source_file),
          s.project.base_file ? cachedFile<Record<string, string>>(projectKey, s.project.base_file) : Promise.resolve({}),
        ]);
        if (off) return;
        setSource(src);
        setBase(b as Record<string, string>);
        setVersion((v) => v + 1);
      } catch (e) {
        if (!off) setErr(e instanceof ApiError ? e.message : String(e));
      }
    })();
    return () => { off = true; };
  }, [projectKey, signedIn, applyState]);

  const imageFixes = useMemo(() => st?.image_fixes ?? {}, [st]);
  useEffect(() => {
    let off = false;
    (async () => {
      const out: Record<string, string> = {};
      for (const [target, f] of Object.entries(imageFixes)) {
        if (f.cut || f.remove || !f.img) { out[target] = ''; continue; }
        const name = f.img.replace(/^tr-img:/, '');
        let url = imageData.current.get(name);
        if (!url) {
          try {
            const b = await trApi.imageBlob(projectKey, name);
            url = await new Promise<string>((ok, bad) => {
              const r = new FileReader();
              r.onload = () => ok(String(r.result));
              r.onerror = () => bad(r.error);
              r.readAsDataURL(b);
            });
            imageData.current.set(name, url);
          } catch { continue; }
        }
        out[target] = url;
      }
      if (!off) setFrameImages(out);
    })();
    return () => { off = true; };
  }, [imageFixes, projectKey]);

  const refresh = useCallback(() => {
    window.clearTimeout(refreshTimer.current);
    refreshTimer.current = window.setTimeout(() => {
      trApi.project(projectKey).then((s) => {
        applyState(s);
        setFeedTick((n) => n + 1);
      }).catch(() => {});
    }, 250);
  }, [projectKey, applyState]);

  // ---- feed polling: other people's edits show up in the game without a reload ----
  const lastSigned = useRef(-1); // sign-offs are not in the feed's rows: a changed count reloads the state
  useEffect(() => {
    if (!st) return;
    const iv = window.setInterval(async () => {
      if (document.hidden || !since.current) return;
      try {
        const f = await trApi.feed(projectKey, since.current);
        since.current = f.now;
        const signedChanged = f.signed !== undefined && lastSigned.current !== -1 && f.signed !== lastSigned.current;
        if (f.signed !== undefined) lastSigned.current = f.signed;
        if (signedChanged) refresh();
        if (!f.edits.length && !f.comments.length) return;
        const ov = f.overrides;
        if (Object.keys(ov).length) {
          setOverrides((prev) => {
            const next = { ...prev };
            for (const [u, v] of Object.entries(ov)) { if (v == null) delete next[u]; else next[u] = v; }
            return next;
          });
          setVersion((v) => v + 1);
        }
        refresh();
      } catch { /* offline: next tick */ }
    }, FEED_MS);
    return () => window.clearInterval(iv);
  }, [st !== null, projectKey, refresh]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- seen ----
  const flushSeen = useCallback(async () => {
    if (!pendingSeen.current.size) return;
    const list = [...pendingSeen.current];
    pendingSeen.current = new Set();
    if (!signedIn) return; // guests read only
    try {
      await trApi.seen(projectKey, list);
    } catch {
      list.forEach((u) => pendingSeen.current.add(u));
    }
  }, [projectKey, signedIn]);
  useEffect(() => {
    const iv = window.setInterval(() => void flushSeen(), SEEN_FLUSH_MS);
    const onHide = () => { if (document.visibilityState === 'hidden') void flushSeen(); };
    document.addEventListener('visibilitychange', onHide);
    return () => { window.clearInterval(iv); document.removeEventListener('visibilitychange', onHide); void flushSeen(); };
  }, [flushSeen]);

  // P toggles picking, Esc leaves it (only while the focus is in the desk, not the game).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('input,textarea,select,[contenteditable="true"],[role="textbox"]')) return;
      if (e.key === 'Escape') setPicking(false);
      else if ((e.key === 'p' || e.key === 'P') && !e.ctrlKey && !e.metaKey && !e.altKey) setPicking((v) => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Drag the divider; the width is remembered, double click returns to auto.
  useEffect(() => {
    if (!dragging) return undefined;
    const move = (e: MouseEvent) => setPanelW(Math.round(Math.min(window.innerWidth * 0.7, Math.max(360, window.innerWidth - e.clientX))));
    const up = () => setDragging(false);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
  }, [dragging]);
  useEffect(() => {
    if (dragging) return;
    try { if (panelW) localStorage.setItem(LS_PANEL_W, String(panelW)); else localStorage.removeItem(LS_PANEL_W); } catch { /* storage off */ }
  }, [dragging, panelW]);

  // The phone layout (static keeps scrolling its pages).
  const mShell = !wide && !!st && st.project.kind !== 'static';
  // Full screen on a phone: the game alone on the whole screen – the Fullscreen API where there is one
  // (not on an iPhone), the site and desk chrome hidden either way. The picker and the line sheet stay.
  const immersed = mShell && immersive;
  // Chrome on Android shrinks a fullscreen page by more than the keyboard: a black strip under the
  // sheet, outside the page, where nothing can be drawn. So fullscreen is left while a line is open and
  // taken back when the sheet closes; the immersive layout stays all along.
  const paused = useRef(false);
  useEffect(() => {
    if (!immersed) return;
    if (sheet && document.fullscreenElement) { paused.current = true; document.exitFullscreen().catch(() => {}); }
    else if (!sheet && paused.current) {
      paused.current = false;
      // the closing tap still counts; the back gesture is no tap: refused – the immersive layout goes too,
      // so the corner button reads "enter" again and one tap brings fullscreen back
      document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => setImmersive(false));
    }
  }, [sheet, immersed]);
  useEffect(() => {
    if (!immersed) return undefined;
    // the system back gesture / Esc leaves fullscreen: leave the immersive layout with it
    const onChange = () => { if (!document.fullscreenElement && !paused.current) setImmersive(false); };
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }, [immersed]);
  const enterFull = () => {
    setImmersive(true);
    document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
  };
  const exitFull = () => {
    setImmersive(false);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  };
  // Phones: lines open in the sheet from the list too; the sheet keeps to the part of the screen the
  // keyboard leaves (viewport.ts)
  const phoneSheet = !wide;
  const area = useVisibleArea(phoneSheet && !!sheet);
  // iPhone pans the page up for the keyboard even with scrolling off, and may leave it there
  useEffect(() => { if (!area.kb && bleed && window.scrollY) window.scrollTo(0, 0); }, [area.kb]); // eslint-disable-line react-hooks/exhaustive-deps
  // System Back closes the sheet / the ⋯ menu / the rules instead of leaving the desk with the typed
  // edit (the chat drawer's ladder: a manual close leaves its history entry, the next layer reuses it)
  const layer = mShell && (!!sheet || menu || help);
  useEffect(() => {
    if (!layer) return undefined;
    if (!window.history.state?.trLayer) window.history.pushState({ ...window.history.state, trLayer: true }, '');
    const onPop = () => { setSheet(null); setMenu(false); setHelp(false); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [layer]);
  // The desk is a fixed layer under the site header, the page itself never scrolls.
  const bleed = (wide || mShell) && !!st && st.project.kind !== 'static';
  useEffect(() => {
    if (!bleed) return undefined;
    const h = document.documentElement;
    const prev = h.style.overflow;
    h.style.overflow = 'hidden';
    window.scrollTo(0, 0);
    return () => { h.style.overflow = prev; };
  }, [bleed]);


  // Once the game has walked its texts, the lines follow that order
  const [walk, setWalk] = useState<Map<string, number> | null>(null);
  const onOrder = useCallback((keys: string[]) => setWalk(keys.length ? new Map(keys.map((k, i) => [k, i])) : null), []);
  const units = useMemo(() => {
    const us = source?.units ?? [];
    return walk ? inGameOrder(us, walk) : us;
  }, [source, walk]);
  const unitById = useMemo(() => new Map(units.map((u) => [u.u, u])), [units]);
  const k2u = useMemo(() => keyToUnit(units), [units]);

  // What is in the game now / on screen: shim keys → lines.
  const onPresent = useCallback((keys: string[]) => {
    const s2 = new Set<string>();
    for (const k of keys) { const u = k2u.get(k); if (u) s2.add(u); }
    setPresent(s2);
  }, [k2u]);
  // A shared text (one line for many places) sits in the list where it first occurs: only the place
  // that IS the line's own key (u = its first key) stands for it on screen.
  const onView = useCallback((keys: string[]) => {
    const out: string[] = [];
    for (const k of keys) if (k2u.get(k) === k && !out.includes(k)) out.push(k);
    setView(out);
  }, [k2u]);
  const onTargets = useCallback((m: Record<string, string[]>) => { gameTargets.current = m; setTargetsVer((v) => v + 1); }, []);
  const onPos = useCallback((h: number, tt: (string | number)[]) => { posSubs.current.forEach((fn) => fn(h, tt)); }, []);
  const onGamePos = useCallback((fn: (h: number, tt: (string | number)[]) => void) => {
    posSubs.current.add(fn);
    return () => { posSubs.current.delete(fn); };
  }, []);
  useEffect(() => { if (!follow) setView([]); }, [follow]);
  const toggleFollow = () => setFollow((v) => { try { localStorage.setItem('tr.follow', v ? '0' : '1'); } catch { /* storage off */ } return !v; });
  const onExpanded = useCallback((on: boolean, rows: number, cards: number) => {
    if (!on) return;
    const what = [
      rows ? t(rows === 1 ? '1 hidden row' : `${rows} hidden rows`, `숨은 행 ${rows}개`) : '',
      cards ? t(cards === 1 ? '1 hidden card' : `${cards} hidden cards`, `숨은 카드 ${cards}개`) : '',
    ].filter(Boolean).join(t(' and ', ', '));
    setToastMsg({ msg: what ? t(`Showing the whole game: ${what} opened.`, `게임 전체 보기: ${what}를 열었어요.`) : t('Showing the whole game.', '게임 전체 보기.'), sev: 'info' });
  }, [t]);

  const markSeen = useCallback((us: string[]) => {
    let n = 0;
    for (const u of us) if (!seen.current.has(u)) { seen.current.add(u); pendingSeen.current.add(u); n++; }
    if (n) setSeenVersion((v) => v + 1);
  }, []);
  const onSeenKeys = useCallback((keys: string[]) => {
    markSeen(keys.map((k) => k2u.get(k)).filter((u): u is string => !!u));
  }, [k2u, markSeen]);
  const onPageSeen = useCallback((page: number) => {
    markSeen(units.filter((u) => u.grp === String(page)).map((u) => u.u));
  }, [units, markSeen]);

  // ---- selection ----
  const showInGame = useCallback((u: string) => {
    const un = unitById.get(u);
    if (!un) return;
    if (!wide) setTab('game');
    if (st?.project.kind === 'static') {
      const [page] = u.split('.').map(Number);
      const b = (un as Unit & { b?: [number, number, number, number] }).b ?? [0, 0, 1, 0.05];
      window.setTimeout(() => window.dispatchEvent(new CustomEvent(STATIC_JUMP_EVENT, { detail: { page, b } })), 50);
    } else {
      window.setTimeout(() => frame.current?.highlight(un), 50);
    }
  }, [unitById, st, wide]);

  const pointAt = useCallback((u: string) => {
    if (!wide) return;
    if (present && !present.has(u)) {
      setToastMsg({ msg: t('This line is not on the game page now (hidden row or behind a choice).', '이 줄은 지금 게임 페이지에 없어요 (숨은 행이거나 선택지 뒤).'), sev: 'info' });
      tourSignal('whole');
    } else showInGame(u);
  }, [wide, showInGame, present, t]);
  // Reading towards a sign-off: the bar is the server's (most of what anyone could reach); "show
  // unread" opens Lines on the lines I have not read yet.
  const [unreadReq, setUnreadReq] = useState(0);
  const showUnread = useCallback(() => {
    setUnit(null);
    setSheet(null);
    setTab('lines');
    setUnreadReq((n) => n + 1);
  }, []);
  // seenVersion: the seen Set mutates in place
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const myRead = useMemo(() => units.filter((u) => seen.current.has(u.u)).length, [units, seenVersion, st]);
  const readNeed = st?.progress.sign_need ?? 0;
  const readLeft = Math.max(0, readNeed - myRead);
  const wantsRead = !!st?.can_write && !st.my_signed && readNeed > 0;
  // the moment the bar is reached, say so: the button turns into "Finished the game"
  const leftBefore = useRef(-1);
  useEffect(() => {
    if (!wantsRead) { leftBefore.current = -1; return; }
    if (leftBefore.current > 0 && readLeft === 0) {
      setToastMsg({ msg: t('You have read enough to sign off. When you are done, press "Finished the game".', '서명할 만큼 읽었어요. 다 끝나면 "게임을 끝냈어요"를 눌러 주세요.'), sev: 'success' });
    }
    leftBefore.current = readLeft;
  }, [wantsRead, readLeft, t]);

  const openUnit = useCallback((u: string | null, from?: 'list') => {
    if (u && phoneSheet) { setSheet(u); return; } // on a phone every line opens in the sheet
    setUnit(u);
    if (u && tab === 'game') setTab('lines');
    if (u && from === 'list') pointAt(u);
  }, [tab, pointAt, phoneSheet]);
  // ?u=<unit> (the all-suggestions page): open that line, then point at it once the game is up
  const deepUnit = useRef<{ u: string; opened: boolean } | null>((() => {
    const u = new URLSearchParams(window.location.search).get('u');
    return u ? { u, opened: false } : null;
  })());
  useEffect(() => {
    const d = deepUnit.current;
    if (!d || !st || !unitById.has(d.u)) return;
    if (!d.opened) {
      d.opened = true;
      if (wide) { setTab('lines'); setInlineReq((r) => ({ u: d.u, n: (r?.n ?? 0) + 1 })); } else setSheet(d.u);
    }
    if (wide && (present || st.project.kind === 'static')) {
      deepUnit.current = null;
      window.setTimeout(() => pointAt(d.u), 300); // static: let the pages lay out first
    } else if (!wide) deepUnit.current = null;
  }, [st, unitById, wide, present, pointAt]);
  // A pick unfolds its line right in the list (wide) or opens it in the sheet (phones).
  const onPick = useCallback((keys: string[], _text: string, img: string) => {
    const u = keys.map((k) => k2u.get(k)).find(Boolean);
    if (u) {
      setLastPick({ u, img });
      if (img) tourSignal('picture');
      if (wide) { setUnit(null); setTab('lines'); setInlineReq((r) => ({ u, n: (r?.n ?? 0) + 1 })); }
      else setSheet(u);
      setPicking(false); // picked: back to playing
    } else setToastMsg({ msg: mShell ? t('No translatable text there – tap right on the words.', '번역할 글자를 찾지 못했어요. 글자 위를 정확히 탭해 보세요.') : t('No translatable text there – try clicking right on the words.', '번역할 글자를 찾지 못했어요. 글자 위를 정확히 클릭해 보세요.'), sev: 'info' });
  }, [k2u, wide, t, mShell]);
  // A click in the game while playing marks its lines in the list (when the list is in view)
  const gameClicks = useRef(0);
  const onClicked = useCallback((keys: string[], target: string[]) => {
    if (!wide || tab !== 'lines' || unit) return;
    if (++gameClicks.current === 5 && !follow) tourSignal('follow'); // playing with the list open
    const u = keys.map((k) => k2u.get(k)).find(Boolean);
    const card = Array.from(new Set(target.map((k) => k2u.get(k)).filter((x): x is string => !!x)));
    if (u || card.length) setFound((f) => ({ u, card, n: (f?.n ?? 0) + 1 }));
  }, [wide, tab, unit, k2u, follow]);
  const onLost = useCallback(() => {
    setToastMsg({
      msg: t('This line is not on the game screen right now – it may be on another page or behind a choice.', '이 줄은 지금 게임 화면에 없어요. 다른 페이지나 선택지 뒤에 있을 수 있어요.'), sev: 'info',
    });
    tourSignal('whole');
  }, [t]);
  // open wishes are pinned on top of Discussion: their tip comes with that tab
  useEffect(() => { if (tab === 'wall') tourSignal('wishes'); else if (tab === 'glossary' || tab === 'progress') tourSignal(tab); }, [tab]);
  const pickPara = useCallback((key: string) => {
    if (unitById.has(key)) { if (wide) setUnit(key); else setSheet(key); }
  }, [unitById, wide]);

  const current = useCallback((u: string) => overrides[u] ?? base[u] ?? '', [overrides, base]);

  const desk: Desk | null = useMemo(() => {
    if (!st || !source) return null;
    return {
      key: projectKey, st, units, unitById,
      role: st.role, canWrite: st.can_write,
      canModerate: st.role === 'trusted' || st.role === 'moderator' || st.role === 'coordinator',
      srcLang: st.project.src_lang, dstLang: st.project.dst_lang,
      current, isEdited: (u) => u in overrides, stat: (u) => st.units[u] ?? {},
      seen: seen.current, glossary: st.glossary,
      myRead, readNeed, showUnread, unreadReq, flushSeen,
      wholeGame: st.project.kind !== 'static' && engine && engine !== 'dw5' ? { on: expand, toggle: () => setExpand((v) => !v) } : undefined,
      openUnit, showInGame, refresh, feedTick,
      listOrder: () => (listOrder.current.length ? listOrder.current : units.map((x) => x.u)),
      setListOrder: (us) => { listOrder.current = us; },
      present,
      view: follow ? view : [],
      follow, gameTargets: () => gameTargets.current, targetsVer, onGamePos,
      found: wide ? found : null,
      inlineReq: wide ? inlineReq : null,
      pointAt,
      pickedImage: (u) => (lastPick?.u === u ? lastPick.img : ''),
      imageFixes,
      setImageFix: async (f) => {
        const r = await trApi.imageFix(projectKey, f);
        setSt((s) => (s ? { ...s, image_fixes: r.image_fixes } : s));
        refresh();
      },
      // marked by a trusted member (old marks), or the accepted edit is the original itself (voted)
      kept: (u) => !!st.keep?.[u] || (u in overrides && overrides[u] === unitById.get(u)?.src),
      setKeep: async (u, on) => {
        const r = await trApi.keep(projectKey, u, on);
        setSt((s) => (s ? { ...s, keep: r.keep } : s));
        refresh();
      },
      toast: (msg, sev = 'info') => setToastMsg({ msg, sev }),
      openSheet: phoneSheet ? (u) => setSheet(u) : undefined,
    };
    // seenVersion: the seen Set mutates in place
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st, source, projectKey, units, unitById, current, overrides, openUnit, showInGame, refresh, feedTick, seenVersion, lastPick, imageFixes, present, view,
    follow, targetsVer, onGamePos, wide, found, inlineReq, pointAt, phoneSheet, myRead, readNeed, showUnread, unreadReq, flushSeen, engine, expand]);

  // The sheet's line panel: "back" closes the sheet, "show in game" closes it and points at the text.
  const sheetDesk: Desk | null = useMemo(() => desk && {
    ...desk,
    openUnit: (u) => setSheet(u),
    showInGame: (u) => { setSheet(null); showInGame(u); },
  }, [desk, showInGame]);

  // ---- render ----
  // Errors and the loader centred in the screen under the site header, like the catalogue's game loader
  if (err) {
    return (
      <Box sx={{ position: 'fixed', top: `${top}px`, left: 0, right: 0, bottom: 0, zIndex: 3, display: 'grid', placeItems: 'center', p: 2 }}>
        <Stack spacing={1.5} alignItems="center" sx={{ maxWidth: 420, textAlign: 'center' }}>
          <ErrorOutlineIcon color="error" sx={{ fontSize: 40 }} />
          <Typography>{err}</Typography>
          <Button variant="outlined" component={RouterLink} to={deskPath} sx={{ textTransform: 'none' }}>{t('All games', '모든 게임')}</Button>
        </Stack>
      </Box>
    );
  }
  // An adult game in SFW mode: the same gate as the catalogue – nothing of the game loads until the
  // visitor switches the filter (which asks for age once).
  if (st && !ratingFits(st.project, filterMode === 'nsfw' ? 'all' : filterMode)) {
    return (
      <Box sx={{ position: 'fixed', top: `${top}px`, left: 0, right: 0, bottom: 0, zIndex: 3, display: 'grid', placeItems: 'center', p: 2 }}>
        <Stack spacing={1.5} alignItems="center" sx={{ maxWidth: 420, textAlign: 'center' }}>
          <Typography variant="h6">{st.project.title}</Typography>
          <Typography color="text.secondary">{t('This game is for adults (NSFW). The SFW filter is on.', '성인용(NSFW) 게임이에요. SFW 필터가 켜져 있어요.')}</Typography>
          {onFilterModeChange && (
            <Button variant="contained" onClick={() => onFilterModeChange('all')} sx={{ textTransform: 'none' }}>{t('Show adult games', '성인 게임 보기')}</Button>
          )}
          <Button variant="outlined" component={RouterLink} to={deskPath} sx={{ textTransform: 'none' }}>{t('All games', '모든 게임')}</Button>
        </Stack>
      </Box>
    );
  }
  if (!desk || !st) {
    return <Box sx={{ position: 'fixed', top: `${top}px`, left: 0, right: 0, bottom: 0, zIndex: 3, display: 'grid', placeItems: 'center' }}><CircularProgress /></Box>;
  }

  const p = st.project;
  const isStatic = p.kind === 'static';
  const left = deadlineLeft(p.deadline);
  const late = left === 'time is up';
  const panelH = `calc(100dvh - ${top}px)`;
  // The side panel: never narrower than 480, grows gently on big screens; dragging overrides
  const panelWidth = panelW || Math.round(Math.min(620, Math.max(480, vw * 0.26)));
  const signs = st.progress.signoffs.length;
  const need = st.progress.need_signoffs;

  const tabs: [TabId, string, number?][] = [
    ...(wide ? [] : [['game', t('Game', '게임')] as [TabId, string]]),
    ['lines', t('Lines', '줄')],
    ['wall', t('Discussion', '토론'), st.progress.open],
    ['glossary', t('Glossary', '용어집')],
    ['progress', t('Progress', '진행')],
  ];
  const tabLabel = (label: string, n?: number) => (!n ? label : (
    <Stack direction="row" spacing={0.5} alignItems="center" component="span">
      <span>{label}</span>
      <Box component="span" sx={{ px: 0.6, minWidth: 18, borderRadius: 2, bgcolor: 'warning.main', color: 'warning.contrastText', fontSize: 11, lineHeight: '17px', fontWeight: 700 }}>{n}</Box>
    </Stack>
  ));
  // The tabs share the bar evenly (bigger targets); a label never shrinks below its width, so a narrow
  // panel scrolls the bar instead of clipping
  const tabSx = { minHeight: 40, borderBottom: 1, borderColor: 'divider', '& .MuiTab-root': { minHeight: 40, py: 0, px: 1.25, flex: '1 1 0', minWidth: 'max-content', textTransform: 'none', fontSize: 14 } };

  const tabPanel = (
    <>
      {tab === 'lines' && <LinesPanel />}
      {tab === 'wall' && <WallPanel />}
      {tab === 'glossary' && <GlossaryPanel />}
      {tab === 'progress' && <><ProgressPanel />
        {st.project.kind === 'icc' && (
          <CreditsBox projectKey={st.project.key} role={st.role} units={units} current={current} shown={creditsShown}
            onShow={(c) => { setCreditsResult(null); setCreditsShown(c); }} result={creditsResult} toGame={() => { if (!wide) setTab('game'); }} />
        )}
        {st.role === 'coordinator' && <CoordinatorBox />}</>}
    </>
  );
  // Wide: the tab stays mounted (and keeps its filter and scroll) under the open line.
  const panel = wide ? (
    <Box sx={{ position: 'relative', flex: 1, minHeight: 0 }}>
      <Box sx={{ position: 'absolute', inset: 0, overflow: 'auto', visibility: unit ? 'hidden' : 'visible' }}>{tabPanel}</Box>
      {unit && <Box sx={{ position: 'absolute', inset: 0, overflow: 'auto', bgcolor: 'background.default' }}><UnitPanel key={unit} u={unit} /></Box>}
    </Box>
  ) : unit ? <UnitPanel key={unit} u={unit} /> : tabPanel;

  const sign = async (on: boolean) => {
    try {
      if (on) await flushSeen();
      await trApi.signoff(projectKey, on);
      setToastMsg({ msg: on ? t('Thank you! Signed.', '고마워요! 서명했어요.') : t('Sign-off withdrawn', '서명을 취소했어요'), sev: 'success' });
      refresh();
    } catch (e) {
      setToastMsg({ msg: e instanceof ApiError ? e.message : String(e), sev: 'error' });
    }
  };

  const langToggle = !isStatic && (
    <Tooltip title={t('Language in the game', '게임 속 언어')} placement="bottom-start">
      <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && setMode(v)} sx={{ '& .MuiToggleButton-root': { textTransform: 'none' } }}>
        <ToggleButton value="dst" sx={{ py: 0.25 }}>{LANG_LABEL[p.dst_lang] ?? p.dst_lang}</ToggleButton>
        <ToggleButton value="src" sx={{ py: 0.25 }}>{LANG_LABEL[p.src_lang] ?? p.src_lang}</ToggleButton>
        <ToggleButton value="both" sx={{ py: 0.25 }}>{t('Both', '둘 다')}</ToggleButton>
      </ToggleButtonGroup>
    </Tooltip>
  );
  const pickButton = wide && (
    <Tooltip title={picking
      ? t('Picking: click any text in the game. Click here or press Esc to stop.', '선택 중: 게임에서 글자를 클릭하세요. 그만하려면 여기를 누르거나 Esc.')
      : t('Turn on, then click a line in the game – it opens here to fix. Shortcut: P', '켜고 게임에서 문장을 클릭하면 여기서 고칠 수 있어요. 단축키: P')}>
      <Button
        size="small" color="warning" variant="outlined" startIcon={<PickIcon />} aria-pressed={picking} data-tour="pick"
        onClick={() => setPicking((v) => !v)}
        sx={{
          textTransform: 'none', fontWeight: 700, whiteSpace: 'nowrap', py: 0.25, borderWidth: 2, '&:hover': { borderWidth: 2 },
          ...(picking ? { bgcolor: 'warning.main', color: 'warning.contrastText', '&:hover': { borderWidth: 2, bgcolor: 'warning.dark' } } : {}),
        }}
      >
        {t('Fix a line', '문장 고치기')}
      </Button>
    </Tooltip>
  );
  const wholeButton = !isStatic && engine && engine !== 'dw5' && (
    <Tooltip title={expand
      ? t('Showing rows the game hides until you pick something. Click to play normally again.', '선택 전까지 숨겨진 행을 보여주는 중. 다시 누르면 평소대로.')
      : t('Open every row the game hides behind requirements, so you can read and fix all of them. Your picks stay.', '조건 때문에 숨겨진 행을 모두 열어 전부 읽고 고칠 수 있어요. 선택은 그대로.')}>
      <Button size="small" color="info" variant="outlined" startIcon={<UnfoldMoreIcon />} aria-pressed={expand} data-tour="whole" onClick={() => setExpand((v) => !v)}
        sx={{ textTransform: 'none', whiteSpace: 'nowrap', py: 0.25, ...(expand ? { bgcolor: 'info.main', color: 'info.contrastText', '&:hover': { bgcolor: 'info.dark' } } : {}) }}>
        {t('Whole game', '게임 전체')}
      </Button>
    </Tooltip>
  );
  const followButton = !isStatic && engine && (
    <Tooltip title={follow
      ? t('The list scrolls along with the game. Click to stop.', '목록이 게임을 따라 스크롤돼요. 그만하려면 클릭.')
      : t('Scroll the game and the list scrolls along: the lines of what you see stay in view, marked blue.', '게임을 스크롤하면 목록도 따라가요. 보이는 부분의 줄은 파란 표시.')}>
      <Button size="small" color="info" variant="outlined" startIcon={<MoveDownIcon />} aria-pressed={follow} data-tour="follow" onClick={toggleFollow}
        sx={{ textTransform: 'none', whiteSpace: 'nowrap', py: 0.25, ...(follow ? { bgcolor: 'info.main', color: 'info.contrastText', '&:hover': { bgcolor: 'info.dark' } } : {}) }}>
        {t('Follow', '따라가기')}
      </Button>
    </Tooltip>
  );
  const gameIcons = !isStatic && (
    <>
      {wholeButton}
      {followButton}
      <Tooltip title={t('Restart the game', '게임 다시 시작')}><IconButton size="small" onClick={() => frame.current?.reload()}><RefreshIcon fontSize="small" /></IconButton></Tooltip>
      <Tooltip title={t('Original game in a new tab', '원본 게임 새 탭')}><IconButton size="small" component="a" href={p.play_url} target="_blank" rel="noopener"><OpenInNewIcon fontSize="small" /></IconButton></Tooltip>
    </>
  );

  const gameToolbar = (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 1, py: 0.5, borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
      {pickButton}{langToggle}
      {!wide && picking && (
        <Typography variant="caption" color="warning.main" noWrap sx={{ minWidth: 0 }}>
          {t('Tap a line to fix it', '고칠 문장을 탭하세요')}
        </Typography>
      )}
      <Box sx={{ flex: 1 }} />
      {gameIcons}
    </Stack>
  );

  const gameView = isStatic ? (
    <Box sx={{ p: 1 }}>
      <StaticViewer
        bundleKey={p.static_key}
        initialLang={p.dst_lang}
        pickPara={picking ? pickPara : null}
        onPageSeen={onPageSeen}
        editsReload={version}
      />
    </Box>
  ) : (
    <GameFrame
      ref={frame}
      playUrl={p.play_url}
      units={units}
      current={current}
      version={version}
      mode={mode}
      picking={picking}
      onPick={onPick}
      onSeen={onSeenKeys}
      onLost={onLost}
      onPresent={onPresent}
      expand={expand}
      onExpanded={onExpanded}
      onEngine={setEngine}
      follow={follow}
      onView={onView}
      onTargets={onTargets}
      onPos={onPos}
      onClicked={wide ? onClicked : undefined}
      onOrder={onOrder}
      images={frameImages}
      credits={creditsShown}
      onCredits={setCreditsResult}
      onCreditsPick={() => { setPicking(false); setCreditsDialog(true); }}
    />
  );
  // While picking, an orange frame sits over the game (clicks go through).
  const game = wide && !isStatic ? (
    <Box sx={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {gameView}
      {picking && <Box sx={{ position: 'absolute', inset: 0, border: 3, borderColor: 'warning.main', pointerEvents: 'none', zIndex: 2 }} />}
    </Box>
  ) : gameView;

  // lab picFix: open picture reports (minor / text in a picture) = the first release waits, say so loudly
  const picsOpen = lab('picFix') && p.status !== 'published' && (st.role === 'trusted' || st.role === 'moderator' || st.role === 'coordinator') ? st.pictures_open ?? 0 : 0;
  const signChip = (
    <>
      <Tooltip title={t('Proofreaders who finished the game. Three and no disputes = ready to publish.', '끝까지 플레이한 검수자. 3명 + 논쟁 없음 = 게시 준비 완료.')}>
        <Chip size="small" variant="outlined" color={signs >= need ? 'success' : 'default'} icon={<SignoffIcon sx={{ fontSize: 16 }} />}
          label={t(`${signs} of ${need} sign-offs`, `서명 ${signs}/${need}`)} onClick={() => { setUnit(null); setTab('progress'); }} />
      </Tooltip>
      {picsOpen > 0 && (
        <Tooltip title={t('Pictures still to replace (a minor, or untranslated text in a picture). Publish waits for them – see Discussion → Problems.',
          '아직 교체할 그림이 있어요 (미성년자 또는 번역 안 된 그림 속 글자). 게시는 이것을 기다려요 – 토론 → 문제.')}>
          <Chip size="small" color="error" icon={<ImageNotReadyIcon sx={{ fontSize: 16 }} />}
            label={t(`Not ready: ${picsOpen} picture${picsOpen === 1 ? '' : 's'}`, `준비 안 됨: 그림 ${picsOpen}개`)} />
        </Tooltip>
      )}
    </>
  );
  // On laptop widths the title row holds the game controls too, so the right side gets short labels
  // (full ones in the tooltips) and never wraps onto a second line.
  const tight = wide && vw < 1800;
  // a released game has no weekly deadline any more
  const deadline = left && !(p.status === 'published') && (
    <Tooltip title={late ? t('The week is over, but edits stay open until the coordinator closes the game.', '이번 주는 끝났지만 코디네이터가 닫을 때까지 수정할 수 있어요.') : t('Time left in this week’s round', '이번 주 남은 시간')}>
      <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: late ? 'warning.light' : 'text.secondary' }}>
        <DeadlineIcon sx={{ fontSize: 16 }} />
        <Typography variant="caption" noWrap>{late ? (tight ? t('Still open', '수정 가능') : t('Deadline passed · still open', '마감 지남 · 수정 가능')) : t(`${left} left`, `${left} 남음`)}</Typography>
      </Stack>
    </Tooltip>
  );
  // Not read enough yet: instead of a sign-off the server would refuse, how far I am – a click shows
  // the lines I have not read. The thin bar under the label fills up as I read.
  const readPct = readNeed ? Math.min(100, Math.round((myRead / readNeed) * 100)) : 100;
  const readButton = (
    <Tooltip title={t(`You have read ${myRead} of the ${readNeed} lines needed to sign off. A line counts once it stays on your screen for 3 seconds. Click to see the lines you have not read yet.`,
      `서명에 필요한 ${readNeed}줄 중 ${myRead}줄을 읽었어요. 화면에 3초 동안 머문 줄이 읽은 것으로 셉니다. 클릭하면 아직 안 읽은 줄을 보여줘요.`)}>
      <Button size="small" color="info" variant="outlined" startIcon={<ReadIcon />} onClick={showUnread} data-tour="signoff"
        sx={{ textTransform: 'none', py: 0.25, whiteSpace: 'nowrap', position: 'relative', overflow: 'hidden' }}>
        {tight ? t(`${readLeft} lines to read`, `${readLeft}줄 남음`) : t(`Read ${myRead}/${readNeed} · ${readLeft} to go`, `읽음 ${myRead}/${readNeed} · ${readLeft}줄 남음`)}
        <LinearProgress variant="determinate" color="info" value={readPct} sx={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 3 }} />
      </Button>
    </Tooltip>
  );
  const signButton = st.can_write && (wantsRead && readLeft > 0 ? readButton : st.my_signed ? (
    <Tooltip title={t('You signed off. Click to withdraw.', '서명했어요. 클릭하면 취소됩니다.')}>
      <Button size="small" color="success" variant="outlined" startIcon={<SignoffIcon />} onClick={() => sign(false)} data-tour="signoff" sx={{ textTransform: 'none', py: 0.25, whiteSpace: 'nowrap' }}>
        {t('Signed off', '서명함')}
      </Button>
    </Tooltip>
  ) : (
    <Tooltip title={t('Played the game through (as many routes as you could)? Sign off: three sign-offs make the translation ready.', '게임을 끝까지 해 봤나요? 서명 3개면 번역이 완료됩니다.')}>
      <Button size="small" color="success" variant="contained" startIcon={<SignoffIcon />} onClick={() => sign(true)} data-tour="signoff" sx={{ textTransform: 'none', py: 0.25, whiteSpace: 'nowrap' }}>
        {t('Finished the game', '게임을 끝냈어요')}
      </Button>
    </Tooltip>
  ));
  const day = dayOn;
  const dayButton = (
    <Tooltip title={day ? t('Night mode: dark interface', '야간 모드: 어두운 화면') : t('Day mode: light interface (also for games with dark text colours)', '주간 모드: 밝은 화면 (글자색이 어두운 게임에도)')}>
      <IconButton size="small" aria-pressed={day}
        onClick={() => setDayOn((v) => { try { localStorage.setItem('tr.day', v ? '0' : '1'); } catch { /* storage off */ } return !v; })}>
        {day ? <DarkModeOutlinedIcon fontSize="small" /> : <LightModeOutlinedIcon fontSize="small" />}
      </IconButton>
    </Tooltip>
  );
  const helpButton = tight ? (
    <Tooltip title={t('How it works', '이용 방법')}>
      <IconButton size="small" onClick={() => setHelp(true)} data-tour="help"><HelpOutlineIcon fontSize="small" /></IconButton>
    </Tooltip>
  ) : (
    <Button size="small" color="inherit" startIcon={<HelpOutlineIcon />} onClick={() => setHelp(true)} data-tour="help" sx={{ textTransform: 'none', py: 0.25, whiteSpace: 'nowrap' }}>
      {wide ? t('Help', '도움말') : t('How it works', '이용 방법')}
    </Button>
  );

  // color: texts without their own colour follow the desk's theme, not the site body (day mode)
  // immersed: over the site header (AppBar 1100), under the line sheet (Drawer 1200)
  const rootSx = bleed
    ? { position: 'fixed', top: immersed ? 0 : `${top}px`, left: 0, right: 0, bottom: 0, zIndex: immersed ? 1150 : 3, bgcolor: 'background.default', color: 'text.primary', display: 'flex', flexDirection: 'column' } as const
    : { display: 'flex', flexDirection: 'column', color: 'text.primary', minHeight: panelH } as const;

  const sidePanel = (
    <>
      <Tabs value={tab} onChange={(_, v) => { setUnit(null); setTab(v); }} variant="scrollable" scrollButtons="auto" sx={tabSx}>
        {tabs.map(([id, label, n]) => <Tab key={id} value={id} label={tabLabel(label, n)} onClick={() => setUnit(null)} data-tour={`tab-${id}`} />)}
      </Tabs>
      {panel}
    </>
  );

  const phoneHelp = !wide;
  // Phones: a picked line opens in a sheet over the game; save or swipe it down and play on.
  const sheetDrawer = (
    <Drawer
      anchor="bottom" open={!!sheet} onClose={() => setSheet(null)}
      // the panel scrolls its middle itself, so its footer stays right above the keyboard; with the
      // keyboard up the sheet sits right on it: no home-indicator padding, all the height left
      PaperProps={{ sx: {
        bottom: `${area.bottom}px`, maxHeight: `${Math.round(area.kb ? area.h - 8 : area.h * 0.88)}px`,
        overflow: 'hidden', borderTopLeftRadius: 12, borderTopRightRadius: 12, pb: area.kb ? 0 : 'env(safe-area-inset-bottom)',
      } }}
    >
      <Box sx={{ position: 'sticky', top: 0, zIndex: 1, display: 'flex', justifyContent: 'center', bgcolor: 'background.paper', pt: 0.75 }}>
        <Box sx={{ width: 36, height: 4, borderRadius: 2, bgcolor: 'divider' }} />
      </Box>
      {lab('mKbDebug') && <KbReadout area={area} />}
      {sheet && sheetDesk && (
        <DeskContext.Provider value={sheetDesk}>
          <UnitPanel key={sheet} u={sheet} compact onDone={() => setSheet(null)} keyboard={area.kb} />
        </DeskContext.Provider>
      )}
    </Drawer>
  );

  // ---- the phone layout ----
  // CYOA Engine v5 has a point bar of its own with the companion's dice inside: stand above the bar
  const lift = engine === 'dw5' ? 62 : 0;
  const navItems: [TabId, string, SvgIconComponent, number?][] = [
    ['game', t('Game', '게임'), SportsEsportsOutlinedIcon],
    ['lines', t('Lines', '줄'), FormatListBulletedIcon],
    ['wall', t('Discussion', '토론'), ForumOutlinedIcon, st.progress.open],
    ['glossary', t('Glossary', '용어집'), MenuBookOutlinedIcon],
    ['progress', t('Progress', '진행'), SignoffIcon],
  ];
  // a released game is still open for fixes, so no warning colour
  const statusChip = p.status === 'active' ? null : p.status === 'published'
    ? <Chip size="small" color="success" variant="outlined" label={t('released', '공개됨')} />
    : <Chip size="small" color="warning" label={p.status} />;
  const phoneTop = (
    <Stack direction="row" alignItems="center" spacing={0.5}
      sx={{ pl: 0.5, pr: 0.25, minHeight: 44, flexShrink: 0, borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
      <IconButton size="small" component={RouterLink} to={deskPath} aria-label={t('All games', '모든 게임')}><ArrowBackIcon fontSize="small" /></IconButton>
      <Typography variant="subtitle1" sx={{ fontWeight: 700, flex: 1, minWidth: 0 }} noWrap title={p.title}>{p.title}</Typography>
      <Chip size="small" label={`${LANG_LABEL[p.src_lang] ?? p.src_lang} → ${LANG_LABEL[p.dst_lang] ?? p.dst_lang}`} />
      {statusChip}
      {wantsRead && readLeft > 0 && (
        <Chip size="small" color="info" variant="outlined" icon={<ReadIcon sx={{ fontSize: 16 }} />} label={`${readPct}%`} onClick={showUnread}
          aria-label={t(`${readLeft} lines to read before you can sign off`, `서명 전에 ${readLeft}줄 더 읽기`)} />
      )}
      <IconButton aria-label={t('Menu', '메뉴')} onClick={() => setMenu(true)} data-tour="menu"><MoreVertIcon /></IconButton>
    </Stack>
  );
  const closeMenu = () => setMenu(false);
  const phoneMenu = (
    <Drawer anchor="bottom" open={menu} onClose={closeMenu}
      PaperProps={{ sx: { maxHeight: '85dvh', borderTopLeftRadius: 12, borderTopRightRadius: 12, pb: 'env(safe-area-inset-bottom)' } }}>
      <Box sx={{ px: 2, pt: 0.75, pb: 2 }}>
        <Box sx={{ display: 'flex', justifyContent: 'center', mb: 1 }}><Box sx={{ width: 36, height: 4, borderRadius: 2, bgcolor: 'divider' }} /></Box>
        <Typography variant="overline" color="text.secondary">{t('Game', '게임')}</Typography>
        <Stack spacing={1.25} sx={{ mb: 2 }}>
          <Stack direction="row" alignItems="center" spacing={1}>
            <Typography variant="body2" sx={{ flex: 1 }}>{t('Text in the game', '게임 속 언어')}</Typography>
            {langToggle}
          </Stack>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            {wholeButton && <Box onClick={closeMenu}>{wholeButton}</Box>}
            <Button size="small" color="inherit" startIcon={<RefreshIcon />} onClick={() => { frame.current?.reload(); closeMenu(); }} sx={{ textTransform: 'none' }}>
              {t('Restart', '다시 시작')}
            </Button>
            <Button size="small" color="inherit" startIcon={<OpenInNewIcon />} component="a" href={p.play_url} target="_blank" rel="noopener" sx={{ textTransform: 'none' }}>
              {t('Original game', '원본 게임')}
            </Button>
          </Stack>
        </Stack>
        <Typography variant="overline" color="text.secondary">{t('This translation', '이 번역')}</Typography>
        <Stack spacing={1} alignItems="flex-start" sx={{ mb: 2 }}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Box onClick={closeMenu}>{signChip}</Box>
            {deadline}
          </Stack>
          {signButton}
        </Stack>
        <Typography variant="overline" color="text.secondary">{t('Desk', '데스크')}</Typography>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Button size="small" color="inherit" startIcon={<HelpOutlineIcon />} onClick={() => { setHelp(true); closeMenu(); }} sx={{ textTransform: 'none' }}>
            {t('How it works', '이용 방법')}
          </Button>
          {dayButton}
          <UiToggle ui={ui} setUi={setUi} />
        </Stack>
      </Box>
    </Drawer>
  );
  const phoneBody = (
    <>
      <Box sx={{ position: 'relative', flex: 1, minHeight: 0 }}>
        {/* The game stays mounted while other tabs are open: switching back keeps its state. */}
        <Box sx={{ position: 'absolute', inset: 0, display: tab === 'game' ? 'flex' : 'none', flexDirection: 'column' }}>
          {gameView}
          {picking && (
            <>
              <Box sx={{ position: 'absolute', inset: 0, border: 3, borderColor: 'primary.main', pointerEvents: 'none', zIndex: 2 }} />
              <Box sx={{ position: 'absolute', top: 12, left: 12, right: 12, display: 'flex', justifyContent: 'center', zIndex: 3, pointerEvents: 'none' }}>
                <Typography component="span" variant="body2"
                  sx={{ display: 'inline-block', px: 1.5, py: 0.75, borderRadius: 5, fontWeight: 700, bgcolor: 'primary.main', color: '#fff', boxShadow: 3, textAlign: 'center' }}>
                  {t('Tap the text you want to fix', '고칠 문장을 탭하세요')}
                </Typography>
              </Box>
            </>
          )}
          {engine && (
            // right of the companion's dice (left 14, 40px, radius 8): the translator's tools side by side
            // (it may cover an engine button there – the cheat menu repeats those); shown once the shim
            // answered (picking needs it)
            <ButtonBase onClick={() => setPicking((v) => !v)} data-tour="pick"
              aria-label={picking ? t('Stop picking', '선택 그만') : t('Fix a line', '문장 고치기')}
              sx={{
                position: 'absolute', left: lift ? 14 : 62, bottom: 10 + lift, zIndex: 3, width: 40, height: 40, borderRadius: '8px', color: '#fff',
                bgcolor: picking ? 'primary.main' : PICK_BG, boxShadow: '0 2px 10px rgba(0,0,0,.5)', '&:active': { transform: 'scale(.94)' },
              }}>
              {picking ? <CloseIcon /> : <PickIcon />}
            </ButtonBase>
          )}
          {/* bottom-right like the catalogue's; coloured like the companion's own fullscreen button,
              neutral while on */}
          <ButtonBase onClick={immersed ? exitFull : enterFull} data-tour="full"
            aria-label={immersed ? t('Exit full screen', '전체 화면 끝내기') : t('Full screen', '전체 화면')}
            sx={{
              position: 'absolute', right: 14, bottom: 10 + lift, zIndex: 3, width: 40, height: 40, borderRadius: '8px', color: '#fff',
              bgcolor: immersed ? 'rgba(0,0,0,.55)' : PICK_BG, boxShadow: '0 2px 10px rgba(0,0,0,.5)', '&:active': { transform: 'scale(.94)' },
            }}>
            {immersed ? <FullscreenExitIcon /> : <FullscreenIcon />}
          </ButtonBase>
        </Box>
        {tab !== 'game' && <Box sx={{ position: 'absolute', inset: 0, overflow: 'auto' }}>{panel}</Box>}
      </Box>
      {!immersed && <BottomNavigation showLabels value={tab}
        onChange={(_, v: TabId) => { setUnit(null); setPicking(false); setTab(v); }}
        sx={{
          flexShrink: 0, height: 'calc(56px + env(safe-area-inset-bottom))', pb: 'env(safe-area-inset-bottom)',
          borderTop: 1, borderColor: 'divider', bgcolor: 'background.paper',
          '& .MuiBottomNavigationAction-root': { minWidth: 0, px: 0.25 },
          '& .MuiBottomNavigationAction-label, & .MuiBottomNavigationAction-label.Mui-selected': { fontSize: 11 },
        }}>
        {navItems.map(([id, label, Icon, n]) => (
          <BottomNavigationAction key={id} value={id} label={label} data-tour={`tab-${id}`}
            icon={n ? <Badge badgeContent={n} color="warning" max={99}><Icon /></Badge> : <Icon />} />
        ))}
      </BottomNavigation>}
      {sheetDrawer}
      {phoneMenu}
    </>
  );

  return (
    <DeskContext.Provider value={desk}>
      <ThemeProvider theme={day ? dayTheme : sameTheme}>
      {/* ICC on wide screens: the desk fits the viewport exactly, so nothing scrolls the page itself
          (focusing the editor used to push the title bar off-screen). Static scrolls the page. */}
      <Box sx={rootSx}>
        {/* ---- top bar ---- */}
        {mShell ? (immersed ? null : phoneTop) : (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 1, py: 0.5, borderBottom: 1, borderColor: 'divider', flexWrap: 'wrap', rowGap: 0.5 }}>
          <IconButton size="small" component={RouterLink} to={deskPath}><ArrowBackIcon fontSize="small" /></IconButton>
          <Typography variant="subtitle1" sx={{ fontWeight: 700, ...(wide ? { maxWidth: '14vw' } : {}) }} noWrap title={p.title}>{p.title}</Typography>
          <Chip size="small" label={`${LANG_LABEL[p.src_lang] ?? p.src_lang} → ${LANG_LABEL[p.dst_lang] ?? p.dst_lang}`} />
          {statusChip}
          {wide && (
            <Stack direction="row" spacing={1} alignItems="center" sx={{ pl: 1, ml: 0.5, borderLeft: 1, borderColor: 'divider' }}>
              {pickButton}{langToggle}
              {gameIcons}
            </Stack>
          )}
          <Box sx={{ flex: 1 }} />
          {signChip}
          {signButton}
          {deadline}
          {helpButton}
          {dayButton}
          <UiToggle ui={ui} setUi={setUi} short={tight} />
        </Stack>
        )}
        {!st.can_write && (
          <Alert severity="info" sx={{ borderRadius: 0, py: 0 }}
            action={st.role === 'guest' ? (
              <Button size="small" color="inherit" variant="outlined" onClick={() => (labSignIn ? labSignIn() : window.location.assign('/login'))} sx={{ py: 0 }} data-tour="signin">
                {t('Sign in', '로그인')}
              </Button>
            ) : undefined}>
            {st.role === 'guest'
              ? t('You can read and play without an account. Sign in to suggest fixes and vote.', '계정 없이도 읽고 플레이할 수 있어요. 수정 제안과 투표는 로그인 후 가능합니다.')
              : st.role === 'blocked'
                ? t('The coordinator closed your access to the desk; you can still read and play.', '코디네이터가 데스크 참여를 막았어요. 읽고 플레이하는 것은 가능합니다.')
                : t('This game is closed for changes; you can still read and play.', '이 게임은 수정이 닫혔어요. 읽고 플레이하는 것은 가능합니다.')}
          </Alert>
        )}
        {st.release && <ReleaseBanner r={st.release} coordinator={st.role === 'coordinator'} compact={mShell} />}
        <FromGameWelcome phone={mShell} />

        {wide ? (
          <Box sx={{ display: 'flex', alignItems: isStatic ? 'flex-start' : 'stretch', ...(isStatic ? {} : { flex: 1, minHeight: 0 }) }}>
            <Box sx={{ flex: 1, minWidth: 0, ...(isStatic ? {} : { display: 'flex', flexDirection: 'column' }) }}>
              {game}
            </Box>
            <Tooltip title={t('Drag to resize · double-click: auto width', '드래그로 너비 조절 · 더블클릭: 자동')} placement="left">
              <Box onMouseDown={(e) => { e.preventDefault(); setDragging(true); }} onDoubleClick={() => setPanelW(0)}
                sx={{ width: 6, flexShrink: 0, cursor: 'col-resize', bgcolor: dragging ? 'warning.main' : 'divider', transition: 'background-color .15s', '&:hover': { bgcolor: 'warning.dark' } }} />
            </Tooltip>
            <Box sx={{ width: panelWidth, flexShrink: 0, display: 'flex', flexDirection: 'column', ...(isStatic ? { position: 'sticky', top, height: panelH } : {}) }}>
              <ThemeProvider theme={bigTypo}>{sidePanel}</ThemeProvider>
            </Box>
            {dragging && <Box sx={{ position: 'fixed', inset: 0, zIndex: 2000, cursor: 'col-resize' }} />}
          </Box>
        ) : mShell ? phoneBody : (
          <>
            <Tabs value={unit && tab !== 'game' ? 'lines' : tab} onChange={(_, v) => { setUnit(null); setTab(v); }} variant="scrollable" scrollButtons="auto"
              sx={{ ...tabSx, position: 'sticky', top, zIndex: 4, bgcolor: 'background.default' }}>
              {tabs.map(([id, label, n]) => <Tab key={id} value={id} label={tabLabel(label, n)} />)}
            </Tabs>
            {/* The game stays mounted while other tabs are open: switching back keeps its state. */}
            <Box sx={{ display: tab === 'game' ? 'flex' : 'none', flexDirection: 'column', ...(isStatic ? {} : { height: `calc(100dvh - ${top + 36}px)` }) }}>
              {gameToolbar}
              {game}
            </Box>
            {tab !== 'game' && panel}
            {tab === 'game' && (
              <Fab
                color={picking ? 'warning' : 'default'} onClick={() => setPicking((v) => !v)}
                aria-label={t('Pick text', '텍스트 선택')}
                sx={{ position: 'fixed', right: 16, bottom: 'calc(16px + env(safe-area-inset-bottom))', zIndex: 5 }}
              >
                <PickIcon />
              </Fab>
            )}
            {sheetDrawer}
          </>
        )}
      </Box>

      {/* On a phone the rules take the screen: the dialog margins ate a third of its width */}
      <Dialog open={help} onClose={() => setHelp(false)} maxWidth="sm" fullWidth fullScreen={phoneHelp}>
        {phoneHelp && (
          <Stack direction="row" alignItems="center" sx={{ pl: 2, pr: 0.5, minHeight: 48, borderBottom: 1, borderColor: 'divider' }}>
            <Typography variant="subtitle1" sx={{ flex: 1, fontWeight: 700 }}>{t('How it works', '이용 방법')}</Typography>
            <IconButton aria-label={t('Close', '닫기')} onClick={() => setHelp(false)}><CloseIcon /></IconButton>
          </Stack>
        )}
        <DialogContent sx={{ p: phoneHelp ? 0 : 1 }}>
          <HowItWorks phone={phoneHelp} />
          {!isStatic && (
            <Box sx={{ px: 2, pb: 2, pt: 1 }}>
              <Button size="small" variant="outlined" startIcon={<ReplayIcon />} onClick={() => { setHelp(false); setTourRun((n) => n + 1); }} sx={{ textTransform: 'none' }}>
                {t('Show the tour again', '투어 다시 보기')}
              </Button>
            </Box>
          )}
        </DialogContent>
      </Dialog>
      {!isStatic && (
        <DeskTour st={st} wide={wide} ready={!!engine} tab={tab} toGame={() => setTab('game')} picking={picking} pick={lastPick}
          sheet={!!sheet} covered={menu || help} immersed={immersed} hasWhole={!!wholeButton} replay={tourRun}
          note={(msg) => setToastMsg({ msg, sev: 'info' })} />
      )}
      <CreditsDialog open={creditsDialog} onClose={() => setCreditsDialog(false)} projectKey={p.key} canWrite={st.can_write}
        signIn={labSignIn ?? (() => window.location.assign('/login'))} />
      <Snackbar
        open={!!toastMsg} autoHideDuration={4000} onClose={() => setToastMsg(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        sx={mShell ? { bottom: 'calc(64px + env(safe-area-inset-bottom))' } : undefined} // above the bottom tabs
      >
        {toastMsg ? <Alert severity={toastMsg.sev} onClose={() => setToastMsg(null)} variant="filled">{toastMsg.msg}</Alert> : undefined}
      </Snackbar>
      </ThemeProvider>
    </DeskContext.Provider>
  );
}

// Coordinator controls on the Progress tab: status and deadline.
function CoordinatorBox() {
  const t = useT();
  const d = useDesk();
  const p = d.st.project;
  const [deadline, setDeadline] = useState(p.deadline ? p.deadline.slice(0, 16).replace(' ', 'T') : '');
  const save = async (patch: Record<string, string>) => {
    try { await trApi.saveProject({ key: d.key, ...patch }); d.refresh(); d.toast('saved', 'success'); } catch (e) { d.toast(String((e as Error).message), 'error'); }
  };
  return (
    <Box sx={{ m: 1.5, p: 1.5, border: 1, borderColor: 'warning.main', borderRadius: 1 }}>
      <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('Coordinator', '코디네이터')}</Typography>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
        <Typography variant="body2" sx={{ width: 70 }}>{t('Status', '상태')}</Typography>
        <Select size="small" value={p.status} onChange={(e) => save({ status: e.target.value })}>
          {['draft', 'active', 'frozen', 'published', 'archived'].map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
        </Select>
      </Stack>
      <Stack direction="row" spacing={1} alignItems="center">
        <Typography variant="body2" sx={{ width: 70 }}>{t('Deadline', '마감')}</Typography>
        <TextField size="small" type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        <Button size="small" onClick={() => save({ deadline: deadline ? new Date(deadline).toISOString().replace('T', ' ') : '' })}>{t('Save', '저장')}</Button>
      </Stack>
      {p.kind === 'icc' && <PublishBox />}
    </Box>
  );
}

// Publish: the worker builds the translated project.json, the site hosts it as <game>-<lang>
// and adds the language to the catalogue card. Re-publishing replaces the copy.
function PublishBox() {
  const t = useT();
  const d = useDesk();
  const lab = useLab();
  const p = d.st.project;
  const storeKey = `tr-publish-job:${d.key}`;
  const [job, setJob] = useState<ImportJob | null>(null);
  const [busy, setBusy] = useState(false);
  const active = job?.status === 'queued' || job?.status === 'running' || job?.status === 'draft';

  const poll = useCallback(async (id: string) => {
    try { setJob(await trApi.job(id)); } catch { /* gone or not ours */ }
  }, []);
  useEffect(() => {
    let id: string | null = null;
    try { id = localStorage.getItem(storeKey); } catch { /* storage off */ }
    if (id) poll(id);
  }, [storeKey, poll]);
  useEffect(() => {
    if (!active || !job) return undefined;
    const h = setInterval(() => poll(job.id), 3000);
    return () => clearInterval(h);
  }, [active, job, poll]);
  useEffect(() => { if (job?.status === 'done') d.refresh(); }, [job?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const publish = async () => {
    setBusy(true);
    try {
      const r = await trApi.publish(d.key);
      setJob({ ...r.job, workers_online: r.workers_online });
      try { localStorage.setItem(storeKey, r.job.id); } catch { /* storage off */ }
      if (!r.workers_online) d.toast(t('No worker online – the job waits in the queue.', '워커 없음 – 작업이 대기열에서 기다립니다.'), 'info');
    } catch (e) { d.toast(String((e as Error).message), 'error'); }
    setBusy(false);
  };

  const picsOpen = lab('picFix') && p.status !== 'published' ? d.st.pictures_open ?? 0 : 0;
  return (
    <Box sx={{ mt: 1.5, pt: 1.5, borderTop: 1, borderColor: 'divider' }}>
      {picsOpen > 0 && (
        <Alert severity="error" sx={{ mb: 1, py: 0 }}>
          {t(`Not ready for release: ${picsOpen} picture${picsOpen === 1 ? '' : 's'} still to replace (a minor, or untranslated text in a picture). Publish refuses until each report has a replacement or is marked done.`,
            `아직 게시할 수 없어요: 교체할 그림 ${picsOpen}개 (미성년자 또는 번역 안 된 그림 속 글자). 모든 신고에 교체 그림이 있거나 처리됨이 되어야 게시돼요.`)}
        </Alert>
      )}
      <Stack direction="row" spacing={1} alignItems="center">
        <Button size="small" variant="contained" startIcon={<PublishIcon />} disabled={busy || active} onClick={publish}>
          {p.status === 'published' ? t('Publish again', '다시 게시') : t('Publish', '게시')}
        </Button>
        {active && job?.status !== 'running' && job?.workers_online === 0 && (
          <Typography variant="caption" color="warning.main" sx={{ flex: 1 }}>
            {t('The home worker is offline – the job starts by itself when it is back.', '작업 서버가 꺼져 있어요 – 다시 켜지면 자동으로 시작됩니다.')}
          </Typography>
        )}
        {active && !(job?.status !== 'running' && job?.workers_online === 0) && (
          <Typography variant="caption" color="text.secondary" noWrap sx={{ flex: 1 }}>{job?.progress || t('waiting for the worker', '워커 대기')}</Typography>
        )}
      </Stack>
      {active && <LinearProgress sx={{ mt: 0.75, height: 3 }} />}
      {job?.status === 'done' && job.result?.url && (
        <Typography variant="body2" sx={{ mt: 0.75 }}>
          {t('Live: ', '게시됨: ')}
          <a href={job.result.url} target="_blank" rel="noreferrer">{job.result.url}</a>
        </Typography>
      )}
      {job?.status === 'failed' && <Typography variant="caption" color="error" sx={{ display: 'block', mt: 0.75, whiteSpace: 'pre-wrap' }}>{job.error}</Typography>}
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>
        {t('Hosts the current texts next to the original and adds the language to the game card. Publishing again replaces it.',
          '현재 번역을 원본 옆에 올리고 게임 카드에 언어를 추가합니다. 다시 게시하면 교체됩니다.')}
      </Typography>
    </Box>
  );
}
