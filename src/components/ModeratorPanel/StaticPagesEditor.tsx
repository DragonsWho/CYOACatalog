// Page editor for static (image) games in the review queue. Works ONLY on the 480px previews
// (cyoa_pages_preview) — full pages are heavy and many. The one exception is the cover cropper,
// which loads a single full page on explicit request and encodes the cover in the browser.
// Backend: review_workbench.go (/api/review/{id}/pages|file|cover|split).
//
// mode="review": reorder / remove / cover apply immediately; cuts send the game to rework.
// mode="split":  awaiting_split item — only cuts; the pipeline applies them (`pipeline.py splits`).

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  IconButton, Slider, TextField, Typography, useMediaQuery,
} from '@mui/material';
import { authedFetch, pb } from '../../pocketbase/pocketbase';
import { makeBlurPlaceholder } from '../../utils/blurPlaceholder';

const WEBP_MAX_H = 16383;
const COVER_W = 600;
const COVER_RATIO = 3 / 4;

interface RwPage { name: string; preview: string; src: string; w: number; h: number; }
interface RwPagesResp {
  state: string; cover: string; pages: RwPage[];
  split_plan: Record<string, number[]>;
}

type Plan = Record<string, number[]>;

// Part heights of a page after its cuts.
function segments(h: number, cuts: number[]): number[] {
  const b = [0, ...cuts, h];
  return b.slice(1).map((v, i) => v - b[i]);
}

const samePlan = (a: Plan, b: Plan) => {
  const ka = Object.keys(a).filter((k) => a[k].length);
  const kb = Object.keys(b).filter((k) => b[k]?.length);
  return ka.length === kb.length && ka.every((k) => (b[k] || []).join(',') === a[k].join(','));
};

// Object URLs of fetched previews, shared by all cards for the page's lifetime (a few MB at most).
const blobCache = new Map<string, Promise<string>>();

function fetchFile(id: string, name: string): Promise<string> {
  return authedFetch(`/api/review/${id}/file/${encodeURIComponent(name)}`, { method: 'GET' })
    .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.blob(); })
    .then((b) => URL.createObjectURL(b));
}

function fileUrl(id: string, name: string): Promise<string> {
  const key = `${id}/${name}`;
  let p = blobCache.get(key);
  if (!p) {
    p = fetchFile(id, name);
    p.catch(() => blobCache.delete(key));
    blobCache.set(key, p);
  }
  return p;
}

// Lazy: fetches when scrolled near the viewport.
function useLazyFile(id: string, name: string, eager = false) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [visible, setVisible] = useState(eager);
  useEffect(() => {
    if (visible || !ref.current) return;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { setVisible(true); io.disconnect(); }
    }, { rootMargin: '300px' });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [visible]);
  useEffect(() => {
    if (!visible || !name) return;
    let live = true;
    fileUrl(id, name).then((u) => { if (live) setUrl(u); }).catch(() => {});
    return () => { live = false; };
  }, [visible, id, name]);
  return { ref, url };
}

