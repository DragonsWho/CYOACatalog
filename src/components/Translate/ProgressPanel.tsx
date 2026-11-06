// Progress of the game: reading coverage, fixes, disputes, sign-offs → "ready"; my part; leaderboard.
// A passed deadline says so in words; a guest is told that reading is not saved.

import { useState } from 'react';
import { Alert, Box, Button, LinearProgress, Stack, Typography } from '@mui/material';
import { ApiError, trApi } from './api';
import { useDesk } from './deskContext';
import { Leaderboard } from './TranslateHub';
import { useT } from './i18n';
import { deadlineLeft } from './progress';
import { DeadlineIcon, IconChip, LinesIcon, OpenSuggestionsIcon, ReadersIcon, ReadIcon, SignoffIcon, TodoIcon } from './icons';

export default function ProgressPanel() {
  const t = useT();
  const d = useDesk();
  const p = d.st.progress;
  const [busy, setBusy] = useState(false);
  const pct = (n: number) => (p.total ? Math.round((n / p.total) * 100) : 0);
  const mine = d.myRead;
  // the server counts a sign-off only after this many lines read (most of what anyone could reach)
  const need = d.readNeed;
  const left = Math.max(0, need - mine);
  const signed = !!d.st.my_signed;
  const timeLeft = deadlineLeft(d.st.project.deadline);
  const guest = d.role === 'guest';

  const sign = async (on: boolean) => {
    setBusy(true);
    try {
      if (on) await d.flushSeen();
      await trApi.signoff(d.key, on);
      d.toast(on ? t('Thank you! Signed.', '고마워요! 서명했어요.') : t('Sign-off withdrawn', '서명을 취소했어요'), 'success');
      d.refresh();
    } catch (e) {
      d.toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const checks: [boolean, string][] = [
    [p.signoffs.length >= p.need_signoffs, t(`${p.signoffs.length}/${p.need_signoffs} proofreaders finished the game`, `검수자 ${p.signoffs.length}/${p.need_signoffs}명이 끝까지 플레이`)],
    [p.disputed === 0, p.disputed ? t(`${p.disputed} disputed lines to settle`, `해결할 논쟁 ${p.disputed}줄`) : t('No open disputes', '남은 논쟁 없음')],
    [p.leftover === 0, p.leftover ? t(`${p.leftover} lines still in the original language`, `원문 언어가 남은 줄 ${p.leftover}개`) : t('Everything translated', '모두 번역됨')],
  ];

  return (
    <Box sx={{ p: 1.5 }}>
      {p.ready
        ? <Alert severity="success" sx={{ mb: 1.5 }}>{t('Ready! This translation goes to publication.', '완료! 이 번역은 게시됩니다.')}</Alert>
        : timeLeft && (timeLeft === 'time is up'
          ? <Alert severity="warning" icon={<DeadlineIcon fontSize="inherit" />} sx={{ mb: 1.5 }}>{t('This week’s deadline has passed – edits are still open until the coordinator closes the game.', '이번 주 마감이 지났어요. 코디네이터가 닫을 때까지 수정할 수 있어요.')}</Alert>
          : <Alert severity="info" icon={<DeadlineIcon fontSize="inherit" />} sx={{ mb: 1.5 }}>{t(`${timeLeft} left this week`, `이번 주 남은 시간 ${timeLeft}`)}</Alert>)}

      <Stack spacing={0.5} sx={{ mb: 2 }}>
        {checks.map(([ok, label]) => (
          <Stack key={label} direction="row" spacing={0.75} alignItems="center">
            {ok ? <SignoffIcon fontSize="small" color="success" /> : <TodoIcon fontSize="small" color="disabled" />}
            <Typography variant="body2">{label}</Typography>
          </Stack>
        ))}
      </Stack>

      <Stat label={t('Read by at least one', '한 명 이상 읽음')} n={p.seen1} total={p.total} />
      <Stat label={t('Read by two or more', '두 명 이상 읽음')} n={p.seen2} total={p.total} />
      <Stat label={t('Changed by proofreaders', '검수자가 수정')} n={p.edited} total={p.total} />
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
        <IconChip icon={OpenSuggestionsIcon} label={`${t('open suggestions', '진행 중 제안')} ${p.open}`} />
        <IconChip icon={ReadersIcon} label={`${t('readers', '읽은 사람')} ${p.readers}`} />
        <IconChip icon={LinesIcon} label={`${t('lines', '줄')} ${p.total}`} />
      </Stack>
      {p.signoffs.length > 0 && (
        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 1 }}>
          <SignoffIcon fontSize="small" color="success" />
          <Typography variant="body2">{p.signoffs.map((s) => s.user).join(', ')}</Typography>
        </Stack>
      )}

      <Box data-tour="points" sx={{ mt: 2, p: 1.5, border: 1, borderColor: 'divider', borderRadius: 1 }}>
        <Typography variant="subtitle2">{t('My part', '내 기여')}</Typography>
        {guest ? (
          <Typography variant="body2" sx={{ mb: 1 }}>
            {t('Reading without an account is not saved. Sign in, and every line that appears on your screen counts towards the game and your points.',
              '로그인하지 않으면 읽은 줄이 저장되지 않아요. 로그인하면 화면에 나온 줄이 모두 게임 진행과 점수에 반영됩니다.')}
          </Typography>
        ) : (
          <Typography variant="body2" sx={{ mb: 1 }}>{t(`I have read ${mine} of ${p.total} lines (${pct(mine)}%).`, `${p.total}줄 중 ${mine}줄 읽음 (${pct(mine)}%).`)}</Typography>
        )}
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
          {t('A line counts as read when it stays on your screen in the game for a few seconds. Try different routes!',
            '게임 화면에 몇 초 동안 머문 줄은 읽은 것으로 셉니다. 다른 루트도 시도해 보세요!')}
        </Typography>
        {d.canWrite && (signed
          ? <Button size="small" onClick={() => sign(false)} disabled={busy} sx={{ textTransform: 'none' }}>{t('Withdraw my sign-off', '서명 취소')}</Button>
          : <>
            <Button variant="contained" size="small" color="success" startIcon={<SignoffIcon />} onClick={() => sign(true)} disabled={busy || left > 0} sx={{ textTransform: 'none' }}>{t('Finished the game', '게임을 끝냈어요')}</Button>
            {left > 0 && (
              <>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                  {t(`Read ${left} more lines to sign off (${mine} of ${need}).`, `서명하려면 ${left}줄 더 읽어 주세요 (${mine}/${need}).`)}
                </Typography>
                <Button size="small" variant="outlined" color="info" startIcon={<ReadIcon />} onClick={d.showUnread} sx={{ textTransform: 'none', mt: 0.5 }}>
                  {t('Show lines I have not read', '안 읽은 줄 보기')}
                </Button>
              </>
            )}
          </>)}
      </Box>

      <Box sx={{ mt: 2 }}><Leaderboard compact /></Box>
    </Box>
  );
}

function Stat({ label, n, total }: { label: string; n: number; total: number }) {
  const v = total ? Math.round((n / total) * 100) : 0;
  return (
    <Box sx={{ mb: 1 }}>
      <Stack direction="row" justifyContent="space-between">
        <Typography variant="body2">{label}</Typography>
        <Typography variant="body2" color="text.secondary">{n} · {v}%</Typography>
      </Stack>
      <LinearProgress variant="determinate" value={v} sx={{ height: 8, borderRadius: 4 }} />
    </Box>
  );
}
