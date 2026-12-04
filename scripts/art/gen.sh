#!/bin/zsh
# usage: scripts/art/gen.sh <id> [extra reference images...]
# Generates art/gen/<id>.png with Codex CLI's built-in image generation, using
# art/ref/heroine_ref.png as the character reference and art/prompts/<id>.txt as the shot description.
set -e
cd "$(dirname $0)/../.."
id=$1; shift
refs=(-i art/ref/heroine_ref.png)
for r in "$@"; do refs+=(-i "$r"); done
mkdir -p art/logs
{
  cat art/prompts/_preamble.txt
  echo
  cat art/prompts/$id.txt
  echo
  echo "After generating, save the final image as PNG to: art/gen/$id.png (relative to the current working directory). Overwrite if it exists. Do not create or edit any other files."
} | codex exec -m ${CODEX_MODEL:-gpt-6.1-sol} -c model_reasoning_effort=low -s workspace-write -C "$PWD" "${refs[@]}" - > art/logs/$id.log 2>&1
test -f art/gen/$id.png && echo "OK $id" || echo "FAIL $id"
