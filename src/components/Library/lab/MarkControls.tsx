import { Box, ToggleButton, Tooltip, alpha, useTheme } from '@mui/material';
import FavoriteIcon from '@mui/icons-material/Favorite';
import BookmarkIcon from '@mui/icons-material/Bookmark';
import AssignmentTurnedInIcon from '@mui/icons-material/AssignmentTurnedIn';
import CollectionsBookmarkIcon from '@mui/icons-material/CollectionsBookmark';
import { barButtonSx } from './bar';
import { Filters, Mark, MarkState, marks, nextMark } from './filters';
import { PINK, WANT } from './ui';

const labels = {
  liked: ['Liked', 'Not liked'],
  want: ['Want to play', 'Not in Want to play'],
  built: ['Has a build', 'No build'],
};
export const markLabel = (key: Mark, value: MarkState) => labels[key][value === '-1' ? 1 : 0];
const icons = { liked: FavoriteIcon, want: BookmarkIcon, built: AssignmentTurnedInIcon };

interface Props {
  filters: Filters;
  want: boolean;
  built: boolean;
  all: boolean;
  liked?: boolean;   // false for guests: a like needs an account
  compact: boolean;
  onChange: (key: Mark | 'all') => void;
}

export function MarkControls({ filters, want, built, all, liked = true, compact, onChange }: Props) {
  const theme = useTheme();
  const sx = barButtonSx(theme, compact);
  const colors = { liked: PINK, want: WANT, built: theme.palette.success.light };
  return (
    <Box role="group" aria-label="My games" sx={{ display: 'flex', gap: 0.5 }}>
      <Tooltip title={all ? 'Back to catalog' : 'All saved games, including notes and ratings'}>
        <ToggleButton size="small" value="library" aria-label="All saved" selected={all} onClick={() => onChange('all')} sx={sx}>
          <CollectionsBookmarkIcon fontSize="small" />
        </ToggleButton>
      </Tooltip>
      {marks.map((key) => {
        if ((key === 'want' && !want) || (key === 'built' && !built) || (key === 'liked' && !liked)) return null;
        const Icon = icons[key];
        const state = filters[key];
        const excluded = state === '-1';
        const color = excluded ? theme.palette.error.light : colors[key];
        const next = nextMark(state);
        const label = markLabel(key, state);
        const tip = state ? `${label} · Click for ${next ? labels[key][1] : 'off'}` : labels[key][0];
        return (
          <Tooltip key={key} title={tip}>
            <ToggleButton size="small" value={key} aria-label={label} selected={!!state} onClick={() => onChange(key)}
              sx={{ ...sx, '&.Mui-selected': { color, bgcolor: alpha(color, 0.16), '&:hover': { bgcolor: alpha(color, 0.24) } } }}>
              <Box sx={{ position: 'relative', display: 'flex', ...(excluded && {
                '&::after': { content: '""', position: 'absolute', top: 9, left: -2, width: 24, height: 2,
                  bgcolor: 'currentColor', transform: 'rotate(-45deg)', boxShadow: '0 0 0 1.5px #252525' },
              }) }}>
                <Icon fontSize="small" />
              </Box>
            </ToggleButton>
          </Tooltip>
        );
      })}
    </Box>
  );
}
