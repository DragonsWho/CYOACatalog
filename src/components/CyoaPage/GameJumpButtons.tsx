// Two buttons of the game page's icon row (GameAdditionalInfo: like, similar, flag…): jump to the comments without
// scrolling through the game (a long static game kept loading pages all the way down), and bring the calculator
// back once the player hid it (its ⚙ → Hide – this button is the way back, so it shows only then).

import { Box, Button, IconButton, Tooltip } from '@mui/material';
import ChatBubbleOutline from '@mui/icons-material/ChatBubbleOutline';
import CalculateOutlined from '@mui/icons-material/CalculateOutlined';

const hover = { backgroundColor: 'rgba(255,255,255,0.08)' };

export function CommentsButton({ count, onClick }: { count?: number | null; onClick: () => void }) {
  const tip = count ? `Go to the comments (${count})` : 'Go to the comments';
  return (
    <Tooltip title={tip} arrow describeChild>
      <Button data-lab="pageBar" onClick={onClick} aria-label={tip} sx={{
        minWidth: 36, height: 36, px: count ? 0.75 : 0, borderRadius: 18, gap: 0.6, color: 'primary.light', textTransform: 'none', '&:hover': hover,
      }}>
        <ChatBubbleOutline sx={{ fontSize: 20 }} />
        {!!count && <Box component="span" sx={{ color: 'white', fontWeight: 700, fontSize: '0.875rem', lineHeight: 1 }}>{count}</Box>}
      </Button>
    </Tooltip>
  );
}

export function ShowCalcButton({ onClick }: { onClick: () => void }) {
  return (
    <Tooltip title="Show the calculator" arrow describeChild>
      <IconButton data-lab="pageBar" onClick={onClick} size="small" aria-label="Show the calculator" sx={{ width: 36, height: 36, color: 'primary.light', '&:hover': hover }}>
        <CalculateOutlined sx={{ fontSize: 21 }} />
      </IconButton>
    </Tooltip>
  );
}

// To the comments at once: an instant jump (a smooth one would pass every page and load them), `block: start`
// under the sticky header (the target's scroll-margin-top). Then the target is held there for a few seconds while
// things above it settle (a page that was already loading grows from its placeholder to its real height, the
// thread itself mounts) – until the reader scrolls, taps or presses a key.
export function jumpTo(el: HTMLElement | null, holdMs = 4000) {
  if (!el) return;
  el.scrollIntoView({ behavior: 'instant' as ScrollBehavior, block: 'start' });
  if (typeof ResizeObserver === 'undefined' || !holdMs) return;
  let top = el.getBoundingClientRect().top;
  const ro = new ResizeObserver(() => {
    const now = el.getBoundingClientRect().top;
    if (Math.abs(now - top) > 1) window.scrollBy({ top: now - top, behavior: 'instant' as ScrollBehavior });
    top = el.getBoundingClientRect().top;
  });
  const stop = () => {
    ro.disconnect();
    window.clearTimeout(timer);
    for (const ev of ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const) window.removeEventListener(ev, stop, true);
  };
  const timer = window.setTimeout(stop, holdMs);
  for (const ev of ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const) window.addEventListener(ev, stop, { capture: true, passive: true });
  // the page's own container, not <body>: the site's body is as tall as the screen and never resizes
  ro.observe(el.parentElement ?? document.body);
}
