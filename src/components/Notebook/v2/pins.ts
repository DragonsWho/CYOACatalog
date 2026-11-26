// notePins (game lab): the build's notes as dots on the game's pages – where they were written, draggable; a card
// with a comment gets a dot on its corner. Here: what becomes a dot, the dots' look (the player's default + this
// game's own), and the dot → notebook "edit this one" request.

import { useSyncExternalStore } from 'react';
import type { Line, Pos, State } from './store';
import { AURA_DEF, AuraCfg, PING_DEF, PingCfg, cleanAura, cleanPing } from './auraCfg';

export interface Pin {
  key: string;        // the build line's key
  ids: string[];      // its events (a move edits them all)
  page: number;
  x: number; y: number; // fractions of the page
  text: string;       // the note, or the card's comment
  title?: string;     // the card's name (a comment's dot)
  fixed: boolean;     // on a card's corner: moves with the card, not by hand
}

export const PIN_X = 0.97; // a note typed in the notebook: at the page's right edge (the PC window starts bottom left), at the reading line

export function pinsOf(st: State | null): Pin[] {
  const out: Pin[] = [];
  for (const g of st?.groups ?? []) for (const l of g.lines) {
    const p = pinOf(l);
    if (p) out.push(p);
  }
  return spread(out);
}
// dots written at the same reading line would lie on each other: a movable one steps left until it is free
const NEAR = 0.018;
function spread(ps: Pin[]): Pin[] {
  const placed: Pin[] = [];
  for (const p of [...ps].sort((a, b) => Number(a.fixed) - Number(b.fixed)).reverse()) { // fixed (card corners) first
    let q = p;
    for (let k = 0; k < 12 && !q.fixed && placed.some((o) => o.page === q.page && Math.abs(o.x - q.x) < NEAR * 1.6 && Math.abs(o.y - q.y) < NEAR); k++) q = { ...q, x: Math.max(0, q.x - NEAR * 1.6) };
    placed.push(q);
  }
  return placed;
}
function pinOf(l: Line): Pin | null {
  if (l.roll || l.adjust) return null;
  if (l.note) {
    const at = l.pos ?? (l.page != null ? { page: l.page, y: 0 } : null);
    return at ? { key: l.key, ids: l.ids, page: at.page, x: at.x ?? PIN_X, y: at.y, text: l.label, fixed: false } : null;
  }
  if (!l.memo.trim()) return null;
  if (l.card?.box) return { key: l.key, ids: l.ids, page: l.card.page, x: l.card.box[2], y: l.card.box[1], text: l.memo, title: l.label, fixed: true };
  const at = l.pos;
  return at ? { key: l.key, ids: l.ids, page: at.page, x: at.x ?? PIN_X, y: at.y, text: l.memo, title: l.label || undefined, fixed: false } : null;
}
// a dragged dot stays a little inside the page – at the very edge half of it would hang out
export const pinPos = (p: Pin, x: number, y: number): Pos => ({ page: p.page, y: r3(y), x: r3(Math.min(0.99, Math.max(0.01, x))) });
const r3 = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;

// ---------------------------------------------------------------- the look: size and colour, default + per game

