// Client side of game_drafts / game_draft_pages (server: game_drafts.go). A draft is a catalog card
// in progress; each static page is its own record so uploads stay small and survive a closed tab.

import type { RecordModel } from 'pocketbase';
import { pb, authedFetch } from '../../../pocketbase/pocketbase';
import type { PagePart } from '../pages/pageQueue';

export type DraftStatus = 'editing' | 'publishing' | 'published';

export type Draft = RecordModel & {
  user: string;
  status: DraftStatus;
  title: string;
  description: string;
  img_or_link: 'img' | 'link' | '';
  iframe_url: string;
  authors: string[];
  tags: string[];
  original: boolean;
  image: string;
  image_base64: string;
  game: string;
  error: string;
  created: string;
  updated: string;
};

export type DraftPage = RecordModel & {
  localFile?: File;
  draft: string;
  pos: number;
  page: string;
  preview: string;
  source: string;
  width: number;
  height: number;
  name: string;
  group: string;
  cut: number;
  size: number;
};

export type DraftFields = Partial<Pick<Draft,
  'title' | 'description' | 'img_or_link' | 'iframe_url' | 'authors' | 'tags' | 'original' | 'image_base64'>>;

const drafts = () => pb.collection('game_drafts');
const pages = () => pb.collection('game_draft_pages');

export function listOpenDrafts(userId: string): Promise<Draft[]> {
  return drafts().getFullList<Draft>({
    filter: pb.filter('user = {:u} && status != "published"', { u: userId }),
    sort: '-updated',
  });
}

export async function countPages(draftId: string): Promise<number> {
  const res = await pages().getList(1, 1, { filter: pb.filter('draft = {:d}', { d: draftId }), fields: 'id' });
  return res.totalItems;
}

export const getDraft = (id: string) => drafts().getOne<Draft>(id);

export const createDraft = (userId: string, fields: DraftFields) =>
  drafts().create<Draft>({ user: userId, img_or_link: 'img', ...fields });

export const updateDraft = (id: string, fields: DraftFields) => drafts().update<Draft>(id, fields);

export const deleteDraft = (id: string) => drafts().delete(id);

export function setDraftImage(id: string, image: File, base64: string | null): Promise<Draft> {
  const fd = new FormData();
  fd.append('image', image);
  fd.append('image_base64', base64 ?? '');
  return drafts().update<Draft>(id, fd);
}

export const listPages = (draftId: string) =>
  pages().getFullList<DraftPage>({ filter: pb.filter('draft = {:d}', { d: draftId }), sort: 'pos,created' });

const EXT: Record<string, string> = {
  'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/avif': 'avif',
};

function stemOf(name: string): string {
  return (name.replace(/\.[^.]+$/, '') || 'page').replace(/[^\w.-]+/g, '_').slice(0, 80);
}

/** Upload one processed part. The original goes in a second request so neither nears the size cap. */
export async function uploadPage(draftId: string, part: PagePart, meta: {
  pos: number; name: string; group: string; cut: number; original: File | null;
}): Promise<DraftPage> {
  const stem = stemOf(meta.name) + (meta.cut ? `_part${meta.cut}` : '');
  const fd = new FormData();
  fd.append('draft', draftId);
  fd.append('pos', String(meta.pos));
  fd.append('width', String(part.width));
  fd.append('height', String(part.height));
  fd.append('name', meta.name.slice(0, 255));
  fd.append('group', meta.group);
  fd.append('cut', String(meta.cut));
  fd.append('page', part.page, `${stem}.${EXT[part.page.type] || 'png'}`);
  if (part.preview) fd.append('preview', part.preview, `${stem}_preview.webp`);
  let rec = await pages().create<DraftPage>(fd);
  if (meta.original) {
    const src = new FormData();
    src.append('source', meta.original, meta.original.name);
    rec = await pages().update<DraftPage>(rec.id, src);
  }
  return rec;
}

export const setPagePos = (id: string, pos: number) => pages().update<DraftPage>(id, { pos });

export const deletePage = (id: string) => pages().delete(id);

export const fileUrl = (rec: RecordModel, name: string) => pb.files.getURL(rec, name);

/** Start the server-side publish. Throws with the server's readable message. */
export async function startPublish(id: string): Promise<{ status: DraftStatus; game?: string }> {
  const res = await authedFetch(`/api/game-drafts/${id}/publish`, { method: 'POST' });
  const raw = await res.text();
  let data: { error?: string; status?: DraftStatus; game?: string } = {};
  try { data = JSON.parse(raw); } catch { /* proxy HTML */ }
  if (!res.ok) throw new Error(data.error || `Publishing failed (${res.status}). Please try again.`);
  return { status: data.status || 'publishing', game: data.game };
}

/** Readable text from a PocketBase SDK error. */
export function pbErrorText(err: unknown, fallback: string): string {
  const e = err as { status?: number; response?: { message?: string; data?: Record<string, { message?: string }> }; message?: string };
  if (e?.status === 413) return 'This file is over 100 MB – too big for one upload. Compress it (e.g. to WebP/AVIF) and try again.';
  const fields = e?.response?.data;
  if (fields && Object.keys(fields).length) {
    return Object.entries(fields).map(([k, v]) => `${k}: ${v?.message ?? 'invalid'}`).join('; ');
  }
  return e?.response?.message || e?.message || fallback;
}
