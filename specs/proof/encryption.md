# Encrypted Book Proof (Task 2)

This record tracks the three-host desktop encryption proof required by `specs/PLAN.md` (Task 2, Step 3) before Task 6 starts. An iOS or Android engine build is not part of this proof.

## Summary

| Platform | Status | Date (UTC) | Command | Result |
|---|---|---|---|---|
| Linux (`x86_64`) | **PASS** | 2026-11-26 | `cargo test -p caishen-core --features engine --test book` | 3 passed, 0 failed |
| macOS (`arm64`) | **PASS** | 2026-11-26T15:34:27Z | `cargo test -p caishen-core --features engine --test book` | 3 passed, 0 failed |
| Windows 11 (`x86_64`) | **PASS** | 2026-11-26T15:40:56Z | `cargo test -p caishen-core --features engine --test book` | 3 passed, 0 failed |

All three required desktop hosts have passed natively. The Task 6 encryption-proof gate is satisfied.

## Linux

- **Host (`uname -a`):** `Linux linux-x86_64-host 7.4.0-rc3-2-cachyos-rc #1 SMP PREEMPT_DYNAMIC Fri, 20 Nov 2026 18:14:45 +0000 x86_64 GNU/Linux`
- **Toolchain:** `rustc 1.100.0 (0ef1bc386 2026-11-09)`, `cargo 1.100.0 (3acc79c0c 2026-11-05)`
- **Crate / Engine:** `caishen-core v0.1.0` with `--features engine` (`mongreldb-kit v0.67.1`, `mongreldb-core v0.67.1` with Argon2id + AES-256-GCM)
- **Command:** `cargo test -p caishen-core --features engine --test book`
- **Verified checks:**
  - `create_open_round_trip_fails_closed`: rejected unacknowledged create, created encrypted book, inserted `"qa-verify-roundtrip"`, closed and released handle, verified no file in the book directory contains the passphrase bytes, rejected wrong and empty passphrases (fail closed), reopened with the passphrase and read back `"qa-verify-roundtrip"`.
  - `create_validates_passphrase_and_acknowledgement_before_touching_disk`: rejected empty, short, mismatched passphrases and unacknowledged loss without creating a directory.
  - `open_enforces_exclusive_lock_and_releases_on_close`: verified `checkpoint_for_backup`, `BookError::BookBusy` on concurrent open, immediate lock release on `close()`, `BookError::WrongPassphrase` on wrong/empty passphrase, and clean reopen.
- **Outcome:** PASS (`3 passed; 0 failed`)

## macOS

- **Host:** `macos-arm64-host` (`macos-arm64-host.local`), `Apple M3` (`Mac15,13`)
- **Date (UTC):** `2026-11-26T15:34:27Z`
- **Commit:** `34797aedf878de95a6eb144eaaa68f86e4c258ae`
- **`sw_vers`:**
  - `ProductName: macOS`
  - `ProductVersion: 27.2.1`
  - `BuildVersion: 26B131`
- **`uname -a`:** `Darwin macos-arm64-host.local 27.2.0 Darwin Kernel Version 27.2.0: Wed Oct 14 23:43:44 PDT 2026; root:xnu-13432.41.4~25/RELEASE_ARM64_T8122 arm64`
- **Toolchain:** `rustc 1.97.0 (2d8144b78 2026-07-07)`, `cargo 1.97.0 (c980f4866 2026-06-30)` (`stable-aarch64-apple-darwin`)
- **Crate / Engine:** `caishen-core v0.1.0` with `--features engine` (`mongreldb-kit v0.67.1`, `mongreldb-core v0.67.1`)
- **Command 1:** `cargo test -p caishen-core --features engine --test book`

```text
    Finished `test` profile [unoptimized + debuginfo] target(s) in 1m 02s
     Running tests/book.rs (target/debug/deps/book-de8be67a9a028e3d)

running 3 tests
test create_validates_passphrase_and_acknowledgement_before_touching_disk ... ok
test create_open_round_trip_fails_closed ... ok
test open_enforces_exclusive_lock_and_releases_on_close ... ok

test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 1.29s
```

- **Command 2:** `cargo test -p caishen-core --features engine --test book -- --exact create_open_round_trip_fails_closed`

```text
    Finished `test` profile [unoptimized + debuginfo] target(s) in 0.29s
     Running tests/book.rs (target/debug/deps/book-de8be67a9a028e3d)

running 1 test
test create_open_round_trip_fails_closed ... ok

test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 2 filtered out; finished in 1.00s
```

- **Outcome:** PASS (`3 passed; 0 failed`)

## Windows

- **Host / Arch:** `windows-x86_64-host` (`AMD64`, `AMD Ryzen 9 9955HX 16-Core Processor`)
- **Date (UTC):** `2026-11-26T15:40:56Z`
- **Commit:** `34797aedf878de95a6eb144eaaa68f86e4c258ae`
- **`[System.Environment]::OSVersion`:**
  - `Platform: Win32NT`
  - `Version: 10.0.26300.0`
  - `VersionString: Microsoft Windows NT 10.0.26300.0`
- **`Get-CimInstance Win32_OperatingSystem`:**
  - `Caption: Microsoft Windows 11 Pro`
  - `Version: 10.0.26300`
  - `BuildNumber: 26300`
  - `OSArchitecture: 64-bit`
- **Toolchain:** `rustc 1.97.0 (2d8144b78 2026-07-07)`, `cargo 1.97.0 (c980f4866 2026-06-30)` (`stable-x86_64-pc-windows-msvc (default)`)
- **Crate / Engine:** `caishen-core v0.1.0` with `--features engine` (`mongreldb-kit v0.67.1`, `mongreldb-core v0.67.1`)
- **Command 1:** `cargo test -p caishen-core --features engine --test book`

```text
    Finished `test` profile [unoptimized + debuginfo] target(s) in 1m 06s
     Running tests\book.rs (target\debug\deps\book-ef8dfcc24093f8b6.exe)

running 3 tests
test create_validates_passphrase_and_acknowledgement_before_touching_disk ... ok
test create_open_round_trip_fails_closed ... ok
test open_enforces_exclusive_lock_and_releases_on_close ... ok

test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 1.07s
```

- **Command 2:** `cargo test -p caishen-core --features engine --test book -- --exact create_open_round_trip_fails_closed`

```text
    Finished `test` profile [unoptimized + debuginfo] target(s) in 0.23s
     Running tests\book.rs (target\debug\deps\book-ef8dfcc24093f8b6.exe)

running 1 test
test create_open_round_trip_fails_closed ... ok

test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 2 filtered out; finished in 0.95s
```

- **Outcome:** PASS (`3 passed; 0 failed`)
