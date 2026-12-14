// The cloud moderator's markup queue: one game at a time, the oldest waiting player edits on one screen, decided by
// one typed line: "ok 1-6 8; no 7 -- The card reads 3 CP; skip 9; more 5; spam 4 -- Ads" (Enter does it).
// One block per card: a cut of the page around it (the game's own CDN pictures cropped by CSS – no work for the
// server beyond the feed and the decisions) and its recognised text in full (the bundle's text layer, also from the
// CDN; the text is what the decision rests on), then its waiting edits as numbered one-line versions.
// Focus mode (?focus=1, on by default in a narrow window such as the agent's 600×900): no site header, footer or
// explanations – the help sits behind "?".
// The numbers hold while a decision is typed: the sheet freezes on the first key (more edits loading meanwhile wait),
// Enter turns the numbers into the edits' ids of the sheet on screen and checks them with the server first – if the
// sheet or an edit changed meanwhile, nothing is done and the change is shown (an "ok 7 8 9" once took other edits).
// Counters come from the server: waiting in all, decided by this account in the game; skipped edits are kept per
// game in this browser and counted apart ("left to vote").

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Link, Typography } from '@mui/material';
import { useSearchParams } from 'react-router-dom';
import { BundleManifest, PageText, fetchBundleJson, fetchManifest } from '../StaticViewer/bundle';
import type { MkOp, MkRule, Px } from '../Markup/model';
import { modPrice, opText, priceText } from '../Markup/model';
import type { Price } from '../Markup/model';
import { PageCut } from '../Markup/PageCanvas';
import { SrvRow, decideEdit, fetchFeed, fetchFeedIds, resolveGame, rollbackAuthor } from '../Markup/sync';
import MarkupGamePicker from './MarkupGamePicker';
import { agentFocusOn } from './agentFocus';
import { BAD, Btn, DIM, OK, Tag, WARN } from '../Markup/ui';

const SHEET = 9;
const SHEET_BIG = 4;
const BLOCK_MAX = 12; // versions of one card on a sheet (the rest come after these are decided)
const BIG_KEY = 'mk.sheet.big';
const SKIP_KEY = (game: string) => `mk.sheet.skip.${game}`;
const HELP_KEY = 'mk.sheet.help';
const BIG_AUTO = 450; // page px: cards taller than this are unreadable in a ninth of the screen
const SPAM_DAYS = 7;

type Verb = 'ok' | 'no' | 'skip' | 'more' | 'spam';
interface Step { verb: Verb; items: number[]; why: string; by?: string } // by: every waiting edit of this author
interface Plan { steps: Step[]; error?: string }
const VERBS: Record<string, Verb> = { ok: 'ok', accept: 'ok', yes: 'ok', no: 'no', reject: 'no', skip: 'skip', leave: 'skip', more: 'more', spam: 'spam' };

