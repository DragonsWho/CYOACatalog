// Small pieces of the library lab: marks row, rating, note editor, the card menu, the save panel.

import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, IconButton, ListItemIcon, ListItemText, Menu, MenuItem, Stack, Switch,
  TextField, Tooltip, Typography,
} from '@mui/material';
import FavoriteIcon from '@mui/icons-material/Favorite';
import BookmarkIcon from '@mui/icons-material/Bookmark';
import NotificationsActiveRoundedIcon from '@mui/icons-material/NotificationsActiveRounded';
import NotificationsNoneRoundedIcon from '@mui/icons-material/NotificationsNoneRounded';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import StarIcon from '@mui/icons-material/Star';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import AssignmentTurnedInIcon from '@mui/icons-material/AssignmentTurnedIn';
import MenuBookIcon from '@mui/icons-material/MenuBook';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import VerticalAlignTopIcon from '@mui/icons-material/VerticalAlignTop';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import AddIcon from '@mui/icons-material/Add';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import CheckBoxOutlinedIcon from '@mui/icons-material/CheckBoxOutlined';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import DriveFileMoveOutlinedIcon from '@mui/icons-material/DriveFileMoveOutlined';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import FolderOffOutlinedIcon from '@mui/icons-material/FolderOffOutlined';
import { useLib } from './flags';
import { Folder, NOTE_MAX, Row, Scale, TIER_COLORS, fmtDay, levelOf, ratingText } from './model';
import { useLibActions, useLibStore } from './store';
import { PINK, WAIT, WANT, gameHref } from './ui';
import { useBellOn } from './WaitBell';


function Mark({ icon, text, tip, color }: { icon: React.ReactNode; text?: string; tip: string; color?: string }) {
  return (
    <Tooltip title={tip} arrow>
      <Stack direction="row" alignItems="center" spacing={0.4} sx={{ color: color ?? 'text.secondary', fontSize: 12, lineHeight: 1, whiteSpace: 'nowrap' }}>
        {icon}
        {text && <span>{text}</span>}
      </Stack>
    </Tooltip>
  );
}

// ♥ date · 🔖 · builds · folders – what the library knows about the game.
export function Marks({ r }: { r: Row }) {
  const { on, choice } = useLib();
  const { st } = useLibStore();
  const builds = !(on('oneBuildMark') && choice('buildMarkAt') === 'cover');
  const folders = on('folders') ? (r.e.folders ?? []).map((id) => st.folders.find((f) => f.id === id)).filter(Boolean) as Folder[] : [];
  const nb = r.nb && on('staticBuilds');
  return (
    <Stack direction="row" alignItems="center" spacing={1} useFlexGap flexWrap="wrap" sx={{ minWidth: 0 }} data-lab="buildMarks staticBuilds likeDates">
      {r.liked && (
        <Mark icon={<FavoriteIcon sx={{ fontSize: 14, color: PINK }} />}
          text={r.likedAt ? fmtDay(r.likedAt) : undefined}
          tip={r.likedAt ? `Liked ${fmtDay(r.likedAt)}` : on('likeDates') ? 'Liked before like dates were kept' : 'Liked'} />
      )}
      {r.wantAt && !on('wantOnCover') && (
        <Mark icon={<BookmarkIcon sx={{ fontSize: 14 }} />} color={WANT}
          text={on('likeDates') || on('sorts') ? fmtDay(r.wantAt) : undefined}
          tip={`Want to play – saved ${fmtDay(r.wantAt)}`} />
      )}
      {on('buildMarks') && builds && r.ib && (
        <Mark icon={<AssignmentTurnedInIcon sx={{ fontSize: 14 }} />} color="#e0e0e0"
          text={`${r.ib.n > 1 ? `${r.ib.n} · ` : ''}${fmtDay(r.ib.last)}`}
          tip={`${r.ib.n} build${r.ib.n > 1 ? 's' : ''}, last ${fmtDay(r.ib.last)} – open the game to see them`} />
      )}
      {on('buildMarks') && builds && nb && (
        <Mark icon={<MenuBookIcon sx={{ fontSize: 14 }} />} color="#e0e0e0"
          text={`${r.nb!.n > 1 ? `${r.nb!.n} · ` : ''}${fmtDay(r.nb!.last)}`}
          tip={`Notebook build${r.nb!.n > 1 ? 's' : ''} (${r.nb!.n}), last ${fmtDay(r.nb!.last)}`} />
      )}
      {folders.map((f) => (
        <Tooltip key={f.id} title={`Folder: ${f.name}`} arrow>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.4, fontSize: 11, color: f.color, maxWidth: 110, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
            <Box sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: f.color, flexShrink: 0 }} />
            {f.name}
          </Box>
        </Tooltip>
      ))}
    </Stack>
  );
}

