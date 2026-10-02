// /static-lab4[/:key] — fourth iteration: one-screen tracker with the run journal, choice marks by
// the bundle's card layout, hand-fixable boxes.
// Kept side by side with /static-lab and /static-lab2 so iterations can be compared.

import { useEffect, useState } from 'react';
import { Link as RouterLink, useParams, useSearchParams } from 'react-router-dom';
import { Box, Container, Divider, Link, Stack, Typography } from '@mui/material';
import { Game, pb } from '../../pocketbase/pocketbase';
import Comments from '../CyoaPage/Comments/Comments';
import StaticViewer4 from './Viewer';
import { fetchManifest } from '../StaticViewer/bundle';

const DEFAULT_KEY = 'lab3-crisis-worlds';
const LAB_BUNDLES: { key: string; label: string }[] = [
  { key: 'lab2-endless-dusk', label: 'Endless Dusk (2 pages, 9 translations)' },
  { key: 'lab3-crisis-worlds', label: 'Crisis Worlds (cards with prices)' },
  { key: 'lab4-royal-academy', label: 'Royal Academy (picture cards)' },
  { key: 'lab2-magic-academia', label: 'Magic Academia (102 heavy pages)' },
];

export default function StaticLab3() {
  const { key = DEFAULT_KEY } = useParams();
  const [params] = useSearchParams();
  const [title, setTitle] = useState<string | null>(null);
  const [game, setGame] = useState<Game | null>(null);

  useEffect(() => {
    let off = false;
    setGame(null);
    fetchManifest(key).then((m) => {
      if (off) return;
      setTitle(m?.title ?? null);
      const gid = params.get('game') ?? m?.game;
      if (gid) pb.collection('games').getOne<Game>(gid).then((g) => !off && setGame(g)).catch(() => {});
    }).catch(() => {});
    return () => { off = true; };
  }, [key, params]);

  // key: a fresh viewer per bundle (no state carried over between games).
  // xs: cancel main's 16px gutters — on a phone the page image gets the full screen width.
  return (
    <Container maxWidth="lg" disableGutters sx={{ py: { xs: 0, sm: 2 }, px: { xs: 0, sm: 2 }, mx: { xs: -2, sm: 'auto' }, width: { xs: 'calc(100% + 32px)', sm: 'auto' } }}>
      <Box sx={{ px: { xs: 1.5, sm: 0 } }}>
        <Typography variant="h5" sx={{ mb: 0.5 }}>{title ?? 'Static viewer lab 4'}</Typography>
        <Stack direction="row" spacing={2} sx={{ mb: 1.5, flexWrap: 'wrap', rowGap: 0.5 }}>
          {LAB_BUNDLES.map((b) => (
            <Link key={b.key} component={RouterLink} to={`/static-lab4/${b.key}`} underline={b.key === key ? 'always' : 'hover'}>{b.label}</Link>
          ))}
          <Link component={RouterLink} to={`/static-lab3/${key}`} underline="hover" color="text.secondary">lab 3</Link>
          <Link component={RouterLink} to={`/static-lab2/${key}`} underline="hover" color="text.secondary">lab 2</Link>
          <Link component={RouterLink} to="/static-lab" underline="hover" color="text.secondary">lab 1</Link>
          {game && <Link component={RouterLink} to={`/game/${game.id}`}>real game page</Link>}
        </Stack>
      </Box>
      <StaticViewer4 key={key} bundleKey={key} gameId={params.get('game')} commentsAnchorId="static-lab-comments" initialLang={params.get('lang')} />
      <Divider sx={{ my: 4 }} />
      <Box id="static-lab-comments" sx={{ px: { xs: 1.5, sm: 0 } }}>
        {game ? <Comments game={game} /> : (
          <Typography color="text.secondary">Comments and page notes need a real game (this bundle is not linked to one).</Typography>
        )}
      </Box>
    </Container>
  );
}
