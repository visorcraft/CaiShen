# CaiShen Household Server Container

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

# Passphrase (minimum 8 characters; there is no recovery if lost)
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

## Model Context Protocol (MCP) for AI assistants

`caishen host` exposes a full Model Context Protocol (MCP) Streamable HTTP endpoint at `/mcp` over TLS on port `8443` (`POST /mcp`, `GET /mcp`, `DELETE /mcp`), protected by the exact same constant-time Bearer token middleware as `/api/v1/*`. Clients never send the book passphrase.

### Remote HTTPS MCP (LAN, Tailscale, WireGuard, or internet reverse proxy)

Verify `/mcp` over TLS with your Bearer token:

```bash
curl --cacert container/certs/server.crt \
  -X POST https://127.0.0.1:8443/mcp \
  -H "Authorization: Bearer $(cat container/secrets/token)" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"1.0"}}}'
```

Remote MCP client configuration (Streamable HTTP over HTTPS):

```json
{
  "mcpServers": {
    "caishen": {
      "url": "https://your-caishen-host:8443/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_CAISHEN_BEARER_TOKEN"
      }
    }
  }
}
```

### Local stdio MCP (`caishen mcp`)

For local AI assistants / MCP clients that launch a stdio subprocess, use `caishen mcp` with secret files or environment variables (never pass `--passphrase` or `--token` in command-line arguments):

- Local encrypted book directly:
  ```bash
  CAISHEN_PASSPHRASE_FILE=/path/to/passphrase caishen mcp --book /path/to/book
  ```
- Remote TLS bridge over stdio (with optional pinned cert `CAISHEN_CERT_FILE` for self-signed certificates):
  ```bash
  CAISHEN_TOKEN_FILE=/path/to/token CAISHEN_CERT_FILE=container/certs/server.crt \
    caishen mcp --url https://your-caishen-host:8443
  ```

The nginx proxy forwards `/mcp` with `proxy_buffering off`, `proxy_http_version 1.1`, and `proxy_read_timeout 300s` for Streamable HTTP / SSE while logging zero request bodies, response bodies, or `Authorization` headers.

## Security guarantees

- **Fail-closed startup and healthchecks**: If either the passphrase or bearer token is missing, empty, non-regular (for example, an accidental bind-mount directory), or larger than 64 KiB, both the container entrypoint and `caishen host` exit nonzero before opening or creating any book directory. Container healthchecks verify both `caishen host` (`GET /api/v1/health` HTTP 200 on loopback) and a live `nginx` proxy PID.
- **Hardened runtime posture**: Both `caishen host` and `nginx` run as unprivileged UID/GID `10001:10001`. `container/compose.yaml` enforces a read-only root filesystem (`read_only: true`), drops all Linux capabilities (`cap_drop: [ALL]`), enables `no-new-privileges:true`, and limits writable storage to `/data/book`, `/data/backups`, and small `tmpfs` mounts.
- **TLS and response hardening**: The reverse proxy accepts only TLS 1.2 and TLS 1.3 with AEAD cipher suites, disables TLS session tickets, omits server version banners, and emits `Strict-Transport-Security: max-age=31536000`, `Cache-Control: no-store`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `X-Frame-Options: DENY` headers alongside `caishen host` API security headers.
- **No secrets in argv or logs**: Secrets are read once from mounted files or environment variables (bounded to 64 KiB) and cleared from the process environment. The nginx access log records only remote address, timestamp, method, URI path, status, and response byte count - never request bodies, response bodies, query strings, or `Authorization` headers.
- **Hosted backups**: `POST /api/v1/commands/backup` accepts no destination path from clients. Backups run through `Book::backup_to` on the server's open handle into `/data/backups` (mapped to `CAISHEN_HOST_BACKUP_DIR`), draining in-flight writes, checkpointing, and holding the write/compaction gate until the encrypted copy finishes. The passphrase is never written beside the backup.

## Reference-book timings

Measured in `--release` against the exact `SPEC.md` section 5 reference book:

- **Dataset**: 15 people, 200 accounts, 100,000 balance observations, 500 net-worth snapshots, 80 budget lines, and 200 MiB (50 × 4 MiB) of encrypted attachments stored in `attachment_chunk` (unread during launch and register paint). Plus a separate 2,000-row register book with an unread 4 MiB attachment.
- **Measurement host**: `Intel(R) Core(TM) Ultra 9 386H` (16 cores), 62 GiB RAM, `Linux 7.4.0-rc3-2-cachyos-rc x86_64`, Rust `--release` (`rustc 1.95`).
- **Commands**:
  - Embedded: `cargo test --release -p caishen-core --features engine --test perf -- --nocapture`
  - Hosted / phone over TLS (`caishen host` behind TLS reverse proxy + `caishen_remote::Client`): `cargo test --release -p caishen-remote --test perf -- --nocapture`

| Benchmark | `SPEC.md` §5 target | Measured (`--release`) | Attachment blob reads | Result |
|---|---:|---:|---:|---|
| Embedded: cold unlock → interactive register (`Book::open` + `needs_review` + `list_accounts` + `footer`) | `< 1,000 ms` | **858 ms** (`open` 694 ms, `review` 160 ms, `list` 1 ms, `footer` 1 ms) | `0` | PASS |
| Embedded: balance edit updating row + footer + today's snapshot (5 sequential edits) | `< 100 ms` | **39 ms** median / **92 ms** max (`[92, 37, 40, 39, 39] ms`) | `0` | PASS |
| Embedded: 2,000-row register load + footer (virtualized in UI) | smooth, 0 attachment reads | **20 ms** | `0` | PASS |
| Hosted / phone over TLS: first register interactive (`status` + `needs_review` + `list_accounts`) | `< 1,000 ms` | **212 ms** | `0` | PASS |
| Hosted / phone over TLS: balance edit round trip (`Client::save_balance`, 5 edits) | `< 300 ms` | **34 ms** median / **91 ms** max (`[91, 34, 34, 37, 33] ms`) | `0` | PASS |
| Hosted / phone over TLS: 2,000-row register fetch (virtualized in UI) | smooth, 0 attachment bytes | **52 ms** | `0` | PASS |

Notes:

- Every benchmark enforces `Book::attachment_blob_read_count() == 0` during launch, register painting, footer computation, and balance edits. An explicit post-benchmark spot check of `Book::read_attachment_bytes` on a 4 MiB attachment in the 200 MiB store verifies exact byte recovery and increments the counter from `0` to `1`.
- Register grids virtualize rows in the UI so 2,000-row registers render only visible rows while keeping attachment payloads unread.
- The storage encryption proof lives separately in `specs/proof/encryption.md`.
