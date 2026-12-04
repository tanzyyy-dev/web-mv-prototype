import * as THREE from 'three';
import { NOISE, RELEASE } from './glsl';

/* ------------------------------------------------------------------------------------------ */
/* PhotoLayer: a full-frame illustration displaced by its depth map (2.5D "3D photo"), with   */
/* depth-of-field (rack focus), colour controls, noise dissolve and a soft glitch.            */
/* ------------------------------------------------------------------------------------------ */
const photoVert = /* glsl */ `
uniform sampler2D uDepth; uniform float uDepthScale;
varying vec2 vUv;
void main(){
  vUv = uv;
  // displacement uses a heavily smoothed depth (mip LOD ~4 plus a small tap ring): a sharp depth
  // step stretched the mesh within one grid cell and made hair / face outlines look torn and stair-stepped
  float d = textureLod(uDepth, uv, 4.0).r * 0.4;
  for (int i = 0; i < 6; i++) {
    float a = float(i) * 1.0472;
    d += textureLod(uDepth, uv + vec2(cos(a), sin(a)) * vec2(0.012, 0.021), 3.5).r * 0.1;
  }
  vec3 p = position; p.z += d * uDepthScale; // forward only: edges never recede and expose the frame
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const photoFrag = /* glsl */ `
uniform sampler2D uMap;
uniform float uOpacity, uFocus, uAperture, uBlur, uSat, uExposure, uDissolve, uTime, uGlitch, uWarm;
uniform vec3 uTint;
varying vec2 vUv;
uniform sampler2D uDepth;
${NOISE}
// explicit LOD everywhere: implicit derivatives inside the divergent DoF branch caused seams
// texel size from the bound texture itself (images are swapped in lazily, sizes differ per tier)
#define uTexel (1.0 / vec2(textureSize(uMap, 0)))
float lodFor(vec2 uv, vec2 texel){ vec2 dx = dFdx(uv) / texel, dy = dFdy(uv) / texel; return max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy)))); }
float baseLod(vec2 uv){ return lodFor(uv, uTexel); }
// r: blur radius in texels of this texture; step: uv per texel
vec3 dofSampleT(sampler2D m, vec2 uv, float r, float lod0, vec2 step){
  if (r < 0.35) return textureLod(m, uv, lod0).rgb;
  vec3 acc = vec3(0.0);
  float lod = lod0 + max(0.0, log2(max(r, 1.0)) - 1.0);
  for (int i = 0; i < 16; i++) {
    float a = float(i) * 2.39996323;
    float rr = sqrt(float(i) + 0.5) * 0.25 * r;
    acc += textureLod(m, uv + vec2(cos(a), sin(a)) * rr * step, lod).rgb;
  }
  return acc / 16.0;
}
vec3 dofSample(vec2 uv, float r, float lod0){ return dofSampleT(uMap, uv, r, lod0, uTexel); }
// detail inset: a high-detail redraw of a small region (e.g. a tiny figure the camera starts close on),
// sampled with the same uv / blur and feathered into the base image (scripts/art/build_detail.py)
uniform sampler2D uDetail; uniform vec4 uDetailRect;
void main(){
  vec2 uv = vUv;
  if (uGlitch > 0.0) {
    float band = floor(uv.y * 24.0 + floor(uTime * 12.0) * 3.0);
    float h = hash12(vec2(band, floor(uTime * 12.0)));
    if (h < uGlitch * 0.5) uv.x += (hash12(vec2(band, 7.0)) - 0.5) * 0.08 * uGlitch;
  }
  float lod0 = baseLod(vUv);
  // circle of confusion per fragment from a lightly smoothed depth, so the focus edge follows the
  // silhouette instead of the coarse mesh
  float dep = textureLod(uDepth, vUv, 1.0).r;
  float coc = clamp(abs(dep - uFocus) * uAperture, 0.0, 14.0) + uBlur;
  vec3 c = dofSample(uv, coc, lod0);
  if (uDetailRect.z > 0.0) {
    vec2 dTex = vec2(textureSize(uDetail, 0));
    vec2 duv = (uv - uDetailRect.xy) / uDetailRect.zw;
    vec2 dTexel = 1.0 / dTex;
    float dl = lodFor((vUv - uDetailRect.xy) / uDetailRect.zw, dTexel);
    if (dTex.x > 1.0 && all(greaterThan(duv, vec2(0.0))) && all(lessThan(duv, vec2(1.0)))) {
      // feather inside the rect (not at an edge that is also the image border)
      vec2 f = vec2(0.12, 0.08);
      float mk = smoothstep(0.0, f.x, duv.x) * smoothstep(0.0, f.x, 1.0 - duv.x) * smoothstep(0.0, f.y, 1.0 - duv.y)
               * (uDetailRect.y <= 0.0 ? 1.0 : smoothstep(0.0, f.y, duv.y));
      float rd = coc * (uTexel.x / uDetailRect.z) / dTexel.x;
      c = mix(c, dofSampleT(uDetail, duv, rd, dl, dTexel), mk);
    }
  }
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSat);
  c *= uTint * uExposure;
  c = mix(c, c * vec3(1.08, 0.98, 0.88), uWarm);
  float alpha = uOpacity;
  if (uDissolve > 0.0) {
    float n = fbm(vUv * 6.0 + 3.1);
    float th = uDissolve * 1.1 - 0.05;
    float e = smoothstep(th, th + 0.06, n);
    c += vec3(0.6, 0.95, 1.0) * (1.0 - smoothstep(0.0, 0.05, abs(n - th - 0.03))) * step(0.001, uDissolve) * 1.5;
    alpha *= e;
  }
  gl_FragColor = vec4(c, alpha);
}`;

export interface PhotoOpts { segments?: [number, number]; depthScale?: number; }

export class PhotoLayer {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.ShaderMaterial;
  readonly width: number;
  readonly height = 2;
  constructor(public map: THREE.Texture, depth: THREE.Texture, aspect: number, opts: PhotoOpts = {}) {
    this.width = 2 * aspect;
    const [sx, sy] = opts.segments ?? [192, 108];
    const geo = new THREE.PlaneGeometry(this.width, this.height, sx, sy);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: photoVert, fragmentShader: photoFrag, transparent: true, depthWrite: false,
      uniforms: {
        uMap: { value: map }, uDepth: { value: depth }, uDepthScale: { value: opts.depthScale ?? 0.25 },
        uOpacity: { value: 1 }, uFocus: { value: 0.5 }, uAperture: { value: 0 }, uBlur: { value: 0 },
        uSat: { value: 1 }, uExposure: { value: 1 }, uDissolve: { value: 0 }, uTime: { value: 0 },
        uGlitch: { value: 0 }, uTint: { value: new THREE.Color(1, 1, 1) }, uWarm: { value: 0 },
        uDetail: { value: null }, uDetailRect: { value: new THREE.Vector4(0, 0, 0, 0) },
      },
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
  }
  get u() { return this.mat.uniforms; }
  /** attach a detail inset (uv rect on this image: x, y, w, h with y from the bottom) */
  setDetail(tex: THREE.Texture, rect: [number, number, number, number]) {
    this.u.uDetail.value = tex; this.u.uDetailRect.value.set(...rect);
  }
}

/* ------------------------------------------------------------------------------------------ */
/* CutoutLayer: a transparent character sprite with edge flutter (hair / hem) and the         */
/* disintegration mask shared with DissolveParticles.                                         */
/* ------------------------------------------------------------------------------------------ */
const cutVert = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const cutFrag = /* glsl */ `
uniform sampler2D uMap, uEdge;
uniform float uOpacity, uTime, uFlutter, uBlur, uSat, uExposure, uRelease, uRim, uGlitch, uGhost, uBottom;
uniform vec3 uTint, uRimColor;
varying vec2 vUv;
${NOISE}
${RELEASE}
void main(){
  vec2 uv = vUv;
  float edge = texture2D(uEdge, uv).r;
  // flutter: only near the silhouette (hair tips, hem); the face/body core stays still
  float w = pow(1.0 - edge, 2.0) * uFlutter;
  uv.x += w * 0.006 * sin(uv.y * 18.0 - uTime * 1.7 + sin(uTime * 0.6) * 2.0);
  uv.y += w * 0.002 * sin(uv.x * 14.0 + uTime * 1.3);
  if (uGlitch > 0.0) {
    float band = floor(uv.y * 40.0);
    float h = hash12(vec2(band, floor(uTime * 15.0)));
    if (h < uGlitch * 0.4) uv.x += (hash12(vec2(band, floor(uTime * 15.0) + 3.0)) - 0.5) * 0.05;
  }
  vec4 c = uBlur > 0.3 ? texture2D(uMap, uv, log2(uBlur)) : texture2D(uMap, uv);
  float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  c.rgb = mix(vec3(l), c.rgb, uSat) * uTint * uExposure;
  // rim light from the silhouette edge
  float rim = (1.0 - smoothstep(0.0, 0.25, edge)) * uRim;
  c.rgb += uRimColor * rim * c.a;
  float a = c.a * uOpacity;
  if (uBottom > 0.0) a *= smoothstep(0.0, uBottom, vUv.y);
  // disintegration: pixel vanishes when its particle is released
  if (uRelease > -0.5) {
    float o = releaseOrder(vUv, texture2D(uEdge, vUv).r);
    float k = o - uRelease;
    a *= smoothstep(0.0, 0.015, k);
    c.rgb += vec3(0.55, 0.95, 1.0) * (1.0 - smoothstep(0.0, 0.035, k)) * step(0.0, k) * 1.8;
  }
  // ghosting: translucent, scanline-thin presence
  if (uGhost > 0.0) {
    float s = 0.45 + 0.55 * vnoise(vec2(vUv.x * 6.0, vUv.y * 90.0 - uTime * 3.0));
    a *= mix(1.0, s * 0.7, uGhost);
    c.rgb += vec3(0.2, 0.6, 0.8) * uGhost * 0.3;
  }
  if (a < 0.003) discard;
  gl_FragColor = vec4(c.rgb, a);
}`;

export class CutoutLayer {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.ShaderMaterial;
  readonly width: number;
  constructor(public map: THREE.Texture, public edge: THREE.Texture, public aspect: number, public height = 2) {
    this.width = height * aspect;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: cutVert, fragmentShader: cutFrag, transparent: true, depthWrite: false,
      uniforms: {
        uMap: { value: map }, uEdge: { value: edge },
        uOpacity: { value: 1 }, uTime: { value: 0 }, uFlutter: { value: 1 }, uBlur: { value: 0 }, uSat: { value: 1 },
        uExposure: { value: 1 }, uRelease: { value: -1 }, uRim: { value: 0.35 }, uGlitch: { value: 0 }, uGhost: { value: 0 }, uBottom: { value: 0 }, uFace: { value: new THREE.Vector2(0.5, 0.85) },
        uTint: { value: new THREE.Color(1, 1, 1) }, uRimColor: { value: new THREE.Color(0.45, 0.85, 1.0) },
      },
    });
    const geo = new THREE.PlaneGeometry(this.width, height);
    geo.translate(0, height / 2, 0); // origin at the feet
    this.mesh = new THREE.Mesh(geo, this.mat);
  }
  get u() { return this.mat.uniforms; }
}

/* ------------------------------------------------------------------------------------------ */
/* Backdrop: procedural sky / void / mirror sea / cracked sky, all a function of uniforms.    */
/* ------------------------------------------------------------------------------------------ */
// the plane is larger than the 60x34 "design" sky so low / high camera angles never see its edge
const skyVert = /* glsl */ `
uniform vec2 uScale; varying vec2 vUv;
void main(){ vUv = (uv - 0.5) * uScale + 0.5; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const skyFrag = /* glsl */ `
uniform float uTime, uHorizon, uStars, uStarLoss, uNebula, uMirror, uCrack, uGlow, uAurora, uDawn, uOpacity, uWarp;
uniform vec2 uCrackAt;
uniform vec3 uTop, uMid, uLow;
varying vec2 vUv;
${NOISE}
float starLayer(vec2 uv, float scale, float seed){
  vec2 g = uv * scale; vec2 id = floor(g); vec2 f = fract(g) - 0.5;
  float h = hash12(id + seed);
  vec2 o = (hash22(id + seed) - 0.5) * 0.7;
  float d = length(f - o);
  float on = step(0.72, h);
  // stars blink out one by one as memories are lost
  float lost = step(hash12(id * 1.7 + seed + 4.0), uStarLoss);
  float tw = 0.65 + 0.35 * sin(uTime * (1.0 + h * 3.0) + h * 40.0);
  return on * (1.0 - lost) * tw * smoothstep(0.05 * (0.4 + h), 0.0, d) * (0.4 + h);
}
float cracks(vec2 p){
  vec2 i = floor(p), f = fract(p); float m1 = 9., m2 = 9.; vec2 c1 = vec2(0.), c2 = vec2(0.);
  for (int y=-1;y<=1;y++) for (int x=-1;x<=1;x++){
    vec2 g = vec2(x,y); vec2 o = hash22(i+g); float d = length(g + o - f);
    if (d < m1) { m2 = m1; c2 = c1; m1 = d; c1 = i + g; } else if (d < m2) { m2 = d; c2 = i + g; }
  }
  float keep = step(0.5, hash12(c1 + c2 * 1.37));   // only some cell borders crack
  return keep * (1.0 - smoothstep(0.0, 0.016, m2 - m1));
}
vec3 sky(vec2 uv){
  float h = (uv.y - uHorizon) / (1.0 - uHorizon);
  vec3 c = mix(uMid, uTop, smoothstep(0.0, 1.0, h));
  c = mix(uLow, c, smoothstep(-0.02, 0.18, h));
  float neb = fbm(uv * vec2(2.5, 4.0) + vec2(uTime * 0.004, 0.0));
  float band = exp(-pow((uv.y - 0.25 - uv.x * 0.55) * 3.2, 2.0));
  c += vec3(0.10, 0.35, 0.55) * neb * band * uNebula;
  float s = starLayer(uv * vec2(1.78, 1.0), 90.0, 1.0) + starLayer(uv * vec2(1.78, 1.0), 180.0, 7.0) * 0.6 + starLayer(uv * vec2(1.78, 1.0), 45.0, 3.0) * 0.9;
  c += vec3(0.8, 0.92, 1.0) * s * uStars * smoothstep(0.0, 0.1, h);
  // aurora ribbons
  float au = sin(uv.x * 6.0 + fbm(uv * 3.0 + uTime * 0.05) * 4.0 + uTime * 0.2);
  c += vec3(0.2, 0.9, 0.85) * uAurora * exp(-pow((uv.y - 0.62 - 0.08 * au) * 7.0, 2.0)) * (0.6 + 0.4 * fbm(uv * 8.0 + uTime * 0.1));
  // horizon glow / dawn
  c += vec3(0.45, 0.8, 1.0) * uGlow * exp(-abs(h) * 14.0);
  c += vec3(1.0, 0.72, 0.45) * uDawn * exp(-abs(h) * 6.0) * 0.6;
  // cracks of white light in the sky
  if (uCrack > 0.0) {
    vec2 cuv = uv * vec2(16.0, 9.0) + 11.0 + vec2(fbm(uv * 20.0), fbm(uv * 20.0 + 5.0)) * 0.35; // jagged
    // hairline fractures spreading from an epicentre, fading toward their tips
    float dist = length((uv - uCrackAt) * vec2(1.78, 1.0)) + (fbm(uv * 6.0) - 0.5) * 0.25;
    float reach = smoothstep(uCrack * 0.75, uCrack * 0.75 - 0.3, dist);
    float k = cracks(cuv) * reach * step(0.35, fbm(uv * 9.0 + 4.0) + reach * 0.4);
    c += vec3(0.8, 0.95, 1.0) * k * (0.35 + 0.5 * fbm(uv * 40.0)) * (0.5 + reach) + vec3(0.25, 0.55, 0.75) * reach * reach * 0.05;
  }
  return c;
}
void main(){
  vec2 uv = vUv;
  uv.x += sin(uv.y * 30.0 + uTime * 3.0) * 0.003 * uWarp;
  vec3 c;
  if (uMirror > 0.0 && uv.y < uHorizon) {
    float d = uHorizon - uv.y;
    vec2 r = vec2(uv.x + sin(d * 220.0 - uTime * 1.2) * 0.0025 * d * 8.0, uHorizon + d);
    c = sky(r) * mix(1.0, 0.55, uMirror) * (1.0 - d * 0.6);
    c = mix(sky(uv), c, uMirror);
  } else c = sky(uv);
  gl_FragColor = vec4(c, uOpacity);
}`;

export class Backdrop {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.ShaderMaterial;
  constructor(width = 150, height = 85) {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: skyVert, fragmentShader: skyFrag, depthWrite: false, transparent: true,
      uniforms: {
        uTime: { value: 0 }, uHorizon: { value: 0.35 }, uStars: { value: 0 }, uStarLoss: { value: 0 }, uNebula: { value: 0 },
        uMirror: { value: 0 }, uCrack: { value: 0 }, uGlow: { value: 0.2 }, uAurora: { value: 0 }, uDawn: { value: 0 }, uOpacity: { value: 1 },
        uWarp: { value: 0 }, uScale: { value: new THREE.Vector2(width / 60, height / 34) }, uCrackAt: { value: new THREE.Vector2(0.62, 0.78) },
        uTop: { value: new THREE.Color('#02040a') }, uMid: { value: new THREE.Color('#06101f') }, uLow: { value: new THREE.Color('#0b1a2c') },
      },
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), this.mat);
    this.mesh.position.z = -20;
    this.mesh.renderOrder = -10;
  }
  get u() { return this.mat.uniforms; }
}
