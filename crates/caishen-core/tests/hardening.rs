use std::fs;
use std::path::Path;
use std::sync::{mpsc, Arc};
use std::thread;

use caishen_core::*;
use serde_json::{Map, Value};

fn open_migrated_book(today: Date) -> (tempfile::TempDir, std::path::PathBuf, Book) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("qa-verify-hardening");
    let mut book = Book::create(
        &path,
        &book_schema(),
        "qa-verify-hardening-pass-1234",
        "qa-verify-hardening-pass-1234",
        true,
        "UTC",
    )
    .unwrap();
    book.migrate().unwrap();
    book.set_today_override(Some(today));
    (dir, path, book)
}

fn add_adult(book: &mut Book, name: &str) -> i64 {
    book.create_person(NewPerson {
        legal_name: format!("{name} Legal"),
        preferred_name: name.to_string(),
        kind: "adult".to_string(),
        color: Some("#2D7FF9".to_string()),
        relationship: None,
    })
    .unwrap()
    .id
}

fn add_account(book: &mut Book, owner_id: i64, name: &str, kind: &str, currency: &str) -> AccountRow {
    book.create_account(NewAccount {
        name: name.to_string(),
        kind: kind.to_string(),
        subtype: None,
        primary_owner_id: owner_id,
        additional_owner_ids: vec![],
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
        business: Some(false),
    })
    .unwrap()
}

// ---------------------------------------------------------------------------
// Minimal dependency-free uncompressed ZIP writer for synthetic .xlsx tests.
// ---------------------------------------------------------------------------

fn crc32_ieee(bytes: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &b in bytes {
        crc ^= u32::from(b);
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

fn write_stored_zip(path: &Path, entries: &[(&str, &[u8])]) {
    let mut out: Vec<u8> = Vec::new();
    let mut central: Vec<u8> = Vec::new();

    for &(name, data) in entries {
        let name_bytes = name.as_bytes();
        let crc = crc32_ieee(data);
        let size = data.len() as u32;
        let offset = out.len() as u32;

        // Local file header
        out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        out.extend_from_slice(&20u16.to_le_bytes()); // version needed
        out.extend_from_slice(&0u16.to_le_bytes()); // flags
        out.extend_from_slice(&0u16.to_le_bytes()); // method: stored
        out.extend_from_slice(&0u16.to_le_bytes()); // mod time
        out.extend_from_slice(&0u16.to_le_bytes()); // mod date
        out.extend_from_slice(&crc.to_le_bytes());
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes()); // extra len
        out.extend_from_slice(name_bytes);
        out.extend_from_slice(data);

        // Central directory entry
        central.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&crc.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u32.to_le_bytes());
        central.extend_from_slice(&offset.to_le_bytes());
        central.extend_from_slice(name_bytes);
    }

    let cd_offset = out.len() as u32;
    let cd_size = central.len() as u32;
    out.extend_from_slice(&central);

    // End of central directory record
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    out.extend_from_slice(&cd_size.to_le_bytes());
    out.extend_from_slice(&cd_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());

    fs::write(path, out).unwrap();
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

enum XlsxCell<'a> {
    Str(&'a str),
    DateSerial(f64),
}

fn col_ref(col_idx: usize, row_num: usize) -> String {
    let mut n = col_idx + 1;
    let mut letters = Vec::new();
    while n > 0 {
        let rem = (n - 1) % 26;
        letters.push((b'A' + rem as u8) as char);
        n = (n - 1) / 26;
    }
    letters.reverse();
    let col: String = letters.into_iter().collect();
    format!("{col}{row_num}")
}

fn build_xlsx(path: &Path, date_1904: bool, sheets: &[(&str, Vec<Vec<XlsxCell<'_>>>)]) {
    let mut content_types = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>"#,
    );
    let mut workbook_sheets = String::new();
    let mut wb_rels = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>"#,
    );
    let mut sheet_xmls: Vec<(String, Vec<u8>)> = Vec::new();

    for (idx, (name, rows)) in sheets.iter().enumerate() {
        let sheet_num = idx + 1;
        content_types.push_str(&format!(
            r#"<Override PartName="/xl/worksheets/sheet{sheet_num}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>"#
        ));
        workbook_sheets.push_str(&format!(
            r#"<sheet name="{}" sheetId="{sheet_num}" r:id="rId{sheet_num}"/>"#,
            xml_escape(name)
        ));
        wb_rels.push_str(&format!(
            r#"<Relationship Id="rId{sheet_num}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{sheet_num}.xml"/>"#
        ));

        let mut sheet = String::from(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>"#,
        );
        for (r_idx, row) in rows.iter().enumerate() {
            let r_num = r_idx + 1;
            sheet.push_str(&format!(r#"<row r="{r_num}">"#));
            for (c_idx, cell) in row.iter().enumerate() {
                let cref = col_ref(c_idx, r_num);
                match cell {
                    XlsxCell::Str(s) => {
                        sheet.push_str(&format!(
                            r#"<c r="{cref}" t="inlineStr"><is><t>{}</t></is></c>"#,
                            xml_escape(s)
                        ));
                    }
                    XlsxCell::DateSerial(val) => {
                        // Style index 1 uses numFmtId=14 (built-in Excel short date format).
                        sheet.push_str(&format!(
                            r#"<c r="{cref}" s="1"><v>{val}</v></c>"#
                        ));
                    }
                }
            }
            sheet.push_str("</row>");
        }
        sheet.push_str("</sheetData></worksheet>");
        sheet_xmls.push((format!("xl/worksheets/sheet{sheet_num}.xml"), sheet.into_bytes()));
    }

    content_types.push_str("</Types>");
    wb_rels.push_str("</Relationships>");

    let root_rels = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#;
    let wb_pr = if date_1904 {
        r#"<workbookPr date1904="1"/>"#
    } else {
        r#"<workbookPr date1904="0"/>"#
    };
    let workbook = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">{wb_pr}<sheets>{workbook_sheets}</sheets></workbook>"#
    );
    let styles = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>"#;

    let ct_bytes = content_types.into_bytes();
    let wb_bytes = workbook.into_bytes();
    let wbr_bytes = wb_rels.into_bytes();

    let mut entries: Vec<(&str, &[u8])> = vec![
        ("[Content_Types].xml", &ct_bytes),
        ("_rels/.rels", root_rels.as_bytes()),
        ("xl/workbook.xml", &wb_bytes),
        ("xl/_rels/workbook.xml.rels", &wbr_bytes),
        ("xl/styles.xml", styles.as_bytes()),
    ];
    for (p, bytes) in &sheet_xmls {
        entries.push((p.as_str(), bytes.as_slice()));
    }
    write_stored_zip(path, &entries);
}

#[test]
fn h3_h6_l3_undo_verifies_observation_owner_bumps_version_monotonically_and_pops_after_commit() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, _path, mut book) = open_migrated_book(today);
    let p1 = add_adult(&mut book, "qa-verify-undo-owner");
    let acc_a = add_account(&mut book, p1, "qa-verify-acc-a", "checking", "USD");
    let acc_b = add_account(&mut book, p1, "qa-verify-acc-b", "checking", "USD");

    // Save on B via save_balance_shared_with_edit (H3 server ledger helper).
    let (out_b, edit_b) = book
        .save_balance_shared_with_edit(SaveBalance {
            account_id: acc_b.id,
            expected_version: 1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(50_000),
                as_of: today,
            },
        })
        .unwrap();
    let obs_b = match out_b {
        SaveOutcome::Applied(o) => o,
        other => panic!("expected Applied, got {other:?}"),
    };
    assert!(edit_b.is_some());

    // Save on A (`v1 -> v2`).
    let session_a = Session::new();
    let out_a = book
        .save_balance_in_session(
            &session_a,
            SaveBalance {
                account_id: acc_a.id,
                expected_version: 1,
                idempotency_key: Uuid::new_v4(),
                edit: BalanceEdit::Set {
                    amount: Some(10_000),
                    as_of: today,
                },
            },
        )
        .unwrap();
    assert!(matches!(out_a, SaveOutcome::Applied(_)));

    // H3: Forged SessionEdit targeting account A (`v2`) but pointing at account B's observation ID
    // MUST be rejected and MUST NOT delete B's observation!
    let forged_session = Session::new();
    forged_session.note_edit(SessionEdit {
        account_id: acc_a.id,
        previous_version: 1,
        written_version: 2,
        previous_last_checked: None,
        inserted_observation_id: Some(obs_b.id),
        edit_as_of: Some(today),
        previous_notes: None,
        previous_secret_note: None,
    });
    assert_eq!(
        book.undo_last(&forged_session).err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );
    // Account B's balance observation MUST still be intact!
    assert_eq!(
        book.get_account_row(acc_b.id, today).unwrap().balance_minor,
        Some(50_000)
    );

    // L3: Failure before undo commit MUST NOT pop the entry from Session; retry succeeds.
    book.set_fail_before_undo_commit(true);
    assert!(book.undo_last(&session_a).is_err());
    assert_eq!(session_a.len(), 1);
    assert_eq!(
        book.get_account_row(acc_a.id, today).unwrap().balance_minor,
        Some(10_000)
    );
    book.set_fail_before_undo_commit(false);

    // H6: Undo moves version monotonically (`2 -> 3`, NEVER back to `1`), preventing ABA overwrite.
    let undone_row = match book.undo_last(&session_a).unwrap() {
        UndoOutcome::Undone(r) => r,
        other => panic!("expected Undone, got {other:?}"),
    };
    assert_eq!(undone_row.version, 3);
    assert_eq!(undone_row.balance_minor, None);
    assert!(session_a.is_empty());

    // Client B saves new value with expected_version=3 (`3 -> 4`).
    let saved_b = book
        .save_balance(SaveBalance {
            account_id: acc_a.id,
            expected_version: 3,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(77_700),
                as_of: today,
            },
        })
        .unwrap();
    assert!(matches!(saved_b, SaveOutcome::Applied(_)));

    // Stale client that observed version 2 BEFORE undo MUST conflict (NOT overwrite 77_700!).
    let stale_aba = book
        .save_balance(SaveBalance {
            account_id: acc_a.id,
            expected_version: 2,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(1_111),
                as_of: today,
            },
        })
        .unwrap();
    assert_eq!(stale_aba, SaveOutcome::Conflict { current_version: 4 });
    assert_eq!(
        book.get_account_row(acc_a.id, today).unwrap().balance_minor,
        Some(77_700)
    );
}

