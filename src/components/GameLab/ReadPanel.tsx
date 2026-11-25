// The reading controls of a static game with a viewer v2 bundle: language of the overlay, the original for a
// moment, the original files for download, fast (bundle) pages vs the original files – a strip above the pages.

import { useState } from 'react';
import { Alert, Button, Chip, IconButton, Paper, Stack, ToggleButton, ToggleButtonGroup, Tooltip } from '@mui/material';
import TranslateIcon from '@mui/icons-material/Translate';
import DownloadIcon from '@mui/icons-material/Download';
import VisibilityIcon from '@mui/icons-material/Visibility';
import TextFieldsIcon from '@mui/icons-material/TextFields';
import { LANG_NAMES, sortLangs } from '../StaticViewer/bundle';
import { DownloadDialog } from '../StaticViewer/StaticViewer';
import { setChatPref, useChatPrefs } from '../Chat/chatPrefs';
import ForumOutlinedIcon from '@mui/icons-material/ForumOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import TouchAppOutlinedIcon from '@mui/icons-material/TouchAppOutlined';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import { mkAsk, useMkSignal } from '../Markup/ask';
import type { LabReading } from './useLabBundle';

const langName = (l: string | null) => (l ? LANG_NAMES[l] ?? l : 'Original');

function Controls({ r, dense }: { r: LabReading; dense?: boolean }) {
  const [dl, setDl] = useState(false);
  const m = r.manifest;
  if (!m) return null;
  const langs = sortLangs(Object.keys(m.langs));
  const meta = r.lang ? m.langs[r.lang] : null;
  return (
    <>
      <Stack direction={dense ? 'column' : 'row'} spacing={1} alignItems={dense ? 'stretch' : 'center'} useFlexGap flexWrap="wrap">
        <Stack direction="row" spacing={0.5} alignItems="center" useFlexGap flexWrap="wrap">
          <TranslateIcon fontSize="small" sx={{ opacity: 0.7, mr: 0.25 }} />
          {[null, ...langs].map((l) => {
            const on = (r.lang ?? null) === l && !(l === null && r.plain);
            return (
              <Chip key={l ?? 'orig'} size="small" clickable disabled={!r.fast && !!l} data-lang={l ?? 'orig'}
                label={l ? langName(l) : `Original${m.srcLang ? ` (${m.srcLang})` : ''}`}
                color={on ? 'primary' : 'default'} variant={on ? 'filled' : 'outlined'}
                onClick={() => { r.setLang(l); r.setPlain(false); }} />
            );
          })}
          {r.hasText && (
            <Tooltip title="Show the game's text as plain text over the pages: select it, copy it, or let your browser translate the page">
              <Chip size="small" clickable disabled={!r.fast} data-lang="text" icon={<TextFieldsIcon />} label="Text"
                color={r.plain ? 'primary' : 'default'} variant={r.plain ? 'filled' : 'outlined'}
                onClick={() => { if (r.plain) r.setPlain(false); else { r.setLang(null); r.setPlain(true); } }} />
            </Tooltip>
          )}
          {meta && !meta.reviewed && <Chip size="small" variant="outlined" color="warning" label="machine translation" />}
        </Stack>
        {r.lang && r.fast && (
          <Tooltip title="Hold to see the original page under the translation">
            <Button size="small" variant={r.shown ? 'outlined' : 'contained'} color="inherit" startIcon={<VisibilityIcon />}
              onPointerDown={() => r.setShown(false)} onPointerUp={() => r.setShown(true)} onPointerLeave={() => r.setShown(true)}
              onContextMenu={(e) => e.preventDefault()} sx={{ textTransform: 'none', touchAction: 'none' }}>
              Original
            </Button>
          </Tooltip>
        )}
        <ToggleButtonGroup size="small" exclusive value={r.fast ? 'fast' : 'files'} onChange={(_, v) => v && r.setFast(v === 'fast')}>
          <Tooltip title="Pages cut for fast reading (lossless copies, only what is near the screen loads)"><ToggleButton value="fast" sx={{ textTransform: 'none', px: 1.25 }}>Fast pages</ToggleButton></Tooltip>
          <Tooltip title="The original files as uploaded (no translation)"><ToggleButton value="files" sx={{ textTransform: 'none', px: 1.25 }}>Original files</ToggleButton></Tooltip>
        </ToggleButtonGroup>
        <Button size="small" color="inherit" startIcon={<DownloadIcon />} onClick={() => setDl(true)} sx={{ textTransform: 'none' }}>Download</Button>
      </Stack>
      <DownloadDialog open={dl} onClose={() => setDl(false)} manifest={m} />
    </>
  );
}

