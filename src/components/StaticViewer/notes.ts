// Page notes = ordinary top-level comments of the game with `anchor` ({page, b: [x0,y0,x1,y1]} as
// page fractions). Same thread, moderation and notifications as any comment; the viewer just pins
// them to a spot. Until comments.anchor exists in the schema (site-private/PB/add_comment_anchor.py)
// the filter query fails → notes are reported unsupported and creation is hidden (Go would silently
// drop the anchor and post a plain comment).

import { authedFetch, commentsCollection } from '../../pocketbase/pocketbase';

export interface NoteAnchor { page: number; b: [number, number, number, number] }

export interface PageNote {
  id: string;
  content: string;
  created: string;
  anchor: NoteAnchor;
  deleted?: boolean;
  author: { id: string; username: string; name?: string; avatar?: string; collectionId?: string } | null;
  replies: number;
}

const FIELDS =
  'id,content,created,deleted,anchor,children,author,' +
  'expand.author.id,expand.author.collectionId,expand.author.username,expand.author.name,expand.author.avatar';

export async function fetchNotes(gameId: string): Promise<{ supported: boolean; notes: PageNote[] }> {
  try {
    const rows = await commentsCollection.getFullList({
      filter: `game = "${gameId}" && parent = "" && anchor != null && deleted != true`,
      expand: 'author',
      fields: FIELDS,
      sort: 'created',
      requestKey: `notes-${gameId}`,
    });
    const notes: PageNote[] = [];
    for (const r of rows as unknown as Record<string, unknown>[]) {
      const a = r.anchor as NoteAnchor | null;
      if (!a || !Array.isArray(a.b) || a.b.length !== 4) continue;
      const au = (r.expand as { author?: PageNote['author'] } | undefined)?.author ?? null;
      notes.push({
        id: String(r.id), content: String(r.content ?? ''), created: String(r.created ?? ''),
        anchor: a, author: au, replies: Array.isArray(r.children) ? r.children.length : 0,
      });
    }
    return { supported: true, notes };
  } catch {
    return { supported: false, notes: [] };
  }
}

export async function createNote(gameId: string, content: string, anchor: NoteAnchor): Promise<string> {
  const res = await authedFetch('/api/custom/comments', {
    method: 'POST',
    body: JSON.stringify({ game_id: gameId, content, anchor }),
  });
  if (!res.ok) {
    let msg = `Failed to post note (${res.status})`;
    try {
      const b = await res.json();
      if (b?.message) msg = b.message;
    } catch {
      // keep fallback
    }
    throw new Error(msg);
  }
  return (await res.json()).id as string;
}

export async function deleteNote(id: string): Promise<void> {
  const res = await authedFetch('/api/custom/comments/delete', {
    method: 'POST',
    body: JSON.stringify({ comment_id: id }),
  });
  if (!res.ok) throw new Error(`Failed to delete (${res.status})`);
}
