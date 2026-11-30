// How a card looks when it is picked ("pick") and when it does not fit ("off": a requirement unmet, its group full).
// A look is a handful of numbers, colours and named patterns (CardStyle), never CSS: the game's look is a shared,
// crowd-edited value, so the CSS is built here from checked parts (the server checks the same fields,
// static_markup_validate.go markupStyle*). The presets are CYOA Brew's library (editor/data/style-presets.js) in
// these terms – those that need arbitrary CSS (animations, clip-path shapes, glitch) are left out.
// No React state here.

import type { CSSProperties } from 'react';

export type Col = string; // '#rrggbb' or 'game' (the game's frame colour)
export type Pat = 'none' | 'stripes' | 'dots' | 'grid' | 'check' | 'cross' | 'bars';
export type Fx = 'none' | 'gray' | 'blur' | 'dim' | 'sepia';
export type LineStyle = 'solid' | 'dashed' | 'dotted' | 'double';

export interface CardStyle {
  bc: Col; bw: number; bs: LineStyle; // the outline: colour, width 0–8 px, line
  fill: Col; fo: number;              // the fill: colour, opacity 0–1
  glow: Col; gw: number;              // a glow outside, 0–30 px
  ic: Col; inset: number;             // a glow inside, 0–30 px
  r: number;                          // corners, 0–40 px
  pat: Pat; pc: Col; po: number;      // a pattern over the card: kind, colour, opacity 0–1
  fx: Fx;                             // what happens to the picture under the card
}

export const LIM: Record<'bw' | 'fo' | 'gw' | 'inset' | 'r' | 'po', [number, number, number]> = {
  bw: [0, 8, 0.5], fo: [0, 1, 0.02], gw: [0, 30, 1], inset: [0, 30, 1], r: [0, 40, 1], po: [0, 1, 0.05],
};
const COLS = ['bc', 'fill', 'glow', 'ic', 'pc'] as const;
const ENUMS = {
  bs: ['solid', 'dashed', 'dotted', 'double'], pat: ['none', 'stripes', 'dots', 'grid', 'check', 'cross', 'bars'],
  fx: ['none', 'gray', 'blur', 'dim', 'sepia'],
} as const;
const HEX = /^#[0-9a-f]{6}$/;

const BASE: CardStyle = { bc: 'game', bw: 0, bs: 'solid', fill: '#000000', fo: 0, glow: '#000000', gw: 0, ic: '#000000', inset: 0, r: 6, pat: 'none', pc: '#000000', po: 0.5, fx: 'none' };
const st = (p: Partial<CardStyle>): CardStyle => ({ ...BASE, ...p });

// a value from storage or from the shared patch: every field checked, anything odd falls back to the default
export function cleanStyle(v: unknown, def: CardStyle): CardStyle {
  if (!v || typeof v !== 'object') return def;
  const o = v as Record<string, unknown>;
  const out = { ...def };
  for (const k of COLS) if (typeof o[k] === 'string' && (o[k] === 'game' || HEX.test(o[k] as string))) out[k] = o[k] as Col;
  for (const k of Object.keys(LIM) as (keyof typeof LIM)[]) {
    const n = o[k];
    if (typeof n === 'number' && Number.isFinite(n)) out[k] = Math.min(LIM[k][1], Math.max(LIM[k][0], n));
  }
  for (const k of Object.keys(ENUMS) as (keyof typeof ENUMS)[]) {
    if ((ENUMS[k] as readonly string[]).includes(o[k] as string)) (out as Record<string, unknown>)[k] = o[k];
  }
  return out;
}

export interface Preset { id: string; name: string; s: CardStyle }

