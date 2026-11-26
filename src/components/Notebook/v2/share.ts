// A build as text and back: what "Copy as text" gives for Reddit / Discord, what a posted comment carries and what
// "Load" / "Paste a build" turn into a build again (spec notebook-build-format.md §7: parse(render(build)) == build).
//
//   Necromancer                         ← the build's name (a comment) / "Game – Build 1" (a copy)
//   Start: Points 100 (p) · Mana 3 (m)
//
//   ## Perks
//   Telepathy -40p -1m for the lore
//   Agility ×3 -30p (-10p×3)
//   ## Page 7                           ← entries with no section, grouped by the page they were made on
//   (p.7) +3p                           ← an unnamed entry from the bar
//   Adjustments +20p
//
//   Total: Points 105 · Mana 2
//
// A comment keeps the text readable as it is (notifications, e-mails, anyone without our card) inside a fenced
// ```cyoa-notebook block; CommentBody renders the card from it. Hand-written builds from threads read the same way:
// unknown units become currencies, a "Total:" line restores the starts.

import { Cost, Cur, isCardLine, nameForUnit, parseLine, parseMd, round2 } from './format';
import { addRun, buildBody, derive, NbData, NewEv, PALETTE, Pos, State } from './store';
import { POST_FENCE, splitPost } from './postFence';

export { POST_FENCE, splitPost };
export const POST_MAX = 30000; // comments.content max length (schema); over it the server answers an opaque error

const LINK = /^(?:https?:\/\/)?(?:www\.)?[\w-]+(?:\.[\w-]+)+\/\S*$/i;
const START = /^start\s*:\s*(.*)$/i;
const TOTAL = /^total\s*:\s*(.*)$/i;
const PAGE = /^##\s*page\s+(\d{1,4})(?:\s*\(\s*\d+\s*\/\s*\d+\s*\))?\s*$/i;
const ADJ = /^adjustments\s+(.+)$/i;
const ROLL = /^(?:🎲\s*)?(\d{0,2}d\d{1,4}(?:[+-]\d{1,4})?)\s*=\s*(-?\d+)(?:\s*\(([\d+\s]+)\))?(?:\s*([+−-])\s*(\d{1,4}))?\s*$/i;
const UNNAMED = /^\((?:p\.(\d{1,4})|unnamed)\)$/i;
const PRICEY = /(^|\s)[+\-−=]?\d/;

// ---------------------------------------------------------------- out

