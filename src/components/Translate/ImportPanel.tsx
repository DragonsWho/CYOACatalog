// Coordinator: put a new game on the desk. The form creates a draft project and a tr_import job;
// the home worker (worker_hub.go + CYOA Harvester/tools/worker_agent) extracts the lines,
// machine-translates them and hands the files back. The list below shows the jobs live.

import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, Collapse, IconButton, LinearProgress, MenuItem, Paper, Stack, TextField,
  Tooltip, Typography,
} from '@mui/material';
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutline';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import CloseIcon from '@mui/icons-material/Close';
import { ApiError, ImportJob, trApi } from './api';
import { timeAgo } from './cards';
import { LANG_LABEL, useT } from './i18n';

const LANGS = ['ko', 'en', 'ja', 'zh', 'ru'];
const POLL_MS = 4000;

const STATUS_COLOR: Record<ImportJob['status'], 'default' | 'info' | 'success' | 'error' | 'warning'> = {
  draft: 'default', queued: 'default', running: 'info', done: 'success', failed: 'error', cancelled: 'warning',
};

export default function ImportPanel({ onImported }: { onImported: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [game, setGame] = useState('');
  const [title, setTitle] = useState('');
  const [src, setSrc] = useState('ko');
  const [dst, setDst] = useState('en');
  const [model, setModel] = useState('');
  const [project, setProject] = useState<File | null>(null);
  const [translated, setTranslated] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [jobs, setJobs] = useState<ImportJob[] | null>(null);
  const [online, setOnline] = useState(0);

  const load = useCallback(() => {
    trApi.imports().then((r) => { setJobs(r.items); setOnline(r.workers_online); }).catch(() => setJobs([]));
  }, []);
  useEffect(() => { load(); }, [load]);
  const live = (jobs ?? []).some((j) => j.status === 'queued' || j.status === 'running');
  useEffect(() => {
    if (!live && !open) return;
    const iv = window.setInterval(load, POLL_MS);
    return () => window.clearInterval(iv);
  }, [live, open, load]);
  // A job just finished: the project list above gets its files.
  const doneCount = (jobs ?? []).filter((j) => j.status === 'done').length;
  useEffect(() => { if (doneCount) onImported(); }, [doneCount, onImported]);

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const f = new FormData();
      f.set('game', game.trim());
      f.set('src', src);
      f.set('dst', dst);
      if (title.trim()) f.set('title', title.trim());
      if (model.trim()) f.set('model', model.trim());
      if (project) f.set('project', project);
      if (translated) f.set('translated', translated);
      await trApi.importGame(f);
      setGame(''); setTitle(''); setProject(null); setTranslated(null);
      setOpen(false);
      load();
      onImported();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const fileButton = (label: string, file: File | null, set: (f: File | null) => void, hint: string) => (
    <Stack direction="row" spacing={1} alignItems="center">
      <Button size="small" variant="outlined" component="label" startIcon={<UploadFileIcon />} sx={{ textTransform: 'none', flexShrink: 0 }}>
        {label}
        <input hidden type="file" accept=".json,application/json" onChange={(e) => set(e.target.files?.[0] ?? null)} />
      </Button>
      {file
        ? <Chip size="small" label={file.name} onDelete={() => set(null)} />
        : <Typography variant="caption" color="text.secondary">{hint}</Typography>}
    </Stack>
  );

  return (
    <Paper variant="outlined" sx={{ p: 1.5 }}>
      <Stack direction="row" alignItems="center" spacing={1}>
        <Typography variant="subtitle1" sx={{ flex: 1 }}>{t('New games', '새 게임')}</Typography>
        <Tooltip title={t('Home worker', '홈 워커')}>
          <Chip size="small" variant="outlined" color={online ? 'success' : 'default'}
            label={online ? t('worker online', '워커 연결됨') : t('worker offline', '워커 꺼짐')} />
        </Tooltip>
        {!open && <Button size="small" startIcon={<AddCircleOutlineIcon />} onClick={() => setOpen(true)}>{t('Add a game', '게임 추가')}</Button>}
      </Stack>

      <Collapse in={open}>
        <Stack spacing={1.25} sx={{ mt: 1.5 }}>
          <TextField size="small" label={t('Game card link', '게임 카드 링크')} placeholder="https://cyoa.cafe/game/…" value={game} onChange={(e) => setGame(e.target.value)} />
          <Stack direction="row" spacing={1}>
            <TextField size="small" select label={t('From', '원문')} value={src} onChange={(e) => setSrc(e.target.value)} sx={{ width: 110 }}>
              {LANGS.map((l) => <MenuItem key={l} value={l}>{LANG_LABEL[l] ?? l}</MenuItem>)}
            </TextField>
            <TextField size="small" select label={t('To', '번역')} value={dst} onChange={(e) => setDst(e.target.value)} sx={{ width: 110 }}>
              {LANGS.map((l) => <MenuItem key={l} value={l}>{LANG_LABEL[l] ?? l}</MenuItem>)}
            </TextField>
          </Stack>
          <TextField size="small" label={t('Title (optional, taken from the card)', '제목 (선택, 카드에서 가져옴)')} value={title} onChange={(e) => setTitle(e.target.value)} />
          {fileButton('project.json', project, setProject, t('optional – found on hosting by itself', '선택 – 없으면 호스팅에서 찾아요'))}
          {fileButton(t('translated', '번역본'), translated, setTranslated, t('optional – an existing translated project.json', '선택 – 이미 번역된 project.json'))}
          <TextField size="small" label={t('LLM model (optional)', 'LLM 모델 (선택)')} placeholder="google/gemini-2.5-flash" value={model} onChange={(e) => setModel(e.target.value)} />
          {err && <Alert severity="error" sx={{ py: 0 }}>{err}</Alert>}
          <Stack direction="row" spacing={1}>
            <Button variant="contained" size="small" disabled={busy || !game.trim()} onClick={submit}>{t('Put on the desk', '올리기')}</Button>
            <Button size="small" color="inherit" onClick={() => setOpen(false)}>{t('Cancel', '취소')}</Button>
            {busy && <CircularProgress size={20} />}
          </Stack>
          <Typography variant="caption" color="text.secondary">
            {t('The game goes up as a draft: only coordinators see it. Check it, then set it to "active" on its Progress tab.',
              '게임은 초안으로 올라가서 코디네이터만 볼 수 있어요. 확인한 뒤 "진행" 탭에서 "active"로 바꿔 주세요.')}
          </Typography>
        </Stack>
      </Collapse>

      {jobs && jobs.length > 0 && (
        <Stack spacing={0.75} sx={{ mt: 1.5 }}>
          {jobs.slice(0, 8).map((j) => <JobRow key={j.id} j={j} onChanged={load} />)}
        </Stack>
      )}
    </Paper>
  );
}

function JobRow({ j, onChanged }: { j: ImportJob; onChanged: () => void }) {
  const t = useT();
  const p = j.payload ?? {};
  const active = j.status === 'queued' || j.status === 'running';
  const label: Record<ImportJob['status'], string> = {
    draft: t('uploading', '업로드 중'), queued: t('waiting for the worker', '워커 대기'), running: t('working', '처리 중'),
    done: t('ready', '완료'), failed: t('failed', '실패'), cancelled: t('cancelled', '취소됨'),
  };
  return (
    <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 0.75, minWidth: 0 }}>
      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
        {j.status === 'done' && p.key
          ? <Typography component={RouterLink} to={`/translate/${p.key}`} variant="body2" sx={{ flex: 1, minWidth: 0, color: 'inherit', fontWeight: 600 }} noWrap>{p.title}</Typography>
          : <Typography variant="body2" sx={{ flex: 1, minWidth: 0, fontWeight: 600 }} noWrap>{p.title}</Typography>}
        <Typography variant="caption" color="text.secondary" noWrap sx={{ flexShrink: 0 }}>{j.kind === 'tr_publish' ? t('publish', '게시') + ' · ' : ''}{p.src} → {p.dst} · {timeAgo(j.created)}</Typography>
        <Chip size="small" color={STATUS_COLOR[j.status]} label={label[j.status]} sx={{ height: 20, fontSize: 11 }} />
        {active && (
          <Tooltip title={t('Cancel', '취소')}>
            <IconButton size="small" onClick={() => trApi.cancelJob(j.id).then(onChanged).catch(() => {})}><CloseIcon fontSize="inherit" /></IconButton>
          </Tooltip>
        )}
      </Stack>
      {j.status === 'running' && <LinearProgress sx={{ mt: 0.5, height: 3 }} />}
      {active && j.progress && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }} noWrap>{j.progress}</Typography>}
      {j.status === 'done' && j.kind === 'tr_publish' && j.result?.url && (
        <Typography variant="caption" sx={{ display: 'block', overflowWrap: 'anywhere' }}>
          {t('published: ', '게시됨: ')}<a href={j.result.url} target="_blank" rel="noreferrer">{j.result.url}</a>
        </Typography>
      )}
      {j.status === 'done' && j.kind === 'tr_import' && j.result && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          {t(`${j.result.translated}/${j.result.units} lines translated`, `${j.result.units}줄 중 ${j.result.translated}줄 번역`)}
          {j.result.leftover ? t(` · ${j.result.leftover} still in the original`, ` · 원문 남음 ${j.result.leftover}`) : ''}
        </Typography>
      )}
      {j.status === 'failed' && j.error && <Typography variant="caption" color="error" sx={{ display: 'block', whiteSpace: 'pre-wrap' }}>{j.error}</Typography>}
    </Box>
  );
}
