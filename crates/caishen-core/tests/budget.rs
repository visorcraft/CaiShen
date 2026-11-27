use caishen_core::*;
use serde_json::{json, Map, Value};

fn json_row(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        _ => panic!("expected JSON object row"),
    }
}

fn open_budget_book(today: Date) -> (tempfile::TempDir, Book, i64, i64) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("qa-verify-budget");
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

    let (person_id, checking_id) = book
        .run_txn(|tx| {
            let p = tx.insert(
                "person",
                json_row(json!({
                    "legal_name": "qa-verify-budget-adult-legal",
                    "preferred_name": "qa-verify-budget-adult",
                    "kind": "adult",
                    "archived": false
                })),
            )?;
            let person_id = p.values.get("id").and_then(Value::as_i64).unwrap();

            let checking = tx.insert(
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
            let checking_id = checking.values.get("id").and_then(Value::as_i64).unwrap();
            tx.insert(
                "account_owner",
                json_row(json!({
                    "account_id": checking_id,
                    "person_id": person_id,
                    "position": 0,
                    "share_weight": 1
                })),
            )?;
            Ok((person_id, checking_id))
        })
        .unwrap();

    (dir, book, person_id, checking_id)
}

#[test]
fn budget_bills_vs_spending_cadences_and_prepaid_through_boundaries() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, _person_id, checking_id) = open_budget_book(today);

    // Monthly housing line: $2,000.00 -> monthly $2,000.00 (200_000)
    let rent = book
        .create_budget_line(NewBudgetLine {
            name: "qa-verify-rent".to_string(),
            amount: 200_000,
            amount_kind: "fixed".to_string(),
            cadence: "monthly".to_string(),
            times_per_year: None,
            due_rule_kind: Some("day_of_month".to_string()),
            due_day: Some(1),
            due_date: None,
            pay_from_account_id: Some(checking_id),
            autopay: true,
            url: Some("https://rent.example.invalid".to_string()),
            category: "housing".to_string(),
            tag: None,
            included: true,
            prepaid_through: None,
            link_kind: None,
            linked_account_id: None,
            linked_property_id: None,
            linked_service_id: None,
            linked_policy_ids: Vec::new(),
            linked_tax_year: None,
            notes: None,
        })
        .unwrap();
    assert_eq!(rent.monthly_share_minor, 200_000);

    // Weekly food line: $100.00/wk -> 10_000 * 52 / 12 = 43_333.33 -> 43_333
    let food = book
        .create_budget_line(NewBudgetLine {
            name: "qa-verify-groceries".to_string(),
            amount: 10_000,
            amount_kind: "average".to_string(),
            cadence: "weekly".to_string(),
            times_per_year: None,
            due_rule_kind: None,
            due_day: None,
            due_date: None,
            pay_from_account_id: None,
            autopay: false,
            url: None,
            category: "food".to_string(),
            tag: None,
            included: true,
            prepaid_through: None,
            link_kind: None,
            linked_account_id: None,
            linked_property_id: None,
            linked_service_id: None,
            linked_policy_ids: Vec::new(),
            linked_tax_year: None,
            notes: None,
        })
        .unwrap();
    assert_eq!(food.monthly_share_minor, 43_333);

    // Debt paydown line: $500.00/mo -> counts in Bills, omitted from Spending
    let debt = book
        .create_budget_line(NewBudgetLine {
            name: "qa-verify-debt-paydown".to_string(),
            amount: 50_000,
            amount_kind: "fixed".to_string(),
            cadence: "monthly".to_string(),
            times_per_year: None,
            due_rule_kind: None,
            due_day: None,
            due_date: None,
            pay_from_account_id: Some(checking_id),
            autopay: true,
            url: None,
            category: "debt".to_string(),
            tag: Some("debt_paydown".to_string()),
            included: true,
            prepaid_through: None,
            link_kind: None,
            linked_account_id: None,
            linked_property_id: None,
            linked_service_id: None,
            linked_policy_ids: Vec::new(),
            linked_tax_year: None,
            notes: None,
        })
        .unwrap();
    assert_eq!(debt.monthly_share_minor, 50_000);

    // Transfer line: $300.00/mo -> counts in Bills, omitted from Spending
    book.create_budget_line(NewBudgetLine {
        name: "qa-verify-savings-transfer".to_string(),
        amount: 30_000,
        amount_kind: "fixed".to_string(),
        cadence: "monthly".to_string(),
        times_per_year: None,
        due_rule_kind: None,
        due_day: None,
        due_date: None,
        pay_from_account_id: Some(checking_id),
        autopay: true,
        url: None,
        category: "other".to_string(),
        tag: Some("transfer".to_string()),
        included: true,
        prepaid_through: None,
        link_kind: None,
        linked_account_id: None,
        linked_property_id: None,
        linked_service_id: None,
        linked_policy_ids: Vec::new(),
        linked_tax_year: None,
        notes: None,
    })
    .unwrap();

    // Excluded line: $120.00/mo -> stays visible, contributes 0
    book.create_budget_line(NewBudgetLine {
        name: "qa-verify-optional-club".to_string(),
        amount: 12_000,
        amount_kind: "estimate".to_string(),
        cadence: "monthly".to_string(),
        times_per_year: None,
        due_rule_kind: None,
        due_day: None,
        due_date: None,
        pay_from_account_id: None,
        autopay: false,
        url: None,
        category: "other".to_string(),
        tag: None,
        included: false,
        prepaid_through: None,
        link_kind: None,
        linked_account_id: None,
        linked_property_id: None,
        linked_service_id: None,
        linked_policy_ids: Vec::new(),
        linked_tax_year: None,
        notes: None,
    })
    .unwrap();

    // Prepaid through mid-June (2026-06-15): STILL counts in June 2026!
    book.create_budget_line(NewBudgetLine {
        name: "qa-verify-midmonth-prepaid".to_string(),
        amount: 60_000, // quarterly -> 20_000/mo
        amount_kind: "fixed".to_string(),
        cadence: "quarterly".to_string(),
        times_per_year: None,
        due_rule_kind: Some("prepaid_through".to_string()),
        due_day: None,
        due_date: None,
        pay_from_account_id: None,
        autopay: false,
        url: None,
        category: "utility".to_string(),
        tag: None,
        included: true,
        prepaid_through: Some(Date::from_ymd(2026, 6, 15)),
        link_kind: None,
        linked_account_id: None,
        linked_property_id: None,
        linked_service_id: None,
        linked_policy_ids: Vec::new(),
        linked_tax_year: None,
        notes: None,
    })
    .unwrap();

    // Prepaid through exact month end (2026-06-30): zeroes June 2026, counts in July 2026!
    // Uses times_per_year = 6 (every 2 months) -> 10_000 * 6 / 12 = 5_000/mo.
    book.create_budget_line(NewBudgetLine {
        name: "qa-verify-monthend-prepaid".to_string(),
        amount: 10_000,
        amount_kind: "fixed".to_string(),
        cadence: "times_per_year".to_string(),
        times_per_year: Some(6),
        due_rule_kind: Some("prepaid_through".to_string()),
        due_day: None,
        due_date: None,
        pay_from_account_id: None,
        autopay: false,
        url: None,
        category: "utility".to_string(),
        tag: None,
        included: true,
        prepaid_through: Some(Date::from_ymd(2026, 6, 30)),
        link_kind: None,
        linked_account_id: None,
        linked_property_id: None,
        linked_service_id: None,
        linked_policy_ids: Vec::new(),
        linked_tax_year: None,
        notes: None,
    })
    .unwrap();

    // Service with prepaid_through 2026-07-15 drives its linked budget line:
    // skipped in June (2026-07-15 >= 2026-06-30), counts in July (2026-07-15 < 2026-07-31)!
    let water = book
        .create_service(NewService {
            name: "qa-verify-water".to_string(),
            provider_name: "qa-verify-city-water".to_string(),
            account_number: Some("WTR-99887766".to_string()),
            last4: Some("7766".to_string()),
            login_url: Some("https://water.example.invalid".to_string()),
            login_username: Some("qa-verify-water-user".to_string()),
            service_address: Some("100 Main St".to_string()),
            property_id: None,
            started_on: Some(Date::from_ymd(2025, 1, 1)),
            rate_text: Some("Tier 1 flat".to_string()),
            rate_detail: None,
            rate_numeric_bps: None,
            rate_lock_ends_on: None,
            autopay: true,
            pay_from_account_id: Some(checking_id),
            autopay_day: Some(10),
            prepaid_through: Some(Date::from_ymd(2026, 7, 15)),
            url: Some("https://water-pay.example.invalid".to_string()),
            notes: None,
        })
        .unwrap();

    book.create_budget_line(NewBudgetLine {
        name: "qa-verify-water-bill".to_string(),
        amount: 96_000, // yearly -> 8_000/mo
        amount_kind: "estimate".to_string(),
        cadence: "yearly".to_string(),
        times_per_year: None,
        due_rule_kind: None,
        due_day: None,
        due_date: None,
        pay_from_account_id: Some(checking_id),
        autopay: true,
        url: None,
        category: "utility".to_string(),
        tag: None,
        included: true,
        prepaid_through: None,
        link_kind: Some("service".to_string()),
        linked_account_id: None,
        linked_property_id: None,
        linked_service_id: Some(water.id),
        linked_policy_ids: Vec::new(),
        linked_tax_year: None,
        notes: None,
    })
    .unwrap();

    // Set optional stated annual after-tax income ($120,000.00).
    let (stated, ver) = book
        .set_stated_annual_after_tax_income(Some(12_000_000), 1)
        .unwrap();
    assert_eq!(stated, Some(12_000_000));
    assert_eq!(ver, 2);

    // June 2026:
    // Included & non-prepaid: rent (200_000) + food (43_333) + debt (50_000) + transfer (30_000) + midmonth (20_000) = 343_333
    // Spending (no debt_paydown, no transfer): 200_000 + 43_333 + 20_000 = 263_333
    let june = book.budget_view(2026, 6).unwrap();
    assert_eq!(june.lines.len(), 8, "all lines including excluded & prepaid stay visible");
    assert_eq!(june.bills_monthly_minor, 343_333);
    assert_eq!(june.spending_monthly_minor, 263_333);
    assert_eq!(june.annualized_bills_minor, 343_333 * 12);
    assert_eq!(june.annualized_spending_minor, 263_333 * 12);
    assert_eq!(june.stated_annual_after_tax_income_minor, Some(12_000_000));
    assert_eq!(june.annualized_income_minor, 0, "stated annual does not overwrite computed plan");

    let monthend_june = june
        .lines
        .iter()
        .find(|l| l.name == "qa-verify-monthend-prepaid")
        .unwrap();
    assert!(monthend_june.prepaid_skips_this_month);
    assert_eq!(monthend_june.effective_monthly_minor, 0);

    let water_june = june
        .lines
        .iter()
        .find(|l| l.name == "qa-verify-water-bill")
        .unwrap();
    assert!(water_june.prepaid_skips_this_month);
    assert_eq!(water_june.effective_monthly_minor, 0);
    assert_eq!(
        water_june.effective_prepaid_through,
        Some(Date::from_ymd(2026, 7, 15))
    );

    // July 2026: monthend-prepaid (5_000) and water-bill (8_000, since 2026-07-15 < 2026-07-31) both count!
    let july = book.budget_view(2026, 7).unwrap();
    assert_eq!(july.bills_monthly_minor, 343_333 + 5_000 + 8_000);
    assert_eq!(july.spending_monthly_minor, 263_333 + 5_000 + 8_000);
    let water_july = july
        .lines
        .iter()
        .find(|l| l.name == "qa-verify-water-bill")
        .unwrap();
    assert!(!water_july.prepaid_skips_this_month);
    assert_eq!(water_july.effective_monthly_minor, 8_000);
}

