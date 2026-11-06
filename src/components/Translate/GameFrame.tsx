// ICC game in an iframe with the translation shim (tr_shim.js, injected by hosting for ?__tr=1)
// and the cheat companion (cheat_shim.js, ?__cheat=1; no cheat host here, so it unlocks standalone).
// The desk sends field texts (key → full text) and toggles; the shim reports readiness, picks and
// the fields that scrolled into view.
// Until the translation is in, a cover with one centred loader (as the catalogue's game page); at most
// 8 s, then a thin bar; a dead shim → a warning strip with Retry.

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, LinearProgress, Stack, Typography } from '@mui/material';
import type { Unit } from './api';
import { composeKeys } from './text';
import { useT } from './i18n';

export type ViewMode = 'dst' | 'src' | 'both';

export interface GameFrameHandle {
  highlight: (unit: Unit) => void;
  reload: () => void;
}

interface Props {
  playUrl: string;
  units: Unit[];
  current: (u: string) => string;
  version: number; // bump when current texts changed
  mode: ViewMode;
  picking: boolean;
  onPick: (keys: string[], text: string, img: string) => void;
  onSeen: (keys: string[]) => void;
  // highlight found no element for the key (another page / hidden choice): the desk tells the reader
  onLost?: (key: string) => void;
  // newer shims only, older ones never send these: what is in the game now, hidden rows, clicks
  onPresent?: (keys: string[]) => void;
  expand?: boolean;
  onExpanded?: (on: boolean, rows: number, cards: number) => void; // cards: ones the author hid, shown now
  onEngine?: (engine: string) => void;
  // while the list follows the game, the shim streams card positions ('pos', every scrolled frame) and what is on screen
  follow?: boolean;
  onView?: (keys: string[]) => void;
  onTargets?: (map: Record<string, string[]>) => void;
  onPos?: (h: number, t: (string | number)[]) => void;
  // a click while playing: the fields there, best match first, and all fields of that card / row
  onClicked?: (keys: string[], target: string[]) => void;
  // every field key in the order the game walks (shows) them
  onOrder?: (keys: string[]) => void;
  // accepted picture decisions: container → data/https URL, '' = no picture
  images: Record<string, string>;
  // credits preview: the release's credits row put into the game (n bumps = scroll to it again)
  credits?: CreditsShow | null;
  onCredits?: (r: CreditsResult) => void;
  onCreditsPick?: () => void; // the eyedropper hit the credits row (not editable: comments only)
}

export interface CreditsShow { title: string; html: string; after: string; n: number; scroll?: boolean }
export interface CreditsResult { ok: boolean; on: boolean; index: number; rows: number; visible: boolean; atEnd: boolean; gated: boolean; expanded: boolean; unsupported?: boolean; engine?: string }

const HOST = 'cyoacafe-tr-host';

function frameSrc(url: string): string {
  try {
    const u = new URL(url, window.location.href);
    u.searchParams.set('__tr', '1');
    // Cheat companion too: proofreaders unlock rows/points to reach every branch.
    u.searchParams.set('__cheat', '1');
    return u.toString();
  } catch {
    return url;
  }
}

