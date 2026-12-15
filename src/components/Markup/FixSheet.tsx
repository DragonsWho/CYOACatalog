// "Fix this card": name, prices, how many times it can be taken, rules, frame, "not a card" – with a reason and
// "suggest to everyone". Saving writes operations to the player's own layer at once; nothing waits for a review.
// A phone gets a bottom sheet over the notebook's bar, a PC a panel on the right. While the sheet asks to point at
// cards on the page it folds into one line.
// The form is label-left rows (one line each where it can be); the foot – why, where the game says so, for whom,
// Save – is always there at the same height, so nothing jumps when the first change is made.

import { useContext, useEffect, useMemo, useState } from 'react';
import { Box, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import CropFreeOutlined from '@mui/icons-material/CropFreeOutlined';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import RateReviewOutlined from '@mui/icons-material/RateReviewOutlined';
import RestoreOutlined from '@mui/icons-material/RestoreOutlined';
import { AuthContext } from '../../pocketbase/pocketbase';
import { useGameLab } from '../GameLab/flags';
import { nbHost } from '../Notebook/v2/bridge';
import { FG, PANEL_BD, PANEL_BG, ROW_BG, Z } from '../Notebook/v2/look';
import { PageText, fetchBundleJson } from '../StaticViewer/bundle';
import { Dim, Foot, PointBar } from './Foot';
import { GROUP_RULES, givesIn, MkCard, MkRef, MkRule, MkUp, NewOp, Price, REASONS, RULES, mkId, pickText, priceText, ruleLine, rulesOf, samePrice, unitFit, unitMatchKey, upName } from './model';
import { RuleAdd, RuleBench, RuleRows, dot, useRuleNames, useUnits } from './RuleBench';
import { PageCut } from './PageCanvas';
import { mkEdit, mkRuleSendable, mkUi, mkUndo, useMk } from './store';
import { Btn, Chip, Fld, GroupIcon, Row, Seg, Strip } from './ui';

const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const num = (s: string) => Number(s.replace(',', '.').replace(/[−–—]/g, '-'));

interface PRow { gain: boolean; v: string; u: string }
const rowsOf = (c: Price[]): PRow[] => c.map(([d, u]) => ({ gain: d > 0, v: String(Math.abs(d)), u: u ?? '' }));
const priceOfRows = (rows: PRow[]): Price[] => rows
  .filter((r) => r.v.trim() !== '' && Number.isFinite(num(r.v)) && num(r.v) !== 0)
  .map((r): Price => [(r.gain ? 1 : -1) * Math.abs(num(r.v)), r.u.trim() || null]);

// an upgrade on the sheet: name, amount ("+5" = it gives points), unit; price parts past the first (a moderator's or
// an agent's) ride along untouched
interface URow { n: string; v: string; u: string; rest: Price[] }
const upRowsOf = (ups: MkUp[] | undefined): URow[] => (ups ?? []).map((x) => ({
  n: x.n, v: x.c[0] ? `${x.c[0][0] > 0 ? '+' : ''}${Math.abs(x.c[0][0])}` : '', u: x.c[0]?.[1] ?? '', rest: x.c.slice(1),
}));
const upsOfRows = (rows: URow[]): MkUp[] => rows
  .filter((r) => r.n.trim() || r.v.trim() || r.rest.length) // a row left empty is not an upgrade
  .map((r) => ({ n: r.n.trim(), c: [...priceOfRows([{ gain: /^\s*\+/.test(r.v), v: r.v.replace(/^\s*\+/, ''), u: r.u }]), ...r.rest] }));

export function useKeyboard(): { inset: number; height: number } {
  const [v, setV] = useState({ inset: 0, height: typeof window !== 'undefined' ? window.innerHeight : 800 });
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const f = () => setV({ inset: Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)), height: Math.round(vv.height) });
    f();
    vv.addEventListener('resize', f);
    vv.addEventListener('scroll', f);
    return () => { vv.removeEventListener('resize', f); vv.removeEventListener('scroll', f); };
  }, []);
  return v;
}

export default function FixSheet({ wide }: { wide: boolean }) {
  const mk = useMk();
  const card = mk.ui.fix ? mk.byId.get(mk.ui.fix) : null;
  if (!card || !mk.manifest) return null;
  return <Sheet key={card.id} card={card} wide={wide} />;
}

