// Sandbox backend for the UI lab (/translate-lab). The real project is read once from the site (GET
// only); every write stays in this tab's memory. While the lab is mounted each trApi method is
// replaced: a method without a sandbox version throws instead of reaching the site, and fetch()
// refuses non-GET calls to /api/tr and /api/worker as a second guard.

import {
  ApiError, CheckMark, Comment, CoordDigest, CoordItem, CoordNote, Edit, SuggestionItem, GlossaryEntry, ImageFix, ImportJob, ProjectMeta, ProjectState, Role, SourceFile, UnitStat,
  WallItem, trApi,
} from '../api';
import { isLeftover, plain } from '../text';
import { renderCredits } from '../creditsRender';

export const LAB_USER_ID = 'lab-user';
export const LAB_USER_NAME = 'you (lab)';
const DEMO = 'lab-demo';

type Api = typeof trApi;

interface Store {
  meta: ProjectMeta;
  real: ProjectState;
  source: SourceFile;
  base: Record<string, string>;
  overrides: Record<string, string>;
  edits: Edit[];
  comments: Comment[];
  glossary: GlossaryEntry[];
  mySeen: Set<string>;
  mySigned: string;
  imageFixes: Record<string, ImageFix>;
  keep: Record<string, { by: string; at: string }>;
}

let role: Role = 'member';
export function setLabRole(r: Role) { role = r; }
// Example rows for empty screens; off on the coordinator page, which must show only the real decisions
let demos = true;
export function setLabDemos(on: boolean) { demos = on; }

const stores = new Map<string, Promise<Store>>();
const images = new Map<string, Blob>();
let seq = 0;
const stamp = (msAgo = 0) => new Date(Date.now() - msAgo).toISOString().replace('T', ' ');
const newId = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
const canModerate = () => role === 'trusted' || role === 'coordinator';
const canWrite = (m: ProjectMeta) => (role === 'guest' || role === '' ? false : canModerate() ? m.status !== 'archived' : m.status === 'active' || m.status === 'published');

// Lab relSim: the first projects look released (status published + release info like tr_release.go).
let simRelease = false;
export function setLabRelease(on: boolean) { simRelease = on; }
const SIM_RELEASED = 3;
function nextMonday(): string {
  const d = new Date();
  d.setUTCHours(6, 0, 0, 0);
  do d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() !== 1);
  return d.toISOString().replace('T', ' ');
}
function released(m: ProjectMeta, i: number, accepted = 0): ProjectMeta {
  if (!simRelease || i >= SIM_RELEASED || (m.status !== 'active' && m.status !== 'published')) return m;
  return {
    ...m, status: 'published',
    release: m.kind === 'static' ? { kind: 'static', live: true } : {
      kind: 'icc', at: stamp(5 * 86400e3), url: m.play_url, version: 2, pending: i === 1 ? 0 : 4 + accepted, next: nextMonday(),
    },
  };
}
const simIndex = new Map<string, number>();
// Lab weekly check: marks of applied edits and recommendations for waiting ones (examples, in memory)
const checkMarks = new Map<string, { v: CheckMark; note: string; by: string }>();
const recs = new Map<string, { rec: 'accept' | 'reject' | 'discuss'; note: string; at: string } | null>();
const DEMO_MARKS: { v: CheckMark; note: string }[] = [
  { v: '', note: '' },
  { v: 'hold', note: 'Lab example: a livelier word, but the line changed twice this week – a human should settle it.' },
  { v: 'revert', note: 'Lab example: the new text is not in the original – looks like a joke.' },
  { v: 'ok', note: 'Lab example: matches the original and the glossary.' },
];
const DEMO_RECS = [
  { rec: 'accept' as const, note: 'Lab example: fixes a real mistranslation and breaks nothing.' },
  { rec: 'discuss' as const, note: 'Lab example: both read fine – a matter of taste.' },
  { rec: 'reject' as const, note: 'Lab example: changes the meaning of the original.' },
];

const cur = (s: Store, u: string) => s.overrides[u] ?? s.base[u] ?? '';

// Hosted games refuse frames from anything but cyoa.cafe (CSP frame-ancestors): on the dev server the
// lab frames them through scripts/tr-lab-game-proxy.mjs (http://<sub>.localhost:8093, GET only). Opened
// from another device by an IP (the phone over WireGuard), *.localhost would be that device itself: the
// proxy listens on the same IP and takes the subdomain once from /__sub/<sub>/.
const GAME_PROXY_PORT = 8093;
function framedUrl(u: string): string {
  const h = window.location.hostname;
  if (/^(localhost|127\.0\.0\.1)$/.test(h)) return u.replace(/^https:\/\/([a-z0-9-]+)\.cyoa\.cafe/i, `http://$1.localhost:${GAME_PROXY_PORT}`);
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) return u.replace(/^https:\/\/([a-z0-9-]+)\.cyoa\.cafe/i, `http://${h}:${GAME_PROXY_PORT}/__sub/$1`);
  return u;
}

