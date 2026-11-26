use serde::{Deserialize, Serialize};

use crate::contributions::{employee_room, Contribution, PersonId, SubtypeId};
use crate::schema::RETIREMENT_EDUCATION_KINDS;
use crate::snapshot::Bucket;
use crate::AccountRow;

/// Returns `true` if `kind` belongs to the Retirement & Education register (`SPEC.md` section 8).
pub fn is_retirement_or_education_kind(kind: &str) -> bool {
    RETIREMENT_EDUCATION_KINDS.contains(&kind)
}

/// Default net-worth bucket for both `retirement` and `education` accounts (`SPEC.md` section 8).
pub const fn default_retirement_education_bucket() -> Bucket {
    Bucket::Retirement
}

/// Computes remaining shared employee contribution room for an account's primary owner, subtype,
/// and tax year (`SPEC.md` sections 8 and 14).
///
/// Only the primary owner's [`crate::contributions::Source::Employee`] postings consume room;
/// custodians and beneficiaries never consume room.
pub fn account_contribution_room(
    primary_owner_id: i64,
    subtype_id: i64,
    tax_year: i32,
    limit_minor: i64,
    posted: &[Contribution],
) -> i64 {
    employee_room(
        limit_minor,
        posted,
        PersonId(primary_owner_id),
        SubtypeId(subtype_id),
        tax_year,
    )
}

/// Seeded or user-added subtype for `retirement` or `education` accounts (`SPEC.md` section 8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountSubtypeRecord {
    pub id: i64,
    pub account_kind: String,
    pub code: String,
    pub label: String,
    pub seeded: bool,
}

/// Input entry for an account beneficiary (`SPEC.md` section 8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BeneficiaryInput {
    pub person_id: i64,
    /// Optional allocation in basis points (`0..=10_000`, where `10_000` = 100.00%).
    pub percent_bps: Option<i64>,
}

/// Stored beneficiary assignment returned with retirement/education rows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BeneficiaryRecord {
    pub id: i64,
    pub account_id: i64,
    pub person_id: i64,
    pub person_name: String,
    pub percent_bps: Option<i64>,
}

/// Input for updating retirement or education detail fields on an account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RetirementEducationDetailInput {
    pub account_id: i64,
    /// Optional new secret account number (`None` preserves existing unless `clear_account_number`).
    pub account_number: Option<String>,
    /// Explicitly clears the stored encrypted account number.
    pub clear_account_number: bool,
    /// Optional explicit non-secret `last4` handle (auto-derived from `account_number` if omitted).
    pub last4: Option<String>,
    /// Optional custodian person (never consumes contribution room).
    pub custodian_person_id: Option<i64>,
    pub accepts_employer_contributions: bool,
}

/// Non-secret summary of a retirement/education account's detail fields.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RetirementEducationDetailRecord {
    pub account_id: i64,
    pub has_account_number: bool,
    pub custodian_person_id: Option<i64>,
    pub custodian_name: Option<String>,
    pub accepts_employer_contributions: bool,
}

/// Materialized row for the Retirement & Education register.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RetirementEducationRow {
    pub account: AccountRow,
    pub subtype_id: Option<i64>,
    pub subtype_label: Option<String>,
    pub has_account_number: bool,
    pub custodian_person_id: Option<i64>,
    pub custodian_name: Option<String>,
    pub accepts_employer_contributions: bool,
    pub beneficiaries: Vec<BeneficiaryRecord>,
    /// Account-level YTD employee contributions (populated by the Contributions ledger in Task 8).
    pub ytd_employee_contributions_minor: i64,
    /// Shared owner remaining room for `(primary_owner, subtype, current_year)` when a limit exists.
    pub shared_owner_room_minor: Option<i64>,
}

/// Non-balance benefits record (e.g. Social Security) per `SPEC.md` section 8.
///
/// Has no balance and no net-worth bucket.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BenefitsRecord {
    pub id: i64,
    pub person_id: i64,
    pub person_name: String,
    pub program_name: String,
    pub login_id: Option<i64>,
    pub login_username: Option<String>,
    pub login_url: Option<String>,
    pub notes: Option<String>,
    pub version: i64,
}

/// Input for creating a [`BenefitsRecord`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewBenefitsRecord {
    pub person_id: i64,
    pub program_name: String,
    pub login_url: Option<String>,
    pub login_username: Option<String>,
    pub notes: Option<String>,
}

