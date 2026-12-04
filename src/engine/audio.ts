/**
 * AudioEngine — the single master clock of the piece.
 * Every visual (scene, camera, lyrics, particles) is a pure function of `time()`, which is
 * derived from HTMLAudioElement.currentTime. Between the element's coarse time updates we
 * interpolate with performance.now() and re-anchor on drift, so pause / seek / replay never
 * desynchronise anything.
 */
export class AudioEngine {
  readonly el: HTMLAudioElement;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private gain: GainNode | null = null;
  private wave: Uint8Array<ArrayBuffer> | null = null;
  private anchorTime = 0;
  private anchorPerf = 0;
  private lastRaw = -1;
  private _volume = 0.9;
  private _muted = false;
  onEnded: () => void = () => {};

  constructor() {
    this.el = new Audio();
    this.el.preload = 'auto';
    this.el.crossOrigin = 'anonymous';
    (this.el as any).playsInline = true;
    this.el.addEventListener('ended', () => this.onEnded());
    for (const ev of ['play', 'pause', 'seeked', 'seeking', 'ratechange', 'waiting', 'playing']) {
      this.el.addEventListener(ev, () => this.reanchor());
    }
  }

  get duration() { return Number.isFinite(this.el.duration) ? this.el.duration : 0; }
  get paused() { return this.el.paused; }
  get ended() { return this.el.ended; }

  /** Must be called from a user gesture (autoplay policy). */
  async unlock() {
    if (!this.ctx) {
      try {
        const AC = window.AudioContext || (window as any).webkitAudioContext;
        this.ctx = new AC();
        const src = this.ctx.createMediaElementSource(this.el);
        this.gain = this.ctx.createGain();
        this.analyser = this.ctx.createAnalyser();
        this.analyser.fftSize = 1024;
        this.analyser.smoothingTimeConstant = 0.6;
        src.connect(this.gain).connect(this.analyser).connect(this.ctx.destination);
        this.wave = new Uint8Array(this.analyser.fftSize);
      } catch (e) {
        console.warn('[audio] Web Audio unavailable, falling back to element only', e);
        this.ctx = null;
      }
    }
    if (this.ctx && this.ctx.state !== 'running') await this.ctx.resume().catch(() => {});
    this.applyVolume();
  }

  setSource(url: string) { this.el.src = url; this.el.load(); }

  async play() {
    await this.unlock();
    await this.el.play();
    this.reanchor();
  }
  pause() { this.el.pause(); this.reanchor(); }
  seek(t: number) {
    const d = this.duration || 1e9;
    this.el.currentTime = Math.max(0, Math.min(d - 0.05, t));
    this.reanchor();
  }

  set volume(v: number) { this._volume = Math.max(0, Math.min(1, v)); this.applyVolume(); }
  get volume() { return this._volume; }
  set muted(m: boolean) { this._muted = m; this.applyVolume(); }
  get muted() { return this._muted; }
  private applyVolume() {
    const v = this._muted ? 0 : this._volume;
    if (this.gain) { this.gain.gain.value = v; this.el.volume = 1; } else this.el.volume = v;
  }

  private reanchor() {
    this.anchorTime = this.el.currentTime;
    this.anchorPerf = performance.now();
    this.lastRaw = this.el.currentTime;
  }

  /** Output latency (Bluetooth etc.) so visuals line up with what is heard. */
  private latency() {
    if (!this.ctx) return 0;
    const l = (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0);
    return Math.min(0.3, Math.max(0, l));
  }

  /** Master time in seconds. */
  time(): number {
    const el = this.el;
    if (el.paused || el.seeking || el.readyState < 2) return el.currentTime;
    const raw = el.currentTime;
    const est = this.anchorTime + ((performance.now() - this.anchorPerf) / 1000) * el.playbackRate;
    if (raw !== this.lastRaw) {
      this.lastRaw = raw;
      const drift = raw - est;
      if (Math.abs(drift) > 0.08) this.reanchor();
      else this.anchorTime += drift * 0.15;
    }
    const t = Math.abs(raw - est) > 0.08 ? raw : est;
    return Math.max(0, t - this.latency());
  }

  /** Time-domain samples of what is playing right now (null if unavailable/paused). */
  waveform(): Uint8Array | null {
    if (!this.analyser || !this.wave || this.el.paused) return null;
    this.analyser.getByteTimeDomainData(this.wave);
    return this.wave;
  }
}
