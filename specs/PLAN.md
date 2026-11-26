# Cai Shen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a local encrypted household book whose first working loop is unlock, review stale balances, edit a balance, and see the footer and today's net-worth snapshot move, on desktop, with the same registers later on a phone that only speaks HTTPS to the household's server.

**Architecture:** `caishen-core` owns the schema, the money rules, and the book session. Its `engine` feature is optional and off by default, and it is the only way the crate links `mongreldb-kit`. Embedded desktop and `caishen host` enable it. `caishen-remote` speaks HTTPS to `caishen host`, depends on `caishen-core` without that feature, and links neither `mongreldb-core` nor `mongreldb-query`. The phone package depends on `caishen-remote`. The container runs `caishen host` behind TLS and is never required for a desktop book. Stock `mongreldb-server` is not the opener.

**Tech Stack:** Rust 1.95, edition 2021, `mongreldb-kit` 0.67.1 with the engine's `encryption` feature, Kit `int64` minor units, Kit `date`, Argon2id, AES-256-GCM. UI shell is Tauri 2 or Flutter, chosen in Task 6 after Task 2. Podman first, the same Compose file under Docker.

## Global Constraints

Every task includes these. Values are from `specs/SPEC.md`.

- Technical id is `caishen`. Product name is Cai Shen. The about screen states the pronunciation "cash in" and the one-line origin in section 2.
- One book, one passphrase. Embedded mode has one writer, the process that holds the directory. No sync protocol, no shared cursor, no author-run service, no account with the authors, no telemetry, no crash report that contains field values.
- Encryption is on for every book. Create with `Database::create_encrypted`. Open with `Database::open_encrypted`. Never call `mongreldb-kit init`, `Database::create`, or `mongreldb-server snapshot`. Do not enable `require_auth` or catalog users.
- Passphrase is typed twice, the entries match, fewer than 12 characters is rejected, empty is rejected, and the user acknowledges that a lost passphrase is a lost book. The passphrase is not written to the book and is not kept in the interface after unlock.
- iOS and Android do not create or open a local book. A phone binary that links `mongreldb-core` or `mongreldb-query` is not a finished build. A phone with no route shows disconnected and does not keep a second writable copy.
- Clients accept only `https` URLs, do not follow redirects, and fail closed when the certificate is not one the user has accepted. No HTTP fallback.
- The image does not start until a file or environment channel exists that reads the passphrase and the bearer token once and clears them. Neither secret is a process argument. Both values must be nonempty. A missing or empty passphrase, or a missing or empty token, exits before open or create. The daemon's no-passphrase branch creates a plaintext database, and the image must not reach it.
- Money is Kit `int64` minor units. `float64` is not money. Kit `decimal128` is unused. Conversion rounds each native amount to reporting-currency minor units half away from zero, then sums those integers. A joint share splits the already-rounded total. Any leftover minor unit goes to the primary owner.
- A blank balance is unknown, not zero. Unknown amounts and missing quotes stay out of totals and increment an excluded count.
- A credit-card balance is a positive amount owed and reduces net worth. Cash of 10000, a house of 100000, and a card balance of 1000 is a net worth of 109000. Pending authorizations are not added on top of the balance. Debt kinds have no exclude switch. Closing a card or loan does not drop a known non-zero balance.
- Imported snapshots keep the recorded totals. The app does not recompute them unless the user explicitly revises that date. "Today" is the book's time zone.
- There is no custom formula language, no general spreadsheet component, and no Electron. The app does not embed bank sites.
- Low-entropy secrets are columns flagged `encrypted` and not `encrypted_indexable`. Secret columns and secret notes do not filter, sort, or enter search. `last4` is ordinary searchable text.
- Record ids are Kit sequence values. Column ids are append-only. Foreign keys that refuse a delete use `restrict`.
- License is MIT OR Apache-2.0.
- The interface is English. Names, notes, and institution text are Unicode.
- No household balances, account numbers, passwords, document numbers, or real names in tests, fixtures, or this plan. Use `qa-verify-*` names.

---

## Decisions

These close section 22 of the spec.

| Decision | Choice |
|---|---|
| License | MIT OR Apache-2.0. `LICENSE-MIT` and `LICENSE-APACHE` at the repo root. `Cargo.toml` `license = "MIT OR Apache-2.0"`. |
| Desktop passphrase keychain | Not in the first desktop build. Unlock always prompts. The book still has no recovery path. |
| Phone connection token | Required in the phone build. Stored in the OS keychain. Reading it back requires the OS unlock prompt. |
| First loop | Unlock, needs-review list, edit balance, footer, today's snapshot. Spec sections 5, 6, 8, and 10. |
| UI shell | Not chosen in this document. Task 6 writes `specs/adr/0001-ui-shell.md` after the three-host encryption proof and Task 4. Register screens do not start before that file exists. Core work does not wait. |
| Where the server lives | `caishen host` is a binary in this repo. It reads the passphrase and the token, opens the book with Kit, runs migrations, and serves the book commands. Stock `mongreldb-server` is not started. CaiShen does not vendor the engine or Kit. |

Shell candidates, scored only by this checklist:

- One UI codebase ships Linux, macOS, Windows, iOS, and Android.
- The desktop binary and `caishen host` enable `caishen-core`'s `engine` feature. The phone package depends on `caishen-remote` and does not enable `engine`.
- After the phone manifest exists, `cargo tree` for each phone target shows `mongreldb-core` and `mongreldb-query` unused.
- A 2,000-row register virtualizes. Desktop grid: frozen name column, arrow keys, Enter edits, Tab moves, typing starts an edit.
- The login shortcut opens the system browser. No embedded bank page. No spreadsheet component. No Electron.

Both Tauri 2 and Flutter stay eligible until that checklist is run on a desktop build of each. The ADR names the one that passes and the command output. A candidate that links the engine into the phone binary fails.

## Repository

```
Cargo.toml                      workspace, rust-version 1.95, edition 2021
LICENSE-MIT
LICENSE-APACHE
crates/caishen-core/            schema, rules, book session; `engine` feature links mongreldb-kit and is off by default
crates/caishen-remote/          HTTPS client; no engine crates
apps/host/                      `caishen host`, the only opener of a hosted book
apps/desktop/                   created in Task 7, after the ADR
apps/mobile/                    created in Task 12
container/Containerfile
container/compose.yaml          Podman-documented; Docker runs the same file
```

`caishen-core` modules:

| Module | Responsibility |
|---|---|
| `money` | Minor units, half-away conversion, joint leftover, monthly budget share |
| `time` | Book time zone, civil "today" |
| `passphrase` | Match, length, acknowledgement |
| `staleness` | Fresh, aging, stale, unknown |
| `snapshot` | Who counts, replace versus freeze, imported revise |
| `budget` | Month share, prepaid-through, employment overlap |
| `tax` | Installment allocation, unknown amount due |
| `contributions` | Room per person, per subtype, per tax year |
| `schema` | Kit tables and migrations |
| `book` | Encrypted create/open, lock, transactions, idempotency |
| `backup` | Checkpoint, hold writes and compaction, copy |
| `search` | Names, institutions, ordinary notes, last4 |

