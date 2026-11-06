// Progress tab: the credits row the release will end with – who is in it and why, shown right in the
// desk's game (the shim inserts the same row the publish worker adds). The coordinator can move it
// after another row when the end of the rows list is not the end of the game.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Select, Stack, TextField, Typography } from '@mui/material';
import { ApiError, CreditsRow, Role, Unit, trApi } from './api';
import type { CreditsResult, CreditsShow } from './GameFrame';
import { readable } from './text';
import { CommentBox } from './cards';
import { CREDITS_UNIT } from './creditsRender';

interface Props {
  projectKey: string;
  role: Role;
  units: Unit[];
  current: (u: string) => string;
  shown: CreditsShow | null;
  onShow: (c: CreditsShow | null) => void;
  result: CreditsResult | null;
  toGame: () => void;
}

const ROW_KEY = /^r\.([^/#]+)#(title|titleText)$/;

export default function CreditsBox({ projectKey, role, units, current, shown, onShow, result, toGame }: Props) {
  const [row, setRow] = useState<CreditsRow | null>(null);
  const [err, setErr] = useState('');
  const [author, setAuthor] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const coordinator = role === 'coordinator';

  const load = useCallback(() => {
    trApi.credits(projectKey).then(setRow).catch((e) => setErr(e instanceof ApiError ? e.message : String(e)));
  }, [projectKey]);
  useEffect(() => { load(); }, [load]);

  // the game's rows in walk order, named by their title (or description) as the desk shows it now
  const rows = useMemo(() => {
    const out: { id: string; label: string }[] = [];
    const seen = new Set<string>();
    for (const un of units) {
      for (const k of un.keys) {
        const m = ROW_KEY.exec(Array.isArray(k) ? k[0] : k);
        if (!m || seen.has(m[1])) continue;
        seen.add(m[1]);
        out.push({ id: m[1], label: readable(current(un.u) || un.src).replace(/\s+/g, ' ').slice(0, 70) });
      }
    }
    return out;
  }, [units, current]);

  const show = (r: CreditsRow | null = row, scroll = true) => {
    if (!r) return;
    onShow({ title: r.title, html: r.html, after: r.after, n: Date.now(), scroll });
    if (scroll) toGame();
  };
  const save = async (set: { after?: string; author?: string }) => {
    try {
      const r = await trApi.saveCredits(projectKey, set);
      setAuthor(null);
      setLink(null);
      setRow(r);
      show(r, false); // the game shows the new row at once
    } catch (e) { setErr(e instanceof ApiError ? e.message : String(e)); }
  };

  const people = row?.people ?? [];
  return (
    <Card variant="outlined" sx={{ p: 1.5, mt: 2 }}>
      <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>Credits</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        The released game ends with a credits row: the names below and a link back here for new fixes. In the credits: everyone whose
        suggestion was applied (by votes or by a trusted proofreader) and everyone who pressed «Finished the game» after reading enough of it.
        The coordinator always comes first. Machine translation and batch edits don&apos;t count.
      </Typography>
      {err && <Alert severity="error" sx={{ mb: 1 }}>{err}</Alert>}
      <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
        {people.length === 0 && <Typography variant="body2" color="text.secondary">Nobody yet.</Typography>}
        {people.map((x) => (
          <Chip key={x.user} size="small" variant="outlined"
            label={`${x.user}${x.applied ? ` · ${x.applied} fix${x.applied === 1 ? '' : 'es'}` : ''}${x.signed ? ' · finished' : ''}`} />
        ))}
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
        The credits are always in the desk&apos;s game, where the release will have them. Nobody edits them here; something wrong (the original
        creator, a name)? Click them with the eyedropper and leave a comment.
      </Typography>
      <Button size="small" variant="outlined" onClick={() => show()} sx={{ textTransform: 'none' }}>Show me the credits in the game</Button>
      {shown && result && (
        <Alert severity={result.unsupported ? 'info' : result.ok || result.gated ? 'success' : 'warning'} sx={{ mt: 1 }}
          action={result.ok ? <Button size="small" color="inherit" onClick={() => show()}>Show me</Button> : undefined}>
          {result.unsupported
            ? 'This game runs on its own engine: the credits row can\'t be previewed here (and is not added on publish either).'
            : `${result.atEnd ? `Added as the last row (${result.rows} rows).` : `Added after row ${result.index} of ${result.rows}.`} `
              + (result.gated
                ? (result.ok
                  ? 'It shows up together with the row before it – here it is visible because «Whole game» is on.'
                  : 'It shows up together with the row before it, when the player reaches that point – not under the first scene. Press «Whole game» to see it now.')
                : result.ok
                  ? 'It is always visible: scroll to the very end of the game to check it.'
                  : 'It is not on the page – a part of the game may be hidden right now. Try «Whole game», or move it.')}
        </Alert>
      )}
      {row && !row.author && (
        <Alert severity="warning" sx={{ mt: 1 }}>No original creator yet – the credits skip that line.{coordinator ? ' Set the name below.' : ''}</Alert>
      )}
      {coordinator && row && (
        <Stack spacing={1} sx={{ mt: 1.5 }}>
          <TextField size="small" fullWidth label="Original creator (as the credits name them)" value={author ?? row.author_set}
            placeholder={row.author || 'the original author\'s name'} onChange={(e) => setAuthor(e.target.value)} />
          <TextField size="small" fullWidth label="Where the original was found (the name links there)" value={link ?? row.author_url}
            placeholder="https://arca.live/b/cyoa/…" onChange={(e) => setLink(e.target.value)} />
          <Stack direction="row" spacing={1} alignItems="center">
            <Button size="small" variant="outlined" disabled={author === null && link === null}
              onClick={() => save({ ...(author !== null ? { author } : {}), ...(link !== null ? { author_url: link.trim() } : {}) })}>Save</Button>
            {row.author_url && (
              <Typography variant="caption" color={row.announced ? 'success.main' : 'warning.main'}>
                {row.announced ? 'You told the original thread about the release.' : 'After the release: post in the original thread (the panel reminds you).'}
              </Typography>
            )}
          </Stack>
        </Stack>
      )}
      {coordinator && (
        <Box sx={{ mt: 1.5 }}>
          <Typography variant="body2" sx={{ mb: 0.5 }}>Place (coordinator): the end of the rows list is usually the end of the game. If the game ends
            earlier (a final page, an ending row), put the credits after that row.</Typography>
          <Select size="small" fullWidth value={row?.after ?? ''} displayEmpty onChange={(e) => save({ after: String(e.target.value) })}>
            <MenuItem value="">At the end of the game</MenuItem>
            {rows.map((r, i) => <MenuItem key={r.id} value={r.id}>{`After row ${i + 1}: ${r.label || r.id}`}</MenuItem>)}
          </Select>
        </Box>
      )}
    </Card>
  );
}

// The eyedropper hit the credits row: it is not a line to fix, but a comment reaches the coordinator
// (a wrong original creator, a missing name).
export function CreditsDialog({ open, onClose, projectKey, canWrite, signIn }: {
  open: boolean; onClose: () => void; projectKey: string; canWrite: boolean; signIn?: () => void;
}) {
  const [row, setRow] = useState<CreditsRow | null>(null);
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { if (open) { setSent(false); setErr(''); trApi.credits(projectKey).then(setRow).catch(() => {}); } }, [open, projectKey]);
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Credits</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ mb: 1 }}>
          This row is added automatically: the original creator, everyone whose fixes were applied or who finished the game, and a link back
          here. It can&apos;t be edited like a line of the game.
        </Typography>
        {row && row.people.length > 0 && (
          <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
            {row.people.map((x) => <Chip key={x.user} size="small" variant="outlined" label={x.user} />)}
          </Stack>
        )}
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          Want your name here? Get a fix applied or press «Finished the game» after playing it through. Something wrong – the original creator,
          a name? Tell the coordinator:
        </Typography>
        {err && <Alert severity="error" sx={{ mb: 1 }}>{err}</Alert>}
        {sent ? <Alert severity="success">Thanks – the coordinator will see it.</Alert>
          : canWrite ? (
            <CommentBox minRows={2} autoFocus placeholder="e.g. The original creator is …"
              onSend={async (text) => {
                try { await trApi.comment(projectKey, { u: CREDITS_UNIT, text }); setSent(true); } catch (e) { setErr(e instanceof ApiError ? e.message : String(e)); }
              }} />
          ) : <Button variant="outlined" onClick={signIn} disabled={!signIn}>Sign in to comment</Button>}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}
