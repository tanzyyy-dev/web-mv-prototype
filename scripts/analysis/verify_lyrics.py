"""Snap line starts to vocal-stem onsets, then verify each start by re-transcribing
a short clip [start-0.05, start+2.2] and checking it begins with the line's first chars.
usage: python verify_lyrics.py vocals.wav lyrics_aligned.json out.json
"""
import json, sys, re, difflib
import numpy as np, librosa, soundfile as sf, mlx_whisper

voc, inp, out = sys.argv[1:4]
L = json.load(open(inp))
y, sr = librosa.load(voc, sr=16000, mono=True)
on = librosa.onset.onset_detect(y=y, sr=sr, hop_length=160, units="time", backtrack=True, delta=0.08)
oenv = librosa.onset.onset_strength(y=y, sr=sr, hop_length=160)
norm = lambda s: re.sub(r"[\s　、。]", "", s)

def head_score(t, text, span=2.2):
    a = max(0, int((t - 0.05) * sr)); b = int((t + span) * sr)
    r = mlx_whisper.transcribe(y[a:b].astype(np.float32), path_or_hf_repo="mlx-community/whisper-large-v3-mlx",
                               language="ja", condition_on_previous_text=False, initial_prompt=text)
    hyp = norm(r["text"])
    ref = norm(text)[:max(3, int(len(norm(text)) * 0.45))]
    # score: similarity of the beginning of hyp to the beginning of the line
    return difflib.SequenceMatcher(None, ref, hyp[:len(ref) + 1]).ratio(), hyp

for i, l in enumerate(L):
    t0 = l["start"]
    cand = [o for o in on if abs(o - t0) <= 0.45]
    snapped = min(cand, key=lambda o: abs(o - t0)) if cand else t0
    tried = []
    for t in sorted({round(t0, 2), round(snapped, 2), round(l["whisperStart"], 2)}):
        sc, hyp = head_score(t, l["text"])
        tried.append((sc, t, hyp))
    # prefer the latest candidate that still has a near-best head score (avoids early starts)
    best = max(x[0] for x in tried)
    ok = [x for x in tried if x[0] >= best - 0.05]
    sc, t, hyp = max(ok, key=lambda x: x[1])
    l["start"] = t
    l["verifyScore"] = round(sc, 2)
    l["verifyHead"] = hyp[:12]
    if sc >= 0.75: l["confidence"] = "measured"
    elif sc >= 0.5: l["confidence"] = "estimated"
    else: l["confidence"] = "low"
    print(f'{t:7.2f} (was {t0:7.2f}) score {sc:.2f} {l["confidence"]:9} {l["text"]} | {hyp[:14]}', flush=True)
# ends: never overlap next line start
for a, b in zip(L, L[1:]):
    a["end"] = round(min(a["end"], b["start"] - 0.05), 2)
json.dump(L, open(out, "w"), ensure_ascii=False, indent=1)
