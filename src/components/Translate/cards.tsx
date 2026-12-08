// Suggestion and comment cards, shared by the unit panel and the wall: short texts as now / proposed,
// labelled vote buttons with a votes-to-apply bar, line references in the target language, replies
// under their suggestion, "not found" quick fixes explained. Wishes with votes: WishCard.

import { useContext, useState } from 'react';
import { Box, Button, Chip, IconButton, LinearProgress, Link, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import ThumbUpAltOutlinedIcon from '@mui/icons-material/ThumbUpAltOutlined';
import ThumbDownAltOutlinedIcon from '@mui/icons-material/ThumbDownAltOutlined';
import ThumbUpAltIcon from '@mui/icons-material/ThumbUpAlt';
import ThumbDownAltIcon from '@mui/icons-material/ThumbDownAlt';
import CheckIcon from '@mui/icons-material/Check';
import CloseIcon from '@mui/icons-material/Close';
import UndoIcon from '@mui/icons-material/Undo';
import ReplyIcon from '@mui/icons-material/Reply';
import { AuthContext } from '../../pocketbase/pocketbase';
import { ApiError, Comment, CommentKind, Edit, trApi } from './api';
import { Diff, wordDiff } from './diff';
import { useDesk } from './deskContext';
import { useT } from './i18n';
import { CREDITS_UNIT } from './creditsRender';
import { readable } from './text';
import { KIND_ICON, LlmIcon } from './icons';
import { MinorReportActions, MinorReportBody, ReplacePictureDialog } from './MinorImage';
import { useLab } from './lab/flags';
import { useCtxLabel } from './ctx';

export function timeAgo(ts: string): string {
  const t = Date.parse(ts.replace(' ', 'T'));
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

const STATUS_COLOR: Record<string, 'default' | 'success' | 'warning' | 'error' | 'info'> = {
  open: 'info', accepted: 'success', rejected: 'default', reverted: 'warning', superseded: 'default',
};

export function useStatusLabel() {
  const t = useT();
  return (s: string) => ({
    open: t('open', '투표 중'), accepted: t('applied', '반영됨'), rejected: t('rejected', '거절됨'),
    reverted: t('reverted', '되돌림'), superseded: t('replaced', '교체됨'),
  } as Record<string, string>)[s] ?? s;
}

export function authorLabel(author: string, source?: string): string {
  if (author) return author;
  if (source === 'pack' || source === 'llm') return 'LLM';
  return 'coordinator';
}

export function UnitRef({ u }: { u: string }) {
  const d = useDesk();
  const ctxOf = useCtxLabel(d);
  if (u === CREDITS_UNIT) return <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>Credits (the release&apos;s last row)</Typography>;
  const unit = d.unitById.get(u);
  const ctx = ctxOf(unit);
  // the line by its current translation, so a reader of the target language sees what it is
  const text = d.current(u) || unit?.src || u;
  return (
    // underlined on hover only: a red line under every card was noise
    <Link component="button" variant="caption" underline="hover" onClick={() => d.openUnit(u)} sx={{ textAlign: 'left', display: 'block', color: 'text.secondary' }}>
      {ctx ? `${ctx} · ` : ''}{readable(text).slice(0, 90)}
    </Link>
  );
}

// A short one-line change reads better as two lines than as a merged word diff; the changed words are
// marked in both, else a one-word fix looked like the whole line was rewritten.
function NowProposed({ before, after }: { before: string; after: string }) {
  const t = useT();
  const a = readable(before), b = readable(after);
  if (a.length > 140 || b.length > 140 || a.includes('\n') || b.includes('\n')) return <Diff before={before} after={after} />;
  const segs = a ? wordDiff(a, b) : null;
  const line = (k: 'del' | 'add') => segs
    ? segs.filter((s) => s.k !== (k === 'del' ? 'add' : 'del')).map((s, i) => (
      <Box key={i} component="span" sx={s.k === 'same' ? undefined : k === 'del'
        ? { bgcolor: 'rgba(244,67,54,.18)', textDecoration: 'line-through' }
        : { bgcolor: 'rgba(76,175,80,.25)' }}>{s.t}</Box>
    ))
    : (k === 'del' ? a || '–' : b);
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 1, rowGap: 0.25, typography: 'body2' }}>
      <Typography variant="caption" color="text.secondary" sx={{ pt: 0.25 }}>{t('Now', '지금')}</Typography>
      <Box sx={{ color: 'text.secondary', ...(segs ? {} : { textDecoration: 'line-through', textDecorationColor: 'rgba(244,67,54,.6)' }) }}>{line('del')}</Box>
      <Typography variant="caption" color="success.light" sx={{ pt: 0.25 }}>{t('Proposed', '제안')}</Typography>
      <Box sx={{ fontWeight: 600 }}>{line('add')}</Box>
    </Box>
  );
}

