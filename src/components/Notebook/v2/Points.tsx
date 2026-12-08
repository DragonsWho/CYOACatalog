// Points and dice inside the notebook sheet (lab: pointsList, sheetDice): the ONE place where points are
// set up (round 3, 2026-11-04) – a tap that misses + on the bar must never open a big panel. Rows like the
// site's CYOA Calc. Round 4: "Add points" adds a row right away, like the calculator's "Add Row" (a separate
// form got cut off under the keyboard); the name is typed into the row, the letter follows the name until
// it is set by hand in ⋯, and the number of a currency with nothing written in it yet is its start.

import { ReactNode, useEffect, useRef, useState } from 'react';
import { Box, Button, ButtonBase, Stack, Typography } from '@mui/material';
import Add from '@mui/icons-material/Add';
import MoreHoriz from '@mui/icons-material/MoreHoriz';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import Casino from '@mui/icons-material/Casino';
import { autoShort, diceFormula, fmt, round2 } from './format';
import {
  CurState, Pos, RollEv, State, addCurrency, derive, dropIds, logRoll, patchCurrency, push, removalCount, removeCurrency, rollParts, snapshot,
} from './store';
import { useHold } from './hold';
import { BTN_BD, FG, FIELD_BG, Field, ORANGE, PANEL_BD, PmBtn, RED, ROW_BG, SqBtn, negText } from './look';
import { Colors, cap, fieldBox, num } from './CurPanel';

