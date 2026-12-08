// Sideways strips with a hidden scrollbar (chips, keys, tiles) scroll with a swipe on a phone – and with nothing on a
// PC: a mouse wheel scrolls the page past them, and what did not fit stays unreachable. Any element marked
// `data-wheel-x` turns the vertical wheel into its own sideways scroll while it has somewhere to go; at its ends the
// wheel scrolls the page as usual. One listener for the whole site, installed by App.

let installed = false;

export function installWheelX() {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  document.addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
    const el = (e.target as Element | null)?.closest?.('[data-wheel-x]') as HTMLElement | null;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    if (max <= 1) return;
    const step = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1);
    const next = Math.max(0, Math.min(max, el.scrollLeft + step));
    if (Math.abs(next - el.scrollLeft) < 0.5) return;
    el.scrollLeft = next;
    e.preventDefault();
  }, { passive: false });
}
