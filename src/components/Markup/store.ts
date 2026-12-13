// The markup of the game on screen: the auto layer from the bundle, the player's own edits (this browser), what
// both give, the player's look settings and what is open. One game at a time, module state – the card layers sit
// deep inside the page's own tree.

import { useSyncExternalStore } from 'react';
import { BundleManifest, fetchBundleJson } from '../StaticViewer/bundle';
import { MkCard, MkCtx, MkGroup, MkOp, MkRule, NewOp, Price, Px, applyOps, groupAt, mkCtx, mkId } from './model';
import { CardStyle, OFF_DEF, OFF_PRESETS, PICK_DEF, PICK_PRESETS, cleanStyle, presetOf } from './looks';
import { LIM, fitOp } from './fit';
import { SrvRow, SrvState, Sync, Transient, WaitWhy, fetchFeedIds, loadSync, saveSync, sendAction, srvTime, withdrawEdit } from './sync';

export interface MkPrefs {
  frames: 'off' | 'touch' | 'always';     // the cards' outlines
  picked: 'outline' | 'tint' | 'check';   // how a picked card looks
  rules: 'off' | 'badge' | 'dim';         // marks of the rules on the cards (a look for the curious: off unless asked for)
  byTrust: boolean;                       // experimental: rules only badge until the markup is checked by people
  unmet: 'take' | 'lock';                 // a tap on a card whose requirement is unmet / whose group is full (lock: grey, a tap does nothing)
  flBar: boolean;                         // numbers rise over the points while the build's list is out of sight
  flOpen: boolean;                        // …and while it is on screen (there the new line shows itself)
  // the look library (lab cardStyles): 'game' = the game's own look, a preset id, or 'mine' = my fine-tuned one
  pk: string; pkS?: CardStyle;            // picked cards
  of: string; ofS?: CardStyle;            // cards that do not fit
  chk: boolean;                           // a check mark on a picked card
  v: number;
}
const PREFS_V = 4; // 2: rule marks became opt-in – an older save's 'badge' was the default, not a choice; 3: 'ask' is gone; 4: the look library
const PREFS_DEF: MkPrefs = { frames: 'touch', picked: 'tint', rules: 'off', byTrust: false, unmet: 'lock', flBar: true, flOpen: false, pk: 'game', of: 'game', chk: false, v: PREFS_V };

export interface MkUi {
  mode: 'play' | 'markup';
  pop: { id: string; x: number; y: number; ask?: boolean } | null; // a card's popover; ask = "Take?" first
  fix: string | null;                                              // the card on the "Fix this card" sheet
  frame: { page: number; id: string | null; draw?: boolean } | null; // the frame editor
  panel: 'prefs' | 'edits' | 'units' | null;
  grp: { id: string; fresh?: boolean; cards: string[] } | null;    // the group on its sheet, with the cards as the sheet has them now
  point: { ids: string[]; one?: boolean } | null;                  // the sheet asks to tap cards on the page (one = a single card)
  flash: { id: string; n: number } | null;                         // a card to blink (a rule's link)
}
const UI_DEF: MkUi = { mode: 'play', pop: null, fix: null, frame: null, panel: null, grp: null, point: null, flash: null };

export interface Taken { times: number; ids: string[]; color: string; up?: string[][] } // up[i]: the build's lines of upgrade i

export interface MkState {
  game: string | null;
  manifest: BundleManifest | null;
  ready: boolean;
  ops: MkOp[];
  cards: MkCard[];
  byId: Map<string, MkCard>;
  byPage: MkCard[][];
  groups: MkGroup[];              // all of them, the "not a group" ones too
  ctx: MkCtx;                     // what the rules look at: the build's takes and points against the markup
  prefs: MkPrefs;
  ui: MkUi;
  taken: Map<string, Taken>;
  takenSet: Set<string>;
  cur: Map<string, number>;       // the build's points by unit
  sync: Record<string, Sync>;     // my shared ops on the server, by op id (this browser)
  lent: Lent;                     // others' waiting edits I voted for: on for me (this browser), under my own
  checked: boolean;               // the game's shared markup is all checked by people (the patch says so)
  look: string;                   // the game's frame colour: shared patch, then my own edits
  gstyle: GameStyle;              // the game's look of picked / unavailable cards: shared patch, then my own edits
  budget: Budget;                 // the game's starting points by currency (op budget): shared patch, then my own edits
  wait: SendWait | null;          // why my queued edits are not going out right now (null = they are, or none)
}

