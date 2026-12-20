// Pages of a card in progress. Picked files queue up; one at a time each is compressed in the worker
// (pages/pageQueue) and uploaded as its own record, so a 300-page static is 300 small requests that
// survive a closed tab: whatever finished is already in the draft. Taller-than-16383 px pages are
// cut automatically (the game page stacks parts edge to edge); the uploaded original is kept.

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, IconButton, LinearProgress, Stack, Tooltip, Typography,
} from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import ReplayIcon from '@mui/icons-material/Replay';
import CloseIcon from '@mui/icons-material/Close';
import AddPhotoAlternateIcon from '@mui/icons-material/AddPhotoAlternate';
import { processPage } from '../pages/pageQueue';
import {
  type DraftPage, uploadPage, setPagePos, deletePage, fileUrl, pbErrorText,
} from './draftsApi';

type QStatus = 'waiting' | 'compressing' | 'uploading' | 'failed';
interface QItem { key: string; file: File; pos: number; status: QStatus; error?: string }

const MAX_PAGES = 300;
const byName = (a: File, b: File) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
const mb = (n: number) => `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`;

export default function DraftPages({
  pages, setPages, ensureDraft, onBusyChange,
}: {
  pages: DraftPage[];
  setPages: React.Dispatch<React.SetStateAction<DraftPage[]>>;
  ensureDraft: () => Promise<string>;
  onBusyChange: (busy: boolean) => void;
}) {
  const [queue, setQueue] = useState<QItem[]>([]);
  const [batch, setBatch] = useState({ total: 0, done: 0 });
  const [error, setError] = useState<string | null>(null);
  const [dragFiles, setDragFiles] = useState(false);
  const runningRef = useRef(false);
  const dragIndex = useRef<number | null>(null);

  const active = queue.some((q) => q.status !== 'failed');
  useEffect(() => { onBusyChange(active); }, [active, onBusyChange]);
  useEffect(() => { if (!active) setBatch({ total: 0, done: 0 }); }, [active]);

  const addFiles = useCallback((list: FileList | File[]) => {
    const files = Array.from(list).filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|avif|gif|bmp)$/i.test(f.name));
    if (!files.length) return;
    setError(null);
    const room = MAX_PAGES - pages.length - queue.length;
    if (room <= 0) {
      setError(`A game can have at most ${MAX_PAGES} pages.`);
      return;
    }
    const top = Math.max(0, ...pages.map((p) => p.pos), ...queue.map((x) => x.pos));
    const picked = files.sort(byName).slice(0, room);
    if (picked.length < files.length) setError(`Only ${room} more page(s) fit – a game can have at most ${MAX_PAGES}.`);
    const stamp = Date.now().toString(36);
    const items = picked.map((file, i) => ({
      key: `${stamp}-${Math.random().toString(36).slice(2, 8)}-${i}`,
      file, pos: Math.floor(top) + 1 + i, status: 'waiting' as QStatus,
    }));
    setBatch((b) => ({ ...b, total: b.total + items.length }));
    setQueue((q) => [...q, ...items]);
  }, [pages, queue]);

  // The worker loop: first waiting item → compress → upload every part → drop from the queue.
  useEffect(() => {
    if (runningRef.current) return;
    const item = queue.find((q) => q.status === 'waiting');
    if (!item) return;
    runningRef.current = true;
    const mark = (status: QStatus, err?: string) =>
      setQueue((q) => q.map((x) => (x.key === item.key ? { ...x, status, error: err } : x)));
    (async () => {
      try {
        mark('compressing');
        const parts = await processPage(item.file, { split: true });
        mark('uploading');
        const draftId = await ensureDraft();
        const keepOriginal = parts.length > 1 || parts[0].converted;
        for (const [i, part] of parts.entries()) {
          const rec = await uploadPage(draftId, part, {
            pos: item.pos + i / 100,
            name: item.file.name,
            group: parts.length > 1 ? item.key : '',
            cut: parts.length > 1 ? i + 1 : 0,
            original: i === 0 && keepOriginal ? item.file : null,
          });
          setPages((ps) => [...ps, rec].sort((a, b) => a.pos - b.pos));
        }
        setQueue((q) => q.filter((x) => x.key !== item.key));
        setBatch((b) => ({ ...b, done: b.done + 1 }));
      } catch (e) {
        mark('failed', pbErrorText(e, 'Upload failed.'));
      } finally {
        runningRef.current = false;
        setQueue((q) => [...q]); // wake the loop for the next item
      }
    })();
  }, [queue, ensureDraft, setPages]);

  const renumber = async (next: DraftPage[]) => {
    const changed = next.map((p, i) => ({ p, pos: i + 1 })).filter(({ p, pos }) => p.pos !== pos);
    setPages(next.map((p, i) => ({ ...p, pos: i + 1 })));
    try {
      for (const { p, pos } of changed) await setPagePos(p.id, pos);
    } catch (e) {
      setError(pbErrorText(e, 'Could not save the new order.'));
    }
  };

  const move = (from: number, to: number) => {
    if (to < 0 || to >= pages.length || from === to) return;
    const next = [...pages];
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it);
    renumber(next);
  };

  const remove = async (p: DraftPage) => {
    setPages((ps) => ps.filter((x) => x.id !== p.id));
    try {
      await deletePage(p.id);
    } catch (e) {
      setError(pbErrorText(e, 'Could not delete the page.'));
    }
  };

  const current = queue.find((q) => q.status === 'compressing' || q.status === 'uploading');
  const totalBytes = pages.reduce((n, p) => n + (p.size || 0), 0);

  return (
    <Box
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragFiles(true); } }}
      onDragLeave={() => setDragFiles(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragFiles(false);
        addFiles(e.dataTransfer.files);
      }}
      sx={{
        borderRadius: 1, outline: dragFiles ? '2px dashed' : 'none', outlineColor: 'primary.main', outlineOffset: 4,
      }}
    >
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ mb: 1.5 }}>
        <Button variant="contained" component="label" startIcon={<AddPhotoAlternateIcon />}>
          {pages.length || queue.length ? 'Add more pages' : 'Upload page images'}
          <input
            type="file" accept="image/*" multiple hidden
            onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ''; }}
          />
        </Button>
        <Typography variant="body2" color="text.secondary">
          Pick several at once or drop them here; add more any time. They're sorted by file name – reorder below.
        </Typography>
      </Stack>

      {active && (
        <Alert severity="info" icon={false} sx={{ mb: 1.5 }}>
          <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.75 }}>
            {current?.status === 'uploading' ? 'Uploading' : 'Compressing'} page {Math.min(batch.done + 1, batch.total)} of {batch.total}…
          </Typography>
          <LinearProgress
            variant="determinate"
            value={batch.total ? (100 * (batch.done + (current?.status === 'uploading' ? 0.6 : 0.1))) / batch.total : 0}
            sx={{ mb: 0.75 }}
          />
          <Typography variant="caption" color="text.secondary" component="div">
            Please don't close this tab while pages are being compressed. Every page that finished is already
            saved in this card – if you leave, come back and add the rest.
          </Typography>
        </Alert>
      )}

      {error && <Alert severity="warning" sx={{ mb: 1.5 }} onClose={() => setError(null)}>{error}</Alert>}

      <Stack spacing={0.75}>
        {pages.map((p, i) => (
          <Stack
            key={p.id}
            direction="row" spacing={1} alignItems="center"
            draggable
            onDragStart={(e) => { dragIndex.current = i; e.dataTransfer.setData('text/plain', String(i)); }}
            onDragOver={(e) => { if (dragIndex.current !== null) e.preventDefault(); }}
            onDrop={(e) => {
              if (dragIndex.current === null) return;
              e.preventDefault();
              e.stopPropagation();
              move(dragIndex.current, i);
              dragIndex.current = null;
            }}
            onDragEnd={() => { dragIndex.current = null; }}
            sx={{ p: 0.75, borderRadius: 1, bgcolor: 'action.hover', cursor: 'grab' }}
          >
            <DragIndicatorIcon fontSize="small" sx={{ color: 'text.secondary', display: { xs: 'none', sm: 'block' } }} />
            <Box
              component="img"
              src={fileUrl(p, p.preview || p.page)}
              alt={`Page ${i + 1}`}
              loading="lazy"
              decoding="async"
              sx={{ width: 64, height: 48, objectFit: 'cover', objectPosition: 'top', borderRadius: 0.5, flexShrink: 0, bgcolor: 'background.default' }}
            />
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                Page {i + 1}{p.cut ? ` (part ${p.cut})` : ''}
              </Typography>
              <Typography variant="caption" color="text.secondary" noWrap component="div">
                {p.name} · {p.width}×{p.height}{p.size ? ` · ${mb(p.size)}` : ''}
              </Typography>
            </Box>
            <IconButton size="small" aria-label="Move up" disabled={i === 0} onClick={() => move(i, i - 1)}>
              <ArrowUpwardIcon fontSize="small" />
            </IconButton>
            <IconButton size="small" aria-label="Move down" disabled={i === pages.length - 1} onClick={() => move(i, i + 1)}>
              <ArrowDownwardIcon fontSize="small" />
            </IconButton>
            <IconButton size="small" aria-label="Delete page" onClick={() => remove(p)}>
              <DeleteIcon fontSize="small" />
            </IconButton>
          </Stack>
        ))}

        {queue.map((q) => (
          <Stack key={q.key} direction="row" spacing={1} alignItems="center" sx={{ p: 0.75, borderRadius: 1, border: 1, borderColor: 'divider' }}>
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Typography variant="body2" noWrap>{q.file.name}</Typography>
              <Typography variant="caption" color={q.status === 'failed' ? 'error' : 'text.secondary'} component="div">
                {q.status === 'waiting' && `Waiting · ${mb(q.file.size)}`}
                {q.status === 'compressing' && 'Compressing…'}
                {q.status === 'uploading' && 'Uploading…'}
                {q.status === 'failed' && (q.error || 'Failed')}
              </Typography>
            </Box>
            {q.status === 'failed' && (
              <Tooltip title="Try again">
                <IconButton size="small" onClick={() => setQueue((qs) => qs.map((x) => (x.key === q.key ? { ...x, status: 'waiting', error: undefined } : x)))}>
                  <ReplayIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            )}
            {(q.status === 'failed' || q.status === 'waiting') && (
              <Tooltip title="Remove">
                <IconButton
                  size="small"
                  onClick={() => {
                    setQueue((qs) => qs.filter((x) => x.key !== q.key));
                    if (q.status === 'waiting') setBatch((b) => ({ ...b, total: Math.max(0, b.total - 1) }));
                  }}
                >
                  <CloseIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            )}
          </Stack>
        ))}
      </Stack>

      {pages.length > 0 && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          {pages.length} page(s) uploaded{totalBytes ? ` · ${mb(totalBytes)} incl. originals` : ''}
        </Typography>
      )}
    </Box>
  );
}