#[test]
fn l2_balance_edit_correct_persists_correction_of_and_rejects_cross_account_target() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, _path, mut book) = open_migrated_book(today);
    let p1 = add_adult(&mut book, "qa-verify-correct-owner");
    let acc_a = add_account(&mut book, p1, "qa-verify-corr-a", "checking", "USD");
    let acc_b = add_account(&mut book, p1, "qa-verify-corr-b", "checking", "USD");

    let first_obs = match book
        .save_balance(SaveBalance {
            account_id: acc_a.id,
            expected_version: 1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(12_345),
                as_of: today,
            },
        })
        .unwrap()
    {
        SaveOutcome::Applied(o) => o,
        other => panic!("expected Applied, got {other:?}"),
    };
    assert_eq!(first_obs.correction_of, None);

    // Correcting a non-existent observation fails with ForeignKey.
    assert_eq!(
        book.save_balance(SaveBalance {
            account_id: acc_a.id,
            expected_version: 2,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Correct {
                amount: Some(12_300),
                as_of: today,
                correction_of: 999_999,
            },
        })
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::ForeignKey))
    );

    // Cross-account correction fails with Validation.
    assert_eq!(
        book.save_balance(SaveBalance {
            account_id: acc_b.id,
            expected_version: 1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Correct {
                amount: Some(12_300),
                as_of: today,
                correction_of: first_obs.id,
            },
        })
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );

    // Same-account correction persists `correction_of` on `balance_observation`.
    let corrected = match book
        .save_balance(SaveBalance {
            account_id: acc_a.id,
            expected_version: 2,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Correct {
                amount: Some(12_300),
                as_of: today,
                correction_of: first_obs.id,
            },
        })
        .unwrap()
    {
        SaveOutcome::Applied(o) => o,
        other => panic!("expected Applied, got {other:?}"),
    };
    assert_eq!(corrected.correction_of, Some(first_obs.id));
    assert_eq!(corrected.amount, Some(12_300));

    let stored_corr = book
        .read_txn(|tx| {
            let row = tx
                .get_by_pk("balance_observation", &Value::from(corrected.id))?
                .unwrap();
            Ok(row.values.get("correction_of").and_then(Value::as_i64))
        })
        .unwrap();
    assert_eq!(stored_corr, Some(first_obs.id));
}

#[test]
fn m8_m27_footer_excludes_closed_non_debt_and_computes_reporting_currency_open_card_balance() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, _path, mut book) = open_migrated_book(today);
    let p1 = add_adult(&mut book, "qa-verify-footer-owner");

    book.upsert_currency("THB", 2).unwrap();
    book.add_quote(NewQuote {
        base_code: "THB".to_string(),
        quote_currency: "USD".to_string(),
        numerator: 3,
        denominator: 100, // 1 THB = $0.03
        as_of: today,
    })
    .unwrap();

    // Open THB card: balance 100.00 THB (10_000 minor) -> $3.00 (300 minor), limit 200.00 THB -> $6.00 (600 minor) -> 50% util.
    let open_thb_card = book
        .create_account(NewAccount {
            name: "qa-verify-thb-card".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: p1,
            additional_owner_ids: vec![],
            currency: "THB".to_string(),
            bucket: None,
            credit_limit: Some(20_000),
            annual_fee: Some(1_000),
            due_day: Some(15),
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: Some(false),
        })
        .unwrap();
    book.save_balance(SaveBalance {
        account_id: open_thb_card.id,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(10_000),
            as_of: today,
        },
    })
    .unwrap();

    // Closed checking account with known non-zero balance ($500.00) -> MUST NOT enter footer totals!
    let closed_cash = add_account(&mut book, p1, "qa-verify-closed-cash", "checking", "USD");
    book.save_balance(SaveBalance {
        account_id: closed_cash.id,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(50_000),
            as_of: Date::from_ymd(2026, 2, 1),
        },
    })
    .unwrap();

    // Closed card with non-zero debt ($20.00 = 2_000 minor) -> stays in balance totals, NOT open card totals.
    let closed_debt = book
        .create_account(NewAccount {
            name: "qa-verify-closed-debt".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: p1,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit: Some(100_000),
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
    book.save_balance(SaveBalance {
        account_id: closed_debt.id,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(2_000),
            as_of: Date::from_ymd(2026, 2, 1),
        },
    })
    .unwrap();

    // Closed card with $0 balance -> leaves totals cleanly.
    let closed_zero_debt = add_account(&mut book, p1, "qa-verify-closed-zero", "credit_card", "USD");
    book.save_balance(SaveBalance {
        account_id: closed_zero_debt.id,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(0),
            as_of: Date::from_ymd(2026, 2, 1),
        },
    })
    .unwrap();

    // Closed card with unknown balance -> stays out of total, increments excluded count!
    let closed_unknown_debt =
        add_account(&mut book, p1, "qa-verify-closed-unknown", "credit_card", "USD");

    book.run_txn(|tx| {
        for id in [
            closed_cash.id,
            closed_debt.id,
            closed_zero_debt.id,
            closed_unknown_debt.id,
        ] {
            let mut p = Map::new();
            p.insert("closed_on".to_string(), Value::from("2026-03-01"));
            tx.update("account", &Value::from(id), p)?;
        }
        Ok(())
    })
    .unwrap();

    let f_all = book
        .footer(RegisterFilter {
            include_closed: true,
            person_id: Some(p1),
            ..Default::default()
        })
        .unwrap();
    // Only open_thb_card ($3.00 = 300) + closed_debt ($20.00 = 2_000) = 2_300.
    // Closed cash ($500) is EXCLUDED!
    assert_eq!(f_all.visible_total_minor, 2_300);
    assert_eq!(f_all.person_share_minor, Some(2_300));
    assert_eq!(f_all.household_total_minor, 2_300);
    assert_eq!(f_all.visible_excluded_count, 1);
    assert_eq!(f_all.household_excluded_count, 1);
    // Open card totals include ONLY open_thb_card in reporting currency (USD): 300 / 600 = 50%!
    assert_eq!(f_all.open_card_balance_total_minor, 300);
    assert_eq!(f_all.credit_limit_total_minor, 600);
    assert_eq!(f_all.annual_fee_total_minor, 30);
}

