// Comment thread for a game page (replaced `react-comments-section`). Top-level comments paginated
// (Reddit-style "Load more") so hundreds of roots or one giant "story in the comments" can't hang
// the page; replies fetched in bulk and nested client-side (any depth, markdown). Logged-out
// visitors can read; only the input requires login.

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Link as MuiLink,
  MenuItem,
  Select,
  Snackbar,
  Stack,
  Typography,
} from '@mui/material';
import { Link as RouterLink, useLocation, useSearchParams } from 'react-router-dom';
import { useTheme } from '@mui/material/styles';
import { AuthContext, Build, Comment, Game } from '../../../pocketbase/pocketbase';
import {
  buildThread,
  deleteComment,
  editComment,
  fetchComment,
  fetchMyLikedIds,
  fetchReplies,
  fetchRootCounts,
  fetchTopLevel,
  pinComment,
  postComment,
  ROOT_STREAMS,
  SortMode,
  ThreadFilter,
} from './commentsApi';
import { fetchMyBuilds } from './buildsApi';
import CommentForm from './CommentForm';
import CommentNode from './CommentNode';
import MyBuilds from './MyBuilds';
import { seedForKind } from '../../Moderation/modKinds';
import { BUILD_POSTED_EVENT } from '../../../utils/cheat';

const PER_PAGE = 20;

// One ordered slice of the root query (ROOT_STREAMS): "All" = comments, then builds. total -1 = not fetched yet.
type RootStream = { items: Comment[]; total: number; pages: number };
const streamDone = (st: RootStream) => st.total >= 0 && st.items.length >= st.total;
const pinnedFirst = (list: Comment[]) => [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned));

// Walk up from a target comment to its top-level root and the ancestor chain. All replies are
// loaded in bulk, so the chain is known even if the root's page isn't loaded.
function ancestryOf(
  targetId: string,
  roots: Comment[],
  replies: Comment[],
): { rootId: string; ancestorIds: Set<string> } | null {
  const byId = new Map<string, Comment>();
  for (const c of roots) byId.set(c.id, c);
  for (const c of replies) byId.set(c.id, c);
  // Replies are all loaded, so a target missing from the maps can only be an unloaded top-level
  // comment (a later page) — it is its own root.
  if (!byId.has(targetId)) return { rootId: targetId, ancestorIds: new Set() };

  const ancestorIds = new Set<string>();
  let node: Comment | undefined = byId.get(targetId);
  let rootId = targetId;
  while (node && node.parent) {
    ancestorIds.add(node.parent);
    rootId = node.parent;
    node = byId.get(node.parent);
  }
  return { rootId, ancestorIds };
}

