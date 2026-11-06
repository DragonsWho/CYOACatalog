// /notebook-lab — prototype of the site-wide Notebook (calculator + notes) on three kinds of pages:
// a catalog feed, a static game (real lab bundle, tap-to-pick), an interactive game. Data lives in
// the lab's own localStorage key. Concept: wiki/reports/2026-10-12_notebook-concept-v2.md.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Box, Button, ButtonBase, Chip, Collapse, Container, IconButton, Stack, Tooltip, Typography, alpha, useTheme } from '@mui/material';
import BookmarkAddOutlined from '@mui/icons-material/BookmarkAddOutlined';
import MenuBook from '@mui/icons-material/MenuBookOutlined';
import { gamesCollectionPublic } from '../../pocketbase/pocketbase';
import { getRatingTagIds } from '../../utils/ratingTags';
import { BundleManifest, fetchManifest, fileUrl } from '../StaticViewer/bundle';
import NotebookFrame, { NbCtx, nbToast } from './Notebook';
import StaticGame, { JumpFn } from './StaticGame';
import { GameMeta, addNote, chipToken, importOldSave, resetLab, touchGame, useNb } from './store';

const BUNDLES = [
  { key: 'lab3-crisis-worlds', label: 'Crisis Worlds', hint: 'cards with prices' },
  { key: 'lab4-royal-academy', label: 'Royal Academy', hint: 'picture cards' },
  { key: 'lab2-endless-dusk', label: 'Endless Dusk', hint: '9 translations' },
  { key: 'lab2-magic-academia', label: 'Magic Academia', hint: '102 heavy pages' },
];
type Scene = 'home' | 'static' | 'interactive';

export default function NotebookLab() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const scene = (params.get('scene') as Scene) || 'home';
  const key = params.get('key') || BUNDLES[0].key;
  const d = useNb();
  const [deskSignal, setDeskSignal] = useState(0);

  // ---- static: manifest
  const [manifest, setManifest] = useState<BundleManifest | null>(null);
  const [mErr, setMErr] = useState(false);
  useEffect(() => {
    if (scene !== 'static') return undefined;
    let off = false;
    setManifest(null); setMErr(false);
    fetchManifest(key).then((m) => { if (!off) { if (m) setManifest(m); else setMErr(true); } }).catch(() => !off && setMErr(true));
    return () => { off = true; };
  }, [scene, key]);

  // ---- interactive: game record
  const gid = params.get('game');
  // tap-to-count on the static picture: parked for later (fragile on art pages / price signs) – ?picks=1 turns it on
  const tap = params.get('picks') === '1';
  const [iGame, setIGame] = useState<GameMeta | null>(null);
  useEffect(() => {
    if (scene !== 'interactive' || !gid) { setIGame(null); return undefined; }
    let off = false;
    gamesCollectionPublic.getOne(gid, { fields: 'id,collectionId,title,image' }).then((g) => {
      if (off) return;
      const meta: GameMeta = {
        id: g.id, title: g.title, kind: 'interactive', href: `/notebook-lab?scene=interactive&game=${g.id}`,
        cover: g.image ? `/api/files/${g.collectionId}/${g.id}/${g.image}` : undefined,
      };
      touchGame(meta);
      setIGame(meta);
    }).catch(() => !off && setIGame(null));
    return () => { off = true; };
  }, [scene, gid]);

  const sGame = useMemo<GameMeta | null>(() => {
    if (scene !== 'static' || !manifest) return null;
    return {
      id: manifest.game ?? `bundle:${manifest.key}`, title: manifest.title, kind: 'static', pages: manifest.pages.length,
      href: `/notebook-lab?scene=static&key=${manifest.key}${tap ? '&picks=1' : ''}`, cover: fileUrl(manifest.key, manifest.pages[0].thumb), tap,
    };
  }, [scene, manifest, tap]);
  useEffect(() => {
    if (!sGame || !manifest) return;
    touchGame(sGame);
    importOldSave(sGame.id, [manifest.game, manifest.key].filter(Boolean) as string[]);
  }, [sGame, manifest]);

  const game = scene === 'static' ? sGame : scene === 'interactive' ? iGame : null;

  // ---- jumps to a place on the static page (StaticGame owns the pages)
  const jumpRef = useRef<JumpFn>(() => {});
  const onJump = useCallback((page: number, b: number[]) => jumpRef.current(page, b), []);

  const onOpenGame = useCallback((id: string) => {
    const g = d.games[id];
    navigate(g ? `${g.href}&resume=1` : `/notebook-lab?scene=interactive&game=${id}`);
  }, [d.games, navigate]);

  const ctx = useMemo<NbCtx>(() => ({
    game, manifest: scene === 'static' ? manifest : null, onJump, onOpenGame,
    buildLink: scene === 'static' && manifest ? (code) => `${window.location.origin}/notebook-lab?scene=static&key=${manifest.key}&build=${code}` : undefined,
  }), [game, manifest, scene, onJump, onOpenGame]);

  const go = (p: Record<string, string>) => setParams(p);

  return (
    <Container maxWidth="xl" sx={{ py: { xs: 1, sm: 2 }, px: { xs: 1, sm: 2 } }}>
      <Stack direction="row" alignItems="center" spacing={1} useFlexGap sx={{ mb: 1, flexWrap: 'wrap', rowGap: 1 }}>
        <Typography variant="h6" sx={{ fontWeight: 800, mr: 1 }}>Notebook lab</Typography>
        {(['home', 'static', 'interactive'] as Scene[]).map((s) => (
          <Chip
            key={s} label={s === 'home' ? 'Catalog' : s === 'static' ? 'Static game' : 'Interactive game'}
            color={scene === s ? 'primary' : 'default'} variant={scene === s ? 'filled' : 'outlined'}
            onClick={() => go(s === 'static' ? { scene: s, key } : s === 'interactive' ? { scene: s, game: gid ?? Object.values(d.games).find((g) => g.kind === 'interactive')?.id ?? '' } : { scene: s })}
          />
        ))}
        <Box sx={{ flex: 1 }} />
        <Tooltip title="Desk — in the real site this is the 📓 icon in the header">
          <Button size="small" startIcon={<MenuBook />} onClick={() => setDeskSignal((n) => n + 1)}>Desk</Button>
        </Tooltip>
        <Button size="small" color="inherit" sx={{ opacity: 0.6 }} onClick={() => { resetLab(); nbToast('Lab data cleared'); }}>Reset</Button>
      </Stack>

      <NotebookFrame ctx={ctx} deskOpenSignal={deskSignal}>
        <Tips scene={scene} />
        {scene === 'home' && <HomeScene onOpenDesk={() => setDeskSignal((n) => n + 1)} />}
        {scene === 'static' && (
          <>
            <Stack direction="row" spacing={1} useFlexGap sx={{ mb: 1, flexWrap: 'wrap', rowGap: 0.5 }}>
              {BUNDLES.map((b) => (
                <Chip key={b.key} size="small" label={<>{b.label} <span style={{ opacity: 0.6 }}>· {b.hint}</span></>} variant={b.key === key ? 'filled' : 'outlined'} onClick={() => go({ scene: 'static', key: b.key, ...(tap ? { picks: '1' } : {}) })} />
              ))}
            </Stack>
            {mErr && <Alert severity="warning">Bundle “{key}” is not here. Start the site with <code>./lab</code> from the repo root (it serves the local bundles).</Alert>}
            {manifest && sGame && <StaticGame key={manifest.key} manifest={manifest} game={sGame} tap={tap} jumpRef={jumpRef} buildCode={params.get('build')} resume={params.get('resume') === '1'} />}
          </>
        )}
        {scene === 'interactive' && <InteractiveScene game={iGame} gid={gid} onPick={(id) => go({ scene: 'interactive', game: id })} />}
      </NotebookFrame>
    </Container>
  );
}

