// Game page mock: the action row under the title, where the heart lives, with the Want to play
// variants (bookmark icon / ▾ next to the heart / "Want to play" button). Likes here are lab-only.

import { useRef, useState } from 'react';
import { Box, Button, IconButton, Popover, Stack, Tooltip, Typography } from '@mui/material';
import BookmarkIcon from '@mui/icons-material/Bookmark';
import { WaitButton } from './WaitBell';
import BookmarkBorderIcon from '@mui/icons-material/BookmarkBorder';
import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown';
import FilterNoneIcon from '@mui/icons-material/FilterNone';
import FlagOutlinedIcon from '@mui/icons-material/FlagOutlined';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import LikeHeart from '../../CyoaPage/LikeHeart';
import { useLib } from './flags';
import { useLibActions, useLibStore } from './store';
import { GameShelfRow, SavePanel } from './bits';
import { WANT } from './ui';
import { LAB_TEXT } from './labText';

export default function GamePagePreview() {
  const S = useLibStore();
  const A = useLibActions();
  const { on, choice } = useLib();
  const [animate, setAnimate] = useState(false);
  const [pop, setPop] = useState<HTMLElement | null>(null);
  const wantRef = useRef<HTMLButtonElement | null>(null);
  const g = S.games.get(S.previewGame) ?? S.catalog[0];
  if (!g) return <Typography sx={{ p: 4, color: 'text.secondary' }}>Loading…</Typography>;

  const liked = A.isLiked(g.id);
  const count = (g.upvotes_count ?? 0) + (liked ? (S.baseLiked.has(g.id) ? 0 : 1) : (S.baseLiked.has(g.id) ? -1 : 0));
  const e = S.st.entries[g.id] ?? {};
  const saved = A.isWanted(g.id);
  const inSomething = saved || !!e.folders?.length || !!e.note || !!e.rating;
  const words = on('heartWords');
  const style = choice('wantStyle');

  const like = () => {
    const now = A.toggleLike(g.id);
    setAnimate(now);
    if (now && words) S.notify('Added to your Favorites', { label: 'Open', run: () => S.go('library') });
  };
  const want = () => {
    const now = A.toggleWant(g.id);
    if (now) S.notify('Saved to Want to play', { label: 'Folders & note', run: () => setPop(wantRef.current) });
    else if (!on('undoChanges')) S.notify('Removed from Want to play');
  };
  const heartTip = words ? (liked ? 'Liked – it’s in your Favorites. Click to unlike' : 'Like – shows the author you liked it and keeps it in your Favorites') : (liked ? 'Remove upvote' : 'Upvote');
  const icon36 = { width: 36, height: 36, color: 'primary.light', '&:hover': { backgroundColor: 'action.hover' } } as const;
  const cover = g.image ? `/api/files/${g.collectionId || '5kxdvx071c10s2t'}/${g.id}/${g.image}` : '';
  const desc = (g.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const authors = g.expand?.authors?.map((a) => a.name).join(', ');
  const picks = [...S.catalog.slice(0, 8), ...[...S.games.values()].filter((x) => S.baseLiked.has(x.id)).slice(0, 6)];

  return (
    <Box sx={{ maxWidth: 1100, mx: 'auto', px: { xs: 1.5, md: 3 }, py: 3 }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2, p: 1, border: '1px dashed rgba(255,179,0,.4)', borderRadius: 1, overflowX: 'auto' }}>
        <Typography sx={{ fontSize: 12, color: 'warning.light', whiteSpace: 'nowrap', mr: 1 }}>{LAB_TEXT.pickGame}</Typography>
        {picks.map((p) => (
          <Tooltip key={p.id} title={p.title}>
            <Box component="img" alt="" loading="lazy" onClick={() => S.go('game', p.id)}
              src={p.image ? `/api/files/${p.collectionId || '5kxdvx071c10s2t'}/${p.id}/${p.image}` : undefined}
              sx={{ width: 30, height: 40, objectFit: 'cover', borderRadius: 0.5, cursor: 'pointer', flexShrink: 0, outline: p.id === g.id ? '2px solid #ffb300' : 'none', bgcolor: '#333' }} />
          </Tooltip>
        ))}
      </Stack>

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={3}>
        {cover && <Box component="img" src={cover} alt="" sx={{ width: { xs: '100%', md: 300 }, maxHeight: 420, objectFit: 'cover', borderRadius: 2, alignSelf: 'flex-start' }} />}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h4" component="h1" sx={{ fontWeight: 700 }}>{g.title}</Typography>
          {authors && <Typography sx={{ color: 'text.secondary', mt: 0.5 }}>by {authors}</Typography>}

          <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 2, minHeight: 40, mt: 2, mb: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }} data-lab="heartWords wantBtn">
              <Tooltip title={heartTip} arrow describeChild>
                <IconButton onClick={like} size="small" aria-label={heartTip}
                  sx={{ p: 0, width: 36, height: 36, '&:hover': { backgroundColor: 'rgba(255,255,255,.08)' } }}>
                  <Box sx={{ width: 72, height: 72, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <LikeHeart key={liked ? 'on' : 'off'} liked={liked} animate={animate} />
                  </Box>
                </IconButton>
              </Tooltip>
              <Typography variant="body2" sx={{ color: 'white', fontWeight: 'bold', minWidth: 10 }}>{count}</Typography>
              {on('wantBtn') && style === 'split' && (
                <Tooltip title="Save to… (Want to play, folders, note)" arrow>
                  <IconButton size="small" ref={wantRef} onClick={(ev) => setPop(ev.currentTarget)} sx={{ width: 28, height: 36, ml: -0.25, position: 'relative', color: inSomething ? WANT : 'text.secondary' }}>
                    <ArrowDropDownIcon />
                    {inSomething && <Box sx={{ position: 'absolute', top: 6, right: 4, width: 6, height: 6, borderRadius: '50%', bgcolor: WANT }} />}
                  </IconButton>
                </Tooltip>
              )}
            </Box>

            {on('wantBtn') && style === 'icon' && (
              <Tooltip title={saved ? 'In Want to play – click to remove' : 'Want to play – save it for later (private)'} arrow>
                <IconButton size="small" ref={wantRef} onClick={want} data-lab="wantBtn" sx={{ ...icon36, color: saved ? WANT : 'primary.light' }}>
                  {saved ? <BookmarkIcon /> : <BookmarkBorderIcon />}
                </IconButton>
              </Tooltip>
            )}
            {on('wantBtn') && style === 'text' && (
              <Button size="small" ref={wantRef} data-lab="wantBtn" variant={saved ? 'contained' : 'outlined'}
                startIcon={saved ? <BookmarkIcon /> : <BookmarkBorderIcon />} endIcon={saved ? <ArrowDropDownIcon /> : undefined}
                onClick={(ev) => (saved ? setPop(ev.currentTarget) : want())}
                sx={{ textTransform: 'none', borderRadius: 5, ...(saved ? { bgcolor: 'rgba(79,195,247,.2)', color: WANT, boxShadow: 'none', '&:hover': { bgcolor: 'rgba(79,195,247,.3)' } } : { color: '#ddd', borderColor: 'rgba(255,255,255,.25)' }) }}>
                Want to play
              </Button>
            )}
            {on('waitFolder') && <Box data-lab="waitFolder"><WaitButton id={g.id} /></Box>}

            <Tooltip title="Comments" arrow>
              <Stack direction="row" alignItems="center" spacing={0.5} sx={{ color: 'primary.light' }}>
                <IconButton size="small" sx={icon36}><ChatBubbleOutlineIcon fontSize="small" /></IconButton>
                <Typography variant="body2" sx={{ color: '#fff', fontWeight: 600 }}>{g.comments_count ?? 0}</Typography>
              </Stack>
            </Tooltip>
            <Tooltip title="Find similar games" arrow><IconButton size="small" sx={icon36}><FilterNoneIcon fontSize="small" /></IconButton></Tooltip>
            <Tooltip title="Report a problem (call a moderator)" arrow><IconButton size="small" sx={{ ...icon36, color: 'text.disabled' }}><FlagOutlinedIcon fontSize="small" /></IconButton></Tooltip>
          </Box>

          {on('gameShelf') && <GameShelfRow id={g.id} />}

          {desc && (
            <Typography sx={{ color: '#cfcfcf', fontSize: 15, lineHeight: 1.6, mt: 2, display: '-webkit-box', WebkitLineClamp: 8, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
              {desc}
            </Typography>
          )}
          <Typography sx={{ mt: 3, fontSize: 12, color: 'warning.light', whiteSpace: 'pre-line' }}>{LAB_TEXT.gameHint}</Typography>
        </Box>
      </Stack>

      <Popover open={!!pop} anchorEl={pop} onClose={() => setPop(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
        <SavePanel id={g.id} onOpenLibrary={() => { setPop(null); S.go('library'); }} />
      </Popover>
    </Box>
  );
}
