use caishen_core::*;
use serde_json::{json, Map, Value};

fn json_row(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        _ => panic!("expected JSON object row"),
    }
}

fn open_identity_book(today: Date) -> (tempfile::TempDir, Book, i64, i64) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("qa-verify-identity");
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
            legal_name: "qa-verify-id-legal".to_string(),
            preferred_name: "qa-verify-id".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();

    let checking = book
        .create_account(NewAccount {
            name: "qa-verify-id-checking".to_string(),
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
    book.save_balance(SaveBalance {
        account_id: checking.id,
        expected_version: checking.version,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(500_000),
            as_of: today,
        },
    })
    .unwrap();

    (dir, book, p.id, checking.id)
}

#[test]
fn identity_document_expiration_stored_number_is_secret_and_last4_derived() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, person_id, _checking_id) = open_identity_book(today);

    let passport = book
        .create_identity_document(NewIdentityDocument {
            person_id,
            doc_type: "passport".to_string(),
            issuing_region: Some("United States".to_string()),
            document_number: Some("PASS-SECRET-88991234".to_string()),
            last4: None,
            license_class: None,
            endorsements: None,
            restrictions: None,
            issued_on: Some(Date::from_ymd(2021, 9, 1)),
            expires_on: Some(Date::from_ymd(2026, 9, 1)),
            name_on_document: Some("qa-verify-passport-holder".to_string()),
            notes: Some("qa-verify-passport-note".to_string()),
        })
        .unwrap();

    assert_eq!(passport.expires_on, Some(Date::from_ymd(2026, 9, 1)));
    assert!(passport.has_document_number);
    assert_eq!(passport.last4.as_deref(), Some("1234"));
    assert_eq!(passport.days_until_expiry, Some(78));

    // Explicit reveal returns plaintext secret; search & filter NEVER touch document_number.
    assert_eq!(
        book.reveal_secret("identity_document", passport.id, "document_number")
            .unwrap(),
        Some("PASS-SECRET-88991234".to_string())
    );
    assert!(book.search("PASS-SECRET-88991234").unwrap().is_empty());
    assert!(book
        .search("1234")
        .unwrap()
        .iter()
        .any(|h| h.table == "identity_document" && h.field == "last4"));
    assert!(book
        .search("qa-verify-passport-holder")
        .unwrap()
        .iter()
        .any(|h| h.table == "identity_document" && h.field == "name_on_document"));
    assert_eq!(
        RegisterFilter::validate_field("identity_document", "document_number"),
        Err(BookError::SecretFieldNotFilterable)
    );
    assert!(RegisterFilter::validate_field("identity_document", "last4").is_ok());

    // Updating without document_number preserves secret + last4; clear_document_number clears both.
    let kept = book
        .update_identity_document(UpdateIdentityDocument {
            id: passport.id,
            expected_version: passport.version,
            person_id,
            doc_type: "passport".to_string(),
            issuing_region: Some("United States".to_string()),
            document_number: None,
            clear_document_number: false,
            last4: None,
            license_class: None,
            endorsements: None,
            restrictions: None,
            issued_on: Some(Date::from_ymd(2021, 9, 1)),
            expires_on: Some(Date::from_ymd(2026, 10, 1)),
            name_on_document: Some("qa-verify-passport-holder".to_string()),
            notes: None,
        })
        .unwrap();
    assert!(kept.has_document_number);
    assert_eq!(kept.last4.as_deref(), Some("1234"));
    assert_eq!(kept.expires_on, Some(Date::from_ymd(2026, 10, 1)));

    let cleared = book
        .update_identity_document(UpdateIdentityDocument {
            id: kept.id,
            expected_version: kept.version,
            person_id,
            doc_type: "passport".to_string(),
            issuing_region: Some("United States".to_string()),
            document_number: None,
            clear_document_number: true,
            last4: None,
            license_class: None,
            endorsements: None,
            restrictions: None,
            issued_on: Some(Date::from_ymd(2021, 9, 1)),
            expires_on: Some(Date::from_ymd(2026, 10, 1)),
            name_on_document: None,
            notes: None,
        })
        .unwrap();
    assert!(!cleared.has_document_number);
    assert_eq!(cleared.last4, None);
}

