#!/bin/zsh
# usage: scripts/art/gen_detail.sh <id>
# The figure in some wide shots is tiny (k00: face ~35px) and the camera starts close on it, so the
# eyes and hair looked rough however well the whole frame was upscaled. Codex redraws ONLY a 2:3 crop
# around the figure (art/gen/<id>.detail_in.png, cut by build_detail.py) at full detail; the result is
# aligned back onto the crop and drawn by the shader as a feathered inset (PhotoLayer uDetail).
set -e
cd "$(dirname $0)/../.."
id=$1
mkdir -p art/logs
{
  echo "The first image is a crop around a small figure taken from a wide anime illustration; at this size she is blurry. Redraw this exact image at full detail, as a sharp high-resolution anime illustration."
  echo "Keep EVERYTHING in the same place: same canvas framing, same pose, same position and size of the character in the frame, same silhouette, same background (dark navy with faint stars, the thin floor horizon, her reflection on the floor), same lighting, same colours, same small glowing orb above her hands."
  echo "Add only detail: clean crisp line art, calm natural eyes (cyan irises with normal highlights, the eyes must NOT glow), defined silver hair strands, black high-neck zip top with long sleeves, white to pale-cyan dress with fabric folds, slender fingers."
  echo "The second image is the official character design: match her face, hair and outfit to it."
  echo "No text, no frame, no watermark. Same aspect ratio as the first image (portrait 2:3)."
  echo "After generating, save the final image as PNG to: art/gen/$id.detail.png (relative to the current working directory). Overwrite if it exists. Do not create or edit any other files."
} | codex exec -m ${CODEX_MODEL:-gpt-6.1-sol} -c model_reasoning_effort=low -s workspace-write -C "$PWD" -i art/gen/$id.detail_in.png -i art/ref/heroine_ref.png - > art/logs/$id.detail.log 2>&1
test -f art/gen/$id.detail.png && echo "OK $id" || echo "FAIL $id"
