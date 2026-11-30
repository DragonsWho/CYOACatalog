// "Cards look" → how a picked card / a card that does not fit looks (lab cardStyles): a gallery of looks (Brew's
// library), "Game" = the game's own look, and Fine-tune – sliders and colours, never CSS. A tuned look is mine
// (this browser); "Suggest for this game" sends it to everyone as an edit (people vote on it, like the colour).

import { ReactNode, useState } from 'react';
import { Box, ButtonBase, Slider, Typography } from '@mui/material';
import TuneOutlined from '@mui/icons-material/TuneOutlined';
import { nbHost } from '../Notebook/v2/bridge';
import { PANEL_BD } from '../Notebook/v2/look';
import { CardStyle, Col, Fx, LIM, LineStyle, OFF_PRESETS, PICK_PRESETS, Pat, Preset, cleanStyle, sameStyle, styleCss, OFF_DEF, PICK_DEF } from './looks';
import { cardLook, mkEdit, mkSetPrefs, mkUndo, useMk } from './store';
import { Btn, Chip } from './ui';

// a sample: light paper on the left, a dark picture on the right – a look has to work on both
const SAMPLE_BG = 'linear-gradient(90deg,#efe3c4 0 50%,#2b2b30 50% 100%)';
const PALETTE = ['#ffffff', '#000000', '#64b5f6', '#00ffff', '#66bb6a', '#ffd700', '#ffa726', '#ef5350', '#ff69b4', '#9932cc', '#8b4513', '#555555'];

function Tile({ s, game, on, label, onClick }: { s: CardStyle; game: string; on: boolean; label: string; onClick: () => void }) {
  return (
    <ButtonBase onClick={onClick} title={label} aria-label={label} aria-pressed={on} sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.3, width: 62, borderRadius: '8px', p: 0.4, outline: on ? '2px solid #fff' : 'none' }}>
      <Box sx={{ width: 54, height: 38, borderRadius: '6px', background: SAMPLE_BG, p: '6px', boxSizing: 'border-box' }}>
        <Box sx={{ width: '100%', height: '100%', position: 'relative' }} style={styleCss(s, game)} />
      </Box>
      <Typography noWrap sx={{ fontSize: 10, width: '100%', textAlign: 'center', color: on ? '#fff' : 'text.secondary' }}>{label}</Typography>
    </ButtonBase>
  );
}

function ColRow({ value, onChange, game }: { value: Col; onChange: (c: Col) => void; game: string }) {
  const dot = (c: string, on: boolean, label: string, click: () => void) => (
    <ButtonBase key={label} aria-label={label} title={label} onClick={click} sx={{ width: 22, height: 22, borderRadius: '50%', bgcolor: c, border: '1.5px solid rgba(255,255,255,.3)', boxShadow: on ? '0 0 0 2px #fff' : 'none' }} />
  );
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.6 }}>
      {dot(game, value === 'game', 'The game’s colour', () => onChange('game'))}
      {PALETTE.map((c) => dot(c, value === c, c, () => onChange(c)))}
      <Box component="label" title="Any colour" sx={{ position: 'relative', width: 22, height: 22, borderRadius: '50%', overflow: 'hidden', border: '1.5px dashed rgba(255,255,255,.5)', cursor: 'pointer', background: value !== 'game' && !PALETTE.includes(value) ? value : 'conic-gradient(red,yellow,lime,cyan,blue,magenta,red)' }}>
        <input type="color" value={value === 'game' ? game : value} onChange={(e) => onChange(e.target.value.toLowerCase())} style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }} />
      </Box>
    </Box>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: '78px 1fr', alignItems: 'center', columnGap: 1, py: 0.45 }}>
      <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{label}</Typography>
      <Box sx={{ minWidth: 0 }}>{children}</Box>
    </Box>
  );
}

// a choice of many short words that wraps (a Seg of seven would not fit a phone's panel)
function Pick<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>{options.map(([v, l]) => <Chip key={v} on={v === value} onClick={() => onChange(v)}>{l}</Chip>)}</Box>;
}

function Num({ k, s, set }: { k: keyof typeof LIM; s: CardStyle; set: (p: Partial<CardStyle>) => void }) {
  const [lo, hi, step] = LIM[k];
  return <Slider size="small" min={lo} max={hi} step={step} value={s[k]} onChange={(_, v) => set({ [k]: v as number })} sx={{ py: 0.8 }} />;
}

