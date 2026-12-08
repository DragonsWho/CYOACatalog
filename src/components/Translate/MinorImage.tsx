// Picture reports: a proofreader flags a game picture showing a minor (or someone who looks like one),
// kind=minor_image, or with untranslated text in it, kind=image_text, and may attach a replacement
// (file / paste / link; for image_text usually the translated picture). One tr_comments row; the text
// carries machine-readable lines the card turns back into thumbnails:
//   picture: <url of the picked game image>
//   replacement: tr-img:<uploaded name> | <url>

import { useEffect, useState, type ClipboardEvent } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Link, Stack, TextField, Typography,
} from '@mui/material';
import { ApiError, Comment, trApi } from './api';
import { useDesk } from './deskContext';
import { useT } from './i18n';

const PIC = 'picture: ';
const REPL = 'replacement: ';
const OWN = 'tr-img:'; // a desk upload (tr_images.go trImgRef)

function parseMinorReport(text: string): { note: string; picture: string; replacement: string } {
  let picture = '';
  let replacement = '';
  const note: string[] = [];
  for (const line of text.split('\n')) {
    if (line.startsWith(PIC)) picture = line.slice(PIC.length).trim();
    else if (line.startsWith(REPL)) replacement = line.slice(REPL.length).trim();
    else note.push(line);
  }
  return { note: note.join('\n').trim(), picture, replacement };
}

const thumb = { maxWidth: 160, maxHeight: 160, borderRadius: 4, display: 'block' } as const;

function isHttp(s: string) { return /^https?:\/\//i.test(s); }

// A picture the desk stored (members only → fetched with auth) or a plain link.
export function ReportImage({ src, label }: { src: string; label: string }) {
  const d = useDesk();
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!src.startsWith(OWN)) { setUrl(isHttp(src) ? src : ''); return; }
    let obj = '';
    let live = true;
    trApi.imageBlob(d.key, src.slice(OWN.length))
      .then((b) => { obj = URL.createObjectURL(b); if (live) setUrl(obj); else URL.revokeObjectURL(obj); })
      .catch(() => {});
    return () => { live = false; if (obj) URL.revokeObjectURL(obj); };
  }, [src, d.key]);
  if (!url) return null;
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Link href={url} target="_blank" rel="noopener noreferrer">
        <img src={url} alt={label} style={thumb} referrerPolicy="no-referrer" />
      </Link>
    </Box>
  );
}

export function MinorReportBody({ text }: { text: string }) {
  const t = useT();
  const r = parseMinorReport(text);
  return (
    <>
      {r.note && <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', mt: 0.5 }}>{r.note}</Typography>}
      {(r.picture || r.replacement) && (
        <Stack direction="row" spacing={1.5} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
          {r.picture && <ReportImage src={r.picture} label={t('In the game', '게임 속 그림')} />}
          {r.replacement && <ReportImage src={r.replacement} label={t('Suggested replacement', '교체 제안')} />}
        </Stack>
      )}
    </>
  );
}

// Replacement picture input shared by the report and replace dialogs: file / paste (Ctrl+V) / link.
// resolve() uploads a file to the desk and gives the src for image-fixes ('' = nothing chosen).
function usePictureInput() {
  const t = useT();
  const d = useDesk();
  const [file, setFile] = useState<File | null>(null);
  const [link, setLink] = useState('');
  const [preview, setPreview] = useState('');

  useEffect(() => {
    if (!file) { setPreview(''); return; }
    const p = URL.createObjectURL(file);
    setPreview(p);
    return () => URL.revokeObjectURL(p);
  }, [file]);

  const takeFile = (f: File | null | undefined) => {
    if (!f) return;
    if (!f.type.startsWith('image/')) { d.toast(t('That is not a picture.', '그림 파일이 아니에요.'), 'error'); return; }
    if (f.size > 8 << 20) { d.toast(t('Up to 8 MB, please.', '8MB 이하로 올려 주세요.'), 'error'); return; }
    setFile(f);
    setLink('');
  };
  const reset = () => { setFile(null); setLink(''); };
  const onPaste = (e: ClipboardEvent) => takeFile(Array.from(e.clipboardData.files)[0]);
  const empty = !file && !link.trim();
  // throws on a bad link; the caller toasts it
  const resolve = async (): Promise<string> => {
    const url = link.trim();
    if (url && !isHttp(url)) throw new Error(t('The link must start with https://', '링크는 https:// 로 시작해야 해요.'));
    if (file) return OWN + (await trApi.uploadImage(d.key, file)).name;
    return url;
  };

  const node = (
    <>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
        <Button size="small" variant="outlined" component="label">
          {t('Choose file', '파일 선택')}
          <input hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => takeFile(e.target.files?.[0])} />
        </Button>
        <Typography variant="caption" color="text.secondary">{t('or paste (Ctrl+V)', '또는 붙여넣기 (Ctrl+V)')}</Typography>
      </Stack>
      {preview && (
        <Stack direction="row" spacing={1} alignItems="flex-end" sx={{ mt: 1 }}>
          <img src={preview} alt="" style={thumb} />
          <Button size="small" color="inherit" onClick={() => setFile(null)}>{t('Remove', '빼기')}</Button>
        </Stack>
      )}
      {!file && (
        <TextField
          label={t('…or a link to a picture', '…또는 그림 링크')} fullWidth size="small" sx={{ mt: 1 }}
          value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://"
        />
      )}
    </>
  );
  return { node, onPaste, reset, resolve, empty };
}

