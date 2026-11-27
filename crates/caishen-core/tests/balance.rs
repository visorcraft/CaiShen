use caishen_core::*;
use serde_json::{json, Map, Value};

fn json_row(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        _ => panic!("expected JSON object row"),
    }
}

fn open_migrated_book(today: Date) -> (tempfile::TempDir, Book) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("qa-verify-balance");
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

fn insert_person(book: &mut Book, name: &str, kind: &str) -> i64 {
    book.run_txn(|tx| {
        let row = tx.insert(
            "person",
            json_row(json!({
                "legal_name": format!("{name}-legal"),
                "preferred_name": name,
                "kind": kind,
                "archived": false
            })),
        )?;
        Ok(row.values.get("id").and_then(Value::as_i64).unwrap())
    })
    .unwrap()
}

fn insert_account(book: &mut Book, fields: Value, owners: &[(i64, i64)]) -> i64 {
    book.run_txn(|tx| {
        let acc = tx.insert("account", json_row(fields))?;
        let acc_id = acc.values.get("id").and_then(Value::as_i64).unwrap();
        for (pos, &(person_id, weight)) in owners.iter().enumerate() {
            tx.insert(
                "account_owner",
                json_row(json!({
                    "account_id": acc_id,
                    "person_id": person_id,
                    "position": pos as i64,
                    "share_weight": weight
                })),
            )?;
        }
        Ok(acc_id)
    })
    .unwrap()
}

#[test]
fn save_today_updates_observation_version_last_checked_and_snapshot_atomically() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = insert_person(&mut book, "qa-verify-p1", "adult");
    let checking = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-checking",
            "kind": "checking",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );

    // Forced failure after observation insert must leave neither observation, version bump, nor snapshot.
    book.set_fail_after_observation_insert(true);
    let failed = book.save_balance(SaveBalance {
        account_id: checking,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(10_000),
            as_of: today,
        },
    });
    assert!(failed.is_err());
    book.set_fail_after_observation_insert(false);

    assert!(book.snapshot_on(today).unwrap().is_none());
    let obs_count = book
        .read_txn(|tx| Ok(tx.all_rows("balance_observation")?.len()))
        .unwrap();
    assert_eq!(obs_count, 0);
    let version = book
        .read_txn(|tx| {
            let row = tx.get_by_pk("account", &json!(checking))?.unwrap();
            Ok(row.values.get("version").and_then(Value::as_i64).unwrap())
        })
        .unwrap();
    assert_eq!(version, 1);

    // Now perform the real save.
    let key = Uuid::new_v4();
    let outcome = book
        .save_balance(SaveBalance {
            account_id: checking,
            expected_version: 1,
            idempotency_key: key,
            edit: BalanceEdit::Set {
                amount: Some(10_000),
                as_of: today,
            },
        })
        .unwrap();

    let obs = match outcome {
        SaveOutcome::Applied(obs) => obs,
        other => panic!("expected Applied, got {other:?}"),
    };
    assert_eq!(obs.amount, Some(10_000));
    assert_eq!(obs.as_of, today);
    assert_eq!(obs.version, 2);

    let snap = book.snapshot_on(today).unwrap().expect("today snapshot");
    assert_eq!(snap.origin, SnapshotOrigin::Computed);
    assert!(!snap.revised);
    assert_eq!(snap.total_minor, 10_000);

    // Verify last_checked stamped to today.
    let last_checked = book
        .read_txn(|tx| {
            let row = tx.get_by_pk("account", &json!(checking))?.unwrap();
            Ok(row
                .values
                .get("last_checked")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned))
        })
        .unwrap();
    assert_eq!(last_checked.as_deref(), Some("2026-03-15"));
}

#[test]
fn idempotency_key_replays_without_appending_second_observation() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = insert_person(&mut book, "qa-verify-p1", "adult");
    let acc = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-savings",
            "kind": "savings",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );

    let key = Uuid::new_v4();
    let cmd = SaveBalance {
        account_id: acc,
        expected_version: 1,
        idempotency_key: key,
        edit: BalanceEdit::Set {
            amount: Some(50_000),
            as_of: today,
        },
    };
    let first = book.save_balance(cmd.clone()).unwrap();
    let first_obs = match first {
        SaveOutcome::Applied(obs) => obs,
        other => panic!("expected Applied, got {other:?}"),
    };

    let replay = book.save_balance(cmd).unwrap();
    assert_eq!(replay, SaveOutcome::Replay(first_obs));

    let obs_count = book
        .read_txn(|tx| Ok(tx.all_rows("balance_observation")?.len()))
        .unwrap();
    assert_eq!(obs_count, 1);
}

#[test]
fn stale_expected_version_returns_conflict_and_writes_nothing() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = insert_person(&mut book, "qa-verify-p1", "adult");
    let acc = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-conflict",
            "kind": "checking",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );

    book.save_balance(SaveBalance {
        account_id: acc,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(10_000),
            as_of: today,
        },
    })
    .unwrap();

    // Second save still expecting version 1 conflicts.
    let conflict = book
        .save_balance(SaveBalance {
            account_id: acc,
            expected_version: 1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(20_000),
                as_of: today,
            },
        })
        .unwrap();
    assert_eq!(conflict, SaveOutcome::Conflict { current_version: 2 });

    let obs_count = book
        .read_txn(|tx| Ok(tx.all_rows("balance_observation")?.len()))
        .unwrap();
    assert_eq!(obs_count, 1);
    assert_eq!(book.snapshot_on(today).unwrap().unwrap().total_minor, 10_000);
}

#[test]
fn backdated_observation_preserves_last_checked_and_does_not_replace_snapshots() {
    let today = Date::from_ymd(2026, 3, 15);
    let past = Date::from_ymd(2026, 3, 1);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = insert_person(&mut book, "qa-verify-p1", "adult");
    let acc = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-backdate",
            "kind": "checking",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );

    // Record an imported snapshot on `past`.
    book.insert_imported_snapshot(past, true, &[(Bucket::Cash, 5_000)], 5_000)
        .unwrap();

    // Backdated observation on `past` before any today edit: last_checked stays None, imported untouched.
    let res = book
        .save_balance(SaveBalance {
            account_id: acc,
            expected_version: 1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(9_000),
                as_of: past,
            },
        })
        .unwrap();
    assert!(matches!(res, SaveOutcome::Applied(_)));

    let last_checked = book
        .read_txn(|tx| {
            let row = tx.get_by_pk("account", &json!(acc))?.unwrap();
            Ok(row
                .values
                .get("last_checked")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned))
        })
        .unwrap();
    assert_eq!(last_checked, None);
    assert!(book.snapshot_on(today).unwrap().is_none());
    let imported = book.snapshot_on(past).unwrap().unwrap();
    assert_eq!(imported.origin, SnapshotOrigin::Imported);
    assert_eq!(imported.total_minor, 5_000);

    // Now set today's balance, then add another backdated observation and confirm today's snapshot stays intact.
    book.save_balance(SaveBalance {
        account_id: acc,
        expected_version: 2,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(12_000),
            as_of: today,
        },
    })
    .unwrap();
    book.save_balance(SaveBalance {
        account_id: acc,
        expected_version: 3,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(8_000),
            as_of: Date::from_ymd(2026, 3, 10),
        },
    })
    .unwrap();

    assert_eq!(book.snapshot_on(today).unwrap().unwrap().total_minor, 12_000);
}

