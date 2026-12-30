#!/usr/bin/env bash
# Packages on both, the browser on the runner only. Safe to repeat.
source "$(dirname "$0")/env.sh"

# The code is run as TypeScript, which needs this Node or newer.
check_node='node -e "const [a,b]=process.versions.node.split(\".\").map(Number);process.exit(a>22||(a===22&&b>=18)?0:1)" || { echo "Node 22.18 or newer is needed on this Sprite" >&2; exit 1; }'

for sprite in "$CONTROL" "$RUNNER"; do
  on "$sprite" "$check_node && cd $APP && npm ci --omit=dev"
done
on "$RUNNER" "cd $APP && sudo apt-get update && sudo apt-get install -y nftables curl util-linux-extra && npx playwright install --with-deps --only-shell chromium"