// the queue stopped: why, when it tries again by itself (ms; none = on coming back online / logging in)
export interface SendWait { why: WaitWhy; until?: number; msg: string }

// a vote for someone's waiting edit = "I want it": it applies for me at once, under my own edits, until the
// vote goes, a moderator turns it down (gone for me too) or it is accepted (then the shared patch has it)
export type Lent = Record<string, { ops: MkOp[]; acc?: 1 }>; // by the action's server id; acc = accepted, drop on next open

export interface GameStyle { pick?: CardStyle; off?: CardStyle }
type StyleOp = { op: string; st?: string; s?: unknown };
const styleOf = (ops: StyleOp[], was: GameStyle): GameStyle => ops.reduce<GameStyle>((g, o) => (o.op === 'style' && (o.st === 'pick' || o.st === 'off')
  ? { ...g, [o.st]: cleanStyle(o.s, o.st === 'pick' ? PICK_DEF : OFF_DEF) } : g), was);

// what a card wears: my choice, the game's look, or the default
export function cardLook(prefs: MkPrefs, g: GameStyle, which: 'pick' | 'off'): CardStyle {
  const [id, mine, list, def] = which === 'pick' ? [prefs.pk, prefs.pkS, PICK_PRESETS, PICK_DEF] : [prefs.of, prefs.ofS, OFF_PRESETS, OFF_DEF];
  if (id === 'game') return g[which] ?? def;
  if (id === 'mine') return mine ? cleanStyle(mine, def) : def;
  return presetOf(list, id)?.s ?? def;
}

const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const opsKey = (game: string) => `mk.ops.${game}`;
const lentKey = (game: string) => `mk.lent.${game}`;
function loadLent(game: string): Lent {
  try { const l = JSON.parse(lsGet(lentKey(game)) ?? '{}') as Lent; return l && typeof l === 'object' ? l : {}; } catch { return {}; }
}

function loadPrefs(): MkPrefs {
  try {
    const had = JSON.parse(lsGet('mk.prefs') ?? '{}') as Partial<MkPrefs>;
    if ((had.v ?? 1) < 2 && had.rules === 'badge') delete had.rules;
    if ((had.unmet as string) === 'ask') delete had.unmet;
    if ((had.v ?? 1) < 4 && had.picked && had.picked !== 'tint') { had.pk = had.picked === 'outline' ? 'outline' : 'thin'; had.chk = had.picked === 'check'; }
    return { ...PREFS_DEF, ...had, v: PREFS_V };
  } catch { return PREFS_DEF; }
}

let auto: MkCard[] = [];
let autoGroups: MkGroup[] = [];
let autoLook = '';
let autoStyle: GameStyle = {};
let autoBudget: Budget = {};
// lower-case currency ('' = none named) → the game's starting points in it; a later op replaces, 0 = none again
export type Budget = Record<string, { n: number; unit: string | null }>;
const budgetOf = (ops: { op: string; n?: unknown; unit?: unknown }[], was: Budget): Budget => ops.reduce<Budget>((b, o) => {
  if (o.op !== 'budget' || typeof o.n !== 'number') return b;
  const unit = typeof o.unit === 'string' && o.unit.trim() ? o.unit.trim() : null;
  const out = { ...b };
  if (o.n) out[(unit ?? '').toLowerCase()] = { n: o.n, unit }; else delete out[(unit ?? '').toLowerCase()];
  return out;
}, was);
export const LOOK_DEF = '#ffffff';
const lookOf = (ops: { op: string; col?: string }[], was: string) => ops.reduce((c, o) => (o.op === 'look' && o.col ? o.col : c), was);
const NONE = { gstyle: {} as GameStyle, budget: {} as Budget, look: LOOK_DEF, ops: [] as MkOp[], cards: [] as MkCard[], byId: new Map<string, MkCard>(), byPage: [] as MkCard[][], groups: [] as MkGroup[], ctx: mkCtx([], [], new Map(), new Map()) };
let state: MkState = {
  sync: {}, lent: {}, checked: false, wait: null,
  game: null, manifest: null, ready: false, ...NONE, prefs: loadPrefs(), ui: UI_DEF,
  taken: new Map(), takenSet: new Set(), cur: new Map(),
};
const subs = new Set<() => void>();
function set(p: Partial<MkState>) { state = { ...state, ...p }; subs.forEach((f) => f()); }

