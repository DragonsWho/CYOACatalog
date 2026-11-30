// /moderator/tickets — moderator request queue. Tickets are created by Go (maybeCreateModRequest)
// when a comment contains @moderator. Persistent (unlike notifications): a ticket lives until
// closed. Read-only for clients; edits via Go /api/custom/mod-requests/update (re-checks
// isModerator).

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Container, Typography, Paper, Box, Button, Chip, CircularProgress, Snackbar,
  Alert, Tabs, Tab, Stack, TextField, Link as MuiLink, Avatar, Tooltip, MenuItem,
} from '@mui/material';
import FavoriteIcon from '@mui/icons-material/Favorite';
import { styled } from '@mui/material/styles';
import { Link as RouterLink } from 'react-router-dom';
import { AuthContext, Game, ModRequest, ModRequestStatus, pb, gameCanonicalKey } from '../../pocketbase/pocketbase';
import {
  fetchModRequests, fetchModRequestsFull, fetchTicketModerators, updateModRequest, ModRequestSort,
} from './modRequestsApi';
import { postComment } from '../CyoaPage/Comments/commentsApi';
import CommentBody from '../CyoaPage/Comments/CommentBody';
import ModThread from './ModThread';
import { fetchModNoteCounts, ModNoteCount } from './modNotesApi';

const StyledPaper = styled(Paper)(({ theme }) => ({
  padding: theme.spacing(2.5),
  margin: theme.spacing(2, 0),
  backgroundColor: '#2e2e2e',
  color: '#e0e0e0',
  borderRadius: 8,
}));

const TABS: { value: ModRequestStatus | 'all'; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'trash', label: 'Trash' },
  { value: 'all', label: 'All' },
];

const KIND_LABEL: Record<string, string> = {
  wrong_author: 'wrong author',
  dead_link: 'dead link',
  missing_images: 'missing images',
  change_tag: 'change tag',
  update_version: 'update version',
  relation: 'linked game',
  duplicate: 'duplicate',
  illegal: 'illegal',
  other: 'other',
};

// One-tap replies to drop into the public reply box, then edit.
const CANNED_REPLIES = [
  'Fixed – thanks for the report! ✅',
  'Done.',
  "Couldn't reproduce – could you add more detail?",
  "That's a different game, not a newer version of this one.",
  'Looks correct as-is, no change needed.',
];

const STATUS_COLOR: Record<ModRequestStatus, 'warning' | 'info' | 'success' | 'default'> = {
  open: 'warning',
  in_progress: 'info',
  resolved: 'success',
  trash: 'default',
};

const fmtDate = (s: string) => {
  if (!s) return '–';
  const d = new Date(s.replace(' ', 'T'));
  return isNaN(d.getTime()) ? s : d.toLocaleString();
};

const PER_PAGE = 30;

// Archive tabs (resolved / trash / all) sort server-side; open queues keep the triage order.
const SORTS: { value: ModRequestSort; label: string }[] = [
  { value: '-resolved_at', label: 'Resolved: newest' },
  { value: 'resolved_at', label: 'Resolved: oldest' },
  { value: '-created', label: 'Received: newest' },
  { value: 'created', label: 'Received: oldest' },
  { value: 'resolved_by.username', label: 'Resolved by (A–Z)' },
  { value: 'assignee.username', label: 'Claimed by (A–Z)' },
  { value: 'kind', label: 'Kind' },
];

// Moderator filter sentinels: any / nobody (neither resolver nor claimer); otherwise a user id.
const ANY = '__any__';
const NONE = '__none__';

