// /dot-lab (dev only): tune the "Aura" glow of the notebook's note dots with sliders, on dark, light and busy
// backgrounds. Every change is the player's default at once (localStorage nb2.pins) – an open game tab follows live.

import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { Box, Button, ButtonBase, Slider, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import Aura from './Aura';
import Ping from './Ping';
import { AURA_CSS, AURA_DEF, AURA_LIM, AuraCfg, PING_CSS, PING_DEF, PING_LIM, PIN_CSS, PingCfg } from './auraCfg';
import { GLOW_COLORS, PIN_AURAS, PIN_COLORS, PIN_SIZES, PinLook, glowOf, setPinLook, usePinLook } from './pins';

const BGS: { name: string; css: CSSProperties }[] = [
  { name: 'Dark', css: { background: '#121212' } },
  { name: 'White', css: { background: '#ffffff' } },
  { name: 'Yellow-green', css: { background: '#c8e04a' } },
  { name: 'Paper', css: { background: '#e9e1cc' } },
  { name: 'Red', css: { background: '#b3262e' } },
  { name: 'Sky', css: { background: 'linear-gradient(160deg, #8fd3ff, #e6f6ff)' } },
  { name: 'Busy art', css: { background: 'repeating-linear-gradient(35deg, #f06292 0 14px, #ffe082 14px 30px, #4dd0e1 30px 44px, #3e2723 44px 50px)' } },
  { name: 'Text', css: { background: '#f7f3ea repeating-linear-gradient(#f7f3ea 0 9px, #555 9px 11px, #f7f3ea 11px 17px)' } },
];
type Knob = keyof typeof AURA_LIM;
const NAMES: Record<Knob, string> = {
  reach: 'Width (dot sizes)', layers: 'Layers', blur: 'Softness (blur px)', speed: 'Turn time (s)', wobble: 'Edge wobble (%)',
  strength: 'Strength', core: 'Solid core', hue: 'Colour shimmer (deg)', shade: 'Dark halo',
  sparks: 'How many at once', sparkSize: 'Size (px)', sparkVary: 'Size difference', sparkLife: 'Life (s)', sparkLifeVary: 'Life difference',
  sparkFrom: 'Born at (dot sizes from the centre)', sparkFly: 'Fly to (glow widths)', sparkFlyVary: 'Distance difference',
  sparkBend: 'Path bend (deg)', sparkSpin: 'Directions turn (s per turn, 0 = still)', sparkGlow: 'Light around each (px)',
};
const GLOW_KNOBS: Knob[] = ['reach', 'layers', 'blur', 'speed', 'wobble', 'strength', 'core', 'hue', 'shade'];
const SPARK_KNOBS: Knob[] = ['sparks', 'sparkSize', 'sparkVary', 'sparkLife', 'sparkLifeVary', 'sparkFrom', 'sparkFly', 'sparkFlyVary', 'sparkBend', 'sparkSpin', 'sparkGlow'];

// frames per second of this tab, counted over the last second
function useFps(): number {
  const [fps, setFps] = useState(0);
  useEffect(() => {
    let n = 0; let t0 = performance.now(); let raf = 0;
    const f = (t: number) => { n++; if (t - t0 >= 1000) { setFps(Math.round((n * 1000) / (t - t0))); n = 0; t0 = t; } raf = requestAnimationFrame(f); };
    raf = requestAnimationFrame(f);
    return () => cancelAnimationFrame(raf);
  }, []);
  return fps;
}

const PING_NAMES: Record<keyof PingCfg, string> = {
  ring: 'White ring (px)', edge: 'Dark line outside (px)', edgeAlpha: 'Dark line strength', shadow: 'Shadow',
  reach: 'Wave size (dot sizes)', time: 'Wave time (s)', width: 'Wave line (px, 0 = a disc)', fill: 'Wave inside', alpha: 'Wave strength',
  arrive: 'Wink when it comes on screen (1 = yes)', every: 'A wink every … s (0 = never)',
};
const PING_GROUPS: [string, (keyof PingCfg)[]][] = [['The dot', ['ring', 'edge', 'edgeAlpha', 'shadow']], ['The wave', ['reach', 'time', 'width', 'fill', 'alpha']], ['When', ['arrive', 'every']]];

function Dot({ look, glow, flash, replay }: { look: PinLook; glow: string; flash: number; replay: number }) {
  const size = look.size; const pc = look.ping;
  const g8 = `${glow}cc`; const g5 = `${glow}80`; const g0 = `${glow}00`;
  return (
    <div className="nb-pin-at" style={{ left: '50%', top: '50%', ['--s' as string]: `${size}px`, ['--g8' as string]: g8, ['--g5' as string]: g5, ['--g0' as string]: g0 }}>
      {look.aura === 'aura' && <Aura size={size} color={glow} cfg={look.cfg} />}
      <Ping size={size} color={glow} cfg={pc} seen replay={replay} flash={flash} quiet={look.aura !== 'ping'} />
      <div className="nb-pin" style={{
        width: size, height: size, borderRadius: '50%', background: look.color, border: pc.ring ? `${pc.ring}px solid #fff` : 'none',
        boxShadow: `0 0 0 ${pc.edge}px rgba(0,0,0,${pc.edgeAlpha}), 0 1px ${Math.round(2 + pc.shadow * 5)}px rgba(0,0,0,${pc.shadow})`,
      }} />
    </div>
  );
}

export default function DotLab() {
  const look = usePinLook('dot-lab');
  const cfg = look.cfg;
  const glow = glowOf(look, null);
  const [flash, setFlash] = useState(0);
  const [replay, setReplay] = useState(0);
  const pc = look.ping;
  const setPing = (p: Partial<PingCfg>) => setPinLook({ ping: { ...pc, ...p } }, null);
  const pknob = (k: keyof PingCfg) => (
    <Box key={k} sx={{ mb: 0.25 }}>
      <Stack direction="row" justifyContent="space-between"><Typography sx={{ fontSize: 13 }}>{PING_NAMES[k]}</Typography><Typography sx={{ fontSize: 13, opacity: 0.7 }}>{pc[k]}</Typography></Stack>
      <Slider size="small" value={pc[k]} min={PING_LIM[k][0]} max={PING_LIM[k][1]} step={PING_LIM[k][2]} onChange={(_, v) => setPing({ [k]: v as number })} sx={{ py: 0.75 }} />
    </Box>
  );
  const [copied, setCopied] = useState(false);
  const setCfg = (p: Partial<AuraCfg>) => setPinLook({ cfg: { ...cfg, ...p } }, null);
  const [many, setMany] = useState(0); // stress test: this many dots at once
  const fps = useFps();
  const sec = { fontSize: 11.5, fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', opacity: 0.6, mt: 1.5, mb: 0.5 } as const;
  const knob = (k: Knob) => (
    <Box key={k} sx={{ mb: 0.25 }}>
      <Stack direction="row" justifyContent="space-between"><Typography sx={{ fontSize: 13 }}>{NAMES[k]}</Typography><Typography sx={{ fontSize: 13, opacity: 0.7 }}>{cfg[k]}</Typography></Stack>
      <Slider size="small" value={cfg[k]} min={AURA_LIM[k][0]} max={AURA_LIM[k][1]} step={AURA_LIM[k][2]} onChange={(_, v) => setCfg({ [k]: v as number })} sx={{ py: 0.75 }} />
    </Box>
  );
  return (
    <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, gap: 3, p: 2, minHeight: '100vh', bgcolor: '#1b1b1d', color: '#eee' }}>
      <style>{PIN_CSS + AURA_CSS + PING_CSS}</style>
      <Box sx={{ width: { md: 330 }, flexShrink: 0 }}>
        <Typography variant="h6" sx={{ mb: 0.5 }}>Dot lab</Typography>
        <Typography sx={{ fontSize: 12.5, opacity: 0.7, mb: 2 }}>Every change is your default for the note dots at once; an open game tab follows live.</Typography>
        <ToggleButtonGroup size="small" exclusive fullWidth value={look.aura} onChange={(_, v) => v && setPinLook({ aura: v }, null)} sx={{ mb: 1 }}>
          {PIN_AURAS.map((a) => <ToggleButton key={a.id} value={a.id} sx={{ textTransform: 'none' }}>{a.name}</ToggleButton>)}
        </ToggleButtonGroup>
        {PING_GROUPS.map(([title, ks]) => (look.aura !== 'ping' && title !== 'The dot' ? null : (
          <Box key={title}><Typography sx={sec}>{title}</Typography>{ks.map(pknob)}</Box>
        )))}
        {look.aura === 'ping' && <Button size="small" variant="outlined" color="inherit" onClick={() => setReplay(Date.now())} sx={{ textTransform: 'none', mt: 0.5 }}>Play “comes on screen”</Button>}
        {look.aura === 'aura' && <>
        <Typography sx={sec}>Glow</Typography>
        {GLOW_KNOBS.map(knob)}
        <Typography sx={sec}>Sparks</Typography>
        {SPARK_KNOBS.map(knob)}
        <Typography sx={{ fontSize: 13, mb: 0.5 }}>Spark colour</Typography>
        <ToggleButtonGroup size="small" exclusive value={cfg.sparkTone} onChange={(_, v) => v && setCfg({ sparkTone: v })} sx={{ mb: 2 }}>
          {(['dark', 'light', 'mix', 'shades'] as const).map((t) => <ToggleButton key={t} value={t} sx={{ textTransform: 'none', px: 1.5 }}>{t}</ToggleButton>)}
        </ToggleButtonGroup>
        </>}
        <Typography sx={{ fontSize: 13, mb: 0.5 }}>Dot size</Typography>
        <ToggleButtonGroup size="small" exclusive value={look.size} onChange={(_, v) => v && setPinLook({ size: v }, null)} sx={{ mb: 2 }}>
          {PIN_SIZES.map((z, i) => <ToggleButton key={z} value={z} sx={{ textTransform: 'none', px: 1.5 }}>{['Small', 'Medium', 'Large'][i]} {z}px</ToggleButton>)}
        </ToggleButtonGroup>
        <Typography sx={{ fontSize: 13, mb: 0.5 }}>Dot colour</Typography>
        <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
          {PIN_COLORS.map((c) => <ButtonBase key={c} onClick={() => setPinLook({ color: c }, null)} sx={{ width: 28, height: 28, borderRadius: '50%', bgcolor: c, border: '3px solid', borderColor: look.color === c ? '#fff' : 'transparent' }} />)}
        </Stack>
        <Typography sx={{ fontSize: 13, mb: 0.5 }}>Glow colour <span style={{ opacity: 0.6 }}>(“game” here = blue: no game on this page)</span></Typography>
        <Stack direction="row" spacing={1} sx={{ mb: 1, flexWrap: 'wrap', rowGap: 1 }} alignItems="center">
          {GLOW_COLORS.map((c) => (
            <ButtonBase key={c} onClick={() => setPinLook({ glow: c }, null)} sx={{ minWidth: 28, height: 28, px: c === 'game' ? 1 : 0, borderRadius: 99, fontSize: 12, color: '#eee', bgcolor: c === 'game' ? 'transparent' : c, border: '3px solid', borderColor: look.glow === c ? '#fff' : c === 'game' ? '#555' : 'transparent' }}>{c === 'game' ? 'game' : ''}</ButtonBase>
          ))}
          <input type="color" value={look.glow.startsWith('#') ? look.glow : '#4fc3f7'} onChange={(e) => setPinLook({ glow: e.target.value }, null)} style={{ width: 32, height: 28, border: 0, background: 'none' }} aria-label="Any glow colour" />
        </Stack>
        <Stack direction="row" spacing={1} sx={{ mt: 2, flexWrap: 'wrap', rowGap: 1 }}>
          <Button variant="contained" size="small" onClick={() => setFlash(Date.now())} sx={{ textTransform: 'none' }}>Play “Show on the page”</Button>
          <Button variant="outlined" size="small" color="inherit" onClick={() => setPinLook(look.aura === 'aura' ? { cfg: AURA_DEF } : { ping: PING_DEF }, null)} sx={{ textTransform: 'none' }}>Reset {look.aura === 'aura' ? 'the Aura' : 'the Ping'}</Button>
          <Button variant="outlined" size="small" color="inherit" sx={{ textTransform: 'none' }}
            onClick={async () => { try { await navigator.clipboard.writeText(JSON.stringify({ mode: look.aura, ...(look.aura === 'aura' ? cfg : {}), ping: pc, size: look.size, glow: look.glow })); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* no clipboard */ } }}>
            {copied ? 'Copied' : 'Copy the numbers'}
          </Button>
        </Stack>
        <Typography sx={{ fontSize: 12, opacity: 0.6, mt: 1 }}>Send me the copied numbers – they become the default for everyone.</Typography>
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
      <Box sx={{ position: 'sticky', top: 64, zIndex: 2, display: 'flex', alignItems: 'center', gap: 2, mb: 1.5, p: 1, borderRadius: 2, bgcolor: '#26262a' }}>
        <Typography sx={{ fontSize: 13, whiteSpace: 'nowrap' }}>Stress test: {many} dots</Typography>
        <Slider size="small" value={many} min={0} max={60} step={5} onChange={(_, v) => setMany(v as number)} sx={{ maxWidth: 260 }} />
        <Typography sx={{ fontSize: 13, fontWeight: 800, color: fps >= 55 ? '#81c784' : fps >= 40 ? '#ffb74d' : '#ef5350', whiteSpace: 'nowrap' }}>{fps} fps</Typography>
      </Box>
      {many > 0 && (
        <Box sx={{ position: 'relative', height: 420, mb: 1.5, borderRadius: 2, overflow: 'hidden', background: 'linear-gradient(135deg, #c8e04a, #f7f3ea 50%, #2a2a33)' }}>
          {Array.from({ length: many }, (_, i) => (
            <Box key={i} sx={{ position: 'absolute', left: `${5 + ((i * 37) % 90)}%`, top: `${6 + ((i * 53) % 88)}%`, width: 0, height: 0 }}>
              <Dot look={look} glow={glow} flash={0} replay={replay} />
            </Box>
          ))}
        </Box>
      )}
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 1.5, alignContent: 'start' }}>
        {BGS.map((b) => (
          <Box key={b.name} sx={{ position: 'relative', height: 200, borderRadius: 2, overflow: 'hidden', ...b.css }}>
            <Typography sx={{ position: 'absolute', left: 8, top: 6, fontSize: 11.5, px: 0.75, borderRadius: 1, bgcolor: 'rgba(0,0,0,.55)', color: '#fff' }}>{b.name}</Typography>
            <Dot look={look} glow={glow} flash={flash} replay={replay} />
          </Box>
        ))}
      </Box>
      </Box>
    </Box>
  );
}
