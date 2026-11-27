use caishen_core::{
    book_schema, next_annual_fee_anniversary, AgendaKind, AgendaSettings, BalanceEdit, Book,
    BookError, CardExtrasInput, CashExtrasInput, Date, NewAccount, NewContributionEntry,
    NewIdentityDocument, NewLoyaltyProgram, NewPerson, NewPolicy, NewService, NewTaxInstallment,
    NewTaxPayment, NewTaxYear, NewVehicle, SaveBalance, UpdateAgendaSettings,
    UpsertContributionLimit, Uuid, VehicleOdometerInput, VehicleWarrantyInput,
};
use tempfile::TempDir;

fn open_migrated_book(today: Date) -> (TempDir, Book) {
    let dir = TempDir::new().expect("tempdir");
    let mut book = Book::create(
        dir.path(),
        &book_schema(),
        "qa-verify-passphrase-1234",
        "qa-verify-passphrase-1234",
        true,
        "UTC",
    )
    .expect("create");
    book.migrate().expect("migrate");
    book.set_today_override(Some(today));
    (dir, book)
}

#[test]
fn agenda_gathers_all_spec_section_18_triggers_and_honors_exclusions() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, mut book) = open_migrated_book(today);

    // Default agenda settings match SPEC.md section 18 and notifications default ON.
    let defaults = book.agenda_settings().expect("default agenda settings");
    assert_eq!(defaults, AgendaSettings::default());
    assert_eq!(defaults.document_expiry_days, 180);
    assert_eq!(defaults.policy_renewal_days, 45);
    assert_eq!(defaults.warranty_days, 60);
    assert_eq!(defaults.warranty_miles, 1000);
    assert_eq!(defaults.promo_rate_days, 45);
    assert_eq!(defaults.signup_bonus_days, 45);
    assert_eq!(defaults.annual_fee_days, 45);
    assert_eq!(defaults.tax_installment_days, 21);
    assert_eq!(defaults.rate_lock_days, 60);
    assert_eq!(defaults.manual_premium_days, 21);
    assert!(defaults.notifications_enabled);

    // Pure helper check: leap-year open date clamps cleanly and skips opening day itself.
    assert_eq!(
        next_annual_fee_anniversary(Date::from_ymd(2024, 2, 29), Date::from_ymd(2026, 2, 1)),
        Date::from_ymd(2026, 2, 28)
    );
    assert_eq!(
        next_annual_fee_anniversary(today, today),
        Date::from_ymd(2027, 4, 1)
    );

    let owner = book
        .create_person(NewPerson {
            legal_name: "QA Verify Owner".to_string(),
            preferred_name: "qa-verify-owner".to_string(),
            kind: "adult".to_string(),
            color: Some("#2563eb".to_string()),
            relationship: None,
        })
        .expect("person");

    // 1. Document expiration: one inside 180d (triggers), one outside 180d (does not).
    let doc_soon = book
        .create_identity_document(NewIdentityDocument {
            person_id: owner.id,
            doc_type: "passport".to_string(),
            issuing_region: Some("US".to_string()),
            document_number: Some("QA-PASS-1001".to_string()),
            last4: None,
            license_class: None,
            endorsements: None,
            restrictions: None,
            issued_on: Some(Date::from_ymd(2016, 9, 1)),
            expires_on: Some(Date::from_ymd(2026, 9, 1)), // +153d <= 180d
            name_on_document: None,
            notes: None,
        })
        .expect("doc soon");
    let _doc_far = book
        .create_identity_document(NewIdentityDocument {
            person_id: owner.id,
            doc_type: "driver_license".to_string(),
            issuing_region: Some("TX".to_string()),
            document_number: None,
            last4: None,
            license_class: Some("C".to_string()),
            endorsements: None,
            restrictions: None,
            issued_on: Some(Date::from_ymd(2024, 1, 1)),
            expires_on: Some(Date::from_ymd(2027, 1, 1)), // +275d > 180d
            name_on_document: None,
            notes: None,
        })
        .expect("doc far");

    // 2. Policy renewal (inside 45d) & manual premium (no_autopay_warning + next_premium_on inside 21d;
    //    empty next_premium_on must NEVER trigger).
    let pol_manual_and_renewal = book
        .create_policy(NewPolicy {
            policy_type: "home".to_string(),
            carrier_name: "qa-verify-home-ins".to_string(),
            policy_number: None,
            last4: None,
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
            term_start: Some(Date::from_ymd(2025, 5, 1)),
            term_end: Some(Date::from_ymd(2026, 5, 1)),
            renewal_date: Some(Date::from_ymd(2026, 5, 1)), // +30d <= 45d
            premium_amount: Some(120_000),
            premium_cadence: Some("annual".to_string()),
            next_premium_on: Some(Date::from_ymd(2026, 4, 15)), // +14d <= 21d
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
            no_autopay_warning: true,
            business: Some(false),
            notes: None,
        })
        .expect("policy manual");
    let pol_manual_empty_date = book
        .create_policy(NewPolicy {
            policy_type: "umbrella".to_string(),
            carrier_name: "qa-verify-umbrella".to_string(),
            policy_number: None,
            last4: None,
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
            term_start: None,
            term_end: None,
            renewal_date: Some(Date::from_ymd(2026, 12, 1)), // +244d > 45d
            premium_amount: Some(30_000),
            premium_cadence: Some("annual".to_string()),
            next_premium_on: None, // EMPTY -> MUST NOT fire manual premium!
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
            no_autopay_warning: true,
            business: Some(false),
            notes: None,
        })
        .expect("policy empty date");

    // 3. Vehicle warranties: date inside 60d AND remaining miles < 1000 (800 triggers; 1000 does not).
    let veh = book
        .create_vehicle(NewVehicle {
            nickname: "qa-verify-sedan".to_string(),
            year: Some(2023),
            make: Some("QA".to_string()),
            model: Some("Sedan".to_string()),
            vin: None,
            vin_last: None,
            plate: None,
            plate_region: None,
            owner_person_id: owner.id,
            bucket: None,
            counts_toward_net_worth: Some(false),
            business: Some(false),
            notes: None,
        })
        .expect("vehicle");
    book.add_vehicle_odometer(VehicleOdometerInput {
        vehicle_id: veh.id,
        miles: 35_200,
        as_of: today,
    })
    .expect("odometer");
    let warranties = book
        .set_vehicle_warranties(
            veh.id,
            vec![
                VehicleWarrantyInput {
                    name: "qa-verify-basic".to_string(),
                    end_date: Some(Date::from_ymd(2026, 5, 20)), // +49d <= 60d
                    mileage_cap: Some(36_000),                   // 800 miles left < 1000
                    notes: None,
                },
                VehicleWarrantyInput {
                    name: "qa-verify-powertrain".to_string(),
                    end_date: Some(Date::from_ymd(2028, 4, 1)), // far
                    mileage_cap: Some(36_200),                  // exact 1000 miles left -> NOT < 1000
                    notes: None,
                },
            ],
        )
        .expect("warranties");
    let basic_warranty_id = warranties[0].id;
    let powertrain_warranty_id = warranties[1].id;

    // 4. Cards:
    //    - Card A: promo_apr_ends_on (+30d), signup_bonus in_progress (+20d), explicit annual_fee_due_on (+40d).
    //    - Card B: opened 2024-05-05 (anniversary 2026-05-05, +34d <= 45d), NO structured promo date,
    //              only prose in notes & secret_note (MUST NOT trigger promo!), and STALE balance (never in agenda).
    book.set_today_override(Some(Date::from_ymd(2026, 1, 10)));
    let card_a = book
        .create_account(NewAccount {
            name: "qa-verify-card-a".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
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
            last4: Some("1111".to_string()),
            business: Some(false),
        })
        .expect("card a");
    book.set_today_override(Some(today));
    book.set_card_extras(CardExtrasInput {
        account_id: card_a.id,
        full_number: None,
        clear_full_number: false,
        expiration: None,
        clear_expiration: false,
        cvv: None,
        clear_cvv: false,
        pin: None,
        clear_pin: false,
        last4: None,
        network: Some("Visa".to_string()),
        product: None,
        annual_fee_due_on: Some(Date::from_ymd(2026, 5, 11)), // +40d <= 45d
        promo_apr_ends_on: Some(Date::from_ymd(2026, 5, 1)),  // +30d <= 45d
        payoff_payment_amount: None,
        payoff_cadence: None,
        payoff_target_date: None,
        signup_bonus_status: "in_progress".to_string(),
        signup_bonus_spend_required: Some(400_000),
        signup_bonus_spend_so_far: Some(100_000),
        signup_bonus_deadline: Some(Date::from_ymd(2026, 4, 21)), // +20d <= 45d
        signup_bonus_reward_text: Some("60k points".to_string()),
        autopay_kind: None,
        autopay_day: None,
        pay_from_account_id: None,
        debit_draws_from_account_id: None,
    })
    .expect("card a extras");

    book.set_today_override(Some(Date::from_ymd(2024, 5, 5)));
    let card_b = book
        .create_account(NewAccount {
            name: "qa-verify-card-b-notes-only".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit: Some(500_000),
            annual_fee: Some(25_000),
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: Some("0% promo APR ends 2026-04-10 (prose note only!)".to_string()),
            secret_note: Some("promo ends 2026-04-05 secret note".to_string()),
            last4: Some("2222".to_string()),
            business: Some(false),
        })
        .expect("card b");
    // Save an old balance as of 2025-01-01 so card_b is deeply STALE relative to 2026-04-01.
    book.set_today_override(Some(Date::from_ymd(2025, 1, 1)));
    book.save_balance(SaveBalance {
        account_id: card_b.id,
        expected_version: card_b.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(50_000),
            as_of: Date::from_ymd(2025, 1, 1),
        },
    })
    .expect("save stale balance");
    book.set_today_override(Some(today));

    // 5. Cash account with structured promo_ends_on (+25d <= 45d) & unknown balance (never in agenda).
    let cash_promo = book
        .create_account(NewAccount {
            name: "qa-verify-savings-promo".to_string(),
            kind: "savings".to_string(),
            subtype: None,
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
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
        .expect("cash promo");
    book.set_cash_account_extras(CashExtrasInput {
        account_id: cash_promo.id,
        apy_bps: Some(500),
        account_number: None,
        clear_account_number: false,
        last4: None,
        routing_number: None,
        member_number: None,
        clear_member_number: false,
        min_balance_waive_fee: None,
        monthly_fee: None,
        fee_waived_when: None,
        direct_deposit_req: None,
        overdraft_limit: None,
        promo_text: Some("5% intro APY".to_string()),
        promo_ends_on: Some(Date::from_ymd(2026, 4, 26)), // +25d <= 45d
        atm_rebate: None,
    })
    .expect("cash extras");

    // 6. Tax installments: Q1 due 2026-04-15 (+14d <= 21d, unknown amount_due -> unsettled -> triggers),
    //    custom settled installment due 2026-04-10 (settled -> MUST NOT trigger),
    //    Q2 due 2026-06-15 (+75d > 21d -> does not trigger).
    let ty = book
        .create_tax_year(NewTaxYear {
            year: 2026,
            person_id: None,
            label: Some("qa-verify-2026".to_string()),
            seed_us_quarterly: true,
            notes: None,
        })
        .expect("tax year");
    let q1_id = ty.installments[0].id; // 2026-04-15, amount_due: None -> unsettled!
    let settled_inst = book
        .add_tax_installment(NewTaxInstallment {
            tax_year_id: ty.id,
            period_label: "qa-verify-settled".to_string(),
            due_date: Date::from_ymd(2026, 4, 10),
            amount_due: Some(100_000),
            notes: None,
        })
        .expect("settled inst");
    book.add_tax_payment(NewTaxPayment {
        tax_year_id: ty.id,
        installment_id: Some(settled_inst.id),
        paid_on: Date::from_ymd(2026, 4, 1),
        amount: 100_000,
        processor_fee: 0,
        method_account_id: None,
        processor_name: None,
        site_url: None,
        confirmation_number: None,
        eft_number: None,
        notes: None,
    })
    .expect("pay settled inst");

    // 7. Utility service rate-lock end (+50d <= 60d).
    let svc = book
        .create_service(NewService {
            name: "qa-verify-electric".to_string(),
            provider_name: "qa-verify-power".to_string(),
            account_number: None,
            last4: None,
            login_url: None,
            login_username: None,
            service_address: None,
            property_id: None,
            started_on: None,
            rate_text: Some("12c/kWh".to_string()),
            rate_detail: None,
            rate_numeric_bps: None,
            rate_lock_ends_on: Some(Date::from_ymd(2026, 5, 21)), // +50d <= 60d
            autopay: true,
            pay_from_account_id: None,
            autopay_day: None,
            prepaid_through: None,
            url: None,
            notes: None,
        })
        .expect("service");

    // 8. Contribution room at 90% and at 100%:
    //    - Roth IRA limit 700_000: employee contribution 630_000 -> exact 90% -> ContributionRoom90.
    //    - HSA limit 400_000: employee contribution 400_000 -> exact 100% -> ContributionRoom100.
    let subtypes = book
        .list_account_subtypes(Some("retirement"))
        .expect("subtypes");
    let roth_sub = subtypes.iter().find(|s| s.code == "roth_ira").expect("roth");
    let hsa_sub = subtypes.iter().find(|s| s.code == "hsa").expect("hsa");
    book.upsert_contribution_limit(UpsertContributionLimit {
        person_id: owner.id,
        subtype_id: roth_sub.id,
        tax_year: 2026,
        limit_amount: 700_000,
        note: None,
    })
    .expect("roth limit");
    book.upsert_contribution_limit(UpsertContributionLimit {
        person_id: owner.id,
        subtype_id: hsa_sub.id,
        tax_year: 2026,
        limit_amount: 400_000,
        note: None,
    })
    .expect("hsa limit");
    let roth_acc = book
        .create_account(NewAccount {
            name: "qa-verify-roth".to_string(),
            kind: "retirement".to_string(),
            subtype: Some("roth_ira".to_string()),
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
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
        .expect("roth acc");
    let hsa_acc = book
        .create_account(NewAccount {
            name: "qa-verify-hsa".to_string(),
            kind: "retirement".to_string(),
            subtype: Some("hsa".to_string()),
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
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
        .expect("hsa acc");
    book.add_contribution_entry(NewContributionEntry {
        account_id: roth_acc.id,
        contributed_on: Date::from_ymd(2026, 3, 15),
        tax_year: 2026,
        amount: 630_000, // 90%
        source: "employee".to_string(),
        notes: None,
    })
    .expect("roth entry");
    book.add_contribution_entry(NewContributionEntry {
        account_id: hsa_acc.id,
        contributed_on: Date::from_ymd(2026, 3, 20),
        tax_year: 2026,
        amount: 400_000, // 100%
        source: "employee".to_string(),
        notes: None,
    })
    .expect("hsa entry");

    // 9. Loyalty program with imminent next_expiration_on (+5d) -> MUST NOT enter agenda!
    let _loyalty = book
        .create_loyalty_program(NewLoyaltyProgram {
            name: "qa-verify-miles".to_string(),
            kind: "airline".to_string(),
            unit: "miles".to_string(),
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
            linked_account_ids: vec![],
            expiration_policy: Some("Expires after 12 months".to_string()),
            next_expiration_on: Some(Date::from_ymd(2026, 4, 6)),
            next_expiration_amount: Some(50_000),
            login_url: None,
            login_username: None,
            notes: None,
        })
        .expect("loyalty");

    let items = book.agenda(today).expect("agenda");

    // Verify all expected triggers fired:
    assert!(
        items
            .iter()
            .any(|i| i.kind == AgendaKind::DocumentExpiration && i.source_id == doc_soon.id),
        "document expiration inside 180d must appear"
    );
    assert!(
        items
            .iter()
            .any(|i| i.kind == AgendaKind::PolicyRenewal && i.source_id == pol_manual_and_renewal.id),
        "policy renewal inside 45d must appear"
    );
    assert!(
        items.iter().any(|i| {
            i.kind == AgendaKind::ManualPremiumDue && i.source_id == pol_manual_and_renewal.id
        }),
        "manual premium with next_premium_on inside 21d must appear"
    );
    assert!(
        !items.iter().any(|i| {
            i.kind == AgendaKind::ManualPremiumDue && i.source_id == pol_manual_empty_date.id
        }),
        "manual premium with EMPTY next_premium_on must NEVER appear"
    );
    assert!(
        items
            .iter()
            .any(|i| i.kind == AgendaKind::WarrantyDate && i.source_id == basic_warranty_id),
        "warranty end_date inside 60d must appear"
    );
    assert!(
        items
            .iter()
            .any(|i| i.kind == AgendaKind::WarrantyMileage && i.source_id == basic_warranty_id),
        "warranty remaining miles < 1000 must appear"
    );
    assert!(
        !items
            .iter()
            .any(|i| i.kind == AgendaKind::WarrantyMileage && i.source_id == powertrain_warranty_id),
        "warranty remaining miles == 1000 must NOT trigger under-1000 rule"
    );
    assert!(
        items
            .iter()
            .any(|i| i.kind == AgendaKind::PromoRateEnd && i.source_id == card_a.id),
        "card promo_apr_ends_on inside 45d must appear"
    );
    assert!(
        items
            .iter()
            .any(|i| i.kind == AgendaKind::PromoRateEnd && i.source_id == cash_promo.id),
        "cash promo_ends_on inside 45d must appear"
    );
    assert!(
        !items
            .iter()
            .any(|i| i.kind == AgendaKind::PromoRateEnd && i.source_id == card_b.id),
        "prose dates in notes / secret_note must NEVER trigger PromoRateEnd"
    );
    assert!(
        items
            .iter()
            .any(|i| i.kind == AgendaKind::SignupBonusDeadline && i.source_id == card_a.id),
        "in_progress signup bonus deadline inside 45d must appear"
    );
    assert!(
        items
            .iter()
            .any(|i| i.kind == AgendaKind::AnnualFeeDue && i.source_id == card_a.id),
        "explicit annual_fee_due_on inside 45d must appear"
    );
    assert!(
        items
            .iter()
            .any(|i| i.kind == AgendaKind::AnnualFeeDue && i.source_id == card_b.id),
        "open-date anniversary annual fee inside 45d must appear"
    );
    assert!(
        items
            .iter()
            .any(|i| i.kind == AgendaKind::TaxInstallmentDue && i.source_id == q1_id),
        "unsettled/unknown Q1 tax installment inside 21d must appear"
    );
    assert!(
        !items
            .iter()
            .any(|i| i.kind == AgendaKind::TaxInstallmentDue && i.source_id == settled_inst.id),
        "settled tax installment must NOT appear"
    );
    assert!(
        items
            .iter()
            .any(|i| i.kind == AgendaKind::RateLockEnd && i.source_id == svc.id),
        "service rate_lock_ends_on inside 60d must appear"
    );
    assert!(
        items.iter().any(|i| {
            i.kind == AgendaKind::ContributionRoom90
                && i.person_id == Some(owner.id)
                && i.percent_used_bps == Some(9_000)
        }),
        "contribution room at 90% must appear"
    );
    assert!(
        items.iter().any(|i| {
            i.kind == AgendaKind::ContributionRoom100
                && i.person_id == Some(owner.id)
                && i.percent_used_bps == Some(10_000)
        }),
        "contribution room at 100% must appear"
    );

    // Strict exclusions: NO loyalty items, NO stale-balance items!
    assert!(
        !items.iter().any(|i| i.source_table == "loyalty_program"),
        "loyalty next_expiration_on must NEVER enter the agenda"
    );
    let review = book.needs_review(today).expect("needs_review");
    assert!(review.iter().any(|r| r.id == card_b.id));
    assert!(
        !items.iter().any(|i| {
            i.source_table == "account"
                && i.source_id == card_b.id
                && i.kind != AgendaKind::AnnualFeeDue
        }),
        "stale balance must NEVER generate an agenda item"
    );

    // Dedicated deeply stale checking account with no structured dates: in needs_review, 0 agenda items.
    book.set_today_override(Some(Date::from_ymd(2024, 1, 1)));
    let stale_checking = book
        .create_account(NewAccount {
            name: "qa-verify-stale-only-checking".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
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
        .expect("stale checking");
    book.save_balance(SaveBalance {
        account_id: stale_checking.id,
        expected_version: stale_checking.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(250_000),
            as_of: Date::from_ymd(2024, 1, 1),
        },
    })
    .expect("save stale checking");
    book.set_today_override(Some(today));
    assert!(book
        .needs_review(today)
        .expect("needs review")
        .iter()
        .any(|r| r.id == stale_checking.id));
    let items_after = book.agenda(today).expect("agenda after stale checking");
    assert!(
        !items_after
            .iter()
            .any(|i| i.source_table == "account" && i.source_id == stale_checking.id),
        "stale checking account must produce zero agenda items"
    );
}

#[test]
fn agenda_settings_override_lead_times_and_enforce_optimistic_version() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, mut book) = open_migrated_book(today);

    let owner = book
        .create_person(NewPerson {
            legal_name: "QA Verify Settings Owner".to_string(),
            preferred_name: "qa-verify-settings".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .expect("person");

    let doc = book
        .create_identity_document(NewIdentityDocument {
            person_id: owner.id,
            doc_type: "passport".to_string(),
            issuing_region: Some("US".to_string()),
            document_number: None,
            last4: None,
            license_class: None,
            endorsements: None,
            restrictions: None,
            issued_on: None,
            expires_on: Some(Date::from_ymd(2026, 7, 1)), // +91d
            name_on_document: None,
            notes: None,
        })
        .expect("doc");

    // Default 180d -> document appears.
    assert!(book
        .agenda(today)
        .expect("agenda")
        .iter()
        .any(|i| i.kind == AgendaKind::DocumentExpiration && i.source_id == doc.id));

    // Shrink document_expiry_days to 30 and turn notifications off.
    let s0 = book.agenda_settings().expect("settings");
    let s1 = book
        .update_agenda_settings(UpdateAgendaSettings {
            expected_version: s0.version,
            document_expiry_days: 30,
            policy_renewal_days: 15,
            warranty_days: 30,
            warranty_miles: 500,
            promo_rate_days: 15,
            signup_bonus_days: 15,
            annual_fee_days: 15,
            tax_installment_days: 10,
            rate_lock_days: 30,
            manual_premium_days: 10,
            notifications_enabled: false,
        })
        .expect("update settings");
    assert_eq!(s1.version, s0.version + 1);
    assert_eq!(s1.document_expiry_days, 30);
    assert!(!s1.notifications_enabled);

    // Document 91 days out is no longer inside the 30-day lead window.
    assert!(!book
        .agenda(today)
        .expect("agenda after shrink")
        .iter()
        .any(|i| i.kind == AgendaKind::DocumentExpiration && i.source_id == doc.id));

    // Stale expected_version returns Conflict.
    let err = book
        .update_agenda_settings(UpdateAgendaSettings {
            expected_version: s0.version,
            document_expiry_days: 90,
            policy_renewal_days: 45,
            warranty_days: 60,
            warranty_miles: 1000,
            promo_rate_days: 45,
            signup_bonus_days: 45,
            annual_fee_days: 45,
            tax_installment_days: 21,
            rate_lock_days: 60,
            manual_premium_days: 21,
            notifications_enabled: true,
        })
        .expect_err("stale version conflict");
    assert_eq!(err, BookError::Conflict);

    // Negative lead time is rejected with InvalidConstraint.
    let neg_err = book
        .update_agenda_settings(UpdateAgendaSettings {
            expected_version: s1.version,
            document_expiry_days: -1,
            policy_renewal_days: 45,
            warranty_days: 60,
            warranty_miles: 1000,
            promo_rate_days: 45,
            signup_bonus_days: 45,
            annual_fee_days: 45,
            tax_installment_days: 21,
            rate_lock_days: 60,
            manual_premium_days: 21,
            notifications_enabled: true,
        })
        .expect_err("negative lead time rejected");
    assert!(matches!(neg_err, BookError::InvalidConstraint(_)));
}

#[test]
fn agenda_handles_leap_day_fee_anniversary_and_closed_or_future_accounts() {
    let today = Date::from_ymd(2025, 2, 1);
    let (_dir, mut book) = open_migrated_book(today);
    let owner = book
        .create_person(NewPerson {
            legal_name: "Alice Leap".to_string(),
            preferred_name: "Alice".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();

    // Card opened on leap day (2024-02-29) with annual_fee > 0 -> 2025 anniversary clamps to
    // 2025-02-28 (27 days from 2025-02-01, inside default 45-day window).
    let leap_card = book
        .create_account(NewAccount {
            name: "Leap Day Card".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit: Some(500_000),
            annual_fee: Some(9_500),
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
    book.run_txn(|tx| {
        let mut patch = serde_json::Map::new();
        patch.insert("opened_on".to_string(), serde_json::Value::from("2024-02-29"));
        tx.update("account", &serde_json::Value::from(leap_card.id), patch)?;
        Ok(())
    })
    .unwrap();

    // Closed card with annual_fee > 0 must NOT appear in agenda.
    let closed_card = book
        .create_account(NewAccount {
            name: "Closed Card".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit: Some(500_000),
            annual_fee: Some(9_500),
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
    book.run_txn(|tx| {
        let mut patch = serde_json::Map::new();
        patch.insert("opened_on".to_string(), serde_json::Value::from("2024-02-20"));
        patch.insert("closed_on".to_string(), serde_json::Value::from("2025-02-01"));
        tx.update("account", &serde_json::Value::from(closed_card.id), patch)?;
        Ok(())
    })
    .unwrap();

    let items = book.agenda(today).unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].kind, AgendaKind::AnnualFeeDue);
    assert_eq!(items[0].source_id, leap_card.id);
    assert_eq!(items[0].due_on, Some(Date::from_ymd(2025, 2, 28)));
    assert_eq!(items[0].days_remaining, Some(27));
}

#[test]
fn zero_contribution_limit_over_limit_emits_agenda_item() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, mut book) = open_migrated_book(today);
    let owner = book
        .create_person(NewPerson {
            legal_name: "Alice Zero Cap".to_string(),
            preferred_name: "Alice".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();

    let roth_subtype_id = book
        .list_account_subtypes(Some("retirement"))
        .unwrap()
        .into_iter()
        .find(|s| s.code == "roth_ira")
        .unwrap()
        .id;

    let roth = book
        .create_account(NewAccount {
            name: "Roth IRA".to_string(),
            kind: "retirement".to_string(),
            subtype: Some("roth_ira".to_string()),
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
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

    let lim = book
        .upsert_contribution_limit(UpsertContributionLimit {
            person_id: owner.id,
            subtype_id: roth_subtype_id,
            tax_year: 2026,
            limit_amount: 0,
            note: Some("income phaseout".to_string()),
        })
        .unwrap();

    // $0 limit with $0 contributed does not spam agenda.
    let before = book.agenda(today).unwrap();
    assert!(!before.iter().any(|i| {
        matches!(
            i.kind,
            AgendaKind::ContributionRoom90 | AgendaKind::ContributionRoom100
        )
    }));

    // Contributing $100 against a $0 limit must emit ContributionRoom100 with overdue = true.
    book.add_contribution_entry(NewContributionEntry {
        account_id: roth.id,
        contributed_on: Date::from_ymd(2026, 3, 15),
        tax_year: 2026,
        amount: 10_000,
        source: "employee".to_string(),
        notes: None,
    })
    .unwrap();

    let after = book.agenda(today).unwrap();
    let item = after
        .iter()
        .find(|i| i.kind == AgendaKind::ContributionRoom100 && i.source_id == lim.id)
        .expect("zero-limit over-contribution must appear in agenda");
    assert!(item.overdue);
    assert_eq!(item.percent_used_bps, Some(10_000));
    assert_eq!(item.amount_minor, Some(-10_000));
}
