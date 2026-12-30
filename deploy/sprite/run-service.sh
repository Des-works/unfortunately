#!/usr/bin/env bash
# The runner's service. If the rule cannot be applied the service still answers,
# reports the rule as missing, and the control then refuses visitor links.
set -uo pipefail
if ! sudo nft -f - <<'RULE'
table inet uf
delete table inet uf
table inet uf {
  chain out {
    type filter hook output priority 0; policy accept;
    meta skgid ufnet ip daddr 127.0.0.1 tcp dport 3128 accept
    meta skgid ufnet counter drop
  }
}
RULE
then echo "network rule NOT applied" >&2; fi
# Any local user may drive the Sprite through this socket. The browser must not.
sudo chmod 600 /.sprite/api.sock || { echo "sprite socket left open" >&2; exit 1; }
cd /home/sprite/app
exec env HOST=0.0.0.0 PORT=3000 UF_CHROMIUM=/usr/local/bin/uf-chromium UF_PROXY_PORT=3128 \
  node --disable-warning=ExperimentalWarning src/runner-service.ts
