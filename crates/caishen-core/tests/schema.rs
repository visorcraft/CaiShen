use caishen_core::*;
use serde_json::{json, Map, Value};

fn json_row(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        _ => panic!("expected JSON object row"),
    }
}

#[test]
fn migrate_rejects_negative_limit_restricts_person_delete_and_hides_kit_tables() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("qa-verify-schema");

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

    assert_eq!(
        book.applied_migration_versions().unwrap(),
        (1..=SCHEMA_VERSION).collect::<Vec<_>>()
    );
    assert_eq!(book.time_zone(), "America/Chicago");

    // Verify USD currency and default book_settings were seeded.
    book.read_txn(|tx| {
        let usd = tx.get_by_pk("currency", &json!("USD"))?.expect("USD seeded");
        assert_eq!(usd.values.get("scale").and_then(Value::as_i64), Some(2));

        let settings = tx
            .get_by_pk("book_settings", &json!(1))?
            .expect("book_settings seeded");
        assert_eq!(
            settings.values.get("reporting_currency").and_then(Value::as_str),
            Some("USD")
        );
        assert_eq!(
            settings.values.get("time_zone").and_then(Value::as_str),
            Some("America/Chicago")
        );
        assert_eq!(settings.values.get("fresh_days").and_then(Value::as_i64), Some(14));
        assert_eq!(settings.values.get("aging_days").and_then(Value::as_i64), Some(30));
        assert_eq!(settings.values.get("idle_minutes").and_then(Value::as_i64), Some(5));
        assert_eq!(
            settings.values.get("include_entities").and_then(Value::as_bool),
            Some(true)
        );
        Ok(())
    })
    .unwrap();

    // Insert a person, a valid credit card, and an account_owner row.
    let (person_id, card_id) = book
        .run_txn(|tx| {
            let person = tx.insert(
                "person",
                json_row(json!({
                    "legal_name": "qa-verify-adult-legal",
                    "preferred_name": "qa-verify-adult",
                    "kind": "adult",
                    "color": "#2D7FF9",
                    "archived": false
                })),
            )?;
            let person_id = person.values.get("id").and_then(Value::as_i64).unwrap();

            let card = tx.insert(
                "account",
                json_row(json!({
                    "name": "qa-verify-card",
                    "kind": "credit_card",
                    "currency": "USD",
                    "counts_toward_net_worth": true,
                    "bucket": "liability",
                    "business": false,
                    "version": 1,
                    "last4": "4242",
                    "credit_limit": 500_000,
                    "annual_fee": 10_000,
                    "due_day": 15,
                    "autopay_kind": "statement"
                })),
            )?;
            let card_id = card.values.get("id").and_then(Value::as_i64).unwrap();

            tx.insert(
                "account_owner",
                json_row(json!({
                    "account_id": card_id,
                    "person_id": person_id,
                    "position": 0,
                    "share_weight": 1
                })),
            )?;

            Ok((person_id, card_id))
        })
        .unwrap();

    // Credit limit of 0 is allowed (SPEC section 8: stored and shown, utilization blank).
    book.run_txn(|tx| {
        tx.insert(
            "account",
            json_row(json!({
                "name": "qa-verify-zero-limit-card",
                "kind": "credit_card",
                "currency": "USD",
                "counts_toward_net_worth": true,
                "bucket": "liability",
                "business": false,
                "version": 1,
                "credit_limit": 0
            })),
        )?;
        Ok(())
    })
    .unwrap();

    // Negative credit_limit must be rejected by check constraint.
    let neg_limit = book.run_txn(|tx| {
        tx.insert(
            "account",
            json_row(json!({
                "name": "qa-verify-bad-limit",
                "kind": "credit_card",
                "currency": "USD",
                "counts_toward_net_worth": true,
                "bucket": "liability",
                "business": false,
                "version": 1,
                "credit_limit": -100
            })),
        )?;
        Ok(())
    });
    assert_eq!(
        neg_limit.err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );

    // Negative annual_fee must be rejected by check constraint.
    let neg_fee = book.run_txn(|tx| {
        tx.insert(
            "account",
            json_row(json!({
                "name": "qa-verify-bad-fee",
                "kind": "credit_card",
                "currency": "USD",
                "counts_toward_net_worth": true,
                "bucket": "liability",
                "business": false,
                "version": 1,
                "annual_fee": -50
            })),
        )?;
        Ok(())
    });
    assert_eq!(
        neg_fee.err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );

    // Invalid account kind must be rejected by enum constraint.
    let bad_kind = book.run_txn(|tx| {
        tx.insert(
            "account",
            json_row(json!({
                "name": "qa-verify-bad-kind",
                "kind": "unknown_kind",
                "currency": "USD",
                "counts_toward_net_worth": true,
                "bucket": "cash",
                "business": false,
                "version": 1
            })),
        )?;
        Ok(())
    });
    assert_eq!(
        bad_kind.err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );

    // Duplicate (account_id, person_id) on account_owner must be rejected.
    let dup_owner = book.run_txn(|tx| {
        tx.insert(
            "account_owner",
            json_row(json!({
                "account_id": card_id,
                "person_id": person_id,
                "position": 1,
                "share_weight": 1
            })),
        )?;
        Ok(())
    });
    assert_eq!(
        dup_owner.err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Duplicate))
    );

    // Deleting a person referenced by account_owner must be refused (FK restrict).
    let del_person = book.run_txn(|tx| tx.delete("person", &json!(person_id)));
    assert_eq!(del_person.err(), Some(BookError::PersonInUse));

    // __kit_schema_migrations and all __kit_* / internal tables must not appear in register_names.
    let registers = book.register_names().unwrap();
    assert!(!registers.iter().any(|name| name.starts_with("__kit_")));
    assert!(!registers.iter().any(|name| name == "__kit_schema_migrations"));
    assert!(!registers.iter().any(|name| name == "proof_note"));
    assert!(!registers.iter().any(|name| name == "idempotency_key"));
    assert!(registers.iter().any(|name| name == "account"));
    assert!(registers.iter().any(|name| name == "person"));
    assert!(registers.iter().any(|name| name == "snapshot"));

    book.close().unwrap();
}

