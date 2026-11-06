// The lab's stand-in for notebook.go (POST /api/custom/notebook/sync): the same merge – union of events by id, runs
// by their `up` clock, revisions and "since" – kept in this browser (`nb.lab.server`). The lab's /api is the local
// dev server or production, never the place for test notebooks. Modes: an account that works, no network, the
// server without its collection (503 no_storage).

import type { NbTransport } from '../sync';

export type LabAccount = 'guest' | 'user' | 'offline' | 'nostorage';
const KEY = 'nb.lab.server';

/* eslint-disable @typescript-eslint/no-explicit-any */
interface Item { r: number; i: string; u?: number; d: any }
interface Doc { rev: number; runs: Item[]; events: Item[] }

function load(): Record<string, Doc> {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

function merge(doc: Doc, inp: { since: number; runs?: any[]; events?: any[] }) {
  let since = Number(inp.since) || 0;
  const out: any = { rev: doc.rev, runs: [], events: [] };
  if (since > doc.rev || since < 0) { out.reset = true; since = 0; }
  const next = doc.rev + 1;
  let changed = false;
  const have = new Set(doc.events.map((e) => e.i));
  const sent = new Set<string>();
  for (const e of inp.events ?? []) {
    if (!e || typeof e.id !== 'string' || typeof e.run !== 'string' || typeof e.at !== 'number' || typeof e.k !== 'string') { out.dropped = (out.dropped ?? 0) + 1; continue; }
    sent.add(e.id);
    if (have.has(e.id)) continue;
    have.add(e.id);
    doc.events.push({ r: next, i: e.id, d: e });
    changed = true;
  }
  const stored = new Set<string>();
  const stale = new Set<string>();
  for (const r of inp.runs ?? []) {
    if (!r || typeof r.id !== 'string') continue;
    const up = Number(r.up) || 0;
    const i = doc.runs.findIndex((x) => x.i === r.id);
    if (i < 0) { doc.runs.push({ r: next, i: r.id, u: up, d: r }); stored.add(r.id); changed = true; continue; }
    if (up > (doc.runs[i].u ?? 0)) { doc.runs[i] = { r: next, i: r.id, u: up, d: r }; changed = true; }
    if (JSON.stringify(doc.runs[i].d) === JSON.stringify(r)) stored.add(r.id); else stale.add(r.id);
  }
  if (changed) doc.rev = next;
  out.rev = doc.rev;
  out.events = doc.events.filter((e) => e.r > since && !sent.has(e.i)).map((e) => e.d);
  out.runs = doc.runs.filter((r) => (r.r > since && !stored.has(r.i)) || stale.has(r.i)).map((r) => r.d);
  return { out, changed };
}

// a quarter of a second like a real round trip, so "Saving…" can be seen
export function labTransport(mode: () => LabAccount): NbTransport {
  return async (body: any) => {
    await new Promise((r) => setTimeout(r, 250));
    const m = mode();
    if (m === 'offline') throw new TypeError('Failed to fetch');
    if (m === 'guest') return { status: 401, json: { message: 'The request requires valid record authorization token.' } };
    if (m === 'nostorage') return { status: 503, json: { code: 'no_storage' } };
    const db = load();
    const games: Record<string, unknown> = {};
    for (const [g, inp] of Object.entries<any>(body?.games ?? {})) {
      const doc = db[g] ?? { rev: 0, runs: [], events: [] };
      const { out, changed } = merge(doc, inp);
      if (changed) db[g] = doc;
      games[g] = out;
    }
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* lab only */ }
    return { status: 200, json: { ok: true, games } };
  };
}

// what the "account" holds (the lab panel shows it next to the switch)
export function labServerStats(game: string): { rev: number; events: number; runs: number } {
  const d = load()[game];
  return { rev: d?.rev ?? 0, events: d?.events.length ?? 0, runs: d?.runs.length ?? 0 };
}
export function labServerReset() { try { localStorage.removeItem(KEY); } catch { /* lab only */ } }
