// The player's shared edits on the server (static_markup.go): sending them (an offline queue in this browser),
// the game's feed, votes, taking back, a trusted player's / moderator's decision. Every call fails soft: with no
// server the markup stays a personal layer, as before.

import { authedFetch, pb } from '../../pocketbase/pocketbase';
import { bundleBase } from '../StaticViewer/bundle';
import type { GroupRule, MkCard, MkGroup, MkOp, Px } from './model';

export type SrvState = 'queued' | 'refused' | 'proposed' | 'accepted' | 'rejected' | 'withdrawn' | 'reverted';
// what the server says about one of my operations; checked = accepted and looked at by a person
// fail / tries: while it waits, when the server first failed to save it and how often (see mkFlush)
export interface Sync { sid?: string; st: SrvState; checked?: boolean; err?: string; fail?: number; tries?: number }
export type Level = 'guest' | 'newbie' | 'probation' | 'trusted' | 'mod' | 'blocked';

export interface SrvNote { by: string; guest?: boolean; v: number; text: string; at: string }
// the card / group before an edit as the server keeps them (static_markup_state.go mkCard, the feed's wasG):
// only these fields – the client's derived ones (hints, edited, a group's cards and colour) are not there
export type SrvCard = Pick<MkCard, 'id' | 'page' | 'b' | 'n' | 'c' | 'takes' | 'rules' | 'gs' | 'gone' | 'sh' | 'ups'>;
// members: the group's cards before the edit, with the agent desk's numbers (#no) – the feed sends them since 2026-12-14
export type SrvGroup = Pick<MkGroup, 'id' | 'page' | 'b' | 'gone' | 'rules'> & GroupRule & { members?: { id: string; n: string; no: number; page?: number; b?: Px }[] };
// one action of the feed (TZ §8.3); id = the action's first row: vote / decide / withdraw use it
export interface SrvRow {
  id: string; game: string; op: MkOp; more?: MkOp[] | null; was: SrvCard | null; wasG?: SrvGroup | null;
  state: SrvState; checked: boolean; mine: boolean; by: string; byId?: string; guest?: boolean;
  up: number; down: number; gup: number; gdown: number; my: number | null; notes?: SrvNote[];
  why: string; at: string; decided?: string; decidedWhy?: string; risk?: string[];
  // the cards the action names, with the agent desk's #numbers; g: a group (no = its g-number, since 2026-12-15)
  refs?: Record<string, { n: string; no: number; page: number; b: Px; g?: boolean }>;
}

const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

// a guest is a random key of this browser; an account needs none
export function guestKey(): string | undefined {
  if (pb.authStore.isValid) return undefined;
  let k = lsGet('mk.guest');
  if (!k || !/^[A-Za-z0-9_-]{16,64}$/.test(k)) {
    const a = new Uint8Array(24);
    crypto.getRandomValues(a);
    k = btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    lsSet('mk.guest', k);
  }
  return k;
}
const guestHeaders = (): Record<string, string> => { const g = guestKey(); return g ? { 'X-Markup-Guest': g } : {}; };

const syncKey = (game: string) => `mk.sync.${game}`;
export function loadSync(game: string): Record<string, Sync> {
  try { return JSON.parse(lsGet(syncKey(game)) ?? '{}') as Record<string, Sync>; } catch { return {}; }
}
export function saveSync(game: string, s: Record<string, Sync>) { lsSet(syncKey(game), JSON.stringify(s)); }

// PB dates come as "2026-11-14 10:00:00.000Z"
export const srvTime = (s: string) => Date.parse(s.replace(' ', 'T')) || 0;

// why the queue waits: offline; the site's limit of edits (retry = seconds the server asked to wait);
// "log in again"; the site failed (5xx, a timeout)
export type WaitWhy = 'offline' | 'limit' | 'auth' | 'server';
export class Transient extends Error {
  constructor(msg: string, public why: WaitWhy = 'server', public retry = 0) { super(msg); }
}

