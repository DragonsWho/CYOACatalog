// The frame editor: one page, full screen, its own pan and zoom – the game page under it does not scroll or zoom.
// Simple: drag a frame by a corner, a side or its body. Tools: a panel under the thumb (move / grow / shrink with
// exact steps, zoom on the card, next card, split, duplicate, delete, draw a new one, undo).
// Moving the page is what every picture editor does: the middle button, Space + drag, the Hand tool (H), two
// fingers; the wheel zooms at the pointer. A mouse drags the card it pressed; Ctrl + drag drags a copy (Alt + drag
// too, where the desktop does not take it to move the window – Linux does), Shift keeps the drag on one line. PC also gets a navigator (the page in small, the part on screen boxed) and the Brew
// editor's keys – WASD / arrows, Shift ×10, E mode, Q or Ctrl+D duplicate, R / T split, F zoom, Tab next, Z + drag new.
// Done turns the difference into operations (box / add / del / shape) on the player's own layer.
// Shape (lab cardShapes, Brew's polygon editor): the selected card's outline as a polygon – a click inside the frame
// puts a corner on the nearest side, corners are dragged, a right click or a double tap takes one away; the points are
// kept in % of the frame, so moving or resizing the frame keeps the shape.

import { CSSProperties, PointerEvent as RPointerEvent, ReactElement, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, ButtonBase, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ArrowBack from '@mui/icons-material/ArrowBack';
import ArrowDownward from '@mui/icons-material/ArrowDownward';
import ArrowForward from '@mui/icons-material/ArrowForward';
import ArrowUpward from '@mui/icons-material/ArrowUpward';
import BuildOutlined from '@mui/icons-material/BuildOutlined';
import CenterFocusStrong from '@mui/icons-material/CenterFocusStrong';
import CheckIcon from '@mui/icons-material/Check';
import CloseIcon from '@mui/icons-material/Close';
import ContentCopy from '@mui/icons-material/ContentCopy';
import ContentCut from '@mui/icons-material/ContentCut';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import HorizontalSplitOutlined from '@mui/icons-material/HorizontalSplitOutlined';
import NavigateBefore from '@mui/icons-material/NavigateBefore';
import NavigateNext from '@mui/icons-material/NavigateNext';
import RedoIcon from '@mui/icons-material/Redo';
import UndoIcon from '@mui/icons-material/Undo';
import VerticalSplitOutlined from '@mui/icons-material/VerticalSplitOutlined';
import PentagonOutlined from '@mui/icons-material/PentagonOutlined';
import CropSquare from '@mui/icons-material/CropSquare';
import FitScreenOutlined from '@mui/icons-material/FitScreenOutlined';
import PanToolOutlined from '@mui/icons-material/PanToolOutlined';
import ZoomIn from '@mui/icons-material/ZoomIn';
import ZoomOut from '@mui/icons-material/ZoomOut';
import { useGameLab } from '../GameLab/flags';
import { pageZoomed } from '../../utils/pageZoomed';
import { useVisualViewportScale } from '../../utils/useVisualViewportScale';
import { nbHost } from '../Notebook/v2/bridge';
import { BAR_BG, BTN_BD, BTN_BG, FG, PANEL_BD } from '../Notebook/v2/look';
import { BundleManifest, fileUrl } from '../StaticViewer/bundle';
import { NewOp, Px, mkId, samePx } from './model';
import { PageTiles } from './PageCanvas';
import { LIM } from './fit';
import { mkEdit, mkUi, mkUndo, useMk } from './store';
import { ACCENT, BAD, Btn, DIM, Label, OK, Seg } from './ui';

type Sh = [number, number][];
interface FBox { id: string; b: Px; n: string; fresh?: boolean; sh?: Sh }
type Mode = 'move' | 'grow' | 'shrink';
type Part = 'm' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
interface View { s: number; x: number; y: number } // screen = page px * s + (x, y)
interface Split { axis: 'h' | 'v'; at: number }

const MIN = 8;
const Z_EDITOR = 1200;
const BG = '#0c0c0e';
const BAR = BAR_BG;
const BD = PANEL_BD;

const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);

export default function FrameEditor({ wide }: { wide: boolean }) {
  const mk = useMk();
  const fr = mk.ui.frame;
  if (!fr || !mk.manifest || !mk.manifest.pages[fr.page]) return null;
  return <Editor key={`${fr.page}:${fr.id ?? 'new'}`} wide={wide} page={fr.page} first={fr.id} draw={!!fr.draw} />;
}

