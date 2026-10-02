// "More" sheet (secondary actions + language + view mode) and the viewer settings dialog: gesture
// with a live try-it pad, dock side/size/auto-hide/hidden, tracker layout, haptics.

import { ReactNode, useState } from 'react';
import {
  Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Drawer, FormControlLabel, List, ListItemButton,
  ListItemIcon, ListItemText, MenuItem, Radio, RadioGroup, Select, Switch, ToggleButton, ToggleButtonGroup, Typography,
  useMediaQuery,
} from '@mui/material';
import TranslateIcon from '@mui/icons-material/Translate';
import DownloadIcon from '@mui/icons-material/Download';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import VerticalAlignTopIcon from '@mui/icons-material/VerticalAlignTop';
import StickyNote2OutlinedIcon from '@mui/icons-material/StickyNote2Outlined';
import AddCommentOutlinedIcon from '@mui/icons-material/AddCommentOutlined';
import EditIcon from '@mui/icons-material/Edit';
import TuneIcon from '@mui/icons-material/TuneRounded';
import SearchIcon from '@mui/icons-material/Search';
import {
  DockSide, DockSize, GESTURE_HINT, GESTURE_LABEL, resetPrefs, setPref, TrackerGesture, TrackerLayout, useViewerPrefs,
} from './prefs';
import { useTrackerGesture } from './gestures';
import { LANG_NAMES } from '../StaticViewer/bundle';
import type { ViewMode } from '../StaticViewer/StaticPage';

export function MoreSheet(p: {
  open: boolean; onClose: () => void;
  langs: string[]; srcLang: string; lang: string | null; onLang: (l: string | null) => void; machine: boolean;
  mode: ViewMode; onMode: (m: ViewMode) => void; canOrig: boolean; showModes: boolean;
  notesAvailable: boolean; notesVisible: boolean; onNotes: () => void;
  canNote: boolean; onAddNote: () => void;
  canEdit: boolean; editing: boolean; onEdit: () => void;
  onSearch: () => void; onDownload: () => void; onComments: () => void; onTop: () => void; onSettings: () => void;
}) {
  const act = (f: () => void) => () => { p.onClose(); f(); };
  const row = (icon: ReactNode, text: string, f: () => void, secondary?: string) => (
    <ListItemButton onClick={act(f)} sx={{ minHeight: 48 }}>
      <ListItemIcon sx={{ minWidth: 40 }}>{icon}</ListItemIcon>
      <ListItemText primary={text} secondary={secondary} />
    </ListItemButton>
  );
  return (
    <Drawer
      anchor="bottom" open={p.open} onClose={p.onClose}
      PaperProps={{ sx: { maxWidth: 560, mx: 'auto', borderTopLeftRadius: 16, borderTopRightRadius: 16, pb: 'env(safe-area-inset-bottom)', bgcolor: '#191b20' } }}
    >
      <Box sx={{ p: 2, pb: 1 }}>
        {p.langs.length > 0 && (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 1.5 }}>
            <TranslateIcon sx={{ opacity: 0.7 }} />
            <Select size="small" fullWidth value={p.lang ?? ''} displayEmpty onChange={(e) => p.onLang((e.target.value as string) || null)}>
              <MenuItem value="">Original ({LANG_NAMES[p.srcLang] ?? p.srcLang})</MenuItem>
              {p.langs.map((l) => <MenuItem key={l} value={l}>{LANG_NAMES[l] ?? l}</MenuItem>)}
            </Select>
          </Box>
        )}
        {p.machine && <Typography variant="caption" color="warning.main" component="p" sx={{ mt: -1, mb: 1.5, ml: 5 }}>Machine translation</Typography>}
        {/* on a phone "column" and "full width" are the same picture */}
        {p.showModes && (
          <ToggleButtonGroup fullWidth size="small" exclusive value={p.mode} onChange={(_, v) => v && p.onMode(v)}>
            <ToggleButton value="fit">Column</ToggleButton>
            <ToggleButton value="wide">Full width</ToggleButton>
            {p.canOrig && <ToggleButton value="orig">1:1</ToggleButton>}
          </ToggleButtonGroup>
        )}
      </Box>
      <List dense>
        {row(<SearchIcon />, 'Search text', p.onSearch, 'In the original and the translation')}
        {p.notesAvailable && row(<StickyNote2OutlinedIcon />, p.notesVisible ? 'Hide page notes' : 'Show page notes', p.onNotes)}
        {p.canNote && row(<AddCommentOutlinedIcon />, 'Add a note to a spot', p.onAddNote, 'Tap or drag on the page')}
        {p.canEdit && row(<EditIcon />, p.editing ? 'Stop editing translation' : 'Edit translation boxes', p.onEdit)}
        {row(<DownloadIcon />, 'Download originals', p.onDownload, 'Full resolution, exactly as uploaded')}
        {row(<ChatBubbleOutlineIcon />, 'Jump to comments', p.onComments)}
        {row(<VerticalAlignTopIcon />, 'Back to top', p.onTop)}
        {row(<TuneIcon />, 'Viewer settings', p.onSettings, 'Gestures, dock, tracker')}
      </List>
    </Drawer>
  );
}

const GESTURES: TrackerGesture[] = ['swipeRight', 'doubleTap', 'longPress', 'twoFingerTap', 'none'];

