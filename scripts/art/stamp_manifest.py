"""Write a short content hash ("v") into each src/data/images.json entry.
The loader appends it as ?v=... so browsers never reuse a cached older version of an image
(the loader fetches with cache: 'force-cache'). Run after build_assets.py (it calls this itself)."""
import hashlib, json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MAN = ROOT / "src/data/images.json"
m = json.loads(MAN.read_text())
for e in m.values():
    h = hashlib.sha1()
    for k in ("src", "mid", "small", "depth", "edge"):
        if k in e: h.update((ROOT / "public/images" / e[k]).read_bytes())
    e["v"] = h.hexdigest()[:10]
MAN.write_text(json.dumps(dict(sorted(m.items())), indent=1))
print("stamped", len(m))
