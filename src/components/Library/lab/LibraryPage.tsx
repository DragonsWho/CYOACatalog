// Favorites as the lab proposes them. Flag `page` off: the Profile "Liked Games" section as it is on the
// site. On: either a mode of the catalog (place = catalog: the heart in the home bar turns the catalog
// into favorites; the home search fields and every order / period / year / format filter still
// apply) or an own page. The favorites row uses the home bar's pills so it reads as the same page.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Box, Button, Collapse, Container, Dialog, DialogActions, DialogContent, DialogTitle, Divider, FormControlLabel, Grid2,
  IconButton, InputAdornment, Menu, MenuItem, Pagination, Paper, Popover, Select, Stack, Switch, TextField,
  ToggleButton, ToggleButtonGroup, Tooltip, Typography, alpha, useMediaQuery, useTheme,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import SearchIcon from '@mui/icons-material/Search';
import SettingsIcon from '@mui/icons-material/Settings';
import ViewModuleIcon from '@mui/icons-material/ViewModule';
import GridViewIcon from '@mui/icons-material/GridView';
import LeaderboardIcon from '@mui/icons-material/Leaderboard';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import FavoriteIcon from '@mui/icons-material/Favorite';
import BookmarkIcon from '@mui/icons-material/Bookmark';
import AssignmentTurnedInIcon from '@mui/icons-material/AssignmentTurnedIn';
import CheckBoxOutlineBlankIcon from '@mui/icons-material/CheckBoxOutlineBlank';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import EditNoteIcon from '@mui/icons-material/EditNote';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import SwapVertIcon from '@mui/icons-material/SwapVert';
import StarIcon from '@mui/icons-material/Star';
import HistoryIcon from '@mui/icons-material/History';
import FormatListNumberedIcon from '@mui/icons-material/FormatListNumbered';
import IosShareIcon from '@mui/icons-material/IosShare';
import GameCard from '../../GameCard';
import FeedModeControls from '../../Home/FeedModeControls';
import type { Game } from '../../../pocketbase/pocketbase';
import { useLib } from './flags';
import {
  DEFAULT_PREFS, Row, Scale, SORT_DIR, SortKey, buildRows, exportText, groupRows, homeFilter, mention, sortRows,
} from './model';
import { useLibActions, useLibStore } from './store';
import { EntryMenu, Marks, NoteEditor, RatingControl } from './bits';
import { PINK, WANT } from './ui';
import { barButtonSx, barGroupSx } from './bar';
import { DragProvider, Hit, StripTarget, useDrag, useDragItem, useFlip } from './drag';
import { DrawerPanels, FolderList, NotesWindow } from './Panels';
import { Cover, ShareDialog, TierBoard } from './Tier';
import { CatalogCards } from './CatalogPreview';
import HomeSearch from './HomeSearch';
import Desk from './Desk';
import { LAB_TEXT } from './notes';

const SORT_LABEL: Record<SortKey, string> = {
  catalog: 'Newest in catalog', added: 'Date added', build: 'Last build', title: 'Title', popular: 'Most liked', talk: 'Discussed',
  release: 'Release date', rating: 'My rating', order: 'My order', random: 'Random',
};
// Catalog bar `sort` param → favorites order.
const URL_SORT: Record<string, SortKey> = { fresh: 'catalog', released: 'release', top: 'popular', talk: 'talk', built: 'build', mine: 'rating', order: 'order' };

type Move = (id: string, to: 'top' | 'up' | 'down', sec?: string) => void;

// Plain HTML5 drag for My order when the new drag (dragCards) is off.
interface Html5 { drag: string | null; setDrag: (id: string | null) => void; drop: (target: string) => void }
const html5Props = (d: Html5, id: string) => ({
  draggable: true,
  onDragStart: (e: React.DragEvent) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); d.setDrag(id); },
  onDragEnd: () => d.setDrag(null),
  onDragOver: (e: React.DragEvent) => { if (d.drag && d.drag !== id) e.preventDefault(); },
  onDrop: (e: React.DragEvent) => { e.preventDefault(); d.drop(id); },
});

function RankBadge({ n }: { n: number }) {
  return (
    <Box sx={{
      position: 'absolute', top: -6, left: -6, zIndex: 30, minWidth: 26, height: 26, px: 0.75, borderRadius: 13,
      bgcolor: '#ffb300', color: '#222', fontWeight: 800, fontSize: 13, display: 'grid', placeItems: 'center', boxShadow: '0 2px 6px rgba(0,0,0,.6)',
    }}>{n}</Box>
  );
}

interface ItemProps { r: Row; rank?: number; ordered: boolean; sec?: string; solid?: boolean; scale: Scale; onMove: Move; html5: Html5 | null }

// solid: the original stays as it is while its copy is dragged to another folder.
function CardItem({ r, rank, ordered, sec, solid, small, scale, showNotes, onMove, html5 }: ItemProps & { small: boolean; showNotes: boolean }) {
  const { on } = useLib();
  const { dragging, props } = useDragItem(r.id);
  const pointer = on('dragCards');
  const footer = on('buildMarks') || on('likeDates') || on('wantBtn') || on('folders') || on('rating') || on('notes') || on('myOrder');
  const dnd = pointer ? props : html5 && ordered ? html5Props(html5, r.id) : {};
  const ghosted = (dragging && !solid) || html5?.drag === r.id;
  // Small cards keep the marks; a note shows only when there is one (no "+ Note" in the narrow footer).
  const note = on('notes') && showNotes && (!small || !!r.e.note);
  return (
    <Box data-card={r.id} data-sec={sec} data-flip={sec ? `${sec}:${r.id}` : undefined} {...dnd} sx={{
      position: 'relative', height: '100%', borderRadius: 1, cursor: pointer ? 'grab' : undefined,
      opacity: ghosted ? 0.3 : 1, outline: ghosted ? '2px dashed #ffb300' : 'none', outlineOffset: 2,
      '& .lib-addnote': { opacity: 0.5 }, '&:hover .lib-addnote': { opacity: 1 },
    }}>
      {rank !== undefined && <RankBadge n={rank} />}
      <GameCard game={r.g} variant={small ? 'simplified' : 'standard'} />
      {footer && (
        <Box sx={{ px: 0.5, pt: 0.75 }}>
          <Stack direction="row" alignItems="center" spacing={0.5}>
            <Box sx={{ flex: 1, minWidth: 0 }}><Marks r={r} /></Box>
            {on('rating') && <RatingControl id={r.id} rating={r.e.rating} scale={scale} />}
            <EntryMenu r={r} ordered={ordered} onMove={(id, to) => onMove(id, to, sec)} />
          </Stack>
          {note && <Box sx={{ mt: 0.5 }}><NoteEditor id={r.id} note={r.e.note} clamp={small ? 2 : undefined} compact={small} /></Box>}
        </Box>
      )}
    </Box>
  );
}

