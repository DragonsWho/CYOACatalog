// Tracker state for lab4: counters + ONE journal of the run — marked choices, dice rolls, notes and
// manual counter changes in the order they happened, each with an optional comment. That is the
// "playthrough" a reader can copy and post as one text.
//
// Storage: `cyoa_save_<gameId>` — the key and the {counters, notes} shape of the site's CYOA
// Calculator (CyoaCompanionDrawer), so points move both ways. `notes` is kept as the plain text
// of the journal's notes; the journal itself is in `log` (ignored by the calculator). Saves of
// lab3 ({picks, rolls, notes}) are converted on first read.
//
// Counters and the journal change together (a choice spends points), so they are one undoable value.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Box4, Cost, isGeneric, rowFor, unitName } from './picks';

export interface Counter { id: number; name: string; value: number }
// a price as charged: the row it went to (null = not charged, marks only)
export interface Charge extends Cost { counterId: number | null }

interface Base { id: string; at: number; note?: string }
export interface PickEntry extends Base { kind: 'pick'; page: number; b: Box4; label: string; charges: Charge[] }
export interface RollEntry extends Base { kind: 'roll'; f: string; parts: number[]; mod: number; total: number }
export interface NoteEntry extends Base { kind: 'note'; text: string }
export interface ChangeEntry extends Base { kind: 'change'; counterId: number; name: string; from: number; to: number }
export type Entry = PickEntry | RollEntry | NoteEntry | ChangeEntry;

interface Data { counters: Counter[]; log: Entry[] }

const UNDO_MAX = 60;
export const round2 = (v: number) => Math.round(v * 100) / 100;
let seq = 0;
const newId = () => `${Date.now().toString(36)}${(seq++).toString(36)}`;

function storageKey(k: string) { return `cyoa_save_${k}`; }

const isBox = (b: unknown): b is Box4 => Array.isArray(b) && b.length === 4 && b.every((v) => typeof v === 'number' && Number.isFinite(v));

/* eslint-disable @typescript-eslint/no-explicit-any */
function readEntry(e: any): Entry | null {
  if (!e || typeof e !== 'object' || typeof e.id !== 'string') return null;
  const at = typeof e.at === 'number' ? e.at : 0;
  const note = typeof e.note === 'string' ? e.note : undefined;
  if (e.kind === 'pick' && typeof e.page === 'number' && isBox(e.b)) {
    const charges = Array.isArray(e.charges)
      ? e.charges.filter((c: any) => c && typeof c.delta === 'number' && Number.isFinite(c.delta))
        .map((c: any) => ({ delta: c.delta, unit: typeof c.unit === 'string' ? c.unit : null, counterId: typeof c.counterId === 'number' ? c.counterId : null }))
      : [];
    return { id: e.id, at, note, kind: 'pick', page: e.page, b: e.b, label: typeof e.label === 'string' ? e.label : '', charges };
  }
  if (e.kind === 'roll' && Array.isArray(e.parts) && typeof e.total === 'number') {
    return { id: e.id, at, note, kind: 'roll', f: String(e.f ?? ''), parts: e.parts.filter((n: any) => typeof n === 'number'), mod: Number(e.mod) || 0, total: e.total };
  }
  if (e.kind === 'note' && typeof e.text === 'string') return { id: e.id, at, kind: 'note', text: e.text };
  if (e.kind === 'change' && typeof e.counterId === 'number' && typeof e.from === 'number' && typeof e.to === 'number') {
    return { id: e.id, at, note, kind: 'change', counterId: e.counterId, name: String(e.name ?? ''), from: e.from, to: e.to };
  }
  return null;
}

