use std::fs;
use std::path::Path;

use caishen_core::*;
use serde_json::{Map, Value};

fn open_migrated_book(dir: &Path, passphrase: &str, today: Date) -> Book {
    let mut book = Book::create(
        dir,
        &book_schema(),
        passphrase,
        passphrase,
        true,
        "UTC",
    )
    .expect("create book");
    book.migrate().expect("migrate");
    book.set_today_override(Some(today));
    book
}

fn add_adult(book: &mut Book, name: &str) -> PersonRecord {
    book.create_person(NewPerson {
        legal_name: format!("{name} Legal"),
        preferred_name: name.to_string(),
        kind: "adult".to_string(),
        color: Some("#2563eb".to_string()),
        relationship: None,
    })
    .expect("create person")
}

fn add_checking(book: &mut Book, owner_id: i64, name: &str, currency: &str) -> AccountRow {
    book.create_account(NewAccount {
        name: name.to_string(),
        kind: "checking".to_string(),
        subtype: None,
        primary_owner_id: owner_id,
        additional_owner_ids: vec![],
        currency: currency.to_string(),
        bucket: None,
        credit_limit: None,
        annual_fee: None,
        due_day: None,
        statement_close_day: None,
        login_url: None,
        login_username: None,
        notes: None,
        secret_note: None,
        last4: None,
        business: Some(false),
    })
    .expect("create checking")
}

