// Notebook v2 storage: per game, runs of APPEND-ONLY events; balances and the build are derived.
// Spec: wiki/components/notebook-build-format.md (§3 data, §5 sections/pages, §6 views).
//
// Forward compatibility (spec §11): every event has `v`; unknown kinds and unknown fields are kept as
// they are (never dropped on save) and ignored by derive(), so discounts / requirements / limits can
// arrive later as new kinds or as fields in `x` without migrating anything.
//
// Where it lives: localStorage, one key per owner – `<prefix>` for a guest, `<prefix>.u.<user id>` for an
// account (the lab's prefix is `cafe_nb2_lab_v1`, the site's `nb2.data`). Logging in moves the guest's
// notebook into the account's. What the account has not acknowledged yet is queued per game (`pend`) and
// sent by sync.ts; merging devices = the union of events by id (notebook.go), so nothing is ever lost.

import { useSyncExternalStore } from 'react';
import { Cost, cardName, Cur, fmt, priceText, renderPick, renderSection, rollDice, round2, zoneText } from './format';

export const PALETTE = ['#4fc3f7', '#ffb74d', '#81c784', '#f06292', '#ba68c8', '#fff176', '#4db6ac', '#ff8a65'];

export interface Pos { page: number; y: number; x?: number } // page index + fraction of its height (+ of its width: notePins)
export interface CardRef { key: string; page: number; box?: [number, number, number, number]; up?: number } // up: the line is that upgrade of the card (Markup), not a take

interface Base { id: string; run: string; at: number; v: 2; x?: Record<string, unknown> }
export interface CurEv extends Base { k: 'cur'; cur: string; name: string; short: string[]; start: number; color: string; step?: number }
export interface SecEv extends Base { k: 'sec'; name: string; min?: number; max?: number }
export interface PickEv extends Base {
  k: 'pick'; label: string; costs: Cost[]; sec?: string; memo?: string;
  src: 'typed' | 'suggest' | 'bar' | 'tap' | 'import'; pos?: Pos; card?: CardRef;
}
export interface AdjEv extends Base { k: 'adj'; cur: string; delta: number; pos?: Pos }
export interface RollEv extends Base { k: 'roll'; f: string; parts: number[]; mod: number; total: number; pos?: Pos }
export interface NoteEv extends Base { k: 'note'; text: string; pos?: Pos; sec?: string } // sec: the line's section when written
export interface EditEv extends Base { k: 'edit'; target: string; label?: string; costs?: Cost[]; memo?: string; sec?: string | null; text?: string; pos?: Pos } // text: a note's; pos: its dot moved (notePins)
export interface DropEv extends Base { k: 'drop'; target: string }
export type Ev = CurEv | SecEv | PickEv | AdjEv | RollEv | NoteEv | EditEv | DropEv;
export type AnyEv = Ev | (Base & { k: string });

export interface Run {
  id: string; game: string; name: string; created: number;
  up?: number;                      // when the name / deletion last changed: the later one wins when devices merge
  del?: number;                     // deleted (kept: Undo, and the other devices must learn of it)
  from?: 'calc' | 'post' | 'text';  // came from the old calculator's save / a build in the comments / pasted text
  by?: string;                      // whose build it was (the comment's author)
  imp?: number;                     // when it came in
}
interface Pend { ev: string[]; runs: string[] }
interface Data {
  v: 1; runs: Run[]; events: AnyEv[]; active: Record<string, string>; view: 'build' | 'journal';
  rev?: Record<string, number>;     // per game: the account's revision this browser has seen
  pend?: Record<string, Pend>;      // per game: what the account has not acknowledged yet
}

export type NbData = Data;
const EMPTY: Data = { v: 1, runs: [], events: [], active: {}, view: 'build' };
let prefix = 'nb2.data'; // the lab switches to its own key (NotebookLab2: nbConfigure('cafe_nb2_lab_v1'))
let owner: string | null = null;
const keyOf = (o: string | null) => (o ? `${prefix}.u.${o}` : prefix);

let seq = 0;
export function newId(): string {
  const r = typeof crypto !== 'undefined' && crypto.getRandomValues ? crypto.getRandomValues(new Uint32Array(1))[0] : Math.floor(Math.random() * 2 ** 32);
  return `${Date.now().toString(36)}${(seq++ % 1296).toString(36).padStart(2, '0')}${r.toString(36).slice(0, 4)}`;
}

