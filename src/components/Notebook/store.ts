// Notebook (lab): one site-wide pocket — runs of games (score + journal) and free notes ("Desk").
// Concept: wiki/reports/2026-10-12_notebook-concept-v2.md.
//
// A run is an APPEND-ONLY event log; balances are derived, never stored. That is what makes it
// syncable later (merge = union of events by id; two spends on two devices both survive) and what
// answers "why is my Agency −12" (a filter of the log). Undo is an event too. A fork is a run whose
// history is its parent's up to one event.
//
// Storage: localStorage `cafe_nb_lab_v1` (the lab's own key — the real one would be `cafe_nb_v1`).
// Other tabs see changes through the `storage` event. Old `cyoa_save_<game>` (prod calculator /
// static labs) is imported once as an "Imported" run.

import { useSyncExternalStore } from 'react';

export type Box4 = [number, number, number, number]; // page fractions

interface EvBase { id: string; run: string; at: number }
export interface CurEv extends EvBase { k: 'cur'; cur: string; name: string; start: number } // later one with the same cur = rename/restart
export interface PickEv extends EvBase { k: 'pick'; page: number; b: Box4; label: string; costs: { delta: number; cur: string | null }[] }
export interface AdjEv extends EvBase { k: 'adj'; cur: string; delta: number }
export interface RollEv extends EvBase { k: 'roll'; f: string; parts: number[]; mod: number; total: number }
export interface NoteEv extends EvBase { k: 'note'; text: string }
export interface UndoEv extends EvBase { k: 'undo'; target: string }
export type Ev = CurEv | PickEv | AdjEv | RollEv | NoteEv | UndoEv;

export interface Run { id: string; game: string; name: string; created: number; parent?: { run: string; upto: string } }

export interface GameMeta {
  id: string; title: string; cover?: string; href: string; kind: 'static' | 'interactive';
  pages?: number; pos?: { page: number; at: number };
  tap?: boolean; // static with tap-to-count on (lab flag ?picks=1); off = points by hand
}

export type Ref = { t: 'game' | 'author'; id: string; label: string };
export interface Note { id: string; text: string; done?: boolean; pinned?: boolean; game?: string; created: number; updated: number }

export interface NbData {
  v: 1;
  runs: Run[];
  events: Ev[];
  active: Record<string, string>; // game → run
  games: Record<string, GameMeta>;
  notes: Note[];
  imported: string[]; // games whose cyoa_save was taken in
}

const KEY = 'cafe_nb_lab_v1';
const EMPTY: NbData = { v: 1, runs: [], events: [], active: {}, games: {}, notes: [], imported: [] };

let seq = 0;
export function newId(): string {
  const r = typeof crypto !== 'undefined' && crypto.getRandomValues ? crypto.getRandomValues(new Uint32Array(1))[0] : Math.floor(Math.random() * 2 ** 32);
  return `${Date.now().toString(36)}${(seq++ % 1296).toString(36).padStart(2, '0')}${r.toString(36).slice(0, 4)}`;
}

function load(): NbData {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return EMPTY;
    const d = JSON.parse(raw);
    if (!d || d.v !== 1) return EMPTY;
    return { ...EMPTY, ...d };
  } catch { return EMPTY; }
}

let data: NbData = typeof window !== 'undefined' ? load() : EMPTY;
const subs = new Set<() => void>();
let saveFailed = false;

function emit() { subs.forEach((f) => f()); }

function set(next: NbData) {
  data = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); saveFailed = false; } catch { saveFailed = true; }
  emit();
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    data = load();
    emit();
  });
}

function subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f); }; }
export function useNb(): NbData { return useSyncExternalStore(subscribe, () => data, () => EMPTY); }
export const nbSaveFailed = () => saveFailed;
export const nbData = () => data; // fresh snapshot for event handlers

// ---------------------------------------------------------------- derivation

export interface Currency { id: string; name: string; start: number; value: number }
export interface JournalItem { ev: Ev; undone: boolean }
export interface RunState {
  run: Run;
  currencies: Currency[];
  journal: JournalItem[]; // oldest first, user-visible events (no 'cur' restarts after the first, no 'undo')
  picks: PickEv[]; // live ones
  lastLive: Ev | null; // what Undo takes back
}

