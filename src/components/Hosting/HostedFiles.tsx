import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Breadcrumbs,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  Link,
  List,
  ListItem,
  ListItemText,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import FolderIcon from '@mui/icons-material/Folder';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import { authedFetch } from '../../pocketbase/pocketbase';
import { hostingErrorText } from './hostingErrors';
import type { HostedGame } from './Hosting';
import { useReloadHold } from '../../utils/appReload';

type HostedFile = { path: string; size: number; sha256?: string };
const size = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1048576
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1048576).toFixed(1)} MB`;
const allowed =
  /\.(html?|css|js|json|xml|svg|txt|png|jpe?g|gif|webp|ico|woff2?|ttf|otf|eot|mp3|ogg|wav|mp4|webm|wasm|map|avif|m4a|aac|opus|flac)$/i;

export default function HostedFiles({
  game,
  onClose,
  onPublished,
}: {
  game: HostedGame;
  onClose: () => void;
  onPublished: () => void;
}) {
  const [files, setFiles] = useState<HostedFile[]>([]);
  const [version, setVersion] = useState(0);
  const [folder, setFolder] = useState('');
  const [pending, setPending] = useState<Map<string, File>>(new Map());
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');
  const [discard, setDiscard] = useState(false);
  const alive = useRef(true);
  useReloadHold('creator-files', busy || comparing || pending.size > 0 || removed.size > 0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    setBusy(true);
    authedFetch(`/api/hosting/files/${game.id}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(await hostingErrorText(res, 'Could not read game files'));
        const data = await res.json();
        if (alive.current) {
          setFiles(data.files);
          setVersion(data.version);
        }
      })
      .catch((e) => {
        if (alive.current) setError(e.message);
      })
      .finally(() => {
        if (alive.current) setBusy(false);
      });
  }, [game.id]);
  const dirty = pending.size + removed.size > 0;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const published = useMemo(() => new Map(files.map((f) => [f.path, f])), [files]);
  const [changesOnly, setChangesOnly] = useState(false);
  const [missing, setMissing] = useState<string[]>([]);
  const select = async (input: FileList | null, isFolder: boolean) => {
    if (!input?.length) return;
    const selected = Array.from(input);
    setComparing(true);
    setError('');
    setMessage('');
    try {
      const additions = new Map<string, File>();
      const matched = new Set<string>();
      const paths = new Set<string>();
      let unchanged = 0;
      for (const file of selected) {
        const relative = isFolder ? file.webkitRelativePath.split('/').slice(1).join('/') : folder + file.name;
        if (
          relative.includes('..') ||
          !relative ||
          relative.split('/').some((p) => !p || p === '.' || p === '..') ||
          relative.includes('\\') ||
          !allowed.test(relative)
        ) {
          throw new Error(
            `Unsupported game file: ${relative || file.name}. No files from this selection were staged.`,
          );
        }
        paths.add(relative);
        const old = published.get(relative);
        if (old?.sha256 && old.size === file.size) {
          const hash = Array.from(
            new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())),
            (b) => b.toString(16).padStart(2, '0'),
          ).join('');
          if (hash === old.sha256) {
            unchanged++;
            matched.add(relative);
            continue;
          }
        }
        additions.set(relative, file);
      }
      if (!alive.current) return;
      const next = new Map(pending);
      matched.forEach((p) => next.delete(p));
      additions.forEach((f, p) => next.set(p, f));
      if (next.size > 900)
        throw new Error('Stage up to 900 changed files per publication. For a complete rebuild, use an archive.');
      if ([...next.values()].reduce((n, f) => n + f.size, 0) > 95 * 1048576)
        throw new Error('Stage at most 95 MB per publication. Select fewer files or optimize the images.');
      setPending(next);
      setRemoved((prev) => new Set([...prev].filter((p) => !paths.has(p))));
      if (isFolder) setMissing(files.map((f) => f.path).filter((p) => !paths.has(p)));
      setMessage(`${additions.size} files staged · ${unchanged} unchanged. Missing files are kept.`);
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setComparing(false);
    }
  };

  const [visibleCount, setVisibleCount] = useState(100);
  useEffect(() => setVisibleCount(100), [search, folder, changesOnly]);
  const rows = useMemo(() => {
    const all = new Map(files.map((f) => [f.path, f]));
    pending.forEach((f, p) => all.set(p, { path: p, size: f.size }));
    const dirs = new Set<string>();
    const list: { path: string; dir: boolean; size: number }[] = [];
    for (const f of all.values()) {
      if (changesOnly && !pending.has(f.path) && !removed.has(f.path)) continue;
      if (search || changesOnly) {
        if (f.path.toLowerCase().includes(search.toLowerCase())) list.push({ ...f, dir: false });
        continue;
      }
      if (!f.path.startsWith(folder)) continue;
      const tail = f.path.slice(folder.length),
        slash = tail.indexOf('/');
      if (slash >= 0) dirs.add(folder + tail.slice(0, slash + 1));
      else list.push({ ...f, dir: false });
    }
    return [...[...dirs].map((p) => ({ path: p, dir: true, size: 0 })), ...list].sort(
      (a, b) => Number(b.dir) - Number(a.dir) || a.path.localeCompare(b.path),
    );
  }, [files, pending, folder, search, changesOnly, removed]);

  const publish = async () => {
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      form.append('changes', JSON.stringify({ version, paths: [...pending.keys()], delete: [...removed], note }));
      pending.forEach((f) => form.append('files', f, f.name));
      const res = await authedFetch(`/api/hosting/files/${game.id}`, { method: 'POST', body: form });
      if (!res.ok) throw new Error(await hostingErrorText(res, 'Could not publish changes'));
      onPublished();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const locked = busy || comparing;
  return (
    <>
      <Dialog
        open
        sx={{
          '& .MuiDialog-paper': {
            m: { xs: 1, sm: 4 },
            width: { xs: 'calc(100% - 16px)', sm: '100%' },
            bgcolor: '#1c1c1f',
            backgroundImage: 'none',
            borderRadius: 2.5,
          },
          '& .MuiButton-root': { textTransform: 'none' },
          '& .MuiListItem-root': { borderBottom: '1px solid', borderColor: 'divider' },
          '& .MuiDialogContent-root': { px: { xs: 2, sm: 3 } },
        }}
        onClose={() => {
          if (!locked) {
            if (dirty) setDiscard(true);
            else onClose();
          }
        }}
        fullWidth
        maxWidth="md"
      >
        <DialogTitle>Files · {game.title}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Add files here or compare a folder from the game root. Missing files stay online.
          </Typography>
          {dirty && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              Only changes are uploaded. The full version counts toward your daily quota.
            </Typography>
          )}
          {files.some((f) => !f.sha256) && (
            <Alert severity="info" sx={{ mb: 2 }}>
              Some older files have no comparison data. Selecting them stages a replacement even if their contents
              match. Select only the files you changed.
            </Alert>
          )}
          {error && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {error}
            </Alert>
          )}
          {message && (
            <Alert severity="success" sx={{ mb: 2 }}>
              {message}
            </Alert>
          )}
          {missing.length > 0 && (
            <details>
              <summary>{missing.length} published files absent from the folder · kept unless removed</summary>
              <Typography
                component="div"
                variant="body2"
                sx={{ maxHeight: 140, overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
              >
                {missing.join('\n')}
              </Typography>
            </details>
          )}
          {locked && (
            <LinearProgress
              aria-label={comparing ? 'Comparing files' : 'Working with game files'}
              sx={{ mb: 2 }}
            />
          )}
          <Stack direction="row" gap={1} flexWrap="wrap" sx={{ mb: 2 }}>
            <Button
              component="label"
              variant="outlined"
              disabled={locked || !version}
              startIcon={<UploadFileIcon />}
            >
              Add or replace
              <input
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  void select(e.target.files, false);
                  e.target.value = '';
                }}
              />
            </Button>
            <Button component="label" variant="outlined" disabled={locked || !version} startIcon={<FolderIcon />}>
              Upload folder
              <input
                ref={(input) => {
                  input?.setAttribute('webkitdirectory', '');
                }}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  void select(e.target.files, true);
                  e.target.value = '';
                }}
              />
            </Button>
            <Button
              sx={{ display: dirty || changesOnly ? 'inline-flex' : 'none' }}
              onClick={() => {
                setSearch('');
                setChangesOnly(!changesOnly);
              }}
            >
              {changesOnly ? 'All files' : 'Changes'}
            </Button>
          </Stack>
          <TextField
            fullWidth
            size="small"
            label="Find a file"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            sx={{ mb: 2 }}
          />
          <Breadcrumbs aria-label="Game folders">
            <Link
              component="button"
              onClick={() => {
                setChangesOnly(false);
                setFolder('');
                setSearch('');
              }}
            >
              Game root
            </Link>
            {folder
              .split('/')
              .filter(Boolean)
              .map((part, i, parts) => (
                <Link
                  component="button"
                  key={i}
                  onClick={() => {
                    setChangesOnly(false);
                    setFolder(parts.slice(0, i + 1).join('/') + '/');
                    setSearch('');
                  }}
                >
                  {part}
                </Link>
              ))}
          </Breadcrumbs>
          <List sx={{ maxHeight: 380, overflow: 'auto', my: 1 }} aria-label="Game files">
            {rows.slice(0, visibleCount).map((f) => (
              <ListItem
                key={f.path}
                disableGutters
                secondaryAction={
                  !f.dir &&
                  (pending.has(f.path) || removed.has(f.path) ? (
                    <Button
                      size="small"
                      disabled={locked}
                      aria-label={`Undo ${f.path}`}
                      onClick={() => {
                        setPending((p) => {
                          const n = new Map(p);
                          n.delete(f.path);
                          return n;
                        });
                        setRemoved((p) => {
                          const n = new Set(p);
                          n.delete(f.path);
                          return n;
                        });
                        setMessage('');
                      }}
                    >
                      Undo
                    </Button>
                  ) : (
                    f.path !== 'index.html' && (
                      <Button
                        size="small"
                        color="error"
                        disabled={locked}
                        aria-label={`Remove ${f.path}`}
                        onClick={() => setRemoved((p) => new Set([...p, f.path]))}
                      >
                        Remove
                      </Button>
                    )
                  ))
                }
              >
                {f.dir ? (
                  <Button
                    color="inherit"
                    sx={{ overflowWrap: 'anywhere' }}
                    startIcon={<FolderIcon sx={{ color: '#ff969b' }} />}
                    onClick={() => setFolder(f.path)}
                  >
                    {f.path.slice(folder.length, -1)}
                  </Button>
                ) : (
                  <ListItemText
                    sx={{
                      pr: 11,
                      overflowWrap: 'anywhere',
                      textDecoration: removed.has(f.path) ? 'line-through' : undefined,
                    }}
                    primary={search || changesOnly ? f.path : f.path.slice(folder.length)}
                    secondary={`${size(f.size)} · ${removed.has(f.path) ? 'Remove on publish' : pending.has(f.path) ? (published.has(f.path) ? 'Replace on publish' : 'New file') : 'Published'}`}
                  />
                )}
              </ListItem>
            ))}
            {!rows.length && (
              <Typography color="text.secondary" sx={{ py: 2 }}>
                No files here.
              </Typography>
            )}
            {rows.length > visibleCount && (
              <Button onClick={() => setVisibleCount((n) => n + 100)}>
                Show more · {rows.length - visibleCount} remaining
              </Button>
            )}
          </List>
          <Typography variant="body2" sx={{ mb: 2 }}>
            {pending.size} added / replaced · {removed.size} removed ·{' '}
            {size([...pending.values()].reduce((n, f) => n + f.size, 0))} to upload
          </Typography>
          <TextField
            label="Version note (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            fullWidth
            inputProps={{ maxLength: 1000 }}
            disabled={locked}
          />
        </DialogContent>
        <DialogActions sx={{ px: 2, pb: 2 }}>
          <Button disabled={locked} onClick={() => (dirty ? setDiscard(true) : onClose())}>
            Close
          </Button>
          <Button disabled={!dirty || locked || !version} variant="contained" onClick={publish}>
            Publish changes
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog open={discard} onClose={() => setDiscard(false)}>
        <DialogTitle>Discard staged changes?</DialogTitle>
        <DialogContent>Your published game will stay as it is.</DialogContent>
        <DialogActions sx={{ px: 2, pb: 2 }}>
          <Button onClick={() => setDiscard(false)}>Keep editing</Button>
          <Button color="error" onClick={onClose}>
            Discard changes
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
