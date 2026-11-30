// The markup's own controls, cut from the notebook's cloth (Notebook/v2/look): same surfaces, borders, radii and
// type sizes. One shape per job, so a screen full of them stays readable:
//   Btn  – an action (7px corners; primary = the site's red)      Chip – a value to take (a pill)
//   Seg  – a choice of one (joined cells)                         Fld  – typing
//   Row  – a labelled line of a form (the label stands in a column on the left, not on a line of its own)

import { ReactNode, forwardRef } from 'react';
import { Box, ButtonBase, Typography } from '@mui/material';
import type { SxProps, Theme } from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import LockOutlined from '@mui/icons-material/LockOutlined';
import BlockOutlined from '@mui/icons-material/BlockOutlined';
import Percent from '@mui/icons-material/Percent';
import Numbers from '@mui/icons-material/Numbers';
import NotesOutlined from '@mui/icons-material/Notes';
import LocalOfferOutlined from '@mui/icons-material/LocalOfferOutlined';
import LinkOutlined from '@mui/icons-material/Link';
import TrendingUp from '@mui/icons-material/TrendingUp';
import ExposureOutlined from '@mui/icons-material/ExposureOutlined';
import RadioButtonChecked from '@mui/icons-material/RadioButtonChecked';
import LibraryAddCheckOutlined from '@mui/icons-material/LibraryAddCheckOutlined';
import WorkspacesOutlined from '@mui/icons-material/WorkspacesOutlined';
import { BTN_BD, BTN_BG, FG, FIELD_BG, Field, ORANGE, PANEL_BD, RED } from '../Notebook/v2/look';

export const ACCENT = '#fc3447'; // theme primary
export const INFO = '#64b5f6';   // "look here": pointers, links to a place in the game
export const OK = '#81c784';
export const WARN = ORANGE;
export const BAD = RED;
export const DIM = 'rgba(255,255,255,.62)';

const touch = { touchAction: 'manipulation', userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' } as const;

export type BtnKind = 'plain' | 'primary' | 'danger' | 'info' | 'ghost';
interface BtnProps {
  children?: ReactNode; icon?: ReactNode; onClick?: () => void; kind?: BtnKind; on?: boolean; off?: boolean;
  small?: boolean; label?: string; grow?: boolean; sx?: SxProps<Theme>;
}
// label: for an icon-only button (also its tooltip)
export const Btn = forwardRef<HTMLButtonElement, BtnProps>(function Btn({ children, icon, onClick, kind = 'plain', on, off, small, label, grow, sx }, ref) {
  const h = small ? 28 : 34;
  const look = kind === 'primary' ? { bgcolor: ACCENT, color: '#fff', border: '1px solid transparent' }
    : kind === 'danger' ? { bgcolor: on ? 'rgba(239,83,80,.22)' : 'transparent', color: '#ef9a9a', border: `1px solid ${on ? BAD : 'rgba(239,83,80,.4)'}` }
      : kind === 'info' ? { bgcolor: on ? 'rgba(100,181,246,.2)' : 'rgba(100,181,246,.07)', color: '#90caf9', border: `1px solid ${on ? INFO : 'rgba(100,181,246,.45)'}` }
        : kind === 'ghost' ? { bgcolor: 'transparent', color: on ? '#fff' : DIM, border: '1px solid transparent' }
          : { bgcolor: on ? 'rgba(255,255,255,.14)' : BTN_BG, color: on ? '#fff' : FG, border: `1px solid ${on ? 'rgba(255,255,255,.5)' : BTN_BD}` };
  return (
    <ButtonBase ref={ref} onClick={onClick} disabled={off} aria-label={label} title={label} aria-pressed={on} sx={[{
      height: h, minWidth: h, px: children ? (small ? 0.9 : 1.1) : 0, gap: 0.5, borderRadius: '7px', fontSize: small ? 12.5 : 13.5, fontWeight: 700, lineHeight: 1,
      flexShrink: 0, whiteSpace: 'nowrap', ...(grow ? { flex: 1, minWidth: 0 } : {}), ...look, ...touch,
      opacity: off ? 0.35 : 1, '&:active': { transform: 'scale(.96)' }, '& svg': { fontSize: small ? 16 : 18, flexShrink: 0 },
    }, ...(Array.isArray(sx) ? sx : sx ? [sx] : [])]}>{icon}{children}</ButtonBase>
  );
});

// a value offered for one tap: a name read off the card, a price, a unit
export function Chip({ children, onClick, on, icon }: { children: ReactNode; onClick: () => void; on?: boolean; icon?: ReactNode }) {
  return (
    <ButtonBase onClick={onClick} sx={{
      height: 28, px: 1.1, gap: 0.5, borderRadius: 99, fontSize: 13, flexShrink: 0, whiteSpace: 'nowrap', maxWidth: '100%', color: on ? '#fff' : FG,
      bgcolor: on ? 'rgba(255,255,255,.14)' : BTN_BG, border: `1px solid ${on ? 'rgba(255,255,255,.5)' : BTN_BD}`, ...touch, '& svg': { fontSize: 15 },
    }}>{icon}<Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{children}</Box></ButtonBase>
  );
}

export function Seg<T extends string | number>({ value, onChange, options, small, grow }: { value: T; onChange: (v: T) => void; options: [T, ReactNode][]; small?: boolean; grow?: boolean }) {
  return (
    <Box sx={{ display: 'inline-flex', borderRadius: '7px', overflow: 'hidden', border: `1px solid ${BTN_BD}`, flexShrink: 0, ...(grow ? { display: 'flex', flex: 1, minWidth: 0 } : {}) }}>
      {options.map(([v, l], i) => {
        const on = value === v;
        return (
          <ButtonBase key={String(v)} onClick={() => onChange(v)} aria-pressed={on} sx={{
            height: small ? 26 : 32, px: 1.1, gap: 0.5, fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap',
            // a stretched one shares its width: a label that does not fit goes onto two lines, it is never cut off
            ...(grow ? { flex: '1 1 auto', minWidth: 0, height: 'auto', minHeight: small ? 26 : 32, px: 0.75, py: '3px', whiteSpace: 'normal', lineHeight: 1.15, textAlign: 'center' } : {}),
            color: on ? '#fff' : DIM, bgcolor: on ? 'rgba(255,255,255,.16)' : 'transparent', borderLeft: i ? `1px solid ${BTN_BD}` : 0, ...touch, '& svg': { fontSize: 16 },
          }}>{l}</ButtonBase>
        );
      })}
    </Box>
  );
}

// the notebook's field (a textarea underneath: Chrome on Android shows no key / card / address row over the keyboard)
export function Fld({ value, onChange, placeholder, label, w, numeric, onEnter, autoFocus, lines }: {
  value: string; onChange: (v: string) => void; placeholder?: string; label: string; w?: number; numeric?: boolean; onEnter?: () => void; autoFocus?: boolean; lines?: number;
}) {
  return (
    <Box sx={{
      ...(w ? { width: w, flexShrink: 0 } : { flex: 1, minWidth: 0 }), minHeight: 34, boxSizing: 'border-box', display: 'flex', alignItems: 'center', bgcolor: FIELD_BG,
      border: '1px solid rgba(255,255,255,.2)', borderRadius: '8px', px: 1, py: lines ? '5px' : 0, '&:focus-within': { borderColor: 'rgba(255,255,255,.6)' },
    }}>
      <Field area value={value} onChange={onChange} onEnter={onEnter ?? (() => (document.activeElement as HTMLElement | null)?.blur?.())} placeholder={placeholder} label={label}
        inputMode={numeric ? 'decimal' : 'text'} enterHint="done" autoFocus={autoFocus} grow={!!lines} maxLines={lines} style={{ fontSize: 15, textAlign: numeric ? 'center' : undefined }} />
    </Box>
  );
}

export function Label({ children, sx }: { children: ReactNode; sx?: SxProps<Theme> }) {
  return <Typography sx={[{ fontSize: 10.5, fontWeight: 800, letterSpacing: 0.6, textTransform: 'uppercase', color: 'text.secondary', lineHeight: 1.2 }, ...(Array.isArray(sx) ? sx : sx ? [sx] : [])]}>{children}</Typography>;
}

// one line of a form: the label in a 52px column, the controls (one or more lines of them) to the right
export function Row({ label, children, top }: { label: string; children: ReactNode; top?: boolean }) {
  return (
    <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start', py: 0.9, ...(top ? {} : { borderTop: `1px solid ${PANEL_BD}` }) }}>
      <Label sx={{ width: 46, flexShrink: 0, pt: '11px' }}>{label}</Label>
      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 0.6 }}>{children}</Box>
    </Box>
  );
}

