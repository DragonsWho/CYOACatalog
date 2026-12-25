// Library lab model: sandbox state (localStorage), demo seed, rows/sort/group, text export, mentions.
// Real likes and builds are read from the site by LibraryLab and never written back.

import type { Game } from '../../../pocketbase/pocketbase';
import { hasForm, hasTagName, type Form } from '../../../utils/gameForms';
import { yearRange } from '../../Home/feedParams';
import type { SavedView } from './shelf';

export type SortKey = 'added' | 'build' | 'catalog' | 'popular' | 'talk' | 'release' | 'rating' | 'order' | 'random';
export type View = 'grid' | 'small' | 'tiers';
export type Scale = 'stars' | 'tiers' | 'ten';

export interface Entry {
  want?: number;      // saved to Want to play (ms)
  liked?: number;     // like made in the lab (ms); -1 = unliked in the lab
  note?: string;
  rating?: number;    // normalized 1..10 (stars and tiers use ceil(v / 2))
  folders?: string[];
  wait?: number;      // waitFolder: waiting for an update since (ms) – the bell
}
export interface Folder { id: string; name: string; color: string }
// homeNotes false: no Folders & notes over the catalog on the home page (set in the profile).
export interface Prefs { homeNotes?: boolean; sizes?: { tiers?: number }; moveOnBuild: boolean; showNotes: boolean; catalogMarks: boolean; folderLetters?: boolean }
export interface LibState {
  v: 1;
  entries: Record<string, Entry>;
  folders: Folder[];
  order: string[];                       // My order
  orders?: Record<string, string[]>;     // own order of a folder (secOrder): folder id | 'none' → game ids
  desk: string;                          // general notes
  prefs: Prefs;
  view: View;
  sort: SortKey;
  dir: 1 | -1;
  shelf: string;                         // all | liked | want | built | unbuilt | f:<folder id>
  likedDates?: Record<string, number>;   // demo only: dates of the seeded likes (real likes have none)
  views?: SavedView[];
}

export const DEFAULT_PREFS: Prefs = { moveOnBuild: true, showNotes: true, catalogMarks: true };
export const emptyState = (): LibState => ({
  v: 1, entries: {}, folders: [], order: [], desk: '', prefs: { ...DEFAULT_PREFS },
  view: 'grid', sort: 'catalog', dir: -1, shelf: 'all',
});

export const FOLDER_COLORS = ['#81c784', '#4fc3f7', '#ffb74d', '#f06292', '#ba68c8', '#fff176', '#4db6ac', '#ff8a65'];
export const NOTE_MAX = 2000;

export function loadState(key: string): LibState | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (v && v.v === 1) return { ...emptyState(), ...v, prefs: { ...DEFAULT_PREFS, ...(v.prefs ?? {}) } };
  } catch { /* storage off */ }
  return null;
}
export function saveState(key: string, st: LibState) {
  try { localStorage.setItem(key, JSON.stringify(st)); } catch { /* storage off */ }
}

// 15 chars of [a-z0-9]: valid as a PocketBase record id, so a folder keeps its id on the server.
export function newId(): string {
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(15)), (b) => abc[b % 36]).join('');
}

// FNV-1a: stable pseudo-random per game id for the demo seed.
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

const DAY = 86400000;

export interface BuildInfo { n: number; last: number }

export interface Row {
  id: string;
  g: Game;
  e: Entry;
  liked: boolean;
  likedAt?: number;   // known like date (likeDates on)
  wantAt?: number;    // Active bookmark, including an explicit replay
  ib?: BuildInfo;     // builds registry (interactive games)
  nb?: BuildInfo;     // notebook builds (static games, staticBuilds on)
  built: boolean;
  lastBuild?: number;
  added?: number;     // when it joined the library, if known
  updatedAfterBuild?: number;
  sampleUpdate?: boolean;
  updatedSinceWait?: number; // waitFolder: the game's update date, when it is after the bell was rung
}

export interface RowFlags {
  likeDates: boolean; buildMarks: boolean; staticBuilds: boolean; wantBtn: boolean;
  moveOnBuild: boolean; notes: boolean; folders: boolean; rating: boolean;
  scoped?: boolean; sinceBuild?: boolean; demo?: boolean; wait?: boolean;
}

export function likedAtOf(st: LibState, baseLiked: ReadonlySet<string>, id: string): number | null {
  const o = st.entries[id]?.liked;
  if (o === -1) return null;
  if (o && o > 0) return o;
  if (baseLiked.has(id)) return st.likedDates?.[id] ?? 0; // 0 = liked, date unknown
  return null;
}

// Keep the original bookmark so deleting the last build restores it. A later bookmark means replay.
export function wantedAt(want: number | undefined, lastBuild: number | undefined, move: boolean) {
  return move && lastBuild && want && lastBuild >= want ? undefined : want;
}

