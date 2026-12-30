#!/usr/bin/env bash
# Writes the control's settings, opens its address and starts it. Addresses only.
#   RESET_GATEWAY=...  [MODEL_BASE_URL=...  MODEL_NAME=...]  ./70-configure.sh
source "$(dirname "$0")/env.sh"
: "${RESET_GATEWAY:?the gateway_base_url of the restore connector}"

checkpoint=$(clean_checkpoint)
: "${checkpoint:?no checkpoint named clean: run 50-checkpoint.sh}"
url=$(fly sprites url -o "$ORG" "$CONTROL" | grep -o 'https://[^ ]*' | head -1)
: "${url:?could not read the control address}"

settings=$(mktemp)
trap 'rm -f "$settings"' EXIT
{
  echo "UF_ROLE=control"
  echo "UF_DATA=/home/sprite/data"
  echo "UF_RUNNER_URL=http://run--$RUNNER.sprite.internal"
  echo "UF_RESET_URL=${RESET_GATEWAY%/}/v1/sprites/$RUNNER/restore"
  echo "UF_CHECKPOINT=$checkpoint"
  echo "UF_OWN_ENTRY=$url"
  if [ -n "${MODEL_BASE_URL:-}" ] && [ -n "${MODEL_NAME:-}" ]; then
    printf 'MODEL_BASE_URL=%q\nMODEL_NAME=%q\n' "$MODEL_BASE_URL" "$MODEL_NAME"
  fi
} > "$settings"

fly sprites file push -o "$ORG" -s "$CONTROL" -p "$(local_path "$settings")" /tmp/uf/control.env
on "$CONTROL" "cp /tmp/uf/control.env /home/sprite/control.env"
fly sprites services register -o "$ORG" "$CONTROL" http --port 8080 --protocol http --restart always -- bash $APP/deploy/sprite/control-service.sh
fly sprites services restart -o "$ORG" "$CONTROL" http
fly sprites config update -o "$ORG" "$CONTROL" --url-auth public
echo "$url"