export type PictureReportKind = 'minor_image' | 'image_text';

export function MinorImageDialog({ u, picked, open, onClose, onDone, kind = 'minor_image' }: {
  u: string; picked: string; open: boolean; onClose: () => void; onDone: () => void; kind?: PictureReportKind;
}) {
  const t = useT();
  const d = useDesk();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const pic = usePictureInput();
  const minor = kind === 'minor_image';

  useEffect(() => { if (!open) { setNote(''); pic.reset(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async () => {
    setBusy(true);
    try {
      const replacement = await pic.resolve();
      const lines = [note.trim() || (minor
        ? t('This picture shows a minor.', '이 그림에 미성년자가 나와요.')
        : t('There is untranslated text in a picture here.', '여기 그림 속에 번역되지 않은 글자가 있어요.'))];
      if (picked) lines.push(PIC + picked);
      if (replacement) lines.push(REPL + replacement);
      await trApi.comment(d.key, { u, kind, text: lines.join('\n') });
      d.toast(minor
        ? t('Reported, thanks! We will replace it before publishing.', '알려 주셔서 고마워요! 게시 전에 교체할게요.')
        : t('Reported, thanks!', '알려 주셔서 고마워요!'), 'success');
      onDone();
    } catch (e) {
      d.toast(e instanceof ApiError ? e.message : String((e as Error).message ?? e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>{minor ? t('Minor in this picture', '이 그림에 미성년자가 있어요') : t('Untranslated text in this picture', '그림 속 글자가 번역 안 됨')}</DialogTitle>
      <DialogContent onPaste={pic.onPaste}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {minor
            ? t('The picture of this option shows a child or someone who looks underage. We replace such pictures before the game is published. A replacement suggestion helps a lot.',
              '이 선택지의 그림에 아이나 미성년자로 보이는 인물이 나와요. 이런 그림은 게시 전에 교체합니다. 교체할 그림을 제안해 주시면 큰 도움이 돼요.')
            : t('The picture of this option has text that is not translated. If you have a translated version of the picture (same size and proportions), attach it: a trusted proofreader can put it into the game.',
              '이 선택지의 그림에 번역되지 않은 글자가 있어요. 번역된 그림(같은 크기와 비율)이 있으면 첨부해 주세요. 검수자가 게임에 넣을 수 있어요.')}
        </Typography>
        {picked
          ? <Box sx={{ mb: 1 }}><ReportImage src={picked} label={t('Picked in the game', '게임에서 고른 그림')} /></Box>
          : (
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>
              {t('Tip: pick the picture itself in the game, so we know which one.', '팁: 게임에서 그림 자체를 선택하면 어떤 그림인지 정확히 알 수 있어요.')}
            </Typography>
          )}
        <TextField
          label={t('What is wrong (optional)', '무엇이 문제인지 (선택)')} fullWidth multiline minRows={2} size="small"
          value={note} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 1500 }}
        />
        <Typography variant="subtitle2" sx={{ mt: 1.5 }}>
          {minor ? t('Replacement (optional)', '교체할 그림 (선택)') : t('Translated picture (optional)', '번역된 그림 (선택)')}
        </Typography>
        {pic.node}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} color="inherit">{t('Cancel', '취소')}</Button>
        <Button variant="contained" color={minor ? 'error' : 'primary'} disabled={busy} onClick={send}>{t('Report', '알리기')}</Button>
      </DialogActions>
    </Dialog>
  );
}

// Trusted+ (lab flag picFix): put a picture of the game in place of another one by hand – a redrawn or
// translated picture. With `comment` it answers that report (the server resolves it).
export function ReplacePictureDialog({ u, comment, open, onClose, onDone }: {
  u: string; comment?: string; open: boolean; onClose: () => void; onDone?: () => void;
}) {
  const t = useT();
  const d = useDesk();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const pic = usePictureInput();
  const target = lineTarget(u);
  const now = d.imageFixes[target];
  const picked = d.pickedImage(u);

  useEffect(() => { if (!open) { setNote(''); pic.reset(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async () => {
    setBusy(true);
    try {
      const src = await pic.resolve();
      if (!src) throw new Error(t('Choose a picture first.', '먼저 그림을 고르세요.'));
      await d.setImageFix({ target, src, note: note.trim(), comment });
      d.toast(t('Picture replaced', '그림을 교체했어요'), 'success');
      onDone?.();
      onClose();
    } catch (e) {
      d.toast(e instanceof ApiError ? e.message : String((e as Error).message ?? e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>{t('Replace the picture', '그림 교체')}</DialogTitle>
      <DialogContent onPaste={pic.onPaste}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {t('The new picture shows in the game on the desk at once and goes into the published game. Keep the same proportions as the old one.',
            '새 그림은 바로 게임에 보이고 게시되는 게임에도 들어가요. 원래 그림과 같은 비율로 맞춰 주세요.')}
        </Typography>
        <Stack direction="row" spacing={1.5} sx={{ mb: 1 }} flexWrap="wrap" useFlexGap>
          {picked && <ReportImage src={picked} label={t('In the game', '게임 속 그림')} />}
          {now?.img && !now.cut && !now.remove && <ReportImage src={now.img} label={t('Current replacement', '지금 교체된 그림')} />}
        </Stack>
        {!picked && (
          <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>
            {t(`Picture of ${target}`, `${target}의 그림`)}
          </Typography>
        )}
        {pic.node}
        <TextField
          label={t('Note (optional)', '메모 (선택)')} fullWidth size="small" sx={{ mt: 1.5 }}
          value={note} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 500 }}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} color="inherit">{t('Cancel', '취소')}</Button>
        <Button variant="contained" disabled={busy || pic.empty} onClick={send}>{t('Replace', '교체')}</Button>
      </DialogActions>
    </Dialog>
  );
}

// Container of a line: r.X/o.Y#text → r.X/o.Y (the picture belongs to the row / option / addon).
export function lineTarget(u: string): string {
  return u.split('#')[0].replace(/\/[qs]\d+$/, '');
}

// Trusted+: turn a report into a decision. Accepting resolves the report (server side; a minor_image
// report stays open until the coordinator closes it). A text-in-picture report only offers its picture.
export function MinorReportActions({ c, onChanged }: { c: Comment; onChanged?: () => void }) {
  const t = useT();
  const d = useDesk();
  const [busy, setBusy] = useState(false);
  if (!d.canModerate || !c.u) return null;
  const target = lineTarget(c.u);
  const { replacement } = parseMinorReport(c.text);
  const minor = c.kind === 'minor_image';
  if (!minor && !replacement) return null;
  const act = async (f: { src?: string; remove?: boolean; cut?: boolean }, done: string) => {
    setBusy(true);
    try {
      await d.setImageFix({ target, comment: c.id, ...f });
      d.toast(done, 'success');
      onChanged?.();
    } catch (e) {
      d.toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
      {replacement && (
        <Button size="small" variant="contained" color="success" disabled={busy}
          onClick={() => act({ src: replacement }, t('Picture replaced', '그림을 교체했어요'))}>
          {t('Use this picture', '이 그림으로 교체')}
        </Button>
      )}
      {minor && (<>
        <Button size="small" variant="outlined" disabled={busy}
          onClick={() => act({ remove: true }, t('Picture removed', '그림을 뺐어요'))}>
          {t('Remove picture', '그림 빼기')}
        </Button>
        <Button size="small" variant="outlined" color="error" disabled={busy}
          onClick={() => act({ cut: true }, t('The option will be cut on publish', '게시할 때 이 선택지를 빼요'))}>
          {t('Cut option', '선택지 빼기')}
        </Button>
      </>)}
    </Stack>
  );
}

// On a line: what was decided for its picture (+ undo for trusted+).
export function PictureFixStatus({ u }: { u: string }) {
  const t = useT();
  const d = useDesk();
  const target = lineTarget(u);
  const f = d.imageFixes[target];
  if (!f) return null;
  const undo = async () => {
    try { await d.setImageFix({ target, undo: true }); d.toast(t('Back to the original picture', '원래 그림으로 되돌렸어요'), 'info'); }
    catch (e) { d.toast(e instanceof ApiError ? e.message : String(e), 'error'); }
  };
  const what = f.cut ? t('Option will be cut on publish', '게시할 때 선택지를 빼요')
    : f.remove ? t('Picture removed', '그림을 뺐어요') : t('Picture replaced', '그림 교체됨');
  return (
    <Alert severity={f.cut ? 'warning' : 'success'} sx={{ mt: 1, py: 0 }}
      action={d.canModerate ? <Button size="small" color="inherit" onClick={undo}>{t('Undo', '되돌리기')}</Button> : undefined}>
      <Stack spacing={0.5}>
        <span>{what}</span>
        {f.img && !f.cut && !f.remove && <ReportImage src={f.img} label="" />}
      </Stack>
    </Alert>
  );
}
