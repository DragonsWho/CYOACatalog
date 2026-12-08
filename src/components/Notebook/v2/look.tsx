// Shared look of the new notebook pieces: the cheat menu's point bar colours (cheat_shim.js .bar),
// a one-line field that can be a textarea (no Chrome autofill row above the keyboard), a toast with Undo.

import { forwardRef, ReactNode, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { CSSProperties, KeyboardEvent as RKeyboardEvent } from 'react';
import { Box, ButtonBase, Typography } from '@mui/material';
import type { ButtonBaseProps } from '@mui/material';
import { fmt } from './format';

export const BAR_BG = 'rgba(14,14,14,.94)';
export const LINE = 'rgba(255,255,255,.10)';
// The surfaces read CSS variables with the old values as fallbacks: a container may retint everything in it
// (lab winTone sets them on the PC window); without the variables nothing changes.
export const BTN_BG = 'var(--nb-btn, rgba(255,255,255,.07))';
export const BTN_BD = 'var(--nb-btn-bd, rgba(255,255,255,.16))';
export const FG = '#dcdcdc';
export const PANEL_BG = 'var(--nb-panel, #151515)';
export const PANEL_BD = 'var(--nb-bd, #2b2b2b)';
export const FIELD_BG = 'var(--nb-field, #202020)';
export const ROW_BG = 'var(--nb-row, rgba(255,255,255,.05))';
export const MENU_BG = 'var(--nb-menu, #1c1c1c)';
export const RED = '#ef5350';
export const ORANGE = '#ffa726';
export const FAB_BG = '#7c1d2b'; // the cheat menu's dice button
export const Z = 1140;

// 34px square like the cheat bar's icon buttons
type SqProps = Omit<ButtonBaseProps, 'children'> & { children: ReactNode; label: string; red?: boolean };
export const SqBtn = forwardRef<HTMLButtonElement, SqProps>(
  function SqBtn({ children, label, sx, red, ...rest }, ref) {
    return (
      <ButtonBase ref={ref} aria-label={label} title={label} {...rest} sx={[{
        width: 34, height: 34, flexShrink: 0, borderRadius: '7px', color: red ? '#fff' : FG, fontSize: 22, fontWeight: 700, lineHeight: 1,
        bgcolor: red ? FAB_BG : BTN_BG, border: `1px solid ${red ? 'transparent' : BTN_BD}`, userSelect: 'none', WebkitUserSelect: 'none',
        WebkitTouchCallout: 'none', touchAction: 'manipulation', '&:active': { transform: 'scale(.94)' }, '& svg': { fontSize: 20 },
      }, ...(Array.isArray(sx) ? sx : sx ? [sx] : [])]}>{children}</ButtonBase>
    );
  },
);

// − / +: boxed like the cheat bar, or soft – only the sign, so the number in its colour leads (lab: softPM)
type PmProps = SqProps & { soft?: boolean; w?: number };
export const PmBtn = forwardRef<HTMLButtonElement, PmProps>(
  function PmBtn({ children, label, soft, w = 32, sx, red, ...rest }, ref) {
    const more = Array.isArray(sx) ? sx : sx ? [sx] : [];
    if (!soft) return <SqBtn ref={ref} label={label} red={red} {...rest} sx={[{ width: w, height: 32 }, ...more]}>{children}</SqBtn>;
    return (
      <ButtonBase ref={ref} aria-label={label} title={label} {...rest} sx={[{
        width: w, height: 34, flexShrink: 0, borderRadius: '8px', color: FG, opacity: 0.78, fontSize: 25, fontWeight: 500, lineHeight: 1,
        userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none', touchAction: 'manipulation',
        '&:active': { bgcolor: 'rgba(255,255,255,.14)', opacity: 1 },
      }, ...more]}>{children}</ButtonBase>
    );
  },
);

// One line of text. As a textarea (area) Chrome on Android shows no "key / card / address" row above
// the keyboard; Enter (or a newline from an IME / paste) never lands in the text, it calls onEnter.
export interface FieldProps {
  value: string;
  onChange: (v: string) => void;
  onEnter?: () => void;
  onKeyDown?: (e: RKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  area: boolean;
  grow?: boolean; // textarea wraps and grows up to 3 lines (the notebook line); otherwise one line
  maxLines?: number; // lab longText: grows up to exactly this many lines, then scrolls (the old cap showed 3½, the top one cut)
  // noteMulti (game lab): line breaks stay. Shift+Enter is a new line; plain Enter too when newline() says so (a phone
  // writing a note – its Add button saves), else Enter saves
  multi?: boolean;
  newline?: () => boolean;
  inputMode?: 'text' | 'decimal' | 'numeric';
  placeholder?: string;
  autoFocus?: boolean;
  label: string;
  enterHint?: 'enter' | 'done' | 'go' | 'next' | 'send';
  autoCapitalize?: string;
  style?: CSSProperties;
  inputRef?: (el: HTMLInputElement | HTMLTextAreaElement | null) => void;
  onFocus?: () => void;
  onBlur?: () => void;
}

export function Field({ value, onChange, onEnter, onKeyDown, area, grow, maxLines, multi, newline, inputMode, placeholder, autoFocus, label, enterHint = 'enter', autoCapitalize = 'off', style, inputRef, onFocus, onBlur }: FieldProps) {
  const ta = useRef<HTMLTextAreaElement | null>(null);
  // the growing textarea's height. Empty = one line: Chrome counts a wrapped placeholder in scrollHeight, and a
  // hint is no reason for two lines. Hidden (display: none – scrollHeight 0) = not measured: that used to leave
  // the field 0px tall once shown; the observer below measures it again when it gets a width.
  const fit = useCallback(() => {
    const el = ta.current;
    if (!el || !grow || !el.getClientRects().length) return;
    if (!el.value) { el.style.height = '22px'; el.style.overflowY = 'hidden'; return; }
    el.style.height = 'auto';
    if (!maxLines) { el.style.height = `${Math.min(el.scrollHeight, 3 * 22 + 12)}px`; return; }
    const max = maxLines * 22;
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    el.style.overflowY = el.scrollHeight > max + 1 ? 'auto' : 'hidden';
  }, [grow, maxLines]);
  useLayoutEffect(fit, [value, fit]);
  // a new width (the window resized, the field shown again) re-wraps the text: measure again
  useEffect(() => {
    const el = ta.current;
    if (!el || !grow) return undefined;
    let wd = -1;
    const ro = new ResizeObserver(() => { const n = el.clientWidth; if (n !== wd) { wd = n; fit(); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, [grow, fit]);
  const common = {
    value, placeholder, autoFocus, inputMode, enterKeyHint: enterHint, autoCapitalize, 'aria-label': label,
    autoComplete: 'off', autoCorrect: 'off', spellCheck: false, onFocus, onBlur,
    onKeyDown: (e: RKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      onKeyDown?.(e);
      if (e.defaultPrevented) return;
      if (e.key === 'Enter' && !e.shiftKey && !(e.nativeEvent as KeyboardEvent).isComposing && !(multi && newline?.())) { e.preventDefault(); onEnter?.(); }
    },
  };
  const css: CSSProperties = { font: 'inherit', fontSize: 16, color: 'inherit', background: 'transparent', border: 0, outline: 0, width: '100%', minWidth: 0, padding: 0, margin: 0, ...style };
  if (!area) {
    return <input {...common} ref={(el) => inputRef?.(el)} type="text" data-lpignore="true" data-1p-ignore="true" data-form-type="other" style={css} onChange={(e) => onChange(e.target.value)} />;
  }
  return (
    <textarea {...common} ref={(el) => { ta.current = el; inputRef?.(el); }} rows={1} wrap={grow ? 'soft' : 'off'} data-lpignore="true" data-1p-ignore="true" data-form-type="other"
      style={{ ...css, resize: 'none', ...(maxLines ? { overflowX: 'hidden', overflowWrap: 'anywhere' } : { overflow: 'hidden' }), lineHeight: '22px', display: 'block', whiteSpace: grow ? 'pre-wrap' : 'pre' }}
      onChange={(e) => {
        const v = e.target.value;
        if (!multi && v.includes('\n')) { onChange(v.replace(/\r?\n/g, ' ').replace(/\s+$/, '')); onEnter?.(); return; }
        onChange(v);
      }} />
  );
}

// A balance. Below zero it used to turn red, and a green currency then read as a red one (author, round 5).
// negMark: the colour stays; a red minus and a red underline under number+unit (negLine on their common box) say "over".
// One continuous line: a box-shadow on the wrapper, not text-decoration (that breaks between flex items).
export const negLine = { boxShadow: `inset 0 -2px 0 ${RED}`, pb: '3px' } as const;
// for plain text (inputs, inline previews)
export const negText = { textDecoration: `underline 2px ${RED}`, textUnderlineOffset: '3px', textDecorationSkipInk: 'none' } as const;
export function Num({ v, color, mark, size }: { v: number; color: string; mark: boolean; size: number }) {
  const neg = v < 0;
  return (
    <Box component="span" sx={{ fontWeight: 800, fontSize: size, lineHeight: 1, color: neg && !mark ? RED : color, fontVariantNumeric: 'tabular-nums' }}>
      {neg && mark && <span style={{ color: RED }}>−</span>}{fmt(neg && mark ? -v : v)}
    </Box>
  );
}

export interface ToastMsg { text: string; undo?: () => void; n: number }

// Toast inside a pinned layer (stays readable while zoomed), optional Undo.
export function ToastLine({ t, onDone }: { t: ToastMsg; onDone: () => void }) {
  const done = useRef(onDone);
  done.current = onDone;
  // counted from when the toast was made (t.n): it moves between layers (bar ↔ sheet) and remounts
  useEffect(() => {
    const left = t.n + (t.undo ? 6000 : 2400) - Date.now();
    const id = setTimeout(() => done.current(), Math.max(0, left));
    return () => clearTimeout(id);
  }, [t]);
  return (
    <Box role="status" sx={{
      mx: 'auto', mb: 1, px: 1.5, py: 0.75, width: 'fit-content', maxWidth: 'calc(100% - 24px)', display: 'flex', alignItems: 'center', gap: 1.5,
      bgcolor: '#0b0b0b', color: '#fff', border: '1px solid #333', borderRadius: '10px', boxShadow: '0 6px 20px rgba(0,0,0,.6)', pointerEvents: 'auto',
    }}>
      <Typography sx={{ fontSize: 13.5 }}>{t.text}</Typography>
      {t.undo && (
        <ButtonBase onClick={() => { t.undo?.(); done.current(); }} sx={{ color: '#90caf9', fontWeight: 700, fontSize: 13.5, px: 0.5, borderRadius: 1 }}>Undo</ButtonBase>
      )}
    </Box>
  );
}
