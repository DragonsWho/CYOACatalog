// Coordinator's page of the translation desk (/translate/coord; in the lab /translate-lab/coord).
// Coordinators only (the server checks each action anyway). One place for everything a coordinator does: each game's way from import to
// a published variant with what blocks it and the next step as a button, decisions waiting across all
// games (wishes, picture reports, quick fixes that found nothing), adding games, links to the agent
// console (inside WireGuard only: the site never runs anything on the home server), the team, and the
// whole procedure as a checklist.

import { ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, Container, Divider, IconButton, LinearProgress, Paper, Stack, Tab, Tabs,
  TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import RefreshIcon from '@mui/icons-material/Refresh';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { ApiError, Comment, HomeAlert, ImportJob, ProjectMeta, trApi } from './api';
import { timeAgo } from './cards';
import HomeAlerts from './HomeAlerts';
import ImportPanel from './ImportPanel';
import { MembersPanel } from './TranslateHub';
import { KIND_ICON, LlmIcon } from './icons';
import { LANG_LABEL, useT } from './i18n';
import { DeskPathContext } from './lab/flags';

type TabId = 'games' | 'inbox' | 'add' | 'agent' | 'team' | 'guide';

// A game's place on the way: import → machine translation checked → proofreading → ready → published
type Stage = 'importing' | 'check' | 'proofreading' | 'ready' | 'published' | 'archived';
const STAGES: Stage[] = ['importing', 'check', 'proofreading', 'ready', 'published'];

interface Inbox { wishes: Comment[]; problems: Comment[] }
type Row = { p: ProjectMeta; stage: Stage; inbox?: Inbox };

function stageOf(p: ProjectMeta): Stage {
  if (p.status === 'archived') return 'archived';
  if (p.status === 'published') return 'published';
  if (!p.source_file || !p.base_file) return 'importing';
  if (p.status === 'draft') return 'check';
  return p.progress?.ready ? 'ready' : 'proofreading';
}

// 1 line, 2 lines
const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;

const open = (r: { items: { type?: string; resolved?: boolean }[] }) => r.items.filter((i) => i.type === 'comment' && !i.resolved) as Comment[];

export default function CoordinatorPage() {
  const t = useT();
  const deskPath = useContext(DeskPathContext);
  const [tab, setTab] = useState<TabId>('games');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<HomeAlert[]>([]);

  const load = useCallback(async () => {
    setErr(null);
    try {
      const me = await trApi.me();
      setRole(me.role);
      setAlerts(me.alerts ?? []);
      if (me.role !== 'coordinator') return;
      const { items } = await trApi.projects();
      const base = items.map((p) => ({ p, stage: stageOf(p) }));
      setRows(base);
      // decisions of the games still being worked on, one game at a time is fine: a handful of games
      const live = base.filter((r) => r.stage === 'proofreading' || r.stage === 'ready' || r.stage === 'check');
      const withInbox = await Promise.all(live.map(async (r) => {
        const [w, pr] = await Promise.all([trApi.wall(r.p.key, { kind: 'wish' }), trApi.wall(r.p.key, { kind: 'problems' })]).catch(() => [{ items: [] }, { items: [] }]);
        return { ...r, inbox: { wishes: open(w), problems: open(pr) } };
      }));
      const byKey = new Map(withInbox.map((r) => [r.p.key, r]));
      setRows(base.map((r) => byKey.get(r.p.key) ?? r));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const ask = (key: string, text: string) => { window.open(consoleUrl(key, text), '_blank', 'noopener'); };
  const inboxN = (rows ?? []).reduce((n, r) => n + (r.inbox ? r.inbox.wishes.filter((w) => !w.status).length + r.inbox.problems.length : 0), 0);

  if (role !== null && role !== 'coordinator') {
    return (
      <Container maxWidth="sm" sx={{ py: 4 }}>
        <Alert severity="info" action={<Button component={RouterLink} to={deskPath} size="small">{t('All games', '모든 게임')}</Button>}>
          {t('This page is for the desk coordinator.', '이 페이지는 코디네이터 전용이에요.')}
        </Alert>
      </Container>
    );
  }
  return (
    <Container maxWidth="lg" sx={{ py: 2, px: { xs: 1.5, sm: 2 } }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <IconButton size="small" component={RouterLink} to={deskPath} aria-label={t('All games', '모든 게임')}><ArrowBackIcon fontSize="small" /></IconButton>
        <Typography variant="h6" sx={{ flex: 1 }}>{t('Coordinator', '코디네이터')}</Typography>
        <Tooltip title={t('Reload', '새로고침')}><IconButton size="small" onClick={load}><RefreshIcon fontSize="small" /></IconButton></Tooltip>
      </Stack>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile
        sx={{ mb: 1.5, borderBottom: 1, borderColor: 'divider', '& .MuiTab-root': { textTransform: 'none', minHeight: 44, minWidth: 0, px: 1.5 } }}>
        <Tab value="games" label={t('Games', '게임')} />
        <Tab value="inbox" label={inboxN ? `${t('To decide', '결정할 일')} · ${inboxN}` : t('To decide', '결정할 일')} />
        <Tab value="add" label={t('Add a game', '게임 추가')} />
        <Tab value="agent" label={t('Agent', '에이전트')} />
        <Tab value="team" label={t('Team', '팀')} />
        <Tab value="guide" label={t('How to', '방법')} />
      </Tabs>
      <HomeAlerts alerts={alerts} />
      {err && <Alert severity="error" sx={{ mb: 1 }}>{err}</Alert>}
      {tab === 'games' && (rows ? <Games rows={rows} onChanged={load} ask={ask} /> : <CircularProgress size={22} />)}
      {tab === 'inbox' && (rows ? <InboxTab rows={rows} onChanged={load} /> : <CircularProgress size={22} />)}
      {tab === 'add' && <AddTab rows={rows ?? []} onImported={load} />}
      {tab === 'agent' && <AgentTab />}
      {tab === 'team' && <MembersPanel />}
      {tab === 'guide' && <Guide go={setTab} />}
    </Container>
  );
}

// ---- Games: one card per game, its stage, blockers and the next step ----

function useStageLabel() {
  const t = useT();
  return (s: Stage) => ({
    importing: t('Importing', '가져오는 중'), check: t('Check the machine translation', '기계 번역 확인'),
    proofreading: t('Proofreading', '검수 중'), ready: t('Ready to publish', '게시 준비됨'),
    published: t('Published', '게시됨'), archived: t('Archived', '보관됨'),
  })[s];
}

function Games({ rows, onChanged, ask }: { rows: Row[]; onChanged: () => void; ask: (key: string, text: string) => void }) {
  const t = useT();
  const label = useStageLabel();
  const [showDone, setShowDone] = useState(false);
  const counts = useMemo(() => STAGES.map((s) => [s, rows.filter((r) => r.stage === s).length] as const), [rows]);
  const order = (s: Stage) => ['ready', 'check', 'proofreading', 'importing', 'published', 'archived'].indexOf(s);
  const shown = rows.filter((r) => showDone || (r.stage !== 'published' && r.stage !== 'archived'))
    .sort((a, b) => order(a.stage) - order(b.stage) || (a.p.updated < b.p.updated ? 1 : -1));
  return (
    <>
      <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" sx={{ mb: 1.5 }}>
        {counts.map(([s, n]) => <Chip key={s} size="small" label={`${label(s)} ${n}`} variant={n ? 'filled' : 'outlined'} />)}
        <Box sx={{ flex: 1 }} />
        <Button size="small" onClick={() => setShowDone((v) => !v)} sx={{ textTransform: 'none' }}>
          {showDone ? t('Hide published', '게시된 것 숨기기') : t('Show published too', '게시된 것도 보기')}
        </Button>
      </Stack>
      {!shown.length && <Typography color="text.secondary">{t('Nothing in work. Add a game.', '진행 중인 게임이 없어요. 게임을 추가하세요.')}</Typography>}
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' } }}>
        {shown.map((r) => <GameCard key={r.p.key} r={r} onChanged={onChanged} ask={ask} />)}
      </Box>
    </>
  );
}

interface Check { ok: boolean; text: string; act?: ReactNode }

function GameCard({ r, onChanged, ask }: { r: Row; onChanged: () => void; ask: (key: string, text: string) => void }) {
  const t = useT();
  const label = useStageLabel();
  const deskPath = useContext(DeskPathContext);
  const { p, stage, inbox } = r;
  const pr = p.progress;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ sev: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [job, setJob] = useState<ImportJob | null>(null);

  const save = async (patch: Partial<ProjectMeta>, done: string) => {
    setBusy(true);
    try { await trApi.saveProject({ key: p.key, ...patch }); setMsg({ sev: 'success', text: done }); onChanged(); }
    catch (e) { setMsg({ sev: 'error', text: e instanceof ApiError ? e.message : String(e) }); }
    finally { setBusy(false); }
  };
  const inWeek = () => new Date(Date.now() + 7 * 864e5).toISOString().replace('T', ' ').slice(0, 19);
  const publish = async () => {
    setBusy(true);
    try {
      const res = await trApi.publish(p.key);
      setJob(res.job);
      if (!res.workers_online) setMsg({ sev: 'info', text: t('No worker online – the job waits in the queue.', '워커 없음 – 작업이 대기열에서 기다립니다.') });
    } catch (e) { setMsg({ sev: 'error', text: e instanceof ApiError ? e.message : String(e) }); } finally { setBusy(false); }
  };
  useEffect(() => {
    if (!job || job.status === 'done' || job.status === 'failed' || job.status === 'cancelled') return undefined;
    const h = setInterval(() => trApi.job(job.id).then(setJob).catch(() => {}), 3000);
    return () => clearInterval(h);
  }, [job]);

  const waiting = inbox?.wishes.filter((w) => !w.status).length ?? 0;
  const accepted = inbox?.wishes.filter((w) => w.status === 'accepted').length ?? 0;
  const minors = inbox?.problems.filter((c) => c.kind === 'minor_image').length ?? 0;
  const otherProblems = (inbox?.problems.length ?? 0) - minors;
  const agentBtn = (text: string, task: string) => (
    <Button size="small" startIcon={<LlmIcon fontSize="inherit" />} onClick={() => ask(p.key, task)} sx={{ textTransform: 'none', py: 0 }}>{text}</Button>
  );

  // What has to be true before the next step, the stage's own list
  const checks: Check[] = [];
  if (pr && stage !== 'importing') {
    checks.push({
      ok: pr.leftover === 0, text: pr.leftover ? t(`${n(pr.leftover, 'line', 'lines')} still in the original language`, `원문 그대로인 줄 ${pr.leftover}개`) : t('No lines left in the original language', '원문 그대로인 줄 없음'),
      act: pr.leftover ? agentBtn(t('Translate them', '번역하기'), `Translate the ${pr.leftover} lines that are still in the original language and put them on the desk as suggestions.`) : undefined,
    });
  }
  if (stage === 'check') {
    checks.push({ ok: false, text: t('Play it once: text in pictures, cut options, minors in pictures', '한 번 플레이: 그림 속 글자, 잘린 선택지, 미성년자 그림'),
      act: <Button size="small" component={RouterLink} to={`${deskPath}/${p.key}`} sx={{ textTransform: 'none', py: 0 }}>{t('Open the desk', '작업대 열기')}</Button> });
  }
  if (stage === 'proofreading' && p.deadline && p.deadline < new Date().toISOString().replace('T', ' ')) {
    checks.push({ ok: false, text: t(`Deadline passed on ${p.deadline.slice(0, 10)}`, `마감 지남: ${p.deadline.slice(0, 10)}`) });
  }
  if (stage === 'proofreading' || stage === 'ready') {
    if (pr) {
      checks.push({ ok: pr.disputed === 0, text: pr.disputed ? t(`${n(pr.disputed, 'disputed line', 'disputed lines')}`, `논쟁 중인 줄 ${pr.disputed}개`) : t('No disputed lines', '논쟁 중인 줄 없음') });
      checks.push({ ok: pr.signoffs.length >= pr.need_signoffs, text: t(`Sign-offs ${pr.signoffs.length} of ${pr.need_signoffs}`, `서명 ${pr.signoffs.length}/${pr.need_signoffs}`) });
    }
    if (waiting) checks.push({ ok: false, text: t(`${n(waiting, 'wish waits', 'wishes wait')} for your decision`, `결정을 기다리는 요청 ${waiting}개`) });
    if (accepted) checks.push({ ok: false, text: t(`${n(accepted, 'accepted wish', 'accepted wishes')}: run the AI pass`, `수락된 요청 ${accepted}개: AI 실행`),
      act: agentBtn(t('Run it', '실행'), 'Run the AI pass over the accepted wishes (desk.py wishes) and tell me what it made.') });
    if (minors) checks.push({ ok: false, text: t(`${n(minors, 'minor-in-picture report', 'minor-in-picture reports')}`, `미성년자 그림 신고 ${minors}개`) });
    if (otherProblems) checks.push({ ok: false, text: t(`${n(otherProblems, 'other open problem', 'other open problems')}`, `기타 열린 문제 ${otherProblems}개`) });
  }

  let next: ReactNode = null;
  if (stage === 'importing') next = <Typography variant="caption" color="text.secondary">{t('The home worker is extracting and translating – see "Add a game".', '홈 워커가 추출·번역 중 – "게임 추가" 참고.')}</Typography>;
  if (stage === 'check') next = <Button size="small" variant="contained" disabled={busy} onClick={() => save({ status: 'active', deadline: inWeek() }, t('Open for proofreading, deadline in a week', '검수 시작, 마감 일주일 후'))}>{t('Open for proofreading', '검수 시작')}</Button>;
  if (stage === 'proofreading') next = <Button size="small" variant="outlined" disabled={busy} onClick={() => save({ deadline: inWeek() }, t('Deadline moved', '마감 연장'))}>{t('+1 week', '+1주')}</Button>;
  if (stage === 'ready') {
    next = p.kind === 'icc'
      ? <Button size="small" variant="contained" color="success" disabled={busy || job?.status === 'queued' || job?.status === 'running'} onClick={publish}>{t('Publish', '게시')}</Button>
      : agentBtn(t('Publish (static: ask the agent)', '게시 (정적: 에이전트에게)'), 'Publish this static translation.');
  }
  if (stage === 'published') next = <Button size="small" variant="outlined" color="inherit" disabled={busy} onClick={() => save({ status: 'archived' }, t('Archived', '보관됨'))}>{t('Archive', '보관')}</Button>;

  const stepIdx = STAGES.indexOf(stage);
  return (
    <Paper variant="outlined" data-coord-game={p.key} sx={{ p: 1.5, display: 'flex', flexDirection: 'column', gap: 1 }}>
      <Stack direction="row" spacing={1} alignItems="flex-start">
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700, lineHeight: 1.3 }} noWrap title={p.title}>{p.title || p.key}</Typography>
          <Typography variant="caption" color="text.secondary">
            {LANG_LABEL[p.src_lang] ?? p.src_lang} → {LANG_LABEL[p.dst_lang] ?? p.dst_lang} · {p.kind} · {p.key}
            {p.deadline && stage === 'proofreading' ? ` · ${t('deadline', '마감')} ${p.deadline.slice(0, 10)}` : ''}
          </Typography>
        </Box>
        <Tooltip title={t('Open the desk', '작업대 열기')}>
          <IconButton size="small" component={RouterLink} to={`${deskPath}/${p.key}`}><OpenInNewIcon fontSize="small" /></IconButton>
        </Tooltip>
      </Stack>
      {/* the way, step by step */}
      <Stack direction="row" spacing={0.5}>
        {STAGES.map((s, i) => (
          <Tooltip key={s} title={label(s)}>
            <Box sx={{
              flex: 1, height: 6, borderRadius: 3,
              bgcolor: (th) => (i < stepIdx ? alpha(th.palette.success.main, 0.7) : i === stepIdx ? th.palette.warning.main : alpha(th.palette.text.primary, 0.12)),
            }} />
          </Tooltip>
        ))}
      </Stack>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>{label(stage)}</Typography>
      {pr && stage !== 'importing' && (
        <Box>
          <LinearProgress variant="determinate" value={pr.total ? (100 * pr.seen1) / pr.total : 0} sx={{ height: 4, borderRadius: 2 }} />
          <Typography variant="caption" color="text.secondary">
            {t(`read ${pr.seen1} of ${pr.total} · edited ${pr.edited} · ${pr.open} waiting for votes · ${pr.readers} readers`,
              `읽음 ${pr.seen1}/${pr.total} · 수정 ${pr.edited} · 투표 대기 ${pr.open} · 독자 ${pr.readers}`)}
          </Typography>
        </Box>
      )}
      {!!checks.length && (
        <Stack spacing={0.25}>
          {checks.map((c, i) => (
            <Stack key={i} direction="row" spacing={0.75} alignItems="center" sx={{ minHeight: 26 }}>
              <Box component="span" sx={{ width: 16, textAlign: 'center', color: c.ok ? 'success.main' : 'warning.main', fontWeight: 700 }}>{c.ok ? '✓' : '•'}</Box>
              <Typography variant="body2" sx={{ flex: 1 }}>{c.text}</Typography>
              {c.act}
            </Stack>
          ))}
        </Stack>
      )}
      {job && (
        <Alert severity={job.status === 'failed' ? 'error' : job.status === 'done' ? 'success' : 'info'} sx={{ py: 0 }}>
          {t('Publish', '게시')}: {job.status}{job.progress ? ` – ${job.progress}` : ''}{job.error ? ` – ${job.error}` : ''}{job.result?.url ? ` – ${job.result.url}` : ''}
        </Alert>
      )}
      {msg && <Alert severity={msg.sev} onClose={() => setMsg(null)} sx={{ py: 0 }}>{msg.text}</Alert>}
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 'auto' }}>
        {next}
        <Box sx={{ flex: 1 }} />
        {stage !== 'importing' && stage !== 'archived' && agentBtn(t('Ask the agent', '에이전트에게'), '')}
      </Stack>
    </Paper>
  );
}

// ---- To decide: wishes and reports of every game in one list ----

function InboxTab({ rows, onChanged }: { rows: Row[]; onChanged: () => void }) {
  const t = useT();
  const deskPath = useContext(DeskPathContext);
  const games = rows.filter((r) => r.inbox && (r.inbox.wishes.length || r.inbox.problems.length));
  if (!games.length) return <Typography color="text.secondary">{t('Nothing waits for you.', '기다리는 일이 없어요.')}</Typography>;
  return (
    <Stack spacing={2}>
      {games.map(({ p, inbox }) => (
        <Paper key={p.key} variant="outlined" sx={{ p: 1.5 }}>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700, flex: 1 }} noWrap>{p.title || p.key}</Typography>
            <Button size="small" component={RouterLink} to={`${deskPath}/${p.key}`} sx={{ textTransform: 'none' }}>{t('Open the desk', '작업대 열기')}</Button>
          </Stack>
          <Stack spacing={1} divider={<Divider flexItem />}>
            {inbox!.wishes.map((w) => <WishDecision key={w.id} c={w} onChanged={onChanged} />)}
            {inbox!.problems.map((c) => <Problem key={c.id} c={c} gameKey={p.key} onChanged={onChanged} />)}
          </Stack>
        </Paper>
      ))}
    </Stack>
  );
}

