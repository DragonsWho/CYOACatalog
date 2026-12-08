// Translation moderator: every desk game with its stage and the one next button. A finished
// translation goes Publish on the desk (hosted copy) → card prepared by the worker (tr_card) →
// moderator checks the card (title, description, tags, screenshot) → Add to queue (coordinator: also Publish now).

import { useCallback, useContext, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, Card, Chip, CircularProgress, FormControlLabel, LinearProgress, Stack, Switch, TextField, Typography,
} from '@mui/material';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { ApiError, ImportJob, ReleaseItem, Role, trApi } from './api';
import { timeAgo } from './cards';
import { useT } from './i18n';
import { loadTagDictionary } from '../../utils/tagDictionary';
import { AuthContext } from '../../pocketbase/pocketbase';

type Quota = Record<string, { left: number; per_day: number }>;

export function Tip({ id, children }: { id: string; children: React.ReactNode }) {
  const key = 'tr.modTips';
  const read = () => { try { return JSON.parse(localStorage.getItem(key) || '{}'); } catch { return {}; } };
  const [hidden, setHidden] = useState<Record<string, boolean>>(read);
  const t = useT();
  if (hidden[id] || hidden['*']) return null;
  const hide = (all: boolean) => {
    const next = { ...hidden, [all ? '*' : id]: true };
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* storage blocked */ }
    setHidden(next);
  };
  return (
    <Alert severity="info" variant="outlined" sx={{ mb: 1.5, '& .MuiAlert-message': { width: '100%' } }}>
      <Typography variant="body2" component="div">{children}</Typography>
      <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
        <Button size="small" onClick={() => hide(false)} sx={{ textTransform: 'none' }}>{t('Got it', '알겠어요')}</Button>
        <Button size="small" color="inherit" onClick={() => hide(true)} sx={{ textTransform: 'none' }}>{t('Hide all tips', '도움말 모두 숨기기')}</Button>
      </Stack>
    </Alert>
  );
}

function jobLine(j: ImportJob | null | undefined, t: (en: string, ko: string) => string) {
  if (!j) return null;
  const st = j.status === 'done' ? t('done', '완료') : j.status === 'failed' ? t('failed', '실패') : j.status === 'running' ? t('running…', '진행 중…') : t('waiting for the worker…', '대기 중…');
  return `${st} · ${timeAgo(j.finished || j.created)}${j.error ? ` · ${j.error}` : ''}`;
}

