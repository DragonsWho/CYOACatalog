// Translation moderators (trusted proofreaders; /translate/mod): the weekly report in English and what
// waits for a decision, with the buttons a trusted member already has on the desk. The agent behind the
// report has no tools here: a moderator adds a note and asks for a rewritten report, and the coordinator
// sees both. Wishes, publishing and hiding games stay with the coordinator.

import { useCallback, useContext, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Container, IconButton, MenuItem, Select, Stack, TextField, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { ApiError, CoordDigest, CoordItem, CoordNote, CoordReport, Role, trApi } from './api';
import { timeAgo } from './cards';
import { Diff } from './diff';
import { readable } from './text';
import { DeskPathContext } from './lab/flags';

const KIND: Record<string, string> = {
  minor_image: 'Picture: underage-looking character (blocks the release)',
  image_text: 'Untranslated text in a picture',
  layout: 'Broken layout',
  unmatched: 'A quick fix that matched no line',
  credits: 'A comment on the credits (original creator, names)',
};

export default function ModeratorPage() {
  const deskPath = useContext(DeskPathContext);
  const [role, setRole] = useState<Role | null>(null);
  const [rep, setRep] = useState<CoordReport | null>(null);
  const [notes, setNotes] = useState<CoordNote[]>([]);
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<{ id: string; at: string; title_en: string }[]>([]);
  const [d, setD] = useState<CoordDigest | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(async (id = '') => {
    try {
      const me = await trApi.me();
      setRole(me.role);
      if (me.role !== 'trusted' && me.role !== 'coordinator') return;
      const [r, l, dg] = await Promise.all([trApi.coordReport(id), trApi.coordReports(), trApi.coordDigest()]);
      setRep(r.report); setNotes(r.notes); setBusy(r.busy); setList(l.items); setD(dg);
    } catch (e) { setErr(e instanceof ApiError ? e.message : String(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const fail = (e: unknown) => setMsg(e instanceof ApiError ? e.message : String(e));
  const sendNote = async (andRun: boolean) => {
    try {
      if (note.trim()) await trApi.coordNote(note.trim(), rep?.id ?? '');
      setNote('');
      if (andRun) { await trApi.coordRunReport(); setMsg('The agent is rewriting the report with your notes – usually a few minutes.'); } else setMsg('Note saved. The coordinator sees it, and the next report answers it.');
      load(rep?.id);
    } catch (e) { fail(e); }
  };

  if (role && role !== 'trusted' && role !== 'coordinator') {
    return <Container maxWidth="md" sx={{ py: 3 }}><Alert severity="info">This page is for translation moderators (trusted proofreaders).</Alert></Container>;
  }
  const title = (k: string) => d?.titles?.[k] ?? k;
  const why = (id: string) => rep?.items?.[id]?.en;
  return (
    <Container maxWidth="md" sx={{ py: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <IconButton size="small" component={RouterLink} to={deskPath}><ArrowBackIcon fontSize="small" /></IconButton>
        <Typography variant="h5" sx={{ flex: 1 }}>Translation moderation</Typography>
        <Button size="small" component={RouterLink} to={`${deskPath}/all`} sx={{ textTransform: 'none' }}>All suggestions</Button>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Every Monday an AI agent reads the desk and writes this report: what happened, what waits for a decision and what it suggests.
        You can act on the items below, or leave a note – the agent answers it in the next report and the coordinator reads it too.
      </Typography>
      {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
      {msg && <Alert severity="info" onClose={() => setMsg('')} sx={{ mb: 2 }}>{msg}</Alert>}
      {role === null && <CircularProgress size={24} />}

      <Card variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography variant="h6" sx={{ flex: 1 }}>{rep?.title_en || 'Weekly report'}</Typography>
          {list.length > 1 && (
            <Select size="small" value={rep?.id ?? ''} onChange={(e) => load(e.target.value)}>
              {list.map((r) => <MenuItem key={r.id} value={r.id}>{r.at.slice(0, 10)}</MenuItem>)}
            </Select>
          )}
        </Stack>
        {rep ? (
          <>
            <Typography variant="caption" color="text.secondary">{timeAgo(rep.at)} ago{rep.by ? ' · on request' : ' · weekly'}</Typography>
            <Box sx={{ '& h1,& h2,& h3': { fontSize: 16, mt: 2, mb: 0.5 }, '& p': { my: 0.75 }, '& ul': { pl: 2.5, my: 0.5, listStyle: 'disc' }, '& li': { display: 'list-item' } }}>
              <ReactMarkdown>{rep.en}</ReactMarkdown>
            </Box>
          </>
        ) : <Typography color="text.secondary">No report yet – the first one comes on Monday.</Typography>}
        {notes.length > 0 && (
          <Box sx={{ mt: 1.5 }}>
            <Typography variant="subtitle2">Notes for the next report</Typography>
            {notes.map((n) => <Typography key={n.id} variant="body2" sx={{ mt: 0.5, whiteSpace: 'pre-wrap' }}><b>{n.author}</b> · {timeAgo(n.at)} ago: {n.text}</Typography>)}
          </Box>
        )}
        <TextField multiline minRows={2} fullWidth size="small" sx={{ mt: 1.5 }} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="Disagree with the agent? Something it missed? Write it here." />
        <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
          <Button size="small" variant="outlined" disabled={!note.trim()} onClick={() => sendNote(false)} sx={{ textTransform: 'none' }}>Add a note</Button>
          <Button size="small" variant="contained" disabled={busy} onClick={() => sendNote(true)} sx={{ textTransform: 'none' }}>
            {busy ? 'The agent is writing…' : 'Send to the agent – rewrite the report'}
          </Button>
        </Stack>
      </Card>

      {d && (
        <>
          <Group title="Reports from players" help="Fixed on the desk (open the line); then Resolve. Picture reports block the release." items={d.reports} render={(x) => (
            <ItemCard key={x.id} x={x} title={title(x.project)} why={why(x.id)} deskPath={deskPath} tag={KIND[x.kind ?? ''] ?? x.kind}
              actions={[['Resolve', () => trApi.commentAction(x.id, 'resolve')]]} onDone={() => load(rep?.id)} onError={fail} />
          )} />
          <Group title="Edits the weekly check held" help="Applied by votes in a released game; they stay out of the game until someone ships or reverts them." items={d.check} render={(x) => (
            <ItemCard key={x.id} x={x} title={title(x.project)} why={why(x.id)} deskPath={deskPath} diff={[x.prev ?? '', x.text]}
              tag={x.v === 'revert' ? 'check: revert' : 'check: unsure'} note={x.note}
              actions={[['Ship it', () => trApi.check(x.id, 'ok')], ['Revert', () => trApi.check(x.id, 'revert')]]} onDone={() => load(rep?.id)} onError={fail} />
          )} />
          <Group title="Forgotten suggestions" help="Waiting for votes for a week or more; the check's advice next to each." items={d.recs} render={(x) => (
            <ItemCard key={x.id} x={x} title={title(x.project)} why={why(x.id)} deskPath={deskPath} diff={[x.current ?? '', x.text]}
              tag={`check: ${x.rec}`} note={x.note}
              actions={[['Apply', () => trApi.editAction(x.id, 'apply')], ['Reject', () => trApi.editAction(x.id, 'reject')]]} onDone={() => load(rep?.id)} onError={fail} />
          )} />
          <Group title="Wishes (the coordinator decides)" help="Game-wide requests. Add a note above if you have an opinion." items={d.wishes} render={(x) => (
            <ItemCard key={x.id} x={x} title={title(x.project)} why={why(x.id)} deskPath={deskPath} tag={`👍${x.up ?? 0} 👎${x.down ?? 0}`} actions={[]} onDone={() => load(rep?.id)} onError={fail} />
          )} />
        </>
      )}
    </Container>
  );
}

function Group({ title, help, items, render }: { title: string; help: string; items: CoordItem[]; render: (x: CoordItem) => JSX.Element }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 10);
  return (
    <Box sx={{ mb: 2.5 }}>
      <Stack direction="row" spacing={1} alignItems="center"><Typography variant="h6">{title}</Typography><Chip size="small" label={items.length} color={items.length ? 'warning' : 'default'} /></Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{help}</Typography>
      {items.length === 0 ? <Typography variant="body2" color="text.secondary">Nothing waits.</Typography> : <Stack spacing={1}>{shown.map(render)}</Stack>}
      {items.length > shown.length && <Button size="small" onClick={() => setAll(true)} sx={{ mt: 1, textTransform: 'none' }}>Show all {items.length}</Button>}
    </Box>
  );
}

function ItemCard({ x, title, why, deskPath, tag, diff, note, actions, onDone, onError }: {
  x: CoordItem; title: string; why?: string; deskPath: string; tag?: string; diff?: [string, string]; note?: string;
  actions: [string, () => Promise<unknown>][]; onDone: () => void; onError: (e: unknown) => void;
}) {
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try { await f(); onDone(); } catch (e) { onError(e); setBusy(false); }
  };
  return (
    <Card variant="outlined" sx={{ p: 1.25, opacity: busy ? 0.6 : 1 }}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 0.5 }}>
        <Typography variant="subtitle2">{title}</Typography>
        {tag && <Chip size="small" variant="outlined" label={tag} />}
        <Typography variant="caption" color="text.secondary">{x.author}{x.created ? ` · ${timeAgo(x.created)}` : ''}</Typography>
      </Stack>
      {x.src && <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{readable(x.src).slice(0, 400)}</Typography>}
      {diff ? <Diff before={diff[0]} after={diff[1]} /> : <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{x.text}</Typography>}
      {note && <Typography variant="caption" sx={{ display: 'block', color: 'info.light', mt: 0.5 }}>Check: {note}</Typography>}
      {why && <Typography variant="caption" sx={{ display: 'block', color: 'secondary.light', mt: 0.5 }}>Agent: {why}</Typography>}
      <Stack direction="row" spacing={1} sx={{ mt: 0.75 }} flexWrap="wrap" useFlexGap>
        {actions.map(([label, f]) => <Button key={label} size="small" variant="outlined" disabled={busy} onClick={() => run(f)} sx={{ textTransform: 'none' }}>{label}</Button>)}
        <Button size="small" component={RouterLink} to={`${deskPath}/${x.project}${x.u ? `?u=${encodeURIComponent(x.u)}` : ''}`} endIcon={<OpenInNewIcon sx={{ fontSize: 14 }} />} sx={{ textTransform: 'none' }}>Open on the desk</Button>
      </Stack>
    </Card>
  );
}