function WishDecision({ c, onChanged }: { c: Comment; onChanged: () => void }) {
  const t = useT();
  const [why, setWhy] = useState('');
  const [declining, setDeclining] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const act = async (status: '' | 'accepted' | 'declined' | 'done', note = '') => {
    setBusy(true);
    try { await trApi.wishDecide(c.id, status, note); onChanged(); } catch (e) { setErr(e instanceof ApiError ? e.message : String(e)); } finally { setBusy(false); }
  };
  return (
    <Box data-coord-wish>
      <Stack direction="row" spacing={0.75} alignItems="center">
        <KIND_ICON.wish sx={{ fontSize: 16, color: 'warning.main' }} />
        <Typography variant="caption" sx={{ fontWeight: 700 }}>{c.author || 'coordinator'}</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>{timeAgo(c.created)}</Typography>
        <Chip size="small" label={`+${c.up ?? 0} / −${c.down ?? 0}`} sx={{ height: 20, fontSize: 11 }} />
        <Chip size="small" variant="outlined" label={c.status === 'accepted' ? t('accepted', '수락됨') : t('waiting', '대기')} sx={{ height: 20, fontSize: 11 }} />
      </Stack>
      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', mt: 0.5 }}>{c.text}</Typography>
      <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }} useFlexGap flexWrap="wrap">
        {!c.status && <Button size="small" color="info" disabled={busy} onClick={() => act('accepted')}>{t('Accept', '수락')}</Button>}
        {c.status === 'accepted' && <Button size="small" color="success" disabled={busy} onClick={() => act('done')}>{t('Mark done', '완료로 표시')}</Button>}
        {c.status === 'accepted' && <Button size="small" color="inherit" disabled={busy} onClick={() => act('')}>{t('Back to waiting', '대기로 되돌리기')}</Button>}
        <Button size="small" color="error" disabled={busy} onClick={() => setDeclining((v) => !v)}>{t('Decline…', '거절…')}</Button>
      </Stack>
      {declining && (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
          <TextField size="small" fullWidth autoFocus value={why} onChange={(e) => setWhy(e.target.value)} placeholder={t('Why? Everyone will see it', '이유는? 모두에게 보여요')} inputProps={{ maxLength: 2000 }} />
          <Button size="small" variant="contained" color="error" disabled={busy || !why.trim()} onClick={() => act('declined', why.trim())}>{t('Decline', '거절')}</Button>
        </Stack>
      )}
      {err && <Alert severity="error" sx={{ mt: 0.5, py: 0 }}>{err}</Alert>}
    </Box>
  );
}

