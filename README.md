# 君が消えるまで、あと三分。— Web MV

> ブラウザを閉じると、彼女はいなくなる。

「Webサイト自体がMVである」アニメ調のシネマティック作品です。完成済みの動画は使わず、Three.js がブラウザ上でリアルタイムに描画します。基準クロックは楽曲の再生時刻で、映像・歌詞・カメラ・エフェクトのすべてを、どの時刻へシークしても同じ状態で再現できます。

**状態**：全曲（267.84 s）を実装し、検証済みです。実機確認のため、ユーザーの指示で GitHub Pages に公開しました（https://tanzyyy-dev.github.io/web-mv-prototype/）。素材の公開・再配布条件は**未確認**のままです。詳細は [docs/production-log.md](docs/production-log.md) を参照してください。

## 動かし方
```sh
npm install
npm run dev        # http://localhost:5173/
npm run build      # dist/ に静的ビルド（tsc の型検査を含む）
npm run preview
```
Node 20 以上、WebGL 2 対応ブラウザが必要です。「起動する」を押すと再生が始まります（自動再生の制限に対応するため、ユーザー操作を起点にしています）。

### 操作
| キー / UI | 動作 |
| --- | --- |
| Space / K | 再生・一時停止 |
| ← / → | 5 秒戻る / 進む |
| M | ミュート |
| L | 歌詞の表示切替 |
| F | 全画面 |
| 操作バー | シーク、音量、歌詞、動きの軽減、クレジット |
| 映像の上でマウスを動かす・ドラッグ | 光の残像 |
| 映像をクリック・タップ | 光の波紋と粒子。サビでは拍に合わせて開き、ラスサビで最大、終盤は小さな光が残る |

操作しなくても MV は同じように完成しています。操作は映像を豊かにするための追加の演出です（`src/render/interact.ts`）。

### 隠し要素
- 開発者コンソールを開くと、彼女のプロフィールと閲覧者への手紙があり、再生中は物語のログが流れます。`kimi.hello()` / `kimi.call("名前")` / `kimi.iam("名前")` で話しかけられます（`src/story/console.ts`）。
- 同じタブで再び見ると、タイトル画面や最初の囁きが、前の出会いを微かに覚えているように変わります。記憶は sessionStorage だけに保存し、タブを閉じると消えます（`src/story/memory.ts`）。

### URL パラメータ
- `?q=high|medium|low`：描画品質の強制（既定は自動判定と fps に応じた解像度調整）
- `?debug`：`window.__mv`（`setTime(t)`, `info()`, `audio` など）を公開。`&t=123` を付けるとその時刻から開始

## 構成
```text
index.html                 開始画面・操作UI・エンディング・クレジット・エラー表示
src/main.ts                状態管理（loading/ready/playing/paused/ended）、UI、タブ名の演出
src/engine/                audio.ts（音源クロック）, loader.ts, quality.ts
src/render/                stage.ts（ショット描画・転換・常駐管理）, layers.ts, particles.ts, post.ts, glsl.ts,
                           interact.ts（視聴者の操作に応える光の演出）
src/story/                 shots.ts（32ショット）, music.ts, assets.ts, types.ts,
                           console.ts（コンソールの物語）, memory.ts（タブ内の再会）
src/ui/cursor.ts           波紋のカーソル、右クリック・長押しの抑止
src/ui/lyrics.ts           GSAP のキネティックタイポグラフィ（音源時刻で seek）
src/data/music.json        解析済みの拍・区間・歌詞・包絡線
src/data/images.json       画像マニフェスト
public/audio/track.mp3     音源（原本とバイト一致のコピー）
public/images/             配信用 WebP（本体・小・奥行き・輪郭）
public/fonts/              Shippori Mincho のサブセット（SIL OFL 1.1）
scripts/analysis/          楽曲解析（Demucs, Whisper, librosa）
scripts/art/               画像生成（Codex CLI）、背景のグリーン化、超解像、詳細インセット、加工
scripts/verify/            Playwright によるスクリーンショット・再生テスト
art/                       プロンプト・生成原本（art/README.md）
analysis/                  解析の中間データ
docs/                      要件・演出・解析・絵コンテ・制作記録
```
原本の音源 `君が消えるまで、あと三分。.mp3` と基準画像（末尾 `224357191.png`）はリポジトリ直下に未改変で保持しています。

## ドキュメント
- [docs/requirements.md](docs/requirements.md)：要件定義（最新版、受け入れ基準の達成状況）
- [docs/creative-direction.md](docs/creative-direction.md)：作品コンセプト
- [docs/music-analysis.md](docs/music-analysis.md)：楽曲解析（実測と推定の区別）
- [docs/storyboard.md](docs/storyboard.md)：絵コンテ・タイムライン
- [docs/production-log.md](docs/production-log.md)：制作記録・検証結果・未解決事項
- [art/README.md](art/README.md)：画像の生成と加工の記録

## 検証
```sh
npm run build && npx vite preview --port 4173 &
node scripts/verify/capture.mjs --url http://localhost:4173/ --out verify/pc 10 60 120 200 250
node scripts/verify/capture.mjs --url http://localhost:4173/ --out verify/sp --w 390 --h 844 --mobile 1 60 250
node scripts/verify/playback.mjs --url http://localhost:4173/   # 実再生：fps、一時停止・再開の同期、シーク、終了と再視聴
node scripts/verify/interact.mjs --url http://localhost:4173/   # 操作演出（区間ごとの撮影、操作中の fps）、コンソールのログ、タブ内の再会、ストレージ不可時
node scripts/verify/interact.mjs --url http://localhost:4173/ --mobile 1
node scripts/verify/browser-behaviour.mjs                       # タブ切替、セッション切れ、右クリック、全画面
python3 scripts/verify/sheet.py verify/sheet.jpg 4 400 verify/pc/*.png   # コンタクトシート（出力, 列数, 幅, 画像…）
```
出力先の `verify/` は Git 管理外です。

## 公開について
`main` への push で `.github/workflows/pages.yml` が GitHub Pages にデプロイします（Actions タブから手動実行も可能）。公開 URL は https://tanzyyy-dev.github.io/web-mv-prototype/ です。`vite.config.ts` が `base: './'` なので、サブパスでもそのまま動きます。
2026-12-04、実機確認のためユーザーの指示で公開しました。楽曲・歌詞・画像の公開・再配布条件は**未確認**です。権利の確認結果によっては非公開に戻す必要があります。

## クレジットと権利
- 楽曲『君が消えるまで、あと三分。』：AI 生成楽曲です。制作サービス名と公開・再配布条件は確認中です（保留）。
- キャラクター：基準画像と、それを参照して Codex CLI で生成した画像です。公開条件は確認中です。
- フォント：Shippori Mincho（SIL Open Font License 1.1）。
- ライブラリ：three.js（MIT）、GSAP（GreenSock Standard License）。
- コードのライセンスは未決定です。
