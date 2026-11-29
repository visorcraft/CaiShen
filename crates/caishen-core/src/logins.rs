use std::fmt;

use serde::{Deserialize, Serialize};

use crate::Patch;

/// Stored institution record (`institution` table).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InstitutionRecord {
    pub id: i64,
    pub name: String,
}

/// Input for creating or renaming an institution (`id: Some(id)` updates that row; `id: None`
/// finds an existing case-insensitive match or inserts a new row).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpsertInstitution {
    #[serde(default)]
    pub id: Option<i64>,
    pub name: String,
}

/// Redacted login record (`login` table).
///
/// Security invariant: NEVER contains plaintext `password`. Call
/// [`Book::reveal_secret`](crate::Book::reveal_secret) with `("login", id, "password")` to
/// retrieve the decrypted password on demand.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoginRecord {
    pub id: i64,
    pub institution_id: i64,
    pub institution_name: String,
    pub person_id: i64,
    pub person_name: String,
    pub username: String,
    pub has_password: bool,
    pub url: Option<String>,
    pub last4: Option<String>,
    pub secret_count: usize,
}

/// Input for creating or updating a login (`id: None` creates, `id: Some(id)` updates).
///
/// Supports setting, keeping, or clearing the encrypted `password` via [`Patch`], and sharing
/// a single login across multiple accounts or services.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpsertLogin {
    #[serde(default)]
    pub id: Option<i64>,
    pub institution_id: i64,
    pub person_id: i64,
    pub username: String,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub password: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub url: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub last4: Patch<String>,
}

impl fmt::Debug for UpsertLogin {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let redacted_password = match &self.password {
            Patch::Keep => "Keep",
            Patch::Clear => "Clear",
            Patch::Set(_) => "Set(\"[REDACTED]\")",
        };
        f.debug_struct("UpsertLogin")
            .field("id", &self.id)
            .field("institution_id", &self.institution_id)
            .field("person_id", &self.person_id)
            .field("username", &self.username)
            .field("password", &redacted_password)
            .field("url", &self.url)
            .field("last4", &self.last4)
            .finish()
    }
}

/// Redacted login secret entry (`login_secret` table - e.g. PINs, security questions, recovery codes).
///
/// Security invariant: NEVER contains plaintext `secret`. Call
/// [`Book::reveal_secret`](crate::Book::reveal_secret) with `("login_secret", id, "secret")` to
/// retrieve the decrypted secret on demand.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoginSecretRecord {
    pub id: i64,
    pub login_id: i64,
    pub label: String,
    pub has_secret: bool,
}

/// Input for creating or updating a `login_secret` entry.
///
/// On create (`id: None`), `secret` must be `Some(non_empty)`. On update (`id: Some(id)`),
/// `secret: None` keeps the existing encrypted secret while `secret: Some(non_empty)` replaces it.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpsertLoginSecret {
    #[serde(default)]
    pub id: Option<i64>,
    pub login_id: i64,
    pub label: String,
    #[serde(default)]
    pub secret: Option<String>,
}

impl fmt::Debug for UpsertLoginSecret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let redacted_secret = match &self.secret {
            None => "None",
            Some(_) => "Some(\"[REDACTED]\")",
        };
        f.debug_struct("UpsertLoginSecret")
            .field("id", &self.id)
            .field("login_id", &self.login_id)
            .field("label", &self.label)
            .field("secret", &redacted_secret)
            .finish()
    }
}

#[cfg(feature = "engine")]
mod engine_logins {
    use std::collections::HashMap;

    use mongreldb_kit::{Row, Transaction};
    use serde_json::{Map, Value};

    use crate::book::map_kit_err;
    use crate::row_util::{
        clean_opt, load_people_names, row_has_nonempty_str, row_i64, row_opt_str, row_req_i64,
        row_str_or_empty, upsert_institution_by_name,
    };
    use crate::{Book, BookError, ConstraintKind, Patch};

    use super::{
        InstitutionRecord, LoginRecord, LoginSecretRecord, UpsertInstitution, UpsertLogin,
        UpsertLoginSecret,
    };