Kit `plan_migrations` applies a migration only when its version is greater than the highest version already stored. `create_encrypted` creates every table in the schema it is given. A later edit to an applied migration does not reach an existing book. Every schema change is a new version, including changes made before the first tag. Column ids are never reused or reordered. The user does not author migrations.

`__kit_*` tables are not registers and are not exported. Attachments are blob rows. Register queries do not select the blob column.

## Build order

1. Pure rules and the encrypted-book proof (Tasks 1–2). Task 2 writes and reads a row on Linux, macOS, and Windows. No UI.
2. Balance-check loop in `caishen-core` (Tasks 3–5). Linux is enough for these tests.
3. Shell ADR, then the desktop view of that loop (Tasks 6–7). Task 6 does not start until the three-host proof exists.
4. Remaining registers in the order below, each as core rules plus a screen.
5. Backup and CSV (Task 9), then import (Task 10).
6. `caishen host`, the container, the remote client, desktop hosted mode, and the phone (Tasks 11–12).
7. Performance bar (Task 13).

Register order after the loop: investments and quotes, retirement and education, loans, property, the net-worth screen, insurance, vehicles, budget and employment and services, contributions, tax, loyalty, identity and credit scores and secret notes, agenda, search. Import is last because it writes every kind.

Out of scope for every task: price feeds, bank aggregation, formula language, purchase ledger, lots and cost basis, valuing points, tax filing, bill pay, a translated UI, peer sync, an author-operated service.

---

## Tasks

### Task 1: Repository, license, and pure rules

**Files:**
- Create: `LICENSE-MIT`, `LICENSE-APACHE`, `Cargo.toml`, `crates/caishen-core/Cargo.toml`, `crates/caishen-core/src/lib.rs`
- Create: `crates/caishen-core/src/money.rs`, `crates/caishen-core/src/time.rs`, `crates/caishen-core/src/passphrase.rs`, `crates/caishen-core/src/staleness.rs`, `crates/caishen-core/src/budget.rs`, `crates/caishen-core/src/tax.rs`, `crates/caishen-core/src/contributions.rs`, `crates/caishen-core/src/snapshot.rs`
- Test: `crates/caishen-core/tests/rules.rs`

**Interfaces:**
- Consumes: nothing
- Produces: the functions below. `lib.rs` re-exports every one. Later tasks call these names.

```rust
pub struct Date { /* civil year-month-day */ }
impl Date { pub fn from_ymd(year: i32, month: u8, day: u8) -> Self; }
pub struct PersonId(pub i64);
pub struct SubtypeId(pub i64);
```

```rust
pub enum MoneyError { Overflow, BadRatio }
pub fn round_half_away(numerator: i128, denominator: i128) -> Result<i64, MoneyError>;
pub fn minor_ratio(rate_num: i128, rate_den: i128, base_scale: u32, quote_scale: u32) -> Result<(i128, i128), MoneyError>;
pub fn convert_minor(native_minor: i64, reporting_per_native_num: i128, reporting_per_native_den: i128) -> Result<i64, MoneyError>;
pub fn split_joint(total_minor: i64, shares: &[i64]) -> Result<Vec<i64>, MoneyError>; // weights positive; leftover to index 0
pub fn monthly_share(amount_minor: i64, cadence: Cadence) -> Result<i64, MoneyError>;
pub enum Cadence { Weekly, Monthly, Quarterly, Yearly, TimesPerYear(u32) }
pub fn passphrase_accepted(first: &str, second: &str) -> Result<(), PassphraseReject>;
pub enum PassphraseReject { Empty, TooShort, Mismatch }
pub fn staleness(balance_known: bool, days_since_check: Option<i64>, fresh_through: i64, aging_through: i64) -> Staleness;
pub enum Staleness { Unknown, Fresh, Aging, Stale }
pub fn employment_counts(hired_on: Date, ended_on: Option<Date>, month_start: Date, month_end: Date) -> bool;
pub fn prepaid_skips_month(prepaid_through: Date, month_end: Date) -> bool;
pub struct Installment { pub due: Date, pub amount_due: Option<i64>, pub linked_net: i64 }
pub fn allocate_unlinked(installments: &mut [Installment], net: i64); // spill only; year credit is year_credit
pub struct Contribution { pub primary_owner: PersonId, pub subtype: SubtypeId, pub tax_year: i32, pub source: Source, pub amount: i64 }
pub enum Source { Employee, Employer, Rollover }
pub fn employee_room(limit: i64, posted: &[Contribution], owner: PersonId, subtype: SubtypeId, year: i32) -> i64;
pub fn year_credit(known_due: i64, net_paid: i64) -> i64;
```

- [x] **Step 1: Write the failing tests**

