// /moderator/agent/markup: a moderator (or the cloud moderator account) fixes a static game's markup by typed
// lines instead of clicks: "#12 price 3 CP", "#12 top -20". The page shows every frame with its number and the
// card list with names; the server (static_markup_agent.go) turns each line into the same ops the player's
// editor sends, through the same checks, trust and log. A separate page: the players' editor stays as it is.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Checkbox, Container, FormControlLabel, Link, Typography } from '@mui/material';
import { useSearchParams } from 'react-router-dom';
import { authedFetch } from '../../pocketbase/pocketbase';
import { BundleManifest, PageText, fetchBundleJson, fetchManifest } from '../StaticViewer/bundle';
import type { Px } from '../Markup/model';
import { PageCut, PageTiles } from '../Markup/PageCanvas';
import { SrvRow, decideEdit } from '../Markup/sync';
import MarkupGamePicker from './MarkupGamePicker';
import { Change } from './MarkupSheet';
import { BAD, Btn, DIM, Fld, OK, WARN } from '../Markup/ui';

interface StCard { no: number; id: string; page: number; b: Px; n: string; price: string; gs: string[]; rules: number; gone: boolean; open: number; line: string }
interface StGroup { no: string; id: string; page: number; b: Px | null; n: string; gone: boolean; line: string }
interface GameState { game: string; pages: [number, number][]; cards: StCard[]; groups: StGroup[]; text: string }
interface CmdLine { line: number; text: string; card?: string; before?: string; after?: string; warn?: string; error?: string }
// closes (preview) / closed (sent): players' waiting edits on the same fields – the same values are accepted, others
// rejected as "Covered by markup" (the players are told; it does not count against them)
interface Covered { accepted: number; rejected: number; ids?: string[] }
// summary: the text in lines and cards (one line on 96 cards is one line), the changes, the requests Send makes
interface Summary { lines: number; errors: number; skipped: number; cards: number; changes: number; requests?: number }
interface CmdReply { error?: string; dry?: boolean; nothing?: boolean; lines?: CmdLine[]; items?: { state: string }[]; closes?: Covered; closed?: Covered; summary?: Summary }
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const summaryText = (s: Summary | undefined) => (s ? [
  plural(s.lines, 'line'), plural(s.cards, 'card'), plural(s.changes, 'change'),
  s.errors ? `${s.errors} not understood` : '', s.skipped ? `${s.skipped} skipped` : '',
  s.requests && s.requests > 1 ? `sent in ${s.requests} requests` : '',
].filter(Boolean).join(', ') : '');
const coveredText = (c: Covered | undefined, will: boolean) => {
  const n = (c?.accepted ?? 0) + (c?.rejected ?? 0);
  if (!n) return '';
  return ` · ${will ? 'will close' : 'closed'} ${n} waiting player edit${n === 1 ? '' : 's'} on these fields: ${c!.accepted} the same (accepted), ${c!.rejected} other (rejected – “Covered by markup”)`;
};

const PAGE_W = 760;
const PREFS = 'mk.bench'; // blur / compact, kept for the browser

// the recognised text lines inside a box (a little slack), in reading order – the card's words, a heading's words
function textIn(t: PageText | undefined, b: Px | null): string {
  if (!t || !b) return '';
  const k = 8;
  return t.lines.filter((l) => l.b[0] >= b[0] - k && l.b[1] >= b[1] - k && l.b[2] <= b[2] + k && l.b[3] <= b[3] + k).map((l) => l.t).join(' ');
}
const GROUP = '#64b5f6';

