import data from '../data/music.json';

export const MUSIC = data;
export type Lyric = (typeof data.lyrics)[number];

function decode(b64: string) {
  const s = atob(b64); const a = new Float32Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) / 255;
  return a;
}
const E = {
  loudness: decode(data.envelope.loudness), low: decode(data.envelope.low), mid: decode(data.envelope.mid),
  high: decode(data.envelope.high), vocal: decode(data.envelope.vocal),
};
const FPS = data.envelope.fps;
export interface EnvSample { loud: number; low: number; mid: number; high: number; vocal: number; }
function at(a: Float32Array, t: number) {
  const x = Math.max(0, t * FPS); const i = Math.floor(x); const f = x - i;
  const v0 = a[Math.min(i, a.length - 1)] ?? 0, v1 = a[Math.min(i + 1, a.length - 1)] ?? 0;
  return v0 + (v1 - v0) * f;
}
/** Pre-computed audio envelope, sampled at the master time (deterministic, seek-safe). */
export function env(t: number, smooth = 0): EnvSample {
  if (smooth <= 0) return { loud: at(E.loudness, t), low: at(E.low, t), mid: at(E.mid, t), high: at(E.high, t), vocal: at(E.vocal, t) };
  const o = { loud: 0, low: 0, mid: 0, high: 0, vocal: 0 }; const n = 5;
  for (let i = 0; i < n; i++) {
    const tt = t - smooth * (i / (n - 1));
    o.loud += at(E.loudness, tt); o.low += at(E.low, tt); o.mid += at(E.mid, tt); o.high += at(E.high, tt); o.vocal += at(E.vocal, tt);
  }
  for (const k in o) (o as any)[k] /= n;
  return o;
}

export interface BeatInfo { index: number; phase: number; bar: number; barPhase: number; pulse: number; downPulse: number; }
export function beat(t: number): BeatInfo {
  const T = data.beatPeriod;
  const x = (t - data.firstBeat) / T;
  const index = Math.floor(x); const phase = x - index;
  const xb = (t - data.firstDownbeat) / (T * 4);
  const bar = Math.floor(xb); const barPhase = xb - bar;
  return { index, phase, bar, barPhase, pulse: Math.exp(-phase * 5), downPulse: Math.exp(-barPhase * 4 * 3) };
}
export const downbeat = (n: number) => data.firstDownbeat + n * data.beatPeriod * 4;
