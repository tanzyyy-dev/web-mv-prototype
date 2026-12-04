/**
 * Kinetic typography for the lyrics and story captions.
 * One GSAP timeline, always paused and *seeked* to the audio time every frame — GSAP never runs
 * its own clock, so lyrics stay locked to the music through pause / seek / replay.
 */
import gsap from 'gsap';
import { MUSIC, type Lyric } from '../story/music';

type Style = { cls: string; hold?: number; mode?: 'normal' | 'blur' | 'freeze' | 'climax' | 'tiny' | 'scatter' };

/** Per-line art direction (index = line index in MUSIC.lyrics). */
function styleFor(i: number, l: Lyric): Style {
  const s = l.section ?? '';
  const pairEnd = (j: number) => MUSIC.lyrics[j]?.end;
  if (s.startsWith('Verse')) {
    // vertical couplets, like lines of a poem: first line right, second line beside it
    const first = i % 2 === 0;
    const side = s === 'Verse 2' ? 'l' : 'r';
    return { cls: `v ${side}${first ? 1 : 2}`, hold: first ? pairEnd(i + 1) : undefined };
  }
  if (s.startsWith('Pre-Chorus')) return { cls: `h low${i % 2 ? ' alt' : ''}`, mode: i === 11 || i === 27 ? 'normal' : 'normal' };
  if (s.startsWith('Chorus')) {
    if (l.text.startsWith('君の姿がぼやけて')) return { cls: 'h mid alt', mode: 'blur' };
    if (l.text.startsWith('終わる時間を')) return { cls: 'h mid', mode: 'freeze' };
    return { cls: `h mid${i % 2 ? ' alt' : ''}` };
  }
  if (s.startsWith('Bridge')) {
    // the first two bridge lines sit over a bright daytime sky: dark ink instead of light
    const onLight = l.start < 176 ? ' onlight' : '';
    return { cls: `h whisper${i % 2 ? ' alt' : ''}${onLight}` };
  }
  if (s.startsWith('Final')) {
    if (l.text.startsWith('私は確かに')) return { cls: 'h climax', mode: 'climax' };
    return { cls: `h final${i % 2 ? ' alt' : ''}` };
  }
  if (l.text === '大好きだよ') return { cls: 'h tiny', mode: 'scatter' };
  if (l.text === 'ありがとう') return { cls: 'h tiny', mode: 'tiny' };
  return { cls: `h whisper${i % 2 ? ' alt' : ''}` };
}

export interface Caption { start: number; end: number; html: string; cls: string; id?: string; }

export class LyricsView {
  private tl: gsap.core.Timeline;
  private countdown: HTMLElement | null = null;
  constructor(private root: HTMLElement, private capRoot: HTMLElement, captions: Caption[]) {
    this.tl = gsap.timeline({ paused: true });
    MUSIC.lyrics.forEach((l, i) => this.addLine(i, l));
    captions.forEach((c) => this.addCaption(c));
    this.countdown = capRoot.querySelector('.num');
    this.tl.seek(0, false);
  }

  private chars(el: HTMLElement, text: string) {
    const spans: HTMLElement[] = [];
    for (const ch of [...text]) {
      const s = document.createElement('span');
      s.className = 'ch';
      s.textContent = ch === ' ' ? '　' : ch;
      el.appendChild(s); spans.push(s);
    }
    return spans;
  }

