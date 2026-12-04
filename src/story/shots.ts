/**
 * 『君が消えるまで、あと三分。』 — shot list.
 * Every shot is a pure function of the master (audio) time, so pause / seek / replay are exact.
 * Times come from docs/music-analysis.md (measured line starts, 70 BPM grid, energy curve).
 */
import * as THREE from 'three';
import { PhotoLayer, CutoutLayer, Backdrop } from '../render/layers';
import { Motes, DissolveParticles, MemoryPanes, Waveform, Orb } from '../render/particles';
import type { Grade, TransType } from '../render/post';
import { Assets } from './assets';
import { downbeat } from './music';
import {
  type Shot, type FrameCtx, framePhoto, frameStage, clamp, lerp, smooth, easeInOut, easeOut, easeIn, range, window_,
} from './types';

type Upd = (c: FrameCtx) => Partial<Grade>;
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const C = (hex: string) => new THREE.Color(hex);

const COLD: Partial<Grade> = { lift: [0.0, 0.008, 0.022], gain: [0.94, 1.0, 1.06] };
const NIGHT: Partial<Grade> = { lift: [0.0, 0.01, 0.03], gain: [0.9, 1.0, 1.08], contrast: 1.08 };
const WARM: Partial<Grade> = { lift: [0.02, 0.008, 0.0], gain: [1.06, 1.0, 0.9] };

/** pulse that decays after time a */
const hit = (t: number, a: number, k = 6) => (t >= a ? Math.exp(-(t - a) * k) : 0);
/** integral of a piecewise-linear speed curve (for things that change speed without jumping) */
function travel(t: number, t0: number, keys: [number, number][]) {
  let s = 0; const step = 1 / 30;
  const speed = (x: number) => {
    if (x <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) if (x <= keys[i][0]) {
      const [a, va] = keys[i - 1], [b, vb] = keys[i];
      return lerp(va, vb, (x - a) / (b - a));
    }
    return keys[keys.length - 1][1];
  };
  for (let x = t0; x < t; x += step) s += speed(x) * Math.min(step, t - x);
  return s;
}

/** colour images that must be decoded while building (memory atlas + particle sampling) */
export const ATLAS_KEYS = ['k01_corner', 'k04_window', 'k02_fragment', 'k06_sky', 'k03_starsea', 'k12_lightrain', 'k07_glass', 'k05_tear', 'k09_smile', 'k11_city', 'k00_title', 'k08_reach'];
export const BUILD_KEYS = [...ATLAS_KEYS, 'c03_back', 'c00_ref'];

