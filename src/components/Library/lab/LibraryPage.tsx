// Favorites as the lab proposes them. Flag `page` off: the Profile "Liked Games" section as it is on the
// site. On: either a mode of the catalog (place = catalog: the heart in the home bar turns the catalog
// into favorites; the home search fields and every order / period / year / format filter still
// apply) or an own page. The favorites row uses the home bar's pills so it reads as the same page.

import { useContext, useEffect, useMemo, useRef, useState } from 'react';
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
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import EditNoteIcon from '@mui/icons-material/EditNote';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import SwapVertIcon from '@mui/icons-material/SwapVert';
import StarIcon from '@mui/icons-material/Star';
import DateRangeIcon from '@mui/icons-material/DateRange';
import { Mark, marks, matchesMarks, nextMark, readFilters } from './filters';
import { MarkControls, markLabel } from './MarkControls';
import HistoryIcon from '@mui/icons-material/History';
import FormatListNumberedIcon from '@mui/icons-material/FormatListNumbered';
import IosShareIcon from '@mui/icons-material/IosShare';
import GameCard from '../../GameCard';
import FeedModeControls from '../../Home/FeedModeControls';
import { useLib } from './flags';
import {
  DEFAULT_PREFS, Row, Scale, SORT_DIR, SortKey, buildRows, exportText, fmtDay, groupRows, homeFilter, levelOf, mention, sortRows,
} from './model';
import { useLibActions, useLibStore } from './store';
import { EntryMenu, Marks, NoteEditor, RatingControl } from './bits';
import { PINK, WAIT, WANT } from './ui';
import { barButtonSx, barGroupSx } from './bar';
import { DragProvider, Hit, StripTarget, useDrag, useDragItem, useFlip } from './drag';
import { AutoFolderDef, AutoFolders, FolderList, NotesSheet, NotesWindow } from './Panels';
import { Cover, ShareDialog, TierBoard } from './Tier';
import { CatalogCards } from './CatalogPreview';
import HomeSearch from './HomeSearch';
import Desk from './Desk';
import { LAB_TEXT } from './labText';
import { CompactMarks, QuietNote } from './CardDetails';
import { GameReader, Reading } from './GameReader';
import { ShelfTools } from './ShelfTools';
import { CornerCheck, Selection, SelectionBar, SelectionButton } from './Selection';
import { SavedView, viewParams } from './shelf';
import { FavBridge } from './bridge';
import NotificationsActiveRoundedIcon from '@mui/icons-material/NotificationsActiveRounded';
import { WAIT_TITLE, WaitExplainer, useBellOn } from './WaitBell';

const SORT_LABEL: Record<SortKey, string> = {
  catalog: 'Newest in catalog', added: 'Date added', build: 'Last build', popular: 'Most liked', talk: 'Discussed',
  release: 'Release date', rating: 'My rating', order: 'My order', random: 'Random',
};
// Catalog bar `sort` param → favorites order.
const URL_SORT: Record<string, SortKey> = { added: 'added', fresh: 'catalog', released: 'release', top: 'popular', talk: 'talk', built: 'build', mine: 'rating', order: 'order' };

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

interface ItemProps {
  r: Row; rank?: number; ordered: boolean; sec?: string; solid?: boolean; scale: Scale; onMove: Move; html5: Html5 | null; sort: SortKey; updates: boolean;
  onFolder?: (id: string, from: string, to: string, copy: boolean) => void;
}

// solid: the original stays as it is while its copy is dragged to another folder.
// Marks on the cover's corner. oneBuildMark "cover": the build badge carries the last build date; wantOnCover: the
// "Want to play" bookmark with its date sits there too. The footer drops what moved here.
const pillSx = {
  display: 'flex', alignItems: 'center', gap: '3px', pl: '3px', pr: '7px', py: '2px', borderRadius: '6px',
  bgcolor: 'rgba(0,0,0,.62)', color: '#fff', fontSize: 12, fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap',
} as const;

function CoverMarks({ r, low }: { r: Row; low: boolean }) {
  const { on, choice } = useLib();
  const build = on('oneBuildMark') && choice('buildMarkAt') === 'cover' && on('buildMarks') && !!r.lastBuild;
  const want = on('wantOnCover') && on('wantBtn') && !!r.wantAt;
  if (!build && !want) return null;
  const n = (r.ib?.n ?? 0) + (on('staticBuilds') ? r.nb?.n ?? 0 : 0);
  return (
    <Box sx={{ position: 'absolute', left: 8, ...(low ? { bottom: 38 } : { top: 8 }), zIndex: 20, display: 'flex',
      flexDirection: 'column', alignItems: 'flex-start', gap: '4px' }}>
      {build && (
        <Tooltip title={`${n > 1 ? `${n} builds, last` : 'You made a build'} ${fmtDay(r.lastBuild!)}`} placement="top" arrow>
          <Box data-lab="oneBuildMark" sx={pillSx}>
            <AssignmentTurnedInIcon sx={{ fontSize: 18 }} />
            {fmtDay(r.lastBuild!)}{n > 1 && <Box component="span" sx={{ opacity: 0.7, ml: '2px' }}>×{n}</Box>}
          </Box>
        </Tooltip>
      )}
      {want && (
        <Tooltip title={`Want to play – saved ${fmtDay(r.wantAt!)}`} placement="top" arrow>
          <Box data-lab="wantOnCover" sx={pillSx}>
            <BookmarkIcon sx={{ fontSize: 18, color: WANT }} />
            {fmtDay(r.wantAt!)}
          </Box>
        </Tooltip>
      )}
    </Box>
  );
}

function CardItem({ r, rank, ordered, sec, solid, small, scale, showNotes, onMove, html5, sort, updates, onFolder }: ItemProps & { small: boolean; showNotes: boolean }) {
  const { on } = useLib();
  const { ids, select, open, picked, pick: pickCorner } = useContext(Selection);
  const { active } = useDrag();
  const isPicked = !!picked?.has(r.id);
  const compact = small && on('compactMarks');
  const look = open && (() => open(r.id, sec));
  const pick = select && (() => select(r.id));
  const { dragging, props } = useDragItem(r.id);
  const pointer = on('dragCards') && !ids;
  const footer = look || pick || on('buildMarks') || on('likeDates') || on('wantBtn') || on('folders') || on('rating') || on('notes') || on('myOrder');
  const dnd = pointer ? props : html5 && ordered && !ids ? html5Props(html5, r.id) : {};
  const inGroup = !!active && active !== r.id && isPicked && !!picked?.has(active) && picked.size > 1;
  const ghosted = (dragging && !solid) || inGroup || html5?.drag === r.id;
  const note = on('notes') && showNotes;
  return (
    <Box data-card={r.id} data-sec={sec} data-flip={sec ? `${sec}:${r.id}` : undefined}
      data-lab={small ? 'compactTitles compactAuthors' : undefined} {...dnd} sx={{
      position: 'relative', height: '100%', borderRadius: 1, cursor: pointer ? 'grab' : undefined,
      opacity: ghosted ? 0.3 : 1, outline: ghosted ? '2px dashed #ffb300' : isPicked ? '2px solid #4fc3f7' : 'none', outlineOffset: 2,
    }}>
      <Box ref={(el: HTMLDivElement | null) => { if (el) el.inert = !!ids; }}>
        {rank !== undefined && <RankBadge n={rank} />}
        <Box sx={{ position: 'relative' }}>
          <GameCard game={r.g} variant={small ? 'simplified' : 'standard'} compactTitle={small && on('compactTitles')} compactByline={small && on('compactAuthors')}
            hideBuildBadge={on('oneBuildMark')} />
          <CoverMarks r={r} low={small && on('compactTitles')} />
          {pickCorner && <CornerCheck title={r.g.title} checked={isPicked} any={!!picked?.size} toggle={() => pickCorner(r.id, sec)} />}
        </Box>
        {footer && (
          <Box sx={{ px: compact ? 0.25 : 0.5, pt: compact ? 0.375 : 0.75 }}>
            <Stack direction="row" alignItems="center" spacing={compact ? 0.25 : 0.5} useFlexGap flexWrap={compact ? 'nowrap' : 'wrap'}
              sx={compact ? { height: 28 } : undefined}>
              {compact ? <Box sx={{ flex: 1, minWidth: 0 }}>
                <CompactMarks r={r} sort={sort} updates={updates} open={look} />
              </Box> : <Box sx={{ flex: '1 1 62px', minWidth: 0 }}><Marks r={r} /></Box>}
              {on('rating') && <RatingControl id={r.id} rating={r.e.rating} scale={scale} compact={compact} />}
              <EntryMenu r={r} ordered={ordered} look={look} select={pick} onMove={(id, to) => onMove(id, to, sec)}
                sec={sec} onFolder={onFolder && sec ? (to, copy) => onFolder(r.id, sec, to, copy) : undefined} />
            </Stack>
            {note && (on('quietNotes') ? <QuietNote id={r.id} note={r.e.note} compact={small} />
              : <Box sx={{ mt: 0.5 }}><NoteEditor id={r.id} note={r.e.note} clamp={small ? 2 : undefined} compact={small} /></Box>)}
          </Box>
        )}
      </Box>
      {ids && pick && <SelectionButton checked={ids.has(r.id)} title={r.g.title} toggle={pick} />}
    </Box>
  );
}

