"""Asset pipeline: art/gen + art/ref  ->  public/images
 - k*  : full-frame shots -> WebP (L: <=1920w, S: <=1024w) + depth map (Depth Anything V2 Small)
 - c*  : cutouts -> background removed (rembg isnet-anime) -> true-alpha WebP + edge map
 - ref : the official reference -> shot with depth (closeup) and cutout
 - atlas: memory fragments atlas from crops of shots
Writes src/data/images.json and analysis/alpha_report.json (alpha verification).
usage: python build_assets.py [ids...]
"""
import json, sys, os
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[2]
GEN, OUT = ROOT / "art/gen", ROOT / "public/images"
CUT = ROOT / "art/cutout"  # intermediate RGBA PNG masters (kept for inspection)
OUT.mkdir(parents=True, exist_ok=True); CUT.mkdir(parents=True, exist_ok=True)
only = set(sys.argv[1:])

_depth = None
def depth_of(img: Image.Image) -> Image.Image:
    global _depth
    if _depth is None:
        from transformers import pipeline
        _depth = pipeline("depth-estimation", model="depth-anything/Depth-Anything-V2-Small-hf")
    d = np.array(_depth(img.convert("RGB"))["depth"].resize(img.size, Image.BICUBIC)).astype(np.float32)
    d = (d - d.min()) / (np.ptp(d) + 1e-6)  # 1 = near
    d = ndimage.gaussian_filter(d, 2.0)  # soften edges to reduce rubber-sheet tearing
    return Image.fromarray((d * 255).astype(np.uint8), "L")

def save(img, name, w, q=86, lossless=False):
    im = img.copy()
    if im.width > w: im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
    im.save(OUT / name, "WEBP", quality=q, method=6, lossless=lossless)
    return im.size

_rem = None
def cutout(img):
    global _rem
    from rembg import remove, new_session
    if _rem is None: _rem = new_session("isnet-anime")
    out = remove(img.convert("RGB"), session=_rem, post_process_mask=False)
    arr = np.array(out)
    a = arr[..., 3].astype(np.float32)
    arr[..., 3] = np.clip((a - 8) / (235 - 8) * 255, 0, 255).astype(np.uint8)  # levels: solid interior, soft hair edge
    return Image.fromarray(arr, "RGBA")

def verify_alpha(a: np.ndarray):
    h, w = a.shape
    border = np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]])
    return {"transparentPct": round(float((a == 0).mean() * 100), 1), "opaquePct": round(float((a == 255).mean() * 100), 1),
            "partialPct": round(float(((a > 0) & (a < 255)).mean() * 100), 1),
            "borderMaxAlpha": int(border.max()), "ok": bool((a == 0).mean() > 0.2 and (a == 255).mean() > 0.1)}

MAN = ROOT / "src/data/images.json"
manifest = json.loads(MAN.read_text()) if MAN.exists() else {}
report_p = ROOT / "analysis/alpha_report.json"
report = json.loads(report_p.read_text()) if report_p.exists() else {}

shots = sorted(p.stem for p in GEN.glob("k*.png")) + ["ref"]
for sid in shots:
    if only and sid not in only: continue
    src = ROOT / "art/ref/heroine_ref.png" if sid == "ref" else GEN / f"{sid}.png"
    img = Image.open(src).convert("RGB")
    L = save(img, f"{sid}.webp", 1920); S = save(img, f"{sid}.s.webp", 1024, q=82)
    save(depth_of(img), f"{sid}.depth.webp", 960, q=90)
    manifest[sid] = {"type": "shot", "src": f"{sid}.webp", "small": f"{sid}.s.webp", "depth": f"{sid}.depth.webp",
                     "w": L[0], "h": L[1], "aspect": round(img.width / img.height, 4)}
    print("shot", sid, L, flush=True)

for sid in sorted(p.stem for p in GEN.glob("c*.png")) + ["c00_ref"]:
    if only and sid not in only: continue
    src = ROOT / "art/ref/heroine_ref.png" if sid == "c00_ref" else GEN / f"{sid}.png"
    rgba = cutout(Image.open(src))
    a = np.array(rgba)[..., 3]
    ys, xs = np.where(a > 8)
    pad = 24
    box = (max(0, xs.min() - pad), max(0, ys.min() - pad), min(a.shape[1], xs.max() + pad), min(a.shape[0], ys.max() + pad))
    rgba = rgba.crop(box)
    # de-fringe: pull colour of semi-transparent edge pixels from the opaque interior to avoid dark halos
    arr = np.array(rgba).astype(np.float32); al = arr[..., 3] / 255
    solid = al > 0.95
    if solid.any():
        idx = ndimage.distance_transform_edt(~solid, return_distances=False, return_indices=True)
        fill = arr[idx[0], idx[1], :3]
        edge = (al > 0) & ~solid
        arr[edge, :3] = arr[edge, :3] * 0.5 + fill[edge] * 0.5
    rgba = Image.fromarray(arr.clip(0, 255).astype(np.uint8), "RGBA")
    rgba.save(CUT / f"{sid}.png")
    a = np.array(rgba)[..., 3]
    report[sid] = verify_alpha(a)
    # edge map: 0 at silhouette edge -> 1 deep inside (used for hair/hem flutter + dissolve order)
    inner = ndimage.distance_transform_edt(a > 127); inner = np.clip(inner / (0.06 * max(a.shape)), 0, 1)
    save(Image.fromarray((inner * 255).astype(np.uint8), "L"), f"{sid}.edge.webp", 768, q=90)
    L = save(rgba, f"{sid}.webp", 1400, q=90); S = save(rgba, f"{sid}.s.webp", 800, q=86)
    manifest[sid] = {"type": "cutout", "src": f"{sid}.webp", "small": f"{sid}.s.webp", "edge": f"{sid}.edge.webp",
                     "w": L[0], "h": L[1], "aspect": round(rgba.width / rgba.height, 4)}
    print("cutout", sid, L, report[sid], flush=True)

MAN.write_text(json.dumps(dict(sorted(manifest.items())), indent=1))
report_p.write_text(json.dumps(report, indent=1))
