// Notification settings in the profile. For now one: hear about updates of every game I liked, not only the ones
// I ring the bell on in Favorites ("Waiting for updates"). `users.notify_liked_updates` is read by the server when a
// game's update date moves (game_update_watch.go). The same switch sits in the bell's settings menu.

import { useContext, useState } from 'react';
import { Alert, Box, CircularProgress, FormControlLabel, Switch, Typography } from '@mui/material';
import { AuthContext, pb } from '../../pocketbase/pocketbase';

export default function NotificationSettings() {
  const { user } = useContext(AuthContext);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // no own state: the switch shows the account record; the update response refreshes authStore → context
  const on = !!user?.notify_liked_updates;

  const onToggle = async (next: boolean) => {
    if (!user || saving) return;
    setSaving(true);
    setError(null);
    try {
      await pb.collection('users').update(user.id, { notify_liked_updates: next });
    } catch (err) {
      setError((err as Error)?.message || 'Could not save the setting.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box>
      {error && <Alert severity="error" sx={{ mb: 2, borderRadius: 1 }}>{error}</Alert>}
      <FormControlLabel
        control={<Switch checked={on} disabled={saving} onChange={(e) => onToggle(e.target.checked)} />}
        label={(
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Typography variant="body2">Notify me when any game I liked is updated</Typography>
            {saving && <CircularProgress size={14} />}
          </Box>
        )}
      />
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
        {on
          ? 'Every game you liked: a new version brings a notification in the bell (and a push, if they are on).'
          : 'Off: only the games you ring the bell on (Favorites → Waiting for updates) notify you.'}
      </Typography>
    </Box>
  );
}
