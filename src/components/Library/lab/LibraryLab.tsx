// UI lab of the library ("favorites 2.0"), /library-lab, dev builds only. Data: the signed-in user's
// real likes and builds (read-only) or a demo set built from the most liked games. Everything the
// visitor changes (likes, Want to play, notes, folders, ratings) stays in this browser's localStorage.

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Box, Button, CircularProgress, Snackbar, Typography } from '@mui/material';
import {
  AuthContext, CATALOG_GAME_FIELDS, Game, MyBuiltGamesContext, User, buildsCollection, gamesCollectionPublic, pb,
} from '../../../pocketbase/pocketbase';
import { DEFAULT_CHOICES, LibChoices, LibFlag, LibLabContext } from './flags';
import { BuildInfo, LibState, emptyState, loadState, saveState, seedDemo } from './model';
import { LibStore, LibStoreContext, Screen } from './store';
import LibraryPage from './LibraryPage';
import GamePagePreview from './GamePagePreview';
import CatalogPreview from './CatalogPreview';
import LabPanel, { DataMode } from './LabPanel';
import { NOTES, START_OFF } from './notes';

const LS_FLAGS = 'lib.lab.flags';
const LS_KNOWN = 'lib.lab.known';
const LS_CHOICES = 'lib.lab.choices';
const LS_SCREEN = 'lib.lab.screen';
const LS_DATA = 'lib.lab.data';

function loadFlags(): Set<LibFlag> {
  const all = NOTES.map((n) => n.id);
  try {
    const v = JSON.parse(localStorage.getItem(LS_FLAGS) ?? 'null');
    if (Array.isArray(v)) {
      const k = JSON.parse(localStorage.getItem(LS_KNOWN) ?? 'null');
      const known = new Set<string>(Array.isArray(k) ? k : all);
      return new Set(all.filter((id) => v.includes(id) || (!known.has(id) && !START_OFF.includes(id))));
    }
  } catch { /* storage off */ }
  return new Set(all.filter((id) => !START_OFF.includes(id)));
}
function readLS<T>(k: string, def: T): T {
  try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : def; } catch { return def; }
}
function writeLS(k: string, v: unknown) {
  try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage off */ }
}

const GAME_Q = { expand: 'authors,tags', fields: CATALOG_GAME_FIELDS };

async function fetchByIds(ids: string[]): Promise<Game[]> {
  const out: Game[] = [];
  for (let i = 0; i < ids.length; i += 30) {
    const part = ids.slice(i, i + 30);
    const filter = part.map((id) => pb.filter('id = {:id}', { id })).join(' || ');
    out.push(...await gamesCollectionPublic.getFullList({ ...GAME_Q, filter }));
  }
  return out;
}

// Notebook (static games) builds this browser holds: runs with at least one event.
function readNotebookRuns(uid: string | null): Map<string, BuildInfo> {
  const out = new Map<string, BuildInfo>();
  const keys = ['nb2.data', ...(uid ? [`nb2.data.u.${uid}`] : [])];
  for (const k of keys) {
    try {
      const d = JSON.parse(localStorage.getItem(k) ?? 'null') as { runs?: { id: string; game: string; created: number; del?: number }[]; events?: { run: string; at: number }[] } | null;
      if (!d?.runs) continue;
      const last = new Map<string, number>();
      d.events?.forEach((e) => last.set(e.run, Math.max(last.get(e.run) ?? 0, e.at)));
      d.runs.filter((r) => !r.del && last.has(r.id)).forEach((r) => {
        const cur = out.get(r.game);
        const at = last.get(r.id) ?? r.created;
        out.set(r.game, { n: (cur?.n ?? 0) + 1, last: Math.max(cur?.last ?? 0, at) });
      });
    } catch { /* not a notebook */ }
  }
  return out;
}

interface Loaded {
  games: Map<string, Game>;
  baseLiked: Set<string>;
  ib: Map<string, BuildInfo>;
  nb: Map<string, BuildInfo>;
  catalog: Game[];
  seed?: LibState;
}

