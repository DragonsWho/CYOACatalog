// The rule editor shared by the card's sheet and the group's: the list of rules, the "add a rule" buttons and the
// bench where one rule is set up (the game's words → what it is about → numbers). Pointing at cards on the page is
// the sheet's (it folds into one line meanwhile): the bench only asks for it.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import EditOutlined from '@mui/icons-material/EditOutlined';
import ExpandMore from '@mui/icons-material/ExpandMore';
import TouchAppOutlined from '@mui/icons-material/TouchAppOutlined';
import { PANEL_BD, ROW_BG } from '../Notebook/v2/look';
import { About, CostMode, givesIn, MkGroup, MkRule, Price, RuleDef, ruleDef, ruleLine, ruleLinked, scaleSteps } from './model';
import { useMk } from './store';
import { Btn, Chip, DIM, Fld, RuleIcon, Seg, Strip, WARN } from './ui';

const num = (s: string) => Number(s.replace(',', '.').replace(/[−–—]/g, '-'));
export const dot = (col: string) => <Box sx={{ width: 9, height: 9, borderRadius: 99, bgcolor: col, flexShrink: 0 }} />;

// the game's currencies, most used first
export function useUnits(): string[] {
  const mk = useMk();
  return useMemo(() => {
    const cnt = new Map<string, number>();
    for (const c of mk.cards) for (const [, u] of c.c) if (u) cnt.set(u.toLowerCase(), (cnt.get(u.toLowerCase()) ?? 0) + 1);
    return [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map((x) => x[0]);
  }, [mk.cards]);
}

export function useRuleNames() {
  const mk = useMk();
  return {
    cn: (i: string) => mk.byId.get(i)?.n || '?',
    gn: (i: string) => mk.groups.find((g) => g.id === i)?.n || 'group',
  };
}

// the rules as rows: what each says, edit, remove
export function RuleRows({ rules, onEdit, onRemove, gives }: { rules: MkRule[]; onEdit: (r: MkRule) => void; onRemove: (r: MkRule) => void; gives?: (r: MkRule) => boolean }) {
  const { cn, gn } = useRuleNames();
  return (
    <>
      {rules.map((r) => (
        <Box key={r.id} sx={{ display: 'flex', gap: 0.5, alignItems: 'center', pl: 1, pr: 0.25, py: 0.4, borderRadius: '7px', bgcolor: ROW_BG }}>
          <Box sx={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 1.3 }}>
            <Box component="span" sx={{ color: DIM }}><RuleIcon k={r.k} /></Box> <b>{ruleLine(r, cn, gn, gives?.(r))}</b>
            {r.t && ruleLinked(r) && <Typography noWrap sx={{ fontSize: 11.5, color: 'text.secondary' }}>“{r.t}”</Typography>}
            {!ruleLinked(r) && ruleDef(r.k).about.length > 0 && <Typography sx={{ fontSize: 11.5, color: WARN }}>nothing linked – a hint only</Typography>}
          </Box>
          <Btn kind="ghost" small icon={<EditOutlined />} label="Edit this rule" onClick={() => onEdit(r)} />
          <Btn kind="ghost" small icon={<CloseIcon />} label="Remove this rule" onClick={() => onRemove(r)} />
        </Box>
      ))}
    </>
  );
}

// "+ Requires", "+ Not with", … and the rest under More; extra = the sheet's own buttons after them
export function RuleAdd({ defs, onNew, extra, more: moreExtra }: { defs: RuleDef[]; onNew: (k: string) => void; extra?: React.ReactNode; more?: React.ReactNode }) {
  const [more, setMore] = useState(false);
  const rest = defs.filter((d) => !d.common && !d.old && !d.staff);
  return (
    <>
      <Strip>
        {defs.filter((d) => d.common).map((d) => <Btn key={d.k} small icon={<AddIcon />} onClick={() => { setMore(false); onNew(d.k); }}>{d.label}</Btn>)}
        {(rest.length > 0 || moreExtra) && <Btn small on={more} icon={<ExpandMore sx={{ transform: more ? 'rotate(180deg)' : undefined }} />} onClick={() => setMore(!more)}>More</Btn>}
        {extra}
      </Strip>
      {more && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.6 }} onClick={() => setMore(false)}>
          {rest.map((d) => <Btn key={d.k} small onClick={() => onNew(d.k)}>{d.label}</Btn>)}
          {moreExtra}
        </Box>
      )}
    </>
  );
}

