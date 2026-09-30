// Small shared bits: week boundaries, deadline countdown, badges from leaderboard counters.

import type { LeaderRow } from './api';

const pad = (n: number) => String(n).padStart(2, '0');

// Monday 00:00 UTC of the current ISO week, in PocketBase datetime format.
export function weekStart(now = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} 00:00:00.000Z`;
}

export function deadlineLeft(deadline: string, now = Date.now()): string | null {
  if (!deadline) return null;
  const end = Date.parse(deadline.replace(' ', 'T'));
  if (Number.isNaN(end)) return null;
  const ms = end - now;
  if (ms <= 0) return 'time is up';
  const h = Math.floor(ms / 3600000);
  if (h >= 48) return `${Math.floor(h / 24)}d ${h % 24}h`;
  if (h >= 1) return `${h}h ${Math.floor((ms % 3600000) / 60000)}m`;
  return `${Math.max(1, Math.floor(ms / 60000))}m`;
}

// icon: key into BADGE_ICON (icons.tsx)
export interface Badge { icon: string; en: string; ko: string }

export function badgesFor(r: LeaderRow): Badge[] {
  const out: Badge[] = [];
  if (r.applied >= 50) out.push({ icon: 'applied50', en: '50 applied fixes', ko: '반영 50개' });
  else if (r.applied >= 10) out.push({ icon: 'applied10', en: '10 applied fixes', ko: '반영 10개' });
  else if (r.applied >= 1) out.push({ icon: 'applied1', en: 'First applied fix', ko: '첫 반영' });
  if (r.seen >= 500) out.push({ icon: 'seen500', en: 'Read 500 lines', ko: '500줄 읽음' });
  if (r.votes >= 30) out.push({ icon: 'votes30', en: '30 votes', ko: '투표 30회' });
  if (r.signoffs >= 1) out.push({ icon: 'signoff', en: 'Signed off a game', ko: '게임 서명' });
  return out;
}
