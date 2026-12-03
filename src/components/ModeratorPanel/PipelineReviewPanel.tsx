// Pipeline review queue + link intake form. Lists games in state="awaiting_review" (already
// uploaded to self-hosting). Two modes: the full list with filters (owner: perm `perms`) and one game
// at a time ("Approve? Reject? Comment and pass up? N left") for moderators – no scrolling through
// the queue. Approve sets state=approved; publication into the catalog is done by the Go cron
// publication_queue.go. Static games are approved only when clickable (card markup done); before that
// a moderator flags them "ready". Flags (junk / pass up / ready) take a game out of the stream; the
// full list filters by them. The card itself is ReviewCard.tsx. Backend: pb_hooks/pipeline_review.pb.js
// (/api/pipeline/*) + review_workbench.go (/api/review/*).

import { useState, useEffect, useContext, useCallback, useMemo } from 'react';
import {
  Container, Typography, Paper, Box, Button, Chip, CircularProgress,
  TextField, Snackbar, Alert, Pagination, ToggleButton, ToggleButtonGroup,
} from '@mui/material';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AuthContext, pb } from '../../pocketbase/pocketbase';
import { GameMetaValue } from '../GameMeta/types';
import StaticPagesEditor from './StaticPagesEditor';
import ModThread from '../Moderation/ModThread';
import { fetchModNoteCounts, ModNoteCount } from '../Moderation/modNotesApi';
import { fetchMyModPerms } from '../../utils/modPerms';
import ReviewCard from './ReviewCard';
import { ReviewItem, OverviewItem, ReviewFlagKind } from './reviewTypes';

type View = 'all' | 'static' | 'interactive' | 'split';
type Mode = 'list' | 'one';
type Flag = 'marked' | 'community' | 'dedup' | 'discussed' | 'reworked' | ReviewFlagKind;
const FLAG_LABEL: Record<Flag, string> = {
  marked: '✓ Cards marked',
  community: 'Suggested by users',
  dedup: 'Possible duplicate',
  discussed: 'Discussed',
  reworked: 'Back from rework',
  escalate: '⬆ Passed up',
  junk: '🗑 Junk?',
  ready: '✓ Checked, waits for markup',
};
type Sort = 'default' | 'newest' | 'oldest';

// Live iframes are heavy — never mount more than a page of them at once.
const PER_PAGE = 10;

