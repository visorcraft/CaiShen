use caishen_core::*;

fn open_migrated_book(today: Date) -> (tempfile::TempDir, Book) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("qa-verify-property");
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
fn equity_is_value_minus_linked_loan_and_not_a_stored_bucket() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = add_person(&mut book, "qa-verify-homeowner", "adult");

    // Verify "equity" is never a stored bucket.
    assert!(!BUCKET_NAMES.contains(&"equity"));
    assert!(!SNAPSHOT_BUCKET_NAMES.contains(&"equity"));

    // Create mortgage loan ($300,000 owed).
    let mortgage = book
        .create_account(NewAccount {
            name: "qa-verify-mortgage".to_string(),
            kind: "loan".to_string(),
            subtype: Some("mortgage".to_string()),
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
    assert_eq!(mortgage.bucket, Bucket::Liability);

    book.save_balance(SaveBalance {
        account_id: mortgage.id,
        expected_version: mortgage.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(30_000_000), // $300,000.00 owed
            as_of: today,
        },
    })
    .unwrap();

    // Create primary residence property linked to the mortgage, valued at $500,000.00.
    let prop = book
        .create_property(NewProperty {
            nickname: "qa-verify-home".to_string(),
            kind: "primary_residence".to_string(),
            street: Some("100 Main St".to_string()),
            locality: Some("Austin".to_string()),
            region: Some("TX".to_string()),
            postal_code: Some("78701".to_string()),
            country: Some("US".to_string()),
            primary_owner_id: p1,
            additional_owner_ids: Vec::new(),
            acquired_on: Some(Date::from_ymd(2024, 1, 1)),
            closed_on: None,
            value_basis: Some("appraisal".to_string()),
            hoa_amount: Some(25_000),
            hoa_cadence: Some("monthly".to_string()),
            property_tax_amount: Some(600_000),
            property_tax_cadence: Some("annual".to_string()),
            linked_loan_id: Some(mortgage.id),
            linked_policy_id: None,
            bucket: None,
            counts_toward_net_worth: None,
            business: None,
            notes: Some("qa-verify-home-note".to_string()),
        })
        .unwrap();
    assert_eq!(prop.bucket, Bucket::RealEstate);
    assert!(prop.counts_toward_net_worth);

    // Attach loan details including payoff plan and link back to property.
    let loan_row = book
        .set_loan_detail(LoanDetailInput {
            account_id: mortgage.id,
            interest_rate_bps: Some(625),
            payment_amount: Some(200_000),
            payment_cadence: Some("monthly".to_string()),
            next_due_on: Some(Date::from_ymd(2026, 4, 1)),
            original_amount: Some(35_000_000),
            payoff_payment_amount: Some(250_000),
            payoff_cadence: Some("monthly".to_string()),
            payoff_target_date: Some(Date::from_ymd(2045, 1, 1)),
            linked_property_id: Some(prop.id),
            linked_vehicle_id: None,
        })
        .unwrap();
    assert_eq!(loan_row.interest_rate_bps, Some(625));
    assert_eq!(loan_row.payoff_payment_amount, Some(250_000));
    assert_eq!(
        loan_row.linked_property_nickname.as_deref(),
        Some("qa-verify-home")
    );

    // Save property value = $500,000.00 -> computed equity = $200,000.00.
    let valued = book
        .save_property_value(PropertyValueEdit {
            property_id: prop.id,
            expected_version: prop.version,
            amount: Some(50_000_000),
            as_of: today,
        })
        .unwrap();
    assert_eq!(valued.value_minor, Some(50_000_000));
    assert_eq!(valued.linked_loan_balance_minor, Some(30_000_000));
    assert_eq!(valued.equity_minor, Some(20_000_000));

    let (props, footer) = book.list_properties(None, false, None).unwrap();
    assert_eq!(props.len(), 1);
    assert_eq!(props[0].equity_minor, Some(20_000_000));
    assert_eq!(footer.visible_value_total_minor, 50_000_000);
    assert_eq!(footer.visible_linked_loan_total_minor, 30_000_000);
    assert_eq!(footer.visible_equity_total_minor, 20_000_000);

    // Snapshot holds real_estate (+50M) and liability (-30M) -> net worth +20M, NO equity bucket.
    let snap = book.snapshot_on(today).unwrap().expect("today snapshot");
    assert_eq!(snap.total_minor, 20_000_000);
    assert_eq!(
        snap.buckets,
        vec![
            ("liability".to_string(), -30_000_000),
            ("real_estate".to_string(), 50_000_000),
        ]
    );
    assert!(!snap.buckets.iter().any(|(b, _)| b == "equity"));
}