const PROBLEM_LABEL: Record<string, [string, string]> = {
  image_text: ['text in a picture', '그림 속 글자'], layout: ['broken layout', '깨진 레이아웃'],
  unmatched: ['quick fix: text not found', '빠른 수정: 못 찾음'], minor_image: ['minor in a picture', '미성년자 그림'],
};

function Problem({ c, gameKey, onChanged }: { c: Comment; gameKey: string; onChanged: () => void }) {
  const t = useT();
  const deskPath = useContext(DeskPathContext);
  const Icon = KIND_ICON[c.kind] ?? KIND_ICON.comment;
  const [en, ko] = PROBLEM_LABEL[c.kind] ?? [c.kind, c.kind];
  const done = async () => { try { await trApi.commentAction(c.id, 'resolve'); onChanged(); } catch { /* shown on reload */ } };
  return (
    <Box>
      <Stack direction="row" spacing={0.75} alignItems="center">
        <Icon sx={{ fontSize: 16 }} />
        <Typography variant="caption" sx={{ fontWeight: 700 }}>{t(en, ko)}</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>{c.author || 'coordinator'} · {timeAgo(c.created)}</Typography>
      </Stack>
      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', mt: 0.25 }}>
        {c.kind === 'minor_image' || c.kind === 'image_text' ? c.text.replace(/tr-img:\S+/g, t('[picture attached]', '[그림 첨부]')) : c.text}
      </Typography>
      <Stack direction="row" spacing={0.5} sx={{ mt: 0.25 }}>
        {/* pictures are decided next to the game: the report opens the line there */}
        <Button size="small" component={RouterLink} to={`${deskPath}/${gameKey}`} sx={{ textTransform: 'none' }}>{t('Open in the desk', '작업대에서 열기')}</Button>
        {c.kind !== 'minor_image' && <Button size="small" color="inherit" onClick={done}>{t('Mark done', '처리됨')}</Button>}
      </Stack>
    </Box>
  );
}

