// Favorites data for the whole app (home shelf, catalog card marks, the game page's "My shelf"): the private
// collections `library` (a row per game), `library_folders`, `library_meta` (shelf notebook, My order, settings).
// Loaded once per session, only when something asks for it (ensure). Changes are written by a queue: 1 s after the
// last change (and when the page is hidden) it sends only what differs from the server – one row per touched game,
// a folder per touched folder, one meta record. Never per keystroke.
// Guests: the same shelf in localStorage; on sign-in it is uploaded into the account and cleared.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Snackbar } from '@mui/material';
import { AuthContext, pb } from '../../pocketbase/pocketbase';
import { DEFAULT_PREFS, Entry, Folder, LibState, emptyState, loadState, newId, saveState } from './lab/model';

export interface LibraryApi {
  uid: string;                                   // '' – a guest
  st: LibState | null;                           // null until loaded
  ensure: () => void;                            // start loading (idempotent)
  set: (fn: (s: LibState) => LibState) => void;
  likedIds: ReadonlySet<string> | null;          // the viewer's likes (ids only), for the catalog's ♥ marks
  ensureLiked: () => void;
  setLiked: (id: string, on: boolean) => void;   // a like given elsewhere (game page): remember its date
  setWait: (id: string, on: boolean) => void;    // the update bell from elsewhere (game page: a WIP game's like)
  failed: boolean;                               // the last write failed; the queue retries
  notify: (msg: string, action?: { label: string; run: () => void }) => void;  // one message line for the app
}

export const LibraryContext = createContext<LibraryApi | null>(null);
export const useLibrary = () => useContext(LibraryContext);

const GUEST_KEY = 'fav.guest.v1';
const viewKey = (uid: string) => `fav.v1.${uid}`;
const PB_ID = /^[a-z0-9]{15}$/;
const ms = (d?: string) => (d ? Date.parse(d) || undefined : undefined);
const iso = (t?: number) => (t ? new Date(t).toISOString() : '');

// wait_at: the bell (pb_scripts/2026-12-16_game_update_watch.py). Before that field exists PB ignores the key: the
// bell then lasts until the page is reloaded, nothing breaks.
type RowPayload = { want_at: string; liked_at: string; rating: number | null; folders: string[]; note: string; wait_at: string };
const rowOf = (e: Entry | undefined, likedAt: number | undefined): RowPayload => ({
  want_at: iso(e?.want), liked_at: iso(likedAt), rating: e?.rating ?? null, folders: e?.folders ?? [], note: e?.note ?? '',
  wait_at: iso(e?.wait),
});
const emptyRow = (r: RowPayload) => !r.want_at && !r.liked_at && !r.rating && !r.folders.length && !r.note.trim() && !r.wait_at;
const metaOf = (s: LibState) => ({ desk: s.desk, orders: { ...(s.orders ?? {}), __all: s.order }, prefs: s.prefs });

// What the server holds (by game / folder id) – the queue diffs against it.
interface Synced {
  rows: Map<string, { id: string; json: string }>;
  folders: Map<string, string>;
  meta: { id: string; json: string } | null;
}

// Only the view of the shelf is kept in the browser for a signed-in viewer.
const viewOnly = (s: LibState): LibState => ({ ...emptyState(), view: s.view, sort: s.sort, dir: s.dir, shelf: s.shelf, views: s.views });

