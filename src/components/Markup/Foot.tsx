// What every edit sheet ends with, always there: why, where the game says so, for whom, Save.
// And the one-line bar a sheet folds into while it asks to tap cards on the page.

import { ReactNode } from 'react';
import { Box, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import EditOutlined from '@mui/icons-material/EditOutlined';
import PlaceOutlined from '@mui/icons-material/PlaceOutlined';
import TouchAppOutlined from '@mui/icons-material/TouchAppOutlined';
import { BAR_BG, FG, PANEL_BD, Z } from '../Notebook/v2/look';
import { Btn, DIM, Fld, INFO, Label, Tick } from './ui';

export interface FootProps {
  wide: boolean;
  any: boolean;                 // something changed: there is a reason to give and something to save
  reasons: string[]; picked: string | undefined; onPick: (r: string) => void;
  own: boolean; setOwn: (v: boolean) => void; text: string; setText: (v: string) => void; // the reason in the player's words
  place?: { name: string | null; toggle: () => void };  // "where it says so"; absent = the sheet has no such pointer
  share: boolean; setShare: (v: boolean) => void;
  user: boolean;
  onSave: () => void;
}

export function Foot({ wide, any, reasons, picked, onPick, own, setOwn, text, setText, place, share, setShare, user, onSave }: FootProps) {
  const placeBtn = place && (
    <Btn kind="info" small on={!!place.name} off={!any} icon={<PlaceOutlined />} label={place.name ? 'Tap to forget the place' : 'Show the place in the game that says so'} onClick={place.toggle} sx={{ ml: 'auto', maxWidth: 150, ...(own ? { mt: '3px' } : {}) }}>
      <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{place.name ?? (own ? 'Where' : 'Where it says so')}</Box>
    </Btn>
  );
  return (
    <Box sx={{ flexShrink: 0, px: 1.25, pt: 0.9, pb: wide ? 1 : 'calc(env(safe-area-inset-bottom) + 8px)', borderTop: `1px solid ${PANEL_BD}`, bgcolor: 'rgba(255,255,255,.03)', display: 'flex', flexDirection: 'column', gap: 0.9 }}>
      {/* the reasons wrap onto a second line when they do not fit: all of them stay readable and reachable */}
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.75, minHeight: 28 }}>
        <Label sx={{ width: 34, flexShrink: 0, pt: '8px' }}>Why</Label>
        {!any ? <Typography sx={{ flex: 1, fontSize: 12.5, color: 'text.disabled', pt: '6px' }}>nothing changed yet</Typography>
          : own ? (
            <>
              <Fld value={text} onChange={setText} placeholder="In your words" autoFocus label="Why" />
              <Btn kind="ghost" small icon={<CloseIcon />} label="Pick a ready reason" onClick={() => { setOwn(false); setText(''); }} sx={{ mt: '3px' }} />
            </>
          ) : (
            <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexWrap: 'wrap', gap: 0.6, alignItems: 'center' }}>
              {reasons.map((r) => <Btn key={r} small on={picked === r} onClick={() => onPick(r)}>{r}</Btn>)}
              <Btn small icon={<EditOutlined />} onClick={() => setOwn(true)}>Other</Btn>
              {placeBtn}
            </Box>
          )}
        {(!any || own) && placeBtn}
      </Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Box component="button" type="button" onClick={() => setShare(!share)} sx={{ all: 'unset', flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 0.9, cursor: 'pointer', WebkitTapHighlightColor: 'transparent' }}>
          <Tick on={share} />
          <Box sx={{ minWidth: 0 }}>
            <Typography noWrap sx={{ fontSize: 13, fontWeight: 700, lineHeight: 1.25 }}>Suggest to everyone</Typography>
            <Typography noWrap sx={{ fontSize: 11, color: 'text.secondary', lineHeight: 1.25 }}>
              {!share ? 'only in your own copy' : user ? 'yours at once; others after a check' : 'yours at once; log in to get the credit'}
            </Typography>
          </Box>
        </Box>
        <Btn kind="primary" off={!any} onClick={onSave} sx={{ px: 2.25 }}>Save</Btn>
      </Box>
    </Box>
  );
}

export function PointBar({ wide, children, onCancel, onDone, off }: { wide: boolean; children: ReactNode; onCancel: () => void; onDone: () => void; off?: boolean }) {
  return (
    <Box data-mk-point sx={{
      position: 'fixed', zIndex: Z + 12, bgcolor: BAR_BG, color: FG, borderTop: `2px solid ${INFO}`, boxShadow: '0 -6px 24px rgba(0,0,0,.6)', display: 'flex', alignItems: 'center', gap: 1, px: 1.25, py: 1,
      ...(wide ? { right: 16, bottom: 52, width: 380, borderRadius: '10px', border: `1px solid ${PANEL_BD}`, borderTopColor: INFO } : { left: 0, right: 0, bottom: 0, pb: 'calc(env(safe-area-inset-bottom) + 8px)' }),
    }}>
      <TouchAppOutlined sx={{ fontSize: 20, color: INFO, flexShrink: 0 }} />
      <Typography sx={{ flex: 1, minWidth: 0, fontSize: 13.5, lineHeight: 1.25 }}>{children}</Typography>
      <Btn onClick={onCancel}>Cancel</Btn>
      <Btn kind="primary" onClick={onDone} off={off}>Done</Btn>
    </Box>
  );
}
export const Dim = ({ children }: { children: ReactNode }) => <Box component="span" sx={{ color: DIM }}>{children}</Box>;
