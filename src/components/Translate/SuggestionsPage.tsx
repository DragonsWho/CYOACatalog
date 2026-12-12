// Every suggestion of every game on the desk on one page (/translate/all), oldest first, so none waits
// forgotten in a game nobody opens. Tabs: waiting for votes · applied lately (with the weekly check's
// mark) · weekly check (trusted+: what the check held or recommends). Each row votes in place and
// opens its line in the game (/translate/<key>?u=<unit>) for the context.

import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Container, IconButton, MenuItem, Select, Stack, Tab, Tabs,
  Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import type { Theme } from '@mui/material/styles';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ThumbUpOutlinedIcon from '@mui/icons-material/ThumbUpOutlined';
import ThumbDownOutlinedIcon from '@mui/icons-material/ThumbDownOutlined';
import ThumbUpIcon from '@mui/icons-material/ThumbUp';
import ThumbDownIcon from '@mui/icons-material/ThumbDown';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { AuthContext } from '../../pocketbase/pocketbase';
import { ApiError, Role, SuggestionGame, SuggestionItem, trApi } from './api';
import { authorLabel, timeAgo } from './cards';
import { Diff } from './diff';
import { LANG_LABEL, UiLang, UiLangContext, initialUiLang, storeUiLang, useT } from './i18n';
import { readable } from './text';
import { DeskPathContext } from './deskContext';
import { UiToggle } from './TranslateHub';
import type { RatingProps } from './rating';

type TabId = 'open' | 'applied' | 'check';
type Sort = 'old' | 'new' | 'votes';
const PAGE = 60;

export default function SuggestionsPage({ filterMode }: RatingProps) {
  const [ui, setUi] = useState<UiLang>(initialUiLang);
  return (
    <UiLangContext.Provider value={ui}>
      <Body ui={ui} setUi={(l) => { setUi(l); storeUiLang(l); }} filterMode={filterMode} />
    </UiLangContext.Provider>
  );
}

