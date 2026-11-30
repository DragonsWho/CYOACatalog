// The wall: every suggestion, comment, wish and report of the game, newest first. Suggestions from
// one pack (LLM batch, bulk replace) collapse into one card with pack-wide actions. Writing apart from
// filtering: one "write" field, a "Show" row with counts; replies sit under their suggestion, which
// comes up with a new reply. Open wishes are pinned on top of "All"; with the wish fields in the schema
// (st.wish_votes) wishes get support, replies and the coordinator's decision.

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Button, Chip, CircularProgress, IconButton, Stack, ToggleButton, ToggleButtonGroup, Tooltip, Typography, useMediaQuery } from '@mui/material';
import { alpha, type Theme } from '@mui/material/styles';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import CloseIcon from '@mui/icons-material/Close';
import { ApiError, Comment, CommentKind, Edit, WallItem, trApi } from './api';
import { CommentBox, CommentCard, EditCard, authorLabel, timeAgo } from './cards';
import { useDesk } from './deskContext';
import { useT } from './i18n';
import { KIND_ICON } from './icons';

// open = suggestions waiting for votes, problems = every report kind (server-side filters)
type Filter = '' | 'edits' | 'wish' | 'comment' | 'image_text' | 'layout' | 'minor_image' | 'unmatched' | 'open' | 'problems';

// at: the block's newest activity (a new reply brings its suggestion up)
type Block = { kind: 'item'; item: WallItem; at: string } | { kind: 'pack'; pack: string; edits: Edit[]; at: string };

type Note = Comment & { type: 'comment' };
const openNotes = (r: { items: WallItem[] }) => r.items.filter((i): i is Note => i.type === 'comment' && !i.resolved);