/// Input for updating a [`BenefitsRecord`] with optimistic concurrency (`expected_version`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateBenefitsRecord {
    pub id: i64,
    pub expected_version: i64,
    pub person_id: i64,
    pub program_name: String,
    pub login_url: Option<String>,
    pub login_username: Option<String>,
    pub notes: Option<String>,
}

#[cfg(feature = "engine")]
mod engine_accounts {
    use std::collections::{HashMap, HashSet};

    use mongreldb_kit::Transaction;
    use serde_json::{Map, Value};

    use crate::book::{map_kit_err, Book};
    use crate::money::MoneyError;
    use crate::schema::{
        RETIREMENT_EDUCATION_KINDS, SEEDED_EDUCATION_SUBTYPES, SEEDED_RETIREMENT_SUBTYPES,
    };
    use crate::{BookError, ConstraintKind, RegisterFilter};

    use super::{
        is_retirement_or_education_kind, AccountSubtypeRecord, BeneficiaryInput,
        BeneficiaryRecord, BenefitsRecord, NewBenefitsRecord, RetirementEducationDetailInput,
        RetirementEducationDetailRecord, RetirementEducationRow, UpdateBenefitsRecord,
    };

    /// Idempotently seeds all `SPEC.md` section 8 retirement and education subtypes inside `tx`.
    pub(crate) fn seed_account_subtypes_in_txn(tx: &mut Transaction<'_>) -> Result<(), BookError> {
        let existing_rows = tx.all_rows("account_subtype").map_err(map_kit_err)?;
        let mut existing: HashSet<(String, String)> = HashSet::with_capacity(existing_rows.len());
        for row in existing_rows {
            if let (Some(kind), Some(code)) = (
                row.values.get("account_kind").and_then(Value::as_str),
                row.values.get("code").and_then(Value::as_str),
            ) {
                existing.insert((kind.to_string(), code.to_string()));
            }
        }

        let all_seeds = SEEDED_RETIREMENT_SUBTYPES
            .iter()
            .map(|&(code, label)| ("retirement", code, label))
            .chain(
                SEEDED_EDUCATION_SUBTYPES
                    .iter()
                    .map(|&(code, label)| ("education", code, label)),
            );

        for (kind, code, label) in all_seeds {
            if !existing.contains(&(kind.to_string(), code.to_string())) {
                let mut row = Map::new();
                row.insert("account_kind".to_string(), Value::from(kind));
                row.insert("code".to_string(), Value::from(code));
                row.insert("label".to_string(), Value::from(label));
                row.insert("seeded".to_string(), Value::from(true));
                tx.insert("account_subtype", row).map_err(map_kit_err)?;
            }
        }
        Ok(())
    }

    fn derive_last4(raw: &str) -> Option<String> {
        let compact: Vec<char> = raw.chars().filter(|c| !c.is_whitespace()).collect();
        if compact.is_empty() {
            return None;
        }
        let start = compact.len().saturating_sub(4);
        Some(compact[start..].iter().collect())
    }