function Editor({ wide, page, first, draw: draw0 }: { wide: boolean; page: number; first: string | null; draw: boolean }) {
  const mk = useMk();
  const gl = useGameLab();
  const m = mk.manifest!;
  const p = m.pages[page];
  const orig = useMemo(() => (mk.byPage[page] ?? []).filter((c) => !c.gone), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [boxes, setBoxes] = useState<FBox[]>(() => orig.map((c) => ({ id: c.id, b: [...c.b] as Px, n: c.n, sh: c.sh })));
  const shapeOk = gl('cardShapes');
  const [shape, setShape] = useState(false); // the selected card's corners are edited
  const [sel, setSel] = useState<string | null>(first);
  const [mode, setMode] = useState<Mode>('move');
  const [big, setBig] = useState(false);
  const [draw, setDraw] = useState(draw0);
  const [hand, setHand] = useState(false);     // the Hand tool: every drag moves the page
  const [space, setSpace] = useState(false);   // Space held: the hand for a moment
  const [panning, setPanning] = useState(false);
  const spaceRef = useRef(false);
  const navOk = gl('frameNav');
  const [split, setSplit] = useState<Split | null>(null);
  const toolsOk = gl('frameTools');
  const [tools, setToolsState] = useState(() => lsGet('mk.tools') !== '0');
  const setTools = (v: boolean) => { lsSet('mk.tools', v ? '1' : '0'); setToolsState(v); };
  const [view, setView] = useState<View>({ s: 1, x: 0, y: 0 });
  const vp = useRef<HTMLDivElement | null>(null);
  const past = useRef<FBox[][]>([]);
  const future = useRef<FBox[][]>([]);
  const [, bump] = useState(0);
  const boxesRef = useRef(boxes); boxesRef.current = boxes;
  const viewRef = useRef(view); viewRef.current = view;
  const selRef = useRef(sel); selRef.current = sel;
  const cur = boxes.find((b) => b.id === sel) ?? null;
  const order = useMemo(() => [...boxes].sort((a, b) => (Math.abs(a.b[1] - b.b[1]) > 24 ? a.b[1] - b.b[1] : a.b[0] - b.b[0])).map((b) => b.id), [boxes]);

  // ---- history
  const keep = useCallback(() => { past.current.push(boxesRef.current.map((b) => ({ ...b, b: [...b.b] as Px }))); if (past.current.length > 200) past.current.shift(); future.current = []; bump((n) => n + 1); }, []);
  const undo = () => { const was = past.current.pop(); if (!was) return; future.current.push(boxesRef.current); setBoxes(was); setSplit(null); };
  const redo = () => { const nx = future.current.pop(); if (!nx) return; past.current.push(boxesRef.current); setBoxes(nx); setSplit(null); };

  // ---- view
  const size = () => { const r = vp.current?.getBoundingClientRect(); return { w: r?.width ?? 800, h: r?.height ?? 600 }; };
  const clampView = useCallback((v: View): View => {
    const { w, h } = size();
    const s = Math.min(8, Math.max(Math.min(w / p.w, h / p.h) * 0.5, v.s));
    const mx = w * 0.6;
    const my = h * 0.6;
    return { s, x: Math.min(mx, Math.max(w - mx - p.w * s, v.x)), y: Math.min(my, Math.max(h - my - p.h * s, v.y)) };
  }, [p.w, p.h]);
  const fitBox = useCallback((b: Px, fill = 0.62) => {
    const { w, h } = size();
    const s = Math.min((w * fill) / Math.max(40, b[2] - b[0]), (h * fill) / Math.max(40, b[3] - b[1]), 4);
    setView(clampView({ s, x: w / 2 - ((b[0] + b[2]) / 2) * s, y: h / 2 - ((b[1] + b[3]) / 2) * s }));
  }, [clampView]);
  const centerOn = useCallback((b: Px) => {
    const { w, h } = size();
    const v = viewRef.current;
    setView(clampView({ s: v.s, x: w / 2 - ((b[0] + b[2]) / 2) * v.s, y: h / 2 - ((b[1] + b[3]) / 2) * v.s }));
  }, [clampView]);
  const zoomAt = useCallback((k: number, sx?: number, sy?: number) => {
    const r = vp.current?.getBoundingClientRect();
    const v = viewRef.current;
    const cx = sx ?? (r ? r.left + r.width / 2 : 0);
    const cy = sy ?? (r ? r.top + r.height / 2 : 0);
    const lx = cx - (r?.left ?? 0);
    const ly = cy - (r?.top ?? 0);
    const s = Math.min(8, Math.max(0.05, v.s * k));
    setView(clampView({ s, x: lx - ((lx - v.x) / v.s) * s, y: ly - ((ly - v.y) / v.s) * s }));
  }, [clampView]);
  const fitPage = useCallback(() => {
    const { w, h } = size();
    const sc = Math.min(w / p.w, h / p.h) * 0.96;
    setView(clampView({ s: sc, x: (w - p.w * sc) / 2, y: (h - p.h * sc) / 2 }));
  }, [clampView, p.w, p.h]);
  const zoom100 = () => zoomAt(1 / viewRef.current.s);
  // the navigator: this point of the page to the middle of the screen
  const goTo = useCallback((px: number, py: number) => {
    const { w, h } = size();
    const v = viewRef.current;
    setView(clampView({ s: v.s, x: w / 2 - px * v.s, y: h / 2 - py * v.s }));
  }, [clampView]);
  // the card stays on screen while keys move it
  const follow = useCallback((b: Px) => {
    const { w, h } = size();
    const v = viewRef.current;
    const pad = 40;
    let { x, y } = v;
    if (b[0] * v.s + x < pad) x = pad - b[0] * v.s;
    if (b[2] * v.s + x > w - pad) x = w - pad - b[2] * v.s;
    if (b[1] * v.s + y < pad) y = pad - b[1] * v.s;
    if (b[3] * v.s + y > h - pad) y = h - pad - b[3] * v.s;
    if (x !== v.x || y !== v.y) setView({ ...v, x, y });
  }, []);

  useEffect(() => {
    const c = boxesRef.current.find((b) => b.id === first);
    if (c) fitBox(c.b);
    else {
      // a new card: the page across the screen, at the place the game page showed
      const { w } = size();
      const s = Math.min(1.5, w / p.w);
      const el = document.querySelector<HTMLElement>(`[data-game-pages] > [data-page="${page}"]`);
      const r = el?.getBoundingClientRect();
      const top = r && r.height ? Math.max(0, Math.min(1, (window.innerHeight * 0.3 - r.top) / r.height)) : 0;
      setView(clampView({ s, x: (w - p.w * s) / 2, y: 80 - top * p.h * s }));
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- changes
  const clampBox = (b: Px): Px => {
    let [x0, y0, x1, y1] = b.map(Math.round) as Px;
    x0 = Math.max(0, Math.min(p.w - MIN, x0)); y0 = Math.max(0, Math.min(p.h - MIN, y0));
    x1 = Math.max(x0 + MIN, Math.min(p.w, x1)); y1 = Math.max(y0 + MIN, Math.min(p.h, y1));
    return [x0, y0, x1, y1];
  };
  const patch = (id: string, b: Px) => setBoxes((bs) => bs.map((x) => (x.id === id ? { ...x, b: clampBox(b) } : x)));
  const patchSh = (id: string, sh: Sh | undefined) => setBoxes((bs) => bs.map((x) => (x.id === id ? { ...x, sh } : x)));
  // a point in % of the frame, from page px
  const pct = (bx: FBox, wx: number, wy: number): [number, number] => [
    Math.round(Math.max(0, Math.min(100, ((wx - bx.b[0]) / (bx.b[2] - bx.b[0])) * 100)) * 10) / 10,
    Math.round(Math.max(0, Math.min(100, ((wy - bx.b[1]) / (bx.b[3] - bx.b[1])) * 100)) * 10) / 10,
  ];
  // a new corner goes onto the side it is nearest to (any click order makes a clean outline)
  const addPoint = (bx: FBox, pt: [number, number]): number => {
    const sh = bx.sh ? [...bx.sh] : [];
    if (sh.length >= LIM.shapePts) return -1; // the server takes up to this many corners
    let at = sh.length;
    if (sh.length >= 3) {
      let best = Infinity;
      for (let i = 0; i < sh.length; i++) {
        const [a, b] = [sh[i], sh[(i + 1) % sh.length]];
        const dx = b[0] - a[0]; const dy = b[1] - a[1];
        const t = Math.max(0, Math.min(1, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
        const d = Math.hypot(a[0] + t * dx - pt[0], a[1] + t * dy - pt[1]);
        if (d < best) { best = d; at = i + 1; }
      }
    }
    sh.splice(at, 0, pt);
    patchSh(bx.id, sh);
    return at;
  };
  const dropPoint = (i: number) => {
    const bx = boxesRef.current.find((b) => b.id === selRef.current);
    if (!bx?.sh) return;
    keep();
    const sh = bx.sh.filter((_, j) => j !== i);
    patchSh(bx.id, sh.length ? sh : undefined);
  };
  // the Brew editor's rules: grow pushes the named side out, shrink pulls it in
  const nudge = (dx: number, dy: number) => {
    const c = boxesRef.current.find((b) => b.id === selRef.current);
    if (!c) return;
    let [x0, y0, x1, y1] = c.b;
    if (mode === 'move') {
      const w = x1 - x0; const h = y1 - y0;
      x0 = Math.max(0, Math.min(p.w - w, x0 + dx)); y0 = Math.max(0, Math.min(p.h - h, y0 + dy));
      x1 = x0 + w; y1 = y0 + h;
    } else {
      const k = mode === 'grow' ? 1 : -1;
      if (dx < 0) x0 += dx * k; if (dx > 0) x1 += dx * k;
      if (dy < 0) y0 += dy * k; if (dy > 0) y1 += dy * k;
      if (x1 - x0 < MIN || y1 - y0 < MIN) return;
    }
    const b = clampBox([x0, y0, x1, y1]);
    patch(c.id, b);
    follow(b);
  };
  const step = (dx: number, dy: number, fast = big) => {
    const k = fast ? 10 : 1;
    if (split) { setSplit((s) => (s && cur ? { ...s, at: Math.max(4, Math.min((s.axis === 'h' ? cur.b[3] - cur.b[1] : cur.b[2] - cur.b[0]) - 4, s.at + (s.axis === 'h' ? dy : dx) * k)) } : s)); return; }
    if (hand || !selRef.current) { setView((v) => clampView({ ...v, x: v.x - dx * k * 12, y: v.y - dy * k * 12 })); return; }
    nudge(dx * k, dy * k);
  };
  const select = (id: string | null, center = true) => {
    setSel(id); setSplit(null);
    const c = boxesRef.current.find((b) => b.id === id);
    if (c && center) centerOn(c.b);
  };
  const go = (d: 1 | -1) => {
    if (!order.length) return;
    const i = sel ? order.indexOf(sel) : -1;
    select(order[(i + d + order.length) % order.length]);
  };
  const remove = () => { if (!cur) return; keep(); const i = order.indexOf(cur.id); setBoxes((bs) => bs.filter((b) => b.id !== cur.id)); setSel(order[i + 1] ?? order[i - 1] ?? null); setSplit(null); };
  const dup = () => {
    if (!cur) return;
    keep();
    const w = cur.b[2] - cur.b[0];
    const right = cur.b[2] + 8 + w <= p.w;
    const b: Px = right ? [cur.b[2] + 8, cur.b[1], cur.b[2] + 8 + w, cur.b[3]] : [cur.b[0], cur.b[3] + 8, cur.b[2], cur.b[3] + 8 + (cur.b[3] - cur.b[1])];
    const nb: FBox = { id: `${page}:new-${mkId()}`, b: clampBox(b), n: '', fresh: true };
    setBoxes((bs) => [...bs, nb]);
    setSel(nb.id);
    follow(nb.b);
  };
  const startSplit = (axis: 'h' | 'v') => { if (!cur) return; setSplit({ axis, at: Math.round((axis === 'h' ? cur.b[3] - cur.b[1] : cur.b[2] - cur.b[0]) / 2) }); };
  const cut = () => {
    if (!cur || !split) return;
    keep();
    const [x0, y0, x1, y1] = cur.b;
    const a: Px = split.axis === 'h' ? [x0, y0, x1, y0 + split.at] : [x0, y0, x0 + split.at, y1];
    const b: Px = split.axis === 'h' ? [x0, y0 + split.at, x1, y1] : [x0 + split.at, y0, x1, y1];
    const nb: FBox = { id: `${page}:new-${mkId()}`, b, n: '', fresh: true };
    setBoxes((bs) => [...bs.map((x) => (x.id === cur.id ? { ...x, b: a } : x)), nb]);
    setSplit(null);
  };
  const cycleFocus = () => {
    if (!cur) { zoomAt(1.6); return; }
    const { w, h } = size();
    const fit = Math.min((w * 0.62) / (cur.b[2] - cur.b[0]), (h * 0.62) / (cur.b[3] - cur.b[1]), 4);
    const levels = [fit, fit * 2, fit * 3.5, Math.min(1.2, w / p.w)];
    const i = levels.findIndex((s) => Math.abs(s - view.s) / s < 0.06);
    const s = levels[(i + 1) % levels.length];
    setView(clampView({ s, x: w / 2 - ((cur.b[0] + cur.b[2]) / 2) * s, y: h / 2 - ((cur.b[1] + cur.b[3]) / 2) * s }));
  };

  // ---- done / cancel
  const close = () => mkUi({ frame: null });
  const done = () => {
    const share = lsGet('mk.share') !== '0';
    const ops: NewOp[] = [];
    const left = new Map(boxes.map((b) => [b.id, b]));
    for (const c of orig) {
      const b = left.get(c.id);
      if (!b) ops.push({ op: 'del', card: c.id, page, why: 'Not a choice', share });
      else if (!samePx(b.b, c.b)) ops.push({ op: 'box', card: c.id, page, b: b.b, why: 'Frame is off', share });
    }
    const fresh = boxes.filter((b) => b.fresh);
    for (const b of fresh) ops.push({ op: 'add', card: b.id, page, b: b.b, n: '', c: [], why: 'Missing card', share });
    // shapes: a polygon needs 3 corners; fewer = the plain frame
    const was = new Map(orig.map((c) => [c.id, c.sh]));
    for (const b of boxes) {
      const sh = b.sh && b.sh.length >= 3 ? b.sh : [];
      if (JSON.stringify(sh) !== JSON.stringify(was.get(b.id) ?? [])) ops.push({ op: 'shape', card: b.id, page, sh, why: 'Card shape', share });
    }
    const made = mkEdit(...ops);
    // a single new card goes straight to its sheet: it needs a name and a price
    mkUi({ frame: null, fix: fresh.length === 1 ? fresh[0].id : mk.ui.fix });
    if (made.length) nbHost()?.toast?.(`${made.length} frame ${made.length === 1 ? 'fix' : 'fixes'} – yours now${share ? ', suggested to everyone' : ''}`, () => mkUndo(made.map((o) => o.id)));
  };

  // ---- pointers
  // the page came in zoomed by the browser: let its pinch through on the page area (utils/pageZoomed)
  const pageScale = useVisualViewportScale();
  const pts = useRef(new Map<number, { x: number; y: number }>());
  type G =
    | { k: 'pan'; x: number; y: number; v: View; moved: boolean; hit: string | null | undefined } // hit undefined: a click changes nothing
    | { k: 'pinch'; d: number; cx: number; cy: number; v: View }
    | { k: 'box'; id: string; part: Part; b: Px; x: number; y: number; moved: boolean }
    | { k: 'draw'; id: string; wx: number; wy: number }
    | { k: 'split'; x: number; y: number; at: number }
    | { k: 'pt'; id: string; i: number };
  const g = useRef<G | null>(null);
  const zHeld = useRef(false);
  const world = (sx: number, sy: number): [number, number] => {
    const r = vp.current!.getBoundingClientRect();
    const v = viewRef.current;
    return [(sx - r.left - v.x) / v.s, (sy - r.top - v.y) / v.s];
  };
  const onDown = (e: RPointerEvent) => {
    if (e.button > 1 || (e.target as HTMLElement).closest('[data-nopan]')) return;
    vp.current?.setPointerCapture?.(e.pointerId);
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2) {
      if (pageZoomed()) { g.current = null; return; } // the browser's pinch zooms the page out first
      const [a, b] = [...pts.current.values()];
      g.current = { k: 'pinch', d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, v: viewRef.current };
      return;
    }
    const t = e.target as HTMLElement;
    // the shape: a corner is dragged, a click inside the frame adds one; elsewhere the page moves
    const sc = shape && e.button === 0 && !spaceRef.current && !hand ? boxesRef.current.find((b) => b.id === selRef.current) : undefined;
    if (sc) {
      const ptEl = t.closest<HTMLElement>('[data-pt]');
      const [wx, wy] = world(e.clientX, e.clientY);
      if (ptEl) { keep(); g.current = { k: 'pt', id: sc.id, i: Number(ptEl.dataset.pt) }; return; }
      if (wx >= sc.b[0] && wx <= sc.b[2] && wy >= sc.b[1] && wy <= sc.b[3]) { const i = addPoint(sc, pct(sc, wx, wy)); if (i >= 0) { keep(); g.current = { k: 'pt', id: sc.id, i }; } return; }
      g.current = { k: 'pan', x: e.clientX, y: e.clientY, v: viewRef.current, moved: false, hit: undefined };
      return;
    }
    // the hand – the middle button, Space held, the Hand tool: the page moves, whatever is under the pointer
    if (e.button === 1 || spaceRef.current || hand) {
      const tap = e.button === 0 && !spaceRef.current ? t.closest<HTMLElement>('[data-fb]')?.dataset.fb : undefined; // the tool still selects by a tap
      g.current = { k: 'pan', x: e.clientX, y: e.clientY, v: viewRef.current, moved: false, hit: tap };
      return;
    }
    const part = t.closest<HTMLElement>('[data-h]')?.dataset.h as Part | 'split' | undefined;
    const hit = t.closest<HTMLElement>('[data-fb]')?.dataset.fb ?? null;
    const c = boxesRef.current.find((b) => b.id === selRef.current);
    if (part === 'split' && split) { g.current = { k: 'split', x: e.clientX, y: e.clientY, at: split.at }; return; }
    if (part && part !== 'split' && c && !split) { g.current = { k: 'box', id: c.id, part, b: c.b, x: e.clientX, y: e.clientY, moved: false }; return; }
    if ((draw || zHeld.current) && e.button === 0) {
      const [wx, wy] = world(e.clientX, e.clientY);
      keep();
      const id = `${page}:new-${mkId()}`;
      setBoxes((bs) => [...bs, { id, b: clampBox([wx, wy, wx + MIN, wy + MIN]), n: '', fresh: true }]);
      setSel(id); setSplit(null);
      g.current = { k: 'draw', id, wx, wy };
      return;
    }
    // a mouse drags the card it pressed, selected or not; a finger drags only the selected one – over the rest it moves the page
    const grab = hit && !split && (hit === selRef.current || e.pointerType === 'mouse') ? boxesRef.current.find((b) => b.id === hit) : undefined;
    if (grab && (e.ctrlKey || e.metaKey || e.altKey)) { // Ctrl / Alt + drag: a copy goes with the pointer, the card stays
      keep();
      const id = `${page}:new-${mkId()}`;
      setBoxes((bs) => [...bs, { id, b: [...grab.b] as Px, n: '', fresh: true }]);
      setSel(id); setSplit(null);
      g.current = { k: 'box', id, part: 'm', b: grab.b, x: e.clientX, y: e.clientY, moved: true };
      return;
    }
    if (grab) {
      if (grab.id !== selRef.current) { setSel(grab.id); setSplit(null); }
      g.current = { k: 'box', id: grab.id, part: 'm', b: grab.b, x: e.clientX, y: e.clientY, moved: false };
      return;
    }
    g.current = { k: 'pan', x: e.clientX, y: e.clientY, v: viewRef.current, moved: false, hit };
  };
  const onMove = (e: RPointerEvent) => {
    if (!pts.current.has(e.pointerId)) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const s = g.current;
    if (!s) return;
    if (s.k === 'pinch') {
      if (pts.current.size < 2) return;
      const [a, b] = [...pts.current.values()];
      const d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const cx = (a.x + b.x) / 2; const cy = (a.y + b.y) / 2;
      const r = vp.current!.getBoundingClientRect();
      const ns = Math.min(8, Math.max(0.05, (s.v.s * d) / s.d));
      const lx0 = s.cx - r.left; const ly0 = s.cy - r.top;
      setView(clampView({ s: ns, x: cx - r.left - ((lx0 - s.v.x) / s.v.s) * ns, y: cy - r.top - ((ly0 - s.v.y) / s.v.s) * ns }));
      return;
    }
    const v = viewRef.current;
    if (s.k === 'pt') {
      const bx = boxesRef.current.find((b) => b.id === s.id);
      if (!bx?.sh) return;
      const [wx, wy] = world(e.clientX, e.clientY);
      const sh = [...bx.sh];
      sh[s.i] = pct(bx, wx, wy);
      patchSh(s.id, sh);
      return;
    }
    if (s.k === 'draw') {
      const [wx, wy] = world(e.clientX, e.clientY);
      patch(s.id, [Math.min(s.wx, wx), Math.min(s.wy, wy), Math.max(s.wx, wx), Math.max(s.wy, wy)]);
      return;
    }
    const dx = e.clientX - s.x; const dy = e.clientY - s.y;
    if (s.k === 'pan') {
      if (!s.moved && Math.hypot(dx, dy) < 6) return;
      if (!s.moved) setPanning(true);
      s.moved = true;
      setView(clampView({ s: s.v.s, x: s.v.x + dx, y: s.v.y + dy }));
    } else if (s.k === 'box') {
      if (!s.moved) { if (Math.hypot(dx, dy) < 3) return; s.moved = true; keep(); }
      let wx = dx / v.s; let wy = dy / v.s;
      if (s.part === 'm' && e.shiftKey) { if (Math.abs(wx) > Math.abs(wy)) wy = 0; else wx = 0; } // Shift: along one line
      let [x0, y0, x1, y1] = s.b;
      if (s.part === 'm') {
        const w = x1 - x0; const h = y1 - y0;
        x0 = Math.max(0, Math.min(p.w - w, x0 + wx)); y0 = Math.max(0, Math.min(p.h - h, y0 + wy)); x1 = x0 + w; y1 = y0 + h;
      } else {
        if (s.part.includes('w')) x0 = Math.min(x1 - MIN, x0 + wx);
        if (s.part.includes('e')) x1 = Math.max(x0 + MIN, x1 + wx);
        if (s.part.includes('n')) y0 = Math.min(y1 - MIN, y0 + wy);
        if (s.part.includes('s')) y1 = Math.max(y0 + MIN, y1 + wy);
      }
      patch(s.id, [x0, y0, x1, y1]);
    } else if (s.k === 'split' && cur) {
      const axisH = split?.axis === 'h';
      const len = axisH ? cur.b[3] - cur.b[1] : cur.b[2] - cur.b[0];
      setSplit((sp) => (sp ? { ...sp, at: Math.round(Math.max(4, Math.min(len - 4, s.at + (axisH ? dy : dx) / v.s))) } : sp));
    }
  };
  const onUp = (e: RPointerEvent) => {
    pts.current.delete(e.pointerId);
    const s = g.current;
    if (s?.k === 'pinch') { if (pts.current.size < 2) g.current = null; return; }
    g.current = null;
    if (!s) return;
    if (s.k === 'pan') setPanning(false);
    if (s.k === 'pan' && !s.moved && s.hit !== undefined) select(s.hit, false); // a tap: that card, or none
    if (s.k === 'draw') {
      const b = boxesRef.current.find((x) => x.id === s.id);
      // a tap without a drag: a default box around the point
      if (b && (b.b[2] - b.b[0] < 20 || b.b[3] - b.b[1] < 20)) patch(s.id, [s.wx - 120, s.wy - 60, s.wx + 120, s.wy + 60]);
      setDraw(false);
    }
  };
  // the wheel zooms at the pointer; Ctrl + wheel too (a touchpad's pinch comes as that), and the browser's own zoom stays out
  useEffect(() => {
    const el = vp.current;
    if (!el) return undefined;
    const f = (e: WheelEvent) => {
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(Math.exp(-dy * (e.ctrlKey && Math.abs(dy) < 50 ? 0.01 : 0.0015)), e.clientX, e.clientY);
    };
    el.addEventListener('wheel', f, { passive: false });
    return () => el.removeEventListener('wheel', f);
  }, [zoomAt]);

  // ---- keys (the Brew editor's)
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    if (typing(e.target)) return;
    const c = e.code;
    const ctrl = e.ctrlKey || e.metaKey;
    const dir: Record<string, [number, number]> = { KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };
    if (ctrl && c === 'KeyZ') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (ctrl && c === 'KeyY') { e.preventDefault(); redo(); return; }
    if (ctrl && c === 'KeyD') { e.preventDefault(); if (!e.repeat) dup(); return; }
    // the zoom keys of picture editors, taken from the browser's own zoom
    if (ctrl && (c === 'Digit0' || c === 'Numpad0')) { e.preventDefault(); fitPage(); return; }
    if (ctrl && (c === 'Equal' || c === 'NumpadAdd')) { e.preventDefault(); zoomAt(1.4); return; }
    if (ctrl && (c === 'Minus' || c === 'NumpadSubtract')) { e.preventDefault(); zoomAt(1 / 1.4); return; }
    if (ctrl) return;
    if (c === 'Space') { e.preventDefault(); if (!e.repeat) { spaceRef.current = true; setSpace(true); } return; }
    if (dir[c]) {
      e.preventDefault();
      if (!e.repeat && !split && !hand && selRef.current) keep();
      step(dir[c][0], dir[c][1], e.shiftKey || big);
      return;
    }
    if (c === 'KeyZ') { zHeld.current = true; return; }
    if (e.repeat) return;
    if (e.shiftKey && c === 'Digit0') zoom100();
    else if (e.shiftKey && c === 'Digit1') fitPage();
    else if (e.shiftKey && c === 'Digit2') { if (cur) fitBox(cur.b); }
    else if (c === 'Equal' || c === 'NumpadAdd') zoomAt(1.4);
    else if (c === 'Minus' || c === 'NumpadSubtract') zoomAt(1 / 1.4);
    else if (c === 'Tab') { e.preventDefault(); go(e.shiftKey ? -1 : 1); }
    else if (c === 'KeyE') setMode((mo) => (mo === 'move' ? 'shrink' : mo === 'shrink' ? 'grow' : 'move'));
    else if (c === 'KeyQ') dup();
    else if (c === 'KeyR') { if (split) cut(); else startSplit('h'); }
    else if (c === 'KeyT') { if (split) setSplit(null); else startSplit('v'); }
    else if (c === 'KeyF') cycleFocus();
    else if (c === 'KeyH' || c === 'KeyG') setHand((v) => !v);
    else if (c === 'Delete' || c === 'Backspace') { e.preventDefault(); remove(); }
    else if (c === 'Escape') { e.preventDefault(); e.stopPropagation(); if (split) setSplit(null); else if (draw) setDraw(false); else close(); }
    // preventDefault: Enter must not also "click" a focused button (the one that opened the editor)
    else if (c === 'Enter') { e.preventDefault(); e.stopPropagation(); done(); }
  };
  useEffect(() => {
    (document.activeElement as HTMLElement | null)?.blur?.(); // the keys are the editor's now
    const down = (e: KeyboardEvent) => keyRef.current(e);
    const free = () => { zHeld.current = false; spaceRef.current = false; setSpace(false); };
    const up = (e: KeyboardEvent) => { if (e.code === 'KeyZ') zHeld.current = false; if (e.code === 'Space') { spaceRef.current = false; setSpace(false); } };
    const resize = () => bump((n) => n + 1); // the navigator's box follows the window
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', free);
    window.addEventListener('resize', resize);
    return () => { window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true); window.removeEventListener('blur', free); window.removeEventListener('resize', resize); };
  }, []);
  // the page under the editor stays put
  useEffect(() => {
    const was = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    return () => { document.documentElement.style.overflow = was; };
  }, []);

  // ---- render
  const k = 1 / view.s; // one screen px in page px
  const hs = 16 * k;    // a corner handle
  const grab = (wide ? 16 : 30) * k; // the touch area around handles and sides
  const handle = (part: Part, st: CSSProperties, vis: CSSProperties) => (
    <div key={part} data-h={part} style={{ position: 'absolute', ...st, cursor: `${part === 'n' || part === 's' ? 'ns' : part === 'e' || part === 'w' ? 'ew' : part === 'ne' || part === 'sw' ? 'nesw' : 'nwse'}-resize`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ background: '#fff', border: `${1.5 * k}px solid #111`, borderRadius: 3 * k, pointerEvents: 'none', ...vis }} />
    </div>
  );
  const bw = cur ? cur.b[2] - cur.b[0] : 0;
  const bh = cur ? cur.b[3] - cur.b[1] : 0;
  const side = { w: Math.min(44 * k, bw * 0.4), h: 6 * k };
  const showTools = toolsOk && tools;
  const idx = sel ? order.indexOf(sel) + 1 : 0;
  const nav = wide && navOk;
  const scr = size();
  const handBtn = <Btn icon={<PanToolOutlined />} onClick={() => setHand(!hand)} on={hand} label="Hand: every drag and the arrows move the page (H; or hold Space, or the middle button)" />;

  return (
    <Box data-mk-editor sx={{ position: 'fixed', inset: 0, zIndex: Z_EDITOR, bgcolor: BG, color: FG, display: 'flex', flexDirection: wide ? 'row' : 'column', userSelect: 'none', WebkitUserSelect: 'none' }}>
      <Box sx={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {/* top bar */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6, pl: 0.5, pr: 0.75, height: 46, flexShrink: 0, bgcolor: BAR, borderBottom: `1px solid ${BD}` }}>
          <Btn kind="ghost" icon={<CloseIcon />} onClick={close} label="Cancel (Esc)" />
          <Typography noWrap sx={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: 700 }}>
            {cur ? cur.n || 'New card' : 'Frames'}<Box component="span" sx={{ color: DIM, fontWeight: 400 }}> · page {page + 1}{idx ? `, ${idx} of ${order.length}` : ''}</Box>
          </Typography>
          {toolsOk && <Btn icon={<BuildOutlined />} onClick={() => setTools(!tools)} on={tools} label="The tool panel" />}
          <Btn kind="primary" icon={<CheckIcon />} onClick={done} label="Save the frames (Enter)">Done</Btn>
        </Box>
        {/* the page */}
        <Box
          ref={vp} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
          onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }} onContextMenu={(e) => e.preventDefault()}
          data-hand={hand || space ? 1 : undefined} data-pan={panning ? 1 : undefined}
          sx={{
            position: 'relative', flex: 1, minHeight: 0, overflow: 'hidden', touchAction: pageScale > 1.01 ? 'pinch-zoom' : 'none', cursor: draw ? 'crosshair' : 'grab',
            '&[data-hand], &[data-hand] *': { cursor: 'grab !important' }, '&[data-pan], &[data-pan] *': { cursor: 'grabbing !important' },
          }}
        >
          <div style={{ position: 'absolute', left: 0, top: 0, width: p.w, height: p.h, transformOrigin: '0 0', transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})`, willChange: 'transform' }}>
            <PageTiles m={m} page={page} />
            {boxes.map((b) => {
              const on = b.id === sel;
              return (
                <div key={b.id} data-fb={b.id} style={{
                  position: 'absolute', left: b.b[0], top: b.b[1], width: b.b[2] - b.b[0], height: b.b[3] - b.b[1], boxSizing: 'border-box',
                  outline: `${(on ? 2.5 : 1.5) * k}px ${on ? 'solid' : 'dashed'} ${on ? '#fff' : b.fresh ? OK : 'rgba(255,255,255,.85)'}`,
                  boxShadow: `0 0 0 ${(on ? 4.5 : 1.5) * k}px rgba(0,0,0,${on ? 0.6 : 0.5})`,
                  background: on ? 'rgba(255,255,255,.07)' : 'transparent', cursor: on ? 'move' : 'pointer',
                }} />
              );
            })}
            {cur && !split && !shape && (
              <div style={{ position: 'absolute', left: cur.b[0], top: cur.b[1], width: bw, height: bh, pointerEvents: 'none' }}>
                <div style={{ position: 'absolute', inset: 0, pointerEvents: 'auto' }} data-fb={cur.id} />
                {/* sides first, corners over them */}
                {handle('n', { left: grab / 2, right: grab / 2, top: -grab / 2, height: grab, pointerEvents: 'auto' }, { width: side.w, height: side.h })}
                {handle('s', { left: grab / 2, right: grab / 2, bottom: -grab / 2, height: grab, pointerEvents: 'auto' }, { width: side.w, height: side.h })}
                {handle('w', { top: grab / 2, bottom: grab / 2, left: -grab / 2, width: grab, pointerEvents: 'auto' }, { width: side.h, height: Math.min(44 * k, bh * 0.4) })}
                {handle('e', { top: grab / 2, bottom: grab / 2, right: -grab / 2, width: grab, pointerEvents: 'auto' }, { width: side.h, height: Math.min(44 * k, bh * 0.4) })}
                {handle('nw', { left: -grab / 2, top: -grab / 2, width: grab, height: grab, pointerEvents: 'auto' }, { width: hs, height: hs })}
                {handle('ne', { right: -grab / 2, top: -grab / 2, width: grab, height: grab, pointerEvents: 'auto' }, { width: hs, height: hs })}
                {handle('sw', { left: -grab / 2, bottom: -grab / 2, width: grab, height: grab, pointerEvents: 'auto' }, { width: hs, height: hs })}
                {handle('se', { right: -grab / 2, bottom: -grab / 2, width: grab, height: grab, pointerEvents: 'auto' }, { width: hs, height: hs })}
              </div>
            )}
            {shapeOk && boxes.filter((b) => b.sh && b.sh.length >= 2 && (b.id !== sel || !shape)).map((b) => (
              <svg key={`sh-${b.id}`} style={{ position: 'absolute', left: b.b[0], top: b.b[1], width: b.b[2] - b.b[0], height: b.b[3] - b.b[1], overflow: 'visible', pointerEvents: 'none' }} viewBox="0 0 100 100" preserveAspectRatio="none">
                <polygon points={b.sh!.map(([x, y]) => `${x},${y}`).join(' ')} fill="rgba(255,179,0,.12)" stroke="#ffb300" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeDasharray="5 4" />
              </svg>
            ))}
            {cur && shape && (
              <div style={{ position: 'absolute', left: cur.b[0], top: cur.b[1], width: bw, height: bh, cursor: 'crosshair' }}>
                <svg style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'visible', pointerEvents: 'none' }} viewBox="0 0 100 100" preserveAspectRatio="none">
                  {cur.sh && cur.sh.length >= 2 && <polygon points={cur.sh.map(([x, y]) => `${x},${y}`).join(' ')} fill="rgba(255,179,0,.18)" stroke="#ffb300" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />}
                </svg>
                {(cur.sh ?? []).map(([x, y], i) => (
                  <div key={i} data-pt={i} title="Drag; right click or double tap removes it"
                    onContextMenu={(e) => { e.preventDefault(); dropPoint(i); }} onDoubleClick={() => dropPoint(i)}
                    style={{ position: 'absolute', left: `${x}%`, top: `${y}%`, width: grab, height: grab, transform: 'translate(-50%,-50%)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'move' }}>
                    <div style={{ width: hs * 0.8, height: hs * 0.8, borderRadius: '50%', background: '#ffb300', border: `${1.5 * k}px solid #111`, pointerEvents: 'none' }} />
                  </div>
                ))}
              </div>
            )}
            {cur && split && (
              <div data-h="split" style={{
                position: 'absolute', cursor: split.axis === 'h' ? 'ns-resize' : 'ew-resize', display: 'flex', alignItems: 'center', justifyContent: 'center',
                ...(split.axis === 'h'
                  ? { left: cur.b[0], width: bw, top: cur.b[1] + split.at - grab / 2, height: grab }
                  : { top: cur.b[1], height: bh, left: cur.b[0] + split.at - grab / 2, width: grab }),
              }}>
                <div style={{ background: BAD, boxShadow: `0 0 0 ${1 * k}px rgba(0,0,0,.6)`, ...(split.axis === 'h' ? { width: '100%', height: 2.5 * k } : { height: '100%', width: 2.5 * k }) }} />
              </div>
            )}
          </div>
          {/* what the next drag does */}
          {(draw || split || hand || (shape && cur)) && (
            <Box sx={{ position: 'absolute', left: '50%', top: 10, transform: 'translateX(-50%)', px: 1.25, height: 28, display: 'flex', alignItems: 'center', borderRadius: '7px', bgcolor: BAR, border: `1px solid ${BD}`, fontSize: 12.5, fontWeight: 600, pointerEvents: 'none', whiteSpace: 'nowrap', maxWidth: 'calc(100% - 16px)' }}>
              {draw ? 'Drag a frame around the card (or just tap its middle)' : split ? 'Move the red line, then Cut' : hand ? 'Hand: a drag moves the page' : 'Shape: tap inside the frame to add a corner, drag corners, right click / double tap removes one'}
            </Box>
          )}
          {!showTools && (
            <Box data-nopan sx={{ position: 'absolute', right: 10, bottom: 'calc(env(safe-area-inset-bottom) + 10px)', display: 'flex', gap: 0.6, p: 0.5, borderRadius: '10px', bgcolor: BAR, border: `1px solid ${BD}` }}>
              {handBtn}
              {cur && <Btn kind="danger" icon={<DeleteOutline />} onClick={remove} label="Remove this frame (Delete)" />}
              {shapeOk && cur && <Btn icon={<PentagonOutlined />} onClick={() => setShape(!shape)} on={shape} label="The card's shape: corners of a polygon">Shape</Btn>}
              <Btn icon={<AddIcon />} onClick={() => setDraw(!draw)} on={draw} label="Draw a new card (hold Z and drag)">New card</Btn>
            </Box>
          )}
        </Box>
      </Box>
      {/* the tool panel: under the thumb on a phone, a column on a PC */}
      {showTools && (
        <Box sx={{
          flexShrink: 0, bgcolor: BAR, display: 'flex', flexDirection: 'column', px: 1,
          ...(wide ? { width: 304, borderLeft: `1px solid ${BD}`, overflowY: 'auto' } : { borderTop: `1px solid ${BD}`, pb: 'calc(env(safe-area-inset-bottom) + 4px)' }),
        }}>
          {split ? (
            <TRow label="Split" first>
              <Btn kind="primary" icon={<ContentCut />} onClick={cut} label="Cut here (R)">Cut here</Btn>
              <Btn onClick={() => setSplit(null)} label="Cancel the split (Esc)">Cancel</Btn>
              {!wide && <Pad step={step} />}
            </TRow>
          ) : (
            <>
              {nav && (
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.25, py: 1, alignItems: 'flex-start', borderBottom: `1px solid ${BD}` }}>
                  <Navigator m={m} page={page} view={view} vw={scr.w} vh={scr.h} boxes={boxes} sel={sel} onGo={goTo} />
                  <Box sx={{ flex: 1, minWidth: 150, display: 'flex', flexDirection: 'column', gap: 0.6 }}>
                    <Label>Navigator</Label>
                    <Box sx={{ display: 'flex', gap: 0.6 }}>
                      <Btn icon={<ZoomOut />} onClick={() => zoomAt(1 / 1.4)} label="Zoom out (−, or the wheel)" />
                      <Btn grow onClick={zoom100} label="Real size, 100 % (Shift+0)" sx={{ fontVariantNumeric: 'tabular-nums' }}>{Math.round(view.s * 100)}%</Btn>
                      <Btn icon={<ZoomIn />} onClick={() => zoomAt(1.4)} label="Zoom in (+, or the wheel)" />
                    </Box>
                    <Btn icon={<FitScreenOutlined />} onClick={fitPage} label="The whole page on screen (Ctrl+0)">Whole page</Btn>
                    <Btn icon={<CenterFocusStrong />} onClick={cycleFocus} off={!cur} label="Zoom on the card, closer, the page’s width (F)">This card</Btn>
                    <Box sx={{ display: 'flex', gap: 0.6 }}>
                      <Btn grow icon={<NavigateBefore />} onClick={() => go(-1)} label="Previous card (Shift+Tab)" />
                      <Btn grow icon={<NavigateNext />} onClick={() => go(1)} label="Next card (Tab)" />
                    </Box>
                    <Typography sx={{ fontSize: 11.5, color: DIM, fontVariantNumeric: 'tabular-nums' }}>{idx ? `card ${idx} of ${order.length}` : `${order.length} cards`}</Typography>
                  </Box>
                </Box>
              )}
              <TRow label="Arrows" first>
                <Seg value={mode} onChange={setMode} options={[['move', 'Move'], ['grow', 'Grow'], ['shrink', 'Shrink']]} />
                <Btn onClick={() => setBig(!big)} on={big} label="Steps of 10 px (Shift)">×10</Btn>
              </TRow>
              <TRow label="" join>
                <Pad begin={() => { if (!hand && selRef.current) keep(); }} step={step} />
                {handBtn}
              </TRow>
              {!nav && <TRow label="View">
                <Btn icon={<ZoomOut />} onClick={() => zoomAt(1 / 1.4)} label="Zoom out" />
                <Btn icon={<ZoomIn />} onClick={() => zoomAt(1.4)} label="Zoom in" />
                <Btn icon={<CenterFocusStrong />} onClick={cycleFocus} label="Zoom on the card, closer, the whole page (F)" />
                <Btn icon={<NavigateBefore />} onClick={() => go(-1)} label="Previous card (Shift+Tab)" />
                <Btn icon={<NavigateNext />} onClick={() => go(1)} label="Next card (Tab)" />
              </TRow>}
              <TRow label="Card">
                <Btn icon={<AddIcon />} onClick={() => setDraw(!draw)} on={draw} label="Draw a new card (hold Z and drag)">New</Btn>
                <Btn icon={<ContentCopy />} onClick={dup} off={!cur} label="Duplicate (Ctrl+D)" />
                <Btn icon={<HorizontalSplitOutlined />} onClick={() => startSplit('h')} off={!cur} label="Split across (R, then R to cut)" />
                <Btn icon={<VerticalSplitOutlined />} onClick={() => startSplit('v')} off={!cur} label="Split down (T, then R to cut)" />
                <Btn kind="danger" icon={<DeleteOutline />} onClick={remove} off={!cur} label="Remove the frame (Delete)" />
              </TRow>
              {shapeOk && <TRow label="Shape">
                <Btn icon={<PentagonOutlined />} onClick={() => setShape(!shape)} on={shape} off={!cur} label="Edit the card's outline as a polygon: tap inside to add corners">Corners</Btn>
                <Btn icon={<CropSquare />} onClick={() => { if (cur?.sh) { keep(); patchSh(cur.id, undefined); } }} off={!cur?.sh} label="Back to the plain frame">Plain</Btn>
                {cur?.sh && <Typography noWrap sx={{ fontSize: 11.5, color: DIM, ml: 0.5 }}>{cur.sh.length} corners{cur.sh.length < 3 ? ' – needs 3' : ''}</Typography>}
              </TRow>}
              <TRow label="History">
                <Btn icon={<UndoIcon />} onClick={undo} off={!past.current.length} label="Undo (Ctrl+Z)" />
                <Btn icon={<RedoIcon />} onClick={redo} off={!future.current.length} label="Redo (Ctrl+Shift+Z)" />
                {cur && <Typography noWrap sx={{ fontSize: 11.5, color: DIM, ml: 0.5, fontVariantNumeric: 'tabular-nums' }}>{bw} × {bh} px</Typography>}
              </TRow>
              {wide && (
                <Typography sx={{ fontSize: 11, color: DIM, opacity: 0.75, lineHeight: 1.5, py: 0.9, borderTop: `1px solid ${BD}` }}>
                  Mouse: drag a card to move it · middle button or Space + drag moves the page · wheel zooms · Ctrl + drag copies · Shift keeps the line<br />
                  Keys: arrows or WASD · Shift ×10 · E move / shrink / grow · Tab next · F zoom on the card · Ctrl+0 whole page · Shift+0 100 % · H hand · Z + drag new · Ctrl+D copy · R / T split · Del remove · Ctrl+Z undo
                </Typography>
              )}
            </>
          )}
        </Box>
      )}
    </Box>
  );
}

