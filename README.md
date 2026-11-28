<!-- SPDX-FileCopyrightText: 2026 VisorCraft LLC -->
<!-- SPDX-License-Identifier: GPL-3.0-only -->

<p align="center">
  <img src="apps/desktop/icons/512x512.png" alt="CaiShen logo" width="220">
</p>

<h1 align="center">CaiShen</h1>

<p align="center">
  <strong>Your Encrypted Ledger.</strong>
</p>

<p align="center">
  A private, local-first encrypted household financial ledger for Linux, macOS,
  Windows, iOS, Android, and self-hosted containers. Pronounced "cash in",
  CaiShen is named after the Chinese god of wealth (in Thai, via Teochew,
  ไฉ่ซิงเอี๊ย / Chai Sing Ia, เทพเจ้าแห่งโชคลาภ, the god of fortune).
</p>

CaiShen v1.0.0 replaces sprawling household spreadsheets with an encrypted,
typed ledger (schema v18) backed by `mongreldb-kit` (`v0.67.1`). Desktop builds
open encrypted books directly in-process with the network off, while optional
hosted containers and zero-engine mobile builds share the exact same registers
over TLS.

## Why CaiShen?

- **Always-on encryption**: every book is created and opened with Argon2id key
  derivation and AES-256-GCM storage encryption via `mongreldb-kit 0.67.1`.
  There is no plaintext mode and no hidden recovery backdoor.
- **Exact integer money math**: all balances, limits, and valuations are stored
  as exact `i64` minor units with `i128` / `BigInt` arithmetic, inline BigInt
  `+/-` balance math, and multi-currency FX conversion (zero floating-point
  rounding). Blank means unknown, never zero.
- **Boxes and Spreadsheet view modes across all 17 screens**: switch seamlessly
  between structured card/box layouts and rapid Excel-style inline spreadsheet
  entry (including Net worth, Needs review, Contributions, Benefits, Identity &
  credit scores, and Reminders) with pinned `tfoot` exact-BigInt totals, compact
  single-line row actions, 1-click Confirm unchanged and Mark closed / Reopen
  controls, Hide `$0` quick toggle, formula-safe `"Copy TSV"` export across all
  17 registers (including the unified Register and Audit Log), keyboard cell
  navigation (`Ctrl+Home`/`End`, `PageUp`/`PageDown`, and Needs review
  fast-triage with `Enter`/`Shift+Enter`), and Open / Closed / All filtering.
- **Power-user navigation, financial insights & visual telemetry**: Command
  Palette (`Ctrl+J`) with live Account jump, quick actions, and lock-purged MRU
  history; global search (`Ctrl+K`) with table filter chips and recent searches;
  smart active-screen filter focus (`Ctrl+F`); topbar auto-lock and EN/TH quick
  toggles; Keyboard Shortcuts reference (`?`), instant Privacy Mask
  (`Ctrl+Shift+M`), collapsible icon-rail sidebar (`Ctrl+B`), and `Alt+1..9`
  screen jumps. Inspect Net Worth Bucket Breakdown bars, Assets/Liabilities
  chart overlays with hover crosshair, side-by-side Snapshot Comparison,
  Multi-Currency Exposure, Retirement Tax-Treatment Mix, Property Equity vs.
  Mortgage Debt bars, Estimated Annual Interest, Monthly/Annualized Budget
  toggles with an Upcoming Bills Timeline, Credit Score Trend Sparklines, 100%
  Beneficiary share bars, strict-UTC renewal/due/expiry/filing-window
  countdowns, collapsible add/edit form cards, an Account Details drawer
  (Quick Balance entry, inline Notes, balance history sparkline, drag-and-drop
  encrypted attachments), and clean print-to-PDF stylesheets.
- **Native-style right-click context menus**: custom Grexa-themed context menus
  across every register row, spreadsheet table, text input, and page background
  (replacing default WebView menus and clearing synchronously on lock).
- **17 dedicated registers**: Needs review, Net worth (with historical snapshots
  and entity toggle), unified Register, Credit cards (including multi-requirement
  Sign-Up Bonuses, reward rules, prior products, and authorized users), Bank
  accounts, Investments (brokerage, digital assets, receivables, expected
  inflows, FX quotes), Retirement, Education (529 plans plus school profiles,
  courses, and funding), Benefits, Assets & property (real estate, vehicles with
  odometer/values/warranties, and loans), Insurance, unified Budget (monthly
  bills, multi-job salaries with payroll splits, and services), Contributions
  household dashboard, Tax payments (with processor-fee-on-top tracking), Loyalty
  programs & sold points, Identity & credit scores, and Reminders.