```rust
use caishen_core::*;

#[test]
fn half_away_ties_move_away_from_zero() {
    assert_eq!(round_half_away(5, 2).unwrap(), 3);
    assert_eq!(round_half_away(-5, 2).unwrap(), -3);
    assert_eq!(round_half_away(1, 2).unwrap(), 1);
}

#[test]
fn each_amount_rounds_before_the_sum() {
    let left = convert_minor(1, 1, 2).unwrap();
    let right = convert_minor(1, 1, 2).unwrap();
    assert_eq!(left, 1);
    assert_eq!(right, 1);
    assert_eq!(left + right, 2);
}

#[test]
fn scales_apply_before_the_single_rounding() {
    // 67/10000 of a major unit, base scale 0, quote scale 2 → 67 quote minor per 100 native minor.
    let (num, den) = minor_ratio(67, 10_000, 0, 2).unwrap();
    assert_eq!(convert_minor(1, num, den).unwrap(), round_half_away(67, 100).unwrap());
}

#[test]
fn joint_split_of_i64_max_does_not_overflow() {
    let parts = split_joint(i64::MAX, &[2, 2]).unwrap();
    let sum: i128 = parts.iter().map(|part| *part as i128).sum();
    assert_eq!(sum, i64::MAX as i128);
}

#[test]
fn joint_leftover_minor_unit_goes_to_the_primary() {
    assert_eq!(split_joint(100, &[1, 1, 1]).unwrap(), vec![34, 33, 33]);
}

#[test]
fn weekly_share_is_amount_times_52_over_12_rounded_once() {
    assert_eq!(monthly_share(100, Cadence::Weekly).unwrap(), round_half_away(100 * 52, 12).unwrap());
    assert_eq!(monthly_share(100, Cadence::Quarterly).unwrap(), round_half_away(100, 3).unwrap());
    assert_eq!(monthly_share(100, Cadence::Yearly).unwrap(), round_half_away(100, 12).unwrap());
    assert_eq!(monthly_share(100, Cadence::TimesPerYear(2)).unwrap(), round_half_away(200, 12).unwrap());
    assert_eq!(monthly_share(100, Cadence::Monthly).unwrap(), 100);
}

#[test]
fn passphrase_rules() {
    assert_eq!(passphrase_accepted("", ""), Err(PassphraseReject::Empty));
    assert_eq!(passphrase_accepted("short-pass", "short-pass"), Err(PassphraseReject::TooShort));
    assert!(passphrase_accepted("correct-horse", "other-horse").is_err());
    assert!(passphrase_accepted("correct-horse", "correct-horse").is_ok());
}

#[test]
fn unknown_balance_overrides_a_fresh_date() {
    assert_eq!(staleness(false, Some(0), 14, 30), Staleness::Unknown);
    assert_eq!(staleness(true, Some(14), 14, 30), Staleness::Fresh);
    assert_eq!(staleness(true, Some(15), 14, 30), Staleness::Aging);
    assert_eq!(staleness(true, Some(31), 14, 30), Staleness::Stale);
    assert_eq!(staleness(true, None, 14, 30), Staleness::Stale);
}

#[test]
fn prepaid_and_employment_use_the_selected_month() {
    let march = Date::from_ymd(2026, 3, 1);
    let march_end = Date::from_ymd(2026, 3, 31);
    assert!(!prepaid_skips_month(Date::from_ymd(2026, 3, 15), march_end));
    assert!(prepaid_skips_month(march_end, march_end));
    assert!(employment_counts(Date::from_ymd(2026, 3, 20), Some(Date::from_ymd(2026, 3, 2)), march, march_end));
    assert!(!employment_counts(Date::from_ymd(2026, 4, 1), None, march, march_end));
}

#[test]
fn unlinked_tax_payment_skips_an_unknown_installment() {
    let mut rows = vec![
        Installment { due: Date::from_ymd(2026, 4, 15), amount_due: None, linked_net: 0 },
        Installment { due: Date::from_ymd(2026, 6, 15), amount_due: Some(100), linked_net: 40 },
    ];
    allocate_unlinked(&mut rows, 80);
    assert_eq!(rows[0].linked_net, 0);
    assert_eq!(rows[1].linked_net, 100);
}

#[test]
fn year_credit_uses_all_net_paid_against_known_dues() {
    // Linked 150 against a 100 due, plus unlinked 80, and a second known due of 100.
    // Known dues are 200. Net paid is 230. Credit is 30, not the spill leftover.
    assert_eq!(year_credit(200, 230), 30);
    assert_eq!(year_credit(200, 80), 0);
}

#[test]
fn contribution_room_is_shared_by_the_primary_owner() {
    let roth = SubtypeId(1);
    let custom = SubtypeId(9);
    let posted = vec![
        Contribution { primary_owner: PersonId(1), subtype: roth, tax_year: 2026, source: Source::Employee, amount: 400 },
        Contribution { primary_owner: PersonId(1), subtype: roth, tax_year: 2026, source: Source::Employer, amount: 900 },
        Contribution { primary_owner: PersonId(1), subtype: roth, tax_year: 2026, source: Source::Rollover, amount: 5000 },
        Contribution { primary_owner: PersonId(2), subtype: roth, tax_year: 2026, source: Source::Employee, amount: 100 },
        Contribution { primary_owner: PersonId(1), subtype: custom, tax_year: 2026, source: Source::Employee, amount: 50 },
    ];
    assert_eq!(employee_room(7000, &posted, PersonId(1), roth, 2026), 6600);
    assert_eq!(employee_room(1000, &posted, PersonId(1), custom, 2026), 950);
}
```

- [x] **Step 2: Run the tests and confirm they fail to compile**

Run: `cargo test -p caishen-core --test rules`
Expected: compile failure naming the missing functions.

- [x] **Step 3: Implement the functions**

`round_half_away` divides `numerator` by a positive `denominator` with `i128` intermediates. On an exact half (`remainder * 2 == denominator`), the result moves away from zero. A result that does not fit in `i64` is `MoneyError::Overflow`. `minor_ratio` turns a major-unit quote into reporting-minor per native-minor by applying `10^quote_scale` and `10^base_scale` before that single rounding. `convert_minor` rounds one native amount. Callers sum the `i64` results. `split_joint` does not convert. It splits an already-rounded total with `i128` multiplication. Weights must be positive and the first weight is the primary owner.

`monthly_share` uses the formulas in the test and rounds once through `round_half_away`. `passphrase_accepted` rejects empty before length, then length under 12, then a mismatch. `staleness` returns `Unknown` when the balance is blank, even if the date is fresh. `allocate_unlinked` walks installments by `due`, skips a `None` amount due, and fills the remainder of known amounts. It does not compute the year credit. `year_credit` is `max(0, net_paid - known_due)` across every payment, linked or not. Unknown amounts due are omitted from `known_due`. `employee_room` subtracts only `Source::Employee` rows for that owner, that stored subtype id, and that year. A user-added subtype is another `SubtypeId`, not a new enum variant.

```rust
pub fn round_half_away(numerator: i128, denominator: i128) -> Result<i64, MoneyError> {
    if denominator <= 0 {
        return Err(MoneyError::BadRatio);
    }
    let negative = numerator < 0;
    let numerator = numerator.abs();
    let quotient = numerator / denominator;
    let remainder = numerator % denominator;
    let quotient = if remainder * 2 >= denominator { quotient + 1 } else { quotient };
    let signed = if negative { -quotient } else { quotient };
    i64::try_from(signed).map_err(|_| MoneyError::Overflow)
}

pub fn split_joint(total_minor: i64, shares: &[i64]) -> Result<Vec<i64>, MoneyError> {
    let weight: i128 = shares.iter().map(|share| *share as i128).sum();
    if weight <= 0 {
        return Err(MoneyError::BadRatio);
    }
    let total = total_minor as i128;
    let mut parts = Vec::with_capacity(shares.len());
    for share in shares {
        let part = total * (*share as i128) / weight;
        parts.push(i64::try_from(part).map_err(|_| MoneyError::Overflow)?);
    }
    let leftover = total_minor - parts.iter().sum::<i64>();
    parts[0] = parts[0].checked_add(leftover).ok_or(MoneyError::Overflow)?;
    Ok(parts)
}
```

`Date` is a civil `year-month-day`. It is not a timestamp. `PersonId` and `SubtypeId` are newtypes. Seeded retirement subtypes are rows, and each row's id is the key.

- [x] **Step 4: Run the tests**

