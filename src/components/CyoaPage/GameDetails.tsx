import { useState, useEffect, useLayoutEffect, useMemo, useRef, useContext, useCallback, lazy, Suspense } from 'react';
import { useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { flushSync } from 'react-dom';
import { requestSearchAuthor } from '../../utils/searchTagBus';

import { Container, Typography, Box, ButtonBase, CircularProgress, Grid2, Paper, Snackbar } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import TagDisplay from './TagDisplay';
import { webpAspect } from '../../utils/webpSize';
import GameContent from './GameContent';
import GameAbout from './GameAbout';
import GameAdditionalInfo from './GameAdditionalInfo';
import LanguageSwitcher, { LangOption } from './LanguageSwitcher';
import VersionSwitcher from './VersionSwitcher';
import { LATEST, VERSION_PARAM, VERSIONS_UI, pickVariant, previewVariantFromGame, versionOptions } from './versions';
import {
  AuthContext,
  Game,
  GameRelationship,
  gameRelationshipsCollection,
  GameVariant,
  gameVariantsCollectionPublic,
  gamesCollectionPublic,
  VARIANT_FIELDS,
  isFreshOriginal,
  markPinnedSeen,
  resolveGameByParam,
  gameCanonicalKey,
} from '../../pocketbase/pocketbase';
import { getPrefLang, setPrefLang, langLabel } from '../../utils/langPref';
import type { FilterMode } from '../../types';
import { LOAD_BUILD_EVENT } from '../../utils/cheat';
import DOMPurify from 'dompurify';
import CyoaCompanionDrawer from './CyoaCompanionDrawer';
import LazyMount from '../LazyMount';
import { jumpTo } from './GameJumpButtons';
import { setNbPrefs, useNbPrefs } from '../Notebook/v2/prefs';
import { NB_ALL, NbFlag, NbLabContext } from '../Notebook/v2/lab/flags';
import { useNbRoom, useNbWide } from '../Notebook/v2/room';
import type { GameView } from '../Notebook/v2/NotebookV2';
import { useBeta } from '../../utils/beta';
import { setStaticMode, useStaticMode } from '../../utils/staticMode';
import { useGameLab, useInGameLab } from '../GameLab/flags';
import MarkupCredits from '../Markup/Credits';
import MkSafe from '../Markup/Safe';
import { useLabBundle } from '../GameLab/useLabBundle';
import { useOwnZoom } from '../Notebook/v2/lab/ownZoom';
import { useEdgeArc } from '../GameLab/edgeArc';
import { alog, useArcLog } from '../GameLab/arcLog';
import { LangSuggest, ReadStrip } from '../GameLab/ReadPanel';
import { usePageDims } from '../../utils/pageDims';
const GameNotebook = lazy(() => import('../Notebook/v2/GameNotebook'));
// game lab only: the marked cards of a static game (tap → notebook, crowd fixes)
const CardLayer = lazy(() => import('../Markup/CardLayer')); // loaded only when the cards are on (lab / beta testers)
// game lab notePins: the build's notes as dots on the pages, over the cards (or alone on a game without them)
const NotePins = lazy(() => import('../Notebook/v2/NotePins'));
// markup failing must not take the game page down: it is an extra over the game
const CardsAndPins = ({ page }: { page: number }) => <><MkSafe what="cards"><CardLayer page={page} /></MkSafe><NotePins page={page} /></>;
const PinsOnly = ({ page }: { page: number }) => <NotePins page={page} />;
const MarkupRoot = lazy(() => import('../Markup/MarkupRoot'));
const NO_FLAGS: ReadonlySet<NbFlag> = new Set();

// Below the fold / owner-and-moderator only: separate chunks, fetched when needed.
const Comments = lazy(() => import('./Comments/Comments'));
const SimilarGamesStrip = lazy(() => import('./SimilarGamesStrip'));
const GameEditDialog = lazy(() => import('./GameEditDialog').then((m) => ({ default: m.GameEditDialog })));
const BumpDialog = lazy(() => import('./GameEditDialog').then((m) => ({ default: m.BumpDialog })));
const ModReuploadDialog = lazy(() => import('../Hosting/ModReuploadDialog'));
import { cfImage, cfImageSrcSet } from '../../utils/cfImage';
import { recordGameView } from '../../utils/gameViews';
import { splitGameAliases } from '../../utils/aliases';
import ReleaseLine from '../ReleaseDate/ReleaseLine';

// Detail cover sits in a half-width column (md+) inside maxWidth="lg" (1200px), full width below
// md. Candidate widths + sizes let the browser pick; DETAIL_IMG_WIDTH is the plain `src` fallback
// (a member of the list).
const DETAIL_IMG_WIDTHS = [400, 600, 800, 1200];
const DETAIL_IMG_WIDTH = 600;
const DETAIL_IMG_SIZES = '(max-width: 900px) 96vw, 580px';

// Data the Go shell inlines for /game/<slug> (game_inline.go): same shapes as the queries below, so
// the page renders at mount instead of after two round trips. Keyed by the canonical URL key.
interface InlineGame {
  key: string;
  game: Game;
  related: GameRelationship[];
  variants: GameVariant[];
}

// Order-insensitive deep equality for API-shaped JSON (Go and PocketBase emit keys in different order).
function sameData(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(norm)
      : v && typeof v === 'object'
        ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, norm((v as Record<string, unknown>)[k])]))
        : v;
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

function peekInlineGame(key: string | undefined): InlineGame | null {
  const g = (window as unknown as { __GAME__?: InlineGame }).__GAME__;
  return key && g && g.key === key && g.game ? g : null;
}