const GameFrame = forwardRef<GameFrameHandle, Props>(function GameFrame(
  { playUrl, units, current, version, mode, picking, onPick, onSeen, onLost, onPresent, expand, onExpanded, onEngine, follow, onView, onTargets, onPos, onClicked, onOrder, images, credits, onCredits, onCreditsPick }, ref,
) {
  const t = useT();
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState<{ engine: string; missing: number } | null>(null);
  const [nonce, setNonce] = useState(0);
  const [slow, setSlow] = useState(false);
  const [cover, setCover] = useState(true); // hide the untranslated game while the shim fills it
  const sent = useRef<Record<string, string>>({});
  const sentImages = useRef<Record<string, string>>({});
  const origin = useMemo(() => { try { return new URL(playUrl, window.location.href).origin; } catch { return ''; } }, [playUrl]);
  const src = useMemo(() => frameSrc(playUrl), [playUrl]);

  const post = useCallback((msg: Record<string, unknown>) => {
    frame.current?.contentWindow?.postMessage({ ...msg, source: HOST }, origin || '*');
  }, [origin]);

  // Full field map for the current texts. Untranslated units are left to the game (original).
  const keymap = useMemo(
    () => composeKeys(units, (u) => current(u.u) || undefined),
    // version stands in for `current` changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [units, version],
  );

  const pushAll = useCallback(() => {
    post({ kind: 'apply', map: keymap, full: true });
    sent.current = keymap;
    post({ kind: 'mode', mode });
    post({ kind: 'pick', on: picking });
    post({ kind: 'images', map: images });
    sentImages.current = images;
    if (expand) post({ kind: 'expand', on: true });
    if (follow) post({ kind: 'follow', on: true });
  }, [keymap, mode, picking, images, expand, follow, post]);

  useEffect(() => {
    if (!ready) return;
    const diff: Record<string, string | null> = {};
    let n = 0;
    for (const [k, v] of Object.entries(images)) if (sentImages.current[k] !== v) { diff[k] = v; n++; }
    for (const k of Object.keys(sentImages.current)) if (!(k in images)) { diff[k] = null; n++; }
    if (n) post({ kind: 'images', map: diff });
    sentImages.current = images;
  }, [images, ready, post]);

  // Incremental updates after the first full push.
  useEffect(() => {
    if (!ready) return;
    const diff: Record<string, string | null> = {};
    let n = 0;
    for (const [k, v] of Object.entries(keymap)) if (sent.current[k] !== v) { diff[k] = v; n++; }
    for (const k of Object.keys(sent.current)) if (!(k in keymap)) { diff[k] = null; n++; }
    if (n) post({ kind: 'apply', map: diff, full: false });
    sent.current = keymap;
  }, [keymap, ready, post]);

  useEffect(() => { if (ready) post({ kind: 'mode', mode }); }, [mode, ready, post]);
  useEffect(() => { if (ready) post({ kind: 'pick', on: picking }); }, [picking, ready, post]);
  useEffect(() => { if (ready && expand !== undefined) post({ kind: 'expand', on: expand }); }, [expand, ready, post]);
  useEffect(() => { if (ready && follow !== undefined) post({ kind: 'follow', on: follow }); }, [follow, ready, post]);
  useEffect(() => {
    if (ready && credits !== undefined) post(credits ? { kind: 'credits', on: true, title: credits.title, html: credits.html, after: credits.after, scroll: !!credits.scroll } : { kind: 'credits', on: false });
  }, [credits, ready, post]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      if (origin && e.origin !== origin) return;
      const d = e.data;
      if (!d || d.source !== 'cyoacafe-tr') return;
      if (d.kind === 'hello') post({ kind: 'ping' });
      else if (d.kind === 'ready') {
        const live = new Set<string>(d.keys || []);
        let missing = 0;
        for (const u of units) for (const k of u.keys) if (Array.isArray(k) && !live.has(k[0])) missing++;
        setReady({ engine: d.engine, missing });
        onEngine?.(String(d.engine || ''));
        onOrder?.(d.keys || []);
        pushAll();
      } else if (d.kind === 'pick') onPick(d.keys || [], d.text || '', typeof d.img === 'string' ? d.img : '');
      else if (d.kind === 'seen') onSeen(d.keys || []);
      else if (d.kind === 'lost') onLost?.(String(d.key || ''));
      else if (d.kind === 'present') onPresent?.(d.keys || []);
      else if (d.kind === 'view') onView?.(d.keys || []);
      else if (d.kind === 'expanded') onExpanded?.(!!d.on, Number(d.rows) || 0, Number(d.cards) || 0);
      else if (d.kind === 'targets') onTargets?.(d.map && typeof d.map === 'object' ? d.map : {});
      else if (d.kind === 'pos') onPos?.(Number(d.h) || 0, Array.isArray(d.t) ? d.t : []);
      else if (d.kind === 'clicked') onClicked?.(d.keys || [], d.target || []);
      else if (d.kind === 'creditsPick') onCreditsPick?.();
      else if (d.kind === 'credits') onCredits?.({ ok: !!d.ok, on: !!d.on, index: Number(d.index), rows: Number(d.rows) || 0, visible: !!d.visible, atEnd: !!d.atEnd, gated: !!d.gated, expanded: !!d.expanded, unsupported: !!d.unsupported, engine: String(d.engine || '') });
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [origin, units, pushAll, onPick, onSeen, onLost, onPresent, onView, onExpanded, onEngine, onTargets, onPos, onClicked, onOrder, onCredits, onCreditsPick, post]);

  // Nudge the shim until it answers (it may have announced before we listened).
  useEffect(() => {
    if (ready) return;
    setSlow(false);
    const iv = setInterval(() => post({ kind: 'ping' }), 1000);
    const to = setTimeout(() => setSlow(true), 25000);
    return () => { clearInterval(iv); clearTimeout(to); };
  }, [ready, nonce, post]);
  useEffect(() => {
    setCover(true);
    const to = setTimeout(() => setCover(false), 8000); // a big game: show it, the bar keeps telling
    return () => clearTimeout(to);
  }, [nonce]);

  const reload = useCallback(() => { setReady(null); sent.current = {}; sentImages.current = {}; setNonce((n) => n + 1); }, []);
  useImperativeHandle(ref, () => ({
    highlight: (unit: Unit) => {
      const k = unit.keys[0];
      post({ kind: 'highlight', key: Array.isArray(k) ? k[0] : k });
    },
    reload,
  }), [post, reload]);

  return (
    <Box sx={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {ready && ready.missing > 0 && (
        <Alert severity="warning" sx={{ borderRadius: 0, py: 0 }}>
          {t(`${ready.missing} text places were not found in the running game (different game version?).`,
            `실행 중인 게임에서 ${ready.missing}개 위치를 찾지 못했습니다 (게임 버전이 다를 수 있음).`)}
        </Alert>
      )}
      <Box sx={{ position: 'relative', flex: 1, minHeight: 0 }}>
        <iframe
          key={nonce}
          ref={frame}
          src={src}
          title="game"
          onLoad={() => post({ kind: 'ping' })}
          style={{ border: 0, width: '100%', height: '100%', display: 'block', background: '#111' }}
          allow="autoplay; fullscreen"
        />
        {!ready && !slow && cover && (
          <Box sx={{ position: 'absolute', inset: 0, zIndex: 1, display: 'grid', placeItems: 'center', bgcolor: '#121212' }}>
            <Stack spacing={1.5} alignItems="center" sx={{ px: 2, textAlign: 'center' }}>
              <CircularProgress />
              <Typography variant="body2" color="text.secondary">{t('Loading translation into the game…', '게임에 번역을 불러오는 중…')}</Typography>
            </Stack>
          </Box>
        )}
        {!ready && !slow && !cover && <LinearProgress sx={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1, height: 3 }} />}
        {!ready && slow && (
          <Alert severity="warning" sx={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1, borderRadius: 0, py: 0 }}
            action={<Button color="inherit" size="small" onClick={reload} sx={{ textTransform: 'none' }}>{t('Retry', '다시 시도')}</Button>}>
            {t('The game does not answer: translation cannot be shown (not an ICC game?).', '게임이 응답하지 않습니다. 번역을 표시할 수 없습니다 (ICC 게임이 아닌가요?).')}
          </Alert>
        )}
      </Box>
    </Box>
  );
});

export default GameFrame;
