// All lines of the game in game order: search + filters (with counts), click opens the line.
// Lines group by game row, cards set apart under their names, translation first, statuses in words;
// the quick-fix box opens above the list; an eye tells whether the line is in the game now; the list
// can scroll along with the game; a click in the game lights its lines up here; a line unfolds in
// place (on phones it opens in the sheet). Phones: no quick-fix box, the filters in one swiped row.

import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Button, Chip, Collapse, InputAdornment, LinearProgress, Stack, TextField, Tooltip, Typography, useMediaQuery } from '@mui/material';
import { alpha, type Theme } from '@mui/material/styles';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import SearchIcon from '@mui/icons-material/Search';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import PlaylistAddCheckIcon from '@mui/icons-material/PlaylistAddCheck';
import SkipNextIcon from '@mui/icons-material/SkipNext';
import UnfoldMoreIcon from '@mui/icons-material/UnfoldMore';
import type { Unit } from './api';
import { useCtxLabel } from './ctx';
import { useDesk } from './deskContext';
import { useT } from './i18n';
import { isLeftover, plain, readable } from './text';
import QuickFixPanel from './QuickFixPanel';
import UnitPanel from './UnitPanel';
import { draftOf } from './drafts';

type Filter = 'all' | 'unseen' | 'edited' | 'open' | 'disputed' | 'leftover' | 'comments';
const PAGE = 150;
const UI_GROUP = '$ui';

const clamp = (lines: number) => ({
  display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical' as const, overflow: 'hidden',
});

