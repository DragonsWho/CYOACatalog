// Translation desk hub (/translate): this week's games with progress, leaderboard, how it works.
// Access: open. Signed-out visitors read and play (guest); any signed-in user suggests and votes.
// Game cards: cover, stats in words, one reading bar, a clear button; three steps on top. Phones: one
// title row, a compact intro, no empty cover block.

import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, Card, CardActionArea, CardContent, Chip, CircularProgress, Container,
  IconButton, MenuItem, Pagination, Paper, Select, Stack, Tab, Tabs, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import type { Theme } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import SportsEsportsOutlinedIcon from '@mui/icons-material/SportsEsportsOutlined';
import HowToVoteOutlinedIcon from '@mui/icons-material/HowToVoteOutlined';
import TranslateIcon from '@mui/icons-material/Translate';
import LanguageIcon from '@mui/icons-material/Language';
import EmojiEventsOutlinedIcon from '@mui/icons-material/EmojiEventsOutlined';
import { AuthContext, pb } from '../../pocketbase/pocketbase';
import { cfImage } from '../../utils/cfImage';
import { ApiError, HomeAlert, LeaderRow, ProjectMeta, Role, trApi } from './api';
import HomeAlerts from './HomeAlerts';
import { LANG_LABEL, UiLang, UiLangContext, initialUiLang, storeUiLang, useT } from './i18n';
import HowItWorks from './HowItWorks';
import { badgesFor, deadlineLeft, weekStart } from './progress';
import { BADGE_ICON, DeadlineIcon, PickIcon } from './icons';
import { DeskPathContext } from './deskContext';
import { useReleaseLine } from './release';
import { RatingProps, ratingFits } from './rating';

const LS_REL_OPEN = 'tr.relOpen';
const REL_PAGE = 6;

// Released games: a collapsible block (remembered per browser) paged by REL_PAGE cards, so a long
// catalogue of releases doesn't stretch the hub.
function ReleasedSection({ released }: { released: ProjectMeta[] }) {
  const t = useT();
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(LS_REL_OPEN) !== '0'; } catch { return true; } });
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(released.length / REL_PAGE));
  const cur = Math.min(page, pages);
  const toggle = (_: unknown, v: boolean) => {
    setOpen(v);
    try { localStorage.setItem(LS_REL_OPEN, v ? '1' : '0'); } catch { /* private mode */ }
  };
  return (
    <Accordion expanded={open} onChange={toggle} disableGutters elevation={0}
      sx={{ mt: 3, bgcolor: 'transparent', '&::before': { display: 'none' } }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />} sx={{ px: 0, minHeight: 0, '& .MuiAccordionSummary-content': { my: 0.5 } }}>
        <Typography variant="h6">{t('Released – still taking fixes', '공개됨 – 계속 수정 가능')}</Typography>
        <Chip size="small" label={released.length} sx={{ ml: 1, alignSelf: 'center' }} />
      </AccordionSummary>
      <AccordionDetails sx={{ px: 0, pt: 0 }}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {t('These are in the catalogue. Found a mistake while playing? Fix it here: accepted fixes go into the game every week.',
            '카탈로그에 공개된 게임이에요. 플레이하다 어색한 부분을 찾으면 여기서 고쳐 주세요: 채택된 수정은 매주 게임에 반영돼요.')}
        </Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 1.5 }}>
          {released.slice((cur - 1) * REL_PAGE, cur * REL_PAGE).map((p) => <ProjectCard key={p.key} p={p} />)}
        </Box>
        {pages > 1 && (
          <Pagination count={pages} page={cur} onChange={(_, v) => setPage(v)} size="small" sx={{ mt: 1.5, display: 'flex', justifyContent: 'center' }} />
        )}
      </AccordionDetails>
    </Accordion>
  );
}

export default function TranslateHub(rating: RatingProps) {
  const [ui, setUi] = useState<UiLang>(initialUiLang);
  return (
    <UiLangContext.Provider value={ui}>
      <HubBody ui={ui} setUi={(l) => { setUi(l); storeUiLang(l); }} {...rating} />
    </UiLangContext.Provider>
  );
}

