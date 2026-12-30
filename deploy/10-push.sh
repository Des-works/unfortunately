#!/usr/bin/env bash
# Puts the committed code on both Sprites. The runner goes back to its old clean
# checkpoint first, so the next one is not taken on top of strangers' pages.
source "$(dirname "$0")/env.sh"

old=$(clean_checkpoint)
if [ -n "$old" ]; then fly sprites restore -o "$ORG" -s "$RUNNER" --yes "$old"; fi

bundle=$(mktemp -d)
trap 'rm -rf "$bundle"' EXIT
git -C "$REPO" archive --format=tar.gz -o "$bundle/app.tar.gz" HEAD src public deploy/sprite package.json package-lock.json
git -C "$REPO" rev-parse --short HEAD > "$bundle/rev"

for sprite in "$CONTROL" "$RUNNER"; do
  fly sprites file push -o "$ORG" -s "$sprite" -p "$(local_path "$bundle/app.tar.gz")" "$(local_path "$bundle/rev")" /tmp/uf/
  on "$sprite" "sudo mkdir -p $APP && sudo chown -R sprite: $APP && rm -rf $APP/src $APP/public $APP/deploy && tar -xzf /tmp/uf/app.tar.gz -C $APP && cp /tmp/uf/rev $APP/rev"
done