export default function GameDetails({ filterMode }: { filterMode: FilterMode }) {
  const { id } = useParams<{ id: string }>();
  // Inline data for the first render only; the fetch effect then revalidates it quietly (the shell
  // is edge-cached for an hour, so an edit could otherwise hide behind it).
  const [inline] = useState(() => peekInlineGame(id));
  const [game, setGame] = useState<Game | null>(inline?.game ?? null);
  const [relatedGames, setRelatedGames] = useState<GameRelationship[]>(inline?.related ?? []);
  const [variants, setVariants] = useState<GameVariant[]>(inline?.variants ?? []);
  const [loading, setLoading] = useState<boolean>(!inline);
  const gameRef = useRef<Game | null>(game);
  gameRef.current = game;
  const [imageSrc, setImageSrc] = useState<string>('');
  const [imageSrcSet, setImageSrcSet] = useState<string | undefined>(undefined);
  // Tag edit mode is shared by TagDisplay and the toggle button in GameAdditionalInfo's icon row.
  const [editingTags, setEditingTags] = useState<boolean>(false);
  // Opt-in cheat companion: hosted games always load with the saver shim (GameContent); the
  // "Cheats" button upgrades it to the full cheat menu over postMessage — no reload.
  const [cheatsOn, setCheatsOn] = useState<boolean>(false);
  // The shim announces itself once it recognizes the engine; only then does the Cheats button
  // appear (no dead clicks on unsupported engines).
  const [cheatReady, setCheatReady] = useState<boolean>(false);
  const [cheatSnack, setCheatSnack] = useState<string | null>(null);
  // Build string awaiting hand-off to the shim (from a build card "Load"); cleared once pushed.
  const [pendingLoadCode, setPendingLoadCode] = useState<string | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  // "Go to the comments" in the icon row: mount the thread now and jump to it at once – a long static game would
  // otherwise load page after page all the way down. The notebook's "hidden" pref brings its own way back here.
  const commentsRef = useRef<HTMLDivElement>(null);
  const [commentsNow, setCommentsNow] = useState(false);
  // …and the game's pages that have not loaded yet wait (their placeholders keep the thread in place) until the
  // reader comes back to the game
  const [holdPages, setHoldPages] = useState(false);
  const nbPrefs = useNbPrefs();
  const jumpTopRef = useRef(0);
  const toComments = () => {
    // the hold must be in place BEFORE the jump: else the game's "load more" observer sees its sentinel fly past and
    // adds a batch of placeholders above the thread in the same frame. The thread's box is a screen tall meanwhile –
    // not mounted yet, the page would end right under it and the jump could not bring it to the top.
    flushSync(() => { setCommentsNow(true); setHoldPages(true); });
    jumpTo(commentsRef.current);
    jumpTopRef.current = commentsRef.current?.getBoundingClientRect().top ?? 0;
  };
  // released when the reader heads back up to the game: the thread went down 40% of a screen from where the jump
  // left it (jumpTo holds it there meanwhile). An observer on the game's box fired at once – its first report came
  // from before the jump.
  useEffect(() => {
    if (!holdPages) return;
    const onScroll = () => {
      const el = commentsRef.current;
      if (el && el.getBoundingClientRect().top - jumpTopRef.current > window.innerHeight * 0.4) setHoldPages(false);
    };
    // capture: the page may scroll in its own stage (lab ownZoom) – element scrolls don't bubble
    document.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => document.removeEventListener('scroll', onScroll, { capture: true });
  }, [holdPages]);
  useEffect(() => { setHoldPages(false); }, [id]);
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const theme = useTheme();

  // Canonical-redirect guard: after resolving a legacy-id / retired-slug URL and rewriting to
  // /game/<slug>, the :id param change re-runs the fetch effect. The canonical key stashed here
  // makes that re-run short-circuit. Set only for the tick between navigate() and the remount.
  const skipRefetchKeyRef = useRef<string | null>(null);

  // Card management for uploader or moderator. Edits/bumps go through Go endpoints (game_edits.go);
  // each writes a reversible revision.
  const { user, isModerator } = useContext(AuthContext);
  const isOwner = Boolean(user && game?.uploader && game.uploader === user.id);
  const canManage = isModerator || isOwner;
  const [editOpen, setEditOpen] = useState(false);
  const [bumpOpen, setBumpOpen] = useState(false);
  const [reuploadOpen, setReuploadOpen] = useState(false);
  // Dialogs mount on first open and then stay mounted (so their close transition still plays).
  const [dialogsLoaded, setDialogsLoaded] = useState(false);
  useEffect(() => {
    if (editOpen || bumpOpen || reuploadOpen) setDialogsLoaded(true);
  }, [editOpen, bumpOpen, reuploadOpen]);
  // Increment re-runs fetchGameData (after an edit/bump save).
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    setCheatsOn(false);
    setCheatReady(false);
    setPendingLoadCode(null);
  }, [id]);

  const handleCheatReady = () => setCheatReady(true);

  // "Load" queues the build string; the bridge pushes it to the saver shim. No mode switch: loading
  // a build is a stock player feature, not a cheat.
  useEffect(() => {
    const onLoad = (e: Event) => {
      const code = (e as CustomEvent<{ code?: string }>).detail?.code;
      if (!code) return;
      setPendingLoadCode(code);
    };
    window.addEventListener(LOAD_BUILD_EVENT, onLoad);
    return () => window.removeEventListener(LOAD_BUILD_EVENT, onLoad);
  }, []);

  // Load on a game whose shim never comes up (unsupported engine, very slow load) must not silently
  // do nothing.
  useEffect(() => {
    if (!pendingLoadCode || cheatReady) return;
    const t = window.setTimeout(() => {
      setPendingLoadCode(null);
      setCheatSnack("Couldn't load the build – this game's engine isn't supported.");
    }, 12000);
    return () => window.clearTimeout(t);
  }, [pendingLoadCode, cheatReady]);
  // Tapping an author name adds it as a catalog filter in the header search (searchTagBus).

  // Multilang (hybrid): resolve the active language and swap content. The original lives inline in
  // `game`; translations/versions in `variants`. Identity (comments/tags/likes/analytics) ALWAYS
  // stays on the canonical record; only content changes.
  const originalLang = (game?.language || 'en').toLowerCase();

  // Dev-only merge preview (versions.ts previewVariantFromGame): ?vpreview=<dupId>&vlabel=v2[&vcur=v3]
  // shows another card as an older version of this one, as the merge tool would make it. Read-only.
  const previewId = import.meta.env.DEV ? searchParams.get('vpreview') : null;
  const previewLabel = (searchParams.get('vlabel') || 'Older').trim();
  const previewCur = import.meta.env.DEV ? (searchParams.get('vcur') || '').trim() : '';
  const [previewVariant, setPreviewVariant] = useState<GameVariant | null>(null);
  useEffect(() => {
    if (!previewId || !/^[a-z0-9]{15}$/.test(previewId)) { setPreviewVariant(null); return; }
    let alive = true;
    gamesCollectionPublic.getOne<Game>(previewId)
      .then((dup) => { if (alive) setPreviewVariant(previewVariantFromGame(dup, originalLang, previewLabel)); })
      .catch(() => { if (alive) setPreviewVariant(null); });
    return () => { alive = false; };
  }, [previewId, previewLabel, originalLang]);
  // The record as it would be after the merge: inline label set, version suffix gone from the title.
  const versionGame: Game | null = useMemo(() => {
    if (!game || !previewCur) return game;
    const suffix = ` ${previewCur}`.toLowerCase();
    const title = game.title.toLowerCase().endsWith(suffix) ? game.title.slice(0, -suffix.length) : game.title;
    return { ...game, title, version_label: previewCur };
  }, [game, previewCur]);
  const allVariants = useMemo(
    () => (previewVariant ? [...variants, previewVariant] : variants),
    [variants, previewVariant],
  );

  const langOptions: LangOption[] = useMemo(() => {
    if (!game) return [];
    const langs = [originalLang];
    for (const v of allVariants) {
      const l = (v.language || '').toLowerCase();
      if (l && !langs.includes(l)) langs.push(l);
    }
    return langs.map((l) => ({ key: l, label: langLabel(l) }));
  }, [game, allVariants, originalLang]);

  // Priority: URL ?lang= → saved preference → original language. A pill click writes both pref and
  // ?lang.
  const urlLang = searchParams.get('lang');
  const activeLang = useMemo(() => {
    const available = langOptions.map((o) => o.key);
    const url = urlLang?.toLowerCase();
    if (url && available.includes(url)) return url;
    const pref = getPrefLang()?.toLowerCase();
    if (pref && available.includes(pref)) return pref;
    return originalLang;
  }, [langOptions, urlLang, originalLang]);

  // Versions of the active language, newest first (versions.ts). Without the flag: none, and the
  // variant pick below behaves as before (current build of the language).
  const versionOpts = useMemo(
    () => (VERSIONS_UI ? versionOptions(versionGame, allVariants, activeLang, originalLang) : []),
    [versionGame, allVariants, activeLang, originalLang],
  );
  const urlVersion = searchParams.get(VERSION_PARAM) || LATEST;
  const activeVersion = versionOpts.some((o) => o.key === urlVersion) ? urlVersion : LATEST;
  const handleSelectVersion = (key: string) => {
    const next = new URLSearchParams(searchParams);
    if (key === LATEST) next.delete(VERSION_PARAM);
    else next.set(VERSION_PARAM, key);
    setSearchParams(next, { replace: true });
  };

  // Active variant (null = the inline record): (language, version).
  const activeVariant: GameVariant | null = useMemo(() => {
    if (!game) return null;
    if (!VERSIONS_UI && activeLang === originalLang) return null;
    return pickVariant(allVariants, activeLang, activeVersion, originalLang);
  }, [game, allVariants, activeLang, activeVersion, originalLang]);

  const displayTitle = activeVariant?.title || versionGame?.title || 'Untitled Game';
  const sanitizedDescription = useMemo(() => {
    const html = activeVariant?.description || game?.description;
    return html ? DOMPurify.sanitize(html) : '';
  }, [activeVariant, game]);

  // games.aliases (one per line): other names this CYOA is known by (re-releases, translations,
  // thread nicknames). Searched like title (Header/SearchPage) but NOT equal to it: shown as a
  // muted line above tags. Canonical field; variants have their own titles in the switcher.
  // Separator is newline only (commas are common in titles; cf. normalizeAliases in game_edits.go).
  const altTitles = useMemo(() => splitGameAliases(game?.aliases), [game?.aliases]);

  // Cover from the variant only if it has its OWN image, else canonical. One source record gives
  // consistent collectionId+id+image+base64 for the file URL.
  const coverRecord = useMemo(
    () => (activeVariant && activeVariant.image ? activeVariant : game),
    [activeVariant, game],
  );
  const coverAspect = useMemo(() => webpAspect(coverRecord?.image_base64), [coverRecord]);

  // Record for the game body (iframe/static pages): canonical identity kept, but
  // id+collectionId+content from the variant so file URLs resolve correctly.
  const contentGame: Game | null = useMemo(() => {
    if (!game) return null;
    if (!activeVariant) return game;
    return {
      ...game,
      id: activeVariant.id,
      collectionId: activeVariant.collectionId,
      img_or_link: activeVariant.img_or_link || game.img_or_link,
      iframe_url: activeVariant.iframe_url || '',
      cyoa_pages: activeVariant.cyoa_pages || [],
      cyoa_pages_preview: activeVariant.cyoa_pages_preview || [],
      // page sizes belong to the pages shown: the canonical's meta keys other files
      cyoa_pages_meta: activeVariant.cyoa_pages_meta ?? null,
    };
  }, [game, activeVariant]);

  // The beta (utils/beta, testers): a static game gets the new notebook instead of the old CYOA Calc – the lab page
  // with every variant on – plus pages at their exact size (sizes known up front) and the chapter bar.
  // the game lab (/game-lab/<id>, dev only) runs this page with the beta on and the static viewer v2 bundle
  const inLab = useInGameLab();
  const gl = useGameLab();
  const beta = useBeta() || inLab;
  const pagesGame = contentGame ?? game;
  const reading = useLabBundle(inLab && pagesGame?.img_or_link === 'img' ? pagesGame : null);
  // static mode (utils/staticMode): the player turned the notebook and the card taps off – the page stays new (exact
  // sizes, text layer, translations), the classic calculator comes back
  const plain = useStaticMode();
  const pagesOn = beta && pagesGame?.img_or_link === 'img' && (pagesGame.cyoa_pages?.length ?? 0) > 0;
  const nbOn = pagesOn && !plain;
  const nbFlags = nbOn ? NB_ALL : NO_FLAGS;
  const nbWide = useNbWide(NB_ALL);
  const nbRoom = useNbRoom(NB_ALL, nbWide);
  const [nbView, setNbView] = useState<GameView>('fit');
  const pagesBase = pagesGame ? `/api/files/${pagesGame.collectionId || 'games'}/${pagesGame.id}` : '';
  const pageDims0 = usePageDims(pagesOn ? pagesGame?.cyoa_pages : undefined, (f) => `${pagesBase}/${f}`, pagesGame?.cyoa_pages_meta, pagesOn);
  const pageDims = reading.dims ?? pageDims0; // the bundle knows every page's size up front
  const exactPages = pagesOn && !!pageDims && pageDims.length === (pagesGame?.cyoa_pages?.length ?? 0);
  const dimsPending = pagesOn && pageDims === undefined;
  // game lab ownZoom (phone): the whole page lives in a full-screen scroller and the game zooms itself – the page
  // never zooms, so the notebook's bar stays glued to the screen; double tap 2.5× / back
  const ownOn = inLab && gl('ownZoom') && nbOn && !nbWide;
  // cards: the bundle's markup layer over its pages; needs the bundle pages on screen and the notebook to write to
  const cardsOn = inLab && gl('cards') && nbOn && !!reading.view && !!reading.manifest?.pages.some((p) => p.markup);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  const stageCb = useCallback((el: HTMLDivElement | null) => { stageRef.current = el; setStageEl(el); }, []);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const zoomRef = useRef(1);
  const [ownZoomV, setOwnZoomV] = useState(1);
  const [headH, setHeadH] = useState(56);
  useLayoutEffect(() => {
    const h = document.querySelector('header')?.getBoundingClientRect().bottom;
    if (h && h > 0) setHeadH(Math.round(h));
  }, [ownOn]);
  // the canvas's width at zoom 1; measured only while the column is not widened (edgeSticky makes the canvas's parent
  // as wide as the zoomed canvas)
  const baseRef = useRef(0);
  const ownBase = useCallback(() => {
    const box = stageRef.current?.querySelector<HTMLElement>('[data-own-center]');
    if (!box?.hasAttribute('data-wide') || !baseRef.current) baseRef.current = canvasRef.current?.parentElement?.clientWidth ?? window.innerWidth;
    return baseRef.current;
  }, []);
  // zoomCenter: the zoomed canvas grows both ways from the column's centre and the rest of the page (head, description,
  // comments) stands in the middle of the same width – set straight on the DOM, the zoom's scroll maths runs right after
  const zoomCenter = ownOn && gl('zoomCenter');
  // edgeSticky: zoomed in, the column is as wide as the zoomed game and everything but the game (head, description,
  // comments, the reading strip) is sticky on both sides at its zoom-1 width: wherever the view pans, it stays on screen
  // as at zoom 1 – drawn by the compositor with the scroll, nothing to correct afterwards (edgeArc moved the column by
  // the vertical scroll only, so a diagonal fling's sideways momentum threw it off – arcLog, author's phone 06.11)
  const edgeSticky = ownOn && gl('edgeSticky');
  const ownLayout = useCallback((z: number) => {
    const cv = canvasRef.current;
    const box = stageRef.current?.querySelector<HTMLElement>('[data-own-center]');
    if (!cv || !box) return;
    if (edgeSticky) {
      const wide = z > 1.001;
      const base = ownBase();
      const pad = parseFloat(getComputedStyle(box).paddingLeft) || 0;
      box.style.marginLeft = '';
      cv.style.marginLeft = '';
      box.style.maxWidth = wide ? 'none' : '';
      box.style.width = wide ? `${Math.round(base * z + 2 * pad)}px` : '';
      box.style.setProperty('--gl-col', `${base}px`);
      box.style.setProperty('--gl-pad', `${pad}px`);
      box.toggleAttribute('data-wide', wide);
      return;
    }
    box.removeAttribute('data-wide');
    box.style.width = '';
    box.style.maxWidth = '';
    const extra = zoomCenter && z > 1 ? Math.round((ownBase() * (z - 1)) / 2) : 0;
    box.style.marginLeft = extra ? `${extra}px` : '';
    cv.style.marginLeft = extra ? `${-extra}px` : '';
  }, [zoomCenter, edgeSticky, ownBase]);
  const { fit: ownFit } = useOwnZoom(ownOn && !!stageEl, stageRef, canvasRef, ownBase, zoomRef, setOwnZoomV, ownLayout);
  // edgeArc: zoomed in, the content column slides to the screen's middle along with the scroll away from the game
  // (a scroll-driven animation – the compositor's frame rate); see GameLab/edgeArc
  const edgeArc = ownOn && gl('edgeArc') && !edgeSticky;
  useEdgeArc(edgeArc, stageEl, canvasRef, zoomRef, headH, ownZoomV);
  const arcLog = ownOn && gl('arcLog'); // flight recorder for phone sessions (GameLab/arcLog)
  useArcLog(arcLog, stageEl, zoomRef);
  // edgeSnap: zoomed in and scrolled past the game's pages (to the head or the comments) – glide sideways to that content
  const edgeSnap = ownOn && gl('edgeSnap') && !edgeArc;
  useEffect(() => {
    const st = stageEl;
    if (!edgeSnap || !st) return undefined;
    let t = 0;
    const check = () => {
      const cv = canvasRef.current;
      const box = st.querySelector<HTMLElement>('[data-own-center]');
      if (!cv || !box || zoomRef.current <= 1.05) return;
      const sr = st.getBoundingClientRect();
      const cr = cv.getBoundingClientRect();
      if (cr.bottom > sr.top + headH && cr.top < sr.bottom - 96) return; // a page still shows
      // the content column's middle to the screen's middle (its own width is about the screen's)
      const br = box.getBoundingClientRect();
      const target = Math.max(0, Math.round(st.scrollLeft + br.left - sr.left + (br.width - st.clientWidth) / 2));
      if (Math.abs(target - st.scrollLeft) > 4) st.scrollTo({ left: target, behavior: 'smooth' });
    };
    const onScroll = () => { window.clearTimeout(t); t = window.setTimeout(check, 160); };
    st.addEventListener('scroll', onScroll, { passive: true });
    return () => { st.removeEventListener('scroll', onScroll); window.clearTimeout(t); };
  }, [edgeSnap, stageEl, headH]);
  useEffect(() => { if (!ownOn) { zoomRef.current = 1; setOwnZoomV(1); } }, [ownOn]);
  const similarRef = useRef<HTMLDivElement>(null);
  const similarEl = useCallback(() => similarRef.current, []);
  const commentsEl = useCallback(() => commentsRef.current, []);
  const toCommentsRef = useRef<() => void>(() => {});
  toCommentsRef.current = toComments;
  const onNbComments = useCallback(() => toCommentsRef.current(), []);

  // Pill click: store as a GLOBAL preference + reflect in URL (shareable).
  const handleSelectLang = (lang: string) => {
    setPrefLang(lang);
    const next = new URLSearchParams(searchParams);
    next.set('lang', lang);
    setSearchParams(next, { replace: true });
  };

  useEffect(() => {
    let cancelled = false;

    // We just canonical-redirected onto this slug and already hold the game — short-circuit instead
    // of refetching.
    if (id && skipRefetchKeyRef.current === id) {
      skipRefetchKeyRef.current = null;
      return;
    }

    const fetchGameData = async () => {
      if (!id) {
          setLoading(false);
          console.error('Game id/slug is missing');
          return;
      }
      // Already showing this game (inline data): refresh in place — no spinner, no blanking, and
      // state is replaced only if something actually changed (a new object would re-run the cover
      // effect and flash the blur).
      const shown = gameRef.current;
      const quiet = reloadKey === 0 && shown !== null && gameCanonicalKey(shown) === id;
      if (!quiet) {
        setLoading(true);
        setGame(null);
        setRelatedGames([]);
        setVariants([]);
      }

      try {
        // Resolve the URL segment (legacy id / current slug / retired slug) to the canonical game
        // first: variants and relationships are keyed on the real record id.
        const gameData = await resolveGameByParam(id);
        if (cancelled) return;
        const recordId = gameData.id;

        // Only id+title of related games are rendered (RelatedGamesList) — without a whitelist each
        // expanded game drags its upvotes array + tag taxonomy.
        const REL_FIELDS =
          'id,relationship_type,source_game,target_game,description_source,description_target,source_language,target_language';

        const [outgoingRelationships, incomingRelationships, variantsData] = await Promise.all([
          gameRelationshipsCollection.getFullList({
            filter: `source_game = "${recordId}"`,
            expand: 'target_game',
            fields: `${REL_FIELDS},expand.target_game.id,expand.target_game.slug,expand.target_game.title`,
          }).catch(err => {
            console.error('Failed to fetch outgoing relationships:', err);
            return [];
          }),
          gameRelationshipsCollection.getFullList({
            filter: `target_game = "${recordId}"`,
            expand: 'source_game',
            fields: `${REL_FIELDS},expand.source_game.id,expand.source_game.slug,expand.source_game.title`,
          }).catch(err => {
            console.error('Failed to fetch incoming relationships:', err);
            return [];
          }),
          gameVariantsCollectionPublic.getFullList<GameVariant>({
            filter: `game = "${recordId}"`,
            fields: VARIANT_FIELDS,
          }).catch(err => {
            console.error('Failed to fetch game variants:', err);
            return [] as GameVariant[];
          }),
        ]);
        if (cancelled) return;

        const validOutgoing = Array.isArray(outgoingRelationships) ? outgoingRelationships : [];
        const validIncoming = Array.isArray(incomingRelationships) ? incomingRelationships : [];
        const nextRelated = [...validOutgoing, ...validIncoming];
        const nextVariants = Array.isArray(variantsData) ? variantsData : [];
        if (!quiet || !sameData(gameData, shown)) setGame(gameData);
        setRelatedGames((prev) => (quiet && sameData(prev, nextRelated) ? prev : nextRelated));
        setVariants((prev) => (quiet && sameData(prev, nextVariants) ? prev : nextVariants));

        // Canonical redirect: legacy ids and retired slugs → /game/<slug>, preserving query
        // (?lang=…) and hash. Client-side replace; the guard above prevents refetching.
        const canonicalKey = gameCanonicalKey(gameData);
        if (id !== canonicalKey && !window.location.pathname.startsWith('/game-lab')) { // the game lab stays on /game-lab/<id>
          skipRefetchKeyRef.current = canonicalKey;
          navigate(`/game/${canonicalKey}${window.location.search}${window.location.hash}`, {
            replace: true,
          });
        }
      } catch (error) {
        if (!cancelled) console.error('Failed to load game details:', error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchGameData();
    return () => { cancelled = true; };
  }, [id, reloadKey]);

  // Tab title + analytics. document.title loads async, so page_view for game pages is sent here
  // (App.tsx skips these routes) once the title is known — GA4 "Pages and screens" then shows the
  // specific game.
  useEffect(() => {
    if (!game) return;
    const gameTitle = game.title || 'Untitled Game';
    document.title = `${gameTitle} – CYOA.CAFE`;

    window.gtag?.('event', 'page_view', {
      page_location: window.location.href,
      page_title: document.title,
    });
    // Light custom event for a separate "top games" report by item_name/item_id.
    window.gtag?.('event', 'select_content', {
      content_type: 'game',
      item_id: game.id,
      item_name: gameTitle,
    });
    // First-party view counter (not blocked by adblockers; per-session dedup).
    recordGameView(game.id);

    // "Viewed a fresh release → unpinned for this user". Only originals within the pin window are
    // marked (else a row per view). Fire-and-forget: server (logged in) or localStorage (anon).
    if (isFreshOriginal(game)) markPinnedSeen(game.id);

    return () => { document.title = 'CYOA.CAFE'; };
  }, [game]);

  // Canonical + hreflang managed by hand (no SSR / react-helmet). Old ids/slugs client-redirect,
  // but a crawler that indexed an old URL still needs the canonical to consolidate onto the pretty
  // one. Query junk (utm, ?v=) dropped; only ?lang= survives (a translation is its own indexable
  // page).
  useEffect(() => {
    if (!game) return;
    const key = gameCanonicalKey(game);
    const base = `${window.location.origin}/game/${key}`;
    // Original language at the bare slug; others via ?lang=.
    const langHref = (l: string) =>
      l === originalLang ? base : `${base}?lang=${encodeURIComponent(l)}`;

    const links: HTMLLinkElement[] = [];
    const addLink = (rel: string, href: string, hreflang?: string) => {
      const el = document.createElement('link');
      el.rel = rel;
      el.href = href;
      if (hreflang) el.hreflang = hreflang;
      el.setAttribute('data-game-head', '');
      document.head.appendChild(el);
      links.push(el);
    };

    // A translation view is self-canonical; the original canonicals to the bare slug.
    addLink('canonical', langHref(activeLang));

    // hreflang only when a game has more than one language.
    if (langOptions.length > 1) {
      for (const o of langOptions) addLink('alternate', langHref(o.key), o.key);
      addLink('alternate', base, 'x-default');
    }

    return () => { links.forEach((el) => el.remove()); };
  }, [game, langOptions, activeLang, originalLang]);

  // Layout effect: the cover is set before the first paint — the pre-paint mock (src/prepaint) already
  // shows it, and an empty or blurred frame in between would flash.
  useLayoutEffect(() => {
    if (!coverRecord || (!coverRecord.image && !coverRecord.image_base64)) {
      setImageSrc('');
      setImageSrcSet(undefined);
      return;
    }

    // Resolve the cover from the active source record so /api/files/{collectionId}/{id}/{image}
    // points to the right collection.
    const collectionId = coverRecord.collectionId || '5kxdvx071c10s2t';
    const imageURL = coverRecord.image
      ? `/api/files/${collectionId}/${coverRecord.id}/${coverRecord.image}`
      : '';
    // Cloudflare-resized variant on the detail page; original as fallback.
    const transformedURL = imageURL ? cfImage(imageURL, { width: DETAIL_IMG_WIDTH }) : '';
    const transformedSrcSet = imageURL ? cfImageSrcSet(imageURL, DETAIL_IMG_WIDTHS) : undefined;
    const showFull = () => {
      setImageSrc(transformedURL);
      setImageSrcSet(transformedSrcSet);
    };

    // The pre-paint mock already shows one of these candidates (loaded from the shell's preload):
    // reuse that exact URL as a plain src — it paints from the image cache in the same frame, where
    // a srcset re-selects asynchronously and leaves the box empty for a frame.
    const prepainted = (window as unknown as { __PREPAINT__?: { cover?: string } }).__PREPAINT__?.cover;
    const prepaintedPath = prepainted ? new URL(prepainted, location.href).pathname : '';
    if (prepaintedPath && transformedSrcSet?.includes(prepaintedPath + ' ')) {
      setImageSrc(prepaintedPath);
      setImageSrcSet(undefined);
      return;
    }

    if (coverRecord.image_base64) {
      setImageSrc(
        coverRecord.image_base64.startsWith('data:')
          ? coverRecord.image_base64
          : `data:image/jpeg;base64,${coverRecord.image_base64}`
      );
      setImageSrcSet(undefined);
    }

    if (imageURL && coverRecord.image_base64) {
      const img = new Image();
      let orig: HTMLImageElement | undefined;
      img.onload = showFull;
      img.onerror = () => {
        // CF transform failed — fall back to the original.
        orig = new Image();
        orig.onload = () => { setImageSrc(imageURL); setImageSrcSet(undefined); };
        orig.onerror = () => console.error('Failed to load full image, keeping base64');
        orig.src = imageURL;
      };
      // Same srcset/sizes as the <img>: the probe fetches exactly the candidate the <img> will use
      // (and the one the shell preloads) — a bare 600w probe meant a second download on 2-3x phones.
      if (transformedSrcSet) {
        img.sizes = DETAIL_IMG_SIZES;
        img.srcset = transformedSrcSet;
      }
      img.src = transformedURL;
      // A late decode from a previous language or game must never replace the current cover.
      return () => {
        img.onload = img.onerror = null;
        if (orig) orig.onload = orig.onerror = null;
      };
    } else if (imageURL && !coverRecord.image_base64) {
      showFull();
    }
  }, [coverRecord]);

  if (loading) return <CircularProgress sx={{ display: 'block', mx: 'auto', mt: 4 }} />;
  if (!game) return <Typography align="center" sx={{ mt: 4 }}>Game not found or failed to load.</Typography>;

  return (
    <NbLabContext.Provider value={nbFlags}>
    {/* beta: the notebook's PC window docked along an edge takes a column of the screen, its bar the bottom */}
    <Box ref={stageCb} data-lab={ownOn ? 'ownZoom' : undefined} data-hscroll={ownOn && ownZoomV > 1 ? '' : undefined} sx={ownOn ? {
      position: 'fixed', inset: 0, zIndex: 1, overflow: 'auto', overscrollBehavior: 'contain', touchAction: 'pan-x pan-y',
      pt: `${headH}px`, pb: '96px', bgcolor: theme.palette.background.default, WebkitTapHighlightColor: 'transparent',
    } : nbOn ? { [nbRoom.colRight ? 'pr' : 'pl']: `${nbRoom.colW}px`, pb: typeof nbRoom.padBottom === 'number' ? `${nbRoom.padBottom}px` : nbRoom.padBottom } : undefined}>
    <Container data-own-center={ownOn ? '' : undefined} maxWidth="lg" disableGutters sx={{
      px: { xs: 1, sm: 2 },
      // edgeSticky (zoomed): all but the game stays on screen sideways, at the zoom-1 column width
      '&[data-wide] > :not([data-game-box]), &[data-wide] [data-game-box] > :not(:last-child)': {
        position: 'sticky', left: 'var(--gl-pad)', right: 'var(--gl-pad)', width: 'var(--gl-col)', maxWidth: 'var(--gl-col)', boxSizing: 'border-box',
      },
    }}> 
      <Paper
        elevation={3}
        sx={{
          p: { xs: 2, md: 2 }, 
          mb: 0,
          bgcolor: theme.palette.background.paper,
          color: theme.palette.common.white,
          borderRadius: 2
        }}
      >
        <Box
          sx={{
            mb: 2,
            display: 'flex',
            flexDirection: { xs: 'column', md: 'row' }, 
            justifyContent: 'center',
            alignItems: { xs: 'center', md: 'flex-end' },
            overflowWrap: 'anywhere',
            gap: { xs: 0.5, md: 1 }, 
            textAlign: { xs: 'center', md: 'left' }
          }}
        >
          <Typography 
            variant="h4" 
            component="h1" 
            sx={{ 
              color: theme.palette.text.primary,
              fontSize: { xs: '1.75rem', md: '2.125rem' },
              lineHeight: 1.2
            }}
          >
            {displayTitle}
          </Typography>
          
          {!!game.expand?.authors?.length && (
            <Typography 
              variant="subtitle1" 
              component="p"
              sx={{ 
                color: '#ff5252',
                fontWeight: 600,
                mb: { xs: 0, md: '0.15em' },
                // md: one row with the title – a long title must wrap itself, not squeeze the author
                flexShrink: { md: 0 }, maxWidth: { md: '50%' },
              }}
            >
              <span style={{ color: theme.palette.text.secondary, fontWeight: 400 }}>by </span>
              {game.expand.authors.map((author, i) => (
                <Box component="span" key={`${author.name}-${i}`}>
                  {i > 0 && (
                    <span style={{ color: theme.palette.text.secondary, fontWeight: 400 }}>, </span>
                  )}
                  <Box
                    component="button"
                    type="button"
                    onClick={() => requestSearchAuthor(author.name)}
                    sx={{
                      font: 'inherit', color: 'inherit', background: 'none', border: 0, p: 0,
                      maxWidth: '100%', overflowWrap: 'anywhere', textAlign: 'inherit', verticalAlign: 'baseline',
                      cursor: 'pointer', '&:hover': { textDecoration: 'underline' },
                    }}
                  >
                    {author.name}
                  </Box>
                </Box>
              ))}
            </Typography>
          )}
        </Box>
        {gl('mkCredits') && !plain && <MarkupCredits game={(contentGame ?? game).id} />}

        {/* Language and version switchers share one row (each renders nothing with <2 options). */}
        {(langOptions.length > 1 || versionOpts.length > 1) && (
          <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap', columnGap: 2.5, rowGap: 1, mb: 1 }}>
            <LanguageSwitcher options={langOptions} activeKey={activeLang} onSelect={handleSelectLang} />
            <VersionSwitcher options={versionOpts} activeKey={activeVersion} onSelect={handleSelectVersion} />
          </Box>
        )}

        <Grid2 container spacing={3}>
          <Grid2 size={{ xs: 12, md: 6 }}>
            {(imageSrc || coverAspect) && (
              <Box
                sx={{
                  width: '100%',
                  // md+: fixed height keeps columns aligned (image letterboxed). Below md: height
                  // follows the image so it fills the card width — reserved up front from the blur
                  // placeholder's proportions, else tags below jump when the image decodes (CLS).
                  height: { xs: 'auto', md: '500px' },
                  ...(coverAspect && {
                    aspectRatio: { xs: String(coverAspect), md: 'auto' },
                    maxHeight: { xs: '80vh', md: 'none' },
                  }),
                  display: 'flex',
                  justifyContent: 'center',
                  alignItems: 'center',
                  position: 'relative',
                  borderRadius: 2,
                  overflow: 'hidden'
                }}
              >
                {imageSrc && <Box
                  component="img"
                  ref={imgRef}
                  src={imageSrc}
                  srcSet={imageSrcSet}
                  sizes={imageSrcSet ? DETAIL_IMG_SIZES : undefined}
                  alt={displayTitle}
                  onError={() => {
                    // Covers without a blur placeholder skip the off-DOM probe.
                    if (!imageSrcSet || !coverRecord?.image) return;
                    setImageSrcSet(undefined);
                    setImageSrc(`/api/files/${coverRecord.collectionId || '5kxdvx071c10s2t'}/${coverRecord.id}/${coverRecord.image}`);
                  }}
                  sx={{
                    display: 'block',
                    width: '100%',
                    height: { xs: coverAspect ? '100%' : 'auto', md: '100%' },
                    // Guard very tall images on mobile.
                    maxHeight: { xs: '80vh', md: 'none' },
                    objectFit: 'contain',
                    transition: 'opacity 0.3s ease-in-out',
                    filter: imageSrc.startsWith('data:') ? 'blur(4px)' : 'none',
                  }}
                />}
              </Box>
            )}
          </Grid2>

          <Grid2 size={{ xs: 12, md: 6 }}>
            {altTitles.length > 0 && (
              <Typography
                variant="caption"
                sx={{
                  display: 'block',
                  mb: 1,
                  color: 'text.secondary',
                  opacity: 0.75,
                  fontStyle: 'italic',
                  overflowWrap: 'anywhere',
                  lineHeight: 1.4,
                }}
              >
                Also known as: {altTitles.join(' · ')}
              </Typography>
            )}
            <ReleaseLine game={game} />
            {!!game.expand?.tags?.length && (
              <Box>
                <TagDisplay
                  tags={game.expand.tags}
                  gameId={game.id}
                  editing={editingTags}
                />
              </Box>
            )}
            <GameAdditionalInfo
              gameId={game.id}
              wip={Boolean(game.expand?.tags?.some((t) => t.name?.trim().toLowerCase() === 'wip'))}
              upvoteCount={game.upvotes_count ?? 0}
              relatedGames={relatedGames}
              gameType={(contentGame ?? game).img_or_link}
              gameUrl={(contentGame ?? game).iframe_url}
              originalLink={game.original_link}
              canEditTags={Boolean(game.expand?.tags?.length)}
              tagsEditing={editingTags}
              onToggleTagsEdit={() => setEditingTags((v) => !v)}
              cheatsActive={cheatsOn}
              onToggleCheats={() => setCheatsOn((v) => !v)}
              cheatReady={cheatReady}
              canManage={canManage}
              bumpedAt={game.bumped_at}
              onEditGame={() => setEditOpen(true)}
              onBumpGame={() => setBumpOpen(true)}
              // Re-upload targets the canonical card (not a language variant): versions live with
              // the hosted game its iframe_url points to.
              onReuploadGame={
                isModerator && game.iframe_url ? () => setReuploadOpen(true) : undefined
              }
              commentsCount={game.comments_count}
              onJumpComments={toComments}
              calcHidden={nbPrefs.off && !plain}
              onShowCalc={() => setNbPrefs({ off: false })}
            />
          </Grid2>
        </Grid2>

        <Box sx={{ mt: 1 }}>
          <Typography 
            variant="h6" 
            gutterBottom 
            textAlign="center" 
            sx={{ color: theme.palette.text.primary, opacity: 0.9 }}
          >
            Description
          </Typography>
          <Box
            sx={{ 
              px: { xs: 0, md: 2 }, 
              color: theme.palette.text.primary,
              overflowWrap: 'anywhere',
              '& img': { maxWidth: '100%', height: 'auto' },
              '& p': { mb: 1.5, lineHeight: 1.6 },
              fontSize: { xs: '0.95rem', md: '1rem' }
            }}
            dangerouslySetInnerHTML={{ __html: sanitizedDescription }}
          />
        </Box>
      </Paper>

      <Box data-game-box="" sx={{ mb: 3, mt: 3 }}>
        {inLab && <LangSuggest r={reading} />}
        {inLab && gl('panelTop') && <ReadStrip r={reading} chatLock={gl('chatLock')} cards={cardsOn} />}
        <GameContent
          game={contentGame ?? game}
          holdPages={holdPages}
          cheatsActive={cheatsOn}
          onCheatReady={handleCheatReady}
          loadCode={pendingLoadCode}
          onLoadSent={() => setPendingLoadCode(null)}
          dims={pagesOn ? pageDims ?? null : null}
          dimsPending={dimsPending}
          view={nbOn && nbWide ? nbView : undefined}
          onView={setNbView}
          viewButtons={!nbOn}
          bleedInset={nbOn ? nbRoom.colW : 0}
          bundle={reading.view}
          ownZoom={ownOn}
          canvasRef={canvasRef}
          cardLayer={inLab && gl('notePins') && nbOn ? (cardsOn ? CardsAndPins : PinsOnly) : cardsOn ? CardLayer : null}
        />
      </Box>

      {/*
        "Other games" before the comments: after reading the description and trying the game, offer
        the next one. Also the only links from the card to the catalog — see SimilarGamesStrip.
      */}
      {/* Mounted at once: its skeleton reserves the exact height; it fetches only when near. */}
      <Box ref={similarRef}>
      <Suspense fallback={null}>
        <SimilarGamesStrip key={game.id} game={game} filterMode={filterMode} />
      </Suspense>
      </Box>

      {/* Straight away when the link targets a comment or summons a moderator (?call=mod). */}
      {/* 800px ahead: Comments (height unknown until loaded) mount while the footer below is still
          off-screen, so its move isn't a visible layout shift. */}
      <Box ref={commentsRef} id="comments" sx={{ scrollMarginTop: '64px', minHeight: holdPages ? '100vh' : undefined }}>
      <LazyMount margin="800px" eager={commentsNow || /^#comment/.test(window.location.hash) || searchParams.get('call') === 'mod'}>
        <Suspense fallback={null}>
          <Box>
            <Comments key={game.id} game={game} />
          </Box>
        </Suspense>
      </LazyMount>
      </Box>

      {/*
        Game breakdown for readers and search engines at the very bottom, collapsed (why here, not
        the footer — see GameAbout).
      */}
      <GameAbout gameId={game.id} />
      
      {game && game.img_or_link === 'img' && !nbOn && (
        <CyoaCompanionDrawer gameId={game.id} onNotebook={plain && pagesOn ? () => setStaticMode(false) : undefined} />
      )}

      {canManage && game && (editOpen || bumpOpen || dialogsLoaded) && (
        <Suspense fallback={null}>
          <GameEditDialog
            key={`edit-${game.id}-${reloadKey}`}
            open={editOpen}
            onClose={() => setEditOpen(false)}
            game={game}
            isModerator={isModerator}
            isOwner={isOwner}
            onSaved={() => setReloadKey((k) => k + 1)}
          />
          <BumpDialog
            open={bumpOpen}
            onClose={() => setBumpOpen(false)}
            game={game}
            isModerator={isModerator}
            onBumped={() => setReloadKey((k) => k + 1)}
          />
        </Suspense>
      )}

      {isModerator && game && (reuploadOpen || dialogsLoaded) && (
        <Suspense fallback={null}>
          <ModReuploadDialog
            open={reuploadOpen}
            onClose={() => setReuploadOpen(false)}
            gameId={game.id}
            gameTitle={game.title}
          />
        </Suspense>
      )}

      <Snackbar
        open={Boolean(cheatSnack)}
        autoHideDuration={5000}
        onClose={() => setCheatSnack(null)}
        message={cheatSnack ?? ''}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      />
    </Container>
    </Box>
      {/* outside the own-zoom stage: its fixed layers must not share the stage's stacking context */}
      {nbOn && pagesGame && (
        <Suspense fallback={null}>
          <GameNotebook game={game} pagesGame={pagesGame} wide={nbWide} exact={exactPages} view={nbView} onView={setNbView}
            onComments={onNbComments} commentsEl={commentsEl} similarEl={similarEl} barRight={nbRoom.colRight ? nbRoom.colW : 0}
            manifest={gl('ocrSugg') ? reading.manifest : null} scroller={ownOn ? stageEl : null} />
        </Suspense>
      )}
      {cardsOn && MarkupRoot && reading.manifest && (
        <MkSafe key={game.id} what="markup"><Suspense fallback={null}><MarkupRoot game={game.id} manifest={reading.manifest} wide={nbWide} /></Suspense></MkSafe>
      )}
      {ownOn && ownZoomV > 1 && (
        <ButtonBase data-lab="ownZoom" onClick={ownFit} sx={{
          position: 'fixed', top: headH + 8, right: 8, zIndex: 2, height: 30, px: 1.25, borderRadius: 99, fontSize: 13, fontWeight: 700,
          bgcolor: 'rgba(14,14,14,.85)', color: '#dcdcdc', border: '1px solid rgba(255,255,255,.16)',
        }}>{ownZoomV.toFixed(1)}× · fit</ButtonBase>
      )}
      {arcLog && (
        <ButtonBase data-lab="arcLog" onClick={() => { alog('mark'); navigator.vibrate?.(30); }} sx={{
          // top centre: the lab panel sits top-left on a phone, the zoom button top-right
          position: 'fixed', top: headH + 8, left: '50%', transform: 'translateX(-50%)', zIndex: 1300, height: 30, px: 1.25, borderRadius: 99, fontSize: 13, fontWeight: 700,
          bgcolor: 'rgba(160,20,20,.85)', color: '#fff', border: '1px solid rgba(255,255,255,.2)',
        }}>● mark</ButtonBase>
      )}
    </NbLabContext.Provider>
  );
}