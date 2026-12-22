// Creator home keeps forms mounted while switching tools, so selected files survive navigation.
import { lazy, Suspense, useContext, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Link,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import LinkIcon from '@mui/icons-material/Link';
import CloudUploadIcon from '@mui/icons-material/CloudUpload';
import EditNoteIcon from '@mui/icons-material/EditNote';
import PhotoCameraIcon from '@mui/icons-material/PhotoCamera';
import ImageIcon from '@mui/icons-material/Image';
import CodeIcon from '@mui/icons-material/Code';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import { AuthContext, authedFetch } from '../../pocketbase/pocketbase';
import SuggestLink from './SuggestLink';
import ManualCreate from './ManualCreate';
import type { HostedGame } from '../Hosting/Hosting';

const Hosting = lazy(() => import('../Hosting/Hosting'));
const ScreenshotStudio = lazy(() => import('../ModeratorPanel/ScreenshotStudio'));
const ImageOptimizer = lazy(() => import('../CreatorTools/ImageOptimizer'));
const TITLES: Record<string, string> = {
  suggest: 'Suggest a game',
  host: 'Host a game',
  games: 'My games',
  card: 'Create a catalog card',
  screenshots: 'Game screenshot',
  images: 'Optimize images',
};
const paths = [
  {
    id: 'suggest',
    title: 'Suggest a game',
    text: 'Send a link or image pages. We’ll prepare the listing.',
    icon: <LinkIcon />,
  },
  {
    id: 'host',
    title: 'Host a game',
    text: 'Get a playable link on your own cyoa.cafe subdomain.',
    icon: <CloudUploadIcon />,
  },
  {
    id: 'card',
    title: 'Create a catalog card',
    text: 'Choose the cover, description and tags yourself.',
    icon: <EditNoteIcon />,
  },
];

export default function AddGamePage() {
  const { user } = useContext(AuthContext);
  return <CreatorHome key={user?.id || 'guest'} />;
}

function CreatorHome() {
  const { signedIn } = useContext(AuthContext);
  const [params, setParams] = useSearchParams();
  const tool = params.get('tool') || '';
  const view = Object.hasOwnProperty.call(TITLES, tool) ? tool : '';
  const [visited, setVisited] = useState<Set<string>>(() => new Set(view ? [view] : []));
  const [editor, setEditor] = useState(false);
  const [seed, setSeed] = useState<HostedGame | undefined>();
  // /create?tool=card&hosted=<id>: a card for a game that has just been published (PublishFromEditor).
  const hosted = params.get('hosted');
  useEffect(() => {
    if (!hosted || !signedIn) return;
    let isCurrent = true;
    authedFetch('/api/hosting/my-games')
      .then((res) => res.json())
      .then(({ games }: { games?: HostedGame[] }) => {
        const game = games?.find(({ id }) => id === hosted);
        if (isCurrent && game) setSeed(game);
      })
      .catch(() => {});
    return () => { isCurrent = false; };
  }, [hosted, signedIn]);
  const open = (id: string) => {
    window.scrollTo(0, 0);
    setVisited((v) => new Set([...v, id]));
    setParams(id ? { tool: id } : {});
  };
  const createCard = (game: HostedGame) => {
    setSeed(game);
    open('card');
  };
  const active = new Set([...visited, view]);

  return (
    <Box
      sx={{
        maxWidth: view === 'card' ? 960 : 840,
        mx: 'auto',
        width: '100%',
        pb: 4,
        '& .MuiButton-root, & .MuiToggleButton-root, & .MuiTab-root': { textTransform: 'none', letterSpacing: 0 },
        '& .MuiButton-root': { borderRadius: 1.5 },
        '& .MuiButton-textPrimary, & .MuiLink-root': { color: '#ff858a' },
        '& .MuiButton-containedPrimary': {
          bgcolor: '#d72841',
          color: '#fff',
          boxShadow: 'none',
          '&:hover': { bgcolor: '#b82135' },
          '&.Mui-disabled': { bgcolor: 'action.disabledBackground', color: 'text.disabled' },
        },
        '& .MuiToggleButtonGroup-root': { gap: 0.75, flexWrap: 'wrap' },
        '& .MuiToggleButtonGroup-root .MuiToggleButton-root': {
          border: '1px solid',
          borderColor: 'divider',
          m: 0,
          px: 1.5,
          borderRadius: 1.5,
          '&.Mui-selected': { color: '#ffafb2', borderColor: '#aa4751', bgcolor: '#3a1e25' },
        },
        '& .MuiPaper-outlined': { bgcolor: '#1b1b1d', borderColor: '#343437', borderRadius: 2.5 },
        '& .MuiOutlinedInput-root': { bgcolor: '#141416', borderRadius: 1.5 },
        '& h1': { letterSpacing: '-.025em' },
        '& a': { textUnderlineOffset: '3px' },
        '& button:focus-visible': { outline: '2px solid #ff858a', outlineOffset: 2 },
      }}
    >
      {view ? (
        <>
          <Button startIcon={<ArrowBackIcon />} onClick={() => open('')} sx={{ mb: 1 }}>
            Add a game
          </Button>
          <Typography variant="h4" component="h1" sx={{ mb: 3, fontSize: { xs: 26, sm: 34 } }}>
            {TITLES[view]}
          </Typography>
        </>
      ) : (
        <>
          <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1} sx={{ mb: 1 }}>
            <Typography variant="h4" component="h1" sx={{ fontSize: { xs: 27, sm: 36 } }}>
              Add a game
            </Typography>
            <Button startIcon={<FolderOpenIcon />} onClick={() => open('games')}>
              My games
            </Button>
          </Stack>
          <Typography color="text.secondary" sx={{ mb: 3 }}>
            {signedIn ? 'Share a find or publish your own CYOA.' : 'Suggest a game or submit a catalog card without an account.'}
          </Typography>
          <Stack spacing={1.5}>
            {paths.map((p) => (
              <Paper
                key={p.id}
                variant="outlined"
                component="button"
                onClick={() => open(p.id)}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: { xs: 1.5, sm: 2.5 },
                  p: { xs: 1.5, sm: 2.25 },
                  width: '100%',
                  bgcolor: '#1b1b1d',
                  color: 'text.primary',
                  textAlign: 'left',
                  cursor: 'pointer',
                  font: 'inherit',
                  borderRadius: 2,
                  '&:hover': { borderColor: 'primary.main', bgcolor: 'action.hover' },
                  '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 3 },
                }}
              >
                <Box
                  sx={{
                    display: 'flex',
                    p: { xs: 1, sm: 1.5 },
                    borderRadius: 2,
                    bgcolor: 'rgba(255, 64, 80, 0.10)',
                    color: 'primary.main',
                  }}
                >
                  {p.icon}
                </Box>
                <Box sx={{ flex: 1 }}>
                  <Typography
                    variant="h6"
                    component="span"
                    sx={{ display: 'block', fontSize: { xs: 17, sm: 19 }, mb: 0.25 }}
                  >
                    {p.title}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {p.text}{p.id === 'host' && !signedIn && ' Sign in required.'}
                  </Typography>
                </Box>
                <ArrowForwardIcon sx={{ color: 'text.secondary', fontSize: 20 }} />
              </Paper>
            ))}
          </Stack>
          <Typography component="h2" variant="h6" sx={{ mt: 3.5, mb: 1.5 }}>
            Creator tools
          </Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, 1fr)' }, gap: 1.5 }}>
            {[
              {
                title: 'Game screenshot',
                text: 'Make a portrait cover from a playable game.',
                icon: <PhotoCameraIcon />,
                action: () => open('screenshots'),
              },
              {
                title: 'Optimize images',
                text: 'Compress images or an ICC project to AVIF.',
                icon: <ImageIcon />,
                action: () => open('images'),
              },
              {
                title: 'Open in ICC2+',
                text: 'Edit and save on cyoa.cafe. Coming soon.',
                icon: <CodeIcon />,
                action: () => setEditor(true),
              },
            ].map((t) => (
              <Paper
                key={t.title}
                component="button"
                variant="outlined"
                onClick={t.action}
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: 'auto 1fr', sm: '1fr' },
                  columnGap: 1.5,
                  alignContent: 'start',
                  p: { xs: 1.5, sm: 2 },
                  textAlign: 'left',
                  bgcolor: '#1b1b1d',
                  borderRadius: 2,
                  color: 'inherit',
                  font: 'inherit',
                  cursor: 'pointer',
                  '&:hover': { borderColor: 'primary.main' },
                }}
              >
                <Box
                  sx={{
                    color: '#ff737b',
                    mb: { xs: 0, sm: 1 },
                    gridRow: { xs: '1/3', sm: 'auto' },
                    alignSelf: 'center',
                  }}
                >
                  {t.icon}
                </Box>
                <Typography fontWeight={600}>{t.title}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                  {t.text}
                </Typography>
              </Paper>
            ))}
          </Box>
          <Stack
            direction="row"
            flexWrap="wrap"
            useFlexGap
            gap={2}
            sx={{
              mt: 2.5,
              fontSize: 14,
              '& a.MuiLink-root': {
                color: 'text.secondary',
                textDecoration: 'none',
                '&:hover': { color: 'white' },
              },
            }}
          >
            <Link href="https://brew.cyoa.cafe/" target="_blank" rel="noopener noreferrer">
              Brew converter ↗
            </Link>
            <Link href="https://youtu.be/HKLyF1No9E0" target="_blank" rel="noopener noreferrer">
              Brew walkthrough ↗
            </Link>
            <Link href="https://imgchest.com/p/ej7mkx9qydl" target="_blank" rel="noopener noreferrer">
              Beginner’s guide ↗
            </Link>
          </Stack>
        </>
      )}
      <Suspense fallback={<CircularProgress aria-label="Loading creator tool" />}>
        {active.has('suggest') && (
          <Box hidden={view !== 'suggest'}>
            <SuggestLink />
          </Box>
        )}
        {(active.has('host') || active.has('games')) && (
          <Box hidden={view !== 'host' && view !== 'games'}>
            <Hosting
              embedded
              gamesOnly={view === 'games'}
              onHost={() => open('host')}
              onCreateCard={createCard}
              onOptimize={() => open('images')}
              onEditor={() => setEditor(true)}
            />
          </Box>
        )}
        {active.has('card') && (
          <Box hidden={view !== 'card'}>
            <ManualCreate initialGame={seed} onSeedUsed={() => setSeed(undefined)} />
          </Box>
        )}
        {/* Capture and image workers release their resources when their tool is closed. */}
        {view === 'screenshots' && <ScreenshotStudio embedded />}
        {view === 'images' && <ImageOptimizer />}
      </Suspense>
      <Dialog open={editor} onClose={() => setEditor(false)} fullWidth maxWidth="sm">
        <DialogTitle>ICC2+ for cyoa.cafe</DialogTitle>
        <DialogContent>
          <Alert severity="info" sx={{ mb: 2 }}>
            The integrated editor is not available yet.
          </Alert>
          <Typography>
            You’ll be able to open a saved project, edit it and save it straight to cyoa.cafe. For now, use the
            current ICC+2 editor and upload the exported game here.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEditor(false)}>Close</Button>
          <Button href="https://hikawasisters.neocities.org/ICCPlus2/" target="_blank" rel="noopener noreferrer">
            Open current ICC+2 ↗
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
