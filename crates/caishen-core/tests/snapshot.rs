use caishen_core::*;
use serde_json::{json, Map, Value};

fn open_migrated_book(today: Date) -> (tempfile::TempDir, Book) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("qa-verify-snapshot");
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
    (dir, book)
}

fn add_person(book: &mut Book, name: &str, kind: &str) -> i64 {
    book.create_person(NewPerson {
        legal_name: format!("{name}-legal"),
        preferred_name: name.to_string(),
        kind: kind.to_string(),
        color: Some("#2D7FF9".to_string()),
        relationship: None,
    })
    .unwrap()
    .id
}

#[test]
fn stacked_buckets_preserve_imported_unallocated_and_zero_computed_unallocated() {
    let past = Date::from_ymd(2026, 1, 31);
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = add_person(&mut book, "qa-verify-nw-owner", "adult");

    // Imported snapshot with Cash 10000, Invested 20000, Retirement 30000, Liability -5000,
    // recorded total 57500 -> unallocated = 2500, real_estate absent (not forced to 0).
    let imported = book
        .insert_imported_snapshot(
            past,
            true,
            &[
                (Bucket::Cash, 1_000_000),
                (Bucket::Invested, 2_000_000),
                (Bucket::Retirement, 3_000_000),
                (Bucket::Liability, -500_000),
            ],
            5_750_000,
        )
        .unwrap();
    assert_eq!(imported.origin, SnapshotOrigin::Imported);
    assert_eq!(imported.unallocated, 250_000);
    assert_eq!(imported.total_minor, 5_750_000);
    assert!(!imported.buckets.iter().any(|(b, _)| b == "real_estate"));

    // Add live accounts & property on today -> computed snapshot has unallocated == 0.
    let cash = book
        .create_account(NewAccount {
            name: "qa-verify-cash".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: p1,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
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
            business: None,
        })
        .unwrap();
    book.save_balance(SaveBalance {
        account_id: cash.id,
        expected_version: cash.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(1_200_000),
            as_of: today,
        },
    })
    .unwrap();

    let all = book.list_snapshots().unwrap();
    assert_eq!(all.len(), 2);
    assert_eq!(all[0].as_of, past);
    assert_eq!(all[0].unallocated, 250_000);
    assert_eq!(all[1].as_of, today);
    assert_eq!(all[1].origin, SnapshotOrigin::Computed);
    assert_eq!(all[1].unallocated, 0);
    assert_eq!(all[1].total_minor, 1_200_000);
}

