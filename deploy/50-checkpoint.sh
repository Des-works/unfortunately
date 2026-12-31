#!/usr/bin/env bash
# The state the runner returns to after every run. Taken once per version of the code.
source "$(dirname "$0")/env.sh"
rev=$(git -C "$REPO" rev-parse --short HEAD)

have=$(clean_checkpoint)
if [ -n "$have" ] && on "$RUNNER" "test \"\$(cat $APP/clean-rev 2>/dev/null)\" = $rev"; then
  echo "checkpoint clean ($have) already holds $rev"
  exit 0
fi
on "$RUNNER" "rm -f /home/sprite/uf-mark && echo $rev > $APP/clean-rev"
if ! fly sprites checkpoint create -o "$ORG" -s "$RUNNER" --comment clean; then
  on "$RUNNER" "rm -f $APP/clean-rev"
  exit 1
fi
echo "checkpoint clean is $(clean_checkpoint). Run 70-configure.sh so the control names this one."