#[test]
fn m9_upsert_currency_refuses_scale_mutation_and_non_canonical_iso_scale() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, _path, mut book) = open_migrated_book(today);

    // Changing existing USD scale from 2 -> 0 is refused.
    assert_eq!(
        book.upsert_currency("USD", 0).err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );
    // Re-registering USD with scale 2 is idempotent.
    assert_eq!(book.upsert_currency("USD", 2).unwrap().scale, 2);

    // Non-canonical ISO 4217 scale is refused.
    assert_eq!(
        book.upsert_currency("JPY", 2).err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );
    assert_eq!(book.upsert_currency("JPY", 0).unwrap().scale, 0);

    // Custom unit scale is immutable once registered.
    assert_eq!(book.upsert_currency("BTC", 8).unwrap().scale, 8);
    assert_eq!(
        book.upsert_currency("BTC", 2).err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );
    assert_eq!(book.upsert_currency("BTC", 8).unwrap().scale, 8);
}

#[test]
fn m7_m10_attachments_check_parent_checkpoint_wal_and_cascade_on_delete() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, book_path, mut book) = open_migrated_book(today);
    let p1 = add_adult(&mut book, "qa-verify-att-owner");

    // M7: Adding attachment to non-existent parent fails with ForeignKey.
    assert_eq!(
        book.add_attachment(NewAttachment {
            record_table: "policy".to_string(),
            record_id: 999_999,
            filename: "orphan.pdf".to_string(),
            mime_type: "application/pdf".to_string(),
            bytes: vec![1, 2, 3, 4],
            notes: None,
        })
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::ForeignKey))
    );

    let pol = book
        .create_policy(NewPolicy {
            policy_type: "home".to_string(),
            carrier_name: "qa-verify-insurer".to_string(),
            policy_number: None,
            last4: None,
            primary_owner_id: p1,
            additional_owner_ids: vec![],
            term_start: None,
            term_end: None,
            renewal_date: None,
            premium_amount: None,
            premium_cadence: None,
            next_premium_on: None,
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
            no_autopay_warning: false,
            business: None,
            notes: None,
        })
        .unwrap();

    let cdef = book
        .create_custom_column_def(NewCustomColumnDef {
            register: "policy".to_string(),
            name: "qa-verify-pol-tag".to_string(),
            col_type: "text".to_string(),
            sort_order: 0,
        })
        .unwrap();
    book.set_custom_column_value(SetCustomColumnValue {
        column_def_id: cdef.id,
        record_id: pol.id,
        value_text: Some("Priority".to_string()),
    })
    .unwrap();

    // Add a 1 MiB attachment (M10: add_attachment checkpoints WAL so WAL does not hold 1 MiB).
    let payload = vec![0xABu8; 1024 * 1024];
    let att = book
        .add_attachment(NewAttachment {
            record_table: "policy".to_string(),
            record_id: pol.id,
            filename: "policy-1mb.bin".to_string(),
            mime_type: "application/octet-stream".to_string(),
            bytes: payload.clone(),
            notes: None,
        })
        .unwrap();
    assert_eq!(att.byte_len, payload.len() as i64);
    assert_eq!(book.update_attachment_meta(att.id, Some("../x".into()), Patch::Keep).unwrap_err(),
        BookError::InvalidConstraint(ConstraintKind::Validation));
    assert_eq!(book.add_attachment(NewAttachment {
        record_table: "policy".into(), record_id: pol.id, filename: "../x".into(),
        mime_type: "text/plain".into(), bytes: vec![1], notes: None,
    }).unwrap_err(), BookError::InvalidConstraint(ConstraintKind::Validation));

    // M10: Check WAL directory size right after add_attachment (no backup_to called!).
    let wal_bytes: u64 = walk_wal_bytes(&book_path);
    assert!(
        wal_bytes < 256 * 1024,
        "WAL should be checkpointed after add_attachment; found {wal_bytes} bytes"
    );

    // M7: Deleting policy cascade-deletes attachment_meta, attachment_chunk, and custom_column_value.
    book.delete_policy(pol.id).unwrap();
    assert!(book
        .list_attachments_meta(Some("policy"), Some(pol.id))
        .unwrap()
        .is_empty());
    let remaining_chunks = book
        .read_txn(|tx| Ok(tx.all_rows("attachment_chunk")?.len()))
        .unwrap();
    assert_eq!(remaining_chunks, 0);
    assert!(book
        .list_custom_column_values("policy", Some(pol.id))
        .unwrap()
        .is_empty());
}

fn walk_wal_bytes(dir: &Path) -> u64 {
    let mut total = 0u64;
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                total += walk_wal_bytes(&p);
            } else if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                if name.contains("wal") || name.ends_with(".wal") {
                    if let Ok(m) = entry.metadata() {
                        total += m.len();
                    }
                }
            }
        }
    }
    total
}

#[test]
fn m6_l6_backup_serializes_same_dest_and_refuses_symlinks_and_existing_dirs() {
    let today = Date::from_ymd(2026, 4, 1);
    let (tmp, _book_path, mut book) = open_migrated_book(today);
    let p1 = add_adult(&mut book, "qa-verify-bak-owner");
    let _acc = add_account(&mut book, p1, "qa-verify-bak-acc", "checking", "USD");

    // Pre-existing empty directory at dest is refused.
    let existing_empty = tmp.path().join("existing-empty");
    fs::create_dir_all(&existing_empty).unwrap();
    assert_eq!(
        book.backup_to(&existing_empty).err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );

    // Pre-existing symlink at dest or ancestor is refused (Unix).
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        let real_target = tmp.path().join("real-target");
        fs::create_dir_all(&real_target).unwrap();
        let sym_dest = tmp.path().join("sym-dest");
        symlink(&real_target, &sym_dest).unwrap();
        assert_eq!(
            book.backup_to(&sym_dest).err(),
            Some(BookError::InvalidConstraint(ConstraintKind::Validation))
        );
        let under_sym = sym_dest.join("child-backup");
        assert_eq!(
            book.backup_to(&under_sym).err(),
            Some(BookError::InvalidConstraint(ConstraintKind::Validation))
        );
    }

    // Concurrent backups to the exact same absent dest: exactly ONE succeeds, the second fails
    // with InvalidConstraint(Validation) and MUST NOT corrupt or delete the first backup!
    let shared_dest = tmp.path().join("concurrent-dest");
    let (entered_tx, entered_rx) = mpsc::channel::<()>();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let release_rx = Arc::new(std::sync::Mutex::new(Some(release_rx)));
    book.set_backup_copy_hook(Some(Arc::new(move || {
        let _ = entered_tx.send(());
        if let Some(rx) = release_rx.lock().unwrap().take() {
            let _ = rx.recv();
        }
    })));
    let book = Arc::new(book);

    let b1 = Arc::clone(&book);
    let d1 = shared_dest.clone();
    let t1 = thread::spawn(move || b1.backup_to_shared(&d1));

    entered_rx.recv().unwrap();

    let b2 = Arc::clone(&book);
    let d2 = shared_dest.clone();
    let t2 = thread::spawn(move || b2.backup_to_shared(&d2));

    // Give thread 2 time to block on enter_backup(), then release thread 1.
    thread::sleep(std::time::Duration::from_millis(50));
    release_tx.send(()).unwrap();

    let r1 = t1.join().unwrap();
    let r2 = t2.join().unwrap();
    assert!(r1.is_ok(), "first backup should succeed: {r1:?}");
    assert_eq!(
        r2.err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );

    // First backup MUST still be completely intact and openable!
    let reopened = Book::open(&shared_dest, "qa-verify-hardening-pass-1234").unwrap();
    assert_eq!(reopened.list_accounts(RegisterFilter::default()).unwrap().len(), 1);
    reopened.close().unwrap();
}

