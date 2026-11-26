// notePins (game lab): the numbers of the dots' "Aura" glow and the dots' CSS (Aura.tsx draws it, /dot-lab tunes it).

export interface AuraCfg {
  reach: number;     // the glow's width, in dot sizes
  layers: number;    // swirling layers, 1–4
  blur: number;      // px
  speed: number;     // s per turn of the first layer
  wobble: number;    // how much the edge changes shape, %
  strength: number;  // 0–1
  core: number;      // how far from the dot the glow stays full, 0–0.5 of the reach
  hue: number;       // shimmer: deg the colour drifts
  sparks: number;    // how many at once, 0–24
  sparkTone: 'dark' | 'light' | 'mix' | 'shades'; // shades: the glow's own colour, darker and lighter
  sparkSize: number; // px
  sparkVary: number; // how different their sizes are, 0–1.5
  sparkLife: number; // s from the dot to gone (on average)
  sparkLifeVary: number; // 0–1: some live shorter, some longer
  sparkFrom: number; // where they are born, in dot sizes from the centre
  sparkFly: number;  // how far they fly, in glow widths from the centre
  sparkFlyVary: number; // 0–1
  sparkBend: number; // deg their path bends, at most
  sparkSpin: number; // s per turn of the whole set (new ones leave in other directions); 0 – the set stands
  sparkGlow: number; // px of light around each
  shade: number;     // a dark halo under the glow (for light pages), 0–1
}
// the author's numbers from /dot-lab (26.11)
export const AURA_DEF: AuraCfg = {
  reach: 2.8, layers: 4, blur: 2.5, speed: 14, wobble: 12, strength: 0.85, core: 0.18, hue: 58,
  sparks: 4, sparkTone: 'mix', sparkSize: 1.5, shade: 0.2,
  sparkVary: 0.9, sparkLife: 2.2, sparkLifeVary: 0.8, sparkFrom: 0.45, sparkFly: 0.53, sparkFlyVary: 0.4, sparkBend: 35, sparkSpin: 32, sparkGlow: 3,
};
export const AURA_LIM: Record<Exclude<keyof AuraCfg, 'sparkTone'>, [number, number, number]> = {
  reach: [1.4, 5, 0.1], layers: [1, 4, 1], blur: [0, 8, 0.5], speed: [1.5, 20, 0.5], wobble: [0, 25, 1], strength: [0.2, 1, 0.05],
  core: [0, 0.5, 0.02], hue: [0, 90, 2], shade: [0, 0.8, 0.05],
  sparks: [0, 24, 1], sparkSize: [0.5, 6, 0.25], sparkVary: [0, 1.5, 0.05], sparkLife: [0.4, 6, 0.1], sparkLifeVary: [0, 1, 0.05],
  sparkFrom: [0, 1.5, 0.05], sparkFly: [0.2, 1.6, 0.02], sparkFlyVary: [0, 1, 0.05], sparkBend: [0, 180, 5], sparkSpin: [0, 120, 2], sparkGlow: [0, 8, 0.5],
};
export function cleanAura(v: unknown): AuraCfg {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const out = { ...AURA_DEF };
  for (const k of Object.keys(AURA_LIM) as (keyof typeof AURA_LIM)[]) {
    const n = Number(o[k]);
    if (Number.isFinite(n)) out[k] = Math.min(AURA_LIM[k][1], Math.max(AURA_LIM[k][0], n));
  }
  if (o.sparkTone === 'dark' || o.sparkTone === 'light' || o.sparkTone === 'mix' || o.sparkTone === 'shades') out.sparkTone = o.sparkTone;
  return out;
}

