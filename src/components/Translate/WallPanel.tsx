// The wall: every suggestion, comment, wish and report of the game, newest first. Suggestions from
// one pack (LLM batch, bulk replace) collapse into one card with pack-wide actions.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Button, Chip, CircularProgress, MenuItem, Select, Stack, Typography } from '@mui/material';
import { ApiError, CommentKind, Edit, WallItem, trApi } from './api';
import { CommentBox, CommentCard, EditCard, authorLabel, timeAgo } from './cards';
import { useDesk } from './deskContext';
import { useT } from './i18n';
import { KIND_ICON } from './icons';

function KindItem({ kind }: { kind: CommentKind }) {
  const I = KIND_ICON[kind];
  return <I fontSize="small" sx={{ mr: 1, color: 'text.secondary', verticalAlign: 'middle' }} />;
}

type Filter = '' | 'edits' | 'wish' | 'comment' | 'image_text' | 'layout' | 'minor_image' | 'unmatched';

type Block = { kind: 'item'; item: WallItem } | { kind: 'pack'; pack: string; edits: Edit[] };

export default function WallPanel({ initialFilter = '' }: { initialFilter?: Filter }) {
  const t = useT();
  const d = useDesk();
  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [items, setItems] = useState<WallItem[] | null>(null);
  const [more, setMore] = useState(false);
  const [postKind, setPostKind] = useState<CommentKind>(initialFilter === 'wish' ? 'wish' : 'comment');

  const load = useCallback(() => {
    trApi.wall(d.key, { kind: filter }).then((r) => { setItems(r.items); setMore(r.more); }).catch(() => setItems([]));
  }, [d.key, filter]);
  useEffect(() => { setItems(null); load(); }, [load]);
  useEffect(() => { if (d.feedTick) load(); }, [d.feedTick, load]);

  const older = async () => {
    if (!items?.length) return;
    const r = await trApi.wall(d.key, { kind: filter, before: items[items.length - 1].created });
    setItems([...items, ...r.items]);
    setMore(r.more);
  };

  const blocks = useMemo<Block[]>(() => {
    const out: Block[] = [];
    for (const it of items ?? []) {
      if (it.type === 'edit' && it.pack) {
        const last = out[out.length - 1];
        if (last && last.kind === 'pack' && last.pack === it.pack) { last.edits.push(it); continue; }
        out.push({ kind: 'pack', pack: it.pack, edits: [it] });
      } else out.push({ kind: 'item', item: it });
    }
    return out;
  }, [items]);

  const filters: [Filter, string][] = [
    ['', t('All', '전체')], ['edits', t('Suggestions', '제안')], ['wish', t('Wishes', '요청')],
    ['comment', t('Comments', '댓글')], ['image_text', t('Text in images', '그림 속 글자')],
    ['layout', t('Layout', '레이아웃')], ['minor_image', t('Minor in picture', '미성년자 그림')],
    ['unmatched', t('Not found', '못 찾음')],
  ];

  return (
    <Box sx={{ p: 1.5 }}>
      {d.canWrite && (
        <Box sx={{ mb: 1.5 }}>
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography variant="subtitle2" sx={{ flex: 1 }}>{t('Post to everyone', '모두에게 남기기')}</Typography>
            <Select size="small" value={postKind} onChange={(e) => setPostKind(e.target.value as CommentKind)} sx={{ fontSize: 13, '& .MuiSelect-select': { py: 0.5 } }}>
              <MenuItem value="comment"><KindItem kind="comment" />{t('Comment', '댓글')}</MenuItem>
              <MenuItem value="wish"><KindItem kind="wish" />{t('Wish for the whole game', '게임 전체 요청')}</MenuItem>
              <MenuItem value="image_text"><KindItem kind="image_text" />{t('Text in an image', '그림 속 글자')}</MenuItem>
              <MenuItem value="layout"><KindItem kind="layout" />{t('Broken layout', '레이아웃 깨짐')}</MenuItem>
            </Select>
          </Stack>
          {postKind === 'wish' && (
            <Typography variant="caption" color="text.secondary">
              {t('E.g. "call the Orcs Okrs everywhere", "the heroine speaks casually". We turn wishes into batches of fixes you can vote on.',
                '예: "오크를 모두 오크족으로", "여주인공은 반말". 요청은 투표할 수 있는 수정 묶음으로 바뀝니다.')}
            </Typography>
          )}
          <CommentBox
            minRows={2}
            placeholder={postKind === 'wish' ? t('What should change everywhere?', '전체적으로 무엇을 바꿀까요?') : t('Write here…', '여기에 쓰세요…')}
            onSend={async (text) => {
              try { await trApi.comment(d.key, { kind: postKind, text }); load(); d.refresh(); }
              catch (e) { d.toast(e instanceof ApiError ? e.message : String(e), 'error'); }
            }}
          />
        </Box>
      )}
      <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
        {filters.map(([f, label]) => (
          <Chip key={f || 'all'} size="small" label={label} color={filter === f ? 'primary' : 'default'} onClick={() => setFilter(f)} />
        ))}
      </Stack>
      {items === null && <CircularProgress size={20} />}
      {items && items.length === 0 && <Typography color="text.secondary" variant="body2">{t('Nothing here yet.', '아직 아무것도 없어요.')}</Typography>}
      <Stack spacing={1}>
        {blocks.map((b) => b.kind === 'pack'
          ? <PackCard key={`p-${b.pack}-${b.edits[0].id}`} pack={b.pack} edits={b.edits} onChanged={load} />
          : b.item.type === 'edit'
            ? <EditCard key={b.item.id} e={b.item} showUnit onChanged={load} />
            : <CommentCard key={b.item.id} c={b.item} showUnit onChanged={load} />)}
      </Stack>
      {more && <Button fullWidth size="small" sx={{ mt: 1 }} onClick={older}>{t('Older', '이전 항목')}</Button>}
    </Box>
  );
}

function PackCard({ pack, edits, onChanged }: { pack: string; edits: Edit[]; onChanged: () => void }) {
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
    <Box sx={{ border: 1, borderColor: 'secondary.main', borderRadius: 1, p: 1 }}>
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
      {openList && <Stack spacing={1} sx={{ mt: 1 }}>{edits.map((e) => <EditCard key={e.id} e={e} showUnit onChanged={onChanged} />)}</Stack>}
    </Box>
  );
}