export function RatingControl({ id, rating, scale, compact }: { id: string; rating?: number; scale: Scale; compact?: boolean }) {
  const A = useLibActions();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const lv = levelOf(rating);
  if (scale === 'stars' && !compact) {
    return (
      <Stack direction="row" sx={{ '& button': { p: 0.1 } }} onClick={(e) => e.stopPropagation()}>
        {[1, 2, 3, 4, 5].map((n) => (
          <IconButton key={n} size="small" aria-label={`${n} star${n > 1 ? 's' : ''}`}
            onClick={() => A.setRating(id, lv === n ? undefined : n * 2)}>
            {n <= lv ? <StarIcon sx={{ fontSize: 15, color: '#ffc94d' }} /> : <StarBorderIcon sx={{ fontSize: 15, color: 'text.disabled' }} />}
          </IconButton>
        ))}
      </Stack>
    );
  }
  const options = scale !== 'ten' ? [5, 4, 3, 2, 1].map((l) => ({ v: l * 2, label: 'DCBAS'[l - 1], color: TIER_COLORS[l - 1] }))
    : [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((v) => ({ v, label: `${v}`, color: undefined as string | undefined }));
  const label = compact && scale === 'stars' ? (lv ? `★ ${lv}` : '☆')
    : compact && scale === 'ten' && rating ? rating : rating ? ratingText(rating, scale) : scale === 'tiers' ? 'Tier' : 'Rate';
  const color = scale === 'tiers' && lv ? TIER_COLORS[lv - 1] : undefined;
  return (
    <>
      <Chip size="small" label={label} onClick={(e) => setAnchor(e.currentTarget)} variant={rating ? 'filled' : 'outlined'}
        aria-label={compact ? `My rating: ${ratingText(rating, scale) || 'Unrated'}` : undefined}
        sx={{ height: 20, fontSize: 11, fontWeight: 700, minWidth: 30, ...(color ? { bgcolor: color, color: '#222' } : {}), ...(rating ? {} : { color: 'text.disabled', borderColor: 'rgba(255,255,255,.15)' }),
          ...(compact && { height: 24, width: 34, '& .MuiChip-label': { px: 0.25 }, ...(!rating && { color: 'text.secondary' }) }) }} />
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} slotProps={{ paper: { sx: { maxHeight: 360 } } }}>
        {options.map((o) => (
          <MenuItem key={o.v} dense selected={rating === o.v || (scale !== 'ten' && lv * 2 === o.v)} onClick={() => { A.setRating(id, o.v); setAnchor(null); }}>
            {scale === 'stars' ? '★'.repeat(o.v / 2) : o.color ? <Box sx={{ width: 26, height: 20, borderRadius: 0.5, bgcolor: o.color, color: '#222', fontWeight: 800, display: 'grid', placeItems: 'center', fontSize: 12 }}>{o.label}</Box> : `${o.label} / 10`}
          </MenuItem>
        ))}
        {rating && <Divider />}
        {rating && <MenuItem dense onClick={() => { A.setRating(id, undefined); setAnchor(null); }}>Clear</MenuItem>}
      </Menu>
    </>
  );
}

