/** Preloads every asset up front (so playback never stalls on a texture fetch), with progress + retry. */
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
export interface Loaded { images: Map<string, HTMLImageElement>; audioUrl: string; }

export async function loadAll(items: LoadItem[], onProgress: Progress): Promise<Loaded> {
  const total = items.reduce((s, i) => s + i.weight, 0);
  let done = 0;
  const images = new Map<string, HTMLImageElement>();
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
      const url = URL.createObjectURL(blob);
      if (it.kind === 'audio') { audioUrl = url; continue; }
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      await img.decode();
      images.set(it.key, img);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return { images, audioUrl };
}
