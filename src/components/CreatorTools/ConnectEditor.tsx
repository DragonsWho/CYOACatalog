// Opened in a popup by the CYOA editor, which lives on its own subdomain: gives it a key that opens the
// author's editor drafts and nothing else (server: cyoa_projects.go). Never by itself, only after a click:
// any page can open this popup. The key goes to the origin the server approved, nowhere else.
import { useContext, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Button, Container, Paper, Stack, Typography } from '@mui/material';
import { AuthContext, authedFetch, pb } from '../../pocketbase/pocketbase';

export default function ConnectEditor({ onLogin }: { onLogin: () => void }) {
  const { signedIn } = useContext(AuthContext);
  const [params] = useSearchParams();
  const origin = params.get('origin') ?? '';
  const [state, setState] = useState<'ask' | 'busy' | 'done' | 'refused' | 'failed'>('ask');
  const editor = window.opener as Window | null;
  const user = pb.authStore.record;

  const allow = async () => {
    setState('busy');
    try {
      const res = await authedFetch('/api/custom/cyoa-projects/key', { method: 'POST', body: JSON.stringify({ origin }) });
      if (!res.ok) {
        setState(res.status === 403 ? 'refused' : 'failed');
        return;
      }
      const { key, name, origin: to } = (await res.json()) as { key: string; name: string; origin: string };
      editor?.postMessage({ type: 'cyoa-projects-key', key, name, state: params.get('state') }, to);
      setState('done');
      window.close();
    } catch {
      setState('failed');
    }
  };

  return (
    <Container maxWidth="sm" sx={{ py: { xs: 4, md: 8 } }}>
      <Paper sx={{ p: { xs: 3, md: 5 }, backgroundImage: 'none' }}>
        <Stack spacing={2.5}>
          <Typography variant="h5" component="h1">Keep your CYOA drafts in your account</Typography>
          {!editor || !origin ? (
            <Alert severity="info">Open this page from the editor: Save / Load, then “Connect”.</Alert>
          ) : state === 'refused' ? (
            <Alert severity="error">{origin} is not our editor, so it gets nothing. You can close this window.</Alert>
          ) : state === 'done' ? (
            <Alert severity="success">Connected. You can close this window.</Alert>
          ) : (
            <>
              <Typography>
                The editor at <b>{origin.replace(/^https?:\/\//, '')}</b> will save your projects here and open them on
                your other devices. Only you see them.
              </Typography>
              <Typography color="text.secondary">
                It can read, change and delete your editor drafts. It gets no access to your password, comments,
                published games or anything else.
              </Typography>
              {state === 'failed' && <Alert severity="error">That did not work. Please try again.</Alert>}
              {signedIn ? (
                <Stack direction="row" spacing={1.5} alignItems="center">
                  <Button variant="contained" disabled={state === 'busy'} onClick={() => void allow()}>
                    Connect as {String(user?.name || user?.username || 'me')}
                  </Button>
                  <Button color="inherit" onClick={() => window.close()}>Cancel</Button>
                </Stack>
              ) : (
                <Button variant="contained" onClick={onLogin} sx={{ alignSelf: 'flex-start' }}>Log in first</Button>
              )}
            </>
          )}
        </Stack>
      </Paper>
    </Container>
  );
}
