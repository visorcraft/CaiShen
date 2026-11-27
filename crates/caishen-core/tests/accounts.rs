use caishen_core::*;

fn open_migrated_book(today: Date) -> (tempfile::TempDir, Book) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("qa-verify-accounts");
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
fn education_and_retirement_default_to_retirement_bucket_and_seed_subtypes() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = add_person(&mut book, "qa-verify-saver", "adult");

    // Seeded retirement (8) and education (3) subtypes exist after migrate().
    let ret_subtypes = book.list_account_subtypes(Some("retirement")).unwrap();
    assert_eq!(ret_subtypes.len(), 8);
    assert!(ret_subtypes.iter().any(|s| s.code == "roth_ira" && s.seeded));
    assert!(ret_subtypes.iter().any(|s| s.code == "401k" && s.seeded));
    assert!(ret_subtypes.iter().any(|s| s.code == "hsa" && s.seeded));

    let edu_subtypes = book.list_account_subtypes(Some("education")).unwrap();
    assert_eq!(edu_subtypes.len(), 3);
    assert!(edu_subtypes.iter().any(|s| s.code == "529" && s.seeded));
    assert!(edu_subtypes
        .iter()
        .any(|s| s.code == "prepaid_tuition" && s.seeded));

    // User-extensible custom subtype persists.
    let custom = book
        .add_account_subtype("retirement", "solo_401k", "Solo 401(k)")
        .unwrap();
    assert!(!custom.seeded);
    assert_eq!(book.list_account_subtypes(Some("retirement")).unwrap().len(), 9);

    // Education defaults to bucket `retirement` (SPEC.md section 8).
    let edu = book
        .create_account(NewAccount {
            name: "qa-verify-529".to_string(),
            kind: "education".to_string(),
            subtype: Some("529".to_string()),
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
    assert_eq!(edu.bucket, Bucket::Retirement);

    // Prepaid tuition denominated in user-defined units with manual quote converts into `retirement`.
    book.upsert_currency("TUITION_UNIT", 2).unwrap();
    book.add_quote(NewQuote {
        base_code: "TUITION_UNIT".to_string(),
        quote_currency: "USD".to_string(),
        numerator: 500,
        denominator: 1,
        as_of: today,
    })
    .unwrap();
    let prepaid = book
        .create_account(NewAccount {
            name: "qa-verify-prepaid".to_string(),
            kind: "education".to_string(),
            subtype: Some("prepaid_tuition".to_string()),
            primary_owner_id: p1,
            additional_owner_ids: Vec::new(),
            currency: "TUITION_UNIT".to_string(),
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
    assert_eq!(prepaid.bucket, Bucket::Retirement);

    book.save_balance(SaveBalance {
        account_id: edu.id,
        expected_version: edu.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(500_000), // $5,000.00
            as_of: today,
        },
    })
    .unwrap();
    book.save_balance(SaveBalance {
        account_id: prepaid.id,
        expected_version: prepaid.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(1_000), // 10.00 units * $500 = $5,000.00
            as_of: today,
        },
    })
    .unwrap();

    let snap = book.snapshot_on(today).unwrap().expect("today snapshot");
    assert_eq!(snap.buckets, vec![("retirement".to_string(), 1_000_000)]);
    assert_eq!(snap.total_minor, 1_000_000);

    // User can override bucket if desired.
    let moved_edu = book
        .create_account(NewAccount {
            name: "qa-verify-edu-invested".to_string(),
            kind: "education".to_string(),
            subtype: Some("other".to_string()),
            primary_owner_id: p1,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: Some(Bucket::Invested),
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
    assert_eq!(moved_edu.bucket, Bucket::Invested);
}

#[test]
fn benefits_record_has_no_balance_and_no_net_worth_contribution() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = add_person(&mut book, "qa-verify-retiree", "adult");

    // Verify schema has no balance and no bucket column on `benefits_record`.
    let schema = book_schema();
    let table = schema.table("benefits_record").expect("benefits_record table");
    assert!(table.column("balance").is_none());
    assert!(table.column("amount").is_none());
    assert!(table.column("bucket").is_none());

    // Create a Social Security benefits record with login + notes.
    let rec = book
        .create_benefits_record(NewBenefitsRecord {
            person_id: p1,
            program_name: "qa-verify-social-security".to_string(),
            login_url: Some("https://ssa.invalid/myaccount".to_string()),
            login_username: Some("qa-verify-ssa-user".to_string()),
            notes: Some("qa-verify-estimated-at-67".to_string()),
        })
        .unwrap();
    assert_eq!(rec.program_name, "qa-verify-social-security");
    assert_eq!(rec.person_id, p1);
    assert_eq!(rec.login_url.as_deref(), Some("https://ssa.invalid/myaccount"));
    assert_eq!(rec.version, 1);

    // Benefits records do NOT appear as accounts and do NOT affect footer or net worth.
    assert!(book
        .list_retirement_and_education(RegisterFilter::default())
        .unwrap()
        .is_empty());
    let footer = book.footer(RegisterFilter::default()).unwrap();
    assert_eq!(footer.visible_total_minor, 0);
    assert_eq!(footer.household_total_minor, 0);
    assert_eq!(book.snapshot_on(today).unwrap(), None);

    // Updating bumps version; stale expected_version returns Conflict.
    let updated = book
        .update_benefits_record(UpdateBenefitsRecord {
            id: rec.id,
            expected_version: 1,
            person_id: p1,
            program_name: "qa-verify-social-security-updated".to_string(),
            login_url: Some("https://ssa.invalid/myaccount".to_string()),
            login_username: Some("qa-verify-ssa-user".to_string()),
            notes: Some("qa-verify-updated-note".to_string()),
        })
        .unwrap();
    assert_eq!(updated.version, 2);

    let conflict = book.update_benefits_record(UpdateBenefitsRecord {
        id: rec.id,
        expected_version: 1,
        person_id: p1,
        program_name: "qa-verify-stale".to_string(),
        login_url: None,
        login_username: None,
        notes: None,
    });
    assert_eq!(conflict.err(), Some(BookError::Conflict));

    // FK Restrict prevents deleting a person referenced by benefits_record.
    let del_person = book.run_txn(|tx| tx.delete("person", &serde_json::json!(p1)));
    assert_eq!(del_person.err(), Some(BookError::PersonInUse));

    // Deleting the benefits record works cleanly.
    book.delete_benefits_record(rec.id).unwrap();
    assert!(book.list_benefits_records(None).unwrap().is_empty());
}

#[test]
fn custodian_and_beneficiary_do_not_consume_contribution_room_and_account_number_is_secret() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let owner = add_person(&mut book, "qa-verify-owner", "adult");
    let custodian = add_person(&mut book, "qa-verify-custodian", "adult");
    let beneficiary = add_person(&mut book, "qa-verify-beneficiary", "minor");

    let roth = book
        .create_account(NewAccount {
            name: "qa-verify-roth".to_string(),
            kind: "retirement".to_string(),
            subtype: Some("roth_ira".to_string()),
            primary_owner_id: owner,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: None,
            credit_limit: None,
            annual_fee: None,
            due_day: None,
            statement_close_day: None,
            login_url: Some("https://broker.invalid/login".to_string()),
            login_username: Some("qa-verify-roth-user".to_string()),
            notes: Some("qa-verify-roth-note".to_string()),
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();

    let detail = book
        .set_retirement_education_detail(RetirementEducationDetailInput {
            account_id: roth.id,
            account_number: Some("qa-verify-acct-9876".to_string()),
            clear_account_number: false,
            last4: None,
            custodian_person_id: Some(custodian),
            accepts_employer_contributions: true,
        })
        .unwrap();
    assert!(detail.has_account_number);
    assert_eq!(detail.custodian_person_id, Some(custodian));
    assert!(detail.accepts_employer_contributions);

    let bens = book
        .set_account_beneficiaries(
            roth.id,
            vec![BeneficiaryInput {
                person_id: beneficiary,
                percent_bps: Some(10_000),
            }],
        )
        .unwrap();
    assert_eq!(bens.len(), 1);
    assert_eq!(bens[0].person_id, beneficiary);
    assert_eq!(bens[0].percent_bps, Some(10_000));

    // Listing shows metadata & last4 but NEVER plaintext secret account_number.
    let rows = book
        .list_retirement_and_education(RegisterFilter::default())
        .unwrap();
    assert_eq!(rows.len(), 1);
    assert!(rows[0].has_account_number);
    assert_eq!(rows[0].account.last4.as_deref(), Some("9876"));
    assert_eq!(rows[0].custodian_person_id, Some(custodian));
    assert_eq!(rows[0].custodian_name.as_deref(), Some("qa-verify-custodian"));
    assert_eq!(rows[0].beneficiaries.len(), 1);
    assert_eq!(rows[0].beneficiaries[0].person_name, "qa-verify-beneficiary");

    // Secret account_number is absent from search and only accessible via reveal_secret.
    assert!(book.search("qa-verify-acct-9876").unwrap().is_empty());
    let revealed = book
        .reveal_secret("retirement_education_detail", roth.id, "account_number")
        .unwrap();
    assert_eq!(revealed.as_deref(), Some("qa-verify-acct-9876"));

    // Contribution room: employee contribution on `roth` consumes ONLY primary owner's room;
    // custodian and beneficiary remain at the full limit.
    let roth_subtype_id = rows[0].subtype_id.expect("roth_ira subtype id");
    let limit = 700_000i64; // $7,000.00
    let posted = vec![
        Contribution {
            primary_owner: PersonId(owner),
            subtype: SubtypeId(roth_subtype_id),
            tax_year: 2026,
            source: Source::Employee,
            amount: 300_000, // $3,000.00
        },
        Contribution {
            primary_owner: PersonId(owner),
            subtype: SubtypeId(roth_subtype_id),
            tax_year: 2026,
            source: Source::Employer,
            amount: 200_000, // does NOT consume employee room
        },
    ];
    assert_eq!(
        account_contribution_room(owner, roth_subtype_id, 2026, limit, &posted),
        400_000
    );
    assert_eq!(
        account_contribution_room(custodian, roth_subtype_id, 2026, limit, &posted),
        limit
    );
    assert_eq!(
        account_contribution_room(beneficiary, roth_subtype_id, 2026, limit, &posted),
        limit
    );

    // FK Restrict protects both custodian and beneficiary from deletion while referenced.
    assert_eq!(
        book.run_txn(|tx| tx.delete("person", &serde_json::json!(custodian)))
            .err(),
        Some(BookError::PersonInUse)
    );
    assert_eq!(
        book.run_txn(|tx| tx.delete("person", &serde_json::json!(beneficiary)))
            .err(),
        Some(BookError::PersonInUse)
    );
}

#[test]
fn retirement_detail_and_beneficiary_validation_and_secret_metadata() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = add_person(&mut book, "qa-verify-p1", "adult");
    let p2 = add_person(&mut book, "qa-verify-p2", "adult");

    // Schema secret compliance for retirement_education_detail.account_number.
    assert!(is_secret_column("retirement_education_detail", "account_number"));
    assert!(!filterable_columns("retirement_education_detail").contains(&"account_number"));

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
    // Reject retirement detail on non-retirement/education account.
    assert!(book
        .set_retirement_education_detail(RetirementEducationDetailInput {
            account_id: checking.id,
            account_number: None,
            clear_account_number: false,
            last4: None,
            custodian_person_id: None,
            accepts_employer_contributions: false,
        })
        .is_err());

    let ira = book
        .create_account(NewAccount {
            name: "qa-verify-ira".to_string(),
            kind: "retirement".to_string(),
            subtype: Some("traditional_ira".to_string()),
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

    // Reject total beneficiary percent > 10000 bps (100%).
    assert!(book
        .set_account_beneficiaries(
            ira.id,
            vec![
                BeneficiaryInput {
                    person_id: p1,
                    percent_bps: Some(6_000),
                },
                BeneficiaryInput {
                    person_id: p2,
                    percent_bps: Some(5_000),
                },
            ],
        )
        .is_err());
    // Reject duplicate beneficiary.
    assert!(book
        .set_account_beneficiaries(
            ira.id,
            vec![
                BeneficiaryInput {
                    person_id: p1,
                    percent_bps: Some(5_000),
                },
                BeneficiaryInput {
                    person_id: p1,
                    percent_bps: Some(5_000),
                },
            ],
        )
        .is_err());
}

#[test]
fn card_extras_signup_bonus_highlight_payoff_and_secrets() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let owner = add_person(&mut book, "qa-verify-cardholder", "adult");
    let auth_user = add_person(&mut book, "qa-verify-authuser", "adult");

    // Pure 45-day signup-bonus highlight date check (not an agenda item).
    assert!(signup_bonus_highlight("in_progress", Some(today), today));
    assert!(signup_bonus_highlight(
        "in_progress",
        Some(Date::from_ymd(2026, 4, 29)), // +45 days
        today
    ));
    assert!(!signup_bonus_highlight(
        "in_progress",
        Some(Date::from_ymd(2026, 4, 30)), // +46 days
        today
    ));
    assert!(!signup_bonus_highlight(
        "in_progress",
        Some(Date::from_ymd(2026, 3, 14)), // past
        today
    ));
    assert!(!signup_bonus_highlight(
        "met",
        Some(Date::from_ymd(2026, 4, 1)),
        today
    ));
    assert!(!signup_bonus_highlight("in_progress", None, today));

    let checking = book
        .create_account(NewAccount {
            name: "qa-verify-pay-from".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: owner,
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
            name: "qa-verify-rewards-card".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: owner,
            additional_owner_ids: Vec::new(),
            currency: "USD".to_string(),
            bucket: None,
            credit_limit: Some(1_000_000),
            annual_fee: Some(25_000),
            due_day: Some(15),
            statement_close_day: Some(20),
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();

    let updated = book
        .set_card_extras(CardExtrasInput {
            account_id: card.id,
            full_number: Some("4111-1111-1111-4455".to_string()),
            clear_full_number: false,
            expiration: Some("08/29".to_string()),
            clear_expiration: false,
            cvv: Some("987".to_string()),
            clear_cvv: false,
            pin: Some("5432".to_string()),
            clear_pin: false,
            last4: None,
            network: Some("Visa".to_string()),
            product: Some("qa-verify-sapphire".to_string()),
            annual_fee_due_on: Some(Date::from_ymd(2026, 9, 1)),
            promo_apr_ends_on: Some(Date::from_ymd(2026, 12, 1)),
            payoff_payment_amount: Some(50_000),
            payoff_cadence: Some("monthly".to_string()),
            payoff_target_date: Some(Date::from_ymd(2027, 3, 1)),
            signup_bonus_status: "in_progress".to_string(),
            signup_bonus_spend_required: Some(400_000),
            signup_bonus_spend_so_far: Some(250_000),
            signup_bonus_deadline: Some(Date::from_ymd(2026, 4, 15)), // 31 days out
            signup_bonus_reward_text: Some("60,000 points".to_string()),
            autopay_kind: Some("statement".to_string()),
            autopay_day: Some(14),
            pay_from_account_id: Some(checking.id),
            debit_draws_from_account_id: None,
        })
        .unwrap();

    assert!(updated.signup_bonus_urgent);
    assert_eq!(updated.signup_bonus_days_left, Some(31));
    assert_eq!(updated.annual_fee_due_on, Some(Date::from_ymd(2026, 9, 1)));
    assert_eq!(updated.promo_apr_ends_on, Some(Date::from_ymd(2026, 12, 1)));
    assert_eq!(updated.payoff_payment_amount, Some(50_000));
    assert_eq!(updated.payoff_cadence.as_deref(), Some("monthly"));
    assert_eq!(updated.payoff_target_date, Some(Date::from_ymd(2027, 3, 1)));
    assert_eq!(updated.account.last4.as_deref(), Some("4455"));
    assert!(
        updated.has_full_number && updated.has_expiration && updated.has_cvv && updated.has_pin
    );

    book.set_card_prior_products(
        card.id,
        vec![CardPriorProductInput {
            changed_on: Date::from_ymd(2025, 1, 10),
            prior_name: "qa-verify-legacy-card".to_string(),
        }],
    )
    .unwrap();
    book.set_card_authorized_users(card.id, vec![auth_user])
        .unwrap();
    book.set_card_reward_rules(
        card.id,
        vec![CardRewardRuleInput {
            category: "dining".to_string(),
            rate_bps: 300,
            cap_amount: Some(500_000),
            ends_on: Some(Date::from_ymd(2026, 12, 31)),
        }],
    )
    .unwrap();

    let cards = book.list_cards(RegisterFilter::default()).unwrap();
    assert_eq!(cards.len(), 1);
    assert_eq!(cards[0].prior_products.len(), 1);
    assert_eq!(cards[0].authorized_users.len(), 1);
    assert_eq!(cards[0].reward_rules.len(), 1);
    assert!(cards[0].signup_bonus_urgent);

    // Card secrets never appear in search, only in explicit reveal_secret.
    for secret in ["4111-1111-1111-4455", "08/29", "987", "5432"] {
        assert!(book.search(secret).unwrap().is_empty());
    }
    assert_eq!(
        book.reveal_secret("card_extras", card.id, "full_number")
            .unwrap()
            .as_deref(),
        Some("4111-1111-1111-4455")
    );
    assert_eq!(
        book.reveal_secret("card_extras", card.id, "cvv")
            .unwrap()
            .as_deref(),
        Some("987")
    );
    assert_eq!(
        book.reveal_secret("card_extras", card.id, "pin")
            .unwrap()
            .as_deref(),
        Some("5432")
    );

    // Authorized user person is protected by FK Restrict (PersonInUse).
    assert_eq!(
        book.run_txn(|tx| tx.delete("person", &serde_json::json!(auth_user)))
            .err(),
        Some(BookError::PersonInUse)
    );

    // Deadline >45 days out clears signup_bonus_urgent.
    let later = book
        .set_card_extras(CardExtrasInput {
            account_id: card.id,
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
            product: Some("qa-verify-sapphire".to_string()),
            annual_fee_due_on: Some(Date::from_ymd(2026, 9, 1)),
            promo_apr_ends_on: Some(Date::from_ymd(2026, 12, 1)),
            payoff_payment_amount: Some(50_000),
            payoff_cadence: Some("monthly".to_string()),
            payoff_target_date: Some(Date::from_ymd(2027, 3, 1)),
            signup_bonus_status: "in_progress".to_string(),
            signup_bonus_spend_required: Some(400_000),
            signup_bonus_spend_so_far: Some(250_000),
            signup_bonus_deadline: Some(Date::from_ymd(2026, 6, 1)), // 78 days out
            signup_bonus_reward_text: Some("60,000 points".to_string()),
            autopay_kind: Some("statement".to_string()),
            autopay_day: Some(14),
            pay_from_account_id: Some(checking.id),
            debit_draws_from_account_id: None,
        })
        .unwrap();
    assert!(!later.signup_bonus_urgent);
}

#[test]
fn cash_account_extras_promo_ends_on_routing_and_secrets() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let owner = add_person(&mut book, "qa-verify-depositor", "adult");

    for (tbl, col) in [
        ("card_extras", "full_number"),
        ("card_extras", "expiration"),
        ("card_extras", "cvv"),
        ("card_extras", "pin"),
        ("cash_account_extras", "account_number"),
        ("cash_account_extras", "member_number"),
    ] {
        assert!(is_secret_column(tbl, col));
        assert!(!filterable_columns(tbl).contains(&col));
    }

    let checking = book
        .create_account(NewAccount {
            name: "qa-verify-high-yield".to_string(),
            kind: "savings".to_string(),
            subtype: None,
            primary_owner_id: owner,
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

    let cash_row = book
        .set_cash_account_extras(CashExtrasInput {
            account_id: checking.id,
            apy_bps: Some(425),
            account_number: Some("qa-verify-chk-6789".to_string()),
            clear_account_number: false,
            last4: None,
            routing_number: Some("111000025".to_string()),
            member_number: Some("qa-verify-mbr-1122".to_string()),
            clear_member_number: false,
            min_balance_waive_fee: Some(150_000),
            monthly_fee: Some(1_500),
            fee_waived_when: Some("$1,500 min daily balance".to_string()),
            direct_deposit_req: Some("$500/mo".to_string()),
            overdraft_limit: Some(50_000),
            promo_text: Some("5.00% intro APY".to_string()),
            promo_ends_on: Some(Date::from_ymd(2026, 6, 1)),
            atm_rebate: Some("Up to $15/mo".to_string()),
        })
        .unwrap();

    assert_eq!(cash_row.apy_bps, Some(425));
    assert_eq!(cash_row.routing_number.as_deref(), Some("111000025"));
    assert_eq!(cash_row.promo_ends_on, Some(Date::from_ymd(2026, 6, 1)));
    assert_eq!(cash_row.account.last4.as_deref(), Some("6789"));
    assert!(cash_row.has_account_number && cash_row.has_member_number);

    assert_eq!(book.list_cash_accounts(RegisterFilter::default()).unwrap().len(), 1);
    assert!(book.search("qa-verify-chk-6789").unwrap().is_empty());
    assert!(book.search("qa-verify-mbr-1122").unwrap().is_empty());
    assert_eq!(
        book.reveal_secret("cash_account_extras", checking.id, "account_number")
            .unwrap()
            .as_deref(),
        Some("qa-verify-chk-6789")
    );
    assert_eq!(
        book.reveal_secret("cash_account_extras", checking.id, "member_number")
            .unwrap()
            .as_deref(),
        Some("qa-verify-mbr-1122")
    );
}

#[test]
fn scoped_card_cash_and_benefits_mutations_match_full_listings() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let alice = add_person(&mut book, "Alice", "adult");
    let bob = add_person(&mut book, "Bob", "adult");

    let checking = book
        .create_account(NewAccount {
            name: "Main Checking".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: alice,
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
            name: "Travel Card".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: alice,
            additional_owner_ids: vec![bob],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit: Some(500_000),
            annual_fee: Some(9_500),
            due_day: Some(12),
            statement_close_day: Some(18),
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: None,
        })
        .unwrap();

    // Link a loyalty program to the card and add children before updating card extras.
    let loyalty = book
        .create_loyalty_program(NewLoyaltyProgram {
            name: "Ultimate Points".to_string(),
            kind: "card_program".to_string(),
            unit: "points".to_string(),
            primary_owner_id: alice,
            additional_owner_ids: Vec::new(),
            linked_account_ids: vec![card.id],
            expiration_policy: None,
            next_expiration_on: None,
            next_expiration_amount: None,
            login_url: None,
            login_username: None,
            notes: None,
        })
        .unwrap();
    book.save_loyalty_balance(LoyaltyBalanceEdit {
        program_id: loyalty.id,
        expected_version: loyalty.version,
        balance: Some(42_000),
        as_of: today,
    })
    .unwrap();
    book.set_card_authorized_users(card.id, vec![bob]).unwrap();
    book.set_card_prior_products(
        card.id,
        vec![CardPriorProductInput {
            changed_on: Date::from_ymd(2024, 5, 1),
            prior_name: "Starter Card".to_string(),
        }],
    )
    .unwrap();
    book.set_card_reward_rules(
        card.id,
        vec![CardRewardRuleInput {
            category: "travel".to_string(),
            rate_bps: 300,
            cap_amount: None,
            ends_on: None,
        }],
    )
    .unwrap();

    // Scoped set_card_extras return row must match list_cards 100%, including loyalty & children.
    let card_row = book
        .set_card_extras(CardExtrasInput {
            account_id: card.id,
            full_number: Some("4242-0000-0000-9876".to_string()),
            clear_full_number: false,
            expiration: None,
            clear_expiration: false,
            cvv: None,
            clear_cvv: false,
            pin: None,
            clear_pin: false,
            last4: None,
            network: Some("Visa".to_string()),
            product: Some("Travel Pro".to_string()),
            annual_fee_due_on: None,
            promo_apr_ends_on: None,
            payoff_payment_amount: None,
            payoff_cadence: None,
            payoff_target_date: None,
            signup_bonus_status: "not_applicable".to_string(),
            signup_bonus_spend_required: None,
            signup_bonus_spend_so_far: None,
            signup_bonus_deadline: None,
            signup_bonus_reward_text: None,
            autopay_kind: Some("statement".to_string()),
            autopay_day: Some(12),
            pay_from_account_id: Some(checking.id),
            debit_draws_from_account_id: None,
        })
        .unwrap();
    assert_eq!(card_row.pay_from_account_name.as_deref(), Some("Main Checking"));
    assert_eq!(card_row.loyalty_program_id, Some(loyalty.id));
    assert_eq!(card_row.loyalty_points_balance, Some(42_000));
    assert_eq!(card_row.authorized_users.len(), 1);
    assert_eq!(card_row.authorized_users[0].person_name, "Bob");
    assert_eq!(book.list_cards(RegisterFilter::default()).unwrap(), vec![card_row]);

    // Scoped set_cash_account_extras return row must match list_cash_accounts 100%.
    let cash_row = book
        .set_cash_account_extras(CashExtrasInput {
            account_id: checking.id,
            apy_bps: Some(350),
            account_number: Some("99887766".to_string()),
            clear_account_number: false,
            last4: None,
            routing_number: Some("021000021".to_string()),
            member_number: None,
            clear_member_number: false,
            min_balance_waive_fee: None,
            monthly_fee: None,
            fee_waived_when: None,
            direct_deposit_req: None,
            overdraft_limit: None,
            promo_text: None,
            promo_ends_on: None,
            atm_rebate: None,
        })
        .unwrap();
    assert_eq!(
        book.list_cash_accounts(RegisterFilter::default()).unwrap(),
        vec![cash_row]
    );

    // Lazy PK-cached list_benefits_records filters cleanly by person_id and resolves login.
    let ben_a = book
        .create_benefits_record(NewBenefitsRecord {
            person_id: alice,
            program_name: "SSA".to_string(),
            login_url: Some("https://ssa.example.invalid".to_string()),
            login_username: Some("alice-ssa".to_string()),
            notes: None,
        })
        .unwrap();
    let _ben_b = book
        .create_benefits_record(NewBenefitsRecord {
            person_id: bob,
            program_name: "Pension".to_string(),
            login_url: None,
            login_username: None,
            notes: None,
        })
        .unwrap();
    assert_eq!(book.list_benefits_records(Some(alice)).unwrap(), vec![ben_a]);
}

#[test]
fn include_closed_filtering_and_footer_invariants_across_all_registers() {
    // Verify RegisterFilter serde defaults include_closed to false when omitted or null.
    let f_empty: RegisterFilter = serde_json::from_str("{}").unwrap();
    assert!(!f_empty.include_closed);
    let f_null: RegisterFilter = serde_json::from_str(r#"{"include_closed": null}"#).unwrap();
    assert!(!f_null.include_closed);
    let f_true: RegisterFilter = serde_json::from_str(r#"{"include_closed": true}"#).unwrap();
    assert!(f_true.include_closed);
    assert!(serde_json::from_str::<RegisterFilter>(r#"{"include_closed": "yes"}"#).is_err());

    let today = Date::from_ymd(2026, 6, 15);
    let closed_date = today;
    let future_close_date = Date::from_ymd(2026, 8, 1);
    let (_dir, mut book) = open_migrated_book(today);
    let p1 = add_person(&mut book, "qa-verify-status-owner", "adult");

    #[allow(clippy::too_many_arguments)]
    fn mk_account(
        book: &mut Book,
        p1: i64,
        name: &str,
        kind: &str,
        subtype: Option<&str>,
        credit_limit: Option<i64>,
        annual_fee: Option<i64>,
        balance: Option<i64>,
    ) -> (i64, i64) {
        let acc = book
            .create_account(NewAccount {
                name: name.to_string(),
                kind: kind.to_string(),
                subtype: subtype.map(str::to_string),
                primary_owner_id: p1,
                additional_owner_ids: vec![],
                currency: "USD".to_string(),
                bucket: None,
                credit_limit,
                annual_fee,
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
        let mut ver = acc.version;
        if let Some(amt) = balance {
            let outcome = book
                .save_balance(SaveBalance {
                    account_id: acc.id,
                    expected_version: ver,
                    idempotency_key: Uuid::new_v4(),
                    edit: BalanceEdit::Set {
                        amount: Some(amt),
                        as_of: Date::from_ymd(2026, 4, 15),
                    },
                })
                .unwrap();
            if let SaveOutcome::Applied(obs) = outcome {
                ver = obs.version;
            }
        }
        (acc.id, ver)
    }

    // Credit cards: 1 open, 1 closed ($0 balance), 1 closed (non-zero owed).
    let (open_card_id, open_card_ver) = mk_account(
        &mut book,
        p1,
        "Open Travel Card",
        "credit_card",
        None,
        Some(500_000),
        Some(9_500),
        Some(100_000),
    );
    let _ = book
        .update_account(
            open_card_id,
            UpdateAccount {
                expected_version: open_card_ver,
                pending_amount: Patch::Set(10_000),
                ..Default::default()
            },
        )
        .unwrap();

    let (closed_zero_card_id, closed_zero_card_ver) = mk_account(
        &mut book,
        p1,
        "Closed Zero Card",
        "credit_card",
        None,
        Some(2_000_000),
        Some(55_000),
        Some(0),
    );
    let closed_zero_card_ver = book
        .update_account(
            closed_zero_card_id,
            UpdateAccount {
                expected_version: closed_zero_card_ver,
                pending_amount: Patch::Set(25_000),
                ..Default::default()
            },
        )
        .unwrap()
        .version;
    book.close_account(closed_zero_card_id, closed_date, closed_zero_card_ver)
        .unwrap();

    let (closed_owed_card_id, closed_owed_card_ver) = mk_account(
        &mut book,
        p1,
        "Closed Owed Card",
        "credit_card",
        None,
        Some(800_000),
        Some(15_000),
        Some(30_000),
    );
    let closed_owed_card_ver = book
        .update_account(
            closed_owed_card_id,
            UpdateAccount {
                expected_version: closed_owed_card_ver,
                pending_amount: Patch::Set(5_000),
                ..Default::default()
            },
        )
        .unwrap()
        .version;
    book.close_account(closed_owed_card_id, closed_date, closed_owed_card_ver)
        .unwrap();

    // Cash accounts: 1 open checking, 1 future-closing savings (still open today), 1 closed savings.
    let (_open_cash_id, _) = mk_account(
        &mut book,
        p1,
        "Open Checking",
        "checking",
        None,
        None,
        None,
        Some(400_000),
    );
    let (future_cash_id, future_cash_ver) = mk_account(
        &mut book,
        p1,
        "Future Closing Savings",
        "savings",
        None,
        None,
        None,
        Some(50_000),
    );
    book.close_account(future_cash_id, future_close_date, future_cash_ver)
        .unwrap();
    let (closed_cash_id, closed_cash_ver) = mk_account(
        &mut book,
        p1,
        "Closed Savings",
        "savings",
        None,
        None,
        None,
        Some(999_900),
    );
    book.close_account(closed_cash_id, closed_date, closed_cash_ver)
        .unwrap();

    // Investments: 1 open brokerage, 1 closed brokerage.
    let (_open_inv_id, _) = mk_account(
        &mut book,
        p1,
        "Open Brokerage",
        "brokerage",
        None,
        None,
        None,
        Some(2_500_000),
    );
    let (closed_inv_id, closed_inv_ver) = mk_account(
        &mut book,
        p1,
        "Closed Brokerage",
        "brokerage",
        None,
        None,
        None,
        Some(1_200_000),
    );
    book.close_account(closed_inv_id, closed_date, closed_inv_ver)
        .unwrap();

    // Retirement & Education: 1 open 401k, 1 closed IRA.
    let (_open_ret_id, _) = mk_account(
        &mut book,
        p1,
        "Open 401k",
        "retirement",
        Some("401k"),
        None,
        None,
        Some(5_000_000),
    );
    let (closed_ret_id, closed_ret_ver) = mk_account(
        &mut book,
        p1,
        "Closed IRA",
        "retirement",
        Some("traditional_ira"),
        None,
        None,
        Some(1_800_000),
    );
    book.close_account(closed_ret_id, closed_date, closed_ret_ver)
        .unwrap();

    // Loans: 1 open mortgage, 1 closed paid-off auto loan.
    let (open_loan_id, _) = mk_account(
        &mut book,
        p1,
        "Open Mortgage",
        "loan",
        Some("mortgage"),
        None,
        None,
        Some(20_000_000),
    );
    let (closed_loan_id, closed_loan_ver) = mk_account(
        &mut book,
        p1,
        "Closed Auto Loan",
        "loan",
        Some("auto"),
        None,
        None,
        Some(0),
    );
    book.close_account(closed_loan_id, closed_date, closed_loan_ver)
        .unwrap();

    // Properties: 1 open primary residence, 1 closed sold rental.
    let open_prop = book
        .create_property(NewProperty {
            nickname: "Open Home".to_string(),
            kind: "primary_residence".to_string(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: p1,
            additional_owner_ids: vec![],
            acquired_on: Some(Date::from_ymd(2020, 1, 1)),
            closed_on: None,
            value_basis: None,
            hoa_amount: None,
            hoa_cadence: None,
            property_tax_amount: None,
            property_tax_cadence: None,
            linked_loan_id: Some(open_loan_id),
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
        amount: Some(50_000_000),
        as_of: today,
    })
    .unwrap();

    let closed_prop = book
        .create_property(NewProperty {
            nickname: "Sold Rental".to_string(),
            kind: "rental".to_string(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: p1,
            additional_owner_ids: vec![],
            acquired_on: Some(Date::from_ymd(2019, 1, 1)),
            closed_on: Some(closed_date),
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
        property_id: closed_prop.id,
        expected_version: closed_prop.version,
        amount: Some(30_000_000),
        as_of: Date::from_ymd(2026, 4, 1),
    })
    .unwrap();

    let f_open = RegisterFilter::default();
    let f_all = RegisterFilter {
        include_closed: true,
        ..Default::default()
    };

    // 1. Cards: default returns open only; include_closed returns all 3 with closed_on populated;
    //    open-card credit limit / balance / pending / annual fee stay 100% invariant!
    let (cards_open, cards_ftr_open, _) = book.cards_view_snapshot(f_open.clone()).unwrap();
    let (cards_all, cards_ftr_all, _) = book.cards_view_snapshot(f_all.clone()).unwrap();
    assert_eq!(cards_open.len(), 1);
    assert_eq!(cards_open[0].account.name, "Open Travel Card");
    assert_eq!(cards_open[0].account.closed_on, None);
    assert_eq!(book.list_cards(f_open.clone()).unwrap().len(), 1);

    assert_eq!(cards_all.len(), 3);
    assert_eq!(book.list_cards(f_all.clone()).unwrap().len(), 3);
    let closed_cards: Vec<_> = cards_all
        .iter()
        .filter(|r| r.account.closed_on.is_some())
        .collect();
    assert_eq!(closed_cards.len(), 2);
    assert!(closed_cards
        .iter()
        .all(|r| r.account.closed_on == Some(closed_date)));

    // Open-card utilization numerator & denominator MUST exclude BOTH closed cards!
    assert_eq!(cards_ftr_open.credit_limit_total_minor, 500_000);
    assert_eq!(cards_ftr_open.open_card_balance_total_minor, 100_000);
    assert_eq!(cards_ftr_open.pending_total_minor, 10_000);
    assert_eq!(cards_ftr_open.annual_fee_total_minor, 9_500);
    assert_eq!(cards_ftr_all.credit_limit_total_minor, 500_000);
    assert_eq!(cards_ftr_all.open_card_balance_total_minor, 100_000);
    assert_eq!(cards_ftr_all.pending_total_minor, 10_000);
    assert_eq!(cards_ftr_all.annual_fee_total_minor, 9_500);
    // Household total counts open ($1,000) + closed owed ($300) = $1,300, excluding closed $0 card.
    assert_eq!(cards_ftr_open.household_total_minor, 130_000);
    assert_eq!(cards_ftr_all.household_total_minor, 130_000);
    assert_eq!(cards_ftr_open.visible_total_minor, 100_000);
    assert_eq!(cards_ftr_all.visible_total_minor, 130_000);

    // 2. Cash: default returns open + future-closing (2 rows); include_closed adds closed savings (3 rows)
    //    with closed_on populated while footer totals stay 100% invariant ($4,500).
    let (cash_open, cash_ftr_open, _) = book.cash_accounts_view_snapshot(f_open.clone()).unwrap();
    let (cash_all, cash_ftr_all, _) = book.cash_accounts_view_snapshot(f_all.clone()).unwrap();
    assert_eq!(cash_open.len(), 2);
    assert_eq!(cash_all.len(), 3);
    assert_eq!(book.list_cash_accounts(f_open.clone()).unwrap().len(), 2);
    assert_eq!(book.list_cash_accounts(f_all.clone()).unwrap().len(), 3);
    assert!(cash_all
        .iter()
        .any(|r| r.account.name == "Closed Savings" && r.account.closed_on == Some(closed_date)));
    assert_eq!(cash_ftr_open.visible_total_minor, 450_000);
    assert_eq!(cash_ftr_all.visible_total_minor, 450_000);
    assert_eq!(cash_ftr_open.household_total_minor, 450_000);
    assert_eq!(cash_ftr_all.household_total_minor, 450_000);

    // 3. Investments: closed brokerage excluded by default, included with closed_on when requested,
    //    never enters footer totals.
    let (inv_open, inv_ftr_open, _) = book.investments_view_snapshot(f_open.clone()).unwrap();
    let (inv_all, inv_ftr_all, _) = book.investments_view_snapshot(f_all.clone()).unwrap();
    assert_eq!(inv_open.len(), 1);
    assert_eq!(inv_all.len(), 2);
    assert_eq!(book.list_investments(f_open.clone()).unwrap().len(), 1);
    assert_eq!(book.list_investments(f_all.clone()).unwrap().len(), 2);
    assert!(inv_all
        .iter()
        .any(|r| r.account.name == "Closed Brokerage" && r.account.closed_on == Some(closed_date)));
    assert_eq!(inv_ftr_open.visible_total_minor, 2_500_000);
    assert_eq!(inv_ftr_all.visible_total_minor, 2_500_000);
    assert_eq!(inv_ftr_open.household_total_minor, 2_500_000);
    assert_eq!(inv_ftr_all.household_total_minor, 2_500_000);

    // 4. Retirement & Education: closed IRA excluded by default, included with closed_on when requested,
    //    never enters footer totals.
    let (ret_open, ret_ftr_open, _) = book
        .retirement_and_education_view_snapshot(f_open.clone())
        .unwrap();
    let (ret_all, ret_ftr_all, _) = book
        .retirement_and_education_view_snapshot(f_all.clone())
        .unwrap();
    assert_eq!(ret_open.len(), 1);
    assert_eq!(ret_all.len(), 2);
    assert_eq!(
        book.list_retirement_and_education(f_open.clone()).unwrap().len(),
        1
    );
    assert_eq!(
        book.list_retirement_and_education(f_all.clone()).unwrap().len(),
        2
    );
    assert!(ret_all
        .iter()
        .any(|r| r.account.name == "Closed IRA" && r.account.closed_on == Some(closed_date)));
    assert_eq!(ret_ftr_open.visible_total_minor, 5_000_000);
    assert_eq!(ret_ftr_all.visible_total_minor, 5_000_000);
    assert_eq!(ret_ftr_open.household_total_minor, 5_000_000);
    assert_eq!(ret_ftr_all.household_total_minor, 5_000_000);

    // 5. Loans: closed $0 auto loan excluded by default, included with closed_on when requested,
    //    never pollutes footer totals.
    let (loans_open, loans_ftr_open, _) = book.loans_view_snapshot(f_open.clone()).unwrap();
    let (loans_all, loans_ftr_all, _) = book.loans_view_snapshot(f_all.clone()).unwrap();
    assert_eq!(loans_open.len(), 1);
    assert_eq!(loans_all.len(), 2);
    assert_eq!(book.list_loans(f_open.clone()).unwrap().len(), 1);
    assert_eq!(book.list_loans(f_all.clone()).unwrap().len(), 2);
    assert!(loans_all
        .iter()
        .any(|r| r.account.name == "Closed Auto Loan" && r.account.closed_on == Some(closed_date)));
    assert_eq!(loans_ftr_open.visible_total_minor, 20_000_000);
    assert_eq!(loans_ftr_all.visible_total_minor, 20_000_000);
    assert_eq!(loans_ftr_open.household_total_minor, 20_000_000);
    assert_eq!(loans_ftr_all.household_total_minor, 20_000_000);

    // 6. Properties: closed rental excluded by default, included with closed_on when requested,
    //    while all 6 PropertyFooter fields stay 100% invariant.
    let (props_open, props_ftr_open, _) = book.properties_view_snapshot(None, false, None).unwrap();
    let (props_all, props_ftr_all, _) = book.properties_view_snapshot(None, true, None).unwrap();
    assert_eq!(props_open.len(), 1);
    assert_eq!(props_all.len(), 2);
    assert!(props_all
        .iter()
        .any(|r| r.nickname == "Sold Rental" && r.closed_on == Some(closed_date)));
    assert_eq!(props_ftr_open, props_ftr_all);
    assert_eq!(props_ftr_open.visible_value_total_minor, 50_000_000);
    assert_eq!(props_ftr_open.visible_linked_loan_total_minor, 20_000_000);
    assert_eq!(props_ftr_open.visible_equity_total_minor, 30_000_000);

    // 7. All-accounts register view: open = 6, all = 12, open-card limit/balance invariant.
    let (acc_open, acc_ftr_open, _) = book.accounts_view_snapshot(f_open).unwrap();
    let (acc_all, acc_ftr_all, _) = book.accounts_view_snapshot(f_all).unwrap();
    assert_eq!(acc_open.len(), 6);
    assert_eq!(acc_all.len(), 12);
    assert_eq!(acc_ftr_open.credit_limit_total_minor, 500_000);
    assert_eq!(acc_ftr_all.credit_limit_total_minor, 500_000);
    assert_eq!(acc_ftr_open.open_card_balance_total_minor, 100_000);
    assert_eq!(acc_ftr_all.open_card_balance_total_minor, 100_000);
    assert_eq!(acc_ftr_open.household_total_minor, acc_ftr_all.household_total_minor);
}
