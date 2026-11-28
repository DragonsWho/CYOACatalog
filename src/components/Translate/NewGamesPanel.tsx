// Moderator: new games for the desk (/translate/mod, tab New games; tr_intake.go).
// Paste a link → the home worker hosts the game, writes its card (waits in review) and takes the text.
// Then translate: outside model (download prompt + parts, upload the answers – a script checks them),
// the agent (one game a day) or, for the coordinator, cheap machine translation. Preview, then put it
// on the desk for proofreading.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Card, Checkbox, Chip, CircularProgress, Collapse, FormControlLabel, LinearProgress, Link, MenuItem, Stack,
  TextField, Typography,
} from '@mui/material';
import AddLinkIcon from '@mui/icons-material/AddLink';
import DownloadIcon from '@mui/icons-material/Download';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import SmartToyIcon from '@mui/icons-material/SmartToy';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { ApiError, ApplyReport, ImportJob, IntakeItem, LaneItem, Role, trApi } from './api';
import { timeAgo } from './cards';
import { LANG_LABEL, useT } from './i18n';
import { Tip } from './ReleasePanel';

const LANGS = ['ko', 'ja', 'zh', 'en', 'ru'];
const POLL_MS = 5000;
const AI_STUDIO = 'https://aistudio.google.com/';

type Quota = Record<string, { left: number; per_day: number }>;

const active = (j?: ImportJob | null) => !!j && (j.status === 'draft' || j.status === 'queued' || j.status === 'running');

