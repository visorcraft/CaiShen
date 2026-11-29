use std::fmt;

use serde::{Deserialize, Serialize};

use crate::time::Date;

/// Input for creating an identity document (`SPEC.md` section 17).
///
/// `document_number` is stored encrypted and non-indexable; `last4` is derived automatically when
/// omitted and serves as the searchable non-secret handle.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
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

impl fmt::Debug for NewIdentityDocument {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("NewIdentityDocument")
            .field("person_id", &self.person_id)
            .field("doc_type", &self.doc_type)
            .field("issuing_region", &self.issuing_region)
            .field(
                "document_number",
                &self.document_number.as_ref().map(|_| "[REDACTED]"),
            )
            .field("last4", &self.last4)
            .field("license_class", &self.license_class)
            .field("endorsements", &self.endorsements)
            .field("restrictions", &self.restrictions)
            .field("issued_on", &self.issued_on)
            .field("expires_on", &self.expires_on)
            .field("name_on_document", &self.name_on_document)
            .field("notes", &self.notes)
            .finish()
    }
}

/// Input for updating an identity document with optimistic concurrency (`expected_version`).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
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

impl fmt::Debug for UpdateIdentityDocument {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("UpdateIdentityDocument")
            .field("id", &self.id)
            .field("expected_version", &self.expected_version)
            .field("person_id", &self.person_id)
            .field("doc_type", &self.doc_type)
            .field("issuing_region", &self.issuing_region)
            .field(
                "document_number",
                &self.document_number.as_ref().map(|_| "[REDACTED]"),
            )
            .field("clear_document_number", &self.clear_document_number)
            .field("last4", &self.last4)
            .field("license_class", &self.license_class)
            .field("endorsements", &self.endorsements)
            .field("restrictions", &self.restrictions)
            .field("issued_on", &self.issued_on)
            .field("expires_on", &self.expires_on)
            .field("name_on_document", &self.name_on_document)
            .field("notes", &self.notes)
            .finish()
    }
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
    use crate::row_util::{
        clean_opt, derive_last4, load_people_names, next_version, row_has_nonempty_str,
        row_i64 as get_i64, row_opt_date as get_date, row_opt_str as get_str, row_str,
        row_str_or_empty,
    };
    use crate::time::Date;
    use crate::{Book, BookError, ConstraintKind};

    use super::{
        CreditScoreRow, IdentityDocumentRow, NewCreditScore, NewIdentityDocument,
        UpdateCreditScore, UpdateIdentityDocument,
    };

    fn lookup_person_name_by_pk(
        tx: &Transaction<'_>,
        person_id: i64,
    ) -> Result<String, BookError> {
        Ok(tx
            .get_by_pk("person", &Value::from(person_id))
            .map_err(map_kit_err)?
            .map(|p| row_str_or_empty(&p, "preferred_name"))
            .unwrap_or_default())
    }

    fn build_doc_row_with_name(
        row: &Row,
        person_name: String,
        today: Date,
    ) -> IdentityDocumentRow {
        let person_id = get_i64(row, "person_id").unwrap_or(0);
        let expires_on = get_date(row, "expires_on");
        let days_until_expiry = expires_on.map(|d| d.days_since(today));
        let has_document_number = row_has_nonempty_str(row, "document_number");
        IdentityDocumentRow {
            id: get_i64(row, "id").unwrap_or(0),
            person_id,
            person_name,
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

    fn build_score_row_with_name(row: &Row, person_name: String) -> CreditScoreRow {
        let person_id = get_i64(row, "person_id").unwrap_or(0);
        CreditScoreRow {
            id: get_i64(row, "id").unwrap_or(0),
            person_id,
            person_name,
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
            let (single_name, people) = match person_id {
                Some(pid) => (Some(lookup_person_name_by_pk(&tx, pid)?), HashMap::new()),
                None => (None, load_people_names(&tx)?),
            };
            let mut out = Vec::new();
            for row in tx.all_rows("identity_document").map_err(map_kit_err)? {
                let row_pid = get_i64(&row, "person_id").unwrap_or(0);
                if let Some(pid) = person_id {
                    if row_pid != pid {
                        continue;
                    }
                }
                let pname = single_name
                    .clone()
                    .unwrap_or_else(|| people.get(&row_pid).cloned().unwrap_or_default());
                out.push(build_doc_row_with_name(&row, pname, today));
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
            if input.doc_type.trim().is_empty()
                || input.issued_on.zip(input.expires_on).is_some_and(|(issued, expires)| expires < issued)
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            let person = tx
                .get_by_pk("person", &Value::from(input.person_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
            let person_name = row_str_or_empty(&person, "preferred_name");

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
            let out = build_doc_row_with_name(&inserted, person_name, today);
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Updates an identity document with optimistic concurrency (`expected_version`).
        pub fn update_identity_document(
            &mut self,
            input: UpdateIdentityDocument,
        ) -> Result<IdentityDocumentRow, BookError> {
            if input.doc_type.trim().is_empty()
                || input.issued_on.zip(input.expires_on).is_some_and(|(issued, expires)| expires < issued)
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let _write_guard = self.backup_gate.enter_write();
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
            let person = tx
                .get_by_pk("person", &Value::from(input.person_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
            let person_name = row_str_or_empty(&person, "preferred_name");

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
            patch.insert(
                "version".to_string(),
                Value::from(next_version(current_version)?),
            );

            let updated = tx
                .update("identity_document", &Value::from(input.id), patch)
                .map_err(map_kit_err)?;
            let out = build_doc_row_with_name(&updated, person_name, today);
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Deletes an identity document by id.
        pub fn delete_identity_document(&mut self, id: i64) -> Result<(), BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let _write_guard = self.backup_gate.enter_write();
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
            let (single_name, people) = match person_id {
                Some(pid) => (Some(lookup_person_name_by_pk(&tx, pid)?), HashMap::new()),
                None => (None, load_people_names(&tx)?),
            };
            let mut out = Vec::new();
            for row in tx.all_rows("credit_score").map_err(map_kit_err)? {
                let row_pid = get_i64(&row, "person_id").unwrap_or(0);
                if let Some(pid) = person_id {
                    if row_pid != pid {
                        continue;
                    }
                }
                let pname = single_name
                    .clone()
                    .unwrap_or_else(|| people.get(&row_pid).cloned().unwrap_or_default());
                out.push(build_score_row_with_name(&row, pname));
            }
            out.sort_by(|a, b| b.recorded_on.cmp(&a.recorded_on).then_with(|| b.id.cmp(&a.id)));
            Ok(out)
        }

        /// Lists the latest credit score per `(person, bureau)` (`SPEC.md` section 17).
        pub fn list_latest_credit_scores(
            &self,
            person_id: Option<i64>,
        ) -> Result<Vec<CreditScoreRow>, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let tx = db.begin().map_err(map_kit_err)?;
            let mut latest: HashMap<(i64, String), (Date, i64, Row)> = HashMap::new();
            for row in tx.all_rows("credit_score").map_err(map_kit_err)? {
                let row_pid = get_i64(&row, "person_id").unwrap_or(0);
                if let Some(pid) = person_id {
                    if row_pid != pid {
                        continue;
                    }
                }
                let id = get_i64(&row, "id").unwrap_or(0);
                let recorded_on = get_date(&row, "recorded_on")
                    .unwrap_or_else(|| Date::from_ymd(1970, 1, 1));
                let bureau_key = row_str(&row, "bureau")
                    .unwrap_or_default()
                    .trim()
                    .to_lowercase();
                let key = (row_pid, bureau_key);
                let replace = match latest.get(&key) {
                    None => true,
                    Some((prev_date, prev_id, _)) => (recorded_on, id) > (*prev_date, *prev_id),
                };
                if replace {
                    latest.insert(key, (recorded_on, id, row));
                }
            }
            if latest.is_empty() {
                return Ok(Vec::new());
            }
            let (single_name, people) = match person_id {
                Some(pid) => (Some(lookup_person_name_by_pk(&tx, pid)?), HashMap::new()),
                None => (None, load_people_names(&tx)?),
            };
            let mut out: Vec<CreditScoreRow> = latest
                .into_values()
                .map(|(_, _, row)| {
                    let row_pid = get_i64(&row, "person_id").unwrap_or(0);
                    let pname = single_name
                        .clone()
                        .unwrap_or_else(|| people.get(&row_pid).cloned().unwrap_or_default());
                    build_score_row_with_name(&row, pname)
                })
                .collect();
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
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            let person = tx
                .get_by_pk("person", &Value::from(input.person_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
            let person_name = row_str_or_empty(&person, "preferred_name");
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
            let out = build_score_row_with_name(&inserted, person_name);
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
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            let existing = tx
                .get_by_pk("credit_score", &Value::from(input.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("credit_score {} not found", input.id)))?;
            let current_version = get_i64(&existing, "version").unwrap_or(1);
            if current_version != input.expected_version {
                return Err(BookError::Conflict);
            }
            let person = tx
                .get_by_pk("person", &Value::from(input.person_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
            let person_name = row_str_or_empty(&person, "preferred_name");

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
            patch.insert(
                "version".to_string(),
                Value::from(next_version(current_version)?),
            );

            let updated = tx
                .update("credit_score", &Value::from(input.id), patch)
                .map_err(map_kit_err)?;
            let out = build_score_row_with_name(&updated, person_name);
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Deletes a credit score row by id.
        pub fn delete_credit_score(&mut self, id: i64) -> Result<(), BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "credit_score", id)?;
            tx.delete("credit_score", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }
    }
}
