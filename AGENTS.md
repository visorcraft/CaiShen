<!-- SPDX-FileCopyrightText: 2026 VisorCraft LLC -->
<!-- SPDX-License-Identifier: GPL-3.0-only -->

# AGENTS.md

Engineering contracts, workspace invariants, and verification workflows for
contributors and automated assistants working on **CaiShen**.

CaiShen is a local-first, always-encrypted household financial ledger built as a
Rust workspace (`edition 2021`, `rust-version 1.95`) with a shared React 19 /
TypeScript / Vite frontend (`ui/`) packaged into thin Tauri 2 desktop and
zero-engine mobile shells, plus a headless TLS/MCP host (`apps/host`).

## Working style and non-negotiable invariants

- **Product brand**: always spell the product name **`CaiShen`** (one word,
  PascalCase) in UI, docs, locales, and code. Technical id is `caishen`. Never
  put a space between `Cai` and `Shen` in new or updated files (enforced across
  locales and `ui/src/i18n/keys.ts` by `scripts/check_locale_sync.py`).
- **License**: `GPL-3.0-only` across the workspace (`LICENSE` at repo root). Add
  SPDX headers to new source and documentation files:
  `SPDX-FileCopyrightText: 2026 VisorCraft LLC` +
  `SPDX-License-Identifier: GPL-3.0-only`.
- **Zero U+2014 em-dashes**: do not use em-dashes (`U+2014`) in UI strings,
  Fluent catalogs, `README.md`, `AGENTS.md`, or code comments; use regular ASCII
  hyphens (`-`).
- **Passphrase policy**: minimum **8 Unicode characters**
  (`MIN_PASSPHRASE_CHARS = 8` in `crates/caishen-core/src/passphrase.rs`), typed
  twice, matching, with explicit loss acknowledgement. Every book is encrypted
  with Argon2id + AES-256-GCM; there is no plaintext mode and never call
  `Database::create` or `mongreldb-kit init`.
- **Zero personal data in the repository**: never place real names, personal
  filesystem paths, account numbers, balances, passwords, or document numbers in
  code, tests, fixtures, or docs. Use synthetic `qa-verify-*` fixture names and
  RFC 2606 / example domains (`example.com`, `caishen.local`).
- **No automated-author attribution**: never include AI assistant names, model
  names, vendor branding, or co-author trailers in commit messages, code, tests,
  or docs.
- **Sibling repositories are read-only**: if consulting sibling VisorCraft
  repositories on disk (such as `grexa` or `mongreldb`), treat them as strictly
  read-only reference material.
- **Never commit untracked local artifacts**: `Cargo.lock` and root
  `node_modules/` are untracked in this repository. Never stage or commit them;
  always stage explicit file paths (`git add <paths>`).
- **Never scan generated or dependency trees**: skip `target/`, `ui/dist/`,
  `ui/node_modules/`, and root `node_modules/`.

## Build, test, and CI verification

### Cargo configuration and debug performance notes

- **`.cargo/config.toml`** sets `RUST_TEST_THREADS = "3"` so concurrent
  multi-table encrypted book integration tests stay comfortably below the
  default Linux soft open-file descriptor limit (`ulimit -Sn 1024`). Override via
  `RUST_TEST_THREADS` only when raising `ulimit -n`.
- **Workspace `[profile.dev]`** sets `debug = "line-tables-only"` and
  `[profile.dev.package."*"] debug = 0` to keep incremental rebuilds and
  `target/` disk usage lean. Do not remove these settings.
- **Exclude slow debug `tests/perf.rs`**: both `crates/caishen-core/tests/perf.rs`
  and `crates/caishen-remote/tests/perf.rs` generate the full `SPEC.md` section 5
  reference book (100,000 balance observations + 200 MiB encrypted attachments).
  Run them ONLY in `--release`, never under unoptimized `cargo test --workspace`
  in debug mode.

### Standard verification commands

