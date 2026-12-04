import * as THREE from 'three';
import { NOISE } from './glsl';
import { mulberry32 } from './particles';
import { MUSIC, beat } from '../story/music';
import type { Quality } from '../engine/quality';

/**
 * Viewer interaction layer — an addition on top of the MV, never a requirement.
 *
 * - Pointer / touch trails leave short-lived light (afterimages); clicks and taps send a light ripple
 *   across the picture and scatter particles.
 * - The response follows the song: quiet in the verses, wide and beat-locked in the choruses (the burst
 *   lands on the next beat, its echoes on the beats after), frozen while time stops, unstable while the
 *   world breaks, and in the ending a tap leaves a small light behind / draws her particles toward you.
 * - Without input nothing is drawn: the film is exactly the same.
 *
 * Everything is a pure function of an "fx clock" on the GPU (ring buffer of spawn records), so the cost
 * per frame is one point draw plus, while a ripple lives, one full-screen ring pass.
 * Rendered into the HDR mix target before bloom, so the light blooms like the film's own light.
 */

/* ---------------------------------------------------------------------------------------- */
/* Moods: how the layer answers at each part of the song                                     */
/* ---------------------------------------------------------------------------------------- */
interface Mood {
  color: [number, number, number]; // HDR tint
  trail: number;      // trail particles per 100 px of pointer travel
  trailLife: number;
  burst: number;      // particles per click
  speed: number;      // burst speed
  ring: number;       // ripple strength
  echo: number;       // beat-locked echoes after a click (choruses)
  resonance: number;  // how much interaction lifts the chorus (rising sparks on the beat, bloom)
  rise: number;       // upward drift
  attract: number;    // particles drift toward the pointer (collapse / vanish)
  remain: number;     // a click leaves this many lingering lights (ending)
  jitter: number;     // broken world: particles stutter
  distort: number;    // ripple refraction of the picture
}
const base: Mood = { color: [0.75, 0.95, 1.1], trail: 3, trailLife: 1.4, burst: 26, speed: 0.55, ring: 0.6, echo: 0, resonance: 0, rise: 0.05, attract: 0, remain: 0, jitter: 0, distort: 0.6 };
const M = (o: Partial<Mood>): Mood => ({ ...base, ...o });
const MOODS = {
  boot: M({ trail: 1.6, burst: 14, speed: 0.35, ring: 0.45, color: [0.6, 0.9, 1.1] }),
  calm: M({}),
  grey: M({ color: [0.85, 0.92, 0.98], trail: 2.4, burst: 18 }),
  swell: M({ trail: 4, burst: 34, speed: 0.7, rise: 0.18, ring: 0.7 }),
  chorus: M({ trail: 6, trailLife: 1.6, burst: 60, speed: 1.0, ring: 1.0, echo: 2, resonance: 1, rise: 0.12, color: [0.85, 1.0, 1.2], distort: 1 }),
  glitch: M({ trail: 4, burst: 36, speed: 0.8, ring: 0.8, jitter: 1, color: [0.6, 0.95, 1.2] }),
  starfall: M({ trail: 3, burst: 20, remain: 1, color: [0.8, 0.95, 1.1] }),
  frozen: M({ trail: 3, burst: 30, speed: 0.0, ring: 0.5, distort: 0.2 }),
  day: M({ trail: 3, burst: 30, color: [1.0, 1.0, 1.0], ring: 0.8 }),
  collapse: M({ trail: 4, burst: 34, speed: 0.6, ring: 0.7, jitter: 0.6, attract: 0.7, color: [0.65, 0.9, 1.15] }),
  climax: M({ trail: 8, trailLife: 1.8, burst: 90, speed: 1.25, ring: 1.2, echo: 3, resonance: 1.3, rise: 0.15, color: [1.0, 1.05, 1.2], distort: 1.2 }),
  remain: M({ trail: 1.8, trailLife: 2.2, burst: 12, speed: 0.25, ring: 0.45, remain: 1, attract: 0.35, rise: 0.06, distort: 0.4 }),
  vanish: M({ trail: 2.4, trailLife: 2.4, burst: 18, speed: 0.3, ring: 0.5, remain: 2, attract: 1, rise: 0.1, distort: 0.4 }),
  after: M({ trail: 1.4, trailLife: 2.6, burst: 8, speed: 0.2, ring: 0.35, remain: 1, rise: 0.12, distort: 0.3, color: [0.85, 0.97, 1.1] }),
} satisfies Record<string, Mood>;
type MoodId = keyof typeof MOODS;

