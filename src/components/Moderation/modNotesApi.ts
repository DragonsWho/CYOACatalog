// mod_notes API + per-browser "seen" marks (see ModThread).
import { pb } from '../../pocketbase/pocketbase';

export type ModNoteKind = 'review' | 'ticket';

export interface ModNote {
  id: string;
  kind: ModNoteKind;
  target: string;
  author: string;
  author_name: string;
  text: string;
  created: string;
}

export interface ModNoteCount {
  n: number;
  last: string;
  last_author: string;
  last_text: string;
}

export async function fetchModNoteCounts(kind: ModNoteKind): Promise<Record<string, ModNoteCount>> {
  try {
    const res = await pb.send(`/api/mod-notes/counts?kind=${kind}`, { method: 'GET' });
    return res?.counts ?? {};
  } catch {
    return {};
  }
}

const seenKey = (kind: string, target: string) => `modnotes-seen:${kind}:${target}`;

export function modNotesSeen(kind: string, target: string): string {
  try { return localStorage.getItem(seenKey(kind, target)) || ''; } catch { return ''; }
}

export function markSeen(kind: string, target: string, last: string) {
  try { if (last) localStorage.setItem(seenKey(kind, target), last); } catch { /* private mode */ }
}
