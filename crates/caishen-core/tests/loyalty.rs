use caishen_core::*;
use serde_json::{json, Map, Value};

fn json_row(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        _ => panic!("expected JSON object row"),
    }
}

fn open_loyalty_book(today: Date) -> (tempfile::TempDir, Book, i64, i64) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("qa-verify-loyalty");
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

    let p = book
        .create_person(NewPerson {
            legal_name: "qa-verify-loyalty-legal".to_string(),
            preferred_name: "qa-verify-loyalty".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();

    let card = book
        .create_account(NewAccount {
            name: "qa-verify-travel-card".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: p.id,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: None,
            credit_limit: Some(1_000_000),
            annual_fee: Some(9_500),
            due_day: Some(15),
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: Some("4242".to_string()),
            business: None,
        })
        .unwrap();

    (dir, book, p.id, card.id)
}

#[test]
fn card_points_cell_writes_program_labeled_with_program_name_independent_of_card_balance() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, person_id, card_id) = open_loyalty_book(today);

    // Seed card debt = $1,000.00 (100_000 minor).
    book.save_balance(SaveBalance {
        account_id: card_id,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(100_000),
            as_of: today,
        },
    })
    .unwrap();

    // Create card loyalty program linked to card_id with next_expiration_on & next_expiration_amount.
    let prog = book
        .create_loyalty_program(NewLoyaltyProgram {
            name: "qa-verify-ultimate-rewards".to_string(),
            kind: "card_program".to_string(),
            unit: "points".to_string(),
            primary_owner_id: person_id,
            additional_owner_ids: Vec::new(),
            linked_account_ids: vec![card_id],
            expiration_policy: Some("Never expire while account is open".to_string()),
            next_expiration_on: Some(Date::from_ymd(2027, 6, 30)),
            next_expiration_amount: Some(5_000),
            login_url: Some("https://rewards.example.invalid".to_string()),
            login_username: Some("qa-verify-ur-user".to_string()),
            notes: None,
        })
        .unwrap();
    assert_eq!(prog.balance, None);
    assert_eq!(prog.staleness, Staleness::Unknown);
    assert_eq!(prog.next_expiration_on, Some(Date::from_ymd(2027, 6, 30)));
    assert_eq!(prog.next_expiration_amount, Some(5_000));

    // Write points balance (50,000 pts) via the program / card points cell.
    let prog_v2 = book
        .save_loyalty_balance(LoyaltyBalanceEdit {
            program_id: prog.id,
            expected_version: prog.version,
            balance: Some(50_000),
            as_of: today,
        })
        .unwrap();
    assert_eq!(prog_v2.balance, Some(50_000));
    assert_eq!(prog_v2.last_checked, Some(today));
    assert_eq!(prog_v2.staleness, Staleness::Fresh);

    // Card row displays the points cell labeled with the program's name!
    let cards = book.list_cards(RegisterFilter::default()).unwrap();
    assert_eq!(cards.len(), 1);
    assert_eq!(cards[0].loyalty_program_id, Some(prog.id));
    assert_eq!(
        cards[0].loyalty_program_name.as_deref(),
        Some("qa-verify-ultimate-rewards")
    );
    assert_eq!(cards[0].loyalty_program_unit.as_deref(), Some("points"));
    assert_eq!(cards[0].loyalty_points_balance, Some(50_000));
    assert_eq!(cards[0].account.balance_minor, Some(100_000));

    // Updating points (75,000) does NOT change card debt or net worth!
    let nw_before_pts = book.live_net_worth(None, true).unwrap();
    let prog_v3 = book
        .save_loyalty_balance(LoyaltyBalanceEdit {
            program_id: prog.id,
            expected_version: prog_v2.version,
            balance: Some(75_000),
            as_of: today,
        })
        .unwrap();
    assert_eq!(prog_v3.balance, Some(75_000));
    let cards_after_pts = book.list_cards(RegisterFilter::default()).unwrap();
    assert_eq!(cards_after_pts[0].account.balance_minor, Some(100_000));
    assert_eq!(cards_after_pts[0].loyalty_points_balance, Some(75_000));
    let nw_after_pts = book.live_net_worth(None, true).unwrap();
    assert_eq!(nw_after_pts.total_minor, nw_before_pts.total_minor);

    // Updating card debt balance ($1,200.00 = 120_000) does NOT change program points!
    book.save_balance(SaveBalance {
        account_id: card_id,
        expected_version: cards_after_pts[0].account.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(120_000),
            as_of: today,
        },
    })
    .unwrap();
    let cards_after_debt = book.list_cards(RegisterFilter::default()).unwrap();
    assert_eq!(cards_after_debt[0].account.balance_minor, Some(120_000));
    assert_eq!(
        cards_after_debt[0].loyalty_points_balance,
        Some(75_000),
        "saving card debt must NEVER change linked loyalty points"
    );
}

