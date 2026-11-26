// "Go to" (lab goTo): the game's pages as small pictures – and its chapters where the text was recognised – one tap
// from the notebook's head, on a phone as well as on PC. A tap takes the game there; the chapter colours are the
// chapter bar's. On top, "Find in the game": the recognised text of all the pages (findText.ts); a hit takes the
// game to its line and frames it.

import { Fragment, useEffect, useRef, useState } from 'react';
import { Box, ButtonBase, CircularProgress, Dialog, IconButton, InputBase, Typography, useMediaQuery } from '@mui/material';
import Close from '@mui/icons-material/Close';
import Search from '@mui/icons-material/Search';
import { FIND_LIMIT, FindHit, Frac, GameFind } from './findText';
import type { BarChapter } from '../../CyoaPage/ChapterBar';
import { barColor } from '../../CyoaPage/ChapterBar';
import type { Pos } from './store';

export interface NbPage { w?: number; h?: number; thumb?: string | null }
export interface NbNav { pages: NbPage[]; chapters?: BarChapter[] | null; find?: GameFind }

// a page's chapter: the first one starting on it, else the one it continues
function chapterOfPage(ch: BarChapter[], page: number): number {
  const on = ch.findIndex((c) => c.page === page);
  if (on >= 0) return on;
  let k = -1;
  ch.forEach((c, i) => { if (c.page < page) k = i; });
  return k;
}

// the last query per game (its finder), kept while the page lives: reopening shows the same hits
const lastQs = new WeakMap<GameFind, string>();