function edit(p: Partial<Edit> & { u: string; text: string }): Edit {
  const e: Edit = {
    type: 'edit', id: newId('e'), reason: '', author: LAB_USER_NAME, author_id: LAB_USER_ID, status: 'open', source: 'human',
    pack: '', up: 0, down: 0, my: 0, score: 0, decided_by: '', decided_at: '', prev: '', created: stamp(), updated: stamp(), ...p,
  };
  e.score = e.up - e.down;
  return e;
}

function comment(p: Partial<Comment> & { text: string }): Comment {
  return {
    type: 'comment', id: newId('c'), u: '', edit: '', kind: 'comment', author: LAB_USER_NAME, author_id: LAB_USER_ID,
    resolved: false, created: stamp(), updated: stamp(), ...p,
  };
}

// A visible but harmless change, so demo suggestions show a diff.
function tweak(t: string): string {
  return /\.(\s|$)/.test(t) ? t.replace(/\.(\s|$)/, '!$1') : `${t}!`;
}

// Examples for empty screens: glossary, a wish, a discussion, a disputed line, an LLM pack.
function addDemo(s: Store) {
  const units = s.source.units;
  const told = units.filter((u) => u.src.length > 30 && cur(s, u.u));
  const titles = units.filter((u) => u.f === 'title' && cur(s, u.u) && plain(u.src).length < 40);
  if (!s.glossary.length) {
    const pts = units.filter((u) => u.f === 'name' && u.u.startsWith('p.') && cur(s, u.u)).slice(0, 2);
    for (const u of [...pts, ...titles.slice(0, 3)]) {
      s.glossary.push({
        id: newId('g'), kind: u.u.startsWith('p.') ? 'point' : 'term', src: plain(u.src), dst: plain(cur(s, u.u)),
        wrong: '', note: 'lab example', author: DEMO, author_id: DEMO,
      });
    }
  }
  const min = 60000;
  const at = (n: number) => told[Math.min(told.length - 1, n)];
  if (told.length > 12) {
    const d = at(5);
    const first = edit({ u: d.u, text: tweak(cur(s, d.u)), reason: 'Lab example: reads more naturally', author: DEMO, author_id: DEMO, up: 1, down: 1, created: stamp(50 * min) });
    s.edits.push(
      first,
      edit({ u: d.u, text: `${cur(s, d.u)} …`, reason: 'Lab example: a competing version', author: 'lab-demo-2', author_id: 'lab-demo-2', up: 1, created: stamp(40 * min) }),
    );
    const pack = 'lab-1';
    for (const n of [8, 9, 10]) {
      const u = at(n);
      s.edits.push(edit({ u: u.u, text: tweak(cur(s, u.u)), reason: 'Lab example: batch from the wish “more energetic tone”', author: '', author_id: '', source: 'pack', pack, created: stamp(30 * min) }));
    }
    const wish = comment({ kind: 'wish', text: 'Lab example: the heroine should speak casually everywhere, not formally.', author: DEMO, author_id: DEMO, up: 2, down: 1, my: 0, created: stamp(90 * min) });
    s.comments.push(
      wish,
      // wishes in every state and a reply under one
      comment({ reply_to: wish.id, text: 'Lab example: only in her inner thoughts, please – she stays polite with strangers.', author: 'lab-demo-2', author_id: 'lab-demo-2', created: stamp(60 * min) }),
      comment({ kind: 'wish', text: 'Lab example: “Star Guardian” instead of “Star Protector” everywhere.', status: 'accepted', up: 1, down: 0, my: 0, author: 'lab-demo-2', author_id: 'lab-demo-2', created: stamp(120 * min) }),
      comment({ kind: 'wish', text: 'Lab example: a more energetic tone in the battle scenes.', status: 'done', pack: 'lab-1', resolved: true, up: 3, down: 0, my: 0, author: 'lab-demo-2', author_id: 'lab-demo-2', created: stamp(180 * min) }),
      comment({ kind: 'wish', text: 'Lab example: call every character by the English meaning of their name.', status: 'declined', note: 'Names stay as in the original – they are in the glossary.', resolved: true, up: 0, down: 2, my: 0, author: DEMO, author_id: DEMO, created: stamp(240 * min) }),
      comment({ u: at(2).u, text: 'Lab example: is this a pun in the original? The translation lost it.', author: DEMO, author_id: DEMO, created: stamp(70 * min) }),
      comment({ u: at(3).u, kind: 'image_text', text: 'There is untranslated text in a picture here.', author: 'lab-demo-2', author_id: 'lab-demo-2', created: stamp(20 * min) }),
      // a reply under a suggestion (threads) and a quick-fix line that matched nothing
      comment({ u: d.u, edit: first.id, text: 'Lab example: I voted down – the original is vague on purpose, keep it vague.', author: 'lab-demo-2', author_id: 'lab-demo-2', created: stamp(45 * min) }),
      comment({ u: d.u, edit: first.id, text: 'Lab example: fair, but then at least fix the tense.', author: DEMO, author_id: DEMO, created: stamp(10 * min) }),
      comment({ kind: 'unmatched', text: 'The dragon eated the knight \\\\ The dragon ate the knight \\\\ past tense', author: DEMO, author_id: DEMO, created: stamp(100 * min) }),
    );
  }
}

