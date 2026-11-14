// Reaction row under a message: pills with counts + "add". Input is the record's raw reactions
// field ({"fire": ["uid1","uid2"]}); counts and "mine" computed here — the map arrives with the
// message and updates via realtime with it.

import { useContext, useMemo, useRef, useState } from 'react';
import { Box, Tooltip, Typography } from '@mui/material';
import AddReactionOutlinedIcon from '@mui/icons-material/AddReactionOutlined';
import EmojiImg from './EmojiImg';
import { useReactorNames } from './reactorNames';
import EmojiPicker from './EmojiPicker';
import { AuthContext } from '../../pocketbase/pocketbase';
import {
  EmojiDef, EMOJI_SIZE, ReactionMap, isStamp, useEmojiPack,
} from './registry';

export type { ReactionMap };

// Emoji is exactly PILL_H tall; no chip around it, so nothing to clip or overhang.
const PILL_H = 28;
// Hover card names at most this many people, then "and N others" (one request per name).
const CARD_MAX_NAMES = 12;

const CARD_SX = {
  bgcolor: '#1e1f22',
  color: '#ddd',
  border: '1px solid rgba(255,255,255,0.08)',
  borderRadius: '12px',
  boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
  p: 1.25,
  maxWidth: 280,
};

// Hover card: the emoji at full size plus who reacted (Discord/Telegram style). Mounted only while
// the tooltip is open, so names are fetched on first hover, not for every pill in the feed.
function ReactorsCard({ def, uids, meId }: { def: EmojiDef; uids: string[]; meId?: string }) {
  const mine = Boolean(meId) && uids.includes(meId!);
  const others = uids.filter((u) => u !== meId);
  const { list, pending } = useReactorNames(others.slice(0, CARD_MAX_NAMES));
  const shown = mine ? ['You', ...list] : list;
  const rest = uids.length - shown.length - (pending ? Math.min(others.length, CARD_MAX_NAMES) - list.length : 0);

  let who: string;
  if (shown.length === 0) who = pending ? 'Loading…' : `${uids.length} ${uids.length === 1 ? 'person' : 'people'}`;
  else if (rest > 0) who = `${shown.join(', ')} and ${rest} ${rest === 1 ? 'other' : 'others'}`;
  else if (shown.length === 1) who = shown[0];
  else who = `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
      <EmojiImg emoji={def} size={EMOJI_SIZE.card} animate noTitle />
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 13, lineHeight: 1.35, color: '#eee', wordBreak: 'break-word' }}>
          {who}
        </Typography>
        <Typography sx={{ fontSize: 12, lineHeight: 1.3, color: '#949ba4', mt: 0.25 }}>
          reacted with :{def.name}:
        </Typography>
      </Box>
    </Box>
  );
}

interface Props {
  reactions: ReactionMap | null | undefined;
  meId?: string;
  onToggle: (name: string) => void;
  showAdd?: boolean;
  // Embedded inside another row (topic OP footer): no own top margin.
  inline?: boolean;
  // Picker contents: full pack by default; narrowed only by the /emoji-lab stand.
  available?: EmojiDef[];
  quick?: EmojiDef[];
}

export default function ReactionBar({
  reactions, meId, onToggle, showAdd = false, inline = false, available, quick,
}: Props) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  const pack = useEmojiPack();
  const { hasModPerm } = useContext(AuthContext);
  const canStamp = hasModPerm('stamps');
  // Pills render from the FULL pack even if the picker is narrowed: a hidden emoji someone already
  // used must not vanish with its count.
  const byName = pack.byName;

  const live = useMemo(() => Object.entries(reactions ?? {})
    // Order by name, not count: otherwise pills swap under the cursor when someone reacts.
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, uids]) => ({
      name,
      def: byName.get(name),
      uids: Array.isArray(uids) ? uids : [],
      count: Array.isArray(uids) ? uids.length : 0,
      mine: Boolean(meId) && Array.isArray(uids) && uids.includes(meId!),
      stamp: byName.get(name)?.pack === 'stamp',
    }))
    .filter((r) => r.count > 0 && r.def)
    // Stamps lead the row: they answer "is this done?" at a glance.
    .sort((a, b) => Number(isStamp(b.def!)) - Number(isStamp(a.def!))), [reactions, byName, meId]);

  if (live.length === 0 && !showAdd) return null;

  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mt: inline ? 0 : 0.5 }}>
      {live.map((r) => (
        <Tooltip
          key={r.name}
          title={<ReactorsCard def={r.def!} uids={r.uids} meId={meId} />}
          placement="top"
          enterDelay={250}
          enterNextDelay={120}
          slotProps={{ tooltip: { sx: CARD_SX } }}
        >
          <Box
            component="button"
            type="button"
            // Stamp pill is read-only for everyone without the right (server answers 403 anyway).
            onClick={r.stamp && !canStamp ? undefined : () => onToggle(r.name)}
            aria-pressed={r.mine}
            aria-label={`:${r.name}: ${r.count}`}
            sx={{
              all: 'unset',
              cursor: r.stamp && !canStamp ? 'default' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 0.5,
              px: '3px',
              height: PILL_H,
              boxSizing: 'border-box',
              // No pill: emoji + count on a bare background; a faint plate only on hover.
              borderRadius: '8px',
              transition: 'background-color .12s, transform .08s',
              '&:hover': { bgcolor: 'rgba(255,255,255,0.08)' },
              '&:active': { transform: 'scale(0.94)' },
              '&:focus-visible': { outline: '2px solid rgba(88,101,242,0.8)', outlineOffset: 1 },
            }}
          >
            {/* "Mine" = soft glow that follows the emoji's own shape (drop-shadow, not box-shadow).
                One layer only: two stacked shadows drew a double ring on transparent emoji. */}
            <Box
              sx={{
                display: 'flex',
                filter: r.mine ? 'drop-shadow(0 0 2.5px rgba(88,101,242,0.9))' : 'none',
                transition: 'filter .15s',
              }}
            >
              <EmojiImg emoji={r.def!} size={EMOJI_SIZE.pill} noTitle />
            </Box>
            {!r.stamp && (
            <Typography
              component="span"
              sx={{
                fontSize: 13,
                fontWeight: r.mine ? 700 : 600,
                lineHeight: 1,
                fontVariantNumeric: 'tabular-nums',
                color: r.mine ? '#aeb8ff' : '#a0a0a0',
              }}
            >
              {r.count}
            </Typography>
            )}
          </Box>
        </Tooltip>
      ))}

      {showAdd && (
        <Tooltip title="Add reaction" placement="top">
          <Box
            component="button"
            ref={addRef}
            type="button"
            onClick={() => setPickerOpen(true)}
            sx={{
              all: 'unset',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: PILL_H,
              height: PILL_H,
              boxSizing: 'border-box',
              borderRadius: '8px',
              color: '#aaa',
              '&:hover': { bgcolor: 'rgba(255,255,255,0.12)', color: '#fff' },
            }}
          >
            <AddReactionOutlinedIcon sx={{ fontSize: 18 }} />
          </Box>
        </Tooltip>
      )}

      <EmojiPicker
        open={pickerOpen}
        anchorEl={addRef.current}
        onClose={() => setPickerOpen(false)}
        emoji={canStamp ? [...pack.stamps, ...(available ?? pack.all)] : (available ?? pack.all)}
        quick={quick ?? pack.quick}
        onPick={(e) => onToggle(e.name)}
      />
    </Box>
  );
}
