// One page of a static game in viewer v2. The box has the exact aspect ratio from the manifest, so
// the column never jumps and unloaded pages cost nothing. Layers, bottom to top:
// thumb (blurred placeholder) → tiles (lazy, dwell) → invisible SVG text (native find / select /
// copy) → translation overlay → note boxes/pins → editor outlines / note-drawing surface.
// Everything inside is positioned in % of the page and sized in cqw, so zoom modes need no relayout.
// Lab2: `hd` swaps the tiles for the whole original (bundle v2 keeps only a ≤1920 tier + original).

import { memo, PointerEvent as RPointerEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Box as MuiBox } from '@mui/material';
import {
  BundlePage, fetchBundleJson, fileUrl, OverlayPatch, PageText, PageTr,
} from '../StaticViewer/bundle';
import { layoutPage, OVERLAY_FONT, OverlayPara } from '../StaticViewer/overlay';
import { useLazyTile, useNear } from '../StaticViewer/useLazyTile';
import type { PageNote } from '../StaticViewer/notes';
import type { PageHighlight, ViewMode } from '../StaticViewer/StaticPage';
import { Box4, choose, Cost, costsIn } from './picks';
import { LayoutOverlay, LayoutTool, OverlayProps } from './LayoutEditor';
import type { PxBox } from './layoutPixels';
import type { PickEntry } from './tracker';

export type PickAction = { remove: string } | { add: { page: number; b: Box4; label: string; costs: Cost[] } };

// Widest tile tier of a page (v1 bundles: up to the original; v2: ≤1920).
export function tileTierW(page: BundlePage): number {
  return Math.max(...page.tiles.flatMap((t) => Object.keys(t.src).map(Number)));
}

