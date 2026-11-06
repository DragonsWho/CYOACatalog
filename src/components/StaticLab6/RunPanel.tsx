import { useState } from 'react';
import { Box, Button, Chip, Divider, IconButton, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import UndoIcon from '@mui/icons-material/Undo';
import CasinoOutlinedIcon from '@mui/icons-material/CasinoOutlined';
import {
  applyEntry,
  chargeText,
  fmt,
  roll,
  rollText,
  runText,
  TrackerState,
  PickEntry,
} from '../StaticViewer4/tracker';

export default function RunPanel({
  st,
  title,
  onJump,
  notify,
}: {
  st: TrackerState;
  title: string;
  onJump: (pick: PickEntry) => void;
  notify: (text: string) => void;
}) {
  const [tab, setTab] = useState(0);
  const [note, setNote] = useState('');
  const [edit, setEdit] = useState<{ id: number; value: string } | null>(null);
  const [price, setPrice] = useState<{ id: string; value: string; unit: string } | null>(null);
  const picks = st.log.filter((e): e is PickEntry => e.kind === 'pick');
  const makeRoll = () => {
    const r = roll(st.formula);
    if (!r) {
      notify('Try d20, 2d6+3, or d100.');
      return;
    }
    st.addRoll(r);
    notify(rollText(r));
  };
  return (
    <>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="fullWidth">
        <Tab label={`Build (${picks.length})`} />
        <Tab label="Journal" />
      </Tabs>
      <Box sx={{ p: 2 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center">
          <Typography variant="overline" color="text.secondary">
            Your resources
          </Typography>
          <Button size="small" startIcon={<UndoIcon />} disabled={!st.undoDepth} onClick={st.undoLast}>
            Undo
          </Button>
        </Stack>
        <Typography variant="caption" color="text.secondary">
          Set your starting budget here. Choices update it automatically.
        </Typography>
        <Stack spacing={1} sx={{ my: 1.5 }}>
          {st.counters.map((c) => (
            <Box key={c.id} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.25 }}>
              <Stack direction="row" alignItems="center" spacing={1}>
                <TextField
                  variant="standard"
                  value={c.name}
                  inputProps={{ 'aria-label': `Resource name ${c.id}` }}
                  onChange={(e) => st.renameRow(c.id, e.target.value)}
                  sx={{ flex: 1, minWidth: 0 }}
                />
                <Button
                  size="small"
                  onClick={() => setEdit({ id: c.id, value: String(c.value) })}
                  sx={{
                    fontSize: 24,
                    lineHeight: 1.2,
                    fontWeight: 700,
                    color: c.value < 0 ? 'warning.main' : 'text.primary',
                  }}
                >
                  {fmt(c.value)}
                </Button>
                {st.counters.length > 1 && (
                  <IconButton size="small" aria-label={`Remove resource ${c.name}`} onClick={() => st.removeRow(c.id)}>
                    <CloseIcon fontSize="small" />
                  </IconButton>
                )}
              </Stack>
              {edit?.id === c.id ? (
                <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                  <TextField
                    size="small"
                    autoFocus
                    label="Value or expression"
                    placeholder="20, +5, or 2*6"
                    value={edit.value}
                    onChange={(e) => setEdit({ ...edit, value: e.target.value })}
                  />
                  <Button
                    onClick={() => {
                      const result = applyEntry(c.value, edit.value);
                      if (result === null) {
                        notify('Enter a number or an expression such as +5 or 2*6.');
                        return;
                      }
                      st.setValue(c.id, () => result);
                      setEdit(null);
                    }}
                  >
                    Apply
                  </Button>
                  <IconButton aria-label="Cancel resource edit" onClick={() => setEdit(null)}>
                    <CloseIcon />
                  </IconButton>
                </Stack>
              ) : (
                <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                  {[-5, -1, 1, 5].map((n) => (
                    <Button
                      key={n}
                      size="small"
                      variant="outlined"
                      color="inherit"
                      onClick={() => st.setValue(c.id, (v) => v + n)}
                      sx={{ flex: 1, minWidth: 0 }}
                    >
                      {n > 0 ? '+' : ''}
                      {n}
                    </Button>
                  ))}
                </Stack>
              )}
            </Box>
          ))}
        </Stack>
        <Button size="small" onClick={() => st.addRow('New resource')}>
          + Add resource
        </Button>
        {st.saveError && (
          <Typography color="error" variant="caption" display="block">
            Device storage failed. Export your run to keep it.
          </Typography>
        )}
        <Divider sx={{ my: 2 }} />
        {tab === 0 ? (
          <>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>
              Selected choices
            </Typography>
            {!picks.length && (
              <Box sx={{ py: 3, textAlign: 'center', color: 'text.secondary' }}>
                <Typography sx={{ fontSize: 30 }}>◇</Typography>
                <Typography variant="body2">Your build starts on the page.</Typography>
                <Typography variant="caption">Tap a card in Choose mode.</Typography>
              </Box>
            )}
            {picks.map((p) => (
              <Box key={p.id} sx={{ py: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
                <Stack direction="row" alignItems="start" spacing={1}>
                  <Button
                    color="inherit"
                    onClick={() => onJump(p)}
                    sx={{ flex: 1, textAlign: 'left', justifyContent: 'start', p: 0, textTransform: 'none' }}
                  >
                    {p.label || 'Untitled choice'}
                  </Button>
                  <IconButton size="small" aria-label={`Remove choice ${p.label}`} onClick={() => st.removeEntry(p.id)}>
                    <CloseIcon fontSize="small" />
                  </IconButton>
                </Stack>
                <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
                  <Typography variant="caption" color="text.secondary">
                    Page {p.page + 1}
                  </Typography>
                  <Button
                    size="small"
                    color="inherit"
                    sx={{ fontSize: 11 }}
                    onClick={() =>
                      setPrice({
                        id: p.id,
                        value: p.charges.length === 1 ? String(p.charges[0].delta) : '',
                        unit: p.charges[0]?.unit || '',
                      })
                    }
                  >
                    {p.charges.length
                      ? p.charges.map((c) => chargeText(c, st.counters)).join(' · ')
                      : 'No price detected'}{' '}
                    · Edit
                  </Button>
                </Stack>
                {price?.id === p.id && (
                  <Box sx={{ mt: 1 }}>
                    <Typography variant="caption" color="text.secondary">
                      This replaces every cost on this choice with one corrected cost. Negative spends; positive gains.
                    </Typography>
                    <TextField
                      size="small"
                      label="Signed cost"
                      type="number"
                      value={price.value}
                      onChange={(e) => setPrice({ ...price, value: e.target.value })}
                      fullWidth
                      sx={{ mt: 1 }}
                    />
                    <TextField
                      size="small"
                      label="Resource (blank = Points)"
                      value={price.unit}
                      onChange={(e) => setPrice({ ...price, unit: e.target.value })}
                      fullWidth
                      sx={{ mt: 1 }}
                    />
                    <Button
                      onClick={() => {
                        const n = Number(price.value);
                        if (!price.value.trim() || !Number.isFinite(n)) {
                          notify('Enter one signed number for the corrected cost.');
                          return;
                        }
                        st.repricePick(p.id, [{ delta: n, unit: price.unit.trim() || null }], true);
                        setPrice(null);
                      }}
                    >
                      Apply correction
                    </Button>
                    <Button color="inherit" onClick={() => setPrice(null)}>
                      Cancel
                    </Button>
                  </Box>
                )}
              </Box>
            ))}
          </>
        ) : (
          <>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>
              Your adventure journal
            </Typography>
            <TextField
              multiline
              minRows={2}
              label="Add a note"
              fullWidth
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <Button
              size="small"
              disabled={!note.trim()}
              onClick={() => {
                st.addNote(note);
                setNote('');
              }}
              sx={{ mt: 1 }}
            >
              + Save note
            </Button>
            {!st.log.length && (
              <Typography variant="body2" color="text.secondary" sx={{ py: 3 }}>
                Choices, rolls, resource changes, and notes appear here.
              </Typography>
            )}
            {[...st.log].reverse().map((e) => (
              <Box key={e.id} sx={{ py: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
                <Stack direction="row" alignItems="center" justifyContent="space-between">
                  <Chip
                    size="small"
                    variant="outlined"
                    label={
                      e.kind === 'pick'
                        ? 'Choice'
                        : e.kind === 'change'
                          ? 'Resource'
                          : e.kind === 'roll'
                            ? 'Dice'
                            : 'Note'
                    }
                  />
                  <IconButton size="small" aria-label="Remove journal entry" onClick={() => st.removeEntry(e.id)}>
                    <CloseIcon fontSize="small" />
                  </IconButton>
                </Stack>
                <Typography variant="body2" sx={{ mt: 1, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {e.kind === 'pick'
                    ? `${e.label} · ${e.charges.map((c) => chargeText(c, st.counters)).join(', ')}`
                    : e.kind === 'roll'
                      ? rollText(e)
                      : e.kind === 'note'
                        ? e.text
                        : `${e.name}: ${fmt(e.from)} → ${fmt(e.to)}`}
                </Typography>
                {e.kind === 'pick' && (
                  <Button size="small" onClick={() => onJump(e)}>
                    Show on page {e.page + 1}
                  </Button>
                )}
              </Box>
            ))}
          </>
        )}
        <Divider sx={{ my: 2 }} />
        <Stack direction="row" alignItems="center" spacing={1}>
          <CasinoOutlinedIcon fontSize="small" />
          <Typography variant="subtitle2">Roll the dice</Typography>
        </Stack>
        <Stack direction="row" spacing={1} sx={{ my: 1 }}>
          {['d6', '2d6', 'd20', 'd100'].map((f) => (
            <Button
              key={f}
              size="small"
              variant={st.formula === f ? 'contained' : 'outlined'}
              color={st.formula === f ? 'primary' : 'inherit'}
              onClick={() => st.setFormula(f)}
              sx={{ minWidth: 0, flex: 1 }}
            >
              {f}
            </Button>
          ))}
        </Stack>
        <Stack direction="row" spacing={1}>
          <TextField
            size="small"
            label="Dice formula"
            value={st.formula}
            onChange={(e) => st.setFormula(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') makeRoll();
            }}
            sx={{ flex: 1 }}
          />
          <Button variant="contained" onClick={makeRoll}>
            Roll
          </Button>
        </Stack>
        <Button
          fullWidth
          variant="outlined"
          color="inherit"
          sx={{ mt: 2 }}
          onClick={() => {
            const url = URL.createObjectURL(new Blob([runText(title, st.counters, st.log)], { type: 'text/plain' }));
            const a = document.createElement('a');
            a.href = url;
            a.download = 'cyoa-run.txt';
            document.body.append(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}
        >
          Export my run
        </Button>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
          Uses the same save as the site calculator and lab 4.
        </Typography>
      </Box>
    </>
  );
}
