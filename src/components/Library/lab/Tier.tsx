// Tier chart of favorites: rows by the private rating, covers dragged between rows (pointer drag when
// dragCards is on, plain HTML5 drag otherwise, tap-then-row on phones). chartShare: a PNG of the
// chart (download / copy) and a mock of a public link.

import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, Stack, Switch, TextField, Tooltip, Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import IosShareIcon from '@mui/icons-material/IosShare';
import DownloadIcon from '@mui/icons-material/Download';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import type { Game } from '../../../pocketbase/pocketbase';
import { cfImage } from '../../../utils/cfImage';
import { useLib } from './flags';
import { Row, Scale, TIER_COLORS, levelLabel, levelOf } from './model';
import { useLibActions, useLibStore } from './store';
import { useDrag, useDragItem } from './drag';
import { gameHref } from './ui';
import { LAB_TEXT } from './labText';

const STAR_BG = ['#555', '#5f5a48', '#6b6346', '#7a6a3c', '#8d7530'];
const rowColor = (lv: number, scale: Scale) => (lv ? (scale === 'tiers' ? TIER_COLORS[lv - 1] : STAR_BG[lv - 1]) : '#3a3a3a');
export const coverUrl = (g: Game) => (g.image ? `/api/files/${g.collectionId || '5kxdvx071c10s2t'}/${g.id}/${g.image}` : '');

export function Cover({ g, w }: { g: Game; w: number }) {
  const orig = coverUrl(g);
  const [failed, setFailed] = useState('');
  const src = !orig || failed === orig ? orig : cfImage(orig, { width: w * 2, quality: 60 });
  return (
    <Box component="img" src={src || undefined} alt="" loading="lazy" draggable={false} onError={() => src !== orig && setFailed(orig)}
      sx={{ width: w, height: Math.round(w * 4 / 3), objectFit: 'cover', borderRadius: 1, bgcolor: '#333', display: 'block', flexShrink: 0 }} />
  );
}

function TierCover({ width, r, picked, onPick, html5 }: { width: number; r: Row; picked: boolean; onPick: () => void; html5: { drag: string | null; set: (id: string | null) => void } | null }) {
  const { dragging, props } = useDragItem(r.id);
  const native = html5 ? {
    draggable: true,
    onDragStart: (e: React.DragEvent) => { e.dataTransfer.setData('text/plain', r.id); html5.set(r.id); },
    onDragEnd: () => html5.set(null),
  } : props;
  return (
    <Tooltip title={r.g.title} arrow>
      <Box {...native} tabIndex={0} aria-label={r.g.title} aria-pressed={picked} role="button"
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(); } }} onClick={onPick}
        sx={{ cursor: 'grab', borderRadius: 1, outline: picked ? '3px solid #ffb300' : 'none', opacity: dragging || html5?.drag === r.id ? 0.35 : 1, touchAction: 'manipulation' }}>
        <Cover g={r.g} w={width} />
        {width >= 96 && <Typography noWrap sx={{ width, fontSize: 12, px: 0.25, mt: 0.25 }}>{r.g.title}</Typography>}
      </Box>
    </Tooltip>
  );
}

