// /static-lab2[/:key] — second iteration of the static viewer (phone-first shell, tracker, gestures,
// reading mode, bundle v2). Kept side by side with /static-lab so iterations can be compared.

import { useEffect, useState } from 'react';
import { Link as RouterLink, useParams, useSearchParams } from 'react-router-dom';
import { Box, Container, Divider, Link, Stack, Typography } from '@mui/material';
import { Game, pb } from '../../pocketbase/pocketbase';
import Comments from '../CyoaPage/Comments/Comments';
import StaticViewer2 from './Viewer';
import { fetchManifest } from '../StaticViewer/bundle';

const DEFAULT_KEY = 'lab2-endless-dusk';
const LAB_BUNDLES: { key: string; label: string }[] = [
  { key: 'lab2-endless-dusk', label: 'Endless Dusk (2 pages, 9 translations)' },
  { key: 'lab2-magic-academia', label: 'Magic Academia (102 heavy pages)' },
];

export default function StaticLab2() {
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

  // xs: cancel main's 16px gutters — on a phone the page image gets the full screen width.
  return (
    <Container maxWidth="lg" disableGutters sx={{ py: { xs: 0, sm: 2 }, px: { xs: 0, sm: 2 }, mx: { xs: -2, sm: 'auto' }, width: { xs: 'calc(100% + 32px)', sm: 'auto' } }}>
      <Box sx={{ px: { xs: 1.5, sm: 0 } }}>
        <Typography variant="h5" sx={{ mb: 0.5 }}>{title ?? 'Static viewer lab 2'}</Typography>
        <Stack direction="row" spacing={2} sx={{ mb: 1.5, flexWrap: 'wrap', rowGap: 0.5 }}>
          {LAB_BUNDLES.map((b) => (
            <Link key={b.key} component={RouterLink} to={`/static-lab2/${b.key}`} underline={b.key === key ? 'always' : 'hover'}>{b.label}</Link>
          ))}
          <Link component={RouterLink} to="/static-lab" underline="hover" color="text.secondary">previous: lab 1</Link>
          {game && <Link component={RouterLink} to={`/game/${game.id}`}>real game page</Link>}
        </Stack>
      </Box>
      <StaticViewer2 bundleKey={key} gameId={params.get('game')} commentsAnchorId="static-lab-comments" initialLang={params.get('lang')} />
      <Divider sx={{ my: 4 }} />
      <Box id="static-lab-comments" sx={{ px: { xs: 1.5, sm: 0 } }}>
        {game ? <Comments game={game} /> : (
          <Typography color="text.secondary">Comments and page notes need a real game (this bundle is not linked to one).</Typography>
        )}
      </Box>
    </Container>
  );
}
