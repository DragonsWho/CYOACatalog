// /moderator/suggestions — manual gate for user-suggested links from /add-next. Approve → state
// "queued" (the night script picks it up); decline → "dismissed" with an optional reason shown to
// the submitter. Before approving, moderators can classify inline (no schema change — fields
// already on game_pipeline_state):
// - Rating (type: SFW/Ecchi/NSFW/Extreme) → catalog rating tag + downstream NSFW gate
// (s06b_review_gate);
// - Fresh (data.original) → games.original_release (green badge / front-page pin for a genuine
// author release);
// - Note (data.mod_note) → PRIVATE note for the night pipeline agent (distinct from the decline
// reason).
// Edits save instantly via POST /suggestions/{id}/update and ride the record through the pipeline.
// - Fix link: users sometimes post a forum thread; the moderator pastes the game link instead
//   (source_url/original_url; the submitted link stays in data.submitted_url).
// - Uploaded static packs (source_url upload://…, pages in cyoa_pages): previews instead of the fake
//   link; approve sends them to the worker as usual (static_download reads the record's files).
// - To translation: approve (state "queued", or the worker's ingest skips the row) and hand the
//   link to the translation desk (POST /api/tr/admin/import, same as /translate/mod New games).

import { useState, useEffect, useCallback } from 'react';
import {
  Box, Typography, Paper, Stack, Button, Chip, Link, Alert, CircularProgress,
  TextField,
} from '@mui/material';
import { authedFetch } from '../../pocketbase/pocketbase';
import { ApiError, trApi } from '../Translate/api';

interface Suggestion {
  id: string;
  slug: string;
  url: string;
  submitted_url: string;  // the link the user posted, set once the moderator fixed it
  pages: string[];  // uploaded page files (cyoa_pages) of an upload://… pack
  type: string;
  note: string;
  mod_note: string;  // private moderator note, seen by the night agent
  original: boolean;  // "Fresh" — genuine author release (games.original_release)
  kind: string;  // "static" for image packs / imgchest links
  submitter: string;
  created: string;
  dup_game_id: string;  // possible catalog duplicate, found server-side
  dup_game_title: string;
}

const RATINGS = ['SFW', 'Ecchi', 'NSFW', 'Extreme'] as const;
const UPLOAD_PREFIX = 'upload://';
const pageUrl = (id: string, name: string, thumb = false) =>
  `/api/files/game_pipeline_state/${id}/${encodeURIComponent(name)}${thumb ? '?thumb=100x100' : ''}`;
const PREVIEW_PAGES = 12;

// Same submitter, same page count, earlier in the list: a re-sent pack (the form was submitted twice).
function resentOf(s: Suggestion, all: Suggestion[]): Suggestion | undefined {
  if (!s.url.startsWith(UPLOAD_PREFIX) || !s.pages?.length) return undefined;
  return all.find((o) => o.id !== s.id && o.url.startsWith(UPLOAD_PREFIX) && o.submitter === s.submitter &&
    (o.pages?.length || 0) === s.pages.length && o.created < s.created);
}

const TR_SRC_LANGS = ['ko', 'ja', 'zh', 'ru'] as const;
type Rating = (typeof RATINGS)[number];

function ratingColor(r: string): 'success' | 'warning' | 'error' | 'default' {
  switch (r) {
    case 'SFW': return 'success';
    case 'Ecchi': return 'warning';
    case 'NSFW': return 'error';
    case 'Extreme': return 'error';
    default: return 'default';
  }
}

