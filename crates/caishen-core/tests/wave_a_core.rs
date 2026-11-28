use std::fs;
use std::path::Path;

use caishen_core::*;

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
    assert_eq!(SCHEMA_VERSION, 18);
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
            record_id: Some("3".into()),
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
