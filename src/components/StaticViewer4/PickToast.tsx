// Feedback after marking / unmarking an option: every price and the counter it went to, with Undo.
// Also carries the one-time gesture tip.
// Sits just above the dock; never covers the spot that was tapped for long (3.5 s).

import { useEffect } from 'react';
import { Box, Button } from '@mui/material';

export type PickToastMsg =
  | { kind: 'added'; at: number; pickId: string; label: string; detail: string }
  | { kind: 'removed'; at: number }
  | { kind: 'hint'; at: number; text: string };

export default function PickToast({ msg, bottomInset, sideInset, onUndo, onClose }: {
  msg: PickToastMsg | null; bottomInset: number; sideInset: { side: 'left' | 'right' | null; width: number }; onUndo: () => void; onClose: () => void;
}) {
  useEffect(() => {
    if (!msg) return undefined;
    const t = window.setTimeout(onClose, msg.kind === 'hint' ? 6000 : 3500);
    return () => window.clearTimeout(t);
  }, [msg, onClose]);
  if (!msg) return null;
  const label = msg.kind === 'added' ? msg.label || 'Marked' : null;
  const text = msg.kind === 'hint' ? msg.text : msg.kind === 'removed' ? 'Unmarked (price refunded)' : msg.detail;
  return (
    <Box
      key={msg.at}
      role="status"
      data-no-gesture
      sx={{
        // centred over what is left of the screen beside a side tracker
        position: 'fixed', zIndex: 1145, transform: 'translateX(-50%)',
        left: sideInset.side === 'left' ? `calc(50% + ${sideInset.width / 2}px)` : sideInset.side === 'right' ? `calc(50% - ${sideInset.width / 2}px)` : '50%',
        bottom: `calc(${76 + bottomInset}px + env(safe-area-inset-bottom))`, width: 'max-content', minWidth: 220, maxWidth: `calc(100vw - ${24 + (sideInset.side ? sideInset.width : 0)}px)`,
        display: 'flex', alignItems: 'center', gap: 1, pl: 1.5, pr: 0.5, py: 0.25, borderRadius: 2,
        bgcolor: 'rgba(16,40,26,.96)', border: '1px solid rgba(61,220,132,.5)', color: '#dfffe9', boxShadow: 6, fontSize: 14,
        '@keyframes ptIn': { from: { opacity: 0, transform: 'translate(-50%, 8px)' }, to: { opacity: 1, transform: 'translate(-50%, 0)' } },
        animation: 'ptIn .16s ease-out', '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
      }}
    >
      <Box sx={{ flex: 1, minWidth: 0, py: label || msg.kind === 'hint' ? 0.5 : 0 }}>
        {label && <Box sx={{ fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>✓ {label}</Box>}
        {/* every price and where it went: "−1 Agency → 11, +2 Infusion → 2" */}
        <Box sx={{ fontSize: 13, opacity: 0.9, overflowWrap: 'anywhere' }}>{text}</Box>
      </Box>
      <Button size="small" color="inherit" onClick={msg.kind === 'hint' ? onClose : onUndo} sx={{ fontWeight: 700, minWidth: 0, flexShrink: 0 }}>{msg.kind === 'hint' ? 'OK' : 'Undo'}</Button>
    </Box>
  );
}
