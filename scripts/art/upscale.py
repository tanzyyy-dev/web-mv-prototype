"""2x super-resolution for the generated illustrations (production time only).

usage: python scripts/art/upscale.py <model.pth> <in.png> <out.png> [scale=2]

Runs an anime-line-art ESRGAN model (Real-ESRGAN x4plus_anime_6B, BSD-3) at 4x through spandrel,
then downsamples with Lanczos to the target scale: the 4x->2x reduction keeps the line work crisp
and removes the model's own over-sharpening. Alpha (if any) is upscaled with Lanczos separately.
"""
import sys
import numpy as np
import torch
from PIL import Image
from spandrel import ModelLoader

model_path, src, dst = sys.argv[1:4]
scale = float(sys.argv[4]) if len(sys.argv) > 4 else 2.0
dev = 'mps' if torch.backends.mps.is_available() else 'cpu'
model = ModelLoader().load_from_file(model_path).to(dev).eval()

img = Image.open(src)
alpha = img.getchannel('A') if img.mode == 'RGBA' else None
rgb = np.asarray(img.convert('RGB')).astype(np.float32) / 255.0
H, W = rgb.shape[:2]
S = model.scale
TILE, PAD = 384, 24
out = np.zeros((H * S, W * S, 3), np.float32)
with torch.no_grad():
    for y in range(0, H, TILE):
        for x in range(0, W, TILE):
            y0, x0 = max(0, y - PAD), max(0, x - PAD)
            y1, x1 = min(H, y + TILE + PAD), min(W, x + TILE + PAD)
            t = torch.from_numpy(rgb[y0:y1, x0:x1]).permute(2, 0, 1)[None].to(dev)
            r = model(t)[0].clamp(0, 1).permute(1, 2, 0).cpu().numpy()
            ty, tx = (y - y0) * S, (x - x0) * S
            h, w = min(TILE, H - y) * S, min(TILE, W - x) * S
            out[y * S:y * S + h, x * S:x * S + w] = r[ty:ty + h, tx:tx + w]
big = Image.fromarray((out * 255 + 0.5).astype(np.uint8))
size = (round(W * scale), round(H * scale))
res = big.resize(size, Image.LANCZOS)
if alpha is not None:
    res.putalpha(alpha.resize(size, Image.LANCZOS))
res.save(dst)
print(dst, res.size)
