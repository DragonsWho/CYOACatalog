// A card tapped on the page → the same pick the notebook's line makes (src: 'tap'), and back: what the open build
// holds of the page's cards. The notebook stays the judge: every such line can be edited or removed there.

import { Cost, Cur, autoShort, nameForUnit, resolveUnit } from '../Notebook/v2/format';
import { Line, NewEv, State, activeRun, addCurrency, addPick, derive, dropIds, ensureRun as ensureRunNb, livePicks, patchCurrency, push, snapshot } from '../Notebook/v2/store';
import { nbHost } from '../Notebook/v2/bridge';
import { PointDelta, floatPoints } from './floats';
import { CardView, MkCard, Price, mkCtx, paysOf, priceText, upLabel, viewCard } from './model';
import { Taken, mkState, secOf } from './store';

const GREEN = '#81c784';

export function stateOf(game: string): State | null {
  const d = snapshot();
  const run = activeRun(d, game);
  return run ? derive(d, run) : null;
}

// card id → its takes in the open build, and the upgrades bought on it
export function takenOf(st: State | null): Map<string, Taken> {
  const out = new Map<string, Taken>();
  if (!st) return out;
  const ups: Line[] = [];
  for (const g of st.groups) for (const l of g.lines) {
    const key = l.card?.key;
    if (!key || l.note || l.roll || l.adjust) continue;
    if (l.card!.up != null) { ups.push(l); continue; } // a level of the card, not one more take of it
    const color = st.curs.find((c) => c.id === l.costs[0]?.cur)?.color ?? GREEN;
    const was = out.get(key);
    out.set(key, was ? { times: was.times + l.times, ids: [...was.ids, ...l.ids], color: was.color } : { times: l.times, ids: [...l.ids], color });
  }
  // levels count only on a card that is taken (its lines left alone in the build stay plain lines)
  for (const l of ups) {
    const t = out.get(l.card!.key);
    if (!t) continue;
    const up = t.up ?? (t.up = []);
    const i = l.card!.up!;
    up[i] = [...(up[i] ?? []), ...l.ids];
  }
  return out;
}

// the upgrades of a taken card: how many are bought, the next one to buy, the last one bought (-1 = none)
export const upsOwned = (t: Taken | undefined): number => (t?.up ?? []).filter((x) => x?.length).length;
export function upNext(t: Taken | undefined): number { let i = 0; while (t?.up?.[i]?.length) i++; return i; }
export function upTop(t: Taken | undefined): number { const u = t?.up ?? []; for (let i = u.length - 1; i >= 0; i--) if (u[i]?.length) return i; return -1; }
const upIds = (t: Taken): string[] => (t.up ?? []).flatMap((x) => x ?? []);

// the build's points by unit, as the rules ask for them: every name of a currency, '' = the main one
export function cursOf(st: State | null): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of st?.curs ?? []) {
    if (!out.size) out.set('', c.value);
    for (const k of [c.name, ...c.short]) if (k && !out.has(k.toLowerCase())) out.set(k.toLowerCase(), c.value);
  }
  return out;
}

// the game's starting points in a new currency (markup op budget): by the price's unit, its full name, or – a price
// with no unit – the game's only budget; none = 0
function startOf(unit: string | null, name: string): number {
  const b = mkState().budget;
  const hit = b[(unit ?? '').toLowerCase()] ?? b[name.toLowerCase()] ?? (!unit && Object.keys(b).length === 1 ? Object.values(b)[0] : undefined);
  return hit?.n ?? 0;
}

