"""Build src/data/music.json (runtime data) from analysis outputs + manual corrections.
usage: python build_timeline.py analysis/lyrics_verified_auto.json analysis/beat_grid.json <analysis.json> src/data/music.json
"""
import json, sys, base64
import numpy as np
lyr = json.load(open(sys.argv[1])); grid = json.load(open(sys.argv[2])); an = json.load(open(sys.argv[3]))

# Manual corrections, verified by re-transcribing short clips (see docs/music-analysis.md)
fix = {"宝物に変わっていた": (36.40, "measured"), "どうか忘れないで": (80.45, "estimated")}
for l in lyr:
    if l["text"] in fix:
        l["start"], l["confidence"] = fix[l["text"]]
for a, b in zip(lyr, lyr[1:]):
    a["end"] = round(min(a["end"], b["start"] - 0.05), 2)
lyr[-1]["end"] = 247.4  # vocal-stem activity ends 247.38

sections = [  # boundaries: first sung line of each section (measured) / energy changes (measured)
    ("intro", "Intro", 0.0, 12.35),
    ("verse1", "Verse 1", 12.35, 39.57),
    ("pre1", "Pre-Chorus 1", 39.57, 55.66),
    ("chorus1", "Chorus 1", 55.66, 84.40),
    ("inter", "Instrumental", 84.40, 109.58),
    ("verse2", "Verse 2", 109.58, 124.92),
    ("pre2", "Pre-Chorus 2", 124.92, 141.50),
    ("chorus2", "Chorus 2", 141.50, 170.02),
    ("bridge", "Bridge", 170.02, 197.52),
    ("final", "Final Chorus", 197.52, 226.10),
    ("outro", "Outro", 226.10, 247.30),
    ("swell", "Outro swell", 247.30, 261.00),
    ("fade", "Fade out", 261.00, round(an["duration"], 2)),
]
env = an["envelope"]
def q(v): return base64.b64encode(bytes(np.clip(np.round(np.array(v) * 255), 0, 255).astype(np.uint8))).decode()
out = {
    "title": "君が消えるまで、あと三分。",
    "duration": round(an["duration"], 3),
    "bpm": grid["bpm"], "beatPeriod": grid["beatPeriod"], "firstBeat": grid["firstBeat"],
    "firstDownbeat": grid["firstDownbeat"], "beatsPerBar": 4,
    "sections": [{"id": i, "label": n, "start": s, "end": e} for i, n, s, e in sections],
    "lyrics": [{"start": l["start"], "end": l["end"], "text": l["text"].replace("　", " "),
                "section": l["section"], "confidence": l["confidence"]} for l in lyr],
    "envelope": {"fps": env["fps"], **{k: q(env[k]) for k in ("loudness", "low", "mid", "high", "vocal")}},
}
json.dump(out, open(sys.argv[4], "w"), ensure_ascii=False, indent=1)
print("lines", len(out["lyrics"]), "bytes", len(json.dumps(out)))
