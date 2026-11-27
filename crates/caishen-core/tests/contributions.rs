use caishen_core::*;
use serde_json::{json, Map, Value};

fn json_row(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        _ => panic!("expected JSON object row"),
    }
}

fn open_contrib_book(today: Date) -> (tempfile::TempDir, Book, i64, i64) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("qa-verify-contrib");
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

    let p1 = book
        .create_person(NewPerson {
            legal_name: "qa-verify-owner-legal".to_string(),
            preferred_name: "qa-verify-owner".to_string(),
            kind: "adult".to_string(),
            color: Some("#2D7FF9".to_string()),
            relationship: None,
        })
        .unwrap();
    let p2 = book
        .create_person(NewPerson {
            legal_name: "qa-verify-other-legal".to_string(),
            preferred_name: "qa-verify-other".to_string(),
            kind: "adult".to_string(),
            color: Some("#10B981".to_string()),
            relationship: Some("spouse".to_string()),
        })
        .unwrap();

    (dir, book, p1.id, p2.id)
}

fn create_ret_edu_account(
    book: &mut Book,
    name: &str,
    kind: &str,
    subtype: &str,
    primary_owner_id: i64,
    additional_owner_ids: Vec<i64>,
) -> i64 {
    book.create_account(NewAccount {
        name: name.to_string(),
        kind: kind.to_string(),
        subtype: Some(subtype.to_string()),
        primary_owner_id,
        additional_owner_ids,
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
    .unwrap()
    .id
}

#[test]
fn two_roth_accounts_for_one_person_share_same_remainder_and_show_own_ytd() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, p1_id, p2_id) = open_contrib_book(today);

    // Seed starter limits for 2026 idempotently.
    book.seed_starter_contribution_limits(2026).unwrap();
    let overview_initial = book.contributions_overview(2026).unwrap();
    assert!(
        overview_initial.starter_notice_visible,
        "first use must show check-these-numbers notice"
    );

    // Starter table seeds retirement/HSA limits (e.g. roth_ira = $7,500 for 2026) and NO education caps!
    let roth_limit = overview_initial
        .limits
        .iter()
        .find(|l| l.person_id == p1_id && l.subtype_code == "roth_ira")
        .expect("roth_ira starter limit seeded");
    assert_eq!(roth_limit.limit_amount, 750_000);
    assert!(roth_limit.seeded);
    assert!(
        !overview_initial
            .limits
            .iter()
            .any(|l| l.account_kind == "education"),
        "education subtypes must NEVER have seeded caps"
    );

    // User can edit the starter limit and acknowledge the notice; re-seeding never overwrites edits.
    book.upsert_contribution_limit(UpsertContributionLimit {
        person_id: p1_id,
        subtype_id: roth_limit.subtype_id,
        tax_year: 2026,
        limit_amount: 700_000,
        note: Some("qa-verify-custom-cap".to_string()),
    })
    .unwrap();
    book.acknowledge_contribution_starter_notice(2026).unwrap();
    book.seed_starter_contribution_limits(2026).unwrap();
    let after_reseed = book.contributions_overview(2026).unwrap();
    assert!(!after_reseed.starter_notice_visible);
    let edited_roth = after_reseed
        .limits
        .iter()
        .find(|l| l.person_id == p1_id && l.subtype_code == "roth_ira")
        .unwrap();
    assert_eq!(edited_roth.limit_amount, 700_000);
    assert!(!edited_roth.seeded);

    // Two Roth IRA accounts owned by Person 1 (second one joint with Person 2 -> counts for primary owner p1!).
    let roth1 = create_ret_edu_account(&mut book, "qa-verify-roth-1", "retirement", "roth_ira", p1_id, vec![]);
    let roth2 = create_ret_edu_account(&mut book, "qa-verify-roth-2", "retirement", "roth_ira", p1_id, vec![p2_id]);

    // Post $3,000 employee to roth1, $2,000 employee to roth2.
    let e1 = book
        .add_contribution_entry(NewContributionEntry {
            account_id: roth1,
            contributed_on: Date::from_ymd(2026, 2, 10),
            tax_year: 2026,
            amount: 300_000,
            source: "employee".to_string(),
            notes: None,
        })
        .unwrap();
    assert!(!e1.over_limit);
    assert_eq!(e1.shared_remaining_room_minor, Some(400_000));

    let e2 = book
        .add_contribution_entry(NewContributionEntry {
            account_id: roth2,
            contributed_on: Date::from_ymd(2026, 4, 10),
            tax_year: 2026,
            amount: 200_000,
            source: "employee".to_string(),
            notes: None,
        })
        .unwrap();
    assert!(!e2.over_limit);
    assert_eq!(e2.shared_remaining_room_minor, Some(200_000));

    // Employer & rollover contributions DO NOT consume employee room!
    book.add_contribution_entry(NewContributionEntry {
        account_id: roth1,
        contributed_on: Date::from_ymd(2026, 5, 1),
        tax_year: 2026,
        amount: 100_000,
        source: "employer".to_string(),
        notes: None,
    })
    .unwrap();
    book.add_contribution_entry(NewContributionEntry {
        account_id: roth1,
        contributed_on: Date::from_ymd(2026, 5, 2),
        tax_year: 2026,
        amount: 500_000,
        source: "rollover".to_string(),
        notes: None,
    })
    .unwrap();

    // Retirement register shows each account's OWN YTD posting and the EXACT SAME shared remainder!
    let ret_rows = book
        .list_retirement_and_education(RegisterFilter::default())
        .unwrap();
    let r1 = ret_rows.iter().find(|r| r.account.id == roth1).unwrap();
    let r2 = ret_rows.iter().find(|r| r.account.id == roth2).unwrap();
    assert_eq!(r1.ytd_employee_contributions_minor, 300_000);
    assert_eq!(r2.ytd_employee_contributions_minor, 200_000);
    assert_eq!(r1.shared_owner_room_minor, Some(200_000));
    assert_eq!(r2.shared_owner_room_minor, Some(200_000));

    // Contributions overview room row aggregates both accounts under (p1, roth_ira, 2026).
    let overview = book.contributions_overview(2026).unwrap();
    let roth_room = overview
        .rooms
        .iter()
        .find(|r| r.person_id == p1_id && r.subtype_code == "roth_ira")
        .unwrap();
    assert_eq!(roth_room.employee_used_minor, 500_000);
    assert_eq!(roth_room.employer_total_minor, 100_000);
    assert_eq!(roth_room.rollover_total_minor, 500_000);
    assert_eq!(roth_room.remaining_room_minor, Some(200_000));
    assert_eq!(roth_room.accounts.len(), 2);

    // Budget fact panel also receives live YTD, annual limit, and shared remaining room!
    let budget = book.budget_view(2026, 6).unwrap();
    let bf1 = budget
        .contribution_facts
        .iter()
        .find(|f| f.account_id == roth1)
        .unwrap();
    let bf2 = budget
        .contribution_facts
        .iter()
        .find(|f| f.account_id == roth2)
        .unwrap();
    assert_eq!(bf1.ytd_employee_minor, Some(300_000));
    assert_eq!(bf2.ytd_employee_minor, Some(200_000));
    assert_eq!(bf1.annual_limit_minor, Some(700_000));
    assert_eq!(bf1.shared_remaining_room_minor, Some(200_000));
    assert_eq!(bf2.shared_remaining_room_minor, Some(200_000));
    assert!(!bf1.over_limit);
}

