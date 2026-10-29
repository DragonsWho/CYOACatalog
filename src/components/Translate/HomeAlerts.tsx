// What the coordinator must fix at home, from /api/tr/me (coordinators only): Claude logged out on a
// machine of the agent console, or the always-on worker gone silent. Shown on the hub and the
// coordinator's page; the fix is done over WireGuard (terminal / console), never through the site.
// claude-login-soon comes 3 days before the login runs out (agent.py reads its expiry).

import { Alert, Stack } from '@mui/material';
import type { HomeAlert } from './api';
import { useT } from './i18n';

export default function HomeAlerts({ alerts }: { alerts?: HomeAlert[] }) {
  const t = useT();
  if (!alerts?.length) return null;
  return (
    <Stack spacing={1} sx={{ mb: 1.5 }}>
      {alerts.map((a) => (
        <Alert key={`${a.worker}:${a.alert}`} severity={a.alert === 'claude-login' ? 'error' : 'warning'}>
          {a.alert === 'claude-login'
            ? t(`Claude on ${a.worker} is logged out – the agent can't work. Open the terminal (WireGuard), run claude and do /login.`,
              `${a.worker}의 Claude가 로그아웃됐어요 – 에이전트가 일할 수 없어요. 터미널(WireGuard)에서 claude를 실행하고 /login 하세요.`)
            : a.alert === 'claude-login-soon'
              ? t(`Claude's login on ${a.worker} runs out within 3 days. Log in again ahead of time: terminal (WireGuard) → claude → /login.`,
                `${a.worker}의 Claude 로그인이 3일 안에 만료돼요. 미리 다시 로그인하세요: 터미널(WireGuard) → claude → /login.`)
            : a.alert === 'offline'
              ? t(`The home server ${a.worker} is silent for over 10 minutes: imports and publishing wait.`,
                `홈 서버 ${a.worker}가 10분 넘게 응답이 없어요: 가져오기와 게시가 대기 중이에요.`)
              : `${a.worker}: ${a.alert}`}
        </Alert>
      ))}
    </Stack>
  );
}