// Interface language (not the game's): the globe keeps it apart from the game's language toggle.
export function UiToggle({ ui, setUi, short }: { ui: UiLang; setUi: (l: UiLang) => void; short?: boolean }) {
  return (
    <Tooltip title={ui === 'ko' ? '화면 언어' : 'Interface language'}>
      {/* one line, no caps: a narrow title row squeezed 한국어 onto two lines */}
      <Stack direction="row" alignItems="center" spacing={0.5} sx={{ flexShrink: 0 }}>
        <LanguageIcon fontSize="small" sx={{ color: 'text.secondary' }} />
        <ToggleButtonGroup size="small" exclusive value={ui} onChange={(_, v) => v && setUi(v)}
          sx={{ '& .MuiToggleButton-root': { whiteSpace: 'nowrap', textTransform: 'none' } }}>
          <ToggleButton value="en" sx={{ px: 1, py: 0.25 }}>{short ? 'EN' : 'English'}</ToggleButton>
          <ToggleButton value="ko" sx={{ px: 1, py: 0.25 }}>한국어</ToggleButton>
        </ToggleButtonGroup>
      </Stack>
    </Tooltip>
  );
}

function HubBody({ ui, setUi, filterMode, onFilterModeChange }: { ui: UiLang; setUi: (l: UiLang) => void } & RatingProps) {
  const t = useT();
  const { signedIn } = useContext(AuthContext);
  const phone = useMediaQuery((th: Theme) => th.breakpoints.down('sm'));
  const [role, setRole] = useState<Role | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [projects, setProjects] = useState<ProjectMeta[] | null>(null);
  const deskPath = useContext(DeskPathContext);
  const [alerts, setAlerts] = useState<HomeAlert[]>([]);

  const load = useCallback(async () => {
    setErr(null);
    try {
      const me = await trApi.me();
      setRole(me.role);
      setAlerts(me.alerts ?? []);
      setProjects((await trApi.projects()).items);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e));
      setRole('');
    }
  }, []);

  useEffect(() => { load(); }, [signedIn, load]);

  const reloadProjects = useCallback(() => { trApi.projects().then((r) => setProjects(r.items)).catch(() => {}); }, []);

  // drafts reach only coordinators (the server filters them): a tab of their own, so the first tab is
  // exactly what players see
  // Drafts stay unfiltered: only coordinators see them and they must see every game.
  // Target-language filter (player feedback 2026-11-22: "I don't read Korean, the →KO games are
  // just scroll"). Offered only when the list has 2+ target languages; remembered per browser.
  // Drafts are exempt, like the rating filter: coordinators must see every game.
  const [dstLang, setDstLang] = useState<string>(() => { try { return localStorage.getItem(LS_DST) || ''; } catch { return ''; } });
  const pickDst = (l: string) => { setDstLang(l); try { localStorage.setItem(LS_DST, l); } catch { /* storage off */ } };
  const dstLangs = useMemo(() => [...new Set((projects ?? []).filter((p) => p.status !== 'draft' && p.status !== 'archived').map((p) => p.dst_lang))].sort(), [projects]);
  const dstOn = dstLangs.length > 1 && dstLangs.includes(dstLang) ? dstLang : '';
  const rated = useMemo(() => (projects ?? []).filter((p) => p.status === 'draft' || (ratingFits(p, filterMode) && (!dstOn || p.dst_lang === dstOn))), [projects, filterMode, dstOn]);
  const hiddenNsfw = filterMode === 'sfw' ? (projects ?? []).filter((p) => p.status !== 'draft' && p.status !== 'archived' && !ratingFits(p, filterMode)).length : 0;
  const active = useMemo(() => rated.filter((p) => p.status === 'active'), [rated]);
  const drafts = useMemo(() => rated.filter((p) => p.status === 'draft'), [rated]);
  const [gamesTab, setGamesTab] = useState<'desk' | 'drafts'>('desk');
  const showDrafts = role === 'coordinator' && gamesTab === 'drafts';
  // released games get their own section – they still take fixes
  const released = useMemo(() => rated.filter((p) => p.status === 'published'), [rated]);
  const done = useMemo(() => rated.filter((p) => p.status === 'frozen'), [rated]);

  return (
    // phone: the site's main box already adds 32px on top
    <Container maxWidth="lg" sx={phone ? { pt: 0, pb: 2, mt: -2 } : { py: 2 }}>
      <Stack direction="row" alignItems="center" spacing={phone ? 1 : 1.5} sx={{ mb: phone ? 1.5 : 2 }}>
        <TranslateIcon color="primary" />
        <Typography variant={phone ? 'h6' : 'h5'} sx={{ flex: 1, minWidth: 0 }} noWrap={phone}>{t('Translation desk', '번역 검수실')}</Typography>
        <UiToggle ui={ui} setUi={setUi} short={phone} />
      </Stack>

      <HubIntro compact={phone} />
      {!signedIn && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {t('Anyone can read and play here. Sign in (top right) to suggest fixes, vote and comment.',
            '누구나 읽고 플레이할 수 있어요. 수정 제안·투표·댓글은 로그인 후 가능합니다 (오른쪽 위).')}
        </Alert>
      )}
      {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
      {role === null && !err && <CircularProgress size={28} />}

      {role && (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 1fr) 340px' }, gap: 2, alignItems: 'start' }}>
          <Box>
            {role === 'coordinator' ? (
              <Tabs value={gamesTab} onChange={(_, v) => setGamesTab(v)} sx={{ mb: 1.5, minHeight: 36, '& .MuiTab-root': { minHeight: 36, textTransform: 'none' } }}>
                <Tab value="desk" label={t(`On the desk (${active.length})`, `검수 중 (${active.length})`)} />
                <Tab value="drafts" label={t(`Not open yet (${drafts.length})`, `아직 안 열림 (${drafts.length})`)} />
              </Tabs>
            ) : <Typography variant="h6" sx={{ mb: 1 }}>{t('Games this week', '이번 주 게임')}</Typography>}
            {!showDrafts && dstLangs.length > 1 && (
              <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 1.5 }}>
                <Typography variant="body2" color="text.secondary">{t('Translated into:', '번역 언어:')}</Typography>
                <Chip size="small" label={t('All', '전체')} color={dstOn ? 'default' : 'primary'} variant={dstOn ? 'outlined' : 'filled'} onClick={() => pickDst('')} />
                {dstLangs.map((l) => (
                  <Chip key={l} size="small" label={LANG_LABEL[l] ?? l.toUpperCase()} color={dstOn === l ? 'primary' : 'default'} variant={dstOn === l ? 'filled' : 'outlined'} onClick={() => pickDst(l)} />
                ))}
              </Stack>
            )}
            {projects === null && <CircularProgress size={24} />}
            {showDrafts && (
              <>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                  {t('Only coordinators see these. Players see the "On the desk" tab.', '코디네이터만 볼 수 있어요. 플레이어는 "검수 중" 탭을 봐요.')}
                </Typography>
                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 1.5 }}>
                  {drafts.map((p) => <ProjectCard key={p.key} p={p} onChanged={reloadProjects} />)}
                </Box>
              </>
            )}
            {!showDrafts && <>
            {projects && active.length === 0 && (
              <Typography color="text.secondary">{t('No games on the desk right now.', '지금은 검수할 게임이 없습니다.')}</Typography>
            )}
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 1.5 }}>
              {active.map((p) => <ProjectCard key={p.key} p={p} />)}
            </Box>
            {hiddenNsfw > 0 && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                {t(`${hiddenNsfw} adult games are hidden by the SFW filter.`, `성인 게임 ${hiddenNsfw}개가 SFW 필터로 숨겨져 있어요.`)}
                {onFilterModeChange && (
                  <Button size="small" onClick={() => onFilterModeChange('all')} sx={{ ml: 1, textTransform: 'none' }}>
                    {t('Show them', '보기')}
                  </Button>
                )}
              </Typography>
            )}
            {released.length > 0 && <ReleasedSection released={released} />}
            {done.length > 0 && (
              <>
                <Typography variant="h6" sx={{ mt: 3, mb: 1 }}>{t('Finished', '완료')}</Typography>
                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 1.5 }}>
                  {done.map((p) => <ProjectCard key={p.key} p={p} />)}
                </Box>
              </>
            )}
            </>}
            <Accordion disableGutters variant="outlined" sx={{ mt: 3, bgcolor: 'transparent' }}>
              <AccordionSummary expandIcon={<ExpandMoreIcon />}><Typography variant="subtitle2">{t('All the rules: votes, wishes, pictures, points', '전체 규칙: 투표, 요청, 그림, 점수')}</Typography></AccordionSummary>
              <AccordionDetails sx={{ p: 0 }}><HowItWorks /></AccordionDetails>
            </Accordion>
          </Box>
          <Stack spacing={2}>
            {role === 'coordinator' && <HomeAlerts alerts={alerts} />}
            {(role === 'trusted' || role === 'moderator' || role === 'coordinator') && (
              <Button variant="outlined" component={RouterLink} to={`${deskPath}/mod`} sx={{ textTransform: 'none' }}>
                {role === 'trusted' ? t('Moderation: weekly report', '검수 관리: 주간 보고서') : t('Moderation: new games, releases, requests', '관리: 새 게임 · 공개 · 요청')}
              </Button>
            )}
            <Button variant="outlined" component={RouterLink} to={`${deskPath}/all`} sx={{ textTransform: 'none' }}>
              {t('All suggestions across games', '모든 게임의 제안')}
            </Button>
            <Button variant="outlined" component={RouterLink} to="/translate/requests" sx={{ textTransform: 'none' }}>
              {t('Suggest a game to translate', '번역할 게임 제안하기')}
            </Button>
            {role === 'coordinator' && (
              <Button variant="contained" component={RouterLink} to={`${deskPath}/coord`} sx={{ textTransform: 'none' }}>{t('Coordinator page', '코디네이터 페이지')}</Button>
            )}
            <Leaderboard />
            {(role === 'coordinator' || role === 'moderator') && <MembersPanel />}
          </Stack>
        </Box>
      )}
    </Container>
  );
}

