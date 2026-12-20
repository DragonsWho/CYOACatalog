// Pages of a card in progress. Picked files queue up; one at a time each is compressed in the worker
// (pages/pageQueue) and uploaded as its own record, so a 300-page static is 300 small requests that
// survive a closed tab: whatever finished is already in the draft. A page taller than 16383 px (WebP's
// limit) is never cut automatically: it waits until the uploader picks the cut in the splitter (where
// to cut is theirs to judge – a cut through a card breaks it). The uncut original is kept with the
// first part.

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
import ContentCutIcon from '@mui/icons-material/ContentCut';
import ImageSplitter from '../../Add/ImageSplitter/ImageSpliter';
import { processPage } from '../pages/pageQueue';
import { fileDims } from '../pages/fileDims';
import { PAGE_MAX_SIDE } from '../pages/pageCore';
import {
  type DraftPage, uploadPage, setPagePos, deletePage, fileUrl, pbErrorText,
} from './draftsApi';

type QStatus = 'needs-split' | 'waiting' | 'compressing' | 'uploading' | 'failed';
interface QItem {
  key: string; file: File; pos: number; status: QStatus; error?: string;
  height?: number;
  group?: string; // parts cut by hand from one upload share it
  origin?: File;  // the uncut upload a part came from
}

const MAX_PAGES = 300;
const byName = (a: File, b: File) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
const mb = (n: number) => `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`;

function PageThumbnail({ page, index }: { page: DraftPage; index: number }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (!page.localFile) return;
    const url = URL.createObjectURL(page.localFile);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [page.localFile]);
  return (
    <Box
      component="img"
      src={page.localFile ? src || undefined : fileUrl(page, page.preview || page.page)}
      alt={`Page ${index + 1}`}
      loading="lazy"
      decoding="async"
      sx={{ width: 64, height: 48, objectFit: 'cover', objectPosition: 'top', borderRadius: 0.5, flexShrink: 0, bgcolor: 'background.default' }}
    />
  );
}

