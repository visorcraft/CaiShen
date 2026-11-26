# ADR 0001: Choose the UI Shell

- **Status:** Accepted
- **Date:** 2026-11-26
- **Prerequisites:** Three-host desktop encryption proof recorded as PASS for Linux, macOS, and Windows 11 in [specs/proof/encryption.md](../proof/encryption.md) (commit `3fe88a8`), and `Book::save_balance` implemented in `caishen-core` (commit `6a7bbfa`).

## Decision

- **Chosen shell:** **Tauri 2** with a single shared web frontend (`ui/`, built with Vite + React 19 + TypeScript) and two separate thin Rust Tauri 2 host crates:
  - `apps/desktop` (`caishen-desktop`): links `caishen-core` with `features = ["engine"]` (and later `caishen-remote` for hosted desktop mode).
  - `apps/mobile` (`caishen-mobile`): depends **only** on `caishen-remote` (which depends on `caishen-core` with `default-features = false` and without `engine`). Never links `mongreldb-core` or `mongreldb-query`.
- **Rejected shell:** **Flutter** (not selected: requires a Dart/FFI bridge to Rust rather than native Tauri 2 Rust IPC, duplicates UI tooling outside the Rust workspace, and Flutter SDK is not installed on the build host).

## Decisions Checklist Verification

Every requirement from `specs/PLAN.md` (Decisions) is satisfied by Tauri 2:

1. **One UI codebase ships Linux, macOS, Windows, iOS, and Android:**
   - A single frontend workspace (`ui/`) compiles once via Vite to static assets (`ui/dist`) consumed by both `apps/desktop` (Linux, macOS, Windows) and `apps/mobile` (iOS, Android).
   - Responsive layout delivers the wide desktop register grid and the phone needs-review / frozen-column / detail-drawer layout from the same screens and typed transport layer.
2. **Desktop & host enable `caishen-core`'s `engine` feature; phone depends on `caishen-remote` without `engine`:**
   - Workspace `Cargo.toml` uses `resolver = "2"`.
   - `crates/caishen-remote/Cargo.toml` depends on `caishen-core = { path = "../caishen-core", default-features = false }`.
   - `apps/mobile/Cargo.toml` depends only on `caishen-remote = { path = "../../crates/caishen-remote" }`.
   - `apps/desktop` and `apps/host` are separate workspace members that enable `caishen-core/engine`, preventing Cargo feature unification into `caishen-mobile`.
3. **Zero `mongreldb-core` and `mongreldb-query` edges on both phone targets (`cargo tree`):**
   - Verified on commit working tree after creating `crates/caishen-remote` and `apps/mobile`:

```text
$ cargo check -p caishen-remote -p caishen-mobile
    Checking caishen-core v0.1.0 (<repo>/crates/caishen-core)
    Checking caishen-remote v0.1.0 (<repo>/crates/caishen-remote)
    Checking caishen-mobile v0.1.0 (<repo>/apps/mobile)
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.75s

$ cargo tree -p caishen-mobile -i mongreldb-core --target aarch64-linux-android
error: package ID specification `mongreldb-core` did not match any packages

$ cargo tree -p caishen-mobile -i mongreldb-query --target aarch64-linux-android
error: package ID specification `mongreldb-query` did not match any packages

$ cargo tree -p caishen-mobile -i mongreldb-core --target aarch64-apple-ios
error: package ID specification `mongreldb-core` did not match any packages

$ cargo tree -p caishen-mobile -i mongreldb-query --target aarch64-apple-ios
error: package ID specification `mongreldb-query` did not match any packages
```

   - Full mobile dependency tree (identical for `aarch64-linux-android` and `aarch64-apple-ios`):

```text
caishen-mobile v0.1.0 (<repo>/apps/mobile)
└── caishen-remote v0.1.0 (<repo>/crates/caishen-remote)
    ├── caishen-core v0.1.0 (<repo>/crates/caishen-core)
    │   ├── serde v1.0.229
    │   │   ├── serde_core v1.0.229
    │   │   └── serde_derive v1.0.229 (proc-macro)
    │   │       ├── proc-macro2 v1.0.107
    │   │       │   └── unicode-ident v1.0.27
    │   │       ├── quote v1.0.47
    │   │       │   └── proc-macro2 v1.0.107 (*)
    │   │       └── syn v3.0.10
    │   │           ├── proc-macro2 v1.0.107 (*)
    │   │           ├── quote v1.0.47 (*)
    │   │           └── unicode-ident v1.0.27
    │   └── uuid v1.29.3
    │       ├── getrandom v0.4.3
    │       │   ├── cfg-if v1.0.5
    │       │   └── libc v0.2.191
    │       └── serde_core v1.0.229
    └── serde v1.0.229 (*)
```