// What this place is, in three steps, before the list of games. Looks like a tour tip and goes
// away for good (in this browser) with Got it / ✕.
const LS_INTRO = 'tr.hubIntro';
const LS_DST = 'tr.dstLang';
function HubIntro({ compact }: { compact?: boolean }) {
  const t = useT();
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(LS_INTRO) === 'done'; } catch { return false; } });
  if (hidden) return null;
  const close = () => {
    setHidden(true);
    try { localStorage.setItem(LS_INTRO, 'done'); } catch { /* storage off */ }
  };
  const steps: [typeof PickIcon, string, string][] = [
    [SportsEsportsOutlinedIcon, t('Open a game and play it', '게임을 열고 플레이하세요'), t('The machine translation is already inside the game.', '기계 번역이 이미 게임 안에 들어 있어요.')],
    [PickIcon, t('See a clumsy line? Fix it', '어색한 문장? 고치세요'), compact
      ? t('Tap the square pipette button at the bottom left, then the text in the game.', '왼쪽 아래 네모난 스포이트 버튼을 누르고 게임 속 글자를 탭하세요.')
      : t('Press “Fix a line” and click the text in the game.', '"문장 고치기"를 누르고 게임에서 글자를 클릭하세요.')],
    [HowToVoteOutlinedIcon, t('Vote and sign off', '투표하고 서명하세요'), t('+3 votes put a fix into the game. Finished the game? Press “Finished the game”.', '+3표면 게임에 반영돼요. 끝까지 했다면 "게임을 끝냈어요".')],
  ];
  return (
    <Paper elevation={12} sx={{ p: compact ? 1.5 : 2, mb: 2, borderRadius: 2, border: 2, borderColor: 'warning.main' }}>
      <Stack direction="row" alignItems="flex-start" spacing={1} sx={{ mb: compact ? 1 : 1.25 }}>
        <Typography variant={compact ? 'subtitle2' : 'subtitle1'} sx={{ fontWeight: 700, flex: 1, lineHeight: 1.3 }}>
          {t('Fan translations of CYOA games, polished by players. You need no translation skills – only a feel for your own language.',
            '플레이어들이 다듬는 CYOA 팬 번역입니다. 번역 실력은 필요 없어요 – 모국어 감각만 있으면 됩니다.')}
        </Typography>
        <IconButton size="small" aria-label={t('Close', '닫기')} onClick={close} sx={{ mt: -0.5, mr: -1 }}><CloseIcon fontSize="small" /></IconButton>
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(3, minmax(0, 1fr))' }, gap: compact ? 1 : 1.5 }}>
        {steps.map(([I, title, text], i) => (
          <Stack key={title} direction="row" spacing={compact ? 1 : 1.25} alignItems="flex-start">
            <Box sx={{ width: compact ? 30 : 36, height: compact ? 30 : 36, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center', bgcolor: 'rgba(255,167,38,.15)', color: 'warning.light' }}>
              <I fontSize="small" />
            </Box>
            <Box>
              <Typography variant="subtitle2" sx={compact ? { lineHeight: 1.4 } : undefined}>{i + 1}. {title}</Typography>
              <Typography variant={compact ? 'caption' : 'body2'} color="text.secondary" sx={compact ? { display: 'block', lineHeight: 1.4 } : undefined}>{text}</Typography>
            </Box>
          </Stack>
        ))}
      </Box>
      <Stack direction="row" sx={{ mt: 1.5 }}>
        <Box sx={{ flex: 1 }} />
        <Button size="small" variant="contained" color="warning" onClick={close} sx={{ textTransform: 'none' }}>{t('Got it', '알겠어요')}</Button>
      </Stack>
    </Paper>
  );
}

// The catalogue cover when the project is linked to a card (or the card is found by the
// play URL); else the desk's own screenshot of the game (desk.py cover), if one was taken;
// otherwise a coloured placeholder. The site should ship the cover with /api/tr/projects.
function useCover(p: ProjectMeta): string {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let live = true;
    // no /cdn-cgi on the dev server (also opened by IP)
    const sized = (path: string) => (/^(localhost|127\.0\.0\.1|[\d.]+)$/.test(window.location.hostname) ? path : cfImage(path, { width: 640 }));
    const own = () => {
      const img = new Image();
      img.onload = () => { if (live) setUrl(img.src); };
      img.src = sized(`/api/tr/projects/${encodeURIComponent(p.key)}/cover`);
    };
    const base = p.play_url.replace(/index\.html?$/, '').replace(/\/$/, '');
    const q = p.game
      ? pb.collection('games').getOne(p.game, { fields: 'id,collectionId,image', requestKey: null })
      : pb.collection('games').getFirstListItem(pb.filter('iframe_url ~ {:u}', { u: base }), { fields: 'id,collectionId,image', requestKey: null });
    q.then((r) => {
      if (!live) return;
      if (r.image) setUrl(sized(`/api/files/${r.collectionId}/${r.id}/${r.image}`));
      else own();
    }).catch(() => { if (live) own(); });
    return () => { live = false; };
  }, [p.key, p.game, p.play_url]);
  return url;
}