/** music time -> mood (follows the storyboard cut list, docs/storyboard.md) */
const TIMELINE: [number, MoodId][] = [
  [0, 'boot'], [5.55, 'calm'], [12.35, 'grey'], [29.26, 'calm'], [39.57, 'swell'], [55.36, 'chorus'],
  [84.4, 'glitch'], [97.0, 'swell'], [109.08, 'calm'], [124.92, 'starfall'], [141.2, 'chorus'],
  [158.82, 'frozen'], [162.44, 'chorus'], [169.6, 'day'], [176.36, 'glitch'], [183.52, 'collapse'],
  [197.27, 'climax'], [226.0, 'remain'], [247.15, 'vanish'], [261.0, 'after'],
];
export const FREEZE: [number, number] = [158.82, 162.44];
export function moodAt(t: number): MoodId {
  let id: MoodId = 'boot';
  for (const [s, m] of TIMELINE) if (t >= s) id = m;
  return id;
}

/* ---------------------------------------------------------------------------------------- */
/* GPU particles                                                                            */
/* ---------------------------------------------------------------------------------------- */
// units: y in [-1, 1], x in [-aspect, aspect] (screen space, aspect-correct)
const ptVert = /* glsl */ `
attribute vec4 aPV;     // start position xy, velocity xy
attribute vec4 aT;      // spawn time, life, size, seed
attribute vec4 aC;      // rgb, kind (0 spark, 1 trail, 2 remain, 3 rising)
uniform float uNow, uAspect, uPx, uJitter, uDrag, uRise, uFrozen;
uniform vec3 uAttract;  // pointer xy, strength
varying vec3 vCol; varying float vA; varying float vKind;
${NOISE}
void main(){
  float age = uNow - aT.x;
  float life = aT.y;
  vA = 0.0; vCol = aC.rgb; vKind = aC.w;
  gl_PointSize = 0.0;
  gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
  if (age < 0.0 || age > life) return;
  float k = aC.w;
  float drag = k > 1.5 ? 0.6 : uDrag;
  vec2 p = aPV.xy + aPV.zw * (1.0 - exp(-drag * age)) / drag;
  float rise = k > 2.5 ? 0.0 : uRise * (k > 1.5 ? 0.35 : 1.0);
  p.y += rise * age * age * 0.5;
  // slow curl-like wander, stronger for lingering lights
  float w = (k > 1.5 ? 0.05 : 0.025) * smoothstep(0.0, 1.0, age);
  p += w * (vec2(vnoise(vec2(aT.w * 13.0, age * 0.35)), vnoise(vec2(age * 0.35, aT.w * 7.0 + 5.0))) * 2.0 - 1.0);
  // broken world: particles stutter sideways in steps
  if (uJitter > 0.0) {
    float st = floor(uNow * 14.0 + aT.w * 9.0);
    p.x += (fract(sin(st * 12.9898 + aT.w * 78.233) * 43758.5453) - 0.5) * 0.03 * uJitter * step(0.7, fract(st * 0.37));
  }
  // the pointer gathers light (collapse / vanish)
  vec2 d = uAttract.xy - p;
  p += d * uAttract.z * (1.0 - exp(-age * 0.9)) * exp(-dot(d, d) * 0.9) * 0.85;
  float fade = smoothstep(-0.06, 0.12, age) * pow(1.0 - age / life, k > 1.5 ? 0.7 : 1.6);
  float tw = k > 1.5 ? 0.65 + 0.35 * sin(uNow * (1.5 + aT.w * 3.0) + aT.w * 40.0) : 1.0;
  vA = fade * tw;
  gl_Position = vec4(p.x / uAspect, p.y, 0.0, 1.0);
  gl_PointSize = aT.z * uPx * (k > 0.5 && k < 1.5 ? 1.0 - 0.5 * age / life : 1.0);
}`;
const ptFrag = /* glsl */ `
varying vec3 vCol; varying float vA; varying float vKind;
void main(){
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float core = exp(-r * r * 9.0);
  float halo = exp(-r * r * 2.2) * 0.35;
  float a = (core + halo) * vA * (1.0 - smoothstep(0.85, 1.0, r));
  if (a < 0.003) discard;
  gl_FragColor = vec4(vCol * a, a);
}`;

