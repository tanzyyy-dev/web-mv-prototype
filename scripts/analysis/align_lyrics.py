"""Align embedded (ID3) lyrics to Whisper word timestamps, refine with vocal-stem energy.
usage: python align_lyrics.py song.mp3 whisper.json vocals.wav out.json
Output per line: start/end (s), confidence, method.
"""
import json, sys, subprocess, difflib, re
import numpy as np, librosa

mp3, wj, voc, out = sys.argv[1:5]
tags = json.loads(subprocess.check_output(["ffprobe", "-v", "quiet", "-print_format", "json", "-show_format", mp3]))
raw = tags["format"]["tags"]
lyr = next(v for k, v in raw.items() if k.lower().startswith("lyrics"))
lines, section = [], None
for l in lyr.splitlines():
    l = l.strip()
    if not l: continue
    if l.startswith("["):
        section = l.strip("[]"); continue
    lines.append({"section": section, "text": l})

W = json.load(open(wj))
chars = []  # (char, start, end, prob)
for seg in W["segments"]:
    for w in seg.get("words", []):
        t = re.sub(r"\s", "", w["word"])
        n = max(len(t), 1)
        for i, c in enumerate(t):
            a = w["start"] + (w["end"] - w["start"]) * i / n
            b = w["start"] + (w["end"] - w["start"]) * (i + 1) / n
            chars.append((c, a, b, w.get("probability", 0)))
hyp = "".join(c[0] for c in chars)
norm = lambda s: re.sub(r"[\s　、。]", "", s)
ref = ""; owner = []
for i, l in enumerate(lines):
    t = norm(l["text"]); ref += t; owner += [i] * len(t)
sm = difflib.SequenceMatcher(None, ref, hyp, autojunk=False)
hit = {}
for a, b, n in sm.get_matching_blocks():
    for k in range(n):
        hit.setdefault(owner[a + k], []).append(chars[b + k])

# vocal energy for refinement
y, sr = librosa.load(voc, sr=22050, mono=True)
hop = 220
rms = librosa.feature.rms(y=y, hop_length=hop)[0]
rdb = librosa.amplitude_to_db(rms, ref=np.max)
tt = librosa.frames_to_time(np.arange(len(rms)), sr=sr, hop_length=hop)
active = rdb > -38

def refine_start(t):
    # move to the first active frame within [t-0.35, t+0.15] after a silent frame
    i0, i1 = np.searchsorted(tt, [t - 0.35, t + 0.15])
    for i in range(i0, i1):
        if active[i] and (i == 0 or not active[i - 1]):
            return float(tt[i])
    return t

def refine_end(t):
    i = np.searchsorted(tt, t)
    j = i
    while j < len(active) - 1 and active[j] and tt[j] < t + 0.8:
        j += 1
    return float(tt[j])

res = []
for i, l in enumerate(lines):
    h = hit.get(i, [])
    cov = len(h) / max(len(norm(l["text"])), 1)
    if h:
        s0, e0 = h[0][1], h[-1][2]
        s, e = refine_start(s0), refine_end(e0)
        res.append({**l, "start": round(s, 2), "end": round(e, 2), "whisperStart": round(s0, 2),
                    "whisperEnd": round(e0, 2), "coverage": round(cov, 2),
                    "confidence": "measured" if cov >= 0.6 else ("estimated" if cov >= 0.3 else "low")})
    else:
        res.append({**l, "start": None, "end": None, "coverage": 0, "confidence": "unaligned"})
json.dump(res, open(out, "w"), ensure_ascii=False, indent=1)
for r in res:
    print(f'{str(r["start"]):>7} {str(r["end"]):>7} {r["coverage"]:4} {r["confidence"]:9} [{r["section"][:10]}] {r["text"]}')