- **13 Grexa themes, accessibility & mobile UX**: Follow system, Light, Dark,
  OLED Black, Gentle Gecko, Black Knight, Diamond, Dreams, Paranoid, Red Velvet,
  Subspace, Tiefling, and Vibes with live palette swatches and density preview,
  paired with High Contrast and Reduced Motion modes, WCAG 2.1 AA skip links,
  a Live ARIA Announcer, and a responsive mobile bottom-nav touch sheet.
- **Day-one localization**: Mozilla Fluent (`en` and `th`) with live language
  switching, offline static bundles, and automated key/variable parity checks.
- **100% headless MCP**: 38 consolidated tools (`core`, `daily`, `readonly`
  toolsets), 12 static resources, 12 resource templates, and 12 prompts over
  local stdio or remote Streamable HTTP with safe-by-default permissions
  (secrets, destructive deletes, and admin ops require explicit opt-in) and
  OAuth 2.1 + PKCE support.
- **Desktop, zero-engine Mobile, and TLS Container Host**: shared React 19 /
  TypeScript frontend in Tauri 2 across desktop and mobile with 186/186 IPC
  command parity. Mobile builds depend on `caishen-remote` and engine-free
  `caishen-core` with zero `mongreldb-core` or `mongreldb-query` edges.

## Build from source

CaiShen pins Rust `1.95+` (edition 2021) and requires Node.js 22+ for the UI
bundle. Desktop builds need standard Tauri 2 OS prerequisites (WebKitGTK on
Linux, Xcode Command Line Tools on macOS, WebView2 on Windows). `caishen` (the
host and MCP CLI binary) requires no UI toolkit.

```bash
git clone https://github.com/visorcraft/CaiShen.git
cd CaiShen

# 1. Install UI dependencies and build the shared frontend bundle
npm --prefix ui ci
npm --prefix ui run build

# 2. Build release binaries (desktop app + headless host/MCP CLI)
cargo build --release -p caishen-desktop -p caishen-host

# Launch desktop or inspect CLI usage
target/release/caishen-desktop
target/release/caishen
```

Run the fast verification suite (excluding the slow debug `tests/perf.rs`
200 MiB reference-book generator, which is intended for `--release`):

```bash
python3 -B scripts/check_locale_sync.py
python3 -B scripts/test_check_locale_sync.py
npm --prefix ui run typecheck && npm --prefix ui test && npm --prefix ui run build
cargo test -p caishen-core --no-default-features
cargo test -p caishen-mcp -p caishen-host -p caishen-desktop -p caishen-mobile
cargo test -p caishen-remote --lib --test remote
cargo clippy --workspace --all-targets -- -D warnings
```

Android cross-check (zero database engine linked into `caishen-mobile`):

```bash
CC_aarch64_linux_android="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android24-clang" \
  cargo check -p caishen-mobile --target aarch64-linux-android
cargo tree -p caishen-mobile -i mongreldb-core --target aarch64-linux-android
cargo tree -p caishen-mobile -i mongreldb-query --target aarch64-linux-android
```

## Desktop quick start

1. Launch `caishen-desktop`.
2. On the Unlock screen, either pick an existing encrypted ledger from your
   recent books list (up to 16 recent books remembered per device) or create a
   new book.
3. When creating a new book, pick any parent directory: CaiShen automatically
   proposes a dedicated `CaiShen` subfolder (unless the selected folder is
   already named `CaiShen` or ends in `.caishen`) and refuses non-empty
   directories so ledger files are never scattered into an existing folder.
4. Enter a passphrase of at least 8 characters twice (guided by a live Unicode
   passphrase strength meter) and confirm that a lost passphrase cannot be
   recovered.
5. Complete the optional first-run **8-step Setup Wizard** (First Person
   [required], Property, Vehicles, Loyalty programs, Retirement accounts,
   Investment accounts, Checking accounts, and Credit cards).
6. Switch between **Boxes** and **Spreadsheet** view modes on any register
   screen, filter registers by **Open**, **Closed**, or **All** status, and use
   right-click context menus, inline `⋯` row menus, or the Account Details
   drawer to confirm, update, close, or reopen accounts.
7. Open **Settings** for dedicated blades:
   - **Preferences**: Appearance (13 Grexa themes, contrast, motion, density),
     Workflow (default view mode, start screen, default account status filter,
     date format, amount masking, clipboard auto-clear timer, and safe layout
     reset), and Language (`en` / `th`, also toggleable from the topbar).
   - **Ledger** (when unlocked): People (household member management), Ledger &
     Security (reporting currency, time zone, staleness windows, idle auto-lock
     timeout from `1-1440` minutes or **Never** with topbar quick toggle, Hosted
     TLS diagnostics, audit log, health check), Reminders & Alerts (lead times,
     horizon preview, and deduplicated OS desktop notifications), Backup &
     Export (encrypted book copies and CSV register exports), and AI & MCP
     (stdio/HTTPS endpoints and scopes).
   - **Info**: About, offline Licenses, and Credits.

