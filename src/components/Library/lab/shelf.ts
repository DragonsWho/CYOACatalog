import type { SortKey } from './model';
import type { LibFlag } from './flags';

export interface ViewSpec {
  integrated: boolean;
  shelf: string;
  params: string;
  query: string;
  sort: SortKey;
  dir: 1 | -1;
  updates: boolean;
}
export interface SavedView extends ViewSpec { id: string; name: string }

// Only shelf inputs belong in a saved view. In particular, never replay an arbitrary URL.
export function viewParams(p: URLSearchParams, integrated: boolean) {
  const result = new URLSearchParams();
  const keys = integrated
    ? ['q', 'authors', 'tags', 'sem', 'format', 'period', 'year', 'liked', 'want', 'library', 'sort', 'dir', 'seed']
    : [];
  for (const key of [...keys, 'built', 'unbuilt']) {
    const value = p.get(key);
    if (value) result.set(key, value);
  }
  return result;
}

export function unavailableView(v: ViewSpec, integrated: boolean, folderIds: Set<string>, on: (f: LibFlag) => boolean) {
  if (v.integrated !== integrated) return v.integrated ? 'Switch to Catalog mode' : 'Switch to Own page';
  if (v.shelf.startsWith('f:')) {
    if (!on('folders')) return 'Enable folders';
    if (!folderIds.has(v.shelf.slice(2))) return 'Folder deleted';
  } else if (v.shelf !== 'all' && !on('shelves')) return 'Enable shelf filters';
  const p = new URLSearchParams(v.params);
  const wantBar = on('wantBtn') && on('wantBar');
  const builtBar = on('buildMarks') && on('builtBar');
  if (integrated && !wantBar && !builtBar && p.get('liked') !== '1') return 'Enable personal filters';
  if (integrated && !p.has('library') && !p.has('liked') && !p.has('want') && !builtBar) return 'Enable the build filter in the catalog bar';
  if (integrated && (wantBar || builtBar) && ['liked', 'want'].includes(v.shelf)) return 'Use standalone shelf filters';
  if ((v.shelf === 'want' && !on('wantBtn')) || (p.has('want') && !wantBar)) return 'Enable Want to play';
  if (v.query && !on('search')) return 'Enable search';
  if (v.updates && !on('sinceBuild')) return 'Enable Updated since my build';
  if ((v.updates || p.has('built') || p.has('unbuilt') || v.sort === 'build') && !on('buildMarks')) return 'Enable build marks';
  if ((p.has('built') || p.has('unbuilt')) && !(integrated && builtBar) && !on('builtPill')) return 'Enable the build filter';
  if (v.sort === 'order' && !on('myOrder')) return 'Enable My order';
  if (v.sort === 'rating' && !on('rating')) return 'Enable ratings';
  if (v.sort === 'added' && !on('likeDates')) return 'Enable like dates';
  if (!on('sorts') && (['added', 'built'].includes(p.get('sort') ?? '') ||
      (!integrated && ['added', 'build', 'popular', 'release'].includes(v.sort)))) return 'Enable orders';
  return '';
}

// One round samples unique games, even when a title is filed under several labels.
export function drawOrder(ids: string[], random = Math.random) {
  const deck = [...new Set(ids)];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export type BulkAction =
  | { kind: 'add' | 'remove'; folder: string }
  | { kind: 'new'; name: string }
  | { kind: 'bookmark' | 'unbookmark' };
