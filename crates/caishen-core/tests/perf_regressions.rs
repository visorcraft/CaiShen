use caishen_core::*;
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
