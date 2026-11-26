// notePins "Ping": the winks of one dot (centred on .nb-pin-at, under the dot). One wink everywhere (WINK): two
// waves, the second fainter and smaller. When the dot comes on screen (cfg.arrive), now and then (cfg.every s, ±20 %,
// the first at a random moment – the dots never wink together) and on "Show on the page" (flash; then the arrival
// one gives way). A wave is mounted for its run only; off screen nothing is planned; the dot itself never jumps.

import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { WINK } from './auraCfg';
import type { PingCfg } from './auraCfg';

const REDUCED = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const a2 = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');

interface Wave { id: number; n: number; reach?: number; alpha?: number; delay?: number }

export default function Ping({ size, color, cfg, seen, replay = 0, flash = 0, quiet }: {
  size: number; color: string; cfg: PingCfg; seen: boolean; replay?: number; flash?: number;
  quiet?: boolean; // only the flash's waves (the dot's mode is not Ping)
}) {
  const [waves, setWaves] = useState<Wave[]>([]);
  const nextId = useRef(0);
  const add = (n: number, o: Omit<Wave, 'id' | 'n'> = {}) => { if (!REDUCED && n > 0) setWaves((w) => [...w, { id: ++nextId.current, n, ...o }]); };
  const wink = (lead = 0) => {
    add(1, lead ? { delay: lead } : {});
    add(1, { reach: 1 + (cfg.reach - 1) * WINK.echoReach, alpha: cfg.alpha * WINK.echoAlpha, delay: lead + cfg.time * WINK.echoAt });
  };
  // "Show on the page" brings the dot on screen too: its two waves replace the arrival ones (four at once looked busy)
  const flashedAt = useRef(0);
  useEffect(() => {
    if (!flash) return;
    flashedAt.current = Date.now();
    setWaves([]);
    wink(WINK.lead); // the game is still riding there
  }, [flash]); // eslint-disable-line react-hooks/exhaustive-deps
  // came on screen (and /dot-lab's "Play arrival")
  useEffect(() => { if (seen && !quiet && cfg.arrive && Date.now() - flashedAt.current > 2000) wink(); }, [seen, replay]); // eslint-disable-line react-hooks/exhaustive-deps
  // now and then
  useEffect(() => {
    if (!seen || quiet || !cfg.every || REDUCED) return undefined;
    const gap = () => cfg.every * 1000 * (0.8 + Math.random() * 0.4);
    let t = window.setTimeout(function tick() { wink(); t = window.setTimeout(tick, gap()); }, cfg.every * 1000 * (0.3 + Math.random()));
    return () => window.clearTimeout(t);
  }, [seen, quiet, cfg.every]); // eslint-disable-line react-hooks/exhaustive-deps
  const st: CSSProperties = {
    width: size, height: size, boxSizing: 'border-box',
    border: cfg.width ? `${cfg.width}px solid ${color}` : undefined, background: `${color}${a2(cfg.width ? cfg.fill : Math.max(cfg.fill, 0.5))}`,
    ['--pr' as string]: String(cfg.reach), ['--pa' as string]: String(cfg.alpha), animationDuration: `${cfg.time}s`,
  };
  return <>{waves.map((w) => (
    <span key={w.id} className="nb-ping" style={{
      ...st, animationIterationCount: w.n,
      ...(w.reach ? { ['--pr' as string]: String(w.reach) } : {}), ...(w.alpha ? { ['--pa' as string]: String(w.alpha) } : {}), ...(w.delay ? { animationDelay: `${w.delay}s` } : {}),
    }} onAnimationEnd={() => setWaves((ws) => ws.filter((x) => x.id !== w.id))} />
  ))}</>;
}