export function buildRows(
  games: ReadonlyMap<string, Game>, st: LibState, baseLiked: ReadonlySet<string>,
  ib: ReadonlyMap<string, BuildInfo>, nb: ReadonlyMap<string, BuildInfo>, f: RowFlags,
): Row[] {
  const ids = new Set<string>([...baseLiked, ...Object.keys(st.entries)]);
  if (f.buildMarks) {
    ib.forEach((_, id) => ids.add(id));
    if (f.staticBuilds) nb.forEach((_, id) => ids.add(id));
  }
  const rows: Row[] = [];
  ids.forEach((id) => {
    const g = games.get(id);
    if (!g) return;
    const raw = st.entries[id] ?? {};
    const e = f.scoped ? { ...raw, rating: f.rating ? raw.rating : undefined, folders: f.folders ? raw.folders : undefined,
      note: f.notes ? raw.note : undefined } : raw;
    const la = likedAtOf(st, baseLiked, id);
    const liked = la !== null;
    const ibi = !f.scoped || f.buildMarks ? ib.get(id) : undefined;
    const nbi = f.staticBuilds && (!f.scoped || f.buildMarks) ? nb.get(id) : undefined;
    const built = !!ibi || !!nbi;
    const lastBuild = Math.max(ibi?.last ?? 0, nbi?.last ?? 0) || undefined;
    const wantAt = f.wantBtn ? wantedAt(e.want, lastBuild, f.buildMarks && f.moveOnBuild) : undefined;
    const member = liked || !!wantAt || (f.buildMarks && built)
      || (f.notes && !!e.note) || (f.folders && !!e.folders?.length) || (f.rating && !!e.rating) || (f.wait && !!e.wait);
    if (!member) return;
    const likedAt = liked && f.likeDates && la ? la : undefined;
    const added = Math.max(likedAt ?? 0, f.wantBtn ? (f.scoped ? wantAt : e.want) ?? 0 : 0) || undefined;
    const updated = f.sinceBuild && f.buildMarks && lastBuild ? ts(g.game_updated_at) : 0;
    // A local seed often has no update dates. Keep examples out of real records and exports.
    const sampleUpdate = !!(f.sinceBuild && f.buildMarks && f.demo && lastBuild && !updated
      && hash(id) % 2 === 0 && lastBuild < Date.now() - DAY);
    const updatedAfterBuild = lastBuild && updated > lastBuild ? updated : sampleUpdate ? lastBuild! + DAY : undefined;
    const upd = f.wait && e.wait ? ts(g.game_updated_at) : 0;
    const updatedSinceWait = upd && upd > e.wait! ? upd : undefined;
    rows.push({ id, g, e, liked, likedAt, wantAt, ib: ibi, nb: nbi, built, lastBuild, added, updatedAfterBuild, sampleUpdate, updatedSinceWait });
  });
  return rows;
}

export const SORT_DIR: Record<SortKey, 1 | -1> = {
  added: -1, build: -1, catalog: -1, popular: -1, talk: -1, release: -1, rating: -1, order: 1, random: 1,
};

const ts = (s?: string) => (s ? Date.parse(s) || 0 : 0);

export function sortRows(rows: Row[], key: SortKey, dir: 1 | -1, order: string[], seed = 0): Row[] {
  // Reverse the complete manual list, including games without an explicit position.
  if (key === 'order' && dir === -1) return sortRows(rows, key, 1, order).reverse();
  const pos = new Map(key === 'order' ? order.map((id, i) => [id, i] as const) : []);
  const val = (r: Row): number | string | undefined => {
    switch (key) {
      case 'added': return r.added;
      case 'build': return r.lastBuild;
      case 'catalog': return ts(r.g.created);
      case 'popular': return r.g.upvotes_count ?? 0;
      case 'talk': return r.g.comments_count ?? 0;
      case 'random': return hash(`${seed}:${r.id}`);
      case 'release': return ts(r.g.release_date) || undefined;
      case 'rating': return r.e.rating;
      case 'order': return pos.get(r.id);
    }
  };
  return [...rows].sort((a, b) => {
    const x = val(a);
    const y = val(b);
    // Rows without a value always go last, whatever the direction.
    if (x === undefined || y === undefined) {
      if (x !== y) return x === undefined ? 1 : -1;
    } else if (x !== y) {
      return (x < y ? -1 : 1) * dir;
    }
    return ts(b.g.created) - ts(a.g.created);
  });
}

const MONTH = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' });
const SHORT = new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short' });
const SHORT_Y = new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short', year: 'numeric' });

export function fmtDay(ms: number): string {
  const d = new Date(ms);
  return d.getFullYear() === new Date().getFullYear() ? SHORT.format(d) : SHORT_Y.format(d);
}

export interface Group { label: string | null; rows: Row[] }