// Engine strings (ICC globals "$", viewer "$v", point types "p.*", dw5 "game") form one "game interface" group.
const groupOf = (u: Unit) => (!u.grp || u.grp.startsWith('$') || u.grp === 'game' || u.grp.startsWith('p.') ? UI_GROUP : u.grp);
// The game card a line belongs to: the card's id from the line's key (ICC "r.row/o.card#text",
// dw5 "card:id/text"); a card's title and text share it. '' for lines above cards (the row's own).
const cardOf = (u: Unit) => /^(?:[rk]\.[^/]*\/o\.[^/#~]*|card:[^/]*)/.exec(u.u)?.[0] ?? '';
// The card's own title line ("r.row/o.card#title", "card:id/title"), not an addon's inside it.
const ownTitle = (u: Unit, card: string) => u.f === 'title' && u.u.startsWith(card) && /^(#|\/title$)/.test(u.u.slice(card.length));

// A thin line where a new card of the game starts, the card's name under it (in line with the
// rows' text, which sits after their 3px left border). Memo: the list re-renders whenever the game scrolls.
const CardHead = memo(function CardHead({ name, split }: { name: string; split: boolean }) {
  if (!name && !split) return null;
  return (
    <Box sx={{ mx: 1.5, ...(split ? { mt: 0.5, borderTop: 1, borderColor: 'divider' } : {}) }}>
      {name && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', pt: 1, pl: '3px', fontWeight: 600 }} noWrap>{name}</Typography>}
    </Box>
  );
});

function scrollBox(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

// Following the game: what is at this height of the game screen sits at the same height of the list.
const FOLLOW_AT = 0.25;
// A stretch of the game screen (a card, cards side by side, a row's own part) and its lines i0..i1.
interface Band { g0: number; g1: number; i0: number; i1: number; card: boolean }

// The longest run of bands that also goes forward in the list (drops lines a resync put at the end).
function inListOrder(xs: Band[]): Band[] {
  const tails: number[] = [];
  const prev = new Array<number>(xs.length).fill(-1);
  xs.forEach((x, i) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (xs[tails[m]].i0 <= x.i0) lo = m + 1; else hi = m; }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  });
  const out: Band[] = [];
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) out.push(xs[i]);
  return out.reverse();
}

// memo: no props, so the desk's own re-renders (divider drag, resize) skip it; context changes still reach it
export default memo(function LinesPanel() {
  const t = useT();
  const d = useDesk();
  const phone = useMediaQuery((th: Theme) => th.breakpoints.down('md'));
  const ctxOf = useCtxLabel(d);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [limit, setLimit] = useState(PAGE);
  const [quick, setQuick] = useState(false);
  const [closed, setClosed] = useState<Set<string>>(() => new Set([UI_GROUP]));
  const dq = useDeferredValue(q.trim().toLowerCase());
  const [openRow, setOpenRow] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const els = useRef(new Map<string, HTMLElement>());
  const rowEl = useCallback((u: string | undefined): HTMLElement | null => {
    if (!u) return null;
    const hit = els.current.get(u);
    if (hit?.isConnected) return hit;
    const el = box.current?.querySelector<HTMLElement>(`[data-u="${CSS.escape(u)}"]`) ?? null;
    if (el) els.current.set(u, el); else els.current.delete(u);
    return el;
  }, []);
  // Engine strings ("Required:", "choice") are shared by many cards: they never lead or get the mark.
  const onScreen = useMemo(() => new Set(d.view.filter((u) => { const x = d.unitById.get(u); return !!x && groupOf(x) !== UI_GROUP; })), [d.view, d.unitById]);

  const pass = useMemo(() => {
    const has = (u: Unit, f: Filter) => {
      const s = d.stat(u.u);
      switch (f) {
        case 'unseen': return !d.seen.has(u.u);
        case 'edited': return d.isEdited(u.u);
        case 'open': return !!s.open;
        case 'disputed': return !!s.disputed;
        case 'leftover': return !d.kept(u.u) && isLeftover(d.srcLang, d.dstLang, u.src, d.current(u.u));
        case 'comments': return !!s.comments;
        default: return true;
      }
    };
    const found = (u: Unit) => !dq || u.src.toLowerCase().includes(dq) || d.current(u.u).toLowerCase().includes(dq)
      || (u.ctx ?? '').toLowerCase().includes(dq) || ctxOf(u).toLowerCase().includes(dq);
    return { has, found };
    // Not on `d`: it changes with every game scroll while following (view), and filtering all lines
    // with the leftover check each time lagged. What the filters read changes with these: st (stats,
    // keep), current (overrides), myRead (the seen set grows in place).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.units, d.st, d.current, d.myRead, d.srcLang, d.dstLang, dq, ctxOf]);

  const rows = useMemo(() => d.units.filter((u) => pass.has(u, filter) && pass.found(u)), [d.units, filter, pass]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { d.setListOrder(rows.map((u) => u.u)); }, [rows]); // a ref on the desk: any d writes it

  const chips: [Filter, string][] = [
    ['all', t('All', '전체')],
    ['unseen', t('Not read by me', '안 읽음')],
    ['open', t('Suggestions', '제안')],
    ['disputed', t('Disputed', '논쟁')],
    ['comments', t('Discussed', '댓글')],
    ['edited', t('Changed', '수정됨')],
    ['leftover', t('Untranslated', '미번역')],
  ];
  const counts = useMemo(() => {
    const found = d.units.filter(pass.found);
    return Object.fromEntries(chips.map(([f]) => [f, found.filter((u) => pass.has(u, f)).length])) as Record<Filter, number>;
  }, [d.units, pass, t]); // eslint-disable-line react-hooks/exhaustive-deps

  // "Show lines I have not read" (header, Progress): this list on that filter, from the top.
  const tookUnread = useRef(d.unreadReq);
  useEffect(() => {
    if (d.unreadReq === tookUnread.current) return;
    tookUnread.current = d.unreadReq;
    setFilter('unseen');
    setQ('');
    setLimit(PAGE);
    setOpenRow(null);
    const sc = scrollBox(box.current);
    if (sc) sc.scrollTop = 0;
  }, [d.unreadReq]);

  const shown = rows.slice(0, limit);
  const filtering = filter !== 'all' || !!dq;

  // Lines that must be rendered first (another page of the list, a folded group): one at a time.
  const [want, setWant] = useState(-1);
  useEffect(() => {
    if (want < 0) return;
    if (want >= limit) { setLimit(want + PAGE); return; }
    const un = rows[want];
    if (un && !filtering && closed.has(groupOf(un))) { setClosed((c) => { const n = new Set(c); n.delete(groupOf(un)); return n; }); return; }
    setWant(-1);
  }, [want, limit, rows, closed, filtering]);

  // Following the game: the shim streams where its cards and rows are while the game scrolls, every frame; each
  // maps to its lines here. A line counts at its own first place; shared lines (rows' hidden "Click") and
  // the interface group don't. Cards side by side make one band: the list goes through a band's lines
  // while the game goes through the band, and stands still over the pictures between bands. Paused
  // while a line is unfolded and for a moment after the reader touches the list.
  const following = d.follow && !openRow;
  const { onGamePos, openUnit } = d;
  const hold = useRef(0);
  const lastDir = useRef(0);
  const targetLines = useMemo(() => {
    if (!following) return null;
    const at = new Map(rows.map((r, i) => [r.u, i]));
    const all = d.gameTargets();
    const m = new Map<string, [number, number]>();
    for (const tk of Object.keys(all)) {
      const idx: number[] = [];
      for (const k of all[tk]) {
        const un = d.unitById.get(k);
        const i = un && un.keys.length === 1 && groupOf(un) !== UI_GROUP ? at.get(un.u) : undefined;
        if (i !== undefined) idx.push(i);
      }
      if (!idx.length) continue;
      // Only the first unbroken run of its lines: a row's requirement texts listed after its cards (or
      // lines a resync appended) would stretch it over the cards.
      idx.sort((x, y) => x - y);
      let e = 0;
      while (e + 1 < idx.length && idx[e + 1] - idx[e] <= 3) e++;
      m.set(tk, [idx[0], idx[e]]);
    }
    return m;
    // targetsVer: gameTargets() changed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [following, rows, d.targetsVer, d.unitById]);
  useEffect(() => {
    if (!following || !targetLines) return undefined;
    return onGamePos((h, flat) => {
      if (Date.now() < hold.current) return;
      const sc = scrollBox(box.current);
      if (!sc) return;
      const one = new Map<string, Band>(); // a target seen twice (older shims): its topmost element
      for (let j = 0; j + 2 < flat.length; j += 3) {
        const tk = String(flat[j]);
        const ii = targetLines.get(tk);
        const g0 = Number(flat[j + 1]);
        const seen = one.get(tk);
        if (ii && !(seen && seen.g0 <= g0)) one.set(tk, { g0, g1: Math.max(Number(flat[j + 2]), g0 + 1), i0: ii[0], i1: ii[1], card: tk[0] === 'o' });
      }
      const spans = [...one.values()].sort((a, b) => a.g0 - b.g0 || a.i0 - b.i0);
      const bands: Band[] = [];
      for (const x of spans) {
        const l = bands[bands.length - 1];
        if (l && x.card && l.card && x.g0 < l.g1 - 2) { l.g1 = Math.max(l.g1, x.g1); l.i0 = Math.min(l.i0, x.i0); l.i1 = Math.max(l.i1, x.i1); } else bands.push({ ...x });
      }
      const seq = inListOrder(bands);
      if (!seq.length) return;
      const ref = FOLLOW_AT * h;
      const near = seq.find((b) => b.g1 >= ref) ?? seq[seq.length - 1];
      const miss = [near.i0, near.i1].find((i) => !rowEl(rows[i]?.u));
      if (miss !== undefined) { setWant(miss); return; }
      const sr = sc.getBoundingClientRect();
      const yOf = (i: number, end: boolean) => {
        const el = rowEl(rows[i]?.u);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return (end ? r.bottom : r.top) - sr.top + sc.scrollTop;
      };
      const pts: [number, number][] = [];
      seq.forEach((b, k) => {
        const y0 = yOf(b.i0, false);
        const y1 = yOf(b.i1, true);
        if (y0 == null || y1 == null) return;
        const g1 = Math.max(b.g0, k + 1 < seq.length ? Math.min(b.g1, seq[k + 1].g0) : b.g1);
        const last = pts[pts.length - 1];
        if (last && (b.g0 < last[0] || y0 < last[1])) return;
        pts.push([b.g0, y0], [g1, Math.max(y1, y0)]);
      });
      if (!pts.length) return;
      const first = pts[0];
      const last = pts[pts.length - 1];
      let at: number;
      if (ref <= first[0]) at = first[1] - (first[0] - ref);
      else if (ref >= last[0]) at = last[1] + (ref - last[0]);
      else {
        let k = 0;
        while (pts[k + 1][0] <= ref) k++;
        const [ga, ya] = pts[k];
        const [gb, yb] = pts[k + 1];
        at = gb > ga ? ya + ((ref - ga) / (gb - ga)) * (yb - ya) : yb;
      }
      const top = Math.max(0, Math.min(sc.scrollHeight - sc.clientHeight, at - FOLLOW_AT * sc.clientHeight));
      const dl = top - sc.scrollTop;
      // a few px back and forth while bands come and go: only a real turn changes direction
      if (Math.abs(dl) < 1 || (Math.sign(dl) !== lastDir.current && Math.abs(dl) < 16)) return;
      lastDir.current = Math.sign(dl);
      sc.scrollTop = top;
    });
  }, [following, targetLines, rows, onGamePos, rowEl]);
  // The reader scrolls the list by hand: let go of it for a moment.
  useEffect(() => {
    if (!following) return undefined;
    const sc = scrollBox(box.current);
    if (!sc) return undefined;
    const stop = () => { hold.current = Date.now() + 1500; };
    const evs = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    evs.forEach((e) => sc.addEventListener(e, stop, { passive: true }));
    return () => evs.forEach((e) => sc.removeEventListener(e, stop));
  }, [following, rows.length]);

  // What the reader clicked in the game lights up here for a moment and comes into view.
  const [flash, setFlash] = useState<{ u?: string; card: Set<string> } | null>(null);
  const tookFound = useRef(0);
  const askedFound = useRef(0);
  useEffect(() => {
    const f = d.found;
    if (!f || f.n === tookFound.current) return;
    const ok = (u?: string) => { const x = u ? d.unitById.get(u) : undefined; return !!x && groupOf(x) !== UI_GROUP; };
    const main = ok(f.u) ? f.u : f.card.find(ok);
    const i = main ? rows.findIndex((r) => r.u === main) : -1;
    if (i >= 0 && !rowEl(rows[i].u)) {
      if (askedFound.current !== f.n) { askedFound.current = f.n; setWant(i); return; }
      if (want === i) return; // still rendering
    }
    tookFound.current = f.n;
    setFlash({ u: main, card: new Set(f.card.filter(ok)) });
    const el = i >= 0 && !openRow ? rowEl(rows[i].u) : null;
    const sc = scrollBox(box.current);
    if (!el || !sc) return;
    const r = el.getBoundingClientRect();
    const b = sc.getBoundingClientRect();
    if (r.top < b.top + 40 || r.bottom > b.bottom) {
      hold.current = Date.now() + 1500;
      sc.scrollTo({ top: sc.scrollTop + r.top - b.top - sc.clientHeight / 3, behavior: 'smooth' });
    }
  }, [d.found, d.unitById, rows, want, openRow, rowEl]);
  useEffect(() => {
    if (!flash) return undefined;
    const id = window.setTimeout(() => setFlash(null), 2600);
    return () => window.clearTimeout(id);
  }, [flash]);

  // A click folds the line out in place (and points at it in the game); a pick in the game does the
  // same. A line the filter hides opens in the line view instead; on a phone every line opens in the sheet.
  const openLine = (u: string) => {
    if (d.openSheet) { d.openSheet(u); return; }
    if (openRow === u) { setOpenRow(null); return; }
    setOpenRow(u);
    d.pointAt(u);
  };
  const tookReq = useRef(0);
  const askedReq = useRef(0);
  useEffect(() => {
    const r = d.inlineReq;
    if (!r || r.n === tookReq.current) return;
    const i = rows.findIndex((x) => x.u === r.u);
    if (i < 0) { tookReq.current = r.n; openUnit(r.u); return; }
    if (!rowEl(rows[i].u)) {
      if (askedReq.current !== r.n) { askedReq.current = r.n; setWant(i); return; }
      if (want === i) return; // still rendering
    }
    tookReq.current = r.n;
    setOpenRow(r.u);
  }, [d.inlineReq, openUnit, rows, want, rowEl]);
  // The unfolded line comes fully into view (below the sticky group header).
  useEffect(() => {
    if (!openRow) return;
    const el = rowEl(openRow);
    const sc = scrollBox(box.current);
    if (!el || !sc) return;
    const r = el.getBoundingClientRect();
    const b = sc.getBoundingClientRect();
    if (r.top < b.top + 40) sc.scrollTop += r.top - b.top - 40;
    else if (r.bottom > b.bottom) sc.scrollTop += Math.min(r.bottom - b.bottom + 8, r.top - b.top - 40);
  }, [openRow, rowEl]);
  // Esc folds the line back (an unsent edit stays as a draft); Alt+↑ / Alt+↓ unfold the neighbour.
  useEffect(() => {
    if (!openRow) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { if (!document.querySelector('.MuiModal-root')) setOpenRow(null); return; }
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      const to = rows[rows.findIndex((x) => x.u === openRow) + (e.key === 'ArrowUp' ? -1 : 1)];
      if (to) { e.preventDefault(); setOpenRow(to.u); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openRow, rows]);
  const lit = (u: string) => (flash?.u === u ? 'rgba(255,179,0,.24)' : flash?.card.has(u) ? 'rgba(255,179,0,.09)' : undefined);
  const unfolded = (u: Unit, sub = '', split = false) => (
    <Box key={u.u}>
      <CardHead name={sub} split={split} />
      <Box data-tr-row data-tr-open data-u={u.u} sx={{ my: 0.5, mx: 0.5, border: 2, borderColor: 'warning.main', borderRadius: 1, bgcolor: (th) => alpha(th.palette.text.primary, 0.03) }}>
        <UnitPanel u={u.u} inline onClose={() => setOpenRow(null)} onDone={() => setOpenRow(null)} />
      </Box>
    </Box>
  );

  // In the game now / not on the page (engine strings have no element: always there)
  const where = (u: Unit) => {
    if (!d.present || groupOf(u) === UI_GROUP) return null;
    return d.present.has(u.u) ? (
      <Tooltip title={t('In the game now – you can scroll to it', '지금 게임에 있어요 – 스크롤해서 볼 수 있어요')}>
        <VisibilityOutlinedIcon sx={{ fontSize: 15, color: 'info.light', mt: 0.5, flexShrink: 0 }} />
      </Tooltip>
    ) : (
      <Tooltip title={t('Not on the game page now: a hidden row, another tab or behind a choice', '지금 게임 페이지에 없어요: 숨은 행, 다른 탭, 또는 선택지 뒤')}>
        <VisibilityOffOutlinedIcon sx={{ fontSize: 15, color: 'text.disabled', mt: 0.5, flexShrink: 0 }} />
      </Tooltip>
    );
  };

  const tag = (label: string, color: 'info' | 'warning' | 'success' | 'error' | 'default', filled = false) => (
    <Chip size="small" color={color} variant={filled ? 'filled' : 'outlined'} label={label} sx={{ height: 18, fontSize: 11, '& .MuiChip-label': { px: 0.75 } }} />
  );
  // The name over a card's first line: name, title, text – not title, name, text. Its own title gives
  // it when more of the card (the same id) follows; a lone title is its own name. Else the "Row › Card"
  // context the line carries.
  const nameOf = (u: Unit, card: string, next?: Unit) => {
    if (!ownTitle(u, card)) return ctxOf(u).split(' › ')[1] ?? '';
    return next && cardOf(next) === card ? ctxOf({ ...u, ctx: plain(u.src).slice(0, 60) }) : '';
  };
  const lineRow = (u: Unit, sub: string, split: boolean) => {
    if (openRow === u.u) return unfolded(u, sub, split);
    const cur = d.current(u.u);
    const s = d.stat(u.u);
    const kept = d.kept(u.u);
    const left = !kept && isLeftover(d.srcLang, d.dstLang, u.src, cur);
    const edited = d.isEdited(u.u);
    const draft = !!draftOf(d.key, u.u);
    return (
      <Box key={u.u}>
        <CardHead name={sub} split={split} />
        <Box data-tr-row data-u={u.u} onClick={() => openLine(u.u)}
          sx={{
            px: 1.5, py: 0.75, cursor: 'pointer', bgcolor: lit(u.u), '&:hover': { bgcolor: 'action.hover' },
            borderLeft: 3, borderLeftColor: onScreen.has(u.u) ? 'info.main' : 'transparent', transition: 'border-color .3s, background-color .6s',
          }}>
          <Stack direction="row" spacing={1} alignItems="flex-start">
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="body2" sx={{ ...clamp(3), color: 'text.primary' }}>
                {cur ? readable(cur) : left
                  ? <Box component="em" sx={{ color: 'error.main' }}>{t('not translated yet', '아직 번역 안 됨')}</Box>
                  : readable(u.src)}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ ...clamp(1), opacity: 0.8 }}>{readable(u.src)}</Typography>
            </Box>
            {!d.seen.has(u.u) && <Box sx={{ width: 8, height: 8, mt: 0.75, borderRadius: 4, bgcolor: 'info.main', flexShrink: 0 }} title={t('not read by you yet', '아직 안 읽음')} />}
            {where(u)}
          </Stack>
          {(!!s.open || s.disputed || !!s.comments || edited || left || kept || draft) && (
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
              {draft && tag(t('your unsent change', '보내지 않은 내 수정'), 'warning', true)}
              {!!s.open && tag(t(`${s.open} suggestion${s.open > 1 ? 's' : ''} – vote`, `제안 ${s.open}개 – 투표`), 'info', true)}
              {s.disputed && tag(t('disputed', '논쟁 중'), 'warning', true)}
              {!!s.comments && tag(t(`${s.comments} comment${s.comments > 1 ? 's' : ''}`, `댓글 ${s.comments}`), 'default')}
              {edited && tag(t('changed by proofreaders', '검수자 수정'), 'success')}
              {left && tag(t('untranslated', '미번역'), 'error')}
              {kept && tag(t('kept as is', '그대로 둠'), 'default')}
            </Stack>
          )}
        </Box>
      </Box>
    );
  };

  // Consecutive lines of one game row under one header; the engine group starts folded.
  const groups = useMemo(() => {
    const out: { id: string; title: string; units: Unit[] }[] = [];
    for (const u of shown) {
      const id = groupOf(u);
      const last = out[out.length - 1];
      if (last && last.id === id) { last.units.push(u); continue; }
      const title = id === UI_GROUP ? t('Game interface (buttons, points, labels)', '게임 인터페이스 (버튼, 포인트, 라벨)') : (ctxOf(u).split(' › ')[0] || t('Untitled row', '제목 없는 행'));
      out.push({ id, title, units: [u] });
    }
    return out;
  }, [shown, ctxOf, t]);

  return (
    <Box sx={{ p: 1.5 }} ref={box}>
      {d.canWrite && !phone && (
        <Box sx={{ mb: 1 }}>
          <Button size="small" variant={quick ? 'contained' : 'outlined'} startIcon={<PlaylistAddCheckIcon />} onClick={() => setQuick((v) => !v)} sx={{ textTransform: 'none' }} data-tour="bulk">
            {t('Many fixes at once', '한 번에 여러 개 고치기')}
          </Button>
          <Collapse in={quick} unmountOnExit>
            <Box sx={{ mt: 1, border: 1, borderColor: 'divider', borderRadius: 1 }}><QuickFixPanel /></Box>
          </Collapse>
        </Box>
      )}
      <TextField
        size="small" fullWidth value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }}
        placeholder={t('Search original or translation', '원문 또는 번역 검색')}
        InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
      />
      <Stack direction="row" spacing={0.5} flexWrap={phone ? 'nowrap' : 'wrap'} useFlexGap
        sx={phone ? { my: 1, mx: -1.5, px: 1.5, overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' }, '& .MuiChip-root': { flexShrink: 0 } } : { my: 1 }}>
        {chips.map(([f, label]) => {
          const n = counts[f];
          return (
            <Chip key={f} size="small" color={filter === f ? 'primary' : 'default'} onClick={() => { setFilter(f); setLimit(PAGE); }}
              label={<>{label} <Box component="b" sx={{ ml: 0.25 }}>{n}</Box></>}
              sx={n === 0 && filter !== f ? { opacity: 0.45 } : undefined} />
          );
        })}
      </Stack>
      {filter === 'unseen' && <UnreadBox rows={rows} onJump={(u) => {
        setFlash({ u, card: new Set() });
        const el = rowEl(u);
        const sc = scrollBox(box.current);
        if (el && sc) {
          hold.current = Date.now() + 1500;
          sc.scrollTo({ top: sc.scrollTop + el.getBoundingClientRect().top - sc.getBoundingClientRect().top - sc.clientHeight / 3, behavior: 'smooth' });
        }
      }} />}
      <Stack direction="row" spacing={1} alignItems="center">
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>{rows.length} / {d.units.length}</Typography>
        <Typography variant="caption" color="text.secondary">
          <Box component="span" sx={{ display: 'inline-block', width: 8, height: 8, borderRadius: 4, bgcolor: 'info.main', mr: 0.5 }} />
          {t('not read by you yet', '아직 안 읽음')}
        </Typography>
      </Stack>
      {/* Groups run edge to edge of the panel: inside a long row a side margin read as a stray indent. */}
      <Box sx={{ mt: 0.5, mx: -1.5 }}>
        {groups.map((g, gi) => {
          const open = filtering || !closed.has(g.id);
          let prevCard = '';
          return (
            <Box key={`${g.id}-${gi}`} data-tr-group sx={{ mb: 1, borderTop: 1, borderBottom: 1, borderColor: 'divider' }}>
              <Stack direction="row" alignItems="center" spacing={1}
                onClick={() => setClosed((c) => { const n = new Set(c); if (n.has(g.id)) n.delete(g.id); else n.add(g.id); return n; })}
                sx={{ px: 1.5, py: 0.5, cursor: 'pointer', bgcolor: 'background.paper', backgroundImage: (th) => `linear-gradient(${alpha(th.palette.text.primary, 0.06)}, ${alpha(th.palette.text.primary, 0.06)})`, position: 'sticky', top: 0, zIndex: 1 }}>
                <ExpandMoreIcon fontSize="small" sx={{ transform: open ? 'none' : 'rotate(-90deg)', transition: 'transform .15s', color: 'text.secondary' }} />
                <Typography variant="subtitle2" sx={{ flex: 1, minWidth: 0 }} noWrap>{g.title}</Typography>
                <Typography variant="caption" color="text.secondary">{g.units.length}</Typography>
              </Stack>
              {open && g.units.map((u, i) => {
                if (g.id === UI_GROUP) return lineRow(u, '', false);
                // other engines' keys: the card part of the context marks the card
                const card = cardOf(u) || ((u.ctx ?? '').split(' › ')[1] ?? '');
                const fresh = !!card && card !== prevCard; // a new card of the game starts here
                prevCard = card;
                return lineRow(u, fresh ? nameOf(u, card, g.units[i + 1]) : '', i > 0 && fresh);
              })}
            </Box>
          );
        })}
      </Box>
      {rows.length > limit && (
        <Button fullWidth size="small" sx={{ mt: 1 }} onClick={() => setLimit((l) => l + PAGE)}>{t('Show more', '더 보기')}</Button>
      )}
    </Box>
  );
});

// On "Not read by me": how far I am towards a sign-off, how reading counts, and a button that takes
// the game to my next unread line that is on the game page now (in list order, round and round).
// None on the page: hidden rows open with Whole game, the rest sit behind choices.
function UnreadBox({ rows, onJump }: { rows: Unit[]; onJump: (u: string) => void }) {
  const t = useT();
  const d = useDesk();
  // where the last jump went, as a place in the game order (that line leaves this list once read)
  const last = useRef(-1);
  const pos = useMemo(() => new Map(d.units.map((u, i) => [u.u, i])), [d.units]);
  const lines = useMemo(() => rows.filter((u) => groupOf(u) !== UI_GROUP), [rows]);
  const reach = useMemo(() => (d.present ? lines.filter((u) => d.present!.has(u.u)) : lines), [lines, d.present]);
  const left = Math.max(0, d.readNeed - d.myRead);
  const pct = d.readNeed ? Math.min(100, Math.round((d.myRead / d.readNeed) * 100)) : 100;
  const signed = !!d.st.my_signed;

  const next = () => {
    if (!reach.length) {
      d.toast(d.wholeGame && !d.wholeGame.on
        ? t('None of your unread lines are on the game page now. Turn on "Whole game" to open the hidden rows, or make other choices.', '안 읽은 줄이 지금 게임 페이지에 없어요. "게임 전체"를 켜서 숨은 행을 열거나 다른 선택을 해 보세요.')
        : t('None of your unread lines are on the game page now – they are behind other choices or on another tab of the game.', '안 읽은 줄이 지금 게임 페이지에 없어요. 다른 선택지 뒤나 게임의 다른 탭에 있어요.'), 'info');
      return;
    }
    const after = reach.find((u) => (pos.get(u.u) ?? 0) > last.current) ?? reach[0];
    last.current = pos.get(after.u) ?? -1;
    onJump(after.u);
    d.showInGame(after.u);
  };

  return (
    <Box sx={{ mb: 1, p: 1.25, border: 1, borderColor: !signed && left > 0 ? 'info.main' : 'success.main', borderRadius: 1 }}>
      {d.canWrite && d.readNeed > 0 && (
        <>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {signed ? t('You signed off – thank you!', '서명했어요 – 고마워요!')
              : left > 0 ? t(`Read ${left} more lines to sign off (${d.myRead} of ${d.readNeed}).`, `서명하려면 ${left}줄 더 읽어 주세요 (${d.myRead}/${d.readNeed}).`)
                : t('You have read enough to sign off: press "Finished the game" when you are done.', '서명할 만큼 읽었어요. 다 끝나면 "게임을 끝냈어요"를 눌러 주세요.')}
          </Typography>
          <LinearProgress variant="determinate" color={!signed && left > 0 ? 'info' : 'success'} value={pct} sx={{ my: 0.75, height: 6, borderRadius: 3 }} />
        </>
      )}
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
        {t('A line counts as read once it stays on your screen in the game for 3 seconds – scrolling past quickly does not count.',
          '게임 화면에 3초 동안 머문 줄이 읽은 것으로 셉니다. 빠르게 스크롤하면 세지 않아요.')}
        {d.present && ' ' + t(`${reach.length} of your unread lines are on the game page now (marked with the eye).`, `안 읽은 줄 중 ${reach.length}개가 지금 게임 페이지에 있어요 (눈 표시).`)}
      </Typography>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
        <Button size="small" variant="contained" color="info" startIcon={<SkipNextIcon />} onClick={next} disabled={!lines.length} sx={{ textTransform: 'none' }}>
          {t('Next unread in the game', '게임에서 다음 안 읽은 줄')}
        </Button>
        {d.wholeGame && !d.wholeGame.on && (
          <Button size="small" variant="outlined" color="info" startIcon={<UnfoldMoreIcon />} onClick={d.wholeGame.toggle} sx={{ textTransform: 'none' }}>
            {t('Open hidden rows (Whole game)', '숨은 행 열기 (게임 전체)')}
          </Button>
        )}
      </Stack>
    </Box>
  );
}
