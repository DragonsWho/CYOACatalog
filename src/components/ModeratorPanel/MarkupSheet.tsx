// The cloud moderator's markup queue: one game at a time, nine waiting player edits on one screen (a cut of the
// page around each: the frame before dashed, after in orange, "was → now" under it), decided by one typed line:
// "ok 1-6 8; no 7 -- The card reads 3 CP; skip 9; more 5; spam 4 -- Ads". The cuts are the game's own page
// pictures (cached by the CDN) cropped by CSS in the browser: no work for the server beyond the feed and decisions.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Link, Typography } from '@mui/material';
import { BundleManifest, fetchManifest } from '../StaticViewer/bundle';
import type { MkOp, Px } from '../Markup/model';
import { opText, priceText } from '../Markup/model';
import { PageCut } from '../Markup/PageCanvas';
import { GameWait, SrvRow, decideEdit, fetchFeed, fetchGames, rollbackAuthor } from '../Markup/sync';
import { BAD, Btn, DIM, Fld, OK, Tag, WARN } from '../Markup/ui';

const SHEET = 9;
const SPAM_DAYS = 7;

type Verb = 'ok' | 'no' | 'skip' | 'more' | 'spam';
interface Step { verb: Verb; items: number[]; why: string }
interface Plan { steps: Step[]; error?: string }

// "ok 1-6 8; no 7 -- reason" → steps; numbers are places on the sheet (1…n). A number in two verbs, a reject or
// spam without a reason, a number off the sheet: an error, nothing is done.
function parseSheet(text: string, n: number): Plan {
  const steps: Step[] = [];
  const used = new Map<number, Verb>();
  for (const raw of text.split(/[\n;]/)) {
    let part = raw.trim();
    if (!part) continue;
    let why = '';
    const cut = part.indexOf(' -- ');
    if (cut >= 0) { why = part.slice(cut + 4).trim(); part = part.slice(0, cut).trim(); }
    const [v, ...rest] = part.split(/\s+/);
    const verb = ({ ok: 'ok', accept: 'ok', yes: 'ok', no: 'no', reject: 'no', skip: 'skip', leave: 'skip', more: 'more', spam: 'spam' } as Record<string, Verb>)[v.toLowerCase()];
    if (!verb) return { steps, error: `“${v}” – use ok, no, skip, more or spam` };
    const items: number[] = [];
    const args = rest.join(' ').replace(/,/g, ' ').trim();
    if (args.toLowerCase() === 'all' || args.toLowerCase() === 'rest') {
      for (let i = 1; i <= n; i++) if (!used.has(i) || args.toLowerCase() === 'all') items.push(i);
    } else {
      for (const a of args.split(/\s+/).filter(Boolean)) {
        const m = /^(\d+)(?:-(\d+))?$/.exec(a);
        if (!m) return { steps, error: `“${a}” is not a number on the sheet` };
        const lo = Number(m[1]);
        const hi = m[2] ? Number(m[2]) : lo;
        for (let i = lo; i <= hi; i++) items.push(i);
      }
    }
    if (!items.length) return { steps, error: `${v}: which ones? (numbers 1–${n}, or all / rest)` };
    for (const i of items) {
      if (i < 1 || i > n) return { steps, error: `${i} is not on the sheet (1–${n})` };
      const had = used.get(i);
      if (had && had !== verb && !(verb === 'more' || had === 'more')) return { steps, error: `${i} is both “${had}” and “${verb}”` };
      if (verb !== 'more') used.set(i, verb);
    }
    if ((verb === 'no' || verb === 'spam') && !why) return { steps, error: `${v} ${args}: say why after “ -- ” (the player reads it)` };
    steps.push({ verb, items, why });
  }
  if (!steps.length) return { steps, error: 'type a command' };
  return { steps };
}