export default function ReleasePanel({ deskPath, role }: { deskPath: string; role: Role }) {
  const t = useT();
  const canNow = useCanPublishNow(role);
  const [items, setItems] = useState<ReleaseItem[] | null>(null);
  const [quota, setQuota] = useState<Quota>({});
  const [workers, setWorkers] = useState(1);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [filter, setFilter] = useState<'todo' | 'all'>('todo');

  const load = useCallback(async () => {
    try {
      const r = await trApi.release();
      setItems(r.items); setQuota(r.quota); setWorkers(r.workers_online);
    } catch (e) { setErr(e instanceof ApiError ? e.message : String(e)); }
  }, []);
  useEffect(() => { load(); const id = setInterval(() => { if (document.visibilityState === "visible") load(); }, 60000); return () => clearInterval(id); }, [load]);

  const act = async (f: () => Promise<unknown>, done: string) => {
    setMsg('');
    try { await f(); setMsg(done); load(); } catch (e) { setMsg(e instanceof ApiError ? e.message : String(e)); }
  };

  const stage = (it: ReleaseItem): number => {
    if (it.status === 'draft') return 0;
    if (it.status !== 'published') return 1;
    if (!it.game) return 2;
    return 3;
  };
  const shown = (items ?? []).filter((it) => filter === 'all' || stage(it) === 2 || (stage(it) === 1 && it.progress?.ready));
  const wishesLeft = quota['tr.wishes.run'];

  return (
    <Box>
      <Tip id="release-flow">
        {t('How a translation goes out: ', '번역 공개 순서: ')}
        <b>1.</b> {t('Proofreaders finish it (ready = enough "Finished the game").', '검수자들이 완료 (충분한 "Finished the game").')}{' '}
        <b>2.</b> {t('"Publish on the desk" puts the translated copy on our hosting.', '"Publish on the desk"로 번역본을 호스팅에 올립니다.')}{' '}
        <b>3.</b> {t('A worker prepares the catalogue card (a few minutes). Check the title, description, tags and screenshot – fix what is wrong.', '작업기가 카드를 준비합니다 (몇 분). 제목, 설명, 태그, 스크린샷을 확인하고 고치세요.')}{' '}
        <b>4.</b> {canNow
          ? t('"Publish now" shows it in the catalogue at once; "Add to queue" lets the timer publish it among other games.', '"Publish now"는 즉시 공개, "Add to queue"는 타이머가 순서대로 공개합니다.')
          : t('"Add to queue" sends it to the shared publication queue: the timer publishes games one by one, so it appears in the catalogue soon, just not at once.', '"Add to queue"는 공용 공개 대기열에 넣습니다. 타이머가 한 게임씩 공개하므로 곧 카탈로그에 나오지만 바로는 아닙니다.')}{' '}
        {t('Everything you press is logged and can be undone.', '모든 작업은 기록되며 되돌릴 수 있습니다.')}
      </Tip>
      {workers === 0 && <Alert severity="warning" sx={{ mb: 1 }}>{t('The worker machine is offline: jobs wait until it is back.', '작업기 오프라인: 돌아올 때까지 작업이 대기합니다.')}</Alert>}
      {err && <Alert severity="error" sx={{ mb: 1 }}>{err}</Alert>}
      {msg && <Alert severity="info" onClose={() => setMsg('')} sx={{ mb: 1 }}>{msg}</Alert>}
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }} flexWrap="wrap" useFlexGap>
        <Chip label={t('Needs you', '할 일')} color={filter === 'todo' ? 'primary' : 'default'} onClick={() => setFilter('todo')} />
        <Chip label={t('All games', '모든 게임')} color={filter === 'all' ? 'primary' : 'default'} onClick={() => setFilter('all')} />
        <Box sx={{ flex: 1 }} />
        {Object.entries(quota).map(([k, q]) => q.left >= 0 && (
          <Typography key={k} variant="caption" color="text.secondary">{k.replace('tr.', '').replace('.run', '')}: {q.left}/{q.per_day} {t('left today', '오늘 남음')}</Typography>
        ))}
      </Stack>
      {items === null && <CircularProgress size={24} />}
      {items && shown.length === 0 && <Typography color="text.secondary">{t('Nothing waits for a release right now.', '지금 공개할 게임이 없습니다.')}</Typography>}
      <Stack spacing={1.5}>
        {shown.map((it) => (
          <GameRow key={it.key} it={it} role={role} deskPath={deskPath} stage={stage(it)} wishesLeft={wishesLeft?.left ?? -1} act={act} reload={load} />
        ))}
      </Stack>
    </Box>
  );
}