#[test]
fn m25_custom_column_checked_enforces_version_and_supports_session_undo() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, _path, mut book) = open_migrated_book(today);
    let p1 = add_adult(&mut book, "qa-verify-cc-owner");
    let acc = add_account(&mut book, p1, "qa-verify-cc-acc", "checking", "USD");

    let cdef = book
        .create_custom_column_def(NewCustomColumnDef {
            register: "account".to_string(),
            name: "qa-verify-tier".to_string(),
            col_type: "text".to_string(),
            sort_order: 0,
        })
        .unwrap();

    // Missing parent record rejected.
    assert_eq!(
        book.set_custom_column_value_checked(
            SetCustomColumnValueChecked {
                column_def_id: cdef.id,
                record_id: 999_999,
                value_text: Some("Gold".to_string()),
                expected_record_version: None,
                expected_cell_version: None,
            },
            None,
        )
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::ForeignKey))
    );

    let session = Session::new();
    // First make a balance edit (`v1 -> v2`), then a custom column edit (`v2 -> v3`).
    book.save_balance_in_session(
        &session,
        SaveBalance {
            account_id: acc.id,
            expected_version: 1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(40_000),
                as_of: today,
            },
        },
    )
    .unwrap();

    // Stale expected_record_version=1 MUST conflict.
    assert_eq!(
        book.set_custom_column_value_checked(
            SetCustomColumnValueChecked {
                column_def_id: cdef.id,
                record_id: acc.id,
                value_text: Some("Gold".to_string()),
                expected_record_version: Some(1),
                expected_cell_version: Some(None),
            },
            Some(&session),
        )
        .err(),
        Some(BookError::Conflict)
    );

    // Matching expected_record_version=2 and expected_cell_version=Some(None) succeeds (`v2 -> v3`).
    let saved = book
        .set_custom_column_value_checked(
            SetCustomColumnValueChecked {
                column_def_id: cdef.id,
                record_id: acc.id,
                value_text: Some("Gold".to_string()),
                expected_record_version: Some(2),
                expected_cell_version: Some(None),
            },
            Some(&session),
        )
        .unwrap()
        .unwrap();
    assert_eq!(saved.value_text.as_deref(), Some("Gold"));
    assert_eq!(book.get_account_row(acc.id, today).unwrap().version, 3);

    // Stale expected_cell_version=Some(None) now conflicts.
    assert_eq!(
        book.set_custom_column_value_checked(
            SetCustomColumnValueChecked {
                column_def_id: cdef.id,
                record_id: acc.id,
                value_text: Some("Platinum".to_string()),
                expected_record_version: Some(3),
                expected_cell_version: Some(None),
            },
            Some(&session),
        )
        .err(),
        Some(BookError::Conflict)
    );

    // Undo #1 undoes the custom column edit (NOT the balance edit!) and bumps version `3 -> 4`.
    let u1 = match book.undo_last(&session).unwrap() {
        UndoOutcome::Undone(r) => r,
        other => panic!("expected Undone, got {other:?}"),
    };
    assert_eq!(u1.version, 4);
    assert_eq!(u1.balance_minor, Some(40_000));
    assert!(book
        .list_custom_column_values("account", Some(acc.id))
        .unwrap()
        .is_empty());

    // Undo #2 chains cleanly to undo the balance edit (`4 -> 5`).
    let u2 = match book.undo_last(&session).unwrap() {
        UndoOutcome::Undone(r) => r,
        other => panic!("expected Undone, got {other:?}"),
    };
    assert_eq!(u2.version, 5);
    assert_eq!(u2.balance_minor, None);
}

#[test]
fn m26_register_filter_evaluates_all_advertised_fields_and_rejects_unknown() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, _path, mut book) = open_migrated_book(today);
    let p1 = add_adult(&mut book, "qa-verify-filt-owner");

    let c1 = book
        .create_account(NewAccount {
            name: "qa-verify-card-1".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: p1,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit: Some(500_000),
            annual_fee: Some(9_500),
            due_day: Some(15),
            statement_close_day: Some(20),
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: Some(false),
        })
        .unwrap();
    let c2 = book
        .create_account(NewAccount {
            name: "qa-verify-card-2".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: p1,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit: Some(100_000),
            annual_fee: Some(0),
            due_day: Some(28),
            statement_close_day: Some(3),
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: Some(true),
        })
        .unwrap();

    book.run_txn(|tx| {
        let mut p = Map::new();
        p.insert("pending_amount".to_string(), Value::from(12_500));
        p.insert("autopay_kind".to_string(), Value::from("statement"));
        tx.update("account", &Value::from(c1.id), p)?;
        Ok(())
    })
    .unwrap();
    book.save_balance(SaveBalance {
        account_id: c1.id,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(50_000),
            as_of: today,
        },
    })
    .unwrap();

    let cases: &[(&str, &str, i64)] = &[
        ("credit_limit", "5000", c1.id),
        ("due_day", "28", c2.id),
        ("statement_close_day", "20", c1.id),
        ("annual_fee", "95.00", c1.id),
        ("pending_amount", "125.00", c1.id),
        ("autopay_kind", "statement", c1.id),
        ("last_checked", "2026-04-01", c1.id),
        ("staleness", "fresh", c1.id),
        ("staleness", "unknown", c2.id),
        ("business", "true", c2.id),
    ];
    for &(field, val, expected_id) in cases {
        let rows = book
            .list_accounts(RegisterFilter {
                include_entities: Some(true),
                filter_field: Some(field.to_string()),
                filter_value: Some(val.to_string()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(
            rows.len(),
            1,
            "filter {field}={val} should match exactly 1 row, got {}",
            rows.len()
        );
        assert_eq!(rows[0].id, expected_id, "filter {field}={val} wrong row");
    }

    // Unknown field is rejected.
    assert_eq!(
        book.list_accounts(RegisterFilter {
            filter_field: Some("nonexistent_column".to_string()),
            filter_value: Some("abc".to_string()),
            ..Default::default()
        })
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );
}

#[test]
fn l1_imported_snapshot_sums_in_i128_without_intermediate_overflow() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, _path, mut book) = open_migrated_book(today);
    let snap_date = Date::from_ymd(2025, 12, 31);

    // unallocated = recorded_total - (i64::MAX + (-1)) = i64::MAX - (i64::MAX - 1) = 1.
    // Reading back alphabetically (`unallocated = 1` + `cash = i64::MAX` + `liability = -1`)
    // used to overflow `1.checked_add(i64::MAX)` in `i64`; `i128` accumulation yields `i64::MAX`.
    let saved = book
        .insert_imported_snapshot(
            snap_date,
            true,
            &[(Bucket::Cash, i64::MAX), (Bucket::Liability, -1)],
            i64::MAX,
        )
        .unwrap();
    assert_eq!(saved.unallocated, 1);
    assert_eq!(saved.total_minor, i64::MAX);

    let loaded = book.snapshot_on(snap_date).unwrap().unwrap();
    assert_eq!(loaded.total_minor, i64::MAX);
    let listed = book.list_snapshots().unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].total_minor, i64::MAX);
}