// a row of chips or buttons that wraps onto more lines: a sideways scroller hid what did not fit from a mouse (no
// scrollbar, no swipe) – users saw two reasons of three. max: a long list (every group of the game) scrolls down.
export function Strip({ children, max }: { children: ReactNode; max?: number }) {
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.6, alignItems: 'center', minWidth: 0, ...(max ? { maxHeight: max, overflowY: 'auto', overscrollBehavior: 'contain' } : {}) }}>{children}</Box>
  );
}

export function Tick({ on }: { on: boolean }) {
  return (
    <Box sx={{ width: 18, height: 18, borderRadius: '5px', flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: `1.5px solid ${on ? ACCENT : 'rgba(255,255,255,.45)'}`, bgcolor: on ? ACCENT : 'transparent', color: '#fff' }}>
      {on && <CheckIcon sx={{ fontSize: 15 }} />}
    </Box>
  );
}

// a small state mark: "waits for a check", "only you", "sample"
export function Tag({ children, color = DIM }: { children: ReactNode; color?: string }) {
  return <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', height: 18, px: 0.7, borderRadius: '5px', fontSize: 10.5, fontWeight: 800, letterSpacing: 0.3, textTransform: 'uppercase', color, border: `1px solid ${color}`, opacity: 0.9, whiteSpace: 'nowrap', flexShrink: 0 }}>{children}</Box>;
}

const RULE_ICON: Record<string, typeof LockOutlined> = { requires: LockOutlined, excludes: BlockOutlined, cost_mod: Percent, limit: Numbers, cost_give: LocalOfferOutlined, limit_mod: ExposureOutlined, force: LinkOutlined, scale: TrendingUp };
export function RuleIcon({ k, size = 15 }: { k: string; size?: number }) {
  const I = RULE_ICON[k] ?? NotesOutlined;
  return <I sx={{ fontSize: size, verticalAlign: '-3px' }} />;
}
export const hasRuleIcon = (k: string) => k in RULE_ICON;

// a group by its rule: one of them / up to N / no limit
export function GroupIcon({ max, size = 15 }: { max: number; size?: number }) {
  const I = max === 1 ? RadioButtonChecked : max > 1 ? LibraryAddCheckOutlined : WorkspacesOutlined;
  return <I sx={{ fontSize: size, verticalAlign: '-3px' }} />;
}
