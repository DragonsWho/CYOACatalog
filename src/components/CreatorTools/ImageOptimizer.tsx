import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  LinearProgress,
  Paper,
  Slider,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import type { OptimizerReply } from './optimizerWorker';
const size = (n: number) => `${(n / 1048576).toFixed(2)} MB`;
export default function ImageOptimizer() {
  const [project, setProject] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [quality, setQuality] = useState(60);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ progress: 0, total: 1, name: '' });
  const [error, setError] = useState('');
  const [result, setResult] = useState<Extract<OptimizerReply, { blob: Blob }> | null>(null);
  const [resultUrl, setResultUrl] = useState('');
  const worker = useRef<Worker | null>(null),
    folder = useRef<HTMLInputElement>(null);
  useEffect(() => {
    folder.current?.setAttribute('webkitdirectory', '');
    return () => worker.current?.terminate();
  }, []);
  useEffect(
    () => () => {
      if (resultUrl) URL.revokeObjectURL(resultUrl);
    },
    [resultUrl],
  );
  const select = (input: FileList | null) => {
    if (!input?.length) return;
    const list = Array.from(input);
    setError('');
    setResult(null);
    setResultUrl('');
    setFiles([]);
    if (list.length > 2000 || list.reduce((n, f) => n + f.size, 0) > 512 * 1048576) {
      setError('Choose at most 2,000 images and 512 MB at a time.');
      return;
    }
    if (project && (list.length !== 1 || list[0].size > 95 * 1048576)) {
      setError('Choose one project JSON file, up to 95 MB.');
      return;
    }
    if (!project && list.some((f) => !/^image\/(png|jpeg|webp|avif|gif)$/.test(f.type))) {
      setError('Choose PNG, JPEG, WebP, AVIF or GIF images. Other files are not changed.');
      return;
    }
    setFiles(list);
  };
  const cancel = () => {
    worker.current?.terminate();
    worker.current = null;
    setBusy(false);
  };
  const start = () => {
    setError('');
    setResult(null);
    setResultUrl('');
    setBusy(true);
    setProgress({ progress: 0, total: files.length, name: 'Starting…' });
    try {
      const w = new Worker(new URL('./optimizerWorker.ts', import.meta.url), { type: 'module' });
      worker.current = w;
      w.onmessage = (event: MessageEvent<OptimizerReply>) => {
        const data = event.data;
        if ('error' in data) {
          setError(data.error);
          cancel();
        } else if ('blob' in data) {
          setResult(data);
          setResultUrl(URL.createObjectURL(data.blob));
          cancel();
        } else setProgress(data);
      };
      w.onerror = () => {
        setError('The image worker stopped. Try fewer or smaller images, using a recent browser.');
        cancel();
      };
      w.postMessage({ files, quality, project });
    } catch (e) {
      setError((e as Error).message);
      cancel();
    }
  };
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 } }}>
      <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
        Convert to AVIF
      </Typography>
      <Typography color="text.secondary" variant="body2" sx={{ mb: 2 }}>
        Images stay on your device and keep their dimensions. GIFs, animations and files that would grow are left
        unchanged.
      </Typography>
      <ToggleButtonGroup
        value={project ? 'project' : 'images'}
        exclusive
        onChange={(_, v) => {
          if (v) {
            setProject(v === 'project');
            setFiles([]);
            setResult(null);
            setResultUrl('');
            setError('');
          }
        }}
        disabled={busy}
        sx={{ mb: 2 }}
        size="small"
      >
        <ToggleButton value="images">Image files</ToggleButton>
        <ToggleButton value="project">ICC project.json</ToggleButton>
      </ToggleButtonGroup>
      <Stack
        gap={1.5}
        alignItems="center"
        sx={{ p: { xs: 2, sm: 3 }, border: '1px dashed #54545b', borderRadius: 2, bgcolor: '#141416' }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (!busy) select(e.dataTransfer.files);
        }}
      >
        <Typography fontWeight={500}>{project ? 'Drop project.json here' : 'Drop images here'}</Typography>
        <Stack direction="row" flexWrap="wrap" useFlexGap gap={1} justifyContent="center">
          <Button component="label" variant="outlined" disabled={busy}>
            Choose {project ? 'project.json' : 'images'}
            <input
              type="file"
              accept={project ? '.json' : 'image/png,image/jpeg,image/webp,image/avif,image/gif'}
              multiple={!project}
              hidden
              onChange={(e) => {
                select(e.target.files);
                e.target.value = '';
              }}
            />
          </Button>
          <Button
            component="label"
            variant="outlined"
            disabled={busy}
            sx={{ display: project ? 'none' : undefined }}
          >
            Choose image folder
            <input
              ref={folder}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                select(e.target.files);
                e.target.value = '';
              }}
            />
          </Button>
        </Stack>
        <Typography textAlign="center" variant="body2" color="text.secondary">
          {project
            ? 'Embedded images only · Up to 95 MB'
            : 'PNG, JPEG, WebP, GIF or AVIF · Up to 2,000 files and 512 MB'}
        </Typography>
      </Stack>
      <Typography variant="body2" mt={2} color="text.secondary">
        {project
          ? 'Download a new project.json with optimized embedded images. External links stay unchanged.'
          : 'The ZIP includes a list of renamed files. Update those links in your game after conversion.'}
      </Typography>
      {files.length > 0 && (
        <Typography sx={{ mt: 2 }}>
          {files.length} {project ? 'project' : files.length === 1 ? 'image' : 'images'} ·{' '}
          {size(files.reduce((n, f) => n + f.size, 0))}
        </Typography>
      )}
      <Box sx={{ maxWidth: 400, my: 2 }}>
        <Typography id="avif-quality" variant="body2">
          AVIF quality · {quality}
        </Typography>
        <Slider
          aria-labelledby="avif-quality"
          value={quality}
          min={30}
          max={90}
          step={5}
          disabled={busy}
          onChange={(_, v) => {
            setQuality(v as number);
            setResult(null);
            setResultUrl('');
          }}
        />
      </Box>
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      {busy ? (
        <Stack spacing={1}>
          <Typography role="status" variant="body2">
            {progress.progress} / {progress.total} · {progress.name}
          </Typography>
          <LinearProgress variant="determinate" value={(100 * progress.progress) / progress.total} />
          <Button onClick={cancel}>Cancel</Button>
        </Stack>
      ) : (
        <Button variant="contained" disabled={!files.length} onClick={start}>
          Optimize {project ? 'project' : 'images'}
        </Button>
      )}
      {result && (
        <Alert severity="success" sx={{ mt: 2 }}>
          <Typography>
            {result.converted} converted · {result.kept} kept · {size(result.before)} → {size(result.after)}
          </Typography>
          <Button component="a" href={resultUrl} download={result.name}>
            Download {result.name}
          </Button>
          <Typography variant="caption" display="block">
            Keep your original files until you have checked the result in your game.
          </Typography>
        </Alert>
      )}
    </Paper>
  );
}
