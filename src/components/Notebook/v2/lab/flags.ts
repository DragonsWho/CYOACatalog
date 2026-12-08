// UI lab switches for the notebook (/notebook-lab2): variants still being tried. Outside the lab the
// set is empty, so everything stays as it was.

import { createContext, useContext } from 'react';

export type NbFlag =
  | 'ownZoom' | 'headHide' | 'zoomPin' | 'fastHide'
  | 'slimBar' | 'bar6' | 'softPM' | 'negMark' | 'holdRepeat' | 'curPanel' | 'pointsList' | 'barDice'
  | 'sheetFit' | 'sheetHead' | 'ptsMode' | 'recentOrder' | 'receipt' | 'buildRolls' | 'sheetDice' | 'backClose'
  | 'quickAdd' | 'inputLook' | 'noAutofill' | 'leanKeys' | 'suggRow' | 'calcMenu' | 'pcPanel'
  | 'pcWindow' | 'winTone' | 'winSplit' | 'dockPush' | 'winWide' | 'ptsFold' | 'longText' | 'rowClamp'
  | 'buildNotes' | 'takeMemos' | 'gameZoom' | 'winBar' | 'ptsEmptyRow'
  | 'saveIcon' | 'oldImport' | 'postBuild' | 'loadBuild' | 'pageBar' | 'cardJump' | 'postNotes'
  | 'chapterBar' | 'barPicks' | 'goTo' | 'freeOrder';

export const NbLabContext = createContext<ReadonlySet<NbFlag>>(new Set());

// Every variant – the site's beta (utils/beta) runs the lab's page with all of them on, no switches. A record, so a
// flag added to the type above and forgotten here is a type error.
const EVERY: Record<NbFlag, 1> = {
  ownZoom: 1, headHide: 1, zoomPin: 1, fastHide: 1, slimBar: 1, bar6: 1, softPM: 1, negMark: 1, holdRepeat: 1, curPanel: 1, pointsList: 1,
  barDice: 1, sheetFit: 1, sheetHead: 1, ptsMode: 1, recentOrder: 1, receipt: 1, buildRolls: 1, sheetDice: 1, backClose: 1, quickAdd: 1,
  inputLook: 1, noAutofill: 1, leanKeys: 1, suggRow: 1, calcMenu: 1, pcPanel: 1, pcWindow: 1, winTone: 1, winSplit: 1, dockPush: 1,
  winWide: 1, ptsFold: 1, longText: 1, rowClamp: 1, buildNotes: 1, takeMemos: 1, gameZoom: 1, winBar: 1, ptsEmptyRow: 1, saveIcon: 1, oldImport: 1, postBuild: 1,
  loadBuild: 1, pageBar: 1, cardJump: 1, postNotes: 1, chapterBar: 1, barPicks: 1, goTo: 1, freeOrder: 1,
};
export const NB_ALL: ReadonlySet<NbFlag> = new Set(Object.keys(EVERY) as NbFlag[]);

// const lab = useNbLab(); lab('slimBar') → is the variant on
export function useNbLab(): (f: NbFlag) => boolean {
  const s = useContext(NbLabContext);
  return (f) => s.has(f);
}
