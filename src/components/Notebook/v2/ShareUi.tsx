// The notebook's account and sharing bits: the save icon (where the notebook is kept – a guest's only in this
// browser), "Post as a comment" (the build as readable text in a ```cyoa-notebook block), "Paste a build" (own or
// someone's from a thread) and the line saying where a build came from (the old calculator, a comment, a paste).

import { useMemo, useState } from 'react';
import { Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, Stack, TextField, Tooltip, Typography, useMediaQuery } from '@mui/material';
import CloudDoneOutlined from '@mui/icons-material/CloudDoneOutlined';
import CloudSyncOutlined from '@mui/icons-material/CloudSyncOutlined';
import CloudOffOutlined from '@mui/icons-material/CloudOffOutlined';
import SaveOutlined from '@mui/icons-material/SaveOutlined';
import WarningAmber from '@mui/icons-material/WarningAmberOutlined';
import Close from '@mui/icons-material/Close';
import Inventory2Outlined from '@mui/icons-material/Inventory2Outlined';
import ChatBubbleOutline from '@mui/icons-material/ChatBubbleOutline';
import ContentPaste from '@mui/icons-material/ContentPaste';
import { nbStored, renameRun, Run, State } from './store';
import { encodePost, importBuild, parseBuildText, POST_MAX, postText } from './share';
import { NbSave, useNbSave } from './sync';
import BuildPostCard from './BuildPostCard';
import { FG, ORANGE, PANEL_BD } from './look';
import { useNbLab } from './lab/flags';
import { useGameLab } from '../../GameLab/flags';

// what the page offers the notebook: posting on the game's comments, logging in, showing the comments
export interface NbShare {
  post?: (body: string) => Promise<void>; // absent: not logged in (the post dialog offers to log in)
  login?: () => void;
  showComments?: () => void;
}

const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

function saveText(s: NbSave, stored: boolean): { title: string; body: string; tone: 'ok' | 'quiet' | 'warn' } {
  if (!stored) return { title: 'Not saved', body: 'This browser refuses to keep it (a private window, or its storage is full). Copy the build as text to keep it.', tone: 'warn' };
  switch (s.k) {
    case 'guest': return { title: 'Saved in this browser only', body: "You're not logged in, so there's no account to keep it in: another browser or device won't see it, and clearing this browser's data deletes it.", tone: 'quiet' };
    case 'saving': return { title: 'Saving to your account…', body: 'Also kept in this browser.', tone: 'ok' };
    case 'saved': return { title: 'Saved to your account', body: "It's there on any device where you log in.", tone: 'ok' };
    default: return {
      title: 'Saved in this browser',
      body: s.why === 'no_storage' ? "Keeping notebooks in accounts isn't switched on yet – it'll move there by itself."
        : s.why === 'offline' ? "Couldn't reach cyoa.cafe – it goes to your account once you're back online."
          : s.why === 'too_big' ? "This game's notebook is too big for your account – delete the builds you no longer need."
            : "The server didn't take it this time – it'll try again.",
      tone: s.why === 'no_storage' ? 'quiet' : 'warn',
    };
  }
}

// the head's save icon: hover (mouse) or tap (touch) says where the notebook is kept
export function SaveIcon({ onLogin }: { onLogin?: () => void }) {
  const s = useNbSave();
  const stored = nbStored();
  const [open, setOpen] = useState(false);
  const t = saveText(s, stored);
  const Icon = !stored ? WarningAmber : s.k === 'saved' ? CloudDoneOutlined : s.k === 'saving' ? CloudSyncOutlined
    : s.k === 'local' && s.why !== 'no_storage' ? CloudOffOutlined : SaveOutlined;
  const color = t.tone === 'warn' ? ORANGE : t.tone === 'ok' ? 'rgba(129,199,132,.9)' : 'text.secondary';
  return (
    <Tooltip open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)} disableTouchListener arrow
      title={(
        <Box data-nb-runmenu sx={{ p: 0.25, maxWidth: 260 }}>
          <Typography sx={{ fontWeight: 800, fontSize: 13 }}>{t.title}</Typography>
          <Typography sx={{ fontSize: 12.5, lineHeight: 1.35, mt: 0.25 }}>{t.body}</Typography>
          {s.k === 'guest' && onLogin && (
            <Button size="small" variant="outlined" onClick={() => { setOpen(false); onLogin(); }} sx={{ mt: 0.75, textTransform: 'none', color: '#fff', borderColor: 'rgba(255,255,255,.4)' }}>
              Log in to keep it
            </Button>
          )}
        </Box>
      )}>
      <IconButton data-lab="saveIcon" data-nb-runmenu size="small" onClick={() => setOpen((o) => !o)} aria-label={`${t.title}. ${t.body}`} sx={{ color, flexShrink: 0 }}>
        <Icon fontSize="small" sx={s.k === 'saving' ? { animation: 'nbSpin 1.6s linear infinite', '@keyframes nbSpin': { to: { transform: 'rotate(360deg)' } } } : undefined} />
      </IconButton>
    </Tooltip>
  );
}

