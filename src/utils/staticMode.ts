// Static mode: a static game played the old way – no card taps, no notebook; the classic CYOA Calc (counters, dice,
// notes) instead. For players who prefer to read the pictures and count by hand. Per browser, for every game.
// The rest of the new page stays (exact-size pages, the text layer, translations): only the notebook and the card
// layer step aside. Switched from the notebook's ⚙ menu and back from the classic calculator's head.

import { useSyncExternalStore } from 'react';

const KEY = 'cafe.static'; // '1' = static mode on
const subs = new Set<() => void>();
const read = (): boolean => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
let on = typeof window !== 'undefined' ? read() : false;

export function setStaticMode(v: boolean) {
  try { if (v) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY); } catch { /* storage off: this tab only */ }
  on = v;
  subs.forEach((f) => f());
}

export function useStaticMode(): boolean {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => on, () => false);
}
