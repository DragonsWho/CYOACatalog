// Shared card layout ("beta layout"): which box a tap marks as one choice. Players read the baked
// file (manifest.layout, static_layout.go); the editor talks to /api/static/<key>/layout and saves
// page by page with an optimistic lock (base rev). No server route (or not logged in) → the fixes
// stay on this device (localStorage) and still drive this reader's taps.

import { useCallback, useEffect, useRef, useState } from 'react';
import { authedFetch } from '../../pocketbase/pocketbase';
import { bundleBase, fetchBundleJson } from '../StaticViewer/bundle';
import type { PxBox } from './layoutPixels';

export type { PxBox };
// page → boxes; null = back to the auto layout
export type LayoutPages = Record<number, PxBox[] | null>;
export interface LayoutMeta { status: 'beta' | 'final'; ok: number; need: number; mine: boolean }
export type SaveState = 'idle' | 'saving' | 'saved' | 'conflict' | 'final' | 'login' | 'error';

interface LayoutFile { v: number; status: 'beta' | 'final'; ok: number; need: number; pages: Record<string, PxBox[]> }
interface ServerPage { rev: string; boxes: PxBox[] | null; by?: string; at: string }
interface ServerState { status: 'beta' | 'final'; ok: number; need: number; mine: boolean; edits: number; pages: Record<string, ServerPage> }

const SAVE_DELAY = 1200;
const lsKey = (k: string) => `sv4.layout.${k}`;

function readLocal(key: string): LayoutPages {
  try {
    const v = JSON.parse(localStorage.getItem(lsKey(key)) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
}

function writeLocal(key: string, pages: LayoutPages) {
  try { localStorage.setItem(lsKey(key), JSON.stringify(pages)); } catch { /* private mode: session only */ }
}

const pagesOf = (o: Record<string, PxBox[] | null>): LayoutPages =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [Number(k), v]));

