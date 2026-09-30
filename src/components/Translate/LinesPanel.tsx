// All lines of the game in game order: search + filters, click opens the line.

import { useDeferredValue, useMemo, useState } from 'react';
import { Box, Button, Chip, InputAdornment, Stack, TextField, Typography } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import { useDesk } from './deskContext';
import { useT } from './i18n';
import { isLeftover, readable } from './text';
import { CommentsIcon, IconChip, OpenSuggestionsIcon } from './icons';

type Filter = 'all' | 'unseen' | 'edited' | 'open' | 'disputed' | 'leftover' | 'comments';
const PAGE = 150;

const clamp = (lines: number) => ({
  display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical' as const, overflow: 'hidden',
});

export default function LinesPanel() {
  const t = useT();
  const d = useDesk();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [limit, setLimit] = useState(PAGE);
  const dq = useDeferredValue(q.trim().toLowerCase());

  const rows = useMemo(() => d.units.filter((u) => {
    const cur = d.current(u.u);
    const s = d.stat(u.u);
    switch (filter) {
      case 'unseen': if (d.seen.has(u.u)) return false; break;
      case 'edited': if (!d.isEdited(u.u)) return false; break;
      case 'open': if (!s.open) return false; break;
      case 'disputed': if (!s.disputed) return false; break;
      case 'leftover': if (!isLeftover(d.srcLang, d.dstLang, u.src, cur)) return false; break;
      case 'comments': if (!s.comments) return false; break;
    }
    if (!dq) return true;
    return u.src.toLowerCase().includes(dq) || cur.toLowerCase().includes(dq) || (u.ctx ?? '').toLowerCase().includes(dq);
  }), [d, filter, dq]);

  const chips: [Filter, string][] = [
    ['all', t('All', '전체')],
    ['unseen', t('Not read by me', '안 읽음')],
    ['open', t('Suggestions', '제안')],
    ['disputed', t('Disputed', '논쟁')],
    ['comments', t('Discussed', '댓글')],
    ['edited', t('Changed', '수정됨')],
    ['leftover', t('Untranslated', '미번역')],
  ];

  return (
    <Box sx={{ p: 1.5 }}>
      <TextField
        size="small" fullWidth value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }}
        placeholder={t('Search original or translation', '원문 또는 번역 검색')}
        InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
      />
      <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ my: 1 }}>
        {chips.map(([f, label]) => (
          <Chip key={f} size="small" label={label} color={filter === f ? 'primary' : 'default'} onClick={() => { setFilter(f); setLimit(PAGE); }} />
        ))}
      </Stack>
      <Typography variant="caption" color="text.secondary">{rows.length} / {d.units.length}</Typography>
      <Stack spacing={0.5} sx={{ mt: 0.5 }}>
        {rows.slice(0, limit).map((u) => {
          const cur = d.current(u.u);
          const s = d.stat(u.u);
          const left = isLeftover(d.srcLang, d.dstLang, u.src, cur);
          return (
            <Box
              key={u.u}
              onClick={() => d.openUnit(u.u)}
              sx={{
                p: 0.75, borderRadius: 1, cursor: 'pointer', border: 1, borderColor: 'divider',
                '&:hover': { bgcolor: 'action.hover' },
                borderLeft: 3, borderLeftColor: s.disputed ? 'warning.main' : s.open ? 'info.main' : d.isEdited(u.u) ? 'success.main' : 'divider',
              }}
            >
              <Stack direction="row" spacing={0.5} alignItems="center">
                <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }} noWrap>{u.ctx}</Typography>
                {!d.seen.has(u.u) && <Box sx={{ width: 6, height: 6, borderRadius: 3, bgcolor: 'primary.main' }} title={t('not read yet', '아직 안 읽음')} />}
                {!!s.open && <IconChip icon={OpenSuggestionsIcon} label={s.open} sx={{ height: 16, fontSize: 10, '& .MuiChip-icon': { fontSize: 11 } }} />}
                {!!s.comments && <IconChip icon={CommentsIcon} variant="outlined" label={s.comments} sx={{ height: 16, fontSize: 10, '& .MuiChip-icon': { fontSize: 11 } }} />}
                {left && <Chip size="small" color="error" variant="outlined" label="!" sx={{ height: 16, fontSize: 10 }} />}
              </Stack>
              <Typography variant="caption" color="text.secondary" sx={{ ...clamp(1), display: '-webkit-box' }}>{readable(u.src)}</Typography>
              <Typography variant="body2" sx={clamp(2)}>{cur ? readable(cur) : left
                ? <Box component="em" sx={{ color: 'error.main' }}>{t('not translated yet', '아직 번역 안 됨')}</Box>
                : <Box component="span" sx={{ color: 'text.secondary' }} title={t('Kept as in the original', '원문 그대로')}>{readable(u.src)}</Box>}</Typography>
            </Box>
          );
        })}
      </Stack>
      {rows.length > limit && (
        <Button fullWidth size="small" sx={{ mt: 1 }} onClick={() => setLimit((l) => l + PAGE)}>{t('Show more', '더 보기')}</Button>
      )}
    </Box>
  );
}
