// "Create a catalog card" with cards in progress. Everything the author types or
// uploads is saved into a game_drafts record as they go – fields with a short debounce, every page
// as its own upload – so a long static survives a closed tab and can be finished later. Publish asks
// the server to build the games record (game_drafts.go) and polls until it's done.

import { useCallback, useContext, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Alert, Box, Button, Checkbox, CircularProgress, FormControlLabel, Link, Paper, Stack,
  TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import AddIcon from '@mui/icons-material/Add';
import { useNavigate, Link as RouterLink } from 'react-router-dom';
import AuthorSelector from '../Add/AuthorSelector';
import TagSelector from '../Add/TagSelector';
import CustomTagSelector from '../Add/CustomTagSelector';
import CardImageCropper from '../Add/CardImageCropper';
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

export default function DraftCreate({ lab }: { lab: AddLabFlags }) {
  const { user, signedIn } = useContext(AuthContext);
  const navigate = useNavigate();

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
  const pendingRef = useRef<DraftFields>({});
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);

  // ── initial data ──
  useEffect(() => {
    if (!signedIn || !user?.id) { setLoadingInit(false); return; }
    let alive = true;
    (async () => {
      try {
        const [a, t, c, d] = await Promise.all([
          authorsCollection.getFullList(),
          tagsCollection.getFullList(),
          tagCategoriesCollection.getFullList({ expand: 'tags' }),
          listOpenDrafts(user.id),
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
        const fields = { ...pendingRef.current };
        pendingRef.current = {};
        const d = await createDraft(user!.id, fields);
        draftRef.current = d;
        setDraft(d);
        return d.id;
      })();
      creating.current.catch(() => { creating.current = null; });
    }
    return creating.current;
  }, [user]);

  const flush = useCallback(async () => {
    clearTimeout(timerRef.current);
    const fields = pendingRef.current;
    if (!Object.keys(fields).length) return;
    pendingRef.current = {};
    setSaveState('saving');
    try {
      const id = await ensureDraft();
      if (Object.keys(fields).length) setDraft(await updateDraft(id, fields));
      setSaveState('saved');
    } catch (e) {
      pendingRef.current = { ...fields, ...pendingRef.current };
      setSaveState('error');
      setError(pbErrorText(e, 'Could not save the card.'));
    }
  }, [ensureDraft]);

  const queueSave = useCallback((fields: DraftFields) => {
    pendingRef.current = { ...pendingRef.current, ...fields };
    setSaveState('saving');
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(flush, SAVE_DELAY);
  }, [flush]);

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
    setTitle(''); setDescription(''); setImgOrLink('img'); setIframeUrl('');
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

  const backToList = async () => {
    await flush();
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

  // ── cover ──
  const onCover = async (file: File | null) => {
    if (!file) return;
    setCoverBusy(true);
    try {
      const id = await ensureDraft();
      const b64 = await makeBlurPlaceholder(file).catch(() => null);
      setDraft(await setDraftImage(id, file, b64));
    } catch (e) {
      setError(pbErrorText(e, 'Could not upload the card image.'));
    } finally {
      setCoverBusy(false);
    }
  };

  // ── publish ──
  const validate = (): string[] => {
    const p: string[] = [];
    if (!title.trim()) p.push('Add a title (step 1).');
    if (!description.trim()) p.push('Add a description (step 1).');
    if (imgOrLink === 'img' && pages.length === 0) p.push('Upload at least one page (step 2).');
    if (imgOrLink === 'img' && pagesBusy) p.push('Wait until all pages are uploaded, and split any page that is too tall (step 2).');
    if (imgOrLink === 'link' && !iframeUrl.trim()) p.push('Add the link to the playable game (step 2).');
    if (!draft?.image) p.push('Add a card image (step 3).');
    for (const c of tagCategories) {
      const ids = c.expand?.tags?.map((t) => t.id) || c.tags;
      if (selectedTags.filter((id) => ids.includes(id)).length < c.min_tags) {
        p.push(`${c.name} needs at least ${c.min_tags} tag(s) (step 4).`);
      }
    }
    if (selectedTags.length === 0 && customTags.length === 0) p.push('Pick at least one tag (step 4).');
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
      await flush();
      const id = await ensureDraft();
      const res = await startPublish(id);
      if (res.status === 'published' && res.game) { await finishPublished(res.game); return; }
      await pollPublish(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Publishing failed.');
    }
  };

  // Leaving mid-upload or with unsaved typing loses work: ask first.
  const unsafe = pagesBusy || coverBusy || saveState === 'saving';
  useEffect(() => {
    if (!unsafe) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsafe]);

  // ── render ──
  if (!signedIn) {
    return (
      <Alert severity="info">
        <Link component={RouterLink} to="/login">Log in</Link> to add a game to the catalog.
      </Alert>
    );
  }
  if (loadingInit) {
    return <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>;
  }
  if (view === 'list') {
    return (
      <>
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

  const locked = publishing || draft?.status === 'publishing';

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2 }}>
        {openDrafts.length > 0 && (
          <Button size="small" startIcon={<ArrowBackIcon />} onClick={backToList} disabled={locked}>
            Cards in progress
          </Button>
        )}
        <Typography variant="caption" color={saveState === 'error' ? 'error' : 'text.secondary'} sx={{ ml: 'auto' }}>
          {saveState === 'saving' && 'Saving…'}
          {saveState === 'saved' && 'Saved – you can close this page and finish later'}
          {saveState === 'error' && 'Not saved'}
          {saveState === 'idle' && (draft ? 'Saved draft' : 'Your progress is saved automatically')}
        </Typography>
      </Stack>

      <Stack spacing={2} sx={{ pointerEvents: locked ? 'none' : undefined, opacity: locked ? 0.6 : 1 }}>
        <Step n={1} title="The basics">
          <Stack spacing={2}>
            <TextField
              fullWidth label="Title" value={title} required
              onChange={(e: ChangeEvent<HTMLInputElement>) => { setTitle(e.target.value); queueSave({ title: e.target.value }); }}
            />
            {lab.similar && <SimilarGames title={title} kind={imgOrLink} />}
            {!lab.similar && dupGame && (
              <Alert severity="warning" sx={{ mt: -1 }}>
                A game called “{dupGame.title}” already exists —{' '}
                <RouterLink to={`/game/${gameCanonicalKey(dupGame)}`} target="_blank" rel="noopener noreferrer">open it</RouterLink>{' '}
                to make sure this isn’t a duplicate. You can still add it.
              </Alert>
            )}
            <TextField
              fullWidth label="Description" required multiline rows={3}
              placeholder="What is this CYOA about? A couple of sentences is plenty."
              value={description}
              onChange={(e: ChangeEvent<HTMLInputElement>) => { setDescription(e.target.value); queueSave({ description: e.target.value }); }}
            />
          </Stack>
        </Step>

        <Step
          n={2}
          title="How do people play it?"
          hint="Image pages: upload the CYOA as pictures, readable right on the game page. Playable link: the game runs on another site (or your cyoa.cafe hosting) and opens in a frame."
        >
          <ToggleButtonGroup
            value={imgOrLink} exclusive size="small" sx={{ mb: 2 }}
            onChange={(_, v) => { if (v) { setImgOrLink(v); queueSave({ img_or_link: v }); } }}
          >
            <ToggleButton value="img">Image pages</ToggleButton>
            <ToggleButton value="link">Playable link</ToggleButton>
          </ToggleButtonGroup>
          {imgOrLink === 'link' ? (
            <TextField
              fullWidth label="Link to the playable game" placeholder="https://yourname.cyoa.cafe/your-game/"
              value={iframeUrl} type="url" inputProps={{ inputMode: 'url' }}
              onChange={(e: ChangeEvent<HTMLInputElement>) => { setIframeUrl(e.target.value); queueSave({ iframe_url: e.target.value }); }}
            />
          ) : (
            <DraftPages
              pages={pages}
              setPages={setPages}
              ensureDraft={ensureDraft}
              onBusyChange={setPagesBusy}
            />
          )}
        </Step>

        <Step n={3} title="Card image" hint="The cover players see in the catalog. Vertical ~3:4 crops look best.">
          {draft?.image && (
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1.5 }}>
              <Box component="img" src={fileUrl(draft, draft.image)} alt="Card image" sx={{ width: 72, borderRadius: 0.5 }} />
              <Typography variant="caption" color="text.secondary">Current card image – upload another to replace it.</Typography>
            </Stack>
          )}
          <CardImageCropper onImageChange={onCover} buttonText={draft?.image ? 'Replace card image' : 'Upload card image'} />
          {coverBusy && <Typography variant="caption" color="text.secondary">Uploading…</Typography>}
        </Step>

        <Step n={4} title="Author & tags" hint="Credit the author (even if it's you!) and tag the game so people can find it.">
          <Stack spacing={2}>
            <AuthorSelector
              value={authors}
              onChange={(a) => { setAuthors(a); queueSave({ authors: a.map((x) => x.id) }); }}
              availableAuthors={availableAuthors}
              onAuthorsChange={() => { authorsCollection.getFullList().then(setAvailableAuthors).catch(() => undefined); }}
            />
            <Box>
              <TagSelector
                selectedTags={selectedTags}
                onTagsChange={(t) => { setSelectedTags(t); queueSave({ tags: tagIds(t, customTags) }); }}
              />
            </Box>
            <Box>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Missing a tag? Add your own:</Typography>
              <CustomTagSelector
                value={customTags}
                onChange={(t) => { setCustomTags(t); queueSave({ tags: tagIds(selectedTags, t) }); }}
                availableTags={availableTags}
                onTagsChange={setAvailableTags}
              />
            </Box>
          </Stack>
        </Step>

        <Paper variant="outlined" sx={{ p: { xs: 2, sm: 2.5 } }}>
          <FormControlLabel
            control={<Checkbox checked={original} onChange={(e) => { setOriginal(e.target.checked); queueSave({ original: e.target.checked }); }} />}
            label={
              <Box>
                <Typography variant="body2">This is a new game, not a repost</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                  Tick this only if you're the author releasing it here. New releases get pinned to the top of the
                  front page for 5 days, so repost floods don't bury them.
                </Typography>
              </Box>
            }
            sx={{ alignItems: 'flex-start', m: 0 }}
          />
        </Paper>
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mt: 2, whiteSpace: 'pre-wrap' }} onClose={() => setError(null)}>{error}</Alert>
      )}

      <Button
        variant="contained" size="large" fullWidth sx={{ mt: 2 }}
        disabled={locked || pagesBusy || coverBusy}
        onClick={publish}
      >
        {locked ? <><CircularProgress size={22} sx={{ mr: 1.5 }} color="inherit" />Publishing…</> : 'Add game to catalog'}
      </Button>
      {pagesBusy && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1, textAlign: 'center' }}>
          Pages are still uploading or waiting to be split – publishing unlocks when they're done.
        </Typography>
      )}
    </Box>
  );
}
