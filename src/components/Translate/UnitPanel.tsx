// One line of the translation: source, current text, editor, competing suggestions with votes,
// history (revertable) and the line's discussion.

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Divider, IconButton, Stack, TextField, ToggleButton, Tooltip, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import GpsFixedIcon from '@mui/icons-material/GpsFixed';
import CodeIcon from '@mui/icons-material/Code';
import { KIND_ICON } from './icons';
import { ApiError, Comment, Edit, WallItem, trApi } from './api';
import { CommentBox, CommentCard, EditCard } from './cards';
import { MinorImageDialog, PictureFixStatus } from './MinorImage';
import { useDesk } from './deskContext';
import { useT } from './i18n';
import { checkText, isLeftover, readable, restoreSpacing } from './text';

// Phone sheet: compact (short text boxes, editor within reach) and onDone closes the sheet after a
// successful suggestion so the reader goes back to the game.
export default function UnitPanel({ u, compact, onDone }: { u: string; compact?: boolean; onDone?: () => void }) {
  const t = useT();
  const d = useDesk();
  const unit = d.unitById.get(u);
  const cur = d.current(u);
  const [items, setItems] = useState<WallItem[] | null>(null);
  const [raw, setRaw] = useState(false);
  const [text, setText] = useState(cur || unit?.src || '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [minorOpen, setMinorOpen] = useState(false);

  const load = useCallback(() => {
    trApi.wall(d.key, { u }).then((r) => setItems(r.items)).catch(() => setItems([]));
  }, [d.key, u]);
  useEffect(() => { setItems(null); load(); }, [load]);
  useEffect(() => { if (d.feedTick) load(); }, [d.feedTick, load]);
  // New line or the current text changed under us (someone's fix applied): reset the editor.
  useEffect(() => { setText(cur || unit?.src || ''); setReason(''); }, [u, cur, unit?.src]);

  const edits = useMemo(() => (items ?? []).filter((i): i is Edit & { type: 'edit' } => i.type === 'edit'), [items]);
  const comments = useMemo(() => (items ?? []).filter((i): i is Comment & { type: 'comment' } => i.type === 'comment'), [items]);
  const open = edits.filter((e) => e.status === 'open');
  const history = edits.filter((e) => e.status !== 'open');

  const glossaryHits = useMemo(
    () => (unit ? d.glossary.filter((g) => g.kind !== 'id' && unit.src.includes(g.src)) : []),
    [d.glossary, unit],
  );

  if (!unit) return <Typography sx={{ p: 2 }}>{t('Line not found.', '줄을 찾을 수 없습니다.')}</Typography>;

  const fixed = restoreSpacing(unit.src, text);
  const warnings = checkText(unit.src, fixed, unit);
  const leftover = isLeftover(d.srcLang, d.dstLang, unit.src, fixed);
  const changed = fixed.trim() !== '' && fixed !== cur;

  const submit = async (apply: boolean) => {
    setBusy(true);
    try {
      const r = await trApi.suggest(d.key, [{ u, text: fixed, reason }], { apply });
      if (r.skipped.length) d.toast(r.skipped[0].why, 'info');
      else d.toast(apply ? t('Applied', '반영했어요') : t('Suggestion posted – others can vote now', '제안을 올렸어요. 이제 다른 분들이 투표할 수 있어요'), 'success');
      setReason('');
      load();
      d.refresh();
      if (!r.skipped.length) onDone?.();
    } catch (e) {
      d.toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const flag = async (kind: 'image_text' | 'layout') => {
    const note = kind === 'image_text'
      ? t('There is untranslated text in a picture here.', '여기 그림 속에 번역되지 않은 글자가 있어요.')
      : t('The layout is broken here (text overflows / cut off).', '여기 레이아웃이 깨졌어요 (글자가 넘치거나 잘림).');
    try { await trApi.comment(d.key, { u, kind, text: note }); load(); d.refresh(); d.toast(t('Reported, thanks!', '알려 주셔서 고마워요!'), 'success'); }
    catch (e) { d.toast(String((e as Error).message), 'error'); }
  };

  const show = (s: string) => (raw ? s : readable(s));
  const places = unit.keys.length;

  return (
    <Box sx={{ p: 1.5 }}>
      <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mb: 1 }}>
        <IconButton size="small" onClick={() => d.openUnit(null)}><ArrowBackIcon fontSize="small" /></IconButton>
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }} noWrap title={unit.ctx}>
          {unit.ctx || unit.u}{places > 1 ? ` · ${t(`${places} places`, `${places}곳`)}` : ''}
        </Typography>
        <Tooltip title={t('Show raw HTML', 'HTML 보기')}>
          <ToggleButton size="small" value="raw" selected={raw} onChange={() => setRaw((v) => !v)} sx={{ p: 0.25 }}><CodeIcon fontSize="small" /></ToggleButton>
        </Tooltip>
        <Tooltip title={t('Show in the game', '게임에서 보기')}>
          <IconButton size="small" onClick={() => d.showInGame(u)}><GpsFixedIcon fontSize="small" /></IconButton>
        </Tooltip>
      </Stack>

      <Typography variant="overline" color="text.secondary">{t('Original', '원문')} ({d.srcLang})</Typography>
      <Box sx={{ p: 1, bgcolor: 'action.hover', borderRadius: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-word', typography: 'body2', maxHeight: compact ? 110 : 220, overflow: 'auto' }}>
        {show(unit.src)}
      </Box>
      {glossaryHits.length > 0 && (
        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
          {glossaryHits.map((g) => (
            <Chip key={g.id} size="small" variant="outlined" color={cur.includes(g.dst) ? 'default' : 'warning'} label={`${g.src} → ${g.dst}`} />
          ))}
        </Stack>
      )}

      <Typography variant="overline" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
        {t('Current translation', '현재 번역')} ({d.dstLang}){d.isEdited(u) ? ` · ${t('edited', '수정됨')}` : ''}
      </Typography>
      <Box sx={{ p: 1, border: 1, borderColor: 'divider', borderRadius: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-word', typography: 'body2', maxHeight: compact ? 110 : 220, overflow: 'auto' }}>
        {cur ? show(cur) : <em>{t('(not translated yet)', '(아직 번역 안 됨)')}</em>}
      </Box>

      <PictureFixStatus u={u} />

      {d.canWrite && (
        <Box sx={{ mt: 1.5 }}>
          <TextField
            label={t('Your version', '내 번역')} fullWidth multiline minRows={3} maxRows={14} size="small"
            value={text} onChange={(e) => setText(e.target.value)}
          />
          <TextField
            label={t('Why? (short)', '이유 (짧게)')} fullWidth size="small" sx={{ mt: 1 }}
            value={reason} onChange={(e) => setReason(e.target.value)} inputProps={{ maxLength: 2000 }}
          />
          {(warnings.length > 0 || leftover || fixed !== text) && (
            <Stack spacing={0.5} sx={{ mt: 1 }}>
              {warnings.includes('tags') && <Alert severity="warning" sx={{ py: 0 }}>{t('HTML tags differ from the original – check that nothing got lost.', 'HTML 태그가 원문과 달라요. 빠진 것이 없는지 확인하세요.')}</Alert>}
              {warnings.includes('placeholder') && <Alert severity="error" sx={{ py: 0 }}>{t('A picture placeholder like ⟦d1⟧ is missing – keep it.', '⟦d1⟧ 같은 그림 자리표시자가 빠졌어요. 그대로 남겨 두세요.')}</Alert>}
              {warnings.includes('words') && <Alert severity="warning" sx={{ py: 0 }}>{t('[word] variables differ from the original.', '[단어] 변수가 원문과 달라요.')}</Alert>}
              {leftover && <Alert severity="info" sx={{ py: 0 }}>{t('Still has text in the original language.', '아직 원문 언어가 남아 있어요.')}</Alert>}
              {fixed !== text && <Alert severity="info" sx={{ py: 0 }}>{t('Empty lines between paragraphs will be kept as in the original.', '문단 사이 빈 줄은 원문처럼 유지됩니다.')}</Alert>}
            </Stack>
          )}
          <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
            <Button variant="contained" size="small" disabled={busy || !changed} onClick={() => submit(false)}>
              {t('Suggest', '제안하기')}
            </Button>
            {d.canModerate && (
              <Button variant="outlined" size="small" color="success" disabled={busy || !changed} onClick={() => submit(true)}>
                {t('Apply now', '바로 반영')}
              </Button>
            )}
            <Box sx={{ flex: 1 }} />
            <Tooltip title={t('Text in a picture here', '그림 속 글자')}><Button size="small" color="inherit" onClick={() => flag('image_text')}><KIND_ICON.image_text fontSize="small" /></Button></Tooltip>
            <Tooltip title={t('Layout is broken here', '레이아웃 깨짐')}><Button size="small" color="inherit" onClick={() => flag('layout')}><KIND_ICON.layout fontSize="small" /></Button></Tooltip>
            <Tooltip title={t('Minor in the picture', '그림에 미성년자')}><Button size="small" color="error" onClick={() => setMinorOpen(true)}><KIND_ICON.minor_image fontSize="small" /></Button></Tooltip>
          </Stack>
          <MinorImageDialog
            u={u} picked={d.pickedImage(u)} open={minorOpen} onClose={() => setMinorOpen(false)}
            onDone={() => { setMinorOpen(false); load(); d.refresh(); }}
          />
        </Box>
      )}

      {items === null && <CircularProgress size={20} sx={{ mt: 2 }} />}
      {open.length > 0 && (
        <>
          <Divider sx={{ my: 1.5 }} />
          <Typography variant="subtitle2" sx={{ mb: 0.5 }}>{t('Suggestions – vote!', '제안 – 투표해 주세요!')}</Typography>
          <Stack spacing={1}>{open.map((e) => <EditCard key={e.id} e={e} onChanged={load} />)}</Stack>
        </>
      )}

      <Divider sx={{ my: 1.5 }} />
      <Typography variant="subtitle2">{t('Discussion', '토론')}</Typography>
      <Stack spacing={1} sx={{ mt: 0.5 }}>
        {comments.slice().reverse().map((c) => <CommentCard key={c.id} c={c} onChanged={load} />)}
      </Stack>
      {d.canWrite && (
        <CommentBox
          placeholder={t('Ask or explain something about this line…', '이 줄에 대해 묻거나 설명해 주세요…')}
          onSend={async (text) => { await trApi.comment(d.key, { u, text }); load(); d.refresh(); }}
        />
      )}

      {history.length > 0 && (
        <>
          <Divider sx={{ my: 1.5 }} />
          <Typography variant="subtitle2" sx={{ mb: 0.5 }}>{t('History', '기록')}</Typography>
          <Stack spacing={1}>{history.map((e) => <EditCard key={e.id} e={e} onChanged={load} />)}</Stack>
        </>
      )}
    </Box>
  );
}
