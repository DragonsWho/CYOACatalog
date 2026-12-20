// Library lab switches (/library-lab, dev only): each proposed change of the favorites list is one
// flag; some flags carry a choice between variants. Outside the lab nothing reads these.

import { createContext, useContext, useMemo } from 'react';

export type LibFlag =
  | 'page' | 'heartWords' | 'cardSize' | 'panels'
  | 'sorts' | 'shelves' | 'search' | 'likeDates'
  | 'buildMarks' | 'staticBuilds'
  | 'wantBtn' | 'cardMark'
  | 'folders' | 'notes' | 'desk'
  | 'rating' | 'tierBoard' | 'chartShare' | 'myOrder' | 'copyText'
  | 'dragCards' | 'settings'
  | 'wantBar' | 'builtPill' | 'noCounts' | 'rankOff' | 'shareBtn'
  | 'winFit' | 'winLine' | 'winDark'
  | 'builtBar' | 'orderFolders'
  | 'secOrder' | 'secCopy'
  | 'compactMarks' | 'compactAuthors' | 'compactTitles' | 'quietNotes' | 'stableHead' | 'phoneSearch'
  | 'quickLook' | 'pickOne' | 'batchEdit' | 'savedViews' | 'sinceBuild'
  | 'safeFolders' | 'safeDrag' | 'safeShare' | 'scopedFilters' | 'undoChanges' | 'reviewPanel'
  | 'menuCopy' | 'folderPalette' | 'folderLetters' | 'oneBuildMark' | 'lastFolderWarn' | 'plainLetters' | 'wantOnCover' | 'cornerSelect' | 'noShelfTools' | 'notesEverywhere' | 'marksBottom' | 'gameShelf' | 'waitFolder';

export interface LibChoices {
  place: 'catalog' | 'page';               // favorites = a mode of the catalog (heart in its bar) / own page
  wantStyle: 'icon' | 'split' | 'text';
  folderMode: 'labels' | 'single';
  ratingScale: 'stars' | 'tiers' | 'ten';
  folderMarks: 'letters' | 'setting';     // folderLetters: always / a switch in ⚙
  buildMarkAt: 'cover' | 'footer';        // oneBuildMark: where the single build mark lives
}
export type ChoiceKey = keyof LibChoices;

export const DEFAULT_CHOICES: LibChoices = { place: 'catalog', wantStyle: 'icon', folderMode: 'labels', ratingScale: 'tiers',
  folderMarks: 'letters', buildMarkAt: 'cover' };

export interface LabState { flags: ReadonlySet<LibFlag>; choices: LibChoices }

export const LibLabContext = createContext<LabState>({ flags: new Set(), choices: DEFAULT_CHOICES });

// const { on, choice } = useLib(); on('notes'), choice('ratingScale')
export function useLib() {
  const s = useContext(LibLabContext);
  return useMemo(() => ({
    on: (f: LibFlag) => s.flags.has(f),
    choice: <K extends ChoiceKey>(k: K): LibChoices[K] => s.choices[k],
  }), [s]);
}
