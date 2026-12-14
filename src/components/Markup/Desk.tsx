// /markup (old address /markup-lab): the feed of crowd markup edits (spec §9 "the desk"). Each line: the cut of the
// card, was → now, the reason, who, the state; votes, comments, and the decision for trusted players and
// moderators. Work on a game happens on its page; the desk is only the queue and the list.
// Filters live in the address, so a link can be shared: ?game=<id> – one game's edits, ?by=<account id>&name=<shown
// name> – one participant's. "Show the place" opens the game at the card (?mk=<page>~<card>, MarkupRoot).
// Moderators also undo a live edit and roll back everything of one participant (this game or the whole site).
// No night agent for now (2026-11-22): Waiting and Requests list the oldest first, so nothing rots at the bottom,
// and a trusted player answers a request – makes the rule on the game page, then marks it done or not doable.

import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';
import { Box, ButtonBase, Container, Typography, useMediaQuery } from '@mui/material';
import ChatBubbleOutline from '@mui/icons-material/ChatBubbleOutline';
import ThumbDownOutlined from '@mui/icons-material/ThumbDownOutlined';
import ThumbUpOutlined from '@mui/icons-material/ThumbUpOutlined';
import UndoIcon from '@mui/icons-material/Undo';
import PlaceOutlined from '@mui/icons-material/PlaceOutlined';
import CloseIcon from '@mui/icons-material/Close';
import { AuthContext } from '../../pocketbase/pocketbase';
import { BundleManifest, fetchManifest } from '../StaticViewer/bundle';
import type { MkOp, Px } from './model';
import { isSwap, opText, pickText, priceText, upsText } from './model';
import { PageCut } from './PageCanvas';
import MkSafe from './Safe';
import { mkLentFrom, mkVoted } from './store';
import { GameWait, Level, SrvRow, decideEdit, fetchFeed, fetchGames, fetchPages, isRequest, myLevel, rollbackAuthor, srvTime, voteEdit, withdrawEdit } from './sync';
import { BAD, Btn, DIM, Fld, OK, Seg, Tag, WARN } from './ui';

type View = 'proposed' | 'all' | 'ask' | 'mine' | 'games';

