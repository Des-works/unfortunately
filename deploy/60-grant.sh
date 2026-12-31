#!/usr/bin/env bash
# Lets the control, and only it, call the runner's service.
source "$(dirname "$0")/env.sh"

# Every object in the JSON, whatever it is wrapped in.
ALL='const all=(v)=>v&&typeof v==="object"?[v,...Object.values(v).flatMap(all)]:[];'

if fly sprites grants list -o "$ORG" --service run --json | pick "$ALL all(d).some(o=>o.id==='ctl-run')||undefined" | grep -q true; then
  echo "grant ctl-run is already there"
else
  fly sprites grants create -o "$ORG" ctl-run --service run --source-label controller --target-label worker --description "control calls the runner"
fi

echo "Next: deploy/finish.sh."
