// UI lab for the static game page (/game-lab/<id>, dev only): the real game page + the beta notebook + the static
// viewer v2 bundle (tiles, text layer, translation overlay) + on-screen card suggestions. Outside the lab the
// context is null, so the game page behaves exactly as before.

import { createContext, useContext } from 'react';

export type GlFlag =
  | 'bundlePages' | 'textLayer' | 'overlay' | 'peek' | 'autoLang'
  | 'panelTop'
  | 'ocrSugg' | 'screenSugg' | 'tabHint' | 'aiNames'
  | 'cards' | 'ptsFloat' | 'cardDtap' | 'cardFixAsk' | 'fixChips' | 'frameTools' | 'frameNav' | 'grpSwap' | 'rePrice' | 'mkCredits'
  | 'ownZoom' | 'barCenter' | 'chatLock' | 'zoomCenter' | 'edgeSnap' | 'edgeArc' | 'barHold' | 'arcLog' | 'edgeSticky';

export const GameLabContext = createContext<ReadonlySet<GlFlag> | null>(null);

// const gl = useGameLab(); gl('overlay') → is the variant on (always false outside the lab)
export function useGameLab(): (f: GlFlag) => boolean {
  const s = useContext(GameLabContext);
  return (f) => !!s?.has(f);
}

export const useInGameLab = (): boolean => useContext(GameLabContext) !== null;
