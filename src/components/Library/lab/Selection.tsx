import { createContext, useEffect, useState } from 'react';
import {
  Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, MenuItem,
  Paper, Stack, TextField, Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import CheckIcon from '@mui/icons-material/Check';
import { useLib } from './flags';
import { useLibActions, useLibStore } from './store';
import type { BulkAction } from './shelf';

export const Selection = createContext<{
  ids: Set<string> | null;
  select?: (id: string) => void;
  open?: (id: string, section?: string) => void;
  // cornerSelect: cards stay live; a corner tick picks them, picked cards drag as a group
  picked?: Set<string> | null;
  pick?: (id: string, section?: string) => void;
}>({ ids: null });

// cornerSelect: a quiet tick in the cover's top-right corner. Shown on hover (always on touch screens, and on every
// card once something is picked); a picked card gets a blue outline.
// The whole 52 px corner is the target (drawn over the Fresh / Bump badges); the circle sits in it.
export function CornerCheck({ title, checked, any, toggle }: { title: string; checked: boolean; any: boolean; toggle: () => void }) {
  return (
    <Box component="button" type="button" data-nodrag data-lab="cornerSelect" aria-label={`Pick ${title}`} aria-pressed={checked}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); toggle(); }}
      sx={{ position: 'absolute', top: 0, right: 0, zIndex: 40, width: 52, height: 52, p: 0, border: 0, bgcolor: 'transparent',
        borderTopRightRadius: 4, cursor: 'pointer', display: 'flex', alignItems: 'flex-start', justifyContent: 'flex-end',
        '&:hover .cc, &:focus-visible .cc': { transform: 'scale(1.12)', bgcolor: checked ? '#4fc3f7' : 'rgba(0,0,0,.8)' },
        '@media (hover: hover) and (pointer: fine)': {
          '& .cc': { opacity: checked || any ? 1 : 0 }, '[data-card]:hover & .cc, &:focus-visible .cc': { opacity: 1 },
        } }}>
      <Box className="cc" sx={{ m: '6px', width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center',
        bgcolor: checked ? '#4fc3f7' : 'rgba(0,0,0,.6)', color: checked ? '#111' : 'rgba(255,255,255,.9)',
        boxShadow: '0 1px 4px rgba(0,0,0,.7)', transition: 'opacity .15s, transform .12s', opacity: checked || any ? 1 : 0.55 }}>
        {checked ? <CheckIcon sx={{ fontSize: 18 }} /> : <Box sx={{ width: 13, height: 13, borderRadius: '50%', border: '1.5px solid currentColor' }} />}
      </Box>
    </Box>
  );
}

export function SelectionButton({ title, checked, toggle }: { title: string; checked: boolean; toggle: () => void }) {
  return (
    <Box component="button" type="button" aria-label={`Select ${title}`} aria-pressed={checked} onClick={toggle}
      sx={{ position: 'absolute', inset: 0, zIndex: 35, cursor: 'pointer', borderRadius: 1,
        bgcolor: checked ? 'rgba(79,195,247,.10)' : 'transparent', boxShadow: checked ? 'inset 0 0 0 2px #4fc3f7' : undefined,
        '&:hover, &:focus-visible': { outline: '2px solid #4fc3f7' } }}>
      <Box sx={{ position: 'absolute', right: 6, top: 6, color: checked ? '#4fc3f7' : '#eee', display: 'flex',
        bgcolor: 'rgba(0,0,0,.8)', borderRadius: '50%', p: 0.25 }}>{checked ? <CheckCircleIcon /> : <RadioButtonUncheckedIcon />}</Box>
    </Box>
  );
}

interface Props {
  ids: string[];
  all: string[];
  set: (ids: Set<string> | null) => void;
}

