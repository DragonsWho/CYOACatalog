// Release date of a game ("when it first appeared in the wild"), as opposed to `created` (when it
// reached the catalog). Backfilled from first mentions (Reddit, 4chan, Wayback, Neocities…), so it
// carries a precision and a source. Spec: wiki/components/release-date-spec.md (private repo).
//
// Fields (proposed, not in the schema yet except release_date):
//   release_date            date   first appearance of the first version
//   release_date_precision  select month | half | before   ("before" = only "not later than")
//   release_date_source     text   reddit | fourchan | wayback | neocities | itch | github | archive | manual
//   release_date_ref        url    where the date was seen (post, thread, snapshot, upload log…)
//   latest_version_date     date   last meaningful update (typo fixes are not updates)

import { useEffect, useState } from 'react';

export type ReleasePrecision = 'day' | 'month' | 'half' | 'before';

export interface ReleaseInfo {
  date: string; // YYYY-MM-DD
  precision: ReleasePrecision;
  source?: string;
  ref?: string; // URL of the evidence
  updated?: string; // latest_version_date, YYYY-MM-DD
  updatedSource?: string;
  updatedRef?: string;
  flags?: string[]; // lab data only: fusion doubts (title-only match, conflict with a hand-set date…)
}

interface ReleaseFields {
  id?: string;
  release_date?: string;
  release_date_precision?: string;
  release_date_source?: string;
  release_date_ref?: string;
  latest_version_date?: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const parts = (d: string) => {
  const [y, m] = d.slice(0, 10).split('-').map(Number);
  return { y, m: m || 1 };
};

// Shown as the plain date of the source (first post, first snapshot…), no "~" / "or earlier": users
// read the source link themselves; the catalog only needs a chronological order. Precision stays in
// the data for sorting/review.
export function formatRelease(info: Pick<ReleaseInfo, 'date'>): string {
  return formatDay(info.date);
}

export const chipRelease = formatRelease;

export function formatUpdate(d: string): string {
  const { y, m } = parts(d);
  return `${MONTHS[m - 1]} ${y}`;
}

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

// Short name of where a date was seen, from the source key and the evidence URL:
// "r/nsfwcyoa", "4chan /tg/", "Wayback Machine", "Neocities upload log"…
export function sourceLabel(source?: string, ref?: string): string {
  const url = ref || '';
  switch (source) {
    case 'reddit': {
      const m = url.match(/reddit\.com\/r\/([^/]+)/i);
      return m ? `r/${m[1]}` : 'Reddit';
    }
    case 'fourchan': {
      const m = url.match(/^https?:\/\/[^/]+\/([a-z0-9]+)\/thread\//i);
      return m ? `4chan /${m[1]}/` : '4chan';
    }
    case 'wayback':
      return 'Wayback Machine';
    case 'webarchive': {
      // Non-Wayback web archives (archive.today family, arquivo.pt, ...): name the archive from the URL.
      const h = (url.match(/^https?:\/\/([^/]+)/i)?.[1] || '').replace(/^www\./, '');
      if (/^archive\.(ph|md|is|today|li|fo|vn)$/.test(h)) return 'archive.today';
      if (h.endsWith('arquivo.pt')) return 'Arquivo.pt';
      return h || 'web archive';
    }
    case 'neocities':
      if (url.includes('neocities.org/site/')) return 'Neocities upload log';
      if (url.includes('web.archive.org')) return 'Wayback Machine';
      return 'file date on the game site';
    case 'itch':
      return 'itch.io upload';
    case 'github':
      return 'GitHub commit';
    case 'archive':
      return url.includes('archive.org') ? 'CYOA Zip Archive' : 'image metadata';
    case 'cafe':
      return 'published on cyoa.cafe';
    case 'catalog':
      return 'date on the card';
    case 'allsync':
      return 'allsync archive changelog';
    case 'filedate':
      return 'page file date (allsync archive)';
    case 'sheet':
      return 'Interactive CYOA Index';
    case 'icc':
      return 'ICC Plus editor version in the save';
    case 'manual':
      return 'set by the author or a moderator';
    default:
      return host(url) || 'early mentions online';
  }
}

// "15 May 2022"
export function formatDay(d: string): string {
  const [y, m, day] = d.slice(0, 10).split('-').map(Number);
  return `${day} ${MONTHS[(m || 1) - 1]} ${y}`;
}

// One-line card tooltip: "First seen on 4chan /tg/ · Updated Mar 2024".
export function releaseTooltip(info: ReleaseInfo): string {
  const first = info.source === 'manual' ? 'Set by the author or a moderator' : `First seen on ${sourceLabel(info.source, info.ref)}`;
  const upd = info.updated && info.updated.slice(0, 7) > info.date.slice(0, 7) ? ` · Updated ${formatUpdate(info.updated)}` : '';
  return first + upd;
}

// Sort key; precision "before" sorts at its bound (it is the best we know).
export const releaseKey = (info?: ReleaseInfo) => (info ? info.date.slice(0, 10) : '');

export function fromFields(g: ReleaseFields): ReleaseInfo | undefined {
  if (!g.release_date) return undefined;
  const p = g.release_date_precision as ReleasePrecision | undefined;
  return {
    date: g.release_date.slice(0, 10),
    // Dates entered by hand (the only kind before the backfill) are exact.
    precision: p === 'month' || p === 'half' || p === 'before' || p === 'day' ? p : 'day',
    source: g.release_date_source || 'manual',
    ref: g.release_date_ref || undefined,
    updated: g.latest_version_date ? g.latest_version_date.slice(0, 10) : undefined,
  };
}

// Dev only: backfill results not yet written to PocketBase, served by the vite dev server from the
// harvester (vite.config.ts `releaseLabData`). Production never requests it.
export type LabReleaseMap = Record<string, ReleaseInfo>;
let labPromise: Promise<LabReleaseMap> | null = null;
export function loadLabReleases(): Promise<LabReleaseMap> {
  if (!import.meta.env.DEV) return Promise.resolve({});
  labPromise ??= fetch('/__lab/release-dates.json')
    .then((r) => (r.ok ? r.json() : { games: {} }))
    .then((j) => (j.games || {}) as LabReleaseMap)
    .catch(() => ({}));
  return labPromise;
}

// Release info for a game. In dev the lab data wins: it already folds in the card's own date.
export function useReleaseInfo(game: ReleaseFields): ReleaseInfo | undefined {
  const own = fromFields(game);
  const [lab, setLab] = useState<ReleaseInfo | undefined>(undefined);
  useEffect(() => {
    if (!import.meta.env.DEV || !game.id) return;
    let alive = true;
    loadLabReleases().then((m) => alive && setLab(m[game.id!]));
    return () => {
      alive = false;
    };
  }, [game.id]);
  return lab ?? own;
}

// Card chips for the "by release date" order: id → [chip label, tooltip].
export function releaseLabelsFor(
  games: ReleaseFields[],
  lab?: LabReleaseMap,
): Map<string, [string, string]> {
  const out = new Map<string, [string, string]>();
  games.forEach((g) => {
    const info = (g.id ? lab?.[g.id] : undefined) ?? fromFields(g);
    if (info && g.id) out.set(g.id, [chipRelease(info), releaseTooltip(info)]);
  });
  return out;
}
