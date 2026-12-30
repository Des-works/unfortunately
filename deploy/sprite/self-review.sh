#!/usr/bin/env bash
# Asks the running site to review itself, so it waits in the same line as
# visitors. Holds the Sprite awake until the letter is filed.
set -euo pipefail
curl -fsS --retry 10 --retry-delay 3 --retry-connrefused --max-time 540 \
  -X POST -H "x-uf-key: $(cat /home/sprite/data/trigger.key)" http://127.0.0.1:8080/self-review
