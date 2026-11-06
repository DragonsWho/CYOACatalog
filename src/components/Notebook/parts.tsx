// Notebook building blocks: keypad, currency editor ("why is it −12"), journal rows, notes, the
// composer with its live preview, and the @-mention input.

import { Fragment, KeyboardEvent, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Box, ButtonBase, Chip, IconButton, InputBase, Menu, MenuItem, Stack, Tooltip, Typography, alpha, useTheme } from '@mui/material';
import CasinoOutlined from '@mui/icons-material/CasinoOutlined';
import CallSplit from '@mui/icons-material/CallSplit';
import MoreHoriz from '@mui/icons-material/MoreHoriz';
import PushPin from '@mui/icons-material/PushPin';
import PushPinOutlined from '@mui/icons-material/PushPinOutlined';
import CheckCircle from '@mui/icons-material/CheckCircle';
import RadioButtonUnchecked from '@mui/icons-material/RadioButtonUnchecked';
import NorthEast from '@mui/icons-material/NorthEast';
import Backspace from '@mui/icons-material/BackspaceOutlined';
import { authorsCollectionPublic, gamesCollectionPublic } from '../../pocketbase/pocketbase';
import { evalExpr } from '../StaticViewer3/tracker';
import { Intent, parseLine } from './parse';
import {
  Currency, Ev, GameMeta, JournalItem, Note, Ref, RunState, chipToken, fmt, round2, segments, signed,
} from './store';

export const coarse = () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
export function buzz(ms = 10) { try { navigator.vibrate?.(ms); } catch { /* no haptics */ } }

