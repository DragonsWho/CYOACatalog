// A bundle page as plain pictures: the tiles stacked at the page's own px (the frame editor scales the whole
// thing), and a small cut of it around a box (the sheet's and the edit list's "this card").

import { memo } from 'react';
import { BundleManifest, fileUrl } from '../StaticViewer/bundle';
import type { Px } from './model';

// fills its parent's width; the parent gives the page's width
// onTile: each tile loaded or failed (a page's loading indicator counts them)
export const PageTiles = memo(function PageTiles({ m, page, onTile }: { m: BundleManifest; page: number; onTile?: () => void }) {
  const p = m.pages[page];
  if (!p) return null;
  return (
    <>
      {p.tiles.map((t, i) => {
        const tiers = Object.keys(t.src).map(Number).sort((a, b) => b - a);
        return (
          <img
            key={i} src={fileUrl(m.key, t.src[String(tiers[0])])} alt="" draggable={false} decoding="async" onLoad={onTile} onError={onTile}
            style={{ display: 'block', width: '100%', aspectRatio: `${p.w} / ${t.h}`, userSelect: 'none', pointerEvents: 'none' }}
          />
        );
      })}
    </>
  );
});

// the page cut to a box (plus a margin), scaled to fit maxW × maxH; `mark` outlines a box inside the cut
export function PageCut({ m, page, b, maxW, maxH, pad = 12, mark, color = '#ffa726', ghost }: {
  m: BundleManifest; page: number; b: Px; maxW: number; maxH: number; pad?: number; mark?: Px | null; color?: string;
  ghost?: Px | null; // a second box, dashed (a frame before an edit moved it)
}) {
  const p = m.pages[page];
  if (!p) return null;
  const x0 = Math.max(0, b[0] - pad);
  const y0 = Math.max(0, b[1] - pad);
  const x1 = Math.min(p.w, b[2] + pad);
  const y1 = Math.min(p.h, b[3] + pad);
  const s = Math.min(maxW / (x1 - x0), maxH / (y1 - y0), 1.5);
  return (
    <div style={{ position: 'relative', width: (x1 - x0) * s, height: (y1 - y0) * s, overflow: 'hidden', borderRadius: 6, background: '#1a1a1a', flexShrink: 0 }}>
      <div style={{ position: 'absolute', left: -x0 * s, top: -y0 * s, width: p.w * s }}>
        <PageTiles m={m} page={page} />
      </div>
      {ghost && (
        <div style={{
          position: 'absolute', left: (ghost[0] - x0) * s, top: (ghost[1] - y0) * s, width: (ghost[2] - ghost[0]) * s, height: (ghost[3] - ghost[1]) * s,
          outline: '2px dashed rgba(255,255,255,.75)', outlineOffset: -2, borderRadius: 4, pointerEvents: 'none',
        }} />
      )}
      {mark && (
        <div style={{
          position: 'absolute', left: (mark[0] - x0) * s, top: (mark[1] - y0) * s, width: (mark[2] - mark[0]) * s, height: (mark[3] - mark[1]) * s,
          outline: `2px solid ${color}`, outlineOffset: -2, borderRadius: 4, pointerEvents: 'none',
        }} />
      )}
    </div>
  );
}
