// One currency renamed on many cards at once ("CP" read where the game says "SP", a game with several kinds of
// points): pick the one the cards have now, write the right one, one tap. One action – one line in the list of
// edits, one vote, one undo. Used by the group's sheet (its cards) and the Currencies panel (the game or a page).

import { useMemo, useState } from 'react';
import { Box, Typography } from '@mui/material';
import { nbHost } from '../Notebook/v2/bridge';
import { MkCard, swapUnit, unitsOf } from './model';
import { mkEdit, mkKnown, mkUndo, useMk } from './store';
import { Btn, Chip, DIM, Fld, Strip } from './ui';

const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const shown = (label: string) => label || 'no unit';

export default function UnitSwap({ cards, where }: { cards: MkCard[]; where: string }) {
  const mk = useMk();
  const units = useMemo(() => unitsOf(cards), [cards]);
  const all = useMemo(() => unitsOf(mk.cards), [mk.cards]); // the game's names, offered as the new one
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState('');
  const share = lsGet('mk.share') !== '0';
  const cur = units.find((u) => u.key === from);
  const target = to.trim();
  const why = cur ? `Currency “${shown(cur.label)}” → “${target}”` : '';
  const ops = useMemo(() => (cur && target ? swapUnit(cards, cur.key, target, { why, share }, mkKnown()) : []), [cards, cur, target, why, share]);
  const same = !!cur && !!target && !ops.length;
  const n = new Set(ops.map((o) => o.card)).size;
  const mine = new Set(ops.filter((o) => !o.share).map((o) => o.card)).size; // only for me: the site does not have them

  if (!units.length) return <Typography sx={{ fontSize: 12.5, color: DIM }}>No prices {where} yet.</Typography>;
  const apply = () => {
    if (!ops.length) return;
    const made = mkEdit(...ops);
    setFrom(null); setTo('');
    if (made.length) nbHost()?.toast?.(`Currency changed on ${n} ${n === 1 ? 'card' : 'cards'}${share ? ' – suggested to everyone' : ''}`, () => mkUndo(made.map((o) => o.id)));
  };
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
      <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.35 }}>Which currency {where} is wrong? Tap it, then write the right one.</Typography>
      <Strip>
        {units.map((u) => <Chip key={u.key} on={u.key === from} onClick={() => { setFrom(u.key === from ? null : u.key); setTo(''); }}>{shown(u.label)} · {u.n}</Chip>)}
      </Strip>
      {cur && (
        <>
          <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
            <Typography noWrap sx={{ fontSize: 13, color: DIM, flexShrink: 0, maxWidth: 120 }}>{shown(cur.label)} →</Typography>
            <Fld value={to} onChange={setTo} placeholder="the right name" label="New currency name" autoFocus />
          </Box>
          {all.filter((u) => u.key && u.key !== cur.key).length > 0 && (
            <Strip>{all.filter((u) => u.key && u.key !== cur.key).slice(0, 8).map((u) => <Chip key={u.key} on={target.toLowerCase() === u.key} onClick={() => setTo(u.label)}>{u.label}</Chip>)}</Strip>
          )}
          {same && <Typography sx={{ fontSize: 12, color: DIM }}>Nothing to change: the cards already say so.</Typography>}
          <Box sx={{ display: 'flex', gap: 0.75, justifyContent: 'flex-end' }}>
            <Btn small onClick={() => { setFrom(null); setTo(''); }}>Cancel</Btn>
            <Btn small kind="primary" off={!ops.length} onClick={apply}>{n ? `Change on ${n} ${n === 1 ? 'card' : 'cards'}` : 'Change'}</Btn>
          </Box>
          <Typography sx={{ fontSize: 11.5, color: 'text.secondary', lineHeight: 1.35 }}>
            Prices, upgrade prices and rules that count it. {share ? 'Suggested to everyone as one edit.' : 'Only for you (as set on the cards’ sheet).'}
            {share && mine > 0 ? ` ${mine} of the cards are only yours (not on the site yet) – changed for you only.` : ''}
          </Typography>
        </>
      )}
    </Box>
  );
}
