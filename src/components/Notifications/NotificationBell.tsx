import React, { useContext, useEffect, useState, useSyncExternalStore } from 'react';
import {
  Badge,
  Box,
  CircularProgress,
  Divider,
  IconButton,
  Menu,
  MenuItem,
  Switch,
  Tooltip,
  Typography,
  useTheme,
} from '@mui/material';
import NotificationsNoneIcon from '@mui/icons-material/NotificationsNone';
import TuneIcon from '@mui/icons-material/Tune';
import { Link as RouterLink } from 'react-router-dom';
import { AuthContext, Notification, pb } from '../../pocketbase/pocketbase';
import { relativeTime } from '../CyoaPage/Comments/relativeTime';
import {
  fetchNotifications,
  isShoutNotification,
  markRead,
  notificationLink,
  notificationText,
} from './notificationsApi';
import { getAttention, subscribeAttention, startAttention, readNotificationTray } from './chatAttention';
import { thinScrollbar } from '../../styles/scrollbar';


interface NotificationBellProps {
  iconFontSize?: string;
  padding?: string;
}

const NotificationBell: React.FC<NotificationBellProps> = ({ iconFontSize, padding }) => {
  const { signedIn, user } = useContext(AuthContext);
  const theme = useTheme();

  const [anchorEl, setAnchorEl] = useState<null | HTMLElement>(null);
  const { count: unread } = useSyncExternalStore(subscribeAttention, getAttention);
  const [items, setItems] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(false);
  const open = Boolean(anchorEl);
  const [savingMute, setSavingMute] = useState(false);
  const [setAnchor, setSetAnchor] = useState<null | HTMLElement>(null); // the settings submenu
  // Shown only once the field exists in the schema (PB/add_build_notifications.py); the switch mirrors the account
  // record, the update response refreshes authStore → context.
  const canMuteBuilds = Boolean(user && 'mute_build_notifications' in user);
  const buildsOn = !user?.mute_build_notifications;
  const save = async (patch: Record<string, unknown>) => {
    if (!user || savingMute) return;
    setSavingMute(true);
    try {
      await pb.collection('users').update(user.id, patch);
    } catch {
    } finally {
      setSavingMute(false);
    }
  };
  const toggleBuilds = (on: boolean) => save({ mute_build_notifications: !on });
  // notify_off: kinds switched off (pb_scripts/2026-11-14_users_notify_off.py); the server skips them
  const canMute = Boolean(user && 'notify_off' in user);
  const kindOn = (kind: string) => !(user?.notify_off ?? []).includes(kind);
  const toggleKind = (kind: string, on: boolean) => {
    const off = (user?.notify_off ?? []).filter((k) => k !== kind);
    return save({ notify_off: on ? off : [...off, kind] });
  };
  const switches = [
    ...(canMuteBuilds ? [{ key: 'builds', title: 'Builds for my games', sub: 'Someone shares a build for a game you uploaded', on: buildsOn, set: toggleBuilds }] : []),
    ...(canMute ? [{ key: 'markup', title: 'Card markup', sub: 'Your fixes of game cards went out, were turned down or changed after you', on: kindOn('markup'), set: (v: boolean) => toggleKind('markup', v) }] : []),
    // game_update_watch.go: the waited games (Favorites bell) and, opted in, every liked game
    ...(canMute && user && 'notify_liked_updates' in user ? [
      { key: 'game_updated', title: 'Game updates', sub: 'A game you are waiting for (the bell in Favorites) got a new version', on: kindOn('game_updated'), set: (v: boolean) => toggleKind('game_updated', v) },
      { key: 'liked_updates', title: 'Updates of games I liked', sub: 'The same for every game you liked, bell or not', on: !!user.notify_liked_updates, set: (v: boolean) => save({ notify_liked_updates: v }) },
    ] : []),
  ];

  useEffect(() => startAttention(signedIn ? user?.id ?? '' : ''), [signedIn, user?.id]);

  const handleOpen = async (e: React.MouseEvent<HTMLElement>) => {
    setAnchorEl(e.currentTarget);
    setLoading(true);
    try {
      const res = await fetchNotifications();
      setItems(res.items);
      // Acknowledge everything through the loaded snapshot, including older unread rows hidden
      // behind the 20-item tray page. Arrivals during the request are newer than the snapshot
      // boundary and stay unread.
      if (res.items.length) {
        const marked = await markRead(res.items);
        readNotificationTray(
          res.items.filter((n) => marked.includes(n.id)),
          marked.length,
        );
      }
    } catch {
    } finally {
      setLoading(false);
    }
  };

  // Items are real links (middle-click = new tab). Chat ones point at the full /chat page with the
  // jump params; a plain left click instead opens the shoutbox drawer (ShoutboxButton listens) with
  // the message/channel so it can switch room and scroll like a quote click. Older notifications
  // lack these fields – the drawer just opens.
  const itemHref = (n: Notification) => {
    if (!isShoutNotification(n)) return notificationLink(n);
    const q = new URLSearchParams();
    if (n.shout_channel) q.set('channel', n.shout_channel);
    if (n.shout_message) q.set('message', n.shout_message);
    const qs = q.toString();
    return qs ? `/chat?${qs}` : '/chat';
  };
  const handleClick = (e: React.MouseEvent, n: Notification) => {
    setAnchorEl(null);
    if (!isShoutNotification(n)) return; // RouterLink navigates
    e.preventDefault();
    window.dispatchEvent(new CustomEvent('shoutbox:open', {
      detail: { messageId: n.shout_message, channelId: n.shout_channel },
    }));
  };

  if (!signedIn) return null;

  return (
    <>
      <Tooltip title="Notifications" arrow>
        <IconButton
          color="inherit"
          onClick={handleOpen}
          sx={{ padding }}
          aria-label="Notifications"
        >
          <Badge badgeContent={unread} color="error" max={99}>
            <NotificationsNoneIcon sx={{ fontSize: iconFontSize }} />
          </Badge>
        </IconButton>
      </Tooltip>
      <Menu
        anchorEl={anchorEl}
        open={open}
        onClose={() => setAnchorEl(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{
          paper: { sx: { width: 340, maxWidth: '92vw', maxHeight: 440, ...thinScrollbar } },
        }}
      >
        <Box sx={{ px: 2, py: 1, display: 'flex', alignItems: 'center', gap: 1 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 600, flex: 1 }}>
            Notifications
          </Typography>
          {switches.length > 0 && (
            <Tooltip title="Notification settings" arrow>
              <IconButton size="small" aria-label="Notification settings" onClick={(e) => setSetAnchor(e.currentTarget)} sx={{ color: 'text.secondary' }}>
                <TuneIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
          <Menu
            anchorEl={setAnchor}
            open={Boolean(setAnchor)}
            onClose={() => setSetAnchor(null)}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
            slotProps={{ paper: { sx: { width: 300, maxWidth: '92vw' } } }}
          >
            <Typography variant="caption" sx={{ display: 'block', px: 2, pt: 0.5, pb: 1, color: 'text.secondary' }}>
              Notify me about
            </Typography>
            {switches.map((w) => (
              <Box
                key={w.key}
                component="label"
                sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, py: 0.75, cursor: 'pointer' }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>{w.title}</Typography>
                  <Typography variant="caption" sx={{ color: 'text.secondary', lineHeight: 1.3, display: 'block' }}>{w.sub}</Typography>
                </Box>
                <Switch
                  size="small"
                  checked={w.on}
                  disabled={savingMute}
                  onChange={(e) => void w.set(e.target.checked)}
                  inputProps={{ 'aria-label': w.title }}
                />
              </Box>
            ))}
          </Menu>
        </Box>
        <Divider />

        {loading && (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
            <CircularProgress size={22} />
          </Box>
        )}

        {!loading && items.length === 0 && (
          <Box sx={{ px: 2, py: 3 }}>
            <Typography variant="body2" color="text.secondary">
              Nothing here yet.
            </Typography>
          </Box>
        )}

        {!loading &&
          items.map((n) => (
            <MenuItem
              key={n.id}
              component={RouterLink}
              to={itemHref(n)}
              onClick={(e: React.MouseEvent) => handleClick(e, n)}
              sx={{
                display: 'block',
                whiteSpace: 'normal',
                py: 1,
                borderLeft: '3px solid',
                borderLeftColor: n.read ? 'transparent' : theme.palette.primary.main,
                bgcolor: n.read ? 'transparent' : 'rgba(255,255,255,0.04)',
              }}
            >
              <Typography variant="body2" sx={{ lineHeight: 1.35 }}>
                {notificationText(n, user?.id)}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {relativeTime(n.created)}
              </Typography>
            </MenuItem>
          ))}
      </Menu>
    </>
  );
};

export default NotificationBell;