#[test]
fn clearing_balance_appends_unknown_and_same_date_later_recorded_at_wins() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = insert_person(&mut book, "qa-verify-p1", "adult");
    let acc = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-clear",
            "kind": "checking",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );

    // Two observations on the same as_of date: later recorded_at wins.
    book.save_balance(SaveBalance {
        account_id: acc,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(10_000),
            as_of: today,
        },
    })
    .unwrap();
    let second = book
        .save_balance(SaveBalance {
            account_id: acc,
            expected_version: 2,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(25_000),
                as_of: today,
            },
        })
        .unwrap();
    assert!(matches!(second, SaveOutcome::Applied(_)));
    assert_eq!(book.snapshot_on(today).unwrap().unwrap().total_minor, 25_000);

    // Clear the balance: appends unknown observation; previous 25_000 must NOT become current again.
    book.save_balance(SaveBalance {
        account_id: acc,
        expected_version: 3,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: None,
            as_of: today,
        },
    })
    .unwrap();

    let snap = book.snapshot_on(today).unwrap().unwrap();
    assert_eq!(snap.total_minor, 0);
    assert_eq!(snap.gaps.len(), 1);
    assert_eq!(snap.gaps[0].account_id, Some(acc));
    assert_eq!(snap.gaps[0].reason, "unknown_balance");

    // Clearing to unknown on `today` stamps `last_checked = today`, so the account keeps
    // `Staleness::Unknown` and `balance_minor = None` while leaving Needs review until stale.
    let cleared_row = book.get_account_row(acc, today).unwrap();
    assert_eq!(cleared_row.staleness, Staleness::Unknown);
    assert_eq!(cleared_row.balance_minor, None);
    assert_eq!(cleared_row.last_checked, Some(today));
    assert!(book.needs_review(today).unwrap().is_empty());

    // Advancing past `aging_days` (30) brings the Unknown account back into Needs review.
    let after_aging = Date::from_ymd(2026, 4, 15); // 31 days after 2026-03-15
    let review = book.needs_review(after_aging).unwrap();
    assert_eq!(review.len(), 1);
    assert_eq!(review[0].staleness, Staleness::Unknown);
    assert_eq!(review[0].balance_minor, None);

    // ConfirmUnchanged stamps last_checked without writing an observation.
    let before_obs = book
        .read_txn(|tx| Ok(tx.all_rows("balance_observation")?.len()))
        .unwrap();
    let confirmed = book
        .save_balance(SaveBalance {
            account_id: acc,
            expected_version: 4,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::ConfirmUnchanged,
        })
        .unwrap();
    assert_eq!(confirmed, SaveOutcome::Confirmed);
    let after_obs = book
        .read_txn(|tx| Ok(tx.all_rows("balance_observation")?.len()))
        .unwrap();
    assert_eq!(after_obs, before_obs);
}

#[test]
fn footer_person_filter_shares_and_household_single_counting() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = insert_person(&mut book, "qa-verify-p1", "adult");
    let p2 = insert_person(&mut book, "qa-verify-p2", "adult");
    let p3 = insert_person(&mut book, "qa-verify-p3", "adult");

    // Joint account across 3 equal owners: 100 -> 34, 33, 33 with 34 on primary (p1).
    let equal_joint = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-joint-equal",
            "kind": "checking",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1), (p2, 1), (p3, 1)],
    );
    book.save_balance(SaveBalance {
        account_id: equal_joint,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(100),
            as_of: today,
        },
    })
    .unwrap();

    // Weighted joint account (1 and 3): 100 -> 25 on p1, 75 on p2.
    let weighted_joint = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-joint-weighted",
            "kind": "savings",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1), (p2, 3)],
    );
    book.save_balance(SaveBalance {
        account_id: weighted_joint,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(100),
            as_of: today,
        },
    })
    .unwrap();

    // Unfiltered household footer counts each joint account once: 100 + 100 = 200.
    let all = book.footer(RegisterFilter::default()).unwrap();
    assert_eq!(all.visible_total_minor, 200);
    assert_eq!(all.household_total_minor, 200);
    assert_eq!(all.person_share_minor, None);

    // Filter to p1 (owns both): visible full = 200, share = 34 + 25 = 59, household = 200.
    let f1 = book
        .footer(RegisterFilter {
            person_id: Some(p1),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(f1.visible_total_minor, 200);
    assert_eq!(f1.person_share_minor, Some(59));
    assert_eq!(f1.household_total_minor, 200);

    // Filter to p2 (owns both): visible full = 200, share = 33 + 75 = 108, household = 200.
    let f2 = book
        .footer(RegisterFilter {
            person_id: Some(p2),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(f2.visible_total_minor, 200);
    assert_eq!(f2.person_share_minor, Some(108));
    assert_eq!(f2.household_total_minor, 200);

    // Filter to p3 (owns equal_joint only): visible full = 100, share = 33, household = 200.
    let f3 = book
        .footer(RegisterFilter {
            person_id: Some(p3),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(f3.visible_total_minor, 100);
    assert_eq!(f3.person_share_minor, Some(33));
    assert_eq!(f3.household_total_minor, 200);
}

#[test]
fn closed_accounts_and_contributor_date_windows_follow_spec() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = insert_person(&mut book, "qa-verify-p1", "adult");

    // Open cash: 10_000.
    let open_cash = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-open-cash",
            "kind": "checking",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );
    // Closed card with non-zero balance 1_000 -> STAYS in snapshot (-1_000).
    let closed_card_owed = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-closed-card-owed",
            "kind": "credit_card",
            "currency": "USD",
            "opened_on": "2025-01-01",
            "closed_on": "2026-02-01",
            "counts_toward_net_worth": false, // debt cannot be switched off
            "bucket": "liability",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );
    // Closed card with unknown balance -> excluded and counted in snapshot_gap.
    let closed_card_unknown = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-closed-card-unknown",
            "kind": "credit_card",
            "currency": "USD",
            "opened_on": "2025-01-01",
            "closed_on": "2026-02-01",
            "counts_toward_net_worth": true,
            "bucket": "liability",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );
    // Closed cash with zero balance -> leaves total, no gap.
    let closed_cash_zero = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-closed-cash-zero",
            "kind": "checking",
            "currency": "USD",
            "opened_on": "2025-01-01",
            "closed_on": "2026-02-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );
    // Account opened AFTER today -> excluded, no gap.
    let _future_cash = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-future-cash",
            "kind": "checking",
            "currency": "USD",
            "opened_on": "2026-04-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );

    book.save_balance(SaveBalance {
        account_id: closed_card_owed,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(1_000),
            as_of: Date::from_ymd(2026, 2, 1),
        },
    })
    .unwrap();
    book.save_balance(SaveBalance {
        account_id: closed_cash_zero,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(0),
            as_of: Date::from_ymd(2026, 2, 1),
        },
    })
    .unwrap();
    book.save_balance(SaveBalance {
        account_id: open_cash,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(10_000),
            as_of: today,
        },
    })
    .unwrap();

    let snap = book.snapshot_on(today).unwrap().unwrap();
    // 10_000 cash - 1_000 closed card debt = 9_000.
    assert_eq!(snap.total_minor, 9_000);
    assert_eq!(snap.gaps.len(), 1);
    assert_eq!(snap.gaps[0].account_id, Some(closed_card_unknown));
    assert_eq!(snap.gaps[0].reason, "unknown_balance");
}

