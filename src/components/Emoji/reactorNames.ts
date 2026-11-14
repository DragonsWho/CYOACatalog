// Display names for reaction hover cards. Reactions store bare user ids; names are fetched lazily
// on hover, one getOne per id (users listRule is owner-only, viewRule is public), cached for the
// session. In-flight requests are shared so hovering several pills doesn't duplicate calls.

import { useEffect, useState } from 'react';
import { fetchProfile } from '../Shoutbox/shoutboxApi';

const names = new Map<string, string | null>();
const inflight = new Map<string, Promise<void>>();

function load(id: string): Promise<void> {
  if (names.has(id)) return Promise.resolve();
  let p = inflight.get(id);
  if (!p) {
    p = fetchProfile(id)
      .then((u) => { names.set(id, u ? (u.name || u.username || null) : null); })
      .finally(() => { inflight.delete(id); });
    inflight.set(id, p);
  }
  return p;
}

// Returns names for ids in order; unknown (deleted/failed) ids are skipped, pending ones are
// undefined until loaded so the card can show a placeholder count.
export function useReactorNames(ids: string[]): { list: string[]; pending: boolean } {
  const key = ids.join(',');
  const [, bump] = useState(0);

  useEffect(() => {
    let alive = true;
    const missing = ids.filter((id) => !names.has(id));
    if (missing.length) {
      void Promise.all(missing.map(load)).then(() => { if (alive) bump((n) => n + 1); });
    }
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const list: string[] = [];
  let pending = false;
  for (const id of ids) {
    if (!names.has(id)) { pending = true; continue; }
    const n = names.get(id);
    if (n) list.push(n);
  }
  return { list, pending };
}