async function loadMine(uid: string): Promise<Loaded> {
  const [liked, builds, catalog] = await Promise.all([
    gamesCollectionPublic.getFullList({ ...GAME_Q, filter: pb.filter('upvotes ?~ {:u}', { u: uid }), sort: '-created', batch: 200 }),
    buildsCollection.getFullList({ fields: 'game,created,updated', batch: 500 }).catch(() => []),
    gamesCollectionPublic.getList(1, 30, { ...GAME_Q, sort: '-bumped_at,-created' }).then((r) => r.items),
  ]);
  const games = new Map<string, Game>([...liked, ...catalog].map((g) => [g.id, g]));
  const ib = new Map<string, BuildInfo>();
  builds.forEach((b) => {
    const at = Date.parse(b.updated || b.created) || 0;
    const cur = ib.get(b.game);
    ib.set(b.game, { n: (cur?.n ?? 0) + 1, last: Math.max(cur?.last ?? 0, at) });
  });
  return { games, baseLiked: new Set(liked.map((g) => g.id)), ib, nb: readNotebookRuns(uid), catalog };
}

async function loadDemo(): Promise<Loaded> {
  const [pool, catalog] = await Promise.all([
    gamesCollectionPublic.getList(1, 60, { ...GAME_Q, sort: '-upvotes_count' }).then((r) => r.items),
    gamesCollectionPublic.getList(1, 30, { ...GAME_Q, sort: '-bumped_at,-created' }).then((r) => r.items),
  ]);
  const d = seedDemo(pool);
  const games = new Map<string, Game>([...pool, ...catalog].map((g) => [g.id, g]));
  return { games, baseLiked: d.baseLiked, ib: d.ib, nb: d.nb, catalog, seed: d.state };
}

