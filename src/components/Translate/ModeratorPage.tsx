// Translation moderators (trusted proofreaders; /translate/mod): the weekly report in English and what
// waits for a decision, with the buttons a trusted member already has on the desk. The agent behind the
// report has no tools here: a moderator adds a note and asks for a rewritten report, and the coordinator
// sees both. Wishes, publishing and hiding games stay with the coordinator.

import { useCallback, useContext, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Container, IconButton, MenuItem, Select, Stack, TextField, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { ApiError, CoordDigest, CoordItem, CoordNote, CoordReport, Role, trApi } from './api';
import { timeAgo } from './cards';
import { Diff } from './diff';
import { readable } from './text';
import { DeskPathContext } from './deskContext';
import { Tab, Tabs } from '@mui/material';
import ReleasePanel, { Tip } from './ReleasePanel';
import NewGamesPanel from './NewGamesPanel';
import RequestsPanel from './RequestsPanel';
import { MembersPanel, UiToggle } from './TranslateHub';
import { UiLang, UiLangContext, initialUiLang, storeUiLang, useT } from './i18n';

const KIND: Record<string, string> = {
  minor_image: 'Picture: underage-looking character (blocks the release)',
  image_text: 'Untranslated text in a picture',
  layout: 'Broken layout',
  unmatched: 'A quick fix that matched no line',
  credits: 'A comment on the credits (original creator, names)',
};

type ModTab = 'new' | 'games' | 'requests' | 'people' | 'decisions';
const MOD_TABS: ModTab[] = ['new', 'games', 'requests', 'people', 'decisions'];

export default function ModeratorPage() {
  const [ui, setUi] = useState<UiLang>(initialUiLang);
  return (
    <UiLangContext.Provider value={ui}>
      <ModeratorPageInner ui={ui} setUi={(l) => { setUi(l); storeUiLang(l); }} />
    </UiLangContext.Provider>
  );
}

function ModeratorPageInner({ ui, setUi }: { ui: UiLang; setUi: (l: UiLang) => void }) {
  const t = useT();
  const [tab, setTab] = useState<ModTab>(() => {
    try { const v = localStorage.getItem('tr.modTab') as ModTab; return MOD_TABS.includes(v) ? v : 'new'; } catch { return 'new'; }
  });
  const pickTab = (v: ModTab) => { setTab(v); try { localStorage.setItem('tr.modTab', v); } catch { /* blocked */ } };
  const [prefill, setPrefill] = useState<{ url: string; lang: string; request?: string } | null>(null);
  const deskPath = useContext(DeskPathContext);
  const [role, setRole] = useState<Role | null>(null);
  const [rep, setRep] = useState<CoordReport | null>(null);
  const [notes, setNotes] = useState<CoordNote[]>([]);
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<{ id: string; at: string; title_en: string }[]>([]);
  const [d, setD] = useState<CoordDigest | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(async (id = '') => {
    try {
      const me = await trApi.me();
      setRole(me.role);
      if (me.role !== 'trusted' && me.role !== 'moderator' && me.role !== 'coordinator') return;
      const [r, l, dg] = await Promise.all([trApi.coordReport(id), trApi.coordReports(), trApi.coordDigest()]);
      setRep(r.report); setNotes(r.notes); setBusy(r.busy); setList(l.items); setD(dg);
    } catch (e) { setErr(e instanceof ApiError ? e.message : String(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const fail = (e: unknown) => setMsg(e instanceof ApiError ? e.message : String(e));
  const sendNote = async (andRun: boolean) => {
    try {
      if (note.trim()) await trApi.coordNote(note.trim(), rep?.id ?? '');
      setNote('');
      if (andRun) { await trApi.coordRunReport(); setMsg('The agent is rewriting the report with your notes – usually a few minutes.'); } else setMsg('Note saved. The coordinator sees it, and the next report answers it.');
      load(rep?.id);
    } catch (e) { fail(e); }
  };

  if (role && role !== 'trusted' && role !== 'moderator' && role !== 'coordinator') {
    return <Container maxWidth="md" sx={{ py: 3 }}><Alert severity="info">This page is for translation moderators (trusted proofreaders).</Alert></Container>;
  }
  const title = (k: string) => d?.titles?.[k] ?? k;
  const why = (id: string) => rep?.items?.[id]?.en;
  return (
    <Container maxWidth="md" sx={{ py: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <IconButton size="small" component={RouterLink} to={deskPath}><ArrowBackIcon fontSize="small" /></IconButton>
        <Typography variant="h5" sx={{ flex: 1 }}>{t('Translation moderation', '번역 관리')}</Typography>
        <UiToggle ui={ui} setUi={setUi} short />
        <Button size="small" component={RouterLink} to={`${deskPath}/all`} sx={{ textTransform: 'none' }}>{t('All suggestions', '모든 제안')}</Button>
      </Stack>
      {(role === 'moderator' || role === 'coordinator') && (
        <Tabs value={tab} onChange={(_, v) => pickTab(v)} sx={{ mb: 2 }} variant="scrollable">
          <Tab value="new" label={t('New games', '새 게임')} sx={{ textTransform: 'none' }} />
          <Tab value="games" label={t('Games & releases', '게임 · 공개')} sx={{ textTransform: 'none' }} />
          <Tab value="requests" label={t('Requests', '요청')} sx={{ textTransform: 'none' }} />
          <Tab value="people" label={t('People', '사람')} sx={{ textTransform: 'none' }} />
          <Tab value="decisions" label={t('Report & decisions', '보고서 · 결정')} sx={{ textTransform: 'none' }} />
        </Tabs>
      )}
      {(role === 'moderator' || role === 'coordinator') && tab === 'new' && <NewGamesPanel prefill={prefill} onPrefillUsed={() => setPrefill(null)} />}
      {(role === 'moderator' || role === 'coordinator') && tab === 'games' && <ReleasePanel deskPath={deskPath} role={role} />}
      {(role === 'moderator' || role === 'coordinator') && tab === 'requests' && (
        <Stack spacing={1}>
          <Tip id="requests">{t('Players suggest games here (the public page is /translate/requests). "Add as a new game" fills the form on the New games tab; the request is marked as taken when you add it.', '플레이어가 여기에 게임을 제안합니다 (공개 페이지: /translate/requests). "새 게임으로 추가"를 누르면 새 게임 탭의 양식이 채워지고, 추가하면 요청이 "진행 중"이 됩니다.')}</Tip>
          <Button size="small" component={RouterLink} to="/translate/requests" sx={{ alignSelf: 'flex-start', textTransform: 'none' }}>{t('Open the public page', '공개 페이지 열기')}</Button>
          <RequestsPanel showForm={false} onAdd={(r) => { setPrefill({ url: r.url, lang: r.src_lang || 'ko', request: r.id }); pickTab('new'); }} />
        </Stack>
      )}
      {(role === 'moderator' || role === 'coordinator') && tab === 'people' && (
        <Stack spacing={3}>
          <Tip id="people">{t('Trusted proofreaders apply and revert suggestions at once. Blocking someone shuts them out of the desk and notifies the coordinator.', '신뢰 검수자는 제안을 바로 적용/되돌릴 수 있습니다. 차단하면 코디네이터에게 알림이 갑니다.')}</Tip>
          <MembersPanel />
        </Stack>
      )}
      {(role === 'trusted' || tab === 'decisions') && (<>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Every Monday an AI agent reads the desk and writes this report: what happened, what waits for a decision and what it suggests.
        You can act on the items below, or leave a note – the agent answers it in the next report and the coordinator reads it too.
      </Typography>
      {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
      {msg && <Alert severity="info" onClose={() => setMsg('')} sx={{ mb: 2 }}>{msg}</Alert>}
      {role === null && <CircularProgress size={24} />}

      <Card variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography variant="h6" sx={{ flex: 1 }}>{rep?.title_en || 'Weekly report'}</Typography>
          {list.length > 1 && (
            <Select size="small" value={rep?.id ?? ''} onChange={(e) => load(e.target.value)}>
              {list.map((r) => <MenuItem key={r.id} value={r.id}>{r.at.slice(0, 10)}</MenuItem>)}
            </Select>
          )}
        </Stack>
        {rep ? (
          <>
            <Typography variant="caption" color="text.secondary">{timeAgo(rep.at)} ago{rep.by ? ' · on request' : ' · weekly'}</Typography>
            <Box sx={{ '& h1,& h2,& h3': { fontSize: 16, mt: 2, mb: 0.5 }, '& p': { my: 0.75 }, '& ul': { pl: 2.5, my: 0.5, listStyle: 'disc' }, '& li': { display: 'list-item' } }}>
              <ReactMarkdown>{rep.en}</ReactMarkdown>
            </Box>
          </>
        ) : <Typography color="text.secondary">No report yet – the first one comes on Monday.</Typography>}
        {notes.length > 0 && (
          <Box sx={{ mt: 1.5 }}>
            <Typography variant="subtitle2">Notes for the next report</Typography>
            {notes.map((n) => <Typography key={n.id} variant="body2" sx={{ mt: 0.5, whiteSpace: 'pre-wrap' }}><b>{n.author}</b> · {timeAgo(n.at)} ago: {n.text}</Typography>)}
          </Box>
        )}
        <TextField multiline minRows={2} fullWidth size="small" sx={{ mt: 1.5 }} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="Disagree with the agent? Something it missed? Write it here." />
        <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
          <Button size="small" variant="outlined" disabled={!note.trim()} onClick={() => sendNote(false)} sx={{ textTransform: 'none' }}>Add a note</Button>
          <Button size="small" variant="contained" disabled={busy} onClick={() => sendNote(true)} sx={{ textTransform: 'none' }}>
            {busy ? 'The agent is writing…' : 'Send to the agent – rewrite the report'}
          </Button>
        </Stack>
      </Card>

      {d && (
        <>
          <Group title="Reports from players" help="Fixed on the desk (open the line); then Resolve. Picture reports block the release." items={d.reports} render={(x) => (
            <ItemCard key={x.id} x={x} title={title(x.project)} why={why(x.id)} deskPath={deskPath} tag={KIND[x.kind ?? ''] ?? x.kind}
              actions={[['Resolve', () => trApi.commentAction(x.id, 'resolve')]]} onDone={() => load(rep?.id)} onError={fail} />
          )} />
          <Group title="Edits the weekly check held" help="Applied by votes in a released game; they stay out of the game until someone ships or reverts them." items={d.check} render={(x) => (
            <ItemCard key={x.id} x={x} title={title(x.project)} why={why(x.id)} deskPath={deskPath} diff={[x.prev ?? '', x.text]}
              tag={x.v === 'revert' ? 'check: revert' : 'check: unsure'} note={x.note}
              actions={[['Ship it', () => trApi.check(x.id, 'ok')], ['Revert', () => trApi.check(x.id, 'revert')]]} onDone={() => load(rep?.id)} onError={fail} />
          )} />
          <Group title="Forgotten suggestions" help="Waiting for votes for a week or more; the check's advice next to each." items={d.recs} render={(x) => (
            <ItemCard key={x.id} x={x} title={title(x.project)} why={why(x.id)} deskPath={deskPath} diff={[x.current ?? '', x.text]}
              tag={`check: ${x.rec}`} note={x.note}
              actions={[['Apply', () => trApi.editAction(x.id, 'apply')], ['Reject', () => trApi.editAction(x.id, 'reject')]]} onDone={() => load(rep?.id)} onError={fail} />
          )} />
          <Group title={role === 'trusted' ? 'Wishes (the coordinator decides)' : 'Wishes'} help={role === 'trusted' ? 'Game-wide requests. Add a note above if you have an opinion.' : 'Game-wide requests. Accept the good ones, then press "Run wishes" on the game (Games tab): the AI turns accepted wishes into a pack of suggestions you apply or reject on the Wall.'} items={d.wishes} render={(x) => (
            <ItemCard key={x.id} x={x} title={title(x.project)} why={why(x.id)} deskPath={deskPath} tag={`👍${x.up ?? 0} 👎${x.down ?? 0}`}
              actions={role === 'trusted' ? [] : [
                ['Accept', () => trApi.wishDecide(x.id, 'accepted')],
                ['Decline', () => { const why = window.prompt('Why? (the author sees it)') ?? ''; return why.trim() ? trApi.wishDecide(x.id, 'declined', why.trim()) : Promise.reject(new Error('A reason is needed to decline')); }],
              ]} onDone={() => load(rep?.id)} onError={fail} />
          )} />
        </>
      )}
      </>)}
    </Container>
  );
}

function Group({ title, help, items, render }: { title: string; help: string; items: CoordItem[]; render: (x: CoordItem) => JSX.Element }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 10);
  return (
    <Box sx={{ mb: 2.5 }}>
      <Stack direction="row" spacing={1} alignItems="center"><Typography variant="h6">{title}</Typography><Chip size="small" label={items.length} color={items.length ? 'warning' : 'default'} /></Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{help}</Typography>
      {items.length === 0 ? <Typography variant="body2" color="text.secondary">Nothing waits.</Typography> : <Stack spacing={1}>{shown.map(render)}</Stack>}
      {items.length > shown.length && <Button size="small" onClick={() => setAll(true)} sx={{ mt: 1, textTransform: 'none' }}>Show all {items.length}</Button>}
    </Box>
  );
}

function ItemCard({ x, title, why, deskPath, tag, diff, note, actions, onDone, onError }: {
  x: CoordItem; title: string; why?: string; deskPath: string; tag?: string; diff?: [string, string]; note?: string;
  actions: [string, () => Promise<unknown>][]; onDone: () => void; onError: (e: unknown) => void;
}) {
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try { await f(); onDone(); } catch (e) { onError(e); setBusy(false); }
  };
  return (
    <Card variant="outlined" sx={{ p: 1.25, opacity: busy ? 0.6 : 1 }}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 0.5 }}>
        <Typography variant="subtitle2">{title}</Typography>
        {tag && <Chip size="small" variant="outlined" label={tag} />}
        <Typography variant="caption" color="text.secondary">{x.author}{x.created ? ` · ${timeAgo(x.created)}` : ''}</Typography>
      </Stack>
      {x.src && <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{readable(x.src).slice(0, 400)}</Typography>}
      {diff ? <Diff before={diff[0]} after={diff[1]} /> : <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{x.text}</Typography>}
      {note && <Typography variant="caption" sx={{ display: 'block', color: 'info.light', mt: 0.5 }}>Check: {note}</Typography>}
      {why && <Typography variant="caption" sx={{ display: 'block', color: 'secondary.light', mt: 0.5 }}>Agent: {why}</Typography>}
      <Stack direction="row" spacing={1} sx={{ mt: 0.75 }} flexWrap="wrap" useFlexGap>
        {actions.map(([label, f]) => <Button key={label} size="small" variant="outlined" disabled={busy} onClick={() => run(f)} sx={{ textTransform: 'none' }}>{label}</Button>)}
        <Button size="small" component={RouterLink} to={`${deskPath}/${x.project}${x.u ? `?u=${encodeURIComponent(x.u)}` : ''}`} endIcon={<OpenInNewIcon sx={{ fontSize: 14 }} />} sx={{ textTransform: 'none' }}>Open on the desk</Button>
      </Stack>
    </Card>
  );
}