// one action (the ops of one mkEdit) → the state of each op. A refusal (bad data, protected, frozen) is final;
// a network error, 429 or 5xx is Transient: the op stays queued.
export async function sendAction(game: string, ops: MkOp[]): Promise<Record<string, Sync>> {
  let res: Response;
  try {
    res = await authedFetch(`${bundleBase(game)}/markup/edits`, { method: 'POST', body: JSON.stringify({ ops, guest: guestKey() }) });
  } catch {
    throw new Transient('offline', 'offline');
  }
  const j = await res.json().catch(() => ({})) as { items?: { id: string; sid: string; state: SrvState }[]; level?: Level; error?: string; retry?: number };
  const out: Record<string, Sync> = {};
  if (res.ok) {
    for (const it of j.items ?? []) out[it.id] = { sid: it.sid, st: it.state, checked: it.state === 'accepted' && j.level === 'mod' };
    return out;
  }
  if (res.status === 409) { for (const o of ops) out[o.id] = { st: 'proposed' }; return out; } // sent before, the answer was lost
  // a client error other than "log in again" / "too many" / "timeout" will not pass on a retry: final, with its reason.
  // As "try later" it held the whole queue of this game – the queue goes in order and stops at it
  if (res.status >= 400 && res.status < 500 && ![401, 408, 429].includes(res.status)) {
    const why = j.error ?? (res.status === 404 ? 'the game is not on the site any more' : res.status === 413 ? 'the action is too big' : `error ${res.status}`);
    for (const o of ops) out[o.id] = { st: 'refused', err: why };
    return out;
  }
  if (res.status === 429) {
    const after = Number(res.headers.get('Retry-After'));
    throw new Transient(j.error ?? 'too many edits for now', 'limit', j.retry || (after > 0 ? after : 60));
  }
  if (res.status === 401) throw new Transient(j.error ?? 'log in again', 'auth');
  throw new Transient(j.error ?? `error ${res.status}`, 'server');
}

export const isRequest = (op: MkOp) => op.op === 'ask' || op.op === 'mech';

// game null = the whole site; state '' = every state; kind: requests only / edits only; old = oldest first
// who: one participant's account id, or 'me' = the viewer's own (a guest's too, by its key)
// count '1': also total = the whole feed's actions (all pages), done = those of a game the viewer decided; 'only':
// just these two (since 2026-12-14)
export interface Feed { items: SrvRow[]; next: string; total?: number; done?: number }
export async function fetchFeed(game: string | null, cursor = '', state = '', kind: '' | 'ask' | 'edit' = '', old = false, who = '', count: '' | '1' | 'only' = ''): Promise<Feed | null> {
  const url = game ? `${bundleBase(game)}/markup/edits` : '/api/custom/markup/feed';
  const q = new URLSearchParams();
  if (who === 'me') q.set('mine', '1');
  else if (who) q.set('user', who);
  if (cursor) q.set('cursor', cursor);
  if (state) q.set('state', state);
  if (kind) q.set('kind', kind);
  if (old) q.set('order', 'old');
  if (count) q.set('count', count); // 'only': the counts without the page
  try {
    const qs = q.toString(); // not q.size: Safari < 17 has none, and the filters would drop silently
    const res = await authedFetch(`${url}${qs ? `?${qs}` : ''}`, { headers: guestHeaders() });
    if (!res.ok) return null;
    const f = await res.json() as Feed;
    return { ...f, items: (f.items ?? []).map(fixRow) };
  } catch { return null; }
}

// the desk's "By game" view: games with waiting edits, the most waiting first
export interface GameWait {
  game: string; edits: number; actions: number; people: number; oldest: string; newest: string;
  title?: string; slug?: string; likes?: number; card?: string; // the catalog card (since 2026-12-14)
  // since 2026-12-14 (2): items = what the agent sheet shows (an action is one, requests left out); nsfw = the card's
  // rating (no tags = nsfw); mine = the viewer's actions there (decided or sent)
  items?: number; nsfw?: boolean; mine?: number;
}
// moderators: a game's slug or link → its markup bundle key (null: no such game, or it has no clickable version)
export async function resolveGame(game: string): Promise<{ game: string; title?: string; error?: string }> {
  try {
    const res = await authedFetch(`/api/custom/markup/agent/resolve?game=${encodeURIComponent(game)}`);
    const j = await res.json().catch(() => ({})) as { game?: string; title?: string; error?: string; message?: string };
    return res.ok && j.game ? { game: j.game, title: j.title } : { game: '', error: j.error || j.message || `error ${res.status}` };
  } catch { return { game: '', error: 'no connection' }; }
}
// by: a username – "mine" counts that account's work (moderators; since 2026-12-15)
export async function fetchGames(by = ''): Promise<GameWait[] | null> {
  try {
    const res = await authedFetch(`/api/custom/markup/games${by ? `?by=${encodeURIComponent(by)}` : ''}`, { headers: guestHeaders() });
    if (!res.ok) return null;
    return ((await res.json()) as { items: GameWait[] }).items ?? [];
  } catch { return null; }
}

