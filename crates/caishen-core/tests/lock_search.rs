use caishen_core::*;
use serde_json::{json, Map, Value};

fn json_row(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        _ => panic!("expected JSON object row"),
    }
}

fn open_migrated_book(today: Date) -> (tempfile::TempDir, std::path::PathBuf, Book) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("qa-verify-lock-search");
    let mut book = Book::create(
        &path,
        &book_schema(),
        "correct-horse",
        "correct-horse",
        true,
        "America/Chicago",
    )
    .unwrap();
    book.migrate().unwrap();
    book.set_today_override(Some(today));
    (dir, path, book)
}

#[test]
fn lock_closes_handle_releases_file_lock_and_rejects_queries() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, path, mut book) = open_migrated_book(today);

    let person_id = book
        .run_txn(|tx| {
            let p = tx.insert(
                "person",
                json_row(json!({
                    "legal_name": "qa-verify-legal",
                    "preferred_name": "qa-verify-owner",
                    "kind": "adult",
                    "archived": false
                })),
            )?;
            Ok(p.values.get("id").and_then(Value::as_i64).unwrap())
        })
        .unwrap();
    let acc_id = book
        .run_txn(|tx| {
            let a = tx.insert(
                "account",
                json_row(json!({
                    "name": "qa-verify-checking",
                    "kind": "checking",
                    "currency": "USD",
                    "opened_on": "2026-01-01",
                    "counts_toward_net_worth": true,
                    "bucket": "cash",
                    "business": false,
                    "version": 1
                })),
            )?;
            let id = a.values.get("id").and_then(Value::as_i64).unwrap();
            tx.insert(
                "account_owner",
                json_row(json!({
                    "account_id": id,
                    "person_id": person_id,
                    "position": 0,
                    "share_weight": 1
                })),
            )?;
            Ok(id)
        })
        .unwrap();

    // While unlocked, another opener fails with BookBusy.
    assert_eq!(
        Book::open(&path, "correct-horse").err(),
        Some(BookError::BookBusy)
    );

    // Lock the book (matches PLAN.md signature `Book::lock(&mut self)`).
    book.lock();

    // Every query and write returns BookError::Locked.
    assert_eq!(book.search("qa-verify").err(), Some(BookError::Locked));
    assert_eq!(
        book.footer(RegisterFilter::default()).err(),
        Some(BookError::Locked)
    );
    assert_eq!(book.needs_review(today).err(), Some(BookError::Locked));
    assert_eq!(
        book.save_balance(SaveBalance {
            account_id: acc_id,
            expected_version: 1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::ConfirmUnchanged,
        })
        .err(),
        Some(BookError::Locked)
    );

    // Prove the Kit handle was truly closed and dropped by reopening the same directory.
    let reopened = Book::open(&path, "correct-horse").unwrap();
    assert!(!reopened.search("qa-verify-owner").unwrap().is_empty());
    reopened.close().unwrap();
}