// replies: comments on this suggestion, oldest first, shown under it
export function EditCard({ e, showUnit, onChanged, replies }: { e: Edit; showUnit?: boolean; onChanged?: () => void; replies?: Comment[] }) {
  const t = useT();
  const d = useDesk();
  const { user } = useContext(AuthContext);
  const statusLabel = useStatusLabel();
  const [busy, setBusy] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const mine = !!user && e.author_id === user.id;
  const before = e.status === 'open' ? (d.current(e.u) || d.unitById.get(e.u)?.src || '') : e.prev;
  const need = d.st.votes_to_accept;

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      if (ok) d.toast(ok, 'success');
      onChanged?.();
      d.refresh();
    } catch (err) {
      d.toast(err instanceof ApiError ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  const vote = (v: -1 | 0 | 1) => act(() => trApi.vote(e.id, e.my === v ? 0 : v));

  return (
    <Box data-wall-card={`edit-${e.status}`} sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1, opacity: e.status === 'superseded' || e.status === 'rejected' ? 0.65 : 1 }}>
      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 0.5 }}>
        {!e.author && (e.source === 'pack' || e.source === 'llm') && <LlmIcon sx={{ fontSize: 14, color: 'text.secondary' }} />}
        <Typography variant="caption" sx={{ fontWeight: 700 }}>{authorLabel(e.author, e.source)}</Typography>
        {e.source !== 'human' && <Chip size="small" variant="outlined" label={e.source} sx={{ height: 18, fontSize: 10 }} />}
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>{timeAgo(e.created)}</Typography>
        <Chip size="small" color={STATUS_COLOR[e.status]} label={statusLabel(e.status)} sx={{ height: 20, fontSize: 11 }} />
      </Stack>
      {showUnit && <UnitRef u={e.u} />}
      {e.text === d.unitById.get(e.u)?.src && (
        <Chip size="small" color="info" variant="outlined" label={t('No translation needed – keep the original', '번역 필요 없음 – 원문 그대로')} sx={{ mt: 0.5, height: 20, fontSize: 11 }} />
      )}
      <Box sx={{ my: 0.5 }}><NowProposed before={before} after={e.text} /></Box>
      {e.reason && <Typography variant="body2" sx={{ fontStyle: 'italic', color: 'text.secondary', whiteSpace: 'pre-wrap' }}>“{e.reason}”</Typography>}
      {e.status === 'accepted' && e.decided_at && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          {e.decided_by ? t(`applied by ${e.decided_by}`, `${e.decided_by} 님이 반영`) : t('applied by votes', '투표로 반영')} · {timeAgo(e.decided_at)}
        </Typography>
      )}
      <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 0.5 }}>
        {e.status === 'open' && (
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
            <Tooltip title={mine ? t("Can't vote for your own", '자기 제안에는 투표할 수 없어요') : t('Better than the current text', '지금보다 좋아요')}>
              <span>
                <Button size="small" variant={e.my === 1 ? 'contained' : 'outlined'} color="success" disabled={busy || mine || !d.canWrite} onClick={() => vote(1)}
                  startIcon={e.my === 1 ? <ThumbUpAltIcon fontSize="inherit" /> : <ThumbUpAltOutlinedIcon fontSize="inherit" />} sx={{ textTransform: 'none', py: 0, minWidth: 0 }}>
                  {t('Better', '좋아요')} {e.up}
                </Button>
              </span>
            </Tooltip>
            <Tooltip title={mine ? t("Can't vote for your own", '자기 제안에는 투표할 수 없어요') : t('Worse than the current text', '지금보다 별로예요')}>
              <span>
                <Button size="small" variant={e.my === -1 ? 'contained' : 'outlined'} color="error" disabled={busy || mine || !d.canWrite} onClick={() => vote(-1)}
                  startIcon={e.my === -1 ? <ThumbDownAltIcon fontSize="inherit" /> : <ThumbDownAltOutlinedIcon fontSize="inherit" />} sx={{ textTransform: 'none', py: 0, minWidth: 0 }}>
                  {t('Worse', '별로')} {e.down}
                </Button>
              </span>
            </Tooltip>
            <Tooltip title={t(`Goes into the game at +${need} (good minus bad)`, `+${need}이면 게임에 반영돼요 (좋아요 − 별로)`)}>
              <Stack spacing={0.25} sx={{ minWidth: 92 }}>
                <LinearProgress variant="determinate" color="success" value={Math.max(0, Math.min(100, (e.score / need) * 100))} sx={{ height: 5, borderRadius: 3 }} />
                <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.1 }}>
                  {e.score >= need ? t('applies now', '곧 반영') : t(`+${need - Math.max(0, e.score)} more to apply`, `반영까지 +${need - Math.max(0, e.score)}`)}
                </Typography>
              </Stack>
            </Tooltip>
          </Stack>
        )}
        <Box sx={{ flex: 1 }} />
        {d.canWrite && (
          <Tooltip title={t('Reply', '답글')}>
            <IconButton size="small" onClick={() => setReplyOpen((v) => !v)}><ReplyIcon fontSize="inherit" /></IconButton>
          </Tooltip>
        )}
        {e.status === 'open' && mine && !d.canModerate && (
          <Button size="small" disabled={busy} onClick={() => act(() => trApi.editAction(e.id, 'reject'), t('Withdrawn', '철회했어요'))} sx={{ textTransform: 'none' }}>
            {t('Withdraw', '철회')}
          </Button>
        )}
        {d.canModerate && e.status !== 'accepted' && (
          <Tooltip title={t('Apply now', '바로 반영')}>
            <span><IconButton size="small" color="success" disabled={busy} onClick={() => act(() => trApi.editAction(e.id, 'apply'), t('Applied', '반영했어요'))}><CheckIcon fontSize="inherit" /></IconButton></span>
          </Tooltip>
        )}
        {d.canModerate && e.status === 'open' && (
          <Tooltip title={t('Reject', '거절')}>
            <span><IconButton size="small" disabled={busy} onClick={() => act(() => trApi.editAction(e.id, 'reject'))}><CloseIcon fontSize="inherit" /></IconButton></span>
          </Tooltip>
        )}
        {d.canModerate && e.status === 'accepted' && (
          <Tooltip title={t('Revert', '되돌리기')}>
            <span><IconButton size="small" disabled={busy} onClick={() => act(() => trApi.editAction(e.id, 'revert'), t('Reverted', '되돌렸어요'))}><UndoIcon fontSize="inherit" /></IconButton></span>
          </Tooltip>
        )}
      </Stack>
      {!!replies?.length && (
        <Stack spacing={0.5} sx={{ mt: 0.75, ml: 0.5, pl: 1, borderLeft: 2, borderColor: 'divider' }}>
          {replies.map((c) => <CommentCard key={c.id} c={c} nested onChanged={onChanged} />)}
        </Stack>
      )}
      {replyOpen && (
        <CommentBox
          autoFocus
          placeholder={t('Why better / worse? Other ideas?', '왜 좋은지/별로인지, 다른 의견은?')}
          onSend={(text) => act(() => trApi.comment(d.key, { edit: e.id, text }).then(() => setReplyOpen(false)))}
        />
      )}
    </Box>
  );
}