export function SelectionBar({ ids, all, set }: Props) {
  const { on, choice } = useLib();
  const { st } = useLibStore();
  const A = useLibActions();
  const [edit, setEdit] = useState(false);
  const [target, setTarget] = useState('');
  const [name, setName] = useState('');
  const single = choice('folderMode') === 'single';
  const folders = on('folders') ? st.folders : [];
  const destinations: { value: string; label: string; action: BulkAction }[] = [];
  if (on('folders')) {
    for (const f of folders) {
      destinations.push({ value: 'add:' + f.id, label: (single ? 'Move to ' : 'Add to ') + f.name, action: { kind: 'add', folder: f.id } });
    }
    destinations.push({ value: 'new', label: single ? 'Move to new folder…' : 'Add to new folder…', action: { kind: 'new', name } });
  }
  if (on('wantBtn')) {
    destinations.push({ value: 'want', label: 'Add to Want to play', action: { kind: 'bookmark' } });
    if (ids.some(A.isWanted)) destinations.push({ value: 'unwant', label: 'Remove from Want to play', action: { kind: 'unbookmark' } });
  }
  for (const f of folders) {
    if (ids.some((id) => st.entries[id]?.folders?.includes(f.id))) {
      destinations.push({ value: 'remove:' + f.id, label: 'Remove from ' + f.name, action: { kind: 'remove', folder: f.id } });
    }
  }
  const action = destinations.find((d) => d.value === target)?.action;
  const duplicate = folders.some((f) => f.name.toLowerCase() === name.trim().toLowerCase());
  const complete = !!action && (action.kind !== 'new' || (!!name.trim() && !duplicate));
  const apply = () => {
    if (!complete || !action) return;
    A.organize(ids, action);
    set(null);
  };
  useEffect(() => {
    if (edit) return;
    const cancel = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.MuiModal-root') &&
        !(e.target as Element)?.closest('input,textarea,[contenteditable]')) set(null);
    };
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, [edit, set]);
  const every = ids.length === all.length;
  return (
    <>
      <Paper elevation={10} role="region" aria-label="Selection" data-lab="batchEdit"
        sx={{ position: 'fixed', zIndex: 1260, left: '50%', transform: 'translateX(-50%)', bottom: 'max(12px, env(safe-area-inset-bottom))',
          px: 1, py: 0.75, display: 'flex', gap: 0.5, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', width: 'max-content',
          maxWidth: 'calc(100vw - 16px)', bgcolor: '#262626', borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
        <Typography aria-live="polite" sx={{ px: 0.5, fontSize: 13, fontWeight: 600 }}>{ids.length} selected</Typography>
        <Button size="small" sx={{ textTransform: 'none', color: 'text.secondary' }} onClick={() => set(new Set(every ? [] : all))}>
          {every ? 'Clear' : `All ${all.length}`}
        </Button>
        <Button size="small" variant="contained" sx={{ textTransform: 'none' }} disabled={!ids.length}
          onClick={() => { setTarget(''); setName(''); setEdit(true); }}>Organize</Button>
        <IconButton size="small" aria-label="Exit selection" onClick={() => set(null)}><CloseIcon fontSize="small" /></IconButton>
      </Paper>
      {edit && <Dialog open fullWidth maxWidth="xs" onClose={() => setEdit(false)}>
        <DialogTitle>Organize {ids.length} {ids.length === 1 ? 'game' : 'games'}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField select label="Action" size="small" fullWidth value={target} onChange={(e) => setTarget(e.target.value)}>
              {destinations.map((d) => <MenuItem key={d.value} value={d.value} sx={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{d.label}</MenuItem>)}
            </TextField>
            {target === 'new' && <TextField label="Folder name" autoFocus size="small" fullWidth value={name} error={duplicate}
              helperText={duplicate ? 'A folder already has this name.' : undefined} slotProps={{ htmlInput: { maxLength: 40 } }}
              onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) apply(); }} />}
            {action && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
              {action.kind === 'remove' || action.kind === 'unbookmark'
                ? 'Games with no other marks will leave your shelf.'
                : action.kind === 'bookmark' ? 'Games with builds will be marked for replay.'
                : single ? 'This replaces existing folder assignments.' : 'Other folder labels stay in place.'}
            </Typography>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button color="inherit" onClick={() => setEdit(false)}>Cancel</Button>
          <Button variant="contained" disabled={!complete} onClick={apply}>Apply</Button>
        </DialogActions>
      </Dialog>}
    </>
  );
}
