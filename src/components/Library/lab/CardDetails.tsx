// The small footer and the reader share one history so an abbreviated date always has a full version.
import { useState } from 'react';
import { Box, Button, Popover, Stack, TextField, Tooltip, Typography } from '@mui/material';
import FavoriteIcon from '@mui/icons-material/Favorite';
import BookmarkIcon from '@mui/icons-material/Bookmark';
import AssignmentTurnedInIcon from '@mui/icons-material/AssignmentTurnedIn';
import MenuBookIcon from '@mui/icons-material/MenuBook';
import UpdateIcon from '@mui/icons-material/Update';
import AddIcon from '@mui/icons-material/Add';
import { useLib } from './flags';
import { NOTE_MAX, Row, SortKey } from './model';
import { useLibActions, useLibStore } from './store';
import { PINK, WAIT, WANT } from './ui';
import NotificationsActiveRoundedIcon from '@mui/icons-material/NotificationsActiveRounded';
import { useBellOn } from './WaitBell';

type Event = { icon: typeof FavoriteIcon; name: string; color: string; at?: number };
const fullDate = new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
const shortDate = new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short' });

function useHistory(r: Row, footer = false) {
  const { on, choice } = useLib();
  const { st } = useLibStore();
  const bell = useBellOn();
  const events: Event[] = [];
  // oneBuildMark on the cover: the footer leaves the build to it (the history popover keeps everything)
  const builds = !(footer && on('oneBuildMark') && choice('buildMarkAt') === 'cover');
  if (r.liked) events.push({ icon: FavoriteIcon, name: 'Liked', at: r.likedAt, color: PINK });
  if (r.wantAt && !(footer && on('wantOnCover'))) events.push({ icon: BookmarkIcon, name: 'Want to play', at: r.wantAt, color: WANT });
  if (on('buildMarks') && builds) {
    if (r.ib) events.push({ icon: AssignmentTurnedInIcon, name: r.ib.n > 1 ? `Last of ${r.ib.n} builds` : 'Build', at: r.ib.last, color: '#ddd' });
    if (r.nb && on('staticBuilds')) events.push({ icon: MenuBookIcon, name: r.nb.n > 1 ? `Last of ${r.nb.n} notebook builds` : 'Notebook build', at: r.nb.last, color: '#ddd' });
    if (on('sinceBuild') && r.updatedAfterBuild) events.push({ icon: UpdateIcon, name: r.sampleUpdate ? 'Game updated (demo)' : 'Game updated', at: r.updatedAfterBuild, color: '#91d7a2' });
  }
  if (bell && r.e.wait) {
    events.push({ icon: NotificationsActiveRoundedIcon, name: 'Waiting for updates', at: r.e.wait, color: WAIT });
    if (r.updatedSinceWait && !events.some((m) => m.name === 'Game updated')) events.push({ icon: UpdateIcon, name: 'Game updated', at: r.updatedSinceWait, color: '#91d7a2' });
  }
  const folders = on('folders') ? st.folders.filter((f) => r.e.folders?.includes(f.id)) : [];
  return { events, folders };
}

export function History({ r }: { r: Row }) {
  const { events, folders } = useHistory(r);
  return (
    <Stack spacing={0.5} sx={{ fontSize: 13, color: 'text.secondary' }}>
      {events.map(({ icon: Icon, name, color, at }) => (
        <Stack key={name} direction="row" alignItems="center" spacing={0.75}>
          <Icon sx={{ fontSize: 16, color }} />
          <Box sx={{ flex: 1 }}>{name}</Box>
          <span>{at ? fullDate.format(at) : 'Date unknown'}</span>
        </Stack>
      ))}
      {folders.length > 0 && (
        <Stack direction="row" gap={1} flexWrap="wrap">
          {folders.map((f) => <Box key={f.id} sx={{ color: f.color, overflowWrap: 'anywhere' }}>● {f.name}</Box>)}
        </Stack>
      )}
    </Stack>
  );
}

