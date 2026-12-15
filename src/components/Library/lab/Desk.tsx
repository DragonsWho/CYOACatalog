// General notes of the favorites ("desk"): one mode – always editable, and the game links in it work.
// Plain text plus game links: type @ and a few letters to pick a game, or drop a card on the notes. A link is a
// non-editable chip inside the text (Backspace removes it whole); hover shows the game, a click opens it
// (Ctrl / middle click: a new tab). Stored as plain text with @[Title](id) mentions, like before.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Box, Paper, Typography } from '@mui/material';
import type { Game } from '../../../pocketbase/pocketbase';
import { MENTION_RE, mention } from './model';
import { useLibActions, useLibStore } from './store';
import { gameHref } from './ui';
import { Cover } from './Tier';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function chipEl(id: string, title: string): HTMLAnchorElement {
  const a = document.createElement('a');
  a.className = 'lib-ment';
  a.contentEditable = 'false';
  a.dataset.id = id;
  a.dataset.title = title;
  a.href = `/game/${id}`;
  a.textContent = title;
  return a;
}

// Text → the editor's DOM, shaped as Chrome shapes it itself (first line bare, then one <div> a line, an empty
// line = <div><br></div>), so typing and re-rendering agree.
function toHtml(text: string, games: ReadonlyMap<string, Game>): string {
  const line = (s: string) => {
    let out = '';
    let last = 0;
    for (const m of s.matchAll(MENTION_RE)) {
      out += esc(s.slice(last, m.index));
      const t = games.get(m[2])?.title ?? m[1];
      out += `<a class="lib-ment" contenteditable="false" data-id="${m[2]}" data-title="${esc(t)}" href="/game/${m[2]}">${esc(t)}</a>`;
      last = m.index! + m[0].length;
    }
    return out + esc(s.slice(last));
  };
  const ls = text.split('\n');
  return line(ls[0]) + ls.slice(1).map((l) => `<div>${l ? line(l) : '<br>'}</div>`).join('');
}

// The editor's DOM → text. A block starts a new line; a <br> that only holds an empty line open is not text.
function toText(root: Node): string {
  let out = '';
  const walk = (n: Node) => {
    n.childNodes.forEach((c) => {
      if (c.nodeType === Node.TEXT_NODE) out += (c.nodeValue ?? '').replace(/\u00a0/g, ' ');
      else if (c instanceof HTMLElement) {
        if (c.classList.contains('lib-ment')) out += mention({ id: c.dataset.id!, title: c.dataset.title || c.textContent || '' });
        else if (c.tagName === 'BR') { if (c.nextSibling || c.parentNode === root) out += '\n'; }
        else if (c.tagName === 'DIV' || c.tagName === 'P') { if (out) out += '\n'; walk(c); }
        else walk(c);
      }
    });
  };
  walk(root);
  return out;
}

// The list of games under the caret, or above it when the keyboard or the screen's edge leaves more room there.
function hitsAt({ y, top }: { y: number; top: number }) {
  const vv = window.visualViewport;
  const from = vv?.offsetTop ?? 0;
  const below = from + (vv?.height ?? window.innerHeight) - y - 12;
  const above = top - from - 12;
  return below < 200 && above > below ? { bottom: window.innerHeight - top + 4, maxHeight: above } : { top: y + 4, maxHeight: below };
}

const HOLDER = 'What to play next, authors to check, build ideas… Type @ and a name to link a game, or drop a card here.';

