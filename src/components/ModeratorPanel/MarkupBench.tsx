// /moderator/agent/markup: a moderator (or the cloud moderator account) fixes a static game's markup by typed
// lines instead of clicks: "#12 price 3 CP", "#12 top -20". The page shows every frame with its number and the
// card list with names; the server (static_markup_agent.go) turns each line into the same ops the player's
// editor sends, through the same checks, trust and log. A separate page: the players' editor stays as it is.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Checkbox, Container, FormControlLabel, Link, Typography } from '@mui/material';
import { useSearchParams } from 'react-router-dom';
import { authedFetch } from '../../pocketbase/pocketbase';
import { BundleManifest, fetchManifest } from '../StaticViewer/bundle';
import type { Px } from '../Markup/model';
import { PageCut, PageTiles } from '../Markup/PageCanvas';
import { GameWait, fetchGames } from '../Markup/sync';
import { BAD, Btn, DIM, Fld, OK, WARN } from '../Markup/ui';

interface StCard { no: number; id: string; page: number; b: Px; n: string; price: string; gs: string[]; rules: number; gone: boolean; open: number; line: string }
interface StGroup { no: string; id: string; page: number; b: Px | null; n: string; gone: boolean; line: string }
interface GameState { game: string; pages: [number, number][]; cards: StCard[]; groups: StGroup[]; text: string }
interface CmdLine { line: number; text: string; card?: string; before?: string; after?: string; warn?: string; error?: string }
interface CmdReply { error?: string; dry?: boolean; lines?: CmdLine[]; items?: { state: string }[] }

const PAGE_W = 760;
const GROUP = '#64b5f6';

const HELP = `One line = one action. Start with the card: #12, @id or "Name".
#12 price 3 CP          a spend; +2 CP = a gain; price 3 CP, 1 Drawback; price free
                        (turning a gain into a spend or back is done, with a "check" note)
#12 name Fireball       #12 takes 2 (0 = any number of times)
#12 top -20             the top edge 20 px up (y grows down); also bottom / left / right
#12 top up 20           the same; down / left / right; top =250 puts the edge at 250
#12 move 10 -5          #12 grow 6 (minus shrinks)   #12 box x0 y0 x1 y1
#12 del                 not a card; undel brings it back
#12 join g3             #12 leave g3
#12 ups Better: 2 CP; Best: 4 CP      (ups none = no upgrades)
add p0 100 200 400 500 Name | 3 CP    a missing card (page, frame, name, price)
Several on one line: #12 name Fireball; price 3 MP; top -10
A reason for one line: #12 price 3 CP -- the price is under the title
// a comment line is skipped`;