export function NoteEditor({ id, note, clamp = 2, compact = false }: { id: string; note?: string; clamp?: number; compact?: boolean }) {
  const A = useLibActions();
  const [edit, setEdit] = useState<string | null>(null);
  const [returnFocus, setReturnFocus] = useState(false);
  if (edit !== null) {
    const save = () => { A.setNote(id, edit.slice(0, NOTE_MAX)); setEdit(null); };
    return (
      <TextField autoFocus multiline fullWidth size="small" minRows={2} maxRows={8} value={edit} placeholder="Your note – only you see it"
        onChange={(e) => setEdit(e.target.value)} onBlur={save}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setReturnFocus(true); setEdit(null); }
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); setReturnFocus(true); save(); }
        }}
        slotProps={{ htmlInput: { maxLength: NOTE_MAX, 'aria-label': 'Private note' } }}
        helperText={`${edit.length}/${NOTE_MAX} · Ctrl+Enter or click away to save · Esc to cancel`}
        sx={{ '& .MuiInputBase-root': { fontSize: 13, py: 0.75 }, '& .MuiFormHelperText-root': { mx: 0, fontSize: 10 } }} />
    );
  }
  return (
    <Box component="button" type="button" data-lab="notes" autoFocus={returnFocus}
      onClick={() => { setReturnFocus(false); setEdit(note ?? ''); }}
      aria-label={note ? 'Edit private note' : 'Add private note'}
      sx={{
        display: 'block', width: '100%', textAlign: 'left', font: 'inherit', fontSize: compact ? 12 : 13,
        color: note ? 'text.primary' : 'text.secondary', cursor: 'text', bgcolor: 'rgba(255,255,255,.035)',
        border: '1px solid rgba(255,255,255,.12)', borderRadius: 1.5, py: 0.6, px: 1,
        '&:hover, &:focus-visible': { borderColor: 'primary.light', bgcolor: 'action.hover' },
      }}>
      <Box component="span" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', display: '-webkit-box',
        WebkitLineClamp: clamp, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
        {note || '+ Add note'}
      </Box>
    </Box>
  );
}

function NewFolderItem({ onCreate }: { onCreate: (name: string) => void }) {
  const [name, setName] = useState<string | null>(null);
  if (name === null) {
    return (
      <MenuItem dense onClick={() => setName('')}>
        <ListItemIcon><AddIcon fontSize="small" /></ListItemIcon>
        <ListItemText>New folder…</ListItemText>
      </MenuItem>
    );
  }
  return (
    <Box sx={{ px: 1.5, py: 0.5 }} onKeyDown={(e) => e.stopPropagation()}>
      <TextField autoFocus size="small" placeholder="Folder name" value={name} onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && name.trim()) { onCreate(name); setName(null); }
          if (e.key === 'Escape') setName(null);
        }}
        sx={{ width: 200, '& input': { fontSize: 13, py: 0.75 } }} />
    </Box>
  );
}