export function TierBoard({ width, rows, scale, title, noShare }: { width: number; rows: Row[]; scale: Scale; title: string; noShare?: boolean }) {
  const { on } = useLib();
  const A = useLibActions();
  const { over } = useDrag();
  const pointer = on('dragCards');
  const [h5, setH5] = useState<string | null>(null);
  const [h5over, setH5over] = useState<number | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [share, setShare] = useState(false);
  const put = (id: string, lv: number) => {
    if (!on('safeDrag') || levelOf(rows.find((r) => r.id === id)?.e.rating) !== lv) A.setRating(id, lv ? lv * 2 : undefined);
    setPicked(null);
  };
  const pickedRow = rows.find((r) => r.id === picked);
  const levels = [5, 4, 3, 2, 1, 0];
  const buckets: Row[][] = levels.map(() => []);
  rows.forEach((r) => buckets[levelOf(r.e.rating)].push(r));
  return (
    <Box>
      {on('chartShare') && !noShare && (
        <Stack direction="row" justifyContent="flex-end" sx={{ mb: 1 }}>
          <Button size="small" variant="contained" startIcon={<IosShareIcon />} onClick={() => setShare(true)} data-lab="chartShare" sx={{ textTransform: 'none' }}>Share chart</Button>
        </Stack>
      )}
      {levels.map((lv) => {
        const rs = buckets[lv];
        const hot = pointer ? over === `tier:${lv}` : h5over === lv;
        return (
          <Stack key={lv} direction="row" data-drop={pointer ? `tier:${lv}` : undefined}
            onDragOver={pointer ? undefined : (e) => { if (h5) { e.preventDefault(); setH5over(lv); } }}
            onDragLeave={pointer ? undefined : () => setH5over((o) => (o === lv ? null : o))}
            onDrop={pointer ? undefined : (e) => { e.preventDefault(); if (h5) put(h5, lv); setH5(null); setH5over(null); }}
            sx={{ mb: 0.5, minHeight: 88, bgcolor: hot ? 'rgba(255,179,0,.14)' : '#262626', borderRadius: 1, overflow: 'hidden', transition: 'background-color .12s' }}>
            <Box component="button" type="button" disabled={!pickedRow} onClick={() => pickedRow && put(pickedRow.id, lv)}
              sx={{
                width: { xs: 62, sm: 76 }, border: 0, flexShrink: 0, bgcolor: rowColor(lv, scale), color: lv && scale === 'tiers' ? '#222' : '#eee', display: 'grid', placeItems: 'center',
                fontWeight: 800, fontSize: scale === 'tiers' && lv ? 30 : 13, textAlign: 'center', cursor: picked ? 'pointer' : 'default', px: 0.5,
                outline: picked ? '2px dashed rgba(255,255,255,.5)' : 'none', outlineOffset: -4,
              }}>
              <span>{levelLabel(lv, scale)}<Box component="span" sx={{ display: 'block', opacity: 0.75, fontSize: 12 }}>{rs.length}</Box></span>
            </Box>
            <Stack onClick={(e) => { if (pickedRow && e.target === e.currentTarget) put(pickedRow.id, lv); }}
              direction="row" flexWrap="wrap" useFlexGap spacing={0.75} sx={{ p: 0.75, flex: 1, alignContent: 'flex-start' }}>
              {rs.map((r) => (
                <TierCover width={width} key={r.id} r={r} picked={picked === r.id} onPick={() => setPicked((p) => (p === r.id ? null : r.id))}
                  html5={pointer ? null : { drag: h5, set: (id) => { setH5(id); if (!id) setH5over(null); } }} />
              ))}
            </Stack>
          </Stack>
        );
      })}
      {pickedRow && (
        <Stack direction="row" alignItems="center" spacing={1} sx={{ position: 'sticky', bottom: 8, zIndex: 5, mx: 'auto', maxWidth: 560, flexWrap: 'wrap', mt: 1, p: 1, bgcolor: '#333', borderRadius: 1, boxShadow: 6 }}>
          <Typography sx={{ flex: 1, fontSize: 13, overflowWrap: 'anywhere' }}>Tap a row to move <b>{pickedRow.g.title}</b></Typography>
          <Button size="small" component={RouterLink} to={gameHref(pickedRow.g)} target="_blank">Open</Button>
          <IconButton size="small" onClick={() => setPicked(null)} aria-label="Close selection"><CloseIcon fontSize="small" /></IconButton>
        </Stack>
      )}
      <Typography sx={{ fontSize: 11, color: 'text.disabled', mt: 1 }}>
        {pointer ? 'Drag covers between rows (on a phone: hold, then drag), or tap a cover and then a row.' : 'Drag covers between rows. On a phone: tap a cover, then tap a row.'}
      </Typography>
      {share && <ShareDialog rows={rows} scale={scale} title={title} onClose={() => setShare(false)} />}
    </Box>
  );
}

function loadImg(src: string): Promise<HTMLImageElement | null> {
  return new Promise((res) => {
    if (!src) { res(null); return; }
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = src;
  });
}

async function cover(g: Game): Promise<HTMLImageElement | null> {
  const orig = coverUrl(g);
  return (await loadImg(cfImage(orig, { width: 160, quality: 70 }))) ?? loadImg(orig);
}

