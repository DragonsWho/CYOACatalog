// A notebook build posted as a comment: its fence (share.ts writes it, the thread's "Builds" filter looks for it) and
// the split of a comment into the build's text and the player's own words. Its own file, free of the notebook, so
// the comments can tell a build apart without loading the notebook (the card itself loads only when there is one).
export const POST_FENCE = 'cyoa-notebook';
const FENCE_RE = new RegExp('```' + POST_FENCE + '[ \\t]*\\n([\\s\\S]*?)\\n?```');

// the comment's build text and the player's own words after it (null: not a notebook build)
export function splitPost(content: string): { text: string; rest: string } | null {
  const m = FENCE_RE.exec(content);
  if (!m) return null;
  const rest = (content.slice(0, m.index) + content.slice(m.index + m[0].length)).trim();
  return { text: m[1], rest };
}
