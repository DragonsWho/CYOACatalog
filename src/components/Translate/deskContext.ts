// Shared state of one desk page (/translate/<key>), provided by TranslateDesk.

import { createContext, useContext } from 'react';
import type { GlossaryEntry, ImageFix, ProjectState, Role, Unit, UnitStat } from './api';

export interface Desk {
  key: string;
  st: ProjectState;
  units: Unit[];
  unitById: Map<string, Unit>;
  role: Role;
  canWrite: boolean;
  canModerate: boolean;
  srcLang: string;
  dstLang: string;
  // current translation of a unit ('' = untranslated)
  current: (u: string) => string;
  isEdited: (u: string) => boolean;
  stat: (u: string) => UnitStat;
  seen: Set<string>;
  // lines I have read / the server's bar for a sign-off (sign_need; 0 = no bar yet)
  myRead: number;
  readNeed: number;
  // open Lines on "Not read by me" (unreadReq bumps for the list to switch its filter)
  showUnread: () => void;
  unreadReq: number;
  // send the reading not yet saved (before a sign-off: the server counts only saved lines)
  flushSeen: () => Promise<void>;
  // the "Whole game" toggle (ICC only): rows hidden behind requirements open up to be read
  wholeGame?: { on: boolean; toggle: () => void };
  glossary: GlossaryEntry[];
  // from 'list': opened from the lines list (then pointed at in the game)
  openUnit: (u: string | null, from?: 'list') => void;
  // lines in the order the list shows them now (filter + search), for prev / next
  listOrder: () => string[];
  setListOrder: (us: string[]) => void;
  // lines whose card or row is rendered in the game now (null: the shim
  // doesn't tell), and the lines on the game screen, top to bottom
  present: Set<string> | null;
  view: string[];
  // the header's Follow toggle is on; the shim's cards / rows → their field keys (targetsVer
  // bumps when that changes); onGamePos gets the positions streamed while the game scrolls, every
  // frame, without re-rendering the desk
  follow: boolean;
  gameTargets: () => Record<string, string[]>;
  targetsVer: number;
  onGamePos: (fn: (h: number, t: (string | number)[]) => void) => () => void;
  // a click in the game while playing – the best line there and all lines of that card
  found: { u?: string; card: string[]; n: number } | null;
  // unfold this line in the list (a pick in the game)
  inlineReq: { u: string; n: number } | null;
  // point at the line in the game, or tell that it is not on the game page now
  pointAt: (u: string) => void;
  // game picture under the last pick of this line ('' = none / inline image)
  pickedImage: (u: string) => string;
  // accepted picture decisions by container (r.X/o.Y[/aN]); setImageFix → server, then the game
  imageFixes: Record<string, ImageFix>;
  setImageFix: (f: { target: string; src?: string; remove?: boolean; cut?: boolean; undo?: boolean; note?: string; comment?: string }) => Promise<void>;
  // "keep as is": the line needs no translation and stops counting as untranslated – an accepted
  // suggestion of the original itself (voted like any fix), or an older direct mark (trusted+)
  kept: (u: string) => boolean;
  setKeep: (u: string, on: boolean) => Promise<void>;
  showInGame: (u: string) => void;
  refresh: () => void;
  // bumped whenever the feed brought something new (panels refetch their lists)
  feedTick: number;
  toast: (msg: string, severity?: 'success' | 'error' | 'info') => void;
  // on a phone a line opens in the bottom sheet, from the list as from the game
  openSheet?: (u: string) => void;
}

export const DeskContext = createContext<Desk | null>(null);

export function useDesk(): Desk {
  const d = useContext(DeskContext);
  if (!d) throw new Error('useDesk outside TranslateDesk');
  return d;
}

// Where the desk lives (/translate); its pages build links from it.
export const DeskPathContext = createContext('/translate');
