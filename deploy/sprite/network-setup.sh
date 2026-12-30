#!/usr/bin/env bash
# On the runner: a group with one way out, and a wrapper that puts the browser
# in it with no way back to more rights (no sudo, no other group). The rule itself does not survive a reboot, so run-service applies it.
set -euo pipefail
sudo groupadd -f ufnet
sudo usermod -aG ufnet "$(id -un)"

real=$(find "${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}" -type f \( -name chrome-headless-shell -o -name headless_shell \) | head -1)
test -x "$real" || { echo "no browser found: run 20-install.sh first" >&2; exit 1; }
sudo tee /usr/local/bin/uf-chromium >/dev/null <<WRAPPER
#!/bin/bash
exec sg ufnet -c "\$(printf '%q ' setpriv --no-new-privs -- "$real" "\$@")"
WRAPPER
sudo chmod 755 /usr/local/bin/uf-chromium
