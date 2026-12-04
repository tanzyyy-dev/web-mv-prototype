"""Constant 70 BPM grid: fit phase on onset strength, choose downbeat by low-band onsets
and harmonic (chroma) change. usage: python beat_grid.py song.wav lyrics_aligned.json out.json
"""
import json, sys
import numpy as np, librosa
y, sr = librosa.load(sys.argv[1], sr=22050, mono=True)
lyr = json.load(open(sys.argv[2]))
hop = 64
fps = sr / hop
oenv = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop, aggregate=np.median)
dur = len(y) / sr
best = None
for bpm in np.arange(69.8, 70.21, 0.01):
    T = 60 / bpm
    for ph in np.arange(0, T, 0.005):
        idx = ((ph + np.arange(0, dur / T) * T) * fps).astype(int)
        idx = idx[idx < len(oenv)]
        s = oenv[idx].mean()
        if best is None or s > best[0]: best = (s, bpm, ph)
_, bpm, ph = best
T = 60 / bpm
print(f"best bpm {bpm:.2f} phase {ph:.3f}")
beats = ph + np.arange(0, dur / T) * T
# downbeat: chroma novelty + low onset at beat positions
C = librosa.feature.chroma_cqt(y=y, sr=sr, hop_length=512)
ct = librosa.frames_to_time(np.arange(C.shape[1]), sr=sr, hop_length=512)
S = np.abs(librosa.stft(y, n_fft=2048, hop_length=hop))
f = librosa.fft_frequencies(sr=sr, n_fft=2048)
low = S[f < 120].sum(0); lo_on = np.maximum(0, np.diff(low, prepend=low[0]))
sc = np.zeros(4)
for i, b in enumerate(beats):
    j = np.searchsorted(ct, b)
    if 2 < j < C.shape[1] - 3:
        nov = np.linalg.norm(C[:, j:j + 3].mean(1) - C[:, j - 3:j].mean(1))
    else: nov = 0
    k = int(b * fps)
    sc[i % 4] += nov + lo_on[max(0, k - 2):k + 3].max() / lo_on.max() * 2 if k < len(lo_on) else 0
print("downbeat scores", np.round(sc / sc.max(), 3))
d = int(np.argmax(sc))
db = beats[d::4]
starts = np.array([l["start"] for l in lyr])
print("line starts in beats relative to downbeat:", np.round(((starts - db[0]) / T) % 4, 2))
json.dump({"bpm": round(float(bpm), 2), "beatPeriod": round(T, 5), "firstBeat": round(float(beats[0]), 3),
           "firstDownbeat": round(float(db[0]), 3), "beatsPerBar": 4,
           "beats": [round(float(x), 3) for x in beats], "downbeats": [round(float(x), 3) for x in db]},
          open(sys.argv[3], "w"))
print("downbeats:", np.round(db[:12], 2), "...")
