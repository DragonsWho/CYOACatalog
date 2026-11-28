// Live "is it one of these?" under the title field (backend identity_similar.go). Advisory: the user
// can still add the game; a new version goes to the existing card through a moderator instead.

import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Box, Link, Stack, Typography } from '@mui/material';
import { authedFetch, gameCanonicalKey } from '../../pocketbase/pocketbase';

interface Similar {
  id: string;
  slug?: string;
  title: string;
  kind: string;
  image: string;
  score: number;
  same_kind: boolean;
}

export default function SimilarGames({ title, kind }: { title: string; kind: 'img' | 'link' }) {
  const [items, setItems] = useState<Similar[]>([]);
  useEffect(() => {
    const t = title.trim();
    if (t.length < 3) { setItems([]); return; }
    const ctl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const r = await authedFetch(`/api/games/similar?title=${encodeURIComponent(t)}&kind=${kind}`, { signal: ctl.signal });
        if (r.ok) setItems((await r.json()).items || []);
      } catch {
        /* advisory only */
      }
    }, 350);
    return () => { clearTimeout(timer); ctl.abort(); };
  }, [title, kind]);

  if (!items.length) return null;
  const exact = items.some((s) => s.score >= 1 && s.same_kind);
  return (
    <Alert severity={exact ? 'warning' : 'info'} sx={{ mt: -1, '& .MuiAlert-message': { width: '100%' } }}>
      <Typography variant="body2" sx={{ mb: 1 }}>
        {exact ? 'This game seems to be on cyoa.cafe already.' : 'Similar games already on cyoa.cafe – is it one of these?'}
      </Typography>
      <Stack direction="row" spacing={1} sx={{ overflowX: 'auto', pb: 0.5 }}>
        {items.map((s) => (
          <Link key={s.id} component={RouterLink} to={`/game/${gameCanonicalKey(s)}`} target="_blank" rel="noopener noreferrer"
            underline="hover" sx={{ width: 120, flex: '0 0 auto' }}>
            <Box sx={{ width: 120, height: 90, borderRadius: 1, bgcolor: 'action.hover', overflow: 'hidden' }}>
              {s.image && <Box component="img" src={s.image} alt="" loading="lazy" sx={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top' }} />}
            </Box>
            <Typography variant="caption" component="div" sx={{ lineHeight: 1.2, mt: 0.5 }}>{s.title}</Typography>
            {!s.same_kind && <Typography variant="caption" color="text.secondary">{s.kind === 'img' ? 'image version' : 'interactive version'}</Typography>}
          </Link>
        ))}
      </Stack>
      <Typography variant="body2" sx={{ mt: 1 }}>
        Same game? No need to add it again. A <b>new version</b> of one of them: open its page and leave a comment with
        <b> @moderator</b> and the link – a moderator updates that card, its likes and comments stay. A different
        game with a similar name: just carry on.
      </Typography>
    </Alert>
  );
}
