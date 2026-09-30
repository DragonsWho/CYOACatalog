// Word-level diff for "before → after" on suggestion cards. LCS on tokens; long texts fall back to
// plain before/after (quadratic table stays small).

import { Box } from '@mui/material';
import { readable } from './text';

type Seg = { t: string; k: 'same' | 'del' | 'add' };

export function wordDiff(a: string, b: string): Seg[] | null {
  const A = a.split(/(\s+)/).filter(Boolean);
  const B = b.split(/(\s+)/).filter(Boolean);
  if (A.length * B.length > 250000) return null;
  const n = A.length, m = B.length;
  const L: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  }
  const out: Seg[] = [];
  const push = (t: string, k: Seg['k']) => {
    const last = out[out.length - 1];
    if (last && last.k === k) last.t += t; else out.push({ t, k });
  };
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { push(A[i], 'same'); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) push(A[i++], 'del');
    else push(B[j++], 'add');
  }
  while (i < n) push(A[i++], 'del');
  while (j < m) push(B[j++], 'add');
  return out;
}

export function Diff({ before, after }: { before: string; after: string }) {
  const a = readable(before), b = readable(after);
  const segs = wordDiff(a, b);
  if (!segs) {
    return (
      <Box sx={{ whiteSpace: 'pre-wrap', typography: 'body2' }}>
        <Box component="span" sx={{ textDecoration: 'line-through', opacity: 0.6 }}>{a}</Box>{'\n→ '}{b}
      </Box>
    );
  }
  return (
    <Box sx={{ whiteSpace: 'pre-wrap', typography: 'body2', wordBreak: 'break-word' }}>
      {segs.map((s, i) => (
        <Box
          key={i}
          component="span"
          sx={s.k === 'same' ? undefined : s.k === 'del'
            ? { bgcolor: 'rgba(244,67,54,.18)', textDecoration: 'line-through' }
            : { bgcolor: 'rgba(76,175,80,.25)' }}
        >
          {s.t}
        </Box>
      ))}
    </Box>
  );
}