#[test]
fn search_finds_allowed_sources_only_and_never_matches_secrets() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, _path, mut book) = open_migrated_book(today);

    book.run_txn(|tx| {
        let person = tx.insert(
            "person",
            json_row(json!({
                "legal_name": "qa-verify-legal-name",
                "preferred_name": "qa-verify-preferred-ไฉ่ซิง",
                "kind": "adult",
                "dob": "1990-01-01",
                "tax_id": "999-00-1234-secret-ssn",
                "tax_id_kind": "ssn",
                "archived": false
            })),
        )?;
        let person_id = person.values.get("id").and_then(Value::as_i64).unwrap();

        tx.insert("education_profile", json_row(json!({
            "person_id": person_id, "school_name": "qa-verify-school",
            "portal_password": "qa-verify-hidden-portal"
        })))?;
        tx.insert("education_funding", json_row(json!({
            "person_id": person_id, "recorded_on": "2026-01-01", "kind": "grant",
            "amount_minor": 1, "currency_code": "USD", "title": "qa-verify-search-funding",
            "source_or_institution": "qa-verify-search-source", "academic_term": "qa-verify-search-term",
            "notes": "qa-verify-search-notes"
        })))?;
        let year = tx.insert("tax_year", json_row(json!({"year": 2026})))?;
        tx.insert("tax_payment", json_row(json!({
            "tax_year_id": year.values["id"], "paid_on": "2026-01-01", "amount": 1,
            "processor_name": "qa-verify-search-processor", "site_url": "https://example.com/qa-verify-search",
            "notes": "qa-verify-search-notes", "confirmation_number": "qa-verify-hidden-confirmation",
            "eft_number": "qa-verify-hidden-eft"
        })))?;

        let inst = tx.insert(
            "institution",
            json_row(json!({
                "name": "qa-verify-credit-union"
            })),
        )?;
        let inst_id = inst.values.get("id").and_then(Value::as_i64).unwrap();

        let login = tx.insert(
            "login",
            json_row(json!({
                "institution_id": inst_id,
                "person_id": person_id,
                "username": "qa-verify-user",
                "password": "qa-verify-secret-password-xyz",
                "url": "https://example.invalid",
                "last4": "8899"
            })),
        )?;
        let login_id = login.values.get("id").and_then(Value::as_i64).unwrap();

        tx.insert(
            "login_secret",
            json_row(json!({
                "login_id": login_id,
                "label": "qa-verify-pin-label",
                "secret": "qa-verify-extra-secret-pin-7777"
            })),
        )?;

        tx.insert(
            "account",
            json_row(json!({
                "name": "qa-verify-rewards-card",
                "kind": "credit_card",
                "institution_id": inst_id,
                "login_id": login_id,
                "currency": "USD",
                "opened_on": "2026-01-01",
                "counts_toward_net_worth": true,
                "bucket": "liability",
                "business": false,
                "notes": "qa-verify-ordinary-note-autopay-ok",
                "secret_note": "qa-verify-secret-scratch-token-4444",
                "version": 1,
                "last4": "4242"
            })),
        )?;

        Ok(())
    })
    .unwrap();

    // Empty/whitespace queries return no hits.
    assert!(book.search("").unwrap().is_empty());
    assert!(book.search("   ").unwrap().is_empty());

    let hits = book.search("qa-verify-search").unwrap();
    let expected = [
        ("education_funding", "academic_term"), ("education_funding", "notes"),
        ("education_funding", "source_or_institution"), ("education_funding", "title"),
        ("tax_payment", "notes"), ("tax_payment", "processor_name"), ("tax_payment", "site_url"),
    ];
    assert_eq!(hits.len(), expected.len());
    for (hit, (table, field)) in hits.iter().zip(expected) {
        assert_eq!((&*hit.table, &*hit.field), (table, field));
        assert!(hit.record_id > 0);
        assert_eq!(hit.label, if table == "tax_payment" { "qa-verify-search-processor" } else { "qa-verify-search-funding" });
    }
    for secret in ["qa-verify-hidden-portal", "qa-verify-hidden-confirmation", "qa-verify-hidden-eft"] {
        assert!(book.search(secret).unwrap().is_empty());
    }
    // Allowed sources ARE found (case-insensitive + Unicode).
    let pref_hits = book.search("PREFERRED-ไฉ่ซิง").unwrap();
    assert!(pref_hits
        .iter()
        .any(|h| h.table == "person" && h.field == "preferred_name"));

    let inst_hits = book.search("credit-union").unwrap();
    assert!(inst_hits
        .iter()
        .any(|h| h.table == "institution" && h.field == "name"));

    let note_hits = book.search("ordinary-note-autopay").unwrap();
    assert!(note_hits
        .iter()
        .any(|h| h.table == "account" && h.field == "notes"));

    let acc_last4_hits = book.search("4242").unwrap();
    assert!(acc_last4_hits
        .iter()
        .any(|h| h.table == "account" && h.field == "last4"));

    let login_last4_hits = book.search("8899").unwrap();
    assert!(login_last4_hits
        .iter()
        .any(|h| h.table == "login" && h.field == "last4"));

    // Secrets MUST NEVER be found.
    assert!(book.search("secret-password-xyz").unwrap().is_empty());
    assert!(book.search("extra-secret-pin-7777").unwrap().is_empty());
    assert!(book.search("999-00-1234-secret-ssn").unwrap().is_empty());
    assert!(book.search("1990-01-01").unwrap().is_empty());
    assert!(book.search("secret-scratch-token-4444").unwrap().is_empty());
}