    fn load_people_names(tx: &Transaction<'_>) -> Result<HashMap<i64, String>, BookError> {
        let mut map = HashMap::new();
        for row in tx.all_rows("person").map_err(map_kit_err)? {
            if let Some(id) = row.values.get("id").and_then(Value::as_i64) {
                let name = row
                    .values
                    .get("preferred_name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                map.insert(id, name);
            }
        }
        Ok(map)
    }

    fn upsert_optional_login(
        tx: &mut Transaction<'_>,
        existing_login_id: Option<i64>,
        person_id: i64,
        inst_name: &str,
        login_url: Option<&str>,
        login_username: Option<&str>,
    ) -> Result<Option<i64>, BookError> {
        let clean_url = login_url.map(str::trim).filter(|s| !s.is_empty());
        let clean_user = login_username.map(str::trim).filter(|s| !s.is_empty());

        if let Some(lid) = existing_login_id {
            if clean_url.is_none() && clean_user.is_none() {
                return Ok(None);
            }
            let mut patch = Map::new();
            patch.insert("person_id".to_string(), Value::from(person_id));
            patch.insert(
                "username".to_string(),
                Value::from(clean_user.unwrap_or_default()),
            );
            patch.insert(
                "url".to_string(),
                clean_url.map_or(Value::Null, Value::from),
            );
            tx.update("login", &Value::from(lid), patch)
                .map_err(map_kit_err)?;
            return Ok(Some(lid));
        }

        if clean_url.is_none() && clean_user.is_none() {
            return Ok(None);
        }

        let mut inst_row = Map::new();
        inst_row.insert("name".to_string(), Value::from(inst_name));
        let inst = tx.insert("institution", inst_row).map_err(map_kit_err)?;
        let inst_id = inst
            .values
            .get("id")
            .and_then(Value::as_i64)
            .ok_or_else(|| BookError::Other("institution.id missing".to_string()))?;

        let mut login_row = Map::new();
        login_row.insert("institution_id".to_string(), Value::from(inst_id));
        login_row.insert("person_id".to_string(), Value::from(person_id));
        login_row.insert(
            "username".to_string(),
            Value::from(clean_user.unwrap_or_default()),
        );
        login_row.insert("password".to_string(), Value::Null);
        login_row.insert(
            "url".to_string(),
            clean_url.map_or(Value::Null, Value::from),
        );
        login_row.insert("last4".to_string(), Value::Null);
        let login = tx.insert("login", login_row).map_err(map_kit_err)?;
        let lid = login
            .values
            .get("id")
            .and_then(Value::as_i64)
            .ok_or_else(|| BookError::Other("login.id missing".to_string()))?;
        Ok(Some(lid))
    }

    impl Book {
        /// Lists seeded and user-added retirement/education subtypes, optionally filtered by
        /// `account_kind` (`"retirement"` or `"education"`).
        pub fn list_account_subtypes(
            &self,
            account_kind: Option<&str>,
        ) -> Result<Vec<AccountSubtypeRecord>, BookError> {
            if let Some(kind) = account_kind {
                if !is_retirement_or_education_kind(kind) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
            }
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;
            let mut out = Vec::new();
            for row in tx.all_rows("account_subtype").map_err(map_kit_err)? {
                let kind = row
                    .values
                    .get("account_kind")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                if let Some(filter_kind) = account_kind {
                    if kind != filter_kind {
                        continue;
                    }
                }
                let id = row.values.get("id").and_then(Value::as_i64).unwrap_or(0);
                let code = row
                    .values
                    .get("code")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                let label = row
                    .values
                    .get("label")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                let seeded = row
                    .values
                    .get("seeded")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                out.push(AccountSubtypeRecord {
                    id,
                    account_kind: kind,
                    code,
                    label,
                    seeded,
                });
            }
            out.sort_by(|a, b| {
                a.account_kind
                    .cmp(&b.account_kind)
                    .then_with(|| b.seeded.cmp(&a.seeded))
                    .then_with(|| a.label.to_lowercase().cmp(&b.label.to_lowercase()))
                    .then_with(|| a.id.cmp(&b.id))
            });
            Ok(out)
        }

        /// Adds a user-defined retirement or education subtype (`SPEC.md` section 8).
        pub fn add_account_subtype(
            &mut self,
            account_kind: &str,
            code: &str,
            label: &str,
        ) -> Result<AccountSubtypeRecord, BookError> {
            if !is_retirement_or_education_kind(account_kind) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let clean_code = code.trim().to_lowercase();
            let clean_label = label.trim();
            if clean_code.is_empty()
                || clean_label.is_empty()
                || !clean_code
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let mut row = Map::new();
            row.insert("account_kind".to_string(), Value::from(account_kind));
            row.insert("code".to_string(), Value::from(clean_code.as_str()));
            row.insert("label".to_string(), Value::from(clean_label));
            row.insert("seeded".to_string(), Value::from(false));
            let inserted = tx.insert("account_subtype", row).map_err(map_kit_err)?;
            let id = inserted
                .values
                .get("id")
                .and_then(Value::as_i64)
                .ok_or_else(|| BookError::Other("account_subtype.id missing".to_string()))?;
            tx.commit().map_err(map_kit_err)?;

            Ok(AccountSubtypeRecord {
                id,
                account_kind: account_kind.to_string(),
                code: clean_code,
                label: clean_label.to_string(),
                seeded: false,
            })
        }

        /// Sets or updates retirement/education detail fields (`account_number` encrypted,
        /// `custodian_person_id`, `accepts_employer_contributions`, and optional `account.last4`).
        pub fn set_retirement_education_detail(
            &mut self,
            req: RetirementEducationDetailInput,
        ) -> Result<RetirementEducationDetailRecord, BookError> {
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let acc = tx
                .get_by_pk("account", &Value::from(req.account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {} not found", req.account_id)))?;
            let kind = acc
                .values
                .get("kind")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if !is_retirement_or_education_kind(kind) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let custodian_name = if let Some(cid) = req.custodian_person_id {
                let p = tx
                    .get_by_pk("person", &Value::from(cid))
                    .map_err(map_kit_err)?
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                p.values
                    .get("preferred_name")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned)
            } else {
                None
            };

            let new_secret = req
                .account_number
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned);

            let existing = tx
                .get_by_pk("retirement_education_detail", &Value::from(req.account_id))
                .map_err(map_kit_err)?;
            let has_account_number = if let Some(existing_row) = existing {
                let had_secret = existing_row
                    .values
                    .get("account_number")
                    .and_then(Value::as_str)
                    .is_some_and(|s| !s.is_empty());
                let mut patch = Map::new();
                if req.clear_account_number {
                    patch.insert("account_number".to_string(), Value::Null);
                } else if let Some(ref secret) = new_secret {
                    patch.insert("account_number".to_string(), Value::from(secret.as_str()));
                }
                patch.insert(
                    "custodian_person_id".to_string(),
                    req.custodian_person_id.map_or(Value::Null, Value::from),
                );
                patch.insert(
                    "accepts_employer_contributions".to_string(),
                    Value::from(req.accepts_employer_contributions),
                );
                tx.update(
                    "retirement_education_detail",
                    &Value::from(req.account_id),
                    patch,
                )
                .map_err(map_kit_err)?;
                if req.clear_account_number {
                    false
                } else {
                    new_secret.is_some() || had_secret
                }
            } else {
                let mut row = Map::new();
                row.insert("account_id".to_string(), Value::from(req.account_id));
                row.insert(
                    "account_number".to_string(),
                    if req.clear_account_number {
                        Value::Null
                    } else {
                        new_secret.as_deref().map_or(Value::Null, Value::from)
                    },
                );
                row.insert(
                    "custodian_person_id".to_string(),
                    req.custodian_person_id.map_or(Value::Null, Value::from),
                );
                row.insert(
                    "accepts_employer_contributions".to_string(),
                    Value::from(req.accepts_employer_contributions),
                );
                tx.insert("retirement_education_detail", row)
                    .map_err(map_kit_err)?;
                !req.clear_account_number && new_secret.is_some()
            };

            // Keep ordinary non-secret `account.last4` in sync when supplied or derived.
            let next_last4 = if let Some(explicit) = req
                .last4
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                Some(Some(explicit.to_string()))
            } else if req.clear_account_number {
                Some(None)
            } else {
                new_secret.as_deref().and_then(derive_last4).map(Some)
            };
            if let Some(last4_opt) = next_last4 {
                let mut acc_patch = Map::new();
                acc_patch.insert(
                    "last4".to_string(),
                    last4_opt.as_deref().map_or(Value::Null, Value::from),
                );
                tx.update("account", &Value::from(req.account_id), acc_patch)
                    .map_err(map_kit_err)?;
            }

            tx.commit().map_err(map_kit_err)?;
            Ok(RetirementEducationDetailRecord {
                account_id: req.account_id,
                has_account_number,
                custodian_person_id: req.custodian_person_id,
                custodian_name,
                accepts_employer_contributions: req.accepts_employer_contributions,
            })
        }

        /// Replaces the beneficiary list on a retirement or education account in one transaction.
        pub fn set_account_beneficiaries(
            &mut self,
            account_id: i64,
            beneficiaries: Vec<BeneficiaryInput>,
        ) -> Result<Vec<BeneficiaryRecord>, BookError> {
            let mut seen_people = HashSet::with_capacity(beneficiaries.len());
            let mut total_bps: i64 = 0;
            for b in &beneficiaries {
                if !seen_people.insert(b.person_id) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Duplicate));
                }
                if let Some(bps) = b.percent_bps {
                    if !(0..=10_000).contains(&bps) {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                    total_bps = total_bps.checked_add(bps).ok_or(MoneyError::Overflow)?;
                }
            }
            if total_bps > 10_000 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let acc = tx
                .get_by_pk("account", &Value::from(account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;
            let kind = acc
                .values
                .get("kind")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if !is_retirement_or_education_kind(kind) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let people = load_people_names(&tx)?;
            for b in &beneficiaries {
                if !people.contains_key(&b.person_id) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
            }

            // Reconcile beneficiary rows in place (update existing, delete removed, insert new)
            // so `uq_account_beneficiary_pair` never self-collides inside a single transaction.
            let mut desired: HashMap<i64, Option<i64>> = HashMap::with_capacity(beneficiaries.len());
            for b in &beneficiaries {
                desired.insert(b.person_id, b.percent_bps);
            }
            let existing_rows: Vec<_> = tx
                .all_rows("account_beneficiary")
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| r.values.get("account_id").and_then(Value::as_i64) == Some(account_id))
                .collect();
            let mut out = Vec::with_capacity(beneficiaries.len());
            for row in existing_rows {
                let Some(id) = row.values.get("id").and_then(Value::as_i64) else {
                    continue;
                };
                let Some(pid) = row.values.get("person_id").and_then(Value::as_i64) else {
                    continue;
                };
                if let Some(pct) = desired.remove(&pid) {
                    let mut patch = Map::new();
                    patch.insert(
                        "percent_bps".to_string(),
                        pct.map_or(Value::Null, Value::from),
                    );
                    tx.update("account_beneficiary", &Value::from(id), patch)
                        .map_err(map_kit_err)?;
                    out.push(BeneficiaryRecord {
                        id,
                        account_id,
                        person_id: pid,
                        person_name: people.get(&pid).cloned().unwrap_or_default(),
                        percent_bps: pct,
                    });
                } else {
                    tx.delete("account_beneficiary", &Value::from(id))
                        .map_err(map_kit_err)?;
                }
            }
            for (pid, pct) in desired {
                let mut row = Map::new();
                row.insert("account_id".to_string(), Value::from(account_id));
                row.insert("person_id".to_string(), Value::from(pid));
                row.insert(
                    "percent_bps".to_string(),
                    pct.map_or(Value::Null, Value::from),
                );
                let inserted = tx.insert("account_beneficiary", row).map_err(map_kit_err)?;
                let id = inserted
                    .values
                    .get("id")
                    .and_then(Value::as_i64)
                    .ok_or_else(|| BookError::Other("account_beneficiary.id missing".to_string()))?;
                out.push(BeneficiaryRecord {
                    id,
                    account_id,
                    person_id: pid,
                    person_name: people.get(&pid).cloned().unwrap_or_default(),
                    percent_bps: pct,
                });
            }

            tx.commit().map_err(map_kit_err)?;
            out.sort_by(|a, b| {
                a.person_name
                    .to_lowercase()
                    .cmp(&b.person_name.to_lowercase())
                    .then_with(|| a.id.cmp(&b.id))
            });
            Ok(out)
        }