// The desk's shim is injected only by our hosting: a game played from elsewhere can't be proofread.
function onOurHosting(p: ProjectMeta): boolean {
  if (p.kind !== 'icc') return true;
  try { return new URL(p.play_url).hostname.endsWith('.cyoa.cafe'); } catch { return false; }
}

function ProjectCard({ p, onChanged }: { p: ProjectMeta; onChanged?: () => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [openErr, setOpenErr] = useState('');
  const draft = p.status === 'draft';
  const blocker = !draft ? ''
    : !p.source_file ? t('Still importing', '가져오는 중')
      : !onOurHosting(p) ? t('The game is not on cyoa.cafe hosting: the desk can\'t run it there. Upload it first.', '게임이 cyoa.cafe 호스팅에 없어요: 작업대가 실행할 수 없어요. 먼저 업로드하세요.')
        : '';
  const openForAll = async () => {
    setBusy(true);
    setOpenErr('');
    try {
      await trApi.saveProject({ key: p.key, status: 'active', deadline: new Date(Date.now() + 7 * 864e5).toISOString().replace('T', ' ').slice(0, 19) });
      onChanged?.();
    } catch (e) {
      setOpenErr(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const deskPath = useContext(DeskPathContext);
  const cover = useCover(p);
  const narrow = useMediaQuery((th: Theme) => th.breakpoints.down('sm'));
  // on a phone a card without a cover gets a thin colour strip, not an empty 120px block
  const strip = narrow && !cover;
  const langChip = <Chip size="small" label={`${LANG_LABEL[p.src_lang] ?? p.src_lang} → ${LANG_LABEL[p.dst_lang] ?? p.dst_lang}`} sx={strip ? { flexShrink: 0 } : { position: 'absolute', top: 8, right: 8, bgcolor: 'rgba(0,0,0,.65)' }} />;
  const pr = p.progress;
  const releaseLine = useReleaseLine();
  // a released game shows its next update, not the old deadline
  const relLine = p.status === 'published' ? releaseLine(p.release) : '';
  const left = relLine ? '' : deadlineLeft(p.deadline);
  const late = left === 'time is up';
  const pct = (n: number) => (pr && pr.total ? Math.round((n / pr.total) * 100) : 0);
  const hue = [...p.key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const stat = (label: string, color?: string) => <Typography variant="caption" sx={{ color: color ?? 'text.secondary', whiteSpace: 'nowrap' }}>{label}</Typography>;
  return (
    <Card variant="outlined" sx={{ display: 'flex', flexDirection: 'column' }}>
      <CardActionArea component={RouterLink} to={`${deskPath}/${p.key}`} sx={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'stretch' }}>
        <Box sx={{
          height: strip ? 6 : 120, position: 'relative', bgcolor: `hsl(${hue} 35% 22%)`,
          backgroundImage: cover ? `url("${cover}")` : `linear-gradient(135deg, hsl(${hue} 45% 28%), hsl(${(hue + 50) % 360} 40% 16%))`,
          backgroundSize: 'cover', backgroundPosition: 'center top',
        }}>
          {!cover && !strip && <Typography sx={{ position: 'absolute', left: 12, bottom: 6, fontSize: 40, fontWeight: 800, opacity: 0.25, lineHeight: 1 }}>{p.title.slice(0, 2)}</Typography>}
          {!strip && langChip}
          {pr?.ready && !strip && <Chip size="small" color="success" label={t('Ready!', '완료!')} sx={{ position: 'absolute', top: 8, left: 8 }} />}
        </Box>
        <CardContent sx={{ pb: 1 }}>
          {strip ? (
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="subtitle1" sx={{ fontWeight: 700, flex: 1, minWidth: 0 }} noWrap>{p.title}</Typography>
              {pr?.ready && <Chip size="small" color="success" label={t('Ready!', '완료!')} />}
              {langChip}
            </Stack>
          ) : <Typography variant="subtitle1" sx={{ fontWeight: 700 }} noWrap>{p.title}</Typography>}
          {!!p.tags?.length && (
            <Typography variant="caption" color="text.secondary" component="div" noWrap title={p.tags.map((x) => x.name).join(', ')}>
              {p.tags.map((x) => x.name).join(' · ')}
            </Typography>
          )}
          {pr && (
            <>
              <Tooltip title={t(`Read by someone: ${pct(pr.seen1)}% · read by two: ${pct(pr.seen2)}%`, `누군가 읽음 ${pct(pr.seen1)}% · 두 명 ${pct(pr.seen2)}%`)}>
                <Box sx={{ position: 'relative', height: 6, borderRadius: 3, bgcolor: 'action.hover', overflow: 'hidden', my: 0.75 }}>
                  <Box sx={{ position: 'absolute', inset: 0, width: `${pct(pr.seen1)}%`, bgcolor: 'primary.main', opacity: 0.35 }} />
                  <Box sx={{ position: 'absolute', inset: 0, width: `${pct(pr.seen2)}%`, bgcolor: 'primary.main' }} />
                </Box>
              </Tooltip>
              <Stack direction="row" spacing={1.25} flexWrap="wrap" useFlexGap>
                {stat(t(`${pr.total} lines`, `${pr.total}줄`))}
                {stat(t(`read ${pct(pr.seen1)}%`, `읽음 ${pct(pr.seen1)}%`))}
                {stat(t(`${pr.signoffs.length} of ${pr.need_signoffs} sign-offs`, `서명 ${pr.signoffs.length}/${pr.need_signoffs}`), pr.signoffs.length >= pr.need_signoffs ? 'success.light' : undefined)}
                {pr.open > 0 && stat(t(`${pr.open} to vote on`, `투표 ${pr.open}`), 'info.light')}
                {pr.disputed > 0 && stat(t(`${pr.disputed} disputed`, `논쟁 ${pr.disputed}`), 'warning.light')}
                {pr.edited > 0 && stat(t(`${pr.edited} fixed`, `수정 ${pr.edited}`))}
                {pr.leftover > 0 && stat(t(`${pr.leftover} untranslated`, `미번역 ${pr.leftover}`), 'error.light')}
              </Stack>
            </>
          )}
        </CardContent>
      </CardActionArea>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2, pb: 1.5 }}>
        {left && (
          <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: late ? 'warning.light' : 'text.secondary', flex: 1, minWidth: 0 }}>
            <DeadlineIcon sx={{ fontSize: 16 }} />
            <Typography variant="caption" noWrap>{late ? t('Deadline passed · still open', '마감 지남 · 수정 가능') : t(`${left} left`, `${left} 남음`)}</Typography>
          </Stack>
        )}
        {!left && relLine && (
          <Typography variant="caption" color={p.release?.pending ? 'info.light' : 'text.secondary'} noWrap sx={{ flex: 1, minWidth: 0 }}>{relLine}</Typography>
        )}
        {!left && !relLine && <Box sx={{ flex: 1 }} />}
        {draft ? (
          <>
            <Button size="small" component={RouterLink} to={`${deskPath}/${p.key}`} sx={{ textTransform: 'none' }}>{t('Look', '보기')}</Button>
            <Tooltip title={blocker || t('Players see it on the desk, deadline in a week', '플레이어에게 공개, 마감 일주일 후')}>
              <span>
                <Button size="small" variant="contained" color="success" disabled={busy || !!blocker} onClick={openForAll} sx={{ textTransform: 'none' }}>
                  {t('Open for proofreading', '검수 시작')}
                </Button>
              </span>
            </Tooltip>
          </>
        ) : (
          <Button size="small" variant="contained" component={RouterLink} to={`${deskPath}/${p.key}`} sx={{ textTransform: 'none' }}>
            {p.status === 'active' ? t('Proofread', '검수하기') : t('Open', '열기')}
          </Button>
        )}
      </Stack>
      {(blocker || openErr) && (
        <Typography variant="caption" color={openErr ? 'error.light' : 'warning.light'} sx={{ px: 2, pb: 1.5, mt: -1 }}>{openErr || blocker}</Typography>
      )}
    </Card>
  );
}