const HELP = `One line = one action. Start with the card: #12, @id or "Name".
#12 price 3 CP          a spend; +2 CP = a gain; price 3 CP, 1 Drawback; price 1 Coin +2 Blood; price free
                        (turning a gain into a spend or back is done, with a "check" note)
#12 price +1 Student     the sign rule: a card that GIVES something (+1 Student, "Gain a perk" = +1 Perk) is a gain
                        with +; a card that TAKES is a plain number (a spend). An upgrade's price follows the same rule.
#12 name Fireball       #12 takes 2; takes any (= 0, any number of times)
#12 top -20             the top edge 20 px up (y grows down); also bottom / left / right
#12 top up 20           the same; down / left / right; top =250 puts the edge at 250
#12 move 10 -5          #12 grow 6 (minus shrinks)   #12 box x0 y0 x1 y1
#12 del                 not a card; undel brings it back
#12 join g3             #12 leave g3   #12 group g3 (its only group; group none)
#12 requires #10 | #11  any one (#10,#11 too; 1 of … too); requires all #10,#11 or #10 & #11;
                        requires 2 of #10-#14,#20; requires g3; requires 2 of g3; requires g3,g4 (their cards)
#12 excludes #11 | g3   #12 unrule a0 (rule ids are in the card's line)
#12 note Pick one; the other is lost     a name / note runs on to the next command; or in quotes: name "A; B"
#12 price 3 CP if #5 else 5 CP     5 CP, and 3 CP when #5 is taken   #12 price 5 then 30 (a second take 30)
#12 cost_mod -2 CP with #3 | g2    its price with them: -2 cheaper, +2 dearer, x0.5, =3 CP (becomes 3)
#12 cost_give -1 CP to #5,#6       taking it changes their price    #12 force #5 (taking it takes #5 too)
#12 grants #5                      #5 comes with it, free             #12 roll 1d6: 1-3 nothing, 4-6 a pet
#12 needs 5 Points     at least; needs ..10 Points (at most); needs 1..10 Points (a range); #12 rule none
budget 100 Points       the game's starting points (0 = none)
group new p0 Spells | max 1, min 0      a new group (gets the next number gN)
g3 name Spells; max 2; min 1; free 1; cards #12,#14-#18; del   (max 0 = any number)
g3 cards #12-#18        moves them here (out of their other groups); g3 also #12 adds and keeps the old ones
group new p0 Spells; max 1; cards #12-#18    a new group with its cards on one line
g3-g7 into g2           one group cut by the pages: their cards move into g2, g3-g7 go; g3,g5 del (several at once)
#12 split v Axe | 3 CP  a card with two options becomes two (v = left | right, h = top / bottom; split v at 420)
add …                   a new card stays out of every group – put it in one: #N group g3
unit p => Points        one currency written several ways, the whole game (p2 unit p => Points: one page)
#12,#14-#18 takes 0     several cards in one line
#12 ups Better: 2 CP; Best: 4 CP      (ups none = no upgrades)
add p0 100 200 400 500 Name | 3 CP    a missing card (page, frame, name, price)
Several on one line: #12 name Fireball; price 3 MP; top -10 (the same card again after ";" is fine)
A reason for one line: #12 price 3 CP -- the price is under the title
// a comment line is skipped. A line that changes nothing is skipped with a note; one not understood stops all`;

async function loadState(game: string): Promise<GameState | string> {
  try {
    const res = await authedFetch(`/api/custom/markup/agent/state?game=${encodeURIComponent(game)}`, { cache: 'no-store' });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return j.error || j.message || `HTTP ${res.status}`;
    return j as GameState;
  } catch {
    return 'the site did not answer';
  }
}

async function sendCmd(body: { game: string; text: string; why: string; dry: boolean; hold: boolean }): Promise<CmdReply> {
  try {
    const res = await authedFetch('/api/custom/markup/agent/cmd', { method: 'POST', body: JSON.stringify(body) });
    const j = (await res.json().catch(() => ({}))) as CmdReply & { message?: string };
    if (!res.ok && !j.error) j.error = j.message || `HTTP ${res.status}`;
    return j;
  } catch {
    return { error: 'the site did not answer' };
  }
}