export function useMk(): MkState {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => state, () => state);
}
export const mkState = () => state;

const timesOf = (taken: Map<string, Taken>) => new Map([...taken].map(([id, t]) => [id, t.times]));

// what is laid over the shared base: borrowed edits and mine, by time – my later fix of the same card wins
const layered = (ops: MkOp[], lent: Lent): MkOp[] => {
  const borrowed = Object.values(lent).flatMap((l) => l.ops);
  return borrowed.length ? [...borrowed, ...ops].sort((a, b) => a.at - b.at) : ops;
};

function rebuild(ops: MkOp[], lent = state.lent): Pick<MkState, 'ops' | 'cards' | 'byId' | 'byPage' | 'groups' | 'ctx' | 'look' | 'gstyle' | 'budget'> {
  const all = layered(ops, lent);
  const { cards, groups } = applyOps(auto, autoGroups, all);
  const byId = new Map(cards.map((c) => [c.id, c]));
  const n = state.manifest?.pages.length ?? 0;
  const byPage: MkCard[][] = Array.from({ length: n }, () => []);
  for (const c of cards) byPage[c.page]?.push(c);
  return { ops, cards, byId, byPage, groups, look: lookOf(all, autoLook || LOOK_DEF), gstyle: styleOf(all, autoStyle), budget: budgetOf(all, autoBudget), ctx: mkCtx(cards, groups, timesOf(state.taken), state.cur) };
}

// same as the notebook's suggestions: a card's key is its page + its name without punctuation
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const MANY = /multiple times|more than once|any number of times|as many times|repeatedly/i;

interface RawCard { id?: string; n: string; b: Px; c?: Price[]; r?: { k: string; t: string; c?: string[]; b?: Px }[]; h?: string[]; nb?: Px }
interface RawPage { v: number; cards: RawCard[]; secs: { id?: string; n: string; b: Px | null }[] }
// the shared patch: accepted operations folded server-side, without id / at / why
interface RawPatch { v: number; rev: number; ops: (Omit<MkOp, 'id' | 'at' | 'why' | 'share'> & Partial<MkOp>)[]; checked?: number; unchecked?: number }

// Stand-in until the labelling itself says it: a heading like "Pick a Character" / "Choose up to 3" gives the limit.
const NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const PICK = /\b(?:pick|choose|select|take)\s+(?:only\s+|just\s+|exactly\s+|up\s+to\s+)?(an?|one|two|three|four|five|six|\d+)\b/i;
const pickOf = (name: string): number => { const m = PICK.exec(name); return m ? (NUM[m[1].toLowerCase()] ?? Number(m[1])) || 0 : 0; };