/* ripples: light rings (overlay) + refraction (final pass) share one uniform array */
export const MAX_RIPPLES = 8;
// ripple radius (screen heights) for age / strength — the ring and the refraction share it
const RIP_R = 'float ripR(float age, float s){ return (1.0 - exp(-age * 2.2)) * 0.16 * (0.7 + s * 0.6); }';
const ringFrag = /* glsl */ `
${RIP_R}
uniform vec4 uRip[${MAX_RIPPLES}];   // x, y (0..1 uv), age (s), strength (<=0: unused)
uniform vec3 uRipCol[${MAX_RIPPLES}];
uniform float uAspect;
varying vec2 vUv;
void main(){
  vec3 c = vec3(0.0);
  for (int i = 0; i < ${MAX_RIPPLES}; i++) {
    vec4 r = uRip[i];
    if (r.w <= 0.0) continue;
    float d = length((vUv - r.xy) * vec2(uAspect, 1.0));
    float rad = ripR(r.z, r.w);
    float fade = exp(-r.z * 1.9) * smoothstep(0.0, 0.04, r.z);
    float w = 0.0016 + r.z * 0.005;
    float ring = exp(-pow((d - rad) / w, 2.0));
    float ring2 = exp(-pow((d - rad * 0.58) / (w * 1.3), 2.0)) * 0.4 * smoothstep(0.1, 0.3, r.z);
    c += uRipCol[i] * (ring + ring2) * fade * min(r.w, 1.2) * 0.5;
  }
  gl_FragColor = vec4(c, 1.0);
}`;
/** GLSL for the final pass: refracts the picture under the ripple fronts */
export const RIPPLE_REFRACT = /* glsl */ `
uniform vec4 uRip[${MAX_RIPPLES}]; uniform float uRipRefract;
${RIP_R}
vec2 rippleOffset(vec2 uv, float aspect){
  vec2 o = vec2(0.0);
  if (uRipRefract <= 0.0) return o;
  for (int i = 0; i < ${MAX_RIPPLES}; i++) {
    vec4 r = uRip[i];
    if (r.w <= 0.0) continue;
    vec2 q = (uv - r.xy) * vec2(aspect, 1.0);
    float d = length(q);
    float rad = ripR(r.z, r.w);
    float x = (d - rad) / (0.012 + r.z * 0.015);
    o += q / max(d, 1e-4) * sin(x * 2.2) * exp(-x * x * 0.5) * exp(-r.z * 1.8) * r.w;
  }
  return o * uRipRefract * 0.0035 / vec2(aspect, 1.0);
}`;

interface Echo { at: number; x: number; y: number; s: number; }
interface Rip { x: number; y: number; t0: number; s: number; col: THREE.Color; }

export class Interaction {
  readonly scene = new THREE.Scene();
  readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private n: number;
  private head = 0;
  private aPV: THREE.BufferAttribute; private aT: THREE.BufferAttribute; private aC: THREE.BufferAttribute;
  private dirty: [number, number] | null = null;
  private pts: THREE.Points; private ptMat: THREE.ShaderMaterial;
  private ring: THREE.Mesh; private ringMat: THREE.ShaderMaterial;
  /** shared with the final pass (refraction) */
  readonly ripUniform: { value: THREE.Vector4[] };
  private ripCol: THREE.Color[];
  private rips: Rip[] = [];
  private echoes: Echo[] = [];
  private rnd = mulberry32(4242);
  private clock = 0;          // fx clock: real seconds, stopped while time is frozen
  private aliveUntil = -1;
  private mood: Mood = { ...MOODS.calm };
  private moodId: MoodId = 'boot';
  private last: { x: number; y: number } | null = null;
  private acc = 0;
  private energy = 0;         // chorus resonance (0..1), decays
  private lastBeat = -1;
  private aspect = 1;
  private pointer = { x: 0, y: 0, sx: 0, sy: 0, active: 0 };
  private musicT = 0;
  private playing = false;
  /** 0..1: how strongly the pointer pulls her particles right now (read by the dissolve shots) */
  pull = 0;
  /** extra bloom from viewer resonance (added to the shot's grade) */
  bloomBoost = 0;