4. **Virtualized 2,000-row register grid & keyboard interaction:**
   - Purpose-built semantic `role="grid"` component using `@tanstack/react-virtual` (fixed row height per density token, zero CSS-in-JS overhead during scroll).
   - Frozen identity column (`position: sticky; left: 0`), single-column sort with name tie-break, sticky totals footer, Arrow-key cell navigation, `Enter` to edit/commit, `Tab`/`Shift+Tab` movement, `Esc` cancel, and printable-key inline edit initiation.
   - No general spreadsheet component (no AG Grid, no Handsontable, no formula engine).
5. **External login links, no embedded bank pages, no Electron:**
   - Login URL shortcut opens the operating system browser via `tauri-plugin-opener`.
   - Zero embedded bank WebViews; Tauri 2 uses system WebViews (no Electron runtime).

## UI Architecture Foundations (Tasks 7, 8, 9, and 12)

### 1. Themes and Palettes (All 13 Grexa Themes + WCAG Safeguards)

Cai Shen ships all 13 Grexa themes (`tokens.css` CSS custom properties + typed registry in `themes.ts`), preserving Grexa's selector order (`OLED Black` directly after `Dark`):

| ID | Theme Key (`data-theme`) | Display Name | Mode | `surface0` | `surfaceSidebar` | `surface1` | `surface2` | `textPrimary` | `accent` |
|---:|---|---|---|---|---|---|---|---|---|
| `0` | `system` | Follow system | Dynamic (`prefers-color-scheme`) | Host (`#1A1A1A` fallback) | Derived tint | Derived tint | Derived tint | Host (`#FFFFFF` fallback) | `#2D7FF9` |
| `1` | `light` | Light | Light | `#F5F5F5` | `#E9EBEE` | `#EBEBEB` | `#E4E4E4` | `#1A1A1A` | `#2D7FF9` |
| `2` | `dark` | Dark | Dark | `#181818` | `#131313` | `#282828` | `#343434` | `#F5F5F5` | `#2D7FF9` |
| `12` | `oled-black` | OLED Black | Dark | `#000000` | `#050505` | `#050505` | `#111111` | `#F5F5F5` | `#2D7FF9` |
| `3` | `gentle-gecko` | Gentle Gecko | Dark | `#000000` | `#003322` | `#003322` | `#00593D` | `#FFFFFF` | `#00B86B` |
| `4` | `black-knight` | Black Knight | Dark | `#000000` | `#003366` | `#003366` | `#00478F` | `#FFFFFF` | `#0078D4` |
| `5` | `diamond` | Diamond | Dark | `#2D5B67` | `#4F7F8C` | `#4F7F8C` | `#7CA2B1` | `#B9DAE9` | `#A5C5D5` |
| `6` | `dreams` | Dreams | Dark | `#210B4B` | `#3F1C6D` | `#3F1C6D` | `#6A2A98` | `#FF3D94` | `#B5307E` |
| `7` | `paranoid` | Paranoid | Dark | `#1D1D4E` | `#3F3F88` | `#3F3F88` | `#5F5FBF` | `#D2D2F4` | `#9A9AE0` |
| `8` | `red-velvet` | Red Velvet | Dark | `#1A0F0F` | `#3C1414` | `#3C1414` | `#8B2323` | `#FFDCDC` | `#DC3C3C` |
| `9` | `subspace` | Subspace | Dark | `#2E1A47` | `#4A2A6A` | `#4A2A6A` | `#794B8B` | `#E2C7E6` | `#B77BB4` |
| `10` | `tiefling` | Tiefling | Dark | `#3A0A4D` | `#711D9A` | `#711D9A` | `#A42DB4` | `#F9C54E` | `#FF5C8A` |
| `11` | `vibes` | Vibes | Dark | `#0F0F1E` | `#1E1E3C` | `#1E1E3C` | `#CC00FF` | `#00FFCC` | `#FFCC00` |

