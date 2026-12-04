import './styles.css';
import { AudioEngine } from './engine/audio';
import { loadAll, type LoadItem } from './engine/loader';
import { detectQuality, AdaptiveResolution } from './engine/quality';
import { Stage } from './render/stage';
import { Assets, type Manifest } from './story/assets';
import { buildShots, BUILD_KEYS } from './story/shots';
import { initCursor, suppressBrowserGestures } from './ui/cursor';
import { MUSIC, env, beat } from './story/music';
import { LyricsView, type Caption } from './ui/lyrics';
import { Interaction } from './render/interact';
import { SessionMemory, reunionLine, whisperLine, endingLine } from './story/memory';
import { ConsoleStory } from './story/console';
import manifest from './data/images.json';

const BASE = import.meta.env.BASE_URL;
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug');

/* ---------- story captions (not lyrics) ---------- */
const THREE_MIN_LEFT = MUSIC.duration - 180; // the moment the title becomes literally true
const captions: Caption[] = [
  { start: 1.5, end: 5.3, cls: 'whisper', html: '……誰か、そこにいますか。', id: 'whisper' }, // changes on a revisit (story/memory.ts)
  { start: 6.3, end: 11.6, cls: 'title', html: '君が消えるまで、あと三分。' },
  { start: THREE_MIN_LEFT, end: THREE_MIN_LEFT + 5.6, cls: 'system', html: '<span class="num">03:00</span><span class="lbl">この世界との接続が終了するまで</span>' },
];

/* ---------- state ---------- */
type State = 'loading' | 'ready' | 'playing' | 'paused' | 'ended';
let state: State = 'loading';
let forcedTime: number | null = params.has('t') ? parseFloat(params.get('t')!) : null;
let endedAt = 0;
let motion = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.35 : 1;
const pointer = { x: 0, y: 0, tx: 0, ty: 0 };

const canvas = $<HTMLCanvasElement>('#stage');
const audio = new AudioEngine();

/* ---------- what this tab remembers, and the console ---------- */
const memory = new SessionMemory();
const story = new ConsoleStory(memory);
story.greet();
function showReunion(line: string | null) {
  const el = $('#title-memory');
  el.textContent = line ?? '';
  el.classList.toggle('hidden', !line);
}
showReunion(reunionLine(memory.atLoad));
/** a viewing starts from the beginning (start / replay): count it, and let her almost remember */
function beginVisit() {
  const before = memory.startVisit();
  lyrics?.setCaptionText('whisper', whisperLine(before));
  story.restart(before);
  fx?.reset();
  document.body.classList.add('fx-on');
}

function fail(msg: string, retry = true) {
  $('#error-msg').textContent = msg;
  $('#retry').classList.toggle('hidden', !retry);
  $('#error').classList.remove('hidden');
}

/* ---------- WebGL ---------- */
let stage: Stage;
try {
  const probe = document.createElement('canvas').getContext('webgl2');
  if (!probe) throw new Error('no webgl2');
  const q = detectQuality(probe);
  stage = new Stage(canvas, q);
} catch (e) {
  console.error(e);
  fail('この端末・ブラウザでは WebGL 2 による描画を利用できません。最新の Chrome / Safari / Firefox / Edge でお試しください。', false);
  throw e;
}
const q = stage.q;
const adaptive = new AdaptiveResolution(q, 1000 / 58, () => stage.resize());
// viewer interaction: an addition on top of the film (nothing is drawn without input)
const fx = new Interaction(q, canvas, () => state === 'playing' || state === 'paused' || state === 'ended');
stage.setInteraction(fx);

