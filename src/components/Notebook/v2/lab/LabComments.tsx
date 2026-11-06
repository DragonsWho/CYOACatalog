// The lab's stand-in for a game's comment thread: what "Post as a comment" would post (kept in this browser,
// `nb.lab.comments` – the lab never posts to the real site) and one build "from another player" to try Load on.
// Bodies render through the real CommentBody, so the card and its Load button are the ones the site shows.

import { forwardRef, useSyncExternalStore } from 'react';
import { Box, Button, Stack, Typography } from '@mui/material';
import CommentBody from '../../../CyoaPage/Comments/CommentBody';
import { encodePost } from '../share';

const KEY = 'nb.lab.comments';
interface LabComment { id: string; author: string; at: number; content: string }

const subs = new Set<() => void>();
let cache: LabComment[] | null = null;
function read(): LabComment[] {
  if (cache) return cache;
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); cache = Array.isArray(v) ? v : []; } catch { cache = []; }
  return cache;
}
function write(v: LabComment[]) {
  cache = v;
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* lab only */ }
  subs.forEach((f) => f());
}
export function addLabComment(author: string, content: string) {
  write([{ id: Math.random().toString(36).slice(2, 10), author, at: Date.now(), content }, ...read()]);
}
export function labCommentsReset() { cache = null; try { localStorage.removeItem(KEY); } catch { /* lab only */ } subs.forEach((f) => f()); }
export function useLabComments(): LabComment[] {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, read, read);
}

// someone else's build, the way a player would post it (a hand-made name, a comment, a page group, the places
// each pick was made at – "[p.2 18%]", the card hides them – and one note)
const SAMPLE = encodePost([
  'Psychic drifter',
  'Start: Points 60 (p) · Stamina 0 (s)',
  '',
  '## Origin 1 (1/1)',
  'Human free [p.1 62%]',
  '',
  '## Perks',
  'Telepathy -20p hearing everyone is the whole point [p.2 18%]',
  'Agility ×2 -10p (-5p×2) [p.2 47%]',
  '',
  '## Drawbacks',
  'Lazy +5p [p.3 30%]',
  'Hunted +10p +2s [p.3 71%]',
  '! Hunted and Telepathy together – a paranoia arc, worth it',
  '',
  '## Page 4',
  'Mysterious Ally free found her at the bottom of the page [p.4 88%]',
  '',
  'Total: Points 45 · Stamina 2',
].join('\n'), 'My first run – went for a quiet telepath. Telepathy + Hunted makes the story much tenser.');

const ago = (t: number) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };

const LabComments = forwardRef<HTMLDivElement>(function LabComments(_, ref) {
  const mine = useLabComments();
  const all = [...mine, { id: 'sample', author: 'Lira', at: Date.now() - 3 * 3600_000, content: SAMPLE }];
  return (
    <Box ref={ref} data-lab="postBuild loadBuild" sx={{ mt: 3, p: { xs: 1.5, sm: 2.5 }, borderRadius: 2, bgcolor: 'rgba(255,255,255,.03)', border: 1, borderColor: 'divider', scrollMarginTop: '64px' }}>
      <Typography variant="h6" sx={{ mb: 0.5 }}>{all.length} {all.length === 1 ? 'Comment' : 'Comments'}</Typography>
      <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mb: 2 }}>
        Lab: posts stay in this browser; “Lira” is a sample build to try Load on.
      </Typography>
      {all.map((c) => (
        <Box key={c.id} sx={{ mb: 2.5 }}>
          <Stack direction="row" spacing={1} alignItems="baseline">
            <Typography sx={{ fontWeight: 700, fontSize: 14 }}>{c.author}</Typography>
            <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{ago(c.at)}</Typography>
            {c.id !== 'sample' && (
              <Button size="small" onClick={() => write(read().filter((x) => x.id !== c.id))} sx={{ ml: 'auto', minWidth: 0, textTransform: 'none', fontSize: 12, color: 'text.secondary' }}>Delete</Button>
            )}
          </Stack>
          <CommentBody content={c.content} loadable mine={c.author === 'you'} author={c.author} />
        </Box>
      ))}
    </Box>
  );
});
export default LabComments;