// memo: no props, so the desk's own re-renders (divider drag, resize) skip it; context changes still reach it
export default memo(function WallPanel() {
  const t = useT();
  const d = useDesk();
  const oneRow = useMediaQuery((th: Theme) => th.breakpoints.down('md')); // phones: the Show chips swipe sideways in one row
  const wishVotes = !!d.st.wish_votes;
  const [filter, setFilter] = useState<Filter>('');
  const [items, setItems] = useState<WallItem[] | null>(null);
  const [more, setMore] = useState(false);
  const [cursor, setCursor] = useState('');
  // the composer stays one "write" field until clicked (null = folded)
  const [compose, setCompose] = useState<'comment' | 'wish' | null>(null);
  // open wishes and the number of open problems (the counts; the pinned block)
  const [side, setSide] = useState<{ wishes: Note[]; problems: number } | null>(null);
  const pinned = filter === '';

  const pages = useRef(1); // pages shown: a refresh after a vote / comment keeps the "Older" ones open
  // keep = re-read every page shown so far (after an action), not only the newest
  const load = useCallback((keep = false) => {
    // "need votes" (and "wishes" with wish votes) bring the replies to their cards along
    const withReplies = filter === 'open' || (wishVotes && filter === 'wish');
    if (!keep) pages.current = 1;
    const deep = async () => {
      const first = await trApi.wall(d.key, { kind: filter });
      let r = { ...first, items: [...first.items] };
      for (let i = 1; i < pages.current && r.more && r.items.length; i++) {
        const o = await trApi.wall(d.key, { kind: filter, before: r.items[r.items.length - 1].created });
        r = { ...r, items: [...r.items, ...o.items], more: o.more };
      }
      return r;
    };
    Promise.all([deep(), withReplies ? trApi.wall(d.key, { kind: 'comment' }) : null])
      .then(([r, c]) => {
        const ids = new Set(r.items.map((i) => i.id));
        const extra = c ? c.items.filter((i) => i.type === 'comment' && ids.has(i.edit || i.reply_to || '')) : [];
        setItems(extra.length ? [...r.items, ...extra].sort((a, b) => (a.created < b.created ? 1 : -1)) : r.items);
        setMore(r.more);
        setCursor(r.items.length ? r.items[r.items.length - 1].created : '');
      })
      .catch(() => setItems([]));
  }, [d.key, filter, wishVotes]);
  const loadSide = useCallback(() => {
    Promise.all([trApi.wall(d.key, { kind: 'wish' }), trApi.wall(d.key, { kind: 'problems' })])
      .then(([w, p]) => setSide({ wishes: openNotes(w), problems: openNotes(p).length }))
      .catch(() => {});
  }, [d.key]);
  const changed = useCallback(() => { load(true); loadSide(); }, [load, loadSide]);
  useEffect(() => { setItems(null); load(); }, [load]);
  useEffect(() => { loadSide(); }, [loadSide]);
  useEffect(() => { if (d.feedTick) { load(true); loadSide(); } }, [d.feedTick, load, loadSide]);

  const older = async () => {
    if (!items?.length || !cursor) return;
    const r = await trApi.wall(d.key, { kind: filter, before: cursor });
    setItems([...items, ...r.items]);
    setMore(r.more);
    pages.current++;
    if (r.items.length) setCursor(r.items[r.items.length - 1].created);
  };

  // replies to a suggestion (or a wish, with wish votes) that is loaded (or pinned) too go under it,
  // oldest first
  const replies = useMemo(() => {
    const m = new Map<string, Comment[]>();
    if (!items) return m;
    // with the wish fields any comment can be replied to (reply_to)
    const ids = new Set(items.filter((i) => i.type === 'edit' || (wishVotes && i.type === 'comment' && !i.reply_to && !i.edit)).map((i) => i.id));
    if (wishVotes) for (const w of side?.wishes ?? []) ids.add(w.id);
    for (const it of items) {
      const to = it.type === 'comment' ? it.edit || it.reply_to || '' : '';
      if (to && ids.has(to)) m.set(to, [it as Comment, ...(m.get(to) ?? [])]);
    }
    return m;
  }, [wishVotes, items, side]);

  const blocks = useMemo<Block[]>(() => {
    const out: Block[] = [];
    const last = (e: WallItem) => {
      const r = replies.get(e.id);
      const x = r?.[r.length - 1]?.created;
      return x && x > e.created ? x : e.created;
    };
    for (const it of items ?? []) {
      if (it.type === 'comment' && replies.has(it.edit || it.reply_to || '')) continue; // shown under its card
      if (pinned && it.type === 'comment' && it.kind === 'wish' && !it.resolved) continue; // in the pinned block
      if (it.type === 'edit' && it.pack) {
        const prev = out[out.length - 1];
        if (prev && prev.kind === 'pack' && prev.pack === it.pack) {
          prev.edits.push(it);
          if (last(it) > prev.at) prev.at = last(it);
          continue;
        }
        out.push({ kind: 'pack', pack: it.pack, edits: [it], at: last(it) });
      } else out.push({ kind: 'item', item: it, at: last(it) });
    }
    out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    return out;
  }, [items, replies, pinned]);

  // What to show, with counts; an empty "Problems" hides
  const few = (n?: number) => (n == null ? undefined : n >= 60 ? '60+' : String(n));
  const need = d.st.votes_to_accept;
  const views: [Filter, string, string | undefined, string][] = [
    ['', t('All', '전체'), undefined, ''],
    ['open', t('Need votes', '투표 대기'), few(d.st.progress.open),
      t(`Suggestions waiting for votes: at +${need} they go into the game`, `투표를 기다리는 제안: +${need}이면 게임에 반영돼요`)],
    ['wish', t('Wishes', '요청'), few(side?.wishes.length), t('Wishes for the whole game, not done yet', '아직 처리되지 않은 게임 전체 요청')],
    ['comment', t('Comments', '댓글'), undefined, t('Questions and talk, replies to suggestions too', '질문과 대화, 제안에 대한 답글도')],
    ['problems', t('Problems', '문제'), few(side?.problems),
      t('Text in pictures, broken layout, minors in pictures, quick fixes whose text was not found', '그림 속 글자, 깨진 레이아웃, 미성년자 그림, 문장을 못 찾은 빠른 수정')],
  ];

  const send = (kind: CommentKind) => async (text: string) => {
    try { await trApi.comment(d.key, { kind, text }); setCompose(null); changed(); d.refresh(); }
    catch (e) { d.toast(e instanceof ApiError ? e.message : String(e), 'error'); }
  };

  const composer = compose === null ? (
    <Box component="button" type="button" data-wall-compose onClick={() => setCompose('comment')}
      sx={{
        width: '100%', display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 1, mb: 1.25, cursor: 'text', textAlign: 'left',
        font: 'inherit', fontSize: 14, color: 'text.secondary', bgcolor: 'transparent', borderRadius: 1,
        border: 1, borderColor: (th) => alpha(th.palette.text.primary, 0.23), '&:hover': { borderColor: 'text.primary' },
      }}>
      <EditOutlinedIcon fontSize="small" />
      <Box component="span" sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {t('Write to everyone: a question, an idea or a wish…', '모두에게 쓰기: 질문, 생각, 요청…')}
      </Box>
    </Box>
  ) : (
    <Box sx={{ mb: 1.25, p: 1, border: 1, borderColor: 'divider', borderRadius: 1 }}>
      <Stack direction="row" spacing={1} alignItems="center">
        <ToggleButtonGroup exclusive size="small" color="info" value={compose} onChange={(_, v) => v && setCompose(v)}
          sx={{ flex: 1, '& .MuiToggleButton-root': { flex: 1, gap: 0.75, py: 0.25, textTransform: 'none' } }}>
          <ToggleButton value="comment"><KIND_ICON.comment fontSize="small" />{t('Comment', '댓글')}</ToggleButton>
          <ToggleButton value="wish"><KIND_ICON.wish fontSize="small" />{t('Wish for the whole game', '게임 전체 요청')}</ToggleButton>
        </ToggleButtonGroup>
        <Tooltip title={t('Cancel', '취소')}><IconButton size="small" onClick={() => setCompose(null)}><CloseIcon fontSize="small" /></IconButton></Tooltip>
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>
        {compose === 'wish'
          ? wishVotes
            ? t('A change for the whole game, e.g. "always write Mana with a capital M". Just describe it: if the coordinator accepts, AI does the line-by-line work and you vote on its fixes.',
              '게임 전체에 대한 변경, 예: "Mana는 항상 대문자 M으로". 설명만 하면 돼요: 코디네이터가 수락하면 AI가 줄마다 고치고, 그 수정안에 투표해요.')
            : t('What should change in the whole game: "always write Mana with a capital M", "the heroine speaks casually". The coordinator turns wishes into a batch of fixes that everyone votes on.',
              '게임 전체에서 바꿀 것: "Mana는 항상 대문자 M으로", "여주인공은 반말". 코디네이터가 요청을 모두가 투표하는 수정 묶음으로 바꿔요.')
          : t('A question or an idea for everyone translating this game. About one line? Write it under that line – there it is read next to the text. Text in a picture or a broken layout: "Report a problem" under the line.',
            '이 게임을 번역하는 모두에게 질문이나 생각을. 한 줄에 대한 것이면 그 줄 아래에 쓰세요 – 글 옆에서 읽혀요. 그림 속 글자나 깨진 레이아웃은 줄 아래 "문제 알리기"로.')}
      </Typography>
      <CommentBox autoFocus minRows={3} placeholder={compose === 'wish' ? t('What should change everywhere?', '전체적으로 무엇을 바꿀까요?') : t('Write here…', '여기에 쓰세요…')}
        onSend={send(compose)} />
    </Box>
  );

  return (
    <Box sx={{ p: 1.5 }}>
      {d.canWrite && composer}
      <Stack direction="row" spacing={0.5} alignItems="center" flexWrap={oneRow ? 'nowrap' : 'wrap'} useFlexGap
        sx={oneRow ? { mb: 1, mx: -1.5, px: 1.5, overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' }, '& > *': { flexShrink: 0 } } : { mb: 1 }}>
        <Typography variant="caption" color="text.secondary" sx={{ mr: 0.25 }}>{t('Show:', '보기:')}</Typography>
        {views.filter(([f, , n]) => f !== 'problems' || (n != null && n !== '0') || filter === f).map(([f, label, n, tip]) => (
          <Tooltip key={f || 'all'} title={tip}>
            <Chip size="small" data-wall-filter={f} color={filter === f ? 'primary' : 'default'} onClick={() => setFilter(f)}
              label={n == null ? label : <>{label} <Box component="b" sx={{ ml: 0.25 }}>{n}</Box></>}
              sx={n === '0' && filter !== f ? { opacity: 0.45 } : undefined} />
          </Tooltip>
        ))}
      </Stack>
      {pinned && side && (
        <Box data-wall-pinned data-tour="wishes" sx={{
          mb: 1.5, p: 1, borderRadius: 1, border: 1,
          borderColor: (th) => alpha(th.palette.warning.main, 0.55), bgcolor: (th) => alpha(th.palette.warning.main, 0.07),
        }}>
          <Stack direction="row" alignItems="center" spacing={0.75}>
            <KIND_ICON.wish fontSize="small" sx={{ color: 'warning.main' }} />
            <Typography variant="subtitle2" sx={{ flex: 1 }}>{t('Wishes for the whole game', '게임 전체 요청')} · {side.wishes.length}</Typography>
            {d.canWrite && (
              <Button size="small" color="warning" onClick={() => setCompose('wish')} sx={{ textTransform: 'none' }}>
                + {t('Wish', '요청')}
              </Button>
            )}
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
            {wishVotes
              ? t('Support the ones you want. Accepted wishes go to AI, which drafts the fixes for everyone to vote on.',
                '원하는 요청에 찬성하세요. 수락된 요청은 AI가 수정안으로 만들고, 모두가 투표해요.')
              : t('Rules for the whole game. The coordinator turns open wishes into a batch of fixes that everyone votes on, then marks them done.',
                '게임 전체에 대한 규칙. 코디네이터가 열린 요청을 모두가 투표하는 수정 묶음으로 바꾸고 처리됨으로 표시해요.')}
          </Typography>
          {side.wishes.length > 0 ? (
            <Stack spacing={0.75} sx={{ mt: 0.75 }} divider={<Box sx={{ borderTop: 1, borderColor: (th) => alpha(th.palette.warning.main, 0.25) }} />}>
              {side.wishes.map((c) => <CommentCard key={c.id} c={c} nested onChanged={changed} replies={replies.get(c.id)} onShowFixes={() => setFilter('open')} />)}
            </Stack>
          ) : (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{t('No open wishes.', '열린 요청이 없어요.')}</Typography>
          )}
        </Box>
      )}
      {items === null && <CircularProgress size={20} />}
      {items && items.length === 0 && <Typography color="text.secondary" variant="body2">{t('Nothing here yet.', '아직 아무것도 없어요.')}</Typography>}
      <Stack spacing={1}>
        {blocks.map((b) => b.kind === 'pack'
          ? <PackCard key={`p-${b.pack}-${b.edits[0].id}`} pack={b.pack} edits={b.edits} replies={replies} onChanged={changed} />
          : b.item.type === 'edit'
            ? <EditCard key={b.item.id} e={b.item} showUnit onChanged={changed} replies={replies.get(b.item.id)} />
            : <CommentCard key={b.item.id} c={b.item} showUnit onChanged={changed} replies={replies.get(b.item.id)} onShowFixes={() => setFilter('open')} />)}
      </Stack>
      {more && <Button fullWidth size="small" sx={{ mt: 1 }} onClick={older}>{t('Older', '이전 항목')}</Button>}
    </Box>
  );
});

function PackCard({ pack, edits, replies, onChanged }: { pack: string; edits: Edit[]; replies: Map<string, Comment[]>; onChanged: () => void }) {
  const t = useT();
  const d = useDesk();
  const [openList, setOpenList] = useState(false);
  const [busy, setBusy] = useState(false);
  const counts = edits.reduce<Record<string, number>>((m, e) => ({ ...m, [e.status]: (m[e.status] ?? 0) + 1 }), {});
  const first = edits[0];
  const act = async (action: 'apply' | 'reject' | 'revert') => {
    setBusy(true);
    try {
      const r = await trApi.packAction(d.key, pack, action);
      d.toast(`${action}: ${r.done}`, 'success');
      onChanged();
      d.refresh();
    } catch (e) {
      d.toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box data-wall-card="pack" sx={{ border: 1, borderColor: 'secondary.main', borderRadius: 1, p: 1 }}>
      <Stack direction="row" spacing={0.75} alignItems="center">
        <Typography variant="caption" sx={{ fontWeight: 700 }}>{authorLabel(first.author, first.source)}</Typography>
        <Chip size="small" label={`${first.source} · ${pack}`} sx={{ height: 18, fontSize: 10 }} />
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>{timeAgo(first.created)}</Typography>
      </Stack>
      <Typography variant="body2" sx={{ mt: 0.5 }}>
        {t(`${edits.length} changes`, `변경 ${edits.length}개`)}: {Object.entries(counts).map(([s, n]) => `${s} ${n}`).join(' · ')}
      </Typography>
      {first.reason && <Typography variant="body2" sx={{ fontStyle: 'italic', color: 'text.secondary' }}>“{first.reason}”</Typography>}
      <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
        <Button size="small" onClick={() => setOpenList((v) => !v)}>{openList ? t('Hide', '숨기기') : t('Show all', '모두 보기')}</Button>
        {d.canModerate && !!counts.open && <Button size="small" color="success" disabled={busy} onClick={() => act('apply')}>{t('Apply all', '모두 반영')}</Button>}
        {d.canModerate && !!counts.open && <Button size="small" disabled={busy} onClick={() => act('reject')}>{t('Reject all', '모두 거절')}</Button>}
        {d.canModerate && !!counts.accepted && <Button size="small" color="warning" disabled={busy} onClick={() => act('revert')}>{t('Revert all', '모두 되돌리기')}</Button>}
      </Stack>
      {openList && <Stack spacing={1} sx={{ mt: 1 }}>{edits.map((e) => <EditCard key={e.id} e={e} showUnit onChanged={onChanged} replies={replies.get(e.id)} />)}</Stack>}
    </Box>
  );
}