export function SettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const prefs = useViewerPrefs();
  const phone = useMediaQuery('(max-width: 600px)');
  const touch = useMediaQuery('(pointer: coarse)');
  const [pad, setPad] = useState<HTMLDivElement | null>(null);
  const [hits, setHits] = useState(0);
  useTrackerGesture(pad, prefs.gesture, () => setHits((n) => n + 1), open);

  const sec = (t: string) => <Typography variant="overline" component="h3" sx={{ display: 'block', mt: 2, mb: 0.5, color: 'text.secondary' }}>{t}</Typography>;
  return (
    <Dialog open={open} onClose={onClose} fullScreen={phone} fullWidth maxWidth="sm" PaperProps={{ sx: { bgcolor: '#191b20' } }}>
      <DialogTitle>Viewer settings</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary">Saved on this device only: every phone and every pair of hands is different.</Typography>

        {sec('Open the tracker with')}
        <RadioGroup value={prefs.gesture} onChange={(e) => { setPref('gesture', e.target.value as TrackerGesture); setHits(0); }}>
          {GESTURES.map((g) => (
            <Box key={g}>
              <FormControlLabel
                value={g} control={<Radio size="small" />}
                label={<Box><Typography variant="body2">{GESTURE_LABEL[g]}</Typography><Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{GESTURE_HINT[g]}</Typography></Box>}
                sx={{ alignItems: 'flex-start', my: 0.5, '& .MuiRadio-root': { pt: 0.25 } }}
              />
              {/* the try-it pad sits right under the chosen gesture: no scrolling between pick and test */}
              {g === prefs.gesture && g !== 'none' && (
                <Box
                  ref={setPad}
                  sx={{
                    ml: 4, mb: 1, height: 96, borderRadius: 2, border: '1px dashed rgba(255,255,255,.25)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                    textAlign: 'center', px: 2, userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none',
                    touchAction: g === 'swipeRight' ? 'pan-y' : 'manipulation',
                    bgcolor: hits ? 'rgba(80,200,120,.12)' : 'rgba(255,255,255,.03)', transition: 'background .2s',
                  }}
                >
                  <Typography variant="body2" color={hits ? 'success.light' : 'text.secondary'}>
                    {!touch ? 'Gestures are for touch screens. On a computer: the dock button or the T key.' : hits ? `Works! (${hits})` : `Try it here: ${GESTURE_LABEL[g].toLowerCase()}`}
                  </Typography>
                </Box>
              )}
            </Box>
          ))}
        </RadioGroup>

        {sec('Controls dock')}
        <Typography variant="body2" sx={{ mb: 0.5 }}>Position</Typography>
        <ToggleButtonGroup size="small" exclusive fullWidth value={prefs.dockSide} onChange={(_, v) => v && setPref('dockSide', v as DockSide)}>
          <ToggleButton value="left">Left</ToggleButton>
          <ToggleButton value="center">Center</ToggleButton>
          <ToggleButton value="right">Right</ToggleButton>
        </ToggleButtonGroup>
        <Typography variant="body2" sx={{ mt: 1.5, mb: 0.5 }}>Button size</Typography>
        <ToggleButtonGroup size="small" exclusive fullWidth value={prefs.dockSize} onChange={(_, v) => v && setPref('dockSize', v as DockSize)}>
          <ToggleButton value="compact">Compact</ToggleButton>
          <ToggleButton value="normal">Normal</ToggleButton>
          <ToggleButton value="large">Large</ToggleButton>
        </ToggleButtonGroup>
        <FormControlLabel sx={{ display: 'flex', mt: 1 }} control={<Switch checked={prefs.dockAutoHide} onChange={(e) => setPref('dockAutoHide', e.target.checked)} />}
          label={<Box><Typography variant="body2">Hide while scrolling down</Typography><Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>Comes back when you scroll up.</Typography></Box>} />
        <FormControlLabel sx={{ display: 'flex' }} control={<Switch checked={prefs.dockHidden} onChange={(e) => setPref('dockHidden', e.target.checked)} />}
          label={<Box><Typography variant="body2">Hide the dock completely</Typography><Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>A thin tab stays at the screen edge; the gesture still works.</Typography></Box>} />

        {sec('Tracker')}
        <ToggleButtonGroup size="small" exclusive fullWidth value={prefs.trackerLayout} onChange={(_, v) => v && setPref('trackerLayout', v as TrackerLayout | 'auto')}>
          <ToggleButton value="auto">Auto</ToggleButton>
          <ToggleButton value="sheet">Bottom</ToggleButton>
          <ToggleButton value="side">Side</ToggleButton>
          <ToggleButton value="float">Window</ToggleButton>
        </ToggleButtonGroup>
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
          Auto: bottom sheet on phones (drag its handle to resize), side panel in landscape, a movable window on computers.
        </Typography>
        <FormControlLabel sx={{ display: 'flex', mt: 1 }} control={<Switch checked={prefs.pickApply} onChange={(e) => setPref('pickApply', e.target.checked)} />}
          label={<Box><Typography variant="body2">Marking a choice spends its price</Typography><Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>The price is read from the page text ("Cost: 3", "-2 points", "+1 point"). Off: marks only.</Typography></Box>} />
        <FormControlLabel sx={{ display: 'flex' }} control={<Switch checked={prefs.haptics} onChange={(e) => setPref('haptics', e.target.checked)} />}
          label={<Typography variant="body2">Vibrate on dice and taps (Android)</Typography>} />
      </DialogContent>
      <DialogActions>
        <Button color="inherit" onClick={() => { resetPrefs(); setHits(0); }}>Reset</Button>
        <Button variant="contained" onClick={onClose}>Done</Button>
      </DialogActions>
    </Dialog>
  );
}
