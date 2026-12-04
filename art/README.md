# 美術素材の制作記録

## 構成
| パス | 内容 | Git |
| --- | --- | --- |
| `art/ref/heroine_ref.png` | 基準画像のコピー（原本はリポジトリ直下、未改変） | 管理 |
| `art/prompts/_preamble.txt` | 全ショット共通のキャラクター指定 | 管理 |
| `art/prompts/<id>.txt` | ショットごとの指示 | 管理 |
| `art/gen/<id>.png` | Codex CLI の生成原本（1672×941 横長 / 1024×1536 縦長） | 管理 |
| `art/cutout/` | 背景透過の中間ファイル | 無視（再生成可） |
| `art/logs/` | Codex CLI の実行ログ | 無視 |
| `public/images/` | 配信用 WebP（`<id>.webp` ≤1920px、`.s.webp` ≤1024px、`.depth.webp` 奥行き、`.edge.webp` 輪郭距離） | 管理 |

## 生成
```sh
scripts/art/gen.sh k04_window                         # 基準画像を参照に1枚生成
scripts/art/gen.sh k10_empty art/gen/k00_title.png    # 追加の参照画像を渡す
```
- 実環境で確認したコマンド：`codex exec -m gpt-6.1-sol -c model_reasoning_effort=low -s workspace-write -C <repo> -i <参照画像> -`（プロンプトは標準入力）。
- 設定の既定モデル（gpt-6.2-astra / gpt-6.2-sol）は ChatGPT アカウントでは「not supported」となったため、`gpt-6.1-sol` を使用（`CODEX_MODEL` で変更可）。
- 生成物はすべて目視確認し、顔・髪・衣装の一致しないもの、文字や枠が入ったものは再生成した。

## 加工（`scripts/art/build_assets.py`）
1. WebP 変換（2サイズ）。
2. 奥行き：Depth-Anything-V2-Small → ガウスぼかし → `.depth.webp`（2.5D 視差の頂点変位に使用）。
3. 切り抜き（c00_ref, c01–c03）：rembg `isnet-anime` のソフトマット → アルファのレベル補正（8–235）→ 縁の色にじみ除去 → 距離変換で `.edge.webp`（粒子化の順序と輪郭の揺らぎに使用）。
4. 透過の検証：`analysis/alpha_report.json`。透明・不透明・中間の各画素の割合と、画像外周のアルファの最大値を記録。市松模様の焼き込みがないことを目視でも確認済み。
   - `c00_ref` は外周アルファの最大値が 255。基準画像は人物の下端が画面の外で切れているためで、描画側（`CutoutLayer` の `uBottom`）で下端をフェードさせている。

## 素材一覧
| ID | 用途（ショット） |
| --- | --- |
| k00_title | タイトル、s01 |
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
