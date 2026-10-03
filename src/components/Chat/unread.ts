// The ONE answer to "is there something new in chat", for every screen: header badge, room/topic
// dots, "+N" on topics, "@". Before this, the header counted by a single global "last seen" mark,
// the chat by per-room marks and the bell by a third cursor store — they disagreed, and every fix
// in one place re-broke another.
//
// Model, per channel (room, DM, private room, topic), all times unix seconds:
//   last  — newest message by SOMEONE ELSE (server ping, pulse, realtime, topic lists)
//   read  — my read mark (this device, other devices via the server, the bell's cursors)
//   count — how many unread, when a source knew (server/pulse); a realtime message adds one
// Unread = last > read. A channel never opened reads from `base` (the moment this device started
// counting) — except topics nobody follows: those light only for what happened while you watched.
//
// What counts toward the header badge is decided in ONE place: `inBadge`.
//
// State is per account, shared across tabs through localStorage (`storage` event); writes are
// cheap and batched by the sync engine (unreadSync.ts).

import { getAttention, subscribeAttention, readAttention } from '../Notifications/chatAttention';
import { roomPushPrefsCached } from '../../push/pushClient';

export type UnreadState = {
  owner: string;
  base: number;
  last: Record<string, number>;
  read: Record<string, number>;
  count: Record<string, number>;
  // Channels that count toward the badge: rooms/DMs/private rooms I can see + followed topics.
  // Comes from the server (signed-in) or the pulse (guests).
  badge: string[];
  // Followed topics (pinned + own), from the server.
  follow: string[];
  // Guests' "@" (server memory); signed-in users get "@" from the bell's attention store.
  mentions: string[];
  // Topics lit while I watched (never opened ones have no mark). Memory only, this tab.
  live: Record<string, true>;
  // Marks moved here and not yet sent to the server.
  dirty: Record<string, number>;
};

const KEY = 'chat-unread:v1:';
// Legacy global mark of the old header; seeds `base` once so nothing ancient lights at migration.
const LEGACY_SEEN = 'shoutbox_seen';
// The chat's old per-room read marks (ChatView, per account).
const LEGACY_ROOMS = 'chatlab_channel_seen';
const COUNT_CAP = 99;

const empty = (owner: string, base: number): UnreadState => ({
  owner, base, last: {}, read: {}, count: {}, badge: [], follow: [], mentions: [], live: {}, dirty: {},
});

let state: UnreadState = empty('', 0);
let version = 0;
const listeners = new Set<() => void>();
let saveTimer: ReturnType<typeof setTimeout> | undefined;

const nowS = () => Date.now() / 1000;
const storeKey = (owner: string) => KEY + (owner || 'guest');

function load(owner: string): UnreadState {
  try {
    const raw = localStorage.getItem(storeKey(owner));
    if (raw) {
      const v = JSON.parse(raw) as Partial<UnreadState>;
      return { ...empty(owner, v.base || nowS()), ...v, owner, live: {} };
    }
  } catch { /* storage blocked: start fresh */ }
  const fresh = empty(owner, nowS());
  try {
    const legacy = Date.parse(localStorage.getItem(LEGACY_SEEN) || '');
    if (Number.isFinite(legacy) && legacy > 0) fresh.base = legacy / 1000;
    // The chat's old per-room marks: adopt and send once, so nothing read before lights again.
    const rooms = JSON.parse(localStorage.getItem(owner ? `${LEGACY_ROOMS}:${owner}` : LEGACY_ROOMS) || '{}') as Record<string, number>;
    for (const [ch, at] of Object.entries(rooms)) {
      if (typeof at === 'number' && at > 0) { fresh.read[ch] = at; fresh.dirty[ch] = at; }
    }
  } catch { /* no legacy marks */ }
  return fresh;
}

function publish(persist = true) {
  version++;
  for (const fn of listeners) fn();
  if (!persist) return;
  if (saveTimer) clearTimeout(saveTimer);
  // Batched: a busy room moves marks several times a second.
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    try {
      const { live: _live, ...rest } = state;
      localStorage.setItem(storeKey(state.owner), JSON.stringify(rest));
    } catch { /* quota/blocked: memory still works */ }
  }, 300);
}

