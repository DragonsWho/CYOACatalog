// /moderator/agent: one-item-per-screen moderation for the cloud moderator account (CafeAgent) working in a
// browser while the owner watches the chat. Queues: crowd markup edits, the review queue, translation
// edits, tag votes. Every button has a text label; items can be ticked and decided in one go. Uses the same endpoints as
// the regular desks (/markup, /moderator/review, /translate) – no new rights, the account's permissions apply.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Checkbox, Container, FormControlLabel, Link, Typography } from '@mui/material';
import { authedFetch, pb } from '../../pocketbase/pocketbase';
import { BundleManifest, fetchManifest } from '../StaticViewer/bundle';
import type { MkOp } from '../Markup/model';
import { opText, priceText } from '../Markup/model';
import { PageCut } from '../Markup/PageCanvas';
import { GameWait, SrvRow, decideEdit, fetchFeed, fetchGames, fetchPages } from '../Markup/sync';
import { BAD, Btn, DIM, Fld, OK, Seg, Tag, WARN } from '../Markup/ui';

type Queue = 'markup' | 'review' | 'tr' | 'tags';
type Result = { error?: string };

const errOf = async (res: Response): Promise<Result> => {
  if (res.ok) return {};
  const j = await res.json().catch(() => ({}));
  return { error: (j && (j.message || j.error)) || `HTTP ${res.status}` };
};
const post = async (url: string, body: unknown): Promise<Result> =>
  errOf(await authedFetch(url, { method: 'POST', body: JSON.stringify(body) }));

// ---------------------------------------------------------------- shared: one item per screen + batch

function Pager<T extends { id: string }>({ items, render, actions, empty }: {
  items: T[];
  render: (it: T) => JSX.Element;
  // the actions for a set of items; each returns the ids that were done
  actions: { label: string; kind?: 'primary' | 'danger'; needsNote?: boolean; run: (its: T[], note: string) => Promise<string[]> }[];
  empty: string;
}) {
  const [i, setI] = useState(0);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [gone, setGone] = useState<Set<string>>(new Set());
  const left = useMemo(() => items.filter((x) => !gone.has(x.id)), [items, gone]);
  const cur = left[Math.min(i, Math.max(0, left.length - 1))];
  if (!cur) return <Typography sx={{ color: DIM, py: 4 }}>{empty}</Typography>;
  const picked = left.filter((x) => sel.has(x.id));
  const act = async (a: typeof actions[number], its: T[]) => {
    if (a.needsNote && !note.trim()) { setMsg('Write the reason first (the field above the buttons).'); return; }
    setBusy(true);
    setMsg('');
    try {
      const done = await a.run(its, note.trim());
      setGone((g) => new Set([...g, ...done]));
      setSel((s) => new Set([...s].filter((x) => !done.includes(x))));
      setMsg(`${a.label}: ${done.length} of ${its.length} done${done.length < its.length ? ' – see the errors' : ''}.`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 1 }}>
        <Btn small onClick={() => setI(Math.max(0, i - 1))}>Previous</Btn>
        <Typography sx={{ fontSize: 13 }}>Item {Math.min(i, left.length - 1) + 1} of {left.length}</Typography>
        <Btn small onClick={() => setI(Math.min(left.length - 1, i + 1))}>Next (skip)</Btn>
        <FormControlLabel sx={{ ml: 1 }} label="Select this item for a batch"
          control={<Checkbox checked={sel.has(cur.id)} onChange={(e) => setSel((s) => { const n = new Set(s); if (e.target.checked) n.add(cur.id); else n.delete(cur.id); return n; })} />} />
      </Box>
      <Box sx={{ border: '1px solid rgba(255,255,255,.15)', borderRadius: 1, p: 2, mb: 1.5 }}>{render(cur)}</Box>
      <Fld value={note} onChange={setNote} label="Reason / note" placeholder="Needed for a rejection or a flag. Players may read it – English, short." lines={2} />
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 1 }}>
        {actions.map((a) => <Btn key={a.label} kind={a.kind} off={busy} onClick={() => void act(a, [cur]).then(() => setI(i))}>{a.label} – this item</Btn>)}
      </Box>
      {picked.length > 0 && (
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 1.5, p: 1, bgcolor: 'rgba(255,255,255,.05)', borderRadius: 1 }}>
          <Typography sx={{ fontSize: 13, alignSelf: 'center' }}>{picked.length} selected:</Typography>
          {actions.map((a) => <Btn key={a.label} kind={a.kind} off={busy} onClick={() => void act(a, picked)}>{a.label} – all {picked.length} selected</Btn>)}
          <Btn off={busy} onClick={() => setSel(new Set())}>Clear selection</Btn>
        </Box>
      )}
      {msg && <Typography sx={{ fontSize: 13, mt: 1, color: msg.includes('errors') ? BAD : OK }}>{msg}</Typography>}
    </Box>
  );
}

