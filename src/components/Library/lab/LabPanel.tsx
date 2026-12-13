// Floating control panel of the library lab: screen, data, presets, one checkbox per change with its
// notes (notes.ts), variant switches.

import { useEffect, useRef, useState } from 'react';
import {
  Box, Button, Checkbox, Chip, Collapse, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Paper, Stack,
  ToggleButton, ToggleButtonGroup, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import ScienceOutlinedIcon from '@mui/icons-material/ScienceOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import RemoveIcon from '@mui/icons-material/Remove';
import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import type { LibChoices, LibFlag } from './flags';
import type { Screen } from './store';
import { INTRO, LabNote, NOTES as BASE_NOTES, PHASE, REVIEW_GROUPS, ROUND_GROUPS } from './notes';

// Optional local translation of the notes (notes-ru.local, ignored by git as *.local): a JSON file with
// { labels, groups, notes: { [flag]: { title, sum, what, why, aside } } }. Missing file or key – English.
type Tr = {
  labels?: { what?: string; why?: string };
  groups?: Record<string, string>;
  notes?: Record<string, Partial<Pick<LabNote, 'title' | 'sum' | 'what' | 'why' | 'aside'>>>;
};
const TR: Tr = (() => {
  const raw = Object.values(import.meta.glob('./notes-ru.local', { eager: true, query: '?raw', import: 'default' }))[0];
  try { return typeof raw === 'string' ? JSON.parse(raw) as Tr : {}; } catch { return {}; }
})();
const NOTES: LabNote[] = BASE_NOTES.map((n) => ({ ...n, ...TR.notes?.[n.id] }));
const groupName = (g: string) => TR.groups?.[g] ?? g;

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
const round = NOTES.filter((n) => ROUND_GROUPS.includes(n.group)).map((n) => n.id);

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
  const [open, setOpen] = useState(() => read(LS_OPEN, !flags.has('reviewPanel')));
  const [pos, setPos] = useState(() => read(LS_POS, { left: 16, bottom: 16 }));
  const [expanded, setExpanded] = useState<LibFlag | null>(null);
  const [hover, setHover] = useState<LibFlag | null>(null);
  const [drag, setDrag] = useState<{ x: number; y: number; left: number; bottom: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const narrow = useMediaQuery('(max-width: 899.95px)');
  const compact = flags.has('reviewPanel');
  const short = useMediaQuery('(max-height: 700px)');
  const scroll = short || narrow;
  const [confirm, setConfirm] = useState(false);

  useEffect(() => { write(LS_OPEN, open); if (!open) setHover(null); }, [open]);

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
    const r = box.current?.getBoundingClientRect();
    setDrag({ x: e.clientX, y: e.clientY, left: r?.left ?? pos.left, bottom: r ? window.innerHeight - r.bottom : pos.bottom });
  };

  const toggle = (ids: LibFlag[], on: boolean) => {
    const s = new Set(flags);
    ids.forEach((id) => { if (on) s.add(id); else s.delete(id); });
    setFlags(s);
  };
  const preset = (ids: LibFlag[]) => setFlags(new Set(ids));
  const upTo = (p: number) => NOTES.filter((n) => n.phase <= p).map((n) => n.id);
  const same = (ids: LibFlag[]) => ids.length === flags.size && ids.every((i) => flags.has(i));
  const onCount = NOTES.filter((n) => flags.has(n.id)).length;
  const roundCount = round.filter((id) => flags.has(id)).length;

  const shell = {
    position: 'fixed', zIndex: 1250, boxShadow: '0 8px 32px rgba(0,0,0,.6)', border: 1, borderColor: 'warning.dark',
    ...(narrow ? { left: 8, right: 8, bottom: 8 } : compact ? {
      left: `clamp(0px, ${pos.left}px, calc(100vw - ${open ? 460 : 260}px))`,
      bottom: `clamp(0px, ${pos.bottom}px, calc(100dvh - ${open ? 'min(720px, 100dvh - 90px)' : '52px'}))`,
    } : { left: pos.left, bottom: pos.bottom }),
  } as const;
  const tb = { py: 0.25, px: 0.9, textTransform: 'none', fontSize: 12 } as const;

  return (
    <>
      {drag && <Box sx={{ position: 'fixed', inset: 0, zIndex: 1260, cursor: 'grabbing' }} />}
      {!open && narrow ? (
        <Paper ref={box} data-labpanel onClick={() => setOpen(true)} aria-label="UI lab" role="button" tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(true); } }}
          sx={{
            position: 'fixed', left: 0, ...(compact ? { bottom: 'max(12px, env(safe-area-inset-bottom))' } : { top: '42%' }),
            zIndex: 1250, borderRadius: '0 10px 10px 0', border: 1, borderLeft: 0, borderColor: 'warning.dark',
            boxShadow: '0 4px 16px rgba(0,0,0,.6)', px: 0.5, py: 0.75, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.25, cursor: 'pointer',
          }}>
          <ScienceOutlinedIcon fontSize="small" color="warning" />
            <Typography sx={{ fontSize: 10, fontWeight: 700, lineHeight: 1 }}>{compact ? 'Lab' : onCount}</Typography>
        </Paper>
      ) : !open ? (
        <Paper ref={box} data-labpanel sx={{ ...shell, borderRadius: 5, px: 1.5, py: 0.5, display: 'flex', alignItems: 'center', gap: 1, cursor: 'grab' }} onMouseDown={startDrag}>
          <ScienceOutlinedIcon fontSize="small" color="warning" />
          <Typography variant="body2" sx={{ fontWeight: 600 }}>Lab: shelf</Typography>
          <Chip size="small" label={`${onCount}/${NOTES.length}`} color={onCount ? 'warning' : 'default'} />
          <Button size="small" onClick={() => setOpen(true)}>Open</Button>
        </Paper>
      ) : (
        <Paper ref={box} data-labpanel sx={{ ...shell, width: narrow ? 'auto' : 460, maxWidth: 'calc(100vw - 16px)', maxHeight: narrow ? 'calc(100dvh - 72px)' : compact ? 'min(720px, 100dvh - 90px)' : 'calc(100dvh - 90px)', display: 'flex', flexDirection: 'column', borderRadius: 2 }}>
          <Stack direction="row" alignItems="center" spacing={1} onMouseDown={startDrag}
            sx={{ px: 1.25, py: 0.75, borderBottom: 1, borderColor: 'divider', cursor: 'grab', bgcolor: 'rgba(255,167,38,.08)' }}>
            <DragIndicatorIcon fontSize="small" sx={{ color: 'text.disabled' }} />
            <ScienceOutlinedIcon fontSize="small" color="warning" />
            <Typography variant="subtitle2" sx={{ flex: 1 }}>{INTRO.title}</Typography>
            <Chip size="small" label={`${onCount}/${NOTES.length}`} color={onCount ? 'warning' : 'default'} />
            <Tooltip title="Fold"><IconButton size="small" onClick={() => setOpen(false)}><RemoveIcon fontSize="small" /></IconButton></Tooltip>
          </Stack>

          <Box sx={scroll ? { overflow: 'auto', overscrollBehavior: 'contain' } : { display: 'contents' }}>
          <Box sx={{ px: 1.25, py: 1, borderBottom: 1, borderColor: 'divider' }}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
              <Typography variant="caption" sx={{ width: 52, color: 'text.secondary' }}>Screen</Typography>
              <ToggleButtonGroup size="small" exclusive value={screen} onChange={(_, v) => v && setScreen(v)}>
                {SCREENS.map(([s, label]) => <ToggleButton key={s} value={s} sx={tb}>{label}</ToggleButton>)}
              </ToggleButtonGroup>
            </Stack>
            <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mb: 1 }}>
              <Typography variant="caption" sx={{ width: 52, color: 'text.secondary' }}>Data</Typography>
              <ToggleButtonGroup size="small" exclusive value={data} onChange={(_, v) => v && setData(v)}>
                <Tooltip title={canMine ? 'your real likes and builds from the site, read only' : 'sign in on the site in this browser (localhost) – otherwise demo only'}>
                  <span><ToggleButton value="mine" disabled={!canMine} sx={tb}>My likes</ToggleButton></span>
                </Tooltip>
                <ToggleButton value="demo" sx={tb}>Demo</ToggleButton>
              </ToggleButtonGroup>
              <Box sx={{ flex: 1 }} />
              <Tooltip title="Erase this mode's bookmarks, notes, folders and ratings (demo – back to the start)">
                <Button size="small" color="inherit" onClick={() => compact ? setConfirm(true) : onReset()} sx={{ textTransform: 'none', fontSize: 12, color: 'text.secondary' }}>Reset sandbox</Button>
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
            <Stack direction="row" alignItems="center" gap={1} sx={{ mt: 1 }}>
              <Stack component="label" direction="row" alignItems="center" sx={{ cursor: 'pointer', flexShrink: 0, fontSize: 13, fontWeight: 600 }}>
                <Checkbox size="small" inputProps={{ 'aria-label': 'Round 8' }} sx={{ p: 0.5 }} checked={roundCount === round.length}
                  indeterminate={roundCount > 0 && roundCount < round.length} onChange={(e) => toggle(round, e.target.checked)} />
                Round 8 · {roundCount}/{round.length}
              </Stack>
              <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.35 }}>
                {compact ? 'Compare this round in one click. Open a title to see what changed and why.' : INTRO.how}
              </Typography>
            </Stack>
          </Box>

          <Box sx={{ overflow: scroll ? 'visible' : 'auto', overscrollBehavior: 'contain', flex: 1, px: 0.5, py: 0.5 }}>
            {REVIEW_GROUPS.filter((g) => NOTES.some((n) => n.group === g)).map((g) => {
              const items = NOTES.filter((n) => n.group === g);
              const all = items.every((n) => flags.has(n.id));
              const some = items.some((n) => flags.has(n.id));
              return (
                <Box key={g} sx={{ mb: 0.5 }}>
                  <Stack direction="row" alignItems="center" sx={{ px: 0.5, pt: 0.5 }}>
                    <Checkbox size="small" inputProps={{ 'aria-label': g }} checked={all} indeterminate={some && !all} sx={{ p: 0.5 }}
                      onChange={(e) => toggle(items.map((n) => n.id), e.target.checked)} />
                    <Typography variant="overline" sx={{ lineHeight: 1.6, color: 'warning.light' }}>{groupName(g)}</Typography>
                  </Stack>
                  {items.map((n) => (
                    <Box key={n.id} data-switch={n.id} onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)}
                      sx={{ px: 0.5, py: 0.25, borderRadius: 1, '&:hover': { bgcolor: 'action.hover' } }}>
                      <Stack direction="row" alignItems="flex-start">
                        <Checkbox size="small" inputProps={{ 'aria-label': n.title }} checked={flags.has(n.id)} onChange={(e) => toggle([n.id], e.target.checked)} sx={{ p: 0.5, mt: -0.25 }} />
                        <Box sx={{ flex: 1, minWidth: 0, cursor: 'pointer' }} onClick={() => setExpanded((x) => (x === n.id ? null : n.id))}>
                          <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap>
                            <Typography variant="body2" sx={{ fontWeight: 600 }}>{n.title}</Typography>
                            {n.fix && <Tooltip title="a gap on the site now, not only 'better'"><Chip size="small" color="error" variant="outlined" label="gap" sx={{ height: 16, fontSize: 10 }} /></Tooltip>}
                            <Tooltip title={PHASE[n.phase][1]}><Chip size="small" color={PHASE_COLOR[n.phase]} variant="outlined" label={PHASE[n.phase][0]} sx={{ height: 16, fontSize: 10 }} /></Tooltip>
                            <Tooltip title="how much work to build it for real"><Chip size="small" variant="outlined" label={COST[n.cost]} sx={{ height: 16, fontSize: 10 }} /></Tooltip>
                          </Stack>
                          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.35 }}>{n.sum}</Typography>
                        </Box>
                        <IconButton size="small" aria-expanded={expanded === n.id} aria-label={`Details for ${n.title}`} onClick={() => setExpanded((x) => (x === n.id ? null : n.id))} sx={{ p: 0.25 }}>
                          <ExpandMoreIcon fontSize="small" sx={{ transform: expanded === n.id ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />
                        </IconButton>
                      </Stack>
                      {n.choice && flags.has(n.id) && (
                        <Box sx={{ pl: 4, pb: 0.5 }}>
                          <ToggleButtonGroup size="small" sx={{ flexWrap: 'wrap' }} exclusive value={choices[n.choice.key]}
                            onChange={(_, v) => v && setChoices({ ...choices, [n.choice!.key]: v })}>
                            {n.choice.options.map(([v, label]) => <ToggleButton key={v} value={v} sx={{ ...tb, fontSize: 11, py: 0.1 }}>{label}</ToggleButton>)}
                          </ToggleButtonGroup>
                        </Box>
                      )}
                      <Collapse in={expanded === n.id} unmountOnExit>
                        <Box sx={{ pl: 4, pr: 1, pb: 1, pt: 0.5 }}>
                          <Typography variant="caption" sx={{ display: 'block', color: 'warning.light', fontWeight: 600 }}>{TR.labels?.what ?? 'What changes'}</Typography>
                          <Typography variant="body2" sx={{ mb: 0.75, fontSize: 13 }}>{n.what}</Typography>
                          <Typography variant="caption" sx={{ display: 'block', color: 'warning.light', fontWeight: 600 }}>{TR.labels?.why ?? 'Why'}</Typography>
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
            {!compact && <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mt: 0.5, lineHeight: 1.35 }}>{INTRO.plan}</Typography>}
          </Box>
          </Box>
        </Paper>
      )}
      {confirm && <Dialog open onClose={() => setConfirm(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Reset {data === 'mine' ? 'My likes' : 'Demo'}?</DialogTitle>
        <DialogContent>This clears the sandbox changes for this mode, including notes, folders, ratings and saved views. Your account stays unchanged.</DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(false)}>Cancel</Button>
          <Button color="error" onClick={() => { setConfirm(false); onReset(); }}>Reset sandbox</Button>
        </DialogActions>
      </Dialog>}
    </>
  );
}
