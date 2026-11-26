// mdLine (game lab): a note (or a card's comment) as markdown – bold, italic, strike, lists, links, code; one newline
// = a line break, as typed. No headings ("##" is the notebook's section) and no pictures. Its own chunk: the notebook
// shows the plain text until it comes.

import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';

const PLUGINS = [remarkGfm, remarkBreaks];
const ALLOWED = ['p', 'br', 'strong', 'em', 'del', 'ul', 'ol', 'li', 'a', 'code', 'blockquote'];
const COMPONENTS: Components = {
  // a link opens beside the game; a tap on it must not open the row's menu
  a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer nofollow ugc" onClick={(e) => e.stopPropagation()} style={{ color: '#4fc3f7' }}>{children}</a>,
};

export default function NoteMd({ text }: { text: string }) {
  return (
    <div className="nb-md">
      <style>{CSS}</style>
      <ReactMarkdown remarkPlugins={PLUGINS} allowedElements={ALLOWED} unwrapDisallowed components={COMPONENTS}>{text}</ReactMarkdown>
    </div>
  );
}
const CSS = `
.nb-md p { margin: 0 0 .35em } .nb-md p:last-child { margin-bottom: 0 }
.nb-md ul, .nb-md ol { margin: .1em 0 .35em; padding-left: 1.3em } .nb-md ul { list-style: disc } .nb-md ol { list-style: decimal }
.nb-md li { display: list-item }
.nb-md code { font-family: ui-monospace, monospace; font-size: .92em; background: rgba(255,255,255,.08); padding: 0 .25em; border-radius: 3px }
.nb-md blockquote { margin: .2em 0; padding-left: .6em; border-left: 2px solid rgba(255,255,255,.25); opacity: .85 }
`;
