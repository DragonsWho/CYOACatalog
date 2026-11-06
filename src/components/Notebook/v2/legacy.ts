// The old calculator's saves → notebook builds. The site's CYOA Calc (CyoaPage/CyoaCompanionDrawer) and the static
// labs kept one save per game in this browser: `cyoa_save_<game id>` = {counters, notes} (labs: + `log`, or lab3's
// {picks, rolls, notes}). Each real save becomes a build "Old calculator" of its game, marked `from: 'calc'`.
//
// Nothing is lost, whenever the player comes back (a month later is fine): the old key is only read, never changed
// or removed; a save is taken once per content (`<prefix>.legacy` keeps a hash per key), so a save that changes later
// (an old tab still open) comes in again as one more build instead of being skipped. The calculator wrote its
// default (Points 100, no notes) on every static game page a visitor merely opened – those are not builds.

import { autoShort, Cost, Cur, round2 } from './format';
import { addRun, nbStored, NewEv, PALETTE } from './store';

const SAVE = 'cyoa_save_';
const NOTE_MAX = 2000; // one note line; a longer line of the old notes goes on in the next one

/* eslint-disable @typescript-eslint/no-explicit-any */
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return `${s.length}:${(h >>> 0).toString(36)}`;
}

// the calculator's untouched default: what every visited static game page left behind
export function trivialSave(p: any): boolean {
  if (!p || typeof p !== 'object') return true;
  const counters = Array.isArray(p.counters) ? p.counters.filter((c: any) => c && isNum(c.value)) : [];
  const notes = typeof p.notes === 'string' ? p.notes.trim() : '';
  const log = Array.isArray(p.log) ? p.log : [];
  const picks = Array.isArray(p.picks) ? p.picks : [];
  const rolls = Array.isArray(p.rolls) ? p.rolls : [];
  if (notes || log.length || picks.length || rolls.length) return false;
  return counters.length === 0 || (counters.length === 1 && String(counters[0].name ?? '') === 'Points' && counters[0].value === 100);
}

function noteLines(text: string): string[] {
  const out: string[] = [];
  for (const line of text.replace(/\r/g, '').split('\n')) {
    const t = line.replace(/\s+$/, '');
    if (!t.trim()) continue;
    for (let i = 0; i < t.length; i += NOTE_MAX) out.push(t.slice(i, i + NOTE_MAX));
  }
  return out;
}