function read(k: string): { data: Data; formula: string } | null {
  try {
    const raw = localStorage.getItem(storageKey(k));
    if (!raw) return null;
    const p = JSON.parse(raw);
    const counters: Counter[] = Array.isArray(p.counters)
      ? p.counters.filter((c: any) => c && typeof c.value === 'number' && Number.isFinite(c.value))
        .map((c: any, i: number) => ({ id: typeof c.id === 'number' ? c.id : Date.now() + i, name: typeof c.name === 'string' ? c.name : 'Points', value: c.value }))
      : [];
    let log: Entry[];
    if (Array.isArray(p.log)) log = p.log.map(readEntry).filter(Boolean) as Entry[];
    else {
      // calculator / lab3 save: its notes become the first note, lab3 picks and rolls follow
      log = [];
      if (typeof p.notes === 'string' && p.notes.trim()) log.push({ id: newId(), at: 0, kind: 'note', text: p.notes.trim() });
      for (const x of Array.isArray(p.picks) ? p.picks : []) {
        if (!x || typeof x.page !== 'number' || !isBox(x.b)) continue;
        log.push({
          id: String(x.id ?? newId()), at: 0, kind: 'pick', page: x.page, b: x.b, label: String(x.label ?? ''),
          charges: typeof x.delta === 'number' ? [{ delta: x.delta, unit: x.unit ?? null, counterId: typeof x.counterId === 'number' ? x.counterId : null }] : [],
        });
      }
      for (const r of (Array.isArray(p.rolls) ? p.rolls : []).slice().reverse()) {
        if (r && Array.isArray(r.parts) && typeof r.total === 'number') log.push({ id: newId(), at: Number(r.at) || 0, kind: 'roll', f: String(r.f), parts: r.parts, mod: Number(r.mod) || 0, total: r.total });
      }
    }
    return { data: { counters, log }, formula: typeof p.formula === 'string' ? p.formula : 'd20' };
  } catch {
    return null;
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

const DEFAULT_ROW = (): Counter => ({ id: 1, name: 'Points', value: 0 });

// key null = not known yet (manifest loading): nothing is read or written.
export function useTrackerState(key: string | null) {
  const [data, setData] = useState<Data>({ counters: [], log: [] });
  const [formula, setFormula] = useState('d20');
  const [saveError, setSaveError] = useState(false);
  const [undoDepth, setUndoDepth] = useState(0);
  // The ref is the source of truth between renders: hold-to-repeat fires faster than React
  // re-renders, and every step must build on the previous one.
  const dataRef = useRef(data);
  const undo = useRef<Data[]>([]);
  const lastPush = useRef(0);
  const lastKey = useRef<string | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  // the render that only shows what was just read is not a change: an untouched game writes nothing
  const freshLoad = useRef(false);

  useEffect(() => {
    if (!key) return;
    const s = read(key);
    const d = { counters: s?.data.counters.length ? s.data.counters : [DEFAULT_ROW()], log: s?.data.log ?? [] };
    dataRef.current = d;
    setData(d);
    setFormula(s?.formula ?? 'd20');
    undo.current = [];
    setUndoDepth(0);
    setLoadedKey(key);
    freshLoad.current = true;
  }, [key]);

  // coalesce = a key: repeats of the SAME action within 900 ms are one undo step (and one journal
  // line): +1 +1 +1 on a row is "Agency 3 → 6", not three entries.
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

  const undoLast = useCallback(() => {
    const prev = undo.current.pop();
    if (prev) { dataRef.current = prev; setData(prev); }
    lastKey.current = null;
    setUndoDepth(undo.current.length);
  }, []);

  // ---- counters ----
  // Manual change of a row's value: logged as one "change" line per burst of taps.
  const setValue = useCallback((id: number, fn: (v: number) => number) => {
    const p = dataRef.current;
    const c = p.counters.find((x) => x.id === id);
    if (!c) return;
    const to = round2(fn(c.value));
    if (!Number.isFinite(to) || to === c.value) return;
    const key = `value:${id}`;
    const now = Date.now();
    const last = p.log[p.log.length - 1];
    const merge = lastKey.current === key && now - lastPush.current < 900 && last?.kind === 'change' && last.counterId === id;
    const log = merge
      ? [...p.log.slice(0, -1), { ...last, to }]
      : [...p.log, { id: newId(), at: now, kind: 'change' as const, counterId: id, name: c.name, from: c.value, to }];
    commit({ counters: p.counters.map((x) => (x.id === id ? { ...x, value: to } : x)), log }, key);
  }, [commit]);
  const renameRow = useCallback((id: number, name: string) => {
    const p = dataRef.current;
    commit({ ...p, counters: p.counters.map((x) => (x.id === id ? { ...x, name } : x)) }, `name:${id}`);
  }, [commit]);
  const addRow = useCallback((name = 'Points') => {
    const p = dataRef.current;
    const id = Math.max(0, ...p.counters.map((c) => c.id)) + 1;
    commit({ ...p, counters: [...p.counters, { id, name, value: 0 }] });
    return id;
  }, [commit]);
  const removeRow = useCallback((id: number) => {
    const p = dataRef.current;
    if (p.counters.length <= 1) return;
    commit({ ...p, counters: p.counters.filter((x) => x.id !== id) });
  }, [commit]);

  // ---- choices ----
  // Charges each price to its row; a currency without a row gets one. The untouched starter row
  // ("Points", 0, never used) is renamed instead, so a game priced in "Agency" doesn't keep a
  // dead "Points: 0" around.
  const charge = (counters: Counter[], log: Entry[], costs: Cost[], apply: boolean) => {
    let cs = counters;
    const charges: Charge[] = [];
    for (const c of costs) {
      if (!apply || !c.delta) { charges.push({ ...c, counterId: null }); continue; }
      let row = rowFor(cs, c.unit);
      if (!row) {
        const starter = cs.length === 1 && cs[0].name === 'Points' && cs[0].value === 0
          && !log.some((e) => (e.kind === 'pick' && e.charges.some((x) => x.counterId === cs[0].id)) || (e.kind === 'change' && e.counterId === cs[0].id));
        const name = unitName(c.unit as string);
        if (starter) { row = { ...cs[0], name }; cs = [row]; } else {
          row = { id: Math.max(0, ...cs.map((x) => x.id)) + 1, name, value: 0 };
          cs = [...cs, row];
        }
      }
      const rid = row.id;
      cs = cs.map((x) => (x.id === rid ? { ...x, value: round2(x.value + c.delta) } : x));
      charges.push({ ...c, counterId: rid });
    }
    return { counters: cs, charges };
  };
  const refund = (counters: Counter[], charges: Charge[]) => {
    let cs = counters;
    for (const c of charges) if (c.counterId !== null && c.delta) cs = cs.map((x) => (x.id === c.counterId ? { ...x, value: round2(x.value - c.delta) } : x));
    return cs;
  };

  const addPick = useCallback((page: number, b: Box4, label: string, costs: Cost[], apply: boolean) => {
    const p = dataRef.current;
    const r = charge(p.counters, p.log, costs, apply);
    const e: PickEntry = { id: newId(), at: Date.now(), kind: 'pick', page, b, label, charges: r.charges };
    commit({ counters: r.counters, log: [...p.log, e] });
    return { entry: e, counters: r.counters };
  }, [commit]);

  const removeEntry = useCallback((id: string) => {
    const p = dataRef.current;
    const e = p.log.find((x) => x.id === id);
    if (!e) return;
    commit({ counters: e.kind === 'pick' ? refund(p.counters, e.charges) : p.counters, log: p.log.filter((x) => x.id !== id) });
  }, [commit]);

  // Re-price a choice: old charges refunded, new ones charged (the reader fixes a misread price).
  const repricePick = useCallback((id: string, costs: Cost[], apply: boolean) => {
    const p = dataRef.current;
    const e = p.log.find((x) => x.id === id);
    if (!e || e.kind !== 'pick') return;
    const back = refund(p.counters, e.charges);
    const r = charge(back, p.log, costs, apply);
    commit({ counters: r.counters, log: p.log.map((x) => (x.id === id ? { ...e, charges: r.charges } : x)) }, `price:${id}`);
  }, [commit]);

  const patchEntry = useCallback((id: string, patch: Partial<Pick<PickEntry, 'label' | 'b' | 'note'>> & { text?: string }) => {
    const p = dataRef.current;
    commit({ ...p, log: p.log.map((x) => (x.id === id ? ({ ...x, ...patch } as Entry) : x)) }, `edit:${id}:${Object.keys(patch).join()}`);
  }, [commit]);

  // ---- notes and dice ----
  const addNote = useCallback((text: string) => {
    const t = text.trim();
    if (!t) return;
    const p = dataRef.current;
    commit({ ...p, log: [...p.log, { id: newId(), at: Date.now(), kind: 'note', text: t.slice(0, 4000) }] });
  }, [commit]);
  const addRoll = useCallback((r: Roll) => {
    const p = dataRef.current;
    const e: RollEntry = { id: newId(), at: Date.now(), kind: 'roll', ...r };
    commit({ ...p, log: [...p.log, e] });
    return e;
  }, [commit]);
  const clearLog = useCallback((refundAll: boolean) => {
    const p = dataRef.current;
    let cs = p.counters;
    if (refundAll) for (const e of p.log) if (e.kind === 'pick') cs = refund(cs, e.charges);
    commit({ counters: cs, log: [] });
  }, [commit]);

  // ---- save: debounced, flushed on hide/unload so a quick close never loses the last tap ----
  const pending = useRef<number | undefined>(undefined);
  // tagged with the key the data belongs to: during a key switch the old game's edits are flushed
  // under the old key, never under the new one
  const latest = useRef<{ k: string; v: object } | null>(null);
  latest.current = loadedKey
    ? { k: loadedKey, v: { counters: data.counters, notes: data.log.filter((e): e is NoteEntry => e.kind === 'note').map((e) => e.text).join('\n\n'), log: data.log, formula, v: 4 } }
    : null;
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
  }, [data, formula, key, loadedKey, flush]);
  useEffect(() => {
    const on = () => { if (pending.current !== undefined) flush(); };
    window.addEventListener('pagehide', on);
    document.addEventListener('visibilitychange', on);
    return () => { on(); window.removeEventListener('pagehide', on); document.removeEventListener('visibilitychange', on); };
  }, [flush]);

  return {
    counters: data.counters, log: data.log, undoLast, undoDepth, saveError,
    setValue, renameRow, addRow, removeRow,
    addPick, removeEntry, repricePick, patchEntry, addNote, addRoll, clearLog,
    formula, setFormula,
  };
}

