// Library lab store: the sandbox state plus the read-only site data, shared by the lab screens.

import { createContext, useContext } from 'react';
import type { Game } from '../../../pocketbase/pocketbase';
import { LibLabContext, type LibChoices } from './flags';
import {
  BuildInfo, Entry, FOLDER_COLORS, LibState, Prefs, SortKey, View, likedAtOf, newId,
} from './model';

export type Screen = 'library' | 'game' | 'catalog';

export interface LibStore {
  st: LibState;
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
  return Object.keys(out).length ? out : null;
};

function patch(s: LibState, id: string, fn: (e: Entry) => Entry): LibState {
  const next = clean(fn({ ...(s.entries[id] ?? {}) }));
  const entries = { ...s.entries };
  if (next) entries[id] = next; else delete entries[id];
  return { ...s, entries };
}

// Mutations, all local to the lab.
export function actions(S: LibStore, choices: LibChoices) {
  const isLiked = (id: string) => likedAtOf(S.st, S.baseLiked, id) !== null;
  return {
    isLiked,
    toggleLike: (id: string) => {
      const liked = isLiked(id);
      S.set((s) => patch(s, id, (e) => ({ ...e, liked: liked ? (S.baseLiked.has(id) ? -1 : undefined) : (S.baseLiked.has(id) ? undefined : Date.now()) })));
      return !liked;
    },
    toggleWant: (id: string) => {
      const on = !!S.st.entries[id]?.want;
      S.set((s) => patch(s, id, (e) => ({ ...e, want: on ? undefined : Date.now() })));
      return !on;
    },
    setNote: (id: string, note: string) => S.set((s) => patch(s, id, (e) => ({ ...e, note }))),
    setRating: (id: string, rating: number | undefined) => S.set((s) => patch(s, id, (e) => ({ ...e, rating }))),
    toggleFolder: (id: string, fid: string) => S.set((s) => patch(s, id, (e) => {
      const has = e.folders?.includes(fid);
      if (choices.folderMode === 'single') return { ...e, folders: has ? [] : [fid] };
      return { ...e, folders: has ? e.folders!.filter((x) => x !== fid) : [...(e.folders ?? []), fid] };
    })),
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
    recolorFolder: (fid: string) => S.set((s) => ({
      ...s, folders: s.folders.map((f) => (f.id === fid ? { ...f, color: FOLDER_COLORS[(FOLDER_COLORS.indexOf(f.color) + 1) % FOLDER_COLORS.length] } : f)),
    })),
    deleteFolder: (fid: string) => S.set((s) => {
      const entries: Record<string, Entry> = {};
      Object.entries(s.entries).forEach(([id, e]) => {
        const c = clean({ ...e, folders: e.folders?.filter((x) => x !== fid) });
        if (c) entries[id] = c;
      });
      const orders = { ...(s.orders ?? {}) };
      delete orders[fid];
      return { ...s, entries, orders, folders: s.folders.filter((f) => f.id !== fid), shelf: s.shelf === `f:${fid}` ? 'all' : s.shelf };
    }),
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
  return actions(S, lab.choices);
}
