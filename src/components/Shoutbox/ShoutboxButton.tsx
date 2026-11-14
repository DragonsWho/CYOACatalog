// Chat icon for the header: bubble + unread badge. Owns presence ("I'm here") and drawer state.
// Feature flag off → renders null (indistinguishable from nonexistent).
// This is the MOST widespread code on the site: it sits in every page header for every visitor,
// incl. those who never open chat. It starts the browser's single chat poller (Chat/unreadSync.ts:
// guests read the edge-cached pulse, signed-in users one personal sync per minute) and draws the
// badge from the single unread store (Chat/unread.ts) that every chat screen reads too.
// No permanent /api/realtime subscription here ON PURPOSE: every visitor on every tab used to hold
// its own SSE stream even with chat closed, which at scale caused a Cloudflare reconnect storm and
// 100% CPU on prod. Live SSE is held ONLY while chat is open (ChatView.tsx, gated on mount).

import { lazy, Suspense, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Badge, IconButton, Tooltip } from '@mui/material';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import { useLocation, useNavigate } from 'react-router-dom';
import { AuthContext } from '../../pocketbase/pocketbase';
import type { ChatJumpTarget } from '../Chat/ChatDrawer';
import { CHAT_THREADS_PATH, type CommunityRating } from '../Chat/communityApi';
import { useChatPrefs } from '../Chat/chatPrefs';
import { getUnread, subscribeUnread } from '../Chat/unread';
import { onChatEnabled, startUnreadSync } from '../Chat/unreadSync';

// Chat loads as a separate chunk ONLY when opened (it used to ship in the header chunk to everyone
// reading one game). Chat v1 lived here as a second import until v2; it's in
// `archive/site-frontend-shoutbox-v1/`.
const ChatDrawer = lazy(() => import('../Chat/ChatDrawer'));

// Full-page chat URL (`App.tsx`). While there, the chat screen pings, not the header. If chat
// moves, change here and in `pushChatURL` (push.go).
const CHAT_ROUTE = '/chat';

// Same prefix as the game route in App.tsx (`/game/:id`), for the "games_off" swipe mode (conflicts
// with game input: swipe CYOAs, CyoaCompanionDrawer).
// the game page, and its dev lab copy (/game-lab/<id>)
const GAME_ROUTE = /^\/game(-lab)?\//;

// Double click on the icon = full-page chat. Standard system threshold; the first click already
// opened quick chat, so single clicks have no delay.
const DBLCLICK_MS = 300;

// Right-to-left swipe opens quick chat from any page (v2). The very edge belongs to the system
// ("back"), so starts within 24px of the edge are ignored. Same threshold as the calculator on game
// pages (CyoaCompanionDrawer).
const SWIPE_EDGE = 24;
const SWIPE_MIN = 70;

const ENABLED_KEY = 'shoutbox_enabled';  // localStorage: feature flag cache (anti-jitter)

// Initial flag from cache so the icon sits in the row FROM THE FIRST FRAME instead of jumping in
// after the server responds. If the flag is turned off, the next pulse returns 404, the cache
// clears, the icon disappears.
function cachedEnabled(): boolean {
  try { return localStorage.getItem(ENABLED_KEY) === '1'; } catch { return false; }
}

interface ShoutboxButtonProps {
  rating?: CommunityRating;
  iconFontSize?: string;
  padding?: string;
}