function load(key = keyOf(owner)): Data {
  try {
    const d = JSON.parse(localStorage.getItem(key) || 'null');
    if (!d || d.v !== 1) return EMPTY;
    // "Run N" (before 2026-11-04) → "Build N", the community's word
    const runs = Array.isArray(d.runs) ? d.runs.map((r: Run) => ({ ...r, name: r.name.replace(/^Run (\d+)$/, 'Build $1') })) : [];
    return { ...EMPTY, ...d, runs, events: Array.isArray(d.events) ? d.events : [] };
  } catch { return EMPTY; }
}
function persist(key: string, d: Data): boolean {
  try { localStorage.setItem(key, JSON.stringify(d)); return true; } catch { return false; } // full / private mode: memory only
}
let data: Data = typeof window !== 'undefined' ? load() : EMPTY;
let stored = true; // the last write reached localStorage (false: full or blocked – the page keeps it in memory)
const subs = new Set<() => void>();
function set(next: Data) {
  data = next;
  stored = persist(keyOf(owner), next);
  subs.forEach((f) => f());
}
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => { if (e.key === keyOf(owner)) { data = load(); subs.forEach((f) => f()); } });
}
export function useNb2() { return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => data, () => EMPTY); }
export function subscribeNb(f: () => void) { subs.add(f); return () => { subs.delete(f); }; }
export const snapshot = () => data;
export const nbStored = () => stored;
export const nbOwner = () => owner;
export function resetAll() { set(EMPTY); }
export function setView(view: Data['view']) { set({ ...data, view }); }

// The site: nbConfigure('nb2.data', user id). Logging in (guest → account) takes the guest's notebook along: it
// is merged into the account's and queued for upload; the guest key goes only once the merged copy is written.
export function nbConfigure(pre: string, uid: string | null = owner) {
  if (pre === prefix && uid === owner) return;
  const was = owner;
  prefix = pre;
  owner = uid;
  let next = load();
  const guestKey = keyOf(null);
  if (!was && uid) {
    const guest = load(guestKey);
    if (guest.runs.length || guest.events.length) {
      next = absorb(next, guest);
      if (persist(keyOf(uid), next)) { try { localStorage.removeItem(guestKey); } catch { /* keep it */ } }
    }
  }
  data = next;
  subs.forEach((f) => f());
}
export const nbSetOwner = (uid: string | null) => nbConfigure(prefix, uid);

const byAt = (a: AnyEv, b: AnyEv) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const gameOfRun = (d: Data, run: string) => d.runs.find((r) => r.id === run)?.game;
function addPend(d: Data, game: string | undefined, ev: string[], runs: string[]): Data['pend'] {
  if (!game || (!ev.length && !runs.length)) return d.pend;
  const p = d.pend?.[game] ?? { ev: [], runs: [] };
  return { ...d.pend, [game]: { ev: [...p.ev, ...ev], runs: runs.length ? [...new Set([...p.runs, ...runs])] : p.runs } };
}
// everything of `from` joins `into`, queued as not yet in the account
function absorb(into: Data, from: Data): Data {
  const ids = new Set(into.events.map((e) => e.id));
  const have = new Set(into.runs.map((r) => r.id));
  const runs = [...into.runs, ...from.runs.filter((r) => !have.has(r.id))];
  const events = [...into.events, ...from.events.filter((e) => !ids.has(e.id))].sort(byAt);
  let out: Data = { ...into, runs, events, active: { ...into.active, ...from.active } };
  const games = new Map(runs.map((r) => [r.id, r.game]));
  const by = new Map<string, Pend>();
  for (const r of from.runs) { const p = by.get(r.game) ?? { ev: [], runs: [] }; p.runs.push(r.id); by.set(r.game, p); }
  for (const e of from.events) { const g = games.get(e.run); if (!g) continue; const p = by.get(g) ?? { ev: [], runs: [] }; p.ev.push(e.id); by.set(g, p); }
  for (const [g, p] of by) out = { ...out, pend: addPend(out, g, p.ev, p.runs) };
  return out;
}

// ---------------------------------------------------------------- sync bookkeeping (sync.ts sends, these keep)

