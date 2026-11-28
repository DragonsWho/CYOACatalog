// Duplicates tab: what the identity system decided on its own (backend identity_dupes.go). Each row is
// already applied but reversible: a queue game parked as a duplicate (or turned into an update of a
// card), or a catalogue card merged into another. Confirm = done; "Not a duplicate" = undo (queue rows
// right away, catalogue merges on the pipeline's next run).

import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Container, Link, Paper, Stack, TextField, ToggleButton,
  ToggleButtonGroup, Typography,
} from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { authedFetch } from '../../pocketbase/pocketbase';

interface Side {
  id: string;
  title: string;
  author?: string;
  kind?: string;
  state?: string;
  slug?: string;
  hidden?: boolean;
  link?: string;
  thumbs?: string[];
  private?: boolean;
}

interface Dupe {
  kind: 'queue' | 'catalog';
  id: string;
  status: string;
  relation: string;
  action?: string;
  by?: string;
  confidence?: number;
  evidence?: string;
  at: string;
  decided_by?: string;
  subject: Side;
  target?: Side;
}

const RELATION: Record<string, string> = {
  same_game: 'Same game',
  older_version: 'Older version',
  newer_version: 'Newer version (card updated)',
  censored_or_edited_copy: 'Edited copy',
  mod_or_expansion: 'Mod / expansion',
  translation: 'Translation',
  sister_game_same_template: 'Sister game',
  different_game: 'Different game',
  junk: 'Junk – your earlier pick in the static gallery',
};

const blobCache = new Map<string, Promise<string>>();

function privateFile(id: string, name: string): Promise<string> {
  const key = `${id}/${name}`;
  let p = blobCache.get(key);
  if (!p) {
    p = authedFetch(`/api/review/${id}/file/${encodeURIComponent(name)}`, { method: 'GET' })
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.blob(); })
      .then((b) => URL.createObjectURL(b));
    p.catch(() => blobCache.delete(key));
    blobCache.set(key, p);
  }
  return p;
}

function Thumb({ side, src }: { side: Side; src: string }) {
  const [url, setUrl] = useState(side.private ? '' : src);
  useEffect(() => {
    if (!side.private) return;
    let live = true;
    privateFile(side.id, src).then((u) => { if (live) setUrl(u); }).catch(() => {});
    return () => { live = false; };
  }, [side.id, side.private, src]);
  if (!url) return <Box sx={{ width: 160, height: 220, bgcolor: 'action.hover', borderRadius: 1 }} />;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer">
      <Box component="img" src={url} loading="lazy"
        sx={{ width: 160, height: 220, objectFit: 'cover', objectPosition: 'top', borderRadius: 1, display: 'block' }} />
    </a>
  );
}

function SideCard({ label, side }: { label: string; side?: Side }) {
  if (!side) return null;
  const link = side.link || '';
  return (
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="subtitle1" sx={{ fontWeight: 600, lineHeight: 1.3 }}>
        {link.startsWith('/') ? (
          <Link component={RouterLink} to={link} target="_blank">{side.title || side.id}</Link>
        ) : link ? (
          <Link href={link} target="_blank" rel="noopener noreferrer">{side.title || side.id}</Link>
        ) : (side.title || side.id)}
      </Typography>
      <Stack direction="row" spacing={0.5} sx={{ my: 0.5, flexWrap: 'wrap' }}>
        {side.author && <Chip size="small" label={side.author} />}
        {side.kind && <Chip size="small" variant="outlined" label={side.kind === 'img' ? 'static' : 'interactive'} />}
        {side.state && <Chip size="small" variant="outlined" label={side.state} />}
        {side.hidden && <Chip size="small" color="warning" label="hidden" />}
      </Stack>
      <Stack direction="row" spacing={1} sx={{ overflowX: 'auto' }}>
        {(side.thumbs || []).map((t) => <Thumb key={t} side={side} src={t} />)}
      </Stack>
    </Box>
  );
}