#[test]
fn credit_score_latest_per_person_and_bureau_changes_zero_totals_and_person_in_use() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, person_id, _checking_id) = open_identity_book(today);

    let footer_before = book.footer(RegisterFilter::default()).unwrap();
    let nw_before = book.live_net_worth(None, true).unwrap();
    let snap_before = book.snapshot_now().unwrap();

    // Record older and newer Experian scores + a FICO score.
    book.add_credit_score(NewCreditScore {
        person_id,
        bureau: "Experian".to_string(),
        score: 760,
        recorded_on: Date::from_ymd(2026, 1, 10),
        notes: None,
    })
    .unwrap();
    book.add_credit_score(NewCreditScore {
        person_id,
        bureau: "Experian".to_string(),
        score: 790,
        recorded_on: Date::from_ymd(2026, 6, 1),
        notes: Some("qa-verify-latest-exp".to_string()),
    })
    .unwrap();
    book.add_credit_score(NewCreditScore {
        person_id,
        bureau: "FICO".to_string(),
        score: 800,
        recorded_on: Date::from_ymd(2026, 5, 15),
        notes: None,
    })
    .unwrap();

    // Non-positive score rejected.
    let bad = book.add_credit_score(NewCreditScore {
        person_id,
        bureau: "Equifax".to_string(),
        score: 0,
        recorded_on: today,
        notes: None,
    });
    assert_eq!(
        bad.err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );

    // Latest per (person, bureau) returns Experian 790 and FICO 800; history returns all 3.
    let latest = book.list_latest_credit_scores(Some(person_id)).unwrap();
    assert_eq!(latest.len(), 2);
    assert_eq!(
        latest.iter().find(|s| s.bureau == "Experian").unwrap().score,
        790
    );
    assert_eq!(
        latest.iter().find(|s| s.bureau == "FICO").unwrap().score,
        800
    );
    assert_eq!(book.list_credit_scores(Some(person_id)).unwrap().len(), 3);

    // Scores MUST NOT change any footer, live net worth, or snapshot total!
    let footer_after = book.footer(RegisterFilter::default()).unwrap();
    let nw_after = book.live_net_worth(None, true).unwrap();
    let snap_after = book.snapshot_now().unwrap();
    assert_eq!(footer_after, footer_before);
    assert_eq!(nw_after.total_minor, nw_before.total_minor);
    assert_eq!(snap_after.total_minor, snap_before.total_minor);

    // Person referenced by identity_document or credit_score cannot be deleted (PersonInUse).
    let p_doc = book
        .run_txn(|tx| {
            let p = tx.insert(
                "person",
                json_row(json!({
                    "legal_name": "qa-verify-doc-only-legal",
                    "preferred_name": "qa-verify-doc-only",
                    "kind": "adult",
                    "archived": false
                })),
            )?;
            Ok(p.values.get("id").and_then(Value::as_i64).unwrap())
        })
        .unwrap();
    book.create_identity_document(NewIdentityDocument {
        person_id: p_doc,
        doc_type: "driver_license".to_string(),
        issuing_region: Some("TX".to_string()),
        document_number: None,
        last4: None,
        license_class: Some("C".to_string()),
        endorsements: None,
        restrictions: None,
        issued_on: None,
        expires_on: Some(Date::from_ymd(2028, 1, 1)),
        name_on_document: None,
        notes: None,
    })
    .unwrap();
    assert_eq!(
        book.run_txn(|tx| tx.delete("person", &json!(p_doc))).err(),
        Some(BookError::PersonInUse)
    );

    let p_score = book
        .run_txn(|tx| {
            let p = tx.insert(
                "person",
                json_row(json!({
                    "legal_name": "qa-verify-score-only-legal",
                    "preferred_name": "qa-verify-score-only",
                    "kind": "adult",
                    "archived": false
                })),
            )?;
            Ok(p.values.get("id").and_then(Value::as_i64).unwrap())
        })
        .unwrap();
    book.add_credit_score(NewCreditScore {
        person_id: p_score,
        bureau: "TransUnion".to_string(),
        score: 750,
        recorded_on: today,
        notes: None,
    })
    .unwrap();
    assert_eq!(
        book.run_txn(|tx| tx.delete("person", &json!(p_score)))
            .err(),
        Some(BookError::PersonInUse)
    );
}

