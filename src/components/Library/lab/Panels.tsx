// Folders and "My notes" of the favorites: one floating window in the notebook's look (PC), a bottom sheet
// (phones). Folder rows and the notes are drop targets for a dragged card.

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Drawer, IconButton, Menu, MenuItem, Popover,
  Stack, TextField, Tooltip, Typography, alpha, useTheme } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import CloseIcon from '@mui/icons-material/Close';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import RemoveIcon from '@mui/icons-material/Remove';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import UpdateIcon from '@mui/icons-material/Update';
import type { Game } from '../../../pocketbase/pocketbase';
import { useLibActions, useLibStore } from './store';
import { useLib } from './flags';
import { useDrag } from './drag';
import { useVisibleArea } from '../../Translate/viewport';
import Desk from './Desk';
import { ColorPicker } from './ColorPicker';
import { WANT } from './ui';

function readLS<T>(k: string, def: T): T {
  try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : def; } catch { return def; }
}
function writeLS(k: string, v: unknown) {
  try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage off */ }
}

// Automatic folders (made by the site, not by you) listed above your own: "Waiting for updates" (waitFolder – the
// bell; takes dropped cards, explains itself in a tooltip) and "Updated since my build" (noShelfTools). No menu.
export interface AutoFolderDef {
  key: string; label: string; count: number; active: boolean; toggle: () => void;
  icon?: typeof UpdateIcon; color?: string; tip?: React.ReactNode; drop?: string;
}
export const AutoFolders = createContext<AutoFolderDef[]>([]);

const autoColor = '#91d7a2';

// An automatic folder's explainer: a tooltip on hover, and on a long press on touch screens.
function AutoTip({ tip, children }: { tip?: React.ReactNode; children: React.ReactElement }) {
  if (!tip) return children;
  return (
    <Tooltip title={tip} arrow placement="right" enterDelay={250} enterNextDelay={250} enterTouchDelay={400} leaveTouchDelay={6000}
      slotProps={{ tooltip: { sx: { bgcolor: '#2b2b2b', border: '1px solid rgba(255,255,255,.12)', boxShadow: 6, p: 1.25 } }, arrow: { sx: { color: '#2b2b2b' } } }}>
      {children}
    </Tooltip>
  );
}