    fn build_login_record(
        row: &Row,
        institutions: &HashMap<i64, String>,
        people: &HashMap<i64, String>,
        secret_counts: &HashMap<i64, usize>,
    ) -> LoginRecord {
        let id = row_i64(row, "id").unwrap_or(0);
        let institution_id = row_i64(row, "institution_id").unwrap_or(0);
        let person_id = row_i64(row, "person_id").unwrap_or(0);
        LoginRecord {
            id,
            institution_id,
            institution_name: institutions
                .get(&institution_id)
                .cloned()
                .unwrap_or_default(),
            person_id,
            person_name: people.get(&person_id).cloned().unwrap_or_default(),
            username: row_str_or_empty(row, "username"),
            has_password: row_has_nonempty_str(row, "password"),
            url: row_opt_str(row, "url"),
            last4: row_opt_str(row, "last4"),
            secret_count: secret_counts.get(&id).copied().unwrap_or(0),
        }
    }

    fn build_single_login_record(tx: &Transaction<'_>, row: &Row) -> Result<LoginRecord, BookError> {
        let id = row_req_i64(row, "login", "id")?;
        let institution_id = row_req_i64(row, "login", "institution_id")?;
        let person_id = row_req_i64(row, "login", "person_id")?;
        let institution_name = tx
            .get_by_pk("institution", &Value::from(institution_id))
            .map_err(map_kit_err)?
            .map(|r| row_str_or_empty(&r, "name"))
            .unwrap_or_default();
        let person_name = tx
            .get_by_pk("person", &Value::from(person_id))
            .map_err(map_kit_err)?
            .map(|r| row_str_or_empty(&r, "preferred_name"))
            .unwrap_or_default();
        let secret_count = tx
            .all_rows("login_secret")
            .map_err(map_kit_err)?
            .into_iter()
            .filter(|r| row_i64(r, "login_id") == Some(id))
            .count();
        Ok(LoginRecord {
            id,
            institution_id,
            institution_name,
            person_id,
            person_name,
            username: row_str_or_empty(row, "username"),
            has_password: row_has_nonempty_str(row, "password"),
            url: row_opt_str(row, "url"),
            last4: row_opt_str(row, "last4"),
            secret_count,
        })
    }

    fn build_login_secret_record(row: &Row) -> LoginSecretRecord {
        LoginSecretRecord {
            id: row_i64(row, "id").unwrap_or(0),
            login_id: row_i64(row, "login_id").unwrap_or(0),
            label: row_str_or_empty(row, "label"),
            has_secret: row_has_nonempty_str(row, "secret"),
        }
    }

    impl Book {
        /// Lists all institutions sorted case-insensitively by name, then id.
        pub fn list_institutions(&self) -> Result<Vec<InstitutionRecord>, BookError> {
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;
            let mut out: Vec<InstitutionRecord> = tx
                .all_rows("institution")
                .map_err(map_kit_err)?
                .into_iter()
                .map(|row| InstitutionRecord {
                    id: row_i64(&row, "id").unwrap_or(0),
                    name: row_str_or_empty(&row, "name"),
                })
                .collect();
            out.sort_by_cached_key(|inst| (inst.name.to_lowercase(), inst.id));
            Ok(out)
        }

        /// Creates or updates an institution.
        ///
        /// When `req.id` is `Some(id)`, renames that institution row. When `req.id` is `None`,
        /// returns an existing case-insensitive match or inserts a new row.
        pub fn upsert_institution(
            &mut self,
            req: UpsertInstitution,
        ) -> Result<InstitutionRecord, BookError> {
            let trimmed = req.name.trim();
            if trimmed.is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let record = if let Some(id) = req.id {
                if tx
                    .get_by_pk("institution", &Value::from(id))
                    .map_err(map_kit_err)?
                    .is_none()
                {
                    return Err(BookError::Other(format!("institution {id} not found")));
                }
                let mut patch = Map::new();
                patch.insert("name".to_string(), Value::from(trimmed));
                tx.update("institution", &Value::from(id), patch)
                    .map_err(map_kit_err)?;
                InstitutionRecord {
                    id,
                    name: trimmed.to_string(),
                }
            } else {
                let id = upsert_institution_by_name(&mut tx, trimmed)?;
                let row = tx
                    .get_by_pk("institution", &Value::from(id))
                    .map_err(map_kit_err)?
                    .ok_or_else(|| BookError::Other(format!("institution {id} missing")))?;
                InstitutionRecord {
                    id,
                    name: row_str_or_empty(&row, "name"),
                }
            };
            tx.commit().map_err(map_kit_err)?;
            Ok(record)
        }