Run: `cargo test -p caishen-core --test rules`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add LICENSE-MIT LICENSE-APACHE Cargo.toml crates/caishen-core
git commit -m "feat: add household money and calendar rules"
```

The license files are the standard MIT and Apache-2.0 texts, the same pair MongrelDB uses. Commit messages have no assistant attribution.

`caishen-core`'s `Cargo.toml` defines an `engine` feature that is not in `default`. It is the only way the crate depends on `mongreldb-kit`. The rule tests in this task do not enable it. From Task 2 on, each integration test that opens a book sets `required-features = ["engine"]`. Later, `apps/desktop` and `apps/host` depend on `caishen-core` with that feature. `caishen-remote` depends on it without the feature.

### Task 2: Encrypted book proof

**Files:**
- Create: `crates/caishen-core/src/book.rs`
- Test: `crates/caishen-core/tests/book.rs`

**Interfaces:**
- Consumes: `passphrase_accepted`
- Produces:

```rust
pub struct Book { /* Kit handle. Not Clone. */ }
impl Book {
    pub fn create(path: &Path, schema: &KitSchema, passphrase: &str, confirmed: &str, acknowledged_loss: bool, time_zone: &str) -> Result<Self>;
    pub fn open(path: &Path, passphrase: &str) -> Result<Self>;
    pub fn checkpoint_for_backup(&self) -> Result<()>;
    pub fn close(self) -> Result<()>;
}
```

- [x] **Step 1: Write the failing test**

```rust
#[test]
fn create_open_round_trip_fails_closed() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("book");
    let schema = proof_schema();
    assert!(Book::create(&path, &schema, "correct-horse", "correct-horse", false, "America/Chicago").is_err());
    let mut book = Book::create(&path, &schema, "correct-horse", "correct-horse", true, "America/Chicago").unwrap();
    book.insert_proof_note("qa-verify-roundtrip").unwrap();
    book.close().unwrap();
    assert!(Book::open(&path, "wrong-passphrase-value").is_err());
    assert!(Book::open(&path, "").is_err());
    let book = Book::open(&path, "correct-horse").unwrap();
    assert_eq!(book.proof_note().unwrap(), "qa-verify-roundtrip");
}
```

The test also asserts the directory contains no file whose bytes include the passphrase.

- [x] **Step 2: Run it**

Run: `cargo test -p caishen-core --test book -- --exact create_open_round_trip_fails_closed`
Expected: FAIL.

- [ ] **Step 3: Implement** <!-- Linux verified; macOS and Windows pending before Task 6 -->

`create` calls `passphrase_accepted` and requires `acknowledged_loss`. It then calls `mongreldb_kit::Database::create_encrypted(path, schema, passphrase)`. That constructor requires the schema and creates its tables. `open` calls `Database::open_encrypted` and reads the stored schema. Wrong, empty, and missing passphrases return the engine error. The handle stays open until `close` or lock. This task does not build a UI. The `book` integration test sets `required-features = ["engine"]`, so the command above enables the feature. The library still compiles with the feature off.

Run the test on Linux, macOS, and Windows. Record each host and the pass result in `specs/proof/encryption.md`. Task 6 does not start while any of the three is missing. An iOS or Android engine build is not part of the proof.

- [x] **Step 4: Run it**

Run: `cargo test -p caishen-core --test book`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add crates/caishen-core specs/proof/encryption.md
git commit -m "feat: open an encrypted book or fail closed"
```

### Task 3: Schema for the balance-check loop

**Files:**
- Create: `crates/caishen-core/src/schema.rs`
- Modify: `crates/caishen-core/src/book.rs`
- Test: `crates/caishen-core/tests/schema.rs`

**Interfaces:**
- Consumes: `Book::create`
- Produces: `Book::migrate(&mut self) -> Result<()>`, tables below. Account kinds are the full spec set in the check constraint, even though later screens are unbuilt.

Tables and the columns the loop reads:

| Table | Columns the loop requires |
|---|---|
| `book_settings` | one row: reporting currency default `USD`, time zone, fresh days 14, aging days 30, idle minutes 5, `include_entities` default true |
| `person` | id sequence, legal name, preferred name, kind `adult`/`minor`/`entity`, color, relationship, dob encrypted, phone, email, address, tax id encrypted, tax id kind, archived |
| `institution` | id, name |
| `login` | id, institution id, person id, username, password encrypted, url |
| `login_secret` | id, login id, label, secret encrypted |
| `account` | id, name, kind, subtype, institution id, login id, currency, opened_on, closed_on, last_checked, counts_toward_net_worth, bucket, business, notes, secret_note encrypted, version. Card columns: due day, statement close day, limit, pending, annual fee, autopay kind, pay-from account id. All money columns `Int64`, all dates `Date`. |
| `account_owner` | account id, person id, position, `share_weight`. Position 0 is primary. Weight defaults to 1. Unique on `(account_id, person_id)`. |
| `currency` | code, scale. USD is seeded at 2. A user-defined unit is a row with the scale the user chose. |
| `balance_observation` | id sequence, account id, amount null for unknown, as_of, recorded_at, source `manual`, correction_of null |
| `quote` | id, base code, quote currency, numerator, denominator, as_of. The ratio is major units. `minor_ratio` applies the two scales. |
| `snapshot` | id, as_of unique, origin `computed` or `imported`, revised, include_entities, unallocated |
| `snapshot_bucket` | snapshot id, bucket, amount |
| `snapshot_gap` | snapshot id, account id or property id, reason `unknown_balance` or `missing_quote`. The excluded count is the number of these rows. |
| `idempotency_key` | key unique, result json |

Secret columns set `encrypted: true` and `encrypted_indexable: false`. `last4` is a separate non-secret text column with an ordinary index, on account, login where a number exists, and later on policy and document. Person delete is `restrict` while any row names them. Negative credit limit and negative premium are check constraints. `counts_toward_net_worth` defaults on for receivables and expected inflows, and off for a vehicle value. Debt kinds have no such column to turn off. `business` defaults on when any owner is an entity. The include-entities view reads that flag and nothing else.

- [x] **Step 1: Write the failing test**

Create a book, migrate, insert a person and a card, and assert a negative limit is rejected, a person delete is restricted while the account exists, and `__kit_schema_migrations` is not returned by `Book::register_names()`.

- [x] **Step 2: Run it and confirm failure**

Run: `cargo test -p caishen-core --test schema`

- [x] **Step 3: Implement the migration**

Migration version 1 is the proof table from Task 2. Version 2 adds the product tables. `Book::create` passes the schema that contains every table those versions create. `Book::migrate` records versions that are not yet applied. A test opens a book created by Task 2 and asserts version 2 adds the product tables. Column ids start at 1 inside each table and only grow. A later task appends version 3, 4, and so on. It does not edit version 2.

- [x] **Step 4: Run it**

