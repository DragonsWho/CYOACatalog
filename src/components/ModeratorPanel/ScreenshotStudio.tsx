// Public creator screenshot tool; the moderator entry point shares the same capture implementation.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Container, GlobalStyles, Paper, Stack, TextField, Typography,
} from '@mui/material';
import PhotoCameraIcon from '@mui/icons-material/PhotoCamera';
import RefreshIcon from '@mui/icons-material/Refresh';
import FitScreenIcon from '@mui/icons-material/FitScreen';
import DownloadIcon from '@mui/icons-material/Download';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import { COVER_HANDOFF_CHANNEL, CoverHandoffMessage } from '../ModTools/coverHandoff';

// A small gutter carries synchronization marks outside the exported image.
const GUTTER = 64;
const SOURCE_W = 1920;
const SOURCE_H = 2560;
const OUTPUT_W = 960;
const OUTPUT_H = 1280;
const PLACEHOLDER_W = 100;
const PLACEHOLDER_H = 133;
const URL_STORAGE_KEY = 'cyoa-screenshot-studio-url';
// Namespaced class (can't collide with other capture-mode classes); freezes page scroll while the
// fixed capture surface is active.
const CAPTURE_CLASS = 'ss-capture-mode';

// A same-origin iframe with scripts could access the catalog session. Games belong on hosting domains.
function gameUrl(raw: string): string {
  const url = new URL(raw);
  if (!['https:', 'http:'].includes(url.protocol) || url.origin === window.location.origin || url.username || url.password) {
    throw new Error('Use a game hosted on a separate http(s) origin.');
  }
  return url.href;
}

function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function waitForVideoReady(video: HTMLVideoElement): Promise<void> {
  if (video.readyState >= 2 && video.videoWidth > 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for the tab video stream.')), 5000);
    video.addEventListener('loadedmetadata', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

function waitForFreshVideoFrame(video: HTMLVideoElement): Promise<void> {
  if ('requestVideoFrameCallback' in HTMLVideoElement.prototype) {
    return Promise.race([
      new Promise<void>((resolve) => {
        (video as unknown as { requestVideoFrameCallback: (cb: () => void) => void })
          .requestVideoFrameCallback(() => resolve());
      }),
      wait(250),
    ]);
  }
  return wait(140);
}

// Tiles overlap slightly to avoid hairline seams from subpixel rounding.
function makeStops(total: number, viewport: number, overlap = 64): number[] {
  if (viewport >= total) return [0];
  const maxStart = total - viewport;
  const step = Math.max(1, viewport - overlap);
  const stops: number[] = [];
  for (let p = 0; p < maxStart; p += step) {
    stops.push(Math.min(p, maxStart));
  }
  stops.push(maxStart);
  return [...new Set(stops.map((v) => Math.round(v)))];
}

function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/webp', quality = 0.8): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error(`Could not create a ${type} blob.`));
    }, type, quality);
  });
}

function makePlaceholder(canvas: HTMLCanvasElement): string {
  const tiny = document.createElement('canvas');
  tiny.width = PLACEHOLDER_W;
  tiny.height = PLACEHOLDER_H;
  const ctx = tiny.getContext('2d', { alpha: false })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, PLACEHOLDER_W, PLACEHOLDER_H);
  return tiny.toDataURL('image/webp', 0.4);
}

interface CaptureResult {
  blob: Blob;
  placeholder: string;
  captureWidth: number;
  captureHeight: number;
  tiles: number;
}