#[test]
fn linked_sources_show_both_amounts_never_overwrite_and_card_payoff_reads_live_target() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, person_id, checking_id) = open_budget_book(today);

    // 1. Card with payoff plan ($400/mo, target 2027-06-01).
    let card_id = book
        .run_txn(|tx| {
            let c = tx.insert(
                "account",
                json_row(json!({
                    "name": "qa-verify-payoff-card",
                    "kind": "credit_card",
                    "currency": "USD",
                    "opened_on": "2026-01-01",
                    "counts_toward_net_worth": true,
                    "bucket": "liability",
                    "business": false,
                    "version": 1
                })),
            )?;
            let id = c.values.get("id").and_then(Value::as_i64).unwrap();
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

    book.set_card_extras(CardExtrasInput {
        account_id: card_id,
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
        product: Some("Sapphire".to_string()),
        annual_fee_due_on: None,
        promo_apr_ends_on: None,
        payoff_payment_amount: Some(40_000),
        payoff_cadence: Some("monthly".to_string()),
        payoff_target_date: Some(Date::from_ymd(2027, 6, 1)),
        signup_bonus_status: "not_applicable".to_string(),
        signup_bonus_spend_required: None,
        signup_bonus_spend_so_far: None,
        signup_bonus_deadline: None,
        signup_bonus_reward_text: None,
        autopay_kind: None,
        autopay_day: None,
        pay_from_account_id: None,
        debit_draws_from_account_id: None,
    })
    .unwrap();

    // Budget line for card payoff starts at $350/mo (different from card's $400/mo).
    let card_line = book
        .create_budget_line(NewBudgetLine {
            name: "qa-verify-card-payoff-line".to_string(),
            amount: 35_000,
            amount_kind: "fixed".to_string(),
            cadence: "monthly".to_string(),
            times_per_year: None,
            due_rule_kind: None,
            due_day: None,
            due_date: None,
            pay_from_account_id: Some(checking_id),
            autopay: true,
            url: None,
            category: "debt".to_string(),
            tag: Some("debt_paydown".to_string()),
            included: true,
            prepaid_through: None,
            link_kind: Some("card_payoff".to_string()),
            linked_account_id: Some(card_id),
            linked_property_id: None,
            linked_service_id: None,
            linked_policy_ids: Vec::new(),
            linked_tax_year: None,
            notes: None,
        })
        .unwrap();

    assert_eq!(card_line.amount, 35_000, "line keeps its own amount");
    assert_eq!(card_line.source_monthly_minor, Some(40_000));
    assert!(card_line.source_differs);
    assert_eq!(card_line.payoff_target_date, Some(Date::from_ymd(2027, 6, 1)));

    // Updating card payoff plan changes source amount & live target date, NEVER overwrites line!
    book.set_card_extras(CardExtrasInput {
        account_id: card_id,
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
        product: Some("Sapphire".to_string()),
        annual_fee_due_on: None,
        promo_apr_ends_on: None,
        payoff_payment_amount: Some(45_000),
        payoff_cadence: Some("monthly".to_string()),
        payoff_target_date: Some(Date::from_ymd(2027, 3, 1)),
        signup_bonus_status: "not_applicable".to_string(),
        signup_bonus_spend_required: None,
        signup_bonus_spend_so_far: None,
        signup_bonus_deadline: None,
        signup_bonus_reward_text: None,
        autopay_kind: None,
        autopay_day: None,
        pay_from_account_id: None,
        debit_draws_from_account_id: None,
    })
    .unwrap();

    let view_before_copy = book.budget_view(2026, 6).unwrap();
    let live_card_line = view_before_copy
        .lines
        .iter()
        .find(|l| l.id == card_line.id)
        .unwrap();
    assert_eq!(live_card_line.amount, 35_000, "source edit never overwrites line");
    assert_eq!(live_card_line.source_monthly_minor, Some(45_000));
    assert_eq!(
        live_card_line.payoff_target_date,
        Some(Date::from_ymd(2027, 3, 1)),
        "reads live target date from card"
    );
    assert!(live_card_line.source_differs);

    // Explicit copy brings source across.
    let copied = book
        .copy_budget_line_from_source(card_line.id, live_card_line.version)
        .unwrap();
    assert_eq!(copied.amount, 45_000);
    assert_eq!(copied.monthly_share_minor, 45_000);
    assert!(!copied.source_differs);

    // 2. Loan linked source, property HOA/tax linked sources, and multi-policy linked source.
    let prop = book
        .create_property(NewProperty {
            nickname: "qa-verify-home".to_string(),
            kind: "primary_residence".to_string(),
            street: Some("100 Main St".to_string()),
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: person_id,
            additional_owner_ids: Vec::new(),
            acquired_on: Some(Date::from_ymd(2025, 1, 1)),
            closed_on: None,
            value_basis: None,
            hoa_amount: Some(30_000), // quarterly -> 10_000/mo
            hoa_cadence: Some("quarterly".to_string()),
            property_tax_amount: Some(600_000), // annual -> 50_000/mo
            property_tax_cadence: Some("annual".to_string()),
            linked_loan_id: None,
            linked_policy_id: None,
            bucket: None,
            counts_toward_net_worth: Some(true),
            business: Some(false),
            notes: None,
        })
        .unwrap();

    let pol_home = book
        .create_policy(NewPolicy {
            policy_type: "home".to_string(),
            carrier_name: "qa-verify-carrier-a".to_string(),
            policy_number: None,
            last4: None,
            primary_owner_id: person_id,
            additional_owner_ids: Vec::new(),
            term_start: None,
            term_end: None,
            renewal_date: None,
            premium_amount: Some(240_000), // annual -> 20_000/mo
            premium_cadence: Some("annual".to_string()),
            next_premium_on: None,
            autopay: true,
            pay_from_account_id: Some(checking_id),
            agent_name: None,
            agent_email: None,
            agent_phone: None,
            agent_company: None,
            login_url: Some("https://insure.example.invalid".to_string()),
            login_username: None,
            linked_property_id: Some(prop.id),
            linked_vehicle_ids: Vec::new(),
            death_benefit: None,
            cash_value_bucket: None,
            cash_value_counts_toward_net_worth: None,
            no_autopay_warning: false,
            business: Some(false),
            notes: None,
        })
        .unwrap();

    let pol_auto = book
        .create_policy(NewPolicy {
            policy_type: "auto".to_string(),
            carrier_name: "qa-verify-carrier-b".to_string(),
            policy_number: None,
            last4: None,
            primary_owner_id: person_id,
            additional_owner_ids: Vec::new(),
            term_start: None,
            term_end: None,
            renewal_date: None,
            premium_amount: Some(120_000), // annual -> 10_000/mo
            premium_cadence: Some("annual".to_string()),
            next_premium_on: None,
            autopay: true,
            pay_from_account_id: Some(checking_id),
            agent_name: None,
            agent_email: None,
            agent_phone: None,
            agent_company: None,
            login_url: None,
            login_username: None,
            linked_property_id: None,
            linked_vehicle_ids: Vec::new(),
            death_benefit: None,
            cash_value_bucket: None,
            cash_value_counts_toward_net_worth: None,
            no_autopay_warning: false,
            business: Some(false),
            notes: None,
        })
        .unwrap();

    // Multi-policy bundle line: source monthly = 20_000 + 10_000 = 30_000; line entered as 25_000.
    let bundle_line = book
        .create_budget_line(NewBudgetLine {
            name: "qa-verify-insurance-bundle".to_string(),
            amount: 25_000,
            amount_kind: "fixed".to_string(),
            cadence: "monthly".to_string(),
            times_per_year: None,
            due_rule_kind: None,
            due_day: None,
            due_date: None,
            pay_from_account_id: Some(checking_id),
            autopay: true,
            url: None,
            category: "insurance".to_string(),
            tag: None,
            included: true,
            prepaid_through: None,
            link_kind: Some("policy".to_string()),
            linked_account_id: None,
            linked_property_id: None,
            linked_service_id: None,
            linked_policy_ids: vec![pol_home.id, pol_auto.id],
            linked_tax_year: None,
            notes: None,
        })
        .unwrap();
    assert_eq!(bundle_line.amount, 25_000);
    assert_eq!(bundle_line.source_monthly_minor, Some(30_000));
    assert!(bundle_line.source_differs);

    // Property HOA line: source = 30_000/quarterly (10_000/mo), line = 9_000/mo.
    let hoa_line = book
        .create_budget_line(NewBudgetLine {
            name: "qa-verify-hoa-line".to_string(),
            amount: 9_000,
            amount_kind: "fixed".to_string(),
            cadence: "monthly".to_string(),
            times_per_year: None,
            due_rule_kind: None,
            due_day: None,
            due_date: None,
            pay_from_account_id: None,
            autopay: false,
            url: None,
            category: "housing".to_string(),
            tag: None,
            included: true,
            prepaid_through: None,
            link_kind: Some("property_hoa".to_string()),
            linked_account_id: None,
            linked_property_id: Some(prop.id),
            linked_service_id: None,
            linked_policy_ids: Vec::new(),
            linked_tax_year: None,
            notes: None,
        })
        .unwrap();
    assert_eq!(hoa_line.source_monthly_minor, Some(10_000));
    assert!(hoa_line.source_differs);

    // Housing fact panel & Links panel check.
    let view = book.budget_view(2026, 6).unwrap();
    assert_eq!(view.housing_facts.len(), 1);
    assert_eq!(view.housing_facts[0].hoa_monthly_minor, Some(10_000));
    assert_eq!(view.housing_facts[0].property_tax_monthly_minor, Some(50_000));
    assert_eq!(view.housing_facts[0].home_policy_id, Some(pol_home.id));
    assert_eq!(view.housing_facts[0].home_policy_monthly_minor, Some(20_000));
    assert!(view
        .links
        .iter()
        .any(|link| link.url == "https://insure.example.invalid"));
}

#[test]
fn employment_month_overlap_no_proration_payroll_splits_and_income_lines() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, person_id, checking_id) = open_budget_book(today);

    // Second cash account + non-cash card account for payroll split tests.
    let (savings_id, card_id) = book
        .run_txn(|tx| {
            let sav = tx.insert(
                "account",
                json_row(json!({
                    "name": "qa-verify-savings",
                    "kind": "savings",
                    "currency": "USD",
                    "opened_on": "2026-01-01",
                    "counts_toward_net_worth": true,
                    "bucket": "cash",
                    "business": false,
                    "version": 1
                })),
            )?;
            let sav_id = sav.values.get("id").and_then(Value::as_i64).unwrap();
            let card = tx.insert(
                "account",
                json_row(json!({
                    "name": "qa-verify-noncash-card",
                    "kind": "credit_card",
                    "currency": "USD",
                    "opened_on": "2026-01-01",
                    "counts_toward_net_worth": true,
                    "bucket": "liability",
                    "business": false,
                    "version": 1
                })),
            )?;
            let card_id = card.values.get("id").and_then(Value::as_i64).unwrap();
            Ok((sav_id, card_id))
        })
        .unwrap();

    // Employment active 2026-06-20 ..= 2026-08-05 at $6,000.00/mo net.
    let emp = book
        .create_employment(NewEmployment {
            person_id,
            employer_name: "qa-verify-acme".to_string(),
            job_title: Some("Engineer".to_string()),
            hired_on: Date::from_ymd(2026, 6, 20),
            ended_on: Some(Date::from_ymd(2026, 8, 5)),
            work_phone: None,
            work_address: None,
            pay_amount: 600_000,
            pay_cadence: "monthly".to_string(),
            pay_times_per_year: None,
            pay_basis: "net".to_string(),
            included: true,
            payroll_url: Some("https://payroll.example.invalid".to_string()),
            retirement_plan_url: Some("https://401k.example.invalid".to_string()),
            employee_deferral_bps: Some(1000),
            retirement_account_id: None,
            match_description: Some("6% matched, cap $9,000 a year".to_string()),
            match_percent_bps: Some(600),
            annual_match_cap: Some(900_000),
            notes: None,
        })
        .unwrap();

    // Ordered payroll splits: fixed $500 to savings, then "deposit the rest" to checking.
    let splits = book
        .set_payroll_splits(
            emp.id,
            vec![
                PayrollSplitInput {
                    account_id: savings_id,
                    split_kind: "fixed".to_string(),
                    amount_or_bps: Some(50_000),
                },
                PayrollSplitInput {
                    account_id: checking_id,
                    split_kind: "remainder".to_string(),
                    amount_or_bps: None,
                },
            ],
        )
        .unwrap();
    assert_eq!(splits.len(), 2);
    assert_eq!(splits[0].position, 0);
    assert_eq!(splits[0].account_id, savings_id);
    assert_eq!(splits[1].position, 1);
    assert_eq!(splits[1].split_kind, "remainder");

    // Two "remainder" rows MUST be rejected.
    let two_rem = book.set_payroll_splits(
        emp.id,
        vec![
            PayrollSplitInput {
                account_id: savings_id,
                split_kind: "remainder".to_string(),
                amount_or_bps: None,
            },
            PayrollSplitInput {
                account_id: checking_id,
                split_kind: "remainder".to_string(),
                amount_or_bps: None,
            },
        ],
    );
    assert_eq!(
        two_rem.err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );

    // Non-cash account in payroll split MUST be rejected.
    let non_cash = book.set_payroll_splits(
        emp.id,
        vec![PayrollSplitInput {
            account_id: card_id,
            split_kind: "remainder".to_string(),
            amount_or_bps: None,
        }],
    );
    assert_eq!(
        non_cash.err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );

    // Non-paycheck income line: $1,200/quarter -> $400/mo.
    book.create_income_line(NewIncomeLine {
        name: "qa-verify-distribution".to_string(),
        person_id: Some(person_id),
        amount: 120_000,
        cadence: "quarterly".to_string(),
        times_per_year: None,
        included: true,
        notes: None,
    })
    .unwrap();

    // May 2026 (before hired_on): employment does NOT count; only income_line (40_000).
    let may = book.budget_view(2026, 5).unwrap();
    assert_eq!(may.income_monthly_minor, 40_000);
    assert!(!may.employments[0].counts_this_month);

    // June 2026 (hired June 20): counts at FULL monthly share (no proration)! 600_000 + 40_000 = 640_000.
    let june = book.budget_view(2026, 6).unwrap();
    assert_eq!(june.income_monthly_minor, 640_000);
    assert!(june.employments[0].counts_this_month);
    assert_eq!(june.employments[0].effective_monthly_minor, 600_000);
    assert_eq!(june.employments[0].splits.len(), 2);

    // August 2026 (ended Aug 5): STILL counts at FULL monthly share (no proration)!
    let aug = book.budget_view(2026, 8).unwrap();
    assert_eq!(aug.income_monthly_minor, 640_000);
    assert!(aug.employments[0].counts_this_month);

    // September 2026 (after ended_on): does NOT count!
    let sep = book.budget_view(2026, 9).unwrap();
    assert_eq!(sep.income_monthly_minor, 40_000);
    assert!(!sep.employments[0].counts_this_month);

    // Links panel gathers payroll_url & retirement_plan_url.
    assert!(june
        .links
        .iter()
        .any(|l| l.url == "https://payroll.example.invalid"));
    assert!(june
        .links
        .iter()
        .any(|l| l.url == "https://401k.example.invalid"));

    // Person referenced by employment cannot be deleted (`PersonInUse`).
    let del_person = book.run_txn(|tx| tx.delete("person", &json!(person_id)));
    assert_eq!(del_person.err(), Some(BookError::PersonInUse));
}

