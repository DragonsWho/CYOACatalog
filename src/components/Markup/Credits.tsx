// "Card markup by …" on the catalogue page of a static game: the accounts whose markup edits went out
// (GET /api/static/<key>/markup/credits, cached at the edge). Nothing is shown before the first accepted edit.

import { useEffect, useState } from 'react';
import { Typography } from '@mui/material';
import { bundleBase } from '../StaticViewer/bundle';

interface Credit { user: string; name: string; n: number }
const SHOW = 3;

export default function MarkupCredits({ game }: { game: string }) {
  const [list, setList] = useState<Credit[]>([]);
  useEffect(() => {
    let live = true;
    fetch(`${bundleBase(game)}/markup/credits`)
      .then((r) => (r.ok ? r.json() : { credits: [] }))
      .then((j: { credits?: Credit[] }) => { if (live) setList((j.credits ?? []).filter((c) => c.name)); })
      .catch(() => {});
    return () => { live = false; };
  }, [game]);
  if (!list.length) return null;
  const names = list.slice(0, SHOW).map((c) => c.name);
  const rest = list.length - names.length;
  const total = list.reduce((s, c) => s + c.n, 0);
  return (
    <Typography
      variant="body2"
      component="p"
      title={`${total} accepted ${total === 1 ? 'edit' : 'edits'}: ${list.map((c) => `${c.name} ${c.n}`).join(', ')}`}
      sx={{ color: 'text.secondary', textAlign: 'center', mt: -1.5, mb: 2 }}
    >
      Card markup by {names.join(', ')}{rest > 0 ? ` and ${rest} more` : ''}
    </Typography>
  );
}
