// Translation desk API (tr_desk.go, /api/tr/*). Spec: wiki translation-desk-spec (private repo).

import { authedFetch } from '../../pocketbase/pocketbase';

export type Role = '' | 'guest' | 'member' | 'trusted' | 'coordinator' | 'blocked';

export interface Unit {
  u: string;
  src: string;
  // ICC: [key, pre, post] (shell kept out of the editable text); static: "page.para"
  keys: (string | [string, string, string])[];
  f?: string;
  grp?: string;
  ctx?: string;
  ph?: Record<string, string>; // ⟦d1⟧ → inline data: URI
}

export interface SourceFile {
  v: number;
  kind: 'icc' | 'static';
  bundle?: string;
  units: Unit[];
}

export interface ProjectMeta {
  key: string;
  title: string;
  kind: 'icc' | 'static';
  src_lang: string;
  dst_lang: string;
  status: 'draft' | 'active' | 'frozen' | 'published' | 'archived';
  week: string;
  deadline: string;
  game: string;
  play_url: string;
  static_key: string;
  chat: string;
  notes: string;
  source_file: string;
  base_file: string;
  credits: unknown;
  updated: string;
  progress?: Progress;
  // published projects only (tr_release.go)
  release?: ReleaseInfo | null;
}

// A released translation stays open on the desk; accepted fixes reach the published copy weekly.
export interface ReleaseInfo {
  kind: 'icc' | 'static';
  live?: boolean; // static: accepted fixes show in the viewer at once
  at?: string; // when the published copy was taken
  url?: string;
  version?: number;
  pending?: number; // fixes accepted or reverted since then
  next?: string; // next weekly update (absent = weekly run is off)
  blocked?: string; // what stops the next update
}

export interface Progress {
  total: number;
  edited: number;
  leftover: number;
  open: number;
  disputed: number;
  seen1: number;
  seen2: number;
  readers: number;
  signoffs: { user: string; at: string }[];
  ready: boolean;
  need_signoffs: number;
  sign_need?: number; // lines a reader must have read before "Finished the game"
}

export interface UnitStat { open?: number; comments?: number; disputed?: boolean; seen?: number }

export interface GlossaryEntry {
  id: string;
  kind: 'term' | 'point' | 'id';
  src: string;
  dst: string;
  wrong: string;
  note: string;
  author: string;
  author_id: string;
}

export interface ProjectState {
  project: ProjectMeta;
  role: Role;
  can_write: boolean;
  progress: Progress;
  units: Record<string, UnitStat>;
  overrides: Record<string, string>;
  glossary: GlossaryEntry[];
  my_seen: string[];
  my_signed: string;
  now: string;
  votes_to_accept: number;
  // tr_comments has the wish fields: wishes take support, replies and the coordinator's decision
  wish_votes?: boolean;
  image_fixes?: Record<string, ImageFix>;
  // lines marked "keep as is" (no translation needed): u → who and when
  keep?: Record<string, { by: string; at: string }>;
  release?: ReleaseInfo | null;
}

// A picture decision for a row / option / addon (tr_images.go): replacement, removal or cut option.
export interface ImageFix {
  img?: string; // tr-img:<name>
  remove?: boolean;
  cut?: boolean;
  note?: string;
  comment?: string;
  by: string;
  at: string;
}

export type EditStatus = 'open' | 'accepted' | 'rejected' | 'reverted' | 'superseded';

export interface Edit {
  type?: 'edit';
  id: string;
  u: string;
  text: string;
  reason: string;
  author: string;
  author_id: string;
  status: EditStatus;
  source: 'human' | 'quick' | 'pack' | 'bulk' | 'llm';
  pack: string;
  up: number;
  down: number;
  my: number;
  score: number;
  decided_by: string;
  decided_at: string;
  prev: string;
  created: string;
  updated: string;
}