export default function LookPicker({ which }: { which: 'pick' | 'off' }) {
  const mk = useMk();
  const [tune, setTune] = useState(false);
  const list: Preset[] = which === 'pick' ? PICK_PRESETS : OFF_PRESETS;
  const def = which === 'pick' ? PICK_DEF : OFF_DEF;
  const id = which === 'pick' ? mk.prefs.pk : mk.prefs.of;
  const cur = cardLook(mk.prefs, mk.gstyle, which);
  const gameS = mk.gstyle[which] ?? def;
  const choose = (v: string) => mkSetPrefs(which === 'pick' ? { pk: v } : { of: v });
  const set = (p: Partial<CardStyle>) => {
    const s = cleanStyle({ ...cur, ...p }, def);
    mkSetPrefs(which === 'pick' ? { pk: 'mine', pkS: s } : { of: 'mine', ofS: s });
  };
  const suggest = () => {
    const made = mkEdit({ op: 'style', st: which, s: cur, card: '', page: 0, why: which === 'pick' ? 'Look of picked cards' : 'Look of cards that do not fit', share: true });
    mkSetPrefs(which === 'pick' ? { pk: 'game' } : { of: 'game' });
    nbHost()?.toast?.('Look suggested to everyone', () => mkUndo(made.map((o) => o.id)));
  };
  return (
    <Box sx={{ py: 1.1, borderTop: `1px solid ${PANEL_BD}` }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 1, mb: 0.7 }}>
        <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>{which === 'pick' ? 'Picked cards' : 'Cards that do not fit'}</Typography>
        <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.3 }}>{which === 'pick' ? 'a card in your build' : 'a requirement unmet, a group full'}</Typography>
      </Box>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.4 }}>
        <Tile s={gameS} game={mk.look} on={id === 'game'} label="Game’s" onClick={() => choose('game')} />
        {id === 'mine' && <Tile s={cur} game={mk.look} on label="Mine" onClick={() => setTune(true)} />}
        {list.map((p) => <Tile key={p.id} s={p.s} game={mk.look} on={id === p.id} label={p.name} onClick={() => choose(p.id)} />)}
      </Box>
      <Box sx={{ display: 'flex', gap: 0.6, mt: 0.8, flexWrap: 'wrap' }}>
        <Btn small on={tune} icon={<TuneOutlined />} onClick={() => setTune(!tune)}>Fine-tune</Btn>
        {!sameStyle(cur, gameS) && <Btn small onClick={suggest} label="Everyone sees this look in this game once people agree">Suggest for this game</Btn>}
      </Box>
      {tune && (
        <Box sx={{ mt: 0.8, px: 1, py: 0.6, borderRadius: '8px', border: `1px solid ${PANEL_BD}` }}>
          <Line label="Line"><ColRow value={cur.bc} game={mk.look} onChange={(c) => set({ bc: c })} /></Line>
          <Line label="Thickness"><Num k="bw" s={cur} set={set} /></Line>
          <Line label="Line kind"><Pick value={cur.bs} onChange={(v: LineStyle) => set({ bs: v })} options={[['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted'], ['double', 'Double']]} /></Line>
          <Line label="Fill"><ColRow value={cur.fill} game={mk.look} onChange={(c) => set({ fill: c })} /></Line>
          <Line label="Fill strength"><Num k="fo" s={cur} set={set} /></Line>
          <Line label="Glow"><ColRow value={cur.glow} game={mk.look} onChange={(c) => set({ glow: c })} /></Line>
          <Line label="Glow size"><Num k="gw" s={cur} set={set} /></Line>
          <Line label="Inner glow"><ColRow value={cur.ic} game={mk.look} onChange={(c) => set({ ic: c })} /></Line>
          <Line label="Inner size"><Num k="inset" s={cur} set={set} /></Line>
          <Line label="Corners"><Num k="r" s={cur} set={set} /></Line>
          <Line label="Pattern"><Pick value={cur.pat} onChange={(v: Pat) => set({ pat: v })} options={[['none', 'None'], ['stripes', 'Stripes'], ['dots', 'Dots'], ['grid', 'Grid'], ['check', 'Checks'], ['cross', 'X'], ['bars', 'Bars']]} /></Line>
          {cur.pat !== 'none' && <>
            <Line label="Pattern colour"><ColRow value={cur.pc} game={mk.look} onChange={(c) => set({ pc: c })} /></Line>
            <Line label="Pattern strength"><Num k="po" s={cur} set={set} /></Line>
          </>}
          <Line label="Picture under it"><Pick value={cur.fx} onChange={(v: Fx) => set({ fx: v })} options={[['none', 'As is'], ['gray', 'Grey'], ['blur', 'Blur'], ['dim', 'Dark'], ['sepia', 'Sepia']]} /></Line>
        </Box>
      )}
    </Box>
  );
}