#[test]
fn user_added_subtype_keeps_independent_remainder_and_education_has_no_seeded_cap() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, p1_id, p2_id) = open_contrib_book(today);

    let custom_sub = book
        .add_account_subtype("retirement", "solo_401k", "Solo 401(k)")
        .unwrap();
    let roth = create_ret_edu_account(&mut book, "qa-verify-roth", "retirement", "roth_ira", p1_id, vec![]);
    let solo = create_ret_edu_account(&mut book, "qa-verify-solo", "retirement", "solo_401k", p1_id, vec![]);
    let edu529 = create_ret_edu_account(&mut book, "qa-verify-529", "education", "529", p1_id, vec![]);

    // Set custodian & beneficiary (p2) on 529 -> must NOT affect p2's room!
    book.set_retirement_education_detail(RetirementEducationDetailInput {
        account_id: edu529,
        account_number: None,
        clear_account_number: false,
        last4: None,
        custodian_person_id: Some(p2_id),
        accepts_employer_contributions: false,
    })
    .unwrap();
    book.set_account_beneficiaries(
        edu529,
        vec![BeneficiaryInput {
            person_id: p2_id,
            percent_bps: Some(10_000),
        }],
    )
    .unwrap();

    // Initially custom subtype and 529 have NO room calculation (no seeded limit).
    let ret_before = book
        .list_retirement_and_education(RegisterFilter::default())
        .unwrap();
    assert_eq!(
        ret_before
            .iter()
            .find(|r| r.account.id == solo)
            .unwrap()
            .shared_owner_room_minor,
        None
    );
    assert_eq!(
        ret_before
            .iter()
            .find(|r| r.account.id == edu529)
            .unwrap()
            .shared_owner_room_minor,
        None
    );

    // Set explicit limits for custom subtype ($10,000) and 529 ($5,000 for p1 and $5,000 for p2).
    book.upsert_contribution_limit(UpsertContributionLimit {
        person_id: p1_id,
        subtype_id: custom_sub.id,
        tax_year: 2026,
        limit_amount: 1_000_000,
        note: None,
    })
    .unwrap();
    let sub_529 = book
        .list_account_subtypes(Some("education"))
        .unwrap()
        .into_iter()
        .find(|s| s.code == "529")
        .unwrap();
    book.upsert_contribution_limit(UpsertContributionLimit {
        person_id: p1_id,
        subtype_id: sub_529.id,
        tax_year: 2026,
        limit_amount: 500_000,
        note: Some("State cap".to_string()),
    })
    .unwrap();
    book.upsert_contribution_limit(UpsertContributionLimit {
        person_id: p2_id,
        subtype_id: sub_529.id,
        tax_year: 2026,
        limit_amount: 500_000,
        note: Some("State cap".to_string()),
    })
    .unwrap();

    // Post $4,000 to solo_401k, $1,000 to roth_ira, $2,000 to 529.
    book.add_contribution_entry(NewContributionEntry {
        account_id: solo,
        contributed_on: Date::from_ymd(2026, 3, 1),
        tax_year: 2026,
        amount: 400_000,
        source: "employee".to_string(),
        notes: None,
    })
    .unwrap();
    book.add_contribution_entry(NewContributionEntry {
        account_id: roth,
        contributed_on: Date::from_ymd(2026, 3, 2),
        tax_year: 2026,
        amount: 100_000,
        source: "employee".to_string(),
        notes: None,
    })
    .unwrap();
    book.add_contribution_entry(NewContributionEntry {
        account_id: edu529,
        contributed_on: Date::from_ymd(2026, 3, 3),
        tax_year: 2026,
        amount: 200_000,
        source: "employee".to_string(),
        notes: None,
    })
    .unwrap();

    let ret_after = book
        .list_retirement_and_education(RegisterFilter::default())
        .unwrap();
    assert_eq!(
        ret_after
            .iter()
            .find(|r| r.account.id == solo)
            .unwrap()
            .shared_owner_room_minor,
        Some(600_000),
        "user-added subtype keeps its own independent remainder"
    );
    assert_eq!(
        ret_after
            .iter()
            .find(|r| r.account.id == roth)
            .unwrap()
            .shared_owner_room_minor,
        Some(650_000),
        "roth_ira keeps its own independent remainder (750k - 100k)"
    );
    assert_eq!(
        ret_after
            .iter()
            .find(|r| r.account.id == edu529)
            .unwrap()
            .shared_owner_room_minor,
        Some(300_000),
        "529 consumes primary owner p1 room"
    );

    // Confirm custodian/beneficiary p2's 529 room is completely untouched ($5,000 remaining).
    let overview = book.contributions_overview(2026).unwrap();
    let p2_529 = overview
        .rooms
        .iter()
        .find(|r| r.person_id == p2_id && r.subtype_code == "529")
        .unwrap();
    assert_eq!(p2_529.employee_used_minor, 0);
    assert_eq!(p2_529.remaining_room_minor, Some(500_000));
}