        /// Lists retirement and education accounts enriched with subtype metadata, custodian,
        /// beneficiaries, `has_account_number` flag, and YTD/room placeholders.
        pub fn list_retirement_and_education(
            &self,
            mut filter: RegisterFilter,
        ) -> Result<Vec<RetirementEducationRow>, BookError> {
            let requested = filter.kinds.take();
            let effective_kinds: Vec<String> = match requested {
                None => RETIREMENT_EDUCATION_KINDS
                    .iter()
                    .map(|s| (*s).to_string())
                    .collect(),
                Some(kinds) => kinds
                    .into_iter()
                    .filter(|k| is_retirement_or_education_kind(k))
                    .collect(),
            };
            filter.kinds = Some(effective_kinds);
            let accounts = self.list_accounts(filter)?;

            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;
            let people = load_people_names(&tx)?;

            let mut subtypes: HashMap<(String, String), (i64, String)> = HashMap::new();
            for row in tx.all_rows("account_subtype").map_err(map_kit_err)? {
                if let (Some(id), Some(kind), Some(code), Some(label)) = (
                    row.values.get("id").and_then(Value::as_i64),
                    row.values.get("account_kind").and_then(Value::as_str),
                    row.values.get("code").and_then(Value::as_str),
                    row.values.get("label").and_then(Value::as_str),
                ) {
                    subtypes.insert((kind.to_string(), code.to_string()), (id, label.to_string()));
                }
            }

            let mut details: HashMap<i64, (bool, Option<i64>, bool)> = HashMap::new();
            for row in tx
                .all_rows("retirement_education_detail")
                .map_err(map_kit_err)?
            {
                let Some(acc_id) = row.values.get("account_id").and_then(Value::as_i64) else {
                    continue;
                };
                let has_num = row
                    .values
                    .get("account_number")
                    .and_then(Value::as_str)
                    .is_some_and(|s| !s.is_empty());
                let custodian = row
                    .values
                    .get("custodian_person_id")
                    .and_then(Value::as_i64);
                let accepts_emp = row
                    .values
                    .get("accepts_employer_contributions")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                details.insert(acc_id, (has_num, custodian, accepts_emp));
            }

            let mut beneficiaries_by_acc: HashMap<i64, Vec<BeneficiaryRecord>> = HashMap::new();
            for row in tx.all_rows("account_beneficiary").map_err(map_kit_err)? {
                let (Some(id), Some(acc_id), Some(pid)) = (
                    row.values.get("id").and_then(Value::as_i64),
                    row.values.get("account_id").and_then(Value::as_i64),
                    row.values.get("person_id").and_then(Value::as_i64),
                ) else {
                    continue;
                };
                beneficiaries_by_acc
                    .entry(acc_id)
                    .or_default()
                    .push(BeneficiaryRecord {
                        id,
                        account_id: acc_id,
                        person_id: pid,
                        person_name: people.get(&pid).cloned().unwrap_or_default(),
                        percent_bps: row.values.get("percent_bps").and_then(Value::as_i64),
                    });
            }
            for list in beneficiaries_by_acc.values_mut() {
                list.sort_by(|a, b| {
                    a.person_name
                        .to_lowercase()
                        .cmp(&b.person_name.to_lowercase())
                        .then_with(|| a.id.cmp(&b.id))
                });
            }

            let mut out = Vec::with_capacity(accounts.len());
            for account in accounts {
                let subtype_meta = account
                    .subtype
                    .as_ref()
                    .and_then(|code| subtypes.get(&(account.kind.clone(), code.clone())));
                let (has_account_number, custodian_person_id, accepts_employer_contributions) =
                    details.get(&account.id).copied().unwrap_or((false, None, false));
                let custodian_name = custodian_person_id.and_then(|cid| people.get(&cid).cloned());
                let beneficiaries = beneficiaries_by_acc
                    .remove(&account.id)
                    .unwrap_or_default();
                out.push(RetirementEducationRow {
                    subtype_id: subtype_meta.map(|(id, _)| *id),
                    subtype_label: subtype_meta.map(|(_, label)| label.clone()),
                    has_account_number,
                    custodian_person_id,
                    custodian_name,
                    accepts_employer_contributions,
                    beneficiaries,
                    ytd_employee_contributions_minor: 0,
                    shared_owner_room_minor: None,
                    account,
                });
            }
            Ok(out)
        }