// `single`: one line of its own text (the folded notes window) – Enter hands it to onEnter, no line breaks.
export default function Desk({ pool, onOpen, value, onChange, single, onEnter, placeholder, minH = 120 }: {
  pool: Game[];
  onOpen?: (id: string) => void;
  value?: string;
  onChange?: (t: string) => void;
  single?: boolean;
  onEnter?: (t: string) => void;
  placeholder?: string;
  minH?: number;
}) {
  const { st, games, go } = useLibStore();
  const A = useLibActions();
  const text = value ?? st.desk;
  const setText = onChange ?? A.setDesk;
  const ed = useRef<HTMLDivElement | null>(null);
  const mine = useRef<string | null>(null); // the text this editor wrote last: no re-render for its own typing
  const [empty, setEmpty] = useState(!text.trim());
  const [q, setQ] = useState<{ text: string; x: number; y: number; top: number } | null>(null);
  const [hi, setHi] = useState(0);
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
  const open = onOpen ?? ((id: string) => go('game', id));

  // Outside changes (a dropped card, the sandbox reset) re-render; typing doesn't.
  useLayoutEffect(() => {
    if (!ed.current || text === mine.current) return;
    ed.current.innerHTML = toHtml(text, games);
    mine.current = text;
    setEmpty(!text.trim());
    setHover(null); // the chip under the pointer may be gone (a sent line, a reset)
  }, [text, games]);

  const hits = useMemo(() => {
    if (!q) return [];
    const s = q.text.toLowerCase();
    return pool.filter((g) => (g.title || '').toLowerCase().includes(s)).slice(0, 6);
  }, [q, pool]);
  useEffect(() => { if (q && q.text.includes(' ') && !hits.length) setQ(null); }, [q, hits.length]);

  const save = () => {
    const t = single ? toText(ed.current!).replace(/\n/g, ' ') : toText(ed.current!);
    mine.current = t;
    setText(t);
    setEmpty(!t.trim());
  };
  // "@" + letters right before the caret (game titles have spaces: up to 40 chars, closes when nothing matches)
  const findQuery = () => {
    const sel = window.getSelection();
    const n = sel?.anchorNode;
    if (!sel || !n || n.nodeType !== Node.TEXT_NODE || !sel.isCollapsed) return setQ(null);
    const m = /(?:^|[\s(])@([^@\n]{0,40})$/.exec((n.nodeValue ?? '').slice(0, sel.anchorOffset).replace(/\u00a0/g, ' '));
    if (!m) return setQ(null);
    const r = sel.getRangeAt(0).getBoundingClientRect();
    setQ({ text: m[1], x: r.left, y: r.bottom, top: r.top });
    setHi(0);
  };
  const insert = (g: Game) => {
    const sel = window.getSelection();
    const n = sel?.anchorNode;
    if (!sel || !n || n.nodeType !== Node.TEXT_NODE || !q) return;
    const end = sel.anchorOffset;
    const r = document.createRange();
    r.setStart(n, end - q.text.length - 1);
    r.setEnd(n, end);
    r.deleteContents();
    const sp = document.createTextNode('\u00a0');
    r.insertNode(sp);
    r.insertNode(chipEl(g.id, g.title || g.id));
    r.setStartAfter(sp);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    setQ(null);
    save();
  };

  const chipOf = (t: EventTarget) => (t instanceof Element ? (t.closest('.lib-ment') as HTMLElement | null) : null);
  const newTab = (id: string) => window.open(gameHref(games.get(id) ?? { id }), '_blank', 'noopener');
  const hoverGame = hover ? games.get(hover.id) : undefined;

  return (
    <Box sx={{ position: 'relative', height: '100%', display: 'flex', flexDirection: 'column' }}>
      <Box ref={ed} contentEditable suppressContentEditableWarning data-nb-nograb data-empty={empty || undefined} role="textbox" aria-multiline={!single} aria-label={single ? 'Add a note' : 'My notes'}
        onInput={() => { save(); findQuery(); }}
        onKeyUp={(e) => { if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) findQuery(); }}
        onBlur={() => setTimeout(() => setQ(null), 150)}
        onKeyDown={(e) => {
          if (single && e.key === 'Enter' && !(q && hits.length)) { e.preventDefault(); onEnter?.(toText(ed.current!).replace(/\n/g, ' ')); return; }
          if (!q || !hits.length) return;
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => (h + 1) % hits.length); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => (h - 1 + hits.length) % hits.length); }
          if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); insert(hits[hi]); }
          if (e.key === 'Escape') setQ(null);
        }}
        onPaste={(e) => { e.preventDefault(); document.execCommand('insertText', false, single ? e.clipboardData.getData('text/plain').replace(/\s*\n\s*/g, ' ') : e.clipboardData.getData('text/plain')); }}
        onClick={(e) => {
          const c = chipOf(e.target);
          if (!c) return;
          e.preventDefault();
          setHover(null);
          if (e.ctrlKey || e.metaKey) newTab(c.dataset.id!);
          else open(c.dataset.id!);
        }}
        onAuxClick={(e) => { const c = chipOf(e.target); if (c && e.button === 1) { e.preventDefault(); newTab(c.dataset.id!); } }}
        onMouseOver={(e) => { const c = chipOf(e.target); if (c) { const r = c.getBoundingClientRect(); setHover({ id: c.dataset.id!, x: r.left, y: r.bottom }); } }}
        onMouseOut={(e) => { if (chipOf(e.target)) setHover(null); }}
        sx={{
          flex: 1, minHeight: single ? 0 : minH, outline: 'none', cursor: 'text', fontSize: 'var(--nb-font, 14px)', borderRadius: '8px', bgcolor: 'var(--nb-field, #262626)',
          ...(single
            ? { whiteSpace: 'nowrap', overflowX: 'auto', overflowY: 'hidden', scrollbarWidth: 'none', lineHeight: '30px', height: 32, px: 1.25 }
            : { whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowY: 'auto', scrollbarWidth: 'thin', lineHeight: 1.65, px: 1.25, py: 1 }),
          border: '1px solid transparent', '&:focus': { borderColor: 'rgba(255,255,255,.18)' },
          '&[data-empty]::before': {
            content: JSON.stringify(placeholder ?? HOLDER),
            color: 'text.disabled', pointerEvents: 'none', position: 'absolute', left: 11, right: 11, top: single ? 1 : 9,
            ...(single ? { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } : {}),
          },
          '& .lib-ment': {
            display: 'inline-block', px: 0.75, mx: '1px', borderRadius: '6px', lineHeight: 1.5, fontSize: 'calc(var(--nb-font, 14px) - 1px)', textDecoration: 'none', cursor: 'pointer',
            bgcolor: 'rgba(79,195,247,.14)', color: '#9fdcff', '&:hover': { bgcolor: 'rgba(79,195,247,.26)', textDecoration: 'underline' },
          },
        }} />
      {q && hits.length > 0 && (
        <Paper elevation={10} sx={{ position: 'fixed', left: Math.max(8, Math.min(q.x, window.innerWidth - 300)), width: 280, zIndex: 1500, py: 0.5, bgcolor: '#2a2a2a', backgroundImage: 'none', overflowY: 'auto', ...hitsAt(q) }}>
          {hits.map((g, i) => (
            <Box key={g.id} onMouseDown={(e) => { e.preventDefault(); insert(g); }}
              sx={{ display: 'flex', gap: 1, alignItems: 'center', px: 1, py: 0.5, cursor: 'pointer', bgcolor: i === hi ? 'action.selected' : undefined, '&:hover': { bgcolor: 'action.hover' } }}>
              <Cover g={g} w={28} />
              <Box sx={{ minWidth: 0 }}>
                <Typography noWrap sx={{ fontSize: 13 }}>{g.title}</Typography>
                <Typography noWrap sx={{ fontSize: 11, color: 'text.disabled' }}>{g.expand?.authors?.map((a) => a.name).join(', ')}</Typography>
              </Box>
            </Box>
          ))}
        </Paper>
      )}
      {hover && hoverGame && (
        <Paper elevation={12} sx={{ position: 'fixed', left: Math.min(hover.x, window.innerWidth - 200), top: hover.y + 6, width: 180, p: 1, zIndex: 1500, bgcolor: '#3b3b3b', pointerEvents: 'none' }}>
          <Cover g={hoverGame} w={162} />
          <Typography sx={{ fontSize: 13, fontWeight: 600, mt: 0.75, lineHeight: 1.25 }}>{hoverGame.title}</Typography>
          <Typography noWrap sx={{ fontSize: 11, color: 'text.secondary' }}>{hoverGame.expand?.authors?.map((a) => a.name).join(', ')}</Typography>
          <Typography sx={{ fontSize: 10.5, color: 'text.disabled', mt: 0.5 }}>Click – open · Ctrl+click – new tab</Typography>
        </Paper>
      )}
    </Box>
  );
}
