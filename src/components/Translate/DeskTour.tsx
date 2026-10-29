// First-visit tour of the desk and its one-time tips. The copy is the author's approved
// version (wiki/components/translation-desk-tour.md); what was seen is kept in this browser only.

import { Fragment, ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Box, Button, IconButton, Paper, Stack, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import type { ProjectState } from './api';
import { UiLangContext, useT } from './i18n';

export type TipId = 'existing' | 'picture' | 'whole' | 'wishes' | 'glossary' | 'progress' | 'follow' | 'bulk' | 'full' | 'signoff' | 'signedIn';

// Moments from deep inside the desk (a line with suggestions, a posted fix…); only the tour listens.
const bus = new EventTarget();
export function tourSignal(what: TipId | 'suggested'): void {
  bus.dispatchEvent(new CustomEvent('tr-tour', { detail: what }));
}

type Kind = 'computer' | 'phone';
interface Seen { computer?: 'done' | 'skipped'; phone?: 'done' | 'skipped'; guest?: boolean }
const LS_TOUR = 'tr.tour.v1';
const LS_TIPS = 'tr.tips';
const LS_VISITS = 'tr.visits';

function read<T>(key: string, empty: T): T {
  try { return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? empty; } catch { return empty; }
}
function write(key: string, v: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage off */ }
}

const LANG_NAME: Record<string, [string, string]> = {
  ko: ['Korean', '한국어'], en: ['English', '영어'], ja: ['Japanese', '일본어'], zh: ['Chinese', '중국어'],
  ru: ['Russian', '러시아어'], de: ['German', '독일어'], fr: ['French', '프랑스어'], es: ['Spanish', '스페인어'],
};

const SHEET_FIELD = '[data-tr-sheet] [contenteditable="true"], [data-tr-sheet] textarea:not([aria-hidden])';
const TIP_AT: Record<TipId, (wide: boolean) => string> = {
  existing: () => '[data-tour="suggestions"]',
  picture: () => '[data-tour="report"]',
  whole: (wide) => (wide ? '[data-tour="whole"]' : '[data-tour="menu"]'),
  wishes: () => '[data-tour="wishes"]', // pinned on top of Discussion
  glossary: () => '[data-tour="tab-glossary"]',
  progress: () => '[data-tour="points"]',
  follow: () => '[data-tour="follow"]',
  bulk: () => '[data-tour="bulk"]',
  full: () => '[data-tour="full"]',
  signoff: (wide) => (wide ? '[data-tour="signoff"]' : '[data-tour="menu"]'),
  signedIn: () => '[data-tr-open], [data-tr-sheet]',
};

// **…** in a string is a button's name: bold
function rich(s: string): ReactNode {
  return s.split('**').map((part, i) => (i % 2 ? <b key={i}>{part}</b> : <Fragment key={i}>{part}</Fragment>));
}

