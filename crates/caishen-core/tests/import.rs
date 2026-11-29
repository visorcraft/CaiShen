use std::path::PathBuf;

use caishen_core::{
    book_schema, Book, BookError, Bucket, Date, ImportRowState, LoginConflictResolution, NewPerson,
    NewPolicy, RegisterFilter, SnapshotOrigin, Staleness,
};

fn fixture_path(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("fixtures")
        .join(name)
}

fn open_empty_migrated_book(today: Date) -> (tempfile::TempDir, Book) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("qa-verify-import-book");
    let mut book = Book::create(
        &path,
        &book_schema(),
        "qa-verify-import-pass-1234",
        "qa-verify-import-pass-1234",
        true,
        "UTC",
    )
    .unwrap();
    book.migrate().unwrap();
    book.set_today_override(Some(today));
    (dir, book)
}

#[test]
fn preview_and_commit_xlsx_enforces_classification_conflict_atomicity_and_all_spec_rules() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, mut book) = open_empty_migrated_book(today);
    let xlsx = fixture_path("qa-verify-household.xlsx");

    let plan = book.preview_import(&xlsx).expect("preview xlsx");
    assert_eq!(plan.source_file_name, "qa-verify-household.xlsx");

    // 1. Unclassified rows MUST surface as NeedsKind { suggestion } and block commit_import.
    let needs_kind_indices: Vec<usize> = plan
        .rows
        .iter()
        .filter_map(|r| matches!(r.state, ImportRowState::NeedsKind { .. }).then_some(r.row_index))
        .collect();
    assert_eq!(
        needs_kind_indices.len(),
        2,
        "two blank-kind investment rows must require user classification"
    );

    // Committing before classifying MUST fail and write NOTHING.
    assert_eq!(
        book.commit_import(plan.clone()).err(),
        Some(BookError::ImportBlockedUnclassified)
    );
    assert!(book.list_accounts(RegisterFilter::default()).unwrap().is_empty());
    assert!(book.list_people().unwrap().is_empty());

    // 2. Classify row 1 explicitly as brokerage, drop row 2 -> still blocked by Login Conflict!
    let mut resolved_plan = plan.clone();
    resolved_plan
        .assign_kind(needs_kind_indices[0], "brokerage")
        .expect("assign brokerage");
    resolved_plan
        .drop_row(needs_kind_indices[1])
        .expect("drop obsolete row");

    let conflict_keys: Vec<String> = resolved_plan
        .rows
        .iter()
        .filter_map(|r| match &r.state {
            ImportRowState::Conflict { conflict_key, .. } => Some(conflict_key.clone()),
            _ => None,
        })
        .collect();
    assert!(
        !conflict_keys.is_empty(),
        "disagreeing passwords for same (institution, username, owner) must emit Conflict"
    );
    assert_eq!(
        book.commit_import(resolved_plan.clone()).err(),
        Some(BookError::ImportBlockedConflict)
    );
    assert!(book.list_accounts(RegisterFilter::default()).unwrap().is_empty());

    // Resolve conflict by keeping two separate logins.
    resolved_plan.resolve_login_conflict(
        &conflict_keys[0],
        LoginConflictResolution::KeepSeparateLogins,
    );

    // 3. One-transaction atomicity: inject failure on the last insert -> entire import rolls back!
    book.set_fail_last_import_insert(true);
    assert!(book.commit_import(resolved_plan.clone()).is_err());
    // Book MUST match exact pre-import state (0 people, 0 accounts, 0 policies, 0 reports).
    assert!(book.list_people().unwrap().is_empty());
    assert!(book.list_accounts(RegisterFilter::default()).unwrap().is_empty());
    assert!(book.list_policies(None, Some(true)).unwrap().is_empty());
    assert!(book.list_import_reports().unwrap().is_empty());

    // A rolled-back attempt MUST NOT block a second preview or a clean retry!
    let _second_preview = book.preview_import(&xlsx).expect("preview after rollback");
    book.set_fail_last_import_insert(false);
    let report = book
        .commit_import(resolved_plan.clone())
        .expect("commit after clearing failure hook");
    assert_eq!(report.source_file_name, "qa-verify-household.xlsx");
    assert_eq!(report.rows_skipped, 1);
    assert!(report.rows_imported >= 10);
    assert_eq!(report.unallocated_per_snapshot.len(), 1);
    assert_eq!(report.unallocated_per_snapshot[0].unallocated_minor, 500_000);

    // Verify stored import_report matches.
    let reports = book.list_import_reports().unwrap();
    assert_eq!(reports.len(), 1);
    assert_eq!(reports[0].rows_imported, report.rows_imported);
    assert_eq!(reports[0].rows_skipped, 1);

    // 4. Verify each imported entity matches SPEC rules:
    // People: fill colors (#FFFF00) MUST NOT be imported as person color.
    let people = book.list_people().unwrap();
    assert!(people.iter().any(|p| p.preferred_name == "qa-verify-alex"));
    assert!(people.iter().any(|p| p.preferred_name == "qa-verify-jordan"));
    for person in &people {
        assert_ne!(
            person.color.as_deref(),
            Some("#FFFF00"),
            "spreadsheet fill colors must never be imported"
        );
    }

    // Accounts: dropped row NOT inserted; classified row IS brokerage (never auto-other_asset).
    let all_accounts = book
        .list_accounts(RegisterFilter {
            include_closed: true,
            include_entities: Some(true),
            ..Default::default()
        })
        .unwrap();
    assert!(!all_accounts.iter().any(|a| a.name == "qa-verify-drop-me"));
    let mystery = all_accounts
        .iter()
        .find(|a| a.name == "qa-verify-mystery-holding")
        .expect("classified row inserted");
    assert_eq!(mystery.kind, "brokerage");
    assert_ne!(mystery.kind, "other_asset");

    // Foreign-currency bank row on investments sheet MUST be a cash account (checking, bucket=cash), NOT an investment!
    let eur_bank = all_accounts
        .iter()
        .find(|a| a.name == "qa-verify-eur-bank")
        .expect("foreign currency bank account");
    assert_eq!(eur_bank.kind, "checking");
    assert_eq!(eur_bank.bucket, Bucket::Cash);
    assert_eq!(eur_bank.currency, "EUR");
    assert_eq!(eur_bank.balance_minor, Some(1_000_000));

    // Dash / em-dash balances MUST stay None (unknown), NEVER 0!
    let blank_card = all_accounts
        .iter()
        .find(|a| a.name == "qa-verify-blank-card")
        .expect("blank card");
    assert_eq!(blank_card.balance_minor, None);
    assert_eq!(blank_card.staleness, Staleness::Unknown);
    assert!(blank_card.business);

    let savings = all_accounts
        .iter()
        .find(|a| a.name == "qa-verify-savings")
        .expect("savings");
    assert_eq!(savings.balance_minor, None);
    assert_eq!(savings.staleness, Staleness::Unknown);

    // Card Score cell: lands in secret_note (NOT notes!), obvious FICO pattern inserts credit_score,
    // PIN-shaped tokens ("4821", "1357") NEVER become card_extras.pin!
    let cards = book
        .list_cards(RegisterFilter {
            include_closed: true,
            include_entities: Some(true),
            ..Default::default()
        })
        .unwrap();
    let travel_card = cards
        .iter()
        .find(|c| c.account.name == "qa-verify-travel-card")
        .expect("travel card");
    assert_eq!(travel_card.account.balance_minor, Some(125_000));
    assert_eq!(
        travel_card.account.notes.as_deref(),
        Some("Travel perks, keep open")
    );
    assert!(travel_card.account.has_secret_note);
    assert!(!travel_card.has_pin, "PIN-shaped token in Score cell must NOT become card PIN");
    assert!(travel_card.has_full_number);
    assert!(travel_card.has_cvv);
    assert_eq!(travel_card.account.last4.as_deref(), Some("4444"));
    let revealed_score = book
        .reveal_secret("account", travel_card.account.id, "secret_note")
        .unwrap();
    assert_eq!(
        revealed_score.as_deref(),
        Some("FICO 795 on 2026-03-01; min pay $35; pin 4821")
    );
    // Secret note MUST NOT appear in search!
    assert!(book.search("4821").unwrap().is_empty());

    let blank_card_row = cards
        .iter()
        .find(|c| c.account.name == "qa-verify-blank-card")
        .expect("blank card row");
    assert!(!blank_card_row.has_pin, "PIN-shaped token 1357 must NOT become card PIN");

    // Obvious FICO pattern created exactly 1 credit_score row (FICO 795 on 2026-03-01).
    let scores = book.list_credit_scores(None).unwrap();
    assert_eq!(scores.len(), 1);
    assert_eq!(scores[0].bureau, "FICO");
    assert_eq!(scores[0].score, 795);
    assert_eq!(scores[0].recorded_on, Date::from_ymd(2026, 3, 1));

    // Card points became 1 loyalty program named after the card, linked to the card.
    let programs = book.list_loyalty_programs().unwrap();
    assert_eq!(programs.len(), 1);
    assert_eq!(programs[0].name, "qa-verify-travel-card");
    assert_eq!(programs[0].balance, Some(45_000));
    assert_eq!(travel_card.loyalty_program_id, Some(programs[0].id));

    // Login conflict resolved as KeepSeparateLogins -> travel_card & checking share 1 login,
    // blank_card keeps a distinct second login!
    let checking = all_accounts
        .iter()
        .find(|a| a.name == "qa-verify-checking")
        .expect("checking");
    assert!(travel_card.account.login_id.is_some());
    assert_eq!(travel_card.account.login_id, checking.login_id);
    assert!(blank_card.login_id.is_some());
    assert_ne!(travel_card.account.login_id, blank_card.login_id);

    // Net worth history row imported as frozen snapshot with unallocated = 500_000 and NO real_estate bucket.
    let snaps = book.list_snapshots().unwrap();
    assert_eq!(snaps.len(), 1);
    assert_eq!(snaps[0].as_of, Date::from_ymd(2025, 12, 31));
    assert_eq!(snaps[0].origin, SnapshotOrigin::Imported);
    assert!(!snaps[0].revised);
    assert_eq!(snaps[0].unallocated, 500_000);
    assert_eq!(snaps[0].total_minor, 10_500_000);
    assert!(!snaps[0].buckets.iter().any(|(k, _)| k == "real_estate"));

    // Life policy imported as policy (life) WITHOUT unconfirmed cash value (kept in notes).
    let policies = book.list_policies(None, Some(true)).unwrap();
    assert_eq!(policies.len(), 1);
    assert_eq!(policies[0].policy_type, "life");
    assert_eq!(policies[0].cash_value_minor, None);
    assert!(policies[0]
        .notes
        .as_deref()
        .unwrap_or("")
        .contains("15,000"));

    // Budget line, tax payment, and 1098-T pinned link all imported cleanly.
    let budget = book.budget_view(2026, 4).unwrap();
    assert_eq!(budget.lines.len(), 1);
    assert_eq!(budget.lines[0].name, "qa-verify-internet");
    assert_eq!(budget.lines[0].amount, 8_000);

    let tax_years = book.list_tax_years().unwrap();
    assert_eq!(tax_years.len(), 1);
    assert_eq!(tax_years[0].payments.len(), 1);
    assert_eq!(tax_years[0].payments[0].amount, 250_000);
    assert_eq!(tax_years[0].payments[0].processor_fee, 5_000);
    let links = book.list_pinned_links(None).unwrap();
    assert_eq!(links.len(), 1);
    assert_eq!(links[0].label, "qa-verify-1098-T");

    // 5. Re-running commit_import on a book with a committed import MUST be refused!
    assert_eq!(
        book.commit_import(resolved_plan).err(),
        Some(BookError::ImportAlreadyPopulated)
    );
}

