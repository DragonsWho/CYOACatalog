// One page of a static game in viewer v2. The box has the exact aspect ratio from the manifest, so
// the column never jumps and unloaded pages cost nothing. Layers, bottom to top:
// thumb (blurred placeholder) → tiles (lazy, dwell) → invisible SVG text (native find / select /
// copy) → translation overlay → note boxes/pins → editor outlines / note-drawing surface.
// Everything inside is positioned in % of the page and sized in cqw, so zoom modes need no relayout.

import { ComponentType, memo, PointerEvent as RPointerEvent, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Box as MuiBox } from '@mui/material';
import {
  BundlePage, fetchBundleJson, fileUrl, OverlayPatch, PageText, PageTr,
} from './bundle';
import { layoutPage, layoutPlain, OVERLAY_FONT, OverlayPara } from './overlay';
import { useLazyTile, useNear } from './useLazyTile';
import type { PageNote } from './notes';

export type ViewMode = 'fit' | 'wide' | 'orig';

export interface PageHighlight { page: number; box: [number, number, number, number]; nonce: number }

interface TileProps {
  bundleKey: string;
  page: BundlePage;
  tileIdx: number;
  eager: boolean;
  sizes: string;
}

const Tile = memo(function Tile({ bundleKey, page, tileIdx, eager, sizes }: TileProps) {
  const ref = useRef<HTMLDivElement>(null);
  const load = useLazyTile(ref, eager);
  const tile = page.tiles[tileIdx];
  const tiers = Object.keys(tile.src).map(Number).sort((a, b) => a - b);
  const srcSet = tiers.map((w) => `${fileUrl(bundleKey, tile.src[String(w)])} ${w}w`).join(', ');
  const top = tiers[tiers.length - 1];
  const tileH = Math.max(1, Math.round((tile.h * top) / page.w));
  return (
    <div ref={ref} style={{ aspectRatio: `${top} / ${tileH}`, width: '100%', position: 'relative' }}>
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
  // "Text" mode (no translation on): the page's own text drawn as real HTML, above the cards
  plain?: boolean;
  srcLang?: string;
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
  pageRef?: (el: HTMLDivElement | null) => void;
  // the host's own layer over the page (a component, not an element: keeps memo working); may be lazy
  layer?: ComponentType<{ page: number }>;
}

function pct(v: number, total: number) {
  return `${(v / total) * 100}%`;
}

function StaticPage(props: Props) {
  const {
    bundleKey, page, idx, mode, sizes, lang, plain = false, srcLang, trFile, patchFor, patchVersion, peek, editing, onPick,
    selectedPara, onSelectPara, onDraft, notes, notesVisible, activeNote, onNoteClick, drawingNote,
    onNoteRect, highlight, pageRef, layer: Layer,
  } = props;
  const boxRef = useRef<HTMLDivElement>(null);
  const near = useNear(boxRef);
  const [text, setText] = useState<PageText | null>(null);
  const [tr, setTr] = useState<PageTr | null>(null);
  const [peekKey, setPeekKey] = useState<string | null>(null);

  useEffect(() => {
    if (!near || !page.text || text) return;
    let off = false;
    fetchBundleJson<PageText>(bundleKey, page.text).then((t) => !off && setText(t)).catch(() => {});
    return () => { off = true; };
  }, [near, page.text, bundleKey, text]);

  useEffect(() => {
    setTr(null);
    if (!near || !trFile) return;
    let off = false;
    fetchBundleJson<PageTr>(bundleKey, trFile).then((t) => !off && setTr(t)).catch(() => {});
    return () => { off = true; };
  }, [near, trFile, bundleKey]);

  const overlay = useMemo<OverlayPara[] | null>(() => {
    if (!text || !lang) return null;
    if (trFile && !tr) return null;
    return layoutPage(idx, page.w, page.h, text, tr, lang, patchFor);
    // patchVersion stands in for patchFor identity changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, tr, lang, trFile, idx, page.w, page.h, patchVersion]);

  const plainParas = useMemo(() => (plain && !lang && text ? layoutPlain(text) : null), [plain, lang, text]);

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
  const [noteRect, setNoteRect] = useState<[number, number, number, number] | null>(null);
  const frac = (e: RPointerEvent, rect: DOMRect): [number, number] => [
    Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
    Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
  ];

  const hl = highlight && highlight.page === idx ? highlight : null;
  const pageNotes = notesVisible ? notes : [];

  return (
    <MuiBox
      ref={(el: HTMLDivElement | null) => {
        (boxRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
        pageRef?.(el);
      }}
      data-page={idx}
      data-sv-plain={plainParas ? '' : undefined} // Text mode: the card layer draws the picked cards over the text (Markup)
      sx={{
        position: 'relative',
        width: mode === 'orig' ? `${page.w}px` : mode === 'wide' ? '100%' : `min(100%, ${page.w}px)`,
        flexShrink: 0,
        // 1:1: the host scroller is flex-start (left edge reachable); auto margins center the page while it fits
        ...(mode === 'orig' && { mx: 'auto' }),
        aspectRatio: `${page.w} / ${page.h}`,
        containerType: 'inline-size',
        backgroundImage: `url("${fileUrl(bundleKey, page.thumb)}")`,
        backgroundSize: '100% 100%',
        backgroundColor: '#1a1a1a',
        overflow: 'hidden',
        '& .sv-peek .sv-ln': { opacity: 0 },
      }}
    >
      {page.tiles.map((_, i) => (
        <Tile key={i} bundleKey={bundleKey} page={page} tileIdx={i} eager={idx === 0 && i === 0} sizes={sizes} />
      ))}

      {near && text && !plainParas && (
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

      {near && plainParas && (
        // above the card layer (z 3): a tap on the text selects it; the card still takes taps off its text
        <div lang={srcLang || 'en'} translate="yes" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 4 }}>
          {plainParas.map((p) => (
            <div
              key={p.key}
              style={{
                position: 'absolute',
                left: pct(p.b[0], page.w), top: pct(p.b[1], page.h),
                width: pct(p.b[2] - p.b[0], page.w), minHeight: pct(p.b[3] - p.b[1], page.h),
                background: p.bg, color: p.fg, fontFamily: OVERLAY_FONT,
                fontSize: `${(p.f / page.w) * 100}cqw`, lineHeight: `${(p.lh / page.w) * 100}cqw`,
                textAlign: p.align, whiteSpace: 'pre-line', overflowWrap: 'anywhere',
                pointerEvents: 'auto', userSelect: 'text', cursor: 'text', boxSizing: 'border-box',
              }}
            >
              {p.text}
            </div>
          ))}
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

      {Layer && <Suspense fallback={null}><Layer page={idx} /></Suspense>}
    </MuiBox>
  );
}

export default memo(StaticPage);
