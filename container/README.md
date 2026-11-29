<!-- SPDX-FileCopyrightText: 2026 VisorCraft LLC -->
<!-- SPDX-License-Identifier: GPL-3.0-only -->

# CaiShen Household Server Container

Runs `caishen host` inside a container with a hardened TLS reverse proxy. The proxy is published on `${CAISHEN_PUBLISH_ADDR:-0.0.0.0}:8443` (default `0.0.0.0` for LAN and VPN access) and forwards to `caishen host` on loopback (`127.0.0.1:8080`).

- **Podman** is the primary documented runtime.
- **Docker** runs the exact same `container/Containerfile` and `container/compose*.yaml` files unchanged (`docker compose ...`).
- The image contains **no book**, **no passphrase**, **no bearer token**, and **no TLS keys**.
- The book persists on the named volume `caishen_book`, which survives container removal.

## Deployment modes overview

| Mode | Compose files | Public CA TLS | Inbound router ports | Best for |
|---|---|---|---|---|
| 1. Self-signed nginx TLS | `compose.yaml` | Self-signed (pin `server.crt`) | None (LAN / VPN) | Home LAN, WireGuard, desktop/mobile sync |
| 2. Caddy Let's Encrypt ACME | `compose.yaml` + `compose.caddy.yaml` | Automatic Let's Encrypt | `80`, `443` | Own domain + hosted remote MCP connectors |
| 3. Tailscale Serve / Funnel | `compose.yaml` + `compose.tailscale.yaml` | Automatic `*.ts.net` Let's Encrypt | None | Private tailnet HTTPS or opt-in public Funnel |
| 4. Cloudflare Tunnel | `compose.yaml` + `compose.cloudflared.yaml` | Automatic Cloudflare edge TLS | None | Public domain behind NAT/CGNAT + Zero Trust Access |

All four modes preserve end-to-end TLS, zero secret/query-string logging, and unbuffered SSE streaming for `/mcp` and `/books/{alias}/mcp`.

