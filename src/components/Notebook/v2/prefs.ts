// Notebook prefs shared by the notebook and the page around it (the game page must know to give the
// PC column room, or to show "turn the calculator on" in the game's description). Per browser.

import { useSyncExternalStore } from 'react';

export type NbDock = 'tl' | 'tc' | 'tr' | 'bl' | 'bc' | 'br';

// The PC window (lab: pcWindow). Each side is either held at a distance from that screen edge (0 = stuck
// to it) or free (null). Both sides of an axis held = stretched along it (w / h then only remember the size
// it goes back to). t = 0 is stuck under the site header – it follows the header when that scrolls away;
// a free top is px from the top of the screen (pushed down only while the header would cover it).
// bar: lab winBar – the window pulled down to its points alone (no input line)
export interface NbWin { l: number | null; r: number | null; t: number | null; b: number | null; w: number; h: number; bar?: boolean }

export interface NbPrefs {
  off: boolean;               // the player hid the calculator: only the game description's button brings it back
  side: 'left' | 'right';     // PC column side
  folded: boolean;            // PC column folded into a floating bar at the bottom
  dock: NbDock;               // where that bar sticks: a corner or the middle of the top / bottom edge
  win: NbWin;                 // the PC window: place and size
  foldPts: boolean;           // the PC window's points folded into the head's totals (lab ptsFold)
  hideNotes: boolean;         // the build hides the "!" notes – the Notes button over it (lab buildNotes)
}

const KEY = 'nb2.prefs';
export const WIN_DEF: NbWin = { l: 16, r: null, t: null, b: 16, w: 380, h: 520 };
const DEF: NbPrefs = { off: false, side: 'left', folded: false, dock: 'bc', win: WIN_DEF, foldPts: false, hideNotes: false };

const edge = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : null);
function winOf(v: unknown): NbWin {
  if (!v || typeof v !== 'object') return WIN_DEF;
  const o = v as Record<string, unknown>;
  const w: NbWin = { l: edge(o.l), r: edge(o.r), t: edge(o.t), b: edge(o.b), w: Number(o.w) || WIN_DEF.w, h: Number(o.h) || WIN_DEF.h, ...(o.bar === true ? { bar: true } : {}) };
  if (w.l == null && w.r == null) w.l = WIN_DEF.l;
  if (w.t == null && w.b == null) w.b = WIN_DEF.b;
  return w;
}

function load(): NbPrefs {
  try {
    const v = { ...DEF, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
    if (!['tl', 'tc', 'tr', 'bl', 'bc', 'br'].includes(v.dock)) v.dock = DEF.dock; // older lab builds kept left/center/right
    v.win = winOf(v.win);
    return v;
  } catch { return DEF; }
}
// after the helpers above: load() runs at module start
let cur: NbPrefs = load();
const subs = new Set<() => void>();

export function setNbPrefs(p: Partial<NbPrefs>) {
  cur = { ...cur, ...p };
  try { localStorage.setItem(KEY, JSON.stringify(cur)); } catch { /* storage off */ }
  subs.forEach((f) => f());
}

export function useNbPrefs(): NbPrefs {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => cur, () => DEF);
}

// the window stands along the whole height of the left / right edge: a column the page may make room for
export function winColumn(w: NbWin): 'left' | 'right' | null {
  if (w.t !== 0 || w.b !== 0) return null;
  if (w.l === 0 && w.r == null) return 'left';
  if (w.r === 0 && w.l == null) return 'right';
  return null;
}

export const PC_W = 360;      // the column
export const PC_FLOAT_H = 150; // room the floating bar may cover at the page's bottom
