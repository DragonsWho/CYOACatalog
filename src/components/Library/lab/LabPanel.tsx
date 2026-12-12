// Floating control panel of the library lab: screen, data, presets, one checkbox per change with its
// notes (notes.ts), variant switches.

import { useEffect, useRef, useState } from 'react';
import {
  Box, Button, Checkbox, Chip, Collapse, IconButton, Paper, Stack, ToggleButton, ToggleButtonGroup, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import ScienceOutlinedIcon from '@mui/icons-material/ScienceOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import RemoveIcon from '@mui/icons-material/Remove';
import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import type { LibChoices, LibFlag } from './flags';
import type { Screen } from './store';
import { GROUPS, INTRO, LabNote, NOTES, PHASE } from './notes';

export type DataMode = 'mine' | 'demo';

const LS_POS = 'lib.lab.pos';
const LS_OPEN = 'lib.lab.open';

function read<T>(k: string, def: T): T {
  try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : def; } catch { return def; }
}
function write(k: string, v: unknown) {
  try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage off */ }
}

const COST: Record<LabNote['cost'], string> = { S: 'small', M: 'an evening', L: 'days' };
const PHASE_COLOR: Record<LabNote['phase'], 'success' | 'info' | 'secondary'> = { 0: 'success', 1: 'info', 2: 'secondary' };
const SCREENS: [Screen, string][] = [['library', 'Shelf'], ['game', 'Game'], ['catalog', 'Catalog']];

interface Props {
  flags: ReadonlySet<LibFlag>;
  setFlags: (f: Set<LibFlag>) => void;
  choices: LibChoices;
  setChoices: (c: LibChoices) => void;
  screen: Screen;
  setScreen: (s: Screen) => void;
  data: DataMode;
  setData: (d: DataMode) => void;
  canMine: boolean;
  onReset: () => void;
}