// the game page: the lab in dev, the live page for beta testers (the lab route does not exist there).
// A version's bundle (static pages under an interactive card) is keyed by the variant id: its page is
// the card's page with ?v=<label> (manifest.card / manifest.version, build.py --variant-id).
const gameHref = (id: string, m?: BundleManifest | null) => {
  const base = import.meta.env.DEV ? '/game-lab/' : '/game/';
  return m?.card ? `${base}${m.card}?v=${encodeURIComponent(m.version ?? '')}` : `${base}${id}`;
};
// the game at the edit's card (a group op has no card: the page only)
const placeHref = (r: SrvRow, m?: BundleManifest | null) => {
  const href = gameHref(r.game, m);
  return `${href}${href.includes('?') ? '&' : '?'}mk=${r.op.page}${r.op.card ? `~${encodeURIComponent(r.op.card)}` : ''}`;
};
// an open item older than this has waited long enough to be marked (the night agent used to take it at 3 days)
const STALE = 3 * 86400e3;
const ago = (at: number) => { const m = Math.max(1, Math.round((Date.now() - at) / 60e3)); return m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const takesText = (n: number | undefined) => (n == null ? '' : n === 1 ? 'once' : n ? `×${n}` : 'any number');
// a group id is "<page>:§<heading>" for the auto layer; a player's group has no readable name here
const groupName = (id: string) => (id.includes('§') ? `“${id.split('§')[1]}”` : 'a group');

const STATE: Record<string, [string, string]> = {
  proposed: ['waits for a check', WARN], asked: ['open request', WARN], done: ['done', OK], cant: ['can’t be done', DIM], rejected: ['turned down', BAD], withdrawn: ['taken back', DIM], reverted: ['rolled back', BAD],
};

function DeskRow({ r, m, level, guest, onChanged, filter }: { r: SrvRow; m: BundleManifest | null | undefined; level: Level; guest: boolean; onChanged: () => void; filter: (p: Record<string, string>) => void }) {
  const narrow = useMediaQuery('(max-width:599px)');
  const nav = useNavigate();
  const [vote, setVote] = useState(r.my ?? 0);
  const [say, setSay] = useState<null | 'comment' | 'reason' | 'undoAll'>(null);
  const [site, setSite] = useState(false); // roll back on the whole site, not only this game
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => setVote(r.my ?? 0), [r.my]);
  const op = r.op;
  const all: MkOp[] = [op, ...(r.more ?? [])];
  const isG = op.op === 'sec' || op.op === 'unsec' || op.op === 'grule' || op.op === 'gunrule';
  const swap = isSwap(all); // a currency renamed on many cards: the reason says which
  const box: Px | undefined = op.op === 'box' || op.op === 'add' ? op.b : isG ? r.wasG?.b ?? undefined : r.was?.b;
  const old = op.op === 'box' ? r.was?.b : null;
  const name = swap ? `${new Set(all.map((o) => o.card)).size} cards` : op.op === 'look' ? 'Game’s colour' : op.op === 'budget' ? 'Game’s starting budget' : op.op === 'style' ? 'Game’s card look' : isG ? (op.op === 'sec' ? `Group “${op.n}”` : `Group ${groupName(op.g)}`) : r.was?.n ?? (op.op === 'add' ? op.n : 'Card');
  const wasText = swap ? null : op.op === 'sec' ? (r.wasG ? pickText(r.wasG) : null)
    : !r.was ? null : op.op === 'name' ? `“${r.was.n}”` : op.op === 'cost' ? priceText(r.was.c) : op.op === 'takes' ? takesText(r.was.takes) : op.op === 'ups' ? upsText(r.was.ups) : null;
  const nowText = swap ? 'currency renamed' : op.op === 'name' ? `“${op.n}”` : op.op === 'cost' ? priceText(op.c) : op.op === 'takes' ? takesText(op.takes) : op.op === 'ups' ? upsText(op.ups)
    : op.op === 'group' ? all.filter((o) => o.op === 'group').map((o) => (o.op === 'group' ? `${o.on ? 'in' : 'out of'} ${groupName(o.g)}` : '')).join(', ')
      : op.op === 'sec' ? `${r.wasG ? '' : 'new group, '}${pickText(op)}` : opText(op);
  const req = isRequest(op);
  const [label, color] = req ? STATE[r.state === 'proposed' ? 'asked' : r.state === 'accepted' ? 'done' : r.state === 'rejected' ? 'cant' : r.state] ?? [r.state, DIM]
    : r.state === 'accepted' ? [r.checked ? 'out' : 'out · unchecked', OK] : STATE[r.state] ?? [r.state, DIM];
  const waited = r.state === 'proposed' ? Date.now() - srvTime(r.at) : 0;
  const done = (x: { error?: string }) => { if (x.error) setErr(x.error); else { setErr(''); onChanged(); } };
  const cast = (v: 1 | -1) => {
    const next = vote === v ? 0 : v;
    setVote(next);
    void voteEdit(r.game, r.id, next).then((x) => { if (!x.error) mkVoted(r.game, r.id, next, { st: r.state, mine: r.mine, op: r.op, more: r.more, at: srvTime(r.at) }); done(x); });
  };
  const send = () => {
    if (!text.trim()) return;
    const p = say === 'undoAll' ? rollbackAuthor(r.game, r.id, text.trim(), site)
      : say === 'reason' ? decideEdit(r.game, r.id, false, text.trim()) : voteEdit(r.game, r.id, vote, text.trim());
    void p.then((x) => { done(x); if (!x.error) { setSay(null); setText(''); } });
  };
  const open = r.state === 'proposed' || (r.state === 'accepted' && !r.checked);
  const strong = level === 'mod' || level === 'trusted';
  const mod = level === 'mod';
  const who = r.mine ? 'you' : r.by || (r.guest ? 'a guest' : 'someone');
  const mineUp = r.my === 1 ? 1 : 0;
  const mineDn = r.my === -1 ? 1 : 0;
  const up = guest ? r.up : r.up - mineUp + (vote === 1 ? 1 : 0);
  const down = guest ? r.down : r.down - mineDn + (vote === -1 ? 1 : 0);
  return (
    <Box sx={{ display: 'flex', gap: 1.5, py: 1.5, borderTop: '1px solid rgba(255,255,255,.1)' }}>
      <Box sx={{ width: { xs: 72, sm: 96 }, flexShrink: 0, display: 'flex', justifyContent: 'center' }}>
        {m && box && <PageCut m={m} page={op.page} b={old ? [Math.min(old[0], box[0]), Math.min(old[1], box[1]), Math.max(old[2], box[2]), Math.max(old[3], box[3])] : box} maxW={narrow ? 72 : 96} maxH={96} pad={8} mark={op.op === 'box' || op.op === 'add' ? box : null} color={op.op === 'add' ? OK : WARN} />}
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
          <Typography noWrap sx={{ flex: 1, minWidth: 0, fontSize: 12.5 }}>
            <ButtonBase title="Only this game's edits" onClick={() => filter({ game: r.game })} sx={{ color: '#90caf9', fontSize: 12.5, verticalAlign: 'baseline' }}>{m?.title ?? r.game}</ButtonBase>
            <Box component={RouterLink} to={placeHref(r, m)} title="Show the place in the game" sx={{ color: DIM, textDecoration: 'none' }}> · p.{op.page + 1}</Box>
          </Typography>
          {waited > STALE && <Tag color={BAD}>waits {Math.floor(waited / 86400e3)} d</Tag>}
          <Tag color={color}>{label}</Tag>
        </Box>
        <Typography sx={{ fontSize: 14, fontWeight: 700, lineHeight: 1.35 }}>{name}</Typography>
        <Typography sx={{ fontSize: 13.5, lineHeight: 1.4 }}>
          {wasText != null && <><Box component="span" sx={{ color: DIM, textDecoration: 'line-through' }}>{wasText}</Box>{' → '}</>}<b>{nowText}</b>
          {(r.more?.length ?? 0) > 0 && op.op !== 'group' && !swap && <Box component="span" sx={{ color: DIM }}> · +{r.more!.length} more</Box>}
        </Typography>
        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
          {op.why} · {r.byId && !r.mine
            ? <ButtonBase title={`Only ${r.by}'s edits`} onClick={() => filter({ by: r.byId!, name: r.by })} sx={{ fontSize: 12, color: 'inherit', textDecoration: 'underline dotted', verticalAlign: 'baseline' }}>{who}</ButtonBase>
            : who} · {ago(srvTime(r.at))}
          {(r.gup > 0 || r.gdown > 0) && <> · guests {r.gup > 0 && `+${r.gup}`}{r.gup > 0 && r.gdown > 0 && ' '}{r.gdown > 0 && `−${r.gdown}`}</>}
          {r.risk?.length ? <Box component="span" sx={{ color: WARN }}> · {r.risk.join(', ')}</Box> : null}
        </Typography>
        {r.decidedWhy && <Typography sx={{ fontSize: 12, color: r.state === 'accepted' ? DIM : BAD }}>{r.decided ? `${r.decided}: ` : ''}{r.decidedWhy}</Typography>}
        {r.notes?.map((n, i) => (
          <Typography key={i} sx={{ fontSize: 12.5, mt: 0.3 }}>
            <b>{n.by}</b>{n.guest && <Box component="span" sx={{ color: DIM }}> (guest)</Box>}{n.v > 0 ? ' (for)' : n.v < 0 ? ' (against)' : ''}: {n.text}
          </Typography>
        ))}
        <Box sx={{ display: 'flex', gap: 0.6, mt: 0.8, flexWrap: 'wrap' }}>
          <Btn small icon={<PlaceOutlined />} label="Open the game at this card" onClick={() => nav(placeHref(r, m))}>Show</Btn>
          {r.mine && !mod ? (open && <Btn small icon={<UndoIcon />} onClick={() => void withdrawEdit(r.game, r.id).then(done)}>Take back</Btn>) : (
            <>
              {r.mine && open && <Btn small icon={<UndoIcon />} onClick={() => void withdrawEdit(r.game, r.id).then(done)}>Take back</Btn>}
              {!req && !r.mine && (r.state === 'proposed' || r.state === 'accepted') && <>
                <Btn small on={vote === 1} icon={<ThumbUpOutlined />} label="This edit is right" onClick={() => cast(1)}>{up}</Btn>
                <Btn small on={vote === -1} icon={<ThumbDownOutlined />} label="This edit is wrong" onClick={() => cast(-1)}>{down}</Btn>
              </>}
              <Btn small on={say === 'comment'} icon={<ChatBubbleOutline />} label="Comment" onClick={() => setSay(say === 'comment' ? null : 'comment')} />
              {req ? strong && r.state === 'proposed' && <>
                <Btn small onClick={() => nav(gameHref(r.game, m))}>Open the game</Btn>
                <Btn small kind="primary" label="The rule is made on the game page" onClick={() => void decideEdit(r.game, r.id, true, 'Done').then(done)}>Done</Btn>
                <Btn small on={say === 'reason'} onClick={() => setSay(say === 'reason' ? null : 'reason')}>Can’t be done</Btn>
              </> : <>
                {strong && open && <Btn small kind="primary" onClick={() => void decideEdit(r.game, r.id, true, '').then(done)}>{r.state === 'proposed' ? 'Let it out' : 'Checked'}</Btn>}
                {(open || (mod && r.state === 'accepted')) && (mod || (level === 'trusted' && r.state === 'accepted')) && <Btn small on={say === 'reason'} label={mod && r.state === 'accepted' ? 'Take this edit off the game' : undefined} onClick={() => setSay(say === 'reason' ? null : 'reason')}>{!mod ? 'Hold back' : r.state === 'accepted' ? 'Undo' : 'Turn down'}</Btn>}
              </>}
              {mod && !r.mine && (r.byId || r.guest) && <Btn small on={say === 'undoAll'} label={`Roll back every live or waiting edit of ${who}`} onClick={() => setSay(say === 'undoAll' ? null : 'undoAll')}>Roll back {who}</Btn>}
            </>
          )}
        </Box>
        {say && (
          <Box sx={{ display: 'flex', gap: 0.6, mt: 0.8 }}>
            {say === 'undoAll' && <Seg small value={site ? 'site' : 'game'} onChange={(v) => setSite(v === 'site')} options={[['game', 'This game'], ['site', 'All games']]} />}
            <Fld value={text} onChange={setText} autoFocus label={say === 'comment' ? 'Comment' : 'Reason'} placeholder={say === 'undoAll' ? 'Why? It goes to the log' : say === 'reason' ? (req ? 'Why not? The asker will see it' : 'Why? The author will see it') : 'A comment'} onEnter={send} />
            <Btn small kind="primary" onClick={send}>Send</Btn>
          </Box>
        )}
        {err && <Typography sx={{ fontSize: 12, color: BAD, mt: 0.4 }}>{err}</Typography>}
      </Box>
    </Box>
  );
}

