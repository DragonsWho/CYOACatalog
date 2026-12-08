// Game forms: static pages and/or an interactive build (wiki: game-versions-spec).
// A card carries one Interactivity tag per form it offers – an interactive card whose static pages
// live in a version has both "Interactive" and "Clickable Static" (Interactivity max_tags = 2).
// The format toggle and the "Static" tag go by the forms a card offers, not by what it opens first.

export type Form = 'img' | 'link';

const FORM_TAGS: Record<Form, string[]> = {
  img: ['static', 'clickable static'],
  link: ['interactive', 'interactive port', 'interactive other'],
};

// A tag name and the names it also finds: a clickable static is still a static.
const IMPLIED: Record<string, string[]> = { static: ['clickable static'] };

export const impliedTagNames = (name: string): string[] => {
  const k = name.trim().toLowerCase();
  return [k, ...(IMPLIED[k] ?? [])];
};

// PB filter: the card opens in this form, or carries a tag of it (its other form is a version).
// idsOf gets a lowercase tag name and returns every id with that name.
export function formFilter(form: Form, idsOf: (lowerName: string) => string[] | undefined): string {
  const ids = FORM_TAGS[form].flatMap((n) => idsOf(n) ?? []);
  return `(img_or_link = "${form}"${ids.map((id) => ` || tags ~ "${id}"`).join('')})`;
}

// The same check on a loaded game (semantic and random seeds filter on the client).
export function hasForm(
  g: { img_or_link?: string; expand?: { tags?: { name: string }[] } },
  form: Form,
): boolean {
  if (g.img_or_link === form) return true;
  const names = (g.expand?.tags ?? []).map((t) => t.name.toLowerCase());
  return FORM_TAGS[form].some((n) => names.includes(n));
}

// Tag-name check on a loaded game with implications: "static" matches a "Clickable Static" card.
export const hasTagName = (names: string[], name: string): boolean =>
  impliedTagNames(name).some((n) => names.includes(n));