#[test]
fn live_person_filter_uses_ownership_shares_while_stored_snapshot_stays_household() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = add_person(&mut book, "qa-verify-p1", "adult");
    let p2 = add_person(&mut book, "qa-verify-p2", "adult");
    let p3 = add_person(&mut book, "qa-verify-p3", "adult");

    // Joint checking $1.00 (100 minor) split 1:1:1 -> 34 (p1 primary), 33 (p2), 33 (p3).
    let joint_cash = book
        .create_account(NewAccount {
            name: "qa-verify-joint-cash".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: p1,
            additional_owner_ids: vec![p2, p3],
            currency: "USD".to_string(),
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
            business: None,
        })
        .unwrap();
    book.save_balance(SaveBalance {
        account_id: joint_cash.id,
        expected_version: joint_cash.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(100),
            as_of: today,
        },
    })
    .unwrap();

    // Joint property $100.00 (10_000) owned 1:3 by p1 and p2 -> 2500 on p1, 7500 on p2.
    let prop = book
        .create_property(NewProperty {
            nickname: "qa-verify-shared-home".to_string(),
            kind: "primary_residence".to_string(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: p1,
            additional_owner_ids: vec![p2],
            acquired_on: Some(Date::from_ymd(2025, 1, 1)),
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
    // Set p2's share weight to 3 (p1 has 1 -> 1:3 split).
    book.run_txn(|tx| {
        for row in tx.all_rows("property_owner")? {
            if row.values.get("property_id").and_then(Value::as_i64) == Some(prop.id)
                && row.values.get("person_id").and_then(Value::as_i64) == Some(p2)
            {
                let id = row.values.get("id").and_then(Value::as_i64).unwrap();
                let mut patch = Map::new();
                patch.insert("share_weight".to_string(), json!(3));
                tx.update("property_owner", &json!(id), patch)?;
            }
        }
        Ok(())
    })
    .unwrap();
    book.save_property_value(PropertyValueEdit {
        property_id: prop.id,
        expected_version: prop.version,
        amount: Some(10_000),
        as_of: today,
    })
    .unwrap();

    // Solo credit card $10.00 (1_000) owned by p1 -> -1_000 liability on p1.
    let card = book
        .create_account(NewAccount {
            name: "qa-verify-p1-card".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: p1,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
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
            business: None,
        })
        .unwrap();
    book.save_balance(SaveBalance {
        account_id: card.id,
        expected_version: card.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(1_000),
            as_of: today,
        },
    })
    .unwrap();

    // Household live view counts every joint asset once: 100 + 10_000 - 1_000 = 9_100.
    let hh = book.live_net_worth(None, true).unwrap();
    assert_eq!(hh.total_minor, 9_100);

    // Person live views use ownership shares.
    let l1 = book.live_net_worth(Some(p1), true).unwrap();
    assert_eq!(l1.total_minor, 34 + 2_500 - 1_000);
    let l2 = book.live_net_worth(Some(p2), true).unwrap();
    assert_eq!(l2.total_minor, 33 + 7_500);
    let l3 = book.live_net_worth(Some(p3), true).unwrap();
    assert_eq!(l3.total_minor, 33);

    // Stored snapshot remains a household snapshot (9_100), untouched by person live queries.
    let stored = book.snapshot_now().unwrap();
    assert_eq!(stored.total_minor, 9_100);
}

#[test]
fn include_entities_follows_business_flag_in_live_view() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let adult = add_person(&mut book, "qa-verify-adult", "adult");
    let llc = add_person(&mut book, "qa-verify-llc", "entity");

    let personal = book
        .create_account(NewAccount {
            name: "qa-verify-personal-cash".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: adult,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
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
            business: None,
        })
        .unwrap();
    let biz_cash = book
        .create_account(NewAccount {
            name: "qa-verify-llc-cash".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: llc,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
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
            business: None, // defaults true for entity owner
        })
        .unwrap();
    assert!(biz_cash.business);

    let biz_prop = book
        .create_property(NewProperty {
            nickname: "qa-verify-llc-building".to_string(),
            kind: "rental".to_string(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: llc,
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
            bucket: None,
            counts_toward_net_worth: None,
            business: None,
            notes: None,
        })
        .unwrap();
    assert!(biz_prop.business);

    book.save_balance(SaveBalance {
        account_id: personal.id,
        expected_version: personal.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(1_000_000),
            as_of: today,
        },
    })
    .unwrap();
    book.save_balance(SaveBalance {
        account_id: biz_cash.id,
        expected_version: biz_cash.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(500_000),
            as_of: today,
        },
    })
    .unwrap();
    book.save_property_value(PropertyValueEdit {
        property_id: biz_prop.id,
        expected_version: biz_prop.version,
        amount: Some(2_000_000),
        as_of: today,
    })
    .unwrap();

    assert_eq!(book.live_net_worth(None, true).unwrap().total_minor, 3_500_000);
    assert_eq!(book.live_net_worth(None, false).unwrap().total_minor, 1_000_000);
}

