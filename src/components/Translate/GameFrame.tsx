// ICC game in an iframe with the translation shim (tr_shim.js, injected by hosting for ?__tr=1)
// and the cheat companion (cheat_shim.js, ?__cheat=1; no cheat host here, so it unlocks standalone).
// The desk sends field texts (key → full text) and toggles; the shim reports readiness, picks and
// the fields that scrolled into view.

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Alert, Box, CircularProgress, Typography } from '@mui/material';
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
  // accepted picture decisions: container → data/https URL, '' = no picture
  images: Record<string, string>;
}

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
  { playUrl, units, current, version, mode, picking, onPick, onSeen, images }, ref,
) {
  const t = useT();
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState<{ engine: string; missing: number } | null>(null);
  const [nonce, setNonce] = useState(0);
  const [slow, setSlow] = useState(false);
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
  }, [keymap, mode, picking, images, post]);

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
        pushAll();
      } else if (d.kind === 'pick') onPick(d.keys || [], d.text || '', typeof d.img === 'string' ? d.img : '');
      else if (d.kind === 'seen') onSeen(d.keys || []);
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [origin, units, pushAll, onPick, onSeen, post]);

  // Nudge the shim until it answers (it may have announced before we listened).
  useEffect(() => {
    if (ready) return;
    setSlow(false);
    const iv = setInterval(() => post({ kind: 'ping' }), 1000);
    const to = setTimeout(() => setSlow(true), 25000);
    return () => { clearInterval(iv); clearTimeout(to); };
  }, [ready, nonce, post]);

  useImperativeHandle(ref, () => ({
    highlight: (unit: Unit) => {
      const k = unit.keys[0];
      post({ kind: 'highlight', key: Array.isArray(k) ? k[0] : k });
    },
    reload: () => { setReady(null); sent.current = {}; sentImages.current = {}; setNonce((n) => n + 1); },
  }), [post]);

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
        {!ready && (
          <Box sx={{ position: 'absolute', top: 8, right: 8, display: 'flex', alignItems: 'center', gap: 1, bgcolor: 'background.paper', px: 1, py: 0.5, borderRadius: 1, opacity: 0.9 }}>
            <CircularProgress size={14} />
            <Typography variant="caption">
              {slow ? t('The game does not answer: translation cannot be shown (not an ICC game?).', '게임이 응답하지 않습니다. 번역을 표시할 수 없습니다 (ICC 게임이 아닌가요?).')
                : t('Loading translation into the game…', '게임에 번역을 불러오는 중…')}
            </Typography>
          </Box>
        )}
      </Box>
    </Box>
  );
});

export default GameFrame;