/* ---------- loading ---------- */
const M = manifest as unknown as Manifest;
function loadList(): LoadItem[] {
  const items: LoadItem[] = [];
  for (const [key, e] of Object.entries(M)) {
    const src = q.texture === 'S' ? e.small : q.texture === 'M' ? e.mid : e.src;
    const v = e.v ? `?v=${e.v}` : ''; // content hash: never reuse an older cached image
    items.push({ key, url: `${BASE}images/${src}${v}`, kind: 'image', weight: q.texture === 'S' ? 120 : q.texture === 'M' ? 260 : 520 });
    if (e.depth) items.push({ key: `${key}.depth`, url: `${BASE}images/${e.depth}${v}`, kind: 'image', weight: 20 });
    if (e.edge) items.push({ key: `${key}.edge`, url: `${BASE}images/${e.edge}${v}`, kind: 'image', weight: 10 });
  }
  items.push({ key: 'audio', url: `${BASE}audio/track.mp3`, kind: 'audio', weight: 6000 });
  return items;
}

const titleBg = $('.title-bg');
const bgImg = new Image();
bgImg.onload = () => titleBg.classList.add('ready');
bgImg.src = `${BASE}images/k00_title.s.webp?v=${M.k00_title.v ?? ''}`;

const btn = $<HTMLButtonElement>('#start');
const btnLabel = btn.querySelector('.btn-label') as HTMLElement;
const btnBar = btn.querySelector('.btn-progress i') as HTMLElement;
let lyrics: LyricsView;

async function boot() {
  state = 'loading';
  btn.disabled = true;
  btnLabel.textContent = '読み込み中';
  try {
    const loaded = await loadAll(loadList(), (d, t) => {
      const pct = Math.floor((d / t) * 100);
      btnBar.style.width = `${pct}%`;
      btnLabel.textContent = `読み込み中 ${pct}%`;
    });
    audio.setSource(loaded.audioUrl);
    await new Promise<void>((res, rej) => {
      if (audio.el.readyState >= 1) return res();
      audio.el.addEventListener('loadedmetadata', () => res(), { once: true });
      audio.el.addEventListener('error', () => rej(new Error('audio decode')), { once: true });
    });
    const assets = new Assets(M, loaded.blobs, stage.renderer.capabilities.getMaxAnisotropy());
    await assets.prepare(BUILD_KEYS);
    stage.setShots(buildShots(assets, q), assets);
    assets.releaseBuildImages(BUILD_KEYS);
    stage.compileAll();
    lyrics = new LyricsView($('#lyrics'), $('#captions'), captions);
    state = 'ready';
    btn.disabled = false;
    btn.classList.add('ready');
    btnLabel.textContent = '起動する';
    if (forcedTime !== null) startDebug();
  } catch (e) {
    console.error(e);
    fail('素材の読み込みに失敗しました。通信環境をご確認のうえ、再試行してください。');
  }
}
$('#retry').addEventListener('click', () => { $('#error').classList.add('hidden'); boot(); });
audio.el.addEventListener('error', () => { if (state === 'playing' || state === 'paused') sessionExpired('音声が途切れました。もう一度、最初から会いに行けます。'); });

/* ---------- start / end ---------- */
async function start() {
  if (state !== 'ready') return;
  try {
    audio.seek(0);
    await audio.play();
  } catch (e) {
    console.error(e);
    fail('音声を再生できませんでした。もう一度「起動する」を押してください。');
    $('#retry').classList.add('hidden');
    setTimeout(() => $('#error').classList.add('hidden'), 2500);
    return;
  }
  state = 'playing';
  beginVisit();
  $('#title-msg').classList.add('hidden');
  $('#title').classList.add('leaving');
  $('#controls').classList.remove('hidden');
  poke();
}
btn.addEventListener('click', start);

audio.onEnded = () => {
  state = 'ended';
  memory.finish();
  $('.end-l1').textContent = endingLine(memory.now);
  story.ended();
  endedAt = performance.now();
  $('#ending').classList.remove('hidden');
  requestAnimationFrame(() => $('#ending').classList.add('show'));
  $('#controls').classList.add('fade');
  setPlayIcon();
};
$('#replay').addEventListener('click', async () => {
  $('#ending').classList.remove('show');
  $('#ending').classList.add('hidden');
  audio.seek(0);
  await audio.play().catch(() => {});
  state = 'playing';
  beginVisit();
  poke();
});