// Events of a run incl. inherited history (parent up to `upto`, recursively).
export function runEvents(d: NbData, runId: string, depth = 0): Ev[] {
  const run = d.runs.find((r) => r.id === runId);
  if (!run) return [];
  const own = d.events.filter((e) => e.run === runId);
  if (!run.parent || depth > 20) return own;
  const inherited = runEvents(d, run.parent.run, depth + 1);
  const cut = inherited.findIndex((e) => e.id === run.parent!.upto);
  return [...(cut >= 0 ? inherited.slice(0, cut + 1) : inherited), ...own];
}

export function deriveRun(d: NbData, runId: string): RunState | null {
  const run = d.runs.find((r) => r.id === runId);
  if (!run) return null;
  const evs = runEvents(d, runId);
  const undone = new Set<string>();
  // undo of an undo = redo; walk backwards so the latest decides
  const undos = evs.filter((e): e is UndoEv => e.k === 'undo');
  for (let i = undos.length - 1; i >= 0; i--) {
    const u = undos[i];
    if (undone.has(u.id)) continue;
    undone.add(u.target);
  }
  const cur = new Map<string, Currency>();
  const order: string[] = [];
  const journal: JournalItem[] = [];
  const picks: PickEv[] = [];
  const add = (id: string, delta: number) => { const c = cur.get(id); if (c) c.value = round2(c.value + delta); };
  for (const e of evs) {
    if (e.k === 'undo') continue;
    const off = undone.has(e.id);
    if (e.k === 'cur') {
      const prev = cur.get(e.cur);
      if (off) continue;
      if (prev) { const spent = prev.value - prev.start; prev.name = e.name; prev.start = e.start; prev.value = round2(e.start + spent); } else {
        cur.set(e.cur, { id: e.cur, name: e.name, start: e.start, value: e.start });
        order.push(e.cur);
      }
      continue;
    }
    journal.push({ ev: e, undone: off });
    if (off) continue;
    if (e.k === 'pick') { picks.push(e); for (const c of e.costs) if (c.cur) add(c.cur, c.delta); }
    if (e.k === 'adj') add(e.cur, e.delta);
  }
  const lastLive = [...evs].reverse().find((e) => e.k !== 'undo' && e.k !== 'cur' && !undone.has(e.id)) ?? null;
  return { run, currencies: order.map((id) => cur.get(id)!), journal, picks, lastLive };
}

export const round2 = (v: number) => Math.round(v * 100) / 100;
export function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}
export const signed = (n: number) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : '0');

// ---------------------------------------------------------------- run ops

export function gameRuns(d: NbData, game: string): Run[] {
  return d.runs.filter((r) => r.game === game).sort((a, b) => a.created - b.created);
}

export function activeRunId(d: NbData, game: string): string | null {
  const a = d.active[game];
  if (a && d.runs.some((r) => r.id === a)) return a;
  const rs = gameRuns(d, game);
  return rs.length ? rs[rs.length - 1].id : null;
}

export function touchGame(meta: GameMeta) {
  const prev = data.games[meta.id];
  const next = { ...prev, ...meta, pos: meta.pos ?? prev?.pos };
  if (prev && JSON.stringify(prev) === JSON.stringify(next)) return;
  set({ ...data, games: { ...data.games, [meta.id]: next } });
}

export function savePos(game: string, page: number) {
  const g = data.games[game];
  if (!g || g.pos?.page === page) return;
  set({ ...data, games: { ...data.games, [game]: { ...g, pos: { page, at: Date.now() } } } });
}

export function createRun(game: string, name?: string): string {
  const id = newId();
  const n = gameRuns(data, game).length + 1;
  set({ ...data, runs: [...data.runs, { id, game, name: name ?? `Run ${n}`, created: Date.now() }], active: { ...data.active, [game]: id } });
  return id;
}

export function ensureRun(game: string): string {
  return activeRunId(data, game) ?? createRun(game);
}

export function setActive(game: string, run: string) { set({ ...data, active: { ...data.active, [game]: run } }); }

export function renameRun(run: string, name: string) {
  set({ ...data, runs: data.runs.map((r) => (r.id === run ? { ...r, name: name.slice(0, 40) || r.name } : r)) });
}

