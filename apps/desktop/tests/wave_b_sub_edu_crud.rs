use caishen_core::{AuditLogFilter, Date, Patch, UpdateBookSettings};
use caishen_desktop::commands::{
    BalanceEditDto, CreateAccountReq, CreateBookReq, CreatePersonReq, CreatePropertyReq,
    DesktopService, PropertyFilterDto, RegisterFilterDto, RevealSecretReq, SaveBalanceReq,
    SavePropertyValueReq,
};
use caishen_desktop::commands_accounts_people::{
    MinorIntArg, UpdateAccountPatch, UpdatePersonPatch,
};
use caishen_desktop::commands_education::{
    CreateEducationCourseInput, CreateEducationFundingInput, CreateEducationProfileInput,
    UpdateEducationCoursePatch, UpdateEducationFundingPatch, UpdateEducationProfilePatch,
};
use caishen_desktop::commands_signup_bonuses::{
    CreateSignupBonusInput, CreateSignupBonusRequirementInput, UpdateSignupBonusPatch,
    UpsertSignupBonusRequirementInput,
};

fn create_test_service(today: Date) -> (tempfile::TempDir, DesktopService) {
    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("config").join("settings.json");
    let book_path = dir.path().join("qa-verify-wave-b-book");
    let svc = DesktopService::new(settings_path);
    svc.set_today_override(Some(today));
    svc.create_book(CreateBookReq {
        path: book_path.to_string_lossy().into_owned(),
        passphrase: "qa-verify-wave-b-pass".to_string(),
        confirmed: "qa-verify-wave-b-pass".to_string(),
        acknowledged_loss: true,
        time_zone: "UTC".to_string(),
    })
    .unwrap();
    (dir, svc)
}

