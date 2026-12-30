#!/usr/bin/env bash
# Registering replaces a service of the same name, so this is safe to repeat.
source "$(dirname "$0")/env.sh"
fly sprites services register -o "$ORG" "$RUNNER" run --port 3000 --protocol http --restart always -- bash $APP/deploy/sprite/run-service.sh
# The control waits for its settings file: see 70-configure.sh.
