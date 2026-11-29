use std::path::Path;

use caishen_core::*;

fn open_book(dir: &Path, passphrase: &str, today: Date) -> Book {
    let mut book = Book::create(
        dir,
        &book_schema(),
        passphrase,
        passphrase,
        true,
        "UTC",
    )
    .expect("create book");
    book.migrate().expect("migrate book");
    book.set_today_override(Some(today));
    book
}

fn add_person(book: &mut Book, name: &str, kind: &str) -> PersonRecord {
    book.create_person(NewPerson {
        legal_name: format!("{name}-legal"),
        preferred_name: name.to_string(),
        kind: kind.to_string(),
        color: Some("#2563eb".to_string()),
        relationship: None,
    })
    .expect("create person")
}

fn add_account(
    book: &mut Book,
    owner_id: i64,
    name: &str,
    kind: &str,
    subtype: Option<&str>,
) -> AccountRow {
    book.create_account(NewAccount {
        name: name.to_string(),
        kind: kind.to_string(),
        subtype: subtype.map(ToOwned::to_owned),
        primary_owner_id: owner_id,
        additional_owner_ids: vec![],
        currency: "USD".to_string(),
        bucket: None,
        credit_limit: if kind == "credit_card" {
            Some(1_500_000)
        } else {
            None
        },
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
    .expect("create account")
}

#[test]
fn credit_card_spend_sub_auto_deadline_progress_completion_and_agenda() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-verify-cc-sub");
    let start = Date::from_ymd(2026, 4, 1);
    let mut book = open_book(&dir, "qa-verify-pass-1234", start);

    let owner = add_person(&mut book, "qa-verify-cardholder", "adult");
    let card = add_account(&mut book, owner.id, "qa-verify-travel-card", "credit_card", None);

    // Create $4,000 in 90 days -> 75,000 points SUB (deadline_on auto-computed as 2026-06-30).
    let bonus = book
        .create_signup_bonus(NewSignupBonus {
            account_id: card.id,
            title: "qa-verify-travel-sub-75k".to_string(),
            status: None,
            started_on: start,
            window_days: Some(90),
            deadline_on: None,
            reward_kind: "points".to_string(),
            reward_cash_minor: None,
            reward_currency: None,
            reward_points: Some(75_000),
            reward_unit: Some("UR Points".to_string()),
            reward_text: Some("75,000 UR Points".to_string()),
            received_on: None,
            notes: Some("qa-verify-cc-sub-note".to_string()),
            requirements: vec![NewSignupBonusRequirement {
                sort_order: None,
                kind: "spend".to_string(),
                label: Some("Spend $4,000".to_string()),
                target_amount_minor: Some(400_000),
                current_amount_minor: Some(0),
                currency_code: Some("USD".to_string()),
                target_count: None,
                current_count: None,
                unit_label: None,
                window_days: None,
                deadline_on: None,
                completed: None,
                notes: Some("Exclude annual fee".to_string()),
            }],
        })
        .unwrap();

    assert_eq!(bonus.status, "active");
    assert_eq!(bonus.deadline_on, Some(Date::from_ymd(2026, 6, 30)));
    assert_eq!(bonus.effective_deadline_on, Some(Date::from_ymd(2026, 6, 30)));
    assert_eq!(bonus.earliest_open_deadline, Some(Date::from_ymd(2026, 6, 30)));
    assert!(!bonus.all_requirements_met);
    assert_eq!(bonus.requirements.len(), 1);
    let req_id = bonus.requirements[0].id;
    assert_eq!(bonus.requirements[0].progress_bps, 0);
    assert!(!bonus.requirements[0].completed);
    assert!(!bonus.requirements[0].satisfied);

    // Move inside 45-day agenda window (2026-06-20 -> 10 days remaining).
    let check_date = Date::from_ymd(2026, 6, 20);
    book.set_today_override(Some(check_date));

    let agenda_items = book.agenda(check_date).unwrap();
    let sub_item = agenda_items
        .iter()
        .find(|it| it.kind == AgendaKind::SignupBonusDeadline && it.source_table == "signup_bonus")
        .expect("credit card SUB deadline should appear in agenda");
    assert_eq!(sub_item.source_id, bonus.id);
    assert_eq!(sub_item.due_on, Some(Date::from_ymd(2026, 6, 30)));
    assert_eq!(sub_item.days_remaining, Some(10));
    assert!(!sub_item.overdue);

    // Household briefing surfaces it in both upcoming_agenda_items and active_signup_bonuses.
    let briefing = book.household_briefing(Some(check_date)).unwrap();
    assert!(briefing
        .upcoming_agenda_items
        .iter()
        .any(|it| it.kind == AgendaKind::SignupBonusDeadline && it.source_id == bonus.id));
    assert_eq!(briefing.active_signup_bonuses.len(), 1);
    assert_eq!(briefing.active_signup_bonuses[0].days_remaining, Some(10));

    // Monthly reconciliation report surfaces it within 60-day expiring items.
    let recon = book.monthly_reconciliation_report(2026, 6).unwrap();
    assert!(recon
        .expiring_items_60d
        .iter()
        .any(|e| e.kind == "signup_bonus_deadline" && e.source_id == bonus.id));

    // Partial progress: $2,000 / $4,000 = 5000 bps.
    let half = book
        .update_signup_bonus_requirement_progress(req_id, Some(200_000), None, None)
        .unwrap();
    assert_eq!(half.status, "active");
    assert_eq!(half.requirements[0].progress_bps, 5_000);
    assert!(!half.requirements[0].completed);

    // Explicit completed = Some(false) prevents auto-completion even when target is reached.
    let forced_open = book
        .update_signup_bonus_requirement_progress(req_id, Some(400_000), None, Some(false))
        .unwrap();
    assert_eq!(forced_open.status, "active");
    assert!(!forced_open.requirements[0].completed);

    // Updating progress with completed: None auto-completes requirement and transitions bonus to "met".
    let met = book
        .update_signup_bonus_requirement_progress(req_id, Some(400_000), None, None)
        .unwrap();
    assert_eq!(met.status, "met");
    assert_eq!(met.version, 2);
    assert!(met.all_requirements_met);
    assert_eq!(met.earliest_open_deadline, None);
    assert!(met.requirements[0].completed);
    assert_eq!(met.requirements[0].progress_bps, 10_000);

    // Once met, it disappears from Agenda.
    assert!(!book
        .agenda(check_date)
        .unwrap()
        .iter()
        .any(|it| it.kind == AgendaKind::SignupBonusDeadline && it.source_id == bonus.id));

    // Stale expected_version fails with Conflict.
    let conflict = book.update_signup_bonus(
        bonus.id,
        UpdateSignupBonus {
            expected_version: Some(1),
            status: Some("posted".to_string()),
            ..Default::default()
        },
    );
    assert_eq!(conflict.err(), Some(BookError::Conflict));

    // Transition to posted with received_on and updated notes.
    let posted = book
        .update_signup_bonus(
            bonus.id,
            UpdateSignupBonus {
                expected_version: Some(2),
                status: Some("posted".to_string()),
                received_on: Patch::Set(Date::from_ymd(2026, 7, 5)),
                notes: Patch::Set("qa-verify-points-posted".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(posted.status, "posted");
    assert_eq!(posted.received_on, Some(Date::from_ymd(2026, 7, 5)));
    assert_eq!(posted.notes.as_deref(), Some("qa-verify-points-posted"));
    assert_eq!(posted.version, 3);

    // Non-secret search finds signup_bonus by title, reward_text, and notes.
    let hits = book.search("qa-verify-travel-sub-75k").unwrap();
    assert!(hits
        .iter()
        .any(|h| h.table == "signup_bonus" && h.record_id == bonus.id && h.field == "title"));
    let note_hits = book.search("qa-verify-points-posted").unwrap();
    assert!(note_hits
        .iter()
        .any(|h| h.table == "signup_bonus" && h.record_id == bonus.id && h.field == "notes"));
}

#[test]
fn bank_multi_requirement_sub_partial_completion_and_independent_agenda_deadlines() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-verify-bank-sub");
    let start = Date::from_ymd(2026, 1, 1);
    let mut book = open_book(&dir, "qa-verify-pass-1234", start);

    let owner = add_person(&mut book, "qa-verify-banker", "adult");
    let checking = add_account(&mut book, owner.id, "qa-verify-checking-sub", "checking", None);

    // 20 debit transactions in 60 days (2026-03-02) AND $5,000 direct deposit in 90 days (2026-04-01) -> $500 cash.
    let bonus = book
        .create_signup_bonus(NewSignupBonus {
            account_id: checking.id,
            title: "qa-verify-checking-500".to_string(),
            status: None,
            started_on: start,
            window_days: Some(90),
            deadline_on: None,
            reward_kind: "cash".to_string(),
            reward_cash_minor: Some(50_000),
            reward_currency: Some("USD".to_string()),
            reward_points: None,
            reward_unit: None,
            reward_text: Some("$500 cash bonus".to_string()),
            received_on: None,
            notes: None,
            requirements: vec![
                NewSignupBonusRequirement {
                    sort_order: Some(0),
                    kind: "debit_transactions".to_string(),
                    label: Some("20 debit card transactions".to_string()),
                    target_amount_minor: None,
                    current_amount_minor: Some(0),
                    currency_code: None,
                    target_count: Some(20),
                    current_count: Some(0),
                    unit_label: Some("transactions".to_string()),
                    window_days: Some(60),
                    deadline_on: None,
                    completed: None,
                    notes: None,
                },
                NewSignupBonusRequirement {
                    sort_order: Some(1),
                    kind: "direct_deposit".to_string(),
                    label: Some("$5,000 qualifying direct deposits".to_string()),
                    target_amount_minor: Some(500_000),
                    current_amount_minor: Some(0),
                    currency_code: Some("USD".to_string()),
                    target_count: None,
                    current_count: Some(0),
                    unit_label: None,
                    window_days: Some(90),
                    deadline_on: None,
                    completed: None,
                    notes: None,
                },
            ],
        })
        .unwrap();

    assert_eq!(bonus.requirements.len(), 2);
    let debit_req = &bonus.requirements[0];
    let dd_req = &bonus.requirements[1];
    assert_eq!(debit_req.effective_deadline_on, Some(Date::from_ymd(2026, 3, 2)));
    assert_eq!(dd_req.effective_deadline_on, Some(Date::from_ymd(2026, 4, 1)));
    assert_eq!(bonus.earliest_open_deadline, Some(Date::from_ymd(2026, 3, 2)));

    // On 2026-02-20, BOTH deadlines (10d and 40d) are inside the 45-day signup_bonus_days window.
    let feb20 = Date::from_ymd(2026, 2, 20);
    book.set_today_override(Some(feb20));
    let agenda_both = book.agenda(feb20).unwrap();
    let req_items: Vec<&AgendaItem> = agenda_both
        .iter()
        .filter(|it| {
            it.kind == AgendaKind::SignupBonusDeadline
                && it.source_table == "signup_bonus_requirement"
        })
        .collect();
    assert_eq!(req_items.len(), 2);
    assert!(req_items
        .iter()
        .any(|it| it.source_id == debit_req.id && it.due_on == Some(Date::from_ymd(2026, 3, 2))));
    assert!(req_items
        .iter()
        .any(|it| it.source_id == dd_req.id && it.due_on == Some(Date::from_ymd(2026, 4, 1))));

    // Overdue check: on 2026-03-05, debit requirement is 3 days overdue while DD has 27 days left.
    let mar05 = Date::from_ymd(2026, 3, 5);
    book.set_today_override(Some(mar05));
    let briefing_overdue = book.household_briefing(Some(mar05)).unwrap();
    assert!(briefing_overdue.overdue_agenda_items.iter().any(|it| {
        it.kind == AgendaKind::SignupBonusDeadline
            && it.source_table == "signup_bonus_requirement"
            && it.source_id == debit_req.id
            && it.overdue
            && it.days_remaining == Some(-3)
    }));

    // Complete 1 of 2 requirements (20 debit tx): bonus MUST stay "active"!
    let after_one = book
        .update_signup_bonus_requirement_progress(debit_req.id, None, Some(20), None)
        .unwrap();
    assert_eq!(after_one.status, "active");
    assert!(!after_one.all_requirements_met);
    assert!(after_one.requirements[0].completed);
    assert!(!after_one.requirements[1].completed);
    assert_eq!(after_one.earliest_open_deadline, Some(Date::from_ymd(2026, 4, 1)));

    // Agenda now shows ONLY the remaining direct-deposit requirement.
    let agenda_one = book.agenda(mar05).unwrap();
    let open_req_ids: Vec<i64> = agenda_one
        .iter()
        .filter(|it| it.source_table == "signup_bonus_requirement")
        .map(|it| it.source_id)
        .collect();
    assert_eq!(open_req_ids, vec![dd_req.id]);

    // Complete 2 of 2 requirements ($5,000 direct deposit): bonus auto-transitions to "met"!
    let after_two = book
        .update_signup_bonus_requirement_progress(dd_req.id, Some(500_000), None, None)
        .unwrap();
    assert_eq!(after_two.status, "met");
    assert!(after_two.all_requirements_met);
    assert_eq!(after_two.earliest_open_deadline, None);
    assert!(after_two.requirements.iter().all(|r| r.completed && r.satisfied));

    // Upsert a 3rd requirement and then delete it cleanly.
    let with_third = book
        .upsert_signup_bonus_requirement(
            bonus.id,
            UpsertSignupBonusRequirement {
                id: None,
                sort_order: Some(2),
                kind: "bill_pay".to_string(),
                label: Some("Optional bill pay check".to_string()),
                target_count: Some(2),
                current_count: Some(1),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(with_third.requirements.len(), 3);
    let third_id = with_third.requirements[2].id;
    let updated_third = book
        .upsert_signup_bonus_requirement(
            bonus.id,
            UpsertSignupBonusRequirement {
                id: Some(third_id),
                sort_order: Some(2),
                kind: "bill_pay".to_string(),
                label: Some("Updated bill pay".to_string()),
                target_count: Some(2),
                current_count: Some(2),
                ..Default::default()
            },
        )
        .unwrap();
    assert!(updated_third.requirements[2].completed);

    let after_del_req = book.delete_signup_bonus_requirement(third_id).unwrap();
    assert_eq!(after_del_req.requirements.len(), 2);

    // Delete bonus atomically.
    book.delete_signup_bonus(bonus.id).unwrap();
    assert!(book.list_signup_bonuses(Some(checking.id), None).unwrap().is_empty());
    assert!(book.get_signup_bonus(bonus.id).is_err());
}

#[test]
fn brokerage_deposit_and_hold_days_sub_tracks_combined_and_split_requirements() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-verify-brokerage-sub");
    let start = Date::from_ymd(2026, 3, 1);
    let mut book = open_book(&dir, "qa-verify-pass-1234", start);

    let owner = add_person(&mut book, "qa-verify-investor", "adult");
    let brok = add_account(&mut book, owner.id, "qa-verify-brokerage", "brokerage", None);

    // $25,000 deposit + 90 hold days on a single brokerage bonus.
    let bonus = book
        .create_signup_bonus(NewSignupBonus {
            account_id: brok.id,
            title: "qa-verify-brokerage-tier".to_string(),
            status: None,
            started_on: start,
            window_days: Some(120),
            deadline_on: None,
            reward_kind: "cash".to_string(),
            reward_cash_minor: Some(30_000),
            reward_currency: Some("USD".to_string()),
            reward_points: None,
            reward_unit: None,
            reward_text: Some("$300 brokerage transfer bonus".to_string()),
            received_on: None,
            notes: None,
            requirements: vec![
                NewSignupBonusRequirement {
                    sort_order: Some(0),
                    kind: "deposit_amount".to_string(),
                    label: Some("Deposit $25,000 within 30 days".to_string()),
                    target_amount_minor: Some(2_500_000),
                    current_amount_minor: Some(0),
                    currency_code: Some("USD".to_string()),
                    window_days: Some(30),
                    ..Default::default()
                },
                NewSignupBonusRequirement {
                    sort_order: Some(1),
                    kind: "hold_balance".to_string(),
                    label: Some("Hold $25,000 for 90 days".to_string()),
                    target_amount_minor: Some(2_500_000),
                    current_amount_minor: Some(0),
                    currency_code: Some("USD".to_string()),
                    target_count: Some(90),
                    current_count: Some(0),
                    unit_label: Some("days".to_string()),
                    window_days: Some(120),
                    ..Default::default()
                },
            ],
        })
        .unwrap();

    assert_eq!(bonus.account_kind, "brokerage");
    let dep_req = bonus.requirements[0].id;
    let hold_req = bonus.requirements[1].id;

    // Deposit complete, hold balance funded for 45/90 days -> hold progress = (10000 + 5000)/2 = 7500 bps.
    let _ = book
        .update_signup_bonus_requirement_progress(dep_req, Some(2_500_000), None, None)
        .unwrap();
    let mid = book
        .update_signup_bonus_requirement_progress(hold_req, Some(2_500_000), Some(45), None)
        .unwrap();
    assert_eq!(mid.status, "active");
    assert!(mid.requirements[0].completed);
    assert!(!mid.requirements[1].completed);
    assert_eq!(mid.requirements[1].progress_bps, 7_500);

    // Day 90 reached -> both targets met -> transitions to "met".
    let done = book
        .update_signup_bonus_requirement_progress(hold_req, None, Some(90), None)
        .unwrap();
    assert_eq!(done.status, "met");
    assert!(done.requirements[1].completed);
    assert_eq!(done.requirements[1].progress_bps, 10_000);
}

#[test]
fn education_profiles_redaction_courses_funding_fk_rules_and_rekey_roundtrip() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-verify-education");
    let today = Date::from_ymd(2026, 5, 1);
    let mut book = open_book(&dir, "qa-verify-old-pass", today);

    // Register EUR currency to test multi-currency funding totals.
    book.upsert_currency("EUR", 2).unwrap();

    let student_a = add_person(&mut book, "qa-verify-student-a", "minor");
    let student_b = add_person(&mut book, "qa-verify-student-b", "minor");
    let parent = add_person(&mut book, "qa-verify-parent", "adult");

    let plan_529 = add_account(&mut book, parent.id, "qa-verify-529-plan", "education", Some("529"));
    let checking = add_account(&mut book, parent.id, "qa-verify-edu-checking", "checking", None);
    let disposable_card = add_account(&mut book, parent.id, "qa-verify-cascade-card", "credit_card", None);

    // Verify metadata invariants for education_profile.portal_password.
    assert!(is_secret_column("education_profile", "portal_password"));
    assert!(!filterable_columns("education_profile").contains(&"portal_password"));
    let schema = book_schema();
    let pw_col = schema
        .table("education_profile")
        .unwrap()
        .column("portal_password")
        .unwrap();
    assert!(pw_col.encrypted);
    assert!(!pw_col.encrypted_indexable);

    // Create education profile with secret portal_password.
    let secret_pw = "qa-verify-portal-secret-991";
    let profile_a = book
        .create_education_profile(NewEducationProfile {
            person_id: student_a.id,
            school_name: "qa-verify-oak-academy".to_string(),
            student_id: Some("qa-verify-sid-4201".to_string()),
            current_grade: Some("Grade 10".to_string()),
            portal_url: Some("https://portal.example.invalid/student".to_string()),
            portal_username: Some("qa-verify-user-a".to_string()),
            portal_password: Some(secret_pw.to_string()),
            grade_schedule_notes: Some("Semester block schedule".to_string()),
            notes: Some("qa-verify-honors-track".to_string()),
        })
        .unwrap();
    assert!(profile_a.has_portal_password);
    assert_eq!(profile_a.version, 1);

    // Plaintext password MUST NOT appear in serialized profile or overview, and NEVER in search_book!
    let profile_json = serde_json::to_string(&profile_a).unwrap();
    assert!(!profile_json.contains(secret_pw));
    assert!(book.search(secret_pw).unwrap().is_empty());

    // Revealed ONLY via explicit reveal_secret.
    assert_eq!(
        book.reveal_secret("education_profile", profile_a.id, "portal_password")
            .unwrap(),
        Some(secret_pw.to_string())
    );

    // Partial update & optimistic conflict check.
    assert_eq!(
        book.update_education_profile(
            profile_a.id,
            UpdateEducationProfile {
                expected_version: Some(99),
                current_grade: Patch::Set("Grade 11".to_string()),
                ..Default::default()
            }
        )
        .err(),
        Some(BookError::Conflict)
    );
    let updated_profile = book
        .update_education_profile(
            profile_a.id,
            UpdateEducationProfile {
                expected_version: Some(1),
                current_grade: Patch::Set("Grade 11".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(updated_profile.current_grade.as_deref(), Some("Grade 11"));
    assert!(updated_profile.has_portal_password);
    assert_eq!(updated_profile.version, 2);

    // Cross-person profile_id mismatch MUST be rejected.
    assert_eq!(
        book.create_education_course(NewEducationCourse {
            person_id: student_b.id,
            profile_id: Some(profile_a.id),
            grade_or_term: Some("Grade 8".to_string()),
            subject: Some("Math".to_string()),
            course_name: "qa-verify-mismatched-course".to_string(),
            status: Some("planned".to_string()),
            estimated_completion_on: None,
            completed_on: None,
            credits_bps: Some(10_000),
            grade_mark: None,
            notes: None,
        })
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );

    // Create courses across grades, subjects, and all statuses.
    let c1 = book
        .create_education_course(NewEducationCourse {
            person_id: student_a.id,
            profile_id: Some(profile_a.id),
            grade_or_term: Some("Grade 10".to_string()),
            subject: Some("Mathematics".to_string()),
            course_name: "qa-verify-ap-calculus".to_string(),
            status: Some("completed".to_string()),
            estimated_completion_on: Some(Date::from_ymd(2026, 5, 20)),
            completed_on: Some(Date::from_ymd(2026, 5, 18)),
            credits_bps: Some(10_000),
            grade_mark: Some("A".to_string()),
            notes: Some("qa-verify-calc-note".to_string()),
        })
        .unwrap();
    let _c2 = book
        .create_education_course(NewEducationCourse {
            person_id: student_a.id,
            profile_id: Some(profile_a.id),
            grade_or_term: Some("Grade 11".to_string()),
            subject: Some("Science".to_string()),
            course_name: "qa-verify-physics".to_string(),
            status: Some("in_progress".to_string()),
            estimated_completion_on: Some(Date::from_ymd(2026, 12, 15)),
            completed_on: None,
            credits_bps: Some(5_000),
            grade_mark: None,
            notes: None,
        })
        .unwrap();
    let _c3 = book
        .create_education_course(NewEducationCourse {
            person_id: student_a.id,
            profile_id: Some(profile_a.id),
            grade_or_term: Some("Grade 12".to_string()),
            subject: Some("Computer Science".to_string()),
            course_name: "qa-verify-algorithms".to_string(),
            status: Some("planned".to_string()),
            estimated_completion_on: None,
            completed_on: None,
            credits_bps: Some(10_000),
            grade_mark: None,
            notes: None,
        })
        .unwrap();
    let _c4 = book
        .create_education_course(NewEducationCourse {
            person_id: student_b.id,
            profile_id: None,
            grade_or_term: Some("Grade 8".to_string()),
            subject: Some("History".to_string()),
            course_name: "qa-verify-world-history".to_string(),
            status: Some("completed".to_string()),
            estimated_completion_on: None,
            completed_on: Some(Date::from_ymd(2026, 4, 30)),
            credits_bps: Some(5_000),
            grade_mark: Some("A-".to_string()),
            notes: None,
        })
        .unwrap();

    // Update course status/grade check.
    let c1_up = book
        .update_education_course(
            c1.id,
            UpdateEducationCourse {
                expected_version: Some(1),
                grade_mark: Patch::Set("A+".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(c1_up.grade_mark.as_deref(), Some("A+"));

    // Funding records across scholarships, grants, 529 withdrawals, out-of-pocket, tuition, and multi-currency.
    let f_tuition = book
        .create_education_funding(NewEducationFunding {
            person_id: student_a.id,
            recorded_on: Date::from_ymd(2026, 1, 10),
            academic_term: Some("2026 Spring".to_string()),
            kind: "tuition".to_string(),
            title: "qa-verify-spring-tuition".to_string(),
            source_or_institution: Some("qa-verify-oak-academy".to_string()),
            from_account_id: None,
            amount_minor: 1_500_000, // $15,000
            currency_code: "USD".to_string(),
            confirmation_number: Some("TUI-001".to_string()),
            notes: None,
        })
        .unwrap();
    let _f_schol = book
        .create_education_funding(NewEducationFunding {
            person_id: student_a.id,
            recorded_on: Date::from_ymd(2026, 1, 12),
            academic_term: Some("2026 Spring".to_string()),
            kind: "scholarship".to_string(),
            title: "qa-verify-merit-scholarship".to_string(),
            source_or_institution: Some("Merit Foundation".to_string()),
            from_account_id: None,
            amount_minor: 400_000, // $4,000
            currency_code: "USD".to_string(),
            confirmation_number: None,
            notes: None,
        })
        .unwrap();
    let _f_grant = book
        .create_education_funding(NewEducationFunding {
            person_id: student_a.id,
            recorded_on: Date::from_ymd(2026, 1, 14),
            academic_term: Some("2026 Spring".to_string()),
            kind: "grant".to_string(),
            title: "qa-verify-stem-grant".to_string(),
            source_or_institution: Some("STEM Grant".to_string()),
            from_account_id: None,
            amount_minor: 150_000, // $1,500
            currency_code: "USD".to_string(),
            confirmation_number: None,
            notes: None,
        })
        .unwrap();
    let _f_529 = book
        .create_education_funding(NewEducationFunding {
            person_id: student_a.id,
            recorded_on: Date::from_ymd(2026, 1, 15),
            academic_term: Some("2026 Spring".to_string()),
            kind: "withdrawal_529".to_string(),
            title: "qa-verify-529-draw".to_string(),
            source_or_institution: Some("State 529".to_string()),
            from_account_id: Some(plan_529.id),
            amount_minor: 700_000, // $7,000
            currency_code: "USD".to_string(),
            confirmation_number: Some("529-8842".to_string()),
            notes: None,
        })
        .unwrap();
    let _f_oop = book
        .create_education_funding(NewEducationFunding {
            person_id: student_a.id,
            recorded_on: Date::from_ymd(2026, 1, 16),
            academic_term: Some("2026 Spring".to_string()),
            kind: "out_of_pocket".to_string(),
            title: "qa-verify-parent-payment".to_string(),
            source_or_institution: None,
            from_account_id: Some(checking.id),
            amount_minor: 250_000, // $2,500
            currency_code: "USD".to_string(),
            confirmation_number: None,
            notes: None,
        })
        .unwrap();
    let _f_eur = book
        .create_education_funding(NewEducationFunding {
            person_id: student_b.id,
            recorded_on: Date::from_ymd(2026, 2, 1),
            academic_term: Some("2026 Summer".to_string()),
            kind: "scholarship".to_string(),
            title: "qa-verify-exchange-award".to_string(),
            source_or_institution: None,
            from_account_id: None,
            amount_minor: 120_000, // EUR 1,200
            currency_code: "EUR".to_string(),
            confirmation_number: None,
            notes: None,
        })
        .unwrap();

    // Update funding test.
    let f_up = book
        .update_education_funding(
            f_tuition.id,
            UpdateEducationFunding {
                expected_version: Some(1),
                notes: Patch::Set("qa-verify-verified-bill".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(f_up.notes.as_deref(), Some("qa-verify-verified-bill"));
    assert_eq!(f_up.version, 2);

    // Verify EducationOverview exact-integer totals & redaction.
    let overview_all = book.get_education_overview(None).unwrap();
    let overview_json = serde_json::to_string(&overview_all).unwrap();
    assert!(!overview_json.contains(secret_pw));
    assert_eq!(overview_all.profiles.len(), 1);
    assert_eq!(overview_all.courses.len(), 4);
    assert_eq!(overview_all.funding.len(), 6);
    assert_eq!(overview_all.total_courses_completed, 2);
    assert_eq!(overview_all.total_courses_in_progress, 1);
    assert_eq!(overview_all.total_courses_planned, 1);
    assert_eq!(overview_all.total_courses_dropped, 0);
    assert_eq!(overview_all.total_completed_credits_bps, 15_000);
    assert_eq!(overview_all.total_funding_by_currency.len(), 2);

    let usd = overview_all
        .total_funding_by_currency
        .iter()
        .find(|c| c.currency_code == "USD")
        .unwrap();
    assert_eq!(usd.scholarship_minor, 400_000);
    assert_eq!(usd.grant_minor, 150_000);
    assert_eq!(usd.withdrawal_529_minor, 700_000);
    assert_eq!(usd.out_of_pocket_minor, 250_000);
    assert_eq!(usd.tuition_minor, 1_500_000);
    assert_eq!(usd.total_funding_minor, 1_500_000);
    assert_eq!(usd.net_out_of_pocket_gap_minor, 250_000);

    let eur = overview_all
        .total_funding_by_currency
        .iter()
        .find(|c| c.currency_code == "EUR")
        .unwrap();
    assert_eq!(eur.scholarship_minor, 120_000);

    // Per-person filtered overview.
    let overview_a = book.get_education_overview(Some(student_a.id)).unwrap();
    assert_eq!(overview_a.per_person.len(), 1);
    assert_eq!(overview_a.per_person[0].courses_completed, 1);
    assert_eq!(overview_a.per_person[0].completed_credits_bps, 10_000);

    // Search hits non-secret education fields (school_name, student_id, course_name, subject, grade_or_term).
    let hits_school = book.search("qa-verify-oak-academy").unwrap();
    assert!(hits_school
        .iter()
        .any(|h| h.table == "education_profile" && h.field == "school_name"));
    let hits_sid = book.search("qa-verify-sid-4201").unwrap();
    assert!(hits_sid
        .iter()
        .any(|h| h.table == "education_profile" && h.field == "student_id"));
    let hits_course = book.search("qa-verify-ap-calculus").unwrap();
    assert!(hits_course
        .iter()
        .any(|h| h.table == "education_course" && h.field == "course_name"));

    // FK restrictions:
    // 1. Deleting education_profile referenced by a course fails with Restrict.
    assert_eq!(
        book.delete_education_profile(profile_a.id).err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Restrict))
    );
    // 2. Deleting person referenced by education_profile / education_course / education_funding fails with PersonInUse.
    assert_eq!(book.delete_person(student_a.id).err(), Some(BookError::PersonInUse));
    assert_eq!(book.delete_person(student_b.id).err(), Some(BookError::PersonInUse));
    // 3. Deleting account referenced by education_funding.from_account_id fails with Restrict.
    assert_eq!(
        book.delete_account(plan_529.id, plan_529.version).err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Restrict))
    );
    // 4. Deleting account with signup_bonus + requirements cascades cleanly!
    let cascade_sub = book
        .create_signup_bonus(NewSignupBonus {
            account_id: disposable_card.id,
            title: "qa-verify-cascade-sub".to_string(),
            status: None,
            started_on: today,
            window_days: Some(90),
            deadline_on: None,
            reward_kind: "points".to_string(),
            reward_cash_minor: None,
            reward_currency: None,
            reward_points: Some(50_000),
            reward_unit: Some("Points".to_string()),
            reward_text: None,
            received_on: None,
            notes: None,
            requirements: vec![NewSignupBonusRequirement {
                kind: "spend".to_string(),
                target_amount_minor: Some(300_000),
                ..Default::default()
            }],
        })
        .unwrap();
    book.delete_account(disposable_card.id, disposable_card.version)
        .unwrap();
    assert!(book.get_signup_bonus(cascade_sub.id).is_err());

    // Add a persistent SUB on checking so rekey_book tests ALL 5 v18 tables together!
    book.upsert_currency("GBP", 2).unwrap();
    book.upsert_currency("CAD", 2).unwrap();
    let persistent_sub = book
        .create_signup_bonus(NewSignupBonus {
            account_id: checking.id,
            title: "qa-verify-rekey-sub".to_string(),
            status: None,
            started_on: today,
            window_days: Some(60),
            deadline_on: None,
            reward_kind: "cash".to_string(),
            reward_cash_minor: Some(25_000),
            reward_currency: Some("GBP".to_string()),
            reward_points: None,
            reward_unit: None,
            reward_text: None,
            received_on: None,
            notes: None,
            requirements: vec![NewSignupBonusRequirement {
                kind: "direct_deposit".to_string(),
                target_amount_minor: Some(200_000),
                current_amount_minor: Some(100_000),
                currency_code: Some("CAD".to_string()),
                ..Default::default()
            }],
        })
        .unwrap();
    for code in ["GBP", "CAD", "EUR"] {
        assert_eq!(
            book.delete_currency(code).err(),
            Some(BookError::InvalidConstraint(ConstraintKind::Restrict)),
            "{code}"
        );
    }
    book.close().unwrap();

    // Rekey book to a brand-new passphrase and verify all 5 v18 tables + secrets + sequences survive!
    let rekey_report = rekey_book(&dir, "qa-verify-old-pass", "qa-verify-new-pass").unwrap();
    assert!(rekey_report.verified);
    assert_eq!(rekey_report.schema_version, SCHEMA_VERSION);

    let mut reopened = Book::open(&dir, "qa-verify-new-pass").unwrap();
    let sub_after = reopened.get_signup_bonus(persistent_sub.id).unwrap();
    assert_eq!(sub_after.title, "qa-verify-rekey-sub");
    assert_eq!(sub_after.requirements.len(), 1);
    assert_eq!(sub_after.requirements[0].current_amount_minor, 100_000);

    let edu_after = reopened.get_education_overview(None).unwrap();
    assert_eq!(edu_after.profiles.len(), 1);
    assert_eq!(edu_after.courses.len(), 4);
    assert_eq!(edu_after.funding.len(), 6);
    assert_eq!(
        reopened
            .reveal_secret("education_profile", profile_a.id, "portal_password")
            .unwrap(),
        Some(secret_pw.to_string())
    );

    // Sequences must have advanced past copied max IDs so new inserts never collide!
    let new_prof = reopened
        .create_education_profile(NewEducationProfile {
            person_id: student_b.id,
            school_name: "qa-verify-post-rekey-school".to_string(),
            student_id: None,
            current_grade: Some("Grade 9".to_string()),
            portal_url: None,
            portal_username: None,
            portal_password: None,
            grade_schedule_notes: None,
            notes: None,
        })
        .unwrap();
    assert!(new_prof.id > profile_a.id);

    let new_course = reopened
        .create_education_course(NewEducationCourse {
            person_id: student_b.id,
            profile_id: Some(new_prof.id),
            grade_or_term: Some("Grade 9".to_string()),
            subject: Some("Art".to_string()),
            course_name: "qa-verify-post-rekey-art".to_string(),
            status: Some("planned".to_string()),
            estimated_completion_on: None,
            completed_on: None,
            credits_bps: None,
            grade_mark: None,
            notes: None,
        })
        .unwrap();
    assert!(new_course.id > c1.id);

    let new_fund = reopened
        .create_education_funding(NewEducationFunding {
            person_id: student_b.id,
            recorded_on: today,
            academic_term: None,
            kind: "grant".to_string(),
            title: "qa-verify-post-rekey-grant".to_string(),
            source_or_institution: None,
            from_account_id: None,
            amount_minor: 50_000,
            currency_code: "USD".to_string(),
            confirmation_number: None,
            notes: None,
        })
        .unwrap();
    assert!(new_fund.id > f_tuition.id);

    let new_sub = reopened
        .create_signup_bonus(NewSignupBonus {
            account_id: checking.id,
            title: "qa-verify-post-rekey-sub".to_string(),
            status: None,
            started_on: today,
            window_days: Some(30),
            deadline_on: None,
            reward_kind: "other".to_string(),
            reward_cash_minor: None,
            reward_currency: None,
            reward_points: None,
            reward_unit: None,
            reward_text: Some("Statement credit".to_string()),
            received_on: None,
            notes: None,
            requirements: vec![NewSignupBonusRequirement {
                kind: "custom".to_string(),
                label: Some("Keep open".to_string()),
                ..Default::default()
            }],
        })
        .unwrap();
    assert!(new_sub.id > persistent_sub.id);
    assert!(new_sub.requirements[0].id > persistent_sub.requirements[0].id);

    let password_hidden = reopened.export_csv("education_profile", false).unwrap();
    let password_visible = reopened.export_csv("education_profile", true).unwrap();
    assert!(!password_hidden.contains("portal_password"));
    assert!(!password_hidden.contains(secret_pw));
    assert!(password_visible.contains("portal_password"));
    assert!(password_visible.contains(secret_pw));

    for (register, id, name, delete) in [
        (
            "signup_bonus",
            new_sub.id,
            new_sub.title.as_str(),
            Book::delete_signup_bonus as fn(&Book, i64) -> Result<(), BookError>,
        ),
        (
            "education_course",
            new_course.id,
            "qa-verify-post-rekey-art",
            Book::delete_education_course,
        ),
        (
            "education_profile",
            new_prof.id,
            "qa-verify-post-rekey-school",
            Book::delete_education_profile,
        ),
        (
            "education_funding",
            new_fund.id,
            "qa-verify-post-rekey-grant",
            Book::delete_education_funding,
        ),
    ] {
        let def = reopened
            .create_custom_column_def(NewCustomColumnDef {
                register: register.into(),
                name: "qa-verify-sidecar-column".into(),
                col_type: "text".into(),
                sort_order: 0,
            })
            .unwrap();
        let cell = reopened
            .set_custom_column_value(SetCustomColumnValue {
                column_def_id: def.id,
                record_id: id,
                value_text: Some("qa-verify-sidecar-value".into()),
            })
            .unwrap()
            .unwrap();
        assert_eq!(
            reopened.list_custom_column_values(register, Some(id)).unwrap(),
            vec![cell]
        );
        let csv = reopened.export_csv(register, false).unwrap();
        assert!(csv
            .lines()
            .next()
            .unwrap()
            .contains("qa-verify-sidecar-column"));
        assert!(csv
            .lines()
            .any(|line| line.contains(name) && line.contains("qa-verify-sidecar-value")));

        let bytes = b"qa-verify-attachment-data";
        let attachment = reopened
            .add_attachment(NewAttachment {
                record_table: register.into(),
                record_id: id,
                filename: "qa-verify-attachment.txt".into(),
                mime_type: "text/plain".into(),
                bytes: bytes.to_vec(),
                notes: None,
            })
            .unwrap();
        let payload = reopened.read_attachment_bytes(attachment.id).unwrap();
        assert_eq!(payload.meta, attachment);
        assert_eq!(payload.bytes, bytes);

        delete(&reopened, id).unwrap();
        assert!(reopened
            .list_custom_column_values(register, Some(id))
            .unwrap()
            .is_empty());
        assert!(reopened
            .list_attachments_meta(Some(register), Some(id))
            .unwrap()
            .is_empty());
        assert!(reopened.read_attachment_bytes(attachment.id).is_err());
        assert!(reopened
            .read_txn(|tx| Ok(tx.all_rows("attachment_chunk")?.is_empty()))
            .unwrap());
        assert_eq!(
            reopened.list_custom_column_defs(Some(register)).unwrap(),
            vec![def]
        );
    }
}

#[test]
fn multi_job_employment_and_shared_custom_401k_limits_work_seamlessly() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-verify-multijob-401k");
    let today = Date::from_ymd(2026, 6, 15);
    let mut book = open_book(&dir, "qa-verify-pass-1234", today);

    let worker = add_person(&mut book, "qa-verify-multi-job", "adult");
    let chk_a = add_account(&mut book, worker.id, "qa-verify-chk-a", "checking", None);
    let chk_b = add_account(&mut book, worker.id, "qa-verify-chk-b", "checking", None);
    let k401_a = add_account(
        &mut book,
        worker.id,
        "qa-verify-401k-alpha",
        "retirement",
        Some("401k"),
    );
    let k401_b = add_account(
        &mut book,
        worker.id,
        "qa-verify-401k-beta",
        "retirement",
        Some("401k"),
    );

    // Two concurrent active jobs for the SAME person, each linked to its own 401k and payroll splits.
    let job_a = book
        .create_employment(NewEmployment {
            person_id: worker.id,
            employer_name: "qa-verify-employer-alpha".to_string(),
            job_title: Some("Principal Engineer".to_string()),
            hired_on: Date::from_ymd(2024, 1, 1),
            ended_on: None,
            work_phone: None,
            work_address: None,
            pay_amount: 600_000, // $6,000/mo net
            pay_cadence: "monthly".to_string(),
            pay_times_per_year: None,
            pay_basis: "net".to_string(),
            included: true,
            payroll_url: Some("https://payroll-a.example.invalid".to_string()),
            retirement_plan_url: None,
            employee_deferral_bps: Some(1_000),
            retirement_account_id: Some(k401_a.id),
            match_description: Some("50% up to 6%".to_string()),
            match_percent_bps: Some(5_000),
            annual_match_cap: Some(600_000),
            notes: None,
        })
        .unwrap();
    let job_b = book
        .create_employment(NewEmployment {
            person_id: worker.id,
            employer_name: "qa-verify-employer-beta".to_string(),
            job_title: Some("Advisory Consultant".to_string()),
            hired_on: Date::from_ymd(2026, 2, 1),
            ended_on: None,
            work_phone: None,
            work_address: None,
            pay_amount: 250_000, // $2,500/mo net
            pay_cadence: "monthly".to_string(),
            pay_times_per_year: None,
            pay_basis: "net".to_string(),
            included: true,
            payroll_url: Some("https://payroll-b.example.invalid".to_string()),
            retirement_plan_url: None,
            employee_deferral_bps: Some(1_500),
            retirement_account_id: Some(k401_b.id),
            match_description: Some("100% up to 4%".to_string()),
            match_percent_bps: Some(10_000),
            annual_match_cap: Some(400_000),
            notes: None,
        })
        .unwrap();

    book.set_payroll_splits(
        job_a.id,
        vec![PayrollSplitInput {
            account_id: chk_a.id,
            split_kind: "remainder".to_string(),
            amount_or_bps: None,
        }],
    )
    .unwrap();
    book.set_payroll_splits(
        job_b.id,
        vec![PayrollSplitInput {
            account_id: chk_b.id,
            split_kind: "remainder".to_string(),
            amount_or_bps: None,
        }],
    )
    .unwrap();

    // Budget view sums both active jobs ($8,500/mo, $102,000/yr) with independent splits.
    let budget = book.budget_view(2026, 6).unwrap();
    assert_eq!(budget.employments.len(), 2);
    assert_eq!(budget.income_monthly_minor, 850_000);
    assert_eq!(budget.annualized_income_minor, 10_200_000);
    assert_eq!(budget.employments[0].splits.len(), 1);
    assert_eq!(budget.employments[1].splits.len(), 1);

    // Employee contributions across BOTH 401k accounts share the single 2026 starter limit ($24,500).
    let _e1 = book
        .add_contribution_entry(NewContributionEntry {
            account_id: k401_a.id,
            contributed_on: Date::from_ymd(2026, 3, 15),
            tax_year: 2026,
            amount: 1_500_000, // $15,000
            source: "employee".to_string(),
            notes: None,
        })
        .unwrap();
    let e2 = book
        .add_contribution_entry(NewContributionEntry {
            account_id: k401_b.id,
            contributed_on: Date::from_ymd(2026, 6, 15),
            tax_year: 2026,
            amount: 1_200_000, // $12,000 -> combined $27,000 > $24,500 starter limit!
            source: "employee".to_string(),
            notes: None,
        })
        .unwrap();
    // Employer match does NOT consume employee room.
    let _m1 = book
        .add_contribution_entry(NewContributionEntry {
            account_id: k401_a.id,
            contributed_on: Date::from_ymd(2026, 6, 15),
            tax_year: 2026,
            amount: 500_000,
            source: "employer".to_string(),
            notes: None,
        })
        .unwrap();

    assert!(e2.over_limit);
    assert_eq!(e2.shared_remaining_room_minor, Some(-250_000));

    let overview_before = book.contributions_overview(2026).unwrap();
    let k401_room = overview_before
        .rooms
        .iter()
        .find(|r| r.person_id == worker.id && r.subtype_code == "401k")
        .expect("shared 401k room exists");
    assert_eq!(k401_room.accounts.len(), 2);
    assert_eq!(k401_room.employee_used_minor, 2_700_000);
    assert_eq!(k401_room.employer_total_minor, 500_000);
    assert_eq!(k401_room.remaining_room_minor, Some(-250_000));
    assert!(k401_room.over_limit);

    // Override with custom per-tax-year catch-up limit ($31,000) -> clears over_limit!
    let custom_lim = book
        .upsert_contribution_limit(UpsertContributionLimit {
            person_id: worker.id,
            subtype_id: k401_room.subtype_id,
            tax_year: 2026,
            limit_amount: 3_100_000,
            note: Some("Age 50+ catch-up limit".to_string()),
        })
        .unwrap();
    assert!(!custom_lim.seeded);
    assert_eq!(custom_lim.limit_amount, 3_100_000);

    let overview_after = book.contributions_overview(2026).unwrap();
    let k401_room_after = overview_after
        .rooms
        .iter()
        .find(|r| r.person_id == worker.id && r.subtype_code == "401k")
        .unwrap();
    assert_eq!(k401_room_after.remaining_room_minor, Some(400_000));
    assert!(!k401_room_after.over_limit);
    assert!(!k401_room_after.limit_seeded);
}

#[test]
fn signup_bonus_reminders_format_cash_with_registered_currency_scales() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-verify-bonus-subtitles");
    let today = Date::from_ymd(2026, 6, 15);
    let mut book = open_book(&dir, "qa-verify-bonus-pass", today);
    book.upsert_currency("JPY", 0).unwrap();
    book.upsert_currency("BTC", 8).unwrap();
    let owner = add_person(&mut book, "qa-verify-bonus-owner", "adult");
    let account = add_account(&mut book, owner.id, "qa-verify-bonus-account", "checking", None);
    let account = book
        .update_account(
            account.id,
            UpdateAccount {
                expected_version: account.version,
                currency: Some("BTC".into()),
                ..Default::default()
            },
        )
        .unwrap();

    for (kind, currency, amount, points, text, subtitle) in [
        ("cash", Some("USD"), Some(50_000), None, None, "500.00 USD"),
        ("cash", Some("JPY"), Some(1_000), None, None, "1000 JPY"),
        ("cash", Some("BTC"), Some(123_456_789), None, None, "1.23456789 BTC"),
        ("cash", None, Some(123_456_789), None, None, "1.23456789 BTC"),
        ("points", None, None, Some(2_000), None, "2000 points"),
        (
            "cash",
            Some("USD"),
            Some(50_000),
            None,
            Some("qa-verify-reward-text"),
            "qa-verify-reward-text",
        ),
    ] {
        let bonus = book
            .create_signup_bonus(NewSignupBonus {
                account_id: account.id,
                title: "qa-verify-bonus".into(),
                status: None,
                started_on: today,
                window_days: Some(10),
                deadline_on: None,
                reward_kind: kind.into(),
                reward_cash_minor: amount,
                reward_currency: currency.map(str::to_owned),
                reward_points: points,
                reward_unit: None,
                reward_text: text.map(str::to_owned),
                received_on: None,
                notes: None,
                requirements: vec![],
            })
            .unwrap();
        assert_eq!(book.get_signup_bonus(bonus.id).unwrap().reward_cash_minor, amount);
        let item = book
            .agenda(today)
            .unwrap()
            .into_iter()
            .find(|item| item.source_table == "signup_bonus" && item.source_id == bonus.id)
            .unwrap();
        assert_eq!(item.subtitle.as_deref(), Some(subtitle));
        assert_eq!(item.amount_minor, amount);
        assert_eq!(item.currency.as_deref(), currency.or(Some("BTC")));
    }
}

fn new_profile(
    person_id: i64,
    school: &str,
    portal_url: Option<&str>,
    portal_password: Option<&str>,
) -> NewEducationProfile {
    NewEducationProfile {
        person_id,
        school_name: school.to_string(),
        student_id: None,
        current_grade: None,
        portal_url: portal_url.map(str::to_string),
        portal_username: Some("qa-verify-student".to_string()),
        portal_password: portal_password.map(str::to_string),
        grade_schedule_notes: None,
        notes: None,
    }
}

#[test]
fn education_portal_password_preserves_padding_and_url_patches() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-verify-portal");
    let passphrase = "qa-verify-portal-pass";
    let today = Date::from_ymd(2026, 9, 1);
    let mut book = open_book(&dir, passphrase, today);
    let student = add_person(&mut book, "qa-verify-student", "minor");
    let good_url = "https://portal.example.invalid/student";

    for bad in [
        "javascript:alert(1)",
        "data:text/plain,qa-verify",
        "file:///tmp/qa-verify",
    ] {
        assert_eq!(
            book.create_education_profile(new_profile(student.id, "qa-verify-school", Some(bad), None))
                .err(),
            Some(BookError::InvalidConstraint(ConstraintKind::Validation))
        );
    }

    let padded = book
        .create_education_profile(new_profile(
            student.id,
            "qa-verify-padded",
            Some(good_url),
            Some("  qa-pass  "),
        ))
        .unwrap();
    assert!(padded.has_portal_password);
    assert_eq!(padded.portal_url.as_deref(), Some(good_url));
    assert_eq!(
        book.reveal_secret("education_profile", padded.id, "portal_password")
            .unwrap()
            .as_deref(),
        Some("  qa-pass  ")
    );

    let kept = book
        .update_education_profile(
            padded.id,
            UpdateEducationProfile {
                expected_version: Some(padded.version),
                portal_password: Patch::Keep,
                portal_url: Patch::Keep,
                ..UpdateEducationProfile::default()
            },
        )
        .unwrap();
    assert!(kept.has_portal_password);
    assert_eq!(kept.portal_url.as_deref(), Some(good_url));
    book.close().unwrap();

    let book = Book::open(&dir, passphrase).unwrap();
    assert_eq!(
        book.reveal_secret("education_profile", padded.id, "portal_password")
            .unwrap()
            .as_deref(),
        Some("  qa-pass  ")
    );
    book.close().unwrap();

    let book = Book::open(&dir, passphrase).unwrap();
    let blank = book
        .create_education_profile(new_profile(
            student.id,
            "qa-verify-blank-pw",
            None,
            Some("   "),
        ))
        .unwrap();
    assert!(blank.has_portal_password);
    assert_eq!(
        book.reveal_secret("education_profile", blank.id, "portal_password")
            .unwrap()
            .as_deref(),
        Some("   ")
    );

    let cleared_empty = book
        .update_education_profile(
            padded.id,
            UpdateEducationProfile {
                expected_version: Some(kept.version),
                portal_password: Patch::Set(String::new()),
                ..UpdateEducationProfile::default()
            },
        )
        .unwrap();
    assert!(!cleared_empty.has_portal_password);
    assert_eq!(
        book.reveal_secret("education_profile", padded.id, "portal_password")
            .unwrap(),
        None
    );

    let cleared = book
        .update_education_profile(
            blank.id,
            UpdateEducationProfile {
                expected_version: Some(blank.version),
                portal_password: Patch::Clear,
                portal_url: Patch::Clear,
                ..UpdateEducationProfile::default()
            },
        )
        .unwrap();
    assert!(!cleared.has_portal_password);
    assert_eq!(cleared.portal_url, None);
    assert_eq!(
        book.reveal_secret("education_profile", blank.id, "portal_password")
            .unwrap(),
        None
    );

    assert_eq!(
        book.update_education_profile(
            padded.id,
            UpdateEducationProfile {
                expected_version: Some(cleared_empty.version),
                portal_url: Patch::Set("javascript:alert(1)".into()),
                ..UpdateEducationProfile::default()
            },
        )
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );
    let still = book
        .list_education_profiles(Some(student.id))
        .unwrap()
        .into_iter()
        .find(|row| row.id == padded.id)
        .unwrap();
    assert_eq!(still.portal_url.as_deref(), Some(good_url));

    let replaced = book
        .update_education_profile(
            padded.id,
            UpdateEducationProfile {
                expected_version: Some(still.version),
                portal_url: Patch::Set("https://portal.example.com/qa-verify".into()),
                portal_password: Patch::Set("  qa-pass  ".into()),
                ..UpdateEducationProfile::default()
            },
        )
        .unwrap();
    assert_eq!(
        replaced.portal_url.as_deref(),
        Some("https://portal.example.com/qa-verify")
    );
    assert_eq!(
        book.reveal_secret("education_profile", padded.id, "portal_password")
            .unwrap()
            .as_deref(),
        Some("  qa-pass  ")
    );
}
