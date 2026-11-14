// /game-lab/<id> (dev only): the real game page (GameDetails) with the beta notebook, the static viewer v2 bundle and
// the lab's switches. Bundles come from the local folder when started with ./lab (STATIC_BUNDLE_DIR).

import { useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Box, Button, ButtonBase, Checkbox, Chip, Collapse, MenuItem, Paper, Select, Stack, Typography } from '@mui/material';
import GameDetails from '../CyoaPage/GameDetails';
import { GameLabContext, GlFlag } from './flags';
import { GL_GAMES, GL_GROUPS, GL_INTRO, GL_NOTES, GL_TXT } from './notes';
import type { FilterMode } from '../../types';

const LS = 'gl.flags';
const ALL = GL_NOTES.map((n) => n.id);

const DEFAULT_ON = GL_NOTES.filter((n) => !n.off).map((n) => n.id);
// flags the viewer has seen (saved with the set): a newer flag gets its default, not "off"
const LS_KNOWN = 'gl.known';
const BEFORE_KNOWN: GlFlag[] = ALL.filter((f) => f !== 'edgeArc'); // what existed before gl.known was kept

function load(): Set<GlFlag> {
  try {
    const v = localStorage.getItem(LS);
    if (v) {
      const k = localStorage.getItem(LS_KNOWN);
      const known = k ? (JSON.parse(k) as GlFlag[]) : BEFORE_KNOWN;
      const on = (JSON.parse(v) as GlFlag[]).filter((f) => ALL.includes(f));
      return new Set([...on, ...DEFAULT_ON.filter((f) => !known.includes(f))]);
    }
  } catch { /* private mode */ }
  return new Set(DEFAULT_ON);
}

export default function GameLab({ filterMode }: { filterMode: FilterMode }) {
  const { id } = useParams<{ id: string }>();
  const [flags, setFlags] = useState<Set<GlFlag>>(load);
  useEffect(() => { try { localStorage.setItem(LS, JSON.stringify([...flags])); localStorage.setItem(LS_KNOWN, JSON.stringify(ALL)); } catch { /* private mode */ } }, [flags]);
  const ctx = useMemo<ReadonlySet<GlFlag>>(() => new Set(flags), [flags]);
  if (!id) return <Navigate to={`/game-lab/${GL_GAMES[0].id}`} replace />;
  return (
    <GameLabContext.Provider value={ctx}>
      <GameDetails key={id} filterMode={filterMode} />
      <LabPanel flags={flags} setFlags={setFlags} current={id} />
    </GameLabContext.Provider>
  );
}

function LabPanel({ flags, setFlags, current }: { flags: Set<GlFlag>; setFlags: (f: Set<GlFlag>) => void; current: string }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('gl.open') === '1'; } catch { return false; } });
  const [why, setWhy] = useState<GlFlag | null>(null);
  useEffect(() => { try { localStorage.setItem('gl.open', open ? '1' : '0'); } catch { /* private mode */ } }, [open]);
  const toggle = (f: GlFlag) => { const n = new Set(flags); if (n.has(f)) n.delete(f); else n.add(f); setFlags(n); };
  const on = ALL.filter((f) => flags.has(f)).length;
  return (
    <Paper elevation={8} sx={{ position: 'fixed', top: { xs: 60, md: 'auto' }, left: { xs: 8, md: 'auto' }, right: { xs: 'auto', md: 22 }, bottom: { xs: 'auto', md: 8 }, zIndex: 1400, width: open ? 340 : 'auto', maxWidth: 'calc(100vw - 16px)', maxHeight: '72vh', overflowY: 'auto', borderRadius: 2, border: '1px solid rgba(255,167,38,.5)' }}>
      {/* collapsed: just the counter (author 06.11: the title covered the page's own buttons) */}
      <ButtonBase onClick={() => setOpen(!open)} sx={{ width: '100%', justifyContent: 'space-between', px: open ? 1.25 : 0.5, py: open ? 0.75 : 0.5, gap: 1 }}>
        {open && <Typography sx={{ fontWeight: 700, fontSize: 14 }}>{GL_TXT.lab} /game-lab</Typography>}
        <Chip size="small" label={`${on}/${ALL.length}`} color={on ? 'warning' : 'default'} />
      </ButtonBase>
      <Collapse in={open} unmountOnExit>
        <Box sx={{ px: 1.25, pb: 1.25 }}>
          <Typography sx={{ fontSize: 12, opacity: 0.75, mb: 1 }}>{GL_INTRO}</Typography>
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 1 }}>
            <Typography sx={{ fontSize: 12.5 }}>{GL_TXT.game}</Typography>
            <Select size="small" value={GL_GAMES.some((g) => g.id === current) ? current : ''} displayEmpty onChange={(e) => navigate(`/game-lab/${e.target.value}`)} sx={{ flex: 1, fontSize: 13 }} MenuProps={{ disableScrollLock: true }}>
              {!GL_GAMES.some((g) => g.id === current) && <MenuItem value="">{current}</MenuItem>}
              {GL_GAMES.map((g) => <MenuItem key={g.id} value={g.id}>{g.title} – {g.note}</MenuItem>)}
            </Select>
          </Stack>
          <Stack direction="row" spacing={0.75} sx={{ mb: 1 }}>
            <Button size="small" variant={on === 0 ? 'contained' : 'outlined'} color="inherit" onClick={() => setFlags(new Set())}>{GL_TXT.now}</Button>
            <Button size="small" variant={on === ALL.length ? 'contained' : 'outlined'} color="warning" onClick={() => setFlags(new Set(ALL))}>{GL_TXT.all}</Button>
          </Stack>
          {GL_GROUPS.map((g) => (
            <Box key={g} sx={{ mb: 0.75 }}>
              <Typography sx={{ fontSize: 11.5, fontWeight: 700, opacity: 0.6, textTransform: 'uppercase', letterSpacing: 0.4 }}>{g}</Typography>
              {GL_NOTES.filter((n) => n.group === g).map((n) => (
                <Box key={n.id}>
                  <Stack direction="row" alignItems="center" sx={{ cursor: 'pointer' }} onClick={() => setWhy(why === n.id ? null : n.id)}>
                    <Checkbox size="small" checked={flags.has(n.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggle(n.id)} sx={{ p: 0.5 }} />
                    <Typography sx={{ fontSize: 13.5, flex: 1 }}>{n.title}</Typography>
                    <Typography sx={{ fontSize: 11, opacity: 0.45 }}>{n.id}</Typography>
                  </Stack>
                  <Collapse in={why === n.id}>
                    <Typography sx={{ fontSize: 12.5, pl: 4, pb: 0.5 }}>{n.what}</Typography>
                    <Typography sx={{ fontSize: 12, pl: 4, pb: 0.75, opacity: 0.7 }}><b>{GL_TXT.why}:</b> {n.why}</Typography>
                  </Collapse>
                </Box>
              ))}
            </Box>
          ))}
        </Box>
      </Collapse>
    </Paper>
  );
}
