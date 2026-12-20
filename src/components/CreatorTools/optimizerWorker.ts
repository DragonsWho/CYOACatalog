/// <reference lib="webworker" />
import encode from '@jsquash/avif/encode';
import { zipFiles } from './zip';
export type OptimizerJob = { files: File[]; quality: number; project: boolean };
export type OptimizerReply =
  | { progress: number; total: number; name: string }
  | { blob: Blob; name: string; before: number; after: number; converted: number; kept: number }
  | { error: string };
const post = (reply: OptimizerReply) => (self as DedicatedWorkerGlobalScope).postMessage(reply);

async function optimize(file: Blob, quality: number): Promise<Blob> {
  const head = new Uint8Array(await file.slice(0, 1048576).arrayBuffer());
  const text = new TextDecoder('latin1').decode(head);
  // Canvas captures only one animation frame. Preserve animated sources instead of flattening them.
  if (
    text.startsWith('GIF8') ||
    (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP' && text.includes('ANIM')) ||
    text.includes('acTL') ||
    text.slice(0, 64).includes('avis')
  )
    return file;
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > 30_000_000)
      throw new Error('This image exceeds 30 megapixels. Split or resize it first.');
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height),
      ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot process images in a worker.');
    ctx.drawImage(bitmap, 0, 0);
    const encoded = await encode(ctx.getImageData(0, 0, bitmap.width, bitmap.height), { quality, speed: 8 });
    return encoded.byteLength < file.size ? new Blob([encoded], { type: 'image/avif' }) : file;
  } finally {
    bitmap.close();
  }
}

function base64(blob: Blob): Promise<string> {
  return blob.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    let result = '';
    for (let i = 0; i < bytes.length; i += 32768) result += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(result);
  });
}

self.onmessage = async (event: MessageEvent<OptimizerJob>) => {
  try {
    const { files, quality, project } = event.data;
    let converted = 0,
      kept = 0;
    const before = files.reduce((n, f) => n + f.size, 0);
    if (project) {
      const data: unknown = JSON.parse(await files[0].text());
      if (!data || typeof data !== 'object') throw new Error('Choose an ICC project JSON object.');
      const targets: { parent: Record<string, unknown>; key: string; value: string }[] = [];
      const stack: unknown[] = [data];
      while (stack.length) {
        const item = stack.pop();
        if (!item || typeof item !== 'object') continue;
        for (const [key, value] of Object.entries(item)) {
          if (typeof value === 'string' && /^data:image\/(png|jpeg|webp|avif|gif);base64,/i.test(value))
            targets.push({ parent: item as Record<string, unknown>, key, value });
          else if (value && typeof value === 'object') stack.push(value);
        }
      }
      if (!targets.length)
        throw new Error(
          'No embedded images found. For projects with external images, optimize the image folder instead.',
        );
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        post({ progress: i, total: targets.length, name: `Embedded image ${i + 1}` });
        const comma = t.value.indexOf(','),
          type = t.value.slice(5, t.value.indexOf(';')),
          binary = atob(t.value.slice(comma + 1));
        const original = new Blob([Uint8Array.from(binary, (c) => c.charCodeAt(0))], { type });
        const result = await optimize(original, quality);
        if (result === original) kept++;
        else {
          t.parent[t.key] = `data:image/avif;base64,${await base64(result)}`;
          converted++;
        }
      }
      const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
      post({ blob, name: 'project.json', before, after: blob.size, converted, kept });
    } else {
      const output: { name: string; blob: Blob }[] = [],
        mapping: { original: string; output: string }[] = [];
      const names = new Set<string>();
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        post({ progress: i, total: files.length, name: file.name });
        const result = await optimize(file, quality);
        let name = (file.webkitRelativePath || file.name).replace(/\\/g, '/');
        if (name.split('/').some((p) => p === '..' || !p)) throw new Error('Invalid image path.');
        if (result === file) kept++;
        else {
          name = name.replace(/\.[^.]+$/, '') + '.avif';
          converted++;
        }
        if (names.has(name))
          throw new Error(`Two images would have the same output name: ${name}. Rename one and try again.`);
        names.add(name);
        output.push({ name, blob: result });
        mapping.push({ original: file.webkitRelativePath || file.name, output: name });
      }
      output.push({
        name: 'cyoa-image-paths.json',
        blob: new Blob([JSON.stringify(mapping, null, 2)], { type: 'application/json' }),
      });
      const after = output.reduce((n, f) => n + f.blob.size, 0);
      const blob = await zipFiles(output);
      post({ blob, name: 'optimized-images.zip', before, after, converted, kept });
    }
  } catch (e) {
    post({ error: e instanceof Error ? e.message : String(e) });
  }
};