Run: `cargo test -p caishen-core --test schema`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add crates/caishen-core
git commit -m "feat: add the balance-check schema"
```

### Task 4: Save a balance and today's snapshot

**Files:**
- Modify: `crates/caishen-core/src/book.rs`, `crates/caishen-core/src/snapshot.rs`
- Test: `crates/caishen-core/tests/balance.rs`

**Interfaces:**
- Consumes: `Book`, `convert_minor`, `staleness`, `split_joint`
- Produces:

```rust
pub enum BalanceEdit {
    Set { amount: Option<i64>, as_of: Date }, // None appends an unknown observation
    ConfirmUnchanged,                         // stamps last_checked; writes no observation
}
pub struct SaveBalance {
    pub account_id: i64,
    pub expected_version: i64,
    pub idempotency_key: Uuid,
    pub edit: BalanceEdit,
}
pub enum SaveOutcome { Applied(Observation), Confirmed, Replay(Observation), Conflict { current_version: i64 } }
pub enum BookError { Locked, Conflict, Money(MoneyError), Other(String) }
impl Book {
    pub fn save_balance(&mut self, cmd: SaveBalance) -> Result<SaveOutcome, BookError>;
    pub fn undo_last(&mut self, session: &Session) -> Result<UndoOutcome, BookError>;
    pub fn footer(&self, filter: RegisterFilter) -> Result<Footer, BookError>;
    pub fn needs_review(&self, today: Date) -> Result<Vec<AccountRow>, BookError>;
    pub fn search(&self, query: &str) -> Result<Vec<SearchHit>, BookError>;
}
```

- [ ] **Step 1: Write the failing tests**

Cover all of these in `crates/caishen-core/tests/balance.rs`:

- Saving today's amount appends an observation, bumps `version`, sets `last_checked` to today, and replaces today's snapshot in the same call. A forced failure after the observation insert leaves neither the observation nor the snapshot.
- The same idempotency key returns `Replay` and does not append a second observation.
- A second save with a stale `expected_version` returns `Conflict` and writes nothing.
- A backdated observation does not change `last_checked` and does not replace today's snapshot or an imported snapshot.
- Clearing the balance appends an unknown observation. The previous amount does not become current.
- Two observations on the same as-of date: the later `recorded_at` is current.
- Footer for a person filter shows the full visible balance and that person's share. The household total uses the full balance once. Equal weights of 100 across three owners are 34, 33, 33 with 34 on the primary. Weights 1 and 3 of 100 are 25 and 75.
- A closed card with a known non-zero balance stays in the snapshot. A closed card with an unknown balance is excluded and counted. A closed cash account with a zero balance leaves the total.
- Utilization is `None` when the limit is 0 or absent, and `balance / limit` when the limit is positive.
- A session keeps 50 edits. Undoing all 50 restores the start. Undo number 51 is refused. Undo also refuses when the row version is no longer the version this session wrote, and the read returns the current row.
- Cash 10000, house 100000, card 1000 produces snapshot total 109000. Pending is stored and is not in the total.
- An imported snapshot with a recorded total that differs from the components keeps `unallocated` equal to that difference. A balance edit on that date does not replace it. An explicit revise marks the row, sets origin computed, sets unallocated to 0, and includes the card. `snapshot_gap` lists each unknown balance and each missing quote.
- A contributor is included when `opened_on` is on or before the snapshot date and `closed_on` is empty or after that date, plus a closed card or loan that still had a known non-zero balance. The same rules apply to a property value once Task 8 adds that table. Task 4's fixture uses accounts.
- The stored snapshot records `include_entities`. Entity accounts follow the `business` flag. A test with the flag off leaves those accounts out, and a test with it on counts them once.

- [ ] **Step 2: Run the test file and confirm failure**

Run: `cargo test -p caishen-core --test balance`

- [ ] **Step 3: Implement the transaction**

`ConfirmUnchanged` stamps `last_checked` to the book's civil today and does not insert an observation or replace a snapshot. `Set` inserts an observation. The version check, the observation insert, and the snapshot replace are functions on an open Kit transaction. `save_balance` is the wrapper that begins and commits that transaction. Task 10 calls the inner functions and does not call `save_balance`. The wrapper inserts the idempotency row first. A unique conflict on that key rolls back and returns the stored result. The observation insert and the account version bump commit with a snapshot replace only when the edit changes the current balance as of today. A backdated observation does not replace today's snapshot or any frozen snapshot. An imported snapshot is replaced only by an explicit revise, which is marked. A test-only hook on `Book` fails the transaction after the observation insert and before commit, so the failure test can prove both writes disappear. A snapshot replace loads every contributor included on that date, including a property value once Task 8 adds that table, converts with `convert_minor` using the newest quote on or before that date, sums the `i64` results, and writes bucket rows, gap rows, and the quote rates it used. `footer`, `needs_review`, and `search` return `BookError::Locked` after `lock`.

- [ ] **Step 4: Run the tests**

Run: `cargo test -p caishen-core --test balance`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add crates/caishen-core
git commit -m "feat: save a balance and today's snapshot together"
```

### Task 5: Lock, search, and secret notes

**Files:**
- Modify: `crates/caishen-core/src/book.rs`, `crates/caishen-core/src/search.rs`
- Test: `crates/caishen-core/tests/lock_search.rs`

**Interfaces:**
- Consumes: `Book`
- Produces: `Book::lock(&mut self)`, `Book::search` returning `Result<Vec<SearchHit>, BookError>`, `Session::note_edit`

- [ ] **Step 1: Write the failing tests**

- After `lock`, `search`, `footer`, and `needs_review` each return `BookError::Locked` and the handle is closed.
- Search finds a preferred name, an institution name, an ordinary note, and a `last4`. It does not find a password, a tax id, or a secret note.
- A secret note moved into ordinary notes becomes findable. Deleting it removes it.
- Secret columns are absent from `RegisterFilter` field names.

- [ ] **Step 2: Run and confirm failure**

Run: `cargo test -p caishen-core --test lock_search`

- [ ] **Step 3: Implement**

`lock` drops the Kit handle. The UI task later masks the window. Search reads only the four allowed sources. Filter metadata comes from a list in `schema` that omits every `encrypted` column and `secret_note`.

- [ ] **Step 4: Run**