// The game's starting budget (markup op budget) in the build: every budgeted currency is there from the start, with
// its points – also one the cards only give, and one the build already had at 0 (a "Points" made by an earlier tap,
// before the budget was marked: the budget used to land only on a currency made after it). Once per build and unit,
// so a start the player changes later is theirs.
const SEEDED_KEY = 'mk.budget.seeded';
function seedBudget(run: string) {
  const b = mkState().budget;
  const units = Object.values(b).filter((x) => x.n);
  if (!units.length) return;
  let seeded: Record<string, string[]> = {};
  try { seeded = JSON.parse(localStorage.getItem(SEEDED_KEY) ?? '{}') as Record<string, string[]>; } catch { /* private mode */ }
  const done = new Set(seeded[run] ?? []);
  let changed = false;
  for (const { n, unit } of units) {
    const key = (unit ?? '').toLowerCase();
    if (done.has(key)) continue;
    const st = derive(snapshot(), run);
    const curs: Cur[] = st?.curs ?? [];
    const ids = unit ? resolveUnit(curs, unit) : curs.length ? [curs[0].id] : [];
    const c = ids.length ? st?.curs.find((x) => x.id === ids[0]) : undefined;
    if (!c) {
      const name = unit ? nameForUnit(unit) : 'Points';
      addCurrency(run, st, name, unit && unit.length <= 3 ? unit.toLowerCase() : autoShort(name, curs), n);
    } else if (!c.start) patchCurrency(run, c, { start: n });
    done.add(key);
    changed = true;
  }
  if (!changed) return;
  seeded[run] = [...done];
  try { localStorage.setItem(SEEDED_KEY, JSON.stringify(seeded)); } catch { /* private mode */ }
}
// a build of the game for a tap: the open one or a new one, with the game's starting budget in it
function ensureRun(game: string): string {
  const run = ensureRunNb(game);
  seedBudget(run);
  return run;
}

// a price as the game writes it → the build's currencies; a unit the build lacks becomes a currency (start 0) –
// or, with make off, there is no answer (null)
function costsFor(run: string, price: Price[], make = true): Cost[] | null {
  const out: Cost[] = [];
  for (const [delta, unit] of price) {
    if (!delta) continue;
    const st = derive(snapshot(), run);
    const curs: Cur[] = st?.curs ?? [];
    let ids = unit ? resolveUnit(curs, unit) : curs.length ? [curs[0].id] : [];
    if (!ids.length) {
      if (!make) return null;
      const name = unit ? nameForUnit(unit) : 'Points';
      const short = unit && unit.length <= 3 ? unit.toLowerCase() : autoShort(name, curs);
      ids = [curs.find((c) => c.name.toLowerCase() === name.toLowerCase())?.id ?? addCurrency(run, st, name, short, startOf(unit, name))];
    }
    const same = out.find((c) => c.cur === ids[0]);
    if (same) same.delta += delta; else out.push({ cur: ids[0], delta });
  }
  return out;
}

// is the build's list on screen (the notebook's window or its sheet, open on the build)
function listShown(): boolean {
  const r = document.querySelector('[data-nb-build]')?.getBoundingClientRect();
  return !!r && r.height > 40 && r.width > 0 && r.bottom > 0 && r.top < window.innerHeight;
}
// How an action reports. The numbers over the points – where the player asked for them: by default while the list
// is out of sight (the phone's bar, a folded window); with the list on screen its new line says it all. No numbers
// and no list in sight – a line on the notebook's bar with Undo.
function report(o: TapOpts, before: State | null, game: string, text: string, undo: () => void) {
  const shown = listShown();
  const { flBar, flOpen } = mkState().prefs;
  if (o.floats && (shown ? flOpen : flBar)) showDiff(before, game, o.at);
  else if (!shown) nbHost()?.toast?.(text, undo);
}

// what an action did to the points, as floats over them
function showDiff(before: State | null, game: string, at?: { x: number; y: number }) {
  const was = new Map((before?.curs ?? []).map((c) => [c.id, c.value]));
  const out: PointDelta[] = [];
  for (const c of stateOf(game)?.curs ?? []) {
    const d = c.value - (was.get(c.id) ?? c.start);
    if (d) out.push({ cur: c.id, delta: d, unit: c.short[0] ?? c.name });
  }
  floatPoints(out, at);
}

// floats: the numbers over the points may say what happened (see report)
// swap: the card is one of a "pick one" group and another of them is in the build – that one goes back (Brew's radio)
export interface TapOpts { at?: { x: number; y: number }; floats?: boolean; swap?: boolean }

// the card's frame in parts of its page: where its lines point in the game
function boxOf(card: MkCard): [number, number, number, number] | null {
  const p = mkState().manifest?.pages[card.page];
  return p ? [card.b[0] / p.w, card.b[1] / p.h, card.b[2] / p.w, card.b[3] / p.h] : null;
}

function addLine(run: string, card: MkCard, view: CardView): string[] {
  const box = boxOf(card);
  if (!box) return [];
  return addPick(run, {
    label: card.n, costs: costsFor(run, view.price) ?? [], times: 1, memo: view.mods.join(', '), sec: secOf(card), src: 'tap',
    pos: { page: card.page, y: Math.round(box[1] * 1000) / 1000 }, card: { key: card.id, page: card.page, box },
  });
}

