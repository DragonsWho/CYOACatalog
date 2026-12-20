// Library lab store: the sandbox state plus the read-only site data, shared by the lab screens.

import { createContext, useContext } from 'react';
import type { Game } from '../../../pocketbase/pocketbase';
import { LibLabContext, type LabState } from './flags';
import type { BulkAction, ViewSpec } from './shelf';
import {
  BuildInfo, Entry, FOLDER_COLORS, LibState, Prefs, SortKey, View, likedAtOf, newId, wantedAt, DEFAULT_PREFS,
} from './model';

export type Screen = 'library' | 'game' | 'catalog';

export interface LibStore {
  st: LibState;
  demo: boolean;
  games: ReadonlyMap<string, Game>;
  baseLiked: ReadonlySet<string>;
  ib: ReadonlyMap<string, BuildInfo>;
  nb: ReadonlyMap<string, BuildInfo>;
  catalog: Game[];
  username: string;
  set: (fn: (s: LibState) => LibState) => void;
  notify: (msg: string, action?: { label: string; run: () => void }) => void;
  go: (s: Screen, gameId?: string) => void;
  previewGame: string;
  // false on the live site: hides the lab's own hints
  lab: boolean;
  // the live site: false for a guest (no account – nobody to notify, so no update bell)
  signedIn?: boolean;
  // the live site: changes that must reach the server at once (a like is a public vote)
  remote?: { toggleLike: (id: string, on: boolean) => Promise<void> };
}

export const LibStoreContext = createContext<LibStore | null>(null);

export function useLibStore(): LibStore {
  const s = useContext(LibStoreContext);
  if (!s) throw new Error('LibStoreContext missing');
  return s;
}

const clean = (e: Entry): Entry | null => {
  const out: Entry = {};
  if (e.want) out.want = e.want;
  if (e.liked) out.liked = e.liked;
  if (e.note?.trim()) out.note = e.note;
  if (e.rating) out.rating = e.rating;
  if (e.folders?.length) out.folders = e.folders;
  if (e.wait) out.wait = e.wait;
  return Object.keys(out).length ? out : null;
};

function patch(s: LibState, id: string, fn: (e: Entry) => Entry): LibState {
  const next = clean(fn({ ...(s.entries[id] ?? {}) }));
  const entries = { ...s.entries };
  if (next) entries[id] = next; else delete entries[id];
  return { ...s, entries };
}

// Undo the affected fields only. Later note edits, filters and unrelated folders must survive.
export function restoreChanges(s: LibState, before: LibState, after: LibState, single: boolean): LibState {
  const entries = { ...s.entries };
  for (const id of new Set([...Object.keys(before.entries), ...Object.keys(after.entries)])) {
    if (before.entries[id] === after.entries[id]) continue;
    const old = before.entries[id] ?? {};
    const changed = after.entries[id] ?? {};
    const e = { ...entries[id] };
    for (const key of ['want', 'liked', 'note', 'wait'] as const) {
      if (old[key] === changed[key] || e[key] !== changed[key]) continue;
      Object.assign(e, { [key]: old[key] });
    }
    if (old.folders !== changed.folders) {
      if (e.folders === changed.folders) e.folders = old.folders;
      else if (!single) {
        // Only reverse this operation's additions and removals.
        const next = (e.folders ?? []).filter((f) => !changed.folders?.includes(f) || old.folders?.includes(f));
        old.folders?.forEach((f, i) => {
          if (!changed.folders?.includes(f) && !next.includes(f)) next.splice(i, 0, f);
        });
        e.folders = next;
      }
    }
    const restored = clean(e);
    if (restored) entries[id] = restored; else delete entries[id];
  }
  const folders = s.folders.filter((f) => !after.folders.some((a) => a.id === f.id)
    || before.folders.some((b) => b.id === f.id) || Object.values(entries).some((e) => e.folders?.includes(f.id)));
  const orders = { ...s.orders };
  before.folders.forEach((f, i) => {
    if (after.folders.some((a) => a.id === f.id) || folders.some((a) => a.id === f.id)) return;
    folders.splice(i, 0, f);
    if (before.orders?.[f.id]) orders[f.id] = before.orders[f.id];
  });
  return { ...s, entries, folders, orders, shelf: s.shelf === after.shelf ? before.shelf : s.shelf };
}