Accessibility safeguards applied across all 13 themes:

- **Per-theme `--color-on-accent`:** Dark ink (`#0B0B14`) on bright/light accents (`Vibes`, `Diamond`, `Gentle Gecko`, `Paranoid`, `Tiefling`, `Subspace`, `#2D7FF9`) and `#FFFFFF` on dark accents (`Dreams`, `Black Knight`) to guarantee WCAG 2.1 AA contrast (`>= 4.5:1`).
- **Grid legibility:** Register rows paint on `surface0` with subtle translucent hover/selection washes rather than opaque `surface2` behind tabular numerals.
- **High-contrast & reduced-motion toggles:** `[data-contrast="high"]` (plus `prefers-contrast: more`) elevates text/surface contrast and grid hairlines; `[data-motion="reduced"]` (plus `prefers-reduced-motion: reduce`) sets all transition/animation durations to `0ms`.
- **Owner accents, joint accent, and staleness (`SPEC.md` sections 3, 4, 6, 8):** Owner colors render as a 3–4px left edge bar on the frozen identity column plus a dot beside `preferred_name` (never a raw full-row tint). Joint rows use a neutral theme-derived `--color-joint-accent` plus an explicit localized `"Joint"` badge and owner names. Staleness (`Fresh`, `Aging`, `Stale`, `Unknown`, em-dash `—` for blank balances) and 45-day signup-bonus highlights use theme-adapted status tokens and always pair color with localized text.

### 2. Multi-Language (i18n) Architecture from Day One

- **Catalog format:** Mozilla Fluent (`.ftl`) in `locales/` (`locales/en/caishen.ftl` canonical; additional BCP-47 locales such as `locales/th/caishen.ftl`, `locales/de/caishen.ftl`, `locales/ja/caishen.ftl` drop in without code changes).
- **Frontend runtime:** `@fluent/bundle` bundled statically via Vite (`?raw` imports; works 100% offline) inside a reactive `I18nProvider` with build-time generated TypeScript key and variable types (`ui/src/i18n/keys.generated.ts`). Switching language updates UI text and `<html lang dir>` live without restart, with per-key fallback to `en` and a CI parity check (`scripts/check_locale_sync.py`) enforcing exact key and variable parity across locales.
- **Locale-agnostic Rust core:** `caishen-core` and `caishen-remote` expose structured error enums (`BookError`, `MoneyError`, `PassphraseReject`, `RemoteError`) and canonical data codes (`unknown_balance`, `missing_quote`, `credit_card`, etc.) with zero user-facing English prose hardcoded in core APIs.
- **Exact money and civil date formatting:** `i64` minor units cross IPC as decimal integer strings (never JS `number`). Display converts integer minor units + `currency.scale` into an exact decimal string formatted by `Intl.NumberFormat(uiLocale, ...)` (ES2023 string decimal input, zero float rounding). User input/paste strips currency symbols and locale grouping separators before feeding a single exact integer parser in `caishen-core`. Civil `YYYY-MM-DD` dates format via `Intl.DateTimeFormat(uiLocale, { dateStyle: "medium", timeZone: "UTC" })` so local device time zones never shift a civil date.

### 3. Per-Device Preferences Outside the Book

- Theme (`0..=12`), `ui_language` (`"system"` or BCP-47 tag), `high_contrast`, `reduced_motion`, row `density`, and per-register column layouts (`SPEC.md` section 6) persist in a per-device `settings.json` stored in Tauri's `app_config_dir()` via atomic temp-file + fsync + rename. It stores zero book secrets or balances.
- Book-semantic settings (`reporting_currency`, `time_zone`, `fresh_days`, `aging_days`, `idle_minutes`, `include_entities`, agenda lead times) remain inside the encrypted `book_settings` table.

### 4. Mobile Security and Offline Boundaries

- `apps/mobile` requires a remote `caishen host` HTTPS endpoint and bearer token. It never creates or opens a local book and never stores a second writable copy.
- The connection token is stored in the OS keychain gated behind an OS unlock prompt; idle timeout and backgrounding drop the in-memory token/client and mask the window (Android `FLAG_SECURE`, iOS resign-active privacy overlay) with no silent resume.