const STEPS = [1, 5, 10, 25, 100];
const HEAD = { fontSize: 11.5, fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', color: 'text.secondary' } as const;
const pd = (e: { preventDefault: () => void }) => e.preventDefault(); // keep the field focused

export interface SeriesLike {
  pending: { cur: string; delta: number } | null;
  bump: (c: CurState, delta: number) => void;
  flush: () => void;
}

// a just-added row: which field waits for the player
export interface Fresh { id: string; focus: 'name' | 'value' }

// "Count points" (nothing yet): "Points", the cursor in its number = the start.
// "+ Add points": a nameless row, the cursor in its name.
export function addPointsRow(run: () => string, st: State | null, setup: boolean): Fresh {
  const r = run();
  const id = setup
    ? addCurrency(r, st, 'Points', autoShort('Points', st?.curs ?? []), 0)
    : addCurrency(r, st, '', '', 0, undefined, true);
  return { id, focus: setup ? 'value' : 'name' };
}

// the freshest copy of a currency: a stale one would undo a change made meanwhile (patch = full record)
function liveOf(runId: string, id: string): { st: State; c: CurState } | null {
  const st = derive(snapshot(), runId);
  const c = st?.curs.find((x) => x.id === id);
  return st && c ? { st, c } : null;
}
function patchLive(runId: string, id: string, p: Parameters<typeof patchCurrency>[2]): string[] {
  const l = liveOf(runId, id);
  return l ? patchCurrency(runId, l.c, p) : [];
}

// a field over a saved value: saved on Enter, on leaving it, or when it goes away mid-typing
function useDraft(live: string, save: (v: string) => void) {
  const [value, setValue] = useState(live);
  const focused = useRef(false);
  const el = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const draft = useRef(value);
  draft.current = value;
  const liveRef = useRef(live);
  liveRef.current = live;
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => { if (!focused.current) setValue(live); }, [live]);
  const commit = () => { if (draft.current.trim() !== liveRef.current) saveRef.current(draft.current.trim()); };
  useEffect(() => () => { if (focused.current) commit(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    value,
    onChange: setValue,
    inputRef: (e: HTMLInputElement | HTMLTextAreaElement | null) => { el.current = e; },
    onFocus: () => { focused.current = true; requestAnimationFrame(() => el.current?.select()); },
    onBlur: () => { focused.current = false; commit(); setValue(liveRef.current); }, // a rejected value springs back
    onEnter: () => el.current?.blur(),
  };
}

export interface PointsProps {
  st: State | null;
  run: () => string;
  series: SeriesLike;
  toast: (text: string, undo?: () => void) => void;
  area: boolean;                 // textarea fields (lab: noAutofill)
  hold: boolean;                 // lab: holdRepeat – hold − / + to repeat, a step per currency
  soft: boolean;                 // lab: softPM – − / + without boxes
  mark: boolean;                 // lab: negMark – below zero the colour stays, a red underline
  found: string[];               // names from the game's recognised text
  fresh: Fresh | null;
  onAdd: (setup: boolean) => void;
  onFreshDone: () => void;
  openRow: string | null;        // the currency whose ⋯ is open
  onOpenRow: (id: string | null) => void;
  emptyRow?: boolean;            // lab ptsEmptyRow: no points yet = one row like Dice's, no lone heading above a button
}

// ptsEmptyRow: the label column shared by the Points and Dice rows, so they read as one table
export const ROW_LABEL_W = 50;

export function PointsList({ st, series, toast, area, hold, soft, mark, found, fresh, onAdd, onFreshDone, openRow, onOpenRow, emptyRow }: PointsProps) {
  const curs = st?.curs ?? [];
  if (emptyRow && !curs.length) {
    return (
      <Stack data-lab="pointsList ptsEmptyRow" direction="row" alignItems="center" spacing={0.75} sx={{ p: '4px 6px', borderRadius: '9px', bgcolor: ROW_BG }}>
        <Typography sx={{ ...HEAD, width: ROW_LABEL_W, flexShrink: 0 }}>Points</Typography>
        <ButtonBase onClick={() => onAdd(true)} sx={{
          height: 34, px: 1.25, gap: 0.5, flexShrink: 0, borderRadius: '8px', border: `1px solid ${BTN_BD}`, bgcolor: FIELD_BG, fontSize: 14, fontWeight: 700, color: FG,
        }}>
          <Add sx={{ fontSize: 18 }} />Count points
        </ButtonBase>
        <Typography noWrap sx={{ fontSize: 12.5, color: 'text.secondary', minWidth: 0 }}>what does this game give you?</Typography>
      </Stack>
    );
  }
  return (
    <Box data-lab="pointsList">
      <Stack direction="row" alignItems="center" sx={{ minHeight: 30, mb: 0.25 }}>
        <Typography sx={HEAD}>Points</Typography>
        <Box sx={{ flex: 1 }} />
        {curs.length > 0 && (
          <ButtonBase onClick={() => onAdd(false)} sx={{ height: 28, px: 1, gap: 0.5, borderRadius: '7px', border: `1px solid ${BTN_BD}`, fontSize: 13, fontWeight: 700, color: FG }}>
            <Add sx={{ fontSize: 16 }} />Add points
          </ButtonBase>
        )}
      </Stack>
      {curs.map((c) => (
        <PointRow key={c.id} st={st!} c={c} pend={series.pending?.cur === c.id ? series.pending.delta : 0} series={series} toast={toast}
          area={area} hold={hold} soft={soft} mark={mark} open={openRow === c.id} onToggle={() => onOpenRow(openRow === c.id ? null : c.id)}
          fresh={fresh?.id === c.id ? fresh.focus : null} onFreshDone={onFreshDone} found={found} />
      ))}
      {!curs.length && (
        <ButtonBase onClick={() => onAdd(true)} sx={{
          width: '100%', height: 40, gap: 0.75, borderRadius: '8px', border: `1px dashed ${BTN_BD}`, fontSize: 14, fontWeight: 700, color: FG,
        }}>
          <Add sx={{ fontSize: 18 }} />Count points
          <Box component="span" sx={{ fontWeight: 400, fontSize: 12.5, color: 'text.secondary' }}>– what does this game give you?</Box>
        </ButtonBase>
      )}
    </Box>
  );
}

function PointRow({ st, c, pend, series, toast, area, hold, soft, mark, open, onToggle, fresh, onFreshDone, found }: {
  st: State; c: CurState; pend: number; series: SeriesLike; toast: PointsProps['toast']; area: boolean; hold: boolean; soft: boolean; mark: boolean;
  open: boolean; onToggle: () => void; fresh: Fresh['focus'] | null; onFreshDone: () => void; found: string[];
}) {
  const runId = st.run.id;
  const step = hold ? c.step ?? 1 : 1;
  const minus = useHold(() => series.bump(c, -step), hold);
  const plus = useHold(() => series.bump(c, step), hold);
  const v = round2(c.value + pend);
  const others = st.curs.filter((x) => x.id !== c.id);

  // the letter follows the name until it is set by hand (⋯): Points → Gold gives g
  const rename = (s: string) => {
    const l = liveOf(runId, c.id);
    if (!s || !l) return;
    const rest = l.st.curs.filter((x) => x.id !== c.id);
    const auto = !l.c.short.length || (l.c.short.length === 1 && l.c.short[0] === autoShort(l.c.name, rest));
    patchCurrency(runId, l.c, { name: s.slice(0, 30), ...(auto ? { short: [autoShort(s, rest)] } : {}) });
    onFreshDone();
  };
  const name = useDraft(c.name, rename);
  // the number: nothing written in this currency yet → its start; later → what the game says you have (= Set)
  const value = useDraft(fmt(v), (s) => {
    const n = num(s);
    if (!s || !Number.isFinite(n)) return;
    series.flush();
    const l = liveOf(runId, c.id);
    if (!l) return;
    onFreshDone();
    const label = l.c.name || 'Points';
    const used = l.st.groups.some((g) => g.lines.some((x) => x.costs.some((y) => y.cur === c.id)));
    if (!used) {
      if (n === l.c.start) return;
      const ids = patchCurrency(runId, l.c, { start: n });
      toast(`${label}: start ${fmt(n)}`, () => dropIds(runId, ids));
      return;
    }
    const delta = round2(n - l.c.value);
    if (!delta) return;
    const ids = push(runId, { k: 'adj', cur: c.id, delta }).map((e) => e.id);
    toast(`${label} set to ${fmt(n)}`, () => dropIds(runId, ids));
  });

  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (fresh) rowRef.current?.scrollIntoView({ block: 'nearest' }); }, [fresh]);
  const unit = c.short[0] ?? '';
  const preview = name.value.trim() ? autoShort(name.value, others) : '';
  const offer = fresh ? found.filter((u) => !st.curs.some((x) => x.name.toLowerCase() === u.toLowerCase())) : [];
  const pick = (u: string) => { rename(u); const a = document.activeElement; if (a instanceof HTMLElement) a.blur(); };

  return (
    <Box ref={rowRef} sx={{ mb: 0.5, borderRadius: '9px', bgcolor: ROW_BG, border: `1px solid ${fresh ? c.color + 'aa' : open ? c.color + '66' : 'transparent'}` }}>
      <Stack direction="row" alignItems="center" spacing={0.75} sx={{ p: '4px 5px 4px 6px' }}>
        <ButtonBase onClick={onToggle} aria-label={`${c.name || 'New points'}: letter, start, colour, remove`} sx={{
          width: 30, height: 30, flexShrink: 0, borderRadius: '7px', border: `1px solid ${c.color}88`, bgcolor: c.color + '1f',
          color: c.color, fontWeight: 800, fontSize: unit.length > 2 ? 11 : 15,
        }}>{unit || '·'}</ButtonBase>
        <Box sx={{ flex: 1, minWidth: 0, px: 0.75, py: '5px', borderRadius: '7px', bgcolor: FIELD_BG, border: `1px solid ${BTN_BD}`, '&:focus-within': { borderColor: 'rgba(255,255,255,.5)' } }}>
          <Field area={area} {...name} label={`${c.name || 'New points'}: name`} placeholder="Name" autoCapitalize="words" enterHint="done"
            autoFocus={fresh === 'name'} style={{ fontSize: 15 }} />
        </Box>
        <Stack direction="row" alignItems="center" sx={{ flexShrink: 0, gap: '2px', p: '2px', borderRadius: '8px', bgcolor: 'rgba(0,0,0,.25)' }}>
          <PmBtn soft={soft} w={soft ? 30 : 32} label={`${c.name}: minus ${step}`} {...minus}>−</PmBtn>
          <Box data-nb-cur={c.id} sx={{ width: 50, px: '2px', py: '5px', borderRadius: '6px', '&:focus-within': { bgcolor: FIELD_BG, outline: '1px solid rgba(255,255,255,.5)' } }}>
            <Field area={area} {...value} inputMode="decimal" label={`${c.name || 'New points'}: what you have now`} enterHint="done" autoFocus={fresh === 'value'}
              style={{ textAlign: 'center', fontWeight: 800, fontSize: 17, color: v < 0 && !mark ? RED : c.color, fontVariantNumeric: 'tabular-nums', ...(mark && v < 0 ? negText : {}) }} />
          </Box>
          <PmBtn soft={soft} w={soft ? 30 : 32} label={`${c.name}: plus ${step}`} {...plus}>+</PmBtn>
        </Stack>
        <SqBtn label={`${c.name || 'New points'}: more – letter, start, colour, remove`} onClick={onToggle} sx={{ width: 30, height: 32, ...(open ? { borderColor: c.color + '99', color: c.color } : {}) }}>
          <MoreHoriz />
        </SqBtn>
      </Stack>
      {fresh && (
        <Box sx={{ px: 1, pb: 0.75 }}>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary', lineHeight: 1.35 }}>
            {fresh === 'value'
              ? <>How many does the game give you at the start? Type it in the number. Later: − / + here or on the bar, or <b style={{ color: c.color }}>20{unit}</b> after a choice.</>
              : preview
                ? <>Then <b style={{ color: c.color }}>20{preview}</b> after a choice spends it. Its start – in the number.</>
                : <>Name it – Mana, Gold, Favor… Its start – in the number.</>}
          </Typography>
          {offer.length > 0 && (
            <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.5, flexWrap: 'wrap', rowGap: 0.75 }}>
              <Typography sx={{ ...cap, mb: 0 }}>From this game:</Typography>
              {offer.map((u) => (
                <ButtonBase key={u} onMouseDown={pd} onClick={() => pick(u)} sx={{ px: 1.25, height: 30, borderRadius: 99, fontSize: 14, fontWeight: 700, border: `1px solid ${BTN_BD}`, color: FG }}>{u}</ButtonBase>
              ))}
            </Stack>
          )}
        </Box>
      )}
      {open && <PointMore st={st} c={c} area={area} hold={hold} toast={toast} onClose={onToggle} />}
    </Box>
  );
}