async function loadAuto(m: BundleManifest): Promise<{ cards: MkCard[]; groups: MkGroup[]; checked: boolean; look?: string; style?: GameStyle; budget?: Budget }> {
  const cards: MkCard[] = [];
  const groups: MkGroup[] = [];
  const pages = await Promise.all(m.pages.map((p) => (p.markup ? fetchBundleJson<RawPage>(m.key, p.markup).catch(() => null) : null)));
  // every card of the game by name: a rule may name a card of another page ("requires X" with X two pages back)
  const inGame = new Map<string, { id: string; page: number }[]>();
  pages.forEach((raw, pi) => {
    const seen = new Map<string, number>();
    for (const rc of raw?.cards ?? []) {
      const base = `${pi}:${norm(rc.n)}`;
      const k = (seen.get(base) ?? 0) + 1;
      seen.set(base, k);
      if (k === 1) { const l = inGame.get(norm(rc.n)) ?? []; l.push({ id: rc.id || base, page: pi }); inGame.set(norm(rc.n), l); }
    }
  });
  // this page first, else the nearest page with such a card
  const findCard = (n: string, pi: number, here: Map<string, string>) => here.get(norm(n))
    ?? (inGame.get(norm(n)) ?? []).reduce<{ id: string; page: number } | null>((b, x) => (!b || Math.abs(x.page - pi) < Math.abs(b.page - pi) ? x : b), null)?.id;
  pages.forEach((raw, pi) => {
    if (!raw) return;
    const seen = new Map<string, number>();
    const idOf = new Map<string, string>(); // name → id, for the page's rules
    const made: { card: MkCard; raw: RawCard }[] = [];
    for (const rc of raw.cards) {
      const base = `${pi}:${norm(rc.n)}`;
      const k = (seen.get(base) ?? 0) + 1;
      seen.set(base, k);
      const id = rc.id || (k === 1 ? base : `${base}~${k}`); // A1: the layer's id; the formula is a fallback
      if (k === 1) idOf.set(norm(rc.n), id);
      const card: MkCard = { id, page: pi, b: rc.b, n: rc.n, c: rc.c ?? [], takes: 1, rules: [], hints: rc.h ?? [], nb: rc.nb, gs: [], from: 'auto', edited: [], gone: false };
      made.push({ card, raw: rc });
    }
    for (const { card, raw: rc } of made) {
      card.rules = (rc.r ?? []).map((r, i): MkRule => {
        const ids = (r.c ?? []).map((n) => findCard(n, pi, idOf)).filter((x): x is string => !!x);
        return { id: `a${i}`, k: r.k, t: r.t, ...(ids.length ? { cards: ids } : {}), ...(r.b ? { ref: { page: pi, b: r.b } } : {}) };
      });
      if ([...card.rules.map((r) => r.t), ...card.hints].some((t) => MANY.test(t))) card.takes = 0;
      cards.push(card);
    }
    // a heading = a group; its cards are the ones under it (below)
    const gseen = new Map<string, number>();
    for (const s of raw.secs ?? []) {
      const base = `${pi}:§${norm(s.n)}`;
      const k = (gseen.get(base) ?? 0) + 1;
      gseen.set(base, k);
      const max = pickOf(s.n);
      groups.push({ id: s.id || (k === 1 ? base : `${base}~${k}`), page: pi, n: s.n, b: s.b, max, min: 0, free: 0, pool: null, by: 'takes', t: max ? s.n : '', cards: [], col: '', from: 'auto', edited: false, gone: false });
    }
  });
  for (const c of cards) { const g = groupAt(groups, c.page, c.b[1]); c.gs = g ? [g] : []; }
  const patch = m.patch ? await fetchBundleJson<RawPatch>(m.key, m.patch).catch(() => null) : null;
  if (!patch?.ops?.length) return { cards, groups, checked: false };
  const checked = !!patch.checked && !patch.unchecked;
  // auto + shared patch = the base my own layer lays over
  const ops = patch.ops.map((o, i) => ({ why: '', share: false, ...o, id: `p${i}`, at: 0 }) as MkOp);
  const r = applyOps(cards, groups, ops);
  for (const c of r.cards) if (c.from === 'mine' || c.edited.length || c.gone) { c.shared = true; c.from = 'auto'; c.edited = []; }
  for (const g of r.groups) if (g.from === 'mine' || g.edited || g.gone) { g.shared = true; g.from = 'auto'; g.edited = false; }
  return { ...r, checked, look: lookOf(patch.ops, ''), style: styleOf(patch.ops as StyleOp[], {}), budget: budgetOf(patch.ops, {}) };
}