const KIND_LABEL: Record<CommentKind, [string, string]> = {
  comment: ['comment', '댓글'],
  wish: ['wish', '요청'],
  image_text: ['text in image', '그림 속 글자'],
  layout: ['layout', '레이아웃'],
  unmatched: ['not found', '못 찾음'],
  minor_image: ['minor in picture', '미성년자 그림'],
};

// nested: inside another card (a reply under its suggestion, a pinned wish): no frame, no kind chip.
// replies / onShowFixes: for a wish (with wish votes), its replies and the jump to the fixes made from it.
export function CommentCard({ c, showUnit, onChanged, nested, replies, onShowFixes }: {
  c: Comment; showUnit?: boolean; onChanged?: () => void; nested?: boolean; replies?: Comment[]; onShowFixes?: () => void;
}) {
  const t = useT();
  const d = useDesk();
  const { user } = useContext(AuthContext);
  const mine = !!user && c.author_id === user.id;
  const [replyOpen, setReplyOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const lab = useLab();
  if (d.st.wish_votes && c.kind === 'wish') return <WishCard c={c} nested={nested} replies={replies} onChanged={onChanged} onShowFixes={onShowFixes} />;
  const [en, ko] = c.kind === 'unmatched' ? ['quick fix: text not found', '빠른 수정: 못 찾음'] : KIND_LABEL[c.kind] ?? KIND_LABEL.comment;
  const KindIcon = KIND_ICON[c.kind] ?? KIND_ICON.comment;
  const act = async (a: 'resolve' | 'reopen' | 'delete') => {
    try { await trApi.commentAction(c.id, a); onChanged?.(); d.refresh(); } catch (err) { d.toast(String((err as Error).message), 'error'); }
  };
  const reply = async (text: string) => {
    try { await trApi.comment(d.key, { reply_to: c.id, text }); setReplyOpen(false); onChanged?.(); d.refresh(); } catch (err) { d.toast(String((err as Error).message), 'error'); }
  };
  // replies need the reply_to field (st.wish_votes); a nested card is itself a reply
  const canReply = !nested && d.canWrite && !!d.st.wish_votes && c.kind !== 'minor_image';
  return (
    <Box data-wall-card={c.kind} sx={{ ...(nested ? { py: 0.25 } : { border: 1, borderColor: 'divider', borderRadius: 1, p: 1 }), opacity: c.resolved ? 0.6 : 1 }}>
      <Stack direction="row" spacing={0.75} alignItems="center">
        <Typography variant="caption" sx={{ fontWeight: 700 }}>{c.author || 'coordinator'}</Typography>
        {c.kind !== 'comment' && !nested && (
          <Tooltip title={c.kind === 'unmatched' ? t('From "Many fixes at once": the current translation has no such text, so no line got this fix.', '"한 번에 여러 개 고치기"에서 왔어요: 지금 번역에 이 문장이 없어서 어느 줄에도 들어가지 않았어요.') : ''}>
            <Chip size="small" icon={<KindIcon sx={{ fontSize: 12 }} />} label={t(en, ko)} sx={{ height: 18, fontSize: 10 }} />
          </Tooltip>
        )}
        {c.edit && !nested && <Chip size="small" variant="outlined" label={t('on a suggestion', '제안에 대한 답글')} sx={{ height: 18, fontSize: 10 }} />}
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>{timeAgo(c.created)}</Typography>
        {c.resolved && <Chip size="small" color="success" label={t('done', '처리됨')} sx={{ height: 18, fontSize: 10 }} />}
      </Stack>
      {showUnit && c.u && <UnitRef u={c.u} />}
      {c.kind === 'minor_image' || c.kind === 'image_text'
        ? <><MinorReportBody text={c.text} />{!c.resolved && <MinorReportActions c={c} onChanged={onChanged} />}</>
        : <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', mt: nested ? 0 : 0.5 }}>{c.text}</Typography>}
      {c.kind === 'image_text' && !c.resolved && c.u && d.canModerate && lab('picFix') && (
        <>
          <Button size="small" variant="contained" color="success" sx={{ mt: 0.5 }} onClick={() => setReplaceOpen(true)}>
            {t('Replace picture…', '그림 교체…')}
          </Button>
          <ReplacePictureDialog u={c.u} comment={c.id} open={replaceOpen} onClose={() => setReplaceOpen(false)} onDone={onChanged} />
        </>
      )}
      {c.kind === 'unmatched' && !c.resolved && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          {mine || d.canModerate
            ? t('Find the line with this text (search in Lines), fix it there, then mark this done.', '이 문장이 있는 줄을 찾아("줄"에서 검색) 고친 뒤 처리됨으로 표시하세요.')
            : t('Find the line with this text (search in Lines) and suggest the fix there.', '이 문장이 있는 줄을 찾아("줄"에서 검색) 거기서 수정을 제안하세요.')}
        </Typography>
      )}
      {!!replies?.length && (
        <Stack spacing={0.5} sx={{ mt: 0.75, ml: 0.5, pl: 1, borderLeft: 2, borderColor: 'divider' }}>
          {replies.map((r) => <CommentCard key={r.id} c={r} nested onChanged={onChanged} />)}
        </Stack>
      )}
      {(mine || d.canModerate || canReply) && (
        <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 0.25 }}>
          {(mine || d.canModerate) && c.kind !== 'comment' && (
            <Button size="small" onClick={() => act(c.resolved ? 'reopen' : 'resolve')}>{c.resolved ? t('Reopen', '다시 열기') : t('Mark done', '처리됨')}</Button>
          )}
          {(mine || d.role === 'coordinator') && <Button size="small" color="inherit" onClick={() => act('delete')}>{t('Delete', '삭제')}</Button>}
          <Box sx={{ flex: 1 }} />
          {canReply && (
            <Tooltip title={t('Reply', '답글')}>
              <IconButton size="small" onClick={() => setReplyOpen((v) => !v)}><ReplyIcon fontSize="inherit" /></IconButton>
            </Tooltip>
          )}
        </Stack>
      )}
      {replyOpen && <CommentBox autoFocus placeholder={t('Your reply', '답글')} onSend={reply} />}
    </Box>
  );
}

