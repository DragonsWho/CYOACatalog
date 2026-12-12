// Catalog mock: real cards of the home page with the viewer's marks on the cover (cardMark) and a quick
// "save for later" on hover. A few library games are mixed in so the marks have something to show.

import { useContext, useMemo } from 'react';
import { Box, Grid2, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import BookmarkIcon from '@mui/icons-material/Bookmark';
import BookmarkBorderIcon from '@mui/icons-material/BookmarkBorder';
import FavoriteIcon from '@mui/icons-material/Favorite';
import StickyNote2Icon from '@mui/icons-material/StickyNote2';
import GameCard from '../../GameCard';
import { MyBuiltGamesContext, type Game } from '../../../pocketbase/pocketbase';
import { useLib } from './flags';
import { DEFAULT_PREFS } from './model';
import { useLibActions, useLibStore } from './store';
import { PINK, WANT } from './ui';
import { LAB_TEXT } from './notes';

const badge = {
  width: 28, height: 28, borderRadius: '50%', bgcolor: 'rgba(0,0,0,.55)', display: 'grid', placeItems: 'center',
  backdropFilter: 'blur(2px)', boxShadow: '0 1px 3px rgba(0,0,0,.6)',
} as const;

function Overlay({ g }: { g: Game }) {
  const S = useLibStore();
  const A = useLibActions();
  const { on } = useLib();
  const e = S.st.entries[g.id] ?? {};
  const saved = on('wantBtn') && !!e.want;
  const liked = A.isLiked(g.id);
  const note = on('notes') ? e.note : undefined;
  // Top-left, after the build badge: the top-right corner belongs to Fresh / Bump / Updated.
  const built = useContext(MyBuiltGamesContext).has(g.id);
  return (
    <Stack direction="row" spacing={0.5} sx={{ position: 'absolute', top: 5, left: built ? 36 : 6, zIndex: 25 }} data-lab="cardMark">
      {liked && <Tooltip title="You liked this" arrow><Box sx={badge}><FavoriteIcon sx={{ fontSize: 15, color: PINK }} /></Box></Tooltip>}
      {note && (
        <Tooltip title={<Box sx={{ whiteSpace: 'pre-wrap', maxWidth: 260 }}><b>Your note:</b> {note}</Box>} arrow>
          <Box sx={badge}><StickyNote2Icon sx={{ fontSize: 15, color: '#ffe082' }} /></Box>
        </Tooltip>
      )}
      {on('wantBtn') && (
        <Tooltip title={saved ? 'In Want to play – click to remove' : 'Save for later (Want to play)'} arrow>
          <IconButton className={saved ? undefined : 'lib-quick'} size="small" aria-label="Want to play"
            onClick={(ev) => { ev.preventDefault(); ev.stopPropagation(); const now = A.toggleWant(g.id); S.notify(now ? 'Saved to Want to play' : 'Removed from Want to play'); }}
            sx={{ ...badge, p: 0, color: saved ? WANT : '#fff', '&:hover': { bgcolor: 'rgba(0,0,0,.8)' } }}>
            {saved ? <BookmarkIcon sx={{ fontSize: 16 }} /> : <BookmarkBorderIcon sx={{ fontSize: 16 }} />}
          </IconButton>
        </Tooltip>
      )}
    </Stack>
  );
}

// The catalog grid with the viewer's marks: the Catalog screen and the catalog mode with the heart off
// (`filter`: the home search fields and bar, applied to this small sample).
export function CatalogCards({ filter }: { filter?: (games: Game[]) => Game[] }) {
  const S = useLibStore();
  const { on } = useLib();
  const prefs = on('settings') ? S.st.prefs : DEFAULT_PREFS;
  const marks = on('cardMark') && prefs.catalogMarks;
  const games = useMemo(() => {
    const mine = [...Object.keys(S.st.entries), ...S.baseLiked].map((id) => S.games.get(id)).filter(Boolean).slice(0, 6) as Game[];
    const seen = new Set<string>();
    const out: Game[] = [];
    S.catalog.forEach((g, i) => {
      if (i % 3 === 1 && mine.length) { const m = mine.shift()!; if (!seen.has(m.id)) { seen.add(m.id); out.push(m); } }
      if (!seen.has(g.id)) { seen.add(g.id); out.push(g); }
    });
    return out;
  }, [S.catalog, S.games, S.st.entries, S.baseLiked]);
  const list = filter ? filter(games) : games;
  return (
    <Grid2 container spacing={{ xs: 1, sm: 2 }} justifyContent="center">
      {list.length === 0 && <Typography sx={{ color: 'text.secondary', py: 4 }}>Nothing matches these conditions – drop one of the filters.</Typography>}
      {list.map((g) => (
        <Grid2 key={g.id} size={{ xs: 12, sm: 6, md: 4, lg: 2.4 }}>
          <Box sx={{ position: 'relative', '& .lib-quick': { opacity: { xs: 1, md: 0 }, transition: 'opacity .15s' }, '&:hover .lib-quick': { opacity: 1 } }}>
            <GameCard game={g} variant="standard" />
            {marks && <Overlay g={g} />}
          </Box>
        </Grid2>
      ))}
    </Grid2>
  );
}

export default function CatalogPreview() {
  const S = useLibStore();
  const { on } = useLib();
  const prefs = on('settings') ? S.st.prefs : DEFAULT_PREFS;
  const marks = on('cardMark') && prefs.catalogMarks;
  return (
    <Box sx={{ px: { xs: 1, sm: 2 }, py: 2 }}>
      <Typography sx={{ fontSize: 12, color: 'warning.light', mb: 1.5, px: 1, whiteSpace: 'pre-line' }}>{marks ? LAB_TEXT.catalogOn : LAB_TEXT.catalogOff}</Typography>
      <CatalogCards />
    </Box>
  );
}
