// The numbered frame of an interactive game (review_shots.go + the laptop worker): answer with
// numbers, the worker clicks them; Use takes the clean frame as the cover.

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { authedFetch } from '../../pocketbase/pocketbase';
import { errorText, triageSend } from './triageApi';

interface Shot { state: 'none' | 'ready' | 'working' | 'error'; frame: string; error: string; worker: boolean; }

async function frameFile(id: string, which: 'clean' | 'marked'): Promise<Blob> {
  const res = await authedFetch(`/api/triage/shot/${id}/${which}`, { method: 'GET', cache: 'no-store' });
  if (!res.ok) throw new Error(`Frame not loaded (${res.status})`);
  return res.blob();
}

export default function ShotPanel({ id, onUse }: { id: string; onUse: (cover: File) => void }) {
  const [shot, setShot] = useState<Shot | null>(null);
  const [marked, setMarked] = useState('');
  const [commands, setCommands] = useState('');
  const [error, setError] = useState('');

  const refresh = useCallback(() => triageSend<Shot>(`/api/triage/shot/${id}`)
    .then(setShot).catch((e) => setError(errorText(e))), [id]);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    if (shot?.state !== 'working') return undefined;
    const t = window.setTimeout(refresh, 2000);
    return () => window.clearTimeout(t);
  }, [shot, refresh]);

  const frame = shot?.frame ?? '';
  useEffect(() => {
    if (!frame) return undefined;
    let dead = false;
    let url = '';
    frameFile(id, 'marked').then((blob) => {
      if (dead) return;
      url = URL.createObjectURL(blob);
      setMarked(url);
    }).catch((e) => setError(errorText(e)));
    return () => { dead = true; if (url) URL.revokeObjectURL(url); };
  }, [id, frame]);

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    setError('');
    try {
      await triageSend(`/api/triage/shot/${id}`, { method: 'POST', body: { frame, commands } });
      setCommands('');
    } catch (err) {
      setError(errorText(err));
    }
    await refresh();
  };

  const use = () => {
    setError('');
    frameFile(id, 'clean').then((b) => onUse(new File([b], 'shot.webp', { type: 'image/webp' })))
      .catch((e) => setError(errorText(e)));
  };

  if (!shot) return error ? <p className="tg-err">{error}</p> : null;
  const busy = shot.state === 'working';
  const problem = error || (shot.state === 'error' ? shot.error : '');
  return (
    <div className="tg-left">
      {marked && <img className="tg-frame" src={marked} alt="numbered frame" />}
      <form className="tg-row" onSubmit={send}>
        {frame ? (
          <>
            <input aria-label="click" placeholder="3 4 down" value={commands} onChange={(e) => setCommands(e.target.value)} />
            <button type="submit" disabled={busy || !commands.trim()}>Go</button>
            <button type="button" disabled={busy} onClick={use}>Use</button>
          </>
        ) : (
          <button type="submit" disabled={busy || !shot.worker}>Shot</button>
        )}
        <span>{busy ? 'working' : shot.worker ? shot.state === 'ready' && 'ready' : 'no worker'}</span>
      </form>
      {problem && <p className="tg-err">{problem}</p>}
    </div>
  );
}