#[test]
fn desktop_credit_card_bank_brokerage_signup_bonuses_and_account_notes() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, svc) = create_test_service(today);

    let owner = svc
        .create_person(CreatePersonReq {
            legal_name: "QA Verify Owner".to_string(),
            preferred_name: "Owner".to_string(),
            kind: "adult".to_string(),
            color: Some("#2D7FF9".to_string()),
            relationship: None,
        })
        .unwrap();

    // 1. Credit card + first-class notes + secret note + SUB (spend $4,000 in 90d -> 75,000 points).
    let card = svc
        .create_account(CreateAccountReq {
            name: "Sapphire Travel Card".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: Some("1500000".to_string()),
            annual_fee_minor: Some("9500".to_string()),
            due_day: Some(15),
            statement_close_day: Some(20),
            login_url: None,
            login_username: None,
            notes: Some("Initial card note".to_string()),
            secret_note: None,
            last4: Some("1234".to_string()),
            business: None,
        })
        .unwrap();

    // Stale expected_version MUST fail with conflict.
    assert_eq!(
        svc.update_account_notes(card.id, Some("Should conflict".to_string()), card.version + 99)
            .unwrap_err()
            .code,
        "conflict"
    );

    let card = svc
        .update_account_notes(
            card.id,
            Some("Keep open for transfer partners".to_string()),
            card.version,
        )
        .unwrap();
    assert_eq!(
        card.notes.as_deref(),
        Some("Keep open for transfer partners")
    );
    assert!(!card.has_secret_note);

    // Set and reveal account secret note via explicit reveal_secret.
    let card = svc
        .set_account_secret_note(
            card.id,
            Some("Retention offer code RET-2026".to_string()),
            card.version,
        )
        .unwrap();
    assert!(card.has_secret_note);
    let revealed = svc
        .reveal_secret(RevealSecretReq {
            entity: "account".to_string(),
            id: card.id,
            field: "secret_note".to_string(),
        })
        .unwrap();
    assert_eq!(
        revealed.value.as_deref(),
        Some("Retention offer code RET-2026")
    );

    let card_sub = svc
        .create_signup_bonus(CreateSignupBonusInput {
            account_id: card.id,
            title: "75k Points Welcome Offer".to_string(),
            status: None,
            started_on: "2026-03-15".to_string(),
            window_days: Some(90),
            deadline_on: None,
            reward_kind: "points".to_string(),
            reward_cash_minor: None,
            reward_currency: None,
            reward_points: Some(MinorIntArg::from("75000")),
            reward_unit: Some("UR points".to_string()),
            reward_text: None,
            received_on: None,
            notes: Some("Applied via referral link".to_string()),
            requirements: vec![CreateSignupBonusRequirementInput {
                kind: "spend".to_string(),
                label: Some("Spend $4,000".to_string()),
                target_amount_minor: Some(MinorIntArg::from("400000")),
                current_amount_minor: Some(MinorIntArg::from_i64(100000)),
                currency_code: Some("USD".to_string()),
                window_days: Some(90),
                ..Default::default()
            }],
        })
        .unwrap();
    assert_eq!(card_sub.status, "active");
    assert_eq!(card_sub.effective_deadline_on.as_deref(), Some("2026-06-13"));
    assert_eq!(card_sub.reward_points.as_deref(), Some("75000"));
    assert_eq!(card_sub.requirements.len(), 1);
    assert_eq!(card_sub.requirements[0].progress_bps, 2500);
    assert!(!card_sub.all_requirements_met);

    // 2. Bank checking account with multi-requirement SUB:
    //    20 debit card transactions in 60d AND $5,000 direct deposit in 90d -> $500 cash.
    let checking = svc
        .create_account(CreateAccountReq {
            name: "Premier Checking".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: Some("cash".to_string()),
            credit_limit_minor: None,
            annual_fee_minor: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: Some("9876".to_string()),
            business: None,
        })
        .unwrap();

    let bank_sub = svc
        .create_signup_bonus(CreateSignupBonusInput {
            account_id: checking.id,
            title: "$500 Checking Bonus".to_string(),
            status: Some("active".to_string()),
            started_on: "2026-03-01".to_string(),
            window_days: Some(90),
            deadline_on: None,
            reward_kind: "cash".to_string(),
            reward_cash_minor: Some(MinorIntArg::from("50000")),
            reward_currency: Some("USD".to_string()),
            reward_points: None,
            reward_unit: None,
            reward_text: None,
            received_on: None,
            notes: Some("Must complete both requirements".to_string()),
            requirements: vec![
                CreateSignupBonusRequirementInput {
                    sort_order: Some(0),
                    kind: "debit_transactions".to_string(),
                    label: Some("20 debit card purchases".to_string()),
                    target_count: Some(20),
                    current_count: Some(5),
                    unit_label: Some("transactions".to_string()),
                    window_days: Some(60),
                    ..Default::default()
                },
                CreateSignupBonusRequirementInput {
                    sort_order: Some(1),
                    kind: "direct_deposit".to_string(),
                    label: Some("$5,000 qualifying direct deposit".to_string()),
                    target_amount_minor: Some(MinorIntArg::from("500000")),
                    current_amount_minor: Some(MinorIntArg::from("250000")),
                    currency_code: Some("USD".to_string()),
                    window_days: Some(90),
                    ..Default::default()
                },
            ],
        })
        .unwrap();
    assert_eq!(bank_sub.requirements.len(), 2);
    assert_eq!(bank_sub.requirements[0].effective_deadline_on.as_deref(), Some("2026-04-30"));
    assert_eq!(bank_sub.requirements[1].effective_deadline_on.as_deref(), Some("2026-05-30"));
    assert_eq!(bank_sub.earliest_open_deadline.as_deref(), Some("2026-04-30"));
    assert!(!bank_sub.all_requirements_met);

    // Complete first requirement (20/20 debit transactions); second still at 50%.
    let bank_sub = svc
        .update_signup_bonus_requirement_progress(
            bank_sub.requirements[0].id,
            None,
            Some(20),
            None,
        )
        .unwrap();
    assert!(bank_sub.requirements[0].satisfied);
    assert!(!bank_sub.requirements[1].satisfied);
    assert!(!bank_sub.all_requirements_met);
    assert_eq!(bank_sub.earliest_open_deadline.as_deref(), Some("2026-05-30"));

    // Complete second requirement ($5,000 direct deposit); all_requirements_met becomes true!
    let bank_sub = svc
        .update_signup_bonus_requirement_progress(
            bank_sub.requirements[1].id,
            Some(MinorIntArg::from("500000")),
            None,
            None,
        )
        .unwrap();
    assert!(bank_sub.all_requirements_met);

    // Mark bonus posted with received_on date via RFC 7396 patch.
    let bank_sub = svc
        .update_signup_bonus(
            bank_sub.id,
            UpdateSignupBonusPatch {
                expected_version: Some(bank_sub.version),
                status: Some("posted".to_string()),
                received_on: Patch::Set("2026-04-01".to_string()),
                notes: Patch::Keep,
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(bank_sub.status, "posted");
    assert_eq!(bank_sub.received_on.as_deref(), Some("2026-04-01"));
    assert_eq!(
        bank_sub.notes.as_deref(),
        Some("Must complete both requirements")
    );

    // 3. Brokerage account SUB + add/remove requirement + agenda visibility.
    let brokerage = svc
        .create_account(CreateAccountReq {
            name: "Apex Brokerage".to_string(),
            kind: "brokerage".to_string(),
            subtype: None,
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: Some("invested".to_string()),
            credit_limit_minor: None,
            annual_fee_minor: None,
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

    let brok_sub = svc
        .create_signup_bonus(CreateSignupBonusInput {
            account_id: brokerage.id,
            title: "$500 Brokerage Transfer Bonus".to_string(),
            status: Some("active".to_string()),
            started_on: "2026-03-20".to_string(),
            window_days: Some(60),
            deadline_on: None,
            reward_kind: "cash".to_string(),
            reward_cash_minor: Some(MinorIntArg::from_i64(50000)),
            reward_currency: Some("USD".to_string()),
            reward_points: None,
            reward_unit: None,
            reward_text: None,
            received_on: None,
            notes: None,
            requirements: vec![CreateSignupBonusRequirementInput {
                kind: "deposit_amount".to_string(),
                label: Some("Deposit $50,000 new assets".to_string()),
                target_amount_minor: Some(MinorIntArg::from("5000000")),
                current_amount_minor: Some(MinorIntArg::from("5000000")),
                currency_code: Some("USD".to_string()),
                ..Default::default()
            }],
        })
        .unwrap();

    let brok_sub = svc
        .upsert_signup_bonus_requirement(
            brok_sub.id,
            UpsertSignupBonusRequirementInput {
                id: None,
                sort_order: Some(1),
                kind: "hold_balance".to_string(),
                label: Some("Maintain balance for 90 days".to_string()),
                target_count: Some(90),
                current_count: Some(12),
                unit_label: Some("days".to_string()),
                deadline_on: Some("2026-06-18".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(brok_sub.requirements.len(), 2);
    assert_eq!(svc.get_signup_bonus(brok_sub.id).unwrap().id, brok_sub.id);

    // Filter list_signup_bonuses by account & status.
    let active_bonuses = svc
        .list_signup_bonuses(None, Some("active".to_string()))
        .unwrap();
    assert_eq!(active_bonuses.len(), 2);
    let posted_bonuses = svc
        .list_signup_bonuses(Some(checking.id), Some("posted".to_string()))
        .unwrap();
    assert_eq!(posted_bonuses.len(), 1);

    // Agenda surfaces active signup bonus deadlines within the reminder window (2026-06-13 is 12d after 2026-06-01).
    let agenda = svc.get_agenda(Some("2026-06-01".to_string()), None).unwrap();
    assert!(agenda
        .items
        .iter()
        .any(|i| i.kind == "signup_bonus_deadline"));

    // Delete second requirement & bonus cleanly.
    let extra_req_id = brok_sub.requirements[1].id;
    let after_del_req = svc.delete_signup_bonus_requirement(extra_req_id).unwrap();
    assert_eq!(after_del_req.requirements.len(), 1);
    svc.delete_signup_bonus(brok_sub.id).unwrap();
    assert_eq!(
        svc.list_signup_bonuses(Some(brokerage.id), None)
            .unwrap()
            .len(),
        0
    );
}

#[test]
fn desktop_education_profiles_courses_funding_and_secret_portal_password() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, svc) = create_test_service(today);

    let student = svc
        .create_person(CreatePersonReq {
            legal_name: "QA Verify Student".to_string(),
            preferred_name: "Student".to_string(),
            kind: "minor".to_string(),
            color: Some("#10B981".to_string()),
            relationship: Some("child".to_string()),
        })
        .unwrap();

    let plan_529 = svc
        .create_account(CreateAccountReq {
            name: "State 529 Plan".to_string(),
            kind: "education".to_string(),
            subtype: Some("529".to_string()),
            primary_owner_id: student.id,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit_minor: None,
            annual_fee_minor: None,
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

    // 1. Academic profile with encrypted portal_password (redacted in list/overview, revealed explicitly).
    let profile = svc
        .create_education_profile(CreateEducationProfileInput {
            person_id: student.id,
            school_name: "Northside Academy".to_string(),
            student_id: Some("STU-2026-01".to_string()),
            current_grade: Some("11th Grade".to_string()),
            portal_url: Some("https://portal.school.invalid".to_string()),
            portal_username: Some("student.login".to_string()),
            portal_password: Some("portal-super-secret-42".to_string()),
            grade_schedule_notes: Some("Fall/Spring semester calendar".to_string()),
            notes: Some("Honors track".to_string()),
        })
        .unwrap();
    assert!(profile.has_portal_password);
    assert_eq!(profile.school_name, "Northside Academy");

    let serialized_list = serde_json::to_string(
        &svc.list_education_profiles(Some(student.id)).unwrap(),
    )
    .unwrap();
    assert!(!serialized_list.contains("portal-super-secret-42"));

    let revealed = svc
        .reveal_secret(RevealSecretReq {
            entity: "education_profile".to_string(),
            id: profile.id,
            field: "portal_password".to_string(),
        })
        .unwrap();
    assert_eq!(revealed.value.as_deref(), Some("portal-super-secret-42"));

    let mut profile_patch = UpdateEducationProfilePatch::default();
    profile_patch.expected_version = Some(profile.version);
    profile_patch.current_grade = Patch::Set("12th Grade".to_string());
    profile_patch.portal_password = Patch::Keep;
    let profile = svc
        .update_education_profile(profile.id, profile_patch)
        .unwrap();
    assert_eq!(profile.current_grade.as_deref(), Some("12th Grade"));
    assert!(profile.has_portal_password);

    // 2. Courses (completed + in_progress + planned) + status transition.
    let c1 = svc
        .create_education_course(CreateEducationCourseInput {
            person_id: student.id,
            profile_id: Some(profile.id),
            grade_or_term: Some("Fall 2025".to_string()),
            subject: Some("Math".to_string()),
            course_name: "AP Calculus AB".to_string(),
            status: Some("completed".to_string()),
            estimated_completion_on: None,
            completed_on: Some("2025-12-18".to_string()),
            credits_bps: Some(10000),
            grade_mark: Some("A".to_string()),
            notes: None,
        })
        .unwrap();
    let c2 = svc
        .create_education_course(CreateEducationCourseInput {
            person_id: student.id,
            profile_id: Some(profile.id),
            grade_or_term: Some("Spring 2026".to_string()),
            subject: Some("Science".to_string()),
            course_name: "AP Physics 1".to_string(),
            status: Some("in_progress".to_string()),
            estimated_completion_on: Some("2026-05-22".to_string()),
            completed_on: None,
            credits_bps: Some(10000),
            grade_mark: None,
            notes: None,
        })
        .unwrap();
    let c2 = svc
        .update_education_course(
            c2.id,
            UpdateEducationCoursePatch {
                expected_version: Some(c2.version),
                grade_mark: Patch::Set("A-".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(c2.grade_mark.as_deref(), Some("A-"));
    assert_eq!(
        svc.list_education_courses(Some(student.id), Some(profile.id), Some("completed".to_string()))
            .unwrap()
            .len(),
        1
    );

    // 3. Funding records (tuition $10,000, scholarship $3,000, 529 withdrawal $4,500, out_of_pocket $2,500).
    let f_tuition = svc
        .create_education_funding(CreateEducationFundingInput {
            person_id: student.id,
            recorded_on: "2026-01-10".to_string(),
            academic_term: Some("Spring 2026".to_string()),
            kind: "tuition".to_string(),
            title: "Spring Tuition Bill".to_string(),
            source_or_institution: Some("Northside Academy".to_string()),
            from_account_id: None,
            amount_minor: MinorIntArg::from("1000000"),
            currency_code: "USD".to_string(),
            confirmation_number: None,
            notes: None,
        })
        .unwrap();
    let f_schol = svc
        .create_education_funding(CreateEducationFundingInput {
            person_id: student.id,
            recorded_on: "2026-01-12".to_string(),
            academic_term: Some("Spring 2026".to_string()),
            kind: "scholarship".to_string(),
            title: "Merit Scholarship".to_string(),
            source_or_institution: Some("STEM Foundation".to_string()),
            from_account_id: None,
            amount_minor: MinorIntArg::from("300000"),
            currency_code: "USD".to_string(),
            confirmation_number: Some("SCH-9901".to_string()),
            notes: None,
        })
        .unwrap();
    let f_529 = svc
        .create_education_funding(CreateEducationFundingInput {
            person_id: student.id,
            recorded_on: "2026-01-15".to_string(),
            academic_term: Some("Spring 2026".to_string()),
            kind: "withdrawal_529".to_string(),
            title: "529 Spring Distribution".to_string(),
            source_or_institution: Some("State 529".to_string()),
            from_account_id: Some(plan_529.id),
            amount_minor: MinorIntArg::from("450000"),
            currency_code: "USD".to_string(),
            confirmation_number: None,
            notes: None,
        })
        .unwrap();
    assert_eq!(f_529.from_account_name.as_deref(), Some("State 529 Plan"));

    let f_schol = svc
        .update_education_funding(
            f_schol.id,
            UpdateEducationFundingPatch {
                expected_version: Some(f_schol.version),
                notes: Patch::Set("Renewable annually".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(f_schol.notes.as_deref(), Some("Renewable annually"));
    assert_eq!(
        svc.list_education_funding(Some(student.id), Some("scholarship".to_string()))
            .unwrap()
            .len(),
        1
    );

    // Overview rolls up courses and funding accurately in MinorUnitsString.
    let overview = svc.get_education_overview(Some(student.id)).unwrap();
    assert_eq!(overview.profiles.len(), 1);
    assert_eq!(overview.courses.len(), 2);
    assert_eq!(overview.funding.len(), 3);
    assert_eq!(overview.total_courses_completed, 1);
    assert_eq!(overview.total_courses_in_progress, 1);
    assert_eq!(overview.total_completed_credits_bps, 10000);
    assert_eq!(overview.total_funding_by_currency.len(), 1);
    let usd = &overview.total_funding_by_currency[0];
    assert_eq!(usd.tuition_minor, "1000000");
    assert_eq!(usd.scholarship_minor, "300000");
    assert_eq!(usd.withdrawal_529_minor, "450000");
    assert_eq!(usd.total_funding_minor, "750000");
    assert_eq!(usd.net_out_of_pocket_gap_minor, "250000");

    // Clean deletes.
    svc.delete_education_funding(f_tuition.id).unwrap();
    svc.delete_education_funding(f_schol.id).unwrap();
    svc.delete_education_funding(f_529.id).unwrap();
    svc.delete_education_course(c1.id).unwrap();
    svc.delete_education_course(c2.id).unwrap();
    svc.delete_education_profile(profile.id).unwrap();
    assert!(svc.list_education_profiles(Some(student.id)).unwrap().is_empty());
}

#[test]
fn desktop_people_account_lifecycle_book_settings_audit_and_health() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, svc) = create_test_service(today);

    // 1. People CRUD + secret dob/tax_id redaction & reveal + archive/unarchive + PersonInUse check.
    let p = svc
        .create_person(CreatePersonReq {
            legal_name: "QA Verify Person".to_string(),
            preferred_name: "Person".to_string(),
            kind: "adult".to_string(),
            color: Some("#2D7FF9".to_string()),
            relationship: None,
        })
        .unwrap();

    let mut person_patch = UpdatePersonPatch::default();
    person_patch.preferred_name = Some("Updated Person".to_string());
    person_patch.dob = Patch::Set("1990-05-15".to_string());
    person_patch.tax_id = Patch::Set("123-45-6789".to_string());
    person_patch.tax_id_kind = Patch::Set("ssn".to_string());
    person_patch.email = Patch::Set("person@example.invalid".to_string());
    let detail = svc.update_person(p.id, person_patch).unwrap();
    assert_eq!(detail.preferred_name, "Updated Person");
    assert!(detail.has_dob);
    assert!(detail.has_tax_id);
    assert_eq!(detail.email.as_deref(), Some("person@example.invalid"));
    let fetched = svc.get_person(p.id).unwrap();
    assert_eq!(fetched.id, p.id);
    assert!(fetched.has_tax_id);

    let dob_rev = svc
        .reveal_secret(RevealSecretReq {
            entity: "person".to_string(),
            id: p.id,
            field: "dob".to_string(),
        })
        .unwrap();
    assert_eq!(dob_rev.value.as_deref(), Some("1990-05-15"));

    let archived = svc.archive_person(p.id).unwrap();
    assert!(archived.archived);
    let unarchived = svc.unarchive_person(p.id).unwrap();
    assert!(!unarchived.archived);

    // 2. Account update / close / reopen / delete lifecycle.
    let acc = svc
        .create_account(CreateAccountReq {
            name: "Main Checking".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: p.id,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: Some("cash".to_string()),
            credit_limit_minor: None,
            annual_fee_minor: None,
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

    // Person cannot be deleted while referenced by an account.
    assert_eq!(svc.delete_person(p.id).unwrap_err().code, "person_in_use");

    let acc = svc
        .update_account(
            acc.id,
            UpdateAccountPatch {
                expected_version: acc.version,
                name: Some("Renamed Checking".to_string()),
                opened_on: Patch::Set("2024-01-01".to_string()),
                notes: Patch::Set("Updated via patch".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(acc.name, "Renamed Checking");
    assert_eq!(acc.opened_on.as_deref(), Some("2024-01-01"));
    assert_eq!(acc.notes.as_deref(), Some("Updated via patch"));

    let acc = svc
        .close_account(acc.id, "2026-04-01".to_string(), acc.version)
        .unwrap();
    assert_eq!(acc.closed_on.as_deref(), Some("2026-04-01"));

    let acc = svc.reopen_account(acc.id, acc.version).unwrap();
    assert_eq!(acc.closed_on, None);

    svc.delete_account(acc.id, acc.version).unwrap();
    // Once account is deleted, person can be deleted cleanly.
    svc.delete_person(p.id).unwrap();
    assert!(svc.list_people().unwrap().is_empty());

    // 3. Book settings, audit log, health check, and updated McpInfoDto.
    let settings = svc
        .update_book_settings(UpdateBookSettings {
            time_zone: Some("America/Chicago".to_string()),
            fresh_days: Some(14),
            aging_days: Some(45),
            idle_minutes: Some(15),
            include_entities: Some(false),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(settings.time_zone, "America/Chicago");
    assert_eq!(settings.fresh_days, 14);
    assert_eq!(settings.aging_days, 45);
    assert_eq!(settings.idle_minutes, 15);
    assert!(!settings.include_entities);

    let status = svc.book_status().unwrap();
    assert_eq!(status.time_zone.as_deref(), Some("America/Chicago"));
    assert_eq!(status.idle_minutes, 15);

    let audit = svc.list_audit_log(Some(AuditLogFilter::default())).unwrap();
    assert!(audit.is_empty());

    let health = svc.book_health_check().unwrap();
    assert!(health.healthy);
    assert!(health.internal_tables_ok);
    assert_eq!(health.schema_version, caishen_core::SCHEMA_VERSION);

    let mcp_info = svc.get_mcp_info();
    assert_eq!(mcp_info.tool_count, 38);
    assert_eq!(mcp_info.resource_count, 12);
    assert_eq!(mcp_info.resource_template_count, 12);
    assert_eq!(mcp_info.prompt_count, 12);
    assert_eq!(mcp_info.default_scopes, vec!["ledger:read", "ledger:write"]);
    assert_eq!(
        mcp_info.opt_in_scopes,
        vec!["ledger:secrets", "ledger:delete", "ledger:admin"]
    );
    assert_eq!(
        mcp_info.oauth_discovery_path,
        "/.well-known/oauth-protected-resource"
    );
}

#[test]
fn desktop_include_closed_filtering_and_footer_invariants_across_all_registers() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, svc) = create_test_service(today);

    let owner = svc
        .create_person(CreatePersonReq {
            legal_name: "QA Verify Status Owner".to_string(),
            preferred_name: "Owner".to_string(),
            kind: "adult".to_string(),
            color: Some("#2D7FF9".to_string()),
            relationship: None,
        })
        .unwrap();

    let mk_acc = |name: &str,
                  kind: &str,
                  subtype: Option<&str>,
                  credit_limit_minor: Option<&str>,
                  annual_fee_minor: Option<&str>,
                  bal_minor: &str,
                  close_on: Option<&str>| {
        let acc = svc
            .create_account(CreateAccountReq {
                name: name.to_string(),
                kind: kind.to_string(),
                subtype: subtype.map(str::to_string),
                primary_owner_id: owner.id,
                additional_owner_ids: vec![],
                currency: "USD".to_string(),
                bucket: None,
                credit_limit_minor: credit_limit_minor.map(str::to_string),
                annual_fee_minor: annual_fee_minor.map(str::to_string),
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
        let saved = svc
            .save_balance(SaveBalanceReq {
                account_id: acc.id,
                expected_version: acc.version,
                idempotency_key: uuid::Uuid::new_v4().to_string(),
                edit: BalanceEditDto::Set {
                    amount_minor: Some(bal_minor.to_string()),
                    as_of: "2026-06-01".to_string(),
                },
            })
            .unwrap();
        if let Some(d) = close_on {
            svc.close_account(acc.id, d.to_string(), saved.row.version)
                .unwrap();
        }
        acc.id
    };

    mk_acc("Open Card", "credit_card", None, Some("500000"), Some("9500"), "100000", None);
    mk_acc(
        "Closed Card",
        "credit_card",
        None,
        Some("1500000"),
        Some("45000"),
        "0",
        Some("2026-06-15"),
    );
    mk_acc("Open Cash", "checking", None, None, None, "250000", None);
    mk_acc("Closed Cash", "savings", None, None, None, "800000", Some("2026-06-15"));
    mk_acc("Open Inv", "brokerage", None, None, None, "1000000", None);
    mk_acc("Closed Inv", "brokerage", None, None, None, "900000", Some("2026-06-15"));
    mk_acc("Open 401k", "retirement", Some("401k"), None, None, "3000000", None);
    mk_acc("Closed IRA", "retirement", Some("roth_ira"), None, None, "750000", Some("2026-06-15"));
    mk_acc("Open Loan", "loan", Some("mortgage"), None, None, "15000000", None);
    mk_acc("Closed Loan", "loan", Some("auto"), None, None, "0", Some("2026-06-15"));

    let open_prop = svc
        .create_property(CreatePropertyReq {
            nickname: "Open Residence".to_string(),
            kind: "primary_residence".to_string(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
            acquired_on: Some("2021-01-01".to_string()),
            closed_on: None,
            value_basis: None,
            hoa_amount_minor: None,
            hoa_cadence: None,
            property_tax_amount_minor: None,
            property_tax_cadence: None,
            linked_loan_id: None,
            linked_policy_id: None,
            bucket: None,
            counts_toward_net_worth: Some(true),
            business: Some(false),
            notes: None,
        })
        .unwrap();
    svc.save_property_value(SavePropertyValueReq {
        property_id: open_prop.id,
        expected_version: open_prop.version,
        amount_minor: Some("40000000".to_string()),
        as_of: "2026-06-01".to_string(),
    })
    .unwrap();
    let closed_prop = svc
        .create_property(CreatePropertyReq {
            nickname: "Closed Condo".to_string(),
            kind: "rental".to_string(),
            street: None,
            locality: None,
            region: None,
            postal_code: None,
            country: None,
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
            acquired_on: Some("2018-01-01".to_string()),
            closed_on: Some("2026-05-01".to_string()),
            value_basis: None,
            hoa_amount_minor: None,
            hoa_cadence: None,
            property_tax_amount_minor: None,
            property_tax_cadence: None,
            linked_loan_id: None,
            linked_policy_id: None,
            bucket: None,
            counts_toward_net_worth: Some(true),
            business: Some(false),
            notes: None,
        })
        .unwrap();
    svc.save_property_value(SavePropertyValueReq {
        property_id: closed_prop.id,
        expected_version: closed_prop.version,
        amount_minor: Some("25000000".to_string()),
        as_of: "2026-04-01".to_string(),
    })
    .unwrap();

    let f_closed_false = Some(RegisterFilterDto {
        include_closed: Some(false),
        ..Default::default()
    });
    let f_closed_true = Some(RegisterFilterDto {
        include_closed: Some(true),
        ..Default::default()
    });

    // Cards
    let cards_def = svc.list_cards(None).unwrap();
    let cards_open = svc.list_cards(f_closed_false.clone()).unwrap();
    let cards_all = svc.list_cards(f_closed_true.clone()).unwrap();
    assert_eq!(cards_def.rows.len(), 1);
    assert_eq!(cards_open.rows.len(), 1);
    assert_eq!(cards_all.rows.len(), 2);
    assert!(cards_all
        .rows
        .iter()
        .any(|r| r.account.name == "Closed Card" && r.account.closed_on.as_deref() == Some("2026-06-15")));
    assert_eq!(cards_def.footer.credit_limit_total_minor, "500000");
    assert_eq!(cards_all.footer.credit_limit_total_minor, "500000");
    assert_eq!(cards_def.footer.open_card_balance_total_minor, "100000");
    assert_eq!(cards_all.footer.open_card_balance_total_minor, "100000");
    assert_eq!(cards_def.footer.annual_fee_total_minor, "9500");
    assert_eq!(cards_all.footer.annual_fee_total_minor, "9500");

    // Cash
    let cash_def = svc.list_cash_accounts(None).unwrap();
    let cash_all = svc.list_cash_accounts(f_closed_true.clone()).unwrap();
    assert_eq!(cash_def.rows.len(), 1);
    assert_eq!(cash_all.rows.len(), 2);
    assert_eq!(cash_def.footer.visible_total_minor, "250000");
    assert_eq!(cash_all.footer.visible_total_minor, "250000");

    // Investments
    let inv_def = svc.list_investments(None).unwrap();
    let inv_all = svc.list_investments(f_closed_true.clone()).unwrap();
    assert_eq!(inv_def.rows.len(), 1);
    assert_eq!(inv_all.rows.len(), 2);
    assert_eq!(inv_def.footer.visible_total_minor, "1000000");
    assert_eq!(inv_all.footer.visible_total_minor, "1000000");

    // Retirement & Education
    let ret_def = svc.list_retirement_and_education(None).unwrap();
    let ret_all = svc.list_retirement_and_education(f_closed_true.clone()).unwrap();
    assert_eq!(ret_def.rows.len(), 1);
    assert_eq!(ret_all.rows.len(), 2);
    assert_eq!(ret_def.footer.visible_total_minor, "3000000");
    assert_eq!(ret_all.footer.visible_total_minor, "3000000");

    // Loans
    let loans_def = svc.list_loans(None).unwrap();
    let loans_all = svc.list_loans(f_closed_true.clone()).unwrap();
    assert_eq!(loans_def.rows.len(), 1);
    assert_eq!(loans_all.rows.len(), 2);
    assert_eq!(loans_def.footer.visible_total_minor, "15000000");
    assert_eq!(loans_all.footer.visible_total_minor, "15000000");

    // Properties
    let props_def = svc.list_properties(None).unwrap();
    let props_all = svc
        .list_properties(Some(PropertyFilterDto {
            include_closed: Some(true),
            ..Default::default()
        }))
        .unwrap();
    assert_eq!(props_def.rows.len(), 1);
    assert_eq!(props_all.rows.len(), 2);
    assert!(props_all
        .rows
        .iter()
        .any(|r| r.nickname == "Closed Condo" && r.closed_on.as_deref() == Some("2026-05-01")));
    assert_eq!(props_def.footer.visible_value_total_minor, "40000000");
    assert_eq!(props_all.footer.visible_value_total_minor, "40000000");

    // Register (all accounts)
    let acc_def = svc.list_accounts(None).unwrap();
    let acc_all = svc.list_accounts(f_closed_true).unwrap();
    assert_eq!(acc_def.rows.len(), 5);
    assert_eq!(acc_all.rows.len(), 10);
    assert_eq!(acc_def.footer.visible_total_minor, acc_all.footer.visible_total_minor);
    assert_eq!(acc_def.footer.credit_limit_total_minor, "500000");
    assert_eq!(acc_all.footer.credit_limit_total_minor, "500000");
}