// ---------------------------------------------------------------- markup edits

const nowText = (op: MkOp): string => (op.op === 'name' ? `“${op.n}”` : op.op === 'cost' ? priceText(op.c) : opText(op));

function MarkupQueue() {
  const [games, setGames] = useState<GameWait[] | null>(null);
  const [game, setGame] = useState('');
  const [mans, setMans] = useState<Record<string, BundleManifest | null>>({});
  const [rows, setRows] = useState<SrvRow[] | null>(null);
  const [errs, setErrs] = useState<string[]>([]);
  useEffect(() => { void fetchGames().then((g) => setGames(g ?? [])); }, []);
  useEffect(() => {
    (games ?? []).slice(0, 40).forEach((g) => {
      if (!(g.game in mans)) void fetchManifest(g.game).then((m) => setMans((x) => ({ ...x, [g.game]: m })));
    });
  }, [games]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!game) return;
    setRows(null);
    void fetchPages((c) => fetchFeed(game, c, 'proposed', 'edit', true), 10).then((f) => setRows(f?.items ?? []));
  }, [game]);
  const m = mans[game];
  if (!game) {
    return (
      <Box>
        <Typography sx={{ mb: 1 }}>Pick a game. Most waiting edits first.</Typography>
        {games === null ? <Typography sx={{ color: DIM }}>Loading…</Typography> : games.slice(0, 40).map((g) => (
          <Box key={g.game} sx={{ display: 'flex', gap: 1, alignItems: 'center', py: 0.5 }}>
            <Btn small onClick={() => setGame(g.game)}>Open</Btn>
            <Typography sx={{ fontSize: 14 }}>{mans[g.game]?.title ?? g.game} – {g.edits} edits by {g.people} players</Typography>
          </Box>
        ))}
      </Box>
    );
  }
  const decide = (accept: boolean) => async (its: SrvRow[], why: string) => {
    const done: string[] = [];
    const bad: string[] = [];
    for (const r of its) {
      const x = await decideEdit(r.game, r.id, accept, accept ? '' : why);
      if (x.error) bad.push(`${r.was?.n ?? r.op.card}: ${x.error}`); else done.push(r.id);
    }
    setErrs(bad);
    return done;
  };
  return (
    <Box>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 1 }}>
        <Btn small onClick={() => { setGame(''); setRows(null); }}>Back to the games</Btn>
        <Typography sx={{ fontWeight: 700 }}>{m?.title ?? game}</Typography>
        <Link href={`/game/${m?.card ?? game}`} target="_blank" rel="noopener" sx={{ fontSize: 13 }}>Open the game page</Link>
      </Box>
      {rows === null ? <Typography sx={{ color: DIM }}>Loading the edits…</Typography> : (
        <Pager items={rows} empty="No waiting edits in this game."
          actions={[
            { label: 'Accept', kind: 'primary', run: decide(true) },
            { label: 'Reject', kind: 'danger', needsNote: true, run: decide(false) },
          ]}
          render={(r) => {
            const all = [r.op, ...(r.more ?? [])];
            const box = r.op.op === 'box' || r.op.op === 'add' ? r.op.b : r.was?.b;
            return (
              <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
                <Box sx={{ flex: '0 0 auto' }}>
                  {m && box ? <PageCut m={m} page={r.op.page} b={box} maxW={520} maxH={460} pad={30} mark={box} color={WARN} />
                    : <Typography sx={{ color: DIM }}>No picture for this edit.</Typography>}
                </Box>
                <Box sx={{ flex: 1, minWidth: 260 }}>
                  <Typography sx={{ fontSize: 13, color: DIM }}>Card <code>{r.op.card ?? '–'}</code> · page {r.op.page + 1} · edit type: {r.op.op}</Typography>
                  <Typography sx={{ fontSize: 18, fontWeight: 700, mt: 0.5 }}>{r.was?.n ?? (r.op.op === 'add' ? r.op.n : 'Card')}</Typography>
                  {all.map((o, k) => (
                    <Typography key={k} sx={{ fontSize: 15, mt: 0.5 }}>
                      {o.op === 'cost' && r.was && <><Box component="span" sx={{ color: DIM, textDecoration: 'line-through' }}>{priceText(r.was.c)}</Box>{' → '}</>}
                      {o.op === 'name' && r.was && <><Box component="span" sx={{ color: DIM, textDecoration: 'line-through' }}>“{r.was.n}”</Box>{' → '}</>}
                      <b>{nowText(o)}</b>
                    </Typography>
                  ))}
                  <Typography sx={{ fontSize: 13, mt: 1 }}>Reason given: {r.why || '–'}</Typography>
                  <Typography sx={{ fontSize: 13, color: DIM }}>By {r.by || (r.guest ? 'a guest' : 'someone')} · votes +{r.up} / −{r.down}{r.gup + r.gdown > 0 ? ` · guests +${r.gup} / −${r.gdown}` : ''}</Typography>
                  {r.notes?.map((n, k) => <Typography key={k} sx={{ fontSize: 13 }}><b>{n.by}</b>: {n.text}</Typography>)}
                  {r.risk?.length ? <Tag color={WARN}>{r.risk.join(', ')}</Tag> : null}
                  {(r.more?.length ?? 0) > 0 && <Typography sx={{ fontSize: 12, color: WARN, mt: 1 }}>One action of {all.length} changes: the decision covers all of them.</Typography>}
                </Box>
              </Box>
            );
          }} />
      )}
      {errs.map((e, k) => <Typography key={k} sx={{ fontSize: 12, color: BAD }}>{e}</Typography>)}
    </Box>
  );
}