// Edits saved by an earlier build of this demo, where a card had one group ("its group is g") and a group's limit
// always counted takes: the same edits in today's words.
function upgrade(ops: MkOp[]): MkOp[] {
  type Old = { on?: boolean; g: string | null; by?: string };
  if (!ops.some((o) => (o.op === 'group' && (o as Old).on == null) || (o.op === 'sec' && !(o as Old).by))) return ops;
  const out: MkOp[] = [];
  for (const o of ops) {
    if (o.op === 'sec' && !(o as Old).by) { out.push({ ...o, by: 'takes' }); continue; }
    if (o.op !== 'group' || (o as Old).on != null) { out.push(o); continue; }
    const g = (o as Old).g;
    const was = applyOps(auto, autoGroups, out).cards.find((c) => c.id === o.card)?.gs ?? [];
    const batch = o.batch ?? o.id;
    for (const x of was) if (x !== g) out.push({ ...o, id: mkId(), batch, g: x, on: false });
    if (g && !was.includes(g)) out.push({ ...o, batch, g, on: true });
  }
  return out;
}

export function mkOpen(game: string, manifest: BundleManifest) {
  if (state.game === game && state.manifest === manifest) return;
  auto = []; autoGroups = []; autoLook = ''; autoStyle = {}; autoBudget = {};
  let ops: MkOp[] = [];
  try { ops = JSON.parse(lsGet(opsKey(game)) ?? '[]') as MkOp[]; } catch { /* a broken save: start clean */ }
  // accepted ones are in the shared patch this open loads
  const lent = Object.fromEntries(Object.entries(loadLent(game)).filter(([, l]) => !l.acc)) as Lent;
  lsSet(lentKey(game), JSON.stringify(lent));
  stopRetry();
  set({ game, manifest, ready: false, ui: UI_DEF, ...NONE, ops, taken: new Map(), takenSet: new Set(), cur: new Map(), sync: loadSync(game), lent, checked: false, wait: null });
  loadAuto(manifest).then((a) => {
    if (state.game !== game || state.manifest !== manifest) return;
    auto = a.cards; autoGroups = a.groups; autoLook = a.look ?? ''; autoStyle = a.style ?? {}; autoBudget = a.budget ?? {};
    const ops = upgrade(state.ops);
    if (ops !== state.ops) lsSet(opsKey(game), JSON.stringify(ops));
    set({ ready: true, checked: a.checked, ...rebuild(ops) });
    // edits suggested to everyone before there was a server to take them; and ones the old server refused (before
    // 2026-12 it refused a new card without a name, edits of my own new card / group, real games' long prices and
    // currencies…) – sent again once, fitted; the new server's texts never match, so a refusal now stays
    const old = ops.filter((o) => o.share && (!state.sync[o.id] || OLD_REFUSAL.test(state.sync[o.id].err ?? '')));
    if (old.length) setSync(Object.fromEntries(old.map((o) => [o.id, { st: 'queued' } as Sync])));
    void mkFlush();
    void checkLent(game);
  }).catch(() => {});
}
export function mkClose() {
  auto = []; autoGroups = []; autoLook = ''; autoStyle = {}; autoBudget = {};
  stopRetry();
  set({ game: null, manifest: null, ready: false, ...NONE, ui: UI_DEF, sync: {}, lent: {}, checked: false, wait: null });
}

// well under the server's request limit (mkMaxBody, 256 KiB): text may grow when escaped
const MAX_ACTION_BYTES = 160_000;

