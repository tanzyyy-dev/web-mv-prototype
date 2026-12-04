"""Subset Shippori Mincho (SIL OFL 1.1) to the characters this piece uses -> public/fonts/*.woff2
usage: python scripts/build_font.py <dir with ShipporiMincho-*.ttf>
Font source: https://github.com/google/fonts/tree/main/ofl/shipporimincho
"""
import json, sys, re
from pathlib import Path
from fontTools import subset

ROOT = Path(__file__).resolve().parents[1]
src = Path(sys.argv[1])
text = set()
data = json.loads((ROOT / "src/data/music.json").read_text())
for l in data["lyrics"]: text |= set(l["text"])
for f in ["index.html", "src/main.ts", "src/ui/lyrics.ts"]:
    s = (ROOT / f).read_text()
    text |= set(re.sub(r"[\x00-\x7f]", "", s))
text |= set("0123456789:：、。…ー・／ abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ()（）!?！？「」『』─—'\"")
chars = "".join(sorted(text))
(ROOT / "public/fonts").mkdir(parents=True, exist_ok=True)
for w, name in [("Medium", "500"), ("SemiBold", "600")]:
    opts = subset.Options(); opts.flavor = "woff2"; opts.layout_features = ["*"]; opts.name_IDs = ["*"]; opts.notdef_outline = True
    font = subset.load_font(str(src / f"ShipporiMincho-{w}.ttf"), opts)
    sub = subset.Subsetter(opts); sub.populate(text=chars); sub.subset(font)
    out = ROOT / f"public/fonts/mv-mincho-{name}.woff2"
    subset.save_font(font, str(out), opts)
    print(out.name, out.stat().st_size, "bytes,", len(chars), "chars")