export function FolderList({ shelf, counts, onShelf, startAdding = false }: { shelf: string; counts: Map<string, number>; onShelf: (s: string) => void; startAdding?: boolean }) {
  const { st } = useLibStore();
  const A = useLibActions();
  const safe = useLib().on('safeFolders');
  const [deleting, setDeleting] = useState('');
  const folder = st.folders.find((f) => f.id === deleting);
  const { over, active } = useDrag();
  const theme = useTheme();
  const tint = (a: number) => alpha(theme.palette.primary.main, a);
  const [menu, setMenu] = useState<{ el: HTMLElement; id: string } | null>(null);
  const [paint, setPaint] = useState<{ el: HTMLElement; id: string } | null>(null);
  const palette = useLib().on('folderPalette');
  const [rename, setRename] = useState<{ id: string; name: string } | null>(null);
  const [adding, setAdding] = useState<string | null>(startAdding ? '' : null);
  const autos = useContext(AutoFolders);
  return (
    <Box data-lab="folders safeFolders" data-nb-nograb>
      {autos.map((a) => {
        const Icon = a.icon ?? UpdateIcon;
        const c = a.color ?? autoColor;
        return (
          <AutoTip key={a.key} tip={a.tip}>
            <Stack direction="row" alignItems="center" data-lab="noShelfTools sinceBuild waitFolder" onClick={a.toggle} data-drop={a.drop}
              title={a.tip ? undefined : 'Made automatically'}
              sx={{ px: 1.25, py: 0.6, mb: 0.5, borderRadius: '10px', cursor: 'pointer', fontSize: 14, fontStyle: 'italic', transition: 'all .12s',
                color: a.active ? 'text.primary' : 'text.secondary', fontWeight: a.active ? 600 : 400,
                bgcolor: a.drop && over === a.drop ? alpha(c, 0.3) : a.active ? alpha(c, 0.18) : tint(0.05), '&:hover': { bgcolor: tint(0.1) },
                outline: a.drop && active ? `1px dashed ${over === a.drop ? c : 'rgba(255,255,255,.18)'}` : 'none' }}>
              <Icon sx={{ fontSize: 15, color: c, mr: 1, ml: -0.25 }} />
              <Box sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.label}</Box>
              <Typography sx={{ fontSize: 12, color: 'text.disabled', ml: 1, mr: 3.25 }}>{a.count}</Typography>
            </Stack>
          </AutoTip>
        );
      })}
      {st.folders.map((f) => (rename?.id === f.id ? (
        <TextField key={f.id} autoFocus size="small" fullWidth value={rename.name} onChange={(e) => setRename({ id: f.id, name: e.target.value })}
          onBlur={() => { A.renameFolder(f.id, rename.name); setRename(null); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { A.renameFolder(f.id, rename.name); setRename(null); } if (e.key === 'Escape') setRename(null); }}
          sx={{ '& input': { fontSize: 14, py: 0.6 } }} />
      ) : (
        <Stack key={f.id} direction="row" alignItems="center" data-drop={`folder:${f.id}`} onClick={() => onShelf(`f:${f.id}`)}
          sx={{
            px: 1.25, py: 0.6, mb: 0.5, borderRadius: '10px', cursor: 'pointer', fontSize: 14, transition: 'all .12s',
            color: shelf === `f:${f.id}` ? 'text.primary' : 'text.secondary', fontWeight: shelf === `f:${f.id}` ? 600 : 400,
            bgcolor: over === `folder:${f.id}` ? `${f.color}40` : shelf === `f:${f.id}` ? tint(0.15) : tint(0.05),
            outline: active ? `1px dashed ${over === `folder:${f.id}` ? f.color : 'rgba(255,255,255,.18)'}` : 'none',
            '&:hover': { bgcolor: tint(0.1) }, '&:hover .fmenu, &:focus-within .fmenu': { opacity: 1 },
            ...(safe && { py: 0.25, pr: 0.4, '@media (hover: none)': { '& .fmenu': { opacity: 1 }, minHeight: 40 } }),
          }}>
          <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: f.color, mr: 1.25, flexShrink: 0 }} />
          <Box component="button" type="button" aria-pressed={shelf === `f:${f.id}`} title={f.name}
            sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>{f.name}</Box>
          <Typography sx={{ fontSize: 12, color: 'text.disabled', ml: 1 }}>{counts.get(`f:${f.id}`) ?? 0}</Typography>
          <IconButton className="fmenu" size="small" aria-label={`Manage ${f.name}`} sx={{ p: safe ? 0.625 : 0.1, ml: 0.5, opacity: safe ? 0.65 : 0 }} onClick={(e) => { e.stopPropagation(); setMenu({ el: e.currentTarget, id: f.id }); }}>
            <MoreHorizIcon sx={{ fontSize: 16 }} />
          </IconButton>
        </Stack>
      )))}
      {adding === null ? (
        <Stack component="button" type="button" direction="row" alignItems="center" onClick={() => setAdding('')} sx={{ width: '100%', px: 1.25, py: 0.6, borderRadius: '10px', color: 'text.secondary', cursor: 'pointer', fontSize: 14, '&:hover': { color: 'text.primary', bgcolor: tint(0.05) } }}>
          <AddIcon sx={{ fontSize: 16, mr: 1 }} /> New folder
        </Stack>
      ) : (
        <TextField autoFocus size="small" fullWidth placeholder="Folder name" value={adding} onChange={(e) => setAdding(e.target.value)}
          onBlur={() => { if (adding.trim()) A.addFolder(adding); setAdding(null); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { if (adding.trim()) A.addFolder(adding); setAdding(null); } if (e.key === 'Escape') setAdding(null); }}
          sx={{ '& input': { fontSize: 14, py: 0.6 } }} />
      )}
      <Menu anchorEl={menu?.el} open={!!menu} onClose={() => setMenu(null)}>
        <MenuItem dense onClick={() => { const f = st.folders.find((x) => x.id === menu!.id); if (f) setRename({ id: f.id, name: f.name }); setMenu(null); }}>Rename</MenuItem>
        <MenuItem dense onClick={() => { if (palette) { setPaint(menu); setMenu(null); } else A.recolorFolder(menu!.id); }}>Change colour{palette ? '…' : ''}</MenuItem>
        <MenuItem dense onClick={() => { if (safe) setDeleting(menu!.id); else A.deleteFolder(menu!.id); setMenu(null); }}
          sx={{ color: 'error.light' }}>{safe ? 'Delete folder…' : 'Delete folder (games stay)'}</MenuItem>
      </Menu>
      {paint && (
        <Popover open anchorEl={paint.el} onClose={() => setPaint(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
          transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
          <ColorPicker value={st.folders.find((f) => f.id === paint.id)?.color ?? '#81c784'} onChange={(c) => A.setFolderColor(paint.id, c)} />
        </Popover>
      )}
      {folder && <Dialog open onClose={() => setDeleting('')} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ overflowWrap: 'anywhere' }}>Delete “{folder.name}”?</DialogTitle>
        <DialogContent>
          Games in this folder: {counts.get(`f:${folder.id}`) ?? 0}. Other labels, likes, notes and builds stay.
          Games saved only in this folder will leave the shelf.
        </DialogContent>
        <DialogActions>
          <Button color="inherit" onClick={() => setDeleting('')}>Cancel</Button>
          <Button color="error" onClick={() => { A.deleteFolder(folder.id); setDeleting(''); }}>Delete folder</Button>
        </DialogActions>
      </Dialog>}
    </Box>
  );
}

