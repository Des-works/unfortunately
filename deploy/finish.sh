#!/usr/bin/env bash
# Writes the settings, then opens the site to the public only after a real visit
# and the runner's own restore have both worked.
set -euo pipefail
cd "$(dirname "$0")"
source ./env.sh
bash 70-configure.sh
# Without the model: this proves the visit and the restore, and spends no quota.
echo "Trying one visit and the restore after it..."
if ! on "$CONTROL" "cd $APP && set -a && . /home/sprite/control.env && set +a && unset MODEL_BASE_URL && node --disable-warning=ExperimentalWarning deploy/sprite/visit.mjs https://example.com/ visitor"; then
  echo "The restore did not work, so the site stays closed. See the line starting 'restore:' above." >&2
  exit 1
fi
UF_PUBLIC=1 bash 70-configure.sh
bash 80-automation.sh
bash 90-health.sh