#[test]
fn audit_v17_record_filter_bounds_and_migration_upgrade() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-wave-a-audit");

    // Start from v1 proof book and migrate all the way to v17.
    let mut legacy = Book::create(
        &dir,
        &proof_schema(),
        "audit-pass-1234",
        "audit-pass-1234",
        true,
        "UTC",
    )
    .unwrap();
    legacy.insert_proof_note("v1-note").unwrap();
    legacy.close().unwrap();

    let mut book = Book::open(&dir, "audit-pass-1234").unwrap();
    book.migrate().unwrap();
    assert_eq!(SCHEMA_VERSION, 20);
    assert_eq!(
        book.applied_migration_versions().unwrap(),
        (1..=SCHEMA_VERSION).collect::<Vec<_>>()
    );
    assert!(!book.register_names().unwrap().iter().any(|r| r == "audit_log"));

    // Invalid action and blank summary must be rejected.
    assert_eq!(
        book.record_audit_event(NewAuditEvent {
            actor_token_id: Some("local-stdio".into()),
            mcp_session_id: None,
            tool_name: "save_balance".into(),
            entity_table: "account".into(),
            record_id: Some("1".into()),
            action: "bogus".into(),
            summary: "updated balance".into(),
        })
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );
    assert_eq!(
        book.record_audit_event(NewAuditEvent {
            actor_token_id: None,
            mcp_session_id: None,
            tool_name: "save_balance".into(),
            entity_table: "account".into(),
            record_id: None,
            action: "update".into(),
            summary: "   \n\t ".into(),
        })
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );

    let e1 = book
        .record_audit_event(NewAuditEvent {
            actor_token_id: Some("local-stdio".into()),
            mcp_session_id: Some("sess-1".into()),
            tool_name: "create_account".into(),
            entity_table: "account".into(),
            record_id: Some("10".into()),
            action: "create".into(),
            summary: "created checking account\n#10".into(),
        })
        .unwrap();
    assert_eq!(e1.summary, "created checking account #10");
    assert!(e1.recorded_at.ends_with('Z'));

    let e2 = book
        .record_audit_event(NewAuditEvent {
            actor_token_id: Some("oauth:client-a".into()),
            mcp_session_id: Some("sess-2".into()),
            tool_name: "reveal_secret".into(),
            entity_table: "login".into(),
            record_id: Some("qa-verify-record".into()),
            action: "reveal_secret".into(),
            summary: "revealed login password field metadata only".into(),
        })
        .unwrap();

    // Newest first ordering.
    let all = book.list_audit_log(AuditLogFilter::default()).unwrap();
    assert_eq!(all.len(), 2);
    assert_eq!(all[0].id, e2.id);
    assert_eq!(all[1].id, e1.id);

    // Filter by entity_table, action, actor_token_id, since/until, and limit.
    let filtered = book
        .list_audit_log(AuditLogFilter {
            entity_table: Some("login".into()),
            action: Some("reveal_secret".into()),
            actor_token_id: Some("oauth:client-a".into()),
            tool_name: Some(" reveal_secret ".into()),
            record_id: Some(" qa-verify-record ".into()),
            mcp_session_id: Some(" sess-2 ".into()),
            since: Some(e2.recorded_at.clone()),
            until: Some(e2.recorded_at.clone()),
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(filtered.len(), 1);
    assert_eq!(filtered[0].id, e2.id);

    // Whole-second RFC 3339 bound without fractional seconds (ASCII '.' < 'Z' regression):
    // `e2.recorded_at` has `.ffffffZ`; `since` at the floored whole second MUST include `e2`,
    // and whenever microseconds > 0, `until` at the floored whole second MUST exclude `e2`.
    let floor_sec = format!("{}Z", &e2.recorded_at[..19]);
    let since_floor = book
        .list_audit_log(AuditLogFilter {
            since: Some(floor_sec.clone()),
            ..Default::default()
        })
        .unwrap();
    assert!(
        since_floor.iter().any(|entry| entry.id == e2.id),
        "since={floor_sec} must include microsecond timestamp {}",
        e2.recorded_at
    );
    if &e2.recorded_at[20..26] != "000000" {
        let until_floor = book
            .list_audit_log(AuditLogFilter {
                until: Some(floor_sec.clone()),
                ..Default::default()
            })
            .unwrap();
        assert!(
            !until_floor.iter().any(|entry| entry.id == e2.id),
            "until={floor_sec} must exclude later microsecond timestamp {}",
            e2.recorded_at
        );
    }

    // Offset RFC 3339 timestamps (+00:00) and date-only YYYY-MM-DD bounds compare by UTC instant.
    let e2_plus_zero = e2.recorded_at.replacen('Z', "+00:00", 1);
    let offset_exact = book
        .list_audit_log(AuditLogFilter {
            since: Some(e2_plus_zero.clone()),
            until: Some(e2_plus_zero),
            ..Default::default()
        })
        .unwrap();
    assert!(offset_exact.iter().any(|entry| entry.id == e2.id));

    let same_utc_date = e2.recorded_at[..10].to_string();
    let by_date = book
        .list_audit_log(AuditLogFilter {
            since: Some(same_utc_date.clone()),
            until: Some(same_utc_date),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(by_date.len(), 2);

    // Malformed since/until bounds must be rejected with Validation.
    assert_eq!(
        book.list_audit_log(AuditLogFilter {
            since: Some("not-a-timestamp".into()),
            ..Default::default()
        })
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );
    assert_eq!(
        book.list_audit_log(AuditLogFilter {
            until: Some("2026-02-30".into()),
            ..Default::default()
        })
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );

    let capped = book
        .list_audit_log(AuditLogFilter {
            limit: Some(1),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(capped.len(), 1);
    assert_eq!(capped[0].id, e2.id);

    assert!(book
        .list_audit_log(AuditLogFilter {
            limit: Some(0),
            ..Default::default()
        })
        .unwrap()
        .is_empty());

    let legacy: AuditLogFilter = serde_json::from_str(r#"{"action":"create"}"#).unwrap();
    assert_eq!(book.list_audit_log(legacy).unwrap(), vec![e1.clone()]);
    book.record_audit_event(NewAuditEvent {
        actor_token_id: None, mcp_session_id: None, tool_name: "qa-verify-event".into(),
        entity_table: "account".into(), record_id: None, action: "create".into(), summary: "qa-verify-summary".into(),
    }).unwrap();
    for filter in [
        AuditLogFilter { tool_name: Some(e2.tool_name.clone()), ..Default::default() },
        AuditLogFilter { record_id: e2.record_id.clone(), ..Default::default() },
        AuditLogFilter { mcp_session_id: e2.mcp_session_id.clone(), ..Default::default() },
    ] {
        assert_eq!(book.list_audit_log(filter).unwrap(), vec![e2.clone()]);
    }
    assert_eq!(book.list_audit_log(AuditLogFilter {
        tool_name: Some("  ".into()), record_id: Some(" ".into()), mcp_session_id: Some(" ".into()),
        ..Default::default()
    }).unwrap().len(), 3);
    assert!(book.list_audit_log(AuditLogFilter {
        since: Some("2026-02-01".into()), until: Some("2026-01-31".into()), ..Default::default()
    }).unwrap().is_empty());

    book.close().unwrap();
}

#[test]
fn people_crud_secrets_archive_and_fk_restrict() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-wave-a-people");
    let today = Date::from_ymd(2026, 6, 1);
    let mut book = open_migrated_book(&dir, "people-pass-1234", today);

    let p = add_adult(&mut book, "Alice");
    let initial = book.get_person(p.id).unwrap();
    assert_eq!(initial.legal_name, "Alice Legal");
    assert!(!initial.has_dob);
    assert!(!initial.has_tax_id);
    assert!(!initial.archived);

    // Partial patch setting secrets + contact fields.
    let updated = book
        .update_person(
            p.id,
            UpdatePerson {
                preferred_name: Some("Ali".into()),
                relationship: Patch::Set("self".into()),
                dob: Patch::Set(Date::from_ymd(1990, 3, 15)),
                phone: Patch::Set("+1-555-0100".into()),
                email: Patch::Set("ali@example.com".into()),
                address: Patch::Set("123 Main St".into()),
                tax_id: Patch::Set("123-45-6789".into()),
                tax_id_kind: Patch::Set("ssn".into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(updated.preferred_name, "Ali");
    assert_eq!(updated.legal_name, "Alice Legal"); // untouched via None
    assert!(updated.has_dob);
    assert!(updated.has_tax_id);
    assert_eq!(updated.tax_id_kind.as_deref(), Some("ssn"));
    assert_eq!(updated.email.as_deref(), Some("ali@example.com"));

    // Verify secrets via reveal_secret only.
    assert_eq!(
        book.reveal_secret("person", p.id, "dob").unwrap().as_deref(),
        Some("1990-03-15")
    );
    assert_eq!(
        book.reveal_secret("person", p.id, "tax_id").unwrap().as_deref(),
        Some("123-45-6789")
    );

    // Verify JSON merge-patch deserialization distinguishes omitted (Keep) vs null (Clear) vs value (Set).
    let json_patch: UpdatePerson =
        serde_json::from_str(r#"{"email": null, "phone": "+1-555-0199"}"#).unwrap();
    let patched = book.update_person(p.id, json_patch).unwrap();
    assert_eq!(patched.email, None);
    assert_eq!(patched.phone.as_deref(), Some("+1-555-0199"));
    assert!(patched.has_dob); // kept!
    assert!(patched.has_tax_id); // kept!

    // Archive and unarchive.
    assert!(book.archive_person(p.id).unwrap().archived);
    assert!(!book.unarchive_person(p.id).unwrap().archived);

    // Newly created unused adult person (with auto-seeded contribution limits) can be deleted.
    let unused = add_adult(&mut book, "UnusedPerson");
    book.delete_person(unused.id).unwrap();
    assert!(book.get_person(unused.id).is_err());

    // Referenced person is protected by FK restrict -> BookError::PersonInUse.
    let _acc = add_checking(&mut book, p.id, "Main Checking", "USD");
    assert_eq!(book.delete_person(p.id).err(), Some(BookError::PersonInUse));

    book.close().unwrap();
}

#[test]
fn accounts_crud_owners_secret_note_lifecycle_and_delete() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-wave-a-accounts");
    let today = Date::from_ymd(2026, 6, 10);
    let mut book = open_migrated_book(&dir, "accounts-pass-1234", today);

    let p1 = add_adult(&mut book, "Alice");
    let p2 = add_adult(&mut book, "Bob");
    let inst = book
        .upsert_institution(UpsertInstitution {
            id: None,
            name: "Acme Bank".into(),
        })
        .unwrap();
    let login = book
        .upsert_login(UpsertLogin {
            id: None,
            institution_id: inst.id,
            person_id: p1.id,
            username: "alice.acme".into(),
            password: Patch::Set("super-secret-pw".into()),
            url: Patch::Set("https://acme.example.com".into()),
            last4: Patch::Keep,
        })
        .unwrap();

    let checking = add_checking(&mut book, p1.id, "PayFrom Checking", "USD");
    let card = book
        .create_account(NewAccount {
            name: "Rewards Card".into(),
            kind: "credit_card".into(),
            subtype: None,
            primary_owner_id: p1.id,
            additional_owner_ids: vec![],
            currency: "USD".into(),
            bucket: None,
            credit_limit: Some(500_000),
            annual_fee: Some(9_500),
            due_day: Some(15),
            statement_close_day: Some(20),
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: Some("4242".into()),
            business: Some(false),
        })
        .unwrap();

    // Update account fields + weighted joint owners (3:1 split).
    let updated = book
        .update_account(
            card.id,
            UpdateAccount {
                expected_version: card.version,
                name: Some("Rewards Card Pro".into()),
                institution_id: Patch::Set(inst.id),
                login_id: Patch::Set(login.id),
                credit_limit: Patch::Set(1_000_000),
                pending_amount: Patch::Set(12_500),
                annual_fee: Patch::Set(25_000),
                due_day: Patch::Set(18),
                statement_close_day: Patch::Set(22),
                autopay_kind: Patch::Set("statement".into()),
                pay_from_account_id: Patch::Set(checking.id),
                counts_toward_net_worth: Some(false), // forced true for credit_card!
                bucket: Some(Bucket::Cash),           // forced Liability for credit_card!
                owners: Some(vec![
                    AccountOwnerInput {
                        person_id: p1.id,
                        share_weight: 3,
                    },
                    AccountOwnerInput {
                        person_id: p2.id,
                        share_weight: 1,
                    },
                ]),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(updated.name, "Rewards Card Pro");
    assert_eq!(updated.version, 2);
    assert_eq!(updated.bucket, Bucket::Liability);
    assert!(updated.counts_toward_net_worth);
    assert_eq!(updated.credit_limit, Some(1_000_000));
    assert_eq!(updated.pending_amount, Some(12_500));
    assert_eq!(updated.login_id, Some(login.id));
    assert!(updated.has_login_password);
    assert_eq!(updated.owners.len(), 2);
    assert_eq!(updated.owners[0].share_weight, 3);
    assert_eq!(updated.owners[1].share_weight, 1);

    // Stale version fails with Conflict.
    assert_eq!(
        book.update_account(
            card.id,
            UpdateAccount {
                expected_version: 1,
                name: Some("Stale".into()),
                ..Default::default()
            },
        )
        .err(),
        Some(BookError::Conflict)
    );

    // Verify weighted split in footer (40000 cents -> 30000 for p1, 10000 for p2).
    let outcome = book
        .save_balance(SaveBalance {
            account_id: card.id,
            expected_version: updated.version,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(40_000),
                as_of: today,
            },
        })
        .unwrap();
    let v_after_bal = match outcome {
        SaveOutcome::Applied(obs) => obs.version,
        other => panic!("expected Applied, got {other:?}"),
    };
    let p1_footer = book
        .footer(RegisterFilter {
            person_id: Some(p1.id),
            kinds: Some(vec!["credit_card".into()]),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(p1_footer.person_share_minor, Some(30_000));

    // Set, reveal, update, and clear secret_note post-creation.
    let with_secret = book
        .set_account_secret_note(card.id, Some("retention offer 30k pts".into()), v_after_bal)
        .unwrap();
    assert!(with_secret.has_secret_note);
    assert_eq!(
        book.reveal_secret("account", card.id, "secret_note")
            .unwrap()
            .as_deref(),
        Some("retention offer 30k pts")
    );
    let cleared_secret = book
        .set_account_secret_note(card.id, None, with_secret.version)
        .unwrap();
    assert!(!cleared_secret.has_secret_note);
    assert_eq!(
        book.reveal_secret("account", card.id, "secret_note").unwrap(),
        None
    );

    // Close and reopen lifecycle.
    assert_eq!(
        book.close_account(card.id, Date::from_ymd(2020, 1, 1), cleared_secret.version)
            .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );
    let closed = book
        .close_account(card.id, today, cleared_secret.version)
        .unwrap();
    assert_eq!(closed.closed_on, Some(today));
    let reopened = book.reopen_account(card.id, closed.version).unwrap();
    assert_eq!(reopened.closed_on, None);

    // Deleting `checking` must be restricted while `card.pay_from_account_id == checking.id`.
    assert_eq!(
        book.delete_account(checking.id, checking.version).err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Restrict))
    );

    // Deleting `card` cascades its observations/owners cleanly and then allows deleting `checking`.
    book.delete_account(card.id, reopened.version).unwrap();
    assert!(book.get_account_row(card.id, today).is_err());
    book.delete_account(checking.id, checking.version).unwrap();

    book.close().unwrap();
}

#[test]
fn institutions_logins_and_secrets_redacted_and_shared() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-wave-a-logins");
    let today = Date::from_ymd(2026, 6, 1);
    let mut book = open_migrated_book(&dir, "logins-pass-1234", today);

    let p = add_adult(&mut book, "Alice");
    let inst1 = book
        .upsert_institution(UpsertInstitution {
            id: None,
            name: "Vanguard".into(),
        })
        .unwrap();
    // Case-insensitive dedup on upsert with id: None.
    let inst1_dup = book
        .upsert_institution(UpsertInstitution {
            id: None,
            name: "vanguard".into(),
        })
        .unwrap();
    assert_eq!(inst1.id, inst1_dup.id);
    // Rename via id: Some.
    let inst_renamed = book
        .upsert_institution(UpsertInstitution {
            id: Some(inst1.id),
            name: "Vanguard Group".into(),
        })
        .unwrap();
    assert_eq!(inst_renamed.name, "Vanguard Group");
    assert_eq!(book.list_institutions().unwrap().len(), 1);

    let login = book
        .upsert_login(UpsertLogin {
            id: None,
            institution_id: inst1.id,
            person_id: p.id,
            username: "alice_v".into(),
            password: Patch::Set("hunter2-secret".into()),
            url: Patch::Set("https://investor.vanguard.com".into()),
            last4: Patch::Set("9999".into()),
        })
        .unwrap();
    assert!(login.has_password);
    let json_login = serde_json::to_string(&login).unwrap();
    assert!(!json_login.contains("hunter2-secret"));
    assert_eq!(
        book.reveal_secret("login", login.id, "password")
            .unwrap()
            .as_deref(),
        Some("hunter2-secret")
    );

    // Keep password on update, then clear password.
    let kept = book
        .upsert_login(UpsertLogin {
            id: Some(login.id),
            institution_id: inst1.id,
            person_id: p.id,
            username: "alice_v2".into(),
            password: Patch::Keep,
            url: Patch::Keep,
            last4: Patch::Keep,
        })
        .unwrap();
    assert!(kept.has_password);
    assert_eq!(
        book.reveal_secret("login", login.id, "password")
            .unwrap()
            .as_deref(),
        Some("hunter2-secret")
    );

    let cleared = book
        .upsert_login(UpsertLogin {
            id: Some(login.id),
            institution_id: inst1.id,
            person_id: p.id,
            username: "alice_v2".into(),
            password: Patch::Clear,
            url: Patch::Keep,
            last4: Patch::Keep,
        })
        .unwrap();
    assert!(!cleared.has_password);
    assert_eq!(book.reveal_secret("login", login.id, "password").unwrap(), None);

    // Login secrets (PINs / security Q&A) - redacted listing, plaintext only via reveal_secret.
    let sec = book
        .set_login_secret(UpsertLoginSecret {
            id: None,
            login_id: login.id,
            label: "Voice PIN".into(),
            secret: Some("8421".into()),
        })
        .unwrap();
    assert!(sec.has_secret);
    assert_eq!(book.list_login_secrets(login.id).unwrap().len(), 1);
    assert_eq!(
        book.reveal_secret("login_secret", sec.id, "secret")
            .unwrap()
            .as_deref(),
        Some("8421")
    );
    let sec_renamed = book
        .set_login_secret(UpsertLoginSecret {
            id: Some(sec.id),
            login_id: login.id,
            label: "Phone PIN".into(),
            secret: None, // keeps existing secret
        })
        .unwrap();
    assert_eq!(sec_renamed.label, "Phone PIN");
    assert_eq!(
        book.reveal_secret("login_secret", sec.id, "secret")
            .unwrap()
            .as_deref(),
        Some("8421")
    );
    assert_eq!(book.get_login(login.id).unwrap().secret_count, 1);

    // Share one login across two accounts.
    let acc1 = add_checking(&mut book, p.id, "Acct 1", "USD");
    let acc2 = add_checking(&mut book, p.id, "Acct 2", "USD");
    let acc1 = book
        .update_account(
            acc1.id,
            UpdateAccount {
                expected_version: acc1.version,
                login_id: Patch::Set(login.id),
                ..Default::default()
            },
        )
        .unwrap();
    let acc2 = book
        .update_account(
            acc2.id,
            UpdateAccount {
                expected_version: acc2.version,
                login_id: Patch::Set(login.id),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(acc1.login_id, Some(login.id));
    assert_eq!(acc2.login_id, Some(login.id));

    // Restrict delete while referenced.
    assert_eq!(
        book.delete_login(login.id).err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Restrict))
    );
    assert_eq!(
        book.delete_institution(inst1.id).err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Restrict))
    );

    // Unlink and delete cleanly.
    book.update_account(
        acc1.id,
        UpdateAccount {
            expected_version: acc1.version,
            login_id: Patch::Clear,
            ..Default::default()
        },
    )
    .unwrap();
    book.update_account(
        acc2.id,
        UpdateAccount {
            expected_version: acc2.version,
            login_id: Patch::Clear,
            ..Default::default()
        },
    )
    .unwrap();
    book.delete_login(login.id).unwrap();
    book.delete_institution(inst1.id).unwrap();
    assert!(book.list_logins().unwrap().is_empty());
    assert!(book.list_institutions().unwrap().is_empty());

    book.close().unwrap();
}

#[test]
fn observation_valuation_and_odometer_histories() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-wave-a-histories");
    let d1 = Date::from_ymd(2026, 1, 15);
    let d2 = Date::from_ymd(2026, 2, 15);
    let mut book = open_migrated_book(&dir, "hist-pass-1234", d2);

    let p = add_adult(&mut book, "Alice");
    let acc = add_checking(&mut book, p.id, "Checking", "USD");

    let o1 = match book
        .save_balance(SaveBalance {
            account_id: acc.id,
            expected_version: acc.version,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(10_000),
                as_of: d1,
            },
        })
        .unwrap()
    {
        SaveOutcome::Applied(obs) => obs,
        _ => panic!("expected Applied"),
    };
    let _o2 = match book
        .save_balance(SaveBalance {
            account_id: acc.id,
            expected_version: o1.version,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Correct {
                amount: Some(12_500),
                as_of: d1,
                correction_of: o1.id,
            },
        })
        .unwrap()
    {
        SaveOutcome::Applied(obs) => obs,
        _ => panic!("expected Applied"),
    };

    let bal_hist = book.list_balance_observations(acc.id, None).unwrap();
    assert_eq!(bal_hist.len(), 2);
    assert_eq!(bal_hist[0].amount_minor, Some(12_500));
    assert_eq!(bal_hist[0].correction_of, Some(o1.id));
    assert_eq!(bal_hist[0].currency_code, "USD");
    assert_eq!(bal_hist[1].id, o1.id);
    assert_eq!(book.list_balance_observations(acc.id, Some(1)).unwrap().len(), 1);

    // Property value history.
    let prop = book
        .create_property(NewProperty {
            nickname: "Home".into(),
            kind: "primary_residence".into(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: p.id,
            additional_owner_ids: vec![],
            acquired_on: None,
            closed_on: None,
            value_basis: None,
            hoa_amount: None,
            hoa_cadence: None,
            property_tax_amount: None,
            property_tax_cadence: None,
            linked_loan_id: None,
            linked_policy_id: None,
            bucket: None,
            counts_toward_net_worth: None,
            business: None,
            notes: None,
        })
        .unwrap();
    let prop = book
        .save_property_value(PropertyValueEdit {
            property_id: prop.id,
            expected_version: prop.version,
            amount: Some(50_000_000),
            as_of: d1,
        })
        .unwrap();
    let _prop = book
        .save_property_value(PropertyValueEdit {
            property_id: prop.id,
            expected_version: prop.version,
            amount: Some(52_000_000),
            as_of: d2,
        })
        .unwrap();
    let prop_vals = book.list_property_values(prop.id, None).unwrap();
    assert_eq!(prop_vals.len(), 2);
    assert_eq!(prop_vals[0].amount_minor, Some(52_000_000));
    assert_eq!(prop_vals[1].amount_minor, Some(50_000_000));

    // Policy cash value history.
    let pol = book
        .create_policy(NewPolicy {
            policy_type: "life".into(),
            carrier_name: "MetLife".into(),
            policy_number: None,
            last4: None,
            primary_owner_id: p.id,
            additional_owner_ids: vec![],
            term_start: None,
            term_end: None,
            renewal_date: None,
            premium_amount: None,
            premium_cadence: None,
            next_premium_on: None,
            autopay: false,
            pay_from_account_id: None,
            agent_name: None,
            agent_email: None,
            agent_phone: None,
            agent_company: None,
            login_url: None,
            login_username: None,
            linked_property_id: None,
            linked_vehicle_ids: vec![],
            death_benefit: Some(100_000_000),
            cash_value_bucket: None,
            cash_value_counts_toward_net_worth: Some(true),
            no_autopay_warning: false,
            business: None,
            notes: None,
        })
        .unwrap();
    let pol = book
        .save_policy_cash_value(PolicyCashValueEdit {
            policy_id: pol.id,
            expected_version: pol.version,
            amount: Some(1_000_000),
            as_of: d1,
        })
        .unwrap();
    let _pol = book
        .save_policy_cash_value(PolicyCashValueEdit {
            policy_id: pol.id,
            expected_version: pol.version,
            amount: Some(1_150_000),
            as_of: d2,
        })
        .unwrap();
    let pol_vals = book.list_policy_cash_values(pol.id, None).unwrap();
    assert_eq!(pol_vals.len(), 2);
    assert_eq!(pol_vals[0].amount_minor, Some(1_150_000));

    // Vehicle odometer & value history.
    let veh = book
        .create_vehicle(NewVehicle {
            nickname: "Civic".into(),
            year: Some(2023),
            make: Some("Honda".into()),
            model: Some("Civic".into()),
            vin: None,
            vin_last: None,
            plate: None,
            plate_region: None,
            owner_person_id: p.id,
            bucket: None,
            counts_toward_net_worth: Some(true),
            business: None,
            notes: None,
        })
        .unwrap();
    book.add_vehicle_odometer(VehicleOdometerInput {
        vehicle_id: veh.id,
        miles: 12_000,
        as_of: d1,
    })
    .unwrap();
    book.add_vehicle_odometer(VehicleOdometerInput {
        vehicle_id: veh.id,
        miles: 15_500,
        as_of: d2,
    })
    .unwrap();
    let odoms = book.list_vehicle_odometers(veh.id, None).unwrap();
    assert_eq!(odoms.len(), 2);
    assert_eq!(odoms[0].miles, 15_500);

    let veh = book
        .save_vehicle_value(VehicleValueEdit {
            vehicle_id: veh.id,
            expected_version: veh.version,
            amount: Some(2_400_000),
            as_of: d1,
        })
        .unwrap();
    let _veh = book
        .save_vehicle_value(VehicleValueEdit {
            vehicle_id: veh.id,
            expected_version: veh.version,
            amount: Some(2_300_000),
            as_of: d2,
        })
        .unwrap();
    let veh_vals = book.list_vehicle_values(veh.id, None).unwrap();
    assert_eq!(veh_vals.len(), 2);
    assert_eq!(veh_vals[0].amount_minor, Some(2_300_000));

    // Loyalty observations history.
    let loy = book
        .create_loyalty_program(NewLoyaltyProgram {
            name: "Chase UR".into(),
            kind: "card_program".into(),
            unit: "points".into(),
            primary_owner_id: p.id,
            additional_owner_ids: vec![],
            linked_account_ids: vec![],
            expiration_policy: None,
            next_expiration_on: None,
            next_expiration_amount: None,
            login_url: None,
            login_username: None,
            notes: None,
        })
        .unwrap();
    let loy = book
        .save_loyalty_balance(LoyaltyBalanceEdit {
            program_id: loy.id,
            expected_version: loy.version,
            balance: Some(50_000),
            as_of: d1,
        })
        .unwrap();
    let _loy = book
        .save_loyalty_balance(LoyaltyBalanceEdit {
            program_id: loy.id,
            expected_version: loy.version,
            balance: Some(65_000),
            as_of: d2,
        })
        .unwrap();
    let loy_obs = book.list_loyalty_observations(loy.id, None).unwrap();
    assert_eq!(loy_obs.len(), 2);
    assert_eq!(loy_obs[0].balance, Some(65_000));

    book.close().unwrap();
}

#[test]
fn book_settings_and_smaller_domain_crud_gaps() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-wave-a-settings-crud");
    let today = Date::from_ymd(2026, 6, 15);
    let mut book = open_migrated_book(&dir, "settings-pass-1234", today);

    // Register EUR and update book_settings.
    book.upsert_currency("EUR", 2).unwrap();
    book.upsert_currency("JPY", 0).unwrap();

    // Validation rejections.
    assert_eq!(
        book.update_book_settings(UpdateBookSettings {
            reporting_currency: Some("ZZZ".into()),
            ..Default::default()
        })
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::ForeignKey))
    );
    assert_eq!(
        book.update_book_settings(UpdateBookSettings {
            time_zone: Some("Mars/Olympus".into()),
            ..Default::default()
        })
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );
    assert_eq!(
        book.update_book_settings(UpdateBookSettings {
            fresh_days: Some(30),
            aging_days: Some(30),
            ..Default::default()
        })
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );
    assert_eq!(
        book.update_book_settings(UpdateBookSettings {
            idle_minutes: Some(-1),
            ..Default::default()
        })
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );
    assert_eq!(
        book.update_book_settings(UpdateBookSettings {
            idle_minutes: Some(1441),
            ..Default::default()
        })
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );

    // `idle_minutes = 0` disables idle auto-lock ("never"), preserves across partial updates
    // and book close/reopen without coercing back to default `5`.
    let never_lock = book
        .update_book_settings(UpdateBookSettings {
            idle_minutes: Some(0),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(never_lock.idle_minutes, 0);
    assert_eq!(book.settings().unwrap().idle_minutes, 0);
    let partial_keep_zero = book
        .update_book_settings(UpdateBookSettings {
            fresh_days: Some(10),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(partial_keep_zero.idle_minutes, 0);
    book.close().unwrap();
    let mut book = Book::open(&dir, "settings-pass-1234").unwrap();
    book.set_today_override(Some(today));
    assert_eq!(book.settings().unwrap().idle_minutes, 0);

    let s = book
        .update_book_settings(UpdateBookSettings {
            reporting_currency: Some("EUR".into()),
            time_zone: Some("America/Chicago".into()),
            fresh_days: Some(7),
            aging_days: Some(21),
            idle_minutes: Some(15),
            include_entities: Some(false),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(s.reporting_currency, "EUR");
    assert_eq!(s.time_zone, "America/Chicago");
    assert_eq!(book.time_zone(), "America/Chicago");
    assert_eq!(s.fresh_days, 7);
    assert_eq!(s.aging_days, 21);
    assert_eq!(s.idle_minutes, 15);
    assert!(!s.include_entities);

    // delete_currency: reporting_currency EUR is restricted; unused JPY deletes cleanly.
    assert_eq!(
        book.delete_currency("EUR").err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Restrict))
    );
    book.delete_currency("JPY").unwrap();
    assert!(book.currency_scale("JPY").is_err());

    // update_account_subtype & delete_account_subtype.
    let sub = book
        .add_account_subtype("retirement", "solo_401k", "Solo 401(k)")
        .unwrap();
    let sub_renamed = book
        .update_account_subtype(sub.id, "Solo 401(k) Plan")
        .unwrap();
    assert_eq!(sub_renamed.label, "Solo 401(k) Plan");
    book.delete_account_subtype(sub.id).unwrap();
    // Seeded subtype cannot be deleted.
    let seeded = book
        .list_account_subtypes(Some("retirement"))
        .unwrap()
        .into_iter()
        .find(|r| r.seeded)
        .unwrap();
    assert_eq!(
        book.delete_account_subtype(seeded.id).err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Restrict))
    );

    let p = add_adult(&mut book, "Alice");

    // delete_property: conflict on stale version, restrict when linked, delete when unlinked.
    let prop = book
        .create_property(NewProperty {
            nickname: "Condo".into(),
            kind: "rental".into(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: p.id,
            additional_owner_ids: vec![],
            acquired_on: None,
            closed_on: None,
            value_basis: None,
            hoa_amount: None,
            hoa_cadence: None,
            property_tax_amount: None,
            property_tax_cadence: None,
            linked_loan_id: None,
            linked_policy_id: None,
            bucket: None,
            counts_toward_net_worth: None,
            business: None,
            notes: None,
        })
        .unwrap();
    let svc = book
        .create_service(NewService {
            name: "Water".into(),
            provider_name: "City Water".into(),
            account_number: None,
            last4: None,
            login_url: None,
            login_username: None,
            service_address: None,
            property_id: Some(prop.id),
            started_on: None,
            rate_text: None,
            rate_detail: None,
            rate_numeric_bps: None,
            rate_lock_ends_on: None,
            autopay: false,
            pay_from_account_id: None,
            autopay_day: None,
            prepaid_through: None,
            url: None,
            notes: None,
        })
        .unwrap();
    assert_eq!(
        book.delete_property(prop.id, prop.version + 99).err(),
        Some(BookError::Conflict)
    );
    assert_eq!(
        book.delete_property(prop.id, prop.version).err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Restrict))
    );
    book.delete_service(svc.id).unwrap();
    book.delete_property(prop.id, prop.version).unwrap();
    assert!(book.list_properties(None, true, Some(true)).unwrap().0.is_empty());

    // update_tax_year.
    let ty = book
        .create_tax_year(NewTaxYear {
            year: 2026,
            person_id: None,
            label: Some("2026 Draft".into()),
            seed_us_quarterly: false,
            notes: Some("initial".into()),
        })
        .unwrap();
    let ty_upd = book
        .update_tax_year(UpdateTaxYear {
            id: ty.id,
            expected_version: ty.version,
            year: 2026,
            person_id: Some(p.id),
            label: Some("2026 Alice".into()),
            notes: Some("finalized".into()),
        })
        .unwrap();
    assert_eq!(ty_upd.version, 2);
    assert_eq!(ty_upd.person_id, Some(p.id));
    assert_eq!(ty_upd.label.as_deref(), Some("2026 Alice"));
    assert_eq!(
        book.update_tax_year(UpdateTaxYear {
            id: ty.id,
            expected_version: 1,
            year: 2026,
            person_id: None,
            label: None,
            notes: None,
        })
        .err(),
        Some(BookError::Conflict)
    );

    // delete_loyalty_activity.
    let loy = book
        .create_loyalty_program(NewLoyaltyProgram {
            name: "Delta".into(),
            kind: "airline".into(),
            unit: "miles".into(),
            primary_owner_id: p.id,
            additional_owner_ids: vec![],
            linked_account_ids: vec![],
            expiration_policy: None,
            next_expiration_on: None,
            next_expiration_amount: None,
            login_url: None,
            login_username: None,
            notes: None,
        })
        .unwrap();
    let _ = book
        .record_loyalty_activity(LoyaltyActivityInput {
            program_id: loy.id,
            expected_version: loy.version,
            activity_on: today,
            kind: "earn".into(),
            delta_points: 5_000,
            notes: Some("flight".into()),
        })
        .unwrap();
    let acts = book.list_loyalty_activities(Some(loy.id)).unwrap();
    assert_eq!(acts.len(), 1);
    book.delete_loyalty_activity(acts[0].id).unwrap();
    assert!(book.list_loyalty_activities(Some(loy.id)).unwrap().is_empty());

    // update_attachment_meta without reading attachment blob.
    let acc = add_checking(&mut book, p.id, "Docs Checking", "EUR");
    let att = book
        .add_attachment(NewAttachment {
            record_table: "account".into(),
            record_id: acc.id,
            filename: "stmt.pdf".into(),
            mime_type: "application/pdf".into(),
            bytes: b"%PDF-1.7 test".to_vec(),
            notes: Some("old note".into()),
        })
        .unwrap();
    book.reset_attachment_blob_read_count();
    let att_upd = book
        .update_attachment_meta(
            att.id,
            Some("statement-2026-06.pdf".into()),
            Patch::Set("verified statement".into()),
        )
        .unwrap();
    assert_eq!(att_upd.filename, "statement-2026-06.pdf");
    assert_eq!(att_upd.notes.as_deref(), Some("verified statement"));
    assert_eq!(att_upd.version, 2);
    assert_eq!(book.attachment_blob_read_count(), 0);
    let att_cleared = book
        .update_attachment_meta(att.id, None, Patch::Clear)
        .unwrap();
    assert_eq!(att_cleared.filename, "statement-2026-06.pdf");
    assert_eq!(att_cleared.notes, None);

    book.close().unwrap();
}

#[test]
fn register_filter_custom_columns_filter_and_sort() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-wave-a-custom-filter");
    let today = Date::from_ymd(2026, 6, 15);
    let mut book = open_migrated_book(&dir, "custom-pass-1234", today);

    let p = add_adult(&mut book, "Alice");
    let a1 = add_checking(&mut book, p.id, "Alpha Bank", "USD");
    let a2 = add_checking(&mut book, p.id, "Beta Bank", "USD");
    let a3 = add_checking(&mut book, p.id, "Gamma Bank", "USD");

    let tag_def = book
        .create_custom_column_def(NewCustomColumnDef {
            register: "account".into(),
            name: "Tier".into(),
            col_type: "text".into(),
            sort_order: 0,
        })
        .unwrap();
    let bonus_def = book
        .create_custom_column_def(NewCustomColumnDef {
            register: "account".into(),
            name: "Bonus Target".into(),
            col_type: "money".into(),
            sort_order: 1,
        })
        .unwrap();
    let active_def = book
        .create_custom_column_def(NewCustomColumnDef {
            register: "account".into(),
            name: "Auto Sweep".into(),
            col_type: "boolean".into(),
            sort_order: 2,
        })
        .unwrap();

    book.set_custom_column_value(SetCustomColumnValue {
        column_def_id: tag_def.id,
        record_id: a1.id,
        value_text: Some("Platinum Private".into()),
    })
    .unwrap();
    book.set_custom_column_value(SetCustomColumnValue {
        column_def_id: tag_def.id,
        record_id: a2.id,
        value_text: Some("Gold".into()),
    })
    .unwrap();

    book.set_custom_column_value(SetCustomColumnValue {
        column_def_id: bonus_def.id,
        record_id: a1.id,
        value_text: Some("50000".into()),
    })
    .unwrap();
    book.set_custom_column_value(SetCustomColumnValue {
        column_def_id: bonus_def.id,
        record_id: a2.id,
        value_text: Some("10000".into()),
    })
    .unwrap();
    book.set_custom_column_value(SetCustomColumnValue {
        column_def_id: bonus_def.id,
        record_id: a3.id,
        value_text: Some("100000".into()),
    })
    .unwrap();

    book.set_custom_column_value(SetCustomColumnValue {
        column_def_id: active_def.id,
        record_id: a1.id,
        value_text: Some("true".into()),
    })
    .unwrap();
    book.set_custom_column_value(SetCustomColumnValue {
        column_def_id: active_def.id,
        record_id: a2.id,
        value_text: Some("false".into()),
    })
    .unwrap();

    // Substring filter.
    let res = book
        .list_accounts(RegisterFilter {
            custom_column_filters: vec![CustomColumnFilter {
                def_id: tag_def.id,
                matcher: CustomColumnMatch::Contains("plat".into()),
            }],
            ..Default::default()
        })
        .unwrap();
    assert_eq!(res.len(), 1);
    assert_eq!(res[0].id, a1.id);

    // Exact filter + Bool filter combined.
    let res = book
        .list_accounts(RegisterFilter {
            custom_column_filters: vec![
                CustomColumnFilter {
                    def_id: tag_def.id,
                    matcher: CustomColumnMatch::Exact("gold".into()),
                },
                CustomColumnFilter {
                    def_id: active_def.id,
                    matcher: CustomColumnMatch::Bool(false),
                },
            ],
            ..Default::default()
        })
        .unwrap();
    assert_eq!(res.len(), 1);
    assert_eq!(res[0].id, a2.id);

    // NumberRange filter + SortField::CustomColumn(money) descending.
    let res = book
        .list_accounts(RegisterFilter {
            custom_column_filters: vec![CustomColumnFilter {
                def_id: bonus_def.id,
                matcher: CustomColumnMatch::NumberRange {
                    min: Some(20_000),
                    max: Some(150_000),
                },
            }],
            sort_field: Some(SortField::CustomColumn(bonus_def.id)),
            sort_dir: SortDirection::Desc,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(res.iter().map(|r| r.id).collect::<Vec<_>>(), vec![a3.id, a1.id]);

    // Sort all accounts ascending by numeric money custom column (10000 < 50000 < 100000, not lexicographic!).
    let sorted = book
        .list_accounts(RegisterFilter {
            sort_field: Some(SortField::CustomColumn(bonus_def.id)),
            sort_dir: SortDirection::Asc,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(
        sorted.iter().map(|r| r.id).collect::<Vec<_>>(),
        vec![a2.id, a1.id, a3.id]
    );

    book.close().unwrap();
}

#[test]
fn search_expansion_covers_new_tables_without_secrets() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-wave-a-search");
    let today = Date::from_ymd(2026, 6, 15);
    let mut book = open_migrated_book(&dir, "search-pass-1234", today);

    let p = add_adult(&mut book, "Alice");
    book.update_person(
        p.id,
        UpdatePerson {
            tax_id: Patch::Set("SECRET-SSN-9988".into()),
            dob: Patch::Set(Date::from_ymd(1988, 11, 22)),
            ..Default::default()
        },
    )
    .unwrap();

    book.create_budget_line(NewBudgetLine {
        name: "Fiber Internet".into(),
        amount: 8_000,
        amount_kind: "fixed".into(),
        cadence: "monthly".into(),
        times_per_year: None,
        due_rule_kind: None,
        due_day: None,
        due_date: None,
        pay_from_account_id: None,
        autopay: true,
        url: Some("https://fiber.example.com".into()),
        category: "telecom".into(),
        tag: None,
        included: true,
        prepaid_through: None,
        link_kind: None,
        linked_account_id: None,
        linked_property_id: None,
        linked_service_id: None,
        linked_policy_ids: vec![],
        linked_tax_year: None,
        notes: Some("gigabit-token".into()),
    })
    .unwrap();

    book.create_income_line(NewIncomeLine {
        name: "Dividend Stream".into(),
        person_id: Some(p.id),
        amount: 25_000,
        cadence: "quarterly".into(),
        times_per_year: None,
        included: true,
        notes: Some("quarterly-payout".into()),
    })
    .unwrap();

    book.create_employment(NewEmployment {
        person_id: p.id,
        employer_name: "Starlight Labs".into(),
        job_title: Some("Principal Architect".into()),
        hired_on: Date::from_ymd(2022, 1, 1),
        ended_on: None,
        work_phone: None,
        work_address: None,
        pay_amount: 1_500_000,
        pay_cadence: "monthly".into(),
        pay_times_per_year: None,
        pay_basis: "gross".into(),
        included: true,
        payroll_url: None,
        retirement_plan_url: None,
        employee_deferral_bps: None,
        retirement_account_id: None,
        match_description: None,
        match_percent_bps: None,
        annual_match_cap: None,
        notes: Some("equity-grant".into()),
    })
    .unwrap();

    let ty = book
        .create_tax_year(NewTaxYear {
            year: 2026,
            person_id: None,
            label: None,
            seed_us_quarterly: false,
            notes: Some("estimated-federal-2026".into()),
        })
        .unwrap();

    book.create_pinned_link(NewPinnedLink {
        label: "IRS Direct Pay".into(),
        url: "https://directpay.irs.gov".into(),
        tax_year_id: Some(ty.id),
        person_id: Some(p.id),
        notes: Some("tax-portal".into()),
    })
    .unwrap();

    // Verify all 5 new tables are found.
    let h_budget = book.search("gigabit-token").unwrap();
    assert!(h_budget.iter().any(|h| h.table == "budget_line" && h.field == "notes"));

    let h_income = book.search("Dividend Stream").unwrap();
    assert!(h_income.iter().any(|h| h.table == "income_line" && h.field == "name"));

    let h_emp = book.search("Principal Architect").unwrap();
    assert!(h_emp.iter().any(|h| h.table == "employment" && h.field == "job_title"));

    let h_link = book.search("directpay.irs.gov").unwrap();
    assert!(h_link.iter().any(|h| h.table == "pinned_link" && h.field == "url"));

    let h_ty = book.search("estimated-federal-2026").unwrap();
    assert!(h_ty
        .iter()
        .any(|h| h.table == "tax_year" && h.field == "notes" && h.label == "2026"));

    // Secrets are NEVER matched.
    assert!(book.search("SECRET-SSN-9988").unwrap().is_empty());
    assert!(book.search("1988-11-22").unwrap().is_empty());

    book.close().unwrap();
}

#[test]
fn health_verify_list_backups_and_rekey_with_attachments_and_secrets() {
    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("live-book");
    let backups_root = tmp.path().join("backups");
    fs::create_dir_all(&backups_root).unwrap();
    let old_pass = "old-passphrase-1234";
    let new_pass = "new-passphrase-5678";
    let today = Date::from_ymd(2026, 6, 15);

    let mut book = open_migrated_book(&book_dir, old_pass, today);
    let p = add_adult(&mut book, "Alice");
    book.update_person(
        p.id,
        UpdatePerson {
            dob: Patch::Set(Date::from_ymd(1985, 5, 10)),
            tax_id: Patch::Set("999-11-2222".into()),
            tax_id_kind: Patch::Set("ssn".into()),
            ..Default::default()
        },
    )
    .unwrap();

    let inst = book
        .upsert_institution(UpsertInstitution {
            id: None,
            name: "Fidelity".into(),
        })
        .unwrap();
    let login = book
        .upsert_login(UpsertLogin {
            id: None,
            institution_id: inst.id,
            person_id: p.id,
            username: "alice_fid".into(),
            password: Patch::Set("fid-secret-pw".into()),
            url: Patch::Set("https://fidelity.com".into()),
            last4: Patch::Keep,
        })
        .unwrap();
    let login_sec = book
        .set_login_secret(UpsertLoginSecret {
            id: None,
            login_id: login.id,
            label: "MFA Recovery".into(),
            secret: Some("REC-9988-7766".into()),
        })
        .unwrap();

    let acc = add_checking(&mut book, p.id, "Fidelity CMA", "USD");
    let acc = book
        .set_account_secret_note(acc.id, Some("wire routing secret note".into()), acc.version)
        .unwrap();
    let _ = book
        .save_balance(SaveBalance {
            account_id: acc.id,
            expected_version: acc.version,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(500_000),
                as_of: today,
            },
        })
        .unwrap();

    // Add an attachment spanning multiple chunks (> 20 KiB) + an audit log event.
    let payload: Vec<u8> = (0..24_576u32).map(|i| ((i * 31) % 251) as u8).collect();
    let att = book
        .add_attachment(NewAttachment {
            record_table: "account".into(),
            record_id: acc.id,
            filename: "statement.bin".into(),
            mime_type: "application/octet-stream".into(),
            bytes: payload.clone(),
            notes: Some("binary test".into()),
        })
        .unwrap();
    let audit = book
        .record_audit_event(NewAuditEvent {
            actor_token_id: Some("local-stdio".into()),
            mcp_session_id: None,
            tool_name: "add_attachment".into(),
            entity_table: "attachment_meta".into(),
            record_id: Some(att.id.to_string()),
            action: "create".into(),
            summary: "uploaded statement.bin".into(),
        })
        .unwrap();

    // Health check on open book.
    let health = book.health_check().unwrap();
    assert!(health.healthy);
    assert_eq!(health.schema_version, SCHEMA_VERSION);
    assert!(health.internal_tables_ok);
    assert!(health.check_issues.is_empty());
    assert!(health.dropped_corrupt_runs.is_empty());
    assert!(health.total_rows > 0);

    // Create 2 backups + 1 non-book directory inside backups_root.
    let b1 = backups_root.join("backup-2026-06-14");
    let b2 = backups_root.join("backup-2026-06-15");
    fs::create_dir_all(backups_root.join("not-a-book")).unwrap();
    book.backup_to(&b1).unwrap();
    book.backup_to(&b2).unwrap();

    let listed = list_backups(&backups_root).unwrap();
    assert_eq!(listed.len(), 2);
    assert!(listed.iter().all(|e| e.size_bytes > 0 && e.file_count > 0));
    // Reject traversal path in list_backups.
    assert_eq!(
        list_backups(&backups_root.join("..")).err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );

    // Verify backup read-only.
    let ver = verify_backup(&b1, old_pass).unwrap();
    assert!(ver.valid);
    assert_eq!(ver.schema_version, SCHEMA_VERSION);
    assert!(ver.check_issues.is_empty());
    assert_eq!(
        verify_backup(&b1, "wrong-passphrase").err(),
        Some(BookError::WrongPassphrase)
    );

    // Close live book before logical rekey.
    book.close().unwrap();

    // Reject weak new passphrase and wrong old passphrase (book must remain intact!).
    assert!(matches!(
        rekey_book(&book_dir, old_pass, "short"),
        Err(BookError::Passphrase(_))
    ));
    assert_eq!(
        rekey_book(&book_dir, "wrong-old-pass", new_pass).err(),
        Some(BookError::WrongPassphrase)
    );

    // Rekey to new_pass.
    let rekey = rekey_book(&book_dir, old_pass, new_pass).unwrap();
    assert!(rekey.verified);
    assert_eq!(rekey.schema_version, SCHEMA_VERSION);
    assert!(rekey.tables_copied >= 69);
    assert!(rekey.rows_copied > 0);

    // Old passphrase no longer opens the book.
    assert_eq!(
        Book::open(&book_dir, old_pass).err(),
        Some(BookError::WrongPassphrase)
    );

    // Reopen with new_pass and verify EVERY piece of data, secret, attachment, and audit log!
    let mut reopened = Book::open(&book_dir, new_pass).unwrap();
    reopened.set_today_override(Some(today));
    assert!(reopened.health_check().unwrap().healthy);
    assert_eq!(
        reopened.reveal_secret("person", p.id, "dob").unwrap().as_deref(),
        Some("1985-05-10")
    );
    assert_eq!(
        reopened.reveal_secret("person", p.id, "tax_id").unwrap().as_deref(),
        Some("999-11-2222")
    );
    assert_eq!(
        reopened.reveal_secret("login", login.id, "password").unwrap().as_deref(),
        Some("fid-secret-pw")
    );
    assert_eq!(
        reopened
            .reveal_secret("login_secret", login_sec.id, "secret")
            .unwrap()
            .as_deref(),
        Some("REC-9988-7766")
    );
    assert_eq!(
        reopened
            .reveal_secret("account", acc.id, "secret_note")
            .unwrap()
            .as_deref(),
        Some("wire routing secret note")
    );
    assert_eq!(
        reopened.get_account_row(acc.id, today).unwrap().balance_minor,
        Some(500_000)
    );
    let read_att = reopened.read_attachment_bytes(att.id).unwrap();
    assert_eq!(read_att.bytes, payload);
    assert_eq!(read_att.meta.filename, "statement.bin");

    let audits = reopened.list_audit_log(AuditLogFilter::default()).unwrap();
    assert_eq!(audits.len(), 1);
    assert_eq!(audits[0].id, audit.id);

    // Sequences must have advanced past copied IDs so new inserts never collide!
    let p2 = add_adult(&mut reopened, "PostRekey");
    assert!(p2.id > p.id);
    let a2 = add_checking(&mut reopened, p2.id, "PostRekey Acct", "USD");
    assert!(a2.id > acc.id);
    let e2 = reopened
        .record_audit_event(NewAuditEvent {
            actor_token_id: Some("local-stdio".into()),
            mcp_session_id: None,
            tool_name: "rekey_book".into(),
            entity_table: "book_settings".into(),
            record_id: Some("1".into()),
            action: "settings".into(),
            summary: "rekey completed".into(),
        })
        .unwrap();
    assert!(e2.id > audit.id);

    reopened.close().unwrap();
}

#[test]
fn composite_briefing_batch_onboard_and_reconciliation() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-wave-a-composite");
    let day1 = Date::from_ymd(2026, 5, 1);
    let day2 = Date::from_ymd(2026, 6, 15);
    let mut book = open_migrated_book(&dir, "comp-pass-1234", day1);

    // 1. Verify onboard_household rolls back atomically on validation failure.
    let bad_req = OnboardHouseholdRequest {
        people: vec![OnboardPersonInput {
            legal_name: "Temp Person".into(),
            preferred_name: "Temp".into(),
            kind: "adult".into(),
            color: None,
            relationship: None,
            dob: None,
            phone: None,
            email: None,
            address: None,
            tax_id: None,
            tax_id_kind: None,
        }],
        accounts: vec![OnboardAccountInput {
            name: "Invalid Currency".into(),
            kind: "checking".into(),
            subtype: None,
            owner_indices: vec![0],
            owners: vec![],
            currency: "NOPE".into(),
            bucket: None,
            counts_toward_net_worth: None,
            opened_on: None,
            credit_limit: None,
            annual_fee: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
            initial_balance_minor: Some(100),
            balance_as_of: None,
        }],
        ..Default::default()
    };
    assert!(book.onboard_household(bad_req).is_err());
    assert!(book.list_people().unwrap().is_empty());

    // Verify onboard_household rejects out-of-range due_day, statement_close_day, credit_limit, and annual_fee.
    for (due_day, statement_close_day, credit_limit, annual_fee) in [
        (Some(0), None, None, None),
        (Some(32), None, None, None),
        (None, Some(0), None, None),
        (None, Some(99), None, None),
        (None, None, Some(-1), None),
        (None, None, None, Some(-50)),
    ] {
        let invalid_bounds_req = OnboardHouseholdRequest {
            people: vec![OnboardPersonInput {
                legal_name: "Temp Person".into(),
                preferred_name: "Temp".into(),
                kind: "adult".into(),
                color: None,
                relationship: None,
                dob: None,
                phone: None,
                email: None,
                address: None,
                tax_id: None,
                tax_id_kind: None,
            }],
            accounts: vec![OnboardAccountInput {
                name: "Bad Card".into(),
                kind: "credit_card".into(),
                subtype: None,
                owner_indices: vec![0],
                owners: vec![],
                currency: "USD".into(),
                bucket: None,
                counts_toward_net_worth: None,
                opened_on: None,
                credit_limit,
                annual_fee,
                due_day,
                statement_close_day,
                login_url: None,
                login_username: None,
                notes: None,
                secret_note: None,
                last4: None,
                business: None,
                initial_balance_minor: None,
                balance_as_of: None,
            }],
            ..Default::default()
        };
        assert_eq!(
            book.onboard_household(invalid_bounds_req).err(),
            Some(BookError::InvalidConstraint(ConstraintKind::Validation))
        );
        assert!(book.list_people().unwrap().is_empty());
    }

    // Verify onboard_household rejects out-of-range idle_minutes (-1 and 1441).
    for bad_idle in [-1, 1441] {
        let bad_idle_req = OnboardHouseholdRequest {
            settings: Some(UpdateBookSettings {
                idle_minutes: Some(bad_idle),
                ..Default::default()
            }),
            ..Default::default()
        };
        assert_eq!(
            book.onboard_household(bad_idle_req).err(),
            Some(BookError::InvalidConstraint(ConstraintKind::Validation))
        );
    }

    // 2. Full atomic onboard_household (including `idle_minutes = 0` for never auto-lock).
    let onboard = book
        .onboard_household(OnboardHouseholdRequest {
            currencies: vec![CurrencyRecord {
                code: "EUR".into(),
                scale: 2,
            }],
            settings: Some(UpdateBookSettings {
                fresh_days: Some(14),
                aging_days: Some(30),
                idle_minutes: Some(0),
                ..Default::default()
            }),
            people: vec![
                OnboardPersonInput {
                    legal_name: "Alice Smith".into(),
                    preferred_name: "Alice".into(),
                    kind: "adult".into(),
                    color: Some("#2563eb".into()),
                    relationship: Some("self".into()),
                    dob: Some(Date::from_ymd(1990, 1, 2)),
                    phone: None,
                    email: Some("alice@example.com".into()),
                    address: None,
                    tax_id: None,
                    tax_id_kind: None,
                },
                OnboardPersonInput {
                    legal_name: "Bob Smith".into(),
                    preferred_name: "Bob".into(),
                    kind: "adult".into(),
                    color: Some("#16a34a".into()),
                    relationship: Some("spouse".into()),
                    dob: None,
                    phone: None,
                    email: None,
                    address: None,
                    tax_id: None,
                    tax_id_kind: None,
                },
            ],
            properties: vec![OnboardPropertyInput {
                nickname: "Main House".into(),
                kind: "primary_residence".into(),
                owner_indices: vec![0, 1],
                owner_person_ids: vec![],
                street: Some("10 Oak Ave".into()),
                locality: None,
                region: None,
                postal_code: None,
                country: None,
                acquired_on: Some(Date::from_ymd(2020, 4, 1)),
                value_basis: None,
                hoa_amount: Some(25_000),
                hoa_cadence: Some("monthly".into()),
                property_tax_amount: None,
                property_tax_cadence: None,
                bucket: None,
                counts_toward_net_worth: Some(true),
                business: None,
                notes: None,
                initial_value_minor: Some(40_000_000),
                value_as_of: Some(day1),
            }],
            vehicles: vec![OnboardVehicleInput {
                nickname: "EV".into(),
                owner_index: Some(0),
                owner_person_id: None,
                year: Some(2025),
                make: Some("Rivian".into()),
                model: Some("R1S".into()),
                plate: None,
                plate_region: None,
                bucket: None,
                counts_toward_net_worth: Some(false),
                business: None,
                notes: None,
                initial_value_minor: Some(7_000_000),
                value_as_of: Some(day1),
                initial_odometer_miles: Some(3_000),
                odometer_as_of: Some(day1),
            }],
            loyalty_programs: vec![OnboardLoyaltyInput {
                name: "Amex MR".into(),
                kind: "card_program".into(),
                unit: "points".into(),
                owner_indices: vec![0],
                owner_person_ids: vec![],
                expiration_policy: None,
                next_expiration_on: None,
                next_expiration_amount: None,
                notes: None,
                initial_balance: Some(120_000),
                balance_as_of: Some(day1),
            }],
            accounts: vec![
                OnboardAccountInput {
                    name: "USD Checking".into(),
                    kind: "checking".into(),
                    subtype: None,
                    owner_indices: vec![0, 1],
                    owners: vec![],
                    currency: "USD".into(),
                    bucket: None,
                    counts_toward_net_worth: Some(true),
                    opened_on: Some(day1),
                    credit_limit: None,
                    annual_fee: None,
                    due_day: None,
                    statement_close_day: None,
                    login_url: None,
                    login_username: None,
                    notes: None,
                    secret_note: None,
                    last4: Some("1111".into()),
                    business: None,
                    initial_balance_minor: Some(1_000_000),
                    balance_as_of: Some(day1),
                },
                OnboardAccountInput {
                    name: "Roth IRA".into(),
                    kind: "retirement".into(),
                    subtype: Some("roth_ira".into()),
                    owner_indices: vec![0],
                    owners: vec![],
                    currency: "USD".into(),
                    bucket: None,
                    counts_toward_net_worth: Some(true),
                    opened_on: Some(day1),
                    credit_limit: None,
                    annual_fee: None,
                    due_day: None,
                    statement_close_day: None,
                    login_url: None,
                    login_username: None,
                    notes: None,
                    secret_note: None,
                    last4: None,
                    business: None,
                    initial_balance_minor: Some(5_000_000),
                    balance_as_of: Some(day1),
                },
                OnboardAccountInput {
                    name: "Euro Travel".into(),
                    kind: "savings".into(),
                    subtype: None,
                    owner_indices: vec![0],
                    owners: vec![],
                    currency: "EUR".into(),
                    bucket: None,
                    counts_toward_net_worth: Some(true),
                    opened_on: Some(day1),
                    credit_limit: None,
                    annual_fee: None,
                    due_day: None,
                    statement_close_day: None,
                    login_url: None,
                    login_username: None,
                    notes: None,
                    secret_note: None,
                    last4: None,
                    business: None,
                    initial_balance_minor: Some(200_000),
                    balance_as_of: Some(day1),
                },
            ],
            create_initial_snapshot: true,
        })
        .unwrap();

    assert_eq!(onboard.people.len(), 2);
    assert_eq!(book.settings().unwrap().idle_minutes, 0);
    assert_eq!(onboard.properties.len(), 1);
    assert_eq!(onboard.vehicles.len(), 1);
    assert_eq!(onboard.loyalty_programs.len(), 1);
    assert_eq!(onboard.accounts.len(), 3);
    assert!(onboard.snapshot.is_some());
    // Initial snapshot on day1 = 40M (property) + 1M (checking) + 5M (IRA) = 46,000,000 (EUR missing quote gap).
    assert_eq!(onboard.snapshot.as_ref().unwrap().total_minor, 46_000_000);

    let alice_id = onboard.people[0].id;
    let prop_id = onboard.properties[0].id;
    let checking_id = onboard.accounts[0].id;
    let ira_id = onboard.accounts[1].id;
    let eur_id = onboard.accounts[2].id;

    // Advance date to day2 (45 days later -> all accounts are Stale!).
    book.set_today_override(Some(day2));

    // 3. Test batch_update_balances rollback on version conflict in item #2.
    let conflict_res = book.batch_update_balances(vec![
        BatchBalanceItem {
            account_id: checking_id,
            expected_version: Some(1),
            idempotency_key: None,
            edit: BalanceEdit::Set {
                amount: Some(1_500_000),
                as_of: day2,
            },
        },
        BatchBalanceItem {
            account_id: ira_id,
            expected_version: Some(999), // bad version -> entire batch rolls back!
            idempotency_key: None,
            edit: BalanceEdit::ConfirmUnchanged,
        },
    ]);
    assert_eq!(conflict_res.err(), Some(BookError::Conflict));
    assert_eq!(
        book.get_account_row(checking_id, day2).unwrap().balance_minor,
        Some(1_000_000)
    );

    // Apply atomic batch updating checking (+500k) and confirming IRA unchanged (leaving EUR stale!).
    let idem1 = Uuid::new_v4();
    let batch = book
        .batch_update_balances(vec![
            BatchBalanceItem {
                account_id: checking_id,
                expected_version: None,
                idempotency_key: Some(idem1),
                edit: BalanceEdit::Set {
                    amount: Some(1_500_000),
                    as_of: day2,
                },
            },
            BatchBalanceItem {
                account_id: ira_id,
                expected_version: Some(1),
                idempotency_key: None,
                edit: BalanceEdit::ConfirmUnchanged,
            },
        ])
        .unwrap();
    assert_eq!(batch.applied_count, 1);
    assert_eq!(batch.confirmed_count, 1);
    assert_eq!(batch.replayed_count, 0);
    assert_eq!(batch.snapshot.as_ref().unwrap().total_minor, 46_500_000);

    // Replay same idempotency key in a batch.
    let replay = book
        .batch_update_balances(vec![BatchBalanceItem {
            account_id: checking_id,
            expected_version: None,
            idempotency_key: Some(idem1),
            edit: BalanceEdit::Set {
                amount: Some(9_999_999),
                as_of: day2,
            },
        }])
        .unwrap();
    assert_eq!(replay.replayed_count, 1);
    assert_eq!(
        book.get_account_row(checking_id, day2).unwrap().balance_minor,
        Some(1_500_000)
    );

    // Add budget line with HOA drift, income line, contribution entry >= 80%, and expiring passport.
    book.create_income_line(NewIncomeLine {
        name: "Consulting".into(),
        person_id: Some(alice_id),
        amount: 500_000,
        cadence: "monthly".into(),
        times_per_year: None,
        included: true,
        notes: None,
    })
    .unwrap();
    book.create_budget_line(NewBudgetLine {
        name: "HOA Dues".into(),
        amount: 20_000, // differs from property HOA 25_000!
        amount_kind: "fixed".into(),
        cadence: "monthly".into(),
        times_per_year: None,
        due_rule_kind: None,
        due_day: None,
        due_date: None,
        pay_from_account_id: None,
        autopay: false,
        url: None,
        category: "housing".into(),
        tag: None,
        included: true,
        prepaid_through: None,
        link_kind: Some("property_hoa".into()),
        linked_account_id: None,
        linked_property_id: Some(prop_id),
        linked_service_id: None,
        linked_policy_ids: vec![],
        linked_tax_year: None,
        notes: None,
    })
    .unwrap();

    // 2026 Roth IRA starter limit is 750,000 ($7,500) -> 620,000 is ~82.7% (>= 80% alert!).
    book.add_contribution_entry(NewContributionEntry {
        account_id: ira_id,
        contributed_on: day2,
        tax_year: 2026,
        amount: 620_000,
        source: "employee".into(),
        notes: None,
    })
    .unwrap();

    // Passport expiring in 10 days (appears in BOTH briefing 14-day agenda and 60-day reconciliation!).
    book.create_identity_document(NewIdentityDocument {
        person_id: alice_id,
        doc_type: "passport".into(),
        issuing_region: Some("US".into()),
        document_number: Some("PASS-123456".into()),
        last4: None,
        license_class: None,
        endorsements: None,
        restrictions: None,
        issued_on: Some(Date::from_ymd(2016, 6, 25)),
        expires_on: Some(Date::from_ymd(2026, 6, 25)),
        name_on_document: Some("Alice Smith".into()),
        notes: None,
    })
    .unwrap();

    // 4. Verify household_briefing.
    let briefing = book.household_briefing(None).unwrap();
    assert_eq!(briefing.as_of, day2);
    assert_eq!(briefing.live_net_worth.total_minor, 46_500_000);
    assert_eq!(briefing.prior_snapshot_as_of, Some(day1));
    assert_eq!(briefing.prior_snapshot_total_minor, Some(46_000_000));
    assert_eq!(briefing.net_worth_delta_minor, Some(500_000));
    // 500_000 / 46_000_000 = 1.08695% -> 109 bps.
    assert_eq!(briefing.net_worth_delta_bps, Some(109));
    assert_eq!(briefing.needs_review_count, 1); // only EUR Travel is still stale!
    assert_eq!(briefing.top_stale_accounts[0].account_id, eur_id);
    assert_eq!(briefing.upcoming_agenda_items.len(), 1);
    assert_eq!(briefing.budget_income_monthly_minor, 500_000);
    assert_eq!(briefing.budget_bills_monthly_minor, 20_000);
    assert_eq!(briefing.budget_surplus_monthly_minor, 480_000);
    assert_eq!(briefing.contribution_alerts_80pct.len(), 1);
    assert!(briefing.contribution_alerts_80pct[0].at_80_percent);

    // 5. Verify monthly_reconciliation_report.
    let report = book.monthly_reconciliation_report(2026, 6).unwrap();
    assert!(!report.healthy);
    assert_eq!(report.budget_drifts.len(), 1);
    assert_eq!(report.budget_drifts[0].diff_minor, Some(-5_000));
    assert_eq!(report.stale_accounts.len(), 1);
    assert_eq!(report.stale_accounts[0].account_id, eur_id);
    assert_eq!(report.missing_fx_quotes.len(), 1);
    assert_eq!(report.missing_fx_quotes[0].currency_code, "EUR");
    assert_eq!(report.missing_fx_quotes[0].account_ids, vec![eur_id]);
    assert_eq!(report.expiring_items_60d.len(), 1);
    assert_eq!(report.expiring_items_60d[0].kind, "document_expiration");
    assert_eq!(report.expiring_items_60d[0].days_remaining, 10);
    assert_eq!(report.issue_count, 4);

    book.close().unwrap();
}

#[test]
fn onboarding_preserves_preexisting_custom_scales_for_new_iso_codes() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-verify-onboard-currency");
    let mut book = open_migrated_book(
        &dir,
        "qa-verify-onboard-pass",
        Date::from_ymd(2026, 6, 15),
    );
    let onboarding = |code: &str, scale| OnboardHouseholdRequest {
        currencies: vec![CurrencyRecord {
            code: code.into(),
            scale,
        }],
        ..Default::default()
    };
    for code in ["XCG", "ZWG"] {
        assert_eq!(
            book.onboard_household(onboarding(code, 4)).err(),
            Some(BookError::InvalidConstraint(ConstraintKind::Validation))
        );
        book.onboard_household(onboarding(code, 2)).unwrap();
        assert_eq!(book.currency_scale(code).unwrap(), 2);
        book.delete_currency(code).unwrap();

        book.run_txn(|tx| {
            let row = serde_json::Map::from_iter([
                ("code".into(), serde_json::Value::from(code)),
                ("scale".into(), serde_json::Value::from(4)),
            ]);
            tx.insert("currency", row)?;
            Ok(())
        })
        .unwrap();
        book.onboard_household(onboarding(code, 4)).unwrap();
        assert_eq!(
            book.onboard_household(onboarding(code, 2)).err(),
            Some(BookError::InvalidConstraint(ConstraintKind::Validation))
        );
        assert_eq!(book.currency_scale(code).unwrap(), 4);
    }
}

#[test]
fn health_check_does_not_quarantine_a_corrupt_run() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-verify-wave-corrupt");
    let passphrase = "qa-verify-wave-corrupt";
    let mut book = open_migrated_book(&dir, passphrase, Date::from_ymd(2026, 7, 1));
    let person = add_adult(&mut book, "qa-verify-wave-corrupt");
    add_checking(&mut book, person.id, "qa-verify-wave-checking", "USD");
    book.checkpoint_for_backup().unwrap();
    assert!(!dir.join("_quarantine").exists());

    let mut run = None;
    for table in fs::read_dir(dir.join("tables")).unwrap().flatten() {
        let runs_dir = table.path().join("_runs");
        let Ok(entries) = fs::read_dir(&runs_dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|ext| ext.to_str()) == Some("sr")
                && fs::metadata(&path).map(|meta| meta.len() >= 32).unwrap_or(false)
            {
                run = Some(path);
                break;
            }
        }
        if run.is_some() {
            break;
        }
    }
    let run = run.expect("checkpointed book has a run file");
    {
        use std::io::{Read, Seek, SeekFrom, Write};
        let mut file = fs::OpenOptions::new().read(true).write(true).open(&run).unwrap();
        let at = file.metadata().unwrap().len() / 2;
        file.seek(SeekFrom::Start(at)).unwrap();
        let mut byte = [0u8; 1];
        file.read_exact(&mut byte).unwrap();
        byte[0] ^= 0xff;
        file.seek(SeekFrom::Start(at)).unwrap();
        file.write_all(&byte).unwrap();
        file.sync_all().unwrap();
    }

    let health = book.health_check().unwrap();
    assert!(!health.healthy, "{:?}", health.check_issues);
    assert!(
        health
            .check_issues
            .iter()
            .any(|issue| issue.contains("integrity") || issue.contains("run r-")),
        "{:?}",
        health.check_issues
    );
    assert!(health.dropped_corrupt_runs.is_empty());
    assert!(run.is_file());
    assert!(!dir.join("_quarantine").exists());
    book.close().unwrap();
}