Run: `cargo test -p caishen-core --test lock_search`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add crates/caishen-core
git commit -m "feat: lock the book and keep secrets out of search"
```

### Task 6: Choose the UI shell

**Files:**
- Create: `specs/adr/0001-ui-shell.md`
- The spike apps are deleted or left untracked. They are not the product.

**Interfaces:**
- Consumes: `specs/proof/encryption.md` listing pass results for Linux, macOS, and Windows, and `Book::save_balance` from Task 4
- Produces: the ADR, plus a stub `crates/caishen-remote` and a stub `apps/mobile` package. Tasks 7 and 12 refuse to start without the ADR.

- [ ] **Step 1: Create the remote stub, then build a window for each candidate**

Stop if `specs/proof/encryption.md` lacks any of the three hosts. Create `crates/caishen-remote` with `connect` and `save_balance` returning an error. It depends on `caishen-core` with `default-features = false` and without `engine`. Create an `apps/mobile` package that depends on `caishen-remote` and does not enable `engine`. Each spike then shows one editable balance cell bound to `Book::save_balance` on desktop, and a URL-plus-token form on the phone target.

- [ ] **Step 2: Run the checklist in Decisions**

Record the `cargo tree` output for both phone targets in the ADR. A non-empty engine edge fails that candidate.

- [ ] **Step 3: Write the ADR**

The ADR states the chosen shell, the rejected shell, and the checklist output. It does not restyle the spec.

- [ ] **Step 4: Commit**

```bash
git add specs/adr/0001-ui-shell.md
git commit -m "docs: choose the UI shell"
```

### Task 7: Desktop balance-check screen

**Files:**
- Create: `apps/desktop/` as the shell named in the ADR
- The screen calls `Book`. It does not reimplement money rules.

**Interfaces:**
- Consumes: `save_balance`, `needs_review`, `footer`, `lock`, `search`
- Produces: a desktop app that completes the loop

This task is the embedded desktop. It opens the directory. Hosted desktop mode is Task 12. That mode uses these same screens and does not open the directory.

- [ ] **Step 1: Create-book screen**

Two passphrase fields, a loss acknowledgement checkbox, and a time zone. The create button stays disabled until `passphrase_accepted` would succeed and the box is checked. The screen says a lost passphrase is a lost book.

- [ ] **Step 2: Needs-review list**

Rows with `Staleness::Stale` or `Unknown`. Each row has a balance field and save. Save calls `save_balance` with `BalanceEdit::Set` and `as_of` equal to the book zone's today. "Confirm unchanged" sends `BalanceEdit::ConfirmUnchanged` and no amount.

- [ ] **Step 3: Register grid**

Frozen name column. Reorder, resize, show, and hide are stored per register per device, outside the book. Sort is one column, name as the tie-break. Invalid money stays in the cell. Undo calls `undo_last`. A conflict refreshes the row. Paste strips a currency symbol and thousands separators before parse. Arrow keys, Enter, Tab, and type-to-edit work. A shortcut opens the login URL in the system browser. The row accent is the primary owner's color. A joint row uses a neutral accent and shows the names. Revealing a secret and copying it asks the OS to clear the clipboard after 30 seconds. If the OS cannot, the screen says so.

- [ ] **Step 4: Lock**

Idle default 5 minutes, from `book_settings`. Lock calls `Book::lock`, clears revealed secrets, and masks the window including the app-switcher image. Unlock prompts for the passphrase. There is no keychain checkbox in this task.

- [ ] **Step 5: Verify the loop by hand**

Create a book, add a person and a card, enter 1000.00 owed, confirm the footer and today's snapshot. Clear the balance and confirm the total drops the card and the excluded count rises. Lock and confirm a query does not run.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop
git commit -m "feat: add the desktop balance-check loop"
```

### Task 8: Remaining registers

**Files:**
- Modify: `crates/caishen-core/src/schema.rs`. Each new table is the next migration version. Do not edit version 2.
- Create: one core module per register group, named in the table, plus a screen in `apps/desktop/` for each.

**Interfaces:**
- Consumes: `Book`, `save_balance`, `monthly_share`, `employee_room`, `allocate_unlinked`, `year_credit`
- Produces: the screens in spec sections 8 through 18

Build in this order. Each row is one commit. The test named must pass before the commit. A commit that only stores a date does not assert that the agenda fires. Those assertions are on the Agenda row, which is the first commit that builds the evaluator.

| Commit | Module | Test that must pass |
|---|---|---|
| Investments and quotes | `quotes` | A missing quote leaves the native amount visible, omits it from the converted total, and adds a `snapshot_gap` row. A later quote does not rewrite a snapshot that copied the old rate. An expected inflow with status `received` leaves the total. An open one counts. A foreign-currency bank account is kind `checking`, not an investment. |
| Retirement, education, benefits | `accounts` | Education defaults to bucket `retirement`. A benefits record has no balance. Custodian and beneficiary do not consume contribution room. |
| Loans and property | `property` | Equity is value minus the linked loan and is not a stored bucket. The loan balance is the liability. A property value uses the same opened-on and closed-on contributor rules as an account. |
| Net worth | `snapshot` | The screen stacks the buckets and draws the total. The person filter uses ownership shares. The include-entities filter follows the `business` flag and changes the live view. A stored snapshot stays a household snapshot. Snapshot now writes today's snapshot. Delete removes that row. An explicit revise of an imported snapshot is marked, sets origin `computed`, sets unallocated to 0, and fills buckets from accounts. |
| Insurance and vehicles | `policies` | Death benefit is excluded. Cash value counts only after a value is entered, default bucket `retirement`. `next_premium_on` is stored. Warranty end date and mileage cap are stored. Vehicle value defaults off. |
| Card extras | `accounts` | Signup bonus fields, the annual-fee date, and `promo_apr_ends_on` are stored. A bonus `in_progress` with a deadline inside 45 days highlights the row with text. That highlight is a date check on the card. It is not an agenda item. |
| Budget | `budget` | Bills sums included lines, including debt paydown. Spending omits `debt_paydown` and `transfer`. A card payoff line reads the card plan and does not store a second target date. A linked source shows both amounts and does not overwrite the line. A payroll split stores an ordered list, and one row may be "deposit the rest". An employment counts only in months it overlaps, at the full monthly share. Prepaid-through zeroes that month only when the date is on or after the month's last day. |
| Contributions | `contributions` | Two Roth accounts for one person show the same remainder. A user-added subtype keeps its own remainder. A contribution past the limit is stored and marked over. |
| Tax | `tax` | Empty amount due is not settled. Fees are visible and are not tax paid. `year_credit` is shown for the year and is not a negative remainder on the last installment. The budget line amount stays put when the year screen shows a different remaining due. |
| Loyalty | `loyalty` | The card points cell writes the program and is labeled with the program name. The card balance cell does not change points or the reverse. A transfer is one transaction. Failure stores neither side. Programs are absent from net worth. Next-expiration date and amount are stored. They are not an agenda item. |
| Identity and scores | `identity` | The document expiration date is stored. A score does not change any total. |
| Agenda | `agenda` | This commit is the first one that builds the evaluator. The list matches spec section 18: document expiration inside its lead time, policy renewal, warranty end date inside 60 days or remaining miles under 1,000, promo rate from `promo_apr_ends_on` or the cash account promo end and not from a note, signup-bonus deadline, annual-fee date, estimated-tax installment, utility rate-lock end, manual premium from `next_premium_on` with no item when that date is empty, and contribution room at 90% and at 100%. Stale balances are absent. Lead times come from `book_settings`. Where the OS has notifications, the app mirrors the agenda. Notifications default on. A stale balance never becomes a notification. |
| Custom columns and attachments | `schema` | Adding a custom column does not change account column ids and does not add a migration of the account table. A register query does not read attachment bytes. |

Card payoff fields are payment amount, cadence, and target date, the same three a loan stores. Promo APR end is `promo_apr_ends_on` on the card. Cash accounts store their promo end date, which the Agenda commit reads.