async function seed(orig: Api, key: string): Promise<Store> {
  const real = await orig.project(key);
  const [source, base] = await Promise.all([
    orig.file<SourceFile>(key, real.project.source_file),
    real.project.base_file ? orig.file<Record<string, string>>(key, real.project.base_file) : Promise.resolve({} as Record<string, string>),
  ]);
  const items: WallItem[] = [];
  let before = '';
  for (let i = 0; i < 10; i++) {
    const r = await orig.wall(key, before ? { before } : {});
    items.push(...r.items);
    if (!r.more || !r.items.length) break;
    before = r.items[r.items.length - 1].created;
  }
  const s: Store = {
    meta: { ...real.project }, real, source, base, overrides: { ...real.overrides },
    edits: items.filter((i): i is Edit & { type: 'edit' } => i.type === 'edit'),
    comments: items.filter((i): i is Comment & { type: 'comment' } => i.type === 'comment'),
    glossary: [...real.glossary], mySeen: new Set(real.my_seen), mySigned: real.my_signed,
    imageFixes: { ...(real.image_fixes ?? {}) },
    keep: { ...(real.keep ?? {}) },
  };
  if (demos) addDemo(s);
  return s;
}

function state(s: Store): ProjectState {
  const units: Record<string, UnitStat> = {};
  const st = (u: string) => (units[u] ??= {});
  const realMine = new Set(s.real.my_seen);
  for (const [u, v] of Object.entries(s.real.units)) if (v.seen) st(u).seen = v.seen;
  for (const u of s.mySeen) if (!realMine.has(u)) st(u).seen = (st(u).seen ?? 0) + 1;
  for (const e of s.edits) {
    if (e.status !== 'open') continue;
    const x = st(e.u);
    x.open = (x.open ?? 0) + 1;
    if (e.down > 0 || x.open > 1) x.disputed = true;
  }
  for (const c of s.comments) if (c.u) st(c.u).comments = (st(c.u).comments ?? 0) + 1;
  const { src_lang: sl, dst_lang: dl } = s.meta;
  let edited = 0, leftover = 0, seen1 = 0, seen2 = 0, disputed = 0;
  for (const u of s.source.units) {
    if (u.u in s.overrides) edited++;
    if (!s.keep[u.u] && s.overrides[u.u] !== u.src && isLeftover(sl, dl, u.src, cur(s, u.u))) leftover++;
    const n = units[u.u]?.seen ?? 0;
    if (n >= 1) seen1++;
    if (n >= 2) seen2++;
    if (units[u.u]?.disputed) disputed++;
  }
  const signoffs = s.real.progress.signoffs.slice();
  if (s.mySigned && !s.real.my_signed) signoffs.push({ user: LAB_USER_NAME, at: s.mySigned });
  if (!s.mySigned && s.real.my_signed) signoffs.pop();
  const need = s.real.progress.need_signoffs;
  const open = s.edits.filter((e) => e.status === 'open').length;
  // like the server: a sign-off needs 95% of the lines anyone has read
  const signNeed = Math.ceil(0.95 * s.source.units.filter((u) => units[u.u]?.seen).length);
  const meta = released(s.meta, simIndex.get(s.meta.key) ?? 99, s.edits.filter((e) => e.status === 'accepted').length);
  return {
    ...s.real,
    project: { ...meta, play_url: framedUrl(meta.play_url) },
    release: meta.release ?? null,
    role,
    can_write: canWrite(meta),
    progress: {
      total: s.source.units.length, edited, leftover, open, disputed, seen1, seen2,
      readers: s.real.progress.readers + (s.mySeen.size && !realMine.size ? 1 : 0),
      signoffs, need_signoffs: need, sign_need: signNeed, ready: signoffs.length >= need && disputed === 0 && leftover === 0,
    },
    units,
    overrides: { ...s.overrides },
    glossary: s.glossary.slice(),
    my_seen: [...s.mySeen],
    my_signed: s.mySigned,
    now: stamp(),
    image_fixes: { ...s.imageFixes },
    pictures_open: s.comments.filter((c) => !c.resolved && (c.kind === 'minor_image' || c.kind === 'image_text')).length,
    keep: { ...s.keep },
    wish_votes: true, // the sandbox keeps wish votes whatever the site's schema has
  };
}