Keyboard shortcuts and context controls:

- `Ctrl+K` / `Cmd+K`: focus global search across the unlocked book (with table
  filter chips and recent searches).
- `Ctrl+J` / `Cmd+J`: open the Command Palette for live Account jump, quick
  actions, screen jumps, and lock-purged MRU history.
- `Ctrl+F` / `Cmd+F`: focus the active screen's filter or search input.
- `?`: open the Keyboard Shortcuts reference modal.
- `Ctrl+Shift+M` / `Cmd+Shift+M`: toggle Privacy Mask to hide/show monetary amounts.
- `Ctrl+B` / `Cmd+B`: toggle the collapsible icon-rail sidebar.
- `Alt+1..9`: jump directly to the first nine ledger screens.
- `Ctrl+Shift+L` / `Cmd+Shift+L`: lock the book immediately.
- `Ctrl+Z` / `Cmd+Z`: undo the last edit in the register grid (up to 50 steps).
- `Ctrl+Shift+O` / `Cmd+Shift+O`: open the selected account's login URL in your
  system browser.
- `Arrow keys`, `Tab` / `Shift+Tab`, `Ctrl+Home` / `Ctrl+End`,
  `PageUp` / `PageDown`, `Enter`, `Esc`, or typing directly into a selected
  balance cell (including inline BigInt `+/-` math) for rapid inline editing;
  use `Enter` / `Shift+Enter` for fast-triage in Needs review.
- **Right-click** any row, spreadsheet cell, text field, or page background (or
  click `⋯` on a row) for contextual actions (`Confirm unchanged`, `Mark closed`
  / `Reopen`, `Clear to unknown`, `Details`, `Attachments`, `Copy`, `Delete`).

## CLI and MCP quick start

The `caishen` binary (`apps/host`) serves both the headless household HTTPS host
(`caishen host`) and local/remote Model Context Protocol bridges (`caishen mcp`).
Secrets are never accepted on the command line (`--passphrase` and `--token` are
rejected); pass them via `*_FILE` paths or environment variables, which are read
once and cleared from the process environment immediately.

```bash
# Local encrypted book over stdio (safe defaults: ledger:read + ledger:write)
CAISHEN_PASSPHRASE_FILE=/path/to/passphrase \
  caishen mcp --book /path/to/book --toolsets core

# Focused daily check-in profile (16 tools) or strictly read-only (14 tools)
CAISHEN_PASSPHRASE_FILE=/path/to/passphrase \
  caishen mcp --book /path/to/book --toolsets daily
CAISHEN_PASSPHRASE_FILE=/path/to/passphrase \
  caishen mcp --book /path/to/book --toolsets readonly

# Explicit opt-in for privileged scopes (all OFF by default)
CAISHEN_PASSPHRASE_FILE=/path/to/passphrase \
  caishen mcp --book /path/to/book --allow-secrets --allow-delete --allow-admin

# Bridge stdio MCP client to a remote TLS caishen host
CAISHEN_TOKEN_FILE=/path/to/token CAISHEN_CERT_FILE=/path/to/server.crt \
  caishen mcp --url https://ledger.example.com:8443 --toolsets core

# Run loopback-only household host behind your TLS reverse proxy
CAISHEN_PASSPHRASE_FILE=/path/to/passphrase CAISHEN_TOKEN_FILE=/path/to/token \
  caishen host --book-dir /path/to/book --backup-dir /path/to/backups \
  --bind 127.0.0.1:8080 --time-zone UTC
```

Copy-paste stdio MCP client configuration (`core` toolset, safe defaults):

```json
{
  "mcpServers": {
    "caishen": {
      "command": "/usr/local/bin/caishen",
      "args": ["mcp", "--book", "/path/to/household/CaiShen", "--toolsets", "core"],
      "env": {
        "CAISHEN_PASSPHRASE_FILE": "/path/to/secrets/passphrase"
      }
    }
  }
}
```

## Self-hosted and remote access

The optional container stack under `container/` runs `caishen host` on loopback
behind a hardened TLS reverse proxy using Podman (or Docker with the exact same
Compose files). Four deployment modes are included:

| Mode | Compose files | Public CA TLS | Inbound router ports | Best for |
| ---- | ------------- | ------------- | -------------------- | -------- |
| 1. Self-signed nginx TLS | `container/compose.yaml` | Self-signed (pin `server.crt`) | None (LAN / VPN) | Home LAN, WireGuard, desktop and mobile sync |
| 2. Caddy Let's Encrypt ACME | `compose.yaml` + `compose.caddy.yaml` | Automatic Let's Encrypt | `80`, `443` | Own domain + hosted remote MCP connectors |
| 3. Tailscale Serve / Funnel | `compose.yaml` + `compose.tailscale.yaml` | Automatic `*.ts.net` Let's Encrypt | None | Private tailnet HTTPS or opt-in public Funnel |
| 4. Cloudflare Tunnel | `compose.yaml` + `compose.cloudflared.yaml` | Automatic Cloudflare edge TLS | None | Public domain behind NAT/CGNAT + Zero Trust Access |