// where a build came from, said once above it (dismissed per build)
export function FromLine({ run, calc, loaded }: { run: Run; calc: boolean; loaded: boolean }) {
  const key = `nb2.seen.${run.id}`;
  const [gone, setGone] = useState(() => lsGet(key) === '1');
  const show = !gone && ((run.from === 'calc' && calc) || ((run.from === 'post' || run.from === 'text') && loaded));
  if (!show) return null;
  const text = run.from === 'calc'
    ? 'From the old calculator: your points as you left them (they are the start now) and your notes, a line each. The old save is still there too.'
    : run.from === 'post' ? `${run.by ? `${run.by}'s` : 'A'} build from the comments – your own copy now, change anything.`
      : 'A pasted build – your own copy now.';
  const Icon = run.from === 'calc' ? Inventory2Outlined : run.from === 'post' ? ChatBubbleOutline : ContentPaste;
  return (
    <Stack data-lab={run.from === 'calc' ? 'oldImport' : 'loadBuild'} direction="row" alignItems="flex-start" spacing={0.75}
      sx={{ mt: 0.75, mb: 0.25, px: 1, py: 0.75, borderRadius: '8px', border: `1px solid ${PANEL_BD}`, bgcolor: 'rgba(255,255,255,.03)' }}>
      <Icon sx={{ fontSize: 17, mt: '1px', color: 'text.secondary' }} />
      <Typography sx={{ flex: 1, fontSize: 12.5, lineHeight: 1.35, color: 'text.secondary' }}>{text}</Typography>
      <IconButton size="small" onClick={() => { lsSet(key, '1'); setGone(true); }} aria-label="Got it" sx={{ p: 0.25, mt: -0.25, color: 'text.secondary' }}>
        <Close sx={{ fontSize: 16 }} />
      </IconButton>
    </Stack>
  );
}

// the build menu's tag after a build's name
export function runTag(r: Run): string {
  return r.from === 'calc' ? 'old calculator' : r.from === 'post' ? (r.by ? `from ${r.by}` : 'from a comment') : r.from === 'text' ? 'pasted' : '';
}

