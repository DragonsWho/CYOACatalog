// Shared switcher for the static viewer stands (/static-lab .. /static-lab6). Keeps the bundle key
// when jumping between labs that take one; lab 5 runs its own sample and ignores it.
import { Link as RouterLink } from 'react-router-dom';
import { Link, Stack, Typography } from '@mui/material';

const LABS: { n: number; path: string; keyed: boolean; who: string }[] = [
  { n: 1, path: '/static-lab', keyed: true, who: 'Claude' },
  { n: 2, path: '/static-lab2', keyed: true, who: 'Claude' },
  { n: 3, path: '/static-lab3', keyed: true, who: 'Claude' },
  { n: 4, path: '/static-lab4', keyed: true, who: 'Claude' },
  { n: 5, path: '/static-lab5', keyed: false, who: 'Codex' },
  { n: 6, path: '/static-lab6', keyed: true, who: 'Codex' },
];

export default function LabNav({ current, bundleKey }: { current: number; bundleKey?: string }) {
  return (
    <Stack direction="row" spacing={1.5} sx={{ mb: 1, flexWrap: 'wrap', rowGap: 0.5, alignItems: 'baseline' }}>
      <Typography variant="caption" color="text.secondary">Lab:</Typography>
      {LABS.map((l) => (
        l.n === current ? (
          <Typography key={l.n} variant="body2" sx={{ fontWeight: 700 }}>{l.n} <small>({l.who})</small></Typography>
        ) : (
          <Link key={l.n} component={RouterLink} variant="body2" underline="hover" color="text.secondary"
            to={l.keyed && bundleKey ? `${l.path}/${bundleKey}` : l.path}>
            {l.n} <small>({l.who})</small>
          </Link>
        )
      ))}
    </Stack>
  );
}