#[test]
fn verify_and_rekey_reject_history_outside_this_build() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-verify-wave-history");
    let passphrase = "qa-verify-wave-history";
    let mut book = open_migrated_book(&dir, passphrase, Date::from_ymd(2026, 7, 2));
    let person = add_adult(&mut book, "qa-verify-wave-history");
    add_checking(&mut book, person.id, "qa-verify-wave-history-checking", "USD");
    let backup = tmp.path().join("qa-verify-wave-history-backup");
    book.backup_to(&backup).unwrap();
    book.close().unwrap();

    let future = SCHEMA_VERSION + 1;
    {
        let db = mongreldb_kit::Database::open_encrypted(&backup, passphrase).unwrap();
        db.sql(&format!(
            "INSERT INTO __kit_schema_migrations (version, name, checksum, applied_at, kit_version, status) VALUES ({future}, 'qa-verify-future', 'qa', '2026-01-01T00:00:00Z', '0.67.1', 'applied')"
        ))
        .unwrap();
        db.checkpoint().unwrap();
        db.close().unwrap();
    }
    let report = verify_backup(&backup, passphrase).unwrap();
    assert!(!report.valid);
    assert_eq!(report.schema_version, future);
    assert_eq!(report.expected_schema_version, SCHEMA_VERSION);

    {
        let db = mongreldb_kit::Database::open_encrypted(&dir, passphrase).unwrap();
        db.sql(&format!(
            "DELETE FROM __kit_schema_migrations WHERE version = {SCHEMA_VERSION}"
        ))
        .unwrap();
        db.checkpoint().unwrap();
        db.close().unwrap();
    }
    assert!(matches!(
        rekey_book(&dir, passphrase, "qa-verify-wave-new-pass"),
        Err(BookError::Migration(_))
    ));
    for entry in fs::read_dir(tmp.path()).unwrap().flatten() {
        assert!(!entry.file_name().to_string_lossy().contains("caishen-rekey"));
    }
    let reopened = Book::open(&dir, passphrase).unwrap();
    assert_eq!(reopened.list_accounts(RegisterFilter::default()).unwrap().len(), 1);
    reopened.close().unwrap();
}

