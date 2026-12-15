// "This group": its name, how many of its cards may be taken (one of them / up to N / any number), how many must
// be, free first picks, an own pool of points – and its cards. A group is a list of cards, not a zone: the cards are
// changed by tapping them on the page, on any page. Same place and the same foot as the card's sheet.

import { useContext, useEffect, useState } from 'react';
import { Box, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import ExpandMore from '@mui/icons-material/ExpandMore';
import RestoreOutlined from '@mui/icons-material/RestoreOutlined';
import TouchAppOutlined from '@mui/icons-material/TouchAppOutlined';
import { AuthContext } from '../../pocketbase/pocketbase';
import { nbHost } from '../Notebook/v2/bridge';
import { FG, PANEL_BD, PANEL_BG, Z } from '../Notebook/v2/look';
import { useKeyboard } from './FixSheet';
import { Dim, Foot, PointBar } from './Foot';
import { GROUP_RULES, GroupRule, MkRule, NewOp, REASONS, RULES, mkId, pickText } from './model';
import { RuleAdd, RuleBench, RuleRows } from './RuleBench';
import UnitSwap from './UnitSwap';
import { mkEdit, mkRuleSendable, mkUi, mkUndo, useMk } from './store';
import { Btn, DIM, Fld, GroupIcon, Row, Seg, Tick, WARN } from './ui';

// the kinds a group may hold, as the card's sheet offers them
const GDEFS = RULES.filter((d) => GROUP_RULES.includes(d.k));

const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const int = (s: string) => { const v = Math.round(Number(s.replace(',', '.'))); return Number.isFinite(v) && v > 0 ? v : 0; };

export default function GroupSheet({ wide }: { wide: boolean }) {
  const mk = useMk();
  const u = mk.ui.grp;
  if (!u || !mk.manifest) return null;
  return <Sheet key={u.id} id={u.id} fresh={!!u.fresh} wide={wide} />;
}

function Sheet({ id, fresh, wide }: { id: string; fresh: boolean; wide: boolean }) {
  const mk = useMk();
  const { user } = useContext(AuthContext);
  const kb = useKeyboard();
  const g = mk.groups.find((x) => x.id === id && !x.gone) ?? null;
  const cards = mk.ui.grp?.cards ?? [];
  const [n, setN] = useState(g?.n ?? '');
  const [kind, setKind] = useState<'any' | 'one' | 'n'>(!g ? 'one' : g.max === 0 ? 'any' : g.max === 1 ? 'one' : 'n');
  const [maxN, setMaxN] = useState(g && g.max > 1 ? String(g.max) : '2');
  const [minN, setMinN] = useState(g?.min ? String(g.min) : '');
  const [freeN, setFreeN] = useState(g?.free ? String(g.free) : '');
  const [poolN, setPoolN] = useState(g?.pool ? String(g.pool.n) : '');
  const [poolU, setPoolU] = useState(g?.pool?.unit ?? '');
  const [by, setBy] = useState<'takes' | 'cards'>(g?.by ?? 'takes');
  const [t, setT] = useState(g?.t ?? '');
  const [gone, setGone] = useState(false);
  const [more, setMore] = useState(!!g && (g.free > 0 || !!g.pool || g.by === 'cards'));
  const [why, setWhy] = useState<string | null>(null);
  const [whyText, setWhyText] = useState('');
  const [whyOwn, setWhyOwn] = useState(false);
  const [share, setShare] = useState(() => lsGet('mk.share') !== '0');
  const [both, setBoth] = useState(false);
  const [pointing, setPointing] = useState(fresh && !cards.length);
  const [rules, setRules] = useState<MkRule[]>(g?.rules ?? []); // the group's own rules: every card of it obeys them
  const [bench, setBench] = useState<MkRule | null>(null);       // the one on the bench
  const [pointRule, setPointRule] = useState(false);            // tapping the cards the rule is about
  const [swap, setSwap] = useState(false);                      // renaming a currency on its cards
  // a new group starts by asking for its cards
  useEffect(() => { if (pointing) mkUi({ point: { ids: cards } }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const max = kind === 'any' ? 0 : kind === 'one' ? 1 : Math.max(2, int(maxN));
  const rule: GroupRule = {
    n: n.trim(), max, min: max ? Math.min(int(minN), max) : int(minN), free: int(freeN),
    pool: int(poolN) ? { n: int(poolN), unit: poolU.trim() || null } : null, by, t: t.trim(),
    ...(g?.tag ? { tag: true } : {}), // a tag stays a tag (made on the agent desk)
  };
  const was: GroupRule | null = g ? { n: g.n, max: g.max, min: g.min, free: g.free, pool: g.pool, by: g.by, t: g.t, ...(g.tag ? { tag: true } : {}) } : null;
  const chRule = !was || JSON.stringify(rule) !== JSON.stringify(was);
  const had = g?.cards ?? [];
  const added = cards.filter((c) => !had.includes(c));
  const removed = had.filter((c) => !cards.includes(c));
  const wasRules = g?.rules ?? [];
  const chRules = JSON.stringify(rules) !== JSON.stringify(wasRules);
  const any = gone || (g ? chRule || chRules || added.length > 0 || removed.length > 0 : cards.length > 0);
  const reasons = gone ? ['Not a group'] : chRules && !chRule && !added.length && !removed.length ? [...REASONS.grule] : [...REASONS.sec];
  const picked = why && reasons.includes(why) ? why : reasons[0];
  const reason = (whyOwn && whyText.trim()) || picked;
  const names = (ids: string[]) => ids.map((i) => mk.byId.get(i)?.n || '?');
  // a card usually has one group: one added here leaves the group it was in – unless asked to stay in both
  // tags never take part: a card joins a tag and keeps its group, and leaving for another group keeps its tags
  const others = (c: string) => (g?.tag ? [] : (mk.byId.get(c)?.gs ?? []).filter((x) => x !== id && !mk.ctx.groups.get(x)?.tag));
  const leaving = added.filter((c) => others(c).length).length;

  const close = () => mkUi({ grp: null, point: null });
  const save = () => {
    const page = g?.page ?? mk.byId.get(cards[0])?.page ?? 0;
    const base = { why: reason, share };
    const pageOf = (c: string) => mk.byId.get(c)?.page ?? page;
    const ops: NewOp[] = [];
    if (gone) ops.push({ ...base, op: 'unsec', g: id, card: '', page });
    else {
      if (chRule) ops.push({ ...base, op: 'sec', g: id, card: '', page, ...rule });
      for (const c of added) {
        ops.push({ ...base, op: 'group', g: id, on: true, card: c, page: pageOf(c) });
        if (!both) for (const x of others(c)) ops.push({ ...base, op: 'group', g: x, on: false, card: c, page: pageOf(c) });
      }
      for (const c of removed) ops.push({ ...base, op: 'group', g: id, on: false, card: c, page: pageOf(c) });
      // a new group's sec (chRule is always on for it) comes first: its rules come after it in the same action
      for (const r of rules) {
        const was = wasRules.find((x) => x.id === r.id);
        // naming my private card it would be refused – and the whole action with it: such a rule stays mine
        if (!was || JSON.stringify(was) !== JSON.stringify(r)) ops.push({ ...base, share: share && mkRuleSendable(id, r, chRule ? id : undefined), op: 'grule', g: id, rule: r, card: '', page });
      }
      for (const was of wasRules) if (!rules.some((r) => r.id === was.id)) ops.push({ ...base, op: 'gunrule', g: id, rid: was.id, card: '', page });
    }
    lsSet('mk.share', share ? '1' : '0');
    const made = mkEdit(...ops);
    close();
    if (made.length) nbHost()?.toast?.(share ? 'Group saved for you – suggested to everyone' : 'Group saved for you', () => mkUndo(made.map((o) => o.id)));
  };

  const startPoint = () => { setPointing(true); mkUi({ point: { ids: cards } }); };
  const endPoint = (ok: boolean) => {
    const ids = mk.ui.point?.ids ?? [];
    setPointing(false);
    if (ok) mkUi({ point: null, grp: { id, fresh, cards: ids } });
    else if (!g && !cards.length) close();
    else mkUi({ point: null });
  };
  const endRulePoint = (ok: boolean) => {
    const ids = mk.ui.point?.ids ?? [];
    if (ok && bench) setBench({ ...bench, cards: ids });
    setPointRule(false);
    mkUi({ point: null });
  };
  if (pointRule) {
    return (
      <PointBar wide={wide} onCancel={() => endRulePoint(false)} onDone={() => endRulePoint(true)}>
        Tap the cards this rule is about<Dim> · {mk.ui.point?.ids.length ?? 0} picked</Dim>
      </PointBar>
    );
  }
  if (pointing) {
    return (
      <PointBar wide={wide} onCancel={() => endPoint(false)} onDone={() => endPoint(true)} off={!g && !(mk.ui.point?.ids.length)}>
        Tap the cards of this group<Dim> · {mk.ui.point?.ids.length ?? 0} picked</Dim>
      </PointBar>
    );
  }

  return (
    <Box data-mk-grp sx={{
      position: 'fixed', zIndex: Z + 12, bgcolor: PANEL_BG, color: FG, display: 'flex', flexDirection: 'column',
      ...(wide
        ? { right: 16, top: 76, maxHeight: 'calc(100vh - 128px)', width: 380, border: `1px solid ${PANEL_BD}`, borderRadius: '12px', boxShadow: '0 10px 40px rgba(0,0,0,.7)' }
        : { left: 0, right: 0, bottom: `${kb.inset}px`, maxHeight: `${Math.round(kb.height * 0.86)}px`, borderTop: `1px solid ${PANEL_BD}`, borderRadius: '14px 14px 0 0', boxShadow: '0 -8px 30px rgba(0,0,0,.6)' }),
    }}>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', pl: 1.25, pr: 0.5, height: 46, flexShrink: 0, borderBottom: `1px solid ${PANEL_BD}` }}>
        <Box sx={{ width: 30, height: 30, borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#111', bgcolor: g?.col || '#cfcfcf', flexShrink: 0, '& svg': { verticalAlign: 0 } }}><GroupIcon max={max} size={18} /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography noWrap sx={{ fontSize: 14, fontWeight: 700, lineHeight: 1.25 }}>{n.trim() || (g ? 'Unnamed group' : 'New group')}</Typography>
          <Typography noWrap sx={{ fontSize: 11, color: 'text.secondary', lineHeight: 1.25 }}>Group · {cards.length} {cards.length === 1 ? 'card' : 'cards'} · {pickText(rule)}</Typography>
        </Box>
        <Btn kind="ghost" icon={<CloseIcon />} label="Close" onClick={close} />
      </Box>

      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', px: 1.25, opacity: gone ? 0.5 : 1 }}>
        <Row label="Name" top>
          <Fld value={n} onChange={setN} placeholder="As the heading says, or your own" label="Group name" />
        </Row>

        <Row label="Pick">
          <Box sx={{ display: 'flex', gap: 0.6, alignItems: 'center' }}>
            <Seg grow value={kind} onChange={setKind} options={[['one', 'one of them'], ['n', 'up to…'], ['any', 'any']]} />
            {kind === 'n' && <Fld value={maxN} onChange={setMaxN} w={54} numeric label="How many at most" />}
          </Box>
          <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
            <Typography sx={{ fontSize: 13, color: DIM, flexShrink: 0 }}>at least</Typography>
            <Fld value={minN} onChange={setMinN} placeholder="0" w={54} numeric label="How many at least" />
            <Typography sx={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 1.2, color: 'text.secondary' }}>{int(minN) ? 'must be picked' : '0 – may be skipped'}</Typography>
            <Btn small on={more} icon={<ExpandMore sx={{ transform: more ? 'rotate(180deg)' : undefined }} />} onClick={() => setMore(!more)} sx={{ ml: 'auto' }}>More</Btn>
          </Box>
          {more && (
            <>
              <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
                <Typography sx={{ fontSize: 13, color: DIM, flexShrink: 0 }}>first</Typography>
                <Fld value={freeN} onChange={setFreeN} placeholder="0" w={54} numeric label="How many first picks are free" />
                <Typography noWrap sx={{ fontSize: 13, color: DIM }}>picks are free</Typography>
              </Box>
              <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
                <Typography sx={{ fontSize: 13, color: DIM, flexShrink: 0 }}>its own</Typography>
                <Fld value={poolN} onChange={setPoolN} placeholder="0" w={54} numeric label="The group's own points" />
                <Fld value={poolU} onChange={setPoolU} placeholder="points" label="Unit" />
                <Typography noWrap sx={{ fontSize: 12, color: 'text.secondary', flexShrink: 0 }}>to spend here</Typography>
              </Box>
              <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
                <Typography sx={{ fontSize: 13, color: DIM, flexShrink: 0 }}>a ×2 card</Typography>
                <Seg small grow value={by} onChange={setBy} options={[['takes', 'fills two places'], ['cards', 'counts once']]} />
              </Box>
            </>
          )}
        </Row>

        <Row label="Words">
          <Fld value={t} onChange={setT} placeholder="The game’s words: “Choose one race”" label="The game’s words" />
        </Row>

        <Row label="Cards">
          <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
            <Typography sx={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 1.3, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
              {cards.length ? <>{names(cards.slice(0, 6)).join(', ')}{cards.length > 6 ? <Dim> +{cards.length - 6}</Dim> : null}</> : <Dim>no cards yet</Dim>}
            </Typography>
            <Btn kind="info" icon={<TouchAppOutlined />} onClick={startPoint}>{cards.length ? 'Change' : 'Tap the cards'}</Btn>
          </Box>
          {(added.length > 0 || removed.length > 0) && (
            <Typography sx={{ fontSize: 11.5, color: WARN, lineHeight: 1.3 }}>
              {[added.length ? `${added.length} added` : '', leaving && !both ? `${leaving} of them leave another group` : '', removed.length ? `${removed.length} taken out` : ''].filter(Boolean).join(' · ')}
            </Typography>
          )}
          {leaving > 0 && (
            <Box component="button" type="button" role="checkbox" aria-checked={both} onClick={() => setBoth(!both)} sx={{ all: 'unset', display: 'flex', alignItems: 'center', gap: 0.75, cursor: 'pointer', fontSize: 12.5 }}>
              <Tick on={both} /> Keep them in the other group too
            </Box>
          )}
        </Row>

        <Row label="Rules">
          <Typography sx={{ fontSize: 12, lineHeight: 1.35, color: 'text.secondary' }}>
            For every card of this group – cards added to it later too. “Requires Mage” here locks the whole section behind Mage.
          </Typography>
          <RuleRows rules={rules} onEdit={setBench} onRemove={(r) => setRules(rules.filter((x) => x.id !== r.id))} />
          {!bench && <RuleAdd defs={GDEFS} onNew={(k) => setBench({ id: mkId(), k, t: '' })} />}
          {bench && (
            <RuleBench key={bench.id} rule={bench} onChange={setBench} onCancel={() => setBench(null)} isNew={!rules.some((x) => x.id === bench.id)}
              onSave={() => { const r = { ...bench, t: bench.t.trim() }; setRules((rs) => (rs.some((x) => x.id === r.id) ? rs.map((x) => (x.id === r.id ? r : x)) : [...rs, r])); setBench(null); }}
              onPoint={() => { setPointRule(true); mkUi({ point: { ids: bench.cards ?? [] } }); }}
              groups={mk.groups.filter((x) => !x.gone && x.id !== id)}
              hint={`Every card of “${n.trim() || 'this group'}” obeys it.`} />
          )}
        </Row>

        {g && g.cards.length > 0 && (
          <Row label="Currency">
            {swap
              ? <UnitSwap cards={g.cards.flatMap((c) => mk.byId.get(c) ?? [])} where="in this group" />
              : <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
                  <Typography sx={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 1.3, color: 'text.secondary' }}>Its cards read with the wrong points? Rename them on all of them at once.</Typography>
                  <Btn small onClick={() => setSwap(true)}>Change…</Btn>
                </Box>}
          </Row>
        )}

        {g && (
          <Row label="">
            <Btn kind="danger" on={gone} icon={gone ? <RestoreOutlined /> : <DeleteOutline />} onClick={() => setGone(!gone)}>{gone ? 'It is a group' : 'Not a group'}</Btn>
          </Row>
        )}
      </Box>

      <Foot wide={wide} any={any} reasons={reasons} picked={picked} onPick={setWhy} own={whyOwn} setOwn={setWhyOwn} text={whyText} setText={setWhyText}
        share={share} setShare={setShare} user={!!user} onSave={save} />
    </Box>
  );
}