interface BenchProps {
  rule: MkRule;
  onChange: (r: MkRule) => void;
  onCancel: () => void;
  onSave: () => void;
  isNew: boolean;
  onPoint: () => void;            // the sheet asks to tap the rule's cards on the page
  groups: MkGroup[];              // the groups to offer, nearest first
  hint?: string;                  // a line under the head: whom the rule is for
  warn?: string;                  // a line above the buttons; set = Save is off
  scope?: { value: string; options: [string, string][]; onChange: (v: string) => void }; // whom it is for: this card or a group
  price?: Price[];                // the card's price on the sheet now: "Price grows" shows what each take comes to
  takes?: number;                 // the card's takes on the sheet now (0 = any)
}

// one rule being set up. Keyed by the rule's id: what it is about and the number field start from the rule.
export function RuleBench({ rule, onChange, onCancel, onSave, isNew, onPoint, groups, hint, warn, scope, price, takes }: BenchProps) {
  const units = useUnits();
  const { cn } = useRuleNames();
  const def = ruleDef(rule.k);
  // "Price grows" on a card that gives points: the number is how much MORE it gives (stored as a cost, so −);
  // a plus for "more" is what people type – a minus there made the second take cost instead (2026-12-10)
  const scale = rule.k === 'scale' && !!price;
  const signOf = (unit: string | null | undefined) => (scale && givesIn(price!, unit) ? -1 : 1);
  const sign = signOf(rule.unit);
  const nOf = (v: string, s: number) => (v.trim() === '' || !Number.isFinite(num(v)) ? undefined : s * num(v) || 0);
  const [ruleN, setRuleN] = useState(rule.n == null ? '' : String(sign * rule.n));
  const [about, setAboutState] = useState<About | null>(rule.g ? 'group' : rule.cards?.length ? 'cards' : rule.k === 'requires' && rule.n != null ? 'points' : def.about[0] ?? null);
  // the rule points at one thing: cards, a group, or an amount of points
  const setAbout = (a: About) => {
    setAboutState(a);
    setRuleN('');
    onChange({ ...rule, cards: undefined, need: undefined, g: undefined, ...(rule.k === 'requires' ? { n: undefined, unit: undefined, most: undefined } : {}) });
  };
  // the card switched between costs and gives while the bench is open: the typed number keeps what it says
  const wasSign = useRef(sign);
  useEffect(() => {
    if (wasSign.current === sign) return;
    wasSign.current = sign;
    if (scale) onChange({ ...rule, n: nOf(ruleN, sign) });
  });
  const setNum = (v: string) => { setRuleN(v); onChange({ ...rule, n: nOf(v, scale ? sign : 1) }); };
  // a cost rule's unit: for "Price grows" the typed number keeps its meaning when the unit picks another price part
  const setCostUnit = (u: string) => { const unit = u.trim() || null; onChange({ ...rule, unit, ...(scale ? { n: nOf(ruleN, signOf(unit)) } : {}) }); };
  const cost = def.num === 'cost';
  const mode: CostMode = rule.mode ?? 'add';
  return (
    <Box sx={{ p: 1, borderRadius: '8px', border: `1px solid ${PANEL_BD}`, bgcolor: ROW_BG, display: 'flex', flexDirection: 'column', gap: 0.75 }}>
      <Typography sx={{ fontSize: 13, lineHeight: 1.3 }}><RuleIcon k={rule.k} /> <b>{def.label}</b> <Box component="span" sx={{ color: DIM }}>– {scale && sign < 0 ? 'every next take gives this much more' : def.hint}</Box></Typography>
      {hint && <Typography sx={{ fontSize: 12, lineHeight: 1.3, color: 'text.secondary' }}>{hint}</Typography>}
      {scope && <Seg small grow value={scope.value} onChange={scope.onChange} options={scope.options} />}
      <Fld value={rule.t} onChange={(t) => onChange({ ...rule, t })} placeholder="The game’s words: “Requires Fire Magic”" label="The game’s words" />
      {def.about.length > 1 && about && (
        <Seg small grow value={about} onChange={setAbout} options={def.about.map((a): [About, string] => [a, a === 'cards' ? 'Cards' : a === 'group' ? 'A group' : 'Points'])} />
      )}
      {about === 'cards' && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.6, alignItems: 'center' }}>
          {(rule.cards ?? []).map((id, i) => <Chip key={id} on icon={<CloseIcon />} onClick={() => onChange({ ...rule, cards: rule.cards!.filter((_, j) => j !== i) })}>{cn(id)}</Chip>)}
          <Btn small kind="info" icon={<TouchAppOutlined />} onClick={onPoint}>{rule.cards?.length ? 'Change the cards' : 'Tap the cards on the page'}</Btn>
        </Box>
      )}
      {about === 'cards' && def.need && (rule.cards?.length ?? 0) > 1 && (
        <Seg small grow value={rule.need ?? 1} onChange={(v) => onChange({ ...rule, need: v === 1 ? undefined : v })} options={[[1, 'one of them'], [2, 'two'], [3, 'three'], [0, 'all']]} />
      )}
      {about === 'group' && (
        <Strip max={132}>{groups.map((g) => <Chip key={g.id} on={rule.g === g.id} icon={dot(g.col)} onClick={() => onChange({ ...rule, g: g.id })}>{g.n || 'unnamed'}</Chip>)}</Strip>
      )}
      {rule.k === 'requires' && about === 'group' && (
        <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
          <Typography sx={{ fontSize: 13, color: DIM }}>at least</Typography>
          <Fld value={ruleN} onChange={setNum} placeholder="1" w={54} numeric label="How many from the group" />
          <Typography sx={{ fontSize: 13, color: DIM }}>taken from it</Typography>
        </Box>
      )}
      {rule.k === 'requires' && about === 'points' && (
        <Box sx={{ display: 'flex', gap: 0.6, alignItems: 'center' }}>
          {/* "at most": a stat that must stay low ("if your Attractiveness is below 2.5") */}
          <Seg small value={rule.most ? 'most' : 'least'} onChange={(v) => onChange({ ...rule, most: v === 'most' ? true : undefined })} options={[['least', 'at least'], ['most', 'at most']]} />
          <Fld value={ruleN} onChange={setNum} placeholder="5" w={56} numeric label="How many points" />
          <Fld value={rule.unit ?? ''} onChange={(u) => onChange({ ...rule, unit: u.trim() || null })} placeholder={units[0] ?? 'points'} label="Unit" />
        </Box>
      )}
      {cost && (
        <Box sx={{ display: 'flex', gap: 0.6, alignItems: 'center' }}>
          {rule.k !== 'scale' && <Seg small value={mode} onChange={(m) => onChange({ ...rule, mode: m === 'add' ? undefined : m })} options={[['add', '+ −'], ['mul', '×'], ['set', '=']]} />}
          <Fld value={ruleN} onChange={setNum} placeholder={mode === 'mul' ? '0.5 = half' : mode === 'set' ? 'new price' : rule.k === 'scale' ? (sign < 0 ? '25 = 25 more' : '+1 each') : '−2 = cheaper'} w={112} label="Number" />
          <Fld value={rule.unit ?? ''} onChange={setCostUnit} placeholder={units[0] ?? 'points'} label="Unit" />
        </Box>
      )}
      {scale && rule.n != null && (
        <Typography sx={{ fontSize: 12, lineHeight: 1.35, color: takes === 1 ? WARN : 'text.secondary' }}>
          {takes === 1 ? 'Takes is “once” above – set ×2 or more, or there is no next take.' : scaleSteps(price!, rule.n, rule.unit, takes ?? 0)}
        </Typography>
      )}
      {def.num === 'count' && <Fld value={ruleN} onChange={setNum} placeholder="+1 = one more pick" label="Number" />}
      {warn && <Typography sx={{ fontSize: 12, color: WARN, lineHeight: 1.35 }}>{warn}</Typography>}
      <Box sx={{ display: 'flex', gap: 0.75, justifyContent: 'flex-end' }}>
        <Btn small onClick={onCancel}>Cancel</Btn>
        <Btn small kind="primary" off={!!warn} onClick={() => { if (!warn) onSave(); }}>{isNew ? 'Add the rule' : 'Update the rule'}</Btn>
      </Box>
    </Box>
  );
}