#[test]
fn h4_h5_m1_m3_m4_m5_import_hardening_all_cases() {
    let today = Date::from_ymd(2026, 4, 1);
    let tmp = tempfile::tempdir().unwrap();

    // --- Test A: H4 (unrecognized sheet, missing required fields, malformed/overflow money) ---
    {
        let (_dir, _path, mut book) = open_migrated_book(today);
        let xlsx = tmp.path().join("bad-rows.xlsx");
        build_xlsx(
            &xlsx,
            false,
            &[
                (
                    "Mystery Tab",
                    vec![
                        vec![XlsxCell::Str("ColA"), XlsxCell::Str("ColB")],
                        vec![XlsxCell::Str("foo"), XlsxCell::Str("bar")],
                    ],
                ),
                (
                    "Budget",
                    vec![
                        vec![XlsxCell::Str("Name"), XlsxCell::Str("Amount"), XlsxCell::Str("Cadence"), XlsxCell::Str("Category")],
                        vec![XlsxCell::Str(""), XlsxCell::Str("$50"), XlsxCell::Str("monthly"), XlsxCell::Str("other")],
                        vec![XlsxCell::Str("BadMoney"), XlsxCell::Str("TBD"), XlsxCell::Str("monthly"), XlsxCell::Str("other")],
                        vec![XlsxCell::Str("BadComma"), XlsxCell::Str("12,34"), XlsxCell::Str("monthly"), XlsxCell::Str("other")],
                        vec![XlsxCell::Str("Overflow"), XlsxCell::Str("9999999999999999999999"), XlsxCell::Str("monthly"), XlsxCell::Str("other")],
                        vec![XlsxCell::Str("GoodBill"), XlsxCell::Str("$45.00"), XlsxCell::Str("monthly"), XlsxCell::Str("other")],
                    ],
                ),
                (
                    "Net Worth History",
                    vec![
                        vec![XlsxCell::Str("Date"), XlsxCell::Str("Cash"), XlsxCell::Str("Total")],
                        vec![XlsxCell::Str("not-a-date"), XlsxCell::Str("100"), XlsxCell::Str("100")],
                        vec![XlsxCell::Str("2025-01-01"), XlsxCell::Str("100"), XlsxCell::Str("")],
                    ],
                ),
            ],
        );

        let mut plan = book.preview_import(&xlsx).unwrap();
        // Expect 1 unrecognized sheet row + 4 invalid budget rows + 1 valid budget row + 2 invalid NW rows = 8 rows!
        let invalid_indices: Vec<usize> = plan
            .rows
            .iter()
            .filter_map(|r| matches!(r.state, ImportRowState::Invalid { .. }).then_some(r.row_index))
            .collect();
        assert_eq!(
            invalid_indices.len(),
            7,
            "every unrecognized sheet row, missing field row, and malformed money row must be flagged Invalid; rows={:?}",
            plan.rows
        );
        assert_eq!(
            book.commit_import(plan.clone()).err(),
            Some(BookError::ImportBlockedUnclassified)
        );
        // Drop all 7 invalid rows -> commit succeeds with rows_imported=1, rows_skipped=7.
        for idx in invalid_indices {
            plan.drop_row(idx).unwrap();
        }
        let rep = book.commit_import(plan).unwrap();
        assert_eq!(rep.rows_imported, 1);
        assert_eq!(rep.rows_skipped, 7);
        let budget = book.budget_view(2026, 4).unwrap();
        assert_eq!(budget.lines.len(), 1);
        assert_eq!(budget.lines[0].name, "GoodBill");
        assert_eq!(budget.lines[0].amount, 4_500);
    }

    // --- Test B: H5 (JPY scale 0, KWD scale 3, custom unit ETH scale confirmation) ---
    {
        let (_dir, _path, mut book) = open_migrated_book(today);
        let xlsx = tmp.path().join("fx-scales.xlsx");
        build_xlsx(
            &xlsx,
            false,
            &[(
                "Cash",
                vec![
                    vec![XlsxCell::Str("Bank Name"), XlsxCell::Str("Primary"), XlsxCell::Str("Currency"), XlsxCell::Str("Balance")],
                    vec![XlsxCell::Str("Tokyo Checking"), XlsxCell::Str("Alex"), XlsxCell::Str("JPY"), XlsxCell::Str("1000")],
                    vec![XlsxCell::Str("Kuwait Savings"), XlsxCell::Str("Alex"), XlsxCell::Str("KWD"), XlsxCell::Str("1.234")],
                    vec![XlsxCell::Str("ETH Vault"), XlsxCell::Str("Alex"), XlsxCell::Str("ETH"), XlsxCell::Str("1.50000000")],
                ],
            )],
        );

        let mut plan = book.preview_import(&xlsx).unwrap();
        assert!(plan.rows.iter().any(|r| matches!(
            &r.state,
            ImportRowState::NeedsCurrencyScale { currency, .. } if currency == "ETH"
        )));
        // Blocked until ETH scale is confirmed!
        assert_eq!(
            book.commit_import(plan.clone()).err(),
            Some(BookError::ImportBlockedUnclassified)
        );
        plan.set_currency_scale("ETH", 8).unwrap();
        let rep = book.commit_import(plan).unwrap();
        assert_eq!(rep.rows_imported, 3);

        assert_eq!(book.currency_scale("JPY").unwrap(), 0);
        assert_eq!(book.currency_scale("KWD").unwrap(), 3);
        assert_eq!(book.currency_scale("ETH").unwrap(), 8);

        let accounts = book.list_accounts(RegisterFilter::default()).unwrap();
        let jpy = accounts.iter().find(|a| a.name == "Tokyo Checking").unwrap();
        assert_eq!(jpy.balance_minor, Some(1_000));
        let kwd = accounts.iter().find(|a| a.name == "Kuwait Savings").unwrap();
        assert_eq!(kwd.balance_minor, Some(1_234));
        let eth = accounts.iter().find(|a| a.name == "ETH Vault").unwrap();
        assert_eq!(eth.balance_minor, Some(150_000_000));
    }

    // --- Test C: M1 (redacted Debug + Serialize), M3 (shared login [None, Some(pw)], differing URL, URL-only), M4 (1904 dates) ---
    {
        let (_dir, _path, mut book) = open_migrated_book(today);
        let xlsx = tmp.path().join("logins-1904.xlsx");
        // In 1904 date system, serial 44636.0 = 2026-03-17 (1904-01-01 + 44636 days).
        // Under 1900 epoch, 44636 would wrongly decode to 2022-03-16 (4 years + 1 day earlier!).
        build_xlsx(
            &xlsx,
            true,
            &[(
                "Cards",
                vec![
                    vec![
                        XlsxCell::Str("Provider/Name"),
                        XlsxCell::Str("Institution"),
                        XlsxCell::Str("Primary"),
                        XlsxCell::Str("Balance"),
                        XlsxCell::Str("Checked"),
                        XlsxCell::Str("Full Number"),
                        XlsxCell::Str("CSV"),
                        XlsxCell::Str("Score"),
                        XlsxCell::Str("Username"),
                        XlsxCell::Str("Password"),
                        XlsxCell::Str("Login website"),
                    ],
                    // Row 1: blank password, URL A
                    vec![
                        XlsxCell::Str("Card One"),
                        XlsxCell::Str("SharedBank"),
                        XlsxCell::Str("Alex"),
                        XlsxCell::Str("$100.00"),
                        XlsxCell::DateSerial(44636.0),
                        XlsxCell::Str("4111222233339999"),
                        XlsxCell::Str("876"),
                        XlsxCell::Str("PIN 456; FICO 780 on 2026-03-01"),
                        XlsxCell::Str("alexuser"),
                        XlsxCell::Str(""),
                        XlsxCell::Str("https://cards-a.example.invalid"),
                    ],
                    // Row 2: non-empty password, differing URL B -> merges into Row 1 login keeping password + preserving URL B!
                    vec![
                        XlsxCell::Str("Card Two"),
                        XlsxCell::Str("SharedBank"),
                        XlsxCell::Str("Alex"),
                        XlsxCell::Str("$200.00"),
                        XlsxCell::Str("2026-03-18"),
                        XlsxCell::Str(""),
                        XlsxCell::Str(""),
                        XlsxCell::Str(""),
                        XlsxCell::Str("alexuser"),
                        XlsxCell::Str("SHARED-SECRET-PASS-99"),
                        XlsxCell::Str("https://cards-b.example.invalid"),
                    ],
                    // Row 3: URL-only login (blank username!)
                    vec![
                        XlsxCell::Str("Card URL Only"),
                        XlsxCell::Str("PortalOnlyBank"),
                        XlsxCell::Str("Alex"),
                        XlsxCell::Str("$50.00"),
                        XlsxCell::Str("2026-03-18"),
                        XlsxCell::Str(""),
                        XlsxCell::Str(""),
                        XlsxCell::Str(""),
                        XlsxCell::Str(""),
                        XlsxCell::Str(""),
                        XlsxCell::Str("https://portal-only.example.invalid"),
                    ],
                ],
            )],
        );

        let plan = book.preview_import(&xlsx).unwrap();

        // M1: Debug and Serialize of ImportPlan MUST NOT contain raw secrets!
        let dbg_str = format!("{plan:?}");
        let json_str = serde_json::to_string(&plan).unwrap();
        for secret in [
            "4111222233339999",
            "876",
            "PIN 456",
            "SHARED-SECRET-PASS-99",
        ] {
            assert!(!dbg_str.contains(secret), "Debug leaked secret {secret}");
            assert!(!json_str.contains(secret), "JSON leaked secret {secret}");
        }
        let redacted = plan.redacted();
        if let ImportRowPayload::Card(ref c) = redacted.rows[0].payload {
            assert_eq!(c.full_number, None);
            assert_eq!(c.cvv, None);
            assert_eq!(c.score_secret_note, None);
        }

        let report = book.commit_import(plan).unwrap();
        assert_eq!(report.rows_imported, 3);

        let accounts = book.list_accounts(RegisterFilter::default()).unwrap();
        let card1 = accounts.iter().find(|a| a.name == "Card One").unwrap();
        let card2 = accounts.iter().find(|a| a.name == "Card Two").unwrap();
        let card3 = accounts.iter().find(|a| a.name == "Card URL Only").unwrap();

        // M4: 1904-epoch date serial 44636.0 decoded to 2026-03-17 (NOT 2022-03-16!).
        assert_eq!(card1.last_checked, Some(Date::from_ymd(2026, 3, 17)));

        // M2: PIN 456 ignored, FICO 780 imported!
        let scores = book.list_credit_scores(None).unwrap();
        assert_eq!(scores.len(), 1);
        assert_eq!(scores[0].score, 780);

        // M3: Shared login preserves non-empty password across [None, Some(pw)], preserves differing URL,
        // and URL-only row keeps its login URL!
        assert_eq!(card1.login_id, card2.login_id);
        let shared_pw = book
            .reveal_secret("login", card1.login_id.unwrap(), "password")
            .unwrap();
        assert_eq!(shared_pw.as_deref(), Some("SHARED-SECRET-PASS-99"));
        assert_eq!(
            card1.login_url.as_deref(),
            Some("https://cards-a.example.invalid")
        );
        assert!(
            card2
                .notes
                .as_deref()
                .unwrap_or("")
                .contains("https://cards-b.example.invalid"),
            "differing URL on shared login row must be preserved: {:?}",
            card2.notes
        );
        assert!(card3.login_id.is_some());
        assert_eq!(
            card3.login_url.as_deref(),
            Some("https://portal-only.example.invalid")
        );
    }

    // --- Test D: M5 (populated-book guard checks custom_column_def & custom account_subtype) ---
    {
        let (_dir, _path, mut book) = open_migrated_book(today);
        let xlsx = tmp.path().join("m5-simple.xlsx");
        build_xlsx(
            &xlsx,
            false,
            &[(
                "Budget",
                vec![
                    vec![XlsxCell::Str("Name"), XlsxCell::Str("Amount"), XlsxCell::Str("Cadence"), XlsxCell::Str("Category")],
                    vec![XlsxCell::Str("Rent"), XlsxCell::Str("$1,500"), XlsxCell::Str("monthly"), XlsxCell::Str("housing")],
                ],
            )],
        );
        let plan = book.preview_import(&xlsx).unwrap();
        book.create_custom_column_def(NewCustomColumnDef {
            register: "account".to_string(),
            name: "qa-verify-only-custom-def".to_string(),
            col_type: "text".to_string(),
            sort_order: 0,
        })
        .unwrap();
        assert_eq!(
            book.commit_import(plan).err(),
            Some(BookError::ImportAlreadyPopulated)
        );
    }
}