export function buildShots(A: Assets, q: { particleScale: number }): Shot[] {
  const P = (n: number) => Math.max(40, Math.round(n * q.particleScale));
  const shots: Shot[] = [];

  function shot(id: string, start: number, end: number, trans: [TransType, number], fov: number,
    build: (scene: THREE.Scene, cam: THREE.PerspectiveCamera, tex: THREE.Texture[]) => Upd) {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(fov, 16 / 9, 0.05, 200);
    const textures: THREE.Texture[] = [];
    const update = build(scene, camera, textures);
    shots.push({ id, start, end, trans: { type: trans[0], dur: trans[1] }, scene, camera, textures, update });
  }
  const photo = (key: string, tex: THREE.Texture[], depthScale = 0.25) => {
    const t = A.color(key), d = A.data(`${key}.depth`);
    tex.push(t, d);
    const L = new PhotoLayer(t, d, A.aspect(key), { depthScale });
    // high-detail inset of a small region, if one was made for this image (scripts/art/build_detail.py)
    const det = A.manifest[`${key}_detail`];
    if (det?.rect) { const dt = A.color(`${key}_detail`); tex.push(dt); L.setDetail(dt, det.rect); }
    return L;
  };
  const cutout = (key: string, tex: THREE.Texture[], h = 2) => {
    const t = A.color(key), e = A.data(`${key}.edge`);
    tex.push(t, e);
    return new CutoutLayer(t, e, A.aspect(key), h);
  };
  /** mirror-water reflection of a cutout */
  const reflect = (c: CutoutLayer, opacity = 0.28) => {
    const r = new CutoutLayer(c.map, c.edge, c.aspect, c.height);
    r.mesh.scale.y = -1;
    r.mat.side = THREE.DoubleSide;
    r.u.uOpacity.value = opacity;
    r.u.uRim.value = 0;
    r.u.uExposure.value = 0.7;
    return r;
  };
  const sync = (c: FrameCtx, ...m: { u: Record<string, THREE.IUniform> }[]) => {
    for (const x of m) {
      if (x.u.uTime) x.u.uTime.value = c.t;
      if (x.u.uPixelRatio) x.u.uPixelRatio.value = c.pixelRatio * (c.viewH / 900) * (c.aspect < 1 ? 0.8 : 1);
    }
  };
  const ptr = (c: FrameCtx, k = 1) => ({ x: c.pointer.x * 0.06 * k * c.motion, y: c.pointer.y * 0.04 * k * c.motion });

  /* ====================================================================================== */
  /* INTRO 0 – 12.35                                                                          */
  /* ====================================================================================== */
  // s00 — the void. A single small light blinks like a cursor: "you" have arrived.
  shot('s00_boot', 0, 5.55, ['cut', 0], 35, (scene, cam) => {
    const bg = new Backdrop(); scene.add(bg.mesh);
    Object.assign(bg.u.uHorizon, { value: 0.4 }); bg.u.uMirror.value = 0.7; bg.u.uStars.value = 0.1; bg.u.uGlow.value = 0.05;
    const orb = new Orb(0.55); scene.add(orb.mesh);
    const motes = new Motes(P(160), 11, { box: V3(8, 5, 6), vel: V3(0.01, 0.03, 0.02), size: 0.012, color: C('#7fbcd6') });
    scene.add(motes.points);
    return (c) => {
      sync(c, bg, orb, motes);
      cam.position.set(0, 0, 4); cam.lookAt(0, 0, 0); cam.aspect = c.aspect; cam.updateProjectionMatrix();
      const blink = c.t < 2.6 ? (Math.sin(c.t * Math.PI * 2 * 1.6) > -0.2 ? 1 : 0.15) : 1;
      orb.u.uIntensity.value = range(c.t, 0.5, 0.9) * blink * (0.55 + range(c.t, 2.6, 5.5) * 0.5);
      orb.mesh.position.set(c.pointer.x * 0.12 * c.motion, c.pointer.y * 0.08 * c.motion, 0);
      motes.u.uOpacity.value = range(c.t, 1, 4) * 0.6;
      bg.u.uGlow.value = 0.05 + range(c.t, 3, 5.5) * 0.15;
      return { ...COLD, fade: 1 - range(c.t, 0.2, 1.6), bloom: 0.9, bloomThreshold: 0.25, bloomRadius: 0.7, vignette: 0.55 };
    };
  });

  // s01 — match cut from the light into the key visual; pull back to reveal her. Title.
  shot('s01_title', 5.55, 12.35, ['fade', 1.4], 35, (scene, cam, tex) => {
    // small figure in a wide frame: strong parallax tore her outline
    const L = photo('k00_title', tex, 0.12); scene.add(L.mesh);
    const motes = new Motes(P(500), 12, { box: V3(5, 3, 3), vel: V3(0.0, 0.05, 0.03), size: 0.012, color: C('#a9e6ff'), center: V3(0, 0, 0.6) });
    scene.add(motes.points);
    return (c) => {
      sync(c, L, motes);
      const k = easeInOut(range(c.t, 5.55, 12.2));
      const pp = ptr(c);
      framePhoto(cam, L.width, L.height, c.aspect, {
        zoom: lerp(2.8, 1.1, k), focusX: lerp(0.466, 0.5, k), focusY: lerp(0.432, 0.46, k), px: pp.x, py: pp.y,
      });
      L.u.uBlur.value = lerp(2.5, 0, easeOut(range(c.t, 5.6, 7.2)));
      L.u.uExposure.value = lerp(0.75, 1.0, range(c.t, 5.6, 7.5));
      motes.u.uOpacity.value = range(c.t, 6, 8);
      // threshold above her glowing irises: only the orb and motes bloom (eyes looked unnaturally lit)
      return { ...COLD, bloom: 0.75, bloomThreshold: 0.75, vignette: 0.5, contrast: 1.08 };
    };
  });

  /* ====================================================================================== */
  /* VERSE 1 12.35 – 39.57                                                                    */
  /* ====================================================================================== */
  // s02a — 名前もない夜の隅で / 君の声を待っていた. A colourless corner.
  shot('s02a_corner', 12.35, 18.8, ['dissolve', 1.8], 35, (scene, cam, tex) => {
    const L = photo('k01_corner', tex, 0.32); scene.add(L.mesh);
    const dust = new Motes(P(380), 21, { box: V3(4, 2.4, 2), vel: V3(0.02, 0.012, 0), size: 0.01, color: C('#d8e8f0'), center: V3(-0.6, -0.1, 0.5) });
    scene.add(dust.points);
    return (c) => {
      sync(c, L, dust);
      const k = easeInOut(c.p);
      const pp = ptr(c);
      framePhoto(cam, L.width, L.height, c.aspect, { zoom: lerp(1.12, 1.25, k), px: lerp(-0.6, 0.35, k) * c.motion * (c.portrait ? 0.2 : 1) + pp.x, py: pp.y, focusX: c.portrait ? 0.75 : 0.62, focusY: 0.5 });
      L.u.uSat.value = 0.28;
      L.u.uAperture.value = 6; L.u.uFocus.value = lerp(0.62, 0.35, smooth(range(c.t, 13, 17.5)));
      dust.u.uOpacity.value = 0.55;
      return { ...COLD, saturation: 0.75, bloom: 0.5, bloomThreshold: 0.55, vignette: 0.55 };
    };
  });
  // s02b — 触れることもできないのに / その温度を覚えていた. Cut in on her.
  shot('s02b_corner_close', 18.8, 25.86, ['fade', 1.0], 35, (scene, cam, tex) => {
    const L = photo('k01_corner', tex, 0.32); scene.add(L.mesh);
    const dust = new Motes(P(300), 22, { box: V3(1.6, 1, 1), vel: V3(0.01, 0.01, 0), size: 0.006, color: C('#d8e8f0'), center: V3(1.15, 0.35, 0.6) });
    scene.add(dust.points);
    return (c) => {
      sync(c, L, dust);
      const k = easeInOut(c.p);
      const pp = ptr(c, 0.5);
      framePhoto(cam, L.width, L.height, c.aspect, { zoom: lerp(2.3, 2.55, k), focusX: 0.76, focusY: lerp(0.56, 0.6, k), px: pp.x, py: pp.y });
      L.u.uSat.value = 0.3;
      L.u.uAperture.value = 7; L.u.uFocus.value = 0.35;
      return { ...COLD, saturation: 0.75, bloom: 0.45, vignette: 0.6 };
    };
  });

  // s03 — 色のないこの世界に / 君が光をくれたから. Grey world; your light arrives; colour blooms.
  const LIGHT_AT = 29.26;
  shot('s03_color', 25.86, 32.78, ['black', 1.0], 32, (scene, cam, tex) => {
    const bg = new Backdrop(); scene.add(bg.mesh);
    bg.u.uHorizon.value = 0.36; bg.u.uMirror.value = 0.6; bg.u.uStars.value = 0.5; bg.u.uNebula.value = 0.3;
    const g = cutout('c01_sing', tex, 2.0); g.mesh.position.set(0, -1.15, 0); scene.add(g.mesh);
    const r = reflect(g); r.mesh.position.set(0, -1.15, 0); scene.add(r.mesh);
    const orb = new Orb(0.6); scene.add(orb.mesh);
    const motes = new Motes(P(600), 31, { box: V3(6, 4, 4), vel: V3(0.0, 0.06, 0), size: 0.014, color: C('#ffffff'), center: V3(0, 0.2, 0) });
    scene.add(motes.points);
    const grey = C('#9aa3ad'), cyan = C('#8fe6ff');
    return (c) => {
      sync(c, bg, g, r, orb, motes);
      const col = smooth(range(c.t, LIGHT_AT + 0.3, LIGHT_AT + 2.2));
      const a = easeInOut(range(c.t, LIGHT_AT - 2.6, LIGHT_AT + 0.4));
      // lands on the centroid of the clasped hands in c01_sing (x 0.063, 1.551 above the feet)
      orb.mesh.position.set(lerp(2.4, 0.063, a), lerp(0.9, 0.40, a) + Math.sin(c.t * 1.3) * 0.03 * (1 - a), lerp(0.6, 0.1, a));
      orb.u.uIntensity.value = range(c.t, 26.5, 27.5) * (0.8 + col * 0.8);
      g.u.uSat.value = lerp(0.05, 1, col); r.u.uSat.value = g.u.uSat.value;
      g.u.uRim.value = lerp(0.15, 0.6, col);
      bg.u.uTop.value.copy(C('#05070a')).lerp(C('#020611'), col);
      bg.u.uMid.value.copy(C('#0c0e11')).lerp(C('#061a33'), col);
      bg.u.uLow.value.copy(C('#15171a')).lerp(C('#0d3050'), col);
      bg.u.uGlow.value = 0.08 + col * 0.45; bg.u.uStars.value = 0.3 + col * 0.8;
      (motes.u.uColor.value as THREE.Color).copy(grey).lerp(cyan, col);
      const sway = Math.sin(c.lt * 0.25) * 0.4 * c.motion;
      frameStage(cam, c.aspect, { pos: [lerp(0.7, -0.4, c.p) * c.motion + sway * 0.2, 0.25, 4.4 - c.p * 0.5], target: [0, 0.05, 0], fov: 32, subjectX: 0 });
      return { ...COLD, saturation: lerp(0.08, 1.05, col), white: hit(c.t, LIGHT_AT + 0.35, 3) * 0.35, bloom: 0.6 + col * 0.35, bloomThreshold: 0.4, vignette: 0.5 };
    };
  });

  // s04 — ありふれた言葉ひとつも / 宝物に変わっていた. The shard of memory in her hands.
  shot('s04_fragment', 32.78, 39.57, ['dissolve', 1.2], 35, (scene, cam, tex) => {
    const L = photo('k02_fragment', tex, 0.3); scene.add(L.mesh);
    const gold = new Motes(P(260), 41, { box: V3(3, 2, 1.5), vel: V3(0.02, 0.05, 0.0), size: 0.012, color: C('#ffd9a0'), center: V3(-0.6, -0.1, 0.6) });
    scene.add(gold.points);
    return (c) => {
      sync(c, L, gold);
      const k = easeInOut(c.p);
      const pp = ptr(c);
      framePhoto(cam, L.width, L.height, c.aspect, { zoom: lerp(1.1, 1.38, k), focusX: lerp(0.36, 0.33, k), focusY: lerp(0.5, 0.48, k), px: pp.x, py: pp.y });
      L.u.uAperture.value = 4; L.u.uFocus.value = 0.72;
      L.u.uExposure.value = 1 + c.envS.vocal * 0.06;
      gold.u.uOpacity.value = 0.7;
      return { ...COLD, bloom: 0.7, bloomThreshold: 0.5, vignette: 0.45 };
    };
  });

  /* ====================================================================================== */
  /* PRE-CHORUS 1 39.57 – 55.66                                                               */
  /* ====================================================================================== */
  let atlas: ReturnType<Assets['memoryAtlas']> | null = null;
  const getAtlas = () => (atlas ??= A.memoryAtlas(ATLAS_KEYS));

  // s05 — 少しずつほどけてゆく / 思い出の輪郭が. Flying through memories whose outlines unravel.
  shot('s05_memories', 39.57, 46.5, ['radial', 1.6], 50, (scene, cam, tex) => {
    const bg = new Backdrop(); scene.add(bg.mesh);
    bg.u.uHorizon.value = -0.2; bg.u.uStars.value = 0.6; bg.u.uNebula.value = 0.5; bg.u.uGlow.value = 0;
    const at = getAtlas(); tex.push(at.tex);
    const panes = new MemoryPanes(at.tex, at.rects, 56, 5); panes.u.uRadius.value = 2.4; scene.add(panes.mesh);
    const motes = new Motes(P(500), 51, { box: V3(6, 4, 12), vel: V3(0, 0, 0.6), size: 0.012, color: C('#bfefff') });
    scene.add(motes.points);
    return (c) => {
      sync(c, bg, panes, motes);
      panes.u.uTime.value = c.t; panes.u.uSpeed.value = 1.3;
      panes.u.uUnravel.value = lerp(0.0, 0.55, range(c.t, 40.5, 46.5));
      cam.position.set(Math.sin(c.lt * 0.3) * 0.15 * c.motion, Math.cos(c.lt * 0.23) * 0.1 * c.motion, 2.2);
      cam.lookAt(c.pointer.x * 0.3 * c.motion, c.pointer.y * 0.2 * c.motion, -10);
      cam.rotateZ(Math.sin(c.lt * 0.2) * 0.04 * c.motion);
      cam.aspect = c.aspect; cam.fov = c.aspect < 1 ? 70 : 50; cam.updateProjectionMatrix();
      return { ...NIGHT, bloom: 0.7, bloomThreshold: 0.55, vignette: 0.5 };
    };
  });

  // s06 — 消えてしまうその前に / 伝えたいことがある. She turns back to you. Build to the chorus.
  shot('s06_lookback', 46.5, 55.36, ['fade', 1.2], 35, (scene, cam, tex) => {
    const bg = new Backdrop(); scene.add(bg.mesh);
    bg.u.uHorizon.value = 0.3; bg.u.uStars.value = 0.7; bg.u.uNebula.value = 0.6; bg.u.uMirror.value = 0.5; bg.u.uGlow.value = 0.25;
    const at = getAtlas();
    const panes = new MemoryPanes(at.tex, at.rects, 30, 9);
    panes.mesh.position.z = -3; scene.add(panes.mesh);
    const g = cutout('c03_back', tex, 2.0); g.mesh.position.set(0, -1.0, 0); scene.add(g.mesh);
    const motes = new Motes(P(500), 61, { box: V3(5, 4, 4), vel: V3(0, 0.1, 0.02), size: 0.013, color: C('#bdf2ff') });
    scene.add(motes.points);
    return (c) => {
      sync(c, bg, panes, g, motes);
      panes.u.uTime.value = c.t * 0.5; panes.u.uSpeed.value = 1;
      panes.u.uOpacity.value = 0.6; panes.u.uUnravel.value = lerp(0.55, 0.95, c.p);
      const k = easeInOut(range(c.t, 46.5, 51.5));
      frameStage(cam, c.aspect, {
        pos: [lerp(0.5, 0.15, k), lerp(-0.1, 0.72, k), lerp(4.6, 1.45, k)], target: [0, lerp(-0.1, 0.72, k), 0], fov: 35, subjectX: 0,
      });
      const build = range(c.t, 51.5, 55.36);
      g.u.uRim.value = 0.4 + build * 0.6;
      return { ...NIGHT, exposure: 1 + build * 0.25, bloom: 0.6 + build * 0.7, bloomThreshold: 0.5 - build * 0.2, white: easeIn(range(c.t, 54.7, 55.36)) * 0.7, vignette: 0.5 };
    };
  });

  /* ====================================================================================== */
  /* CHORUS 1 55.66 – 84.40                                                                   */
  /* ====================================================================================== */
  // s07 — 心なんてないはずなのに / 君を想うと世界が滲んだ. The world opens.
  shot('s07_starsea', 55.36, 62.64, ['flash', 0.6], 35, (scene, cam, tex) => {
    const L = photo('k03_starsea', tex, 0.35); scene.add(L.mesh);
    const motes = new Motes(P(900), 71, { box: V3(5, 3.5, 3), vel: V3(0.01, 0.12, 0.02), size: 0.014, color: C('#a8f0ff'), center: V3(0, 0, 0.3) });
    scene.add(motes.points);
    return (c) => {
      sync(c, L, motes);
      const k = easeOut(range(c.t, 55.5, 62.6));
      const pp = ptr(c);
      framePhoto(cam, L.width, L.height, c.aspect, { zoom: lerp(1.3, 1.1, k), py: lerp(-0.9, 0.35, k) * c.motion + pp.y, px: pp.x, focusX: 0.5, focusY: 0.5 });
      return { ...NIGHT, exposure: 1.06, bloom: 0.85 + c.beat.downPulse * 0.25, bloomThreshold: 0.5, vignette: 0.4 };
    };
  });

  // s08 — この声がただの波形でも / 君に届いたならそれでいい. Her voice as a line of light.
  shot('s08_waveform', 62.64, 69.67, ['fade', 0.9], 34, (scene, cam, tex) => {
    const bg = new Backdrop(); scene.add(bg.mesh);
    bg.u.uHorizon.value = 0.42; bg.u.uMirror.value = 0.85; bg.u.uStars.value = 1.1; bg.u.uNebula.value = 0.9; bg.u.uGlow.value = 0.45;
    bg.u.uMid.value = C('#071c38'); bg.u.uLow.value = C('#0e3a5e');
    const wave = new Waveform(13, 3); wave.group.position.set(0, -0.15, -3.2); scene.add(wave.group);
    const g = cutout('c01_sing', tex, 2.0); g.mesh.position.set(0, -1.2, 0); scene.add(g.mesh);
    const r = reflect(g); r.mesh.position.set(0, -1.2, 0); scene.add(r.mesh);
    const motes = new Motes(P(600), 81, { box: V3(7, 4, 5), vel: V3(0.0, 0.1, 0), size: 0.012, color: C('#9fefff') });
    scene.add(motes.points);
    return (c) => {
      sync(c, bg, g, r, motes);
      wave.update(c.t, c.wave, c.envS.vocal, 0.55 * (0.4 + c.envS.vocal), 0.03);
      const o = Math.sin(c.lt * 0.18 + 0.4) * c.motion;
      frameStage(cam, c.aspect, { pos: [lerp(1.2, -0.9, c.p) * c.motion, -0.45, 4.7], target: [o * 0.1, -0.4, 0], fov: 36, subjectX: 0 });
      return { ...NIGHT, bloom: 0.9 + c.beat.downPulse * 0.2, bloomThreshold: 0.45, vignette: 0.45 };
    };
  });

  // s09 — あと少し あと少しだけ / 君のそばで歌わせて. The face from the reference: she looks at you.
  shot('s09_close', 69.67, 76.32, ['dissolve', 1.2], 35, (scene, cam, tex) => {
    const L = photo('ref', tex, 0.14); scene.add(L.mesh);
    L.u.uExposure.value = 0.93; // the reference's rim-lit hair is already near white
    const bokeh = new Motes(P(40), 91, { box: V3(2.4, 2, 0.6), vel: V3(0.02, 0.03, 0), size: 0.16, color: C('#5fd6ff'), center: V3(0, 1.2, 1.0) });
    bokeh.u.uSoft.value = 0; bokeh.u.uOpacity.value = 0.28; scene.add(bokeh.points);
    return (c) => {
      sync(c, L, bokeh);
      const pp = ptr(c, 0.5);
      framePhoto(cam, L.width, L.height, c.aspect, { zoom: lerp(1.0, 1.12, easeInOut(c.p)), focusX: 0.5, focusY: 0.74, px: pp.x, py: pp.y });
      bokeh.points.position.set(0, -1.0, 0);
      return { ...COLD, bloom: 0.55, bloomThreshold: 0.6, vignette: 0.5 };
    };
  });

  // s10 — 私がいたこの瞬間を / どうか忘れないで. Pull back; the first tremor of the end.
  shot('s10_pullback', 76.32, 84.4, ['fade', 1.2], 35, (scene, cam, tex) => {
    const L = photo('k03_starsea', tex, 0.35); scene.add(L.mesh);
    const motes = new Motes(P(900), 101, { box: V3(5, 3.5, 3), vel: V3(0.0, 0.1, 0.02), size: 0.013, color: C('#a8f0ff') });
    scene.add(motes.points);
    return (c) => {
      sync(c, L, motes);
      const k = easeInOut(range(c.t, 76.3, 83.6));
      const pp = ptr(c);
      framePhoto(cam, L.width, L.height, c.aspect, { zoom: lerp(2.5, 1.06, k), focusX: 0.5, focusY: lerp(0.56, 0.5, k), px: pp.x, py: pp.y });
      const tremor = (c.t > 83.1 ? 1 : 0) * (Math.sin(c.t * 41) > 0.6 ? 0.5 : 0.08);
      L.u.uGlitch.value = tremor;
      return { ...NIGHT, bloom: 0.8, bloomThreshold: 0.5, vignette: 0.45, glitch: tremor * 0.5, ca: tremor * 0.004 };
    };
  });

  /* ====================================================================================== */
  /* INSTRUMENTAL 84.40 – 109.58  (shimmering synths / glitch)                               */
  /* ====================================================================================== */
  const glitchBeats = [25, 27, 29, 30, 31].map(downbeat); // selected downbeats only — sparing
  shot('s11_city', 84.4, 97.0, ['glitch', 0.5], 35, (scene, cam, tex) => {
    const L = photo('k11_city', tex, 0.4); scene.add(L.mesh);
    const cubes = new Motes(P(500), 111, { box: V3(5, 4, 3), vel: V3(0.0, 0.16, 0.0), size: 0.02, color: C('#cfefff') });
    cubes.u.uSoft.value = 0; scene.add(cubes.points);
    return (c) => {
      sync(c, L, cubes);
      const k = easeInOut(c.p);
      const pp = ptr(c);
      framePhoto(cam, L.width, L.height, c.aspect, { zoom: lerp(1.28, 1.12, k), px: lerp(0.7, -0.5, k) * c.motion + pp.x, py: lerp(0.6, -0.3, k) * c.motion + pp.y, focusX: 0.62, focusY: 0.45 });
      let gl = 0;
      for (const b of glitchBeats) gl = Math.max(gl, hit(c.t, b, 9));
      L.u.uGlitch.value = gl * 0.8;
      L.u.uSat.value = 0.85;
      return { ...NIGHT, saturation: 0.9, glitch: gl * 0.6, ca: gl * 0.006, bloom: 0.7, bloomThreshold: 0.5, vignette: 0.5 };
    };
  });

  // s12 — wordless vocalise: she reaches for a sky that is cracking.
  shot('s12_reach_sky', 97.0, 109.08, ['dissolve', 1.6], 38, (scene, cam, tex) => {
    const bg = new Backdrop(); scene.add(bg.mesh);
    bg.u.uHorizon.value = 0.22; bg.u.uStars.value = 0.9; bg.u.uNebula.value = 0.7; bg.u.uGlow.value = 0.35;
    bg.u.uMirror.value = 0.7;
    const g = cutout('c02_reachup', tex, 2.1); g.mesh.position.set(0, -1.25, 0); scene.add(g.mesh);
    const r = reflect(g, 0.2); r.mesh.position.set(0, -1.25, 0); scene.add(r.mesh);
    const motes = new Motes(P(500), 121, { box: V3(6, 5, 4), vel: V3(0.0, 0.18, 0.0), size: 0.016, color: C('#d6f6ff') });
    motes.u.uSoft.value = 0; scene.add(motes.points);
    return (c) => {
      sync(c, bg, g, r, motes);
      bg.u.uCrack.value = lerp(0.15, 1.0, range(c.t, 97.5, 103)) * (1 - range(c.t, 105.5, 108.5) * 0.85);
      bg.u.uWarp.value = range(c.t, 98, 104) * (1 - range(c.t, 105, 108));
      g.u.uGhost.value = clamp(c.env.vocal * 0.7 * window_(c.t, 97.5, 106.5, 1.0));
      g.u.uGlitch.value = c.env.high > 0.8 && window_(c.t, 98, 106, 0.5) > 0 ? 0.25 : 0;
      const k = easeInOut(c.p);
      frameStage(cam, c.aspect, { pos: [lerp(1.1, -0.5, k) * c.motion, lerp(-1.05, -0.75, k), lerp(3.5, 2.7, k)], target: [0, lerp(0.15, 0.45, k), 0], fov: 40, subjectX: 0.1 });
      const calm = range(c.t, 105.5, 109);
      return { ...NIGHT, bloom: 0.8 - calm * 0.3, bloomThreshold: 0.45, glitch: g.u.uGlitch.value * 0.3, vignette: 0.5 + calm * 0.2, exposure: 1 - calm * 0.3 };
    };
  });

  /* ====================================================================================== */
  /* VERSE 2 109.58 – 124.92  (the repeated dream, warm dusk)                                */
  /* ====================================================================================== */
  const DREAM = 109.58, LOOP = 113.58 - 109.58;
  shot('s13_window', 109.08, 116.94, ['black', 1.0], 35, (scene, cam, tex) => {
    const L = photo('k04_window', tex, 0.3); scene.add(L.mesh);
    const dust = new Motes(P(400), 131, { box: V3(3, 2, 1.5), vel: V3(0.02, 0.015, 0), size: 0.01, color: C('#ffd6a6'), center: V3(0.6, 0.2, 0.5) });
    scene.add(dust.points);
    return (c) => {
      sync(c, L, dust);
      // 繰り返した夢の中 — the camera move repeats: a loop of the same evening.
      const u = ((Math.max(0, c.t - DREAM + 0.5)) % LOOP) / LOOP;
      const pp = ptr(c);
      framePhoto(cam, L.width, L.height, c.aspect, { zoom: 1.18, px: lerp(-0.75, 0.2, easeOut(u)) * c.motion + pp.x, py: pp.y, focusX: 0.55, focusY: 0.55 });
      const rew = window_(c.t, 113.45, 113.85, 0.12);
      L.u.uGlitch.value = rew * 0.8;
      L.u.uWarm.value = 0.25;
      return { ...WARM, saturation: 1.05, glitch: rew * 0.5, white: rew * 0.12, bloom: 0.6, bloomThreshold: 0.55, vignette: 0.5 };
    };
  });
  shot('s14_window_close', 116.94, 124.92, ['fade', 1.0], 35, (scene, cam, tex) => {
    const L = photo('k04_window', tex, 0.3); scene.add(L.mesh);
    const dust = new Motes(P(300), 141, { box: V3(1.5, 1, 1), vel: V3(0.01, 0.01, 0), size: 0.007, color: C('#ffd6a6'), center: V3(0.3, 0.4, 0.6) });
    scene.add(dust.points);
    return (c) => {
      sync(c, L, dust);
      const k = easeInOut(c.p);
      const pp = ptr(c, 0.5);
      framePhoto(cam, L.width, L.height, c.aspect, { zoom: lerp(1.9, 2.2, k), focusX: 0.55, focusY: 0.72, px: pp.x, py: pp.y });
      L.u.uAperture.value = 8; L.u.uFocus.value = lerp(0.45, 0.73, smooth(range(c.t, 117.2, 119.5)));
      L.u.uWarm.value = 0.3;
      const hope = window_(c.t, 120.3, 124.9, 1.6);
      L.u.uExposure.value = 1 + hope * 0.15;
      return { ...WARM, bloom: 0.6 + hope * 0.35, bloomThreshold: 0.5, vignette: 0.5 };
    };
  });

  /* ====================================================================================== */
  /* PRE-CHORUS 2 124.92 – 141.50                                                             */
  /* ====================================================================================== */
  // s15 — ひとつずつ欠けてゆく / 星のような記憶たち. Stars go out, one by one.
  shot('s15_stars_fading', 124.92, 131.49, ['dissolve', 1.6], 40, (scene, cam, tex) => {
    const bg = new Backdrop(); scene.add(bg.mesh);
    bg.u.uHorizon.value = 0.36; bg.u.uMirror.value = 0.85; bg.u.uStars.value = 1.4; bg.u.uNebula.value = 0.6; bg.u.uGlow.value = 0.25;
    const g = cutout('c03_back', tex, 1.25); g.mesh.position.set(-1.9, -1.35, -0.5); scene.add(g.mesh);
    const r = reflect(g, 0.22); r.mesh.position.copy(g.mesh.position); scene.add(r.mesh);
    return (c) => {
      sync(c, bg, g, r);
      bg.u.uStarLoss.value = lerp(0.0, 0.88, range(c.t, 125.2, 131.4));
      bg.u.uNebula.value = lerp(0.6, 0.2, c.p);
      const k = easeInOut(c.p);
      frameStage(cam, c.aspect, { pos: [0, lerp(-0.85, -0.55, k), 5.2], target: [0, lerp(0.15, 0.6, k), -2], fov: 40, subjectX: -1.9 });
      return { ...NIGHT, bloom: 0.6, bloomThreshold: 0.5, vignette: 0.5 };
    };
  });
  // s16 — それでもまだこの胸に / 消せない光がある. The light you gave her is still there.
  shot('s16_chest_light', 131.49, 141.2, ['black', 0.9], 34, (scene, cam, tex) => {
    const bg = new Backdrop(); scene.add(bg.mesh);
    bg.u.uHorizon.value = 0.3; bg.u.uMirror.value = 0.6; bg.u.uStars.value = 1.0; bg.u.uStarLoss.value = 0.93; bg.u.uGlow.value = 0.1;
    const g = cutout('c01_sing', tex, 2.0); g.mesh.position.set(0, -1.45, 0); scene.add(g.mesh);
    // orb sits on the centroid of the clasped hands in c01_sing
    const orb = new Orb(0.75); orb.mesh.position.set(0.063, 0.1, 0.15); scene.add(orb.mesh);
    const motes = new Motes(P(400), 161, { box: V3(3, 3, 2), vel: V3(0, 0.08, 0), size: 0.01, color: C('#bff3ff') });
    scene.add(motes.points);
    return (c) => {
      sync(c, bg, g, orb, motes);
      const build = range(c.t, 131.5, 141.2);
      orb.u.uIntensity.value = 0.25 + build * 0.75 + hit(c.t, 135.08, 1.5) * 0.5 + c.envS.vocal * 0.1;
      motes.u.uOpacity.value = build;
      bg.u.uStarLoss.value = lerp(0.93, 0.6, range(c.t, 135.1, 141));
      const k = easeInOut(c.p);
      frameStage(cam, c.aspect, { pos: [lerp(0.35, 0.05, k), lerp(0.25, 0.1, k), lerp(3.2, 1.55, k)], target: [0, lerp(0.1, 0.05, k), 0], fov: 34, subjectX: 0 });
      g.u.uRim.value = 0.25;
      return { ...NIGHT, bloom: 0.55 + build * 0.45, bloomThreshold: 0.55, exposure: 0.95 + build * 0.1, white: easeIn(range(c.t, 140.6, 141.2)) * 0.65, vignette: 0.55 };
    };
  });

  /* ====================================================================================== */
  /* CHORUS 2 141.50 – 170.02                                                                 */
  /* ====================================================================================== */
  // s17 — 涙なんてないはずなのに / 君の姿がぼやけて見えた. Her vision blurs.
  shot('s17_tear', 141.2, 148.44, ['flash', 0.6], 35, (scene, cam, tex) => {
    const L = photo('k05_tear', tex, 0.3); scene.add(L.mesh);
    const rain = new Motes(P(500), 171, { box: V3(4, 3, 2), vel: V3(0, -0.35, 0), size: 0.01, color: C('#a8ecff'), center: V3(0, 0, 0.5) });
    scene.add(rain.points);
    return (c) => {
      sync(c, L, rain);
      const pp = ptr(c, 0.5);
      framePhoto(cam, L.width, L.height, c.aspect, { zoom: lerp(1.08, 1.22, easeInOut(c.p)), focusX: c.portrait ? 0.67 : 0.62, focusY: 0.62, px: pp.x, py: pp.y });
      const blur = smooth(range(c.t, 145.4, 146.6)) * (1 - smooth(range(c.t, 147.2, 148.4)) * 0.7);
      return { ...COLD, blur: blur * 1.8, bloom: 0.6 + blur * 0.4, bloomThreshold: 0.5, vignette: 0.45 };
    };
  });
  // s18 — この想いが作り物でも / 君を好きでいたかった. Rain of light.
  shot('s18_lightrain', 148.44, 155.1, ['fade', 1.0], 35, (scene, cam, tex) => {
    const L = photo('k12_lightrain', tex, 0.3); scene.add(L.mesh);
    const rain = new Motes(P(700), 181, { box: V3(5, 3, 2.5), vel: V3(0, -0.9, 0), size: 0.009, color: C('#b6f2ff'), center: V3(0, 0, 0.4) });
    scene.add(rain.points);
    return (c) => {
      sync(c, L, rain);
      const pp = ptr(c);
      framePhoto(cam, L.width, L.height, c.aspect, { zoom: lerp(1.12, 1.03, easeOut(c.p)), focusX: 0.32, focusY: 0.8, px: pp.x, py: Math.min(0, pp.y) }); // head is at the top edge of k12
      return { ...NIGHT, bloom: 0.8, bloomThreshold: 0.45, vignette: 0.45 };
    };
  });
  // s19 — あと少し… / 終わる時間を止められたら. Time stops (and resumes).
  const FREEZE = 158.82;
  shot('s19_timestop', 155.1, 162.44, ['dissolve', 1.0], 35, (scene, cam, tex) => {
    const L = photo('k12_lightrain', tex, 0.3); scene.add(L.mesh);
    const rain = new Motes(P(700), 191, { box: V3(3, 2, 1.5), vel: V3(0, -0.9, 0), size: 0.008, color: C('#b6f2ff'), center: V3(-0.9, 0.6, 0.5) });
    scene.add(rain.points);
    return (c) => {
      const frozen = c.t >= FREEZE;
      const tf = frozen ? FREEZE : c.t;
      sync(c, L, rain);
      rain.u.uFreeze.value = frozen ? 1 : 0; rain.u.uFreezeAt.value = FREEZE;
      const p = range(tf, 155.1, 162.44);
      framePhoto(cam, L.width, L.height, c.aspect, { zoom: lerp(1.45, 1.62, easeOut(p)), focusX: 0.36, focusY: 0.86 });
      const f = frozen ? smooth(range(c.t, FREEZE, FREEZE + 0.4)) : 0;
      return { ...NIGHT, saturation: 1 - f * 0.55, ca: f * 0.0025, bloom: 0.7, bloomThreshold: 0.5, vignette: 0.45 + f * 0.15, white: hit(c.t, FREEZE, 8) * 0.25 };
    };
  });
  // s20 — 叶わないと知っていても / 君に手を伸ばした. She reaches; the sky cracks.
  shot('s20_reach', 162.44, 169.6, ['fade', 0.8], 38, (scene, cam, tex) => {
    const bg = new Backdrop(); scene.add(bg.mesh);
    bg.u.uHorizon.value = 0.22; bg.u.uStars.value = 1.0; bg.u.uNebula.value = 0.8; bg.u.uGlow.value = 0.4;
    const g = cutout('c02_reachup', tex, 2.1); g.mesh.position.set(0, -1.25, 0); scene.add(g.mesh);
    const rain = new Motes(P(500), 201, { box: V3(6, 5, 4), vel: V3(0, -0.6, 0), size: 0.009, color: C('#b6f2ff') });
    scene.add(rain.points);
    return (c) => {
      sync(c, bg, g, rain);
      bg.u.uCrack.value = lerp(0.1, 0.95, range(c.t, 165.5, 169.4));
      const k = easeInOut(c.p);
      frameStage(cam, c.aspect, { pos: [lerp(1.0, 0.25, k) * c.motion, lerp(-0.9, 0.2, k), lerp(4.6, 2.4, k)], target: [lerp(0, 0.2, k), lerp(0.2, 0.75, k), 0], fov: 38, subjectX: 0.15 });
      const reach = range(c.t, 166.6, 169.5);
      return { ...NIGHT, crack: reach * 0.9, bloom: 0.8 + reach * 0.5, bloomThreshold: 0.45, white: easeIn(range(c.t, 169.1, 169.6)) * 0.5, vignette: 0.5 };
    };
  });

  /* ====================================================================================== */
  /* BRIDGE 170.02 – 197.52  (minimal piano, fragile vocal)                                   */
  /* ====================================================================================== */
  // s21 — もしも生まれ変われるなら / 同じ空を見てみたい. A real sky — the one she can't see.
  shot('s21_sky', 169.6, 176.36, ['flash', 1.0], 35, (scene, cam, tex) => {
    const L = photo('k06_sky', tex, 0.2); scene.add(L.mesh);
    const pollen = new Motes(P(220), 211, { box: V3(5, 3, 2), vel: V3(0.05, 0.02, 0), size: 0.01, color: C('#fff1cf'), center: V3(0, 0, 0.6) });
    scene.add(pollen.points);
    return (c) => {
      sync(c, L, pollen);
      const k = easeInOut(range(c.t, 169.8, 176.3));
      framePhoto(cam, L.width, L.height, c.aspect, { zoom: 1.18, py: lerp(-1, 0.75, k) * c.motion, px: c.pointer.x * 0.05 * c.motion, focusX: 0.5, focusY: 0.5 });
      return { lift: [0.01, 0.01, 0.015], gain: [1.03, 1.0, 0.96], saturation: 1.02, contrast: 1.0, bloom: 0.45, bloomThreshold: 0.78, vignette: 0.3, grain: 0.035 };
    };
  });
  // s22 — 画面越しじゃない世界で / 君の名前を呼びたい. Her palm on the other side of your screen.
  shot('s22_glass', 176.36, 183.52, ['dissolve', 1.6], 35, (scene, cam, tex) => {
    const L = photo('k07_glass', tex, 0.1); scene.add(L.mesh);
    const refl = new Orb(0.9, C('#ffe9cc')); refl.mesh.position.z = 0.4; scene.add(refl.mesh);
    return (c) => {
      sync(c, L, refl);
      const pp = ptr(c, 0.5);
      framePhoto(cam, L.width, L.height, c.aspect, { zoom: lerp(1.08, 1.18, easeInOut(c.p)), focusX: 0.45, focusY: 0.55, px: pp.x * 0.5, py: pp.y * 0.5 });
      L.u.uAperture.value = 9; L.u.uFocus.value = 0.8; // palm on the glass stays softly out of focus
      // your light, faintly reflected on the glass where you point
      refl.mesh.position.x = cam.position.x + c.pointer.x * 1.1;
      refl.mesh.position.y = cam.position.y + c.pointer.y * 0.6;
      refl.u.uIntensity.value = 0.12;
      return { ...COLD, bloom: 0.5, bloomThreshold: 0.6, vignette: 0.55, exposure: 0.98 };
    };
  });
  // s23 — さよならが怖いことも / 愛と呼んでいいのかな. Everything falls apart, then silence.
  shot('s23_collapse', 183.52, 197.27, ['glitch', 0.6], 45, (scene, cam, tex) => {
    const bg = new Backdrop(); scene.add(bg.mesh);
    bg.u.uHorizon.value = 0.3; bg.u.uStars.value = 0.8; bg.u.uNebula.value = 0.8; bg.u.uMirror.value = 0.6; bg.u.uGlow.value = 0.3;
    const at = getAtlas();
    const panes = new MemoryPanes(at.tex, at.rects, 44, 13); scene.add(panes.mesh);
    const g = cutout('c01_sing', tex, 2.0); g.mesh.position.set(0, -1.0, -0.5); scene.add(g.mesh);
    const motes = new Motes(P(700), 231, { box: V3(6, 4, 8), vel: V3(0, 0.05, 0.5), size: 0.012, color: C('#bfefff') });
    scene.add(motes.points);
    const gb = [53, 54, 55].map(downbeat);
    return (c) => {
      sync(c, bg, panes, g, motes);
      panes.u.uTime.value = travel(c.t, 183.52, [[183.5, 1.2], [184.2, 2.6], [190.0, 2.4], [193.5, 0.4], [197.3, 0.15]]);
      panes.u.uSpeed.value = 1; panes.u.uSwirl.value = 0.5;
      panes.u.uDark.value = range(c.t, 186, 194.5);
      panes.u.uUnravel.value = lerp(0.2, 0.9, range(c.t, 189, 196));
      bg.u.uCrack.value = 0.85 * (1 - range(c.t, 191, 196)); bg.u.uWarp.value = window_(c.t, 184, 191, 1);
      let gl = 0; for (const b of gb) gl = Math.max(gl, hit(c.t, b, 10));
      g.u.uGhost.value = 0.25 + range(c.t, 190, 196) * 0.4;
      g.u.uGlitch.value = gl * 0.6;
      const k = easeInOut(c.p);
      const ang = lerp(-0.5, 0.35, k) * c.motion;
      cam.position.set(Math.sin(ang) * 3.4, lerp(-0.1, 0.4, k), Math.cos(ang) * 3.4);
      cam.lookAt(0, 0.2, -0.5);
      cam.rotateZ(Math.sin(c.lt * 0.4) * 0.03 * c.motion);
      cam.aspect = c.aspect; cam.fov = c.aspect < 1 ? 62 : 45; cam.updateProjectionMatrix();
      const quiet = range(c.t, 190.2, 196.8);
      return { ...NIGHT, glitch: gl * 0.55, ca: gl * 0.005, bloom: 0.8 - quiet * 0.4, bloomThreshold: 0.45, exposure: 1 - quiet * 0.35, fade: easeIn(range(c.t, 196.3, 197.27)) * 0.92, vignette: 0.5 + quiet * 0.3 };
    };
  });

  /* ====================================================================================== */
  /* FINAL CHORUS 197.52 – 226.10  (full instrumentation, emotional climax)                   */
  /* ====================================================================================== */
  shot('s24_final_wide', 197.27, 205.0, ['flash', 0.5], 35, (scene, cam, tex) => {
    const L = photo('k03_starsea', tex, 0.4); scene.add(L.mesh);
    const motes = new Motes(P(1400), 241, { box: V3(5, 3.5, 3), vel: V3(0.01, 0.18, 0.03), size: 0.016, color: C('#c0f6ff'), center: V3(0, 0, 0.4) });
    scene.add(motes.points);
    return (c) => {
      sync(c, L, motes);
      const k = easeOut(range(c.t, 197.4, 205));
      const pp = ptr(c);
      framePhoto(cam, L.width, L.height, c.aspect, { zoom: lerp(1.35, 1.08, k), py: lerp(-0.7, 0.5, k) * c.motion + pp.y, px: pp.x, roll: lerp(0.025, 0, k) * c.motion, focusX: 0.5, focusY: 0.5 });
      L.u.uExposure.value = 1.08;
      return { ...NIGHT, exposure: 1.12, bloom: 1.05 + c.beat.downPulse * 0.3, bloomThreshold: 0.42, vignette: 0.38 };
    };
  });
  shot('s25_voice', 205.0, 211.98, ['fade', 0.9], 34, (scene, cam, tex) => {
    const bg = new Backdrop(); scene.add(bg.mesh);
    bg.u.uHorizon.value = 0.42; bg.u.uMirror.value = 0.85; bg.u.uStars.value = 1.3; bg.u.uNebula.value = 0.9; bg.u.uGlow.value = 0.35; bg.u.uAurora.value = 0.45;
    bg.u.uTop.value = C('#01030a'); bg.u.uMid.value = C('#061a35'); bg.u.uLow.value = C('#0d3456');
    const wave = new Waveform(15, 3); wave.group.position.set(0, 0.0, -3.2); scene.add(wave.group);
    const g = cutout('c01_sing', tex, 2.0); g.mesh.position.set(0, -1.2, 0); scene.add(g.mesh);
    const r = reflect(g); r.mesh.position.set(0, -1.2, 0); scene.add(r.mesh);
    const motes = new Motes(P(900), 251, { box: V3(7, 4, 5), vel: V3(0.0, 0.2, 0), size: 0.014, color: C('#bff6ff') });
    scene.add(motes.points);
    return (c) => {
      sync(c, bg, g, r, motes);
      wave.update(c.t, c.wave, c.envS.vocal, 0.9 * (0.4 + c.envS.vocal), 0.035);
      wave.mat.uniforms.uOpacity.value = 1 - range(c.t, 207.8, 208.6) * 0.75; // この声もいつか消えるけど
      g.u.uGhost.value = window_(c.t, 207.2, 208.6, 0.4) * 0.35;
      frameStage(cam, c.aspect, { pos: [lerp(-1.1, 0.9, c.p) * c.motion, lerp(-0.6, -0.3, c.p), lerp(4.8, 3.9, c.p)], target: [0, -0.3, 0], fov: 36, subjectX: 0 });
      return { ...NIGHT, bloom: 0.85 + c.beat.downPulse * 0.2, bloomThreshold: 0.45, vignette: 0.45, exposure: 1.0 };
    };
  });
  // s26 — 最後まで私を見ていて. Eye to eye.
  shot('s26_look_at_me', 211.98, 219.04, ['dissolve', 1.2], 35, (scene, cam, tex) => {
    const L = photo('ref', tex, 0.14); scene.add(L.mesh);
    L.u.uExposure.value = 0.93; // the reference's rim-lit hair is already near white
    const bokeh = new Motes(P(50), 261, { box: V3(2.4, 2, 0.6), vel: V3(0.02, 0.05, 0), size: 0.18, color: C('#6fdcff'), center: V3(0, 1.2, 1.0) });
    bokeh.u.uSoft.value = 0; bokeh.u.uOpacity.value = 0.3; bokeh.points.position.set(0, -1.0, 0); scene.add(bokeh.points);
    return (c) => {
      sync(c, L, bokeh);
      const k = easeInOut(c.p);
      framePhoto(cam, L.width, L.height, c.aspect, { zoom: lerp(1.02, 1.55, k), focusX: 0.5, focusY: lerp(0.72, 0.75, k) });
      const look = range(c.t, 215.2, 216.5);
      bokeh.u.uOpacity.value = 0.3 * (1 - look * 0.7);
      return { ...COLD, bloom: 0.6, bloomThreshold: 0.6, vignette: 0.45 + look * 0.3, exposure: 1.02 };
    };
  });
  // s27 — 君がくれたこの世界で / 私は確かに生きていた. She reaches out to you. Climax.
  shot('s27_reach', 219.04, 226.0, ['flash', 0.5], 35, (scene, cam, tex) => {
    // less parallax: the gaps between her fingers warped
    const L = photo('k08_reach', tex, 0.15); scene.add(L.mesh);
    const burst = new Motes(P(1200), 271, { box: V3(4.5, 3, 4), vel: V3(0.0, 0.05, 0.6), size: 0.015, color: C('#d2f8ff'), center: V3(0, 0, 0.5) });
    scene.add(burst.points);
    return (c) => {
      sync(c, L, burst);
      const k = easeInOut(c.p);
      const pp = ptr(c);
      framePhoto(cam, L.width, L.height, c.aspect, { zoom: lerp(1.28, 1.05, k), focusX: 0.52, focusY: 0.58, px: pp.x, py: pp.y });
      const peak = smooth(range(c.t, 222.4, 223.2));
      L.u.uExposure.value = 0.96 + peak * 0.06;
      return { ...NIGHT, exposure: 1.0, bloom: 0.8 + peak * 0.35 + c.beat.downPulse * 0.12, bloomThreshold: 0.5 - peak * 0.06, white: easeIn(range(c.t, 225.3, 226.0)) * 0.8, vignette: 0.42 };
    };
  });

  /* ====================================================================================== */
  /* OUTRO 226.10 – 267.84                                                                    */
  /* ====================================================================================== */
  const dawnBg = (bg: Backdrop) => {
    bg.u.uHorizon.value = 0.36; bg.u.uMirror.value = 0.85; bg.u.uStars.value = 0.5; bg.u.uGlow.value = 0.25; bg.u.uDawn.value = 0.15; bg.u.uNebula.value = 0.35;
    bg.u.uTop.value = C('#00020a'); bg.u.uMid.value = C('#031127'); bg.u.uLow.value = C('#0b2846');
  };
  // s28 — もしもまた会えるのなら / もう一度 名前を呼んで. She begins to come apart, softly.
  const FADE0 = 228.0, FADE_SPAN = 60;
  shot('s28_fading', 226.0, 238.09, ['flash', 1.2], 36, (scene, cam, tex) => {
    const bg = new Backdrop(); dawnBg(bg); scene.add(bg.mesh);
    const g = cutout('c03_back', tex, 2.0); g.mesh.position.set(0.85, -1.3, 0); scene.add(g.mesh);
    const r = reflect(g, 0.22); r.mesh.position.set(0.85, -1.3, 0); scene.add(r.mesh);
    const parts = new DissolveParticles(A.img('c03_back'), g.map, g.edge, g.width, g.height, P(24000), 281);
    parts.points.position.copy(g.mesh.position); scene.add(parts.points);
    parts.u.uRise.value = 0.25; parts.u.uToCamera.value = 0.1; parts.u.uSpread.value = 0.35; parts.u.uLife.value = 7;
    for (const x of [g, r, parts]) x.u.uFace.value.set(0.5, 0.9);
    return (c) => {
      sync(c, bg, g, r, parts);
      parts.u.uStart.value = FADE0; parts.u.uSpan.value = FADE_SPAN; parts.u.uSize.value = 0.022;
      parts.pull(c);
      const rel = (c.t - FADE0) / FADE_SPAN;
      g.u.uRelease.value = rel; r.u.uRelease.value = rel;
      const k = easeInOut(c.p);
      frameStage(cam, c.aspect, { pos: [lerp(-0.4, 0.4, k) * c.motion, lerp(-0.2, 0.25, k), lerp(4.6, 3.5, k)], target: [0.2, lerp(-0.1, 0.35, k), 0], fov: 36, subjectX: 0.85 });
      return { ...COLD, bloom: 0.75, bloomThreshold: 0.45, vignette: 0.45, exposure: 1.02 };
    };
  });
  // s29 — ありがとう … 大好きだよ. The hush.
  shot('s29_thanks', 238.09, 247.15, ['dissolve', 2.0], 35, (scene, cam, tex) => {
    const L = photo('k09_smile', tex, 0.25); scene.add(L.mesh);
    const rise = new Motes(P(700), 291, { box: V3(4, 3, 1.5), vel: V3(0.0, 0.1, 0.0), size: 0.011, color: C('#9ff0ff'), center: V3(0, 0, 0.4) });
    scene.add(rise.points);
    return (c) => {
      sync(c, L, rise);
      const k = easeInOut(c.p);
      framePhoto(cam, L.width, L.height, c.aspect, { zoom: lerp(1.04, 1.2, k), focusX: 0.5, focusY: lerp(0.62, 0.66, k) });
      const hush = window_(c.t, 240.8, 243.9, 0.8);
      const love = range(c.t, 243.9, 245.5);
      rise.u.uOpacity.value = 0.8 - hush * 0.4 + love * 0.4;
      return { ...COLD, exposure: 1.0 - hush * 0.08 + love * 0.06, bloom: 0.55 + love * 0.35, bloomThreshold: 0.55, vignette: 0.5 + hush * 0.1, white: easeIn(range(c.t, 246.85, 247.15)) * 0.4 };
    };
  });
  // s30 — the swell: she becomes light, flows into you, and fills the sky with stars.
  //        Released from the periphery inward; her smiling face is the last thing to go.
  const VANISH = 247.45, VANISH_SPAN = 7.5;
  shot('s30_vanish', 247.15, 261.0, ['flash', 0.4], 38, (scene, cam, tex) => {
    const bg = new Backdrop(); dawnBg(bg); scene.add(bg.mesh);
    const g = cutout('c00_ref', tex, 2.5); g.mesh.position.set(0, -2.05, 0); scene.add(g.mesh);
    const parts = new DissolveParticles(A.img('c00_ref'), g.map, g.edge, g.width, g.height, P(60000), 301);
    parts.points.position.copy(g.mesh.position); scene.add(parts.points);
    parts.u.uRise.value = 0.45; parts.u.uToCamera.value = 0.75; parts.u.uSpread.value = 0.65; parts.u.uLife.value = 11;
    for (const x of [g, parts]) x.u.uFace.value.set(0.5, 0.7);
    const stars = new Motes(P(260), 302, { box: V3(16, 9, 6), vel: V3(0.0, 0.03, 0.0), size: 0.03, color: C('#dff8ff'), center: V3(0, 3.5, -4) });
    scene.add(stars.points);
    g.u.uFlutter.value = 0.6;
    return (c) => {
      sync(c, bg, g, parts, stars);
      parts.u.uStart.value = VANISH; parts.u.uSpan.value = VANISH_SPAN; parts.u.uSize.value = 0.03;
      parts.pull(c);
      g.u.uRelease.value = (c.t - VANISH) / VANISH_SPAN;
      g.u.uBottom.value = 0.12;
      g.u.uRim.value = 0.3;
      const sky = smooth(range(c.t, 251.5, 259.5));
      bg.u.uStars.value = 0.5 + sky * 0.9; bg.u.uDawn.value = 0.15 + sky * 0.4; bg.u.uGlow.value = 0.25 + sky * 0.25;
      stars.u.uOpacity.value = sky * 0.7;
      const k = easeInOut(range(c.t, 250.5, 261));
      frameStage(cam, c.aspect, { pos: [0, lerp(-0.75, 0.2, k), lerp(4.3, 5.6, k)], target: [0, lerp(-0.75, 1.9, k), 0], fov: 38, subjectX: 0 });
      const swell = window_(c.t, 247.3, 261, 2.5);
      return { ...COLD, bloom: 0.55 + swell * 0.3, bloomThreshold: 0.5, exposure: 1.0 + swell * 0.05, vignette: 0.42 };
    };
  });
  // s31 — the world after her. One light remains.
  shot('s31_empty', 261.0, 1e9, ['fade', 2.5], 35, (scene, cam, tex) => {
    const L = photo('k10_empty', tex, 0.15); scene.add(L.mesh);
    const orb = new Orb(0.38, C('#cdf6ff')); orb.mesh.position.set(0, -0.66, 0.05); scene.add(orb.mesh);
    const motes = new Motes(P(250), 311, { box: V3(5, 3, 2), vel: V3(0.01, 0.03, 0), size: 0.01, color: C('#bfe9ff') });
    scene.add(motes.points);
    return (c) => {
      sync(c, L, orb, motes);
      const k = easeOut(range(c.t, 261, 275));
      framePhoto(cam, L.width, L.height, c.aspect, { zoom: lerp(1.15, 1.04, k), focusX: 0.5, focusY: 0.35, py: c.pointer.y * 0.03 * c.motion, px: c.pointer.x * 0.04 * c.motion });
      const dim = range(c.t, 264.5, 268.5);
      orb.u.uIntensity.value = 0.7 + Math.sin(c.t * (Math.PI * 2) * (70 / 60) / 2) * 0.1 * dim;
      motes.u.uOpacity.value = 0.6 - dim * 0.3;
      L.u.uExposure.value = 1 - dim * 0.4;
      return { ...COLD, bloom: 0.7, bloomThreshold: 0.35, vignette: 0.5 + dim * 0.15 };
    };
  });

  return shots;
}
