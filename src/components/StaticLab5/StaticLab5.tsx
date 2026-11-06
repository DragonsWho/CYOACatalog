import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Card, Sheet, LabState, initialState, remaining, uid, clamp, parsePack, storage } from './model';
import { useTheme } from '@mui/material/styles';
import './static-lab-5.css';
import LabNav from '../StaticViewer/LabNav';

const symbols = ['✧', '◇', '❋', '⌂', '◷', '↟'];
type Mode = 'play' | 'edit';
type Panel = 'build' | 'journal' | 'cards';
type Drag = {
  pointer: number;
  id: string;
  type: string;
  startX: number;
  startY: number;
  card: Card;
  rect: DOMRect;
  before: LabState;
};
function download(state: LabState) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'static-lab-review-pack.json';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export default function StaticLab5() {
  const theme = useTheme();
  const [state, setState] = useState<LabState>(initialState);
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState('Opening workspace…');
  const [mode, setMode] = useState<Mode>('play');
  const [panel, setPanel] = useState<Panel>('build');
  const [page, setPage] = useState(0);
  const [active, setActive] = useState<string | null>(null);
  const [overlay, setOverlay] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [mobilePanel, setMobilePanel] = useState(false);
  const [library, setLibrary] = useState(false);
  const [message, setMessage] = useState('');
  const [note, setNote] = useState('');
  const [dice, setDice] = useState('1d20');
  const [history, setHistory] = useState<LabState[]>([]);
  const [drawing, setDrawing] = useState(false);
  const [draft, setDraft] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const modalRef = useRef<HTMLElement>(null);
  const drag = useRef<Drag | null>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const packInput = useRef<HTMLInputElement>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const sheet = state.sheets[page] || state.sheets[0];
  const allCards = state.sheets.flatMap((s) => s.cards);
  const chosen = allCards.filter((c) => state.selected.includes(c.id));
  const current = sheet.cards.find((c) => c.id === active);
  const points = remaining(state);
  const reviewed = allCards.filter((c) => c.checked).length;

  useEffect(() => {
    let alive = true;
    storage('read')
      .then((s) => {
        if (alive && s) setState(parsePack(s));
      })
      .catch(() => {
        if (alive) setSaved('Storage unavailable · export to keep your work');
      })
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!loaded) return;
    setSaved('Saving…');
    const timer = setTimeout(() => {
      storage('write', state)
        .then(() => setSaved('Saved on this device'))
        .catch(() => setSaved('Save failed · export to keep your work'));
    }, 400);
    return () => clearTimeout(timer);
  }, [loaded, state]);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), 4500);
    return () => clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    const old = document.title;
    document.title = 'Willow Studio · Static Lab 5 · CYOA.CAFE';
    return () => {
      document.title = old;
    };
  }, []);
  useEffect(() => {
    if (!library) return;
    const previous = document.activeElement as HTMLElement | null;
    modalRef.current?.querySelector<HTMLElement>('button')?.focus();
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') setLibrary(false);
      if (e.key !== 'Tab') return;
      const items = Array.from(
        modalRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input, select, textarea, a[href]') ||
          [],
      );
      const first = items[0],
        last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    }
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      previous?.focus();
    };
  }, [library]);
  function remember() {
    setHistory((h) => [...h.slice(-39), stateRef.current]);
  }
  function updateCard(patch: Partial<Card>, id = active) {
    setState((s) => ({
      ...s,
      sheets: s.sheets.map((p) => ({ ...p, cards: p.cards.map((c) => (c.id === id ? { ...c, ...patch } : c)) })),
    }));
  }
  function entry(text: string, kind: 'choice' | 'note' | 'roll') {
    return { id: uid(), text, kind, time: new Date().toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' }) };
  }
  function toggle(c: Card) {
    const selected = state.selected.includes(c.id);
    if (!selected && c.cost > points) {
      setActive(c.id);
      setMessage(`You need ${c.cost - points} more points for ${c.name}.`);
      return;
    }
    setState((s) => ({
      ...s,
      selected: selected ? s.selected.filter((id) => id !== c.id) : [...s.selected, c.id],
      log: [
        entry(
          `${selected ? 'Removed' : 'Chose'} ${c.name} (${c.cost < 0 ? '+' + -c.cost : '−' + c.cost} points)`,
          'choice',
        ),
        ...s.log,
      ],
    }));
  }
  function roll() {
    const match = /^(\d{1,2})d(\d{1,4})([+-]\d{1,4})?$/i.exec(dice.trim());
    if (!match || +match[1] < 1 || +match[1] > 50 || +match[2] < 2 || +match[2] > 1000) {
      setMessage('Use dice like 1d20, 2d6, or 2d6+3 (up to 50 dice).');
      return;
    }
    const values = Array.from(
      { length: +match[1] },
      () => Math.floor((crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296) * +match[2]) + 1,
    );
    const total = values.reduce((a, b) => a + b, 0) + +(match[3] || 0);
    setState((s) => ({
      ...s,
      log: [entry(`${dice} → ${total} · [${values.join(', ')}]${match[3] || ''}`, 'roll'), ...s.log],
    }));
    setMessage(`Rolled ${dice}: ${total}`);
  }
  function startDrag(e: PointerEvent, c: Card, type: string) {
    if (mode !== 'edit' || drawing || !sheetRef.current) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setActive(c.id);
    drag.current = {
      pointer: e.pointerId,
      id: c.id,
      type,
      startX: e.clientX,
      startY: e.clientY,
      card: { ...c },
      rect: sheetRef.current.getBoundingClientRect(),
      before: stateRef.current,
    };
  }
  function moveDrag(e: PointerEvent) {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    const dx = ((e.clientX - d.startX) / d.rect.width) * 100,
      dy = ((e.clientY - d.startY) / d.rect.height) * 100;
    const c = d.card;
    if (d.type === 'move')
      updateCard({ x: clamp(c.x + dx, 0, 100 - c.w), y: clamp(c.y + dy, 0, 100 - c.h), checked: false }, c.id);
    else {
      let left = c.x,
        top = c.y,
        right = c.x + c.w,
        bottom = c.y + c.h;
      if (d.type.includes('w')) left = clamp(c.x + dx, 0, right - 1);
      if (d.type.includes('e')) right = clamp(c.x + c.w + dx, left + 1, 100);
      if (d.type.includes('n')) top = clamp(c.y + dy, 0, bottom - 1);
      if (d.type.includes('s')) bottom = clamp(c.y + c.h + dy, top + 1, 100);
      updateCard({ x: left, y: top, w: right - left, h: bottom - top, checked: false }, c.id);
    }
  }
  function endDrag() {
    const d = drag.current;
    if (d && JSON.stringify(d.before) !== JSON.stringify(stateRef.current))
      setHistory((h) => [...h.slice(-39), d.before]);
    drag.current = null;
  }
  function point(e: PointerEvent) {
    const r = sheetRef.current!.getBoundingClientRect();
    return {
      x: clamp(((e.clientX - r.left) / r.width) * 100, 0, 100),
      y: clamp(((e.clientY - r.top) / r.height) * 100, 0, 100),
    };
  }
  function drawStart(e: PointerEvent) {
    if (!drawing) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = point(e);
    setDraft({ ...p, w: 0, h: 0 });
  }
  const drawOrigin = useRef<{ x: number; y: number } | null>(null);
  function drawMove(e: PointerEvent) {
    if (!draft || !drawing) return;
    const p = point(e);
    const o = drawOrigin.current!;
    setDraft({ x: Math.min(o.x, p.x), y: Math.min(o.y, p.y), w: Math.abs(p.x - o.x), h: Math.abs(p.y - o.y) });
  }
  function drawEnd() {
    if (!draft) return;
    if (draft.w >= 2 && draft.h >= 2) {
      remember();
      const c: Card = { ...draft, id: uid(), name: 'New card', cost: 0, text: '', translation: '', checked: false };
      setState((s) => ({
        ...s,
        sheets: s.sheets.map((p) => (p.id === sheet.id ? { ...p, cards: [...p.cards, c] } : p)),
      }));
      setActive(c.id);
      setMobilePanel(true);
    } else setMessage('Draw a larger box, or use Add centered card.');
    setDraft(null);
    setDrawing(false);
    drawOrigin.current = null;
  }
  function addCentered() {
    remember();
    const c: Card = {
      id: uid(),
      name: 'New card',
      text: '',
      translation: '',
      cost: 0,
      x: 25,
      y: 35,
      w: 50,
      h: 20,
      checked: false,
    };
    setState((s) => ({
      ...s,
      sheets: s.sheets.map((p) => (p.id === sheet.id ? { ...p, cards: [...p.cards, c] } : p)),
    }));
    setActive(c.id);
  }
  async function importImages(files: FileList | null) {
    if (!files?.length) return;
    try {
      if (state.sheets.length + files.length > 30) throw new Error('Maximum 30 pages per workspace.');
      const sheets: Sheet[] = [];
      for (const file of Array.from(files)) {
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 15 * 1024 * 1024)
          throw new Error('Choose PNG, JPG, or WebP images under 15 MB each.');
        const image = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result));
          r.onerror = reject;
          r.readAsDataURL(file);
        });
        await new Promise<void>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('This image could not be decoded.'));
          img.src = image;
        });
        sheets.push({ id: uid(), image, name: file.name.replace(/\.[^.]+$/, ''), cards: [] });
      }
      remember();
      setPage(state.sheets.length);
      setState((s) => ({ ...s, sheets: [...s.sheets, ...sheets] }));
      setActive(null);
      setMode('edit');
      setPanel('cards');
      setLibrary(false);
      setMessage('Pages added. Draw a box around each choice to make it playable.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not read images.');
    }
  }
  async function importPack(file?: File) {
    if (!file) return;
    try {
      if (file.size > 100 * 1024 * 1024) throw new Error('Pack is too large (100 MB maximum).');
      const next = parsePack(JSON.parse(await file.text()));
      remember();
      setState(next);
      setPage(0);
      setActive(null);
      setLibrary(false);
      setMessage('Review pack opened. Previous workspace is available with Undo.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not open review pack.');
    }
  }
  function changeMode(next: Mode) {
    setMode(next);
    setDrawing(false);
    setDraft(null);
    setPanel(next === 'edit' ? 'cards' : 'build');
    setActive(null);
  }
  function undo() {
    const prev = history[history.length - 1];
    if (!prev) return;
    setState(prev);
    setHistory((h) => h.slice(0, -1));
    setPage((p) => clamp(p, 0, prev.sheets.length - 1));
    setActive((id) => (prev.sheets.some((p) => p.cards.some((c) => c.id === id)) ? id : null));
    setDrawing(false);
  }

  if (!loaded)
    return (
      <div className="sl5">
        <p role="status">Opening your workspace…</p>
      </div>
    );
  return (
    <div className="sl5" style={{ '--ink': theme.palette.text.primary, '--muted': theme.palette.text.secondary, '--green': theme.palette.primary.main, '--line': theme.palette.divider, '--bg': theme.palette.background.default, '--panel': theme.palette.background.paper } as React.CSSProperties}>
      <LabNav current={5} />
      <header className="sl5-header">
        <a href="/" className="sl5-brand">
          <span>❋</span> Static viewer <small> / LAB 05</small>
        </a>
        <span className="sl5-lab">
          LAB 05 <i /> Private preview
        </span>
        <button onClick={() => setLibrary(true)} className="sl5-library">
          Open workspace <span>↗</span>
        </button>
      </header>
      <div className="sl5-titlebar">
        <div>
          <span className="sl5-eyebrow">AN INTERACTIVE STATIC ADVENTURE</span>
          <h1>{state.title}</h1>
          <p>Read a little. Make a choice. See where it takes you.</p>
        </div>
        <div className="sl5-title-actions">
          <div className="sl5-mode" aria-label="Workspace mode">
            <button className={mode === 'play' ? 'active' : ''} onClick={() => changeMode('play')}>
              ◈ Play
            </button>
            <button className={mode === 'edit' ? 'active' : ''} onClick={() => changeMode('edit')}>
              ⌗ Improve cards
            </button>
          </div>
          <span className="sl5-save">{saved}</span>
        </div>
      </div>
      <div className="sl5-layout">
        <section className="sl5-reader" aria-label="Game viewer">
          <div className="sl5-toolbar">
            <div className="sl5-page-control">
              <button
                aria-label="Previous page"
                disabled={page === 0}
                onClick={() => {
                  setPage((p) => p - 1);
                  setActive(null);
                }}
              >
                ‹
              </button>
              <span>
                Page {page + 1} <em>/ {state.sheets.length}</em>
              </span>
              <button
                aria-label="Next page"
                disabled={page >= state.sheets.length - 1}
                onClick={() => {
                  setPage((p) => p + 1);
                  setActive(null);
                }}
              >
                ›
              </button>
            </div>
            <div className="sl5-view-tools">
              <button aria-pressed={overlay} className={overlay ? 'on' : ''} onClick={() => setOverlay((o) => !o)}>
                文 <span>Translation</span>
              </button>
              <span className="sl5-divider" />
              <button aria-label="Zoom out" disabled={zoom <= 60} onClick={() => setZoom((z) => z - 20)}>
                −
              </button>
              <button onClick={() => setZoom(100)} title="Fit page">
                {zoom}%
              </button>
              <button aria-label="Zoom in" disabled={zoom >= 200} onClick={() => setZoom((z) => z + 20)}>
                +
              </button>
            </div>
          </div>
          <div className={`sl5-guidance ${mode === 'edit' ? 'editing' : ''}`}>
            <span>{mode === 'play' ? '✧' : '⌗'}</span>
            <div>
              {mode === 'play' ? (
                <>
                  Tap a card to choose it. <small>Your points update automatically.</small>
                </>
              ) : (
                <>
                  {drawing
                    ? 'Draw around a choice. Drag in any direction.'
                    : 'Select a card. Drag its edges to fit the artwork.'}{' '}
                  <small>Or use the precise controls in the card panel.</small>
                </>
              )}
            </div>
            {mode === 'edit' && (
              <button
                onClick={() => {
                  setDrawing((d) => !d);
                  setMobilePanel(false);
                }}
              >
                {drawing ? 'Cancel' : '+ Draw card'}
              </button>
            )}
          </div>
          <div className="sl5-canvas-scroll">
            <div style={{ width: `${zoom}%` }} className="sl5-sheet-width">
              <div
                ref={sheetRef}
                className={`sl5-sheet ${sheet.image ? 'uploaded' : 'demo'} ${drawing ? 'drawing' : ''}`}
                onPointerDown={(e) => {
                  if (drawing) drawOrigin.current = point(e);
                  drawStart(e);
                }}
                onPointerMove={drawMove}
                onPointerUp={drawEnd}
                onPointerCancel={() => {
                  setDraft(null);
                  setDrawing(false);
                }}
              >
                {sheet.image ? (
                  <img className="sl5-source" src={sheet.image} alt={sheet.name} draggable={false} />
                ) : (
                  <>
                    <div className="sl5-demo-intro">
                      <div className="sl5-demo-kicker">A SMALL CYOA ABOUT STARTING OVER</div>
                      <svg viewBox="0 0 600 150" aria-hidden="true">
                        <path d="M0 140L100 62L168 123L283 15L384 116L463 44L600 140Z" fill="#aebcac" />
                        <path d="M0 145L169 91L235 138L356 65L488 145Z" fill="#6f8678" />
                        <path d="M276 145Q303 95 334 145" fill="#ded8bb" />
                        <circle cx="423" cy="29" r="16" fill="#c4a76b" />
                        <path
                          d="M307 130V56M307 82Q263 65 270 31Q303 13 309 57Q334 13 355 39Q356 72 307 86"
                          fill="none"
                          stroke="#364e40"
                          strokeWidth="5"
                        />
                      </svg>
                      <h2>
                        The Willow
                        <br />
                        <i>Between Worlds</i>
                      </h2>
                      <p>
                        A door appears where no door should be.
                        <br />
                        On the other side, a life you haven’t lived yet.
                      </p>
                      <div className="sl5-demo-rule">
                        Begin with <b>12 points.</b> Choose the gifts you bring along.
                      </div>
                    </div>
                    {initialState().sheets[0].cards.map((c, i) => (
                      <div
                        key={c.id}
                        className="sl5-art-card"
                        style={{ left: `${c.x}%`, top: `${c.y}%`, width: `${c.w}%`, height: `${c.h}%` }}
                      >
                        <div className={`sl5-card-art art-${i}`}>
                          <span>{symbols[i]}</span>
                          <svg viewBox="0 0 240 80" aria-hidden="true">
                            <path d="M0 80L65 20L110 60L180 5L240 80Z" />
                            <path d="M0 80L100 45L150 70L210 35L240 80Z" />
                          </svg>
                        </div>
                        <div className="sl5-art-copy">
                          <h3>{c.name}</h3>
                          <span className="sl5-art-cost">{c.cost < 0 ? '+2 points' : `${c.cost} points`}</span>
                          <p>{c.text}</p>
                        </div>
                      </div>
                    ))}
                    <div className="sl5-demo-footer">
                      YOUR STORY STARTS WITH A SINGLE CHOICE. <span>✧</span> TAKE YOUR TIME.
                    </div>
                  </>
                )}
                {sheet.cards.map((c, i) => (
                  <div
                    key={c.id}
                    className={`sl5-region ${state.selected.includes(c.id) ? 'selected' : ''} ${active === c.id ? 'focused' : ''} ${mode === 'edit' ? 'editable' : ''}`}
                    style={{ left: `${c.x}%`, top: `${c.y}%`, width: `${c.w}%`, height: `${c.h}%` }}
                    onPointerDown={(e) => startDrag(e, c, 'move')}
                    onPointerMove={moveDrag}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                  >
                    {mode === 'play' ? (
                      <button
                        className="sl5-choice-hit"
                        aria-label={`${state.selected.includes(c.id) ? 'Remove' : 'Choose'} ${c.name}`}
                        aria-pressed={state.selected.includes(c.id)}
                        onClick={() => toggle(c)}
                      >
                        {overlay && c.translation && (
                          <span className="sl5-translation">
                            <b>{c.name}</b>
                            <span>{c.translation}</span>
                            <em>{c.cost < 0 ? '+' + -c.cost : c.cost} points</em>
                          </span>
                        )}
                        <span className="sl5-choice-marker">{state.selected.includes(c.id) ? '✓' : '+'}</span>
                      </button>
                    ) : (
                      <>
                        <button
                          className="sl5-region-label"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={() => {
                            setActive(c.id);
                            setMobilePanel(true);
                          }}
                        >
                          {String(i + 1).padStart(2, '0')} · {c.name} {c.checked ? '✓' : ''}
                        </button>
                        {active === c.id &&
                          ['nw', 'ne', 'sw', 'se'].map((handle) => (
                            <button
                              key={handle}
                              aria-label={`Resize ${handle} corner`}
                              className={`sl5-handle ${handle}`}
                              onPointerDown={(e) => startDrag(e, c, handle)}
                            />
                          ))}
                      </>
                    )}
                  </div>
                ))}
                {draft && (
                  <div
                    className="sl5-draft"
                    style={{ left: `${draft.x}%`, top: `${draft.y}%`, width: `${draft.w}%`, height: `${draft.h}%` }}
                  />
                )}
              </div>
            </div>
          </div>
          <div className="sl5-reader-footer">
            <span>
              {sheet.name} <span>·</span> {sheet.cards.length} cards
            </span>
            <button
              onClick={() => {
                setMessage('Workspace exported with pages, card boundaries, translations, and your build.');
                download(state);
              }}
            >
              ↓ Export workspace
            </button>
          </div>
        </section>
        <aside className={`sl5-sidebar ${mobilePanel ? 'mobile-open' : ''}`} aria-label="Adventure tools">
          <div className="sl5-mobile-panel-head">
            <b>{mode === 'edit' ? 'Improve cards' : 'Adventure tools'}</b>
            <button aria-label="Close tools" onClick={() => setMobilePanel(false)}>
              ×
            </button>
          </div>
          <div className="sl5-tabs" role="tablist">
            {(mode === 'edit' ? ['cards', 'build', 'journal'] : ['build', 'journal']).map((p) => (
              <button key={p} role="tab" aria-selected={panel === p} onClick={() => setPanel(p as Panel)}>
                {p === 'build' ? 'My build' : p === 'journal' ? 'Journal' : 'Card editor'}
                {p === 'build' && chosen.length > 0 && <span>{chosen.length}</span>}
              </button>
            ))}
          </div>
          <div className="sl5-panel">
            {panel === 'build' && (
              <>
                <div className="sl5-points">
                  <span>YOUR ADVENTURE BUDGET</span>
                  <div>
                    <strong className={points < 0 ? 'negative' : ''}>{points}</strong>
                    <span>
                      points left<small>of {state.budget + state.adjustment} available</small>
                    </span>
                    <span className="sl5-points-icon">✧</span>
                  </div>
                  <div className="sl5-budget-track">
                    <i
                      style={{
                        width: `${clamp((points / Math.max(1, state.budget + state.adjustment)) * 100, 0, 100)}%`,
                      }}
                    />
                  </div>
                </div>
                <details className="sl5-budget-settings">
                  <summary>
                    Adjust budget <span>⌄</span>
                  </summary>
                  <label>
                    Starting points
                    <input
                      type="number"
                      value={state.budget}
                      onChange={(e) => setState((s) => ({ ...s, budget: Number(e.target.value) }))}
                    />
                  </label>
                  <label>
                    Manual adjustment
                    <input
                      type="number"
                      value={state.adjustment}
                      onChange={(e) => setState((s) => ({ ...s, adjustment: Number(e.target.value) }))}
                    />
                  </label>
                  <small>Use adjustments for bonuses or rules the cards don’t cover.</small>
                </details>
                <div className="sl5-section-heading">
                  <h2>Your choices</h2>
                  <span>{chosen.length} selected</span>
                </div>
                {!chosen.length ? (
                  <div className="sl5-empty">
                    <span>◇</span>
                    <h3>A blank page. A new you.</h3>
                    <p>
                      Choose a gift on the game sheet.
                      <br />
                      Your adventure will take shape here.
                    </p>
                  </div>
                ) : (
                  <div className="sl5-chosen-list">
                    {chosen.map((c) => (
                      <div key={c.id}>
                        <span className="sl5-chosen-icon">✧</span>
                        <div>
                          <b>{c.name}</b>
                          <small>{c.cost < 0 ? 'Gives points' : 'Gift'}</small>
                        </div>
                        <strong>{c.cost < 0 ? '+' + -c.cost : '−' + c.cost}</strong>
                        <button aria-label={`Remove ${c.name} from build`} onClick={() => toggle(c)}>
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {points < 0 && (
                  <p className="sl5-warning">Your build is over budget. Remove a choice or adjust your budget.</p>
                )}
                <div className="sl5-dice">
                  <div className="sl5-section-heading">
                    <h2>A little fate</h2>
                    <span>♧</span>
                  </div>
                  <p>When the story calls for a roll.</p>
                  <div className="sl5-dice-presets">
                    {['1d6', '2d6', '1d20', '1d100'].map((d) => (
                      <button key={d} className={dice === d ? 'on' : ''} onClick={() => setDice(d)}>
                        {d}
                      </button>
                    ))}
                  </div>
                  <div className="sl5-roll-row">
                    <input
                      aria-label="Dice expression"
                      value={dice}
                      onChange={(e) => setDice(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') roll();
                      }}
                    />
                    <button className="sl5-primary" onClick={roll}>
                      Roll dice ↗
                    </button>
                  </div>
                  <small>Rolls are saved in your journal.</small>
                </div>
                <button
                  className="sl5-export-build"
                  onClick={() => {
                    download(state);
                    setMessage('Build exported. Open it later with Open review pack.');
                  }}
                >
                  ↓ Save a copy of my adventure
                </button>
              </>
            )}
            {panel === 'journal' && (
              <>
                <div className="sl5-section-heading">
                  <h2>Adventure journal</h2>
                  <span>{state.log.length} entries</span>
                </div>
                <p className="sl5-muted">Your choices, rolls, and little discoveries.</p>
                <textarea
                  aria-label="Journal note"
                  placeholder="What happened on your journey?"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  rows={3}
                />
                <button
                  className="sl5-primary sl5-wide"
                  disabled={!note.trim()}
                  onClick={() => {
                    setState((s) => ({ ...s, log: [entry(note.trim(), 'note'), ...s.log] }));
                    setNote('');
                  }}
                >
                  + Add note
                </button>
                <div className="sl5-log">
                  {state.log.length === 0 && (
                    <div className="sl5-empty">
                      <span>≋</span>
                      <p>Your first choice or roll starts the story.</p>
                    </div>
                  )}
                  {state.log.map((e) => (
                    <article key={e.id}>
                      <span>{e.kind === 'roll' ? '⚄' : e.kind === 'note' ? '≋' : '◇'}</span>
                      <div>
                        <small>
                          {e.kind.toUpperCase()} · {e.time}
                        </small>
                        <p>{e.text}</p>
                      </div>
                      <button
                        aria-label="Delete journal entry"
                        onClick={() => setState((s) => ({ ...s, log: s.log.filter((v) => v.id !== e.id) }))}
                      >
                        ×
                      </button>
                    </article>
                  ))}
                </div>
              </>
            )}
            {panel === 'cards' && (
              <>
                <div className="sl5-section-heading">
                  <h2>A little help goes a long way</h2>
                </div>
                <p className="sl5-muted">
                  Fit the boxes to the choices. Check the name and point cost, then test your edits in Play.
                </p>
                <div className="sl5-review-progress">
                  <span>
                    {reviewed} of {allCards.length} cards checked
                  </span>
                  <progress value={reviewed} max={allCards.length || 1} />
                </div>
                <div className="sl5-editor-actions">
                  <button onClick={addCentered}>+ Add centered card</button>
                  <button disabled={!history.length} onClick={undo}>
                    ↶ Undo
                  </button>
                </div>
                <label className="sl5-field">
                  Card on this page
                  <select value={active || ''} onChange={(e) => setActive(e.target.value || null)}>
                    <option value="">Select a card…</option>
                    {sheet.cards.map((c, i) => (
                      <option key={c.id} value={c.id}>
                        {i + 1}. {c.name}
                        {c.checked ? ' ✓' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                {current ? (
                  <div className="sl5-card-form">
                    <label className="sl5-field">
                      Card name
                      <input
                        value={current.name}
                        onFocus={remember}
                        onChange={(e) => updateCard({ name: e.target.value, checked: false })}
                      />
                    </label>
                    <label className="sl5-field">
                      Point cost
                      <input
                        type="number"
                        value={current.cost}
                        onFocus={remember}
                        onChange={(e) => updateCard({ cost: Number(e.target.value), checked: false })}
                      />
                      <small>Positive spends points. Negative gives points.</small>
                    </label>
                    <label className="sl5-field">
                      Translation overlay
                      <textarea
                        rows={3}
                        value={current.translation}
                        onFocus={remember}
                        placeholder="Add the translated text for this card…"
                        onChange={(e) => updateCard({ translation: e.target.value, checked: false })}
                      />
                      <small>Manual text in this preview. Demo overlays are French.</small>
                    </label>
                    <details className="sl5-precise">
                      <summary>
                        Precise boundaries <span>% of page</span>
                      </summary>
                      <div>
                        {(['x', 'y', 'w', 'h'] as const).map((k) => (
                          <label key={k}>
                            {{ x: 'Left', y: 'Top', w: 'Width', h: 'Height' }[k]}
                            <input
                              type="number"
                              step="0.1"
                              value={Math.round(current[k] * 10) / 10}
                              onFocus={remember}
                              onChange={(e) => {
                                const n = Number(e.target.value);
                                updateCard({
                                  [k]: clamp(
                                    n,
                                    k === 'w' || k === 'h' ? 1 : 0,
                                    k === 'x'
                                      ? 100 - current.w
                                      : k === 'y'
                                        ? 100 - current.h
                                        : k === 'w'
                                          ? 100 - current.x
                                          : 100 - current.y,
                                  ),
                                  checked: false,
                                });
                              }}
                            />
                          </label>
                        ))}
                      </div>
                    </details>
                    <button
                      className="sl5-primary sl5-wide"
                      onClick={() => {
                        remember();
                        updateCard({ checked: !current.checked });
                        const index = sheet.cards.findIndex((c) => c.id === current.id);
                        const next = [...sheet.cards.slice(index + 1), ...sheet.cards.slice(0, index)].find(
                          (c) => !c.checked,
                        );
                        if (!current.checked && next) setActive(next.id);
                      }}
                    >
                      {current.checked ? 'Reopen for editing' : '✓ Looks good · next card'}
                    </button>
                    <button
                      className="sl5-delete"
                      onClick={() => {
                        remember();
                        setState((s) => ({
                          ...s,
                          selected: s.selected.filter((id) => id !== current.id),
                          sheets: s.sheets.map((p) => ({ ...p, cards: p.cards.filter((c) => c.id !== current.id) })),
                        }));
                        setActive(null);
                      }}
                    >
                      Delete card
                    </button>
                  </div>
                ) : (
                  <div className="sl5-empty">
                    <span>⌗</span>
                    <p>
                      Tap a box on the sheet,
                      <br />
                      or add a missing card.
                    </p>
                  </div>
                )}
                <div className="sl5-review-note">
                  <b>Made together. Reviewed together.</b>
                  <p>
                    This is a local beta workspace. Export a review pack to share your fixes with a tester. Nothing is
                    published to the catalog.
                  </p>
                  <button
                    disabled={!allCards.length || reviewed !== allCards.length}
                    onClick={() => {
                      download(state);
                      setMessage('Checked review pack exported for a tester.');
                    }}
                  >
                    Export checked review pack ↗
                  </button>
                </div>
              </>
            )}
          </div>
          <div className="sl5-sidebar-footer">
            <i /> A little progress, safely kept.
          </div>
        </aside>
      </div>
      <footer className="sl5-bottom">
        <span>
          STATIC LAB 5 <em>·</em> A playground for better static adventures.
        </span>
        <span>
          Local beta <em>·</em> No account needed
        </span>
      </footer>
      <nav className="sl5-mobile-dock" aria-label="Mobile tools">
        <button
          onClick={() => {
            setMobilePanel(false);
          }}
        >
          ◈<span>Read</span>
        </button>
        <button
          onClick={() => {
            setPanel(mode === 'edit' ? 'cards' : 'build');
            setMobilePanel(true);
          }}
        >
          {mode === 'edit' ? '⌗' : points}
          <span>{mode === 'edit' ? 'Cards' : 'Points left'}</span>
        </button>
        <button
          onClick={() => {
            setPanel('journal');
            setMobilePanel(true);
          }}
        >
          ≋<span>Journal</span>
        </button>
      </nav>
      {message && (
        <div className="sl5-toast" role="status">
          {message}
          <button aria-label="Dismiss message" onClick={() => setMessage('')}>
            ×
          </button>
        </div>
      )}
      {library && (
        <div className="sl5-modal-backdrop" onClick={() => setLibrary(false)}>
          <section
            ref={modalRef}
            className="sl5-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Open workspace"
            onClick={(e) => e.stopPropagation()}
          >
            <button className="sl5-modal-close" aria-label="Close workspace dialog" onClick={() => setLibrary(false)}>
              ×
            </button>
            <span className="sl5-eyebrow">YOUR BETA WORKSPACE</span>
            <h2>
              Every adventure deserves
              <br />a good place to start.
            </h2>
            <p>Try the sample, bring your own game pages, or continue a tester’s review pack.</p>
            <div className="sl5-workspace-card">
              <span>❋</span>
              <div>
                <b>{state.title}</b>
                <small>
                  {state.sheets.length} pages · {allCards.length} cards · {reviewed} checked
                </small>
              </div>
            </div>
            <div className="sl5-page-list">
              {state.sheets.map((p, i) => (
                <div key={p.id}>
                  <button
                    onClick={() => {
                      setPage(i);
                      setActive(null);
                      setLibrary(false);
                    }}
                  >
                    0{i + 1} <span>{p.name}</span>
                  </button>
                  <button
                    aria-label={`Remove page ${i + 1}`}
                    disabled={state.sheets.length === 1}
                    onClick={() => {
                      remember();
                      const removed = new Set(p.cards.map((c) => c.id));
                      setState((s) => ({
                        ...s,
                        sheets: s.sheets.filter((v) => v.id !== p.id),
                        selected: s.selected.filter((id) => !removed.has(id)),
                      }));
                      setPage(0);
                      setActive(null);
                      setMessage('Page removed. Undo restores it.');
                    }}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
            <label className="sl5-field">
              Adventure title
              <input
                value={state.title}
                onFocus={remember}
                onChange={(e) => setState((s) => ({ ...s, title: e.target.value }))}
              />
            </label>
            <button className="sl5-primary sl5-wide" onClick={() => imageInput.current?.click()}>
              + Add game page images
            </button>
            <button className="sl5-wide sl5-secondary" onClick={() => packInput.current?.click()}>
              ↑ Open review pack
            </button>
            <button className="sl5-wide sl5-secondary" onClick={() => download(state)}>
              ↓ Export current workspace
            </button>
            <p className="sl5-modal-tip">
              PNG, JPG, WebP · multiple pages supported
              <br />
              Images and edits stay in this browser. Export a backup to take them with you.
            </p>
            <button
              className="sl5-text-button"
              onClick={() => {
                remember();
                setState(initialState());
                setPage(0);
                setActive(null);
                setLibrary(false);
                setMessage('Sample restored. Undo returns to your previous workspace.');
              }}
            >
              Start fresh with the sample
            </button>
            {history.length > 0 && (
              <button className="sl5-text-button" onClick={undo}>
                ↶ Undo last workspace edit
              </button>
            )}
          </section>
        </div>
      )}
      <input
        ref={imageInput}
        hidden
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        onChange={(e) => {
          void importImages(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={packInput}
        hidden
        type="file"
        accept="application/json,.json"
        onChange={(e) => {
          void importPack(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </div>
  );
}
