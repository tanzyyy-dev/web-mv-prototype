import { RIPPLE_REFRACT } from './interact';
import * as THREE from 'three';
import { NOISE } from './glsl';

export interface Grade {
  exposure: number; contrast: number; saturation: number;
  lift: [number, number, number]; gain: [number, number, number];
  vignette: number; grain: number; ca: number; glitch: number;
  fade: number; white: number; blur: number; crack: number;
  bloom: number; bloomRadius: number; bloomThreshold: number;
  letterbox: number;
}
export const defaultGrade = (): Grade => ({
  exposure: 1, contrast: 1.05, saturation: 1, lift: [0.0, 0.004, 0.012], gain: [1, 1, 1],
  vignette: 0.35, grain: 0.03, ca: 0, glitch: 0, fade: 0, white: 0, blur: 0, crack: 0,
  bloom: 0.55, bloomRadius: 0.55, bloomThreshold: 0.62, letterbox: 0,
});
const lerp = (a: number, b: number, m: number) => a + (b - a) * m;
export function mixGrade(a: Grade, b: Grade, m: number): Grade {
  const o = { ...a } as any;
  for (const k of Object.keys(a) as (keyof Grade)[]) {
    const va = a[k] as any, vb = b[k] as any;
    o[k] = Array.isArray(va) ? va.map((x: number, i: number) => lerp(x, vb[i], m)) : lerp(va, vb, m);
  }
  return o;
}

export const TRANS = { fade: 0, dissolve: 1, flash: 2, black: 3, glitch: 4, wipe: 5, radial: 6, cut: 7 } as const;
export type TransType = keyof typeof TRANS;

const quadVert = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export const mixFrag = /* glsl */ `
uniform sampler2D uA, uB; uniform float uMix, uTime; uniform int uType; uniform vec2 uAspect;
varying vec2 vUv;
${NOISE}
void main(){
  vec4 a = texture2D(uA, vUv), b = texture2D(uB, vUv);
  float m = uMix; vec3 c;
  if (uType == 0) c = mix(a.rgb, b.rgb, smoothstep(0.0, 1.0, m));
  else if (uType == 1) {
    // soft noise crossfade: some regions of the frame arrive earlier, like light seeping through
    float n = fbm(vUv * vec2(uAspect.x, 1.0) * 2.2 + 3.7);
    float k = smoothstep(n - 0.32, n + 0.05, m * 1.3 - 0.15);
    c = mix(a.rgb, b.rgb, k);
    c += vec3(0.45, 0.85, 1.0) * k * (1.0 - k) * 0.35;
  }
  else if (uType == 2) {
    float w = pow(1.0 - abs(m * 2.0 - 1.0), 1.6);
    c = mix(a.rgb, b.rgb, smoothstep(0.42, 0.58, m)) + vec3(1.0, 1.0, 1.0) * w * 1.5;
  }
  else if (uType == 3) {
    float k = m < 0.5 ? 1.0 - smoothstep(0.0, 0.5, m) : smoothstep(0.5, 1.0, m);
    c = (m < 0.5 ? a.rgb : b.rgb) * k;
  }
  else if (uType == 4) {
    float row = floor(vUv.y * 18.0), col = floor(vUv.x * 7.0);
    float h = hash12(vec2(row, col) + floor(uTime * 20.0));
    float sel = step(h, m);
    vec2 o = vec2((hash12(vec2(row, 3.0) + floor(uTime * 30.0)) - 0.5) * 0.05 * (1.0 - abs(m * 2.0 - 1.0)), 0.0);
    vec3 ca = texture2D(uA, vUv + o).rgb, cb = texture2D(uB, vUv - o).rgb;
    c = mix(ca, cb, sel);
  }
  else if (uType == 5) {
    float edge = vUv.y + fbm(vUv * 6.0) * 0.15;
    float k = smoothstep(m * 1.3 - 0.15, m * 1.3, edge);
    c = mix(b.rgb, a.rgb, k);
  }
  else if (uType == 6) {
    float r = length((vUv - 0.5) * vec2(uAspect.x, 1.0));
    float k = smoothstep(m * 1.4 - 0.2, m * 1.4, r + fbm(vUv * 5.0) * 0.1);
    c = mix(b.rgb, a.rgb, k);
  }
  else c = m < 0.5 ? a.rgb : b.rgb;
  gl_FragColor = vec4(c, 1.0);
}`;