export function deleteRun(run: string) {
  // children keep working: their inherited events are copied in first
  let d = data;
  for (const child of d.runs.filter((r) => r.parent?.run === run)) {
    const inherited = runEvents(d, child.id).filter((e) => e.run !== child.id).map((e) => ({ ...e, id: newId(), run: child.id }));
    // remap undo targets inside the copied block
    const map = new Map<string, string>();
    runEvents(d, child.id).filter((e) => e.run !== child.id).forEach((e, i) => map.set(e.id, inherited[i].id));
    const fixed = inherited.map((e) => (e.k === 'undo' && map.has(e.target) ? { ...e, target: map.get(e.target)! } : e));
    const own = d.events.filter((e) => e.run === child.id).map((e) => (e.k === 'undo' && map.has(e.target) ? { ...e, target: map.get(e.target)! } : e));
    d = { ...d, events: [...d.events.filter((e) => e.run !== child.id), ...fixed, ...own], runs: d.runs.map((r) => (r.id === child.id ? { ...r, parent: undefined } : r)) };
  }
  const gone = d.runs.find((r) => r.id === run);
  const active = { ...d.active };
  if (gone && active[gone.game] === run) delete active[gone.game];
  set({ ...d, runs: d.runs.filter((r) => r.id !== run), events: d.events.filter((e) => e.run !== run), active });
}

export function forkRun(run: string, upto: string, name?: string): string {
  const src = data.runs.find((r) => r.id === run);
  if (!src) return run;
  const id = newId();
  const base = src.name.replace(/ · branch( \d+)?$/, '');
  const n = data.runs.filter((r) => r.parent?.run === run).length + 1;
  set({
    ...data,
    runs: [...data.runs, { id, game: src.game, name: name ?? `${base} · branch${n > 1 ? ` ${n}` : ''}`, created: Date.now(), parent: { run, upto } }],
    active: { ...data.active, [src.game]: id },
  });
  return id;
}

type NewEv = Ev extends infer E ? E extends Ev ? Omit<E, 'id' | 'run' | 'at'> : never : never;

export function push(run: string, ...evs: NewEv[]): Ev[] {
  const at = Date.now();
  const made = evs.map((e, i) => ({ ...e, id: newId(), run, at: at + i } as Ev));
  set({ ...data, events: [...data.events, ...made] });
  return made;
}

export function undo(run: string, target?: string) {
  const st = deriveRun(data, run);
  const t = target ?? st?.lastLive?.id;
  if (!t) return;
  push(run, { k: 'undo', target: t });
}

// Redo = take back the latest undo of this run.
export function redoLast(run: string) {
  const u = [...data.events].reverse().find((e) => e.run === run && e.k === 'undo');
  if (u) push(run, { k: 'undo', target: u.id });
}

// Currency for a price unit: same name (singular, no "points") or, for a generic "points", the first one.
const GENERIC = /^(points?|pts?|[a-z]{0,2}p)$/i;
const singular = (w: string) => (/[a-z]{3,}s$/.test(w) && !/ss$/.test(w) ? w.slice(0, -1) : w);
export const normName = (s: string) => s.toLowerCase().replace(/\b(points?|pts?)\b/g, '').replace(/[^a-z$]+/g, ' ').trim().split(' ').map(singular).join(' ');
export const isGenericUnit = (u: string | null) => !u || GENERIC.test(u.trim()) || !normName(u);
export function unitLabel(unit: string): string {
  const words = unit.trim().split(/\s+/);
  const last = words.pop() as string;
  words.push(/[a-z]{3,}s$/i.test(last) && !/ss$/i.test(last) ? last.slice(0, -1) : last);
  return words.join(' ').replace(/^./, (c) => c.toUpperCase()).slice(0, 40);
}
export function findCurrency(list: { id: string; name: string }[], unit: string | null) {
  if (!list.length) return undefined;
  if (isGenericUnit(unit)) return list[0];
  const u = normName(unit as string);
  return list.find((c) => normName(c.name) === u);
}

// A tapped choice: its prices go to currencies (new currency → created at 0, the UI asks for its
// start). Returns the new currencies so the UI can ask.
export function addPick(run: string, page: number, b: Box4, label: string, costs: { delta: number; unit: string | null }[]): { pick: PickEv; created: CurEv[] } {
  const st = deriveRun(data, run);
  const list = (st?.currencies ?? []).map((c) => ({ id: c.id, name: c.name }));
  const created: NewEv[] = [];
  const resolved = costs.filter((c) => c.delta).map((c) => {
    let hit = findCurrency(list, c.unit);
    if (!hit) {
      const id = newId();
      hit = { id, name: c.unit && !isGenericUnit(c.unit) ? unitLabel(c.unit) : 'Points' };
      list.push(hit);
      created.push({ k: 'cur', cur: id, name: hit.name, start: 0 });
    }
    return { delta: c.delta, cur: hit.id };
  });
  const made = push(run, ...created, { k: 'pick', page, b, label: label.slice(0, 80), costs: resolved });
  return { pick: made[made.length - 1] as PickEv, created: made.slice(0, -1) as CurEv[] };
}

