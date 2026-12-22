// A username inside "@name": hyphens are legal inside a name but not at its end, so sentence
// punctuation right after it stays out. Shared by highlighting and the personal-ping check.
export const MENTION_NAME = '[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,28}[A-Za-z0-9_])';
