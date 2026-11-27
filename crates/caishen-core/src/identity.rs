use serde::{Deserialize, Serialize};

use crate::time::Date;

/// Input for creating an identity document (`SPEC.md` section 17).
///
/// `document_number` is stored encrypted and non-indexable; `last4` is derived automatically when
/// omitted and serves as the searchable non-secret handle.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewIdentityDocument {
    pub person_id: i64,
    pub doc_type: String,
    pub issuing_region: Option<String>,
    pub document_number: Option<String>,
    pub last4: Option<String>,
    pub license_class: Option<String>,
    pub endorsements: Option<String>,
    pub restrictions: Option<String>,
    pub issued_on: Option<Date>,
    pub expires_on: Option<Date>,
    pub name_on_document: Option<String>,
    pub notes: Option<String>,
}

/// Input for updating an identity document with optimistic concurrency (`expected_version`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateIdentityDocument {
    pub id: i64,
    pub expected_version: i64,
    pub person_id: i64,
    pub doc_type: String,
    pub issuing_region: Option<String>,
    pub document_number: Option<String>,
    pub clear_document_number: bool,
    pub last4: Option<String>,
    pub license_class: Option<String>,
    pub endorsements: Option<String>,
    pub restrictions: Option<String>,
    pub issued_on: Option<Date>,
    pub expires_on: Option<Date>,
    pub name_on_document: Option<String>,
    pub notes: Option<String>,
}

/// Materialized non-secret identity document row (`SPEC.md` section 17).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IdentityDocumentRow {
    pub id: i64,
    pub person_id: i64,
    pub person_name: String,
    pub doc_type: String,
    pub issuing_region: Option<String>,
    pub has_document_number: bool,
    pub last4: Option<String>,
    pub license_class: Option<String>,
    pub endorsements: Option<String>,
    pub restrictions: Option<String>,
    pub issued_on: Option<Date>,
    pub expires_on: Option<Date>,
    pub days_until_expiry: Option<i64>,
    pub name_on_document: Option<String>,
    pub notes: Option<String>,
    pub version: i64,
}

/// Input for recording a credit score observation (`SPEC.md` section 17).
///
/// Scores never affect net worth, footers, or any other calculation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewCreditScore {
    pub person_id: i64,
    pub bureau: String,
    pub score: i64,
    pub recorded_on: Date,
    pub notes: Option<String>,
}

/// Input for updating a credit score observation with optimistic concurrency (`expected_version`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateCreditScore {
    pub id: i64,
    pub expected_version: i64,
    pub person_id: i64,
    pub bureau: String,
    pub score: i64,
    pub recorded_on: Date,
    pub notes: Option<String>,
}

/// Materialized credit score row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreditScoreRow {
    pub id: i64,
    pub person_id: i64,
    pub person_name: String,
    pub bureau: String,
    pub score: i64,
    pub recorded_on: Date,
    pub notes: Option<String>,
    pub version: i64,
}

#[cfg(feature = "engine")]
mod engine_identity {
    use std::collections::HashMap;

    use mongreldb_kit::{Row, Transaction};
    use serde_json::{Map, Value};

    use crate::book::map_kit_err;
    use crate::time::Date;
    use crate::{Book, BookError, ConstraintKind};

    use super::{
        CreditScoreRow, IdentityDocumentRow, NewCreditScore, NewIdentityDocument,
        UpdateCreditScore, UpdateIdentityDocument,
    };

    fn clean_opt(value: Option<String>) -> Option<String> {
        value.and_then(|s| {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        })
    }

    fn derive_last4(secret: &str) -> Option<String> {
        let trimmed = secret.trim();
        if trimmed.is_empty() {
            return None;
        }
        let chars: Vec<char> = trimmed.chars().collect();
        let start = chars.len().saturating_sub(4);
        Some(chars[start..].iter().collect())
    }

    fn get_str(row: &Row, col: &str) -> Option<String> {
        row.values
            .get(col)
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
    }

    fn get_i64(row: &Row, col: &str) -> Option<i64> {
        row.values.get(col).and_then(Value::as_i64)
    }