// A folder section of My order (orderFolders): click folds it; a card dropped on it goes to the top of the folder.
function SecHeader({ k, name, color, n, folded, onToggle }: { k: string; name: string; color: string | null; n: number; folded: boolean; onToggle: () => void }) {
  const { over, active } = useDrag();
  const hot = over === `sec:${k}`;
  return (
    <Stack direction="row" alignItems="center" data-drop={active ? `sec:${k}` : undefined} onClick={onToggle} sx={{
      cursor: 'pointer', userSelect: 'none', mb: folded ? 0 : 1, pb: 0.5, pt: 0.25, px: 0.5, borderRadius: '6px 6px 0 0',
      borderBottom: `1px solid ${hot && color ? color : 'rgba(255,255,255,.08)'}`, bgcolor: hot ? `${color ?? '#ffffff'}22` : undefined,
      '&:hover': { bgcolor: 'rgba(255,255,255,.03)' },
    }}>
      <ExpandMoreIcon sx={{ fontSize: 18, color: 'text.disabled', mr: 0.5, transition: 'transform .15s', transform: folded ? 'rotate(-90deg)' : 'none' }} />
      {color && <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: color, mr: 1 }} />}
      <Typography sx={{ fontSize: 13, fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: 0.8 }}>
        {name} <Typography component="span" sx={{ fontSize: 12, color: 'text.disabled', fontWeight: 400 }}>{n}</Typography>
      </Typography>
      {hot && <Typography sx={{ fontSize: 12, color: 'text.secondary', ml: 1.5 }}>drop – to the top{k === 'none' ? ', out of every folder' : ' of the folder'}</Typography>}
    </Stack>
  );
}

function SecEmpty({ k }: { k: string }) {
  const { over, active } = useDrag();
  return (
    <Box sx={{
      py: 2.5, textAlign: 'center', fontSize: 13, color: 'text.disabled', borderRadius: 2,
      border: `1px dashed ${active && over === `sec:${k}` ? 'rgba(255,255,255,.5)' : 'rgba(255,255,255,.12)'}`,
    }}>
      {k === 'none' ? 'Every game is in a folder' : 'Empty – drag cards here'}
    </Box>
  );
}

// copyOk: Ctrl / Alt copies to another folder (secCopy) – the ghost shows a +.
function Ghost({ r, copyOk }: { r?: Row; copyOk?: boolean }) {
  const { copy } = useDrag();
  if (!r) return null;
  return (
    <Paper sx={{ width: 104, p: 0.75, bgcolor: '#2b2b2b', border: '1px solid #ffb300', position: 'relative' }}>
      {copyOk && copy && (
        <Box sx={{ position: 'absolute', top: -9, right: -9, width: 22, height: 22, borderRadius: '50%', bgcolor: '#ffb300', color: '#222', fontWeight: 800, fontSize: 17, lineHeight: '22px', textAlign: 'center' }}>+</Box>
      )}
      <Cover g={r.g} w={90} />
      <Typography sx={{ fontSize: 11, mt: 0.5, lineHeight: 1.2, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{r.g.title}</Typography>
    </Paper>
  );
}

// Cards per row: as on the catalog (GameGrid breakpoints), or more and simplified for "small cards".
function useCols(small: boolean) {
  const theme = useTheme();
  const lg = useMediaQuery(theme.breakpoints.up('lg'), { noSsr: true });
  const md = useMediaQuery(theme.breakpoints.up('md'), { noSsr: true });
  const sm = useMediaQuery(theme.breakpoints.up('sm'), { noSsr: true });
  return small ? (lg ? 8 : md ? 5 : sm ? 3 : 2) : (lg ? 5 : md ? 3 : sm ? 2 : 1);
}

function shelfTitle(shelf: string, folders: { id: string; name: string }[]): string {
  if (shelf.startsWith('f:')) return folders.find((f) => `f:${f.id}` === shelf)?.name ?? 'My list';
  return ({ all: 'My favorite CYOAs', liked: 'CYOAs I liked', want: 'CYOAs I want to play', built: 'CYOAs I made builds for', unbuilt: 'Liked, no build yet' } as Record<string, string>)[shelf] ?? 'My list';
}

const barDivider = <Divider orientation="vertical" flexItem sx={{ height: 24, alignSelf: 'center', display: { xs: 'none', sm: 'block' } }} />;
const Count = ({ n, off }: { n?: number; off?: boolean }) => (off ? null : <Box component="span" sx={{ ml: 0.75, opacity: 0.55, fontWeight: 400 }}>{n ?? 0}</Box>);
const games = (n = 0) => `${n} ${n === 1 ? 'game' : 'games'}`;
const withCount = (tip: string | undefined, n: number | undefined, on: boolean) => (on ? [tip, games(n)].filter(Boolean).join(' – ') : tip ?? '');

// "By meaning" inside favorites: the catalog-wide semantic answer, cut to the viewer's games.
function useSemantic(sem: string) {
  const [hit, setHit] = useState<{ q: string; scores: Map<string, number> | null } | null>(null);
  useEffect(() => {
    if (sem.length < 2) return;
    let alive = true;
    fetch(`/api/semantic-search?q=${encodeURIComponent(sem)}&mode=mixed`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`semantic-search ${r.status}`))))
      .then((d: { results?: { id: string; score: number }[] }) => { if (alive) setHit({ q: sem, scores: new Map((d.results ?? []).map((x) => [x.id, x.score])) }); })
      .catch(() => { if (alive) setHit({ q: sem, scores: null }); });
    return () => { alive = false; };
  }, [sem]);
  const on = sem.length >= 2;
  const ready = on && hit?.q === sem;
  return { on, loading: on && !ready, failed: ready && !hit?.scores, scores: ready ? hit?.scores ?? null : null };
}