export function setStart(run: string, cur: string, start: number) {
  const c = deriveRun(data, run)?.currencies.find((x) => x.id === cur);
  if (c) push(run, { k: 'cur', cur, name: c.name, start });
}
export function renameCurrency(run: string, cur: string, name: string) {
  const c = deriveRun(data, run)?.currencies.find((x) => x.id === cur);
  if (c && name.trim()) push(run, { k: 'cur', cur, name: name.trim().slice(0, 40), start: c.start });
}
export function addCurrency(run: string, name: string, start: number): string {
  const cur = newId();
  push(run, { k: 'cur', cur, name: name.trim().slice(0, 40) || 'Points', start });
  return cur;
}

// ---------------------------------------------------------------- notes (Desk)

export function addNote(text: string, game?: string): string {
  const id = newId();
  const now = Date.now();
  set({ ...data, notes: [{ id, text, game, created: now, updated: now }, ...data.notes] });
  return id;
}
export function patchNote(id: string, p: Partial<Note>) {
  set({ ...data, notes: data.notes.map((n) => (n.id === id ? { ...n, ...p, updated: Date.now() } : n)) });
}
export function deleteNote(id: string): Note | undefined {
  const n = data.notes.find((x) => x.id === id);
  set({ ...data, notes: data.notes.filter((x) => x.id !== id) });
  return n;
}
export function restoreNote(n: Note) { set({ ...data, notes: [n, ...data.notes.filter((x) => x.id !== n.id)] }); }

// Chips live inline in the text as @[label](game:id) / @[label](author:id).
const CHIP = /@\[([^\]]{1,120})\]\((game|author):([A-Za-z0-9_-]{1,40})\)/g;
export type Seg = { s: string } | { ref: Ref };
export function segments(text: string): Seg[] {
  const out: Seg[] = [];
  let i = 0;
  for (const m of text.matchAll(CHIP)) {
    if (m.index! > i) out.push({ s: text.slice(i, m.index) });
    out.push({ ref: { label: m[1], t: m[2] as Ref['t'], id: m[3] } });
    i = m.index! + m[0].length;
  }
  if (i < text.length) out.push({ s: text.slice(i) });
  return out;
}
export const chipToken = (r: Ref) => `@[${r.label.replace(/[[\]]/g, '')}](${r.t}:${r.id})`;
export const refsOf = (text: string): Ref[] => segments(text).flatMap((s) => ('ref' in s ? [s.ref] : []));
export const plainText = (text: string) => segments(text).map((s) => ('ref' in s ? s.ref.label : s.s)).join('');

// ---------------------------------------------------------------- import of the old calculator save

/* eslint-disable @typescript-eslint/no-explicit-any */
export function importOldSave(game: string, saveKeys: string[]) {
  if (data.imported.includes(game)) return;
  let raw: any = null;
  for (const k of saveKeys) {
    try { const v = localStorage.getItem(`cyoa_save_${k}`); if (v) { raw = JSON.parse(v); break; } } catch { /* ignore */ }
  }
  set({ ...data, imported: [...data.imported, game] });
  if (!raw || typeof raw !== 'object') return;
  const counters: any[] = Array.isArray(raw.counters) ? raw.counters.filter((c: any) => c && typeof c.value === 'number' && Number.isFinite(c.value)) : [];
  const log: any[] = Array.isArray(raw.log) ? raw.log : [];
  const notes = typeof raw.notes === 'string' ? raw.notes.trim() : '';
  // the untouched prod default (Points 100, nothing else) is not a real run
  const trivial = !log.length && !notes && counters.length <= 1 && (!counters.length || (counters[0].name === 'Points' && counters[0].value === 100));
  if (trivial) return;
  const run = createRun(game, 'Imported');
  const ids = new Map<number, string>();
  const evs: NewEv[] = [];
  // the old save stores current values: start = value minus what the journal spent
  const spent = new Map<number, number>();
  for (const e of log) {
    if (e?.kind === 'pick' && Array.isArray(e.charges)) for (const c of e.charges) if (typeof c?.counterId === 'number' && typeof c.delta === 'number') spent.set(c.counterId, (spent.get(c.counterId) ?? 0) + c.delta);
    if (e?.kind === 'change' && typeof e.counterId === 'number') spent.set(e.counterId, (spent.get(e.counterId) ?? 0) + (e.to - e.from));
  }
  for (const c of counters) {
    const id = newId();
    ids.set(c.id, id);
    evs.push({ k: 'cur', cur: id, name: String(c.name || 'Points').slice(0, 40), start: round2(c.value - (spent.get(c.id) ?? 0)) });
  }
  for (const e of log) {
    if (e?.kind === 'pick' && Array.isArray(e.b)) evs.push({ k: 'pick', page: e.page, b: e.b, label: String(e.label ?? ''), costs: (e.charges ?? []).map((c: any) => ({ delta: c.delta, cur: ids.get(c.counterId) ?? null })) });
    else if (e?.kind === 'roll') evs.push({ k: 'roll', f: String(e.f), parts: e.parts ?? [], mod: e.mod ?? 0, total: e.total });
    else if (e?.kind === 'note' && e.text) evs.push({ k: 'note', text: String(e.text) });
    else if (e?.kind === 'change' && ids.has(e.counterId)) evs.push({ k: 'adj', cur: ids.get(e.counterId)!, delta: round2(e.to - e.from) });
  }
  if (notes && !log.some((e) => e?.kind === 'note')) evs.push({ k: 'note', text: notes });
  push(run, ...evs);
}

