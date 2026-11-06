// WYSIWYG view and editing of a line's HTML: formatting shows as in the game and the
// text is edited in place; tags and attributes the reader doesn't touch stay as they are. It renders
// on the desk's own origin, so only markup from a short safe list is shown this way: anything else
// (links, images, comments, event handlers, url()/position styles) → richSafe() (text.ts) null, and
// the caller keeps the raw HTML editor for that line.
// With a palette the editor gets a toolbar: bold / italic / underline (also Ctrl+B / I / U), text
// colours as swatches (the caller orders them: this line's original, recent, the game's), more colours
// and a custom one in a popover, clear formatting.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Box, Divider, IconButton, Popover, Stack, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import FormatBoldIcon from '@mui/icons-material/FormatBold';
import FormatItalicIcon from '@mui/icons-material/FormatItalic';
import FormatUnderlinedIcon from '@mui/icons-material/FormatUnderlined';
import FormatClearIcon from '@mui/icons-material/FormatClear';
import FormatColorTextIcon from '@mui/icons-material/FormatColorText';
import { richSafe } from './text';
import { useT } from './i18n';

interface Props {
  value: string;
  onChange?: (html: string) => void;
  readOnly?: boolean;
  placeholder?: string;
  maxHeight?: number;
  palette?: string[]; // editing toolbar with these colours offered
  onColor?: (c: string) => void; // a colour was put on text (the caller remembers it)
  autoFocus?: boolean; // focus with the caret at the end (the phone sheet opens straight into typing)
}

const SWATCHES = 6;

// Chrome writes the editor's own look into the text when it merges blocks (a span with the desk's
// font-size / letter-spacing) and wraps lines in <div> on phones. Keep only styles the line already had
// (plus toolbar colours), and turn new <div>s back into line breaks when the line had none.
function styleDecls(html: string): Set<string> {
  const out = new Set<string>();
  for (const m of html.matchAll(/style\s*=\s*"([^"]*)"/gi)) {
    for (const d of m[1].split(';')) { const n = normDecl(d); if (n) out.add(n); }
  }
  return out;
}
function normDecl(d: string): string {
  const i = d.indexOf(':');
  return i < 0 ? '' : `${d.slice(0, i).trim().toLowerCase()}:${d.slice(i + 1).trim().replace(/\s+/g, ' ')}`;
}
function cleanEdited(html: string, origin: string): string {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const had = styleDecls(origin);
  for (const el of Array.from(tpl.content.querySelectorAll<HTMLElement>('[style]'))) {
    const keep = (el.getAttribute('style') || '').split(';').map((d) => d.trim()).filter((d) => {
      const n = normDecl(d);
      return n && (/^(color|background-color):/.test(n) || had.has(n));
    });
    if (keep.length) el.setAttribute('style', keep.join('; '));
    else el.removeAttribute('style');
  }
  for (const el of Array.from(tpl.content.querySelectorAll('span'))) {
    if (!el.attributes.length) el.replaceWith(...Array.from(el.childNodes));
  }
  if (!/<div[\s>]/i.test(origin)) {
    for (const el of Array.from(tpl.content.querySelectorAll('div')).reverse()) {
      if (el.childNodes.length === 1 && el.firstChild?.nodeName === 'BR') el.firstChild.remove(); // empty-line placeholder
      if (el.previousSibling) el.before(document.createElement('br'));
      el.replaceWith(...Array.from(el.childNodes));
    }
  }
  return tpl.innerHTML;
}
const MARKS = [
  ['bold', FormatBoldIcon, 'Bold (Ctrl+B)', '굵게 (Ctrl+B)'],
  ['italic', FormatItalicIcon, 'Italic (Ctrl+I)', '기울임 (Ctrl+I)'],
  ['underline', FormatUnderlinedIcon, 'Underline (Ctrl+U)', '밑줄 (Ctrl+U)'],
] as const;

function Swatch({ c, onPick, size = 18 }: { c: string; onPick: (c: string) => void; size?: number }) {
  return (
    <Tooltip title={c}>
      <Box component="button" type="button" aria-label={c} onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(c)}
        sx={{ width: size, height: size, p: 0, flexShrink: 0, cursor: 'pointer', bgcolor: c, borderRadius: 0.5, border: 1, borderColor: (th) => alpha(th.palette.text.primary, 0.35), '&:hover': { outline: 2, outlineColor: 'warning.main' } }} />
    </Tooltip>
  );
}