// A wish for the whole game (st.wish_votes). Support / against is only a signal for the coordinator, who
// decides whether it becomes a batch of fixes; then everyone votes on the fixes like on any suggestion.
// status '' = waiting for the coordinator; declined carries the coordinator's note for everyone.
function WishCard({ c, nested, replies, onChanged, onShowFixes }: {
  c: Comment; nested?: boolean; replies?: Comment[]; onChanged?: () => void; onShowFixes?: () => void;
}) {
  const t = useT();
  const d = useDesk();
  const { user } = useContext(AuthContext);
  const [busy, setBusy] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [why, setWhy] = useState('');
  const mine = !!user && c.author_id === user.id;
  const coord = d.role === 'coordinator';
  const status = c.status || (c.resolved ? 'done' : '');
  const live = status === '' || status === 'accepted';
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); onChanged?.(); d.refresh(); } catch (err) { d.toast(err instanceof ApiError ? err.message : String(err), 'error'); } finally { setBusy(false); }
  };
  const vote = (v: -1 | 1) => act(() => trApi.commentVote(c.id, c.my === v ? 0 : v));
  const [label, tone] = ({
    '': [t('waiting for the coordinator', '코디네이터 검토 대기'), null],
    accepted: [t('accepted', '수락됨'), 'info'],
    declined: [t('declined', '거절됨'), 'error'],
    done: [t('done', '완료'), 'success'],
  } as const)[status];
  const tip = mine ? t("Can't vote for your own", '자기 요청에는 투표할 수 없어요')
    : !live ? t('Already decided', '이미 결정됐어요')
      : t('A signal for the coordinator: how many want this. The coordinator decides.', '코디네이터에게 보내는 신호: 몇 명이 원하는지. 결정은 코디네이터가 해요.');
  const off = busy || mine || !d.canWrite || !live;
  return (
    <Box data-wall-card="wish" sx={{ ...(nested ? { py: 0.25 } : { border: 1, borderColor: 'divider', borderRadius: 1, p: 1 }), opacity: live ? 1 : 0.75 }}>
      <Stack direction="row" spacing={0.75} alignItems="center">
        {!nested && <KIND_ICON.wish sx={{ fontSize: 15, color: 'warning.main' }} />}
        <Typography variant="caption" sx={{ fontWeight: 700 }}>{c.author || 'coordinator'}</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>{timeAgo(c.created)}</Typography>
        {/* colours in sx: the site theme paints every chip the same grey */}
        <Chip size="small" variant="outlined" label={label} sx={{
          height: 20, fontSize: 11,
          ...(tone ? { color: `${tone}.light`, borderColor: (th) => alpha(th.palette[tone].main, 0.6), bgcolor: (th) => alpha(th.palette[tone].main, 0.12) } : {}),
        }} />
      </Stack>
      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', mt: 0.5 }}>{c.text}</Typography>
      {status === 'accepted' && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          {t('AI will draft the fixes, then everyone votes on them.', 'AI가 수정안을 만들면 모두가 투표해요.')}
        </Typography>
      )}
      {status === 'declined' && c.note && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}><b>{t('Coordinator:', '코디네이터:')}</b> {c.note}</Typography>
      )}
      {status === 'done' && (
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography variant="caption" color="text.secondary">{t('Its fixes are up for votes.', '이 요청에서 나온 수정안이 투표 중이에요.')}</Typography>
          {onShowFixes && <Button size="small" onClick={onShowFixes} sx={{ textTransform: 'none', py: 0 }}>{t('Vote on them', '투표하러 가기')}</Button>}
        </Stack>
      )}
      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.5, flexWrap: 'wrap', rowGap: 0.5 }}>
        <Tooltip title={tip}>
          <span>
            <Button size="small" variant={c.my === 1 ? 'contained' : 'outlined'} color="success" disabled={off} onClick={() => vote(1)}
              startIcon={c.my === 1 ? <ThumbUpAltIcon fontSize="inherit" /> : <ThumbUpAltOutlinedIcon fontSize="inherit" />} sx={{ textTransform: 'none', py: 0, minWidth: 0 }}>
              {t('Support', '찬성')} {c.up ?? 0}
            </Button>
          </span>
        </Tooltip>
        <Tooltip title={tip}>
          <span>
            <Button size="small" variant={c.my === -1 ? 'contained' : 'outlined'} color="error" disabled={off} onClick={() => vote(-1)}
              startIcon={c.my === -1 ? <ThumbDownAltIcon fontSize="inherit" /> : <ThumbDownAltOutlinedIcon fontSize="inherit" />} sx={{ textTransform: 'none', py: 0, minWidth: 0 }}>
              {t('Against', '반대')} {c.down ?? 0}
            </Button>
          </span>
        </Tooltip>
        <Box sx={{ flex: 1 }} />
        {d.canWrite && (
          <Tooltip title={t('Reply', '답글')}>
            <IconButton size="small" onClick={() => setReplyOpen((v) => !v)}><ReplyIcon fontSize="inherit" /></IconButton>
          </Tooltip>
        )}
      </Stack>
      {!!replies?.length && (
        <Stack spacing={0.5} sx={{ mt: 0.75, ml: 0.5, pl: 1, borderLeft: 2, borderColor: 'divider' }}>
          {replies.map((r) => <CommentCard key={r.id} c={r} nested onChanged={onChanged} />)}
        </Stack>
      )}
      {replyOpen && (
        <CommentBox autoFocus placeholder={t('Agree? Disagree? Why?', '동의해요? 반대해요? 왜요?')}
          onSend={(text) => act(() => trApi.comment(d.key, { reply_to: c.id, text }).then(() => setReplyOpen(false)))} />
      )}
      {(coord || (mine && status === '')) && (
        <Stack direction="row" spacing={0.5} sx={{ mt: 0.25 }}>
          {coord && status === '' && <Button size="small" color="info" disabled={busy} onClick={() => act(() => trApi.wishDecide(c.id, 'accepted'))}>{t('Accept', '수락')}</Button>}
          {coord && live && <Button size="small" color="error" disabled={busy} onClick={() => setDeclining((v) => !v)}>{t('Decline…', '거절…')}</Button>}
          {coord && status === 'accepted' && <Button size="small" color="success" disabled={busy} onClick={() => act(() => trApi.wishDecide(c.id, 'done'))}>{t('Mark done', '완료로 표시')}</Button>}
          {coord && (status === 'accepted' || status === 'declined') && (
            <Button size="small" color="inherit" disabled={busy} onClick={() => act(() => trApi.wishDecide(c.id, ''))}>{t('Back to waiting', '대기로 되돌리기')}</Button>
          )}
          {(coord || mine) && <Button size="small" color="inherit" disabled={busy} onClick={() => act(() => trApi.commentAction(c.id, 'delete'))}>{t('Delete', '삭제')}</Button>}
        </Stack>
      )}
      {declining && (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
          <TextField size="small" fullWidth autoFocus value={why} onChange={(e) => setWhy(e.target.value)} inputProps={{ maxLength: 2000 }}
            placeholder={t('Why? Everyone will see it', '이유는? 모두에게 보여요')} />
          <Button size="small" variant="contained" color="error" disabled={busy || !why.trim()}
            onClick={() => act(() => trApi.wishDecide(c.id, 'declined', why.trim()).then(() => { setDeclining(false); setWhy(''); }))}>
            {t('Decline', '거절')}
          </Button>
        </Stack>
      )}
    </Box>
  );
}

export function CommentBox({ onSend, placeholder, minRows = 1, autoFocus }: { onSend: (text: string) => Promise<unknown> | void; placeholder: string; minRows?: number; autoFocus?: boolean }) {
  const t = useT();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try { await onSend(text.trim()); setText(''); } finally { setBusy(false); }
  };
  return (
    <Stack direction="row" spacing={1} alignItems="flex-end" sx={{ mt: 1 }}>
      <TextField
        size="small" fullWidth multiline minRows={minRows} maxRows={8} value={text} placeholder={placeholder} autoFocus={autoFocus}
        onChange={(e) => setText(e.target.value)} inputProps={{ maxLength: 4000 }}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); }}
      />
      <Button variant="contained" size="small" disabled={busy || !text.trim()} onClick={send} sx={{ textTransform: 'none' }}>{t('Send', '보내기')}</Button>
    </Stack>
  );
}
