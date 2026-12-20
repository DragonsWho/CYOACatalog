// Lazy: the game page's private part of Favorites – the Want to play bookmark and the update bell next to the
// heart, and the "My shelf" row (tier, folders, note).
import { IconButton, Tooltip } from '@mui/material';
import BookmarkIcon from '@mui/icons-material/Bookmark';
import BookmarkBorderIcon from '@mui/icons-material/BookmarkBorder';
import { GameShelfRow } from './lab/bits';
import { useLibActions } from './lab/store';
import { WANT } from './lab/ui';
import { WaitButton } from './lab/WaitBell';
import { useLibrary } from './LibraryStore';
import { LibraryScope } from './scope';

function Want({ id }: { id: string }) {
  const A = useLibActions();
  const saved = A.isWanted(id);
  return (
    <Tooltip title={saved ? 'In Want to play – click to remove' : 'Want to play – save it for later (private)'} arrow>
      <IconButton size="small" aria-label="Want to play" onClick={() => A.toggleWant(id)}
        sx={{ width: 36, height: 36, color: saved ? WANT : 'primary.light', '&:hover': { backgroundColor: 'action.hover' } }}>
        {saved ? <BookmarkIcon /> : <BookmarkBorderIcon />}
      </IconButton>
    </Tooltip>
  );
}

// The bell needs an account: a guest has nobody to notify.
export function WantButton({ id }: { id: string }) {
  const signedIn = !!useLibrary()?.uid;
  return <LibraryScope><Want id={id} />{signedIn && <WaitButton id={id} />}</LibraryScope>;
}

export default function ShelfRow({ id }: { id: string }) {
  return <LibraryScope><GameShelfRow id={id} /></LibraryScope>;
}
