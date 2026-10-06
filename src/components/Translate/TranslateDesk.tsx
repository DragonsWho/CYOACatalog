// Translation desk for one game (/translate/<key>): the game on the left (ICC in an iframe with the
// translation shim, static in the static viewer), lines / wall / glossary / progress on the right.
// Texts: source + base files (immutable, cached) + overrides (accepted edits) polled from the feed.

import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogContent, Drawer, Fab, IconButton, LinearProgress, MenuItem, Select, Snackbar, Stack, Tab,
  Tabs, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import RefreshIcon from '@mui/icons-material/Refresh';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import ForumOutlinedIcon from '@mui/icons-material/ForumOutlined';
import PublishIcon from '@mui/icons-material/Publish';
import { AuthContext } from '../../pocketbase/pocketbase';
import StaticViewer from '../StaticViewer/StaticViewer';
import { STATIC_JUMP_EVENT } from '../StaticViewer/bundle';
import { ApiError, ImportJob, ProjectState, SourceFile, Unit, cachedFile, trApi } from './api';
import { Desk, DeskContext, useDesk } from './deskContext';
import GameFrame, { GameFrameHandle, ViewMode } from './GameFrame';
import GlossaryPanel from './GlossaryPanel';
import HowItWorks from './HowItWorks';
import LinesPanel from './LinesPanel';
import ProgressPanel from './ProgressPanel';
import QuickFixPanel from './QuickFixPanel';
import UnitPanel from './UnitPanel';
import WallPanel from './WallPanel';
import { LANG_LABEL, UiLang, UiLangContext, initialUiLang, storeUiLang, useT } from './i18n';
import { UiToggle } from './TranslateHub';
import { deadlineLeft } from './progress';
import { keyToUnit } from './text';
import { DeadlineIcon, PickIcon, SignoffIcon } from './icons';

type TabId = 'game' | 'lines' | 'quick' | 'wall' | 'wishes' | 'glossary' | 'progress' | 'chat';

const FEED_MS = 8000;
const SEEN_FLUSH_MS = 10000;

function headerBottom(): number {
  const el = document.querySelector('header.MuiAppBar-root') as HTMLElement | null;
  return el ? Math.max(0, Math.round(el.getBoundingClientRect().bottom)) : 56;
}

export default function TranslateDesk() {
  const { key = '' } = useParams();
  const [ui, setUi] = useState<UiLang>(initialUiLang);
  return (
    <UiLangContext.Provider value={ui}>
      <DeskBody key={key} projectKey={key} ui={ui} setUi={(l) => { setUi(l); storeUiLang(l); }} />
    </UiLangContext.Provider>
  );
}