export function mkEdit(...ops: NewOp[]): MkOp[] {
  if (!state.game || !ops.length) return [];
  const at = Date.now();
  // one action = one line in the list of edits; past the server's batch size (ops, or the request's bytes: a
  // currency renamed on hundreds of cards with long rule texts) it goes as several.
  // Fitted to the server's limits here, once for every sheet: an edit it refuses is lost for everyone else.
  const fitted = ops.map((o) => ({ ...fitOp(o), id: mkId(), at } as MkOp));
  let batch = fitted.length > 1 ? mkId() : '';
  let n = 0, bytes = 0;
  const made = fitted.map((o) => {
    const size = JSON.stringify(o).length + 40; // the batch id and the request's own wrapping
    if (batch && (n >= LIM.batchOps || bytes + size > MAX_ACTION_BYTES)) { batch = mkId(); n = 0; bytes = 0; }
    n++; bytes += size;
    return batch ? { ...o, batch } : o;
  });
  const all = [...state.ops, ...made];
  lsSet(opsKey(state.game), JSON.stringify(all));
  set(rebuild(all));
  const shared = made.filter((o) => o.share);
  if (shared.length) {
    setSync(Object.fromEntries(shared.map((o) => [o.id, { st: 'queued' } as Sync])));
    void mkFlush();
  }
  return made;
}
// my layer is mine: an edit taken back is simply gone; on the server it is withdrawn while it still can be
export function mkUndo(ids: string[]) {
  if (!state.game) return;
  const game = state.game;
  const all = state.ops.filter((o) => !ids.includes(o.id));
  lsSet(opsKey(game), JSON.stringify(all));
  set(rebuild(all));
  const sids = new Set(ids.map((id) => state.sync[id]).filter((x) => x?.sid && (x.st === 'proposed' || (x.st === 'accepted' && !x.checked))).map((x) => x!.sid!));
  for (const sid of sids) void withdrawEdit(game, sid);
  const sync = { ...state.sync };
  for (const id of ids) delete sync[id];
  saveSync(game, sync);
  set({ sync });
}