export default function ModRequestsPanel() {
  const { user } = useContext(AuthContext);
  const [tab, setTab] = useState<ModRequestStatus | 'all'>('open');
  const [items, setItems] = useState<ModRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; sev: 'success' | 'error' } | null>(null);
  // Moderator threads (mod_notes) replace the single internal note; counts feed the collapsed line.
  const [noteCounts, setNoteCounts] = useState<Record<string, ModNoteCount>>({});
  const [replyDraft, setReplyDraft] = useState<Record<string, string>>({});
  const [groupBusy, setGroupBusy] = useState<string | null>(null);
  const [sort, setSort] = useState<ModRequestSort>('-resolved_at');
  const [modFilter, setModFilter] = useState<string>(ANY);
  const [moderators, setModerators] = useState<{ id: string; username: string }[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);

  const actionable = tab === 'open' || tab === 'in_progress';
  const modParam = modFilter === ANY ? undefined : modFilter === NONE ? '' : modFilter;

  // pages of an archive tab shown: a refresh after an action keeps the "Load more" ones open
  const shownPages = useRef(1);
  const load = useCallback(async (keep = false) => {
    setLoading(true);
    fetchModNoteCounts('ticket').then(setNoteCounts);
    try {
      if (tab === 'open' || tab === 'in_progress') {
        // Actionable queues are fetched whole so priority sort is global, not per page.
        const rows = await fetchModRequestsFull(tab);
        // Triage order: illegal/rule-breaking first, then most-liked triggering comment, then newest.
        const sorted = [...rows].sort((a, b) => {
          const ai = a.kind === 'illegal' ? 1 : 0;
          const bi = b.kind === 'illegal' ? 1 : 0;
          if (ai !== bi) return bi - ai;
          const al = a.expand?.comment?.likes_count ?? 0;
          const bl = b.expand?.comment?.likes_count ?? 0;
          if (al !== bl) return bl - al;
          return b.created.localeCompare(a.created);
        });
        setItems(sorted);
        setTotal(sorted.length);
      } else {
        // Archive tabs grow unbounded: server-side sort/filter, paged with "Load more".
        const n = keep ? shownPages.current : 1;
        const res = await fetchModRequests(tab, 1, PER_PAGE, sort, modParam);
        const all = [...res.items];
        for (let p = 2; p <= n && all.length < res.totalItems; p++) {
          const seen = new Set(all.map((t) => t.id));
          all.push(...(await fetchModRequests(tab, p, PER_PAGE, sort, modParam)).items.filter((t) => !seen.has(t.id)));
        }
        setItems(all);
        setTotal(res.totalItems);
        setPage(n);
        shownPages.current = n;
      }
    } catch {
      setToast({ msg: 'Failed to load tickets.', sev: 'error' });
    } finally {
      setLoading(false);
    }
  }, [tab, sort, modParam]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (actionable) return;
    fetchTicketModerators(tab).then(setModerators).catch(() => setModerators([]));
  }, [tab, actionable]);

  const loadMore = useCallback(async () => {
    setLoadingMore(true);
    try {
      const res = await fetchModRequests(tab, page + 1, PER_PAGE, sort, modParam);
      setItems((prev) => {
        const seen = new Set(prev.map((t) => t.id));
        return [...prev, ...res.items.filter((t) => !seen.has(t.id))];
      });
      setTotal(res.totalItems);
      setPage(page + 1);
      shownPages.current = page + 1;
    } catch {
      setToast({ msg: 'Failed to load tickets.', sev: 'error' });
    } finally {
      setLoadingMore(false);
    }
  }, [tab, page, sort, modParam]);

  const patch = useCallback(
    async (id: string, body: Parameters<typeof updateModRequest>[1], okMsg: string) => {
      setBusyId(id);
      try {
        await updateModRequest(id, body);
        setToast({ msg: okMsg, sev: 'success' });
        await load(true);
      } catch {
        setToast({ msg: 'Update failed.', sev: 'error' });
      } finally {
        setBusyId(null);
      }
    },
    [load],
  );

  // Public reply (as a reply to the triggering comment), optionally resolving the ticket. Same Go
  // endpoint users use, so it fits the future LLM-moderator path. The requester gets a normal
  // "reply" notification (Go fan-out).
  const reply = useCallback(
    async (t: ModRequest, alsoResolve: boolean) => {
      const text = (replyDraft[t.id] ?? '').trim();
      if (!text || !t.game) return;
      setBusyId(t.id);
      try {
        await postComment(t.game, text, t.comment);
        if (alsoResolve) await updateModRequest(t.id, { status: 'resolved' });
        setReplyDraft((d) => ({ ...d, [t.id]: '' }));
        setToast({ msg: alsoResolve ? 'Replied & resolved.' : 'Reply posted.', sev: 'success' });
        await load(true);
      } catch {
        setToast({ msg: 'Reply failed.', sev: 'error' });
      } finally {
        setBusyId(null);
      }
    },
    [replyDraft, load],
  );

  // Cluster priority-sorted tickets by game; the first ticket fixes the group position, so global
  // triage order is preserved. Tickets without a game go to a trailing bucket. Archive tabs stay
  // flat so the chosen sort reads top to bottom.
  const groups = useMemo(() => {
    if (!actionable) return items.map((t) => ({ key: t.id, game: t.expand?.game, tickets: [t] }));
    const map = new Map<string, { key: string; game?: Game; tickets: ModRequest[] }>();
    for (const t of items) {
      const key = t.game || '__nogame__';
      let g = map.get(key);
      if (!g) {
        g = { key, game: t.expand?.game, tickets: [] };
        map.set(key, g);
      }
      g.tickets.push(t);
    }
    return [...map.values()];
  }, [items, actionable]);

  // Resolve all open tickets in a game group in one click; low volume, sequential loop, one reload
  // at the end.
  const resolveGroup = useCallback(
    async (key: string, tickets: ModRequest[]) => {
      const pending = tickets.filter((t) => t.status !== 'resolved');
      if (pending.length === 0) return;
      setGroupBusy(key);
      try {
        for (const t of pending) await updateModRequest(t.id, { status: 'resolved' });
        setToast({ msg: `Resolved ${pending.length} ticket(s).`, sev: 'success' });
        await load(true);
      } catch {
        setToast({ msg: 'Bulk resolve failed.', sev: 'error' });
      } finally {
        setGroupBusy(null);
      }
    },
    [load],
  );

  return (
    <Container maxWidth="md">
      <Typography variant="h5" sx={{ mt: 3, mb: 1, color: 'text.primary' }}>
        Moderator tickets
      </Typography>
      <Typography variant="body2" sx={{ color: 'text.secondary', mb: 1 }}>
        Requests raised by users via the “Call a moderator” button. Replies are
        posted publicly in the game’s comments; this queue just tracks state.
      </Typography>

      <Tabs
        value={tab}
        onChange={(_, v) => setTab(v)}
        sx={{ mb: 1 }}
        variant="scrollable"
        scrollButtons="auto"
      >
        {TABS.map((t) => (
          <Tab key={t.value} value={t.value} label={t.label} />
        ))}
      </Tabs>

      {!actionable && (
        <Stack direction="row" spacing={1.5} flexWrap="wrap" gap={1.5} alignItems="center" sx={{ mb: 1 }}>
          <TextField
            select
            size="small"
            label="Sort by"
            value={sort}
            onChange={(e) => setSort(e.target.value as ModRequestSort)}
            sx={{ minWidth: 240 }}
          >
            {SORTS.map((o) => (
              <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label="Moderator"
            value={modFilter}
            onChange={(e) => setModFilter(e.target.value)}
            sx={{ minWidth: 180 }}
          >
            <MenuItem value={ANY}>Any</MenuItem>
            <MenuItem value={NONE}>Nobody</MenuItem>
            {moderators.map((a) => (
              <MenuItem key={a.id} value={a.id}>{a.username}</MenuItem>
            ))}
          </TextField>
          <Tooltip
            arrow
            title="Moderator filter matches who resolved or claimed a ticket. Resolver for tickets closed before 2026-09-10 is backfilled (owner by default)."
          >
            <Typography variant="caption" sx={{ color: 'text.secondary', cursor: 'help' }}>
              {total} ticket(s) ⓘ
            </Typography>
          </Tooltip>
        </Stack>
      )}

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <CircularProgress />
        </Box>
      ) : items.length === 0 ? (
        <Typography sx={{ color: 'text.secondary', py: 4, textAlign: 'center' }}>
          No tickets here.
        </Typography>
      ) : (
        groups.map((g) => (
          <Box key={g.key}>
            {/* Group header only when a game has more than one open ticket. */}
            {g.tickets.length > 1 && (
              <Stack direction="row" alignItems="center" spacing={1} sx={{ mt: 3, mb: -0.5 }}>
                <Typography variant="subtitle1" sx={{ color: 'text.primary', fontWeight: 600 }}>
                  {g.game ? (
                    <MuiLink component={RouterLink} to={`/game/${gameCanonicalKey(g.game)}`} color="inherit">
                      {g.game.title || g.game.id}
                    </MuiLink>
                  ) : (
                    'No game'
                  )}
                </Typography>
                <Chip size="small" label={`${g.tickets.length} tickets`} />
                {g.tickets.some((t) => t.status !== 'resolved') && (
                  <Button
                    size="small"
                    color="success"
                    disabled={groupBusy === g.key}
                    onClick={() => resolveGroup(g.key, g.tickets)}
                  >
                    Resolve all
                  </Button>
                )}
                {groupBusy === g.key && <CircularProgress size={16} />}
              </Stack>
            )}
            {g.tickets.map((t) => {
          const requester = t.expand?.requester;
          const game = t.expand?.game;
          const comment = t.expand?.comment;
          const assignee = t.expand?.assignee;
          const busy = busyId === t.id;
          const commentLink = game
            ? `/game/${gameCanonicalKey(game)}#comment-${t.comment}`
            : undefined;
          return (
            <StyledPaper key={t.id}>
              <Stack
                direction="row"
                justifyContent="space-between"
                alignItems="flex-start"
                flexWrap="wrap"
                gap={1}
              >
                <Box>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
                    <Chip
                      size="small"
                      label={t.status.replace('_', ' ')}
                      color={STATUS_COLOR[t.status]}
                    />
                    <Chip
                      size="small"
                      variant={t.kind === 'illegal' ? 'filled' : 'outlined'}
                      color={t.kind === 'illegal' ? 'error' : 'default'}
                      label={KIND_LABEL[t.kind] ?? t.kind}
                    />
                    {(t.expand?.comment?.likes_count ?? 0) > 0 && (
                      <Tooltip title="Likes on the report – more-liked reports rank higher" arrow>
                        <Chip
                          size="small"
                          variant="outlined"
                          icon={<FavoriteIcon sx={{ fontSize: '0.8rem' }} />}
                          label={t.expand?.comment?.likes_count}
                        />
                      </Tooltip>
                    )}
                    <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                      {fmtDate(t.created)}
                      {t.resolved_at && (
                        <>
                          {' · resolved '}{fmtDate(t.resolved_at)}
                          {t.expand?.resolved_by && <> by <strong>{t.expand.resolved_by.username}</strong></>}
                        </>
                      )}
                    </Typography>
                  </Stack>
                  <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                    {requester ? (
                      <>by <strong>{requester.username}</strong></>
                    ) : (
                      'by (unknown)'
                    )}
                    {game && (
                      <>
                        {' · '}
                        <MuiLink component={RouterLink} to={`/game/${gameCanonicalKey(game)}`}>
                          {game.title || game.id}
                        </MuiLink>
                      </>
                    )}
                  </Typography>
                </Box>
                {assignee && (
                  <Stack direction="row" spacing={0.5} alignItems="center">
                    <Avatar
                      sx={{ width: 22, height: 22, fontSize: '0.7rem' }}
                      src={assignee.avatar ? pb.files.getURL(assignee, assignee.avatar, { thumb: '50x50' }) : undefined}
                    >
                      {assignee.username?.charAt(0).toUpperCase()}
                    </Avatar>
                    <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                      {assignee.username}
                    </Typography>
                  </Stack>
                )}
              </Stack>

              <Box
                sx={{
                  mt: 1.5,
                  p: 1.5,
                  bgcolor: 'rgba(0,0,0,0.25)',
                  borderRadius: 1,
                  borderLeft: '3px solid',
                  borderColor: 'divider',
                }}
              >
                {comment ? (
                  <CommentBody content={comment.content} />
                ) : (
                  <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                    (comment unavailable)
                  </Typography>
                )}
              </Box>

              <Box sx={{ mt: 1.5 }}>
                <Stack direction="row" spacing={0.5} flexWrap="wrap" gap={0.5} sx={{ mb: 0.5 }}>
                  {CANNED_REPLIES.map((r) => (
                    <Chip
                      key={r}
                      size="small"
                      variant="outlined"
                      label={r}
                      onClick={() => setReplyDraft((d) => ({ ...d, [t.id]: r }))}
                      sx={{ maxWidth: '100%' }}
                    />
                  ))}
                </Stack>
                <TextField
                  fullWidth
                  multiline
                  size="small"
                  label="Public reply to the user"
                  placeholder="Posts as a reply in the game's comments; the user gets a notification."
                  value={replyDraft[t.id] ?? ''}
                  onChange={(e) => setReplyDraft((d) => ({ ...d, [t.id]: e.target.value }))}
                  disabled={!t.game}
                />
                <Stack direction="row" spacing={1} sx={{ mt: 0.75 }}>
                  <Button
                    size="small"
                    variant="contained"
                    disabled={busy || !t.game || !(replyDraft[t.id] ?? '').trim()}
                    onClick={() => reply(t, false)}
                  >
                    Reply
                  </Button>
                  <Button
                    size="small"
                    variant="contained"
                    color="success"
                    disabled={busy || !t.game || !(replyDraft[t.id] ?? '').trim()}
                    onClick={() => reply(t, true)}
                  >
                    Reply &amp; resolve
                  </Button>
                </Stack>
              </Box>

              <Box sx={{ mt: 1.5 }}>
                <ModThread
                  kind="ticket"
                  target={t.id}
                  summary={noteCounts[t.id]}
                  legacyNote={t.internal_note}
                  onChange={(sm) => setNoteCounts((p) => ({ ...p, [t.id]: sm }))}
                />
              </Box>

              <Stack direction="row" spacing={1} flexWrap="wrap" gap={1} sx={{ mt: 1.5 }}>
                {commentLink && (
                  <Button
                    size="small"
                    variant="outlined"
                    component={RouterLink}
                    to={commentLink}
                  >
                    Go to comment
                  </Button>
                )}
                {t.status !== 'in_progress' && (
                  <Button
                    size="small"
                    color="info"
                    disabled={busy}
                    onClick={() =>
                      patch(
                        t.id,
                        { status: 'in_progress', assignee: user?.id ?? '' },
                        'Claimed.',
                      )
                    }
                  >
                    Claim / In progress
                  </Button>
                )}
                {t.status !== 'resolved' && (
                  <Button
                    size="small"
                    color="success"
                    disabled={busy}
                    onClick={() => patch(t.id, { status: 'resolved' }, 'Resolved.')}
                  >
                    Resolve
                  </Button>
                )}
                {t.status !== 'trash' && (
                  <Button
                    size="small"
                    color="inherit"
                    disabled={busy}
                    onClick={() => patch(t.id, { status: 'trash' }, 'Moved to trash.')}
                  >
                    Trash
                  </Button>
                )}
                {(t.status === 'resolved' || t.status === 'trash') && (
                  <Button
                    size="small"
                    color="warning"
                    disabled={busy}
                    onClick={() => patch(t.id, { status: 'open' }, 'Reopened.')}
                  >
                    Reopen
                  </Button>
                )}
                {busy && <CircularProgress size={18} sx={{ alignSelf: 'center' }} />}
              </Stack>
            </StyledPaper>
          );
            })}
          </Box>
        ))
      )}

      {!loading && !actionable && items.length < total && (
        <Box sx={{ display: 'flex', justifyContent: 'center', my: 2 }}>
          <Button variant="outlined" disabled={loadingMore} onClick={loadMore}>
            {loadingMore ? 'Loading…' : `Load more (${total - items.length} left)`}
          </Button>
        </Box>
      )}

      <Snackbar
        open={!!toast}
        autoHideDuration={3000}
        onClose={() => setToast(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        {toast ? (
          <Alert severity={toast.sev} onClose={() => setToast(null)}>
            {toast.msg}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Container>
  );
}
