// Crowd markup of a static game: cards (frame, name, prices, rules), groups of cards (how many may be taken, free
// picks, an own pool of points), the edits a player makes to them, and what the auto layer + the edits give.
// One edit = one operation on one card or one group.
// The rule kinds and their logic are the CYOA Brew engine's (requirements, incompatible, max_choices with the radio
// swap, min_choices, budget, free_first, modify_cost, modify_group_limit, force_selection, scaling cost). Brew's
// formulas were JS strings; here a rule is data only – anyone may edit it, so nothing of it is ever run as code.
// No React, no storage.

import type { CardStyle } from './looks';

export type Px = [number, number, number, number]; // x0, y0, x1, y1 in page px
export type Price = [number, string | null];       // delta (minus = spend), unit as the game writes it

export interface MkRef { page: number; b: Px; card?: string } // a place in the game an edit or a rule points at

export type CostMode = 'add' | 'mul' | 'set';

// A rule has three levels, each optional above the first: the game's words → what it is about → numbers.
export interface MkRule {
  id: string;
  k: string;             // RULES[].k; an unknown kind is kept and shown as text
  t: string;
  cards?: string[];      // the cards it is about
  need?: number;         // requires: how many of `cards` (absent = any one, 0 = all of them)
  g?: string;            // a group it is about, instead of cards
  n?: number;            // a price change (in what the player pays: −2 = two cheaper), a count, an amount of points
  mode?: CostMode;       // how n changes a price: added (default), multiplied by, or becomes the price
  unit?: string | null;
  most?: boolean;        // requires points: at most n (the stat must not be above it), not at least
  ref?: MkRef;
  // 2026-12-15 (written by moderators and the agent desk; the player's rule sheet keeps them as they are)
  per?: number;          // cost_mod / cost_give / grants: once per this many takes of what it points at (1 = each)
  unless?: string[];     // the rule is off while one of these cards is taken
  gs?: string[];         // max_groups: the groups, of which at most n may have picks
  ns?: number[];         // steps: what take 1, 2, … costs (in what the player pays; the last one repeats)
  c?: Price[];           // alt: another price the player may pay instead of the card's
}

export type MkField = 'box' | 'name' | 'cost' | 'takes' | 'rules' | 'group' | 'ups';

// An upgrade: a level bought on top of the taken card ("+5 for the improved version"), with its own price as the game
// writes it – not a change of the card's price. Levels go in order: the second only after the first.
export interface MkUp { n: string; c: Price[] }

export interface MkCard {
  id: string;
  page: number;
  b: Px;
  n: string;
  c: Price[];
  takes: number;          // 1 = once, N = up to N times, 0 = any number
  rules: MkRule[];
  hints: string[];
  nb?: Px;                // the name's line
  gs: string[];           // its groups: none, one, seldom several (a group is a tag on the card)
  from: 'auto' | 'mine';
  edited: MkField[];      // what my layer changed
  gone: boolean;          // "not a card" in my layer
  shared?: boolean;       // changed by the shared (accepted) patch
  sh?: [number, number][]; // its outline as a polygon, in % of the frame (Brew's shapePoints); none = the frame itself
  ups?: MkUp[];           // its upgrades, in order (none = the card has no levels)
}

// A group is a list of cards, not a zone: the auto layer makes one per heading, people regroup by tapping cards.
export interface MkGroup {
  id: string;
  page: number;           // where its heading stands (a hand-made one: where it was made)
  n: string;
  b: Px | null;           // the heading's box, when it came from one
  max: number;            // how many of its cards may be taken: 0 = any number, 1 = one of them (a new pick replaces the old)
  min: number;            // at least this many (0 = may be skipped)
  free: number;           // the first N picks cost nothing
  pool: { n: number; unit: string | null } | null; // its own points: its cards are paid from here first
  by: 'takes' | 'cards';  // what the limit counts: every take (a ×2 card fills two places) or a card once
  t: string;              // the game's words: "Pick up to 8"
  cards: string[];        // derived: its cards in reading order
  col: string;            // derived: its colour on the page
  from: 'auto' | 'mine';
  edited: boolean;
  gone: boolean;          // "not a group": its cards stand alone
  shared?: boolean;       // changed by the shared (accepted) patch
  rules?: MkRule[];       // its own rules (GROUP_RULES): every card of it obeys them, cards that join later too
  tag?: boolean;          // a tag: a named set of cards for rules to point at – no limit, no heading, keeps other groups
}
export type GroupRule = Pick<MkGroup, 'n' | 'max' | 'min' | 'free' | 'pool' | 'by' | 't' | 'tag'>;

interface OpBase {
  id: string; at: number;
  card: string;          // '' for an operation on a group
  page: number;
  why: string;           // the reason: a quick pick or the player's words
  ref?: MkRef;
  share: boolean;        // suggested to everyone (else only mine)
  batch?: string;        // operations of one action (a group made of five cards) – one line in the list of edits
}
export type MkOp = OpBase & (
  | { op: 'box'; b: Px }
  | { op: 'name'; n: string }
  | { op: 'cost'; c: Price[] }
  | { op: 'takes'; takes: number }
  | { op: 'ups'; ups: MkUp[] }            // the card's whole list of upgrades ([] = none)
  | { op: 'rule'; rule: MkRule }          // add, or replace the rule with this id
  | { op: 'unrule'; rid: string }
  | { op: 'add'; b: Px; n: string; c: Price[] }
  | { op: 'del' }
  | { op: 'undel' }
  | { op: 'group'; g: string; on: boolean } // the card joins the group / leaves it
  | ({ op: 'sec'; g: string } & GroupRule) // a group: a new one, or its name and rule
  | { op: 'unsec'; g: string }            // not a group
  | { op: 'grule'; g: string; rule: MkRule } // the group's own rule: add, or replace the one with this id (card '')
  | { op: 'gunrule'; g: string; rid: string }
  | { op: 'ask'; text: string }           // in words, for a moderator or an agent to turn into a rule
  | { op: 'mech'; text: string }          // "the game needs a mechanic the list lacks" – goes to the site's author
  | { op: 'look'; col: string }           // the game's frame colour for everyone (#rrggbb, card '')
  | { op: 'budget'; n: number; unit: string | null } // the game's starting points in a currency (card ''; 0 = none)
  | { op: 'shape'; sh: [number, number][] } // the card's outline as a polygon in % of its frame; [] = the frame again
  | { op: 'style'; st: 'pick' | 'off'; s: CardStyle } // the game's look of picked / unavailable cards (card '')
);
// Omit over the union's members (a plain Omit would collapse it)
export type NewOp = MkOp extends infer T ? (T extends MkOp ? Omit<T, 'id' | 'at'> : never) : never;