function PointMore({ st, c, area, hold, toast, onClose }: { st: State; c: CurState; area: boolean; hold: boolean; toast: PointsProps['toast']; onClose: () => void }) {
  const runId = st.run.id;
  const letters = useDraft(c.short.join(', '), (s) => { patchLive(runId, c.id, { short: s.split(/[,\s]+/).map((x) => x.toLowerCase()).filter(Boolean) }); });
  const start = useDraft(fmt(c.start), (s) => { const n = num(s); if (s && Number.isFinite(n)) patchLive(runId, c.id, { start: n }); });
  const [confirm, setConfirm] = useState<number | null>(null);
  const dup = st.curs.find((x) => x.id !== c.id && letters.value.split(/[,\s]+/).some((l) => l && x.short.includes(l.toLowerCase())));
  const label = c.name || 'these points';
  const remove = () => {
    const ids = removeCurrency(runId, st, c.id);
    onClose();
    toast(`${c.name || 'Points'} removed`, () => dropIds(runId, ids));
  };
  return (
    <Box sx={{ px: 1, pb: 1 }}>
      <Stack direction="row" spacing={0.75} alignItems="flex-end">
        <Box sx={{ width: 72, flexShrink: 0 }}>
          <Typography component="label" sx={cap}>Letter</Typography>
          <Box sx={fieldBox}><Field area={area} {...letters} label="Letter you type after a number" enterHint="done" /></Box>
        </Box>
        <Box sx={{ width: 80, flexShrink: 0 }}>
          <Typography component="label" sx={cap}>Start</Typography>
          <Box sx={fieldBox}><Field area={area} {...start} inputMode="decimal" label="Starting amount" enterHint="done" /></Box>
        </Box>
        <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.35, pb: 0.25 }}>
          Type <b style={{ color: c.color }}>20{c.short[0] ?? ''}</b> after a choice. Start – what the game gives you.
        </Typography>
      </Stack>
      {dup && <Typography sx={{ fontSize: 12, color: ORANGE, mt: 0.5 }}>{dup.name} uses this letter too – I'll ask which one you mean.</Typography>}
      {hold && (
        <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 1 }}>
          <Typography sx={{ ...cap, mb: 0, mr: 0.5 }}>− / + step</Typography>
          {STEPS.map((s) => {
            const on = (c.step ?? 1) === s;
            return (
              <ButtonBase key={s} onClick={() => patchLive(runId, c.id, { step: s })} sx={{
                minWidth: 38, height: 30, borderRadius: '7px', fontWeight: 700, fontSize: 14,
                border: `1px solid ${on ? c.color : BTN_BD}`, color: on ? c.color : FG, bgcolor: on ? c.color + '22' : 'transparent',
              }}>{s}</ButtonBase>
            );
          })}
        </Stack>
      )}
      <Colors value={c.color} onPick={(col) => patchLive(runId, c.id, { color: col })} />
      {confirm == null ? (
        <Button size="small" variant="outlined" startIcon={<DeleteOutline />} onClick={() => setConfirm(removalCount(runId, st, c.id))}
          sx={{ textTransform: 'none', color: RED, borderColor: RED + '88' }}>Remove {c.name || 'these points'}</Button>
      ) : (
        <Box sx={{ p: 1, borderRadius: '8px', border: `1px solid ${RED}66`, bgcolor: RED + '14' }}>
          <Typography sx={{ fontSize: 13.5, mb: 0.75 }}>
            Remove {label}{confirm ? ` and ${confirm} ${confirm === 1 ? 'entry' : 'entries'} priced in it` : ''}? You can undo right after.
          </Typography>
          <Stack direction="row" spacing={1}>
            <Button size="small" variant="contained" disableElevation onClick={remove} sx={{ textTransform: 'none', bgcolor: RED, '&:hover': { bgcolor: RED } }}>Remove</Button>
            <Button size="small" onClick={() => setConfirm(null)} sx={{ textTransform: 'none', color: FG }}>Keep</Button>
          </Stack>
        </Box>
      )}
    </Box>
  );
}