        /// Lists non-balance `benefits_record` rows, optionally filtered to one person.
        pub fn list_benefits_records(
            &self,
            person_id: Option<i64>,
        ) -> Result<Vec<BenefitsRecord>, BookError> {
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;
            let people = load_people_names(&tx)?;

            let mut logins: HashMap<i64, (Option<String>, Option<String>)> = HashMap::new();
            for row in tx.all_rows("login").map_err(map_kit_err)? {
                if let Some(id) = row.values.get("id").and_then(Value::as_i64) {
                    let username = row
                        .values
                        .get("username")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                        .map(ToOwned::to_owned);
                    let url = row
                        .values
                        .get("url")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                        .map(ToOwned::to_owned);
                    logins.insert(id, (username, url));
                }
            }

            let mut out = Vec::new();
            for row in tx.all_rows("benefits_record").map_err(map_kit_err)? {
                let pid = row
                    .values
                    .get("person_id")
                    .and_then(Value::as_i64)
                    .unwrap_or(0);
                if let Some(filter_pid) = person_id {
                    if pid != filter_pid {
                        continue;
                    }
                }
                let id = row.values.get("id").and_then(Value::as_i64).unwrap_or(0);
                let login_id = row.values.get("login_id").and_then(Value::as_i64);
                let (login_username, login_url) = login_id
                    .and_then(|lid| logins.get(&lid).cloned())
                    .unwrap_or((None, None));
                out.push(BenefitsRecord {
                    id,
                    person_id: pid,
                    person_name: people.get(&pid).cloned().unwrap_or_default(),
                    program_name: row
                        .values
                        .get("program_name")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string(),
                    login_id,
                    login_username,
                    login_url,
                    notes: row
                        .values
                        .get("notes")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned),
                    version: row.values.get("version").and_then(Value::as_i64).unwrap_or(1),
                });
            }
            out.sort_by(|a, b| {
                a.program_name
                    .to_lowercase()
                    .cmp(&b.program_name.to_lowercase())
                    .then_with(|| a.id.cmp(&b.id))
            });
            Ok(out)
        }

        /// Creates a non-balance `benefits_record` (e.g. Social Security) per `SPEC.md` section 8.
        pub fn create_benefits_record(
            &mut self,
            req: NewBenefitsRecord,
        ) -> Result<BenefitsRecord, BookError> {
            let program = req.program_name.trim();
            if program.is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let person = tx
                .get_by_pk("person", &Value::from(req.person_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
            let person_name = person
                .values
                .get("preferred_name")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();

            let login_id = upsert_optional_login(
                &mut tx,
                None,
                req.person_id,
                program,
                req.login_url.as_deref(),
                req.login_username.as_deref(),
            )?;

            let notes = req
                .notes
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned);
            let mut row = Map::new();
            row.insert("person_id".to_string(), Value::from(req.person_id));
            row.insert("program_name".to_string(), Value::from(program));
            row.insert(
                "login_id".to_string(),
                login_id.map_or(Value::Null, Value::from),
            );
            row.insert(
                "notes".to_string(),
                notes.as_deref().map_or(Value::Null, Value::from),
            );
            row.insert("version".to_string(), Value::from(1));
            let inserted = tx.insert("benefits_record", row).map_err(map_kit_err)?;
            let id = inserted
                .values
                .get("id")
                .and_then(Value::as_i64)
                .ok_or_else(|| BookError::Other("benefits_record.id missing".to_string()))?;
            tx.commit().map_err(map_kit_err)?;

            Ok(BenefitsRecord {
                id,
                person_id: req.person_id,
                person_name,
                program_name: program.to_string(),
                login_id,
                login_username: req
                    .login_username
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned),
                login_url: req
                    .login_url
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned),
                notes,
                version: 1,
            })
        }

        /// Updates an existing `benefits_record`, enforcing optimistic concurrency on `version`.
        pub fn update_benefits_record(
            &mut self,
            req: UpdateBenefitsRecord,
        ) -> Result<BenefitsRecord, BookError> {
            let program = req.program_name.trim();
            if program.is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let existing = tx
                .get_by_pk("benefits_record", &Value::from(req.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("benefits_record {} not found", req.id)))?;
            let current_version = existing
                .values
                .get("version")
                .and_then(Value::as_i64)
                .unwrap_or(1);
            if current_version != req.expected_version {
                return Err(BookError::Conflict);
            }
            let next_version = current_version
                .checked_add(1)
                .ok_or(BookError::Money(MoneyError::Overflow))?;

            let person = tx
                .get_by_pk("person", &Value::from(req.person_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
            let person_name = person
                .values
                .get("preferred_name")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();

            let existing_login_id = existing.values.get("login_id").and_then(Value::as_i64);
            let login_id = upsert_optional_login(
                &mut tx,
                existing_login_id,
                req.person_id,
                program,
                req.login_url.as_deref(),
                req.login_username.as_deref(),
            )?;

            let notes = req
                .notes
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned);
            let mut patch = Map::new();
            patch.insert("person_id".to_string(), Value::from(req.person_id));
            patch.insert("program_name".to_string(), Value::from(program));
            patch.insert(
                "login_id".to_string(),
                login_id.map_or(Value::Null, Value::from),
            );
            patch.insert(
                "notes".to_string(),
                notes.as_deref().map_or(Value::Null, Value::from),
            );
            patch.insert("version".to_string(), Value::from(next_version));
            tx.update("benefits_record", &Value::from(req.id), patch)
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)?;

            Ok(BenefitsRecord {
                id: req.id,
                person_id: req.person_id,
                person_name,
                program_name: program.to_string(),
                login_id,
                login_username: req
                    .login_username
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned),
                login_url: req
                    .login_url
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned),
                notes,
                version: next_version,
            })
        }

        /// Deletes a `benefits_record` by id.
        pub fn delete_benefits_record(&mut self, id: i64) -> Result<(), BookError> {
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("benefits_record", &Value::from(id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("benefits_record {id} not found")));
            }
            tx.delete("benefits_record", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }
    }
}

#[cfg(feature = "engine")]
pub(crate) use engine_accounts::seed_account_subtypes_in_txn;