export default function LibraryPage() {
  const { on, choice } = useLib();
  const S = useLibStore();
  const A = useLibActions();
  const theme = useTheme();
  const [sp, setSp] = useSearchParams();
  const narrow = useMediaQuery('(max-width: 899.95px)');
  const wide = useMediaQuery('(min-width: 1400px)');
  const prefs = on('settings') ? S.st.prefs : DEFAULT_PREFS;
  const scale = choice('ratingScale');
  const page = on('page');
  const integrated = page && choice('place') === 'catalog';
  // wantBar: the bookmark sits next to the heart in the home bar – ♥ = what I liked, 🔖 = what I want to play.
  const wantBar = integrated && on('wantBar') && on('wantBtn');
  const wantMode = wantBar && sp.get('want') === '1';
  // builtBar: ☑ after the bookmark – every game I made a build for, liked or not.
  const builtBar = integrated && on('builtBar') && on('buildMarks');
  const builtMode = builtBar && sp.get('built') === '1';
  const ownLists = wantBar || builtBar; // ♥ then means "liked" only
  const favOn = !integrated || sp.get('liked') === '1' || wantMode || builtMode;
  const builtPill = on('builtPill') && on('buildMarks') && !builtBar && !wantMode;
  const builtOnly = builtPill && sp.get('built') === '1';
  const [q, setQ] = useState('');
  const [pg, setPg] = useState(1);
  const [expanded, setExpanded] = useState(true);
  const [limit, setLimit] = useState(60);
  const [h5drag, setH5drag] = useState<string | null>(null);
  // the order being rearranged while dragging: key null – the common My order, else a folder's own (secOrder)
  const [preview, setPreview] = useState<{ key: string | null; o: string[] } | null>(null);
  // orderFolders: My order split into collapsible folder sections; a card dragged to another section moves there.
  const [secPrev, setSecPrev] = useState<{ id: string; to: string; copy: boolean } | null>(null);
  const srcSec = useRef<string | null>(null);
  const [secFold, setSecFoldState] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('lib.lab.secFold') ?? '[]') as string[]; } catch { return []; } });
  const toggleSec = (k: string) => setSecFoldState((o) => {
    const n = o.includes(k) ? o.filter((x) => x !== k) : [...o, k];
    try { localStorage.setItem('lib.lab.secFold', JSON.stringify(n)); } catch { /* storage off */ }
    return n;
  });
  const [gear, setGear] = useState<HTMLElement | null>(null);
  const [copyOpen, setCopyOpen] = useState(false);
  const [shareMenu, setShareMenu] = useState<HTMLElement | null>(null);
  const [chartOpen, setChartOpen] = useState(false);
  const [deskOpen, setDeskOpen] = useState(false);
  const [drawer, setDrawer] = useState<'folders' | 'desk' | null>(null);
  const [winOpen, setWinOpenState] = useState(() => localStorage.getItem('lib.lab.notesWinOpen') !== '0');
  const setWinOpen = (v: boolean) => { setWinOpenState(v); try { localStorage.setItem('lib.lab.notesWinOpen', v ? '1' : '0'); } catch { /* storage off */ } };
  const [roll, setRoll] = useState(1);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const view = (S.st.view === 'small' && on('cardSize')) || (S.st.view === 'tiers' && on('tierBoard')) ? S.st.view : 'grid';
  const cols = useCols(view === 'small');
  const semantic = useSemantic(integrated && favOn ? (sp.get('sem') || '').trim() : '');
  useFlip(gridRef, on('dragCards'));

  const rows = useMemo(() => buildRows(S.games, S.st, S.baseLiked, S.ib, S.nb, {
    likeDates: on('likeDates'), buildMarks: on('buildMarks'), staticBuilds: on('staticBuilds'), wantBtn: on('wantBtn'),
    notes: on('notes'), folders: on('folders'), rating: on('rating'),
  }), [S.games, S.st, S.baseLiked, S.ib, S.nb, on]);

  // Order. Catalog mode: the home bar's order (+ favorites-only buttons). Own page: a select.
  const sorts: { k: SortKey; off?: string }[] = [{ k: 'catalog' }];
  if (on('sorts')) sorts.push({ k: 'added', off: on('likeDates') ? undefined : 'needs like dates' }, { k: 'build' }, { k: 'title' }, { k: 'popular' }, { k: 'release' });
  if (on('rating')) sorts.push({ k: 'rating' });
  if (on('myOrder')) sorts.push({ k: 'order' });
  let sort: SortKey;
  let dir: 1 | -1;
  if (integrated) {
    const u = sp.get('sort') || 'feed';
    // at rest: by the date a game joined the list (built: the last build)
    const rest: SortKey = builtMode ? 'build' : on('likeDates') ? 'added' : 'catalog';
    sort = sp.get('seed') === 'random' ? 'random' : u === 'feed' ? rest : URL_SORT[u] ?? 'catalog';
    dir = sort === 'random' ? 1 : sp.get('dir') === 'asc' ? (-SORT_DIR[sort] as 1 | -1) : SORT_DIR[sort];
  } else {
    const ok = sorts.some((s) => s.k === S.st.sort && !s.off);
    sort = ok ? S.st.sort : 'catalog';
    dir = ok ? S.st.dir : -1;
  }
  if (semantic.on) sort = 'catalog'; // the match decides the order; no month headers
  const ordered = sort === 'order' && dir === 1;
  // Favorites-only orders: a group of their own in the favorites row (in the home bar they made it jump in width
  // and read as duplicates of the shelves). Same `sort` / `dir` params and the same carousel as the bar's order
  // group: an inactive button → descending, the active one → reversed, again → back to the rest order.
  const favOrders: { key: string; tip: [string, string]; icon: React.ReactElement }[] = [
    ...(on('sorts') && on('buildMarks') && !builtMode ? [{ key: 'built', tip: ['Last build first', 'Oldest build first'] as [string, string], icon: <HistoryIcon fontSize="small" /> }] : []),
    ...(on('rating') ? [{ key: 'mine', tip: ['My rating – best first', 'My rating – worst first'] as [string, string], icon: <StarIcon fontSize="small" /> }] : []),
    ...(on('myOrder') ? [{
      key: 'order',
      tip: (on('rankOff')
        ? ['My order – drag cards to rearrange (on a phone hold a card, then drag)', 'My order, reversed – click again for the usual order']
        : ['My order', 'My order, reversed']) as [string, string],
      icon: <FormatListNumberedIcon fontSize="small" />,
    }] : []),
  ];
  const urlSort = sp.get('sort') || 'feed';
  const urlAsc = sp.get('dir') === 'asc';
  const favOrder = !semantic.on && sp.get('seed') !== 'random' && favOrders.some((o) => o.key === urlSort) ? urlSort : null;
  const patchUrl = (o: Record<string, string | null>) => setSp((prev) => {
    const n = new URLSearchParams(prev);
    Object.entries(o).forEach(([k, v]) => (v ? n.set(k, v) : n.delete(k)));
    return n;
  }, { replace: true });
  const onFavOrder = (v: string | null) => {
    if (v) patchUrl({ sort: v, dir: null, seed: null, ...(urlSort === 'top' ? { period: null } : {}) });
    else if (!urlAsc) patchUrl({ dir: 'asc' });
    else patchUrl({ sort: null, dir: null });
  };

  const shelves = useMemo(() => {
    const c = new Map<string, number>();
    const inc = (k: string) => c.set(k, (c.get(k) ?? 0) + 1);
    rows.forEach((r) => {
      inc('all');
      if (r.liked) inc('liked');
      if (r.wantAt && !r.built) inc('want');
      if (r.built) inc('built');
      if (r.liked && !r.built) inc('unbuilt');
      r.e.folders?.forEach((f) => inc(`f:${f}`));
    });
    return c;
  }, [rows]);
  const shelfDefs: { k: string; label: string; icon?: React.ReactElement; tip?: string }[] = ownLists ? [] : [
    { k: 'all', label: 'All', tip: 'Everything in your Favorites – private, only you see it' },
    { k: 'liked', label: 'Liked', icon: <FavoriteIcon sx={{ fontSize: 16, mr: 0.75, color: PINK }} /> },
  ];
  if (on('wantBtn') && !ownLists) shelfDefs.push({ k: 'want', label: 'Want to play', icon: <BookmarkIcon sx={{ fontSize: 16, mr: 0.75, color: WANT }} /> });
  if (on('buildMarks') && !on('builtPill') && !wantMode && !builtMode && !builtBar) {
    shelfDefs.push(
      { k: 'built', label: 'Built', icon: <AssignmentTurnedInIcon sx={{ fontSize: 16, mr: 0.75 }} />, tip: 'Games you made a build for' },
      { k: 'unbuilt', label: 'No build yet', icon: <CheckBoxOutlineBlankIcon sx={{ fontSize: 16, mr: 0.75 }} />, tip: 'Liked, but no build yet' },
    );
  }
  const shelfOk = (on('shelves') && shelfDefs.length > 0 && shelfDefs.some((s) => s.k === S.st.shelf)) || (on('folders') && S.st.shelf.startsWith('f:') && S.st.folders.some((f) => `f:${f.id}` === S.st.shelf));
  const shelf = shelfOk ? S.st.shelf : 'all';
  const onShelf = (s: string) => A.setShelf(s === shelf ? 'all' : s);

  // secOrder: every folder keeps its own My order (a game in two folders has a place in each); 'none' – the games
  // outside folders. A folder without one yet follows the common order.
  const own = on('secOrder') && on('orderFolders') && on('folders');
  const flatKey = own && shelf.startsWith('f:') ? shelf.slice(2) : null; // one folder picked: its order
  const orderOf = (key: string | null) => (key !== null && S.st.orders?.[key]) || S.st.order;
  const viewOrder = (key: string | null) => (preview && preview.key === key ? preview.o : orderOf(key));

  // The viewer's own text, searched by the Title field together with the title.
  const ownText = (r: Row) => [r.e.note ?? '', ...(r.e.folders ?? []).map((f) => S.st.folders.find((x) => x.id === f)?.name ?? '')].join(' ');

  const shown = useMemo(() => {
    let rs = integrated ? homeFilter(rows, (r) => r.g, sp, true, on('search') ? ownText : undefined) : rows;
    if (ownLists) rs = rs.filter((r) => (builtMode ? r.built : wantMode ? !!r.wantAt : r.liked));
    if (builtOnly) rs = rs.filter((r) => r.built);
    if (shelf === 'liked') rs = rs.filter((r) => r.liked);
    else if (shelf === 'want') rs = rs.filter((r) => r.wantAt && !r.built);
    else if (shelf === 'built') rs = rs.filter((r) => r.built);
    else if (shelf === 'unbuilt') rs = rs.filter((r) => (ownLists || r.liked) && !r.built);
    else if (shelf.startsWith('f:')) rs = rs.filter((r) => r.e.folders?.includes(shelf.slice(2)));
    const s = q.trim().toLowerCase();
    if (!integrated && on('search') && s) {
      rs = rs.filter((r) => (r.g.title || '').toLowerCase().includes(s)
        || r.g.expand?.authors?.some((a) => a.name?.toLowerCase().includes(s))
        || ownText(r).toLowerCase().includes(s));
    }
    if (semantic.on) {
      const sc = semantic.scores;
      return sc ? rs.filter((r) => sc.has(r.id)).sort((a, b) => (sc.get(b.id) ?? 0) - (sc.get(a.id) ?? 0)) : [];
    }
    const out = sortRows(rs, sort, dir, viewOrder(flatKey), roll);
    // Want to play: what is already built drops to the bottom ("Already built").
    return wantMode ? [...out.filter((r) => !r.built), ...out.filter((r) => r.built)] : out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, integrated, sp, shelf, ownLists, wantMode, builtMode, builtOnly, q, sort, dir, preview, S.st.order, S.st.orders, flatKey, S.st.folders, roll, on, semantic.on, semantic.scores]);

  // ----- folder sections of My order
  const sectioned = on('orderFolders') && on('folders') && page && ordered && view !== 'tiers' && !shelf.startsWith('f:') && !semantic.on;
  const known = (r: Row) => (r.e.folders ?? []).filter((f) => S.st.folders.some((x) => x.id === f));
  const secOf = (r: Row): string[] => {
    let fs = known(r);
    if (secPrev?.id === r.id) {
      const from = srcSec.current;
      fs = secPrev.to === 'none' ? [] : choice('folderMode') === 'single' ? [secPrev.to] : [...fs.filter((x) => x !== secPrev.to && (secPrev.copy || x !== from)), secPrev.to];
    }
    return fs.length ? fs : ['none'];
  };
  const canCopy = sectioned && on('secCopy') && choice('folderMode') !== 'single';
  // the order a section's cards follow: its own (secOrder) or the common one
  const keyOf = (sec: string | null) => (!own ? null : sectioned ? sec : flatKey);

  // ----- moving cards
  const fullOrder = () => sortRows(rows, 'order', 1, S.st.order).map((r) => r.id);
  // the ids an order key rearranges, without `id`: every favorite (null) or a folder's games ('none' – outside folders)
  const listOf = (key: string | null, id: string): string[] => {
    if (key === null) return (preview?.key === null ? preview.o : fullOrder()).filter((x) => x !== id);
    const inKey = (r: Row) => (key === 'none' ? known(r).length === 0 : !!r.e.folders?.includes(key));
    return sortRows(rows.filter((r) => r.id !== id && inKey(r)), 'order', 1, viewOrder(key)).map((r) => r.id);
  };
  const move: Move = (id, to, sec) => {
    const key = keyOf(sec ?? null);
    const all = listOf(key, '');
    const i = all.indexOf(id);
    const o = all.filter((x) => x !== id);
    o.splice(to === 'top' ? 0 : to === 'up' ? Math.max(0, i - 1) : Math.min(o.length, i + 1), 0, id);
    A.setOrderOf(key, o);
  };
  const html5: Html5 | null = on('dragCards') ? null : {
    drag: h5drag, setDrag: setH5drag,
    drop: (target) => {
      if (!h5drag || h5drag === target) return;
      const o = fullOrder().filter((x) => x !== h5drag);
      o.splice(o.indexOf(target), 0, h5drag);
      A.setOrder(o);
      setH5drag(null);
    },
  };
  // the section under the pointer (a card in it, its empty space or its header); null – not a section target
  const secAt = (hit: Hit) => (!sectioned ? null : hit.card?.sec ?? (hit.drop?.startsWith('sec:') ? hit.drop.slice(4) : null));
  // `key`'s order with `id` next to the card under the pointer; a header or an empty section – at the top
  const placed = (key: string | null, id: string, hit: Hit, sec: string | null): string[] | null => {
    if (!ordered) return null;
    const o = listOf(key, id);
    if (hit.card) {
      if (hit.card.id === id) return null;
      const at = o.indexOf(hit.card.id);
      if (at < 0) return null;
      o.splice(hit.card.after ? at + 1 : at, 0, id);
      return o;
    }
    if (!sec || hit.drop !== `sec:${sec}`) return null;
    if (key !== null) return [id, ...o];
    const first = shown.find((r) => r.id !== id && secOf(r).includes(sec)); // the common order: before the section's first card
    if (!first) return null;
    o.splice(o.indexOf(first.id), 0, id);
    return o;
  };
  const onDragMove = (id: string, hit: Hit) => {
    const sec = secAt(hit);
    if (sec) setSecPrev(sec === srcSec.current ? null : { id, to: sec, copy: canCopy && !!hit.copy && sec !== 'none' });
    const key = keyOf(sec);
    const o = placed(key, id, hit, sec);
    if (o) setPreview({ key, o });
  };
  const onDragDrop = (id: string, hit: Hit) => {
    const name = S.games.get(id)?.title ?? 'Game';
    const sec = secAt(hit);
    setSecPrev(null);
    if (sec) {
      const from = srcSec.current;
      const copy = canCopy && !!hit.copy && sec !== 'none';
      if (from && sec !== from) {
        const fname = S.st.folders.find((f) => f.id === sec)?.name ?? 'Not in a folder';
        if (copy && S.st.entries[id]?.folders?.includes(sec)) S.notify(`Already in ${fname}`);
        else {
          A.moveToFolder(id, from === 'none' ? null : from, sec === 'none' ? null : sec, copy);
          S.notify(copy && from !== 'none' ? `${name} – a copy in ${fname} too` : `${name} → ${fname}`);
        }
      }
      const key = keyOf(sec);
      // A fast release can come before the preview re-rendered: place by the target itself.
      const o = placed(key, id, hit, sec) ?? (preview?.key === key ? preview.o : null);
      if (o) A.setOrderOf(key, o);
      setPreview(null);
      return;
    }
    if (hit.drop?.startsWith('folder:')) {
      const fid = hit.drop.slice(7);
      const f = S.st.folders.find((x) => x.id === fid);
      if (f && !S.st.entries[id]?.folders?.includes(fid)) { A.toggleFolder(id, fid); S.notify(`${name} → ${f.name}`); } else if (f) S.notify(`Already in ${f.name}`);
    } else if (hit.drop === 'notes') {
      const g = S.games.get(id);
      if (g) { A.setDesk(`${S.st.desk.replace(/\s+$/, '')}${S.st.desk.trim() ? '\n' : ''}${mention(g)} `); S.notify(`${name} → My notes`); }
    } else if (hit.drop === 'want') {
      if (!S.st.entries[id]?.want) { A.toggleWant(id); S.notify(`${name} → Want to play`); }
    } else if (hit.drop?.startsWith('tier:')) {
      const lv = Number(hit.drop.slice(5));
      A.setRating(id, lv ? lv * 2 : undefined);
    } else {
      const key = keyOf(null);
      const o = placed(key, id, hit, null) ?? (preview?.key === key ? preview.o : null);
      if (o) A.setOrderOf(key, o);
    }
    setPreview(null);
  };
  const strip: StripTarget[] = [
    ...(on('wantBtn') ? [{ key: 'want', label: 'Want to play', color: WANT, icon: <BookmarkIcon sx={{ fontSize: 16, color: WANT }} /> }] : []),
    ...(on('folders') ? S.st.folders.map((f) => ({ key: `folder:${f.id}`, label: f.name, color: f.color })) : []),
    ...(on('desk') ? [{ key: 'notes', label: 'My notes', color: '#9fdcff', icon: <EditNoteIcon sx={{ fontSize: 16, color: '#9fdcff' }} /> }] : []),
  ];

  // ----- panels for folders and notes
  // One floating window on a PC (panels on), a drawer on phones; without the flag – the round 1 sides.
  const panelMode: 'old' | 'float' | 'drawer' = !page ? 'old' : narrow ? 'drawer' : on('panels') ? 'float' : 'old';
  const hasPanels = on('folders') || on('desk');
  const folderSideOld = page && panelMode === 'old' && on('folders') && !narrow;
  const foldersInPanel = panelMode === 'float' && on('folders');
  const folderPills = on('folders') && !folderSideOld && !foldersInPanel;
  const pool = useMemo(() => {
    const seen = new Set<string>();
    return [...rows.map((r) => r.g), ...S.catalog].filter((g) => !seen.has(g.id) && seen.add(g.id));
  }, [rows, S.catalog]);
  const panelProps = { folders: on('folders'), desk: on('desk'), pool, shelf, counts: shelves, onShelf };

  // Suggestions of the search fields: tags and authors of what the page shows.
  const searchPool: Game[] = favOn ? rows.map((r) => r.g) : S.catalog;
  const tagPool = useMemo(() => searchPool.flatMap((g) => g.expand?.tags?.map((t) => t.name) ?? []), [searchPool]);
  const authorPool = useMemo(() => searchPool.flatMap((g) => g.expand?.authors?.map((a) => a.name).filter(Boolean) ?? []) as string[], [searchPool]);

  const btnSx = barButtonSx(theme, narrow);
  const chartShare = on('tierBoard') && on('chartShare') && on('rating');
  const openChart = () => { if (view !== 'tiers') A.setView('tiers'); setChartOpen(true); setShareMenu(null); };
  // The bar's direction colours: green – more / newer on top, red – reversed.
  const orderTone = urlAsc ? theme.palette.error.main : theme.palette.success.main;
  const groupSx = barGroupSx(theme, narrow);

  // Favorites row: shelves, folders (when no panel shows them), view, actions – in the home bar's pills.
  const favRow = (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: narrow ? 1.25 : 1, alignItems: 'center', justifyContent: integrated ? 'center' : 'flex-start', width: '100%' }}>
      {integrated && favOrders.length > 0 && !semantic.on && (
        <>
          <ToggleButtonGroup exclusive size="small" value={favOrder} onChange={(_, v: string | null) => onFavOrder(v)} aria-label="Favorites order" data-lab="sorts rating myOrder"
            sx={{ ...(groupSx as object), '& .MuiToggleButton-root.Mui-selected': { color: orderTone, bgcolor: alpha(orderTone, 0.18), '&:hover': { bgcolor: alpha(orderTone, 0.26) } } }}>
            {favOrders.map((o) => {
              const tip = o.tip[favOrder === o.key && urlAsc ? 1 : 0];
              return <Tooltip key={o.key} title={tip}><ToggleButton value={o.key} aria-label={tip}>{o.icon}</ToggleButton></Tooltip>;
            })}
          </ToggleButtonGroup>
          {barDivider}
        </>
      )}
      {on('shelves') && shelfDefs.length > 0 && (
        <ToggleButtonGroup exclusive size="small" value={shelf} onChange={(_, v: string | null) => A.setShelf(v ?? 'all')} sx={groupSx} aria-label="Shelf" data-lab="shelves wantBtn buildMarks">
          {shelfDefs.map((s) => {
            const tip = withCount(s.tip, shelves.get(s.k), on('noCounts'));
            return (
              <Tooltip key={s.k} title={tip} disableHoverListener={!tip}>
                <ToggleButton value={s.k}>{s.icon}{s.label}<Count n={shelves.get(s.k)} off={on('noCounts')} /></ToggleButton>
              </Tooltip>
            );
          })}
        </ToggleButtonGroup>
      )}
      {builtPill && (
        <Tooltip title={withCount(builtOnly ? 'Only games you made a build for – click for all' : 'Only games you made a build for', shelves.get('built'), on('noCounts'))}>
          <ToggleButton value="built" size="small" selected={builtOnly} onClick={() => patchUrl({ built: builtOnly ? null : '1' })} sx={btnSx} data-lab="builtPill">
            <AssignmentTurnedInIcon sx={{ fontSize: 16, mr: 0.75 }} />Built<Count n={shelves.get('built')} off={on('noCounts')} />
          </ToggleButton>
        </Tooltip>
      )}
      {!folderPills && shelf.startsWith('f:') && (() => {
        // A folder picked in the window still filters when the window is closed: say so in the row.
        const f = S.st.folders.find((x) => `f:${x.id}` === shelf);
        return f && (
          <Tooltip title="Showing one folder – click for all">
            <ToggleButton value="folder" size="small" selected onClick={() => A.setShelf('all')} sx={btnSx}>
              <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: f.color, mr: 0.9 }} />{f.name}<CloseIcon sx={{ fontSize: 14, ml: 0.75, opacity: 0.7 }} />
            </ToggleButton>
          </Tooltip>
        );
      })()}
      {folderPills && (
        <>
          {on('shelves') && barDivider}
          <ToggleButtonGroup exclusive size="small" value={shelf.startsWith('f:') ? shelf : null} onChange={(_, v: string | null) => A.setShelf(v ?? 'all')} sx={groupSx} aria-label="Folder" data-lab="folders">
            {S.st.folders.map((f) => (
              <ToggleButton key={f.id} value={`f:${f.id}`} data-drop={`folder:${f.id}`} title={on('noCounts') ? games(shelves.get(`f:${f.id}`)) : undefined}>
                <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: f.color, mr: 0.9 }} />{f.name}<Count n={shelves.get(`f:${f.id}`)} off={on('noCounts')} />
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <Tooltip title="New folder">
            <ToggleButton value="add" size="small" selected={false} onClick={() => A.addFolder(`Folder ${S.st.folders.length + 1}`)} sx={btnSx}><AddIcon fontSize="small" /></ToggleButton>
          </Tooltip>
        </>
      )}
      {(on('cardSize') || on('tierBoard')) && (
        <>
          {((on('shelves') && shelfDefs.length > 0) || folderPills || builtPill) && barDivider}
          <ToggleButtonGroup exclusive size="small" value={view} onChange={(_, v) => v && A.setView(v)} sx={groupSx} aria-label="View" data-lab="cardSize tierBoard">
            <ToggleButton value="grid" aria-label="Cards"><Tooltip title="Cards"><GridViewIcon fontSize="small" /></Tooltip></ToggleButton>
            {on('cardSize') && <ToggleButton value="small" aria-label="Small cards"><Tooltip title="Small cards"><ViewModuleIcon fontSize="small" /></Tooltip></ToggleButton>}
            {on('tierBoard') && <ToggleButton value="tiers" aria-label="Tier chart"><Tooltip title="Tier chart"><LeaderboardIcon fontSize="small" /></Tooltip></ToggleButton>}
          </ToggleButtonGroup>
        </>
      )}
      {barDivider}
      {panelMode === 'float' && hasPanels && (
        <Tooltip title={winOpen ? 'Hide folders & notes' : 'Folders & notes'}>
          <ToggleButton value="win" size="small" selected={winOpen} onClick={() => setWinOpen(!winOpen)} sx={btnSx} data-lab="panels"><EditNoteIcon fontSize="small" /></ToggleButton>
        </Tooltip>
      )}
      {panelMode === 'drawer' && on('folders') && (
        <Tooltip title="Folders"><ToggleButton value="folders" size="small" selected={false} onClick={() => setDrawer('folders')} sx={btnSx}><FolderOutlinedIcon fontSize="small" /></ToggleButton></Tooltip>
      )}
      {((panelMode === 'drawer' && on('desk')) || (panelMode === 'old' && on('desk') && page && !wide)) && (
        <Tooltip title="My notes">
          <ToggleButton value="desk" size="small" selected={panelMode === 'old' && deskOpen} onClick={() => (panelMode === 'drawer' ? setDrawer('desk') : setDeskOpen((x) => !x))} sx={btnSx}>
            <EditNoteIcon fontSize="small" />
          </ToggleButton>
        </Tooltip>
      )}
      {on('shareBtn') && (on('copyText') || chartShare) && (
        <Tooltip title="Share – the list as text, the tier chart as a picture">
          <ToggleButton value="share" size="small" selected={!!shareMenu} sx={btnSx} data-lab="shareBtn copyText chartShare"
            onClick={(e) => (on('copyText') && !chartShare ? setCopyOpen(true) : !on('copyText') ? openChart() : setShareMenu(e.currentTarget))}>
            <IosShareIcon fontSize="small" />
          </ToggleButton>
        </Tooltip>
      )}
      {on('copyText') && !on('shareBtn') && (
        <Tooltip title="Copy the list as text – for Reddit, Discord, a forum post">
          <ToggleButton value="copy" size="small" selected={false} onClick={() => setCopyOpen(true)} sx={btnSx} data-lab="copyText"><ContentCopyIcon fontSize="small" /></ToggleButton>
        </Tooltip>
      )}
      {on('settings') && (
        <Tooltip title="Favorites settings">
          <ToggleButton value="gear" size="small" selected={!!gear} onClick={(e) => setGear(e.currentTarget)} sx={btnSx} data-lab="settings"><SettingsIcon fontSize="small" /></ToggleButton>
        </Tooltip>
      )}
    </Box>
  );

  // Own page only: its search field and order select sit above the favorites row.
  const ownBar = !integrated && (on('search') || sorts.length > 1) && (
    <Stack direction="row" alignItems="center" spacing={1} useFlexGap flexWrap="wrap">
      {on('search') && (
        <TextField size="small" placeholder="Search my favorites and notes" data-lab="search" value={q} onChange={(e) => setQ(e.target.value)}
          slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
          sx={{ width: { xs: '100%', sm: 260 }, '& input': { py: 0.9, fontSize: 14 } }} />
      )}
      {sorts.length > 1 && (
        <Stack direction="row" alignItems="center" spacing={0.5} data-lab="sorts rating myOrder likeDates">
          <Select size="small" value={sort} onChange={(e) => { const k = e.target.value as SortKey; A.setSort(k, SORT_DIR[k]); }}
            renderValue={(v) => <span><Typography component="span" sx={{ color: 'text.secondary', fontSize: 13 }}>Sort: </Typography>{SORT_LABEL[v as SortKey]}</span>}
            sx={{ fontSize: 14, '& .MuiSelect-select': { py: 0.9 } }}>
            {sorts.map((s) => (
              <MenuItem key={s.k} value={s.k} disabled={!!s.off} dense>
                {SORT_LABEL[s.k]}{s.off && <Typography component="span" sx={{ fontSize: 11, ml: 1, color: 'text.disabled' }}>({s.off})</Typography>}
              </MenuItem>
            ))}
          </Select>
          {on('sorts') && sort !== 'order' && (
            <Tooltip title={dir === -1 ? 'Descending – click to reverse' : 'Ascending – click to reverse'}>
              <IconButton size="small" onClick={() => A.setSort(sort, dir === 1 ? -1 : 1)}><SwapVertIcon fontSize="small" sx={{ transform: dir === 1 ? 'scaleY(-1)' : 'none' }} /></IconButton>
            </Tooltip>
          )}
        </Stack>
      )}
    </Stack>
  );

  const caption = (t: string) => <Typography sx={{ fontSize: 12, color: 'text.secondary', textAlign: integrated ? 'center' : 'left' }}>{t}</Typography>;
  const toolbar = (
    <Stack spacing={1} sx={{ mb: 2 }}>
      {ownBar}
      {!integrated && favRow}
      {semantic.on && caption(semantic.loading ? 'Searching by meaning…' : semantic.failed ? 'Semantic search did not respond.' : `${shown.length} of your favorites among the closest by meaning`)}
      {sort === 'order' && view !== 'tiers' && !(integrated && on('rankOff')) && caption(ordered
        ? (on('dragCards') ? 'My order: drag cards – the others make room. On a phone hold a card, then drag.' : 'My order: drag cards to rearrange, or ⋮ → Move up / down.')
        : 'My order, reversed – switch back to rearrange.')}
    </Stack>
  );

  const slice = page ? shown.slice(0, limit) : shown.slice((pg - 1) * 16, pg * 16);
  const groups = wantMode
    ? [...groupRows(slice.filter((r) => !r.built), sort), { label: 'Already built', rows: slice.filter((r) => r.built) }].filter((g) => g.rows.length)
    : groupRows(slice, sort);
  const rankOf = new Map(shown.map((r, i) => [r.id, i + 1]));
  const ranked = sort === 'order' && !on('rankOff');
  const empty = rows.length === 0
    ? (page ? 'Nothing here yet. Like a game, save it for later or make a build – it shows up here.' : 'You haven’t liked any games yet!')
    : semantic.on ? 'None of your favorites is among the closest by meaning.' : 'Nothing here with these filters.';

  const body = view === 'tiers' ? <TierBoard rows={shown} scale={scale} noShare={on('shareBtn')} title={shelfTitle(shelf, S.st.folders).replace('My favorite CYOAs', 'My CYOA tier list')} /> : (
    <Box ref={gridRef}>
      {shown.length === 0 && !semantic.loading && !semantic.failed && <Typography sx={{ color: 'text.secondary', py: 4, textAlign: 'center' }}>{empty}</Typography>}
      {sectioned && [...S.st.folders.map((f) => ({ key: f.id, name: f.name, color: f.color as string | null })), { key: 'none', name: 'Not in a folder', color: null }].map((sc) => {
        const inSec = shown.filter((r) => secOf(r).includes(sc.key));
        const rs = own ? sortRows(inSec, 'order', 1, viewOrder(sc.key)) : inSec;
        const folded = secFold.includes(sc.key);
        // The whole section, its gaps and the space under the last row included, takes a dropped card.
        return (
          <Box key={sc.key} data-zone={`sec:${sc.key}`} sx={{ pb: 2.5 }} onPointerDownCapture={() => { srcSec.current = sc.key; }}>
            <SecHeader k={sc.key} name={sc.name} color={sc.color} n={rs.length} folded={folded} onToggle={() => toggleSec(sc.key)} />
            {!folded && (rs.length ? (
              <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: { xs: 1, sm: view === 'small' ? 1.5 : 2 } }}>
                {rs.map((r, i) => (
                  <CardItem key={r.id} r={r} sec={sc.key} solid={!!secPrev?.copy && secPrev.id === r.id && secPrev.to !== sc.key}
                    rank={ranked ? (own ? i + 1 : rankOf.get(r.id)) : undefined} ordered small={view === 'small'} scale={scale} showNotes={prefs.showNotes} onMove={move} html5={html5} />
                ))}
              </Box>
            ) : <SecEmpty k={sc.key} />)}
          </Box>
        );
      })}
      {!sectioned && groups.map((gr, gi) => (
        <Box key={gr.label ?? gi} sx={{ mb: gr.label ? 3 : 0 }}>
          {gr.label && (
            <Typography sx={{ fontSize: 13, fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: 0.8, mb: 1, pb: 0.5, borderBottom: '1px solid rgba(255,255,255,.08)' }}>
              {gr.label} <Typography component="span" sx={{ fontSize: 12, color: 'text.disabled', fontWeight: 400 }}>{gr.rows.length}</Typography>
            </Typography>
          )}
          {page ? (
            <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: { xs: 1, sm: view === 'small' ? 1.5 : 2 } }}>
              {gr.rows.map((r) => (
                <CardItem key={r.id} r={r} rank={ranked ? rankOf.get(r.id) : undefined} ordered={sort === 'order'} small={view === 'small'} scale={scale} showNotes={prefs.showNotes} onMove={move} html5={html5} />
              ))}
            </Box>
          ) : (
            <Grid2 container spacing={{ xs: 1, sm: 2 }} justifyContent="center" sx={{ mt: 1 }}>
              {gr.rows.map((r) => (
                <Grid2 key={r.id} size={{ xs: 12, sm: 6, md: 3, lg: 3 }}>
                  <CardItem r={r} rank={ranked ? rankOf.get(r.id) : undefined} ordered={sort === 'order'} small scale={scale} showNotes={prefs.showNotes} onMove={move} html5={html5} />
                </Grid2>
              ))}
            </Grid2>
          )}
        </Box>
      ))}
      {page && shown.length > limit && (
        <Box sx={{ textAlign: 'center', mt: 2 }}><Button variant="outlined" onClick={() => setLimit((l) => l + 60)}>Show more ({shown.length - limit})</Button></Box>
      )}
      {!page && shown.length > 16 && (
        <Box sx={{ display: 'flex', justifyContent: 'center', mt: 2 }}>
          <Pagination count={Math.ceil(shown.length / 16)} page={pg} onChange={(_, v) => setPg(v)} color="primary"
            sx={{ '& .MuiPaginationItem-root': { color: '#e0e0e0', '&.Mui-selected': { backgroundColor: '#1976d2' } } }} />
        </Box>
      )}
    </Box>
  );

  const extras = (
    <>
      <Popover open={!!gear} anchorEl={gear} onClose={() => setGear(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        <Box sx={{ p: 2, width: 300 }}>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>Favorites settings</Typography>
          <FormControlLabel control={<Switch size="small" checked={prefs.showNotes} onChange={(e) => A.setPrefs({ showNotes: e.target.checked })} />}
            label={<Typography sx={{ fontSize: 14 }}>Show notes under cards</Typography>} sx={{ display: 'flex', mb: 0.5 }} />
          <FormControlLabel control={<Switch size="small" checked={prefs.catalogMarks} onChange={(e) => A.setPrefs({ catalogMarks: e.target.checked })} />}
            label={<Box><Typography sx={{ fontSize: 14 }}>My marks on catalog cards</Typography><Typography sx={{ fontSize: 11, color: 'text.secondary' }}>Saved / liked / note badges on the home page and search.</Typography></Box>}
            sx={{ display: 'flex', alignItems: 'flex-start', '& .MuiSwitch-root': { mt: -0.5 } }} />
        </Box>
      </Popover>
      <Menu anchorEl={shareMenu} open={!!shareMenu} onClose={() => setShareMenu(null)}>
        <MenuItem dense onClick={() => { setCopyOpen(true); setShareMenu(null); }}>
          <ContentCopyIcon sx={{ fontSize: 17, mr: 1.25, color: 'text.secondary' }} />Copy as text – for Reddit, Discord, a forum
        </MenuItem>
        {chartShare && (
          <MenuItem dense onClick={openChart}>
            <LeaderboardIcon sx={{ fontSize: 17, mr: 1.25, color: 'text.secondary' }} />Tier chart as a picture
          </MenuItem>
        )}
      </Menu>
      {chartOpen && <ShareDialog rows={shown} scale={scale} title={shelfTitle(shelf, S.st.folders).replace('My favorite CYOAs', 'My CYOA tier list')} onClose={() => setChartOpen(false)} />}
      {copyOpen && <CopyDialog rows={shown} ordered={sort === 'order'} tiers={view === 'tiers'} scale={scale} title={shelfTitle(shelf, S.st.folders)} onClose={() => setCopyOpen(false)} />}
      {panelMode === 'drawer' && hasPanels && (
        <DrawerPanels {...panelProps} open={!!drawer} tab={drawer ?? 'folders'} onTab={setDrawer} onClose={() => setDrawer(null)} />
      )}
      {panelMode === 'float' && hasPanels && winOpen && favOn && <NotesWindow {...panelProps} onClose={() => setWinOpen(false)} />}
    </>
  );

  const content = (
    <Stack direction="row" spacing={3} alignItems="flex-start">
      {folderSideOld && (
        <Box sx={{ width: 210, flexShrink: 0, position: 'sticky', top: 72, alignSelf: 'flex-start' }}>
          <Typography sx={{ fontSize: 11, color: 'text.disabled', textTransform: 'uppercase', letterSpacing: 1, px: 1, mb: 0.5 }}>Folders</Typography>
          <FolderList shelf={shelf} counts={shelves} onShelf={onShelf} />
        </Box>
      )}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        {toolbar}
        {panelMode === 'old' && on('desk') && page && !wide && <Collapse in={deskOpen}><Box sx={{ mb: 2, maxWidth: 720, height: 240, display: 'flex' }}><Desk pool={pool} /></Box></Collapse>}
        {body}
      </Box>
      {panelMode === 'old' && on('desk') && page && wide && <Box data-lab="desk" sx={{ width: 340, height: 420, flexShrink: 0, position: 'sticky', top: 72, display: 'flex' }}><Desk pool={pool} /></Box>}
    </Stack>
  );

  const dnd = (children: React.ReactNode) => (
    <DragProvider enabled={on('dragCards')} onMove={onDragMove} onDrop={onDragDrop} onCancel={() => { setPreview(null); setSecPrev(null); }}
      ghost={(id) => <Ghost r={rows.find((r) => r.id === id)} copyOk={canCopy} />} strip={view === 'tiers' ? strip.filter((t) => t.key !== 'want') : strip}>
      {children}
      {extras}
    </DragProvider>
  );

  if (!page) {
    // As on the site: Profile → "Liked Games" (collapsible, 16 per page, simplified cards).
    return (
      <Container maxWidth="md">
        <Typography variant="h4" component="h1" sx={{ mt: 4, mb: 1, color: '#e0e0e0', textAlign: 'center', fontSize: { xs: '2rem', sm: '2.5rem' } }}>
          Welcome, {S.username}!
        </Typography>
        <Typography sx={{ textAlign: 'center', color: 'text.disabled', fontSize: 12, mb: 2 }}>(Profile page – avatar, content preferences, hidden games, chat settings above this section)</Typography>
        <Box sx={{ backgroundColor: '#2e2e2e', p: 2, borderRadius: 2, my: 2, color: '#e0e0e0' }}>
          <Stack direction="row" alignItems="center" justifyContent="space-between" onClick={() => setExpanded((x) => !x)} sx={{ cursor: 'pointer' }}>
            <Typography variant="h6">Liked Games</Typography>
            <IconButton size="small" sx={{ color: '#e0e0e0' }}>{expanded ? <ExpandLessIcon /> : <ExpandMoreIcon />}</IconButton>
          </Stack>
          <Collapse in={expanded}>
            <Box sx={{ mt: 1 }}>{on('desk') && <Box sx={{ mb: 2, height: 200, display: 'flex' }}><Desk pool={pool} /></Box>}{dnd(content)}</Box>
          </Collapse>
        </Box>
      </Container>
    );
  }

  if (integrated) {
    // The home page in favorites mode: its search fields and bar on top (as HomePage lays them out),
    // the favorites row right under the bar, then the panels and the grid.
    return (
      <Container maxWidth={false} disableGutters sx={{ maxWidth: '2200px', mx: 'auto', px: { xs: 1, sm: 2, md: 3 }, pb: 2, pt: 2 }}>
        <Typography sx={{ fontSize: 12, color: 'warning.light', textAlign: 'center', mb: 1.25, whiteSpace: 'pre-line' }}>{LAB_TEXT.homeFields}</Typography>
        {dnd(
          <>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25, mb: 2, alignItems: 'center' }}>
              <HomeSearch tagPool={tagPool} authorPool={authorPool} titleHolder={favOn && on('search') ? 'Title or my note...' : 'Title...'} />
              <Box sx={{ width: '100%' }} data-lab="page">
                <FeedModeControls variant={narrow ? 'panel' : 'page'} onReroll={() => setRoll((n) => n + 1)}
                  likedTip={ownLists ? (sp.get('liked') === '1' ? 'Liked – back to the whole catalog' : 'What I liked') : favOn ? 'Favorites – back to the whole catalog' : 'Favorites: what you liked, saved or built'}
                  allTime={favOn} wantTip={wantBar ? (wantMode ? 'Want to play – back to the whole catalog' : 'Want to play – games I saved for later') : undefined}
                  builtTip={builtBar ? (builtMode ? 'Built – back to the whole catalog' : 'Built – games I made a build for, liked or not') : undefined} />
              </Box>
              {favOn && favRow}
            </Box>
            {favOn ? content : <CatalogCards filter={(gs) => homeFilter(gs, (g) => g, sp, false)} />}
          </>,
        )}
      </Container>
    );
  }

  return (
    <Box sx={{ px: { xs: 1, sm: 2, md: 3 }, py: 3, maxWidth: 2200, mx: 'auto' }}>
      <Box sx={{ mb: 2 }}>
        <Typography variant="h4" component="h1" data-lab="page" sx={{ fontWeight: 700, fontSize: { xs: '1.8rem', sm: '2.2rem' } }}>Favorites</Typography>
        <Typography sx={{ color: 'text.secondary', fontSize: 14 }}>
          {on('wantBtn') ? 'Games you liked, saved for later or made a build for.' : 'Games you liked.'} Private – only you see it.
        </Typography>
      </Box>
      {dnd(content)}
    </Box>
  );
}