export function LibraryProvider({ children }: { children: React.ReactNode }) {
  const { user } = useContext(AuthContext);
  const uid = user?.id ?? '';
  const [st, setSt] = useState<LibState | null>(null);
  const [wanted, setWanted] = useState(false);
  const [likedIds, setLikedIds] = useState<Set<string> | null>(null);
  const [likedWanted, setLikedWanted] = useState(false);
  const [failed, setFailed] = useState(false);
  const synced = useRef<Synced | null>(null);
  const latest = useRef<LibState | null>(null);
  const timer = useRef(0);
  const busy = useRef(false);
  const dirty = useRef(false);
  const owner = useRef(uid);
  const fails = useRef(0);
  const [snack, setSnack] = useState<{ msg: string; n: number; action?: { label: string; run: () => void } } | null>(null);
  const notify = useCallback((msg: string, action?: { label: string; run: () => void }) => setSnack({ msg, action, n: Date.now() }), []);

  // ----- load (once per viewer)
  useEffect(() => {
    owner.current = uid;
    setSt(null); setLikedIds(null); synced.current = null; latest.current = null;
    if (!wanted) return;
    if (!uid) {
      const s = loadState(GUEST_KEY) ?? emptyState();
      latest.current = s; setSt(s);
      return;
    }
    let dead = false;
    const q = { filter: pb.filter('user = {:u}', { u: uid }), requestKey: null };
    Promise.all([
      pb.collection('library').getFullList({ ...q, fields: 'id,game,want_at,liked_at,rating,folders,note,wait_at', batch: 500 }),
      pb.collection('library_folders').getFullList({ ...q, fields: 'id,name,color,pos', sort: 'pos' }),
      pb.collection('library_meta').getFullList({ ...q, fields: 'id,desk,orders,prefs' }),
    ]).then(async ([rows, folders, metas]) => {
      if (dead) return;
      const s: LibState = { ...emptyState(), ...(loadState(viewKey(uid)) ? viewOnly(loadState(viewKey(uid))!) : {}) };
      const sync: Synced = { rows: new Map(), folders: new Map(), meta: null };
      const likedDates: Record<string, number> = {};
      for (const r of rows) {
        const e: Entry = {};
        const want = ms(r.want_at); if (want) e.want = want;
        if (r.rating) e.rating = r.rating;
        if (Array.isArray(r.folders) && r.folders.length) e.folders = r.folders;
        if (r.note) e.note = r.note;
        const wait = ms(r.wait_at); if (wait) e.wait = wait;
        if (Object.keys(e).length) s.entries[r.game] = e;
        const la = ms(r.liked_at); if (la) likedDates[r.game] = la;
        sync.rows.set(r.game, { id: r.id, json: JSON.stringify(rowOf(e, la)) });
      }
      s.likedDates = likedDates;
      s.folders = folders.map((f) => ({ id: f.id, name: f.name, color: f.color || '#81c784' }));
      folders.forEach((f, i) => sync.folders.set(f.id, JSON.stringify({ name: f.name, color: f.color || '#81c784', pos: i })));
      const m = metas[0];
      if (m) {
        s.desk = m.desk || '';
        const { __all, ...orders } = (m.orders || {}) as Record<string, string[]>;
        s.order = __all ?? [];
        s.orders = orders;
        s.prefs = { ...DEFAULT_PREFS, ...(m.prefs || {}) };
        sync.meta = { id: m.id, json: JSON.stringify(metaOf(s)) };
      }
      synced.current = sync;
      // a guest shelf made before signing in moves into the account
      const guest = loadState(GUEST_KEY);
      const merged = guest ? mergeGuest(s, guest) : s;
      latest.current = merged;
      setSt(merged);
      if (guest) {
        try { localStorage.removeItem(GUEST_KEY); } catch { /* storage off */ }
        dirty.current = true;
        schedule(0);
      }
    }).catch((e) => { console.error('library load', e); if (!dead) setFailed(true); });
    return () => { dead = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, wanted]);

  useEffect(() => {
    if (!likedWanted || !uid) return;
    let dead = false;
    // ids only: the catalog's ♥ marks need nothing else
    pb.collection('games').getFullList({ filter: pb.filter('upvotes ?~ {:u}', { u: uid }), fields: 'id', batch: 500, requestKey: null })
      .then((gs) => { if (!dead) setLikedIds(new Set(gs.map((g) => g.id))); })
      .catch(() => { /* marks stay off */ });
    return () => { dead = true; };
  }, [uid, likedWanted]);

  // ----- write queue
  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    const s = latest.current;
    if (!s) return;
    if (!uid) { saveState(GUEST_KEY, s); return; }
    saveState(viewKey(uid), viewOnly(s));
    const sync = synced.current;
    if (!sync || !dirty.current) return;
    if (busy.current) return;
    busy.current = true;
    dirty.current = false;
    const who = uid;
    try {
      const L = pb.collection('library');
      const F = pb.collection('library_folders');
      // folders first: rows refer to them
      const want = new Map(s.folders.map((f, i) => [f.id, JSON.stringify({ name: f.name, color: f.color, pos: i })]));
      for (const [id, json] of want) {
        if (sync.folders.get(id) === json) continue;
        const body = JSON.parse(json);
        if (sync.folders.has(id)) await F.update(id, body, { requestKey: null });
        else await F.create({ id, user: who, ...body }, { requestKey: null });
        sync.folders.set(id, json);
      }
      // rows: every game the state or the server knows
      const games = new Set([...Object.keys(s.entries), ...Object.keys(s.likedDates ?? {}), ...sync.rows.keys()]);
      for (const game of games) {
        const body = rowOf(s.entries[game], s.likedDates?.[game]);
        const json = JSON.stringify(body);
        const have = sync.rows.get(game);
        if (have?.json === json) continue;
        if (emptyRow(body)) {
          if (have) { await L.delete(have.id, { requestKey: null }); sync.rows.delete(game); }
          continue;
        }
        if (have) { await L.update(have.id, body, { requestKey: null }); sync.rows.set(game, { id: have.id, json }); continue; }
        try {
          const r = await L.create({ user: who, game, ...body }, { requestKey: null });
          sync.rows.set(game, { id: r.id, json });
        } catch {
          // another tab made the row first: update it
          const r = await L.getFirstListItem(pb.filter('user = {:u} && game = {:g}', { u: who, g: game }), { requestKey: null });
          await L.update(r.id, body, { requestKey: null });
          sync.rows.set(game, { id: r.id, json });
        }
      }
      const meta = JSON.stringify(metaOf(s));
      // no record yet and nothing to keep: do not create an empty one
      const blank = meta === JSON.stringify(metaOf(emptyState()));
      if (sync.meta ? sync.meta.json !== meta : !blank) {
        const M = pb.collection('library_meta');
        if (sync.meta) await M.update(sync.meta.id, JSON.parse(meta), { requestKey: null });
        else {
          const r = await M.create({ user: who, ...JSON.parse(meta) }, { requestKey: null });
          sync.meta = { id: r.id, json: meta };
        }
        sync.meta.json = meta;
      }
      // deleted folders last (rows no longer point at them)
      for (const id of [...sync.folders.keys()]) {
        if (want.has(id)) continue;
        await F.delete(id, { requestKey: null });
        sync.folders.delete(id);
      }
      fails.current = 0;
      setFailed(false);
    } catch (e) {
      console.error('library save', e);
      dirty.current = true;
      fails.current += 1;
      setFailed(true);
    } finally {
      busy.current = false;
      // retry with a growing pause (2 s … 1 min): a broken connection must not hammer the server
      if (dirty.current && owner.current === who) schedule(fails.current ? Math.min(60_000, 1000 * 2 ** fails.current) : 1000);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid]);

  const schedule = (delay: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { void flush(); }, delay);
  };

  useEffect(() => {
    const now = () => { if (document.visibilityState === 'hidden') void flush(); };
    const away = () => { void flush(); };
    document.addEventListener('visibilitychange', now);
    window.addEventListener('pagehide', away);
    return () => { document.removeEventListener('visibilitychange', now); window.removeEventListener('pagehide', away); };
  }, [flush]);

  const set = useCallback((fn: (s: LibState) => LibState) => {
    setSt((prev) => {
      if (!prev) return prev;
      const next = fn(prev);
      latest.current = next;
      dirty.current = true;
      return next;
    });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { void flush(); }, 1000);
  }, [flush]);

  const setLiked = useCallback((id: string, on: boolean) => {
    setLikedIds((l) => { if (!l) return l; const n = new Set(l); if (on) n.add(id); else n.delete(id); return n; });
    set((s) => {
      const likedDates = { ...(s.likedDates ?? {}) };
      if (on) likedDates[id] = Date.now(); else delete likedDates[id];
      return { ...s, likedDates };
    });
  }, [set]);

  const setWait = useCallback((id: string, on: boolean) => set((s) => {
    const e = { ...(s.entries[id] ?? {}) };
    if (on) e.wait = e.wait ?? Date.now(); else delete e.wait;
    const entries = { ...s.entries };
    if (Object.keys(e).length) entries[id] = e; else delete entries[id];
    return { ...s, entries };
  }), [set]);

  const api = useMemo<LibraryApi>(() => ({
    uid, st, set, likedIds, setLiked, setWait, failed, notify,
    ensure: () => setWanted(true),
    ensureLiked: () => setLikedWanted(true),
  }), [uid, st, set, likedIds, setLiked, setWait, failed, notify]);

  return (
    <LibraryContext.Provider value={api}>
      {children}
      <Snackbar key={snack?.n} open={!!snack} autoHideDuration={snack?.action?.label === 'Undo' ? 8000 : 4000}
        onClose={(_, reason) => { if (reason !== 'clickaway') setSnack(null); }} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        {snack ? (
          <Alert severity="success" variant="filled" onClose={() => setSnack(null)} sx={{ alignItems: 'center' }}
            action={snack.action ? <Button color="inherit" size="small" onClick={() => { snack.action!.run(); setSnack(null); }}>{snack.action.label}</Button> : undefined}>
            {snack.msg}
          </Alert>
        ) : undefined}
      </Snackbar>
      {failed && <Alert severity="warning" sx={{ position: 'fixed', left: 16, bottom: 16, zIndex: 1300 }}>Could not save your Favorites – retrying.</Alert>}
    </LibraryContext.Provider>
  );
}

// A guest's shelf into the account's: entries and folders added (folder ids made valid for PocketBase), the
// notebook appended, the account's own data wins on conflicts.
function mergeGuest(acc: LibState, guest: LibState): LibState {
  const remap = new Map<string, string>();
  const folders: Folder[] = [...acc.folders];
  for (const f of guest.folders) {
    const same = folders.find((x) => x.name.toLowerCase() === f.name.toLowerCase());
    const id = same?.id ?? (PB_ID.test(f.id) ? f.id : newId());
    remap.set(f.id, id);
    if (!same) folders.push({ ...f, id });
  }
  const entries = { ...acc.entries };
  for (const [game, e] of Object.entries(guest.entries)) {
    const mine = entries[game] ?? {};
    const gf = (e.folders ?? []).map((f) => remap.get(f) ?? f);
    entries[game] = {
      want: mine.want ?? e.want, note: mine.note || e.note, rating: mine.rating ?? e.rating, wait: mine.wait ?? e.wait,
      folders: [...new Set([...(mine.folders ?? []), ...gf])],
    };
  }
  const desk = [acc.desk.trim(), guest.desk.trim()].filter(Boolean).join('\n');
  return { ...acc, entries, folders, desk };
}