#[test]
fn card_utilization_handles_absent_zero_and_positive_limits() {
    assert_eq!(credit_utilization(Some(2_500), None), None);
    assert_eq!(credit_utilization(Some(2_500), Some(0)), None);
    assert_eq!(credit_utilization(None, Some(10_000)), None);
    assert_eq!(credit_utilization(Some(2_500), Some(10_000)), Some(0.25));
}

#[test]
fn session_undo_keeps_50_edits_and_refuses_version_mismatch() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = insert_person(&mut book, "qa-verify-p1", "adult");
    let acc = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-undo",
            "kind": "checking",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );

    // Initial baseline outside session: balance 1_000, version becomes 2.
    book.save_balance(SaveBalance {
        account_id: acc,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(1_000),
            as_of: today,
        },
    })
    .unwrap();

    let session = Session::new();
    let mut ver = 2i64;
    for i in 1..=50i64 {
        let out = book
            .save_balance_in_session(
                &session,
                SaveBalance {
                    account_id: acc,
                    expected_version: ver,
                    idempotency_key: Uuid::new_v4(),
                    edit: BalanceEdit::Set {
                        amount: Some(1_000 + i * 100),
                        as_of: today,
                    },
                },
            )
            .unwrap();
        match out {
            SaveOutcome::Applied(obs) => ver = obs.version,
            other => panic!("expected Applied, got {other:?}"),
        }
    }
    assert_eq!(ver, 52);
    assert_eq!(book.snapshot_on(today).unwrap().unwrap().total_minor, 6_000);

    // Undo all 50 edits -> restores baseline (1_000) while bumping version monotonically (52 -> 102).
    let mut undone_version = ver;
    for _ in 0..50 {
        let outcome = book.undo_last(&session).unwrap();
        match outcome {
            UndoOutcome::Undone(row) => {
                assert_eq!(row.version, undone_version + 1);
                undone_version = row.version;
            }
            other => panic!("expected Undone, got {other:?}"),
        }
    }
    assert_eq!(undone_version, 102);
    assert_eq!(book.snapshot_on(today).unwrap().unwrap().total_minor, 1_000);

    // Undo #51 is refused (Empty).
    assert_eq!(book.undo_last(&session).unwrap(), UndoOutcome::Empty);

    // Make one session edit (version 102 -> 103), then an external write (version 103 -> 104).
    let applied_after_undo = book
        .save_balance_in_session(
            &session,
            SaveBalance {
                account_id: acc,
                expected_version: undone_version,
                idempotency_key: Uuid::new_v4(),
                edit: BalanceEdit::Set {
                    amount: Some(2_000),
                    as_of: today,
                },
            },
        )
        .unwrap();
    assert!(matches!(applied_after_undo, SaveOutcome::Applied(_)));
    let external = book
        .save_balance(SaveBalance {
            account_id: acc,
            expected_version: undone_version + 1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(3_000),
                as_of: today,
            },
        })
        .unwrap();
    assert!(matches!(external, SaveOutcome::Applied(_)));

    // Undo must refuse due to version mismatch and return the refreshed current row.
    match book.undo_last(&session).unwrap() {
        UndoOutcome::VersionMismatch { current_row } => {
            assert_eq!(current_row.version, undone_version + 2);
            assert_eq!(current_row.balance_minor, Some(3_000));
        }
        other => panic!("expected VersionMismatch, got {other:?}"),
    }
}

#[test]
fn cash_house_card_net_worth_and_pending_excluded() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = insert_person(&mut book, "qa-verify-p1", "adult");

    let cash = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-cash",
            "kind": "checking",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );
    let house = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-house",
            "kind": "other_asset",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "real_estate",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );
    let card = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-card",
            "kind": "credit_card",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "liability",
            "business": false,
            "version": 1,
            "credit_limit": 50_000,
            "pending_amount": 500
        }),
        &[(p1, 1)],
    );

    for (id, amt) in [(cash, 10_000), (house, 100_000), (card, 1_000)] {
        book.save_balance(SaveBalance {
            account_id: id,
            expected_version: 1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(amt),
                as_of: today,
            },
        })
        .unwrap();
    }

    let snap = book.snapshot_on(today).unwrap().unwrap();
    // Cash 10000 + House 100000 - Card 1000 = 109000; pending 500 is NOT added on top.
    assert_eq!(snap.total_minor, 109_000);

    // Pending is still stored and summed on the card footer.
    let card_footer = book
        .footer(RegisterFilter {
            kinds: Some(vec!["credit_card".to_string()]),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(card_footer.visible_total_minor, 1_000);
    assert_eq!(card_footer.pending_total_minor, 500);
    assert_eq!(card_footer.credit_limit_total_minor, 50_000);
}

#[test]
fn imported_snapshot_keeps_unallocated_and_explicit_revise_recomputes_with_gaps_and_quotes() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = insert_person(&mut book, "qa-verify-p1", "adult");

    // Seed foreign currencies: EUR (scale 2, with quote) and JPY (scale 0, NO quote).
    book.run_txn(|tx| {
        tx.insert("currency", json_row(json!({ "code": "EUR", "scale": 2 })))?;
        tx.insert("currency", json_row(json!({ "code": "JPY", "scale": 0 })))?;
        tx.insert(
            "quote",
            json_row(json!({
                "base_code": "EUR",
                "quote_currency": "USD",
                "numerator": 110,
                "denominator": 100,
                "as_of": "2026-03-10"
            })),
        )?;
        Ok(())
    })
    .unwrap();

    let card = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-card",
            "kind": "credit_card",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "liability",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );
    let eur_cash = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-eur",
            "kind": "checking",
            "currency": "EUR",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );
    let jpy_cash = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-jpy-no-quote",
            "kind": "checking",
            "currency": "JPY",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );
    let unknown_cash = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-unknown",
            "kind": "savings",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );

    // Insert an imported snapshot on `today` where recorded total (25_000) differs from sum (20_000).
    let imported = book
        .insert_imported_snapshot(today, true, &[(Bucket::Cash, 20_000)], 25_000)
        .unwrap();
    assert_eq!(imported.origin, SnapshotOrigin::Imported);
    assert_eq!(imported.unallocated, 5_000);
    assert_eq!(imported.total_minor, 25_000);

    // Balance edits on `today` must NOT replace the imported snapshot.
    for (id, amt) in [(card, 1_000), (eur_cash, 10_000), (jpy_cash, 5_000)] {
        book.save_balance(SaveBalance {
            account_id: id,
            expected_version: 1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(amt),
                as_of: today,
            },
        })
        .unwrap();
    }
    let still_imported = book.snapshot_on(today).unwrap().unwrap();
    assert_eq!(still_imported.origin, SnapshotOrigin::Imported);
    assert!(!still_imported.revised);
    assert_eq!(still_imported.unallocated, 5_000);
    assert_eq!(still_imported.total_minor, 25_000);

    // Explicit revise converts to computed, marks revised, sets unallocated=0, includes card & EUR quote, lists both gaps.
    let revised = book.revise_snapshot(today).unwrap();
    assert_eq!(revised.origin, SnapshotOrigin::Computed);
    assert!(revised.revised);
    assert_eq!(revised.unallocated, 0);
    // EUR 10_000 * 110/100 = 11_000 USD; minus card 1_000 = 10_000.
    assert_eq!(revised.total_minor, 10_000);
    assert_eq!(revised.quotes.len(), 1);
    assert_eq!(revised.quotes[0].base_code, "EUR");
    assert_eq!(revised.quotes[0].numerator, 110);
    assert_eq!(revised.quotes[0].denominator, 100);

    assert_eq!(revised.gaps.len(), 2);
    assert!(revised
        .gaps
        .iter()
        .any(|g| g.account_id == Some(jpy_cash) && g.reason == "missing_quote"));
    assert!(revised
        .gaps
        .iter()
        .any(|g| g.account_id == Some(unknown_cash) && g.reason == "unknown_balance"));
}

