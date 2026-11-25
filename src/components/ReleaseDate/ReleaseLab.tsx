// /release-lab (dev only): the catalog in "by release date" order over backfill results that are not
// in PocketBase yet (served by vite, see releaseLabData in vite.config.ts). Same controls row and
// cards as the home page; the order and filters run on the client here, in production they are the
// PB query in HomePage (sort=released). Cards open the real game page, which shows the release line
// from the same lab data in dev.

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Box, Collapse, Container, CircularProgress, Typography, alpha, useTheme } from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import FeedModeControls from '../Home/FeedModeControls';
import { readYear, yearRange } from '../Home/feedParams';
import GameGrid from '../Search/GameGrid';
import { CATALOG_GAME_FIELDS, Game, gamesCollectionPublic } from '../../pocketbase/pocketbase';
import { LabReleaseMap, ReleaseInfo, fromFields, loadLabReleases, releaseLabelsFor } from './releaseDate';

const PAGE = 60;

const SOURCE_NAME: Record<string, string> = {
  reddit: 'Reddit', fourchan: '4chan', wayback: 'Wayback', neocities: 'Neocities', itch: 'itch.io',
  github: 'GitHub', archive: 'Collector archive', manual: 'Set by hand',
};
const PRECISION_NAME: Record<string, string> = {
  day: 'exact', month: '±1 month', half: '±6 months', before: '"or earlier" only',
};

