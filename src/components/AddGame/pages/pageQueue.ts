// One page at a time through one worker. Several decoded 2000×15000 pages at once is gigabytes of
// RAM; the old form started every page the moment it was picked. The worker is dropped after a
// short idle so its WebAssembly heap (grown to the largest page) goes back to the system.

import type { PagePart } from './pageCore';
import type { PageJob, PageReply } from './pageWorker';

export type { PagePart };

const IDLE_MS = 15_000;

let worker: Worker | null = null;
let workerBroken = false;
let workerAnswered = false; // a worker that never answered failed to start, not on a page
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let nextId = 1;
let chain: Promise<unknown> = Promise.resolve();
type Waiter = { file: Blob; split: boolean; resolve: (p: PagePart[]) => void; reject: (e: Error) => void };
const waiting = new Map<number, Waiter>();

const inline = (file: Blob, split: boolean) => import('./pageCore').then((m) => m.processPageCore(file, { split }));

function getWorker(): Worker | null {
  if (workerBroken) return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./pageWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    workerBroken = true;
    return null;
  }
  worker.onmessage = (e: MessageEvent<PageReply>) => {
    workerAnswered = true;
    const w = waiting.get(e.data.id);
    if (!w) return;
    waiting.delete(e.data.id);
    if ('error' in e.data) w.reject(new Error(e.data.error));
    else w.resolve(e.data.parts);
  };
  worker.onerror = (e) => {
    // A crashed worker (out of memory on a huge page, failed module load) fails its job; the next
    // job gets a fresh worker – or runs inline if the worker never started.
    e.preventDefault();
    const jobs = [...waiting.values()];
    waiting.clear();
    worker?.terminate();
    worker = null;
    if (!workerAnswered) {
      workerBroken = true;
      console.warn('[pageQueue] worker failed to start, compressing on the page instead:', e.message);
      jobs.forEach((w) => inline(w.file, w.split).then(w.resolve, w.reject));
      return;
    }
    const err = new Error('The browser ran out of memory compressing this page. Try a smaller image, or close other tabs.');
    jobs.forEach((w) => w.reject(err));
  };
  return worker;
}

function runOne(file: Blob, split: boolean): Promise<PagePart[]> {
  clearTimeout(idleTimer);
  const w = getWorker();
  if (!w) return inline(file, split);
  return new Promise<PagePart[]>((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { file, split, resolve, reject });
    w.postMessage({ id, file, split } satisfies PageJob);
  });
}

function scheduleIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (waiting.size === 0 && worker) {
      worker.terminate();
      worker = null;
    }
  }, IDLE_MS);
}

/** Queue a page for compression; resolves with its part(s) in queue order. */
export function processPage(file: Blob, opts: { split?: boolean } = {}): Promise<PagePart[]> {
  const job = chain.then(() => runOne(file, !!opts.split));
  chain = job.catch(() => undefined).finally(scheduleIdle);
  return job;
}