```bash
# 1. Locale syntax, key/variable parity, and hygiene (en + th + ui/src/i18n/keys.ts)
python3 -B scripts/check_locale_sync.py
python3 -B scripts/test_check_locale_sync.py

# 2. Frontend typecheck, unit/integration tests, and production bundle
npm --prefix ui run typecheck && npm --prefix ui test && npm --prefix ui run build

# 3. Engine-free core tests (must compile and pass without mongreldb-kit)
cargo test -p caishen-core --no-default-features

# 4. MCP, host, desktop, mobile, and remote tests (fast path, excludes debug perf.rs)
cargo test -p caishen-mcp -p caishen-host -p caishen-desktop -p caishen-mobile
cargo test -p caishen-remote --lib --test remote

# 5. Core engine tests (run specific suites or all 22 non-perf integration suites)
cargo test -p caishen-core --features engine --lib
cargo test -p caishen-core --features engine \
  --test accounts --test agenda --test backup --test balance --test book \
  --test budget --test contributions --test hardening --test identity \
  --test import --test lock_search --test loyalty --test perf_regressions \
  --test policies --test property --test quotes --test rules --test schema \
  --test signup_bonuses_and_education --test snapshot --test tax --test wave_a_core

# 6. Strict workspace lints
cargo clippy --workspace --all-targets -- -D warnings

# 7. Release binaries (desktop GUI + headless caishen host/MCP CLI)
npm --prefix ui run build && cargo build --release -p caishen-desktop -p caishen-host
```

### Release performance benchmarks (`--release` only)

```bash
cargo test --release -p caishen-core --features engine --test perf -- --nocapture
cargo test --release -p caishen-remote --test perf -- --nocapture
```

### Android cross-check and zero-engine proof

```bash
CC_aarch64_linux_android="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android24-clang" \
  cargo check -p caishen-mobile --target aarch64-linux-android

# All four commands MUST fail with "did not match any packages":
cargo tree -p caishen-mobile -i mongreldb-core --target aarch64-linux-android
cargo tree -p caishen-mobile -i mongreldb-query --target aarch64-linux-android
cargo tree -p caishen-mobile -i mongreldb-core --target aarch64-apple-ios
cargo tree -p caishen-mobile -i mongreldb-query --target aarch64-apple-ios
```

## Version bump checklist

When bumping CaiShen from `X.Y.Z` to the next version, update all of the
following in one commit:

1. `Cargo.toml` -> `[workspace.package] version = "<next>"` (all 6 workspace
   crates inherit `version.workspace = true`; `caishen-core::about_info()` and
   MCP `serverInfo.version` read `env!("CARGO_PKG_VERSION")` automatically).
2. `apps/desktop/tauri.conf.json` -> `"version": "<next>"`.
3. `apps/mobile/tauri.conf.json` -> `"version": "<next>"`.
4. `ui/package.json` -> `"version": "<next>"`.
5. `ui/package-lock.json` -> root `"version"` and `packages[""].version`.
6. `ui/src/components/AboutModal.tsx` -> `FALLBACK_ABOUT.version`.
7. `ui/src/components/AboutPages.tsx` -> `FALLBACK_ABOUT_INFO.version`.
8. `ui/src/test/mockTransport.ts` -> `get_about_info` mock response `version`.
9. `ui/src/test/revampFeatures.test.tsx` -> About page version assertion.
10. `ui/src/test/qolAboutHighlightsAndShortcuts.test.tsx` -> About modal and About page version assertions.
11. `README.md` -> `CaiShen v<next>` release version string.

Verify zero stale version strings remain:

```bash
git grep -n "X\.Y\.Z"
```

Legitimate leftovers: dated historical proof transcripts in
`specs/adr/0001-ui-shell.md` and `specs/proof/encryption.md` (do not rewrite
historical test logs). Remember NOT to stage untracked `Cargo.lock`.

## Workspace layout

