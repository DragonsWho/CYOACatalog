import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink, useParams, useSearchParams } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Drawer,
  FormControlLabel,
  IconButton,
  Paper,
  Select,
  Snackbar,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useMediaQuery,
} from '@mui/material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CloseIcon from '@mui/icons-material/Close';
import UndoIcon from '@mui/icons-material/Undo';
import TranslateIcon from '@mui/icons-material/Translate';
import CropFreeIcon from '@mui/icons-material/CropFree';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import { AuthContext } from '../../pocketbase/pocketbase';
import {
  BakedEdits,
  BundleManifest,
  fetchBundleJson,
  fetchManifest,
  LANG_NAMES,
  sortLangs,
} from '../StaticViewer/bundle';
import StaticPage, { LayoutCtl, PickAction } from '../StaticViewer4/StaticPage';
import { LayoutTool } from '../StaticViewer4/LayoutEditor';
import { useLayout } from '../StaticViewer4/layout';
import { fitBox, PxBox, splitBox } from '../StaticViewer4/layoutPixels';
import { chargeText, PickEntry, useTrackerState } from '../StaticViewer4/tracker';
import CardOverlay from './CardOverlay';
import RunPanel from './RunPanel';
import './static-lab-6.css';
import LabNav from '../StaticViewer/LabNav';

const BUNDLES = [
  { key: 'lab3-crisis-worlds', title: 'Crisis Worlds', detail: 'Choice cards and multiple currencies' },
  { key: 'lab4-royal-academy', title: 'Royal Academy', detail: 'Picture cards and irregular layouts' },
  { key: 'lab2-endless-dusk', title: 'Endless Dusk', detail: 'Two pages, nine translations' },
  { key: 'lab2-magic-academia', title: 'Magic Academia', detail: 'A long adventure with 102 pages' },
];
const noop = () => {};
const NO_NOTES: never[] = [];
const bounds = (b: PxBox, w: number, h: number): PxBox => [
  Math.max(0, Math.min(w - 2, Math.round(b[0]))),
  Math.max(0, Math.min(h - 2, Math.round(b[1]))),
  Math.max(2, Math.min(w, Math.round(b[2]))),
  Math.max(2, Math.min(h, Math.round(b[3]))),
];

export default function StaticLab6() {
  const { key = BUNDLES[0].key } = useParams();
  const [params] = useSearchParams();
  return (
    <Workspace
      key={key}
      bundleKey={key}
      initialLang={params.get('lang')}
      gameId={params.get('game')}
      initialEdit={params.get('mode') === 'edit'}
    />
  );
}

