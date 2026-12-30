# Settings and helpers shared by the deploy scripts. No secrets live here.
# Written from the Sprites docs read on 30 December 2026. NOT YET RUN.
set -euo pipefail

: "${ORG:?set ORG to your Fly organization slug}"
CONTROL=${CONTROL:-control}
RUNNER=${RUNNER:-runner}
APP=/home/sprite/app
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO=$(dirname "$HERE")

# exec on a sprite: on <sprite> <shell command>
on() { fly sprites exec -o "$ORG" -s "$1" --timeout 10m -- bash -lc "$2"; }

# Reads JSON on stdin and prints what the expression gives, or nothing. The data is in d.
pick() { node -e 'let t="";process.stdin.on("data",c=>t+=c).on("end",()=>{const d=JSON.parse(t||"null");const out=eval(process.argv[1]);if(out!==undefined&&out!==null)console.log(out)})' "$1"; }

# Every object in the JSON, whatever it is wrapped in.
ALL='const all=(v)=>v&&typeof v==="object"?[v,...Object.values(v).flatMap(all)]:[];'

clean_checkpoint() {
  fly sprites checkpoint list -o "$ORG" -s "$RUNNER" --json |
    pick "$ALL all(d).filter(o=>o.comment==='clean').sort((a,b)=>String(a.create_time).localeCompare(String(b.create_time))).at(-1)?.id"
}