export default function LibraryLab() {
  const auth = useContext(AuthContext);
  const uid = auth.user?.id ?? null;
  const [, setSp] = useSearchParams();
  const [flags, setFlagsState] = useState<Set<LibFlag>>(loadFlags);
  const [choices, setChoicesState] = useState<LibChoices>(() => ({ ...DEFAULT_CHOICES, ...readLS<Partial<LibChoices>>(LS_CHOICES, {}) }));
  const [screen, setScreen] = useState<Screen>(() => readLS<Screen>(LS_SCREEN, 'library'));
  const [data, setDataState] = useState<DataMode>(() => readLS<DataMode>(LS_DATA, 'mine'));
  const mode: DataMode = data === 'mine' && uid ? 'mine' : 'demo';
  const stKey = mode === 'mine' ? `lib.lab.mine.v1.${uid}` : 'lib.lab.demo.v1';
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const [st, setSt] = useState<LibState>(emptyState);
  const [previewGame, setPreviewGame] = useState('');
  const [snack, setSnack] = useState<{ msg: string; n: number; action?: { label: string; run: () => void } } | null>(null);
  const [reload, setReload] = useState(0);
  const pending = useRef(new Set<string>());

  useEffect(() => {
    let dead = false;
    setLoaded(null);
    setError('');
    (mode === 'mine' ? loadMine(uid!) : loadDemo()).then((l) => {
      if (dead) return;
      const stored = loadState(stKey);
      setSt(stored ?? l.seed ?? emptyState());
      if (!stored && l.seed) saveState(stKey, l.seed);
      setLoaded(l);
    }).catch((e) => { if (!dead) setError(String(e?.message ?? e)); });
    return () => { dead = true; };
  }, [mode, uid, stKey, reload]);

  // Games the sandbox refers to but the first load did not bring (saved from the catalog, mentions).
  useEffect(() => {
    if (!loaded) return;
    const want = Object.keys(st.entries).filter((id) => !loaded.games.has(id) && !pending.current.has(id));
    loaded.ib.forEach((_, id) => { if (!loaded.games.has(id) && !pending.current.has(id)) want.push(id); });
    loaded.nb.forEach((_, id) => { if (!loaded.games.has(id) && !pending.current.has(id)) want.push(id); });
    if (!want.length) return;
    want.forEach((id) => pending.current.add(id));
    fetchByIds([...new Set(want)]).then((gs) => {
      setLoaded((l) => (l ? { ...l, games: new Map([...l.games, ...gs.map((g) => [g.id, g] as const)]) } : l));
    }).catch(() => {});
  }, [loaded, st.entries]);

  const set = useCallback((fn: (s: LibState) => LibState) => {
    setSt((s) => { const n = fn(s); saveState(stKey, n); return n; });
  }, [stKey]);

  const setFlags = useCallback((f: Set<LibFlag>) => {
    setFlagsState(f);
    writeLS(LS_FLAGS, [...f]);
    writeLS(LS_KNOWN, NOTES.map((n) => n.id));
  }, []);
  const setChoices = useCallback((c: LibChoices) => { setChoicesState(c); writeLS(LS_CHOICES, c); }, []);
  const go = useCallback((s: Screen, gameId?: string) => {
    setScreen(s);
    writeLS(LS_SCREEN, s);
    if (gameId) setPreviewGame(gameId);
    // "Open Favorites": in the catalog mode that is the heart of the home bar.
    if (s === 'library') setSp((p) => { const n = new URLSearchParams(p); n.set('liked', '1'); return n; }, { replace: true });
    window.scrollTo({ top: 0 });
  }, [setSp]);
  const setData = useCallback((d: DataMode) => { setDataState(d); writeLS(LS_DATA, d); }, []);
  const resetData = useCallback(() => {
    try { localStorage.removeItem(stKey); } catch { /* storage off */ }
    pending.current.clear();
    setReload((x) => x + 1);
  }, [stKey]);

  const store: LibStore | null = useMemo(() => (loaded ? {
    st, games: loaded.games, baseLiked: loaded.baseLiked, ib: loaded.ib, nb: loaded.nb, catalog: loaded.catalog,
    username: mode === 'mine' ? (auth.user?.username || 'you') : 'Demo reader',
    set, notify: (msg, action) => setSnack({ msg, action, n: Date.now() }), go, previewGame,
  } : null), [loaded, st, mode, auth.user?.username, set, go, previewGame]);

  const lab = useMemo(() => ({ flags, choices }), [flags, choices]);
  // Demo has no account: a stand-in user so the catalog bar shows its heart. Nothing here writes with it.
  const labAuth = useMemo(() => (mode === 'mine' ? auth
    : { ...auth, signedIn: true, user: { ...(auth.user ?? {}), id: 'labdemo00000000', username: 'Demo reader' } as unknown as User }), [auth, mode]);
  const built = useMemo(() => {
    if (!loaded) return new Set<string>();
    const s = new Set(loaded.ib.keys());
    if (flags.has('staticBuilds')) loaded.nb.forEach((_, id) => s.add(id));
    return s;
  }, [loaded, flags]);

  return (
    <AuthContext.Provider value={labAuth}>
    <LibLabContext.Provider value={lab}>
      <MyBuiltGamesContext.Provider value={built}>
        {error ? (
          <Box sx={{ p: 4 }}><Alert severity="error" action={<Button onClick={() => setReload((x) => x + 1)}>Retry</Button>}>{error}</Alert></Box>
        ) : !store ? (
          <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /><Typography sx={{ mt: 2, color: 'text.secondary' }}>Loading…</Typography></Box>
        ) : (
          <LibStoreContext.Provider value={store}>
            {screen === 'game' ? <GamePagePreview /> : screen === 'catalog' ? <CatalogPreview /> : <LibraryPage />}
          </LibStoreContext.Provider>
        )}
        <LabPanel flags={flags} setFlags={setFlags} choices={choices} setChoices={setChoices} screen={screen} setScreen={(s) => go(s)}
          data={mode} setData={setData} canMine={!!uid} onReset={resetData} />
        <Snackbar key={snack?.n} open={!!snack} autoHideDuration={4000} onClose={(_, reason) => { if (reason !== 'clickaway') setSnack(null); }} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
          {snack ? (
            <Alert severity="success" variant="filled" onClose={() => setSnack(null)} sx={{ alignItems: 'center' }}
              action={snack.action ? <Button color="inherit" size="small" onClick={() => { snack.action!.run(); setSnack(null); }}>{snack.action.label}</Button> : undefined}>
              {snack.msg}
            </Alert>
          ) : undefined}
        </Snackbar>
      </MyBuiltGamesContext.Provider>
    </LibLabContext.Provider>
    </AuthContext.Provider>
  );
}