export type About = 'cards' | 'group' | 'points';
export interface RuleDef {
  k: string; label: string; hint: string;
  common: boolean;         // on the sheet; the rest sit in a "More" menu
  about: About[];          // what it can point at; none = words only
  need?: boolean;          // cards: one of / all / N of
  num?: 'cost' | 'count';  // a price change (mode, number, unit) or a plain number
  old?: boolean;           // written by the auto layer or older edits; shown, not offered (it lives on the group now)
  staff?: boolean;         // written by moderators (agent desk); shown, not offered on the player's sheet
}
export const RULES: RuleDef[] = [
  { k: 'requires', label: 'Requires', hint: 'needs other cards, picks from a group, or points', common: true, about: ['cards', 'group', 'points'], need: true },
  { k: 'excludes', label: 'Not with', hint: 'cannot go together with these cards or with a group', common: true, about: ['cards', 'group'] },
  { k: 'cost_mod', label: 'Discount', hint: 'its price changes when these are taken', common: true, about: ['cards', 'group'], num: 'cost' },
  { k: 'cost_give', label: 'Changes prices', hint: 'taking it changes the price of other cards', common: false, about: ['cards', 'group'], num: 'cost' },
  { k: 'limit_mod', label: 'Changes a limit', hint: 'taking it gives a group more or fewer picks', common: false, about: ['group'], num: 'count' },
  { k: 'force', label: 'Takes another card', hint: 'taking it takes these cards too', common: false, about: ['cards'] },
  { k: 'scale', label: 'Price grows', hint: 'every next take costs this much more', common: false, about: [], num: 'cost' },
  { k: 'grants', label: 'Gives points', hint: 'words only – what it gives goes into the price as “+ gives”', common: false, about: [] },
  { k: 'roll', label: 'Dice roll', hint: 'the outcome is rolled – words only', common: false, about: [] },
  { k: 'note', label: 'Just a note', hint: 'words only – shown as a hint', common: false, about: [] },
  { k: 'limit', label: 'Limit', hint: 'words – the number is set on the card’s group', common: false, about: [], old: true },
  { k: 'free_first', label: 'First N free', hint: 'words – set on the card’s group', common: false, about: [], old: true },
  { k: 'budget', label: 'Own budget', hint: 'words – set on the card’s group', common: false, about: [], old: true },
  { k: 'alt', label: 'Or pay', hint: 'another price the player may pay instead', common: false, about: [], staff: true },
  { k: 'steps', label: 'Price per take', hint: 'take 1 costs this, take 2 that…', common: false, about: [], staff: true },
  { k: 'max_groups', label: 'Groups at most', hint: 'picks from at most N of these groups', common: false, about: [], staff: true },
  { k: 'limit_as', label: 'Limit from a group', hint: 'as many picks here as are taken in another group', common: false, about: ['group'], staff: true },
];
// what a group may hold (mirror of markupGroupRuleKinds on the server): the rest are about one card
export const GROUP_RULES = ['requires', 'excludes', 'cost_mod', 'note', 'grants', 'max_groups', 'limit_as'];

// a card's rules and its groups' (g: the group a rule comes from); a group's rule about the group itself is skipped
export interface CardRule { r: MkRule; g?: MkGroup }
export function rulesOf(card: MkCard, groups: ReadonlyMap<string, MkGroup> | MkGroup[]): CardRule[] {
  const get = (id: string) => (Array.isArray(groups) ? groups.find((g) => g.id === id) : groups.get(id));
  const out: CardRule[] = card.rules.map((r) => ({ r }));
  for (const id of card.gs) {
    const g = get(id);
    if (g && !g.gone) for (const r of g.rules ?? []) if (r.g !== g.id) out.push({ r, g });
  }
  return out;
}

// what a rule does, without its id (mirror of mkRuleKey on the server): the words count only with no target
export function ruleKey(r: MkRule): string {
  const cards = [...(r.cards ?? [])].sort().join(',');
  const n = (v: number | undefined) => (v == null ? '' : String(v));
  let key = [r.k, cards, r.g ?? '', n(r.n), n(r.need), r.mode === 'add' ? '' : r.mode ?? '', (r.unit ?? '').trim().toLowerCase(), String(r.most === true)].join('|');
  // the 2026-12 fields, only when there: keys of older rules stay as they were
  const extra = [n(r.per), [...(r.unless ?? [])].sort().join(','), [...(r.gs ?? [])].sort().join(','), r.ns ? JSON.stringify(r.ns) : '', r.c ? JSON.stringify(r.c) : ''].join(';');
  if (extra !== ';;;;') key += `|${extra}`;
  return !cards && !r.g && r.n == null && !r.gs?.length && !r.ns && !r.c ? `${key}|${(r.t ?? '').trim()}` : key;
}

export const ruleDef = (k: string): RuleDef => RULES.find((r) => r.k === k) ?? { k, label: k, hint: '', common: false, about: [] };