// the post: the name, then the build with where each line was made ("[p.3 42%]", hidden by the card); notes if asked
export function postText(st: State, rolls = false, notes = false, md = false): string {
  return [st.run.name, ...buildBody(st, rolls, { tags: true, notes, md })].join('\n').replace(/\n{3,}/g, '\n\n').replace(/```/g, "'''");
}
// for people (a copy for Reddit, "As text"): the same text without the place tags
const TAG = /\s*\[p\.(\d{1,4})(?:\s+(\d{1,3})%)?(?:\s+x(\d{1,3}))?\]\s*$/i;
export const stripTags = (text: string) => text.split('\n').map((l) => l.replace(TAG, '')).join('\n');
export function encodePost(text: string, message = ''): string {
  const m = message.trim();
  return `\`\`\`${POST_FENCE}\n${text}\n\`\`\`${m ? `\n\n${m}` : ''}`;
}
// ---------------------------------------------------------------- in

// mdLine: a text with "[Card]" lines is the marked format (cards in brackets, the rest the player's text). On by
// default – also where no notebook is mounted (a comment card elsewhere); the lab's "as now" switches it off
let mdRead = true;
export const setMdRead = (on: boolean) => { mdRead = on; };

export interface ParsedBuild { title: string; curs: Cur[]; evs: NewEv[]; takes: number }

interface StartCur { name: string; v: number; short?: string }
function curList(s: string): StartCur[] {
  const out: StartCur[] = [];
  for (const part of s.split(/\s*[·;|]\s*|,\s+(?=\D)/)) {
    const m = /^(.+?)\s+([+\-−]?\d+(?:[.,]\d+)?)\s*(?:\(([^()\s]{1,12})\))?$/.exec(part.trim());
    if (m) out.push({ name: m[1].trim().slice(0, 30), v: Number(m[2].replace('−', '-').replace(',', '.')), short: m[3]?.toLowerCase() });
  }
  return out;
}

// titled: the first line is the name for sure (a comment); else a first line without prices, followed by an empty
// line / a link / "Start:", is the header of a pasted copy
export function parseBuildText(text: string, opts: { titled?: boolean; game?: string } = {}): ParsedBuild {
  const rows = text.replace(/\r/g, '').split('\n').map((r) => r.trim());
  while (rows.length && !rows[0]) rows.shift();
  let title = '';
  let i = 0;
  const startAt = rows.findIndex((r) => START.test(r));
  if (opts.titled) { title = rows[0] ?? ''; i = 1; }
  else if (startAt > 0) { title = rows.slice(0, startAt).find((r) => r && !LINK.test(r)) ?? ''; i = startAt; }
  else if (rows[0] && !/^(##|!|start:|total:)/i.test(rows[0]) && !LINK.test(rows[0]) && !PRICEY.test(rows[0])
    && (rows.length === 1 || !rows[1] || LINK.test(rows[1]) || START.test(rows[1]))) { title = rows[0]; i = 1; }
  if (opts.game && title.toLowerCase().startsWith(`${opts.game.toLowerCase()} – `)) title = title.slice(opts.game.length + 3);
  title = title.slice(0, 60);

  const curs: Cur[] = [];
  const addCur = (name: string, start: number, short?: string): Cur => {
    const c: Cur = { id: `c${curs.length}`, name, short: short ? [short] : [], start, color: PALETTE[curs.length % PALETTE.length] };
    curs.push(c);
    return c;
  };
  const bal = new Map<string, number>();
  const evs: NewEv[] = [];
  // mdLine: a text with "[Card]" lines – every other plain line is the player's text: a paragraph = one note, lines
  // right under a card = the rest of its comment ("> " quotes from the first lab round read the same)
  const md = mdRead && rows.some((r) => isCardLine(r));
  let glue: { memo: (s: string) => void } | null = null; // the entry a "> " line right under it continues
  let quote: { ev: { text: string } } | null = null;      // the note "> " lines are filling
  let totals: StartCur[] | null = null;
  let sec: string | null = null;
  let page: number | null = null;
  let takes = 0;

  for (; i < rows.length; i++) {
    let line = rows[i];
    if (!line) { glue = null; quote = null; continue; }
    if (LINK.test(line)) continue;
    // "[p.3 42%]" at the end: where the line was made (a post carries it, a copy for people does not)
    let tag: Pos | null = null;
    const tm = TAG.exec(line);
    if (tm && !line.startsWith('##')) { tag = { page: Math.max(0, Number(tm[1]) - 1), y: Math.min(100, Number(tm[2] ?? 0)) / 100, ...(tm[3] ? { x: Math.min(100, Number(tm[3])) / 100 } : {}) }; line = line.slice(0, tm.index).trim(); }
    if (md) {
      const placeAt = (e: NewEv) => { if (tag) (e as { pos?: Pos }).pos = tag; };
      const cmd = /^(##|start\s*:|total\s*:|adjustments\s)/i.test(line) || ROLL.test(line) || /^[+\-−=]\d[\d.,]*\s*[a-z]*$/i.test(line);
      if (!isCardLine(line) && !cmd) {
        const txt = line.replace(/^>\s?/, '').replace(/^!\s*/, '');
        if (glue) { glue.memo(txt); if (tag) evs.slice(-1).forEach(placeAt); continue; }
        if (quote) { quote.ev.text = `${quote.ev.text}\n${txt}`.slice(0, 4000); if (tag) placeAt(quote.ev as unknown as NewEv); continue; }
        const ev = { k: 'note' as const, text: txt, ...(sec ? { sec } : {}), ...(tag ? { pos: tag } : page != null ? { pos: { page, y: 0 } } : {}) };
        evs.push(ev); quote = { ev }; continue;
      }
      quote = null; glue = null;
    }
    const st = START.exec(line);
    if (st) { for (const c of curList(st[1])) if (!curs.some((x) => x.name.toLowerCase() === c.name.toLowerCase())) bal.set(addCur(c.name, c.v, c.short).id, c.v); continue; }
    const tot = TOTAL.exec(line);
    if (tot) { totals = curList(tot[1]); continue; }
    const pg = PAGE.exec(line);
    if (pg) { page = Math.max(0, Number(pg[1]) - 1); sec = null; continue; }
    const rl = ROLL.exec(line);
    if (rl) {
      const total = Number(rl[2]);
      const parts = rl[3] ? rl[3].split('+').map((x) => Number(x.trim())).filter(Number.isFinite) : [total];
      const mod = rl[4] ? (rl[4] === '+' ? 1 : -1) * Number(rl[5]) : 0;
      const at = tag ?? (page != null ? { page, y: 0 } : null);
      evs.push({ k: 'roll', f: rl[1].toLowerCase(), parts, mod, total, ...(at ? { pos: at } : {}) });
      continue;
    }
    const adj = ADJ.exec(line);
    const body = adj ? adj[1] : line;
    const parse = (b: string) => (md && isCardLine(b) ? parseMd(b, curs, { long: true }) : parseLine(b, curs, { long: true }));
    let p = parse(body);
    // a unit nobody declared: a currency of its own (a hand-written build); "p" fitting two: the first
    for (let guard = 0; p.issues.length && guard < 4; guard++) {
      const is = p.issues[0];
      if (is.k === 'unknown' && is.unit !== '=' && /^[a-z$][\w$']*$/i.test(is.unit)) {
        const c = addCur(nameForUnit(is.unit), 0, is.unit.toLowerCase());
        bal.set(c.id, 0);
      } else if (is.k === 'ambiguous') {
        const c = curs.find((x) => x.id === is.choices[0]);
        if (c) c.short = [...c.short, is.unit.toLowerCase()];
      } else break;
      p = parse(body);
    }
    const it = p.intent;
    const spend = (cs: Cost[]) => cs.forEach((c) => bal.set(c.cur, round2((bal.get(c.cur) ?? 0) + c.delta)));
    if (adj) {
      const cs = it.k === 'pick' ? it.costs : it.k === 'adj' && it.set == null ? [{ cur: it.cur, delta: it.delta }] : [];
      for (const c of cs) evs.push({ k: 'adj', cur: c.cur, delta: c.delta });
      spend(cs);
      continue;
    }
    if (it.k === 'sec') { evs.push({ k: 'sec', name: it.name, ...(it.min != null ? { min: it.min } : {}), ...(it.max != null ? { max: it.max } : {}) }); sec = it.name; page = null; continue; }
    const where = tag ?? (page != null ? { page, y: 0 } : null);
    if (it.k === 'note') { evs.push({ k: 'note', text: it.text.slice(0, 2000), ...(sec ? { sec } : {}), ...(where ? { pos: where } : {}) }); continue; }
    if (it.k === 'roll') { if (it.total != null) evs.push({ k: 'roll', f: it.f, parts: [it.total], mod: 0, total: it.total, ...(where ? { pos: where } : {}) }); continue; }
    if (it.k === 'adj') {
      const delta = it.set != null ? round2(it.set - (bal.get(it.cur) ?? 0)) : it.delta;
      evs.push({ k: 'adj', cur: it.cur, delta });
      spend([{ cur: it.cur, delta }]);
      continue;
    }
    if (it.k !== 'pick') continue;
    const un = UNNAMED.exec(it.label);
    const onPage = un?.[1] ? Math.max(0, Number(un[1]) - 1) : page;
    const at: Pos | null = tag ?? (onPage != null ? { page: onPage, y: 0 } : null);
    const n = Math.max(1, it.times);
    const per = it.costs.map((c) => ({ cur: c.cur, delta: round2(c.delta / n) }));
    const mine: { memo?: string }[] = [];
    for (let k = 0; k < n; k++) {
      const ev = { k: 'pick' as const, label: un ? '' : it.label, costs: per, src: 'import' as const, ...(sec ? { sec } : {}), ...(it.memo ? { memo: it.memo } : {}), ...(at ? { pos: at } : {}) };
      evs.push(ev); mine.push(ev);
    }
    if (md) glue = { memo: (s) => mine.forEach((e) => { e.memo = e.memo ? `${e.memo}\n${s}` : s; }) };
    spend(it.costs);
    takes += n;
  }
  // no "Start:" (a hand-written build): the starts come back from "Total:" minus what the lines changed
  if (startAt < 0 && totals) {
    for (const t of totals) {
      const c = curs.find((x) => x.name.toLowerCase() === t.name.toLowerCase()) ?? addCur(t.name, 0);
      c.start = round2(t.v - (bal.get(c.id) ?? 0));
    }
  }
  const curEvs: NewEv[] = curs.map((c) => ({ k: 'cur', cur: c.id, name: c.name, short: c.short, start: c.start, color: c.color }));
  return { title, curs, evs: [...curEvs, ...evs], takes };
}

// the build a text describes, derived without touching the notebook (the comment card)
export function stateOf(p: ParsedBuild, name: string): State | null {
  const d: NbData = {
    v: 1, runs: [{ id: 'view', game: 'view', name, created: 0 }], active: {}, view: 'build',
    events: p.evs.map((e, i) => ({ ...e, id: `v${i}`, run: 'view', at: i, v: 2 })),
  };
  return derive(d, 'view', { memos: true });
}

// "Load" / "Paste": a new build of the game, open at once. The currencies get fresh ids (a second load of the same
// comment is a second build, not a merge into the first).
export function importBuild(game: string, text: string, meta: { from: 'post' | 'text'; by?: string; name?: string; titled?: boolean; gameTitle?: string }): string | null {
  const p = parseBuildText(text, { titled: meta.titled, game: meta.gameTitle });
  if (!p.evs.length) return null;
  const ids = new Map(p.curs.map((c) => [c.id, `${c.id}${Math.random().toString(36).slice(2, 7)}`]));
  const re = (id: string) => ids.get(id) ?? id;
  const evs = p.evs.map((e): NewEv => {
    if (e.k === 'cur') return { ...e, cur: re(e.cur) };
    if (e.k === 'pick') return { ...e, costs: e.costs.map((c) => ({ ...c, cur: re(c.cur) })) };
    if (e.k === 'adj') return { ...e, cur: re(e.cur) };
    return e;
  });
  const generic = !p.title || /^build\s*\d*$/i.test(p.title);
  const name = meta.name || (generic && meta.by ? `${meta.by}'s build` : p.title || 'Pasted build');
  return addRun(game, { name, from: meta.from, imp: Date.now(), ...(meta.by ? { by: meta.by } : {}) }, evs, true);
}