// ---- Add a game: the real import form with what to look at first ----

function AddTab({ rows, onImported }: { rows: Row[]; onImported: () => void }) {
  const t = useT();
  const [link, setLink] = useState('');
  const hit = useMemo(() => {
    const l = link.trim().toLowerCase().replace(/\/+$/, '');
    if (l.length < 8) return [];
    return rows.filter((r) => [r.p.play_url, r.p.game, r.p.key].some((v) => v && (l.includes(v.toLowerCase().replace(/\/+$/, '')) || v.toLowerCase().includes(l))));
  }, [link, rows]);
  return (
    <Stack spacing={1.5}>
      <Paper variant="outlined" sx={{ p: 1.5 }}>
        <Typography variant="subtitle2" sx={{ mb: 0.75 }}>{t('1. Is it already here?', '1. 이미 있나요?')}</Typography>
        <TextField size="small" fullWidth label={t('Game link (card or hosting)', '게임 링크 (카드 또는 호스팅)')} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://cyoa.cafe/game/…" />
        {link.trim().length >= 8 && (hit.length
          ? <Alert severity="warning" sx={{ mt: 1 }}>{t('Already on the desk:', '이미 작업대에 있어요:')} {hit.map((r) => `${r.p.title || r.p.key} (${r.p.src_lang}→${r.p.dst_lang}, ${r.p.status})`).join(', ')}</Alert>
          : <Alert severity="success" sx={{ mt: 1 }}>{t('Not on the desk yet.', '아직 작업대에 없어요.')}</Alert>)}
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>
          {t('Also check the card: if the game already has this language (a translation in the catalogue), do not translate it again.',
            '카드도 확인하세요: 이미 이 언어 번역이 카탈로그에 있으면 다시 번역하지 마세요.')}
        </Typography>
      </Paper>
      <Box>
        <Typography variant="subtitle2" sx={{ mb: 0.75 }}>{t('2. Put it on the desk', '2. 작업대에 올리기')}</Typography>
        <ImportPanel onImported={onImported} />
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>
          {t('The home worker finds project.json on hosting, cuts it into lines and machine-translates them (a few minutes). The game then shows up under Games as "Check the machine translation".',
            '홈 워커가 호스팅에서 project.json을 찾아 줄로 나누고 기계 번역해요 (몇 분). 그다음 "게임"에 "기계 번역 확인"으로 나타나요.')}
        </Typography>
      </Box>
    </Stack>
  );
}

