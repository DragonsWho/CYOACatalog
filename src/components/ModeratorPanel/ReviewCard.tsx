// One game of the review queue: cover, description, tags/meta editor, static pages or live iframe,
// discussion thread and the verdict buttons. Used by the full list and by the one-at-a-time stream
// (PipelineReviewPanel). Static games are approved only once they are clickable (card markup done,
// server rule in pipeline_review.pb.js); until then a moderator marks them "ready".

import { useState, useEffect } from 'react';
import {
  Typography, Paper, Box, Button, Chip, CircularProgress, Collapse, TextField, Alert,
} from '@mui/material';
import { authedFetch } from '../../pocketbase/pocketbase';
import GameMetaEditor from '../GameMeta/GameMetaEditor';
import { pipelineAdapter } from '../GameMeta/adapters';
import { GameMetaValue } from '../GameMeta/types';
import StaticPagesEditor from './StaticPagesEditor';
import ModThread from '../Moderation/ModThread';
import { modNotesSeen, ModNoteCount } from '../Moderation/modNotesApi';
import { ReviewItem, OverviewItem, ReviewFlagKind, FLAG_TEXT } from './reviewTypes';

const REASON_LABEL: Record<string, string> = {
  url_cross_population: 'same URL, other type (port?)',
  title_author_corroborated: 'same title + same author',
  title_semantic_corroborated: 'same title + similar content',
  semantic_098: 'near-identical content',
};