#[test]
fn snapshot_include_entities_follows_business_flag() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let adult = insert_person(&mut book, "qa-verify-adult", "adult");
    let entity = insert_person(&mut book, "qa-verify-llc", "entity");

    let personal_cash = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-personal-cash",
            "kind": "checking",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(adult, 1)],
    );
    let biz_cash = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-biz-cash",
            "kind": "checking",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": true,
            "version": 1
        }),
        &[(entity, 1)],
    );

    book.save_balance(SaveBalance {
        account_id: personal_cash,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(10_000),
            as_of: today,
        },
    })
    .unwrap();
    book.save_balance(SaveBalance {
        account_id: biz_cash,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(40_000),
            as_of: today,
        },
    })
    .unwrap();

    // Default include_entities = true -> counts both once (50_000).
    let with_entities = book.snapshot_on(today).unwrap().unwrap();
    assert!(with_entities.include_entities);
    assert_eq!(with_entities.total_minor, 50_000);

    // Turn include_entities off in book_settings, save again -> excludes business account (10_000).
    book.set_include_entities(false).unwrap();
    book.save_balance(SaveBalance {
        account_id: personal_cash,
        expected_version: 2,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(10_000),
            as_of: today,
        },
    })
    .unwrap();
    let without_entities = book.snapshot_on(today).unwrap().unwrap();
    assert!(!without_entities.include_entities);
    assert_eq!(without_entities.total_minor, 10_000);
}

#[test]
fn locked_book_rejects_footer_needs_review_and_search() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    book.lock();
    assert_eq!(book.footer(RegisterFilter::default()).err(), Some(BookError::Locked));
    assert_eq!(book.needs_review(today).err(), Some(BookError::Locked));
    assert_eq!(book.search("qa-verify").err(), Some(BookError::Locked));
}

#[test]
fn scoped_single_account_row_undo_needs_review_and_uncached_edit_match_full_views() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = insert_person(&mut book, "Alice", "adult");
    let p2 = insert_person(&mut book, "Bob", "adult");
    book.upsert_currency("EUR", 2).unwrap();
    book.add_quote(NewQuote {
        base_code: "EUR".to_string(),
        quote_currency: "USD".to_string(),
        numerator: 110,
        denominator: 100,
        as_of: today,
    })
    .unwrap();

    let fx_acc = book
        .create_account(NewAccount {
            name: "qa-verify-eur-joint".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            currency: "EUR".to_string(),
            bucket: None,
            business: Some(false),
            primary_owner_id: p1,
            additional_owner_ids: vec![p2],
            notes: Some("joint euro".to_string()),
            secret_note: None,
            last4: Some("4242".to_string()),
            due_day: None,
            statement_close_day: None,
            credit_limit: None,
            annual_fee: None,
            login_url: Some("https://eurbank.example.invalid".to_string()),
            login_username: Some("alice-eur".to_string()),
        })
        .unwrap();

    // Unknown balance -> appears in needs_review (single-row fast path).
    let review_unknown = book.needs_review(today).unwrap();
    assert_eq!(review_unknown.len(), 1);
    assert_eq!(review_unknown[0], book.get_account_row(fx_acc.id, today).unwrap());

    // Save balance in session and confirm get_account_row matches list_accounts with FX conversion.
    let session = Session::new();
    let save_out = book
        .save_balance_in_session(
            &session,
            SaveBalance {
                account_id: fx_acc.id,
                expected_version: fx_acc.version,
                idempotency_key: Uuid::new_v4(),
                edit: BalanceEdit::Set {
                    amount: Some(10_000),
                    as_of: today,
                },
            },
        )
        .unwrap();
    assert!(matches!(save_out, SaveOutcome::Applied(_)));

    let single = book.get_account_row(fx_acc.id, today).unwrap();
    let listed = book.list_accounts(RegisterFilter::default()).unwrap();
    assert_eq!(listed, vec![single.clone()]);
    assert_eq!(single.balance_minor, Some(10_000));
    assert_eq!(single.converted_balance_minor, Some(11_000));
    assert_eq!(single.owner_ids, vec![p1, p2]);
    assert_eq!(single.login_username.as_deref(), Some("alice-eur"));
    assert_eq!(single.staleness, Staleness::Fresh);

    // All open accounts fresh -> needs_review returns empty via zero-context fast path.
    assert!(book.needs_review(today).unwrap().is_empty());

    // Undo restores Unknown balance via scoped single-row builder and matches get_account_row.
    let undone = book.undo_last(&session).unwrap();
    match undone {
        UndoOutcome::Undone(row) => {
            assert_eq!(row.balance_minor, None);
            assert_eq!(row.converted_balance_minor, None);
            assert_eq!(row.staleness, Staleness::Unknown);
            assert_eq!(row, book.get_account_row(fx_acc.id, today).unwrap());
        }
        other => panic!("expected Undone, got {other:?}"),
    }

    // Direct uncached `apply_balance_edit_in_txn` streaming scan updates balance and version cleanly.
    let next_ver = book.get_account_row(fx_acc.id, today).unwrap().version;
    let applied = book
        .run_txn(|tx| {
            apply_balance_edit_in_txn(
                tx,
                &SaveBalance {
                    account_id: fx_acc.id,
                    expected_version: next_ver,
                    idempotency_key: Uuid::new_v4(),
                    edit: BalanceEdit::Set {
                        amount: Some(25_000),
                        as_of: today,
                    },
                },
                today,
            )
            .map_err(|e| mongreldb_kit::KitError::Validation(e.to_string()))
        })
        .unwrap();
    assert!(matches!(applied.outcome, SaveOutcome::Applied(_)));
    let after_direct = book.get_account_row(fx_acc.id, today).unwrap();
    assert_eq!(after_direct.balance_minor, Some(25_000));
    assert_eq!(after_direct.converted_balance_minor, Some(27_500));
    assert_eq!(after_direct.last_checked, Some(today));
}

