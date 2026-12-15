// Catalog state vocabulary: types of the three axes (filter / sort / seed) and reading them from
// the URL. Separate from FeedModeControls because both the catalog page and the header sheet row
// use it, and a module exporting both a component and constants breaks hot reload.

// Three independent axes. `feed` = nothing pressed: activity feed with bumps and updates. The other
// sorts are explicit user choices; once chosen, bumps leave the ordering (they asked about
// something else).
export type SortKey = 'feed' | 'fresh' | 'top' | 'talk' | 'released';

// "By release date" order + year filter. Off in production until release dates are backfilled
// into PocketBase (wiki: release-date-spec); on in dev so the button can be tried.
export const RELEASE_SORT = true; // dates backfilled to PB 24.11 (author OK)

// Release-year filter (`year` param): a year, or `old` = before OLD_BEFORE. Works with every order
// and seed ("most liked of 2023", "random from 2018"). While set, it replaces the period.
export const OLD_BEFORE = 2016;
export const readYear = (params: URLSearchParams): string => {
  const y = params.get('year') || '';
  return y === 'old' || /^20\d\d$/.test(y) ? y : '';
};
// [from, to) bounds for the PB filter / client filter; null = no year filter.
export const yearRange = (year: string): [string, string] | null => {
  if (!year) return null;
  if (year === 'old') return ['0000-01-01', `${OLD_BEFORE}-01-01`];
  return [`${year}-01-01`, `${Number(year) + 1}-01-01`];
};
export type PeriodKey = 'all' | 'week' | 'month' | 'year';
export type FormatKey = 'all' | 'img' | 'link';
// Seed: while active, sort doesn't apply — the order IS the answer.
export type SeedKey = 'none' | 'semantic' | 'random';
export type DirKey = 'desc' | 'asc';

export const PERIOD_SHORT: Record<PeriodKey, string> = {
  all: 'All',
  week: 'Week',
  month: 'Month',
  year: 'Year',
};

export const SORT_TIP: Record<Exclude<SortKey, 'feed'>, [string, string]> = {
  fresh: ['Newest in the catalogue — no bumps', 'Oldest in the catalogue'],
  top: ['Most liked', 'Least liked'],
  talk: ['Discussed', 'Least discussed'],
  released: ['Release date — newest games first', 'Release date — classics first'],
};

// Reads the same URL params as the catalog page.
export const readSeed = (params: URLSearchParams): SeedKey => {
  const sem = params.get('sem') || '';
  if (sem.trim().length >= 2) return 'semantic';
  return params.get('seed') === 'random' ? 'random' : 'none';
};

// Period when the URL names none. "Most liked" defaults to the month: all-time top is the same
// handful of old games forever. An explicit `period=all` keeps all-time.
// A release year replaces the period: "liked this month" inside "released in 2023" is ~empty.
export const defaultPeriod = (params: URLSearchParams): PeriodKey =>
  params.get('sort') === 'top' && readSeed(params) === 'none' && !readYear(params) ? 'month' : 'all';

export const readPeriod = (params: URLSearchParams): PeriodKey => {
  if (readYear(params)) return 'all';
  const p = params.get('period');
  return p === 'all' || p === 'week' || p === 'month' || p === 'year' ? p : defaultPeriod(params);
};

export const readSort = (params: URLSearchParams): SortKey => {
  const s = params.get('sort');
  return s === 'fresh' || s === 'top' || s === 'talk' || (RELEASE_SORT && s === 'released') ? s : 'feed';
};

export const readFormat = (params: URLSearchParams): FormatKey => {
  const f = params.get('format');
  return f === 'img' || f === 'link' ? f : 'all';
};
