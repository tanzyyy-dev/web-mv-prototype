#!/bin/zsh
# usage: scripts/art/edit_bg.sh <id>
# Asks Codex CLI to repaint ONLY the background of art/gen/<id>.png as flat chroma green, keeping the
# character identical, and saves art/gen/<id>.green.png (input for chroma keying in build_assets.py).
# Why: black clothing on the original dark-navy background could not be separated reliably by rembg.
set -e
cd "$(dirname $0)/../.."
id=$1
mkdir -p art/logs
{
  echo "Edit the attached image (an anime character illustration). Keep the character EXACTLY as she is: same pose, face, expression, hair strands, clothing, colours, lighting and framing, same canvas size and position."
  echo "Change ONLY the background: replace it with a perfectly flat, uniform chroma-key green (#00B140), no gradient, no shadow, no floor, no glow, no particles. Do not add green light or green reflections onto the character. Keep thin hair strands visible against the green."
  echo "No text, no frame, no watermark."
  echo "After generating, save the final image as PNG to: art/gen/$id.green.png (relative to the current working directory). Overwrite if it exists. Do not create or edit any other files."
} | codex exec -m ${CODEX_MODEL:-gpt-6.1-sol} -c model_reasoning_effort=low -s workspace-write -C "$PWD" -i art/gen/$id.png -i art/ref/heroine_ref.png - > art/logs/$id.green.log 2>&1
test -f art/gen/$id.green.png && echo "OK $id" || echo "FAIL $id"
