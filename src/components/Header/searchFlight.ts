// The home search line (HomePage, [data-search-line]) flies into the header search field when the
// search opens and flies back when it closes, so one field moves instead of a second one popping up.
//
// ⚠️ Keyboard recipe (Header.tsx): call flyIn only AFTER focus(), and never put a transform on the
// sheet or the real field. What moves is a throwaway copy ("ghost") on <body>; the sheet and the
// field only fade. Transform and opacity only, so the flight itself runs on the compositor.

const MS = 300;
const EASE = 'cubic-bezier(.2,.85,.25,1)';
const GAP = 8; // flex gap under the line in HomePage: the closed slot swallows it too
const LINE_FONT = 15.2; // HomePage line .95rem → Header field 1rem
const FIELD_FONT = 16;
const Z = 1400; // above the search sheet (modal + 1)

interface Rect { left: number; top: number; width: number; height: number }
interface Ghost { rect: () => Rect; remove: () => void }

let line: HTMLElement | null = null; // the slot whose line is in the header now
let ghost: Ghost | null = null;

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const rectOf = (el: Element): Rect => {
  const { left, top, width, height } = el.getBoundingClientRect();
  return { left, top, width, height };
};
const move = (a: Rect, b: Rect) =>
  `translate(${b.left - a.left}px,${b.top - a.top}px) scale(${b.width / a.width},${b.height / a.height})`;

function layer(css: string): HTMLDivElement {
  const el = document.createElement('div');
  el.style.cssText = `position:absolute;inset:0;box-sizing:border-box;transform-origin:0 0;will-change:transform,opacity;${css}`;
  return el;
}

// `home` = the line's box on the page, `from` → `to` = the trip. toHeader picks the look it ends in.
function fly(button: Element, home: Rect, from: Rect, to: Rect, textLeft: number, textShift: number, toHeader: boolean, done: () => void): Ghost {
  const box = document.createElement('div');
  box.setAttribute('aria-hidden', 'true');
  box.style.cssText = `position:fixed;z-index:${Z};pointer-events:none;left:${home.left}px;top:${home.top}px;width:${home.width}px;height:${home.height}px`;

  const plate = layer('border-radius:12px;background:rgba(255,255,255,.05)');
  const field = layer('border-radius:9px;background:#101010;border:1px solid #fc3447');
  const glow = layer('border-radius:12px;box-shadow:0 6px 26px 2px rgba(252,52,71,.55)');
  // The text grows from the line's size to the field's on the way, or the two overlap blurred at the end.
  const label = layer(`transform-origin:${textLeft}px 50%`);
  const copy = button.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.MuiTouchRipple-root').forEach((r) => r.remove());
  copy.tabIndex = -1;
  copy.style.cssText = 'background:none;height:100%';
  label.append(copy);
  box.append(glow, plate, field, label);
  document.body.append(box);

  const opts: KeyframeAnimationOptions = { duration: MS, easing: EASE, fill: 'both' };
  const slide = [{ transform: move(home, from) }, { transform: move(home, to) }];
  const textAt = (r: Rect) => {
    const inHeader = r === (toHeader ? to : from);
    return `translate(${r.left - home.left + (inHeader ? textShift : 0)}px,${r.top - home.top + (r.height - home.height) / 2}px) scale(${inHeader ? FIELD_FONT / LINE_FONT : 1})`;
  };
  plate.animate(slide, opts);
  field.animate(slide, opts);
  glow.animate(slide, opts);
  label.animate([{ transform: textAt(from) }, { transform: textAt(to) }], opts);
  field.animate({ opacity: toHeader ? [0, 1, 1] : [1, 1, 0], offset: toHeader ? [0, 0.35, 1] : [0, 0.4, 1] }, { duration: MS, fill: 'both' });
  glow.animate({ opacity: [0, 1, 0], offset: [0, 0.35, 1] }, { duration: MS, fill: 'both' });
  const icon = copy.querySelector('svg');
  icon?.animate({ opacity: toHeader ? [1, 0] : [0, 1] }, { duration: MS * 0.6, delay: toHeader ? 0 : MS * 0.4, fill: 'both' });
  // Landing in the header: the real field is already visible underneath, so the copy just dissolves.
  // Landing on the page: the copy looks exactly like the line and is swapped in one frame.
  const end = box.animate({ opacity: toHeader ? [1, 1, 0] : [1, 1], offset: toHeader ? [0, 0.75, 1] : [0, 1] }, { duration: MS, fill: 'both' });

  const me: Ghost = {
    rect: () => rectOf(plate),
    remove: () => { end.onfinish = null; box.remove(); if (ghost === me) ghost = null; },
  };
  end.onfinish = () => { me.remove(); done(); };
  return me;
}

