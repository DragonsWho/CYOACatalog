// Players' requests to translate a game (tr_requests.go). Public: anyone posts a link + a comment;
// the same link again is a vote. Moderators (onAdd given) take a request into New games, mark it
// done or decline it with a reason everybody sees.

import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Container, IconButton, MenuItem, Stack, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ThumbUpOffAltIcon from '@mui/icons-material/ThumbUpOffAlt';
import { ApiError, TrRequest, trApi } from './api';
import { timeAgo } from './cards';
import { LANG_LABEL, UiLang, UiLangContext, initialUiLang, storeUiLang, useT } from './i18n';
import { UiToggle } from './TranslateHub';

const LANGS = ['ko', 'ja', 'zh', 'ru', 'other'];
type View = 'open' | 'done' | 'declined';

export function RequestForm({ onPosted }: { onPosted: () => void }) {
  const t = useT();
  const [url, setUrl] = useState('');
  const [comment, setComment] = useState('');
  const [lang, setLang] = useState('ko');
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const submit = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await trApi.postRequest({ url: url.trim(), comment: comment.trim(), lang: lang === 'other' ? '' : lang, website });
      setUrl(''); setComment('');
      setMsg({
        ok: true,
        text: r.dup
          ? (r.voted ? t('Someone already asked for this game – your vote was added.', '이미 요청된 게임이에요 – 투표가 추가되었습니다.') : t('You already asked for this game.', '이미 요청하신 게임입니다.'))
          : t('Thank you! The request is in the list below; moderators go through them one by one.', '감사합니다! 요청이 아래 목록에 올라갔어요. 관리자가 하나씩 처리합니다.'),
      });
      onPosted();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card variant="outlined" sx={{ p: 2 }}>
      <Typography variant="h6" sx={{ mb: 1 }}>{t('Suggest a game to translate', '번역할 게임 제안')}</Typography>
      <Stack spacing={1.25}>
        <TextField fullWidth label={t('Link to the game', '게임 링크')} placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
        <TextField fullWidth multiline minRows={2} label={t('Comment (optional)', '코멘트 (선택)')} value={comment} onChange={(e) => setComment(e.target.value)}
          placeholder={t('Why this game? Where is it from? Anything we should know.', '왜 이 게임인가요? 출처는? 알아야 할 점이 있다면.')} inputProps={{ maxLength: 2000 }} />
        {/* honeypot: hidden from people, bots fill it */}
        <Box component="input" tabIndex={-1} autoComplete="off" aria-hidden value={website} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setWebsite(e.target.value)}
          name="website" sx={{ position: 'absolute', left: -9999, width: 1, height: 1, opacity: 0 }} />
        <Stack direction="row" spacing={1} alignItems="center">
          <TextField size="small" select label={t('Game language', '게임 언어')} value={lang} onChange={(e) => setLang(e.target.value)} sx={{ width: 150 }}>
            {LANGS.map((l) => <MenuItem key={l} value={l}>{l === 'other' ? t('other', '기타') : LANG_LABEL[l] ?? l}</MenuItem>)}
          </TextField>
          <Button variant="contained" disabled={busy || !url.trim()} onClick={submit}>{t('Send', '보내기')}</Button>
          {busy && <CircularProgress size={20} />}
        </Stack>
        {msg && <Alert severity={msg.ok ? 'success' : 'error'} sx={{ py: 0 }} onClose={() => setMsg(null)}>{msg.text}</Alert>}
      </Stack>
    </Card>
  );
}

