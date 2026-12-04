"""Detail insets: a high-detail redraw of a small region of a shot, drawn by PhotoLayer over the base
image (feathered), so close camera moves on a tiny figure stay sharp.

  1. scripts/art/build_detail.py --crop <id>      cut art/gen/<id>.detail_in.png (2:3, 1024x1536) from art/up/<id>.png
  2. scripts/art/gen_detail.sh <id>               Codex CLI redraws it -> art/gen/<id>.detail.png
  3. python scripts/art/upscale.py ... art/gen/<id>.detail.png art/up/<id>.detail.png
  4. scripts/art/build_detail.py <id>             align onto the crop (OpenCV ECC, affine), match the
                                                  low frequencies (light / background) to the base image,
                                                  write public/images/<id>_detail(.m|.s).webp + manifest

Needs opencv (cv2), numpy, Pillow. Rects are in ORIGINAL art/gen pixels (x0, y0, x1, y1).
"""
import json, sys
from pathlib import Path
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
GEN, UP, OUT = ROOT / "art/gen", ROOT / "art/up", ROOT / "public/images"
RECTS = {"k00_title": (659, 400, 1020, 941)}  # the figure, head to reflection, with dark margin
W, H = 1024, 1536

def base_crop(sid):
    src = UP / f"{sid}.png" if (UP / f"{sid}.png").exists() else GEN / f"{sid}.png"
    im = Image.open(src).convert("RGB")
    k = im.width / Image.open(GEN / f"{sid}.png").width
    x0, y0, x1, y1 = RECTS[sid]
    return im.crop((round(x0 * k), round(y0 * k), round(x1 * k), round(y1 * k)))

if sys.argv[1] == "--crop":
    sid = sys.argv[2]
    base_crop(sid).resize((W, H), Image.LANCZOS).save(GEN / f"{sid}.detail_in.png")
    print("crop", sid); sys.exit()

import cv2
sid = sys.argv[1]
ref = np.asarray(base_crop(sid).resize((W, H), Image.LANCZOS)).astype(np.float32) / 255
det_src = UP / f"{sid}.detail.png" if (UP / f"{sid}.detail.png").exists() else GEN / f"{sid}.detail.png"
det_full = np.asarray(Image.open(det_src).convert("RGB")).astype(np.float32) / 255
s = det_full.shape[1] / W  # detail resolution relative to the 1024-wide alignment grid
det = cv2.resize(det_full, (W, H), interpolation=cv2.INTER_AREA)

# align on blurred luminance (line detail differs, shapes do not)
g = lambda a: cv2.GaussianBlur(cv2.cvtColor(a, cv2.COLOR_RGB2GRAY), (0, 0), 3)
warp = np.eye(2, 3, dtype=np.float32)
crit = (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 300, 1e-6)
cc, warp = cv2.findTransformECC(g(ref), g(det), warp, cv2.MOTION_AFFINE, crit, None, 5)
print("ECC", round(cc, 4), warp.round(4).tolist())
# warp the full-resolution detail with the same transform (scaled to its pixel grid)
Ws = warp.copy(); Ws[:, 2] *= s
out = cv2.warpAffine(det_full, Ws, (det_full.shape[1], det_full.shape[0]), flags=cv2.INTER_LANCZOS4 | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REFLECT)
# low-frequency match: keep the redraw's line work, take light / background tone from the base image,
# so the inset is invisible when the camera pulls back and at its feathered border
ref_s = cv2.resize(ref, (out.shape[1], out.shape[0]), interpolation=cv2.INTER_CUBIC)
sig = 28 * s
lo = lambda a: cv2.GaussianBlur(a, (0, 0), sig)
out = np.clip(out + (lo(ref_s) - lo(out)) * 0.85, 0, 1)
check = np.abs(cv2.resize(out, (W, H), interpolation=cv2.INTER_AREA) - ref).mean()
print("mean abs diff vs base after match", round(float(check), 4))
img = Image.fromarray((out * 255 + 0.5).astype(np.uint8))

key = f"{sid}_detail"
sizes = {}
for suffix, h, q in (("", 3072, 88), (".m", 2048, 86), (".s", 1024, 82)):
    im = img if img.height <= h else img.resize((round(img.width * h / img.height), h), Image.LANCZOS)
    im.save(OUT / f"{key}{suffix}.webp", "WEBP", quality=q, method=6); sizes[suffix] = im.size
gw, gh = Image.open(GEN / f"{sid}.png").size
x0, y0, x1, y1 = RECTS[sid]
MAN = ROOT / "src/data/images.json"
m = json.loads(MAN.read_text())
m[key] = {"type": "detail", "of": sid, "src": f"{key}.webp", "mid": f"{key}.m.webp", "small": f"{key}.s.webp",
          "w": sizes[""][0], "h": sizes[""][1], "aspect": round(sizes[""][0] / sizes[""][1], 4),
          # uv rect on the base image (v grows upward, like the texture)
          "rect": [round(x0 / gw, 5), round(1 - y1 / gh, 5), round((x1 - x0) / gw, 5), round((y1 - y0) / gh, 5)]}
MAN.write_text(json.dumps(dict(sorted(m.items())), indent=1))
import runpy; runpy.run_path(str(ROOT / "scripts/art/stamp_manifest.py"))
print("detail", key, sizes, m[key]["rect"])