// winFit, a short window: the folders as one row of chips (pick, drop a card on; manage them in a taller window).
// touch: finger-sized, for the phone's sheet; onManage: the sheet shows the list itself instead of a dialog.
function FolderChips({ shelf, counts, onShelf, touch, onManage }: { shelf: string; counts: Map<string, number>; onShelf: (s: string) => void;
  touch?: boolean; onManage?: (add: boolean) => void }) {
  const { st } = useLibStore();
  const A = useLibActions();
  const safe = useLib().on('safeFolders');
  const [manage, setManage] = useState(false);
  const autos = useContext(AutoFolders);
  const { over, active } = useDrag();
  const theme = useTheme();
  const tint = (a: number) => alpha(theme.palette.primary.main, a);
  return (
    <Stack direction="row" spacing={touch ? 0.75 : 0.5} data-lab="folders winFit" sx={{ flexShrink: 0, overflowX: 'auto', scrollbarWidth: 'none', cursor: 'auto', pb: 0.25,
      ...(touch && { '&&& > button': { minHeight: 38, minWidth: 38, px: 1.5, fontSize: 14, borderRadius: '10px' } }) }}>
      {safe && <Tooltip title="Manage folders">
        <IconButton size="small" data-lab="safeFolders" aria-label="Manage folders" onClick={() => (onManage ? onManage(false) : setManage(true))}
          sx={{ position: 'sticky', left: 0, zIndex: 1, bgcolor: touch ? DARK.head : 'background.paper', '&:hover': { bgcolor: '#444' } }}>
          <FolderOutlinedIcon sx={{ fontSize: 17 }} />
        </IconButton>
      </Tooltip>}
      {autos.map((a) => {
        const Icon = a.icon ?? UpdateIcon;
        const c = a.color ?? autoColor;
        return (
          <AutoTip key={a.key} tip={a.tip}>
            <Stack component="button" type="button" direction="row" alignItems="center" onClick={a.toggle} data-drop={a.drop}
              title={a.tip ? undefined : `${a.count} games · made automatically`}
              sx={{ px: 1, py: 0.35, borderRadius: '8px', cursor: 'pointer', fontSize: 13, whiteSpace: 'nowrap', flexShrink: 0, fontStyle: 'italic',
                color: a.active ? 'text.primary' : 'text.secondary', fontWeight: a.active ? 600 : 400,
                bgcolor: a.drop && over === a.drop ? alpha(c, 0.3) : a.active ? alpha(c, 0.18) : tint(0.05), '&:hover': { bgcolor: tint(0.1) },
                outline: a.drop && active ? `1px dashed ${over === a.drop ? c : 'rgba(255,255,255,.18)'}` : 'none' }}>
              <Icon sx={{ fontSize: 14, color: c, mr: 0.5 }} />{a.label}
            </Stack>
          </AutoTip>
        );
      })}
      {st.folders.map((f) => (
        <Stack key={f.id} component="button" type="button" direction="row" alignItems="center" data-drop={`folder:${f.id}`} onClick={() => onShelf(`f:${f.id}`)} title={`${counts.get(`f:${f.id}`) ?? 0} games`}
          sx={{
            px: 1, py: 0.35, borderRadius: '8px', cursor: 'pointer', fontSize: 13, whiteSpace: 'nowrap', flexShrink: 0,
            color: shelf === `f:${f.id}` ? 'text.primary' : 'text.secondary', fontWeight: shelf === `f:${f.id}` ? 600 : 400,
            bgcolor: over === `folder:${f.id}` ? `${f.color}40` : shelf === `f:${f.id}` ? tint(0.15) : tint(0.05),
            outline: active ? `1px dashed ${over === `folder:${f.id}` ? f.color : 'rgba(255,255,255,.18)'}` : 'none',
            '&:hover': { bgcolor: tint(0.1) },
          }}>
          <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: f.color, mr: 0.75 }} />{f.name}
        </Stack>
      ))}
      <Tooltip title="New folder">
        <Stack component="button" type="button" aria-label="New folder" alignItems="center" justifyContent="center"
          onClick={() => (onManage ? onManage(true) : A.addFolder(`Folder ${st.folders.length + 1}`))}
          sx={{ px: 0.75, borderRadius: '8px', cursor: 'pointer', color: 'text.secondary', flexShrink: 0, '&:hover': { color: 'text.primary', bgcolor: tint(0.05) } }}>
          <AddIcon sx={{ fontSize: 16 }} />
        </Stack>
      </Tooltip>
      {manage && <Dialog open onClose={() => setManage(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Manage folders</DialogTitle>
        <DialogContent data-nb-nograb>
          <FolderList shelf={shelf} counts={counts} onShelf={(s) => { onShelf(s); setManage(false); }} />
        </DialogContent>
        <DialogActions><Button onClick={() => setManage(false)}>Done</Button></DialogActions>
      </Dialog>}
    </Stack>
  );
}

