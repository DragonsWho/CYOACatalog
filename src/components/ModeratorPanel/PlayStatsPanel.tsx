// /moderator/play-stats — anonymous play stats of hosted games (play_stats.go, collection
// play_sessions, collected by cheat_shim.js) + a test lab: the game with cheats unlocked. Gated by
// the play_stats permission. Lab sessions run in cheat mode, so the shim marks them cheated and the
// default (honest) report leaves them out.

import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  Container, Typography, Paper, Box, Button, CircularProgress, Alert, MenuItem, Select, Switch,
  FormControlLabel, ToggleButton, ToggleButtonGroup, Tabs, Tab, TextField, Tooltip, Table, TableBody,
  TableCell, TableHead, TableRow, Chip, Stack,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import { styled } from '@mui/material/styles';
import { AuthContext, authedFetch } from '../../pocketbase/pocketbase';
import GameIframeStage from '../Cheat/GameIframeStage';
import { withCheatFlag } from '../../utils/cheat';

interface PlayRow { play: string; sessions: number; seconds: number; last: string }
interface SectionRow { id: string; t: string; i: number; total: number; reach: number; avg: number }
interface CardRow { id: string; t: string; on: number; off: number; x: number; final: number }
interface PointRow { key: string; label: string; median: number; p25: number; p75: number; min: number; max: number }
interface Report {
  play: string;
  total: number;
  used: number;
  min_active: number;
  excluded: { short: number; cheated: number };
  time?: { median: number; p25: number; p75: number; mean: number; max: number; sum: number; hist: { label: string; n: number }[] };
  days?: { day: string; n: number }[];
  sections?: SectionRow[];
  cards?: CardRow[];
  avg_cards?: number;
  points?: PointRow[];
  repeats?: { n: number; cards: string[] }[];
  recent?: { created: string; active: number; cards: number; points: Record<string, number>; cheated: boolean; loaded: boolean }[];
  labels?: Record<string, string>;
}

const BAR = '#fc3447';
const MUTED = '#9a9a9a';
const LAB_KEY = 'playStatsLabUrl';

const Panel = styled(Paper)(({ theme }) => ({
  padding: theme.spacing(2.5),
  backgroundColor: '#2e2e2e',
  color: '#e0e0e0',
  borderRadius: 8,
}));

