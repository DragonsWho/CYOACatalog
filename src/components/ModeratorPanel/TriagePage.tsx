// /moderator/triage: one game per screen, built for a browser agent that gets the whole page back as
// text after every action. Keep it that way: native controls, short labels, no tooltips or toasts,
// empty fields not rendered, the game iframe only between Play and Close.
// ?id=<queue id> &type=static|interactive &rating=sfw|nsfw|unknown

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PreparedCover, prepareCover } from '../ModTools/cover';
import ShotPanel from './ShotPanel';
import {
  TriageItem, TriageKind, TriageQueue, errorText, reviewFile, triageSend, useReviewFile,
} from './triageApi';

const KEEP = '';
const UPLOAD_MAX = 10 << 20;
const UPLOAD_TYPES = ['image/png', 'image/webp', 'image/jpeg'];
const REASONS = ['duplicate', 'not a game', 'broken', 'empty', 'other'];

const CSS = `
.tg{display:flex;gap:20px;padding:12px 0;height:100vh;box-sizing:border-box}
.tg button,.tg select,.tg input,.tg textarea{font:inherit;font-size:15px;background:#333;color:#eee;border:1px solid #666;border-radius:4px;padding:7px 14px}
.tg button{cursor:pointer}.tg button:disabled{opacity:.4;cursor:default}
.tg a{color:#90caf9;word-break:break-all}
.tg-cover{width:min(525px,calc((100vh - 110px) * .75));aspect-ratio:3/4;background:#222;object-fit:cover;display:block}
.tg-left{display:flex;flex-direction:column;gap:8px}.tg-left.play{flex:1}
.tg-frame{width:min(525px,calc((100vh - 110px) * .75));aspect-ratio:3/4;display:block}
.tg-left.beside{width:330px}.tg-left.beside .tg-cover{width:100%}
.tg-left iframe{flex:1;width:100%;border:0}
.tg-side{width:420px;display:flex;flex-direction:column;gap:10px;align-items:flex-start;overflow:auto}
.tg-side h1{font-size:20px;margin:0}.tg-side p{margin:0}
.tg-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.tg-side textarea{width:100%;box-sizing:border-box}
.tg-err{color:#ff8a80}
`;

