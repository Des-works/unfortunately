#!/usr/bin/env bash
# Writes the control's settings and starts it. Addresses only, never a key.
# The gateway addresses are found by themselves. NO_MODEL=1 leaves the opinion
# desk closed. The address stays private unless UF_PUBLIC=1.
source "$(dirname "$0")/env.sh"

checkpoint=$(clean_checkpoint)
: "${checkpoint:?no checkpoint named clean: run 50-checkpoint.sh}"
url=$(fly sprites url -o "$ORG" "$CONTROL" | grep -o 'https://[^ ]*' | head -1)
: "${url:?could not read the control address}"
reset=$(gateway api.sprites.dev)
model=$(gateway generativelanguage.googleapis.com)

settings=$(mktemp)
trap 'rm -f "$settings"' EXIT
{
  echo "UF_ROLE=control"
  echo "UF_DATA=/home/sprite/data"
  echo "UF_RUNNER_URL=http://run--$RUNNER.sprite.internal"
  echo "UF_CHECKPOINT=$checkpoint"
  echo "UF_OWN_ENTRY=$url"
  # Fly's edge sets fly-client-ip itself, so each visitor has their own limit.
  echo "UF_TRUST_PROXY=1"
  if [ -n "$reset" ]; then echo "UF_RESET_URL=$reset/v1/sprites/$RUNNER/restore"; fi
  if [ -z "${NO_MODEL:-}" ] && [ -n "$model" ]; then
    echo "MODEL_BASE_URL=$model/v1beta"
    # Best first. The last has the most calls a day, and our own letters use only it.
    echo "MODEL_NAME=${MODEL_NAME:-gemini-3.8-flash,gemini-3.7-flash,gemini-3.6-flash,gemini-3.1-flash-lite}"
  fi
} > "$settings"

fly sprites file push -o "$ORG" -s "$CONTROL" -p "$(local_path "$settings")" /tmp/uf/control.env
on "$CONTROL" "cp /tmp/uf/control.env /home/sprite/control.env"
if [ "${UF_PUBLIC:-}" = 1 ]; then auth=public; else auth=sprite; fi
fly sprites config update -o "$ORG" "$CONTROL" --url-auth "$auth"
fly sprites services register -o "$ORG" "$CONTROL" http --port 8080 --protocol http --restart always -- bash $APP/deploy/sprite/control-service.sh
fly sprites services restart -o "$ORG" "$CONTROL" http
echo "$url ($auth)"