```text
Cargo.toml                      Workspace manifest (resolver = "2", edition 2021, rust-version 1.95)
.cargo/config.toml              Caps RUST_TEST_THREADS = "3" for multi-table encrypted test books
LICENSE                         Verbatim GPL-3.0-only text (embedded via include_str! in caishen-core)
crates/
  caishen-core/                 Domain rules, money math, schema v1..=v18, optional `engine` feature
                                (mongreldb-kit 0.67.1), Book session, backup/rekey/health, audit log
  caishen-mcp/                  Consolidated 38-tool MCP JSON-RPC 2.0 server, 3 toolset profiles,
                                5-scope permission engine, 12 resources, 12 templates, 12 prompts
  caishen-remote/               Engine-free HTTPS client, shared gateway DTOs, atomic DeviceSettings,
                                persistent salted-SHA-256 AgendaNotificationStore (`notifications.rs`)
apps/
  desktop/                      Tauri 2 desktop app (`caishen-desktop`), 190 IPC commands,
                                embedded Book + hosted mode, dedicated clipboard worker thread
  host/                         Headless CLI binary (`caishen`) providing `caishen host` (TLS-fronted
                                loopback API + Streamable HTTP MCP + OAuth 2.1) and `caishen mcp`
  mobile/                       Zero-engine Tauri 2 mobile app (`caishen-mobile`), 190 IPC commands,
                                OS keychain token store, screen privacy curtain (FLAG_SECURE)
ui/                             Shared React 19 + TypeScript + Vite frontend (`ui/dist` consumed by
                                both apps/desktop and apps/mobile)
  src/components/               Screens (17 registers), ContextMenu, RowDetailDrawer, Settings blades,
                                8-step SetupWizard, About/Licenses/Credits
  src/components/spreadsheet/   Boxes vs. Spreadsheet toggle + Excel-style inline register sheets
                                (including NetWorthSpreadsheet and compact single-line row actions)
  src/hooks/                    appNav (17 screens), global shortcuts, data store, scoped refresh
  src/i18n/                     Fluent I18nProvider, exact BigInt money/date formatters, typed keys.ts
  src/ipc/                      Typed CaiShenClient transport and DTO definitions
  src/themes/                   All 13 Grexa themes + WCAG contrast/motion tokens
locales/                        Mozilla Fluent catalogs (`en/caishen.ftl` canonical, `th/caishen.ftl`)
container/                      Podman/Docker Containerfile, compose overlays (nginx, Caddy,
                                Tailscale Serve/Funnel, Cloudflare Tunnel), container/README.md
specs/                          SPEC.md, PLAN.md, adr/0001-ui-shell.md, proof/encryption.md
scripts/                        check_locale_sync.py + unit tests (test_check_locale_sync.py)
```

## Crate boundaries and architectural invariants

### 1. Strict feature and dependency isolation

- **`caishen-core --no-default-features`** MUST compile and pass tests with ZERO
  `mongreldb-kit` / `mongreldb-core` / `mongreldb-query` edges. Pure domain
  rules (`money`, `staleness`, `tax`, `passphrase`, `time`, `schema` constants,
  DTO types) live outside `#[cfg(feature = "engine")]`.
- **`caishen-remote`** depends on `caishen-core` with `default-features = false`
  and MUST NEVER enable `engine`.
- **`apps/mobile` (`caishen-mobile`)** depends ONLY on `caishen-remote` and
  `caishen-core` without `engine`. It MUST NEVER depend on `mongreldb-core`,
  `mongreldb-query`, `caishen-desktop`, or `caishen-mcp`. Mobile never opens or
  creates local books and never keeps a second writable local copy.
- **Workspace `resolver = "2"`** prevents feature unification from desktop/host
  into `caishen-mobile`.

### 2. Schema migrations (`v1..=v18`) and `mongreldb-kit` gotchas

- **Immutable migrations**: `crates/caishen-core/src/schema.rs` defines
  `SCHEMA_VERSION = 18` with checksummed migrations `v1..=v18`. NEVER alter or
  reorder an already-shipped migration or reorder column IDs; always append a
  new migration `v(N+1)` and append new column IDs.
- **No `AddCheck` migration op reliance**: `mongreldb-kit` treats `AddCheck` on
  an existing table as a no-op during migrations; define check constraints on
  table creation AND enforce invariants explicitly in Rust domain validators in
  `caishen-core` so upgraded books and fresh books enforce identical rules.
- **Always drop the `Database` handle on close/lock**: in `Book::lock` and
  `Book::close`, call `db.close()` AND explicitly `drop(db)` (via `self.db.take()`)
  so directory locks release immediately and another open can proceed cleanly.
- **Chunked encrypted attachments**: large binary payloads live in
  `attachment_chunk` (v16) and MUST remain unread during cold unlock, register
  painting, footer computation, and balance edits (`attachment_blob_read_count() == 0`).
  `add_attachment` checkpoints the WAL once cumulative uncheckpointed attachment
  bytes reach 128 KiB, and `lock` / `close` / `checkpoint_for_backup` flush any
  remaining dirty attachment WAL.
- **Secret columns**: sensitive columns use encrypted storage flags without
  searchable indexes (`is_secret_column`). Secret values and secret notes never
  enter search, filter, or sort paths.

### 3. Exact financial arithmetic and domain rules