// one tap instead of typing why
export const REASONS = {
  name: ['Read wrong', 'Not the name'],
  cost: ['Read wrong', 'Price is elsewhere on the card', 'Free'],
  box: ['Frame is off'],
  takes: ['Says so on the card'],
  ups: ['Says so on the card'],
  rule: ['Says so on the card', 'Says so elsewhere'],
  grule: ['Says so in the heading', 'Says so in the text', 'Says so elsewhere'],
  group: ['Wrong group'],
  sec: ['Says so in the heading', 'Says so in the text', 'Grouped wrong'],
  del: ['Not a choice', 'Duplicate', 'Just text'],
  add: ['Missing card'],
} as const;

let seq = 0;
export const mkId = (): string => `${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const samePx = (a: Px, b: Px) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
export const samePrice = (a: Price[], b: Price[]) => a.length === b.length && a.every((p, i) => p[0] === b[i][0] && (p[1] ?? '') === (b[i][1] ?? ''));
const unitKey = (u: string | null | undefined) => (u ?? '').trim().toLowerCase();

// the group a place on a page stands in: the nearest heading above it (this page, else the last one before)
export function groupAt(groups: Iterable<MkGroup>, page: number, y: number): string | null {
  let best: MkGroup | null = null;
  for (const g of groups) {
    if (!g.b || g.gone) continue;
    if (g.page > page || (g.page === page && g.b[1] > y)) continue;
    if (!best || g.page > best.page || (g.page === best.page && g.b[1] > best.b![1])) best = g;
  }
  return best?.id ?? null;
}

export const GROUP_COLORS = ['#4fc3f7', '#ffb74d', '#ba68c8', '#81c784', '#f06292', '#fff176', '#4db6ac', '#ff8a65', '#9575cd', '#aed581'];

// the auto layer with a player's operations on top (in order, later wins)
export function applyOps(auto: MkCard[], autoGroups: MkGroup[], ops: MkOp[]): { cards: MkCard[]; groups: MkGroup[] } {
  const out = new Map<string, MkCard>();
  // the base keeps its own "gone": a base folded from auto + shared patch may already hide a card or a group
  for (const c of auto) out.set(c.id, { ...c, rules: [...c.rules], gs: [...c.gs], edited: [] });
  const gs = new Map<string, MkGroup>();
  for (const g of autoGroups) gs.set(g.id, { ...g, cards: [], edited: false });
  const mark = (c: MkCard, f: MkField) => { if (!c.edited.includes(f)) c.edited.push(f); };
  for (const o of ops) {
    if (o.op === 'sec') {
      const rule: GroupRule = { n: o.n, max: o.max, min: o.min, free: o.free, pool: o.pool, by: o.by, t: o.t, tag: o.tag || undefined };
      const g = gs.get(o.g);
      if (g) Object.assign(g, rule, { edited: true, gone: false });
      else gs.set(o.g, { id: o.g, page: o.page, b: null, ...rule, cards: [], col: '', from: 'mine', edited: false, gone: false });
      continue;
    }
    if (o.op === 'unsec') { const g = gs.get(o.g); if (g) g.gone = true; continue; }
    if (o.op === 'grule' || o.op === 'gunrule') {
      const g = gs.get(o.g);
      if (!g) continue;
      const rs = g.rules ?? [];
      if (o.op === 'gunrule') g.rules = rs.filter((r) => r.id !== o.rid);
      else g.rules = rs.some((r) => r.id === o.rule.id) ? rs.map((r) => (r.id === o.rule.id ? o.rule : r)) : [...rs, o.rule];
      g.edited = true;
      continue;
    }
    if (o.op === 'add') {
      const g = groupAt(gs.values(), o.page, o.b[1]);
      out.set(o.card, { id: o.card, page: o.page, b: o.b, n: o.n, c: o.c, takes: 1, rules: [], hints: [], gs: g ? [g] : [], from: 'mine', edited: [], gone: false });
      continue;
    }
    const c = out.get(o.card);
    if (!c) continue;
    switch (o.op) {
      case 'box': c.b = o.b; mark(c, 'box'); break;
      case 'name': c.n = o.n; mark(c, 'name'); break;
      case 'cost': c.c = o.c; mark(c, 'cost'); break;
      case 'takes': c.takes = o.takes; mark(c, 'takes'); break;
      case 'ups': c.ups = o.ups.length ? o.ups.map((u) => ({ n: u.n, c: u.c })) : undefined; mark(c, 'ups'); break;
      case 'shape': c.sh = o.sh.length >= 3 ? o.sh : undefined; mark(c, 'box'); break;
      case 'rule': {
        const i = c.rules.findIndex((r) => r.id === o.rule.id);
        // a new rule that says what one there already says is not added again (mirror of applyRule on the server)
        if (i >= 0) c.rules[i] = o.rule; else if (!c.rules.some((r) => ruleKey(r) === ruleKey(o.rule))) c.rules.push(o.rule);
        mark(c, 'rules');
        break;
      }
      case 'unrule': c.rules = c.rules.filter((r) => r.id !== o.rid); mark(c, 'rules'); break;
      case 'group': c.gs = o.on ? [...c.gs.filter((x) => x !== o.g), o.g] : c.gs.filter((x) => x !== o.g); mark(c, 'group'); break;
      case 'del': c.gone = true; break;
      case 'undel': c.gone = false; break;
      default: break; // ask / mech: words for people, the card itself is unchanged
    }
  }
  const cards = [...out.values()];
  const order = [...cards].sort((a, b) => a.page - b.page || (Math.abs(a.b[1] - b.b[1]) > 24 ? a.b[1] - b.b[1] : a.b[0] - b.b[0]));
  for (const c of order) {
    c.gs = c.gs.filter((id) => { const g = gs.get(id); return !!g && !g.gone; });
    if (!c.gone) for (const id of c.gs) gs.get(id)!.cards.push(c.id);
  }
  const groups = [...gs.values()];
  groups.forEach((g, i) => { g.col = GROUP_COLORS[i % GROUP_COLORS.length]; });
  return { cards, groups };
}

// ---------------------------------------------------------------- what the build says about the cards

interface Give { by: string; mode: CostMode; n: number; unit: string | null }

// everything the rules look at, counted once per change of the build or of the markup
export interface MkCtx {
  byId: ReadonlyMap<string, MkCard>;
  groups: ReadonlyMap<string, MkGroup>;                 // the live ones
  times: ReadonlyMap<string, number>;                   // card → its takes in the build
  cur: ReadonlyMap<string, number>;                     // unit (lower case; '' = the main one) → points left
  inGroup: ReadonlyMap<string, number>;                 // group → takes of its cards
  spent: ReadonlyMap<string, Map<string, number>>;      // group → unit → what its taken cards cost
  max: ReadonlyMap<string, number>;                     // group → its limit with the taken cards' changes
  capped: ReadonlySet<string>;                          // groups whose limit comes from another group (limit_as): 0 = none may be taken
  gives: ReadonlyMap<string, Give[]>;                   // card id or 'g:<group>' → price changes from taken cards
}

// what k takes of one card count for in its group
const countIn = (g: MkGroup, k: number) => (g.by === 'cards' ? Math.min(1, k) : k);

export function mkCtx(cards: MkCard[], groups: MkGroup[], times: ReadonlyMap<string, number>, cur: ReadonlyMap<string, number>): MkCtx {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const gs = new Map(groups.filter((g) => !g.gone).map((g) => [g.id, g]));
  const inGroup = new Map<string, number>();
  const spent = new Map<string, Map<string, number>>();
  const max = new Map<string, number>();
  const gives = new Map<string, Give[]>();
  for (const g of gs.values()) max.set(g.id, g.max);
  for (const [id, k] of times) {
    const c = byId.get(id);
    if (!c || c.gone || k <= 0) continue;
    for (const id of c.gs) {
      const g = gs.get(id);
      if (!g) continue;
      inGroup.set(id, (inGroup.get(id) ?? 0) + countIn(g, k));
      const m = spent.get(id) ?? new Map<string, number>();
      spent.set(id, m);
      for (const [d, u] of c.c) if (d < 0) m.set(unitKey(u), (m.get(unitKey(u)) ?? 0) - d * k);
    }
    for (const r of c.rules) {
      // a group without a limit stays without one
      if (r.k === 'limit_mod' && r.g && r.n && max.get(r.g)) max.set(r.g, Math.max(1, max.get(r.g)! + r.n * k));
      if (r.k === 'cost_give' && r.n != null) {
        if (r.unless?.some((i) => (times.get(i) ?? 0) > 0)) continue;
        // per: the change counts once per that many takes of the giver (add only)
        const k2 = r.per && (r.mode ?? 'add') === 'add' ? Math.floor(k / r.per) : 1;
        if (!k2) continue;
        const give: Give = { by: c.id, mode: r.mode ?? 'add', n: r.n * k2, unit: r.unit ?? null };
        for (const key of r.g ? [`g:${r.g}`] : r.cards ?? []) gives.set(key, [...(gives.get(key) ?? []), give]);
      }
    }
  }
  // "as many as taken in that group" (limit_as, a group's own rule): over its own limit, 0 included
  const capped = new Set<string>();
  for (const g of gs.values()) {
    for (const r of g.rules ?? []) {
      if (r.k !== 'limit_as' || !r.g || !gs.has(r.g) || r.unless?.some((i) => (times.get(i) ?? 0) > 0)) continue;
      max.set(g.id, Math.max(0, Math.floor((inGroup.get(r.g) ?? 0) * (r.n ?? 1))));
      capped.add(g.id);
    }
  }
  return { byId, groups: gs, times, cur, inGroup, spent, max, capped, gives };
}

export type RuleState = 'ok' | 'unmet' | 'clash';
export interface GrpView { g: MkGroup; taken: number; max: number; full: boolean; over: boolean }
export interface CardView {
  state: RuleState;
  why: string[];          // what is unmet / what it clashes with
  hard: boolean;          // more stands in the way than a full "one of" group (that one a new pick simply replaces)
  price: Price[];         // the price of a take: discounts, free picks, the group's pool
  mods: string[];         // "−2 Staff"
  grps: GrpView[];        // its groups
  pays: Price[][];        // what it may be paid with: [its price, …the "or pay" ones] (one = no choice)
  pay: number;            // the one this view is priced in (index in pays)
}

const modText = (mode: CostMode, n: number) => (mode === 'mul' ? `×${n}` : mode === 'set' ? `=${n}` : `${n > 0 ? '+' : '−'}${Math.abs(n)}`);
// n is in what the player pays; a price is a delta (minus = spend), hence the signs. A discount never turns a cost into a gain.
// the price part a rule in this unit changes: that unit, else the first part ("points" against "p" or none)
const partOf = (price: Price[], unit: string | null | undefined) => Math.max(0, price.findIndex((p) => !unit || unitKey(p[1]) === unitKey(unit)));
// does the card give (not cost) the part a rule in this unit changes
export const givesIn = (price: Price[], unit: string | null | undefined): boolean => (price[partOf(price, unit)]?.[0] ?? 0) > 0;

export function modPrice(price: Price[], unit: string | null | undefined, mode: CostMode, n: number) {
  const at = partOf(price, unit);
  const p = price[at];
  // no such part: a surcharge or a set price adds it; a discount has nothing to take from (a free card stays free)
  if (!p) { if (mode === 'set' ? n !== 0 : mode === 'add' && n > 0) price.push([-Math.abs(n), unit ?? null]); return; }
  const d = p[0];
  price[at] = [mode === 'mul' ? Math.round(d * n) : mode === 'set' ? -Math.abs(n) : d < 0 ? Math.min(0, d - n) : d - n, p[1]];
}

// a gain added to a price part (it may turn a cost into a gain – a bonus, not a discount)
function gain(price: Price[], unit: string | null | undefined, n: number) {
  const at = price.findIndex((p) => unitKey(p[1]) === unitKey(unit));
  if (at >= 0) price[at] = [price[at][0] + n, price[at][1]];
  else if (!unit && price.length) price[0] = [price[0][0] + n, price[0][1]];
  else price.push([n, unit ?? null]);
}
const nth = (k: number) => (k === 1 ? '' : k === 2 ? '2nd ' : k === 3 ? '3rd ' : `${k}th `);

// the prices a card may be paid with: its own, then its "or pay" rules
export const paysOf = (card: MkCard): Price[][] => [card.c, ...card.rules.filter((r) => r.k === 'alt' && r.c?.length).map((r) => r.c!)];

// What the build says about this card. Only rules that point at something can tell; the rest stay hints.
// x = the whole build: requirements, limits and discounts look at all of it, whatever the order of taking.
// before = the takes made earlier than the one being priced: free picks, a group's pool and a growing price go by
// the order (the first picks are the free ones). Absent = the next take, after everything in the build.
// pay = which of its prices (paysOf) the take is paid with; 0 = its own.
export function viewCard(card: MkCard, x: MkCtx, before: MkCtx = x, pay = 0): CardView {
  const why: string[] = [];
  let state: RuleState = 'ok';
  let hard = false;
  const pays = paysOf(card);
  if (!pays[pay]) pay = 0;
  const price: Price[] = pays[pay].map((p) => [p[0], p[1]]);
  const mods: string[] = [];
  const name = (i: string) => x.byId.get(i)?.n || '?';
  const names = (ids: string[]) => ids.map(name).join(', ');
  const gname = (g: string) => `“${x.groups.get(g)?.n || 'group'}”`;
  const has = (i: string) => (x.times.get(i) ?? 0) > 0;
  const mine = x.times.get(card.id) ?? 0;
  const earlier = before.times.get(card.id) ?? 0;
  const unmet = (w: string, soft = false) => { if (state === 'ok') state = 'unmet'; if (!soft) hard = true; why.push(w); };
  const clash = (w: string) => { state = 'clash'; hard = true; why.push(w); };
  // a change that changed nothing (a discount on a free card) is not written on the line
  const mod = (mode: CostMode, n: number, unit: string | null | undefined, by: string) => {
    const was = JSON.stringify(price);
    // the line says it as the card does: on a card that gives points "+25 take 2" = gives 25 more (n is a cost)
    const flip = mode === 'add' && givesIn(price, unit);
    modPrice(price, unit, mode, n);
    if (JSON.stringify(price) !== was) mods.push(`${modText(mode, flip ? -n : n)} ${by}`);
  };

  for (const { r, g: from } of rulesOf(card, x.groups)) {
    if (r.unless?.some(has)) continue; // switched off by a taken card
    const ids = (r.cards ?? []).filter((i) => i !== card.id && x.byId.has(i) && !x.byId.get(i)!.gone);
    const got = ids.filter(has);
    const grp = r.g ? x.groups.get(r.g) : undefined;
    const inG = grp ? (x.inGroup.get(grp.id) ?? 0) - (card.gs.includes(grp.id) ? countIn(grp, mine) : 0) : 0; // the other cards' takes there
    // per: how many times the change counts – once per that many takes of its cards / in its group
    const count = ids.length ? got.reduce((a, i) => a + (x.times.get(i) ?? 0), 0) : inG;
    const times = r.per ? Math.floor(count / r.per) : 1;
    const what = ids.length ? names(got) : grp ? gname(grp.id) : '';
    if (r.k === 'requires') {
      if (ids.length) {
        const want = r.need == null ? 1 : r.need === 0 ? ids.length : Math.min(r.need, ids.length);
        if (got.length < want) unmet(`Requires ${ids.length === 1 ? '' : want === ids.length ? 'all of ' : `${want === 1 ? 'one' : want} of `}${names(ids)}`);
      } else if (grp) {
        if (inG < (r.n ?? 1)) unmet(`Requires ${r.n ?? 1} from ${gname(grp.id)}`);
      } else if (r.n != null) {
        const v = x.cur.get(unitKey(r.unit)) ?? 0; // no such currency in the build yet = 0 of it
        if (r.most ? v > r.n : v < r.n) unmet(`Requires ${r.most ? 'at most ' : ''}${r.n} ${r.unit || 'points'}`);
      }
    } else if (r.k === 'excludes') {
      if (got.length) clash(`Not with ${names(got)}`);
      else if (grp && inG > 0) clash(`Not with ${gname(grp.id)}`);
    } else if (r.k === 'cost_mod' && r.n != null) {
      const per = r.per && (r.mode ?? 'add') === 'add';
      if (per ? times > 0 : ids.length ? got.length > 0 : !!grp && inG > 0) mod(r.mode ?? 'add', per ? r.n * times : r.n, r.unit, per ? `for ${count} of ${what}` : what);
    } else if (r.k === 'scale' && r.n && earlier) {
      mod('add', r.n * earlier, r.unit, `take ${earlier + 1}`);
    } else if (r.k === 'steps' && r.ns?.length && pay === 0) {
      // the price of this take as the list says (the last one repeats)
      const v = r.ns[Math.min(earlier, r.ns.length - 1)];
      const at = partOf(price, r.unit);
      const was = JSON.stringify(price);
      if (price[at]) price[at] = [-v, price[at][1]]; else price.push([-v, r.unit ?? null]);
      if (earlier && JSON.stringify(price) !== was) mods.push(`take ${earlier + 1}`);
    } else if (r.k === 'grants' && r.n) {
      if (from && !ids.length && !grp) {
        // a group's: every per-th pick of the group gives it ("every two give +1")
        const k = (before.inGroup.get(from.id) ?? 0) + 1;
        if (k % (r.per ?? 1) === 0) { gain(price, r.unit, r.n); mods.push(`${r.n > 0 ? '+' : '−'}${Math.abs(r.n)}${r.unit ? ` ${r.unit}` : ''} for the ${nth(r.per ?? 1)}pick`); }
      } else if (ids.length || grp ? times > 0 && (r.per || (ids.length ? got.length > 0 : inG > 0)) : true) {
        const v = r.n * times;
        gain(price, r.unit, v);
        mods.push(`${v > 0 ? '+' : '−'}${Math.abs(v)}${r.unit ? ` ${r.unit}` : ''}${what ? ` ${r.per ? `for ${count} of` : 'with'} ${what}` : ''}`);
      }
    } else if (r.k === 'max_groups' && r.gs?.length && r.n) {
      const used = r.gs.filter((g) => x.groups.has(g) && (x.inGroup.get(g) ?? 0) > 0);
      const list = r.gs.filter((g) => x.groups.has(g)).map(gname).join(', ');
      if (mine && used.length > r.n) clash(`Picks from at most ${r.n} of ${list}`);
      else if (!mine && used.length >= r.n && !card.gs.some((g) => used.includes(g))) unmet(`Picks from at most ${r.n} of ${list} – ${used.length} have picks`);
    }
  }
  // the other side: taken cards that exclude this one, or change its price
  for (const [id, k] of x.times) {
    const t = k > 0 ? x.byId.get(id) : undefined;
    if (!t || t.id === card.id) continue;
    if (rulesOf(t, x.groups).some(({ r }) => r.k === 'excludes' && !r.unless?.some(has) && (r.cards?.includes(card.id) || (!!r.g && card.gs.includes(r.g))))) clash(`${t.n} is not with this`);
  }
  for (const gv of [...(x.gives.get(card.id) ?? []), ...card.gs.flatMap((g) => x.gives.get(`g:${g}`) ?? [])]) if (gv.by !== card.id) mod(gv.mode, gv.n, gv.unit, name(gv.by));

  // its groups: the limit, then what the take costs there
  const grps: GrpView[] = [];
  const again = !mine || card.takes !== 1; // one more take of it is possible at all
  for (const id of card.gs) {
    const g = x.groups.get(id);
    if (!g || g.tag) continue; // a tag only names cards for rules
    const n = x.inGroup.get(id) ?? 0;
    const max = x.max.get(id) ?? 0;
    const lim = max > 0 || x.capped.has(id); // capped: 0 is a limit too (nothing taken in the other group yet)
    const gv: GrpView = { g, taken: n, max, full: lim && n >= max, over: lim && n > max };
    grps.push(gv);
    const step = g.by === 'cards' && mine ? 0 : 1; // what one more take of this card adds to the group
    if (gv.over && mine) clash(`${gname(id)}: ${n} taken, the limit is ${max}`);
    else if (again && lim && max === 0) unmet(`${gname(id)}: as many as taken in the group it follows – none yet`);
    else if (again && lim && n + step > max) {
      if (max === 1 && !mine) unmet(`Only one of ${gname(id)} – ${names(g.cards.filter(has))} is taken`, true);
      else unmet(`${gname(id)}: ${n} of ${max} taken`);
    }
    const was = before.inGroup.get(id) ?? 0;
    if (g.free > 0 && was < g.free) {
      if (price.some((p) => p[0] < 0)) mods.push(`free pick ${was + 1} of ${g.free}`);
      price.forEach((p, i) => { if (p[0] < 0) price[i] = [0, p[1]]; });
    } else if (g.pool && g.pool.n > 0) {
      const key = unitKey(g.pool.unit);
      const left = g.pool.n - (before.spent.get(id)?.get(key) ?? 0);
      const at = price.findIndex((p) => p[0] < 0 && unitKey(p[1]) === key);
      if (left > 0 && at >= 0) {
        const cover = Math.min(left, -price[at][0]);
        price[at] = [price[at][0] + cover, price[at][1]];
        mods.push(`−${cover} from the pool of ${gname(id)}`);
      }
    }
  }
  return { state, why, hard, price: price.filter((p) => p[0] !== 0), mods, grps, pays, pay };
}

// ---------------------------------------------------------------- the game's currencies, as a player types one

// a currency's name for matching (mirror of mkUnitKey on the server): case, spaces and a plural "s" at the end left
// out – "Points" = "point". Nothing looser: "points X" and "points Z" are two currencies, never merged.
export function unitMatchKey(u: string | null | undefined): string {
  let k = (u ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean).join(' ');
  if ([...k].length > 3 && k.endsWith('s')) k = k.slice(0, -1);
  return k;
}

// the currencies the game uses (prices, upgrades, rules, the starting budget): each as most of its cards write it,
// the most used first
export function gameUnitList(cards: MkCard[], budget: Iterable<{ unit: string | null }> = []): string[] {
  const m = new Map<string, Map<string, number>>();
  const add = (u: string | null | undefined) => {
    const t = (u ?? '').trim();
    if (!t) return;
    const k = unitMatchKey(t);
    const sp = m.get(k) ?? new Map<string, number>();
    m.set(k, sp);
    sp.set(t, (sp.get(t) ?? 0) + 1);
  };
  for (const c of cards) {
    if (c.gone) continue;
    for (const [, u] of [...c.c, ...(c.ups ?? []).flatMap((x) => x.c)]) add(u);
    for (const r of c.rules) add(r.unit);
  }
  for (const b of budget) add(b.unit);
  return [...m.values()]
    .map((sp) => { const all = [...sp.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); return { label: all[0][0], n: all.reduce((x, y) => x + y[1], 0) }; })
    .sort((a, b) => b.n - a.n)
    .map((x) => x.label);
}

// edits between two strings (a swap of neighbours counts one): for "did you mean"
function editDist(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}

// A unit as typed against the game's: the game's spelling when only case / plural differ ("points" → "Points"),
// else new – with the near ones as suggestions only ("Pionts" → Points?; "points Z" next to "points X" is offered,
// never merged: the player decides).
export type UnitFit = { same: string } | { fresh: string; near: string[] } | null;
export function unitFit(typed: string | null | undefined, units: string[]): UnitFit {
  const t = (typed ?? '').trim();
  if (!t) return null;
  const k = unitMatchKey(t);
  const hit = units.find((u) => unitMatchKey(u) === k);
  if (hit) return { same: hit };
  const far = k.length <= 4 ? 1 : 2;
  const near = units
    .map((u) => ({ u, d: editDist(k, unitMatchKey(u)) }))
    .filter((x) => x.d <= far)
    .sort((a, b) => a.d - b.d)
    .slice(0, 3)
    .map((x) => x.u);
  return { fresh: t, near };
}

// ---------------------------------------------------------------- one currency renamed on many cards

// the currencies these cards use: key (lower case, '' = no unit) → as the game writes it, on how many cards
export function unitsOf(cards: MkCard[]): { key: string; label: string; n: number }[] {
  const m = new Map<string, { key: string; label: string; n: number }>();
  for (const c of cards) {
    if (c.gone) continue;
    const seen = new Set<string>();
    for (const [, u] of [...c.c, ...(c.ups ?? []).flatMap((x) => x.c)]) {
      const k = unitKey(u);
      if (seen.has(k)) continue;
      seen.add(k);
      const e = m.get(k) ?? { key: k, label: (u ?? '').trim(), n: 0 };
      e.n++;
      m.set(k, e);
    }
  }
  return [...m.values()].sort((a, b) => b.n - a.n);
}

// the edits that rename currency `from` (a key of unitsOf) to `to` on these cards: prices, upgrades, and rules that
// count it ("Requires 5 CP", "−1 CP with …"). Parts are renamed, never added up: the card keeps its own lines. A
// case-only fix ("cp" → "CP") is a change too; a card already written so gets none.
// known: the site has this card / group (the base, or my own shared edits) – an edit of anything else (my private
// card, a borrowed one) stays mine: sent, the server would refuse the whole action with it.
export function swapUnit(cards: MkCard[], from: string, to: string, base: { why: string; share: boolean },
  known: { card: (id: string) => boolean; group: (id: string) => boolean } = { card: () => true, group: () => true }): NewOp[] {
  const hit = (u: string | null | undefined) => unitKey(u) === from;
  const unit = to.trim() || null;
  const re = (c: Price[]): Price[] => c.map(([d, u]) => [d, hit(u) ? unit : u]);
  const moved = (c: Price[]) => c.some((p) => hit(p[1]) && (p[1] ?? null) !== unit);
  const ops: NewOp[] = [];
  for (const c of cards) {
    if (c.gone) continue;
    const at = { ...base, card: c.id, page: c.page, share: base.share && known.card(c.id) };
    if (moved(c.c)) ops.push({ ...at, op: 'cost', c: re(c.c) });
    if (c.ups?.some((x) => moved(x.c))) ops.push({ ...at, op: 'ups', ups: c.ups.map((x) => ({ n: x.n, c: re(x.c) })) });
    // a rule without a unit means the main points, not "no unit": only a named one is renamed
    if (from) {
      for (const r of c.rules) {
        if (r.unit == null || !hit(r.unit) || r.unit === unit) continue;
        const ok = (r.cards ?? []).every(known.card) && (!r.g || known.group(r.g));
        ops.push({ ...at, share: at.share && ok, op: 'rule', rule: { ...r, unit } });
      }
    }
  }
  return ops;
}

// an action of such a rename (several cards, prices / upgrades / rules only): one line in the lists of edits
export const isSwap = (ops: Pick<MkOp, 'op' | 'card'>[]): boolean => new Set(ops.map((o) => o.card)).size > 1 && ops.every((o) => o.op === 'cost' || o.op === 'ups' || o.op === 'rule');

// ---------------------------------------------------------------- words

// what "Price grows" does on this card, take by take: "Take 1: +15 p · take 2: +40 p · take 3: +65 p"
export function scaleSteps(c: Price[], n: number, unit: string | null | undefined, takes: number): string {
  const open = takes === 0 || takes > 3;
  const out: string[] = [];
  for (let i = 0; i < (open ? 3 : Math.max(2, takes)); i++) {
    const p = c.map(([d, u]): Price => [d, u]);
    if (i) modPrice(p, unit, 'add', n * i);
    out.push(`${i ? 'take' : 'Take'} ${i + 1}: ${priceText(p.filter(([d]) => d !== 0))}`);
  }
  return out.join(' · ') + (open ? ' · …' : '');
}

export const priceText = (c: Price[]): string => (c.length ? c.map(([d, u]) => `${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d)}${u ? ` ${u}` : ''}`).join(' ') : 'free');

// a group's rule in a few words: "one of them", "up to 3, at least 1", "any number · first 2 free"
export function pickText(g: Pick<MkGroup, 'max' | 'min' | 'free' | 'pool' | 'by'>, max = g.max): string {
  const parts = [max === 1 ? (g.min >= 1 ? 'exactly one' : 'one of them') : max ? (g.min === max ? `exactly ${max}` : `up to ${max}`) : 'any number'];
  if (g.min > 0 && g.min !== max) parts[0] += `, at least ${g.min}`;
  if (g.free > 0) parts.push(`first ${g.free} free`);
  if (g.pool && g.pool.n > 0) parts.push(`own ${g.pool.n}${g.pool.unit ? ` ${g.pool.unit}` : ' points'}`);
  if (g.by === 'cards') parts.push('a repeat counts once');
  return parts.join(' · ');
}

// a rule as one line; cn / gn give a card's and a group's name
// gives: the card gives the rule's unit – "Price grows" is said as "gives more", not as a minus on the cost
export function ruleLine(r: MkRule, cn: (id: string) => string, gn: (id: string) => string, gives = false): string {
  const ids = r.cards ?? [];
  const what = ids.length ? ids.map(cn).join(', ') : r.g ? `“${gn(r.g)}”` : '';
  const num = r.n == null ? '' : modText(r.mode ?? 'add', r.n);
  const u = r.unit ? ` ${r.unit}` : '';
  const unless = r.unless?.length ? ` – unless ${r.unless.map(cn).join(', ')}` : '';
  return ruleWords(r, ids, what, num, u, gn, gives) + unless;
}
function ruleWords(r: MkRule, ids: string[], what: string, num: string, u: string, gn: (id: string) => string, gives: boolean): string {
  const each = r.per ? ` for ${r.per > 1 ? `every ${r.per}` : 'each'} taken of ${what}` : '';
  if (r.k === 'alt' && r.c?.length) return `Or pay ${priceText(r.c)}`;
  if (r.k === 'steps' && r.ns?.length) return `Price per take: ${r.ns.map((v) => priceText([[-v, r.unit ?? null]])).join(', ')}${r.ns.length > 1 ? ', then the last again' : ''}`;
  if (r.k === 'max_groups' && r.gs?.length && r.n) return `Picks from at most ${r.n} of ${r.gs.map((g) => `“${gn(g)}”`).join(', ')}`;
  if (r.k === 'limit_as' && r.g) return `As many picks as taken in ${what}${r.n != null && r.n !== 1 ? ` ×${r.n}` : ''}`;
  if (r.k === 'grants' && r.n) return `Gives ${r.n > 0 ? '+' : '−'}${Math.abs(r.n)}${u}${r.per ? (what ? each : ` for every ${nth(r.per)}pick here`) : what ? ` with ${what}` : ''}`;
  if (r.k === 'cost_mod' && r.n != null && r.per) return `${num}${u}${each}`;
  if (r.k === 'requires') {
    if (ids.length) return `Requires ${ids.length === 1 ? '' : r.need === 0 ? 'all of ' : r.need && r.need > 1 ? `${r.need} of ` : 'one of '}${what}`;
    if (r.g) return `Requires ${r.n ?? 1} from ${what}`;
    if (r.n != null) return `Requires ${r.most ? 'at most ' : ''}${r.n}${u || ' points'}`;
  }
  if (r.k === 'excludes' && what) return `Not with ${what}`;
  if (r.k === 'cost_mod' && r.n != null) return `${num}${u}${what ? ` with ${what}` : ''}`;
  if (r.k === 'cost_give' && r.n != null && what) return `${what}: ${num}${u}${r.per ? ` for ${r.per > 1 ? `every ${r.per} takes` : 'each take'} of this` : ''}`;
  if (r.k === 'limit_mod' && r.n != null && r.g) return `${what}: ${num} picks`;
  if (r.k === 'force' && what) return `Takes ${what}`;
  if (r.k === 'scale' && r.n != null) return `Each next take ${gives ? 'gives' : 'costs'} ${Math.abs(r.n)} ${(gives ? r.n < 0 : r.n > 0) ? 'more' : 'less'}${u}`;
  return `${ruleDef(r.k).label}${r.t ? `: ${r.t}` : ''}`;
}
// does the rule point at something (else it is words: a hint only)
export const ruleLinked = (r: MkRule): boolean => !!r.cards?.length || !!r.g || (r.n != null && (r.k === 'requires' || r.k === 'scale' || r.k === 'grants'))
  || !!r.gs?.length || !!r.ns?.length || !!r.c?.length;

// an upgrade's name: the game's, else its place ("second upgrade" – no digits: a build pasted back as text would
// read a number in a name as a price)
const UP_WORDS = ['upgrade', 'second upgrade', 'third upgrade', 'fourth upgrade', 'fifth upgrade', 'sixth upgrade', 'seventh upgrade', 'eighth upgrade', 'ninth upgrade'];
export const upName = (u: MkUp | undefined, i: number): string => u?.n.trim() || UP_WORDS[i] || 'upgrade';
// its line in the build: "Telepathy: Long range"
export const upLabel = (card: Pick<MkCard, 'n' | 'ups'>, i: number): string => `${card.n.trim() || 'Card'}: ${upName(card.ups?.[i], i)}`;
export const upsText = (ups: MkUp[] | undefined): string => (ups?.length ? ups.map((u, i) => `${upName(u, i)} ${priceText(u.c)}`).join(' · ') : 'no upgrades');

export function opText(o: MkOp): string {
  switch (o.op) {
    case 'box': return 'frame moved';
    case 'name': return `name → “${o.n}”`;
    case 'cost': return `price → ${priceText(o.c)}`;
    case 'takes': return o.takes === 1 ? 'once only' : o.takes ? `up to ×${o.takes}` : 'any number of times';
    case 'ups': return o.ups.length ? `upgrades: ${upsText(o.ups)}` : 'no upgrades';
    case 'rule': return `rule: ${ruleDef(o.rule.k).label}${o.rule.t ? ` – ${o.rule.t}` : ''}`;
    case 'unrule': return 'rule removed';
    case 'add': return `new card “${o.n || 'unnamed'}”`;
    case 'del': return 'not a card';
    case 'undel': return 'card restored';
    case 'group': return o.on ? 'added to a group' : 'out of a group';
    case 'sec': return pickText(o);
    case 'unsec': return 'not a group';
    case 'grule': return `group rule: ${ruleDef(o.rule.k).label}${o.rule.t ? ` – ${o.rule.t}` : ''}`;
    case 'gunrule': return 'group rule removed';
    case 'ask': return `in words: ${o.text}`;
    case 'mech': return `new mechanic asked: ${o.text}`;
    case 'look': return `frame colour ${o.col}`;
    case 'budget': return o.n ? `starting budget ${o.n}${o.unit ? ` ${o.unit}` : ' points'}` : `no starting budget${o.unit ? ` in ${o.unit}` : ''}`;
    case 'shape': return o.sh.length >= 3 ? `shape: ${o.sh.length} corners` : 'shape: plain frame';
    case 'style': return o.st === 'pick' ? 'look of picked cards' : 'look of cards that do not fit';
    default: return '';
  }
}