// The page in small, as a picture editor's navigator: the frames, the selected one filled, the part on screen boxed
// in red. A press moves the view there; the red box can be dragged. As tall as the panel can spare.
const NAV_W = 284;
function Navigator({ m, page, view, vw, vh, boxes, sel, onGo }: { m: BundleManifest; page: number; view: View; vw: number; vh: number; boxes: FBox[]; sel: string | null; onGo: (px: number, py: number) => void }) {
  const p = m.pages[page];
  const el = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const maxH = Math.max(140, Math.min(560, window.innerHeight - 400));
  const k = Math.min(NAV_W / p.w, maxH / p.h);
  const sx = -view.x / view.s; const sy = -view.y / view.s; const sw = vw / view.s; const sh = vh / view.s; // on screen, page px
  const at = (e: RPointerEvent): [number, number] => { const r = el.current!.getBoundingClientRect(); return [(e.clientX - r.left) / k, (e.clientY - r.top) / k]; };
  const down = (e: RPointerEvent) => {
    e.preventDefault();
    el.current?.setPointerCapture?.(e.pointerId);
    const [px, py] = at(e);
    const inside = px >= sx && px <= sx + sw && py >= sy && py <= sy + sh;
    drag.current = inside ? { dx: px - (sx + sw / 2), dy: py - (sy + sh / 2) } : { dx: 0, dy: 0 }; // the box is dragged by where it was caught
    if (!inside) onGo(px, py);
  };
  const move = (e: RPointerEvent) => { if (!drag.current) return; const [px, py] = at(e); onGo(px - drag.current.dx, py - drag.current.dy); };
  const up = () => { drag.current = null; };
  return (
    <div ref={el} data-mk-nav onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      style={{ position: 'relative', width: p.w * k, height: p.h * k, overflow: 'hidden', borderRadius: 4, background: '#1a1a1a', cursor: 'pointer', touchAction: 'none', flexShrink: 0 }}>
      <img src={fileUrl(m.key, p.thumb)} alt="" draggable={false} style={{ display: 'block', width: '100%', height: '100%', opacity: 0.8, pointerEvents: 'none' }} />
      {boxes.map((b) => (
        <div key={b.id} style={{
          position: 'absolute', left: b.b[0] * k, top: b.b[1] * k, width: (b.b[2] - b.b[0]) * k, height: (b.b[3] - b.b[1]) * k, boxSizing: 'border-box', pointerEvents: 'none',
          border: `1px solid ${b.id === sel ? '#fff' : 'rgba(255,255,255,.45)'}`, background: b.id === sel ? 'rgba(255,255,255,.45)' : 'transparent',
        }} />
      ))}
      <div style={{ position: 'absolute', left: sx * k, top: sy * k, width: Math.max(6, sw * k), height: Math.max(6, sh * k), boxSizing: 'border-box', border: `2px solid ${ACCENT}`, background: 'rgba(252,52,71,.14)', pointerEvents: 'none' }} />
    </div>
  );
}