export function Leaderboard({ compact }: { compact?: boolean }) {
  const t = useT();
  const [tab, setTab] = useState<'week' | 'all'>('week');
  const [rows, setRows] = useState<LeaderRow[] | null>(null);
  useEffect(() => {
    setRows(null);
    trApi.leaderboard(tab === 'week' ? weekStart() : undefined).then((r) => setRows(r.items)).catch(() => setRows([]));
  }, [tab]);
  return (
    <Paper variant="outlined" sx={{ p: 1.5 }}>
      <Stack direction="row" alignItems="center" spacing={1}>
        <EmojiEventsOutlinedIcon fontSize="small" color="warning" />
        <Typography variant="subtitle2" sx={{ flex: 1 }}>{t('Leaderboard', '순위')}</Typography>
      </Stack>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="fullWidth" sx={{ minHeight: 32, '& .MuiTab-root': { minHeight: 32, py: 0, textTransform: 'none' } }}>
        <Tab value="week" label={t('This week', '이번 주')} />
        <Tab value="all" label={t('All time', '전체')} />
      </Tabs>
      {rows === null && <CircularProgress size={20} sx={{ m: 1 }} />}
      {rows && rows.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ p: 1 }}>{t('Nobody yet – be the first!', '아직 아무도 없어요. 첫 번째가 되어 보세요!')}</Typography>}
      <Stack spacing={0.5} sx={{ mt: 1 }}>
        {rows?.slice(0, compact ? 8 : 20).map((r, i) => (
          <Stack key={r.user} direction="row" alignItems="center" spacing={1}>
            <Typography variant="body2" sx={{ width: 22, color: 'text.secondary', fontWeight: 700 }}>{i + 1}</Typography>
            <Typography variant="body2" sx={{ flex: 1 }} noWrap>{r.user}</Typography>
            <Stack direction="row" spacing={0.25} component="span" sx={{ display: 'inline-flex', verticalAlign: 'middle', color: 'warning.main' }}>{badgesFor(r).map((b) => { const B = BADGE_ICON[b.icon]; return B ? <Tooltip key={b.icon} title={t(b.en, b.ko)}><B sx={{ fontSize: 16 }} /></Tooltip> : null; })}</Stack>
            <Tooltip title={`${t('applied', '반영')} ${r.applied} · ${t('suggested', '제안')} ${r.suggested} · ${t('votes', '투표')} ${r.votes} · ${t('comments', '댓글')} ${r.comments} · ${t('read', '읽음')} ${r.seen} · ${t('sign-offs', '서명')} ${r.signoffs}`}>
              <Chip size="small" label={r.points} />
            </Tooltip>
          </Stack>
        ))}
      </Stack>
    </Paper>
  );
}

