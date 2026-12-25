// Lazy: Folders & notes over the plain catalog (heart off) – the floating window on a PC, a bottom sheet on a phone, and a
// round button to bring it back (its zIndex stays below the quick chat, 1199: over it the button covered Send). A folder picked here opens Favorites with that folder.
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { IconButton, Tooltip, useMediaQuery } from '@mui/material';
import EditNoteIcon from '@mui/icons-material/EditNote';
import type { Game } from '../../pocketbase/pocketbase';
import { NotesSheet, NotesWindow } from './lab/Panels';
import { useLibStore, useLibActions } from './lab/store';
import { LibraryScope } from './scope';

const WIN_KEY = 'fav.notesWinOpen';

function Float({ pool }: { pool: Game[] }) {
  const S = useLibStore();
  const A = useLibActions();
  const [, setSp] = useSearchParams();
  const narrow = useMediaQuery('(max-width: 899.95px)');
  const [open, setOpenState] = useState(() => { try { return localStorage.getItem(WIN_KEY) !== '0'; } catch { return true; } });
  const [drawer, setDrawer] = useState<'folders' | 'desk' | null>(null);
  const setOpen = (v: boolean) => { setOpenState(v); try { localStorage.setItem(WIN_KEY, v ? '1' : '0'); } catch { /* storage off */ } };
  const counts = useMemo(() => {
    const c = new Map<string, number>();
    Object.values(S.st.entries).forEach((e) => e.folders?.forEach((f) => c.set(`f:${f}`, (c.get(`f:${f}`) ?? 0) + 1)));
    return c;
  }, [S.st.entries]);
  const onShelf = (s: string) => {
    A.setShelf(s);
    setSp((prev) => { const n = new URLSearchParams(prev); n.set('library', '1'); return n; }, { replace: !!window.history.state?.favSheet });  // the phone sheet's own entry
  };
  if (S.st.prefs.homeNotes === false) return null;  // switched off in the profile (Profile/NotebookSettings)
  const props = { folders: true, desk: true, pool, shelf: 'all', counts, onShelf };
  return (
    <>
      {!narrow && open && <NotesWindow {...props} onClose={() => setOpen(false)} />}
      {narrow && <NotesSheet {...props} open={!!drawer} tab={drawer ?? 'desk'} onTab={setDrawer} onClose={() => setDrawer(null)} />}
      {(narrow ? !drawer : !open) && (
        <Tooltip title="Folders & notes" placement="left">
          <IconButton aria-label="Folders & notes" onClick={() => (narrow ? setDrawer('desk') : setOpen(true))}
            sx={{ position: 'fixed', right: 20, bottom: 'max(20px, env(safe-area-inset-bottom))', zIndex: 1150, width: 48, height: 48,
              bgcolor: '#2b2b2b', color: 'primary.main', border: '1px solid rgba(255,255,255,.14)', boxShadow: '0 4px 14px rgba(0,0,0,.6)',
              '&:hover': { bgcolor: '#383838' } }}>
            <EditNoteIcon />
          </IconButton>
        </Tooltip>
      )}
    </>
  );
}

export default function NotesFloat({ pool }: { pool: Game[] }) {
  return <LibraryScope><Float pool={pool} /></LibraryScope>;
}