  constructor(private q: Quality, private canvas: HTMLCanvasElement, private enabled: () => boolean) {
    this.n = q.tier === 'high' ? 6000 : q.tier === 'medium' ? 3200 : 1600;
    const geo = new THREE.BufferGeometry();
    this.aPV = new THREE.BufferAttribute(new Float32Array(this.n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aT = new THREE.BufferAttribute(new Float32Array(this.n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aC = new THREE.BufferAttribute(new Float32Array(this.n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.n; i++) this.aT.array[i * 4 + 1] = 0; // life 0 = dead
    geo.setAttribute('aPV', this.aPV); geo.setAttribute('aT', this.aT); geo.setAttribute('aC', this.aC);
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.n * 3), 3));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    this.ptMat = new THREE.ShaderMaterial({
      vertexShader: ptVert, fragmentShader: ptFrag, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: {
        uNow: { value: 0 }, uAspect: { value: 1 }, uPx: { value: 10 }, uJitter: { value: 0 }, uDrag: { value: 2.2 }, uRise: { value: 0 },
        uFrozen: { value: 0 }, uAttract: { value: new THREE.Vector3() },
      },
    });
    this.pts = new THREE.Points(geo, this.ptMat);
    this.pts.frustumCulled = false;
    this.scene.add(this.pts);

    this.ripUniform = { value: Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4(0, 0, 0, 0)) };
    this.ripCol = Array.from({ length: MAX_RIPPLES }, () => new THREE.Color());
    this.ringMat = new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: ringFrag, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uRip: this.ripUniform, uRipCol: { value: this.ripCol }, uAspect: { value: 1 } },
    });
    this.ring = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.ringMat);
    this.ring.frustumCulled = false;
    this.scene.add(this.ring);
    this.bind();
  }

  /* ------------------------------------------------------------------ input */
  private accepts(e: PointerEvent) {
    if (!this.enabled()) return false;
    // only the picture itself: never the controls, dialogs or overlay buttons
    return e.target === this.canvas || (e.target instanceof Element && !!e.target.closest('#lyrics, #captions'));
  }
  private toUnits(cx: number, cy: number) {
    const r = this.canvas.getBoundingClientRect();
    const y = -(((cy - r.top) / r.height) * 2 - 1);
    const x = (((cx - r.left) / r.width) * 2 - 1) * this.aspect;
    return { x, y };
  }
  private down = new Set<number>();
  private bind() {
    window.addEventListener('pointerdown', (e) => {
      if (e.button > 0 || !this.accepts(e)) return;
      this.down.add(e.pointerId);
      const p = this.toUnits(e.clientX, e.clientY);
      this.last = p;
      this.press(p.x, p.y);
    }, { passive: true });
    window.addEventListener('pointermove', (e) => {
      if (!this.enabled()) return;
      // touch: only while the finger is down on the picture; mouse / pen: hovering counts too
      if (e.pointerType === 'touch' && !this.down.has(e.pointerId)) return;
      if (e.pointerType !== 'touch' && !this.accepts(e)) { this.last = null; return; }
      const p = this.toUnits(e.clientX, e.clientY);
      this.pointer.x = p.x; this.pointer.y = p.y; this.pointer.active = 1;
      if (this.last) this.trail(this.last, p);
      this.last = p;
    }, { passive: true });
    const up = (e: PointerEvent) => { this.down.delete(e.pointerId); if (e.pointerType === 'touch') this.last = null; };
    window.addEventListener('pointerup', up, { passive: true });
    window.addEventListener('pointercancel', up, { passive: true });
    document.addEventListener('mouseleave', () => { this.last = null; });
  }

  /* ------------------------------------------------------------------ emitters */
  private spawn(x: number, y: number, vx: number, vy: number, life: number, size: number, col: THREE.Color | [number, number, number], kind: number, gain = 1) {
    const i = this.head; this.head = (this.head + 1) % this.n;
    const s = this.rnd();
    const c = Array.isArray(col) ? col : [col.r, col.g, col.b];
    (this.aPV.array as Float32Array).set([x, y, vx, vy], i * 4);
    (this.aT.array as Float32Array).set([this.clock - 0.02, life, size, s], i * 4);
    (this.aC.array as Float32Array).set([c[0] * gain, c[1] * gain, c[2] * gain, kind], i * 4);
    this.dirty = this.dirty ? [Math.min(this.dirty[0], i), Math.max(this.dirty[1], i)] : [i, i];
    if (i === this.n - 1) this.dirty = [0, this.n - 1]; // wrapped: upload all once
    this.aliveUntil = Math.max(this.aliveUntil, this.clock + life);
  }
  private scale() { return this.motion < 1 ? 0.45 : 1; }
  private motion = 1;

  private trail(a: { x: number; y: number }, b: { x: number; y: number }) {
    const m = this.mood;
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    // 100 css px ~ 0.2 units on a 1000px-tall viewport
    this.acc += dist * 5 * m.trail * this.scale();
    const pulse = this.playing ? 1 + beat(this.musicT).pulse * m.resonance * 0.8 : 1;
    while (this.acc >= 1) {
      this.acc -= 1;
      const f = this.rnd();
      const x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f;
      const ang = this.rnd() * Math.PI * 2, sp = 0.02 + this.rnd() * 0.05;
      this.spawn(x, y, Math.cos(ang) * sp, Math.sin(ang) * sp + 0.02, m.trailLife * (0.6 + this.rnd() * 0.6), 2.2 + this.rnd() * 3.2, m.color, 1, 0.9 * pulse);
    }
    if (m.resonance > 0) this.energy = Math.min(1, this.energy + dist * 0.12 * m.resonance);
    this.pull = Math.min(1, this.pull + dist * 2 * m.attract);
  }

  private burst(x: number, y: number, count: number, speed: number, gain: number, col: [number, number, number]) {
    count = Math.round(count * this.scale());
    for (let i = 0; i < count; i++) {
      const ang = this.rnd() * Math.PI * 2;
      const sp = speed * (0.25 + Math.pow(this.rnd(), 0.6) * 0.9);
      this.spawn(x, y, Math.cos(ang) * sp, Math.sin(ang) * sp, 0.9 + this.rnd() * 1.4, 2 + Math.pow(this.rnd(), 3) * 7, col, 0, gain);
    }
  }
  private ripple(x: number, y: number, s: number, col: [number, number, number]) {
    if (s <= 0) return;
    this.rips.push({ x: x / this.aspect * 0.5 + 0.5, y: y * 0.5 + 0.5, t0: this.clock, s: s * (this.motion < 1 ? 0.6 : 1), col: new THREE.Color(...col) });
    if (this.rips.length > MAX_RIPPLES) this.rips.shift();
    this.aliveUntil = Math.max(this.aliveUntil, this.clock + 3);
  }

  private press(x: number, y: number) {
    const m = this.mood;
    this.pointer.x = x; this.pointer.y = y; this.pointer.active = 1;
    // immediate answer: a small ripple and a few sparks
    const now = m.echo > 0 && this.playing;
    if (this.rips.length < 6) this.ripple(x, y, m.ring * (now ? 0.5 : 1), m.color);
    this.burst(x, y, now ? m.burst * 0.35 : m.burst, m.speed * (now ? 0.6 : 1), 1, m.color);
    for (let i = 0; i < m.remain; i++) {
      // lingering light: stays where you touched, then slowly rises into the sky
      const ox = (this.rnd() - 0.5) * 0.05 * i, oy = (this.rnd() - 0.5) * 0.05 * i;
      this.spawn(x + ox, y + oy, (this.rnd() - 0.5) * 0.01, 0.006 + this.rnd() * 0.01, 12 + this.rnd() * 8, i === 0 ? 9 : 5, [0.85, 0.98, 1.15], 2, 1.1);
    }
    if (m.resonance > 0) this.energy = Math.min(1, this.energy + 0.22 * m.resonance);
    this.pull = Math.min(1, this.pull + 0.5 * m.attract);
    // choruses: the main burst lands on the next beat, echoes on the following beats
    if (now) {
      const T = MUSIC.beatPeriod;
      const b = beat(this.musicT);
      let next = MUSIC.firstBeat + (b.index + 1) * T;
      if (next - this.musicT < 0.12) next += T;
      for (let k = 0; k < m.echo; k++) this.echoes.push({ at: next + k * T, x, y, s: Math.pow(0.6, k) });
      if (this.echoes.length > 24) this.echoes.splice(0, this.echoes.length - 24);
    }
  }

  /* ------------------------------------------------------------------ per frame */
  /** forget everything (seek, replay, session reset) */
  reset() {
    (this.aT.array as Float32Array).fill(0);
    this.aT.clearUpdateRanges(); this.aT.needsUpdate = true;
    this.dirty = null; this.rips = []; this.echoes = []; this.energy = 0; this.pull = 0; this.bloomBoost = 0;
    this.aliveUntil = -1; this.last = null; this.acc = 0;
  }

  /**
   * @param t music time; @param dt real seconds since last frame; @param playing music running
   */
  update(t: number, dt: number, playing: boolean, aspect: number, viewHpx: number, motion: number) {
    this.aspect = aspect; this.motion = motion; this.playing = playing;
    const jumped = Math.abs(t - this.musicT) > 1.0;
    this.musicT = t;
    if (jumped) this.reset(); // any jump in time (seek bar, keys, session reset) starts the layer clean
    const frozen = t >= FREEZE[0] && t < FREEZE[1];
    if (!frozen) this.clock += Math.min(dt, 0.1);
    const id = moodAt(t);
    if (id !== this.moodId) this.moodId = id;
    // ease mood parameters so a cut never snaps the layer's behaviour
    const target = MOODS[id], k = 1 - Math.exp(-dt * 4);
    for (const key of Object.keys(target) as (keyof Mood)[]) {
      const v = target[key];
      if (Array.isArray(v)) (this.mood[key] as number[]) = (this.mood[key] as number[]).map((x, i) => x + (v[i] - x) * k);
      else (this.mood as any)[key] += ((v as number) - (this.mood[key] as number)) * k;
    }
    const m = this.mood;

    // beat-locked echoes of chorus clicks
    if (playing) {
      for (let i = this.echoes.length - 1; i >= 0; i--) {
        const e = this.echoes[i];
        if (t >= e.at) {
          this.echoes.splice(i, 1);
          if (t - e.at > 0.25) continue; // skipped by a pause / hitch: stay musical, drop it
          // rings only on the first echo and when few are alive: playing along must not clutter the frame
          if (e.s === 1 && this.rips.length < 4) this.ripple(e.x, e.y, m.ring, m.color);
          this.burst(e.x, e.y, m.burst * e.s, m.speed * (0.8 + e.s * 0.4), 1.3, m.color);
        }
      }
      // resonance: while the viewer plays along in a chorus, light rises from below on each beat
      const b = beat(t);
      if (b.index !== this.lastBeat) {
        this.lastBeat = b.index;
        if (this.energy > 0.05 && m.resonance > 0.05) {
          const n = Math.round(this.energy * 26 * m.resonance * this.scale());
          for (let i = 0; i < n; i++) {
            const x = (this.rnd() * 2 - 1) * aspect;
            this.spawn(x, -1.05, (this.rnd() - 0.5) * 0.05, 0.35 + this.rnd() * 0.55 * this.energy, 2.2 + this.rnd(), 2 + this.rnd() * 4, m.color, 3, 0.9);
          }
        }
      }
    }
    this.energy = Math.max(0, this.energy - dt * 0.22);
    this.pull = Math.max(0, this.pull - dt * (m.attract > 0.05 ? 0.25 : 1.5));
    this.bloomBoost = this.energy * m.resonance * 0.18;
    this.pointer.sx += (this.pointer.x - this.pointer.sx) * (1 - Math.exp(-dt * 6));
    this.pointer.sy += (this.pointer.y - this.pointer.sy) * (1 - Math.exp(-dt * 6));

    // uniforms
    const u = this.ptMat.uniforms;
    u.uNow.value = this.clock; u.uAspect.value = aspect; u.uPx.value = viewHpx / 900 * 2.4 * (aspect < 1 ? 1.2 : 1);
    u.uJitter.value = m.jitter * motion; u.uRise.value = m.rise; u.uFrozen.value = frozen ? 1 : 0;
    u.uAttract.value.set(this.pointer.sx, this.pointer.sy, Math.min(1, m.attract * (0.4 + this.pull)));
    if (this.dirty) {
      const [a, b] = this.dirty;
      for (const at of [this.aPV, this.aT, this.aC]) { at.clearUpdateRanges(); at.addUpdateRange(a * 4, (b - a + 1) * 4); at.needsUpdate = true; }
      this.dirty = null;
    }
    this.rips = this.rips.filter((r) => this.clock - r.t0 < 2.6);
    let any = false;
    for (let i = 0; i < MAX_RIPPLES; i++) {
      const r = this.rips[i];
      const v = this.ripUniform.value[i];
      if (r) { v.set(r.x, r.y, this.clock - r.t0, r.s); this.ripCol[i].copy(r.col); any = true; } else v.w = 0;
    }
    this.ring.visible = any;
    this.ringMat.uniforms.uAspect.value = aspect;
    this.refract = any ? m.distort * motion : 0;
  }
  /** ripple refraction strength for the final pass */
  refract = 0;
  get active() { return this.clock < this.aliveUntil; }
  /** pointer in NDC for the dissolve shots, with the current pull strength */
  get pullTarget() { return { x: this.pointer.sx / this.aspect, y: this.pointer.sy, pull: Math.min(1, this.pull) * (this.mood.attract > 0.05 ? 1 : 0) }; }

  render(r: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget) {
    if (!this.active) return;
    const auto = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(target);
    r.render(this.scene, this.cam);
    r.autoClear = auto;
  }
}