#[test]
fn identity_mutations_and_latest_scores_filter_and_dedup_case_insensitively() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, p1, _checking_id) = open_identity_book(today);
    let p2 = book
        .create_person(NewPerson {
            legal_name: "Second Person".to_string(),
            preferred_name: "Sam".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap()
        .id;

    let doc_p2 = book
        .create_identity_document(NewIdentityDocument {
            person_id: p2,
            doc_type: "passport".to_string(),
            issuing_region: Some("CA".to_string()),
            document_number: None,
            last4: Some("4321".to_string()),
            license_class: None,
            endorsements: None,
            restrictions: None,
            issued_on: None,
            expires_on: Some(Date::from_ymd(2027, 6, 15)),
            name_on_document: None,
            notes: None,
        })
        .unwrap();
    assert_eq!(doc_p2.person_name, "Sam");
    assert_eq!(book.list_identity_documents(Some(p1)).unwrap().len(), 0);
    assert_eq!(book.list_identity_documents(Some(p2)).unwrap().len(), 1);

    // Same date, mixed-case bureau names -> higher id wins; distinct person stays isolated.
    let s1 = book
        .add_credit_score(NewCreditScore {
            person_id: p1,
            bureau: "experian".to_string(),
            score: 740,
            recorded_on: today,
            notes: None,
        })
        .unwrap();
    assert_eq!(s1.person_name, "qa-verify-id");
    let s2 = book
        .add_credit_score(NewCreditScore {
            person_id: p1,
            bureau: "Experian".to_string(),
            score: 785,
            recorded_on: today,
            notes: None,
        })
        .unwrap();
    let s_p2 = book
        .add_credit_score(NewCreditScore {
            person_id: p2,
            bureau: "EXPERIAN".to_string(),
            score: 810,
            recorded_on: today,
            notes: None,
        })
        .unwrap();
    assert_eq!(s_p2.person_name, "Sam");

    let latest_p1 = book.list_latest_credit_scores(Some(p1)).unwrap();
    assert_eq!(latest_p1.len(), 1);
    assert_eq!(latest_p1[0].id, s2.id);
    assert_eq!(latest_p1[0].score, 785);
    assert_eq!(latest_p1[0].person_name, "qa-verify-id");

    let latest_all = book.list_latest_credit_scores(None).unwrap();
    assert_eq!(latest_all.len(), 2);
}

fn new_identity_doc(
    person_id: i64,
    doc_type: &str,
    issued_on: Option<Date>,
    expires_on: Option<Date>,
) -> NewIdentityDocument {
    NewIdentityDocument {
        person_id,
        doc_type: doc_type.to_string(),
        issuing_region: None,
        document_number: None,
        last4: None,
        license_class: None,
        endorsements: None,
        restrictions: None,
        issued_on,
        expires_on,
        name_on_document: None,
        notes: None,
    }
}

fn update_identity_dates(
    row: &IdentityDocumentRow,
    expected_version: i64,
    issued_on: Option<Date>,
    expires_on: Option<Date>,
) -> UpdateIdentityDocument {
    UpdateIdentityDocument {
        id: row.id,
        expected_version,
        person_id: row.person_id,
        doc_type: row.doc_type.clone(),
        issuing_region: row.issuing_region.clone(),
        document_number: None,
        clear_document_number: false,
        last4: row.last4.clone(),
        license_class: row.license_class.clone(),
        endorsements: row.endorsements.clone(),
        restrictions: row.restrictions.clone(),
        issued_on,
        expires_on,
        name_on_document: row.name_on_document.clone(),
        notes: row.notes.clone(),
    }
}

#[test]
fn identity_document_dates_allow_equal_and_one_sided_and_reject_reversed() {
    let today = Date::from_ymd(2026, 6, 15);
    let (_dir, mut book, person_id, _checking_id) = open_identity_book(today);
    let issued = Date::from_ymd(2024, 1, 15);
    let same = Date::from_ymd(2026, 1, 15);
    let later = Date::from_ymd(2028, 1, 15);

    let equal = book
        .create_identity_document(new_identity_doc(
            person_id,
            "passport",
            Some(same),
            Some(same),
        ))
        .unwrap();
    assert_eq!(equal.issued_on, Some(same));
    assert_eq!(equal.expires_on, Some(same));

    let issued_only = book
        .create_identity_document(new_identity_doc(
            person_id,
            "license",
            Some(issued),
            None,
        ))
        .unwrap();
    assert_eq!(issued_only.issued_on, Some(issued));
    assert_eq!(issued_only.expires_on, None);

    let expires_only = book
        .create_identity_document(new_identity_doc(
            person_id,
            "residence",
            None,
            Some(later),
        ))
        .unwrap();
    assert_eq!(expires_only.issued_on, None);
    assert_eq!(expires_only.expires_on, Some(later));

    let before = book.list_identity_documents(Some(person_id)).unwrap().len();
    assert_eq!(
        book.create_identity_document(new_identity_doc(
            person_id,
            "visa",
            Some(later),
            Some(issued),
        ))
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );
    assert_eq!(
        book.list_identity_documents(Some(person_id)).unwrap().len(),
        before
    );

    assert_eq!(
        book.update_identity_document(update_identity_dates(
            &equal,
            99,
            Some(issued),
            Some(later),
        ))
        .err(),
        Some(BookError::Conflict)
    );
    assert_eq!(
        book.update_identity_document(update_identity_dates(
            &equal,
            equal.version,
            Some(later),
            Some(issued),
        ))
        .err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );
    let unchanged = book
        .list_identity_documents(Some(person_id))
        .unwrap()
        .into_iter()
        .find(|row| row.id == equal.id)
        .unwrap();
    assert_eq!(unchanged.version, equal.version);
    assert_eq!(unchanged.issued_on, Some(same));
    assert_eq!(unchanged.expires_on, Some(same));

    book.run_txn(|tx| {
        let mut patch = Map::new();
        patch.insert("issued_on".to_string(), Value::from("2026-06-01"));
        patch.insert("expires_on".to_string(), Value::from("2026-01-01"));
        tx.update("identity_document", &Value::from(equal.id), patch)?;
        Ok(())
    })
    .unwrap();
    let reversed = book
        .list_identity_documents(Some(person_id))
        .unwrap()
        .into_iter()
        .find(|row| row.id == equal.id)
        .unwrap();
    assert_eq!(reversed.issued_on, Some(Date::from_ymd(2026, 6, 1)));
    assert_eq!(reversed.expires_on, Some(Date::from_ymd(2026, 1, 1)));
    assert_eq!(reversed.version, equal.version);

    let fixed = book
        .update_identity_document(update_identity_dates(
            &reversed,
            reversed.version,
            Some(issued),
            Some(later),
        ))
        .unwrap();
    assert_eq!(fixed.issued_on, Some(issued));
    assert_eq!(fixed.expires_on, Some(later));
    assert!(fixed.version > reversed.version);
}
