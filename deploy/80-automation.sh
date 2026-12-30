#!/usr/bin/env bash
# The self review, every three hours.
source "$(dirname "$0")/env.sh"

if fly sprites automations get -o "$ORG" "$CONTROL" self-review >/dev/null 2>&1; then
  fly sprites automations delete -o "$ORG" "$CONTROL" self-review --yes
fi
fly sprites automations create -o "$ORG" "$CONTROL" self-review --cron '0 */3 * * *' --exec --after sleep_if_woken --timeout 10m -- \
  /bin/bash $APP/deploy/sprite/self-review.sh
