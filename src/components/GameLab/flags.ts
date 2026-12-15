// UI lab for the static game page (/game-lab/<id>, dev only): the real game page + the beta notebook + the static
// viewer v2 bundle (tiles, text layer, translation overlay) + on-screen card suggestions. Outside the lab the
// context is null, so the game page behaves exactly as before.

import { createContext, useContext } from 'react';

export type GlFlag =
  | 'bundlePages' | 'textLayer' | 'overlay' | 'peek' | 'autoLang'
  | 'panelTop'
  | 'ocrSugg' | 'screenSugg' | 'tabHint' | 'aiNames'
  | 'cards' | 'ptsFloat' | 'cardDtap' | 'cardFixAsk' | 'fixChips' | 'frameTools' | 'frameNav' | 'grpSwap' | 'rePrice' | 'mkCredits'
  | 'cardStyles' | 'cardShapes' | 'grpLeft' | 'altPrice' | 'unitCheck'
  | 'ownZoom' | 'barCenter' | 'chatLock' | 'zoomCenter' | 'edgeSnap' | 'edgeArc' | 'barHold' | 'arcLog' | 'edgeSticky'
  | 'mdLine' | 'notePins' | 'noteMulti' | 'onceIntro' | 'buildTools';

// The live site (everyone since 2026-11-25; ?beta=0 opts a browser out): static game pages run with the lab's
// default set (all but the lazy edge snap and the scroll recorder), without the lab's panel. See BetaLab in App.tsx.
export const TESTER_FLAGS: ReadonlySet<GlFlag> = new Set<GlFlag>([
  'bundlePages', 'textLayer', 'overlay', 'peek', 'autoLang', 'panelTop', 'ocrSugg', 'screenSugg', 'tabHint', 'aiNames', 'cards', 'ptsFloat', 'cardDtap', 'cardFixAsk', 'fixChips', 'frameTools', 'frameNav', 'grpSwap', 'rePrice', 'mkCredits', 'cardStyles', 'cardShapes', 'grpLeft', 'ownZoom', 'barCenter', 'chatLock', 'zoomCenter', 'edgeArc', 'barHold', 'edgeSticky',
  'mdLine', 'notePins', 'noteMulti', 'onceIntro', // notes as markdown + dots on the page (2026-11-26)
  'buildTools', // find in the build, select several (remove / into a section), fold sections (2026-11-26)
  'altPrice', // "or pay": a taken card's other price, one tap (2026-12-15)
  'unitCheck', // fix sheet: a unit in the game's spelling, "did you mean", a yes before a new currency (2026-12-15)
]);

export const GameLabContext = createContext<ReadonlySet<GlFlag> | null>(null);

// const gl = useGameLab(); gl('overlay') → is the variant on (always false outside the lab)
export function useGameLab(): (f: GlFlag) => boolean {
  const s = useContext(GameLabContext);
  return (f) => !!s?.has(f);
}

export const useInGameLab = (): boolean => useContext(GameLabContext) !== null;
