#!/usr/bin/env bash
# Everything that needs no hands. Stops before the connectors, which the owner makes.
set -euo pipefail
cd "$(dirname "$0")"
for step in 00-create 10-push 20-install 30-network 40-services 50-checkpoint 60-grant; do bash "$step.sh"; done
