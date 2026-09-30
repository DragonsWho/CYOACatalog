// Translation desk hub (/translate): this week's games with progress, leaderboard, how it works.
// Access: open. Signed-out visitors read and play (guest); any signed-in user suggests and votes.

import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Card, CardActionArea, CardContent, Chip, CircularProgress, Container, LinearProgress,
  MenuItem, Paper, Select, Stack, Tab, Tabs, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import TranslateIcon from '@mui/icons-material/Translate';
import LanguageIcon from '@mui/icons-material/Language';
import EmojiEventsOutlinedIcon from '@mui/icons-material/EmojiEventsOutlined';
import { AuthContext } from '../../pocketbase/pocketbase';
import { ApiError, LeaderRow, ProjectMeta, Role, trApi } from './api';
import { LANG_LABEL, UiLang, UiLangContext, initialUiLang, storeUiLang, useT } from './i18n';
import HowItWorks from './HowItWorks';
import ImportPanel from './ImportPanel';
import { badgesFor, deadlineLeft, weekStart } from './progress';
import { BADGE_ICON, DeadlineIcon, DisputedIcon, EditedIcon, IconChip, OpenSuggestionsIcon, SignoffIcon } from './icons';

export default function TranslateHub() {
  const [ui, setUi] = useState<UiLang>(initialUiLang);
  return (
    <UiLangContext.Provider value={ui}>
      <HubBody ui={ui} setUi={(l) => { setUi(l); storeUiLang(l); }} />
    </UiLangContext.Provider>
  );
}

// Interface language (not the game's): the globe keeps it apart from the game's language toggle.
export function UiToggle({ ui, setUi }: { ui: UiLang; setUi: (l: UiLang) => void }) {
  return (
    <Tooltip title={ui === 'ko' ? '화면 언어' : 'Interface language'}>
      <Stack direction="row" alignItems="center" spacing={0.5}>
        <LanguageIcon fontSize="small" sx={{ color: 'text.secondary' }} />
        <ToggleButtonGroup size="small" exclusive value={ui} onChange={(_, v) => v && setUi(v)}>
          <ToggleButton value="en" sx={{ px: 1, py: 0.25 }}>English</ToggleButton>
          <ToggleButton value="ko" sx={{ px: 1, py: 0.25 }}>한국어</ToggleButton>
        </ToggleButtonGroup>
      </Stack>
    </Tooltip>
  );
}

function HubBody({ ui, setUi }: { ui: UiLang; setUi: (l: UiLang) => void }) {
  const t = useT();
  const { signedIn } = useContext(AuthContext);
  const [role, setRole] = useState<Role | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [projects, setProjects] = useState<ProjectMeta[] | null>(null);

  const load = useCallback(async () => {
    setErr(null);
    try {
      setRole((await trApi.me()).role);
      setProjects((await trApi.projects()).items);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e));
      setRole('');
    }
  }, []);

  useEffect(() => { load(); }, [signedIn, load]);

  const reloadProjects = useCallback(() => { trApi.projects().then((r) => setProjects(r.items)).catch(() => {}); }, []);

  const active = useMemo(() => (projects ?? []).filter((p) => p.status === 'active' || p.status === 'draft'), [projects]);
  const done = useMemo(() => (projects ?? []).filter((p) => p.status === 'frozen' || p.status === 'published'), [projects]);

  return (
    <Container maxWidth="lg" sx={{ py: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 2 }}>
        <TranslateIcon color="primary" />
        <Typography variant="h5" sx={{ flex: 1 }}>{t('Translation desk', '번역 검수실')}</Typography>
        <UiToggle ui={ui} setUi={setUi} />
      </Stack>

      {!signedIn && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {t('Anyone can read and play here. Sign in (top right) to suggest fixes, vote and comment.',
            '누구나 읽고 플레이할 수 있어요. 수정 제안·투표·댓글은 로그인 후 가능합니다 (오른쪽 위).')}
        </Alert>
      )}
      {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
      {role === null && !err && <CircularProgress size={28} />}

      {role && (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 340px' }, gap: 2, alignItems: 'start' }}>
          <Box>
            <Typography variant="h6" sx={{ mb: 1 }}>{t('Games this week', '이번 주 게임')}</Typography>
            {projects === null && <CircularProgress size={24} />}
            {projects && active.length === 0 && (
              <Typography color="text.secondary">{t('No games on the desk right now.', '지금은 검수할 게임이 없습니다.')}</Typography>
            )}
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
              {active.map((p) => <ProjectCard key={p.key} p={p} />)}
            </Box>
            {done.length > 0 && (
              <>
                <Typography variant="h6" sx={{ mt: 3, mb: 1 }}>{t('Finished', '완료')}</Typography>
                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
                  {done.map((p) => <ProjectCard key={p.key} p={p} />)}
                </Box>
              </>
            )}
            <Box sx={{ mt: 3 }}><HowItWorks /></Box>
          </Box>
          <Stack spacing={2}>
            {role === 'coordinator' && <ImportPanel onImported={reloadProjects} />}
            <Leaderboard />
            {role === 'coordinator' && <MembersPanel />}
          </Stack>
        </Box>
      )}
    </Container>
  );
}