// the page with every frame numbered; a click picks the card (or a group's number tag: the group). The labels sit
// above the frames, see-through, so a price in a card's corner stays readable; room above and below the page lets a
// first card or a heading scroll into reach. blur: the pictures blurred (an NSFW game under the SFW filter).
function PageView({ m, st, page, sel, onPick, onGroup, blur, compact }: {
  m: BundleManifest; st: GameState; page: number; sel: number | null; onPick: (no: number) => void; onGroup: (no: string) => void;
  blur: boolean; compact: boolean;
}) {
  const [w, h] = st.pages[page] ?? [1, 1];
  const s = PAGE_W / w;
  const tiles = m.pages[page]?.tiles.length ?? 0;
  const [got, setGot] = useState(0);
  useEffect(() => setGot(0), [m, page]);
  const onTile = useCallback(() => setGot((x) => x + 1), []);
  return (
    <Box sx={{ py: 3 }}>
      <Box sx={{ position: 'relative', width: PAGE_W, height: h * s, bgcolor: '#1a1a1a', borderRadius: 1, flexShrink: 0 }}>
        <Box sx={{ position: 'absolute', inset: 0, overflow: 'hidden', filter: blur ? 'blur(14px)' : undefined }}><PageTiles m={m} page={page} onTile={onTile} /></Box>
        {got < tiles && (
          <Typography sx={{ position: 'sticky', top: 8, zIndex: 3, mx: 'auto', width: 'fit-content', px: 1, borderRadius: 1, bgcolor: 'rgba(0,0,0,.75)', fontSize: 12.5 }}>
            Loading the page… {got} of {tiles} parts
          </Typography>
        )}
        {st.groups.filter((g) => g.page === page && g.b).map((g) => {
          const b = g.b as Px;
          return (
            <Box key={g.id} title={g.line} sx={{
              position: 'absolute', left: b[0] * s, top: b[1] * s, width: (b[2] - b[0]) * s, height: (b[3] - b[1]) * s,
              outline: `1.5px dashed ${GROUP}`, outlineOffset: -1, pointerEvents: 'none', opacity: g.gone ? 0.35 : 0.9,
            }}>
              <Box component="button" type="button" onClick={() => onGroup(g.no)} sx={{ all: 'unset', pointerEvents: 'auto', cursor: 'pointer', position: 'absolute', right: 0, top: -17, px: 0.5, fontSize: 11, fontWeight: 800, bgcolor: GROUP, color: '#000', opacity: 0.85 }}>{g.no}</Box>
            </Box>
          );
        })}
        {st.cards.filter((c) => c.page === page).map((c) => {
          const on = c.no === sel;
          const col = c.gone ? BAD : on ? '#fff' : c.open ? WARN : OK;
          return (
            <Box key={c.id} id={`mk-card-${c.no}`} title={c.line} onClick={() => onPick(c.no)} sx={{
              position: 'absolute', left: c.b[0] * s, top: c.b[1] * s, width: (c.b[2] - c.b[0]) * s, height: (c.b[3] - c.b[1]) * s,
              outline: `${on ? 3 : 1.5}px ${c.gone ? 'dashed' : 'solid'} ${col}`, outlineOffset: -1, cursor: 'pointer',
              bgcolor: on ? 'rgba(255,255,255,.08)' : 'transparent',
            }}>
              <Box component="span" sx={{ position: 'absolute', left: 0, bottom: '100%', px: 0.4, fontSize: 11, fontWeight: 800, lineHeight: 1.35, bgcolor: col, color: '#000', opacity: on ? 1 : 0.72, maxWidth: '100%', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', pointerEvents: 'none' }}>
                #{c.no}{compact ? '' : ` ${c.n}`}
              </Box>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

// the waiting player edits of one card, decided here: the same decide call as the sheet and the game's Edits panel
function CardEdits({ game, card, onDone }: { game: string; card: StCard; onDone: () => void }) {
  const [rows, setRows] = useState<SrvRow[] | null>(null);
  const [why, setWhy] = useState('');
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => {
    try {
      const res = await authedFetch(`/api/static/${game}/markup/edits?state=proposed&order=old&card=${encodeURIComponent(card.id)}`);
      const j = await res.json().catch(() => ({})) as { items?: SrvRow[] };
      setRows(res.ok ? (j.items ?? []).map((r) => (r.was ? { ...r, was: { ...r.was, c: r.was.c ?? [], rules: r.was.rules ?? [], gs: r.was.gs ?? [] } } : r)) : []);
    } catch { setRows([]); }
  }, [game, card.id]);
  useEffect(() => { setRows(null); setMsg(''); void load(); }, [load]);
  if (!card.open && !rows?.length) return null;
  const decide = async (r: SrvRow, accept: boolean) => {
    if (!accept && !why.trim()) { setMsg('A rejection needs a reason (the player reads it, in English).'); return; }
    const x = await decideEdit(game, r.id, accept, accept ? '' : why.trim());
    setMsg(x.error ? `Not done: ${x.error}` : `${accept ? 'Accepted' : 'Rejected'}.`);
    if (!x.error) { void load(); onDone(); }
  };
  return (
    <Box sx={{ border: `1px solid ${WARN}`, borderRadius: 1, p: 1 }}>
      <Typography sx={{ fontSize: 13, fontWeight: 700, mb: 0.5 }}>Waiting player edits of this card</Typography>
      {rows === null ? <Typography sx={{ fontSize: 12.5, color: DIM }}>Loading…</Typography> : !rows.length ? <Typography sx={{ fontSize: 12.5, color: DIM }}>None left.</Typography> : (
        <>
          {rows.map((r) => (
            <Box key={r.id} sx={{ py: 0.5, borderTop: '1px solid rgba(255,255,255,.08)', fontSize: 13 }}>
              {[r.op, ...(r.more ?? [])].map((o, k) => <Change key={k} r={r} o={o} />)}
              <Typography sx={{ fontSize: 12, color: DIM }}>by {r.by || (r.guest ? 'a guest' : 'someone')} · votes +{r.up}/−{r.down}{r.why ? ` · reason: ${r.why}` : ''}</Typography>
              <Box sx={{ display: 'flex', gap: 1, mt: 0.5 }}>
                <Btn small kind="primary" onClick={() => void decide(r, true)}>Accept – this edit</Btn>
                <Btn small kind="danger" onClick={() => void decide(r, false)}>Reject – this edit</Btn>
              </Box>
            </Box>
          ))}
          <Fld value={why} onChange={setWhy} label="Reason for a rejection" placeholder="Reason for a rejection (the player reads it, English)" />
        </>
      )}
      {msg && <Typography sx={{ fontSize: 12.5, mt: 0.5 }}>{msg}</Typography>}
    </Box>
  );
}

export default function MarkupBench() {
  const [params, setParams] = useSearchParams();
  const game = params.get('game') ?? '';
  const [m, setM] = useState<BundleManifest | null>(null);
  const [st, setSt] = useState<GameState | null>(null);
  const [err, setErr] = useState('');
  const [page, setPage] = useState(0);
  const [sel, setSel] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [why, setWhy] = useState('');
  const [hold, setHold] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<CmdReply | null>(null);
  const [filter, setFilter] = useState('');
  const [allPages, setAllPages] = useState(false);
  const [problems, setProblems] = useState(false); // the reply: only lines with an error or a note
  const [ver, setVer] = useState(0); // bumped by every reload: the card's player edits reload with it
  const [prefs, setPrefs] = useState<{ blur: boolean; compact: boolean }>(() => {
    try { return { blur: false, compact: false, ...JSON.parse(localStorage.getItem(PREFS) ?? '{}') }; } catch { return { blur: false, compact: false }; }
  });
  const setPref = (p: Partial<{ blur: boolean; compact: boolean }>) => setPrefs((x) => {
    const n = { ...x, ...p };
    try { localStorage.setItem(PREFS, JSON.stringify(n)); } catch { /* private mode */ }
    return n;
  });
  const [texts, setTexts] = useState<Record<number, PageText>>({});
  const [selG, setSelG] = useState<string | null>(null); // a group picked by its number tag
  const [at, setAt] = useState(''); // when the markup was last read
  const asked = useRef(0); // a reply to an older text must not show under a newer one
  const area = useRef<HTMLTextAreaElement>(null);

  const reload = useCallback(async () => {
    if (!game) return;
    const r = await loadState(game);
    if (typeof r === 'string') { setErr(r); setSt(null); return; }
    setErr(''); setSt(r); setVer((v) => v + 1); setAt(new Date().toLocaleTimeString());
    // a slug or a link in the address: the server found the key – keep that one, so links and commands use it
    if (r.game !== game) setParams({ game: r.game }, { replace: true });
  }, [game, setParams]);
  useEffect(() => {
    setSt(null); setM(null); setSel(null); setReply(null); setPage(0);
    if (!game) return;
    void reload();
  }, [game, reload]);
  useEffect(() => { if (st?.game) void fetchManifest(st.game).then(setM); }, [st?.game]);
  useEffect(() => setTexts({}), [m]);
  // the recognised text of the page in view (the card's and headings' words in the side panel)
  useEffect(() => {
    const f = m?.pages[page]?.text;
    if (m && f && !texts[page]) void fetchBundleJson<PageText>(m.key, f).then((t) => setTexts((x) => ({ ...x, [page]: t }))).catch(() => {});
  }, [m, page, texts]);

  const card = useMemo(() => st?.cards.find((c) => c.no === sel) ?? null, [st, sel]);
  // a click picks the card (its frame, line and waiting edits); its number goes into the commands only by "Insert"
  const pick = (no: number) => {
    setSel(no);
    setSelG(null);
    const c = st?.cards.find((x) => x.no === no);
    if (c && c.page !== page) setPage(c.page);
    setTimeout(() => document.getElementById(`mk-card-${no}`)?.scrollIntoView({ block: 'center' }), 0);
  };
  const insert = (no: number) => {
    // a new line that starts with the card, unless the last line is empty
    setText((t) => {
      const lines = t.split('\n');
      if (lines[lines.length - 1].trim() === '') lines[lines.length - 1] = `#${no} `;
      else lines.push(`#${no} `);
      return lines.join('\n');
    });
    setReply(null);
    setTimeout(() => area.current?.focus(), 0);
  };
  const run = async (dry: boolean) => {
    if (!text.trim()) return;
    const n = ++asked.current;
    setBusy(true);
    setReply(null);
    const r = await sendCmd({ game, text, why, dry, hold });
    setBusy(false);
    if (n !== asked.current) return; // the text changed meanwhile: this reply is about the old one
    setReply(r);
    setProblems(!!r.summary && (r.summary.errors > 0 || r.summary.lines > 20));
    if (!dry && !r.error) setText('');
    if (!dry && (r.items?.length ?? 0) > 0) void reload(); // sent (all, or the first requests of a split text)
  };
  const edit = (t: string) => {
    setText(t);
    if (reply) { asked.current++; setReply(null); } // a preview of another text is cleared at once
  };

  if (!game) {
    return (
      <Container maxWidth="lg" sx={{ py: 2 }}>
        <Typography variant="h5" sx={{ mb: 1 }}>Markup by typed commands</Typography>
        <MarkupGamePicker onOpen={(k) => setParams({ game: k })} intro="Pick a game – the most liked first – or open any game by its link, slug or key." />
      </Container>
    );
  }
  const hit = (c: StCard) => !filter || c.line.toLowerCase().includes(filter.toLowerCase());
  const shown = (st?.cards ?? []).filter((c) => (allPages || c.page === page) && hit(c));
  // a search on this page only: how many more the other pages hold
  const elsewhere = filter && !allPages ? (st?.cards ?? []).filter((c) => c.page !== page && hit(c)) : [];
  return (
    <Box sx={{ px: 2, py: 1.5 }}>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 1, flexWrap: 'wrap' }}>
        <Btn small onClick={() => setParams({})}>Back to the games</Btn>
        <Typography sx={{ fontWeight: 700 }}>{m?.title ?? game}</Typography>
        <Typography sx={{ fontSize: 13, color: DIM }}>key {game}</Typography>
        <Link href={`/game/${m?.card ?? m?.game ?? game}`} target="_blank" rel="noopener" sx={{ fontSize: 13 }}>Open the game page</Link>
        <Btn small onClick={() => void reload()}>Reload the markup</Btn>
        {at && <Typography sx={{ fontSize: 12, color: DIM }}>read {at}</Typography>}
        <Btn small on={prefs.blur} onClick={() => setPref({ blur: !prefs.blur })} label="Blur the game's pictures (frames and numbers stay sharp)">Blur pictures</Btn>
        <Btn small on={prefs.compact} onClick={() => setPref({ compact: !prefs.compact })} label="Compact: numbers only on the frames, no whole-game text – a much smaller page">Compact</Btn>
        <Link href={`/moderator/agent?game=${encodeURIComponent(game)}`} sx={{ fontSize: 13 }}>Decide the waiting edits on a sheet</Link>
      </Box>
      {err && <Typography sx={{ color: BAD, mb: 1 }}>{err}</Typography>}
      {st && (
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', mb: 1 }}>
          <Typography sx={{ fontSize: 13, color: DIM }}>Page:</Typography>
          {st.pages.map((_, i) => <Btn key={i} small on={i === page} onClick={() => setPage(i)}>{`p${i}`}</Btn>)}
          <Typography sx={{ fontSize: 13, color: DIM }}>
            {st.cards.filter((c) => !c.gone).length} cards, {st.groups.filter((g) => !g.gone).length} groups{st.groups.some((g) => g.gone) ? ` (+${st.groups.filter((g) => g.gone).length} removed)` : ''}. Frames: green – out, orange – edits waiting, red dashed – not a card, blue dashed – group heading.
          </Typography>
        </Box>
      )}
      <Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-start' }}>
        <Box sx={{ flex: '0 0 auto' }}>
          {st && m ? <PageView m={m} st={st} page={page} sel={sel} onPick={pick} onGroup={(no) => { setSelG(no); setSel(null); }} blur={prefs.blur} compact={prefs.compact} />
            : !err && <Typography sx={{ color: DIM }}>Loading the game…</Typography>}
        </Box>
        <Box sx={{ flex: '1 1 0', minWidth: 380, position: 'sticky', top: 8, maxHeight: 'calc(100vh - 16px)', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 1 }}>
          {card && m && (
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start' }}>
              <PageCut m={m} page={card.page} b={card.b} maxW={220} maxH={200} pad={24} mark={card.b} color={WARN} />
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 13, wordBreak: 'break-word' }}>{card.line}{card.open ? ` · ${card.open} waiting` : ''}</Typography>
                <Typography sx={{ fontSize: 12.5, mt: 0.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }} title="The card's text as recognised from the page">
                  {textIn(texts[card.page], card.b) || <Box component="span" sx={{ color: DIM }}>{texts[card.page] ? '(no recognised text in the frame)' : 'Loading the text…'}</Box>}
                </Typography>
                {card.gs.map((no) => {
                  const g = st?.groups.find((x) => x.no === no);
                  const t = g?.b && g.page === card.page ? textIn(texts[g.page], g.b) : '';
                  return g ? <Typography key={no} sx={{ fontSize: 12, color: GROUP, mt: 0.25 }}>{g.line}{t ? ` – heading: “${t}”` : ''}</Typography> : null;
                })}
                <Btn small onClick={() => insert(card.no)} label={`Start a command line with #${card.no}`} sx={{ mt: 0.5 }}>{`Insert #${card.no}`}</Btn>
              </Box>
            </Box>
          )}
          {selG && st && (() => {
            const g = st.groups.find((x) => x.no === selG);
            if (!g) return null;
            const cards = st.cards.filter((c) => c.gs.includes(g.no) && !c.gone).map((c) => `#${c.no} ${c.n}`);
            return (
              <Box sx={{ border: `1px solid ${GROUP}`, borderRadius: 1, p: 1 }}>
                <Typography sx={{ fontSize: 13, color: GROUP, fontWeight: 700 }}>{g.line}</Typography>
                <Typography sx={{ fontSize: 12.5, mt: 0.5, whiteSpace: 'pre-wrap' }}>Heading text: {textIn(texts[g.page], g.b) || '(none recognised)'}</Typography>
                <Typography sx={{ fontSize: 12.5, mt: 0.5 }}>Cards ({cards.length}): {cards.join(', ') || 'none'}</Typography>
              </Box>
            );
          })()}
          {card && <CardEdits key={`${card.id}:${ver}`} game={game} card={card} onDone={() => void reload()} />}
          <Typography sx={{ fontSize: 13, fontWeight: 700 }}>Commands (one action per line)</Typography>
          <Box component="textarea" ref={area} value={text} aria-label="Commands" spellCheck={false}
            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => edit(e.target.value)}
            placeholder={'#12 price 3 CP\n#12 top -20'}
            sx={{ width: '100%', boxSizing: 'border-box', minHeight: 140, resize: 'vertical', fontFamily: 'monospace', fontSize: 13.5, p: 1, borderRadius: 1, bgcolor: 'rgba(0,0,0,.35)', color: '#fff', border: '1px solid rgba(255,255,255,.3)' }} />
          <Fld value={why} onChange={setWhy} label="Reason for every line" placeholder="Reason for every line (optional; a line's own -- reason wins)" />
          <FormControlLabel control={<Checkbox checked={hold} onChange={(e) => setHold(e.target.checked)} size="small" />}
            label={<Typography sx={{ fontSize: 13 }}>Only propose (wait for others to check, do not put it out at once)</Typography>} />
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Btn grow off={busy || !text.trim()} onClick={() => void run(true)}>Preview – nothing is saved</Btn>
            <Btn grow kind="primary" off={busy || !text.trim()} onClick={() => void run(false)}>{hold ? 'Send as proposals' : 'Send'}</Btn>
          </Box>
          {busy && !reply && <Typography sx={{ fontSize: 12.5, color: DIM }}>Working…</Typography>}
          {reply && (() => {
            const lines = reply.lines ?? [];
            const bad = lines.filter((l) => l.error);
            const shownLines = problems ? lines.filter((l) => l.error || l.warn) : lines;
            const head = reply.error
              ?? (reply.nothing ? 'Nothing to change – every line was skipped'
                : reply.dry ? `Preview – nothing saved yet${coveredText(reply.closes, true)}`
                  : `Sent${coveredText(reply.closed, false)}`);
            return (
              <Box sx={{ border: `1px solid ${reply.error ? BAD : 'rgba(255,255,255,.2)'}`, borderRadius: 1, p: 1 }}>
                <Typography sx={{ fontSize: 13, fontWeight: 700, color: reply.error ? BAD : OK }}>{head}</Typography>
                {reply.summary && <Typography sx={{ fontSize: 12.5, color: DIM }}>{summaryText(reply.summary)}</Typography>}
                {bad.length > 0 && (
                  <Typography sx={{ fontSize: 12.5, color: BAD }}>Not understood: {bad.map((l) => `line ${l.line}`).join(', ')}</Typography>
                )}
                {lines.length > 0 && (
                  <FormControlLabel control={<Checkbox checked={problems} onChange={(e) => setProblems(e.target.checked)} size="small" />}
                    label={<Typography sx={{ fontSize: 12.5 }}>Only lines with an error or a note ({lines.filter((l) => l.error || l.warn).length} of {lines.length})</Typography>} />
                )}
                {shownLines.map((l) => (
                  <Box key={l.line} sx={{ fontSize: 12.5, fontFamily: 'monospace', py: 0.4, borderTop: '1px solid rgba(255,255,255,.08)', whiteSpace: 'pre-wrap' }}>
                    <Box sx={{ color: l.error ? BAD : DIM, fontWeight: l.error ? 700 : 400 }}>line {l.line}: {l.text}</Box>
                    {l.error ? <Box sx={{ color: BAD }}>✗ {l.error}</Box> : <>
                      {l.card && !l.before && <Box>cards: {l.card}</Box>}
                      {l.card && l.before && l.card.includes(' cards: ') && <Box>{l.card}</Box>}
                      {l.before && <Box>was: {l.before}</Box>}
                      {l.after && <Box sx={{ color: OK }}>now: {l.after}</Box>}
                      {l.warn && <Box sx={{ color: WARN }}>{l.warn.startsWith('skipped') ? '' : 'check: '}{l.warn}</Box>}
                    </>}
                  </Box>
                ))}
              </Box>
            );
          })()}
          <Box component="details" sx={{ fontSize: 12.5 }}>
            <summary>Command help</summary>
            <Box component="pre" sx={{ whiteSpace: 'pre-wrap', fontSize: 12, m: 0 }}>{HELP}</Box>
          </Box>
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
            <Fld value={filter} onChange={setFilter} label="Find a card" placeholder="Find a card by name or price" />
            <FormControlLabel control={<Checkbox checked={allPages} onChange={(e) => setAllPages(e.target.checked)} size="small" />} label={<Typography sx={{ fontSize: 13 }}>All pages</Typography>} />
          </Box>
          {elsewhere.length > 0 && (
            <Typography sx={{ fontSize: 12.5, color: WARN }}>
              {elsewhere.length} more on other pages ({[...new Set(elsewhere.map((c) => `p${c.page}`))].join(', ')}) – <Box component="button" type="button" onClick={() => setAllPages(true)} sx={{ all: 'unset', cursor: 'pointer', textDecoration: 'underline' }}>show all pages</Box>
            </Typography>
          )}
          <Box sx={{ fontFamily: 'monospace', fontSize: 12.5 }}>
            {(allPages ? st?.groups ?? [] : (st?.groups ?? []).filter((g) => g.page === page)).map((g) => (
              <Box key={g.id} sx={{ color: GROUP, py: 0.2 }}>{g.line}</Box>
            ))}
            {shown.map((c) => (
              <Box key={c.id} component="button" type="button" onClick={() => pick(c.no)} title="Show this card (its number goes into the commands by “Insert”)"
                sx={{ all: 'unset', display: 'block', width: '100%', cursor: 'pointer', py: 0.2, color: c.gone ? BAD : c.no === sel ? '#fff' : 'inherit', fontWeight: c.no === sel ? 700 : 400, '&:hover': { bgcolor: 'rgba(255,255,255,.06)' } }}>
                {c.line}{c.open ? ` · ${c.open} waiting` : ''}
              </Box>
            ))}
          </Box>
          {st && !prefs.compact && (
            <Box component="details" sx={{ fontSize: 12.5 }}>
              <summary>The whole game as text (to copy)</summary>
              <Box component="pre" sx={{ whiteSpace: 'pre-wrap', fontSize: 12, m: 0, userSelect: 'text' }}>{st.text}</Box>
            </Box>
          )}
        </Box>
      </Box>
    </Box>
  );
}