- **Exact `i64` / `i128` / `BigInt` money math**: all monetary amounts are
  signed `i64` minor units (`USD` scale `2`, `JPY` scale `0`, up to
  `MAX_CURRENCY_SCALE = 18`). Intermediate calculations in Rust widen to `i128`
  with half-away-from-zero rounding (`round_half_away`) and checked conversion
  back to `i64`. Across IPC, minor units serialize as decimal integer strings
  (`MinorUnitsString`) and format in TypeScript via `BigInt` + ES2023 string
  `Intl.NumberFormat` (never JS `number` floats).
- **Exact BigInt inline balance math (`parseBalanceExpressionToMinor`)**:
  supports up to 16 `+`/`-` terms with `i64` bounds checking across Needs
  review, `RegisterGrid`, `RowDetailDrawer`, and `InlineMoneyCell` (zero `eval`,
  zero JS floats).
- **Blank vs. zero**: a blank (`None`) balance is `Unknown`, never `0`. Unknown
  balances and accounts missing FX quotes stay out of totals and increment
  excluded counts.
- **Credit cards are debt**: positive card balances reduce net worth. Debt kinds
  have no exclude-from-net-worth toggle, and closing a card or loan never drops
  a known non-zero balance.
- **Tax payment processor-fee-on-top rule**: in `crates/caishen-core/src/tax.rs`,
  `amount` is the net amount credited to the tax authority (`amount > 0`) and
  `processor_fee` (`>= 0`) is charged on top (total outlay = `amount + processor_fee`,
  checked in `i128` against `i64::MAX`). Processor fees NEVER reduce the
  credited tax amount or `year_credit`.
- **Needs review rule (`needs_review_for_account`)**: in
  `crates/caishen-core/src/staleness.rs`, unknown-balance open accounts keep
  `Staleness::Unknown` for badges and net-worth gap tracking, but leave the
  Needs review queue once checked within `aging_days` until
  `days_since_check > aging_days` (or `None`). `Stale` always appears; `Fresh`
  and `Aging` do not.
- **Civil dates**: `YYYY-MM-DD` civil dates use the book's configured IANA time
  zone (`today_in_time_zone`) and format in the UI with `timeZone: "UTC"` so
  device timezone offsets never shift a civil date by one day.
- **Auto-lock timeout (`idle_minutes`)**: `caishen-core` (`book.rs`,
  `composite.rs`, `schema.rs` `CHECK (idle_minutes >= 0)`) accepts `0..=1440`,
  where **`0` = Never auto-lock**. Always use `?? 5` (never `|| 5`) in the
  frontend (`useIdleLock.ts`, `App.tsx`, `SettingsPage.tsx`) so `0` is never
  coerced back to `5`. When `idleMinutes <= 0`, disable idle timers cleanly
  while keeping manual lock (`Ctrl+Shift+L`) and mobile background lock intact.

### 4. Desktop/Mobile IPC parity, async execution, notifications, and clipboard safety

- **190/190 IPC parity**: `apps/desktop/src/lib.rs` and `apps/mobile/src/lib.rs`
  expose the exact same 190 Tauri IPC commands (including
  `list_balance_observations` wired in desktop, mobile, and the
  `caishen-remote` gateway) so the shared `ui/` frontend runs identically on
  desktop and mobile. Adding a command to one shell requires adding the matching
  handler (or explicit mobile stub/remote forwarder) to the other.
- **Off-main-thread blocking work**: desktop Tauri IPC handlers wrap synchronous
  `mongreldb-kit` / `DesktopService` calls in `tauri::async_runtime::spawn_blocking`
  so WebView rendering and input never stall during Argon2id unlock, migrations,
  backups, or bulk queries.
- **Dedicated clipboard worker thread**: `ClipboardManager` in
  `apps/desktop/src/commands.rs` manages OS clipboard writes and timed wipes on
  a single dedicated worker thread (`caishen-clipboard`) fenced by a monotonic
  `session_gen`. Locking or switching sessions immediately clears the clipboard
  and fences any in-flight older copy so stale secrets can never re-arm the
  timer or touch the clipboard.
- **Persistent OS notification dedup & anti-storm coalescing**:
  `AgendaNotificationStore` (`crates/caishen-remote/src/notifications.rs`,
  shared by desktop and mobile) persists salted SHA-256 fingerprints over
  `(book_scope, item_key, due_on, overdue, percent_used_bps, mileage_cap)` to
  sibling `agenda_notifications.json` via `write_file_atomic_0600` (512 KiB
  read cap, FIFO 2,048-entry cap, zero plaintext book paths, titles, dates,
  amounts, or secrets). Never wipe notified state on lock, unlock, restart, or
  unrelated edits; exclude `days_remaining` and `current_odometer_miles` from
  fingerprints; release service state and store mutexes BEFORE OS
  `send_notification` calls or disk writes; roll back claimed fingerprints on
  send failure or concurrent lock; coalesce bursts of `> 3` un-notified items
  (`MAX_INDIVIDUAL_NOTIFICATIONS_PER_SYNC = 3`) into a single summary toast;
  and never pass stale balances to OS notifications.
