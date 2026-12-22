// Card teaser HTML without DOMPurify (11 KB gzip in the entry chunk, plus a DOM build per card).
// Safe by construction: attribute-less formatting tags are kept only when nothing else in the string
// starts with "<"; anything richer falls back to its text. The game page still uses DOMPurify.
const PLAIN_TAGS = /<\/?(?:p|br|strong|em|b|i|u|s|ul|ol|li)\s*\/?>/gi;

export function cardDescriptionHtml(html: string): string {
  if (!html.replace(PLAIN_TAGS, '').includes('<')) return html;
  return html.replace(/<[^>]*>/g, ' ').replace(/</g, '&lt;');
}
