// The only poller for chat state in this browser. Replaces three loops that each asked the server
// their own question every minute (header pulse+ping, bell /attention, chat screen ping).
//
// One visible tab leads (tabLeader). Each minute it asks ONE thing:
//   signed-in → POST /ping?sync=1 (personal: rooms, DMs, followed topics, "@", read marks, bell)
//   guest     → GET /pulse (edge-cached, identical for everyone) + a presence ping every 15 min
// An open chat screen in a tab adds its extras (roster, open room, push endpoint, topics on screen)
// and that tab pings with ?chat=1 itself — a superset, so other tabs skip their own.
// Results land in unread.ts and reach sibling tabs through localStorage.

import { pb } from '../../pocketbase/pocketbase';
import {
  fetchPulse, pingPresence, PING_WATCH_MAX, type PingResult,
} from '../Shoutbox/shoutboxApi';
import { createLease, readShared, LEADER_KEY, PING_KEY, type SharedPing } from '../Shoutbox/tabLeader';
import { applyPulse, applySync, pendingMarks, startUnread, unreadBase, getUnread } from './unread';

const TICK_MS = 60_000;
// Forgotten tab (no input for 10 min): sync every 5 min, and stop counting it as "online".
const IDLE_AFTER_MS = 10 * 60_000;
const TICK_IDLE_MS = 5 * 60_000;
// Guests: presence at most every 15 min (paired with the server's 20-min online window).
const PRESENCE_GAP_MS = 15 * 60_000;
// Extra syncs (watch list grew, chat opened, tab returned): no closer than this.
const KICK_GAP_MS = 5_000;

// What the open chat screen adds to the ping; read fresh at every ping.
export type ChatSession = {
  params: () => { channel?: string; roster: boolean; watch: string[] };
  // This device's push endpoint: "I'm watching, don't push here". Async (service worker).
  endpoint: () => Promise<string | undefined>;
  onResult: (res: PingResult) => void;
};

let session: ChatSession | null = null;
let kick: () => void = () => { };
let enabledListener: ((on: boolean) => void) | null = null;

// The open chat screen registers here; null when it unmounts.
export function setChatSession(s: ChatSession | null) {
  session = s;
  if (s) kick();
}

// "Sync soon": watch list grew, a room was created, etc.
export function kickUnreadSync() {
  kick();
}

export function onChatEnabled(fn: (on: boolean) => void) {
  enabledListener = fn;
  return () => { if (enabledListener === fn) enabledListener = null; };
}

const uidNow = () => pb.authStore.record?.id ?? '';

export function startUnreadSync(uid: string): () => void {
  const stopStore = startUnread(uid);
  let alive = true;
  let timer = 0;
  let kickTimer = 0;
  let lastSync = 0;
  let lastPresence = 0;
  let activeAt = Date.now();
  let busy = false;

  const idle = () => Date.now() - activeAt > IDLE_AFTER_MS;

  const sync = async () => {
    if (!alive || busy) return;
    busy = true;
    lastSync = Date.now();
    try {
      const signedIn = Boolean(uidNow());
      const s = session;
      if (s) {
        // Chat screen in this tab: full chat ping, presence included (the reader IS here).
        const p = s.params();
        const watch = p.watch.slice(0, PING_WATCH_MAX);
        const sent = { ...pendingMarks() };
        const res = await pingPresence({
          chat: true,
          channel: p.channel,
          roster: p.roster,
          endpoint: await s.endpoint(),
          base: unreadBase(),
          watch,
          seen: signedIn ? sent : guestSeen(watch),
        });
        apply(res, watch, sent);
        if (alive && session === s) s.onResult(res);
      } else if (signedIn) {
        const sent = { ...pendingMarks() };
        const res = await pingPresence({ sync: true, idle: idle(), base: unreadBase(), seen: sent });
        apply(res, [], sent);
      } else {
        const p = await fetchPulse();
        if (p === 'disabled') { enabledListener?.(false); return; }
        if (p) { enabledListener?.(true); applyPulse(p.t); }
        if (!idle() && Date.now() - lastPresence > PRESENCE_GAP_MS) {
          const fresh = readShared<SharedPing>(PING_KEY, PRESENCE_GAP_MS);
          if (!fresh || fresh.uid !== '') {
            lastPresence = Date.now();
            await pingPresence().catch(() => { lastPresence = Date.now() - PRESENCE_GAP_MS + 2 * 60_000; });
          }
        }
      }
    } catch (e) {
      // 404 on the whole /shoutbox group = feature flag off.
      if ((e as { status?: number })?.status === 404) enabledListener?.(false);
    } finally {
      busy = false;
    }
  };

  const apply = (res: PingResult, watch: string[], sent: Record<string, number>) => {
    if (!alive) return;
    enabledListener?.(true);
    const follow = new Set(res.follow ?? []);
    applySync({
      channels: res.channels,
      counts: res.newCounts,
      reads: res.reads,
      follow: res.follow ?? (uidNow() ? [] : undefined),
      mentions: uidNow() ? undefined : res.mentions,
      watchOnly: watch.filter((id) => !follow.has(id)),
      sent,
    });
  };

  // Guests have no server marks: send the ones the server needs for counts (rooms + topics on screen).
  const guestSeen = (watch: string[]) => {
    const st = getUnread().state;
    const out: Record<string, number> = {};
    for (const ch of [...st.badge, ...watch]) if (st.read[ch]) out[ch] = st.read[ch];
    return out;
  };

  const lease = createLease(LEADER_KEY, () => { if (alive) void sync(); });

  const tick = () => {
    // The chat tab always syncs (its roster/room are its own); others only when leading.
    if (!session && !lease.hold()) return;
    if (idle() && Date.now() - lastSync < TICK_IDLE_MS) return;
    void sync();
  };

  kick = () => {
    if (kickTimer || !alive) return;
    // Deferred: callers kick right after a state change that the session getters see next render.
    kickTimer = window.setTimeout(() => {
      kickTimer = 0;
      if (!alive || document.visibilityState !== 'visible') return;
      if (Date.now() - lastSync < KICK_GAP_MS) { kick(); return; }
      if (session || lease.hold()) void sync();
    }, 500);
  };

  const start = () => {
    if (timer) return;
    tick();
    timer = window.setInterval(tick, TICK_MS);
  };
  const stop = () => {
    if (timer) { window.clearInterval(timer); timer = 0; }
  };
  const onVisibility = () => {
    if (document.visibilityState !== 'visible') { lease.release(); stop(); return; }
    activeAt = Date.now();
    // Back from another tab/device: correct the badge now, not in a minute.
    if (!timer) start();
    else kick();
  };
  const onActivity = () => { activeAt = Date.now(); };

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('focus', onVisibility);
  for (const ev of ['pointerdown', 'keydown', 'scroll'] as const) {
    window.addEventListener(ev, onActivity, { passive: true });
  }
  if (document.visibilityState === 'visible') start();

  return () => {
    alive = false;
    stop();
    if (kickTimer) window.clearTimeout(kickTimer);
    kick = () => { };
    lease.release();
    stopStore();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('focus', onVisibility);
    for (const ev of ['pointerdown', 'keydown', 'scroll'] as const) {
      window.removeEventListener(ev, onActivity);
    }
  };
}
