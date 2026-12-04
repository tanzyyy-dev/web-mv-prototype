import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { FullscreenPass, mixFrag, finalFrag, defaultGrade, mixGrade, TRANS, type Grade } from './post';
import type { Shot, FrameCtx } from '../story/types';
import type { Quality } from '../engine/quality';
import type { Assets } from '../story/assets';
import { MAX_RIPPLES, type Interaction } from './interact';

/**
 * Renders the shot list as a function of master time:
 *   shot(s) -> HDR targets -> transition mix -> bloom -> grade/tonemap -> screen.
 * Also manages GPU texture residency (upload ahead of a shot, release long after it).
 */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  private rtA!: THREE.WebGLRenderTarget;
  private rtB!: THREE.WebGLRenderTarget;
  private rtMix!: THREE.WebGLRenderTarget;
  private mix: FullscreenPass;
  private fin: FullscreenPass;
  private bloom!: UnrealBloomPass;
  private shots: Shot[] = [];
  private resident = new Map<THREE.Texture, number>(); // texture -> last needed time
  private w = 1; private h = 1;
  lastGrade: Grade = defaultGrade();
  whiteness = 0;
  activeIds: string[] = [];

  constructor(readonly canvas: HTMLCanvasElement, readonly q: Quality) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false, depth: true });
    this.renderer.autoClear = true;
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // the final pass encodes sRGB itself
    this.mix = new FullscreenPass(mixFrag, {
      uA: { value: null }, uB: { value: null }, uMix: { value: 0 }, uType: { value: 0 }, uTime: { value: 0 }, uAspect: { value: new THREE.Vector2(1, 1) },
    });
    this.fin = new FullscreenPass(finalFrag, {
      uScene: { value: null }, uRes: { value: new THREE.Vector2() }, uTime: { value: 0 },
      uExposure: { value: 1 }, uContrast: { value: 1 }, uSat: { value: 1 }, uVignette: { value: 0 }, uGrain: { value: 0 },
      uCA: { value: 0 }, uGlitch: { value: 0 }, uFade: { value: 0 }, uWhite: { value: 0 }, uBlur: { value: 0 }, uCrack: { value: 0 },
      uLetterbox: { value: 0 }, uLift: { value: new THREE.Vector3() }, uGain: { value: new THREE.Vector3(1, 1, 1) },
      uCrackCenter: { value: new THREE.Vector2(0.5, 0.5) },
      uRip: { value: Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4()) }, uRipRefract: { value: 0 },
    });
    this.resize();
  }

  get gl() { return this.renderer.getContext() as WebGL2RenderingContext; }

  private assets: Assets | null = null;
  /** viewer interaction layer, drawn over the film (nothing is drawn without input) */
  private fx: Interaction | null = null;
  setInteraction(fx: Interaction) { this.fx = fx; this.fin.mat.uniforms.uRip = fx.ripUniform; }
  setShots(shots: Shot[], assets: Assets) { this.shots = shots.sort((a, b) => a.start - b.start); this.assets = assets; }
  get allShots() { return this.shots; }
  setCrackCenter(x: number, y: number) { this.fin.mat.uniforms.uCrackCenter.value.set(x, y); }

  resize() {
    const dpr = this.q.dpr;
    const cw = this.canvas.clientWidth || window.innerWidth, ch = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(cw, ch, false);
    const w = Math.max(2, Math.floor(cw * dpr)), h = Math.max(2, Math.floor(ch * dpr));
    this.w = w; this.h = h;
    const opts: THREE.RenderTargetOptions = { type: THREE.HalfFloatType, depthBuffer: true, samples: this.q.tier === 'high' ? 4 : 0 };
    for (const k of ['rtA', 'rtB', 'rtMix'] as const) {
      if (this[k]) this[k].setSize(w, h);
      else this[k] = new THREE.WebGLRenderTarget(w, h, k === 'rtMix' ? { type: THREE.HalfFloatType, depthBuffer: false } : opts);
    }
    const bs = this.q.bloomScale;
    if (!this.bloom) this.bloom = new UnrealBloomPass(new THREE.Vector2(w * bs, h * bs), 0.6, 0.5, 0.6);
    else this.bloom.setSize(Math.floor(w * bs), Math.floor(h * bs));
    this.fin.mat.uniforms.uRes.value.set(w, h);
    this.mix.mat.uniforms.uAspect.value.set(w / h, 1);
  }
  get aspect() { return this.w / this.h; }
  get size() { return { w: this.w, h: this.h }; }

  /** Warm up shader programs for every shot (avoids hitches the first time a shot appears). */
  compileAll() {
    for (const s of this.shots) this.renderer.compile(s.scene, s.camera);
    this.renderer.compile(this.mix.scene, this.mix.cam);
    this.renderer.compile(this.fin.scene, this.fin.cam);
  }

  private indexAt(t: number) {
    let i = 0;
    for (let k = 0; k < this.shots.length; k++) if (this.shots[k].start <= t) i = k;
    return i;
  }

  private residency(t: number) {
    const A = this.assets!;
    const need = new Set<THREE.Texture>();
    for (const s of this.shots) {
      // decode from 10 s ahead (async, off the main thread), keep until 4 s after the shot
      if (s.end + 4 >= t && s.start - 10 <= t) s.textures.forEach((x) => need.add(x));
    }
    let uploads = 0;
    for (const tex of need) {
      if (this.resident.has(tex)) { this.resident.set(tex, t); continue; }
      A.request(tex);
      // one upload per frame; with ImageBitmaps a 3072px texture is a ~4 ms copy
      if (A.isReady(tex) && uploads < 1) {
        this.renderer.initTexture(tex); A.uploaded(tex); uploads++; this.resident.set(tex, t);
      }
    }
    for (const [tex, last] of this.resident) {
      if (!need.has(tex) && Math.abs(t - last) > 15) { tex.dispose(); A.released(tex); this.resident.delete(tex); }
    }
  }
  get residentCount() { return this.resident.size; }

  render(t: number, base: Omit<FrameCtx, 'lt' | 'p' | 'dur'>, realTime: number) {
    const shots = this.shots;
    if (!shots.length) return;
    this.residency(t);
    const i = this.indexAt(t);
    const cur = shots[i];
    const prev = i > 0 ? shots[i - 1] : null;
    let m = 1;
    if (prev && cur.trans.dur > 0 && t < cur.start + cur.trans.dur) m = (t - cur.start) / cur.trans.dur;
    const mixing = prev && m < 1;

    const run = (s: Shot, rt: THREE.WebGLRenderTarget) => {
      const dur = s.end - s.start;
      const ctx: FrameCtx = { ...base, lt: t - s.start, p: Math.min(1, Math.max(0, (t - s.start) / dur)), dur };
      const g = { ...defaultGrade(), ...s.update(ctx) } as Grade;
      s.camera.aspect = this.aspect;
      this.renderer.setRenderTarget(rt);
      this.renderer.clear();
      this.renderer.render(s.scene, s.camera);
      return g;
    };
    let grade = run(cur, this.rtB);
    this.activeIds = [cur.id];
    if (mixing && prev) {
      const gp = run(prev, this.rtA);
      // flash: switch the grade before the white peak, so a fade-to-black never greys the flash
      const mg = cur.trans.type === 'flash' ? Math.min(1, Math.max(0, (m - 0.2) / 0.28)) : Math.min(1, Math.max(0, m));
      grade = mixGrade(gp, grade, mg);
      this.activeIds.unshift(prev.id);
    }
    const mu = this.mix.mat.uniforms;
    mu.uA.value = (mixing ? this.rtA : this.rtB).texture;
    mu.uB.value = this.rtB.texture;
    mu.uMix.value = mixing ? m : 1;
    mu.uType.value = TRANS[cur.trans.type];
    mu.uTime.value = t;
    this.mix.render(this.renderer, this.rtMix);
    this.fx?.render(this.renderer, this.rtMix);

    if (grade.bloom > 0.001) {
      // shot values are artistic 0..~1.6; map to a restrained physical range
      this.bloom.strength = (grade.bloom + (this.fx?.bloomBoost ?? 0)) * 0.42;
      this.bloom.radius = 0.25 + grade.bloomRadius * 0.5;
      // illustration whites (hair gloss) sit at ~0.85-1.0 linear: keep them below the threshold so only
      // emissive light (orbs, particles, rain) blooms; blooming hair read as blown-out and smeared
      this.bloom.threshold = Math.min(0.97, 0.7 + grade.bloomThreshold * 0.38);
      this.bloom.render(this.renderer, null as any, this.rtMix, 0, false);
    }
    const f = this.fin.mat.uniforms;
    f.uScene.value = this.rtMix.texture;
    f.uTime.value = realTime;
    f.uExposure.value = grade.exposure; f.uContrast.value = grade.contrast; f.uSat.value = grade.saturation;
    f.uVignette.value = grade.vignette; f.uGrain.value = grade.grain; f.uCA.value = grade.ca * base.motion; // only during glitches: constant CA fringed every hair line
    f.uGlitch.value = grade.glitch * base.motion; f.uFade.value = grade.fade; f.uWhite.value = grade.white * (base.motion < 1 ? 0.5 : 1);
    f.uBlur.value = grade.blur; f.uCrack.value = grade.crack; f.uLetterbox.value = grade.letterbox;
    f.uLift.value.set(...grade.lift); f.uGain.value.set(...grade.gain);
    f.uRipRefract.value = this.fx?.refract ?? 0;
    this.fin.render(this.renderer, null);
    this.lastGrade = grade;
    // how much white is on screen (flash transitions + grade) — UI uses it to hide dark lyric bands
    const fw = cur.trans.type === 'flash' && mixing ? Math.pow(1 - Math.abs(m * 2 - 1), 1.6) : 0;
    this.whiteness = Math.min(1, Math.max(fw * 2.6, grade.white * 1.8));
  }
}
