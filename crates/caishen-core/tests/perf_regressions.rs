use caishen_core::*;
use serde_json::{Map, Value};
use uuid::Uuid;

fn new_account(
    name: &str,
    kind: &str,
    subtype: Option<&str>,
    owner_id: i64,
    currency: &str,
) -> NewAccount {
    NewAccount {
        name: name.to_string(),
        kind: kind.to_string(),
        subtype: subtype.map(str::to_string),
        primary_owner_id: owner_id,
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
    }
}

#[test]
fn composite_views_caches_and_sidecars_match_reference_methods() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("perf-regressions-book");
    let schema = book_schema();
    let mut book = Book::create(
        &path,
        &schema,
        "correct-horse-battery",
        "correct-horse-battery",
        true,
        "America/Chicago",
    )
    .unwrap();
    // 1. Currency scale cache invalidation on migrate() and upsert_currency().
    assert!(book.currency_scale("USD").is_err());
    book.migrate().unwrap();
    let today = book.today().unwrap();
    let session = Session::new();

    assert_eq!(book.currency_scale("USD").unwrap(), 2);
    assert_eq!(book.currency_scale("USD").unwrap(), 2);
    assert!(book.currency_scale("XTS").is_err());
    book.upsert_currency("XTS", 3).unwrap();
    assert_eq!(book.currency_scale("XTS").unwrap(), 3);
    book.upsert_currency("EUR", 2).unwrap();
    assert_eq!(book.currency_scale("EUR").unwrap(), 2);

    // 2. Seed people & diverse accounts across every register.
    let alice = book
        .create_person(NewPerson {
            legal_name: "Alice Café".to_string(),
            preferred_name: "Alice".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();
    let bob = book
        .create_person(NewPerson {
            legal_name: "Bob".to_string(),
            preferred_name: "Bob".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();

    // Cash checking account (USD) with Unicode note for search test.
    let mut checking_in = new_account("Primary Checking", "checking", None, alice.id, "USD");
    checking_in.notes = Some("Monthly Café allowance".to_string());
    checking_in.secret_note = Some("ultra-secret-token-999".to_string());
    let checking = book.create_account(checking_in).unwrap();
    book.save_balance_in_session(
        &session,
        SaveBalance {
            account_id: checking.id,
            expected_version: checking.version,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(250_000),
                as_of: today,
            },
        },
    )
    .unwrap();

    // Business cash account (tests include_entities divergence between needs_review and footer).
    let mut biz_in = new_account("Studio Operating", "checking", None, alice.id, "USD");
    biz_in.business = Some(true);
    let _biz = book.create_account(biz_in).unwrap();

    // Credit card with autopay pointing to checking (tests list_cards / cards_view_snapshot without duplicate scan).
    let mut card_in = new_account("Travel Card", "credit_card", None, alice.id, "USD");
    card_in.credit_limit = Some(500_000);
    let card = book.create_account(card_in).unwrap();
    book.set_card_extras(CardExtrasInput {
        account_id: card.id,
        full_number: None,
        clear_full_number: false,
        expiration: None,
        clear_expiration: false,
        cvv: None,
        clear_cvv: false,
        pin: None,
        clear_pin: false,
        last4: Some("4242".to_string()),
        network: Some("Visa".to_string()),
        product: Some("Reserve".to_string()),
        annual_fee_due_on: None,
        promo_apr_ends_on: None,
        payoff_payment_amount: None,
        payoff_cadence: None,
        payoff_target_date: None,
        signup_bonus_status: "unknown".to_string(),
        signup_bonus_spend_required: None,
        signup_bonus_spend_so_far: None,
        signup_bonus_deadline: None,
        signup_bonus_reward_text: None,
        autopay_kind: Some("statement".to_string()),
        autopay_day: Some(15),
        pay_from_account_id: Some(checking.id),
        debit_draws_from_account_id: None,
    })
    .unwrap();
    book.save_balance(SaveBalance {
        account_id: card.id,
        expected_version: card.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(35_000),
            as_of: today,
        },
    })
    .unwrap();

    // Investment account in EUR with missing quote -> creates a missing_quote snapshot gap.
    let inv = book
        .create_account(new_account(
            "Euro Brokerage",
            "brokerage",
            None,
            bob.id,
            "EUR",
        ))
        .unwrap();
    book.save_balance(SaveBalance {
        account_id: inv.id,
        expected_version: inv.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(100_000),
            as_of: today,
        },
    })
    .unwrap();

    // Expected inflow marked received -> remains in list_accounts, excluded from footer.
    let inflow = book
        .create_account(new_account(
            "Tax Refund",
            "expected_inflow",
            None,
            alice.id,
            "USD",
        ))
        .unwrap();
    book.save_balance(SaveBalance {
        account_id: inflow.id,
        expected_version: inflow.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(40_000),
            as_of: today,
        },
    })
    .unwrap();
    book.set_expected_inflow_detail(ExpectedInflowDetail {
        account_id: inflow.id,
        reason: Some("Refund".to_string()),
        tax_year: Some(i64::from(today.year())),
        status: ExpectedInflowStatus::Received,
        received_on: Some(today),
    })
    .unwrap();

    // Two Roth IRA accounts for Alice (tests shared room even when one is filtered out).
    let roth1 = book
        .create_account(new_account(
            "Roth Alpha",
            "retirement",
            Some("roth_ira"),
            alice.id,
            "USD",
        ))
        .unwrap();
    let roth2 = book
        .create_account(new_account(
            "Roth Beta",
            "retirement",
            Some("roth_ira"),
            alice.id,
            "USD",
        ))
        .unwrap();
    let subtypes = book.list_account_subtypes(Some("retirement")).unwrap();
    let roth_subtype_id = subtypes
        .iter()
        .find(|s| s.code == "roth_ira")
        .expect("seeded roth_ira subtype")
        .id;
    book.upsert_contribution_limit(UpsertContributionLimit {
        person_id: alice.id,
        subtype_id: roth_subtype_id,
        tax_year: today.year(),
        limit_amount: 700_000,
        note: None,
    })
    .unwrap();
    book.add_contribution_entry(NewContributionEntry {
        account_id: roth1.id,
        contributed_on: today,
        tax_year: today.year(),
        amount: 200_000,
        source: "employee".to_string(),
        notes: None,
    })
    .unwrap();
    book.add_contribution_entry(NewContributionEntry {
        account_id: roth2.id,
        contributed_on: today,
        tax_year: today.year(),
        amount: 150_000,
        source: "employee".to_string(),
        notes: None,
    })
    .unwrap();

    // Loan + Property (property left without value -> creates unknown_property_value gap).
    let loan = book
        .create_account(new_account(
            "Home Mortgage",
            "loan",
            Some("mortgage"),
            alice.id,
            "USD",
        ))
        .unwrap();
    book.save_balance(SaveBalance {
        account_id: loan.id,
        expected_version: loan.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(15_000_000),
            as_of: today,
        },
    })
    .unwrap();
    let prop = book
        .create_property(NewProperty {
            nickname: "Maple House".to_string(),
            kind: "primary_residence".to_string(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: alice.id,
            additional_owner_ids: Vec::new(),
            acquired_on: None,
            closed_on: None,
            value_basis: None,
            hoa_amount: None,
            hoa_cadence: None,
            property_tax_amount: None,
            property_tax_cadence: None,
            linked_loan_id: Some(loan.id),
            linked_policy_id: None,
            bucket: None,
            counts_toward_net_worth: Some(true),
            business: Some(false),
            notes: None,
        })
        .unwrap();

    // 3. Composite single-txn helpers must match individual reference methods identically.
    book.set_include_entities(false).unwrap();
    let snap_today = book.snapshot_on(today).unwrap();

    for filter in [
        RegisterFilter::default(),
        RegisterFilter {
            person_id: Some(alice.id),
            ..RegisterFilter::default()
        },
        RegisterFilter {
            filter_field: Some("name".to_string()),
            filter_value: Some("roth".to_string()),
            ..RegisterFilter::default()
        },
    ] {
        let (rows, footer, snap) = book.accounts_view_snapshot(filter.clone()).unwrap();
        assert_eq!(rows, book.list_accounts(filter.clone()).unwrap());
        assert_eq!(footer, book.footer(filter.clone()).unwrap());
        assert_eq!(snap, snap_today);

        let (f2, s2) = book.footer_and_snapshot(filter.clone()).unwrap();
        assert_eq!(f2, footer);
        assert_eq!(s2, snap_today);

        let (row1, f3, s3) = book
            .account_row_footer_and_snapshot(checking.id, filter.clone())
            .unwrap();
        assert_eq!(row1, book.get_account_row(checking.id, today).unwrap());
        assert_eq!(f3, footer);
        assert_eq!(s3, snap_today);
    }

    // Needs review composite matches individual methods even with include_entities=false & business account.
    let (nr_rows, nr_footer, nr_snap, nr_date) = book.needs_review_view_snapshot().unwrap();
    assert_eq!(nr_rows, book.needs_review(today).unwrap());
    assert_eq!(nr_footer, book.footer(RegisterFilter::default()).unwrap());
    assert_eq!(nr_snap, snap_today);
    assert_eq!(nr_date, today);

    // Register-specific composite views match individual methods.
    let (inv_rows, inv_footer, inv_snap) = book
        .investments_view_snapshot(RegisterFilter::default())
        .unwrap();
    assert_eq!(
        inv_rows,
        book.list_investments(RegisterFilter::default()).unwrap()
    );
    assert_eq!(inv_snap, snap_today);
    assert_eq!(
        inv_footer,
        book.footer(RegisterFilter {
            kinds: Some(INVESTMENT_KINDS.iter().map(|s| s.to_string()).collect()),
            ..RegisterFilter::default()
        })
        .unwrap()
    );

    // Filtered retirement view (only "Roth Beta") must still reflect shared room with "Roth Alpha" (350k left).
    let roth_filter = RegisterFilter {
        filter_field: Some("name".to_string()),
        filter_value: Some("beta".to_string()),
        ..RegisterFilter::default()
    };
    let (ret_rows, _, ret_snap) = book
        .retirement_and_education_view_snapshot(roth_filter.clone())
        .unwrap();
    assert_eq!(ret_rows.len(), 1);
    assert_eq!(ret_rows[0].account.id, roth2.id);
    assert_eq!(ret_rows[0].ytd_employee_contributions_minor, 150_000);
    assert_eq!(ret_rows[0].shared_owner_room_minor, Some(350_000));
    assert_eq!(
        ret_rows,
        book.list_retirement_and_education(roth_filter).unwrap()
    );
    assert_eq!(ret_snap, snap_today);

    let (card_rows, _, card_snap) = book.cards_view_snapshot(RegisterFilter::default()).unwrap();
    assert_eq!(card_rows.len(), 1);
    assert_eq!(
        card_rows[0].pay_from_account_name.as_deref(),
        Some("Primary Checking")
    );
    assert_eq!(
        card_rows,
        book.list_cards(RegisterFilter::default()).unwrap()
    );
    assert_eq!(card_snap, snap_today);

    let (cash_rows, _, cash_snap) = book
        .cash_accounts_view_snapshot(RegisterFilter::default())
        .unwrap();
    assert_eq!(
        cash_rows,
        book.list_cash_accounts(RegisterFilter::default()).unwrap()
    );
    assert_eq!(cash_snap, snap_today);

    let (loan_rows, _, loan_snap) = book.loans_view_snapshot(RegisterFilter::default()).unwrap();
    assert_eq!(
        loan_rows,
        book.list_loans(RegisterFilter::default()).unwrap()
    );
    assert_eq!(loan_snap, snap_today);

    let (prop_rows, prop_footer, prop_snap) =
        book.properties_view_snapshot(None, false, None).unwrap();
    let (ref_prop_rows, ref_prop_footer) = book.list_properties(None, false, None).unwrap();
    assert_eq!(prop_rows, ref_prop_rows);
    assert_eq!(prop_footer, ref_prop_footer);
    assert_eq!(prop_snap, snap_today);

    // 4. Net worth overview & O(gaps) lookup_gap_labels.
    assert_eq!(
        book.lookup_gap_labels(&[]).unwrap(),
        (
            std::collections::HashMap::new(),
            std::collections::HashMap::new()
        )
    );
    let (live_nw, all_snaps, default_ent, acc_labels, prop_labels) =
        book.net_worth_overview_snapshot(None, None).unwrap();
    assert_eq!(live_nw, book.live_net_worth(None, false).unwrap());
    assert_eq!(all_snaps, book.list_snapshots().unwrap());
    assert!(!default_ent);
    assert_eq!(
        acc_labels.get(&inv.id).map(String::as_str),
        Some("Euro Brokerage")
    );
    assert_eq!(
        prop_labels.get(&prop.id).map(String::as_str),
        Some("Maple House")
    );

    // 5. Budget view with multiple tax_year-linked lines loads TaxBudgetContext once & matches.
    let ty = book
        .create_tax_year(NewTaxYear {
            year: today.year(),
            person_id: None,
            label: Some(format!("{} Federal", today.year())),
            seed_us_quarterly: false,
            notes: None,
        })
        .unwrap();
    book.add_tax_installment(NewTaxInstallment {
        tax_year_id: ty.id,
        period_label: "Q4".to_string(),
        due_date: today,
        amount_due: Some(600_000),
        notes: None,
    })
    .unwrap();
    for line_name in ["Tax Line A", "Tax Line B"] {
        book.create_budget_line(NewBudgetLine {
            name: line_name.to_string(),
            amount: 50_000,
            amount_kind: "estimate".to_string(),
            cadence: "monthly".to_string(),
            times_per_year: None,
            due_rule_kind: None,
            due_day: None,
            due_date: None,
            pay_from_account_id: Some(checking.id),
            autopay: false,
            url: None,
            category: "Taxes".to_string(),
            tag: None,
            included: true,
            prepaid_through: None,
            link_kind: Some("tax_year".to_string()),
            linked_account_id: None,
            linked_property_id: None,
            linked_service_id: None,
            linked_policy_ids: Vec::new(),
            linked_tax_year: Some(today.year()),
            notes: None,
        })
        .unwrap();
    }
    let bv = book.budget_view(today.year(), today.month()).unwrap();
    assert_eq!(bv.lines.len(), 2);
    for line in &bv.lines {
        assert_eq!(line.source_amount_minor, Some(600_000));
    }
    assert!(bv
        .contribution_facts
        .iter()
        .any(|f| f.account_id == roth1.id && f.shared_remaining_room_minor == Some(350_000)));

    // 6. Search ASCII + Unicode case-insensitivity and secret exclusion.
    let hits_unicode = book.search("CAFÉ").unwrap();
    assert!(hits_unicode
        .iter()
        .any(|h| h.table == "person" && h.record_id == alice.id));
    assert!(hits_unicode
        .iter()
        .any(|h| h.table == "account" && h.record_id == checking.id));
    assert!(book.search("ultra-secret-token").unwrap().is_empty());

    // 7. Undo precision: custom-column undo preserves obs_cache; balance undo reverts obs_cache.
    let cdef = book
        .create_custom_column_def(NewCustomColumnDef {
            register: "account".to_string(),
            name: "Tier".to_string(),
            col_type: "text".to_string(),
            sort_order: 0,
        })
        .unwrap();
    let checking_now = book.get_account_row(checking.id, today).unwrap();
    book.set_custom_column_value_checked(
        SetCustomColumnValueChecked {
            column_def_id: cdef.id,
            record_id: checking.id,
            value_text: Some("Gold".to_string()),
            expected_record_version: Some(checking_now.version),
            expected_cell_version: Some(None),
        },
        Some(&session),
    )
    .unwrap();
    assert!(matches!(
        book.undo_last(&session).unwrap(),
        UndoOutcome::Undone(_)
    ));
    assert!(book
        .list_custom_column_values("account", Some(checking.id))
        .unwrap()
        .is_empty());
    assert_eq!(
        book.get_account_row(checking.id, today).unwrap().balance_minor,
        Some(250_000)
    );

    // Now undo the earlier balance save on checking -> obs_cache immediately reflects None.
    assert!(matches!(
        book.undo_last(&session).unwrap(),
        UndoOutcome::Undone(_)
    ));
    assert_eq!(
        book.get_account_row(checking.id, today).unwrap().balance_minor,
        None
    );

    // 8. account_row_footer_and_snapshot with filter.as_of != today converts row using today's quotes
    //    and footer using filter.as_of's quotes.
    book.add_quote(NewQuote {
        base_code: "EUR".to_string(),
        quote_currency: "USD".to_string(),
        numerator: 110,
        denominator: 100,
        as_of: today,
    })
    .unwrap();
    let later = Date::from_ymd(today.year() + 1, 1, 15);
    book.set_today_override(Some(later));
    book.add_quote(NewQuote {
        base_code: "EUR".to_string(),
        quote_currency: "USD".to_string(),
        numerator: 125,
        denominator: 100,
        as_of: later,
    })
    .unwrap();
    let past_filter = RegisterFilter {
        as_of: Some(today),
        ..RegisterFilter::default()
    };
    assert_eq!(
        book.get_account_row(inv.id, today)
            .unwrap()
            .converted_balance_minor,
        Some(110_000)
    );
    let (inv_row_today, past_footer, later_snap) = book
        .account_row_footer_and_snapshot(inv.id, past_filter.clone())
        .unwrap();
    assert_eq!(inv_row_today.converted_balance_minor, Some(125_000));
    assert_eq!(inv_row_today, book.get_account_row(inv.id, later).unwrap());
    assert_eq!(past_footer, book.footer(past_filter).unwrap());
    assert_eq!(later_snap, book.snapshot_on(later).unwrap());
    book.set_today_override(None);

    // 9. add_attachment_shared (&self) with small payload persists cleanly across lock/reopen.
    let small_payload = b"receipt-pdf-bytes".to_vec();
    let att = book
        .add_attachment_shared(NewAttachment {
            record_table: "account".to_string(),
            record_id: checking.id,
            filename: "receipt.bin".to_string(),
            mime_type: "application/octet-stream".to_string(),
            bytes: small_payload.clone(),
            notes: None,
        })
        .unwrap();
    book.lock();

    let reopened = Book::open(&path, "correct-horse-battery").unwrap();
    assert_eq!(reopened.currency_scale("XTS").unwrap(), 3);
    assert_eq!(
        reopened.read_attachment_bytes(att.id).unwrap().bytes,
        small_payload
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
