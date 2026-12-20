/// <reference lib="webworker" />
// Page compression off the main thread: a 30-megapixel lossless encode takes seconds and used to
// freeze the whole tab (all pages were encoded at once, in the page itself).

import { processPageCore, type PagePart } from './pageCore';

export type PageJob = { id: number; file: Blob };
export type PageReply = { id: number; parts: PagePart[] } | { id: number; error: string };

self.onmessage = async (e: MessageEvent<PageJob>) => {
  const { id, file } = e.data;
  try {
    const parts = await processPageCore(file);
    (self as DedicatedWorkerGlobalScope).postMessage({ id, parts } satisfies PageReply);
  } catch (err) {
    (self as DedicatedWorkerGlobalScope).postMessage({ id, error: err instanceof Error ? err.message : String(err) } satisfies PageReply);
  }
};