// Whole original instead of tiles: one lazily loaded <img>, dropped again far off-screen.
// Tiles stay underneath until it has decoded (onReady), so switching never flashes the thumb.
const Original = memo(function Original({ bundleKey, page, eager, onReady }: { bundleKey: string; page: BundlePage; eager: boolean; onReady: (v: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const load = useLazyTile(ref, eager);
  useEffect(() => { if (!load) onReady(false); }, [load, onReady]);
  return (
    <div ref={ref} style={{ position: 'absolute', inset: 0 }}>
      {load && (
        <img
          src={fileUrl(bundleKey, page.orig)} width={page.w} height={page.h} alt="" draggable={false} decoding="async"
          onLoad={() => onReady(true)}
          style={{ display: 'block', width: '100%', height: '100%', userSelect: 'none' }}
        />
      )}
    </div>
  );
});

interface TileProps {
  bundleKey: string;
  page: BundlePage;
  tileIdx: number;
  top: number; // original px above this tile
  eager: boolean;
  sizes: string;
}

const Tile = memo(function Tile({ bundleKey, page, tileIdx, top: y0, eager, sizes }: TileProps) {
  const ref = useRef<HTMLDivElement>(null);
  const load = useLazyTile(ref, eager);
  const tile = page.tiles[tileIdx];
  const tiers = Object.keys(tile.src).map(Number).sort((a, b) => a - b);
  const srcSet = tiers.map((w) => `${fileUrl(bundleKey, tile.src[String(w)])} ${w}w`).join(', ');
  const top = tiers[tiers.length - 1];
  const tileH = Math.max(1, Math.round((tile.h * top) / page.w));
  return (
    // placed in % of the page: stacked aspect-ratio boxes drift by a rounding pixel per tile
    <div ref={ref} style={{ position: 'absolute', left: 0, width: '100%', top: pct(y0, page.h), height: pct(tile.h, page.h) }}>
      {load && (
        <img
          src={fileUrl(bundleKey, tile.src[String(tiers[0])])}
          srcSet={srcSet}
          sizes={sizes}
          width={top}
          height={tileH}
          alt=""
          draggable={false}
          decoding="async"
          // lowercase: this React version doesn't map fetchPriority
          {...{ fetchpriority: eager ? 'high' : 'auto' }}
          style={{ display: 'block', width: '100%', height: '100%', userSelect: 'none' }}
        />
      )}
    </div>
  );
});

interface Props {
  bundleKey: string;
  page: BundlePage;
  idx: number;
  mode: ViewMode;
  sizes: string;
  lang: string | null; // null = original
  trFile: string | null;
  patchFor: (key: string) => OverlayPatch | undefined;
  patchVersion: number; // bump → relayout
  peek: boolean;
  editing: boolean;
  // Translation desk pick mode: every paragraph box is clickable → onPick("page.para").
  onPick?: (key: string) => void;
  selectedPara: string | null;
  onSelectPara: (key: string | null, para?: OverlayPara) => void;
  onDraft: (key: string, patch: OverlayPatch) => void;
  notes: PageNote[];
  notesVisible: boolean;
  activeNote: string | null;
  onNoteClick: (id: string) => void;
  drawingNote: boolean;
  onNoteRect: (page: number, b: [number, number, number, number]) => void;
  highlight: PageHighlight | null;
  pageRef?: (idx: number, el: HTMLDivElement | null) => void;
  hd: boolean;
  picks: PickEntry[];
  // the mark whose box is being fixed by hand (corner handles), and where the new box goes
  adjusting: string | null;
  onAdjustBox: (id: string, b: Box4) => void;
  picking: boolean;
  onPickToggle: (a: PickAction) => void;
  // shared card layout of this page (null = the bundle's auto cards) and the layout editor
  layoutBoxes: PxBox[] | null;
  layout: LayoutCtl | null;
  layoutRenderer?: React.ComponentType<OverlayProps>;
}

export interface LayoutCtl {
  tool: LayoutTool;
  sel: { page: number; i: number } | null;
  onTap: (page: number, x: number, y: number, hit: number) => void;
  onDraw: (page: number, b: PxBox) => void;
  onGrab: (page: number) => void;
  onMove: (page: number, i: number, b: PxBox) => void;
  onAuto: (page: number, boxes: PxBox[]) => void;
}

function iou(a: number[], b: number[]) {
  const iw = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const ih = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const i = iw * ih;
  const u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i;
  return u > 0 ? i / u : 0;
}

// Hand fix of a mark's box: drag the inside to move, a corner to resize. Edges snap to the
// detected cards' edges within a few pixels, so "exactly this card" takes one rough drag.
function AdjustBox({ b, pageEl, cards, w, h, onChange }: {
  b: Box4; pageEl: HTMLDivElement | null; cards: number[][] | null; w: number; h: number; onChange: (b: Box4) => void;
}) {
  const start = (e: RPointerEvent, mode: 'move' | 'tl' | 'tr' | 'bl' | 'br') => {
    if (!pageEl) return;
    e.stopPropagation();
    e.preventDefault();
    const rect = pageEl.getBoundingClientRect();
    const x0 = e.clientX; const y0 = e.clientY; const b0 = [...b];
    const xs = (cards ?? []).flatMap((c) => [c[0] / w, c[2] / w]);
    const ys = (cards ?? []).flatMap((c) => [c[1] / h, c[3] / h]);
    const snap = (v: number, opts: number[], px: number) => {
      const tol = 10 / px;
      let best = v; let d = tol;
      for (const o of opts) if (Math.abs(o - v) < d) { d = Math.abs(o - v); best = o; }
      return best;
    };
    const cl = (v: number) => Math.min(1, Math.max(0, v));
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0) / rect.width; const dy = (ev.clientY - y0) / rect.height;
      let n = [...b0];
      if (mode === 'move') {
        const bw = b0[2] - b0[0]; const bh = b0[3] - b0[1];
        const nx = Math.min(1 - bw, Math.max(0, b0[0] + dx)); const ny = Math.min(1 - bh, Math.max(0, b0[1] + dy));
        n = [nx, ny, nx + bw, ny + bh];
      } else {
        if (mode === 'tl' || mode === 'bl') n[0] = snap(cl(b0[0] + dx), xs, rect.width);
        if (mode === 'tr' || mode === 'br') n[2] = snap(cl(b0[2] + dx), xs, rect.width);
        if (mode === 'tl' || mode === 'tr') n[1] = snap(cl(b0[1] + dy), ys, rect.height);
        if (mode === 'bl' || mode === 'br') n[3] = snap(cl(b0[3] + dy), ys, rect.height);
        const min = 24 / rect.width;
        if (n[2] - n[0] < min || n[3] - n[1] < min) return;
      }
      onChange([n[0], n[1], n[2], n[3]]);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const handle = (mode: 'tl' | 'tr' | 'bl' | 'br', st: React.CSSProperties) => (
    // 44px touch target around a visible 18px knob
    <div onPointerDown={(e) => start(e, mode)} style={{ position: 'absolute', width: 44, height: 44, margin: -22, touchAction: 'none', cursor: 'nwse-resize', display: 'flex', alignItems: 'center', justifyContent: 'center', ...st }}>
      <div style={{ width: 18, height: 18, borderRadius: 9, background: '#3ddc84', border: '2px solid #06210f', boxShadow: '0 1px 4px rgba(0,0,0,.6)' }} />
    </div>
  );
  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 3 }}>
      <div
        onPointerDown={(e) => start(e, 'move')}
        style={{
          position: 'absolute', left: `${b[0] * 100}%`, top: `${b[1] * 100}%`, width: `${(b[2] - b[0]) * 100}%`, height: `${(b[3] - b[1]) * 100}%`,
          border: '2px dashed #3ddc84', background: 'rgba(61,220,132,.18)', borderRadius: 6, touchAction: 'none', cursor: 'move',
        }}
      >
        {handle('tl', { left: 0, top: 0 })}
        {handle('tr', { right: 0, top: 0, cursor: 'nesw-resize' })}
        {handle('bl', { left: 0, bottom: 0, cursor: 'nesw-resize' })}
        {handle('br', { right: 0, bottom: 0 })}
      </div>
    </div>
  );
}