// Folder checklist (labels) or one-of (single folder), shared by the card menu and the save panel.
// r (a shelf card): lastFolderWarn asks before taking the game out of its last folder – it leaves that folder's list
// at once, and the whole shelf if nothing else (like, bookmark, build, note, rating) keeps it there.
export function FolderPicker({ id, dense = true, r }: { id: string; dense?: boolean; r?: Row }) {
  const { on, choice } = useLib();
  const { st } = useLibStore();
  const A = useLibActions();
  const single = choice('folderMode') === 'single';
  const mine = st.entries[id]?.folders ?? [];
  const [ask, setAsk] = useState<string | null>(null);
  const asked = st.folders.find((f) => f.id === ask);
  const stays = !!r && (r.liked || !!r.wantAt || r.built || !!r.e.note || !!r.e.rating);
  const toggle = (fid: string) => {
    if (r && on('lastFolderWarn') && mine.length === 1 && mine[0] === fid) setAsk(fid);
    else A.toggleFolder(id, fid);
  };
  return (
    <>
      {asked && (
        <Dialog open onClose={() => setAsk(null)} maxWidth="xs" fullWidth>
          <DialogTitle sx={{ overflowWrap: 'anywhere' }}>Remove from “{asked.name}”?</DialogTitle>
          <DialogContent sx={{ fontSize: 14 }}>
            {stays
              ? `It is the game's only folder: it leaves this folder's list and moves to Not in a folder.`
              : `It is the game's only folder and nothing else keeps it saved – it leaves your Favorites.`}
          </DialogContent>
          <DialogActions>
            <Button color="inherit" onClick={() => setAsk(null)}>Cancel</Button>
            <Button color={stays ? 'primary' : 'error'} onClick={() => { A.toggleFolder(id, asked.id); setAsk(null); }}>Remove</Button>
          </DialogActions>
        </Dialog>
      )}
      {st.folders.map((f) => (
        <MenuItem key={f.id} dense={dense} onClick={() => toggle(f.id)}>
          <Checkbox size="small" checked={mine.includes(f.id)} sx={{ p: 0.25, mr: 1, borderRadius: single ? '50%' : undefined }}
            icon={single ? <Box sx={{ width: 16, height: 16, borderRadius: '50%', border: '2px solid', borderColor: 'text.disabled' }} /> : undefined}
            checkedIcon={single ? <Box sx={{ width: 16, height: 16, borderRadius: '50%', border: '5px solid', borderColor: f.color }} /> : undefined} />
          <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: f.color, mr: 1 }} />
          <ListItemText slotProps={{ primary: { fontSize: 14 } }}>{f.name}</ListItemText>
        </MenuItem>
      ))}
      <NewFolderItem onCreate={(name) => A.addFolder(name, id)} />
    </>
  );
}