function saveBlob(b: Blob, name: string) {
  const url = URL.createObjectURL(b);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export default function NewGamesPanel({ prefill, onPrefillUsed }: { prefill?: { url: string; lang: string; request?: string } | null; onPrefillUsed?: () => void }) {
  const t = useT();
  const [items, setItems] = useState<IntakeItem[] | null>(null);
  const [quota, setQuota] = useState<Quota>({});
  const [role, setRole] = useState<Role | null>(null);
  const [online, setOnline] = useState(0);
  const [err, setErr] = useState('');

  const load = useCallback(() => {
    trApi.intake().then((r) => { setItems(r.items); setQuota(r.quota); setRole(r.role); setOnline(r.workers_online); setErr(''); })
      .catch((e) => setErr(e instanceof ApiError ? e.message : String(e)));
  }, []);
  useEffect(() => { load(); }, [load]);
  const live = (items ?? []).some((it) => (it.jobs ?? []).some(active));
  useEffect(() => {
    const iv = window.setInterval(load, live ? POLL_MS : POLL_MS * 6);
    return () => window.clearInterval(iv);
  }, [live, load]);

  const left = (a: string) => quota[a]?.left ?? -1;
  const [lanePick, setLanePick] = useState<{ url: string; lang: string } | null>(null);
  const usedPrefill = useCallback(() => { setLanePick(null); onPrefillUsed?.(); }, [onPrefillUsed]);

  return (
    <Stack spacing={2}>
      <AddForm role={role} online={online} importsLeft={left('tr.import')} onAdded={load} prefill={lanePick ?? prefill} onPrefillUsed={usedPrefill} />
      <LaneList onTake={(it) => { setLanePick({ url: it.hosted_url, lang: it.lang || 'ko' }); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />
      <Tip id="newgames">{t(
        'How it works: 1) paste a link – the home worker downloads the game, writes the description and tags, takes a screenshot and puts a card in the review queue (3–15 minutes). 2) Translate it: free with Google AI Studio (download the text, upload the answers – a script checks them), or ask the agent (one game a day). 3) Build a preview and play it. 4) "Put on the desk" opens it for proofreading.',
        '사용 방법: 1) 링크를 붙여 넣으면 홈 워커가 게임을 내려받고 설명·태그·스크린샷을 만든 뒤 검토 대기열에 카드를 올립니다 (3–15분). 2) 번역: Google AI Studio로 무료 (텍스트를 내려받고 답을 올리면 스크립트가 검사), 또는 에이전트에게 요청 (하루 1개). 3) 미리보기를 만들어 플레이해 보세요. 4) "Put on the desk"를 누르면 검수가 시작됩니다.')}</Tip>
      {err && <Alert severity="error">{err}</Alert>}
      {items === null && !err && <CircularProgress size={24} />}
      {items && items.length === 0 && <Typography color="text.secondary">{t('No new games in the works.', '작업 중인 새 게임이 없습니다.')}</Typography>}
      {(items ?? []).map((it) => (
        <GameCard key={it.project.key} it={it} role={role} agentLeft={left('tr.agent.translate')} agentPerDay={quota['tr.agent.translate']?.per_day ?? 1} onChanged={load} />
      ))}
    </Stack>
  );
}

// Non-English games the pipeline found: they skip the general review queue and wait here. "Take"
// pastes our hosted copy into the form above (no second download).
function LaneList({ onTake }: { onTake: (it: LaneItem) => void }) {
  const t = useT();
  const [items, setItems] = useState<LaneItem[] | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => { trApi.lane().then((r) => setItems(r.items)).catch(() => setItems([])); }, []);
  useEffect(() => { load(); }, [load]);
  const back = (id: string) => { trApi.laneReturn(id).then(load).catch(() => {}); };
  if (!items || items.length === 0) return null;
  return (
    <Card variant="outlined" sx={{ p: 1.5 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <Typography variant="subtitle2" sx={{ flex: 1 }}>
          {t(`From the pipeline: ${items.length} non-English games wait for translation`, `파이프라인에서: 번역을 기다리는 영어 외 게임 ${items.length}개`)}
        </Typography>
        <Button size="small" onClick={() => setOpen(!open)}>{open ? t('Hide', '숨기기') : t('Show', '보기')}</Button>
      </Stack>
      <Collapse in={open}>
        <Stack spacing={0.5} sx={{ mt: 1 }}>
          {items.map((it) => (
            <Stack key={it.id} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <Chip size="small" label={(it.lang || '?').toUpperCase()} />
              <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>
                {it.hosted_url ? <Link href={it.hosted_url} target="_blank" rel="noopener noreferrer">{it.title || it.id}</Link> : (it.title || it.id)}
                {it.author ? ` – ${it.author}` : ''}
              </Typography>
              {it.kind === 'img' && <Chip size="small" variant="outlined" label={t('static', '이미지')} />}
              <Button size="small" variant="outlined" disabled={!it.hosted_url} onClick={() => onTake(it)}>{t('Take', '가져오기')}</Button>
              <Button size="small" color="inherit" title={t('Not for the desk: back to the general review queue', '데스크용 아님: 일반 검토 대기열로 돌려보내기')} onClick={() => back(it.id)}>{t('Not for the desk', '데스크용 아님')}</Button>
            </Stack>
          ))}
        </Stack>
      </Collapse>
    </Card>
  );
}

function AddForm({ role, online, importsLeft, onAdded, prefill, onPrefillUsed }: {
  role: Role | null; online: number; importsLeft: number; onAdded: () => void;
  prefill?: { url: string; lang: string; request?: string } | null; onPrefillUsed?: () => void;
}) {
  const t = useT();
  const [link, setLink] = useState('');
  const [src, setSrc] = useState('ko');
  const [dst, setDst] = useState('en');
  const [more, setMore] = useState(false);
  const [title, setTitle] = useState('');
  const [machine, setMachine] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [request, setRequest] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!prefill) return;
    setLink(prefill.url);
    if (prefill.lang && LANGS.includes(prefill.lang)) setSrc(prefill.lang);
    setRequest(prefill.request ?? '');
    onPrefillUsed?.();
    inputRef.current?.focus();
  }, [prefill, onPrefillUsed]);

  const submit = async () => {
    setBusy(true); setErr(''); setOk('');
    try {
      const f = new FormData();
      f.set('game', link.trim());
      f.set('src', src);
      f.set('dst', dst);
      if (title.trim()) f.set('title', title.trim());
      if (machine) f.set('translate', 'openrouter');
      const r = await trApi.importGame(f);
      if (request) await trApi.requestAction(request, 'take', '', r.project.key).catch(() => {});
      setLink(''); setTitle(''); setRequest('');
      setOk(r.workers_online
        ? t('Added. The home worker is on it – the card below fills in by itself.', '추가했습니다. 홈 워커가 처리 중이에요 – 아래 카드가 자동으로 채워집니다.')
        : t('Added, but the home worker is offline – it starts when the worker is back.', '추가했지만 홈 워커가 꺼져 있어요 – 워커가 돌아오면 시작됩니다.'));
      onAdded();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card variant="outlined" sx={{ p: 2, borderColor: 'primary.main', borderWidth: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
        <AddLinkIcon color="primary" />
        <Typography variant="h6" sx={{ flex: 1 }}>{t('Add a game to translate', '번역할 게임 추가')}</Typography>
        <Chip size="small" variant="outlined" color={online ? 'success' : 'default'} label={online ? t('worker online', '워커 연결됨') : t('worker offline', '워커 꺼짐')} />
      </Stack>
      <Stack spacing={1.25}>
        <TextField inputRef={inputRef} fullWidth label={t('Link to the game', '게임 링크')} placeholder="https://….neocities.org/…  ·  https://cyoa.cafe/game/…"
          value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && link.trim() && !busy) submit(); }} />
        {request && <Typography variant="caption" color="info.main">{t('From a player request – it is marked as taken when you add the game.', '플레이어 요청에서 가져옴 – 추가하면 요청이 "진행 중"으로 표시됩니다.')}</Typography>}
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <TextField size="small" select label={t('Game language', '게임 언어')} value={src} onChange={(e) => setSrc(e.target.value)} sx={{ width: 130 }}>
            {LANGS.map((l) => <MenuItem key={l} value={l}>{LANG_LABEL[l] ?? l}</MenuItem>)}
          </TextField>
          <TextField size="small" select label={t('Translate to', '번역 언어')} value={dst} onChange={(e) => setDst(e.target.value)} sx={{ width: 130 }}>
            {LANGS.map((l) => <MenuItem key={l} value={l}>{LANG_LABEL[l] ?? l}</MenuItem>)}
          </TextField>
          <Button variant="contained" size="large" disabled={busy || !link.trim() || importsLeft === 0} onClick={submit} startIcon={busy ? <CircularProgress size={18} /> : <AddLinkIcon />}>
            {t('Add game', '게임 추가')}
          </Button>
          {importsLeft >= 0 && <Typography variant="caption" color="text.secondary">{t(`${importsLeft} left today`, `오늘 ${importsLeft}개 남음`)}</Typography>}
          <Button size="small" color="inherit" onClick={() => setMore(!more)} sx={{ textTransform: 'none' }}>{more ? t('Fewer options', '옵션 닫기') : t('More options', '옵션 더 보기')}</Button>
        </Stack>
        <Collapse in={more}>
          <Stack spacing={1}>
            <TextField size="small" label={t('Title (optional – taken from the game)', '제목 (선택 – 게임에서 가져옴)')} value={title} onChange={(e) => setTitle(e.target.value)} />
            {role === 'coordinator' && (
              <FormControlLabel control={<Checkbox size="small" checked={machine} onChange={(e) => setMachine(e.target.checked)} />}
                label={<Typography variant="body2">Machine-translate right away (OpenRouter, cheap; coordinator only)</Typography>} />
            )}
          </Stack>
        </Collapse>
        {err && <Alert severity="error" sx={{ py: 0 }}>{err}</Alert>}
        {ok && <Alert severity="success" sx={{ py: 0 }} onClose={() => setOk('')}>{ok}</Alert>}
        <Typography variant="caption" color="text.secondary">
          {t('Any link works: the game\'s own site, or a card already in our catalogue. Duplicates are checked before anything goes to hosting.',
            '어떤 링크든 됩니다: 게임 사이트 또는 이미 카탈로그에 있는 카드. 호스팅 전에 중복을 검사합니다.')}
        </Typography>
      </Stack>
    </Card>
  );
}

function GameCard({ it, role, agentLeft, agentPerDay, onChanged }: { it: IntakeItem; role: Role | null; agentLeft: number; agentPerDay: number; onChanged: () => void }) {
  const t = useT();
  const p = it.project;
  const jobs = it.jobs ?? [];
  const imp = jobs.find((j) => j.kind === 'tr_import' && j.payload?.translate !== 'claude' && j.payload?.translate !== 'openrouter') ?? jobs.find((j) => j.kind === 'tr_import');
  const agent = jobs.find((j) => j.kind === 'tr_import' && j !== imp && (j.payload?.translate === 'claude' || j.payload?.translate === 'openrouter'));
  const ingest = jobs.find((j) => j.kind === 'tr_import' && j.payload?.ingest_url);
  const apply = jobs.find((j) => j.kind === 'tr_apply');
  const preview = jobs.find((j) => j.kind === 'tr_publish' && j.payload?.preview);
  const busy = jobs.some((j) => (j.kind === 'tr_import' || j.kind === 'tr_apply') && active(j));
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [working, setWorking] = useState(false);
  const [paste, setPaste] = useState(false);
  const [pasted, setPasted] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const units = it.units ?? 0;
  const done = it.translated ?? 0;
  const pct = units ? Math.round((done * 100) / units) : 0;
  const hasText = !!p.source_file && (it.ai_parts?.length ?? 0) > 0;

  const run = async (f: () => Promise<unknown>, okMsg = '') => {
    setWorking(true); setErr(''); setMsg('');
    try { await f(); if (okMsg) setMsg(okMsg); onChanged(); } catch (e) { setErr(e instanceof ApiError ? e.message : String(e)); } finally { setWorking(false); }
  };
  const download = (name: string) => run(async () => saveBlob(await trApi.aiFile(p.key, name), name === 'all.zip' ? `${p.key}-text.zip` : `${p.key}-${name}`));
  const upload = (files: File[]) => run(() => trApi.uploadTranslation(p.key, files),
    t('Uploaded – the script is checking it (a minute or two).', '올렸습니다 – 스크립트가 검사 중입니다 (1–2분).'));
  const sendPasted = () => {
    const f = new File([pasted], `answer-${Date.now()}.json`, { type: 'application/json' });
    setPasted(''); setPaste(false);
    upload([f]);
  };

  return (
    <Card variant="outlined" sx={{ p: 1.5, opacity: working ? 0.7 : 1 }}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Typography variant="subtitle1" sx={{ fontWeight: 600, flex: 1, minWidth: 0 }} noWrap>{p.title || p.key}</Typography>
        <Chip size="small" label={`${LANG_LABEL[p.src_lang] ?? p.src_lang} → ${LANG_LABEL[p.dst_lang] ?? p.dst_lang}`} />
        <Typography variant="caption" color="text.secondary">{timeAgo(p.updated)}</Typography>
      </Stack>

      {/* 1. Download, card, text */}
      <Step n={1} title={t('Game, card and text', '게임 · 카드 · 텍스트')} state={!imp ? 'wait' : active(imp) ? 'run' : imp.status === 'failed' ? 'bad' : hasText ? 'ok' : 'wait'}>
        {imp && active(imp) && (<><LinearProgress sx={{ my: 0.5, height: 3 }} /><Typography variant="caption" color="text.secondary" sx={{ display: 'block' }} noWrap>{imp.progress || t('waiting for the home worker…', '홈 워커 대기 중…')}</Typography></>)}
        {imp?.status === 'failed' && <Alert severity="error" sx={{ py: 0, my: 0.5, whiteSpace: 'pre-wrap' }}>{imp.error}</Alert>}
        {imp?.status === 'failed' && (imp.payload?.ingest_url || p.play_url) && (
          <Button size="small" variant="outlined" disabled={working || busy} sx={{ textTransform: 'none', mb: 0.5 }}
            onClick={() => run(() => {
              const f = new FormData();
              f.set('game', imp.payload?.ingest_url || p.play_url);
              f.set('src', p.src_lang); f.set('dst', p.dst_lang);
              f.set('key', p.key); if (p.title) f.set('title', p.title);
              return trApi.importGame(f);
            }, t('Trying again – the home worker picks it up in a minute.', '다시 시도합니다 – 홈 워커가 곧 처리합니다.'))}>
            {t('Try again', '다시 시도')}
          </Button>
        )}
        {ingest?.status === 'done' && ingest.result?.needs_screenshot && (
          <Alert severity="warning" sx={{ py: 0, my: 0.5 }}>
            {t('The worker could not take a screenshot – the card has a temporary cover. Make one in ', '워커가 스크린샷을 찍지 못해 임시 표지가 들어갔습니다. ')}
            <Link component={RouterLink} to={`/moderator/screenshots${p.play_url ? `?url=${encodeURIComponent(p.play_url)}` : ''}`} target="_blank">Screenshot studio</Link>
            {t(' and upload it as the cover when you release the translation (Games & releases).', '에서 만든 뒤, 번역을 공개할 때 표지로 올려 주세요 (Games & releases).')}
          </Alert>
        )}
        {p.play_url && (
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
            <Button size="small" href={p.play_url} target="_blank" rel="noreferrer" endIcon={<OpenInNewIcon sx={{ fontSize: 14 }} />} sx={{ textTransform: 'none' }}>{t('Our copy of the game', '우리 사본')}</Button>
            {ingest?.payload?.ingest_url && <Button size="small" color="inherit" href={ingest.payload.ingest_url} target="_blank" rel="noreferrer" sx={{ textTransform: 'none' }}>{t('Original', '원본')}</Button>}
            {ingest?.result?.card_state && <Chip size="small" variant="outlined" label={t(`card: ${ingest.result.card_state.replace('_', ' ')}`, `카드: ${ingest.result.card_state.replace('_', ' ')}`)} />}
          </Stack>
        )}
      </Step>

      {/* 2. Translation */}
      <Step n={2} title={t('Translation', '번역')} state={!hasText ? 'wait' : busy ? 'run' : pct >= 95 ? 'ok' : 'todo'}>
        {hasText && (
          <>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ my: 0.5 }}>
              <LinearProgress variant="determinate" value={pct} sx={{ flex: 1, height: 6, borderRadius: 3 }} />
              <Typography variant="caption">{done}/{units} {t('lines', '줄')}</Typography>
            </Stack>
            <Typography variant="body2" sx={{ mt: 1, fontWeight: 600 }}>{t('Free: Google AI Studio', '무료: Google AI Studio')}</Typography>
            <Typography variant="caption" color="text.secondary" component="div">
              {t('Open ', '')}<Link href={AI_STUDIO} target="_blank" rel="noreferrer">aistudio.google.com</Link>
              {t(', pick Gemini Flash, paste the prompt, attach part 1 and run; save the answer and upload it here. Then the next part. NSFW games will not be translated there (the model refuses) – for SFW games it is fine. Use the agent for NSFW.',
                '에서 Gemini Flash를 고르고 프롬프트를 붙여 넣은 뒤 1부를 첨부해 실행하세요. 답을 저장해 여기에 올리고 다음 부분으로. NSFW 게임은 거기서 번역되지 않습니다 (모델이 거부) – SFW 게임에는 괜찮아요. NSFW는 에이전트를 쓰세요.')}
            </Typography>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
              <Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={() => download('prompt.md')} sx={{ textTransform: 'none' }}>{t('Prompt', '프롬프트')}</Button>
              {(it.ai_parts ?? []).map((name, i) => (
                <Button key={name} size="small" variant="outlined" onClick={() => download(name)} sx={{ textTransform: 'none', minWidth: 0 }}>
                  {t(`Part ${i + 1}`, `${i + 1}부`)}
                </Button>
              ))}
              <Button size="small" onClick={() => download('all.zip')} sx={{ textTransform: 'none' }}>{t('All as .zip', '전체 .zip')}</Button>
            </Stack>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
              <Button size="small" variant="contained" startIcon={<UploadFileIcon />} disabled={busy || working} onClick={() => fileRef.current?.click()} sx={{ textTransform: 'none' }}>
                {t('Upload translation', '번역 올리기')}
              </Button>
              <input ref={fileRef} hidden type="file" multiple accept=".json,.txt,.md,application/json,text/plain"
                onChange={(e) => { const fs = Array.from(e.target.files ?? []); e.target.value = ''; if (fs.length) upload(fs); }} />
              <Button size="small" disabled={busy || working} onClick={() => setPaste(!paste)} sx={{ textTransform: 'none' }}>{t('…or paste the answer', '…또는 답 붙여넣기')}</Button>
            </Stack>
            <Collapse in={paste}>
              <TextField multiline minRows={4} maxRows={12} fullWidth size="small" sx={{ mt: 0.75 }} value={pasted} onChange={(e) => setPasted(e.target.value)}
                placeholder={'{"1": "…", "2": "…"}'} />
              <Button size="small" variant="outlined" disabled={!pasted.trim()} onClick={sendPasted} sx={{ mt: 0.5, textTransform: 'none' }}>{t('Check and add', '검사하고 추가')}</Button>
            </Collapse>
            {apply && <ApplyResult job={apply} />}

            <Typography variant="body2" sx={{ mt: 1.25, fontWeight: 600 }}>{t('Or let the agent translate', '또는 에이전트에게 번역 맡기기')}</Typography>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }} alignItems="center">
              <Button size="small" variant="outlined" startIcon={<SmartToyIcon />} disabled={busy || working || agentLeft === 0}
                onClick={() => { if (window.confirm(t('The agent translates every line that is still missing. It uses the coordinator\'s subscription: one game a day. Start?', '에이전트가 남은 줄을 모두 번역합니다. 코디네이터 구독을 쓰므로 하루 1개입니다. 시작할까요?'))) run(() => trApi.agentTranslate(p.key), t('The agent started – this takes 10–40 minutes.', '에이전트가 시작했습니다 – 10–40분 걸립니다.')); }}
                sx={{ textTransform: 'none' }}>
                {agentLeft < 0 ? t('Ask the agent to translate', '에이전트에게 번역 요청') : t(`Ask the agent to translate · ${agentLeft}/${agentPerDay} left today`, `에이전트에게 번역 요청 · 오늘 ${agentLeft}/${agentPerDay}`)}
              </Button>
              {role === 'coordinator' && (
                <Button size="small" color="inherit" disabled={busy || working} onClick={() => run(() => trApi.agentTranslate(p.key, 'openrouter'), 'Machine translation started.')} sx={{ textTransform: 'none' }}>
                  Machine (OpenRouter)
                </Button>
              )}
            </Stack>
            {agent && active(agent) && (<><LinearProgress sx={{ mt: 0.5, height: 3 }} /><Typography variant="caption" color="info.main" sx={{ display: 'block' }} noWrap>{agent.progress || t('waiting for the home worker…', '홈 워커 대기 중…')}</Typography></>)}
            {agent?.status === 'failed' && <Alert severity="error" sx={{ py: 0, mt: 0.5, whiteSpace: 'pre-wrap' }}>{t('The agent stopped: ', '에이전트 중단: ')}{agent.error}{t(' – try again later (the agent may have hit the subscription limit).', ' – 나중에 다시 시도하세요 (구독 한도일 수 있음).')}</Alert>}
          </>
        )}
      </Step>

      {/* 3. Preview and the desk */}
      <Step n={3} title={t('Check and put on the desk', '확인 후 데스크에 올리기')} state={!hasText ? 'wait' : 'todo'}>
        {hasText && done === 0 && (
          <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>
            {t('No machine translation needed: you can put the game on the desk as it is – people then write the translation line by line there.',
              '기계 번역 없이도 데스크에 올릴 수 있습니다 – 사람들이 거기서 한 줄씩 번역합니다.')}
          </Typography>
        )}
        {hasText && (
          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }} alignItems="center">
            <Button size="small" variant="outlined" startIcon={<PlayArrowIcon />} disabled={working || active(preview) || done === 0}
              onClick={() => run(() => trApi.preview(p.key), t('Building the preview – a minute or two.', '미리보기를 만드는 중 – 1–2분.'))} sx={{ textTransform: 'none' }}>
              {active(preview) ? t('Building the preview…', '미리보기 만드는 중…') : t('Build a preview', '미리보기 만들기')}
            </Button>
            {preview?.status === 'done' && preview.result?.url && (
              <Button size="small" href={preview.result.url} target="_blank" rel="noreferrer" endIcon={<OpenInNewIcon sx={{ fontSize: 14 }} />} sx={{ textTransform: 'none' }}>
                {t('Play the preview', '미리보기 플레이')} · {timeAgo(preview.finished || preview.created)}
              </Button>
            )}
            {preview?.status === 'failed' && <Typography variant="caption" color="error">{preview.error}</Typography>}
            <Button size="small" component={RouterLink} to={`/translate/${p.key}`} sx={{ textTransform: 'none' }}>{t('Open on the desk', '데스크에서 열기')}</Button>
            <Box sx={{ flex: 1 }} />
            <Button size="small" variant="contained" color="success" disabled={working || busy}
              onClick={() => {
                const warn = done === 0 ? t('\n\nNothing is translated yet – proofreaders will translate every line themselves.', '\n\n아직 번역이 없습니다 – 검수자가 모든 줄을 직접 번역합니다.') : pct < 95 ? t(`\n\nOnly ${pct}% of the lines are translated – proofreaders will see the rest in the original language.`, `\n\n${pct}%만 번역됨 – 나머지는 원문으로 보입니다.`) : '';
                if (window.confirm(t('Open this game for proofreading on the desk?', '이 게임을 데스크에 올려 검수를 시작할까요?') + warn)) {
                  run(() => trApi.saveProject({ key: p.key, status: 'active' }), t('It is on the desk now.', '이제 데스크에 있습니다.'));
                }
              }} sx={{ textTransform: 'none' }}>
              {t('Put on the desk', '데스크에 올리기')}
            </Button>
          </Stack>
        )}
      </Step>

      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
        {msg && <Alert severity="info" sx={{ py: 0, flex: 1 }} onClose={() => setMsg('')}>{msg}</Alert>}
        {err && <Alert severity="error" sx={{ py: 0, flex: 1 }} onClose={() => setErr('')}>{err}</Alert>}
        {!msg && !err && <Box sx={{ flex: 1 }} />}
        <Button size="small" color="inherit" disabled={working || busy}
          onClick={() => { if (window.confirm(t('Remove this game from the list? (It is archived, not deleted; the card in review stays.)', '목록에서 지울까요? (보관만 되고, 검토 중인 카드는 남습니다.)'))) run(() => trApi.saveProject({ key: p.key, status: 'archived' })); }}
          sx={{ textTransform: 'none', opacity: 0.7 }}>
          {t('Remove', '삭제')}
        </Button>
      </Stack>
    </Card>
  );
}