function Body({ ui, setUi, filterMode }: { ui: UiLang; setUi: (l: UiLang) => void } & RatingProps) {
  const t = useT();
  const deskPath = useContext(DeskPathContext);
  const { signedIn, user } = useContext(AuthContext);
  const phone = useMediaQuery((th: Theme) => th.breakpoints.down('sm'));
  const [role, setRole] = useState<Role | null>(null);
  const [tab, setTab] = useState<TabId>('open');
  const [openAll, setOpen] = useState<SuggestionItem[] | null>(null);
  const [appliedAll, setApplied] = useState<SuggestionItem[] | null>(null);
  const [gamesAll, setGames] = useState<SuggestionGame[]>([]);
  const [checkedAt, setCheckedAt] = useState('');
  const [game, setGame] = useState('');
  const [dir, setDir] = useState('');
  const [sort, setSort] = useState<Sort>('old');
  const [shown, setShown] = useState(PAGE);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const mod = role === 'trusted' || role === 'moderator' || role === 'coordinator';

  const load = useCallback(() => {
    setErr('');
    trApi.me().then((m) => setRole(m.role)).catch(() => setRole('guest'));
    trApi.suggestions({ kind: 'open' }).then((r) => { setOpen(r.items); setGames(r.games); setCheckedAt(r.checked_at ?? ''); })
      .catch((e) => setErr(e instanceof ApiError ? e.message : String(e)));
    trApi.suggestions({ kind: 'applied' }).then((r) => setApplied(r.items)).catch(() => setApplied([]));
  }, []);
  useEffect(() => { load(); }, [load, signedIn, user?.id]);
  useEffect(() => setShown(PAGE), [tab, game, dir, sort]);

  // The site's SFW/NSFW switch, same rule as the hub (ratingFits): sfw hides adult games, nsfw shows
  // only them. Without it NSFW lines showed in SFW mode, past the age gate.
  const games = useMemo(() => gamesAll.filter((g) => !filterMode || filterMode === 'all' || (filterMode === 'sfw' ? !g.nsfw : !!g.nsfw)),
    [gamesAll, filterMode]);
  const gameBy = useMemo(() => new Map(games.map((g) => [g.key, g])), [games]);
  const open = useMemo(() => openAll && openAll.filter((x) => gameBy.has(x.project)), [openAll, gameBy]);
  const applied = useMemo(() => appliedAll && appliedAll.filter((x) => gameBy.has(x.project)), [appliedAll, gameBy]);
  const dirs = useMemo(() => [...new Set(games.map((g) => `${g.src_lang}-${g.dst_lang}`))], [games]);
  // what the weekly check left for a human: held / revert marks and unchecked edits after a release,
  // recommendations for suggestions that waited a week
  const checkItems = useMemo(() => [
    ...(applied ?? []).filter((x) => x.check && x.check.v !== 'ok' && x.check.v !== 'reverted'),
    ...(open ?? []).filter((x) => x.rec),
  ], [applied, open]);
  const source = tab === 'open' ? open : tab === 'applied' ? applied : checkItems;
  const items = useMemo(() => {
    const list = (source ?? []).filter((x) => (!game || x.project === game) && (!dir || (() => {
      const g = gameBy.get(x.project);
      return g && `${g.src_lang}-${g.dst_lang}` === dir;
    })()));
    const at = (x: SuggestionItem) => (tab === 'applied' ? x.decided_at : x.created);
    return list.slice().sort((a, b) => sort === 'votes' ? (b.up + b.down) - (a.up + a.down) || at(a).localeCompare(at(b))
      : sort === 'new' ? at(b).localeCompare(at(a)) : at(a).localeCompare(at(b)));
  }, [source, game, dir, sort, gameBy, tab]);
  // per-game counts for the chips above the list
  const perGame = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of source ?? []) m.set(x.project, (m.get(x.project) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [source]);

  const replace = (x: SuggestionItem) => {
    const upd = (l: SuggestionItem[] | null) => l && l.map((y) => (y.id === x.id ? x : y));
    setOpen(upd);
    setApplied(upd);
  };
  const drop = (id: string) => {
    setOpen((l) => l && l.filter((y) => y.id !== id));
  };
  const fail = (e: unknown) => setNote(e instanceof ApiError ? e.message : String(e));

  const runCheck = async () => {
    try {
      const r = await trApi.runCheck();
      setNote(r.games ? t(`Check queued for ${r.games} game(s). Results come in a few minutes.`, `${r.games}개 게임 점검을 예약했어요. 몇 분 뒤 결과가 나와요.`)
        : t('Nothing to check right now.', '지금은 점검할 것이 없어요.'));
    } catch (e) { fail(e); }
  };

  return (
    <Container maxWidth="lg" sx={phone ? { pt: 0, pb: 2, mt: -2 } : { py: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
        <IconButton size="small" component={RouterLink} to={deskPath}><ArrowBackIcon fontSize="small" /></IconButton>
        <Typography variant={phone ? 'h6' : 'h5'} sx={{ flex: 1, minWidth: 0 }} noWrap>{t('All suggestions', '모든 제안')}</Typography>
        <UiToggle ui={ui} setUi={setUi} short={phone} />
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {t('Every game on the desk in one list, oldest first – so no suggestion waits forgotten. Vote here, or open the line in its game to see the context.',
          '검수 중인 모든 게임의 제안을 오래된 순으로 한곳에 모았어요. 잊힌 제안이 없도록요. 여기서 투표하거나, 게임 속 위치를 열어 맥락을 확인하세요.')}
      </Typography>
      {!signedIn && <Alert severity="info" sx={{ mb: 1.5 }}>{t('Sign in to vote.', '투표하려면 로그인하세요.')}</Alert>}
      {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
      {note && <Alert severity="info" onClose={() => setNote('')} sx={{ mb: 1.5 }}>{note}</Alert>}

      <Tabs value={tab} onChange={(_, v) => { setTab(v); setSort(v === 'applied' ? 'new' : 'old'); }} variant="scrollable" allowScrollButtonsMobile
        sx={{ mb: 1, minHeight: 36, '& .MuiTab-root': { minHeight: 36, textTransform: 'none' } }}>
        <Tab value="open" label={t(`Waiting for votes (${open?.length ?? '…'})`, `투표 대기 (${open?.length ?? '…'})`)} />
        <Tab value="applied" label={t(`Applied lately (${applied?.length ?? '…'})`, `최근 반영 (${applied?.length ?? '…'})`)} />
        {mod && <Tab value="check" label={t(`Weekly check (${checkItems.length})`, `주간 점검 (${checkItems.length})`)} />}
      </Tabs>
      {tab === 'applied' && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
          {t('The last two weeks. In a released game, an edit applied by votes reaches the game after the weekly check; until then the game keeps the old line.',
            '최근 2주. 공개된 게임에서 투표로 반영된 수정은 주간 점검 뒤에 게임에 들어가요. 그 전까지 게임에는 이전 문장이 남아 있어요.')}
        </Typography>
      )}
      {tab === 'check' && (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }} flexWrap="wrap" useFlexGap>
          <Typography variant="caption" color="text.secondary" sx={{ flex: 1, minWidth: 200 }}>
            {t('Every Sunday an AI check reads the edits applied by votes in released games and the suggestions that waited a week. Held edits stay out of the game until someone here ships or reverts them.',
              '매주 일요일 AI 점검이 공개된 게임에서 투표로 반영된 수정과 일주일 넘게 기다린 제안을 읽어요. 보류된 수정은 여기서 누군가 반영하거나 되돌릴 때까지 게임에 들어가지 않아요.')}
            {checkedAt && ` ${t('Last check', '마지막 점검')}: ${timeAgo(checkedAt)}.`}
          </Typography>
          {role === 'coordinator' && <Button size="small" variant="outlined" onClick={runCheck} sx={{ textTransform: 'none' }}>{t('Run the check now', '지금 점검')}</Button>}
        </Stack>
      )}

      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
        <Select size="small" value={game} displayEmpty onChange={(e) => setGame(e.target.value)} sx={{ minWidth: 200, maxWidth: '100%' }}>
          <MenuItem value="">{t('All games', '모든 게임')}</MenuItem>
          {games.map((g) => <MenuItem key={g.key} value={g.key}>{g.title}</MenuItem>)}
        </Select>
        {dirs.length > 1 && (
          <Select size="small" value={dir} displayEmpty onChange={(e) => setDir(e.target.value)}>
            <MenuItem value="">{t('Any language', '모든 언어')}</MenuItem>
            {dirs.map((d) => { const [a, b] = d.split('-'); return <MenuItem key={d} value={d}>{`${LANG_LABEL[a] ?? a} → ${LANG_LABEL[b] ?? b}`}</MenuItem>; })}
          </Select>
        )}
        <Select size="small" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <MenuItem value="old">{t('Oldest first', '오래된 순')}</MenuItem>
          <MenuItem value="new">{t('Newest first', '최신 순')}</MenuItem>
          <MenuItem value="votes">{t('Fewest votes first', '투표 적은 순')}</MenuItem>
        </Select>
      </Stack>
      {!game && perGame.length > 1 && (
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
          {perGame.map(([k, n]) => (
            <Chip key={k} size="small" variant="outlined" onClick={() => setGame(k)} label={`${gameBy.get(k)?.title ?? k} · ${n}`} />
          ))}
        </Stack>
      )}

      {source === null && <CircularProgress size={24} />}
      {source && items.length === 0 && (
        <Typography color="text.secondary">{tab === 'check' ? t('Nothing waits for a decision.', '결정을 기다리는 것이 없어요.') : t('Nothing here.', '없어요.')}</Typography>
      )}
      <Stack spacing={1}>
        {items.slice(0, shown).map((x) => (
          <Row key={x.id} x={x} g={gameBy.get(x.project)} tab={tab} role={role} me={user?.id ?? ''} deskPath={deskPath}
            onChanged={replace} onGone={drop} onError={fail} reload={load} />
        ))}
      </Stack>
      {items.length > shown && (
        <Button sx={{ mt: 1.5, textTransform: 'none' }} onClick={() => setShown((n) => n + PAGE)}>
          {t(`Show more (${items.length - shown})`, `더 보기 (${items.length - shown})`)}
        </Button>
      )}
    </Container>
  );
}

