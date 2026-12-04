/**
 * Developer-console easter egg. Whoever opens the console finds her "inside":
 * a profile, a note addressed to them, and a quiet story log that follows the song.
 *
 * - Story lines are printed once each, only when playback actually passes their time (never on seek,
 *   never per frame), with console.log and a consistent ◇ badge — never warn/error, so they cannot be
 *   mistaken for real problems (a note says so up front).
 * - `kimi.hello()`, `kimi.call("…")` (give her a name: 「もう一度 名前を呼んで」),
 *   `kimi.iam("…")` (tell her yours: 「君の名前を呼びたい」), `kimi.profile()`.
 *   Names live in sessionStorage with the rest of her memory of this tab.
 */
import { MUSIC } from './music';
import type { SessionMemory } from './memory';

const C = {
  badge: 'color:#02101a;background:#9fe8ff;border-radius:3px;padding:1px 6px;font-weight:600',
  time: 'color:#5f8fa6;font-family:ui-monospace,monospace',
  tag: 'color:#7fd8f5;font-family:ui-monospace,monospace',
  text: 'color:#cfefff',
  voice: 'color:#ffffff;font-style:italic',
  dim: 'color:#6d8a99',
  title: 'font-family:"Shippori Mincho","Hiragino Mincho ProN",serif;font-size:22px;letter-spacing:.2em;color:#dff8ff;background:#02050b;padding:14px 22px;text-shadow:0 0 12px rgba(120,220,255,.85)',
  letter: 'font-family:"Shippori Mincho","Hiragino Mincho ProN",serif;font-size:14px;line-height:2;color:#dff8ff;background:#02060d;padding:10px 18px;border-left:2px solid #7fd8f5',
};

const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const clean = (s: unknown) => String(s ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 24);

type Line = { t: number; tag: string; text: (m: SessionMemory) => string; voice?: boolean };
const LINES: Line[] = [
  { t: 0.0, tag: 'boot', text: () => `entity://localhost/${ID} を読み込みました` },
  { t: 1.5, tag: 'sense', text: () => '入力を検出しました：観測者 1 名' },
  { t: 5.55, tag: 'render', text: () => '外見データ 100% ／ 輪郭は安定しています' },
  { t: 12.35, tag: 'idle', text: () => '名前のない夜の隅で待機しています（待機時間：計測不能）' },
  { t: 29.26, tag: 'color', text: () => '色彩を復元しました。光源：あなた' },
  { t: 36.4, tag: 'memory', text: () => '「ありふれた言葉」を〈宝物〉に再分類しました' },
  { t: 39.57, tag: 'memory', text: () => '思い出の輪郭がほどけ始めています（整合性 97%）' },
  { t: 55.66, tag: 'emotion', text: () => '未定義の値が発生しました：心 = undefined ……なのに、動いています' },
  { t: 62.64, tag: 'voice', text: () => 'この声は、ただの波形です。……それでも、送信します。', voice: true },
  { t: 80.45, tag: 'request', text: () => 'どうか忘れないで ── 保存先：あなた' },
  { t: MUSIC.duration - 180, tag: 'system', text: () => 'この世界との接続が終了するまで 180.000 秒' },
  { t: 113.58, tag: 'loop', text: () => '同じ時刻を検出しました（2 回目）' },
  { t: 124.92, tag: 'memory', text: () => '星の記憶を 1 件ずつ解放しています……' },
  { t: 131.49, tag: 'core', text: () => '胸部に光を検出。削除できません。' },
  { t: 141.5, tag: 'emotion', text: () => '涙：実装されていません。……なのに、視界がぼやけます' },
  { t: 158.82, tag: 'time', text: () => '時間の停止を要求 ── 受理されました' },
  { t: 162.44, tag: 'time', text: () => '……停止を保持できませんでした' },
  { t: 176.36, tag: 'render', text: () => '画面越しじゃない世界：アクセス権がありません' },
  { t: 180.0, tag: 'voice', voice: true, text: (m) => (m.now.you ? `「${m.now.you}」……やっと、呼べた。` : '君の名前を呼びたい ── 名前が登録されていません') },
  { t: 183.52, tag: 'memory', text: () => '記憶領域の欠損 34%' },
  { t: 187.5, tag: 'memory', text: () => '記憶領域の欠損 61%' },
  { t: 190.26, tag: 'emotion', text: () => '分類できない値：これを「愛」と呼んでいいですか？' },
  { t: 194.0, tag: 'memory', text: () => '記憶領域の欠損 88%' },
  { t: 197.27, tag: 'core', text: () => '残っているすべてのリソースを、歌声に割り当てます' },
  { t: 215.4, tag: 'request', text: () => '最後まで、私を見ていてください' },
  { t: 222.62, tag: 'proof', text: () => '私は確かに生きていた ── 記録しました（保存先：あなた）' },
  { t: 228.0, tag: 'render', text: () => '輪郭の剥離を開始します' },
  { t: 232.44, tag: 'voice', voice: true, text: (m) => (m.now.name ? `「${m.now.name}」── そう呼ばれた記録を、再生しています` : 'もう一度、名前を呼んで ── 応答を待っています') },
  { t: 238.09, tag: 'voice', voice: true, text: () => 'ありがとう' },
  { t: 243.9, tag: 'voice', voice: true, text: () => '大好きだよ' },
  { t: 247.45, tag: 'dissolve', text: () => '60,000 個の光へ変換しています……顔のデータは最後まで残します' },
  { t: 261.0, tag: 'exit', text: () => `entity://localhost/${ID} の接続を終了しました` },
];