#[test]
fn transfer_is_one_transaction_and_failure_stores_neither_side() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, person_id, card_id) = open_loyalty_book(today);

    let src = book
        .create_loyalty_program(NewLoyaltyProgram {
            name: "qa-verify-card-pool".to_string(),
            kind: "card_program".to_string(),
            unit: "points".to_string(),
            primary_owner_id: person_id,
            additional_owner_ids: Vec::new(),
            linked_account_ids: vec![card_id],
            expiration_policy: None,
            next_expiration_on: None,
            next_expiration_amount: None,
            login_url: None,
            login_username: None,
            notes: None,
        })
        .unwrap();
    let dst = book
        .create_loyalty_program(NewLoyaltyProgram {
            name: "qa-verify-airline-miles".to_string(),
            kind: "airline".to_string(),
            unit: "miles".to_string(),
            primary_owner_id: person_id,
            additional_owner_ids: Vec::new(),
            linked_account_ids: Vec::new(),
            expiration_policy: Some("24 months inactivity".to_string()),
            next_expiration_on: Some(Date::from_ymd(2028, 1, 1)),
            next_expiration_amount: Some(20_000),
            login_url: None,
            login_username: None,
            notes: None,
        })
        .unwrap();

    let src = book
        .save_loyalty_balance(LoyaltyBalanceEdit {
            program_id: src.id,
            expected_version: src.version,
            balance: Some(100_000),
            as_of: today,
        })
        .unwrap();
    let dst = book
        .save_loyalty_balance(LoyaltyBalanceEdit {
            program_id: dst.id,
            expected_version: dst.version,
            balance: Some(20_000),
            as_of: today,
        })
        .unwrap();

    // Inject failure mid-transaction (after debiting source, before crediting destination):
    // rollback MUST store NEITHER side!
    book.set_fail_after_loyalty_transfer_debit(true);
    let failed = book.transfer_loyalty_points(LoyaltyTransferInput {
        from_program_id: src.id,
        to_program_id: dst.id,
        activity_on: today,
        from_points: 30_000,
        to_points: 30_000,
        expected_from_version: src.version,
        expected_to_version: dst.version,
        notes: Some("qa-verify-should-rollback".to_string()),
    });
    assert!(failed.is_err());
    book.set_fail_after_loyalty_transfer_debit(false);

    let programs_after_fail = book.list_loyalty_programs().unwrap();
    let src_after_fail = programs_after_fail.iter().find(|p| p.id == src.id).unwrap();
    let dst_after_fail = programs_after_fail.iter().find(|p| p.id == dst.id).unwrap();
    assert_eq!(src_after_fail.balance, Some(100_000));
    assert_eq!(dst_after_fail.balance, Some(20_000));
    assert_eq!(src_after_fail.version, src.version);
    assert_eq!(dst_after_fail.version, dst.version);
    assert!(book.list_loyalty_activities(None).unwrap().is_empty());

    // Now run transfer cleanly in one transaction (supports transfer bonus ratio too: 30k -> 36k).
    let (src_done, dst_done) = book
        .transfer_loyalty_points(LoyaltyTransferInput {
            from_program_id: src.id,
            to_program_id: dst.id,
            activity_on: today,
            from_points: 30_000,
            to_points: 36_000,
            expected_from_version: src.version,
            expected_to_version: dst.version,
            notes: Some("qa-verify-20pct-bonus".to_string()),
        })
        .unwrap();
    assert_eq!(src_done.balance, Some(70_000));
    assert_eq!(dst_done.balance, Some(56_000));

    let acts = book.list_loyalty_activities(None).unwrap();
    assert_eq!(acts.len(), 2);
    assert!(acts
        .iter()
        .any(|a| a.program_id == src.id && a.kind == "transfer_out" && a.delta_points == -30_000));
    assert!(acts
        .iter()
        .any(|a| a.program_id == dst.id && a.kind == "transfer_in" && a.delta_points == 36_000));

    // Insufficient balance rejected without modifying either side.
    let too_much = book.transfer_loyalty_points(LoyaltyTransferInput {
        from_program_id: src_done.id,
        to_program_id: dst_done.id,
        activity_on: today,
        from_points: 80_000,
        to_points: 80_000,
        expected_from_version: src_done.version,
        expected_to_version: dst_done.version,
        notes: None,
    });
    assert_eq!(
        too_much.err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );
}

