// Games with waiting markup edits, for the agent desks: find one by its name or slug, sort by waiting edits or by
// likes (the most liked games first – the owner's priority), or open any game by its key, slug or link.
// Titles, likes, the rating and the viewer's own work come with the list (/api/custom/markup/games), no manifest per row.
// The cloud agent clicks by what it saw: rows never move under it – Open is off until the list is in and has settled,
// the order is total (ties by title, then key), and the sort, the SFW switch and the page stay put across visits.

import { useEffect, useMemo, useState } from 'react';
import { Box, Typography } from '@mui/material';
import { GameWait, fetchGames } from '../Markup/sync';
import { Btn, DIM, Fld, OK, Seg, Tag } from '../Markup/ui';

type Sort = 'edits' | 'likes' | 'people';
const PAGE = 50;
const SETTLE_MS = 400; // Open turns on this long after the list is drawn
const PREFS_KEY = 'mk.picker';
const Q_KEY = 'mk.picker.q';

interface Prefs { sort: Sort; sfw: boolean; page: number; by?: string; onlyBy?: boolean } // by: whose work is marked
const readPrefs = (): Prefs => {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>;
    return { sort: p.sort === 'edits' || p.sort === 'people' ? p.sort : 'likes', sfw: !!p.sfw, page: Number.isInteger(p.page) && (p.page ?? 0) >= 0 ? p.page! : 0, by: typeof p.by === 'string' ? p.by : '', onlyBy: !!p.onlyBy };
  } catch { return { sort: 'likes', sfw: false, page: 0 }; }
};

// the count a desk's sheet shows: an action (a package such as "frame moved ×9") is one; older servers: rows
const waitingOf = (g: GameWait) => g.items ?? g.edits;

export default function MarkupGamePicker({ onOpen, intro }: { onOpen: (key: string) => void; intro: string }) {
  const [games, setGames] = useState<GameWait[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  // the search survives "Back to the games" (this tab only); the sort, the SFW switch and the page – the browser
  const [q, setQraw] = useState(() => { try { return sessionStorage.getItem(Q_KEY) ?? ''; } catch { return ''; } });
  const setQ = (v: string) => { setQraw(v); try { sessionStorage.setItem(Q_KEY, v); } catch { /* private mode */ } };
  const [prefs, setPrefs] = useState<Prefs>(readPrefs);
  const set = (p: Partial<Prefs>) => setPrefs((x) => {
    const n = { ...x, ...p };
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(n)); } catch { /* private mode */ }
    return n;
  });
  const [byText, setByText] = useState(prefs.by ?? '');
  useEffect(() => { setGames(null); setReady(false); void fetchGames(prefs.by ?? '').then((g) => { setFailed(!g); setGames(g ?? []); }); }, [prefs.by]);
  useEffect(() => {
    if (games === null) return;
    const t = window.setTimeout(() => setReady(true), SETTLE_MS);
    return () => window.clearTimeout(t);
  }, [games]);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    const by = (g: GameWait) => (prefs.sort === 'likes' ? g.likes ?? 0 : prefs.sort === 'people' ? g.people : waitingOf(g));
    return (games ?? [])
      .filter((g) => (!prefs.sfw || g.nsfw === false) && (!prefs.onlyBy || !!g.mine) && (!t || `${g.title ?? ''} ${g.slug ?? ''} ${g.game}`.toLowerCase().includes(t)))
      .sort((a, b) => by(b) - by(a) || waitingOf(b) - waitingOf(a) || (a.title ?? '').localeCompare(b.title ?? '') || a.game.localeCompare(b.game));
  }, [games, q, prefs.sort, prefs.sfw, prefs.onlyBy]);
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const page = Math.min(prefs.page, pages - 1);
  const shown = list.slice(page * PAGE, page * PAGE + PAGE);
  const open = () => { if (q.trim()) onOpen(q.trim()); };
  const nsfwHidden = prefs.sfw ? (games ?? []).filter((g) => g.nsfw !== false).length : 0;
  const pager = pages > 1 && (
    <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center', my: 0.5 }}>
      <Btn small off={!ready || page === 0} onClick={() => set({ page: page - 1 })}>‹ Prev</Btn>
      <Typography sx={{ fontSize: 12.5, color: DIM }}>page {page + 1} of {pages}</Typography>
      <Btn small off={!ready || page >= pages - 1} onClick={() => set({ page: page + 1 })}>Next ›</Btn>
    </Box>
  );
  return (
    <Box>
      <Typography sx={{ mb: 1 }}>{intro}</Typography>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 1, flexWrap: 'wrap', maxWidth: 900 }}>
        <Fld value={q} onChange={(v) => { setQ(v); set({ page: 0 }); }} onEnter={open} label="Find a game" placeholder="Find by name, or paste a game's link, slug or key" />
        <Btn kind="primary" off={!q.trim()} onClick={open}>Open this game</Btn>
        <Seg<Sort> small value={prefs.sort} onChange={(v) => set({ sort: v, page: 0 })} options={[['likes', 'Most liked'], ['edits', 'Most edits'], ['people', 'Most players']]} />
        <Btn small on={prefs.sfw} onClick={() => set({ sfw: !prefs.sfw, page: 0 })} label="Only games rated SFW (a game without tags counts as NSFW)">Only SFW</Btn>
      </Box>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 1, flexWrap: 'wrap', maxWidth: 900 }}>
        <Fld value={byText} onChange={setByText} onEnter={() => set({ by: byText.trim(), page: 0 })} w={200} label="Work of" placeholder="Work of: a username (empty = yours)" />
        <Btn small onClick={() => set({ by: byText.trim(), page: 0 })}>Show their work</Btn>
        <Btn small on={!!prefs.onlyBy} onClick={() => set({ onlyBy: !prefs.onlyBy, page: 0 })} label="Only the games with that account's decisions or edits">Only worked on</Btn>
      </Box>
      {games === null ? <Typography sx={{ color: DIM }}>Loading…</Typography> : failed ? <Typography sx={{ color: DIM }}>The list did not load – reload the page.</Typography> : (
        <>
          <Typography sx={{ fontSize: 12.5, color: DIM, mb: 0.5 }}>
            {list.length ? `${page * PAGE + 1}–${page * PAGE + shown.length} of ${list.length}` : '0 of 0'} games with waiting edits
            {list.length !== games.length ? ` (${games.length} in all${nsfwHidden ? `, ${nsfwHidden} NSFW hidden` : ''})` : ''}.
            {' '}“Open this game” also opens a game with no waiting edits (by its link, slug or key).
          </Typography>
          {pager}
          {shown.map((g) => (
            <Box key={g.game} data-game={g.game} sx={{ display: 'flex', gap: 1, alignItems: 'center', py: 0.35, minHeight: 30 }}>
              <Btn small off={!ready} onClick={() => onOpen(g.game)} label={`Open ${g.title || g.game}`}>Open</Btn>
              <Typography sx={{ fontSize: 14, minWidth: 0 }}>
                {g.title || g.game} – ♥ {g.likes ?? 0} · {waitingOf(g)} waiting by {g.people} {g.people === 1 ? 'player' : 'players'}
                {g.nsfw ? ' · NSFW' : ''}
              </Typography>
              {!!g.mine && <Tag color={OK}>{`worked on by ${prefs.by || 'you'}: ${g.mine}`}</Tag>}
            </Box>
          ))}
          {pager}
        </>
      )}
    </Box>
  );
}
