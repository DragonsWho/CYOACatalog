// Per-device viewer prefs (localStorage, like chatPrefs): phones differ in where thumbs reach, which
// edge the OS steals for "back", and what a reader finds annoying — so every floating control and
// gesture is a setting, not a constant. One useSyncExternalStore store: the dock, tracker, gesture
// hook and settings sheet live in different branches.

import { useSyncExternalStore } from 'react';

// Gesture on the page that opens the tracker. 'swipeRight' mirrors chat's right-to-left swipe (chat
// ignores edge starts; we do too, so Android's edge "back" stays the OS's).
export type TrackerGesture = 'swipeRight' | 'doubleTap' | 'longPress' | 'twoFingerTap' | 'none';
export type DockSide = 'right' | 'left' | 'center';
export type DockSize = 'compact' | 'normal' | 'large';
// sheet = bottom sheet over the lower part of the page; side = panel along the dock side;
// float = draggable window (desktop default).
export type TrackerLayout = 'sheet' | 'side' | 'float';

export interface ViewerPrefs {
  gesture: TrackerGesture;
  dockSide: DockSide;
  dockSize: DockSize;
  // Slide the dock away while scrolling down, back on scroll up.
  dockAutoHide: boolean;
  // Dock fully hidden; a thin edge tab (and the gesture) remain.
  dockHidden: boolean;
  trackerLayout: TrackerLayout | 'auto';
  // Sheet height as a fraction of the viewport (dragged by the handle, remembered).
  sheetH: number;
  haptics: boolean;
  // Marking an option spends the price found next to it from the tracker.
  pickApply: boolean;
  // Float window geometry (desktop).
  float: { x: number; y: number; w: number; h: number } | null;
}

const KEY = 'sv3.prefs';

export const DEFAULT_PREFS: ViewerPrefs = {
  gesture: 'swipeRight',
  dockSide: 'right',
  dockSize: 'normal',
  dockAutoHide: true,
  dockHidden: false,
  trackerLayout: 'auto',
  sheetH: 0.42,
  haptics: true,
  pickApply: true,
  float: null,
};

const GESTURES: TrackerGesture[] = ['swipeRight', 'doubleTap', 'longPress', 'twoFingerTap', 'none'];
const SIDES: DockSide[] = ['right', 'left', 'center'];
const SIZES: DockSize[] = ['compact', 'normal', 'large'];
const LAYOUTS: (TrackerLayout | 'auto')[] = ['auto', 'sheet', 'side', 'float'];

function pick<T>(v: unknown, allowed: T[], dflt: T): T {
  return allowed.includes(v as T) ? (v as T) : dflt;
}

function load(): ViewerPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}') as Partial<ViewerPrefs>;
    const f = raw.float;
    return {
      gesture: pick(raw.gesture, GESTURES, DEFAULT_PREFS.gesture),
      dockSide: pick(raw.dockSide, SIDES, DEFAULT_PREFS.dockSide),
      dockSize: pick(raw.dockSize, SIZES, DEFAULT_PREFS.dockSize),
      dockAutoHide: raw.dockAutoHide !== false,
      dockHidden: raw.dockHidden === true,
      trackerLayout: pick(raw.trackerLayout, LAYOUTS, DEFAULT_PREFS.trackerLayout),
      sheetH: typeof raw.sheetH === 'number' ? Math.min(0.9, Math.max(0.25, raw.sheetH)) : DEFAULT_PREFS.sheetH,
      haptics: raw.haptics !== false,
      pickApply: raw.pickApply !== false,
      float: f && [f.x, f.y, f.w, f.h].every((n) => typeof n === 'number') ? f : null,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

let prefs: ViewerPrefs = load();
const subs = new Set<() => void>();

export function setPref<K extends keyof ViewerPrefs>(k: K, v: ViewerPrefs[K]) {
  if (prefs[k] === v) return;
  prefs = { ...prefs, [k]: v };
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* private mode */ }
  subs.forEach((f) => f());
}

export function resetPrefs() {
  prefs = { ...DEFAULT_PREFS };
  try { localStorage.removeItem(KEY); } catch { /* private mode */ }
  subs.forEach((f) => f());
}

export function useViewerPrefs(): ViewerPrefs {
  return useSyncExternalStore(
    (f) => { subs.add(f); return () => subs.delete(f); },
    () => prefs,
    () => prefs,
  );
}

export function buzz(ms: number | number[] = 12) {
  if (!prefs.haptics) return;
  try { navigator.vibrate?.(ms); } catch { /* unsupported */ }
}

export const GESTURE_LABEL: Record<TrackerGesture, string> = {
  swipeRight: 'Swipe left → right',
  doubleTap: 'Double-tap the page',
  longPress: 'Long-press the page',
  twoFingerTap: 'Two-finger tap',
  none: 'Button only',
};

export const GESTURE_HINT: Record<TrackerGesture, string> = {
  swipeRight: 'Mirror of the chat swipe. Starts away from the screen edge, so the system "back" gesture is not affected.',
  doubleTap: 'Turns off double-tap zoom on the pages (pinch zoom still works).',
  longPress: 'Turns off text selection and "save image" on long-press.',
  twoFingerTap: 'Hard to trigger by accident; needs two hands on big phones.',
  none: 'Open it from the dock only.',
};
