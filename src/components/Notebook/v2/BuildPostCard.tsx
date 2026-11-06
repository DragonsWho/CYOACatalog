// A notebook build posted as a comment (```cyoa-notebook block, share.ts), read like a forum post: what is left of
// each currency, then section by section – a bold title, the picks in one comma-separated run with their prices
// right after the names in the currencies' colours and their comments in brackets; a note (a line of its own in the
// notebook) and the adjustments on lines of their own. "Load" opens it in the reader's notebook as a new build;
// the text itself is one tap away (without the place tags, they are for the notebook).

import { Fragment, ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Box, Button, IconButton, Tooltip } from '@mui/material';
import CalculateOutlined from '@mui/icons-material/CalculateOutlined';
import ContentCopy from '@mui/icons-material/ContentCopy';
import Check from '@mui/icons-material/Check';
import Download from '@mui/icons-material/Download';
import { fmt, sgn, unitOf } from './format';
import { CurState, Group, Line, placeOfLine, Pos, secStatus, State } from './store';
import { parseBuildText, stateOf, stripTags } from './share';
import { loadIntoNotebook, useNbHost } from './bridge';
import { useNbLab } from './lab/flags';

const ACCENT = '#d25353';
const FOLD = 320; // px of picks before "Show all": a 60-pick build must not take over the thread
const STATUS = { over: '#ef5350', short: '#ffa726', ok: '#81c784' } as const;

const linkSx = {
  all: 'unset', cursor: 'pointer', fontSize: '0.78rem', fontWeight: 600, color: 'rgba(255,255,255,0.72)',
  '&:hover': { color: 'rgba(255,255,255,0.95)' },
} as const;
const jumpSx = {
  all: 'unset', cursor: 'pointer', textDecoration: 'underline dotted rgba(255,255,255,0.35)', textUnderlineOffset: '3px',
  '&:hover': { color: '#fff', textDecorationColor: 'rgba(255,255,255,0.8)' },
  '&:focus-visible': { outline: '2px solid rgba(255,255,255,0.5)', outlineOffset: 1, borderRadius: '2px' },
} as const;

function Prices({ l, curs }: { l: Line; curs: CurState[] }) {
  if (l.roll) return <>{' '}<Box component="span" sx={{ fontWeight: 700 }}>= {l.roll.total}</Box></>;
  return (
    <>
      {l.costs.map((c) => {
        const cur = curs.find((x) => x.id === c.cur);
        return <Fragment key={c.cur}>{' '}<Box component="span" sx={{ color: cur?.color, fontWeight: 700, whiteSpace: 'nowrap' }}>{sgn(c.delta)}{unitOf(cur)}</Box></Fragment>;
      })}
    </>
  );
}

// one pick in the run: "Telepathy −20p (the whole point)"; a free one is just its name
function Pick({ l, curs, page, jump }: { l: Line; curs: CurState[]; page: number | null; jump?: (p: Pos) => void }) {
  const at = jump && !l.roll ? placeOfLine(l) : null;
  const name: ReactNode = l.roll ? `🎲 ${l.label}`
    : l.unnamed ? <Box component="span" sx={{ color: 'text.secondary', fontStyle: 'italic' }}>{l.pos && l.pos.page !== page ? `p.${l.pos.page + 1}` : 'unnamed'}</Box>
    : l.label;
  return (
    <>
      {at && jump
        ? <Box component="button" type="button" onClick={() => jump(at)} title={`Show it in the game – page ${at.page + 1}`} sx={jumpSx}>{name}</Box>
        : name}
      {l.times > 1 && <Box component="span" sx={{ color: 'text.secondary' }}> ×{l.times}</Box>}
      <Prices l={l} curs={curs} />
      {l.memo && <Box component="span" sx={{ color: 'text.secondary' }}> ({l.memo})</Box>}
    </>
  );
}