CaiShen desktop and mobile clients default to pinned certificate mode (a PEM bundle or a DER certificate). Pin `server.crt` for Mode 1 self-signed nginx TLS. Mode 2 (Caddy Let's Encrypt), Mode 3 (Tailscale `*.ts.net`), and Mode 4 (Cloudflare Tunnel) present a publicly trusted certificate. For those endpoints, opt in to public-CA WebPKI roots (`trust_public_roots`) on the desktop or mobile connection form.

## Prerequisite: prepare secrets, TLS cert, and backup directory

Run this once outside version control (all three directories are git-ignored):

```bash
mkdir -p container/secrets container/certs container/backups
chmod 700 container/secrets container/certs

# Passphrase (minimum 8 characters; there is no recovery if lost)
printf '%s\n' 'replace-with-strong-passphrase' > container/secrets/passphrase
# Bearer connection token shared with household devices (not the book passphrase)
openssl rand -hex 32 > container/secrets/token
chmod 600 container/secrets/passphrase container/secrets/token

# Self-signed TLS certificate for LAN use and internal upstream pinning
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 \
  -keyout container/certs/server.key -out container/certs/server.crt \
  -days 365 -nodes -subj "/CN=caishen.local" \
  -addext "subjectAltName=DNS:caishen.local,IP:127.0.0.1"
chmod 600 container/certs/server.key
```

`container/compose.yaml` mounts `${CAISHEN_SECRETS_DIR:-./secrets}:/run/secrets:ro` (the parent directory, read-only, rather than individual secret files). Atomic replacement of `tokens.json` is visible across `SIGHUP` reloads, and deployments without a legacy `token` file do not fail on a missing file bind mount. If you run Tailscale or Cloudflare sidecars alongside host secrets, point `CAISHEN_SECRETS_DIR` at a host-only secrets subdirectory.

`container/entrypoint.sh` and `container/compose.yaml` support three container auth modes. The passphrase file above is mandatory in every mode, and at least one auth source must be valid. Setting only one of the two OAuth variables is rejected at startup:

1. Legacy bearer token (`CAISHEN_TOKEN_FILE=/run/secrets/token`, the default when unset). The commands above create this file.
2. Multi-token `CAISHEN_TOKENS_FILE`-only. Unset the legacy token with an empty assignment: `CAISHEN_TOKEN_FILE= CAISHEN_TOKENS_FILE=/run/secrets/tokens.json`.
3. OAuth 2.1-only. Unset the legacy token the same way and set both OAuth variables: `CAISHEN_TOKEN_FILE= CAISHEN_OAUTH_ISSUER=https://ledger.example.com CAISHEN_OAUTH_ADMIN_SECRET_FILE=/run/secrets/oauth_admin_secret`.

Compose keeps an empty `CAISHEN_TOKEN_FILE=` (`${CAISHEN_TOKEN_FILE-/run/secrets/token}` does not fall back to `/run/secrets/token`). See Scoped tokens for the zero-downtime `SIGHUP` reload.

## Mode 1: Self-signed nginx TLS (LAN / VPN)

1. Build and start with Podman Compose:

```bash
podman compose -f container/compose.yaml up --build -d
```

(Under Docker, substitute `docker compose` for `podman compose`.)

`container/compose.yaml` publishes `${CAISHEN_PUBLISH_ADDR:-0.0.0.0}:8443:8443`, defaulting to `0.0.0.0` for LAN and VPN access. This mode uses the legacy bearer token by default (`CAISHEN_TOKEN_FILE=/run/secrets/token` when unset). The same compose file also starts multi-token-only (`CAISHEN_TOKEN_FILE= CAISHEN_TOKENS_FILE=/run/secrets/tokens.json`) or OAuth 2.1-only (`CAISHEN_TOKEN_FILE= CAISHEN_OAUTH_ISSUER=https://ledger.example.com CAISHEN_OAUTH_ADMIN_SECRET_FILE=/run/secrets/oauth_admin_secret`). Setting only one of the two OAuth variables is rejected at startup. Secret files are read from the read-only parent mount `${CAISHEN_SECRETS_DIR:-./secrets}:/run/secrets:ro`.

2. Verify TLS and authentication:

```bash
curl --cacert container/certs/server.crt https://127.0.0.1:8443/api/v1/health
curl --cacert container/certs/server.crt \
  -H "Authorization: Bearer $(cat container/secrets/token)" \
  https://127.0.0.1:8443/api/v1/status
```

Plaintext HTTP (`http://127.0.0.1:8443/...`) is rejected with HTTP `400` and no redirect fallback. `container/nginx.conf` enforces per-IP `limit_req_zone` rate limits (`caishen_oauth`, `caishen_mcp`, `caishen_api`) returning HTTP `429` without writing tokens or query strings to stdout or stderr. On every proxying location, `container/nginx.conf` overwrites `X-Real-IP` and `X-Forwarded-For` to `$remote_addr`.

`caishen host` trusts those rewritten headers only when `--trust-proxy-headers <none|x-real-ip|x-forwarded-for>` (`CAISHEN_TRUST_PROXY_HEADERS`) says so. The default is `none` (fail-closed): client-supplied forwarding headers are ignored, so a direct loopback client cannot spoof its address to evade rate limits. In front of this nginx config, set `CAISHEN_TRUST_PROXY_HEADERS=x-real-ip` on the `caishen host` process (or pass `--trust-proxy-headers x-real-ip`). `x-forwarded-for` is the other accepted value and reads only the rightmost canonicalized IP. Either setting turns on per-IP auth and OAuth throttling inside `caishen host` next to nginx's edge `limit_req_zone` rules. Those host limits are independent of the edge zones: bearer `401` lockout, `/oauth/authorize` consent failures, `/oauth/register` dynamic client registration, and `/oauth/token` exchanges each return `429` with `Retry-After`.

## Mode 2: Caddy automatic Let's Encrypt ACME (public domain)

Remote AI connectors that require a publicly trusted TLS certificate can connect directly to a domain fronted by Caddy (`container/compose.caddy.yaml` + `container/Caddyfile`).

1. Point DNS (`A`/`AAAA`) for your domain (for example `ledger.example.com`) at your host and allow inbound TCP `80`, TCP `443`, and UDP `443`. Block inbound WAN traffic to host port `8443` in your firewall.
2. Start the stack:

```bash
CAISHEN_PUBLISH_ADDR=127.0.0.1 CAISHEN_DOMAIN=ledger.example.com \
  podman compose -f container/compose.yaml -f container/compose.caddy.yaml up --build -d
```

`CAISHEN_PUBLISH_ADDR=127.0.0.1` publishes host port `8443` on loopback instead of `0.0.0.0`, paired with the firewall rule above as defense in depth. Behind Caddy, nginx's `$remote_addr` is the sidecar container address. Recovering a public client IP requires a separately trusted upstream proxy boundary. Leave `CAISHEN_TRUST_PROXY_HEADERS` at `none` until that boundary rewrites forwarding headers. `x-real-ip` here would key every client to the sidecar address. Desktop and mobile clients use `trust_public_roots` for this certificate.

3. Verify public TLS and OAuth metadata resolution:

```bash
curl -fsS https://ledger.example.com/api/v1/health
curl -fsS https://ledger.example.com/.well-known/oauth-protected-resource
```

Caddy automatically obtains and renews Let's Encrypt certificates, pins upstream TLS to `container/certs/server.crt` (zero skip-verify), flushes SSE streams immediately (`flush_interval -1`), forwards `X-Forwarded-Host` and `X-Forwarded-Proto`, and scrubs `Authorization`, `Cookie`, and query strings from access logs.

## Mode 3: Tailscale Serve and optional Funnel (`*.ts.net`)

Tailscale Serve provides automatic public-CA Let's Encrypt certificates for `https://<node>.<tailnet>.ts.net` with zero inbound router ports and zero kernel privileges (`TS_USERSPACE=true`).

1. In the Tailscale Admin Console, enable **HTTPS Certificates** for your tailnet and generate a reusable auth key. Save it to a secret file:

```bash
printf '%s\n' 'tskey-auth-replace-me' > container/secrets/tailscale_authkey
chmod 600 container/secrets/tailscale_authkey
```

2. Start in **private tailnet-only Serve mode** (`AllowFunnel` is `false` by default in `container/tailscale-serve.json`):

```bash
CAISHEN_PUBLISH_ADDR=127.0.0.1 TS_HOSTNAME=caishen \
  podman compose -f container/compose.yaml -f container/compose.tailscale.yaml up --build -d
```

3. **Optional Funnel (public internet HTTPS)**: Only if you want hosted remote MCP clients outside your tailnet to reach `https://caishen.<tailnet>.ts.net`:
   - Enable Funnel in your tailnet ACL policy.
   - Change `"AllowFunnel": { "${TS_CERT_DOMAIN}:443": true }` in `container/tailscale-serve.json`.
   - Restart the sidecar (`podman compose -f container/compose.yaml -f container/compose.tailscale.yaml restart tailscale`).
   - Pair Funnel with scoped tokens or OAuth 2.1 consent and `--allowed-origins` on `caishen host`.

Block inbound WAN traffic to host port `8443` in your firewall. `CAISHEN_PUBLISH_ADDR=127.0.0.1` publishes that port on loopback instead of `0.0.0.0`, paired with the firewall rule as defense in depth. Tailscale Serve shares the container network namespace and reaches `caishen host` on `127.0.0.1:8080` directly, without nginx. Keep `CAISHEN_TRUST_PROXY_HEADERS=none` unless an authoritative proxy strips and rewrites client IP headers. With the default, forwarding headers are ignored and cannot move a client between per-IP buckets. Bearer `401` lockout and the independent `/oauth/authorize`, `/oauth/register`, and `/oauth/token` limits still return `429` with `Retry-After`. Desktop and mobile clients use `trust_public_roots` for the `*.ts.net` certificate.

## Mode 4: Cloudflare Tunnel (`cloudflared`)

Cloudflare Tunnel establishes outbound-only tunnels from your host to Cloudflare's edge so no router ports ever need opening (works behind NAT and CGNAT).

1. In the **Cloudflare Zero Trust Dashboard** (`Networks -> Tunnels`), create a tunnel and save its token to a secret file readable by the unprivileged `cloudflared` UID (`65532`):

```bash
printf '%s' 'replace-with-cloudflared-tunnel-token' > container/secrets/cloudflared_token
chmod 600 container/secrets/cloudflared_token
# On Docker (rootful), grant read access to UID 65532:
# sudo chown 65532:65532 container/secrets/cloudflared_token
```

2. Under the tunnel's **Public Hostname** tab, add a route for your domain (for example `ledger.example.com`):
   - **Service**: `https://caishen:8443`
   - **Additional application settings -> TLS -> Origin Server Name**: `caishen.local` (matching your `server.crt` SAN)
   - **Additional application settings -> TLS -> CA Pool**: `/etc/cloudflared/upstream-ca.crt` (verifies `server.crt` without disabling TLS verification)
3. Start the overlay:

```bash
CAISHEN_PUBLISH_ADDR=127.0.0.1 \
  podman compose -f container/compose.yaml -f container/compose.cloudflared.yaml up --build -d
```

`CAISHEN_PUBLISH_ADDR=127.0.0.1` publishes host port `8443` on loopback instead of `0.0.0.0`, paired with host firewall rules as defense in depth. Behind `cloudflared`, nginx's `$remote_addr` is the sidecar container address. Recovering a public client IP requires a separately trusted upstream proxy boundary. Leave `CAISHEN_TRUST_PROXY_HEADERS` at `none` until that boundary rewrites forwarding headers. Desktop and mobile clients use `trust_public_roots` for the Cloudflare edge certificate.

4. **Cloudflare Zero Trust Access guidance**:
   - For household desktop/mobile apps or private scripts, attach a Cloudflare Access policy (IdP login or Access Service Token headers).
   - For hosted remote MCP connectors using OAuth 2.1 + PKCE, either create a Bypass rule for `/.well-known/*`, `/oauth/*`, `/mcp`, and `/books/*/mcp` (relying on CaiShen's own OAuth 2.1 + PKCE consent, Origin allowlist, and rate limiting) or configure Access Service Token headers in your MCP client.
   - Block inbound WAN traffic to host port `8443` in your firewall.

## Scoped tokens (`CAISHEN_TOKENS_FILE`)

Instead of a single all-access `CAISHEN_TOKEN_FILE`, `caishen host` supports `CAISHEN_TOKENS_FILE` for multiple named clients with hashed tokens, least-privilege scopes, and per-token toolset limits. `container/entrypoint.sh` forwards `SIGHUP` directly to `caishen host`, so the file reloads without restarting the container.

Available scopes:

| Scope | Grants | Recommended default for AI clients |
|---|---|---|
| `ledger:read` | Read accounts, balances, net worth, budget, reports, search | Enabled |
| `ledger:write` | Update balances, create/edit records, confirm unchanged | Enabled |
| `ledger:delete` | Destructive record deletions | **Off by default** (opt-in) |
| `ledger:secrets` | Plaintext secret reveal (`reveal_secret`) | **Off by default** (opt-in) |
| `ledger:admin` | Backups, compaction, book settings, audit log inspection | **Off by default** (opt-in) |

Example `container/secrets/tokens.json` (JSON array; generate SHA-256 hex digests with `printf '%s' "$RAW_TOKEN" | sha256sum`; never store plaintext tokens in the file). Each entry may include `"allow_rpc"` (default `false` when omitted):

```json
[
  {
    "id": "ai-assistant-daily",
    "sha256_hex": "<64-hex-sha256-of-ai-token>",
    "scopes": ["ledger:read", "ledger:write"],
    "allowed_toolsets": ["core", "daily", "readonly"]
  },
  {
    "id": "ai-readonly-auditor",
    "sha256_hex": "<64-hex-sha256-of-readonly-token>",
    "scopes": ["ledger:read"],
    "allowed_toolsets": ["readonly"]
  },
  {
    "id": "household-admin-device",
    "sha256_hex": "<64-hex-sha256-of-admin-token>",
    "scopes": [
      "ledger:read",
      "ledger:write",
      "ledger:delete",
      "ledger:secrets",
      "ledger:admin"
    ],
    "allowed_toolsets": ["core", "daily", "readonly"]
  },
  {
    "id": "household-desktop",
    "sha256_hex": "<64-hex-sha256-of-desktop-token>",
    "scopes": ["ledger:read", "ledger:write"],
    "allow_rpc": true
  }
]
```

`"allow_rpc": true` grants that entry full desktop and mobile `/api/v1/*` RPC and command authority, including sensitive and destructive app operations. MCP scopes and `allowed_toolsets` govern `/mcp`. OAuth 2.1 tokens never receive RPC access. Leave `allow_rpc` off for connector and auditor tokens.

Multi-token-only startup is auth mode 2. Unset the legacy token and point `CAISHEN_TOKENS_FILE` at the file inside the parent secrets mount (`${CAISHEN_SECRETS_DIR:-./secrets}:/run/secrets:ro`). The other two modes are the legacy bearer token (`CAISHEN_TOKEN_FILE=/run/secrets/token`) and OAuth 2.1-only:

```bash
chmod 600 container/secrets/tokens.json
CAISHEN_TOKEN_FILE= CAISHEN_TOKENS_FILE=/run/secrets/tokens.json \
  podman compose -f container/compose.yaml up --build -d
```

Scopes and `allowed_toolsets` are enforced at both `tools/list` and `tools/call` so unauthorized tools are neither advertised nor callable.

Zero-downtime reload: write a temp file in `container/secrets/`, `chmod 600`, `mv` it onto `container/secrets/tokens.json`, then send `HUP`. `container/entrypoint.sh` forwards that signal directly to `caishen host` and does not restart the container:

```bash
chmod 600 container/secrets/tokens.json.new
mv container/secrets/tokens.json.new container/secrets/tokens.json
podman compose -f container/compose.yaml kill -s HUP caishen
```

Under Docker, send the same signal with `docker compose -f container/compose.yaml kill -s HUP caishen`.

Desktop and mobile token rotation uses the same reload and does not restart the container:

1. Add the new `"allow_rpc": true` entry beside the old one, then atomic `mv` and `kill -s HUP`.
2. Reconnect each desktop and mobile device with the new token.
3. Remove the old entry, then atomic `mv` and `kill -s HUP` again.

Duplicate `sha256_hex` values are rejected on load and on reload. A failed reload keeps the previous valid token set.

## Model Context Protocol (MCP) and OAuth 2.1 remote connectors

`caishen host` exposes MCP Streamable HTTP (`POST`, `GET` SSE stream, `DELETE` session teardown) at `/mcp` and multi-book alias routes at `/books/{alias}/mcp`. Clients never send the book passphrase.

### OAuth 2.1 + PKCE connector setup

For remote AI connectors that authenticate via OAuth 2.1 + PKCE instead of static headers:

OAuth 2.1-only startup is auth mode 3. Unset the legacy token and set both OAuth variables. Setting only one of `CAISHEN_OAUTH_ISSUER` and `CAISHEN_OAUTH_ADMIN_SECRET_FILE` is rejected at startup. The other two modes are the legacy bearer token (`CAISHEN_TOKEN_FILE=/run/secrets/token`) and multi-token `CAISHEN_TOKENS_FILE`-only. Write the consent admin secret into the parent secrets directory (mounted at `${CAISHEN_SECRETS_DIR:-./secrets}:/run/secrets:ro`):

```bash
printf '%s\n' 'replace-with-strong-oauth-admin-secret' > container/secrets/oauth_admin_secret
chmod 600 container/secrets/oauth_admin_secret
```

Pass this with the Mode 2, 3, or 4 compose command:

```bash
CAISHEN_TOKEN_FILE= CAISHEN_OAUTH_ISSUER=https://ledger.example.com \
  CAISHEN_OAUTH_ADMIN_SECRET_FILE=/run/secrets/oauth_admin_secret
```

Access tokens from `/oauth/token` live for `--oauth-token-ttl-secs <N>` (`CAISHEN_OAUTH_TOKEN_TTL_SECS`). The default is `3600` seconds (1 hour). Values are bounded to `60..=86400` seconds. When both are set, the CLI flag takes precedence over the environment variable. `caishen --help`, `caishen --version`, `caishen host --help`, and `caishen mcp --help` print usage or the version and exit. They do not load secrets or open a book.

1. Deploy using Mode 2 (Caddy), Mode 3 (Tailscale Serve/Funnel), or Mode 4 (Cloudflare Tunnel) so your endpoint serves a publicly trusted HTTPS certificate.
2. Configure `caishen host` with your allowed connector origins (`--allowed-origins`) and public base URL if not inferred from `X-Forwarded-Host` / `X-Forwarded-Proto`.
3. Register the MCP server URL in your remote connector:
   - Single book: `https://ledger.example.com/mcp`
   - Multi-book alias: `https://ledger.example.com/books/household/mcp`
4. The connector discovers metadata automatically via:
   - `GET /.well-known/oauth-protected-resource` (RFC 9728, including path-scoped suffixes)
   - `GET /.well-known/oauth-authorization-server` (RFC 8414)
   - `POST /oauth/register` (RFC 7591 Dynamic Client Registration)
   - `GET/POST /oauth/authorize` and `POST /oauth/token` (OAuth 2.1 + PKCE consent flow issuing scoped short-lived tokens; `ledger:secrets` and `ledger:delete` stay opt-in).

`container/nginx.conf` and `container/Caddyfile` pass through `Origin`, `Mcp-Session-Id`, `Mcp-Protocol-Version`, `Last-Event-ID`, `X-Caishen-Toolsets`, `X-Forwarded-Proto`, and `X-Forwarded-Host` with unbuffered SSE streaming (`proxy_buffering off`, `proxy_read_timeout 3600s` in nginx; `flush_interval -1`, `read_timeout 3600s` in Caddy).

### Direct Bearer token MCP client configuration

Verify `/mcp` over TLS with a scoped Bearer token and toolset profile:

```bash
curl --cacert container/certs/server.crt \
  -X POST https://127.0.0.1:8443/mcp \
  -H "Authorization: Bearer $(cat container/secrets/token)" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "X-Caishen-Toolsets: core" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"1.0"}}}'
```

Remote MCP client configuration (Streamable HTTP over HTTPS):

```json
{
  "mcpServers": {
    "caishen": {
      "url": "https://ledger.example.com/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_CAISHEN_SCOPED_TOKEN",
        "X-Caishen-Toolsets": "core"
      }
    }
  }
}
```

### Multi-book routing (`--books-config`)

To serve multiple separate encrypted books from one host (for example personal household vs business entity), define a `books.json` array and pass `--books-config /etc/caishen/books.json` (each passphrase stays in its own mounted `0600` file, never inline in JSON or CLI flags):

```json
[
  {
    "alias": "household",
    "book_dir": "/data/books/household",
    "backup_dir": "/data/backups/household",
    "passphrase_file": "/run/secrets/passphrase_household",
    "time_zone": "America/New_York"
  },
  {
    "alias": "business",
    "book_dir": "/data/books/business",
    "backup_dir": "/data/backups/business",
    "passphrase_file": "/run/secrets/passphrase_business",
    "time_zone": "America/New_York"
  }
]
```

Each alias is routed by `container/nginx.conf` and `container/Caddyfile` to `/books/{alias}/mcp` (for example `/books/household/mcp` and `/books/business/mcp`), while `/mcp` targets the primary `--book-dir` book.

### Local stdio MCP (`caishen mcp`)

For local AI assistants and MCP clients that launch a stdio subprocess, use `caishen mcp` with secret files or environment variables (never pass `--passphrase` or `--token` in command-line arguments):

- Local encrypted book directly:
  ```bash
  CAISHEN_PASSPHRASE_FILE=/path/to/passphrase caishen mcp --book /path/to/book --toolsets core
  ```
- Remote stdio bridge. `caishen mcp --url <https://...> [--cert-file <PATH>]` always uses the unified Streamable HTTP `/mcp` endpoint. The URL may be the primary path (`/mcp`) or a multi-book alias (`/books/{alias}/mcp`).

  For a Mode 1 self-signed nginx host, pass `--cert-file` (or set `CAISHEN_CERT_FILE`). That disables public WebPKI roots and pins verification to the PEM bundle or DER certificate:

  ```bash
  CAISHEN_TOKEN_FILE=/path/to/token \
    caishen mcp --url https://caishen.local:8443/mcp \
    --cert-file container/certs/server.crt --toolsets core
  ```

  Modes 2, 3, and 4 present a publicly trusted certificate. Omit `--cert-file` so the bridge uses standard WebPKI public roots:

  ```bash
  CAISHEN_TOKEN_FILE=/path/to/token \
    caishen mcp --url https://ledger.example.com/books/household/mcp --toolsets daily
  ```

In `--url` mode the server bearer token, or the OAuth grant, is the scope authority. The bridge rejects `--allow-local-paths` and the local scope flags `--scopes`, `--allow-secrets`, `--allow-delete`, and `--allow-admin`. `--toolsets core|daily|readonly` and `--readonly` select the active toolset and send it as `X-Caishen-Toolsets`.

## Security guarantees

- **Fail-closed startup and healthchecks**: Startup fails closed across all three auth modes. The passphrase is mandatory and bounded: if it is missing, empty, non-regular (for example, an accidental bind-mount directory), or larger than 64 KiB, the entrypoint exits nonzero before opening or creating any book directory. At least one valid auth source is required (legacy bearer token, multi-token file, or a complete OAuth 2.1 pair). A partial OAuth configuration (only one of `CAISHEN_OAUTH_ISSUER` and `CAISHEN_OAUTH_ADMIN_SECRET_FILE`) is rejected at startup. Secret environment variables are scrubbed from PID 1 before nginx is launched. The canonical `HEALTHCHECK` in `container/Containerfile` (inherited directly by `container/compose.yaml`) verifies a live `nginx` PID, TCP listener availability on `127.0.0.1:8443`, and `GET /api/v1/health` HTTP `200` on `127.0.0.1:8080`.
- **Hardened runtime posture**: Both `caishen host` and `nginx` run as unprivileged UID/GID `10001:10001`. `container/compose.yaml` enforces a read-only root filesystem (`read_only: true`), drops all Linux capabilities (`cap_drop: [ALL]`), enables `no-new-privileges:true`, and limits writable storage to `/data/book`, `/data/backups`, and small `tmpfs` mounts. All three internet overlays likewise run `read_only: true`, drop capabilities, enable `no-new-privileges:true`, and avoid hardcoded secrets.
- **TLS, rate limiting, and response hardening**: Reverse proxies accept only TLS 1.2 and TLS 1.3 with AEAD cipher suites, disable TLS session tickets, omit server version banners, enforce `limit_req_zone` throttling (`429` with `Retry-After`), and emit `Strict-Transport-Security: max-age=31536000`, `Cache-Control: no-store`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `X-Frame-Options: DENY` headers alongside `caishen host` API security headers.
- **Trusted proxy client IP**: `--trust-proxy-headers <none|x-real-ip|x-forwarded-for>` (`CAISHEN_TRUST_PROXY_HEADERS`) defaults to `none`. Client-supplied `X-Real-IP` and `X-Forwarded-For` are ignored, so a direct loopback or Tailscale Serve peer cannot spoof an address to evade rate limits. Set `x-real-ip` when `container/nginx.conf` fronts the host: that config overwrites both headers to `$remote_addr` on every proxying location. `x-forwarded-for` trusts only the rightmost canonicalized IP. Keep `none` for Mode 3 Tailscale Serve, which connects straight to `127.0.0.1:8080`, unless an authoritative proxy strips and rewrites the headers. Inside the host, per-IP limits on bearer `401` lockout are separate from per-IP limits on `/oauth/authorize` consent failures, `/oauth/register` dynamic client registration, and `/oauth/token` exchanges. Each of those returns `429` with `Retry-After`, beside nginx `limit_req_zone` at the edge.
- **No secrets in argv or logs**: Secrets are read once from mounted files or environment variables (bounded to 64 KiB) and cleared from the process environment. Access logs record only remote address, timestamp, method, normalized URI path, status, and response byte count - never request bodies, response bodies, query strings, cookies, or `Authorization` headers.
- **Hosted backups**: `POST /api/v1/commands/backup` accepts no destination path from clients. Backups run through `Book::backup_to` on the server's open handle into `/data/backups` (mapped to `CAISHEN_HOST_BACKUP_DIR`), draining in-flight writes, checkpointing, and holding the write/compaction gate until the encrypted copy finishes. The passphrase is never written beside the backup.

## Reference-book timings

Measured in `--release` against the exact `SPEC.md` section 5 reference book:

- **Dataset**: 15 people, 200 accounts, 100,000 balance observations, 500 net-worth snapshots, 80 budget lines, and 200 MiB (50 x 4 MiB) of encrypted attachments stored in `attachment_chunk` (unread during launch and register paint). Plus a separate 2,000-row register book with an unread 4 MiB attachment.
- **Measurement host**: `Intel(R) Core(TM) Ultra 9 386H` (16 cores), 62 GiB RAM, `Linux 7.4.0-rc3-2-cachyos-rc x86_64`, Rust `--release` (`rustc 1.95`).
- **Commands**:
  - Embedded: `cargo test --release -p caishen-core --features engine --test perf -- --nocapture`
  - Hosted / phone over TLS (`caishen host` behind TLS reverse proxy + `caishen_remote::Client`): `cargo test --release -p caishen-remote --test perf -- --nocapture`

| Benchmark | `SPEC.md` section 5 target | Measured (`--release`) | Attachment blob reads | Result |
|---|---:|---:|---:|---|
| Embedded: cold unlock -> interactive register (`Book::open` + `needs_review` + `list_accounts` + `footer`) | `< 1,000 ms` | **858 ms** (`open` 694 ms, `review` 160 ms, `list` 1 ms, `footer` 1 ms) | `0` | PASS |
| Embedded: balance edit updating row + footer + today's snapshot (5 sequential edits) | `< 100 ms` | **39 ms** median / **92 ms** max (`[92, 37, 40, 39, 39] ms`) | `0` | PASS |
| Embedded: 2,000-row register load + footer (virtualized in UI) | smooth, 0 attachment reads | **20 ms** | `0` | PASS |
| Hosted / phone over TLS: first register interactive (`status` + `needs_review` + `list_accounts`) | `< 1,000 ms` | **212 ms** | `0` | PASS |
| Hosted / phone over TLS: balance edit round trip (`Client::save_balance`, 5 edits) | `< 300 ms` | **34 ms** median / **91 ms** max (`[91, 34, 34, 37, 33] ms`) | `0` | PASS |
| Hosted / phone over TLS: 2,000-row register fetch (virtualized in UI) | smooth, 0 attachment bytes | **52 ms** | `0` | PASS |

Notes:

- Every benchmark enforces `Book::attachment_blob_read_count() == 0` during launch, register painting, footer computation, and balance edits. An explicit post-benchmark spot check of `Book::read_attachment_bytes` on a 4 MiB attachment in the 200 MiB store verifies exact byte recovery and increments the counter from `0` to `1`.
- Register grids virtualize rows in the UI so 2,000-row registers render only visible rows while keeping attachment payloads unread.
- The storage encryption proof lives separately in `specs/proof/encryption.md`.
