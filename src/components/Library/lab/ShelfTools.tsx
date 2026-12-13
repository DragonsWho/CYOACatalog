import { useState } from 'react';
import {
  Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Divider, IconButton, ListItemButton,
  ListItemIcon, ListItemText, Popover, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import CheckBoxOutlinedIcon from '@mui/icons-material/CheckBoxOutlined';
import CasinoOutlinedIcon from '@mui/icons-material/CasinoOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import SearchIcon from '@mui/icons-material/Search';
import AddIcon from '@mui/icons-material/Add';
import UpdateIcon from '@mui/icons-material/Update';
import TuneIcon from '@mui/icons-material/Tune';
import { useLib } from './flags';
import { useLibActions, useLibStore } from './store';
import { SavedView, ViewSpec, unavailableView } from './shelf';

interface Props {
  current: ViewSpec;
  count: number;
  updatesCount: number;
  onApply: (v: SavedView) => void;
  onUpdates: () => void;
  onSelect?: () => void;
  onPick: () => void;
  reset: () => void;
  summary: string;
}

const actionSx = { px: 1.5, py: 0.88, fontSize: 14, minHeight: 40, '& .MuiListItemIcon-root': { minWidth: 32 } };

export function ShelfTools({ current, count, updatesCount, onApply, onSelect, onUpdates, onPick, reset, summary }: Props) {
  const { on } = useLib();
  const { st } = useLibStore();
  const A = useLibActions();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [edit, setEdit] = useState<{ name: string; view?: SavedView } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const views = st.views ?? [];
  const ids = new Set(st.folders.map((f) => f.id));
  const duplicate = !!edit && views.some((v) => v.id !== edit.view?.id && v.name.toLowerCase() === edit.name.trim().toLowerCase());
  const close = () => setAnchor(null);
  const start = (view?: SavedView) => {
    close();
    setEdit({ name: view?.name ?? '', view });
    setDeleting(false);
  };
  const confirm = () => {
    if (!edit) return;
    if (deleting && edit.view) A.deleteView(edit.view.id);
    else if (edit.name.trim() && !duplicate) A.saveView(edit.view ?? current, edit.name, edit.view?.id);
    else return;
    setEdit(null);
  };
  return (
    <>
      <Button size="small" aria-label="Shelf tools" aria-expanded={!!anchor} onClick={(e) => setAnchor(e.currentTarget)}
        data-lab="savedViews sinceBuild pickOne batchEdit" sx={{ color: current.updates ? 'success.light' : 'text.secondary', height: 30,
          minWidth: 30, flexShrink: 0, gap: 0.25, px: 0.5, fontSize: 12, textTransform: 'none', '&:hover': { color: 'text.primary' } }}>
        <TuneIcon sx={{ fontSize: 16 }} />
        <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' }, ml: 0.25 }}>Shelf tools</Box>
        <KeyboardArrowDownIcon sx={{ display: { xs: 'none', sm: 'inline' }, fontSize: 16 }} />
      </Button>
      <Popover open={!!anchor} anchorEl={anchor} onClose={close} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        <Box role="group" aria-label="Shelf actions" sx={{ py: 0.75, width: 300, maxWidth: 'calc(100vw - 32px)' }}>
          <Typography sx={{ px: 1.5, py: 0.5, fontSize: 12, color: 'text.secondary', overflowWrap: 'anywhere' }}>{summary}</Typography>
          {on('pickOne') && <ListItemButton disabled={!count} onClick={() => { close(); onPick(); }} sx={actionSx}>
            <ListItemIcon><CasinoOutlinedIcon fontSize="small" /></ListItemIcon>Pick a game
          </ListItemButton>}
          {onSelect && <ListItemButton disabled={!count} onClick={() => { close(); onSelect(); }} sx={actionSx}>
            <ListItemIcon><CheckBoxOutlinedIcon fontSize="small" /></ListItemIcon>Select games
          </ListItemButton>}
          {on('sinceBuild') && on('buildMarks') && (
            <ListItemButton selected={current.updates} aria-label="Updated since my build" aria-pressed={current.updates} onClick={() => { close(); onUpdates(); }} sx={actionSx}>
              <ListItemIcon>{current.updates ? <CheckIcon fontSize="small" color="success" /> : <UpdateIcon fontSize="small" />}</ListItemIcon>
              Updated since my build
              <Typography variant="caption" sx={{ ml: 'auto', pl: 1, color: 'text.secondary' }}>{updatesCount}</Typography>
            </ListItemButton>
          )}
          <ListItemButton onClick={() => { close(); reset(); }} sx={actionSx}>
            <ListItemIcon><RestartAltIcon fontSize="small" /></ListItemIcon>Show all saved
          </ListItemButton>
          {on('savedViews') && <>
            <Divider sx={{ my: 0.75 }} />
            <Typography sx={{ fontSize: 12, color: 'text.secondary', px: 1.5, py: 0.5, fontWeight: 600 }}>Saved views</Typography>
            {views.map((v) => {
              const reason = unavailableView(v, current.integrated, ids, on);
              return (
                <Stack direction="row" key={v.id} alignItems="center" sx={{ pr: 0.5 }}>
                  <ListItemButton disabled={!!reason} onClick={() => { close(); onApply(v); }} sx={{ ...actionSx, minWidth: 0, py: 0.25 }}>
                    <ListItemIcon><SearchIcon fontSize="small" /></ListItemIcon>
                    <ListItemText primary={v.name} secondary={reason || undefined}
                      slotProps={{ primary: { fontSize: 14, sx: { overflowWrap: 'anywhere' } }, secondary: { fontSize: 12 } }} />
                  </ListItemButton>
                  <Tooltip title="Rename or delete"><IconButton size="small" aria-label={`Edit ${v.name}`} onClick={() => start(v)}>
                    <EditOutlinedIcon sx={{ fontSize: 17 }} />
                  </IconButton></Tooltip>
                </Stack>
              );
            })}
            <ListItemButton onClick={() => start()} sx={actionSx}>
              <ListItemIcon><AddIcon fontSize="small" /></ListItemIcon>Save this view
            </ListItemButton>
          </>}
        </Box>
      </Popover>
      {edit && <Dialog open onClose={() => setEdit(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{deleting ? 'Delete saved view?' : edit.view ? 'Edit saved view' : 'Save this view'}</DialogTitle>
        <DialogContent>
          {deleting ? <Typography sx={{ overflowWrap: 'anywhere' }}>Delete “{edit.name}”? Your games and folders stay as they are.</Typography>
            : <TextField autoFocus fullWidth size="small" label="View name" value={edit.name} sx={{ mt: 1 }}
                slotProps={{ htmlInput: { maxLength: 40 } }} error={duplicate}
                helperText={duplicate ? 'Choose a different name.' : edit.view ? 'Renaming keeps your saved filters.' :
                  'Saves this search, its filters and order in this browser. Results change with your games.'}
                onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) confirm(); }} />}
        </DialogContent>
        <DialogActions>
          {edit.view && !deleting && <Button color="error" sx={{ mr: 'auto' }} onClick={() => setDeleting(true)}>Delete</Button>}
          <Button color="inherit" onClick={() => setEdit(null)}>Cancel</Button>
          <Button variant="contained" color={deleting ? 'error' : 'primary'} onClick={confirm}
            disabled={!deleting && (!edit.name.trim() || duplicate)}>{deleting ? 'Delete' : 'Save'}</Button>
        </DialogActions>
      </Dialog>}
    </>
  );
}