- [ ] **Step 1: For each row, write the test named above, watch it fail, then implement**

Run: `cargo test -p caishen-core --test <module>`

- [ ] **Step 2: Add the desktop screen for that row**

The screen is a register as specified in section 6. Phone layout is Task 12.

- [ ] **Step 3: Commit that row alone**

```bash
git commit -m "feat: add <register>"
```

### Task 9: About, CSV, and backup

**Files:**
- Create: `crates/caishen-core/src/backup.rs`
- Modify: `apps/desktop/`
- Test: `crates/caishen-core/tests/backup.rs`

**Interfaces:**
- Consumes: `Book::checkpoint_for_backup`
- Produces: `Book::backup_to(&mut self, dest: &Path) -> Result<()>`, `Book::export_csv(&self, register: &str, include_secrets: bool) -> String`

- [ ] **Step 1: Write the failing tests**

- A write already inside `save_balance` is drained before checkpoint. `backup_to` then holds a gate over new writes and compaction until the copy returns. A write started during the copy waits. The copy opens with the same passphrase. The passphrase is not a file beside the copy.
- CSV omits secret columns and secret notes when `include_secrets` is false, and includes them when it is true.
- `__kit_*` tables are absent from the CSV list.

- [ ] **Step 2: Implement and run**

Run: `cargo test -p caishen-core --test backup`
Expected: PASS.

The about screen shows Cai Shen, "cash in", and the section 2 origin sentence. It shows the license.

The export screen defaults to omitting secrets. Turning on "include secrets" requires the user to type the book name, and the confirmation says the CSV file is plaintext. The export button stays disabled until that name matches and the confirmation is accepted. The screen does not call `export_csv` with `include_secrets` true before both have happened.

- [ ] **Step 3: Commit**

```bash
git add crates/caishen-core apps/desktop
git commit -m "feat: back up the book and export CSV"
```

### Task 10: Import

**Files:**
- Create: `crates/caishen-core/src/import.rs`
- Test: `crates/caishen-core/tests/import.rs`
- Fixtures: `crates/caishen-core/tests/fixtures/` with synthetic `.xlsx` and `.ods` workbooks. Headers match the spec's sheet names. Cells use `qa-verify-*` labels and round numbers. No real household data.

**Interfaces:**
- Consumes: the transaction-scoped writes from Task 4 and the register writes from Task 8. It does not call `Book::save_balance`.
- Produces:

```rust
pub struct ImportPlan { pub rows: Vec<ImportRow> } // each row is Mapped, NeedsKind { suggestion }, or Conflict
impl Book {
    pub fn preview_import(&self, path: &Path) -> Result<ImportPlan, BookError>;
    pub fn commit_import(&mut self, plan: ImportPlan) -> Result<ImportReport, BookError>;
}
```

`commit_import` opens one Kit transaction and calls the same inner writes `save_balance` uses. Those writes do not commit on their own. One commit covers the import.

- [ ] **Step 1: Write the failing tests**

- An unclassified row blocks `commit_import`. Nothing is written.
- A suggestion is not written until the plan marks the row mapped.
- A dropped row is counted as skipped and is not inserted.
- Commit is one Kit transaction. A test hook fails the last insert. The book matches its pre-import state, a second preview still runs, and committing again inserts each mapped row once.
- A book with a committed import rejects another commit. A book whose only user-saved row is a person rejects it. A book whose only user-saved row is a policy rejects it. A rolled-back attempt does not reject it.
- Score text lands in `secret_note`. An obvious FICO pattern also inserts a credit score. A PIN-shaped token does not become a PIN.
- Blank balances stay unknown. Net-worth rows become imported snapshots with `unallocated` holding the difference. Card points become one loyalty program per card. Fill colors are ignored. Disagreeing login secrets stay as two logins or one, according to the plan the user confirmed. A foreign-currency bank row is a cash account. Unclassified rows are not written as `other_asset`.

- [ ] **Step 2: Implement and run**

Run: `cargo test -p caishen-core --test import`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add crates/caishen-core
git commit -m "feat: import a workbook in one transaction"
```

### Task 11: `caishen host` and the container

**Files:**
- Create: `apps/host/`
- Create: `container/Containerfile`, `container/compose.yaml`, `container/README.md`

**Interfaces:**
- Consumes: `Book::create`, `Book::open`, `Book::migrate`, the Task 4 transaction, and `Book::backup_to`
- Produces: the `caishen host` binary. It is the only process that opens a hosted directory. The image does not run `mongreldb-server`. This task does not depend on `caishen-remote`.

The binary reads `CAISHEN_PASSPHRASE_FILE` and `CAISHEN_TOKEN_FILE`, or `CAISHEN_PASSPHRASE` and `CAISHEN_TOKEN`, once, then clears them. It has no passphrase flag and no token flag. The token is the connection secret checked by this process. The book does not enable `require_auth` and does not create a catalog user.

- [ ] **Step 1: Write the failing startup tests**

Each of these exits nonzero before any open or create, and the directory is absent or has no catalog:

- passphrase file present, token file missing
- passphrase file missing, token file present
- passphrase file empty, token file present
- passphrase file present, token file empty
- the same four cases through the environment variables

Both nonempty, by file and again by environment: the process listens on `127.0.0.1` only, the command line contains neither secret, and the process environment no longer contains them. A migration error exits before listen. A fresh volume without a passphrase is not a new book. The implementation does not call `Database::create`.

- [ ] **Step 2: Implement `caishen host`**

Validate both nonempty secrets before `create_encrypted` or `open_encrypted`. Zero the buffers after the Kit call. Run `Book::migrate` in this process before listen. A migration failure exits before listen. Bind the HTTP listener to `127.0.0.1` only.

- [ ] **Step 3: Hosted commands**

A balance save runs the Task 4 transaction inside this process. The client sends `SaveBalance`. It does not send snapshot rows. Hold one save inside the transaction and before commit, then run a second save of a different account to completion. The later snapshot includes both once the held save commits. Two saves of the same row return `Conflict` for the later one.

Backup is a command in this process, not an HTTP checkpoint route, not `mongreldb-server snapshot`, and not `mongreldb-kit checkpoint` while this process holds the directory. The destination is a directory configured on that machine. The command does not accept a destination from the client. It calls `Book::backup_to`: drain a write that is already in flight, checkpoint, and hold the gate over storage mutations, including compaction, until the copy finishes. This process does not start a background compactor. A compaction request during the copy waits or is refused. The copy opens with the passphrase, and the passphrase is not written beside it.

- [ ] **Step 4: Image**

`container/Containerfile` runs `caishen host` and a TLS proxy in front of the loopback listener. The proxy listens on all interfaces. The Compose file publishes the proxy port only. The volume is a named volume and survives container deletion. The image contains no book, no passphrase, and no token. The entrypoint exits 1 when either secret is missing or empty. The proxy log format excludes request bodies, response bodies, and the `Authorization` header. Document Podman first. State that Docker runs the same Compose file.

- [ ] **Step 5: Verify**

```bash
podman compose -f container/compose.yaml up
```

Expected without secret files: the container exits and the volume has no catalog. With secret files: the published port speaks TLS, and plaintext HTTP on that port is refused. The client tests that reject an `http://` URL and an unaccepted certificate are in Task 12.

