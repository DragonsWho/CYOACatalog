// UI lab switches for the translation desk (/translate-lab): variants still being tried. Outside the
// lab the set is empty, so they stay off on the site. Shipped variants live in the desk itself.

import { createContext, useContext } from 'react';

// mKbDebug: the phone sheet's keyboard numbers.
// relSim: the lab shows its projects as released (sandbox only).
// picFix: trusted+ replace a picture by hand (line menu, "text in picture" reports); open picture reports
// show as "not ready for release" next to Publish.
export type LabFlag = 'mKbDebug' | 'relSim' | 'picFix';

export const LabContext = createContext<ReadonlySet<LabFlag>>(new Set());

// const lab = useLab(); lab('mKbDebug') → is the variant on
export function useLab(): (f: LabFlag) => boolean {
  const s = useContext(LabContext);
  return (f) => s.has(f);
}

// Where the desk lives: /translate on the site, /translate-lab in the lab (links stay inside).
export const DeskPathContext = createContext('/translate');

// Sign-in from the desk's guest banner; the lab switches its role instead of opening the dialog.
export const DeskSignInContext = createContext<(() => void) | null>(null);