export default function RequestsPanel({ onAdd, showForm = true }: { onAdd?: (r: TrRequest) => void; showForm?: boolean }) {
  const t = useT();
  const [view, setView] = useState<View>('open');
  const [items, setItems] = useState<TrRequest[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    trApi.requests(view === 'open' ? '' : view).then((r) => { setItems(r.items); setCounts(r.counts); setErr(''); })
      .catch((e) => setErr(e instanceof ApiError ? e.message : String(e)));
  }, [view]);
  useEffect(() => { setItems(null); load(); }, [load]);
  const mod = !!onAdd;

  const act = async (r: TrRequest, action: 'done' | 'decline' | 'reopen' | 'delete') => {
    let note = '';
    let project = '';
    if (action === 'decline') {
      note = window.prompt(t('Why? (everyone sees it – e.g. "already translated: <link>")', '이유는? (모두에게 보입니다)')) ?? '';
      if (!note.trim()) return;
    }
    if (action === 'done') {
      project = window.prompt(t('Desk project key of the translation (optional)', '번역 데스크 프로젝트 키 (선택)'), r.project) ?? '';
    }
    if (action === 'delete' && !window.confirm(t('Delete this request as spam?', '스팸으로 삭제할까요?'))) return;
    try { await trApi.requestAction(r.id, action, note, project); load(); } catch (e) { setErr(e instanceof ApiError ? e.message : String(e)); }
  };

  return (
    <Stack spacing={2}>
      {showForm && <RequestForm onPosted={load} />}
      <Tabs value={view} onChange={(_, v) => setView(v)} variant="scrollable">
        <Tab value="open" label={`${t('Waiting', '대기')} ${(counts.open ?? 0) + (counts.taken ?? 0)}`} sx={{ textTransform: 'none' }} />
        <Tab value="done" label={`${t('Translated', '번역됨')} ${counts.done ?? 0}`} sx={{ textTransform: 'none' }} />
        <Tab value="declined" label={`${t('Declined', '거절됨')} ${counts.declined ?? 0}`} sx={{ textTransform: 'none' }} />
      </Tabs>
      {err && <Alert severity="error">{err}</Alert>}
      {items === null && !err && <CircularProgress size={24} />}
      {items && items.length === 0 && <Typography color="text.secondary">{t('Nothing here yet.', '아직 없습니다.')}</Typography>}
      {(items ?? []).map((r) => (
        <Card key={r.id} variant="outlined" sx={{ p: 1.5 }}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography component="a" href={r.url} target="_blank" rel="noreferrer nofollow ugc" variant="body2"
              sx={{ fontWeight: 600, flex: 1, minWidth: 0, overflowWrap: 'anywhere', color: 'primary.light' }}>{r.url}</Typography>
            {r.src_lang && <Chip size="small" label={LANG_LABEL[r.src_lang] ?? r.src_lang} />}
            <Chip size="small" variant="outlined" icon={<ThumbUpOffAltIcon sx={{ fontSize: 14 }} />} label={r.votes} />
            {r.status === 'taken' && <Chip size="small" color="info" label={t('in progress', '진행 중')} />}
          </Stack>
          {r.comment && <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', mt: 0.5, overflowWrap: 'anywhere' }}>{r.comment}</Typography>}
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
            {r.by || t('anonymous', '익명')} · {timeAgo(r.created)}{r.handled_by ? ` · ${t('handled by', '처리')} ${r.handled_by}` : ''}
          </Typography>
          {r.note && <Typography variant="body2" color={r.status === 'declined' ? 'warning.main' : 'text.secondary'} sx={{ mt: 0.5, whiteSpace: 'pre-wrap' }}>{r.note}</Typography>}
          {r.project && r.status !== 'declined' && (
            <Button size="small" component={RouterLink} to={`/translate/${r.project}`} sx={{ textTransform: 'none', mt: 0.5 }}>{t('Open the translation', '번역 열기')}</Button>
          )}
          {mod && (
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
              {r.status === 'open' && <Button size="small" variant="contained" onClick={() => onAdd?.(r)} sx={{ textTransform: 'none' }}>{t('Add as a new game', '새 게임으로 추가')}</Button>}
              {(r.status === 'open' || r.status === 'taken') && <Button size="small" variant="outlined" onClick={() => act(r, 'done')} sx={{ textTransform: 'none' }}>{t('Done', '완료')}</Button>}
              {(r.status === 'open' || r.status === 'taken') && <Button size="small" variant="outlined" color="warning" onClick={() => act(r, 'decline')} sx={{ textTransform: 'none' }}>{t('Decline', '거절')}</Button>}
              {r.status !== 'open' && <Button size="small" color="inherit" onClick={() => act(r, 'reopen')} sx={{ textTransform: 'none' }}>{t('Reopen', '다시 열기')}</Button>}
              <Button size="small" color="error" onClick={() => act(r, 'delete')} sx={{ textTransform: 'none', opacity: 0.7 }}>{t('Spam', '스팸')}</Button>
            </Stack>
          )}
        </Card>
      ))}
    </Stack>
  );
}

// /translate/requests – public page.
export function RequestsPage() {
  const [ui, setUi] = useState<UiLang>(initialUiLang);
  return (
    <UiLangContext.Provider value={ui}>
      <RequestsPageInner ui={ui} setUi={(l) => { setUi(l); storeUiLang(l); }} />
    </UiLangContext.Provider>
  );
}

function RequestsPageInner({ ui, setUi }: { ui: UiLang; setUi: (l: UiLang) => void }) {
  const t = useT();
  useEffect(() => { document.title = 'Translation requests – cyoa.cafe'; }, []);
  return (
    <Container maxWidth="md" sx={{ py: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <IconButton size="small" component={RouterLink} to="/translate"><ArrowBackIcon fontSize="small" /></IconButton>
        <Typography variant="h5" sx={{ flex: 1 }}>{t('Translation requests', '번역 요청')}</Typography>
        <UiToggle ui={ui} setUi={setUi} short />
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t('Know a game that deserves a translation? Post a link. Requests are not accepted automatically: moderators go through the list one by one, translate the games, and the volunteers on the translation desk proofread them.',
          '번역할 만한 게임을 알고 계신가요? 링크를 남겨 주세요. 요청은 자동으로 수락되지 않으며, 관리자가 하나씩 확인해 번역하고, 번역 데스크의 자원봉사자들이 검수합니다.')}
      </Typography>
      <RequestsPanel />
    </Container>
  );
}