export function takeCard(game: string, card: MkCard, view: CardView, o: TapOpts = {}): string[] {
  const mk = mkState();
  if (!mk.manifest?.pages[card.page]) return [];
  const before = stateOf(game);
  const run = ensureRun(game);
  let v = view;
  let back: string[] = [];
  const out = o.swap ? [...new Set(view.grps.filter((x) => x.max === 1 && x.full).flatMap((x) => x.g.cards))].filter((i) => i !== card.id && mk.taken.has(i)) : [];
  if (out.length) {
    back = dropIds(run, out.flatMap((i) => mk.taken.get(i)!.ids));
    const times = new Map(mk.ctx.times);
    out.forEach((i) => times.delete(i));
    v = viewCard(card, mkCtx(mk.cards, mk.groups, times, mk.cur)); // its price without the one that left
  }
  const ids = addLine(run, card, v);
  // "takes another card" (Brew's force_selection): those come along
  for (const r of card.rules) {
    if (r.k !== 'force') continue;
    for (const i of r.cards ?? []) {
      const c = mk.byId.get(i);
      if (c && !c.gone && c.id !== card.id && !mk.taken.has(i)) ids.push(...addLine(run, c, viewCard(c, mk.ctx)));
    }
  }
  report(o, before, game, `✓ ${card.n} ${priceText(v.price)}`, () => dropIds(run, [...ids, ...back]));
  try { navigator.vibrate?.(8); } catch { /* no haptics */ }
  return ids;
}

// all = the card leaves the build (a second tap); otherwise its last take goes (a ×3 card loses one).
// The card's upgrades go with its last take.
export function dropTake(game: string, card: MkCard, t: Taken, o: TapOpts & { all?: boolean } = {}) {
  const before = stateOf(game);
  const run = ensureRun(game);
  const ids = o.all || t.ids.length <= 1 ? [...t.ids, ...upIds(t)] : t.ids.slice(-1);
  if (!ids.length) return;
  const made = dropIds(run, ids);
  report(o, before, game, `Removed ${card.n}`, () => dropIds(run, made));
}

// One more level of a taken card: its own line in the build ("Telepathy: Long range"), at the upgrade's own price –
// no discount, free pick or group limit touches it.
export function takeUp(game: string, card: MkCard, t: Taken, o: TapOpts = {}): string[] {
  const i = upNext(t);
  const u = card.ups?.[i];
  const box = boxOf(card);
  if (!u || !box) return [];
  const before = stateOf(game);
  const run = ensureRun(game);
  const ids = addPick(run, {
    label: upLabel(card, i), costs: costsFor(run, u.c) ?? [], times: 1, memo: '', sec: secOf(card), src: 'tap',
    pos: { page: card.page, y: Math.round(box[1] * 1000) / 1000 }, card: { key: card.id, page: card.page, box, up: i },
  });
  report(o, before, game, `✓ ${upLabel(card, i)} ${priceText(u.c)}`, () => dropIds(run, ids));
  try { navigator.vibrate?.(8); } catch { /* no haptics */ }
  return ids;
}

// the last upgrade bought goes back
export function dropUp(game: string, card: MkCard, t: Taken, o: TapOpts = {}) {
  const i = upTop(t);
  if (i < 0) return;
  const before = stateOf(game);
  const run = ensureRun(game);
  const made = dropIds(run, t.up![i]);
  report(o, before, game, `Removed ${upLabel(card, i)}`, () => dropIds(run, made));
}

// The build's tapped lines priced again by the markup and the build as they are now: a discount that came with a
// later card, a fixed price, a regrouped card, a free pick that moved up when an earlier one left. Only what a tap
// priced and the player has not touched by hand; typed lines and hand-edited ones stay as they are. Takes are
// priced in their order (the first picks of a group are the free ones). Returns the number of lines changed.
let streak = 0;

// Which of a card's prices (paysOf: its own, then "or pay") a line was paid with: the first "or" price whose
// currencies hold all of the line's while its own price's do not. Discounts change amounts, never currencies.
function payOfLine(run: string, card: MkCard, costs: Cost[]): number {
  const pays = paysOf(card);
  if (pays.length < 2) return 0;
  const have = costs.filter((c) => c.delta).map((c) => c.cur);
  const curs = (p: Price[]) => new Set((costsFor(run, p.map(([d, u]): Price => [d || -1, u]), false) ?? []).map((c) => c.cur));
  const own = curs(pays[0]);
  if (!have.length || have.every((c) => own.has(c))) return 0;
  for (let i = 1; i < pays.length; i++) { const s = curs(pays[i]); if (have.every((c) => s.has(c))) return i; }
  return 0;
}