function Step({ n, title, state, children }: { n: number; title: string; state: 'ok' | 'run' | 'bad' | 'todo' | 'wait'; children?: React.ReactNode }) {
  const color = { ok: 'success.main', run: 'info.main', bad: 'error.main', todo: 'warning.main', wait: 'text.disabled' }[state];
  return (
    <Box sx={{ mt: 1.25, pl: 1.25, borderLeft: 3, borderColor: color }}>
      <Typography variant="body2" sx={{ fontWeight: 600, color: state === 'wait' ? 'text.secondary' : 'text.primary' }}>{n}. {title}</Typography>
      {children}
    </Box>
  );
}

function ApplyResult({ job }: { job: ImportJob }) {
  const t = useT();
  const [rep, setRep] = useState<ApplyReport | null>(null);
  const [open, setOpen] = useState(false);
  const r = job.result;
  useEffect(() => { setRep(null); setOpen(false); }, [job.id]);
  const show = () => {
    setOpen(!open);
    if (!rep) trApi.applyReport(job.id).then(setRep).catch(() => {});
  };
  if (active(job)) return <Typography variant="caption" color="info.main" sx={{ display: 'block', mt: 0.5 }}>{t('Checking the uploaded translation…', '올린 번역을 검사 중…')}</Typography>;
  return (
    <Box sx={{ mt: 0.75 }}>
      {job.status === 'failed'
        ? <Alert severity="error" sx={{ py: 0, whiteSpace: 'pre-wrap' }}>{t('Last upload: ', '마지막 업로드: ')}{job.error}</Alert>
        : r && (
          <Alert severity={r.rejected || r.missing ? 'warning' : 'success'} sx={{ py: 0 }}>
            {t(`Last upload (${timeAgo(job.finished || job.created)} ago): ${r.accepted} lines taken`, `마지막 업로드 (${timeAgo(job.finished || job.created)} 전): ${r.accepted}줄 반영`)}
            {r.rejected ? t(`, ${r.rejected} rejected`, `, ${r.rejected}줄 거부`) : ''}
            {r.warnings ? t(`, ${r.warnings} with warnings`, `, 경고 ${r.warnings}`) : ''}
            {r.missing ? t(` · still missing: ${r.missing} lines`, ` · 아직 없음: ${r.missing}줄`) : ''}
          </Alert>
        )}
      <Button size="small" onClick={show} sx={{ textTransform: 'none' }}>{open ? t('Hide details', '자세히 닫기') : t('Details', '자세히')}</Button>
      <Collapse in={open}>
        {rep && (
          <Box sx={{ fontSize: 13 }}>
            {rep.files.map((f) => (
              <Typography key={f.name} variant="caption" sx={{ display: 'block' }} color={f.error ? 'error' : 'text.secondary'}>
                {f.name}: {f.error || t(`${f.accepted}/${f.lines} lines`, `${f.accepted}/${f.lines}줄`)}{f.note && !f.error ? ` – ${f.note}` : ''}
              </Typography>
            ))}
            {rep.missing.length > 0 && (
              <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>
                {t('Missing line numbers: ', '빠진 줄 번호: ')}{compactRanges(rep.missing)}
              </Typography>
            )}
            {rep.problems.slice(0, 60).map((x, i) => (
              <Typography key={i} variant="caption" sx={{ display: 'block' }} color={x.level === 'error' ? 'error' : 'warning.main'}>
                #{x.n} ({x.file}): {x.why} – «{x.src.slice(0, 60)}»
              </Typography>
            ))}
          </Box>
        )}
      </Collapse>
    </Box>
  );
}

function compactRanges(ns: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < ns.length && out.length < 40; i++) {
    let j = i;
    while (j + 1 < ns.length && ns[j + 1] === ns[j] + 1) j++;
    out.push(j > i ? `${ns[i]}–${ns[j]}` : `${ns[i]}`);
    i = j;
  }
  return out.join(', ') + (out.length >= 40 ? '…' : '');
}