export default function GoToDialog({ nav, current, onJump, onClose, findFirst }: {
  nav: NbNav; current: number | null; onJump: (p: Pos, box?: Frac) => void; onClose: () => void;
  findFirst?: boolean; // opened by Ctrl+F: the field has the focus
}) {
  const narrow = useMediaQuery('(max-width:600px)');
  const ch = nav.chapters ?? [];
  const n = nav.pages.length;
  const curRef = useRef<HTMLButtonElement | null>(null);
  const [bad, setBad] = useState<ReadonlySet<number>>(new Set()); // a picture that failed: the number instead
  useEffect(() => { curRef.current?.scrollIntoView({ block: 'center' }); }, []);
  const go = (p: Pos, box?: Frac) => { onClose(); window.setTimeout(() => onJump(p, box), 30); };
  const lastQ = (nav.find && lastQs.get(nav.find)) || '';
  const [q, setQ] = useState(lastQ);
  const [hits, setHits] = useState<FindHit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const ql = q.trim();
  useEffect(() => {
    if (nav.find) lastQs.set(nav.find, q);
    if (!nav.find || ql.length < 2) { setHits(null); setBusy(false); return undefined; }
    let off = false;
    setBusy(true);
    const t = window.setTimeout(() => {
      nav.find!.search(ql).then((h) => { if (!off) { setHits(h); setBusy(false); } }).catch(() => { if (!off) { setHits([]); setBusy(false); } });
    }, 220);
    return () => { off = true; window.clearTimeout(t); };
  }, [q, ql, nav.find]);
  const finding = !!nav.find && ql.length >= 2;
  const hitPages = hits ? new Set(hits.map((h) => h.page)).size : 0;
  return (
    <Dialog open onClose={onClose} fullScreen={narrow} fullWidth maxWidth="md" data-lab="goTo"
      PaperProps={{ sx: { bgcolor: '#1c1c1c', backgroundImage: 'none', ...(narrow ? {} : { height: 'min(86vh, 900px)' }) } }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, py: 1.25, borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
        <Typography sx={{ fontWeight: 800, fontSize: '1.05rem', flex: 1 }}>Go to</Typography>
        <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{n} {n === 1 ? 'page' : 'pages'}{ch.length ? ` · ${ch.length} chapters` : ''}</Typography>
        <IconButton onClick={onClose} aria-label="Close" size="small"><Close /></IconButton>
      </Box>
      {nav.find && (
        <Box sx={{ px: { xs: 1.5, sm: 2 }, pt: 1.25 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, height: 40, px: 1.25, borderRadius: '8px', bgcolor: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.12)' }}>
            <Search sx={{ fontSize: 20, color: 'text.secondary' }} />
            <InputBase autoFocus={findFirst || !narrow} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find in the game" autoComplete="off"
              inputProps={{ 'aria-label': 'Find in the game', enterKeyHint: 'search' }}
              onFocus={(e) => e.target.select()} sx={{ flex: 1, fontSize: 15 }} />
            {busy && <CircularProgress size={16} />}
            {!busy && hits && <Typography sx={{ fontSize: 12.5, color: 'text.secondary', flexShrink: 0 }}>
              {hits.length >= FIND_LIMIT ? `${FIND_LIMIT}+` : hits.length} on {hitPages} {hitPages === 1 ? 'page' : 'pages'}</Typography>}
            {q && <IconButton size="small" onClick={() => setQ('')} aria-label="Clear"><Close sx={{ fontSize: 17 }} /></IconButton>}
          </Box>
        </Box>
      )}
      <Box sx={{ overflowY: 'auto', px: { xs: 1.5, sm: 2 }, py: 1.5, flex: 1 }}>
        {finding ? (
          !hits ? <Typography sx={{ py: 2, fontSize: 13.5, color: 'text.secondary' }}>Reading the game’s text…</Typography>
          : !hits.length ? <Typography sx={{ py: 2, fontSize: 13.5, color: 'text.secondary' }}>Nothing found. Only the recognised text is searched: words drawn in pictures may be missed.</Typography>
          : hits.map((h, i) => (
            <Fragment key={i}>
              {(i === 0 || hits[i - 1].page !== h.page) && (
                <Typography sx={{ fontSize: 12, fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', color: 'text.secondary', mt: i ? 1.25 : 0, mb: 0.25 }}>
                  Page {h.page + 1}{ch.length && chapterOfPage(ch, h.page) >= 0 ? ` · ${ch[chapterOfPage(ch, h.page)].title}` : ''}
                </Typography>
              )}
              <ButtonBase onClick={() => go({ page: h.page, y: h.box[1] }, h.box)}
                sx={{ display: 'block', width: '100%', textAlign: 'left', px: 1, py: 0.75, borderRadius: '8px', fontSize: 14, lineHeight: 1.4, color: 'rgba(255,255,255,0.78)', '&:hover': { bgcolor: 'rgba(255,255,255,0.06)' } }}>
                {h.before}<Box component="mark" sx={{ bgcolor: '#ffb300', color: '#111', borderRadius: '3px', px: '2px', fontWeight: 700 }}>{h.match}</Box>{h.after}
              </ButtonBase>
            </Fragment>
          ))
        ) : (<>
        {ch.length > 0 && (
          <>
            <Typography sx={{ fontSize: 12, fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', color: 'text.secondary', mb: 0.75 }}>Chapters</Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mb: 2 }}>
              {ch.map((c, i) => (
                <ButtonBase key={i} onClick={() => go({ page: c.page, y: c.y })} sx={{
                  gap: 0.75, pl: 0.75, pr: 1.25, py: 0.5, borderRadius: '8px', bgcolor: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.08)',
                  fontSize: 13.5, fontWeight: 600, color: '#eee', '&:hover': { bgcolor: 'rgba(255,255,255,0.1)' },
                }}>
                  <Box sx={{ width: 4, alignSelf: 'stretch', minHeight: 16, borderRadius: 2, bgcolor: barColor(i, ch.length) }} />
                  {c.title}
                  <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500, fontSize: 12 }}>p.{c.page + 1}</Box>
                </ButtonBase>
              ))}
            </Box>
            <Typography sx={{ fontSize: 12, fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', color: 'text.secondary', mb: 0.75 }}>Pages</Typography>
          </>
        )}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(3, 1fr)', sm: 'repeat(auto-fill, minmax(132px, 1fr))' }, gap: 1 }}>
          {nav.pages.map((p, i) => {
            const k = ch.length ? chapterOfPage(ch, i) : -1;
            const here = current === i;
            return (
              <ButtonBase key={i} ref={here ? curRef : undefined} onClick={() => go({ page: i, y: 0 })} aria-label={`Page ${i + 1}${k >= 0 ? ` – ${ch[k].title}` : ''}`}
                sx={{
                  position: 'relative', display: 'block', aspectRatio: '3 / 4', borderRadius: '8px', overflow: 'hidden', bgcolor: '#111',
                  outline: here ? '2px solid #fff' : '1px solid rgba(255,255,255,0.1)', outlineOffset: here ? 0 : -1,
                  '&:hover img': { opacity: 1 },
                }}>
                {p.thumb && !bad.has(i)
                  ? <Box component="img" src={p.thumb} alt="" loading="lazy" onError={() => setBad((b) => new Set(b).add(i))} sx={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top', opacity: 0.88, display: 'block' }} />
                  : <Box sx={{ display: 'grid', placeItems: 'center', height: '100%', color: 'rgba(255,255,255,0.25)', fontSize: 30, fontWeight: 800 }}>{i + 1}</Box>}
                {k >= 0 && <Box sx={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, bgcolor: barColor(k, ch.length) }} />}
                <Box sx={{
                  position: 'absolute', left: 0, right: 0, bottom: 0, px: 0.75, pt: 2, pb: 0.5, textAlign: 'left',
                  background: 'linear-gradient(to top, rgba(0,0,0,0.85), transparent)', color: '#fff', fontSize: 12.5, fontWeight: 700, lineHeight: 1.2,
                  whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                }}>
                  {i + 1}{k >= 0 && <Box component="span" sx={{ fontWeight: 500, color: 'rgba(255,255,255,0.75)' }}> · {ch[k].title}</Box>}
                </Box>
              </ButtonBase>
            );
          })}
        </Box>
        </>)}
      </Box>
    </Dialog>
  );
}
