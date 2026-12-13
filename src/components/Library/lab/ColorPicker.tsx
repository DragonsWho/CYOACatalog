// folderPalette: a Photoshop-like picker – saturation/brightness square and a hue strip on top, preset swatches below.
import { useRef, useState } from 'react';
import { Box, Stack, TextField } from '@mui/material';

export const SWATCHES = [
  '#e57373', '#f06292', '#ba68c8', '#9575cd', '#7986cb', '#64b5f6', '#4fc3f7', '#4dd0e1',
  '#4db6ac', '#81c784', '#aed581', '#dce775', '#fff176', '#ffd54f', '#ffb74d', '#ff8a65',
  '#a1887f', '#e0e0e0', '#90a4ae', '#ffffff',
];

type Hsv = { h: number; s: number; v: number };

function toHsv(hex: string): Hsv {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max };
}

function toHex({ h, s, v }: Hsv): string {
  const f = (k: number) => {
    const x = (k + h / 60) % 6;
    return Math.round((v - v * s * Math.max(0, Math.min(x, 4 - x, 1))) * 255).toString(16).padStart(2, '0');
  };
  return `#${f(5)}${f(3)}${f(1)}`;
}

const isHex = (s: string) => /^#[0-9a-f]{6}$/i.test(s);

// Pointer drag inside a box → 0..1 coordinates.
function useDragArea(onPos: (x: number, y: number) => void) {
  const ref = useRef<HTMLDivElement>(null);
  const at = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    onPos(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)));
  };
  return {
    ref,
    onPointerDown: (e: React.PointerEvent) => { (e.target as Element).setPointerCapture(e.pointerId); at(e); },
    onPointerMove: (e: React.PointerEvent) => { if (e.buttons) at(e); },
  };
}

export function ColorPicker({ value, onChange }: { value: string; onChange: (hex: string) => void }) {
  const [hsv, setHsv] = useState<Hsv>(() => toHsv(isHex(value) ? value : '#81c784'));
  const [text, setText] = useState(value);
  const set = (next: Hsv) => { setHsv(next); const hex = toHex(next); setText(hex); onChange(hex); };
  const square = useDragArea((x, y) => set({ ...hsv, s: x, v: 1 - y }));
  const strip = useDragArea((x) => set({ ...hsv, h: x * 359.9 }));
  const hex = toHex(hsv);
  const knob = { position: 'absolute', width: 14, height: 14, borderRadius: '50%', border: '2px solid #fff',
    boxShadow: '0 0 0 1px rgba(0,0,0,.6)', transform: 'translate(-50%, -50%)', pointerEvents: 'none' } as const;
  return (
    <Box sx={{ width: 232, p: 1.5 }}>
      <Box {...square} sx={{ position: 'relative', height: 140, borderRadius: 1, cursor: 'crosshair', touchAction: 'none',
        background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hsv.h} 100% 50%))` }}>
        <Box sx={{ ...knob, left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, bgcolor: hex }} />
      </Box>
      <Box {...strip} sx={{ position: 'relative', height: 14, mt: 1.25, borderRadius: 7, cursor: 'pointer', touchAction: 'none',
        background: 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)' }}>
        <Box sx={{ ...knob, left: `${(hsv.h / 360) * 100}%`, top: '50%', bgcolor: `hsl(${hsv.h} 100% 50%)` }} />
      </Box>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mt: 1.25 }}>
        <Box sx={{ width: 28, height: 28, borderRadius: 1, bgcolor: hex, border: '1px solid rgba(255,255,255,.2)', flexShrink: 0 }} />
        <TextField size="small" value={text} inputProps={{ 'aria-label': 'Hex colour', spellCheck: false }}
          onChange={(e) => { setText(e.target.value); const v = e.target.value.trim(); if (isHex(v)) { setHsv(toHsv(v)); onChange(v.toLowerCase()); } }}
          sx={{ '& input': { fontSize: 13, py: 0.5, fontFamily: 'monospace' } }} />
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(10, 1fr)', gap: '4px', mt: 1.25 }}>
        {SWATCHES.map((c) => (
          <Box key={c} component="button" type="button" aria-label={c} onClick={() => { setHsv(toHsv(c)); setText(c); onChange(c); }}
            sx={{ aspectRatio: '1', borderRadius: '4px', bgcolor: c, cursor: 'pointer', p: 0,
              border: c === hex ? '2px solid #fff' : '1px solid rgba(0,0,0,.4)' }} />
        ))}
      </Box>
    </Box>
  );
}