// Where an element is on screen, each frame (panels scroll, rows unfold); null while it is absent or hidden.
function useRect(selector: string | null): DOMRect | null {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useEffect(() => {
    setRect(null);
    if (!selector) return undefined;
    let raf = 0;
    let last = '';
    const tick = () => {
      const el = document.querySelector(selector);
      const r = el && el.getClientRects().length ? el.getBoundingClientRect() : null;
      const key = r ? `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}` : '';
      if (key !== last) { last = key; setRect(r); }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [selector]);
  return rect;
}

type Place = 'near' | 'center' | 'top' | 'bottom';

// The bubble: next to its element (below, or above when there is no room), or a card at a fixed spot.
function Bubble({ rect, place, children }: { rect: DOMRect | null; place: Place; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(0);
  useLayoutEffect(() => { const v = box.current?.offsetHeight ?? 0; if (v !== h) setH(v); });
  const w = Math.min(340, window.innerWidth - 24);
  let pos: Record<string, string | number>;
  if (place === 'near' && rect) {
    const left = Math.min(Math.max(rect.left + rect.width / 2 - w / 2, 12), window.innerWidth - w - 12);
    const below = rect.bottom + 14;
    pos = { left, top: below + h <= window.innerHeight - 12 ? below : Math.max(12, rect.top - 14 - h) };
  } else if (place === 'top') pos = { left: '50%', transform: 'translateX(-50%)', top: 'calc(12px + env(safe-area-inset-top))' };
  else if (place === 'bottom') pos = { left: '50%', transform: 'translateX(-50%)', bottom: 'calc(72px + env(safe-area-inset-bottom))' };
  else pos = { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' };
  return (
    <Paper ref={box} elevation={12} role="dialog"
      sx={{ position: 'fixed', zIndex: 1351, width: w, p: 2, borderRadius: 2, border: 2, borderColor: 'warning.main', visibility: place === 'near' && !h ? 'hidden' : 'visible', ...pos }}>
      {children}
    </Paper>
  );
}

function Ring({ r }: { r: DOMRect }) {
  return (
    <Box sx={{
      position: 'fixed', zIndex: 1350, pointerEvents: 'none', left: r.left - 4, top: r.top - 4, width: r.width + 8, height: r.height + 8,
      borderRadius: '10px', border: 3, borderColor: 'warning.main', boxShadow: '0 0 14px rgba(255,167,38,.6)',
    }} />
  );
}

// Dims the screen around the lit controls; clicks go through unless it blocks (the welcome card).
function Shade({ holes, block }: { holes: DOMRect[]; block?: boolean }) {
  return (
    <Box component="svg" sx={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100dvh', zIndex: 1349, pointerEvents: block ? 'auto' : 'none' }}>
      <defs>
        <mask id="tr-tour-shade">
          <rect width="100%" height="100%" fill="#fff" />
          {holes.map((r, i) => <rect key={i} x={r.left - 4} y={r.top - 4} width={r.width + 8} height={r.height + 8} rx={10} fill="#000" />)}
        </mask>
      </defs>
      <rect width="100%" height="100%" fill="rgba(0,0,0,.5)" mask="url(#tr-tour-shade)" />
    </Box>
  );
}

interface Step {
  id: 'hello' | 'pick' | 'edit' | 'vote' | 'sign';
  ring: string | null;
  ring2?: string;
  place?: Place;
  dim?: boolean;
  block?: boolean;
  title: string;
  text: string;
  next?: string;
  skip?: string;
}

interface Props {
  st: ProjectState;
  wide: boolean;
  ready: boolean; // the game answered: picking works
  tab: string;
  toGame: () => void;
  picking: boolean;
  pick: unknown; // the last pick: a new object each time
  sheet: boolean; // phone: a line open in the sheet
  covered: boolean; // the ⋯ menu or the rules over the desk
  immersed: boolean;
  hasWhole: boolean;
  replay: number; // grows with "Show the tour again"
  note: (msg: string) => void;
}

let visitOf = ''; // StrictMode mounts twice: one visit per opened game

export default function DeskTour({ st, wide, ready, tab, toGame, picking, pick, sheet, covered, immersed, hasWhole, replay, note }: Props) {
  const t = useT();
  const ko = useContext(UiLangContext) === 'ko';
  const kind: Kind = wide ? 'computer' : 'phone';
  const guest = st.role === 'guest';
  const auto = st.project.status === 'active' && st.role !== 'coordinator';
  const [step, setStep] = useState<number | null>(null);
  const [waitSheet, setWaitSheet] = useState(false); // phone: "Got it" in the sheet, on once it closes
  const pickAt = useRef<unknown>(null);
  const sheetAt = useRef(false);

  const finish = (how: 'done' | 'skipped') => {
    write(LS_TOUR, { ...read<Seen>(LS_TOUR, {}), [kind]: how, ...(guest ? { guest: true } : {}) });
    setStep(null);
    setWaitSheet(false);
    if (how === 'skipped') {
      note(wide ? t('No problem – you can replay the tour anytime from Help.', '괜찮아요 – 투어는 언제든 도움말에서 다시 볼 수 있어요.')
        : t('No problem – you can replay the tour anytime from How it works in the ⋮ menu.', '괜찮아요 – 투어는 언제든 ⋮ 메뉴의 이용 방법에서 다시 볼 수 있어요.'));
    }
  };
  const go = (n: number) => {
    if (n === 1) { pickAt.current = pick; if (!wide) toGame(); }
    if (n === 2) sheetAt.current = sheet;
    setStep(n);
  };

  // Once per browser and layout, 2 s after the game answered, with nothing else open.
  useEffect(() => {
    if (step !== null || !auto || !ready || sheet || covered || immersed || (!wide && tab !== 'game') || read<Seen>(LS_TOUR, {})[kind]) return undefined;
    const id = window.setTimeout(() => setStep(0), 2000);
    return () => window.clearTimeout(id);
  }, [step, auto, ready, sheet, covered, immersed, wide, tab, kind]);
  const replayed = useRef(replay);
  useEffect(() => {
    if (replay === replayed.current) return;
    replayed.current = replay;
    if (!wide) toGame();
    setWaitSheet(false);
    setStep(0);
  }, [replay, wide, toGame]);
  // The window crossed the phone width: this layout's tour comes back next visit.
  const wasWide = useRef(wide);
  useEffect(() => {
    if (wasWide.current === wide) return;
    wasWide.current = wide;
    setStep(null);
    setWaitSheet(false);
  }, [wide]);
  // The pick step goes on by itself once a line is picked.
  useEffect(() => {
    if (step === 1 && pick && pick !== pickAt.current) go(2);
  }, [step, pick]); // eslint-disable-line react-hooks/exhaustive-deps
  // Phone: the tour goes on once the sheet is closed (Got it, then Suggest, Back or ✕).
  useEffect(() => {
    if (step === 2 && !wide && sheetAt.current && !sheet) { setWaitSheet(false); setStep(3); }
  }, [step, wide, sheet]);

  // ---- one-time tips: once per browser, at most one per visit, never during the tour ----
  const due = useRef(new Set<TipId>());
  const [dueVer, setDueVer] = useState(0);
  const shown = useRef(false);
  const posted = useRef(0);
  const want = useCallback((id: TipId) => {
    if (shown.current || due.current.has(id) || read<string[]>(LS_TIPS, []).includes(id)) return;
    due.current.add(id);
    setDueVer((v) => v + 1);
  }, []);
  useEffect(() => {
    const on = (e: Event) => {
      const what = (e as CustomEvent<TipId | 'suggested'>).detail;
      if (what === 'suggested') { posted.current += 1; if (posted.current === 3 && wide) want('bulk'); return; }
      if ((what === 'whole' && !hasWhole) || (what === 'follow' && !wide)) return;
      want(what);
    };
    bus.addEventListener('tr-tour', on);
    return () => bus.removeEventListener('tr-tour', on);
  }, [want, wide, hasWhole]);
  const seenShare = st.progress.total ? st.my_seen.length / st.progress.total : 0;
  useEffect(() => { if (st.can_write && !st.my_signed && seenShare >= 0.8) want('signoff'); }, [st.can_write, st.my_signed, seenShare, want]);
  useEffect(() => { if (!guest && st.can_write && read<Seen>(LS_TOUR, {}).guest) want('signedIn'); }, [guest, st.can_write, want]);
  const visits = useRef(0);
  useEffect(() => {
    if (wide) return;
    if (visitOf !== st.project.key) { visitOf = st.project.key; write(LS_VISITS, read<number>(LS_VISITS, 0) + 1); }
    visits.current = read<number>(LS_VISITS, 0);
  }, [wide, st.project.key]);
  useEffect(() => { if (!wide && ready && visits.current >= 2) want('full'); }, [wide, ready, want]);

  const [tip, setTip] = useState<{ id: TipId; top: boolean } | null>(null);
  const tourPending = auto && !read<Seen>(LS_TOUR, {})[kind];
  useEffect(() => {
    if (step !== null || waitSheet || tip || shown.current || covered || tourPending || !due.current.size) return undefined;
    const id = window.setInterval(() => {
      for (const k of due.current) {
        if (k === 'full' && immersed) continue;
        const el = document.querySelector(TIP_AT[k](wide));
        if (!el || !el.getClientRects().length) continue;
        shown.current = true;
        due.current.clear(); // the rest wait for their moment on another visit
        write(LS_TIPS, [...read<string[]>(LS_TIPS, []), k]);
        setTip({ id: k, top: !!el.closest('[data-tr-sheet]') });
        return;
      }
    }, 400);
    return () => window.clearInterval(id);
  }, [step, waitSheet, tip, covered, tourPending, dueVer, wide, immersed]);
  const tipRect = useRect(tip ? TIP_AT[tip.id](wide) : null);
  // its control went away (the line closed, the tab changed): the tip goes too
  useEffect(() => {
    if (!tip || tipRect) return undefined;
    const id = window.setTimeout(() => setTip(null), 600);
    return () => window.clearTimeout(id);
  }, [tip, tipRect]);

  // ---- the copy ----
  const nm = (code: string) => LANG_NAME[code]?.[ko ? 1 : 0] ?? code.toUpperCase();
  const src = nm(st.project.src_lang);
  const dst = nm(st.project.dst_lang);
  const editMember = wide
    ? t('Click the translation to edit it. Add a quick note on why it\'s better (like "more natural" or "matches glossary") and hit **Suggest**. Don\'t worry about making mistakes – other players will vote on it, and anything can be undone.',
      '번역을 클릭해서 고치세요. 왜 더 나은지 짧게 적고 (예: "더 자연스러움", "용어집과 같게") **제안하기**를 누르세요. 실수해도 괜찮아요 – 다른 분들이 투표하고, 무엇이든 되돌릴 수 있어요.')
    : t('Edit the text, then tap **Next**. Add a quick reason if you\'d like, and hit **Suggest**. You can close this panel anytime with **Back** or **✕** – your draft won\'t be lost.',
      '글을 고치고 **다음**을 누르세요. 원하면 이유를 짧게 적고 **제안하기**를 누르세요. **뒤로**나 **✕**로 언제든 닫을 수 있어요 – 쓰던 내용은 사라지지 않아요.');
  const editText = guest
    ? t('You can browse all lines and discussions freely. Sign in to suggest fixes and vote!', '모든 줄과 토론을 자유롭게 볼 수 있어요. 수정 제안과 투표는 로그인하면 할 수 있어요!')
    : st.role === 'trusted'
      ? `${editMember}\n${t('You\'re a trusted proofreader! Hitting **Apply now** updates the game immediately.', '신뢰 검수자시네요! **바로 반영**을 누르면 게임이 즉시 바뀌어요.')}`
      : editMember;
  const steps: Step[] = [
    {
      id: 'hello', ring: null, place: wide ? 'center' : 'bottom', block: true,
      title: t('Welcome to the Translation Desk!', '번역 데스크에 오신 걸 환영해요!'),
      text: wide
        ? t(`This game was machine-translated from ${src} to ${dst}. Just play it like you normally would! If you spot a weird line, you can easily fix it right here. You don't even need to know ${src} – just having a good feel for natural ${dst} is enough!`,
          `이 게임은 ${src}에서 ${dst}로 기계 번역됐어요. 평소처럼 그냥 플레이하세요! 어색한 문장이 보이면 여기서 바로 쉽게 고칠 수 있어요. ${src}를 몰라도 괜찮아요 – 자연스러운 ${dst} 감각만 있으면 충분해요!`)
        : t(`This game was machine-translated from ${src} to ${dst}. Just play normally! If you spot a weird line, you can fix it right on the spot – no translation skills needed.`,
          `이 게임은 ${src}에서 ${dst}로 기계 번역됐어요. 평소처럼 플레이하세요! 어색한 문장이 보이면 그 자리에서 바로 고칠 수 있어요 – 번역 실력은 필요 없어요.`),
      next: wide ? t('Show me how (1 min)', '사용법 보기 (1분)') : t('Show me', '보여 주세요'),
      skip: wide ? t('Skip – I\'ll just play', '건너뛰기 – 그냥 플레이할게요') : t('Skip', '건너뛰기'),
    },
    {
      id: 'pick', ring: '[data-tour="pick"]',
      title: t('Spot a weird phrasing?', '어색한 문장을 발견했나요?'),
      text: !wide
        ? t('Tap this picker button, then tap any text in the game to fix it. Try it on any line right now! (Note: if you see a red dice next to it, that\'s just the game\'s cheat menu.)',
          '이 선택 버튼을 누르고 게임 안의 글자를 탭하면 고칠 수 있어요. 지금 아무 줄이나 해 보세요! (옆에 빨간 주사위가 보이면 그건 게임의 치트 메뉴예요.)')
        : picking
          ? t('Click any text inside the game to select it.', '게임 안의 글자를 클릭해서 선택하세요.')
          : t('Click **Fix a line** (or press **P**), then click on any awkward text right inside the game. Give it a try on any line right now!',
            '**문장 고치기**를 누르고 (또는 **P** 키) 게임 안의 어색한 글자를 클릭하세요. 지금 아무 줄이나 한번 해 보세요!'),
      skip: t('Skip this step', '이 단계 건너뛰기'),
    },
    {
      id: 'edit', ring: wide ? '[data-tr-open]' : SHEET_FIELD, place: wide ? undefined : sheet ? 'top' : 'bottom', dim: true,
      title: t('Suggest a better version', '더 나은 번역 제안하기'), text: editText,
      next: wide ? t('Next', '다음') : t('Got it', '알겠어요'),
    },
    {
      id: 'vote', ring: '[data-tour="tab-wall"]', dim: true,
      title: t('Vote on fixes', '수정에 투표하기'),
      text: wide
        ? t('All suggestions show up in **Discussion**. Vote **Better** or **Worse**, or leave a comment. Once a fix hits +3 votes, it goes live in the game automatically! You can also ask general questions here.',
          '모든 제안은 **토론**에 올라와요. **좋아요** 또는 **별로**로 투표하거나 댓글을 남기세요. +3표를 받으면 수정이 게임에 자동으로 반영돼요! 궁금한 점도 여기서 물어볼 수 있어요.')
        : t('All suggestions show up here. Vote **Better** or **Worse** – once a fix hits +3 votes, it goes live in the game automatically!',
          '모든 제안이 여기에 올라와요. **좋아요** 또는 **별로**로 투표하세요 – +3표를 받으면 수정이 게임에 자동으로 반영돼요!'),
      next: t('Next', '다음'),
    },
    {
      id: 'sign', ring: guest ? '[data-tour="signin"]' : wide ? '[data-tour="signoff"]' : '[data-tour="menu"]',
      ring2: wide && !guest ? '[data-tour="help"]' : undefined, dim: true,
      title: t('Finished a playthrough?', '끝까지 플레이했나요?'),
      text: guest
        ? t('Sign in to fix lines, vote, and get into the credits. Or just enjoy the game as is!', '로그인하면 문장을 고치고 투표해서 크레딧에 이름을 올릴 수 있어요. 아니면 그냥 게임을 즐기셔도 돼요!')
        : wide
          ? t('Hit **Finished the game** once you\'ve played it through. After 3 players sign off (and all discussions are settled), the translation is officially published – with your name in the credits! You can always replay this tour or check the rules in **Help**.',
            '게임을 끝까지 해 봤다면 **게임을 끝냈어요**를 누르세요. 3명이 서명하고 (남은 논의가 모두 정리되면) 번역이 정식으로 게시돼요 – 크레딧에 이름도 들어가요! 이 투어와 규칙은 언제든 **도움말**에서 다시 볼 수 있어요.')
          : t('Open the menu and tap **Finished the game** when you\'re done. Once 3 players sign off, the translation is published with everyone\'s names in the credits! You can also find the full guide and replay this tour under **How it works**.',
            '다 했으면 메뉴를 열고 **게임을 끝냈어요**를 누르세요. 3명이 서명하면 번역이 게시되고, 모두의 이름이 크레딧에 들어가요! 전체 안내와 이 투어는 **이용 방법**에서 다시 볼 수 있어요.'),
      next: t('Start playing', '플레이 시작'),
    },
  ];
  const tipText: Record<TipId, string> = {
    existing: t('Someone already suggested a fix for this line! Upvote it if it looks good, or submit your own if you can top it.',
      '이 줄에는 이미 누군가 수정을 제안했어요! 괜찮으면 **좋아요**를 누르고, 더 좋은 안이 있으면 직접 제안하세요.'),
    picture: t('Unedited text inside an image, or broken layout? Hit **Report a problem**. Please also report any characters that look underage (you can even attach a replacement image).',
      '그림 속 글자가 그대로이거나 레이아웃이 깨졌나요? **문제 알리기**를 누르세요. 미성년자로 보이는 인물도 꼭 알려 주세요 (교체할 그림도 올릴 수 있어요).'),
    whole: t('Some choices stay hidden until you unlock them. **Whole game** reveals every hidden card so you can proofread everything at once (without losing your current choices).',
      '어떤 선택지는 조건을 채워야 보여요. **게임 전체**를 누르면 숨은 카드가 모두 열려서 한 번에 검수할 수 있어요 (지금 고른 선택은 그대로예요).'),
    wishes: t('**Wishes** are for global AI edits – like "Keep the heroine\'s tone casual" or "Capitalize \'Mana\' everywhere". Coordinators use these to generate batch fixes for everyone to vote on!',
      '**요청**은 게임 전체에 대한 AI 수정용이에요 – 예: "여주인공은 반말로", "\'Mana\'는 항상 대문자로". 코디네이터가 이걸로 한꺼번에 수정안을 만들고, 모두가 투표해요!'),
    glossary: t('Key names and terms used across the game. Check here for consistency before renaming anyone!',
      '게임 전체에 쓰이는 주요 이름과 용어예요. 이름을 바꾸기 전에 여기서 통일됐는지 확인하세요!'),
    progress: t('**How points work:** 10 per applied fix, 2 per suggestion, 1 per vote/comment, 20 for signing off, and 1 per 25 lines read (counted automatically as you play).',
      '**점수 계산:** 반영된 수정 10점, 제안 2점, 투표·댓글 1점, 서명 20점, 읽은 25줄마다 1점 (플레이하면 자동으로 세요).'),
    follow: t('Turn on **Follow** to make the text list scroll in sync with the game. Lines currently on your screen are highlighted in blue.',
      '**따라가기**를 켜면 줄 목록이 게임과 함께 스크롤돼요. 지금 화면에 보이는 줄은 파란색으로 표시돼요.'),
    bulk: t('Making lots of edits? Submit them in bulk, one per line: current text \\\\ better version \\\\ reason',
      '고칠 게 많나요? 한 줄에 하나씩 한꺼번에 올리세요: 현재 문장 \\\\ 고친 문장 \\\\ 이유'),
    full: t('Tap **Full screen** for more room to play. The picker button stays on screen, so you can still fix lines anytime!',
      '**전체 화면**을 누르면 더 넓게 플레이할 수 있어요. 선택 버튼은 그대로 있으니 언제든 문장을 고칠 수 있어요!'),
    signoff: t('Reached the end? Hit **Finished the game**! Just 3 sign-offs and the translation gets published.',
      '게임을 끝까지 했나요? **게임을 끝냈어요**를 누르세요! 서명 3개면 번역이 게시돼요.'),
    signedIn: editMember,
  };

  // ---- render ----
  const s = step === null || waitSheet ? null : steps[step];
  const hidden = s?.id === 'pick' && picking && !wide; // the phone's own banner says what to do
  const ringRect = useRect(s && !hidden ? s.ring : null);
  const ring2Rect = useRect(s && !hidden ? s.ring2 ?? null : null);

  // Esc ends the tour or the tip (while picking it stops the picking, as everywhere in the desk)
  useEffect(() => {
    if (!s && !tip) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || picking || (e.target as HTMLElement | null)?.closest?.('input,textarea,select,[contenteditable="true"],[role="textbox"]')) return;
      if (s) finish('skipped');
      else setTip(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const card = (title: string | null, text: string, actions: ReactNode, counter?: string, onClose?: () => void) => (
    <>
      {(title || onClose) && (
        <Stack direction="row" alignItems="flex-start" spacing={1}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700, flex: 1, lineHeight: 1.3 }}>{title}</Typography>
          {onClose && <IconButton size="small" aria-label={t('Close', '닫기')} onClick={onClose} sx={{ mt: -0.5, mr: -1 }}><CloseIcon fontSize="small" /></IconButton>}
        </Stack>
      )}
      <Typography variant="body2" sx={{ mt: title ? 0.75 : 0, whiteSpace: 'pre-line' }}>{rich(text)}</Typography>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mt: 1.5 }}>
        {counter && <Typography variant="caption" color="text.secondary">{counter}</Typography>}
        <Box sx={{ flex: 1 }} />
        {actions}
      </Stack>
    </>
  );

  if (s && !hidden) {
    const onNext = () => {
      if (s.id === 'hello') go(1);
      else if (s.id === 'edit') { if (!wide && sheet) setWaitSheet(true); else go(3); }
      else if (s.id === 'vote') go(4);
      else finish('done');
    };
    const actions = (
      <>
        {s.skip && (
          <Button size="small" color="inherit" onClick={() => (s.id === 'hello' ? finish('skipped') : go(2))} sx={{ textTransform: 'none' }}>{s.skip}</Button>
        )}
        {s.next && <Button size="small" variant="contained" color="warning" onClick={onNext} sx={{ textTransform: 'none' }}>{s.next}</Button>}
      </>
    );
    const n = step ?? 0;
    return (
      <>
        {(s.dim || s.block) && <Shade holes={[ringRect, ring2Rect].filter((r): r is DOMRect => !!r)} block={s.block} />}
        {ringRect && <Ring r={ringRect} />}
        {ring2Rect && <Ring r={ring2Rect} />}
        <Bubble rect={ringRect} place={s.place ?? (ringRect ? 'near' : 'center')}>
          {card(s.title, s.text, actions, n ? `${n + 1} / ${steps.length}` : undefined, n ? () => finish('skipped') : undefined)}
        </Bubble>
      </>
    );
  }
  if (tip && tipRect && !s && !waitSheet) {
    return (
      <>
        <Ring r={tipRect} />
        <Bubble rect={tipRect} place={tip.top ? 'top' : 'near'}>
          {card(tip.id === 'signedIn' ? t('Suggest a better version', '더 나은 번역 제안하기') : null, tipText[tip.id],
            <Button size="small" variant="contained" color="warning" onClick={() => setTip(null)} sx={{ textTransform: 'none' }}>{t('Got it', '알겠어요')}</Button>)}
        </Bubble>
      </>
    );
  }
  return null;
}