export default function RichText({ value, onChange, readOnly, placeholder, maxHeight = 320, palette, onColor, autoFocus }: Props) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const own = useRef<string | null>(null); // what we last reported: our own keystroke, keep the caret
  const origin = useRef(value); // the text as it came in, before this editing
  const saved = useRef<Range | null>(null); // the selection while a toolbar popover has the focus
  const [on, setOn] = useState<Record<string, boolean>>({});
  const [more, setMore] = useState<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || (own.current !== null && value === own.current)) return;
    el.innerHTML = richSafe(value) ?? '';
    origin.current = value;
    own.current = null;
  }, [value]);

  useEffect(() => {
    if (!autoFocus || readOnly) return undefined;
    // after the sheet's own focus handling; a pick is a fresh tap, so the phone may open its keyboard
    const id = window.setTimeout(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      const s = window.getSelection();
      if (s) { s.selectAllChildren(el); s.collapseToEnd(); }
    }, 80);
    return () => window.clearTimeout(id);
  }, [autoFocus, readOnly]);

  // Phone keyboards send Enter without a usable keydown: catch the paragraph at beforeinput
  // (native only, React's onBeforeInput is a different event) so it is a line break, not a <div>.
  useEffect(() => {
    const el = ref.current;
    if (!el || readOnly) return undefined;
    const onBefore = (e: InputEvent) => {
      if (e.inputType !== 'insertParagraph') return;
      e.preventDefault();
      if (!document.execCommand('insertLineBreak')) document.execCommand('insertHTML', false, '<br>');
    };
    el.addEventListener('beforeinput', onBefore);
    return () => el.removeEventListener('beforeinput', onBefore);
  }, [readOnly]);

  const emit = () => {
    const el = ref.current;
    if (!el) return;
    own.current = cleanEdited(el.innerHTML, origin.current);
    onChange?.(own.current);
  };

  // The selection inside the editor: kept for the popover, and the B / I / U buttons show its state.
  const tools = !readOnly && !!palette;
  useEffect(() => {
    if (!tools) return undefined;
    const onSel = () => {
      const el = ref.current;
      const s = window.getSelection();
      if (!el || !s || !s.rangeCount || !el.contains(s.anchorNode)) return;
      saved.current = s.getRangeAt(0).cloneRange();
      setOn(Object.fromEntries(MARKS.map(([cmd]) => [cmd, document.queryCommandState(cmd)])));
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
  }, [tools]);

  const exec = (cmd: string, arg?: string) => {
    const el = ref.current;
    if (!el) return;
    if (document.activeElement !== el) {
      el.focus();
      const s = window.getSelection();
      if (s && saved.current) { s.removeAllRanges(); s.addRange(saved.current); }
    }
    // <b>/<i>/<u> as tags; a colour as <span style="color:…">, the form the games use
    document.execCommand('styleWithCSS', false, cmd === 'foreColor' ? 'true' : 'false');
    document.execCommand(cmd, false, arg);
    emit();
  };
  const paint = (c: string) => { exec('foreColor', c); onColor?.(c); setMore(null); };
  const paintNow = useRef(paint);
  paintNow.current = paint;
  // The native colour picker reports every step while it is open: take the colour once it closes.
  // A ref callback: the popover mounts its content a render later than this component.
  const custom = useCallback((inp: HTMLInputElement | null) => {
    if (inp) inp.addEventListener('change', () => paintNow.current(inp.value));
  }, []);

  const box = (
    <Box
      ref={ref}
      contentEditable={!readOnly}
      suppressContentEditableWarning
      role={readOnly ? undefined : 'textbox'}
      aria-multiline={readOnly ? undefined : true}
      data-placeholder={placeholder}
      onInput={emit}
      // Plain text only: formatting pasted from elsewhere would bring foreign tags into the game.
      onPaste={(e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); }}
      onDrop={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (!document.execCommand('insertLineBreak')) document.execCommand('insertHTML', false, '<br>');
      }}
      sx={{
        px: 1.25, py: 1, borderRadius: 1, border: 1, typography: 'body2', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        maxHeight, overflow: 'auto', contain: 'paint', outline: 'none',
        bgcolor: (th) => alpha(th.palette.text.primary, 0.06), color: 'text.primary',
        borderColor: (th) => (readOnly ? 'transparent' : alpha(th.palette.text.primary, 0.28)),
        ...(readOnly ? {} : {
          cursor: 'text', minHeight: '3.2em',
          '&:hover': { borderColor: (th) => alpha(th.palette.text.primary, 0.5) },
          '&:focus': { borderColor: 'warning.main', boxShadow: (th) => `0 0 0 1px ${th.palette.warning.main}` },
        }),
        '& p, & h1, & h2, & h3, & h4, & h5, & h6, & ul, & ol, & blockquote': { m: 0 },
        '& p + p': { mt: '0.6em' },
        '& h1, & h2, & h3, & h4, & h5, & h6': { fontSize: '1.1em', fontWeight: 700 },
        '& hr': { border: 0, borderTop: 1, borderColor: 'divider', my: 0.75 },
        '&:empty::before': { content: 'attr(data-placeholder)', color: 'text.disabled' },
      }}
    />
  );
  if (!tools) return box;

  const shown = palette.slice(0, SWATCHES);
  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mb: 0.5, flexWrap: 'wrap', rowGap: 0.5 }}>
        {MARKS.map(([cmd, Icon, en, ko]) => (
          <Tooltip key={cmd} title={t(en, ko)}>
            <IconButton size="small" aria-pressed={!!on[cmd]} onMouseDown={(e) => e.preventDefault()} onClick={() => exec(cmd)}
              sx={{ p: 0.4, borderRadius: 1, ...(on[cmd] ? { bgcolor: 'action.selected' } : {}) }}>
              <Icon fontSize="small" />
            </IconButton>
          </Tooltip>
        ))}
        <Divider orientation="vertical" flexItem sx={{ mx: 0.25 }} />
        <Tooltip title={t('Text colour: select words, then click a colour. The original’s colours come first.', '글자색: 단어를 고르고 색을 누르세요. 원문의 색이 먼저 나와요.')}>
          <FormatColorTextIcon fontSize="small" sx={{ color: 'text.secondary' }} />
        </Tooltip>
        {shown.map((c) => <Swatch key={c} c={c} onPick={paint} />)}
        <Tooltip title={t('More colours', '다른 색')}>
          <IconButton size="small" onMouseDown={(e) => e.preventDefault()} onClick={(e) => setMore(e.currentTarget)} sx={{ p: 0.25, borderRadius: 1, typography: 'caption' }}>
            {palette.length > SWATCHES ? `+${palette.length - SWATCHES}` : '…'}
          </IconButton>
        </Tooltip>
        <Divider orientation="vertical" flexItem sx={{ mx: 0.25 }} />
        <Tooltip title={t('Clear formatting of the selected words', '고른 단어의 서식 지우기')}>
          <IconButton size="small" onMouseDown={(e) => e.preventDefault()} onClick={() => exec('removeFormat')} sx={{ p: 0.4, borderRadius: 1 }}>
            <FormatClearIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Stack>
      {box}
      {/* the editor keeps the focus (and its selection) while the popover is open */}
      <Popover open={!!more} anchorEl={more} onClose={() => setMore(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        disableAutoFocus disableEnforceFocus disableRestoreFocus slotProps={{ paper: { sx: { p: 1.25, maxWidth: 300 } } }}>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.75 }}>
          {palette.length ? t('Colours of this game, most used first', '이 게임의 색 (많이 쓴 순)') : t('No colours in this game yet', '이 게임에는 아직 색이 없어요')}
        </Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(8, 24px)', gap: 0.75 }}>
          {palette.map((c) => <Swatch key={c} c={c} onPick={paint} size={24} />)}
        </Box>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mt: 1.25 }}>
          <Box component="input" type="color" ref={custom} defaultValue={palette[0]?.startsWith('#') ? palette[0].slice(0, 7) : '#ffcc00'}
            sx={{ width: 32, height: 24, p: 0, border: 0, bgcolor: 'transparent', cursor: 'pointer' }} />
          <Typography variant="caption" color="text.secondary">{t('Another colour…', '다른 색 고르기…')}</Typography>
        </Stack>
      </Popover>
    </Box>
  );
}