#[test]
fn ods_import_works_and_conflict_resolution_can_merge_into_one_login() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, mut book) = open_empty_migrated_book(today);
    let ods = fixture_path("qa-verify-household.ods");

    let mut plan = book.preview_import(&ods).expect("preview ods");
    assert_eq!(plan.source_file_name, "qa-verify-household.ods");

    let needs_kind_indices: Vec<usize> = plan
        .rows
        .iter()
        .filter_map(|r| matches!(r.state, ImportRowState::NeedsKind { .. }).then_some(r.row_index))
        .collect();
    assert_eq!(needs_kind_indices.len(), 2);
    plan.drop_row(needs_kind_indices[0]).unwrap();
    plan.drop_row(needs_kind_indices[1]).unwrap();

    let conflict_key = plan
        .rows
        .iter()
        .find_map(|r| match &r.state {
            ImportRowState::Conflict { conflict_key, .. } => Some(conflict_key.clone()),
            _ => None,
        })
        .expect("ods login conflict");
    // Resolve conflict into ONE merged login using chosen password.
    plan.resolve_login_conflict(
        &conflict_key,
        LoginConflictResolution::UsePassword {
            password: "qa-chosen-merged-pass".to_string(),
        },
    );

    let report = book.commit_import(plan).expect("commit ods");
    assert_eq!(report.rows_skipped, 2);

    let all_accounts = book
        .list_accounts(RegisterFilter {
            include_closed: true,
            include_entities: Some(true),
            ..Default::default()
        })
        .unwrap();
    let travel = all_accounts
        .iter()
        .find(|a| a.name == "qa-verify-travel-card")
        .unwrap();
    let blank = all_accounts
        .iter()
        .find(|a| a.name == "qa-verify-blank-card")
        .unwrap();
    let checking = all_accounts
        .iter()
        .find(|a| a.name == "qa-verify-checking")
        .unwrap();
    // All three share the single merged login, with the user's chosen password!
    assert_eq!(travel.login_id, blank.login_id);
    assert_eq!(travel.login_id, checking.login_id);
    let pwd = book
        .reveal_secret("login", travel.login_id.unwrap(), "password")
        .unwrap();
    assert_eq!(pwd.as_deref(), Some("qa-chosen-merged-pass"));
}