const GAMES_PAGE = 50;

// "By game": every game with edits waiting, the most waiting first – a click opens that game's queue
function GamesList({ games, mans, open }: { games: GameWait[]; mans: Record<string, BundleManifest | null>; open: (g: string) => void }) {
  if (!games.length) return <Typography sx={{ py: 3, color: 'text.secondary' }}>Nothing waits for a check.</Typography>;
  const day = (s: string) => new Date(srvTime(s)).toLocaleDateString();
  return (
    <Box>
      {games.map((g) => (
        <ButtonBase key={g.game} onClick={() => open(g.game)} sx={{ display: 'flex', width: '100%', justifyContent: 'space-between', alignItems: 'baseline', gap: 1.5, py: 1, px: 0.5, borderTop: '1px solid rgba(255,255,255,0.08)', textAlign: 'left' }}>
          <Typography sx={{ fontSize: 14.5, fontWeight: 600, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{mans[g.game]?.title ?? g.game}</Typography>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary', whiteSpace: 'nowrap' }}>
            {g.items ?? g.edits} edits · {g.people} {g.people === 1 ? 'player' : 'players'} · since {day(g.oldest)}
          </Typography>
        </ButtonBase>
      ))}
    </Box>
  );
}

export default function MarkupDesk() {
  const { user } = useContext(AuthContext);
  const [params, setParams] = useSearchParams();
  const fGame = params.get('game') ?? '';
  const fBy = params.get('by') ?? '';
  const fName = params.get('name') ?? '';
  const filter = useCallback((p: Record<string, string>) => {
    setRows(null);
    setParams((x) => { const n = new URLSearchParams(x); Object.entries(p).forEach(([k, v]) => (v ? n.set(k, v) : n.delete(k))); return n; });
    window.scrollTo({ top: 0 });
  }, [setParams]);
  const [view, setView] = useState<View>('proposed');
  const [rows, setRows] = useState<SrvRow[] | null>(null);
  const [next, setNext] = useState('');
  const [failed, setFailed] = useState(false);
  const [level, setLevel] = useState<Level>('guest');
  const [mans, setMans] = useState<Record<string, BundleManifest | null>>({});
  // Waiting = edits to check, Requests = open requests; both oldest first
  const queue = view === 'proposed' || view === 'ask';
  const asked = useRef(0); // a late answer for a tab already left must not overwrite the new one
  const pages = useRef(1); // pages shown: a refresh after an action keeps "Older" ones open
  // cursor = the next page; '' = from the start; keep = a refresh of every page shown so far
  const [games, setGames] = useState<GameWait[] | null>(null);
  const [gShown, setGShown] = useState(GAMES_PAGE);
  const load = useCallback((cursor = '', keep = false) => {
    const n = ++asked.current;
    if (view === 'games') {
      void fetchGames().then((g) => { if (n !== asked.current) return; setFailed(!g); setGames(g ?? []); setRows([]); setNext(''); });
      void myLevel().then(setLevel);
      return;
    }
    const get = (c: string) => fetchFeed(fGame || null, c, queue ? 'proposed' : '', view === 'proposed' ? 'edit' : view === 'ask' ? 'ask' : '', queue, view === 'mine' ? 'me' : fBy);
    void (keep ? fetchPages(get, pages.current) : get(cursor)).then((f) => {
      if (n !== asked.current) return;
      if (!f) { setFailed(true); return; }
      setFailed(false);
      if (cursor) pages.current++;
      else if (!keep) pages.current = 1;
      setRows((x) => (cursor ? [...(x ?? []), ...f.items] : f.items));
      for (const g of new Set(f.items.map((r) => r.game))) mkLentFrom(g, f.items);
      setNext(f.next);
    });
    void myLevel().then(setLevel);
  }, [view, queue, fGame, fBy]);
  useEffect(() => load(), [load, user?.id]);
  // one manifest per game: the title and the pages for the cuts
  useEffect(() => {
    for (const g of new Set([...(rows ?? []).map((r) => r.game), ...(fGame ? [fGame] : []), ...(view === 'games' ? (games ?? []).slice(0, gShown).map((x) => x.game) : [])])) {
      if (g in mans) continue;
      setMans((x) => ({ ...x, [g]: null }));
      void fetchManifest(g).then((m) => setMans((x) => ({ ...x, [g]: m }))).catch(() => {});
    }
  }, [rows, mans, fGame, view, games, gShown]);
  const shown = rows ?? [];
  return (
    <Container maxWidth="md" sx={{ py: 3 }}>
      <Typography variant="h5" component="h1" sx={{ fontWeight: 700 }}>Card markup</Typography>
      <Typography sx={{ color: 'text.secondary', fontSize: 14, mb: 2 }}>
        Players fix the cards of static games: frames, names, prices, rules and groups. An edit goes out to everyone once
        a trusted player or a moderator checks it, or three accounts vote for it.
      </Typography>
      <Box sx={{ display: 'flex', alignItems: 'center', columnGap: 1, rowGap: 0.75, mb: 1, flexWrap: 'wrap' }}>
        <Seg small value={view} onChange={(v) => { setRows(null); setView(v); }} options={[['proposed', 'Waiting'], ['games', 'By game'], ['all', 'All'], ['ask', 'Requests'], ['mine', 'Mine']]} />
        {fGame && <Tag color="#90caf9">{mans[fGame]?.title ?? 'This game'} <ButtonBase aria-label="Show all games" onClick={() => filter({ game: '' })}><CloseIcon sx={{ fontSize: 13 }} /></ButtonBase></Tag>}
        {fGame && <ButtonBase component={RouterLink} to={gameHref(fGame, mans[fGame])} sx={{ color: '#90caf9', fontSize: 12.5 }}>Open the game</ButtonBase>}
        {fBy && view !== 'mine' && <Tag color="#90caf9">by {fName || 'one player'} <ButtonBase aria-label="Everyone's edits" onClick={() => filter({ by: '', name: '' })}><CloseIcon sx={{ fontSize: 13 }} /></ButtonBase></Tag>}
        {!user && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Guests’ votes are shown but do not decide. <ButtonBase component={RouterLink} to="/login" sx={{ color: '#90caf9', fontSize: 12.5, verticalAlign: 'baseline' }}>Log in</ButtonBase></Typography>}
      </Box>
      {failed && <Typography sx={{ py: 3, color: 'text.secondary' }}>The markup server does not answer.</Typography>}
      {view === 'games' && games && (
        <GamesList games={games.slice(0, gShown)} mans={mans} open={(g) => { setView('proposed'); filter({ game: g }); }} />
      )}
      {view === 'games' && games && gShown < games.length && <Box sx={{ display: 'flex', justifyContent: 'center', py: 1.5 }}><Btn small onClick={() => setGShown((n) => n + GAMES_PAGE)}>More games</Btn></Box>}
      {view !== 'games' && rows && !shown.length && <Typography sx={{ py: 3, color: 'text.secondary' }}>{view === 'proposed' ? 'Nothing waits for a check.' : view === 'ask' ? 'No open requests.' : 'No edits here yet.'}</Typography>}
      <Box sx={{ '& > :first-of-type': { borderTop: 0 } }}>
        {shown.map((r) => <MkSafe key={r.id} what="edit row" line><DeskRow r={r} m={mans[r.game]} level={level} guest={!user} onChanged={() => load('', true)} filter={filter} /></MkSafe>)}
      </Box>
      {next && <Box sx={{ display: 'flex', justifyContent: 'center', py: 1.5 }}><Btn small onClick={() => load(next)}>{queue ? 'More' : 'Older edits'}</Btn></Box>}
    </Container>
  );
}