function Row({ x, g, tab, role, me, deskPath, onChanged, onGone, onError, reload }: {
  x: SuggestionItem; g?: SuggestionGame; tab: TabId; role: Role | null; me: string; deskPath: string;
  onChanged: (x: SuggestionItem) => void; onGone: (id: string) => void; onError: (e: unknown) => void; reload: () => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const mod = role === 'trusted' || role === 'moderator' || role === 'coordinator';
  const canVote = !!role && role !== 'guest' && role !== 'blocked' && x.status === 'open' && x.author_id !== me;
  const act = async (f: () => Promise<unknown>, after?: () => void) => {
    setBusy(true);
    try { await f(); after?.(); } catch (e) { onError(e); } finally { setBusy(false); }
  };
  const vote = (v: -1 | 1) => act(async () => {
    const r = await trApi.vote(x.id, x.my === v ? 0 : v);
    onChanged({ ...x, ...r });
    if (r.status !== 'open') reload();
  });
  const isApplied = x.status === 'accepted' || x.status === 'reverted';
  const before = isApplied ? x.prev : x.current;
  const waited = timeAgo(isApplied ? x.decided_at : x.created);
  const check = x.check;
  const checkChip = check && (
    check.v === 'ok' ? <Chip size="small" color="success" variant="outlined" label={t('checked', '점검 완료')} />
      : check.v === 'hold' ? <Chip size="small" color="warning" label={t('held by the check', '점검 보류')} />
        : check.v === 'revert' ? <Chip size="small" color="error" label={t('check: revert', '점검: 되돌리기')} />
          : check.v === 'reverted' ? <Chip size="small" label={t('reverted', '되돌림')} />
            : <Chip size="small" variant="outlined" label={t('waits for the weekly check', '주간 점검 대기')} />
  );
  const recLabel = x.rec && ({ accept: t('check: accept', '점검: 채택'), reject: t('check: reject', '점검: 거절'), discuss: t('check: discuss', '점검: 논의') })[x.rec.rec];
  return (
    <Card variant="outlined" sx={{ p: 1.25, opacity: busy ? 0.6 : 1 }}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 0.75 }}>
        <Chip size="small" component={RouterLink} to={`${deskPath}/${x.project}`} clickable label={g?.title ?? x.project} sx={{ maxWidth: 260 }} />
        {g && <Typography variant="caption" color="text.secondary">{`${LANG_LABEL[g.src_lang] ?? g.src_lang} → ${LANG_LABEL[g.dst_lang] ?? g.dst_lang}`}</Typography>}
        {g?.status === 'published' && <Chip size="small" color="success" variant="outlined" label={t('released', '공개됨')} />}
        <Typography variant="caption" color={isApplied ? 'text.secondary' : 'warning.light'}>
          {isApplied ? t(`applied ${waited} ago`, `${waited} 전 반영`) : t(`waiting ${waited}`, `${waited}째 대기`)}
        </Typography>
        {checkChip}
        {mod && recLabel && <Tooltip title={x.rec?.note ?? ''}><Chip size="small" color={x.rec?.rec === 'accept' ? 'success' : x.rec?.rec === 'reject' ? 'error' : 'default'} label={recLabel} /></Tooltip>}
        <Box sx={{ flex: 1 }} />
        <Button size="small" component={RouterLink} to={`${deskPath}/${x.project}?u=${encodeURIComponent(x.u)}`} endIcon={<OpenInNewIcon sx={{ fontSize: 14 }} />} sx={{ textTransform: 'none' }}>
          {t('Open in the game', '게임에서 보기')}
        </Button>
      </Stack>
      {x.src && (
        <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap', mb: 0.5, wordBreak: 'break-word' }}>{readable(x.src)}</Typography>
      )}
      <Diff before={before ?? ''} after={x.text} />
      {x.reason && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>{t('Why: ', '이유: ')}{x.reason}</Typography>}
      {(check?.note || (mod && x.rec?.note)) && (
        <Typography variant="caption" sx={{ display: 'block', mt: 0.5, color: 'info.light' }}>{t('Check: ', '점검: ')}{check?.note || x.rec?.note}</Typography>
      )}
      <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 0.75 }} flexWrap="wrap" useFlexGap>
        <Typography variant="caption" color="text.secondary" sx={{ mr: 0.5 }}>
          {authorLabel(x.author, x.source)}{isApplied && (x.decided_by ? ` · ${t('applied by', '반영')} ${x.decided_by}` : ` · ${t('applied by votes', '투표로 반영')}`)}
        </Typography>
        {x.status === 'open' && (
          <>
            <IconButton size="small" disabled={!canVote || busy} onClick={() => vote(1)} aria-label={t('Vote for', '찬성')}>
              {x.my === 1 ? <ThumbUpIcon fontSize="small" color="success" /> : <ThumbUpOutlinedIcon fontSize="small" />}
            </IconButton>
            <Typography variant="caption">{x.up}</Typography>
            <IconButton size="small" disabled={!canVote || busy} onClick={() => vote(-1)} aria-label={t('Vote against', '반대')}>
              {x.my === -1 ? <ThumbDownIcon fontSize="small" color="error" /> : <ThumbDownOutlinedIcon fontSize="small" />}
            </IconButton>
            <Typography variant="caption">{x.down}</Typography>
          </>
        )}
        <Box sx={{ flex: 1 }} />
        {mod && x.status === 'open' && (
          <>
            <Button size="small" color="success" disabled={busy} sx={{ textTransform: 'none' }}
              onClick={() => act(() => trApi.editAction(x.id, 'apply'), () => { onGone(x.id); reload(); })}>{t('Apply', '반영')}</Button>
            <Button size="small" color="inherit" disabled={busy} sx={{ textTransform: 'none' }}
              onClick={() => act(() => trApi.editAction(x.id, 'reject'), () => onGone(x.id))}>{t('Reject', '거절')}</Button>
            {x.rec && tab === 'check' && (
              <Button size="small" color="inherit" disabled={busy} sx={{ textTransform: 'none' }}
                onClick={() => act(() => trApi.checkDismiss(x.id), () => onChanged({ ...x, rec: undefined }))}>{t('Dismiss the check', '점검 무시')}</Button>
            )}
          </>
        )}
        {mod && x.status === 'accepted' && check && check.v !== 'ok' && check.v !== 'reverted' && (
          <>
            <Button size="small" color="success" disabled={busy} sx={{ textTransform: 'none' }}
              onClick={() => act(() => trApi.check(x.id, 'ok'), () => onChanged({ ...x, check: { v: 'ok', note: check.note, by: me } }))}>
              {t('Fine – ship it', '괜찮음 – 반영')}
            </Button>
            <Button size="small" color="error" disabled={busy} sx={{ textTransform: 'none' }}
              onClick={() => act(() => trApi.check(x.id, 'revert'), () => onChanged({ ...x, status: 'reverted', check: { v: 'reverted', note: check.note, by: me } }))}>
              {t('Revert', '되돌리기')}
            </Button>
          </>
        )}
      </Stack>
    </Card>
  );
}
