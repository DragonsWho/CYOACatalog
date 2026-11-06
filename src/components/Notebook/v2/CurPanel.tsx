// Everything about one currency, where the finger goes: tap its number on the bar (or its total in the
// sheet's head). Type an amount (spend / gain / set), the − / + step, name, letter, start, colour,
// remove (with Undo) and "+ Add points type". Also the first "what does this game count?".
// Rendered INSIDE the pinned bar / sheet, not as a dialog: a portal would balloon with a zoomed page.

import { useEffect, useRef, useState } from 'react';
import { Box, Button, ButtonBase, IconButton, Stack, Typography } from '@mui/material';
import Close from '@mui/icons-material/Close';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import Add from '@mui/icons-material/Add';
import { MINUS, autoShort, fmt, round2 } from './format';
import {
  CurState, PALETTE, Pos, State, addCurrency, addPick, freeColor, patchCurrency, push, removalCount, removeCurrency, dropIds,
} from './store';
import { BTN_BD, FG, FIELD_BG, Field, ORANGE, PANEL_BD, PANEL_BG, RED } from './look';

export type CurMode = { k: 'cur'; id: string } | { k: 'new' } | { k: 'setup' };

const STEPS = [1, 5, 10, 25, 100];

export interface CurPanelProps {
  st: State | null;
  run: () => string;
  mode: CurMode;
  getPos: () => Pos | null;
  onMode: (m: CurMode | null) => void;
  toast: (text: string, undo?: () => void) => void;
  flush: () => void;   // write the pending bar series first
  area: boolean;       // textarea fields (lab: noAutofill)
  showStep: boolean;   // lab: holdRepeat
  found?: string[];    // what the game's recognised text prices things in (OCR bundles only)
}

export default function CurPanel(props: CurPanelProps) {
  const { st, mode } = props;
  const cur = mode.k === 'cur' ? st?.curs.find((c) => c.id === mode.id) ?? null : null;
  if (mode.k === 'cur' && !cur) return null; // removed meanwhile
  return (
    <Box data-lab="curPanel" sx={{
      bgcolor: PANEL_BG, color: FG, borderTop: `1px solid ${PANEL_BD}`, borderRadius: '14px 14px 0 0', boxShadow: '0 -8px 30px rgba(0,0,0,.5)',
      px: 1.5, pt: 1, pb: 1.25, touchAction: 'manipulation', // height: the host layer limits it (visible area)
    }}>
      {cur ? <Existing key={cur.id} {...props} cur={cur} /> : <CurCreate {...props} />}
    </Box>
  );
}

export const fieldBox = { bgcolor: FIELD_BG, border: `1px solid ${BTN_BD}`, borderRadius: '8px', px: 1, py: '8px', '&:focus-within': { borderColor: 'rgba(255,255,255,.5)' } } as const;
export const cap = { fontSize: 11, color: 'text.secondary', mb: 0.25, display: 'block' } as const;
export const num = (s: string) => Number(s.replace(',', '.').replace(MINUS, '-').trim());

function Head({ title, color, sub, onClose }: { title: string; color?: string; sub?: string; onClose: () => void }) {
  return (
    <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
      {color && <Box sx={{ width: 12, height: 12, borderRadius: '50%', bgcolor: color, flexShrink: 0 }} />}
      <Typography noWrap sx={{ fontWeight: 800, fontSize: 16, color: color ?? FG, minWidth: 0 }}>{title}</Typography>
      {sub && <Typography noWrap sx={{ fontSize: 12.5, color: 'text.secondary', minWidth: 0 }}>{sub}</Typography>}
      <Box sx={{ flex: 1 }} />
      <IconButton size="small" onClick={onClose} aria-label="Close" sx={{ mr: -0.5 }}><Close fontSize="small" /></IconButton>
    </Stack>
  );
}

export function Colors({ value, onPick }: { value: string; onPick: (c: string) => void }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ my: 1 }}>
      <Typography sx={{ ...cap, mb: 0, mr: 0.5 }}>Colour</Typography>
      {PALETTE.map((c) => (
        <ButtonBase key={c} onClick={() => onPick(c)} aria-label={`Colour ${c}`} sx={{
          width: 26, height: 26, borderRadius: '50%', bgcolor: c, flexShrink: 0,
          outline: c === value ? '2px solid #fff' : 'none', outlineOffset: 2,
        }} />
      ))}
    </Stack>
  );
}

