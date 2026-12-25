// Opened in a popup by the CYOA editor, which lives on its own subdomain: takes the packed game from it and
// uploads it to the author's hosting with the ordinary hosting routes. The editor never gets the site token;
// publishing always needs a click here, where the address and the game being replaced are shown.
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Container, InputAdornment, LinearProgress, Link, MenuItem, Paper, Stack, TextField, Typography,
} from '@mui/material';
import { AuthContext, authedFetch, pb } from '../../pocketbase/pocketbase';
import { useReloadHold } from '../../utils/appReload';
import { isCover, keepEditorCover } from '../../utils/editorCover';
import type { HostedGame } from '../Hosting/Hosting';
import { hostingErrorText } from '../Hosting/hostingErrors';

const MAX_MB = 95; // of one request, set by the edge proxy
const NEW = 'new';
interface Mine { homepage: string; games: HostedGame[]; limits: { max_upload_mb: number } }
interface Done { id: string; url: string; card: string }

const toSlug = (title: string) =>
  title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 56).replace(/^-+|-+$/g, '');
const isSlug = (slug: string) => /^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/.test(slug);

export default function PublishFromEditor({ onLogin }: { onLogin: () => void }) {
  const { signedIn } = useContext(AuthContext);
  const [params] = useSearchParams();
  const origin = params.get('origin') ?? '';
  const state = params.get('state');
  const editor = window.opener as Window | null;
  const [trust, setTrust] = useState<'asking' | 'ours' | 'foreign' | 'failed'>('asking');
  const [step, setStep] = useState('');
  const [file, setFile] = useState<Blob | null>(null);
  const [cover, setCover] = useState<Blob | null>(null);
  const [title, setTitle] = useState('');
  const [typedSlug, setTypedSlug] = useState<string | null>(null);
  const [mine, setMine] = useState<Mine | null>(null);
  const [before, setBefore] = useState(''); // the hosted game this project was published as
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<Done | null>(null);
  const named = useRef(false);
  useReloadHold('publish-from-editor', busy);

  useEffect(() => {
    if (!editor || !origin) return;
    let isCurrent = true;
    const take = ({ origin: from, source, data }: MessageEvent) => {
      if (from !== origin || source !== editor || data?.state !== state) return;
      if (data.type === 'cyoa-publish-step') setStep(String(data.step));
      if (data.type === 'cyoa-publish-game' && data.file instanceof Blob) {
        setFile(data.file);
        setCover(isCover(data.cover) ? data.cover : null);
        setBefore(String(data.hosted || ''));
        if (!named.current) setTitle(String(data.title || '').slice(0, 200));
      }
    };
    fetch(`/api/custom/cyoa-projects/editor?${new URLSearchParams({ origin })}`)
      .then((res) => {
        if (!isCurrent) return;
        setTrust(res.ok ? 'ours' : res.status === 403 ? 'foreign' : 'failed');
        if (!res.ok) return;
        window.addEventListener('message', take);
        editor.postMessage({ type: 'cyoa-publish-ready', state }, origin);
      })
      .catch(() => isCurrent && setTrust('failed'));
    return () => {
      isCurrent = false;
      window.removeEventListener('message', take);
    };
  }, [editor, origin, state]);

  useEffect(() => {
    if (!signedIn) return;
    let isCurrent = true;
    authedFetch('/api/hosting/my-games')
      .then(async (res) => {
        if (!res.ok) throw new Error(await hostingErrorText(res, 'Hosting is unavailable'));
        const data = (await res.json()) as Mine;
        if (isCurrent) setMine(data);
      })
      .catch((e: Error) => isCurrent && setError(e.message || 'Could not reach the hosting. Please try again.'));
    return () => { isCurrent = false; };
  }, [signedIn]);

  const active = useMemo(() => mine?.games.filter((g) => g.status === 'active' && g.slug !== '_home') ?? [], [mine]);
  // Not remembered (another device): the game that already has this address is the likely one.
  const guess = active.find((g) => g.id === before) ?? active.find((g) => g.slug === toSlug(title));
  const target = chosen === NEW ? undefined : active.find((g) => g.id === chosen) ?? guess;
  const free = useMemo(() => {
    const taken = new Set(mine?.games.map((g) => g.slug));
    const slug = toSlug(title);
    if (!slug || !taken.has(slug)) return slug;
    let n = 2;
    while (taken.has(`${slug}-${n}`)) n++;
    return `${slug}-${n}`;
  }, [mine, title]);
  const slug = typedSlug ?? free;
  const limit = Math.min(MAX_MB, mine?.limits.max_upload_mb ?? MAX_MB);
  const mb = (file?.size ?? 0) / 1048576;
  const isHeavy = mb > limit;
  const canGo = !!file && !!mine && !isHeavy && !!title.trim() && (!!target || isSlug(slug));

  const publish = async () => {
    if (!file || !mine) return;
    setBusy(true);
    setError('');
    const form = new FormData();
    form.append('title', title.trim());
    form.append('archive', file, 'game.zip');
    if (!target) form.append('slug', slug);
    try {
      const res = await authedFetch(target ? `/api/hosting/update/${target.id}` : '/api/hosting/upload', { method: 'POST', body: form });
      if (!res.ok) {
        setError(await hostingErrorText(res, 'Publishing failed'));
        return;
      }
      const { id, url = target?.url } = (await res.json()) as { id: string; url?: string };
      editor?.postMessage({ type: 'cyoa-published', state, id, url }, origin);
      const card = await pb.collection('games')
        .getList(1, 1, { filter: pb.filter('iframe_url = {:url}', { url }), fields: 'id' })
        .then(({ items }) => items[0]?.id ?? '', () => '');
      if (!card && cover) await keepEditorCover(id, cover);
      setDone({ id, url: url ?? '', card });
    } catch {
      setError('Could not reach the hosting. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const body = () => {
    if (!editor || !origin) return <Alert severity="info">Open this page from the editor: Save / Load, then “Publish”.</Alert>;
    if (trust === 'foreign') return <Alert severity="error">{origin} is not our editor. Nothing was published, you can close this window.</Alert>;
    if (trust === 'failed') return <Alert severity="error">That did not work. Close this window and try again.</Alert>;
    if (done) return (
      <>
        <Typography>Your game is at <Link href={done.url} target="_blank" rel="noopener noreferrer">{done.url.replace(/^https?:\/\/|\/$/g, '')}</Link></Typography>
        <Stack direction="row" flexWrap="wrap" useFlexGap gap={1.5}>
          <Button variant="contained" href={done.card ? `/game/${done.card}` : `/create?tool=card&hosted=${done.id}`} target="_blank">
            {done.card ? 'Open its catalog card' : 'Add it to the catalog'}
          </Button>
          <Button color="inherit" onClick={() => window.close()}>Close</Button>
        </Stack>
        {!done.card && <Typography variant="body2" color="text.secondary">Until then only people with the link find it.</Typography>}
      </>
    );
    if (!signedIn) return <Button variant="contained" onClick={onLogin} sx={{ alignSelf: 'flex-start' }}>Log in first</Button>;
    if (!file) return <Box><Typography sx={{ mb: 1 }}>{step || 'The editor is packing the game…'}</Typography><LinearProgress /></Box>;
    return (
      <>
        <TextField label="Title" value={title} onChange={(e) => { named.current = true; setTitle(e.target.value); }} slotProps={{ htmlInput: { maxLength: 200 } }} />
        {active.length > 0 && (
          <TextField select label="Publish as" value={target?.id ?? NEW} onChange={(e) => setChosen(e.target.value)}>
            <MenuItem value={NEW}>A new game</MenuItem>
            {active.map((g) => <MenuItem key={g.id} value={g.id}>New version of “{g.title}”</MenuItem>)}
          </TextField>
        )}
        {target ? (
          <Typography variant="body2" color="text.secondary">
            {target.url.replace(/^https?:\/\/|\/$/g, '')} will show this version. The one before it stays in My games, you can go back to it.
          </Typography>
        ) : (
          <TextField
            label="Address" value={slug} onChange={(e) => setTypedSlug(e.target.value.toLowerCase())}
            error={!!slug && !isSlug(slug)} helperText={isSlug(slug) ? ' ' : 'At least 3 English letters, numbers or hyphens'}
            slotProps={{ input: { startAdornment: <InputAdornment position="start">{mine?.homepage.replace(/^https?:\/\//, '')}</InputAdornment> } }}
          />
        )}
        {isHeavy && <Alert severity="error">This game takes {Math.round(mb)} MB, the hosting takes {limit} MB. Turn on “Lighter pictures” in the editor.</Alert>}
        <Button variant="contained" disabled={!canGo || busy} onClick={() => void publish()} sx={{ alignSelf: 'flex-start' }}>
          {busy ? 'Publishing…' : target ? 'Publish the new version' : 'Publish'}
        </Button>
        {busy && <LinearProgress />}
      </>
    );
  };

  return (
    <Container maxWidth="sm" sx={{ py: { xs: 4, md: 6 } }}>
      <Paper sx={{ p: { xs: 3, md: 5 }, backgroundImage: 'none' }}>
        <Stack spacing={2.5}>
          <Typography variant="h5" component="h1">{done ? 'Published' : 'Publish your game'}</Typography>
          {body()}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </Paper>
    </Container>
  );
}
