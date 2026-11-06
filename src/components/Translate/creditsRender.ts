// The credits row from creditsText.json, the same way tr_credits.go builds it (the lab sandbox has no
// server). Keep the two in step: lines, '---' divider, {author}/{names}/{n}, [label](link|join|patreon).
import TEXT from './creditsText.json';

// the credits row's id in the game, and the "line" comments on it hang on (tr_credits.go trCreditsRowID)
export const CREDITS_UNIT = 'cafe-tr-credits';

type Lang = { title: string; and: string; more: string; lines: string[] };
const MAX = 80;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const P = (x: string) => `<p style="text-align: center;">${x}</p>`;

function joinNames(t: Lang, names: string[]): string {
  const more = Math.max(0, names.length - MAX);
  const shown = names.slice(0, MAX).map((n) => `<strong>${esc(n)}</strong>`);
  if (more) return `${shown.join(', ')} ${t.and ? `${t.and} ` : ''}${t.more.replace('{n}', String(more))}`;
  if (shown.length > 1 && t.and) return `${shown.slice(0, -1).join(', ')} ${t.and} ${shown[shown.length - 1]}`;
  return shown.join(', ');
}

export function renderCredits(lang: string, author: string, authorUrl: string, names: string[], deskUrl: string): { title: string; html: string } {
  const t: Lang = lang.toLowerCase() === 'ko' ? TEXT.ko : TEXT.en;
  const clean = names.map((n) => n.trim()).filter(Boolean);
  const links: Record<string, string> = { link: deskUrl ? `${deskUrl}${deskUrl.includes('?') ? '&' : '?'}from=game` : '', join: TEXT.links.join, patreon: TEXT.links.patreon };
  let html = '';
  for (let ln of t.lines) {
    if (ln === '---') { html += P('─ ─ ─ ─ ─ ─'); continue; }
    if (ln.includes('{author}')) {
      if (!author.trim()) continue;
      const name = esc(author.trim());
      ln = ln.split('{author}').join(authorUrl ? `<a href="${esc(authorUrl)}" target="_blank" rel="noopener">${name}</a>` : name);
    }
    if (ln.includes('{names}')) { if (!clean.length) continue; ln = ln.split('{names}').join(joinNames(t, clean)); }
    let missing = false;
    ln = ln.replace(/\[([^\]]+)\]\((link|join|patreon)\)/g, (_m, label: string, k: string) => {
      if (!links[k]) { missing = true; return label; }
      return `<a href="${esc(links[k])}" target="_blank" rel="noopener">${label}</a>`;
    });
    if (missing) continue;
    html += P(ln);
  }
  return { title: P(esc(t.title)), html };
}