// picked: the first is the default (the old "Tint"); "game" colours follow the game's frame colour
export const PICK_PRESETS: Preset[] = [
  { id: 'tint', name: 'Tint', s: st({ bc: 'game', bw: 2, fill: 'game', fo: 0.24 }) },
  { id: 'outline', name: 'Outline', s: st({ bc: 'game', bw: 3, ic: '#000000', inset: 6 }) },
  { id: 'thin', name: 'Thin line', s: st({ bc: 'game', bw: 1.5 }) },
  { id: 'glow', name: 'Glow', s: st({ bc: 'game', bw: 2, glow: 'game', gw: 14, ic: 'game', inset: 10, fill: 'game', fo: 0.08 }) },
  { id: 'green', name: 'Classic green', s: st({ bc: '#00ff00', bw: 3, fill: '#00ff00', fo: 0.1, glow: '#00ff00', gw: 15, ic: '#00ff00', inset: 20, r: 12 }) },
  { id: 'white', name: 'Clean white', s: st({ bc: '#ffffff', bw: 2, fill: '#ffffff', fo: 0.1, glow: '#ffffff', gw: 10 }) },
  { id: 'ocean', name: 'Ocean blue', s: st({ bc: '#00bfff', bw: 3, fill: '#00bfff', fo: 0.15, glow: '#00bfff', gw: 12 }) },
  { id: 'gold', name: 'Golden', s: st({ bc: '#ffd700', bw: 3, fill: '#ffd700', fo: 0.1, glow: '#ffd700', gw: 12 }) },
  { id: 'crimson', name: 'Crimson', s: st({ bc: '#ff3333', bw: 3, fill: '#ff0000', fo: 0.1, glow: '#ff0000', gw: 10 }) },
  { id: 'purple', name: 'Royal purple', s: st({ bc: '#9932cc', bw: 3, fill: '#9932cc', fo: 0.15, glow: '#ba55d3', gw: 10 }) },
  { id: 'pink', name: 'Hot pink', s: st({ bc: '#ff69b4', bw: 3, fill: '#ff1493', fo: 0.1, glow: '#ff69b4', gw: 10 }) },
  { id: 'neon', name: 'Neon', s: st({ bc: '#00ffff', bw: 2, fill: '#00ffff', fo: 0.05, glow: '#00ffff', gw: 20, ic: '#00ffff', inset: 10, r: 8 }) },
  { id: 'cloud', name: 'Soft cloud', s: st({ bw: 0, fill: '#ffffff', fo: 0.2, glow: '#ffffff', gw: 20, r: 16 }) },
  { id: 'hard', name: 'Hard border', s: st({ bc: '#ffffff', bw: 4, r: 0 }) },
  { id: 'heavy', name: 'Heavy dark', s: st({ bc: '#000000', bw: 6, fill: '#ffffff', fo: 0.1, glow: '#000000', gw: 6 }) },
  { id: 'candy', name: 'Candy stripe', s: st({ bc: '#ff0055', bw: 4, fill: '#ffffff', fo: 0.15, pat: 'stripes', pc: '#ff0055', po: 0.25 }) },
  { id: 'notepad', name: 'Dotted notepad', s: st({ bc: '#333333', bw: 3, bs: 'dashed', fill: '#ffffff', fo: 0.2, pat: 'dots', pc: '#000000', po: 0.25, r: 2 }) },
  { id: 'scroll', name: 'RPG scroll', s: st({ bc: '#8b4513', bw: 3, fill: '#f4e4bc', fo: 0.35, glow: '#3e2723', gw: 8 }) },
  { id: 'brass', name: 'Steampunk brass', s: st({ bc: '#b87333', bw: 6, bs: 'double', fill: '#2a1a0a', fo: 0.2, glow: '#000000', gw: 8, r: 2 }) },
  { id: 'teal', name: 'Cyber teal', s: st({ bc: '#008080', bw: 2, fill: '#20b2aa', fo: 0.2, glow: '#00ffff', gw: 10 }) },
];

// does not fit: the first is the default (the old grey)
export const OFF_PRESETS: Preset[] = [
  { id: 'grey', name: 'Grey', s: st({ fill: '#6e6e6e', fo: 0.12, fx: 'gray' }) },
  { id: 'dark50', name: 'Dark 50 %', s: st({ fill: '#000000', fo: 0.5, r: 12 }) },
  { id: 'dark80', name: 'Dark 80 %', s: st({ fill: '#000000', fo: 0.8, r: 12 }) },
  { id: 'light', name: 'Light veil', s: st({ fill: '#ffffff', fo: 0.5, r: 12 }) },
  { id: 'redtint', name: 'Red tint', s: st({ bc: '#550000', bw: 2, fill: '#550000', fo: 0.4, r: 8 }) },
  { id: 'dashed', name: 'Dashed', s: st({ bc: '#555555', bw: 2, bs: 'dashed', fill: '#000000', fo: 0.5, r: 8 }) },
  { id: 'stripes', name: 'Grey stripes', s: st({ bc: '#555555', bw: 1, fill: '#000000', fo: 0.45, pat: 'stripes', pc: '#000000', po: 0.5, r: 12 }) },
  { id: 'redstripes', name: 'Red stripes', s: st({ bc: '#550000', bw: 1, fill: '#330000', fo: 0.45, pat: 'stripes', pc: '#880000', po: 0.5, r: 12 }) },
  { id: 'check', name: 'Checkerboard', s: st({ bc: '#555555', bw: 1, fill: '#000000', fo: 0.4, pat: 'check', pc: '#333333', po: 0.6, r: 8 }) },
  { id: 'dots', name: 'Dots', s: st({ bc: '#555555', bw: 1, fill: '#000000', fo: 0.45, pat: 'dots', pc: '#555555', po: 1, r: 0 }) },
  { id: 'x', name: 'Big red X', s: st({ bc: '#550000', bw: 2, fill: '#220000', fo: 0.55, pat: 'cross', pc: '#ff0000', po: 0.8, r: 8 }) },
  { id: 'xwhite', name: 'Big white X', s: st({ bc: '#555555', bw: 1, fill: '#000000', fo: 0.55, pat: 'cross', pc: '#ffffff', po: 0.6, r: 8 }) },
  { id: 'bars', name: 'Jail bars', s: st({ bc: '#555555', bw: 4, pat: 'bars', pc: '#333333', po: 0.9, r: 4 }) },
  { id: 'blur', name: 'Blurred out', s: st({ fill: '#ffffff', fo: 0.25, fx: 'blur', r: 12 }) },
  { id: 'sepia', name: 'Sepia', s: st({ bc: '#5d4037', bw: 1, fill: '#3e2723', fo: 0.35, fx: 'sepia', r: 4 }) },
  { id: 'dim', name: 'Dimmed', s: st({ fill: '#000000', fo: 0.35, fx: 'dim', r: 0 }) },
];

