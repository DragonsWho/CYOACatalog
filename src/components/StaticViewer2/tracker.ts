// Tracker state (points, dice, notes) and the pure helpers behind it. Storage key and the
// {counters, notes} shape are the old CyoaCompanionDrawer's (`cyoa_save_<gameId>`), so a reader's
// saved points survive the switch in both directions; extra fields are ignored by the old drawer.

import { useCallback, useEffect, useRef, useState } from 'react';

export interface Counter { id: number; name: string; value: number }
export interface Roll { f: string; total: number; parts: number[]; mod: number; at: number }
interface Saved { counters: Counter[]; notes: string; rolls?: Roll[]; formula?: string }

const UNDO_MAX = 40;

function storageKey(k: string) { return `cyoa_save_${k}`; }

function read(k: string): Saved | null {
  try {
    const raw = localStorage.getItem(storageKey(k));
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<Saved>;
    return {
      counters: Array.isArray(p.counters) ? p.counters.filter((c) => c && typeof c.value === 'number') : [],
      notes: typeof p.notes === 'string' ? p.notes : '',
      rolls: Array.isArray(p.rolls) ? p.rolls.slice(0, 30) : [],
      formula: typeof p.formula === 'string' ? p.formula : undefined,
    };
  } catch {
    return null;
  }
}

export function useTrackerState(key: string) {
  const [counters, setCountersRaw] = useState<Counter[]>([]);
  const [notes, setNotes] = useState('');
  const [rolls, setRolls] = useState<Roll[]>([]);
  const [formula, setFormula] = useState('d20');
  const [saveError, setSaveError] = useState(false);
  const undo = useRef<Counter[][]>([]);
  const [undoDepth, setUndoDepth] = useState(0);
  const loaded = useRef<string | null>(null);

  useEffect(() => {
    const s = read(key);
    setCountersRaw(s?.counters.length ? s.counters : [{ id: Date.now(), name: 'Points', value: 0 }]);
    setNotes(s?.notes ?? '');
    setRolls(s?.rolls ?? []);
    setFormula(s?.formula ?? 'd20');
    undo.current = [];
    setUndoDepth(0);
    loaded.current = key;
  }, [key]);

  // Debounced save; flushed on hide/unload so a quick close never loses the last tap.
  const pending = useRef<number | undefined>(undefined);
  const latest = useRef<Saved>({ counters: [], notes: '' });
  latest.current = { counters, notes, rolls, formula };
  const flush = useCallback(() => {
    window.clearTimeout(pending.current);
    pending.current = undefined;
    if (loaded.current !== key) return;
    try {
      localStorage.setItem(storageKey(key), JSON.stringify(latest.current));
      setSaveError(false);
    } catch {
      setSaveError(true);
    }
  }, [key]);
  useEffect(() => {
    if (loaded.current !== key) return;
    window.clearTimeout(pending.current);
    pending.current = window.setTimeout(flush, 400);
  }, [counters, notes, rolls, formula, key, flush]);
  useEffect(() => {
    const on = () => { if (pending.current !== undefined) flush(); };
    window.addEventListener('pagehide', on);
    document.addEventListener('visibilitychange', on);
    return () => { on(); window.removeEventListener('pagehide', on); document.removeEventListener('visibilitychange', on); };
  }, [flush]);

  // Every counter change is undoable; rapid repeats (hold-to-repeat) coalesce into one step.
  const lastPush = useRef(0);
  const setCounters = useCallback((fn: (c: Counter[]) => Counter[], coalesce = false) => {
    setCountersRaw((prev) => {
      const next = fn(prev);
      if (next === prev) return prev;
      const now = Date.now();
      if (!(coalesce && now - lastPush.current < 900)) {
        undo.current.push(prev);
        if (undo.current.length > UNDO_MAX) undo.current.shift();
      }
      lastPush.current = now;
      setUndoDepth(undo.current.length);
      return next;
    });
  }, []);
  const undoLast = useCallback(() => {
    const prev = undo.current.pop();
    if (prev) setCountersRaw(prev);
    setUndoDepth(undo.current.length);
  }, []);

  return { counters, setCounters, undoLast, undoDepth, notes, setNotes, rolls, setRolls, formula, setFormula, saveError };
}

// ---- arithmetic: "120-35+10", "*2", "(3+4)*5". No eval. ----

export function evalExpr(src: string): number | null {
  const s = src.replace(/\s+/g, '').replace(/[×x]/g, '*').replace(/÷/g, '/').replace(/,/g, '.').replace(/[−–]/g, '-');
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
  return v === null || i !== s.length || !Number.isFinite(v) ? null : Math.round(v * 100) / 100;
}

// Input that starts with an operator is relative to the current value ("-35" spends 35 points);
// anything else is the new value.
export function applyEntry(current: number, entry: string): number | null {
  const e = entry.trim().replace(/^[−–]/, '-');
  if (!e) return null;
  if (/^[+\-*/×x÷]/.test(e)) return evalExpr(`${current}${e}`);
  return evalExpr(e);
}

// ---- dice: "d20", "20", "4d6+2", "2d10-1", "d%" ----

export function parseDice(raw: string): { count: number; sides: number; mod: number } | null {
  const s = raw.trim().toLowerCase().replace(/\s+/g, '').replace('d%', 'd100');
  const full = /^(\d*)d(\d+)([+-]\d+)?$/.exec(s);
  if (full) {
    return {
      count: Math.max(1, Math.min(100, full[1] ? parseInt(full[1], 10) : 1)),
      sides: Math.max(2, Math.min(10000, parseInt(full[2], 10))),
      mod: full[3] ? parseInt(full[3], 10) : 0,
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
