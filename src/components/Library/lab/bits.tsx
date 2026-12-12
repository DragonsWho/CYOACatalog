// Small pieces of the library lab: marks row, rating, note editor, the card menu, the save panel.

import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Box, Button, Checkbox, Chip, Divider, IconButton, ListItemIcon, ListItemText, Menu, MenuItem, Stack, Switch,
  TextField, Tooltip, Typography,
} from '@mui/material';
import FavoriteIcon from '@mui/icons-material/Favorite';
import BookmarkIcon from '@mui/icons-material/Bookmark';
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
import { useLib } from './flags';
import { Folder, NOTE_MAX, Row, Scale, TIER_COLORS, fmtDay, levelOf, ratingText } from './model';
import { useLibActions, useLibStore } from './store';
import { PINK, WANT, gameHref } from './ui';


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
  const { on } = useLib();
  const { st } = useLibStore();
  const folders = on('folders') ? (r.e.folders ?? []).map((id) => st.folders.find((f) => f.id === id)).filter(Boolean) as Folder[] : [];
  const nb = r.nb && on('staticBuilds');
  return (
    <Stack direction="row" alignItems="center" spacing={1} useFlexGap flexWrap="wrap" sx={{ minWidth: 0 }} data-lab="buildMarks staticBuilds likeDates">
      {r.liked && (
        <Mark icon={<FavoriteIcon sx={{ fontSize: 14, color: PINK }} />}
          text={r.likedAt ? fmtDay(r.likedAt) : undefined}
          tip={r.likedAt ? `Liked ${fmtDay(r.likedAt)}` : on('likeDates') ? 'Liked before like dates were kept' : 'Liked'} />
      )}
      {r.wantAt && (
        <Mark icon={<BookmarkIcon sx={{ fontSize: 14 }} />} color={r.built ? 'success.light' : WANT}
          text={r.built ? 'played' : on('likeDates') || on('sorts') ? fmtDay(r.wantAt) : undefined}
          tip={r.built ? `Saved ${fmtDay(r.wantAt)} – you made a build, so it left Want to play` : `Want to play – saved ${fmtDay(r.wantAt)}`} />
      )}
      {on('buildMarks') && r.ib && (
        <Mark icon={<AssignmentTurnedInIcon sx={{ fontSize: 14 }} />} color="#e0e0e0"
          text={`${r.ib.n > 1 ? `${r.ib.n} · ` : ''}${fmtDay(r.ib.last)}`}
          tip={`${r.ib.n} build${r.ib.n > 1 ? 's' : ''}, last ${fmtDay(r.ib.last)} – open the game to see them`} />
      )}
      {on('buildMarks') && nb && (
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

export function RatingControl({ id, rating, scale }: { id: string; rating?: number; scale: Scale }) {
  const A = useLibActions();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const lv = levelOf(rating);
  if (scale === 'stars') {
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
  const options = scale === 'tiers' ? [5, 4, 3, 2, 1].map((l) => ({ v: l * 2, label: 'DCBAS'[l - 1], color: TIER_COLORS[l - 1] }))
    : [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((v) => ({ v, label: `${v}`, color: undefined as string | undefined }));
  const label = rating ? ratingText(rating, scale) : scale === 'tiers' ? 'Tier' : 'Rate';
  const color = scale === 'tiers' && lv ? TIER_COLORS[lv - 1] : undefined;
  return (
    <>
      <Chip size="small" label={label} onClick={(e) => setAnchor(e.currentTarget)} variant={rating ? 'filled' : 'outlined'}
        sx={{ height: 20, fontSize: 11, fontWeight: 700, minWidth: 30, ...(color ? { bgcolor: color, color: '#222' } : {}), ...(rating ? {} : { color: 'text.disabled', borderColor: 'rgba(255,255,255,.15)' }) }} />
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} slotProps={{ paper: { sx: { maxHeight: 360 } } }}>
        {options.map((o) => (
          <MenuItem key={o.v} dense selected={rating === o.v || (scale === 'tiers' && lv * 2 === o.v)} onClick={() => { A.setRating(id, o.v); setAnchor(null); }}>
            {o.color ? <Box sx={{ width: 26, height: 20, borderRadius: 0.5, bgcolor: o.color, color: '#222', fontWeight: 800, display: 'grid', placeItems: 'center', fontSize: 12 }}>{o.label}</Box> : `${o.label} / 10`}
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
  if (edit !== null) {
    const save = () => { A.setNote(id, edit.slice(0, NOTE_MAX)); setEdit(null); };
    return (
      <TextField autoFocus multiline fullWidth size="small" minRows={2} value={edit} placeholder="Your note – only you see it"
        onChange={(e) => setEdit(e.target.value)} onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); setEdit(null); }
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }
        }}
        slotProps={{ htmlInput: { maxLength: NOTE_MAX } }}
        helperText={`${edit.length}/${NOTE_MAX} · Ctrl+Enter or click away to save · Esc to cancel`}
        sx={{ '& .MuiInputBase-root': { fontSize: 13, py: 0.75 }, '& .MuiFormHelperText-root': { mx: 0, fontSize: 10 } }} />
    );
  }
  if (!note) {
    return (
      <Typography className="lib-addnote" data-lab="notes" onClick={() => setEdit('')} role="button"
        sx={{ fontSize: 12, color: 'text.disabled', cursor: 'pointer', py: compact ? 0 : 0.25, '&:hover': { color: 'text.secondary' } }}>
        + Note
      </Typography>
    );
  }
  return (
    <Tooltip title="Click to edit" placement="bottom-start" enterDelay={600}>
      <Typography onClick={() => setEdit(note)} role="button"
        sx={{
          fontSize: 13, color: '#cfcfcf', cursor: 'text', whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.4,
          borderLeft: '2px solid rgba(255,255,255,.18)', pl: 1, py: 0.25,
          ...(clamp ? { display: '-webkit-box', WebkitLineClamp: clamp, WebkitBoxOrient: 'vertical', overflow: 'hidden' } : {}),
          '&:hover': { borderLeftColor: 'rgba(255,255,255,.45)' },
        }}>
        {note}
      </Typography>
    </Tooltip>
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
export function FolderPicker({ id, dense = true }: { id: string; dense?: boolean }) {
  const { choice } = useLib();
  const { st } = useLibStore();
  const A = useLibActions();
  const single = choice('folderMode') === 'single';
  const mine = st.entries[id]?.folders ?? [];
  return (
    <>
      {st.folders.map((f) => (
        <MenuItem key={f.id} dense={dense} onClick={() => A.toggleFolder(id, f.id)}>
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

// ⋮ on a library card.
export function EntryMenu({ r, ordered, onMove }: { r: Row; ordered: boolean; onMove: (id: string, to: 'top' | 'up' | 'down') => void }) {
  const { on } = useLib();
  const A = useLibActions();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const close = () => setAnchor(null);
  return (
    <>
      <IconButton size="small" aria-label="More" onClick={(e) => setAnchor(e.currentTarget)} sx={{ p: 0.25, color: 'text.secondary' }}>
        <MoreVertIcon sx={{ fontSize: 18 }} />
      </IconButton>
      <Menu anchorEl={anchor} open={!!anchor} onClose={close} slotProps={{ paper: { sx: { minWidth: 220 } } }}>
        {on('wantBtn') && (
          <MenuItem dense onClick={() => { A.toggleWant(r.id); close(); }}>
            <ListItemIcon><BookmarkIcon fontSize="small" sx={{ color: r.e.want ? WANT : 'text.disabled' }} /></ListItemIcon>
            <ListItemText>{r.e.want ? 'Remove from Want to play' : 'Want to play'}</ListItemText>
          </MenuItem>
        )}
        {on('folders') && <Divider textAlign="left" sx={{ fontSize: 11, color: 'text.disabled', my: '4px !important' }}>Folders</Divider>}
        {on('folders') && <FolderPicker id={r.id} />}
        {ordered && <Divider />}
        {ordered && <MenuItem dense onClick={() => { onMove(r.id, 'top'); close(); }}><ListItemIcon><VerticalAlignTopIcon fontSize="small" /></ListItemIcon>Move to top</MenuItem>}
        {ordered && <MenuItem dense onClick={() => { onMove(r.id, 'up'); close(); }}><ListItemIcon><ArrowUpwardIcon fontSize="small" /></ListItemIcon>Move up</MenuItem>}
        {ordered && <MenuItem dense onClick={() => { onMove(r.id, 'down'); close(); }}><ListItemIcon><ArrowDownwardIcon fontSize="small" /></ListItemIcon>Move down</MenuItem>}
        <Divider />
        <MenuItem dense component={RouterLink} to={gameHref(r.g)} target="_blank" onClick={close}>
          <ListItemIcon><OpenInNewIcon fontSize="small" /></ListItemIcon>Open the game page
        </MenuItem>
        {r.liked && (
          <Tooltip title="Removes your like – the public counter goes down by one" placement="left">
            <MenuItem dense onClick={() => { A.toggleLike(r.id); close(); }}>
              <ListItemIcon><FavoriteIcon fontSize="small" sx={{ color: PINK }} /></ListItemIcon>Unlike
            </MenuItem>
          </Tooltip>
        )}
      </Menu>
    </>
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
        <BookmarkIcon sx={{ fontSize: 18, color: e.want ? WANT : 'text.disabled', mr: 1 }} />
        <Typography sx={{ flex: 1, fontSize: 14 }}>Want to play</Typography>
        <Switch size="small" checked={!!e.want} onChange={() => A.toggleWant(id)} />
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
