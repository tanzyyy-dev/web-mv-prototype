import * as THREE from 'three';

export interface ManifestEntry { type: 'shot' | 'cutout'; src: string; small: string; depth?: string; edge?: string; w: number; h: number; aspect: number; }
export type Manifest = Record<string, ManifestEntry>;

/** Texture registry built from preloaded images. */
export class Assets {
  readonly tex = new Map<string, THREE.Texture>();
  constructor(readonly manifest: Manifest, readonly images: Map<string, HTMLImageElement>, readonly maxAniso: number) {}
  img(key: string) {
    const i = this.images.get(key);
    if (!i) throw new Error(`missing image ${key}`);
    return i;
  }
  /** colour texture (sRGB, mipmapped) */
  color(key: string) {
    let t = this.tex.get(key);
    if (!t) {
      t = new THREE.Texture(this.img(key));
      t.colorSpace = THREE.SRGBColorSpace;
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.anisotropy = Math.min(4, this.maxAniso);
      t.needsUpdate = true;
      this.tex.set(key, t);
    }
    return t;
  }
  /** data texture (depth / edge maps; linear, no colour conversion) */
  data(key: string) {
    let t = this.tex.get(key);
    if (!t) {
      t = new THREE.Texture(this.img(key));
      t.colorSpace = THREE.NoColorSpace;
      t.generateMipmaps = false;
      t.minFilter = THREE.LinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.needsUpdate = true;
      this.tex.set(key, t);
    }
    return t;
  }
  aspect(key: string) { return this.manifest[key].aspect; }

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
      g.drawImage(im, col * cw + (cw - w) / 2, row * ch + (ch - h) / 2, w, h);
      g.restore();
      rects.push([col / cols, 1 - (row + 1) / rows, 1 / cols, 1 / rows]);
    });
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(4, this.maxAniso);
    return { tex, rects };
  }
}
