// Quick fixes in bulk: "bad translation \\ better version \\ why", one per line. Each line is
// matched against the CURRENT translations; lines that match nothing go to the wall as "not found"
// so a coordinator (or the LLM wishes pass) can place them.

import { useMemo, useState } from 'react';
import { Alert, Box, Button, Checkbox, FormControlLabel, Radio, Stack, TextField, Typography } from '@mui/material';
import { ApiError, trApi } from './api';
import { useDesk } from './deskContext';
import { useT } from './i18n';
import { QuickLine, QuickMatch, matchQuick, parseQuick, readable } from './text';

interface Row { q: QuickLine; matches: QuickMatch[]; pick: string | null; all: boolean }

export default function QuickFixPanel() {
  const t = useT();
  const d = useDesk();
  const [input, setInput] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const parsed = useMemo(() => parseQuick(input), [input]);

  const check = () => {
    setRows(parsed.lines.map((q) => {
      const matches = matchQuick(q, d.units, (u) => d.current(u.u));
      return { q, matches, pick: matches.find((m) => m.next !== null)?.u ?? null, all: false };
    }));
  };

  const send = async () => {
    if (!rows) return;
    setBusy(true);
    const items: { u: string; text: string; reason: string }[] = [];
    const unmatched: string[] = [];
    for (const r of rows) {
      const targets = r.all ? r.matches.filter((m) => m.next !== null) : r.matches.filter((m) => m.u === r.pick && m.next !== null);
      if (!targets.length) { unmatched.push(r.q.raw); continue; }
      for (const m of targets) items.push({ u: m.u, text: m.next as string, reason: r.q.why });
    }
    try {
      let posted = 0;
      for (let i = 0; i < items.length; i += 300) {
        const res = await trApi.suggest(d.key, items.slice(i, i + 300), { source: 'quick' });
        posted += res.items.length;
      }
      for (const line of unmatched) await trApi.comment(d.key, { kind: 'unmatched', text: line });
      d.toast(t(`${posted} suggestions posted${unmatched.length ? `, ${unmatched.length} not found → wall` : ''}`,
        `제안 ${posted}개 등록${unmatched.length ? `, 못 찾은 ${unmatched.length}개는 게시판으로` : ''}`), 'success');
      setInput('');
      setRows(null);
      d.refresh();
    } catch (e) {
      d.toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const setRow = (i: number, patch: Partial<Row>) => setRows((rs) => rs && rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <Box sx={{ p: 1.5 }}>
      <Typography variant="body2" sx={{ mb: 1 }}>
        {t('One fix per line. Copy the bad text from the game exactly as it is shown:', '한 줄에 하나씩. 게임에 보이는 어색한 문장을 그대로 복사하세요:')}
      </Typography>
      <Box sx={{ fontFamily: 'monospace', fontSize: 13, p: 1, bgcolor: 'action.hover', borderRadius: 1, mb: 1 }}>
        {t('bad translation \\\\ better version \\\\ why', '어색한 번역 \\\\ 고친 문장 \\\\ 이유')}
      </Box>
      <TextField
        multiline minRows={5} maxRows={16} fullWidth size="small" value={input}
        onChange={(e) => { setInput(e.target.value); setRows(null); }}
        placeholder={t('The dragon eated the knight \\\\ The dragon ate the knight \\\\ past tense', '드래곤이 기사를 먹었다요 \\\\ 드래곤이 기사를 먹었다 \\\\ 어미가 이상함')}
        disabled={!d.canWrite}
      />
      {parsed.errors.length > 0 && (
        <Alert severity="warning" sx={{ mt: 1, py: 0 }}>
          {t(`Lines ${parsed.errors.join(', ')} have no \\\\ separator.`, `${parsed.errors.join(', ')}번째 줄에 \\\\ 구분자가 없어요.`)}
        </Alert>
      )}
      <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
        <Button variant="outlined" size="small" disabled={!parsed.lines.length || !d.canWrite} onClick={check}>{t('Check', '확인')}</Button>
        {rows && <Button variant="contained" size="small" disabled={busy} onClick={send}>{t('Send all', '모두 보내기')}</Button>}
      </Stack>

      {rows && (
        <Stack spacing={1} sx={{ mt: 1.5 }}>
          {rows.map((r, i) => (
            <Box key={i} sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1 }}>
              <Typography variant="caption" color="text.secondary">#{r.q.line}</Typography>
              <Typography variant="body2"><s>{r.q.bad}</s> → <b>{r.q.good}</b>{r.q.why ? ` – ${r.q.why}` : ''}</Typography>
              {r.matches.length === 0 && (
                <Alert severity="info" sx={{ mt: 0.5, py: 0 }}>{t('Not found in the translation – it will be posted to the wall for a human to place.', '번역에서 찾지 못했어요. 게시판에 올려서 사람이 처리합니다.')}</Alert>
              )}
              {r.matches.length > 1 && (
                <FormControlLabel
                  control={<Checkbox size="small" checked={r.all} onChange={(e) => setRow(i, { all: e.target.checked })} />}
                  label={<Typography variant="caption">{t(`Fix all ${r.matches.length} places`, `${r.matches.length}곳 모두 고치기`)}</Typography>}
                />
              )}
              {r.matches.slice(0, 6).map((m) => {
                const unit = d.unitById.get(m.u);
                return (
                  <Stack key={m.u} direction="row" alignItems="flex-start" spacing={0.5}>
                    {r.matches.length > 1 && !r.all && <Radio size="small" checked={r.pick === m.u} onChange={() => setRow(i, { pick: m.u })} sx={{ p: 0.25 }} />}
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{unit?.ctx}</Typography>
                      <Typography variant="caption" sx={{ display: 'block' }} noWrap>{readable(m.cur).slice(0, 160)}</Typography>
                      {m.next === null && (
                        <Typography variant="caption" color="warning.main">
                          {t('Found only with formatting in between – open the line to fix by hand.', '서식 때문에 자동으로 못 고쳐요. 줄을 열어 직접 고쳐 주세요.')}{' '}
                          <Button size="small" onClick={() => d.openUnit(m.u)}>{t('Open', '열기')}</Button>
                        </Typography>
                      )}
                    </Box>
                  </Stack>
                );
              })}
              {r.matches.length > 6 && <Typography variant="caption" color="text.secondary">+{r.matches.length - 6}</Typography>}
            </Box>
          ))}
        </Stack>
      )}
    </Box>
  );
}
