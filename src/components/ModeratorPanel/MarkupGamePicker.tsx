// Games with waiting markup edits, for the agent desks: find one by its name or slug, sort by waiting edits or by
// likes (the most liked games first – the owner's priority), or open any game by its key, slug or link.
// Titles and likes come with the list (/api/custom/markup/games), no manifest per row.

import { useEffect, useMemo, useState } from 'react';
import { Box, Typography } from '@mui/material';
import { GameWait, fetchGames } from '../Markup/sync';
import { Btn, DIM, Fld, Seg } from '../Markup/ui';

type Sort = 'edits' | 'likes' | 'people';
const SHOWN = 80;

export default function MarkupGamePicker({ onOpen, intro }: { onOpen: (key: string) => void; intro: string }) {
  const [games, setGames] = useState<GameWait[] | null>(null);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('likes');
  useEffect(() => { void fetchGames().then((g) => setGames(g ?? [])); }, []);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    const list = (games ?? []).filter((g) => !t || `${g.title ?? ''} ${g.slug ?? ''} ${g.game}`.toLowerCase().includes(t));
    const by = (g: GameWait) => (sort === 'likes' ? g.likes ?? 0 : sort === 'people' ? g.people : g.edits);
    return [...list].sort((a, b) => by(b) - by(a) || b.edits - a.edits);
  }, [games, q, sort]);
  const open = () => { if (q.trim()) onOpen(q.trim()); };
  return (
    <Box>
      <Typography sx={{ mb: 1 }}>{intro}</Typography>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 1, flexWrap: 'wrap', maxWidth: 900 }}>
        <Fld value={q} onChange={setQ} onEnter={open} label="Find a game" placeholder="Find by name, or paste a game's link, slug or key" />
        <Btn kind="primary" off={!q.trim()} onClick={open}>Open this game</Btn>
        <Seg<Sort> small value={sort} onChange={setSort} options={[['likes', 'Most liked'], ['edits', 'Most edits'], ['people', 'Most players']]} />
      </Box>
      {games === null ? <Typography sx={{ color: DIM }}>Loading…</Typography> : (
        <>
          <Typography sx={{ fontSize: 12.5, color: DIM, mb: 0.5 }}>
            {shown.length} of {games.length} games with waiting edits{shown.length > SHOWN ? ` – the first ${SHOWN} shown, narrow it by name` : ''}. “Open this game” also opens a game with no waiting edits (by its link, slug or key).
          </Typography>
          {shown.slice(0, SHOWN).map((g) => (
            <Box key={g.game} sx={{ display: 'flex', gap: 1, alignItems: 'center', py: 0.35 }}>
              <Btn small onClick={() => onOpen(g.game)}>Open</Btn>
              <Typography sx={{ fontSize: 14 }}>
                {g.title || g.game} – ♥ {g.likes ?? 0} · {g.edits} waiting edits by {g.people} {g.people === 1 ? 'player' : 'players'}
              </Typography>
            </Box>
          ))}
        </>
      )}
    </Box>
  );
}