#[test]
fn upgrade_from_task_2_proof_book_adds_v2_tables_and_is_idempotent() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("qa-verify-upgrade");

    // Step 1: create a Task 2 book using proof_schema() only.
    let mut legacy = Book::create(
        &path,
        &proof_schema(),
        "correct-horse",
        "correct-horse",
        true,
        "America/Chicago",
    )
    .unwrap();
    legacy.insert_proof_note("qa-verify-upgrade-note").unwrap();
    legacy.close().unwrap();

    // Step 2: reopen and run Book::migrate() to apply migration v2.
    let mut upgraded = Book::open(&path, "correct-horse").unwrap();
    assert!(upgraded.register_names().unwrap().is_empty());

    upgraded.migrate().unwrap();
    assert_eq!(
        upgraded.applied_migration_versions().unwrap(),
        (1..=SCHEMA_VERSION).collect::<Vec<_>>()
    );
    assert_eq!(upgraded.proof_note().unwrap(), "qa-verify-upgrade-note");

    // Confirm v2 tables exist and work, and USD + book_settings are seeded.
    upgraded
        .run_txn(|tx| {
            let usd = tx.get_by_pk("currency", &json!("USD"))?;
            assert!(usd.is_some());
            let settings = tx.get_by_pk("book_settings", &json!(1))?;
            assert!(settings.is_some());

            tx.insert(
                "person",
                json_row(json!({
                    "legal_name": "qa-verify-upgraded-person",
                    "preferred_name": "qa-verify-upgraded",
                    "kind": "adult",
                    "archived": false
                })),
            )?;
            Ok(())
        })
        .unwrap();

    // Step 3: calling migrate() again is idempotent.
    upgraded.migrate().unwrap();
    assert_eq!(
        upgraded.applied_migration_versions().unwrap(),
        (1..=SCHEMA_VERSION).collect::<Vec<_>>()
    );
    assert_eq!(upgraded.proof_note().unwrap(), "qa-verify-upgrade-note");
    upgraded.close().unwrap();

    // Step 4: reopen after upgrade and verify persisted schema + rows.
    let reopened = Book::open(&path, "correct-horse").unwrap();
    assert_eq!(
        reopened.applied_migration_versions().unwrap(),
        (1..=SCHEMA_VERSION).collect::<Vec<_>>()
    );
    assert_eq!(reopened.proof_note().unwrap(), "qa-verify-upgrade-note");
    let registers = reopened.register_names().unwrap();
    assert!(registers.iter().any(|name| name == "account"));
    assert!(!registers.iter().any(|name| name.starts_with("__kit_")));
    reopened.close().unwrap();
}