// ---------------------------------------------------------------- review queue

interface ReviewItem {
  id: string; title: string; author?: string; type?: string; hosted_url?: string; source_url?: string; original_url?: string;
  description?: string; publish_mode?: string; review_reasons?: string[]; dedup_note?: string; dedup_candidate?: string;
  dedup_candidate_title?: string; moderator_note?: string; tags?: string[]; nsfw?: boolean; community?: boolean; created?: string; image?: string;
}

function Shot({ id }: { id: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let obj = '';
    let off = false;
    void authedFetch(`/api/pipeline/review/${id}/screenshot`).then((r) => (r.ok ? r.blob() : null)).then((b) => {
      if (b && !off) { obj = URL.createObjectURL(b); setUrl(obj); }
    });
    return () => { off = true; if (obj) URL.revokeObjectURL(obj); };
  }, [id]);
  return url ? <Box component="img" src={url} alt="cover" sx={{ maxWidth: 420, maxHeight: 420, display: 'block' }} /> : <Typography sx={{ color: DIM }}>No cover.</Typography>;
}

function ReviewQueue() {
  const [items, setItems] = useState<ReviewItem[] | null>(null);
  const [errs, setErrs] = useState<string[]>([]);
  useEffect(() => {
    void authedFetch('/api/pipeline/review').then((r) => r.json()).then((j) => {
      const xs: ReviewItem[] = j.items ?? [];
      xs.sort((a, b) => (a.created ?? '').localeCompare(b.created ?? ''));
      setItems(xs);
    }).catch(() => setItems([]));
  }, []);
  const flag = (kind: string) => async (its: ReviewItem[], note: string) => {
    const done: string[] = [];
    const bad: string[] = [];
    for (const it of its) {
      const x = await post(`/api/review/${it.id}/flag`, { kind, note });
      if (x.error) bad.push(`${it.title}: ${x.error}`); else done.push(it.id);
    }
    setErrs(bad);
    return done;
  };
  if (items === null) return <Typography sx={{ color: DIM }}>Loading the review queue…</Typography>;
  return (
    <Box>
      <Typography sx={{ fontSize: 13, color: DIM, mb: 1 }}>Oldest first. A flag is a mark for the owner; approve and reject stay on /moderator/review.</Typography>
      <Pager items={items} empty="The review queue is empty."
        actions={[
          { label: 'Flag: ready to publish', kind: 'primary', needsNote: true, run: flag('ready') },
          { label: 'Flag: junk / duplicate', kind: 'danger', needsNote: true, run: flag('junk') },
          { label: 'Flag: needs a human', needsNote: true, run: flag('escalate') },
        ]}
        render={(it) => (
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
            <Shot id={it.id} />
            <Box sx={{ flex: 1, minWidth: 260 }}>
              <Typography sx={{ fontSize: 18, fontWeight: 700 }}>{it.title}</Typography>
              <Typography sx={{ fontSize: 13, color: DIM }}>by {it.author || '–'} · {it.type} · {it.publish_mode || 'create'}{it.nsfw ? ' · NSFW' : ''}{it.community ? ' · sent by a player' : ''} · waiting since {it.created?.slice(0, 10)}</Typography>
              {it.hosted_url && <Typography sx={{ fontSize: 14, mt: 1 }}>Our copy: <Link href={it.hosted_url} target="_blank" rel="noopener">{it.hosted_url}</Link></Typography>}
              {(it.source_url || it.original_url) && <Typography sx={{ fontSize: 14 }}>Source: <Link href={it.source_url || it.original_url} target="_blank" rel="noopener">{it.source_url || it.original_url}</Link></Typography>}
              {it.dedup_candidate && <Typography sx={{ fontSize: 14, mt: 1, color: WARN }}>Possible duplicate of: <Link href={`/game/${it.dedup_candidate}`} target="_blank" rel="noopener">{it.dedup_candidate_title || it.dedup_candidate}</Link>{it.dedup_note ? ` – ${it.dedup_note}` : ''}</Typography>}
              {it.review_reasons?.length ? <Typography sx={{ fontSize: 13, mt: 1 }}>Why it waits: {it.review_reasons.join('; ')}</Typography> : null}
              {it.moderator_note && <Typography sx={{ fontSize: 13 }}>Note: {it.moderator_note}</Typography>}
              {it.tags?.length ? <Typography sx={{ fontSize: 13, color: DIM }}>Tags: {it.tags.join(', ')}</Typography> : null}
              <Typography sx={{ fontSize: 13, mt: 1, whiteSpace: 'pre-wrap' }}>{(it.description ?? '').slice(0, 900)}</Typography>
            </Box>
          </Box>
        )} />
      {errs.map((e, k) => <Typography key={k} sx={{ fontSize: 12, color: BAD }}>{e}</Typography>)}
    </Box>
  );
}