  private addLine(i: number, l: Lyric) {
    const st = styleFor(i, l);
    const el = document.createElement('div');
    el.className = `ly ${st.cls}`;
    el.setAttribute('lang', 'ja');
    const ch = this.chars(el, l.text);
    el.style.visibility = 'hidden';
    this.root.appendChild(el);
    const vertical = st.cls.startsWith('v');
    const start = Math.max(0, l.start - 0.12);
    const end = Math.max(st.hold ?? l.end, l.start + 1.2);
    const n = ch.length;
    const inDur = Math.min(1.3, (end - start) * 0.45);
    const stagger = Math.min(0.09, inDur / n);
    const tl = this.tl;
    tl.set(el, { visibility: 'visible' }, start);
    const from = vertical ? { y: '-0.35em' } : { y: '0.35em' };
    switch (st.mode) {
      case 'freeze':
        // 終わる時間を止められたら — appears all at once and does not move at all
        tl.fromTo(ch, { opacity: 0 }, { opacity: 1, duration: 0.05, ease: 'none' }, start + 0.1);
        break;
      case 'climax':
        tl.fromTo(ch, { opacity: 0, scale: 1.6, filter: 'blur(10px)' },
          { opacity: 1, scale: 1, filter: 'blur(0px)', duration: 0.9, stagger: 0.07, ease: 'power3.out' }, start);
        break;
      case 'tiny':
        tl.fromTo(ch, { opacity: 0, filter: 'blur(4px)' }, { opacity: 1, filter: 'blur(0px)', duration: 1.2, stagger: 0.16, ease: 'sine.out' }, start);
        break;
      case 'scatter':
        tl.fromTo(ch, { opacity: 0, filter: 'blur(5px)' }, { opacity: 1, filter: 'blur(0px)', duration: 1.6, stagger: 0.28, ease: 'sine.out' }, start);
        break;
      default:
        tl.fromTo(ch, { opacity: 0, filter: 'blur(6px)', ...from },
          { opacity: 1, filter: 'blur(0px)', x: 0, y: 0, duration: 0.7, stagger, ease: 'power2.out' }, start);
    }
    if (st.mode === 'blur') {
      // 君の姿がぼやけて見えた — the words themselves go out of focus
      tl.to(ch, { filter: 'blur(5px)', opacity: 0.75, duration: 1.4, stagger: 0.04, ease: 'sine.inOut' }, l.start + 1.5);
    }
    if (st.mode === 'scatter') {
      // 大好きだよ — the last words drift up and away with her
      tl.to(ch, { opacity: 0, y: () => -40 - Math.random() * 40, x: () => (Math.random() - 0.5) * 30, filter: 'blur(6px)', duration: 2.2, stagger: 0.12, ease: 'power1.in' }, 247.35);
    } else if (st.mode === 'climax') {
      tl.to(ch, { opacity: 0, filter: 'blur(8px)', scale: 1.15, duration: 0.6, stagger: 0.02, ease: 'power2.in' }, end - 0.1);
    } else {
      tl.to(ch, { opacity: 0, filter: 'blur(4px)', y: vertical ? '0.25em' : '-0.25em', duration: 0.55, stagger: 0.018, ease: 'power1.in' }, end - 0.15);
    }
    tl.set(el, { visibility: 'hidden' }, Math.max(end + 0.6, st.mode === 'scatter' ? 250 : 0));
  }

  private addCaption(c: Caption) {
    const el = document.createElement('div');
    el.className = `cap ${c.cls}`;
    el.innerHTML = c.html;
    if (c.id) el.dataset.cap = c.id;
    el.style.visibility = 'hidden';
    this.capRoot.appendChild(el);
    this.tl.set(el, { visibility: 'visible' }, c.start);
    this.tl.fromTo(el, { opacity: 0, filter: 'blur(8px)' }, { opacity: 1, filter: 'blur(0px)', duration: Math.min(1.6, (c.end - c.start) * 0.3), ease: 'sine.out' }, c.start);
    this.tl.to(el, { opacity: 0, filter: 'blur(6px)', duration: Math.min(1.4, (c.end - c.start) * 0.3), ease: 'sine.in' }, c.end - Math.min(1.4, (c.end - c.start) * 0.3));
    this.tl.set(el, { visibility: 'hidden' }, c.end + 0.01);
  }

  /** Replace a caption's text (plain text; timing and styling stay as built). */
  setCaptionText(id: string, text: string) {
    const el = this.capRoot.querySelector<HTMLElement>(`[data-cap="${id}"]`);
    if (el && el.textContent !== text) el.textContent = text;
  }

  /** Drive the typography from master time. */
  seek(t: number, duration: number) {
    // seek with suppressEvents; only re-render if time moved (pause = no DOM work)
    if (Math.abs(this.tl.time() - t) > 1e-4) this.tl.seek(t, false);
    if (this.countdown) {
      const r = Math.max(0, Math.ceil(duration - t));
      const txt = `${String(Math.floor(r / 60)).padStart(2, '0')}:${String(r % 60).padStart(2, '0')}`;
      if (this.countdown.textContent !== txt) this.countdown.textContent = txt;
    }
  }
  setVisible(v: boolean) { this.root.classList.toggle('off', !v); }
}