        /// Deletes an institution if no account, login, policy, or service references it.
        pub fn delete_institution(&mut self, id: i64) -> Result<(), BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("institution", &Value::from(id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("institution {id} not found")));
            }
            for table in ["account", "login", "policy", "service"] {
                if tx
                    .all_rows(table)
                    .map_err(map_kit_err)?
                    .iter()
                    .any(|r| row_i64(r, "institution_id") == Some(id))
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Restrict));
                }
            }
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "institution", id)?;
            tx.delete("institution", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Lists all redacted login records sorted by institution name, username, then id.
        ///
        /// NEVER returns plaintext passwords.
        pub fn list_logins(&self) -> Result<Vec<LoginRecord>, BookError> {
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;

            let mut institutions = HashMap::new();
            for row in tx.all_rows("institution").map_err(map_kit_err)? {
                if let Some(id) = row_i64(&row, "id") {
                    institutions.insert(id, row_str_or_empty(&row, "name"));
                }
            }
            let people = load_people_names(&tx)?;
            let mut secret_counts: HashMap<i64, usize> = HashMap::new();
            for row in tx.all_rows("login_secret").map_err(map_kit_err)? {
                if let Some(lid) = row_i64(&row, "login_id") {
                    *secret_counts.entry(lid).or_insert(0) += 1;
                }
            }

            let mut out: Vec<LoginRecord> = tx
                .all_rows("login")
                .map_err(map_kit_err)?
                .iter()
                .map(|row| build_login_record(row, &institutions, &people, &secret_counts))
                .collect();
            out.sort_by_cached_key(|l| {
                (
                    l.institution_name.to_lowercase(),
                    l.username.to_lowercase(),
                    l.id,
                )
            });
            Ok(out)
        }

        /// Reads one redacted login record by id. NEVER returns plaintext password.
        pub fn get_login(&self, id: i64) -> Result<LoginRecord, BookError> {
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;
            let row = tx
                .get_by_pk("login", &Value::from(id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("login {id} not found")))?;
            build_single_login_record(&tx, &row)
        }

        /// Creates or updates a login record, allowing setting, keeping, or clearing the encrypted
        /// `password` and sharing the login across accounts. Returns a strictly redacted
        /// [`LoginRecord`].
        pub fn upsert_login(&mut self, req: UpsertLogin) -> Result<LoginRecord, BookError> {
            let username = req.username.trim().to_string();
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            if tx
                .get_by_pk("institution", &Value::from(req.institution_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
            }
            if tx
                .get_by_pk("person", &Value::from(req.person_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
            }

            let saved = if let Some(id) = req.id {
                if tx
                    .get_by_pk("login", &Value::from(id))
                    .map_err(map_kit_err)?
                    .is_none()
                {
                    return Err(BookError::Other(format!("login {id} not found")));
                }
                let mut patch = Map::new();
                patch.insert("institution_id".to_string(), Value::from(req.institution_id));
                patch.insert("person_id".to_string(), Value::from(req.person_id));
                patch.insert("username".to_string(), Value::from(username.as_str()));
                match req.password {
                    Patch::Keep => {}
                    Patch::Clear => {
                        patch.insert("password".to_string(), Value::Null);
                    }
                    Patch::Set(pw) => {
                        let v = if pw.is_empty() {
                            Value::Null
                        } else {
                            Value::from(pw)
                        };
                        patch.insert("password".to_string(), v);
                    }
                }
                match req.url {
                    Patch::Keep => {}
                    Patch::Clear => {
                        patch.insert("url".to_string(), Value::Null);
                    }
                    Patch::Set(url) => {
                        patch.insert(
                            "url".to_string(),
                            crate::custom::optional_http_url(&url)?.map_or(Value::Null, Value::from),
                        );
                    }
                }
                match req.last4 {
                    Patch::Keep => {}
                    Patch::Clear => {
                        patch.insert("last4".to_string(), Value::Null);
                    }
                    Patch::Set(last4) => {
                        patch.insert(
                            "last4".to_string(),
                            clean_opt(Some(last4)).map_or(Value::Null, Value::from),
                        );
                    }
                }
                tx.update("login", &Value::from(id), patch)
                    .map_err(map_kit_err)?
            } else {
                let mut row = Map::new();
                row.insert("institution_id".to_string(), Value::from(req.institution_id));
                row.insert("person_id".to_string(), Value::from(req.person_id));
                row.insert("username".to_string(), Value::from(username.as_str()));
                let pw_val = match req.password {
                    Patch::Set(pw) if !pw.is_empty() => Value::from(pw),
                    _ => Value::Null,
                };
                row.insert("password".to_string(), pw_val);
                let url_val = match req.url {
                    Patch::Set(u) => {
                        crate::custom::optional_http_url(&u)?.map_or(Value::Null, Value::from)
                    }
                    _ => Value::Null,
                };
                row.insert("url".to_string(), url_val);
                let last4_val = match req.last4 {
                    Patch::Set(l4) => clean_opt(Some(l4)).map_or(Value::Null, Value::from),
                    _ => Value::Null,
                };
                row.insert("last4".to_string(), last4_val);
                tx.insert("login", row).map_err(map_kit_err)?
            };

            let out = build_single_login_record(&tx, &saved)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Deletes a login and its owned `login_secret` entries if no account, benefits record,
        /// loyalty program, policy, or service references it.
        pub fn delete_login(&mut self, id: i64) -> Result<(), BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("login", &Value::from(id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("login {id} not found")));
            }
            for table in [
                "account",
                "benefits_record",
                "loyalty_program",
                "policy",
                "service",
            ] {
                if tx
                    .all_rows(table)
                    .map_err(map_kit_err)?
                    .iter()
                    .any(|r| row_i64(r, "login_id") == Some(id))
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Restrict));
                }
            }
            let secret_ids: Vec<i64> = tx
                .all_rows("login_secret")
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| row_i64(r, "login_id") == Some(id))
                .filter_map(|r| row_i64(&r, "id"))
                .collect();
            for sid in secret_ids {
                tx.delete("login_secret", &Value::from(sid))
                    .map_err(map_kit_err)?;
            }
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "login", id)?;
            tx.delete("login", &Value::from(id)).map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Lists redacted `login_secret` metadata for `login_id`, sorted by label, then id.
        ///
        /// NEVER returns plaintext secrets.
        pub fn list_login_secrets(&self, login_id: i64) -> Result<Vec<LoginSecretRecord>, BookError> {
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("login", &Value::from(login_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("login {login_id} not found")));
            }
            let mut out: Vec<LoginSecretRecord> = tx
                .all_rows("login_secret")
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| row_i64(r, "login_id") == Some(login_id))
                .map(|r| build_login_secret_record(&r))
                .collect();
            out.sort_by_cached_key(|s| (s.label.to_lowercase(), s.id));
            Ok(out)
        }

        /// Creates or updates a `login_secret` entry and returns its strictly redacted metadata.
        pub fn set_login_secret(
            &mut self,
            req: UpsertLoginSecret,
        ) -> Result<LoginSecretRecord, BookError> {
            let label = req.label.trim().to_string();
            if label.is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("login", &Value::from(req.login_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
            }

            let saved = if let Some(id) = req.id {
                let existing = tx
                    .get_by_pk("login_secret", &Value::from(id))
                    .map_err(map_kit_err)?
                    .ok_or_else(|| BookError::Other(format!("login_secret {id} not found")))?;
                if row_i64(&existing, "login_id") != Some(req.login_id) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                let mut patch = Map::new();
                patch.insert("label".to_string(), Value::from(label.as_str()));
                if let Some(secret) = req.secret {
                    if secret.is_empty() {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                    patch.insert("secret".to_string(), Value::from(secret));
                }
                tx.update("login_secret", &Value::from(id), patch)
                    .map_err(map_kit_err)?
            } else {
                let secret = req
                    .secret
                    .filter(|s| !s.is_empty())
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
                let mut row = Map::new();
                row.insert("login_id".to_string(), Value::from(req.login_id));
                row.insert("label".to_string(), Value::from(label.as_str()));
                row.insert("secret".to_string(), Value::from(secret));
                tx.insert("login_secret", row).map_err(map_kit_err)?
            };

            let out = build_login_secret_record(&saved);
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Deletes a single `login_secret` entry by id.
        pub fn delete_login_secret(&mut self, id: i64) -> Result<(), BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("login_secret", &Value::from(id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("login_secret {id} not found")));
            }
            tx.delete("login_secret", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }
    }
}
