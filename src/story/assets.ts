import * as THREE from 'three';
import { type Img, decode, isFlipped, drawUpright } from '../engine/loader';

export interface ManifestEntry { type: 'shot' | 'cutout' | 'detail'; rect?: [number, number, number, number]; of?: string; src: string; mid: string; small: string; depth?: string; edge?: string; w: number; h: number; aspect: number; v?: string; }
export type Manifest = Record<string, ManifestEntry>;

/** 1x1 stand-in shown only if a texture is drawn before its image has been decoded (e.g. right after a seek). */
const placeholder = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 1;
  const g = c.getContext('2d')!; g.fillStyle = '#02060c'; g.fillRect(0, 0, 1, 1);
  return c;
})();

type LazyState = { key: string; state: 'empty' | 'decoding' | 'ready'; gen: number };

/**
 * Texture registry.
 * Colour images (up to 3072px) are decoded lazily into ImageBitmaps a few seconds before their shot,
 * uploaded once (a cheap copy, no re-decode on the main thread), and the CPU copy is closed right after
 * the upload — so memory holds compressed files plus only the textures that are on the GPU.
 * Small data maps (depth / edge) are decoded once at start and kept.
 */
export class Assets {
  readonly tex = new Map<string, THREE.Texture>();
  private decoded = new Map<string, Img>();
  constructor(readonly manifest: Manifest, readonly blobs: Map<string, Blob>, readonly maxAniso: number) {}

  /** Decode the data maps, plus colour images needed while building shots (atlas, particle sampling). */
  async prepare(buildKeys: string[]) {
    const keys = [...this.blobs.keys()].filter((k) => k.endsWith('.depth') || k.endsWith('.edge')).concat(buildKeys);
    await Promise.all(keys.map(async (k) => { this.decoded.set(k, await decode(this.blob(k))); }));
  }
  /** Close the build-time colour images once the shots are built. */
  releaseBuildImages(buildKeys: string[]) {
    for (const k of buildKeys) { const i = this.decoded.get(k); if (i && 'close' in i) i.close(); this.decoded.delete(k); }
  }
  private blob(key: string) {
    const b = this.blobs.get(key);
    if (!b) throw new Error(`missing image ${key}`);
    return b;
  }
  /** decoded image (data maps always; colour images only during build) */
  img(key: string) {
    const i = this.decoded.get(key);
    if (!i) throw new Error(`image ${key} is not decoded`);
    return i;
  }
  /** colour texture (sRGB, mipmapped), filled lazily */
  color(key: string) {
    let t = this.tex.get(key);
    if (!t) {
      this.blob(key);
      t = new THREE.Texture(placeholder);
      t.colorSpace = THREE.SRGBColorSpace;
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.anisotropy = Math.min(8, this.maxAniso);
      t.userData.lazy = { key, state: 'empty', gen: 0 } satisfies LazyState;
      this.tex.set(key, t);
    }
    return t;
  }
  /** data texture (depth / edge maps; linear, no colour conversion), decoded at start */
  data(key: string) {
    let t = this.tex.get(key);
    if (!t) {
      const im = this.img(key);
      t = new THREE.Texture(im as any);
      t.flipY = !isFlipped(im);
      t.colorSpace = THREE.NoColorSpace;
      t.generateMipmaps = true; // depth is sampled at coarse LODs as a cheap blur
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.needsUpdate = true;
      this.tex.set(key, t);
    }
    return t;
  }
  aspect(key: string) { return this.manifest[key].aspect; }

  /* ---- lazy colour textures (driven by Stage.residency) ---- */
  /** true when the texture has its real image and can be uploaded */
  isReady(t: THREE.Texture) { const l = t.userData.lazy as LazyState | undefined; return !l || l.state === 'ready'; }
  /** start decoding (no-op if already decoding / ready) */
  request(t: THREE.Texture) {
    const l = t.userData.lazy as LazyState | undefined;
    if (!l || l.state !== 'empty') return;
    l.state = 'decoding';
    const gen = ++l.gen;
    decode(this.blob(l.key)).then((im) => {
      if (l.gen !== gen) { if ('close' in im) im.close(); return; } // released meanwhile
      // the texture has no GPU storage yet (version 0 / disposed), so this first upload allocates
      // storage at the image's real size (WebGL2 texStorage is immutable)
      t.image = im as any;
      t.flipY = !isFlipped(im);
      t.needsUpdate = true;
      l.state = 'ready';
    }).catch((e) => { console.error(e); l.state = 'empty'; });
  }
  /** after the GPU upload the CPU copy is no longer needed */
  uploaded(t: THREE.Texture) {
    const im = t.image as Img | HTMLCanvasElement;
    // the GPU copy stays valid; drop the pixels (never re-uploaded: the version is not bumped)
    if (t.userData.lazy && 'close' in im) { im.close(); t.image = placeholder; }
  }
  /** texture left the GPU: next use decodes again */
  released(t: THREE.Texture) {
    const l = t.userData.lazy as LazyState | undefined;
    if (!l) return;
    l.gen++; l.state = 'empty';
    const im = t.image as Img | HTMLCanvasElement;
    if ('close' in im) im.close();
    t.image = placeholder;
    // back to "never uploaded": the renderer binds nothing (instead of uploading the 1x1 stand-in
    // into storage that the real image could not fit later) until the next decode bumps the version
    t.version = 0;
  }

  /** Atlas of memory fragments, cropped at runtime from the shots (no extra download). */
  memoryAtlas(keys: string[]): { tex: THREE.Texture; rects: [number, number, number, number][] } {
    const cw = 512, ch = 288, cols = 4, rows = 4;
    const cv = document.createElement('canvas');
    cv.width = cw * cols; cv.height = ch * rows;
    const g = cv.getContext('2d')!;
    const rects: [number, number, number, number][] = [];
    keys.slice(0, cols * rows).forEach((k, i) => {
      const im = this.img(k);
      const col = i % cols, row = Math.floor(i / cols);
      const s = Math.max(cw / im.width, ch / im.height) * 1.15;
      const w = im.width * s, h = im.height * s;
      g.save();
      g.beginPath(); g.rect(col * cw, row * ch, cw, ch); g.clip();
      drawUpright(g, im, col * cw + (cw - w) / 2, row * ch + (ch - h) / 2, w, h);
      g.restore();
      rects.push([col / cols, 1 - (row + 1) / rows, 1 / cols, 1 / rows]);
    });
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(4, this.maxAniso);
    return { tex, rects };
  }
}