// A folder section of My order (orderFolders): click folds it; a card dropped on it goes to the top of the folder.
function SecHeader({ k, name, color, n, folded, onToggle, inline }: { k: string; name: string; color: string | null; n: number; folded: boolean; onToggle: () => void; inline?: boolean }) {
  const { over, active } = useDrag();
  const hot = over === `sec:${k}`;
  return (
    <Stack direction="row" alignItems="center" data-drop={active ? `sec:${k}` : undefined} onClick={onToggle}
      role="button" tabIndex={0} aria-expanded={!folded} title={name}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }} sx={{
      cursor: 'pointer', userSelect: 'none', mb: folded ? 0 : 1, pb: 0.5, pt: 0.25, px: 0.5, borderRadius: '6px 6px 0 0',
      borderBottom: `1px solid ${hot && color ? color : 'rgba(255,255,255,.08)'}`, bgcolor: hot ? `${color ?? '#ffffff'}22` : undefined,
      '&:hover': { bgcolor: 'rgba(255,255,255,.03)' },
      ...(inline && { m: 0, py: 0, px: 0, height: '100%', border: 0, minWidth: 0, width: '100%', overflow: 'hidden' }),
    }}>
      <ExpandMoreIcon sx={{ fontSize: 18, color: 'text.disabled', mr: 0.5, transition: 'transform .15s', transform: folded ? 'rotate(-90deg)' : 'none' }} />
      {color && <Box sx={{ width: 9, height: 9, flexShrink: 0, borderRadius: '50%', bgcolor: color, mr: 1 }} />}
      <Typography noWrap={inline} sx={{ fontSize: 13, fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: 0.8, overflowWrap: 'anywhere' }}>
        {name} <Typography component="span" sx={{ fontSize: 12, color: 'text.disabled', fontWeight: 400 }}>{n}</Typography>
      </Typography>
      {hot && !inline && <Typography sx={{ fontSize: 12, color: 'text.secondary', ml: 1.5 }}>drop – to the top{k === 'none' ? ', out of every folder' : ' of the folder'}</Typography>}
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
function Ghost({ r, copyOk, count = 1 }: { r?: Row; copyOk?: boolean; count?: number }) {
  const { copy } = useDrag();
  if (!r) return null;
  return (
    <Paper sx={{ width: 104, p: 0.75, bgcolor: '#2b2b2b', border: '1px solid #ffb300', position: 'relative',
      ...(count > 1 && { boxShadow: '5px 5px 0 -1px #2b2b2b, 5px 5px 0 0 #ffb300, 10px 10px 0 -1px #2b2b2b, 10px 10px 0 0 #ffb30099' }) }}>
      {count > 1 && (
        <Box sx={{ position: 'absolute', top: -10, left: -10, minWidth: 24, height: 24, px: 0.75, borderRadius: 12, bgcolor: '#4fc3f7', color: '#111',
          fontWeight: 800, fontSize: 13, lineHeight: '24px', textAlign: 'center', zIndex: 1 }}>{count}</Box>
      )}
      {copyOk && copy && (
        <Box sx={{ position: 'absolute', top: -9, right: -9, width: 22, height: 22, borderRadius: '50%', bgcolor: '#ffb300', color: '#222', fontWeight: 800, fontSize: 17, lineHeight: '22px', textAlign: 'center' }}>+</Box>
      )}
      <Cover g={r.g} w={90} />
      <Typography sx={{ fontSize: 11, mt: 0.5, lineHeight: 1.2, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{r.g.title}</Typography>
    </Paper>
  );
}

// Target widths, not column counts: the grid can share space with a side panel.
const tierWidths = [58, 96, 144];
const sizes = ['S', 'M', 'L'];

function shelfTitle(shelf: string, folders: { id: string; name: string }[]): string {
  if (shelf.startsWith('f:')) return folders.find((f) => `f:${f.id}` === shelf)?.name ?? 'My list';
  return ({ all: 'My favorite CYOAs', liked: 'CYOAs I liked', want: 'CYOAs I want to play', wait: 'CYOAs I am waiting to see updated', built: 'CYOAs I made builds for', unbuilt: 'Liked, no build yet' } as Record<string, string>)[shelf] ?? 'My list';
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

// embedded: the live home page renders its own search and bar; the shelf draws the favorites row and the grid only.
export default function LibraryPage({ embedded = false }: { embedded?: boolean }) {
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
  const stable = page && on('stableHead');
  const scoped = on('scopedFilters');
  const tiersOn = on('tierBoard') && (!scoped || on('rating'));
  const bell = useBellOn();
  const [updatesOnly, setUpdatesOnly] = useState(false);
  const updates = page && on('sinceBuild') && on('buildMarks') && updatesOnly;
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [reading, setReading] = useState<Reading | null>(null);
  const integrated = page && choice('place') === 'catalog';
  const wantBar = integrated && on('wantBar') && on('wantBtn');
  const builtBar = integrated && on('builtBar') && on('buildMarks');
  const ownLists = wantBar || builtBar;
  const filters = useMemo(() => readFilters(sp, wantBar, builtBar), [sp, wantBar, builtBar]);
  const likedMode = filters.liked === '1';
  const wantMode = filters.want === '1';
  const builtMode = filters.built === '1';
  const filtered = marks.some((k) => filters[k]);
  const library = ownLists && !filtered && sp.get('library') === '1';
  const favOn = !integrated || (ownLists ? filtered || library : likedMode);
  const builtPill = on('buildMarks') && !builtBar && on('builtPill');
  const buildFilter = builtPill ? readFilters(sp, false, true).built : null;
  const [q, setQ] = useState('');
  const [pg, setPg] = useState(1);
  const [expanded, setExpanded] = useState(true);
  const [limit, setLimit] = useState(60);
  const [sectionLimits, setSectionLimits] = useState<Record<string, number>>({});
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
  const [winOpen, setWinOpenState] = useState(() => {
    try { return (localStorage.getItem('lib.lab.notesWinOpen') ?? (on('reviewPanel') ? '0' : '1')) !== '0'; }
    catch { return !on('reviewPanel'); }
  });
  const setWinOpen = (v: boolean) => { setWinOpenState(v); try { localStorage.setItem('lib.lab.notesWinOpen', v ? '1' : '0'); } catch { /* storage off */ } };
  const [roll, setRoll] = useState(1);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const view = (S.st.view === 'small' && on('cardSize')) || (S.st.view === 'tiers' && tiersOn) ? S.st.view : 'grid';
  const size = prefs.sizes?.tiers ?? 1;
  // Foldables: 300px leaves one huge column between `fold` and ~664px; 240 fits two, like the catalog.
  const foldTwo = useMediaQuery('(min-width: 540px) and (max-width: 663.95px)');
  const width = view === 'small' ? on('compactTitles') && narrow ? 132 : 168 : foldTwo ? 240 : 300;
  const phoneSearch = on('phoneSearch') && narrow;
  const [showFilters, setShowFilters] = useState(false);
  const phone = useMediaQuery('(max-width: 599.95px)');
  const foldCatalogFilters = phoneSearch && phone && favOn;
  const gridSx = {
    display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${width}px), 1fr))`,
    gap: { xs: 1, sm: view === 'small' ? 1.5 : 2 },
  };
  const semantic = useSemantic(integrated && favOn ? (sp.get('sem') || '').trim() : '');
  useFlip(gridRef, on('dragCards'), stable ? !!preview || !!secPrev : undefined);

  const rows = useMemo(() => buildRows(S.games, S.st, S.baseLiked, S.ib, S.nb, {
    likeDates: on('likeDates'), buildMarks: on('buildMarks'), staticBuilds: on('staticBuilds'), wantBtn: on('wantBtn'),
    moveOnBuild: prefs.moveOnBuild, notes: on('notes'), folders: on('folders'), rating: on('rating'),
    scoped, sinceBuild: on('sinceBuild'), demo: S.demo, wait: bell,
  }), [S.games, S.st, S.baseLiked, S.ib, S.nb, S.demo, on, scoped, prefs.moveOnBuild, bell]);

  // Order. Catalog mode: the home bar's order (+ favorites-only buttons). Own page: a select.
  const sorts: { k: SortKey; off?: string }[] = [{ k: 'catalog' }];
  if (on('sorts')) {
    sorts.push({ k: 'added', off: on('likeDates') ? undefined : 'needs like dates' });
    if (!scoped || on('buildMarks')) sorts.push({ k: 'build' });
    sorts.push({ k: 'popular' }, { k: 'release' });
  }
  if (on('rating')) sorts.push({ k: 'rating' });
  if (on('myOrder')) sorts.push({ k: 'order' });
  let sort: SortKey;
  let dir: 1 | -1;
  if (integrated) {
    const requested = sp.get('sort') || 'feed';
    const hidden = scoped && ['order', 'mine', 'added', 'built'].includes(requested) &&
      !sorts.some((s) => s.k === URL_SORT[requested] && !s.off);
    const u = hidden ? 'feed' : requested;
    // at rest: by the date a game joined the list (built: the last build)
    const rest: SortKey = builtMode ? 'build' : on('likeDates') ? 'added' : 'catalog';
    sort = sp.get('seed') === 'random' ? 'random' : u === 'feed' || (u === 'built' && filters.built === '-1') ? rest : URL_SORT[u] ?? rest;
    dir = sort === 'random' ? 1 : !hidden && sp.get('dir') === 'asc' ? (-SORT_DIR[sort] as 1 | -1) : SORT_DIR[sort];
  } else {
    const ok = sorts.some((s) => s.k === S.st.sort && !s.off);
    sort = ok ? S.st.sort : 'catalog';
    dir = ok ? S.st.dir : -1;
  }
  const byMatch = semantic.on && !sp.has('sort') && sp.get('seed') !== 'random';
  if (byMatch) sort = 'catalog';
  const ordered = sort === 'order' && dir === 1;
  // Favorites-only orders: a group of their own in the favorites row (in the home bar they made it jump in width
  // and read as duplicates of the shelves). Same `sort` / `dir` params and the same carousel as the bar's order
  // group: an inactive button → descending, the active one → reversed, again → back to the rest order.
  const favOrders: { key: string; tip: [string, string]; icon: React.ReactElement }[] = [
    ...(on('sorts') && on('likeDates') ? [{ key: 'added', tip: ['Recently saved', 'Earliest saved'] as [string, string], icon: <DateRangeIcon fontSize="small" /> }] : []),
    ...(on('sorts') && on('buildMarks') ? [{ key: 'built', tip: ['Last build first', 'Oldest build first'] as [string, string], icon: <HistoryIcon fontSize="small" /> }] : []),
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
  const favOrder = sp.get('seed') !== 'random' && !(urlSort === 'built' && filters.built === '-1') && favOrders.some((o) => o.key === urlSort) ? urlSort : null;
  const patchUrl = (o: Record<string, string | null>) => setSp((prev) => {
    const n = new URLSearchParams(prev);
    Object.entries(o).forEach(([k, v]) => (v ? n.set(k, v) : n.delete(k)));
    return n;
  }, { replace: true });
  const onMark = (key: Mark | 'all') => {
    if (scoped && key === 'all' && (filtered || shelf !== 'all' || updates || buildFilter)) {
      A.setShelf('all');
      setUpdatesOnly(false);
      patchUrl({ liked: null, want: null, built: null, unbuilt: null, match: null, library: '1' });
      return;
    }
    const next = key === 'all' ? { liked: null, want: null, built: null } : { ...filters, [key]: nextMark(filters[key]) };
    if (key !== 'all' && builtPill) next.built = buildFilter;
    const all = key === 'all' ? !library : scoped && !marks.some((k) => next[k] && (k !== 'built' || builtBar));
    const leave = !all && !marks.some((k) => next[k] && (k !== 'built' || builtBar));
    if (leave) next.built = null;
    const dropBuildSort = next.built === '-1' && urlSort === 'built';
    patchUrl({ ...next, library: all ? '1' : null, match: null, unbuilt: null,
      ...((dropBuildSort || (leave && favOrders.some((o) => o.key === urlSort))) && { sort: null, dir: null }) });
  };
  const bridge = useContext(FavBridge);
  useEffect(() => {
    if (!embedded) return;
    bridge.current = onMark;
    return () => { bridge.current = null; };
  });
  const onFavOrder = (v: string | null) => {
    if (v) patchUrl({ sort: v, dir: null, seed: null });
    else if (!urlAsc) patchUrl({ dir: 'asc' });
    else patchUrl({ sort: null, dir: null });
  };

  const shelves = useMemo(() => {
    const c = new Map<string, number>();
    const inc = (k: string) => c.set(k, (c.get(k) ?? 0) + 1);
    rows.forEach((r) => {
      inc('all');
      if (r.liked) inc('liked');
      if (r.wantAt) inc('want');
      if (r.built) inc('built');
      r.e.folders?.forEach((f) => inc(`f:${f}`));
      if (r.e.wait) inc('wait');
    });
    return c;
  }, [rows]);
  const shelfDefs: { k: string; label: string; icon?: React.ReactElement; tip?: string }[] = ownLists ? [] : [
    { k: 'all', label: 'All', tip: 'Everything in your Favorites – private, only you see it' },
    { k: 'liked', label: 'Liked', icon: <FavoriteIcon sx={{ fontSize: 16, mr: 0.75, color: PINK }} /> },
  ];
  if (on('wantBtn') && !ownLists) shelfDefs.push({ k: 'want', label: 'Want to play', icon: <BookmarkIcon sx={{ fontSize: 16, mr: 0.75, color: WANT }} /> });
  const shelfOk = (on('shelves') && shelfDefs.length > 0 && shelfDefs.some((s) => s.k === S.st.shelf)) || (on('folders') && S.st.shelf.startsWith('f:') && S.st.folders.some((f) => `f:${f.id}` === S.st.shelf))
    || (bell && S.st.shelf === 'wait');
  const shelf = shelfOk ? S.st.shelf : 'all';
  // noShelfTools: a folder and the automatic "Updated since my build" exclude each other
  const onShelf = (s: string) => { A.setShelf(s === shelf ? 'all' : s); if (on('noShelfTools')) setUpdatesOnly(false); };

  // secOrder: every folder keeps its own My order (a game in two folders has a place in each); 'none' – the games
  // outside folders. A folder without one yet follows the common order.
  const own = on('secOrder') && on('orderFolders') && on('folders');
  const flatKey = own && shelf.startsWith('f:') ? shelf.slice(2) : null; // one folder picked: its order
  const orderOf = (key: string | null) => (key !== null && S.st.orders?.[key]) || S.st.order;
  const viewOrder = (key: string | null) => (preview && preview.key === key ? preview.o : orderOf(key));

  // The viewer's own text, searched by the Title field together with the title.
  const ownText = (r: Row) => [r.e.note ?? '', ...(r.e.folders ?? []).map((f) => S.st.folders.find((x) => x.id === f)?.name ?? '')].join(' ');

  const matching = useMemo(() => {
    if (scoped && !page) return sortRows(rows.filter((r) => r.liked), 'catalog', -1, []);
    let rs = integrated ? homeFilter(rows, (r) => r.g, sp, true, on('search') ? ownText : undefined) : rows;
    if (ownLists) rs = rs.filter((r) => matchesMarks(r, filters));
    // "Date added" = when the game joined the lists picked in the bar (♥ like, 🔖 bookmark, ☑ last build); several
    // picked – the latest of them. Drives the order, the month headers and the date shown under the card.
    if (ownLists && (likedMode || wantMode || builtMode)) {
      rs = rs.map((r) => {
        const ds = [likedMode && r.likedAt, wantMode && r.wantAt, builtMode && r.lastBuild].filter((x): x is number => !!x);
        return { ...r, added: ds.length ? Math.max(...ds) : undefined };
      });
    }
    if (buildFilter) rs = rs.filter((r) => r.built === (buildFilter === '1'));
    if (shelf === 'liked') rs = rs.filter((r) => r.liked);
    else if (shelf === 'want') rs = rs.filter((r) => r.wantAt);
    else if (shelf.startsWith('f:')) rs = rs.filter((r) => r.e.folders?.includes(shelf.slice(2)));
    else if (shelf === 'wait') rs = rs.filter((r) => r.e.wait);
    const s = q.trim().toLowerCase();
    if (!integrated && on('search') && s) {
      rs = rs.filter((r) => (r.g.title || '').toLowerCase().includes(s)
        || r.g.expand?.authors?.some((a) => a.name?.toLowerCase().includes(s))
        || ownText(r).toLowerCase().includes(s));
    }
    if (semantic.on) {
      const sc = semantic.scores;
      if (!sc) return [];
      rs = rs.filter((r) => sc.has(r.id));
      if (byMatch) return rs.sort((a, b) => sc.get(b.id)! - sc.get(a.id)!);
    }
    return sortRows(rs, sort, dir, viewOrder(flatKey), roll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, integrated, sp, shelf, ownLists, filters, likedMode, wantMode, builtMode, buildFilter, byMatch, q, sort, dir, preview, S.st.order, S.st.orders, flatKey, S.st.folders, roll, on, semantic.on, semantic.scores, scoped, page]);
  const changed = useMemo(() => matching.filter((r) => r.updatedAfterBuild), [matching]);
  const shown = updates ? changed : matching;
  const batch = page && favOn && view !== 'tiers' && on('batchEdit') && (on('folders') || on('wantBtn'));
  // cornerSelect replaces the select mode: cards stay live, the tick picks them, picked cards drag together
  const corner = page && favOn && view !== 'tiers' && on('cornerSelect');
  const ids = shown.map((r) => r.id);
  const selected = selection && (batch || corner) ? ids.filter((id) => selection.has(id)) : [];
  // the dragged game and, when it is picked with others, every picked game in the shown order
  const groupOf = (id: string): string[] => (corner && selection?.has(id) && selection.size > 1 ? ids.filter((x) => selection.has(x)) : [id]);
  // Never keep an invisible selection after applying another filter.
  const scope = JSON.stringify([sp.toString(), shelf, updates, q, batch, corner]);
  useEffect(() => setSelection(null), [scope]);
  // cornerSelect: the folder section each game was picked in – a group move cuts it from there
  const pickSec = useRef(new Map<string, string>());
  const pickCorner = (id: string, sec?: string) => {
    if (sec && !selection?.has(id)) pickSec.current.set(id, sec); else pickSec.current.delete(id);
    select(id);
  };
  const select = (id: string) => setSelection((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const reset = () => {
    A.setShelf('all');
    setUpdatesOnly(false);
    setQ('');
    setSp(integrated ? ownLists ? { library: '1' } : { liked: '1' } : {}, { replace: true });
  };
  const applyView = (v: SavedView) => {
    A.setShelf(v.shelf);
    setUpdatesOnly(v.updates);
    if (!integrated) { A.setSort(v.sort, v.dir); setQ(v.query); }
    setSp(viewParams(new URLSearchParams(v.params), integrated), { replace: true });
  };

  // ----- folder sections of My order
  // one folder picked (yours or Waiting for updates): a flat list, no sections
  const sectioned = on('orderFolders') && on('folders') && page && sort === 'order' && view !== 'tiers' && !shelf.startsWith('f:') && shelf !== 'wait';
  const folderIds = useMemo(() => new Set(S.st.folders.map((f) => f.id)), [S.st.folders]);
  const known = (r: Row) => (r.e.folders ?? []).filter((f) => folderIds.has(f));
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
    const inKey = (r: Row) => (key === 'none' ? known(r).length === 0 : key === 'wait' ? !!r.e.wait : !!r.e.folders?.includes(key));
    return sortRows(rows.filter((r) => r.id !== id && inKey(r)), 'order', 1, viewOrder(key)).map((r) => r.id);
  };
  const move: Move = (id, to, sec) => {
    const key = keyOf(sec ?? null);
    const all = listOf(key, '');
    const visible = new Set(shown.filter((r) => !sec || secOf(r).includes(sec)).map((r) => r.id));
    const peers = all.filter((x) => visible.has(x));
    const i = peers.indexOf(id);
    const target = to === 'top' ? peers[0] : peers[i + (to === 'up' ? -1 : 1)];
    if (!target || target === id) return;
    const o = all.filter((x) => x !== id);
    o.splice(o.indexOf(target) + (to === 'down' ? 1 : 0), 0, id);
    A.setOrderOf(key, o);
  };
  // menuCopy: the card menu moves a game to another folder section or adds a copy there. A copy goes to the top
  // of the target's own order (secOrder) so it is easy to spot.
  const toFolder = sectioned && on('menuCopy') ? (id: string, from: string, to: string, copy: boolean) => {
    const name = S.games.get(id)?.title ?? 'Game';
    const fname = S.st.folders.find((f) => f.id === to)?.name ?? 'Not in a folder';
    A.moveToFolder(id, from === 'none' ? null : from, to === 'none' ? null : to, copy);
    const key = keyOf(to);
    if (key !== null) A.setOrderOf(key, [id, ...listOf(key, id)]);
    S.notify(copy ? `${name} – a copy in ${fname} too` : `${name} → ${fname}`);
  } : undefined;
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
  const secAt = (hit: Hit) => (!sectioned || !ordered ? null : hit.card?.sec ?? (hit.drop?.startsWith('sec:') ? hit.drop.slice(4) : null));
  // `key`'s order with `id` next to the card under the pointer; a header or an empty section – at the top
  // grp: the dragged game, or the picked group (cornerSelect) – it lands as one block in its shown order
  const placed = (key: string | null, grp: string[], hit: Hit, sec: string | null): string[] | null => {
    if (!ordered) return null;
    const o = listOf(key, grp[0]).filter((x) => !grp.includes(x));
    if (hit.card) {
      if (grp.includes(hit.card.id)) return null;
      const at = o.indexOf(hit.card.id);
      if (at < 0) return null;
      o.splice(hit.card.after ? at + 1 : at, 0, ...grp);
      return o;
    }
    if (!sec || hit.drop !== `sec:${sec}`) return null;
    if (key !== null) return [...grp, ...o];
    const first = shown.find((r) => !grp.includes(r.id) && secOf(r).includes(sec)); // the common order: before the section's first card
    if (!first) return null;
    o.splice(o.indexOf(first.id), 0, ...grp);
    return o;
  };
  const onDragMove = (id: string, hit: Hit) => {
    const sec = secAt(hit);
    // the Waiting section is not a folder: no folder preview into or out of it
    if (sec) setSecPrev(sec === srcSec.current || sec === 'wait' || srcSec.current === 'wait' ? null : { id, to: sec, copy: canCopy && !!hit.copy && sec !== 'none' });
    const key = keyOf(sec);
    const o = placed(key, groupOf(id), hit, sec);
    if (o) setPreview({ key, o });
  };
  const onDragDrop = (id: string, hit: Hit) => {
    const grp = groupOf(id);
    const name = grp.length > 1 ? `${grp.length} games` : S.games.get(id)?.title ?? 'Game';
    const has = (g: string, fid: string) => !!S.st.entries[g]?.folders?.includes(fid);
    const sec = secAt(hit);
    setSecPrev(null);
    if (on('safeDrag') && !hit.card && !hit.drop) { setPreview(null); return; }
    if (sec) {
      const from = srcSec.current;
      const copy = canCopy && !!hit.copy && sec !== 'none';
      // each game leaves the section it was picked in (the dragged one – where the drag began)
      const fromOf = (g: string) => (g === id ? from : pickSec.current.get(g) ?? from);
      const moving = grp.filter((g) => fromOf(g) && fromOf(g) !== sec);
      if (sec === 'wait') {
        // into Waiting for updates: the bell rings, folders stay
        const add = grp.filter((g) => !A.isWaiting(g));
        if (add.length) A.waitFor(add, `${name} → ${WAIT_TITLE}`);
      } else if (moving.some((g) => fromOf(g) === 'wait')) {
        // out of Waiting for updates into a folder: added to it, still waiting (the bell is stopped from the card)
        const add = sec === 'none' ? [] : moving.filter((g) => !has(g, sec));
        add.forEach((g) => A.toggleFolder(g, sec));
        if (add.length) S.notify(`${name} → ${S.st.folders.find((f) => f.id === sec)?.name ?? 'folder'}`);
      } else if (moving.length) {
        const fname = S.st.folders.find((f) => f.id === sec)?.name ?? 'Not in a folder';
        if (copy && moving.every((g) => has(g, sec))) {
          S.notify(`Already in ${fname}`);
          if (on('safeDrag')) { setPreview(null); return; }
        }
        else {
          moving.forEach((g) => {
            const f = fromOf(g)!;
            if (!(copy && has(g, sec))) A.moveToFolder(g, f === 'none' ? null : f, sec === 'none' ? null : sec, copy);
            if (!copy) pickSec.current.set(g, sec);
          });
          S.notify(copy && from !== 'none' ? `${name} – a copy in ${fname} too` : `${name} → ${fname}`);
        }
      }
      const key = keyOf(sec);
      // A fast release can come before the preview re-rendered: place by the target itself.
      const o = placed(key, grp, hit, sec) ?? (preview?.key === key ? preview.o : null);
      if (o) A.setOrderOf(key, o);
      setPreview(null);
      return;
    }
    if (hit.drop?.startsWith('folder:')) {
      const fid = hit.drop.slice(7);
      const f = S.st.folders.find((x) => x.id === fid);
      const add = grp.filter((g) => !has(g, fid));
      if (f && add.length) { add.forEach((g) => A.toggleFolder(g, fid)); S.notify(`${name} → ${f.name}`); } else if (f) S.notify(`Already in ${f.name}`);
    } else if (hit.drop === 'notes') {
      const links = grp.map((g) => S.games.get(g)).filter((g): g is NonNullable<typeof g> => !!g).map(mention).join(' ');
      if (links) { A.setDesk(`${S.st.desk.replace(/\s+$/, '')}${S.st.desk.trim() ? '\n' : ''}${links} `); S.notify(`${name} → My notes`); }
    } else if (hit.drop === 'wait') {
      const add = grp.filter((g) => !A.isWaiting(g));
      if (add.length) A.waitFor(add, `${name} → ${WAIT_TITLE}`); else S.notify(`Already in ${WAIT_TITLE}`);
    } else if (hit.drop === 'want') {
      const add = grp.filter((g) => !A.isWanted(g));
      if (add.length) { add.forEach((g) => A.toggleWant(g)); S.notify(`${name} → Want to play`); }
    } else if (hit.drop?.startsWith('tier:')) {
      const lv = Number(hit.drop.slice(5));
      grp.forEach((g) => { if (!on('safeDrag') || levelOf(S.st.entries[g]?.rating) !== lv) A.setRating(g, lv ? lv * 2 : undefined); });
    } else {
      const key = keyOf(null);
      const o = placed(key, grp, hit, null) ?? (preview?.key === key ? preview.o : null);
      if (o) A.setOrderOf(key, o);
    }
    setPreview(null);
  };
  const strip: StripTarget[] = [
    ...(on('wantBtn') ? [{ key: 'want', label: 'Want to play', color: WANT, icon: <BookmarkIcon sx={{ fontSize: 16, color: WANT }} /> }] : []),
    ...(bell ? [{ key: 'wait', label: WAIT_TITLE, color: WAIT, icon: <NotificationsActiveRoundedIcon sx={{ fontSize: 16, color: WAIT }} /> }] : []),
    ...(on('folders') ? S.st.folders.map((f) => ({ key: `folder:${f.id}`, label: f.name, color: f.color })) : []),
    ...(on('desk') ? [{ key: 'notes', label: 'My notes', color: '#9fdcff', icon: <EditNoteIcon sx={{ fontSize: 16, color: '#9fdcff' }} /> }] : []),
  ];

  // ----- panels for folders and notes
  // One floating window on a PC (panels on), a drawer on phones; without the flag – the round 1 sides.
  const panelMode: 'old' | 'float' | 'drawer' = !page ? 'old' : narrow ? 'drawer' : on('panels') ? 'float' : 'old';
  const hasPanels = on('folders') || on('desk');
  const folderSideOld = page && panelMode === 'old' && on('folders') && !narrow;
  const foldersInPanel = panelMode === 'float' && on('folders');
  const folderPills = on('folders') && !folderSideOld && !foldersInPanel && panelMode !== 'drawer';
  const pool = useMemo(() => {
    const seen = new Set<string>();
    return [...rows.map((r) => r.g), ...S.catalog].filter((g) => !seen.has(g.id) && seen.add(g.id));
  }, [rows, S.catalog]);
  // notesEverywhere: folders & notes also over the plain catalog (heart off). A folder picked there opens Favorites.
  const notesAll = integrated && on('notesEverywhere') && on('desk');
  const enterFav = () => { if (!favOn) patchUrl(ownLists ? { library: '1' } : { liked: '1' }); };
  const panelProps = { folders: on('folders'), desk: on('desk'), pool, shelf, counts: shelves,
    onShelf: (s: string) => { enterFav(); onShelf(s); } };

  // Suggestions of the search fields: tags and authors of what the page shows.
  const searchPool = useMemo(() => favOn ? rows.map((r) => r.g) : S.catalog, [favOn, rows, S.catalog]);
  const tagPool = useMemo(() => searchPool.flatMap((g) => g.expand?.tags?.map((t) => t.name) ?? []), [searchPool]);
  const authorPool = useMemo(() => searchPool.flatMap((g) => g.expand?.authors?.map((a) => a.name).filter(Boolean) ?? []) as string[], [searchPool]);

  const btnSx = barButtonSx(theme, narrow);
  const chartShare = on('tierBoard') && on('chartShare') && on('rating');
  const openChart = () => { setChartOpen(true); setShareMenu(null); };
  // The bar's direction colours: green – more / newer on top, red – reversed.
  const orderTone = urlAsc ? theme.palette.error.main : theme.palette.success.main;
  const groupSx = barGroupSx(theme, narrow);
  const summary = ownLists ? marks.flatMap((k) => filters[k] ? [markLabel(k, filters[k])] : []).join(' + ') : '';
  const listTitle = shelf === 'all' && summary ? summary : shelfTitle(shelf, S.st.folders);
  const sortCaption = byMatch ? 'Best match' : sort === 'random' ? 'Random'
    : `${SORT_LABEL[sort]} ${dir === 1 ? '↑' : '↓'}`;

  // Favorites row: shelves, folders (when no panel shows them), view, actions – in the home bar's pills.
  const favRow = (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: narrow ? 1.25 : 1, alignItems: 'center', justifyContent: integrated ? 'center' : 'flex-start', width: '100%' }}>
      {integrated && favOrders.length > 0 && (
        <>
          <ToggleButtonGroup exclusive size="small" value={favOrder} onChange={(_, v: string | null) => onFavOrder(v)} aria-label="Favorites order" data-lab="sorts rating myOrder"
            sx={{ ...(groupSx as object), '& .MuiToggleButton-root.Mui-selected': { color: orderTone, bgcolor: alpha(orderTone, 0.18), '&:hover': { bgcolor: alpha(orderTone, 0.26) } } }}>
            {favOrders.map((o) => {
              const tip = o.tip[favOrder === o.key && urlAsc ? 1 : 0];
              const disabled = o.key === 'built' && filters.built === '-1';
              return <Tooltip key={o.key} title={disabled ? '' : tip}><ToggleButton disabled={disabled} value={o.key} aria-label={tip}>{o.icon}</ToggleButton></Tooltip>;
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
        <Tooltip title={buildFilter === '-1' ? 'No build · Click to clear' : 'Has a build · Click again for no build'}>
          <ToggleButton value="built" size="small" selected={!!buildFilter} data-lab="builtPill"
            onClick={() => patchUrl({ built: nextMark(buildFilter), unbuilt: null })}
            sx={{ ...btnSx, minWidth: 96, textDecoration: buildFilter === '-1' ? 'line-through' : 'none' }}>
            <AssignmentTurnedInIcon sx={{ fontSize: 16, mr: 0.75 }} />Built
          </ToggleButton>
        </Tooltip>
      )}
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
      {(on('cardSize') || tiersOn) && (
        <>
          {((on('shelves') && shelfDefs.length > 0) || folderPills || builtPill) && barDivider}
          <ToggleButtonGroup exclusive size="small" value={view} onChange={(_, v) => v && A.setView(v)} sx={groupSx} aria-label="View" data-lab="cardSize tierBoard">
            <ToggleButton value="grid" aria-label="Cards"><Tooltip title="Cards"><GridViewIcon fontSize="small" /></Tooltip></ToggleButton>
            {on('cardSize') && <ToggleButton value="small" aria-label="Small cards"><Tooltip title="Small cards"><ViewModuleIcon fontSize="small" /></Tooltip></ToggleButton>}
            {tiersOn && <ToggleButton value="tiers" aria-label="Tier chart"><Tooltip title="Tier chart"><LeaderboardIcon fontSize="small" /></Tooltip></ToggleButton>}
          </ToggleButtonGroup>
        </>
      )}
      {barDivider}
      <Box sx={phoneSearch && phone ? { display: 'flex', alignItems: 'center', gap: 1.25 } : { display: 'contents' }}>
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

  const pgShown = scoped ? Math.min(pg, Math.max(1, Math.ceil(shown.length / 16))) : pg;
  const slice = page ? shown.slice(0, limit) : shown.slice((pgShown - 1) * 16, pgShown * 16);
  const groups = groupRows(slice, sort);
  const totals = new Map(stable && shown.length > limit ? groupRows(shown, sort).map((gr) => [gr.label, gr.rows.length]) : []);
  const ranked = sort === 'order' && !on('rankOff');
  const rankOf = new Map(ranked ? shown.map((r, i) => [r.id, i + 1] as const) : []);
  const sections = new Map<string, Row[]>();
  if (sectioned) {
    for (const r of shown) {
      for (const key of secOf(r)) {
        if (!sections.has(key)) sections.set(key, []);
        sections.get(key)!.push(r);
      }
    }
    if (own) sections.forEach((rs, key) => sections.set(key, sortRows(rs, 'order', dir, viewOrder(key))));
  }
  // Waiting for updates (waitFolder) leads, while it holds games: a label like a folder – its games also stay in
  // their folders' sections
  const waitRows = sectioned && bell ? shown.filter((r) => r.e.wait) : [];
  if (waitRows.length) sections.set('wait', own ? sortRows(waitRows, 'order', dir, viewOrder('wait')) : waitRows);
  const allSections = [
    ...(waitRows.length ? [{ key: 'wait', name: WAIT_TITLE, color: WAIT as string | null }] : []),
    ...S.st.folders.map((f) => ({ key: f.id, name: f.name, color: f.color as string | null })),
    { key: 'none', name: 'Not in a folder', color: null }];
  // Keep the first row visible under filters, without reordering the drop targets mid-drag.
  if (sectioned && stable) {
    const occupied = new Set(shown.flatMap((r) => {
      const fs = known(r);
      return fs.length ? fs : ['none'];
    }));
    if (waitRows.length) occupied.add('wait');
    allSections.sort((a, b) => Number(occupied.has(b.key)) - Number(occupied.has(a.key)));
  }
  const openReader = (id: string, section?: string) => {
    const list = section ? sections.get(section)?.map((r) => r.id) ?? ids : ids;
    setReading({ ids: list, start: list.indexOf(id), draw: false });
  };
  const sectionHeader = (sc: typeof allSections[number], inline = false) => (
    <SecHeader k={sc.key} name={sc.name} color={sc.color} n={sections.get(sc.key)?.length ?? 0} inline={inline}
      folded={secFold.includes(sc.key)} onToggle={() => toggleSec(sc.key)} />
  );
  const monthHeader = (gr: typeof groups[number], inline = false) => (
    <Typography noWrap title={gr.label ?? undefined} sx={{ fontSize: { xs: 12, sm: 13 }, fontWeight: 700, color: 'text.secondary',
      textTransform: 'uppercase', letterSpacing: 0.8, ...(!inline && { mb: 1, pb: 0.5, borderBottom: '1px solid rgba(255,255,255,.08)' }) }}>
      {gr.label} <Typography component="span" sx={{ fontSize: 12, color: 'text.disabled', fontWeight: 400 }}>{totals.get(gr.label) ?? gr.rows.length}</Typography>
    </Typography>
  );
  const firstGroup = view === 'tiers' || !shown.length ? null
    : sectioned ? sectionHeader(allSections[0], true) : groups[0]?.label ? monthHeader(groups[0], true) : null;
  const activeFolder = !folderPills && S.st.folders.find((f) => `f:${f.id}` === shelf);
  const folderButton = activeFolder && (
    <Tooltip title={`${activeFolder.name} · Clear folder filter`}>
      <ToggleButton value="folder" size="small" selected onClick={() => A.setShelf('all')} aria-label={`Clear folder ${activeFolder.name}`}
        sx={{ ...btnSx, maxWidth: stable ? (firstGroup ? '55%' : '100%') : '45%', minWidth: 0, height: 27, px: 0.85 }}>
        <Box sx={{ width: 8, height: 8, flexShrink: 0, borderRadius: '50%', bgcolor: activeFolder.color, mr: 0.75 }} />
        <Typography noWrap sx={{ fontSize: 12 }}>{activeFolder.name}</Typography><CloseIcon sx={{ fontSize: 14, ml: 0.5, opacity: 0.7 }} />
      </ToggleButton>
    </Tooltip>
  );
  const updatesButton = updates && (
    <Button size="small" color="success" onClick={() => setUpdatesOnly(false)} aria-label="Clear updated since my build"
      sx={{ flexShrink: 0, fontSize: 12, color: 'success.light', textTransform: 'none', height: 27, px: 0.5, minWidth: 0 }}>
      Updated <CloseIcon sx={{ fontSize: 14, ml: 0.25 }} />
    </Button>
  );
  const waitButton = shelf === 'wait' && (
    <Tooltip title={`${WAIT_TITLE} · Show all`}>
      <Button size="small" onClick={() => A.setShelf('all')} aria-label={`Clear ${WAIT_TITLE}`}
        sx={{ flexShrink: 0, fontSize: 12, color: WAIT, textTransform: 'none', height: 27, px: 0.5, minWidth: 0 }}>
        <NotificationsActiveRoundedIcon sx={{ fontSize: 15, mr: 0.4 }} />Waiting <CloseIcon sx={{ fontSize: 14, ml: 0.25 }} />
      </Button>
    </Tooltip>
  );
  const description = semantic.loading ? 'Searching by meaning…' : semantic.failed ? 'Semantic search did not respond.'
    : [summary, games(shown.length), sortCaption].filter(Boolean).join(' · ');
  const orderHint = sort === 'order' && view !== 'tiers' && !(integrated && on('rankOff')) ?
    (ordered ? (on('dragCards') ? 'Drag to rearrange. On a phone, hold first.' : 'Drag to rearrange, or use Move in the card menu.')
      : 'Switch back to My order to rearrange.') : '';
  // Save the visible filters only. A disabled lab switch can leave dormant parameters in the URL.
  const params = viewParams(sp, integrated);
  if (!wantBar) params.delete('want');
  if (!builtBar && !builtPill) { params.delete('built'); params.delete('unbuilt'); }
  if (params.has('sort') && URL_SORT[urlSort] !== sort) { params.delete('sort'); params.delete('dir'); }
  const tools = page && !on('noShelfTools') && (on('savedViews') || on('pickOne') || (on('sinceBuild') && on('buildMarks')) || batch) && (
    <ShelfTools current={{ integrated, shelf, params: params.toString(), query: !integrated && on('search') ? q : '', sort, dir, updates }}
      count={shown.length} updatesCount={changed.length} onApply={applyView} onUpdates={() => setUpdatesOnly(!updatesOnly)}
      onSelect={batch && !corner ? () => setSelection(new Set()) : undefined} onPick={() => setReading({ ids, start: 0, draw: true })}
      summary={[activeFolder && activeFolder.name, updates && 'Updated since my build', description, orderHint].filter(Boolean).join(' · ')} reset={reset} />
  );
  const caption = (t: string) => <Typography sx={{ fontSize: 12, color: 'text.secondary', textAlign: integrated ? 'center' : 'left' }}>{t}</Typography>;
  const toolbar = (
    <Stack spacing={1} sx={{ mb: stable ? 1 : 2 }}>
      {ownBar}
      {!integrated && favRow}
      {stable ? (
        <Box data-lab="stableHead" sx={{
          display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr) auto auto', sm: 'minmax(0,1fr) minmax(0,1.15fr) minmax(0,1fr)' },
          alignItems: 'center', columnGap: { xs: 0.5, sm: 1 }, height: 36, borderBottom: '1px solid rgba(255,255,255,.08)',
        }}>
          <Stack direction="row" alignItems="center" sx={{ minWidth: 0, height: '100%', gap: 0.75 }}>
            {folderButton}
            {firstGroup && <Box sx={{ minWidth: 0, height: sectioned ? '100%' : undefined, flex: sectioned ? 1 : undefined }}>
              {activeFolder && narrow && groups[0]?.label ?
                <Typography noWrap title={groups[0].label} sx={{ fontSize: 12, color: 'text.secondary' }}>
                  {groups[0].label.replace(/^([A-Za-z]{3})[a-z]+ (\d{4})$/, '$1 $2')}
                </Typography> : firstGroup}
            </Box>}
          </Stack>
          <Tooltip title={[description, orderHint].filter(Boolean).join(' · ')}>
            <Typography noWrap aria-live="polite" sx={{ fontSize: 12, textAlign: 'center', color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
              <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>{description}{orderHint && ' · ' + orderHint}</Box>
              <Box component="span" sx={{ display: { sm: 'none' } }}>{semantic.loading ? 'Searching…' : semantic.failed ? 'Search failed' : games(shown.length)}</Box>
            </Typography>
          </Tooltip>
          <Stack direction="row" alignItems="center" justifyContent="flex-end" gap={0.5}>{waitButton}{updatesButton}{tools}</Stack>
        </Box>
      ) : (
        <>
          {(integrated || activeFolder || tools || waitButton) && (
            <Stack direction="row" alignItems="center" justifyContent="center" spacing={1} sx={{ minHeight: 30 }}>
              {folderButton}{waitButton}
              {integrated && caption(description)}
              {updatesButton}{tools}
            </Stack>
          )}
          {orderHint && caption(orderHint)}
        </>
      )}
    </Stack>
  );
  const empty = updates ? 'No games here have a recorded update after your last build.'
    : shelf === 'wait' && !semantic.on ? 'No games here yet. Ring the bell on a game page, or drop a card on this folder – you will be notified when the game is updated.'
    : wantMode && builtMode && prefs.moveOnBuild && !semantic.on
    ? 'Built games leave Want to play automatically. Bookmark one again to replay, or turn off Move to Played in settings.'
    : rows.length === 0
    ? (page ? 'Nothing here yet. Like a game, save it for later or make a build – it shows up here.' : 'You haven’t liked any games yet!')
    : semantic.on ? 'None of your favorites is among the closest by meaning.' : 'Nothing here with these filters.';

  const body = view === 'tiers' && shown.length > 0 ? <TierBoard width={tierWidths[size] ?? 96} rows={shown} scale={scale} noShare={on('shareBtn')} title={listTitle.replace('My favorite CYOAs', 'My CYOA tier list')} /> : (
    <Box ref={gridRef}>
      {shown.length === 0 && !semantic.loading && (
        <Box sx={{ py: 4, textAlign: 'center' }}>
          <Typography sx={{ color: 'text.secondary' }}>{semantic.failed ? 'Search by meaning is unavailable. Try a title or tag.' : empty}</Typography>
          {(integrated || (scoped && page) || updates) && !!rows.length && (
            <Button size="small" onClick={reset} sx={{ mt: 1 }}>Show all saved</Button>
          )}
        </Box>
      )}
      {sectioned && shown.length > 0 && allSections.map((sc, si) => {
        const rs = sections.get(sc.key) ?? [];
        const folded = secFold.includes(sc.key);
        const count = sectionLimits[sc.key] ?? 60;
        // The whole section, its gaps and the space under the last row included, takes a dropped card.
        return (
          <Box key={sc.key} data-zone={ordered ? `sec:${sc.key}` : undefined} sx={{ pb: 2.5 }} onPointerDownCapture={() => { srcSec.current = sc.key; }}>
            {(!stable || si > 0) && sectionHeader(sc)}
            {!folded && (rs.length ? (
              <Box sx={gridSx}>
                {rs.slice(0, count).map((r, i) => (
                  <CardItem key={r.id} r={r} sec={sc.key} solid={!!secPrev?.copy && secPrev.id === r.id && secPrev.to !== sc.key}
                    rank={ranked ? (own ? i + 1 : rankOf.get(r.id)) : undefined} sort={sort} updates={updates} ordered={ordered} small={view === 'small'} scale={scale} showNotes={prefs.showNotes} onMove={move} html5={html5}
                    onFolder={toFolder} />
                ))}
              </Box>
            ) : <SecEmpty k={sc.key} />)}
            {!folded && rs.length > count && (
              <Button size="small" sx={{ mt: 1 }} onClick={() => setSectionLimits((prev) => ({ ...prev, [sc.key]: count + 60 }))}>
                Show more in {sc.name} ({rs.length - count})
              </Button>
            )}
          </Box>
        );
      })}
      {!sectioned && groups.map((gr, gi) => (
        <Box key={gr.label ?? gi} sx={{ mb: gr.label ? 3 : 0 }}>
          {gr.label && (!stable || gi > 0) && monthHeader(gr)}
          {page ? (
            <Box sx={gridSx}>
              {gr.rows.map((r) => (
                <CardItem key={r.id} r={r} rank={ranked ? rankOf.get(r.id) : undefined} sort={sort} updates={updates} ordered={ordered} small={view === 'small'} scale={scale} showNotes={prefs.showNotes} onMove={move} html5={html5} />
              ))}
            </Box>
          ) : (
            <Grid2 container spacing={{ xs: 1, sm: 2 }} justifyContent="center" sx={{ mt: 1 }}>
              {gr.rows.map((r) => (
                <Grid2 key={r.id} size={{ xs: 12, fold: 6, md: 3, lg: 3 }}>
                  <CardItem r={r} rank={ranked ? rankOf.get(r.id) : undefined} sort={sort} updates={updates} ordered={ordered} small scale={scale} showNotes={prefs.showNotes} onMove={move} html5={html5} />
                </Grid2>
              ))}
            </Grid2>
          )}
        </Box>
      ))}
      {page && !sectioned && shown.length > limit && (
        <Box sx={{ textAlign: 'center', mt: 2 }}><Button variant="outlined" onClick={() => setLimit((l) => l + 60)}>Show more ({shown.length - limit})</Button></Box>
      )}
      {!page && shown.length > 16 && (
        <Box sx={{ display: 'flex', justifyContent: 'center', mt: 2 }}>
          <Pagination count={Math.ceil(shown.length / 16)} page={pgShown} onChange={(_, v) => setPg(v)} color="primary"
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
          {tiersOn && (
            <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1.5 }}>
              <Typography sx={{ fontSize: 14 }}>Tier cover size</Typography>
              <ToggleButtonGroup size="small" exclusive value={size} aria-label="Tier cover size" sx={groupSx}
                onChange={(_, v) => v !== null && A.setPrefs({ sizes: { tiers: v } })}>
                {sizes.map((label, i) => <ToggleButton key={label} value={i}>{label}</ToggleButton>)}
              </ToggleButtonGroup>
            </Stack>
          )}
          {on('wantBtn') && on('buildMarks') && (
            <FormControlLabel sx={{ display: 'flex', alignItems: 'flex-start', mb: 1 }}
              control={<Switch size="small" checked={prefs.moveOnBuild} onChange={(e) => A.setPrefs({ moveOnBuild: e.target.checked })} />}
              label={<Box>
                <Typography sx={{ fontSize: 14 }}>Move to Played after a build</Typography>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
                  {prefs.moveOnBuild ? 'Remove from Want to play. Bookmark again to replay.' : 'Keep the game in both lists.'}
                </Typography>
              </Box>} />
          )}
          {on('folderLetters') && choice('folderMarks') === 'setting' && (
            <FormControlLabel data-lab="folderLetters" sx={{ display: 'flex', mb: 0.5 }}
              control={<Switch size="small" checked={!!prefs.folderLetters} onChange={(e) => A.setPrefs({ folderLetters: e.target.checked })} />}
              label={<Typography sx={{ fontSize: 14 }}>Folder initials instead of colour dots</Typography>} />
          )}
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
      {chartOpen && chartShare && <ShareDialog rows={shown} scale={scale} title={listTitle.replace('My favorite CYOAs', 'My CYOA tier list')} onClose={() => setChartOpen(false)} />}
      {copyOpen && on('copyText') && <CopyDialog rows={shown} ordered={sort === 'order'} tiers={view === 'tiers'} scale={scale} title={listTitle} onClose={() => setCopyOpen(false)} />}
      {((batch && !corner && selection) || (corner && !!selected.length)) && <SelectionBar ids={selected} all={ids} set={setSelection} />}
      {reading && on(reading.draw ? 'pickOne' : 'quickLook') &&
        <GameReader reading={reading} rows={rows} onClose={() => setReading(null)} />}
      {panelMode === 'drawer' && hasPanels && (
        <NotesSheet {...panelProps} open={!!drawer} tab={drawer ?? 'folders'} onTab={setDrawer} onClose={() => setDrawer(null)} />
      )}
      {panelMode === 'float' && hasPanels && winOpen && (favOn || notesAll) && <NotesWindow {...panelProps} onClose={() => setWinOpen(false)} />}
      {notesAll && !favOn && !(panelMode === 'float' && winOpen) && (
        <Tooltip title="Folders & notes" placement="left">
          <IconButton aria-label="Folders & notes" data-lab="notesEverywhere"
            onClick={() => (panelMode === 'float' ? setWinOpen(true) : setDrawer('desk'))}
            sx={{ position: 'fixed', right: 20, bottom: 'max(20px, env(safe-area-inset-bottom))', zIndex: 1250, width: 48, height: 48,
              bgcolor: '#2b2b2b', color: 'primary.main', border: '1px solid rgba(255,255,255,.14)', boxShadow: '0 4px 14px rgba(0,0,0,.6)',
              '&:hover': { bgcolor: '#383838' } }}>
            <EditNoteIcon />
          </IconButton>
        </Tooltip>
      )}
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
        <Selection.Provider value={{ ids: batch && !corner ? selection : null, select: batch && !corner ? select : undefined,
          picked: corner ? selection : null, pick: corner ? pickCorner : undefined,
          open: page && on('quickLook') ? openReader : undefined }}>
          {body}
        </Selection.Provider>
        {((batch && selection) || (corner && !!selected.length)) && <Box sx={{ height: 88 }} />}
      </Box>
      {panelMode === 'old' && on('desk') && page && wide && <Box data-lab="desk" sx={{ width: 340, height: 420, flexShrink: 0, position: 'sticky', top: 72, display: 'flex' }}><Desk pool={pool} /></Box>}
    </Stack>
  );

  const autoFolders: AutoFolderDef[] = [
    ...(page && bell ? [{
      key: 'wait', label: WAIT_TITLE, count: shelves.get('wait') ?? 0, active: shelf === 'wait', drop: 'wait',
      icon: NotificationsActiveRoundedIcon, color: WAIT, tip: <WaitExplainer />,
      toggle: () => { enterFav(); onShelf('wait'); },
    }] : []),
    ...(page && on('noShelfTools') && on('sinceBuild') && on('buildMarks') ? [{
      key: 'updates', label: 'Updated since my build', count: changed.length, active: updates,
      toggle: () => { enterFav(); if (!updatesOnly) A.setShelf('all'); setUpdatesOnly(!updatesOnly); },
    }] : []),
  ];
  const dnd = (children: React.ReactNode) => (
    <AutoFolders.Provider value={autoFolders}>
    <DragProvider enabled={on('dragCards')} onMove={onDragMove} onDrop={onDragDrop} onCancel={() => { setPreview(null); setSecPrev(null); }}
      ghost={(id) => <Ghost r={rows.find((r) => r.id === id)} copyOk={canCopy} count={groupOf(id).length} />} strip={view === 'tiers' ? strip.filter((t) => t.key !== 'want') : strip}>
      {children}
      {extras}
    </DragProvider>
    </AutoFolders.Provider>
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

  if (embedded) return dnd(<>{favOn && favRow}{content}</>);

  if (integrated) {
    // The home page in favorites mode: its search fields and bar on top (as HomePage lays them out),
    // the favorites row right under the bar, then the panels and the grid.
    return (
      <Container maxWidth={false} disableGutters sx={{ maxWidth: '2200px', mx: 'auto', px: { xs: 1, sm: 2, md: 3 }, pb: 2, pt: 2,
        ...(phoneSearch && { width: 'auto', mx: { xs: -1, sm: 0 }, px: 0, mt: -2, pt: 0 }) }}>
        <Typography sx={{ fontSize: 12, color: 'warning.light', textAlign: 'center', mb: 1.25, whiteSpace: 'pre-line' }}>
          {phoneSearch ? 'Lab · Tap a mark to include, exclude or clear it.' : LAB_TEXT.homeFields}
        </Typography>
        {dnd(
          <>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25, mb: stable && favOn ? 0.75 : 2, alignItems: 'center' }}>
              <HomeSearch compact={phoneSearch ? { expanded: showFilters, toggle: () => setShowFilters(!showFilters), foldCatalogFilters } : undefined}
                tagPool={tagPool} authorPool={authorPool} titleHolder={favOn && on('search') ? 'Title or my note...' : 'Title...'} />
              <Box data-lab="page" sx={{ width: '100%', ...(foldCatalogFilters && {
                '&& .MuiToggleButton-root': { px: 1, minHeight: 34 }, '& > div': { gap: 1 },
              }) }}>
                <FeedModeControls variant={narrow ? 'panel' : 'page'} onReroll={() => setRoll((n) => n + 1)}
                  likedTip="Favorites" allTime={favOn} filtersFolded={foldCatalogFilters && !showFilters}
                  personalFilters={ownLists ? <MarkControls filters={filters} want={wantBar} built={builtBar}
                    all={library && (!scoped || (shelf === 'all' && !updates && !buildFilter))} compact={narrow} onChange={onMark} /> : undefined} />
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
    <Box sx={{ px: { xs: 1, sm: 2, md: 3 }, py: 3, maxWidth: 2200, width: '100%', mx: 'auto' }}>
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
  const [notes, setNotes] = useState(false);
  const [links, setLinks] = useState(false);
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const safe = on('safeShare');
  const grouped = safe && mode === 'tiers';
  const count = grouped ? rows.filter((r) => r.e.rating).length : rows.length;
  const text = exportText(rows, { mode, notes: notes && on('notes'), links, scale, title });
  useEffect(() => { setCopied(false); setFailed(false); }, [text]);
  const copy = async () => {
    if (!safe) { void navigator.clipboard?.writeText(text); setCopied(true); return; }
    try {
      await navigator.clipboard.writeText(text);
      if (input.current?.value === text) { setCopied(true); setFailed(false); }
    } catch {
      if (input.current?.value !== text) return;
      setFailed(true);
      setCopied(false);
      input.current.focus();
      input.current.select();
    }
  };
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
          {!grouped && on('notes') && <FormControlLabel control={<Switch size="small" checked={notes} onChange={(e) => setNotes(e.target.checked)} />} label={<Typography sx={{ fontSize: 13 }}>Notes</Typography>} />}
          {!grouped && <FormControlLabel control={<Switch size="small" checked={links} onChange={(e) => setLinks(e.target.checked)} />} label={<Typography sx={{ fontSize: 13 }}>Links</Typography>} />}
        </Stack>
        <TextField inputRef={input} multiline fullWidth minRows={8} maxRows={18} value={text} slotProps={{ htmlInput: { readOnly: true, 'aria-label': 'Text to copy' } }}
          sx={{ '& textarea': { fontFamily: 'monospace', fontSize: 12 } }} />
        <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 1 }}>
          {grouped ? `${games(count)} by rating. Unrated games, notes and links are excluded.` : `Markdown · ${games(count)} in the current order.`}
        </Typography>
        {failed && <Typography role="alert" variant="body2" color="warning.light">Clipboard unavailable. Copy the selected text manually.</Typography>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" startIcon={<ContentCopyIcon />} disabled={safe && !count} onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
