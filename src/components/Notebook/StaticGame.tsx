// Static game page, simplified for release (lab: the "Static game" scene of /notebook-lab).
// What stays from the six labs, and only that:
// - one line above the pages: language (+ "machine" mark), search, download; Column / Full width on PC;
// - ONE bottom bar shared with the notebook (pages N/M, original ↔ translation in one tap, reading mode)
//   — the old dock, "more" sheet and viewer settings (gestures, dock side/size) are gone;
// - pages come 20 at a time while scrolling, "Show all" below; a page grid to jump anywhere;
// - on PC hovering a translated paragraph shows the original; on a phone the bar toggles the page.
// Tap-to-count is parked (fragile on art pages and price signs): ?picks=1 turns the lab4 marks back on.

import { MutableRefObject, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, ButtonBase, Chip, Divider, IconButton, ListItemIcon, Menu, MenuItem, Stack, ToggleButton, ToggleButtonGroup, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import TranslateIcon from '@mui/icons-material/Translate';
import SearchIcon from '@mui/icons-material/Search';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import GridViewIcon from '@mui/icons-material/GridViewRounded';
import FullscreenIcon from '@mui/icons-material/FullscreenRounded';
import FullscreenExitIcon from '@mui/icons-material/FullscreenExitRounded';
import Check from '@mui/icons-material/Check';
import {
  BakedEdits, BundleManifest, BundlePage, LANG_NAMES, OverlayPatch, PageText, fetchBundleJson, guessLang, sortLangs,
} from '../StaticViewer/bundle';
import { DownloadDialog, PageNavDialog, SearchDialog, lsGet, lsSet } from '../StaticViewer/StaticViewer';
import { useNear } from '../StaticViewer/useLazyTile';
import type { PageHighlight } from '../StaticViewer/StaticPage';
import StaticPage, { PickAction } from '../StaticViewer4/StaticPage';
import { costsIn } from '../StaticViewer4/picks';
import type { PickEntry } from '../StaticViewer4/tracker';
import { NbBarSlot, nbEditCurrency, nbToast } from './Notebook';
import {
  Currency, GameMeta, PickEv, SharedBuild, activeRunId, addPick, decodeBuild, deriveRun, ensureRun, findCurrency, fmt,
  importBuild, nbData, redoLast, savePos, signed, undo, useNb,
} from './store';

const STEP = 20;
const FOCUS_Z = 1130; // under the bar (1140), over the site header
const noop = () => {};
const NONE: PickEntry[] = [];
const short = (l: string) => (l === 'zh-Hans' ? 'ZH' : l === 'pt-BR' ? 'PT' : l.slice(0, 2).toUpperCase());

export type JumpFn = (page: number, b: number[]) => void;

export default function StaticGame({ manifest, game, tap, buildCode, resume, jumpRef }: {
  manifest: BundleManifest; game: GameMeta; tap: boolean; buildCode: string | null; resume: boolean; jumpRef: MutableRefObject<JumpFn>;
}) {
  const total = manifest.pages.length;
  const wide = useMediaQuery('(min-width:900px)');
  const canHover = useMediaQuery('(hover: hover) and (pointer: fine)');

  // ---- language: remembered site-wide; the bar flips original ↔ the last translation
  const langs = useMemo(() => sortLangs(Object.keys(manifest.langs)), [manifest]);
  const [lang, setLangState] = useState<string | null>(() => { const l = lsGet('sv.lang'); return l && manifest.langs[l] ? l : null; });
  const [lastLang, setLastLang] = useState<string | null>(lang);
  const setLang = (l: string | null) => { setLangState(l); if (l) setLastLang(l); lsSet('sv.lang', l ?? ''); };
  const suggested = useMemo(() => (lang || lsGet('sv.lang') !== null ? null : guessLang(langs)), [lang, langs]);
  const [suggestOff, setSuggestOff] = useState(false);
  const [peek, setPeek] = useState(() => lsGet('sv.peek') !== '0');
  const [langMenu, setLangMenu] = useState<HTMLElement | null>(null);
  const meta = lang ? manifest.langs[lang] : null;

  // moderator fixes of translation boxes, baked into the bundle
  const [edits, setEdits] = useState<BakedEdits>({});
  useEffect(() => {
    if (!manifest.edits) return undefined;
    let off = false;
    fetchBundleJson<BakedEdits>(manifest.key, manifest.edits).then((e) => !off && setEdits(e)).catch(() => {});
    return () => { off = true; };
  }, [manifest]);
  const patchFor = useCallback((key: string): OverlayPatch | undefined => {
    const a = edits['*']?.[key];
    const b = lang ? edits[lang]?.[key] : undefined;
    return a || b ? { ...a, ...b } : undefined;
  }, [edits, lang]);
  const patchVersion = useMemo(() => Math.random(), [edits, lang]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- view
  const [mode, setMode] = useState<'fit' | 'wide'>(() => (lsGet('nb.mode') === 'wide' ? 'wide' : 'fit'));
  const [focus, setFocus] = useState(false);
  const [shown, setShown] = useState(Math.min(STEP, total));
  const [cur, setCur] = useState(0);
  const [dlg, setDlg] = useState<null | 'pages' | 'search' | 'download'>(null);
  const [hl, setHl] = useState<PageHighlight | null>(null);
  const pageEls = useRef<(HTMLElement | null)[]>([]);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const sentinel = useRef<HTMLDivElement | null>(null);

  // more pages while scrolling (the author's "20 + next + show all")
  useEffect(() => {
    const el = sentinel.current;
    if (!el || shown >= total) return undefined;
    const io = new IntersectionObserver((es) => { if (es[0]?.isIntersecting) setShown((s) => Math.min(total, s + STEP)); }, { root: focus ? overlayRef.current : null, rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [shown, total, focus]);

  // current page (under the 40% line) → bar counter + "Continue"
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined;
    let t: ReturnType<typeof setTimeout> | null = null;
    const io = new IntersectionObserver((es) => {
      for (const e of es) {
        if (!e.isIntersecting) continue;
        const i = Number((e.target as HTMLElement).dataset.nbPage);
        setCur(i);
        if (t) clearTimeout(t);
        t = setTimeout(() => savePos(game.id, i), 700);
      }
    }, { root: focus ? overlayRef.current : null, rootMargin: '-40% 0px -59% 0px' });
    pageEls.current.slice(0, shown).forEach((el) => el && io.observe(el));
    return () => { io.disconnect(); if (t) clearTimeout(t); };
  }, [game.id, shown, focus]);

  const scrollToBox = useCallback((page: number, fy: number, smooth: boolean) => {
    const el = pageEls.current[page];
    if (!el) return;
    const r = el.getBoundingClientRect();
    const dy = r.top + fy * r.height - (focus ? 16 : 90);
    if (focus && overlayRef.current) overlayRef.current.scrollBy({ top: dy, behavior: smooth ? 'smooth' : 'auto' });
    else window.scrollBy({ top: dy, behavior: smooth ? 'smooth' : 'auto' });
  }, [focus]);
  const jumpPx = useCallback((page: number, box: [number, number, number, number] | null) => {
    const pg = manifest.pages[page];
    if (!pg) return;
    const need = Math.min(total, Math.ceil((page + 1) / STEP) * STEP);
    setShown((s) => Math.max(s, need));
    requestAnimationFrame(() => requestAnimationFrame(() => {
      scrollToBox(page, box ? box[1] / pg.h : 0, !!box);
      if (box) setHl({ page, box, nonce: Date.now() });
    }));
  }, [manifest, total, scrollToBox]);
  useEffect(() => {
    jumpRef.current = (page, b) => {
      const pg = manifest.pages[page];
      if (pg) jumpPx(page, [b[0] * pg.w, b[1] * pg.h, b[2] * pg.w, b[3] * pg.h]);
    };
  }, [jumpRef, jumpPx, manifest]);

  const resumed = useRef(false);
  const d = useNb();
  useEffect(() => {
    if (!resume || resumed.current) return;
    const p = d.games[game.id]?.pos?.page;
    if (!p) return;
    resumed.current = true;
    jumpPx(p, null);
  }, [resume, d.games, game.id, jumpPx]);

  // reading mode: the same pages in a black full-screen layer (no remount, no refetch); the spot is kept.
  // Phone "back" and Esc leave it.
  const toggleFocus = useCallback(() => {
    const page = cur;
    setFocus((f) => !f);
    requestAnimationFrame(() => requestAnimationFrame(() => pageEls.current[page]?.scrollIntoView({ block: 'start' })));
  }, [cur]);
  const pushed = useRef(false);
  useEffect(() => {
    if (focus && !pushed.current) { history.pushState({ ...(history.state ?? {}), nbFocus: 1 }, ''); pushed.current = true; }
    if (!focus && pushed.current) { pushed.current = false; if (history.state?.nbFocus) history.back(); }
    const pop = () => { if (pushed.current) { pushed.current = false; setFocus(false); } };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && focus) setFocus(false); };
    window.addEventListener('popstate', pop);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('popstate', pop); window.removeEventListener('keydown', key); };
  }, [focus]);

  // ---- tap-to-count (parked, ?picks=1)
  const runId = activeRunId(d, game.id);
  const st = useMemo(() => (runId ? deriveRun(d, runId) : null), [d, runId]);
  const picksByPage = useMemo(() => {
    const m = new Map<number, PickEntry[]>();
    if (!tap) return m;
    for (const p of st?.picks ?? []) {
      const e: PickEntry = { id: p.id, at: p.at, kind: 'pick', page: p.page, b: p.b, label: p.label, charges: p.costs.map((c) => ({ delta: c.delta, unit: null, counterId: null })) };
      const a = m.get(p.page); if (a) a.push(e); else m.set(p.page, [e]);
    }
    return m;
  }, [st, tap]);
  const onPickToggle = useCallback((a: PickAction) => {
    const run = ensureRun(game.id);
    if ('remove' in a) {
      const p = deriveRun(nbData(), run)?.picks.find((x) => x.id === a.remove);
      undo(run, a.remove);
      nbToast(<>Took back <b>{p?.label || 'choice'}</b></>, { label: 'Undo', fn: () => redoLast(run) });
      return;
    }
    const { pick, created } = addPick(run, a.add.page, a.add.b, a.add.label, a.add.costs);
    const detail = pickDetail(pick, deriveRun(nbData(), run)?.currencies ?? []);
    if (created.length) nbToast(<><b>{pick.label || 'Choice'}</b> {detail} – new: {created.map((c) => c.name).join(', ')}. How much do you start with?</>, { label: 'Set', fn: () => nbEditCurrency(created[0].cur) });
    else nbToast(<><b>{pick.label || 'Choice'}</b> {detail || (a.add.costs.length ? 'free' : 'no price found')}</>, { label: 'Undo', fn: () => undo(run, pick.id) });
  }, [game.id]);

  // someone's build from a link (only meaningful with tap-to-count)
  const shared = useMemo<SharedBuild | null>(() => (buildCode ? decodeBuild(buildCode) : null), [buildCode]);
  const [ghost, setGhost] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  const sizes = mode === 'wide' ? '100vw' : '(min-width: 1200px) 900px, 100vw';
  const flip = () => {
    if (lang) { setLang(null); nbToast(`Original (${LANG_NAMES[manifest.srcLang] ?? manifest.srcLang})`); return; }
    const l = lastLang ?? suggested ?? langs[0];
    if (l) { setLang(l); nbToast(`${LANG_NAMES[l] ?? l}${manifest.langs[l]?.reviewed ? '' : ' · machine translation'}`); }
  };

  return (
    <Box>
      <Typography variant="h5" sx={{ fontWeight: 800, mb: 1 }}>{manifest.title}</Typography>

      {/* the only line of controls above the pages */}
      <Stack direction="row" alignItems="center" spacing={0.5} useFlexGap sx={{ mb: 1, flexWrap: 'wrap', rowGap: 0.5 }}>
        {langs.length > 0 && (
          <ButtonBase onClick={(e) => setLangMenu(e.currentTarget)} aria-haspopup="menu" sx={{ borderRadius: 2, px: 1.25, height: 36, gap: 0.75, bgcolor: 'action.hover' }}>
            <TranslateIcon fontSize="small" sx={{ opacity: 0.75 }} />
            <Typography variant="body2" sx={{ fontWeight: 700 }}>{lang ? LANG_NAMES[lang] ?? lang : `Original · ${LANG_NAMES[manifest.srcLang] ?? manifest.srcLang}`}</Typography>
            <Typography variant="caption" color="text.secondary">▾</Typography>
          </ButtonBase>
        )}
        {meta && !meta.reviewed && (
          <Tooltip title="Translated by a machine – mistakes happen. Readers can fix it at the translation desk.">
            <Chip size="small" variant="outlined" color="warning" label="machine" component="a" href="/translate" clickable sx={{ height: 24 }} />
          </Tooltip>
        )}
        <Box sx={{ flex: 1 }} />
        <Tooltip title="Search the text"><IconButton onClick={() => setDlg('search')} aria-label="Search the text"><SearchIcon /></IconButton></Tooltip>
        <Tooltip title="Download originals"><IconButton onClick={() => setDlg('download')} aria-label="Download originals"><DownloadIcon /></IconButton></Tooltip>
        {wide && (
          <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => { if (v) { setMode(v); lsSet('nb.mode', v); } }}>
            <ToggleButton value="fit">Column</ToggleButton>
            <ToggleButton value="wide">Full width</ToggleButton>
          </ToggleButtonGroup>
        )}
      </Stack>
      <Menu anchorEl={langMenu} open={!!langMenu} onClose={() => setLangMenu(null)}>
        <MenuItem selected={!lang} onClick={() => { setLang(null); setLangMenu(null); }}>
          <ListItemIcon>{!lang && <Check fontSize="small" />}</ListItemIcon>Original ({LANG_NAMES[manifest.srcLang] ?? manifest.srcLang})
        </MenuItem>
        {langs.map((l) => (
          <MenuItem key={l} selected={l === lang} onClick={() => { setLang(l); setLangMenu(null); }}>
            <ListItemIcon>{l === lang && <Check fontSize="small" />}</ListItemIcon>
            {LANG_NAMES[l] ?? l}
            {!manifest.langs[l].reviewed && <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>machine</Typography>}
          </MenuItem>
        ))}
        {canHover && <Divider />}
        {canHover && (
          <MenuItem onClick={() => { setPeek((p) => { lsSet('sv.peek', p ? '0' : '1'); return !p; }); }}>
            <ListItemIcon>{peek && <Check fontSize="small" />}</ListItemIcon>Show the original under the mouse
          </MenuItem>
        )}
      </Menu>

      {suggested && !suggestOff && (
        <Alert
          severity="info" icon={<TranslateIcon />} sx={{ mb: 1 }} onClose={() => { lsSet('sv.lang', ''); setSuggestOff(true); }}
          action={<Button color="inherit" size="small" onClick={() => setLang(suggested)}>Read in {LANG_NAMES[suggested] ?? suggested}</Button>}
        >
          This game is translated to {LANG_NAMES[suggested] ?? suggested}.
        </Alert>
      )}
      {tap && shared && !dismissed && (
        <Alert
          severity="info" sx={{ mb: 1.5 }} onClose={() => setDismissed(true)}
          action={(
            <Stack direction="row" spacing={0.5}>
              <Button size="small" color="inherit" onClick={() => setGhost((g) => !g)}>{ghost ? 'Hide' : 'Compare'}</Button>
              <Button size="small" color="inherit" onClick={() => { importBuild(game.id, shared); setDismissed(true); nbToast('Their build is now a run of yours'); }}>Take it</Button>
            </Stack>
          )}
        >
          A shared build: {shared.p.length} picks.
        </Alert>
      )}

      <Box
        ref={overlayRef}
        sx={focus ? {
          position: 'fixed', inset: 0, zIndex: FOCUS_Z, bgcolor: '#000', overflowY: 'auto', overscrollBehavior: 'contain',
          pt: 'env(safe-area-inset-top)', pb: 'calc(84px + env(safe-area-inset-bottom))',
        } : undefined}
      >
        <Stack spacing={{ xs: '6px', sm: '12px' }} alignItems="center" sx={{ mx: { xs: focus ? 0 : -1, sm: 0 } }}>
          {manifest.pages.slice(0, shown).map((pg, i) => (
            <Box
              key={i} ref={(el: HTMLElement | null) => { pageEls.current[i] = el; }} data-nb-page={i}
              sx={{ position: 'relative', width: mode === 'wide' || focus ? '100%' : `min(100%, ${pg.w}px, 900px)` }}
            >
              <StaticPage
                bundleKey={manifest.key} page={pg} idx={i} mode={mode === 'wide' || focus ? 'wide' : 'fit'} sizes={focus ? '100vw' : sizes}
                lang={lang} trFile={lang ? manifest.langs[lang]?.files[i] ?? null : null}
                patchFor={patchFor} patchVersion={patchVersion} peek={peek && canHover} editing={false} selectedPara={null} onSelectPara={noop} onDraft={noop}
                notes={[]} notesVisible={false} activeNote={null} onNoteClick={noop} drawingNote={false} onNoteRect={noop}
                highlight={hl} hd={false} picks={picksByPage.get(i) ?? NONE} picking={tap} onPickToggle={onPickToggle}
                adjusting={null} onAdjustBox={noop} layoutBoxes={null} layout={null}
              />
              {tap && <PriceHints bundleKey={manifest.key} page={pg} idx={i} currencies={st?.currencies ?? []} picks={st?.picks ?? []} />}
              {tap && ghost && shared && <Ghost build={shared} idx={i} />}
            </Box>
          ))}
        </Stack>
        {shown < total && (
          <Stack ref={sentinel} direction="row" spacing={1.5} justifyContent="center" alignItems="center" sx={{ py: 3 }}>
            <Typography variant="body2" color="text.secondary">Pages 1–{shown} of {total}</Typography>
            <Button variant="outlined" onClick={() => setShown(total)}>Show all ({total})</Button>
          </Stack>
        )}
      </Box>

      <NbBarSlot>
        <BarBtn label={`Page ${cur + 1} of ${total} – all pages`} onClick={() => setDlg('pages')}>
          <GridViewIcon sx={{ fontSize: 18 }} />
          <Typography sx={{ fontWeight: 800, fontSize: 14, fontVariantNumeric: 'tabular-nums' }}>{cur + 1}<span style={{ opacity: 0.55, fontWeight: 600 }}>/{total}</span></Typography>
        </BarBtn>
        {langs.length > 0 && (
          <BarBtn label={lang ? 'Show the original' : 'Show the translation'} onClick={flip} on={!!lang}>
            <Typography sx={{ fontWeight: 800, fontSize: 13 }}>{lang ? short(lang) : short(manifest.srcLang)}</Typography>
          </BarBtn>
        )}
        <BarBtn label={focus ? 'Leave reading mode' : 'Reading mode'} onClick={toggleFocus} on={focus}>
          {focus ? <FullscreenExitIcon /> : <FullscreenIcon />}
        </BarBtn>
      </NbBarSlot>

      <PageNavDialog open={dlg === 'pages'} onClose={() => setDlg(null)} manifest={manifest} current={cur} onPick={(i) => { setDlg(null); jumpPx(i, null); }} />
      <SearchDialog open={dlg === 'search'} onClose={() => setDlg(null)} manifest={manifest} lang={lang} onPick={(h) => { setDlg(null); jumpPx(h.page, h.box); }} />
      <DownloadDialog open={dlg === 'download'} onClose={() => setDlg(null)} manifest={manifest} />
    </Box>
  );
}