// The chart as a PNG: title, one band per tier with its covers, the site's name at the bottom.
export async function chartPng(rows: Row[], scale: Scale, title: string): Promise<Blob | null> {
  const W = 1200; const label = 110; const cw = 78; const ch = 104; const gap = 6; const top = 64; const foot = 34;
  const perRow = Math.floor((W - label - gap * 2) / (cw + gap));
  const levels = [5, 4, 3, 2, 1].map((lv) => ({ lv, rs: rows.filter((r) => levelOf(r.e.rating) === lv) })).filter((x) => x.rs.length);
  const bandH = (n: number) => Math.max(1, Math.ceil(n / perRow)) * (ch + gap) + gap;
  const H = top + levels.reduce((s, x) => s + bandH(x.rs.length) + 4, 0) + foot;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  if (!x) return null;
  const imgs = new Map((await Promise.all(levels.flatMap((l) => l.rs).map(async (r) => [r.id, await cover(r.g)] as const))));
  x.fillStyle = '#1b1b1b'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#fff'; x.font = 'bold 30px sans-serif'; x.textBaseline = 'middle'; x.fillText(title, 16, top / 2);
  let y = top;
  for (const { lv, rs } of levels) {
    const h = bandH(rs.length);
    x.fillStyle = '#262626'; x.fillRect(0, y, W, h);
    x.fillStyle = rowColor(lv, scale); x.fillRect(0, y, label, h);
    x.fillStyle = scale === 'tiers' ? '#222' : '#eee'; x.textAlign = 'center';
    x.font = scale === 'tiers' ? 'bold 44px sans-serif' : 'bold 22px sans-serif';
    x.fillText(levelLabel(lv, scale), label / 2, y + h / 2);
    x.textAlign = 'left';
    rs.forEach((r, i) => {
      const cx = label + gap + (i % perRow) * (cw + gap);
      const cy = y + gap + Math.floor(i / perRow) * (ch + gap);
      const im = imgs.get(r.id);
      if (im) {
        const k = Math.max(cw / im.naturalWidth, ch / im.naturalHeight);
        const sw = cw / k; const sh = ch / k;
        x.drawImage(im, (im.naturalWidth - sw) / 2, (im.naturalHeight - sh) / 2, sw, sh, cx, cy, cw, ch);
      } else {
        x.fillStyle = '#444'; x.fillRect(cx, cy, cw, ch);
        x.fillStyle = '#ddd'; x.font = '11px sans-serif'; x.fillText(r.g.title.slice(0, 12), cx + 4, cy + 14);
      }
    });
    y += h + 4;
  }
  x.fillStyle = '#888'; x.font = '14px sans-serif'; x.fillText('cyoa.cafe', 16, H - foot / 2);
  return new Promise((res) => c.toBlob((b) => res(b), 'image/png'));
}

export function ShareDialog({ rows, scale, title, onClose }: { rows: Row[]; scale: Scale; title: string; onClose: () => void }) {
  const { on } = useLib();
  const { lab } = useLibStore();
  const [pub, setPub] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [name, setName] = useState(title);
  const rated = rows.filter((r) => r.e.rating).length;
  const make = async (copy: boolean) => {
    setBusy(true); setMsg('');
    try {
      const b = await chartPng(rows, scale, name);
      if (!b) throw new Error('canvas');
      if (copy) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]);
        setMsg('Copied – paste it into Discord or a Reddit post.');
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(b);
        a.download = 'cyoa-tier-list.png';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        setMsg('Saved.');
      }
    } catch (e) {
      setMsg(`Could not make the picture (${String((e as Error)?.message ?? e)}).`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ pb: 1 }}>Share your chart</DialogTitle>
      <DialogContent>
        <TextField fullWidth size="small" label="Title" value={name} onChange={(e) => setName(e.target.value.slice(0, 60))} sx={{ mt: 0.5, mb: 2 }} />
        <Typography sx={{ fontSize: 13, color: 'text.secondary', mb: 1 }}>{rated} rated games. Unrated ones stay out; your notes are never shared.</Typography>
        <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
          <Button variant="contained" startIcon={<DownloadIcon />} disabled={busy || (on('safeShare') && !rated)} onClick={() => make(false)} sx={{ textTransform: 'none' }}>Save picture</Button>
          <Button variant="outlined" startIcon={<ContentCopyIcon />} disabled={busy || (on('safeShare') && !rated)} onClick={() => make(true)} sx={{ textTransform: 'none' }}>Copy picture</Button>
        </Stack>
        {msg && <Alert severity={msg.startsWith('Could') ? 'error' : 'success'} sx={{ mb: 2, py: 0 }}>{msg}</Alert>}
        {lab && <FormControlLabel control={<Switch checked={pub} onChange={(e) => setPub(e.target.checked)} />}
          label={<Box><Typography sx={{ fontSize: 14 }}>Public link</Typography><Typography sx={{ fontSize: 11, color: 'text.secondary' }}>Anyone with the link sees the chart (titles and covers, no notes). Turn off any time.</Typography></Box>}
          sx={{ alignItems: 'flex-start', '& .MuiSwitch-root': { mt: -0.5 } }} />}
        {lab && pub && <TextField fullWidth size="small" value="https://cyoa.cafe/chart/k3v9x2" slotProps={{ htmlInput: { readOnly: true } }} sx={{ mt: 1 }} helperText={LAB_TEXT.publicMock} />}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}