export default function DraftPages({
  guest, pages, setPages, ensureDraft, onBusyChange,
}: {
  guest: boolean;
  pages: DraftPage[];
  setPages: React.Dispatch<React.SetStateAction<DraftPage[]>>;
  ensureDraft: () => Promise<string>;
  onBusyChange: (busy: boolean) => void;
}) {
  const [queue, setQueue] = useState<QItem[]>([]);
  const [batch, setBatch] = useState({ total: 0, done: 0 });
  const [error, setError] = useState<string | null>(null);
  const [dragFiles, setDragFiles] = useState(false);
  const [splitKey, setSplitKey] = useState<string | null>(null);
  const runningRef = useRef(false);
  const dragIndex = useRef<number | null>(null);
  const cutNo = useRef(new Map<string, number>());   // group → last part number uploaded
  const sourced = useRef(new Set<string>());          // groups whose original is already stored

  const active = queue.some((q) => q.status === 'waiting' || q.status === 'compressing' || q.status === 'uploading');
  // a page waiting for its cut is unfinished work too: it blocks publishing and leaving
  const pending = active || queue.some((q) => q.status === 'needs-split');
  useEffect(() => { onBusyChange(pending); }, [pending, onBusyChange]);
  useEffect(() => { if (!active) setBatch({ total: 0, done: 0 }); }, [active]);

  const classify = async (file: File): Promise<{ status: QStatus; height?: number }> => {
    const d = await fileDims(file);
    return d && d[1] > PAGE_MAX_SIDE ? { status: 'needs-split', height: d[1] } : { status: 'waiting', height: d?.[1] };
  };

  const addFiles = useCallback(async (list: FileList | File[]) => {
    const files = Array.from(list).filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|avif|gif|bmp)$/i.test(f.name));
    if (!files.length) return;
    setError(null);
    const limit = guest ? 100 : MAX_PAGES;
    const room = limit - pages.length - queue.length;
    if (room <= 0) {
      setError(`A game can have at most ${limit} pages.`);
      return;
    }
    const top = Math.max(0, ...pages.map((p) => p.pos), ...queue.map((x) => x.pos));
    const picked = files.sort(byName).slice(0, room);
    if (picked.length < files.length) setError(`Only ${room} more page(s) fit – a game can have at most ${limit}.`);
    const stamp = Date.now().toString(36);
    const items: QItem[] = await Promise.all(picked.map(async (file, i) => ({
      key: `${stamp}-${Math.random().toString(36).slice(2, 8)}-${i}`,
      file, pos: Math.floor(top) + 1 + i, ...(await classify(file)),
    })));
    setBatch((b) => ({ ...b, total: b.total + items.filter((x) => x.status === 'waiting').length }));
    setQueue((q) => [...q, ...items]);
  }, [pages, queue, guest]);

  // The splitter returns [top, bottom]; each takes the item's place (bottom between it and the next page)
  // and may need another cut if it is still too tall.
  const onSplit = async (parts: File[]) => {
    const item = queue.find((q) => q.key === splitKey);
    setSplitKey(null);
    if (!item || parts.length < 2) return;
    const later = [...pages.map((p) => p.pos), ...queue.map((q) => q.pos)].filter((x) => x > item.pos);
    const next = later.length ? Math.min(...later) : item.pos + 1;
    const group = item.group ?? item.key;
    const origin = item.origin ?? item.file;
    const made: QItem[] = await Promise.all(parts.map(async (f, i) => ({
      key: `${item.key}.${i + 1}`,
      file: new File([f], origin.name.replace(/(\.[^.]+)?$/, '.png'), { type: f.type || 'image/png' }),
      pos: i === 0 ? item.pos : (item.pos + next) / 2,
      group, origin, ...(await classify(f)),
    })));
    setBatch((b) => ({ ...b, total: b.total + made.filter((x) => x.status === 'waiting').length }));
    setQueue((q) => q.flatMap((x) => (x.key === item.key ? made : [x])));
  };

  // The worker loop: first waiting item → compress → upload → drop from the queue.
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
        const [part] = await processPage(item.file);
        if (!guest) mark('uploading');
        let original: File | null = part.converted ? item.file : null;
        let cut = 0;
        if (item.group) {
          cut = (cutNo.current.get(item.group) ?? 0) + 1;
          original = sourced.current.has(item.group) ? null : (item.origin ?? null);
        }
        const rec: DraftPage = guest ? {
          id: item.key, collectionId: '', collectionName: '', draft: '', page: '', preview: '', source: '',
          width: part.width, height: part.height, pos: item.pos, name: item.file.name,
          group: item.group ?? '', cut, size: part.page.size,
          localFile: new File([part.page], item.file.name, { type: part.page.type }),
        } : await uploadPage(await ensureDraft(), part, {
          pos: item.pos, name: (item.origin ?? item.file).name, group: item.group ?? '', cut, original,
        });
        if (item.group) {
          cutNo.current.set(item.group, cut);
          sourced.current.add(item.group);
        }
        setPages((ps) => [...ps, rec].sort((a, b) => a.pos - b.pos));
        setQueue((q) => q.filter((x) => x.key !== item.key));
        setBatch((b) => ({ ...b, done: b.done + 1 }));
      } catch (e) {
        mark('failed', pbErrorText(e, 'Upload failed.'));
      } finally {
        runningRef.current = false;
        setQueue((q) => [...q]); // wake the loop for the next item
      }
    })();
  }, [queue, ensureDraft, setPages, guest]);

  const renumber = async (next: DraftPage[]) => {
    const changed = next.map((p, i) => ({ p, pos: i + 1 })).filter(({ p, pos }) => p.pos !== pos);
    setPages(next.map((p, i) => ({ ...p, pos: i + 1 })));
    try {
      if (guest) return;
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
      if (!guest) await deletePage(p.id);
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
      <Stack spacing={1} alignItems="center" sx={{p:2,border:'1px dashed',borderColor:'divider',borderRadius:2,bgcolor:'rgba(0,0,0,.12)', textAlign:'center'}}>
        <Button variant="outlined" component="label" startIcon={<AddPhotoAlternateIcon />}>
          {pages.length || queue.length ? 'Add more pages' : 'Upload page images'}
          <input
            type="file" accept="image/*" multiple hidden
            onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ''; }}
          />
        </Button>
        <Typography variant="body2" color="text.secondary">
          Or drop images here. Pages are sorted by name and can be reordered.{guest && ' Up to 100 pages and 90 MB including the cover.'}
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
            Please don't close this tab while pages are being compressed. {!guest && 'Finished pages are saved in this card.'}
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
            <PageThumbnail page={p} index={i} />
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
              <Typography variant="caption" color={q.status === 'failed' ? 'error' : q.status === 'needs-split' ? 'warning.main' : 'text.secondary'} component="div">
                {q.status === 'needs-split' && `${q.height} px tall – pages can be at most ${PAGE_MAX_SIDE} px. Choose where to cut it.`}
                {q.status === 'waiting' && `Waiting · ${mb(q.file.size)}`}
                {q.status === 'compressing' && 'Compressing…'}
                {q.status === 'uploading' && 'Uploading…'}
                {q.status === 'failed' && (q.error || 'Failed')}
              </Typography>
            </Box>
            {q.status === 'needs-split' && (
              <Button size="small" variant="outlined" startIcon={<ContentCutIcon />} onClick={() => setSplitKey(q.key)}>
                Split
              </Button>
            )}
            {q.status === 'failed' && (
              <Tooltip title="Try again">
                <IconButton size="small" onClick={() => setQueue((qs) => qs.map((x) => (x.key === q.key ? { ...x, status: 'waiting', error: undefined } : x)))}>
                  <ReplayIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            )}
            {(q.status === 'failed' || q.status === 'waiting' || q.status === 'needs-split') && (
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

      {splitKey && (() => {
        const q = queue.find((x) => x.key === splitKey);
        return q ? createPortal(
          <ImageSplitter file={q.file} index={0} returnImages={(files: File[]) => { void onSplit(files); }} close={() => setSplitKey(null)} />,
          document.body,
        ) : null;
      })()}

      {pages.length > 0 && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          {pages.length} page(s) {guest ? 'ready' : 'uploaded'} · {mb(totalBytes)}{!guest && ' incl. originals'}
        </Typography>
      )}
    </Box>
  );
}
