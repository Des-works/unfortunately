# Settings and helpers shared by the deploy scripts. No secrets live here.
# Written from the Sprites docs and checked against flyctl 0.5.44's help on
# 30 December 2026. NOT YET RUN against Fly. On Windows, run from Git Bash.
set -euo pipefail

ORG=${ORG:-personal}
if [ -z "${FLY_CONFIG_DIR:-}" ] && [ -d /d/Tools/fly/config ]; then export FLY_CONFIG_DIR='D:\Tools\fly\config'; fi
CONTROL=${CONTROL:-control}
RUNNER=${RUNNER:-runner}
APP=/home/sprite/app
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO=$(dirname "$HERE")

# The Fly command line tool. FLY=/path/to/flyctl overrides.
if [ -z "${FLY:-}" ]; then
  if [ -x /d/Tools/fly/bin/flyctl.exe ]; then FLY=/d/Tools/fly/bin/flyctl.exe
  else FLY=$(command -v fly || command -v flyctl) || { echo "flyctl not found: set FLY to its path" >&2; exit 1; }
  fi
fi
# Git Bash rewrites arguments such as /tmp/uf into Windows paths before a Windows
# program sees them. The paths given to fly are paths on the Sprite, so stop that.
fly() { MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' "$FLY" "$@"; }
# A file on this machine, written the way flyctl can open it.
local_path() { if command -v cygpath >/dev/null; then cygpath -m "$1"; else printf '%s\n' "$1"; fi; }

# exec on a sprite: on <sprite> <shell command>
on() { fly sprites exec -o "$ORG" -s "$1" --timeout 10m --no-stdin --no-port-forward -- bash -lc "$2"; }

# Reads JSON on stdin and prints what the expression gives, or nothing. The data is in d.
pick() { node -e 'let t="";process.stdin.on("data",c=>t+=c).on("end",()=>{const d=JSON.parse(t||"null");const out=eval(process.argv[1]);if(out!==undefined&&out!==null)console.log(out)})' "$1"; }

# Every object in the JSON, whatever it is wrapped in.
ALL='const all=(v)=>v&&typeof v==="object"?[v,...Object.values(v).flatMap(all)]:[];'

# The gateway address of the connector for a host that the control may use, or nothing.
gateway() {
  fly sprites connectors list -o "$ORG" -s "$CONTROL" --json |
    pick "(d.connections||[]).find(c=>c.upstream_host==='$1')?.gateway_base_url"
}

clean_checkpoint() {
  fly sprites checkpoint list -o "$ORG" -s "$RUNNER" --json |
    pick "$ALL all(d).filter(o=>o.comment==='clean').sort((a,b)=>String(a.create_time).localeCompare(String(b.create_time))).at(-1)?.id"
}
