# Cai Shen Household Server Container

Runs `caishen host` inside a container with a TLS reverse proxy listening on `0.0.0.0:8443` and forwarding to `caishen host` on loopback (`127.0.0.1:8080`).

- **Podman** is the primary documented runtime.
- **Docker** runs the exact same `container/Containerfile` and `container/compose.yaml` unchanged (`docker compose -f container/compose.yaml up`).
- The image contains **no book**, **no passphrase**, **no bearer token**, and **no TLS keys**.
- The book persists on the named volume `caishen_book`, which survives container removal.

## Quick start (Podman)

1. Prepare secret files, a TLS certificate/key, and a host backup directory outside version control:

```bash
mkdir -p container/secrets container/certs container/backups
chmod 700 container/secrets container/certs

# Passphrase (minimum 12 characters; there is no recovery if lost)
printf '%s\n' 'replace-with-strong-passphrase' > container/secrets/passphrase
# Bearer connection token shared with household devices (not the book passphrase)
openssl rand -hex 32 > container/secrets/token
chmod 600 container/secrets/passphrase container/secrets/token

# Self-signed TLS certificate for LAN / Tailscale / WireGuard use
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 \
  -keyout container/certs/server.key -out container/certs/server.crt \
  -days 365 -nodes -subj "/CN=caishen.local" \
  -addext "subjectAltName=DNS:caishen.local,IP:127.0.0.1"
chmod 600 container/certs/server.key
```

2. Build and start with Podman Compose:

```bash
podman compose -f container/compose.yaml up --build
```

(Under Docker, run `docker compose -f container/compose.yaml up --build`.)

3. Verify TLS and authentication:

```bash
curl --cacert container/certs/server.crt https://127.0.0.1:8443/api/v1/health
curl --cacert container/certs/server.crt \
  -H "Authorization: Bearer $(cat container/secrets/token)" \
  https://127.0.0.1:8443/api/v1/status
```

Plaintext HTTP (`http://127.0.0.1:8443/...`) is rejected with no HTTP fallback.

## Security guarantees

- **Fail-closed startup**: If either the passphrase or bearer token is missing or empty, both the container entrypoint and `caishen host` exit nonzero before opening or creating any book directory.
- **No secrets in argv or logs**: Secrets are read once from mounted files or environment variables and cleared from the process environment. The nginx access log records only remote address, timestamp, method, URI path, status, and response byte count — never request bodies, response bodies, query strings, or `Authorization` headers.
- **Hosted backups**: `POST /api/v1/commands/backup` accepts no destination path from clients. Backups run through `Book::backup_to` on the server's open handle into `/data/backups` (mapped to `CAISHEN_HOST_BACKUP_DIR`), draining in-flight writes, checkpointing, and holding the write/compaction gate until the encrypted copy finishes. The passphrase is never written beside the backup.

## Reference-book timings

*(Recorded in Task 13 against the reference household dataset.)*