// ---------------------------------------------------------------- tips (what to try)

function Tips({ scene }: { scene: Scene }) {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('nb_lab_tips') !== '0'; } catch { return true; } });
  const toggle = () => { setOpen((o) => { try { localStorage.setItem('nb_lab_tips', o ? '0' : '1'); } catch { /* private mode */ } return !o; }); };
  const lines: Record<Scene, string[]> = {
    home: ['Save a game for later (bookmark on a card) – it lands on your Desk with a link.', 'On the Desk type @ and a game or author name – it becomes a link chip.', 'Open the Static game, pick a few things, come back – it is under “Continue”.'],
    static: ['Points by hand: “Count points by hand” in the notebook, then ± or type “−20 agency”. Dice: “2d6”.', 'Tap a number in the score bar → “why is it −12” (what changed it).', 'Run menu → Branch: try the other path without losing this one.', 'PC: N opens/closes, / types, Ctrl+Z takes back.', 'Tap-to-count on the picture is parked for later – add ?picks=1 to the address to see it.'],
    interactive: ['Interactive games keep their own score – the notebook is for notes and dice here.', '“Count points by hand” if the game has no counter of its own.'],
  };
  return (
    <Box sx={{ mb: 1.5 }}>
      <ButtonBase onClick={toggle} sx={{ borderRadius: 1, px: 0.5 }}><Typography variant="caption" color="text.secondary">{open ? '▾' : '▸'} What to try</Typography></ButtonBase>
      <Collapse in={open}>
        <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 3, color: 'text.secondary', typography: 'body2', '& li': { mb: 0.25 } }}>
          {lines[scene].map((l) => <li key={l}>{l}</li>)}
        </Box>
      </Collapse>
    </Box>
  );
}

