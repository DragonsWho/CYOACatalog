// Sends the notebook's queue to the account and takes back what other devices wrote (notebook.go). The page says
// whose notebook it is (store nbConfigure / nbSetOwner) and which game is on screen (nbWatch): that game is pulled
// even with nothing queued, to show the entries made on another device. Guests never sync – their notebook is this
// browser's only (the save icon says so).
//
// Never loses anything: the queue is acknowledged per item by the server's answer; a failed send leaves it queued
// (retried with a growing pause, on "online" and on the next visit). Leaving the page sends what is queued with
// keepalive; if that answer is lost, the server simply gets the same items again next time (merged by id).
//
// Pace: the first change after a quiet spell goes up in ~1.5 s, later ones at most every SEND_EVERY – the queue
// lives in localStorage, so waiting loses nothing. Leaving the page, hiding the tab and opening or leaving a game
// send at once. (Every click used to be its own save; with thousands of players that alone could fill the CPU.)

import { useSyncExternalStore } from 'react';
import { AnyEv, nbAccepted, nbOutbox, nbOwner, NbOut, nbRev, Run, subscribeNb } from './store';

export type NbSave =
  | { k: 'guest' }                                                     // no account: this browser only
  | { k: 'local'; why: 'no_storage' | 'offline' | 'too_big' | 'error' } // an account, but kept in this browser for now
  | { k: 'saving' }
  | { k: 'saved'; at: number };

/* eslint-disable @typescript-eslint/no-explicit-any */
export type NbTransport = (body: unknown, keepalive?: boolean) => Promise<{ status: number; json: any }>;

const PULL_EVERY = 60_000;     // the game on screen: look for other devices' entries at most this often
const SEND_EVERY = 30_000;     // queued changes: at most one save this often while the player keeps clicking
const SEND_SOON = 1_500;       // the first change after a quiet spell
const NO_STORAGE_WAIT = 600_000;
const CHUNK_GAMES = 20;        // = nbMaxGames
const CHUNK_BYTES = 900_000;   // under nbMaxBody with room
const KEEPALIVE_BYTES = 60_000; // browsers cap keepalive bodies at 64 KB

let transport: NbTransport | null = null;
let state: NbSave = { k: 'guest' };
const subs = new Set<() => void>();
const watched = new Map<string, number>(); // game → watchers
const pulled = new Map<string, number>();  // game → last pull
let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;
let again = false;
let fails = 0;
let quietUntil = 0; // no storage on the server: don't ask again before this
let lastSend = 0;   // when the queue last went up
// when the queue may go up next: soon after a quiet spell, otherwise SEND_EVERY after the last save
const sendDelay = () => Math.max(SEND_SOON, lastSend + SEND_EVERY - Date.now());

function setState(s: NbSave) {
  if (s.k === state.k && (s.k !== 'local' || (state.k === 'local' && s.why === state.why)) && s.k !== 'saved') return;
  state = s;
  subs.forEach((f) => f());
}
export function useNbSave(): NbSave {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => state, () => state);
}
export const nbSaveState = () => state;

function schedule(ms: number) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; void cycle(); }, ms);
}

function chunks(list: NbOut[]): NbOut[][] {
  const out: NbOut[][] = [];
  let cur: NbOut[] = [];
  let size = 0;
  for (const b of list) {
    const n = JSON.stringify(b).length;
    if (cur.length && (cur.length >= CHUNK_GAMES || size + n > CHUNK_BYTES)) { out.push(cur); cur = []; size = 0; }
    cur.push(b);
    size += n;
  }
  if (cur.length) out.push(cur);
  return out;
}
const bodyOf = (list: NbOut[]) => ({ games: Object.fromEntries(list.map((b) => [b.game, { since: b.since, runs: b.runs, events: b.events }])) });

