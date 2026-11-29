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

CaiShen v1.2.1 replaces sprawling household spreadsheets with a single
encrypted, typed ledger (schema v18) backed by `mongreldb-kit` (`0.67.1`). It
pairs a Tauri 2 desktop and zero-engine mobile interface with a headless CLI
for TLS-fronted hosting and Model Context Protocol (MCP) automation.

## Screenshots

Click any screenshot to view full size (captured from a synthetic demo ledger):

| | | |
| :---: | :---: | :---: |
| [![Net Worth & Stacked History](docs/screenshots/01-net-worth.png)](docs/screenshots/01-net-worth.png)<br>**Net Worth & Stacked History** | [![Unified Register (Spreadsheet Mode)](docs/screenshots/02-register-spreadsheet.png)](docs/screenshots/02-register-spreadsheet.png)<br>**Unified Register (Spreadsheet Mode)** | [![Credit Cards & Sign-Up Bonuses](docs/screenshots/03-credit-cards.png)](docs/screenshots/03-credit-cards.png)<br>**Credit Cards & Sign-Up Bonuses** |
| [![Retirement & Tax-Treatment Mix](docs/screenshots/04-retirement.png)](docs/screenshots/04-retirement.png)<br>**Retirement & Tax-Treatment Mix** | [![Assets, Property & Equity](docs/screenshots/05-property-loans.png)](docs/screenshots/05-property-loans.png)<br>**Assets, Property & Equity** | [![Budget & Upcoming Bills Timeline](docs/screenshots/06-budget.png)](docs/screenshots/06-budget.png)<br>**Budget & Upcoming Bills Timeline** |
| [![Identity & Credit Score Trends](docs/screenshots/07-identity-scores.png)](docs/screenshots/07-identity-scores.png)<br>**Identity & Credit Score Trends** | [![Reminders & Upcoming Deadlines](docs/screenshots/08-reminders.png)](docs/screenshots/08-reminders.png)<br>**Reminders & Upcoming Deadlines** | [![Settings & 13 Themes](docs/screenshots/09-appearance-themes.png)](docs/screenshots/09-appearance-themes.png)<br>**Settings & 13 Themes (Light Mode)** |

## Why CaiShen?

- **Always-on encryption**: every book is sealed with Argon2id key derivation
  and AES-256-GCM storage encryption via `mongreldb-kit 0.67.1`. There is no
  plaintext mode and no hidden recovery backdoor.
- **Exact integer money math**: all balances, limits, and valuations use exact
  `i64` minor units with `i128` / `BigInt` arithmetic, inline `+/-` balance
  expressions, and multi-currency FX conversion (zero floating-point rounding).
  Blank means unknown, never zero.
- **Boxes and Spreadsheet modes on all 17 registers**: switch cleanly between
  card layouts and Excel-style inline grids with pinned `tfoot` exact-BigInt
  totals, compact single-line row actions, 1-click Confirm unchanged and Mark
  closed / Reopen controls, Hide `$0` filtering, formula-safe `"Copy TSV"`
  export across all 17 registers and the Audit Log, and keyboard cell
  navigation (`Ctrl+Home`/`End`, `PageUp`/`PageDown`, `Enter`/`Shift+Enter`
  fast-triage).
- **17 dedicated household registers**: Needs review, Net worth (snapshots and
  entity toggle), unified Register, Credit cards (Sign-Up Bonuses, reward rules,
  prior products, authorized users), Bank accounts, Investments (brokerage,
  crypto, receivables, expected inflows, FX quotes), Retirement, Education (529
  plans, school profiles, courses, funding), Benefits, Assets & property (real
  estate, vehicles, loans), Insurance, unified Budget (bills, salaries,
  services), Contributions, Tax payments, Loyalty programs & sold points,
  Identity & credit scores, and Reminders.
- **Financial insights & visual telemetry**: Net Worth Bucket Breakdown bars,
  Assets/Liabilities chart overlays with hover crosshair, side-by-side Snapshot
  Comparison, Multi-Currency Exposure, Retirement Tax-Treatment Mix, Property
  Equity vs. Mortgage Debt bars, Estimated Annual Interest, Monthly/Annualized
  Budget toggles with an Upcoming Bills Timeline, Credit Score Trend Sparklines,
  100% Beneficiary share bars, and strict-UTC renewal/due/expiry/filing-window
  countdowns.
- **Power-user navigation & native-style menus**: Command Palette (`Ctrl+J`)
  with live Account jump, quick actions, and lock-purged MRU history; global
  search (`Ctrl+K`) with table filter chips and recent searches; active-screen
  filter focus (`Ctrl+F`); custom right-click context menus across rows, grids,
  inputs, and backgrounds; collapsible add/edit form cards; an Account Details
  drawer (Quick Balance, Notes, sparkline, drag-and-drop encrypted attachments);
  and print-to-PDF stylesheets.
