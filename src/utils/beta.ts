// The live site's beta for testers: cyoa.cafe/?beta=1 (any page) turns it on in this browser, ?beta=0 off; the
// parameter leaves the address at once. Static game pages then carry the new notebook (Notebook/v2) with the chapter
// bar and exact-size pages instead of the old CYOA Calc. Imported by App, so the parameter works on any page.

import { useSyncExternalStore } from 'react';

const KEY = 'cafe.beta';
const subs = new Set<() => void>();
const read = (): boolean => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
let on = typeof window !== 'undefined' ? read() : false;

export function setBeta(v: boolean) {
  try { if (v) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY); } catch { /* storage off: this tab only */ }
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
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => on, () => false);
}