function Thumb({ id, page, index, removed, cutsList, onOpen, onMove, canMove }: {
  id: string; page: RwPage; index: number; removed: boolean; cutsList: number[];
  onOpen: () => void; onMove: (d: -1 | 1) => void; canMove: boolean;
}) {
  const { ref, url } = useLazyFile(id, page.preview);
  const tall = page.h > WEBP_MAX_H;
  // Orange = still needs a cut; green = every part already fits.
  const ready = tall && cutsList.length > 0 && segments(page.h, cutsList).every((s) => s <= WEBP_MAX_H);
  const cuts = cutsList.length;
  return (
    <Box ref={ref} sx={{ position: 'relative', width: { xs: 'calc(33.3% - 6px)', sm: 118 }, opacity: removed ? 0.35 : 1 }}>
      <Box
        onClick={onOpen}
        sx={{
          height: 160, borderRadius: 1, overflow: 'hidden', cursor: 'pointer', bgcolor: '#1c1c1c',
          border: '2px solid', borderColor: ready ? 'success.main' : tall ? 'warning.main' : '#555',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}
      >
        {url
          ? <Box component="img" src={url} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top' }} />
          : <CircularProgress size={16} />}
      </Box>
      <Box sx={{ position: 'absolute', top: 4, left: 4, px: 0.5, borderRadius: 0.5, bgcolor: 'rgba(0,0,0,.75)', fontSize: 12 }}>
        {index + 1}{removed ? ' ✕' : ''}{cuts ? ` ✂${cuts}` : ''}
      </Box>
      {tall && (
        <Box sx={{
          position: 'absolute', top: 4, right: 4, px: 0.5, borderRadius: 0.5, fontSize: 11, color: '#000',
          bgcolor: ready ? 'success.main' : 'warning.main',
        }}>
          {ready ? '✓ ready' : 'tall'}
        </Box>
      )}
      {canMove && (
        <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
          <IconButton size="small" aria-label="Move earlier" onClick={() => onMove(-1)}>◀</IconButton>
          <IconButton size="small" aria-label="Move later" onClick={() => onMove(1)}>▶</IconButton>
        </Box>
      )}
    </Box>
  );
}

// Preview with cut lines. Tap/click adds a cut; tap a line's × removes it. Y is kept in SOURCE
// pixels (the pipeline cuts the original), converted through the preview's natural height.
function CutView({ id, page, cuts, onCuts, editing }: {
  id: string; page: RwPage; cuts: number[]; onCuts: (c: number[]) => void; editing: boolean;
}) {
  const { ref, url } = useLazyFile(id, page.preview, true);
  const img = useRef<HTMLImageElement | null>(null);
  const [loaded, setLoaded] = useState(false);

  const add = (e: React.MouseEvent) => {
    if (!editing || !img.current || !page.h) return;
    const r = img.current.getBoundingClientRect();
    const y = Math.round(((e.clientY - r.top) / r.height) * page.h);
    if (y > 0 && y < page.h) onCuts([...cuts, y].sort((a, b) => a - b));
  };
  const bounds = [0, ...cuts, page.h];
  const segs = segments(page.h, cuts);

  return (
    <Box ref={ref} sx={{ position: 'relative', display: 'inline-block', maxWidth: '100%' }}>
      {!url && <CircularProgress size={20} />}
      {url && (
        <Box
          component="img"
          ref={img}
          src={url}
          alt=""
          onLoad={() => setLoaded(true)}
          onClick={add}
          sx={{ display: 'block', maxWidth: '100%', cursor: editing ? 'crosshair' : 'default' }}
        />
      )}
      {url && loaded && cuts.map((y, i) => (
        <Box key={y} sx={{ position: 'absolute', left: 0, right: 0, top: `${(y / page.h) * 100}%`, borderTop: '2px solid #ff1744' }}>
          <Box
            onClick={(ev) => { ev.stopPropagation(); if (editing) onCuts(cuts.filter((_, j) => j !== i)); }}
            sx={{
              position: 'absolute', right: 0, top: -12, px: 0.75, bgcolor: '#ff1744', color: '#fff',
              fontSize: 12, borderRadius: 0.5, cursor: editing ? 'pointer' : 'default',
            }}
          >
            ✂ {editing ? '×' : ''}
          </Box>
        </Box>
      ))}
      {url && loaded && segs.map((s, i) => (
        <Box key={i} sx={{
          position: 'absolute', left: 4, top: `calc(${(bounds[i] / page.h) * 100}% + 4px)`, fontSize: 11,
          bgcolor: 'rgba(0,0,0,.75)', px: 0.5, borderRadius: 0.5, pointerEvents: 'none',
          color: s > WEBP_MAX_H ? '#ff5252' : '#b9f6ca',
        }}>
          part {i + 1}: {s}px{s > WEBP_MAX_H ? ' — cut again' : ''}
        </Box>
      ))}
    </Box>
  );
}

// Cover from one FULL page: draggable 3:4 frame, encoded to 600px WebP in the browser.
function CoverCropper({ id, page, onClose, onSaved }: {
  id: string; page: RwPage; onClose: () => void; onSaved: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [widthPct, setWidthPct] = useState(100);
  const [pos, setPos] = useState({ x: 0, y: 0 }); // frame top-left, display px
  const [disp, setDisp] = useState({ w: 0, h: 0 });
  const img = useRef<HTMLImageElement | null>(null);
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

  // Full page: fetched once for this dialog and released on close (not kept in the preview cache).
  useEffect(() => {
    let live = true;
    let own: string | null = null;
    fetchFile(id, page.name).then((u) => {
      own = u;
      if (live) setUrl(u); else URL.revokeObjectURL(u);
    }).catch(() => setErr('Failed to load the page'));
    return () => { live = false; if (own) URL.revokeObjectURL(own); };
  }, [id, page.name]);

  const fw = (disp.w * widthPct) / 100;
  const fh = Math.min(fw / COVER_RATIO, disp.h);
  const clamp = (x: number, y: number) => ({
    x: Math.max(0, Math.min(x, disp.w - fw)),
    y: Math.max(0, Math.min(y, disp.h - fh)),
  });
  useEffect(() => { setPos((p) => clamp(p.x, p.y)); }, [widthPct, disp.w, disp.h]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    const im = img.current;
    if (!im) return;
    setBusy(true);
    setErr('');
    try {
      const k = im.naturalWidth / disp.w;
      const sw = fw * k;
      const sh = fh * k;
      const outW = Math.min(COVER_W, Math.round(sw));
      const outH = Math.round(outW * (sh / sw));
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no canvas');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(im, pos.x * k, pos.y * k, sw, sh, 0, 0, outW, outH);
      const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, 'image/webp', 0.8));
      if (!blob) throw new Error('encode failed');
      const fd = new FormData();
      fd.append('image', blob, 'cover.webp');
      fd.append('page', page.src || page.name);
      const b64 = await makeBlurPlaceholder(blob);
      if (b64) fd.append('image_base64', b64);
      const res = await authedFetch(`/api/review/${id}/cover`, { method: 'POST', body: fd });
      if (!res.ok) throw new Error(String(res.status));
      onSaved();
    } catch (e) {
      setErr(`Cover save failed (${String(e)})`);
    } finally {
      setBusy(false);
    }
  };

  const onDown = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d) setPos(clamp(d.px + e.clientX - d.x, d.py + e.clientY - d.y));
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Make cover from page</DialogTitle>
      <DialogContent>
        <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mb: 1 }}>
          Drag the frame. This loads the full page once.
        </Typography>
        {!url && !err && <CircularProgress size={20} />}
        {url && (
          <Box sx={{ position: 'relative', maxHeight: '60vh', overflowY: 'auto' }}>
            <Box sx={{ position: 'relative' }}>
              <Box
                component="img"
                ref={img}
                src={url}
                alt=""
                onLoad={(e) => {
                  const r = (e.target as HTMLImageElement).getBoundingClientRect();
                  setDisp({ w: r.width, h: r.height });
                }}
                sx={{ display: 'block', width: '100%' }}
              />
              {disp.w > 0 && (
                <Box
                  onPointerDown={onDown}
                  onPointerMove={onMove}
                  onPointerUp={() => { drag.current = null; }}
                  sx={{
                    position: 'absolute', left: pos.x, top: pos.y, width: fw, height: fh,
                    border: '2px solid #00e676', boxShadow: '0 0 0 9999px rgba(0,0,0,.45)',
                    cursor: 'move', touchAction: 'none',
                  }}
                />
              )}
            </Box>
          </Box>
        )}
        <Box sx={{ px: 1, mt: 1 }}>
          <Typography variant="caption">Frame width {widthPct}%</Typography>
          <Slider size="small" min={30} max={100} value={widthPct} onChange={(_, v) => setWidthPct(v as number)} />
        </Box>
        {err && <Alert severity="error">{err}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!url || busy || !disp.w} onClick={save}>
          {busy ? <CircularProgress size={16} /> : 'Save cover'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default function StaticPagesEditor({ id, mode, onCoverChanged, onLeftQueue, onSplitSent, onToast }: {
  id: string;
  mode: 'review' | 'split';
  onCoverChanged?: () => void;
  onSplitSent?: () => void;           // split mode: cuts stored — parent refreshes its chips
  onLeftQueue?: () => void;           // item went to rework — drop it from the list
  onToast: (msg: string, sev: 'success' | 'error') => void;
}) {
  const [data, setData] = useState<RwPagesResp | null>(null);
  const [order, setOrder] = useState<number[]>([]);
  const [removed, setRemoved] = useState<Set<number>>(new Set());
  const [plan, setPlan] = useState<Plan>({});
  const [sentPlan, setSentPlan] = useState<Plan>({}); // what the server already holds
  const [viewer, setViewer] = useState<number | null>(null);
  const [cutEdit, setCutEdit] = useState(false);
  const [cover, setCover] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [splitNote, setSplitNote] = useState('');
  const fullScreen = useMediaQuery('(max-width:600px)');

  const load = async () => {
    try {
      const res: RwPagesResp = await pb.send(`/api/review/${id}/pages`, { method: 'GET' });
      setData(res);
      setOrder(res.pages.map((_, i) => i));
      setRemoved(new Set());
      setPlan(res.split_plan || {});
      setSentPlan(res.split_plan || {});
    } catch {
      onToast('Failed to load pages', 'error');
    }
  };
  useEffect(() => { load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const pages = data?.pages ?? [];
  const dirty = useMemo(
    () => removed.size > 0 || order.some((v, i) => v !== i),
    [order, removed],
  );
  const cutsTotal = Object.values(plan).reduce((s, c) => s + c.length, 0);
  const sentTotal = Object.values(sentPlan).reduce((s, c) => s + c.length, 0);
  const planSent = sentTotal > 0 && samePlan(plan, sentPlan);
  const tallLeft = pages.filter((p) => p.h > WEBP_MAX_H)
    .filter((p) => segments(p.h, plan[p.src] || []).some((v) => v > WEBP_MAX_H)).length;
  const noPreviews = data && pages.some((p) => !p.preview);

  const move = (pos: number, d: -1 | 1) => {
    const j = pos + d;
    if (j < 0 || j >= order.length) return;
    const next = [...order];
    [next[pos], next[j]] = [next[j], next[pos]];
    setOrder(next);
  };

  const savePages = async () => {
    const names = order.filter((i) => !removed.has(i)).map((i) => pages[i].name);
    if (!names.length) { onToast('At least one page must stay', 'error'); return; }
    setBusy(true);
    try {
      await pb.send(`/api/review/${id}/pages`, { method: 'POST', body: { order: names } });
      onToast('Pages saved', 'success');
      await load();
    } catch {
      onToast('Saving pages failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const sendCuts = async () => {
    const msg = mode === 'review'
      ? 'Send the cuts to the pipeline? The game leaves the queue and comes back re-cut.'
      : 'Send the cuts to the pipeline?';
    if (!window.confirm(msg)) return;
    setBusy(true);
    try {
      await pb.send(`/api/review/${id}/split`, { method: 'POST', body: { plan, note: splitNote } });
      onToast('Cuts sent — the pipeline applies them on its next run', 'success');
      if (mode === 'review') onLeftQueue?.();
      else { await load(); onSplitSent?.(); }
    } catch {
      onToast('Sending cuts failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <Box sx={{ py: 2 }}><CircularProgress size={20} /></Box>;
  if (!pages.length) return <Typography variant="body2" sx={{ color: '#888' }}>No pages staged.</Typography>;

  const vp = viewer !== null ? pages[order[viewer]] : null;

  return (
    <Box sx={{ my: 1.5 }}>
      {noPreviews && (
        <Alert severity="info" sx={{ mb: 1 }}>
          Some pages have no preview yet — they show after the pipeline re-stages the game.
        </Alert>
      )}
      {mode === 'split' && planSent && (
        <Alert severity="success" sx={{ mb: 1 }}>
          ✓ {sentTotal} cut(s) sent to the pipeline. It re-cuts the game on its next run (a few times a day)
          and the game comes back to the review queue. You can still change the cuts and send again.
        </Alert>
      )}
      {mode === 'split' && tallLeft > 0 && (
        <Alert severity="warning" sx={{ mb: 1 }}>
          {tallLeft} page(s) are taller than {WEBP_MAX_H}px. Open each orange page and cut it between cards.
        </Alert>
      )}
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
        {order.map((pi, pos) => (
          <Thumb
            key={pages[pi].preview || pages[pi].name || pi}
            id={id}
            page={pages[pi]}
            index={pos}
            removed={removed.has(pi)}
            cutsList={plan[pages[pi].src] || []}
            canMove={mode === 'review'}
            onMove={(d) => move(pos, d)}
            onOpen={() => { setViewer(pos); setCutEdit(false); }}
          />
        ))}
      </Box>

      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 1, alignItems: 'center' }}>
        {mode === 'review' && dirty && (
          <>
            <Button size="small" variant="contained" disabled={busy} onClick={savePages}>
              Save pages{removed.size ? ` (${removed.size} removed)` : ''}
            </Button>
            <Button size="small" disabled={busy} onClick={() => { setOrder(pages.map((_, i) => i)); setRemoved(new Set()); }}>
              Reset
            </Button>
          </>
        )}
        {cutsTotal > 0 && !planSent && (
          <>
            <TextField
              size="small"
              placeholder="Note for the cut (optional)"
              value={splitNote}
              onChange={(e) => setSplitNote(e.target.value)}
              sx={{ minWidth: 200, flex: 1 }}
            />
            <Button size="small" variant="contained" color="warning" disabled={busy || dirty} onClick={sendCuts}>
              ✂ {sentTotal ? 'Resend' : 'Send'} {cutsTotal} cut(s) to pipeline
            </Button>
          </>
        )}
      </Box>

      {vp && viewer !== null && (
        <Dialog open onClose={() => setViewer(null)} fullScreen={fullScreen} maxWidth="md" fullWidth>
          <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            Page {viewer + 1} / {order.length}
            <Typography variant="caption" sx={{ color: 'text.secondary' }}>
              {vp.w && vp.h ? `${vp.w}×${vp.h}px` : ''}{vp.src ? ` · ${vp.src}` : ''}
            </Typography>
            {vp.h > WEBP_MAX_H || (plan[vp.src] || []).length ? (
              <Box sx={{ width: '100%', display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                {segments(vp.h, plan[vp.src] || []).map((s, i) => (
                  <Box key={i} sx={{
                    fontSize: 12, px: 0.75, borderRadius: 0.5, color: '#000',
                    bgcolor: s > WEBP_MAX_H ? 'error.main' : 'success.main',
                  }}>
                    {i + 1}: {s}px{s > WEBP_MAX_H ? ' ✂ cut again' : ' ✓'}
                  </Box>
                ))}
              </Box>
            ) : null}
          </DialogTitle>
          <DialogContent sx={{ textAlign: 'center' }}>
            {cutEdit && (
              <Alert severity="info" sx={{ mb: 1, textAlign: 'left' }}>
                Tap between cards to add a cut. Tap ✂× to remove one.
              </Alert>
            )}
            <CutView
              id={id}
              page={vp}
              cuts={plan[vp.src] || []}
              editing={cutEdit}
              onCuts={(c) => setPlan((p) => {
                const next = { ...p };
                if (c.length) next[vp.src] = c; else delete next[vp.src];
                return next;
              })}
            />
          </DialogContent>
          <DialogActions sx={{ flexWrap: 'wrap', gap: 0.5 }}>
            {mode === 'review' && (
              <>
                <Button size="small" disabled={viewer === 0} onClick={() => { move(viewer, -1); setViewer(viewer - 1); }}>◀ Earlier</Button>
                <Button size="small" disabled={viewer === order.length - 1} onClick={() => { move(viewer, 1); setViewer(viewer + 1); }}>Later ▶</Button>
                <Button
                  size="small"
                  color={removed.has(order[viewer]) ? 'inherit' : 'error'}
                  onClick={() => setRemoved((s) => {
                    const n = new Set(s);
                    const k = order[viewer];
                    if (n.has(k)) n.delete(k); else n.add(k);
                    return n;
                  })}
                >
                  {removed.has(order[viewer]) ? 'Restore' : 'Remove'}
                </Button>
                <Button size="small" disabled={!vp.name || dirty} onClick={() => setCover(order[viewer])}>
                  ★ Make cover
                </Button>
              </>
            )}
            {vp.src && (
              <Button size="small" color="warning" onClick={() => setCutEdit((v) => !v)}>
                {cutEdit ? 'Done cutting' : '✂ Cut'}
              </Button>
            )}
            <Button size="small" disabled={viewer === 0} onClick={() => setViewer(viewer - 1)}>‹</Button>
            <Button size="small" disabled={viewer === order.length - 1} onClick={() => setViewer(viewer + 1)}>›</Button>
            <Button size="small" onClick={() => setViewer(null)}>Close</Button>
          </DialogActions>
        </Dialog>
      )}

      {cover !== null && (
        <CoverCropper
          id={id}
          page={pages[cover]}
          onClose={() => setCover(null)}
          onSaved={() => { setCover(null); onToast('Cover saved', 'success'); onCoverChanged?.(); }}
        />
      )}
    </Box>
  );
}