interface PanelProps {
  folders: boolean;
  desk: boolean;
  pool: Game[];
  shelf: string;
  counts: Map<string, number>;
  onShelf: (s: string) => void;
}

const label = (t: string) => (
  <Typography sx={{ fontSize: 11, color: 'rgba(255,255,255,.5)', textTransform: 'uppercase', letterSpacing: 1, fontWeight: 700, px: 0.5, mb: 0.5 }}>{t}</Typography>
);

// The notes with a drop zone: a card dropped here becomes a link at the end of the notes.
function NotesDrop({ pool, grow, minH, placeholder }: { pool: Game[]; grow?: boolean; minH?: number; placeholder?: string }) {
  const { over, active } = useDrag();
  return (
    <Box data-drop="notes" sx={{
      display: 'flex', flexDirection: 'column', minHeight: 0, borderRadius: '9px', ...(grow ? { flex: 1 } : { height: '60vh' }),
      outline: active ? `1px dashed ${over === 'notes' ? WANT : 'rgba(255,255,255,.18)'}` : 'none', outlineOffset: 2,
      bgcolor: over === 'notes' ? 'rgba(79,195,247,.08)' : undefined,
    }}>
      <Desk pool={pool} minH={minH} placeholder={placeholder} />
    </Box>
  );
}

// ----- one window for folders and notes, in the look of the static games' notebook window (Notebook/v2/PcWindow
// with winTone): grab it by anything that is not a control, pull an edge or a corner to resize, closer than
// MAG px to a screen edge it sticks there (that side loses its border and rounding). Place, size, fold:
// localStorage.

