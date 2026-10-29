// Unsent edits of lines (folded back in the list, or a phone sheet closed before sending): kept in
// the browser until the edit is sent or undone, and only while the line's text is still the one the
// edit started from.

interface Draft { text: string; reason: string; base: string }

const LS = 'tr.drafts';
const MAX = 200; // oldest go first
let drafts: Map<string, Draft> | null = null;
const id = (key: string, u: string) => `${key}\n${u}`;

function all(): Map<string, Draft> {
  if (drafts) return drafts;
  drafts = new Map();
  try {
    const v = JSON.parse(localStorage.getItem(LS) ?? '[]');
    if (Array.isArray(v)) for (const [k, d] of v) if (typeof k === 'string' && d && typeof d.text === 'string') drafts.set(k, d);
  } catch { /* storage off: this tab only */ }
  return drafts;
}

function store() {
  try { localStorage.setItem(LS, JSON.stringify([...all()].slice(-MAX))); } catch { /* storage off or full */ }
}

export const draftOf = (key: string, u: string): Draft | undefined => all().get(id(key, u));

export function saveDraft(key: string, u: string, d: Draft | null) {
  const m = all();
  const k = id(key, u);
  const was = m.get(k);
  if (d ? was && was.text === d.text && was.reason === d.reason && was.base === d.base : !was) return;
  m.delete(k); // re-insert: the newest last
  if (d) m.set(k, d);
  store();
}