// the old server's refusal texts: "operation 2 (group): no such group", "1–50 operations per request"
const OLD_REFUSAL = /^operation \d+ \(|^1–\d+ operations per request/;

// a refused edit, sent again as it is (the server may take it now: what it built on is there, a limit changed)
export function mkResend(ids: string[]) {
  if (!state.game) return;
  const mine = new Set(state.ops.filter((o) => o.share).map((o) => o.id));
  const p = Object.fromEntries(ids.filter((id) => mine.has(id) && state.sync[id]?.st === 'refused').map((id) => [id, { st: 'queued' } as Sync]));
  if (!Object.keys(p).length) return;
  setSync(p);
  void mkFlush();
}

function setSync(p: Record<string, Sync>) {
  if (!state.game) return;
  const sync = { ...state.sync, ...p };
  saveSync(state.game, sync);
  set({ sync });
}

// send the queued actions, oldest first. At the first trouble the queue stops and says why (state.wait); it goes on
// by itself: after the site's limit when the server says, after a failure with a growing pause, offline when the
// browser is back. The queue lives in this browser (localStorage): reopening the game later sends the rest too.
let flushing = false;
let retryT = 0;
function stopRetry() { if (retryT) { window.clearTimeout(retryT); retryT = 0; } }
function retryIn(ms: number) { stopRetry(); retryT = window.setTimeout(() => { retryT = 0; void mkFlush(); }, ms); }
export async function mkFlush(now = false) {
  if (flushing || !state.game || !state.ready) return;
  // under the site's limit a new edit only joins the queue: asking again before the time is a wasted refusal
  if (!now && state.wait?.why === 'limit' && (state.wait.until ?? 0) > Date.now()) return;
  flushing = true;
  stopRetry();
  const game = state.game;
  try {
    for (;;) {
      if (state.game !== game) return;
      const q = state.ops.filter((o) => o.share && state.sync[o.id]?.st === 'queued');
      if (!q.length) { if (state.wait) set({ wait: null }); return; }
      const key = q[0].batch ?? q[0].id;
      const action = q.filter((o) => (o.batch ?? o.id) === key);
      try {
        setSync(await sendAction(game, action.map(fitOp))); // ops saved before fitOp existed get fitted too
        if (state.wait) set({ wait: null });
      } catch (e) {
        if (!(e instanceof Transient)) throw e;
        if (state.game !== game) return;
        const now = Date.now();
        switch (e.why) {
          case 'limit': { // not a failure: the edits simply wait their turn
            const ms = Math.min(Math.max(e.retry, 5), 24 * 3600) * 1000;
            set({ wait: { why: 'limit', until: now + ms, msg: e.message } });
            retryIn(ms + 1000);
            return;
          }
          case 'offline':
            set({ wait: { why: 'offline', until: now + 60e3, msg: e.message } });
            retryIn(60e3); // 'online' does not always fire (a dropped Wi-Fi with the link still up)
            return;
          case 'auth':
            set({ wait: { why: 'auth', msg: e.message } }); // goes on after logging in (mkLoggedIn)
            return;
          default: {
            // the server failed: three tries over a day – it will not pass; it is marked not sent with the reason,
            // so the edits after it go on
            const first = state.sync[action[0].id]?.fail ?? now;
            const tries = (state.sync[action[0].id]?.tries ?? 0) + 1;
            const stuck = tries >= 3 && now - first > 24 * 3600e3;
            setSync(Object.fromEntries(action.map((o) => [o.id, stuck
              ? { st: 'refused', err: `the site kept failing to save it for a day (${e.message})` } as Sync
              : { st: 'queued', fail: first, tries } as Sync])));
            if (stuck) continue;
            const ms = Math.min(30e3 * 2 ** Math.min(tries - 1, 5), 15 * 60e3);
            set({ wait: { why: 'server', until: now + ms, msg: e.message } });
            retryIn(ms);
            return;
          }
        }
      }
    }
  } finally { flushing = false; }
}
// does the site have this card / group: the base (auto + the shared patch), or made by my own edit that went out or
// waits in the queue (it goes before anything that builds on it). Not: my private ones, others' borrowed ones.
const LOST: (SrvState | undefined)[] = ['refused', 'rejected', 'withdrawn', 'reverted'];
function madeByMe(make: (o: MkOp) => boolean): boolean {
  return state.ops.some((o) => make(o) && o.share && !LOST.includes(state.sync[o.id]?.st));
}
export function mkKnown() {
  const base = new Set(auto.map((c) => c.id));
  const baseG = new Set(autoGroups.map((g) => g.id));
  return {
    card: (id: string) => base.has(id) || madeByMe((o) => o.op === 'add' && o.card === id),
    group: (id: string) => baseG.has(id) || madeByMe((o) => o.op === 'sec' && o.g === id),
  };
}
// can a group's rule go to the site: its group and every card and group it names are there (made: a group made in
// the same action)
export function mkRuleSendable(owner: string, r: MkRule, made?: string): boolean {
  const k = mkKnown();
  const grp = (g: string) => g === made || k.group(g);
  return grp(owner) && (r.cards ?? []).every(k.card) && (!r.g || grp(r.g));
}
// how many of my edits wait to go out
export const mkQueued = (s: MkState) => s.ops.filter((o) => o.share && s.sync[o.id]?.st === 'queued').length;
// logged in again: the queue that waited for it goes on
export function mkLoggedIn() { if (state.wait?.why === 'auth') void mkFlush(); }
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { void mkFlush(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.wait && state.wait.why !== 'limit') void mkFlush(); });
}