#[test]
fn upsert_login_rejects_non_http_urls_and_keeps_clear_set() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-verify-login-url");
    let mut book = open_migrated_book(&dir, "qa-verify-login-url", Date::from_ymd(2026, 7, 3));
    let person = add_adult(&mut book, "qa-verify-login-owner");
    let institution = book
        .upsert_institution(UpsertInstitution {
            id: None,
            name: "qa-verify-institution".into(),
        })
        .unwrap();
    let https = "https://portal.example.com/qa-verify";
    for bad in [
        "javascript:alert(1)",
        "data:text/plain,qa-verify",
        "file:///tmp/qa-verify",
    ] {
        assert_eq!(
            book.upsert_login(UpsertLogin {
                id: None,
                institution_id: institution.id,
                person_id: person.id,
                username: "qa-verify-user".into(),
                password: Patch::Set("qa-verify-login-secret".into()),
                url: Patch::Set(bad.into()),
                last4: Patch::Keep,
            })
            .err(),
            Some(BookError::InvalidConstraint(ConstraintKind::Validation))
        );
    }
    let created = book
        .upsert_login(UpsertLogin {
            id: None,
            institution_id: institution.id,
            person_id: person.id,
            username: "qa-verify-user".into(),
            password: Patch::Set("qa-verify-login-secret".into()),
            url: Patch::Set(https.into()),
            last4: Patch::Keep,
        })
        .unwrap();
    assert_eq!(created.url.as_deref(), Some(https));

    let kept = book
        .upsert_login(UpsertLogin {
            id: Some(created.id),
            institution_id: institution.id,
            person_id: person.id,
            username: "qa-verify-user".into(),
            password: Patch::Keep,
            url: Patch::Keep,
            last4: Patch::Keep,
        })
        .unwrap();
    assert_eq!(kept.url.as_deref(), Some(https));

    assert_eq!(
        book.upsert_login(UpsertLogin {
            id: Some(created.id),
            institution_id: institution.id,
            person_id: person.id,
            username: "qa-verify-user".into(),
            password: Patch::Keep,
            url: Patch::Set("javascript:alert(1)".into()),
            last4: Patch::Keep,
        })
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );
    assert_eq!(
        book.get_login(created.id).unwrap().url.as_deref(),
        Some(https)
    );

    let cleared = book
        .upsert_login(UpsertLogin {
            id: Some(created.id),
            institution_id: institution.id,
            person_id: person.id,
            username: "qa-verify-user".into(),
            password: Patch::Keep,
            url: Patch::Clear,
            last4: Patch::Keep,
        })
        .unwrap();
    assert_eq!(cleared.url, None);

    let replaced = book
        .upsert_login(UpsertLogin {
            id: Some(created.id),
            institution_id: institution.id,
            person_id: person.id,
            username: "qa-verify-user".into(),
            password: Patch::Keep,
            url: Patch::Set("https://other.example.com/qa-verify".into()),
            last4: Patch::Keep,
        })
        .unwrap();
    assert_eq!(
        replaced.url.as_deref(),
        Some("https://other.example.com/qa-verify")
    );
}