interface WinRect { x: number; y: number; w: number; h: number; fold?: boolean }
type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
const MAG = 18, MIN_W = 260, MIN_H = 160, RAD = 12, HEAD_H = 42, WIN_Z = 1140;
// winLine: folded = one input line; a window pulled shorter than FOLD_CUT folds into it, pulled taller unfolds.
const LINE_H = 44, FOLD_CUT = 112;
// winFit: rough heights for "the folders no longer fit as a list" – fixed numbers, so nothing flips while typing.
const LABEL_H = 22, FOLDER_ROW = 34, NOTES_MIN = 96;
// winDark: the site's own surfaces instead of the old calculator grey.
const DARK = { bg: '#1c1c1c', bd: '#333333', head: '#2a2a2a', field: '#141414' };
const NO_GRAB = 'button, input, textarea, a, [contenteditable], [role="button"], [role="menu"], [data-nb-nograb], [data-drop]';
const CURSOR: Record<Edge | 'move', string> = {
  move: 'grabbing', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize',
};
const ZONES: { e: Edge; sx: Record<string, number> }[] = [
  { e: 'n', sx: { top: -4, left: 12, right: 12, height: 8 } }, { e: 's', sx: { bottom: -4, left: 12, right: 12, height: 8 } },
  { e: 'w', sx: { left: -4, top: 12, bottom: 12, width: 8 } }, { e: 'e', sx: { right: -4, top: 12, bottom: 12, width: 8 } },
  { e: 'nw', sx: { top: -5, left: -5, width: 17, height: 17 } }, { e: 'ne', sx: { top: -5, right: -5, width: 17, height: 17 } },
  { e: 'sw', sx: { bottom: -5, left: -5, width: 17, height: 17 } }, { e: 'se', sx: { bottom: -5, right: -5, width: 17, height: 17 } },
];
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
// the screen minus the scrollbar; top = the bottom of the site header while it is on screen
function readVp() {
  const d = document.documentElement;
  const head = document.querySelector('.MuiAppBar-root') ?? document.querySelector('header');
  const b = head ? head.getBoundingClientRect().bottom : 0;
  return { vw: d.clientWidth, vh: d.clientHeight, top: b > 0 ? Math.round(b) : 0 };
}
const snap = (p: number, edge: number) => (Math.abs(p - edge) <= MAG ? edge : p);