// the price a taken card is paid with now (its last take's line); 0 = its own
export function paidWith(game: string, card: MkCard): number {
  const d = snapshot();
  const run = activeRun(d, game);
  if (!run) return 0;
  let at = 0;
  for (const { pick } of livePicks(d, run)) if (pick.card?.key === card.id && pick.card.up == null) at = payOfLine(run, card, pick.costs);
  return at;
}

// "or pay": the card's takes are paid with its next price (lines a tap priced and the player has not touched)
export function switchPay(game: string, card: MkCard, o: TapOpts = {}): number {
  const n = paysOf(card).length;
  if (n < 2) return 0;
  return reprice(game, o, { card: card.id, pay: (paidWith(game, card) + 1) % n });
}

export function reprice(game: string, o: TapOpts = {}, force?: { card: string; pay: number }): number {
  const mk = mkState();
  const d = snapshot();
  const run = activeRun(d, game);
  if (!run || !mk.ready || mk.game !== game) return 0;
  const before = derive(d, run);
  const seen = new Map<string, number>();
  const evs: NewEv[] = [];
  const same = (a: Cost[], b: Cost[]) => a.length === b.length && a.every((c) => b.some((x) => x.cur === c.cur && x.delta === c.delta));
  for (const { pick, hand } of livePicks(d, run)) {
    const card = pick.card ? mk.byId.get(pick.card.key) : undefined;
    if (!card || card.gone) continue;
    const up = pick.card?.up;
    if (up != null) {
      // an upgrade's line: the upgrade's price as the markup has it now; never counted as a take of the card
      const u = card.ups?.[up];
      const costs = u && pick.src === 'tap' && !hand ? costsFor(run, u.c, false) : null;
      if (costs && (!same(costs, pick.costs) || (pick.memo ?? '') !== '')) evs.push({ k: 'edit', target: pick.id, costs, memo: '', x: { auto: 1 } });
      continue;
    }
    if (pick.src === 'tap' && !hand) {
      const pay = force?.card === card.id ? force.pay : payOfLine(run, card, pick.costs);
      const v = viewCard(card, mk.ctx, mkCtx(mk.cards, mk.groups, seen, mk.cur), pay);
      // a unit the build has no currency for: leave the line alone – but an "or pay" the player chose makes its own
      const costs = costsFor(run, v.price, force?.card === card.id);
      const memo = v.mods.join(', ');
      if (costs && (!same(costs, pick.costs) || memo !== (pick.memo ?? ''))) evs.push({ k: 'edit', target: pick.id, costs, memo, x: { auto: 1 } });
    }
    seen.set(card.id, (seen.get(card.id) ?? 0) + 1);
  }
  if (!evs.length) { streak = 0; return 0; }
  if (!force && ++streak > 3) return 0; // prices that never settle would be a loop: stop until they do
  push(run, ...evs);
  if (o.floats && (listShown() ? mk.prefs.flOpen : mk.prefs.flBar)) showDiff(before, game, o.at);
  return evs.length;
}

export function lineOf(st: State | null, cardId: string): Line | null {
  if (!st) return null;
  for (const g of st.groups) for (const l of g.lines) if (l.card?.key === cardId && l.card.up == null) return l;
  return null;
}

// the build's costs back into the game's words, to offer them as the card's price
export function priceOf(st: State, costs: Cost[]): Price[] {
  return costs.map((c): Price => {
    const cur = st.curs.find((x) => x.id === c.cur);
    return [c.delta, cur ? (cur.short[0] ?? cur.name.toLowerCase()) : null];
  });
}
export function sameCosts(st: State, a: Cost[], card: Price[]): boolean {
  const want = new Map<string, number>();
  for (const [d, u] of card) {
    if (!d) continue;
    const ids = u ? resolveUnit(st.curs, u) : st.curs.length ? [st.curs[0].id] : [];
    if (!ids.length) return false;
    want.set(ids[0], (want.get(ids[0]) ?? 0) + d);
  }
  const have = a.filter((c) => c.delta);
  return have.length === want.size && have.every((c) => want.get(c.cur) === c.delta);
}