export default function ScreenshotStudio({ embedded = false, moderator = false, initialUrl = '', onUseCover }: {
  embedded?: boolean; moderator?: boolean; initialUrl?: string; onUseCover?: (file: File) => void;
}) {
  const [urlValue, setUrlValue] = useState(initialUrl);
  const [iframeSrc, setIframeSrc] = useState('');
  const [status, setStatus] = useState('preview');
  const [capturing, setCapturing] = useState(false);
  const [captureModeOn, setCaptureModeOn] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<CaptureResult | null>(null);
  const [resultUrl, setResultUrl] = useState('');
  const [copyLabel, setCopyLabel] = useState('Copy 100×133 base64 placeholder');

  const resultRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (result) resultRef.current?.scrollIntoView({ block: 'center' });
  }, [result]);
  const gameFrameRef = useRef<HTMLIFrameElement>(null);
  const frameZoomRef = useRef<HTMLDivElement>(null);
  const frameScaleBoxRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const markerRef = useRef<HTMLDivElement>(null);
  const captureVideoRef = useRef<HTMLVideoElement>(null);
  const previewScaleRef = useRef(0.3);
  const captureModeRef = useRef(false);

  const streamRef = useRef<MediaStream | null>(null);
  const mounted = useRef(true);
  const titleRef = useRef('');
  const [handoff, setHandoff] = useState('');
  const [handoffSent, setHandoffSent] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = initialUrl || (!onUseCover && params.get('url'));
    if (moderator) setHandoff(params.get('handoff') || '');
    if (fromQuery) {
      setUrlValue(fromQuery);
      try {
        setIframeSrc(gameUrl(fromQuery));
      } catch { setError('Enter an http:// or https:// game link on a separate hosting domain.'); }
      return;
    }
    try {
      const saved = !onUseCover && localStorage.getItem(URL_STORAGE_KEY);
      if (saved) setUrlValue(saved);
    } catch { /* storage blocked */ }
  }, []);

  const setScale = useCallback((scale: number) => {
    const clamped = Math.max(0.05, Math.min(scale, 1));
    previewScaleRef.current = clamped;
    if (frameZoomRef.current) frameZoomRef.current.style.transform = `scale(${clamped})`;
    if (frameScaleBoxRef.current) {
      frameScaleBoxRef.current.style.width = `${SOURCE_W * clamped}px`;
      frameScaleBoxRef.current.style.height = `${SOURCE_H * clamped}px`;
    }
    setStatus(`preview ${(clamped * 100).toFixed(0)}% · game viewport ${SOURCE_W}×${SOURCE_H}`);
  }, []);

  const fitPreview = useCallback(() => {
    const toolbarH = toolbarRef.current?.getBoundingClientRect().height ?? 0;
    const maxW = Math.max(120, (toolbarRef.current?.clientWidth || window.innerWidth) - 48);
    const maxH = Math.max(280, window.innerHeight - toolbarH - 48);
    const scale = Math.min(maxW / SOURCE_W, maxH / SOURCE_H, 1);
    setScale(scale);
    frameScaleBoxRef.current?.parentElement?.scrollTo(0, 0);
  }, [setScale]);

  useEffect(() => {
    fitPreview();
    const onResize = () => {
      // Ref, not captureModeOn from the first render: the previous port captured `false` forever,
      // so any resize during sharing called fitPreview() mid-capture and scaled the iframe back
      // down.
      if (!captureModeRef.current) fitPreview();
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [fitPreview]);

  const loadUrl = useCallback(() => {
    const raw = urlValue.trim();
    if (capturing || !raw) return;
    let parsed: URL;
    try {
      parsed = new URL(gameUrl(raw));
    } catch {
      setError('Enter an http:// or https:// game link on a separate hosting domain.');
      return;
    }
    setResult(null);
    setResultUrl('');
    setIframeSrc(parsed.href);
    setError('');
    try { localStorage.setItem(URL_STORAGE_KEY, parsed.href); } catch { /* storage blocked */ }
  }, [urlValue, capturing]);

  const reloadIframe = useCallback(() => {
    if (gameFrameRef.current?.src) {
      // eslint-disable-next-line no-self-assign
      gameFrameRef.current.src = gameFrameRef.current.src;
    }
  }, []);

  const applyCaptureMode = useCallback((enabled: boolean) => {
    captureModeRef.current = enabled;
    document.documentElement.classList.toggle(CAPTURE_CLASS, enabled);
    document.body.classList.toggle(CAPTURE_CLASS, enabled);
    setCaptureModeOn(enabled);

    const scaleBox = frameScaleBoxRef.current;
    const zoom = frameZoomRef.current;

    if (enabled) {
      // Capture must not depend on catalog page layout: the first port kept the 1920×2560 frame in
      // a centered flex container and the site's wrappers clipped large parts. Pin the EXISTING
      // iframe to the viewport (preserving game state) and move it tile by tile ourselves.
      if (zoom) zoom.style.transform = 'none';
      if (scaleBox) {
        scaleBox.style.position = 'fixed';
        scaleBox.style.left = '0';
        scaleBox.style.top = '0';
        scaleBox.style.width = `${SOURCE_W}px`;
        scaleBox.style.height = `${SOURCE_H}px`;
        scaleBox.style.margin = '0';
        scaleBox.style.padding = '0';
        scaleBox.style.zIndex = '2147483646';
        scaleBox.style.transform = 'translate3d(0, 0, 0)';
      }
    } else {
      if (scaleBox) {
        scaleBox.style.position = '';
        scaleBox.style.left = '';
        scaleBox.style.top = '';
        scaleBox.style.margin = '';
        scaleBox.style.padding = '';
        scaleBox.style.zIndex = '';
        scaleBox.style.transform = '';
      }
      setScale(previewScaleRef.current);
    }
  }, [setScale]);

  const captureIframeTiled = useCallback(async (): Promise<CaptureResult> => {
    const gameFrame = gameFrameRef.current;
    const captureVideo = captureVideoRef.current;
    if (!gameFrame || !captureVideo) throw new Error('Capture surface is not ready yet.');
    if (!gameFrame.getAttribute('src')) {
      throw new Error('Load the game into the iframe first.');
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error('This browser does not support the Screen Capture API. Try Chrome/Chromium/Edge.');
    }

    // Must run directly from the user click or the browser rejects capture.
    const media = navigator.mediaDevices as MediaDevices & { setCaptureHandleConfig?: (config: { handle: string; permittedOrigins: string[] }) => void };
    const handle = media.setCaptureHandleConfig ? crypto.randomUUID() : '';
    media.setCaptureHandleConfig?.({ handle, permittedOrigins: [window.location.origin] });
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 30, max: 30 },
          displaySurface: 'browser',
        },
        audio: false,
        preferCurrentTab: true,
        selfBrowserSurface: 'include',
        surfaceSwitching: 'exclude',
      } as MediaStreamConstraints);
    } finally {
      // Clear the handle after cancellation too. The track check below needs it on success.
      if (!mounted.current || !stream) media.setCaptureHandleConfig?.({ handle: '', permittedOrigins: [] });
    }

    streamRef.current = stream;
    if (!mounted.current) { stream.getTracks().forEach((t) => t.stop()); throw new Error('Capture cancelled.'); }
    const track = stream.getVideoTracks()[0];
    if (!track) {
      media.setCaptureHandleConfig?.({ handle: '', permittedOrigins: [] });
      stream.getTracks().forEach(t=>t.stop());
      streamRef.current = null;
      throw new Error('The shared tab has no video track.');
    }
    const settings = track.getSettings ? track.getSettings() : {} as MediaTrackSettings;

    const oldTitle = document.title;
    titleRef.current = oldTitle;
    try {
      const capturedHandle = (track as MediaStreamTrack & { getCaptureHandle?: () => { handle?: string } | null }).getCaptureHandle?.();
      if (handle && capturedHandle?.handle !== handle) {
        throw new Error('Share this tab, not the game tab or another browser tab.');
      }
      if (settings.displaySurface && settings.displaySurface !== 'browser') {
        throw new Error('You picked something other than "Tab". For accurate cropping, share this browser tab specifically.');
      }

      captureVideo.srcObject = stream;
      await Promise.race([captureVideo.play(), wait(8000).then(() => { throw new Error('Tab capture timed out. Try again in Chrome or Edge.'); })]);
      await waitForVideoReady(captureVideo);
      await waitForFreshVideoFrame(captureVideo);

      applyCaptureMode(true);
      await nextPaint();
      await wait(160);

      const stitched = document.createElement('canvas');
      stitched.width = SOURCE_W;
      stitched.height = SOURCE_H;
      const ctx = stitched.getContext('2d', { alpha: false, willReadFrequently: true })!;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, SOURCE_W, SOURCE_H);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      // Move the capture target itself instead of scrolling the page: independent of parent
      // max-width/overflow/flex rules.
      const viewportW = window.innerWidth;
      const viewportH = window.innerHeight;
      if (viewportW < 320 || viewportH < 240) throw new Error('Enlarge the browser window before capturing.');
      // Chrome may crop a strip for the sharing controls. Preserve the uniform pixel scale
      // instead of stretching a cropped stream back to the original window height.
      const scale = Math.max(captureVideo.videoWidth / viewportW, captureVideo.videoHeight / viewportH);
      const frameW = Math.round(captureVideo.videoWidth / scale);
      const frameH = Math.round(captureVideo.videoHeight / scale);
      if (frameW < 300 || frameH < 220) throw new Error('Enlarge the window and share this tab again.');
      const tileW = Math.min(SOURCE_W, frameW - 2 * GUTTER);
      const tileH = Math.min(SOURCE_H, frameH - 2 * GUTTER);
      const xs = makeStops(SOURCE_W, tileW, 80);
      const ys = makeStops(SOURCE_H, tileH, 80);
      const totalTiles = xs.length * ys.length;
      let tileNo = 0;
      const scaleBox = frameScaleBoxRef.current;
      const marker = markerRef.current;
      if (!scaleBox || !marker) throw new Error('Capture frame is not ready.');

      // Read a complete frame before cropping. A live video texture can change between draws.
      const frame = document.createElement('canvas');
      frame.width = frameW;
      frame.height = frameH;
      marker.style.width = frameW + 'px';
      marker.style.height = frameH + 'px';
      const pixels = frame.getContext('2d', { alpha: false, willReadFrequently: true })!;
      for (const y of ys) {
        for (const x of xs) {
          tileNo++;
          document.title = `Capturing ${tileNo}/${totalTiles}`;
          scaleBox.style.transform = `translate3d(${GUTTER - x}px, ${GUTTER - y}px, 0)`;
          // Alternate colors so a delayed frame from the previous position cannot pass.
          const green = tileNo % 2 === 0;
          marker.style.color = green ? '#00ff00' : '#ff00ff';
          // A tab stream may include a narrow black border. Measure the two marker
          // centers in the actual video frame instead of assuming CSS pixels fill it.
          const locate = (left: number, top: number) => {
            const side = 56;
            const data = pixels.getImageData(left, top, side, side).data;
            let count = 0, sumX = 0, sumY = 0;
            for (let i = 0; i < side * side; i++) {
              const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
              if (green ? g > 180 && r < 80 && b < 80 : r > 180 && b > 180 && g < 80) {
                count++;
                sumX += i % side;
                sumY += Math.floor(i / side);
              }
            }
            if (count < 200 || count > 600) return null;
            return { x: left + sumX / count + 0.5, y: top + sumY / count + 0.5 };
          };
          await nextPaint();
          await wait(140);
          const deadline = performance.now() + 2500;
          while (true) {
            await waitForFreshVideoFrame(captureVideo);
            if (!mounted.current || stream.getVideoTracks()[0]?.readyState !== 'live' || document.hidden ||
                window.innerWidth !== viewportW || window.innerHeight !== viewportH) {
              throw new Error('Keep this tab visible and the window size fixed during capture.');
            }
            const rect = gameFrame.getBoundingClientRect();
            if (Math.abs(rect.left + x - GUTTER) > 1 || Math.abs(rect.top + y - GUTTER) > 1) {
              throw new Error('Capture area shifted. Reset browser zoom and try again.');
            }
            pixels.drawImage(captureVideo, 0, 0, frameW, frameH);
            const origin = locate(0, 0);
            const corner = locate(frameW - 56, frameH - 56);
            if (origin && corner) {
              const sx = (corner.x - origin.x) / (frameW - 32);
              const sy = (corner.y - origin.y) / (frameH - 32);
              if (Math.abs(sx - sy) < 0.01 && Math.abs(sx - 1) < 0.05) {
                ctx.drawImage(frame, origin.x + (GUTTER - 12) * sx, origin.y + (GUTTER - 12) * sy,
                  tileW * sx, tileH * sy, x, y, tileW, tileH);
                break;
              }
            }
            if (performance.now() > deadline) {
              throw new Error('Could not verify the whole frame. Share this tab at 100% browser zoom and try again.');
            }
          }
        }
      }

      const output = document.createElement('canvas');
      output.width = OUTPUT_W;
      output.height = OUTPUT_H;
      const outCtx = output.getContext('2d', { alpha: false })!;
      outCtx.fillStyle = '#000';
      outCtx.fillRect(0, 0, OUTPUT_W, OUTPUT_H);
      outCtx.imageSmoothingEnabled = true;
      outCtx.imageSmoothingQuality = 'high';
      outCtx.drawImage(stitched, 0, 0, SOURCE_W, SOURCE_H, 0, 0, OUTPUT_W, OUTPUT_H);

      const blob = await canvasToBlob(output, 'image/webp', 0.8);
      const placeholder = makePlaceholder(output);

      return {
        blob,
        placeholder,
        captureWidth: captureVideo.videoWidth,
        captureHeight: captureVideo.videoHeight,
        tiles: totalTiles,
      };
    } finally {
      stream.getTracks().forEach((t) => t.stop());
      if (mounted.current) {
        document.title = oldTitle;
        applyCaptureMode(false);
      }
      titleRef.current = '';
      media.setCaptureHandleConfig?.({ handle: '', permittedOrigins: [] });
      captureVideo.srcObject = null;
      streamRef.current = null;
    }
  }, [applyCaptureMode]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      document.documentElement.classList.remove(CAPTURE_CLASS);
      document.body.classList.remove(CAPTURE_CLASS);
      if (titleRef.current) document.title = titleRef.current;
    };
  }, []);

  useEffect(() => () => { if (resultUrl) URL.revokeObjectURL(resultUrl); }, [resultUrl]);

  const handleCapture = useCallback(async () => {
    setCapturing(true);
    setError('');
    try {
      const captured = await captureIframeTiled();
      if (!mounted.current) return;
      setHandoffSent(false);
      setResult(captured);
      setResultUrl(URL.createObjectURL(captured.blob));
    } catch (e) {
      if (mounted.current) setError(e instanceof DOMException && e.name === 'NotAllowedError' ? 'Screen sharing was cancelled. Choose this tab when you try again.' : e instanceof Error ? e.message : String(e));
    } finally {
      if (mounted.current) { setCapturing(false); fitPreview(); }
    }
  }, [captureIframeTiled, fitPreview]);

  const handleDownload = useCallback(() => {
    if (!result) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(result.blob);
    a.download = `cyoa-screenshot-${Date.now()}.webp`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  }, [result]);

  const handleSendToModTools = useCallback(() => {
    if (!result || !handoff) return;
    const ch = new BroadcastChannel(COVER_HANDOFF_CHANNEL);
    const msg: CoverHandoffMessage = { handoff, blob: result.blob, placeholder: result.placeholder };
    ch.postMessage(msg);
    ch.close();
    setHandoffSent(true);
  }, [result, handoff]);

  const handleCopyPlaceholder = useCallback(async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.placeholder);
      setCopyLabel('Copied');
      setTimeout(() => setCopyLabel('Copy 100×133 base64 placeholder'), 1200);
    } catch {
      window.prompt('Copy manually:', result.placeholder);
    }
  }, [result]);

  return (
    <Box sx={{ minWidth: 0 }}>
      <GlobalStyles
        styles={{
          [`html.${CAPTURE_CLASS}, body.${CAPTURE_CLASS}`]: {
            background: '#000',
            overflow: 'hidden',
            scrollbarWidth: 'none',
            overscrollBehavior: 'none',
          },
          [`html.${CAPTURE_CLASS}::-webkit-scrollbar, body.${CAPTURE_CLASS}::-webkit-scrollbar`]: {
            display: 'none',
            width: 0,
            height: 0,
          },
        }}
      />

      <Box
        aria-hidden
        sx={{
          display: captureModeOn ? 'block' : 'none',
          position: 'fixed',
          inset: 0,
          zIndex: 2147483645,
          bgcolor: '#000',
          pointerEvents: 'none',
        }}
      />

      {captureModeOn && (
        <Box
          ref={markerRef}
          aria-hidden
          sx={{
            position: 'fixed',
            inset: 0,
            zIndex: 2147483647,
            pointerEvents: 'none',
            boxShadow: `inset 0 0 0 ${GUTTER - 4}px black`,
            '&::before, &::after': {
              content: '""',
              position: 'absolute',
              bgcolor: 'currentColor',
              width: 20,
              height: 20,
            },
            '&::before': { left: 2, top: 2 },
            '&::after': { right: 10, bottom: 10 },
          }}
        />
      )}

      <Box
        ref={toolbarRef}
        sx={{
          display: captureModeOn ? 'none' : 'grid',
          gap: 1.25,
          position: 'relative',
          top: 0,
          zIndex: 100,
          bgcolor: '#1b1b1d',
          borderRadius: 2.5,
          border: '1px solid #343437',
          '& .MuiButton-root': { textTransform: 'none' },
          p: { xs: 2, sm: 3 },
        }}
      >
        <Container maxWidth="lg" disableGutters>
          {!embedded && (
            <Typography variant="h6" mb={2}>
              Game screenshot
            </Typography>
          )}
          {!iframeSrc && (
            <Stack direction="row" gap={2.5} mb={3} alignItems="center">
              <Box
                sx={{
                  width: 84,
                  aspectRatio: '3/4',
                  borderRadius: 2,
                  bgcolor: '#382026',
                  color: '#ff8e95',
                  display: { xs: 'none', sm: 'grid' },
                  placeItems: 'center',
                  flexShrink: 0,
                }}
              >
                <PhotoCameraIcon sx={{ fontSize: 34 }} />
              </Box>
              <Box>
                <Typography variant="h6" mb={0.5}>
                  Make a portrait cover
                </Typography>
                <Typography color="text.secondary" variant="body2">
                  Load a playable link, then scroll inside the game to frame the artwork. Choose Capture and share{' '}
                  <strong>This Tab</strong> in desktop Chrome or Edge.
                </Typography>
                <Typography variant="body2" mt={1} color="#ffafb2">
                  3:4 · 960 × 1280 WebP · Created on this device
                </Typography>
              </Box>
            </Stack>
          )}

          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center" sx={{ mb: 1.25 }}>
            <TextField
              size="small"
              label="Playable game link"
              type="url"
              placeholder="https://your-mini-host.example/game/"
              spellCheck={false}
              value={urlValue}
              onChange={(e) => {
                setUrlValue(e.target.value);
                setError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') loadUrl();
              }}
              disabled={capturing}
              sx={{ flex: '1 1 280px', minWidth: 0 }}
            />
            <Button
              variant={iframeSrc ? 'outlined' : 'contained'}
              disabled={capturing || !urlValue.trim()}
              onClick={loadUrl}
            >
              Load
            </Button>
            {iframeSrc && (
              <>
                <Button variant="outlined" disabled={capturing} startIcon={<RefreshIcon />} onClick={reloadIframe}>
                  Reload game
                </Button>
                <Button variant="outlined" disabled={capturing} startIcon={<FitScreenIcon />} onClick={fitPreview}>
                  Fit
                </Button>
                <Button variant="outlined" disabled={capturing} onClick={() => setScale(1)}>
                  100%
                </Button>
                <Button
                  variant="contained"
                  color="primary"
                  startIcon={<PhotoCameraIcon />}
                  disabled={capturing || !iframeSrc || !navigator.mediaDevices?.getDisplayMedia}
                  onClick={handleCapture}
                >
                  {capturing ? 'Capturing…' : 'Capture 3:4'}
                </Button>
              </>
            )}
          </Stack>

          {!navigator.mediaDevices?.getDisplayMedia && (
            <Alert severity="info" sx={{ mb: 1 }}>
              Screen capture needs desktop Chrome or Edge over HTTPS (or localhost). You can still upload an
              existing cover in the card form.
            </Alert>
          )}
          {error && (
            <Alert severity="error" sx={{ mb: 1.25 }} onClose={() => setError('')}>
              {error}
            </Alert>
          )}

          <Typography variant="body2" color="text.secondary">
            {iframeSrc ? (
              <>
                Wait for the artwork, then capture <strong>This Tab</strong>. Keep it visible until the cover
                appears.
              </>
            ) : (
              'If the site blocks embedding, you can upload an existing cover in the card form.'
            )}
          </Typography>
        </Container>
      </Box>

      <Box
        sx={{
          overflow: captureModeOn ? 'visible' : 'auto',
          maxHeight: captureModeOn ? undefined : '80vh',
          p: captureModeOn ? 0 : 3,
          display: !iframeSrc ? 'none' : captureModeOn ? 'block' : 'flex',
          justifyContent: captureModeOn ? 'initial' : 'safe center',
          alignItems: 'flex-start',
        }}
      >
        <Box ref={frameScaleBoxRef} sx={{ position: 'relative', flex: '0 0 auto', overflow: 'hidden' }}>
          <Box
            ref={frameZoomRef}
            sx={{
              width: `${SOURCE_W}px`,
              height: `${SOURCE_H}px`,
              transformOrigin: 'top left',
              position: 'relative',
            }}
          >
            <Box
              sx={{
                width: `${SOURCE_W}px`,
                height: `${SOURCE_H}px`,
                bgcolor: '#000',
                overflow: 'hidden',
                borderRadius: 0,
                boxShadow: captureModeOn ? 'none' : '0 20px 80px rgba(0,0,0,.45)',
              }}
            >
              <iframe
                ref={gameFrameRef}
                title="Game preview"
                src={iframeSrc || undefined}
                sandbox="allow-scripts allow-same-origin allow-pointer-lock"
                allow="fullscreen"
                referrerPolicy="no-referrer"
                style={{
                  display: 'block',
                  width: SOURCE_W,
                  height: SOURCE_H,
                  border: 0,
                  background: '#000',
                }}
              />
            </Box>
          </Box>
        </Box>
      </Box>

      {result && !captureModeOn && (
        <Container ref={resultRef} maxWidth="lg" sx={{ py: 2.5 }}>
          <Paper
            elevation={3}
            sx={{
              p: 2.5,
              display: 'grid',
              gap: 2,
              gridTemplateColumns: { xs: '1fr', sm: 'minmax(240px, 420px) 1fr' },
              bgcolor: '#0b0b0b',
            }}
          >
            <Box
              component="img"
              src={resultUrl}
              alt="Screenshot preview"
              sx={{
                width: '100%',
                aspectRatio: '3 / 4',
                objectFit: 'cover',
                borderRadius: 1.5,
                border: '1px solid rgba(255,255,255,0.12)',
                bgcolor: '#000',
              }}
            />
            <Stack spacing={1.25} alignItems="flex-start">
              <Typography variant="h6" sx={{ m: 0 }}>
                Done
              </Typography>
              <Typography variant="caption" sx={{ color: '#999' }}>
                Tab source: {result.captureWidth}×{result.captureHeight}; tiles: {result.tiles}; output: {OUTPUT_W}×
                {OUTPUT_H} WebP, {(result.blob.size / 1024).toFixed(1)} KiB.
              </Typography>
              {onUseCover && (
                <Button
                  variant="contained"
                  onClick={() => onUseCover(new File([result.blob], 'game-cover.webp', { type: result.blob.type }))}
                >
                  Use as card cover
                </Button>
              )}
              {handoff && (
                <Button variant="contained" color="warning" onClick={handleSendToModTools}>
                  {handoffSent ? 'Sent — switch back to the card tab' : 'Use as cover'}
                </Button>
              )}
              <Button
                variant={handoff ? 'outlined' : 'contained'}
                color="success"
                startIcon={<DownloadIcon />}
                onClick={handleDownload}
              >
                Download WebP
              </Button>
              {moderator && (
                <Button variant="outlined" startIcon={<ContentCopyIcon />} onClick={handleCopyPlaceholder}>
                  {copyLabel}
                </Button>
              )}
              <Typography variant="caption" sx={{ color: '#777' }}>
                Your screenshot stays on this device until you use it in a catalog card.
              </Typography>
            </Stack>
          </Paper>
        </Container>
      )}

      {iframeSrc && !captureModeOn && (
        <Box
          sx={{
            position: 'fixed',
            right: 14,
            bottom: 14,
            zIndex: 200,
            px: 1.25,
            py: 1,
            borderRadius: 1.5,
            bgcolor: 'rgba(11,11,11,0.95)',
            border: '1px solid rgba(255,255,255,0.12)',
            color: '#999',
            fontSize: 12,
            pointerEvents: 'none',
          }}
        >
          {status}
        </Box>
      )}

      <video
        ref={captureVideoRef}
        muted
        playsInline
        style={{
          position: 'fixed',
          width: 1,
          height: 1,
          left: -20,
          top: -20,
          opacity: 0,
          pointerEvents: 'none',
        }}
      />
    </Box>
  );
}