// One line of the translation: source, current text, editor, competing suggestions with votes,
// history (revertable) and the line's discussion. The translation box is the editor (formatted view and
// editing, RichText.tsx); prev / next walk the list from inside a line; reports go through one "Report a
// problem" menu; `inline`: the panel unfolds inside its row of the list. The phone sheet: Fix |
// Discussion on top with Report, the fix in two steps – the text, then why – and the buttons in a footer
// that stays above the keyboard; with the keyboard up the original shrinks, so the field and the buttons
// fit; an unsent edit is kept as a draft, like a folded row's.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, Divider, IconButton, ListItemIcon, Menu, MenuItem, Stack, Tab, Tabs, TextField, Theme, ToggleButton, Tooltip, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import CloseIcon from '@mui/icons-material/Close';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import GpsFixedIcon from '@mui/icons-material/GpsFixed';
import CodeIcon from '@mui/icons-material/Code';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import OutlinedFlagIcon from '@mui/icons-material/OutlinedFlag';
import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import ImageReplaceIcon from '@mui/icons-material/Collections';
import { KIND_ICON } from './icons';
import { useCtxLabel } from './ctx';
import { Diff } from './diff';
import { ApiError, Comment, Edit, WallItem, trApi } from './api';
import { CommentBox, CommentCard, EditCard } from './cards';
import { useLab } from './lab/flags';
import { MinorImageDialog, PictureFixStatus, PictureReportKind, ReplacePictureDialog } from './MinorImage';
import { useDesk } from './deskContext';
import { useT } from './i18n';
import { checkText, isLeftover, lostTags, readable, restoreSpacing, richSafe, textColors } from './text';
import { alpha } from '@mui/material/styles';
import RichText from './RichText';
import { draftOf, saveDraft } from './drafts';
import { tourSignal } from './DeskTour';

// Phone sheet: compact (short text boxes, editor within reach) and onDone closes the sheet after a
// successful suggestion so the reader goes back to the game. inline: unfolded in the list (onClose folds
// it back; an unsent edit stays as a draft); discussion and history start folded.
interface Props { u: string; compact?: boolean; onDone?: () => void; inline?: boolean; onClose?: () => void; keyboard?: boolean }

