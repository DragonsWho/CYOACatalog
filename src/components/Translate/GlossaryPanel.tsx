// Glossary (terms, point names, ICC ids) + find/replace over the whole translation (trusted+).
// On a phone the kind picker gets its own row, so Original and Translation fit.

import { useContext, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, Divider, FormControlLabel, IconButton, MenuItem, Select, Stack, TextField, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import type { Theme } from '@mui/material/styles';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import { AuthContext } from '../../pocketbase/pocketbase';
import { ApiError, GlossaryEntry, trApi } from './api';
import { Diff } from './diff';
import { useDesk } from './deskContext';
import { useT } from './i18n';

type Draft = Partial<GlossaryEntry>;

export default function GlossaryPanel() {
  const t = useT();
  const d = useDesk();
  const stack = useMediaQuery((th: Theme) => th.breakpoints.down('sm'));
  const { user } = useContext(AuthContext);
  const [draft, setDraft] = useState<Draft>({ kind: 'term' });
  const [busy, setBusy] = useState(false);

  // How many lines use each term in the original, and how many of those miss the agreed translation.
  const usage = useMemo(() => {
    const m = new Map<string, { n: number; miss: number }>();
    for (const g of d.glossary) {
      if (g.kind === 'id') continue;
      let n = 0, miss = 0;
      for (const u of d.units) {
        if (!u.src.includes(g.src)) continue;
        n++;
        if (!d.current(u.u).includes(g.dst)) miss++;
      }
      m.set(g.id, { n, miss });
    }
    return m;
  }, [d]);

  const save = async () => {
    setBusy(true);
    try {
      await trApi.glossarySave(d.key, draft);
      setDraft({ kind: draft.kind });
      d.refresh();
    } catch (e) {
      d.toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const del = async (id: string) => {
    try { await trApi.glossaryDelete(id); d.refresh(); } catch (e) { d.toast(String((e as Error).message), 'error'); }
  };
  const kindLabel = (k: string) => ({ term: t('term', '용어'), point: t('points', '포인트'), id: 'id' } as Record<string, string>)[k] ?? k;

  return (
    <Box sx={{ p: 1.5 }}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {t('Agreed translations of names and terms. Orange = lines where the original has the term but the translation does not use the agreed word.',
          '이름과 용어의 합의된 번역입니다. 주황색 = 원문에는 용어가 있는데 번역에 합의된 단어가 없는 줄.')}
      </Typography>
      <Stack spacing={0.5}>
        {d.glossary.map((g) => {
          const us = usage.get(g.id);
          return (
            <Stack key={g.id} direction="row" spacing={0.75} alignItems="center" sx={{ border: 1, borderColor: 'divider', borderRadius: 1, px: 1, py: 0.5 }}>
              <Chip size="small" label={kindLabel(g.kind)} sx={{ height: 18, fontSize: 10 }} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" noWrap><b>{g.src}</b> → {g.dst}</Typography>
                {(g.note || g.wrong) && (
                  <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                    {g.wrong ? `✗ ${g.wrong}` : ''}{g.wrong && g.note ? ' · ' : ''}{g.note}
                  </Typography>
                )}
              </Box>
              {us && <Chip size="small" color={us.miss ? 'warning' : 'default'} label={us.miss ? `${us.miss}/${us.n}` : us.n} sx={{ height: 18, fontSize: 10 }} />}
              {(d.canModerate || (!!user && g.author_id === user.id)) && (
                <>
                  <IconButton size="small" onClick={() => setDraft(g)}><EditOutlinedIcon fontSize="inherit" /></IconButton>
                  <IconButton size="small" onClick={() => del(g.id)}><DeleteOutlineIcon fontSize="inherit" /></IconButton>
                </>
              )}
            </Stack>
          );
        })}
        {d.glossary.length === 0 && <Typography variant="body2" color="text.secondary">{t('Empty so far.', '아직 비어 있어요.')}</Typography>}
      </Stack>

      {d.canWrite && (
        <Box sx={{ mt: 1.5, p: 1, border: 1, borderColor: 'divider', borderRadius: 1 }}>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>{draft.id ? t('Edit entry', '항목 수정') : t('Add entry', '항목 추가')}</Typography>
          <Stack spacing={1}>
            <Stack direction="row" spacing={1} flexWrap={stack ? 'wrap' : undefined} useFlexGap={stack}>
              <Select size="small" value={draft.kind ?? 'term'} onChange={(e) => setDraft({ ...draft, kind: e.target.value as GlossaryEntry['kind'] })} sx={{ minWidth: 110, ...(stack ? { flexBasis: '100%' } : {}) }}>
                <MenuItem value="term">{t('term / name', '용어/이름')}</MenuItem>
                <MenuItem value="point">{t('point name', '포인트 이름')}</MenuItem>
                <MenuItem value="id">{t('choice id', '선택지 id')}</MenuItem>
              </Select>
              <TextField size="small" label={t('Original', '원문')} value={draft.src ?? ''} onChange={(e) => setDraft({ ...draft, src: e.target.value })} sx={{ flex: 1 }} />
              <TextField size="small" label={t('Translation', '번역')} value={draft.dst ?? ''} onChange={(e) => setDraft({ ...draft, dst: e.target.value })} sx={{ flex: 1 }} />
            </Stack>
            <TextField size="small" label={stack ? t('Wrong variants, comma-separated', '잘못된 표기, 쉼표로 구분') : t('Wrong variants in the translation (comma-separated)', '번역에 쓰인 잘못된 표기 (쉼표로 구분)')} value={draft.wrong ?? ''} onChange={(e) => setDraft({ ...draft, wrong: e.target.value })} />
            <TextField size="small" label={t('Note', '메모')} value={draft.note ?? ''} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
            {draft.kind === 'id' && (
              <Typography variant="caption" color="text.secondary">
                {t('Choice ids show up in shared builds. They are renamed everywhere when the game is exported, not live here.',
                  '선택지 id는 공유된 빌드에 보입니다. 여기서 바로 바뀌지 않고, 게임을 내보낼 때 모든 곳에서 바뀝니다.')}
              </Typography>
            )}
            <Stack direction="row" spacing={1}>
              <Button variant="contained" size="small" disabled={busy || !draft.src?.trim() || !draft.dst?.trim()} onClick={save} sx={{ textTransform: 'none' }}>{t('Save', '저장')}</Button>
              {draft.id && <Button size="small" onClick={() => setDraft({ kind: 'term' })} sx={{ textTransform: 'none' }}>{t('Cancel', '취소')}</Button>}
            </Stack>
          </Stack>
        </Box>
      )}

      {d.canModerate && (
        <>
          <Divider sx={{ my: 2 }} />
          <ReplaceTool presets={d.glossary.filter((g) => g.wrong).flatMap((g) => g.wrong.split(',').map((w) => ({ from: w.trim(), to: g.dst }))).filter((p) => p.from)} />
        </>
      )}
    </Box>
  );
}

function ReplaceTool({ presets }: { presets: { from: string; to: string }[] }) {
  const t = useT();
  const d = useDesk();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [ci, setCi] = useState(true);
  const [whole, setWhole] = useState(true);
  const [matches, setMatches] = useState<{ u: string; before: string; after: string; n: number }[] | null>(null);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const preview = async () => {
    setBusy(true);
    try {
      const r = await trApi.replace(d.key, { from, to, ignore_case: ci, whole_word: whole, dry: true });
      setMatches(r.matches ?? []);
      setSkip(new Set());
    } catch (e) {
      d.toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const apply = async () => {
    if (!matches) return;
    setBusy(true);
    try {
      const units = matches.map((m) => m.u).filter((u) => !skip.has(u));
      const r = await trApi.replace(d.key, { from, to, ignore_case: ci, whole_word: whole, units });
      d.toast(t(`Applied to ${r.applied} lines (pack ${r.pack}, revertable on the wall)`, `${r.applied}줄에 반영 (묶음 ${r.pack}, 게시판에서 되돌릴 수 있음)`), 'success');
      setMatches(null);
      d.refresh();
    } catch (e) {
      d.toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box>
      <Typography variant="subtitle2">{t('Find & replace in the translation', '번역 전체에서 찾아 바꾸기')}</Typography>
      <Typography variant="caption" color="text.secondary">
        {t('Only text is changed, never HTML tags. Everything goes in as one pack you can revert.', 'HTML 태그는 건드리지 않고 글자만 바꿉니다. 한 묶음으로 반영되어 되돌릴 수 있어요.')}
      </Typography>
      {presets.length > 0 && (
        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ my: 0.5 }}>
          {presets.map((p) => <Chip key={p.from + p.to} size="small" label={`${p.from} → ${p.to}`} onClick={() => { setFrom(p.from); setTo(p.to); setMatches(null); }} />)}
        </Stack>
      )}
      <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
        <TextField size="small" label={t('Find', '찾기')} value={from} onChange={(e) => { setFrom(e.target.value); setMatches(null); }} sx={{ flex: 1 }} />
        <TextField size="small" label={t('Replace with', '바꾸기')} value={to} onChange={(e) => { setTo(e.target.value); setMatches(null); }} sx={{ flex: 1 }} />
      </Stack>
      <Stack direction="row" spacing={1} alignItems="center">
        <FormControlLabel control={<Checkbox size="small" checked={ci} onChange={(e) => { setCi(e.target.checked); setMatches(null); }} />} label={<Typography variant="caption">{t('ignore case', '대소문자 무시')}</Typography>} />
        <FormControlLabel control={<Checkbox size="small" checked={whole} onChange={(e) => { setWhole(e.target.checked); setMatches(null); }} />} label={<Typography variant="caption">{t('whole word', '단어 단위')}</Typography>} />
        <Box sx={{ flex: 1 }} />
        <Button size="small" variant="outlined" disabled={busy || !from.trim()} onClick={preview}>{t('Preview', '미리보기')}</Button>
      </Stack>
      {matches && (
        <Box sx={{ mt: 1 }}>
          {matches.length === 0 ? <Alert severity="info" sx={{ py: 0 }}>{t('No matches.', '일치하는 항목이 없어요.')}</Alert> : (
            <>
              <Stack direction="row" alignItems="center" spacing={1}>
                <Typography variant="body2" sx={{ flex: 1 }}>{t(`${matches.length - skip.size} of ${matches.length} lines`, `${matches.length}줄 중 ${matches.length - skip.size}줄`)}</Typography>
                <Button size="small" variant="contained" color="warning" disabled={busy || skip.size === matches.length} onClick={apply}>{t('Apply', '반영')}</Button>
              </Stack>
              <Stack spacing={0.5} sx={{ mt: 1, maxHeight: 420, overflow: 'auto' }}>
                {matches.map((m) => (
                  <Stack key={m.u} direction="row" spacing={0.5} alignItems="flex-start" sx={{ opacity: skip.has(m.u) ? 0.4 : 1 }}>
                    <Tooltip title={t('Include this line', '이 줄 포함')}>
                      <Checkbox size="small" sx={{ p: 0.25 }} checked={!skip.has(m.u)} onChange={(e) => {
                        const s = new Set(skip);
                        if (e.target.checked) s.delete(m.u); else s.add(m.u);
                        setSkip(s);
                      }} />
                    </Tooltip>
                    <Box sx={{ flex: 1, minWidth: 0, maxHeight: 120, overflow: 'hidden' }}><Diff before={m.before} after={m.after} /></Box>
                  </Stack>
                ))}
              </Stack>
            </>
          )}
        </Box>
      )}
    </Box>
  );
}