const buttonOf = (slot: HTMLElement) => slot.firstElementChild as HTMLElement;

function closeSlot(slot: HTMLElement, height: number, animate: boolean): void {
  const s = slot.style;
  s.visibility = 'hidden';
  s.overflow = 'hidden';
  s.height = `${height}px`;
  void slot.offsetHeight;
  s.transition = animate ? `height ${MS}ms ${EASE}, margin-bottom ${MS}ms ${EASE}` : 'none';
  s.height = '0px';
  s.marginBottom = `-${GAP}px`;
}
function resetSlot(slot: HTMLElement): void {
  slot.style.cssText = '';
}

// Home line in view → its slot and box; null → the search opens the plain way. Call before anything
// is shown or focused.
export function findSearchLine(): { slot: HTMLElement; from: Rect } | null {
  const slot = line?.isConnected ? line : document.querySelector<HTMLElement>('[data-search-line]');
  if (!slot) return null;
  // Reopened while it was still flying back: continue from where it is.
  const from = ghost ? ghost.rect() : rectOf(buttonOf(slot));
  if (!ghost && (!from.height || from.top < 0 || from.top + from.height > window.innerHeight)) return null;
  return { slot, from };
}

export function flyIn(found: { slot: HTMLElement; from: Rect }, sheet: HTMLElement, field: HTMLElement): void {
  const { slot, from } = found;
  ghost?.remove();
  resetSlot(slot);
  const button = buttonOf(slot);
  const home = rectOf(button);
  line = slot;
  const still = reduced();
  if (!still) {
    const to = rectOf(field);
    const text = button.querySelector('p')?.getBoundingClientRect().left ?? home.left;
    const input = field.querySelector('input')?.getBoundingClientRect().left ?? to.left;
    ghost = fly(button, home, from, to, text - home.left, input - to.left - (text - home.left), true, () => {});
    sheet.animate({ opacity: [0, 1] }, { duration: MS / 2, easing: 'ease-out' });
    field.animate({ opacity: [0, 0, 1, 1], offset: [0, 0.6, 0.75, 1] }, { duration: MS });
  }
  closeSlot(slot, home.height, !still);
}

// `field` = the header field's box taken while it was still on screen.
export function flyBack(field: Rect | null, animate = true): void {
  const slot = line;
  line = null;
  const from = ghost ? ghost.rect() : field;
  ghost?.remove();
  if (!slot?.isConnected) return;
  const top = slot.getBoundingClientRect().top;
  if (!animate || !from?.width || reduced() || top < 0 || top > window.innerHeight) {
    // Scrolled past the slot: reopening it must not push the page under the reader.
    const next = slot.nextElementSibling;
    const before = next?.getBoundingClientRect().top ?? 0;
    resetSlot(slot);
    const jump = (next?.getBoundingClientRect().top ?? 0) - before;
    if (top < 0 && jump) window.scrollBy({ top: jump, behavior: 'instant' });
    return;
  }
  resetSlot(slot);
  const button = buttonOf(slot);
  const home = rectOf(button);
  const text = button.querySelector('p')?.getBoundingClientRect().left ?? home.left;
  closeSlot(slot, home.height, false);
  void slot.offsetHeight;
  slot.style.transition = `height ${MS}ms ${EASE}, margin-bottom ${MS}ms ${EASE}`;
  slot.style.height = `${home.height}px`;
  slot.style.marginBottom = '0px';
  // The field's text starts 13px in (border + padding), see the InputBase in Header.tsx.
  ghost = fly(button, home, from, home, text - home.left, 13 - (text - home.left), false, () => resetSlot(slot));
}