async function cycle(): Promise<void> {
  if (running) { again = true; return; }
  const who = nbOwner();
  if (!who) { setState({ k: 'guest' }); return; }
  if (!transport) return;
  if (Date.now() < quietUntil) { setState({ k: 'local', why: 'no_storage' }); return; }
  const box = nbOutbox();
  const todo = new Map(box.map((b) => [b.game, b]));
  const now = Date.now();
  for (const g of watched.keys()) {
    if (!todo.has(g) && now - (pulled.get(g) ?? 0) >= PULL_EVERY) todo.set(g, { game: g, since: nbRev(g), runs: [], events: [] });
  }
  if (!todo.size) { if (state.k === 'saving') setState({ k: 'saved', at: now }); return; }
  running = true;
  again = false;
  if (box.length) { setState({ k: 'saving' }); lastSend = Date.now(); }
  let trouble: NbSave | null = null;
  try {
    for (const list of chunks([...todo.values()])) {
      let res: { status: number; json: any };
      try { res = await transport(bodyOf(list)); } catch { trouble = { k: 'local', why: 'offline' }; break; }
      if (nbOwner() !== who) return; // logged out / switched meanwhile: this answer is not for this notebook
      if (res.status === 503 && res.json?.code === 'no_storage') { quietUntil = Date.now() + NO_STORAGE_WAIT; trouble = { k: 'local', why: 'no_storage' }; break; }
      if (res.status !== 200 || !res.json?.games) { trouble = { k: 'local', why: 'error' }; break; }
      for (const b of list) {
        const got = res.json.games[b.game];
        if (!got || typeof got.rev !== 'number') continue;
        if (got.err) { trouble = { k: 'local', why: got.err === 'too_big' ? 'too_big' : 'error' }; continue; }
        nbAccepted(b.game, { ev: b.events.map((e: AnyEv) => e.id), runs: b.runs.map((r: Run) => r.id) },
          { rev: got.rev, runs: Array.isArray(got.runs) ? got.runs : [], events: Array.isArray(got.events) ? got.events : [], reset: !!got.reset });
        pulled.set(b.game, Date.now());
      }
    }
  } finally {
    running = false;
  }
  if (trouble) {
    setState(trouble);
    if (trouble.k === 'local' && (trouble.why === 'offline' || trouble.why === 'error')) {
      fails++;
      schedule(Math.min(120_000, 5_000 * 2 ** Math.min(fails - 1, 5)));
    }
    return;
  }
  fails = 0;
  setState({ k: 'saved', at: Date.now() });
  if (again || nbOutbox().length) schedule(sendDelay());
}

// keepalive on leaving: what is queued goes along; a lost answer only means it goes again next time
function flushOnHide() {
  if (!transport || !nbOwner() || Date.now() < quietUntil) return;
  const box = nbOutbox();
  if (!box.length) return;
  const body = bodyOf(box);
  if (JSON.stringify(body).length > KEEPALIVE_BYTES) return;
  void transport(body, true).catch(() => {});
}

let started = false;
let lastOwner: string | null = null;
// once per page: the transport (the site: notebook.go, the lab: its mock) and the triggers. A change of the
// notebook's owner (log in / out, store nbSetOwner) is noticed here: sync at once, forget the old account's pause.
export function nbSyncStart(t: NbTransport) {
  transport = t;
  lastOwner = nbOwner();
  setState(lastOwner ? { k: 'saving' } : { k: 'guest' });
  if (started) { schedule(0); return; }
  started = true;
  subscribeNb(() => {
    const o = nbOwner();
    if (o !== lastOwner) { lastOwner = o; ownerChanged(); return; }
    if (o && nbOutbox().length && !timer) schedule(sendDelay());
  });
  window.addEventListener('online', () => { fails = 0; schedule(0); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushOnHide();
    else schedule(0);
  });
  window.addEventListener('pagehide', flushOnHide);
  schedule(0);
}
function ownerChanged() {
  quietUntil = 0;
  fails = 0;
  pulled.clear();
  setState(nbOwner() ? { k: 'saving' } : { k: 'guest' });
  schedule(0);
}
// force: ask the account even with nothing queued (the game on screen is pulled again)
export function nbSyncNow(force = false) { if (force) { pulled.clear(); quietUntil = 0; fails = 0; } schedule(0); }

// the game on screen: pulled now and whenever the page comes back into view
export function nbWatch(game: string): () => void {
  watched.set(game, (watched.get(game) ?? 0) + 1);
  schedule(0);
  return () => {
    const n = (watched.get(game) ?? 1) - 1;
    if (n > 0) watched.set(game, n); else watched.delete(game);
    schedule(0); // leaving the game: what is queued goes up now
  };
}
