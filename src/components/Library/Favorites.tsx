// Favorites on the live home page – the shelf (a lazy chunk). The UI comes from the lab (/library-lab) with the
// frozen switch set of favoritesBar.tsx. Private data (bookmarks, folders, notes, tiers, order, notebook) comes from
// LibraryStore and is written by its queue; this file adds what only the shelf needs: the games themselves, the
// viewer's likes and builds. Guests: no likes or site builds – their bookmarks, folders and notes stay in the browser.

import { useContext, useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, CircularProgress } from '@mui/material';
import { AuthContext, Game } from '../../pocketbase/pocketbase';
import { LibLabContext } from './lab/flags';
import { LibStoreContext } from './lab/store';
import type { BuildInfo } from './lab/model';
import { fetchByIds, loadBuilds, loadLiked, readNotebookRuns } from './lab/data';
import LibraryPage from './lab/LibraryPage';
import { useLibrary } from './LibraryStore';
import { FAV_LAB, useLibraryStore } from './scope';

interface Loaded { games: Map<string, Game>; liked: Set<string>; ib: Map<string, BuildInfo>; nb: Map<string, BuildInfo> }

export default function Favorites() {
  const { user } = useContext(AuthContext);
  const uid = user?.id ?? '';
  const lib = useLibrary();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let dead = false;
    setError('');
    (uid ? Promise.all([loadLiked(uid), loadBuilds()]) : Promise.resolve([[], new Map()] as [Game[], Map<string, BuildInfo>]))
      .then(([liked, ib]) => {
        if (!dead) setLoaded({ games: new Map(liked.map((g) => [g.id, g])), liked: new Set(liked.map((g) => g.id)), ib, nb: readNotebookRuns(uid || null) });
      }).catch((e) => { if (!dead) setError(String(e?.message ?? e)); });
    return () => { dead = true; };
  }, [uid, reload]);

  // Games the shelf refers to but the likes did not bring: built, bookmarked, in a folder, rated or noted.
  const entries = lib?.st?.entries;
  useEffect(() => {
    if (!loaded || !entries) return;
    const missing = [...new Set([...loaded.ib.keys(), ...loaded.nb.keys(), ...Object.keys(entries)])].filter((id) => !loaded.games.has(id));
    if (!missing.length) return;
    let dead = false;
    fetchByIds(missing).then((gs) => {
      if (dead || !gs.length) return;
      setLoaded((l) => (l ? { ...l, games: new Map([...l.games, ...gs.map((g) => [g.id, g] as const)]) } : l));
    }).catch(() => { /* those cards stay out until the next visit */ });
    return () => { dead = true; };
  }, [loaded, entries]);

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

  const extra = useMemo(() => (loaded ? { games: loaded.games, liked: loaded.liked, ib: loaded.ib, nb: loaded.nb } : {}), [loaded]);
  const store = useLibraryStore(extra, user?.username ?? '');

  if (error) {
    return <Alert severity="error" sx={{ my: 2 }} action={<Button color="inherit" onClick={() => setReload((x) => x + 1)}>Retry</Button>}>
      Could not load your Favorites. {error}
    </Alert>;
  }
  if (!store || !loaded) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress size={28} /></Box>;
  return (
    <LibLabContext.Provider value={FAV_LAB}>
      <LibStoreContext.Provider value={store}>
        <LibraryPage embedded />
      </LibStoreContext.Provider>
    </LibLabContext.Provider>
  );
}
