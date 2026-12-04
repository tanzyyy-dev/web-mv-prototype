import * as THREE from 'three';
import { type Img, drawUpright } from '../engine/loader';
import { NOISE, RELEASE } from './glsl';

/** Deterministic PRNG so every run / seek produces the same particle field. */
export function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------------------------------ */
/* Motes: dust / light particles drifting in a box. Position = f(time) -> fully seekable.     */
/* ------------------------------------------------------------------------------------------ */
const moteVert = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime, uSize, uPixelRatio, uFreeze, uFreezeAt;
uniform vec3 uBox, uVel, uCenter;
varying float vAlpha; varying float vTw;
void main(){
  float t = mix(uTime, min(uTime, uFreezeAt), uFreeze);
  vec3 p = aSeed.xyz * uBox;
  p += uVel * (0.5 + aSeed.w) * t;
  p.x += sin(t * (0.3 + aSeed.w * 0.5) + aSeed.y * 20.0) * 0.15 * uBox.x * 0.05;
  p.y += cos(t * (0.2 + aSeed.w * 0.4) + aSeed.x * 20.0) * 0.1;
  p = mod(p, uBox) - uBox * 0.5 + uCenter;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float s = uSize * (0.35 + aSeed.w * aSeed.w * 1.6);
  gl_PointSize = s * uPixelRatio * 300.0 / max(0.2, -mv.z);
  vTw = 0.55 + 0.45 * sin(uTime * (1.0 + aSeed.w * 2.0) + aSeed.x * 50.0);
  // fade near box borders (avoid popping on wrap)
  vec3 q = abs((p - uCenter) / (uBox * 0.5));
  vAlpha = (1.0 - smoothstep(0.8, 1.0, max(q.x, max(q.y, q.z))));
}`;
const moteFrag = /* glsl */ `
uniform vec3 uColor; uniform float uOpacity, uSoft;
varying float vAlpha; varying float vTw;
void main(){
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d);
  float core = smoothstep(0.5, 0.0, r);
  float a = pow(core, mix(1.5, 4.0, uSoft)) * vAlpha * vTw * uOpacity;
  if (a < 0.004) discard;
  gl_FragColor = vec4(uColor * a, a);
}`;

export class Motes {
  readonly points: THREE.Points;
  readonly mat: THREE.ShaderMaterial;
  constructor(count: number, seed = 1, opts: { box?: THREE.Vector3; vel?: THREE.Vector3; color?: THREE.Color; size?: number; center?: THREE.Vector3 } = {}) {
    const rnd = mulberry32(seed);
    const a = new Float32Array(count * 4);
    for (let i = 0; i < a.length; i++) a[i] = rnd();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('aSeed', new THREE.BufferAttribute(a, 4));
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: moteVert, fragmentShader: moteFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 }, uSize: { value: opts.size ?? 0.02 }, uPixelRatio: { value: 1 }, uFreeze: { value: 0 }, uFreezeAt: { value: 0 },
        uBox: { value: opts.box ?? new THREE.Vector3(8, 5, 6) }, uVel: { value: opts.vel ?? new THREE.Vector3(0.02, 0.05, 0) },
        uCenter: { value: opts.center ?? new THREE.Vector3() }, uColor: { value: opts.color ?? new THREE.Color(0.7, 0.9, 1) },
        uOpacity: { value: 1 }, uSoft: { value: 0.5 },
      },
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
  }
  get u() { return this.mat.uniforms; }
}

/* ------------------------------------------------------------------------------------------ */
/* DissolveParticles: the character turned into points (colour sampled from her texture).    */
/* Released in the same order as CutoutLayer's mask, then carried by a flow toward the        */
/* viewer and the sky. Pure function of (uTime - release time).                               */
/* ------------------------------------------------------------------------------------------ */
const dissVert = /* glsl */ `
attribute vec2 aUv; attribute vec4 aRnd;
uniform sampler2D uMap, uEdge;
uniform float uTime, uStart, uSpan, uSize, uPixelRatio, uWidth, uHeight, uToCamera, uRise, uSpread, uLife;
uniform vec3 uPull; uniform float uPullAspect; // viewer pointer (NDC) + strength; 0 = the film as made
varying vec4 vCol; varying float vA;
${NOISE}
${RELEASE}
void main(){
  vec4 c = texture2D(uMap, aUv);
  float edge = texture2D(uEdge, aUv).r;
  float order = releaseOrder(aUv, edge);
  float tr = uStart + order * uSpan;
  float age = uTime - tr;
  vec3 p = vec3((aUv.x - 0.5) * uWidth, aUv.y * uHeight, 0.0);
  vA = 0.0;
  if (age > 0.0 && c.a > 0.4) {
    float a = age;
    // swirling flow: up and outward, then toward the camera (into "you")
    vec2 sw = vec2(sin(a * (0.7 + aRnd.x) + aRnd.y * 6.28), cos(a * (0.5 + aRnd.z) + aRnd.x * 6.28));
    p.x += sw.x * uSpread * (0.2 + a * 0.35) + (aRnd.x - 0.5) * a * uSpread * 0.6;
    p.y += uRise * a * (0.4 + aRnd.y) + a * a * 0.05 * uRise;
    p.z += uToCamera * a * (0.3 + aRnd.z) + sw.y * 0.1 * a;
    vA = smoothstep(0.0, 0.08, a) * (1.0 - smoothstep(uLife * 0.5, uLife * (0.8 + aRnd.w * 0.4), a));
  }
  vCol = vec4(mix(c.rgb * 1.1 + 0.08, vec3(0.55, 0.92, 1.0), clamp(age * 0.8, 0.0, 0.85)), 1.0);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  if (uPull.z > 0.0 && vA > 0.0) {
    // released light drifts toward the viewer's hand and circles it
    vec2 ndc = gl_Position.xy / gl_Position.w;
    vec2 d = (uPull.xy - ndc) * vec2(uPullAspect, 1.0);
    float f = uPull.z * exp(-dot(d, d) * 2.2) * smoothstep(0.0, 1.5, age) * (0.4 + aRnd.y * 0.6);
    ndc += (d + vec2(-d.y, d.x) * 0.45) / vec2(uPullAspect, 1.0) * f * 0.6;
    gl_Position.xy = ndc * gl_Position.w;
  }
  gl_PointSize = vA > 0.0 ? uSize * (0.45 + pow(aRnd.w, 3.0) * 2.4) * uPixelRatio * 300.0 / max(0.2, -mv.z) : 0.0;
}`;
const dissFrag = /* glsl */ `
uniform float uOpacity;
varying vec4 vCol; varying float vA;
void main(){
  float r = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.05, r) * vA * uOpacity;
  if (a < 0.005) discard;
  gl_FragColor = vec4(vCol.rgb * a * 1.6, a);
}`;

export class DissolveParticles {
  readonly points: THREE.Points;
  readonly mat: THREE.ShaderMaterial;
  constructor(img: Img, map: THREE.Texture, edge: THREE.Texture, width: number, height: number, count: number, seed = 7) {
    // sample opaque pixels on a jittered grid using the image's alpha
    const cols = Math.round(Math.sqrt(count * (img.width / img.height) * 1.6));
    const rows = Math.round(cols * (img.height / img.width));
    const cv = document.createElement('canvas');
    cv.width = cols; cv.height = rows;
    const g = cv.getContext('2d', { willReadFrequently: true })!;
    drawUpright(g, img, 0, 0, cols, rows);
    const data = g.getImageData(0, 0, cols, rows).data;
    const rnd = mulberry32(seed);
    const uvs: number[] = []; const rn: number[] = [];
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      if (data[(y * cols + x) * 4 + 3] < 140) continue;
      uvs.push((x + rnd()) / cols, 1 - (y + rnd()) / rows);
      rn.push(rnd(), rnd(), rnd(), rnd());
    }
    const n = uvs.length / 2;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('aUv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
    geo.setAttribute('aRnd', new THREE.BufferAttribute(new Float32Array(rn), 4));
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    this.mat = new THREE.ShaderMaterial({
      vertexShader: dissVert, fragmentShader: dissFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: {
        uMap: { value: map }, uEdge: { value: edge }, uTime: { value: 0 }, uStart: { value: 1e6 }, uSpan: { value: 4 },
        uSize: { value: 0.012 }, uPixelRatio: { value: 1 }, uWidth: { value: width }, uHeight: { value: height },
        uToCamera: { value: 0.6 }, uRise: { value: 0.35 }, uSpread: { value: 0.5 }, uLife: { value: 9 }, uOpacity: { value: 1 },
        uFace: { value: new THREE.Vector2(0.5, 0.85) }, uPull: { value: new THREE.Vector3() }, uPullAspect: { value: 1 },
      },
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
  }
  get u() { return this.mat.uniforms; }
  /** viewer interaction (see render/interact.ts) */
  pull(c: { aspect: number; interact: { x: number; y: number; pull: number } }) {
    this.u.uPull.value.set(c.interact.x, c.interact.y, c.interact.pull); this.u.uPullAspect.value = c.aspect;
  }
}

/* ------------------------------------------------------------------------------------------ */
/* MemoryPanes: translucent fragments of earlier scenes, drifting through a tunnel.           */
/* ------------------------------------------------------------------------------------------ */
const paneVert = /* glsl */ `
attribute vec4 aRect; attribute vec4 aSeed;
uniform float uTime, uSpeed, uLength, uRadius, uSwirl;
varying vec2 vUv; varying float vFog; varying float vSeed;
void main(){
  vUv = aRect.xy + uv * aRect.zw;
  vSeed = aSeed.w;
  float z = mod(aSeed.z * uLength + uTime * uSpeed, uLength) - uLength + 2.0;
  float ang = aSeed.x * 6.2831 + uTime * uSwirl * (aSeed.y - 0.5);
  float r = uRadius * (0.35 + aSeed.y * 0.9);
  vec3 off = vec3(cos(ang) * r * 1.6, sin(ang) * r, z);
  float rot = (aSeed.w - 0.5) * 0.6 + sin(uTime * 0.2 + aSeed.x * 9.0) * 0.08;
  vec3 p = position;
  p.xy = mat2(cos(rot), -sin(rot), sin(rot), cos(rot)) * p.xy;
  p.xz = mat2(cos(rot * 0.6), -sin(rot * 0.6), sin(rot * 0.6), cos(rot * 0.6)) * p.xz;
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(p + off, 1.0);
  vFog = smoothstep(-uLength + 2.0, -uLength * 0.45, z) * (1.0 - smoothstep(0.6, 2.0, z));
  gl_Position = projectionMatrix * mv;
}`;
const paneFrag = /* glsl */ `
uniform sampler2D uAtlas; uniform float uOpacity, uUnravel, uTime, uDark, uSat;
varying vec2 vUv; varying float vFog; varying float vSeed;
${NOISE}
void main(){
  vec3 c = texture2D(uAtlas, vUv).rgb;
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(l), c, uSat);
  float a = 0.85 * vFog * uOpacity;
  // unravel: outline dissolves first
  float n = fbm(vUv * 18.0 + vSeed * 10.0);
  float th = uUnravel * (0.6 + vSeed * 0.6);
  float m = smoothstep(th, th + 0.05, n);
  c += vec3(0.5, 0.9, 1.0) * (1.0 - smoothstep(0.0, 0.04, abs(n - th))) * step(0.01, uUnravel) * 1.4;
  a *= m;
  c *= mix(1.0, 0.15, uDark * step(fract(vSeed * 13.7), uDark));
  if (a < 0.004) discard;
  gl_FragColor = vec4(c, a);
}`;

export class MemoryPanes {
  readonly mesh: THREE.InstancedMesh;
  readonly mat: THREE.ShaderMaterial;
  constructor(atlas: THREE.Texture, rects: [number, number, number, number][], count = 36, seed = 3) {
    const geo = new THREE.PlaneGeometry(1.0, 0.5625);
    const rnd = mulberry32(seed);
    const rect = new Float32Array(count * 4), s = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const r = rects[i % rects.length];
      rect.set(r, i * 4);
      s.set([rnd(), rnd(), (i + rnd() * 0.5) / count, rnd()], i * 4);
    }
    geo.setAttribute('aRect', new THREE.InstancedBufferAttribute(rect, 4));
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(s, 4));
    this.mat = new THREE.ShaderMaterial({
      vertexShader: paneVert, fragmentShader: paneFrag, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: {
        uAtlas: { value: atlas }, uTime: { value: 0 }, uSpeed: { value: 0.8 }, uLength: { value: 24 }, uRadius: { value: 1.6 },
        uSwirl: { value: 0.2 }, uOpacity: { value: 1 }, uUnravel: { value: 0 }, uDark: { value: 0 }, uSat: { value: 1 },
      },
    });
    this.mesh = new THREE.InstancedMesh(geo, this.mat, count);
    const m = new THREE.Matrix4();
    for (let i = 0; i < count; i++) this.mesh.setMatrixAt(i, m);
    this.mesh.frustumCulled = false;
  }
  get u() { return this.mat.uniforms; }
}

/* ------------------------------------------------------------------------------------------ */
/* Waveform: "この声がただの波形でも" — her voice drawn as light across the horizon.        */
/* Uses the live analyser when playing; a deterministic envelope-driven wave otherwise.       */
/* ------------------------------------------------------------------------------------------ */
export class Waveform {
  readonly group = new THREE.Group();
  private lines: { mesh: THREE.Mesh; pos: Float32Array }[] = [];
  readonly mat: THREE.ShaderMaterial;
  private readonly n = 200;
  constructor(public width = 12, layers = 3) {
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uOpacity: { value: 1 }, uColor: { value: new THREE.Color(0.55, 0.95, 1) } },
      vertexShader: `attribute float aV; varying float vV; varying float vX; void main(){ vV=aV; vX=uv.x; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `uniform float uOpacity; uniform vec3 uColor; varying float vV; varying float vX;
        void main(){ float a = pow(1.0-abs(vV),3.0) * uOpacity * smoothstep(0.0,0.15,vX) * smoothstep(1.0,0.85,vX); gl_FragColor=vec4(uColor*a*2.2,a); }`,
    });
    for (let l = 0; l < layers; l++) {
      const pos = new Float32Array(this.n * 2 * 3);
      const v = new Float32Array(this.n * 2), uv = new Float32Array(this.n * 2 * 2);
      const idx: number[] = [];
      for (let i = 0; i < this.n; i++) {
        v[i * 2] = -1; v[i * 2 + 1] = 1;
        uv[i * 4] = i / (this.n - 1); uv[i * 4 + 2] = i / (this.n - 1);
        if (i < this.n - 1) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('aV', new THREE.BufferAttribute(v, 1));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e3);
      const mesh = new THREE.Mesh(geo, this.mat);
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.lines.push({ mesh, pos });
    }
  }
  update(t: number, wave: Uint8Array | null, vocal: number, amp = 0.6, thick = 0.012) {
    this.lines.forEach((ln, l) => {
      const p = ln.pos;
      const k = 1 - l * 0.28;
      for (let i = 0; i < this.n; i++) {
        const x = (i / (this.n - 1) - 0.5) * this.width;
        let y: number;
        if (wave) {
          const j = Math.floor((i / this.n) * wave.length * 0.5 + l * 37) % wave.length;
          y = ((wave[j] - 128) / 128) * amp * 2.2 * k;
        } else {
          y = Math.sin(i * 0.31 + t * 7 + l) * Math.sin(i * 0.07 - t * 2.3) * vocal * amp * 0.5 * k;
        }
        const env = Math.sin((i / (this.n - 1)) * Math.PI);
        y *= env;
        const th = thick * (1 - l * 0.25) * (1 + Math.abs(y) * 2);
        p[i * 6] = x; p[i * 6 + 1] = y - th; p[i * 6 + 2] = -l * 0.05;
        p[i * 6 + 3] = x; p[i * 6 + 4] = y + th; p[i * 6 + 5] = -l * 0.05;
      }
      (ln.mesh.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    });
  }
}

/* ------------------------------------------------------------------------------------------ */
/* Orb: the small light — the viewer ("君") in her world.                                     */
/* ------------------------------------------------------------------------------------------ */
export class Orb {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.ShaderMaterial;
  constructor(size = 0.5, color = new THREE.Color(0.75, 0.97, 1)) {
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uColor: { value: color }, uIntensity: { value: 1 }, uTime: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `uniform vec3 uColor; uniform float uIntensity, uTime; varying vec2 vUv;
        void main(){ vec2 d=vUv-0.5; float r=length(d)*2.0;
          float core=exp(-r*r*60.0)*2.5; float halo=exp(-r*4.5)*0.55;
          float rays=pow(max(0.0,1.0-abs(d.y)*40.0),2.0)*exp(-abs(d.x)*5.0)*0.25 + pow(max(0.0,1.0-abs(d.x)*60.0),2.0)*exp(-abs(d.y)*7.0)*0.15;
          float a=(core+halo+rays)*uIntensity*(0.92+0.08*sin(uTime*2.2)); a*=smoothstep(1.0,0.7,r);
          gl_FragColor=vec4(uColor*a,a); }`,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), this.mat);
  }
  get u() { return this.mat.uniforms; }
}
