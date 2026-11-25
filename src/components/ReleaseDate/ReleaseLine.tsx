// "Released 15 May 2022 (4chan /tg/ ↗) · Updated Mar 2024" under the title block of the game page.
// Muted caption like "Also known as": reference info. The source opens the post/thread/snapshot the
// date came from.

import { Box, Link, Tooltip, Typography } from '@mui/material';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { formatDay, formatRelease, formatUpdate, sourceLabel, useReleaseInfo } from './releaseDate';

interface Props {
  game: {
    id?: string;
    release_date?: string;
    release_date_precision?: string;
    release_date_source?: string;
    release_date_ref?: string;
    latest_version_date?: string;
    original_link?: string;
  };
}

// Dev-only helper for manual review: Google's "About this result" panel (⋮) shows when Google first
// indexed the SITE (host), so it helps for games that have a host of their own.
function googleCheckUrl(link?: string): string | null {
  if (!import.meta.env.DEV || !link) return null;
  try {
    const u = new URL(link);
    return `https://www.google.com/search?q=${encodeURIComponent(`site:${u.host}${u.pathname.replace(/\/(index\.html?)?$/, '')}`)}`;
  } catch {
    return null;
  }
}

const strong = { color: 'text.primary', fontWeight: 600 } as const;

export default function ReleaseLine({ game }: Props) {
  const info = useReleaseInfo(game);
  if (!info) return null;
  // An update in the same month as the release is the release itself.
  const showUpdate = info.updated && info.updated.slice(0, 7) > info.date.slice(0, 7);
  const manual = info.source === 'manual';
  const label = sourceLabel(info.source, info.ref);
  return (
    <Typography variant="caption" component="p" sx={{ mb: 1, color: 'text.secondary', lineHeight: 1.4 }}>
      Released{' '}
      <Box component="b" sx={strong}>{formatRelease(info)}</Box>
      {!manual && (
        <>
          {' ('}
          {info.ref ? (
            <Link href={info.ref} target="_blank" rel="noopener noreferrer nofollow" color="inherit" underline="hover">
              {label}
              <OpenInNewIcon sx={{ fontSize: 11, ml: 0.25, verticalAlign: '-1px', opacity: 0.7 }} />
            </Link>
          ) : (
            label
          )}
          {')'}
        </>
      )}
      {showUpdate && (
        <>
          {' · '}Updated{' '}
          <Tooltip title={formatDay(info.updated!)} arrow enterTouchDelay={0}>
            <Box component="b" sx={{ ...strong, cursor: 'help' }}>{formatUpdate(info.updated!)}</Box>
          </Tooltip>
          {info.updatedRef && (
            <Link href={info.updatedRef} target="_blank" rel="noopener noreferrer nofollow" color="inherit" sx={{ ml: 0.25 }}>
              <OpenInNewIcon sx={{ fontSize: 11, verticalAlign: '-1px', opacity: 0.7 }} />
            </Link>
          )}
        </>
      )}
      {googleCheckUrl(game.original_link) && (
        <Link href={googleCheckUrl(game.original_link)!} target="_blank" rel="noopener noreferrer" sx={{ ml: 1, color: 'warning.light' }}>
          [lab: check in Google]
        </Link>
      )}
    </Typography>
  );
}