#[test]
fn loyalty_programs_are_absent_from_net_worth_expiration_stored_and_person_in_use() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, _person_id, _card_id) = open_loyalty_book(today);

    let nw_before = book.live_net_worth(None, true).unwrap();
    let snap_before = book.snapshot_now().unwrap();

    let p_loyalty = book
        .run_txn(|tx| {
            let p = tx.insert(
                "person",
                json_row(json!({
                    "legal_name": "qa-verify-loy-owner-legal",
                    "preferred_name": "qa-verify-loy-owner",
                    "kind": "adult",
                    "archived": false
                })),
            )?;
            Ok(p.values.get("id").and_then(Value::as_i64).unwrap())
        })
        .unwrap();

    let hotel = book
        .create_loyalty_program(NewLoyaltyProgram {
            name: "qa-verify-hotel-pts".to_string(),
            kind: "hotel".to_string(),
            unit: "points".to_string(),
            primary_owner_id: p_loyalty,
            additional_owner_ids: Vec::new(),
            linked_account_ids: Vec::new(),
            expiration_policy: Some("Expires after 12 months".to_string()),
            next_expiration_on: Some(Date::from_ymd(2026, 12, 31)),
            next_expiration_amount: Some(1_000_000),
            login_url: None,
            login_username: None,
            notes: Some("qa-verify-platinum".to_string()),
        })
        .unwrap();
    book.save_loyalty_balance(LoyaltyBalanceEdit {
        program_id: hotel.id,
        expected_version: hotel.version,
        balance: Some(1_000_000),
        as_of: today,
    })
    .unwrap();

    // Loyalty points MUST be completely absent from live net worth and stored snapshots!
    let nw_after = book.live_net_worth(None, true).unwrap();
    let snap_after = book.snapshot_now().unwrap();
    assert_eq!(nw_after.total_minor, nw_before.total_minor);
    assert_eq!(snap_after.total_minor, snap_before.total_minor);

    // Search finds loyalty program name/unit/notes.
    assert!(book
        .search("qa-verify-hotel-pts")
        .unwrap()
        .iter()
        .any(|h| h.table == "loyalty_program" && h.field == "name"));

    // Deleting a person referenced by loyalty_program_owner fails with PersonInUse.
    let del_person = book.run_txn(|tx| tx.delete("person", &json!(p_loyalty)));
    assert_eq!(del_person.err(), Some(BookError::PersonInUse));
}