export function PostDialog({ st, rolls, notes: shown = true, share, onClose, toast }: {
  st: State; rolls: boolean; notes?: boolean; share?: NbShare; onClose: () => void; toast: (s: string) => void;
}) {
  const narrow = useMediaQuery('(max-width:600px)');
  const [name, setName] = useState(st.run.name);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const n = name.replace(/\s+/g, ' ').trim().slice(0, 60) || st.run.name;
  // postNotes: the notes go along as the build shows them (the Notes button), an old calculator's build always –
  // its notes are all it has; the box takes them out of this one post
  const lab = useNbLab();
  const md = useGameLab()('mdLine'); // game lab: cards marked, notes quoted – the notes always go
  const hasNotes = (md || lab('postNotes')) && st.groups.some((g) => g.lines.some((l) => l.note));
  const [notes, setNotes] = useState(shown || st.run.from === 'calc');
  const withNotes = hasNotes && notes;
  const text = useMemo(() => postText({ ...st, run: { ...st.run, name: n } }, rolls, withNotes, md), [st, n, rolls, withNotes, md]);
  const body = encodePost(text, msg);
  const tooLong = body.length > POST_MAX;
  const post = async () => {
    if (!share?.post) return;
    setBusy(true);
    setErr('');
    try {
      if (n !== st.run.name) renameRun(st.run.id, n);
      await share.post(body);
      onClose();
      toast('Posted to the comments');
      share.showComments?.();
    } catch (e) {
      setErr(e instanceof Error && e.message ? e.message : "Couldn't post – try again");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" fullScreen={narrow} data-lab="postBuild">
      <DialogTitle sx={{ pb: 1 }}>Post this build to the comments</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <TextField label="Name of the build" size="small" value={name} onChange={(e) => setName(e.target.value)} inputProps={{ maxLength: 60 }} sx={{ mt: 0.5 }}
          helperText="Shown on top of the post – e.g. “Evil necromancer”" />
        <Box>
          <Typography sx={{ fontSize: 12, fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', color: 'text.secondary', mb: 0.5 }}>How it will look</Typography>
          <Box sx={{ px: 1.25, py: 0.5, borderRadius: '8px', border: `1px solid ${PANEL_BD}`, maxHeight: narrow ? 'none' : 340, overflowY: 'auto' }}>
            <BuildPostCard text={text} />
          </Box>
          {hasNotes && (
            <FormControlLabel sx={{ mt: 0.25, mr: 0 }} control={<Checkbox size="small" checked={notes} onChange={(e) => setNotes(e.target.checked)} />}
              label={<Typography sx={{ fontSize: 13.5 }}>Include my notes</Typography>} />
          )}
          <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.5, lineHeight: 1.35 }}>
            {withNotes ? 'Your notes go along, each where you wrote it.' : 'Your notes stay in the notebook.'} Readers can load the build into theirs; the post is readable text for everyone else too.
          </Typography>
        </Box>
        <TextField label="Say something (optional)" multiline minRows={2} maxRows={8} value={msg} onChange={(e) => setMsg(e.target.value)}
          placeholder="Why these picks, what the character is like…" />
        {!share?.post && (
          <Stack direction="row" alignItems="center" spacing={1} sx={{ p: 1, borderRadius: '8px', bgcolor: 'rgba(255,255,255,.04)' }}>
            <Typography sx={{ flex: 1, fontSize: 13.5 }}>Log in to post your build – comments need an account.</Typography>
            {share?.login && <Button size="small" variant="outlined" onClick={share.login} sx={{ textTransform: 'none' }}>Log in</Button>}
          </Stack>
        )}
        {tooLong && <Typography sx={{ color: ORANGE, fontSize: 13 }}>This build is too long for a comment – copy it as text instead.</Typography>}
        {err && <Typography sx={{ color: 'error.main', fontSize: 13 }}>{err}</Typography>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy} sx={{ textTransform: 'none', color: FG }}>Cancel</Button>
        <Button variant="contained" onClick={post} disabled={busy || tooLong || !share?.post} sx={{ textTransform: 'none' }}>{busy ? 'Posting…' : 'Post'}</Button>
      </DialogActions>
    </Dialog>
  );
}

const PASTE_HINT = 'Build 1\nStart: Points 100 (p)\n\n## Perks\nTelepathy -40p\nLazy +5p';

export function PasteDialog({ game, gameTitle, onClose, toast }: { game: string; gameTitle: string; onClose: () => void; toast: (s: string) => void }) {
  const narrow = useMediaQuery('(max-width:600px)');
  const [text, setText] = useState('');
  const parsed = useMemo(() => (text.trim() ? parseBuildText(text, { game: gameTitle }) : null), [text, gameTitle]);
  const usable = !!parsed && (parsed.takes > 0 || parsed.curs.length > 0);
  const add = () => {
    if (!usable) return;
    const run = importBuild(game, text, { from: 'text', gameTitle });
    if (!run) return;
    onClose();
    toast('Added as a new build');
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" fullScreen={narrow} data-lab="loadBuild">
      <DialogTitle sx={{ pb: 1 }}>Paste a build</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <Typography sx={{ fontSize: 13, color: 'text.secondary', lineHeight: 1.4 }}>
          Your own copied build or someone's from Reddit / Discord: a line per pick, “## Section” lines, prices like -40p / +5p.
          It becomes a new build – nothing you have changes.
        </Typography>
        <TextField multiline minRows={6} maxRows={14} value={text} onChange={(e) => setText(e.target.value)} placeholder={PASTE_HINT} autoFocus
          inputProps={{ spellCheck: false, style: { fontFamily: 'ui-monospace, monospace', fontSize: 13 } }} />
        {parsed && (usable ? (
          <Box sx={{ px: 1.25, py: 0.5, borderRadius: '8px', border: `1px solid ${PANEL_BD}`, maxHeight: narrow ? 'none' : 300, overflowY: 'auto' }}>
            <BuildPostCard text={text} titled={false} gameTitle={gameTitle} />
          </Box>
        ) : <Typography sx={{ fontSize: 13, color: ORANGE }}>Nothing to take from this yet – one pick per line, with its price.</Typography>)}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} sx={{ textTransform: 'none', color: FG }}>Cancel</Button>
        <Button variant="contained" onClick={add} disabled={!usable} sx={{ textTransform: 'none' }}>Add as a new build</Button>
      </DialogActions>
    </Dialog>
  );
}

