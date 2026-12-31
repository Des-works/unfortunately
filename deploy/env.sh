# Settings and helpers shared by the deploy scripts. No secrets live here.
# Checked against flyctl 0.5.44. On Windows, run from Git Bash.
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

# The gateway address of the connector for a host that the control may use, or nothing.
gateway() {
  fly sprites connectors list -o "$ORG" -s "$CONTROL" --json |
    pick "(d.connections||[]).find(c=>c.upstream_host==='$1')?.gateway_base_url"
}

# Asked from inside the runner: the command line tool's list leaves out the
# comment, which inside a Sprite is called "name".
clean_checkpoint() {
  on "$RUNNER" "sudo -n /.sprite/bin/sprite-env checkpoints list" |
    pick "d.checkpoints.filter(o=>o.name==='clean').sort((a,b)=>a.created_at-b.created_at).at(-1)?.local_id"
}
