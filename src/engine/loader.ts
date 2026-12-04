/** Downloads every asset up front (so playback never stalls on the network), with progress + retry.
 *  Images are kept as compressed blobs and decoded on demand (see story/assets.ts). */
export type Progress = (loaded: number, total: number) => void;

async function fetchWithProgress(url: string, onBytes: (n: number) => void, tries = 3): Promise<Blob> {
  let lastErr: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { cache: 'force-cache' });
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      if (!res.body) { const b = await res.blob(); onBytes(b.size); return b; }
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let n = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); n += value.length; onBytes(value.length);
      }
      return new Blob(chunks as BlobPart[], { type: res.headers.get('content-type') || '' });
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw lastErr;
}

export interface LoadItem { key: string; url: string; kind: 'image' | 'audio' | 'json'; weight: number; }
export type Img = HTMLImageElement | ImageBitmap;
export interface Loaded { blobs: Map<string, Blob>; audioUrl: string; }

/** Bitmaps created upside down for WebGL (UNPACK_FLIP_Y does not apply to ImageBitmap). */
const flipped = new WeakSet<object>();
export const isFlipped = (img: Img) => flipped.has(img);
/** drawImage that undoes the WebGL flip, for canvas consumers (atlas, particle sampling). */
export function drawUpright(g: CanvasRenderingContext2D, img: Img, x: number, y: number, w: number, h: number) {
  if (!isFlipped(img)) { g.drawImage(img, x, y, w, h); return; }
  g.save(); g.translate(x, y + h); g.scale(1, -1); g.drawImage(img, 0, 0, w, h); g.restore();
}

/**
 * Decode into an ImageBitmap: its pixels stay decoded, so the GPU upload during playback is a plain
 * copy (~4 ms for a 3072px image vs 35-80 ms for an <img>, which the browser may re-decode on upload).
 */
export async function decode(blob: Blob): Promise<Img> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      flipped.add(bmp);
      return bmp;
    } catch { /* older engines without the options bag: fall back to <img> */ }
  }
  const img = new Image();
  img.decoding = 'async';
  img.src = URL.createObjectURL(blob);
  await img.decode();
  return img;
}

export async function loadAll(items: LoadItem[], onProgress: Progress): Promise<Loaded> {
  const total = items.reduce((s, i) => s + i.weight, 0);
  let done = 0;
  const blobs = new Map<string, Blob>(); // images stay compressed until just before their shot
  let audioUrl = '';
  const queue = [...items];
  const worker = async () => {
    while (queue.length) {
      const it = queue.shift()!;
      let got = 0;
      const blob = await fetchWithProgress(it.url, (n) => {
        const inc = Math.min(n, it.weight - got); got += inc; done += inc; onProgress(done, total);
      });
      done += it.weight - got; onProgress(done, total);
      if (it.kind === 'audio') { audioUrl = URL.createObjectURL(blob); continue; }
      blobs.set(it.key, blob);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return { blobs, audioUrl };
}
