// Tracker state (points, choice marks, dice, notes) and the pure helpers behind it. Storage key and
// the {counters, notes} shape are the old CyoaCompanionDrawer's (`cyoa_save_<gameId>`), so a
// reader's saved points survive the switch in both directions; extra fields are ignored by it.
// Counters and picks change together (a pick spends points), so they are one undoable value.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Cost, Pick, rowFor } from './picks';

export interface Counter { id: number; name: string; value: number }
export interface Roll { f: string; total: number; parts: number[]; mod: number; at: number }
interface Data { counters: Counter[]; picks: Pick[] }
interface Saved extends Data { notes: string; rolls?: Roll[]; formula?: string }

const UNDO_MAX = 40;
const round2 = (v: number) => Math.round(v * 100) / 100;

function storageKey(k: string) { return `cyoa_save_${k}`; }

function read(k: string): Saved | null {
  try {
    const raw = localStorage.getItem(storageKey(k));
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<Saved>;
    return {
      counters: Array.isArray(p.counters)
        ? p.counters.filter((c) => c && typeof c.value === 'number' && Number.isFinite(c.value))
          .map((c, i) => ({ id: typeof c.id === 'number' ? c.id : Date.now() + i, name: typeof c.name === 'string' ? c.name : 'Points', value: c.value }))
        : [],
      picks: Array.isArray(p.picks) ? p.picks.filter((x) => x && Array.isArray(x.b) && x.b.length === 4 && typeof x.page === 'number') : [],
      notes: typeof p.notes === 'string' ? p.notes : '',
      rolls: Array.isArray(p.rolls)
        ? p.rolls.filter((r) => r && Array.isArray(r.parts) && typeof r.total === 'number' && typeof r.f === 'string').slice(0, 30)
        : [],
      formula: typeof p.formula === 'string' ? p.formula : undefined,
    };
  } catch {
    return null;
  }
}

let seq = 0;
const newId = () => `${Date.now().toString(36)}${(seq++).toString(36)}`;

