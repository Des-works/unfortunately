#!/usr/bin/env bash
# Lets the control, and only it, call the runner's service.
source "$(dirname "$0")/env.sh"

if fly sprites grants list -o "$ORG" --service run --json | pick "$ALL all(d).some(o=>o.id==='ctl-run')||undefined" | grep -q true; then
  echo "grant ctl-run is already there"
else
  fly sprites grants create -o "$ORG" ctl-run --service run --source-label controller --target-label worker --description "control calls the runner"
fi

echo "Next: the owner makes the restore token and its connector, then runs deploy/finish.sh."
