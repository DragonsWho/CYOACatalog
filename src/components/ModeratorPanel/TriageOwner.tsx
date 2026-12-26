// /moderator/triage/results: the owner goes through the triage verdicts – approve one or many, or
// send a game back to triage.

import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Box, Button, Checkbox, Tab, Tabs, Typography, Pagination } from '@mui/material';
import { TriageFlagged, TriageKind, errorText, triageSend, useReviewFile } from './triageApi';

const PER_PAGE = 30;
const TABS: [TriageKind, string][] = [['ready', 'Ready'], ['junk', 'Junk'], ['escalate', 'Doubt']];

function Cover({ id, name }: { id: string; name: string }) {
  const url = useReviewFile(id, name);
  return (
    <Box sx={{ width: '100%', aspectRatio: '3/4', bgcolor: '#222' }}>
      {url && <img src={url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
    </Box>
  );
}

export default function TriageOwner() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as TriageKind) || 'ready';
  const [items, setItems] = useState<TriageFlagged[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => triageSend<{ items: TriageFlagged[] }>('/api/triage/flagged')
    .then((r) => setItems(r.items))
    .catch((e) => setError(errorText(e))), []);
  useEffect(() => { load(); }, [load]);

  const list = (items ?? []).filter((i) => i.flag.kind === tab);
  const pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
  const shown = list.slice((Math.min(page, pages) - 1) * PER_PAGE, Math.min(page, pages) * PER_PAGE);
  const chosen = list.filter((i) => picked.has(i.id) && i.approvable);

  // One request per game; a refusal stops the run and the rest stays picked.
  const run = async (targets: TriageFlagged[], call: (id: string) => Promise<unknown>) => {
    setBusy(true);
    setError('');
    let current = '';
    try {
      for (const t of targets) {
        current = t.title;
        await call(t.id);
        setItems((prev) => (prev ?? []).filter((i) => i.id !== t.id));
        setPicked((prev) => { const n = new Set(prev); n.delete(t.id); return n; });
      }
    } catch (e) {
      setError(`${current}: ${errorText(e)}`);
      await load();
    } finally {
      setBusy(false);
    }
  };
  const approve = (targets: TriageFlagged[]) =>
    run(targets, (id) => triageSend(`/api/pipeline/review/${id}/approve`, { method: 'POST' }));
  const sendBack = (targets: TriageFlagged[]) =>
    run(targets, (id) => triageSend(`/api/review/${id}/flag`, { method: 'POST', body: { kind: 'clear', note: '' } }));

  return (
    <Box>
      <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
        <Tabs value={tab} onChange={(_, v) => { setParams({ tab: v }, { replace: true }); setPicked(new Set()); setPage(1); }}>
          {TABS.map(([k, label]) => (
            <Tab key={k} value={k} label={`${label} ${(items ?? []).filter((i) => i.flag.kind === k).length}`} />
          ))}
        </Tabs>
        <Button disabled={busy} onClick={() => setPicked(new Set(shown.map((i) => i.id)))}>Select page</Button>
        <Button variant="contained" color="success" disabled={busy || !chosen.length} onClick={() => approve(chosen)}>
          Approve {chosen.length || ''}
        </Button>
        <Button component={Link} to="/moderator/triage">Triage</Button>
      </Box>
      {error && <Typography color="error">{error}</Typography>}
      {items && !list.length && <Typography sx={{ mt: 2 }}>Nothing here.</Typography>}
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 2, mt: 2 }}>
        {shown.map((i) => (
          <Box key={i.id}>
            <Cover id={i.id} name={i.image} />
            <Box sx={{ display: 'flex', alignItems: 'flex-start' }}>
              <Checkbox
                size="small"
                inputProps={{ 'aria-label': `select ${i.title}` }}
                checked={picked.has(i.id)}
                onChange={(_, on) => setPicked((prev) => { const n = new Set(prev); if (on) n.add(i.id); else n.delete(i.id); return n; })}
              />
              <Link to={`/moderator/triage?id=${i.id}`} style={{ color: '#e0e0e0', paddingTop: 8 }}>{i.title}</Link>
            </Box>
            <Typography variant="body2" sx={{ color: '#aaa', overflowWrap: 'anywhere' }}>
              {[i.flag.reason, i.flag.note].filter(Boolean).join(': ')}
            </Typography>
            <Button size="small" color="success" disabled={busy || !i.approvable} onClick={() => approve([i])}>
              {i.approvable ? 'Approve' : 'Needs markup'}
            </Button>
            <Button size="small" disabled={busy} onClick={() => sendBack([i])}>Back</Button>
          </Box>
        ))}
      </Box>
      {pages > 1 && <Pagination sx={{ mt: 2 }} count={pages} page={Math.min(page, pages)} onChange={(_, v) => setPage(v)} />}
    </Box>
  );
}
