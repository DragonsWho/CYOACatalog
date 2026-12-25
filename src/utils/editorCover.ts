// The cover an author made in the CYOA editor, on its way from the publishing popup to the card form in
// another tab. One slot: a newer one replaces it, taking it empties it.
const KEY = 'editor-cover';
const MAX_BYTES = 3 * 1024 * 1024; // as base64 it has to fit into localStorage

export const isCover = (file: unknown): file is Blob =>
  file instanceof Blob && /^image\/(webp|png|jpeg)$/.test(file.type) && file.size > 0 && file.size <= MAX_BYTES;

export function keepEditorCover(hosted: string, cover: Blob): Promise<void> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      try {
        localStorage.setItem(KEY, JSON.stringify({ hosted, data: reader.result }));
      } catch { /* no room: the author adds a cover by hand */ }
      resolve();
    };
    reader.readAsDataURL(cover);
  });
}

export function takeEditorCover(hosted: string): File | null {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { hosted: string; data: string } | null;
    if (kept?.hosted !== hosted) return null;
    localStorage.removeItem(KEY);
    const [, type, data] = /^data:(image\/(?:webp|png|jpeg));base64,(.+)$/.exec(kept.data) ?? [];
    if (!data) return null;
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    return new File([bytes], `game-cover.${type.slice(6)}`, { type });
  } catch {
    return null;
  }
}
