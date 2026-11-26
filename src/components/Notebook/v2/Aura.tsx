// notePins (game lab): the "Aura" glow of a note's dot – a few soft swirling layers whose edges slowly change shape
// (no hard rays, no gap at the dot), sparks drifting in it (dark ones keep it visible on a light page) and an optional
// shade under it. Every number is a setting: the author tunes them on /dot-lab.

import type { CSSProperties } from 'react';
import type { AuraCfg } from './auraCfg';

const frac = (v: number) => v - Math.floor(v);
// a colour turned round the colour wheel by deg (the layers' tints – a filter for it costs Firefox a lot)
function hueShift(hex: string, deg: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m || !deg) return hex;
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const mx = Math.max(r, g, b); const mn = Math.min(r, g, b); const l = (mx + mn) / 2; const dd = mx - mn;
  if (!dd) return hex;
  const sat = dd / (1 - Math.abs(2 * l - 1));
  let h = mx === r ? ((g - b) / dd) % 6 : mx === g ? (b - r) / dd + 2 : (r - g) / dd + 4;
  h = ((h * 60 + deg) % 360 + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * sat; const x = c * (1 - Math.abs(((h / 60) % 2) - 1)); const o = l - c / 2;
  const [r1, g1, b1] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return `#${[r1, g1, b1].map((v) => Math.round((v + o) * 255).toString(16).padStart(2, '0')).join('')}`;
}
const a2 = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');

// centred on its parent's 0×0 point (.nb-pin-at)
export default function Aura({ size, color, cfg }: { size: number; color: string; cfg: AuraCfg }) {
  const d = size * cfg.reach;
  const k = cfg.strength;
  const core = Math.round(cfg.core * 100);
  const w = cfg.wobble;
  const layers = Array.from({ length: Math.round(cfg.layers) }, (_, i) => {
    // each layer fades out in its own lopsided ellipse; the layers turn at different speeds, so the outline of the
    // whole glow keeps flowing (a round fade would hide every change of shape under it)
    const rx = 36 + w * (i % 2 ? 0.55 : 1); const ry = 36 - w * (i % 2 ? 0.2 : 0.6);
    const cx = 50 + (i % 2 ? 1 : -1) * w * 0.3; const cy = 50 + (i % 3 ? -1 : 1) * w * 0.25;
    const mask = `radial-gradient(ellipse ${rx}% ${ry}% at ${cx}% ${cy}%, #000 0 ${core}%, rgba(0,0,0,.55) ${Math.round(core + (100 - core) * 0.45)}%, transparent 100%)`;
    // Only transform and opacity move (the GPU turns, stretches and fades a picture drawn once): the turn on the
    // outer span; on the inner one a stretch along changing axes (the edge's shape) and a slow fade – each layer
    // tinted a little apart, so the fades make the colour drift
    const tint = cfg.hue ? (i % 2 ? 1 : -1) * (cfg.hue / 2) * (0.5 + 0.5 * frac(i * 0.37 + 0.2)) : 0;
    const outer: CSSProperties = {
      animationDuration: `${cfg.speed * (1 + i * 0.43)}s`, animationDirection: i % 2 ? 'reverse' : 'normal', animationDelay: `${-i * 1.7}s`,
    };
    const c = hueShift(color, tint);
    const inner: CSSProperties = {
      background: `conic-gradient(from ${i * 137}deg, ${c}${a2(k)}, ${c}${a2(k * 0.2)} 17%, ${c}${a2(k * 0.75)} 39%, ${c}${a2(k * 0.1)} 61%, ${c}${a2(k * 0.85)} 82%, ${c}${a2(k)})`,
      WebkitMask: mask, mask,
      ...(cfg.blur ? { filter: `blur(${cfg.blur}px)` } : {}),
      // the edge's change of shape: each lopsided layer rocks to and fro on top of the turn (rotation only – a
      // stretched blur is drawn anew every frame in Firefox, a turned one is not)
      ['--rk' as string]: `${(w * 3 * (0.6 + 0.4 * frac(i * 0.61))).toFixed(0)}deg`,
      ['--o' as string]: (1 / Math.sqrt(1 + i * 0.6)).toFixed(2),
      animationDuration: `${cfg.speed * 0.9 * (1 + i * 0.37)}s, ${cfg.speed * (0.7 + 0.25 * i)}s`,
      animationDelay: `${-i * 2.3}s, ${-i * 1.1}s`,
    };
    return <span key={i} className="nb-au-l" style={outer}><span className="nb-au-w" style={inner} /></span>;
  });
  // shades: the glow's colour darker / lighter (a dark one keeps the glow visible on a light page)
  const tone = (i: number): { bg: string; glow: string } => {
    const dark = cfg.sparkTone === 'dark' || ((cfg.sparkTone === 'mix' || cfg.sparkTone === 'shades') && i % 2 === 0);
    if (cfg.sparkTone === 'shades') {
      const m = dark ? `color-mix(in srgb, ${color} ${45 + Math.round(frac(i * 0.41) * 20)}%, #000)` : `color-mix(in srgb, ${color} ${40 + Math.round(frac(i * 0.41) * 25)}%, #fff)`;
      return { bg: m, glow: m };
    }
    return dark ? { bg: 'rgba(8,10,24,.85)', glow: 'rgba(8,10,24,.6)' } : { bg: '#ffffff', glow: color };
  };
  const sparks = Array.from({ length: Math.round(cfg.sparks) }, (_, i) => {
    const z = cfg.sparkSize * (1 - cfg.sparkVary / 3 + cfg.sparkVary * frac(i * 0.754 + 0.1) * 0.8); // a little different each
    const t = cfg.sparkLife * (1 - cfg.sparkLifeVary / 2 + cfg.sparkLifeVary * frac(i * 0.53 + 0.2)); // s from the dot to gone
    const { bg, glow } = tone(i);
    const st: CSSProperties = {
      width: z, height: z, margin: -z / 2, background: bg, boxShadow: cfg.sparkGlow ? `0 0 ${cfg.sparkGlow}px ${glow}` : 'none',
      ['--a' as string]: `${Math.round(frac(i * 0.381 + 0.05) * 360)}deg`,
      ['--bend' as string]: `${Math.round((frac(i * 0.67) - 0.5) * 2 * cfg.sparkBend)}deg`,
      ['--r0' as string]: `${(size * cfg.sparkFrom).toFixed(1)}px`,
      ['--r1' as string]: `${(d * cfg.sparkFly * (1 - cfg.sparkFlyVary / 2 + cfg.sparkFlyVary * frac(i * 0.618 + 0.3))).toFixed(1)}px`,
      ['--t' as string]: `${t.toFixed(2)}s`,
      animationDelay: `${(-frac(i * 0.29 + 0.4) * t).toFixed(2)}s`,
    };
    return <span key={i} className="nb-au-s" style={st} />;
  });
  return (
    <span className="nb-aura nb-au" style={{ width: d, height: d }}>
      {cfg.shade > 0 && <span className="nb-au-shade" style={{ background: `radial-gradient(circle, rgba(0,0,0,${cfg.shade}) 18%, rgba(0,0,0,${cfg.shade * 0.4}) 42%, transparent 64%)` }} />}
      {layers}
      {sparks.length > 0 && <span className="nb-au-sp" style={cfg.sparkSpin ? { ['--turn' as string]: `${cfg.sparkSpin}s` } : { animation: 'none' }}>{sparks}</span>}
    </span>
  );
}

