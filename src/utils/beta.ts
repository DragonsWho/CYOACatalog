// The new static game page (released to everyone 2026-11-25): the notebook (Notebook/v2) with the chapter bar,
// exact-size pages and the card markup instead of the old CYOA Calc. It was a testers' beta (?beta=1); now it is
// on for everyone. A hidden way back stays for a broken game: ?beta=0 turns it off in this browser, ?beta=1 on
// again (the parameter leaves the address at once). Imported by App, so the parameter works on any page.

import { useSyncExternalStore } from 'react';

const KEY = 'cafe.beta'; // '0' = this browser opted out; anything else (or nothing) = on
const subs = new Set<() => void>();
const read = (): boolean => { try { return localStorage.getItem(KEY) !== '0'; } catch { return true; } };
let on = typeof window !== 'undefined' ? read() : true;

export function setBeta(v: boolean) {
  try { if (v) localStorage.removeItem(KEY); else localStorage.setItem(KEY, '0'); } catch { /* storage off: this tab only */ }
  on = v;
  subs.forEach((f) => f());
}

if (typeof window !== 'undefined') {
  try {
    const u = new URL(window.location.href);
    const v = u.searchParams.get('beta');
    if (v === '1' || v === '0') {
      setBeta(v === '1');
      u.searchParams.delete('beta');
      window.history.replaceState(window.history.state, '', u.pathname + u.search + u.hash);
    }
  } catch { /* no URL API */ }
}

export const isBeta = () => on;
export function useBeta(): boolean {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => on, () => true);
}