// "ok 1-6 8; no 7 -- reason" → steps; numbers are versions on the sheet (1…n). A number in two verbs, a reject or
// spam without a reason, a number off the sheet: an error, nothing is done. A ";" splits only before the next
// command ("; ok 3"), so a reason may hold one ("no 7 -- reads 3 CP; see the rules").
function parseSheet(text: string, n: number): Plan {
  const steps: Step[] = [];
  const used = new Map<number, Verb>();
  // a ";" starts the next command only before a verb and its numbers ("; ok 3", "; no all", "; no by Ann"), so a
  // reason may hold "; No one reads it that way"
  const parts = text.split('\n').flatMap((l) => l.split(new RegExp(`;\\s*(?=(?:${Object.keys(VERBS).join('|')})\\s+(?:\\d|all\\b|rest\\b|by\\b))`, 'i')));
  for (const raw of parts) {
    let part = raw.trim().replace(/;$/, '').trim();
    if (!part) continue;
    let why = '';
    const cut = part.indexOf(' -- ');
    if (cut >= 0) { why = part.slice(cut + 4).trim(); part = part.slice(0, cut).trim(); }
    const [v, ...rest] = part.split(/\s+/);
    const verb = VERBS[v.toLowerCase()];
    if (!verb) return { steps, error: `“${v}” – use ok, no, skip, more or spam` };
    const items: number[] = [];
    const args = rest.join(' ').replace(/,/g, ' ').trim();
    const byM = /^by\s+(\S.*)$/i.exec(args);
    if (byM) { // "no by Ann -- reason": every waiting edit of Ann in the game, on the sheet or not
      if (verb !== 'ok' && verb !== 'no' && verb !== 'skip') return { steps, error: `${v} by …: ok, no or skip` };
      if (verb === 'no' && !why) return { steps, error: `no by ${byM[1]}: say why after “ -- ” (the player reads it)` };
      steps.push({ verb, items: [], why, by: byM[1].trim() });
      continue;
    }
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
const cardKey = (r: SrvRow) => `${r.op.page}:${r.op.card || ('g' in r.op ? r.op.g : '') || r.id}`;
const hOf = (r: SrvRow) => { const b = r.was?.b ?? boxOf(r.op); return b ? b[3] - b[1] : 0; };
const isNewCard = (id: string) => /^\d+:new-/.test(id);
// the waiting "add" of the new card an edit stands on: the edit cannot go out without it (a price set on a frame
// the player had just drawn – a game's starting points, often)
const addUnder = (r: SrvRow, rows: SrvRow[]) => (r.op.op === 'add' || !isNewCard(r.op.card) ? undefined : rows.find((x) => x.id !== r.id && x.op.op === 'add' && x.op.card === r.op.card));

// the text lines inside the frame (a little slack), in reading order
function textIn(t: PageText | undefined, b: Px | null): string {
  if (!t || !b) return '';
  const k = 8;
  return t.lines.filter((l) => l.b[0] >= b[0] - k && l.b[1] >= b[1] - k && l.b[2] <= b[2] + k && l.b[3] <= b[3] + k).map((l) => l.t).join(' ');
}

const lsGet = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

export function Change({ r, o }: { r: SrvRow; o: MkOp }) {
  const was = r.was;
  const strike = (t: string) => <><Box component="span" sx={{ color: DIM, textDecoration: 'line-through' }}>{t}</Box>{' → '}</>;
  if (o.op === 'cost') return <Box>{was && strike(priceText(was.c))}<b>{priceText(o.c)}</b></Box>;
  if (o.op === 'name') return <Box>{was && strike(`“${was.n}”`)}<b>“{o.n}”</b></Box>;
  if (o.op === 'takes') return <Box>takes <b>{o.takes === 0 ? 'any number' : o.takes}</b></Box>;
  if (o.op === 'add') return <Box><b>new card</b> “{o.n}” {priceText(o.c)}</Box>;
  if (o.op === 'del') return <Box><b style={{ color: BAD }}>not a card</b></Box>;
  return <Box><b>{changeText(r, o)}</b></Box>;
}

// a card / group id in words: "0:mighty morphing~2" → "mighty morphing", "0:§perks" → "perks"
const idName = (id: string) => (id.includes('§') ? id.split('§')[1] : /^\d+:new-/.test(id) ? 'a new card' : id.replace(/^\d+:/, '').replace(/~\d+$/, '')) || id;
// a card the action names: its desk number and name when the feed sent them ("#12 Fireball"), else its id in words
const nameOf = (r: SrvRow, id: string) => {
  const x = r.refs?.[id];
  if (x?.g) return `g${x.no} “${x.n || '(no name)'}”`;
  return x ? `#${x.no} ${x.n || '(no name)'}` : /^g-/.test(id) ? 'a new group' : idName(id);
};
// a line of the result: the card (#12 Fireball), the group (g3 “Spells”), or the game
function rowLabel(r: SrvRow): string {
  const g = groupOf(r);
  if (g) { const x = 'g' in r.op ? r.refs?.[String(r.op.g)] : undefined; return `${x ? `g${x.no} ` : ''}group “${g}”`; }
  if (!r.op.card) return 'the whole game';
  if (r.op.op === 'add') return `new card “${r.op.n || 'unnamed'}”`;
  return nameOf(r, r.op.card);
}
const boxWords = (b?: Px | null) => (b ? `[${b.map((v) => Math.round(v)).join(' ')}]` : '?');
// a rule in words: what it is about, not only its kind ("requires #3 Appearance | #9 Glamor “Requires the upgrade…”")
function ruleWords(x: MkRule, nm: (id: string) => string = idName): string {
  const cards = x.cards?.length ? ` ${x.cards.map(nm).join(x.need === 0 ? ' & ' : ' | ')}` : '';
  const need = x.need && x.need > 1 ? ` ${x.need} of` : '';
  const grp = x.g ? ` group ${idName(x.g)}` : '';
  // requires points: a threshold, at least n or at most n
  const sign = x.k === 'requires' && !x.cards?.length && !x.g && x.n != null ? (x.most ? ' ≤' : ' ≥') : '';
  // a price change: −2 = two cheaper, ×0.5, = 3 (becomes)
  const num = x.n == null ? ''
    : (x.k === 'cost_mod' || x.k === 'cost_give' || x.k === 'scale')
      ? ` ${x.mode === 'mul' ? `×${x.n}` : x.mode === 'set' ? `= ${x.n}` : x.n > 0 ? `+${x.n}` : `${x.n}`}${x.mode !== 'mul' && x.unit ? ` ${x.unit}` : ''}`
      : `${sign} ${x.n}${x.unit ? ` ${x.unit}` : ''}`;
  return `${x.k}${need}${cards}${grp}${num}${x.t ? ` “${x.t}”` : ''}`;
}

// one change in words, for a one-line version
function changeText(r: SrvRow, o: MkOp): string {
  const was = r.was;
  const nm = (id: string) => nameOf(r, id);
  switch (o.op) {
    case 'rule': {
      const old = was?.rules?.find((x) => x.id === o.rule.id);
      // a discount: the card's price with it, as the player would pay
      let then = '';
      if (o.rule.k === 'cost_mod' && o.rule.n != null && was) {
        const p: Price[] = was.c.map(([d, u]) => [d, u]);
        modPrice(p, o.rule.unit, o.rule.mode ?? 'add', o.rule.n);
        then = ` (price ${priceText(was.c)} → ${priceText(p)} with them)`;
      }
      return old ? `rule ${ruleWords(old, nm)} → ${ruleWords(o.rule, nm)}${then}` : `rule + ${ruleWords(o.rule, nm)}${then}`;
    }
    case 'unrule': { const old = was?.rules?.find((x) => x.id === o.rid); return `rule removed: ${old ? ruleWords(old, nm) : `${o.rid} (already gone from the card)`}`; }
    case 'group': return `${nameOf(r, o.card)} ${o.on ? 'joins' : 'leaves'} ${r.refs?.[o.g] ? nameOf(r, o.g) : `group “${r.wasG?.n || (r.op.op === 'sec' && r.op.g === o.g ? r.op.n : '') || idName(o.g)}”`}`;
    case 'sec': return `group “${o.n || r.wasG?.n || idName(o.g)}”: ${opText(o)}${r.wasG ? ` (was: ${opText({ ...o, ...r.wasG, op: 'sec' } as MkOp)})` : ''}`;
    case 'unsec': return `NOT A GROUP: “${r.wasG?.n || idName(o.g)}”`;
    case 'grule': return `group rule + ${ruleWords(o.rule, nm)}`;
    case 'gunrule': { const old = r.wasG?.rules?.find((x) => x.id === o.rid); return `group rule removed${old ? `: ${ruleWords(old, nm)}` : ''}`; }
    case 'cost': return `price ${was ? `${priceText(was.c)} → ` : ''}${priceText(o.c)}`;
    case 'name': return `name ${was ? `“${was.n}” → ` : ''}“${o.n}”`;
    case 'takes': return `takes ${o.takes === 0 ? 'any number' : o.takes}`;
    case 'add': return `new card “${o.n}”${o.c.length ? ` ${priceText(o.c)}` : ' (empty frame)'}`;
    case 'del': return 'NOT A CARD';
    case 'box': return `frame ${boxWords(was?.b)} → ${boxWords(o.b)}`;
    case 'look': return `the game's frame colour → ${o.col}`;
    case 'style': return `${o.st === 'pick' ? 'look of picked cards' : 'look of cards that do not fit'} → ${Object.entries(o.s ?? {}).map(([k, v]) => `${k} ${v}`).join(', ') || 'plain'}`;
    default: return opText(o);
  }
}

// twins: the same change sent by others (or again) – one line on the sheet, decided together
interface Ver { no: number; r: SrvRow; twins?: SrvRow[] }

// an action's change without who / why / ids: the same key = the same change
const opsKey = (r: SrvRow) => JSON.stringify([r.op, ...(r.more ?? [])].map((o) => {
  const { id: _i, why: _w, seq: _s, batch: _b, share: _h, ref: _r, ...rest } = o as unknown as Record<string, unknown>;
  void _i; void _w; void _s; void _b; void _h; void _r;
  return rest;
}));
// the field an op changes: two versions of one field are alternatives; a join and a leave of other groups are not
const fieldOf = (o: MkOp) => `${o.op === 'undel' ? 'del' : o.op === 'unrule' ? 'rule' : o.op}|${o.card}|${'g' in o ? o.g : ''}|${o.op === 'rule' ? o.rule.id : o.op === 'unrule' ? o.rid : ''}`;

// the group a row is about when it edits a group itself (made, renamed, limit, its rule, removed): its name
function groupOf(r: SrvRow): string | null {
  const o = r.op;
  if (o.op !== 'sec' && o.op !== 'unsec' && o.op !== 'grule' && o.op !== 'gunrule') return null;
  return (o.op === 'sec' ? o.n : '') || r.wasG?.n || idName(o.g);
}

// a group block's cards: in it now (wasG.members), and what each version adds or takes out – in words, with the
// desk's numbers, and the place of its first card for the picture
function groupMembers(b: { vers: Ver[] }): { text: string; box: Px | null } {
  const r0 = b.vers[0].r;
  const now = (r0.wasG?.members ?? []).map((c) => `#${c.no} ${c.n || '(no name)'}`);
  const lines = [now.length ? `In the group now (${now.length}): ${now.join(', ')}` : 'A new group – no cards in it yet.'];
  let box: Px | null = null;
  for (const { no, r } of b.vers) {
    const ops = [r.op, ...(r.more ?? [])].filter((o): o is Extract<MkOp, { op: 'group' }> => o.op === 'group');
    const add = ops.filter((o) => o.on).map((o) => nameOf(r, o.card));
    const out = ops.filter((o) => !o.on).map((o) => nameOf(r, o.card));
    if (add.length) lines.push(`${no}: puts in ${add.length}: ${add.join(', ')}`);
    if (out.length) lines.push(`${no}: takes out ${out.length}: ${out.join(', ')}`);
    for (const o of ops) { const ref = r.refs?.[o.card]; if (!box && ref?.b) box = ref.b; }
  }
  if (!box) { const c = r0.wasG?.members?.find((x) => x.b && x.page === r0.op.page); if (c?.b) box = c.b; }
  return { text: lines.join('\n'), box };
}
interface Block { key: string; vers: Ver[] }

// the sheet: the cards of the oldest waiting edits, each with all its waiting versions, in page order
function buildBlocks(left: SrvRow[], size: number): Block[] {
  const byCard = new Map<string, SrvRow[]>();
  for (const r of left) { const k = cardKey(r); const a = byCard.get(k); if (a) a.push(r); else byCard.set(k, [r]); }
  const groups: { r: SrvRow; twins: SrvRow[] }[][] = [];
  const took = new Set<string>();
  let n = 0;
  for (const r of left) {
    const k = cardKey(r);
    if (took.has(k)) continue;
    const g = byCard.get(k) ?? [r];
    took.add(k);
    // whole cards until the sheet has its versions (a card's versions are never split); a new frame first, the
    // edits on it after
    const vers: { r: SrvRow; twins: SrvRow[] }[] = [];
    const seen = new Map<string, { r: SrvRow; twins: SrvRow[] }>();
    for (const x of [...g].sort((a, b) => Number(b.op.op === 'add') - Number(a.op.op === 'add'))) {
      const k = opsKey(x);
      const had = seen.get(k);
      if (had) had.twins.push(x); else { const v = { r: x, twins: [] }; seen.set(k, v); vers.push(v); }
    }
    groups.push(vers.slice(0, BLOCK_MAX));
    n += groups[groups.length - 1].length;
    if (n >= size) break;
  }
  groups.sort((a, b) => a[0].r.op.page - b[0].r.op.page || yOf(a[0].r) - yOf(b[0].r));
  let no = 0;
  return groups.map((g): Block => ({ key: cardKey(g[0].r), vers: g.map((v) => ({ no: ++no, r: v.r, twins: v.twins.length ? v.twins : undefined })) }));
}
const flat = (bs: Block[]) => bs.flatMap((b) => b.vers.map((v) => v.r));
const rowName = (r: SrvRow) => r.was?.n || (r.op.op === 'add' ? r.op.n : '') || idName(r.op.card || ('g' in r.op ? String(r.op.g) : ''));

// what moved between the sheet a decision was typed against and the sheet now, in words (nothing = the same)
function sheetDiff(was: SrvRow[], now: SrvRow[], why: Map<string, string>): string[] {
  const at = new Map(now.map((r, i) => [r.id, i + 1]));
  const had = new Set(was.map((r) => r.id));
  const out: string[] = [];
  was.forEach((r, i) => {
    const n = at.get(r.id);
    if (!n) out.push(`${i + 1} (${rowName(r)}): ${why.get(r.id) ?? 'off the sheet'}`);
    else if (n !== i + 1) out.push(`${i + 1} (${rowName(r)}) is now ${n}`);
  });
  now.forEach((r, i) => { if (!had.has(r.id)) out.push(`new ${i + 1}: ${rowName(r)} by ${r.by || 'a guest'}`); });
  return out;
}

function CardBlock({ b, m, text, big, focus, rows, onMore, blur }: {
  b: Block; m: BundleManifest | null; text: string; big: boolean; focus: boolean; rows: SrvRow[]; onMore: () => void; blur: boolean;
}) {
  const first = b.vers[0].r;
  // a group edit (made, changed, its rule) stands on no card: its heading, else its first card, gives the place
  const grp = groupOf(first);
  const members = grp ? groupMembers(b) : null;
  const before = first.was?.b ?? (grp && first.wasG?.b ? first.wasG.b : null);
  const after = b.vers.map((v) => [v.r.op, ...(v.r.more ?? [])].map(boxOf).find(Boolean)).find(Boolean) ?? members?.box ?? null;
  const base = before ?? after;
  const whole = !first.op.card && !grp && (first.op.op === 'budget' || first.op.op === 'look' || first.op.op === 'style');
  const ref = first.op.card ? first.refs?.[first.op.card] : undefined;
  const gref = grp && 'g' in first.op ? first.refs?.[String(first.op.g)] : undefined;
  const name = whole ? 'The whole game' : grp ? `${gref ? `g${gref.no} ` : ''}Group “${grp}”` : `${ref && !ref.g ? `#${ref.no} ` : ''}${first.was?.n || b.vers.map((v) => (v.r.op.op === 'add' ? v.r.op.n : '')).find(Boolean) || (isNewCard(first.op.card) ? 'a new card' : first.op.card || 'group')}`;
  const rulesNow = !grp && first.was?.rules?.length ? first.was.rules.map((x) => ruleWords(x, (id) => nameOf(first, id))).join('; ') : '';
  // alternatives: two versions setting one field to different values (twins are one version already)
  const fields = new Map<string, number>();
  for (const v of b.vers) for (const f of new Set([v.r.op, ...(v.r.more ?? [])].map(fieldOf))) fields.set(f, (fields.get(f) ?? 0) + 1);
  const fight = [...fields.values()].some((k) => k > 1);
  const picW = focus ? 190 : big ? 420 : 260;
  const picH = focus ? 210 : big ? 420 : 240;
  return (
    <Box data-card-block sx={{ border: fight ? `2px solid ${WARN}` : '1px solid rgba(255,255,255,.18)', borderRadius: 1, p: 0.75, minWidth: 0 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 0.5 }}>
        <Typography sx={{ fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, minWidth: 0 }}>{name}</Typography>
        {fight && <Tag color={WARN}>{`${b.vers.length} versions – pick one`}</Tag>}
        <Typography sx={{ fontSize: 12, color: DIM }}>p{first.op.page}</Typography>
        <Btn small onClick={onMore}>Page</Btn>
      </Box>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start' }}>
        {m && base ? (
          <Box sx={{ flexShrink: 0, '& img': blur ? { filter: 'blur(10px)' } : {} }}>
            <PageCut m={m} page={first.op.page} b={union(base, after === base ? null : after)} maxW={picW} maxH={picH} pad={24}
              mark={after ?? before} ghost={after && before ? before : null} color={WARN} />
          </Box>
        ) : whole ? null : <Typography sx={{ fontSize: 12, color: DIM, width: picW, flexShrink: 0 }}>No place on the page.</Typography>}
        <Typography component="div" title={grp ? 'The group\'s cards' : 'The card\'s text as recognised from the page'} sx={{ fontSize: 12.5, lineHeight: 1.35, whiteSpace: 'pre-wrap', minWidth: 0, flex: 1, wordBreak: 'break-word' }}>
          {whole ? 'An edit for every player of the game (no card): its starting points, its frame colour or its cards\' look. Check the starting points against the game\'s introduction (“Page”).'
            : members ? members.text : text || <Box component="span" sx={{ color: DIM }}>(no recognised text for this card)</Box>}
          {rulesNow && <Box sx={{ mt: 0.5, color: DIM }}>Rules now: {rulesNow}</Box>}
        </Typography>
      </Box>
      <Box sx={{ mt: 0.5 }}>
        {b.vers.map(({ no, r }) => {
          const ops = [r.op, ...(r.more ?? [])];
          const under = addUnder(r, rows);
          // a group's joins and leaves in one action: counted here, named in the block's text
          const joins = ops.filter((o) => o.op === 'group');
          const what = (joins.length > 1
            ? [...ops.filter((o) => o.op !== 'group').map((o) => changeText(r, o)), `${joins.filter((o) => o.op === 'group' && o.on).length ? `puts in ${joins.filter((o) => o.op === 'group' && o.on).length} cards` : ''}${joins.some((o) => o.op === 'group' && !o.on) ? ` takes out ${joins.filter((o) => o.op === 'group' && !o.on).length}` : ''}`.trim()]
            : ops.map((o) => changeText(r, o))).join('; ');
          const twins = b.vers.find((v) => v.r === r)?.twins ?? [];
          const by = [r, ...twins].map((x) => x.by || (x.guest ? 'a guest' : 'someone'));
          const meta = [`by ${[...new Set(by)].join(', ')}${twins.length ? ` (×${twins.length + 1}, decided together)` : ''}`, `+${r.up}/−${r.down}`, r.why ? `“${r.why}”` : '', under ? 'ok takes the new card too' : '', r.risk?.length ? r.risk.join(', ') : ''].filter(Boolean).join(' · ');
          return (
            <Box key={r.id} data-version={no} title={`${what} · ${meta}`} sx={{ display: 'flex', gap: 0.75, alignItems: 'baseline', fontSize: 13, py: 0.15, borderTop: '1px solid rgba(255,255,255,.06)', minWidth: 0 }}>
              <Box component="span" sx={{ fontWeight: 900, color: '#000', bgcolor: WARN, borderRadius: '4px', px: 0.6, flexShrink: 0, minWidth: 18, textAlign: 'center' }}>{no}</Box>
              <Box component="span" sx={{ fontWeight: 700, flexShrink: 0, maxWidth: '60%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: ops.some((o) => o.op === 'del') ? BAD : undefined }}>{what}</Box>
              <Box component="span" sx={{ color: DIM, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{meta}</Box>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

const HELP = `Type a decision and press Enter. Numbers are the versions (the orange boxes).
ok 1-6 8 · ok all · ok rest (all not named yet)
no 7 -- The card reads 3 CP   (the reason after " -- " is for the player, in English; it may hold ";")
skip 9 – leave it to the players' vote · more 5 – the page around it (neighbours, the section's rules)
no by Ann -- Prices are on the card – every waiting edit of one author (ok by / skip by too)
The same change sent by several players is one line (×3), decided together. A rejected new frame takes the edits on it along.
spam 4 -- Ads – undo all this author's edits in the game and block ${SPAM_DAYS} days: only spam, ads, vandalism; a few wrong edits are just "no"
One block = one card: its text, then its waiting versions. Several versions of one thing: ok the right one, no the others.
An edit on a player's new frame (a starting budget, often) takes the frame with it on ok.`;

export default function MarkupSheet() {
  const [params, setParams] = useSearchParams();
  const game = params.get('game') ?? '';
  const focus = agentFocusOn(params);
  const setParam = useCallback((k: string, v: string) => setParams((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; }), [setParams]);
  const setGame = useCallback((k: string) => setParam('game', k), [setParam]);
  const [openErr, setOpenErr] = useState('');
  // a key from the list opens at once; a slug or a link is looked up first
  const openGame = async (k: string) => {
    setOpenErr('');
    if (/^[a-z0-9]{15}$/.test(k)) { setGame(k); return; }
    const r = await resolveGame(k);
    if (r.error) setOpenErr(r.error); else setGame(r.game);
  };
  const [m, setM] = useState<BundleManifest | null>(null);
  const [rows, setRows] = useState<SrvRow[] | null>(null);
  const [next, setNext] = useState('');
  const [gone, setGone] = useState<Set<string>>(new Set()); // decided here
  const [skipped, setSkipped] = useState<Set<string>>(new Set()); // left to the players' vote (kept per game)
  const [frozen, setFrozen] = useState<Block[] | null>(null); // the sheet a decision is being typed against
  const [total, setTotal] = useState<number | null>(null); // waiting edits in all (the server's count)
  const [cmd, setCmd] = useState('');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [tried, setTried] = useState(false); // Enter pressed on a line with a problem: show it in red
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [more, setMore] = useState<SrvRow | null>(null);
  const [done, setDone] = useState(0); // decided by this account in the game (the server's count)
  const [bigSet, setBigSet] = useState<boolean | null>(() => { const v = lsGet(BIG_KEY); return v === null ? null : v === '1'; });
  const [texts, setTexts] = useState<Record<number, PageText>>({});
  // the help: shown on the first visit only (it counts as seen once shown), then behind "?"
  const [help, setHelp] = useState(() => { const first = lsGet(HELP_KEY) !== 'seen'; if (first) lsSet(HELP_KEY, 'seen'); return first; });
  // the game's pictures blurred (an NSFW game under the SFW filter); the same switch as the markup page's
  const [blur, setBlurOn] = useState(() => { try { return !!(JSON.parse(lsGet('mk.bench') ?? '{}') as { blur?: boolean }).blur; } catch { return false; } });
  const flipBlur = () => setBlurOn((v) => {
    try { lsSet('mk.bench', JSON.stringify({ ...(JSON.parse(lsGet('mk.bench') ?? '{}') as object), blur: !v })); } catch { /* bad JSON */ }
    return !v;
  });
  const input = useRef<HTMLInputElement>(null);
  const closeHelp = () => { setHelp(false); lsSet(HELP_KEY, 'seen'); };

  // the feed in pages of 50, oldest first; more is fetched only when the sheet runs low (the server builds "was" per page)
  const counted = (f: { total?: number; done?: number } | null) => {
    if (f?.total != null) setTotal(f.total);
    if (f?.done != null) setDone(f.done);
  };
  const load = useCallback(async (g: string, cursor: string, keep: SrvRow[]) => {
    const f = await fetchFeed(g, cursor, 'proposed', 'edit', true, '', '1');
    const seen = new Set(keep.map((r) => r.id));
    setRows([...keep, ...(f?.items ?? []).filter((r) => !seen.has(r.id))]);
    setNext(f?.next ?? '');
    counted(f);
  }, []);
  const recount = useCallback((g: string) => { void fetchFeed(g, '', 'proposed', 'edit', true, '', 'only').then(counted); }, []);
  useEffect(() => {
    setRows(null); setGone(new Set()); setPlan(null); setLog([]); setMore(null); setDone(0); setTotal(null); setM(null); setTexts({}); setFrozen(null); setCmd('');
    try { setSkipped(new Set(game ? JSON.parse(lsGet(SKIP_KEY(game)) ?? '[]') as string[] : [])); } catch { setSkipped(new Set()); }
    if (!game) return;
    void fetchManifest(game).then(setM);
    void load(game, '', []);
  }, [game, load]);

  const left = useMemo(() => (rows ?? []).filter((r) => !gone.has(r.id) && !skipped.has(r.id)), [rows, gone, skipped]);
  // every edit still waiting here, the skipped ones too: an ok on an edit takes along the new card it stands on even
  // when that card was skipped (the edit was stuck for good)
  const waiting = useMemo(() => (rows ?? []).filter((r) => !gone.has(r.id)), [rows, gone]);
  const toVote = useMemo(() => (rows ?? []).filter((r) => skipped.has(r.id) && !gone.has(r.id)).length, [rows, gone, skipped]);
  const keepSkipped = (x: Set<string>) => {
    // the newest 500 – the list must not grow forever (a decided id in it does no harm)
    const ids = [...x].slice(-500);
    lsSet(SKIP_KEY(game), JSON.stringify(ids));
    setSkipped(new Set(ids));
  };
  // big cards (the median of the oldest nine) default to the large sheet; a click on the switch is remembered
  const bigAuto = useMemo(() => {
    const h = left.slice(0, SHEET).map(hOf).filter((x) => x > 0).sort((a, b) => a - b);
    return h.length > 0 && h[Math.floor(h.length / 2)] > BIG_AUTO;
  }, [left]);
  const big = !focus && (bigSet ?? bigAuto);
  const size = big ? SHEET_BIG : SHEET;
  const blocks = useMemo(() => buildBlocks(left, size), [left, size]);
  // on screen: the frozen sheet while a decision is typed, else the live one
  const view = frozen ?? blocks;
  // typing started (or the sheet was refused and renumbered): freeze what is on screen
  useEffect(() => { if (cmd.trim() && !frozen) setFrozen(blocks); }, [cmd, frozen, blocks]);
  const sheet = useMemo(() => flat(view), [view]);
  // more of the feed only while nothing is typed (it would renumber the sheet under the decision)
  const typing = !!cmd.trim();
  useEffect(() => {
    if (game && rows && next && !typing && left.length < SHEET * 2) void load(game, next, rows);
  }, [game, rows, next, left.length, load, typing]);
  // the recognised text of the sheet's pages (content-hashed CDN files, cached for the tab)
  useEffect(() => {
    if (!m) return;
    for (const pg of new Set(sheet.map((r) => r.op.page))) {
      const f = m.pages[pg]?.text;
      if (f && !texts[pg]) void fetchBundleJson<PageText>(m.key, f).then((t) => setTexts((x) => ({ ...x, [pg]: t }))).catch(() => {});
    }
  }, [m, sheet, texts]);
  const flipBig = () => {
    const v = !big;
    setBigSet(v);
    lsSet(BIG_KEY, v ? '1' : '0');
    setPlan(null);
  };

  // Enter: the numbers become the ids of the sheet on screen; the sheet must still be the live one and its edits
  // still waiting on the server, else nothing is done and the change is shown (the sheet renumbered for a retype)
  const refuse = (lines: string[], nextBlocks: Block[]) => {
    setPlan({ steps: [], error: `The sheet changed while you typed – nothing was done. ${lines.slice(0, 8).join('; ')}${lines.length > 8 ? `; … ${lines.length - 8} more` : ''}. Check the numbers and press Enter again.` });
    setTried(true);
    setFrozen(nextBlocks);
  };
  const run = async () => {
    const p = parseSheet(cmd, sheet.length);
    setPlan(p);
    setTried(true);
    if (p.error) return;
    const live = flat(blocks);
    if (live.map((r) => r.id).join() !== sheet.map((r) => r.id).join()) { refuse(sheetDiff(sheet, live, new Map()), blocks); return; }
    setBusy(true);
    const used = new Set<string>();
    for (const st of p.steps) for (const i of st.items) {
      const r = sheet[i - 1];
      used.add(r.id);
      for (const t of view.flatMap((b) => b.vers).find((v) => v.r.id === r.id)?.twins ?? []) used.add(t.id);
      const a = st.verb === 'ok' ? addUnder(r, waiting) : undefined;
      if (a) used.add(a.id);
    }
    const fresh = await fetchFeedIds(game, [...used]);
    if (!fresh) { setBusy(false); setPlan({ steps: [], error: 'Could not check the sheet with the site – nothing was done. Press Enter again.' }); return; }
    const now = new Map(fresh.map((r) => [r.id, r]));
    const moved = new Map<string, string>();
    for (const id of used) {
      const r = now.get(id);
      if (!r) moved.set(id, 'gone from the site');
      else if (r.state !== 'proposed') moved.set(id, `${r.state}${r.decided ? ` by ${r.decided}` : ''}${r.decidedWhy ? ` (“${r.decidedWhy}”)` : ''} meanwhile`);
    }
    if (moved.size) {
      setBusy(false);
      const g2 = new Set(gone);
      for (const id of moved.keys()) g2.add(id);
      setGone(g2);
      const nb = buildBlocks((rows ?? []).filter((r) => !g2.has(r.id) && !skipped.has(r.id)), size);
      refuse(sheetDiff(sheet, flat(nb), moved), nb);
      recount(game);
      return;
    }
    const out: string[] = [];
    const drop = new Set(gone);
    const skip = new Set(skipped);
    let respam = false;
    // the same change by others is decided with the line; a decision on a whole author's edits ("no by Ann")
    const twinsOf = (r: SrvRow) => view.flatMap((b) => b.vers).find((v) => v.r.id === r.id)?.twins ?? [];
    const decideAll = async (r: SrvRow, accept: boolean, why: string, name: string) => {
      const x = await decideEdit(game, r.id, accept, why);
      if (x.error) { out.push(`${name}: ${x.error}`); return false; }
      drop.add(r.id);
      let k = 0;
      for (const t of twinsOf(r)) if (!(await decideEdit(game, t.id, accept, why)).error) { drop.add(t.id); k++; }
      out.push(`${name}: ${x.state ?? (accept ? 'accepted' : 'rejected')}${k ? ` (+${k} the same)` : ''}`);
      // a new frame turned down: the edits that stand on it can't go out – turned down with it
      if (!accept && r.op.op === 'add') {
        for (const d of waiting.filter((y) => y.id !== r.id && y.op.card === r.op.card && !drop.has(y.id))) {
          if (!(await decideEdit(game, d.id, false, 'The new card it stands on was turned down')).error) { drop.add(d.id); out.push(`  ${rowLabel(d)}: rejected with its card`); }
        }
      }
      return true;
    };
    for (const s of p.steps) {
      if (s.verb === 'more') { setMore(sheet[s.items[0] - 1]); continue; }
      if (s.by) { // every loaded waiting edit of this author
        const who = s.by.toLowerCase();
        const mine = (rows ?? []).filter((r) => !drop.has(r.id) && (r.by || '').toLowerCase() === who);
        if (!mine.length) { out.push(`by ${s.by}: no waiting edits of this author loaded`); continue; }
        let k = 0;
        for (const r of mine) {
          if (s.verb === 'skip') { skip.add(r.id); k++; continue; }
          if (!(await decideEdit(game, r.id, s.verb === 'ok', s.verb === 'ok' ? '' : s.why)).error) { drop.add(r.id); k++; }
        }
        out.push(`by ${s.by}: ${k} of ${mine.length} ${s.verb === 'ok' ? 'accepted' : s.verb === 'no' ? 'rejected' : 'left to the vote'}${next ? ' (the loaded ones – more may come)' : ''}`);
        continue;
      }
      // a new card or group first: the edits that stand on it go out in the same Enter
      const items = s.verb === 'ok' ? [...s.items].sort((a, b) => Number(!['add', 'sec'].includes(sheet[a - 1].op.op)) - Number(!['add', 'sec'].includes(sheet[b - 1].op.op))) : s.items;
      for (const i of items) {
        const r = sheet[i - 1];
        if (drop.has(r.id)) continue; // taken along with an earlier one
        const name = `${i} (${rowLabel(r)})`;
        if (s.verb === 'skip') { skip.add(r.id); for (const t of twinsOf(r)) skip.add(t.id); out.push(`${name}: left to the players' vote`); continue; }
        if (s.verb === 'spam') {
          const x = await rollbackAuthor(game, r.id, s.why, false, SPAM_DAYS);
          if (x.error) out.push(`${name}: ${x.error}`);
          else { drop.add(r.id); respam = true; out.push(`${name}: spam – ${x.changed ?? 0} edits of this author in the game undone, blocked ${SPAM_DAYS} days`); }
          continue;
        }
        if (s.verb === 'ok') {
          const a = addUnder(r, waiting);
          if (a && !drop.has(a.id)) {
            const x = await decideEdit(game, a.id, true, '');
            if (x.error) { out.push(`${name}: the new card it stands on was not accepted (${x.error}) – the edit waits`); continue; }
            drop.add(a.id); out.push(`${name}: the new card it stands on – ${x.state ?? 'accepted'}`);
          }
        }
        await decideAll(r, s.verb === 'ok', s.verb === 'ok' ? '' : s.why, name);
      }
    }
    setBusy(false);
    setLog(out);
    setCmd('');
    setPlan(null);
    setTried(false);
    setFrozen(null);
    setGone(drop);
    if (skip.size !== skipped.size) keepSkipped(skip);
    if (respam) void load(game, '', []); // the author's other edits are gone too
    else recount(game);
    requestAnimationFrame(() => { input.current?.focus(); window.scrollTo({ top: 0 }); });
  };

  if (!game) {
    return (
      <Box>
        {openErr && <Typography sx={{ color: BAD, mb: 1 }}>{openErr}</Typography>}
        <MarkupGamePicker onOpen={(k) => void openGame(k)} intro="Pick a game – the most liked first. One game at a time: decide its waiting edits, then finish the job across the whole game." />
      </Box>
    );
  }
  const planText = plan && !plan.error ? plan.steps.map((s) => {
    const extra = s.verb === 'ok' ? s.items.filter((i) => sheet[i - 1] && addUnder(sheet[i - 1], left)).map((i) => ` (+ the new card under ${i})`).join('') : '';
    return `${s.verb} ${s.items.join(' ')}${extra}${s.why ? ` – “${s.why}”` : ''}`;
  }).join(' · ') : '';
  // "showing 9 of 47": the sheet, of all waiting to decide (the server's count less the ones left to vote)
  const toDecide = total != null ? Math.max(sheet.length, total - toVote) : null;
  const status = rows === null ? 'loading…'
    : `showing ${sheet.length} of ${toDecide ?? `${left.length}${next ? '+' : ''}`} · ${done} done`;
  return (
    <Box>
      <Box sx={{ position: focus ? 'sticky' : 'static', top: 0, zIndex: 5, bgcolor: focus ? 'background.default' : undefined, pb: 0.5 }}>
        <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center', mb: 0.5, minWidth: 0 }}>
          <Btn small onClick={() => setGame('')} label="Back to the games">Games</Btn>
          <Typography sx={{ fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: 1 }}>{m?.title ?? game}</Typography>
          <Typography sx={{ fontSize: 12, color: DIM, whiteSpace: 'nowrap' }} title="Shown on the sheet of all waiting to decide · decided by you in this game">{status}</Typography>
          {toVote > 0 && <Btn small off={typing} onClick={() => keepSkipped(new Set())} label={`${toVote} skipped – left to the players' vote. Click: put them back on the sheet`}>{`${toVote} to vote`}</Btn>}
          <Btn small on={blur} onClick={flipBlur} label="Blur the game's pictures (the text stays)">Blur</Btn>
          <Btn small on={help} onClick={() => (help ? closeHelp() : setHelp(true))} label="How to decide">?</Btn>
          <Btn small on={focus} onClick={() => setParam('focus', focus ? '0' : '1')} label={focus ? 'Leave the focus mode' : 'Focus mode: only the sheet'}>{focus ? 'Full' : 'Focus'}</Btn>
        </Box>
        <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
          <Box component="input" ref={input} value={cmd} aria-label="Decision" spellCheck={false} autoComplete="off"
            placeholder="ok 1-6 8; no 7 -- The card reads 3 CP"
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              const v = e.target.value;
              setCmd(v); setTried(false);
              if (!v.trim()) { setFrozen(null); setPlan(null); } else setPlan(parseSheet(v, sheet.length));
            }}
            onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter' && !busy && cmd.trim()) { e.preventDefault(); void run(); } }}
            sx={{ flex: 1, minWidth: 0, height: 34, boxSizing: 'border-box', px: 1, fontSize: 14, fontFamily: 'monospace', color: '#fff', bgcolor: 'rgba(0,0,0,.35)', border: '1px solid rgba(255,255,255,.3)', borderRadius: '8px', outline: 'none', '&:focus': { borderColor: 'rgba(255,255,255,.7)' } }} />
          <Btn kind="primary" off={busy || !cmd.trim()} onClick={() => void run()}>{busy ? 'Working…' : 'Do it'}</Btn>
        </Box>
        {(plan || log.length > 0) && (
          <Typography sx={{ fontSize: 12, mt: 0.4, color: plan?.error ? (tried ? BAD : DIM) : plan ? OK : DIM, whiteSpace: 'pre-wrap' }}>
            {plan ? (plan.error ?? `Enter: ${planText}`) : log.slice(0, 6).join('\n') + (log.length > 6 ? `\n… ${log.length - 6} more` : '')}
          </Typography>
        )}
        {help && (
          <Box sx={{ mt: 0.5, p: 0.75, border: '1px solid rgba(255,255,255,.2)', borderRadius: 1, fontSize: 12, whiteSpace: 'pre-wrap', position: 'relative' }}>
            {HELP}
            <Box sx={{ mt: 0.5, display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
              <Btn small onClick={closeHelp}>Got it – hide</Btn>
              <Link href={`/moderator/agent/markup?game=${encodeURIComponent(game)}`} target="_blank" rel="noopener" sx={{ fontSize: 12 }}>Whole game – fix by commands</Link>
              <Link href={`/game/${m?.card ?? m?.game ?? game}`} target="_blank" rel="noopener" sx={{ fontSize: 12 }}>Game page</Link>
              {!focus && <Btn small on={big} onClick={flipBig}>{big ? `Large: ${SHEET_BIG} on a sheet` : `Large (${SHEET_BIG} on a sheet)`}</Btn>}
            </Box>
          </Box>
        )}
      </Box>
      {more && m && (
        <Box sx={{ my: 1, p: 0.75, border: `1px solid ${WARN}`, borderRadius: 1 }}>
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 0.5 }}>
            <Typography sx={{ fontWeight: 700, fontSize: 13, flex: 1, minWidth: 0 }}>Page p{more.op.page} around “{more.was?.n || more.op.card}”: the neighbours and the section's rules</Typography>
            <Btn small onClick={() => setMore(null)}>Close</Btn>
          </Box>
          {(() => {
            const pg = m.pages[more.op.page];
            // a group: its heading or first card; a game-wide edit (a starting budget): the top of the page, the intro
            const b = boxOf(more.op) ?? more.was?.b ?? more.wasG?.b ?? more.wasG?.members?.find((x) => x.b)?.b ?? Object.values(more.refs ?? {}).find((x) => x.b)?.b
              ?? (!more.op.card && pg ? [0, 0, pg.w, 1] as Px : null);
            if (!b || !pg) return <Typography sx={{ color: DIM }}>No place on the page.</Typography>;
            const col: Px = [0, Math.max(0, b[1] - 1200), pg.w, Math.min(pg.h, b[3] + 1200)];
            // opened at the card, not at the top of the cut (the cut is 1200 px of page above and below it)
            const at = (el: HTMLDivElement | null) => {
              if (!el || el.dataset.at === more.id) return;
              el.dataset.at = more.id;
              requestAnimationFrame(() => { el.scrollTop = ((b[1] - col[1]) / Math.max(1, col[3] - col[1])) * el.scrollHeight - el.clientHeight / 3; });
            };
            return <Box ref={at} sx={{ maxHeight: '75vh', overflowY: 'auto', '& img': blur ? { filter: 'blur(10px)' } : {} }}><PageCut m={m} page={more.op.page} b={col} maxW={focus ? 580 : 1000} maxH={4000} pad={0} mark={boxOf(more.op) ?? more.was?.b} ghost={boxOf(more.op) && more.was ? more.was.b : null} color={WARN} /></Box>;
          })()}
        </Box>
      )}
      {rows === null ? <Typography sx={{ color: DIM, mt: 1 }}>Loading the edits…</Typography> : !sheet.length ? (
        <Typography sx={{ color: OK, mt: 1 }}>{toVote ? `Nothing left to decide here; ${toVote} skipped wait for the players' vote. ` : 'No waiting edits left in this game. '}Now check the whole game for the same mistakes: “?” → Whole game.</Typography>
      ) : (
        <Box sx={{ display: 'grid', gridTemplateColumns: focus ? '1fr' : `repeat(${big ? 1 : 2}, minmax(0, 1fr))`, gap: 0.75, mt: 0.5 }}>
          {view.map((b) => {
            const r = b.vers[0].r;
            const box = r.was?.b ?? b.vers.map((v) => boxOf(v.r.op)).find(Boolean) ?? null;
            return <CardBlock key={b.key} b={b} m={m} big={big} focus={focus} rows={left} onMore={() => setMore(r)} text={textIn(texts[r.op.page], box)} blur={blur} />;
          })}
        </Box>
      )}
    </Box>
  );
}
