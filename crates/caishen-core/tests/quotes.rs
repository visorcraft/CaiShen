use caishen_core::*;

fn open_migrated_book(today: Date) -> (tempfile::TempDir, Book) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("qa-verify-quotes");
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

fn add_adult(book: &mut Book, name: &str) -> i64 {
    book.create_person(NewPerson {
        legal_name: format!("{name}-legal"),
        preferred_name: name.to_string(),
        kind: "adult".to_string(),
        color: Some("#2D7FF9".to_string()),
        relationship: None,
    })
    .unwrap()
    .id
}

#[test]
fn missing_quote_shows_native_omits_from_total_and_records_snapshot_gap() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = add_adult(&mut book, "qa-verify-investor");

    let btc = book.upsert_currency("BTC", 8).unwrap();
    assert_eq!(btc.code, "BTC");
    assert_eq!(btc.scale, 8);

    let brokerage = book
        .create_account(NewAccount {
            name: "qa-verify-brokerage".to_string(),
            kind: "brokerage".to_string(),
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
    assert_eq!(brokerage.bucket, Bucket::Invested);

    let wallet = book
        .create_account(NewAccount {
            name: "qa-verify-btc-wallet".to_string(),
            kind: "crypto_wallet".to_string(),
            subtype: None,
            primary_owner_id: p1,
            additional_owner_ids: Vec::new(),
            currency: "BTC".to_string(),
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
    assert_eq!(wallet.bucket, Bucket::Invested);

    book.save_balance(SaveBalance {
        account_id: brokerage.id,
        expected_version: brokerage.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(1_000_000), // $10,000.00
            as_of: today,
        },
    })
    .unwrap();
    book.save_balance(SaveBalance {
        account_id: wallet.id,
        expected_version: wallet.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(150_000_000), // 1.50000000 BTC
            as_of: today,
        },
    })
    .unwrap();

    // Missing quote leaves native amount visible and marks missing_quote = true.
    let rows = book.list_investments(RegisterFilter::default()).unwrap();
    assert_eq!(rows.len(), 2);
    let btc_row = rows.iter().find(|r| r.account.id == wallet.id).unwrap();
    assert_eq!(btc_row.account.balance_minor, Some(150_000_000));
    assert_eq!(btc_row.account.converted_balance_minor, None);
    assert!(btc_row.missing_quote);

    // Footer sums only the converted brokerage and records 1 excluded account.
    let footer = book
        .footer(RegisterFilter {
            kinds: Some(INVESTMENT_KINDS.iter().map(|s| (*s).to_string()).collect()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(footer.visible_total_minor, 1_000_000);
    assert_eq!(footer.visible_excluded_count, 1);

    // Today's snapshot omits BTC and writes a missing_quote snapshot_gap row.
    let snap = book.snapshot_on(today).unwrap().expect("today snapshot");
    assert_eq!(snap.total_minor, 1_000_000);
    assert_eq!(snap.gaps.len(), 1);
    assert_eq!(snap.gaps[0].account_id, Some(wallet.id));
    assert_eq!(snap.gaps[0].reason, "missing_quote");
}

#[test]
fn later_quote_does_not_rewrite_snapshot_that_copied_old_rate() {
    let day1 = Date::from_ymd(2026, 3, 15);
    let day2 = Date::from_ymd(2026, 3, 20);
    let (_dir, mut book) = open_migrated_book(day1);
    let p1 = add_adult(&mut book, "qa-verify-eur-owner");

    book.upsert_currency("EUR", 2).unwrap();
    let old_q = book
        .add_quote(NewQuote {
            base_code: "EUR".to_string(),
            quote_currency: "USD".to_string(),
            numerator: 110,
            denominator: 100,
            as_of: Date::from_ymd(2026, 3, 10),
        })
        .unwrap();
    assert_eq!(old_q.numerator, 110);

    let euro_broker = book
        .create_account(NewAccount {
            name: "qa-verify-eur-brokerage".to_string(),
            kind: "brokerage".to_string(),
            subtype: None,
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
        account_id: euro_broker.id,
        expected_version: euro_broker.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(100_000), // 1,000.00 EUR -> 1,100.00 USD
            as_of: day1,
        },
    })
    .unwrap();

    let snap1 = book.snapshot_on(day1).unwrap().expect("day1 snapshot");
    assert_eq!(snap1.total_minor, 110_000);
    assert_eq!(snap1.quotes.len(), 1);
    assert_eq!(snap1.quotes[0].numerator, 110);
    assert_eq!(snap1.quotes[0].denominator, 100);
    assert_eq!(snap1.quotes[0].quote_as_of, Date::from_ymd(2026, 3, 10));

    // Add a later quote on a later date; day1 snapshot must NOT be rewritten.
    book.set_today_override(Some(day2));
    book.add_quote(NewQuote {
        base_code: "EUR".to_string(),
        quote_currency: "USD".to_string(),
        numerator: 120,
        denominator: 100,
        as_of: Date::from_ymd(2026, 3, 18),
    })
    .unwrap();

    let snap1_after = book.snapshot_on(day1).unwrap().expect("day1 still intact");
    assert_eq!(snap1_after.total_minor, 110_000);
    assert_eq!(snap1_after.quotes.len(), 1);
    assert_eq!(snap1_after.quotes[0].numerator, 110);
    assert_eq!(snap1_after.quotes[0].quote_as_of, Date::from_ymd(2026, 3, 10));

    // Saving on day2 uses the newer 120/100 quote without touching day1.
    let updated_row = book.get_account_row(euro_broker.id, day2).unwrap();
    assert_eq!(updated_row.converted_balance_minor, Some(120_000));
    book.save_balance(SaveBalance {
        account_id: euro_broker.id,
        expected_version: updated_row.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(100_000),
            as_of: day2,
        },
    })
    .unwrap();

    let snap2 = book.snapshot_on(day2).unwrap().expect("day2 snapshot");
    assert_eq!(snap2.total_minor, 120_000);
    assert_eq!(snap2.quotes[0].numerator, 120);
    assert_eq!(book.snapshot_on(day1).unwrap().unwrap().total_minor, 110_000);
}

#[test]
fn expected_inflow_open_counts_and_received_leaves_total_plus_receivable_detail() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = add_adult(&mut book, "qa-verify-household");

    let receivable = book
        .create_account(NewAccount {
            name: "qa-verify-loan-to-friend".to_string(),
            kind: "receivable".to_string(),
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
    assert!(receivable.counts_toward_net_worth);
    book.set_receivable_detail(receivable.id, "qa-verify-counterparty")
        .unwrap();

    let inflow = book
        .create_account(NewAccount {
            name: "qa-verify-tax-refund".to_string(),
            kind: "expected_inflow".to_string(),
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
    assert!(inflow.counts_toward_net_worth);
    book.set_expected_inflow_detail(ExpectedInflowDetail {
        account_id: inflow.id,
        reason: Some("qa-verify-federal-refund".to_string()),
        tax_year: Some(2025),
        status: ExpectedInflowStatus::Open,
        received_on: None,
    })
    .unwrap();

    book.save_balance(SaveBalance {
        account_id: receivable.id,
        expected_version: receivable.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(200_000), // $2,000.00
            as_of: today,
        },
    })
    .unwrap();
    book.save_balance(SaveBalance {
        account_id: inflow.id,
        expected_version: inflow.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(500_000), // $5,000.00
            as_of: today,
        },
    })
    .unwrap();

    // Open inflow + receivable both count: $7,000.00.
    let inv_filter = RegisterFilter {
        kinds: Some(INVESTMENT_KINDS.iter().map(|s| (*s).to_string()).collect()),
        ..Default::default()
    };
    assert_eq!(book.footer(inv_filter.clone()).unwrap().visible_total_minor, 700_000);
    assert_eq!(book.snapshot_on(today).unwrap().unwrap().total_minor, 700_000);

    let inv_rows = book.list_investments(RegisterFilter::default()).unwrap();
    let rec_row = inv_rows.iter().find(|r| r.account.id == receivable.id).unwrap();
    assert_eq!(
        rec_row.counterparty_name.as_deref(),
        Some("qa-verify-counterparty")
    );
    let inf_row = inv_rows.iter().find(|r| r.account.id == inflow.id).unwrap();
    assert_eq!(inf_row.inflow_status, Some(ExpectedInflowStatus::Open));
    assert_eq!(inf_row.inflow_tax_year, Some(2025));

    // Mark expected inflow as received -> leaves both footer and today's snapshot cleanly.
    book.set_expected_inflow_detail(ExpectedInflowDetail {
        account_id: inflow.id,
        reason: Some("qa-verify-federal-refund".to_string()),
        tax_year: Some(2025),
        status: ExpectedInflowStatus::Received,
        received_on: Some(today),
    })
    .unwrap();

    let footer_after = book.footer(inv_filter).unwrap();
    assert_eq!(footer_after.visible_total_minor, 200_000);
    assert_eq!(footer_after.visible_excluded_count, 0);

    let snap_after = book.snapshot_on(today).unwrap().unwrap();
    assert_eq!(snap_after.total_minor, 200_000);
    assert!(snap_after.gaps.is_empty());

    let inv_rows_after = book.list_investments(RegisterFilter::default()).unwrap();
    let inf_after = inv_rows_after
        .iter()
        .find(|r| r.account.id == inflow.id)
        .unwrap();
    assert_eq!(inf_after.inflow_status, Some(ExpectedInflowStatus::Received));
    assert_eq!(inf_after.inflow_received_on, Some(today));
}

#[test]
fn foreign_currency_bank_account_is_cash_checking_not_investment() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = add_adult(&mut book, "qa-verify-traveler");

    assert!(!is_investment_kind("checking"));
    assert!(is_investment_kind("brokerage"));

    book.upsert_currency("THB", 2).unwrap();
    let thai_bank = book
        .create_account(NewAccount {
            name: "qa-verify-thb-checking".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: p1,
            additional_owner_ids: Vec::new(),
            currency: "THB".to_string(),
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
    assert_eq!(thai_bank.kind, "checking");
    assert_eq!(thai_bank.bucket, Bucket::Cash);

    book.save_balance(SaveBalance {
        account_id: thai_bank.id,
        expected_version: thai_bank.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(10_000_000), // 100,000.00 THB
            as_of: today,
        },
    })
    .unwrap();

    // Must NOT appear in investments register.
    assert!(book.list_investments(RegisterFilter::default()).unwrap().is_empty());

    // Appears in cash accounts register with native amount visible and missing_quote gap.
    let cash_rows = book
        .list_accounts(RegisterFilter {
            bucket: Some(Bucket::Cash),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(cash_rows.len(), 1);
    assert_eq!(cash_rows[0].balance_minor, Some(10_000_000));
    assert_eq!(cash_rows[0].converted_balance_minor, None);
    let snap = book.snapshot_on(today).unwrap().unwrap();
    assert_eq!(snap.gaps.len(), 1);
    assert_eq!(snap.gaps[0].account_id, Some(thai_bank.id));
    assert_eq!(snap.gaps[0].reason, "missing_quote");

    // Once THB -> USD quote (3/100) is added, revising/saving places converted total in `cash`.
    book.add_quote(NewQuote {
        base_code: "THB".to_string(),
        quote_currency: "USD".to_string(),
        numerator: 3,
        denominator: 100,
        as_of: today,
    })
    .unwrap();
    let refreshed = book.revise_snapshot(today).unwrap();
    assert_eq!(refreshed.total_minor, 300_000);
    assert_eq!(refreshed.buckets, vec![("cash".to_string(), 300_000)]);
}

#[test]
fn quote_and_detail_validation_and_crud() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = add_adult(&mut book, "qa-verify-crud");

    book.upsert_currency("JPY", 0).unwrap();
    assert!(book.list_currencies().unwrap().iter().any(|c| c.code == "JPY" && c.scale == 0));

    // Reject unknown currency, self-quote, bad ratio.
    assert!(book
        .add_quote(NewQuote {
            base_code: "ZZZ".to_string(),
            quote_currency: "USD".to_string(),
            numerator: 1,
            denominator: 1,
            as_of: today,
        })
        .is_err());
    assert!(book
        .add_quote(NewQuote {
            base_code: "USD".to_string(),
            quote_currency: "USD".to_string(),
            numerator: 1,
            denominator: 1,
            as_of: today,
        })
        .is_err());
    assert!(book
        .add_quote(NewQuote {
            base_code: "JPY".to_string(),
            quote_currency: "USD".to_string(),
            numerator: 1,
            denominator: 0,
            as_of: today,
        })
        .is_err());

    let q = book
        .add_quote(NewQuote {
            base_code: "JPY".to_string(),
            quote_currency: "USD".to_string(),
            numerator: 1,
            denominator: 150,
            as_of: today,
        })
        .unwrap();
    assert_eq!(book.list_quotes().unwrap().len(), 1);
    book.delete_quote(q.id).unwrap();
    assert!(book.list_quotes().unwrap().is_empty());

    // Wrong account kind rejected for receivable / expected_inflow details.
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
    assert!(book.set_receivable_detail(checking.id, "someone").is_err());
    assert!(book
        .set_expected_inflow_detail(ExpectedInflowDetail {
            account_id: checking.id,
            reason: None,
            tax_year: None,
            status: ExpectedInflowStatus::Open,
            received_on: None,
        })
        .is_err());

    // Brokerage-only investments list works without scanning receivable/inflow detail tables.
    let brok = book
        .create_account(NewAccount {
            name: "qa-verify-brokerage".to_string(),
            kind: "brokerage".to_string(),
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
    let inv_only = book.list_investments(RegisterFilter::default()).unwrap();
    assert_eq!(inv_only.len(), 1);
    assert_eq!(inv_only[0].account.id, brok.id);
    assert_eq!(inv_only[0].counterparty_name, None);
    assert_eq!(inv_only[0].inflow_status, None);
}

#[test]
fn inverse_quotes_convert_across_scales_with_direct_tiebreak_and_zero_guard() {
    let day1 = Date::from_ymd(2026, 3, 15);
    let day2 = Date::from_ymd(2026, 3, 20);
    let (_dir, mut book) = open_migrated_book(day1);
    let p1 = add_adult(&mut book, "qa-verify-fx-inv");

    book.upsert_currency("JPY", 0).unwrap();
    book.upsert_currency("KWD", 3).unwrap();
    book.upsert_currency("THB", 2).unwrap();
    book.upsert_currency("GBP", 2).unwrap();

    // Inverse quotes quoted as USD -> foreign:
    // 1 USD = 150 JPY (scale 0 -> scale 2), 1 USD = 0.307 KWD (scale 3 -> scale 2),
    // 1 USD = 35 THB (scale 2 -> scale 2), and a non-invertible 0/1 USD -> GBP quote.
    book.add_quote(NewQuote {
        base_code: "USD".to_string(),
        quote_currency: "JPY".to_string(),
        numerator: 150,
        denominator: 1,
        as_of: day1,
    })
    .unwrap();
    book.add_quote(NewQuote {
        base_code: "USD".to_string(),
        quote_currency: "KWD".to_string(),
        numerator: 307,
        denominator: 1_000,
        as_of: day1,
    })
    .unwrap();
    book.add_quote(NewQuote {
        base_code: "USD".to_string(),
        quote_currency: "THB".to_string(),
        numerator: 35,
        denominator: 1,
        as_of: day1,
    })
    .unwrap();
    book.add_quote(NewQuote {
        base_code: "USD".to_string(),
        quote_currency: "GBP".to_string(),
        numerator: 0,
        denominator: 1,
        as_of: day1,
    })
    .unwrap();

    let make_acc = |book: &mut Book, name: &str, currency: &str| {
        book.create_account(NewAccount {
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
        })
        .unwrap()
    };

    let jpy_acc = make_acc(&mut book, "jpy-cash", "JPY");
    let kwd_acc = make_acc(&mut book, "kwd-cash", "KWD");
    let thb_acc = make_acc(&mut book, "thb-cash", "THB");
    let gbp_acc = make_acc(&mut book, "gbp-cash", "GBP");

    // 150 JPY -> $1.00 (100 cents); 0.307 KWD (307 minor) -> $1.00 (100 cents);
    // -1.00 THB (-100 minor) / 35 = -2.857... -> -3 cents (half-away symmetry).
    for (acc, amt) in [
        (&jpy_acc, 150_i64),
        (&kwd_acc, 307_i64),
        (&thb_acc, -100_i64),
        (&gbp_acc, 5_000_i64),
    ] {
        book.save_balance(SaveBalance {
            account_id: acc.id,
            expected_version: acc.version,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(amt),
                as_of: day1,
            },
        })
        .unwrap();
    }

    assert_eq!(
        book.get_account_row(jpy_acc.id, day1)
            .unwrap()
            .converted_balance_minor,
        Some(100)
    );
    assert_eq!(
        book.get_account_row(kwd_acc.id, day1)
            .unwrap()
            .converted_balance_minor,
        Some(100)
    );
    assert_eq!(
        book.get_account_row(thb_acc.id, day1)
            .unwrap()
            .converted_balance_minor,
        Some(-3)
    );
    // Zero-numerator inverse quote is never inverted (no div-by-zero; stays missing_quote).
    assert_eq!(
        book.get_account_row(gbp_acc.id, day1)
            .unwrap()
            .converted_balance_minor,
        None
    );

    let snap1 = book.snapshot_on(day1).unwrap().expect("day1 snapshot");
    // 100 + 100 - 3 = 197 cents; GBP recorded as missing_quote gap.
    assert_eq!(snap1.total_minor, 197);
    assert_eq!(snap1.gaps.len(), 1);
    assert_eq!(snap1.gaps[0].account_id, Some(gbp_acc.id));
    assert_eq!(snap1.gaps[0].reason, "missing_quote");
    // Copied snapshot quotes preserve exact original (USD, JPY/KWD/THB) pairs without collision.
    assert_eq!(snap1.quotes.len(), 3);
    assert!(snap1
        .quotes
        .iter()
        .any(|q| q.base_code == "USD" && q.quote_currency == "JPY" && q.numerator == 150 && q.denominator == 1));

    // Same-date direct quote beats inverse quote on tie-break (THB -> USD = 1/25 -> -4 cents).
    book.add_quote(NewQuote {
        base_code: "THB".to_string(),
        quote_currency: "USD".to_string(),
        numerator: 1,
        denominator: 25,
        as_of: day1,
    })
    .unwrap();
    assert_eq!(
        book.get_account_row(thb_acc.id, day1)
            .unwrap()
            .converted_balance_minor,
        Some(-4)
    );

    // Newer-date inverse quote beats older direct quote (day2 USD -> THB = 50/1 -> -2 cents).
    book.add_quote(NewQuote {
        base_code: "USD".to_string(),
        quote_currency: "THB".to_string(),
        numerator: 50,
        denominator: 1,
        as_of: day2,
    })
    .unwrap();
    assert_eq!(
        book.get_account_row(thb_acc.id, day2)
            .unwrap()
            .converted_balance_minor,
        Some(-2)
    );
    // Day1 still resolves the day1 direct quote (-4 cents).
    assert_eq!(
        book.get_account_row(thb_acc.id, day1)
            .unwrap()
            .converted_balance_minor,
        Some(-4)
    );
}

#[test]
fn delete_currency_checks_both_sides_of_historical_snapshot_quotes() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let owner_id = add_adult(&mut book, "qa-verify-snapshot-owner");
    for (currency, base_code, quote_currency) in [("EUR", "EUR", "USD"), ("JPY", "USD", "JPY")] {
        book.upsert_currency(currency, iso4217_currency_scale(currency).unwrap())
            .unwrap();
        let quote = book.add_quote(NewQuote {
            base_code: base_code.into(),
            quote_currency: quote_currency.into(),
            numerator: 2,
            denominator: 1,
            as_of: today,
        })
        .unwrap();
        let account = book
            .create_account(NewAccount {
                name: format!("qa-verify-snapshot-{currency}"),
                kind: "checking".into(),
                subtype: None,
                primary_owner_id: owner_id,
                additional_owner_ids: vec![],
                currency: currency.into(),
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
        let SaveOutcome::Applied(obs) = book
            .save_balance(SaveBalance {
                account_id: account.id,
                expected_version: account.version,
                idempotency_key: Uuid::new_v4(),
                edit: BalanceEdit::Set {
                    amount: Some(100),
                    as_of: today,
                },
            })
            .unwrap()
        else {
            panic!("expected an observation for {currency}");
        };
        let snapshot = book.snapshot_on(today).unwrap().unwrap();
        assert!(snapshot
            .quotes
            .iter()
            .any(|row| row.base_code == base_code && row.quote_currency == quote_currency));

        book.set_today_override(Some(today.add_days(1).unwrap()));
        book.delete_account(account.id, obs.version).unwrap();
        book.delete_quote(quote.id).unwrap();
        assert_eq!(
            book.delete_currency(currency).err(),
            Some(BookError::InvalidConstraint(ConstraintKind::Restrict)),
            "{currency}"
        );
        book.delete_snapshot(snapshot.id).unwrap();
        book.delete_currency(currency).unwrap();
        book.set_today_override(Some(today));
    }
}