function GameRow({ it, role, deskPath, stage, wishesLeft, act, reload }: {
  it: ReleaseItem; role: Role; deskPath: string; stage: number; wishesLeft: number;
  act: (f: () => Promise<unknown>, done: string) => Promise<void>; reload: () => void;
}) {
  const t = useT();
  const pr = it.progress;
  const pct = pr?.total ? Math.round((100 * (pr.total - pr.leftover)) / pr.total) : 0;
  const stages = [t('Draft', '초안'), t('Proofreading', '검수 중'), t('Card to check', '카드 확인'), t('In the catalogue', '카탈로그에 있음')];
  const blocked = it.minor_open > 0;
  return (
    <Card variant="outlined" sx={{ p: 1.5 }}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>{it.title}</Typography>
        <Chip size="small" label={stages[stage]} color={stage === 2 ? 'warning' : stage === 3 ? 'success' : 'default'} />
        <Typography variant="caption" color="text.secondary">{it.src_lang}→{it.dst_lang}</Typography>
        <Box sx={{ flex: 1 }} />
        <Button size="small" component={RouterLink} to={`${deskPath}/${it.key}`} endIcon={<OpenInNewIcon sx={{ fontSize: 14 }} />} sx={{ textTransform: 'none' }}>{t('Desk', '데스크')}</Button>
        {it.game && <Button size="small" href={`/game/${it.game}`} target="_blank" sx={{ textTransform: 'none' }}>{t('Card', '카드')}</Button>}
      </Stack>
      {pr && (
        <Typography variant="body2" color="text.secondary">
          {t('translated', '번역')} {pct}% · {t('open suggestions', '열린 제안')} {pr.open} · {t('signed', '완료 서명')} {pr.signoffs.length}/{pr.need_signoffs}{pr.ready ? ` · ${t('ready', '준비됨')}` : ''}
          {it.release?.at ? ` · ${t('released', '공개')} ${timeAgo(it.release.at)}` : ''}
        </Typography>
      )}
      {blocked && <Alert severity="warning" sx={{ mt: 1 }}>{t(`${it.minor_open} picture report(s) open – the coordinator has to close them before a release. You can attach a replacement picture on the desk.`, `그림 신고 ${it.minor_open}건 – 코디네이터가 닫아야 공개할 수 있습니다. 데스크에서 대체 그림을 첨부할 수 있어요.`)}</Alert>}

      <Stack direction="row" spacing={1} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
        {(stage === 0 || it.status === 'frozen') && (
          <Button size="small" variant="outlined" onClick={() => act(() => trApi.saveProject({ key: it.key, status: 'active' }), t('Opened for proofreading.', '검수가 열렸습니다.'))}>{t('Open for proofreading', '검수 열기')}</Button>
        )}
        {stage === 1 && (
          <>
            <Button size="small" variant="outlined" onClick={() => act(() => trApi.preview(it.key), t('Preview build started – the link shows up on the desk in a few minutes.', '미리보기 빌드 시작 – 몇 분 후 데스크에 링크가 표시됩니다.'))}>{t('Preview build', '미리보기 빌드')}</Button>
            <Button size="small" variant="contained" disabled={blocked} onClick={() => act(() => trApi.publish(it.key), t('Publishing to hosting. The card is prepared right after.', '호스팅에 공개 중. 이어서 카드가 준비됩니다.'))}>{t('Publish on the desk', '데스크에서 공개')}</Button>
          </>
        )}
        {stage >= 1 && (
          <Button size="small" variant="outlined" disabled={wishesLeft === 0} onClick={() => act(() => trApi.runWishes(it.key), t('Wishes sent to the AI – a pack of suggestions appears on the Wall in a few minutes.', 'AI에 요청 전송 – 몇 분 후 Wall에 제안 묶음이 나타납니다.'))}>
            {t('Run wishes', '요청 실행')}{wishesLeft >= 0 ? ` · ${wishesLeft}` : ''}
          </Button>
        )}
        {stage === 3 && (
          <Button size="small" color="warning" onClick={() => act(() => trApi.hideCard(it.key, true), t('Card hidden from the catalogue (the hosted copy stays). Undo: ask the coordinator or press Unhide on the card.', '카드를 숨겼습니다.'))}>{t('Hide card', '카드 숨기기')}</Button>
        )}
        {it.status !== 'archived' && stage !== 3 && (
          <Button size="small" color="inherit" onClick={() => act(() => trApi.saveProject({ key: it.key, status: 'archived' }), t('Hidden from the desk.', '데스크에서 숨겼습니다.'))}>{t('Hide from the desk', '데스크에서 숨기기')}</Button>
        )}
      </Stack>
      {(it.jobs.publish || it.jobs.card || it.jobs.wishes) && (
        <Box sx={{ mt: 0.5 }}>
          {it.jobs.publish && <Typography variant="caption" display="block" color="text.secondary">{t('Publish', '공개')}: {jobLine(it.jobs.publish, t)}</Typography>}
          {it.jobs.card && <Typography variant="caption" display="block" color="text.secondary">{t('Card', '카드')}: {jobLine(it.jobs.card, t)}</Typography>}
          {it.jobs.wishes && <Typography variant="caption" display="block" color="text.secondary">{t('Wishes', '요청')}: {jobLine(it.jobs.wishes, t)}</Typography>}
        </Box>
      )}
      {stage === 2 && <CardEditor it={it} role={role} act={act} reload={reload} />}
    </Card>
  );
}

// Publish now skips the shared queue: coordinator or the queue_publish grant (tr_card.go mirrors this).
function useCanPublishNow(role: Role) {
  const { hasModPerm } = useContext(AuthContext);
  return role === 'coordinator' || hasModPerm('queue_publish');
}