export default function PipelineReviewPanel() {
  const { signedIn, isModerator } = useContext(AuthContext);
  const navigate = useNavigate();

  const [items, setItems] = useState<ReviewItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [overview, setOverview] = useState<Record<string, OverviewItem>>({});
  const [splitItems, setSplitItems] = useState<OverviewItem[]>([]);
  const [noteCounts, setNoteCounts] = useState<Record<string, ModNoteCount>>({});
  const [params, setParams] = useSearchParams();
  const view = (params.get('view') as View) || 'all';
  const flags = useMemo(
    () => new Set((params.get('f') || '').split(',').filter(Boolean) as Flag[]),
    [params],
  );
  const sort = (params.get('sort') as Sort) || 'default';
  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
    setPage(1);
  };
  const toggleFlag = (f: Flag) => {
    const n = new Set(flags);
    if (n.has(f)) n.delete(f); else n.add(f);
    setParam('f', Array.from(n).join(','));
  };

  // Full list only for those who manage moderators (the owner); everybody else reviews one at a time.
  const [canList, setCanList] = useState(false);
  useEffect(() => {
    fetchMyModPerms().then((m) => setCanList(m.perms.includes('perms')));
  }, []);
  const mode: Mode = canList ? ((params.get('mode') as Mode) || 'list') : 'one';
  // One-at-a-time: games skipped this session go to the back of the stream.
  const [skipped, setSkipped] = useState<string[]>([]);

  const [submitUrl, setSubmitUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<{ msg: string; sev: 'success' | 'error' } | null>(null);

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');

  const isStatic = useCallback(
    (it: ReviewItem) => (overview[it.id]?.kind ? overview[it.id].kind === 'img' : !it.hosted_url),
    [overview],
  );
  const hasFlag = useCallback((it: ReviewItem, f: Flag) => {
    if (f === 'marked') return !!overview[it.id]?.markup;
    if (f === 'community') return it.community;
    if (f === 'dedup') return (it.review_reasons?.length ?? 0) > 0 || !!it.dedup_note;
    if (f === 'discussed') return (noteCounts[it.id]?.n ?? 0) > 0 || !!it.moderator_note;
    if (f === 'junk' || f === 'escalate' || f === 'ready') return overview[it.id]?.flag?.kind === f;
    return !!overview[it.id]?.rework;
  }, [noteCounts, overview]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let out = items.filter((it) => (view === 'static' ? isStatic(it) : view === 'interactive' ? !isStatic(it) : true));
    flags.forEach((f) => { out = out.filter((it) => hasFlag(it, f)); });
    if (q) {
      out = out.filter((it) =>
        (it.title || '').toLowerCase().includes(q)
        || (it.author || '').toLowerCase().includes(q)
        || (it.slug || '').toLowerCase().includes(q));
    }
    if (sort !== 'default') {
      out = [...out].sort((a, b) => (a.created < b.created ? -1 : 1) * (sort === 'newest' ? -1 : 1));
    } else {
      // stable: server order (community first), then games with card markup above the rest
      const rank = (it: ReviewItem) => (it.community ? 0 : overview[it.id]?.markup ? 1 : 2);
      out = [...out].sort((a, b) => rank(a) - rank(b));
    }
    return out;
  }, [items, search, view, flags, sort, isStatic, hasFlag, overview]);

  // The stream: current filters (view chips), minus flagged games (already have a verdict), skipped last.
  const stream = useMemo(() => {
    const open = filtered.filter((it) => !overview[it.id]?.flag);
    const sk = new Set(skipped);
    return [...open.filter((it) => !sk.has(it.id)), ...skipped.map((id) => open.find((it) => it.id === id)).filter(Boolean) as ReviewItem[]];
  }, [filtered, overview, skipped]);
  const current = stream[0];
  const skip = (id: string) => setSkipped((p) => [...p.filter((x) => x !== id), id]);

  const counts = useMemo(() => {
    const c = { all: items.length, static: 0, interactive: 0, split: splitItems.length } as Record<View, number>;
    items.forEach((it) => { if (isStatic(it)) c.static += 1; else c.interactive += 1; });
    return c;
  }, [items, splitItems, isStatic]);
  const flagCount = (f: Flag) => items.filter((it) => hasFlag(it, f)).length;

  const pageCount = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
  const safePage = Math.min(page, pageCount);
  const pageItems = filtered.slice((safePage - 1) * PER_PAGE, safePage * PER_PAGE);

  useEffect(() => {
    if (!signedIn || !isModerator) navigate('/');
  }, [signedIn, isModerator, navigate]);

  const load = useCallback(async () => {
    setLoading(true);
    // Overview/counts are extras: the queue must still render if they fail (older backend).
    pb.send('/api/review/overview', { method: 'GET' }).then((res) => {
      const list: OverviewItem[] = res?.items ?? [];
      setOverview(Object.fromEntries(list.map((o) => [o.id, o])));
      setSplitItems(list.filter((o) => o.state === 'awaiting_split'));
    }).catch(() => {});
    fetchModNoteCounts('review').then(setNoteCounts);
    try {
      const res = await pb.send('/api/pipeline/review', { method: 'GET' });
      setItems(res?.items ?? []);
    } catch (err) {
      console.error('Failed to load review queue', err);
      setToast({ msg: 'Failed to load review queue', sev: 'error' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (signedIn && isModerator) load();
  }, [signedIn, isModerator, load]);

  // Apply the editor's saved patch to the list row without reloading the heavy queue (screenshots +
  // live iframes).
  const applyMeta = (id: string, patch: Partial<GameMetaValue>) => {
    setItems((prev) => prev.map((it) => {
      if (it.id !== id) return it;
      const upd = { ...it };
      if (patch.title !== undefined) upd.title = patch.title;
      if (patch.aliases !== undefined) upd.aliases = patch.aliases;
      if (patch.authors !== undefined) {
        upd.authors = patch.authors.map((a) => ({ id: a.id, name: a.name }));
        // The server rewrites text `author` from the selected authors' names.
        upd.author = upd.authors.map((a) => a.name).join(', ');
      }
      if (patch.tags !== undefined) upd.tags = patch.tags.map((t) => ({ id: t.id, name: t.name }));
      return upd;
    }));
    setToast({ msg: 'Saved', sev: 'success' });
  };

  const act = async (id: string, action: 'approve' | 'reject') => {
    if (action === 'reject' && !window.confirm('Reject this game? It will not be published.')) return;
    setBusyId(id);
    try {
      await pb.send(`/api/pipeline/review/${id}/${action}`, { method: 'POST' });
      setItems((prev) => prev.filter((it) => it.id !== id));
      setToast({
        msg: action === 'approve' ? 'Approved – will be published on next worker run' : 'Rejected',
        sev: 'success',
      });
    } catch (err) {
      console.error(`${action} failed`, err);
      const msg = (err as { response?: { message?: string } })?.response?.message;
      setToast({ msg: msg || `${action} failed – see console`, sev: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  // Rework = back to the pipeline with a brief for the fixer (reject is final: a rejected game is
  // never re-ingested). The brief also lands in the item's thread.
  const rework = async (id: string, note: string): Promise<boolean> => {
    setBusyId(id);
    try {
      await pb.send(`/api/review/${id}/rework`, { method: 'POST', body: { note } });
      setItems((prev) => prev.filter((it) => it.id !== id));
      setToast({ msg: 'Sent back for rework', sev: 'success' });
      return true;
    } catch (err) {
      console.error('rework failed', err);
      setToast({ msg: 'rework failed – see console', sev: 'error' });
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const flagIt = async (id: string, kind: ReviewFlagKind | 'clear', note: string): Promise<boolean> => {
    setBusyId(id);
    try {
      const res = await pb.send(`/api/review/${id}/flag`, { method: 'POST', body: { kind, note } });
      setOverview((p) => (p[id] ? { ...p, [id]: { ...p[id], flag: res?.flag || undefined } } : p));
      setToast({
        msg: { junk: 'Marked as junk', escalate: 'Passed up', ready: 'Checked – waits for card markup', clear: 'Flag removed' }[kind],
        sev: 'success',
      });
      return true;
    } catch (err) {
      console.error('flag failed', err);
      setToast({ msg: 'flag failed – see console', sev: 'error' });
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const notify = (msg: string, sev: 'success' | 'error') => setToast({ msg, sev });

  const submit = async () => {
    const url = submitUrl.trim();
    if (!url) return;
    setSubmitting(true);
    try {
      const res = await pb.send('/api/pipeline/submit', {
        method: 'POST',
        body: { source_url: url },
      });
      setSubmitUrl('');
      setToast({
        msg: res?.duplicate ? `Already queued/known (${res.slug})` : `Queued for processing (${res.slug})`,
        sev: 'success',
      });
    } catch (err) {
      console.error('submit failed', err);
      setToast({ msg: 'Submit failed – check the URL', sev: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  const renderCard = (it: ReviewItem) => (
    <ReviewCard
      key={it.id}
      it={it}
      ov={overview[it.id]}
      nc={noteCounts[it.id]}
      busy={busyId === it.id}
      onApprove={() => act(it.id, 'approve')}
      onReject={() => act(it.id, 'reject')}
      onRework={(note) => rework(it.id, note)}
      onFlag={(kind, note) => flagIt(it.id, kind, note)}
      onMeta={(patch) => applyMeta(it.id, patch)}
      onNotes={(sm) => setNoteCounts((p) => ({ ...p, [it.id]: sm }))}
      onLeft={() => setItems((prev) => prev.filter((x) => x.id !== it.id))}
      notify={notify}
    />
  );

  if (!signedIn || !isModerator) return null;

  return (
    <Container maxWidth="lg" sx={{ px: { xs: 1, sm: 3 } }}>
      <Typography
        variant="h4"
        sx={{ mt: 4, mb: 2, color: '#e0e0e0', textAlign: 'center' }}
      >
        Review queue {loading ? '' : `(${items.length})`}
      </Typography>
      {canList && (
        <Box sx={{ display: 'flex', justifyContent: 'center', mb: 2 }}>
          <ToggleButtonGroup
            size="small"
            exclusive
            value={mode}
            onChange={(_, v) => v && setParam('mode', v === 'list' ? '' : v)}
            sx={{ '& .MuiToggleButton-root': { color: '#bbb', borderColor: '#555' } }}
          >
            <ToggleButton value="list">Full list</ToggleButton>
            <ToggleButton value="one">One at a time (moderators)</ToggleButton>
          </ToggleButtonGroup>
        </Box>
      )}

      <Paper sx={{ p: 2.5, mb: 3, bgcolor: '#2e2e2e', color: '#e0e0e0', borderRadius: 2 }}>
        <Typography variant="h6" gutterBottom>Submit a game URL for processing</Typography>
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start' }}>
          <TextField
            fullWidth
            size="small"
            placeholder="https://author.neocities.org/game/"
            value={submitUrl}
            onChange={(e) => setSubmitUrl(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            InputProps={{ style: { color: '#e0e0e0' } }}
            sx={{ '& .MuiOutlinedInput-root': { '& fieldset': { borderColor: '#aaa' } } }}
          />
          <Button
            variant="contained"
            onClick={submit}
            disabled={submitting || !submitUrl.trim()}
            startIcon={submitting ? <CircularProgress size={18} color="inherit" /> : null}
            sx={{ whiteSpace: 'nowrap' }}
          >
            Queue it
          </Button>
        </Box>
        <Typography variant="caption" sx={{ color: '#888' }}>
          The nightly worker downloads, mirrors and sends it back here for review.
        </Typography>
      </Paper>

      {loading && (
        <Box sx={{ textAlign: 'center', mt: 4 }}><CircularProgress /></Box>
      )}

      {/* Views + filters (state in the URL, so a filtered queue can be linked). */}
      <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', mb: 1 }}>
        {(['all', 'static', 'interactive', 'split'] as View[]).map((v) => (
          <Chip
            key={v}
            clickable
            color={view === v ? (v === 'static' || v === 'split' ? 'warning' : 'primary') : 'default'}
            variant={view === v ? 'filled' : 'outlined'}
            onClick={() => setParam('view', v === 'all' ? '' : v)}
            label={`${{ all: 'All', static: '🖼 Static', interactive: '🕹 Interactive', split: '✂ Needs split' }[v]} · ${counts[v]}`}
            sx={{ color: view === v ? undefined : '#ddd', borderColor: '#666' }}
          />
        ))}
      </Box>
      {view !== 'split' && mode === 'list' && (
        <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', mb: 2, alignItems: 'center' }}>
          {(Object.keys(FLAG_LABEL) as Flag[]).map((f) => (
            <Chip
              key={f}
              size="small"
              clickable
              color={flags.has(f) ? 'secondary' : 'default'}
              variant={flags.has(f) ? 'filled' : 'outlined'}
              onClick={() => toggleFlag(f)}
              label={`${FLAG_LABEL[f]} · ${flagCount(f)}`}
              sx={{ color: flags.has(f) ? undefined : '#bbb', borderColor: '#555' }}
            />
          ))}
          <TextField
            select
            size="small"
            value={sort}
            onChange={(e) => setParam('sort', e.target.value === 'default' ? '' : e.target.value)}
            SelectProps={{ native: true }}
            sx={{ ml: 'auto', '& select': { color: '#e0e0e0', py: 0.5 }, '& fieldset': { borderColor: '#666' } }}
          >
            <option value="default">Community, then marked first</option>
            <option value="oldest">Oldest first</option>
            <option value="newest">Newest first</option>
          </TextField>
        </Box>
      )}

      {view === 'split' && splitItems.length === 0 && (
        <Typography sx={{ textAlign: 'center', color: '#888', mt: 6 }}>Nothing waits for a cut.</Typography>
      )}
      {view === 'split' && splitItems.map((o) => (
        <Paper key={o.id} sx={{
          p: { xs: 1.5, sm: 3 }, my: 3, bgcolor: '#2e2e2e', color: '#e0e0e0', borderRadius: 2,
          borderLeft: '5px solid', borderLeftColor: o.split_plan ? 'success.main' : 'warning.main',
        }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 1 }}>
            <Chip size="small" color="warning" label={`STATIC · ${o.previews} pages · needs split`} />
            <Typography variant="h6">{o.title || o.slug}</Typography>
            <Typography sx={{ color: '#aaa' }}>by {o.author || 'unknown'}</Typography>
            {o.split_plan && <Chip size="small" color="success" label="✓ cuts sent — waiting for the pipeline" />}
          </Box>
          {o.archive_dir && (
            <Typography variant="caption" sx={{ color: '#888', display: 'block', wordBreak: 'break-all' }}>
              {o.archive_dir}{o.version ? ` · ${o.version}` : ''}
            </Typography>
          )}
          <StaticPagesEditor id={o.id} mode="split" onToast={notify} onSplitSent={load} />
          <ModThread kind="review" target={o.id} summary={noteCounts[o.id]} />
        </Paper>
      ))}

      {view !== 'split' && !loading && items.length === 0 && (
        <Typography sx={{ textAlign: 'center', color: '#888', mt: 6 }}>
          No games awaiting review 🎉
        </Typography>
      )}

      {view !== 'split' && mode === 'list' && !loading && items.length > 0 && (
        <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', mb: 2, flexWrap: 'wrap' }}>
          <TextField
            size="small"
            placeholder="Search: title / author / slug…"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            InputProps={{ style: { color: '#e0e0e0' } }}
            sx={{ minWidth: 280, '& .MuiOutlinedInput-root': { '& fieldset': { borderColor: '#aaa' } } }}
          />
          <Typography variant="body2" sx={{ color: '#888' }}>
            {filtered.length === items.length
              ? `${filtered.length} games`
              : `${filtered.length} of ${items.length} games`}
          </Typography>
          {pageCount > 1 && (
            <Pagination
              count={pageCount}
              page={safePage}
              onChange={(_, p) => { setPage(p); window.scrollTo(0, 0); }}
              sx={{ ml: 'auto', '& .MuiPaginationItem-root': { color: '#e0e0e0' } }}
            />
          )}
        </Box>
      )}

      {view !== 'split' && mode === 'list' && pageItems.map((it) => renderCard(it))}

      {view !== 'split' && mode === 'one' && !loading && (
        current ? (
          <>
            <Paper sx={{
              p: 1.5, mt: 1, bgcolor: '#262626', color: '#e0e0e0', borderRadius: 2,
              display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap',
            }}>
              <Typography sx={{ flex: 1, minWidth: 200 }}>
                Approve? Reject? Not sure – comment and pass it up.
                <Box component="span" sx={{ color: '#999', ml: 1 }}>
                  {stream.length - 1 === 0 ? 'This is the last one.' : `${stream.length - 1} more waiting after this one.`}
                </Box>
              </Typography>
              <Button size="small" variant="outlined" disabled={stream.length < 2 || busyId === current.id}
                onClick={() => { skip(current.id); window.scrollTo(0, 0); }}
                sx={{ color: '#ddd', borderColor: '#666' }}>
                Skip for now →
              </Button>
            </Paper>
            {renderCard(current)}
          </>
        ) : (
          <Typography sx={{ textAlign: 'center', color: '#888', mt: 6 }}>
            Nothing left to review here 🎉 {filtered.length > 0 ? '(the rest already have a verdict)' : ''}
          </Typography>
        )
      )}

      <Snackbar
        open={!!toast}
        autoHideDuration={4000}
        onClose={() => setToast(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        {toast ? (
          <Alert severity={toast.sev} onClose={() => setToast(null)} variant="filled">
            {toast.msg}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Container>
  );
}