#[test]
fn populated_book_with_only_person_or_only_policy_refuses_import() {
    let today = Date::from_ymd(2026, 4, 1);
    let xlsx = fixture_path("qa-verify-household.xlsx");

    // Case A: book whose ONLY user-saved row is a person rejects commit_import.
    {
        let (_dir, mut book) = open_empty_migrated_book(today);
        let mut plan = book.preview_import(&xlsx).unwrap();
        for idx in 0..plan.rows.len() {
            if matches!(plan.rows[idx].state, ImportRowState::NeedsKind { .. }) {
                plan.drop_row(idx).unwrap();
            }
        }
        let conflict_keys: Vec<String> = plan
            .rows
            .iter()
            .filter_map(|r| match &r.state {
                ImportRowState::Conflict { conflict_key, .. } => Some(conflict_key.clone()),
                _ => None,
            })
            .collect();
        for k in conflict_keys {
            plan.resolve_login_conflict(&k, LoginConflictResolution::KeepSeparateLogins);
        }

        book.create_person(NewPerson {
            legal_name: "QA Verify Existing".to_string(),
            preferred_name: "qa-verify-existing".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();

        assert_eq!(
            book.commit_import(plan).err(),
            Some(BookError::ImportAlreadyPopulated)
        );
    }

    // Case B: book whose ONLY user-saved row is a policy (no person/account rows) rejects commit_import.
    {
        let (_dir, mut book) = open_empty_migrated_book(today);
        let mut plan = book.preview_import(&xlsx).unwrap();
        for idx in 0..plan.rows.len() {
            if matches!(plan.rows[idx].state, ImportRowState::NeedsKind { .. }) {
                plan.drop_row(idx).unwrap();
            }
        }
        let conflict_keys: Vec<String> = plan
            .rows
            .iter()
            .filter_map(|r| match &r.state {
                ImportRowState::Conflict { conflict_key, .. } => Some(conflict_key.clone()),
                _ => None,
            })
            .collect();
        for k in conflict_keys {
            plan.resolve_login_conflict(&k, LoginConflictResolution::KeepSeparateLogins);
        }

        // Insert a bare policy row directly (zero people, zero accounts) to specifically prove
        // the "only user-saved row is a policy" case from PLAN.md:723!
        book.run_txn(|tx| {
            let mut row = serde_json::Map::new();
            row.insert("policy_type".to_string(), serde_json::Value::from("home"));
            row.insert(
                "carrier_name".to_string(),
                serde_json::Value::from("qa-verify-carrier"),
            );
            row.insert("autopay".to_string(), serde_json::Value::from(false));
            row.insert(
                "cash_value_bucket".to_string(),
                serde_json::Value::from("retirement"),
            );
            row.insert(
                "cash_value_counts_toward_net_worth".to_string(),
                serde_json::Value::from(false),
            );
            row.insert(
                "no_autopay_warning".to_string(),
                serde_json::Value::from(false),
            );
            row.insert("business".to_string(), serde_json::Value::from(false));
            row.insert("version".to_string(), serde_json::Value::from(1));
            tx.insert("policy", row)?;
            Ok(())
        })
        .unwrap();
        assert!(book.list_people().unwrap().is_empty());

        // Also test via create_policy if person existed, while here policy is literally the ONLY row.
        let _unused = std::marker::PhantomData::<NewPolicy>;
        assert_eq!(
            book.commit_import(plan).err(),
            Some(BookError::ImportAlreadyPopulated)
        );
    }
}

#[test]
fn pinned_link_before_tax_payment_in_import_still_links_tax_year() {
    use caishen_core::{
        ImportPinnedLinkPayload, ImportPlan, ImportRow, ImportRowPayload, ImportTaxPaymentPayload,
    };

    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, mut book) = open_empty_migrated_book(today);
    let plan = ImportPlan {
        source_file_name: "tax-order.xlsx".to_string(),
        rows: vec![
            ImportRow {
                row_index: 0,
                sheet_name: "Tax".to_string(),
                source_row: 2,
                state: ImportRowState::Mapped,
                payload: ImportRowPayload::PinnedLink(ImportPinnedLinkPayload {
                    year: Some(2026),
                    label: "1098-T Portal".to_string(),
                    url: "https://portal.example.invalid".to_string(),
                    notes: None,
                }),
            },
            ImportRow {
                row_index: 1,
                sheet_name: "Tax".to_string(),
                source_row: 3,
                state: ImportRowState::Mapped,
                payload: ImportRowPayload::TaxPayment(ImportTaxPaymentPayload {
                    year: 2026,
                    paid_on: Date::from_ymd(2026, 4, 15),
                    amount_minor: 100_000,
                    processor_fee_minor: 0,
                    processor_name: Some("EFTPS".to_string()),
                    confirmation_number: None,
                    eft_number: None,
                    site_url: None,
                    notes: None,
                }),
            },
        ],
    };

    let mut tampered = plan.clone();
    let ImportRowPayload::PinnedLink(link) = &mut tampered.rows[0].payload else { unreachable!() };
    link.url = "javascript:test".into();
    assert_eq!(book.commit_import(tampered).unwrap_err(),
        BookError::InvalidConstraint(caishen_core::ConstraintKind::Validation));
    assert!(book.list_tax_years().unwrap().is_empty());
    let report = book.commit_import(plan).expect("commit tax-order plan");
    assert_eq!(report.rows_imported, 2);

    let tax_years = book.list_tax_years().unwrap();
    assert_eq!(tax_years.len(), 1);
    assert_eq!(tax_years[0].year, 2026);
    assert_eq!(tax_years[0].payments.len(), 1);
    assert_eq!(tax_years[0].pinned_links.len(), 1);
    assert_eq!(tax_years[0].pinned_links[0].tax_year_id, Some(tax_years[0].id));
    assert_eq!(tax_years[0].pinned_links[0].label, "1098-T Portal");
}

fn set_reporting_currency(book: &mut Book, code: &str) {
    book.run_txn(|tx| {
        let mut patch = serde_json::Map::new();
        patch.insert(
            "reporting_currency".to_string(),
            serde_json::Value::from(code),
        );
        tx.update("book_settings", &serde_json::Value::from(1), patch)?;
        Ok(())
    })
    .unwrap();
}

#[test]
fn non_usd_book_commit_import_assigns_reporting_currency_to_cards_and_retirement() {
    use caishen_core::{
        ImportCardPayload, ImportPlan, ImportRetirementPayload, ImportRow, ImportRowPayload,
    };

    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, mut book) = open_empty_migrated_book(today);
    book.upsert_currency("JPY", 0).unwrap();
    set_reporting_currency(&mut book, "JPY");

    let plan = ImportPlan {
        source_file_name: "jpy-import.xlsx".to_string(),
        rows: vec![
            ImportRow {
                row_index: 0,
                sheet_name: "Cards".to_string(),
                source_row: 2,
                state: ImportRowState::Mapped,
                payload: ImportRowPayload::Card(ImportCardPayload {
                    name: "Tokyo Card".to_string(),
                    institution: Some("Tokyo Bank".to_string()),
                    primary_owner: "Ken".to_string(),
                    due_day: Some(25),
                    credit_limit_minor: Some(500_000),
                    balance_minor: Some(12_000),
                    last_checked: Some(today),
                    opened_on: None,
                    pending_minor: None,
                    annual_fee_minor: None,
                    autopay_kind: None,
                    full_number: None,
                    last4: None,
                    expiration: None,
                    cvv: None,
                    points_balance: None,
                    score_secret_note: None,
                    login_username: None,
                    login_password: None,
                    login_url: None,
                    business: false,
                    notes: None,
                    login_conflict_key: None,
                    login_resolution: None,
                }),
            },
            ImportRow {
                row_index: 1,
                sheet_name: "Retirement".to_string(),
                source_row: 2,
                state: ImportRowState::Mapped,
                payload: ImportRowPayload::Retirement(ImportRetirementPayload {
                    name: "iDeCo Plan".to_string(),
                    kind: "retirement".to_string(),
                    subtype: Some("other".to_string()),
                    institution: None,
                    primary_owner: "Ken".to_string(),
                    balance_minor: Some(1_000_000),
                    notes: None,
                }),
            },
        ],
    };

    let report = book.commit_import(plan).expect("commit jpy import");
    assert_eq!(report.rows_imported, 2);

    let accounts = book.list_accounts(RegisterFilter::default()).unwrap();
    let card = accounts.iter().find(|a| a.name == "Tokyo Card").unwrap();
    assert_eq!(card.currency, "JPY");
    assert_eq!(card.currency_scale, 0);
    assert_eq!(card.balance_minor, Some(12_000));
    assert_eq!(card.converted_balance_minor, Some(12_000));

    let ret = accounts.iter().find(|a| a.name == "iDeCo Plan").unwrap();
    assert_eq!(ret.currency, "JPY");
    assert_eq!(ret.currency_scale, 0);
    assert_eq!(ret.balance_minor, Some(1_000_000));
    assert_eq!(ret.converted_balance_minor, Some(1_000_000));
}

fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFF_u32;
    for &b in data {
        crc ^= u32::from(b);
        for _ in 0..8 {
            crc = if (crc & 1) != 0 {
                (crc >> 1) ^ 0xEDB8_8320
            } else {
                crc >> 1
            };
        }
    }
    !crc
}

fn write_stored_zip(path: &std::path::Path, entries: &[(&str, &[u8])]) {
    let mut out = Vec::new();
    let mut central = Vec::new();
    for &(name, data) in entries {
        let offset = out.len() as u32;
        let c = crc32(data);
        let len = data.len() as u32;
        let nlen = name.len() as u16;

        // Local file header
        out.extend_from_slice(&0x0403_4b50_u32.to_le_bytes());
        out.extend_from_slice(&20_u16.to_le_bytes()); // version needed
        out.extend_from_slice(&0_u16.to_le_bytes()); // flags
        out.extend_from_slice(&0_u16.to_le_bytes()); // compression: store
        out.extend_from_slice(&0_u16.to_le_bytes()); // mod time
        out.extend_from_slice(&0_u16.to_le_bytes()); // mod date
        out.extend_from_slice(&c.to_le_bytes());
        out.extend_from_slice(&len.to_le_bytes());
        out.extend_from_slice(&len.to_le_bytes());
        out.extend_from_slice(&nlen.to_le_bytes());
        out.extend_from_slice(&0_u16.to_le_bytes()); // extra len
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(data);

        // Central directory header
        central.extend_from_slice(&0x0201_4b50_u32.to_le_bytes());
        central.extend_from_slice(&20_u16.to_le_bytes());
        central.extend_from_slice(&20_u16.to_le_bytes());
        central.extend_from_slice(&0_u16.to_le_bytes());
        central.extend_from_slice(&0_u16.to_le_bytes());
        central.extend_from_slice(&0_u16.to_le_bytes());
        central.extend_from_slice(&0_u16.to_le_bytes());
        central.extend_from_slice(&c.to_le_bytes());
        central.extend_from_slice(&len.to_le_bytes());
        central.extend_from_slice(&len.to_le_bytes());
        central.extend_from_slice(&nlen.to_le_bytes());
        central.extend_from_slice(&0_u16.to_le_bytes());
        central.extend_from_slice(&0_u16.to_le_bytes());
        central.extend_from_slice(&0_u16.to_le_bytes());
        central.extend_from_slice(&0_u16.to_le_bytes());
        central.extend_from_slice(&0_u32.to_le_bytes());
        central.extend_from_slice(&offset.to_le_bytes());
        central.extend_from_slice(name.as_bytes());
    }
    let cd_offset = out.len() as u32;
    let cd_size = central.len() as u32;
    let count = entries.len() as u16;
    out.extend_from_slice(&central);

    // End of central directory record
    out.extend_from_slice(&0x0605_4b50_u32.to_le_bytes());
    out.extend_from_slice(&0_u16.to_le_bytes());
    out.extend_from_slice(&0_u16.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&cd_size.to_le_bytes());
    out.extend_from_slice(&cd_offset.to_le_bytes());
    out.extend_from_slice(&0_u16.to_le_bytes());
    std::fs::write(path, out).unwrap();
}