fn qa_open(dir: &std::path::Path, today: Date) -> Book {
    let mut book = Book::create(
        dir,
        &book_schema(),
        "correct-horse-battery",
        "correct-horse-battery",
        true,
        "UTC",
    )
    .unwrap();
    book.migrate().unwrap();
    book.set_today_override(Some(today));
    book
}

fn qa_person(book: &mut Book, name: &str) -> i64 {
    book.create_person(NewPerson {
        legal_name: format!("{name} Legal"),
        preferred_name: name.to_string(),
        kind: "adult".to_string(),
        color: None,
        relationship: None,
    })
    .unwrap()
    .id
}

fn qa_account(
    book: &mut Book,
    owner: i64,
    name: &str,
    kind: &str,
    currency: &str,
    business: bool,
) -> AccountRow {
    book.create_account(NewAccount {
        name: name.to_string(),
        kind: kind.to_string(),
        subtype: None,
        primary_owner_id: owner,
        additional_owner_ids: Vec::new(),
        currency: currency.to_string(),
        bucket: None,
        credit_limit: None,
        annual_fee: None,
        due_day: None,
        statement_close_day: None,
        login_url: None,
        login_username: None,
        notes: None,
        secret_note: None,
        last4: None,
        business: Some(business),
    })
    .unwrap()
}

