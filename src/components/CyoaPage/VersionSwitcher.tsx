// Version switcher on the game page, the twin of LanguageSwitcher: pills by the title swap the game
// body in place; likes/comments/tags stay on the one card. Newest first; the default is the newest.
// Sits on one row with the language switcher; no note line under it (it made the page jump). The
// pill title (hover) carries the version date.
// See wiki/components/game-versions-spec.md.

import { Box, ToggleButton, ToggleButtonGroup } from '@mui/material';
import HistoryIcon from '@mui/icons-material/History';
import type { VersionOption } from './versions';

interface VersionSwitcherProps {
  options: VersionOption[];
  activeKey: string;
  onSelect: (key: string) => void;
}

function fmtDate(d?: string): string {
  if (!d) return '';
  const t = new Date(d.replace(' ', 'T'));
  return Number.isNaN(t.getTime()) ? '' : t.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
}

export default function VersionSwitcher({ options, activeKey, onSelect }: VersionSwitcherProps): JSX.Element | null {
  if (options.length < 2) return null;
  const active = options.find((o) => o.key === activeKey) ?? options[0];

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
      <HistoryIcon fontSize="small" sx={{ color: 'text.secondary' }} />
      <ToggleButtonGroup
        size="small"
        exclusive
        value={active.key}
        onChange={(_, v) => { if (v !== null) onSelect(v); }}
        aria-label="Game version"
      >
        {options.map((o, i) => (
          <ToggleButton
            key={o.key || '_latest'}
            value={o.key}
            title={[i === 0 ? 'Newest version' : '', fmtDate(o.date)].filter(Boolean).join(' · ') || undefined}
            sx={{ textTransform: 'none', py: 0.25, px: 1.25, lineHeight: 1.3 }}
          >
            {o.label}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
    </Box>
  );
}
