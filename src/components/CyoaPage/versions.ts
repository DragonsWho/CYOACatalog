// Game versions inside one card (wiki: game-versions-spec). The newest version is inline in `games`
// (catalog cover, likes, comments, tags); older ones are game_variants rows with a non-empty
// version_label. Languages and versions are two axes: a variant is (language, version_label), the
// inline record is (games.language, games.version_label || 'Latest').

import type { Game, GameVariant } from '../../pocketbase/pocketbase';

// Version switcher on the game page (author OK 24.11). Renders nothing for a card without versions.
export const VERSIONS_UI = true;

// URL param for a non-default version: /game/<slug>?v=v2. Not stored anywhere: the default is
// always the newest version.
export const VERSION_PARAM = 'v';

// Inline version key. Variants with an empty label are "the current build in that language".
export const LATEST = '';

export interface VersionOption {
  key: string; // version_label, '' = inline/current
  label: string; // pill text
  date?: string; // release date of this version, if known
  notes?: string; // changelog, if known
}

// "v10" after "v9": compare digit runs as numbers.
const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export function latestLabel(game: Pick<Game, 'version_label'> | null | undefined): string {
  return (game?.version_label || '').trim() || 'Latest';
}

// Versions available in one language, newest first. The current build (inline for the original
// language, label-less variant for a translation) always leads; the rest go by release date when
// both have one, else by label (v3 before v2).
export function versionOptions(
  game: Game | null,
  variants: GameVariant[],
  lang: string,
  originalLang: string,
): VersionOption[] {
  if (!game) return [];
  const rows = variants.filter((v) => (v.language || '').toLowerCase() === lang);
  const opts: VersionOption[] = [];
  if (lang === originalLang) {
    opts.push({
      key: LATEST,
      label: latestLabel(game),
      date: game.latest_version_date || undefined,
      notes: game.version_notes || undefined,
    });
  } else {
    const current = rows.find((v) => !v.version_label);
    if (current) {
      opts.push({ key: LATEST, label: 'Latest', date: current.release_date || undefined, notes: current.version_notes || undefined });
    }
  }
  const older = rows
    .filter((v) => (v.version_label || '').trim() !== '')
    .map((v) => ({
      key: v.version_label as string,
      label: v.version_label as string,
      date: v.release_date || undefined,
      notes: v.version_notes || undefined,
    }))
    .sort((a, b) => (a.date && b.date ? b.date.localeCompare(a.date) : natural.compare(b.label, a.label)));
  for (const o of older) if (!opts.some((x) => x.key === o.key)) opts.push(o);
  return opts;
}

// The variant to show for (lang, version); null = the inline record. Unknown version → the
// language's current build.
export function pickVariant(
  variants: GameVariant[],
  lang: string,
  version: string,
  originalLang: string,
): GameVariant | null {
  const rows = variants.filter((v) => (v.language || '').toLowerCase() === lang);
  if (version) {
    const hit = rows.find((v) => (v.version_label || '') === version);
    if (hit) return hit;
  }
  if (lang === originalLang) return null;
  return rows.find((v) => !v.version_label) || rows[0] || null;
}

// Dev-only merge preview: /game/<keeper>?vpreview=<dupId>&vlabel=v2[&vcur=v3] shows the duplicate
// card as an older version of this one, exactly as it would look after the merge tool moves it
// into game_variants (its files resolve under its own games record). Read-only.
export function previewVariantFromGame(dup: Game, language: string, label: string): GameVariant {
  return {
    id: dup.id,
    collectionId: dup.collectionId,
    collectionName: dup.collectionName,
    game: '',
    language,
    version_label: label,
    title: '',
    description: '',
    img_or_link: dup.img_or_link,
    iframe_url: dup.iframe_url,
    cyoa_pages: dup.cyoa_pages,
    cyoa_pages_preview: dup.cyoa_pages_preview,
    cyoa_pages_meta: dup.cyoa_pages_meta ?? null,
    image: dup.image,
    image_base64: dup.image_base64,
    // not dup.created: that is when the card was added here, not when the version came out
    release_date: dup.release_date || undefined,
  } as GameVariant;
}