#[test]
fn loan_balance_is_liability_with_no_exclude_switch() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = add_person(&mut book, "qa-verify-borrower", "adult");

    let auto_loan = book
        .create_account(NewAccount {
            name: "qa-verify-auto-loan".to_string(),
            kind: "loan".to_string(),
            subtype: Some("auto".to_string()),
            primary_owner_id: p1,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: Some(Bucket::Cash), // debt kinds always coerce to liability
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
    assert_eq!(auto_loan.bucket, Bucket::Liability);

    book.save_balance(SaveBalance {
        account_id: auto_loan.id,
        expected_version: auto_loan.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(1_500_000), // $15,000.00 owed
            as_of: today,
        },
    })
    .unwrap();

    // Even if counts_toward_net_worth were flipped false at storage level, loan still reduces net worth.
    book.run_txn(|tx| {
        let mut patch = serde_json::Map::new();
        patch.insert("counts_toward_net_worth".to_string(), serde_json::json!(false));
        tx.update("account", &serde_json::json!(auto_loan.id), patch)?;
        Ok(())
    })
    .unwrap();
    let snap = book.revise_snapshot(today).unwrap();
    assert_eq!(snap.total_minor, -1_500_000);
    assert_eq!(snap.buckets, vec![("liability".to_string(), -1_500_000)]);

    // Loans register returns the positive owed balance and detail fields.
    let loans = book.list_loans(RegisterFilter::default()).unwrap();
    assert_eq!(loans.len(), 1);
    assert_eq!(loans[0].account.balance_minor, Some(1_500_000));
}