- [ ] **Step 6: Commit**

```bash
git add apps/host container
git commit -m "feat: add the household server image"
```

### Task 12: Remote client, hosted desktop, and phone

**Files:**
- Modify: `crates/caishen-remote/` (the Task 6 stub)
- Modify: `apps/desktop/` for hosted mode
- Create: `apps/mobile/` per the ADR, replacing the Task 6 stub package if it was only a spike

**Interfaces:**
- Consumes: `caishen host` from Task 11, and the registers from Tasks 7 and 8
- Produces: `caishen_remote::Client`

```rust
pub struct Client;
impl Client {
    pub fn connect(url: &str, token: SecretString, trusted: &Certificate) -> Result<Self>;
    pub fn save_balance(&self, cmd: SaveBalance) -> Result<SaveOutcome>;
    pub fn request_backup(&self) -> Result<()>;
}
```

`connect` rejects a URL whose scheme is not `https`, sets the redirect policy to none, and rejects a certificate other than `trusted`. The token is the bearer token. The book passphrase is not a parameter. A schema mismatch still connects, refuses every edit, and names which side to upgrade. `request_backup` asks the host to write its configured directory. It takes no path.

Do not add a crate to `mongreldb_kit`. Do not enable `mongreldb-kit`'s `remote` feature. That feature still depends on `mongreldb-core` and `mongreldb-query`. `caishen-remote` is the HTTPS client of `caishen host`. It depends on `caishen-core` with `default-features = false` and without `engine`, for the command types only. There is no `rules` feature. `apps/mobile` depends on `caishen-remote` and does not enable `engine`.

- [ ] **Step 1: Dependency test**

After the phone manifest exists, run this for each phone target the ADR names:

```bash
cargo tree -p <phone-package> -i mongreldb-core --target <phone-target>
cargo tree -p <phone-package> -i mongreldb-query --target <phone-target>
```

Expected: both print that the package is unused. A phone binary that still links either crate is not a finished build.

- [ ] **Step 2: Client tests against `caishen host`**

An `http://` URL fails. A redirect response fails. A certificate mismatch fails. A retried idempotency key returns the original result and does not append a second observation. Two overlapping saves of different accounts are sequenced inside the host, and the later snapshot includes both. A same-row conflict returns `Conflict`. The client does not compute the snapshot. A schema mismatch refuses the edit and names which side to upgrade.

- [ ] **Step 3: Hosted desktop**

The desktop can open a directory, or connect with `Client` to the same host a phone uses. Hosted mode uses the Task 7 and Task 8 registers. It follows the same TLS, token, redirect, certificate, and schema-version rules. It does not open the directory and it does not keep a second writable copy.

- [ ] **Step 4: Phone UI**

The first screen asks for the endpoint URL and the token. The token is stored in the OS keychain. Reading it back requires the OS unlock prompt. No route shows the disconnected screen, no register, and no second writable copy.

The phone implements the same registers as the desktop, and the same read and edit operations, including needs-review, balance edit, confirm unchanged, the net-worth screen, and the other Task 8 registers. The grid scrolls sideways with the name frozen. A row opens the detail surface for notes and secrets. Backup asks the host to write the configured directory. The phone does not copy the volume, download it, or choose the path.

Lock uses the book idle timeout, default 5 minutes, and also runs when the app leaves the foreground. Either trigger masks the window, including the app-switcher image, clears revealed secrets, and drops the in-memory token and client. Resume requires the OS unlock prompt. A silent resume is not an unlock.

- [ ] **Step 5: Commit**

```bash
git add crates/caishen-remote apps/desktop apps/mobile
git commit -m "feat: add the phone client"
```

### Task 13: Performance bar

**Files:**
- Create: `crates/caishen-core/tests/perf.rs`
- Modify: `container/README.md` with the timings

**Interfaces:**
- Consumes: the desktop app, `caishen host`, and the phone client
- Produces: a written result next to the numbers in spec section 5. A miss is a failed task, not a waived number.

The encryption proof stays in `specs/proof/encryption.md`. This task does not repeat it.

Generate a book with 15 people, 200 accounts, 100,000 observations, 500 snapshots, 80 budget lines, and 200 MB of attachments. Do not read the attachment column during launch or while painting a register.

- [ ] **Step 1: Embedded timings on a ten-year-old laptop profile**

Unlock to an interactive register under 1 second. A balance edit updates the row, the footer, and today's snapshot under 100 ms. Scroll a 2,000-row register without reading attachment bytes.

- [ ] **Step 2: Phone timings on the same LAN**

First register interactive within 1 second of a healthy response. Balance round trip under 300 ms. The phone does not download attachment bytes.

- [ ] **Step 3: Commit the results**

```bash
git add crates/caishen-core/tests/perf.rs container/README.md
git commit -m "test: record the performance bar"
```

---

## Spec coverage

| Spec | Task |
|---|---|
| 1 Decisions, 5 Storage, encryption, platforms | 2, 3, 11, 12 |
| 5 Lock, passphrase, desktop keychain deferred | 1, 5, 7. Phone idle lock, background lock, and token in 12 |
| 5 Hosted book: `caishen host`, TLS, both secrets, token, idempotency, desktop hosted mode | 4, 11, 12 |
| 5 Performance | 13 |
| 5 Money | 1, 4 |
| 6 Interaction, staleness, closed records, custom columns | 4, 5, 7, 8, 12 |
| 7 Institutions and logins | 3, 10 |
| 8 Accounts, cards, utilization, payoff, points cell | 4, 8, 12 |
| 9 Property | 8 |
| 10 Net worth screen and import of history | 1, 4, 8, 10 |
| 11 Insurance, 12 Vehicles | 8 |
| 13 Budget, 14 Contributions, 15 Tax | 1, 8 |
| 16 Loyalty | 8 |
| 17 Identity, secrets, secret notes | 5, 8, 10 |
| 18 Agenda | 8 |
| 19 Backup, CSV, import | 9 desktop backup and CSV. 11 hosted backup. 12 phone backup request. 10 import |
| 20 Out of scope | Build order |
| 2 About, 22 license and shell | 6, 9 |

## Document check

```
grep -E '^## ' specs/PLAN.md
```

The check passes when the headings include "Decisions", "Repository", "Build order", "Tasks", and "Spec coverage".

## Next step

Task 1 is the first code. The repository is not a git repo yet. Execution starts with `git init` in this directory, then Task 1. Do not start Task 6 before `specs/proof/encryption.md` records a pass on Linux, macOS, and Windows. Do not start Task 7 before `specs/adr/0001-ui-shell.md` exists.