async function loadState(game: string): Promise<GameState | string> {
  try {
    const res = await authedFetch(`/api/custom/markup/agent/state?game=${encodeURIComponent(game)}`);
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

// the page with every frame numbered; a click picks the card
function PageView({ m, st, page, sel, onPick }: { m: BundleManifest; st: GameState; page: number; sel: number | null; onPick: (no: number) => void }) {
  const [w, h] = st.pages[page] ?? [1, 1];
  const s = PAGE_W / w;
  return (
    <Box sx={{ position: 'relative', width: PAGE_W, height: h * s, bgcolor: '#1a1a1a', borderRadius: 1, overflow: 'hidden', flexShrink: 0 }}>
      <Box sx={{ position: 'absolute', inset: 0 }}><PageTiles m={m} page={page} /></Box>
      {st.groups.filter((g) => g.page === page && g.b).map((g) => {
        const b = g.b as Px;
        return (
          <Box key={g.id} title={g.line} sx={{
            position: 'absolute', left: b[0] * s, top: b[1] * s, width: (b[2] - b[0]) * s, height: (b[3] - b[1]) * s,
            outline: `1.5px dashed ${GROUP}`, outlineOffset: -1, pointerEvents: 'none', opacity: g.gone ? 0.35 : 0.9,
          }}>
            <Box component="span" sx={{ position: 'absolute', right: 0, top: 0, px: 0.5, fontSize: 11, fontWeight: 800, bgcolor: GROUP, color: '#000' }}>{g.no}</Box>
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
            <Box component="span" sx={{ position: 'absolute', left: 0, top: 0, px: 0.5, fontSize: 11.5, fontWeight: 800, bgcolor: col, color: '#000', maxWidth: '100%', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
              #{c.no} {c.n}
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}

function GamePicker({ onOpen }: { onOpen: (key: string) => void }) {
  const [key, setKey] = useState('');
  const [games, setGames] = useState<GameWait[] | null>(null);
  const [titles, setTitles] = useState<Record<string, string>>({});
  useEffect(() => { void fetchGames().then((g) => setGames(g ?? [])); }, []);
  useEffect(() => {
    (games ?? []).slice(0, 30).forEach((g) => {
      void fetchManifest(g.game).then((m) => m && setTitles((x) => ({ ...x, [g.game]: m.title })));
    });
  }, [games]);
  return (
    <Box>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 2, maxWidth: 560 }}>
        <Fld value={key} onChange={setKey} label="Game bundle key" placeholder="Game bundle key" onEnter={() => key.trim() && onOpen(key.trim())} />
        <Btn kind="primary" onClick={() => key.trim() && onOpen(key.trim())}>Open this game</Btn>
      </Box>
      <Typography sx={{ mb: 1 }}>Or a game with markup edits waiting:</Typography>
      {games === null ? <Typography sx={{ color: DIM }}>Loading…</Typography> : games.slice(0, 30).map((g) => (
        <Box key={g.game} sx={{ display: 'flex', gap: 1, alignItems: 'center', py: 0.4 }}>
          <Btn small onClick={() => onOpen(g.game)}>Open</Btn>
          <Typography sx={{ fontSize: 14 }}>{titles[g.game] ?? g.game} – {g.edits} waiting edits</Typography>
        </Box>
      ))}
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
  const area = useRef<HTMLTextAreaElement>(null);

  const reload = useCallback(async () => {
    if (!game) return;
    const r = await loadState(game);
    if (typeof r === 'string') { setErr(r); setSt(null); } else { setErr(''); setSt(r); }
  }, [game]);
  useEffect(() => {
    setSt(null); setM(null); setSel(null); setReply(null); setPage(0);
    if (!game) return;
    void reload();
    void fetchManifest(game).then(setM);
  }, [game, reload]);

  const card = useMemo(() => st?.cards.find((c) => c.no === sel) ?? null, [st, sel]);
  const pick = (no: number) => {
    setSel(no);
    const c = st?.cards.find((x) => x.no === no);
    if (c && c.page !== page) setPage(c.page);
    // start the next line with the card, unless the last line is still empty of a card
    setText((t) => {
      const lines = t.split('\n');
      const last = lines[lines.length - 1].trim();
      if (last === '') lines[lines.length - 1] = `#${no} `;
      else lines.push(`#${no} `);
      return lines.join('\n');
    });
    setTimeout(() => { area.current?.focus(); document.getElementById(`mk-card-${no}`)?.scrollIntoView({ block: 'center' }); }, 0);
  };
  const run = async (dry: boolean) => {
    if (!text.trim()) return;
    setBusy(true);
    const r = await sendCmd({ game, text, why, dry, hold });
    setBusy(false);
    setReply(r);
    if (!dry && !r.error) { setText(''); void reload(); }
  };

  if (!game) {
    return (
      <Container maxWidth="lg" sx={{ py: 2 }}>
        <Typography variant="h5" sx={{ mb: 1 }}>Markup by typed commands</Typography>
        <GamePicker onOpen={(k) => setParams({ game: k })} />
      </Container>
    );
  }
  const shown = (st?.cards ?? []).filter((c) => (allPages || c.page === page) && (!filter || c.line.toLowerCase().includes(filter.toLowerCase())));
  return (
    <Box sx={{ px: 2, py: 1.5 }}>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 1, flexWrap: 'wrap' }}>
        <Btn small onClick={() => setParams({})}>Back to the games</Btn>
        <Typography sx={{ fontWeight: 700 }}>{m?.title ?? game}</Typography>
        <Typography sx={{ fontSize: 13, color: DIM }}>key {game}</Typography>
        <Link href={`/game/${m?.card ?? m?.game ?? game}`} target="_blank" rel="noopener" sx={{ fontSize: 13 }}>Open the game page</Link>
        <Btn small onClick={() => void reload()}>Reload the markup</Btn>
      </Box>
      {err && <Typography sx={{ color: BAD, mb: 1 }}>{err}</Typography>}
      {st && (
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', mb: 1 }}>
          <Typography sx={{ fontSize: 13, color: DIM }}>Page:</Typography>
          {st.pages.map((_, i) => <Btn key={i} small on={i === page} onClick={() => setPage(i)}>{`p${i}`}</Btn>)}
          <Typography sx={{ fontSize: 13, color: DIM }}>
            {st.cards.length} cards, {st.groups.length} groups. Frames: green – out, orange – edits waiting, red dashed – not a card, blue dashed – group heading.
          </Typography>
        </Box>
      )}
      <Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-start' }}>
        <Box sx={{ flex: '0 0 auto' }}>
          {st && m ? <PageView m={m} st={st} page={page} sel={sel} onPick={pick} /> : !err && <Typography sx={{ color: DIM }}>Loading the game…</Typography>}
        </Box>
        <Box sx={{ flex: '1 1 0', minWidth: 380, position: 'sticky', top: 8, maxHeight: 'calc(100vh - 16px)', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 1 }}>
          {card && m && (
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start' }}>
              <PageCut m={m} page={card.page} b={card.b} maxW={220} maxH={200} pad={24} mark={card.b} color={WARN} />
              <Typography sx={{ fontSize: 13, wordBreak: 'break-word' }}>{card.line}{card.open ? ` · ${card.open} waiting` : ''}</Typography>
            </Box>
          )}
          <Typography sx={{ fontSize: 13, fontWeight: 700 }}>Commands (one action per line)</Typography>
          <Box component="textarea" ref={area} value={text} aria-label="Commands" spellCheck={false}
            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setText(e.target.value)}
            placeholder={'#12 price 3 CP\n#12 top -20'}
            sx={{ width: '100%', boxSizing: 'border-box', minHeight: 140, resize: 'vertical', fontFamily: 'monospace', fontSize: 13.5, p: 1, borderRadius: 1, bgcolor: 'rgba(0,0,0,.35)', color: '#fff', border: '1px solid rgba(255,255,255,.3)' }} />
          <Fld value={why} onChange={setWhy} label="Reason for every line" placeholder="Reason for every line (optional; a line's own -- reason wins)" />
          <FormControlLabel control={<Checkbox checked={hold} onChange={(e) => setHold(e.target.checked)} size="small" />}
            label={<Typography sx={{ fontSize: 13 }}>Only propose (wait for others to check, do not put it out at once)</Typography>} />
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Btn grow off={busy || !text.trim()} onClick={() => void run(true)}>Preview – nothing is saved</Btn>
            <Btn grow kind="primary" off={busy || !text.trim()} onClick={() => void run(false)}>{hold ? 'Send as proposals' : 'Send'}</Btn>
          </Box>
          {reply && (
            <Box sx={{ border: '1px solid rgba(255,255,255,.2)', borderRadius: 1, p: 1 }}>
              <Typography sx={{ fontSize: 13, fontWeight: 700, color: reply.error ? BAD : OK }}>
                {reply.error ?? (reply.dry ? 'Preview – nothing saved yet' : `Sent: ${reply.items?.length ?? 0} changes, ${reply.items?.[0]?.state ?? ''}`)}
              </Typography>
              {(reply.lines ?? []).map((l) => (
                <Box key={l.line} sx={{ fontSize: 12.5, fontFamily: 'monospace', py: 0.4, borderTop: '1px solid rgba(255,255,255,.08)' }}>
                  <Box sx={{ color: DIM }}>line {l.line}: {l.text}</Box>
                  {l.error ? <Box sx={{ color: BAD }}>{l.error}</Box> : <>
                    {l.card && !l.before && <Box>cards: {l.card}</Box>}
                    {l.before && <Box>was: {l.before}</Box>}
                    {l.after && <Box sx={{ color: OK }}>now: {l.after}</Box>}
                    {l.warn && <Box sx={{ color: WARN, whiteSpace: 'pre-wrap' }}>check: {l.warn}</Box>}
                  </>}
                </Box>
              ))}
            </Box>
          )}
          <Box component="details" sx={{ fontSize: 12.5 }}>
            <summary>Command help</summary>
            <Box component="pre" sx={{ whiteSpace: 'pre-wrap', fontSize: 12, m: 0 }}>{HELP}</Box>
          </Box>
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
            <Fld value={filter} onChange={setFilter} label="Find a card" placeholder="Find a card by name or price" />
            <FormControlLabel control={<Checkbox checked={allPages} onChange={(e) => setAllPages(e.target.checked)} size="small" />} label={<Typography sx={{ fontSize: 13 }}>All pages</Typography>} />
          </Box>
          <Box sx={{ fontFamily: 'monospace', fontSize: 12.5 }}>
            {(allPages ? st?.groups ?? [] : (st?.groups ?? []).filter((g) => g.page === page)).map((g) => (
              <Box key={g.id} sx={{ color: GROUP, py: 0.2 }}>{g.line}</Box>
            ))}
            {shown.map((c) => (
              <Box key={c.id} component="button" type="button" onClick={() => pick(c.no)} title="Pick this card for the next line"
                sx={{ all: 'unset', display: 'block', width: '100%', cursor: 'pointer', py: 0.2, color: c.gone ? BAD : c.no === sel ? '#fff' : 'inherit', fontWeight: c.no === sel ? 700 : 400, '&:hover': { bgcolor: 'rgba(255,255,255,.06)' } }}>
                {c.line}{c.open ? ` · ${c.open} waiting` : ''}
              </Box>
            ))}
          </Box>
          {st && (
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