    fn get_date(row: &Row, col: &str) -> Option<Date> {
        row.values
            .get(col)
            .and_then(Value::as_str)
            .and_then(Date::parse_iso)
    }

    fn load_people_names(tx: &Transaction<'_>) -> Result<HashMap<i64, String>, BookError> {
        let mut people = HashMap::new();
        for row in tx.all_rows("person").map_err(map_kit_err)? {
            if let Some(id) = get_i64(&row, "id") {
                people.insert(id, get_str(&row, "preferred_name").unwrap_or_default());
            }
        }
        Ok(people)
    }

    fn build_doc_row(
        row: &Row,
        people: &HashMap<i64, String>,
        today: Date,
    ) -> IdentityDocumentRow {
        let person_id = get_i64(row, "person_id").unwrap_or(0);
        let expires_on = get_date(row, "expires_on");
        let days_until_expiry = expires_on.map(|d| d.days_since(today));
        let has_document_number =
            get_str(row, "document_number").is_some_and(|s| !s.is_empty());
        IdentityDocumentRow {
            id: get_i64(row, "id").unwrap_or(0),
            person_id,
            person_name: people.get(&person_id).cloned().unwrap_or_default(),
            doc_type: get_str(row, "doc_type").unwrap_or_default(),
            issuing_region: get_str(row, "issuing_region"),
            has_document_number,
            last4: get_str(row, "last4"),
            license_class: get_str(row, "license_class"),
            endorsements: get_str(row, "endorsements"),
            restrictions: get_str(row, "restrictions"),
            issued_on: get_date(row, "issued_on"),
            expires_on,
            days_until_expiry,
            name_on_document: get_str(row, "name_on_document"),
            notes: get_str(row, "notes"),
            version: get_i64(row, "version").unwrap_or(1),
        }
    }

    fn build_score_row(row: &Row, people: &HashMap<i64, String>) -> CreditScoreRow {
        let person_id = get_i64(row, "person_id").unwrap_or(0);
        CreditScoreRow {
            id: get_i64(row, "id").unwrap_or(0),
            person_id,
            person_name: people.get(&person_id).cloned().unwrap_or_default(),
            bureau: get_str(row, "bureau").unwrap_or_default(),
            score: get_i64(row, "score").unwrap_or(0),
            recorded_on: get_date(row, "recorded_on")
                .unwrap_or_else(|| Date::from_ymd(1970, 1, 1)),
            notes: get_str(row, "notes"),
            version: get_i64(row, "version").unwrap_or(1),
        }
    }

    impl Book {
        /// Lists non-secret identity documents, optionally filtered by `person_id`.
        pub fn list_identity_documents(
            &self,
            person_id: Option<i64>,
        ) -> Result<Vec<IdentityDocumentRow>, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let tx = db.begin().map_err(map_kit_err)?;
            let people = load_people_names(&tx)?;
            let mut out = Vec::new();
            for row in tx.all_rows("identity_document").map_err(map_kit_err)? {
                let doc = build_doc_row(&row, &people, today);
                if let Some(pid) = person_id {
                    if doc.person_id != pid {
                        continue;
                    }
                }
                out.push(doc);
            }
            out.sort_by(|a, b| {
                (&a.person_name, &a.doc_type, a.expires_on, a.id).cmp(&(
                    &b.person_name,
                    &b.doc_type,
                    b.expires_on,
                    b.id,
                ))
            });
            Ok(out)
        }