#[test]
fn snapshot_now_revises_imported_today_and_delete_snapshot_removes_children() {
    let today = Date::from_ymd(2026, 3, 15);
    let next_day = Date::from_ymd(2026, 3, 20);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = add_person(&mut book, "qa-verify-sn-owner", "adult");

    // Insert an imported snapshot on today (unallocated = 50_000, no card debt).
    book.insert_imported_snapshot(today, true, &[(Bucket::Cash, 1_000_000)], 1_050_000)
        .unwrap();

    // Save cash 1_000_000 and card 100_000 -> balance edit MUST NOT replace imported snapshot!
    let cash = book
        .create_account(NewAccount {
            name: "qa-verify-cash".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: p1,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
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
            business: None,
        })
        .unwrap();
    let card = book
        .create_account(NewAccount {
            name: "qa-verify-card".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: p1,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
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
            business: None,
        })
        .unwrap();

    book.save_balance(SaveBalance {
        account_id: cash.id,
        expected_version: cash.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(1_000_000),
            as_of: today,
        },
    })
    .unwrap();
    book.save_balance(SaveBalance {
        account_id: card.id,
        expected_version: card.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(100_000),
            as_of: today,
        },
    })
    .unwrap();

    let still_imported = book.snapshot_on(today).unwrap().unwrap();
    assert_eq!(still_imported.origin, SnapshotOrigin::Imported);
    assert!(!still_imported.revised);
    assert_eq!(still_imported.unallocated, 50_000);
    assert_eq!(still_imported.total_minor, 1_050_000);

    // "Snapshot now" on an imported date triggers explicit revise (SPEC.md:376).
    let revised = book.snapshot_now().unwrap();
    assert_eq!(revised.origin, SnapshotOrigin::Computed);
    assert!(revised.revised);
    assert_eq!(revised.unallocated, 0);
    assert_eq!(revised.total_minor, 900_000);
    assert_eq!(
        revised.buckets,
        vec![
            ("cash".to_string(), 1_000_000),
            ("liability".to_string(), -100_000),
        ]
    );

    // Snapshot now on a fresh date creates a clean computed snapshot (revised == false).
    book.set_today_override(Some(next_day));
    let fresh = book.snapshot_now().unwrap();
    assert_eq!(fresh.as_of, next_day);
    assert_eq!(fresh.origin, SnapshotOrigin::Computed);
    assert!(!fresh.revised);
    assert_eq!(fresh.total_minor, 900_000);
    assert_eq!(book.list_snapshots().unwrap().len(), 2);

    // Deleting a snapshot removes that row plus all its bucket/gap/quote child rows.
    book.delete_snapshot(fresh.id).unwrap();
    assert_eq!(book.list_snapshots().unwrap().len(), 1);
    assert_eq!(book.snapshot_on(next_day).unwrap(), None);
    assert!(book.delete_snapshot(fresh.id).is_err());
}

#[test]
fn explicit_revise_of_past_imported_snapshot_recomputes_from_accounts_including_cards() {
    let past = Date::from_ymd(2026, 2, 1);
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = add_person(&mut book, "qa-verify-hist", "adult");

    book.insert_imported_snapshot(past, true, &[(Bucket::Cash, 500_000)], 525_000)
        .unwrap();

    let cash = book
        .create_account(NewAccount {
            name: "qa-verify-hist-cash".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: p1,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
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
            business: None,
        })
        .unwrap();
    let card = book
        .create_account(NewAccount {
            name: "qa-verify-hist-card".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: p1,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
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
            business: None,
        })
        .unwrap();
    // Backdate opened_on so accounts existed on `past`.
    book.run_txn(|tx| {
        for acc_id in [cash.id, card.id] {
            let mut p = Map::new();
            p.insert("opened_on".to_string(), json!("2026-01-01"));
            tx.update("account", &json!(acc_id), p)?;
        }
        Ok(())
    })
    .unwrap();
    book.save_balance(SaveBalance {
        account_id: cash.id,
        expected_version: cash.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(500_000),
            as_of: past,
        },
    })
    .unwrap();
    book.save_balance(SaveBalance {
        account_id: card.id,
        expected_version: card.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(100_000),
            as_of: past,
        },
    })
    .unwrap();

    // Past imported snapshot is still frozen before explicit revise.
    let before = book.snapshot_on(past).unwrap().unwrap();
    assert_eq!(before.origin, SnapshotOrigin::Imported);
    assert_eq!(before.unallocated, 25_000);

    // Explicit revise recomputes from accounts (including cards), marks revised, zeroes unallocated.
    let revised = book.revise_snapshot(past).unwrap();
    assert!(revised.revised);
    assert_eq!(revised.origin, SnapshotOrigin::Computed);
    assert_eq!(revised.unallocated, 0);
    assert_eq!(revised.total_minor, 400_000);
    assert_eq!(
        revised.buckets,
        vec![
            ("cash".to_string(), 500_000),
            ("liability".to_string(), -100_000),
        ]
    );
}

