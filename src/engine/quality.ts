/** GPU tiering + adaptive resolution. URL override: ?q=low|medium|high */
export type Tier = 'low' | 'medium' | 'high';
export interface Quality {
  tier: Tier;
  maxDpr: number;
  dpr: number;
  particleScale: number;   // multiplies particle counts
  bloomScale: number;      // bloom render resolution
  smallTextures: boolean;  // 1024px variants
}

export function detectQuality(gl?: WebGL2RenderingContext | null): Quality {
  const params = new URLSearchParams(location.search);
  const forced = params.get('q') as Tier | null;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const small = Math.min(screen.width, screen.height) < 820;
  const mem = (navigator as any).deviceMemory ?? 8;
  const cores = navigator.hardwareConcurrency ?? 4;
  let renderer = '';
  if (gl) {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
  }
  const weakGpu = /(Mali-4|Mali-T|Adreno \(TM\) [3-5]|PowerVR|SwiftShader|llvmpipe|Intel\(R\) HD Graphics [2-5])/i.test(renderer);
  let tier: Tier = 'high';
  if (coarse && small) tier = 'medium';
  if (weakGpu || mem <= 3 || cores <= 3) tier = 'low';
  if (forced === 'low' || forced === 'medium' || forced === 'high') tier = forced;
  const dprNative = window.devicePixelRatio || 1;
  const maxDpr = tier === 'high' ? Math.min(2, dprNative) : tier === 'medium' ? Math.min(1.5, dprNative) : Math.min(1, dprNative);
  return {
    tier, maxDpr, dpr: maxDpr,
    particleScale: tier === 'high' ? 1 : tier === 'medium' ? 0.5 : 0.25,
    bloomScale: tier === 'high' ? 0.5 : 0.35,
    smallTextures: tier !== 'high',
  };
}

/** Lowers/raises the render resolution to keep frame time near the target. */
export class AdaptiveResolution {
  private ema = 16.7;
  private slowFor = 0;
  private fastFor = 0;
  constructor(private q: Quality, private target = 1000 / 58, private onChange: () => void) {}
  sample(dtMs: number) {
    if (dtMs > 250) return; // tab switch etc.
    this.ema += (dtMs - this.ema) * 0.05;
    if (this.ema > this.target * 1.3) { this.slowFor += dtMs; this.fastFor = 0; }
    else if (this.ema < this.target * 0.85) { this.fastFor += dtMs; this.slowFor = 0; }
    else { this.slowFor = 0; this.fastFor = 0; }
    if (this.slowFor > 2500 && this.q.dpr > 0.6) {
      this.q.dpr = Math.max(0.6, +(this.q.dpr - 0.15).toFixed(2)); this.slowFor = 0; this.onChange();
    } else if (this.fastFor > 9000 && this.q.dpr < this.q.maxDpr) {
      this.q.dpr = Math.min(this.q.maxDpr, +(this.q.dpr + 0.1).toFixed(2)); this.fastFor = 0; this.onChange();
    }
  }
  get frameMs() { return this.ema; }
}