export const AURA_CSS = `
.nb-au { display: block }
.nb-au > .nb-au-l, .nb-au > .nb-au-shade { position: absolute; inset: 0; border-radius: 50% }
@keyframes nbAuSpin { to { transform: rotate(360deg) } }
@keyframes nbAuWob { from { transform: rotate(calc(var(--rk) * -1)) } to { transform: rotate(var(--rk)) } }
@keyframes nbAuFade { from { opacity: calc(var(--o) * .45) } to { opacity: var(--o) } }
.nb-au-l { animation: nbAuSpin linear infinite; will-change: transform }
.nb-au-w { position: absolute; inset: 0; border-radius: 50%; animation-name: nbAuWob, nbAuFade; animation-timing-function: ease-in-out; animation-iteration-count: infinite; animation-direction: alternate; will-change: transform, opacity }
/* sparks: like a campfire's – born by the dot, fly off (bending a little), shrink and die out; the set slowly turns,
   so the next ones leave in other directions */
@keyframes nbAuFly {
  0% { transform: rotate(var(--a)) translateX(var(--r0)) scale(1); opacity: 0 }
  12% { opacity: 1 }
  65% { opacity: .85 }
  100% { transform: rotate(calc(var(--a) + var(--bend))) translateX(var(--r1)) scale(.3); opacity: 0 } }
.nb-au-sp { position: absolute; inset: 0; animation: nbAuSpin var(--turn) linear infinite }
.nb-au-s { position: absolute; left: 50%; top: 50%; border-radius: 50%; opacity: 0; will-change: transform, opacity; animation: nbAuFly var(--t) cubic-bezier(.2,.6,.4,1) infinite }
@media (prefers-reduced-motion: reduce) { .nb-au-l, .nb-au-w, .nb-au-s, .nb-au-sp { animation: none !important } .nb-au-s { opacity: .7; transform: rotate(var(--a)) translateX(var(--r0)) } }
`;

// The dot's place (.nb-pin-at: a 0×0 point, its children centred on it). ("Show on the page" – Ping's waves.)
export const PIN_CSS = `
.nb-pin-at { position: absolute; width: 0; height: 0; pointer-events: none }
.nb-pin-at > * { position: absolute; left: 0; top: 0; transform: translate(-50%, -50%) }
`;


// ---------------------------------------------------------------- "Ping" (round 4, the default): no glow at rest
// A dot with a contrast ring (white + a thin dark line outside + a soft shadow – seen on any page) and a wave that
// spreads from it: when the dot comes on screen, and now and then while it stays there, each dot at its own time.
// A wave is one small element, there only while it runs – between waves nothing moves at all.

export interface PingCfg {
  ring: number;      // px of the white ring
  edge: number;      // px of the dark line outside it
  edgeAlpha: number; // its strength, 0–1
  shadow: number;    // the soft shadow under the dot, 0–1
  reach: number;     // how big the wave grows, in dot sizes
  time: number;      // s one wave takes
  width: number;     // px of the wave's line (0 = a filled disc)
  fill: number;      // the wave's inside, 0–1
  alpha: number;     // the wave's strength at the start, 0–1
  arrive: number;    // 1 = a wink when the dot comes on screen, 0 = none
  every: number;     // s between the winks now and then (each dot ±20 %), 0 = never
}
export const PING_DEF: PingCfg = { ring: 2, edge: 1, edgeAlpha: 0.55, shadow: 0.45, reach: 2.8, time: 1.4, width: 2.5, fill: 0.15, alpha: 0.85, arrive: 1, every: 14 };
export const PING_LIM: Record<keyof PingCfg, [number, number, number]> = {
  ring: [0, 5, 0.5], edge: [0, 3, 0.5], edgeAlpha: [0, 1, 0.05], shadow: [0, 1, 0.05], reach: [1.4, 5, 0.1], time: [0.4, 4, 0.1],
  width: [0, 6, 0.5], fill: [0, 0.8, 0.05], alpha: [0.1, 1, 0.05], arrive: [0, 1, 1], every: [0, 60, 1],
};
export function cleanPing(v: unknown): PingCfg {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const out = { ...PING_DEF };
  for (const k of Object.keys(PING_LIM) as (keyof PingCfg)[]) {
    const n = Number(o[k]);
    if (Number.isFinite(n)) out[k] = Math.min(PING_LIM[k][1], Math.max(PING_LIM[k][0], n));
  }
  return out;
}
// The one wink of the notebook (author 26.11: the same everywhere – a dot shown from the build, a dot coming on screen,
// a dot now and then, a card's frame shown from the build): two waves, the second fainter and smaller, a fading echo
export const WINK = { lead: 0.4, echoAt: 0.45, echoReach: 0.65, echoAlpha: 0.55 }; // lead: s the game rides first (a jump)
export const PING_CSS = `
@keyframes nbPing { from { transform: translate(-50%, -50%) scale(1); opacity: var(--pa) } to { transform: translate(-50%, -50%) scale(var(--pr)); opacity: 0 } }
.nb-ping { border-radius: 50%; pointer-events: none; animation: nbPing ease-out both; will-change: transform, opacity }
@media (prefers-reduced-motion: reduce) { .nb-ping { display: none } }
`;
