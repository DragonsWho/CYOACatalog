// Favorites on the live home page – the shelf (a lazy chunk). The UI comes from the lab (/library-lab) with the
// frozen switch set of favoritesBar.tsx; the data is real: the viewer's liked games, their builds and the notebook
// builds this browser holds. A like/unlike goes to the server at once (a public vote). The shelf's own view
// (order, card size, folded sections…) stays in this browser; it is saved with a short delay, not per change.

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Snackbar } from '@mui/material';
import { AuthContext, Game, authedFetch } from '../../pocketbase/pocketbase';
import { LibLabContext } from './lab/flags';
import { BuildInfo, LibState, emptyState, loadState, saveState } from './lab/model';
import { LibStore, LibStoreContext } from './lab/store';
import { fetchByIds, loadBuilds, loadLiked, readNotebookRuns } from './lab/data';
import LibraryPage from './lab/LibraryPage';
import { FAV_CHOICES, FAV_FLAGS } from './favoritesBar';

interface Loaded { games: Map<string, Game>; liked: Set<string>; ib: Map<string, BuildInfo>; nb: Map<string, BuildInfo> }

// Likes live on the server; only the view of the shelf is kept here.
const viewOnly = (st: LibState): LibState => ({ ...st, entries: {} });

export default function Favorites() {
  const { user } = useContext(AuthContext);
  const uid = user?.id ?? '';
  const username = user?.username ?? '';
  const key = `fav.v1.${uid}`;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [st, setSt] = useState<LibState>(() => loadState(key) ?? emptyState());
  const [snack, setSnack] = useState<{ msg: string; n: number; action?: { label: string; run: () => void } } | null>(null);

  useEffect(() => {
    if (!uid) return;
    let dead = false;
    setError('');
    Promise.all([loadLiked(uid), loadBuilds()]).then(async ([liked, ib]) => {
      const nb = readNotebookRuns(uid);
      const games = new Map(liked.map((g) => [g.id, g]));
      // games with a build but no like are on the shelf too
      const missing = [...new Set([...ib.keys(), ...nb.keys()])].filter((id) => !games.has(id));
      if (missing.length) (await fetchByIds(missing)).forEach((g) => games.set(g.id, g));
      if (!dead) setLoaded({ games, liked: new Set(liked.map((g) => g.id)), ib, nb });
    }).catch((e) => { if (!dead) setError(String(e?.message ?? e)); });
    return () => { dead = true; };
  }, [uid, reload]);

  // Back from a game in another tab: builds are re-read only after the page was hidden ≥15 s, at most once a minute.
  useEffect(() => {
    if (!uid) return;
    let current = true;
    let hiddenAt = 0;
    let lastAt = Date.now();
    const refresh = async () => {
      if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
      const now = Date.now();
      if ((hiddenAt && now - hiddenAt < 15_000) || now - lastAt < 60_000) return;
      hiddenAt = 0;
      lastAt = now;
      try {
        const ib = await loadBuilds();
        if (current) setLoaded((l) => l && { ...l, ib, nb: readNotebookRuns(uid) });
      } catch { /* keep the previous list */ }
    };
    document.addEventListener('visibilitychange', refresh);
    return () => { current = false; document.removeEventListener('visibilitychange', refresh); };
  }, [uid]);

  // The view is written 400 ms after the last change (and when the page goes away), never per keystroke.
  const pending = useRef<LibState | null>(null);
  const timer = useRef(0);
  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    if (pending.current) { saveState(key, viewOnly(pending.current)); pending.current = null; }
  }, [key]);
  useEffect(() => {
    window.addEventListener('pagehide', flush);
    return () => { window.removeEventListener('pagehide', flush); flush(); };
  }, [flush]);
  const set = useCallback((fn: (s: LibState) => LibState) => {
    setSt((s) => {
      const n = fn(s);
      pending.current = n;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, 400);
      return n;
    });
  }, [flush]);

  const notify = useCallback((msg: string, action?: { label: string; run: () => void }) => setSnack({ msg, action, n: Date.now() }), []);
  const remote = useMemo(() => ({
    toggleLike: async (id: string) => {
      const r = await authedFetch('/api/custom/upvotes/' + id, { method: 'POST' });
      if (!r.ok) throw new Error(`upvote ${r.status}`);
    },
  }), []);

  const store: LibStore | null = useMemo(() => (loaded ? {
    st, demo: false, games: loaded.games, baseLiked: loaded.liked, ib: loaded.ib, nb: loaded.nb, catalog: [],
    username, set, notify, go: () => {}, previewGame: '', lab: false, remote,
  } : null), [loaded, st, username, set, notify, remote]);
  const lab = useMemo(() => ({ flags: FAV_FLAGS, choices: FAV_CHOICES }), []);

  if (error) {
    return <Alert severity="error" sx={{ my: 2 }} action={<Button color="inherit" onClick={() => setReload((x) => x + 1)}>Retry</Button>}>
      Could not load your Favorites. {error}
    </Alert>;
  }
  if (!store) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress size={28} /></Box>;
  return (
    <LibLabContext.Provider value={lab}>
      <LibStoreContext.Provider value={store}>
        <LibraryPage embedded />
      </LibStoreContext.Provider>
      <Snackbar key={snack?.n} open={!!snack} autoHideDuration={snack?.action?.label === 'Undo' ? 8000 : 4000}
        onClose={(_, reason) => { if (reason !== 'clickaway') setSnack(null); }} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        {snack ? (
          <Alert severity="success" variant="filled" onClose={() => setSnack(null)} sx={{ alignItems: 'center' }}
            action={snack.action ? <Button color="inherit" size="small" onClick={() => { snack.action!.run(); setSnack(null); }}>{snack.action.label}</Button> : undefined}>
            {snack.msg}
          </Alert>
        ) : undefined}
      </Snackbar>
    </LibLabContext.Provider>
  );
}
