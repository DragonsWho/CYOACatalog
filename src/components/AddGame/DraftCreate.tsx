// Guests stage a single submission locally. Everything a signed-in author types or
// uploads is saved into a game_drafts record as they go – fields with a short debounce, every page
// as its own upload – so a long static survives a closed tab and can be finished later. Publish asks
// the server to build the games record (game_drafts.go) and polls until it's done.

import { lazy, Suspense, useCallback, useContext, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Alert, Box, Button, Checkbox, CircularProgress, FormControlLabel, Paper, Stack,
  TextField, ToggleButton, ToggleButtonGroup, Typography, Dialog, DialogTitle, DialogContent, Tabs, Tab, MenuItem,
} from '@mui/material';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import PhotoCameraIcon from '@mui/icons-material/PhotoCamera';
import type { HostedGame } from '../Hosting/Hosting';
import { authedFetch } from '../../pocketbase/pocketbase';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import AddIcon from '@mui/icons-material/Add';
import { useNavigate, Link as RouterLink } from 'react-router-dom';
import AuthorSelector from '../Add/AuthorSelector';
import TagSelector from '../Add/TagSelector';
import CustomTagSelector from '../Add/CustomTagSelector';
import CardImageCropper from '../Add/CardImageCropper';
import { takeEditorCover } from '../../utils/editorCover';
import {
  AuthContext, type Author, type Tag, type TagCategory,
  authorsCollection, gamesCollection, gamesCollectionPublic, tagCategoriesCollection, tagsCollection,
  pbPublic, gameCanonicalKey,
} from '../../pocketbase/pocketbase';
import { makeBlurPlaceholder } from '../../utils/blurPlaceholder';
import Step from './Step';
import SimilarGames from './SimilarGames';
import type { AddLabFlags } from './lab/addLab';
import DraftPages from './drafts/DraftPages';
import {
  type Draft, type DraftFields, type DraftPage,
  listOpenDrafts, countPages, getDraft, createDraft, updateDraft, deleteDraft, setDraftImage,
  listPages, startPublish, fileUrl, pbErrorText,
} from './drafts/draftsApi';

const ScreenshotStudio = lazy(() => import('../ModeratorPanel/ScreenshotStudio'));

const SAVE_DELAY = 700;
const POLL_MS = 1500;

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

