#!/usr/bin/env bash
# Build the collectible toys + ball in models/toys/ from the original scans.
#   - hole-free simplification (meshoptimizer, locked borders) in toy-hq.mjs
#   - textures resized/re-encoded in toy-tex.mjs (separate process: see that file)
# One model at a time in Node (single core), so it's light on the machine.
#
# Usage:  SCANS=/path/to/scans bash pipeline/make_toys_hq.sh [name ...]
#   SCANS: folder with the source scans (<name>.glb). They're large and not in this repo.
#   Needs: cd pipeline && npm install
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(dirname "$HERE")"
: "${SCANS:?set SCANS to the folder holding the source scans (e.g. basketball.glb)}"
TMP="$HERE/.cache/toys"
mkdir -p "$TMP" "$ROOT/models/toys"
names=("$@")
[ ${#names[@]} -eq 0 ] && names=(grimmaceround grimmacethin orangerat plushrat rilakkuma squishmellow smallcatplush basketball)
for n in "${names[@]}"; do
  tris=80000; tex=1024
  [ "$n" = basketball ] && { tris=60000; tex=2048; }    # the ball is seen up close and rolls: sharper texture
  node "$HERE/toy-hq.mjs" "$SCANS/$n.glb" "$TMP/${n}_geo.glb" --tris $tris 2>&1 | grep -E "^TOY|Error" &&
  node "$HERE/toy-tex.mjs" "$TMP/${n}_geo.glb" "$ROOT/models/toys/$n.glb" --tex $tex 2>&1 | grep -E "^TEX|Error"
  rm -f "$TMP/${n}_geo.glb"
done
ls -la "$ROOT/models/toys"