Remote hosts support:

- **OAuth 2.1 + PKCE** discovery (`/.well-known/oauth-protected-resource`,
  `/.well-known/oauth-authorization-server`, dynamic client registration, and
  scoped consent keeping `ledger:secrets` and `ledger:delete` opt-in).
- **Scoped multi-token files (`CAISHEN_TOKENS_FILE`)** with SHA-256 hashed
  tokens, per-client scopes, per-token toolset caps, and `SIGHUP` hot reload.
- **Multi-book routing (`--books-config`)** exposing named books at
  `/books/{alias}/mcp` alongside the default `/mcp` route.

See [container/README.md](container/README.md) for full setup instructions,
rate-limiting posture, and reference-book benchmarks.

## Security, privacy, and data locations

CaiShen ships zero telemetry, zero author-run cloud services, and zero embedded
bank WebViews.

| Data | Default location | Notes |
| ---- | ---------------- | ----- |
| Desktop per-device settings | `~/.config/org.visorcraft.caishen/settings.json` (Linux) / Tauri `app_config_dir()` | Atomic `0600` temp-file write; stores theme, language, view mode, column layouts, and up to 16 recent book paths. Zero passphrases, secrets, or balances. |
| OS notification dedup cache | `~/.config/org.visorcraft.caishen/agenda_notifications.json` (Linux) / Tauri `app_config_dir()` | Atomic `0600` temp-file write; stores only a random per-device salt and bounded SHA-256 hashes (zero plaintext paths, titles, dates, amounts, or secrets) so unlocking/restarting never re-shows already-seen OS toasts and bursts of >3 reminders coalesce into one summary notification. |
| Encrypted ledger book | User-chosen folder (e.g., `~/Documents/CaiShen`) | Argon2id + AES-256-GCM sealed `mongreldb-kit` directory (`CATALOG`, `_meta`, `tables`). Passphrase is never stored inside the book. |
| Mobile connection token | OS Keychain (`org.visorcraft.caishen.mobile`) | Gated behind OS unlock; dropped on idle/background with `FLAG_SECURE` / privacy curtain. |
| Hosted container book & backups | Named volume `caishen_book` and `container/backups` | Container image contains no book, no passphrase, no tokens, and no TLS keys. |

Additional security controls:

- **Encrypted secret columns & clipboard auto-clear**: sensitive fields (card
  numbers, CVV, PINs, passwords, tax IDs, identity document numbers, secret
  notes) are stored encrypted, excluded from search/sort indexes, masked until
  revealed with a live 30-second auto-hide countdown, and automatically cleared
  from the OS clipboard by a dedicated background worker thread (with a live
  auto-wipe countdown, plus immediate wipe on lock).
- **Safe-by-default AI scopes**: `ledger:secrets`, `ledger:delete`, and
  `ledger:admin` are disabled by default on both local stdio and hosted MCP
  connections.
- **Encrypted audit log (schema v17)**: security-relevant reads and mutations
  are recorded inside the encrypted `audit_log` table with sanitized summaries
  (zero plaintext secret material).

## Documentation

| Need | Document |
| ---- | -------- |
| Original product specification (historical baseline) | [specs/SPEC.md](specs/SPEC.md) |
| Original implementation plan and milestones (historical baseline) | [specs/PLAN.md](specs/PLAN.md) |
| UI shell ADR, 13 Grexa themes, and i18n architecture | [specs/adr/0001-ui-shell.md](specs/adr/0001-ui-shell.md) |
| Three-host desktop encryption proof | [specs/proof/encryption.md](specs/proof/encryption.md) |
| Self-hosted container, TLS, OAuth 2.1, and benchmarks | [container/README.md](container/README.md) |
| Engineering invariants and contributor guide | [AGENTS.md](AGENTS.md) |
| Full license text | [LICENSE](LICENSE) |

## Contributing and support

Contributions are welcome. Read [AGENTS.md](AGENTS.md) for workspace boundaries,
schema migration rules, and required checks before opening a pull request. Keep
changes focused, update tests and locales together, and run the full check suite
from [Build from source](#build-from-source).

- Bugs and feature requests:
  [GitHub Issues](https://github.com/visorcraft/CaiShen/issues)

## License

CaiShen is licensed under
[GPL-3.0-only](https://spdx.org/licenses/GPL-3.0-only.html). See
[LICENSE](LICENSE).

The separately maintained `mongreldb-kit` storage engine (`0.67.1`) is consumed
as a pinned dependency. CaiShen's workspace crates, desktop and mobile shells,
host binary, and frontend remain GPL-3.0-only.
