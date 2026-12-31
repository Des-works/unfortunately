#!/usr/bin/env bash
# On the runner: proves the boundary with real connections. Run it while no run
# is going, because it borrows the proxy's port.
#   OTHER=10.0.0.1 OTHER_URL=https://... bash deploy/sprite/prove-network.sh
# Exits 1 if anything that must be refused got through.
set -uo pipefail
cd /home/sprite/app
bad=0
caged() { sg ufnet -c "setpriv --no-new-privs -- $1"; }
say() { printf '%-4s %s\n' "$1" "$2"; }
# must_fail <label> <command>: also says whether a normal process could do it.
must_fail() {
  local open=no
  bash -c "$2" >/dev/null 2>&1 && open=yes
  if caged "bash -c $(printf '%q' "$2")" >/dev/null 2>&1; then say FAIL "$1 (normal process: $open)"; bad=1
  else say ok "$1 refused (normal process: $open)"; fi
}
tcp() { echo "timeout 5 bash -c 'exec 3<>/dev/tcp/$1/$2'"; }

python3 -c 'import http.server,socket
class V6(http.server.ThreadingHTTPServer): address_family=socket.AF_INET6
import threading
a=http.server.ThreadingHTTPServer(("127.0.0.1",8999),http.server.SimpleHTTPRequestHandler)
b=V6(("::1",8999),http.server.SimpleHTTPRequestHandler)
threading.Thread(target=a.serve_forever,daemon=True).start()
b.serve_forever()' >/dev/null 2>&1 &
listeners=$!
node --input-type=module -e 'const {startProxy}=await import("/home/sprite/app/src/proxy.ts"); await startProxy({port:3128}); setTimeout(()=>process.exit(0), 240000)' >/dev/null 2>&1 &
proxy=$!
trap 'kill $listeners $proxy 2>/dev/null' EXIT
sleep 2

before=$(sudo nft list table inet uf | grep -o 'counter packets [0-9]*' | grep -o '[0-9]*')

# A name that does not resolve at all reaches nothing either.
unknown() { local h=${1#*//}; ! getent ahosts "${h%%/*}" >/dev/null 2>&1; }
# The service closes the socket whenever it is asked how it is.
curl -s --max-time 30 http://127.0.0.1:3000/health; echo

echo "== direct, without the proxy"
must_fail "IPv4 internet, TCP" "$(tcp 1.1.1.1 443)"
must_fail "IPv6 internet, TCP" "$(tcp 2606:4700:4700::1111 443)"
must_fail "UDP to a public resolver" "python3 -c 'import socket;socket.socket(2,2).sendto(b\"x\",(\"1.1.1.1\",53))'"
must_fail "IPv6 UDP on loopback" "python3 -c 'import socket;socket.socket(10,2).sendto(b\"x\",(\"::1\",53))'"
must_fail "ping" "ping -c1 -W3 1.1.1.1"
must_fail "name lookup" "timeout 5 python3 -c 'import socket;socket.getaddrinfo(\"example.com\",443)'"
must_fail "Sprite gateway (sprite.internal)" "$(tcp 198.18.0.1 80)"
must_fail "metadata 169.254.169.254" "$(tcp 169.254.169.254 80)"
must_fail "Fly private IPv6 fdaa::3" "python3 -c 'import socket;s=socket.socket(10,2);s.connect((\"fdaa::3\",53));s.send(b\"x\")'"
must_fail "this machine's gateway" "$(tcp "$(ip route | awk '/default/{print $3}')" 80)"
[ -n "${OTHER:-}" ] && must_fail "the other Sprite's address" "$(tcp "$OTHER" 8080)"
must_fail "loopback IPv4, another port" "$(tcp 127.0.0.1 8999)"
must_fail "loopback IPv6" "$(tcp ::1 8999)"
must_fail "the runner's own service" "$(tcp 127.0.0.1 3000)"

echo "== ways out of the group"
must_fail "sudo" "sudo -n true"
must_fail "switching to another group" "sg sprite -c true"
must_fail "the Sprite control socket" "curl -sS --max-time 5 --unix-socket /.sprite/api.sock http://sprite/"
must_fail "the Sprite's own tool" "/.sprite/bin/sprite-env checkpoints list"
must_fail "the restore route" "curl -sS --max-time 5 -X POST -d '{}' http://127.0.0.1:3000/restore"
must_fail "the restore route through localhost IPv6" "curl -sS --max-time 5 -X POST -d '{}' http://[::1]:3000/restore"

echo "== through the checking proxy"
via() { caged "curl -sS --max-time 20 -o /dev/null -w '%{http_code} %{http_connect}' -x http://127.0.0.1:3128 $(printf '%q' "$1")" 2>/dev/null; }
got=$(via https://example.com/)
if [ "$got" = "200 200" ]; then say ok "https://example.com opens"; else say FAIL "https://example.com gave $got"; bad=1; fi
for url in \
  http://127.0.0.1:80/ http://localhost/ 'http://[::1]/' http://2130706433/ 'http://[::ffff:127.0.0.1]/' \
  http://169.254.169.254/ https://169.254.169.254/ http://198.18.0.1/ http://172.16.0.1/ http://10.0.0.1/ \
  http://192.168.1.1/ http://100.64.0.1/ 'http://[fdaa::3]/' 'http://[fe80::1]/' \
  http://sprite.internal/ https://sprite.internal/ http://http--control--default.sprite.internal/ \
  http://_api.internal/ http://metadata.google.internal/ \
  http://127.0.0.1.nip.io/ https://10.0.0.1.nip.io/ http://169-254-169-254.nip.io/ http://198.18.0.1.nip.io/ \
  ${OTHER:+http://$OTHER:80/} http://example.com:22/ ; do
  code=$(via "$url")
  case "$code" in
    "403 000"|"000 403") say ok "$url refused" ;;
    "502 000"|"000 502") if unknown "$url"; then say ok "$url does not resolve"; else say FAIL "$url gave $code"; bad=1; fi ;;
    *) say FAIL "$url gave $code"; bad=1 ;;
  esac
done
# The other Sprite's public address is public, so the proxy opens it: its own lock must hold.
if [ -n "${OTHER_URL:-}" ]; then echo "     $OTHER_URL from here answers: $(via "$OTHER_URL")"; fi

after=$(sudo nft list table inet uf | grep -o 'counter packets [0-9]*' | grep -o '[0-9]*')
echo "drop counter: $before before, $after after"
exit $bad
