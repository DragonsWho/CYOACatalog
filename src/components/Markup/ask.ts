// The thin wire between the markup (a lazy, lab-only chunk) and code that must not pull it in: the reading strip
// and the notebook ask it to do things and read two facts back – is a marked game on screen, and in which mode.

import { useSyncExternalStore } from 'react';

export type MkAsk = 'prefs' | 'edits' | 'markup' | 'play' | 'toggle';
const EV = 'mk:ask';

export const mkAsk = (what: MkAsk) => { window.dispatchEvent(new CustomEvent<MkAsk>(EV, { detail: what })); };
export function onMkAsk(f: (what: MkAsk) => void): () => void {
  const h = (e: Event) => f((e as CustomEvent<MkAsk>).detail);
  window.addEventListener(EV, h);
  return () => window.removeEventListener(EV, h);
}

export interface MkSignal { live: boolean; mode: 'play' | 'markup' }
let sig: MkSignal = { live: false, mode: 'play' };
const subs = new Set<() => void>();
export function mkSignal(p: Partial<MkSignal>) {
  const next = { ...sig, ...p };
  if (next.live === sig.live && next.mode === sig.mode) return;
  sig = next;
  subs.forEach((f) => f());
}
export function useMkSignal(): MkSignal {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => sig, () => sig);
}
