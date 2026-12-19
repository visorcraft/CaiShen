<!--
SPDX-FileCopyrightText: 2026 VisorCraft LLC
SPDX-License-Identifier: GPL-3.0-only
-->

# Accepted dependency risk: unmaintained crates

- **Status:** Accepted
- **Date:** 2026-12-17
- **Gate:** `bash scripts/check_dependency_audit.sh` (AGENTS.md verification step 8)

## Context

`cargo audit` reports zero vulnerabilities across the 727-crate Rust tree and six
informational "unmaintained" warnings. `npm audit` reports zero vulnerabilities for both the
production and the full `ui/` tree. All affected crates are already at their newest published
versions, so dependency bumping cannot clear the warnings.

| Crate | Version | Advisory | Enters the tree through |
| --- | --- | --- | --- |
| bincode | 1.3.3 | RUSTSEC-2025-0141 (2025-12-16) | `mongreldb-core` 0.70.3 inside `mongreldb-kit` (encrypted engine serialization) |
| chrono | 0.4.46 | RUSTSEC-2026-0543 (2026-09-14) | engine `arrow`/`datafusion` stack via `mongreldb-query`, plus CaiShen's own use in `caishen-core` and `caishen-host` |
| chrono-tz | 0.10.4 | RUSTSEC-2026-0555 (2026-09-14) | engine `arrow`/`datafusion` stack, plus `caishen-core` time zone parsing |
| zbus_names | 4.3.5 | RUSTSEC-2026-0371 (2026-10-16) | `zbus` 5.19.0 via `tauri-plugin-opener` 2.7.3 (both shells) and `keyring` 4.2's Linux Secret Service store |
| zvariant | 5.15.1 | RUSTSEC-2026-0370 (2026-10-16) | same `zbus` 5.19.0 paths |
| zvariant_derive | 5.15.1 | RUSTSEC-2026-0372 (2026-10-16) | same `zbus` 5.19.0 paths |

"Unmaintained" is an informational RustSec category, not a vulnerability: there is no affected
version range and no exploit. It means no maintainer is triaging new issues, so a future defect
would not receive an upstream fix.

## Decision

Accept the risk and keep the warnings visible.

- The audit gate fails on real vulnerabilities only, so a future advisory for any of these crates
  surfaces immediately.
- The warnings are deliberately not suppressed with `audit.toml` ignores: an unmaintained
  dependency is a standing risk that should stay visible in every audit run.
- Replacing the crates in CaiShen's own code would not clear any warning, because the engine and
  `tauri-plugin-opener` continue to pull them.

## Why this is not fixed in CaiShen

- **bincode** belongs to `mongreldb-kit`, a sibling VisorCraft repository that AGENTS.md marks
  read-only. It is engine serialization for an encrypted ledger, so changing it is a data-format
  decision for that repository.
- **chrono / chrono-tz** are pulled by the engine's `arrow`/`datafusion` stack as well as by
  CaiShen. Migrating only CaiShen's own call sites leaves both crates in the tree.
- **zbus crates** arrive through `tauri-plugin-opener` and `keyring` 4.2. Rolling keyring back
  to 3.6 does not remove them; it adds a second, older zbus generation, which was measured and
  reverted.

## Review triggers

Re-open this decision when any of the following happens:

1. Any crate above receives a non-informational advisory.
2. `mongreldb-kit` / `mongreldb-query` or `tauri-plugin-opener` changes its dependency stack.
3. A maintained successor of one of these crates becomes a drop-in for the code CaiShen owns.

## Options if revisited

- Move CaiShen's own civil-date and time-zone code (`crates/caishen-core/src/time.rs`, time zone
  validation, audit timestamps) to `jiff` or `time`. This puts owned date math on maintained
  code but does not clear the warnings.
- Replace keyring's Linux backend with a non-zbus store (for example `keyring-core` plus
  `linux-keyutils-keyring-store`). This changes where desktop credentials live and needs
  validation against a real OS keyring before shipping.
- Raise the engine and `tauri-plugin-opener` dependency stacks upstream, which is the only way to
  remove these crates from the tree entirely.
