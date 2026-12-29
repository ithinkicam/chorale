#!/bin/sh
set -eu
repo=$(cd "$(dirname "$0")/.." && pwd)
dest="$HOME/.config/herdr-app/mods"
for mod in "$repo"/mods/*/; do
  name=$(basename "$mod")
  mkdir -p "$dest/$name"
  cp -R "$mod" "$dest/$name/"
  cp "$repo"/shared/*.js "$dest/$name/"
  cp "$repo"/shared/conversation/conversation.js "$dest/$name/"
  herdr-app check "$dest/$name"
done