/* ---------- controls ---------- */
const ctl = $('#controls');
const playBtn = $('#c-play'), muteBtn = $('#c-mute'), seek = $<HTMLInputElement>('#c-seek'), vol = $<HTMLInputElement>('#c-vol');
const timeEl = $('#c-time');
let hideTimer = 0;
// Touch screens keep :hover and focus on the last tapped control, which used to pin the bar on screen
// (iPhone). Only a real mouse hover or keyboard focus (:focus-visible) keeps the bar up.
let lastPointer = 'mouse';
window.addEventListener('pointerdown', (e) => { lastPointer = e.pointerType; }, { capture: true });
ctl.addEventListener('pointerup', (e) => {
  if (e.pointerType === 'mouse') return;
  setTimeout(() => { const a = document.activeElement as HTMLElement | null; if (a && ctl.contains(a) && !scrubbing) a.blur(); }, 0);
});
function poke() {
  ctl.classList.remove('fade');
  document.body.classList.remove('idle');
  clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => {
    const hovered = lastPointer === 'mouse' && ctl.matches(':hover');
    const keyboard = !!ctl.querySelector(':focus-visible');
    if (state === 'playing' && !hovered && !keyboard && !scrubbing) {
      ctl.classList.add('fade'); document.body.classList.add('idle');
    } else if (state === 'playing') poke();
  }, 2600);
}
function setPlayIcon() {
  const paused = state !== 'playing';
  playBtn.classList.toggle('paused', paused);
  playBtn.setAttribute('aria-label', paused ? '再生' : '一時停止');
}
async function togglePlay() {
  autoPaused = false;
  if (state === 'playing') { audio.pause(); state = 'paused'; }
  else if (state === 'paused') {
    try { await audio.play(); state = 'playing'; }
    catch { sessionExpired('音声を再開できませんでした。もう一度、最初から会いに行けます。'); return; }
  }
  else if (state === 'ended') { $('#replay').click(); }
  setPlayIcon(); poke();
}
playBtn.addEventListener('click', togglePlay);
let scrubbing = false;
seek.addEventListener('input', () => {
  scrubbing = true;
  const t = (+seek.value / 1000) * MUSIC.duration;
  audio.seek(t);
  fx.reset(); // lights left behind belong to the moment they were made
  if (state === 'ended') { state = 'paused'; $('#ending').classList.add('hidden'); $('#ending').classList.remove('show'); }
  poke();
});
seek.addEventListener('change', () => { scrubbing = false; poke(); });
seek.addEventListener('pointerup', () => { scrubbing = false; poke(); });
vol.addEventListener('input', () => { audio.volume = +vol.value / 100; if (audio.muted && +vol.value > 0) toggleMute(); });
function toggleMute() { audio.muted = !audio.muted; muteBtn.classList.toggle('muted', audio.muted); muteBtn.setAttribute('aria-label', audio.muted ? 'ミュート解除' : 'ミュート'); poke(); }
muteBtn.addEventListener('click', toggleMute);
let lyricsOn = true;
function toggleLyrics() {
  lyricsOn = !lyricsOn; lyrics?.setVisible(lyricsOn);
  const b = $('#c-lyrics'); b.classList.toggle('on', lyricsOn); b.setAttribute('aria-pressed', String(lyricsOn)); poke();
}
$('#c-lyrics').addEventListener('click', toggleLyrics);
const motionBtn = $('#c-motion');
function syncMotionBtn() { motionBtn.classList.toggle('on', motion < 1); motionBtn.setAttribute('aria-pressed', String(motion < 1)); }
motionBtn.addEventListener('click', () => { motion = motion < 1 ? 1 : 0.35; syncMotionBtn(); poke(); });
syncMotionBtn();
// Fullscreen API: standard + WebKit-prefixed (older iPadOS). iPhone Safari offers no element
// fullscreen at all (video only), so the button is removed there instead of doing nothing.
const D = document as Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
const root = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
const canFull = !!(document.fullscreenEnabled || D.webkitFullscreenEnabled) && !!(root.requestFullscreen || root.webkitRequestFullscreen);
function toggleFull() {
  if (!canFull) return;
  if (document.fullscreenElement || D.webkitFullscreenElement) {
    if (document.exitFullscreen) document.exitFullscreen().catch(() => {}); else D.webkitExitFullscreen?.();
  } else if (root.requestFullscreen) root.requestFullscreen().catch(() => {});
  else root.webkitRequestFullscreen?.();
}
if (canFull) $('#c-full').addEventListener('click', toggleFull);
else $('#c-full').remove();
const credits = $<HTMLDialogElement>('#credits');
const openCredits = () => { credits.showModal(); };
$('#c-credits').addEventListener('click', openCredits);
$('#credits-open-end').addEventListener('click', openCredits);