// Mutations, all local to the lab.
export function actions(S: LibStore, { choices, flags }: LabState) {
  const prefs = flags.has('settings') ? S.st.prefs : DEFAULT_PREFS;
  const lastBuild = (id: string) => Math.max(S.ib.get(id)?.last ?? 0, flags.has('staticBuilds') ? S.nb.get(id)?.last ?? 0 : 0);
  const isWanted = (id: string) => !!wantedAt(S.st.entries[id]?.want, lastBuild(id), flags.has('buildMarks') && prefs.moveOnBuild);
  const isLiked = (id: string) => likedAtOf(S.st, S.baseLiked, id) !== null;
  const isWaiting = (id: string) => !!S.st.entries[id]?.wait;
  const change = (fn: (s: LibState) => LibState, msg?: string, announce = false) => {
    if (!msg || !flags.has('undoChanges')) {
      S.set(fn);
      if (announce && msg) S.notify(msg);
      return;
    }
    const before = S.st;
    const after = fn(before);
    S.set((s) => s === before ? after : fn(s));
    S.notify(msg, { label: 'Undo', run: () => S.set((s) => restoreChanges(s, before, after, choices.folderMode === 'single')) });
  };
  return {
    isLiked, isWanted, isWaiting,
    toggleLike: (id: string) => {
      const liked = isLiked(id);
      const was = S.st.entries[id]?.liked;
      const flip = (s: LibState) => patch(s, id, (e) => ({ ...e, liked: liked ? (S.baseLiked.has(id) ? -1 : undefined) : (S.baseLiked.has(id) ? undefined : Date.now()) }));
      if (!S.remote) {
        change(flip, liked ? 'Like removed' : undefined);
        return !liked;
      }
      // live site: the vote goes to the server; Undo votes again (a local restore would leave the server behind)
      S.set(flip);
      S.remote.toggleLike(id, !liked).then(() => {
        if (liked) S.notify('Like removed', flags.has('undoChanges') ? { label: 'Undo', run: () => {
          S.set((s) => patch(s, id, (e) => ({ ...e, liked: was })));
          S.remote?.toggleLike(id, liked).catch(() => S.notify('Could not update the like. Try again.'));
        } } : undefined);
      }, () => {
        S.set((s) => patch(s, id, (e) => ({ ...e, liked: was })));
        S.notify('Could not update the like. Try again.');
      });
      return !liked;
    },
    toggleWant: (id: string) => {
      const on = isWanted(id);
      change((s) => patch(s, id, (e) => ({ ...e, want: on ? undefined : Math.max(Date.now(), lastBuild(id) + 1) })),
        on ? 'Removed from Want to play' : undefined);
      return !on;
    },
    // waitFolder: the bell – "tell me when this game is updated" (the server reads library.wait_at)
    toggleWait: (id: string) => {
      const on = isWaiting(id);
      change((s) => patch(s, id, (e) => ({ ...e, wait: on ? undefined : Date.now() })),
        on ? 'You will not be notified about this game' : 'You will be notified when this game is updated', true);
      return !on;
    },
    waitFor: (ids: string[], msg: string) => {
      const now = Date.now();
      change((s) => ids.reduce((acc, id) => patch(acc, id, (e) => ({ ...e, wait: e.wait ?? now })), s), msg, true);
    },
    setNote: (id: string, note: string) => change((s) => patch(s, id, (e) => ({ ...e, note })),
      !note.trim() && S.st.entries[id]?.note ? 'Note removed' : undefined),
    setRating: (id: string, rating: number | undefined) => S.set((s) => patch(s, id, (e) => ({ ...e, rating }))),
    toggleFolder: (id: string, fid: string) => change((s) => patch(s, id, (e) => {
      const has = e.folders?.includes(fid);
      if (choices.folderMode === 'single') return { ...e, folders: has ? [] : [fid] };
      return { ...e, folders: has ? e.folders!.filter((x) => x !== fid) : [...(e.folders ?? []), fid] };
    }), S.st.entries[id]?.folders?.includes(fid) ? 'Removed from folder' : undefined),
    // My order with folder sections: a card dragged from one section to another. `to` null = out of every folder;
    // copy (labels only) keeps it in `from` as well.
    moveToFolder: (id: string, from: string | null, to: string | null, copy = false) => S.set((s) => {
      const next = patch(s, id, (e) => {
        if (!to) return { ...e, folders: [] };
        if (choices.folderMode === 'single') return { ...e, folders: [to] };
        return { ...e, folders: [...(e.folders ?? []).filter((x) => x !== to && (copy || x !== from)), to] };
      });
      const left = copy && to ? null : from ?? 'none';
      if (!left || !next.orders?.[left]) return next;
      return { ...next, orders: { ...next.orders, [left]: next.orders[left].filter((x) => x !== id) } };
    }),
    addFolder: (name: string, gameId?: string) => {
      const id = newId();
      S.set((s) => {
        const color = FOLDER_COLORS[s.folders.length % FOLDER_COLORS.length];
        const next = { ...s, folders: [...s.folders, { id, name: name.trim().slice(0, 40) || 'New folder', color }] };
        if (!gameId) return next;
        return patch(next, gameId, (e) => ({ ...e, folders: choices.folderMode === 'single' ? [id] : [...(e.folders ?? []), id] }));
      });
      return id;
    },
    renameFolder: (fid: string, name: string) => S.set((s) => ({
      ...s, folders: s.folders.map((f) => (f.id === fid ? { ...f, name: name.trim().slice(0, 40) || f.name } : f)),
    })),
    setFolderColor: (fid: string, color: string) => S.set((s) => ({
      ...s, folders: s.folders.map((f) => (f.id === fid ? { ...f, color } : f)),
    })),
    recolorFolder: (fid: string) => S.set((s) => ({
      ...s, folders: s.folders.map((f) => (f.id === fid ? { ...f, color: FOLDER_COLORS[(FOLDER_COLORS.indexOf(f.color) + 1) % FOLDER_COLORS.length] } : f)),
    })),
    deleteFolder: (fid: string) => change((s) => {
      const entries = { ...s.entries };
      Object.entries(s.entries).forEach(([id, e]) => {
        if (!e.folders?.includes(fid)) return;
        const c = clean({ ...e, folders: e.folders?.filter((x) => x !== fid) });
        if (c) entries[id] = c; else delete entries[id];
      });
      const orders = { ...(s.orders ?? {}) };
      delete orders[fid];
      return { ...s, entries, orders, folders: s.folders.filter((f) => f.id !== fid), shelf: s.shelf === `f:${fid}` ? 'all' : s.shelf };
    }, 'Folder deleted'),
    organize: (ids: string[], action: BulkAction) => {
      const single = choices.folderMode === 'single';
      const selected = [...new Set(ids)].filter((id) => {
        if (action.kind === 'bookmark') return !isWanted(id);
        if (action.kind === 'unbookmark') return isWanted(id);
        const fs = S.st.entries[id]?.folders ?? [];
        if (action.kind === 'remove') return fs.includes(action.folder);
        if (action.kind === 'add') return !fs.includes(action.folder) || (single && fs.length > 1);
        return true;
      });
      if (!selected.length) { S.notify('Already up to date'); return; }
      const creating = action.kind === 'new';
      const fid = creating ? newId() : 'folder' in action ? action.folder : null;
      const name = creating ? action.name.trim().slice(0, 40) : S.st.folders.find((f) => f.id === fid)?.name;
      if (fid !== null && !name) return;
      const now = Date.now();
      const target = name || 'Want to play';
      const verb = action.kind === 'remove' || action.kind === 'unbookmark' ? 'Removed from' : single && fid ? 'Moved to' : 'Added to';
      change((s) => {
        const folders = creating ? [...s.folders, { id: fid!, name: name!, color: FOLDER_COLORS[s.folders.length % FOLDER_COLORS.length] }] : s.folders;
        const entries = { ...s.entries };
        for (const id of selected) {
          const e = { ...entries[id] };
          if (action.kind === 'bookmark') {
            e.want = Math.max(now, lastBuild(id) + 1);
          } else if (action.kind === 'unbookmark') delete e.want;
          else if (fid) {
            if (action.kind === 'remove') e.folders = e.folders?.filter((x) => x !== fid);
            else e.folders = single ? [fid] : [...new Set([...(e.folders ?? []), fid])];
          }
          const item = clean(e);
          if (item) entries[id] = item; else delete entries[id];
        }
        return { ...s, folders, entries };
      }, `${verb} ${target} · ${selected.length}`, true);
    },
    saveView: (spec: ViewSpec, name: string, id = newId()) => S.set((s) => {
      const view = { ...spec, id, name: name.trim().slice(0, 40) };
      const views = s.views ?? [];
      return { ...s, views: views.some((v) => v.id === id) ? views.map((v) => v.id === id ? view : v) : [...views, view] };
    }),
    deleteView: (id: string) => S.set((s) => ({ ...s, views: s.views?.filter((v) => v.id !== id) })),
    setOrder: (order: string[]) => S.set((s) => ({ ...s, order })),
    // key null – the common My order; else a folder's own order (secOrder), 'none' – the games outside folders
    setOrderOf: (key: string | null, o: string[]) => S.set((s) => (key === null ? { ...s, order: o } : { ...s, orders: { ...(s.orders ?? {}), [key]: o } })),
    setDesk: (desk: string) => S.set((s) => ({ ...s, desk })),
    setPrefs: (p: Partial<Prefs>) => S.set((s) => ({ ...s, prefs: { ...s.prefs, ...p } })),
    setView: (view: View) => S.set((s) => ({ ...s, view })),
    setSort: (sort: SortKey, dir: 1 | -1) => S.set((s) => ({ ...s, sort, dir })),
    setShelf: (shelf: string) => S.set((s) => ({ ...s, shelf })),
  };
}

export type LibActions = ReturnType<typeof actions>;

export function useLibActions(): LibActions {
  const S = useLibStore();
  const lab = useContext(LibLabContext);
  return actions(S, lab);
}
