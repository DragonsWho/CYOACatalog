// Hidden stand /static-lab[/:key]: static viewer v2 on a pre-built bundle before it replaces the
// game page renderer. Default bundle = the 2-page translation demo; a real game's bundle (key = its
// PB id) also mounts that game's comment thread below, so page notes can be tried end to end.

import { useEffect, useState } from 'react';
import { Link as RouterLink, useParams, useSearchParams } from 'react-router-dom';
import LabNav from './LabNav';
import { Box, Container, Divider, Link, Stack, Typography } from '@mui/material';
import { Game, pb } from '../../pocketbase/pocketbase';
import Comments from '../CyoaPage/Comments/Comments';
import StaticViewer from './StaticViewer';
import { BundleManifest, fetchManifest } from './bundle';

const DEFAULT_KEY = 'lab-endless-dusk';
const LAB_BUNDLES: { key: string; label: string }[] = [
  { key: 'lab-endless-dusk', label: 'Exploring the Endless Dusk (2 pages, translations)' },
  { key: 'f72q65oeu7l303s', label: 'Magic Academia (102 heavy pages)' }, // gitleaks:allow (PB record id)
];

export default function StaticLab() {
  const { key = DEFAULT_KEY } = useParams();
  const [params] = useSearchParams();
  const [manifest, setManifest] = useState<BundleManifest | null>(null);
  const [game, setGame] = useState<Game | null>(null);

  useEffect(() => {
    let off = false;
    setGame(null);
    fetchManifest(key).then((m) => {
      if (off) return;
      setManifest(m);
      // ?game=<id> ties a demo bundle to some game's thread (local testing of page notes)
      const gid = params.get('game') ?? m?.game;
      if (gid) pb.collection('games').getOne<Game>(gid).then((g) => !off && setGame(g)).catch(() => {});
    }).catch(() => {});
    return () => { off = true; };
  }, [key, params]);

  return (
    <Container maxWidth="lg" sx={{ py: 2 }}>
      <LabNav current={1} bundleKey={key} />
      <Typography variant="h5" sx={{ mb: 0.5 }}>{manifest?.title ?? 'Static viewer lab'}</Typography>
      <Stack direction="row" spacing={2} sx={{ mb: 2, flexWrap: 'wrap' }}>
        {LAB_BUNDLES.map((b) => (
          <Link key={b.key} component={RouterLink} to={`/static-lab/${b.key}`} underline={b.key === key ? 'always' : 'hover'}>
            {b.label}
          </Link>
        ))}
        {game && (
          <Link component={RouterLink} to={`/game/${game.id}`}>open the real game page</Link>
        )}
      </Stack>
      <StaticViewer bundleKey={key} gameId={params.get('game')} commentsAnchorId="static-lab-comments" initialLang={params.get('lang')} />
      <Divider sx={{ my: 4 }} />
      <Box id="static-lab-comments">
        {game ? <Comments game={game} /> : (
          <Typography color="text.secondary">
            Comments and page notes need a real game (this bundle is not linked to one).
          </Typography>
        )}
      </Box>
    </Container>
  );
}
