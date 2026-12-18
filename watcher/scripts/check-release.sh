#!/bin/sh
# For the app's "Bundle watcher" build phase (the Release build): the
# signed release.json must be for this manifest.json, byte for byte, or the
# build stops, so a release.json left from another build never ships with a
# manifest it doesn't sign (setup then couldn't install). macOS's own tools,
# no Node, so Xcode runs it as it is:
#   sh watcher/scripts/check-release.sh <folder with release.json and manifest.json>
d=${1:-.}
if [ ! -s "$d/release.json" ] || [ ! -s "$d/manifest.json" ]; then
  echo "error: $d needs release.json and manifest.json (build with: node watcher/scripts/build.mjs --sign)" >&2
  exit 1
fi
if ! plutil -extract manifest raw -o - "$d/release.json" 2>/dev/null | base64 -D 2>/dev/null | cmp -s - "$d/manifest.json"; then
  echo "error: $d/release.json isn't for this manifest.json; build again with: node watcher/scripts/build.mjs --sign" >&2
  exit 1
fi