#[test]
fn secret_columns_are_encrypted_non_indexable_and_excluded_from_filters() {
    let schema = book_schema();

    // Check every table has strictly increasing column ids starting at 1.
    for table in &schema.tables {
        for (expected_id, col) in (1u32..).zip(table.columns.iter()) {
            assert_eq!(
                col.id, expected_id,
                "table {} column {} should have sequential id {}",
                table.name, col.name, expected_id
            );

            // Low-entropy secret columns must NEVER be encrypted_indexable.
            if col.encrypted {
                assert!(
                    !col.encrypted_indexable,
                    "secret column {}.{} must not be encrypted_indexable",
                    table.name, col.name
                );
                assert!(
                    is_secret_column(&table.name, &col.name),
                    "encrypted column {}.{} must be marked secret in metadata",
                    table.name, col.name
                );
                assert!(
                    !filterable_columns(&table.name).contains(&col.name.as_str()),
                    "secret column {}.{} must not be filterable",
                    table.name, col.name
                );
            }
        }
    }

    // Verify required encrypted non-indexable columns explicitly.
    let required_secrets = [
        ("person", "dob"),
        ("person", "tax_id"),
        ("login", "password"),
        ("login_secret", "secret"),
        ("account", "secret_note"),
    ];
    for (table_name, col_name) in required_secrets {
        let table = schema.table(table_name).expect("table exists");
        let col = table.column(col_name).expect("column exists");
        assert!(col.encrypted, "{table_name}.{col_name} must be encrypted");
        assert!(
            !col.encrypted_indexable,
            "{table_name}.{col_name} must not be encrypted_indexable"
        );
    }

    // Verify no UniqueConstraint directly on encrypted person.tax_id.
    let person = schema.table("person").unwrap();
    assert!(
        !person
            .unique_constraints
            .iter()
            .any(|uq| uq.columns.iter().any(|c| c == "tax_id")),
        "person.tax_id must not have a UniqueConstraint bitmap index on the secret"
    );

    // Verify last4 is ordinary non-secret indexed text on account and login.
    for table_name in ["account", "login"] {
        let table = schema.table(table_name).unwrap();
        let last4 = table.column("last4").expect("last4 column");
        assert!(!last4.encrypted);
        assert!(!last4.encrypted_indexable);
        assert!(!is_secret_column(table_name, "last4"));
        assert!(filterable_columns(table_name).contains(&"last4"));
        assert!(
            table
                .indexes
                .iter()
                .any(|idx| idx.columns == vec!["last4".to_string()]),
            "{table_name}.last4 must have an ordinary non-secret index"
        );
    }

    // Verify account.kind covers the full 15-kind spec set.
    let account = schema.table("account").unwrap();
    let kind_col = account.column("kind").unwrap();
    let enum_vals = kind_col.enum_values.as_ref().expect("account.kind enum");
    assert_eq!(enum_vals.len(), 15);
    for expected in ACCOUNT_KINDS {
        assert!(
            enum_vals.iter().any(|v| v == expected),
            "missing account kind {expected}"
        );
    }
}