// one line of the tool panel: a label column, the tools, the keys on a PC. join: continues the line above
function TRow({ label, children, first, join }: { label: string; children: ReactNode; first?: boolean; join?: boolean }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6, py: 0.75, ...(join ? { pt: 0 } : first ? {} : { borderTop: `1px solid ${BD}` }) }}>
      <Label sx={{ width: 50, flexShrink: 0 }}>{label}</Label>
      {children}
    </Box>
  );
}

// four arrows; holding one repeats
function Pad({ step, begin }: { step: (dx: number, dy: number) => void; begin?: () => void }) {
  const t = useRef<number | null>(null);
  const fn = useRef(step); fn.current = step;
  const stop = () => { if (t.current != null) { window.clearInterval(t.current); window.clearTimeout(t.current); t.current = null; } };
  useEffect(() => stop, []);
  const start = (dx: number, dy: number) => {
    stop();
    begin?.();
    fn.current(dx, dy);
    t.current = window.setTimeout(() => { t.current = window.setInterval(() => fn.current(dx, dy), 55); }, 320);
  };
  const b = (icon: ReactElement, dx: number, dy: number, label: string, i: number) => (
    <ButtonBase
      aria-label={label} title={label} onPointerDown={(e) => { e.preventDefault(); start(dx, dy); }} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      sx={{ width: 40, height: 34, color: FG, bgcolor: BTN_BG, borderLeft: i ? `1px solid ${BTN_BD}` : 0, touchAction: 'none', '&:active': { bgcolor: 'rgba(255,255,255,.2)' }, '& svg': { fontSize: 18 } }}
    >{icon}</ButtonBase>
  );
  return (
    <Box sx={{ display: 'flex', flexShrink: 0, borderRadius: '7px', overflow: 'hidden', border: `1px solid ${BTN_BD}` }}>
      {b(<ArrowBack />, -1, 0, 'Left (A)', 0)}{b(<ArrowUpward />, 0, -1, 'Up (W)', 1)}{b(<ArrowDownward />, 0, 1, 'Down (S)', 2)}{b(<ArrowForward />, 1, 0, 'Right (D)', 3)}
    </Box>
  );
}