// /suggestions: open suggestions (or recently applied edits) of every game on the desk.
export type CheckMark = '' | 'ok' | 'hold' | 'revert' | 'reverted';
export interface SuggestionItem extends Edit {
  project: string;
  src?: string;
  current: string;
  // applied tab: the weekly check of an edit applied by votes after the release ('' = not checked yet)
  check?: { v: CheckMark; note: string; by: string };
  // open tab, trusted+: the check's recommendation
  rec?: { rec: 'accept' | 'reject' | 'discuss'; note: string; at: string };
}
export interface SuggestionGame { key: string; title: string; src_lang: string; dst_lang: string; status: string; kind: string }
export interface Suggestions { kind: 'open' | 'applied'; games: SuggestionGame[]; items: SuggestionItem[]; checked_at?: string }

// /coord: the weekly report (tr_coord.go) and the digest behind it, for translation moderators.
export interface CoordNote { id: string; author: string; text: string; at: string; report?: string; used?: string }
export interface CoordReport {
  id: string; at: string; by?: string; model?: string;
  title_en: string; en: string; title_ru?: string; ru?: string;
  items: Record<string, { en?: string; ru?: string }>;
}
export interface CoordItem extends Record<string, unknown> {
  id: string; project: string; u?: string; text: string; author?: string; created?: string; src?: string;
  kind?: string; prev?: string; current?: string; reason?: string; v?: string; rec?: string; note?: string;
  up?: number; down?: number; decided_at?: string;
}
export interface CoordDigest {
  now: string; since: string; titles: Record<string, string>;
  projects: (ProjectMeta & { open_week_old?: number; activity?: Record<string, number>; preview?: { url: string; at: string } | null; desk_url: string })[];
  reports: CoordItem[]; wishes: CoordItem[]; check: CoordItem[]; recs: CoordItem[]; notes: CoordNote[];
}

// The credits row of the release (tr_credits.go): who is in it, its HTML, where it goes.
export interface CreditsPerson { user: string; applied: number; signed: boolean }
export interface CreditsRow { id: string; title: string; html: string; after: string; author: string; author_set: string; author_url: string; announced: string; people: CreditsPerson[] }

export type CommentKind = 'comment' | 'wish' | 'image_text' | 'layout' | 'unmatched' | 'minor_image';

export interface Comment {
  type?: 'comment';
  id: string;
  u: string;
  edit: string;
  kind: CommentKind;
  text: string;
  author: string;
  author_id: string;
  resolved: boolean;
  created: string;
  updated: string;
  // Wishes (with st.wish_votes): support / against as a signal
  // for the coordinator, the coordinator's decision with a note, replies, the pack the wish became.
  status?: '' | 'accepted' | 'declined' | 'done';
  note?: string;
  reply_to?: string;
  pack?: string;
  up?: number;
  down?: number;
  my?: number;
}

export type WallItem = (Edit & { type: 'edit' }) | (Comment & { type: 'comment' });

export interface Feed {
  now: string;
  edits: Edit[];
  comments: Comment[];
  overrides: Record<string, string | null>;
  more: boolean;
  signed?: number; // sign-off rows of the project: a change means someone signed or withdrew
}

export interface LeaderRow {
  user: string;
  points: number;
  applied: number;
  suggested: number;
  comments: number;
  signoffs: number;
  seen: number;
  votes: number;
}

export interface ImportJob {
  id: string;
  kind: string;
  status: 'draft' | 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  progress: string;
  error: string;
  attempts: number;
  created: string;
  finished: string;
  payload: { key?: string; title?: string; src?: string; dst?: string } | null;
  result: { units?: number; translated?: number; leftover?: number; url?: string; version?: number; text?: string } | null;
  workers_online?: number;
}

// A home machine problem for the coordinator (worker_hub.go workerProblems)
export interface HomeAlert { worker: string; alert: 'claude-login' | 'claude-login-soon' | 'offline' | string }

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await authedFetch(`/api/tr${path}`, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (body as { error?: string }).error || `HTTP ${res.status}`);
  return body as T;
}