export const finalFrag = /* glsl */ `
${RIPPLE_REFRACT}
uniform sampler2D uScene; uniform vec2 uRes; uniform float uTime;
uniform float uExposure, uContrast, uSat, uVignette, uGrain, uCA, uGlitch, uFade, uWhite, uBlur, uCrack, uLetterbox;
uniform vec3 uLift, uGain; uniform vec2 uCrackCenter;
varying vec2 vUv;
${NOISE}
// illustrations are display-referred: keep everything below the knee untouched, roll off only the bloom overflow
vec3 shoulder(vec3 x){ vec3 k = vec3(0.78); return mix(x, k + (1.0 - k) * (1.0 - exp(-(x - k) / (1.0 - k))), step(k, x)); }
vec3 toSRGB(vec3 c){ return mix(c * 12.92, 1.055 * pow(c, vec3(1.0/2.4)) - 0.055, step(0.0031308, c)); }
float crackField(vec2 p, out vec2 grad){
  vec2 i = floor(p), f = fract(p); float m1 = 9., m2 = 9.; vec2 g1 = vec2(0.);
  for (int y=-1;y<=1;y++) for (int x=-1;x<=1;x++){
    vec2 g = vec2(x,y); vec2 o = hash22(i+g); vec2 r = g + o - f; float d = length(r);
    if (d < m1) { m2 = m1; m1 = d; g1 = r; } else if (d < m2) m2 = d;
  }
  grad = g1; return m2 - m1;
}
void main(){
  vec2 uv = vUv;
  float aspect = uRes.x / uRes.y;
  uv += rippleOffset(uv, aspect); // viewer ripples (render/interact.ts); zero without interaction
  // glass crack: radial voronoi shards, slight refraction per shard
  float crackLine = 0.0;
  if (uCrack > 0.0) {
    vec2 q = (uv - uCrackCenter) * vec2(aspect, 1.0);
    float r = length(q);
    float ang = atan(q.y, q.x);
    vec2 pp = vec2(ang * 2.2, log(r + 0.02) * 3.0);
    vec2 g; float d = crackField(pp, g);
    float reach = smoothstep(uCrack * 0.9, uCrack * 0.9 - 0.25, r);
    crackLine = (1.0 - smoothstep(0.0, 0.03 + 0.02 * (1.0 - r), d)) * reach;
    uv += normalize(g + 0.001) * 0.004 * reach * uCrack;
  }
  if (uGlitch > 0.0) {
    float tt = floor(uTime * 24.0);
    float row = floor(uv.y * 30.0);
    float h = hash12(vec2(row, tt));
    if (h < uGlitch * 0.35) uv.x += (hash12(vec2(row, tt + 1.0)) - 0.5) * 0.12 * uGlitch;
  }
  vec2 dir = (uv - 0.5);
  float ca = uCA + uGlitch * 0.01;
  vec3 c;
  if (uBlur > 0.01) {
    c = vec3(0.0);
    for (int i = 0; i < 16; i++) {
      float a = float(i) * 2.39996; float rr = sqrt(float(i) + 0.5) * 0.25 * uBlur * 0.02;
      vec2 o = vec2(cos(a), sin(a)) * rr * vec2(1.0 / aspect, 1.0);
      c += vec3(texture2D(uScene, uv + o + dir * ca).r, texture2D(uScene, uv + o).g, texture2D(uScene, uv + o - dir * ca).b);
    }
    c /= 16.0;
  } else {
    c = vec3(texture2D(uScene, uv + dir * ca).r, texture2D(uScene, uv).g, texture2D(uScene, uv - dir * ca).b);
  }
  c *= uExposure;
  c = shoulder(c);
  c = toSRGB(c);
  // grade
  c = (c - 0.5) * uContrast + 0.5;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSat);
  c = c * uGain + uLift * (1.0 - c);
  c += vec3(0.85, 0.97, 1.0) * crackLine * 0.6;
  // vignette
  float v = length((vUv - 0.5) * vec2(aspect * 0.75, 1.0));
  c *= 1.0 - uVignette * smoothstep(0.35, 1.05, v);
  // fades
  c = mix(c, vec3(1.0), clamp(uWhite, 0.0, 1.0));
  c *= 1.0 - clamp(uFade, 0.0, 1.0);
  // letterbox
  float lb = uLetterbox * 0.12;
  c *= step(lb, vUv.y) * step(vUv.y, 1.0 - lb);
  // film grain (also hides 8-bit banding in the dark gradients)
  float gn = hash12(vUv * uRes + fract(uTime * 13.7) * 100.0) - 0.5;
  c += gn * uGrain * (0.6 + 0.4 * (1.0 - l));
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

export class FullscreenPass {
  readonly scene = new THREE.Scene();
  readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly mat: THREE.ShaderMaterial;
  constructor(frag: string, uniforms: Record<string, THREE.IUniform>) {
    this.mat = new THREE.ShaderMaterial({ vertexShader: quadVert, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    m.frustumCulled = false;
    this.scene.add(m);
  }
  render(r: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null) {
    r.setRenderTarget(target);
    r.render(this.scene, this.cam);
  }
}