export default function ShoutboxButton({ iconFontSize, padding, rating }: ShoutboxButtonProps) {
  const navigate = useNavigate();
  const location = useLocation();
  // On the full chat page the user reads exactly what the badge counts. Path from the router, not
  // window: gesture handlers live outside React and need an instant answer, while the counter must
  // RECOMPUTE on navigation.
  const onChatPage = location.pathname.startsWith(CHAT_ROUTE);
  // Chat view prefs (Chat Settings / profile): single click → page or drawer, and swipe mode.
  // Browser-level, same shelf as hideImages/freezeEmoji.
  const { swipeOpenMode, singleClickFullChat } = useChatPrefs();
  const [enabled, setEnabled] = useState(cachedEnabled);
  const [open, setOpen] = useState(false);
  const { signedIn, user } = useContext(AuthContext);
  const uid = signedIn ? user?.id ?? '' : '';
  const { badge } = useSyncExternalStore(subscribeUnread, getUnread);
  // "Someone wrote to YOU" (DM, reply, @) replaces the number.
  const hasDm = badge.personal;
  // Jump target from a "replied in chat" notification: message/channel id + click token (grows even
  // for a repeat click on the same notification, else ChatView sees no prop change).
  const [jumpTarget, setJumpTarget] = useState<ChatJumpTarget | null>(null);
  const jumpTokenRef = useRef(0);
  // Drawer mounted on first open and kept: closed it does nothing (effects gated on open);
  // unmounting broke the close animation and re-downloaded the chunk.
  const [everOpen, setEverOpen] = useState(false);
  const openRef = useRef(open);

  // The browser's single chat poller lives here: the header is on every page.
  useEffect(() => startUnreadSync(uid), [uid]);
  useEffect(() => onChatEnabled((on) => {
    try { localStorage.setItem(ENABLED_KEY, on ? '1' : '0'); } catch { }
    setEnabled(on);
  }), []);

  useEffect(() => {
    openRef.current = open;
    if (open) setEverOpen(true);
  }, [open]);

  // Navigated to the chat page with the drawer open (link inside chat, history forward) → close the
  // drawer, else /chat has two live ChatViews (see openChat).
  useEffect(() => {
    if (onChatPage) setOpen(false);
  }, [onChatPage]);

  useEffect(() => {
    const openChat = (e: Event) => {
      // On the chat page the drawer never opens: a SECOND live ChatView in one tab would mean two
      // SSE subscriptions, two presence pings per minute, two writers into one localStorage, a
      // doubled title counter. Click and swipe are muted there; the notification event is not — the
      // mounted chat takes the jump (ChatPage listens to the same event).
      if (window.location.pathname.startsWith(CHAT_ROUTE)) return;
      setOpen(true);
      const detail = (e as CustomEvent<{ messageId?: string; channelId?: string }>).detail;
      if (detail?.messageId) {
        jumpTokenRef.current += 1;
        setJumpTarget({
          messageId: detail.messageId,
          channelId: detail.channelId,
          token: jumpTokenRef.current,
        });
      }
    };
    window.addEventListener('shoutbox:open', openChat);
    return () => window.removeEventListener('shoutbox:open', openChat);
  }, []);

  // Waiting for a second click? The first click used to fire immediately and roll back if a second
  // came — but rolling back navigation to `/chat` is visible (the page mounts for a frame or two).
  // Honest debounce: every click waits the threshold, then exactly one action fires.
  const clickTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (clickTimerRef.current !== null) window.clearTimeout(clickTimerRef.current);
  }, []);

  const onIconClick = () => {
    // Chat already fills the page — nothing to open over it.
    if (window.location.pathname.startsWith(CHAT_ROUTE)) return;

    // A full navigation always closes the drawer afterwards, or it hangs over the new page.
    const goFull = () => { setOpen(false); navigate(CHAT_THREADS_PATH); };

    if (clickTimerRef.current !== null) {
      // Second click in a row → the action single click does NOT do (the Chat Settings toggle
      // decides which).
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
      if (singleClickFullChat) setOpen(true); else goFull();
      return;
    }

    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null;
      if (singleClickFullChat) {
        goFull();
      } else {
        // A repeat click AFTER the threshold = "close", like any toggle.
        setOpen((cur) => !cur);
      }
    }, DBLCLICK_MS);
  };

  useEffect(() => {
    // "off" mode → no listeners at all, so the disabled feature costs no touch events.
    if (swipeOpenMode === 'off') return undefined;

    let start: { x: number; y: number } | null = null;

    const onStart = (e: TouchEvent) => {
      // Two fingers = zoom; on a zoomed page a horizontal gesture is panning.
      if (e.touches.length > 1) { start = null; return; }
      if (window.visualViewport && window.visualViewport.scale > 1.05) { start = null; return; }
      const t = e.touches[0];
      if (t.clientX < SWIPE_EDGE || t.clientX > window.innerWidth - SWIPE_EDGE) { start = null; return; }
      // Widgets with their own horizontal gestures (viewer panels, sideways-scrolled pages) opt out.
      if ((e.target as Element | null)?.closest?.('[data-no-gesture],[data-hscroll]')) { start = null; return; }
      start = { x: t.clientX, y: t.clientY };
    };

    const onEnd = (e: TouchEvent) => {
      const s = start;
      start = null;
      // With chat open, gestures inside it belong to chat (rooms left, members right); on the chat
      // page all the more.
      if (!s || openRef.current) return;
      if (window.location.pathname.startsWith(CHAT_ROUTE)) return;
      // "games_off": gesture live everywhere except game pages (conflicts with game input).
      if (swipeOpenMode === 'games_off' && GAME_ROUTE.test(window.location.pathname)) return;
      const t = e.changedTouches[0];
      const dx = s.x - t.clientX;
      const dy = Math.abs(s.y - t.clientY);
      // Right-to-left and clearly horizontal, else any scroll drifting sideways would open chat.
      if (dx > SWIPE_MIN && dx > dy * 1.5) setOpen(true);
    };

    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchend', onEnd, { passive: true });
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchend', onEnd);
    };
  }, [swipeOpenMode]);

  if (!enabled) return null;

  return (
    <>
      <Tooltip
        title={hasDm
          ? 'Someone wrote to you'
          : singleClickFullChat
            ? 'Chat — double click for the quick chat'
            : 'Chat — double click for the full page'}
        arrow
      >
        <IconButton
          color="inherit"
          component="a"
          href={CHAT_THREADS_PATH}
          onClick={(e: React.MouseEvent) => {
            // Real link so middle/ctrl-click opens the full chat in a new tab; a plain click keeps
            // the drawer / double-click logic.
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            onIconClick();
          }}
          sx={{ padding }}
          aria-label={hasDm ? 'Chat — someone wrote to you' : badge.count ? `Chat — ${badge.count} new` : 'Chat'}
        >
          <Badge
            // A DM replaces the number on purpose: "someone wrote to you personally" is a different
            // matter, not one more unit of chatter, and must read at a glance (author's decision).
            badgeContent={hasDm ? '!' : badge.count}
            // "100" vs "200" makes no difference to a person.
            max={50}
            overlap="circular"
            sx={{
              // Unread, not online (online is in the chat header). Muted green; MUI hides the badge
              // at 0.
              '& .MuiBadge-badge': {
                // DM in a warm color (the bell's error shade), chatter in muted green: color
                // separates "for you" from "in general". The "!" slightly larger than digits, else
                // at 15px it reads as a dot.
                bgcolor: hasDm ? 'rgba(180,62,62,0.92)' : 'rgba(56,110,66,0.9)',
                color: 'rgba(255,255,255,0.88)',
                fontSize: hasDm ? '0.68rem' : '0.6rem',
                fontWeight: hasDm ? 700 : 500,
                minWidth: 15, height: 15, px: 0.5,
              },
            }}
          >
            <ChatBubbleOutlineIcon sx={{ fontSize: iconFontSize }} />
          </Badge>
        </IconButton>
      </Tooltip>
      {everOpen && (
        <Suspense fallback={null}>
          {/*
            The drawer handles site header, back and Esc itself; the chat inside is the same as
            /chat and pings presence itself.
          */}
          <ChatDrawer open={open} onClose={() => setOpen(false)} jumpTarget={jumpTarget} rating={rating} />
        </Suspense>
      )}
    </>
  );
}