// ---------------------------------------------------------------- catalog

interface Card { id: string; title: string; cover?: string }

function HomeScene({ onOpenDesk }: { onOpenDesk: () => void }) {
  const [games, setGames] = useState<Card[] | null>(null);
  const navigate = useNavigate();
  const d = useNb();
  useEffect(() => {
    let off = false;
    getRatingTagIds().then((gate) => {
      const f = [gate?.nsfw && `tags.id != "${gate.nsfw}"`, gate?.extreme && `tags.id != "${gate.extreme}"`].filter(Boolean).join(' && ');
      return gamesCollectionPublic.getList(1, 18, { sort: '-created', filter: f || undefined, fields: 'id,collectionId,title,image', skipTotal: true });
    }).then((r) => {
      if (off) return;
      setGames(r.items.map((g) => ({ id: g.id, title: g.title, cover: g.image ? `/api/files/${g.collectionId}/${g.id}/${g.image}` : undefined })));
    }).catch(() => !off && setGames([]));
    return () => { off = true; };
  }, []);
  const saved = useMemo(() => new Set(d.notes.filter((n) => n.game && !n.done).map((n) => n.game)), [d.notes]);
  const save = (g: Card) => {
    touchGame({ id: g.id, title: g.title, cover: g.cover, kind: 'interactive', href: `/notebook-lab?scene=interactive&game=${g.id}` });
    addNote(chipToken({ t: 'game', id: g.id, label: g.title }), g.id);
    nbToast(<>Saved <b>{g.title}</b> for later</>, { label: 'Desk', fn: onOpenDesk });
  };
  const theme = useTheme();
  if (!games) return <Typography color="text.secondary">Loading the catalog…</Typography>;
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(3, 1fr)', md: 'repeat(4, 1fr)', lg: 'repeat(5, 1fr)' }, gap: 1.5 }}>
      {games.map((g) => (
        <Box key={g.id} sx={{ position: 'relative', borderRadius: 2.5, overflow: 'hidden', bgcolor: 'background.paper', border: `1px solid ${theme.palette.divider}` }}>
          <ButtonBase onClick={() => navigate(`/notebook-lab?scene=interactive&game=${g.id}`)} sx={{ display: 'block', width: '100%', textAlign: 'left' }}>
            <Box sx={{ aspectRatio: '3 / 4', bgcolor: 'action.hover', backgroundImage: g.cover ? `url("${g.cover}")` : undefined, backgroundSize: 'cover', backgroundPosition: 'top' }} />
            <Typography variant="body2" sx={{ p: 1, fontWeight: 700, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', minHeight: 44 }}>{g.title}</Typography>
          </ButtonBase>
          <Tooltip title={saved.has(g.id) ? 'On your Desk' : 'Save for later'}>
            <IconButton
              onClick={() => save(g)} aria-label="Save for later"
              sx={{ position: 'absolute', top: 6, right: 6, bgcolor: alpha('#000', 0.55), color: saved.has(g.id) ? 'warning.light' : '#fff', '&:hover': { bgcolor: alpha('#000', 0.75) } }}
            >
              <BookmarkAddOutlined fontSize="small" />
            </IconButton>
          </Tooltip>
        </Box>
      ))}
    </Box>
  );
}

// ---------------------------------------------------------------- interactive

function InteractiveScene({ game, gid, onPick }: { game: GameMeta | null; gid: string | null; onPick: (id: string) => void }) {
  const d = useNb();
  if (!gid || !game) {
    const known = Object.values(d.games).filter((g) => g.kind === 'interactive');
    return (
      <Box sx={{ py: 3 }}>
        <Typography color="text.secondary" sx={{ mb: 1 }}>Pick a game on the Catalog tab{known.length ? ' or one of these:' : '.'}</Typography>
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          {known.map((g) => <Chip key={g.id} label={g.title} onClick={() => onPick(g.id)} />)}
        </Stack>
      </Box>
    );
  }
  return (
    <Box>
      <Typography variant="h5" sx={{ fontWeight: 800, mb: 1 }}>{game.title}</Typography>
      <Box sx={{ position: 'relative', aspectRatio: { xs: '3 / 4', md: '16 / 10' }, borderRadius: 3, overflow: 'hidden', bgcolor: '#111', backgroundImage: game.cover ? `url("${game.cover}")` : undefined, backgroundSize: 'cover', backgroundPosition: 'top' }}>
        <Box sx={{ position: 'absolute', inset: 0, background: 'linear-gradient(transparent 40%, rgba(0,0,0,.85))', display: 'flex', alignItems: 'flex-end', p: 2 }}>
          <Typography sx={{ color: '#fff', opacity: 0.85 }}>The game runs here (iframe). The notebook does not touch it – it is your pocket next to it.</Typography>
        </Box>
      </Box>
    </Box>
  );
}