- **Atomic settings writes**: `DeviceSettings` (`crates/caishen-remote/src/settings.rs`)
  writes `settings.json` via `write_file_atomic_0600` (exclusive sibling temp
  file with Unix mode `0600` + atomic rename, refusing symlinks/directories).
- **Safe book creation**: `pick_book_directory` in `"create"` mode appends
  `CaiShen` unless the selected folder already ends with `CaiShen` or
  `.caishen`, and `ensure_create_target_dir_empty` refuses non-empty directories.

## Localization, theming, and UI view modes

- **Mozilla Fluent (`locales/`)**: `locales/en/caishen.ftl` is the canonical
  catalog; `locales/th/caishen.ftl` must maintain 100% message ID, attribute, and
  `$variable` parity. `ui/src/i18n/keys.ts` mirrors every English key and
  variable signature for compile-time TypeScript safety. Always run
  `python3 -B scripts/check_locale_sync.py` after any locale edit.
- **Reminders naming convention**: user-visible labels in Fluent catalogs and UI
  call the page **`Reminders`** (matching Settings -> **Reminders & Alerts**),
  while internal route ID (`"agenda"`), IPC commands (`get_agenda`,
  `sync_agenda_notifications`, etc.), and test IDs (`agenda-screen`, `ag-*`)
  remain stable for backwards compatibility.
- **13 Grexa themes (WCAG 2.1 AA)**: defined in `ui/src/themes/themes.ts` and
  CSS tokens in exact Grexa selector order (`system`, `light`, `dark`,
  `oled-black`, `gentle-gecko`, `black-knight`, `diamond`, `dreams`, `paranoid`,
  `red-velvet`, `subspace`, `tiefling`, `vibes`). Preserve per-theme
  `--color-on-accent` (`>= 4.5:1` contrast), translucent grid row washes on
  `surface0`, `[data-contrast="high"]`, `[data-motion="reduced"]`, and
  color+text pairing for owner accents, staleness, and deadlines.
- **Boxes vs. Spreadsheet architecture (all 17 screens)**: every register screen
  (including Net worth, Needs review, Contributions, Benefits, Identity & credit
  scores, and Reminders) supports persisted `viewMode` (`"boxes"` |
  `"spreadsheet"`) via `ViewModeToggle` and components under
  `ui/src/components/spreadsheet/` built on `SpreadsheetPrimitives.tsx`
  (keyboard cell navigation, inline validation, optimistic concurrency
  `expected_version`, Open/Closed/All status filters). Spreadsheet action cells
  MUST use `td.spreadsheet-td--actions` + `.spreadsheet-action-group`
  (`flex-wrap: nowrap`) + `.spreadsheet-action-btn` (never wrapping `.btn-row`
  inside `<td>`). Preserve `maskAmounts` (`amount-masked`) parity across both
  Boxes and Spreadsheet modes, and keep the main unified register virtualized
  via `@tanstack/react-virtual` (no third-party spreadsheet engine, no custom
  formula language).
- **Custom Context Menu & lock-purge safety**: `ContextMenuProvider`
  (`ui/src/components/ContextMenu.tsx`) intercepts `contextmenu` globally to
  suppress default WebView menus (`Back`/`Forward`/`Stop`/`Reload`), guards
  password inputs from Copy/Cut/selection capture via `isPasswordInput(el)`
  (checking `type="password"`, `autocomplete="current-password"|"new-password"`,
  AND `data-password-input="true"` so protection persists even when Show/Reveal
  is toggled on), supports anchor-positioned `⋯` menus (`openMenuAtElement`),
  and MUST be dismissed synchronously (`closeContextMenu()`) inside
  `purgeBookMemory()` and on lock, disconnect, or navigation so an open menu
  never lingers above `LockCurtain`. Likewise, async mutations in drawers
  (`RowDetailDrawer.tsx` Close/Reopen) MUST fence post-`await` state updates
  against unmount, `lockEpoch`, and row changes (`selectedRowIdRef` +
  `bookUnlockedRef`).