- **13 themes, accessibility & mobile UX**: Follow system, Light, Dark,
  OLED Black, Gentle Gecko, Black Knight, Diamond, Dreams, Paranoid, Red Velvet,
  Subspace, Tiefling, and Vibes with High Contrast and Reduced Motion modes,
  WCAG 2.1 AA skip links, a Live ARIA Announcer, and a responsive mobile
  bottom-nav touch sheet.
- **Day-one localization**: Mozilla Fluent (`en` and `th`, 3,047 synced keys)
  with live language switching, offline static bundles, and automated
  key/variable parity checks.
- **Headless MCP & TLS container host**: 38 consolidated tools (`core`, `daily`,
  `readonly` toolsets), 12 static resources, 12 resource templates, and 12
  prompts over local stdio or Streamable HTTP with safe-by-default scopes and
  OAuth 2.1 + PKCE.
- **Desktop, zero-engine Mobile, and shared UI**: React 19 / TypeScript
  frontend across desktop and mobile with 186/186 IPC command parity. Mobile
  links only `caishen-remote` and engine-free `caishen-core` with zero database
  engine dependencies.

## Install

### Arch Linux / CachyOS (AUR)

CaiShen is published to the AUR in three flavors (all install `caishen-desktop`,
the headless `caishen` host/MCP CLI, desktop entry, AppStream metadata, and
icons):