// Editor palette: the game's colours (most used first), once per project; recent ones per project.
const gameColors = new Map<string, string[]>();
const LS_COLORS = 'tr.colors.';
// Phone sheet: one tap fills the reason (typing on a phone is the slow part)
const REASONS: [string, string][] = [['typo', '오타'], ['sounds unnatural', '어색함'], ['wrong meaning', '뜻이 틀림'], ['wrong tense', '시제'], ['name from the glossary', '용어집의 이름']];
function recentColors(key: string): string[] {
  try { const v = JSON.parse(localStorage.getItem(LS_COLORS + key) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
export default function UnitPanel({ u, compact, onDone, inline, onClose, keyboard }: Props) {
  const t = useT();
  const d = useDesk();
  const unit = d.unitById.get(u);
  const cur = d.current(u);
  const [items, setItems] = useState<WallItem[] | null>(null);
  const [raw, setRaw] = useState(false);
  const [text, setText] = useState(cur || unit?.src || '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [minorOpen, setMinorOpen] = useState(false);
  const [picKind, setPicKind] = useState<PictureReportKind>('minor_image');
  const [replaceOpen, setReplaceOpen] = useState(false);
  const lab = useLab();
  const [reportAt, setReportAt] = useState<HTMLElement | null>(null);
  const [editing, setEditing] = useState(false);
  const [talk, setTalk] = useState(false);
  const [past, setPast] = useState(false);
  const srcRich = useMemo(() => !!unit && richSafe(unit.src) != null, [unit]);
  const curRich = useMemo(() => !!unit && richSafe(cur || unit.src) != null, [unit, cur]);
  const phone = !!compact;
  const [pane, setPane] = useState<'fix' | 'talk'>('fix');
  const [step, setStep] = useState<'text' | 'why'>('text');
  const [restored, setRestored] = useState(false); // the phone sheet opened on an unsent edit
  // Phone sheet: keep the caret (or the focused field) inside the sheet's scrolling middle as the keyboard
  // comes up and as the text grows; the sheet itself never scrolls
  const body = useRef<HTMLDivElement>(null);
  const keepInView = useCallback(() => {
    const box = body.current;
    const el = document.activeElement as HTMLElement | null;
    if (!box || !el || !box.contains(el)) return;
    let r = el.getBoundingClientRect();
    const sel = window.getSelection();
    if (el.isContentEditable && sel && sel.rangeCount) {
      const c = sel.getRangeAt(0).getBoundingClientRect();
      if (c.height) r = c;
    }
    const b = box.getBoundingClientRect();
    if (r.bottom > b.bottom - 8) box.scrollTop += r.bottom - b.bottom + 12;
    else if (r.top < b.top + 8) box.scrollTop -= b.top - r.top + 12;
  }, []);
  // Phone sheet: the keyboard stays up across Fix ↔ Discussion. The tab never takes the focus (mousedown),
  // and the new pane's field takes it within the same tap: an iPhone raises the keyboard only then.
  const switchPane = (v: 'fix' | 'talk') => {
    const a = document.activeElement as HTMLElement | null;
    const typing = !!a && !!body.current?.contains(a) && (a.isContentEditable || a.tagName === 'TEXTAREA');
    flushSync(() => setPane(v));
    if (typing) body.current?.querySelector<HTMLElement>(v === 'talk' ? '[data-talk-box] textarea:not([aria-hidden])' : '[contenteditable="true"], textarea:not([aria-hidden])')?.focus();
  };
  const keepFocus = (e: React.MouseEvent) => e.preventDefault();
  const [recent, setRecent] = useState(() => recentColors(d.key));
  const palette = useMemo(() => {
    if (!unit) return [];
    const id = `${d.key}:${d.units.length}`;
    let game = gameColors.get(id);
    if (!game) { game = textColors(d.units.map((x) => x.src)); gameColors.set(id, game); }
    return [...new Set([...textColors([unit.src]), ...recent, ...game])].slice(0, 40);
  }, [unit, recent, d.key, d.units]);
  const rememberColor = (c: string) => setRecent((r) => {
    const n = [c, ...r.filter((x) => x !== c)].slice(0, 8);
    try { localStorage.setItem(LS_COLORS + d.key, JSON.stringify(n)); } catch { /* storage off */ }
    return n;
  });
  const ctxOf = useCtxLabel(d);
  const walk = !compact && !inline;

  // Neighbours in the list as it is filtered now; Alt+↑ / Alt+↓ move too.
  const order = walk ? d.listOrder() : [];
  const at = order.indexOf(u);
  const prevU = at > 0 ? order[at - 1] : null;
  const nextU = at >= 0 && at < order.length - 1 ? order[at + 1] : null;
  useEffect(() => {
    if (!walk) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      const to = e.key === 'ArrowUp' ? prevU : nextU;
      if (to) { e.preventDefault(); d.openUnit(to, 'list'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [walk, prevU, nextU, d]);

  const load = useCallback(() => {
    trApi.wall(d.key, { u }).then((r) => setItems(r.items)).catch(() => setItems([]));
  }, [d.key, u]);
  useEffect(() => { setItems(null); load(); }, [load]);
  useEffect(() => { if (d.feedTick) load(); }, [d.feedTick, load]);
  // New line or the current text changed under us (someone's fix applied): reset the editor, or pick up
  // the draft this row was folded with (or the phone sheet was closed on).
  const drafting = !!inline || phone;
  useEffect(() => {
    const dr = drafting ? draftOf(d.key, u) : undefined;
    const back = !!dr && dr.base === cur;
    if (dr && back) { setText(dr.text); setReason(dr.reason); } else { setText(cur || unit?.src || ''); setReason(''); }
    setRestored(back);
  }, [u, cur, unit?.src, drafting, d.key]);
  useEffect(() => {
    if (!drafting || !unit) return;
    const f = restoreSpacing(unit.src, text);
    saveDraft(d.key, u, f.trim() !== '' && f !== cur ? { text, reason, base: cur } : null);
  }, [drafting, unit, text, reason, cur, d.key, u]);

  useEffect(() => {
    if (!phone || !keyboard) return undefined;
    const id = window.setTimeout(keepInView, 80); // after the sheet took its new height
    return () => window.clearTimeout(id);
  }, [phone, keyboard, step, pane, text, reason, keepInView]);

  const edits = useMemo(() => (items ?? []).filter((i): i is Edit & { type: 'edit' } => i.type === 'edit'), [items]);
  const comments = useMemo(() => (items ?? []).filter((i): i is Comment & { type: 'comment' } => i.type === 'comment'), [items]);
  const open = edits.filter((e) => e.status === 'open');
  const history = edits.filter((e) => e.status !== 'open');
  // Replies go under their suggestion; the line's discussion keeps the rest.
  const replies = useMemo(() => {
    const m = new Map<string, Comment[]>();
    const ids = new Set(edits.map((e) => e.id));
    for (const c of comments) if (c.edit && ids.has(c.edit)) m.set(c.edit, [c, ...(m.get(c.edit) ?? [])]);
    return m;
  }, [edits, comments]);
  const standalone = comments.filter((c) => !(c.edit && replies.has(c.edit)));

  const glossaryHits = useMemo(
    () => (unit ? d.glossary.filter((g) => g.kind !== 'id' && unit.src.includes(g.src)) : []),
    [d.glossary, unit],
  );
  useEffect(() => { if (open.length) tourSignal('existing'); }, [open.length]);

  if (!unit) return <Typography sx={{ p: 2 }}>{t('Line not found.', '줄을 찾을 수 없습니다.')}</Typography>;

  const typed = text;
  const fixed = restoreSpacing(unit.src, typed);
  const richEditing = d.canWrite && !raw && curRich;
  const warnings = checkText(unit.src, fixed, unit).filter((w) => w !== 'tags' || !richEditing || lostTags(unit.src, fixed));
  const kept = d.kept(unit.u);
  const leftover = !kept && isLeftover(d.srcLang, d.dstLang, unit.src, fixed);
  const changed = fixed.trim() !== '' && fixed !== cur;

  // asIs: suggest the original itself ("no translation needed"), voted like any other variant
  const submit = async (apply: boolean, asIs?: boolean) => {
    setBusy(true);
    try {
      const r = await trApi.suggest(d.key, [{ u, text: asIs && unit ? unit.src : fixed, reason }], { apply });
      if (r.skipped.length) d.toast(r.skipped[0].why, 'info');
      else d.toast(apply ? t('Applied', '반영했어요') : t('Suggestion posted – others can vote now', '제안을 올렸어요. 이제 다른 분들이 투표할 수 있어요'), 'success');
      setReason('');
      if (inline && !r.skipped.length) setText(cur || unit.src || '');
      if (!r.skipped.length) saveDraft(d.key, u, null); // the phone sheet closes before its effects run
      if (!r.skipped.length) tourSignal('suggested');
      load();
      d.refresh();
      if (!r.skipped.length) onDone?.();
    } catch (e) {
      d.toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const flag = async (kind: 'layout') => {
    const note = t('The layout is broken here (text overflows / cut off).', '여기 레이아웃이 깨졌어요 (글자가 넘치거나 잘림).');
    try { await trApi.comment(d.key, { u, kind, text: note }); load(); d.refresh(); d.toast(t('Reported, thanks!', '알려 주셔서 고마워요!'), 'success'); }
    catch (e) { d.toast(String((e as Error).message), 'error'); }
  };

  const show = (s: string) => (raw ? s : readable(s));
  const rich = !raw;
  const inGame = d.present ? d.present.has(u) : null;
  const inputSx = { bgcolor: (th: Theme) => alpha(th.palette.text.primary, 0.06), borderColor: (th: Theme) => alpha(th.palette.text.primary, 0.28) };
  const places = unit.keys.length;

  const changeBox = (
    <Box sx={{ mt: 1, p: 1, borderRadius: 1, bgcolor: 'action.hover' }}>
      <Typography variant="caption" color="text.secondary">{t('Your change', '내 수정')}</Typography>
      {readable(cur) === readable(fixed)
        ? <Typography variant="body2" color="text.secondary">{t('Only the formatting changed (bold, colour…)', '서식만 바뀌었어요 (굵게, 색 등)')}</Typography>
        : <Diff before={cur} after={fixed} />}
    </Box>
  );
  const warnBox = (warnings.length > 0 || leftover || kept || fixed !== typed) && (
    <Stack spacing={0.5} sx={{ mt: 1 }}>
      {warnings.includes('tags') && <Alert severity="warning" sx={{ py: 0 }}>{t('HTML tags differ from the original – check that nothing got lost.', 'HTML 태그가 원문과 달라요. 빠진 것이 없는지 확인하세요.')}</Alert>}
      {warnings.includes('placeholder') && <Alert severity="error" sx={{ py: 0 }}>{t('A picture placeholder like ⟦d1⟧ is missing – keep it.', '⟦d1⟧ 같은 그림 자리표시자가 빠졌어요. 그대로 남겨 두세요.')}</Alert>}
      {warnings.includes('words') && <Alert severity="warning" sx={{ py: 0 }}>{t('[word] variables differ from the original.', '[단어] 변수가 원문과 달라요.')}</Alert>}
      {leftover && (
        <Alert severity="info" sx={{ py: 0 }}
          action={d.canWrite && fixed === cur ? (
            <Button size="small" color="inherit" disabled={busy} onClick={() => submit(false, true)} sx={{ textTransform: 'none' }}>
              {t('No translation needed', '번역 필요 없음')}
            </Button>
          ) : undefined}>
          {t('Still has text in the original language.', '아직 원문 언어가 남아 있어요.')}
        </Alert>
      )}
      {kept && (
        <Alert severity="success" sx={{ py: 0 }}
          action={d.canModerate && d.st.keep?.[unit.u] ? (
            <Button size="small" color="inherit" onClick={() => d.setKeep(unit.u, false).catch((e) => d.toast(String((e as Error).message), 'error'))} sx={{ textTransform: 'none' }}>
              {t('Undo', '되돌리기')}
            </Button>
          ) : undefined}>
          {t('Kept as is: this line needs no translation.', '그대로 둠: 이 줄은 번역이 필요 없어요.')}
        </Alert>
      )}
      {fixed !== typed && <Alert severity="info" sx={{ py: 0 }}>{t('Empty lines between paragraphs will be kept as in the original.', '문단 사이 빈 줄은 원문처럼 유지됩니다.')}</Alert>}
    </Stack>
  );
  const reportMenu = (
    <Menu anchorEl={reportAt} open={!!reportAt} onClose={() => setReportAt(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
      <MenuItem onClick={() => { setReportAt(null); setPicKind('image_text'); setMinorOpen(true); }}>
        <ListItemIcon><KIND_ICON.image_text fontSize="small" /></ListItemIcon>{t('Text in a picture is not translated', '그림 속 글자가 번역 안 됨')}
      </MenuItem>
      <MenuItem onClick={() => { setReportAt(null); flag('layout'); }}>
        <ListItemIcon><KIND_ICON.layout fontSize="small" /></ListItemIcon>{t('Layout is broken here (text cut off / overflows)', '레이아웃 깨짐 (글자가 잘리거나 넘침)')}
      </MenuItem>
      <MenuItem onClick={() => { setReportAt(null); setPicKind('minor_image'); setMinorOpen(true); }} sx={{ color: 'error.light' }}>
        <ListItemIcon><KIND_ICON.minor_image fontSize="small" color="error" /></ListItemIcon>{t('A picture shows a minor…', '그림에 미성년자가 있어요…')}
      </MenuItem>
      {d.canModerate && lab('picFix') && (
        <MenuItem onClick={() => { setReportAt(null); setReplaceOpen(true); }}>
          <ListItemIcon><ImageReplaceIcon fontSize="small" /></ListItemIcon>{t('Replace the picture…', '그림 교체…')}
        </MenuItem>
      )}
    </Menu>
  );
  const minorDialog = (
    <>
      <MinorImageDialog
        u={u} kind={picKind} picked={d.pickedImage(u)} open={minorOpen} onClose={() => setMinorOpen(false)}
        onDone={() => { setMinorOpen(false); load(); d.refresh(); }}
      />
      {replaceOpen && <ReplacePictureDialog u={u} open onClose={() => setReplaceOpen(false)} onDone={() => { load(); d.refresh(); }} />}
    </>
  );
  const rawToggle = (
    <Tooltip title={t('Show raw HTML', 'HTML 보기')}>
      <ToggleButton size="small" value="raw" selected={raw} onChange={() => setRaw((v) => !v)} sx={{ p: 0.25 }}><CodeIcon fontSize="small" /></ToggleButton>
    </Tooltip>
  );

  if (phone) {
    const talkN = open.length + standalone.length;
    const fixPane = step === 'text' ? (
      <>
        {d.canWrite && open.length > 0 && (
          <Typography variant="caption" color="info.light" onMouseDown={keepFocus} onClick={() => switchPane('talk')} sx={{ display: 'block', mb: 0.5, cursor: 'pointer' }}>
            {t(`Already ${open.length} suggestion${open.length > 1 ? 's' : ''} for this line – vote in Discussion →`, `이 줄에 제안이 ${open.length}개 있어요 – 토론에서 투표 →`)}
          </Typography>
        )}
        <Typography variant="overline" color="text.secondary" sx={{ display: 'block', lineHeight: 1.8 }}>{t('Original', '원문')} ({d.srcLang})</Typography>
        {rich && srcRich ? (
          <RichText value={unit.src} readOnly maxHeight={keyboard ? 64 : 88} />
        ) : (
          <Box sx={{ p: 1, bgcolor: 'action.hover', borderRadius: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-word', typography: 'body2', maxHeight: keyboard ? 64 : 88, overflow: 'auto' }}>
            {show(unit.src)}
          </Box>
        )}
        {glossaryHits.length > 0 && (
          <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
            {glossaryHits.map((g) => <Chip key={g.id} size="small" variant="outlined" color={cur.includes(g.dst) ? 'default' : 'warning'} label={`${g.src} → ${g.dst}`} />)}
          </Stack>
        )}
        <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mt: 1 }}>
          <Typography variant="overline" color="text.secondary" sx={{ flex: 1, lineHeight: 1.8 }}>
            {d.canWrite ? t('Translation', '번역') : t('Current translation', '현재 번역')} ({d.dstLang}){d.isEdited(u) ? ` · ${t('edited', '수정됨')}` : ''}
          </Typography>
          {rawToggle}
        </Stack>
        {places > 1 && (
          <Typography variant="caption" color="warning.light" sx={{ display: 'block', mb: 0.5 }}>
            {t(`The same text is in ${places} places – a fix changes them all.`, `같은 글이 ${places}곳에 있어요 – 고치면 모두 바뀝니다.`)}
          </Typography>
        )}
        {restored && changed && (
          <Typography variant="caption" color="info.light" sx={{ display: 'block', mb: 0.5 }}>
            {t('Your unsent edit is back – finish it or Undo.', '보내지 않은 수정을 되살렸어요 – 마저 하거나 되돌리세요.')}
          </Typography>
        )}
        {d.canWrite ? (
          rich && curRich ? (
            // no formatting bar on a phone: the text is what gets fixed here, its formatting stays
            <RichText value={text} onChange={setText} placeholder={t('(not translated yet)', '(아직 번역 안 됨)')} maxHeight={160} autoFocus />
          ) : (
            <>
              {rich && !curRich && (
                <Typography variant="caption" color="warning.light" sx={{ display: 'block', mb: 0.5 }}>
                  {t('This line has special markup (links, pictures…), so it is edited as HTML.', '이 줄에는 특수 마크업(링크, 그림 등)이 있어 HTML로 편집합니다.')}
                </Typography>
              )}
              <TextField
                fullWidth multiline minRows={2} maxRows={6} size="small" value={text} onChange={(e) => setText(e.target.value)} autoFocus
                placeholder={t('(not translated yet)', '(아직 번역 안 됨)')}
                sx={{ '& .MuiInputBase-root': { typography: 'body2', bgcolor: inputSx.bgcolor } }}
              />
            </>
          )
        ) : rich && curRich && cur ? (
          <RichText value={cur} readOnly maxHeight={160} />
        ) : (
          <Box sx={{ p: 1, border: 1, borderColor: 'divider', borderRadius: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-word', typography: 'body2', maxHeight: 160, overflow: 'auto' }}>
            {cur ? show(cur) : <em>{t('(not translated yet)', '(아직 번역 안 됨)')}</em>}
          </Box>
        )}
        {d.canWrite && (changed ? changeBox : (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
            {t('Change the text, then tap Next.', '글을 고친 다음 "다음"을 누르세요.')}
          </Typography>
        ))}
        {d.canWrite && warnBox}
        {!d.canWrite && <Alert severity="info" sx={{ mt: 1, py: 0 }}>{t('Sign in to suggest fixes and vote.', '로그인하면 수정 제안과 투표를 할 수 있어요.')}</Alert>}
        <PictureFixStatus u={u} />
      </>
    ) : (
      <>
        {changeBox}
        <TextField
          label={t('Why? (short, optional)', '이유 (짧게, 선택)')} fullWidth multiline maxRows={3} size="small" autoFocus sx={{ mt: 1.5 }}
          value={reason} onChange={(e) => setReason(e.target.value)} inputProps={{ maxLength: 2000 }}
        />
        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
          {REASONS.map(([en, ko]) => {
            const r = t(en, ko);
            return <Chip key={en} size="small" variant="outlined" label={r} onClick={() => setReason((v) => (v.trim() ? `${v.trim()}, ${r}` : r))} />;
          })}
        </Stack>
        {warnBox}
      </>
    );
    const talkPane = (
      <>
        {items === null && <CircularProgress size={20} sx={{ my: 1 }} />}
        {open.length > 0 && (
          <>
            <Typography variant="subtitle2" sx={{ mb: 0.5 }}>{t('Suggestions – vote!', '제안 – 투표해 주세요!')}</Typography>
            <Stack spacing={1}>{open.map((e) => <EditCard key={e.id} e={e} onChanged={load} replies={replies.get(e.id)} />)}</Stack>
          </>
        )}
        {standalone.length > 0 && (
          <Stack spacing={1} sx={{ mt: open.length ? 1.5 : 0 }}>
            {standalone.slice().reverse().map((c) => <CommentCard key={c.id} c={c} onChanged={load} />)}
          </Stack>
        )}
        {items !== null && !open.length && !standalone.length && (
          <Typography variant="body2" color="text.secondary">{t('Nothing here yet. Ask or explain something about this line.', '아직 아무것도 없어요. 이 줄에 대해 묻거나 설명해 주세요.')}</Typography>
        )}
        {d.canWrite && (
          <Box data-talk-box sx={{ mt: 1 }}>
            <CommentBox
              placeholder={t('Ask or explain something about this line…', '이 줄에 대해 묻거나 설명해 주세요…')}
              onSend={async (msg) => { await trApi.comment(d.key, { u, text: msg }); load(); d.refresh(); }}
            />
          </Box>
        )}
        {history.length > 0 && (
          <>
            <Button size="small" color="inherit" onClick={() => setPast((v) => !v)} sx={{ mt: 1, textTransform: 'none', color: 'text.secondary' }}
              endIcon={<ArrowDropDownIcon sx={{ transform: past ? 'rotate(180deg)' : 'none' }} />}>
              {t(`History (${history.length})`, `기록 (${history.length})`)}
            </Button>
            {past && <Stack spacing={1}>{history.map((e) => <EditCard key={e.id} e={e} onChanged={load} replies={replies.get(e.id)} />)}</Stack>}
          </>
        )}
      </>
    );
    return (
      // 16px in every field: iPhone zooms the page into a smaller one and the sheet slides off
      <Box data-tr-sheet sx={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0, '& textarea, & input, & [contenteditable="true"]': { fontSize: 16 } }}>
        {/* one row on top, also with the keyboard up: the switch, Report, close */}
        <Stack direction="row" alignItems="center" sx={{ flexShrink: 0, pr: 0.5, borderBottom: 1, borderColor: 'divider' }}>
          <Tabs value={pane} onMouseDown={keepFocus} onChange={(_, v) => switchPane(v)} variant="fullWidth"
            sx={{ flex: 1, minWidth: 0, minHeight: 40, '& .MuiTab-root': { minHeight: 40, py: 0, textTransform: 'none', fontSize: 14 } }}>
            <Tab value="fix" label={d.canWrite ? t('Fix', '고치기') : t('Text', '글')} />
            <Tab value="talk" data-tour={open.length ? 'suggestions' : undefined} label={talkN ?<span>{t('Discussion', '토론')} <b>{talkN}</b></span> : t('Discussion', '토론')} />
          </Tabs>
          {d.canWrite && (
            <Tooltip title={t('Report a problem', '문제 알리기')}>
              <IconButton aria-label={t('Report a problem', '문제 알리기')} onClick={(e) => setReportAt(e.currentTarget)} sx={{ color: 'text.secondary' }} data-tour="report">
                <OutlinedFlagIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
          <IconButton aria-label={t('Close', '닫기')} onClick={onDone}><CloseIcon fontSize="small" /></IconButton>
        </Stack>
        <Box ref={body} onInput={keepInView} sx={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', overscrollBehavior: 'contain', px: 1.5, py: 1 }}>
          {pane === 'fix' ? fixPane : talkPane}
        </Box>
        {pane === 'fix' && d.canWrite && (
          <Stack direction="row" spacing={1} alignItems="center" sx={{ flexShrink: 0, px: 1.5, py: 1, borderTop: 1, borderColor: 'divider' }}>
            {step === 'text' ? (
              <>
                {/* nothing typed yet: back to the game (the sheet and the keyboard go) */}
                {changed
                  ? <Button color="inherit" onClick={() => setText(cur || unit.src || '')} sx={{ textTransform: 'none' }}>{t('Undo', '되돌리기')}</Button>
                  : <Button color="inherit" startIcon={<ArrowBackIcon />} onClick={onDone} sx={{ textTransform: 'none' }}>{t('Back', '뒤로')}</Button>}
                <Box sx={{ flex: 1 }} />
                <Button variant="contained" disabled={!changed} onClick={() => setStep('why')} endIcon={<ArrowForwardIcon />} sx={{ textTransform: 'none' }}>
                  {t('Next', '다음')}
                </Button>
              </>
            ) : (
              <>
                <Button color="inherit" startIcon={<ArrowBackIcon />} onClick={() => setStep('text')} sx={{ textTransform: 'none' }}>{t('Back', '뒤로')}</Button>
                <Box sx={{ flex: 1 }} />
                {d.canModerate && (
                  <Button variant="outlined" color="success" disabled={busy || !changed} onClick={() => submit(true)} sx={{ textTransform: 'none' }}>{t('Apply now', '바로 반영')}</Button>
                )}
                <Button variant="contained" disabled={busy || !changed} onClick={() => submit(false)} sx={{ textTransform: 'none' }}>{t('Suggest', '제안하기')}</Button>
              </>
            )}
          </Stack>
        )}
        {reportMenu}
        {d.canWrite && minorDialog}
      </Box>
    );
  }

  return (
    <Box sx={{ p: inline ? 1 : 1.5 }}>
      <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mb: 1 }}>
        {inline ? (
          <Tooltip title={t('Fold back (Esc)', '접기 (Esc)')}>
            <IconButton size="small" onClick={onClose}><ExpandLessIcon fontSize="small" /></IconButton>
          </Tooltip>
        ) : <IconButton size="small" onClick={() => d.openUnit(null)}><ArrowBackIcon fontSize="small" /></IconButton>}
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }} noWrap title={ctxOf(unit)}>
          {inline ? (places > 1 ? t(`the same text in ${places} places`, `같은 글이 ${places}곳에`) : '') : <>{ctxOf(unit) || unit.u}{places > 1 ? ` · ${t(`${places} places`, `${places}곳`)}` : ''}</>}
        </Typography>
        {walk && (
          <Stack direction="row" alignItems="center" sx={{ border: 1, borderColor: 'divider', borderRadius: 1 }}>
            <Tooltip title={t('Previous line in the list (Alt+↑)', '목록의 이전 줄 (Alt+↑)')}>
              <span><IconButton size="small" disabled={!prevU} onClick={() => prevU && d.openUnit(prevU, 'list')} sx={{ p: 0.25 }}><ChevronLeftIcon fontSize="small" /></IconButton></span>
            </Tooltip>
            <Typography variant="caption" color="text.secondary" sx={{ px: 0.5, whiteSpace: 'nowrap' }}>
              {at >= 0 ? t(`${at + 1} of ${order.length}`, `${order.length} 중 ${at + 1}`) : '–'}
            </Typography>
            <Tooltip title={t('Next line in the list (Alt+↓)', '목록의 다음 줄 (Alt+↓)')}>
              <span><IconButton size="small" disabled={!nextU} onClick={() => nextU && d.openUnit(nextU, 'list')} sx={{ p: 0.25 }}><ChevronRightIcon fontSize="small" /></IconButton></span>
            </Tooltip>
          </Stack>
        )}
        {rawToggle}
        {inGame === false ? (
          <Tooltip title={t('Not on the game page now: a hidden row, another tab or behind a choice. “Whole game” opens hidden rows.', '지금 게임 페이지에 없어요: 숨은 행, 다른 탭, 또는 선택지 뒤. "게임 전체"로 숨은 행을 열 수 있어요.')}>
            <span><IconButton size="small" disabled><VisibilityOffOutlinedIcon fontSize="small" /></IconButton></span>
          </Tooltip>
        ) : (
          <Tooltip title={inGame ? t('In the game now – show it there', '지금 게임에 있어요 – 게임에서 보기') : t('Show in the game', '게임에서 보기')}>
            <IconButton size="small" onClick={() => d.showInGame(u)} color={inGame ? 'info' : 'default'}>
              {inGame ? <VisibilityOutlinedIcon fontSize="small" /> : <GpsFixedIcon fontSize="small" />}
            </IconButton>
          </Tooltip>
        )}
      </Stack>

      <Typography variant="overline" color="text.secondary">{t('Original', '원문')} ({d.srcLang})</Typography>
      {rich && srcRich ? (
        <RichText value={unit.src} readOnly maxHeight={compact ? 110 : 220} />
      ) : (
        <Box sx={{ p: 1, bgcolor: 'action.hover', borderRadius: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-word', typography: 'body2', maxHeight: compact ? 110 : 220, overflow: 'auto' }}>
          {show(unit.src)}
        </Box>
      )}
      {glossaryHits.length > 0 && (
        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
          {glossaryHits.map((g) => (
            <Chip key={g.id} size="small" variant="outlined" color={cur.includes(g.dst) ? 'default' : 'warning'} label={`${g.src} → ${g.dst}`} />
          ))}
        </Stack>
      )}

      <Typography variant="overline" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
        {d.canWrite ? t('Translation', '번역') : t('Current translation', '현재 번역')} ({d.dstLang}){d.isEdited(u) ? ` · ${t('edited', '수정됨')}` : ''}
      </Typography>
      {d.canWrite && rich && curRich ? (
        <Box>
          <RichText value={text} onChange={setText} placeholder={t('(not translated yet)', '(아직 번역 안 됨)')} palette={palette} onColor={rememberColor} />
          {!changed && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
              {t('Edit right here as in the game. Select words for bold or a colour from the bar above; </> shows the HTML.', '게임처럼 여기서 바로 고치세요. 단어를 고르고 위 막대에서 굵게나 색을 정해요. </>는 HTML 보기.')}
            </Typography>
          )}
          {changed && changeBox}
        </Box>
      ) : d.canWrite ? (
        <Box>
          {rich && !curRich && (
            <Typography variant="caption" color="warning.light" sx={{ display: 'block', mb: 0.5 }}>
              {t('This line has special markup (links, pictures…), so it is edited as HTML.', '이 줄에는 특수 마크업(링크, 그림 등)이 있어 HTML로 편집합니다.')}
            </Typography>
          )}
          {editing || changed ? (
            <TextField
              fullWidth multiline minRows={2} maxRows={14} size="small" value={text} onChange={(e) => setText(e.target.value)}
              autoFocus={editing && !changed} onBlur={() => { if (!changed) setEditing(false); }}
              placeholder={t('(not translated yet)', '(아직 번역 안 됨)')}
              sx={{ '& .MuiInputBase-root': { typography: 'body2', bgcolor: inputSx.bgcolor } }}
            />
          ) : (
            <Tooltip title={t('Click to edit', '클릭해서 고치기')} placement="top-end">
              <Box onClick={() => setEditing(true)} sx={{
                p: 1, border: 1, ...inputSx, borderRadius: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-word', typography: 'body2',
                maxHeight: compact ? 110 : 220, overflow: 'auto', cursor: 'text', '&:hover': { borderColor: 'warning.main' },
              }}>
                {cur ? show(cur) : <em>{t('(not translated yet)', '(아직 번역 안 됨)')}</em>}
              </Box>
            </Tooltip>
          )}
          {!changed && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
              {editing
                ? t('Change the text – “Suggest” appears as soon as something changed.', '글자를 고치면 바로 "제안하기" 버튼이 나타납니다.')
                : t('See a better wording? Click the translation and edit it right here.', '더 나은 표현이 있나요? 번역을 클릭해서 바로 고치세요.')}
            </Typography>
          )}
          {changed && changeBox}
        </Box>
      ) : rich && curRich && cur ? (
        <RichText value={cur} readOnly maxHeight={compact ? 110 : 220} />
      ) : (
        <Box sx={{ p: 1, border: 1, borderColor: 'divider', borderRadius: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-word', typography: 'body2', maxHeight: compact ? 110 : 220, overflow: 'auto' }}>
          {cur ? show(cur) : <em>{t('(not translated yet)', '(아직 번역 안 됨)')}</em>}
        </Box>
      )}

      <PictureFixStatus u={u} />

      {d.canWrite && (
        <Box sx={{ mt: 1.5 }}>
          {changed && (
            <TextField
              label={t('Why? (short)', '이유 (짧게)')} fullWidth size="small" sx={{ mt: 1 }}
              placeholder={t('e.g. "past tense", "sounds unnatural", "name from the glossary"', '예: "시제", "어색함", "용어집의 이름"')}
              value={reason} onChange={(e) => setReason(e.target.value)} inputProps={{ maxLength: 2000 }}
            />
          )}
          {warnBox}
          <Stack direction="row" spacing={1} sx={{ mt: 1 }} alignItems="center">
            {changed && (
              <Button variant="contained" size="small" disabled={busy || !changed} onClick={() => submit(false)}>
                {t('Suggest', '제안하기')}
              </Button>
            )}
            {d.canModerate && changed && (
              <Button variant="outlined" size="small" color="success" disabled={busy || !changed} onClick={() => submit(true)}>
                {t('Apply now', '바로 반영')}
              </Button>
            )}
            {changed && (
              <Button size="small" color="inherit" disabled={busy} onClick={() => { setText(cur || unit.src || ''); setReason(''); setEditing(false); }}>
                {t('Undo', '되돌리기')}
              </Button>
            )}
            <Box sx={{ flex: 1 }} />
            <Button size="small" color="inherit" startIcon={<OutlinedFlagIcon fontSize="small" />} endIcon={<ArrowDropDownIcon />}
              onClick={(e) => setReportAt(e.currentTarget)} sx={{ textTransform: 'none', color: 'text.secondary' }} data-tour="report">
              {t('Report a problem', '문제 알리기')}
            </Button>
            {reportMenu}
          </Stack>
          {minorDialog}
        </Box>
      )}

      {items === null && <CircularProgress size={20} sx={{ mt: 2 }} />}
      {open.length > 0 && (
        <>
          <Divider sx={{ my: 1.5 }} />
          <Box data-tour="suggestions">
            <Typography variant="subtitle2" sx={{ mb: 0.5 }}>{t('Suggestions – vote!', '제안 – 투표해 주세요!')}</Typography>
            <Stack spacing={1}>{open.map((e) => <EditCard key={e.id} e={e} onChanged={load} replies={replies.get(e.id)} />)}</Stack>
          </Box>
        </>
      )}

      {inline && (
        <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
          <Button size="small" color="inherit" onClick={() => setTalk((v) => !v)} sx={{ textTransform: 'none', color: 'text.secondary' }}
            endIcon={<ArrowDropDownIcon sx={{ transform: talk ? 'rotate(180deg)' : 'none' }} />}>
            {standalone.length ? t(`Discussion (${standalone.length})`, `토론 (${standalone.length})`) : t('Discuss this line', '이 줄 토론하기')}
          </Button>
          {history.length > 0 && (
            <Button size="small" color="inherit" onClick={() => setPast((v) => !v)} sx={{ textTransform: 'none', color: 'text.secondary' }}
              endIcon={<ArrowDropDownIcon sx={{ transform: past ? 'rotate(180deg)' : 'none' }} />}>
              {t(`History (${history.length})`, `기록 (${history.length})`)}
            </Button>
          )}
        </Stack>
      )}
      {(!inline || talk) && (
        <>
          {!inline && <Divider sx={{ my: 1.5 }} />}
          {!inline && <Typography variant="subtitle2">{t('Discussion', '토론')}</Typography>}
          <Stack spacing={1} sx={{ mt: 0.5 }}>
            {standalone.slice().reverse().map((c) => <CommentCard key={c.id} c={c} onChanged={load} />)}
          </Stack>
          {d.canWrite && (
            <CommentBox
              placeholder={t('Ask or explain something about this line…', '이 줄에 대해 묻거나 설명해 주세요…')}
              onSend={async (text) => { await trApi.comment(d.key, { u, text }); load(); d.refresh(); }}
            />
          )}
        </>
      )}

      {history.length > 0 && (!inline || past) && (
        <>
          <Divider sx={{ my: 1.5 }} />
          {!inline && <Typography variant="subtitle2" sx={{ mb: 0.5 }}>{t('History', '기록')}</Typography>}
          <Stack spacing={1}>{history.map((e) => <EditCard key={e.id} e={e} onChanged={load} replies={replies.get(e.id)} />)}</Stack>
        </>
      )}
    </Box>
  );
}
