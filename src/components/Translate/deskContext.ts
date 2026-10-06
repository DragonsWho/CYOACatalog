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
  glossary: GlossaryEntry[];
  openUnit: (u: string | null) => void;
  // game picture under the last pick of this line ('' = none / inline image)
  pickedImage: (u: string) => string;
  // accepted picture decisions by container (r.X/o.Y[/aN]); setImageFix → server, then the game
  imageFixes: Record<string, ImageFix>;
  setImageFix: (f: { target: string; src?: string; remove?: boolean; cut?: boolean; undo?: boolean; note?: string; comment?: string }) => Promise<void>;
  showInGame: (u: string) => void;
  refresh: () => void;
  // bumped whenever the feed brought something new (panels refetch their lists)
  feedTick: number;
  toast: (msg: string, severity?: 'success' | 'error' | 'info') => void;
}

export const DeskContext = createContext<Desk | null>(null);

export function useDesk(): Desk {
  const d = useContext(DeskContext);
  if (!d) throw new Error('useDesk outside TranslateDesk');
  return d;
}
