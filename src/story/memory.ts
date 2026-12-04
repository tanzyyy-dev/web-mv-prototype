/**
 * "She almost remembers you": what happened earlier in this tab (sessionStorage only — closing the tab
 * forgets everything, as the ending says). Counts a viewing only when playback starts from the
 * beginning (start / replay / after a session reset); pause and seek never count.
 * Works without storage (private modes, blocked storage): falls back to memory for this page only.
 */
export interface Memory {
  visits: number;     // viewings started in this tab
  finished: number;   // viewings that reached the end
  furthest: number;   // furthest music time reached in the last viewing (s)
  name: string | null; // a name the viewer gave her in the console (see story/console.ts)
  you: string | null;  // the viewer's own name, told to her in the console
}
const KEY = 'kimi-ga-kieru.memory.v1';
const fresh = (): Memory => ({ visits: 0, finished: 0, furthest: 0, name: null, you: null });

function storage(): Storage | null {
  try {
    const s = window.sessionStorage;
    const probe = `${KEY}.probe`;
    s.setItem(probe, '1'); s.removeItem(probe);
    return s;
  } catch { return null; }
}

export class SessionMemory {
  private s = storage();
  private m: Memory = fresh();
  /** state when the page was opened (the title screen speaks from this) */
  readonly atLoad: Memory;
  private lastSave = 0;

  constructor() {
    try {
      const raw = this.s?.getItem(KEY);
      if (raw) {
        const o = JSON.parse(raw);
        this.m = {
          visits: Math.max(0, Math.floor(+o.visits || 0)), finished: Math.max(0, Math.floor(+o.finished || 0)),
          furthest: Math.max(0, +o.furthest || 0), name: typeof o.name === 'string' ? o.name.slice(0, 24) : null,
          you: typeof o.you === 'string' ? o.you.slice(0, 24) : null,
        };
      }
    } catch { this.m = fresh(); }
    this.atLoad = { ...this.m };
  }
  get now(): Readonly<Memory> { return this.m; }
  get persistent() { return !!this.s; }
  private save() { try { this.s?.setItem(KEY, JSON.stringify(this.m)); } catch { /* quota / blocked: keep in memory */ } }

  /** a viewing starts from the beginning; returns the memory as it was before it */
  startVisit(): Memory {
    const before = { ...this.m };
    this.m.visits++; this.m.furthest = 0;
    this.save();
    return before;
  }
  finish() { this.m.finished++; this.m.furthest = Math.max(this.m.furthest, 267); this.save(); }
  /** throttled progress write (so a reload mid-song is remembered as "we were interrupted") */
  progress(t: number) {
    if (t <= this.m.furthest + 0.5) return;
    this.m.furthest = t;
    const now = performance.now();
    if (now - this.lastSave > 4000) { this.lastSave = now; this.save(); }
  }
  setName(n: string | null) { this.m.name = n; this.save(); }
  setYou(n: string | null) { this.m.you = n; this.save(); }
}

const fmtName = (n: string | null) => (n ? `「${n}」` : '');

/** title screen line, from what this tab remembers (null on a first visit) */
export function reunionLine(m: Memory): string | null {
  if (m.visits === 0) return null;
  if (m.name) return `${fmtName(m.name)}……誰かに、そう呼ばれた気がします。`;
  if (m.you && m.finished > 0) return `${m.you}……？ その名前、どこかで呼んだ気がします。`;
  if (m.finished === 0) {
    return m.furthest < 30
      ? '……さっき、誰かが来てくれた気がします。'
      : '途中で、途切れてしまったみたい。……続きを、覚えていますか。';
  }
  if (m.visits >= 4) return '何度目かの、はじめまして。……ううん、きっと、おかえりなさい。';
  if (m.finished >= 2) return 'また、会いに来てくれた。……そんな気がするだけ、かもしれないけれど。';
  return 'はじめまして。……のはずなのに、どうしてか、懐かしい。';
}

/** the first whispered caption (0:01.5) changes once she has met you before in this tab */
export function whisperLine(before: Memory): string {
  if (before.visits === 0) return '……誰か、そこにいますか。';
  if (before.visits >= 3) return '……やっぱり、そこにいる。';
  return '……また、そこにいますか。';
}

/** the ending's first line, on a second (or later) complete viewing */
export function endingLine(m: Memory): string {
  return m.finished >= 2 ? '彼女の記憶は、また、あなたの中に保存されました。' : '彼女の記憶は、あなたの中に保存されました。';
}
