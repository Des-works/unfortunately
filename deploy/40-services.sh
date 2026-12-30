#!/usr/bin/env bash
# Registering replaces a service of the same name, so this is safe to repeat. An
# unchanged one is not restarted by it, so restart to run the code just pushed.
source "$(dirname "$0")/env.sh"
fly sprites services register -o "$ORG" "$RUNNER" run --port 3000 --protocol http --restart always -- bash $APP/deploy/sprite/run-service.sh
fly sprites services restart -o "$ORG" "$RUNNER" run
# The control waits for its settings file: see 70-configure.sh.
