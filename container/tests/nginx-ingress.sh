#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 VisorCraft LLC
# SPDX-License-Identifier: GPL-3.0-only
set -euo pipefail
cd "$(dirname "$0")/../.."
python3 - <<'PY'
import re
from pathlib import Path
conf = re.sub(r"#.*", "", Path("container/nginx.conf").read_text())
blocks = [b for b in re.findall(r"location [^{]+\{([^{}]*)\}", conf) if "proxy_pass " in b]
assert len(blocks) == conf.count("proxy_pass ") == 7
for block in blocks:
    for header in ("X-Real-IP", "X-Forwarded-For"):
        assert re.findall(r"proxy_set_header\s+" + header + r"\s+([^;]+);", block, re.I) == ["$remote_addr"]
assert not re.search(r"\bhttp2\s+on\s*;", conf)
assert re.findall(r"return 429 ([^;]*);", conf) == [r"""'{"error":"rate_limited","message":"Too many requests"}\n'"""]
print("PASS seven nginx location blocks and rate-limit response")
PY

tmp=$(mktemp -d)
backend=
proxy=
cleanup() {
    if [[ -n $proxy ]]; then kill "$proxy" 2>/dev/null || true; wait "$proxy" || true; fi
    if [[ -n $backend ]]; then kill "$backend" 2>/dev/null || true; wait "$backend" || true; fi
    rm -rf "$tmp"
}
trap cleanup EXIT
compose_status=0
if podman compose version >/dev/null 2>&1; then
    compose=(podman compose)
elif docker compose version >/dev/null 2>&1; then
    compose=(docker compose)
else
    echo "Cannot validate publication addresses: no working Compose provider" >&2
    compose_status=1
    compose=()
fi
if (( ${#compose[@]} )); then
    export CAISHEN_DOMAIN=ledger.example.com
    for overlay in base caddy tailscale cloudflared; do
        files=(-f container/compose.yaml)
        if [[ $overlay != base ]]; then files+=(-f "container/compose.$overlay.yaml"); fi
        for address in 0.0.0.0 127.0.0.1; do
            unset CAISHEN_PUBLISH_ADDR
            if [[ $address == 127.0.0.1 ]]; then export CAISHEN_PUBLISH_ADDR=$address; fi
            "${compose[@]}" "${files[@]}" config >"$tmp/compose"
            python3 - "$tmp/compose" "$address" <<'PY'
import sys, yaml
with open(sys.argv[1]) as f:
    port, = yaml.safe_load(f)["services"]["caishen"]["ports"]
addr = sys.argv[2]
if isinstance(port, dict):
    assert (port["host_ip"], str(port["published"]), port["target"]) == (addr, "8443", 8443), port
else:
    assert port == addr + ":8443:8443", port
PY
        done
    done
    echo "PASS eight Compose publication configurations"
fi

if command -v nginx >/dev/null; then
    nginx=(nginx)
elif command -v podman >/dev/null && podman image exists localhost/caishen-host:latest; then
    nginx=(podman run --rm --network=host --userns=keep-id --user "$(id -u):$(id -g)"
        --entrypoint "" -v "$tmp:$tmp:rw" localhost/caishen-host:latest nginx)
else
    echo "SKIP live ingress: nginx and the local Podman image are unavailable" >&2
    exit "$compose_status"
fi

openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=caishen.local \
    -addext subjectAltName=IP:127.0.0.1 -keyout "$tmp/server.key" -out "$tmp/server.crt" 2>"$tmp/openssl.log"
python3 - "$tmp" <<'PY' &
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import socket, sys
tmp = Path(sys.argv[1])
class Echo(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        for key in ("X-Real-IP", "X-Forwarded-For", "X-Forwarded-Proto"):
            self.wfile.write((",".join(self.headers.get_all(key, [])) + "\n").encode())

server = HTTPServer(("127.0.0.1", 0), Echo)
with socket.socket() as s:
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
conf = Path("container/nginx.conf").read_text().replace("/run/caishen/", f"{tmp}/").replace("/run/certs/", f"{tmp}/")
conf = conf.replace("0.0.0.0:8443", f"127.0.0.1:{port}").replace("127.0.0.1:8080", f"127.0.0.1:{server.server_port}")
(tmp/"nginx.conf").write_text(conf)
(tmp/"port").write_text(str(port))
server.serve_forever()
PY
backend=$!
for ((i=0; i<100; i++)); do
    [[ -s $tmp/port ]] && break
    kill -0 "$backend"
    sleep 0.05
done
addr="127.0.0.1:$(cat "$tmp/port")"
args=(-p "$tmp" -c "$tmp/nginx.conf" -e /dev/stderr)
"${nginx[@]}" -t "${args[@]}"
"${nginx[@]}" "${args[@]}" -g 'daemon off;' &
proxy=$!
for path in /.well-known/oauth-protected-resource/mcp /.well-known/oauth-authorization-server /oauth/register \
        /mcp /books/household/mcp /rpc/ping /api/v1/health; do
    actual=$(curl --noproxy '*' -fsS --retry 5 --retry-connrefused --retry-delay 1 --max-time 5 \
        --cacert "$tmp/server.crt" -H 'X-Forwarded-For: 203.0.113.99, 198.51.100.7' \
        -H 'X-Real-IP: 203.0.113.99' "https://$addr$path")
    [[ $actual == $'127.0.0.1\n127.0.0.1\nhttps' ]]
done
[[ $(curl --noproxy '*' -sS --max-time 5 -o /dev/null -w '%{http_code}' "http://$addr/") == 400 ]]
echo "PASS live TLS ingress on all seven routes and plaintext rejection"
exit "$compose_status"