const boxOf = (o: MkOp): Px | null => (o.op === 'box' || o.op === 'add' ? o.b : null);
const yOf = (r: SrvRow) => (boxOf(r.op) ?? r.was?.b ?? [0, 0, 0, 0])[1];
const union = (a: Px, b: Px | null): Px => (b ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : a);

function Change({ r, o }: { r: SrvRow; o: MkOp }) {
  const was = r.was;
  const strike = (t: string) => <><Box component="span" sx={{ color: DIM, textDecoration: 'line-through' }}>{t}</Box>{' → '}</>;
  if (o.op === 'cost') return <Box>{was && strike(priceText(was.c))}<b>{priceText(o.c)}</b></Box>;
  if (o.op === 'name') return <Box>{was && strike(`“${was.n}”`)}<b>“{o.n}”</b></Box>;
  if (o.op === 'takes') return <Box>takes <b>{o.takes === 0 ? 'any number' : o.takes}</b></Box>;
  if (o.op === 'add') return <Box><b>new card</b> “{o.n}” {priceText(o.c)}</Box>;
  if (o.op === 'del') return <Box><b style={{ color: BAD }}>not a card</b></Box>;
  return <Box><b>{opText(o)}</b></Box>;
}

function Tile({ no, r, m, onMore }: { no: number; r: SrvRow; m: BundleManifest | null; onMore: () => void }) {
  const ops = [r.op, ...(r.more ?? [])];
  const after = ops.map(boxOf).find(Boolean) ?? null;
  const before = r.was?.b ?? null;
  const base = before ?? after;
  return (
    <Box sx={{ border: '1px solid rgba(255,255,255,.18)', borderRadius: 1, p: 1, display: 'flex', flexDirection: 'column', gap: 0.5, minWidth: 0 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Box sx={{ fontSize: 22, fontWeight: 900, color: '#000', bgcolor: WARN, borderRadius: 1, px: 1, lineHeight: 1.3 }}>{no}</Box>
        <Typography sx={{ fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.was?.n || (r.op.op === 'add' ? r.op.n : '') || r.op.card || 'group'}</Typography>
        <Box sx={{ flex: 1 }} />
        <Btn small onClick={onMore}>{`Page around ${no}`}</Btn>
      </Box>
      {m && base ? (
        <PageCut m={m} page={r.op.page} b={union(base, after === base ? null : after)} maxW={330} maxH={230} pad={70}
          mark={after ?? before} ghost={after && before ? before : null} color={WARN} />
      ) : <Typography sx={{ fontSize: 12, color: DIM }}>No place on the page (a group or game-wide edit).</Typography>}
      <Box sx={{ fontSize: 13.5 }}>{ops.map((o, k) => <Change key={k} r={r} o={o} />)}</Box>
      <Typography sx={{ fontSize: 12, color: DIM }}>
        p{r.op.page} · by {r.by || (r.guest ? 'a guest' : 'someone')} · votes +{r.up}/−{r.down}{r.gup + r.gdown ? ` · guests +${r.gup}/−${r.gdown}` : ''}
      </Typography>
      {r.why && <Typography sx={{ fontSize: 12, color: DIM }}>Player's reason: {r.why}</Typography>}
      {r.risk?.length ? <Box><Tag color={WARN}>{r.risk.join(', ')}</Tag></Box> : null}
    </Box>
  );
}

export default function MarkupSheet() {
  const [games, setGames] = useState<GameWait[] | null>(null);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [game, setGame] = useState('');
  const [m, setM] = useState<BundleManifest | null>(null);
  const [rows, setRows] = useState<SrvRow[] | null>(null);
  const [next, setNext] = useState('');
  const [gone, setGone] = useState<Set<string>>(new Set()); // decided or skipped here
  const [cmd, setCmd] = useState('');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [more, setMore] = useState<SrvRow | null>(null);
  const [done, setDone] = useState(0);

  useEffect(() => { void fetchGames().then((g) => setGames(g ?? [])); }, []);
  useEffect(() => {
    (games ?? []).slice(0, 40).forEach((g) => { void fetchManifest(g.game).then((x) => x && setTitles((t) => ({ ...t, [g.game]: x.title }))); });
  }, [games]);

  // the feed in pages of 50, oldest first; more is fetched only when the sheet runs low (the server builds "was" per page)
  const load = useCallback(async (g: string, cursor: string, keep: SrvRow[]) => {
    const f = await fetchFeed(g, cursor, 'proposed', 'edit', true);
    const seen = new Set(keep.map((r) => r.id));
    setRows([...keep, ...(f?.items ?? []).filter((r) => !seen.has(r.id))]);
    setNext(f?.next ?? '');
  }, []);
  useEffect(() => {
    setRows(null); setGone(new Set()); setPlan(null); setLog([]); setMore(null); setDone(0); setM(null);
    if (!game) return;
    void fetchManifest(game).then(setM);
    void load(game, '', []);
  }, [game, load]);

  const left = useMemo(() => (rows ?? []).filter((r) => !gone.has(r.id)), [rows, gone]);
  // the sheet: the oldest waiting edits, laid out in page order so neighbours sit together
  const sheet = useMemo(() => left.slice(0, SHEET).sort((a, b) => a.op.page - b.op.page || yOf(a) - yOf(b)), [left]);
  useEffect(() => {
    if (game && rows && next && left.length < SHEET * 2) void load(game, next, rows);
  }, [game, rows, next, left.length, load]);

  const check = () => setPlan(parseSheet(cmd, sheet.length));
  const run = async () => {
    const p = parseSheet(cmd, sheet.length);
    setPlan(p);
    if (p.error) return;
    setBusy(true);
    const out: string[] = [];
    const drop = new Set(gone);
    let n = 0;
    let respam = false;
    for (const s of p.steps) {
      if (s.verb === 'more') { setMore(sheet[s.items[0] - 1]); continue; }
      for (const i of s.items) {
        const r = sheet[i - 1];
        const name = `${i} (${r.was?.n || r.op.card})`;
        if (s.verb === 'skip') { drop.add(r.id); out.push(`${name}: left to the players' vote`); continue; }
        if (s.verb === 'spam') {
          const x = await rollbackAuthor(game, r.id, s.why, false, SPAM_DAYS);
          if (x.error) out.push(`${name}: ${x.error}`);
          else { drop.add(r.id); n++; respam = true; out.push(`${name}: spam – ${x.changed ?? 0} edits of this author in the game undone, blocked ${SPAM_DAYS} days`); }
          continue;
        }
        const x = await decideEdit(game, r.id, s.verb === 'ok', s.verb === 'ok' ? '' : s.why);
        if (x.error) out.push(`${name}: ${x.error}`);
        else { drop.add(r.id); n++; out.push(`${name}: ${x.state ?? (s.verb === 'ok' ? 'accepted' : 'rejected')}`); }
      }
    }
    setBusy(false);
    setLog(out);
    setDone((d) => d + n);
    setCmd('');
    setPlan(null);
    setGone(drop);
    if (respam) void load(game, '', []); // the author's other edits are gone too
  };

  if (!game) {
    return (
      <Box>
        <Typography sx={{ mb: 1 }}>Pick a game. Most waiting edits first. One game at a time: decide its edits, then finish the job across the whole game.</Typography>
        {games === null ? <Typography sx={{ color: DIM }}>Loading…</Typography> : games.slice(0, 40).map((g) => (
          <Box key={g.game} sx={{ display: 'flex', gap: 1, alignItems: 'center', py: 0.4 }}>
            <Btn small onClick={() => setGame(g.game)}>Open</Btn>
            <Typography sx={{ fontSize: 14 }}>{titles[g.game] ?? g.game} – {g.edits} edits by {g.people} players</Typography>
          </Box>
        ))}
      </Box>
    );
  }
  const planText = plan && !plan.error ? plan.steps.map((s) => `${s.verb} ${s.items.join(' ')}${s.why ? ` (“${s.why}”)` : ''}`).join(' · ') : '';
  return (
    <Box>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 1, flexWrap: 'wrap' }}>
        <Btn small onClick={() => setGame('')}>Back to the games</Btn>
        <Typography sx={{ fontWeight: 700 }}>{m?.title ?? game}</Typography>
        <Typography sx={{ fontSize: 13, color: DIM }}>{rows === null ? 'loading…' : `${left.length}${next ? '+' : ''} waiting · ${done} decided here`}</Typography>
        <Link href={`/moderator/agent/markup?game=${encodeURIComponent(game)}`} target="_blank" rel="noopener" sx={{ fontSize: 13 }}>Whole game – fix by commands</Link>
        <Link href={`/game/${m?.card ?? m?.game ?? game}`} target="_blank" rel="noopener" sx={{ fontSize: 13 }}>Game page</Link>
      </Box>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 0.5 }}>
        <Fld value={cmd} onChange={(v) => { setCmd(v); setPlan(null); }} onEnter={check} label="Decision" placeholder="ok 1-6 8; no 7 -- The card reads 3 CP; skip 9; more 5; spam 4 -- Ads" />
        <Btn off={busy || !cmd.trim()} onClick={check}>Check</Btn>
        <Btn kind="primary" off={busy || !cmd.trim()} onClick={() => void run()}>{busy ? 'Working…' : 'Do it'}</Btn>
      </Box>
      <Typography sx={{ fontSize: 12, color: plan?.error ? BAD : planText ? OK : DIM, mb: 1 }}>
        {plan?.error ?? (planText || `ok / no / skip / more / spam + numbers (1-6 8, all, rest). no and spam need “ -- reason” (the player reads it, in English). skip = leave to the players' vote. spam = undo all this author's edits in the game and block ${SPAM_DAYS} days – only for spam, ads, vandalism; a few wrong edits are just “no”.`)}
      </Typography>
      {log.length > 0 && <Box sx={{ mb: 1 }}>{log.map((l, k) => <Typography key={k} sx={{ fontSize: 12.5 }}>{l}</Typography>)}</Box>}
      {more && m && (
        <Box sx={{ mb: 2, p: 1, border: `1px solid ${WARN}`, borderRadius: 1 }}>
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 1 }}>
            <Typography sx={{ fontWeight: 700 }}>Page p{more.op.page} around “{more.was?.n || more.op.card}”: read the neighbours and the section's rules</Typography>
            <Btn small onClick={() => setMore(null)}>Close the page view</Btn>
          </Box>
          {(() => {
            const b = boxOf(more.op) ?? more.was?.b;
            const pg = m.pages[more.op.page];
            if (!b || !pg) return <Typography sx={{ color: DIM }}>No place on the page.</Typography>;
            const col: Px = [0, Math.max(0, b[1] - 1200), pg.w, Math.min(pg.h, b[3] + 1200)];
            return <Box sx={{ maxHeight: '80vh', overflowY: 'auto' }}><PageCut m={m} page={more.op.page} b={col} maxW={1000} maxH={4000} pad={0} mark={boxOf(more.op) ?? more.was?.b} ghost={boxOf(more.op) && more.was ? more.was.b : null} color={WARN} /></Box>;
          })()}
        </Box>
      )}
      {rows === null ? <Typography sx={{ color: DIM }}>Loading the edits…</Typography> : !sheet.length ? (
        <Typography sx={{ color: OK }}>No waiting edits left in this game. Now check the whole game for the same mistakes (link above).</Typography>
      ) : (
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 1 }}>
          {sheet.map((r, i) => <Tile key={r.id} no={i + 1} r={r} m={m} onMore={() => setMore(r)} />)}
        </Box>
      )}
    </Box>
  );
}
