// After release (tr_release.go): a published translation stays open on the desk and the published
// copy catches up with accepted fixes once a week. The released game ends with credits and a link
// back here (?from=game); these pieces tell players and proofreaders how it works.

import { useState } from 'react';
import { Alert, Button, Link, Typography } from '@mui/material';
import type { ReleaseInfo } from './api';
import { useT } from './i18n';

const LS_WELCOME = 'tr.fromGameSeen';

// "Mon 9 Nov" / "11월 9일 (월)" in the reader's time zone
export function releaseDay(iso: string | undefined, ko: boolean): string {
  if (!iso) return '';
  const d = new Date(iso.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(ko ? 'ko-KR' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

// One line for cards: "3 fixes waiting · next update Mon 9 Nov".
export function useReleaseLine(): (r: ReleaseInfo | null | undefined) => string {
  const t = useT();
  return (r) => {
    if (!r) return '';
    if (r.live) return t('Fixes go live as soon as they are accepted', '채택된 수정은 바로 반영돼요');
    const parts: string[] = [];
    const n = r.pending ?? 0;
    parts.push(n > 0 ? t(`${n} fix${n === 1 ? '' : 'es'} waiting`, `반영 대기 ${n}건`) : t('Up to date', '최신 상태'));
    if (r.next && n > 0) parts.push(t(`next update ${releaseDay(r.next, false)}`, `다음 업데이트 ${releaseDay(r.next, true)}`));
    else if (!r.next) parts.push(t('updates by hand', '수동 업데이트'));
    return parts.join(' · ');
  };
}

// Desk banner of a released game: where the released copy is and when fixes reach it.
export function ReleaseBanner({ r, coordinator, compact }: { r: ReleaseInfo; coordinator: boolean; compact?: boolean }) {
  const t = useT();
  const line = useReleaseLine();
  const n = r.pending ?? 0;
  const when = r.next ? t(`every Monday (next: ${releaseDay(r.next, false)})`, `매주 월요일 (다음: ${releaseDay(r.next, true)})`) : t('when the coordinator updates it', '코디네이터가 업데이트할 때');
  return (
    <Alert severity="success" sx={{ borderRadius: 0, py: 0 }}
      action={r.url ? (
        <Button size="small" color="inherit" variant="outlined" href={r.url} target="_blank" rel="noopener" sx={{ py: 0, textTransform: 'none', whiteSpace: 'nowrap' }}>
          {compact ? t('Play', '플레이') : t('Released version', '공개 버전')}
        </Button>
      ) : undefined}>
      {compact ? <>{t('Released, still open for fixes', '공개됨, 계속 수정 가능')} · {line(r)}</> : r.live
        ? t('Released. Still open for fixes: accepted ones show in the game at once.', '공개됨. 계속 수정할 수 있어요: 채택된 수정은 바로 게임에 반영돼요.')
        : <>
          {t(`Released. Still open for fixes: accepted ones go into the game ${when}.`, `공개됨. 계속 수정할 수 있어요: 채택된 수정은 ${when} 게임에 반영돼요.`)}
          {' '}
          {n > 0
            ? t(`${n} fix${n === 1 ? '' : 'es'} waiting for the next update.`, `다음 업데이트 대기 ${n}건.`)
            : t('The released game is up to date.', '공개 버전은 최신 상태예요.')}
        </>}
      {coordinator && r.blocked && (
        <Typography component="span" variant="body2" sx={{ color: 'warning.main', ml: 0.5 }}>
          {t(`Next update is stuck: ${r.blocked}.`, `다음 업데이트 막힘: ${r.blocked}.`)}
        </Typography>
      )}
    </Alert>
  );
}

// Visitors from the credits row of a released game (?from=game): what to do here, once.
export function FromGameWelcome({ phone }: { phone: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(() => {
    if (new URLSearchParams(window.location.search).get('from') !== 'game') return false;
    try { return localStorage.getItem(LS_WELCOME) !== 'done'; } catch { return true; }
  });
  if (!open) return null;
  const close = () => {
    setOpen(false);
    try { localStorage.setItem(LS_WELCOME, 'done'); } catch { /* storage off */ }
  };
  return (
    <Alert severity="info" onClose={close} sx={{ borderRadius: 0, py: 0 }}>
      <b>{t('Thanks for playing!', '플레이해 주셔서 감사해요!')}</b>{' '}
      {phone
        ? t('Tap the eyedropper, then a line in the game, to suggest a better translation.',
          '스포이트를 누르고 게임 속 문장을 눌러 더 나은 번역을 제안해 주세요.')
        : t('Found a line that reads wrong? Click the eyedropper, then the text in the game, and suggest a better one. Others vote; accepted fixes go into the game every week.',
          '어색한 문장을 찾으셨나요? 스포이트를 누르고 게임 속 문장을 클릭해 더 나은 번역을 제안해 주세요. 다른 사람들이 투표하고, 채택된 수정은 매주 게임에 반영돼요.')}
      {' '}
      <Link component="button" variant="body2" onClick={close} sx={{ verticalAlign: 'baseline' }}>{t('Got it', '알겠어요')}</Link>
    </Alert>
  );
}