// these actions only (by their ids) – a player's borrowed edits, checked on opening the game
export async function fetchFeedIds(game: string, ids: string[]): Promise<SrvRow[] | null> {
  try {
    const res = await authedFetch(`${bundleBase(game)}/markup/edits?ids=${ids.slice(0, 50).join(',')}`, { headers: guestHeaders() });
    if (!res.ok) return null;
    const f = await res.json() as { items: SrvRow[] };
    return (f.items ?? []).map(fixRow);
  } catch { return null; }
}

// a refresh after a vote / decision: the same pages again, so the older ones the reader opened stay open
export async function fetchPages(get: (cursor: string) => Promise<{ items: SrvRow[]; next: string } | null>, pages: number): Promise<{ items: SrvRow[]; next: string } | null> {
  const items: SrvRow[] = [];
  let next = '';
  for (let i = 0; i < Math.max(1, pages); i++) {
    const f = await get(next);
    if (!f) return i ? { items, next } : null;
    items.push(...f.items);
    next = f.next;
    if (!next) break;
  }
  const seen = new Set<string>(); // a row may slide to the next page between the calls
  return { items: items.filter((r) => !seen.has(r.id) && !!seen.add(r.id)), next };
}

// the card before the edit, checked at the border like any server value: the server sends [] for empty lists
// (markupState.card), but one odd row must not take the whole list of edits down
function fixRow(r: SrvRow): SrvRow {
  const w = r.was;
  return w ? { ...r, was: { ...w, c: w.c ?? [], rules: w.rules ?? [], gs: w.gs ?? [] } } : r;
}

async function post(path: string, body: object): Promise<{ state?: SrvState; error?: string }> {
  try {
    const res = await authedFetch(path, { method: 'POST', body: JSON.stringify({ ...body, guest: guestKey() }) });
    const j = await res.json().catch(() => ({})) as { state?: SrvState; error?: string };
    return res.ok ? j : { error: j.error ?? `error ${res.status}` };
  } catch { return { error: 'no connection' }; }
}

// v: 1 / −1, 0 = take my vote back (or a comment only, with text)
export const voteEdit = (game: string, sid: string, v: number, text = '') => post(`${bundleBase(game)}/markup/edits/${sid}/vote`, { v, text });
export const withdrawEdit = (game: string, sid: string) => post(`${bundleBase(game)}/markup/edits/${sid}/withdraw`, {});
export const decideEdit = (game: string, sid: string, accept: boolean, why: string) => post(`${bundleBase(game)}/markup/edits/${sid}/decide`, { accept, why });
// moderators: every live or waiting edit of the author of `sid` – in this game, or on the whole site
// blockDays > 0: spam / ads / vandalism – the author also may not edit markup for that many days (1–30)
export async function rollbackAuthor(game: string, sid: string, why: string, site: boolean, blockDays = 0): Promise<{ changed?: number; error?: string }> {
  try {
    const res = await authedFetch(`${bundleBase(game)}/markup/rollback`, { method: 'POST', body: JSON.stringify({ edit: sid, why, site, ...(blockDays > 0 ? { block_days: blockDays } : {}) }) });
    const j = await res.json().catch(() => ({})) as { changed?: number; error?: string };
    return res.ok ? j : { error: j.error ?? `error ${res.status}` };
  } catch { return { error: 'no connection' }; }
}

let meCache: { at: number; auth: string; level: Level } | null = null;
export async function myLevel(): Promise<Level> {
  const auth = pb.authStore.token;
  if (meCache && meCache.auth === auth && Date.now() - meCache.at < 60e3) return meCache.level;
  try {
    const res = await authedFetch('/api/custom/markup/me', { headers: guestHeaders() });
    const level = res.ok ? ((await res.json()) as { level: Level }).level : 'guest';
    meCache = { at: Date.now(), auth, level };
    return level;
  } catch { return 'guest'; }
}
