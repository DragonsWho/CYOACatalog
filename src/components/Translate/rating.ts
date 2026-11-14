import type { FilterMode } from '../../types';
import type { ProjectMeta } from './api';

// The site's SFW/NSFW switch (App). Optional: labs render the hub/desk without it → everything shown.
export type RatingProps = { filterMode?: FilterMode; onFilterModeChange?: (m: FilterMode) => void };

// Same rule as the catalogue: sfw hides NSFW/Extreme, nsfw shows only them. p.nsfw comes from the
// desk tags (tr_tags.go); unknown rating counts as NSFW on the server.
export const ratingFits = (p: ProjectMeta, mode: FilterMode | undefined) =>
  !mode || mode === 'all' || (mode === 'sfw' ? !p.nsfw : !!p.nsfw);