// chatLock: the edge swipe that pulls the quick chat out stays off on game pages (the chat's own per-device setting,
// "Off in games" in the profile) – reading a zoomed page, a sideways nudge kept opening it
export function ChatLock() {
  const { swipeOpenMode } = useChatPrefs();
  const locked = swipeOpenMode !== 'everywhere';
  return (
    <Tooltip title={locked ? 'Swiping from the screen edge does not open the chat while you play' : 'A swipe from the right edge opens the chat – turn it off while you play'}>
      <Button data-lab="chatLock" size="small" color="inherit" variant={locked ? 'contained' : 'outlined'}
        startIcon={locked ? <LockOutlinedIcon /> : <ForumOutlinedIcon />}
        onClick={() => setChatPref('swipeOpenMode', locked ? 'everywhere' : 'games_off')} sx={{ textTransform: 'none' }}>
        {locked ? 'Chat swipe off' : 'Chat swipe on'}
      </Button>
    </Tooltip>
  );
}

const touch = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;

export function ReadStrip({ r, chatLock, cards }: { r: LabReading; chatLock?: boolean; cards?: boolean }) {
  const lock = chatLock && touch();
  const mk = useMkSignal();
  if (!r.manifest && !lock) return null;
  return (
    <Paper data-lab="panelTop" variant="outlined" sx={{ px: 1.5, py: 1, mb: 1.5, borderRadius: 2 }}>
      <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
        {r.manifest && <Controls r={r} />}
        {cards && (
          <>
            <ToggleButtonGroup data-lab="cards" size="small" exclusive value={mk.mode} onChange={(_, v) => v && mkAsk(v)}>
              <Tooltip title="Tap a card to take it into your build, tap again to put it back"><ToggleButton value="play" sx={{ textTransform: 'none', px: 1.25, gap: 0.5 }}><TouchAppOutlinedIcon sx={{ fontSize: 18 }} />Play</ToggleButton></Tooltip>
              <Tooltip title="Fix what was read wrong: a card's frame, name, price or rules"><ToggleButton value="markup" sx={{ textTransform: 'none', px: 1.25, gap: 0.5 }}><EditOutlinedIcon sx={{ fontSize: 18 }} />Fix cards</ToggleButton></Tooltip>
            </ToggleButtonGroup>
            <Tooltip title="How the marked cards look">
              <IconButton data-lab="cards" size="small" color="inherit" aria-label="Cards look" onClick={() => mkAsk('prefs')}><TuneOutlinedIcon fontSize="small" /></IconButton>
            </Tooltip>
          </>
        )}
        {lock && <ChatLock />}
      </Stack>
    </Paper>
  );
}

export function LangSuggest({ r }: { r: LabReading }) {
  if (!r.suggestLang) return null;
  return (
    <Alert data-lab="autoLang" severity="info" icon={<TranslateIcon />} onClose={r.dismissSuggest} sx={{ mb: 1.5 }}
      action={<Button size="small" color="inherit" onClick={() => r.setLang(r.suggestLang)}>Switch</Button>}>
      This game is available in {langName(r.suggestLang)}
    </Alert>
  );
}
