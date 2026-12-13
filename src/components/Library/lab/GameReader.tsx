import { useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { Box, Button, Dialog, DialogActions, DialogContent, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import CasinoOutlinedIcon from '@mui/icons-material/CasinoOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import BookmarkBorderIcon from '@mui/icons-material/BookmarkBorder';
import BookmarkIcon from '@mui/icons-material/Bookmark';
import { useLib } from './flags';
import { useLibActions, useLibStore } from './store';
import { drawOrder } from './shelf';
import { Cover } from './Tier';
import { History } from './CardDetails';
import { NoteEditor, RatingControl } from './bits';
import { Row } from './model';
import { WANT, gameHref } from './ui';

// Keep the reading order when a changed bookmark removes a game from a search.
export interface Reading { ids: string[]; start: number; draw: boolean }

export function GameReader({ reading, rows, onClose }: { reading: Reading; rows: Row[]; onClose: () => void }) {
  const S = useLibStore();
  const A = useLibActions();
  const { on, choice } = useLib();
  const [ids, setIds] = useState(() => reading.draw ? drawOrder(reading.ids) : reading.ids);
  const [index, setIndex] = useState(reading.start);
  const [seen, setSeen] = useState(0);
  const close = useRef<HTMLButtonElement>(null);
  const id = ids[index];
  const g = S.games.get(id);
  const desc = useMemo(() => {
    const html = g?.description?.replace(/<br\b[^>]*>|<\/(?:div|p|li|h[1-6])>/gi, ' ') ?? '';
    const fragment = DOMPurify.sanitize(html, { ALLOWED_TAGS: [], RETURN_DOM_FRAGMENT: true });
    return fragment.textContent?.replace(/\s+/g, ' ').trim();
  }, [g?.description]);
  if (!g) return null;
  const e = S.st.entries[id] ?? {};
  const row = rows.find((r) => r.id === id);
  const last = index === ids.length - 1;
  const draw = reading.draw;
  const next = () => {
    if (last) {
      if (!draw || ids.length < 2) return;
      setIds(drawOrder(ids));
      setSeen(0);
      setIndex(0);
    } else {
      setSeen(Math.max(seen, index + 1));
      setIndex(index + 1);
    }
  };
  const want = A.isWanted(id);
  const tags = g.expand?.tags?.map((t) => t.name).join(' · ');
  return (
    <Dialog open fullWidth maxWidth="sm" onClose={onClose} aria-labelledby="reader-title"
      slotProps={{ paper: { sx: { m: 1.5, width: 'calc(100% - 24px)', maxHeight: 'calc(100dvh - 32px)' } } }}
      onKeyDown={(ev) => {
        if (ev.defaultPrevented || ev.altKey || ev.metaKey || ev.ctrlKey ||
          (ev.target as HTMLElement).closest('textarea, input, [role=menu], [contenteditable]')) return;
        if ((ev.key === 'ArrowLeft' && index > 0) || (ev.key === 'ArrowRight' && !last)) {
          ev.preventDefault();
          // The current note and rating controls unmount with the game.
          close.current?.focus({ preventScroll: true });
          if (ev.key === 'ArrowLeft') setIndex(index - 1);
          else next();
        }
      }}>
      <Stack direction="row" alignItems="center" sx={{ pl: 2, pr: 1, py: 0.75 }} data-lab={draw ? 'pickOne' : 'quickLook'}>
        <Typography sx={{ flex: 1, color: 'text.secondary', fontSize: 13 }} aria-live="polite">
          {draw ? 'Random pick' : 'Quick view'} · {index + 1} of {ids.length}
        </Typography>
        <IconButton ref={close} onClick={onClose} size="small" aria-label="Close preview"><CloseIcon /></IconButton>
      </Stack>
      <DialogContent dividers key={id} sx={{ px: 2, py: 2, overflowWrap: 'anywhere' }}>
        <Stack direction="row" spacing={2} alignItems="flex-start">
          <Box sx={{ width: { xs: 86, sm: 150 }, flexShrink: 0, '& img': { width: '100%', height: 'auto', aspectRatio: '3/4' } }}>
            <Cover g={g} w={150} />
          </Box>
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Typography id="reader-title" component="h2" sx={{ fontSize: { xs: 18, sm: 22 }, lineHeight: 1.2, fontWeight: 700 }}>{g.title}</Typography>
            <Typography variant="body2" sx={{ color: 'text.secondary', mt: 0.5 }}>{g.expand?.authors?.map((a) => a.name).join(', ') || 'Anonymous'}</Typography>
            <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" gap={1} sx={{ mt: 1 }}>
              {on('wantBtn') && <Tooltip title={want ? 'Remove from Want to play' : 'Want to play'}>
                <IconButton size="small" aria-label="Want to play" aria-pressed={want} onClick={() => A.toggleWant(id)} sx={{ color: want ? WANT : 'text.secondary' }}>
                  {want ? <BookmarkIcon /> : <BookmarkBorderIcon />}
                </IconButton>
              </Tooltip>}
              {on('rating') && <RatingControl id={id} rating={e.rating} scale={choice('ratingScale')} />}
            </Stack>
            {row && <Box sx={{ mt: 1, display: { xs: 'none', sm: 'block' } }}><History r={row} /></Box>}
          </Box>
        </Stack>
        {row && <Box sx={{ mt: 1.5, display: { sm: 'none' } }}><History r={row} /></Box>}
        {tags && <Typography sx={{ mt: 1.5, color: 'text.secondary', fontSize: 12 }}>{tags}</Typography>}
        {desc && <Typography sx={{ mt: 1.5, fontSize: 14 }}>{desc}</Typography>}
        {on('notes') && <Box sx={{ mt: 2 }}>
          <Typography sx={{ fontSize: 12, mb: 0.5, color: 'text.secondary' }}>Private note</Typography>
          <NoteEditor id={id} note={e.note} clamp={8} />
        </Box>}
      </DialogContent>
      <DialogActions sx={{ px: 1.5, flexWrap: 'wrap', rowGap: 1 }}>
        <IconButton aria-label="Previous game" disabled={!index} onClick={() => setIndex(index - 1)}><ArrowBackIcon /></IconButton>
        {draw && ids.length > 1
          ? <Button startIcon={<CasinoOutlinedIcon />} onClick={next} sx={{ textTransform: 'none' }}>
              {last ? 'New round' : index < seen ? 'Next pick' : 'Draw again'}
            </Button>
          : <IconButton aria-label="Next game" disabled={last} onClick={next}><ArrowForwardIcon /></IconButton>}
        <Box sx={{ flex: 1 }} />
        <Button variant="contained" target="_blank" rel="noopener" href={gameHref(g)}
          endIcon={<OpenInNewIcon />} sx={{ textTransform: 'none' }}>Open game</Button>
      </DialogActions>
    </Dialog>
  );
}