function pct(v: number, total: number) {
  return `${(v / total) * 100}%`;
}

function StaticPage(props: Props) {
  const {
    bundleKey, page, idx, mode, sizes, lang, trFile, patchFor, patchVersion, peek, editing, onPick,
    selectedPara, onSelectPara, onDraft, notes, notesVisible, activeNote, onNoteClick, drawingNote,
    onNoteRect, highlight, pageRef, hd, picks, picking, onPickToggle, adjusting, onAdjustBox, layoutBoxes, layout,
  } = props;
  const LayoutRenderer = props.layoutRenderer ?? LayoutOverlay;
  const boxRef = useRef<HTMLDivElement>(null);
  const near = useNear(boxRef);
  const [text, setText] = useState<PageText | null>(null);
  // kept when the page scrolls far away: only a different file (language) drops it
  const [trState, setTrState] = useState<{ file: string; data: PageTr } | null>(null);
  const tr = trState && trState.file === trFile ? trState.data : null;
  const [origReady, setOrigReady] = useState(false);
  useEffect(() => { if (!hd) setOrigReady(false); }, [hd]);
  const tileTops = useMemo(() => {
    let y = 0;
    return page.tiles.map((t) => { const v = y; y += t.h; return v; });
  }, [page.tiles]);
  const [peekKey, setPeekKey] = useState<string | null>(null);
  // card boxes: only fetched once the reader marks choices on this page
  const [cards, setCards] = useState<number[][] | null>(null);
  const wantCards = (picking || !!adjusting || !!layout) && near && !!page.cards && !cards;
  useEffect(() => {
    if (!wantCards || !page.cards) return undefined;
    let off = false;
    fetchBundleJson<number[][]>(bundleKey, page.cards).then((c) => !off && setCards(Array.isArray(c) ? c : [])).catch(() => !off && setCards([]));
    return () => { off = true; };
  }, [wantCards, bundleKey, page.cards]);
  // the shared layout wins over the auto cards for taps, outlines and snapping
  const boxes: number[][] | null = layoutBoxes ?? cards;
  const onAuto = layout?.onAuto;
  useEffect(() => { if (onAuto && cards) onAuto(idx, cards as PxBox[]); }, [onAuto, cards, idx]);

  useEffect(() => {
    if (!near || !page.text || text) return;
    let off = false;
    fetchBundleJson<PageText>(bundleKey, page.text).then((t) => !off && setText(t)).catch(() => {});
    return () => { off = true; };
  }, [near, page.text, bundleKey, text]);

  const haveTr = !!tr;
  useEffect(() => {
    if (!near || !trFile || haveTr) return;
    let off = false;
    fetchBundleJson<PageTr>(bundleKey, trFile).then((t) => !off && setTrState({ file: trFile, data: t })).catch(() => {});
    return () => { off = true; };
  }, [near, trFile, bundleKey, haveTr]);

  const overlay = useMemo<OverlayPara[] | null>(() => {
    if (!text || !lang) return null;
    if (trFile && !tr) return null;
    return layoutPage(idx, page.w, page.h, text, tr, lang, patchFor);
    // patchVersion stands in for patchFor identity changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, tr, lang, trFile, idx, page.w, page.h, patchVersion]);

  // ---- editor drag / resize ----
  const drag = useRef<{
    key: string; kind: 'move' | 'resize'; x: number; y: number; p0: OverlayPatch;
    bbox: [number, number, number, number]; rw: number; rh: number;
  } | null>(null);

  const startDrag = (e: RPointerEvent, para: OverlayPara, kind: 'move' | 'resize') => {
    e.stopPropagation();
    e.preventDefault();
    onSelectPara(para.key, para);
    const rect = boxRef.current?.getBoundingClientRect();
    if (!rect) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    drag.current = {
      key: para.key, kind, x: e.clientX, y: e.clientY, p0: { ...(patchFor(para.key) ?? {}) },
      bbox: [para.bbox[0] / page.w, para.bbox[1] / page.h, para.bbox[2] / page.w, para.bbox[3] / page.h],
      rw: rect.width, rh: rect.height,
    };
  };
  const moveDrag = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const ddx = (e.clientX - d.x) / d.rw;
    const ddy = (e.clientY - d.y) / d.rh;
    const r4 = (v: number) => Math.round(v * 10000) / 10000;
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    let next: OverlayPatch;
    if (d.kind === 'resize') {
      const { dx: _dx, dy: _dy, ...rest } = d.p0;
      void _dx; void _dy;
      const [x0, y0, x1, y1] = d.bbox;
      next = { ...rest, box: [r4(x0), r4(y0), r4(clamp(Math.max(x0 + 0.01, x1 + ddx))), r4(clamp(Math.max(y0 + 0.004, y1 + ddy)))] };
    } else if (d.p0.box) {
      const [x0, y0, x1, y1] = d.p0.box;
      next = { ...d.p0, box: [r4(clamp(x0 + ddx)), r4(clamp(y0 + ddy)), r4(clamp(x1 + ddx)), r4(clamp(y1 + ddy))] };
    } else {
      next = { ...d.p0, dx: r4((d.p0.dx ?? 0) + ddx), dy: r4((d.p0.dy ?? 0) + ddy) };
    }
    onDraft(d.key, next);
  };
  const endDrag = () => { drag.current = null; };

  // ---- note drawing ----
  const noteDraw = useRef<{ x: number; y: number; rect: DOMRect } | null>(null);
  const pickDraw = useRef<{ x: number; y: number; rect: DOMRect; moved: boolean } | null>(null);
  const [noteRect, setNoteRect] = useState<[number, number, number, number] | null>(null);
  const frac = (e: { clientX: number; clientY: number }, rect: DOMRect): [number, number] => [
    Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
    Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
  ];

  const hl = highlight && highlight.page === idx ? highlight : null;
  const pageNotes = notesVisible ? notes : [];

  return (
    <MuiBox
      ref={(el: HTMLDivElement | null) => {
        (boxRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
        pageRef?.(idx, el);
      }}
      data-page={idx}
      sx={{
        position: 'relative',
        width: mode === 'orig' ? `${page.w}px` : mode === 'wide' ? '100%' : `min(100%, ${page.w}px)`,
        flexShrink: 0,
        aspectRatio: `${page.w} / ${page.h}`,
        containerType: 'inline-size',
        // the thumb only near the screen: a 300-page game would otherwise fetch 300 of them at once
        backgroundImage: near ? `url("${fileUrl(bundleKey, page.thumb)}")` : undefined,
        backgroundSize: '100% 100%',
        backgroundColor: '#1a1a1a',
        overflow: 'hidden',
        '& .sv-peek .sv-ln': { opacity: 0 },
      }}
    >
      {!(hd && origReady) && page.tiles.map((_, i) => (
        <Tile key={i} bundleKey={bundleKey} page={page} tileIdx={i} top={tileTops[i]} eager={idx === 0 && i === 0} sizes={sizes} />
      ))}
      {hd && <Original bundleKey={bundleKey} page={page} eager={idx === 0} onReady={setOrigReady} />}

      {near && text && (
        <svg
          viewBox={`0 0 ${page.w} ${page.h}`}
          preserveAspectRatio="none"
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', userSelect: 'text', cursor: 'text' }}
          aria-hidden={lang ? true : undefined}
        >
          {text.lines.map((l, i) => {
            const h = l.b[3] - l.b[1];
            return (
              <text
                key={i}
                x={l.b[0]}
                y={l.b[3] - h * 0.18}
                fontSize={h * 0.82}
                textLength={Math.max(1, l.b[2] - l.b[0])}
                lengthAdjust="spacingAndGlyphs"
                fill="transparent"
                style={{ fontFamily: 'Arial, sans-serif', whiteSpace: 'pre' }}
              >
                {l.t + ' '}
              </text>
            );
          })}
        </svg>
      )}

      {near && overlay && (
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
          {overlay.map((p) =>
            p.skipped ? null : (
              <div
                key={p.key}
                className={peek && peekKey === p.key && !editing ? 'sv-peek' : undefined}
                onMouseEnter={peek ? () => setPeekKey(p.key) : undefined}
                onMouseLeave={peek ? () => setPeekKey((k) => (k === p.key ? null : k)) : undefined}
              >
                {p.lines.map((l, i) => (
                  <div
                    key={i}
                    className="sv-ln"
                    style={{
                      position: 'absolute',
                      left: pct(l.x0, page.w), top: pct(l.y0, page.h),
                      width: pct(l.x1 - l.x0, page.w), height: pct(l.y1 - l.y0, page.h),
                      background: l.bg, color: l.fg,
                      fontFamily: OVERLAY_FONT, fontSize: `${(l.f / page.w) * 100}cqw`,
                      fontWeight: l.bold ? 700 : 400,
                      lineHeight: 1, display: 'flex', alignItems: 'center',
                      justifyContent: l.align === 'center' ? 'center' : l.align === 'right' ? 'flex-end' : 'flex-start',
                      padding: `0 ${(2 / page.w) * 100}cqw`,
                      whiteSpace: 'pre', overflow: 'visible', pointerEvents: 'auto',
                      transition: 'opacity .15s',
                      boxSizing: 'border-box',
                    }}
                  >
                    <span
                      style={{
                        display: 'inline-block',
                        transform: l.sx !== 1 ? `scaleX(${l.sx})` : undefined,
                        transformOrigin: l.align === 'center' ? '50% 50%' : l.align === 'right' ? '100% 50%' : '0 50%',
                      }}
                    >
                      {l.text}
                    </span>
                  </div>
                ))}
              </div>
            ),
          )}
        </div>
      )}

      {hl && (
        <div
          key={hl.nonce}
          style={{
            position: 'absolute',
            left: pct(hl.box[0], page.w), top: pct(hl.box[1], page.h),
            width: pct(hl.box[2] - hl.box[0], page.w), height: pct(hl.box[3] - hl.box[1], page.h),
            outline: '3px solid #ffb300', borderRadius: 4, pointerEvents: 'none',
            animation: 'svFlash 2.4s ease-out forwards',
          }}
        />
      )}

      {/* marking: what the layout found is outlined, so the reader sees what a tap will take */}
      {picking && boxes && boxes.map((c, i) => (
        <div key={`c${i}`} aria-hidden style={{
          position: 'absolute', left: pct(c[0], page.w), top: pct(c[1], page.h), width: pct(c[2] - c[0], page.w), height: pct(c[3] - c[1], page.h),
          border: '1px dashed rgba(61,220,132,.55)', borderRadius: 4, pointerEvents: 'none',
        }} />
      ))}

      {picks.map((k) => {
        const deltas = k.charges.filter((c) => c.delta).map((c) => `${c.delta > 0 ? '+' : '−'}${Math.abs(c.delta)}`).join(' ');
        return (
          <div
            key={k.id}
            aria-hidden
            style={{
              position: 'absolute', left: `${k.b[0] * 100}%`, top: `${k.b[1] * 100}%`,
              width: `${(k.b[2] - k.b[0]) * 100}%`, height: `${(k.b[3] - k.b[1]) * 100}%`,
              border: '2px solid #3ddc84', background: 'rgba(61,220,132,.13)', borderRadius: 6,
              boxShadow: '0 0 0 1px rgba(0,0,0,.45)', pointerEvents: 'none', opacity: adjusting === k.id ? 0 : 1,
            }}
          >
            <span
              style={{
                position: 'absolute', left: -2, top: -2, transform: 'translateY(-100%)', padding: '1px 6px',
                borderRadius: '6px 6px 6px 0', background: '#3ddc84', color: '#06210f', font: '700 12px/16px system-ui, sans-serif',
                whiteSpace: 'nowrap', boxShadow: '0 1px 3px rgba(0,0,0,.5)',
              }}
            >
              ✓{deltas ? ` ${deltas}` : ''}
            </span>
          </div>
        );
      })}

      {adjusting && picks.some((k) => k.id === adjusting) && (
        <AdjustBox
          b={(picks.find((k) => k.id === adjusting) as PickEntry).b}
          pageEl={boxRef.current} cards={boxes} w={page.w} h={page.h}
          onChange={(b) => onAdjustBox(adjusting, b)}
        />
      )}

      {picking && !adjusting && (
        <div
          // pointer-only surface (no role): marks are listed and editable in the tracker's journal
          style={{ position: 'absolute', inset: 0, cursor: 'pointer', touchAction: 'pan-x pan-y pinch-zoom', WebkitTapHighlightColor: 'transparent' }}
          onPointerDown={(e) => {
            if (e.pointerType !== 'mouse') return;
            const rect = boxRef.current!.getBoundingClientRect();
            const [x, y] = frac(e, rect);
            pickDraw.current = { x, y, rect, moved: false };
            setNoteRect(null);
            // capture: a drag released outside the page still ends here, no stale box left behind
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerCancel={() => { pickDraw.current = null; setNoteRect(null); }}
          onPointerMove={(e) => {
            const d = pickDraw.current;
            if (!d || !(e.buttons & 1)) return;
            const [x, y] = frac(e, d.rect);
            if (!d.moved && Math.hypot((x - d.x) * d.rect.width, (y - d.y) * d.rect.height) < 8) return;
            d.moved = true;
            setNoteRect([Math.min(d.x, x), Math.min(d.y, y), Math.max(d.x, x), Math.max(d.y, y)]);
          }}
          onClick={(e) => {
            const d = pickDraw.current;
            pickDraw.current = null;
            const rect = boxRef.current!.getBoundingClientRect();
            if (d?.moved && noteRect) {
              // mouse-drawn box: prices of the text inside it
              const r = noteRect as Box4;
              setNoteRect(null);
              const c = costsIn(text, page.w, page.h, r);
              onPickToggle({ add: { page: idx, b: r, label: c.label, costs: c.costs } });
              return;
            }
            const [fx, fy] = frac(e, rect);
            const hit = choose(text, boxes, page.w, page.h, fx, fy);
            // tap on a mark = unmark it; except a priced option inside a marked card (a second level)
            const under = picks.filter((k) => fx >= k.b[0] && fx <= k.b[2] && fy >= k.b[1] && fy <= k.b[3]);
            const same = under.find((k) => iou(k.b, hit.b) > 0.6);
            if (same) { onPickToggle({ remove: same.id }); return; }
            if (under.length && hit.kind !== 'option') {
              const smallest = under.sort((a, c) => (a.b[2] - a.b[0]) * (a.b[3] - a.b[1]) - (c.b[2] - c.b[0]) * (c.b[3] - c.b[1]))[0];
              onPickToggle({ remove: smallest.id });
              return;
            }
            onPickToggle({ add: { page: idx, b: hit.b, label: hit.label, costs: hit.costs } });
          }}
        >
          {noteRect && pickDraw.current?.moved && (
            <div style={{ position: 'absolute', left: `${noteRect[0] * 100}%`, top: `${noteRect[1] * 100}%`, width: `${(noteRect[2] - noteRect[0]) * 100}%`, height: `${(noteRect[3] - noteRect[1]) * 100}%`, border: '2px dashed #3ddc84', pointerEvents: 'none' }} />
          )}
        </div>
      )}

      {layout && near && (
        <LayoutRenderer
          idx={idx} w={page.w} h={page.h} boxes={(boxes ?? []) as PxBox[]} pageEl={boxRef.current}
          sel={layout.sel && layout.sel.page === idx ? layout.sel.i : null} tool={layout.tool}
          onTap={layout.onTap} onDraw={layout.onDraw} onGrab={layout.onGrab} onMove={layout.onMove}
        />
      )}

      {pageNotes.map((n) => {
        const [x0, y0, x1, y1] = n.anchor.b;
        const on = activeNote === n.id;
        return (
          <div key={n.id}>
            <div
              style={{
                position: 'absolute', left: `${x0 * 100}%`, top: `${y0 * 100}%`,
                width: `${(x1 - x0) * 100}%`, height: `${(y1 - y0) * 100}%`,
                border: on ? '2px solid #4f8cff' : '1px dashed rgba(79,140,255,.55)',
                background: on ? 'rgba(79,140,255,.12)' : 'transparent',
                borderRadius: 4, pointerEvents: 'none', transition: 'all .15s',
              }}
            />
            <button
              type="button"
              onClick={() => onNoteClick(n.id)}
              aria-label="Open note"
              style={{
                position: 'absolute', left: `calc(${x1 * 100}% - 11px)`, top: `calc(${y0 * 100}% - 11px)`,
                width: 22, height: 22, borderRadius: 11, border: '2px solid #fff',
                background: on ? '#4f8cff' : 'rgba(40,90,200,.72)', color: '#fff', fontSize: 11,
                fontWeight: 700, cursor: 'pointer', padding: 0, lineHeight: '18px',
                boxShadow: '0 1px 4px rgba(0,0,0,.5)',
              }}
            >
              {n.replies > 0 ? n.replies + 1 : '•'}
            </button>
          </div>
        );
      })}

      {onPick && !editing && overlay && (
        <div style={{ position: 'absolute', inset: 0 }}>
          {overlay.map((p) => (
            <div
              key={p.key}
              title="Pick this text"
              onClick={(e) => { e.stopPropagation(); onPick(p.key); }}
              style={{
                position: 'absolute',
                left: pct(p.bbox[0], page.w), top: pct(p.bbox[1], page.h),
                width: pct(p.bbox[2] - p.bbox[0], page.w), height: pct(p.bbox[3] - p.bbox[1], page.h),
                outline: '1px dashed rgba(255,179,0,.85)', background: 'rgba(255,179,0,.06)', cursor: 'crosshair',
              }}
            />
          ))}
        </div>
      )}

      {editing && overlay && (
        <div style={{ position: 'absolute', inset: 0 }} onClick={() => onSelectPara(null)}>
          {overlay.map((p) => {
            const sel = selectedPara === p.key;
            return (
              <div
                key={p.key}
                onPointerDown={(e) => startDrag(e, p, 'move')}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
                onClick={(e) => e.stopPropagation()}
                style={{
                  position: 'absolute',
                  left: pct(p.bbox[0], page.w), top: pct(p.bbox[1], page.h),
                  width: pct(p.bbox[2] - p.bbox[0], page.w), height: pct(p.bbox[3] - p.bbox[1], page.h),
                  outline: sel ? '2px solid #ffb300' : p.skipped ? '1px dashed rgba(255,80,80,.7)' : '1px solid rgba(0,200,255,.7)',
                  background: sel ? 'rgba(255,179,0,.08)' : 'transparent',
                  cursor: 'move', touchAction: 'none',
                }}
              >
                {sel && (
                  <div
                    onPointerDown={(e) => startDrag(e, p, 'resize')}
                    onPointerMove={moveDrag}
                    onPointerUp={endDrag}
                    style={{
                      position: 'absolute', right: -7, bottom: -7, width: 14, height: 14,
                      background: '#ffb300', border: '2px solid #000', borderRadius: 3, cursor: 'nwse-resize',
                      touchAction: 'none',
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      {drawingNote && (
        <div
          style={{
            position: 'absolute', inset: 0, cursor: 'crosshair', touchAction: 'none', userSelect: 'none',
            background: 'rgba(79,140,255,.06)',
          }}
          onPointerDown={(e) => {
            e.preventDefault();
            const rect = boxRef.current!.getBoundingClientRect();
            (e.target as Element).setPointerCapture?.(e.pointerId);
            const [x, y] = frac(e, rect);
            noteDraw.current = { x, y, rect };
            setNoteRect([x, y, x, y]);
          }}
          onPointerMove={(e) => {
            const d = noteDraw.current;
            if (!d) return;
            const [x, y] = frac(e, d.rect);
            setNoteRect([Math.min(d.x, x), Math.min(d.y, y), Math.max(d.x, x), Math.max(d.y, y)]);
          }}
          onPointerUp={(e) => {
            const d = noteDraw.current;
            noteDraw.current = null;
            if (!d) return;
            const [x, y] = frac(e, d.rect);
            let b: [number, number, number, number] = [Math.min(d.x, x), Math.min(d.y, y), Math.max(d.x, x), Math.max(d.y, y)];
            // a tap (no real drag) → default-sized box around the point
            const minW = 24 / d.rect.width;
            const minH = 24 / d.rect.height;
            if (b[2] - b[0] < minW || b[3] - b[1] < minH) {
              const w = Math.min(0.3, 220 / d.rect.width);
              const h = Math.min(0.2, 80 / d.rect.height);
              const cx = Math.min(1 - w / 2, Math.max(w / 2, d.x));
              const cy = Math.min(1 - h / 2, Math.max(h / 2, d.y));
              b = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
            }
            setNoteRect(null);
            onNoteRect(idx, b.map((v) => Math.round(v * 10000) / 10000) as [number, number, number, number]);
          }}
        >
          {noteRect && (
            <div
              style={{
                position: 'absolute', left: `${noteRect[0] * 100}%`, top: `${noteRect[1] * 100}%`,
                width: `${(noteRect[2] - noteRect[0]) * 100}%`, height: `${(noteRect[3] - noteRect[1]) * 100}%`,
                border: '2px solid #4f8cff', background: 'rgba(79,140,255,.15)', pointerEvents: 'none',
              }}
            />
          )}
        </div>
      )}
    </MuiBox>
  );
}

export default memo(StaticPage);