// The staged cover lives on game_pipeline_state.image (superuser-only collection): a plain <img
// src> would 403. Fetch with the auth token and use an object URL.
function ReviewScreenshot({ id, title }: { id: string; title: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let objUrl: string | null = null;
    (async () => {
      try {
        const res = await authedFetch(`/api/pipeline/review/${id}/screenshot`, { method: 'GET' });
        if (!res.ok) { if (!cancelled) setFailed(true); return; }
        const blob = await res.blob();
        objUrl = URL.createObjectURL(blob);
        if (cancelled) { URL.revokeObjectURL(objUrl); return; }
        setUrl(objUrl);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => { cancelled = true; if (objUrl) URL.revokeObjectURL(objUrl); };
  }, [id]);

  if (failed) return null;
  if (!url) {
    return (
      <Box sx={{
        my: 2, height: 160, display: 'flex', alignItems: 'center', justifyContent: 'center',
        border: '1px dashed #555', borderRadius: 1, color: '#888',
      }}>
        <CircularProgress size={22} />
      </Box>
    );
  }
  return (
    <Box sx={{ my: 2 }}>
      <Box component="a" href={url} target="_blank" rel="noopener noreferrer" sx={{ display: 'block' }}>
        <Box
          component="img"
          src={url}
          alt={`Screenshot of ${title}`}
          sx={{
            display: 'block', width: '100%', maxHeight: 420, objectFit: 'contain',
            objectPosition: 'top', borderRadius: 1, border: '1px solid #555', bgcolor: '#1c1c1c',
          }}
        />
      </Box>
    </Box>
  );
}

type Draft = 'rework' | 'escalate' | 'junk';
const DRAFT: Record<Draft, { hint: string; send: string; color: 'warning' | 'info' | 'error'; need: boolean }> = {
  rework: { hint: 'What must the pipeline fix? (goes to the fixer and into the thread)', send: 'Send to rework', color: 'warning', need: true },
  escalate: { hint: 'What is the question? Someone with more say will decide.', send: 'Pass it up', color: 'info', need: true },
  junk: { hint: 'Why is it junk? (optional – an agent double-checks, then the owner decides)', send: 'Mark as junk', color: 'error', need: false },
};

export interface ReviewCardProps {
  it: ReviewItem;
  ov?: OverviewItem;
  nc?: ModNoteCount;
  busy: boolean;
  onApprove: () => void;
  onReject: () => void;
  onRework: (note: string) => Promise<boolean>;
  onFlag: (kind: ReviewFlagKind | 'clear', note: string) => Promise<boolean>;
  onMeta: (patch: Partial<GameMetaValue>) => void;
  onNotes: (sm: ModNoteCount) => void;
  onLeft: () => void;  // the item left the queue from inside (static pages editor)
  notify: (msg: string, sev: 'success' | 'error') => void;
}

export default function ReviewCard({
  it, ov, nc, busy, onApprove, onReject, onRework, onFlag, onMeta, onNotes, onLeft, notify,
}: ReviewCardProps) {
  const [openEdit, setOpenEdit] = useState(false);
  const [openFrame, setOpenFrame] = useState(false);
  const [coverVer, setCoverVer] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [text, setText] = useState('');

  const link = it.source_url || it.original_url || '';
  const stat = ov?.kind ? ov.kind === 'img' : !it.hosted_url;
  const clickable = !!ov?.markup;
  const flag = ov?.flag;

  const openDraft = (d: Draft) => { setDraft((p) => (p === d ? null : d)); setText(''); };
  const sendDraft = async () => {
    if (!draft) return;
    const note = text.trim();
    if (DRAFT[draft].need && !note) { notify('Write a comment first', 'error'); return; }
    const ok = draft === 'rework' ? await onRework(note) : await onFlag(draft, note);
    if (ok) { setDraft(null); setText(''); }
  };

  return (
    <Paper sx={{
      p: { xs: 1.5, sm: 3 }, my: 3, bgcolor: '#2e2e2e', color: '#e0e0e0', borderRadius: 2,
      borderLeft: '5px solid', borderLeftColor: stat ? 'warning.main' : 'info.main',
    }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 1 }}>
        <Chip
          size="small"
          color={stat ? 'warning' : 'info'}
          label={stat ? `STATIC${ov?.pages ? ` · ${ov.pages} pages` : ''}` : 'INTERACTIVE'}
          sx={{ fontWeight: 700 }}
        />
        {nc && nc.last > modNotesSeen('review', it.id) && (
          <Chip size="small" color="error" label={`💬 ${nc.n} new`} />
        )}
        <Typography variant="h6">{it.title || it.slug}</Typography>
        <Typography sx={{ color: '#aaa' }}>by {it.author || 'unknown'}</Typography>
        <Chip
          size="small"
          label={it.type || (it.nsfw ? 'NSFW' : 'type not set')}
          color={it.type === 'NSFW' || it.nsfw ? 'error' : it.type === 'SFW' ? 'success' : 'warning'}
        />
        {clickable && (
          <Chip size="small" color="success" variant="outlined"
            label={`✓ cards marked${ov?.markup?.cards ? ` · ${ov.markup.cards}` : ''}`} />
        )}
        {stat && !clickable && (
          <Chip size="small" variant="outlined" label="not clickable yet" sx={{ color: '#bbb', borderColor: '#666' }} />
        )}
        {it.publish_mode && it.publish_mode !== 'create' && (
          <Chip size="small" variant="outlined" color="info" label={`mode: ${it.publish_mode}`} />
        )}
        {it.community && (
          <Chip size="small" color="secondary"
            label={it.submitter ? `suggested by ${it.submitter}` : 'community suggestion'} />
        )}
      </Box>

      {flag && (
        <Alert
          severity={flag.kind === 'ready' ? 'success' : flag.kind === 'junk' ? 'error' : 'info'}
          sx={{ mb: 2 }}
          action={(
            <Button color="inherit" size="small" disabled={busy} onClick={() => onFlag('clear', '')}>
              Clear
            </Button>
          )}
        >
          {FLAG_TEXT[flag.kind] || flag.kind}{flag.by ? ` by ${flag.by}` : ''}{flag.note ? `: ${flag.note}` : ''}
        </Alert>
      )}

      {stat && ov?.archive_dir && (
        <Typography variant="caption" sx={{ color: '#888', display: 'block', mb: 1, wordBreak: 'break-all' }}>
          Archive: {ov.archive_dir}{ov.version ? ` · ${ov.version}` : ''}
        </Typography>
      )}
      {ov?.rework?.note && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Back from rework{ov.rework.by ? ` (sent by ${ov.rework.by})` : ''}: {ov.rework.note}
        </Alert>
      )}

      {(it.review_reasons?.length > 0 || it.dedup_note) && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mb: it.dedup_note ? 0.5 : 0 }}>
            {it.review_reasons?.map((r) => (
              <Chip key={r} size="small" color="warning" label={REASON_LABEL[r] || r} />
            ))}
          </Box>
          {it.dedup_note && (
            <Typography variant="body2">
              {it.dedup_note}
              {it.dedup_candidate && (
                <>
                  {' – '}
                  <a href={`/game/${it.dedup_candidate}`} target="_blank" rel="noopener noreferrer"
                    style={{ color: '#90caf9' }}>
                    {it.dedup_candidate_title || it.dedup_candidate} ↗
                  </a>
                </>
              )}
            </Typography>
          )}
        </Alert>
      )}

      {link && !link.startsWith('local-static://') && (
        <Typography variant="body2" sx={{ color: '#aaa', mb: 1, wordBreak: 'break-all' }}>
          Source:{' '}
          <a href={link} target="_blank" rel="noopener noreferrer" style={{ color: '#90caf9' }}>
            {link} ↗
          </a>
        </Typography>
      )}

      {it.image && <ReviewScreenshot key={`${it.id}-${coverVer}`} id={it.id} title={it.title || it.slug} />}

      {it.description ? (
        <Box sx={{ my: 1.5, p: 1.5, bgcolor: '#262626', borderRadius: 1, maxHeight: 220, overflowY: 'auto' }}>
          <Typography variant="body2" sx={{ color: '#ccc', whiteSpace: 'pre-wrap' }}>{it.description}</Typography>
        </Box>
      ) : (
        <Typography variant="body2" sx={{ color: '#888', my: 1.5, fontStyle: 'italic' }}>No description.</Typography>
      )}

      <Box sx={{ my: 1.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 1 }}>
          <Typography variant="subtitle2" sx={{ color: '#e0e0e0' }}>Tags</Typography>
          <Button size="small" onClick={() => setOpenEdit((p) => !p)}>
            {openEdit ? 'Done editing' : 'Edit title / authors / tags'}
          </Button>
        </Box>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
          {it.tags.map((t) => <Chip key={t.id} size="small" label={t.name} />)}
          {it.tags.length === 0 && <Typography variant="caption" sx={{ color: '#888' }}>No tags</Typography>}
        </Box>
        {it.aliases && (
          <Typography variant="caption" sx={{ color: '#888', display: 'block', mt: 0.5 }}>
            aka {it.aliases.split('\n').filter(Boolean).join(' · ')}
          </Typography>
        )}
        <Collapse in={openEdit} unmountOnExit>
          <Box sx={{ mt: 1.5, borderTop: '1px solid #444', pt: 1.5 }}>
            <GameMetaEditor
              value={{ title: it.title || '', aliases: it.aliases || '', authors: it.authors || [], tags: it.tags || [] }}
              fields={['title', 'aliases', 'authors', 'tags']}
              adapter={pipelineAdapter(it.id, { aliases: it.has_aliases !== false })}
              onSaved={onMeta}
              saveLabel="Save metadata"
              dense
            />
          </Box>
        </Collapse>
      </Box>

      {stat && (
        <Box sx={{ my: 2 }}>
          <Typography variant="subtitle2">Pages</Typography>
          <Typography variant="caption" sx={{ color: '#888', display: 'block' }}>
            Tap a page to view it, move it, remove it, make it the cover or cut it.
          </Typography>
          <StaticPagesEditor
            id={it.id}
            mode="review"
            onToast={notify}
            onCoverChanged={() => setCoverVer((v) => v + 1)}
            onLeftQueue={onLeft}
          />
        </Box>
      )}

      {!stat && <Box sx={{ my: 2 }}>
        <Button size="small" href={it.hosted_url} target="_blank" rel="noopener noreferrer">Open in new tab ↗</Button>
        {openFrame ? (
          <Box
            component="iframe"
            src={it.hosted_url}
            title={it.slug}
            sandbox="allow-scripts allow-same-origin allow-popups"
            sx={{
              mt: 1, height: '70vh', border: '1px solid #555',
              width: { xs: '100vw', md: '100%' },
              ml: { xs: 'calc(50% - 50vw)', md: 0 },
              borderRadius: { xs: 0, md: 1 },
              borderLeft: { xs: 'none', md: '1px solid #555' },
              borderRight: { xs: 'none', md: '1px solid #555' },
            }}
          />
        ) : (
          <Box
            onClick={() => setOpenFrame(true)}
            sx={{
              mt: 1, py: 6, textAlign: 'center', cursor: 'pointer',
              border: '1px dashed #555', color: '#888', '&:hover': { bgcolor: '#383838' },
              width: { xs: '100vw', md: '100%' },
              ml: { xs: 'calc(50% - 50vw)', md: 0 },
              borderRadius: { xs: 0, md: 1 },
              borderLeft: { xs: 'none', md: '1px dashed #555' },
              borderRight: { xs: 'none', md: '1px dashed #555' },
            }}
          >
            ▶ Load live preview
          </Box>
        )}
      </Box>}

      <ModThread kind="review" target={it.id} summary={nc} legacyNote={it.moderator_note} onChange={onNotes} />

      {draft && (
        <Box sx={{ display: 'flex', gap: 1, my: 1.5, alignItems: 'flex-start' }}>
          <TextField
            fullWidth
            size="small"
            multiline
            maxRows={4}
            autoFocus
            placeholder={DRAFT[draft].hint}
            value={text}
            onChange={(e) => setText(e.target.value)}
            InputProps={{ style: { color: '#e0e0e0' } }}
            sx={{ '& .MuiOutlinedInput-root': { '& fieldset': { borderColor: '#aaa' } } }}
          />
          <Button
            variant="contained"
            color={DRAFT[draft].color}
            disabled={busy || (DRAFT[draft].need && !text.trim())}
            onClick={sendDraft}
            sx={{ whiteSpace: 'nowrap' }}
          >
            {DRAFT[draft].send}
          </Button>
        </Box>
      )}

      <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', mt: 1.5 }}>
        {stat && !clickable ? (
          <Button
            variant="contained"
            color="success"
            disabled={busy || flag?.kind === 'ready'}
            title="Static games are released clickable only. This marks the game as checked; it can be approved once its cards are marked."
            onClick={() => onFlag('ready', '')}
          >
            Looks good – wait for markup
          </Button>
        ) : (
          <Button variant="contained" color="success" disabled={busy} onClick={onApprove}>
            Approve → publish
          </Button>
        )}
        <Button variant="outlined" color="info" disabled={busy}
          title="Leave a comment and pass the game to someone with more say"
          onClick={() => openDraft('escalate')}>
          Comment & pass up ⬆
        </Button>
        <Button variant="outlined" color="warning" disabled={busy}
          title="Send back to the pipeline with a note on what to fix (not final, unlike Reject)"
          onClick={() => openDraft('rework')}>
          Rework ↺
        </Button>
        <Button variant="outlined" color="error" disabled={busy}
          title="Probably not worth publishing: an agent double-checks, the owner decides"
          onClick={() => openDraft('junk')}>
          Junk? 🗑
        </Button>
        <Button variant="outlined" color="error" disabled={busy} onClick={onReject}>
          Reject
        </Button>
      </Box>
    </Paper>
  );
}