#[test]
fn over_limit_contribution_is_stored_and_marked_over_and_person_in_use() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, p1_id, _p2_id) = open_contrib_book(today);

    let roth = create_ret_edu_account(&mut book, "qa-verify-roth-over", "retirement", "roth_ira", p1_id, vec![]);
    let sub_roth = book
        .list_account_subtypes(Some("retirement"))
        .unwrap()
        .into_iter()
        .find(|s| s.code == "roth_ira")
        .unwrap();

    book.upsert_contribution_limit(UpsertContributionLimit {
        person_id: p1_id,
        subtype_id: sub_roth.id,
        tax_year: 2026,
        limit_amount: 700_000,
        note: None,
    })
    .unwrap();

    // 90% threshold ($6,300 of $7,000): at_90_percent = true, not over.
    let e_90 = book
        .add_contribution_entry(NewContributionEntry {
            account_id: roth,
            contributed_on: Date::from_ymd(2026, 4, 1),
            tax_year: 2026,
            amount: 630_000,
            source: "employee".to_string(),
            notes: None,
        })
        .unwrap();
    assert!(!e_90.over_limit);
    assert_eq!(e_90.shared_remaining_room_minor, Some(70_000));

    let ov90 = book.contributions_overview(2026).unwrap();
    let room90 = ov90
        .rooms
        .iter()
        .find(|r| r.person_id == p1_id && r.subtype_code == "roth_ira")
        .unwrap();
    assert!(room90.at_90_percent);
    assert!(!room90.at_100_percent);
    assert!(!room90.over_limit);

    // Contribution past the limit (+$1,200 -> $7,500 vs $7,000) IS stored and marked over!
    let e_over = book
        .add_contribution_entry(NewContributionEntry {
            account_id: roth,
            contributed_on: Date::from_ymd(2026, 5, 1),
            tax_year: 2026,
            amount: 120_000,
            source: "employee".to_string(),
            notes: Some("qa-verify-over-limit".to_string()),
        })
        .unwrap();
    assert!(e_over.over_limit);
    assert_eq!(e_over.shared_remaining_room_minor, Some(-50_000));

    let ov_over = book.contributions_overview(2026).unwrap();
    let room_over = ov_over
        .rooms
        .iter()
        .find(|r| r.person_id == p1_id && r.subtype_code == "roth_ira")
        .unwrap();
    assert!(room_over.at_90_percent);
    assert!(room_over.at_100_percent);
    assert!(room_over.over_limit);
    assert_eq!(room_over.remaining_room_minor, Some(-50_000));
    assert_eq!(ov_over.entries.len(), 2);

    // Budget fact panel reflects over_limit == true and negative remainder.
    let budget = book.budget_view(2026, 6).unwrap();
    let bf = budget
        .contribution_facts
        .iter()
        .find(|f| f.account_id == roth)
        .unwrap();
    assert!(bf.over_limit);
    assert_eq!(bf.shared_remaining_room_minor, Some(-50_000));

    // A person referenced only by a contribution_limit cannot be deleted (PersonInUse).
    let p3_id = book
        .run_txn(|tx| {
            let p = tx.insert(
                "person",
                json_row(json!({
                    "legal_name": "qa-verify-limit-only-legal",
                    "preferred_name": "qa-verify-limit-only",
                    "kind": "adult",
                    "archived": false
                })),
            )?;
            Ok(p.values.get("id").and_then(Value::as_i64).unwrap())
        })
        .unwrap();
    book.upsert_contribution_limit(UpsertContributionLimit {
        person_id: p3_id,
        subtype_id: sub_roth.id,
        tax_year: 2026,
        limit_amount: 700_000,
        note: None,
    })
    .unwrap();
    let del_p3 = book.run_txn(|tx| tx.delete("person", &json!(p3_id)));
    assert_eq!(del_p3.err(), Some(BookError::PersonInUse));
}