export type PinAura = 'ping' | 'aura' | 'none';
// glow: a colour, or 'game' – the colour the game's cards are framed in (players vote it in for contrast on that game)
export interface PinLook { size: number; color: string; aura: PinAura; glow: string; cfg: AuraCfg; ping: PingCfg }
// the lab's variants of the light around a dot. 'aura' (author 26.11, round 3): swirl + corona with a soft, flowing,
// uneven edge – tuned on /dot-lab
// round 4 (author): an ever-moving glow loads the page (Chrome without a GPU stuttered) – 'ping' by default: a contrast
// ring and a wave now and then; 'aura' stays to compare
// (the Aura only on the dev server: it moves all the time – too heavy for a page without a GPU)
export const PIN_AURAS: { id: PinAura; name: string }[] = [
  { id: 'ping', name: 'Ping' }, ...(import.meta.env.DEV ? [{ id: 'aura' as const, name: 'Aura' }] : []), { id: 'none', name: 'Still' },
];
export const PIN_SIZES = [14, 20, 26]; // round 3: the old large is the medium (default), a larger one added
// the site's red first (author 26.11: red with a blue glow – stands out on any page, yellow on yellow got lost)
export const PIN_COLORS = ['#fc3447', '#ffb74d', '#4fc3f7', '#81c784', '#ba68c8', '#ffffff'];
export const GLOW_COLORS = ['game', '#4fc3f7', '#ffffff', '#ffd54f', '#69f0ae', '#e040fb', '#fc3447'];
const GLOW = '#4fc3f7';
// the glow's colour: the setting; 'game' = the game's card frames (no colour of its own – white by default – → blue);
// the same as the dot → white, so the dot keeps its edge
export function glowOf(look: Pick<PinLook, 'glow' | 'color'>, gameLook?: string | null): string {
  const g = look.glow === 'game' ? (gameLook && gameLook.toLowerCase() !== '#ffffff' ? gameLook : GLOW) : look.glow || GLOW;
  return g.toLowerCase() === look.color.toLowerCase() ? '#ffffff' : g;
}
const DEF: PinLook = { size: PIN_SIZES[1], color: PIN_COLORS[0], aura: 'ping', glow: 'game', cfg: AURA_DEF, ping: PING_DEF };
const KEY = 'nb2.pins';
const LOOK_V = 4; // an older lab save: its size and glow kind were tried on the old scale – dropped
const read = (k: string): Partial<PinLook> | null => {
  try {
    const v = localStorage.getItem(k);
    if (!v) return null;
    const o = JSON.parse(v) as Partial<PinLook> & { v?: number };
    if ((o.v ?? 0) < 3) delete o.size;
    if ((o.v ?? 0) < 4 || !PIN_AURAS.some((a) => a.id === o.aura)) delete o.aura;
    if (o.ping) o.ping = cleanPing(o.ping);
    if (o.cfg) o.cfg = cleanAura(o.cfg);
    return o;
  } catch { return null; }
};
let ver = 0;
const subs = new Set<() => void>();
const bump = () => { ver++; subs.forEach((f) => f()); };
// /dot-lab in another tab tunes the same setting – this tab follows at once
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key?.startsWith(KEY)) bump(); });
export function pinLook(game: string): PinLook & { own: boolean } {
  const own = read(`${KEY}.${game}`);
  const def = { ...DEF, ...read(KEY) };
  // a game's own: size, dot colour, glow colour; the glow's kind and numbers – always the default's
  return { ...def, ...own, aura: def.aura, cfg: def.cfg, ping: def.ping, own: !!own };
}
// game: this game only; null: the default for every game (a game's own look stays until reset)
export function setPinLook(p: Partial<PinLook>, game: string | null) {
  // (the glow's kind and its numbers are the same everywhere while the lab tries them – the default, never one game)
  if ((p.aura || p.cfg || p.ping) && game) {
    setPinLook({ ...(p.aura ? { aura: p.aura } : {}), ...(p.cfg ? { cfg: p.cfg } : {}), ...(p.ping ? { ping: p.ping } : {}) }, null);
    const rest = { ...p }; delete rest.aura; delete rest.cfg; delete rest.ping;
    if (!Object.keys(rest).length) return;
    p = rest;
  }
  const k = game ? `${KEY}.${game}` : KEY;
  const base = game ? { ...DEF, ...read(KEY), ...read(k) } : { ...DEF, ...read(k) };
  try { localStorage.setItem(k, JSON.stringify({ ...base, ...p, v: LOOK_V })); } catch { /* storage off */ }
  bump();
}
export function resetPinLook(game: string) { try { localStorage.removeItem(`${KEY}.${game}`); } catch { /* storage off */ } bump(); }
export function usePinLook(game: string): PinLook & { own: boolean } {
  useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => ver, () => 0);
  return pinLook(game);
}

// ---------------------------------------------------------------- the notebook's "Show on the page" → that dot pulses

let flashed: { key: string; n: number } | null = null;
const flashSubs = new Set<() => void>();
export function flashPin(key: string) { flashed = { key, n: Date.now() }; flashSubs.forEach((f) => f()); }
export function useFlash(): { key: string; n: number } | null {
  return useSyncExternalStore((f) => { flashSubs.add(f); return () => { flashSubs.delete(f); }; }, () => flashed, () => null);
}

// ---------------------------------------------------------------- a dot asks the notebook to edit its line

let pending: string | null = null;
const editSubs = new Set<() => void>();
export function askEdit(key: string) { pending = key; editSubs.forEach((f) => f()); }
export function takeEdit(): string | null { const k = pending; pending = null; return k; }
export function onEditAsk(f: () => void) { editSubs.add(f); return () => { editSubs.delete(f); }; }
