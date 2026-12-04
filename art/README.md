# 美術素材の制作記録

## 構成
| パス | 内容 | Git |
| --- | --- | --- |
| `art/ref/heroine_ref.png` | 基準画像のコピー（原本はリポジトリ直下、未改変） | 管理 |
| `art/prompts/_preamble.txt` | 全ショット共通のキャラクター指定 | 管理 |
| `art/prompts/<id>.txt` | ショットごとの指示 | 管理 |
| `art/gen/<id>.png` | Codex CLI の生成原本（1672×941 横長 / 1024×1536 縦長） | 管理 |
| `art/gen/<id>.green.png` | 切り抜き用。背景だけを単色グリーンに塗り替えた版（`scripts/art/edit_bg.sh`） | 管理 |
| `art/gen/<id>.detail_in.png` / `.detail.png` | 詳細インセットの入力の切り出しと、Codex CLI による高精細な描き直し | 管理 |
| `art/up/` | 2倍超解像の中間ファイル（`scripts/art/upscale.py`、再生成可、約 70 MB） | 無視 |
| `art/cutout/` | 背景透過の中間ファイル | 無視（再生成可） |
| `art/logs/` | Codex CLI の実行ログ | 無視 |
| `public/images/` | 配信用 WebP（`<id>.webp` L ≤3072px、`.m.webp` M ≤2048px、`.s.webp` S ≤1024px、`.depth.webp` 奥行き、`.edge.webp` 輪郭距離） | 管理 |

## 生成
```sh
scripts/art/gen.sh k04_window                         # 基準画像を参照に1枚生成
scripts/art/gen.sh k10_empty art/gen/k00_title.png    # 追加の参照画像を渡す
```
- 実環境で確認したコマンド：`codex exec -m gpt-6.1-sol -c model_reasoning_effort=low -s workspace-write -C <repo> -i <参照画像> -`（プロンプトは標準入力）。
- 設定の既定モデル（gpt-6.2-astra / gpt-6.2-sol）は ChatGPT アカウントでは「not supported」となったため、`gpt-6.1-sol` を使用（`CODEX_MODEL` で変更可）。
- 生成物はすべて目視確認し、顔・髪・衣装の一致しないもの、文字や枠が入ったものは再生成した。

## 超解像
```sh
python scripts/art/upscale.py RealESRGAN_x4plus_anime_6B.pth art/gen/k04_window.png art/up/k04_window.png
```
- モデル：Real-ESRGAN `RealESRGAN_x4plus_anime_6B.pth`（BSD-3、GitHub の xinntao/Real-ESRGAN v0.2.2.4 リリース。SHA-256 `f872d837…99da`）。spandrel で読み込み、Apple GPU（MPS）で実行。
- 4倍に拡大してから Lanczos で2倍に縮小。線は鋭くなり、モデル特有の過剰なシャープさは抑えられる。
- 対象：決め絵 k00–k12、基準画像（ref）、切り抜き用のグリーン版。モデルは制作時だけに使い、配信しない。

## 詳細インセット（小さく描かれた人物の寄り）
```sh
python scripts/art/build_detail.py --crop k00_title   # 人物のまわり 2:3 を切り出す（art/gen/<id>.detail_in.png）
scripts/art/gen_detail.sh k00_title                   # Codex CLI が同じ構図のまま高精細に描き直す（art/gen/<id>.detail.png）
python scripts/art/upscale.py RealESRGAN_x4plus_anime_6B.pth art/gen/k00_title.detail.png art/up/k00_title.detail.png
python scripts/art/build_detail.py k00_title          # 位置合わせ・色合わせ → public/images/<id>_detail(.m|.s).webp
```
- 理由：k00 は人物が小さく（顔の幅が約35px）、0:06–0:08 は 2.8 倍の寄りから始まるため、全体の超解像だけでは目や髪が粗かった。
- 位置合わせ：OpenCV の ECC（アフィン）。光と背景の低周波は元画像に合わせ、引いたときに境目が出ないようにした。
- 描画：`PhotoLayer` が矩形（manifest の `rect`）の内側で詳細テクスチャを合成する。
- 制作時だけ `opencv-python-headless` を使い、配信には含めない。

## 加工（`scripts/art/build_assets.py`）
1. WebP 変換（3サイズ）。超解像版（`art/up/`）があればそれを使う。
2. 奥行き：Depth-Anything-V2-Small → ガウスぼかし → `.depth.webp`（2.5D 視差の頂点変位に使用）。
3. 切り抜き（c00_ref, c01–c03）：グリーン版（`art/up/<id>.green.png`）をクロマキーで抜く。
   - アルファ：緑の強さから算出。
   - 色：半透明の画素は背景色との合成を逆算して戻し、緑のかぶりを除去。
   - 透明画素：最寄りの不透明画素の色で埋め、テクスチャ補間で緑がにじまないようにする。
   - 距離変換で `.edge.webp` を作る（粒子化の順序と輪郭の揺らぎに使用）。
   - 旧方式（rembg `isnet-anime`）はグリーン版がない場合の予備。暗い紺の背景に黒い服だと、袖やブーツが欠けた。
4. 透過の検証：`analysis/alpha_report.json`。透明・不透明・中間の各画素の割合と、画像外周のアルファの最大値を記録。市松模様の焼き込みがないことを目視でも確認済み。
   - `c00_ref` は外周アルファの最大値が 255。基準画像は人物の下端が画面の外で切れているためで、描画側（`CutoutLayer` の `uBottom`）で下端をフェードさせている。

## 素材一覧
| ID | 用途（ショット） |
| --- | --- |
| k00_title | タイトル、s01（人物部分は詳細インセット `k00_title_detail`） |
| k01_corner | 夜の隅、s02a/s02b/s03 |
| k02_fragment | 記憶の欠片、s04 |
| k03_starsea | 星の海、s07 |
| k04_window | 窓辺、s13/s14 |
| k05_tear | 涙、s17 |
| k06_sky | 昼の空、s21 |
| k07_glass | ガラス越し、s22 |
| k08_reach | 鑑賞者へ手を伸ばす、s27 |
| k09_smile | 笑顔、s26 |
| k10_empty | 誰もいない場所、s31（k00 を追加参照） |
| k11_city | 夜の都市、s11 |
| k12_lightrain | 光の雨、s18 |
| c01_sing / c02_reachup / c03_back | 透過人物：歌う / 空へ手を伸ばす / 背中 |
| ref / c00_ref | 基準画像そのもの（顔アップ s09、消失 s30） |

## 権利
Codex CLI による生成画像と基準画像の**公開・再配布条件は未確認**。確認が済むまで外部へ公開しない。
