// mdLine (game lab): a note / comment as markdown – the renderer is its own chunk; the plain text meanwhile
import { Suspense, lazy } from 'react';

const NoteMd = lazy(() => import('./NoteMd'));

export default function Md({ text }: { text: string }) {
  return <Suspense fallback={<span style={{ whiteSpace: 'pre-wrap' }}>{text}</span>}><NoteMd text={text} /></Suspense>;
}