#[test]
fn scoped_contribution_limit_and_entry_mutations_match_overview_across_sibling_accounts() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, p1_id, p2_id) = open_contrib_book(today);

    let roth_a = create_ret_edu_account(&mut book, "Roth A", "retirement", "roth_ira", p1_id, vec![p2_id]);
    let roth_b = create_ret_edu_account(&mut book, "Roth B", "retirement", "roth_ira", p1_id, vec![]);
    let sub_roth = book
        .list_account_subtypes(Some("retirement"))
        .unwrap()
        .into_iter()
        .find(|s| s.code == "roth_ira")
        .unwrap();

    // Upsert limit insert + update returns exact ContributionLimitRow without full context scan.
    let lim1 = book
        .upsert_contribution_limit(UpsertContributionLimit {
            person_id: p1_id,
            subtype_id: sub_roth.id,
            tax_year: 2026,
            limit_amount: 700_000,
            note: Some("  custom cap  ".to_string()),
        })
        .unwrap();
    assert_eq!(lim1.person_name, "qa-verify-owner");
    assert_eq!(lim1.subtype_code, "roth_ira");
    assert_eq!(lim1.note.as_deref(), Some("custom cap"));
    assert!(!lim1.seeded);

    let lim2 = book
        .upsert_contribution_limit(UpsertContributionLimit {
            person_id: p1_id,
            subtype_id: sub_roth.id,
            tax_year: 2026,
            limit_amount: 750_000,
            note: None,
        })
        .unwrap();
    assert_eq!(lim2.id, lim1.id);
    assert_eq!(lim2.version, lim1.version + 1);
    assert_eq!(lim2.limit_amount, 750_000);
    assert_eq!(lim2.note, None);

    // Add entry on Roth A, then add & update entry on sibling Roth B: shared room aggregates both!
    let e_a = book
        .add_contribution_entry(NewContributionEntry {
            account_id: roth_a,
            contributed_on: Date::from_ymd(2026, 2, 1),
            tax_year: 2026,
            amount: 400_000,
            source: "employee".to_string(),
            notes: None,
        })
        .unwrap();
    assert_eq!(e_a.shared_remaining_room_minor, Some(350_000));
    assert!(!e_a.over_limit);

    let e_b = book
        .add_contribution_entry(NewContributionEntry {
            account_id: roth_b,
            contributed_on: Date::from_ymd(2026, 3, 1),
            tax_year: 2026,
            amount: 300_000,
            source: "employee".to_string(),
            notes: None,
        })
        .unwrap();
    assert_eq!(e_b.shared_remaining_room_minor, Some(50_000));
    assert!(!e_b.over_limit);

    let e_b_updated = book
        .update_contribution_entry(UpdateContributionEntry {
            id: e_b.id,
            expected_version: e_b.version,
            account_id: roth_b,
            contributed_on: Date::from_ymd(2026, 3, 15),
            tax_year: 2026,
            amount: 450_000,
            source: "employee".to_string(),
            notes: Some("bumped".to_string()),
        })
        .unwrap();
    assert_eq!(e_b_updated.shared_remaining_room_minor, Some(-100_000));
    assert!(e_b_updated.over_limit);
    assert_eq!(
        e_b_updated.primary_owner_name.as_deref(),
        Some("qa-verify-owner")
    );

    let overview = book.contributions_overview(2026).unwrap();
    assert_eq!(
        overview.entries.iter().find(|e| e.id == e_b_updated.id),
        Some(&e_b_updated)
    );
    assert_eq!(
        overview.limits.iter().find(|l| l.id == lim2.id),
        Some(&lim2)
    );
}