export interface NbOut { game: string; since: number; runs: Run[]; events: AnyEv[] }
// what to send: per game, the runs and events the account has not acknowledged (plus the revision seen)
export function nbOutbox(): NbOut[] {
  const out: NbOut[] = [];
  const evById = new Map(data.events.map((e) => [e.id, e]));
  for (const [game, p] of Object.entries(data.pend ?? {})) {
    const events = p.ev.map((id) => evById.get(id)).filter((e): e is AnyEv => !!e);
    const runs = data.runs.filter((r) => p.runs.includes(r.id));
    if (events.length || runs.length) out.push({ game, since: data.rev?.[game] ?? 0, runs, events });
  }
  return out;
}
export const nbRev = (game: string) => data.rev?.[game] ?? 0;
// the account answered for a game: take what this browser lacked, forget what it acknowledged. reset = the account
// knew less than this browser had seen (its copy was lost): everything of the game goes up again.
export function nbAccepted(game: string, sent: { ev: string[]; runs: string[] }, got: { rev: number; runs: Run[]; events: AnyEv[]; reset?: boolean }) {
  const ids = new Set(data.events.map((e) => e.id));
  const add = got.events.filter((e) => e && typeof e.id === 'string' && typeof e.run === 'string' && typeof e.at === 'number' && !ids.has(e.id));
  const events = add.length ? [...data.events, ...add].sort(byAt) : data.events;
  let runs = data.runs;
  for (const r of got.runs) {
    if (!r || typeof r.id !== 'string' || r.game !== game) continue;
    const i = runs.findIndex((x) => x.id === r.id);
    if (i < 0) runs = [...runs, r];
    else if ((r.up ?? 0) > (runs[i].up ?? 0)) runs = runs.map((x, k) => (k === i ? r : x));
  }
  const p = data.pend?.[game] ?? { ev: [], runs: [] };
  const sentEv = new Set(sent.ev);
  const sentRuns = new Set(sent.runs);
  let left: Pend = { ev: p.ev.filter((id) => !sentEv.has(id)), runs: p.runs.filter((id) => !sentRuns.has(id)) };
  if (got.reset) {
    const mine = new Set(runs.filter((r) => r.game === game).map((r) => r.id));
    left = { ev: events.filter((e) => mine.has(e.run)).map((e) => e.id), runs: [...mine] };
  }
  const pend = { ...data.pend };
  if (left.ev.length || left.runs.length) pend[game] = left; else delete pend[game];
  set({ ...data, runs, events, rev: { ...data.rev, [game]: got.rev }, pend });
}

// ---------------------------------------------------------------- runs