// key null = not known yet (manifest loading): nothing is read or written.
export function useTrackerState(key: string | null) {
  const [data, setData] = useState<Data>({ counters: [], picks: [] });
  const [notes, setNotes] = useState('');
  const [rolls, setRolls] = useState<Roll[]>([]);
  const [formula, setFormula] = useState('d20');
  const [saveError, setSaveError] = useState(false);
  const [undoDepth, setUndoDepth] = useState(0);
  // The ref is the source of truth between renders: hold-to-repeat fires faster than React
  // re-renders, and every step must build on the previous one.
  const dataRef = useRef(data);
  const undo = useRef<Data[]>([]);
  const lastPush = useRef(0);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  // the render that only shows what was just read is not a change: an untouched game writes nothing
  const freshLoad = useRef(false);

  useEffect(() => {
    if (!key) return;
    const s = read(key);
    const d = { counters: s?.counters.length ? s.counters : [{ id: Date.now(), name: 'Points', value: 0 }], picks: s?.picks ?? [] };
    dataRef.current = d;
    setData(d);
    setNotes(s?.notes ?? '');
    setRolls(s?.rolls ?? []);
    setFormula(s?.formula ?? 'd20');
    undo.current = [];
    setUndoDepth(0);
    setLoadedKey(key);
    freshLoad.current = true;
  }, [key]);

  // coalesce = a key ("row:<id>", "name:<id>", "pick:<id>"): repeats of the SAME action within
  // 900 ms are one undo step; +1 on row A then +1 on row B are two.
  const lastKey = useRef<string | null>(null);
  const commit = useCallback((next: Data, coalesce: string | false = false) => {
    const prev = dataRef.current;
    if (next === prev) return;
    const now = Date.now();
    const same = !!coalesce && coalesce === lastKey.current && now - lastPush.current < 900;
    lastKey.current = coalesce || null;
    if (!same) {
      undo.current.push(prev);
      if (undo.current.length > UNDO_MAX) undo.current.shift();
    }
    lastPush.current = now;
    dataRef.current = next;
    setData(next);
    setUndoDepth(undo.current.length);
  }, []);

  const setCounters = useCallback((fn: (c: Counter[]) => Counter[], coalesce: string | false = false) => {
    const p = dataRef.current;
    const c = fn(p.counters);
    if (c !== p.counters) commit({ ...p, counters: c }, coalesce);
  }, [commit]);

  const undoLast = useCallback(() => {
    const prev = undo.current.pop();
    if (prev) { dataRef.current = prev; setData(prev); }
    lastKey.current = null; // the next step must get its own undo entry, not merge into the undone one
    setUndoDepth(undo.current.length);
  }, []);

  // A pick spends its price from the matching row (when known and `apply`); removing refunds it.
  const addPick = useCallback((page: number, b: Pick['b'], label: string, cost: Cost | null, apply: boolean) => {
    const p = dataRef.current;
    const row = apply && cost && cost.delta ? rowFor(p.counters, cost.unit) : undefined;
    const pick: Pick = { id: newId(), page, b, label, delta: cost?.delta ?? null, unit: cost?.unit ?? null, counterId: row?.id ?? null };
    const counters = row ? p.counters.map((c) => (c.id === row.id ? { ...c, value: round2(c.value + (pick.delta ?? 0)) } : c)) : p.counters;
    commit({ counters, picks: [...p.picks, pick] });
    return { pick, row };
  }, [commit]);

  // Start a row for a pick's own currency ("Agency") and charge the pick to it.
  const trackUnit = useCallback((id: string) => {
    const p = dataRef.current;
    const pick = p.picks.find((x) => x.id === id);
    if (!pick || !pick.unit || pick.counterId !== null || !pick.delta) return null;
    const name = pick.unit.replace(/^./, (c) => c.toUpperCase()).slice(0, 40);
    const existing = rowFor(p.counters, pick.unit);
    const row = existing ?? { id: Math.max(0, ...p.counters.map((c) => c.id)) + 1, name, value: 0 };
    const counters = existing
      ? p.counters.map((c) => (c.id === row.id ? { ...c, value: round2(c.value + (pick.delta ?? 0)) } : c))
      : [...p.counters, { ...row, value: round2(pick.delta) }];
    commit({ counters, picks: p.picks.map((x) => (x.id === id ? { ...x, counterId: row.id } : x)) });
    return { name: row.name, value: round2(row.value + pick.delta) };
  }, [commit]);

  const removePick = useCallback((id: string) => {
    const p = dataRef.current;
    const pick = p.picks.find((x) => x.id === id);
    if (!pick) return;
    const counters = pick.counterId !== null && pick.delta
      ? p.counters.map((c) => (c.id === pick.counterId ? { ...c, value: round2(c.value - (pick.delta ?? 0)) } : c))
      : p.counters;
    commit({ counters, picks: p.picks.filter((x) => x.id !== id) });
  }, [commit]);

  // Edit label/price; a changed price re-settles the difference on the row it was charged to
  // (or charges the first matching row now, if it was free before).
  const updatePick = useCallback((id: string, patch: { label?: string; delta?: number | null }, coalesce: string | false = false, apply = true) => {
    const p = dataRef.current;
    const old = p.picks.find((x) => x.id === id);
    if (!old) return;
    const next: Pick = { ...old, ...patch };
    let counters = p.counters;
    if ('delta' in patch && (patch.delta ?? 0) !== (old.delta ?? 0)) {
      const rowId = old.counterId ?? (apply ? rowFor(p.counters, old.unit)?.id ?? null : null);
      const diff = (patch.delta ?? 0) - (old.counterId !== null ? old.delta ?? 0 : 0);
      if (rowId !== null) counters = p.counters.map((c) => (c.id === rowId ? { ...c, value: round2(c.value + diff) } : c));
      next.counterId = rowId;
    }
    commit({ counters, picks: p.picks.map((x) => (x.id === id ? next : x)) }, coalesce);
  }, [commit]);

  const clearPicks = useCallback((refund: boolean) => {
    const p = dataRef.current;
    let counters = p.counters;
    if (refund) {
      for (const k of p.picks) {
        if (k.counterId !== null && k.delta) counters = counters.map((c) => (c.id === k.counterId ? { ...c, value: round2(c.value - (k.delta ?? 0)) } : c));
      }
    }
    commit({ counters, picks: [] });
  }, [commit]);

  // Debounced save; flushed on hide/unload so a quick close never loses the last tap.
  const pending = useRef<number | undefined>(undefined);
  // Tagged with the key the data belongs to: during a key switch the old game's last edits are
  // still flushed under the old key, never under the new one.
  const latest = useRef<{ k: string; v: Saved } | null>(null);
  latest.current = loadedKey ? { k: loadedKey, v: { ...data, notes, rolls, formula } } : null;
  const flush = useCallback(() => {
    window.clearTimeout(pending.current);
    pending.current = undefined;
    const l = latest.current;
    if (!l) return;
    try {
      localStorage.setItem(storageKey(l.k), JSON.stringify(l.v));
      setSaveError(false);
    } catch {
      setSaveError(true);
    }
  }, []);
  useEffect(() => {
    if (loadedKey !== key) return;
    if (freshLoad.current) { freshLoad.current = false; return; }
    window.clearTimeout(pending.current);
    pending.current = window.setTimeout(flush, 400);
  }, [data, notes, rolls, formula, key, loadedKey, flush]);
  useEffect(() => {
    const on = () => { if (pending.current !== undefined) flush(); };
    window.addEventListener('pagehide', on);
    document.addEventListener('visibilitychange', on);
    return () => { on(); window.removeEventListener('pagehide', on); document.removeEventListener('visibilitychange', on); };
  }, [flush]);

  return {
    counters: data.counters, picks: data.picks, setCounters, undoLast, undoDepth, addPick, removePick, updatePick, trackUnit, clearPicks,
    notes, setNotes, rolls, setRolls, formula, setFormula, saveError,
  };
}