// "Drawbacks 1/3" – the count against what the section asks, coloured when short or over
function Title({ g }: { g: Group }) {
  const s = g.sec;
  const lim = s && (s.min != null || s.max != null)
    ? (s.min != null && s.max != null && s.min !== s.max ? `${s.min}–${s.max}` : String(s.min ?? s.max)) : null;
  const ask = !s || !lim ? '' : s.min != null && s.max != null ? (s.min === s.max ? `Pick ${s.min}` : `Pick ${s.min} to ${s.max}`)
    : s.min != null ? `Pick at least ${s.min}` : `Pick up to ${s.max}`;
  const status = secStatus(g);
  return (
    <Box sx={{ fontSize: '0.95rem', fontWeight: 800, lineHeight: 1.3, mb: 0.2, overflowWrap: 'anywhere' }}>
      {s?.name ?? g.title}
      {lim && <>{' '}<Box component="span" title={ask} sx={{ ml: 0.25, fontSize: '0.8rem', fontWeight: 700, color: status ? STATUS[status] : 'text.secondary' }}>{g.count}/{lim}</Box></>}
    </Box>
  );
}

function GroupBlock({ g, curs, jump }: { g: Group; curs: CurState[]; jump?: (p: Pos) => void }) {
  const pm = !g.sec && g.title ? /^Page (\d+)$/.exec(g.title) : null;
  const page = pm ? Number(pm[1]) - 1 : null;
  // the picks run on, comma by comma; a note or the adjustments break the run onto a line of their own
  const parts: ReactNode[] = [];
  let run: Line[] = [];
  const flush = () => {
    if (!run.length) return;
    const ls = run;
    parts.push(
      <Box key={`run-${ls[0].key}`} sx={{ overflowWrap: 'anywhere' }}>
        {ls.map((l, i) => <Fragment key={l.key}>{i > 0 && ', '}<Pick l={l} curs={curs} page={page} jump={jump} /></Fragment>)}
      </Box>,
    );
    run = [];
  };
  for (const l of g.lines) {
    if (l.note) {
      flush();
      parts.push(<Box key={l.key} sx={{ my: 0.25, pl: 1, borderLeft: '2px solid rgba(255,255,255,0.18)', color: 'text.secondary', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{l.label}</Box>);
    } else if (l.adjust) {
      flush();
      parts.push(<Box key={l.key} sx={{ color: 'text.secondary' }}>Adjustments<Prices l={l} curs={curs} /></Box>);
    } else run.push(l);
  }
  flush();
  return (
    <Box sx={{ '& + &': { mt: 1 } }}>
      {g.title && <Title g={g} />}
      {parts}
    </Box>
  );
}

// titled: the first line is the build's name (a posted comment); a pasted text guesses its header (gameTitle trimmed).
// loadable: a comment on a page whose notebook can take it (author: whose build it was)
export default function BuildPostCard({ text, mine, loadable, author, titled = true, gameTitle }: {
  text: string; mine?: boolean; loadable?: boolean; author?: string; titled?: boolean; gameTitle?: string;
}) {
  const host = useNbHost();
  const lab = useNbLab();
  const onLoad = loadable && host ? () => { loadIntoNotebook(text, author); } : undefined;
  // cardJump: a pick's name takes the reader to where it is in the game (the notebook's own jump)
  const jump = lab('cardJump') && loadable && host?.jump ? host.jump : undefined;
  const [all, setAll] = useState(false);
  const [raw, setRaw] = useState(false);
  const [copied, setCopied] = useState(false);
  const [tall, setTall] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const parsed = useMemo(() => parseBuildText(text, { titled, game: gameTitle }), [text, titled, gameTitle]);
  const st: State | null = useMemo(() => stateOf(parsed, parsed.title || 'Build'), [parsed]);
  const plain = useMemo(() => stripTags(text), [text]);

  // folded by height, not by count: the runs wrap differently on a phone and on a monitor
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const check = () => setTall(el.scrollHeight > FOLD + 40);
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [st]);

  if (!st) return null;
  const named = parsed.title && !/^build\s*\d*$/i.test(parsed.title);
  const folded = tall && !all;
  const copy = async () => {
    try { await navigator.clipboard.writeText(plain); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* no clipboard */ }
  };

  return (
    <Box sx={{
      my: 1, maxWidth: 560, fontSize: '0.86rem', lineHeight: 1.5,
      ...(mine ? { p: 1.25, borderRadius: '8px', border: '1px solid rgba(210,83,83,0.45)', bgcolor: 'rgba(210,83,83,0.06)' } : {}),
    }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 0.75 }}>
        <Box sx={{ display: 'flex', color: ACCENT }}><CalculateOutlined sx={{ fontSize: 18 }} /></Box>
        <Box component="span" sx={{ fontWeight: 700, fontSize: '0.95rem' }}>{named ? parsed.title : 'Build'}</Box>
        <Box component="span" sx={{ fontSize: '0.8rem', color: 'text.secondary' }}>· {parsed.takes} {parsed.takes === 1 ? 'pick' : 'picks'}</Box>
        {onLoad && (
          <Tooltip title="Open it in your notebook as a new build – your own copy" arrow describeChild>
            <Button onClick={onLoad} size="small" startIcon={<Download sx={{ fontSize: 18 }} />} sx={{
              minWidth: 0, py: 0.15, px: 1, fontSize: '0.75rem', fontWeight: 600, textTransform: 'none', color: ACCENT,
              '&:hover': { bgcolor: 'rgba(210,83,83,0.12)' },
            }}>Load</Button>
          </Tooltip>
        )}
        <Tooltip title={copied ? 'Copied!' : 'Copy as text'} arrow>
          <IconButton size="small" onClick={copy} aria-label="Copy the build as text" sx={{ color: copied ? 'success.light' : 'text.secondary' }}>
            {copied ? <Check sx={{ fontSize: 16 }} /> : <ContentCopy sx={{ fontSize: 16 }} />}
          </IconButton>
        </Tooltip>
      </Box>

      {st.curs.length > 0 && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mb: 1 }}>
          {st.curs.map((c) => (
            <Box key={c.id} sx={{ px: 1, py: 0.1, borderRadius: 99, bgcolor: 'rgba(255,255,255,0.06)', fontSize: '0.78rem' }}>
              <Box component="span" sx={{ color: c.color }}>{c.name}</Box>{' '}
              <Box component="span" sx={{ fontWeight: 700, color: c.value < 0 ? '#ef5350' : 'text.primary' }}>{fmt(c.value)}</Box>
              <Box component="span" sx={{ color: 'text.disabled' }}> / {fmt(c.start)}</Box>
            </Box>
          ))}
        </Box>
      )}

      <Box ref={bodyRef} data-nb-card-body sx={{
        maxHeight: folded ? FOLD : 'none', overflow: 'hidden',
        ...(folded ? { maskImage: 'linear-gradient(to bottom, #000 78%, transparent)', WebkitMaskImage: 'linear-gradient(to bottom, #000 78%, transparent)' } : {}),
      }}>
        {st.groups.filter((g) => g.lines.length).map((g, gi) => <GroupBlock key={gi} g={g} curs={st.curs} jump={jump} />)}
      </Box>

      <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', mt: 0.75 }}>
        {tall && <Box component="button" onClick={() => setAll((x) => !x)} sx={linkSx}>{all ? '▲ Show less' : '▼ Show all'}</Box>}
        <Box component="button" onClick={() => setRaw((x) => !x)} sx={linkSx}>{raw ? '▲ Hide the text' : '▼ As text'}</Box>
      </Box>
      {raw && (
        <Box component="pre" sx={{
          mt: 0.75, mb: 0, p: 1, borderRadius: '6px', bgcolor: 'rgba(0,0,0,0.35)', color: 'rgba(255,255,255,0.75)',
          fontFamily: 'monospace', fontSize: '0.75rem', lineHeight: 1.45, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text',
        }}>{plain}</Box>
      )}
    </Box>
  );
}