#[test]
fn scoped_loyalty_mutations_and_backdated_activity_match_full_list() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, person_id, card_id) = open_loyalty_book(today);

    let p = book
        .create_loyalty_program(NewLoyaltyProgram {
            name: "Airline Miles".to_string(),
            kind: "airline".to_string(),
            unit: "miles".to_string(),
            primary_owner_id: person_id,
            additional_owner_ids: Vec::new(),
            linked_account_ids: vec![card_id],
            expiration_policy: None,
            next_expiration_on: None,
            next_expiration_amount: None,
            login_url: Some("https://airline.example.invalid".to_string()),
            login_username: Some("flyer".to_string()),
            notes: None,
        })
        .unwrap();
    assert_eq!(p.balance, None);
    assert_eq!(p.staleness, Staleness::Unknown);
    assert_eq!(p.linked_accounts.len(), 1);
    assert_eq!(p.login_username.as_deref(), Some("flyer"));
    assert_eq!(book.get_loyalty_program(p.id).unwrap(), p);

    let p2 = book
        .save_loyalty_balance(LoyaltyBalanceEdit {
            program_id: p.id,
            expected_version: p.version,
            balance: Some(20_000),
            as_of: today,
        })
        .unwrap();
    assert_eq!(p2.balance, Some(20_000));
    assert_eq!(p2.staleness, Staleness::Fresh);

    // Backdated earn activity keeps newer today balance as latest, matching list_loyalty_programs.
    let p3 = book
        .record_loyalty_activity(LoyaltyActivityInput {
            program_id: p.id,
            expected_version: p2.version,
            activity_on: Date::from_ymd(2026, 6, 1),
            kind: "earn".to_string(),
            delta_points: 5_000,
            notes: Some("retro flight".to_string()),
        })
        .unwrap();
    assert_eq!(p3.balance, Some(20_000));
    assert_eq!(p3.balance_as_of, Some(today));
    assert_eq!(book.list_loyalty_programs().unwrap(), vec![p3.clone()]);

    let acts = book.list_loyalty_activities(Some(p.id)).unwrap();
    assert_eq!(acts.len(), 1);
    assert_eq!(acts[0].program_name, "Airline Miles");
    assert_eq!(acts[0].delta_points, 5_000);
}

