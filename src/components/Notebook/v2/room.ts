// The room the notebook takes on a game page, for the page around it to leave free: the PC window docked along a
// screen edge as a column (lab dockPush) pushes the page aside, the floating window / the phone's bar cover its
// bottom. The lab page and the site's game page (GameNotebook) ask the same question.

import { useMediaQuery } from '@mui/material';
import type { NbFlag } from './lab/flags';
import { PC_FLOAT_H, PC_W, useNbPrefs, winColumn } from './prefs';
import { winWidth } from './PcWindow';

export interface NbRoom { wide: boolean; colW: number; colRight: boolean; floating: boolean; padBottom: number | string }

// winWide: the PC window from 720px with a mouse (vertical monitors, a half-screen browser); the phone bar below that
export function useNbWide(flags: ReadonlySet<NbFlag>): boolean {
  const winWide = flags.has('pcWindow') && flags.has('winWide');
  return useMediaQuery(winWide ? '(min-width:1200px), (min-width:720px) and (pointer: fine)' : '(min-width:1200px)');
}

export function useNbRoom(flags: ReadonlySet<NbFlag>, wide: boolean): NbRoom {
  const prefs = useNbPrefs();
  const calcOff = flags.has('calcMenu') && prefs.off;
  const pcWin = flags.has('pcWindow');
  const pcAll = flags.has('pcPanel') && !pcWin;
  const winCol = pcWin && flags.has('dockPush') ? winColumn(prefs.win) : null;
  const floating = wide && !calcOff && (pcWin ? !winCol : pcAll && prefs.folded && prefs.dock[0] === 'b');
  const colW = !wide || calcOff ? 0 : pcWin ? (winCol ? winWidth(prefs.win, document.documentElement.clientWidth) : 0) : pcAll && prefs.folded ? 0 : PC_W;
  const colRight = pcWin ? winCol === 'right' : pcAll && prefs.side === 'right';
  return { wide, colW, colRight, floating, padBottom: floating ? PC_FLOAT_H : wide ? 16 : calcOff ? 0 : 96 };
}