// ---- Agent: lives inside WireGuard (CYOA Harvester/tools/agent_console), the site only links to it ----

// The console listens only on these WireGuard addresses; from anywhere else the links do not open.
const CONSOLES: [string, string][] = [['Fold', 'http://172.16.0.5:7700/'], ['laptop (backup)', 'http://172.16.0.2:7700/']];

// A console link with the game and the task filled in (nothing runs until it is sent there)
function consoleUrl(key = '', text = ''): string {
  const q = new URLSearchParams();
  if (key) q.set('key', key);
  if (text) q.set('text', text);
  return `${CONSOLES[0][1]}${q.toString() ? `?${q}` : ''}`;
}

function AgentTab() {
  const t = useT();
  return (
    <Paper variant="outlined" sx={{ p: 1.5 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <LlmIcon fontSize="small" />
        <Typography variant="subtitle2">{t('Agent console', '에이전트 콘솔')}</Typography>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.25 }}>
        {t('The agent (Claude on the home server: tasks in words, desk scripts as buttons, model and usage, restarts, terminal) is not reachable from the site. Its console opens only over WireGuard.',
          '에이전트(홈 서버의 Claude: 말로 작업, 스크립트 버튼, 모델과 사용량, 재시작, 터미널)는 사이트에서 접근할 수 없어요. 콘솔은 WireGuard로만 열려요.')}
      </Typography>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
        {CONSOLES.map(([name, url]) => (
          <Button key={url} variant="outlined" href={url} target="_blank" rel="noopener" endIcon={<OpenInNewIcon fontSize="inherit" />} sx={{ textTransform: 'none' }}>{name}</Button>
        ))}
      </Stack>
    </Paper>
  );
}