// ⋮ on a library card. sec + onFolder (menuCopy, folder sections of My order): "Move to…" / "Duplicate to…".
export function EntryMenu({ r, ordered, onMove, look, select, sec, onFolder }: { r: Row; ordered: boolean; onMove: (id: string, to: 'top' | 'up' | 'down') => void;
  look?: () => void; select?: () => void; sec?: string; onFolder?: (to: string, copy: boolean) => void }) {
  const { on, choice } = useLib();
  const { st, lab } = useLibStore();
  const A = useLibActions();
  const bell = useBellOn();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [sub, setSub] = useState<'move' | 'copy' | null>(null);
  const close = () => { setAnchor(null); setSub(null); };
  const mine = r.e.folders ?? [];
  const folderMenu = !!onFolder && !!sec;
  const canDup = folderMenu && sec !== 'none' && choice('folderMode') !== 'single';
  // move: every folder but this section (+ "Not in a folder"); duplicate: folders that do not hold the game yet
  const targets = sub === 'copy' ? st.folders.filter((f) => !mine.includes(f.id)) : st.folders.filter((f) => f.id !== sec);
  return (
    <>
      <IconButton size="small" aria-label="More" data-lab="quickLook batchEdit" onClick={(e) => setAnchor(e.currentTarget)} sx={{ p: on('compactMarks') ? 0.5 : 0.25, color: 'text.secondary' }}>
        <MoreVertIcon sx={{ fontSize: 18 }} />
      </IconButton>
      <Menu anchorEl={anchor} open={!!anchor && !!sub} onClose={close} slotProps={{ paper: { sx: { minWidth: 220 } } }}>
        <MenuItem dense onClick={() => setSub(null)}>
          <ListItemIcon><ArrowBackIcon fontSize="small" /></ListItemIcon>{sub === 'copy' ? 'Duplicate to…' : 'Move to…'}
        </MenuItem>
        <Divider />
        {targets.map((f) => (
          <MenuItem key={f.id} dense onClick={() => { onFolder?.(f.id, sub === 'copy'); close(); }}>
            <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: f.color, mr: 1.5, ml: 0.5 }} />
            <ListItemText slotProps={{ primary: { fontSize: 14 } }}>{f.name}</ListItemText>
          </MenuItem>
        ))}
        {sub === 'move' && sec !== 'none' && (
          <MenuItem dense onClick={() => { onFolder?.('none', false); close(); }}>
            <ListItemIcon><FolderOffOutlinedIcon fontSize="small" /></ListItemIcon>Not in a folder
          </MenuItem>
        )}
        {!targets.length && sub === 'copy' && <MenuItem dense disabled>Already in every folder</MenuItem>}
      </Menu>
      <Menu anchorEl={anchor} open={!!anchor && !sub} onClose={close} slotProps={{ paper: { sx: { minWidth: 220 } } }}>
        {look && <MenuItem dense onClick={() => { close(); look(); }}>
          <ListItemIcon><VisibilityOutlinedIcon fontSize="small" /></ListItemIcon>Quick view
        </MenuItem>}
        {select && <MenuItem dense onClick={() => { close(); select(); }}>
          <ListItemIcon><CheckBoxOutlinedIcon fontSize="small" /></ListItemIcon>Select
        </MenuItem>}
        {on('wantBtn') && (
          <MenuItem dense onClick={() => { A.toggleWant(r.id); close(); }}>
            <ListItemIcon><BookmarkIcon fontSize="small" sx={{ color: r.wantAt ? WANT : 'text.disabled' }} /></ListItemIcon>
            <ListItemText>{r.wantAt ? 'Remove from Want to play' : 'Want to play'}</ListItemText>
          </MenuItem>
        )}
        {bell && (
          <MenuItem dense onClick={() => { A.toggleWait(r.id); close(); }}>
            <ListItemIcon>{r.e.wait ? <NotificationsActiveRoundedIcon fontSize="small" sx={{ color: WAIT }} /> : <NotificationsNoneRoundedIcon fontSize="small" sx={{ color: 'text.disabled' }} />}</ListItemIcon>
            <ListItemText>{r.e.wait ? 'Stop update notifications' : 'Notify me when updated'}</ListItemText>
          </MenuItem>
        )}
        {on('folders') && <Divider textAlign="left" sx={{ fontSize: 11, color: 'text.disabled', my: '4px !important' }}>Folders</Divider>}
        {folderMenu && (
          <MenuItem dense onClick={() => setSub('move')}>
            <ListItemIcon><DriveFileMoveOutlinedIcon fontSize="small" /></ListItemIcon>Move to…
          </MenuItem>
        )}
        {canDup && (
          <MenuItem dense onClick={() => setSub('copy')}>
            <ListItemIcon><ContentCopyIcon fontSize="small" /></ListItemIcon>Duplicate to…
          </MenuItem>
        )}
        {on('folders') && <FolderPicker id={r.id} r={r} />}
        {ordered && <Divider />}
        {ordered && <MenuItem dense onClick={() => { onMove(r.id, 'top'); close(); }}><ListItemIcon><VerticalAlignTopIcon fontSize="small" /></ListItemIcon>Move to top</MenuItem>}
        {ordered && <MenuItem dense onClick={() => { onMove(r.id, 'up'); close(); }}><ListItemIcon><ArrowUpwardIcon fontSize="small" /></ListItemIcon>Move up</MenuItem>}
        {ordered && <MenuItem dense onClick={() => { onMove(r.id, 'down'); close(); }}><ListItemIcon><ArrowDownwardIcon fontSize="small" /></ListItemIcon>Move down</MenuItem>}
        <Divider />
        <MenuItem dense component={RouterLink} to={gameHref(r.g)} target="_blank" onClick={close}>
          <ListItemIcon><OpenInNewIcon fontSize="small" /></ListItemIcon>Open the game page
        </MenuItem>
        {r.liked && (
          <Tooltip title={lab && on('scopedFilters') ? 'Remove this like in the sandbox only' : 'Removes your like – the public counter goes down by one'} placement="left">
            <MenuItem dense onClick={() => { A.toggleLike(r.id); close(); }}>
              <ListItemIcon><FavoriteIcon fontSize="small" sx={{ color: PINK }} /></ListItemIcon>Unlike
            </MenuItem>
          </Tooltip>
        )}
      </Menu>
    </>
  );
}

