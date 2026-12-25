// The notebook (Folders & notes) over the catalog on the home page: shown or not. Kept in the account with the other
// Favorites settings (library_meta.prefs), so it holds on every device.
import { useEffect } from 'react';
import { Box, FormControlLabel, Switch, Typography } from '@mui/material';
import { useLibrary } from '../Library/LibraryStore';

export default function NotebookSettings() {
  const lib = useLibrary();
  useEffect(() => { lib?.ensure(); }, [lib]);
  const hidden = lib?.st?.prefs.homeNotes === false;
  return (
    <Box>
      <FormControlLabel
        control={(
          <Switch
            checked={hidden}
            disabled={!lib?.st}
            onChange={(e) => { const homeNotes = !e.target.checked; lib?.set((s) => ({ ...s, prefs: { ...s.prefs, homeNotes } })); }}
          />
        )}
        label={<Typography variant="body2">Don&apos;t show the notebook on the home page</Typography>}
      />
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
        Your folders and notes stay in Favorites.
      </Typography>
    </Box>
  );
}
