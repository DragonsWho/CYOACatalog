// Dev-only lab for the Add game page (UI lab standard: every change behind its own checkbox, the old
// behaviour stays the default until the maintainer picks). Production builds never show the panel and
// always use the defaults below.

import { useEffect, useState } from 'react';
import { Box, Checkbox, Collapse, FormControlLabel, IconButton, Paper, Typography } from '@mui/material';
import ScienceIcon from '@mui/icons-material/Science';

export interface AddLabFlags {
  similar: boolean;
  drafts: boolean;
}

const DEFAULTS: AddLabFlags = { similar: false, drafts: false };
const KEY = 'addLab.flags';

const NOTES: Record<keyof AddLabFlags, { title: string; what: string }> = {
  similar: {
    title: 'Similar games while typing the title',
    what: 'Replaces the exact-title warning with a live fuzzy search (typos, "The", "CYOA", versions, aliases) with covers, '
      + 'and tells the uploader how to report a new version instead of adding a second card. Server: /api/games/similar.',
  },
  drafts: {
    title: 'Cards in progress (page-by-page upload)',
    what: 'The card is saved as a draft while you fill it in: every page is compressed in a background worker and uploaded '
      + 'on its own, so long statics never hit the ~100 MB single-request limit, the tab stays responsive, and you can '
      + 'close it and come back to add pages. Publish builds the catalog card on the server. Needs the game_drafts '
      + 'collections (pb_scripts/2026-12-20_game_drafts.py) and the new server.',
  },
};

function load(): AddLabFlags {
  if (!import.meta.env.DEV) return DEFAULTS;
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return DEFAULTS;
  }
}

export function useAddLab(): [AddLabFlags, (f: AddLabFlags) => void] {
  const [flags, setFlags] = useState<AddLabFlags>(load);
  useEffect(() => {
    if (import.meta.env.DEV) localStorage.setItem(KEY, JSON.stringify(flags));
  }, [flags]);
  return [flags, setFlags];
}

export function AddLabPanel({ flags, onChange }: { flags: AddLabFlags; onChange: (f: AddLabFlags) => void }) {
  const [open, setOpen] = useState(false);
  if (!import.meta.env.DEV) return null;
  return (
    <Paper elevation={6} sx={{ position: 'fixed', right: 16, bottom: 16, zIndex: 1500, p: 1, maxWidth: 360 }}>
      <Box sx={{ display: 'flex', alignItems: 'center' }}>
        <IconButton size="small" onClick={() => setOpen(!open)}><ScienceIcon fontSize="small" /></IconButton>
        <Typography variant="caption" sx={{ fontWeight: 600 }}>Add game lab</Typography>
      </Box>
      <Collapse in={open}>
        {(Object.keys(NOTES) as (keyof AddLabFlags)[]).map((k) => (
          <Box key={k} sx={{ mt: 1 }}>
            <FormControlLabel
              control={<Checkbox size="small" checked={flags[k]} onChange={(e) => onChange({ ...flags, [k]: e.target.checked })} />}
              label={<Typography variant="body2">{NOTES[k].title}</Typography>}
            />
            <Typography variant="caption" color="text.secondary" component="div">{NOTES[k].what}</Typography>
          </Box>
        ))}
      </Collapse>
    </Paper>
  );
}