function accept(s: Store, e: Edit, by: string) {
  for (const o of s.edits) if (o !== e && o.u === e.u && o.status === 'open') o.status = 'superseded';
  e.prev = cur(s, e.u);
  e.status = 'accepted';
  e.decided_by = by;
  e.decided_at = stamp();
  s.overrides[e.u] = e.text;
}

function revert(s: Store, e: Edit) {
  e.status = 'reverted';
  if (e.prev === (s.base[e.u] ?? '')) delete s.overrides[e.u];
  else s.overrides[e.u] = e.prev;
}

// Plain-text replace (tags untouched), like /replace on the server.
function replaceIn(text: string, from: string, to: string, ci: boolean, whole: boolean): [string, number] {
  const esc = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(whole ? `(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])` : esc, `gu${ci ? 'i' : ''}`);
  let n = 0;
  const out = text.split(/(<[^>]*>)/).map((part) => (part.startsWith('<') ? part : part.replace(re, () => { n++; return to; }))).join('');
  return [out, n];
}

let job: ImportJob | null = null;
let jobAt = 0;

// Lab jobs (imports, agent): queued → running → done by the clock, newest first
const lab_jobs: { j: ImportJob; at: number; result: ImportJob['result'] }[] = [];
const cancelled = new Set<string>();
function fakeJob(kind: string, payload: ImportJob['payload'], result: ImportJob['result']): ImportJob {
  const j: ImportJob = { id: newId('job'), kind, status: 'queued', progress: '', error: '', attempts: 0, created: stamp(), finished: '', payload, result: null };
  lab_jobs.unshift({ j, at: Date.now(), result });
  return j;
}
function fakeJobs(kind?: string): ImportJob[] {
  return lab_jobs.filter((x) => !kind || x.j.kind === kind).map(({ j, at, result }) => {
    if (cancelled.has(j.id)) return { ...j, status: 'cancelled' as const };
    const t = Date.now() - at;
    const status = t < 1500 ? 'queued' : t < 6000 ? 'running' : 'done';
    return { ...j, status, progress: status === 'running' ? 'lab: working…' : '', finished: status === 'done' ? stamp() : '', result: status === 'done' ? result : null };
  });
}