function DeskBody({ projectKey, ui, setUi }: { projectKey: string; ui: UiLang; setUi: (l: UiLang) => void }) {
  const t = useT();
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up('md'));
  const { signedIn } = useContext(AuthContext);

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
  const [toastMsg, setToastMsg] = useState<{ msg: string; sev: 'success' | 'error' | 'info' } | null>(null);
  const [seenVersion, setSeenVersion] = useState(0);
  const [top, setTop] = useState(56);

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
    const upd = () => setTop(headerBottom());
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
  useEffect(() => {
    if (!st) return;
    const iv = window.setInterval(async () => {
      if (document.hidden || !since.current) return;
      try {
        const f = await trApi.feed(projectKey, since.current);
        since.current = f.now;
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
  const flushSeen = useCallback(() => {
    if (!pendingSeen.current.size) return;
    const list = [...pendingSeen.current];
    pendingSeen.current = new Set();
    if (!signedIn) return; // guests read only
    trApi.seen(projectKey, list).catch(() => list.forEach((u) => pendingSeen.current.add(u)));
  }, [projectKey, signedIn]);
  useEffect(() => {
    const iv = window.setInterval(flushSeen, SEEN_FLUSH_MS);
    const onHide = () => { if (document.visibilityState === 'hidden') flushSeen(); };
    document.addEventListener('visibilitychange', onHide);
    return () => { window.clearInterval(iv); document.removeEventListener('visibilitychange', onHide); flushSeen(); };
  }, [flushSeen]);

  const units = useMemo(() => source?.units ?? [], [source]);
  const unitById = useMemo(() => new Map(units.map((u) => [u.u, u])), [units]);
  const k2u = useMemo(() => keyToUnit(units), [units]);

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
  const openUnit = useCallback((u: string | null) => {
    setUnit(u);
    if (u && tab === 'game') setTab('lines');
  }, [tab]);
  const onPick = useCallback((keys: string[], _text: string, img: string) => {
    const u = keys.map((k) => k2u.get(k)).find(Boolean);
    if (u) {
      setLastPick({ u, img });
      if (wide) setUnit(u); else setSheet(u);
    } else setToastMsg({ msg: t('No translatable text there – try clicking right on the words.', '번역할 글자를 찾지 못했어요. 글자 위를 정확히 클릭해 보세요.'), sev: 'info' });
  }, [k2u, wide, t]);
  const pickPara = useCallback((key: string) => {
    if (unitById.has(key)) { if (wide) setUnit(key); else setSheet(key); }
  }, [unitById, wide]);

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

  const current = useCallback((u: string) => overrides[u] ?? base[u] ?? '', [overrides, base]);

  const desk: Desk | null = useMemo(() => {
    if (!st || !source) return null;
    return {
      key: projectKey, st, units, unitById,
      role: st.role, canWrite: st.can_write,
      canModerate: st.role === 'trusted' || st.role === 'coordinator',
      srcLang: st.project.src_lang, dstLang: st.project.dst_lang,
      current, isEdited: (u) => u in overrides, stat: (u) => st.units[u] ?? {},
      seen: seen.current, glossary: st.glossary,
      openUnit, showInGame, refresh, feedTick,
      pickedImage: (u) => (lastPick?.u === u ? lastPick.img : ''),
      imageFixes,
      setImageFix: async (f) => {
        const r = await trApi.imageFix(projectKey, f);
        setSt((s) => (s ? { ...s, image_fixes: r.image_fixes } : s));
        refresh();
      },
      toast: (msg, sev = 'info') => setToastMsg({ msg, sev }),
    };
    // seenVersion: the seen Set mutates in place
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st, source, projectKey, units, unitById, current, overrides, openUnit, showInGame, refresh, feedTick, seenVersion, lastPick, imageFixes]);

  // The sheet's line panel: "back" closes the sheet, "show in game" closes it and points at the text.
  const sheetDesk: Desk | null = useMemo(() => desk && {
    ...desk,
    openUnit: (u) => setSheet(u),
    showInGame: (u) => { setSheet(null); showInGame(u); },
  }, [desk, showInGame]);

  // ---- render ----
  if (err) {
    return (
      <Box sx={{ p: 2 }}>
        <Alert severity="error" action={<Button component={RouterLink} to="/translate">{t('Back', '돌아가기')}</Button>}>{err}</Alert>
      </Box>
    );
  }
  if (!desk || !st) return <Box sx={{ p: 3 }}><CircularProgress /></Box>;

  const p = st.project;
  const isStatic = p.kind === 'static';
  const left = deadlineLeft(p.deadline);
  const panelH = `calc(100dvh - ${top}px)`;

  const tabs: [TabId, string][] = [
    ...(wide ? [] : [['game', t('Game', '게임')] as [TabId, string]]),
    ['lines', t('Lines', '줄')],
    ['quick', t('Quick fix', '빠른 수정')],
    ['wall', t('Wall', '게시판')],
    ['wishes', t('Wishes', '요청')],
    ['glossary', t('Glossary', '용어집')],
    ['progress', t('Progress', '진행')],
    ['chat', t('Chat', '채팅')],
  ];

  const panel = unit ? <UnitPanel key={unit} u={unit} /> : (
    <>
      {tab === 'lines' && <LinesPanel />}
      {tab === 'quick' && <QuickFixPanel />}
      {tab === 'wall' && <WallPanel />}
      {tab === 'wishes' && <WallPanel initialFilter="wish" />}
      {tab === 'glossary' && <GlossaryPanel />}
      {tab === 'progress' && <><ProgressPanel />{st.role === 'coordinator' && <CoordinatorBox />}</>}
      {tab === 'chat' && <ChatTab />}
    </>
  );

  const gameToolbar = (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 1, py: 0.5, borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
      {!isStatic && (
        <Tooltip title={t('Language in the game', '게임 속 언어')} placement="bottom-start">
        <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && setMode(v)}>
          <ToggleButton value="dst" sx={{ py: 0.25 }}>{LANG_LABEL[p.dst_lang] ?? p.dst_lang}</ToggleButton>
          <ToggleButton value="src" sx={{ py: 0.25 }}>{LANG_LABEL[p.src_lang] ?? p.src_lang}</ToggleButton>
          <ToggleButton value="both" sx={{ py: 0.25 }}>{t('Both', '둘 다')}</ToggleButton>
        </ToggleButtonGroup>
        </Tooltip>
      )}
      {wide && <Tooltip title={t('Pick text: click a text in the game to open its line', '텍스트 선택: 게임에서 글자를 클릭하면 그 줄이 열립니다')}>
        <ToggleButton size="small" value="pick" selected={picking} onChange={() => setPicking((v) => !v)} color="warning" sx={{ py: 0.25 }}>
          <PickIcon fontSize="small" />&nbsp;{t('Pick text', '텍스트 선택')}
        </ToggleButton>
      </Tooltip>}
      {!wide && picking && (
        <Typography variant="caption" color="warning.main" noWrap sx={{ minWidth: 0 }}>
          {t('Tap a line to fix it', '고칠 문장을 탭하세요')}
        </Typography>
      )}
      <Box sx={{ flex: 1 }} />
      {!isStatic && (
        <>
          <Tooltip title={t('Restart the game', '게임 다시 시작')}><IconButton size="small" onClick={() => frame.current?.reload()}><RefreshIcon fontSize="small" /></IconButton></Tooltip>
          <Tooltip title={t('Original game in a new tab', '원본 게임 새 탭')}><IconButton size="small" component="a" href={p.play_url} target="_blank" rel="noopener"><OpenInNewIcon fontSize="small" /></IconButton></Tooltip>
        </>
      )}
    </Stack>
  );

  const game = isStatic ? (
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
      images={frameImages}
    />
  );

  return (
    <DeskContext.Provider value={desk}>
      {/* ICC on wide screens: the desk fits the viewport exactly, so nothing scrolls the page itself
          (focusing the editor used to push the title bar off-screen). Static scrolls the page. */}
      <Box sx={{ display: 'flex', flexDirection: 'column', ...(wide && !isStatic ? { height: panelH, overflow: 'hidden' } : { minHeight: panelH }) }}>
        {/* ---- top bar ---- */}
        <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 1, py: 0.5, borderBottom: 1, borderColor: 'divider', flexWrap: 'wrap', rowGap: 0.5 }}>
          <IconButton size="small" component={RouterLink} to="/translate"><ArrowBackIcon fontSize="small" /></IconButton>
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }} noWrap>{p.title}</Typography>
          <Chip size="small" label={`${LANG_LABEL[p.src_lang] ?? p.src_lang} → ${LANG_LABEL[p.dst_lang] ?? p.dst_lang}`} />
          {p.status !== 'active' && <Chip size="small" color="warning" label={p.status} />}
          <Chip size="small" variant="outlined" icon={<SignoffIcon sx={{ fontSize: 16 }} />} label={`${st.progress.signoffs.length}/${st.progress.need_signoffs}`} onClick={() => { setUnit(null); setTab('progress'); }} />
          {left && <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: 'text.secondary' }}><DeadlineIcon sx={{ fontSize: 14 }} /><Typography variant="caption">{left}</Typography></Stack>}
          <Box sx={{ flex: 1 }} />
          {p.chat && (
            <Tooltip title={t('Game chat room', '게임 채팅방')}>
              <IconButton size="small" component={RouterLink} to={`/chat/t/${p.chat}`} target="_blank"><ForumOutlinedIcon fontSize="small" /></IconButton>
            </Tooltip>
          )}
          <IconButton size="small" onClick={() => setHelp(true)}><HelpOutlineIcon fontSize="small" /></IconButton>
          <UiToggle ui={ui} setUi={setUi} />
        </Stack>
        {!st.can_write && (
          <Alert severity="info" sx={{ borderRadius: 0, py: 0 }}>
            {st.role === 'guest'
              ? t('Sign in (top right) to suggest fixes and vote. You can read and play without an account.', '수정 제안과 투표는 로그인 후 가능해요 (오른쪽 위). 읽고 플레이하는 것은 계정 없이도 됩니다.')
              : t('This game is closed for changes; you can still read and play.', '이 게임은 수정이 닫혔어요. 읽고 플레이하는 것은 가능합니다.')}
          </Alert>
        )}

        {wide ? (
          <Box sx={{ display: 'flex', alignItems: isStatic ? 'flex-start' : 'stretch', ...(isStatic ? {} : { flex: 1, minHeight: 0 }) }}>
            <Box sx={{ flex: 1, minWidth: 0, ...(isStatic ? {} : { display: 'flex', flexDirection: 'column' }) }}>
              <Box sx={isStatic ? { position: 'sticky', top, zIndex: 3 } : undefined}>{gameToolbar}</Box>
              {game}
            </Box>
            <Box sx={{ width: { md: 420, lg: 480 }, flexShrink: 0, borderLeft: 1, borderColor: 'divider', display: 'flex', flexDirection: 'column', ...(isStatic ? { position: 'sticky', top, height: panelH } : {}) }}>
              <Tabs value={unit ? false : tab} onChange={(_, v) => { setUnit(null); setTab(v); }} variant="scrollable" scrollButtons="auto" sx={{ minHeight: 36, borderBottom: 1, borderColor: 'divider', '& .MuiTab-root': { minHeight: 36, py: 0, px: 1.25, minWidth: 0 } }}>
                {tabs.map(([id, label]) => <Tab key={id} value={id} label={label} />)}
              </Tabs>
              <Box sx={{ flex: 1, overflow: 'auto' }}>{panel}</Box>
            </Box>
          </Box>
        ) : (
          <>
            <Tabs value={unit && tab !== 'game' ? 'lines' : tab} onChange={(_, v) => { setUnit(null); setTab(v); }} variant="scrollable" scrollButtons="auto"
              sx={{ minHeight: 36, borderBottom: 1, borderColor: 'divider', position: 'sticky', top, zIndex: 4, bgcolor: 'background.default', '& .MuiTab-root': { minHeight: 36, py: 0, px: 1.25, minWidth: 0 } }}>
              {tabs.map(([id, label]) => <Tab key={id} value={id} label={label} />)}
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
            <Drawer
              anchor="bottom" open={!!sheet} onClose={() => setSheet(null)}
              PaperProps={{ sx: { maxHeight: '75dvh', borderTopLeftRadius: 12, borderTopRightRadius: 12 } }}
            >
              <Box sx={{ position: 'sticky', top: 0, zIndex: 1, display: 'flex', justifyContent: 'center', bgcolor: 'background.paper', pt: 0.75 }}>
                <Box sx={{ width: 36, height: 4, borderRadius: 2, bgcolor: 'divider' }} />
              </Box>
              {sheet && sheetDesk && (
                <DeskContext.Provider value={sheetDesk}>
                  <UnitPanel key={sheet} u={sheet} compact onDone={() => setSheet(null)} />
                </DeskContext.Provider>
              )}
            </Drawer>
          </>
        )}
      </Box>

      <Dialog open={help} onClose={() => setHelp(false)} maxWidth="sm" fullWidth>
        <DialogContent sx={{ p: 1 }}><HowItWorks /></DialogContent>
      </Dialog>
      <Snackbar
        open={!!toastMsg} autoHideDuration={4000} onClose={() => setToastMsg(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        {toastMsg ? <Alert severity={toastMsg.sev} onClose={() => setToastMsg(null)} variant="filled">{toastMsg.msg}</Alert> : undefined}
      </Snackbar>
    </DeskContext.Provider>
  );
}