- **Lock-purge & 9-tier `z-index` invariant**: `.lock-curtain` (`z-index: 1000`
  screen / `9999` print) strictly beats every non-curtain overlay in a 9-tier
  stack: `.lock-curtain` (`1000` / `9999` print) > `.context-menu` (`950`) >
  `.skip-links` (`940`) > `.toast-stack` (`900`) >
  `.mobile-more-sheet-backdrop` (`220`) > modals (`200`) > drawers (`180`) >
  `.mobile-bottom-nav` (`150`) > `.back-to-top-btn` (`120`). Every mounted
  screen declaring `lockEpoch` MUST receive `lockEpoch={lockEpoch}` from
  `App.tsx`, and global shortcuts MUST stay disabled when locked.
- **Context provider render isolation**: `ToastProvider`,
  `ContextMenuProvider`, and `LiveAnnouncer` all use `useSyncExternalStore` +
  memoized overlays so toast pops/dismissals, context menu toggles, and ARIA
  announcements trigger zero re-renders in sibling consumers.
- **Acyclic Vite bundle chunking (`ui/vite.config.ts`)**: `manualChunks` splits
  the frontend into an acyclic DAG with all chunks `< 500 kB` and zero circular
  chunk warnings.
- **Locale, CSS, print, contrast & tabular-num invariants**: enforced by
  `qolMotionFocusAndTokens.test.ts`, `qolRound2AccessibilityAndPrintAudit.test.ts`,
  `qolThemeRhythmAndContrastAudit.test.ts`, `qolRound2TabularNumsAudit.test.ts`,
  and `qolRound2LocalizationAudit.test.ts`: keep zero undefined `var(--...)`
  tokens, preserve `@media print` ink-friendly styling that keeps
  `.lock-curtain` visible and redacts `.amount-masked`, never place any
  `@media print` rule before the final master `@media print` block, enforce
  `tabular-nums` alignment across financial tables, never prefix non-IPC Fluent
  keys with `error-`, and maintain zero orphaned Fluent keys.

## Headless MCP, OAuth 2.1, and audit log architecture

- **38-tool consolidated catalog (`crates/caishen-mcp`)**:
  - Profiles: `core` (38 tools, full capability), `daily` (16 tools), and
    `readonly` (14 tools). Dynamic switching via `enable_toolset` emits
    `notifications/tools/list_changed`.
  - Resources & prompts: 12 static resources, 12 dynamic resource templates, and
    12 workflow prompts (`protocol_version = "2025-03-26"`, also accepting
    `"2024-11-05"`).
- **Safe-by-default 5-scope permission model**:
  - Default scopes: `ledger:read` and `ledger:write` ON.
  - Opt-in scopes (OFF by default): `ledger:secrets`, `ledger:delete`,
    `ledger:admin`.
  - `allow_local_paths` is strictly a local-stdio opt-in (`--allow-local-paths`)
    and MUST stay `false` on `caishen host` HTTP and `caishen mcp --url`.
  - Enforcement happens on BOTH `tools/list` and `tools/call` / `resources/read`
    so unauthorized tools are neither advertised nor callable.
  - Secret JSON fields are zeroized in memory after serialization
    (`ZeroizeJsonGuard`).
- **Hosted auth & OAuth 2.1 (`apps/host`)**:
  - `caishen host` binds strictly to IPv4 loopback (`127.0.0.1`), expects a TLS
    reverse proxy in front, rejects CLI secret flags (`--passphrase`, `--token`,
    `--oauth-admin-secret`), reads secrets from bounded `<= 64 KiB` files/env
    once, and clears env vars before starting Tokio threads.
  - Supports hashed multi-token files (`CAISHEN_TOKENS_FILE` with `SIGHUP`
    reload), Origin allowlisting (`--allowed-origins`), per-IP rate limiting,
    multi-book alias routing (`--books-config` -> `/books/{alias}/mcp`), and
    OAuth 2.1 + PKCE (`/.well-known/oauth-protected-resource`,
    `/.well-known/oauth-authorization-server`, `/oauth/register`,
    `/oauth/authorize`, `/oauth/token`).
- **Encrypted `audit_log` (schema v17)**: `crates/caishen-core/src/audit.rs`
  records actions with sanitized bounded summaries (`sanitize_audit_summary`,
  `MAX_AUDIT_SUMMARY_CHARS`), never storing plaintext secrets or passphrases.