export function ago(t: number): string {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d`;
  return new Date(t).toLocaleDateString();
}

// ---------------------------------------------------------------- keypad

// Own keypad on touch screens: the OS keyboard would cover the sheet AND the prices on the page.
// Entry: "-35" spend, "+10" gain, "=12" or "12" set.
export function Keypad({ entry, setEntry, onDone, ok }: { entry: string; setEntry: (s: string) => void; onDone: () => void; ok: boolean }) {
  const theme = useTheme();
  const keys = ['7', '8', '9', '−', '4', '5', '6', '+', '1', '2', '3', '=', '0', '.', '⌫', '✓'];
  const press = (k: string) => {
    buzz(6);
    if (k === '⌫') setEntry(entry.slice(0, -1));
    else if (k === '✓') { if (ok) onDone(); }
    else if (k === '−' || k === '+' || k === '=') setEntry((k === '−' ? '-' : k) + entry.replace(/^[-+=]/, ''));
    else setEntry(entry + k);
  };
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 0.75 }} role="group" aria-label="Keypad">
      {keys.map((k) => (
        <ButtonBase
          key={k} onClick={() => press(k)} disabled={k === '✓' && !ok}
          aria-label={k === '⌫' ? 'Delete' : k === '✓' ? 'Apply' : k}
          sx={{
            height: 46, borderRadius: 2, fontSize: 20, fontWeight: 600,
            bgcolor: k === '✓' ? (ok ? 'primary.main' : 'action.disabledBackground') : /[−+=]/.test(k) ? alpha(theme.palette.primary.main, 0.14) : 'action.hover',
            color: k === '✓' ? 'primary.contrastText' : 'text.primary',
          }}
        >
          {k === '⌫' ? <Backspace fontSize="small" /> : k}
        </ButtonBase>
      ))}
    </Box>
  );
}

export function entryResult(cur: number, entry: string): number | null {
  const e = entry.trim().replace(/^[−–—]/, '-');
  if (!e || e === '-' || e === '+' || e === '=') return null;
  if (e.startsWith('=')) return evalExpr(e.slice(1));
  if (/^[+\-*/]/.test(e)) return evalExpr(`(${cur})${e}`);
  return evalExpr(e);
}

// ---------------------------------------------------------------- currency editor

// What moved this balance: the last events that touched it, each with a jump to its place.
export function whyOf(st: RunState, cur: string): { ev: Ev; delta: number }[] {
  const out: { ev: Ev; delta: number }[] = [];
  for (const j of st.journal) {
    if (j.undone) continue;
    const e = j.ev;
    if (e.k === 'pick') for (const c of e.costs) if (c.cur === cur) out.push({ ev: e, delta: c.delta });
    if (e.k === 'adj' && e.cur === cur) out.push({ ev: e, delta: e.delta });
  }
  return out.reverse();
}

export function CurrencyEditor({ st, cur, onApply, onSetStart, onRename, onJump, compact }: {
  st: RunState; cur: Currency;
  onApply: (delta: number) => void; onSetStart: (v: number) => void; onRename: (n: string) => void;
  onJump: (page: number, b: number[]) => void; compact?: boolean;
}) {
  const [entry, setEntry] = useState('');
  const [startMode, setStartMode] = useState(cur.start === 0 && cur.value <= 0 && whyOf(st, cur.id).length <= 1);
  const [name, setName] = useState(cur.name);
  const touch = coarse();
  const base = startMode ? cur.start : cur.value;
  const res = entryResult(base, entry);
  const ok = res !== null && Number.isFinite(res);
  const apply = () => {
    if (!ok) return;
    if (startMode) onSetStart(round2(res!)); else onApply(round2(res! - cur.value));
    setEntry('');
    setStartMode(false);
  };
  const why = whyOf(st, cur.id).slice(0, compact ? 3 : 6);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!touch) inputRef.current?.focus(); }, [touch, startMode]);
  return (
    <Box>
      <Stack direction="row" alignItems="baseline" spacing={1}>
        <InputBase
          value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== cur.name && onRename(name)}
          inputProps={{ 'aria-label': 'Currency name', maxLength: 40 }}
          sx={{ fontWeight: 700, fontSize: 15, flex: 1, minWidth: 0 }}
        />
        <Typography sx={{ fontSize: 28, fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: cur.value < 0 ? 'error.main' : 'text.primary' }}>
          {fmt(cur.value)}
        </Typography>
        <ButtonBase onClick={() => { setStartMode((v) => !v); setEntry(''); }} sx={{ borderRadius: 1, px: 0.5 }}>
          <Typography variant="caption" color={startMode ? 'primary' : 'text.secondary'} sx={{ textDecoration: 'underline dotted' }}>
            of {fmt(cur.start)}
          </Typography>
        </ButtonBase>
      </Stack>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>
        {startMode ? 'Starting amount – what the game gives you at the beginning.' : 'Type −35 to spend, +10 to gain, =12 to set.'}
      </Typography>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
        {!startMode && <ButtonBase onClick={() => { buzz(); onApply(-1); }} sx={stepSx} aria-label="Minus one">−1</ButtonBase>}
        <Box sx={{ flex: 1, px: 1.25, py: 0.75, borderRadius: 2, bgcolor: 'action.hover', display: 'flex', alignItems: 'center', minHeight: 40 }}>
          {touch ? (
            <Typography sx={{ flex: 1, fontVariantNumeric: 'tabular-nums', color: entry ? 'text.primary' : 'text.disabled' }}>{entry || (startMode ? 'start amount' : '−35 / +10 / =12')}</Typography>
          ) : (
            <InputBase
              inputRef={inputRef} value={entry} onChange={(e) => setEntry(e.target.value)} sx={{ flex: 1 }}
              placeholder={startMode ? 'start amount' : '−35 / +10 / =12'}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } }}
              inputProps={{ 'aria-label': startMode ? 'Starting amount' : 'Change by', inputMode: 'decimal' }}
            />
          )}
          {ok && <Typography variant="body2" color="text.secondary" sx={{ ml: 1, whiteSpace: 'nowrap' }}>→ {fmt(round2(startMode ? res! + (cur.value - cur.start) : res!))}</Typography>}
        </Box>
        {!startMode && <ButtonBase onClick={() => { buzz(); onApply(1); }} sx={stepSx} aria-label="Plus one">+1</ButtonBase>}
      </Stack>
      {touch && <Keypad entry={entry} setEntry={setEntry} onDone={apply} ok={ok} />}
      {why.length > 0 && (
        <Box sx={{ mt: 1.5 }}>
          <Typography variant="overline" color="text.secondary" sx={{ lineHeight: 1.5 }}>Why {fmt(cur.value)}</Typography>
          {why.map(({ ev, delta }) => (
            <ButtonBase
              key={ev.id + delta} disabled={ev.k !== 'pick'} onClick={() => ev.k === 'pick' && onJump(ev.page, ev.b)}
              sx={{ display: 'flex', width: '100%', justifyContent: 'flex-start', gap: 1, py: 0.5, px: 0.5, borderRadius: 1, textAlign: 'left' }}
            >
              <Typography sx={{ width: 52, flexShrink: 0, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: delta < 0 ? 'error.light' : 'success.light' }}>{signed(delta)}</Typography>
              <Typography variant="body2" noWrap sx={{ flex: 1 }}>{ev.k === 'pick' ? (ev.label || 'Choice') : 'by hand'}</Typography>
              {ev.k === 'pick' && <Typography variant="caption" color="text.secondary">p.{ev.page + 1} <NorthEast sx={{ fontSize: 12, verticalAlign: -1 }} /></Typography>}
            </ButtonBase>
          ))}
          <Typography variant="caption" color="text.secondary">Started with {fmt(cur.start)}</Typography>
        </Box>
      )}
    </Box>
  );
}
const stepSx = { width: 48, height: 40, borderRadius: 2, bgcolor: 'action.selected', fontWeight: 700, fontSize: 16 } as const;

// ---------------------------------------------------------------- journal

export function JournalRow({ item, st, onJump, onUndo, onFork }: {
  item: JournalItem; st: RunState; onJump: (page: number, b: number[]) => void; onUndo: () => void; onFork: () => void;
}) {
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const e = item.ev;
  const curName = (id: string | null) => st.currencies.find((c) => c.id === id)?.name ?? '';
  let icon: ReactNode = '•';
  let main: ReactNode = null;
  let side: ReactNode = null;
  if (e.k === 'pick') {
    icon = <Box component="span" sx={{ color: 'success.main', fontWeight: 900 }}>✓</Box>;
    main = e.label || 'Choice';
    side = e.costs.length ? e.costs.map((c, i) => <Box key={i} component="span" sx={{ color: c.delta < 0 ? 'error.light' : 'success.light', ml: 0.75, whiteSpace: 'nowrap' }}>{signed(c.delta)} {curName(c.cur)}</Box>) : <Box component="span" sx={{ color: 'text.disabled' }}>free</Box>;
  } else if (e.k === 'roll') {
    icon = '🎲';
    main = <><Box component="b" sx={{ fontSize: 17 }}>{e.total}</Box> <Box component="span" sx={{ color: 'text.secondary' }}>{e.f}{e.parts.length > 1 ? ` [${e.parts.join(' ')}]` : ''}</Box></>;
  } else if (e.k === 'note') {
    icon = '📝';
    main = <Box component="span" sx={{ whiteSpace: 'pre-wrap' }}>{e.text}</Box>;
  } else if (e.k === 'adj') {
    icon = '±';
    main = <>{curName(e.cur)} by hand</>;
    side = <Box component="span" sx={{ color: e.delta < 0 ? 'error.light' : 'success.light' }}>{signed(e.delta)}</Box>;
  }
  const inherited = e.run !== st.run.id;
  return (
    <Stack
      direction="row" alignItems="flex-start" spacing={1}
      sx={{ py: 0.75, px: 1, borderRadius: 1.5, opacity: item.undone ? 0.45 : 1, '&:hover .jr-more': { opacity: 1 } }}
    >
      <Box sx={{ width: 20, textAlign: 'center', flexShrink: 0, lineHeight: '22px' }}>{icon}</Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" sx={{ lineHeight: '22px', textDecoration: item.undone ? 'line-through' : 'none', wordBreak: 'break-word' }}>
          {main}{side && <Typography component="span" variant="body2" sx={{ fontWeight: 700 }}> {side}</Typography>}
        </Typography>
        {(e.k === 'pick' || inherited) && (
          <Typography variant="caption" color="text.secondary">
            {e.k === 'pick' && <ButtonBase onClick={() => onJump(e.page, e.b)} sx={{ font: 'inherit', color: 'text.secondary', textDecoration: 'underline dotted', borderRadius: 0.5 }}>p.{e.page + 1} ↗</ButtonBase>}
            {inherited && <>{e.k === 'pick' ? ' · ' : ''}from parent run</>}
          </Typography>
        )}
      </Box>
      <IconButton className="jr-more" size="small" onClick={(ev) => setMenu(ev.currentTarget)} sx={{ opacity: coarse() ? 0.7 : 0, mt: -0.25 }} aria-label="Entry actions">
        <MoreHoriz fontSize="small" />
      </IconButton>
      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)}>
        <MenuItem onClick={() => { setMenu(null); onUndo(); }}>{item.undone ? 'Bring back' : 'Take back'}</MenuItem>
        <MenuItem onClick={() => { setMenu(null); onFork(); }}><CallSplit fontSize="small" sx={{ mr: 1 }} />Branch from here</MenuItem>
      </Menu>
    </Stack>
  );
}

// ---------------------------------------------------------------- composer (run)

export function intentPreview(it: Intent): string | null {
  if (it.k === 'roll') return `🎲 Roll ${it.f}`;
  if (it.k === 'adj') return `${it.cur.name} ${fmt(it.cur.value)} → ${fmt(it.to)}  (${signed(it.delta)})`;
  if (it.k === 'set') return `${it.cur.name} ${fmt(it.cur.value)} → ${fmt(it.to)}`;
  if (it.k === 'ambiguous') return 'Which one?';
  if (it.k === 'note') return null;
  return null;
}

export function RunComposer({ st, onIntent, onDice, lastDice }: {
  st: RunState | null; onIntent: (it: Intent, pick?: Currency) => void; onDice: () => void; lastDice: string;
}) {
  const [v, setV] = useState('');
  const it = useMemo(() => parseLine(v, st?.currencies ?? []), [v, st]);
  const prev = intentPreview(it);
  const send = (pick?: Currency) => {
    if (it.k === 'empty' || (it.k === 'ambiguous' && !pick)) return;
    onIntent(it, pick);
    setV('');
  };
  const theme = useTheme();
  return (
    <Box sx={{ pt: 0.5 }}>
      {(prev || it.k === 'ambiguous') && (
        <Stack direction="row" spacing={0.75} alignItems="center" useFlexGap sx={{ mb: 0.75, px: 0.5, flexWrap: 'wrap', rowGap: 0.5 }}>
          <Typography variant="caption" sx={{ color: 'primary.main', fontWeight: 700 }}>{prev}</Typography>
          {it.k === 'ambiguous' && st?.currencies.map((c) => (
            <Chip key={c.id} size="small" label={`${c.name} ${fmt(c.value)} → ${fmt(round2(it.to ?? c.value + (it.delta ?? 0)))}`} onClick={() => send(c)} color="primary" variant="outlined" />
          ))}
          {it.k !== 'ambiguous' && <Typography variant="caption" color="text.secondary">↵</Typography>}
        </Stack>
      )}
      <Stack direction="row" spacing={0.75} alignItems="flex-end">
        <InputBase
          value={v} onChange={(e) => setV(e.target.value)} multiline maxRows={5}
          placeholder={st?.currencies.length ? 'Note, −20 agency, 2d6…' : 'Note or 2d6…'}
          onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
          inputProps={{ 'aria-label': 'Write to the run', enterKeyHint: 'send', 'data-nb-composer': '1' }}
          sx={{ flex: 1, px: 1.5, py: 0.75, borderRadius: 2.5, bgcolor: 'action.hover', border: `1px solid ${theme.palette.divider}`, fontSize: 15 }}
        />
        <Tooltip title={`Roll ${lastDice}`}>
          <IconButton onClick={onDice} aria-label={`Roll ${lastDice}`} sx={{ bgcolor: 'action.hover', width: 40, height: 40 }}><CasinoOutlined /></IconButton>
        </Tooltip>
      </Stack>
    </Box>
  );
}

// ---------------------------------------------------------------- notes with chips

export function NoteText({ text, onRef }: { text: string; onRef: (r: Ref) => void }) {
  return (
    <>
      {segments(text).map((s, i) => ('ref' in s ? (
        <Chip
          key={i} size="small" clickable onClick={(e) => { e.stopPropagation(); onRef(s.ref); }}
          label={s.ref.label} icon={<span style={{ fontSize: 12, marginLeft: 6 }}>{s.ref.t === 'game' ? '🎮' : '✍️'}</span>}
          sx={{ height: 22, mx: 0.25, verticalAlign: 'baseline', fontWeight: 600, maxWidth: 220 }}
        />
      ) : <Fragment key={i}>{s.s}</Fragment>))}
    </>
  );
}

export function NoteRow({ n, games, onToggle, onPin, onEdit, onDelete, onRef }: {
  n: Note; games: Record<string, GameMeta>;
  onToggle: () => void; onPin: () => void; onEdit: (text: string) => void; onDelete: () => void; onRef: (r: Ref) => void;
}) {
  const [editing, setEditing] = useState(false);
  const theme = useTheme();
  return (
    <Stack direction="row" spacing={0.5} alignItems="flex-start" sx={{ py: 0.5, pr: 0.5, borderRadius: 1.5, '&:hover .nr-act': { opacity: 1 }, bgcolor: n.pinned ? alpha(theme.palette.warning.main, 0.07) : 'transparent' }}>
      <IconButton size="small" onClick={() => { buzz(); onToggle(); }} aria-label={n.done ? 'Mark not done' : 'Mark done'} sx={{ mt: -0.25 }}>
        {n.done ? <CheckCircle fontSize="small" color="success" /> : <RadioButtonUnchecked fontSize="small" sx={{ opacity: 0.5 }} />}
      </IconButton>
      <Box sx={{ flex: 1, minWidth: 0, pt: 0.25 }}>
        {editing ? (
          <MentionInput
            initial={n.text} autoFocus
            onSubmit={(t) => { setEditing(false); if (t.trim()) onEdit(t); else onDelete(); }}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <Typography
            variant="body2" component="div" onClick={() => setEditing(true)}
            sx={{ cursor: 'text', wordBreak: 'break-word', whiteSpace: 'pre-wrap', color: n.done ? 'text.disabled' : 'text.primary', textDecoration: n.done ? 'line-through' : 'none' }}
          >
            <NoteText text={n.text} onRef={onRef} />
          </Typography>
        )}
        <Typography variant="caption" color="text.disabled">
          {ago(n.updated)}{n.game && games[n.game] ? ` · on ${games[n.game].title}` : ''}
        </Typography>
      </Box>
      <IconButton className="nr-act" size="small" onClick={onPin} aria-label={n.pinned ? 'Unpin' : 'Pin'} sx={{ opacity: n.pinned || coarse() ? 0.8 : 0 }}>
        {n.pinned ? <PushPin sx={{ fontSize: 16 }} color="warning" /> : <PushPinOutlined sx={{ fontSize: 16 }} />}
      </IconButton>
    </Stack>
  );
}

// ---------------------------------------------------------------- @-mention input

type Hit = Ref & { sub?: string };

// Edit text with chips as plain "@Label"; the label → ref map turns them back into tokens on submit.
function toEditable(text: string): { plain: string; refs: Map<string, Ref> } {
  const refs = new Map<string, Ref>();
  const plain = segments(text).map((s) => { if ('ref' in s) { refs.set(s.ref.label, s.ref); return `@${s.ref.label}`; } return s.s; }).join('');
  return { plain, refs };
}
function fromEditable(plain: string, refs: Map<string, Ref>): string {
  let out = plain;
  // longest labels first so "Witch Awakening 2" wins over "Witch Awakening"
  for (const [label, r] of [...refs.entries()].sort((a, b) => b[0].length - a[0].length)) out = out.split(`@${label}`).join(chipToken(r));
  return out;
}

const sanitize = (q: string) => q.replace(/["\\]/g, '').slice(0, 40);

export function MentionInput({ initial = '', placeholder, onSubmit, onCancel, autoFocus, presetRefs }: {
  initial?: string; placeholder?: string; onSubmit: (text: string) => void; onCancel?: () => void; autoFocus?: boolean; presetRefs?: Ref[];
}) {
  const first = useMemo(() => toEditable(initial), [initial]);
  const [v, setV] = useState(first.plain);
  const refs = useRef(first.refs);
  useEffect(() => { presetRefs?.forEach((r) => refs.current.set(r.label, r)); }, [presetRefs]);
  const [hits, setHits] = useState<Hit[]>([]);
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const q = useMemo(() => {
    const el = inputRef.current;
    const caret = el?.selectionStart ?? v.length;
    const m = /(^|\s)@([^@\n]{2,40})$/.exec(v.slice(0, caret));
    return m ? m[2] : null;
  }, [v]);
  useEffect(() => {
    if (!q) { setHits([]); return undefined; }
    const s = sanitize(q.trim());
    if (s.length < 2) return undefined;
    let off = false;
    const t = setTimeout(() => {
      Promise.all([
        gamesCollectionPublic.getList(1, 5, { filter: `(title ~ "${s}" || aliases ~ "${s}")`, fields: 'id,title', skipTotal: true }).catch(() => ({ items: [] })),
        authorsCollectionPublic.getList(1, 3, { filter: `(name ~ "${s}")`, fields: 'id,name', skipTotal: true }).catch(() => ({ items: [] })),
      ]).then(([g, a]) => {
        if (off) return;
        setHits([
          ...(g.items as unknown as { id: string; title: string }[]).map((x) => ({ t: 'game' as const, id: x.id, label: x.title })),
          ...(a.items as unknown as { id: string; name: string }[]).map((x) => ({ t: 'author' as const, id: x.id, label: x.name, sub: 'author' })),
        ]);
        setSel(0);
      });
    }, 220);
    return () => { off = true; clearTimeout(t); };
  }, [q]);
  const choose = (h: Hit) => {
    const el = inputRef.current;
    const caret = el?.selectionStart ?? v.length;
    const before = v.slice(0, caret).replace(/@([^@\n]{2,40})$/, `@${h.label} `);
    refs.current.set(h.label, h);
    const next = before + v.slice(caret);
    setV(next);
    setHits([]);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(before.length, before.length); });
  };
  const submit = () => {
    if (!v.trim()) { onSubmit(''); return; }
    onSubmit(fromEditable(v.trim(), refs.current));
    if (!onCancel) { setV(''); refs.current = new Map(); }
  };
  const theme = useTheme();
  return (
    <Box sx={{ position: 'relative' }}>
      {hits.length > 0 && (
        <Box sx={{ position: 'absolute', bottom: '100%', left: 0, right: 0, mb: 0.5, bgcolor: 'background.paper', border: `1px solid ${theme.palette.divider}`, borderRadius: 2, boxShadow: 6, zIndex: 5, overflow: 'hidden' }} role="listbox">
          {hits.map((h, i) => (
            <ButtonBase
              key={h.t + h.id} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(h)} role="option" aria-selected={i === sel}
              sx={{ display: 'flex', width: '100%', justifyContent: 'flex-start', gap: 1, px: 1.5, py: 1, bgcolor: i === sel ? 'action.selected' : 'transparent', textAlign: 'left' }}
            >
              <span>{h.t === 'game' ? '🎮' : '✍️'}</span>
              <Typography variant="body2" noWrap sx={{ flex: 1 }}>{h.label}</Typography>
              {h.sub && <Typography variant="caption" color="text.secondary">{h.sub}</Typography>}
            </ButtonBase>
          ))}
        </Box>
      )}
      <InputBase
        inputRef={inputRef} value={v} onChange={(e) => setV(e.target.value)} autoFocus={autoFocus} multiline maxRows={6} fullWidth
        placeholder={placeholder}
        onBlur={() => { if (onCancel) { if (v !== first.plain) submit(); else onCancel(); } }}
        onKeyDown={(e) => {
          if (hits.length) {
            if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => (s + 1) % hits.length); return; }
            if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => (s - 1 + hits.length) % hits.length); return; }
            if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); choose(hits[sel]); return; }
            if (e.key === 'Escape') { e.preventDefault(); setHits([]); return; }
          }
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
          if (e.key === 'Escape' && onCancel) { e.preventDefault(); onCancel(); }
        }}
        inputProps={{ 'aria-label': placeholder ?? 'Note', enterKeyHint: 'done' }}
        sx={{ fontSize: 15, ...(onCancel ? {} : { px: 1.5, py: 0.75, borderRadius: 2.5, bgcolor: 'action.hover', border: `1px solid ${theme.palette.divider}` }) }}
      />
    </Box>
  );
}