// One old save → the events of a build. Values were current values: they become the start (minus what a lab's
// journal spent, so the journal's entries land on the same balance again).
export function saveToEvents(p: any): NewEv[] {
  const counters: any[] = Array.isArray(p?.counters) ? p.counters.filter((c: any) => c && isNum(c.value)) : [];
  const log: any[] = Array.isArray(p?.log) ? p.log : [];
  const picks: any[] = Array.isArray(p?.picks) ? p.picks : [];
  const rolls: any[] = Array.isArray(p?.rolls) ? p.rolls : [];
  const notes = typeof p?.notes === 'string' ? p.notes : '';

  const spent = new Map<number, number>();
  const spend = (id: unknown, d: unknown) => { if (isNum(id) && isNum(d)) spent.set(id, round2((spent.get(id) ?? 0) + d)); };
  for (const e of log) {
    if (e?.kind === 'pick' && Array.isArray(e.charges)) for (const c of e.charges) spend(c?.counterId, c?.delta);
    if (e?.kind === 'change' && isNum(e.from) && isNum(e.to)) spend(e.counterId, e.to - e.from);
  }
  for (const x of picks) spend(x?.counterId, x?.delta);

  const evs: NewEv[] = [];
  const curs: Cur[] = [];
  const ids = new Map<number, string>();
  counters.forEach((c, i) => {
    const cur = `c${i}${Math.random().toString(36).slice(2, 6)}`;
    const name = (String(c.name ?? '').trim() || 'Points').slice(0, 30);
    const short = autoShort(name, curs);
    const one: Cur = { id: cur, name, short: [short], start: round2(c.value - (spent.get(c.id) ?? 0)), color: PALETTE[i % PALETTE.length] };
    curs.push(one);
    if (isNum(c.id)) ids.set(c.id, cur);
    evs.push({ k: 'cur', cur, name, short: [short], start: one.start, color: one.color });
  });
  const costsOf = (charges: any[]): Cost[] => charges
    .filter((c) => c && isNum(c.delta) && ids.has(c.counterId)).map((c) => ({ cur: ids.get(c.counterId)!, delta: c.delta }));
  const posOf = (page: unknown, b: unknown) => (isNum(page) && Array.isArray(b) && b.length === 4 && b.every(isNum)
    ? { page, y: Math.round(((b[1] + b[3]) / 2) * 1000) / 1000 } : undefined);

  for (const e of log) {
    const memo = typeof e?.note === 'string' && e.note.trim() ? e.note.trim().slice(0, 2000) : undefined;
    if (e?.kind === 'pick') {
      const pos = posOf(e.page, e.b);
      evs.push({ k: 'pick', label: String(e.label ?? '').slice(0, 80), costs: costsOf(Array.isArray(e.charges) ? e.charges : []), src: 'import', ...(pos ? { pos } : {}), ...(memo ? { memo } : {}) });
    } else if (e?.kind === 'roll' && isNum(e.total)) {
      evs.push({ k: 'roll', f: String(e.f ?? 'd20').slice(0, 20), parts: Array.isArray(e.parts) ? e.parts.filter(isNum) : [e.total], mod: isNum(e.mod) ? e.mod : 0, total: e.total });
    } else if (e?.kind === 'note' && typeof e.text === 'string') {
      for (const t of noteLines(e.text)) evs.push({ k: 'note', text: t });
    } else if (e?.kind === 'change' && ids.has(e.counterId) && isNum(e.from) && isNum(e.to)) {
      evs.push({ k: 'adj', cur: ids.get(e.counterId)!, delta: round2(e.to - e.from) });
    }
  }
  for (const x of picks) {
    const pos = posOf(x?.page, x?.b);
    const costs = isNum(x?.delta) && ids.has(x.counterId) ? [{ cur: ids.get(x.counterId)!, delta: x.delta }] : [];
    evs.push({ k: 'pick', label: String(x?.label ?? '').slice(0, 80), costs, src: 'import', ...(pos ? { pos } : {}) });
  }
  for (const r of rolls) if (isNum(r?.total)) evs.push({ k: 'roll', f: String(r.f ?? 'd20').slice(0, 20), parts: Array.isArray(r.parts) ? r.parts.filter(isNum) : [r.total], mod: isNum(r.mod) ? r.mod : 0, total: r.total });
  // the calculator's notes box: one note per line, in order (the lab journal already holds its notes as entries)
  if (!log.some((e) => e?.kind === 'note')) for (const t of noteLines(notes)) evs.push({ k: 'note', text: t });
  return evs;
}

// Takes every old save of this browser in (all games at once: logged in, they go up to the account right away).
// gameOk: which keys are game ids here (the site: PB ids; the lab: its bundle's key). Returns the games that got a build.
export function importOldSaves(markerKey: string, gameOk: (game: string) => boolean): string[] {
  let marks: Record<string, string> = {};
  try { const m = JSON.parse(localStorage.getItem(markerKey) ?? '{}'); if (m && typeof m === 'object') marks = m; } catch { /* start over */ }
  const keys: string[] = [];
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith(SAVE)) keys.push(k); } } catch { return []; }
  const games: string[] = [];
  let changed = false;
  for (const key of keys) {
    const game = key.slice(SAVE.length);
    if (!gameOk(game)) continue;
    let raw: string | null = null;
    try { raw = localStorage.getItem(key); } catch { continue; }
    if (!raw) continue;
    const h = hash(raw);
    if (marks[key] === h) continue;
    let p: any = null;
    try { p = JSON.parse(raw); } catch { p = null; }
    if (p && !trivialSave(p)) {
      const evs = saveToEvents(p);
      if (evs.length) {
        addRun(game, { name: 'Old calculator', from: 'calc', imp: Date.now() }, evs, false);
        // storage full: the build lives only in this page – leave the save unmarked, the next visit takes it again
        if (!nbStored()) continue;
        games.push(game);
      }
    }
    marks[key] = h;
    changed = true;
  }
  if (changed) { try { localStorage.setItem(markerKey, JSON.stringify(marks)); } catch { /* next visit tries again */ } }
  return games;
}