// ---- How to: the whole procedure, each step with where it is done ----

function Guide({ go }: { go: (t: TabId) => void }) {
  const t = useT();
  const steps: [string, string, ReactNode][] = [
    [t('Pick a game', '게임 고르기'), t('Not translated into this language yet (look at the card). Repeat translations of games already in the catalogue are not needed.', '아직 이 언어로 번역 안 된 게임 (카드 확인). 이미 카탈로그에 있는 게임의 재번역은 필요 없어요.'), null],
    [t('Put it on the desk', '작업대에 올리기'), t('Card link + languages. The home worker extracts the lines and machine-translates them.', '카드 링크 + 언어. 홈 워커가 줄을 뽑아 기계 번역해요.'), <Button key="a" size="small" onClick={() => go('add')}>{t('Add a game', '게임 추가')}</Button>],
    [t('Check the machine translation', '기계 번역 확인'), t('Play it once on the desk: lines left in the original, text in pictures, cut options, minors in pictures. The agent can translate leftovers and take a cover.', '작업대에서 한 번 플레이: 원문 그대로인 줄, 그림 속 글자, 잘린 선택지, 미성년자 그림. 에이전트가 남은 줄 번역과 표지 촬영을 할 수 있어요.'), <Button key="g" size="small" onClick={() => go('games')}>{t('Games', '게임')}</Button>],
    [t('Open for proofreading', '검수 시작'), t('One button: status active, deadline in a week. Proofreaders suggest and vote; +3 goes into the game.', '버튼 하나: 상태 active, 마감 일주일. 검수자가 제안하고 투표, +3이면 게임에 반영.'), <Button key="g2" size="small" onClick={() => go('games')}>{t('Games', '게임')}</Button>],
    [t('Decide what people ask for', '요청 결정'), t('Wishes: accept or decline with a reason. Accepted ones go to the AI pass (agent), its fixes are voted on like any suggestion. Picture reports are decided in the desk next to the game.', '요청: 수락하거나 이유와 함께 거절. 수락된 것은 AI 실행(에이전트)으로, 수정안은 일반 제안처럼 투표. 그림 신고는 작업대에서 게임 옆에서 결정.'), <Button key="i" size="small" onClick={() => go('inbox')}>{t('To decide', '결정할 일')}</Button>],
    [t('Ready', '준비'), t('3 sign-offs ("Finished the game"), nothing disputed, nothing left in the original language.', '서명 3개("게임을 끝냈어요"), 논쟁 없음, 원문 그대로인 줄 없음.'), null],
    [t('Publish', '게시'), t('Interactive games: one button, the worker builds the translated copy, hosts it as <game>-<lang> and adds the language to the card. Static games: ask the agent.', '인터랙티브: 버튼 하나, 워커가 번역본을 만들어 <게임>-<언어>로 호스팅하고 카드에 언어를 추가. 정적 게임: 에이전트에게.'), <Button key="g3" size="small" onClick={() => go('games')}>{t('Games', '게임')}</Button>],
    [t('After', '이후'), t('The original got a new version: ask the agent to catch up (resync), then a short proofreading round and publish again (it replaces the copy).', '원작 새 버전: 에이전트에게 따라잡기(resync) 요청, 짧은 검수 후 다시 게시 (사본 교체).'), <Button key="ag" size="small" onClick={() => go('agent')}>{t('Agent', '에이전트')}</Button>],
  ];
  return (
    <Stack spacing={1}>
      {steps.map(([title, body, act], i) => (
        <Paper key={i} variant="outlined" sx={{ p: 1.25, display: 'flex', gap: 1.25, alignItems: 'flex-start' }}>
          <Box sx={{ width: 26, height: 26, flexShrink: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: 'warning.main', color: 'warning.contrastText', fontWeight: 700, fontSize: 14 }}>{i + 1}</Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="subtitle2">{title}</Typography>
            <Typography variant="body2" color="text.secondary">{body}</Typography>
          </Box>
          {act}
        </Paper>
      ))}
    </Stack>
  );
}