// ---------------------------------------------------------------- shared build (link)

export interface SharedBuild { t: string; c: [string, number][]; p: [number, number, number, number, number, string, [number, number][]][] }

export function encodeBuild(st: RunState, title: string): string {
  const idx = new Map(st.currencies.map((c, i) => [c.id, i]));
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const b: SharedBuild = {
    t: title.slice(0, 60),
    c: st.currencies.map((c) => [c.name, c.start]),
    p: st.picks.map((p) => [p.page, r3(p.b[0]), r3(p.b[1]), r3(p.b[2]), r3(p.b[3]), p.label.slice(0, 40), p.costs.filter((c) => c.cur && idx.has(c.cur)).map((c) => [c.delta, idx.get(c.cur!)!] as [number, number])]),
  };
  const bytes = new TextEncoder().encode(JSON.stringify(b));
  let s = '';
  bytes.forEach((x) => { s += String.fromCharCode(x); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeBuild(code: string): SharedBuild | null {
  try {
    const s = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
    const b = JSON.parse(new TextDecoder().decode(Uint8Array.from(s, (ch) => ch.charCodeAt(0))));
    if (!b || !Array.isArray(b.c) || !Array.isArray(b.p)) return null;
    return b as SharedBuild;
  } catch { return null; }
}

export function importBuild(game: string, b: SharedBuild): string {
  const run = createRun(game, `Shared: ${b.t || 'build'}`.slice(0, 40));
  const curIds = b.c.map(() => newId());
  push(run,
    ...b.c.map(([name, start], i) => ({ k: 'cur', cur: curIds[i], name: String(name), start: Number(start) || 0 } as NewEv)),
    ...b.p.map(([page, x0, y0, x1, y1, label, costs]) => ({ k: 'pick', page, b: [x0, y0, x1, y1], label: String(label), costs: (costs ?? []).map(([delta, ci]) => ({ delta, cur: curIds[ci] ?? null })) } as NewEv)));
  return run;
}

// ---------------------------------------------------------------- text export

export function runAsText(st: RunState, title: string): string {
  const lines = [`${title} — ${st.run.name}`, st.currencies.map((c) => `${c.name}: ${fmt(c.value)} (of ${fmt(c.start)})`).join(' · '), ''];
  for (const j of st.journal) {
    if (j.undone) continue;
    const e = j.ev;
    if (e.k === 'pick') {
      const cost = e.costs.map((c) => `${signed(c.delta)} ${st.currencies.find((x) => x.id === c.cur)?.name ?? ''}`.trim()).join(', ');
      lines.push(`• ${e.label || 'choice'} (p.${e.page + 1})${cost ? ` — ${cost}` : ''}`);
    } else if (e.k === 'roll') lines.push(`🎲 ${e.f} = ${e.total}${e.parts.length > 1 ? ` [${e.parts.join('+')}]` : ''}`);
    else if (e.k === 'note') lines.push(`📝 ${e.text}`);
    else if (e.k === 'adj') lines.push(`± ${st.currencies.find((x) => x.id === e.cur)?.name ?? '?'} ${signed(e.delta)}`);
  }
  return lines.join('\n');
}

export function resetLab() { set(EMPTY); }