#[test]
fn snapshot_reconciliation_preserves_unchanged_gaps_and_quotes_and_updates_changes() {
    let today = Date::from_ymd(2026, 4, 10);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = add_person(&mut book, "qa-verify-reconcile", "adult");

    book.upsert_currency("EUR", 2).unwrap();
    book.upsert_currency("GBP", 2).unwrap();
    book.upsert_currency("CAD", 2).unwrap();

    book.add_quote(NewQuote {
        base_code: "EUR".to_string(),
        quote_currency: "USD".to_string(),
        numerator: 110,
        denominator: 100,
        as_of: today,
    })
    .unwrap();
    book.add_quote(NewQuote {
        base_code: "GBP".to_string(),
        quote_currency: "USD".to_string(),
        numerator: 125,
        denominator: 100,
        as_of: today,
    })
    .unwrap();

    let mk_acc = |name: &str, currency: &str| NewAccount {
        name: name.to_string(),
        kind: "checking".to_string(),
        subtype: None,
        primary_owner_id: p1,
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
        business: None,
    };

    let usd_main = book.create_account(mk_acc("USD Main", "USD")).unwrap();
    let usd_blank = book.create_account(mk_acc("USD Blank", "USD")).unwrap();
    let eur_acc = book.create_account(mk_acc("EUR Cash", "EUR")).unwrap();
    let gbp_acc = book.create_account(mk_acc("GBP Cash", "GBP")).unwrap();
    let cad_acc = book.create_account(mk_acc("CAD NoQuote", "CAD")).unwrap();

    for (acc, amt) in [
        (&eur_acc, 10_000),
        (&gbp_acc, 10_000),
        (&cad_acc, 10_000),
        (&usd_main, 50_000),
    ] {
        book.save_balance(SaveBalance {
            account_id: acc.id,
            expected_version: acc.version,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(amt),
                as_of: today,
            },
        })
        .unwrap();
    }

    type GapSnapshotRow = (i64, Option<i64>, String);
    type QuoteSnapshotRow = (i64, String, i64);
    let read_child_ids = |book: &Book| -> (Vec<GapSnapshotRow>, Vec<QuoteSnapshotRow>) {
        book.read_txn(|tx| {
            let mut gaps: Vec<(i64, Option<i64>, String)> = tx
                .all_rows("snapshot_gap")?
                .into_iter()
                .map(|r| {
                    (
                        r.values.get("id").and_then(|v| v.as_i64()).unwrap(),
                        r.values.get("account_id").and_then(|v| v.as_i64()),
                        r.values
                            .get("reason")
                            .and_then(|v| v.as_str())
                            .unwrap()
                            .to_string(),
                    )
                })
                .collect();
            gaps.sort();
            let mut quotes: Vec<(i64, String, i64)> = tx
                .all_rows("snapshot_quote")?
                .into_iter()
                .map(|r| {
                    (
                        r.values.get("id").and_then(|v| v.as_i64()).unwrap(),
                        r.values
                            .get("base_code")
                            .and_then(|v| v.as_str())
                            .unwrap()
                            .to_string(),
                        r.values.get("numerator").and_then(|v| v.as_i64()).unwrap(),
                    )
                })
                .collect();
            quotes.sort();
            Ok((gaps, quotes))
        })
        .unwrap()
    };

    let (gaps_before, quotes_before) = read_child_ids(&book);
    assert_eq!(gaps_before.len(), 2);
    assert_eq!(quotes_before.len(), 2);

    // Updating USD Main leaves gaps and quotes identical -> row IDs must NOT churn!
    book.save_balance(SaveBalance {
        account_id: usd_main.id,
        expected_version: 2,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(60_000),
            as_of: today,
        },
    })
    .unwrap();
    let (gaps_after_same, quotes_after_same) = read_child_ids(&book);
    assert_eq!(gaps_after_same, gaps_before);
    assert_eq!(quotes_after_same, quotes_before);

    // Now update EUR quote rate and resolve USD Blank gap; CAD gap and GBP quote stay untouched.
    book.add_quote(NewQuote {
        base_code: "EUR".to_string(),
        quote_currency: "USD".to_string(),
        numerator: 115,
        denominator: 100,
        as_of: today,
    })
    .unwrap();
    book.save_balance(SaveBalance {
        account_id: usd_blank.id,
        expected_version: usd_blank.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(20_000),
            as_of: today,
        },
    })
    .unwrap();

    let (gaps_after_change, quotes_after_change) = read_child_ids(&book);
    let cad_gap_before = gaps_before
        .iter()
        .find(|g| g.1 == Some(cad_acc.id))
        .cloned()
        .unwrap();
    assert_eq!(gaps_after_change, vec![cad_gap_before]);

    let eur_id_before = quotes_before.iter().find(|q| q.1 == "EUR").unwrap().0;
    let gbp_before = quotes_before.iter().find(|q| q.1 == "GBP").cloned().unwrap();
    assert_eq!(
        quotes_after_change.iter().find(|q| q.1 == "GBP"),
        Some(&gbp_before)
    );
    assert_eq!(
        quotes_after_change.iter().find(|q| q.1 == "EUR"),
        Some(&(eur_id_before, "EUR".to_string(), 115))
    );

    let snap = book.snapshot_on(today).unwrap().unwrap();
    // 60_000 + 20_000 + 11_500 (EUR) + 12_500 (GBP) = 104_000.
    assert_eq!(snap.total_minor, 104_000);
}