// Switch account (or start). Returns a stop function for the cross-tab listener.
export function startUnread(owner: string): () => void {
  if (state.owner !== owner || version === 0) {
    state = load(owner);
    publish(false);
  }
  const onStorage = (e: StorageEvent) => {
    if (e.key !== storeKey(state.owner) || !e.newValue) return;
    try {
      const v = JSON.parse(e.newValue) as UnreadState;
      // Merge, never replace: both tabs only ever move times forward.
      state = {
        ...state,
        base: Math.min(state.base, v.base || state.base),
        last: maxMerge(state.last, v.last),
        read: maxMerge(state.read, v.read),
        count: { ...state.count, ...v.count },
        badge: v.badge ?? state.badge,
        follow: v.follow ?? state.follow,
        mentions: v.mentions ?? state.mentions,
        dirty: maxMerge(state.dirty, v.dirty),
      };
      publish(false);
    } catch { /* foreign/garbled value */ }
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}

function maxMerge(cur: Record<string, number>, next?: Record<string, number>) {
  if (!next) return cur;
  let out = cur;
  for (const [k, v] of Object.entries(next)) {
    if (typeof v === 'number' && v > (out[k] ?? 0)) {
      if (out === cur) out = { ...cur };
      out[k] = v;
    }
  }
  return out;
}

export const subscribeUnread = (fn: () => void) => {
  listeners.add(fn);
  const off = subscribeAttention(fn);
  return () => { listeners.delete(fn); off(); };
};
// Snapshot identity changes with either store (required by useSyncExternalStore).
let snap: UnreadView | null = null;
let snapVersion = -1;
let snapAtt: ReturnType<typeof getAttention> | null = null;
export function getUnread(): UnreadView {
  const att = getAttention();
  if (!snap || snapVersion !== version || snapAtt !== att) {
    snap = view(state, att);
    snapVersion = version;
    snapAtt = att;
  }
  return snap;
}

// ---- inputs ---------------------------------------------------------------------------------

// A message arrived live (realtime). Own messages move my read mark instead.
export function noteLive(ch: string, at: number, opts: { mine?: boolean; topic?: boolean } = {}) {
  if (!ch || !at) return;
  if (opts.mine) { markRead(ch, at); return; }
  const wasUnread = (state.last[ch] ?? 0) > readOf(state, getAttention(), ch);
  state = {
    ...state,
    last: maxMerge(state.last, { [ch]: at }),
    count: { ...state.count, [ch]: Math.min(COUNT_CAP, (wasUnread ? state.count[ch] ?? 1 : 0) + 1) },
    live: opts.topic && !state.live[ch] ? { ...state.live, [ch]: true } : state.live,
  };
  publish();
}

// Last-message times from any list (topic `last_at`, ping). Times only grow.
export function noteTimes(times: Record<string, number>) {
  const last = maxMerge(state.last, times);
  if (last === state.last) return;
  state = { ...state, last };
  publish();
}

// I've read channel `ch` up to `at` (seconds, the newest message I saw). `msg` = that message's id
// and PB `created`, for the bell's verified cursor (clears its notifications on the server).
export function markRead(ch: string, at: number, msg?: { id: string; created: string }) {
  if (!ch || !at) return;
  if (msg) readAttention(ch, msg.id, msg.created, true);
  const live = state.live[ch] ? Object.fromEntries(Object.entries(state.live).filter(([k]) => k !== ch)) as Record<string, true> : state.live;
  const mentions = state.mentions.includes(ch) ? state.mentions.filter((x) => x !== ch) : state.mentions;
  if (at <= (state.read[ch] ?? 0) && live === state.live && mentions === state.mentions) return;
  state = {
    ...state,
    read: maxMerge(state.read, { [ch]: at }),
    dirty: maxMerge(state.dirty, { [ch]: at }),
    count: state.count[ch] ? { ...state.count, [ch]: 0 } : state.count,
    live,
    mentions,
  };
  publish();
}

// A topic created while I watched is unread by definition (it has no messages, so no `last`).
export function noteLiveTopic(ch: string) {
  if (!ch || state.live[ch]) return;
  state = { ...state, live: { ...state.live, [ch]: true } };
  publish(false);
}

export type SyncAnswer = {
  channels?: Record<string, number>;
  counts?: Record<string, number>;
  reads?: Record<string, number>;
  follow?: string[];
  mentions?: string[];
  // Ids that are on screen only (watched, not followed): never in the badge.
  watchOnly?: string[];
  // Marks this answer acknowledged (sent as `seen`).
  sent?: Record<string, number>;
};

// Server answer (ping, signed-in or chat): authoritative for the channels it lists.
export function applySync(a: SyncAnswer) {
  const channels = a.channels ?? {};
  const read = maxMerge(state.read, a.reads);
  const count = { ...state.count };
  for (const ch of Object.keys(channels)) count[ch] = Math.min(COUNT_CAP, a.counts?.[ch] ?? 0);
  const dirty = { ...state.dirty };
  for (const [ch, at] of Object.entries(a.sent ?? {})) if ((dirty[ch] ?? 0) <= at) delete dirty[ch];
  const watchOnly = new Set(a.watchOnly ?? []);
  state = {
    ...state,
    last: maxMerge(state.last, channels),
    read,
    count,
    dirty,
    badge: Object.keys(channels).filter((ch) => ch && !watchOnly.has(ch)),
    follow: a.follow ?? state.follow,
    mentions: a.mentions ?? state.mentions,
  };
  publish();
}

// Guest pulse: one shared edge-cached answer, times per public room, newest first.
export function applyPulse(t: Record<string, number[]>) {
  const last: Record<string, number> = {};
  const count = { ...state.count };
  const att = getAttention();
  for (const [ch, list] of Object.entries(t)) {
    if (!ch || !list.length) continue;
    last[ch] = list[0];
    const r = readOf(state, att, ch);
    let n = 0;
    for (const ts of list) { if (ts <= r) break; n++; }
    count[ch] = n;
  }
  state = { ...state, last: maxMerge(state.last, last), count, badge: Object.keys(last) };
  publish();
}

// Read marks from another source (user-state fetch on chat open): only move forward.
export function mergeReads(reads: Record<string, number>) {
  const read = maxMerge(state.read, reads);
  if (read === state.read) return;
  state = { ...state, read };
  publish();
}

export function pendingMarks(): Record<string, number> {
  return state.dirty;
}

export function unreadBase(): number {
  return state.base;
}

// ---- derived --------------------------------------------------------------------------------

function readOf(s: UnreadState, att: ReturnType<typeof getAttention>, ch: string): number {
  return Math.max(s.read[ch] ?? 0, (att.reads[ch] ?? 0) / 1000);
}

// Badge policy — the single place to change what lights the header icon.
function inBadge(s: UnreadState, ch: string, muted: Record<string, string>): boolean {
  if (muted[ch] === 'mute') return false;
  return s.badge.includes(ch) || s.follow.includes(ch);
}

export type UnreadView = {
  state: UnreadState;
  // Dot: something new since my mark (never-opened, unfollowed topics: only live ones).
  hasNew(ch: string): boolean;
  // Count for "+N" — 0 when unknown or nothing new; topics never opened get none.
  count(ch: string): number;
  // "@": mention/reply/DM waiting.
  mention(ch: string): boolean;
  read(ch: string): number;
  last(ch: string): number;
  badge: { count: number; personal: boolean };
};

function view(s: UnreadState, att: ReturnType<typeof getAttention>): UnreadView {
  const follow = new Set(s.follow);
  const markOf = (ch: string): number | undefined => {
    const r = readOf(s, att, ch);
    if (r > 0) return r;
    // No mark: rooms/DMs/followed topics count from the device base; other topics have none.
    if (s.badge.includes(ch) || follow.has(ch)) return s.base;
    return undefined;
  };
  const hasNew = (ch: string) => {
    const m = markOf(ch);
    if (m === undefined) return s.live[ch] === true;
    return (s.last[ch] ?? 0) > m;
  };
  const count = (ch: string) => {
    const m = markOf(ch);
    if (m === undefined || (s.last[ch] ?? 0) <= m) return 0;
    return Math.max(1, s.count[ch] ?? 0);
  };
  const attMention = (ch: string) => (att.channels[ch]?.latest ?? 0) > (att.reads[ch] ?? 0);
  const mention = (ch: string) => attMention(ch) || (s.mentions.includes(ch) && hasNew(ch));
  const muted = roomPushPrefsCached();
  let total = 0;
  let personal = false;
  const seen = new Set<string>();
  for (const ch of [...s.badge, ...s.follow]) {
    if (seen.has(ch)) continue;
    seen.add(ch);
    if (!inBadge(s, ch, muted)) continue;
    total += count(ch);
  }
  for (const [ch, c] of Object.entries(att.channels)) {
    if (c.latest > (att.reads[ch] ?? 0) && muted[ch] !== 'mute') personal = true;
  }
  return {
    state: s,
    hasNew,
    count,
    mention,
    read: (ch) => readOf(s, att, ch),
    last: (ch) => s.last[ch] ?? 0,
    badge: { count: Math.min(COUNT_CAP, total), personal },
  };
}