#[test]
fn property_value_follows_acquired_on_closed_on_entities_and_unknown_gap_rules() {
    let day_before = Date::from_ymd(2026, 1, 15);
    let acquired = Date::from_ymd(2026, 2, 1);
    let mid_day = Date::from_ymd(2026, 3, 15);
    let closed = Date::from_ymd(2026, 3, 20);
    let after_close = Date::from_ymd(2026, 3, 25);

    let (_dir, mut book) = open_migrated_book(mid_day);
    let adult = add_person(&mut book, "qa-verify-owner", "adult");
    let entity = add_person(&mut book, "qa-verify-llc", "entity");

    let home = book
        .create_property(NewProperty {
            nickname: "qa-verify-house".to_string(),
            kind: "primary_residence".to_string(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: adult,
            additional_owner_ids: Vec::new(),
            acquired_on: Some(acquired),
            closed_on: None,
            value_basis: Some("estimate".to_string()),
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

    // Unknown property value records snapshot_gap with property_id.
    let gap_snap = book.revise_snapshot(mid_day).unwrap();
    assert_eq!(gap_snap.total_minor, 0);
    assert_eq!(gap_snap.gaps.len(), 1);
    assert_eq!(gap_snap.gaps[0].property_id, Some(home.id));
    assert_eq!(gap_snap.gaps[0].account_id, None);
    assert_eq!(gap_snap.gaps[0].reason, "unknown_balance");

    // Before acquired_on: property is excluded (no value, no gap).
    let pre_snap = book.revise_snapshot(day_before).unwrap();
    assert_eq!(pre_snap.total_minor, 0);
    assert!(pre_snap.gaps.is_empty());

    // Enter value $400,000.00 on mid_day -> snapshot includes it with 0 gaps.
    let valued = book
        .save_property_value(PropertyValueEdit {
            property_id: home.id,
            expected_version: home.version,
            amount: Some(40_000_000),
            as_of: mid_day,
        })
        .unwrap();
    let mid_snap = book.snapshot_on(mid_day).unwrap().expect("mid snapshot");
    assert_eq!(mid_snap.total_minor, 40_000_000);
    assert!(mid_snap.gaps.is_empty());

    // Entity-owned rental defaults business = true and responds to include_entities.
    let rental = book
        .create_property(NewProperty {
            nickname: "qa-verify-rental".to_string(),
            kind: "rental".to_string(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: entity,
            additional_owner_ids: Vec::new(),
            acquired_on: Some(acquired),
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
    assert!(rental.business);
    book.save_property_value(PropertyValueEdit {
        property_id: rental.id,
        expected_version: rental.version,
        amount: Some(25_000_000),
        as_of: mid_day,
    })
    .unwrap();
    assert_eq!(book.snapshot_on(mid_day).unwrap().unwrap().total_minor, 65_000_000);

    // Close the home on `closed` -> excluded on `after_close`, while `mid_day` stays frozen!
    let updated_home = book
        .update_property(UpdateProperty {
            id: valued.id,
            expected_version: valued.version,
            nickname: valued.nickname.clone(),
            kind: valued.kind.clone(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: adult,
            additional_owner_ids: Vec::new(),
            acquired_on: Some(acquired),
            closed_on: Some(closed),
            value_basis: Some("estimate".to_string()),
            hoa_amount: None,
            hoa_cadence: None,
            property_tax_amount: None,
            property_tax_cadence: None,
            linked_loan_id: None,
            linked_policy_id: None,
            bucket: Bucket::RealEstate,
            counts_toward_net_worth: true,
            business: false,
            notes: None,
        })
        .unwrap();
    assert_eq!(updated_home.closed_on, Some(closed));

    book.set_today_override(Some(after_close));
    book.set_include_entities(false).unwrap();
    let after_snap = book.revise_snapshot(after_close).unwrap();
    // Home is closed (excluded) and rental is business with include_entities=false (excluded).
    assert_eq!(after_snap.total_minor, 0);
    assert!(after_snap.gaps.is_empty());
    // Frozen mid_day snapshot stayed untouched at 65M.
    assert_eq!(book.snapshot_on(mid_day).unwrap().unwrap().total_minor, 65_000_000);
}

#[test]
fn property_and_loan_validation_person_in_use_and_concurrency() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = add_person(&mut book, "qa-verify-p1", "adult");

    let checking = book
        .create_account(NewAccount {
            name: "qa-verify-checking".to_string(),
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

    // Reject loan detail on non-loan account.
    assert!(book
        .set_loan_detail(LoanDetailInput {
            account_id: checking.id,
            interest_rate_bps: Some(500),
            payment_amount: None,
            payment_cadence: None,
            next_due_on: None,
            original_amount: None,
            payoff_payment_amount: None,
            payoff_cadence: None,
            payoff_target_date: None,
            linked_property_id: None,
            linked_vehicle_id: None,
        })
        .is_err());

    // Reject linking non-loan account as property.linked_loan_id.
    assert!(book
        .create_property(NewProperty {
            nickname: "qa-verify-bad-link".to_string(),
            kind: "land".to_string(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: p1,
            additional_owner_ids: Vec::new(),
            acquired_on: None,
            closed_on: None,
            value_basis: None,
            hoa_amount: None,
            hoa_cadence: None,
            property_tax_amount: None,
            property_tax_cadence: None,
            linked_loan_id: Some(checking.id),
            linked_policy_id: None,
            bucket: None,
            counts_toward_net_worth: None,
            business: None,
            notes: None,
        })
        .is_err());

    let land = book
        .create_property(NewProperty {
            nickname: "qa-verify-land".to_string(),
            kind: "land".to_string(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: p1,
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

    // Stale version on save_property_value returns Conflict.
    assert_eq!(
        book.save_property_value(PropertyValueEdit {
            property_id: land.id,
            expected_version: 99,
            amount: Some(1_000_000),
            as_of: today,
        })
        .err(),
        Some(BookError::Conflict)
    );

    // Deleting a person who owns a property is refused with PersonInUse.
    let p2 = add_person(&mut book, "qa-verify-prop-owner-only", "adult");
    book.create_property(NewProperty {
        nickname: "qa-verify-p2-lot".to_string(),
        kind: "land".to_string(),
        street: None,
        locality: None,
        region: None,
        postal_code: None,
        country: None,
        primary_owner_id: p2,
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
    assert_eq!(
        book.run_txn(|tx| tx.delete("person", &serde_json::json!(p2)))
            .err(),
        Some(BookError::PersonInUse)
    );
}

#[test]
fn property_scoped_mutations_handle_fx_loan_and_person_filtered_household_footer() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = add_person(&mut book, "alice", "adult");
    let p2 = add_person(&mut book, "bob", "adult");

    book.upsert_currency("EUR", 2).unwrap();
    book.add_quote(NewQuote {
        base_code: "EUR".to_string(),
        quote_currency: "USD".to_string(),
        numerator: 110,
        denominator: 100,
        as_of: today,
    })
    .unwrap();

    let eur_loan = book
        .create_account(NewAccount {
            name: "Villa Mortgage".to_string(),
            kind: "loan".to_string(),
            subtype: Some("mortgage".to_string()),
            primary_owner_id: p1,
            additional_owner_ids: Vec::new(),
            currency: "EUR".to_string(),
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
        account_id: eur_loan.id,
        expected_version: eur_loan.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(10_000_000), // EUR 100,000 -> USD 110,000
            as_of: today,
        },
    })
    .unwrap();

    let villa = book
        .create_property(NewProperty {
            nickname: "Villa".to_string(),
            kind: "rental".to_string(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: p1,
            additional_owner_ids: Vec::new(),
            acquired_on: None,
            closed_on: None,
            value_basis: None,
            hoa_amount: None,
            hoa_cadence: None,
            property_tax_amount: None,
            property_tax_cadence: None,
            linked_loan_id: Some(eur_loan.id),
            linked_policy_id: None,
            bucket: None,
            counts_toward_net_worth: Some(true),
            business: Some(false),
            notes: None,
        })
        .unwrap();
    assert_eq!(villa.linked_loan_name.as_deref(), Some("Villa Mortgage"));
    assert_eq!(villa.linked_loan_balance_minor, Some(11_000_000));
    assert_eq!(villa.equity_minor, None);

    let valued = book
        .save_property_value(PropertyValueEdit {
            property_id: villa.id,
            expected_version: villa.version,
            amount: Some(30_000_000),
            as_of: today,
        })
        .unwrap();
    assert_eq!(valued.equity_minor, Some(19_000_000));

    // Second person owns an unvalued property -> person filter skips building it while keeping
    // household_excluded_count == 1!
    let _bob_lot = book
        .create_property(NewProperty {
            nickname: "Bob Lot".to_string(),
            kind: "land".to_string(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: p2,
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
            counts_toward_net_worth: Some(true),
            business: Some(false),
            notes: None,
        })
        .unwrap();

    let (alice_props, footer) = book.list_properties(Some(p1), false, None).unwrap();
    assert_eq!(alice_props.len(), 1);
    assert_eq!(alice_props[0].id, villa.id);
    assert_eq!(footer.visible_value_total_minor, 30_000_000);
    assert_eq!(footer.household_value_total_minor, 30_000_000);
    assert_eq!(footer.visible_excluded_count, 0);
    assert_eq!(footer.household_excluded_count, 1);

    // Atomic set_loan_detail returns fresh AccountRow with converted balance.
    let loan_row = book
        .set_loan_detail(LoanDetailInput {
            account_id: eur_loan.id,
            interest_rate_bps: Some(450),
            payment_amount: Some(75_000),
            payment_cadence: Some("monthly".to_string()),
            next_due_on: None,
            original_amount: None,
            payoff_payment_amount: None,
            payoff_cadence: None,
            payoff_target_date: None,
            linked_property_id: Some(villa.id),
            linked_vehicle_id: None,
        })
        .unwrap();
    assert_eq!(loan_row.account.id, eur_loan.id);
    assert_eq!(loan_row.account.converted_balance_minor, Some(11_000_000));
    assert_eq!(loan_row.linked_property_nickname.as_deref(), Some("Villa"));
}

#[test]
fn closed_properties_remain_visible_when_included_but_leave_footer_totals() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = add_person(&mut book, "alice", "adult");
    let p2 = add_person(&mut book, "bob", "adult");

    let open_loan = book
        .create_account(NewAccount {
            name: "Open Mortgage".to_string(),
            kind: "loan".to_string(),
            subtype: Some("mortgage".to_string()),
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
            business: Some(false),
        })
        .unwrap();
    let closed_loan = book
        .create_account(NewAccount {
            name: "Old Mortgage".to_string(),
            kind: "loan".to_string(),
            subtype: Some("mortgage".to_string()),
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
            business: Some(false),
        })
        .unwrap();
    for (acc, amt) in [(&open_loan, 10_000_000), (&closed_loan, 5_000_000)] {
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

    let open_prop = book
        .create_property(NewProperty {
            nickname: "Current Home".to_string(),
            kind: "primary_residence".to_string(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: p1,
            additional_owner_ids: Vec::new(),
            acquired_on: Some(Date::from_ymd(2024, 1, 1)),
            closed_on: None,
            value_basis: None,
            hoa_amount: None,
            hoa_cadence: None,
            property_tax_amount: None,
            property_tax_cadence: None,
            linked_loan_id: Some(open_loan.id),
            linked_policy_id: None,
            bucket: None,
            counts_toward_net_worth: Some(true),
            business: Some(false),
            notes: None,
        })
        .unwrap();
    book.save_property_value(PropertyValueEdit {
        property_id: open_prop.id,
        expected_version: open_prop.version,
        amount: Some(40_000_000),
        as_of: today,
    })
    .unwrap();

    let closed_prop = book
        .create_property(NewProperty {
            nickname: "Sold Condo".to_string(),
            kind: "rental".to_string(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: p1,
            additional_owner_ids: Vec::new(),
            acquired_on: Some(Date::from_ymd(2020, 1, 1)),
            closed_on: Some(Date::from_ymd(2026, 2, 1)),
            value_basis: None,
            hoa_amount: None,
            hoa_cadence: None,
            property_tax_amount: None,
            property_tax_cadence: None,
            linked_loan_id: Some(closed_loan.id),
            linked_policy_id: None,
            bucket: None,
            counts_toward_net_worth: Some(true),
            business: Some(false),
            notes: None,
        })
        .unwrap();
    book.save_property_value(PropertyValueEdit {
        property_id: closed_prop.id,
        expected_version: closed_prop.version,
        amount: Some(25_000_000),
        as_of: Date::from_ymd(2026, 1, 15),
    })
    .unwrap();

    // Closed unvalued property owned by p2 must not inflate household totals or excluded counts.
    let _closed_unvalued = book
        .create_property(NewProperty {
            nickname: "Sold Lot".to_string(),
            kind: "land".to_string(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: p2,
            additional_owner_ids: Vec::new(),
            acquired_on: Some(Date::from_ymd(2020, 1, 1)),
            closed_on: Some(Date::from_ymd(2026, 3, 15)),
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

    let (all_rows, footer_all) = book.list_properties(None, true, None).unwrap();
    assert_eq!(all_rows.len(), 3);
    assert_eq!(footer_all.visible_value_total_minor, 40_000_000);
    assert_eq!(footer_all.visible_linked_loan_total_minor, 10_000_000);
    assert_eq!(footer_all.visible_equity_total_minor, 30_000_000);
    assert_eq!(footer_all.household_value_total_minor, 40_000_000);
    assert_eq!(footer_all.visible_excluded_count, 0);
    assert_eq!(footer_all.household_excluded_count, 0);

    // Person filter with `include_closed: true` also excludes p2's closed property from household totals.
    let (p1_rows, footer_p1) = book.list_properties(Some(p1), true, None).unwrap();
    assert_eq!(p1_rows.len(), 2);
    assert_eq!(footer_p1.visible_value_total_minor, 40_000_000);
    assert_eq!(footer_p1.household_value_total_minor, 40_000_000);
    assert_eq!(footer_p1.visible_excluded_count, 0);
    assert_eq!(footer_p1.household_excluded_count, 0);
}