#[test]
fn wave2_version_overflow_returns_overflow_error_instead_of_panicking() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, _path, mut book) = open_migrated_book(today);
    let p1 = add_adult(&mut book, "qa-verify-ver-owner");

    // 1. budget_settings
    book.run_txn(|tx| {
        let mut patch = Map::new();
        patch.insert("version".to_string(), Value::from(i64::MAX));
        tx.update("budget_settings", &Value::from(1), patch)?;
        Ok(())
    })
    .unwrap();
    assert_eq!(
        book.set_stated_annual_after_tax_income(Some(100_000), i64::MAX)
            .err(),
        Some(BookError::Money(MoneyError::Overflow))
    );

    // 2. identity_document
    let doc = book
        .create_identity_document(NewIdentityDocument {
            person_id: p1,
            doc_type: "passport".to_string(),
            issuing_region: Some("US".to_string()),
            document_number: None,
            last4: None,
            license_class: None,
            endorsements: None,
            restrictions: None,
            issued_on: None,
            expires_on: None,
            name_on_document: None,
            notes: None,
        })
        .unwrap();
    book.run_txn(|tx| {
        let mut patch = Map::new();
        patch.insert("version".to_string(), Value::from(i64::MAX));
        tx.update("identity_document", &Value::from(doc.id), patch)?;
        Ok(())
    })
    .unwrap();
    assert_eq!(
        book.update_identity_document(UpdateIdentityDocument {
            id: doc.id,
            expected_version: i64::MAX,
            person_id: p1,
            doc_type: "passport".to_string(),
            issuing_region: Some("US".to_string()),
            document_number: None,
            clear_document_number: false,
            last4: None,
            license_class: None,
            endorsements: None,
            restrictions: None,
            issued_on: None,
            expires_on: None,
            name_on_document: None,
            notes: None,
        })
        .err(),
        Some(BookError::Money(MoneyError::Overflow))
    );

    // 3. loyalty_program
    let prog = book
        .create_loyalty_program(NewLoyaltyProgram {
            name: "qa-verify-miles".to_string(),
            kind: "airline".to_string(),
            unit: "miles".to_string(),
            primary_owner_id: p1,
            additional_owner_ids: vec![],
            linked_account_ids: vec![],
            expiration_policy: None,
            next_expiration_on: None,
            next_expiration_amount: None,
            login_url: None,
            login_username: None,
            notes: None,
        })
        .unwrap();
    book.run_txn(|tx| {
        let mut patch = Map::new();
        patch.insert("version".to_string(), Value::from(i64::MAX));
        tx.update("loyalty_program", &Value::from(prog.id), patch)?;
        Ok(())
    })
    .unwrap();
    assert_eq!(
        book.update_loyalty_program(UpdateLoyaltyProgram {
            id: prog.id,
            expected_version: i64::MAX,
            name: "qa-verify-miles".to_string(),
            kind: "airline".to_string(),
            unit: "miles".to_string(),
            primary_owner_id: p1,
            additional_owner_ids: vec![],
            linked_account_ids: vec![],
            expiration_policy: None,
            next_expiration_on: None,
            next_expiration_amount: None,
            login_url: None,
            login_username: None,
            notes: None,
        })
        .err(),
        Some(BookError::Money(MoneyError::Overflow))
    );

    // 4. tax_installment
    let ty = book
        .create_tax_year(NewTaxYear {
            year: 2026,
            person_id: Some(p1),
            label: Some("2026 Est".to_string()),
            notes: None,
            seed_us_quarterly: false,
        })
        .unwrap();
    let inst = book
        .add_tax_installment(NewTaxInstallment {
            tax_year_id: ty.id,
            period_label: "Q1".to_string(),
            due_date: Date::from_ymd(2026, 4, 15),
            amount_due: Some(50_000),
            notes: None,
        })
        .unwrap();
    book.run_txn(|tx| {
        let mut patch = Map::new();
        patch.insert("version".to_string(), Value::from(i64::MAX));
        tx.update("tax_installment", &Value::from(inst.id), patch)?;
        Ok(())
    })
    .unwrap();
    assert_eq!(
        book.update_tax_installment(UpdateTaxInstallment {
            id: inst.id,
            expected_version: i64::MAX,
            period_label: "Q1".to_string(),
            due_date: Date::from_ymd(2026, 4, 15),
            amount_due: Some(60_000),
            notes: None,
        })
        .err(),
        Some(BookError::Money(MoneyError::Overflow))
    );

    // 5. contribution_entry
    let ret = add_account(&mut book, p1, "qa-verify-ira", "retirement", "USD");
    let entry = book
        .add_contribution_entry(NewContributionEntry {
            account_id: ret.id,
            contributed_on: today,
            tax_year: 2026,
            amount: 100_000,
            source: "employee".to_string(),
            notes: None,
        })
        .unwrap();
    book.run_txn(|tx| {
        let mut patch = Map::new();
        patch.insert("version".to_string(), Value::from(i64::MAX));
        tx.update("contribution_entry", &Value::from(entry.id), patch)?;
        Ok(())
    })
    .unwrap();
    assert_eq!(
        book.update_contribution_entry(UpdateContributionEntry {
            id: entry.id,
            expected_version: i64::MAX,
            account_id: ret.id,
            contributed_on: today,
            tax_year: 2026,
            amount: 110_000,
            source: "employee".to_string(),
            notes: None,
        })
        .err(),
        Some(BookError::Money(MoneyError::Overflow))
    );
}

