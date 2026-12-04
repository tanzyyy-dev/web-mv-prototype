"""Tempo / beats / energy / band envelopes / vocal activity.
usage: python analyze_music.py song.wav vocals.wav out.json
"""
import json, sys
import numpy as np, librosa

song, voc, out = sys.argv[1:4]
y, sr = librosa.load(song, sr=22050, mono=True)
dur = len(y) / sr
tempo, beats = librosa.beat.beat_track(y=y, sr=sr, units="time", tightness=120)
oenv = librosa.onset.onset_strength(y=y, sr=sr)
tg = librosa.feature.tempogram(onset_envelope=oenv, sr=sr)
glob = librosa.feature.tempo(onset_envelope=oenv, sr=sr, aggregate=np.median)
print("tempo beat_track", tempo, "tempo median", glob, "nbeats", len(beats))
ib = np.diff(beats); print("IBI median", np.median(ib), "std", np.std(ib))

# envelopes at 20 Hz
fps = 20
hop = sr // fps
S = np.abs(librosa.stft(y, n_fft=2048, hop_length=hop))
freqs = librosa.fft_frequencies(sr=sr, n_fft=2048)
def band(lo, hi):
    m = (freqs >= lo) & (freqs < hi)
    v = S[m].mean(0); v = librosa.amplitude_to_db(v, ref=np.max(v))
    v = np.clip((v + 50) / 50, 0, 1); return v
rms = librosa.feature.rms(y=y, frame_length=2048, hop_length=hop)[0]
rdb = librosa.amplitude_to_db(rms, ref=np.max(rms))
loud = np.clip((rdb + 40) / 40, 0, 1)
yv, _ = librosa.load(voc, sr=22050, mono=True)
vr = librosa.feature.rms(y=yv, frame_length=2048, hop_length=hop)[0]
vdb = librosa.amplitude_to_db(vr, ref=np.max(vr))
vocal = np.clip((vdb + 40) / 40, 0, 1)
n = min(len(loud), S.shape[1], len(vocal))
env = {"fps": fps, "loudness": loud[:n], "low": band(20, 200)[:n], "mid": band(200, 2000)[:n],
       "high": band(4000, 11000)[:n], "vocal": vocal[:n]}
# smoothed loudness per 2 s for overview
sm = np.convolve(loud[:n], np.ones(40) / 40, mode="same")
for t in range(0, int(dur), 4):
    print(f"{t:4d}s loud {sm[t*fps]:.2f} low {env['low'][t*fps]:.2f} high {env['high'][t*fps]:.2f} voc {np.mean(vocal[t*fps:(t+4)*fps]):.2f}")
# novelty-based segment boundaries (chroma + mfcc)
hopb = 512
C = librosa.feature.chroma_cqt(y=y, sr=sr, hop_length=hopb)
M = librosa.feature.mfcc(y=y, sr=sr, hop_length=hopb, n_mfcc=13)
F = np.vstack([librosa.util.normalize(C), librosa.util.normalize(M)])
bfr = librosa.time_to_frames(beats, sr=sr, hop_length=hopb)
Fs = librosa.util.sync(F, bfr)
bounds = librosa.segment.agglomerative(Fs, 16)
bt = librosa.frames_to_time(librosa.util.fix_frames(bfr)[bounds], sr=sr, hop_length=hopb)
print("agglomerative boundaries", np.round(bt, 2))
json.dump({"duration": dur, "tempo": float(np.atleast_1d(tempo)[0]), "beats": [round(float(b), 3) for b in beats],
           "segmentBoundaries": [round(float(b), 2) for b in bt],
           "envelope": {k: ([round(float(x), 3) for x in v] if not isinstance(v, int) else v) for k, v in env.items()}},
          open(out, "w"))