function CardEditor({ it, role, act, reload }: { it: ReleaseItem; role: Role; act: (f: () => Promise<unknown>, done: string) => Promise<void>; reload: () => void }) {
  const t = useT();
  const canNow = useCanPublishNow(role);
  const c = it.card;
  const [title, setTitle] = useState(c?.title ?? '');
  const [desc, setDesc] = useState(c?.description ?? '');
  const [tags, setTags] = useState<string[]>(c?.tags ?? []);
  const [nsfw, setNsfw] = useState(!!c?.nsfw);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [cover, setCover] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    setTitle(c?.title ?? ''); setDesc(c?.description ?? ''); setTags(c?.tags ?? []); setNsfw(!!c?.nsfw);
  }, [c?.id, c?.updated]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadTagDictionary().then((d) => setAllTags(d.tags.map((x) => x.name).sort())).catch(() => {}); }, []);
  useEffect(() => {
    if (!c?.has_image) { setCover(''); return; }
    let url = '';
    trApi.cardCover(it.key).then((b) => { url = URL.createObjectURL(b); setCover(url); }).catch(() => setCover(''));
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [it.key, c?.updated, c?.has_image]);

  if (!c) {
    const running = it.jobs.card && (it.jobs.card.status === 'queued' || it.jobs.card.status === 'running');
    return (
      <Box sx={{ mt: 1 }}>
        {running ? <LinearProgress sx={{ mb: 1 }} /> : null}
        <Typography variant="body2" color="text.secondary">
          {running ? t('The worker is preparing the card (description + screenshot)…', '작업기가 카드를 준비 중입니다…')
            : t('No card yet. Press "Prepare card" – the worker writes a description and takes a screenshot of the released copy.', '카드가 없습니다. "Prepare card"를 누르세요.')}
        </Typography>
        {it.jobs.card?.status === 'failed' && <Alert severity="warning" sx={{ py: 0, mt: 1, whiteSpace: 'pre-wrap' }}>{t('The worker could not make the card: ', '작업기가 카드를 만들지 못했습니다: ')}{(it.jobs.card.error || '').slice(0, 300)}</Alert>}
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
          {!running && <Button size="small" variant="contained" onClick={() => act(() => trApi.prepareCard(it.key), t('Card job started.', '카드 작업 시작.'))}>{t('Prepare card', '카드 준비')}</Button>}
          <Button size="small" variant="outlined" onClick={() => act(() => trApi.manualCard(it.key), t('Card made from the original – check the title, description, tags and screenshot.', '원본에서 카드를 만들었습니다 – 확인하세요.'))} sx={{ textTransform: 'none' }}>
            {t('Make the card myself (no worker)', '직접 카드 만들기 (작업기 없이)')}
          </Button>
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
          {t('"Make the card myself" takes the original game\'s card (its English description and screenshot), puts the translated copy and the desk title on it. Edit anything you like, upload a better screenshot, then publish.',
            '원본 카드(영어 설명, 스크린샷)에 번역본과 제목을 넣습니다. 고친 뒤 공개하세요.')}
        </Typography>
      </Box>
    );
  }
  const dirty = title !== c.title || desc !== c.description || nsfw !== c.nsfw || tags.join('|') !== c.tags.join('|');
  const save = async () => {
    setSaving(true); setErr('');
    try { await trApi.saveCard(it.key, { title, description: desc, tags, nsfw }); reload(); } catch (e) { setErr(e instanceof ApiError ? e.message : String(e)); }
    setSaving(false);
  };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    setErr('');
    try { await trApi.uploadCardCover(it.key, f); reload(); } catch (e) { setErr(e instanceof ApiError ? e.message : String(e)); }
  };
  const missing = !c.has_image || !c.description || c.tags.length === 0;
  const published = c.state === 'approved';
  const queuedMsg = t('The game is in the shared publication queue and will appear in the catalogue soon. Games go out one by one on a timer, so it is not instant – nothing else to do.',
    '게임이 공용 공개 대기열에 들어갔습니다. 곧 카탈로그에 나옵니다. 타이머가 한 게임씩 공개하므로 바로는 아닙니다 – 더 할 일은 없습니다.');
  return (
    <Box sx={{ mt: 1.5, p: 1.5, borderRadius: 1, bgcolor: 'action.hover' }}>
      <Tip id="card-check">
        {t('This is how the game will look in the catalogue. Read the description (it is written by an AI from the game text), check that the tags and the rating (SFW/NSFW) are right and that the screenshot shows the game, not a loading screen. Save your changes before publishing.', '카탈로그에 이렇게 보입니다. AI가 쓴 설명을 읽고, 태그와 등급(SFW/NSFW), 스크린샷을 확인하세요. 공개 전에 저장하세요.')}
      </Tip>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <Box sx={{ width: 180, flexShrink: 0 }}>
          {cover ? <Box component="img" src={cover} alt="screenshot" sx={{ width: 180, height: 240, objectFit: 'cover', objectPosition: 'top', borderRadius: 1, display: 'block' }} />
            : <Box sx={{ width: 180, height: 240, borderRadius: 1, border: '1px dashed', borderColor: 'divider', display: 'grid', placeItems: 'center' }}><Typography variant="caption">{t('no screenshot', '스크린샷 없음')}</Typography></Box>}
          <Stack spacing={0.5} sx={{ mt: 0.5 }}>
            <Button size="small" component="label" sx={{ textTransform: 'none' }}>{t('Upload a screenshot', '스크린샷 업로드')}<input hidden type="file" accept="image/webp,image/png,image/jpeg" onChange={(e) => upload(e.target.files?.[0])} /></Button>
            <Button size="small" onClick={() => act(() => trApi.prepareCard(it.key), t('Retaking: description and screenshot are made again (your edits are replaced).', '다시 만드는 중.'))} sx={{ textTransform: 'none' }}>{t('Redo description + screenshot', '설명+스크린샷 다시')}</Button>
            {c.hosted_url && <Button size="small" href={c.hosted_url} target="_blank" sx={{ textTransform: 'none' }}>{t('Play the release', '공개본 플레이')} ↗</Button>}
          </Stack>
        </Box>
        <Stack spacing={1.25} sx={{ flex: 1, minWidth: 0 }}>
          <TextField size="small" label={t('Title', '제목')} value={title} onChange={(e) => setTitle(e.target.value)} />
          <TextField size="small" label={t('Description', '설명')} value={desc} onChange={(e) => setDesc(e.target.value)} multiline minRows={4} maxRows={14} />
          <Autocomplete multiple size="small" options={allTags} value={tags} onChange={(_, v) => setTags(v)}
            renderInput={(p) => <TextField {...p} label={t('Tags', '태그')} />} />
          <FormControlLabel control={<Switch checked={nsfw} onChange={(e) => setNsfw(e.target.checked)} />} label="NSFW" />
          {err && <Alert severity="error">{err}</Alert>}
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button size="small" variant="outlined" disabled={!dirty || saving} onClick={save}>{t('Save changes', '변경 저장')}</Button>
            <Box sx={{ flex: 1 }} />
            {published ? (
              <Chip color="info" label={t('In the queue – the timer publishes it', '대기열에 있음')} />
            ) : (
              <Button size="small" variant={canNow ? 'outlined' : 'contained'} color={canNow ? 'primary' : 'success'} disabled={dirty || missing || it.minor_open > 0}
                onClick={() => act(() => trApi.publishCard(it.key, 'queue'), queuedMsg)}>{t('Add to queue', '대기열에 추가')}</Button>
            )}
            {canNow && (
              <Button size="small" variant="contained" color="success" disabled={dirty || missing || it.minor_open > 0} onClick={() => act(() => trApi.publishCard(it.key, 'now'), t('Published! The card is in the catalogue.', '공개되었습니다!'))}>{t('Publish now!', '지금 공개!')}</Button>
            )}
          </Stack>
          {published && <Alert severity="success" sx={{ py: 0 }}>{queuedMsg}</Alert>}
          {missing && <Typography variant="caption" color="warning.main">{t('A card needs a screenshot, a description and tags.', '스크린샷, 설명, 태그가 필요합니다.')}</Typography>}
          {dirty && <Typography variant="caption" color="text.secondary">{t('Save first, then publish.', '먼저 저장하세요.')}</Typography>}
          {c.error && <Typography variant="caption" color="error">{c.error}</Typography>}
        </Stack>
      </Stack>
    </Box>
  );
}