#[test]
fn unified_net_worth_matches_across_snapshot_and_live_for_household_and_joint_owners() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let alice = add_person(&mut book, "alice", "adult");
    let bob = add_person(&mut book, "bob", "adult");

    // Joint checking with odd amount (101_001 -> alice 50_501, bob 50_500).
    let joint_cash = book
        .create_account(NewAccount {
            name: "Joint Checking".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: alice,
            additional_owner_ids: vec![bob],
            currency: "USD".to_string(),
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
        .unwrap();
    book.save_balance(SaveBalance {
        account_id: joint_cash.id,
        expected_version: joint_cash.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(101_001),
            as_of: today,
        },
    })
    .unwrap();

    // Joint property valued at 300_001 -> alice 150_001, bob 150_000.
    let prop = book
        .create_property(NewProperty {
            nickname: "Joint Home".to_string(),
            kind: "primary_residence".to_string(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: alice,
            additional_owner_ids: vec![bob],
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
            counts_toward_net_worth: Some(true),
            business: Some(false),
            notes: None,
        })
        .unwrap();
    book.save_property_value(PropertyValueEdit {
        property_id: prop.id,
        expected_version: prop.version,
        amount: Some(300_001),
        as_of: today,
    })
    .unwrap();

    // Bob-only vehicle counting toward net worth (40_000).
    let veh = book
        .create_vehicle(NewVehicle {
            nickname: "Bob Car".to_string(),
            year: Some(2024),
            make: None,
            model: None,
            vin: None,
            vin_last: None,
            plate: None,
            plate_region: None,
            owner_person_id: bob,
            bucket: Some(Bucket::OtherAsset),
            counts_toward_net_worth: Some(true),
            business: Some(false),
            notes: None,
        })
        .unwrap();
    book.save_vehicle_value(VehicleValueEdit {
        vehicle_id: veh.id,
        expected_version: veh.version,
        amount: Some(40_000),
        as_of: today,
    })
    .unwrap();

    let snap = book.snapshot_now().unwrap();
    let live_household = book.live_net_worth(None, true).unwrap();
    assert_eq!(live_household.buckets, snap.buckets);
    assert_eq!(live_household.total_minor, snap.total_minor);
    assert_eq!(live_household.total_minor, 441_002);

    let live_alice = book.live_net_worth(Some(alice), true).unwrap();
    let live_bob = book.live_net_worth(Some(bob), true).unwrap();
    assert_eq!(live_alice.total_minor, 50_501 + 150_001);
    assert_eq!(live_bob.total_minor, 50_500 + 150_000 + 40_000);
    assert_eq!(
        live_alice.total_minor + live_bob.total_minor,
        live_household.total_minor
    );
}