#[test]
fn wave2_compiled_register_filter_matches_int_bool_date_and_money_predicates() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, _path, mut book) = open_migrated_book(today);
    book.upsert_currency("JPY", 0).unwrap();
    let p1 = add_adult(&mut book, "qa-verify-filt-owner");

    let usd_card = book
        .create_account(NewAccount {
            name: "Filter USD Card".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: p1,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit: Some(500_000),
            annual_fee: None,
            due_day: Some(15),
            statement_close_day: Some(20),
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: Some("4242".to_string()),
            business: Some(true),
        })
        .unwrap();
    let jpy_cash = add_account(&mut book, p1, "Filter JPY Cash", "checking", "JPY");

    book.save_balance(SaveBalance {
        account_id: usd_card.id,
        expected_version: usd_card.version,
        idempotency_key: uuid::Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(123_456),
            as_of: today,
        },
    })
    .unwrap();
    book.save_balance(SaveBalance {
        account_id: jpy_cash.id,
        expected_version: jpy_cash.version,
        idempotency_key: uuid::Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(50_000),
            as_of: today,
        },
    })
    .unwrap();

    let run = |field: &str, val: &str| {
        book.list_accounts(RegisterFilter {
            include_entities: Some(true),
            filter_field: Some(field.to_string()),
            filter_value: Some(val.to_string()),
            ..Default::default()
        })
        .unwrap()
    };

    // Exact integer semantics (leading zero or '+' must not match).
    assert_eq!(run("id", &usd_card.id.to_string()).len(), 1);
    assert!(run("id", &format!("0{}", usd_card.id)).is_empty());
    assert!(run("id", &format!("+{}", usd_card.id)).is_empty());
    assert_eq!(run("due_day", "15").len(), 1);

    // Date stack-buffer substring checks.
    assert_eq!(run("opened_on", "2026-04").len(), 2);
    assert_eq!(run("last_checked", "2026-04-01").len(), 2);
    assert!(run("last_checked", "2025-12").is_empty());

    // Boolean equality.
    assert_eq!(run("business", "true").len(), 1);
    assert_eq!(run("business", "false").len(), 1);
    assert_eq!(run("counts_toward_net_worth", "true").len(), 2);
    assert!(run("business", "yes").is_empty());

    // Money filter (minor integer, currency-formatted, decimal, substring, scale-0 JPY).
    for needle in ["123456", "$1,234.56", "1234.56", "1234", "234.56"] {
        let hits = run("balance", needle);
        assert_eq!(hits.len(), 1, "expected USD card match for {needle:?}");
        assert_eq!(hits[0].id, usd_card.id);
    }
    for needle in ["50000", "¥50,000", "500"] {
        let hits = run("balance", needle);
        assert_eq!(hits.len(), 1, "expected JPY cash match for {needle:?}");
        assert_eq!(hits[0].id, jpy_cash.id);
    }
}