// Month headers for the date orders; the rest is one unlabeled group.
export function groupRows(rows: Row[], key: SortKey): Group[] {
  if (key !== 'added' && key !== 'build') return [{ label: null, rows }];
  const out: Group[] = [];
  for (const r of rows) {
    const v = key === 'added' ? r.added : r.lastBuild;
    const label = v ? MONTH.format(new Date(v)) : key === 'added' ? 'Date unknown' : 'No builds yet';
    const last = out[out.length - 1];
    if (last && last.label === label) last.rows.push(r);
    else out.push({ label, rows: [r] });
  }
  return out;
}

// ----- rating

export const TIER_COLORS = ['#7fbfff', '#bfff7f', '#ffdf7f', '#ffbf7f', '#fc3447']; // D C B A S (S – the site's red, theme primary)
export const levelOf = (rating?: number) => (rating ? Math.ceil(rating / 2) : 0);

export function levelLabel(level: number, scale: Scale): string {
  if (!level) return 'Unrated';
  if (scale === 'tiers') return 'DCBAS'[level - 1];
  if (scale === 'stars') return '★'.repeat(level);
  return `${level * 2 - 1}–${level * 2}`;
}

export function ratingText(rating: number | undefined, scale: Scale): string {
  if (!rating) return '';
  if (scale === 'ten') return `${rating}/10`;
  if (scale === 'stars') return '★'.repeat(levelOf(rating));
  return 'DCBAS'[levelOf(rating) - 1];
}

// ----- mentions in the general notes: @[Title](id)

export const MENTION_RE = /@\[([^\]\n]{1,120})\]\(([a-z0-9]{5,24})\)/g;
export const mention = (g: Pick<Game, 'id' | 'title'>) => `@[${(g.title || g.id).replace(/[[\]\n]/g, ' ').trim()}](${g.id})`;

export function mentionIds(text: string): string[] {
  return [...text.matchAll(MENTION_RE)].map((m) => m[2]);
}

// ----- text export (Reddit / Discord)

export interface ExportOpts {
  mode: 'list' | 'ranked' | 'tiers';
  notes: boolean;
  links: boolean;
  scale: Scale;
  title: string;
}

export function exportText(rows: Row[], o: ExportOpts): string {
  const link = (r: Row) => (o.links ? ` – https://cyoa.cafe/game/${r.g.slug || r.g.id}` : '');
  const by = (r: Row) => {
    const a = r.g.expand?.authors?.map((x) => x.name).filter(Boolean).join(', ');
    return a ? ` by ${a}` : '';
  };
  const note = (r: Row) => (o.notes && r.e.note ? `\n   > ${r.e.note.replace(/\n+/g, ' ')}` : '');
  const out = [`**${o.title}**`, ''];
  if (o.mode === 'tiers') {
    for (let lv = 5; lv >= 1; lv--) { // unrated games stay out of a posted tier list
      const rs = rows.filter((r) => levelOf(r.e.rating) === lv);
      if (!rs.length) continue;
      out.push(`**${levelLabel(lv, o.scale)}**: ${rs.map((r) => r.g.title).join(', ')}`);
    }
  } else {
    rows.forEach((r, i) => {
      const head = o.mode === 'ranked' ? `${i + 1}.` : '-';
      const rt = r.e.rating ? ` [${ratingText(r.e.rating, o.scale)}]` : '';
      out.push(`${head} **${r.g.title}**${by(r)}${rt}${link(r)}${note(r)}`);
    });
  }
  return out.join('\n');
}

// ----- demo seed (stable per game id)

const SAMPLE_NOTES = [
  'Mage build with the dragon companion. Try the villain route next time.',
  'Recommended in chat – the second half is much better than the start.',
  'Waiting for v2, the author said chapter 4 is coming.',
  'Points bug in ch. 3: take the Cook perk first or you go negative.',
  'Short, but the art is great. Good one to show friends.',
  'My favorite drawback combo: Cursed + Hunted.',
  'Played on the phone, text is small – zoom in on page 2.',
];

export interface Demo {
  baseLiked: Set<string>;
  ib: Map<string, BuildInfo>;
  nb: Map<string, BuildInfo>;
  state: LibState;
}