export default function LabPanel({ flags, setFlags, choices, setChoices, screen, setScreen, data, setData, canMine, onReset }: Props) {
  const [open, setOpen] = useState(() => read(LS_OPEN, true));
  const [pos, setPos] = useState(() => read(LS_POS, { left: 16, bottom: 16 }));
  const [expanded, setExpanded] = useState<LibFlag | null>(null);
  const [hover, setHover] = useState<LibFlag | null>(null);
  const [drag, setDrag] = useState<{ x: number; y: number; left: number; bottom: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const narrow = useMediaQuery('(max-width: 899.95px)');

  useEffect(() => { write(LS_OPEN, open); }, [open]);

  useEffect(() => {
    if (!hover) return undefined;
    const el = document.createElement('style');
    el.textContent = `[data-lab~="${hover}"]{outline:3px solid #ffb300 !important;outline-offset:2px !important;transition:outline-color .2s}`;
    document.head.appendChild(el);
    return () => el.remove();
  }, [hover]);

  useEffect(() => {
    if (!drag) return undefined;
    const move = (e: MouseEvent) => {
      const w = box.current?.offsetWidth ?? 440;
      const h = box.current?.offsetHeight ?? 80;
      setPos({
        left: Math.max(0, Math.min(window.innerWidth - w, drag.left + e.clientX - drag.x)),
        bottom: Math.max(0, Math.min(window.innerHeight - h, drag.bottom - (e.clientY - drag.y))),
      });
    };
    const up = () => setDrag(null);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
  }, [drag]);
  useEffect(() => { if (!drag) write(LS_POS, pos); }, [drag, pos]);

  const startDrag = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button,input,[role=button]')) return;
    e.preventDefault();
    setDrag({ x: e.clientX, y: e.clientY, left: pos.left, bottom: pos.bottom });
  };

  const toggle = (id: LibFlag, on: boolean) => {
    const s = new Set(flags);
    if (on) s.add(id); else s.delete(id);
    setFlags(s);
  };
  const preset = (ids: LibFlag[]) => setFlags(new Set(ids));
  const upTo = (p: number) => NOTES.filter((n) => n.phase <= p).map((n) => n.id);
  const same = (ids: LibFlag[]) => ids.length === flags.size && ids.every((i) => flags.has(i));
  const onCount = NOTES.filter((n) => flags.has(n.id)).length;

  const shell = {
    position: 'fixed', zIndex: 1250, boxShadow: '0 8px 32px rgba(0,0,0,.6)', border: 1, borderColor: 'warning.dark',
    ...(narrow ? { left: 8, right: 8, bottom: 8 } : { left: pos.left, bottom: pos.bottom }),
  } as const;
  const tb = { py: 0.25, px: 0.9, textTransform: 'none', fontSize: 12 } as const;

  return (
    <>
      {drag && <Box sx={{ position: 'fixed', inset: 0, zIndex: 1260, cursor: 'grabbing' }} />}
      {!open && narrow ? (
        <Paper ref={box} data-labpanel onClick={() => setOpen(true)} aria-label="UI lab"
          sx={{
            position: 'fixed', left: 0, top: '42%', zIndex: 1250, borderRadius: '0 10px 10px 0', border: 1, borderLeft: 0, borderColor: 'warning.dark',
            boxShadow: '0 4px 16px rgba(0,0,0,.6)', px: 0.5, py: 0.75, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.25, cursor: 'pointer',
          }}>
          <ScienceOutlinedIcon fontSize="small" color="warning" />
          <Typography sx={{ fontSize: 10, fontWeight: 700, lineHeight: 1 }}>{onCount}</Typography>
        </Paper>
      ) : !open ? (
        <Paper ref={box} data-labpanel sx={{ ...shell, borderRadius: 5, px: 1.5, py: 0.5, display: 'flex', alignItems: 'center', gap: 1, cursor: 'grab' }} onMouseDown={startDrag}>
          <ScienceOutlinedIcon fontSize="small" color="warning" />
          <Typography variant="body2" sx={{ fontWeight: 600 }}>Lab: shelf</Typography>
          <Chip size="small" label={`${onCount}/${NOTES.length}`} color={onCount ? 'warning' : 'default'} />
          <Button size="small" onClick={() => setOpen(true)}>Open</Button>
        </Paper>
      ) : (
        <Paper ref={box} data-labpanel sx={{ ...shell, width: narrow ? 'auto' : 460, maxWidth: 'calc(100vw - 16px)', maxHeight: narrow ? 'calc(100dvh - 72px)' : 'calc(100dvh - 90px)', display: 'flex', flexDirection: 'column', borderRadius: 2 }}>
          <Stack direction="row" alignItems="center" spacing={1} onMouseDown={startDrag}
            sx={{ px: 1.25, py: 0.75, borderBottom: 1, borderColor: 'divider', cursor: 'grab', bgcolor: 'rgba(255,167,38,.08)' }}>
            <DragIndicatorIcon fontSize="small" sx={{ color: 'text.disabled' }} />
            <ScienceOutlinedIcon fontSize="small" color="warning" />
            <Typography variant="subtitle2" sx={{ flex: 1 }}>{INTRO.title}</Typography>
            <Chip size="small" label={`${onCount}/${NOTES.length}`} color={onCount ? 'warning' : 'default'} />
            <Tooltip title="Fold"><IconButton size="small" onClick={() => setOpen(false)}><RemoveIcon fontSize="small" /></IconButton></Tooltip>
          </Stack>

          <Box sx={{ px: 1.25, py: 1, borderBottom: 1, borderColor: 'divider' }}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
              <Typography variant="caption" sx={{ width: 52, color: 'text.secondary' }}>Screen</Typography>
              <ToggleButtonGroup size="small" exclusive value={screen} onChange={(_, v) => v && setScreen(v)}>
                {SCREENS.map(([s, label]) => <ToggleButton key={s} value={s} sx={tb}>{label}</ToggleButton>)}
              </ToggleButtonGroup>
            </Stack>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
              <Typography variant="caption" sx={{ width: 52, color: 'text.secondary' }}>Data</Typography>
              <ToggleButtonGroup size="small" exclusive value={data} onChange={(_, v) => v && setData(v)}>
                <Tooltip title={canMine ? 'your real likes and builds from the site, read only' : 'sign in on the site in this browser (localhost) – otherwise demo only'}>
                  <span><ToggleButton value="mine" disabled={!canMine} sx={tb}>My likes</ToggleButton></span>
                </Tooltip>
                <ToggleButton value="demo" sx={tb}>Demo</ToggleButton>
              </ToggleButtonGroup>
              <Box sx={{ flex: 1 }} />
              <Tooltip title="Erase this mode's bookmarks, notes, folders and ratings (demo – back to the start)">
                <Button size="small" color="inherit" onClick={onReset} sx={{ textTransform: 'none', fontSize: 12, color: 'text.secondary' }}>Reset sandbox</Button>
              </Tooltip>
            </Stack>
            <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap">
              <Button size="small" variant={onCount === 0 ? 'contained' : 'outlined'} color="inherit" onClick={() => preset([])} sx={{ textTransform: 'none' }}>As now</Button>
              <Tooltip title="only what works without a new collection">
                <Button size="small" variant={same(upTo(0)) ? 'contained' : 'outlined'} color="success" onClick={() => preset(upTo(0))} sx={{ textTransform: 'none' }}>No schema</Button>
              </Tooltip>
              <Tooltip title="no schema + a new library collection">
                <Button size="small" variant={same(upTo(1)) ? 'contained' : 'outlined'} color="info" onClick={() => preset(upTo(1))} sx={{ textTransform: 'none' }}>+ collection</Button>
              </Tooltip>
              <Button size="small" variant={onCount === NOTES.length ? 'contained' : 'outlined'} color="warning" onClick={() => preset(NOTES.map((n) => n.id))} sx={{ textTransform: 'none' }}>All new</Button>
            </Stack>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1, lineHeight: 1.35 }}>{INTRO.how}</Typography>
          </Box>

          <Box sx={{ overflow: 'auto', flex: 1, px: 0.5, py: 0.5 }}>
            {GROUPS.filter((g) => NOTES.some((n) => n.group === g)).map((g) => {
              const items = NOTES.filter((n) => n.group === g);
              const all = items.every((n) => flags.has(n.id));
              const some = items.some((n) => flags.has(n.id));
              return (
                <Box key={g} sx={{ mb: 0.5 }}>
                  <Stack direction="row" alignItems="center" sx={{ px: 0.5, pt: 0.5 }}>
                    <Checkbox size="small" checked={all} indeterminate={some && !all} sx={{ p: 0.5 }}
                      onChange={(e) => { const s = new Set(flags); items.forEach((n) => (e.target.checked ? s.add(n.id) : s.delete(n.id))); setFlags(s); }} />
                    <Typography variant="overline" sx={{ lineHeight: 1.6, color: 'warning.light' }}>{g}</Typography>
                  </Stack>
                  {items.map((n) => (
                    <Box key={n.id} onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)}
                      sx={{ px: 0.5, py: 0.25, borderRadius: 1, '&:hover': { bgcolor: 'action.hover' } }}>
                      <Stack direction="row" alignItems="flex-start">
                        <Checkbox size="small" checked={flags.has(n.id)} onChange={(e) => toggle(n.id, e.target.checked)} sx={{ p: 0.5, mt: -0.25 }} />
                        <Box sx={{ flex: 1, minWidth: 0, cursor: 'pointer' }} onClick={() => setExpanded((x) => (x === n.id ? null : n.id))}>
                          <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap>
                            <Typography variant="body2" sx={{ fontWeight: 600 }}>{n.title}</Typography>
                            {n.fix && <Tooltip title="a gap on the site now, not only 'better'"><Chip size="small" color="error" variant="outlined" label="gap" sx={{ height: 16, fontSize: 10 }} /></Tooltip>}
                            <Tooltip title={PHASE[n.phase][1]}><Chip size="small" color={PHASE_COLOR[n.phase]} variant="outlined" label={PHASE[n.phase][0]} sx={{ height: 16, fontSize: 10 }} /></Tooltip>
                            <Tooltip title="how much work to build it for real"><Chip size="small" variant="outlined" label={COST[n.cost]} sx={{ height: 16, fontSize: 10 }} /></Tooltip>
                          </Stack>
                          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.35 }}>{n.sum}</Typography>
                        </Box>
                        <IconButton size="small" onClick={() => setExpanded((x) => (x === n.id ? null : n.id))} sx={{ p: 0.25 }}>
                          <ExpandMoreIcon fontSize="small" sx={{ transform: expanded === n.id ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />
                        </IconButton>
                      </Stack>
                      {n.choice && flags.has(n.id) && (
                        <Box sx={{ pl: 4, pb: 0.5 }}>
                          <ToggleButtonGroup size="small" exclusive value={choices[n.choice.key]}
                            onChange={(_, v) => v && setChoices({ ...choices, [n.choice!.key]: v })}>
                            {n.choice.options.map(([v, label]) => <ToggleButton key={v} value={v} sx={{ ...tb, fontSize: 11, py: 0.1 }}>{label}</ToggleButton>)}
                          </ToggleButtonGroup>
                        </Box>
                      )}
                      <Collapse in={expanded === n.id} unmountOnExit>
                        <Box sx={{ pl: 4, pr: 1, pb: 1, pt: 0.5 }}>
                          <Typography variant="caption" sx={{ display: 'block', color: 'warning.light', fontWeight: 600 }}>What changes</Typography>
                          <Typography variant="body2" sx={{ mb: 0.75, fontSize: 13 }}>{n.what}</Typography>
                          <Typography variant="caption" sx={{ display: 'block', color: 'warning.light', fontWeight: 600 }}>Why</Typography>
                          <Typography variant="body2" sx={{ fontSize: 13 }}>{n.why}</Typography>
                          {n.aside && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75, fontStyle: 'italic' }}>{n.aside}</Typography>}
                        </Box>
                      </Collapse>
                    </Box>
                  ))}
                </Box>
              );
            })}
          </Box>

          <Box sx={{ px: 1.25, py: 0.75, borderTop: 1, borderColor: 'divider' }}>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.35 }}>{INTRO.sandbox}</Typography>
            <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mt: 0.5, lineHeight: 1.35 }}>{INTRO.plan}</Typography>
          </Box>
        </Paper>
      )}
    </>
  );
}