#[test]
fn preview_ods_rejects_out_of_range_due_days_and_handles_float_artifacts_and_jpy_default() {
    let today = Date::from_ymd(2026, 4, 1);
    let (dir, mut book) = open_empty_migrated_book(today);
    book.upsert_currency("JPY", 0).unwrap();
    set_reporting_currency(&mut book, "JPY");

    let content_xml = concat!(
        r#"<?xml version="1.0" encoding="UTF-8"?>"#,
        r#"<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2">"#,
        r#"<office:body><office:spreadsheet>"#,
        r#"<table:table table:name="Cards">"#,
        r#"<table:table-row><table:table-cell office:value-type="string"><text:p>Provider Name</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>DA</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>Balance</text:p></table:table-cell></table:table-row>"#,
        r#"<table:table-row><table:table-cell office:value-type="string"><text:p>Bad Day Card</text:p></table:table-cell><table:table-cell office:value-type="float" office:value="32"><text:p>32</text:p></table:table-cell><table:table-cell office:value-type="float" office:value="1000"><text:p>1000</text:p></table:table-cell></table:table-row>"#,
        r#"</table:table>"#,
        r#"<table:table table:name="Budget">"#,
        r#"<table:table-row><table:table-cell office:value-type="string"><text:p>Name</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>Category</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>Cadence</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>Amount</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>Due Day</text:p></table:table-cell></table:table-row>"#,
        r#"<table:table-row><table:table-cell office:value-type="string"><text:p>Bad Budget Due</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>utility</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>monthly</text:p></table:table-cell><table:table-cell office:value-type="float" office:value="5000"><text:p>5000</text:p></table:table-cell><table:table-cell office:value-type="float" office:value="0"><text:p>0</text:p></table:table-cell></table:table-row>"#,
        r#"</table:table>"#,
        r#"<table:table table:name="Cash">"#,
        r#"<table:table-row><table:table-cell office:value-type="string"><text:p>Bank Name</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>Currency</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>Balance</text:p></table:table-cell></table:table-row>"#,
        r#"<table:table-row><table:table-cell office:value-type="string"><text:p>MUFG Checking</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p></text:p></table:table-cell><table:table-cell office:value-type="float" office:value="12345"><text:p>12345</text:p></table:table-cell></table:table-row>"#,
        r#"<table:table-row><table:table-cell office:value-type="string"><text:p>USD Float Noise</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>USD</text:p></table:table-cell><table:table-cell office:value-type="float" office:value="19.979999999999997"><text:p>19.98</text:p></table:table-cell></table:table-row>"#,
        r#"</table:table>"#,
        r#"<table:table table:name="Tax">"#,
        r#"<table:table-row><table:table-cell office:value-type="string"><text:p>Label</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>URL</text:p></table:table-cell></table:table-row>"#,
        r#"<table:table-row><table:table-cell office:value-type="string"><text:p>qa-verify-link</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>javascript:test</text:p></table:table-cell></table:table-row>"#,
        r#"</table:table>"#,
        r#"</office:spreadsheet></office:body></office:document-content>"#,
    );
    let manifest_xml = concat!(
        r#"<?xml version="1.0" encoding="UTF-8"?>"#,
        r#"<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">"#,
        r#"<manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/>"#,
        r#"<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>"#,
        r#"</manifest:manifest>"#,
    );

    let ods_path = dir.path().join("edge-cases.ods");
    write_stored_zip(
        &ods_path,
        &[
            ("mimetype", b"application/vnd.oasis.opendocument.spreadsheet"),
            ("META-INF/manifest.xml", manifest_xml.as_bytes()),
            ("content.xml", content_xml.as_bytes()),
        ],
    );

    let plan = book.preview_import(&ods_path).expect("preview synthetic ods");
    assert_eq!(plan.rows.len(), 5);
    assert!(matches!(&plan.rows[4].state, ImportRowState::Invalid { reason } if reason.contains("pinned link URL")));

    // Card due_day=32 -> Invalid
    assert!(matches!(
        &plan.rows[0].state,
        ImportRowState::Invalid { reason } if reason.contains("due_day")
    ));
    // Budget due_day=0 -> Invalid
    assert!(matches!(
        &plan.rows[1].state,
        ImportRowState::Invalid { reason } if reason.contains("due_day")
    ));
    // Blank currency defaults to book's JPY (scale 0) -> 12_345 minor units
    assert_eq!(plan.rows[2].state, ImportRowState::Mapped);
    match &plan.rows[2].payload {
        caishen_core::ImportRowPayload::Cash(c) => {
            assert_eq!(c.currency, "JPY");
            assert_eq!(c.currency_scale, 0);
            assert_eq!(c.balance_minor, Some(12_345));
        }
        other => panic!("expected Cash row, got {other:?}"),
    }
    // Float noise 19.979999999999997 in USD -> cleanly parsed as 1998 cents
    assert_eq!(plan.rows[3].state, ImportRowState::Mapped);
    match &plan.rows[3].payload {
        caishen_core::ImportRowPayload::Cash(c) => {
            assert_eq!(c.currency, "USD");
            assert_eq!(c.balance_minor, Some(1_998));
        }
        other => panic!("expected Cash row, got {other:?}"),
    }
}