export type TrackerState = ReturnType<typeof useTrackerState>;

// ---- arithmetic: "120-35+10", "*2", "(3+4)*5". No eval. ----

export function evalExpr(src: string): number | null {
  const s = src.replace(/\s+/g, '').replace(/[×x]/g, '*').replace(/÷/g, '/').replace(/(\d),(\d{3})(?!\d)/g, '$1$2').replace(/,/g, '.').replace(/[−–—]/g, '-');
  let i = 0;
  const peek = () => s[i];
  const num = (): number | null => {
    if (peek() === '(') {
      i++;
      const v = sum();
      if (peek() !== ')') return null;
      i++;
      return v;
    }
    if (peek() === '-' || peek() === '+') {
      const neg = s[i++] === '-';
      const v = num();
      return v === null ? null : neg ? -v : v;
    }
    const m = /^\d+(\.\d+)?|^\.\d+/.exec(s.slice(i));
    if (!m) return null;
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const prod = (): number | null => {
    let v = num();
    while (v !== null && (peek() === '*' || peek() === '/')) {
      const op = s[i++];
      const r = num();
      if (r === null) return null;
      v = op === '*' ? v * r : r === 0 ? null : v / r;
    }
    return v;
  };
  const sum = (): number | null => {
    let v = prod();
    while (v !== null && (peek() === '+' || peek() === '-')) {
      const op = s[i++];
      const r = prod();
      if (r === null) return null;
      v = op === '+' ? v + r : v - r;
    }
    return v;
  };
  if (!s) return null;
  const v = sum();
  if (v === null || i !== s.length) return null;
  const r = Math.round(v * 100) / 100;
  return Number.isFinite(r) && Math.abs(r) <= 1e12 ? r : null;
}

// Input that starts with an operator is relative to the current value ("-35" spends 35 points);
// anything else is the new value.
export function applyEntry(current: number, entry: string): number | null {
  const e = entry.trim().replace(/^[−–—]/, '-');
  if (!e) return null;
  if (/^[+\-*/×x÷]/.test(e)) return evalExpr(`(${current.toFixed(2)})${e}`);
  return evalExpr(e);
}

// ---- dice: "d20", "20", "4d6+2", "2d10-1", "d%" ----

export function parseDice(raw: string): { count: number; sides: number; mod: number } | null {
  const s = raw.trim().toLowerCase().replace(/\s+/g, '').replace('d%', 'd100').replace(/[−–—]/g, '-');
  const full = /^(\d*)d(\d+)([+-]\d+)?$/.exec(s);
  if (full) {
    return {
      count: Math.max(1, Math.min(100, full[1] ? parseInt(full[1], 10) : 1)),
      sides: Math.max(2, Math.min(10000, parseInt(full[2], 10))),
      mod: full[3] ? Math.max(-1e6, Math.min(1e6, parseInt(full[3], 10))) : 0,
    };
  }
  const plain = /^(\d+)$/.exec(s);
  if (plain) return { count: 1, sides: Math.max(2, Math.min(10000, parseInt(plain[1], 10))), mod: 0 };
  return null;
}

// Unbiased die (rejection sampling over crypto randomness; Math.random as fallback).
function die(sides: number): number {
  const c = typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function' ? crypto : null;
  if (!c) return 1 + Math.floor(Math.random() * sides);
  const lim = Math.floor(0x100000000 / sides) * sides;
  const buf = new Uint32Array(1);
  do c.getRandomValues(buf); while (buf[0] >= lim);
  return 1 + (buf[0] % sides);
}

export function roll(formula: string): Roll | null {
  const p = parseDice(formula);
  if (!p) return null;
  const parts = Array.from({ length: p.count }, () => die(p.sides));
  const norm = `${p.count > 1 ? p.count : ''}d${p.sides}${p.mod ? (p.mod > 0 ? `+${p.mod}` : p.mod) : ''}`;
  return { f: norm, parts, mod: p.mod, total: parts.reduce((a, b) => a + b, 0) + p.mod, at: Date.now() };
}

export function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}