export function useLayout(bundleKey: string, layoutFile: string | null | undefined, editing: boolean, loggedIn: boolean) {
  const [baked, setBaked] = useState<LayoutPages>({});
  const [meta, setMeta] = useState<LayoutMeta | null>(null);
  // the session's view: overrides baked; local drafts of this device are folded in
  const [over, setOver] = useState<LayoutPages>(() => readLocal(bundleKey));
  const overRef = useRef(over);
  overRef.current = over;
  const [mode, setMode] = useState<'shared' | 'local' | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [save, setSave] = useState<SaveState>('idle');
  const [undoDepth, setUndoDepth] = useState(0);
  const revs = useRef<Record<number, string>>({});
  const auto = useRef<Record<number, PxBox[]>>({});
  const undoStack = useRef<{ page: number; had: boolean; prev: PxBox[] | null }[]>([]);
  const timers = useRef<Record<number, number>>({});
  const inflight = useRef<Record<number, boolean>>({});
  const dirty = useRef<Set<number>>(new Set());
  const previousLogin = useRef(loggedIn);

  // Signing in from the workshop must upgrade device drafts to shared editing.
  useEffect(() => {
    if (previousLogin.current !== loggedIn) {
      const drafts = readLocal(bundleKey);
      if (modeRef.current === 'local') Object.assign(drafts, overRef.current);
      else {
        const pending = new Set([...Object.keys(timers.current), ...Object.keys(inflight.current).filter((p) => inflight.current[Number(p)]), ...Array.from(dirty.current, String)]);
        for (const p of pending) drafts[Number(p)] = overRef.current[Number(p)] ?? null;
      }
      writeLocal(bundleKey, drafts);
      for (const timer of Object.values(timers.current)) window.clearTimeout(timer);
      timers.current = {};
      setMode(null);
      setSave('idle');
      setMeta(null);
    }
    previousLogin.current = loggedIn;
  }, [loggedIn, bundleKey]);

  useEffect(() => {
    if (!layoutFile) { setBaked({}); return undefined; }
    let off = false;
    fetchBundleJson<LayoutFile>(bundleKey, layoutFile).then((f) => {
      if (off || !f?.pages) return;
      setBaked(pagesOf(f.pages));
      setMeta((m) => m ?? { status: f.status, ok: f.ok, need: f.need, mine: false });
    }).catch(() => {});
    return () => { off = true; };
  }, [bundleKey, layoutFile]);

  // entering the editor: the live server state (with revs), or this device's drafts
  useEffect(() => {
    if (!editing || mode) return undefined;
    let off = false;
    (async () => {
      if (loggedIn) {
        try {
          const r = await authedFetch(`${bundleBase(bundleKey)}/layout`, { cache: 'no-store' });
          if (r.ok) {
            const s: ServerState = await r.json();
            if (off) return;
            const pages: LayoutPages = {};
            for (const [k, p] of Object.entries(s.pages)) { pages[Number(k)] = p.boxes; revs.current[Number(k)] = p.rev; }
            // drafts saved here while offline/logged out are kept, the next change pushes them
            setOver({ ...pages, ...readLocal(bundleKey) });
            setMeta({ status: s.status, ok: s.ok, need: s.need, mine: s.mine });
            setMode('shared');
            return;
          }
        } catch { /* fall through to local */ }
      }
      if (!off) { setMode('local'); setSave(loggedIn ? 'idle' : 'login'); }
    })();
    return () => { off = true; };
  }, [editing, mode, loggedIn, bundleKey]);

  // Boxes a page shows: session override → baked → (null: the page's own auto cards)
  const boxesFor = useCallback((page: number): PxBox[] | null => {
    if (page in over) return over[page] ?? null;
    return baked[page] ?? null;
  }, [over, baked]);

  const current = useCallback((page: number): PxBox[] => {
    const o = overRef.current;
    if (page in o && o[page]) return o[page] as PxBox[];
    if (!(page in o) && baked[page]) return baked[page];
    return auto.current[page] ?? [];
  }, [baked]);

  const reportAuto = useCallback((page: number, boxes: PxBox[]) => { auto.current[page] = boxes; }, []);

  const pushSave = useCallback(async (page: number) => {
    if (inflight.current[page]) { dirty.current.add(page); return; }
    const boxes = page in overRef.current ? overRef.current[page] : null;
    if (modeRef.current !== 'shared') {
      const local = readLocal(bundleKey);
      local[page] = boxes ?? null;
      writeLocal(bundleKey, local);
      setSave(modeRef.current === 'local' && !loggedIn ? 'login' : 'saved');
      return;
    }
    inflight.current[page] = true;
    setSave('saving');
    try {
      const r = await authedFetch(`${bundleBase(bundleKey)}/layout`, {
        method: 'POST', body: JSON.stringify({ page, boxes, base: revs.current[page] ?? '' }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok) {
        revs.current[page] = j.rev;
        if (j.state) setMeta({ status: j.state.status, ok: j.state.ok, need: j.state.need, mine: j.state.mine });
        // pushed: the device draft for this page is no longer needed
        const local = readLocal(bundleKey);
        if (page in local) { delete local[page]; writeLocal(bundleKey, local); }
        setSave('saved');
      } else if (r.status === 409) {
        // someone saved this page meanwhile: show theirs, my change for it is dropped
        const cur: ServerPage | null = j.current ?? null;
        revs.current[page] = cur?.rev ?? '';
        setOver((o) => ({ ...o, [page]: cur?.boxes ?? null }));
        undoStack.current = undoStack.current.filter((u) => u.page !== page);
        setUndoDepth(undoStack.current.length);
        dirty.current.delete(page);
        setSave('conflict');
      } else if (r.status === 423) {
        setSave('final');
      } else if (r.status === 401) {
        setSave('login');
      } else {
        setSave('error');
      }
    } catch {
      setSave('error');
    } finally {
      inflight.current[page] = false;
      if (dirty.current.delete(page)) void pushSave(page);
    }
  }, [bundleKey, loggedIn]);

  const schedule = useCallback((page: number) => {
    window.clearTimeout(timers.current[page]);
    timers.current[page] = window.setTimeout(() => { delete timers.current[page]; void pushSave(page); }, SAVE_DELAY);
    setSave((s) => (s === 'login' ? s : 'saving'));
  }, [pushSave]);

  const flush = useCallback(() => {
    for (const k of Object.keys(timers.current)) {
      const page = Number(k);
      window.clearTimeout(timers.current[page]);
      delete timers.current[page];
      void pushSave(page);
    }
  }, [pushSave]);

  // undo: false while dragging (one snapshot per gesture, taken at its start)
  const change = useCallback((page: number, next: PxBox[] | null, undo = true) => {
    if (undo) {
      const o = overRef.current;
      undoStack.current.push({ page, had: page in o, prev: page in o ? o[page] : null });
      if (undoStack.current.length > 100) undoStack.current.shift();
      setUndoDepth(undoStack.current.length);
    }
    setOver((o) => { const n = { ...o, [page]: next }; overRef.current = n; return n; });
    schedule(page);
  }, [schedule]);

  const snapshot = useCallback((page: number) => {
    const o = overRef.current;
    undoStack.current.push({ page, had: page in o, prev: page in o ? o[page] : null });
    setUndoDepth(undoStack.current.length);
  }, []);

  const undo = useCallback((): number | null => {
    const u = undoStack.current.pop();
    setUndoDepth(undoStack.current.length);
    if (!u) return null;
    setOver((o) => {
      const n = { ...o };
      if (u.had) n[u.page] = u.prev;
      else if (baked[u.page]) n[u.page] = baked[u.page];
      else n[u.page] = null;
      overRef.current = n;
      return n;
    });
    schedule(u.page);
    return u.page;
  }, [baked, schedule]);

  const approve = useCallback(async () => {
    if (modeRef.current !== 'shared') return false;
    flush();
    const r = await authedFetch(`${bundleBase(bundleKey)}/layout/ok`, { method: 'POST' }).catch(() => null);
    if (!r?.ok) return false;
    const s: ServerState = await r.json();
    setMeta({ status: s.status, ok: s.ok, need: s.need, mine: s.mine });
    return true;
  }, [bundleKey, flush]);

  // leaving the editor: push what is pending, next entry re-reads the server
  useEffect(() => {
    if (editing) return;
    flush();
    setMode(null);
  }, [editing, flush]);

  return { boxesFor, current, reportAuto, change, snapshot, undo, undoDepth, flush, approve, meta, mode, save, setSave };
}

export type LayoutApi = ReturnType<typeof useLayout>;
