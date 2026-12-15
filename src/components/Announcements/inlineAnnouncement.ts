import type { Announcement } from '../../pocketbase/pocketbase';

export const DISMISSED_KEY = 'dismissed_announcement_id';

// Go inlines the newest announcement into the catalog HTML (main.go buildCatalogScriptTag) so the
// banner is there on first paint instead of pushing the grid down when a request returns.
export function inlineAnnouncement(): Announcement | null {
  const a = (window as unknown as { __ANNOUNCEMENT__?: Announcement | null }).__ANNOUNCEMENT__;
  return visibleAnnouncement(a);
}

export function visibleAnnouncement(a?: Announcement | null): Announcement | null {
  try {
    return a && localStorage.getItem(DISMISSED_KEY) !== a.id ? a : null;
  } catch {
    return a ?? null;
  }
}

export function longAnnouncement(body: string): boolean {
  return !!body && (body.length > 160 || body.includes('\n'));
}