// the feed knows the newest state of my edits (a vote let them out, a moderator turned them down)
export function mkSyncFrom(rows: SrvRow[]) {
  const p: Record<string, Sync> = {};
  for (const r of rows) {
    if (!r.mine) continue;
    for (const o of [r.op, ...(r.more ?? [])]) if (state.sync[o.id]) p[o.id] = { sid: r.id, st: r.state, checked: r.checked };
  }
  if (Object.keys(p).length) setSync(p);
}
// the card and the group as they stood right before one of my edits (for "was → now" in the list of edits)
export function mkBefore(opId: string): { card?: MkCard; group?: MkGroup } {
  const i = state.ops.findIndex((o) => o.id === opId);
  if (i < 0) return {};
  const o = state.ops[i];
  const was = applyOps(auto, autoGroups, state.ops.slice(0, i));
  const card = was.cards.find((c) => c.id === o.card);
  const gid = o.op === 'sec' || o.op === 'unsec' || o.op === 'grule' || o.op === 'gunrule' ? o.g : null;
  return { card, group: gid ? was.groups.find((g) => g.id === gid) : undefined };
}
export function mkUi(p: Partial<MkUi>) { set({ ui: { ...state.ui, ...p } }); }
export function mkSetPrefs(p: Partial<MkPrefs>) {
  const prefs = { ...state.prefs, ...p };
  lsSet('mk.prefs', JSON.stringify(prefs));
  set({ prefs });
}
// what the open build holds: the cards taken and the points left
export function mkSetBuild(taken: Map<string, Taken>, cur: Map<string, number>) {
  set({ taken, takenSet: new Set(taken.keys()), cur, ctx: mkCtx(state.cards, state.groups, timesOf(taken), cur) });
}

// the build's section for a card's line: its (first named) group
export const secOf = (card: MkCard): string | null => card.gs.map((g) => state.ctx.groups.get(g)?.n).find((n) => !!n) ?? null;

// ---------------------------------------------------------------- borrowed edits (see Lent)

function saveLent(game: string, lent: Lent) {
  lsSet(lentKey(game), JSON.stringify(lent));
  if (state.game === game) set({ lent, ...rebuild(state.ops, lent) });
}
// my vote on someone's action went through: + and still waiting = on for me; anything else = off
// (works for a game not on screen too – the edits page)
export function mkVoted(game: string, sid: string, v: number, row: { st?: SrvState; mine?: boolean; op: MkOp; more?: MkOp[] | null; at: number }) {
  const lent = state.game === game ? state.lent : loadLent(game);
  const on = v === 1 && row.st === 'proposed' && !row.mine;
  if (on === !!lent[sid]) return;
  const next = { ...lent };
  if (on) next[sid] = { ops: [row.op, ...(row.more ?? [])].map((o) => ({ ...o, share: false, at: row.at })) };
  else delete next[sid];
  saveLent(game, next);
}
// the server's word on borrowed actions: my vote is gone (another browser) → off; turned down / withdrawn → off;
// accepted → stays until the next open brings the patch with it. A + vote from another browser → on.
export function mkLentFrom(game: string, rows: SrvRow[]) {
  const lent = state.game === game ? state.lent : loadLent(game);
  const next = { ...lent };
  let changed = false;
  for (const r of rows) {
    if (r.mine || r.game !== game) continue;
    const had = next[r.id];
    if (r.state === 'proposed' && r.my === 1) {
      if (!had) { next[r.id] = { ops: [r.op, ...(r.more ?? [])].map((o) => ({ ...o, share: false, at: srvTime(r.at) })) }; changed = true; }
    } else if (had && r.state === 'accepted' && r.my === 1) {
      if (!had.acc) { next[r.id] = { ...had, acc: 1 }; changed = true; }
    } else if (had) { delete next[r.id]; changed = true; }
  }
  if (changed) saveLent(game, next);
}
// on open: ask about the borrowed ones only (the feed may not be opened at all)
async function checkLent(game: string) {
  const ids = Object.keys(state.lent).slice(0, 50); // the server's page; the rest wait for the next open
  if (!ids.length) return;
  const f = await fetchFeedIds(game, ids);
  if (!f || state.game !== game) return;
  const got = new Set(f.map((r) => r.id));
  mkLentFrom(game, f);
  // not in the answer at all (deleted, rolled back away) = nothing to borrow any more
  const left = Object.fromEntries(Object.entries(state.lent).filter(([id]) => got.has(id) || !ids.includes(id))) as Lent;
  if (Object.keys(left).length !== Object.keys(state.lent).length) saveLent(game, left);
}