function Sheet({ card, wide }: { card: MkCard; wide: boolean }) {
  const mk = useMk();
  const gl = useGameLab();
  const { user } = useContext(AuthContext);
  const m = mk.manifest!;
  const kb = useKeyboard();
  const [n, setN] = useState(card.n);
  const [rows, setRows] = useState<PRow[]>(() => rowsOf(card.c));
  const [takes, setTakes] = useState(card.takes);
  const [ups, setUps] = useState<URow[]>(() => upRowsOf(card.ups));
  const [rules, setRules] = useState<MkRule[]>(card.rules);
  const [gone, setGone] = useState(card.gone);
  const [why, setWhy] = useState<string | null>(null);
  const [whyText, setWhyText] = useState('');
  const [whyOwn, setWhyOwn] = useState(false); // typing the reason instead of picking one
  const [ref, setRef] = useState<MkRef | undefined>();
  const [share, setShare] = useState(() => lsGet('mk.share') !== '0');
  const [gsel, setGsel] = useState<string[]>(card.gs); // its groups: usually one, but it is a tag – a card may wear several
  const [rule, setRule] = useState<MkRule | null>(null); // the rule on the bench
  // rules made here for a whole group of the card (op grule): every card of it obeys them; scope = the bench's ('' = this card)
  const [gnew, setGnew] = useState<{ g: string; rule: MkRule }[]>([]);
  const [scope, setScope] = useState('');
  const [words, setWords] = useState<null | 'ask' | 'mech'>(null);
  const [wordsText, setWordsText] = useState('');
  const [pointFor, setPointFor] = useState<null | 'rule' | 'ref'>(null);

  // what the page's text says inside the frame: one tap instead of typing (an input aid, not a check)
  const [text, setText] = useState<PageText | null>(null);
  const chips = gl('fixChips');
  useEffect(() => {
    const f = m.pages[card.page]?.text;
    if (!chips || !f) return undefined;
    let off = false;
    fetchBundleJson<PageText>(m.key, f).then((t) => !off && setText(t)).catch(() => {});
    return () => { off = true; };
  }, [chips, m, card.page]);
  const units = useUnits();
  const { cn, gn } = useRuleNames();
  const lines = useMemo(() => {
    if (!text) return [];
    const [x0, y0, x1, y1] = card.b;
    return text.lines.filter((l) => { const cx = (l.b[0] + l.b[2]) / 2; const cy = (l.b[1] + l.b[3]) / 2; return cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1; }).map((l) => l.t.trim()).filter(Boolean);
  }, [text, card.b]);
  const nameChips = useMemo(() => [...new Set(lines.filter((t) => t.length >= 2 && t.length <= 48 && t.split(/\s+/).length <= 6 && /\p{L}{2}/u.test(t) && !/^[+\-−–]?\s*\d/.test(t)))].filter((t) => t !== n).slice(0, 5), [lines, n]);
  const priceChips = useMemo(() => {
    const out: Price[] = [];
    for (const t of lines) {
      const short = t.split(/\s+/).length <= 5;
      for (const hit of t.matchAll(/([+\-−–]?)\s*(\d+(?:[.,]\d+)?)\s*([A-Za-z]{1,14})?/g)) {
        const fit = hit[3] ? unitFit(hit[3], units) : null;
        const u = fit && 'same' in fit ? fit.same : null;
        if (!u && !short) continue;
        const v = num(hit[2]);
        if (!v) continue;
        const gain = hit[1] === '+' || /\bgain|\bget\b|\breceive/i.test(t);
        const pr: Price = [gain ? v : -v, u ?? units[0] ?? null];
        if (!out.some((o) => o[0] === pr[0] && o[1] === pr[1])) out.push(pr);
      }
    }
    return out.slice(0, 6);
  }, [lines, units]);

  // unitCheck: a unit typed as the game writes it but for case / plural is saved in the game's spelling; one new to
  // the game is offered the near ones ("Pionts" → Points?) and asked once before saving (the game may really have it)
  const checkUnits = gl('unitCheck') && units.length > 0;
  const spell = (u: string | null): string | null => { const f = checkUnits ? unitFit(u, units) : null; return f && 'same' in f ? f.same : u; };
  const respell = (c: Price[]): Price[] => c.map(([d, u]) => [d, spell(u)]);
  const price = respell(priceOfRows(rows));
  const upsNow = upsOfRows(ups).map((x) => ({ n: x.n, c: respell(x.c) }));
  const freshUnits = checkUnits ? [...new Map([...price, ...upsNow.flatMap((x) => x.c)].flatMap(([, u]) => {
    const f = unitFit(u, units);
    return f && 'fresh' in f ? [[unitMatchKey(f.fresh), f] as const] : [];
  })).values()] : [];
  const [askUnits, setAskUnits] = useState(false);
  // "did you mean": the typed unit replaced everywhere on the sheet
  const pickUnit = (from: string, to: string) => {
    const k = unitMatchKey(from);
    setRows(rows.map((r) => (unitMatchKey(r.u) === k ? { ...r, u: to } : r)));
    setUps(ups.map((r) => (unitMatchKey(r.u) === k ? { ...r, u: to } : r)));
    setAskUnits(false);
  };
  const ch = {
    gone: gone !== card.gone,
    name: n.trim() !== card.n,
    cost: !samePrice(price, card.c),
    takes: takes !== card.takes,
    group: gsel.length !== card.gs.length || gsel.some((g) => !card.gs.includes(g)),
    rules: JSON.stringify(rules) !== JSON.stringify(card.rules) || gnew.length > 0,
    ups: JSON.stringify(upsNow) !== JSON.stringify(card.ups ?? []),
  };
  const any = Object.values(ch).some(Boolean);
  const reasons = useMemo(() => {
    const out: string[] = [];
    const add = (l: readonly string[]) => l.forEach((x) => { if (!out.includes(x)) out.push(x); });
    if (ch.gone && gone) add(REASONS.del);
    if (ch.name) add(REASONS.name);
    if (ch.cost) add(REASONS.cost);
    if (ch.takes) add(REASONS.takes);
    if (ch.group) add(REASONS.group);
    if (ch.rules) add(REASONS.rule);
    if (ch.ups) add(REASONS.ups);
    return out;
  }, [ch.gone, ch.name, ch.cost, ch.takes, ch.group, ch.rules, ch.ups, gone]);
  const picked = why && reasons.includes(why) ? why : reasons[0];
  const reason = (whyOwn && whyText.trim()) || picked || 'Fix';

  const close = () => mkUi({ fix: null, point: null });
  const save = (unitsOk = false) => {
    if (freshUnits.length && !unitsOk) { setAskUnits(true); return; }
    const base = { card: card.id, page: card.page, why: reason, ...(ref ? { ref } : {}), share };
    const ops: NewOp[] = [];
    if (ch.gone) ops.push({ ...base, op: gone ? 'del' : 'undel' });
    if (ch.name) ops.push({ ...base, op: 'name', n: n.trim() });
    if (ch.cost) ops.push({ ...base, op: 'cost', c: price });
    if (ch.takes) ops.push({ ...base, op: 'takes', takes });
    if (ch.ups) ops.push({ ...base, op: 'ups', ups: upsNow });
    for (const g of gsel) if (!card.gs.includes(g)) ops.push({ ...base, op: 'group', g, on: true });
    for (const g of card.gs) if (!gsel.includes(g)) ops.push({ ...base, op: 'group', g, on: false });
    for (const r of rules) {
      const was = card.rules.find((x) => x.id === r.id);
      if (!was || JSON.stringify(was) !== JSON.stringify(r)) ops.push({ ...base, op: 'rule', rule: r });
    }
    for (const was of card.rules) if (!rules.some((r) => r.id === was.id)) ops.push({ ...base, op: 'unrule', rid: was.id });
    for (const x of gnew) ops.push({ ...base, share: share && mkRuleSendable(x.g, x.rule), op: 'grule', g: x.g, rule: x.rule, card: '', page: mk.groups.find((g) => g.id === x.g)?.page ?? card.page });
    lsSet('mk.share', share ? '1' : '0');
    const made = mkEdit(...ops);
    close();
    if (made.length) nbHost()?.toast?.(share ? 'Fixed for you – suggested to everyone' : 'Fixed for you', () => mkUndo(made.map((o) => o.id)));
  };
  const sendWords = () => {
    const t = wordsText.trim();
    if (!t || !words) return;
    mkEdit({ op: words, text: t, card: card.id, page: card.page, why: words === 'ask' ? 'In words' : 'New mechanic', ...(ref ? { ref } : {}), share: true });
    nbHost()?.toast?.(words === 'ask' ? 'Sent – someone will turn it into a rule' : 'Sent to the site’s author');
    setWords(null); setWordsText('');
  };

  // pointing at cards on the page
  const startPoint = (what: 'rule' | 'ref') => { setPointFor(what); mkUi({ point: { ids: what === 'rule' ? rule?.cards ?? [] : [], one: what === 'ref' } }); };
  const endPoint = (ok: boolean) => {
    const ids = mk.ui.point?.ids ?? [];
    if (ok && pointFor === 'rule' && rule) setRule({ ...rule, cards: ids.filter((i) => i !== card.id) });
    if (ok && pointFor === 'ref') { const c = mk.byId.get(ids[0]); setRef(c ? { page: c.page, b: c.b, card: c.id } : undefined); }
    setPointFor(null);
    mkUi({ point: null });
  };
  if (pointFor) {
    const cnt = mk.ui.point?.ids.length ?? 0;
    return (
      <PointBar wide={wide} onCancel={() => endPoint(false)} onDone={() => endPoint(true)} off={pointFor === 'ref' && !cnt}>
        {pointFor === 'rule' ? 'Tap the cards this rule is about' : 'Tap the card where the game says so'}
        {pointFor === 'rule' && <Dim> · {cnt} picked</Dim>}
      </PointBar>
    );
  }

  const saveRule = () => {
    if (!rule) return;
    const r = { ...rule, t: rule.t.trim() };
    // to the card or to one of its groups: out of the other list (a rule may be moved between them)
    const up = <T,>(xs: T[], id: (x: T) => string, make: T) => (xs.some((x) => id(x) === r.id) ? xs.map((x) => (id(x) === r.id ? make : x)) : [...xs, make]);
    if (scope) { setGnew((xs) => up(xs.filter((x) => x.g === scope || x.rule.id !== r.id), (x) => x.rule.id, { g: scope, rule: r })); setRules((rs) => rs.filter((x) => x.id !== r.id)); }
    else { setRules((rs) => up(rs, (x) => x.id, r)); setGnew((xs) => xs.filter((x) => x.rule.id !== r.id)); }
    setRule(null);
  };
  const live = mk.groups.filter((g) => !g.gone);
  const near = [...live.filter((g) => g.page === card.page), ...live.filter((g) => g.page !== card.page)]; // this page's groups first
  const curGs = live.filter((g) => gsel.includes(g.id));
  const toggleG = (id: string) => setGsel(gsel.includes(id) ? gsel.filter((x) => x !== id) : [...gsel, id]);
  const newRule = (k: string) => { setRule({ id: mkId(), k, t: '' }); setScope(''); setWords(null); };
  const setRow = (i: number, p: Partial<PRow>) => setRows(rows.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const setUp = (i: number, p: Partial<URow>) => setUps(ups.map((x, j) => (j === i ? { ...x, ...p } : x)));
  // "Price grows" by a minus is how players faked an upgrade: next takes cheaper, then free without end. On a card that
  // gives points a minus is the honest "gives more each take" – the bench shows it as a plus there
  const scaleDown = rule?.k === 'scale' && (rule.n ?? 0) < 0 && !givesIn(price, rule.unit);
  const groupRules = rulesOf({ ...card, rules: [] }, mk.groups);
  const refName = ref ? (ref.card ? mk.byId.get(ref.card)?.n : null) || `page ${ref.page + 1}` : null;
  const takeOpts: [number, string][] = [[1, 'once'], [2, '×2'], [3, '×3'], [5, '×5'], [0, 'any']];
  if (!takeOpts.some(([v]) => v === takes)) takeOpts.splice(4, 0, [takes, `×${takes}`]);
  const sub = card.from === 'mine' ? 'added by you' : card.edited.length ? `you changed: ${card.edited.join(', ')}` : null;

  return (
    <Box data-mk-fix sx={{
      position: 'fixed', zIndex: Z + 12, bgcolor: PANEL_BG, color: FG, display: 'flex', flexDirection: 'column',
      ...(wide
        ? { right: 16, top: 76, maxHeight: 'calc(100vh - 128px)', width: 380, border: `1px solid ${PANEL_BD}`, borderRadius: '12px', boxShadow: '0 10px 40px rgba(0,0,0,.7)' }
        : { left: 0, right: 0, bottom: `${kb.inset}px`, maxHeight: `${Math.round(kb.height * 0.86)}px`, borderTop: `1px solid ${PANEL_BD}`, borderRadius: '14px 14px 0 0', boxShadow: '0 -8px 30px rgba(0,0,0,.6)' }),
    }}>
      {/* head, one line: the card itself (it is under the sheet now), its name, close */}
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', pl: 1.25, pr: 0.5, height: 46, flexShrink: 0, borderBottom: `1px solid ${PANEL_BD}` }}>
        <PageCut m={m} page={card.page} b={card.b} maxW={44} maxH={34} pad={2} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography noWrap sx={{ fontSize: 14, fontWeight: 700, lineHeight: 1.25 }}>{card.n || 'New card'}</Typography>
          <Typography noWrap sx={{ fontSize: 11, color: 'text.secondary', lineHeight: 1.25 }}>Fix this card · page {card.page + 1}{sub ? ` · ${sub}` : ''}</Typography>
        </Box>
        <Btn kind="ghost" icon={<CloseIcon />} label="Close" onClick={close} />
      </Box>

      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', px: 1.25, opacity: gone ? 0.5 : 1 }}>
        <Row label="Name" top>
          <Fld value={n} onChange={setN} placeholder="As the game writes it" label="Card name" />
          {nameChips.length > 0 && <Strip>{nameChips.map((t) => <Chip key={t} onClick={() => setN(t)}>{t}</Chip>)}</Strip>}
        </Row>

        <Row label="Price">
          {rows.map((r, i) => (
            <Box key={i} sx={{ display: 'flex', gap: 0.6, alignItems: 'center' }}>
              <Seg value={r.gain ? 'g' : 'c'} onChange={(v) => setRow(i, { gain: v === 'g' })} options={[['c', '− costs'], ['g', '+ gives']]} />
              <Fld value={r.v} onChange={(v) => setRow(i, { v })} placeholder="0" w={54} numeric label="Amount" />
              <Fld value={r.u} onChange={(u) => setRow(i, { u })} placeholder="points" label="Unit" />
              <Btn kind="ghost" icon={<CloseIcon />} label="Remove this price" onClick={() => setRows(rows.filter((_, j) => j !== i))} sx={{ minWidth: 28, width: 28 }} />
            </Box>
          ))}
          {rows.length > 0 && <Typography sx={{ fontSize: 11.5, color: 'text.secondary', lineHeight: 1.3 }}>− costs: what taking the card spends. + gives: what it adds (“+1 Student”, “Gain a perk” = +1 Perk). Pick the game’s own unit below.</Typography>}
          <Strip>
            {!rows.length && <Typography sx={{ fontSize: 13.5, fontWeight: 700, pr: 0.5, flexShrink: 0 }}>free</Typography>}
            <Chip icon={<AddIcon />} onClick={() => setRows([...rows, { gain: false, v: '', u: rows[0]?.u ?? units[0] ?? '' }])}>{rows.length ? 'another' : 'price'}</Chip>
            {rows.length > 0 && <Chip onClick={() => setRows([])}>free</Chip>}
            {priceChips.map((pr) => <Chip key={`${pr[0]}${pr[1]}`} onClick={() => setRows(rowsOf([pr]))}>{priceText([pr])}</Chip>)}
            {rows.length > 0 && units.length > 0 && (
              <>
                <Box sx={{ width: '1px', height: 18, bgcolor: PANEL_BD, flexShrink: 0, mx: 0.25 }} />
                {units.slice(0, checkUnits ? 8 : 5).map((u) => <Chip key={u} on={unitMatchKey(rows[rows.length - 1].u) === unitMatchKey(u)} onClick={() => setRow(rows.length - 1, { u })}>{u}</Chip>)}
              </>
            )}
          </Strip>
          {freshUnits.map((f) => (
            <Strip key={f.fresh}>
              <Typography sx={{ fontSize: 11.5, color: '#ffb74d', lineHeight: 1.3, flexShrink: 0 }}>“{f.fresh}” is new to this game{f.near.length ? ' – did you mean' : ''}</Typography>
              {f.near.map((u) => <Chip key={u} onClick={() => pickUnit(f.fresh, u)}>{u}</Chip>)}
            </Strip>
          ))}
        </Row>

        <Row label="Takes">
          <Seg grow value={takes} onChange={setTakes} options={takeOpts} />
        </Row>

        <Row label="Levels">
          {ups.map((r, i) => (
            <Box key={i} sx={{ display: 'flex', gap: 0.6, alignItems: 'center' }}>
              <Fld value={r.n} onChange={(v) => setUp(i, { n: v })} placeholder={upName(undefined, i)} label={`Name of upgrade ${i + 1}`} />
              <Fld value={r.v} onChange={(v) => setUp(i, { v })} placeholder="0" w={54} label={`Price of upgrade ${i + 1}; +5 = it gives`} />
              <Fld value={r.u} onChange={(v) => setUp(i, { u: v })} placeholder={units[0] ?? 'points'} w={70} label="Unit" />
              <Btn kind="ghost" icon={<CloseIcon />} label="Remove this upgrade" onClick={() => setUps(ups.filter((_, j) => j !== i))} sx={{ minWidth: 28, width: 28 }} />
            </Box>
          ))}
          <Strip>
            <Chip icon={<AddIcon />} onClick={() => setUps([...ups, { n: '', v: '', u: ups[ups.length - 1]?.u ?? rows[0]?.u ?? units[0] ?? '', rest: [] }])}>{ups.length ? 'another upgrade' : 'upgrade'}</Chip>
            {!ups.length && <Typography sx={{ fontSize: 11.5, color: 'text.secondary', lineHeight: 1.3 }}>pay more for a better version – each level its own price</Typography>}
          </Strip>
        </Row>

        <Row label="Group">
          <Strip>
            {curGs.map((g) => <Chip key={g.id} on icon={dot(g.col)} onClick={() => toggleG(g.id)}>{g.n || 'unnamed'}</Chip>)}
            {near.filter((g) => !gsel.includes(g.id) && g.page === card.page).map((g) => <Chip key={g.id} icon={dot(g.col)} onClick={() => toggleG(g.id)}>{g.n || 'unnamed'}</Chip>)}
            <Chip icon={<AddIcon />} onClick={() => mkUi({ fix: null, point: null, grp: { id: `g-${mkId()}`, fresh: true, cards: [card.id] } })}>new group</Chip>
          </Strip>
          {curGs.map((g) => (
            <Box key={g.id} sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
              <Typography noWrap sx={{ flex: 1, minWidth: 0, fontSize: 12, color: 'text.secondary' }}>{curGs.length > 1 ? `${g.n || 'unnamed'}: ` : ''}{pickText(g)} · {g.cards.length} cards</Typography>
              <Btn small icon={<GroupIcon max={g.max} />} label="Its rule and its cards" onClick={() => mkUi({ fix: null, point: null, grp: { id: g.id, cards: g.cards } })}>{curGs.length > 1 ? 'Open' : 'Open the group'}</Btn>
            </Box>
          ))}
        </Row>

        <Row label="Rules">
          <RuleRows rules={rules} gives={(r) => givesIn(price, r.unit)} onEdit={(r) => { setRule(r); setScope(''); setWords(null); }} onRemove={(r) => setRules(rules.filter((x) => x.id !== r.id))} />
          {gnew.length > 0 && live.filter((g) => gnew.some((x) => x.g === g.id)).map((g) => (
            <Box key={g.id} sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <Typography sx={{ fontSize: 11.5, color: 'text.secondary', display: 'flex', alignItems: 'center', gap: 0.5 }}>{dot(g.col)} for every card of “{g.n || 'unnamed'}”</Typography>
              <RuleRows rules={gnew.filter((x) => x.g === g.id).map((x) => x.rule)} onEdit={(r) => { setRule(r); setScope(g.id); setWords(null); }} onRemove={(r) => setGnew(gnew.filter((x) => x.rule.id !== r.id))} />
            </Box>
          ))}
          {groupRules.length > 0 && (
            <Typography sx={{ fontSize: 12, lineHeight: 1.35, color: 'text.secondary' }}>
              From its group: {groupRules.map(({ r, g }) => `${ruleLine(r, cn, gn, givesIn(price, r.unit))} (${g!.n || 'group'})`).join(' · ')}
            </Typography>
          )}
          {!rule && !words && (
            <RuleAdd defs={RULES} onNew={newRule}
              extra={<Btn small icon={<RateReviewOutlined />} label="Describe it in words – a moderator or a helper sets the rule up" onClick={() => setWords('ask')}>In words</Btn>}
              more={<Btn small kind="info" onClick={() => setWords('mech')}>The game needs another kind…</Btn>} />
          )}
          {rule && (
            <RuleBench key={rule.id} rule={rule} onChange={setRule} onCancel={() => setRule(null)} onSave={saveRule} isNew={!rules.some((x) => x.id === rule.id)} price={price} takes={takes}
              onPoint={() => startPoint('rule')} groups={scope ? near.filter((g) => g.id !== scope) : near}
              scope={curGs.length && GROUP_RULES.includes(rule.k) ? {
                value: scope, onChange: setScope,
                options: [['', 'This card'], ...curGs.slice(0, 2).map((g): [string, string] => [g.id, `All of “${(g.n || 'group').slice(0, 18)}”`])],
              } : undefined}
              hint={scope ? `Every card of “${mk.groups.find((g) => g.id === scope)?.n || 'the group'}” obeys it – cards added later too.` : undefined}
              warn={scaleDown ? 'Each next take cheaper? That makes later takes free. To pay extra for a better version, add an upgrade under “Levels” instead.'
                : scope && rule.g === scope ? 'A rule for the whole group can’t point at the group itself – pick another group or cards.' : undefined} />
          )}
          {words && (
            <Box sx={{ p: 1, borderRadius: '8px', border: `1px solid ${PANEL_BD}`, bgcolor: ROW_BG, display: 'flex', flexDirection: 'column', gap: 0.75 }}>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary', lineHeight: 1.35 }}>
                {words === 'ask' ? 'What is wrong here and how should it be? A moderator or a helper turns it into a rule.' : 'What does the game do that the list cannot express? This goes to the site’s author.'}
              </Typography>
              <Fld value={wordsText} onChange={setWordsText} lines={3} autoFocus label="In your words"
                placeholder={words === 'ask' ? 'Fireball is 2 cheaper if you took the Staff of Flame (page 2)' : 'Every third perk of one school is free'} />
              <Box sx={{ display: 'flex', gap: 0.75, justifyContent: 'flex-end' }}>
                <Btn small onClick={() => { setWords(null); setWordsText(''); }}>Cancel</Btn>
                <Btn small kind="primary" off={!wordsText.trim()} onClick={sendWords}>Send</Btn>
              </Box>
            </Box>
          )}
        </Row>

        <Row label="Frame">
          <Box sx={{ display: 'flex', gap: 0.6 }}>
            <Btn grow icon={<CropFreeOutlined />} onClick={() => mkUi({ frame: { page: card.page, id: card.id } })}>Adjust the frame</Btn>
            <Btn kind="danger" on={gone} icon={gone ? <RestoreOutlined /> : <DeleteOutline />} onClick={() => setGone(!gone)}>{gone ? 'It is a card' : 'Not a card'}</Btn>
          </Box>
        </Row>
      </Box>

      {askUnits && freshUnits.length > 0 && (
        <Box sx={{ mx: 1.25, mb: 0.75, p: 1, borderRadius: '8px', border: '1px solid #ffb74d', bgcolor: ROW_BG, display: 'flex', flexDirection: 'column', gap: 0.75 }}>
          <Typography sx={{ fontSize: 12.5, lineHeight: 1.35 }}>
            Add {freshUnits.length === 1 ? 'a new currency' : 'new currencies'} {freshUnits.map((f) => `“${f.fresh}”`).join(', ')}? This game has: {units.slice(0, 6).join(', ')}{units.length > 6 ? '…' : ''}. Not a typo?
          </Typography>
          <Box sx={{ display: 'flex', gap: 0.75, justifyContent: 'flex-end' }}>
            <Btn small onClick={() => setAskUnits(false)}>Back</Btn>
            <Btn small kind="primary" onClick={() => { setAskUnits(false); save(true); }}>Yes, add {freshUnits.length === 1 ? 'it' : 'them'}</Btn>
          </Box>
        </Box>
      )}
      <Foot wide={wide} any={any} reasons={reasons} picked={picked} onPick={setWhy} own={whyOwn} setOwn={setWhyOwn} text={whyText} setText={setWhyText}
        place={{ name: refName, toggle: () => (ref ? setRef(undefined) : startPoint('ref')) }} share={share} setShare={setShare} user={!!user} onSave={() => save()} />
    </Box>
  );
}