export function runsOf(game: string) { return data.runs.filter((r) => r.game === game && !r.del); }
export function activeRun(d: Data, game: string): string | null {
  const a = d.active[game];
  if (a && d.runs.some((r) => r.id === a && !r.del)) return a;
  const rs = d.runs.filter((r) => r.game === game && !r.del);
  return rs.length ? rs[rs.length - 1].id : null;
}
function freeName(game: string, base: string) {
  const taken = new Set(runsOf(game).map((r) => r.name));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`)) return `${base} ${i}`;
}
export function newRun(game: string): string {
  const id = newId();
  const taken = new Set(runsOf(game).map((r) => r.name));
  let n = runsOf(game).length + 1;
  while (taken.has(`Build ${n}`)) n++;
  const run: Run = { id, game, name: `Build ${n}`, created: Date.now() };
  set({ ...data, runs: [...data.runs, run], active: { ...data.active, [game]: id }, pend: addPend(data, game, [], [id]) });
  return id;
}
export function ensureRun(game: string) { return activeRun(data, game) ?? newRun(game); }
export function switchRun(game: string, run: string) { set({ ...data, active: { ...data.active, [game]: run } }); }
function patchRun(run: string, p: Partial<Run>) {
  const r = data.runs.find((x) => x.id === run);
  if (!r) return;
  const next = { ...r, ...p, up: Math.max(Date.now(), (r.up ?? 0) + 1) };
  if (p.del === undefined && 'del' in p) delete next.del;
  set({ ...data, runs: data.runs.map((x) => (x.id === run ? next : x)), pend: addPend(data, r.game, [], [run]) });
}
export function renameRun(run: string, name: string) {
  const r = data.runs.find((x) => x.id === run);
  const n = name.replace(/\s+/g, ' ').trim().slice(0, 60);
  if (r && n && n !== r.name) patchRun(run, { name: n });
}
// a deleted build is only marked: Undo brings it back, the account learns of it like of a rename
export function deleteRun(run: string) { patchRun(run, { del: Date.now() }); }
export function restoreRun(run: string) {
  const r = data.runs.find((x) => x.id === run);
  patchRun(run, { del: undefined });
  if (r) set({ ...data, active: { ...data.active, [r.game]: run } });
}

type New<E> = E extends Ev ? Omit<E, 'id' | 'run' | 'at' | 'v'> : never;
export type NewEv = New<Ev>;
export function push(run: string, ...evs: NewEv[]): Ev[] {
  const at = Date.now();
  const made = evs.map((e, i) => ({ ...e, id: newId(), run, at: at + i, v: 2 } as Ev));
  set({ ...data, events: [...data.events, ...made], pend: addPend(data, gameOfRun(data, run), made.map((e) => e.id), []) });
  return made;
}
// a whole build arriving at once (the old calculator's save, a build from the comments, pasted text): one write,
// it becomes the open build of its game
export function addRun(game: string, meta: Omit<Run, 'id' | 'game' | 'created'>, evs: NewEv[], open = true): string {
  const id = newId();
  const now = Date.now();
  const run: Run = { ...meta, id, game, name: freeName(game, meta.name.slice(0, 60) || 'Build'), created: now };
  const made = evs.map((e, i) => ({ ...e, id: newId(), run: id, at: now + i, v: 2 } as Ev));
  const d: Data = { ...data, runs: [...data.runs, run], events: [...data.events, ...made], active: open ? { ...data.active, [game]: id } : data.active };
  set({ ...d, pend: addPend(d, game, made.map((e) => e.id), [id]) });
  return id;
}

// ---------------------------------------------------------------- derive

export interface CurState extends Cur { value: number }
export interface Line { // one row of the build: a card (all its takes), an unnamed bar entry, adjustments, a roll or a note
  key: string; label: string; memo: string; costs: Cost[]; times: number; ids: string[];
  sec?: string; page?: number; pos?: Pos; card?: CardRef; unnamed?: boolean; adjust?: boolean; order: number;
  last: number;                                           // the latest event in it: "newest last" order while playing
  roll?: { total: number; parts: number[]; mod: number }; // label = the formula
  note?: boolean;                                         // label = the note's text; never in the post
}
export interface DeriveOpts {
  memos?: boolean; // lab takeMemos: a ×N line keeps every take's comment ("a · b"), not only the first one's
}
export interface Group { title: string | null; sec?: SecEv; count: number; lines: Line[] }
export interface JournalItem { ev: Ev; dropped: boolean; text: string }
export interface State {
  run: Run; curs: CurState[]; secs: SecEv[]; groups: Group[]; journal: JournalItem[];
  lastLive: Ev | null; currentSec: string | null; labels: string[];
}

export function derive(d: Data, runId: string, opts: DeriveOpts = {}): State | null {
  const run = d.runs.find((r) => r.id === runId);
  if (!run) return null;
  const evs = d.events.filter((e) => e.run === runId) as Ev[];
  const dropped = droppedOf(evs);

  const curs = new Map<string, CurState>();
  const secs = new Map<string, SecEv>();
  const picks = new Map<string, PickEv>();
  const notes = new Map<string, NoteEv>();
  let currentSec: string | null = null;
  for (const e of evs) {
    if (e.k === 'note') notes.set(e.id, e); // removed ones too: the journal shows their last text, a restore brings it back
    if (dropped.has(e.id)) continue;
    if (e.k === 'cur') {
      const prev = curs.get(e.cur);
      curs.set(e.cur, { id: e.cur, name: e.name, short: e.short, start: e.start, color: e.color, ...(e.step ? { step: e.step } : {}), value: prev ? prev.value - prev.start + e.start : e.start });
    } else if (e.k === 'sec') { secs.set(e.name.toLowerCase(), e); currentSec = e.name; }
    else if (e.k === 'pick') picks.set(e.id, e);
  }
  // edits apply in order (later wins per field)
  for (const e of evs) {
    if (e.k !== 'edit' || dropped.has(e.id)) continue;
    const n = notes.get(e.target);
    if (n) { notes.set(n.id, { ...n, ...(e.text != null ? { text: e.text } : {}), ...(e.pos ? { pos: e.pos } : {}), ...(e.sec !== undefined ? { sec: e.sec ?? undefined } : {}) }); continue; }
    const p = picks.get(e.target);
    if (!p) continue;
    picks.set(p.id, { ...p, ...(e.label != null ? { label: e.label } : {}), ...(e.costs ? { costs: e.costs } : {}), ...(e.memo != null ? { memo: e.memo } : {}), ...(e.sec !== undefined ? { sec: e.sec ?? undefined } : {}), ...(e.pos ? { pos: e.pos } : {}) });
  }
  const add = (c: Cost) => { const s = curs.get(c.cur); if (s) s.value = round2(s.value + c.delta); };
  const live: PickEv[] = [];
  const adjSum = new Map<string, number>();
  const adjIds: string[] = [];
  for (const e of evs) {
    if (dropped.has(e.id)) continue;
    if (e.k === 'pick') { const p = picks.get(e.id)!; p.costs.forEach(add); live.push(p); }
    if (e.k === 'adj') { add(e); adjSum.set(e.cur, round2((adjSum.get(e.cur) ?? 0) + e.delta)); adjIds.push(e.id); }
  }
  const curList = [...curs.values()];

  // build lines: named picks merge by section+label (×n); unnamed bar entries stay one per event
  const lines = new Map<string, Line>();
  const at = new Map(evs.map((e, i) => [e.id, i]));
  live.forEach((p) => {
    const order = at.get(p.id) ?? 0;
    const unnamed = !p.label;
    const key = unnamed ? p.id : `${(p.sec ?? '').toLowerCase()}|${p.label.toLowerCase()}`;
    const l = lines.get(key);
    if (l) {
      l.times += 1; l.ids.push(p.id); l.last = Math.max(l.last, order);
      for (const c of p.costs) { const x = l.costs.find((y) => y.cur === c.cur); if (x) x.delta = round2(x.delta + c.delta); else l.costs.push({ ...c }); }
      // takeMemos: "Companion -10p Alice" + "Companion -10p Bob" → "×2 … Alice · Bob"; an edited line (each take
      // got the joined text) shows it once
      if (opts.memos && p.memo) {
        const have = l.memo.split(' · ');
        const add = p.memo.split(' · ').filter((m) => m && !have.includes(m));
        if (add.length) l.memo = [l.memo, ...add].filter(Boolean).join(' · ');
      }
      return;
    }
    lines.set(key, {
      key, label: p.label, memo: p.memo ?? '', costs: p.costs.map((c) => ({ ...c })), times: 1, ids: [p.id], sec: p.sec,
      page: p.card?.page ?? p.pos?.page, pos: p.pos, card: p.card, unnamed, order, last: order,
    });
  });
  // rolls: a line each, where they were rolled (the UI decides whether the build shows them)
  for (const e of evs) {
    if (e.k !== 'roll' || dropped.has(e.id)) continue;
    lines.set(e.id, {
      key: e.id, label: e.f, memo: '', costs: [], times: 1, ids: [e.id], page: e.pos?.page, pos: e.pos, order: at.get(e.id) ?? 0, last: at.get(e.id) ?? 0,
      roll: { total: e.total, parts: e.parts, mod: e.mod },
    });
  }
  // notes: a line each, where (and in which section) they were written; the UI decides whether the build shows them
  for (const e of evs) {
    if (e.k !== 'note' || dropped.has(e.id)) continue;
    const n = notes.get(e.id) ?? e;
    if (!n.text.trim()) continue;
    const o = at.get(e.id) ?? 0;
    lines.set(e.id, { key: e.id, label: n.text, memo: '', costs: [], times: 1, ids: [e.id], sec: n.sec, page: n.pos?.page, pos: n.pos, order: o, last: o, note: true });
  }

  // grouping: own/OCR section → page (fallback, only for entries with neither) → no header
  const groups: Group[] = [];
  const bySec = new Map<string, Group>();
  const secOrder = [...secs.values()];
  for (const s of secOrder) { const g: Group = { title: s.name, sec: s, count: 0, lines: [] }; bySec.set(s.name.toLowerCase(), g); }
  const byPage = new Map<number, Group>();
  const loose: Group = { title: null, count: 0, lines: [] };
  const inGameOrder = (a: Line, b: Line) => (a.page != null && b.page != null && a.page !== b.page ? a.page - b.page
    : a.pos && b.pos && a.page === b.page ? a.pos.y - b.pos.y : a.order - b.order);
  for (const l of lines.values()) {
    let g = l.sec ? bySec.get(l.sec.toLowerCase()) : undefined;
    if (l.sec && !g) { g = { title: l.sec, count: 0, lines: [] }; bySec.set(l.sec.toLowerCase(), g); }
    if (!g && l.page != null) {
      g = byPage.get(l.page);
      if (!g) { g = { title: `Page ${l.page + 1}`, count: 0, lines: [] }; byPage.set(l.page, g); }
    }
    (g ?? loose).lines.push(l);
    if (!l.roll && !l.note) (g ?? loose).count += l.times;
  }
  // sections stand where the game has them: by their topmost line (page, then height), "Page N" ones among them;
  // a section with no place at all (typed, nothing on a page yet) keeps its turn after the placed ones
  const at0 = (g: Group): [number, number] | null => g.lines.reduce<[number, number] | null>((b, l) => {
    if (l.page == null) return b;
    const y = l.pos && l.pos.page === l.page ? l.pos.y : 0;
    return !b || l.page < b[0] || (l.page === b[0] && y < b[1]) ? [l.page, y] : b;
  }, null);
  const placed = [...bySec.values(), ...byPage.values()].map((g, i) => ({ g, i, at: at0(g) }));
  placed.sort((a, b) => (a.at && b.at ? a.at[0] - b.at[0] || a.at[1] - b.at[1] || a.i - b.i : a.at ? -1 : b.at ? 1 : a.i - b.i));
  if (loose.lines.length) groups.push(loose);
  placed.forEach(({ g }) => groups.push(g));
  groups.forEach((g) => g.lines.sort(inGameOrder));
  const adjCosts = [...adjSum.entries()].filter(([, v]) => v).map(([cur, delta]) => ({ cur, delta }));
  if (adjCosts.length) {
    const last = Math.max(...adjIds.map((id) => at.get(id) ?? 0));
    const g: Group = { title: null, count: 0, lines: [{ key: 'adjust', label: 'Adjustments', memo: '', costs: adjCosts, times: 1, ids: adjIds, adjust: true, order: 1e9, last }] };
    groups.push(g);
  }

  const journal: JournalItem[] = evs.filter((e) => e.k !== 'drop' && e.k !== 'edit').map((e) => ({ ev: e, dropped: dropped.has(e.id), text: evText(e, picks, notes, curList) }));
  // rolls are history, not entries: Undo after a quick roll takes back the points, not the roll
  const lastLive = [...evs].reverse().find((e) => (e.k === 'pick' || e.k === 'adj' || e.k === 'note' || e.k === 'sec') && !dropped.has(e.id)) ?? null;
  const labels = [...new Set(live.filter((p) => p.label).map((p) => p.label))];
  return { run, curs: curList, secs: secOrder, groups, journal, lastLive, currentSec, labels };
}

// drop of a drop = restore; the latest decides
function droppedOf(evs: Ev[]): Set<string> {
  const dropped = new Set<string>();
  const drops = evs.filter((e): e is DropEv => e.k === 'drop');
  for (let i = drops.length - 1; i >= 0; i--) if (!dropped.has(drops[i].id)) dropped.add(drops[i].target);
  return dropped;
}

// The live takes of a build, one per pick, as the build has them now (edits applied), in the order of taking.
// hand: the player changed its price or comment by hand. An edit marked x.auto was made by the page (the card's
// price followed the markup or a discount) and is not the player's.
export function livePicks(d: Data, runId: string): { pick: PickEv; hand: boolean }[] {
  const evs = d.events.filter((e) => e.run === runId) as Ev[];
  const dropped = droppedOf(evs);
  const out = new Map<string, { pick: PickEv; hand: boolean }>();
  for (const e of evs) if (e.k === 'pick' && !dropped.has(e.id)) out.set(e.id, { pick: e, hand: false });
  const same = (a: Cost[], b: Cost[]) => a.length === b.length && a.every((c, i) => c.cur === b[i].cur && c.delta === b[i].delta);
  for (const e of evs) {
    if (e.k !== 'edit' || dropped.has(e.id)) continue;
    const p = out.get(e.target);
    if (!p) continue;
    if (!e.x?.auto && ((e.costs && !same(e.costs, p.pick.costs)) || (e.memo != null && e.memo !== (p.pick.memo ?? '')))) p.hand = true;
    p.pick = { ...p.pick, ...(e.label != null ? { label: e.label } : {}), ...(e.costs ? { costs: e.costs } : {}), ...(e.memo != null ? { memo: e.memo } : {}) };
  }
  return [...out.values()];
}

function evText(e: Ev, picks: Map<string, PickEv>, notes: Map<string, NoteEv>, curs: Cur[]): string {
  switch (e.k) {
    case 'pick': { const p = picks.get(e.id) ?? e; return renderPick(p.label || (p.pos ? `(p.${p.pos.page + 1})` : '(unnamed)'), p.costs, 1, p.memo ?? '', curs); }
    case 'adj': return priceText([e], curs);
    case 'roll': return `${e.f} = ${e.total}${rollParts(e)}`;
    case 'note': return `! ${(notes.get(e.id) ?? e).text}`;
    case 'sec': return renderSection(e.name, e.min, e.max);
    case 'cur': return `${e.name} (${e.short[0] ?? ''}) start ${fmt(e.start)}`;
    default: return '';
  }
}

// " (5+3+1+3) +2": the modifier apart, it is not one more die
export function rollParts(r: { parts: number[]; mod: number }): string {
  if (r.parts.length < 2 && !r.mod) return '';
  return ` (${r.parts.join('+')})${r.mod ? ` ${r.mod > 0 ? '+' : '−'}${Math.abs(r.mod)}` : ''}`;
}

// mdLine: like markdown – a card in brackets; a note is a paragraph of its own (empty lines around it, its markdown as
// typed); a comment's further lines follow its card with no empty line between (the loader glues them back)
export function lineTextMd(l: Line, curs: Cur[]): string {
  if (l.note) return l.label.replace(/\n{2,}/g, '\n'); // an empty line inside would split it in two on the way back
  if (l.roll || l.unnamed || l.adjust) return lineText(l, curs);
  return [cardName(l.label), l.costs.length || l.times > 1 ? zoneText(l.costs, l.times, curs) : '', l.memo.replace(/\n{2,}/g, '\n')].filter(Boolean).join(' ');
}
export function lineText(l: Line, curs: Cur[]): string {
  if (l.roll) return `🎲 ${l.label} = ${l.roll.total}${rollParts(l.roll)}`;
  if (l.note) return `! ${l.label}`;
  const label = l.unnamed ? (l.pos ? `(p.${l.pos.page + 1})` : '(unnamed)') : l.label;
  return renderPick(label, l.costs, l.times, l.memo, curs);
}

export function secTitle(g: Group): string {
  if (!g.sec || (g.sec.min == null && g.sec.max == null)) return g.title ?? '';
  const need = g.sec.min ?? g.sec.max!;
  return `${renderSection(g.sec.name, g.sec.min, g.sec.max).slice(3)} (${g.count}/${need})`;
}
export function secStatus(g: Group): 'ok' | 'short' | 'over' | null {
  if (!g.sec || (g.sec.min == null && g.sec.max == null)) return null;
  if (g.sec.max != null && g.count > g.sec.max) return 'over';
  if (g.sec.min != null && g.count < g.sec.min) return 'short';
  return 'ok';
}

// ---------------------------------------------------------------- ops

export function freeColor(st: State | null): string {
  const used = new Set((st?.curs ?? []).map((c) => c.color));
  return PALETTE.find((c) => !used.has(c)) ?? PALETTE[(st?.curs.length ?? 0) % PALETTE.length];
}
export function addCurrency(run: string, st: State | null, name: string, short: string, start: number, color?: string, unnamed = false): string {
  const cur = newId();
  push(run, { k: 'cur', cur, name: name.slice(0, 30) || (unnamed ? '' : 'Points'), short: short ? [short.toLowerCase()] : [], start, color: color ?? freeColor(st) });
  return cur;
}
// returns the event ids (dropping them = Undo)
export function patchCurrency(run: string, c: CurState, p: Partial<Pick<Cur, 'name' | 'short' | 'start' | 'color' | 'step'>>): string[] {
  const step = p.step ?? c.step;
  return push(run, { k: 'cur', cur: c.id, name: p.name ?? c.name, short: p.short ?? c.short, start: p.start ?? c.start, color: p.color ?? c.color, ...(step && step !== 1 ? { step } : {}) }).map((e) => e.id);
}

// What removing a currency takes along: entries priced ONLY in it go, mixed ones lose that price.
function removalPlan(run: string, st: State, cur: string): NewEv[] {
  const evs = data.events.filter((e) => e.run === run) as Ev[];
  const dropped = droppedOf(evs);
  const out: NewEv[] = [];
  for (const e of evs) {
    if (dropped.has(e.id)) continue;
    if ((e.k === 'cur' || e.k === 'adj') && e.cur === cur) out.push({ k: 'drop', target: e.id });
  }
  for (const l of st.groups.flatMap((g) => g.lines)) {
    if (l.adjust || !l.costs.some((c) => c.cur === cur)) continue;
    const rest = l.costs.filter((c) => c.cur !== cur).map((c) => ({ cur: c.cur, delta: round2(c.delta / l.times) }));
    for (const id of l.ids) out.push(rest.length ? { k: 'edit', target: id, costs: rest } : { k: 'drop', target: id });
  }
  return out;
}
// entries (takes, adjustments) that go with the currency
export function removalCount(run: string, st: State, cur: string): number {
  return removalPlan(run, st, cur).filter((e) => !(e.k === 'drop' && data.events.some((x) => x.id === e.target && x.k === 'cur'))).length;
}
// returns the ids to drop for Undo (drop of a drop restores, a dropped edit no longer applies)
export function removeCurrency(run: string, st: State, cur: string): string[] {
  return push(run, ...removalPlan(run, st, cur)).map((e) => e.id);
}
// "p" → Points from now on (the player answered the orange question once)
export function teachUnit(run: string, c: CurState, unit: string) {
  const u = unit.toLowerCase();
  if (!u || c.short.includes(u)) return;
  patchCurrency(run, c, { short: [...c.short, u] });
}

export function addPick(run: string, p: { label: string; costs: Cost[]; times: number; memo: string; sec: string | null; src: PickEv['src']; pos?: Pos; card?: CardRef }) {
  const n = Math.max(1, p.times);
  const per = p.costs.map((c) => ({ cur: c.cur, delta: round2(c.delta / n) }));
  const one = { k: 'pick' as const, label: p.label, costs: per, src: p.src, ...(p.sec ? { sec: p.sec } : {}), ...(p.memo ? { memo: p.memo } : {}), ...(p.pos ? { pos: p.pos } : {}), ...(p.card ? { card: p.card } : {}) };
  return push(run, ...Array.from({ length: n }, () => one)).map((e) => e.id);
}

// Replace a build line with what the player typed: edits for kept takes, drops/adds for the count.
export function editLine(run: string, l: Line, next: { label: string; costs: Cost[]; times: number; memo: string }) {
  const n = Math.max(1, next.times);
  const per = next.costs.map((c) => ({ cur: c.cur, delta: round2(c.delta / n) }));
  const evs: NewEv[] = [];
  // the comment left as it was: every take keeps its own (a fixed price must not merge "Alice" and "Bob" of a ×2)
  const memo = next.memo === l.memo ? {} : { memo: next.memo };
  l.ids.slice(0, n).forEach((id) => evs.push({ k: 'edit', target: id, label: next.label, costs: per, ...memo }));
  l.ids.slice(n).forEach((id) => evs.push({ k: 'drop', target: id }));
  for (let i = l.ids.length; i < n; i++) evs.push({ k: 'pick', label: next.label, costs: per, src: 'typed', ...(l.sec ? { sec: l.sec } : {}), ...(next.memo ? { memo: next.memo } : {}), ...(l.pos ? { pos: l.pos } : {}), ...(l.card ? { card: l.card } : {}) });
  push(run, ...evs);
}
export function editNote(run: string, id: string, text: string) { push(run, { k: 'edit', target: id, text }); }
// notePins: a dot dragged to another place – every take of the line moves with it
// buildTools: entries into a section (null = out of any); returns the edits' ids (dropping them = Undo). Picks and
// notes only: a roll or the adjustments have no section of their own
export function moveToSec(run: string, ids: string[], sec: string | null): string[] {
  return ids.length ? push(run, ...ids.map((target) => ({ k: 'edit' as const, target, sec }))).map((e) => e.id) : [];
}
export function movePlace(run: string, ids: string[], pos: Pos) { push(run, ...ids.map((target) => ({ k: 'edit' as const, target, pos }))); }
// returns the drop events' ids: dropping THEM brings the entries back (Undo)
export function dropIds(run: string, ids: string[]): string[] { return push(run, ...ids.map((target) => ({ k: 'drop' as const, target }))).map((e) => e.id); }
export function logRoll(run: string, f: string, pos?: Pos | null): RollEv | null {
  const res = rollDice(f);
  if (!res) return null;
  return push(run, { k: 'roll', f, parts: res.parts, mod: res.mod, total: res.total, ...(pos ? { pos } : {}) })[0] as RollEv;
}
export function undoLast(run: string, st: State) { if (st.lastLive) dropIds(run, [st.lastLive.id]); }
export function restore(run: string, id: string) {
  const d = [...data.events].reverse().find((e) => e.run === run && e.k === 'drop' && (e as DropEv).target === id);
  if (d) push(run, { k: 'drop', target: d.id });
}

// ---------------------------------------------------------------- text of the build (post) and back

export function buildText(st: State, title: string, link: string, rolls = false, notes = false, md = false): string {
  return [`${title} – ${st.run.name}`, ...(link ? [link] : []), ...buildBody(st, rolls, { notes, md })].join('\n').replace(/\n{3,}/g, '\n\n');
}
// the build without its header: "Start: …", the sections and their lines, "Total: …" (share.ts reads it back).
// tags: each line ends with where it was made – "[p.3 42%]" (page, height on it) – for the notebook that loads it;
// notes: the "!" lines too – part of the build since round 9 (the author's 04.11 "clean result" keeps out the
// journal: fixes, undos, struck entries – not the notes); the post and the copy take them as the build shows them
export function buildBody(st: State, rolls = false, o: { tags?: boolean; notes?: boolean; md?: boolean } = {}): string[] {
  const out: string[] = [];
  if (st.curs.length) out.push(`Start: ${st.curs.map((c) => `${c.name} ${fmt(c.start)}${c.short[0] ? ` (${c.short[0]})` : ''}`).join(' · ')}`);
  for (const g of st.groups) {
    const ls = g.lines.filter((l) => (o.notes || !l.note) && (rolls || !l.roll));
    if (!ls.length) continue;
    out.push('');
    if (g.title) out.push(`## ${secTitle(g)}`);
    for (const l of ls) {
      if (o.md && l.note && out[out.length - 1] !== '') out.push(''); // a note is its own paragraph
      out.push((l.adjust ? `Adjustments ${priceText(l.costs, st.curs)}` : o.md ? lineTextMd(l, st.curs) : lineText(l, st.curs)) + (o.tags ? posTag(l) : ''));
      if (o.md && l.note) out.push('');
    }
  }
  if (st.curs.length) out.push('', `Total: ${st.curs.map((c) => `${c.name} ${fmt(c.value)}`).join(' · ')}`);
  return out;
}
// where a line was made: its card's box (OCR), the place it was typed at, else its page's top
export function placeOfLine(l: Line): Pos | null {
  return l.card?.box ? { page: l.card.page, y: l.card.box[1] } : l.pos ?? (l.page != null ? { page: l.page, y: 0 } : null);
}
export function posTag(l: Line): string {
  const p = l.adjust ? null : placeOfLine(l);
  const pc = (v: number) => Math.max(0, Math.min(100, Math.round(v * 100)));
  return p ? ` [p.${p.page + 1} ${pc(p.y)}%${p.x != null ? ` x${pc(p.x)}` : ''}]` : '';
}

export { zoneText };