#[test]
fn secret_note_move_makes_findable_and_delete_removes_from_search() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, _path, mut book) = open_migrated_book(today);
    let session = Session::new();

    let (acc_move, acc_delete) = book
        .run_txn(|tx| {
            let a1 = tx.insert(
                "account",
                json_row(json!({
                    "name": "qa-verify-card-move",
                    "kind": "credit_card",
                    "currency": "USD",
                    "counts_toward_net_worth": true,
                    "bucket": "liability",
                    "business": false,
                    "secret_note": "qa-verify-moveable-memo",
                    "version": 1
                })),
            )?;
            let a2 = tx.insert(
                "account",
                json_row(json!({
                    "name": "qa-verify-card-delete",
                    "kind": "credit_card",
                    "currency": "USD",
                    "counts_toward_net_worth": true,
                    "bucket": "liability",
                    "business": false,
                    "secret_note": "qa-verify-deletable-secret",
                    "version": 1
                })),
            )?;
            Ok((
                a1.values.get("id").and_then(Value::as_i64).unwrap(),
                a2.values.get("id").and_then(Value::as_i64).unwrap(),
            ))
        })
        .unwrap();

    // Initially neither secret note is findable.
    assert!(book.search("moveable-memo").unwrap().is_empty());
    assert!(book.search("deletable-secret").unwrap().is_empty());

    // Move acc_move's secret_note into ordinary notes -> now findable, secret_note cleared, session recorded.
    book.move_secret_note_to_notes(acc_move, Some(&session))
        .unwrap();
    assert_eq!(session.len(), 1);
    let moved_hits = book.search("moveable-memo").unwrap();
    assert_eq!(moved_hits.len(), 1);
    assert_eq!(moved_hits[0].table, "account");
    assert_eq!(moved_hits[0].field, "notes");
    assert_eq!(
        book.account_notes(acc_move).unwrap(),
        (Some("qa-verify-moveable-memo".to_string()), None)
    );

    // Deleting ordinary notes removes it from search.
    book.update_account_notes(acc_move, None, Some(&session))
        .unwrap();
    assert!(book.search("moveable-memo").unwrap().is_empty());

    // Directly deleting secret_note clears it and keeps it unfindable.
    book.delete_secret_note(acc_delete, Some(&session)).unwrap();
    assert_eq!(book.account_notes(acc_delete).unwrap(), (None, None));
    assert!(book.search("deletable-secret").unwrap().is_empty());

    // Undo restores the deleted secret note cleanly via Session::note_edit.
    assert!(matches!(
        book.undo_last(&session).unwrap(),
        UndoOutcome::Undone(_)
    ));
    assert_eq!(
        book.account_notes(acc_delete).unwrap(),
        (None, Some("qa-verify-deletable-secret".to_string()))
    );
    // Still unfindable in search after undo restored it to secret_note!
    assert!(book.search("deletable-secret").unwrap().is_empty());
}

#[test]
fn secret_columns_are_absent_from_register_filter_field_names_and_rejected() {
    let secret_cols = ["dob", "tax_id", "password", "secret", "secret_note"];

    for (register, fields) in RegisterFilter::all_field_names() {
        for secret in secret_cols {
            assert!(
                !fields.contains(&secret),
                "secret column {secret} must not appear in RegisterFilter fields for {register}"
            );
        }
    }

    assert_eq!(
        RegisterFilter::validate_field("person", "dob"),
        Err(BookError::SecretFieldNotFilterable)
    );
    assert_eq!(
        RegisterFilter::validate_field("person", "tax_id"),
        Err(BookError::SecretFieldNotFilterable)
    );
    assert_eq!(
        RegisterFilter::validate_field("login", "password"),
        Err(BookError::SecretFieldNotFilterable)
    );
    assert_eq!(
        RegisterFilter::validate_field("login_secret", "secret"),
        Err(BookError::SecretFieldNotFilterable)
    );
    assert_eq!(
        RegisterFilter::validate_field("account", "secret_note"),
        Err(BookError::SecretFieldNotFilterable)
    );
    assert!(RegisterFilter::validate_field("account", "last4").is_ok());
    assert!(RegisterFilter::validate_field("account", "notes").is_ok());

    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, _path, book) = open_migrated_book(today);
    let bad_filter = RegisterFilter {
        filter_field: Some("secret_note".to_string()),
        ..Default::default()
    };
    assert_eq!(
        book.footer(bad_filter).err(),
        Some(BookError::SecretFieldNotFilterable)
    );
    let bad_sort = RegisterFilter {
        sort_by: Some("secret_note".to_string()),
        ..Default::default()
    };
    assert_eq!(
        book.footer(bad_sort).err(),
        Some(BookError::SecretFieldNotFilterable)
    );
}