export function CompactMarks({ r, sort, updates, open }: { r: Row; sort: SortKey; updates: boolean; open?: () => void }) {
  const { events, folders } = useHistory(r, true);
  const { on, choice } = useLib();
  const { st } = useLibStore();
  // folderLetters: a coloured initial instead of a dot – readable without telling colours apart
  const letters = on('folderLetters') && (choice('folderMarks') === 'letters' || !!st.prefs.folderLetters);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  // a game you wait for that got updated leads with the update
  const priority = updates ? r.updatedAfterBuild : r.updatedSinceWait ?? (sort === 'build' ? r.lastBuild : r.added);
  const lead = events.find((m) => m.at && m.at === priority) ?? events.find((m) => m.at) ?? events[0];
  const others = events.filter((m) => m !== lead);
  if (!lead && !folders.length) return null;
  const details = [...events.map((m) => m.name + (m.at ? ' ' + fullDate.format(m.at) : '')), ...folders.map((f) => f.name)].join(' · ');
  const older = lead?.at && new Date(lead.at).getFullYear() !== new Date().getFullYear();
  return (
    <Box sx={{ minWidth: 0, flex: 1, containerType: 'inline-size' }} data-lab="compactMarks buildMarks staticBuilds likeDates sinceBuild quickLook">
      <Tooltip title={details} enterDelay={450} disableTouchListener>
        <Box component="button" type="button" aria-label={`${open ? 'Quick view' : 'Dates and folders'} · ${details}`}
          onClick={(e) => open ? open() : setAnchor(e.currentTarget)}
          sx={{ display: 'flex', gap: '3px', alignItems: 'center', width: '100%', height: 28, fontSize: 12, letterSpacing: '-.01em',
            borderRadius: 1, whiteSpace: 'nowrap', color: 'text.secondary', '&:hover, &:focus-visible': { bgcolor: 'action.hover', color: 'text.primary' } }}>
          {lead && <lead.icon sx={{ fontSize: 14, color: lead.color }} />}
          {!!lead?.at && <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums', mr: '1px', '@container (max-width: 70px)': { fontSize: 11 } }}>
            {shortDate.format(lead.at)}
            {older && <Box component="span" sx={{ '@container (max-width: 84px)': { display: 'none' } }}> ’{String(new Date(lead.at).getFullYear()).slice(-2)}</Box>}
          </Box>}
          {others.map(({ icon: Icon, color, name }, i) => (
            <Icon key={name} sx={{ fontSize: 13, color, [`@container (max-width: ${(older ? 98 : 79) + i * 16}px)`]: { display: 'none' } }} />
          ))}
          {!!folders.length && (
            <Box component="span" sx={{ overflow: 'hidden', display: 'flex', alignItems: 'center', gap: '2px', minWidth: 0 }}>
              {folders.slice(0, 3).map((f) => letters && on('plainLetters')
                ? <Box key={f.id} component="span" data-lab="folderLetters plainLetters" sx={{ flexShrink: 0, color: f.color, fontSize: 13.5,
                    fontWeight: 900, lineHeight: 1, px: '1px', textShadow: '0 0 1px currentColor' }}>
                    {(f.name.trim()[0] ?? '?').toUpperCase()}
                  </Box>
                : letters
                ? <Box key={f.id} component="span" data-lab="folderLetters" sx={{ flexShrink: 0, width: 15, height: 15, borderRadius: '50%',
                    border: '1.5px solid', borderColor: f.color, color: f.color, fontSize: 9.5, fontWeight: 800, lineHeight: '12px',
                    display: 'grid', placeItems: 'center', boxSizing: 'border-box' }}>
                    {(f.name.trim()[0] ?? '?').toUpperCase()}
                  </Box>
                : <Box key={f.id} component="span" sx={{ width: 6, height: 6, flexShrink: 0, borderRadius: '50%', bgcolor: f.color }} />)}
              {!lead && <Typography noWrap component="span" sx={{ ml: 0.4, fontSize: 12 }}>{folders[0].name}</Typography>}
            </Box>
          )}
        </Box>
      </Tooltip>
      {anchor && <Popover open anchorEl={anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
        <Box sx={{ p: 1.5, width: 270, maxWidth: 'calc(100vw - 32px)' }}>
          <Typography sx={{ fontSize: 14, mb: 1, fontWeight: 600, overflowWrap: 'anywhere' }}>{r.g.title}</Typography>
          <History r={r} />
        </Box>
      </Popover>}
    </Box>
  );
}

export function QuietNote({ id, note, compact }: { id: string; note?: string; compact: boolean }) {
  const A = useLibActions();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [draft, setDraft] = useState('');
  const save = () => {
    if (draft !== (note ?? '')) A.setNote(id, draft.slice(0, NOTE_MAX));
    setAnchor(null);
  };
  return (
    <>
      <Tooltip title={note || ''} placement="bottom-start" disableTouchListener enterDelay={500}>
        <Box component="button" type="button" data-lab="notes quietNotes" aria-label={note ? 'Edit private note' : 'Add private note'}
          onClick={(e) => { setAnchor(e.currentTarget); setDraft(note ?? ''); }}
          sx={{ display: 'flex', alignItems: 'center', height: 26, width: '100%', color: 'text.secondary', textAlign: 'left',
            fontSize: compact ? 12 : 13, cursor: 'text', borderRadius: 1, px: 0.25, overflow: 'hidden',
            '&:hover, &:focus-visible': { color: 'text.primary', bgcolor: 'action.hover' },
            ...(!note && { opacity: 0.85, '@media (hover: hover) and (pointer: fine)': {
              opacity: 0, '[data-card]:hover &, [data-card]:focus-within &, &:focus-visible': { opacity: 1 },
            } }) }}>
          {!note && <AddIcon sx={{ fontSize: 14, mr: 0.25 }} />}
          <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{note || 'Add note'}</Box>
        </Box>
      </Tooltip>
      {anchor && (
        <Popover open anchorEl={anchor} onClose={(_, reason) => reason === 'escapeKeyDown' ? setAnchor(null) : save()}
          anchorOrigin={{ horizontal: 'left', vertical: 'top' }}>
          <Box sx={{ p: 1.5, width: 360, maxWidth: 'calc(100vw - 32px)' }} onKeyDown={(e) => e.stopPropagation()}>
            <TextField autoFocus fullWidth multiline minRows={3} maxRows={9} variant="standard" value={draft}
              label="Private note" placeholder="What would you like to remember?" onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Escape') { e.preventDefault(); setAnchor(null); }
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }
              }}
              slotProps={{ htmlInput: { maxLength: NOTE_MAX }, input: { disableUnderline: true } }} />
            <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 1 }}>
              <Typography variant="caption" sx={{ flex: 1, color: 'text.secondary' }}>{draft.length}/{NOTE_MAX}</Typography>
              <Button size="small" color="inherit" onClick={() => setAnchor(null)}>Cancel</Button>
              <Button size="small" variant="contained" onClick={save}>Save</Button>
            </Stack>
          </Box>
        </Popover>
      )}
    </>
  );
}