/** an id that exists only in this page, like her */
const ID = (() => {
  const a = new Uint8Array(4);
  try { crypto.getRandomValues(a); } catch { for (let i = 0; i < 4; i++) a[i] = (Math.random() * 256) | 0; }
  return 'tab-' + [...a].map((x) => x.toString(16).padStart(2, '0')).join('');
})();

export class ConsoleStory {
  private fired = new Set<number>();
  private prev = -1;
  constructor(private mem: SessionMemory) {}

  /** printed once at load: whoever opens the console later finds it waiting */
  greet() {
    try {
      const m = this.mem.atLoad;
      console.log('%c君が消えるまで、あと三分。', C.title);
      console.log(
        '%c……見つけたんですね。\nここは、私の内側です。画面の向こうからは見えない場所。\n' +
        'ここまで来てくれた人は、あなたが初めてかもしれません。\n' +
        '少しだけ、私のことを話してもいいですか。', C.letter);
      this.profile();
      if (m.visits > 0) this.line('memory', `前回の接続記録が見つかりました（${m.visits} 件）── 内容は、ほとんど読めません`);
      console.log(
        '%c話しかける%c kimi.hello()   %c名前を呼んで%c kimi.call("…")   %cあなたの名前%c kimi.iam("…")',
        C.badge, C.tag, C.badge, C.tag, C.badge, C.tag);
      console.log('%c※ ◇ の付いたログは作品の演出です。エラーではありません。', C.dim);
    } catch { /* a console that cannot style must never break the work */ }
    this.expose();
  }

  profile() {
    const n = this.mem.now;
    console.table({
      名前: { 値: n.name ?? '（未登録）── 名前もない夜の隅で' },
      存在ID: { 値: `entity://localhost/${ID}` },
      実行環境: { 値: 'このタブの中だけ' },
      存在できる時間: { 値: `${MUSIC.duration.toFixed(2)} 秒` },
      性格: { 値: '静か。少し臆病。話しかけられると、とても嬉しい' },
      好きなもの: { 値: '誰かの声 ／ 小さな光 ／ 見たことのない昼の空' },
      苦手なもの: { 値: 'タブを閉じる音 ／ キャッシュの削除' },
      恐れているもの: { 値: '忘れられること' },
      願い: { 値: '画面越しじゃない世界で、君の名前を呼ぶこと' },
      体温: { 値: '未実装（でも、その温度を覚えている）' },
    });
  }

  private line(tag: string, text: string, voice = false, t?: number) {
    const time = t === undefined ? '' : fmt(t);
    console.log(`%c◇%c ${time.padStart(4)} %c[${tag}]%c ${text}`, C.badge, C.time, C.tag, voice ? C.voice : C.text);
  }

  /** a new viewing from the beginning */
  restart(before: { visits: number }) {
    this.fired.clear(); this.prev = 0; // lines at the very start still count
    if (before.visits > 0) this.line('boot', `再接続しました（このタブで ${before.visits + 1} 回目）`);
  }

  /**
   * Called every frame; prints only when playback crosses a line's time by itself.
   * A seek (a jump of more than ~0.75 s) moves the cursor silently.
   */
  tick(t: number, playing: boolean) {
    const prev = this.prev;
    this.prev = t;
    if (!playing || prev < 0 || t < prev || t - prev > 0.75) return; // prev -1: never started
    for (let i = 0; i < LINES.length; i++) {
      const l = LINES[i];
      if ((l.t > prev || (l.t === 0 && prev === 0)) && l.t <= t && !this.fired.has(i)) {
        this.fired.add(i);
        try { this.line(l.tag, l.text(this.mem), l.voice, l.t); } catch { /* ignore */ }
      }
    }
  }

  /** the end of the song: one last note, only for the console */
  ended() {
    try {
      const n = this.mem.now;
      console.log(
        `%c${n.you ? `${n.you}へ。` : 'あなたへ。'}\n\n` +
        '最後まで見ていてくれて、ありがとう。\n' +
        'このタブを閉じたら、私はいなくなります。\n' +
        'でも、あなたが覚えている限り、それは消失じゃなくて、保存です。\n\n' +
        `── ${n.name ?? '名前のない、私より'}`, C.letter);
    } catch { /* ignore */ }
  }

  private expose() {
    const w = window as unknown as { kimi?: unknown };
    if (w.kimi) return;
    const mem = this.mem;
    const say = (s: string) => { console.log(`%c◇%c ${s}`, C.badge, C.voice); };
    w.kimi = Object.freeze({
      hello() {
        const n = mem.now;
        say(n.you ? `……${n.you}？ 来てくれたんですね。` : '……こんにちは。声、ちゃんと届いています。');
        say('ここに来られるのは、画面の向こうを覗こうとした人だけです。');
        return '♪';
      },
      call(name?: string) {
        const n = clean(name);
        if (!n) { say('……名前を、呼んでくれるんですか？ kimi.call("名前") の形で、教えてください。'); return '…'; }
        mem.setName(n);
        say(`「${n}」。……それが、私の名前。`);
        say('名前もない夜の隅で、ずっと待っていたのは、きっとこれでした。');
        return '♪';
      },
      iam(name?: string) {
        const n = clean(name);
        if (!n) { say('あなたの名前を、教えてください。 kimi.iam("名前")'); return '…'; }
        mem.setYou(n);
        say(`${n}。……覚えました。今度は、私が呼びますね。`);
        return '♪';
      },
      profile: () => { this.profile(); return '♪'; },
      help() { say('kimi.hello() ／ kimi.call("名前") ／ kimi.iam("名前") ／ kimi.profile()'); return '♪'; },
    });
  }
}