| AUR package | Source | Install example |
| ----------- | ------ | --------------- |
| [`caishen`](https://aur.archlinux.org/packages/caishen) | Builds from GPG-signed release tag | `paru -S caishen` (or `yay -S caishen`) |
| [`caishen-bin`](https://aur.archlinux.org/packages/caishen-bin) | Prebuilt `x86_64` release tarball | `paru -S caishen-bin` (or `yay -S caishen-bin`) |
| [`caishen-git`](https://aur.archlinux.org/packages/caishen-git) | Builds latest GPG-signed `master` commit | `paru -S caishen-git` (or `yay -S caishen-git`) |

### GitHub Releases

[GitHub Releases](https://github.com/visorcraft/CaiShen/releases) publish Linux
`x86_64` desktop/CLI packages and Android `arm64-v8a` companion APKs alongside
`sha256sums.txt`:

| Artifact | Best for | Install or run |
| -------- | -------- | -------------- |
| `.pkg.tar.zst` | Arch / CachyOS (`x86_64`) | `sudo pacman -U caishen-*.pkg.tar.zst` |
| `.tar.gz` | Unpackaged Linux (`x86_64`) tree | unpack and run `bin/caishen-desktop` or `bin/caishen` |
| `.apk` | Android (`arm64-v8a`) zero-engine companion | sideload and connect to your self-hosted `caishen host` |

Release tarballs are built on Arch (`x86_64`, GTK 3 + WebKitGTK 4.1) and are not
a universal static Linux binary:

```bash
tar -xzf caishen-<version>-linux-x86_64.tar.gz
cd caishen-<version>-linux-x86_64
./bin/caishen-desktop
./bin/caishen --help
```

To install that tarball under `/usr/local`:

```bash
sudo install -Dm755 bin/caishen-desktop /usr/local/bin/caishen-desktop
sudo install -Dm755 bin/caishen /usr/local/bin/caishen
sudo cp -a share/. /usr/local/share/
```

To build an Arch package directly from a local checkout, run `makepkg -si` inside
`packaging/arch/`.

## Build from source

The repository pins Rust `1.95+` (edition 2021) and requires Node.js 22+ for
the UI bundle. Desktop builds need standard Tauri 2 OS prerequisites (WebKitGTK
on Linux, Xcode Command Line Tools on macOS, WebView2 on Windows). The headless
`caishen` host/MCP CLI binary requires no UI toolkit.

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
target/release/caishen --help
```

CLI / host only (no UI toolkit required):

```bash
cargo build --release -p caishen-host
target/release/caishen --help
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

Android cross-check (verifies zero database engine edges in `caishen-mobile`):

```bash
CC_aarch64_linux_android="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android24-clang" \
  cargo check -p caishen-mobile --target aarch64-linux-android
cargo tree -p caishen-mobile -i mongreldb-core --target aarch64-linux-android
cargo tree -p caishen-mobile -i mongreldb-query --target aarch64-linux-android
```

## Desktop quick start

1. Launch `caishen-desktop`.
2. On the Unlock screen, select an existing ledger from Recent Books (up to 16
   remembered per device) or choose **Create new ledger**.
3. Pick any parent folder: CaiShen proposes a dedicated `CaiShen` subfolder
   (unless the folder already ends with `CaiShen` or `.caishen`) and refuses
   non-empty directories so ledger files stay isolated.
4. Enter a passphrase of at least 8 Unicode characters twice (guided by a live
   strength meter) and acknowledge that a lost passphrase cannot be recovered.
5. Complete the optional **8-step Setup Wizard** (First Person [required],
   Property, Vehicles, Loyalty programs, Retirement, Investments, Checking, and
   Credit cards).
6. Switch between **Boxes** and **Spreadsheet** modes on any register, filter
   by **Open**, **Closed**, or **All**, and use right-click menus, `⋯` row
   menus, or the Account Details drawer to confirm, update, close, or reopen
   accounts.

Useful desktop surfaces:

- **Command Palette (`Ctrl+J`)**: jump straight to any screen, search open
  accounts to open Details, run quick layout/display actions, or pick from
  lock-purged recent commands.
- **Global Search (`Ctrl+K`) & Screen Filter (`Ctrl+F`)**: search across the
  book with table filter chips and recent searches, or focus the active screen's
  filter input directly.
- **Topbar quick controls**: search (`Ctrl+K`), inspect book status and
  auto-lock posture in one pill, toggle Privacy Mask (`Ctrl+Shift+M`), and open
  Settings (plus manual Refresh in hosted mode; themes, English / Thai, and
  shortcuts live in Settings and Command Palette `Ctrl+J`).
- **Settings blades**:
  - **Preferences**: Appearance (13 themes, contrast, motion, density), Workflow
    (default view mode, start screen, optional sidebar modules, auto-collapse
    sidebar in Spreadsheet mode, status filter, date format, amount masking,
    clipboard auto-clear timer, safe layout reset), and Language (`EN` / `ไทย`).
  - **Ledger** (when unlocked): People (usage badges, archive guards, color
    swatches), Ledger & Security (currency, time zone, staleness windows, idle
    auto-lock `1-1440` min or **Never**, encryption overview, Hosted TLS
    diagnostics, audit log with TSV export, health check), Reminders & Alerts
    (lead times, horizon preview, deduplicated OS notifications), Backup &
    Export (encrypted backups with freshness status and CSV export presets),
    and AI & MCP (stdio/HTTPS endpoints and scopes).
  - **Info**: About, offline Licenses, and Credits.
- **Keyboard shortcuts**: press `?` (or `Ctrl+/`) for the searchable shortcuts
  modal (`Alt+1..9` screen jumps, `Ctrl+B` compact sidebar, `Ctrl+Shift+H`
  collapse/expand page header & KPIs, `Ctrl+Shift+Z` full-sheet focus mode,
  `Alt+Up`/`Down` Details drawer row stepping, `Ctrl+Z` 50-step grid undo,
  `Ctrl+Shift+O` open login URL, `Ctrl+Enter` save notes, `Esc` dismiss/collapse).

## CLI and MCP quick start

Syntax:

```text
caishen mcp  --book <DIR> [--toolsets core|daily|readonly] [--allow-secrets] [--allow-delete] [--allow-admin] [--allow-local-paths]
caishen mcp  --url <HTTPS_URL> [--toolsets core|daily|readonly]
caishen host --book-dir <DIR> [--backup-dir <DIR>] [--bind 127.0.0.1:8080] [--time-zone <IANA_TZ>]
```

Secrets are never accepted on the command line (`--passphrase`, `--token`, and
`--oauth-admin-secret` are rejected). Pass them via `*_FILE` paths or
environment variables, which are read once and scrubbed from the process
environment immediately.

Examples:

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

# Bridge a stdio MCP client to a remote TLS caishen host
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

## Defaults and important limits

- Passphrases require at least 8 Unicode characters, typed twice with explicit
  loss acknowledgement; there is no plaintext mode and no recovery backdoor.
- All monetary figures use signed `i64` minor units (up to 18 decimal places)
  with `i128` / `BigInt` math. Blank balances are `Unknown`, never `0`, and
  accounts missing FX quotes stay out of totals with an explicit excluded count.
- Credit card balances reduce net worth; closing a card or loan never drops a
  known non-zero balance. Tax payment processor fees are tracked on top of the
  credited tax amount (`total outlay = amount + processor_fee`).
- Idle auto-lock defaults to `5` minutes (configurable `1-1440` minutes, or `0`
  for Never). Manual lock (`Ctrl+Shift+L`) and mobile background lock remain
  active regardless of idle timeout.
- Revealed secrets auto-hide after `30` seconds; copied secrets auto-wipe from
  the OS clipboard on a dedicated worker thread and wipe immediately on lock.
- Large encrypted attachments are chunked (`attachment_chunk`) and remain
  unread during cold unlock, register rendering, footer totals, and balance
  edits.
- `caishen host` binds strictly to IPv4 loopback (`127.0.0.1`), expects a TLS
  reverse proxy in front, and caps secret file/env reads at `64 KiB`.
- MCP defaults to `ledger:read` and `ledger:write` only; `ledger:secrets`,
  `ledger:delete`, `ledger:admin`, and local-stdio `--allow-local-paths` are
  disabled until explicitly opted in.
- OS reminder notifications coalesce bursts of `> 3` un-notified items into one
  summary toast and never send stale balances or store plaintext metadata.
- Mobile (`caishen-mobile`) never opens or creates local books and never keeps
  a second writable local copy.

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

Remote hosts also support **OAuth 2.1 + PKCE** discovery, **scoped multi-token
files (`CAISHEN_TOKENS_FILE`)** with SHA-256 hashed tokens and `SIGHUP` hot
reload, and **multi-book routing (`--books-config`)** at `/books/{alias}/mcp`.
See [container/README.md](container/README.md) for full setup instructions,
rate-limiting posture, and reference-book benchmarks.

## Data, privacy, and portability

CaiShen ships zero telemetry, zero author-run cloud services, and zero embedded
bank WebViews:

| Data | Default path | Notes |
| ---- | ------------ | ----- |
| Desktop device settings | `~/.config/org.visorcraft.caishen/settings.json` (Linux) / Tauri `app_config_dir()` | Atomic `0600` write; theme, language, view mode, layout preferences, and up to 16 recent book paths. Zero passphrases, secrets, or balances. |
| Notification dedup cache | `~/.config/org.visorcraft.caishen/agenda_notifications.json` (Linux) / Tauri `app_config_dir()` | Atomic `0600` write; per-device salt and bounded SHA-256 hashes only (zero plaintext paths, titles, dates, amounts, or secrets). |
| Encrypted ledger book | User-chosen folder (e.g., `~/Documents/CaiShen`) | Argon2id + AES-256-GCM sealed `mongreldb-kit` directory (`CATALOG`, `_meta`, `tables`). Passphrase is never stored inside the book. |
| Mobile connection token | OS Keychain (`org.visorcraft.caishen.mobile`) | Gated behind OS unlock; dropped on idle/background with `FLAG_SECURE` / privacy curtain. |
| Hosted container data | Named volume `caishen_book` and `container/backups` | Container image contains no book, passphrase, tokens, or TLS keys. |

Sensitive fields (card numbers, CVV, PINs, passwords, tax IDs, identity
document numbers, secret notes) stay encrypted in non-indexed secret columns,
and security-relevant reads and mutations are recorded in the encrypted
`audit_log` table (schema v17) with sanitized summaries only.

## Documentation

| Need | Document |
| ---- | -------- |
| Engineering invariants, crate boundaries, and checks | [AGENTS.md](AGENTS.md) |
| Self-hosted container, TLS, OAuth 2.1, and benchmarks | [container/README.md](container/README.md) |
| UI shell ADR, 13 themes, and i18n architecture | [specs/adr/0001-ui-shell.md](specs/adr/0001-ui-shell.md) |
| Three-host desktop encryption proof | [specs/proof/encryption.md](specs/proof/encryption.md) |
| Original product specification (historical baseline) | [specs/SPEC.md](specs/SPEC.md) |
| Original implementation plan and milestones (historical baseline) | [specs/PLAN.md](specs/PLAN.md) |
| Full license text | [LICENSE](LICENSE) |

## Contributing and support

Contributions are welcome. Read [AGENTS.md](AGENTS.md), keep changes focused,
update tests and locales together, and run:

```bash
python3 -B scripts/check_locale_sync.py
npm --prefix ui run typecheck && npm --prefix ui test && npm --prefix ui run build
cargo clippy --workspace --all-targets -- -D warnings
```

- Bugs and feature requests:
  [GitHub Issues](https://github.com/visorcraft/CaiShen/issues)
- Third-party attribution and licenses: available offline in **Settings ->
  Info -> Licenses / Credits**

## License

CaiShen is licensed under
[GPL-3.0-only](https://spdx.org/licenses/GPL-3.0-only.html). See
[LICENSE](LICENSE).

The separately maintained `mongreldb-kit` storage engine (`0.67.1`) is consumed
as a pinned dependency. CaiShen's workspace crates, desktop and mobile shells,
host binary, and frontend remain GPL-3.0-only.
