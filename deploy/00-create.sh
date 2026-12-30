#!/usr/bin/env bash
# The two Sprites. Creating and running them is billed: the owner's decision.
source "$(dirname "$0")/env.sh"

exists() { fly sprites list -o "$ORG" -q | grep -x "$1" >/dev/null; }

exists "$CONTROL" || fly sprites create -o "$ORG" "$CONTROL" --label controller --max-cpus 2 --max-ram-gb 2 --skip-console
exists "$RUNNER" || fly sprites create -o "$ORG" "$RUNNER" --label worker --max-cpus 4 --max-ram-gb 4 --skip-console

# A monthly cap on each, under one dollar together. Cold storage is outside it.
fly sprites spend-limit set -o "$ORG" "$CONTROL" 0.40
fly sprites spend-limit set -o "$ORG" "$RUNNER" 0.55
