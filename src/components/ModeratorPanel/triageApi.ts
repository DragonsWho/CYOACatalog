// Review triage API (review_triage.go) and the few helpers both triage pages share.
import { useEffect, useState } from 'react';
import { authedFetch, pb } from '../../pocketbase/pocketbase';

export type TriageKind = 'ready' | 'junk' | 'escalate';
export interface TriageFlag { kind: TriageKind; note?: string; reason?: string; by?: string; }
export interface TriagePage { name: string; preview?: string; }
export interface TriageItem {
  id: string; updated: string; state: string; title: string; author: string; link: string; rating: string;
  static: boolean; pages: TriagePage[]; image: string; cover_edited: boolean; play: string;
  dedup_note: string; flag?: TriageFlag | null;
}
export interface TriageQueue { ids: string[]; done: number; total: number; }
export interface TriageFlagged { id: string; title: string; image: string; flag: TriageFlag; approvable: boolean; }

export const triageSend = <T,>(path: string, options: Record<string, unknown> = {}) =>
  pb.send(path, { method: 'GET', requestKey: null, ...options }) as Promise<T>;

export const errorText = (err: unknown) => {
  const e = err as { response?: { message?: string }; message?: string };
  return e?.response?.message || e?.message || 'Request failed';
};

export async function reviewFile(id: string, name: string): Promise<Blob> {
  const res = await authedFetch(`/api/review/${id}/file/${encodeURIComponent(name)}`, { method: 'GET' });
  if (!res.ok) throw new Error(`Image not loaded (${res.status})`);
  return res.blob();
}

// Queue files sit in a superuser-only collection, so an <img> needs an object URL.
export function useReviewFile(id: string, name: string): string {
  const [shown, setShown] = useState({ key: '', url: '' });
  const key = name ? `${id}/${name}` : '';
  useEffect(() => {
    if (!key) return undefined;
    let dead = false;
    let url = '';
    reviewFile(id, name).then((blob) => {
      if (dead) return;
      url = URL.createObjectURL(blob);
      setShown({ key, url });
    }).catch(() => {});
    return () => { dead = true; if (url) URL.revokeObjectURL(url); };
  }, [id, name, key]);
  return shown.key === key ? shown.url : '';
}