export default function TriagePage() {
  const [params, setParams] = useSearchParams();
  const type = params.get('type') || '';
  const rating = params.get('rating') || '';
  const wanted = params.get('id') || '';

  const [queue, setQueue] = useState<TriageQueue | null>(null);
  const [item, setItem] = useState<TriageItem | null>(null);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [page, setPage] = useState(KEEP);
  const [top, setTop] = useState(0);
  // A ready-made cover chosen from disk; wins over the page picker.
  const [upload, setUpload] = useState<(PreparedCover & { url: string }) | null>(null);
  useEffect(() => () => { if (upload) URL.revokeObjectURL(upload.url); }, [upload]);
  const history = useRef<string[]>([]);
  const skipped = useRef<string[]>([]);

  const show = useCallback((id: string) => {
    setParams((p) => {
      const next = new URLSearchParams(p);
      if (id) next.set('id', id); else next.delete('id');
      return next;
    }, { replace: true });
  }, [setParams]);

  // Skipped games go to the back of the line.
  const nextId = (ids: string[], current: string) => {
    const open = ids.filter((i) => i !== current);
    return open.find((i) => !skipped.current.includes(i)) ?? skipped.current.find((i) => open.includes(i)) ?? '';
  };

  const loadQueue = useCallback(async () => {
    const q = await triageSend<TriageQueue>(`/api/triage/queue?type=${type}&rating=${rating}`);
    setQueue(q);
    return q;
  }, [type, rating]);

  useEffect(() => { loadQueue().catch((e) => setError(errorText(e))); }, [loadQueue]);

  useEffect(() => {
    if (!wanted && queue?.ids.length) show(nextId(queue.ids, ''));
  }, [wanted, queue, show]);

  const openRef = useRef('');
  const load = useCallback(async (id: string) => {
    const it = await triageSend<TriageItem>(`/api/triage/item/${id}`);
    if (openRef.current !== id) return;
    setItem(it);
    // the cover a game already has stays; the first page only fills an empty one
    setPage(it.static && !it.image ? it.pages[0]?.name ?? KEEP : KEEP);
    setTop(0);
    setNote(it.flag?.note ?? '');
    setReason(it.flag?.reason ?? '');
  }, []);

  useEffect(() => {
    openRef.current = wanted;
    setItem(null);
    setPlaying(false);
    setError('');
    setStale(false);
    setUpload(null);
    setNote('');
    setReason('');
    if (wanted) load(wanted).catch((e) => setError(errorText(e)));
  }, [wanted, load]);

  const chosen = item?.pages.find((p) => p.name === page);
  const shownName = item ? (chosen ? chosen.preview || chosen.name : item.image) : '';
  const cover = useReviewFile(item?.id ?? '', shownName);

  const chooseFile = async (file?: File) => {
    setUpload(null);
    if (!file) return;
    if (!UPLOAD_TYPES.includes(file.type) || file.size > UPLOAD_MAX) { setError('PNG, WebP or JPEG up to 10 MB.'); return; }
    setError('');
    const forId = openRef.current;
    try {
      // same 960×1280 encoder as every cover: a 3:4 picture is only resized, never cropped
      const made = await prepareCover(file);
      if (openRef.current !== forId) return;
      setUpload({ ...made, url: URL.createObjectURL(made.blob) });
      setPlaying(false);
    } catch (e) {
      setError(errorText(e));
    }
  };

  const go = (id: string) => {
    if (item) history.current.push(item.id);
    show(id);
  };

  const verdict = async (kind: TriageKind) => {
    if (!item || busy) return;
    if (kind === 'junk' && !reason) { setError('Pick a junk reason.'); return; }
    if (kind === 'escalate' && !note.trim()) { setError('Doubt needs a note.'); return; }
    setBusy(true);
    setError('');
    setStale(false);
    try {
      const form = new FormData();
      form.set('kind', kind);
      form.set('updated', item.updated);
      form.set('note', note.trim());
      form.set('reason', reason);
      if (upload) {
        form.set('image', upload.blob, 'cover.webp');
        form.set('image_base64', upload.placeholder);
        form.set('page', 'upload');
      } else if (chosen && kind !== 'junk') {
        const made = await prepareCover(await reviewFile(item.id, chosen.name), top / 100);
        form.set('image', made.blob, 'cover.webp');
        form.set('image_base64', made.placeholder);
        form.set('page', chosen.name);
      }
      await triageSend(`/api/triage/item/${item.id}`, { method: 'POST', body: form });
      skipped.current = skipped.current.filter((i) => i !== item.id);
      const q = await loadQueue();
      go(nextId(q.ids, item.id));
    } catch (e) {
      setError(errorText(e));
      setStale((e as { status?: number }).status === 409);
    } finally {
      setBusy(false);
    }
  };

  const skip = () => {
    if (!item || !queue) return;
    skipped.current = [...skipped.current.filter((i) => i !== item.id), item.id];
    go(nextId(queue.ids, item.id));
  };

  const prev = () => {
    const id = history.current.pop();
    if (id) show(id);
  };

  // A refusal because the row changed is cured by reading it again; note and reason stay.
  const reload = () => {
    if (!item) return;
    const kept = { note, reason };
    setError('');
    setStale(false);
    load(item.id).then(() => { setNote(kept.note); setReason(kept.reason); })
      .catch((e) => setError(errorText(e)));
  };

  if (!item) {
    return (
      <div className="tg">
        <style>{CSS}</style>
        <div className="tg-side">
          {error && <p className="tg-err">{error}</p>}
          {!wanted && queue && !queue.ids.length && <p>Nothing left. {queue.done}/{queue.total}</p>}
          {!error && (wanted || !queue) && <p>Loading</p>}
          {wanted && error && <button type="button" onClick={() => show('')}>Next</button>}
          {!wanted && history.current.length > 0 && <button type="button" onClick={prev}>Prev</button>}
        </div>
      </div>
    );
  }

  const shoots = !item.static && !!item.play && item.state === 'awaiting_review';

  return (
    <div className="tg">
      <style>{CSS}</style>
      {shoots && !playing && <ShotPanel key={item.id} id={item.id} onUse={chooseFile} />}
      <div className={playing ? 'tg-left play' : shoots ? 'tg-left beside' : 'tg-left'}>
        {playing ? (
          <iframe key={item.id} src={item.play} title="game" sandbox="allow-scripts allow-same-origin allow-popups" />
        ) : upload ? (
          <img className="tg-cover" src={upload.url} alt="new cover" />
        ) : cover ? (
          <img className="tg-cover" src={cover} alt="cover" style={{ objectPosition: `50% ${chosen ? top : 0}%` }} />
        ) : (
          <div className="tg-cover">{shownName ? '' : 'No cover'}</div>
        )}
        <div className="tg-row">
          {!item.static && item.play && (
            <button type="button" onClick={() => setPlaying(!playing)}>{playing ? 'Close' : 'Play'}</button>
          )}
          {item.play && <a href={item.play} target="_blank" rel="noopener noreferrer">Open</a>}
          <label>
            Cover{' '}
            <input key={item.id} type="file" accept={UPLOAD_TYPES.join(',')} disabled={busy}
              onChange={(e) => chooseFile(e.target.files?.[0])} />
          </label>
          {item.static && item.pages.length > 0 && (
            <>
              <select aria-label="page" value={page} onChange={(e) => { setPage(e.target.value); setTop(0); setUpload(null); }}>
                {item.image && <option value={KEEP}>current cover</option>}
                {item.pages.map((p, i) => <option key={p.name} value={p.name}>page {i + 1}</option>)}
              </select>
              {chosen && !upload && (
                <input type="range" aria-label="shift" min={0} max={100} value={top}
                  onChange={(e) => setTop(Number(e.target.value))} />
              )}
            </>
          )}
        </div>
      </div>
      <div className="tg-side">
        <p>{queue ? `${queue.done}/${queue.total}` : ''}</p>
        <h1>{item.title}</h1>
        {item.author && <p>{item.author}</p>}
        {item.link && <a href={item.link} target="_blank" rel="noopener noreferrer">{item.link}</a>}
        {(item.static || item.rating) && (
          <p>{[item.static && `${item.pages.length} pages`, item.rating].filter(Boolean).join(' · ')}</p>
        )}
        {item.dedup_note && <p>{item.dedup_note}</p>}
        {item.flag && <p>Marked {item.flag.kind} by {item.flag.by}</p>}
        {item.state !== 'awaiting_review' && <p>State: {item.state}</p>}
        <textarea aria-label="note" placeholder="note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="tg-row">
          <button type="button" disabled={busy} onClick={() => verdict('ready')}>Ready</button>
          <button type="button" disabled={busy} onClick={() => verdict('escalate')}>Doubt</button>
        </div>
        <div className="tg-row">
          <select aria-label="junk reason" value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">reason</option>
            {REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
          <button type="button" disabled={busy} onClick={() => verdict('junk')}>Junk</button>
        </div>
        <div className="tg-row">
          <button type="button" disabled={busy || !history.current.length} onClick={prev}>Prev</button>
          <button type="button" disabled={busy} onClick={skip}>Skip</button>
        </div>
        {error && <p className="tg-err">{error}</p>}
        {stale && <button type="button" onClick={reload}>Reload</button>}
      </div>
    </div>
  );
}