        /// Creates a new identity document with encrypted `document_number` and derived `last4`.
        pub fn create_identity_document(
            &mut self,
            input: NewIdentityDocument,
        ) -> Result<IdentityDocumentRow, BookError> {
            if input.doc_type.trim().is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("person", &Value::from(input.person_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
            }

            let secret_num = clean_opt(input.document_number);
            let derived_last4 = clean_opt(input.last4)
                .or_else(|| secret_num.as_deref().and_then(derive_last4));

            let mut rec = Map::new();
            rec.insert("person_id".to_string(), Value::from(input.person_id));
            rec.insert("doc_type".to_string(), Value::from(input.doc_type.trim()));
            rec.insert(
                "issuing_region".to_string(),
                clean_opt(input.issuing_region).map_or(Value::Null, Value::from),
            );
            rec.insert(
                "document_number".to_string(),
                secret_num.map_or(Value::Null, Value::from),
            );
            rec.insert(
                "last4".to_string(),
                derived_last4.map_or(Value::Null, Value::from),
            );
            rec.insert(
                "license_class".to_string(),
                clean_opt(input.license_class).map_or(Value::Null, Value::from),
            );
            rec.insert(
                "endorsements".to_string(),
                clean_opt(input.endorsements).map_or(Value::Null, Value::from),
            );
            rec.insert(
                "restrictions".to_string(),
                clean_opt(input.restrictions).map_or(Value::Null, Value::from),
            );
            rec.insert(
                "issued_on".to_string(),
                input
                    .issued_on
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            rec.insert(
                "expires_on".to_string(),
                input
                    .expires_on
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            rec.insert(
                "name_on_document".to_string(),
                clean_opt(input.name_on_document).map_or(Value::Null, Value::from),
            );
            rec.insert(
                "notes".to_string(),
                clean_opt(input.notes).map_or(Value::Null, Value::from),
            );
            rec.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("identity_document", rec).map_err(map_kit_err)?;
            let people = load_people_names(&tx)?;
            let out = build_doc_row(&inserted, &people, today);
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Updates an identity document with optimistic concurrency (`expected_version`).
        pub fn update_identity_document(
            &mut self,
            input: UpdateIdentityDocument,
        ) -> Result<IdentityDocumentRow, BookError> {
            if input.doc_type.trim().is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let existing = tx
                .get_by_pk("identity_document", &Value::from(input.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| {
                    BookError::Other(format!("identity_document {} not found", input.id))
                })?;
            let current_version = get_i64(&existing, "version").unwrap_or(1);
            if current_version != input.expected_version {
                return Err(BookError::Conflict);
            }
            if tx
                .get_by_pk("person", &Value::from(input.person_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
            }

            let mut patch = Map::new();
            patch.insert("person_id".to_string(), Value::from(input.person_id));
            patch.insert("doc_type".to_string(), Value::from(input.doc_type.trim()));
            patch.insert(
                "issuing_region".to_string(),
                clean_opt(input.issuing_region).map_or(Value::Null, Value::from),
            );
            if input.clear_document_number {
                patch.insert("document_number".to_string(), Value::Null);
                patch.insert("last4".to_string(), Value::Null);
            } else if let Some(num) = clean_opt(input.document_number) {
                let l4 = clean_opt(input.last4).or_else(|| derive_last4(&num));
                patch.insert("document_number".to_string(), Value::from(num));
                patch.insert("last4".to_string(), l4.map_or(Value::Null, Value::from));
            } else if let Some(l4) = clean_opt(input.last4) {
                patch.insert("last4".to_string(), Value::from(l4));
            }
            patch.insert(
                "license_class".to_string(),
                clean_opt(input.license_class).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "endorsements".to_string(),
                clean_opt(input.endorsements).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "restrictions".to_string(),
                clean_opt(input.restrictions).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "issued_on".to_string(),
                input
                    .issued_on
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            patch.insert(
                "expires_on".to_string(),
                input
                    .expires_on
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            patch.insert(
                "name_on_document".to_string(),
                clean_opt(input.name_on_document).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "notes".to_string(),
                clean_opt(input.notes).map_or(Value::Null, Value::from),
            );
            patch.insert("version".to_string(), Value::from(current_version + 1));

            let updated = tx
                .update("identity_document", &Value::from(input.id), patch)
                .map_err(map_kit_err)?;
            let people = load_people_names(&tx)?;
            let out = build_doc_row(&updated, &people, today);
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Deletes an identity document by id.
        pub fn delete_identity_document(&mut self, id: i64) -> Result<(), BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "identity_document", id)?;
            tx.delete("identity_document", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Lists all credit score history rows newest first, optionally filtered by `person_id`.
        pub fn list_credit_scores(
            &self,
            person_id: Option<i64>,
        ) -> Result<Vec<CreditScoreRow>, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let tx = db.begin().map_err(map_kit_err)?;
            let people = load_people_names(&tx)?;
            let mut out = Vec::new();
            for row in tx.all_rows("credit_score").map_err(map_kit_err)? {
                let s = build_score_row(&row, &people);
                if let Some(pid) = person_id {
                    if s.person_id != pid {
                        continue;
                    }
                }
                out.push(s);
            }
            out.sort_by(|a, b| b.recorded_on.cmp(&a.recorded_on).then_with(|| b.id.cmp(&a.id)));
            Ok(out)
        }

        /// Lists the latest credit score per `(person, bureau)` (`SPEC.md` section 17).
        pub fn list_latest_credit_scores(
            &self,
            person_id: Option<i64>,
        ) -> Result<Vec<CreditScoreRow>, BookError> {
            let all = self.list_credit_scores(person_id)?;
            let mut latest: HashMap<(i64, String), CreditScoreRow> = HashMap::new();
            for s in all {
                let key = (s.person_id, s.bureau.trim().to_lowercase());
                let replace = match latest.get(&key) {
                    None => true,
                    Some(prev) => (s.recorded_on, s.id) > (prev.recorded_on, prev.id),
                };
                if replace {
                    latest.insert(key, s);
                }
            }
            let mut out: Vec<CreditScoreRow> = latest.into_values().collect();
            out.sort_by(|a, b| {
                (&a.person_name, &a.bureau, a.id).cmp(&(&b.person_name, &b.bureau, b.id))
            });
            Ok(out)
        }

        /// Records a credit score observation (`score > 0`). Does not affect any calculation.
        pub fn add_credit_score(
            &mut self,
            input: NewCreditScore,
        ) -> Result<CreditScoreRow, BookError> {
            if input.bureau.trim().is_empty() || input.score <= 0 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("person", &Value::from(input.person_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
            }
            let mut rec = Map::new();
            rec.insert("person_id".to_string(), Value::from(input.person_id));
            rec.insert("bureau".to_string(), Value::from(input.bureau.trim()));
            rec.insert("score".to_string(), Value::from(input.score));
            rec.insert(
                "recorded_on".to_string(),
                Value::from(input.recorded_on.to_string()),
            );
            rec.insert(
                "notes".to_string(),
                clean_opt(input.notes).map_or(Value::Null, Value::from),
            );
            rec.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("credit_score", rec).map_err(map_kit_err)?;
            let people = load_people_names(&tx)?;
            let out = build_score_row(&inserted, &people);
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Updates an existing credit score observation with optimistic concurrency.
        pub fn update_credit_score(
            &mut self,
            input: UpdateCreditScore,
        ) -> Result<CreditScoreRow, BookError> {
            if input.bureau.trim().is_empty() || input.score <= 0 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let existing = tx
                .get_by_pk("credit_score", &Value::from(input.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("credit_score {} not found", input.id)))?;
            let current_version = get_i64(&existing, "version").unwrap_or(1);
            if current_version != input.expected_version {
                return Err(BookError::Conflict);
            }
            if tx
                .get_by_pk("person", &Value::from(input.person_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
            }

            let mut patch = Map::new();
            patch.insert("person_id".to_string(), Value::from(input.person_id));
            patch.insert("bureau".to_string(), Value::from(input.bureau.trim()));
            patch.insert("score".to_string(), Value::from(input.score));
            patch.insert(
                "recorded_on".to_string(),
                Value::from(input.recorded_on.to_string()),
            );
            patch.insert(
                "notes".to_string(),
                clean_opt(input.notes).map_or(Value::Null, Value::from),
            );
            patch.insert("version".to_string(), Value::from(current_version + 1));

            let updated = tx
                .update("credit_score", &Value::from(input.id), patch)
                .map_err(map_kit_err)?;
            let people = load_people_names(&tx)?;
            let out = build_score_row(&updated, &people);
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Deletes a credit score row by id.
        pub fn delete_credit_score(&mut self, id: i64) -> Result<(), BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "credit_score", id)?;
            tx.delete("credit_score", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }
    }
}
