// Shared colours and links of the library lab.

export const PINK = '#eb5181';
export const WANT = '#4fc3f7';

export function gameHref(g: { id: string; slug?: string }) {
  return `/game/${g.slug || g.id}`;
}
export const WAIT = '#ffc107';   // waitFolder: the bell (amber)