function Existing({ st, run, cur, getPos, onMode, toast, flush, area, showStep }: CurPanelProps & { cur: CurState }) {
  const [amt, setAmt] = useState('');
  const [name, setName] = useState(cur.name);
  const [letters, setLetters] = useState(cur.short.join(', '));
  const [start, setStart] = useState(fmt(cur.start));
  const [confirm, setConfirm] = useState<number | null>(null);
  const n = num(amt);
  const ok = amt.trim() !== '' && Number.isFinite(n);
  const runId = st?.run.id ?? '';

  // name / letters / start are saved on leaving the field, Enter, or closing the panel
  const pend = useRef({ name, letters, start });
  pend.current = { name, letters, start };
  const save = () => {
    const live = st?.curs.find((c) => c.id === cur.id);
    if (!live || !runId) return;
    const p = pend.current;
    const short = p.letters.split(/[,\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
    const s = num(p.start);
    const patch: Parameters<typeof patchCurrency>[2] = {};
    if (p.name.trim() && p.name.trim() !== live.name) patch.name = p.name.trim().slice(0, 30);
    if (short.join(',') !== live.short.join(',')) patch.short = short;
    if (p.start.trim() && Number.isFinite(s) && s !== live.start) patch.start = s;
    if (Object.keys(patch).length) patchCurrency(runId, live, patch);
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => () => saveRef.current(), []);

  const apply = (kind: 'spend' | 'gain' | 'set') => {
    if (!ok || (kind !== 'set' && !n)) return;
    flush();
    const r = run();
    const pos = getPos() ?? undefined;
    if (kind === 'set') push(r, { k: 'adj', cur: cur.id, delta: round2(n - cur.value), ...(pos ? { pos } : {}) });
    else addPick(r, { label: '', costs: [{ cur: cur.id, delta: kind === 'spend' ? -Math.abs(n) : Math.abs(n) }], times: 1, memo: '', sec: null, src: 'bar', pos });
    toast(kind === 'set' ? `${cur.name} set to ${fmt(n)}` : `${kind === 'spend' ? '−' : '+'}${fmt(Math.abs(n))} ${cur.name}`);
    onMode(null);
  };

  const remove = () => {
    if (!st) return;
    const ids = removeCurrency(st.run.id, st, cur.id);
    onMode(null);
    toast(`${cur.name} removed`, () => dropIds(st.run.id, ids));
  };

  const dup = (st?.curs ?? []).find((c) => c.id !== cur.id && letters.split(/[,\s]+/).some((l) => l && c.short.includes(l.toLowerCase())));
  const btn = { textTransform: 'none', minWidth: 0, px: 1.25, fontWeight: 700, flexShrink: 0, height: 40 } as const;

  return (
    <>
      <Head title={`${cur.name}${cur.short[0] ? ` (${cur.short[0]})` : ''}`} color={cur.color} sub={`now ${fmt(cur.value)} · start ${fmt(cur.start)}`} onClose={() => onMode(null)} />

      <Stack direction="row" spacing={0.75} alignItems="stretch">
        <Box sx={{ ...fieldBox, flex: 1, minWidth: 64 }}>
          <Field area={area} value={amt} onChange={setAmt} onEnter={() => apply('spend')} inputMode="decimal" placeholder="20" label={`${cur.name} amount`} autoFocus enterHint="done" />
        </Box>
        <Button variant="contained" disableElevation disabled={!ok} onClick={() => apply('spend')}
          sx={{ ...btn, bgcolor: cur.color, color: '#111', '&:hover': { bgcolor: cur.color } }}>− Spend</Button>
        <Button variant="outlined" disabled={!ok} onClick={() => apply('gain')} sx={{ ...btn, color: cur.color, borderColor: cur.color + '99' }}>+ Gain</Button>
        <Button variant="outlined" color="inherit" disabled={!ok} onClick={() => apply('set')} sx={{ ...btn, borderColor: BTN_BD }}>= Set</Button>
      </Stack>
      <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.5 }}>Spend / gain – one entry in the notebook. Set – the game says you have that much.</Typography>

      {showStep && (
        <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 1.25 }}>
          <Typography sx={{ ...cap, mb: 0, mr: 0.5 }}>− / + step</Typography>
          {STEPS.map((s) => {
            const on = (cur.step ?? 1) === s;
            return (
              <ButtonBase key={s} onClick={() => runId && patchCurrency(runId, cur, { step: s })} sx={{
                minWidth: 38, height: 30, borderRadius: '7px', fontWeight: 700, fontSize: 14,
                border: `1px solid ${on ? cur.color : BTN_BD}`, color: on ? cur.color : FG, bgcolor: on ? cur.color + '22' : 'transparent',
              }}>{s}</ButtonBase>
            );
          })}
        </Stack>
      )}

      <Stack direction="row" spacing={0.75} sx={{ mt: 1.25 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography component="label" sx={cap}>Name</Typography>
          <Box sx={fieldBox}><Field area={area} value={name} onChange={setName} onEnter={save} onBlur={save} label="Currency name" autoCapitalize="words" /></Box>
        </Box>
        <Box sx={{ width: 64 }}>
          <Typography component="label" sx={cap}>Letter</Typography>
          <Box sx={fieldBox}><Field area={area} value={letters} onChange={setLetters} onEnter={save} onBlur={save} label="Letters you type after a number" /></Box>
        </Box>
        <Box sx={{ width: 76 }}>
          <Typography component="label" sx={cap}>Start</Typography>
          <Box sx={fieldBox}><Field area={area} value={start} onChange={setStart} onEnter={save} onBlur={save} inputMode="decimal" label="Starting amount" /></Box>
        </Box>
      </Stack>
      {dup && <Typography sx={{ fontSize: 12, color: ORANGE, mt: 0.5 }}>{dup.name} uses this letter too – I'll ask which one you mean.</Typography>}
      <Colors value={cur.color} onPick={(c) => runId && patchCurrency(runId, cur, { color: c })} />

      {confirm == null ? (
        <Stack direction="row" spacing={1} justifyContent="space-between" sx={{ mt: 0.5 }}>
          <Button size="small" variant="outlined" startIcon={<DeleteOutline />} onClick={() => st && setConfirm(removalCount(st.run.id, st, cur.id))}
            sx={{ textTransform: 'none', color: RED, borderColor: RED + '88', maxWidth: '48%' }}>
            <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Remove {cur.name}</Box>
          </Button>
          <Button size="small" variant="outlined" startIcon={<Add />} onClick={() => onMode({ k: 'new' })} sx={{ textTransform: 'none', color: FG, borderColor: BTN_BD }}>Add points type</Button>
        </Stack>
      ) : (
        <Box sx={{ mt: 0.5, p: 1, borderRadius: '8px', border: `1px solid ${RED}66`, bgcolor: RED + '14' }}>
          <Typography sx={{ fontSize: 13.5, mb: 0.75 }}>
            Remove {cur.name}{confirm ? ` and ${confirm} ${confirm === 1 ? 'entry' : 'entries'} priced in it` : ''}? You can undo right after.
          </Typography>
          <Stack direction="row" spacing={1}>
            <Button size="small" variant="contained" disableElevation onClick={remove} sx={{ textTransform: 'none', bgcolor: RED, '&:hover': { bgcolor: RED } }}>Remove</Button>
            <Button size="small" onClick={() => setConfirm(null)} sx={{ textTransform: 'none', color: FG }}>Keep</Button>
          </Stack>
        </Box>
      )}
    </>
  );
}

export function CurCreate({ st, run, mode, onMode, toast, area, found = [] }: Pick<CurPanelProps, 'st' | 'run' | 'mode' | 'onMode' | 'toast' | 'area' | 'found'>) {
  const curs = st?.curs ?? [];
  const setup = mode.k === 'setup' || !curs.length;
  const [name, setName] = useState(setup ? 'Points' : '');
  const [letters, setLetters] = useState('');
  const [start, setStart] = useState('');
  const [color, setColor] = useState(() => freeColor(st));
  const auto = autoShort(name || 'Points', curs);
  const offer = found.filter((u) => !curs.some((c) => c.name.toLowerCase() === u.toLowerCase()));
  const create = () => {
    const nm = name.trim() || 'Points';
    const short = (letters.trim() ? letters.split(/[,\s]+/)[0] : auto).toLowerCase();
    const s = num(start);
    addCurrency(run(), st, nm, short, Number.isFinite(s) ? s : 0, color);
    toast(`${nm} added – letter ${short}`);
    onMode(null);
  };
  return (
    <>
      <Head title={setup ? 'What does this game count?' : 'New points type'} onClose={() => onMode(null)} />
      {offer.length > 0 && (
        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 1, flexWrap: 'wrap', rowGap: 0.75 }}>
          <Typography sx={{ ...cap, mb: 0 }}>Found in this game:</Typography>
          {offer.map((u) => (
            <ButtonBase key={u} onClick={() => { setName(u); setLetters(''); }} sx={{
              px: 1.25, height: 30, borderRadius: 99, fontSize: 14, fontWeight: 700,
              border: `1px solid ${name === u ? color : BTN_BD}`, color: name === u ? color : FG,
            }}>{u}</ButtonBase>
          ))}
        </Stack>
      )}
      <Stack direction="row" spacing={0.75}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography component="label" sx={cap}>Name</Typography>
          <Box sx={fieldBox}><Field area={area} value={name} onChange={setName} onEnter={create} placeholder="Mana" label="Currency name" autoCapitalize="words" autoFocus={!setup} /></Box>
        </Box>
        <Box sx={{ width: 64 }}>
          <Typography component="label" sx={cap}>Letter</Typography>
          <Box sx={fieldBox}><Field area={area} value={letters} onChange={setLetters} onEnter={create} placeholder={auto} label="Letter you type after a number" /></Box>
        </Box>
        <Box sx={{ width: 76 }}>
          <Typography component="label" sx={cap}>Start</Typography>
          <Box sx={fieldBox}><Field area={area} value={start} onChange={setStart} onEnter={create} inputMode="decimal" placeholder="0" label="Starting amount" autoFocus={setup} /></Box>
        </Box>
      </Stack>
      <Colors value={color} onPick={setColor} />
      <Stack direction="row" alignItems="center" spacing={1}>
        <Typography sx={{ fontSize: 12, color: 'text.secondary', flex: 1 }}>
          Start – what the game gives you at the beginning (0 if you only earn them). Then type <b style={{ color }}>20{letters.trim() || auto}</b> after a choice.
        </Typography>
        <Button variant="contained" disableElevation onClick={create} sx={{ textTransform: 'none', fontWeight: 700, bgcolor: color, color: '#111', '&:hover': { bgcolor: color }, flexShrink: 0 }}>
          {setup ? 'Start counting' : 'Add'}
        </Button>
      </Stack>
    </>
  );
}