export const PICK_DEF = PICK_PRESETS[0].s;
export const OFF_DEF = OFF_PRESETS[0].s;

const hexA = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.round(a * 1000) / 1000})`;
};

function pattern(p: Pat, c: string): Pick<CSSProperties, 'backgroundImage' | 'backgroundSize'> {
  const x = (dir: string) => `linear-gradient(${dir},transparent calc(50% - 1.5px),${c} calc(50% - 1.5px) calc(50% + 1.5px),transparent calc(50% + 1.5px))`;
  switch (p) {
    case 'stripes': return { backgroundImage: `repeating-linear-gradient(45deg,${c} 0 6px,transparent 6px 14px)` };
    case 'dots': return { backgroundImage: `radial-gradient(${c} 1.6px,transparent 2.2px)`, backgroundSize: '10px 10px' };
    case 'grid': return { backgroundImage: `linear-gradient(${c} 1px,transparent 1px),linear-gradient(90deg,${c} 1px,transparent 1px)`, backgroundSize: '12px 12px' };
    case 'check': return { backgroundImage: `conic-gradient(${c} 25%,transparent 0 50%,${c} 0 75%,transparent 0)`, backgroundSize: '16px 16px' };
    case 'cross': return { backgroundImage: `${x('to top right')},${x('to bottom right')}` };
    case 'bars': return { backgroundImage: `repeating-linear-gradient(90deg,transparent 0 10px,${c} 10px 14px)` };
    default: return {};
  }
}

const FX: Record<Fx, string | undefined> = { none: undefined, gray: 'grayscale(1) brightness(.8)', blur: 'blur(3px)', dim: 'brightness(.45)', sepia: 'sepia(1)' };

// the card's style for this look; game = the game's frame colour (#rrggbb)
export function styleCss(s: CardStyle, game: string): CSSProperties {
  const col = (c: Col) => (c === 'game' ? game : c);
  const shadow = [s.gw > 0 ? `0 0 ${s.gw}px ${col(s.glow)}` : '', s.inset > 0 ? `inset 0 0 ${s.inset}px ${col(s.ic)}` : ''].filter(Boolean).join(',');
  const fx = FX[s.fx];
  return {
    outline: s.bw > 0 ? `${s.bs === 'double' ? Math.max(3, s.bw) : s.bw}px ${s.bs} ${col(s.bc)}` : 'none',
    outlineOffset: -s.bw,
    backgroundColor: s.fo > 0 ? hexA(col(s.fill), s.fo) : 'transparent',
    ...(s.pat !== 'none' ? pattern(s.pat, hexA(col(s.pc), s.po)) : { backgroundImage: 'none' }),
    boxShadow: shadow || 'none',
    borderRadius: s.r,
    // always set: 'none' must beat the old .mk-off class (grey backdrop) the card still wears
    backdropFilter: fx ?? 'none', WebkitBackdropFilter: fx ?? 'none',
  };
}

export const presetOf = (list: Preset[], id: string): Preset | undefined => list.find((p) => p.id === id);
export const sameStyle = (a: CardStyle, b: CardStyle) => JSON.stringify(cleanStyle(a, BASE)) === JSON.stringify(cleanStyle(b, BASE));