const fmtT = (sec: number): string => {
  const s = Math.round(sec || 0);
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
  if (s >= 60) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  return `${s}s`;
};
const pct = (a: number, b: number): string => (b ? `${Math.round((100 * a) / b)}%` : '–');
const fmtDate = (s: string): string => {
  const d = new Date(s.replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? s : d.toLocaleString();
};
const playUrl = (play: string): string => {
  const [sub, slug] = play.split('/');
  return `https://${sub}.cyoa.cafe/${slug}/`;
};

const Tile: React.FC<{ label: string; value: string; note?: string }> = ({ label, value, note }) => (
  <Panel sx={{ flex: '1 1 160px', p: 2 }}>
    <Typography variant="caption" sx={{ color: MUTED, textTransform: 'uppercase', letterSpacing: 0.5 }}>{label}</Typography>
    <Typography variant="h4" sx={{ fontWeight: 600, lineHeight: 1.2, mt: 0.5 }}>{value}</Typography>
    {note && <Typography variant="caption" sx={{ color: MUTED }}>{note}</Typography>}
  </Panel>
);

// Vertical bars with a value tooltip; one series → no legend, the panel title names it.
const Columns: React.FC<{ items: { label: string; n: number; tip: string }[]; height?: number }> = ({ items, height = 140 }) => {
  const max = Math.max(1, ...items.map((i) => i.n));
  return (
    <Box sx={{ display: 'flex', alignItems: 'flex-end', gap: '2px', height: height + 22, overflowX: 'auto' }}>
      {items.map((it) => (
        <Tooltip key={it.label} title={it.tip} placement="top" arrow>
          <Box sx={{ flex: '1 0 18px', display: 'flex', flexDirection: 'column', alignItems: 'center', height: '100%', justifyContent: 'flex-end', cursor: 'default' }}>
            <Box sx={{ width: '70%', minWidth: 8, height: Math.max(it.n ? 2 : 0, (it.n / max) * height), bgcolor: BAR, borderRadius: '4px 4px 0 0' }} />
            <Typography variant="caption" sx={{ color: MUTED, fontSize: 10, mt: 0.5, whiteSpace: 'nowrap' }}>{it.label}</Typography>
          </Box>
        </Tooltip>
      ))}
    </Box>
  );
};

// Horizontal share bar (0..1) with the number beside it in text ink.
const Meter: React.FC<{ value: number; text: string; tip?: string }> = ({ value, text, tip }) => (
  <Tooltip title={tip || ''} placement="top" arrow disableHoverListener={!tip}>
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 110 }}>
      <Box sx={{ flex: 1, height: 8, bgcolor: '#3a3a3a', borderRadius: 4, overflow: 'hidden' }}>
        <Box sx={{ width: `${Math.min(100, Math.max(0, value * 100))}%`, height: '100%', bgcolor: BAR, borderRadius: 4 }} />
      </Box>
      <Typography variant="body2" sx={{ width: 52, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{text}</Typography>
    </Box>
  </Tooltip>
);

type CardMetric = 'final' | 'on' | 'off' | 'x';
const CARD_METRICS: { key: CardMetric; label: string; hint: string }[] = [
  { key: 'final', label: 'In final builds', hint: 'Share of sessions that ended with the card selected' },
  { key: 'on', label: 'Picked', hint: 'Clicks that selected the card' },
  { key: 'off', label: 'Dropped', hint: 'Clicks that took the card back off' },
  { key: 'x', label: 'Refused', hint: 'Clicks the engine refused: locked, too expensive or forced' },
];

const cellSx = { color: '#e0e0e0', borderColor: '#3a3a3a', py: 0.75 };
const headSx = { ...cellSx, color: MUTED, fontSize: 12 };

const StatsView: React.FC<{ r: Report }> = ({ r }) => {
  const [metric, setMetric] = useState<CardMetric>('final');
  const [query, setQuery] = useState('');
  const n = r.used;
  const t = r.time;

  const cards = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (r.cards || [])
      .filter((c) => c[metric] > 0 && (!q || c.t.toLowerCase().includes(q)))
      .sort((a, b) => b[metric] - a[metric])
      .slice(0, 40);
  }, [r.cards, metric, query]);
  const cardMax = Math.max(1, ...cards.map((c) => c[metric]));

  if (!n || !t) {
    return (
      <Alert severity="info" sx={{ mt: 2 }}>
        No sessions in this view yet ({r.total} recorded; {r.excluded.short} shorter than {r.min_active}s,
        {' '}{r.excluded.cheated} with cheats or a loaded build).
      </Alert>
    );
  }

  return (
    <Stack spacing={2} sx={{ mt: 2 }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
        <Tile label="Sessions" value={String(n)} note={`${r.total} recorded · ${r.excluded.short} short · ${r.excluded.cheated} cheated`} />
        <Tile label="Median play time" value={fmtT(t.median)} note={`middle half ${fmtT(t.p25)} – ${fmtT(t.p75)}`} />
        <Tile label="Total play time" value={fmtT(t.sum)} note={`longest ${fmtT(t.max)}`} />
        <Tile label="Cards per build" value={(r.avg_cards || 0).toFixed(1)} note="average in the final build" />
      </Box>

      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
        <Panel sx={{ flex: '1 1 320px', minWidth: 0 }}>
          <Typography variant="subtitle1" sx={{ mb: 1 }}>Play time per session</Typography>
          <Columns items={t.hist.map((h) => ({ label: h.label, n: h.n, tip: `${h.label}: ${h.n} sessions (${pct(h.n, n)})` }))} />
        </Panel>
        <Panel sx={{ flex: '1 1 320px', minWidth: 0 }}>
          <Typography variant="subtitle1" sx={{ mb: 1 }}>Sessions per day (UTC)</Typography>
          <Columns items={(r.days || []).slice(-45).map((d) => ({ label: d.day.slice(5), n: d.n, tip: `${d.day}: ${d.n} sessions` }))} />
        </Panel>
      </Box>

      <Panel>
        <Typography variant="subtitle1">Sections, in game order</Typography>
        <Typography variant="caption" sx={{ color: MUTED }}>
          Reached = spent at least 5 s reading it. Time counts only while the tab is visible and the player is active.
        </Typography>
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small" sx={{ mt: 1 }}>
            <TableHead>
              <TableRow>
                <TableCell sx={headSx}>Section</TableCell>
                <TableCell sx={headSx}>Reached</TableCell>
                <TableCell sx={headSx} align="right">Avg time (reached)</TableCell>
                <TableCell sx={headSx} align="right">Total</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {(r.sections || []).map((s) => (
                <TableRow key={s.id}>
                  <TableCell sx={cellSx}>{s.t}</TableCell>
                  <TableCell sx={{ ...cellSx, width: '40%' }}>
                    <Meter value={s.reach / n} text={pct(s.reach, n)} tip={`${s.reach} of ${n} sessions`} />
                  </TableCell>
                  <TableCell sx={{ ...cellSx, fontVariantNumeric: 'tabular-nums' }} align="right">{fmtT(s.avg)}</TableCell>
                  <TableCell sx={{ ...cellSx, fontVariantNumeric: 'tabular-nums' }} align="right">{fmtT(s.total)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      </Panel>

      <Panel>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5, mb: 1 }}>
          <Typography variant="subtitle1" sx={{ mr: 'auto' }}>Cards</Typography>
          <TextField size="small" placeholder="Filter by title" value={query} onChange={(e) => setQuery(e.target.value)}
            sx={{ width: { xs: '100%', sm: 200 }, '& .MuiInputBase-root': { color: '#e0e0e0' } }} />
          <ToggleButtonGroup size="small" exclusive value={metric} sx={{ flexWrap: 'wrap' }} onChange={(_, v) => v && setMetric(v)}>
            {CARD_METRICS.map((m) => (
              <Tooltip key={m.key} title={m.hint} arrow>
                <ToggleButton value={m.key} sx={{ color: MUTED, '&.Mui-selected': { color: '#fff' } }}>{m.label}</ToggleButton>
              </Tooltip>
            ))}
          </ToggleButtonGroup>
        </Box>
        {cards.length === 0 && <Typography variant="body2" sx={{ color: MUTED }}>Nothing here yet.</Typography>}
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableBody>
              {cards.map((c) => (
                <TableRow key={c.id}>
                  <TableCell sx={{ ...cellSx, width: '40%' }}>
                    <Tooltip title={c.id} placement="top-start"><span>{c.t}</span></Tooltip>
                  </TableCell>
                  <TableCell sx={cellSx}>
                    <Meter
                      value={metric === 'final' ? c.final / n : c[metric] / cardMax}
                      text={metric === 'final' ? pct(c.final, n) : String(c[metric])}
                      tip={`in ${c.final} final builds · picked ${c.on} · dropped ${c.off} · refused ${c.x}`}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      </Panel>

      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
        {(r.points || []).length > 0 && (
          <Panel sx={{ flex: '1 1 320px', minWidth: 0 }}>
            <Typography variant="subtitle1">Points at the end</Typography>
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small" sx={{ mt: 1 }}>
                <TableHead>
                  <TableRow>
                    <TableCell sx={headSx}>Stat</TableCell>
                    <TableCell sx={headSx} align="right">Median</TableCell>
                    <TableCell sx={headSx} align="right">Middle half</TableCell>
                    <TableCell sx={headSx} align="right">Range</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {(r.points || []).map((p) => (
                    <TableRow key={p.key}>
                      <TableCell sx={cellSx}>{p.label}</TableCell>
                      <TableCell sx={cellSx} align="right">{p.median}</TableCell>
                      <TableCell sx={cellSx} align="right">{p.p25} … {p.p75}</TableCell>
                      <TableCell sx={cellSx} align="right">{p.min} … {p.max}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          </Panel>
        )}
        <Panel sx={{ flex: '1 1 320px', minWidth: 0 }}>
          <Typography variant="subtitle1">Identical builds</Typography>
          <Typography variant="caption" sx={{ color: MUTED }}>Exactly the same card set in two or more sessions.</Typography>
          {(r.repeats || []).length === 0 && <Typography variant="body2" sx={{ color: MUTED, mt: 1 }}>Every build so far is unique.</Typography>}
          {(r.repeats || []).map((b, i) => (
            <Box key={i} sx={{ mt: 1.5 }}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>×{b.n}</Typography>
              <Typography variant="body2" sx={{ color: '#cfcfcf' }}>{b.cards.join(' · ')}</Typography>
            </Box>
          ))}
        </Panel>
      </Box>

      <Panel>
        <Typography variant="subtitle1">Latest sessions</Typography>
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small" sx={{ mt: 1 }}>
            <TableHead>
              <TableRow>
                <TableCell sx={headSx}>Started</TableCell>
                <TableCell sx={headSx} align="right">Play time</TableCell>
                <TableCell sx={headSx} align="right">Cards</TableCell>
                <TableCell sx={headSx}>Points</TableCell>
                <TableCell sx={headSx} />
              </TableRow>
            </TableHead>
            <TableBody>
              {(r.recent || []).map((s, i) => (
                <TableRow key={i}>
                  <TableCell sx={cellSx}>{fmtDate(s.created)}</TableCell>
                  <TableCell sx={cellSx} align="right">{fmtT(s.active)}</TableCell>
                  <TableCell sx={cellSx} align="right">{s.cards}</TableCell>
                  <TableCell sx={{ ...cellSx, color: '#cfcfcf' }}>
                    {Object.entries(s.points).map(([k, v]) => `${r.labels?.[k] || k} ${v}`).join(' · ')}
                  </TableCell>
                  <TableCell sx={cellSx}>
                    {s.cheated && <Chip size="small" label="cheats" sx={{ mr: 0.5 }} />}
                    {s.loaded && <Chip size="small" label="loaded build" />}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      </Panel>
    </Stack>
  );
};

const LabView: React.FC<{ plays: PlayRow[] }> = ({ plays }) => {
  const [input, setInput] = useState<string>(() => {
    try { return localStorage.getItem(LAB_KEY) || ''; } catch { return ''; }
  });
  const [url, setUrl] = useState(input);
  const load = (u: string): void => {
    let v = u.trim();
    // A bare game URL gets a 301 to the slash form; keep the slash so the cheat flag is never at risk.
    try {
      const parsed = new URL(v);
      if (/^\/[^/.]+$/.test(parsed.pathname)) {
        parsed.pathname += '/';
        v = parsed.toString();
      }
    } catch { /* not a URL yet: keep as typed */ }
    setInput(v);
    setUrl(v);
    try { localStorage.setItem(LAB_KEY, v); } catch { /* storage off */ }
  };
  const src = useMemo(() => (url ? withCheatFlag(url) : ''), [url]);

  return (
    <Box sx={{ mt: 2 }}>
      <Stack direction="row" spacing={1} sx={{ mb: 1 }}>
        <TextField fullWidth size="small" placeholder="https://author.cyoa.cafe/game-slug/" value={input}
          onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load(input)}
          sx={{ '& .MuiInputBase-root': { color: '#e0e0e0' } }} />
        <Button variant="contained" onClick={() => load(input)}>Load</Button>
      </Stack>
      {plays.length > 0 && (
        <Stack direction="row" spacing={1} sx={{ mb: 1, flexWrap: 'wrap' }}>
          {plays.map((p) => (
            <Chip key={p.play} label={p.play.split('/')[1]} onClick={() => load(playUrl(p.play))} sx={{ mb: 0.5 }} />
          ))}
        </Stack>
      )}
      <Typography variant="caption" sx={{ color: MUTED }}>
        Cheats are unlocked here without a saved build (die button, bottom left of the game). Sessions played
        here count as cheated, so the honest report ignores them.
      </Typography>
      <Box sx={{ height: '78vh', mt: 1, border: '1px solid #333' }}>
        {src
          ? <GameIframeStage key={src} src={src} title="Play stats lab" unlockCheats />
          : <Box sx={{ p: 4, color: MUTED }}>Paste a hosted game URL and press Load.</Box>}
      </Box>
    </Box>
  );
};

const PlayStatsPanel: React.FC = () => {
  const { signedIn, isModerator } = useContext(AuthContext);
  const [tab, setTab] = useState<'stats' | 'lab'>('stats');
  const [plays, setPlays] = useState<PlayRow[]>([]);
  const [play, setPlay] = useState('');
  const [days, setDays] = useState(0);
  const [withCheated, setWithCheated] = useState(false);
  const [withShort, setWithShort] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [setupNote, setSetupNote] = useState<string | null>(null);

  const loadPlays = useCallback(async () => {
    try {
      const res = await authedFetch('/api/custom/mod/play-stats');
      if (!res.ok) throw new Error(`Failed to load games (${res.status})`);
      const body = await res.json();
      const rows: PlayRow[] = Array.isArray(body.plays) ? body.plays : [];
      setPlays(rows);
      setSetupNote(body.error || null);
      setPlay((cur) => cur || rows[0]?.play || '');
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load games');
    }
  }, []);

  const loadReport = useCallback(async () => {
    if (!play) return;
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({ play, days: String(days), min: withShort ? '0' : '30', cheated: withCheated ? '1' : '' });
      const res = await authedFetch(`/api/custom/mod/play-stats/report?${q}`);
      if (!res.ok) throw new Error(`Failed to load the report (${res.status})`);
      setReport(await res.json());
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load the report');
    } finally {
      setLoading(false);
    }
  }, [play, days, withCheated, withShort]);

  useEffect(() => {
    if (signedIn && isModerator) void loadPlays();
  }, [signedIn, isModerator, loadPlays]);
  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  if (!signedIn || !isModerator) return null;

  return (
    <Container maxWidth="lg" sx={{ py: 3 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
        <Typography variant="h5" sx={{ mr: 'auto' }}>Play stats</Typography>
        <Tabs value={tab} onChange={(_, v) => setTab(v)} textColor="inherit" TabIndicatorProps={{ style: { background: BAR } }}>
          <Tab value="stats" label="Stats" />
          <Tab value="lab" label="Test lab" />
        </Tabs>
      </Box>

      {setupNote && <Alert severity="warning" sx={{ mt: 2 }}>{setupNote}</Alert>}
      {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}

      {tab === 'stats' && (
        <>
          <Panel sx={{ mt: 2, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 2, py: 1.5 }}>
            <Select size="small" value={play} displayEmpty onChange={(e) => setPlay(e.target.value)}
              sx={{ minWidth: 0, width: { xs: '100%', sm: 'auto' }, color: '#e0e0e0' }}>
              {plays.length === 0 && <MenuItem value="">No sessions recorded yet</MenuItem>}
              {plays.map((p) => (
                <MenuItem key={p.play} value={p.play}>{p.play} · {p.sessions} sessions</MenuItem>
              ))}
            </Select>
            <ToggleButtonGroup size="small" exclusive value={days} sx={{ flexWrap: 'wrap' }} onChange={(_, v) => v !== null && setDays(v)}>
              {[[7, '7 days'], [30, '30 days'], [0, 'All time']].map(([v, l]) => (
                <ToggleButton key={v} value={v} sx={{ color: MUTED, '&.Mui-selected': { color: '#fff' } }}>{l}</ToggleButton>
              ))}
            </ToggleButtonGroup>
            <FormControlLabel control={<Switch checked={withCheated} onChange={(e) => setWithCheated(e.target.checked)} />}
              label="Include cheats & loaded builds" />
            <FormControlLabel control={<Switch checked={withShort} onChange={(e) => setWithShort(e.target.checked)} />}
              label="Include sessions under 30 s" />
            <Button onClick={() => { void loadPlays(); void loadReport(); }} disabled={loading} sx={{ color: '#e0e0e0', ml: 'auto' }}
              startIcon={loading ? <CircularProgress size={16} color="inherit" /> : <RefreshIcon />}>
              Refresh
            </Button>
          </Panel>
          {report && report.play === play && <StatsView r={report} />}
        </>
      )}
      {tab === 'lab' && <LabView plays={plays} />}
    </Container>
  );
};

export default PlayStatsPanel;
