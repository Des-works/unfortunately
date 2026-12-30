#!/usr/bin/env bash
# The owner's one command, once the two restore pieces exist (loop/reports/owner-steps.md).
# It opens the site to the public only after a real restore has worked.
set -euo pipefail
cd "$(dirname "$0")"
source ./env.sh
if [ -z "$(gateway api.sprites.dev)" ]; then
  echo "No connector for api.sprites.dev that the control may use. The site stays closed." >&2
  exit 1
fi
bash 70-configure.sh
echo "Trying one visit and the restore after it..."
if ! on "$CONTROL" "cd $APP && set -a && . /home/sprite/control.env && set +a && node --disable-warning=ExperimentalWarning deploy/sprite/visit.mjs https://example.com/ visitor"; then
  echo "The restore did not work, so the site stays closed. See the line starting 'restore:' above." >&2
  exit 1
fi
UF_PUBLIC=1 bash 70-configure.sh
bash 80-automation.sh
bash 90-health.sh
