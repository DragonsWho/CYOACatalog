// Favorites data from the site, shared by the lab and the live shelf: games by id, the viewer's builds and the
// notebook (static) builds this browser holds.

import { CATALOG_GAME_FIELDS, Game, buildsCollection, gamesCollectionPublic, pb } from '../../../pocketbase/pocketbase';
import type { BuildInfo } from './model';

export const GAME_Q = { expand: 'authors,tags', fields: CATALOG_GAME_FIELDS };

// Chunks of 30 ids (the filter stays short), sent together rather than one after another.
export async function fetchByIds(ids: string[]): Promise<Game[]> {
  const parts: string[][] = [];
  for (let i = 0; i < ids.length; i += 30) parts.push(ids.slice(i, i + 30));
  const lists = await Promise.all(parts.map((part) => gamesCollectionPublic.getFullList({
    ...GAME_Q, filter: part.map((id) => pb.filter('id = {:id}', { id })).join(' || '), requestKey: null,
  })));
  return lists.flat();
}

// Notebook (static games) builds this browser holds: runs with at least one event.
export function readNotebookRuns(uid: string | null): Map<string, BuildInfo> {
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

export async function loadBuilds() {
  const builds = await buildsCollection.getFullList({
    fields: 'game,created,updated', batch: 500, requestKey: null,
  });
  const ib = new Map<string, BuildInfo>();
  builds.forEach((b) => {
    const at = Date.parse(b.updated || b.created) || 0;
    const cur = ib.get(b.game);
    ib.set(b.game, { n: (cur?.n ?? 0) + 1, last: Math.max(cur?.last ?? 0, at) });
  });
  return ib;
}


// The viewer's liked games (the public `upvotes` array holds their id). One scan per visit to Favorites.
export function loadLiked(uid: string): Promise<Game[]> {
  return gamesCollectionPublic.getFullList({ ...GAME_Q, filter: pb.filter('upvotes ?~ {:u}', { u: uid }), sort: '-created', batch: 200, requestKey: null });
}