// pool: most liked games of the catalog. First 36 = liked, next 10 = Want to play (one of them built).
export function seedDemo(pool: Game[], now = Date.now()): Demo {
  const liked = pool.slice(0, 36);
  const want = pool.slice(36, 46);
  const baseLiked = new Set(liked.map((g) => g.id));
  const ib = new Map<string, BuildInfo>();
  const nb = new Map<string, BuildInfo>();
  const st = emptyState();
  st.likedDates = {};
  st.folders = [
    { id: 'f1', name: 'Fantasy', color: FOLDER_COLORS[0] },
    { id: 'f2', name: 'To recommend', color: FOLDER_COLORS[1] },
    { id: 'f3', name: 'Next to play', color: FOLDER_COLORS[2] },
  ];
  let notes = 0;
  liked.forEach((g) => {
    const h = hash(g.id);
    if (h % 5 !== 0) st.likedDates![g.id] = now - (h % 240) * DAY - (h % 1000) * 60000;
    if (g.img_or_link === 'link' && h % 3 === 0) ib.set(g.id, { n: 1 + (h % 3), last: now - ((h >>> 3) % 180) * DAY });
    if (g.img_or_link === 'img' && h % 3 === 1) nb.set(g.id, { n: 1 + (h % 2), last: now - ((h >>> 4) % 90) * DAY });
    const e: Entry = {};
    const fs = [h % 4 === 0 && 'f1', h % 7 === 0 && 'f2', h % 9 === 0 && 'f3'].filter(Boolean) as string[];
    if (fs.length) e.folders = fs;
    if (h % 2 === 0) e.rating = 2 + ((h >>> 5) % 9);
    if (h % 6 === 1 && notes < SAMPLE_NOTES.length - 2) e.note = SAMPLE_NOTES[notes++];
    if (Object.keys(e).length) st.entries[g.id] = e;
  });
  want.forEach((g, i) => {
    const h = hash(g.id);
    const e: Entry = { want: now - (h % 60) * DAY - i * 3600000 };
    if (i === 1) e.note = SAMPLE_NOTES[SAMPLE_NOTES.length - 2];
    if (i === 3) e.folders = ['f2'];
    st.entries[g.id] = e;
  });
  // Keep overlapping marks in the demo so intersections are easy to try.
  liked.slice(0, 8).forEach((g, i) => { (st.entries[g.id] ??= {}).want = now - (i + 1) * DAY; });
  if (want[2]) ib.set(want[2].id, { n: 1, last: now - 2 * DAY });
  st.order = liked.slice(0, 12).map((g) => g.id);
  const m = (i: number) => (want[i] ? mention(want[i]) : '');
  st.desk = [
    `Play next: ${m(0)} – the chat says start with the Merchant origin, then ${m(4)}`,
    `Finished ${m(2)}, the second half drags.`,
    '',
    'Authors to check: everything by the author of ' + (liked[3] ? mention(liked[3]) : ''),
    'Idea: a build with only free perks in ' + (liked[5] ? mention(liked[5]) : ''),
  ].join('\n');
  return { baseLiked, ib, nb, state: st };
}

// ----- the home page filters on top of favorites (integrated mode). Same rules as HomePage
// applyClientFilters: period by catalog date, release year, format, tags (+name / -name), authors
// (exact name), title. `more` adds the viewer's own text to the title match (notes, folder names).

export function homeFilter<T>(items: T[], gameOf: (x: T) => Game, p: URLSearchParams, allTime: boolean, more?: (x: T) => string): T[] {
  const year = p.get('year') || '';
  const per = year ? 'all' : (p.get('period') || (allTime ? 'all' : p.get('sort') === 'top' ? 'month' : 'all'));
  const fmt = p.get('format') || 'all';
  const now = Date.now();
  const since = per === 'month' ? now - 30 * DAY : per === 'year' ? now - 365 * DAY : per === 'week' ? now - 7 * DAY : 0;
  const yr = yearRange(year);
  const pos: string[] = [];
  const neg: string[] = [];
  (p.get('tags') || '').split(',').map((t) => t.trim()).filter(Boolean).forEach((raw) => {
    const n = raw.startsWith('-');
    (n ? neg : pos).push((n ? raw.slice(1) : raw).toLowerCase());
  });
  const authors = (p.get('authors') || '').split(',').map((a) => a.trim().toLowerCase()).filter(Boolean);
  const q = (p.get('q') || '').trim().toLowerCase();
  return items.filter((x) => {
    const g = gameOf(x);
    if (fmt !== 'all' && !hasForm(g as unknown as { img_or_link?: string }, fmt as Form)) return false;
    if (since && ts(g.created) < since) return false;
    if (yr) {
      const rd = (g.release_date || '').slice(0, 10);
      if (!rd || rd < yr[0] || rd >= yr[1]) return false;
    }
    if (pos.length || neg.length) {
      const names = (g.expand?.tags ?? []).map((t) => t.name.toLowerCase());
      if (pos.some((t) => !hasTagName(names, t)) || neg.some((t) => hasTagName(names, t))) return false;
    }
    if (authors.length) {
      const mine = (g.expand?.authors ?? []).map((a) => (a.name || '').toLowerCase());
      if (!authors.some((a) => mine.includes(a))) return false;
    }
    if (q && !(g.title || '').toLowerCase().includes(q) && !(more?.(x) ?? '').toLowerCase().includes(q)) return false;
    return true;
  });
}
