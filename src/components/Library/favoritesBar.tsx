// Favorites on the live home page – the light part loaded with the page: which URL means "Favorites mode",
// the frozen switch set of the shelf (from the lab, /library-lab) and the ♥ / ☑ / All saved buttons of the bar.
// The shelf itself (Favorites.tsx) is a lazy chunk, fetched only when Favorites is opened.

import { Suspense, lazy, useContext } from 'react';
import type { Game } from '../../pocketbase/pocketbase';
import { useSearchParams } from 'react-router-dom';
import type { LibChoices, LibFlag } from './lab/flags';
import { MarkControls } from './lab/MarkControls';
import { Mark, marks, nextMark, readFilters } from './lab/filters';
import { FavBridge } from './lab/bridge';

// The author's set (13.12), lab-only switches left out (reviewPanel, phoneSearch – the lab's own search copy).
export const FAV_FLAGS: ReadonlySet<LibFlag> = new Set<LibFlag>([
  'page', 'cardSize', 'panels', 'heartWords', 'sorts', 'likeDates', 'shelves', 'search', 'settings',
  'buildMarks', 'staticBuilds', 'builtBar', 'sinceBuild', 'noCounts', 'noShelfTools',
  'wantBtn', 'wantBar', 'wantOnCover', 'cardMark', 'marksBottom', 'gameShelf',
  'folders', 'folderPalette', 'folderLetters', 'plainLetters', 'safeFolders',
  'notes', 'quietNotes', 'desk', 'notesEverywhere', 'winFit', 'winLine', 'winDark',
  'rating', 'tierBoard', 'chartShare', 'myOrder', 'rankOff', 'orderFolders', 'secOrder', 'secCopy', 'cornerSelect',
  'compactMarks', 'compactAuthors', 'compactTitles', 'stableHead', 'oneBuildMark', 'waitFolder',
  'copyText', 'shareBtn', 'dragCards', 'safeDrag', 'safeShare', 'scopedFilters', 'undoChanges',
]);
export const FAV_CHOICES: LibChoices = {
  place: 'catalog', wantStyle: 'icon', folderMode: 'labels', ratingScale: 'tiers', folderMarks: 'letters', buildMarkAt: 'cover',
};
const WANT = FAV_FLAGS.has('wantBar') && FAV_FLAGS.has('wantBtn');
const BUILT = FAV_FLAGS.has('builtBar') && FAV_FLAGS.has('buildMarks');

export function isFavoritesMode(sp: URLSearchParams): boolean {
  const f = readFilters(sp, WANT, BUILT);
  return marks.some((k) => f[k]) || sp.get('library') === '1';
}

// The buttons of the home bar. With the shelf on screen its handler decides (it also clears its own folder /
// "updated" view); without it a click only opens Favorites through the URL.
export function FavoritesMarks({ compact, guest = false }: { compact: boolean; guest?: boolean }) {
  const [sp, setSp] = useSearchParams();
  const bridge = useContext(FavBridge);
  const filters = readFilters(sp, WANT, BUILT);
  const any = marks.some((k) => filters[k]);
  const onChange = (key: Mark | 'all') => {
    if (bridge.current) { bridge.current(key); return; }
    setSp((prev) => {
      const n = new URLSearchParams(prev);
      if (key === 'all') { marks.forEach((k) => n.delete(k)); n.set('library', '1'); }
      else {
        const v = nextMark(filters[key]);
        if (v) n.set(key, v); else n.delete(key);
        n.delete('library');
      }
      return n;
    }, { replace: true });
  };
  return <MarkControls filters={filters} want={WANT} built={BUILT} liked={!guest} all={sp.get('library') === '1' && !any} compact={compact} onChange={onChange} />;
}

// The viewer's marks in a catalog card's byline – a lazy chunk, so the home page does not carry it up front.
const CardMarks = lazy(() => import('./CardMarks'));
export function MarksSlot({ game }: { game: Game }) {
  return <Suspense fallback={null}><CardMarks game={game} /></Suspense>;
}