// gameShelf: the game page's own row under the actions – tier, folders and the private note, always in sight
// (no detour through the bookmark). Folders: chips of the ones the game is in + a menu to tick others.
export function GameShelfRow({ id }: { id: string }) {
  const { on, choice } = useLib();
  const { st } = useLibStore();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const e = st.entries[id] ?? {};
  const mine = on('folders') ? st.folders.filter((f) => e.folders?.includes(f.id)) : [];
  return (
    <Box data-lab="gameShelf" sx={{ mt: 1.5, p: 1.25, borderRadius: 2, bgcolor: 'rgba(255,255,255,.03)', border: '1px solid rgba(255,255,255,.08)', maxWidth: 560 }}>
      <Stack direction="row" alignItems="center" spacing={1} useFlexGap flexWrap="wrap">
        <Typography sx={{ fontSize: 12, color: 'text.secondary', mr: 0.5 }}>My shelf · private</Typography>
        {on('rating') && <RatingControl id={id} rating={e.rating} scale={choice('ratingScale')} />}
        {on('folders') && (
          <>
            {mine.map((f) => (
              <Chip key={f.id} size="small" label={f.name} onClick={(ev) => setAnchor(ev.currentTarget)}
                sx={{ height: 22, fontSize: 12, bgcolor: 'transparent', border: '1px solid', borderColor: f.color, color: f.color }} />
            ))}
            <Button size="small" onClick={(ev) => setAnchor(ev.currentTarget)} startIcon={<FolderOutlinedIcon sx={{ fontSize: '16px !important' }} />}
              sx={{ textTransform: 'none', fontSize: 12, color: 'text.secondary', minWidth: 0, px: 1, height: 24 }}>
              {mine.length ? 'Folders' : 'Add to a folder'}
            </Button>
            <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
              <FolderPicker id={id} />
            </Menu>
          </>
        )}
      </Stack>
      {on('notes') && <Box sx={{ mt: 0.75 }}><NoteEditor id={id} note={e.note} clamp={4} /></Box>}
    </Box>
  );
}

// "Save to…" panel for the game page (popover of the bookmark / ▾ / Save button).
export function SavePanel({ id, onOpenLibrary }: { id: string; onOpenLibrary: () => void }) {
  const { on, choice } = useLib();
  const { st } = useLibStore();
  const A = useLibActions();
  const e = st.entries[id] ?? {};
  return (
    <Box sx={{ width: 300, py: 1 }}>
      <Stack direction="row" alignItems="center" sx={{ px: 2, py: 0.5 }}>
        <BookmarkIcon sx={{ fontSize: 18, color: A.isWanted(id) ? WANT : 'text.disabled', mr: 1 }} />
        <Typography sx={{ flex: 1, fontSize: 14 }}>Want to play</Typography>
        <Switch size="small" checked={A.isWanted(id)} onChange={() => A.toggleWant(id)} />
      </Stack>
      {on('folders') && (
        <>
          <Divider textAlign="left" sx={{ fontSize: 11, color: 'text.disabled', my: 0.5 }}>{choice('folderMode') === 'single' ? 'Folder' : 'Folders'}</Divider>
          <FolderPicker id={id} />
        </>
      )}
      {on('rating') && (
        <>
          <Divider textAlign="left" sx={{ fontSize: 11, color: 'text.disabled', my: 0.5 }}>My rating (private)</Divider>
          <Box sx={{ px: 2, py: 0.5 }}><RatingControl id={id} rating={e.rating} scale={choice('ratingScale')} /></Box>
        </>
      )}
      {on('notes') && (
        <>
          <Divider textAlign="left" sx={{ fontSize: 11, color: 'text.disabled', my: 0.5 }}>Note (private)</Divider>
          <Box sx={{ px: 2, py: 0.5 }}><NoteEditor id={id} note={e.note} clamp={4} /></Box>
        </>
      )}
      <Divider sx={{ mt: 0.5 }} />
      <Button size="small" onClick={onOpenLibrary} sx={{ mx: 1.5, mt: 0.75, textTransform: 'none' }}>Open my Favorites →</Button>
    </Box>
  );
}
