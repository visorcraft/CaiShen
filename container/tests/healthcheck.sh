#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 VisorCraft LLC
# SPDX-License-Identifier: GPL-3.0-only
set -euo pipefail
cd "$(dirname "$0")/../.."

python3 - <<'PY'
import json, os, re, socket, subprocess, tempfile, threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

required = """.git/ target/ ui/ locales/ specs/ scripts/ container/secrets/ container/certs/
container/backups/ Cargo.lock *.tmp *.bak node_modules/ packaging/ docs/ apps/desktop/gen/
apps/mobile/gen/ apps/desktop/icons/ container/tests/ *.pkg.tar*""".split()
assert set(required) <= set(Path(".dockerignore").read_text().splitlines())
image = Path("container/Containerfile").read_text().replace("\\\n", "")
build = next(line for line in image.splitlines() if line.startswith("RUN --mount"))
for target in ("/usr/local/cargo/registry", "/usr/local/cargo/git", "/src/target"):
    assert f"--mount=type=cache,target={target},sharing=locked" in build
assert re.search(r"cargo build --release -p caishen-host --bin caishen\s+&& install -Dm755 /src/target/release/caishen /out/caishen", build)
assert "COPY --from=builder /out/caishen /usr/local/bin/caishen" in image
assert not re.search(r"^\s*healthcheck:", Path("container/compose.yaml").read_text(), re.M)
instruction = next(line for line in image.splitlines() if line.startswith("HEALTHCHECK "))
shell, flag, probe = json.loads(instruction.split(" CMD ", 1)[1])
assert "/dev/tcp/127.0.0.1/8443" in probe and "/dev/tcp/127.0.0.1/8080" in probe
print("PASS image, build context and Compose healthcheck contracts", flush=True)

class Health(BaseHTTPRequestHandler):
    status = 200
    def do_GET(self):
        self.send_response(self.status if self.path == "/api/v1/health" else 404)
        self.end_headers()
    def log_message(self, *args):
        pass

with tempfile.TemporaryDirectory() as tmp, HTTPServer(("127.0.0.1", 0), Health) as host, socket.socket() as tls:
    threading.Thread(target=host.serve_forever, daemon=True).start()
    pidfile = Path(tmp) / "nginx.pid"
    pidfile.write_text(f"{os.getpid()}\n")
    tls.bind(("127.0.0.1", 0))
    tls_port = tls.getsockname()[1]
    probe = probe.replace("/run/caishen/nginx.pid", '"$TEST_PIDFILE"')
    probe = probe.replace("/8080", f"/{host.server_port}").replace("/8443", f"/{tls_port}")
    def check(healthy):
        result = subprocess.run([shell, flag, probe], timeout=5, capture_output=True,
                                env=os.environ | {"TEST_PIDFILE": str(pidfile)})
        assert (result.returncode == 0) == healthy, result
    check(False)  # Bound but not listening, while the host and pid are healthy.
    tls.listen()
    check(True)
    Health.status = 503
    check(False)
    Health.status = 200
    pidfile.unlink()
    check(False)
    dead = subprocess.Popen(["true"])
    dead.wait()
    pidfile.write_text(f"{dead.pid}\n")
    check(False)
print("PASS live image healthcheck")
PY