export default function Comments({ game }: { game: Game }) {
  const { user, isModerator } = useContext(AuthContext);
  const theme = useTheme();

  const [streams, setStreams] = useState<RootStream[]>([]);
  // Roots pulled in by a #comment-<id> deep link from a page not loaded yet.
  const [extraRoots, setExtraRoots] = useState<Comment[]>([]);
  const [replies, setReplies] = useState<Comment[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<SortMode>('new');
  // Filter chips (All / Comments / Builds): a server-side condition on the root query, so each tab
  // paginates its own kind honestly.
  const [filter, setFilter] = useState<ThreadFilter>('all');
  // Root counts for chips, independent of which tab's pages are loaded.
  const [counts, setCounts] = useState<{ roots: number; buildRoots: number }>({
    roots: 0,
    buildRoots: 0,
  });
  // The viewer's builds for this game — private ones render in the pinned MyBuilds strip (public
  // ones are comments in the wall).
  const [myBuilds, setMyBuilds] = useState<Build[]>([]);
  const [expandPath, setExpandPath] = useState<Set<string>>(new Set());
  // Seed text for the composer (e.g. "@moderator …" from "Call a moderator"); bumping the key
  // remounts the form. pendingModKind tags the next top-level post so the Go ticket gets the right
  // kind.
  const [seed, setSeed] = useState('');
  const [seedKey, setSeedKey] = useState(0);
  const [pendingModKind, setPendingModKind] = useState<string | null>(null);
  // Ids the viewer liked (one id-only query, lets us strip the full `likes` array from the main
  // payload). Empty when logged out.
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  // One-off confirmation after a @moderator summon so the user sees a ticket opened.
  const [modCalled, setModCalled] = useState(false);
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  // Navigation (location.key + hash) we already jumped for.
  const jumpedToRef = useRef<string | null>(null);
  // Reload the thread on user CHANGE, not object identity: authRefresh on tab return yields a new
  // object with the same data, and depending on it reset the thread to a spinner along with open
  // reply/edit forms (typed text lost).
  const userId = user?.id ?? null;
  // A slower tab or page must not overwrite a newer filter or mutation.
  const requestId = useRef(0);

  // Fetch the streams of the active tab with as many pages as were loaded before. A stream is fetched only once the
  // one before it is complete, so a busy talk thread never downloads the builds hidden below it.
  const loadStreams = useCallback(
    async (pages: number[], counts: ReturnType<typeof fetchRootCounts>, request: number): Promise<RootStream[]> => {
      const out: RootStream[] = [];
      for (let i = 0; i < ROOT_STREAMS[filter].length; i++) {
        if (i > 0 && !streamDone(out[i - 1])) {
          out.push({ items: [], total: -1, pages: 0 });
          continue;
        }
        // All puts pinned builds in its first stream. If that stream already
        // accounts for every root, there is no second page of builds to fetch.
        if (i > 0 && (await counts).roots === out[0].total) {
          out.push({ items: [], total: 0, pages: 0 });
          continue;
        }
        if (request !== requestId.current) return [];
        const n = Math.max(pages[i] ?? 0, 1);
        const res = await fetchTopLevel(game.id, sort, 1, PER_PAGE * n, filter, i);
        out.push({ items: res.items, total: res.totalItems, pages: n });
      }
      return out;
    },
    [game.id, sort, filter],
  );

  // (Re)load replies plus the loaded pages of roots in one go — on mount, sort change and after any mutation so the
  // view stays whole.
  const reload = useCallback(
    async (pages: number[]) => {
      const request = ++requestId.current;
      setLoadingMore(false);
      setError(null);
      try {
        const countsRequest = fetchRootCounts(game.id);
        const [rootStreams, repliesRes, liked, rootCounts, mine] = await Promise.all([
          loadStreams(pages, countsRequest, request),
          fetchReplies(game.id),
          userId ? fetchMyLikedIds(game.id, userId) : Promise.resolve(new Set<string>()),
          countsRequest,
          userId ? fetchMyBuilds(game.id).catch(() => [] as Build[]) : Promise.resolve([] as Build[]),
        ]);
        if (request !== requestId.current) return;
        setStreams(rootStreams);
        setReplies(repliesRes);
        setLikedIds(liked);
        setCounts(rootCounts);
        setMyBuilds(mine);
      } catch {
        if (request === requestId.current) setError('Failed to load comments.');
      } finally {
        if (request === requestId.current) setLoading(false);
      }
    },
    [game.id, loadStreams, userId],
  );

  useEffect(() => {
    setLoading(true);
    setExtraRoots([]);
    void reload([]);
    return () => { requestId.current++; };
  }, [reload]);

  // Visible roots: streams in order up to and including the first incomplete one, then deep-link extras.
  const roots = useMemo(() => {
    const out: Comment[] = [];
    for (const st of streams) {
      out.push(...st.items);
      if (!streamDone(st)) break;
    }
    const seen = new Set(out.map((c) => c.id));
    return [...out, ...extraRoots.filter((c) => !seen.has(c.id))];
  }, [streams, extraRoots]);

  // ?call=mod: prefill the composer with the @moderator summon, focus and scroll. The param is
  // consumed so refresh/back doesn't re-trigger.
  useEffect(() => {
    if (searchParams.get('call') !== 'mod') return;
    if (user) {
      const kind = searchParams.get('kind');
      setSeed(seedForKind(kind));
      setPendingModKind(kind);
      setSeedKey((k) => k + 1);
    }
    window.setTimeout(() => {
      document
        .getElementById('comment-form')
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 120);
    const next = new URLSearchParams(searchParams);
    next.delete('call');
    next.delete('kind');
    setSearchParams(next, { replace: true });
  }, [searchParams, user, setSearchParams]);

  // With a #comment-<id> hash make sure it's in the DOM: pull in its root if not loaded, mark
  // ancestors for force-expansion. The scroll effect below then fires.
  useEffect(() => {
    if (loading) return;
    const m = location.hash.match(/^#comment-([a-zA-Z0-9]+)$/);
    if (!m) return;
    const path = ancestryOf(m[1], roots, replies);
    if (!path) return;
    // Same ancestor set → keep the previous Set: a new reference re-ran the scroll effect and the
    // page jumped to the comment again.
    setExpandPath((prev) =>
      prev.size === path.ancestorIds.size && [...path.ancestorIds].every((id) => prev.has(id))
        ? prev
        : path.ancestorIds,
    );
    if (!roots.some((r) => r.id === path.rootId)) {
      let cancelled = false;
      fetchComment(path.rootId)
        .then((rec) => {
          if (!cancelled) {
            setExtraRoots((prev) => (prev.some((p) => p.id === rec.id) ? prev : [...prev, rec]));
          }
        })
        .catch(() => {
        });
      return () => {
        cancelled = true;
      };
    }
  }, [loading, location.hash, roots, replies]);

  // Scroll to and highlight the hashed comment (e.g. from a notification at
  // /game/<id>#comment-<id>). Retried a few times since the thread renders async. Comments on an
  // unloaded page or inside a collapsed deep thread won't be found — acceptable. Jump ONCE per
  // navigation: the hash stays in the URL, and any re-render (Load more, refresh after submit)
  // dragged the user back mid-reply.
  useEffect(() => {
    if (loading) return;
    const m = location.hash.match(/^#comment-([a-zA-Z0-9]+)$/);
    if (!m) {
      jumpedToRef.current = null;
      return;
    }
    const nav = `${location.key}:${location.hash}`;
    if (jumpedToRef.current === nav) return;
    const id = `comment-${m[1]}`;
    let done = false;
    const timers = [0, 150, 400, 800, 1300].map((delay) =>
      window.setTimeout(() => {
        if (done) return;
        const el = document.getElementById(id);
        if (!el) return;
        done = true;
        // Mark only an actual jump: if not rendered yet, the next render retries.
        jumpedToRef.current = nav;
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.style.transition = 'background-color 0.5s ease';
        el.style.backgroundColor = 'rgba(124,160,255,0.16)';
        window.setTimeout(() => {
          el.style.backgroundColor = '';
        }, 1800);
      }, delay),
    );
    return () => {
      done = true;
      timers.forEach(window.clearTimeout);
    };
  }, [loading, location.hash, location.key, roots.length, expandPath]);

  // Next page of the first incomplete stream; when that completes it, the next stream's first page comes along so
  // the button never yields an empty step.
  const loadMore = useCallback(async () => {
    const request = requestId.current;
    setLoadingMore(true);
    try {
      const next = streams.map((st) => ({ ...st }));
      const i = next.findIndex((st) => !streamDone(st));
      if (i >= 0) {
        const st = next[i];
        const res = await fetchTopLevel(game.id, sort, st.pages + 1, PER_PAGE, filter, i);
        if (request !== requestId.current) return;
        next[i] = { items: [...st.items, ...res.items], total: res.totalItems, pages: st.pages + 1 };
        const j = i + 1;
        if (j < next.length && streamDone(next[i]) && next[j].total < 0) {
          const first = await fetchTopLevel(game.id, sort, 1, PER_PAGE, filter, j);
          next[j] = { items: first.items, total: first.totalItems, pages: 1 };
        }
      }
      if (request === requestId.current) setStreams(next);
    } catch {
      if (request === requestId.current) setError('Failed to load more comments.');
    } finally {
      if (request === requestId.current) setLoadingMore(false);
    }
  }, [game.id, sort, filter, streams]);

  const pagesRef = useRef<number[]>([]);
  pagesRef.current = streams.map((st) => st.pages);
  const refresh = useCallback(() => reload(pagesRef.current), [reload]);

  // A build posted from the in-game cheat menu creates a comment via the Go endpoint (not this
  // component) — refresh when it fires.
  useEffect(() => {
    const onPosted = (e: Event) => {
      const detail = (e as CustomEvent).detail as { gameId?: string } | undefined;
      if (!detail || detail.gameId === game.id) void refresh();
    };
    window.addEventListener(BUILD_POSTED_EVENT, onPosted);
    return () => window.removeEventListener(BUILD_POSTED_EVENT, onPosted);
  }, [game.id, refresh]);

  const handleNew = useCallback(
    async (text: string) => {
      // A ticket opens whenever the comment summons a moderator — via the guided menu
      // (pendingModKind) or typed @moderator.
      const summonsMod = pendingModKind !== null || /(^|[^\w@])@moderators?\b/i.test(text);
      await postComment(game.id, text, undefined, pendingModKind ?? undefined);
      setPendingModKind(null);
      await refresh();
      if (summonsMod) setModCalled(true);
    },
    [game.id, refresh, pendingModKind],
  );

  const handleReply = useCallback(
    async (parentId: string, text: string) => {
      await postComment(game.id, text, parentId);
      await refresh();
    },
    [game.id, refresh],
  );

  const handleEdit = useCallback(
    async (id: string, text: string) => {
      await editComment(id, text);
      await refresh();
    },
    [refresh],
  );

  const handleDelete = useCallback(
    async (id: string) => {
      await deleteComment(id);
      await refresh();
    },
    [refresh],
  );

  // Pin targets only top-level comments (one boolean), so patch `roots` in place instead of
  // `refresh()` (which re-fetches 5 collections incl. the entire unpaginated replies list). Re-sort
  // afterwards to mirror the server's `-pinned,...`; Array.sort is stable.
  // A pinned build stays in the builds stream until the next reload.
  const handlePin = useCallback(async (id: string, pinned: boolean) => {
    await pinComment(id, pinned);
    const patch = (list: Comment[]) =>
      pinnedFirst(list.map((c) => (c.id === id ? { ...c, pinned } : c)));
    setStreams((prev) => prev.map((st) => ({ ...st, items: patch(st.items) })));
    setExtraRoots((prev) => patch(prev));
  }, []);

  // Re-derived only on roots/replies change: popular threads are hundreds of roots + thousands of
  // replies and buildThread allocates a node per comment.
  const tree = useMemo(() => buildThread(roots, replies), [roots, replies]);
  // Header/chip counts use the filter-independent root counts (rootsTotal tracks the ACTIVE tab and
  // drives its pagination). Replies are never builds.
  const buildsCount = counts.buildRoots;
  const commentsCount = counts.roots - counts.buildRoots + replies.length;
  const total = counts.roots + replies.length;
  // "All" spans streams whose totals arrive lazily, so its total is the filter-independent root count.
  const rootsTotal = filter === 'all' ? counts.roots : (streams[0]?.total ?? 0);
  const loadedRoots = streams.reduce((n, st) => n + st.items.length, 0);
  const hasMore = streams.some((st) => !streamDone(st)) && loadedRoots < rootsTotal;

  const chipSx = (active: boolean) =>
    ({
      height: 24,
      fontSize: '0.78rem',
      bgcolor: active ? 'rgba(210,83,83,0.18)' : 'transparent',
      border: '1px solid',
      borderColor: active ? 'rgba(210,83,83,0.5)' : 'rgba(255,255,255,0.16)',
      color: active ? 'text.primary' : 'text.secondary',
      '&:hover': { bgcolor: active ? 'rgba(210,83,83,0.22)' : 'rgba(255,255,255,0.06)' },
    }) as const;

  return (
    <Box
      sx={{
        mt: 3,
        p: { xs: 2, sm: 3 },
        backgroundColor: theme.custom?.comments?.backgroundColor,
        borderRadius: theme.custom?.comments?.borderRadius,
      }}
    >
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
        <Typography variant="h6" sx={{ color: 'text.primary' }}>
          {total} {total === 1 ? 'Comment' : 'Comments'}
        </Typography>
        {total > 1 && (
          <Select
            size="small"
            value={sort}
            onChange={(e) => setSort(e.target.value as SortMode)}
            sx={{ fontSize: '0.85rem', color: 'text.secondary' }}
          >
            <MenuItem value="new">Newest</MenuItem>
            <MenuItem value="old">Oldest</MenuItem>
            <MenuItem value="top">Top</MenuItem>
          </Select>
        )}
      </Stack>

      {/* Filter chips shown only once the thread mixes builds and comments. */}
      {buildsCount > 0 && (
        <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap', mb: 2 }}>
          <Chip label="All" size="small" clickable onClick={() => setFilter('all')} sx={chipSx(filter === 'all')} />
          <Chip
            label={`Comments (${commentsCount})`}
            size="small"
            clickable
            onClick={() => setFilter('comments')}
            sx={chipSx(filter === 'comments')}
          />
          <Chip
            label={`Builds (${buildsCount})`}
            size="small"
            clickable
            onClick={() => setFilter('builds')}
            sx={chipSx(filter === 'builds')}
          />
        </Stack>
      )}

      {user ? (
        <Box id="comment-form">
          <CommentForm
            key={seedKey}
            initialValue={seed}
            autoFocus={seedKey > 0}
            draftKey={`new.${game.id}`}
            onSubmit={handleNew}
            placeholder="Share your thoughts…"
            submitLabel="Comment"
          />
        </Box>
      ) : (
        <Typography id="comment-form" sx={{ color: 'text.secondary' }}>
          <MuiLink component={RouterLink} to="/login">
            Log in
          </MuiLink>{' '}
          to join the discussion.
        </Typography>
      )}

      {error && (
        <Alert severity="error" sx={{ mt: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      <MyBuilds builds={myBuilds} onChanged={() => void refresh()} />

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
          <CircularProgress size={28} />
        </Box>
      ) : tree.length === 0 ? (
        <Typography sx={{ color: 'text.secondary', mt: 3 }}>
          {filter === 'builds'
            ? 'No builds posted yet.'
            : filter === 'comments'
              ? 'No comments yet. Be the first to comment.'
              : 'No comments yet. Be the first to comment.'}
        </Typography>
      ) : (
        <Box sx={{ mt: 2 }}>
          {tree.map((node) => (
            <CommentNode
              key={node.id}
              node={node}
              depth={0}
              rawDepth={0}
              currentUserId={user?.id ?? null}
              isModerator={isModerator}
              expandPath={expandPath}
              likedIds={likedIds}
              onReply={handleReply}
              onEdit={handleEdit}
              onDelete={handleDelete}
              onPin={handlePin}
            />
          ))}

          {hasMore && (
            <Box sx={{ mt: 2, textAlign: 'center' }}>
              <Button
                variant="outlined"
                size="small"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                startIcon={loadingMore ? <CircularProgress size={14} /> : undefined}
              >
                {loadingMore ? 'Loading…' : `Load more comments (${rootsTotal - loadedRoots})`}
              </Button>
            </Box>
          )}
        </Box>
      )}

      <Snackbar
        open={modCalled}
        autoHideDuration={6000}
        onClose={() => setModCalled(false)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert severity="success" variant="filled" onClose={() => setModCalled(false)}>
          A moderator has been notified – they’ll reply right here.
        </Alert>
      </Snackbar>
    </Box>
  );
}
