import * as THREE from 'three';
import type { Grade, TransType } from '../render/post';
import type { EnvSample, BeatInfo } from './music';
import type { Quality } from '../engine/quality';

export interface FrameCtx {
  t: number;          // master time (s)
  lt: number;         // time since shot start
  p: number;          // 0..1 progress through the shot's nominal range
  dur: number;
  aspect: number;     // viewport aspect
  portrait: boolean;
  env: EnvSample;
  envS: EnvSample;    // smoothed
  beat: BeatInfo;
  wave: Uint8Array | null;
  motion: number;     // 1 normal, ~0.35 when reduced motion
  pointer: { x: number; y: number };
  q: Quality;
  pixelRatio: number;
  viewH: number;      // CSS pixel height of the viewport (point sprites scale with it)
  /** viewer pointer (NDC) and how strongly it is gathering light now; pull 0 without interaction */
  interact: { x: number; y: number; pull: number };
}

export interface Shot {
  id: string;
  start: number;
  end: number;
  /** transition INTO this shot, starting at `start` */
  trans: { type: TransType; dur: number };
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  textures: THREE.Texture[];
  update(c: FrameCtx): Partial<Grade>;
}

/* easing / helpers --------------------------------------------------------------------------- */
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, m: number) => a + (b - a) * m;
export const smooth = (x: number) => { x = clamp(x); return x * x * (3 - 2 * x); };
export const easeInOut = (x: number) => { x = clamp(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
export const easeOut = (x: number) => 1 - Math.pow(1 - clamp(x), 3);
export const easeIn = (x: number) => Math.pow(clamp(x), 3);
export const range = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
/** 0 -> 1 -> 0 envelope over [a,b] with soft edges of `e` seconds */
export const window_ = (t: number, a: number, b: number, e = 0.5) => clamp(Math.min((t - a) / e, (b - t) / e));

/**
 * Frames a PhotoLayer (plane of size W x H at z=0) so it always covers the viewport, for any
 * aspect ratio (desktop 16:9, ultra-wide, phone portrait), panning toward `focus` in portrait.
 */
export function framePhoto(cam: THREE.PerspectiveCamera, W: number, H: number, aspect: number, o: {
  zoom?: number; px?: number; py?: number; focusX?: number; focusY?: number; roll?: number; tilt?: number; pan?: number;
}) {
  const zoom = Math.max(1.0, o.zoom ?? 1.08);
  const vh = Math.min(H, W / aspect) / zoom;
  const vw = vh * aspect;
  const dist = vh / 2 / Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
  const mx = Math.max(0, (W - vw) / 2), my = Math.max(0, (H - vh) / 2);
  const fx = ((o.focusX ?? 0.5) - 0.5) * W, fy = ((o.focusY ?? 0.5) - 0.5) * H;
  const x = clamp(fx + (o.px ?? 0) * mx, -mx, mx);
  const y = clamp(fy * 0.5 + (o.py ?? 0) * my, -my, my);
  cam.position.set(x, y, dist);
  cam.lookAt(x + (o.pan ?? 0) * 0.1, y + (o.tilt ?? 0) * 0.1, 0);
  if (o.roll) cam.rotateZ(o.roll);
  cam.aspect = aspect;
  cam.updateProjectionMatrix();
}

/** Simple "stage" framing for cutout scenes: keep subject in view, centre on it in portrait. */
export function frameStage(cam: THREE.PerspectiveCamera, aspect: number, o: {
  pos: [number, number, number]; target: [number, number, number]; fov?: number; subjectX?: number; roll?: number;
}) {
  const portrait = aspect < 1;
  cam.fov = (o.fov ?? 35) * (portrait ? 1.0 + (1 - aspect) * 0.5 : 1);
  const sx = o.subjectX ?? o.target[0];
  const k = portrait ? clamp((1.2 - aspect) / 0.7) : 0;
  cam.position.set(lerp(o.pos[0], sx + (o.pos[0] - o.target[0]) * 0.3, k), o.pos[1], o.pos[2]);
  cam.lookAt(lerp(o.target[0], sx, k), o.target[1], o.target[2]);
  if (o.roll) cam.rotateZ(o.roll);
  cam.aspect = aspect;
  cam.updateProjectionMatrix();
}