function DupeRow({ d, onDone }: { d: Dupe; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const decide = async (action: 'confirm' | 'revert') => {
    setBusy(true);
    setErr('');
    try {
      const r = await authedFetch(`/api/review/dupes/${d.kind}/${d.id}/${action}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ note }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || `HTTP ${r.status}`);
      onDone();
    } catch (e) {
      setErr(String((e as Error).message || e));
    } finally {
      setBusy(false);
    }
  };
  const pending = d.status === 'pending';
  return (
    <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
      <Stack direction="row" spacing={1} sx={{ mb: 1, alignItems: 'center', flexWrap: 'wrap' }}>
        <Chip size="small" color="primary" label={RELATION[d.relation] || d.relation} />
        <Chip size="small" variant="outlined" label={d.kind === 'queue' ? 'review queue' : 'catalogue merge'} />
        {d.by && <Chip size="small" variant="outlined" label={`by ${d.by}`} />}
        {!!d.confidence && <Chip size="small" variant="outlined" label={`${Math.round(d.confidence * 100)}%`} />}
        {d.status !== 'pending' && <Chip size="small" color={d.status === 'confirmed' ? 'success' : 'warning'} label={d.status.replace('_', ' ')} />}
        {d.decided_by && <Typography variant="caption" color="text.secondary">{d.decided_by}</Typography>}
        <Box sx={{ flex: 1 }} />
        <Typography variant="caption" color="text.secondary">{(d.at || '').slice(0, 16).replace('T', ' ')}</Typography>
      </Stack>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
        <SideCard label={d.kind === 'queue' ? 'Our copy (queue)' : 'Merged card'} side={d.subject} />
        <SideCard label="Kept card" side={d.target} />
      </Stack>
      {d.evidence && <Typography variant="body2" sx={{ mt: 1, whiteSpace: 'pre-wrap' }}>{d.evidence}</Typography>}
      {(pending || d.status === 'revert_requested') && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1.5, alignItems: { sm: 'center' } }}>
          <TextField size="small" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} sx={{ flex: 1 }} />
          <Button variant="contained" color="success" disabled={busy} onClick={() => decide('confirm')}>Confirm</Button>
          {pending && <Button variant="outlined" color="warning" disabled={busy} onClick={() => decide('revert')}>Not a duplicate – undo</Button>}
        </Stack>
      )}
      {err && <Alert severity="error" sx={{ mt: 1 }}>{err}</Alert>}
    </Paper>
  );
}

export default function DupesPanel() {
  const [tab, setTab] = useState<'pending' | 'done'>('pending');
  const [items, setItems] = useState<Dupe[] | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    setErr('');
    try {
      const r = await authedFetch(`/api/review/dupes${tab === 'done' ? '?status=done' : ''}`, { method: 'GET' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setItems((await r.json()).items || []);
    } catch (e) {
      setErr(String((e as Error).message || e));
      setItems([]);
    }
  }, [tab]);
  useEffect(() => { setItems(null); load(); }, [load]);

  return (
    <Container maxWidth="lg" sx={{ py: 3 }}>
      <Stack direction="row" sx={{ mb: 1, alignItems: 'center' }}>
        <Typography variant="h5" sx={{ flex: 1 }}>Duplicates</Typography>
        <ToggleButtonGroup size="small" exclusive value={tab} onChange={(_, v) => v && setTab(v)}>
          <ToggleButton value="pending">To check</ToggleButton>
          <ToggleButton value="done">Decided</ToggleButton>
        </ToggleButtonGroup>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Duplicates and old versions the system has already handled on its own. Everything here is reversible:
        confirm if it is right, or undo if these are different games.
      </Typography>
      {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
      {items === null ? <CircularProgress /> : items.length === 0 ? (
        <Typography color="text.secondary">Nothing here.</Typography>
      ) : items.map((d) => <DupeRow key={`${d.kind}:${d.id}`} d={d} onDone={load} />)}
    </Container>
  );
}