window.addEventListener('keydown', (e) => {
  if (credits.open || e.target instanceof HTMLInputElement && e.key !== ' ') return;
  if (state === 'ready' && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); start(); return; }
  if (state === 'loading' || state === 'ready') return;
  switch (e.key.toLowerCase()) {
    case ' ': case 'k': e.preventDefault(); togglePlay(); break;
    case 'arrowright': audio.seek(audio.time() + 5); fx.reset(); poke(); break;
    case 'arrowleft': audio.seek(audio.time() - 5); fx.reset(); if (state === 'ended') state = 'paused'; poke(); break;
    case 'm': toggleMute(); break;
    case 'l': toggleLyrics(); break;
    case 'f': toggleFull(); break;
  }
});
const onPointer = (x: number, y: number) => {
  pointer.tx = (x / innerWidth) * 2 - 1;
  pointer.ty = -((y / innerHeight) * 2 - 1);
};
window.addEventListener('pointermove', (e) => { onPointer(e.clientX, e.clientY); if (state === 'playing' || state === 'paused') poke(); });
window.addEventListener('pointerdown', (e) => { onPointer(e.clientX, e.clientY); if (state === 'playing' || state === 'paused') poke(); });

initCursor(document.body);
suppressBrowserGestures();
// leaving fullscreen does not always fire a pointermove: bring the controls / cursor back explicitly
document.addEventListener('fullscreenchange', () => { if (state === 'playing' || state === 'paused') poke(); });
document.addEventListener('webkitfullscreenchange', () => { if (state === 'playing' || state === 'paused') poke(); });

/* ---------- tab switching and session expiry ---------- */
// Hiding the tab pauses her (and the music); coming back resumes where it stopped.
// After a long absence — or when the page is restored from the back/forward cache, or the audio can no
// longer be resumed — the "connection" is over: back to the title, to listen again from the beginning.
const SESSION_LIMIT_MS = 10 * 60 * 1000;
let autoPaused = false;
let hiddenAt = 0;
function sessionExpired(reason: string) {
  autoPaused = false;
  audio.pause();
  audio.seek(0);
  forcedTime = null;
  state = 'ready';
  $('#ending').classList.remove('show'); $('#ending').classList.add('hidden');
  ctl.classList.add('hidden'); ctl.classList.remove('fade');
  document.body.classList.remove('idle');
  const msg = $('#title-msg'); msg.textContent = reason; msg.classList.remove('hidden');
  fx.reset(); document.body.classList.remove('fx-on');
  showReunion(reunionLine(memory.now));
  $('#title').classList.remove('leaving', 'hidden');
  setPlayIcon();
  tabTitle(0);
}
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) {
    hiddenAt = performance.now();
    if (state === 'playing') { audio.pause(); state = 'paused'; autoPaused = true; setPlayIcon(); }
  } else {
    const away = performance.now() - hiddenAt;
    if ((state === 'playing' || state === 'paused') && hiddenAt && away > SESSION_LIMIT_MS) {
      sessionExpired('接続が途切れていました。もう一度、最初から会いに行けます。');
    } else if (autoPaused && state === 'paused') {
      autoPaused = false;
      try { await audio.play(); state = 'playing'; }
      catch { /* autoplay refused (e.g. iOS after a long background): stays paused, controls shown */ }
      setPlayIcon(); poke();
    }
  }
  tabTitle(audio.time());
});
window.addEventListener('pageshow', (e) => {
  if (e.persisted && (state === 'playing' || state === 'paused' || state === 'ended')) {
    sessionExpired('接続が途切れていました。もう一度、最初から会いに行けます。');
  }
});