function ago(iso: string): string {
  const s = (Date.now() - new Date(iso.replace(' ', 'T')).getTime()) / 1000;
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

// ── list of cards in progress ────────────────────────────────────────────────

function DraftList({ drafts, counts, onOpen, onNew, onDelete }: {
  drafts: Draft[];
  counts: Record<string, number>;
  onOpen: (d: Draft) => void;
  onNew: () => void;
  onDelete: (d: Draft) => void;
}) {
  const [confirm, setConfirm] = useState<string | null>(null);
  return (
    <Stack spacing={1.5}>
      <Typography variant="body2" color="text.secondary">
        Cards you started are saved here until you publish them – pick one to continue, or start a new one.
      </Typography>
      {drafts.map((d) => (
        <Paper key={d.id} variant="outlined" sx={{ p: 1.5 }}>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Box sx={{ width: 48, height: 64, flexShrink: 0, borderRadius: 0.5, overflow: 'hidden', bgcolor: 'action.hover' }}>
              {d.image && (
                <Box component="img" src={fileUrl(d, d.image)} alt="" loading="lazy" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              )}
            </Box>
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Typography sx={{ fontWeight: 600 }} noWrap>{d.title || 'Untitled card'}</Typography>
              <Typography variant="caption" color="text.secondary" component="div">
                {d.img_or_link === 'link' ? 'Playable link' : `${counts[d.id] ?? '…'} page(s)`} · edited {ago(d.updated)}
                {d.status === 'publishing' && ' · publishing…'}
              </Typography>
              {d.error && <Typography variant="caption" color="error" component="div">{d.error}</Typography>}
            </Box>
            {confirm === d.id ? (
              <Stack direction="row" spacing={0.5} alignItems="center">
                <Typography variant="caption">Delete with all pages?</Typography>
                <Button size="small" color="error" onClick={() => { setConfirm(null); onDelete(d); }}>Delete</Button>
                <Button size="small" onClick={() => setConfirm(null)}>Keep</Button>
              </Stack>
            ) : (
              <Stack direction="row" spacing={0.5}>
                <Button size="small" variant="contained" onClick={() => onOpen(d)}>Continue</Button>
                {d.status === 'editing' && <Button size="small" color="inherit" onClick={() => setConfirm(d.id)}>Delete</Button>}
              </Stack>
            )}
          </Stack>
        </Paper>
      ))}
      <Button variant="outlined" startIcon={<AddIcon />} onClick={onNew} sx={{ alignSelf: 'flex-start' }}>
        Start a new card
      </Button>
    </Stack>
  );
}

// ── the editor ───────────────────────────────────────────────────────────────

export default function DraftCreate({ lab, initialGame, onSeedUsed }: { lab: AddLabFlags; initialGame?: HostedGame; onSeedUsed?: () => void }) {
  const { user, signedIn } = useContext(AuthContext);
  const navigate = useNavigate();

  const [step, setStep] = useState(0);
  const [studio, setStudio] = useState(false);
  const [source, setSource] = useState<'img' | 'link' | 'hosted'>('img');
  const [hosted, setHosted] = useState<HostedGame[]>([]);
  const [hostingError, setHostingError] = useState('');
  const [loadingInit, setLoadingInit] = useState(true);
  const [availableAuthors, setAvailableAuthors] = useState<Author[]>([]);
  const [availableTags, setAvailableTags] = useState<Tag[]>([]);
  const [tagCategories, setTagCategories] = useState<TagCategory[]>([]);
  const [openDrafts, setOpenDrafts] = useState<Draft[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [view, setView] = useState<'list' | 'edit'>('edit');

  // the card being edited
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  draftRef.current = draft;
  const creating = useRef<Promise<string> | null>(null);
  const [pages, setPages] = useState<DraftPage[]>([]);
  const [pagesBusy, setPagesBusy] = useState(false);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [imgOrLink, setImgOrLink] = useState<'img' | 'link'>('img');
  const [iframeUrl, setIframeUrl] = useState('');
  const [authors, setAuthors] = useState<Author[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [customTags, setCustomTags] = useState<Tag[]>([]);
  const [original, setOriginal] = useState(false);
  const [coverBusy, setCoverBusy] = useState(false);
  const [dupGame, setDupGame] = useState<{ id: string; slug?: string; title: string } | null>(null);

  const [saveState, setSaveState] = useState<SaveState>('idle');
  // Cover uploads and text edits both PATCH the draft. Keep their responses in order.
  const writes = useRef(Promise.resolve());
  const pendingRef = useRef<DraftFields>({});
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);

  // ── initial data ──
  useEffect(() => {
    setLoadingInit(true);
    let alive = true;
    (async () => {
      try {
        const [a, t, c, d] = await Promise.all([
          authorsCollection.getFullList(),
          tagsCollection.getFullList(),
          tagCategoriesCollection.getFullList({ expand: 'tags' }),
          user?.id ? listOpenDrafts(user.id) : [],
        ]);
        if (!alive) return;
        setAvailableAuthors(a);
        setAvailableTags(t);
        setTagCategories(c);
        setOpenDrafts(d);
        setView(d.length ? 'list' : 'edit');
        const n = await Promise.all(d.map((x) => countPages(x.id).catch(() => 0)));
        if (alive) setCounts(Object.fromEntries(d.map((x, i) => [x.id, n[i]])));
      } catch (e) {
        if (alive) setError(pbErrorText(e, 'Could not load the form.'));
      } finally {
        if (alive) setLoadingInit(false);
      }
    })();
    return () => { alive = false; };
  }, [signedIn, user?.id]);

  useEffect(() => {
    if (source !== 'hosted' || !signedIn) return;
    setHostingError('');
    let alive = true;
    authedFetch('/api/hosting/my-games').then(async (res) => {
      if (!res.ok) throw new Error('Hosting is unavailable. You can paste a playable link instead.');
      const data = await res.json();
      if (alive) {
        const activeGames = (data.games || []).filter((g: HostedGame) => g.status === 'active');
        setHosted(activeGames);
        if (!activeGames.length) setHostingError('You have no active games. Host a game first or use a playable link.');
      }
    }).catch((e) => { if (alive) setHostingError(e.message); });
    return () => { alive = false; };
  }, [source, signedIn]);

  // ── exact-title duplicate hint (as in the classic form) ──
  useEffect(() => {
    const t = title.trim();
    if (t.length < 2) { setDupGame(null); return; }
    const timer = setTimeout(async () => {
      try {
        const hit = await gamesCollectionPublic.getList(1, 1, {
          filter: pbPublic.filter('title = {:t}', { t }), fields: 'id,slug,title', skipTotal: true,
        });
        setDupGame(hit.items[0] ?? null);
      } catch {
        setDupGame(null);
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [title]);

  // ── saving ──
  const ensureDraft = useCallback(async (): Promise<string> => {
    if (draftRef.current) return draftRef.current.id;
    if (!creating.current) {
      creating.current = (async () => {
        const d = await createDraft(user!.id, {});
        draftRef.current = d;
        setDraft(d);
        return d.id;
      })();
      creating.current.catch(() => { creating.current = null; });
    }
    return creating.current;
  }, [user]);

  const flush = useCallback(() => {
    clearTimeout(timerRef.current);
    writes.current = writes.current.then(async () => {
      const fields = pendingRef.current;
      if (!Object.keys(fields).length) return;
      pendingRef.current = {};
      try {
        const id = await ensureDraft();
        setDraft(await updateDraft(id, fields));
        if (!Object.keys(pendingRef.current).length) setSaveState('saved');
      } catch (e) {
        pendingRef.current = { ...fields, ...pendingRef.current };
        setSaveState('error');
        setError(pbErrorText(e, 'Could not save the card.'));
      }
    });
    return writes.current;
  }, [ensureDraft]);

  const queueSave = useCallback((fields: DraftFields) => {
    if (!signedIn) return;
    pendingRef.current = { ...pendingRef.current, ...fields };
    setSaveState('saving');
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(flush, SAVE_DELAY);
  }, [flush, signedIn]);

  // Save what's typed before leaving the page.
  useEffect(() => () => { void flush(); }, [flush]);

  const tagIds = (std: string[], custom: Tag[]) => Array.from(new Set([...std, ...custom.map((t) => t.id)]));

  // ── load / reset the editor ──
  const resetEditor = () => {
    clearTimeout(timerRef.current);
    pendingRef.current = {};
    creating.current = null;
    draftRef.current = null;
    setDraft(null);
    setPages([]);
    setTitle(''); setDescription(''); setImgOrLink('img'); setSource('img'); setIframeUrl(''); setStep(0); setStudio(false);
    setAuthors([]); setSelectedTags([]); setCustomTags([]); setOriginal(false);
    setError(null); setSaveState('idle');
  };

  const openDraft = async (d: Draft) => {
    resetEditor();
    try {
      const [fresh, ps] = await Promise.all([getDraft(d.id), listPages(d.id)]);
      draftRef.current = fresh;
      setDraft(fresh);
      setPages(ps);
      setTitle(fresh.title || '');
      setDescription(fresh.description || '');
      setImgOrLink(fresh.img_or_link === 'link' ? 'link' : 'img');
      setSource(fresh.img_or_link === 'link' ? 'link' : 'img');
      setIframeUrl(fresh.iframe_url || '');
      setOriginal(!!fresh.original);
      setAuthors(availableAuthors.filter((a) => fresh.authors?.includes(a.id)));
      const std = new Set(tagCategories.flatMap((c) => c.tags));
      setSelectedTags((fresh.tags || []).filter((id) => std.has(id)));
      setCustomTags(availableTags.filter((t) => fresh.tags?.includes(t.id) && !std.has(t.id)));
      if (fresh.error) setError(fresh.error);
      setView('edit');
      if (fresh.status === 'publishing') pollPublish(fresh.id);
    } catch (e) {
      setError(pbErrorText(e, 'Could not open the card.'));
    }
  };

  const useHostedGame = async () => {
    if (!initialGame || pagesBusy || coverBusy || publishing) return;
    await flush();
    if (Object.keys(pendingRef.current).length) return;
    if (draft) setOpenDrafts(ds => [...ds.filter(d => d.id !== draft.id), draft]);
    resetEditor();
    setTitle(initialGame.title); setDescription(initialGame.description || '');
    setImgOrLink('link'); setSource('link'); setIframeUrl(initialGame.url);
    queueSave({ title: initialGame.title, description: initialGame.description || '', img_or_link: 'link', iframe_url: initialGame.url });
    const cover = takeEditorCover(initialGame.id);
    if (cover) void onCover(cover);
    setView('edit');
    onSeedUsed?.();
  };

  const seedPrompt = initialGame && <Alert severity="info" sx={{ mb: 2 }} action={<Button onClick={useHostedGame} disabled={publishing || pagesBusy || coverBusy || saveState === 'saving'}>Start card</Button>} onClose={onSeedUsed}>Start a new card for “{initialGame.title}”? Other drafts will be kept.</Alert>;

  const backToList = async () => {
    await flush();
    if (Object.keys(pendingRef.current).length) return;
    if (user?.id) {
      const d = await listOpenDrafts(user.id).catch(() => openDrafts);
      setOpenDrafts(d);
      const n = await Promise.all(d.map((x) => countPages(x.id).catch(() => 0)));
      setCounts(Object.fromEntries(d.map((x, i) => [x.id, n[i]])));
    }
    resetEditor();
    setView('list');
  };

  const removeDraft = async (d: Draft) => {
    try {
      await deleteDraft(d.id);
      setOpenDrafts((ds) => ds.filter((x) => x.id !== d.id));
    } catch (e) {
      setError(pbErrorText(e, 'Could not delete the card.'));
    }
  };

  const [guestCover, setGuestCover] = useState<File | null>(null);
  const [localPreview, setLocalPreview] = useState('');
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => {
    if (!guestCover) { setLocalPreview(''); return; }
    const src = URL.createObjectURL(guestCover);
    setLocalPreview(src);
    return () => URL.revokeObjectURL(src);
  }, [guestCover]);
  const coverUrl = draft?.image ? fileUrl(draft, draft.image) : localPreview;

  const onCover = async (file: File | null) => {
    if (!file) return;
    if (!signedIn) { setGuestCover(file); return; }
    setCoverBusy(true);
    writes.current = writes.current.then(async () => {
      try {
        const id = await ensureDraft();
        const b64 = await makeBlurPlaceholder(file).catch(() => null);
        setDraft(await setDraftImage(id, file, b64));
      } catch (e) {
        setError(pbErrorText(e, 'Could not upload the card image.'));
      } finally {
        setCoverBusy(false);
      }
    });
    return writes.current;
  };

  // ── publish ──
  const required = tagCategories.filter(c => c.min_tags > 0);
  const missing = required.filter(c => selectedTags.filter(id => c.tags.includes(id)).length < c.min_tags);
  const validate = (): string[] => {
    const p: string[] = [];
    if (!title.trim()) p.push('Add a title (Details).');
    if (!description.trim()) p.push('Add a description (Details).');
    if (imgOrLink === 'img' && pages.length === 0) p.push('Upload at least one page (Details).');
    if (imgOrLink === 'img' && pagesBusy) p.push('Wait until all pages are ready, and split any page that is too tall (Details).');
    if (imgOrLink === 'link') {
      try {
        const url = new URL(iframeUrl);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error();
      } catch {
        p.push('Add a valid http:// or https:// game link in Details.');
      }
    }
    if (!signedIn && imgOrLink === 'img' && (pages.length > 100 ||
      pages.reduce((n, page) => n + page.size, guestCover?.size ?? 0) > 90 * 1048576)) {
      p.push('Guest cards can include up to 100 pages and 90 MB total. Sign in for larger games.');
    }
    if (!coverUrl) p.push('Add a card image (Details).');
    if (missing.length) p.push('Choose tags for ' + missing.map(c => c.name).join(', ') + '.');
    else if (selectedTags.length === 0 && customTags.length === 0) p.push('Pick at least one tag (Tags).');
    return p;
  };

  const finishPublished = async (gameId: string) => {
    try {
      const g = await gamesCollection.getOne(gameId, { fields: 'id,slug' });
      navigate(`/game/${gameCanonicalKey(g)}`);
    } catch {
      navigate(`/game/${gameId}`);
    }
  };

  const pollPublish = async (id: string) => {
    setPublishing(true);
    const started = Date.now();
    try {
      while (Date.now() - started < 15 * 60_000) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        const d = await getDraft(id);
        setDraft(d);
        if (d.status === 'published' && d.game) { await finishPublished(d.game); return; }
        if (d.status === 'editing') { setError(d.error || 'Publishing failed. Please try again.'); return; }
      }
      setError('Publishing is taking unusually long. Check back in a few minutes – the card will show up in your profile.');
    } catch (e) {
      setError(pbErrorText(e, 'Lost track of the publish – reload the page to check.'));
    } finally {
      setPublishing(false);
    }
  };

  const publish = async () => {
    setError(null);
    const problems = validate();
    if (problems.length) { setError(problems.join('\n')); return; }
    try {
      if (!signedIn) {
        if (!guestCover || publishing) return;
        setPublishing(true);
        const body = new FormData();
        body.set('mode', 'card');
        body.set('kind', imgOrLink === 'img' ? 'static' : 'interactive');
        body.set('title', title);
        body.set('description', description);
        body.set('image', guestCover);
        for (const id of tagIds(selectedTags, customTags)) body.append('tags', id);
        for (const author of authors) body.append('authors', author.id);
        if (imgOrLink === 'link') body.set('source_url', iframeUrl.trim());
        else for (const page of pages) body.append('pages', page.localFile!);
        const res = await fetch('/api/create/guest', { method: 'POST', body });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) throw new Error(data?.message || 'Could not submit your card. Try again.');
        resetEditor();
        setGuestCover(null);
        setSubmitted(true);
        window.scrollTo(0, 0);
        return;
      }
      await flush();
      if (Object.keys(pendingRef.current).length) return;
      const id = await ensureDraft();
      const res = await startPublish(id);
      if (res.status === 'published' && res.game) { await finishPublished(res.game); return; }
      await pollPublish(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Submission failed.');
    } finally {
      if (!signedIn) setPublishing(false);
    }
  };

  // Leaving mid-upload or with unsaved typing loses work: ask first.
  const unsafe = (!signedIn && !!(title || description || guestCover || pages.length || iframeUrl || selectedTags.length || authors.length || customTags.length)) || pagesBusy || coverBusy || saveState === 'saving' || saveState === 'error';
  useEffect(() => {
    if (!unsafe) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsafe]);

  // ── render ──
  if (submitted) {
    return <Alert severity="success" action={<Button onClick={() => setSubmitted(false)}>Create another</Button>}>
      Card submitted for review. A moderator will check it before it appears in the catalog.
    </Alert>;
  }
  if (loadingInit) {
    return <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>;
  }
  if (view === 'list') {
    return (
      <>
        {seedPrompt}
        {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}
        <DraftList
          drafts={openDrafts}
          counts={counts}
          onOpen={openDraft}
          onNew={() => { resetEditor(); setView('edit'); }}
          onDelete={removeDraft}
        />
      </>
    );
  }

  const changeStep = (next: number) => {
    setStep(next);
    window.scrollTo(0, 0);
  };
  const reviewTagIds = new Set(tagIds(selectedTags, customTags));
  const problems = validate();
  const locked = publishing || draft?.status === 'publishing';

  return (
    <Box>
      {seedPrompt}
      <Tabs
        value={step}
        onChange={(_, v: number) => changeStep(v)}
        variant="fullWidth"
        sx={{ mb: 3 }}
        aria-label="Catalog card steps"
      >
        {['Details', 'Tags', 'Review'].map((label, i) => (
          <Tab key={label} sx={{ minWidth: 0, px: 0.5 }} label={`${i + 1} · ${label}`} />
        ))}
      </Tabs>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2 }}>
        {openDrafts.length > 0 && (
          <Button
            size="small"
            startIcon={<ArrowBackIcon />}
            onClick={backToList}
            disabled={locked || pagesBusy || coverBusy || saveState === 'saving'}
          >
            Cards in progress
          </Button>
        )}
        <Typography
          variant="caption"
          color={saveState === 'error' ? 'error' : 'text.secondary'}
          sx={{ ml: 'auto' }}
        >
          {saveState === 'saving' && 'Saving…'}
          {saveState === 'saved' && 'Saved – you can close this page and finish later'}
          {saveState === 'error' && 'Not saved'}
          {!signedIn && 'Guest card · Changes stay on this page until you submit for review.'}
          {signedIn && saveState === 'idle' && (draft ? 'Saved draft' : 'Your progress is saved automatically')}
        </Typography>
      </Stack>

      <Stack spacing={2} sx={{ pointerEvents: locked ? 'none' : undefined, opacity: locked ? 0.6 : 1 }}>
        <Box hidden={step !== 0}>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1fr) 304px' },
              gap: 2,
              alignItems: 'start',
            }}
          >
            <Stack spacing={2} sx={{ minWidth: 0 }}>
              <Step title="Game source">
                <ToggleButtonGroup
                  value={source}
                  exclusive
                  size="small"
                  aria-label="Game source"
                  sx={{
                    mb: 2,
                    width: '100%',
                    '&.MuiToggleButtonGroup-root .MuiToggleButton-root': {
                      flex: 1,
                      px: 0.5,
                      fontSize: { xs: 12, sm: 14 },
                      whiteSpace: 'nowrap',
                    },
                  }}
                  onChange={(_, v) => {
                    if (v) {
                      setSource(v);
                      setImgOrLink(v === 'img' ? 'img' : 'link');
                      queueSave({ img_or_link: v === 'img' ? 'img' : 'link' });
                    }
                  }}
                >
                  <ToggleButton value="img">Image pages</ToggleButton>
                  <ToggleButton value="link">Playable link</ToggleButton>
                  {signedIn && <ToggleButton value="hosted">My games</ToggleButton>}
                </ToggleButtonGroup>
                {source === 'hosted' ? (
                  <Stack spacing={1.5}>
                    {hostingError && <Alert severity="info">{hostingError}</Alert>}
                    <TextField
                      select
                      label="Hosted game"
                      value={hosted.some((g) => g.url === iframeUrl) ? iframeUrl : ''}
                      onChange={(e) => {
                        const g = hosted.find((x) => x.url === e.target.value);
                        if (!g) return;
                        setIframeUrl(g.url);
                        const fields: DraftFields = { iframe_url: g.url, img_or_link: 'link' };
                        const previous = hosted.find((x) => x.url === iframeUrl);
                        if (!title.trim() || title === previous?.title) {
                          setTitle(g.title);
                          fields.title = g.title;
                        }
                        if (!description.trim() || description === previous?.description) {
                          setDescription(g.description || '');
                          fields.description = g.description || '';
                        }
                        queueSave(fields);
                      }}
                    >
                      <MenuItem value="" disabled>
                        Choose a hosted game
                      </MenuItem>
                      {hosted.map((g) => (
                        <MenuItem key={g.id} value={g.url}>
                          {g.title}
                        </MenuItem>
                      ))}
                    </TextField>
                    {iframeUrl && (
                      <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                        {iframeUrl}
                      </Typography>
                    )}
                  </Stack>
                ) : imgOrLink === 'link' ? (
                  <TextField
                    fullWidth
                    label="Link to the playable game"
                    placeholder="https://yourname.cyoa.cafe/your-game/"
                    value={iframeUrl}
                    type="url"
                    inputProps={{ inputMode: 'url' }}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => {
                      setIframeUrl(e.target.value);
                      queueSave({ iframe_url: e.target.value });
                    }}
                  />
                ) : (
                  <DraftPages
                    guest={!signedIn}
                    pages={pages}
                    setPages={setPages}
                    ensureDraft={ensureDraft}
                    onBusyChange={setPagesBusy}
                  />
                )}
              </Step>

              <Step title="Catalog details">
                <Stack spacing={2}>
                  <TextField
                    fullWidth
                    label="Title"
                    value={title}
                    required
                    onChange={(e: ChangeEvent<HTMLInputElement>) => {
                      setTitle(e.target.value);
                      queueSave({ title: e.target.value });
                    }}
                  />
                  {lab.similar && <SimilarGames title={title} kind={imgOrLink} />}
                  {!lab.similar && dupGame && (
                    <Alert severity="warning" sx={{ mt: -1 }}>
                      A game called “{dupGame.title}” already exists —{' '}
                      <RouterLink
                        to={`/game/${gameCanonicalKey(dupGame)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        open it
                      </RouterLink>{' '}
                      to make sure this isn’t a duplicate. You can still add it.
                    </Alert>
                  )}
                  <TextField
                    fullWidth
                    label="Description"
                    required
                    multiline
                    rows={3}
                    placeholder="What is this CYOA about? A couple of sentences is plenty."
                    value={description}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => {
                      setDescription(e.target.value);
                      queueSave({ description: e.target.value });
                    }}
                  />
                </Stack>
              </Step>
            </Stack>
            <Paper variant="outlined" sx={{ p: 2.25, position: { md: 'sticky' }, top: 84, minWidth: 0 }}>
              <Typography variant="subtitle1" fontWeight={600} mb={1.5}>
                Card preview
              </Typography>
              <Stack
                direction={{ xs: 'row', md: 'column' }}
                alignItems={{ xs: 'center', md: 'stretch' }}
                gap={1.5}
                mb={2}
              >
                <Box
                  sx={{
                    width: { xs: 86, md: 160 },
                    flexShrink: 0,
                    mx: { md: 'auto' },
                    aspectRatio: '3/4',
                    borderRadius: 1.5,
                    overflow: 'hidden',
                    display: 'grid',
                    placeItems: 'center',
                    bgcolor: '#121214',
                    border: '1px dashed',
                    borderColor: coverUrl ? 'transparent' : '#505054',
                  }}
                >
                  {coverUrl ? (
                    <Box
                      component="img"
                      src={coverUrl}
                      alt="Card image"
                      sx={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : (
                    <Stack alignItems="center" color="text.secondary" spacing={0.5}>
                      <ImageOutlinedIcon sx={{ fontSize: 32 }} />
                      <Typography variant="caption">Cover · 3:4</Typography>
                    </Stack>
                  )}
                </Box>
                <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <Typography fontWeight={600} noWrap>
                    {title || 'Untitled card'}
                  </Typography>
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{
                      display: '-webkit-box',
                      WebkitLineClamp: 3,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                    }}
                  >
                    {description || 'Your description will appear here.'}
                  </Typography>
                </Box>
              </Stack>
              <Stack spacing={1} sx={{ '& label .MuiButton-root': { width: '100%' } }}>
                {imgOrLink === 'link' && (
                  <Button
                    startIcon={<PhotoCameraIcon />}
                    variant="outlined"
                    disabled={coverBusy}
                    onClick={() => setStudio(true)}
                  >
                    Take a game screenshot
                  </Button>
                )}
                <CardImageCropper
                  key={coverUrl || 'empty'}
                  onImageChange={onCover}
                  buttonText={coverUrl ? 'Replace cover' : 'Upload cover'}
                />
                {coverBusy && (
                  <Typography variant="caption" role="status">
                    Saving cover…
                  </Typography>
                )}
              </Stack>
            </Paper>
          </Box>
        </Box>
        <Box hidden={step !== 1}>
          <Step title="Author & tags">
            <Stack spacing={2}>
              <AuthorSelector
                allowCreate={signedIn}
                value={authors}
                onChange={(a) => {
                  setAuthors(a);
                  queueSave({ authors: a.map((x) => x.id) });
                }}
                availableAuthors={availableAuthors}
                onAuthorsChange={() => {
                  authorsCollection
                    .getFullList()
                    .then(setAvailableAuthors)
                    .catch(() => undefined);
                }}
              />
              <Box>
                <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
                  <Typography fontWeight={600}>Required tags</Typography>
                  <Typography variant="body2" color={missing.length ? 'text.secondary' : 'success.main'}>
                    {required.length - missing.length} / {required.length} complete
                  </Typography>
                </Stack>
                <TagSelector
                  grouped
                  categories={tagCategories}
                  selectedTags={selectedTags}
                  onTagsChange={(t) => {
                    setSelectedTags(t);
                    queueSave({ tags: tagIds(t, customTags) });
                  }}
                />
              </Box>
              {signedIn && <Box>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                  Missing a tag? Add your own:
                </Typography>
                <CustomTagSelector
                  value={customTags}
                  onChange={(t) => {
                    setCustomTags(t);
                    queueSave({ tags: tagIds(selectedTags, t) });
                  }}
                  availableTags={availableTags}
                  onTagsChange={setAvailableTags}
                />
              </Box>}
            </Stack>
          </Step>
        </Box>
        <Box hidden={step !== 2}>
          <Paper variant="outlined" sx={{ p: 2.5, mb: 2 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              {coverUrl && (
                <Box
                  component="img"
                  alt="Catalog cover preview"
                  src={coverUrl}
                  sx={{ width: 150, aspectRatio: '3 / 4', objectFit: 'cover', borderRadius: 1 }}
                />
              )}
              <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                <Typography variant="h5">{title || 'Untitled card'}</Typography>
                {authors.length > 0 && (
                  <Typography color="text.secondary">By {authors.map((a) => a.name).join(', ')}</Typography>
                )}
                <Typography sx={{ whiteSpace: 'pre-wrap', my: 1 }}>{description}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                  {imgOrLink === 'link' ? iframeUrl : `${pages.length} image pages`}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                  {availableTags
                    .filter((t) => reviewTagIds.has(t.id))
                    .map((t) => t.name)
                    .join(' · ')}
                </Typography>
              </Box>
            </Stack>
            {problems.length > 0 && (
              <Alert severity="info" sx={{ mt: 2 }}>
                <Typography variant="body2">Still needed:</Typography>
                {problems.map((p) => (
                  <Typography variant="body2" key={p}>
                    {p}
                  </Typography>
                ))}
              </Alert>
            )}
          </Paper>
          {signedIn && <Paper variant="outlined" sx={{ p: { xs: 2, sm: 2.5 } }}>
            <FormControlLabel
              control={
                <Checkbox
                  checked={original}
                  onChange={(e) => {
                    setOriginal(e.target.checked);
                    queueSave({ original: e.target.checked });
                  }}
                />
              }
              label={
                <Box>
                  <Typography variant="body2">I’m the author releasing a new game</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                    Original releases are pinned for five days.
                  </Typography>
                </Box>
              }
              sx={{ alignItems: 'flex-start', m: 0 }}
            />
          </Paper>}
        </Box>
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mt: 2, whiteSpace: 'pre-wrap' }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {saveState === 'error' && <Button onClick={flush}>Retry save</Button>}
      <Stack direction="row" justifyContent="flex-end" gap={1.5} mt={2.5}>
        {step > 0 && (
          <Button color="inherit" onClick={() => changeStep(step - 1)}>
            Back
          </Button>
        )}
        {step < 2 ? (
          <Button variant="contained" sx={{ px: 3 }} onClick={() => changeStep(step + 1)} disabled={locked}>
            {step === 0 ? 'Choose tags' : 'Review card'}
          </Button>
        ) : (
          <Button
            variant="contained"
            size="large"
            disabled={locked || pagesBusy || coverBusy || saveState === 'saving' || problems.length > 0}
            onClick={publish}
          >
            {locked ? (
              <>
                <CircularProgress size={22} sx={{ mr: 1.5 }} color="inherit" />
                {signedIn ? 'Publishing…' : 'Submitting…'}
              </>
            ) : (
              signedIn ? 'Add game to catalog' : 'Submit for review'
            )}
          </Button>
        )}
      </Stack>
      <Dialog open={studio} onClose={() => setStudio(false)} fullScreen>
        <DialogTitle>
          <Stack direction="row" justifyContent="space-between">
            Game screenshot<Button onClick={() => setStudio(false)}>Back to card</Button>
          </Stack>
        </DialogTitle>
        <DialogContent>
          <Suspense fallback={<CircularProgress />}>
            {studio && (
              <ScreenshotStudio
                embedded
                initialUrl={iframeUrl}
                onUseCover={(file) => {
                  void onCover(file);
                  setStudio(false);
                }}
              />
            )}
          </Suspense>
        </DialogContent>
      </Dialog>
      {pagesBusy && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1, textAlign: 'center' }}>
          Finish preparing or splitting your pages before submitting.
        </Typography>
      )}
    </Box>
  );
}