function ChatTab() {
  const t = useT();
  const d = useDesk();
  const p = d.st.project;
  return (
    <Box sx={{ p: 1.5 }}>
      <Typography variant="body2" sx={{ mb: 1.5 }}>
        {t('Free talk about this game lives in its chat room: questions, style, "how do we translate this joke?". Line-by-line fixes go to Lines and the Wall, so they are not lost in the chat.',
          '이 게임에 대한 자유로운 대화는 채팅방에서 해요: 질문, 문체, "이 농담은 어떻게 번역하죠?" 같은 것. 줄 단위 수정은 채팅에 묻히지 않도록 "줄"과 "게시판"에 남겨 주세요.')}
      </Typography>
      {p.chat ? (
        <Button variant="contained" startIcon={<ForumOutlinedIcon />} component={RouterLink} to={`/chat/t/${p.chat}`} target="_blank">
          {t('Open the game chat', '게임 채팅 열기')}
        </Button>
      ) : (
        <Typography variant="body2" color="text.secondary">{t('No chat room for this game yet.', '아직 이 게임의 채팅방이 없어요.')}</Typography>
      )}
      {d.role === 'coordinator' && <ChatSlugEditor />}
    </Box>
  );
}

function ChatSlugEditor() {
  const t = useT();
  const d = useDesk();
  const [slug, setSlug] = useState(d.st.project.chat);
  return (
    <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
      <TextField size="small" label={t('Chat thread slug (/chat/t/…)', '채팅 스레드 slug (/chat/t/…)')} value={slug} onChange={(e) => setSlug(e.target.value.replace(/^.*\/chat\/t\//, '').trim())} sx={{ flex: 1 }} />
      <Button size="small" onClick={async () => {
        try { await trApi.saveProject({ key: d.key, chat: slug }); d.refresh(); d.toast('saved', 'success'); } catch (e) { d.toast(String((e as Error).message), 'error'); }
      }}>{t('Save', '저장')}</Button>
    </Stack>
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

  return (
    <Box sx={{ mt: 1.5, pt: 1.5, borderTop: 1, borderColor: 'divider' }}>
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