const post = <T>(path: string, body?: unknown) =>
  call<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

const enc = encodeURIComponent;

export const trApi = {
  me: () => call<{ role: Role; votes_to_accept: number; signoffs_to_ready: number; alerts?: HomeAlert[] }>('/me'),
  projects: () => call<{ items: ProjectMeta[] }>('/projects'),
  project: (key: string) => call<ProjectState>(`/projects/${enc(key)}`),
  file: <T>(key: string, name: string) => call<T>(`/projects/${enc(key)}/file/${enc(name)}`),
  feed: (key: string, since: string) => call<Feed>(`/projects/${enc(key)}/feed?since=${enc(since)}`),
  wall: (key: string, q: { u?: string; kind?: string; before?: string } = {}) => {
    const p = new URLSearchParams();
    Object.entries(q).forEach(([k, v]) => v && p.set(k, v));
    return call<{ items: WallItem[]; more: boolean }>(`/projects/${enc(key)}/wall?${p}`);
  },
  suggest: (key: string, items: { u: string; text: string; reason?: string }[], opts: { source?: string; apply?: boolean } = {}) =>
    post<{ items: Edit[]; skipped: { u: string; why: string }[] }>(`/projects/${enc(key)}/suggest`, { items, ...opts }),
  vote: (id: string, v: -1 | 0 | 1) => post<Edit>(`/edits/${enc(id)}/vote`, { v }),
  suggestions: (q: { kind?: 'open' | 'applied'; project?: string } = {}) => {
    const p = new URLSearchParams();
    Object.entries(q).forEach(([k, v]) => v && p.set(k, v));
    return call<Suggestions>(`/suggestions?${p}`);
  },
  // weekly check, trusted+: ship (ok) or revert an applied edit; drop a recommendation; coordinator: run now
  check: (id: string, v: 'ok' | 'revert', note = '') => post<{ v: CheckMark }>(`/check/${enc(id)}`, { v, note }),
  checkDismiss: (id: string) => post<{ ok: boolean }>(`/check/${enc(id)}/dismiss`),
  credits: (key: string) => call<CreditsRow>(`/projects/${enc(key)}/credits`),
  saveCredits: (key: string, set: { after?: string; author?: string; author_url?: string; announced?: boolean }) => post<CreditsRow>(`/admin/projects/${enc(key)}/credits`, set),
  coordDigest: () => call<CoordDigest>('/coord/digest'),
  coordReport: (id = '') => call<{ report: CoordReport | null; notes: CoordNote[]; busy: boolean }>(`/coord/report${id ? `?id=${enc(id)}` : ''}`),
  coordReports: () => call<{ items: { id: string; at: string; title_en: string; by?: string }[]; busy: boolean }>('/coord/reports'),
  coordNote: (text: string, report = '') => post<CoordNote>('/coord/notes', { text, report }),
  coordRunReport: () => post<{ job: ImportJob }>('/coord/report/run'),
  runCheck: () => post<{ games: number; job?: ImportJob; workers_online?: number }>('/admin/check/run'),
  editAction: (id: string, action: 'apply' | 'reject' | 'revert') =>
    post<{ edit: Edit; current: string }>(`/edits/${enc(id)}/${action}`),
  packAction: (key: string, pack: string, action: 'apply' | 'reject' | 'revert') =>
    post<{ done: number }>(`/projects/${enc(key)}/packs/${enc(pack)}/${action}`),
  comment: (key: string, c: { u?: string; edit?: string; reply_to?: string; kind?: CommentKind; text: string }) =>
    post<Comment>(`/projects/${enc(key)}/comments`, c),
  // Replacement picture for a minor_image report → its name (`tr-img:<name>` in the comment text).
  uploadImage: (key: string, file: Blob) => {
    const form = new FormData();
    form.append('file', file);
    return call<{ name: string }>(`/projects/${enc(key)}/images`, { method: 'POST', body: form });
  },
  // Members-only picture: fetched with the auth header, shown through an object URL.
  imageBlob: async (key: string, name: string): Promise<Blob> => {
    const res = await authedFetch(`/api/tr/projects/${enc(key)}/img/${enc(name)}`);
    if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`);
    return res.blob();
  },
  imageFix: (key: string, f: { target: string; src?: string; remove?: boolean; cut?: boolean; undo?: boolean; note?: string; comment?: string }) =>
    post<{ image_fixes: Record<string, ImageFix> }>(`/projects/${enc(key)}/image-fixes`, f),
  keep: (key: string, u: string, keep: boolean) => post<{ keep: Record<string, { by: string; at: string }> }>(`/projects/${enc(key)}/keep`, { u, keep }),
  commentAction: (id: string, action: 'resolve' | 'reopen' | 'delete') => post<Comment>(`/comments/${enc(id)}/${action}`),
  // Wishes (st.wish_votes); the coordinator's done may name the pack made from the wish.
  commentVote: (id: string, v: -1 | 0 | 1) => post<Comment>(`/comments/${enc(id)}/vote`, { v }),
  wishDecide: (id: string, status: '' | 'accepted' | 'declined' | 'done', note = '') =>
    post<Comment>(`/comments/${enc(id)}/decide`, { status, note }),
  glossarySave: (key: string, g: Partial<GlossaryEntry>) => post<{ id: string }>(`/projects/${enc(key)}/glossary`, g),
  glossaryDelete: (id: string) => call<{ ok: boolean }>(`/glossary/${enc(id)}`, { method: 'DELETE' }),
  replace: (key: string, r: { from: string; to: string; ignore_case?: boolean; whole_word?: boolean; dry?: boolean; units?: string[]; reason?: string }) =>
    post<{ matches?: { u: string; before: string; after: string; n: number }[]; pack?: string; applied?: number }>(`/projects/${enc(key)}/replace`, r),
  seen: (key: string, units: string[]) => post<{ added: number; total: number }>(`/projects/${enc(key)}/seen`, { units }),
  signoff: (key: string, on: boolean) => post<{ signed_at: string }>(`/projects/${enc(key)}/signoff`, { on }),
  leaderboard: (since?: string) => call<{ items: LeaderRow[] }>(`/leaderboard${since ? `?since=${enc(since)}` : ''}`),
  members: () => call<{ items: { id: string; user: string; role: Role; joined: string }[] }>('/members'),
  setRole: (user: string, role: Role) => post<{ ok: boolean }>('/members', { user, role }),
  saveProject: (meta: Partial<ProjectMeta>) => post<ProjectMeta>('/admin/projects', meta),
  importGame: (form: FormData) =>
    call<{ project: ProjectMeta; job: ImportJob; workers_online: number }>('/admin/import', { method: 'POST', body: form }),
  imports: () => call<{ items: ImportJob[]; workers_online: number }>('/admin/imports'),
  publish: (key: string) => call<{ job: ImportJob; workers_online: number }>(`/admin/projects/${enc(key)}/publish`, { method: 'POST' }),
  job: async (id: string): Promise<ImportJob> => {
    const res = await authedFetch(`/api/worker/jobs/${enc(id)}`);
    if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`);
    return (await res.json()) as ImportJob;
  },
  cancelJob: async (id: string) => {
    const res = await authedFetch(`/api/worker/jobs/${enc(id)}/cancel`, { method: 'POST' });
    if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`);
  },
};

// Source/base files are content-hashed: keep them for the session.
const fileCache = new Map<string, Promise<unknown>>();
export function cachedFile<T>(key: string, name: string): Promise<T> {
  const id = `${key}/${name}`;
  let p = fileCache.get(id) as Promise<T> | undefined;
  if (!p) {
    p = trApi.file<T>(key, name);
    fileCache.set(id, p);
    p.catch(() => fileCache.delete(id));
  }
  return p;
}