export default function SuggestionsPanel() {
  const [items, setItems] = useState<Suggestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [patchingId, setPatchingId] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [urlEdit, setUrlEdit] = useState<{ id: string; value: string } | null>(null);
  const [trOpen, setTrOpen] = useState<{ id: string; src: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await authedFetch('/api/pipeline/suggestions');
      const data = await res.json().catch(() => ({}));
      if (res.ok) setItems(data.items || []);
      else setError(data.message || 'Failed to load suggestions');
    } catch {
      setError('Network error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const act = async (id: string, action: 'approve' | 'decline') => {
    let body: string | undefined;
    if (action === 'decline') {
      const reason = prompt('Reason (shown to the submitter, optional):', '');
      if (reason === null) return;
      body = JSON.stringify({ reason });
    }
    setBusy(id);
    setError('');
    try {
      const res = await authedFetch(`/api/pipeline/suggestions/${id}/${action}`, {
        method: 'POST',
        body,
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setItems((prev) => prev.filter((s) => s.id !== id));
      else setError(data.message || `${action} failed`);
    } catch {
      setError('Network error');
    } finally {
      setBusy(null);
    }
  };

  // Inline classification edit: trust the server echo and patch the local row from the response.
  const patch = async (id: string, fields: Record<string, unknown>): Promise<boolean> => {
    setPatchingId(id);
    setError('');
    try {
      const res = await authedFetch(`/api/pipeline/suggestions/${id}/update`, {
        method: 'POST',
        body: JSON.stringify(fields),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setItems((prev) => prev.map((s) => (s.id === id
          ? {
            ...s,
            type: typeof data.type === 'string' ? data.type : s.type,
            original: typeof data.original === 'boolean' ? data.original : s.original,
            mod_note: typeof data.mod_note === 'string' ? data.mod_note : s.mod_note,
            url: typeof data.url === 'string' && data.url ? data.url : s.url,
          }
          : s)));
        return true;
      }
      setError(data.message || 'Update failed');
      return false;
    } catch {
      setError('Network error');
      return false;
    } finally {
      setPatchingId(null);
    }
  };

  const saveNote = async (id: string) => {
    const draft = noteDrafts[id] ?? '';
    const ok = await patch(id, { mod_note: draft });
    if (ok) {
      setNoteDrafts((p) => { const n = { ...p }; delete n[id]; return n; });
    }
  };

  const saveUrl = async (s: Suggestion) => {
    if (!urlEdit || urlEdit.id !== s.id) return;
    const v = urlEdit.value.trim();
    if (!v || v === s.url) { setUrlEdit(null); return; }
    const ok = await patch(s.id, { source_url: v });
    if (ok) {
      setUrlEdit(null);
      load(); // refresh the possible-duplicate hint for the new link
    }
  };

  // Approve first: the desk's ingest reuses this row by its link and runs no step on a "suggested" one.
  const sendToTranslation = async (s: Suggestion, src: string) => {
    setBusy(s.id);
    setError('');
    setInfo('');
    try {
      const note = `Sent to the translation desk (${src} → en).` + (s.mod_note ? `\n${s.mod_note}` : '');
      await authedFetch(`/api/pipeline/suggestions/${s.id}/update`, {
        method: 'POST',
        body: JSON.stringify({ mod_note: note.slice(0, 1000) }),
      }).catch(() => undefined);
      const res = await authedFetch(`/api/pipeline/suggestions/${s.id}/approve`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || 'approve failed');
        return;
      }
      setItems((prev) => prev.filter((x) => x.id !== s.id));
      setTrOpen(null);
      try {
        const f = new FormData();
        f.set('game', s.url);
        f.set('src', src);
        f.set('dst', 'en');
        const r = await trApi.importGame(f);
        setInfo(`Sent to the translation desk as ${r.project.key}` +
          (r.workers_online ? ' – the home worker is on it.' : ' – the home worker is offline, it starts when it is back.'));
      } catch (e) {
        setError(`Approved, but the desk import failed: ${e instanceof ApiError ? e.message : String(e)}. ` +
          'Add the link by hand in /translate/mod → New games.');
      }
    } catch {
      setError('Network error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Box sx={{ maxWidth: 900, mx: 'auto', width: '100%' }}>
      <Typography variant="h5" sx={{ mb: 2 }}>
        Suggested links {!loading && `(${items.length})`}
      </Typography>

      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
      {info && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setInfo('')}>{info}</Alert>}

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
          <CircularProgress />
        </Box>
      ) : items.length === 0 ? (
        <Typography color="text.secondary" textAlign="center" sx={{ py: 4 }}>
          No pending suggestions – inbox zero 🎉
        </Typography>
      ) : (
        <Stack spacing={1.5}>
          {items.map((s) => {
            const draft = noteDrafts[s.id];
            const noteVal = draft !== undefined ? draft : s.mod_note;
            const noteDirty = draft !== undefined && draft !== s.mod_note;
            const rowBusy = patchingId === s.id;
            return (
            <Paper key={s.id} variant="outlined" sx={{ p: 2 }}>
              <Stack
                direction={{ xs: 'column', sm: 'row' }}
                spacing={1.5}
                alignItems={{ sm: 'flex-start' }}
                justifyContent="space-between"
              >
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  {urlEdit?.id === s.id ? (
                    <Stack direction="row" spacing={1} alignItems="flex-start">
                      <TextField
                        value={urlEdit.value}
                        onChange={(ev) => setUrlEdit({ id: s.id, value: ev.target.value })}
                        onKeyDown={(ev) => {
                          if (ev.key === 'Enter') saveUrl(s);
                          if (ev.key === 'Escape') setUrlEdit(null);
                        }}
                        placeholder="Link to the game itself…"
                        size="small"
                        fullWidth
                        autoFocus
                        disabled={rowBusy}
                      />
                      <Button size="small" variant="contained" disabled={rowBusy} onClick={() => saveUrl(s)} sx={{ flexShrink: 0 }}>
                        Save
                      </Button>
                      <Button size="small" disabled={rowBusy} onClick={() => setUrlEdit(null)} sx={{ flexShrink: 0 }}>
                        Cancel
                      </Button>
                    </Stack>
                  ) : (
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap' }}>
                      {s.url.startsWith(UPLOAD_PREFIX) ? (
                        <Typography sx={{ fontWeight: 600 }}>
                          Uploaded pack · {s.pages?.length || 0} {(s.pages?.length || 0) === 1 ? 'page' : 'pages'}
                        </Typography>
                      ) : (
                      <Link href={s.url} target="_blank" rel="noopener noreferrer" sx={{ wordBreak: 'break-all', fontWeight: 600 }}>
                        {s.url}
                      </Link>
                      )}
                      {s.kind === 'static' && (
                        <Chip size="small" label="static" color="info" variant="outlined" />
                      )}
                      {s.url.startsWith('http') && (
                        <Button size="small" variant="text" disabled={rowBusy} onClick={() => setUrlEdit({ id: s.id, value: s.url })} sx={{ minWidth: 0, py: 0 }}>
                          Fix link
                        </Button>
                      )}
                    </Stack>
                  )}
                  {s.submitted_url && s.submitted_url !== s.url && (
                    <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.25, wordBreak: 'break-all' }}>
                      submitted: {s.submitted_url}
                    </Typography>
                  )}
                  <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                    {s.submitter ? `by ${s.submitter}` : 'submitter unknown'}
                    {s.created && ` · ${new Date(s.created).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`}
                    {' · '}{s.slug}
                  </Typography>
                  {s.note && (
                    <Typography variant="body2" sx={{ mt: 0.5, fontStyle: 'italic' }}>
                      “{s.note}”
                    </Typography>
                  )}
                  {s.url.startsWith(UPLOAD_PREFIX) && (s.pages?.length ? (
                    <Stack direction="row" spacing={0.75} sx={{ mt: 1, flexWrap: 'wrap', rowGap: 0.75 }}>
                      {s.pages.slice(0, PREVIEW_PAGES).map((name, i) => (
                        <Link key={name} href={pageUrl(s.id, name)} target="_blank" rel="noopener noreferrer" title={`Page ${i + 1}: ${name}`}>
                          <Box
                            component="img"
                            src={pageUrl(s.id, name, true)}
                            alt={`page ${i + 1}`}
                            loading="lazy"
                            sx={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 1, display: 'block', border: 1, borderColor: 'divider' }}
                          />
                        </Link>
                      ))}
                      {s.pages.length > PREVIEW_PAGES && (
                        <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>
                          +{s.pages.length - PREVIEW_PAGES} more
                        </Typography>
                      )}
                    </Stack>
                  ) : (
                    <Alert severity="info" sx={{ mt: 1, py: 0 }}>No pages arrived with this upload – nothing to publish.</Alert>
                  ))}
                  {(() => {
                    const first = resentOf(s, items);
                    return first ? (
                      <Alert severity="warning" sx={{ mt: 1, py: 0 }}>
                        Looks like a re-sent pack: same user and page count as {first.slug}.
                      </Alert>
                    ) : null;
                  })()}
                  {s.dup_game_id && (
                    <Alert severity="warning" sx={{ mt: 1, py: 0 }}>
                      Possible duplicate:{' '}
                      <Link href={`/game/${s.dup_game_id}`} target="_blank" rel="noopener noreferrer">
                        {s.dup_game_title || 'catalog entry'}
                      </Link>
                    </Alert>
                  )}

                  <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 1.25, flexWrap: 'wrap', rowGap: 0.75 }}>
                    <Typography variant="caption" color="text.secondary" sx={{ mr: 0.25 }}>Rating:</Typography>
                    {RATINGS.map((rt: Rating) => {
                      const active = s.type === rt;
                      return (
                        <Chip
                          key={rt}
                          label={rt}
                          size="small"
                          color={ratingColor(rt)}
                          variant={active ? 'filled' : 'outlined'}
                          disabled={rowBusy}
                          onClick={() => { if (!active) patch(s.id, { type: rt }); }}
                          sx={{ cursor: 'pointer', opacity: active ? 1 : 0.5 }}
                        />
                      );
                    })}
                    <Chip
                      label={s.original ? 'Fresh ✓' : 'Fresh'}
                      size="small"
                      variant={s.original ? 'filled' : 'outlined'}
                      disabled={rowBusy}
                      onClick={() => patch(s.id, { original: !s.original })}
                      sx={{
                        cursor: 'pointer',
                        ml: 0.5,
                        fontWeight: 'bold',
                        ...(s.original
                          ? { backgroundColor: '#71ce6d', color: '#0b3d12', '&:hover': { backgroundColor: '#63c05f' } }
                          : { borderColor: '#71ce6d', color: '#4a9e46', opacity: 0.7 }),
                      }}
                    />
                    {rowBusy && <CircularProgress size={14} sx={{ ml: 0.5 }} />}
                  </Stack>

                  <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mt: 1 }}>
                    <TextField
                      value={noteVal}
                      onChange={(ev) => setNoteDrafts((p) => ({ ...p, [s.id]: ev.target.value }))}
                      placeholder="Note for the night agent (private)…"
                      size="small"
                      fullWidth
                      multiline
                      maxRows={4}
                      disabled={rowBusy}
                    />
                    <Button
                      variant="text"
                      size="small"
                      disabled={rowBusy || !noteDirty}
                      onClick={() => saveNote(s.id)}
                      sx={{ mt: 0.25, flexShrink: 0 }}
                    >
                      Save
                    </Button>
                  </Stack>

                  {trOpen?.id === s.id && (
                    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 1, flexWrap: 'wrap', rowGap: 0.75 }}>
                      <Typography variant="caption" color="text.secondary">Game language:</Typography>
                      {TR_SRC_LANGS.map((l) => (
                        <Chip
                          key={l}
                          label={l}
                          size="small"
                          color="primary"
                          variant={trOpen.src === l ? 'filled' : 'outlined'}
                          onClick={() => setTrOpen({ id: s.id, src: l })}
                          sx={{ cursor: 'pointer' }}
                        />
                      ))}
                      <Typography variant="caption" color="text.secondary">→ en</Typography>
                      <Button size="small" variant="contained" disabled={busy === s.id} onClick={() => sendToTranslation(s, trOpen.src)}>
                        Send to the desk
                      </Button>
                      <Button size="small" disabled={busy === s.id} onClick={() => setTrOpen(null)}>
                        Cancel
                      </Button>
                    </Stack>
                  )}
                </Box>

                <Stack direction="row" spacing={1} sx={{ flexShrink: 0, pt: { sm: 0.25 }, flexWrap: 'wrap', rowGap: 1 }}>
                  <Button
                    variant="contained"
                    color="success"
                    size="small"
                    disabled={busy === s.id}
                    onClick={() => act(s.id, 'approve')}
                  >
                    Approve
                  </Button>
                  <Button
                    variant="outlined"
                    color="error"
                    size="small"
                    disabled={busy === s.id}
                    onClick={() => act(s.id, 'decline')}
                  >
                    Decline
                  </Button>
                  {s.kind !== 'static' && s.url.startsWith('http') && (
                    <Button
                      variant="outlined"
                      size="small"
                      disabled={busy === s.id}
                      onClick={() => setTrOpen(trOpen?.id === s.id ? null : { id: s.id, src: 'ko' })}
                    >
                      To translation
                    </Button>
                  )}
                </Stack>
              </Stack>
            </Paper>
          );
          })}
        </Stack>
      )}
    </Box>
  );
}