// ---------------------------------------------------------------- translation edits

interface TrItem { id: string; project: string; unit?: string; src?: string; current?: string; text?: string; reason?: string; score?: number; rec?: { rec: string; note: string } | null }

function TrQueue() {
  const [items, setItems] = useState<TrItem[] | null>(null);
  const [errs, setErrs] = useState<string[]>([]);
  useEffect(() => {
    void authedFetch('/api/tr/suggestions?kind=open').then((r) => r.json()).then((j) => setItems(j.items ?? [])).catch(() => setItems([]));
  }, []);
  const act = (action: 'apply' | 'reject') => async (its: TrItem[]) => {
    const done: string[] = [];
    const bad: string[] = [];
    for (const it of its) {
      const x = await post(`/api/tr/edits/${it.id}/${action}`, {});
      if (x.error) bad.push(`${it.project}: ${x.error}`); else done.push(it.id);
    }
    setErrs(bad);
    return done;
  };
  if (items === null) return <Typography sx={{ color: DIM }}>Loading translation edits…</Typography>;
  const block = (label: string, text?: string) => (
    <Box sx={{ mt: 1 }}>
      <Typography sx={{ fontSize: 12, color: DIM }}>{label}</Typography>
      <Typography sx={{ fontSize: 14, whiteSpace: 'pre-wrap' }}>{(text ?? '').replace(/<[^>]+>/g, ' ').trim() || '–'}</Typography>
    </Box>
  );
  return (
    <Box>
      <Pager items={items} empty="No open translation edits."
        actions={[
          { label: 'Apply the edit', kind: 'primary', run: act('apply') },
          { label: 'Reject the edit', kind: 'danger', run: act('reject') },
        ]}
        render={(it) => (
          <Box>
            <Typography sx={{ fontSize: 13, color: DIM }}>Project <Link href={`/translate/${it.project}`} target="_blank" rel="noopener">{it.project}</Link> · score {it.score ?? 0}</Typography>
            {block('Original', it.src)}
            {block('Current translation', it.current)}
            {block('Proposed', it.text)}
            {it.reason && block('Reason given', it.reason)}
            {it.rec && <Typography sx={{ fontSize: 13, mt: 1, color: WARN }}>Desk advice: {it.rec.rec} – {it.rec.note}</Typography>}
          </Box>
        )} />
      {errs.map((e, k) => <Typography key={k} sx={{ fontSize: 12, color: BAD }}>{e}</Typography>)}
    </Box>
  );
}

// ---------------------------------------------------------------- tag votes