export function installLabApi(): () => void {
  const orig = { ...trApi } as Api;
  const store = (key: string) => {
    let p = stores.get(key);
    if (!p) {
      // relSim picks projects by their place in the hub list: know it before the first state
      const order = simIndex.size ? Promise.resolve() : orig.projects().then((r) => r.items.forEach((m, i) => { if (!simIndex.has(m.key)) simIndex.set(m.key, i); })).catch(() => {});
      p = order.then(() => seed(orig, key));
      stores.set(key, p);
      p.catch(() => stores.delete(key));
    }
    return p;
  };
  const byEdit = async (id: string) => {
    for (const p of stores.values()) {
      const s = await p;
      const e = s.edits.find((x) => x.id === id);
      if (e) return { s, e };
    }
    throw new ApiError(404, 'no such suggestion');
  };
  const byComment = async (id: string) => {
    for (const p of stores.values()) {
      const s = await p;
      const c = s.comments.find((x) => x.id === id);
      if (c) return { s, c };
    }
    throw new ApiError(404, 'no such comment');
  };
  const need = (ok: boolean, msg = 'not allowed for this role') => { if (!ok) throw new ApiError(403, msg); };
  const write = async (key: string) => {
    const s = await store(key);
    need(canWrite(released(s.meta, simIndex.get(key) ?? 99)), role === 'guest' ? 'sign in to take part' : 'this project is read-only now');
    return s;
  };

  // /suggestions over every project's sandbox store (loads them all once)
  const suggestions: Api['suggestions'] = async (q = {}) => {
    const r = await orig.projects();
    const metas = r.items.map((m, i) => released(m, i)).filter((m) => m.status === 'active' || m.status === 'published');
    const stores2 = await Promise.all(metas.map((m) => store(m.key).catch(() => null)));
    const kind = q.kind === 'applied' ? 'applied' : 'open';
    const since = stamp(14 * 86400e3);
    const items: SuggestionItem[] = [];
    metas.forEach((m, i) => {
      const s = stores2[i];
      if (!s) return;
      const idx = new Map(s.source.units.map((u) => [u.u, u.src]));
      let n = 0;
      for (const e of s.edits) {
        const it: SuggestionItem = { ...e, project: m.key, src: idx.get(e.u), current: cur(s, e.u) };
        if (kind === 'open' && e.status === 'open') {
          if (!recs.has(e.id)) recs.set(e.id, n < 3 ? { ...DEMO_RECS[n % 3], at: stamp() } : null);
          const rec = recs.get(e.id);
          if (rec && canModerate()) it.rec = rec;
          n++;
          items.push(it);
        } else if (kind === 'applied' && e.status === 'accepted' && (e.decided_at || e.created) > since) {
          if (m.status === 'published' && !e.decided_by) {
            if (!checkMarks.has(e.id)) { const d = DEMO_MARKS[n % DEMO_MARKS.length]; checkMarks.set(e.id, { ...d, by: d.v ? 'check' : '' }); }
            it.check = checkMarks.get(e.id);
          }
          n++;
          items.push(it);
        }
      }
    });
    return {
      kind, items, checked_at: canModerate() ? stamp(2 * 86400e3) : undefined,
      games: metas.map((m) => ({ key: m.key, title: m.title, src_lang: m.src_lang, dst_lang: m.dst_lang, status: m.status, kind: m.kind })),
    };
  };

  // /coord for the moderator page: built from the same sandbox stores + an example report
  const labNotes: CoordNote[] = [];
  const coordDigest = async (): Promise<CoordDigest> => {
    const [open, applied, r] = await Promise.all([suggestions({ kind: 'open' }), suggestions({ kind: 'applied' }), orig.projects()]);
    const titles = Object.fromEntries(open.games.map((g) => [g.key, g.title]));
    const reports: CoordItem[] = [], wishes: CoordItem[] = [];
    for (const g of open.games) {
      const s = await store(g.key).catch(() => null);
      for (const c of s?.comments ?? []) {
        if (c.resolved) continue;
        if (c.kind === 'wish' && !c.status) wishes.push({ ...c, project: g.key } as unknown as CoordItem);
        else if (['image_text', 'layout', 'minor_image', 'unmatched'].includes(c.kind)) reports.push({ ...c, project: g.key } as unknown as CoordItem);
      }
    }
    return {
      now: stamp(), since: stamp(7 * 86400e3), titles, notes: labNotes,
      projects: r.items.map((m) => ({ ...m, desk_url: '' })),
      reports, wishes,
      check: applied.items.filter((x) => x.check && (x.check.v === 'hold' || x.check.v === 'revert')).map((x) => ({ ...x, v: x.check!.v, note: x.check!.note }) as unknown as CoordItem),
      recs: open.items.filter((x) => x.rec).map((x) => ({ ...x, rec: x.rec!.rec, note: x.rec!.note }) as unknown as CoordItem),
    };
  };
  const LAB_REPORT = {
    id: 'rep-lab', at: stamp(86400e3), model: 'lab', items: {},
    title_en: 'Lab example: 2 picture reports, 3 held edits, 5 forgotten suggestions',
    en: '## In short\nLab example report – the real one is written by the agent every Monday.\n\n## What needs a decision\n- **Picture reports** – open the line on the desk, pick a replacement, then *Resolve*.\n- **Held edits** – *Ship it* if the new text is right, *Revert* if not.\n\n## Safe to ignore\n- Suggestions that still collect votes.',
  };

  // credits like tr_credits.go (same creditsText.json): authors of applied human edits + sign-offs
  const creditsSet = new Map<string, { after: string; author: string; author_url: string }>();
  const creditsOf = async (key: string) => {
    const s = await store(key);
    const count = new Map<string, number>();
    for (const e of s.edits) if (e.status === 'accepted' && e.author && (e.source === 'human' || e.source === 'quick')) count.set(e.author, (count.get(e.author) ?? 0) + 1);
    const signed = new Set(state(s).progress.signoffs.map((x) => String(x.user)));
    const people = [...new Set([...count.keys(), ...signed])].map((user) => ({ user, applied: count.get(user) ?? 0, signed: signed.has(user) }))
      .sort((a, b) => b.applied - a.applied || a.user.localeCompare(b.user));
    // like the server: coordinators lead (the lab knows only the site's one by name)
    people.unshift({ user: "Dragon's Whore", applied: 0, signed: false });
    const set = creditsSet.get(key) ?? { after: '', author: '', author_url: '' };
    const r = renderCredits(s.meta.dst_lang, set.author, set.author ? set.author_url : '', people.map((x) => x.user), `https://cyoa.cafe/translate/${key}`);
    return { id: 'cafe-tr-credits', ...r, after: set.after, author: set.author, author_set: set.author, author_url: set.author_url, announced: '', people };
  };

  const lab: Partial<Api> = {
    credits: creditsOf,
    saveCredits: async (key, set) => {
      need(role === 'coordinator');
      const cur = creditsSet.get(key) ?? { after: '', author: '', author_url: '' };
      creditsSet.set(key, { after: set.after ?? cur.after, author: set.author ?? cur.author, author_url: set.author_url ?? cur.author_url });
      return creditsOf(key);
    },
    suggestions,
    coordDigest,
    coordReport: async () => { need(canModerate()); return { report: LAB_REPORT, notes: labNotes, busy: false }; },
    coordReports: async () => ({ items: [{ id: LAB_REPORT.id, at: LAB_REPORT.at, title_en: LAB_REPORT.title_en }], busy: false }),
    coordNote: async (text) => { need(canModerate()); const n = { id: newId('n'), author: LAB_USER_NAME, text, at: stamp() }; labNotes.push(n); return n; },
    coordRunReport: async () => { need(canModerate()); throw new ApiError(409, 'lab: the agent does not run in the lab – your note is kept in this tab'); },
    check: async (id, v, note = '') => {
      need(canModerate());
      const { s, e } = await byEdit(id);
      if (v === 'revert') { need(e.status === 'accepted', 'only applied edits can be reverted'); revert(s, e); }
      const mark = { v: (v === 'revert' ? 'reverted' : 'ok') as CheckMark, note, by: LAB_USER_NAME };
      checkMarks.set(id, mark);
      return { v: mark.v };
    },
    checkDismiss: async (id) => { need(canModerate()); recs.set(id, null); return { ok: true }; },
    runCheck: async () => { need(role === 'coordinator'); return { games: 0 }; },
    me: async () => ({ role, votes_to_accept: 3, signoffs_to_ready: 3 }),
    projects: async () => {
      const r = await orig.projects();
      r.items.forEach((m, i) => { if (!simIndex.has(m.key)) simIndex.set(m.key, i); });
      const items = await Promise.all(r.items.map(async (m, i) => {
        const p = stores.get(m.key);
        if (!p) return released(m, i);
        const s = await p;
        return released({ ...m, ...s.meta, progress: state(s).progress }, i);
      }));
      return { items };
    },
    project: async (key) => state(await store(key)),
    file: orig.file,
    leaderboard: orig.leaderboard,
    feed: async () => ({ now: stamp(), edits: [], comments: [], overrides: {}, more: false }),
    wall: async (key, q = {}) => {
      const s = await store(key);
      const lim = q.u ? 300 : 60;
      const ok = (x: { u: string; created: string }) => (!q.u || x.u === q.u) && (!q.before || x.created < q.before);
      const items: WallItem[] = [];
      // like the server: open = suggestions waiting for votes, problems = every report kind
      const kindOk = (k: string) => !q.kind || (q.kind === 'problems' ? k !== 'comment' && k !== 'wish' : k === q.kind);
      if (!q.kind || q.kind === 'edits' || q.kind === 'open') items.push(...s.edits.filter((e) => ok(e) && (q.kind !== 'open' || e.status === 'open')).map((e) => ({ ...e, type: 'edit' as const })));
      if (q.kind !== 'edits' && q.kind !== 'open') items.push(...s.comments.filter((c) => ok(c) && kindOk(c.kind)).map((c) => ({ ...c, type: 'comment' as const })));
      items.sort((a, b) => (a.created < b.created ? 1 : -1));
      return { items: items.slice(0, lim), more: items.length > lim };
    },
    suggest: async (key, list, opts = {}) => {
      const s = await write(key);
      need(!opts.apply || canModerate());
      const out: Edit[] = [];
      const skipped: { u: string; why: string }[] = [];
      for (const it of list) {
        if (!s.source.units.some((u) => u.u === it.u)) { skipped.push({ u: it.u, why: 'no such line' }); continue; }
        const src = s.source.units.find((u) => u.u === it.u)?.src;
        if (it.text === cur(s, it.u) && (it.text !== src || it.u in s.overrides)) { skipped.push({ u: it.u, why: 'Same as the current text' }); continue; }
        for (const o of s.edits) if (o.u === it.u && o.author_id === LAB_USER_ID && o.status === 'open') o.status = 'superseded';
        const e = edit({ u: it.u, text: it.text, reason: it.reason ?? '', source: (opts.source as Edit['source']) || 'human' });
        s.edits.push(e);
        if (opts.apply) accept(s, e, LAB_USER_NAME);
        out.push(e);
      }
      return { items: out, skipped };
    },
    vote: async (id, v) => {
      const { s, e } = await byEdit(id);
      need(canWrite(s.meta) && e.author_id !== LAB_USER_ID && e.status === 'open');
      if (e.my === 1) e.up--; else if (e.my === -1) e.down--;
      e.my = v;
      if (v === 1) e.up++; else if (v === -1) e.down++;
      e.score = e.up - e.down;
      if (e.score >= 3) accept(s, e, '');
      return e;
    },
    editAction: async (id, action) => {
      const { s, e } = await byEdit(id);
      need(canModerate() || (action === 'reject' && e.author_id === LAB_USER_ID));
      if (action === 'apply') accept(s, e, LAB_USER_NAME);
      else if (action === 'reject') { e.status = 'rejected'; e.decided_by = LAB_USER_NAME; e.decided_at = stamp(); }
      else revert(s, e);
      return { edit: e, current: cur(s, e.u) };
    },
    packAction: async (key, pack, action) => {
      const s = await write(key);
      need(canModerate());
      let done = 0;
      for (const e of s.edits.filter((x) => x.pack === pack)) {
        if (action === 'apply' && e.status === 'open') { accept(s, e, LAB_USER_NAME); done++; }
        if (action === 'reject' && e.status === 'open') { e.status = 'rejected'; done++; }
        if (action === 'revert' && e.status === 'accepted') { revert(s, e); done++; }
      }
      return { done };
    },
    comment: async (key, c) => {
      const s = await write(key);
      const x = comment({ u: c.u ?? '', edit: c.edit ?? '', reply_to: c.reply_to ?? '', kind: c.kind ?? 'comment', text: c.text });
      if (x.kind === 'wish') Object.assign(x, { status: '', up: 0, down: 0, my: 0 });
      if (c.edit && !x.u) x.u = s.edits.find((e) => e.id === c.edit)?.u ?? '';
      s.comments.push(x);
      return x;
    },
    commentAction: async (id, action) => {
      const { s, c } = await byComment(id);
      need(canModerate() || c.author_id === LAB_USER_ID);
      if (action === 'delete') s.comments = s.comments.filter((x) => x !== c);
      else c.resolved = action === 'resolve';
      return c;
    },
    // wishes: support is a signal (no threshold); only the coordinator decides
    commentVote: async (id, v) => {
      const { s, c } = await byComment(id);
      need(canWrite(s.meta) && c.kind === 'wish' && c.author_id !== LAB_USER_ID && (!c.status || c.status === 'accepted'));
      if (c.my === 1) c.up = (c.up ?? 0) - 1; else if (c.my === -1) c.down = (c.down ?? 0) - 1;
      c.my = v;
      if (v === 1) c.up = (c.up ?? 0) + 1; else if (v === -1) c.down = (c.down ?? 0) + 1;
      return c;
    },
    wishDecide: async (id, status, note = '') => {
      const { c } = await byComment(id);
      need(role === 'coordinator' && c.kind === 'wish');
      c.status = status;
      c.note = status === 'declined' ? note : '';
      c.resolved = status === 'declined' || status === 'done';
      return c;
    },
    uploadImage: async (key, file) => {
      await write(key);
      const name = newId('img');
      images.set(name, file);
      return { name };
    },
    imageBlob: async (key, name) => images.get(name) ?? orig.imageBlob(key, name),
    keep: async (key, u, on) => {
      const s = await write(key);
      need(canModerate());
      if (on) s.keep[u] = { by: LAB_USER_NAME, at: stamp() }; else delete s.keep[u];
      return { keep: { ...s.keep } };
    },
    imageFix: async (key, f) => {
      const s = await write(key);
      need(canModerate());
      if (f.undo) delete s.imageFixes[f.target];
      else s.imageFixes[f.target] = { img: f.src, remove: f.remove, cut: f.cut, note: f.note, comment: f.comment, by: LAB_USER_NAME, at: stamp() };
      const rep = !f.undo && f.comment ? s.comments.find((c) => c.id === f.comment) : undefined;
      if (rep) rep.resolved = true; // the server resolves the report it answers
      return { image_fixes: { ...s.imageFixes } };
    },
    glossarySave: async (key, g) => {
      const s = await write(key);
      const old = g.id ? s.glossary.find((x) => x.id === g.id) : undefined;
      if (old) Object.assign(old, g);
      else s.glossary.push({ id: newId('g'), kind: 'term', src: '', dst: '', wrong: '', note: '', author: LAB_USER_NAME, author_id: LAB_USER_ID, ...g } as GlossaryEntry);
      return { id: old?.id ?? s.glossary[s.glossary.length - 1].id };
    },
    glossaryDelete: async (id) => {
      for (const p of stores.values()) { const s = await p; s.glossary = s.glossary.filter((g) => g.id !== id); }
      return { ok: true };
    },
    replace: async (key, r) => {
      const s = await write(key);
      need(canModerate());
      const matches: { u: string; before: string; after: string; n: number }[] = [];
      for (const u of s.source.units) {
        if (r.units && !r.units.includes(u.u)) continue;
        const before = cur(s, u.u);
        const [after, n] = replaceIn(before, r.from, r.to, !!r.ignore_case, !!r.whole_word);
        if (n) matches.push({ u: u.u, before, after, n });
      }
      if (r.dry) return { matches };
      const pack = newId('bulk');
      for (const m of matches) {
        const e = edit({ u: m.u, text: m.after, reason: r.reason ?? `${r.from} → ${r.to}`, source: 'bulk', pack });
        s.edits.push(e);
        accept(s, e, LAB_USER_NAME);
      }
      return { pack, applied: matches.length };
    },
    seen: async (key, units) => {
      const s = await store(key);
      let added = 0;
      if (role !== 'guest') for (const u of units) if (!s.mySeen.has(u)) { s.mySeen.add(u); added++; }
      return { added, total: s.mySeen.size };
    },
    signoff: async (key, on) => {
      const s = await write(key);
      const signNeed = state(s).progress.sign_need ?? 0;
      if (on && s.mySeen.size < signNeed) throw new ApiError(409, `read the whole game first: ${s.mySeen.size} of ${signNeed} lines`);
      s.mySigned = on ? stamp() : '';
      return { signed_at: s.mySigned };
    },
    members: async () => ({ items: [{ id: LAB_USER_ID, user: LAB_USER_NAME, role, joined: stamp() }, { id: DEMO, user: DEMO, role: 'member' as Role, joined: stamp() }] }),
    setRole: async () => ({ ok: true }),
    saveProject: async (m) => {
      need(role === 'coordinator');
      const s = await store(m.key ?? '');
      Object.assign(s.meta, m);
      return { ...s.meta };
    },
    // Imports: jobs that pretend to run for a few seconds, then end with a lab answer
    importGame: async (form) => {
      need(role === 'coordinator');
      const game = String(form.get('game') ?? '');
      const j = fakeJob('tr_import', { title: String(form.get('title') ?? '') || game, src: String(form.get('src') ?? ''), dst: String(form.get('dst') ?? '') },
        { units: 0, translated: 0, text: 'lab: nothing was imported – on the site the game shows up under Games' });
      return { project: { key: 'lab-import', title: game } as ProjectMeta, job: j, workers_online: 1 };
    },
    // + an example of a finished publish with a long hosting URL (the phone layout must not widen)
    imports: async () => ({
      items: [...fakeJobs('tr_import'), {
        id: 'lab-pub', kind: 'tr_publish', status: 'done', progress: '', error: '', attempts: 1, created: stamp(86400e3), finished: stamp(86400e3),
        payload: { key: 'lab-example', title: 'You Are a Lost Star', src: 'ko', dst: 'en' },
        result: { url: 'https://dragonswhore-cyoas.cyoa.cafe/a-very-long-hosting-slug-for-this-example-game-en/index.html' },
      } as ImportJob],
      workers_online: 1,
    }),
    publish: async (key) => {
      need(role === 'coordinator');
      const s = await store(key);
      jobAt = Date.now();
      job = {
        id: 'lab-job', kind: 'tr_publish', status: 'queued', progress: '', error: '', attempts: 0, created: stamp(), finished: '',
        payload: { key }, result: { url: `${s.meta.play_url} (lab: not published)` },
      };
      return { job, workers_online: 1 };
    },
    job: async () => {
      if (!job) throw new ApiError(404, 'no job');
      const t = Date.now() - jobAt;
      job = { ...job, status: t < 1500 ? 'queued' : t < 5000 ? 'running' : 'done', progress: t < 5000 ? 'lab: pretending to build' : '' };
      return job;
    },
    cancelJob: async (id) => { if (lab_jobs.some((x) => x.j.id === id)) cancelled.add(id); else job = null; },
  };
  // Every method gets a sandbox version or a refusal; nothing falls through to the site by accident.
  const t = trApi as unknown as Record<string, unknown>;
  for (const k of Object.keys(orig)) {
    t[k] = (lab as Record<string, unknown>)[k] ?? (() => Promise.reject(new ApiError(501, `lab: ${k} is not simulated`)));
  }

  const realFetch = window.fetch;
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (method !== 'GET' && /\/api\/(tr|worker)\//.test(url)) return Promise.reject(new Error(`lab: blocked ${method} ${url}`));
    return realFetch(input, init);
  };
  return () => {
    Object.assign(trApi, orig);
    window.fetch = realFetch;
  };
}