fn qa_save(
    book: &mut Book,
    account_id: i64,
    version: i64,
    amount: Option<i64>,
    as_of: Date,
) -> Observation {
    match book
        .save_balance(SaveBalance {
            account_id,
            expected_version: version,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set { amount, as_of },
        })
        .unwrap()
    {
        SaveOutcome::Applied(obs) => obs,
        other => panic!("expected applied balance, got {other:?}"),
    }
}

fn qa_set(
    account_id: i64,
    amount: Option<i64>,
    as_of: Date,
    expected_version: Option<i64>,
    idempotency_key: Option<Uuid>,
) -> BatchBalanceItem {
    BatchBalanceItem {
        account_id,
        expected_version,
        idempotency_key,
        edit: BalanceEdit::Set { amount, as_of },
    }
}

fn qa_measure(book: &mut Book, items: Vec<BatchBalanceItem>) -> (BatchBalanceResult, u64) {
    book.reset_balance_observation_scan_count();
    let result = book.batch_update_balances(items).unwrap();
    let scans = book.balance_observation_scan_count();
    (result, scans)
}

fn qa_measure_err(book: &mut Book, items: Vec<BatchBalanceItem>) -> (BookError, u64) {
    book.reset_balance_observation_scan_count();
    let err = book.batch_update_balances(items).unwrap_err();
    let scans = book.balance_observation_scan_count();
    (err, scans)
}

fn qa_assert_increasing(items: &[BatchBalanceItemOutcome]) {
    let mut prev: Option<i64> = None;
    for item in items {
        let SaveOutcome::Applied(obs) = &item.outcome else {
            panic!("expected applied outcome");
        };
        if let Some(earlier) = prev {
            assert!(obs.recorded_at > earlier);
        }
        prev = Some(obs.recorded_at);
    }
}

fn qa_assert_prior(
    briefing: &HouseholdBriefing,
    as_of: Option<Date>,
    total: Option<i64>,
    delta: Option<i64>,
    bps: Option<i64>,
) {
    assert_eq!(briefing.prior_snapshot_as_of, as_of);
    assert_eq!(briefing.prior_snapshot_total_minor, total);
    assert_eq!(briefing.net_worth_delta_minor, delta);
    assert_eq!(briefing.net_worth_delta_bps, bps);
}

fn qa_missing_quote_ids(live: &LiveNetWorth) -> Vec<i64> {
    let mut ids: Vec<i64> = live
        .gaps
        .iter()
        .filter(|gap| gap.reason == "missing_quote")
        .filter_map(|gap| gap.account_id)
        .collect();
    ids.sort_unstable();
    ids.dedup();
    ids
}

fn qa_assert_fx_matches_live(report: &MonthlyReconciliationReport, live: &LiveNetWorth) {
    let mut from_report: Vec<i64> = report
        .missing_fx_quotes
        .iter()
        .flat_map(|quote| quote.account_ids.iter().copied())
        .collect();
    from_report.sort_unstable();
    assert_eq!(from_report, qa_missing_quote_ids(live));
    let currencies: Vec<&str> = report
        .missing_fx_quotes
        .iter()
        .map(|quote| quote.currency_code.as_str())
        .collect();
    let mut sorted = currencies.clone();
    sorted.sort_unstable();
    assert_eq!(currencies, sorted);
    for quote in &report.missing_fx_quotes {
        assert_eq!(quote.reporting_currency, "USD");
        assert_eq!(quote.account_ids.len(), quote.account_names.len());
        let mut ids = quote.account_ids.clone();
        ids.sort_unstable();
        assert_eq!(quote.account_ids, ids);
    }
}

fn qa_assert_group(report: &MonthlyReconciliationReport, currency: &str, pairs: &[(i64, &str)]) {
    let quote = report
        .missing_fx_quotes
        .iter()
        .find(|item| item.currency_code == currency)
        .unwrap_or_else(|| panic!("missing {currency} group"));
    let ids: Vec<i64> = pairs.iter().map(|(id, _)| *id).collect();
    let names: Vec<String> = pairs.iter().map(|(_, name)| (*name).to_string()).collect();
    assert_eq!(quote.account_ids, ids);
    assert_eq!(quote.account_names, names);
    assert_eq!(quote.reporting_currency, "USD");
}

fn qa_seed_observations(book: &mut Book, account_id: i64, count: i64) {
    book.run_txn(|tx| {
        let mut batch = Vec::with_capacity(count as usize);
        for i in 0..count {
            let mut row = Map::new();
            row.insert("id".to_string(), Value::from(1_000_001 + i));
            row.insert("account_id".to_string(), Value::from(account_id));
            row.insert("amount".to_string(), Value::from(1_i64));
            row.insert("as_of".to_string(), Value::from("2020-01-01"));
            row.insert("recorded_at".to_string(), Value::from(i + 1));
            row.insert("source".to_string(), Value::from("manual"));
            row.insert("correction_of".to_string(), Value::Null);
            batch.push(row);
        }
        tx.insert_many("balance_observation", batch)?;
        Ok(())
    })
    .unwrap();
}

#[test]
fn run_e_prior_snapshot_matches_include_entities_scope() {
    let tmp = tempfile::tempdir().unwrap();
    let today = Date::from_ymd(2026, 6, 15);
    let mut book = qa_open(&tmp.path().join("qa-verify-prior-scope"), today);
    let june1 = Date::from_ymd(2026, 6, 1);
    let june10 = Date::from_ymd(2026, 6, 10);

    let none = book.household_briefing(None).unwrap();
    assert_eq!(none.live_net_worth.total_minor, 0);
    qa_assert_prior(&none, None, None, None, None);

    book.insert_imported_snapshot(today, true, &[(Bucket::Cash, 1)], 1)
        .unwrap();
    qa_assert_prior(
        &book.household_briefing(None).unwrap(),
        None,
        None,
        None,
        None,
    );

    book.insert_imported_snapshot(june10, false, &[(Bucket::Cash, 999)], 999)
        .unwrap();
    qa_assert_prior(
        &book.household_briefing(None).unwrap(),
        None,
        None,
        None,
        None,
    );

    let older = book
        .insert_imported_snapshot(june1, true, &[(Bucket::Cash, 100)], 250)
        .unwrap();
    assert_eq!(older.unallocated, 150);
    assert_eq!(older.total_minor, 250);
    let stored = book.snapshot_on(june1).unwrap().unwrap();
    assert_eq!(stored.unallocated, 150);
    assert_eq!(stored.total_minor, 250);
    let matched = book.household_briefing(None).unwrap();
    assert!(matched.include_entities);
    qa_assert_prior(&matched, Some(june1), Some(250), Some(-250), Some(-10_000));

    book.set_include_entities(false).unwrap();
    let mismatched = book.household_briefing(None).unwrap();
    assert!(!mismatched.include_entities);
    assert!(!mismatched.live_net_worth.include_entities);
    qa_assert_prior(
        &mismatched,
        Some(june10),
        Some(999),
        Some(-999),
        Some(-10_000),
    );

    book.set_include_entities(true).unwrap();
    qa_assert_prior(
        &book.household_briefing(None).unwrap(),
        Some(june1),
        Some(250),
        Some(-250),
        Some(-10_000),
    );
}

#[test]
fn run_e_prior_snapshot_zero_total_skips_percent() {
    let tmp = tempfile::tempdir().unwrap();
    let today = Date::from_ymd(2026, 6, 15);
    let mut book = qa_open(&tmp.path().join("qa-verify-prior-zero"), today);
    let person = qa_person(&mut book, "qa-verify-prior");
    let checking = qa_account(&mut book, person, "qa-verify-checking", "checking", "USD", false);
    let june1 = Date::from_ymd(2026, 6, 1);
    let june10 = Date::from_ymd(2026, 6, 10);

    let empty_components: &[(Bucket, i64)] = &[];
    let zero = book
        .insert_imported_snapshot(june1, true, empty_components, 0)
        .unwrap();
    assert_eq!(zero.unallocated, 0);
    assert_eq!(zero.total_minor, 0);
    assert!(zero.buckets.is_empty());
    book.insert_imported_snapshot(june10, false, &[(Bucket::Cash, 50)], 50)
        .unwrap();
    let today_snap = book
        .insert_imported_snapshot(today, true, &[(Bucket::Cash, 9)], 9)
        .unwrap();
    assert_eq!(today_snap.origin, SnapshotOrigin::Imported);
    assert_eq!(today_snap.total_minor, 9);

    qa_save(&mut book, checking.id, checking.version, Some(400), today);
    let frozen = book.snapshot_on(today).unwrap().unwrap();
    assert_eq!(frozen.origin, SnapshotOrigin::Imported);
    assert_eq!(frozen.total_minor, 9);

    let briefing = book.household_briefing(None).unwrap();
    assert_eq!(briefing.live_net_worth.total_minor, 400);
    qa_assert_prior(&briefing, Some(june1), Some(0), Some(400), None);

    book.set_include_entities(false).unwrap();
    let flipped = book.household_briefing(None).unwrap();
    assert_eq!(flipped.live_net_worth.total_minor, 400);
    qa_assert_prior(&flipped, Some(june10), Some(50), Some(350), Some(70_000));
}

#[test]
fn run_e_prior_snapshot_overflow_is_checked() {
    let tmp = tempfile::tempdir().unwrap();
    let today = Date::from_ymd(2026, 6, 15);
    let mut book = qa_open(&tmp.path().join("qa-verify-prior-overflow"), today);
    book.run_txn(|tx| {
        let mut row = Map::new();
        row.insert(
            "as_of".to_string(),
            Value::from(Date::from_ymd(2026, 6, 1).to_string()),
        );
        row.insert("origin".to_string(), Value::from("imported"));
        row.insert("revised".to_string(), Value::from(false));
        row.insert("include_entities".to_string(), Value::from(true));
        row.insert("unallocated".to_string(), Value::from(i64::MAX));
        tx.insert("snapshot", row)?;
        Ok(())
    })
    .unwrap();
    let snaps = book.list_snapshots().unwrap();
    assert_eq!(snaps.len(), 1);
    assert_eq!(snaps[0].total_minor, i64::MAX);
    assert_eq!(snaps[0].unallocated, i64::MAX);
    let snapshot_id = snaps[0].id;
    book.run_txn(|tx| {
        let mut row = Map::new();
        row.insert("snapshot_id".to_string(), Value::from(snapshot_id));
        row.insert("bucket".to_string(), Value::from("cash"));
        row.insert("amount".to_string(), Value::from(1_i64));
        tx.insert("snapshot_bucket", row)?;
        Ok(())
    })
    .unwrap();
    assert_eq!(
        book.household_briefing(None).unwrap_err(),
        BookError::Money(MoneyError::Overflow)
    );
}

