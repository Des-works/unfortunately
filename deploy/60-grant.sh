#!/usr/bin/env bash
# Lets the control, and only it, call the runner's service.
source "$(dirname "$0")/env.sh"

if fly sprites grants list -o "$ORG" --service run --json | pick "$ALL all(d).some(o=>o.id==='ctl-run')||undefined" | grep -q true; then
  echo "grant ctl-run is already there"
else
  fly sprites grants create -o "$ORG" ctl-run --service run --source-label controller --target-label worker --description "control calls the runner"
fi

cat <<TEXT

Two connectors are made by the owner, once, in the Fly dashboard. Both limited
to Sprites with the label controller. Keys go into the connector, never here.
  1. OpenRouter, for the opinion desk.
  2. A custom API, base https://api.sprites.dev, holding a scoped token for the
     runner only, with read and restore (docs: sprites-2/scoped-tokens). Allow
     only POST /v1/sprites/$RUNNER/restore in its policy.
Then run 70-configure.sh with RESET_GATEWAY set to the custom connector's
gateway_base_url:
  fly sprites connectors list -o $ORG -s $CONTROL --json
TEXT