const RANK: Record<string, number> = { coordinator: 0, trusted: 1, member: 2, blocked: 3 };

export function MembersPanel() {
  const t = useT();
  const [items, setItems] = useState<{ id: string; user: string; role: Role; joined: string }[]>([]);
  const [name, setName] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const load = () => trApi.members().then((r) => setItems(r.items)).catch(() => {});
  // everyone signed in becomes a member: roles first, then a search over the rest in a scrolling box
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return items.filter((m) => !s || m.user.toLowerCase().includes(s))
      .sort((a, b) => (RANK[a.role] ?? 2) - (RANK[b.role] ?? 2) || a.user.localeCompare(b.user));
  }, [items, q]);
  useEffect(() => { load(); }, []);
  const set = async (user: string, role: Role) => {
    try { await trApi.setRole(user, role); setMsg(null); load(); } catch (e) { setMsg(String((e as Error).message)); }
  };
  return (
    <Paper variant="outlined" sx={{ p: 1.5 }}>
      <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('Team', '팀')} ({items.length})</Typography>
      <TextField size="small" fullWidth placeholder={t('Find a member', '멤버 찾기')} value={q} onChange={(e) => setQ(e.target.value)} sx={{ mb: 1 }} />
      <Stack spacing={0.5} sx={{ maxHeight: 280, overflowY: 'auto', pr: 0.5 }}>
        {shown.map((m) => (
          <Stack key={m.id} direction="row" spacing={1} alignItems="center">
            <Typography variant="body2" sx={{ flex: 1 }} noWrap>{m.user}</Typography>
            <Select size="small" value={m.role} onChange={(e) => set(m.id, e.target.value as Role)} sx={{ fontSize: 13, '& .MuiSelect-select': { py: 0.25 } }}>
              <MenuItem value="member">member</MenuItem>
              <MenuItem value="trusted">trusted</MenuItem>
              <MenuItem value="coordinator">coordinator</MenuItem>
              <MenuItem value="blocked">{t('blocked', '차단')}</MenuItem>
            </Select>
          </Stack>
        ))}
      </Stack>
      <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
        <TextField size="small" placeholder={t('username', '사용자명')} value={name} onChange={(e) => setName(e.target.value)} sx={{ flex: 1 }} />
        <Button size="small" disabled={!name.trim()} onClick={() => { set(name.trim(), 'member'); setName(''); }}>{t('Add', '추가')}</Button>
      </Stack>
      {msg && <Alert severity="error" sx={{ mt: 1 }}>{msg}</Alert>}
    </Paper>
  );
}
