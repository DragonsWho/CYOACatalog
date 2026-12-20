// waitFolder: the bell – "tell me when this game is updated". The game page's button, the catalog card's mark,
// the explainer of the "Waiting for updates" folder. The server side: game_update_watch.go (library.wait_at).

import { useState } from 'react';
import { Box, IconButton, Stack, Tooltip, Typography, alpha } from '@mui/material';
import NotificationsNoneRoundedIcon from '@mui/icons-material/NotificationsNoneRounded';
import NotificationsActiveRoundedIcon from '@mui/icons-material/NotificationsActiveRounded';
import { useLibActions, useLibStore } from './store';
import { useLib } from './flags';
import { WAIT } from './ui';

// One swing of a hand bell, hung from its top.
const ring = {
  '@keyframes libBellRing': {
    '0%': { transform: 'rotate(0)' }, '12%': { transform: 'rotate(18deg)' }, '26%': { transform: 'rotate(-15deg)' },
    '40%': { transform: 'rotate(10deg)' }, '54%': { transform: 'rotate(-6deg)' }, '68%': { transform: 'rotate(3deg)' }, '100%': { transform: 'rotate(0)' },
  },
  '@keyframes libBellGlow': {
    '0%': { boxShadow: `0 0 0 0 ${alpha(WAIT, 0.45)}` }, '100%': { boxShadow: `0 0 0 12px ${alpha(WAIT, 0)}` },
  },
};

export const WAIT_TITLE = 'Waiting for updates';

// The bell exists with the switch on and an account (a guest has nobody to notify).
export function useBellOn(): boolean {
  const { on } = useLib();
  const S = useLibStore();
  return on('waitFolder') && S.signedIn !== false;
}

// The explainer: the folder's tooltip, the button's tooltip when it is off, the empty folder.
export function WaitExplainer({ compact = false }: { compact?: boolean }) {
  return (
    <Stack spacing={0.75} sx={{ maxWidth: 290, py: 0.25 }}>
      <Stack direction="row" alignItems="center" spacing={0.75}>
        <NotificationsActiveRoundedIcon sx={{ fontSize: 18, color: WAIT }} />
        <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>{WAIT_TITLE}</Typography>
      </Stack>
      <Typography sx={{ fontSize: 12.5, lineHeight: 1.45 }}>
        Games whose next version you are looking forward to. When the author updates one of them, you get a
        notification in the bell – and a push, if push notifications are on.
      </Typography>
      {!compact && (
        <Typography sx={{ fontSize: 12, lineHeight: 1.45, color: 'rgba(255,255,255,.7)' }}>
          Ring the bell on a game page or in a card’s menu, or drop a card here. A game updated since you started
          waiting is marked “Updated”. Only you see this folder.
        </Typography>
      )}
    </Stack>
  );
}

// The game page: next to the heart and the bookmark.
export function WaitButton({ id }: { id: string }) {
  const A = useLibActions();
  const on = A.isWaiting(id);
  const [rang, setRang] = useState(0);
  return (
    <Tooltip arrow title={on
      ? <Box sx={{ maxWidth: 240 }}><b>You will be notified</b> when this game is updated. Click to stop.</Box>
      : <WaitExplainer compact />}>
      <IconButton size="small" aria-label={on ? 'Stop update notifications' : 'Notify me when this game is updated'} aria-pressed={on}
        onClick={() => { if (A.toggleWait(id)) setRang((n) => n + 1); }}
        sx={{
          ...ring, width: 36, height: 36, color: on ? WAIT : 'primary.light', transition: 'background-color .2s, color .2s',
          bgcolor: on ? alpha(WAIT, 0.12) : 'transparent',
          '&:hover': { bgcolor: on ? alpha(WAIT, 0.2) : 'action.hover' },
          animation: rang ? 'libBellGlow .7s ease-out' : undefined,
        }}>
        <Box key={rang} sx={{ display: 'flex', transformOrigin: '50% 8%', animation: rang ? 'libBellRing .9s ease-in-out' : undefined }}>
          {on ? <NotificationsActiveRoundedIcon /> : <NotificationsNoneRoundedIcon />}
        </Box>
      </IconButton>
    </Tooltip>
  );
}

// A catalog card's mark: shown only while waiting; a click stops it (with Undo).
export function WaitMark({ id, sx, fs }: { id: string; sx: object; fs: number }) {
  const A = useLibActions();
  if (!A.isWaiting(id)) return null;
  return (
    <Tooltip title="Waiting for updates – click to stop" arrow>
      <IconButton size="small" aria-label="Stop update notifications"
        onClick={(ev) => { ev.preventDefault(); ev.stopPropagation(); A.toggleWait(id); }}
        sx={{ ...sx, p: 0, color: WAIT, '&:hover': { bgcolor: 'rgba(0,0,0,.8)' } }}>
        <NotificationsActiveRoundedIcon sx={{ fontSize: fs }} />
      </IconButton>
    </Tooltip>
  );
}