#[test]
fn run_e_reconciliation_missing_fx_follows_live_scope() {
    let tmp = tempfile::tempdir().unwrap();
    let today = Date::from_ymd(2026, 6, 15);
    let mut book = qa_open(&tmp.path().join("qa-verify-missing-fx"), today);
    book.upsert_currency("EUR", 2).unwrap();
    book.upsert_currency("JPY", 0).unwrap();
    let person = qa_person(&mut book, "qa-verify-fx");

    let eur_a = qa_account(&mut book, person, "qa-verify-eur-a", "checking", "EUR", false);
    let eur_b = qa_account(&mut book, person, "qa-verify-eur-b", "checking", "EUR", false);
    let eur_zero = qa_account(
        &mut book,
        person,
        "qa-verify-eur-zero",
        "checking",
        "EUR",
        false,
    );
    let eur_future = qa_account(
        &mut book,
        person,
        "qa-verify-eur-future",
        "expected_inflow",
        "EUR",
        false,
    );
    let jpy_debt = qa_account(
        &mut book,
        person,
        "qa-verify-jpy-debt",
        "credit_card",
        "JPY",
        false,
    );
    let eur_business = qa_account(
        &mut book,
        person,
        "qa-verify-eur-business",
        "checking",
        "EUR",
        true,
    );
    let eur_excluded = qa_account(
        &mut book,
        person,
        "qa-verify-eur-excluded",
        "checking",
        "EUR",
        false,
    );
    let eur_blank = qa_account(
        &mut book,
        person,
        "qa-verify-eur-blank",
        "checking",
        "EUR",
        false,
    );
    let eur_received = qa_account(
        &mut book,
        person,
        "qa-verify-eur-received",
        "expected_inflow",
        "EUR",
        false,
    );
    let eur_closed = qa_account(
        &mut book,
        person,
        "qa-verify-eur-closed",
        "checking",
        "EUR",
        false,
    );
    let jpy_zero = qa_account(
        &mut book,
        person,
        "qa-verify-jpy-zero",
        "credit_card",
        "JPY",
        false,
    );
    let usd = qa_account(&mut book, person, "qa-verify-usd", "checking", "USD", false);

    qa_save(&mut book, eur_a.id, eur_a.version, Some(11_100), today);
    qa_save(&mut book, eur_b.id, eur_b.version, Some(22_200), today);
    qa_save(&mut book, eur_zero.id, eur_zero.version, Some(0), today);
    qa_save(
        &mut book,
        eur_future.id,
        eur_future.version,
        Some(4_200),
        today,
    );
    let debt_obs = qa_save(&mut book, jpy_debt.id, jpy_debt.version, Some(500), today);
    book.close_account(jpy_debt.id, today, debt_obs.version)
        .unwrap();
    qa_save(
        &mut book,
        eur_business.id,
        eur_business.version,
        Some(33_300),
        today,
    );
    let excluded = book
        .update_account(
            eur_excluded.id,
            UpdateAccount {
                expected_version: eur_excluded.version,
                counts_toward_net_worth: Some(false),
                ..UpdateAccount::default()
            },
        )
        .unwrap();
    qa_save(&mut book, eur_excluded.id, excluded.version, Some(900), today);
    qa_save(&mut book, eur_blank.id, eur_blank.version, None, today);
    qa_save(
        &mut book,
        eur_received.id,
        eur_received.version,
        Some(8_800),
        today,
    );
    let closed_obs = qa_save(&mut book, eur_closed.id, eur_closed.version, Some(700), today);
    book.close_account(eur_closed.id, today, closed_obs.version)
        .unwrap();
    let zero_debt = qa_save(&mut book, jpy_zero.id, jpy_zero.version, Some(0), today);
    book.close_account(jpy_zero.id, today, zero_debt.version)
        .unwrap();
    qa_save(&mut book, usd.id, usd.version, Some(100), today);

    book.set_expected_inflow_detail(ExpectedInflowDetail {
        account_id: eur_future.id,
        reason: Some("qa-verify-future".into()),
        tax_year: None,
        status: ExpectedInflowStatus::Received,
        received_on: Some(today.add_days(1).unwrap()),
    })
    .unwrap();
    book.set_expected_inflow_detail(ExpectedInflowDetail {
        account_id: eur_received.id,
        reason: None,
        tax_year: None,
        status: ExpectedInflowStatus::Received,
        received_on: None,
    })
    .unwrap();

    let lot = book
        .create_property(NewProperty {
            nickname: "qa-verify-lot".into(),
            kind: "land".into(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: person,
            additional_owner_ids: Vec::new(),
            acquired_on: None,
            closed_on: None,
            value_basis: None,
            hoa_amount: None,
            hoa_cadence: None,
            property_tax_amount: None,
            property_tax_cadence: None,
            linked_loan_id: None,
            linked_policy_id: None,
            bucket: Some(Bucket::RealEstate),
            counts_toward_net_worth: Some(true),
            business: Some(false),
            notes: None,
        })
        .unwrap();

    let eur_without_business = [
        (eur_a.id, eur_a.name.as_str()),
        (eur_b.id, eur_b.name.as_str()),
        (eur_zero.id, eur_zero.name.as_str()),
        (eur_future.id, eur_future.name.as_str()),
    ];
    let eur_with_business = [
        (eur_a.id, eur_a.name.as_str()),
        (eur_b.id, eur_b.name.as_str()),
        (eur_zero.id, eur_zero.name.as_str()),
        (eur_future.id, eur_future.name.as_str()),
        (eur_business.id, eur_business.name.as_str()),
    ];
    let jpy_group = [(jpy_debt.id, jpy_debt.name.as_str())];

    book.set_include_entities(false).unwrap();
    let hidden = book.monthly_reconciliation_report(2026, 6).unwrap();
    assert_eq!(hidden.as_of, today);
    assert_eq!(hidden.missing_fx_quotes.len(), 2);
    assert_eq!(hidden.missing_fx_quotes[0].currency_code, "EUR");
    assert_eq!(hidden.missing_fx_quotes[1].currency_code, "JPY");
    qa_assert_group(&hidden, "EUR", &eur_without_business);
    qa_assert_group(&hidden, "JPY", &jpy_group);
    let hidden_live = book.live_net_worth(None, false).unwrap();
    qa_assert_fx_matches_live(&hidden, &hidden_live);
    assert!(hidden_live.gaps.iter().any(|gap| {
        gap.property_id == Some(lot.id)
            && gap.account_id.is_none()
            && gap.reason == "unknown_balance"
    }));
    assert!(hidden_live.gaps.iter().any(|gap| {
        gap.account_id == Some(eur_blank.id) && gap.reason == "unknown_balance"
    }));

    book.set_include_entities(true).unwrap();
    let shown = book.monthly_reconciliation_report(2026, 6).unwrap();
    assert_eq!(shown.missing_fx_quotes.len(), 2);
    qa_assert_group(&shown, "EUR", &eur_with_business);
    qa_assert_group(&shown, "JPY", &jpy_group);
    let shown_live = book.live_net_worth(None, true).unwrap();
    qa_assert_fx_matches_live(&shown, &shown_live);
    let shown_ids = qa_missing_quote_ids(&shown_live);
    for absent in [
        eur_excluded.id,
        eur_blank.id,
        eur_received.id,
        eur_closed.id,
        jpy_zero.id,
        usd.id,
    ] {
        assert!(!shown_ids.contains(&absent));
    }

    book.add_quote(NewQuote {
        base_code: "EUR".into(),
        quote_currency: "USD".into(),
        numerator: 110,
        denominator: 100,
        as_of: today,
    })
    .unwrap();
    let eur_quoted = book.monthly_reconciliation_report(2026, 6).unwrap();
    assert_eq!(eur_quoted.missing_fx_quotes.len(), 1);
    qa_assert_group(&eur_quoted, "JPY", &jpy_group);
    qa_assert_fx_matches_live(&eur_quoted, &book.live_net_worth(None, true).unwrap());

    book.add_quote(NewQuote {
        base_code: "JPY".into(),
        quote_currency: "USD".into(),
        numerator: 1,
        denominator: 1,
        as_of: today,
    })
    .unwrap();
    let quoted = book.monthly_reconciliation_report(2026, 6).unwrap();
    assert!(quoted.missing_fx_quotes.is_empty());
    let quoted_live = book.live_net_worth(None, true).unwrap();
    qa_assert_fx_matches_live(&quoted, &quoted_live);
    assert!(quoted_live.gaps.iter().any(|gap| {
        gap.property_id == Some(lot.id) && gap.reason == "unknown_balance"
    }));
    assert!(quoted_live
        .gaps
        .iter()
        .all(|gap| gap.reason != "missing_quote"));
}

#[test]
fn run_e_batch_balances_keep_one_observation_view() {
    let tmp = tempfile::tempdir().unwrap();
    let today = Date::from_ymd(2026, 6, 15);
    let mut book = qa_open(&tmp.path().join("qa-verify-batch-edges"), today);
    let person = qa_person(&mut book, "qa-verify-batch");
    let mut ids = Vec::new();
    for name in ["R", "Z", "U", "K", "H", "D", "A", "B"] {
        ids.push(
            qa_account(
                &mut book,
                person,
                &format!("qa-verify-{name}"),
                "checking",
                "USD",
                false,
            )
            .id,
        );
    }
    let (repeat, z, unknown, keep, hist, duplicate, late_a, late_b) = (
        ids[0], ids[1], ids[2], ids[3], ids[4], ids[5], ids[6], ids[7],
    );

    let (first, scans) = qa_measure(
        &mut book,
        vec![
            qa_set(repeat, Some(10), today, None, None),
            qa_set(repeat, Some(20), today, None, None),
            qa_set(repeat, Some(30), today, None, None),
        ],
    );
    assert_eq!(scans, 1);
    assert_eq!(first.applied_count, 3);
    qa_assert_increasing(&first.items);
    assert_eq!(first.snapshot.unwrap().total_minor, 30);
    assert_eq!(
        book.get_account_row(repeat, today).unwrap().balance_minor,
        Some(30)
    );

    let (mixed, scans) = qa_measure(
        &mut book,
        vec![
            qa_set(z, None, today, None, None),
            qa_set(z, Some(0), today, None, None),
            qa_set(unknown, Some(80), today, None, None),
            qa_set(unknown, None, today, None, None),
            qa_set(keep, Some(25), today, None, None),
        ],
    );
    assert_eq!(scans, 1);
    assert_eq!(mixed.snapshot.unwrap().total_minor, 55);
    assert_eq!(book.get_account_row(z, today).unwrap().balance_minor, Some(0));
    assert_eq!(
        book.get_account_row(unknown, today).unwrap().balance_minor,
        None
    );
    let mixed_live = book.live_net_worth(None, true).unwrap();
    assert_eq!(mixed_live.total_minor, 55);
    assert!(mixed_live.gaps.iter().any(|gap| {
        gap.account_id == Some(unknown) && gap.reason == "unknown_balance"
    }));
    assert!(mixed_live
        .gaps
        .iter()
        .all(|gap| gap.account_id != Some(z)));

    let hist_obs = qa_save(&mut book, hist, 1, Some(100), today);
    assert_eq!(
        book.snapshot_on(today).unwrap().unwrap().total_minor,
        155
    );
    let yesterday = today.add_days(-1).unwrap();
    let tomorrow = today.add_days(1).unwrap();
    let (dated, scans) = qa_measure(
        &mut book,
        vec![
            BatchBalanceItem {
                account_id: hist,
                expected_version: None,
                idempotency_key: None,
                edit: BalanceEdit::Correct {
                    amount: Some(40),
                    as_of: yesterday,
                    correction_of: hist_obs.id,
                },
            },
            qa_set(hist, Some(999), tomorrow, None, None),
        ],
    );
    assert_eq!(scans, 1);
    assert_eq!(dated.applied_count, 2);
    assert!(dated.snapshot.is_none());
    assert_eq!(
        book.snapshot_on(today).unwrap().unwrap().total_minor,
        155
    );
    assert_eq!(
        book.get_account_row(hist, today).unwrap().balance_minor,
        Some(100)
    );
    let (current, scans) = qa_measure(&mut book, vec![qa_set(hist, Some(150), today, None, None)]);
    assert_eq!(scans, 1);
    assert_eq!(current.snapshot.unwrap().total_minor, 205);

    let (confirm, scans) = qa_measure(
        &mut book,
        vec![BatchBalanceItem {
            account_id: repeat,
            expected_version: None,
            idempotency_key: None,
            edit: BalanceEdit::ConfirmUnchanged,
        }],
    );
    assert_eq!(scans, 0);
    assert_eq!(confirm.confirmed_count, 1);
    assert!(confirm.snapshot.is_none());
    assert_eq!(
        book.snapshot_on(today).unwrap().unwrap().total_minor,
        205
    );
    let confirmed = book.get_account_row(repeat, today).unwrap();
    assert_eq!(confirmed.balance_minor, Some(30));
    assert_eq!(confirmed.last_checked, Some(today));

    let key = Uuid::new_v4();
    let (keyed, scans) = qa_measure(
        &mut book,
        vec![qa_set(keep, Some(40), today, None, Some(key))],
    );
    assert_eq!(scans, 1);
    assert_eq!(keyed.applied_count, 1);
    assert_eq!(keyed.snapshot.unwrap().total_minor, 220);
    let (replay, scans) = qa_measure(
        &mut book,
        vec![qa_set(keep, Some(41), today, None, Some(key))],
    );
    assert_eq!(scans, 0);
    assert_eq!(replay.replayed_count, 1);
    assert!(replay.snapshot.is_none());
    assert_eq!(
        book.snapshot_on(today).unwrap().unwrap().total_minor,
        220
    );
    assert_eq!(
        book.get_account_row(keep, today).unwrap().balance_minor,
        Some(40)
    );

    let dup_key = Uuid::new_v4();
    let (same_batch, scans) = qa_measure(
        &mut book,
        vec![
            qa_set(duplicate, Some(7), today, None, Some(dup_key)),
            qa_set(duplicate, Some(9), today, None, Some(dup_key)),
        ],
    );
    assert_eq!(scans, 1);
    assert_eq!(same_batch.applied_count, 1);
    assert_eq!(same_batch.replayed_count, 1);
    assert_eq!(same_batch.snapshot.unwrap().total_minor, 227);
    assert_eq!(
        book.get_account_row(duplicate, today).unwrap().balance_minor,
        Some(7)
    );

    qa_save(&mut book, late_a, 1, Some(11), today);
    qa_save(&mut book, late_b, 1, Some(22), today);
    assert_eq!(
        book.snapshot_on(today).unwrap().unwrap().total_minor,
        260
    );
    let (err, scans) = qa_measure_err(
        &mut book,
        vec![
            qa_set(late_a, Some(500), today, None, None),
            qa_set(late_b, Some(700), today, None, None),
            qa_set(late_a, Some(800), today, Some(2), None),
        ],
    );
    assert_eq!(err, BookError::Conflict);
    assert_eq!(scans, 1);
    assert_eq!(
        book.get_account_row(late_a, today).unwrap().balance_minor,
        Some(11)
    );
    assert_eq!(
        book.get_account_row(late_b, today).unwrap().balance_minor,
        Some(22)
    );
    assert_eq!(
        book.snapshot_on(today).unwrap().unwrap().total_minor,
        260
    );

    let (early, scans) = qa_measure_err(
        &mut book,
        vec![qa_set(late_a, Some(900), today, Some(99), None)],
    );
    assert_eq!(early, BookError::Conflict);
    assert_eq!(scans, 0);
    assert_eq!(
        book.get_account_row(late_a, today).unwrap().balance_minor,
        Some(11)
    );
    assert_eq!(
        book.snapshot_on(today).unwrap().unwrap().total_minor,
        260
    );
}

#[test]
fn run_e_batch_balances_scan_once_across_thousands_of_rows() {
    let tmp = tempfile::tempdir().unwrap();
    let today = Date::from_ymd(2026, 6, 15);
    let mut book = qa_open(&tmp.path().join("qa-verify-batch-scan"), today);
    let person = qa_person(&mut book, "qa-verify-scan");
    let mut ids = Vec::new();
    for index in 0..5 {
        ids.push(
            qa_account(
                &mut book,
                person,
                &format!("qa-verify-scan-{index}"),
                "checking",
                "USD",
                false,
            )
            .id,
        );
    }
    qa_seed_observations(&mut book, ids[0], 3_000);

    let mut items = Vec::new();
    for round in 0..5 {
        for (index, id) in ids.iter().copied().enumerate() {
            let amount = if round == 4 {
                (index as i64 + 1) * 1_000
            } else {
                1
            };
            items.push(qa_set(id, Some(amount), today, None, None));
        }
    }
    assert_eq!(items.len(), 25);
    book.reset_attachment_blob_read_count();
    let (result, scans) = qa_measure(&mut book, items);
    assert_eq!(scans, 1);
    assert_eq!(book.attachment_blob_read_count(), 0);
    assert_eq!(result.applied_count, 25);
    qa_assert_increasing(&result.items);
    assert_eq!(result.snapshot.unwrap().total_minor, 15_000);
    assert_eq!(book.live_net_worth(None, true).unwrap().total_minor, 15_000);
    for (index, id) in ids.iter().copied().enumerate() {
        assert_eq!(
            book.get_account_row(id, today).unwrap().balance_minor,
            Some((index as i64 + 1) * 1_000)
        );
    }

    let (confirm, scans) = qa_measure(
        &mut book,
        vec![BatchBalanceItem {
            account_id: ids[0],
            expected_version: None,
            idempotency_key: None,
            edit: BalanceEdit::ConfirmUnchanged,
        }],
    );
    assert_eq!(scans, 0);
    assert_eq!(confirm.confirmed_count, 1);
    assert!(confirm.snapshot.is_none());
    assert_eq!(
        book.snapshot_on(today).unwrap().unwrap().total_minor,
        15_000
    );

    let key = Uuid::new_v4();
    let (updated, scans) = qa_measure(
        &mut book,
        vec![qa_set(ids[0], Some(7_000), today, None, Some(key))],
    );
    assert_eq!(scans, 1);
    assert_eq!(updated.snapshot.unwrap().total_minor, 21_000);
    let (replay, scans) = qa_measure(
        &mut book,
        vec![qa_set(ids[0], Some(8_000), today, None, Some(key))],
    );
    assert_eq!(scans, 0);
    assert_eq!(replay.replayed_count, 1);
    assert!(replay.snapshot.is_none());
    assert_eq!(
        book.snapshot_on(today).unwrap().unwrap().total_minor,
        21_000
    );
    assert_eq!(book.attachment_blob_read_count(), 0);
}

fn qa_onboard_person(name: &str) -> OnboardPersonInput {
    OnboardPersonInput {
        legal_name: format!("{name} Legal"),
        preferred_name: name.to_string(),
        kind: "adult".to_string(),
        color: None,
        relationship: None,
        dob: None,
        phone: None,
        email: None,
        address: None,
        tax_id: None,
        tax_id_kind: None,
    }
}

fn qa_onboard_property(nickname: &str, kind: &str, value: i64) -> OnboardPropertyInput {
    OnboardPropertyInput {
        nickname: nickname.to_string(),
        kind: kind.to_string(),
        owner_indices: vec![0],
        owner_person_ids: Vec::new(),
        street: None,
        locality: None,
        region: None,
        postal_code: None,
        country: None,
        acquired_on: None,
        value_basis: None,
        hoa_amount: None,
        hoa_cadence: None,
        property_tax_amount: None,
        property_tax_cadence: None,
        bucket: Some(Bucket::RealEstate),
        counts_toward_net_worth: Some(true),
        business: Some(false),
        notes: None,
        initial_value_minor: Some(value),
        value_as_of: None,
    }
}

fn qa_onboard_vehicle(nickname: &str, value: i64, miles: i64) -> OnboardVehicleInput {
    OnboardVehicleInput {
        nickname: nickname.to_string(),
        owner_index: Some(0),
        owner_person_id: None,
        year: None,
        make: None,
        model: None,
        plate: None,
        plate_region: None,
        bucket: Some(Bucket::OtherAsset),
        counts_toward_net_worth: Some(false),
        business: Some(false),
        notes: None,
        initial_value_minor: Some(value),
        value_as_of: None,
        initial_odometer_miles: Some(miles),
        odometer_as_of: None,
    }
}

fn qa_onboard_loyalty(name: &str, kind: &str, balance: i64) -> OnboardLoyaltyInput {
    OnboardLoyaltyInput {
        name: name.to_string(),
        kind: kind.to_string(),
        unit: "points".to_string(),
        owner_indices: vec![0],
        owner_person_ids: Vec::new(),
        expiration_policy: None,
        next_expiration_on: None,
        next_expiration_amount: None,
        notes: None,
        initial_balance: Some(balance),
        balance_as_of: None,
    }
}

fn qa_onboard_account(name: &str, balance: i64) -> OnboardAccountInput {
    OnboardAccountInput {
        name: name.to_string(),
        kind: "checking".to_string(),
        subtype: None,
        owner_indices: vec![0],
        owners: Vec::new(),
        currency: "USD".to_string(),
        bucket: Some(Bucket::Cash),
        counts_toward_net_worth: Some(true),
        opened_on: None,
        credit_limit: None,
        annual_fee: None,
        due_day: None,
        statement_close_day: None,
        login_url: None,
        login_username: None,
        notes: None,
        secret_note: None,
        last4: None,
        business: Some(false),
        initial_balance_minor: Some(balance),
        balance_as_of: None,
    }
}

#[test]
fn run_e_onboard_household_recorded_at_is_strictly_increasing() {
    let tmp = tempfile::tempdir().unwrap();
    let today = Date::from_ymd(2026, 6, 15);
    let mut book = qa_open(&tmp.path().join("qa-verify-onboard-seq"), today);
    let result = book
        .onboard_household(OnboardHouseholdRequest {
            currencies: Vec::new(),
            settings: None,
            people: vec![qa_onboard_person("qa-verify-onboard")],
            properties: vec![
                qa_onboard_property("qa-verify-home", "primary_residence", 1_000_000),
                qa_onboard_property("qa-verify-land", "land", 2_000_000),
            ],
            vehicles: vec![
                qa_onboard_vehicle("qa-verify-car-a", 50_000, 111),
                qa_onboard_vehicle("qa-verify-car-b", 60_000, 222),
            ],
            loyalty_programs: vec![
                qa_onboard_loyalty("qa-verify-card", "card_program", 100),
                qa_onboard_loyalty("qa-verify-air", "airline", 250),
            ],
            accounts: vec![
                qa_onboard_account("qa-verify-chk-a", 300_000),
                qa_onboard_account("qa-verify-chk-b", 400_000),
            ],
            create_initial_snapshot: true,
        })
        .unwrap();

    let snapshot = result.snapshot.unwrap();
    assert_eq!(snapshot.total_minor, 3_700_000);
    assert_eq!(result.people.len(), 1);
    assert_eq!(result.people[0].preferred_name, "qa-verify-onboard");

    let home = result
        .properties
        .iter()
        .find(|row| row.nickname == "qa-verify-home")
        .unwrap();
    let land = result
        .properties
        .iter()
        .find(|row| row.nickname == "qa-verify-land")
        .unwrap();
    assert_eq!(home.value_minor, Some(1_000_000));
    assert_eq!(land.value_minor, Some(2_000_000));
    let home_vals = book.list_property_values(home.id, None).unwrap();
    let land_vals = book.list_property_values(land.id, None).unwrap();
    assert_eq!(home_vals.len(), 1);
    assert_eq!(land_vals.len(), 1);
    assert_eq!(home_vals[0].amount_minor, Some(1_000_000));
    assert_eq!(land_vals[0].amount_minor, Some(2_000_000));
    assert_eq!(land_vals[0].recorded_at, home_vals[0].recorded_at + 1);

    let car_a = result
        .vehicles
        .iter()
        .find(|row| row.nickname == "qa-verify-car-a")
        .unwrap();
    let car_b = result
        .vehicles
        .iter()
        .find(|row| row.nickname == "qa-verify-car-b")
        .unwrap();
    assert!(!car_a.counts_toward_net_worth);
    assert!(!car_b.counts_toward_net_worth);
    assert_eq!(car_a.value_minor, Some(50_000));
    assert_eq!(car_b.value_minor, Some(60_000));
    assert_eq!(car_a.current_odometer_miles, Some(111));
    assert_eq!(car_b.current_odometer_miles, Some(222));
    let car_a_vals = book.list_vehicle_values(car_a.id, None).unwrap();
    let car_b_vals = book.list_vehicle_values(car_b.id, None).unwrap();
    assert_eq!(car_b_vals[0].recorded_at, car_a_vals[0].recorded_at + 1);
    assert_eq!(car_a_vals[0].amount_minor, Some(50_000));
    assert_eq!(car_b_vals[0].amount_minor, Some(60_000));
    let car_a_miles = book.list_vehicle_odometers(car_a.id, None).unwrap();
    let car_b_miles = book.list_vehicle_odometers(car_b.id, None).unwrap();
    assert_eq!(car_a_miles[0].miles, 111);
    assert_eq!(car_b_miles[0].miles, 222);
    assert_eq!(
        car_b_miles[0].recorded_at,
        car_a_miles[0].recorded_at + 1
    );

    let card = result
        .loyalty_programs
        .iter()
        .find(|row| row.name == "qa-verify-card")
        .unwrap();
    let air = result
        .loyalty_programs
        .iter()
        .find(|row| row.name == "qa-verify-air")
        .unwrap();
    assert_eq!(card.balance, Some(100));
    assert_eq!(air.balance, Some(250));
    let card_obs = book.list_loyalty_observations(card.id, None).unwrap();
    let air_obs = book.list_loyalty_observations(air.id, None).unwrap();
    assert_eq!(card_obs[0].balance, Some(100));
    assert_eq!(air_obs[0].balance, Some(250));
    assert_eq!(air_obs[0].recorded_at, card_obs[0].recorded_at + 1);

    let chk_a = result
        .accounts
        .iter()
        .find(|row| row.name == "qa-verify-chk-a")
        .unwrap();
    let chk_b = result
        .accounts
        .iter()
        .find(|row| row.name == "qa-verify-chk-b")
        .unwrap();
    assert_eq!(chk_a.balance_minor, Some(300_000));
    assert_eq!(chk_b.balance_minor, Some(400_000));
    let chk_a_obs = book.list_balance_observations(chk_a.id, None).unwrap();
    let chk_b_obs = book.list_balance_observations(chk_b.id, None).unwrap();
    assert_eq!(chk_a_obs[0].amount_minor, Some(300_000));
    assert_eq!(chk_b_obs[0].amount_minor, Some(400_000));
    assert_eq!(chk_b_obs[0].recorded_at, chk_a_obs[0].recorded_at + 1);
}

#[test]
fn update_account_login_url_and_username_lifecycle_and_validation() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-verify-account-login-url");
    let mut book = open_migrated_book(&dir, "qa-verify-account-login", Date::from_ymd(2026, 7, 3));
    let person = add_adult(&mut book, "qa-verify-acct-owner");

    // Account created with no login row initially.
    let acc = book
        .create_account(NewAccount {
            name: "qa-verify-checking".into(),
            kind: "checking".into(),
            subtype: None,
            currency: "USD".into(),
            primary_owner_id: person.id,
            additional_owner_ids: vec![],
            bucket: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: Some(false),
            credit_limit: None,
            annual_fee: None,
            due_day: None,
            statement_close_day: None,
        })
        .unwrap();
    assert_eq!(acc.login_url, None);
    assert_eq!(acc.login_username, None);

    // Rejects non-HTTP(S) URLs.
    assert_eq!(
        book.update_account(
            acc.id,
            UpdateAccount {
                expected_version: acc.version,
                login_url: Patch::Set("javascript:alert(1)".into()),
                ..Default::default()
            }
        )
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );

    // Setting login_url creates a linked login row and persists the URL.
    let with_url = book
        .update_account(
            acc.id,
            UpdateAccount {
                expected_version: acc.version,
                login_url: Patch::Set("https://bank.example.com/login".into()),
                login_username: Patch::Set("qa-verify-user".into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(
        with_url.login_url.as_deref(),
        Some("https://bank.example.com/login")
    );
    assert_eq!(with_url.login_username.as_deref(), Some("qa-verify-user"));

    // Updating login_url preserves existing login_username, and clearing clears only url.
    let updated_url = book
        .update_account(
            acc.id,
            UpdateAccount {
                expected_version: with_url.version,
                login_url: Patch::Set("https://bank.example.com/v2".into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(
        updated_url.login_url.as_deref(),
        Some("https://bank.example.com/v2")
    );
    assert_eq!(
        updated_url.login_username.as_deref(),
        Some("qa-verify-user")
    );

    let cleared = book
        .update_account(
            acc.id,
            UpdateAccount {
                expected_version: updated_url.version,
                login_url: Patch::Clear,
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(cleared.login_url, None);
    assert_eq!(cleared.login_username.as_deref(), Some("qa-verify-user"));
}
