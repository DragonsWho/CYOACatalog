// Moderator discussion thread for a review item or a mod ticket (collection mod_notes, Go:
// review_workbench.go). Compact by default: one line with the count and the last note; expands
// into the thread + composer. The old single-field note (moderator_note / internal_note) is shown
// read-only as the first entry. "New" = notes newer than what this browser last saw (localStorage).

import { useCallback, useContext, useEffect, useState } from 'react';
import { Box, Button, CircularProgress, IconButton, TextField, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { pb, AuthContext } from '../../pocketbase/pocketbase';
import { ModNote, ModNoteCount, ModNoteKind, markSeen, modNotesSeen } from './modNotesApi';

function ago(iso: string): string {
  const t = Date.parse(iso.replace(' ', 'T'));
  if (!t) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

interface Props {
  kind: ModNoteKind;
  target: string;
  summary?: ModNoteCount;       // from fetchModNoteCounts — avoids a request per collapsed card
  legacyNote?: string;          // old single-field note, shown read-only
  defaultOpen?: boolean;
  onChange?: (summary: ModNoteCount) => void;
}

export default function ModThread({ kind, target, summary, legacyNote, defaultOpen, onChange }: Props) {
  const { user } = useContext(AuthContext);
  const [open, setOpen] = useState(!!defaultOpen);
  const [notes, setNotes] = useState<ModNote[] | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await pb.send(`/api/mod-notes?kind=${kind}&target=${encodeURIComponent(target)}`,
        { method: 'GET' });
      const items: ModNote[] = res?.items ?? [];
      setNotes(items);
      if (items.length) markSeen(kind, target, items[items.length - 1].created);
    } catch {
      setErr('Failed to load the thread');
    }
  }, [kind, target]);

  useEffect(() => { if (open && notes === null) load(); }, [open, notes, load]);

  const send = async () => {
    const text = draft.trim();
    if (!text) return;
    setBusy(true);
    setErr('');
    try {
      const n: ModNote = await pb.send('/api/mod-notes', { method: 'POST', body: { kind, target, text } });
      const next = [...(notes ?? []), n];
      setNotes(next);
      setDraft('');
      markSeen(kind, target, n.created);
      onChange?.({ n: next.length, last: n.created, last_author: n.author_name, last_text: n.text });
    } catch {
      setErr('Failed to send');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await pb.send(`/api/mod-notes/${id}`, { method: 'DELETE' });
      setNotes((prev) => (prev ?? []).filter((x) => x.id !== id));
    } catch {
      setErr('Failed to delete');
    }
  };

  const count = notes ? notes.length : (summary?.n ?? 0);
  const unseen = !!summary?.last && summary.last > modNotesSeen(kind, target) && !notes;
  const lastLine = summary?.last_text
    ? `${summary.last_author}: ${summary.last_text}`
    : legacyNote ? `note: ${legacyNote}` : '';

  return (
    <Box sx={{ my: 1, border: 1, borderColor: 'divider', borderRadius: 1, overflow: 'hidden' }}>
      <Box
        onClick={() => setOpen((o) => !o)}
        sx={{
          display: 'flex', alignItems: 'center', gap: 1, px: 1.25, py: 0.75, cursor: 'pointer',
          '&:hover': { bgcolor: 'action.hover' },
        }}
      >
        <Typography variant="body2" sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
          💬 {count || ''}
        </Typography>
        {unseen && (
          <Box sx={{ px: 0.75, borderRadius: 1, bgcolor: 'error.main', color: '#fff', fontSize: 11 }}>new</Box>
        )}
        <Typography
          variant="body2"
          sx={{ color: 'text.secondary', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}
        >
          {open ? 'Moderator discussion' : (lastLine || 'Discuss with other moderators…')}
        </Typography>
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>{open ? '▲' : '▼'}</Typography>
      </Box>

      {open && (
        <Box sx={{ px: 1.25, pb: 1.25 }}>
          {legacyNote && (
            <Box sx={{ py: 0.5, borderBottom: 1, borderColor: 'divider' }}>
              <Typography variant="caption" sx={{ color: 'text.secondary' }}>old note</Typography>
              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{legacyNote}</Typography>
            </Box>
          )}
          {notes === null && !err && <Box sx={{ py: 1 }}><CircularProgress size={16} /></Box>}
          {(notes ?? []).map((n) => (
            <Box key={n.id} sx={{ py: 0.5, display: 'flex', gap: 0.5, alignItems: 'flex-start' }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                  <b>{n.author_name || '?'}</b> · {ago(n.created)}
                </Typography>
                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                  {n.text}
                </Typography>
              </Box>
              {n.author === user?.id && (
                <IconButton size="small" aria-label="Delete note" onClick={() => remove(n.id)}>
                  <CloseIcon sx={{ fontSize: 14 }} />
                </IconButton>
              )}
            </Box>
          ))}
          <Box sx={{ display: 'flex', gap: 1, mt: 1, alignItems: 'flex-end' }}>
            <TextField
              fullWidth
              size="small"
              multiline
              maxRows={6}
              placeholder="Write to other moderators… (Ctrl+Enter to send)"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); }}
            />
            <Button variant="outlined" size="small" disabled={busy || !draft.trim()} onClick={send}>
              Send
            </Button>
          </Box>
          {err && <Typography variant="caption" color="error">{err}</Typography>}
        </Box>
      )}
    </Box>
  );
}