export type TrackerState = ReturnType<typeof useTrackerState>;

export function chargeText(c: Charge | Cost, counters: Counter[]) {
  const name = 'counterId' in c && c.counterId !== null ? counters.find((x) => x.id === c.counterId)?.name : c.unit && !isGeneric(c.unit) ? unitName(c.unit) : null;
  return `${c.delta > 0 ? '+' : c.delta < 0 ? '−' : ''}${fmt(Math.abs(c.delta))}${name ? ` ${name}` : ''}`;
}

// The whole run as plain text for a forum / Discord / reddit post.
export function runText(title: string, counters: Counter[], log: Entry[]): string {
  const out: string[] = [`${title} – my run`, counters.map((c) => `${c.name}: ${fmt(c.value)}`).join(' · '), ''];
  for (const e of log) {
    if (e.kind === 'pick') {
      const ch = e.charges.filter((c) => c.delta).map((c) => chargeText(c, counters)).join(', ');
      out.push(`✓ ${e.label || `(page ${e.page + 1})`}${ch ? ` [${ch}]` : ''}`);
    } else if (e.kind === 'roll') out.push(`🎲 ${rollText(e)}`);
    else if (e.kind === 'note') out.push(e.text);
    else out.push(`${e.name}: ${fmt(e.from)} → ${fmt(e.to)}`);
    if (e.kind !== 'note' && e.note) out.push(`   ${e.note}`);
  }
  return out.join('\n').trim();
}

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

export interface Roll { f: string; parts: number[]; mod: number; total: number }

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
export function die(sides: number): number {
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
  const f = `${p.count > 1 ? p.count : ''}d${p.sides}${p.mod ? (p.mod > 0 ? `+${p.mod}` : p.mod) : ''}`;
  return { f, parts, mod: p.mod, total: parts.reduce((a, b) => a + b, 0) + p.mod };
}

export function rollText(r: Roll) {
  return `${r.f}: ${r.parts.length > 1 || r.mod ? `${r.parts.join(' + ')}${r.mod ? ` ${r.mod > 0 ? '+' : '−'} ${Math.abs(r.mod)}` : ''} = ` : ''}${r.total}`;
}

export function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}