// `embedded`: the home page in dev renders just the grid here in the release order (prod PB has no
// backfilled dates yet, so its own query would come back nearly empty).
export default function ReleaseLab({ embedded = false }: { embedded?: boolean }) {
  const theme = useTheme();
  const [params, setParams] = useSearchParams();
  const [games, setGames] = useState<Game[] | null>(null);
  const [lab, setLab] = useState<LabReleaseMap>({});
  const [shown, setShown] = useState(PAGE);
  const [statsOpen, setStatsOpen] = useState(false);
  // Lab-only: games whose fusion raised flags (title-only match, conflicts with a hand-set date…).
  const flagged = params.get('flagged') === '1';

  // The lab opens in the release order (the home page opens in the feed).
  useEffect(() => {
    if (!embedded && !params.get('sort')) {
      const next = new URLSearchParams(params);
      next.set('sort', 'released');
      setParams(next, { replace: true });
    }
  }, [embedded, params, setParams]);

  useEffect(() => {
    loadLabReleases().then(setLab);
    gamesCollectionPublic
      .getFullList<Game>({
        batch: 500,
        sort: '-created',
        expand: 'authors,tags',
        fields: `${CATALOG_GAME_FIELDS},img_or_link`,
      })
      .then(setGames)
      .catch(() => setGames([]));
  }, []);

  const sort = params.get('sort') || 'released';
  const dir = params.get('dir') === 'asc' ? 'asc' : 'desc';
  const format = params.get('format') || 'all';
  const year = readYear(params);

  const infoOf = useMemo(() => {
    const m = new Map<string, ReleaseInfo>();
    (games ?? []).forEach((g) => {
      const info = lab[g.id] ?? fromFields(g);
      if (info) m.set(g.id, info);
    });
    return m;
  }, [games, lab]);

  const list = useMemo(() => {
    if (!games) return [];
    const yr = sort === 'released' ? yearRange(year) : null;
    const out = games.filter((g) => {
      if (format !== 'all' && (g as unknown as { img_or_link?: string }).img_or_link !== format) return false;
      if (flagged && !lab[g.id]?.flags?.length) return false;
      if (sort !== 'released') return true;
      const info = infoOf.get(g.id);
      if (!info) return false;
      return !yr || (info.date >= yr[0] && info.date < yr[1]);
    });
    if (sort === 'released') {
      const sign = dir === 'asc' ? 1 : -1;
      out.sort((a, b) => sign * infoOf.get(a.id)!.date.localeCompare(infoOf.get(b.id)!.date));
    }
    return out;
  }, [games, infoOf, sort, dir, format, year, flagged, lab]);

  useEffect(() => setShown(PAGE), [sort, dir, format, year, flagged]);

  const visible = list.slice(0, shown);
  const labels = useMemo(
    () => {
      if (sort !== 'released') return undefined;
      const m = releaseLabelsFor(visible, lab);
      // Flag view: the reason goes into the chip tooltip.
      if (flagged) m.forEach((v, id) => m.set(id, [v[0], `${v[1]} — FLAGS: ${(lab[id]?.flags ?? []).join(', ')}`]));
      return m;
    },
    [sort, visible, lab, flagged],
  );

  const stats = useMemo(() => {
    const total = games?.length ?? 0;
    const byPrec = new Map<string, number>();
    const bySrc = new Map<string, number>();
    const byYear = new Map<string, number>();
    let updated = 0;
    infoOf.forEach((i) => {
      byPrec.set(i.precision, (byPrec.get(i.precision) ?? 0) + 1);
      const s = i.source || 'manual';
      bySrc.set(s, (bySrc.get(s) ?? 0) + 1);
      const y = i.date.slice(0, 4);
      byYear.set(y, (byYear.get(y) ?? 0) + 1);
      if (i.updated && i.updated.slice(0, 7) > i.date.slice(0, 7)) updated += 1;
    });
    return { total, dated: infoOf.size, byPrec, bySrc, byYear, updated };
  }, [games, infoOf]);

  const maxYear = Math.max(1, ...stats.byYear.values());

  return (
    <Container
      maxWidth={false}
      disableGutters
      sx={embedded ? {} : { maxWidth: '2200px', mx: 'auto', px: { xs: 1, sm: 2, md: 3 }, pb: 2 }}
    >
      {!embedded && (<>
      {/* Lab-only strip: what the backfill found. Not part of the user-facing design. */}
      <Box
        sx={{
          mt: 2, mb: 2, mx: 'auto', maxWidth: 1080, px: 2, py: 1.25, borderRadius: 2,
          border: `1px dashed ${alpha(theme.palette.warning.main, 0.5)}`,
          bgcolor: alpha(theme.palette.warning.main, 0.05),
        }}
      >
        <Box
          component="button"
          type="button"
          onClick={() => setStatsOpen((v) => !v)}
          sx={{ all: 'unset', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 1, width: '100%' }}
        >
          <Typography variant="body2" sx={{ color: 'warning.light', fontWeight: 600 }}>
            Release date lab
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
            {games ? `${stats.dated} of ${stats.total} games dated · ${stats.updated} with a later update` : 'loading…'}
          </Typography>
          <Box
            component="span"
            role="button"
            onClick={(e) => {
              e.stopPropagation();
              const next = new URLSearchParams(params);
              if (flagged) next.delete('flagged'); else next.set('flagged', '1');
              setParams(next, { replace: true });
            }}
            sx={{
              px: 1, py: 0.25, borderRadius: '8px', fontSize: 13, cursor: 'pointer',
              bgcolor: flagged ? alpha(theme.palette.warning.main, 0.25) : alpha(theme.palette.warning.main, 0.08),
              color: 'warning.light',
            }}
          >
            {flagged ? 'Showing flagged only' : `Flagged: ${Object.values(lab).filter((i) => i.flags?.length).length}`}
          </Box>
          <ExpandMoreIcon fontSize="small" sx={{ color: 'text.secondary', transform: statsOpen ? 'none' : 'rotate(-90deg)', transition: 'transform .2s' }} />
        </Box>
        <Collapse in={statsOpen}>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr 2fr' }, gap: 2, mt: 1.5 }}>
            <Box>
              <Typography variant="caption" color="text.secondary">Precision</Typography>
              {[...stats.byPrec.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => (
                <Typography key={k} variant="body2">{PRECISION_NAME[k] ?? k}: <b>{n}</b></Typography>
              ))}
            </Box>
            <Box>
              <Typography variant="caption" color="text.secondary">Source of the date</Typography>
              {[...stats.bySrc.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => (
                <Typography key={k} variant="body2">{SOURCE_NAME[k] ?? k}: <b>{n}</b></Typography>
              ))}
            </Box>
            <Box>
              <Typography variant="caption" color="text.secondary">Games per release year</Typography>
              <Box sx={{ display: 'flex', alignItems: 'flex-end', gap: '3px', height: 72, mt: 0.5 }}>
                {[...stats.byYear.entries()].sort().map(([y, n]) => (
                  <Box key={y} title={`${y}: ${n}`} sx={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
                    <Box sx={{ width: '100%', height: `${(n / maxYear) * 56}px`, minHeight: 2, borderRadius: '3px 3px 0 0', bgcolor: alpha(theme.palette.primary.main, 0.6) }} />
                    <Typography sx={{ fontSize: 9, color: 'text.secondary' }}>{y.slice(2)}</Typography>
                  </Box>
                ))}
              </Box>
            </Box>
          </Box>
        </Collapse>
      </Box>

      <Box sx={{ mb: 2, display: 'flex', justifyContent: 'center' }}>
        <Box sx={{ width: '100%', maxWidth: 820 }}>
          <FeedModeControls />
        </Box>
      </Box>
      </>)}

      {!games ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress size={28} /></Box>
      ) : (
        <>
          <GameGrid games={visible} releaseLabels={labels} />
          {shown < list.length && (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
              <Box
                component="button"
                type="button"
                onClick={() => setShown((n) => n + PAGE)}
                sx={{
                  all: 'unset', cursor: 'pointer', px: 2, py: 0.75, borderRadius: '10px',
                  bgcolor: alpha(theme.palette.primary.main, 0.1), color: 'text.primary', fontSize: 14,
                  '&:hover': { bgcolor: alpha(theme.palette.primary.main, 0.18) },
                }}
              >
                Show more ({list.length - shown})
              </Box>
            </Box>
          )}
          {sort === 'released' && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', textAlign: 'center', py: 2 }}>
              {list.length === 0
                ? 'No games with a known release date match these filters.'
                : `Only games with a known release date are listed (${stats.total - stats.dated} more in the catalogue without one).`}
            </Typography>
          )}
        </>
      )}
    </Container>
  );
}
