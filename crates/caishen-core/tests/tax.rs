use caishen_core::*;
use serde_json::{json, Map, Value};

fn json_row(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        _ => panic!("expected JSON object row"),
    }
}

fn open_tax_book(today: Date) -> (tempfile::TempDir, Book, i64, i64) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("qa-verify-tax");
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

    let p = book
        .create_person(NewPerson {
            legal_name: "qa-verify-tax-adult-legal".to_string(),
            preferred_name: "qa-verify-tax-adult".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();

    let checking = book
        .create_account(NewAccount {
            name: "qa-verify-tax-checking".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: p.id,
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

    (dir, book, p.id, checking.id)
}

#[test]
fn empty_amount_due_is_not_settled_and_unlinked_payment_skips_it() {
    let today = Date::from_ymd(2026, 5, 1);
    let (_dir, mut book, _person_id, checking_id) = open_tax_book(today);

    // Create household-joint 2026 tax year with starter US estimated-tax calendar.
    let ty = book
        .create_tax_year(NewTaxYear {
            year: 2026,
            person_id: None,
            label: Some("qa-verify-2026-federal".to_string()),
            seed_us_quarterly: true,
            notes: None,
        })
        .unwrap();

    assert_eq!(ty.installments.len(), 4);
    assert_eq!(ty.installments[0].due_date, Date::from_ymd(2026, 4, 15));
    assert_eq!(ty.installments[1].due_date, Date::from_ymd(2026, 6, 15));
    assert_eq!(ty.installments[2].due_date, Date::from_ymd(2026, 9, 15));
    assert_eq!(ty.installments[3].due_date, Date::from_ymd(2027, 1, 15));
    for inst in &ty.installments {
        assert_eq!(inst.amount_due, None, "starter amounts start empty (unknown)");
        assert_eq!(inst.remainder_minor, None);
        assert!(!inst.settled, "empty amount due is NOT settled");
    }
    assert!(ty.has_unknown_installments);
    assert_eq!(ty.total_due_minor, None);
    assert_eq!(ty.remaining_due_minor, None);

    // Set Q1 = $1,000, leave Q2 unknown (None), set Q3 = $1,000, Q4 = $1,000.
    for idx in [0usize, 2, 3] {
        let inst = &ty.installments[idx];
        book.update_tax_installment(UpdateTaxInstallment {
            id: inst.id,
            expected_version: inst.version,
            period_label: inst.period_label.clone(),
            due_date: inst.due_date,
            amount_due: Some(100_000),
            notes: None,
        })
        .unwrap();
    }

    // Unlinked payment: $1,500.00 tax paid to IRS + $20.00 processor fee on top -> $1,520.00 charged!
    let pay = book
        .add_tax_payment(NewTaxPayment {
            tax_year_id: ty.id,
            installment_id: None,
            paid_on: Date::from_ymd(2026, 4, 10),
            amount: 150_000,
            processor_fee: 2_000,
            method_account_id: Some(checking_id),
            processor_name: Some("qa-verify-pay1040".to_string()),
            site_url: Some("https://pay1040.example.invalid".to_string()),
            confirmation_number: Some("CONF-SECRET-1111".to_string()),
            eft_number: Some("EFT-SECRET-2222".to_string()),
            notes: None,
        })
        .unwrap();
    assert_eq!(pay.amount, 150_000);
    assert_eq!(pay.net_minor, 150_000);
    assert_eq!(pay.processor_fee, 2_000);
    assert_eq!(pay.total_charged_minor, 152_000);

    let updated = book.get_tax_year(ty.id).unwrap();
    // Fees sit ON TOP of tax paid: full $1,500 credits IRS, $20 fee, $1,520 total out-of-pocket.
    assert_eq!(updated.total_gross_paid_minor, 152_000);
    assert_eq!(updated.total_fees_minor, 2_000);
    assert_eq!(updated.total_net_paid_minor, 150_000);
    // Q1 settled (100_000), Q2 skipped (unknown, not settled), Q3 gets 50_000 spill (50_000 remaining).
    assert_eq!(updated.installments[0].allocated_net_minor, 100_000);
    assert_eq!(updated.installments[0].remainder_minor, Some(0));
    assert!(updated.installments[0].settled);

    assert_eq!(updated.installments[1].amount_due, None);
    assert_eq!(updated.installments[1].allocated_net_minor, 0);
    assert_eq!(updated.installments[1].remainder_minor, None);
    assert!(!updated.installments[1].settled);

    assert_eq!(updated.installments[2].allocated_net_minor, 50_000);
    assert_eq!(updated.installments[2].remainder_minor, Some(50_000));
    assert!(!updated.installments[2].settled);

    assert_eq!(updated.installments[3].allocated_net_minor, 0);
    assert_eq!(updated.installments[3].remainder_minor, Some(100_000));

    // Remaining due for the year stays unknown while Q2 amount_due is unknown.
    assert!(updated.has_unknown_installments);
    assert_eq!(updated.remaining_due_minor, None);
    assert_eq!(updated.year_credit_minor, 0);
}

#[test]
fn year_credit_is_shown_on_year_and_not_negative_remainder_on_last_installment() {
    let today = Date::from_ymd(2026, 5, 1);
    let (_dir, mut book, _person_id, checking_id) = open_tax_book(today);

    let ty = book
        .create_tax_year(NewTaxYear {
            year: 2026,
            person_id: None,
            label: None,
            seed_us_quarterly: true,
            notes: None,
        })
        .unwrap();

    // Fill all 4 installments at $1,000 each -> $4,000 total known due.
    for inst in &ty.installments {
        book.update_tax_installment(UpdateTaxInstallment {
            id: inst.id,
            expected_version: inst.version,
            period_label: inst.period_label.clone(),
            due_date: inst.due_date,
            amount_due: Some(100_000),
            notes: None,
        })
        .unwrap();
    }

    // Pay $4,500.00 tax to IRS with $50.00 fee on top ($4,550.00 charged -> $500 above $4,000 due).
    book.add_tax_payment(NewTaxPayment {
        tax_year_id: ty.id,
        installment_id: None,
        paid_on: Date::from_ymd(2026, 4, 12),
        amount: 450_000,
        processor_fee: 5_000,
        method_account_id: Some(checking_id),
        processor_name: Some("qa-verify-eftps".to_string()),
        site_url: None,
        confirmation_number: None,
        eft_number: None,
        notes: None,
    })
    .unwrap();

    let updated = book.get_tax_year(ty.id).unwrap();
    assert!(!updated.has_unknown_installments);
    assert_eq!(updated.known_due_minor, 400_000);
    assert_eq!(updated.total_due_minor, Some(400_000));
    assert_eq!(updated.total_fees_minor, 5_000);
    assert_eq!(updated.total_net_paid_minor, 450_000);
    assert_eq!(updated.total_gross_paid_minor, 455_000);
    assert_eq!(updated.remaining_due_minor, Some(0));
    assert_eq!(
        updated.year_credit_minor, 50_000,
        "year_credit shown on the year"
    );

    // Every installment has remainder == 0 (NEVER negative on Q4!).
    for inst in &updated.installments {
        assert_eq!(inst.remainder_minor, Some(0));
        assert!(inst.settled);
    }
}

#[test]
fn budget_line_amount_stays_put_when_tax_year_remaining_due_differs_and_pinned_links_surface() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, person_id, checking_id) = open_tax_book(today);

    let ty = book
        .create_tax_year(NewTaxYear {
            year: 2026,
            person_id: None,
            label: Some("qa-verify-2026-est".to_string()),
            seed_us_quarterly: true,
            notes: None,
        })
        .unwrap();

    // Create a monthly budget line linked to tax year 2026 with user amount $200/mo (20_000).
    let tax_line = book
        .create_budget_line(NewBudgetLine {
            name: "qa-verify-estimated-tax".to_string(),
            amount: 20_000,
            amount_kind: "estimate".to_string(),
            cadence: "monthly".to_string(),
            times_per_year: None,
            due_rule_kind: None,
            due_day: None,
            due_date: None,
            pay_from_account_id: Some(checking_id),
            autopay: false,
            url: None,
            category: "tax".to_string(),
            tag: None,
            included: true,
            prepaid_through: None,
            link_kind: Some("tax_year".to_string()),
            linked_account_id: None,
            linked_property_id: None,
            linked_service_id: None,
            linked_policy_ids: Vec::new(),
            linked_tax_year: Some(2026),
            notes: None,
        })
        .unwrap();

    // While installment dues are empty, remaining due is unknown and budget_line.amount stays 20_000.
    let june_unknown = book.budget_view(2026, 6).unwrap();
    let line_unknown = june_unknown
        .lines
        .iter()
        .find(|l| l.id == tax_line.id)
        .unwrap();
    assert_eq!(line_unknown.amount, 20_000);
    assert_eq!(line_unknown.tax_remaining_due_minor, None);
    // From 2026-06 to 2027-01 inclusive = 8 months!
    assert_eq!(line_unknown.tax_months_left, Some(8));

    // Fill all 4 installments to $1,000 each ($4,000) and pay $1,600 net -> $2,400 remaining over 8 months = $300/mo!
    for inst in &ty.installments {
        book.update_tax_installment(UpdateTaxInstallment {
            id: inst.id,
            expected_version: inst.version,
            period_label: inst.period_label.clone(),
            due_date: inst.due_date,
            amount_due: Some(100_000),
            notes: None,
        })
        .unwrap();
    }
    book.add_tax_payment(NewTaxPayment {
        tax_year_id: ty.id,
        installment_id: None,
        paid_on: Date::from_ymd(2026, 4, 15),
        amount: 160_000,
        processor_fee: 0,
        method_account_id: Some(checking_id),
        processor_name: None,
        site_url: None,
        confirmation_number: None,
        eft_number: None,
        notes: None,
    })
    .unwrap();

    // Pinned link (e.g. 1098-T college form portal) surfaces in tax year AND Budget links panel!
    let link = NewPinnedLink {
        label: "qa-verify-1098-T-portal".to_string(),
        url: "https://1098t.example.invalid".to_string(),
        tax_year_id: Some(ty.id),
        person_id: Some(person_id),
        notes: Some("qa-verify-student-form".to_string()),
    };
    let invalid = BookError::InvalidConstraint(ConstraintKind::Validation);
    assert_eq!(book.create_pinned_link(NewPinnedLink {
        url: "javascript:test".into(), ..link.clone()
    }).unwrap_err(), invalid);
    let saved = book.create_pinned_link(link).unwrap();
    assert_eq!(book.update_pinned_link(UpdatePinnedLink {
        id: saved.id, expected_version: saved.version, label: saved.label, url: "file:///test".into(),
        tax_year_id: saved.tax_year_id, person_id: saved.person_id, notes: None,
    }).unwrap_err(), invalid);

    let june_known = book.budget_view(2026, 6).unwrap();
    let line_known = june_known
        .lines
        .iter()
        .find(|l| l.id == tax_line.id)
        .unwrap();
    assert_eq!(
        line_known.amount, 20_000,
        "budget line amount MUST stay put when tax year shows different remaining due"
    );
    assert_eq!(line_known.tax_remaining_due_minor, Some(240_000));
    assert_eq!(line_known.tax_months_left, Some(8));
    assert_eq!(line_known.source_monthly_minor, Some(30_000));
    assert!(line_known.source_differs);
    assert!(june_known
        .links
        .iter()
        .any(|l| l.url == "https://1098t.example.invalid" && l.label == "qa-verify-1098-T-portal"));
}

#[test]
fn confirmation_and_eft_are_secret_non_indexable_revealable_and_person_in_use() {
    let today = Date::from_ymd(2026, 5, 1);
    let (_dir, mut book, _person_id, checking_id) = open_tax_book(today);

    let p_tax = book
        .run_txn(|tx| {
            let p = tx.insert(
                "person",
                json_row(json!({
                    "legal_name": "qa-verify-tax-only-legal",
                    "preferred_name": "qa-verify-tax-only",
                    "kind": "adult",
                    "archived": false
                })),
            )?;
            Ok(p.values.get("id").and_then(Value::as_i64).unwrap())
        })
        .unwrap();

    let ty = book
        .create_tax_year(NewTaxYear {
            year: 2026,
            person_id: Some(p_tax),
            label: None,
            seed_us_quarterly: true,
            notes: None,
        })
        .unwrap();

    let pay = book
        .add_tax_payment(NewTaxPayment {
            tax_year_id: ty.id,
            installment_id: Some(ty.installments[0].id),
            paid_on: Date::from_ymd(2026, 4, 15),
            amount: 100_000,
            processor_fee: 0,
            method_account_id: Some(checking_id),
            processor_name: Some("qa-verify-irs-direct".to_string()),
            site_url: None,
            confirmation_number: Some("SECRET-CONF-889900".to_string()),
            eft_number: Some("SECRET-EFT-776655".to_string()),
            notes: None,
        })
        .unwrap();

    assert!(pay.has_confirmation_number);
    assert!(pay.has_eft_number);

    assert_eq!(
        book.reveal_secret("tax_payment", pay.id, "confirmation_number")
            .unwrap(),
        Some("SECRET-CONF-889900".to_string())
    );
    assert_eq!(
        book.reveal_secret("tax_payment", pay.id, "eft_number")
            .unwrap(),
        Some("SECRET-EFT-776655".to_string())
    );

    // Secrets NEVER appear in search and are rejected by RegisterFilter.
    assert!(book.search("SECRET-CONF-889900").unwrap().is_empty());
    assert!(book.search("SECRET-EFT-776655").unwrap().is_empty());
    assert_eq!(
        RegisterFilter::validate_field("tax_payment", "confirmation_number"),
        Err(BookError::SecretFieldNotFilterable)
    );
    assert_eq!(
        RegisterFilter::validate_field("tax_payment", "eft_number"),
        Err(BookError::SecretFieldNotFilterable)
    );

    // Deleting a person referenced by tax_year fails with PersonInUse.
    let del_person = book.run_txn(|tx| tx.delete("person", &json!(p_tax)));
    assert_eq!(del_person.err(), Some(BookError::PersonInUse));
}

#[test]
fn tax_single_record_mutations_resolve_names_and_labels_accurately() {
    let today = Date::from_ymd(2026, 5, 1);
    let (_dir, mut book, person_id, checking_id) = open_tax_book(today);

    let ty = book
        .create_tax_year(NewTaxYear {
            year: 2026,
            person_id: Some(person_id),
            label: Some("2026 Personal".to_string()),
            seed_us_quarterly: true,
            notes: None,
        })
        .unwrap();
    assert_eq!(ty.person_name.as_deref(), Some("qa-verify-tax-adult"));
    assert_eq!(ty.installments.len(), 4);

    let pay = book
        .add_tax_payment(NewTaxPayment {
            tax_year_id: ty.id,
            installment_id: Some(ty.installments[0].id),
            paid_on: Date::from_ymd(2026, 4, 15),
            amount: 50_000,
            processor_fee: 1_000,
            method_account_id: Some(checking_id),
            processor_name: Some("EFTPS".to_string()),
            site_url: None,
            confirmation_number: Some("C-1".to_string()),
            eft_number: None,
            notes: None,
        })
        .unwrap();
    assert_eq!(pay.installment_label.as_deref(), Some("Q1"));
    assert_eq!(
        pay.method_account_name.as_deref(),
        Some("qa-verify-tax-checking")
    );
    assert_eq!(pay.amount, 50_000);
    assert_eq!(pay.net_minor, 50_000);
    assert_eq!(pay.processor_fee, 1_000);
    assert_eq!(pay.total_charged_minor, 51_000);
    assert!(pay.has_confirmation_number);

    let updated_pay = book
        .update_tax_payment(UpdateTaxPayment {
            id: pay.id,
            expected_version: pay.version,
            installment_id: Some(ty.installments[1].id),
            paid_on: Date::from_ymd(2026, 6, 15),
            amount: 60_000,
            processor_fee: 2_000,
            method_account_id: Some(checking_id),
            processor_name: Some("EFTPS".to_string()),
            site_url: None,
            confirmation_number: None,
            clear_confirmation_number: true,
            eft_number: Some("E-2".to_string()),
            clear_eft_number: false,
            notes: None,
        })
        .unwrap();
    assert_eq!(updated_pay.installment_label.as_deref(), Some("Q2"));
    assert_eq!(
        updated_pay.method_account_name.as_deref(),
        Some("qa-verify-tax-checking")
    );
    assert_eq!(updated_pay.amount, 60_000);
    assert_eq!(updated_pay.net_minor, 60_000);
    assert_eq!(updated_pay.processor_fee, 2_000);
    assert_eq!(updated_pay.total_charged_minor, 62_000);
    assert!(!updated_pay.has_confirmation_number);
    assert!(updated_pay.has_eft_number);

    let link = book
        .create_pinned_link(NewPinnedLink {
            label: "IRS Portal".to_string(),
            url: "https://irs.example.invalid".to_string(),
            tax_year_id: Some(ty.id),
            person_id: Some(person_id),
            notes: None,
        })
        .unwrap();
    assert_eq!(link.person_name.as_deref(), Some("qa-verify-tax-adult"));

    let updated_link = book
        .update_pinned_link(UpdatePinnedLink {
            id: link.id,
            expected_version: link.version,
            label: "IRS Direct".to_string(),
            url: "https://irs-direct.example.invalid".to_string(),
            tax_year_id: Some(ty.id),
            person_id: None,
            notes: None,
        })
        .unwrap();
    assert_eq!(updated_link.person_name, None);
    assert_eq!(book.get_tax_year(ty.id).unwrap().pinned_links.len(), 1);
}

#[test]
fn processor_fee_sits_on_top_of_tax_paid_across_tax_budget_and_agenda() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, mut book, _person_id, checking_id) = open_tax_book(today);

    let ty = book
        .create_tax_year(NewTaxYear {
            year: 2026,
            person_id: None,
            label: Some("qa-verify-2026-irs-fee-on-top".to_string()),
            seed_us_quarterly: true,
            notes: None,
        })
        .unwrap();

    // Set every quarterly installment to $6,000 ($24,000 total year due).
    for inst in &ty.installments {
        book.update_tax_installment(UpdateTaxInstallment {
            id: inst.id,
            expected_version: inst.version,
            period_label: inst.period_label.clone(),
            due_date: inst.due_date,
            amount_due: Some(600_000),
            notes: None,
        })
        .unwrap();
    }

    // Pay $6,000.00 tax to IRS for Q1 with $105.00 card processor fee ON TOP ($6,105.00 charged).
    let pay = book
        .add_tax_payment(NewTaxPayment {
            tax_year_id: ty.id,
            installment_id: Some(ty.installments[0].id),
            paid_on: Date::from_ymd(2026, 4, 1),
            amount: 600_000,
            processor_fee: 10_500,
            method_account_id: Some(checking_id),
            processor_name: Some("Pay1040".to_string()),
            site_url: None,
            confirmation_number: None,
            eft_number: None,
            notes: None,
        })
        .unwrap();
    assert_eq!(pay.amount, 600_000, "IRS tax paid must be full $6,000");
    assert_eq!(pay.net_minor, 600_000, "IRS credit must NEVER subtract processor fee");
    assert_eq!(pay.processor_fee, 10_500, "processor fee must be $105");
    assert_eq!(pay.total_charged_minor, 610_500, "total out-of-pocket must be $6,105");

    let refreshed = book.get_tax_year(ty.id).unwrap();
    assert_eq!(refreshed.total_net_paid_minor, 600_000);
    assert_eq!(refreshed.total_fees_minor, 10_500);
    assert_eq!(refreshed.total_gross_paid_minor, 610_500);
    assert_eq!(refreshed.remaining_due_minor, Some(1_800_000));
    assert_eq!(refreshed.payments[0].total_charged_minor, 610_500);

    // Q1 installment ($6,000 due) MUST be fully settled with $0 remaining!
    assert_eq!(refreshed.installments[0].linked_net_minor, 600_000);
    assert_eq!(refreshed.installments[0].allocated_net_minor, 600_000);
    assert_eq!(refreshed.installments[0].remainder_minor, Some(0));
    assert!(refreshed.installments[0].settled);

    // Agenda MUST treat Q1 (due in 14 days <= 21d lead time) as settled, NOT overdue/remaining!
    let agenda = book.agenda(today).unwrap();
    assert!(
        !agenda
            .iter()
            .any(|item| item.kind == AgendaKind::TaxInstallmentDue
                && item.source_id == ty.installments[0].id),
        "Q1 settled by $6,000 tax + $105 fee must not appear as unsettled in Agenda"
    );

    // Budget linked to tax year 2026 MUST credit full $6,000 (remaining due $18,000, NOT $18,105)!
    let line = book
        .create_budget_line(NewBudgetLine {
            name: "qa-verify-tax-reserve".to_string(),
            amount: 180_000,
            amount_kind: "estimate".to_string(),
            cadence: "monthly".to_string(),
            times_per_year: None,
            due_rule_kind: None,
            due_day: None,
            due_date: None,
            pay_from_account_id: Some(checking_id),
            autopay: false,
            url: None,
            category: "tax".to_string(),
            tag: None,
            included: true,
            prepaid_through: None,
            link_kind: Some("tax_year".to_string()),
            linked_account_id: None,
            linked_property_id: None,
            linked_service_id: None,
            linked_policy_ids: Vec::new(),
            linked_tax_year: Some(2026),
            notes: None,
        })
        .unwrap();
    let bgt = book.budget_view(2026, 4).unwrap();
    let bgt_line = bgt.lines.iter().find(|l| l.id == line.id).unwrap();
    assert_eq!(
        bgt_line.tax_remaining_due_minor,
        Some(1_800_000),
        "Budget tax remaining due must credit full $6,000 tax paid"
    );
}
