// Full-screen chat image (click preview opens, click/Esc closes). Previews used to be links to a
// new tab — on phones that left chat and lost the feed position. MUI Dialog, not a custom layer: it
// handles Esc, focus trap/return and scroll lock.

import { useEffect, useState } from 'react';
import { Box, Dialog, IconButton } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { ShoutMessage, localImageUrl, messageImageNames, messageImageUrl } from '../Shoutbox/shoutboxApi';

type Props = {
  m: ShoutMessage | null;
  // Starting image of a multi-image message; arrows / ←→ flip through the rest.
  index?: number;
  onClose: () => void;
};

const NAV_SX = {
  position: 'absolute', top: '50%', transform: 'translateY(-50%)',
  color: 'common.white', bgcolor: 'rgba(0,0,0,0.4)',
  '&:hover': { bgcolor: 'rgba(0,0,0,0.6)' },
} as const;

export default function ImageLightbox({ m, index = 0, onClose }: Props) {
  const names = m ? messageImageNames(m) : [];
  const count = names.length;
  const [i, setI] = useState(index);
  useEffect(() => setI(index), [m?.id, index]);
  const cur = count ? Math.min(Math.max(i, 0), count - 1) : 0;

  // The full image is much heavier; the thumbnail is already cached — show it stretched, full image
  // fades in over it.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(false), [m?.id, cur]);

  useEffect(() => {
    if (!m || count < 2) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') setI((v) => (v - 1 + count) % count);
      if (e.key === 'ArrowRight') setI((v) => (v + 1) % count);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [m, count]);

  // Gallery tiles use the 0x240 thumb, the single image 360x0 — reuse whichever is cached.
  const name = names[cur];
  const full = (m && (localImageUrl(m.id, cur) || messageImageUrl(m, undefined, name))) || undefined;
  const thumb = (m && messageImageUrl(m, count > 1 ? '0x240' : '360x0', name)) || undefined;
  const flip = (d: number) => (e: React.MouseEvent) => {
    e.stopPropagation();
    setI((v) => (v + d + count) % count);
  };

  return (
    <Dialog
      open={Boolean(m && full)}
      onClose={onClose}
      fullScreen
      slotProps={{
        paper: { sx: { bgcolor: 'transparent', boxShadow: 'none', position: 'relative', overflow: 'hidden' } },
        backdrop: { sx: { bgcolor: 'rgba(0,0,0,0.9)' } },
      }}
    >
      <Box
        onClick={onClose}
        sx={{
          position: 'absolute', inset: 0, p: { xs: 1, sm: 3 },
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          cursor: 'zoom-out',
        }}
      >
        {thumb && !ready && (
          <Box
            component="img"
            src={thumb}
            alt=""
            sx={{
              maxWidth: '100%', maxHeight: '100%', objectFit: 'contain',
              // Stretched thumbnail is a placeholder: blur honestly says "not it yet".
              filter: 'blur(8px)', transform: 'scale(1.02)',
            }}
          />
        )}
        <Box
          component="img"
          // Remount per image: a late onLoad of the previous one must not unveil the next.
          key={full}
          src={full}
          alt=""
          onLoad={() => setReady(true)}
          sx={{
            maxWidth: '100%', maxHeight: '100%', objectFit: 'contain',
            // Full image sits invisible over the placeholder until loaded: nothing jumps at the
            // swap.
            position: ready ? 'static' : 'absolute',
            opacity: ready ? 1 : 0,
            transition: 'opacity 120ms ease-out',
          }}
        />
      </Box>

      {/* Buttons over the image: clicks must not close the dialog. */}
      <IconButton
        onClick={onClose}
        aria-label="Close"
        sx={{ position: 'absolute', top: 8, right: 8, color: 'common.white', bgcolor: 'rgba(0,0,0,0.4)' }}
      >
        <CloseIcon />
      </IconButton>
      {count > 1 && (
        <>
          <IconButton onClick={flip(-1)} aria-label="Previous image" sx={{ ...NAV_SX, left: 8 }}>
            <ChevronLeftIcon />
          </IconButton>
          <IconButton onClick={flip(1)} aria-label="Next image" sx={{ ...NAV_SX, right: 8 }}>
            <ChevronRightIcon />
          </IconButton>
          <Box sx={{
            position: 'absolute', bottom: 12, left: '50%', transform: 'translateX(-50%)',
            color: 'common.white', bgcolor: 'rgba(0,0,0,0.4)', borderRadius: 2, px: 1, py: 0.25,
            fontSize: 13,
          }}
          >
            {cur + 1} / {count}
          </Box>
        </>
      )}
      {full && (
        <IconButton
          component="a"
          href={full}
          target="_blank"
          rel="noreferrer"
          aria-label="Open the original in a new tab"
          sx={{ position: 'absolute', top: 8, right: 56, color: 'common.white', bgcolor: 'rgba(0,0,0,0.4)' }}
        >
          <OpenInNewIcon />
        </IconButton>
      )}
    </Dialog>
  );
}