#[test]
fn service_secret_account_number_and_non_secret_search_and_filters() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, _person_id, checking_id) = open_budget_book(today);

    let electric = book
        .create_service(NewService {
            name: "qa-verify-electric".to_string(),
            provider_name: "qa-verify-power-co".to_string(),
            account_number: Some("ELEC-SECRET-55443322".to_string()),
            last4: Some("3322".to_string()),
            login_url: Some("https://power.example.invalid".to_string()),
            login_username: Some("qa-verify-power-user".to_string()),
            service_address: Some("100 Main St".to_string()),
            property_id: None,
            started_on: Some(Date::from_ymd(2025, 5, 1)),
            rate_text: Some("11.5c/kWh fixed".to_string()),
            rate_detail: Some("12-month contract".to_string()),
            rate_numeric_bps: Some(1150),
            rate_lock_ends_on: Some(Date::from_ymd(2026, 11, 1)),
            autopay: true,
            pay_from_account_id: Some(checking_id),
            autopay_day: Some(18),
            prepaid_through: None,
            url: Some("https://power-pay.example.invalid".to_string()),
            notes: Some("qa-verify-switched-in-may".to_string()),
        })
        .unwrap();

    assert!(electric.has_account_number);
    assert_eq!(electric.last4.as_deref(), Some("3322"));
    assert_eq!(
        electric.rate_lock_ends_on,
        Some(Date::from_ymd(2026, 11, 1))
    );

    // Explicit reveal returns plaintext secret.
    assert_eq!(
        book.reveal_secret("service", electric.id, "account_number")
            .unwrap(),
        Some("ELEC-SECRET-55443322".to_string())
    );

    // Non-secret search finds service name/provider/last4, NEVER secret account_number!
    assert!(book
        .search("qa-verify-power-co")
        .unwrap()
        .iter()
        .any(|h| h.table == "service" && h.field == "provider_name"));
    assert!(book
        .search("3322")
        .unwrap()
        .iter()
        .any(|h| h.table == "service" && h.field == "last4"));
    assert!(book.search("ELEC-SECRET-55443322").unwrap().is_empty());

    // Filter validation rejects secret service.account_number.
    assert_eq!(
        RegisterFilter::validate_field("service", "account_number"),
        Err(BookError::SecretFieldNotFilterable)
    );
    assert!(RegisterFilter::validate_field("service", "last4").is_ok());

    // Creating a service with account_number and last4=None auto-derives last4;
    // updating without account_number/last4 preserves both; clear_account_number clears both.
    let gas = book
        .create_service(NewService {
            name: "qa-verify-gas".to_string(),
            provider_name: "qa-verify-gas-co".to_string(),
            account_number: Some("GAS-1122-9876".to_string()),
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
    assert!(gas.has_account_number);
    assert_eq!(gas.last4.as_deref(), Some("9876"));

    let gas_kept = book
        .update_service(UpdateService {
            id: gas.id,
            expected_version: gas.version,
            name: "qa-verify-gas".to_string(),
            provider_name: "qa-verify-gas-co".to_string(),
            account_number: None,
            clear_account_number: false,
            last4: None,
            login_url: None,
            login_username: None,
            service_address: None,
            property_id: None,
            started_on: None,
            rate_text: Some("Variable".to_string()),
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
    assert!(gas_kept.has_account_number);
    assert_eq!(gas_kept.last4.as_deref(), Some("9876"));

    let gas_cleared = book
        .update_service(UpdateService {
            id: gas_kept.id,
            expected_version: gas_kept.version,
            name: "qa-verify-gas".to_string(),
            provider_name: "qa-verify-gas-co".to_string(),
            account_number: None,
            clear_account_number: true,
            last4: None,
            login_url: None,
            login_username: None,
            service_address: None,
            property_id: None,
            started_on: None,
            rate_text: Some("Variable".to_string()),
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
    assert!(!gas_cleared.has_account_number);
    assert_eq!(gas_cleared.last4, None);
}

#[test]
fn budget_scoped_mutations_resolve_linked_names_and_validate_bounds() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, person_id, checking_id) = open_budget_book(today);

    let prop = book
        .create_property(NewProperty {
            nickname: "Oak House".to_string(),
            kind: "primary_residence".to_string(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: person_id,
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

    // Service create + update + list_services resolve login, property, and pay_from_account names.
    let svc = book
        .create_service(NewService {
            name: "Fiber".to_string(),
            provider_name: "FastNet".to_string(),
            account_number: Some("FN-998877".to_string()),
            last4: None,
            login_url: Some("https://fastnet.example.invalid".to_string()),
            login_username: Some("alex".to_string()),
            service_address: None,
            property_id: Some(prop.id),
            started_on: None,
            rate_text: Some("$70/mo".to_string()),
            rate_detail: None,
            rate_numeric_bps: None,
            rate_lock_ends_on: None,
            autopay: true,
            pay_from_account_id: Some(checking_id),
            autopay_day: Some(15),
            prepaid_through: None,
            url: None,
            notes: None,
        })
        .unwrap();
    assert_eq!(svc.property_nickname.as_deref(), Some("Oak House"));
    assert_eq!(
        svc.pay_from_account_name.as_deref(),
        Some("qa-verify-checking")
    );
    assert_eq!(svc.login_username.as_deref(), Some("alex"));
    assert_eq!(
        svc.login_url.as_deref(),
        Some("https://fastnet.example.invalid")
    );
    assert_eq!(book.list_services().unwrap(), vec![svc.clone()]);

    // Income line create + update resolves person_name without scanning unrelated tables.
    let inc = book
        .create_income_line(NewIncomeLine {
            name: "Advisory".to_string(),
            person_id: Some(person_id),
            amount: 120_000,
            cadence: "quarterly".to_string(),
            times_per_year: None,
            included: true,
            notes: None,
        })
        .unwrap();
    assert_eq!(inc.person_name.as_deref(), Some("qa-verify-budget-adult"));
    assert_eq!(inc.monthly_share_minor, 40_000);
    let inc2 = book
        .update_income_line(UpdateIncomeLine {
            id: inc.id,
            expected_version: inc.version,
            name: "Advisory".to_string(),
            person_id: None,
            amount: 120_000,
            cadence: "quarterly".to_string(),
            times_per_year: None,
            included: true,
            notes: None,
        })
        .unwrap();
    assert_eq!(inc2.person_name, None);

    // Employment create + set_payroll_splits + update_employment preserves split account names.
    let emp = book
        .create_employment(NewEmployment {
            person_id,
            employer_name: "Acme Corp".to_string(),
            job_title: Some("Engineer".to_string()),
            hired_on: Date::from_ymd(2025, 1, 1),
            ended_on: None,
            work_phone: None,
            work_address: None,
            pay_amount: 500_000,
            pay_cadence: "monthly".to_string(),
            pay_times_per_year: None,
            pay_basis: "net".to_string(),
            included: true,
            payroll_url: None,
            retirement_plan_url: None,
            employee_deferral_bps: Some(500),
            retirement_account_id: None,
            match_description: None,
            match_percent_bps: Some(300),
            annual_match_cap: None,
            notes: None,
        })
        .unwrap();
    assert_eq!(emp.person_name, "qa-verify-budget-adult");
    assert!(emp.splits.is_empty());

    let splits = book
        .set_payroll_splits(
            emp.id,
            vec![PayrollSplitInput {
                account_id: checking_id,
                split_kind: "remainder".to_string(),
                amount_or_bps: None,
            }],
        )
        .unwrap();
    assert_eq!(splits.len(), 1);
    assert_eq!(splits[0].account_name, "qa-verify-checking");

    let emp2 = book
        .update_employment(UpdateEmployment {
            id: emp.id,
            expected_version: emp.version,
            person_id,
            employer_name: "Acme Corp".to_string(),
            job_title: Some("Staff Engineer".to_string()),
            hired_on: Date::from_ymd(2025, 1, 1),
            ended_on: None,
            work_phone: None,
            work_address: None,
            pay_amount: 550_000,
            pay_cadence: "monthly".to_string(),
            pay_times_per_year: None,
            pay_basis: "net".to_string(),
            included: true,
            payroll_url: None,
            retirement_plan_url: None,
            employee_deferral_bps: Some(600),
            retirement_account_id: None,
            match_description: None,
            match_percent_bps: Some(300),
            annual_match_cap: None,
            notes: None,
        })
        .unwrap();
    assert_eq!(emp2.splits, splits);
    assert_eq!(
        book.budget_view(2026, 6).unwrap().services,
        vec![svc]
    );
}

#[test]
fn housing_facts_exclude_closed_and_future_properties_for_selected_month() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, person_id, _checking_id) = open_budget_book(today);

    let make_prop = |book: &mut Book,
                     nickname: &str,
                     acquired_on: Option<Date>,
                     closed_on: Option<Date>| {
        book.create_property(NewProperty {
            nickname: nickname.to_string(),
            kind: "primary_residence".to_string(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: person_id,
            additional_owner_ids: Vec::new(),
            acquired_on,
            closed_on,
            value_basis: None,
            hoa_amount: Some(30_000),
            hoa_cadence: Some("monthly".to_string()),
            property_tax_amount: None,
            property_tax_cadence: None,
            linked_loan_id: None,
            linked_policy_id: None,
            bucket: None,
            counts_toward_net_worth: Some(true),
            business: Some(false),
            notes: None,
        })
        .unwrap()
    };

    let active = make_prop(&mut book, "Active Home", Some(Date::from_ymd(2024, 1, 1)), None);
    let sold = make_prop(
        &mut book,
        "Sold Condo",
        Some(Date::from_ymd(2020, 1, 1)),
        Some(Date::from_ymd(2026, 5, 31)),
    );
    let future = make_prop(
        &mut book,
        "Future Cabin",
        Some(Date::from_ymd(2026, 7, 1)),
        None,
    );

    let june = book.budget_view(2026, 6).unwrap();
    let june_ids: Vec<i64> = june.housing_facts.iter().map(|h| h.property_id).collect();
    assert_eq!(june_ids, vec![active.id]);

    let may = book.budget_view(2026, 5).unwrap();
    let may_ids: Vec<i64> = may.housing_facts.iter().map(|h| h.property_id).collect();
    assert_eq!(may_ids, vec![active.id, sold.id]);

    let july = book.budget_view(2026, 7).unwrap();
    let july_ids: Vec<i64> = july.housing_facts.iter().map(|h| h.property_id).collect();
    assert_eq!(july_ids, vec![active.id, future.id]);
}
