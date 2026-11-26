# Encrypted Book Proof (Task 2)

This record tracks the three-host desktop encryption proof required by `specs/PLAN.md` (Task 2, Step 3) before Task 6 starts. An iOS or Android engine build is not part of this proof.

## Summary

| Platform | Status | Date | Command | Result |
|---|---|---|---|---|
| Linux (`x86_64`) | **PASS** | 2026-11-26 | `cargo test -p caishen-core --features engine --test book` | 3 passed, 0 failed |
| macOS | **PENDING (required before Task 6)** | — | `cargo test -p caishen-core --features engine --test book` | Pending native macOS host execution |
| Windows | **PENDING (required before Task 6)** | — | `cargo test -p caishen-core --features engine --test book` | Pending native Windows host execution |

## Linux

- **Host (`uname -a`):** `Linux linux-x86_64-host 7.4.0-rc3-2-cachyos-rc #1 SMP PREEMPT_DYNAMIC Fri, 20 Nov 2026 18:14:45 +0000 x86_64 GNU/Linux`
- **Toolchain:** `rustc 1.100.0 (0ef1bc386 2026-11-09)`, `cargo 1.100.0 (3acc79c0c 2026-11-05)`
- **Crate / Engine:** `caishen-core` with `--features engine` (`mongreldb-kit 0.67.1`, `mongreldb-core 0.67.1` with Argon2id + AES-256-GCM)
- **Command:** `cargo test -p caishen-core --features engine --test book`
- **Verified checks:**
  - `create_open_round_trip_fails_closed`: rejected unacknowledged create, created encrypted book, inserted `"qa-verify-roundtrip"`, closed and released handle, verified no file in the book directory contains the passphrase bytes, rejected wrong and empty passphrases (fail closed), reopened with the passphrase and read back `"qa-verify-roundtrip"`.
  - `create_validates_passphrase_and_acknowledgement_before_touching_disk`: rejected empty, short, mismatched passphrases and unacknowledged loss without creating a directory.
  - `open_enforces_exclusive_lock_and_releases_on_close`: verified `checkpoint_for_backup`, `BookError::BookBusy` on concurrent open, immediate lock release on `close()`, `BookError::WrongPassphrase` on wrong/empty passphrase, and clean reopen.
- **Outcome:** PASS (`3 passed; 0 failed`)

## macOS

- **Status:** PENDING (required before Task 6)
- **Note:** This machine is Linux-only. Native macOS execution of `cargo test -p caishen-core --features engine --test book` must be recorded here before Task 6 begins.

## Windows

- **Status:** PENDING (required before Task 6)
- **Note:** This machine is Linux-only. Native Windows execution of `cargo test -p caishen-core --features engine --test book` must be recorded here before Task 6 begins.