export function NotesWindow({ folders, desk, pool, shelf, counts, onShelf, onClose }: PanelProps & { onClose: () => void }) {
  const { on } = useLib();
  const { st: lib } = useLibStore();
  const A = useLibActions();
  const fit = on('winFit'), lineMode = on('winLine') && desk, dark = on('winDark');
  const [line, setLine] = useState('');
  const [vp, setVp] = useState(readVp);
  useEffect(() => {
    const on = () => setVp(readVp());
    window.addEventListener('resize', on);
    window.addEventListener('scroll', on, { passive: true });
    return () => { window.removeEventListener('resize', on); window.removeEventListener('scroll', on); };
  }, []);
  const [rect, setRect] = useState<WinRect>(() => readLS('lib.lab.notesWin', { x: Math.max(0, window.innerWidth - 360), y: 230, w: 340, h: 540 }));
  const [live, setLive] = useState<{ r: WinRect; edge: Edge | 'move' } | null>(null);
  useEffect(() => writeLS('lib.lab.notesWin', rect), [rect]);

  const r0 = live?.r ?? rect;
  const w = clamp(r0.w, MIN_W, vp.vw);
  const folded = !!r0.fold;
  const asLine = folded && lineMode;
  const h = folded ? (lineMode ? LINE_H : HEAD_H) : clamp(r0.h, MIN_H, vp.vh - vp.top);
  // winFit: the folders shrink to a row of chips when the list and a few lines of notes no longer fit
  const inner = h - HEAD_H - 16 - 8;
  const chips = fit && folders && desk && inner < LABEL_H + (lib.folders.length + 1) * FOLDER_ROW + LABEL_H + NOTES_MIN;
  const x = clamp(r0.x, 0, Math.max(0, vp.vw - w));
  const y = clamp(r0.y, vp.top, Math.max(vp.top, vp.vh - h));
  const st = { l: x <= 0.5, r: vp.vw - (x + w) <= 0.5, t: y - vp.top <= 0.5, b: vp.vh - (y + h) <= 0.5 };
  const rad = (a: boolean, b: boolean) => (a || b ? 0 : RAD);

  const begin = (e: React.PointerEvent, edge: Edge | 'move') => {
    if (e.button !== 0 || !e.currentTarget.contains(e.target as Node)) return;
    if (edge === 'move' && (e.target as Element).closest(NO_GRAB)) return;
    e.preventDefault();
    e.stopPropagation();
    const start = { x, y, w, h, fold: rect.fold }; // h: as seen (a folded window – its line or head)
    const keepH = folded ? Math.max(MIN_H, rect.h) : h; // the height to come back to after a fold
    const sx = e.clientX, sy = e.clientY;
    let last = start;
    let on = edge !== 'move'; // a move starts after a few px: a click on the head stays a click
    if (on) setLive({ r: start, edge });
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (!on) { if (Math.abs(dx) + Math.abs(dy) < 4) return; on = true; }
      const v = readVp();
      if (edge === 'move') {
        const vis = start.h;
        let nx = snap(start.x + dx, 0), ny = snap(start.y + dy, v.top);
        if (Math.abs(v.vw - (nx + start.w)) <= MAG) nx = v.vw - start.w;
        if (Math.abs(v.vh - (ny + vis)) <= MAG) ny = v.vh - vis;
        last = { ...start, x: nx, y: ny, h: keepH };
      } else {
        const minH = lineMode ? LINE_H : MIN_H;
        let L = start.x, R = start.x + start.w, T = start.y, B = start.y + start.h;
        if (edge.includes('w')) L = clamp(snap(L + dx, 0), 0, R - MIN_W);
        if (edge.includes('e')) R = clamp(snap(R + dx, v.vw), L + MIN_W, v.vw);
        if (edge.includes('n')) T = clamp(snap(T + dy, v.top), v.top, B - minH);
        if (edge.includes('s')) B = clamp(snap(B + dy, v.vh), T + minH, v.vh);
        // pulled sideways a folded line stays a line; pulled in height it folds below the cut
        const fold = lineMode && (/[ns]/.test(edge) ? B - T < FOLD_CUT : !!start.fold);
        last = { ...start, x: L, y: fold && edge.includes('n') ? B - LINE_H : T, w: R - L, h: fold ? keepH : Math.max(MIN_H, B - T), fold };
      }
      setLive({ r: last, edge });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (on) setRect((o) => ({ ...last, h: last.fold ? o.h : last.h }));
      setLive(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const title = folders && desk ? 'Folders & notes' : folders ? 'Folders' : 'My notes';
  const addLine = (t: string) => {
    const v = t.trim();
    if (!v) return;
    A.setDesk(`${lib.desk.replace(/\s+$/, '')}${lib.desk.trim() ? '\n' : ''}${v}`);
    setLine('');
  };
  return (
    <>
      {live && <Box sx={{ position: 'fixed', inset: 0, zIndex: WIN_Z + 1, cursor: CURSOR[live.edge] }} />}
      <Box data-lab="panels desk folders winLine winFit winDark" role="region" aria-label={title} onPointerDown={(e) => begin(e, 'move')} sx={{
        position: 'fixed', zIndex: WIN_Z, left: x, top: y, width: w, height: h, display: 'flex', flexDirection: 'column',
        bgcolor: dark ? DARK.bg : '#333333', color: '#dcdcdc', border: `1px solid ${dark ? DARK.bd : 'rgba(255,255,255,.14)'}`,
        borderLeftWidth: st.l ? 0 : 1, borderRightWidth: st.r ? 0 : 1, borderTopWidth: st.t ? 0 : 1, borderBottomWidth: st.b ? 0 : 1,
        borderRadius: `${rad(st.t, st.l)}px ${rad(st.t, st.r)}px ${rad(st.b, st.r)}px ${rad(st.b, st.l)}px`,
        boxShadow: '0 14px 44px rgba(0,0,0,.62), 0 2px 8px rgba(0,0,0,.4)', cursor: 'grab', userSelect: live ? 'none' : undefined,
        '--nb-field': dark ? DARK.field : '#262626',
      }}>
        {asLine ? (
          // folded to one line: a grip, the note input, unfold
          <Stack direction="row" alignItems="center" spacing={0.5} sx={{ px: 0.75, height: '100%', touchAction: 'none' }}>
            <DragIndicatorIcon aria-hidden sx={{ fontSize: 18, color: 'rgba(255,255,255,.32)', flexShrink: 0 }} />
            <Box sx={{ flex: 1, minWidth: 0, position: 'relative' }}>
              <Desk pool={pool} single value={line} onChange={setLine} onEnter={addLine} placeholder="Add a note… (@ links a game)" />
            </Box>
            <Tooltip title="Unfold – or pull the edge">
              <IconButton size="small" onClick={() => setRect((o) => ({ ...o, fold: false }))}><OpenInFullIcon sx={{ fontSize: 15 }} /></IconButton>
            </Tooltip>
          </Stack>
        ) : (
          <Stack direction="row" alignItems="center" spacing={0.5} sx={{
            px: 1, height: HEAD_H, flexShrink: 0, touchAction: 'none',
            borderBottom: folded ? 0 : `1px solid ${dark ? DARK.head : '#484848'}`,
          }}>
            <DragIndicatorIcon aria-hidden sx={{ fontSize: 18, color: 'rgba(255,255,255,.32)', ml: -0.25 }} />
            <Typography noWrap sx={{ fontWeight: 800, fontSize: 15, flex: 1 }}>{title}</Typography>
            <Tooltip title={folded ? 'Unfold' : lineMode ? 'Fold to one line – for a quick note' : 'Fold to the title'}>
              <IconButton size="small" onClick={() => setRect((o) => ({ ...o, fold: !o.fold }))}>
                {folded ? <OpenInFullIcon sx={{ fontSize: 15 }} /> : <RemoveIcon sx={{ fontSize: 17 }} />}
              </IconButton>
            </Tooltip>
            <Tooltip title="Close – the notes button (Favorites row or the round one in the corner) opens it again">
              <IconButton size="small" onClick={onClose}><CloseIcon sx={{ fontSize: 17 }} /></IconButton>
            </Tooltip>
          </Stack>
        )}
        {!folded && (
          <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', p: 1, gap: 1 }}>
            {folders && (chips ? <FolderChips shelf={shelf} counts={counts} onShelf={onShelf} /> : (
              <Box sx={{ flexShrink: 0, cursor: 'auto', ...(fit ? {} : { maxHeight: desk ? '38%' : 'none', overflowY: 'auto' }),
                ...(on('safeFolders') && { maxHeight: desk ? 'calc(100% - 104px)' : '100%', overflowY: 'auto' }) }}>
                {label('Folders')}
                <FolderList shelf={shelf} counts={counts} onShelf={onShelf} />
              </Box>
            ))}
            {desk && (
              <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
                {label('Notes')}
                <NotesDrop pool={pool} grow minH={fit ? 0 : undefined} />
              </Box>
            )}
          </Box>
        )}
        {(!folded || asLine) && ZONES.map((z) => (
          <Box key={z.e} onPointerDown={(e) => begin(e, z.e)} sx={{ position: 'absolute', zIndex: 4, touchAction: 'none', cursor: CURSOR[z.e], ...z.sx }} />
        ))}
      </Box>
    </>
  );
}

// The phone's version of the window: a sheet from the bottom in the same dark look. The folders are one row of chips
// (tab 'desk') or the full list to manage them (tab 'folders'); the notes always take all the height that is left,
// down to the keyboard. System Back, the cross and pulling the head down close it.
export function NotesSheet({ open, tab, onTab, onClose, folders, desk, pool, shelf, counts, onShelf }: PanelProps & { open: boolean; tab: 'folders' | 'desk'; onTab: (t: 'folders' | 'desk') => void; onClose: () => void }) {
  const { st } = useLibStore();
  const area = useVisibleArea(open);
  const paper = useRef<HTMLDivElement | null>(null);
  const [adding, setAdding] = useState(false); // "+" in the chips: the list opens with the name field ready
  const list = folders && (tab === 'folders' || !desk || !st.folders.length);

  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  useEffect(() => {
    if (!open) return undefined;
    setAdding(false);
    let popped = false;
    if (!window.history.state?.favSheet) window.history.pushState({ ...window.history.state, favSheet: true }, '');
    const onPop = () => { popped = true; closeRef.current(); };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      // closed by hand: take our history entry back (a folder or a game link has already replaced it)
      if (!popped && window.history.state?.favSheet) window.history.back();
    };
  }, [open]);

  const pull = (e: React.PointerEvent) => {
    const el = paper.current;
    if (!el || e.button !== 0 || (e.target as Element).closest('button')) return;
    const y0 = e.clientY;
    let dy = 0;
    const move = (ev: PointerEvent) => { dy = Math.max(0, ev.clientY - y0); el.style.transition = 'none'; el.style.transform = `translateY(${dy}px)`; };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (dy > 90) { onClose(); return; } // the drawer slides out from where the finger left it
      el.style.transition = 'transform .18s ease-out';
      el.style.transform = 'none';
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const title = folders && desk ? 'Folders & notes' : folders ? 'Folders' : 'My notes';
  return (
    <Drawer anchor="bottom" open={open} onClose={onClose} slotProps={{ paper: {
      ref: paper, 'aria-label': title,
      style: { bottom: area.bottom, height: area.h - (area.kb ? 8 : 56) },
      sx: { maxWidth: 640, mx: 'auto', maxHeight: 'none', bgcolor: DARK.bg, backgroundImage: 'none', color: '#dcdcdc', overflow: 'hidden',
        border: `1px solid ${DARK.bd}`, borderBottom: 0, borderRadius: '16px 16px 0 0', '--nb-field': DARK.field,
        // 16px: iOS zooms the page into anything smaller when it is focused
        '--nb-font': '16px' },
    } }}>
      <Box onPointerDown={pull} sx={{ flexShrink: 0, position: 'relative', pt: 1.25, borderBottom: `1px solid ${DARK.head}`, touchAction: 'none', userSelect: 'none', cursor: 'grab' }}>
        <Box aria-hidden sx={{ position: 'absolute', top: 6, left: '50%', ml: '-18px', width: 36, height: 4, borderRadius: 2, bgcolor: 'rgba(255,255,255,.22)' }} />
        <Stack direction="row" alignItems="center" sx={{ pl: 2, pr: 0.75, height: 46 }}>
          <Typography noWrap sx={{ fontWeight: 800, fontSize: 16, flex: 1 }}>{title}</Typography>
          <IconButton aria-label="Close" onClick={onClose} sx={{ width: 44, height: 44 }}><CloseIcon sx={{ fontSize: 20 }} /></IconButton>
        </Stack>
      </Box>
      <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 1.25, p: 1.25, pb: area.kb ? 1 : 'calc(10px + env(safe-area-inset-bottom))' }}>
        {folders && (list ? (
          <Box sx={{ flexShrink: 0, maxHeight: desk ? '50%' : '100%', overflowY: 'auto' }}>
            {desk && !!st.folders.length && (
              <Stack component="button" type="button" direction="row" alignItems="center" onClick={() => onTab('desk')} aria-expanded
                sx={{ width: '100%', minHeight: 32, cursor: 'pointer', textAlign: 'left' }}>
                <Box sx={{ flex: 1 }}>{label('Folders')}</Box>
                <ExpandLessIcon sx={{ fontSize: 20, color: 'text.secondary', mr: 0.75 }} />
              </Stack>
            )}
            <FolderList key={adding ? 'add' : 'list'} startAdding={adding} shelf={shelf} counts={counts} onShelf={(s) => { onShelf(s); onClose(); }} />
          </Box>
        ) : (
          <FolderChips touch shelf={shelf} counts={counts} onShelf={(s) => { onShelf(s); onClose(); }}
            onManage={(add) => { setAdding(add); onTab('folders'); }} />
        ))}
        {desk && (
          <Box onFocusCapture={() => { if (tab !== 'desk') onTab('desk'); }} sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <NotesDrop pool={pool} grow minH={0} placeholder="What to play next, authors to check, build ideas… Type @ and a name to link a game." />
          </Box>
        )}
      </Box>
    </Drawer>
  );
}