// ---------------------------------------------------------------- dice (lab: sheetDice, barDice)

export const DICE_DEFAULT = 'd20';

// roll where the player is and write it down; the text for a toast
export function quickRoll(run: () => string, f: string, pos: Pos | null): string | null {
  const ev = logRoll(run(), f, pos);
  return ev ? `🎲 ${ev.f} = ${ev.total}${rollParts(ev)}` : null;
}

// like CYOA Calc: the formula, the die, the last result, older ones faded
export function DiceRow({ st, run, getPos, area, formula, onFormula, labelW = 40 }: {
  st: State | null; run: () => string; getPos: () => Pos | null; area: boolean; formula: string; onFormula: (f: string) => void;
  labelW?: number;               // ptsEmptyRow: the Points row's label width, the two rows line up
}) {
  const [text, setText] = useState(formula);
  useEffect(() => { setText(formula); }, [formula]);
  const [spin, setSpin] = useState(0);
  const f = diceFormula(text);
  const rolls = (st?.journal ?? []).filter((j) => j.ev.k === 'roll' && !j.dropped).map((j) => j.ev as RollEv).slice(-7).reverse();
  const last = rolls[0];
  const roll = () => {
    if (!f) return;
    if (f !== formula) onFormula(f);
    setText(f);
    if (logRoll(run(), f, getPos())) setSpin((n) => n + 1);
  };
  return (
    <Stack data-lab="sheetDice" direction="row" alignItems="center" spacing={0.75} sx={{ mt: 0.5, p: '4px 6px', borderRadius: '9px', bgcolor: ROW_BG }}>
      <Typography sx={{ ...HEAD, width: labelW, flexShrink: 0 }}>Dice</Typography>
      <Box sx={{ ...fieldBox, width: 74, flexShrink: 0, py: '5px', borderColor: text.trim() && !f ? ORANGE : BTN_BD }}>
        <Field area={area} value={text} onChange={setText} onEnter={roll} placeholder={DICE_DEFAULT} label="Dice: 20, 4d6+2, d100-5" enterHint="go"
          style={{ textAlign: 'center', fontWeight: 700, fontSize: 15 }} />
      </Box>
      <SqBtn label={`Roll ${f ?? 'the dice'}`} onClick={roll} disabled={!f} sx={{ color: 'primary.main', opacity: f ? 1 : 0.4 }}>
        <Casino key={spin} sx={spin ? { animation: 'nbRoll .4s ease-out', '@keyframes nbRoll': { from: { transform: 'rotate(-200deg) scale(.7)' }, to: { transform: 'none' } } } : undefined} />
      </SqBtn>
      {last ? (
        <Box key={spin} title={`${last.f}${rollParts(last)}`} sx={{
          minWidth: 30, textAlign: 'center', fontWeight: 800, fontSize: 19, color: 'primary.main', flexShrink: 0,
          animation: spin ? 'nbIn .4s' : undefined, '@keyframes nbIn': { from: { opacity: 0 }, to: { opacity: 1 } },
        }}>{last.total}</Box>
      ) : (
        <Typography noWrap sx={{ fontSize: 12.5, color: 'text.secondary', minWidth: 0 }}>20, 4d6+2, d100-5</Typography>
      )}
      {last && (
        <Typography noWrap sx={{ fontSize: 12.5, color: 'rgba(255,255,255,.4)', minWidth: 0, flex: 1 }}>
          {rollParts(last) ? <span style={{ color: 'rgba(255,255,255,.6)' }}>{`${last.f}${rollParts(last)} `}</span> : null}
          {rolls.slice(1).map((r) => r.total).join(' ')}
        </Typography>
      )}
    </Stack>
  );
}

// the block under the sheet's head: points, then dice. full (ptsMode): the whole sheet is this mode.
// shrink (PC window): gives way – scrolls – when the build below would get less than its two lines
export function SheetTools({ children, full, shrink }: { children: ReactNode; full?: boolean; shrink?: boolean }) {
  return (
    <Box data-nb-tools sx={{
      px: 1, pt: 0.5, overflowY: 'auto', overscrollBehavior: 'contain',
      ...(full ? { flex: '0 1 auto', minHeight: 0, pb: 'calc(env(safe-area-inset-bottom, 0px) + 10px)' }
        : shrink ? { flex: '0 1 auto', minHeight: 96, pb: 0.75, borderBottom: `1px solid ${PANEL_BD}` }
          : { pb: 0.75, flexShrink: 0, maxHeight: '42vh', borderBottom: `1px solid ${PANEL_BD}` }),
    }}>
      {children}
    </Box>
  );
}