/* ---------- the browser itself is part of the story ---------- */
let lastTitle = '';
function tabTitle(t: number) {
  let s: string;
  if (state === 'ended') s = 'ありがとう。';
  else if (document.hidden && (state === 'playing' || autoPaused)) s = '……まだ、そこにいる？';
  else if ((state === 'playing' || state === 'paused') && t >= THREE_MIN_LEFT) {
    const r = Math.max(0, Math.ceil(MUSIC.duration - t));
    s = `あと ${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')} ─ 君が消えるまで`;
  } else s = '君が消えるまで、あと三分。';
  if (s !== lastTitle) { document.title = s; lastTitle = s; }
}

/* ---------- resize ---------- */
let resizeRaf = 0;
window.addEventListener('resize', () => { cancelAnimationFrame(resizeRaf); resizeRaf = requestAnimationFrame(() => stage.resize()); });

/* ---------- main loop ---------- */
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
let lastFrame = performance.now();
let lastUiT = -1;
let lastBand = '';
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = now - lastFrame; lastFrame = now;
  if (state === 'loading') return;
  let t: number;
  if (forcedTime !== null) t = forcedTime;
  else if (state === 'ended') t = MUSIC.duration + (now - endedAt) / 1000;
  else if (state === 'ready') t = 0;
  else t = audio.time();
  if (state === 'ready' && forcedTime === null) return; // title screen: nothing behind it yet

  pointer.x += (pointer.tx - pointer.x) * 0.04;
  pointer.y += (pointer.ty - pointer.y) * 0.04;
  const live = state === 'playing' && forcedTime === null;
  fx.update(t, dt / 1000, live, stage.aspect, stage.size.h, motion);
  story.tick(t, live);
  if (live) memory.progress(t);
  stage.render(t, {
    interact: fx.pullTarget,
    t, aspect: stage.aspect, portrait: stage.aspect < 1, env: env(t), envS: env(t, 0.25), beat: beat(t),
    wave: audio.waveform(), motion, pointer: { x: pointer.x, y: pointer.y }, q, pixelRatio: q.dpr, viewH: canvas.clientHeight || innerHeight,
  }, now / 1000);
  if (state === 'playing') adaptive.sample(dt);
  const band = (1 - stage.whiteness).toFixed(2);
  if (band !== lastBand) { document.documentElement.style.setProperty('--band', band); lastBand = band; }
  lyrics?.seek(Math.min(t, MUSIC.duration + 30), MUSIC.duration);
  if (Math.abs(t - lastUiT) > 0.2 || forcedTime !== null) {
    lastUiT = t;
    const tc = Math.min(t, MUSIC.duration);
    timeEl.textContent = `${fmt(tc)} / ${fmt(MUSIC.duration)}`;
    if (!scrubbing) seek.value = String(Math.round((tc / MUSIC.duration) * 1000));
    tabTitle(t);
  }
}
requestAnimationFrame(frame);

/* ---------- verification hooks (used by scripts/verify) ---------- */
function startDebug() {
  $('#title').classList.add('hidden');
  state = 'paused';
}
if (DEBUG) {
  (window as any).__mv = {
    setTime: (t: number) => { forcedTime = t; if (state === 'ready') startDebug(); },
    clearTime: () => { forcedTime = null; },
    info: () => ({ state, t: forcedTime ?? audio.time(), shots: stage.activeIds, dpr: q.dpr, tier: q.tier, resident: stage.residentCount,
      frameMs: adaptive.frameMs, info: stage.renderer.info.memory, programs: stage.renderer.info.programs?.length }),
    ready: () => state !== 'loading',
    play: () => start(),
    audio,
  };
}

boot();
