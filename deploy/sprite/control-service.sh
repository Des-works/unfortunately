#!/usr/bin/env bash
# The control's service. Its settings are addresses, written by 70-configure.sh.
set -euo pipefail
set -a
source /home/sprite/control.env
set +a
cd /home/sprite/app
exec env HOST=0.0.0.0 PORT=8080 node --disable-warning=ExperimentalWarning src/site/server.ts
