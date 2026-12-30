#!/usr/bin/env bash
# Says what is true of the deployment now. Exits 1 if anything is not.
source "$(dirname "$0")/env.sh"
bad=0
check() { if "${@:2}" >/dev/null 2>&1; then echo "ok    $1"; else echo "FAIL  $1"; bad=1; fi; }

url=$(fly sprites url -o "$ORG" "$CONTROL" | grep -o 'https://[^ ]*' | head -1)
check "site answers in public" curl -fsS --max-time 90 "$url/health"
check "a checkpoint named clean exists" test -n "$(clean_checkpoint)"
check "control reaches the runner, rule in place" on "$CONTROL" "curl -fsS --max-time 90 http://run--$RUNNER.sprite.internal/health | grep -q '\"networkRule\":true'"
check "runner can reach the internet outside the group" on "$RUNNER" "curl -sS --max-time 8 -o /dev/null https://1.1.1.1/"
check "the group cannot (IPv4)" on "$RUNNER" "! sg ufnet -c 'curl -sS --max-time 8 -o /dev/null https://1.1.1.1/'"
check "the group cannot (IPv6)" on "$RUNNER" "! sg ufnet -c 'curl -sS --max-time 8 -6 -o /dev/null https://[2606:4700:4700::1111]/'"
check "the browser with no proxy is blocked" on "$RUNNER" "cd $APP && node -e \"require('playwright').chromium.launch({executablePath:'/usr/local/bin/uf-chromium'}).then(async b=>{const p=await b.newPage();const open=await p.goto('http://1.1.1.1/',{timeout:8000}).then(()=>1,()=>0);await b.close();process.exit(open)})\""
check "grant ctl-run exists" bash -c "fly sprites grants get -o '$ORG' ctl-run --service run"
check "self review automation exists" fly sprites automations get -o "$ORG" "$CONTROL" self-review

# The checks above touched the runner: put it back.
fly sprites restore -o "$ORG" -s "$RUNNER" --yes "$(clean_checkpoint)" >/dev/null && echo "ok    runner restored"

echo
echo "Also check by hand: send one public link on $url, then send another and see that it is taken."
exit $bad