function ProjectCard({ p }: { p: ProjectMeta }) {
  const t = useT();
  const pr = p.progress;
  const left = deadlineLeft(p.deadline);
  const pct = (n: number) => (pr && pr.total ? Math.round((n / pr.total) * 100) : 0);
  return (
    <Card variant="outlined">
      <CardActionArea component={RouterLink} to={`/translate/${p.key}`}>
        <CardContent>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700, flex: 1 }} noWrap>{p.title}</Typography>
            <Chip size="small" label={`${LANG_LABEL[p.src_lang] ?? p.src_lang} → ${LANG_LABEL[p.dst_lang] ?? p.dst_lang}`} />
            {p.status !== 'active' && <Chip size="small" color={p.status === 'published' ? 'success' : 'default'} label={p.status} />}
          </Stack>
          {pr && (
            <Stack spacing={0.75}>
              <Bar label={t('Read by someone', '누군가 읽음')} value={pct(pr.seen1)} />
              <Bar label={t('Read by two', '두 명이 읽음')} value={pct(pr.seen2)} />
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                <Tooltip title={t('Sign-offs: "I played it through"', '서명: "끝까지 해 봤어요"')}>
                  <Chip size="small" color={pr.signoffs.length >= pr.need_signoffs ? 'success' : 'default'}
                    icon={<SignoffIcon sx={{ fontSize: 16 }} />} label={`${pr.signoffs.length}/${pr.need_signoffs}`} />
                </Tooltip>
                <Tooltip title={t('Lines changed by proofreaders', '검수자가 수정한 줄')}><IconChip icon={EditedIcon} label={pr.edited} /></Tooltip>
                {pr.open > 0 && <Tooltip title={t('Open suggestions', '진행 중 제안')}><IconChip icon={OpenSuggestionsIcon} label={pr.open} /></Tooltip>}
                {pr.disputed > 0 && <Tooltip title={t('Disputed lines', '논쟁 중인 줄')}><IconChip icon={DisputedIcon} color="warning" label={pr.disputed} /></Tooltip>}
                {pr.leftover > 0 && <Chip size="small" color="error" variant="outlined" label={`${t('untranslated', '미번역')} ${pr.leftover}`} />}
                {pr.ready && <Chip size="small" color="success" label={t('Ready!', '완료!')} />}
              </Stack>
            </Stack>
          )}
          {left && <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 1, color: 'text.secondary' }}><DeadlineIcon sx={{ fontSize: 14 }} /><Typography variant="caption">{left}</Typography></Stack>}
        </CardContent>
      </CardActionArea>
    </Card>
  );
}

function Bar({ label, value }: { label: string; value: number }) {
  return (
    <Box>
      <Stack direction="row" justifyContent="space-between">
        <Typography variant="caption" color="text.secondary">{label}</Typography>
        <Typography variant="caption">{value}%</Typography>
      </Stack>
      <LinearProgress variant="determinate" value={value} sx={{ height: 6, borderRadius: 3 }} />
    </Box>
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
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="fullWidth" sx={{ minHeight: 32, '& .MuiTab-root': { minHeight: 32, py: 0 } }}>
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

function MembersPanel() {
  const t = useT();
  const [items, setItems] = useState<{ id: string; user: string; role: Role; joined: string }[]>([]);
  const [name, setName] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => trApi.members().then((r) => setItems(r.items)).catch(() => {});
  useEffect(() => { load(); }, []);
  const set = async (user: string, role: Role) => {
    try { await trApi.setRole(user, role); setMsg(null); load(); } catch (e) { setMsg(String((e as Error).message)); }
  };
  return (
    <Paper variant="outlined" sx={{ p: 1.5 }}>
      <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('Team', '팀')} ({items.length})</Typography>
      <Stack spacing={0.5}>
        {items.map((m) => (
          <Stack key={m.id} direction="row" spacing={1} alignItems="center">
            <Typography variant="body2" sx={{ flex: 1 }} noWrap>{m.user}</Typography>
            <Select size="small" value={m.role} onChange={(e) => set(m.id, e.target.value as Role)} sx={{ fontSize: 13, '& .MuiSelect-select': { py: 0.25 } }}>
              <MenuItem value="member">member</MenuItem>
              <MenuItem value="trusted">trusted</MenuItem>
              <MenuItem value="coordinator">coordinator</MenuItem>
              <MenuItem value="">{t('remove', '제거')}</MenuItem>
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
