// Favorites on the live home page – the light part loaded with the page: which URL means "Favorites mode",
// the frozen switch set of the shelf (from the lab, /library-lab) and the ♥ / ☑ / All saved buttons of the bar.
// The shelf itself (Favorites.tsx) is a lazy chunk, fetched only when Favorites is opened.

import { useContext } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { LibChoices, LibFlag } from './lab/flags';
import { MarkControls } from './lab/MarkControls';
import { Mark, marks, nextMark, readFilters } from './lab/filters';
import { FavBridge } from './lab/bridge';

// Step 1 of the release: the author's set (13.12) without what needs the new `library` collections
// (bookmark, folders, notes, tiers, shelf notebook) – those come in step 2.
export const FAV_FLAGS: ReadonlySet<LibFlag> = new Set<LibFlag>([
  'page', 'cardSize', 'heartWords', 'sorts', 'shelves', 'search',
  'buildMarks', 'staticBuilds', 'builtBar', 'sinceBuild', 'noCounts',
  'compactMarks', 'compactAuthors', 'compactTitles', 'stableHead', 'oneBuildMark', 'folderLetters', 'plainLetters',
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
export function FavoritesMarks({ compact }: { compact: boolean }) {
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
  return <MarkControls filters={filters} want={WANT} built={BUILT} all={sp.get('library') === '1' && !any} compact={compact} onChange={onChange} />;
}
