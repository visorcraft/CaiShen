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
fn investment_number_and_person_order_persist_without_exposing_the_number_to_search() {
    let (dir, mut book) = open_migrated_book(Date::from_ymd(2026, 3, 15));
    let a = add_person(&mut book, "qa-verify-a", "adult");
    let z = add_person(&mut book, "qa-verify-z", "adult");
    assert_eq!(book.list_people().unwrap()[0].id, a);
    assert!(book
        .update_book_settings(UpdateBookSettings {
            person_order: Some(vec![z, z]),
            ..Default::default()
        })
        .is_err());
    book.update_book_settings(UpdateBookSettings {
        person_order: Some(vec![z, a]),
        ..Default::default()
    })
    .unwrap();
    let account = book
        .create_account(NewAccount {
            name: "qa-verify-brokerage".into(),
            kind: "brokerage".into(),
            subtype: None,
            primary_owner_id: a,
            additional_owner_ids: Vec::new(),
            currency: "USD".into(),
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
    let number = "qa-verify-secret-0078";
    let row = book
        .update_account(
            account.id,
            UpdateAccount {
                expected_version: account.version,
                account_number: Patch::Set(number.into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(row.last4.as_deref(), Some("0078"));
    assert_eq!(book.search(number).unwrap().len(), 0);
    book.close().unwrap();

    let mut reopened = Book::open(&dir.path().join("qa-verify-accounts"), "correct-horse").unwrap();
    assert_eq!(reopened.list_people().unwrap()[0].id, z);
    assert_eq!(reopened.all_account_numbers().unwrap()[&account.id], number);
    reopened
        .update_account(
            account.id,
            UpdateAccount {
                expected_version: row.version,
                account_number: Patch::Clear,
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(reopened.account_number_for(account.id).unwrap(), None);
    assert!(!reopened
        .all_account_numbers()
        .unwrap()
        .contains_key(&account.id));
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

#[test]
fn currency_changes_require_an_account_without_balance_observations() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let owner_id = add_person(&mut book, "qa-verify-currency-owner", "adult");
    book.upsert_currency("EUR", 2).unwrap();
    book.upsert_currency("JPY", 0).unwrap();
    assert_eq!(book.currency_scale(" jpy ").unwrap(), 0);
    assert!(book.currency_scale(" qa-verify-unknown ").is_err());

    let account_input = |name: &str, currency: &str| NewAccount {
        name: name.into(),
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
    };
    let currency_patch = |expected_version, code: &str| UpdateAccount {
        expected_version,
        currency: Some(code.into()),
        ..Default::default()
    };
    let empty = book
        .create_account(account_input("qa-verify-no-history", " jpy "))
        .unwrap();
    assert_eq!(empty.currency, "JPY");
    assert_eq!(empty.currency_scale, 0);
    let updated = book
        .update_account(empty.id, currency_patch(empty.version, " eur "))
        .unwrap();
    assert_eq!(updated.currency, "EUR");
    assert_eq!(
        book.update_account(empty.id, currency_patch(empty.version, "USD")).err(),
        Some(BookError::Conflict)
    );
    assert_eq!(
        book.update_account(empty.id, currency_patch(updated.version, " ZZZ ")).err(),
        Some(BookError::InvalidConstraint(ConstraintKind::ForeignKey))
    );
    assert_eq!(
        book.create_account(account_input("qa-verify-unknown-currency", " zzz ")).err(),
        Some(BookError::InvalidConstraint(ConstraintKind::ForeignKey))
    );

    for (name, amount, as_of) in [
        ("qa-verify-blank", None, today),
        ("qa-verify-zero", Some(0), today),
        ("qa-verify-past", Some(123), today.add_days(-1).unwrap()),
        ("qa-verify-future", Some(456), today.add_days(1).unwrap()),
    ] {
        let account = book.create_account(account_input(name, " usd ")).unwrap();
        assert_eq!(account.currency, "USD");
        let SaveOutcome::Applied(obs) = book
            .save_balance(SaveBalance {
                account_id: account.id,
                expected_version: account.version,
                idempotency_key: Uuid::new_v4(),
                edit: BalanceEdit::Set { amount, as_of },
            })
            .unwrap()
        else {
            panic!("expected an observation for {name}");
        };

        assert_eq!(
            book.update_account(account.id, currency_patch(obs.version, " eur ")).err(),
            Some(BookError::InvalidConstraint(ConstraintKind::Validation)),
            "{name}"
        );
        let updated = book
            .update_account(account.id, currency_patch(obs.version, "usd"))
            .unwrap();
        assert_eq!(updated.currency, "USD");
        let history = book.list_balance_observations(account.id, None).unwrap();
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].amount_minor, amount);
        assert_eq!(history[0].as_of, as_of);
        assert_eq!(history[0].currency_code, "USD");
    }
}

fn qa_account(
    book: &mut Book,
    owner: i64,
    name: &str,
    kind: &str,
    subtype: Option<&str>,
    business: Option<bool>,
    last4: Option<&str>,
) -> AccountRow {
    book.create_account(NewAccount {
        name: name.to_string(),
        kind: kind.to_string(),
        subtype: subtype.map(str::to_string),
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
        last4: last4.map(str::to_string),
        business,
    })
    .unwrap()
}

fn validation_err() -> BookError {
    BookError::InvalidConstraint(ConstraintKind::Validation)
}

fn foreign_key_err() -> BookError {
    BookError::InvalidConstraint(ConstraintKind::ForeignKey)
}

fn including_closed() -> RegisterFilter {
    RegisterFilter {
        include_closed: true,
        ..Default::default()
    }
}

#[test]
fn patch_account_extras_debug_redacts_secrets_and_json_tri_state() {
    let pan = "4111-1111-1111-4455";
    let cvv = "2468";
    let pin = "1357";
    let expiration = "08/31";
    let member = "qa-verify-member-88";
    let account_number = "5555-6666-7777-8888";
    let due = Date::from_ymd(2026, 6, 1);

    let card_input = accounts::CardExtrasInput {
        account_id: 4,
        full_number: Some(pan.to_string()),
        clear_full_number: false,
        expiration: Some(expiration.to_string()),
        clear_expiration: false,
        cvv: Some(cvv.to_string()),
        clear_cvv: false,
        pin: None,
        clear_pin: true,
        last4: Some("4455".to_string()),
        network: Some("visa".to_string()),
        product: Some("qa-verify-travel".to_string()),
        annual_fee_due_on: Some(due),
        promo_apr_ends_on: None,
        payoff_payment_amount: Some(25_000),
        payoff_cadence: Some("monthly".to_string()),
        payoff_target_date: None,
        signup_bonus_status: "in_progress".to_string(),
        signup_bonus_spend_required: Some(300_000),
        signup_bonus_spend_so_far: None,
        signup_bonus_deadline: Some(due),
        signup_bonus_reward_text: Some("qa-verify-bonus".to_string()),
        autopay_kind: Some("statement".to_string()),
        autopay_day: Some(12),
        pay_from_account_id: Some(8),
        debit_draws_from_account_id: None,
    };
    let card_dbg = format!("{card_input:?}");
    assert!(card_dbg.contains("full_number: Some(\"[REDACTED]\")"));
    assert!(card_dbg.contains("expiration: Some(\"[REDACTED]\")"));
    assert!(card_dbg.contains("cvv: Some(\"[REDACTED]\")"));
    assert!(card_dbg.contains("pin: None"));
    assert!(card_dbg.contains("network: Some(\"visa\")"));
    assert!(card_dbg.contains("signup_bonus_status: \"in_progress\""));
    assert!(!card_dbg.contains(pan));
    assert!(!card_dbg.contains(cvv));
    assert!(!card_dbg.contains(expiration));

    let cash_input = accounts::CashExtrasInput {
        account_id: 5,
        apy_bps: Some(450),
        account_number: Some(account_number.to_string()),
        clear_account_number: false,
        last4: None,
        routing_number: Some("qa-verify-route".to_string()),
        member_number: None,
        clear_member_number: false,
        min_balance_waive_fee: Some(1_000),
        monthly_fee: None,
        fee_waived_when: None,
        direct_deposit_req: None,
        overdraft_limit: None,
        promo_text: Some("qa-verify-promo".to_string()),
        promo_ends_on: None,
        atm_rebate: None,
    };
    let cash_dbg = format!("{cash_input:?}");
    assert!(cash_dbg.contains("account_number: Some(\"[REDACTED]\")"));
    assert!(cash_dbg.contains("member_number: None"));
    assert!(cash_dbg.contains("apy_bps: Some(450)"));
    assert!(!cash_dbg.contains(account_number));

    let ret_input = accounts::RetirementEducationDetailInput {
        account_id: 6,
        account_number: Some(account_number.to_string()),
        clear_account_number: false,
        last4: Some("8888".to_string()),
        custodian_person_id: Some(2),
        accepts_employer_contributions: true,
    };
    let ret_dbg = format!("{ret_input:?}");
    assert!(ret_dbg.contains("account_number: Some(\"[REDACTED]\")"));
    assert!(ret_dbg.contains("accepts_employer_contributions: true"));
    assert!(!ret_dbg.contains(account_number));

    let card_patch = accounts::PatchCardExtras {
        account_id: 4,
        full_number: Some(pan.to_string()),
        expiration: None,
        cvv: Some(cvv.to_string()),
        pin: Some(pin.to_string()),
        network: Patch::Set("visa".to_string()),
        annual_fee_due_on: Patch::Clear,
        signup_bonus_status: Patch::Set("in_progress".to_string()),
        ..Default::default()
    };
    let patch_dbg = format!("{card_patch:?}");
    assert!(patch_dbg.contains("full_number: Some(\"[REDACTED]\")"));
    assert!(patch_dbg.contains("expiration: None"));
    assert!(patch_dbg.contains("cvv: Some(\"[REDACTED]\")"));
    assert!(patch_dbg.contains("pin: Some(\"[REDACTED]\")"));
    assert!(patch_dbg.contains("network: Set(\"visa\")"));
    assert!(patch_dbg.contains("annual_fee_due_on: Clear"));
    assert!(patch_dbg.contains("product: Keep"));
    assert!(!patch_dbg.contains(pan));
    assert!(!patch_dbg.contains(cvv));
    assert!(!patch_dbg.contains(pin));

    let cash_patch = accounts::PatchCashExtras {
        account_id: 5,
        account_number: Some(account_number.to_string()),
        member_number: Some(member.to_string()),
        apy_bps: Patch::Clear,
        ..Default::default()
    };
    let cash_patch_dbg = format!("{cash_patch:?}");
    assert!(cash_patch_dbg.contains("account_number: Some(\"[REDACTED]\")"));
    assert!(cash_patch_dbg.contains("member_number: Some(\"[REDACTED]\")"));
    assert!(cash_patch_dbg.contains("apy_bps: Clear"));
    assert!(!cash_patch_dbg.contains(account_number));
    assert!(!cash_patch_dbg.contains(member));

    let ret_patch = accounts::PatchRetirementEducationDetail {
        account_id: 6,
        account_number: None,
        accepts_employer_contributions: Patch::Set(true),
        ..Default::default()
    };
    let ret_patch_dbg = format!("{ret_patch:?}");
    assert!(ret_patch_dbg.contains("account_number: None"));
    assert!(ret_patch_dbg.contains("accepts_employer_contributions: Set(true)"));

    assert!(serde_json::from_str::<accounts::PatchCardExtras>("{}").is_err());
    assert!(serde_json::from_str::<accounts::PatchCashExtras>("{}").is_err());
    assert!(serde_json::from_str::<accounts::PatchRetirementEducationDetail>("{}").is_err());

    let parsed: accounts::PatchCardExtras = serde_json::from_str(
        r#"{"account_id":9,"full_number":null,"clear_cvv":true,"network":null,"product":"qa-verify-product","annual_fee_due_on":{"year":2026,"month":6,"day":1},"payoff_payment_amount":null,"signup_bonus_status":"in_progress","autopay_day":12}"#,
    )
    .unwrap();
    assert_eq!(parsed.account_id, 9);
    assert!(parsed.full_number.is_none());
    assert!(!parsed.clear_full_number);
    assert!(parsed.clear_cvv);
    assert_eq!(parsed.network, Patch::Clear);
    assert_eq!(parsed.product, Patch::Set("qa-verify-product".to_string()));
    assert_eq!(parsed.annual_fee_due_on, Patch::Set(due));
    assert_eq!(parsed.payoff_payment_amount, Patch::Clear);
    assert_eq!(parsed.signup_bonus_status, Patch::Set("in_progress".to_string()));
    assert_eq!(parsed.autopay_day, Patch::Set(12));
    assert_eq!(parsed.payoff_cadence, Patch::Keep);
    assert_eq!(parsed.payoff_target_date, Patch::Keep);
    assert_eq!(parsed.promo_apr_ends_on, Patch::Keep);
    let again = serde_json::to_value(&parsed).unwrap();
    assert!(again.get("payoff_cadence").is_none());
    assert!(again.get("payoff_target_date").is_none());
    assert!(again["network"].is_null());
    assert!(again["payoff_payment_amount"].is_null());
    assert_eq!(again["product"].as_str(), Some("qa-verify-product"));
    assert_eq!(again["annual_fee_due_on"]["year"].as_i64(), Some(2026));
    assert_eq!(again["annual_fee_due_on"]["month"].as_i64(), Some(6));
    assert_eq!(again["annual_fee_due_on"]["day"].as_i64(), Some(1));
    assert_eq!(again["signup_bonus_status"].as_str(), Some("in_progress"));
    assert_eq!(again["autopay_day"].as_i64(), Some(12));
    assert!(again["full_number"].is_null());
    assert_eq!(again["clear_cvv"].as_bool(), Some(true));

    let cash_parsed: accounts::PatchCashExtras = serde_json::from_str(
        r#"{"account_id":5,"apy_bps":null,"routing_number":"qa-verify-route","promo_ends_on":null}"#,
    )
    .unwrap();
    assert_eq!(cash_parsed.apy_bps, Patch::Clear);
    assert_eq!(cash_parsed.routing_number, Patch::Set("qa-verify-route".to_string()));
    assert_eq!(cash_parsed.promo_ends_on, Patch::Clear);
    assert_eq!(cash_parsed.monthly_fee, Patch::Keep);
    assert_eq!(cash_parsed.atm_rebate, Patch::Keep);
    assert!(cash_parsed.account_number.is_none());
    assert!(!cash_parsed.clear_account_number);
    assert!(!cash_parsed.clear_member_number);
    let cash_again = serde_json::to_value(&cash_parsed).unwrap();
    assert!(cash_again.get("monthly_fee").is_none());
    assert!(cash_again["apy_bps"].is_null());
    assert!(cash_again["promo_ends_on"].is_null());
    assert_eq!(cash_again["routing_number"].as_str(), Some("qa-verify-route"));

    let ret_parsed: accounts::PatchRetirementEducationDetail = serde_json::from_str(
        r#"{"account_id":6,"custodian_person_id":null,"accepts_employer_contributions":false}"#,
    )
    .unwrap();
    assert_eq!(ret_parsed.custodian_person_id, Patch::Clear);
    assert_eq!(ret_parsed.accepts_employer_contributions, Patch::Set(false));
    assert_eq!(ret_parsed.last4, Patch::Keep);
    let ret_clear: accounts::PatchRetirementEducationDetail =
        serde_json::from_str(r#"{"account_id":6,"accepts_employer_contributions":null}"#).unwrap();
    assert_eq!(ret_clear.accepts_employer_contributions, Patch::Clear);
    assert_eq!(ret_clear.last4, Patch::Keep);
    let ret_again = serde_json::to_value(&ret_parsed).unwrap();
    assert!(ret_again.get("last4").is_none());
    assert!(ret_again["custodian_person_id"].is_null());
    assert_eq!(ret_again["accepts_employer_contributions"].as_bool(), Some(false));
}

#[test]
fn patch_card_extras_is_atomic_for_open_closed_and_business_accounts() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let owner = add_person(&mut book, "qa-verify-owner", "adult");
    let pay_from = qa_account(&mut book, owner, "qa-verify-pay-from", "checking", None, None, None);
    let debit_src = qa_account(&mut book, owner, "qa-verify-debit-src", "checking", None, None, None);
    let card = qa_account(
        &mut book,
        owner,
        "qa-verify-card",
        "credit_card",
        None,
        None,
        Some("0000"),
    );

    assert_eq!(
        book.patch_card_extras(accounts::PatchCardExtras {
            account_id: 9_001_001,
            ..Default::default()
        })
        .unwrap_err(),
        BookError::Other("account 9001001 not found".to_string())
    );
    assert_eq!(
        book.patch_card_extras(accounts::PatchCardExtras {
            account_id: pay_from.id,
            ..Default::default()
        })
        .unwrap_err(),
        validation_err()
    );

    let pan_a = "4111-1111-1111-4455";
    let pan_b = "4242-0000-0000-9876";
    let expiration = "08/31";
    let cvv = "2468";
    let pin = "1357";
    let fee_due = Date::from_ymd(2026, 8, 1);
    let promo_ends = Date::from_ymd(2026, 9, 1);
    let deadline = Date::from_ymd(2026, 4, 20);
    let target = Date::from_ymd(2027, 1, 15);

    let first = book
        .patch_card_extras(accounts::PatchCardExtras {
            account_id: card.id,
            full_number: Some(pan_a.to_string()),
            expiration: Some(expiration.to_string()),
            cvv: Some(cvv.to_string()),
            pin: Some(pin.to_string()),
            network: Patch::Set(" visa ".to_string()),
            product: Patch::Set("qa-verify-travel".to_string()),
            annual_fee_due_on: Patch::Set(fee_due),
            promo_apr_ends_on: Patch::Set(promo_ends),
            payoff_payment_amount: Patch::Set(25_000),
            payoff_cadence: Patch::Set(" monthly ".to_string()),
            payoff_target_date: Patch::Set(target),
            signup_bonus_status: Patch::Set("in_progress".to_string()),
            signup_bonus_spend_required: Patch::Set(300_000),
            signup_bonus_spend_so_far: Patch::Set(10_000),
            signup_bonus_deadline: Patch::Set(deadline),
            signup_bonus_reward_text: Patch::Set(" qa-verify-bonus ".to_string()),
            autopay_kind: Patch::Set("statement".to_string()),
            autopay_day: Patch::Set(12),
            pay_from_account_id: Patch::Set(pay_from.id),
            debit_draws_from_account_id: Patch::Set(debit_src.id),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(first.account.version, card.version);
    assert_eq!(first.account.last4.as_deref(), Some("4455"));
    assert_eq!(first.network.as_deref(), Some("visa"));
    assert_eq!(first.product.as_deref(), Some("qa-verify-travel"));
    assert_eq!(first.annual_fee_due_on, Some(fee_due));
    assert_eq!(first.promo_apr_ends_on, Some(promo_ends));
    assert_eq!(first.payoff_payment_amount, Some(25_000));
    assert_eq!(first.payoff_cadence.as_deref(), Some("monthly"));
    assert_eq!(first.payoff_target_date, Some(target));
    assert_eq!(first.signup_bonus_status, "in_progress");
    assert_eq!(first.signup_bonus_spend_required, Some(300_000));
    assert_eq!(first.signup_bonus_spend_so_far, Some(10_000));
    assert_eq!(first.signup_bonus_deadline, Some(deadline));
    assert_eq!(first.signup_bonus_reward_text.as_deref(), Some("qa-verify-bonus"));
    assert!(first.signup_bonus_urgent);
    assert_eq!(first.signup_bonus_days_left, Some(deadline.days_since(today)));
    assert!(first.has_full_number);
    assert!(first.has_expiration);
    assert!(first.has_cvv);
    assert!(first.has_pin);
    assert_eq!(first.autopay_kind.as_deref(), Some("statement"));
    assert_eq!(first.autopay_day, Some(12));
    assert_eq!(first.pay_from_account_id, Some(pay_from.id));
    assert_eq!(first.pay_from_account_name.as_deref(), Some("qa-verify-pay-from"));
    assert_eq!(first.debit_draws_from_account_id, Some(debit_src.id));
    assert_eq!(first.debit_draws_from_account_name.as_deref(), Some("qa-verify-debit-src"));
    let first_dbg = format!("{first:?}");
    assert!(!first_dbg.contains(pan_a));
    assert!(!first_dbg.contains(expiration));
    assert!(!first_dbg.contains(cvv));
    assert!(!first_dbg.contains(pin));
    assert_eq!(
        book.reveal_secret("card_extras", card.id, "full_number").unwrap().as_deref(),
        Some(pan_a)
    );
    assert_eq!(
        book.reveal_secret("card_extras", card.id, "expiration").unwrap().as_deref(),
        Some(expiration)
    );

    book.set_card_prior_products(
        card.id,
        vec![CardPriorProductInput {
            changed_on: today,
            prior_name: "qa-verify-old-product".to_string(),
        }],
    )
    .unwrap();
    book.set_card_authorized_users(card.id, vec![owner]).unwrap();
    book.set_card_reward_rules(
        card.id,
        vec![CardRewardRuleInput {
            category: "qa-verify-groceries".to_string(),
            rate_bps: 300,
            cap_amount: Some(50_000),
            ends_on: Some(Date::from_ymd(2026, 12, 31)),
        }],
    )
    .unwrap();

    let kept = book
        .patch_card_extras(accounts::PatchCardExtras {
            account_id: card.id,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(kept.account.version, card.version);
    assert_eq!(kept.account.last4.as_deref(), Some("4455"));
    assert_eq!(kept.network.as_deref(), Some("visa"));
    assert_eq!(kept.product.as_deref(), Some("qa-verify-travel"));
    assert_eq!(kept.signup_bonus_status, "in_progress");
    assert_eq!(kept.payoff_payment_amount, Some(25_000));
    assert_eq!(kept.payoff_cadence.as_deref(), Some("monthly"));
    assert_eq!(kept.annual_fee_due_on, Some(fee_due));
    assert_eq!(kept.autopay_kind.as_deref(), Some("statement"));
    assert_eq!(kept.autopay_day, Some(12));
    assert_eq!(kept.pay_from_account_id, Some(pay_from.id));
    assert!(kept.has_full_number && kept.has_expiration && kept.has_cvv && kept.has_pin);
    assert_eq!(kept.prior_products.len(), 1);
    assert_eq!(kept.prior_products[0].prior_name, "qa-verify-old-product");
    assert_eq!(kept.authorized_users.len(), 1);
    assert_eq!(kept.authorized_users[0].person_name, "qa-verify-owner");
    assert_eq!(kept.reward_rules.len(), 1);
    assert_eq!(kept.reward_rules[0].category, "qa-verify-groceries");
    assert_eq!(
        book.reveal_secret("card_extras", card.id, "cvv").unwrap().as_deref(),
        Some(cvv)
    );
    assert_eq!(
        book.reveal_secret("card_extras", card.id, "pin").unwrap().as_deref(),
        Some(pin)
    );

    let renamed = book
        .patch_card_extras(accounts::PatchCardExtras {
            account_id: card.id,
            product: Patch::Set("qa-verify-cashback".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(renamed.product.as_deref(), Some("qa-verify-cashback"));
    assert_eq!(renamed.network.as_deref(), Some("visa"));
    assert_eq!(renamed.signup_bonus_status, "in_progress");
    assert_eq!(renamed.account.last4.as_deref(), Some("4455"));
    assert!(renamed.signup_bonus_urgent);
    assert_eq!(renamed.prior_products.len(), 1);
    assert_eq!(
        book.reveal_secret("card_extras", card.id, "full_number").unwrap().as_deref(),
        Some(pan_a)
    );

    let whitespace = book
        .patch_card_extras(accounts::PatchCardExtras {
            account_id: card.id,
            full_number: Some("   ".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(whitespace.account.last4.as_deref(), Some("4455"));
    assert!(whitespace.has_full_number);
    assert_eq!(
        book.reveal_secret("card_extras", card.id, "full_number").unwrap().as_deref(),
        Some(pan_a)
    );

    let explicit_last4 = book
        .patch_card_extras(accounts::PatchCardExtras {
            account_id: card.id,
            full_number: Some(pan_b.to_string()),
            last4: Patch::Set("9999".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(explicit_last4.account.last4.as_deref(), Some("9999"));
    assert_eq!(explicit_last4.product.as_deref(), Some("qa-verify-cashback"));
    assert_eq!(
        book.reveal_secret("card_extras", card.id, "full_number").unwrap().as_deref(),
        Some(pan_b)
    );
    assert_eq!(
        book.reveal_secret("card_extras", card.id, "expiration").unwrap().as_deref(),
        Some(expiration)
    );

    let cleared_pan = book
        .patch_card_extras(accounts::PatchCardExtras {
            account_id: card.id,
            full_number: Some(pan_a.to_string()),
            clear_full_number: true,
            ..Default::default()
        })
        .unwrap();
    assert!(!cleared_pan.has_full_number);
    assert!(cleared_pan.has_expiration && cleared_pan.has_cvv && cleared_pan.has_pin);
    assert_eq!(cleared_pan.account.last4, None);
    assert_eq!(book.reveal_secret("card_extras", card.id, "full_number").unwrap(), None);
    assert!(!format!("{cleared_pan:?}").contains(pan_a));
    assert!(!format!("{cleared_pan:?}").contains(pan_b));

    let cleared_cvv = book
        .patch_card_extras(accounts::PatchCardExtras {
            account_id: card.id,
            clear_cvv: true,
            ..Default::default()
        })
        .unwrap();
    assert!(!cleared_cvv.has_cvv);
    assert!(cleared_cvv.has_pin);
    assert_eq!(book.reveal_secret("card_extras", card.id, "cvv").unwrap(), None);
    assert_eq!(
        book.reveal_secret("card_extras", card.id, "pin").unwrap().as_deref(),
        Some(pin)
    );

    let cleared_fields = book
        .patch_card_extras(accounts::PatchCardExtras {
            account_id: card.id,
            network: Patch::Clear,
            payoff_cadence: Patch::Set("   ".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(cleared_fields.network, None);
    assert_eq!(cleared_fields.payoff_cadence, None);
    assert_eq!(cleared_fields.product.as_deref(), Some("qa-verify-cashback"));
    assert_eq!(cleared_fields.payoff_payment_amount, Some(25_000));
    assert_eq!(cleared_fields.signup_bonus_status, "in_progress");
    assert_eq!(cleared_fields.annual_fee_due_on, Some(fee_due));
    assert_eq!(cleared_fields.autopay_day, Some(12));

    let mut reject = |req: accounts::PatchCardExtras| book.patch_card_extras(req).unwrap_err();
    assert_eq!(
        reject(accounts::PatchCardExtras {
            account_id: card.id,
            signup_bonus_status: Patch::Clear,
            ..Default::default()
        }),
        validation_err()
    );
    assert_eq!(
        reject(accounts::PatchCardExtras {
            account_id: card.id,
            signup_bonus_status: Patch::Set("none".to_string()),
            ..Default::default()
        }),
        validation_err()
    );
    assert_eq!(
        reject(accounts::PatchCardExtras {
            account_id: card.id,
            autopay_day: Patch::Set(0),
            ..Default::default()
        }),
        validation_err()
    );
    assert_eq!(
        reject(accounts::PatchCardExtras {
            account_id: card.id,
            autopay_day: Patch::Set(32),
            ..Default::default()
        }),
        validation_err()
    );
    assert_eq!(
        reject(accounts::PatchCardExtras {
            account_id: card.id,
            payoff_payment_amount: Patch::Set(-1),
            ..Default::default()
        }),
        validation_err()
    );
    assert_eq!(
        reject(accounts::PatchCardExtras {
            account_id: card.id,
            payoff_cadence: Patch::Set("daily".to_string()),
            ..Default::default()
        }),
        validation_err()
    );
    assert_eq!(
        reject(accounts::PatchCardExtras {
            account_id: card.id,
            autopay_kind: Patch::Set("weekly".to_string()),
            ..Default::default()
        }),
        validation_err()
    );
    assert_eq!(
        reject(accounts::PatchCardExtras {
            account_id: card.id,
            pay_from_account_id: Patch::Set(9_001_002),
            ..Default::default()
        }),
        foreign_key_err()
    );
    assert_eq!(
        reject(accounts::PatchCardExtras {
            account_id: card.id,
            debit_draws_from_account_id: Patch::Set(9_001_003),
            ..Default::default()
        }),
        foreign_key_err()
    );

    let persisted = book
        .list_cards(including_closed())
        .unwrap()
        .into_iter()
        .find(|row| row.account.id == card.id)
        .expect("open card");
    assert_eq!(persisted.signup_bonus_status, "in_progress");
    assert_eq!(persisted.network, None);
    assert_eq!(persisted.payoff_cadence, None);
    assert_eq!(persisted.payoff_payment_amount, Some(25_000));
    assert_eq!(persisted.product.as_deref(), Some("qa-verify-cashback"));
    assert_eq!(persisted.autopay_kind.as_deref(), Some("statement"));
    assert_eq!(persisted.autopay_day, Some(12));
    assert_eq!(persisted.pay_from_account_id, Some(pay_from.id));
    assert_eq!(persisted.account.last4, None);
    assert_eq!(persisted.account.version, card.version);
    assert!(!persisted.has_full_number);
    assert!(!persisted.has_cvv);
    assert!(persisted.has_pin);
    assert_eq!(
        book.reveal_secret("card_extras", card.id, "pin").unwrap().as_deref(),
        Some(pin)
    );

    let closed_created = qa_account(
        &mut book,
        owner,
        "qa-verify-closed-card",
        "credit_card",
        None,
        None,
        None,
    );
    book.close_account(closed_created.id, today, closed_created.version).unwrap();
    let closed = book
        .patch_card_extras(accounts::PatchCardExtras {
            account_id: closed_created.id,
            network: Patch::Set("mastercard".to_string()),
            signup_bonus_status: Patch::Set("posted".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(closed.account.closed_on, Some(today));
    assert!(!closed.account.business);
    assert_eq!(closed.network.as_deref(), Some("mastercard"));
    assert_eq!(closed.signup_bonus_status, "posted");
    assert!(book
        .list_cards(RegisterFilter::default())
        .unwrap()
        .iter()
        .all(|row| row.account.id != closed_created.id));
    assert!(book.list_cards(including_closed()).unwrap().iter().any(|row| {
        row.account.id == closed_created.id && row.network.as_deref() == Some("mastercard")
    }));

    let business = qa_account(
        &mut book,
        owner,
        "qa-verify-business-card",
        "debit_card",
        None,
        Some(true),
        Some("0000"),
    );
    let business_row = book
        .patch_card_extras(accounts::PatchCardExtras {
            account_id: business.id,
            autopay_kind: Patch::Set("none".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert!(business_row.account.business);
    assert_eq!(business_row.account.closed_on, None);
    assert_eq!(business_row.signup_bonus_status, "unknown");
    assert_ne!(business_row.signup_bonus_status, "none");
    assert_ne!(business_row.signup_bonus_status, "not_applicable");
    assert_eq!(business_row.account.last4.as_deref(), Some("0000"));
    assert_eq!(business_row.autopay_kind.as_deref(), Some("none"));
    assert!(!business_row.has_full_number);

    let derived = book
        .patch_card_extras(accounts::PatchCardExtras {
            account_id: business.id,
            full_number: Some("4000-0000-0000-1212".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(derived.account.last4.as_deref(), Some("1212"));
    assert_eq!(derived.signup_bonus_status, "unknown");
    assert_eq!(derived.autopay_kind.as_deref(), Some("none"));

    let cleared_last4 = book
        .patch_card_extras(accounts::PatchCardExtras {
            account_id: business.id,
            full_number: Some("4000-0000-0000-3434".to_string()),
            last4: Patch::Clear,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(cleared_last4.account.last4, None);
    assert!(cleared_last4.has_full_number);
    assert_eq!(
        book.reveal_secret("card_extras", business.id, "full_number").unwrap().as_deref(),
        Some("4000-0000-0000-3434")
    );
    assert!(book.list_cards(RegisterFilter::default()).unwrap().iter().any(|row| {
        row.account.id == business.id && row.account.business && row.account.last4.is_none()
    }));
}

#[test]
fn patch_cash_account_extras_preserves_omitted_fields_and_secrets() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let owner = add_person(&mut book, "qa-verify-saver", "adult");
    let card = qa_account(&mut book, owner, "qa-verify-not-cash", "credit_card", None, None, None);
    let checking = qa_account(
        &mut book,
        owner,
        "qa-verify-checking",
        "checking",
        None,
        None,
        Some("1111"),
    );
    assert_eq!(
        book.patch_cash_account_extras(accounts::PatchCashExtras {
            account_id: card.id,
            ..Default::default()
        })
        .unwrap_err(),
        validation_err()
    );
    assert_eq!(
        book.patch_cash_account_extras(accounts::PatchCashExtras {
            account_id: 9_001_004,
            ..Default::default()
        })
        .unwrap_err(),
        BookError::Other("account 9001004 not found".to_string())
    );

    let account_number = "1002003004455";
    let replacement_number = "9999000011112222";
    let member = "qa-verify-member-88";
    let promo_ends = Date::from_ymd(2026, 12, 1);
    let first = book
        .patch_cash_account_extras(accounts::PatchCashExtras {
            account_id: checking.id,
            account_number: Some(account_number.to_string()),
            member_number: Some(member.to_string()),
            apy_bps: Patch::Set(450),
            routing_number: Patch::Set(" qa-verify-route ".to_string()),
            min_balance_waive_fee: Patch::Set(15_000),
            monthly_fee: Patch::Set(500),
            fee_waived_when: Patch::Set("qa-verify-direct-deposit".to_string()),
            direct_deposit_req: Patch::Set("qa-verify-dd".to_string()),
            overdraft_limit: Patch::Set(10_000),
            promo_text: Patch::Set("qa-verify-promo".to_string()),
            promo_ends_on: Patch::Set(promo_ends),
            atm_rebate: Patch::Set("qa-verify-atm".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(first.account.version, checking.version);
    assert_eq!(first.account.last4.as_deref(), Some("4455"));
    assert_ne!(first.account.last4.as_deref(), Some("r-88"));
    assert_eq!(first.apy_bps, Some(450));
    assert_eq!(first.routing_number.as_deref(), Some("qa-verify-route"));
    assert_eq!(first.min_balance_waive_fee, Some(15_000));
    assert_eq!(first.monthly_fee, Some(500));
    assert_eq!(first.fee_waived_when.as_deref(), Some("qa-verify-direct-deposit"));
    assert_eq!(first.direct_deposit_req.as_deref(), Some("qa-verify-dd"));
    assert_eq!(first.overdraft_limit, Some(10_000));
    assert_eq!(first.promo_text.as_deref(), Some("qa-verify-promo"));
    assert_eq!(first.promo_ends_on, Some(promo_ends));
    assert_eq!(first.atm_rebate.as_deref(), Some("qa-verify-atm"));
    assert!(first.has_account_number);
    assert!(first.has_member_number);
    assert!(!format!("{first:?}").contains(account_number));
    assert!(!format!("{first:?}").contains(member));
    assert_eq!(
        book.reveal_secret("cash_account_extras", checking.id, "account_number")
            .unwrap()
            .as_deref(),
        Some(account_number)
    );
    assert_eq!(
        book.reveal_secret("cash_account_extras", checking.id, "member_number")
            .unwrap()
            .as_deref(),
        Some(member)
    );

    let kept = book
        .patch_cash_account_extras(accounts::PatchCashExtras {
            account_id: checking.id,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(kept.apy_bps, Some(450));
    assert_eq!(kept.routing_number.as_deref(), Some("qa-verify-route"));
    assert_eq!(kept.account.last4.as_deref(), Some("4455"));
    assert_eq!(kept.promo_ends_on, Some(promo_ends));
    assert!(kept.has_account_number && kept.has_member_number);

    let promo_only = book
        .patch_cash_account_extras(accounts::PatchCashExtras {
            account_id: checking.id,
            promo_text: Patch::Set("qa-verify-promo-2".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(promo_only.promo_text.as_deref(), Some("qa-verify-promo-2"));
    assert_eq!(promo_only.apy_bps, Some(450));
    assert_eq!(promo_only.monthly_fee, Some(500));
    assert_eq!(promo_only.atm_rebate.as_deref(), Some("qa-verify-atm"));
    assert_eq!(
        book.reveal_secret("cash_account_extras", checking.id, "account_number")
            .unwrap()
            .as_deref(),
        Some(account_number)
    );

    let member_only = book
        .patch_cash_account_extras(accounts::PatchCashExtras {
            account_id: checking.id,
            member_number: Some("qa-verify-member-99".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(member_only.account.last4.as_deref(), Some("4455"));
    assert_eq!(
        book.reveal_secret("cash_account_extras", checking.id, "member_number")
            .unwrap()
            .as_deref(),
        Some("qa-verify-member-99")
    );
    assert_eq!(
        book.reveal_secret("cash_account_extras", checking.id, "account_number")
            .unwrap()
            .as_deref(),
        Some(account_number)
    );

    let blank_secret = book
        .patch_cash_account_extras(accounts::PatchCashExtras {
            account_id: checking.id,
            account_number: Some("   ".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(blank_secret.account.last4.as_deref(), Some("4455"));
    assert_eq!(
        book.reveal_secret("cash_account_extras", checking.id, "account_number")
            .unwrap()
            .as_deref(),
        Some(account_number)
    );

    let explicit_last4 = book
        .patch_cash_account_extras(accounts::PatchCashExtras {
            account_id: checking.id,
            account_number: Some(replacement_number.to_string()),
            last4: Patch::Set("9999".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(explicit_last4.account.last4.as_deref(), Some("9999"));
    assert_eq!(
        book.reveal_secret("cash_account_extras", checking.id, "account_number")
            .unwrap()
            .as_deref(),
        Some(replacement_number)
    );

    let cleared_number = book
        .patch_cash_account_extras(accounts::PatchCashExtras {
            account_id: checking.id,
            account_number: Some(account_number.to_string()),
            clear_account_number: true,
            ..Default::default()
        })
        .unwrap();
    assert!(!cleared_number.has_account_number);
    assert!(cleared_number.has_member_number);
    assert_eq!(cleared_number.account.last4, None);
    assert_eq!(cleared_number.apy_bps, Some(450));
    assert_eq!(
        book.reveal_secret("cash_account_extras", checking.id, "account_number").unwrap(),
        None
    );
    assert!(!format!("{cleared_number:?}").contains(replacement_number));

    let cleared_member = book
        .patch_cash_account_extras(accounts::PatchCashExtras {
            account_id: checking.id,
            clear_member_number: true,
            ..Default::default()
        })
        .unwrap();
    assert!(!cleared_member.has_member_number);
    assert_eq!(cleared_member.account.last4, None);
    assert_eq!(
        book.reveal_secret("cash_account_extras", checking.id, "member_number").unwrap(),
        None
    );

    let cleared_fields = book
        .patch_cash_account_extras(accounts::PatchCashExtras {
            account_id: checking.id,
            apy_bps: Patch::Clear,
            routing_number: Patch::Set("  ".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(cleared_fields.apy_bps, None);
    assert_eq!(cleared_fields.routing_number, None);
    assert_eq!(cleared_fields.monthly_fee, Some(500));
    assert_eq!(cleared_fields.promo_text.as_deref(), Some("qa-verify-promo-2"));
    assert_eq!(cleared_fields.promo_ends_on, Some(promo_ends));

    assert_eq!(
        book.patch_cash_account_extras(accounts::PatchCashExtras {
            account_id: checking.id,
            monthly_fee: Patch::Set(-1),
            ..Default::default()
        })
        .unwrap_err(),
        validation_err()
    );
    assert_eq!(
        book.patch_cash_account_extras(accounts::PatchCashExtras {
            account_id: checking.id,
            overdraft_limit: Patch::Set(-5),
            ..Default::default()
        })
        .unwrap_err(),
        validation_err()
    );
    let persisted = book
        .list_cash_accounts(including_closed())
        .unwrap()
        .into_iter()
        .find(|row| row.account.id == checking.id)
        .expect("checking");
    assert_eq!(persisted.apy_bps, None);
    assert_eq!(persisted.monthly_fee, Some(500));
    assert_eq!(persisted.overdraft_limit, Some(10_000));
    assert_eq!(persisted.routing_number, None);
    assert_eq!(persisted.account.version, checking.version);

    let closed_created = qa_account(
        &mut book,
        owner,
        "qa-verify-closed-savings",
        "savings",
        None,
        None,
        None,
    );
    book.close_account(closed_created.id, today, closed_created.version).unwrap();
    let closed = book
        .patch_cash_account_extras(accounts::PatchCashExtras {
            account_id: closed_created.id,
            apy_bps: Patch::Set(125),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(closed.account.closed_on, Some(today));
    assert_eq!(closed.apy_bps, Some(125));
    assert!(book
        .list_cash_accounts(RegisterFilter::default())
        .unwrap()
        .iter()
        .all(|row| row.account.id != closed_created.id));
    assert!(book.list_cash_accounts(including_closed()).unwrap().iter().any(|row| {
        row.account.id == closed_created.id && row.apy_bps == Some(125)
    }));

    let gift = qa_account(
        &mut book,
        owner,
        "qa-verify-gift-card",
        "gift_card",
        None,
        Some(true),
        None,
    );
    let bare = book
        .patch_cash_account_extras(accounts::PatchCashExtras {
            account_id: gift.id,
            ..Default::default()
        })
        .unwrap();
    assert!(bare.account.business);
    assert_eq!(bare.apy_bps, None);
    assert_eq!(bare.routing_number, None);
    assert!(!bare.has_account_number);
    assert_eq!(bare.account.last4, None);
    let gift_apy = book
        .patch_cash_account_extras(accounts::PatchCashExtras {
            account_id: gift.id,
            apy_bps: Patch::Set(0),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(gift_apy.apy_bps, Some(0));
    assert_eq!(gift_apy.routing_number, None);
    assert_eq!(gift_apy.monthly_fee, None);
    assert!(gift_apy.account.business);
    let blank_last4 = book
        .patch_cash_account_extras(accounts::PatchCashExtras {
            account_id: gift.id,
            account_number: Some("1002003004455".to_string()),
            last4: Patch::Set("   ".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(blank_last4.account.last4, None);
    assert!(blank_last4.has_account_number);
    assert_eq!(blank_last4.apy_bps, Some(0));
    assert_eq!(
        book.reveal_secret("cash_account_extras", gift.id, "account_number")
            .unwrap()
            .as_deref(),
        Some("1002003004455")
    );
}

#[test]
fn patch_retirement_education_detail_preserves_omitted_fields() {
    let today = Date::from_ymd(2026, 3, 15);
    let (_dir, mut book) = open_migrated_book(today);
    let owner = add_person(&mut book, "qa-verify-saver", "adult");
    let custodian = add_person(&mut book, "qa-verify-custodian", "adult");
    let checking = qa_account(&mut book, owner, "qa-verify-cash", "checking", None, None, None);
    let roth = qa_account(
        &mut book,
        owner,
        "qa-verify-roth",
        "retirement",
        Some("roth_ira"),
        None,
        Some("0000"),
    );

    assert_eq!(
        book.patch_retirement_education_detail(accounts::PatchRetirementEducationDetail {
            account_id: checking.id,
            ..Default::default()
        })
        .unwrap_err(),
        validation_err()
    );
    assert_eq!(
        book.patch_retirement_education_detail(accounts::PatchRetirementEducationDetail {
            account_id: 9_001_005,
            ..Default::default()
        })
        .unwrap_err(),
        BookError::Other("account 9001005 not found".to_string())
    );

    let bare = book
        .patch_retirement_education_detail(accounts::PatchRetirementEducationDetail {
            account_id: roth.id,
            ..Default::default()
        })
        .unwrap();
    assert!(!bare.has_account_number);
    assert!(!bare.accepts_employer_contributions);
    assert_eq!(bare.custodian_person_id, None);
    assert_eq!(bare.custodian_name, None);
    assert_eq!(
        book.get_account_row(roth.id, today).unwrap().last4.as_deref(),
        Some("0000")
    );

    let account_number = "5555-6666-7777-8888";
    let replacement = "9999-0000-0000-7777";
    let first = book
        .patch_retirement_education_detail(accounts::PatchRetirementEducationDetail {
            account_id: roth.id,
            account_number: Some(account_number.to_string()),
            custodian_person_id: Patch::Set(custodian),
            accepts_employer_contributions: Patch::Set(true),
            ..Default::default()
        })
        .unwrap();
    assert!(first.has_account_number);
    assert!(first.accepts_employer_contributions);
    assert_eq!(first.custodian_person_id, Some(custodian));
    assert_eq!(first.custodian_name.as_deref(), Some("qa-verify-custodian"));
    assert_eq!(
        book.get_account_row(roth.id, today).unwrap().last4.as_deref(),
        Some("8888")
    );
    assert_eq!(
        book.reveal_secret("retirement_education_detail", roth.id, "account_number")
            .unwrap()
            .as_deref(),
        Some(account_number)
    );
    assert!(!format!("{first:?}").contains(account_number));

    let kept = book
        .patch_retirement_education_detail(accounts::PatchRetirementEducationDetail {
            account_id: roth.id,
            ..Default::default()
        })
        .unwrap();
    assert!(kept.has_account_number);
    assert!(kept.accepts_employer_contributions);
    assert_eq!(kept.custodian_person_id, Some(custodian));
    assert_eq!(
        book.get_account_row(roth.id, today).unwrap().last4.as_deref(),
        Some("8888")
    );
    assert_eq!(book.get_account_row(roth.id, today).unwrap().version, roth.version);

    let listed = book
        .list_retirement_and_education(including_closed())
        .unwrap()
        .into_iter()
        .find(|row| row.account.id == roth.id)
        .expect("roth");
    assert!(listed.accepts_employer_contributions);
    assert_eq!(listed.custodian_name.as_deref(), Some("qa-verify-custodian"));
    assert!(listed.has_account_number);

    let blank = book
        .patch_retirement_education_detail(accounts::PatchRetirementEducationDetail {
            account_id: roth.id,
            account_number: Some("   ".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert!(blank.has_account_number);
    assert_eq!(
        book.reveal_secret("retirement_education_detail", roth.id, "account_number")
            .unwrap()
            .as_deref(),
        Some(account_number)
    );
    assert_eq!(
        book.get_account_row(roth.id, today).unwrap().last4.as_deref(),
        Some("8888")
    );

    let explicit_last4 = book
        .patch_retirement_education_detail(accounts::PatchRetirementEducationDetail {
            account_id: roth.id,
            account_number: Some(replacement.to_string()),
            last4: Patch::Set("1212".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert!(explicit_last4.has_account_number);
    assert!(explicit_last4.accepts_employer_contributions);
    assert_eq!(explicit_last4.custodian_person_id, Some(custodian));
    assert_eq!(
        book.get_account_row(roth.id, today).unwrap().last4.as_deref(),
        Some("1212")
    );
    assert_eq!(
        book.reveal_secret("retirement_education_detail", roth.id, "account_number")
            .unwrap()
            .as_deref(),
        Some(replacement)
    );

    let cleared_custodian = book
        .patch_retirement_education_detail(accounts::PatchRetirementEducationDetail {
            account_id: roth.id,
            custodian_person_id: Patch::Clear,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(cleared_custodian.custodian_person_id, None);
    assert_eq!(cleared_custodian.custodian_name, None);
    assert!(cleared_custodian.accepts_employer_contributions);
    assert!(cleared_custodian.has_account_number);

    assert_eq!(
        book.patch_retirement_education_detail(accounts::PatchRetirementEducationDetail {
            account_id: roth.id,
            accepts_employer_contributions: Patch::Clear,
            ..Default::default()
        })
        .unwrap_err(),
        validation_err()
    );
    assert_eq!(
        book.patch_retirement_education_detail(accounts::PatchRetirementEducationDetail {
            account_id: roth.id,
            custodian_person_id: Patch::Set(9_001_006),
            ..Default::default()
        })
        .unwrap_err(),
        foreign_key_err()
    );
    let after_reject = book
        .patch_retirement_education_detail(accounts::PatchRetirementEducationDetail {
            account_id: roth.id,
            ..Default::default()
        })
        .unwrap();
    assert!(after_reject.accepts_employer_contributions);
    assert_eq!(after_reject.custodian_person_id, None);
    assert_eq!(
        book.reveal_secret("retirement_education_detail", roth.id, "account_number")
            .unwrap()
            .as_deref(),
        Some(replacement)
    );

    let cleared_secret = book
        .patch_retirement_education_detail(accounts::PatchRetirementEducationDetail {
            account_id: roth.id,
            clear_account_number: true,
            ..Default::default()
        })
        .unwrap();
    assert!(!cleared_secret.has_account_number);
    assert!(cleared_secret.accepts_employer_contributions);
    assert_eq!(book.get_account_row(roth.id, today).unwrap().last4, None);
    assert_eq!(
        book.reveal_secret("retirement_education_detail", roth.id, "account_number").unwrap(),
        None
    );
    assert!(!format!("{cleared_secret:?}").contains(replacement));

    let edu = qa_account(
        &mut book,
        owner,
        "qa-verify-529",
        "education",
        Some("529"),
        None,
        None,
    );
    book.close_account(edu.id, today, edu.version).unwrap();
    let closed = book
        .patch_retirement_education_detail(accounts::PatchRetirementEducationDetail {
            account_id: edu.id,
            custodian_person_id: Patch::Set(custodian),
            accepts_employer_contributions: Patch::Set(false),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(closed.custodian_person_id, Some(custodian));
    assert!(!closed.accepts_employer_contributions);
    assert_eq!(
        book.get_account_row(edu.id, today).unwrap().closed_on,
        Some(today)
    );
    assert!(book
        .list_retirement_and_education(RegisterFilter::default())
        .unwrap()
        .iter()
        .all(|row| row.account.id != edu.id));
    assert!(book
        .list_retirement_and_education(including_closed())
        .unwrap()
        .iter()
        .any(|row| row.account.id == edu.id && row.custodian_person_id == Some(custodian)));

    let business = qa_account(
        &mut book,
        owner,
        "qa-verify-business-401k",
        "retirement",
        Some("401k"),
        Some(true),
        None,
    );
    let business_row = book
        .patch_retirement_education_detail(accounts::PatchRetirementEducationDetail {
            account_id: business.id,
            account_number: Some("1111-2222-3333-4444".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert!(business_row.has_account_number);
    assert!(!business_row.accepts_employer_contributions);
    assert_eq!(
        book.get_account_row(business.id, today).unwrap().last4.as_deref(),
        Some("4444")
    );
    assert!(book.get_account_row(business.id, today).unwrap().business);
    let business_accepts = book
        .patch_retirement_education_detail(accounts::PatchRetirementEducationDetail {
            account_id: business.id,
            accepts_employer_contributions: Patch::Set(true),
            ..Default::default()
        })
        .unwrap();
    assert!(business_accepts.accepts_employer_contributions);
    assert!(business_accepts.has_account_number);
    assert_eq!(
        book.reveal_secret("retirement_education_detail", business.id, "account_number")
            .unwrap()
            .as_deref(),
        Some("1111-2222-3333-4444")
    );
}
