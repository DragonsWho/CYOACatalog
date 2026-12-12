// The home catalog bar look (FeedModeControls toggleGroupSx) for the favorites row: the same
// rounded pills, so favorites read as part of the catalog. On the site both would share one style.

import { alpha } from '@mui/material';
import type { SxProps, Theme } from '@mui/material';

export const barButtonSx = (theme: Theme, compact = false) => ({
  borderRadius: '10px',
  px: compact ? 1.1 : 1.5,
  py: 0.5,
  border: 0,
  color: theme.palette.text.secondary,
  textTransform: 'none' as const,
  bgcolor: alpha(theme.palette.primary.main, 0.05),
  '&.Mui-selected': {
    bgcolor: alpha(theme.palette.primary.main, 0.15),
    color: theme.palette.text.primary,
    fontWeight: 600,
    '&:hover': { bgcolor: alpha(theme.palette.primary.main, 0.2) },
  },
  '&:hover': { bgcolor: alpha(theme.palette.primary.main, 0.1) },
});

export const barGroupSx = (theme: Theme, compact = false): SxProps<Theme> => ({
  '& .MuiToggleButton-root': barButtonSx(theme, compact),
});

// The search fields of the home panel (HomePage fieldSx / textFieldSx).
export const fieldSx = (theme: Theme): SxProps<Theme> => ({
  p: '2px 4px',
  display: 'flex',
  alignItems: 'center',
  width: '100%',
  backgroundColor: theme.palette.mode === 'dark' ? alpha(theme.palette.common.white, 0.05) : alpha(theme.palette.common.black, 0.03),
  borderRadius: 3,
  transition: 'box-shadow 0.2s, background-color 0.2s',
  border: '1px solid transparent',
  '&:hover': {
    backgroundColor: theme.palette.mode === 'dark' ? alpha(theme.palette.common.white, 0.08) : alpha(theme.palette.common.black, 0.05),
  },
  '&:focus-within': {
    backgroundColor: theme.palette.background.paper,
    boxShadow: theme.shadows[2],
    borderColor: theme.palette.primary.main,
  },
});

export const textFieldSx: SxProps<Theme> = {
  flex: 1,
  '& .MuiOutlinedInput-root': { '& fieldset': { border: 'none' }, padding: '0 8px !important', minHeight: '44px' },
  '& .MuiInputBase-input': { padding: '8px 0 !important', fontSize: '1rem' },
  '& .MuiInputBase-input::placeholder': { fontSize: '0.95rem', opacity: 0.6 },
};