interface TagItem {
  id: string; gameId: string; tagId: string; votes: number; up: number; down: number; updated: string;
  title: string; slug: string; tag: string; about: string; onGame: boolean;
}

function TagQueue() {
  const [items, setItems] = useState<TagItem[] | null>(null);
  const [errs, setErrs] = useState<string[]>([]);
  useEffect(() => {
    // proposals (tag not on the game yet) and tags on the game that players vote down
    void pb.collection('game_tag_votes').getList(1, 300, { sort: '-updated', expand: 'gameId,tagId' }).then((res) => {
      const xs: TagItem[] = [];
      for (const r of res.items as any[]) { // eslint-disable-line @typescript-eslint/no-explicit-any
        const g = r.expand?.gameId;
        const t = r.expand?.tagId;
        if (!g || !t) continue;
        const onGame = (g.tags ?? []).includes(r.tagId);
        if (onGame && r.votes >= 0) continue;
        // a proposal's score lives in a low band: votes = -1000 + score (main.go proposedBase)
        xs.push({ id: r.id, gameId: r.gameId, tagId: r.tagId, votes: onGame ? r.votes : r.votes + 1000, up: (r.upVoters ?? []).length, down: (r.downVoters ?? []).length,
          updated: r.updated, title: g.title, slug: g.slug, tag: t.name, about: t.description ?? '', onGame });
      }
      setItems(xs);
    }).catch(() => setItems([]));
  }, []);
  const decide = (action: 'upvote' | 'downvote') => async (its: TagItem[]) => {
    const done: string[] = [];
    const bad: string[] = [];
    for (const it of its) {
      const x = await post('/api/custom/tag-vote', { game_id: it.gameId, tag_id: it.tagId, action, mod_override: true });
      if (x.error) bad.push(`${it.title} / ${it.tag}: ${x.error}`); else done.push(it.id);
    }
    setErrs(bad);
    return done;
  };
  if (items === null) return <Typography sx={{ color: DIM }}>Loading tag votes…</Typography>;
  return (
    <Box>
      <Typography sx={{ fontSize: 13, color: DIM, mb: 1 }}>Newest first: proposed tags and tags players vote off. The decision is final (moderator decision), so open the game first.</Typography>
      <Pager items={items} empty="No tag proposals or disputed tags right now."
        actions={[
          { label: 'Keep / add the tag', kind: 'primary', run: decide('upvote') },
          { label: 'Remove / refuse the tag', kind: 'danger', run: decide('downvote') },
        ]}
        render={(it) => (
          <Box>
            <Typography sx={{ fontSize: 18, fontWeight: 700 }}><Link href={`/game/${it.slug}`} target="_blank" rel="noopener">{it.title}</Link></Typography>
            <Typography sx={{ fontSize: 16, mt: 1 }}>Tag <b>{it.tag}</b> – {it.onGame ? 'on the game, players vote it off' : 'proposed, not on the game yet'}</Typography>
            <Typography sx={{ fontSize: 13, color: DIM }}>{it.about}</Typography>
            <Typography sx={{ fontSize: 14, mt: 1 }}>Votes {it.votes} (for {it.up}, against {it.down}) · last vote {it.updated.slice(0, 16)}</Typography>
          </Box>
        )} />
      {errs.map((e, k) => <Typography key={k} sx={{ fontSize: 12, color: BAD }}>{e}</Typography>)}
    </Box>
  );
}

// ---------------------------------------------------------------- page

export default function AgentDesk() {
  const [q, setQ] = useState<Queue>('markup');
  const reset = useCallback((v: Queue) => setQ(v), []);
  return (
    <Container maxWidth="lg" sx={{ py: 2 }}>
      <Typography variant="h5" sx={{ mb: 0.5 }}>Moderation, one item at a time</Typography>
      <Typography sx={{ fontSize: 13, color: DIM, mb: 1.5 }}>
        For the cloud moderator working with the owner. Public summary: <Link href="/api/custom/agent/digest" target="_blank" rel="noopener">/api/custom/agent/digest</Link>
      </Typography>
      <Seg value={q} onChange={reset} options={[['markup', 'Markup edits'], ['review', 'Review queue'], ['tr', 'Translation edits'], ['tags', 'Tags']]} />
      <Box sx={{ mt: 2 }}>
        {q === 'markup' && <MarkupQueue />}
        {q === 'review' && <ReviewQueue />}
        {q === 'tr' && <TrQueue />}
        {q === 'tags' && <TagQueue />}
      </Box>
    </Container>
  );
}
