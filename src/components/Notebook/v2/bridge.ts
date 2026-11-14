// The notebook on this page, for things outside it: a build card in the comments ("Load into my notebook"), the
// game page's toolbar. The notebook registers itself while mounted; without one (an older page, no notebook for
// this game) the card shows no Load button.

import { useSyncExternalStore } from 'react';
import { importBuild } from './share';
import type { Pos } from './store';

export interface NbHost {
  game: string;
  gameTitle: string;
  open: (toast?: string) => void; // show the notebook (un-hide it, open the sheet) with a message
  jump?: (pos: Pos) => void;      // scroll the game to a place (static pages): a build card's pick → where it is
  toast?: (text: string, undo?: () => void) => void; // a line on the notebook's bar (a card tapped on the page)
}

let host: NbHost | null = null;
const subs = new Set<() => void>();
const ping = () => subs.forEach((f) => f());

export function nbRegisterHost(h: NbHost): () => void {
  host = h;
  ping();
  return () => { if (host === h) { host = null; ping(); } };
}
export const nbHost = (): NbHost | null => host;
export function useNbHost(): NbHost | null {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => host, () => null);
}

// a build from a comment becomes a new build of this game, opened at once
export function loadIntoNotebook(text: string, by?: string): boolean {
  if (!host) return false;
  const run = importBuild(host.game, text, { from: 'post', by, titled: true });
  if (!run) return false;
  host.open(by ? `Loaded ${by}'s build – your own copy now` : 'Loaded – your own copy now');
  return true;
}
