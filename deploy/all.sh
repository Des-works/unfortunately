#!/usr/bin/env bash
# Everything up to the settings. Then add the model connector for the control and
# run finish.sh.
# On Windows run this from Git Bash, after: fly auth login
set -euo pipefail
cd "$(dirname "$0")"
for step in 00-create 10-push 20-install 30-network 40-services 50-checkpoint 60-grant; do bash "$step.sh"; done