#[test]
fn closed_debt_stays_in_household_footer_when_hidden_and_needs_review_matches() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = insert_person(&mut book, "qa-verify-p1", "adult");

    let open_cash = insert_account(
        &mut book,
        json!({
            "name": "open-cash",
            "kind": "checking",
            "currency": "USD",
            "opened_on": "2025-01-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );
    let open_card = insert_account(
        &mut book,
        json!({
            "name": "open-card",
            "kind": "credit_card",
            "currency": "USD",
            "opened_on": "2025-01-01",
            "counts_toward_net_worth": true,
            "bucket": "liability",
            "business": false,
            "credit_limit": 10_000,
            "version": 1
        }),
        &[(p1, 1)],
    );
    let closed_unpaid_card = insert_account(
        &mut book,
        json!({
            "name": "closed-unpaid-card",
            "kind": "credit_card",
            "currency": "USD",
            "opened_on": "2025-01-01",
            "closed_on": "2026-03-01",
            "counts_toward_net_worth": true,
            "bucket": "liability",
            "business": false,
            "credit_limit": 10_000,
            "version": 1
        }),
        &[(p1, 1)],
    );
    let _closed_unknown_card = insert_account(
        &mut book,
        json!({
            "name": "closed-unknown-card",
            "kind": "credit_card",
            "currency": "USD",
            "opened_on": "2025-01-01",
            "closed_on": "2026-03-01",
            "counts_toward_net_worth": true,
            "bucket": "liability",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );
    let closed_cash = insert_account(
        &mut book,
        json!({
            "name": "closed-cash",
            "kind": "checking",
            "currency": "USD",
            "opened_on": "2025-01-01",
            "closed_on": "2026-03-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );

    for (acc, amt) in [
        (open_cash, 10_000),
        (open_card, 300),
        (closed_unpaid_card, 2_000),
        (closed_cash, 50_000),
    ] {
        book.save_balance(SaveBalance {
            account_id: acc,
            expected_version: 1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(amt),
                as_of: Date::from_ymd(2026, 2, 1),
            },
        })
        .unwrap();
    }

    let hidden = book
        .footer(RegisterFilter {
            include_closed: false,
            ..Default::default()
        })
        .unwrap();
    let shown = book
        .footer(RegisterFilter {
            include_closed: true,
            ..Default::default()
        })
        .unwrap();

    // Visible totals reflect only visible rows when closed rows are hidden.
    assert_eq!(hidden.visible_total_minor, 10_300);
    assert_eq!(hidden.visible_excluded_count, 0);
    // Unfiltered household totals are invariant under `include_closed`: closed unpaid debt
    // (2_000) and closed unknown debt (1 excluded) stay counted, while closed cash (50_000) leaves.
    assert_eq!(hidden.household_total_minor, 12_300);
    assert_eq!(hidden.household_excluded_count, 1);
    assert_eq!(shown.household_total_minor, hidden.household_total_minor);
    assert_eq!(
        shown.household_excluded_count,
        hidden.household_excluded_count
    );
    assert_eq!(shown.visible_total_minor, 12_300);
    assert_eq!(shown.visible_excluded_count, 1);

    // `needs_review_view_snapshot` footer matches `footer(RegisterFilter::default())`.
    let (_, nr_footer, _, _) = book.needs_review_view_snapshot().unwrap();
    assert_eq!(nr_footer, hidden);
}

#[test]
fn saving_today_balance_updates_last_checked_and_snapshot_despite_future_observation() {
    let today = Date::from_ymd(2026, 3, 15);
    let future = Date::from_ymd(2026, 4, 1);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = insert_person(&mut book, "qa-verify-future", "adult");
    let acc = insert_account(
        &mut book,
        json!({
            "name": "checking-with-future",
            "kind": "checking",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );

    // Record a future-dated observation first (must not update today's snapshot or last_checked).
    book.save_balance(SaveBalance {
        account_id: acc,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(99_000),
            as_of: future,
        },
    })
    .unwrap();
    assert_eq!(book.snapshot_on(today).unwrap(), None);
    assert_eq!(book.get_account_row(acc, today).unwrap().last_checked, None);

    // Now save today's balance: must stamp last_checked and update today's snapshot to 25_000.
    book.save_balance(SaveBalance {
        account_id: acc,
        expected_version: 2,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(25_000),
            as_of: today,
        },
    })
    .unwrap();
    let row = book.get_account_row(acc, today).unwrap();
    assert_eq!(row.balance_minor, Some(25_000));
    assert_eq!(row.last_checked, Some(today));
    let snap = book.snapshot_on(today).unwrap().expect("today snapshot");
    assert_eq!(snap.total_minor, 25_000);
    assert_eq!(book.live_net_worth(None, true).unwrap().total_minor, 25_000);
}

#[test]
fn utilization_sort_places_none_before_negative_credit_balances() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = insert_person(&mut book, "qa-verify-util", "adult");

    let card_neg = insert_account(
        &mut book,
        json!({
            "name": "card-negative-util",
            "kind": "credit_card",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "liability",
            "business": false,
            "credit_limit": 10_000,
            "version": 1
        }),
        &[(p1, 1)],
    );
    let card_none = insert_account(
        &mut book,
        json!({
            "name": "card-no-limit",
            "kind": "credit_card",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "liability",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );
    let card_pos = insert_account(
        &mut book,
        json!({
            "name": "card-positive-util",
            "kind": "credit_card",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "liability",
            "business": false,
            "credit_limit": 10_000,
            "version": 1
        }),
        &[(p1, 1)],
    );

    for (acc, amt) in [(card_neg, -20_000), (card_none, 5_000), (card_pos, 5_000)] {
        book.save_balance(SaveBalance {
            account_id: acc,
            expected_version: 1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(amt),
                as_of: today,
            },
        })
        .unwrap();
    }

    let asc = book
        .list_accounts(RegisterFilter {
            sort_by: Some("utilization".to_string()),
            sort_dir: SortDirection::Asc,
            ..Default::default()
        })
        .unwrap();
    let asc_ids: Vec<i64> = asc.iter().map(|r| r.id).collect();
    assert_eq!(asc_ids, vec![card_none, card_neg, card_pos]);

    let desc = book
        .list_accounts(RegisterFilter {
            sort_by: Some("utilization".to_string()),
            sort_dir: SortDirection::Desc,
            ..Default::default()
        })
        .unwrap();
    let desc_ids: Vec<i64> = desc.iter().map(|r| r.id).collect();
    assert_eq!(desc_ids, vec![card_pos, card_neg, card_none]);
}

#[test]
fn open_card_utilization_numerator_excludes_charge_cards_without_positive_limit() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = insert_person(&mut book, "qa-verify-card-util", "adult");
    book.upsert_currency("JPY", 0).unwrap();

    // Standard revolving card with $10,000 limit and $2,500 balance -> 25% utilization.
    let revolving = insert_account(
        &mut book,
        json!({
            "name": "revolving-card",
            "kind": "credit_card",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "liability",
            "business": false,
            "credit_limit": 1_000_000,
            "version": 1
        }),
        &[(p1, 1)],
    );
    // Charge card with no preset spending limit (`credit_limit: None`) and $5,000 balance.
    let charge_card = insert_account(
        &mut book,
        json!({
            "name": "charge-card-no-limit",
            "kind": "credit_card",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "liability",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );
    // Card with explicit zero limit and $1,000 balance.
    let zero_limit_card = insert_account(
        &mut book,
        json!({
            "name": "zero-limit-card",
            "kind": "credit_card",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "liability",
            "business": false,
            "credit_limit": 0,
            "version": 1
        }),
        &[(p1, 1)],
    );
    // Foreign-currency card with positive limit and balance but no JPY->USD quote.
    let unquoted_jpy_card = insert_account(
        &mut book,
        json!({
            "name": "unquoted-jpy-card",
            "kind": "credit_card",
            "currency": "JPY",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "liability",
            "business": false,
            "credit_limit": 500_000,
            "version": 1
        }),
        &[(p1, 1)],
    );

    for (acc, amt) in [
        (revolving, 250_000),
        (charge_card, 500_000),
        (zero_limit_card, 100_000),
        (unquoted_jpy_card, 50_000),
    ] {
        book.save_balance(SaveBalance {
            account_id: acc,
            expected_version: 1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(amt),
                as_of: today,
            },
        })
        .unwrap();
    }

    let f = book.footer(RegisterFilter::default()).unwrap();
    // All three USD cards count toward visible & household debt totals: 250k + 500k + 100k = 850k.
    assert_eq!(f.visible_total_minor, 850_000);
    assert_eq!(f.household_total_minor, 850_000);
    assert_eq!(f.visible_excluded_count, 1);
    assert_eq!(f.household_excluded_count, 1);
    // Utilization numerator & denominator include ONLY the revolving card with positive converted limit.
    assert_eq!(f.credit_limit_total_minor, 1_000_000);
    assert_eq!(f.open_card_balance_total_minor, 250_000);
}

#[test]
fn needs_review_dismisses_reviewed_unknown_accounts_on_confirm_or_clear_until_aging_expires() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = insert_person(&mut book, "qa-verify-review-owner", "adult");

    // Account 1: never-checked Unknown balance.
    let unknown_acc = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-unknown-card",
            "kind": "credit_card",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "liability",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );

    // Account 2: stale known balance (checked 45 days before `today`).
    let stale_acc = insert_account(
        &mut book,
        json!({
            "name": "qa-verify-stale-checking",
            "kind": "checking",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "last_checked": "2026-01-29",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );
    book.save_balance(SaveBalance {
        account_id: stale_acc,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(500_000),
            as_of: Date::from_ymd(2026, 1, 29),
        },
    })
    .unwrap();

    // Both accounts appear initially in `needs_review` and `needs_review_view_snapshot`.
    let initial = book.needs_review(today).unwrap();
    let (initial_snap_rows, initial_footer, _, _) = book.needs_review_view_snapshot().unwrap();
    assert_eq!(initial.len(), 2);
    assert_eq!(initial_snap_rows, initial);
    assert_eq!(initial_footer.visible_excluded_count, 1);

    // 1. ConfirmUnchanged on Unknown account dismisses it from Needs review while keeping
    //    `Staleness::Unknown`, `balance_minor == None`, and footer exclusion intact.
    let confirmed = book
        .save_balance(SaveBalance {
            account_id: unknown_acc,
            expected_version: 1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::ConfirmUnchanged,
        })
        .unwrap();
    assert_eq!(confirmed, SaveOutcome::Confirmed);

    let after_confirm = book.needs_review(today).unwrap();
    let (after_confirm_snap, after_confirm_footer, _, _) =
        book.needs_review_view_snapshot().unwrap();
    assert_eq!(after_confirm.len(), 1);
    assert_eq!(after_confirm[0].id, stale_acc);
    assert_eq!(after_confirm_snap, after_confirm);
    assert_eq!(after_confirm_footer.visible_excluded_count, 1);
    assert_eq!(after_confirm_footer.household_excluded_count, 1);

    let unknown_row = book.get_account_row(unknown_acc, today).unwrap();
    assert_eq!(unknown_row.staleness, Staleness::Unknown);
    assert_eq!(unknown_row.balance_minor, None);
    assert_eq!(unknown_row.last_checked, Some(today));

    // 2. Clear to unknown (`Set { amount: None, as_of: today }`) on the Stale account removes it
    //    from both `needs_review` and `needs_review_view_snapshot` while clearing its balance.
    let cleared = book
        .save_balance(SaveBalance {
            account_id: stale_acc,
            expected_version: 2,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: None,
                as_of: today,
            },
        })
        .unwrap();
    assert!(matches!(cleared, SaveOutcome::Applied(_)));

    assert!(book.needs_review(today).unwrap().is_empty());
    let (after_clear_snap, after_clear_footer, snap_today, _) =
        book.needs_review_view_snapshot().unwrap();
    assert!(after_clear_snap.is_empty());
    assert_eq!(after_clear_footer.visible_total_minor, 0);
    assert_eq!(after_clear_footer.visible_excluded_count, 2);
    assert_eq!(after_clear_footer.household_excluded_count, 2);
    assert_eq!(snap_today.unwrap().gaps.len(), 2);

    let cleared_row = book.get_account_row(stale_acc, today).unwrap();
    assert_eq!(cleared_row.staleness, Staleness::Unknown);
    assert_eq!(cleared_row.balance_minor, None);
    assert_eq!(cleared_row.last_checked, Some(today));

    // 3. On day +30 (still <= aging_days = 30), neither Unknown account needs review yet.
    let day_30 = Date::from_ymd(2026, 4, 14);
    book.set_today_override(Some(day_30));
    assert!(book.needs_review(day_30).unwrap().is_empty());
    assert!(book.needs_review_view_snapshot().unwrap().0.is_empty());

    // 4. On day +31 (> aging_days = 30), BOTH Unknown accounts reappear in Needs review.
    let day_31 = Date::from_ymd(2026, 4, 15);
    book.set_today_override(Some(day_31));
    let expired = book.needs_review(day_31).unwrap();
    let (expired_snap, _, _, _) = book.needs_review_view_snapshot().unwrap();
    assert_eq!(expired.len(), 2);
    assert_eq!(expired_snap, expired);
    assert!(expired.iter().all(|r| r.staleness == Staleness::Unknown));
}

#[test]
fn nav_counts_matches_every_individual_screen_api_on_populated_book() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = insert_person(&mut book, "qa-verify-nav-p1", "adult");

    // 1. Open checking (stale -> counts in review, register, cards_cash).
    let stale_checking = insert_account(
        &mut book,
        json!({
            "name": "qa-nav-checking",
            "kind": "checking",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "last_checked": "2026-04-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );
    book.save_balance(SaveBalance {
        account_id: stale_checking,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(100_000),
            as_of: Date::from_ymd(2026, 4, 1),
        },
    })
    .unwrap();

    // 2. Open credit card (unknown, never checked -> counts in review, register, cards_cash).
    let _unknown_card = insert_account(
        &mut book,
        json!({
            "name": "qa-nav-card",
            "kind": "credit_card",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "liability",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );

    // 3. Open savings (unknown, confirmed today -> EXCLUDED from review_count, included in register & cards_cash).
    let reviewed_unknown = insert_account(
        &mut book,
        json!({
            "name": "qa-nav-reviewed-unknown",
            "kind": "savings",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );
    book.save_balance(SaveBalance {
        account_id: reviewed_unknown,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::ConfirmUnchanged,
    })
    .unwrap();

    // 4. Closed checking (MUST be excluded from open counts and review_count).
    let _closed_checking = insert_account(
        &mut book,
        json!({
            "name": "qa-nav-closed",
            "kind": "checking",
            "currency": "USD",
            "opened_on": "2025-01-01",
            "closed_on": "2026-05-01",
            "counts_toward_net_worth": true,
            "bucket": "cash",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );

    // 5. Business brokerage account (counts when include_entities=true, excluded from register/investments when false).
    let biz_brokerage = insert_account(
        &mut book,
        json!({
            "name": "qa-nav-biz-brokerage",
            "kind": "brokerage",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "invested",
            "business": true,
            "version": 1
        }),
        &[(p1, 1)],
    );
    book.save_balance(SaveBalance {
        account_id: biz_brokerage,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(500_000),
            as_of: today,
        },
    })
    .unwrap();

    // 6. Open Roth IRA (retirement), open 529 (education), education course, benefits record, and open loan.
    let roth = insert_account(
        &mut book,
        json!({
            "name": "qa-nav-roth",
            "kind": "retirement",
            "subtype": "roth_ira",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "retirement",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );
    book.save_balance(SaveBalance {
        account_id: roth,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(250_000),
            as_of: today,
        },
    })
    .unwrap();

    let edu_529 = insert_account(
        &mut book,
        json!({
            "name": "qa-nav-529",
            "kind": "education",
            "subtype": "529",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "retirement",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );
    book.save_balance(SaveBalance {
        account_id: edu_529,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(120_000),
            as_of: today,
        },
    })
    .unwrap();

    book.create_education_course(NewEducationCourse {
        person_id: p1,
        profile_id: None,
        grade_or_term: Some("Fall 2026".to_string()),
        subject: Some("Math".to_string()),
        course_name: "qa-nav-calculus".to_string(),
        status: Some("in_progress".to_string()),
        estimated_completion_on: None,
        completed_on: None,
        credits_bps: None,
        grade_mark: None,
        notes: None,
    })
    .unwrap();

    book.create_benefits_record(NewBenefitsRecord {
        person_id: p1,
        program_name: "qa-nav-ssa".to_string(),
        login_url: None,
        login_username: None,
        notes: None,
    })
    .unwrap();

    let loan = insert_account(
        &mut book,
        json!({
            "name": "qa-nav-mortgage",
            "kind": "loan",
            "subtype": "mortgage",
            "currency": "USD",
            "opened_on": "2026-01-01",
            "counts_toward_net_worth": true,
            "bucket": "liability",
            "business": false,
            "version": 1
        }),
        &[(p1, 1)],
    );
    book.save_balance(SaveBalance {
        account_id: loan,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(20_000_000),
            as_of: today,
        },
    })
    .unwrap();

    // 7. Open property + closed property + business property.
    book.create_property(NewProperty {
        nickname: "qa-nav-home".to_string(),
        kind: "primary_residence".to_string(),
        street: None,
        locality: None,
        region: None,
        postal_code: None,
        country: None,
        primary_owner_id: p1,
        additional_owner_ids: vec![],
        acquired_on: Some(Date::from_ymd(2024, 1, 1)),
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
    book.create_property(NewProperty {
        nickname: "qa-nav-sold-home".to_string(),
        kind: "rental".to_string(),
        street: None,
        locality: None,
        region: None,
        postal_code: None,
        country: None,
        primary_owner_id: p1,
        additional_owner_ids: vec![],
        acquired_on: Some(Date::from_ymd(2020, 1, 1)),
        closed_on: Some(Date::from_ymd(2026, 2, 1)),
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
    book.create_property(NewProperty {
        nickname: "qa-nav-biz-office".to_string(),
        kind: "other".to_string(),
        street: None,
        locality: None,
        region: None,
        postal_code: None,
        country: None,
        primary_owner_id: p1,
        additional_owner_ids: vec![],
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
        counts_toward_net_worth: Some(true),
        business: Some(true),
        notes: None,
    })
    .unwrap();

    // 8. Policy (personal + business) and Vehicle.
    book.create_policy(NewPolicy {
        policy_type: "home".to_string(),
        carrier_name: "qa-carrier".to_string(),
        policy_number: None,
        last4: None,
        primary_owner_id: p1,
        additional_owner_ids: vec![],
        term_start: None,
        term_end: None,
        renewal_date: None,
        premium_amount: Some(120_000),
        premium_cadence: Some("annual".to_string()),
        next_premium_on: None,
        autopay: true,
        pay_from_account_id: None,
        agent_name: None,
        agent_email: None,
        agent_phone: None,
        agent_company: None,
        login_url: None,
        login_username: None,
        linked_property_id: None,
        linked_vehicle_ids: vec![],
        death_benefit: None,
        cash_value_bucket: None,
        cash_value_counts_toward_net_worth: Some(false),
        no_autopay_warning: false,
        business: Some(false),
        notes: None,
    })
    .unwrap();
    book.create_policy(NewPolicy {
        policy_type: "other".to_string(),
        carrier_name: "qa-biz-carrier".to_string(),
        policy_number: None,
        last4: None,
        primary_owner_id: p1,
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
        death_benefit: None,
        cash_value_bucket: None,
        cash_value_counts_toward_net_worth: Some(false),
        no_autopay_warning: false,
        business: Some(true),
        notes: None,
    })
    .unwrap();
    book.create_vehicle(NewVehicle {
        nickname: "qa-car".to_string(),
        owner_person_id: p1,
        year: Some(2024),
        make: Some("Toyota".to_string()),
        model: Some("Camry".to_string()),
        vin: None,
        vin_last: None,
        plate: None,
        plate_region: None,
        bucket: None,
        counts_toward_net_worth: Some(false),
        business: Some(false),
        notes: None,
    })
    .unwrap();

    // 9. Budget line linked to one service + one unlinked service (unlinked service counts in budget_count).
    let linked_svc = book
        .create_service(NewService {
            name: "qa-nav-linked-isp".to_string(),
            provider_name: "qa-isp".to_string(),
            account_number: None,
            last4: None,
            login_url: None,
            login_username: None,
            service_address: None,
            property_id: None,
            started_on: None,
            rate_text: None,
            rate_detail: None,
            rate_numeric_bps: None,
            rate_lock_ends_on: None,
            autopay: true,
            pay_from_account_id: None,
            autopay_day: None,
            prepaid_through: None,
            url: None,
            notes: None,
        })
        .unwrap();
    let _unlinked_svc = book
        .create_service(NewService {
            name: "qa-nav-unlinked-water".to_string(),
            provider_name: "qa-water".to_string(),
            account_number: None,
            last4: None,
            login_url: None,
            login_username: None,
            service_address: None,
            property_id: None,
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
    book.create_budget_line(NewBudgetLine {
        name: "qa-internet".to_string(),
        amount: 7_500,
        amount_kind: "fixed".to_string(),
        cadence: "monthly".to_string(),
        times_per_year: None,
        due_rule_kind: None,
        due_day: None,
        due_date: None,
        pay_from_account_id: None,
        autopay: true,
        url: None,
        category: "utilities".to_string(),
        tag: None,
        included: true,
        prepaid_through: None,
        link_kind: Some("service".to_string()),
        linked_account_id: None,
        linked_property_id: None,
        linked_service_id: Some(linked_svc.id),
        linked_policy_ids: vec![],
        linked_tax_year: None,
        notes: None,
    })
    .unwrap();

    // 10. Contribution entries (current year 2026 + prior year 2025 -> only 2026 counted).
    book.add_contribution_entry(NewContributionEntry {
        account_id: roth,
        contributed_on: Date::from_ymd(2026, 3, 1),
        tax_year: 2026,
        amount: 200_000,
        source: "employee".to_string(),
        notes: None,
    })
    .unwrap();
    book.add_contribution_entry(NewContributionEntry {
        account_id: roth,
        contributed_on: Date::from_ymd(2025, 3, 1),
        tax_year: 2025,
        amount: 200_000,
        source: "employee".to_string(),
        notes: None,
    })
    .unwrap();

    // 11. Tax year.
    book.create_tax_year(NewTaxYear {
        year: 2026,
        person_id: Some(p1),
        label: Some("Federal".to_string()),
        notes: None,
        seed_us_quarterly: false,
    })
    .unwrap();

    // 12. Loyalty program.
    book.create_loyalty_program(NewLoyaltyProgram {
        name: "qa-miles".to_string(),
        kind: "airline".to_string(),
        unit: "miles".to_string(),
        primary_owner_id: p1,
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

    // 13. Identity doc (expiring in 30 days -> creates agenda item!) + 2 scores for same bureau + 1 for another.
    book.create_identity_document(NewIdentityDocument {
        person_id: p1,
        doc_type: "passport".to_string(),
        issuing_region: Some("US".to_string()),
        document_number: None,
        last4: None,
        license_class: None,
        endorsements: None,
        restrictions: None,
        issued_on: Some(Date::from_ymd(2016, 7, 15)),
        expires_on: Some(Date::from_ymd(2026, 7, 15)),
        name_on_document: None,
        notes: None,
    })
    .unwrap();
    book.add_credit_score(NewCreditScore {
        person_id: p1,
        bureau: "Experian".to_string(),
        score: 760,
        recorded_on: Date::from_ymd(2026, 1, 1),
        notes: None,
    })
    .unwrap();
    book.add_credit_score(NewCreditScore {
        person_id: p1,
        bureau: "experian".to_string(), // same bureau case-insensitively -> 1 latest entry
        score: 780,
        recorded_on: Date::from_ymd(2026, 6, 1),
        notes: None,
    })
    .unwrap();
    book.add_credit_score(NewCreditScore {
        person_id: p1,
        bureau: "Equifax".to_string(),
        score: 775,
        recorded_on: Date::from_ymd(2026, 6, 1),
        notes: None,
    })
    .unwrap();

    // Assert exact parity with every screen API for BOTH include_entities = true and false.
    for include_entities in [true, false] {
        book.set_include_entities(include_entities).unwrap();
        let counts = book.nav_counts().unwrap();

        assert_eq!(counts.review_count, book.needs_review(today).unwrap().len());
        assert_eq!(counts.review_count, 2); // stale_checking + unknown_card (NOT reviewed_unknown or closed!)
        assert_eq!(counts.agenda_count, book.agenda(today).unwrap().len());
        assert!(counts.agenda_count >= 1);
        assert_eq!(
            counts.register_count,
            book.list_accounts(RegisterFilter::default()).unwrap().len()
        );
        assert_eq!(
            counts.credit_cards_count,
            book.list_cards(RegisterFilter::default()).unwrap().len()
        );
        assert_eq!(
            counts.bank_accounts_count,
            book.list_cash_accounts(RegisterFilter::default())
                .unwrap()
                .len()
        );
        assert_eq!(
            counts.investments_count,
            book.list_investments(RegisterFilter::default())
                .unwrap()
                .len()
        );
        let ret_edu_rows = book
            .list_retirement_and_education(RegisterFilter::default())
            .unwrap();
        let expected_retirement = ret_edu_rows
            .iter()
            .filter(|r| r.account.kind == "retirement")
            .count();
        let expected_edu_accounts = ret_edu_rows
            .iter()
            .filter(|r| r.account.kind == "education")
            .count();
        let expected_edu_courses = book.get_education_overview(None).unwrap().courses.len();
        assert_eq!(counts.retirement_count, expected_retirement);
        assert_eq!(counts.retirement_count, 1);
        assert_eq!(
            counts.education_count,
            expected_edu_accounts + expected_edu_courses
        );
        assert_eq!(counts.education_count, 2); // 1 open 529 account + 1 education_course
        assert_eq!(
            counts.benefits_count,
            book.list_benefits_records(None).unwrap().len()
        );
        assert_eq!(counts.benefits_count, 1);
        assert_eq!(
            counts.assets_property_count,
            book.list_loans(RegisterFilter::default()).unwrap().len()
                + book.list_properties(None, false, None).unwrap().0.len()
                + book.list_vehicles(None, None).unwrap().len()
        );
        assert_eq!(
            counts.insurance_count,
            book.list_policies(None, None).unwrap().len()
        );
        let budget_view = book.budget_view(today.year(), today.month()).unwrap();
        let linked_svc_ids: std::collections::HashSet<i64> = budget_view
            .lines
            .iter()
            .filter_map(|l| l.linked_service_id)
            .collect();
        let unlinked_svcs = budget_view
            .services
            .iter()
            .filter(|s| !linked_svc_ids.contains(&s.id))
            .count();
        assert_eq!(counts.budget_count, budget_view.lines.len() + unlinked_svcs);
        assert_eq!(counts.budget_count, 2); // 1 budget_line (linked to ISP) + 1 unlinked water service
        assert_eq!(
            counts.contributions_count,
            book.contributions_overview(today.year())
                .unwrap()
                .entries
                .len()
        );
        assert_eq!(counts.tax_count, book.list_tax_years().unwrap().len());
        assert_eq!(
            counts.loyalty_count,
            book.list_loyalty_programs().unwrap().len()
        );
        assert_eq!(
            counts.identity_count,
            book.list_identity_documents(None).unwrap().len()
                + book.list_latest_credit_scores(None).unwrap().len()
        );
        assert_eq!(counts.identity_count, 3); // 1 passport + 2 distinct bureaus (Experian, Equifax)
        assert_eq!(
            counts.net_worth_count,
            book.list_snapshots().unwrap().len()
        );
        assert!(counts.net_worth_count >= 1);
    }

    // Locked book rejects nav_counts cleanly.
    book.lock();
    assert_eq!(book.nav_counts().err(), Some(BookError::Locked));
}