#[test]
fn wave3_extras_update_succeeds_for_future_dated_accounts_and_loyalty_clock_skew() {
    let today = Date::from_ymd(2026, 4, 1);
    let future_open = Date::from_ymd(2026, 5, 1);
    let (_dir, _path, mut book) = open_migrated_book(today);
    let p1 = add_adult(&mut book, "qa-verify-wave3-owner");

    let card = add_account(&mut book, p1, "Future Card", "credit_card", "USD");
    let cash = add_account(&mut book, p1, "Future Checking", "checking", "USD");

    // Push `opened_on` into the future so `list_cards`/`list_cash_accounts` as of `today`
    // would filter them out; `set_card_extras` & `set_cash_account_extras` must still succeed
    // atomically in-transaction!
    book.run_txn(|tx| {
        for id in [card.id, cash.id] {
            let mut patch = Map::new();
            patch.insert("opened_on".to_string(), Value::from(future_open.to_string()));
            tx.update("account", &Value::from(id), patch)?;
        }
        Ok(())
    })
    .unwrap();

    let updated_card = book
        .set_card_extras(CardExtrasInput {
            account_id: card.id,
            full_number: Some("4111-2222-3333-9876".to_string()),
            clear_full_number: false,
            last4: None,
            expiration: None,
            clear_expiration: false,
            cvv: None,
            clear_cvv: false,
            pin: None,
            clear_pin: false,
            network: Some("Visa".to_string()),
            product: Some("Future Rewards".to_string()),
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
            autopay_day: Some(10),
            pay_from_account_id: Some(cash.id),
            debit_draws_from_account_id: None,
        })
        .unwrap();
    assert_eq!(updated_card.account.id, card.id);
    assert_eq!(updated_card.account.last4.as_deref(), Some("9876"));
    assert_eq!(updated_card.network.as_deref(), Some("Visa"));
    assert_eq!(
        updated_card.pay_from_account_name.as_deref(),
        Some("Future Checking")
    );

    let updated_cash = book
        .set_cash_account_extras(CashExtrasInput {
            account_id: cash.id,
            apy_bps: Some(425),
            account_number: Some("9988776655".to_string()),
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
            promo_text: Some("Bonus".to_string()),
            promo_ends_on: None,
            atm_rebate: None,
        })
        .unwrap();
    assert_eq!(updated_cash.account.id, cash.id);
    assert_eq!(updated_cash.account.last4.as_deref(), Some("6655"));
    assert_eq!(updated_cash.apy_bps, Some(425));

    // Verify monotonic `loyalty_observation.recorded_at` even when an existing observation has a
    // far-future timestamp (simulating backward clock skew).
    let prog = book
        .create_loyalty_program(NewLoyaltyProgram {
            name: "Clock Skew Miles".to_string(),
            kind: "airline".to_string(),
            unit: "miles".to_string(),
            primary_owner_id: p1,
            additional_owner_ids: vec![],
            linked_account_ids: vec![],
            expiration_policy: None,
            next_expiration_on: None,
            next_expiration_amount: None,
            login_url: None,
            login_username: None,
            notes: None,
        })
        .unwrap();
    let after_first = book
        .save_loyalty_balance(LoyaltyBalanceEdit {
            program_id: prog.id,
            expected_version: prog.version,
            balance: Some(10_000),
            as_of: today,
        })
        .unwrap();
    book.run_txn(|tx| {
        for row in tx.all_rows("loyalty_observation")? {
            if let Some(id) = row.values.get("id").and_then(Value::as_i64) {
                let mut patch = Map::new();
                patch.insert("recorded_at".to_string(), Value::from(9_000_000_000_000_000i64));
                tx.update("loyalty_observation", &Value::from(id), patch)?;
            }
        }
        Ok(())
    })
    .unwrap();
    let after_second = book
        .save_loyalty_balance(LoyaltyBalanceEdit {
            program_id: prog.id,
            expected_version: after_first.version,
            balance: Some(25_000),
            as_of: today,
        })
        .unwrap();
    assert_eq!(after_second.balance, Some(25_000));
}

#[test]
fn upsert_currency_enforces_new_iso_scales_and_preserves_legacy_scales() {
    let (_dir, _path, mut book) = open_migrated_book(Date::from_ymd(2026, 6, 15));
    for code in ["XCG", "ZWG"] {
        assert_eq!(
            book.upsert_currency(code, 4).err(),
            Some(BookError::InvalidConstraint(ConstraintKind::Validation))
        );
        assert_eq!(book.upsert_currency(code, 2).unwrap().scale, 2);
        book.delete_currency(code).unwrap();

        // Seed the registration that an older build could have accepted.
        book.run_txn(|tx| {
            tx.insert(
                "currency",
                Map::from_iter([
                    ("code".into(), Value::from(code)),
                    ("scale".into(), Value::from(4)),
                ]),
            )?;
            Ok(())
        })
        .unwrap();
        assert_eq!(book.upsert_currency(code, 4).unwrap().scale, 4);
        assert_eq!(
            book.upsert_currency(code, 2).err(),
            Some(BookError::InvalidConstraint(ConstraintKind::Validation))
        );
        assert_eq!(book.currency_scale(code).unwrap(), 4);
    }
}

#[test]
fn backup_tree_and_rekey_root_are_owner_only_and_future_history_is_rejected() {
    let today = Date::from_ymd(2026, 8, 1);
    let (tmp, book_path, mut book) = open_migrated_book(today);
    let owner = add_adult(&mut book, "qa-verify-mode-owner");
    add_account(&mut book, owner, "qa-verify-mode-checking", "checking", "USD");
    let dest = tmp.path().join("qa-verify-mode-backup");
    book.backup_to(&dest).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fn walk(dir: &Path) {
            let mode = fs::metadata(dir).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o700, "{}", dir.display());
            for entry in fs::read_dir(dir).unwrap().flatten() {
                let path = entry.path();
                let meta = fs::symlink_metadata(&path).unwrap();
                if meta.is_dir() && !meta.file_type().is_symlink() {
                    walk(&path);
                }
            }
        }
        walk(&dest);
    }
    book.close().unwrap();

    let future = SCHEMA_VERSION + 1;
    {
        let db = mongreldb_kit::Database::open_encrypted(&book_path, "qa-verify-hardening-pass-1234").unwrap();
        db.sql(&format!(
            "INSERT INTO __kit_schema_migrations (version, name, checksum, applied_at, kit_version, status) VALUES ({future}, 'qa-verify-future', 'qa', '2026-01-01T00:00:00Z', '0.67.1', 'applied')"
        ))
        .unwrap();
        db.checkpoint().unwrap();
        db.close().unwrap();
    }
    assert!(matches!(
        rekey_book(&book_path, "qa-verify-hardening-pass-1234", "qa-verify-hardening-new-pass"),
        Err(BookError::Migration(_))
    ));
    for entry in fs::read_dir(tmp.path()).unwrap().flatten() {
        assert!(!entry.file_name().to_string_lossy().contains("caishen-rekey"));
    }
    let reopened = Book::open(&book_path, "qa-verify-hardening-pass-1234").unwrap();
    assert_eq!(reopened.list_accounts(RegisterFilter::default()).unwrap().len(), 1);
    reopened.close().unwrap();
}

#[test]
fn get_attachment_meta_and_bounded_read_skip_payload_until_cap_fits() {
    let today = Date::from_ymd(2026, 4, 1);
    let (_dir, _path, mut book) = open_migrated_book(today);
    let owner = add_adult(&mut book, "qa-verify-att-meta");
    let acc = add_account(
        &mut book,
        owner,
        "qa-verify-att-meta-acct",
        "checking",
        "USD",
    );
    let payload = vec![0x11, 0x22, 0x33, 0x44, 0x55];
    let att = book
        .add_attachment(NewAttachment {
            record_table: "account".to_string(),
            record_id: acc.id,
            filename: "qa-verify-note.bin".to_string(),
            mime_type: "application/octet-stream".to_string(),
            bytes: payload.clone(),
            notes: Some("qa-verify-meta-only".to_string()),
        })
        .unwrap();

    book.reset_attachment_blob_read_count();
    assert_eq!(book.get_attachment_meta(att.id).unwrap(), att);
    assert_eq!(book.attachment_blob_read_count(), 0);

    match book.get_attachment_meta(999_999) {
        Err(BookError::Other(msg)) => assert!(msg.contains("not found"), "{msg}"),
        other => panic!("expected attachment_meta not found, got {other:?}"),
    }
    assert_eq!(book.attachment_blob_read_count(), 0);

    assert_eq!(
        book.read_attachment_bytes_bounded(att.id, payload.len() - 1)
            .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );
    assert_eq!(
        book.attachment_blob_read_count(),
        0,
        "undersized cap must reject before any attachment_blob or attachment_chunk read"
    );

    let fetched = book
        .read_attachment_bytes_bounded(att.id, payload.len())
        .unwrap();
    assert_eq!(fetched.meta, att);
    assert_eq!(fetched.bytes, payload);
    assert_eq!(book.attachment_blob_read_count(), 1);

    book.reset_attachment_blob_read_count();
    match book.read_attachment_bytes_bounded(999_999, 1024) {
        Err(BookError::Other(msg)) => assert!(msg.contains("not found"), "{msg}"),
        other => panic!("expected attachment_meta not found, got {other:?}"),
    }
    assert_eq!(book.attachment_blob_read_count(), 0);

    book.lock();
    assert_eq!(
        book.get_attachment_meta(att.id).err(),
        Some(BookError::Locked)
    );
    assert_eq!(
        book.read_attachment_bytes_bounded(att.id, payload.len())
            .err(),
        Some(BookError::Locked)
    );
}
