"""Transcribe separated vocals with mlx-whisper (word timestamps).
usage: python transcribe.py vocals.wav out.json
"""
import json, sys
import mlx_whisper

src, out = sys.argv[1], sys.argv[2]
res = mlx_whisper.transcribe(
    src,
    path_or_hf_repo="mlx-community/whisper-large-v3-mlx",
    language="ja",
    word_timestamps=True,
    condition_on_previous_text=False,
    no_speech_threshold=0.4,
    initial_prompt="名前もない夜の隅で 君の声を待っていた",
)
json.dump(res, open(out, "w"), ensure_ascii=False, indent=1)
for s in res["segments"]:
    print(f'{s["start"]:7.2f} {s["end"]:7.2f} {s["text"]}')