#[test]
fn future_loyalty_observations_do_not_leak_and_backdated_activity_uses_as_of_balance() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, person_id, card_id) = open_loyalty_book(today);

    let src = book
        .create_loyalty_program(NewLoyaltyProgram {
            name: "Points Pool".to_string(),
            kind: "card_program".to_string(),
            unit: "points".to_string(),
            primary_owner_id: person_id,
            additional_owner_ids: Vec::new(),
            linked_account_ids: vec![card_id],
            expiration_policy: None,
            next_expiration_on: None,
            next_expiration_amount: None,
            login_url: None,
            login_username: None,
            notes: None,
        })
        .unwrap();
    let dst = book
        .create_loyalty_program(NewLoyaltyProgram {
            name: "Partner Miles".to_string(),
            kind: "airline".to_string(),
            unit: "miles".to_string(),
            primary_owner_id: person_id,
            additional_owner_ids: Vec::new(),
            linked_account_ids: Vec::new(),
            expiration_policy: None,
            next_expiration_on: None,
            next_expiration_amount: None,
            login_url: None,
            login_username: None,
            notes: None,
        })
        .unwrap();

    // Seed historical balance (May 1 = 10_000), today balance (Jun 15 = 20_000),
    // and future observation (Jul 1 = 99_000).
    let src = book
        .save_loyalty_balance(LoyaltyBalanceEdit {
            program_id: src.id,
            expected_version: src.version,
            balance: Some(10_000),
            as_of: Date::from_ymd(2026, 5, 1),
        })
        .unwrap();
    assert_eq!(src.last_checked, None);

    // Future-dated observation must neither leak into current balance nor stamp last_checked.
    let src = book
        .save_loyalty_balance(LoyaltyBalanceEdit {
            program_id: src.id,
            expected_version: src.version,
            balance: Some(99_000),
            as_of: Date::from_ymd(2026, 7, 1),
        })
        .unwrap();
    assert_eq!(src.balance, Some(10_000));
    assert_eq!(src.balance_as_of, Some(Date::from_ymd(2026, 5, 1)));
    assert_eq!(src.last_checked, None);

    let src = book
        .save_loyalty_balance(LoyaltyBalanceEdit {
            program_id: src.id,
            expected_version: src.version,
            balance: Some(20_000),
            as_of: today,
        })
        .unwrap();
    assert_eq!(src.balance, Some(20_000));
    assert_eq!(src.balance_as_of, Some(today));
    assert_eq!(src.last_checked, Some(today));
    assert_eq!(
        book.list_loyalty_programs()
            .unwrap()
            .iter()
            .find(|p| p.id == src.id)
            .unwrap()
            .balance,
        Some(20_000)
    );
    assert_eq!(
        book.list_cards(RegisterFilter::default()).unwrap()[0].loyalty_points_balance,
        Some(20_000)
    );

    // Backdated earn (+2_500 on May 15) must add to May 1's 10_000 -> 12_500 (not 20_000 or 99_000).
    let src = book
        .record_loyalty_activity(LoyaltyActivityInput {
            program_id: src.id,
            expected_version: src.version,
            activity_on: Date::from_ymd(2026, 5, 15),
            kind: "earn".to_string(),
            delta_points: 2_500,
            notes: Some("retro bonus".to_string()),
        })
        .unwrap();
    assert_eq!(src.balance, Some(20_000));
    let may15_bal = book
        .read_txn(|tx| {
            let mut found = None;
            for row in tx.all_rows("loyalty_observation")? {
                if row.values.get("program_id").and_then(Value::as_i64) == Some(src.id)
                    && row.values.get("as_of").and_then(Value::as_str) == Some("2026-05-15")
                {
                    found = row.values.get("balance").and_then(Value::as_i64);
                }
            }
            Ok(found)
        })
        .unwrap();
    assert_eq!(may15_bal, Some(12_500));

    // Backdated transfer on May 20 debits from May 15's 12_500 (so transferring 15_000 is rejected!).
    let over_hist = book.transfer_loyalty_points(LoyaltyTransferInput {
        from_program_id: src.id,
        to_program_id: dst.id,
        activity_on: Date::from_ymd(2026, 5, 20),
        from_points: 15_000,
        to_points: 15_000,
        expected_from_version: src.version,
        expected_to_version: dst.version,
        notes: None,
    });
    assert_eq!(
        over_hist.err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );

    // Transferring 5_000 on May 20 writes 7_500 on src and 5_000 on dst for May 20.
    let (src_after, dst_after) = book
        .transfer_loyalty_points(LoyaltyTransferInput {
            from_program_id: src.id,
            to_program_id: dst.id,
            activity_on: Date::from_ymd(2026, 5, 20),
            from_points: 5_000,
            to_points: 5_000,
            expected_from_version: src.version,
            expected_to_version: dst.version,
            notes: None,
        })
        .unwrap();
    assert_eq!(src_after.balance, Some(20_000));
    assert_eq!(dst_after.balance, Some(5_000));
    let may20_src_bal = book
        .read_txn(|tx| {
            let mut found = None;
            for row in tx.all_rows("loyalty_observation")? {
                if row.values.get("program_id").and_then(Value::as_i64) == Some(src.id)
                    && row.values.get("as_of").and_then(Value::as_str) == Some("2026-05-20")
                {
                    found = row.values.get("balance").and_then(Value::as_i64);
                }
            }
            Ok(found)
        })
        .unwrap();
    assert_eq!(may20_src_bal, Some(7_500));
}