function Workspace({
  bundleKey,
  initialLang,
  gameId,
  initialEdit,
}: {
  bundleKey: string;
  initialLang: string | null;
  gameId: string | null;
  initialEdit: boolean;
}) {
  const { user } = useContext(AuthContext);
  const desktop = useMediaQuery('(min-width:1000px)');
  const [manifest, setManifest] = useState<BundleManifest | null>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [page, setPage] = useState(0);
  const [lang, setLang] = useState(initialLang || '');
  const [edits, setEdits] = useState<BakedEdits>({});
  const [editing, setEditing] = useState(initialEdit);
  const [picking, setPicking] = useState(true);
  const [tool, setTool] = useState<LayoutTool>('select');
  const [selected, setSelected] = useState<number | null>(null);
  const [auto, setAuto] = useState<Record<number, PxBox[]>>({});
  const [zoom, setZoom] = useState(100);
  const [drawer, setDrawer] = useState(false);
  const [library, setLibrary] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [checks, setChecks] = useState<Record<number, string>>({});
  const [statusByKey, setStatusByKey] = useState<Record<string, BundleManifest | null>>({});
  const reader = useRef<HTMLDivElement>(null);
  const pageEl = useRef<HTMLDivElement | null>(null);
  const latest = useRef({ page, selected });
  latest.current = { page, selected };
  const lay = useLayout(bundleKey, manifest?.layout, editing, !!user);
  const layRef = useRef(lay);
  layRef.current = lay;
  const st = useTrackerState(manifest ? gameId || manifest.game || bundleKey : null);
  const pg = manifest?.pages[page];
  const boxes = lay.boxesFor(page) ?? auto[page] ?? [];
  const box = selected === null ? null : boxes[selected] || null;
  const ready = lay.mode !== null;
  const frozen = lay.meta?.status === 'final' || lay.save === 'final';
  const canEdit = ready && !frozen && !busy && lay.save !== 'conflict';
  const picks = useMemo(
    () => st.log.filter((e): e is PickEntry => e.kind === 'pick' && e.page === page),
    [st.log, page],
  );
  useEffect(() => {
    let off = false;
    setManifest(undefined);
    setError('');
    fetchManifest(bundleKey, true)
      .then((m) => {
        if (!off) {
          setManifest(m);
          if (m && initialLang && !m.langs[initialLang]) setLang('');
        }
      })
      .catch((e) => {
        if (!off) {
          setError(String(e));
          setManifest(null);
        }
      });
    return () => {
      off = true;
    };
  }, [bundleKey, retry, initialLang]);
  useEffect(() => {
    if (!manifest?.edits) return;
    let off = false;
    fetchBundleJson<BakedEdits>(bundleKey, manifest.edits)
      .then((e) => {
        if (!off) setEdits(e);
      })
      .catch(() => setMessage('Translation corrections could not load. Showing the original overlay.'));
    return () => {
      off = true;
    };
  }, [bundleKey, manifest?.edits]);
  useEffect(() => {
    if (!pg?.cards) return;
    let off = false;
    fetchBundleJson<PxBox[]>(bundleKey, pg.cards)
      .then((b) => {
        if (!off) {
          const valid = b.filter((c) => Array.isArray(c) && c.length === 4 && c.every(Number.isFinite));
          setAuto((a) => ({ ...a, [page]: valid }));
          layRef.current.reportAuto(page, valid);
        }
      })
      .catch(() => setMessage('Automatic card boxes could not load. You can still draw the missing cards.'));
    return () => {
      off = true;
    };
  }, [bundleKey, pg?.cards, page]);
  useEffect(() => {
    if (!library) return;
    let off = false;
    Promise.all(BUNDLES.map(async (b) => ({ key: b.key, m: await fetchManifest(b.key).catch(() => null) }))).then(
      (rows) => {
        if (!off) setStatusByKey(Object.fromEntries(rows.map((r) => [r.key, r.m])));
      },
    );
    return () => {
      off = true;
    };
  }, [library]);
  useEffect(() => {
    setSelected(null);
    setTool('select');
    reader.current?.scrollTo({ top: 0, left: 0 });
  }, [page]);
  const change = useCallback((p: number, next: PxBox[] | null, undo = true) => {
    setChecks((c) => {
      const next = { ...c };
      delete next[p];
      return next;
    });
    layRef.current.change(p, next, undo);
  }, []);
  const add = useCallback(
    (p: number, b: PxBox) => {
      const current = layRef.current.current(p);
      change(p, [...current, b]);
      setSelected(current.length);
      setTool('select');
      setDrawer(true);
    },
    [change],
  );
  const tap = useCallback(
    (p: number, _x: number, _y: number, hit: number) => {
      const s = latest.current.selected;
      if (tool === 'merge' && s !== null && hit !== s && hit >= 0) {
        const current = layRef.current.current(p),
          a = current[s],
          b = current[hit];
        if (!a || !b) return;
        const next = current.filter((_, i) => i !== s && i !== hit);
        change(p, [...next, [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]]);
        setSelected(next.length);
        setTool('select');
      } else setSelected(hit >= 0 ? hit : null);
    },
    [tool, change],
  );
  const ctl = useMemo<LayoutCtl | null>(
    () =>
      editing && canEdit
        ? {
            tool,
            sel: selected === null ? null : { page, i: selected },
            onTap: tap,
            onDraw: add,
            onGrab: (p) => layRef.current.snapshot(p),
            onMove: (p, i, b) =>
              change(
                p,
                layRef.current.current(p).map((c, j) => (i === j ? b : c)),
                false,
              ),
            onAuto: lay.reportAuto,
          }
        : null,
    [editing, canEdit, tool, selected, page, tap, add, change, lay.reportAuto],
  );
  const patchFor = useCallback(
    (id: string) => ({ ...edits['*']?.[id], ...(lang ? edits[lang]?.[id] : {}) }),
    [edits, lang],
  );
  const pageRef = useCallback((_i: number, el: HTMLDivElement | null) => {
    pageEl.current = el;
  }, []);
  const onPick = useCallback(
    (action: PickAction) => {
      if ('remove' in action) {
        st.removeEntry(action.remove);
        setMessage('Choice removed. Its points were returned.');
        return;
      }
      const a = action.add,
        result = st.addPick(a.page, a.b, a.label, a.costs, true);
      setMessage(
        `${a.label || 'Choice added'} · ${result.entry.charges.map((c) => chargeText(c, result.counters)).join(', ') || 'No price found — edit it in My build'}`,
      );
    },
    [st.addPick, st.removeEntry],
  );
  function jump(p: PickEntry) {
    setPage(p.page);
    if (!desktop) setDrawer(false);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const el = pageEl.current;
        if (!el) return;
        const y = p.b[1] * el.clientHeight;
        if (desktop) reader.current?.scrollTo({ top: Math.max(0, y - 40), behavior: 'smooth' });
        else window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top + y - 100, behavior: 'smooth' });
      }),
    );
  }
  async function pixelAction(kind: 'fit' | 'x' | 'y') {
    if (!box || !pg || !canEdit) return;
    setBusy(true);
    try {
      const next = kind === 'fit' ? [await fitBox(bundleKey, pg, box)] : await splitBox(bundleKey, pg, box, kind);
      change(page, [...boxes.slice(0, selected!), ...next, ...boxes.slice(selected! + 1)]);
      setMessage(
        kind === 'fit'
          ? 'Boundary fitted to visible content. Check the result.'
          : 'Card split. Adjust the new boundaries if needed.',
      );
    } catch {
      setMessage('Could not inspect image pixels. Use the boundary controls instead.');
    } finally {
      setBusy(false);
    }
  }
  function centered() {
    if (!pg || !canEdit) return;
    const bw = Math.round(pg.w * 0.35),
      bh = Math.round(Math.min(pg.h * 0.2, bw));
    add(page, [
      Math.round((pg.w - bw) / 2),
      Math.round(pg.h * 0.25),
      Math.round((pg.w + bw) / 2),
      Math.round(pg.h * 0.25) + bh,
    ]);
  }
  function setBoundary(axis: number, value: number) {
    if (!box || !pg || !canEdit || !Number.isFinite(value)) return;
    const b: PxBox = [...box];
    b[axis] = value;
    if (axis === 0) b[0] = Math.min(b[0], b[2] - 2);
    if (axis === 1) b[1] = Math.min(b[1], b[3] - 2);
    if (axis === 2) b[2] = Math.max(b[2], b[0] + 2);
    if (axis === 3) b[3] = Math.max(b[3], b[1] + 2);
    change(
      page,
      boxes.map((c, i) => (i === selected ? bounds(b, pg.w, pg.h) : c)),
    );
  }
  function undo() {
    const p = lay.undo();
    if (p !== null) {
      setPage(p);
      setSelected(null);
      setChecks((c) => {
        const next = { ...c };
        delete next[p];
        return next;
      });
    }
  }
  const checkedCount = manifest?.pages.filter((_, i) => checks[i] === JSON.stringify(lay.current(i))).length || 0;
  const saveText =
    lay.save === 'saving'
      ? 'Saving boundaries…'
      : lay.save === 'conflict'
        ? 'Another tester changed this page. Review their latest version before editing.'
        : lay.save === 'error'
          ? 'Shared save failed. Keep a copy of your boundaries.'
          : lay.save === 'final'
            ? 'This layout is finalized and locked.'
            : lay.mode === 'shared'
              ? 'Boundary edits are shared with everyone.'
              : user
                ? 'Shared editing is unavailable. Changes stay on this device.'
                : 'Boundary edits stay on this device. Sign in to contribute.';
  const editor = (
    <Box sx={{ p: 2 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between">
        <Typography variant="subtitle1" fontWeight={700}>
          Card workshop
        </Typography>
        <Chip
          size="small"
          label={lay.meta?.status === 'final' ? 'Final' : 'Beta'}
          color={lay.meta?.status === 'final' ? 'success' : 'warning'}
          variant="outlined"
        />
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ my: 1 }}>
        Fix the choice boundaries, then test the result in Play. Translation text is kept separate.
      </Typography>
      <Alert
        severity={lay.save === 'error' || lay.save === 'conflict' ? 'warning' : 'info'}
        sx={{ mb: 2, fontSize: 12 }}
      >
        {saveText}
      </Alert>
      {lay.save === 'conflict' && (
        <Button
          sx={{ mb: 2 }}
          onClick={() => {
            setChecks({});
            lay.setSave('saved');
          }}
        >
          Continue with the latest layout
        </Button>
      )}
      {lay.save === 'error' && (
        <Button sx={{ mb: 2 }} onClick={() => change(page, lay.current(page))}>
          Retry this page’s save
        </Button>
      )}
      {!ready && (
        <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
          <CircularProgress size={16} />
          <Typography variant="caption">Opening the latest shared layout…</Typography>
        </Stack>
      )}
      <Stack direction="row" spacing={1}>
        <Button
          variant={tool === 'add' ? 'contained' : 'outlined'}
          startIcon={<CropFreeIcon />}
          disabled={!canEdit}
          onClick={() => {
            setTool((t) => (t === 'add' ? 'select' : 'add'));
            setDrawer(false);
          }}
        >
          {tool === 'add' ? 'Cancel drawing' : 'Draw card'}
        </Button>
        <Button color="inherit" startIcon={<UndoIcon />} disabled={!lay.undoDepth || busy} onClick={undo}>
          Undo
        </Button>
      </Stack>
      <Button size="small" disabled={!canEdit} onClick={centered} sx={{ mt: 1 }}>
        + Add a centered card
      </Button>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mt: 2 }}>
        <IconButton
          aria-label="Previous card"
          disabled={!canEdit || !boxes.length}
          onClick={() => setSelected((i) => (i === null ? 0 : (i + boxes.length - 1) % boxes.length))}
        >
          <ChevronLeftIcon />
        </IconButton>
        <Typography variant="body2">
          {selected === null ? `${boxes.length} cards on this page` : `Card ${selected + 1} of ${boxes.length}`}
        </Typography>
        <IconButton
          aria-label="Next card"
          disabled={!canEdit || !boxes.length}
          onClick={() => setSelected((i) => (i === null ? 0 : (i + 1) % boxes.length))}
        >
          <ChevronRightIcon />
        </IconButton>
      </Stack>
      {box && pg ? (
        <>
          <Typography variant="caption" color="text.secondary" display="block" sx={{ my: 1 }}>
            Drag the card or its corners. Coordinates below use original page pixels.
          </Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
            {['Left', 'Top', 'Right', 'Bottom'].map((label, i) => (
              <TextField
                key={`${selected}-${i}`}
                size="small"
                type="number"
                label={label}
                disabled={!canEdit}
                value={box[i]}
                onChange={(e) => setBoundary(i, Number(e.target.value))}
              />
            ))}
          </Box>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1, my: 2 }}>
            <Button variant="outlined" color="inherit" disabled={!canEdit} onClick={() => void pixelAction('x')}>
              Split left / right
            </Button>
            <Button variant="outlined" color="inherit" disabled={!canEdit} onClick={() => void pixelAction('y')}>
              Split top / bottom
            </Button>
            <Button
              variant={tool === 'merge' ? 'contained' : 'outlined'}
              color={tool === 'merge' ? 'primary' : 'inherit'}
              disabled={!canEdit || boxes.length < 2}
              onClick={() => {
                setTool((t) => (t === 'merge' ? 'select' : 'merge'));
                setDrawer(false);
              }}
            >
              Merge with another
            </Button>
            <Button variant="outlined" color="inherit" disabled={!canEdit} onClick={() => void pixelAction('fit')}>
              Fit to artwork
            </Button>
          </Box>
          <Stack direction="row" spacing={1}>
            <Button
              fullWidth
              variant="contained"
              disabled={!canEdit}
              onClick={() => setSelected((selected! + 1) % boxes.length)}
            >
              Next card →
            </Button>
            <Button
              color="inherit"
              disabled={!canEdit}
              onClick={() => {
                change(
                  page,
                  boxes.filter((_, i) => i !== selected),
                );
                setSelected(null);
              }}
            >
              Delete
            </Button>
          </Stack>
        </>
      ) : (
        <Typography variant="body2" color="text.secondary" sx={{ my: 3 }}>
          Select a numbered card on the page, or use the arrows above. Drawing works with a mouse or a finger.
        </Typography>
      )}
      <FormControlLabel
        control={
          <Switch
            checked={checks[page] === JSON.stringify(boxes)}
            disabled={!canEdit || lay.save === 'saving' || !boxes.length}
            onChange={(_, yes) => {
              setChecks((c) => {
                const next = { ...c };
                if (yes) next[page] = JSON.stringify(boxes);
                else delete next[page];
                return next;
              });
              if (yes) setMessage('Page checked. Switch to Play to test the choices.');
            }}
          />
        }
        label={<Typography variant="body2">This page looks right</Typography>}
      />
      <Typography variant="caption" color="text.secondary" display="block">
        {checkedCount} of {manifest?.pages.length || 0} pages checked in this session.
      </Typography>
      <Button
        fullWidth
        variant="outlined"
        startIcon={<CheckCircleOutlineIcon />}
        sx={{ mt: 2 }}
        disabled={
          lay.mode !== 'shared' ||
          frozen ||
          !!lay.meta?.mine ||
          checkedCount !== manifest?.pages.length ||
          lay.save === 'saving' ||
          lay.save === 'error' ||
          lay.save === 'conflict'
        }
        onClick={() => setConfirm(true)}
      >
        {lay.meta?.mine ? 'Review already submitted' : 'Submit layout review'}
      </Button>
      {lay.meta && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
          {lay.meta.ok} of {lay.meta.need} confirmations. Shared edits affect the beta layout.
        </Typography>
      )}
      <Button
        fullWidth
        size="small"
        color="inherit"
        sx={{ mt: 1 }}
        onClick={() => {
          const payload = { v: 1, bundle: bundleKey, page, boxes: lay.current(page) };
          const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
          const a = document.createElement('a');
          a.href = url;
          a.download = `${bundleKey}-page-${page + 1}-boundaries.json`;
          document.body.append(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }}
      >
        Export this page’s boundaries
      </Button>
    </Box>
  );

  return (
    <Box className="sl6" sx={{ width: '100%', maxWidth: 1500, mx: 'auto', pb: { xs: 10, md: 2 } }}>
      <LabNav current={6} bundleKey={bundleKey} />
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={2} sx={{ mb: 2 }}>
        <Typography variant="overline" color="text.secondary">
          STATIC VIEWER / LAB 06
        </Typography>
        <Button size="small" color="inherit" onClick={() => setLibrary(true)}>
          Browse test games
        </Button>
      </Stack>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={2}
        justifyContent="space-between"
        alignItems={{ xs: 'start', sm: 'center' }}
        sx={{ mb: 2 }}
      >
        <Box>
          <Typography variant="h4" sx={{ fontWeight: 700, fontSize: { xs: 25, sm: 30 } }}>
            {manifest?.title || BUNDLES.find((b) => b.key === bundleKey)?.title || 'Static game workspace'}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Your adventure. Your choices. A better page, together.
          </Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          <Chip size="small" variant="outlined" color="warning" label="Hidden preview" />
          {manifest?.game && (
            <Button size="small" component={RouterLink} to={`/game/${manifest.game}`}>
              Game details ↗
            </Button>
          )}
        </Stack>
      </Stack>
      <Paper variant="outlined" sx={{ p: 1, mb: 2, borderRadius: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ xs: 'stretch', sm: 'center' }}>
          <ToggleButtonGroup
            size="small"
            exclusive
            value={editing ? 'edit' : 'play'}
            onChange={(_, v) => {
              if (!v) return;
              setEditing(v === 'edit');
              setSelected(null);
              setTool('select');
              setDrawer(false);
            }}
          >
            <ToggleButton value="play" sx={{ flex: 1 }}>
              Play
            </ToggleButton>
            <ToggleButton value="edit" sx={{ flex: 1 }}>
              Improve cards
            </ToggleButton>
          </ToggleButtonGroup>
          <Box sx={{ flex: 1 }} />
          <Stack direction="row" spacing={1} alignItems="center">
            <TranslateIcon fontSize="small" color="disabled" />
            <Select
              size="small"
              native
              value={lang}
              onChange={(e) => setLang(e.target.value)}
              inputProps={{ 'aria-label': 'Translation language' }}
              sx={{ flex: 1, minWidth: 140 }}
            >
              <option value="">Original</option>
              {sortLangs(Object.keys(manifest?.langs || {})).map((l) => (
                <option key={l} value={l}>
                  {LANG_NAMES[l] || l}
                </option>
              ))}
            </Select>
            {lang && manifest?.langs[lang] && !manifest.langs[lang].reviewed && (
              <Chip size="small" label="Machine" color="warning" variant="outlined" />
            )}
          </Stack>
        </Stack>
      </Paper>
      {manifest === undefined ? (
        <Box sx={{ py: 8, textAlign: 'center' }}>
          <CircularProgress />
          <Typography sx={{ mt: 2 }}>Opening the game bundle…</Typography>
        </Box>
      ) : !manifest?.pages.length ? (
        <Alert
          severity="warning"
          action={
            <Button color="inherit" onClick={() => setRetry((r) => r + 1)}>
              Retry
            </Button>
          }
        >
          {error ? 'The game bundle could not be loaded.' : 'This game bundle is not available on this server.'} Please
          try another test game or retry later.
        </Alert>
      ) : (
        <Box className="sl6-workspace">
          <Paper variant="outlined" className="sl6-reader" sx={{ borderRadius: 2, minWidth: 0, overflow: 'hidden' }}>
            <Stack
              className="sl6-pagebar"
              direction="row"
              spacing={0.5}
              alignItems="center"
              sx={{
                px: 1,
                py: 0.75,
                borderBottom: '1px solid',
                borderColor: 'divider',
                bgcolor: 'rgba(255,255,255,.03)',
              }}
            >
              <IconButton aria-label="Previous page" disabled={!page} onClick={() => setPage((p) => p - 1)}>
                <ChevronLeftIcon />
              </IconButton>
              <Select
                size="small"
                native
                value={page}
                onChange={(e) => setPage(Number(e.target.value))}
                inputProps={{ 'aria-label': 'Game page' }}
                sx={{ minWidth: 100 }}
              >
                {manifest.pages.map((p, i) => (
                  <option key={i} value={i}>
                    Page {i + 1} / {manifest.pages.length} · {p.name}
                  </option>
                ))}
              </Select>
              <IconButton
                aria-label="Next page"
                disabled={page >= manifest.pages.length - 1}
                onClick={() => setPage((p) => p + 1)}
              >
                <ChevronRightIcon />
              </IconButton>
              <Box sx={{ flex: 1 }} />
              <IconButton aria-label="Zoom out" disabled={zoom <= 60} onClick={() => setZoom((z) => z - 20)}>
                −
              </IconButton>
              <Button size="small" color="inherit" onClick={() => setZoom(100)}>
                {zoom}%
              </Button>
              <IconButton aria-label="Zoom in" disabled={zoom >= 240} onClick={() => setZoom((z) => z + 20)}>
                +
              </IconButton>
            </Stack>
            <Box
              sx={{
                px: 1.5,
                py: 1,
                borderBottom: '1px solid',
                borderColor: 'divider',
                bgcolor: editing ? 'rgba(252,52,71,.06)' : 'transparent',
              }}
            >
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Typography variant="caption" color="text.secondary">
                  {editing
                    ? tool === 'add'
                      ? 'Draw around a choice. Scroll returns when drawing is done.'
                      : tool === 'merge'
                        ? 'Tap another card to merge it with the selected card.'
                        : 'Select a numbered card, then move or resize its boundary.'
                    : picking
                      ? 'Tap a choice to add it. Tap again to remove it and refund its cost.'
                      : 'Read freely. Turn on Choose to mark cards.'}
                </Typography>
                {!editing && (
                  <FormControlLabel
                    sx={{ mr: 0, flexShrink: 0 }}
                    control={<Switch size="small" checked={picking} onChange={(_, v) => setPicking(v)} />}
                    label={<Typography variant="caption">Choose</Typography>}
                  />
                )}
                {editing && tool === 'add' && (
                  <Button size="small" onClick={() => setTool('select')}>
                    Cancel
                  </Button>
                )}
              </Stack>
            </Box>
            <Box ref={reader} className="sl6-canvas">
              <Box sx={{ width: `${zoom}%`, minWidth: `${zoom}%`, mx: zoom <= 100 ? 'auto' : 0, position: 'relative' }}>
                <StaticPage
                  key={page}
                  bundleKey={bundleKey}
                  page={pg!}
                  idx={page}
                  mode="fit"
                  sizes={desktop ? 'calc(100vw - 420px)' : '100vw'}
                  lang={lang || null}
                  trFile={lang ? manifest.langs[lang]?.files[page] || null : null}
                  patchFor={patchFor}
                  patchVersion={0}
                  peek={!editing}
                  editing={false}
                  selectedPara={null}
                  onSelectPara={noop}
                  onDraft={noop}
                  notes={NO_NOTES}
                  notesVisible={false}
                  activeNote={null}
                  onNoteClick={noop}
                  drawingNote={false}
                  onNoteRect={noop}
                  highlight={null}
                  pageRef={pageRef}
                  hd={false}
                  picks={picks}
                  adjusting={null}
                  onAdjustBox={noop}
                  picking={!editing && picking}
                  onPickToggle={onPick}
                  layoutBoxes={lay.boxesFor(page)}
                  layout={ctl}
                  layoutRenderer={CardOverlay}
                />
              </Box>
            </Box>
            <Stack
              direction="row"
              justifyContent="space-between"
              sx={{ px: 1.5, py: 1, borderTop: '1px solid', borderColor: 'divider' }}
            >
              <Typography variant="caption" color="text.secondary">
                {pg?.name} · {boxes.length} cards
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {editing
                  ? lay.mode === 'shared'
                    ? 'Shared beta layout'
                    : 'Device draft'
                  : `${picks.length} choices on this page`}
              </Typography>
            </Stack>
          </Paper>
          {desktop && (
            <Paper variant="outlined" className="sl6-inspector" sx={{ borderRadius: 2 }}>
              {editing ? editor : <RunPanel st={st} title={manifest.title} onJump={jump} notify={setMessage} />}
            </Paper>
          )}
        </Box>
      )}
      <Stack direction="row" spacing={2} sx={{ mt: 3 }}>
        <Typography variant="caption" color="text.secondary">
          Compare:
        </Typography>
        <Button component={RouterLink} size="small" color="inherit" to={`/static-lab4/${bundleKey}`}>
          Lab 4
        </Button>
        <Button component={RouterLink} size="small" color="inherit" to="/static-lab5">
          Lab 5 · sample
        </Button>
      </Stack>
      {!desktop && manifest?.pages.length && (
        <Paper className="sl6-mobile-dock" elevation={8}>
          <Button color="inherit" onClick={() => setDrawer(false)}>
            Read
          </Button>
          <Button variant={drawer ? 'contained' : 'text'} onClick={() => setDrawer((d) => !d)}>
            {editing ? 'Card tools' : `My build · ${st.log.filter((e) => e.kind === 'pick').length}`}
          </Button>
          {editing && (
            <Button color="inherit" disabled={!lay.undoDepth} onClick={undo}>
              Undo
            </Button>
          )}
          {!editing && (
            <Button
              color="inherit"
              onClick={() => {
                setEditing(true);
                setDrawer(true);
              }}
            >
              Fix cards
            </Button>
          )}
        </Paper>
      )}
      <Drawer
        anchor="bottom"
        open={drawer && !desktop}
        onClose={() => setDrawer(false)}
        slotProps={{
          paper: { sx: { maxHeight: '82dvh', borderRadius: '16px 16px 0 0', pb: 'env(safe-area-inset-bottom)' } },
        }}
      >
        <Stack
          direction="row"
          justifyContent="space-between"
          alignItems="center"
          sx={{
            px: 2,
            py: 1,
            position: 'sticky',
            top: 0,
            bgcolor: 'background.paper',
            zIndex: 2,
            borderBottom: '1px solid',
            borderColor: 'divider',
          }}
        >
          <Typography variant="subtitle2">{editing ? 'Improve this page' : 'My adventure'}</Typography>
          <IconButton aria-label="Close tools" onClick={() => setDrawer(false)}>
            <CloseIcon />
          </IconButton>
        </Stack>
        {editing ? editor : manifest && <RunPanel st={st} title={manifest.title} onJump={jump} notify={setMessage} />}
      </Drawer>
      <Dialog open={library} onClose={() => setLibrary(false)} fullWidth maxWidth="md">
        <DialogTitle>Static game beta workshop</DialogTitle>
        <DialogContent>
          <Typography color="text.secondary" variant="body2" sx={{ mb: 2 }}>
            Choose a game to play, or help check its card boundaries. These are the same test bundles used by the other
            labs.
          </Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
            {BUNDLES.map((b) => {
              const m = statusByKey[b.key];
              return (
                <Paper key={b.key} variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                  <Stack direction="row" justifyContent="space-between">
                    <Typography variant="h6">{m?.title || b.title}</Typography>
                    <Chip
                      size="small"
                      variant="outlined"
                      label={m === null ? 'Unavailable' : m ? 'Test bundle' : 'Loading'}
                    />
                  </Stack>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>
                    {b.detail}
                    {m ? ` · ${m.pages.length} pages` : ''}
                  </Typography>
                  <Stack direction="row" spacing={1}>
                    <Button
                      component={RouterLink}
                      disabled={!m}
                      to={`/static-lab6/${b.key}`}
                      onClick={() => {
                        setLibrary(false);
                        setEditing(false);
                      }}
                      variant="contained"
                    >
                      Play
                    </Button>
                    <Button
                      component={RouterLink}
                      disabled={!m}
                      to={`/static-lab6/${b.key}?mode=edit`}
                      onClick={() => {
                        setLibrary(false);
                        setEditing(true);
                      }}
                      variant="outlined"
                    >
                      Improve cards
                    </Button>
                  </Stack>
                </Paper>
              );
            })}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setLibrary(false)}>Close</Button>
        </DialogActions>
      </Dialog>
      <Dialog open={confirm} onClose={() => setConfirm(false)} fullWidth maxWidth="xs">
        <DialogTitle>Submit your layout review?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            You checked all {manifest?.pages.length} pages. This sends a confirmation to the shared beta layout. Enough
            confirmations can finalize and lock the layout.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button color="inherit" onClick={() => setConfirm(false)}>
            Keep checking
          </Button>
          <Button
            variant="contained"
            onClick={async () => {
              setConfirm(false);
              try {
                setMessage(
                  (await lay.approve())
                    ? 'Thanks. Your layout review was submitted.'
                    : 'Could not submit. Check your sign-in and try again.',
                );
              } catch {
                setMessage('Review submission failed. Please try again.');
              }
            }}
          >
            Submit review
          </Button>
        </DialogActions>
      </Dialog>
      <Snackbar
        open={!!message}
        autoHideDuration={5500}
        onClose={() => setMessage('')}
        message={message}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        sx={{ bottom: { xs: 'calc(76px + env(safe-area-inset-bottom))', md: 24 } }}
        action={
          <IconButton size="small" color="inherit" aria-label="Dismiss message" onClick={() => setMessage('')}>
            <CloseIcon fontSize="small" />
          </IconButton>
        }
      />
    </Box>
  );
}