function BarBtn({ label, onClick, on, children }: { label: string; onClick: () => void; on?: boolean; children: React.ReactNode }) {
  return (
    <Tooltip title={label}>
      <ButtonBase
        onClick={onClick} aria-label={label} aria-pressed={on}
        sx={{ height: 40, minWidth: 40, px: 1, borderRadius: 3, gap: 0.5, bgcolor: on ? 'action.selected' : 'transparent' }}
      >
        {children}
      </ButtonBase>
    </Tooltip>
  );
}

function pickDetail(p: PickEv, cs: Currency[]): string {
  return p.costs.map((c) => {
    const cur = cs.find((x) => x.id === c.cur);
    return cur ? `${signed(c.delta)} ${cur.name} → ${fmt(cur.value)}` : signed(c.delta);
  }).join(', ');
}

// Cards you can no longer afford: red mark on the picture itself (tap-to-count only).
const PriceHints = memo(function PriceHints({ bundleKey, page, idx, currencies, picks }: {
  bundleKey: string; page: BundlePage; idx: number; currencies: Currency[]; picks: PickEv[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const near = useNear(ref);
  const [data, setData] = useState<{ cards: number[][]; text: PageText | null } | null>(null);
  useEffect(() => {
    if (!near || data || !page.cards) return undefined;
    let off = false;
    Promise.all([
      fetchBundleJson<number[][]>(bundleKey, page.cards).catch(() => []),
      page.text ? fetchBundleJson<PageText>(bundleKey, page.text).catch(() => null) : Promise.resolve(null),
    ]).then(([cards, text]) => !off && setData({ cards: Array.isArray(cards) ? cards : [], text }));
    return () => { off = true; };
  }, [near, data, bundleKey, page.cards, page.text]);
  const marks = useMemo(() => {
    if (!data?.text || !currencies.length) return [];
    const mine = picks.filter((p) => p.page === idx);
    return data.cards.flatMap((c) => {
      const b: [number, number, number, number] = [c[0] / page.w, c[1] / page.h, c[2] / page.w, c[3] / page.h];
      if (mine.some((p) => overlap(p.b, b) > 0.5)) return [];
      const shortOf = costsIn(data.text, page.w, page.h, b).costs.filter((x) => x.delta < 0)
        .map((x) => ({ x, cur: findCurrency(currencies, x.unit) as Currency | undefined }))
        .filter((y) => y.cur && y.cur.value + y.x.delta < 0);
      return shortOf.length ? [{ b, text: shortOf.map((y) => `${signed(y.x.delta)} ${y.cur!.name}`).join(' ') }] : [];
    });
  }, [data, currencies, picks, idx, page.w, page.h]);
  return (
    <div ref={ref} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} aria-hidden>
      {marks.map((m, i) => (
        <div key={i} style={{ position: 'absolute', left: `${m.b[0] * 100}%`, top: `${m.b[1] * 100}%`, width: `${(m.b[2] - m.b[0]) * 100}%`, height: `${(m.b[3] - m.b[1]) * 100}%`, border: '2px dashed rgba(255,90,110,.85)', background: 'rgba(255,60,80,.10)', borderRadius: 6 }}>
          <span style={{ position: 'absolute', right: -2, top: -2, transform: 'translateY(-100%)', padding: '1px 6px', borderRadius: '6px 6px 0 6px', background: '#ff5a6e', color: '#2a0006', font: '700 11px/15px system-ui, sans-serif', whiteSpace: 'nowrap' }}>✗ {m.text}</span>
        </div>
      ))}
    </div>
  );
});

function overlap(a: number[], b: number[]) {
  const iw = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const ih = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const area = Math.min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]));
  return area > 0 ? (iw * ih) / area : 0;
}

function Ghost({ build, idx }: { build: SharedBuild; idx: number }) {
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} aria-hidden>
      {build.p.filter((p) => p[0] === idx).map((p, i) => (
        <div key={i} style={{ position: 'absolute', left: `${p[1] * 100}%`, top: `${p[2] * 100}%`, width: `${(p[3] - p[1]) * 100}%`, height: `${(p[4] - p[2]) * 100}%`, border: '2px dashed #b18cff', background: 'rgba(177,140,255,.12)', borderRadius: 6 }}>
          <span style={{ position: 'absolute', left: -2, bottom: -2, transform: 'translateY(100%)', padding: '1px 6px', borderRadius: '0 6px 6px 6px', background: '#b18cff', color: '#1b0b3a', font: '700 11px/15px system-ui, sans-serif', whiteSpace: 'nowrap' }}>theirs</span>
        </div>
      ))}
    </div>
  );
}