function CopyDialog({ rows, ordered, tiers, scale, title, onClose }: { rows: Row[]; ordered: boolean; tiers: boolean; scale: Scale; title: string; onClose: () => void }) {
  const { on } = useLib();
  const [mode, setMode] = useState<'list' | 'ranked' | 'tiers'>(tiers && on('rating') ? 'tiers' : ordered ? 'ranked' : 'list');
  const [notes, setNotes] = useState(on('notes'));
  const [links, setLinks] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = exportText(rows, { mode, notes: notes && on('notes'), links, scale, title });
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ pb: 1 }}>Copy as text</DialogTitle>
      <DialogContent>
        <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mb: 1.5 }}>
          <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && setMode(v)}>
            <ToggleButton value="list" sx={{ textTransform: 'none', py: 0.25 }}>List</ToggleButton>
            <ToggleButton value="ranked" sx={{ textTransform: 'none', py: 0.25 }}>Numbered</ToggleButton>
            {on('rating') && <ToggleButton value="tiers" sx={{ textTransform: 'none', py: 0.25 }}>By rating</ToggleButton>}
          </ToggleButtonGroup>
          {on('notes') && <FormControlLabel control={<Switch size="small" checked={notes} onChange={(e) => setNotes(e.target.checked)} />} label={<Typography sx={{ fontSize: 13 }}>Notes</Typography>} />}
          <FormControlLabel control={<Switch size="small" checked={links} onChange={(e) => setLinks(e.target.checked)} />} label={<Typography sx={{ fontSize: 13 }}>Links</Typography>} />
        </Stack>
        <TextField multiline fullWidth minRows={8} maxRows={18} value={text} slotProps={{ htmlInput: { readOnly: true } }}
          sx={{ '& textarea': { fontFamily: 'monospace', fontSize: 12 } }} />
        <Typography sx={{ fontSize: 11, color: 'text.disabled', mt: 1 }}>Markdown – pastes well into Reddit and Discord. {rows.length} games, in the order shown on the page.</Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" startIcon={<ContentCopyIcon />} onClick={() => { void navigator.clipboard?.writeText(text); setCopied(true); }}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
