#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 VisorCraft LLC
# SPDX-License-Identifier: GPL-3.0-only
set -euo pipefail
cd "$(dirname "$0")/.."
entrypoint=$PWD/entrypoint.sh
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"

cat >host <<'PY'
#!/usr/bin/env python3
import json, os, signal, sys, time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

def hup(*_):
    with open("hups", "a") as log:
        log.write("H\n")

class Health(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200 if self.path == "/api/v1/health" else 404)
        self.end_headers()

signal.signal(signal.SIGHUP, hup)
Path("host.env").write_text(json.dumps(dict(os.environ)))
Path("host.pid").write_text(str(os.getpid()))
while not Path("ready").exists():
    time.sleep(0.01)
addr, port = sys.argv[sys.argv.index("--bind") + 1].split(":")
HTTPServer((addr, int(port)), Health).serve_forever()
PY
cat >nginx <<'PY'
#!/usr/bin/env python3
import json, os, signal, sys
from pathlib import Path
Path("nginx.env").write_text(json.dumps(dict(os.environ)))
if "-t" not in sys.argv:
    Path("nginx.pid").write_text(str(os.getpid()))
    signal.pause()
PY
chmod +x host nginx

python3 - "$entrypoint" <<'PY'
import json, os, signal, socket, subprocess, sys, time
from pathlib import Path

root = Path.cwd()
secret = root / "secret"
secret.write_text("qa-verify-fixture")
base = dict(PATH=os.environ["PATH"], CAISHEN_HOST_BIN=root/"host", CAISHEN_NGINX_BIN=root/"nginx",
            CAISHEN_TLS_CERT_FILE=secret, CAISHEN_TLS_KEY_FILE=secret, CAISHEN_READY_TIMEOUT_TENTHS="50")
legacy = {"CAISHEN_TOKEN": "qa-verify-token"}
password = {"CAISHEN_PASSPHRASE": "qa-verify-passphrase"}
oauth = dict(CAISHEN_OAUTH_ISSUER="https://ledger.example.com", CAISHEN_OAUTH_ADMIN_SECRET_FILE=secret)
multi = {"CAISHEN_TOKENS_FILE": secret}

def reject(message, **settings):
    result = subprocess.run([sys.argv[1]], env=base | settings, capture_output=True, text=True, timeout=7)
    assert result.returncode == 1 and message in result.stderr, result
    assert not Path("host.pid").exists() and not Path("nginx.env").exists()

reject("passphrase", **legacy)
reject("configure", **password, CAISHEN_TOKEN="  ", CAISHEN_TOKENS_FILE="\t")
for key, value in oauth.items():
    reject("OAuth requires both", **password, **legacy, **{key: value})
for bind in ("0.0.0.0:8080", "127.0.0.1:0", "127.0.0.1:65536", "127.0.0.1:1junk"):
    reject("CAISHEN_BIND", **password, **legacy, CAISHEN_BIND=bind)
bad = root / "bad"
for content, message in ((b"x"*65537, "exceeds"), (b" \t\n", "empty"), (b"", "empty"), (None, "non-regular")):
    path = root if content is None else bad
    if content is not None:
        bad.write_bytes(content)
    for key in ("CAISHEN_PASSPHRASE_FILE", "CAISHEN_TOKEN_FILE", "CAISHEN_TOKENS_FILE", "CAISHEN_OAUTH_ADMIN_SECRET_FILE"):
        reject(message, **(password | legacy | oauth | {key: path}))
print("PASS startup rejections", flush=True)

def eventually(predicate, proc):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        if predicate():
            return
        assert proc.poll() is None, proc.returncode
        time.sleep(0.01)
    raise AssertionError("timed out waiting for child state")

def run(auth, ending):
    for name in ("host.pid", "nginx.pid", "nginx.env", "ready", "hups"):
        Path(name).unlink(missing_ok=True)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = base | password | {"CAISHEN_PASSPHRASE_FILE": secret, "CAISHEN_TOKEN_FILE": "",
                             "CAISHEN_OAUTH_ADMIN_SECRET": "qa-verify-admin",
                             "CAISHEN_BIND": f"127.0.0.1:{port}"} | auth
    proc = subprocess.Popen([sys.argv[1]], env=env, start_new_session=True)
    try:
        eventually(lambda: Path("host.pid").exists() and Path("host.pid").read_text(), proc)
        host = int(Path("host.pid").read_text())
        host_env = json.loads(Path("host.env").read_text())
        for key, value in env.items():
            if value and str(value).strip():
                assert host_env[key] == str(value), key
            else:
                assert key not in host_env, key
        def reload_host(count):
            proc.send_signal(signal.SIGHUP)
            eventually(lambda: Path("hups").exists() and Path("hups").read_text().count("H") == count, proc)
        reload_host(1)
        Path("ready").touch()
        eventually(lambda: Path("nginx.pid").exists() and Path("nginx.pid").read_text(), proc)
        nginx = int(Path("nginx.pid").read_text())
        nginx_env = json.loads(Path("nginx.env").read_text())
        assert not any(key in nginx_env for key in (*password, *legacy, *multi, "CAISHEN_PASSPHRASE_FILE",
                       "CAISHEN_TOKEN_FILE", "CAISHEN_OAUTH_ADMIN_SECRET_FILE", "CAISHEN_OAUTH_ADMIN_SECRET"))
        reload_host(2)
        reload_host(3)
        os.kill(host, 0)
        os.kill(nginx, 0)
        if ending == "term":
            proc.terminate()
        elif ending == "kill":
            os.kill(host, signal.SIGKILL)
        else:
            # Queue both events before the supervisor can handle either.
            proc.send_signal(signal.SIGSTOP)
            os.waitpid(proc.pid, os.WUNTRACED)
            os.kill(nginx, signal.SIGKILL)
            proc.send_signal(signal.SIGHUP)
            proc.send_signal(signal.SIGCONT)
        status = proc.wait(timeout=5)
        assert (status == 0 if ending == "term" else status > 0), status
        for pid in (host, nginx):
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                continue
            raise AssertionError(f"child {pid} survived")
    finally:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        proc.wait()

run(legacy | {"CAISHEN_TOKEN_FILE": secret}, "term")
run(multi | {"CAISHEN_TOKEN": " \t"}, "kill")
run(oauth, "concurrent")
print("PASS three auth modes, secret scrubbing, reloads and child supervision")
PY
