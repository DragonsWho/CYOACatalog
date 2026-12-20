// The Favorites data (LibraryStore) handed to the lab's components outside the shelf: catalog card marks, the game
// page's bookmark and "My shelf" row, the notes window over the catalog. Likes go to the server at once.

import { useCallback, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { authedFetch, type Game } from '../../pocketbase/pocketbase';
import { LibLabContext } from './lab/flags';
import { LibStore, LibStoreContext } from './lab/store';
import { gameHref } from './lab/ui';
import type { BuildInfo } from './lab/model';
import { useLibrary } from './LibraryStore';
import { FAV_CHOICES, FAV_FLAGS } from './favoritesBar';

const NONE = new Map<string, BuildInfo>();
const NO_GAMES = new Map<string, Game>();
const NO_IDS = new Set<string>();
export const FAV_LAB = { flags: FAV_FLAGS, choices: FAV_CHOICES };

export interface Extra { games?: ReadonlyMap<string, Game>; liked?: ReadonlySet<string>; ib?: ReadonlyMap<string, BuildInfo>; nb?: ReadonlyMap<string, BuildInfo> }

// A LibStore over the app's Favorites data; null until it is loaded.
export function useLibraryStore(extra: Extra, username = ''): LibStore | null {
  const lib = useLibrary();
  useEffect(() => { lib?.ensure(); }, [lib]);
  const setLiked = lib?.setLiked;
  const remote = useMemo(() => ({
    toggleLike: async (id: string, on: boolean) => {
      const r = await authedFetch('/api/custom/upvotes/' + id, { method: 'POST' });
      if (!r.ok) throw new Error(`upvote ${r.status}`);
      setLiked?.(id, on);
    },
  }), [setLiked]);
  // The lab's screens are site routes here. An open phone sheet holds a history entry of its own: take its place.
  const navigate = useNavigate();
  const go = useCallback<LibStore['go']>((s, id) => {
    const to = s === 'game' && id ? gameHref(extra.games?.get(id) ?? { id }) : '/?library=1';
    navigate(to, { replace: !!window.history.state?.favSheet });
  }, [navigate, extra.games]);
  const st = lib?.st;
  const set = lib?.set;
  const notify = lib?.notify;
  return useMemo(() => (st && set && notify ? {
    st, set, notify, remote, username, signedIn: !!lib?.uid, demo: false, lab: false, go, previewGame: '', catalog: [],
    games: extra.games ?? NO_GAMES, baseLiked: extra.liked ?? lib?.likedIds ?? NO_IDS, ib: extra.ib ?? NONE, nb: extra.nb ?? NONE,
  } : null), [st, set, notify, remote, username, go, extra.games, extra.liked, extra.ib, extra.nb, lib?.likedIds, lib?.uid]);
}

export function LibraryScope({ children, extra = {} }: { children: React.ReactNode; extra?: Extra }) {
  const store = useLibraryStore(extra);
  if (!store) return null;
  return (
    <LibLabContext.Provider value={FAV_LAB}>
      <LibStoreContext.Provider value={store}>{children}</LibStoreContext.Provider>
    </LibLabContext.Provider>
  );
}
