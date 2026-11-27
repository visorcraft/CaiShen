use serde::{Deserialize, Serialize};

use crate::contributions::{employee_room, Contribution, PersonId, SubtypeId};
use crate::schema::{CARD_KINDS, CASH_KINDS, RETIREMENT_EDUCATION_KINDS};
use crate::snapshot::Bucket;
use crate::time::Date;
use crate::AccountRow;

/// Lead window (days) for highlighting an `in_progress` card signup bonus on the card row
/// (`SPEC.md` section 8, `PLAN.md` Task 8 Commit 6). This is a date check on the card, not an
/// agenda item.
pub const SIGNUP_BONUS_HIGHLIGHT_DAYS: i64 = 45;

/// Returns `true` if `kind` is a credit or debit card (`SPEC.md` section 8).
pub fn is_card_kind(kind: &str) -> bool {
    CARD_KINDS.contains(&kind)
}

/// Returns `true` if `kind` is a cash account (`SPEC.md` section 8).
pub fn is_cash_kind(kind: &str) -> bool {
    CASH_KINDS.contains(&kind)
}

/// Returns `true` when a card's signup bonus is `in_progress` and its deadline falls within 45
/// days from `today` (`0..=45` days remaining).
pub fn signup_bonus_highlight(status: &str, deadline: Option<Date>, today: Date) -> bool {
    if status != "in_progress" {
        return false;
    }
    let Some(dl) = deadline else {
        return false;
    };
    let days_left = dl.days_since(today);
    (0..=SIGNUP_BONUS_HIGHLIGHT_DAYS).contains(&days_left)
}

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

/// Prior product name entry for a converted card (`SPEC.md` section 8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CardPriorProductInput {
    pub changed_on: Date,
    pub prior_name: String,
}

/// Stored prior product record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CardPriorProductRecord {
    pub id: i64,
    pub account_id: i64,
    pub changed_on: Date,
    pub prior_name: String,
}

/// Stored authorized user on a credit card (`SPEC.md` section 8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CardAuthorizedUserRecord {
    pub id: i64,
    pub account_id: i64,
    pub person_id: i64,
    pub person_name: String,
}

/// Input entry for a structured card reward rule (`SPEC.md` section 8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CardRewardRuleInput {
    pub category: String,
    pub rate_bps: i64,
    pub cap_amount: Option<i64>,
    pub ends_on: Option<Date>,
}

/// Stored card reward rule.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CardRewardRuleRecord {
    pub id: i64,
    pub account_id: i64,
    pub category: String,
    pub rate_bps: i64,
    pub cap_amount: Option<i64>,
    pub ends_on: Option<Date>,
}

/// Input for updating card extras, secrets, payoff plan, and signup bonus (`SPEC.md` section 8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CardExtrasInput {
    pub account_id: i64,
    pub full_number: Option<String>,
    pub clear_full_number: bool,
    pub expiration: Option<String>,
    pub clear_expiration: bool,
    pub cvv: Option<String>,
    pub clear_cvv: bool,
    pub pin: Option<String>,
    pub clear_pin: bool,
    pub last4: Option<String>,
    pub network: Option<String>,
    pub product: Option<String>,
    pub annual_fee_due_on: Option<Date>,
    pub promo_apr_ends_on: Option<Date>,
    pub payoff_payment_amount: Option<i64>,
    pub payoff_cadence: Option<String>,
    pub payoff_target_date: Option<Date>,
    pub signup_bonus_status: String,
    pub signup_bonus_spend_required: Option<i64>,
    pub signup_bonus_spend_so_far: Option<i64>,
    pub signup_bonus_deadline: Option<Date>,
    pub signup_bonus_reward_text: Option<String>,
    pub autopay_kind: Option<String>,
    pub autopay_day: Option<i64>,
    pub pay_from_account_id: Option<i64>,
    pub debit_draws_from_account_id: Option<i64>,
}

/// Materialized non-secret row for credit and debit cards (`SPEC.md` section 8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CardRow {
    pub account: AccountRow,
    pub has_full_number: bool,
    pub has_expiration: bool,
    pub has_cvv: bool,
    pub has_pin: bool,
    pub network: Option<String>,
    pub product: Option<String>,
    pub annual_fee_due_on: Option<Date>,
    pub promo_apr_ends_on: Option<Date>,
    pub payoff_payment_amount: Option<i64>,
    pub payoff_cadence: Option<String>,
    pub payoff_target_date: Option<Date>,
    pub signup_bonus_status: String,
    pub signup_bonus_spend_required: Option<i64>,
    pub signup_bonus_spend_so_far: Option<i64>,
    pub signup_bonus_deadline: Option<Date>,
    pub signup_bonus_reward_text: Option<String>,
    pub signup_bonus_urgent: bool,
    pub signup_bonus_days_left: Option<i64>,
    pub autopay_kind: Option<String>,
    pub autopay_day: Option<i64>,
    pub pay_from_account_id: Option<i64>,
    pub pay_from_account_name: Option<String>,
    pub debit_draws_from_account_id: Option<i64>,
    pub debit_draws_from_account_name: Option<String>,
    pub prior_products: Vec<CardPriorProductRecord>,
    pub authorized_users: Vec<CardAuthorizedUserRecord>,
    pub reward_rules: Vec<CardRewardRuleRecord>,
    pub loyalty_program_id: Option<i64>,
    pub loyalty_program_name: Option<String>,
    pub loyalty_program_unit: Option<String>,
    pub loyalty_points_balance: Option<i64>,
    pub loyalty_program_version: Option<i64>,
}

/// Input for updating cash account extras (`SPEC.md` section 8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CashExtrasInput {
    pub account_id: i64,
    pub apy_bps: Option<i64>,
    pub account_number: Option<String>,
    pub clear_account_number: bool,
    pub last4: Option<String>,
    pub routing_number: Option<String>,
    pub member_number: Option<String>,
    pub clear_member_number: bool,
    pub min_balance_waive_fee: Option<i64>,
    pub monthly_fee: Option<i64>,
    pub fee_waived_when: Option<String>,
    pub direct_deposit_req: Option<String>,
    pub overdraft_limit: Option<i64>,
    pub promo_text: Option<String>,
    pub promo_ends_on: Option<Date>,
    pub atm_rebate: Option<String>,
}

/// Materialized non-secret row for cash accounts (`SPEC.md` section 8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CashAccountRow {
    pub account: AccountRow,
    pub apy_bps: Option<i64>,
    pub has_account_number: bool,
    pub has_member_number: bool,
    pub routing_number: Option<String>,
    pub min_balance_waive_fee: Option<i64>,
    pub monthly_fee: Option<i64>,
    pub fee_waived_when: Option<String>,
    pub direct_deposit_req: Option<String>,
    pub overdraft_limit: Option<i64>,
    pub promo_text: Option<String>,
    pub promo_ends_on: Option<Date>,
    pub atm_rebate: Option<String>,
}

#[cfg(feature = "engine")]
mod engine_accounts {
    use std::collections::{HashMap, HashSet};

    use mongreldb_kit::{Row, Transaction};
    use serde_json::{Map, Value};

    use crate::book::{
        collect_accounts_and_footer_in_txn, map_kit_err, AccountRowContext, Book,
    };
    use crate::money::MoneyError;
    use crate::schema::{
        AUTOPAY_KINDS, CADENCE_NAMES, CARD_KINDS, CASH_KINDS, RETIREMENT_EDUCATION_KINDS,
        SEEDED_EDUCATION_SUBTYPES, SEEDED_RETIREMENT_SUBTYPES, SIGNUP_BONUS_STATUSES,
    };
    use crate::snapshot::{load_snapshot_in_txn, parse_row_date, SnapshotDetail};
    use crate::{BookError, ConstraintKind, Footer, RegisterFilter};

    use super::{
        is_card_kind, is_cash_kind, is_retirement_or_education_kind, signup_bonus_highlight,
        AccountSubtypeRecord, BeneficiaryInput, BeneficiaryRecord, BenefitsRecord,
        CardAuthorizedUserRecord, CardExtrasInput, CardPriorProductInput, CardPriorProductRecord,
        CardRewardRuleInput, CardRewardRuleRecord, CardRow, CashAccountRow, CashExtrasInput,
        NewBenefitsRecord, RetirementEducationDetailInput, RetirementEducationDetailRecord,
        RetirementEducationRow, UpdateBenefitsRecord,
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
            out.sort_by_cached_key(|a| {
                (a.account_kind.clone(), !a.seeded, a.label.to_lowercase(), a.id)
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
            out.sort_by_cached_key(|a| (a.person_name.to_lowercase(), a.id));
            Ok(out)
        }

        /// Lists retirement and education accounts enriched with subtype metadata, custodian,
        /// beneficiaries, `has_account_number` flag, and YTD/room placeholders.
        pub fn list_retirement_and_education(
            &self,
            mut filter: RegisterFilter,
        ) -> Result<Vec<RetirementEducationRow>, BookError> {
            normalize_retirement_education_kinds(&mut filter);
            filter.validate("account")?;
            let today = self.today()?;
            let as_of = filter.as_of.unwrap_or(today);
            let (tx, ctx) = self.begin_read_with_row_context(as_of)?;
            let mut all_ret_edu: Vec<(i64, String, Option<String>, Option<i64>)> = Vec::new();
            let (accounts, _) = collect_accounts_and_footer_in_txn(
                &tx,
                &ctx,
                &filter,
                as_of,
                true,
                false,
                |row| capture_ret_edu_account_meta(row, &ctx, &mut all_ret_edu),
            )?;
            enrich_retirement_education_in_txn(&tx, &ctx, today, accounts, &all_ret_edu)
        }

        /// Lists retirement and education accounts alongside register footer and today's snapshot
        /// in ONE Kit read transaction.
        pub fn retirement_and_education_view_snapshot(
            &self,
            mut filter: RegisterFilter,
        ) -> Result<(Vec<RetirementEducationRow>, Footer, Option<SnapshotDetail>), BookError> {
            normalize_retirement_education_kinds(&mut filter);
            filter.validate("account")?;
            let today = self.today()?;
            let as_of = filter.as_of.unwrap_or(today);
            let (tx, ctx) = self.begin_read_with_row_context(as_of)?;
            let mut all_ret_edu: Vec<(i64, String, Option<String>, Option<i64>)> = Vec::new();
            let (accounts, footer) = collect_accounts_and_footer_in_txn(
                &tx,
                &ctx,
                &filter,
                as_of,
                true,
                true,
                |row| capture_ret_edu_account_meta(row, &ctx, &mut all_ret_edu),
            )?;
            let rows =
                enrich_retirement_education_in_txn(&tx, &ctx, today, accounts, &all_ret_edu)?;
            let snapshot = load_snapshot_in_txn(&tx, today)?;
            Ok((rows, footer, snapshot))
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
            out.sort_by_cached_key(|a| (a.program_name.to_lowercase(), a.id));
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
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "benefits_record", id)?;
            tx.delete("benefits_record", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Sets or updates card extras (secrets, annual-fee due date, promo APR end, payoff plan,
        /// signup bonus, autopay, debit draw account) on a `credit_card` or `debit_card` account.
        pub fn set_card_extras(&mut self, req: CardExtrasInput) -> Result<CardRow, BookError> {
            if !SIGNUP_BONUS_STATUSES.contains(&req.signup_bonus_status.as_str()) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            if let Some(ref c) = req.payoff_cadence {
                let t = c.trim();
                if !t.is_empty() && !CADENCE_NAMES.contains(&t) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
            }
            if let Some(ref ap) = req.autopay_kind {
                let t = ap.trim();
                if !t.is_empty() && !AUTOPAY_KINDS.contains(&t) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
            }
            if let Some(day) = req.autopay_day {
                if !(1..=31).contains(&day) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
            }
            for opt_amt in [
                req.payoff_payment_amount,
                req.signup_bonus_spend_required,
                req.signup_bonus_spend_so_far,
            ] {
                if opt_amt.is_some_and(|v| v < 0) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
            }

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
            if !is_card_kind(kind) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            if let Some(aid) = req.pay_from_account_id {
                if tx.get_by_pk("account", &Value::from(aid)).map_err(map_kit_err)?.is_none() {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
            }
            if let Some(did) = req.debit_draws_from_account_id {
                if tx.get_by_pk("account", &Value::from(did)).map_err(map_kit_err)?.is_none() {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
            }

            let clean = |s: &Option<String>| {
                s.as_deref()
                    .map(str::trim)
                    .filter(|v| !v.is_empty())
                    .map(ToOwned::to_owned)
            };
            let new_num = clean(&req.full_number);
            let new_exp = clean(&req.expiration);
            let new_cvv = clean(&req.cvv);
            let new_pin = clean(&req.pin);
            let payoff_cadence = clean(&req.payoff_cadence);
            let autopay_kind = clean(&req.autopay_kind);

            let existing = tx
                .get_by_pk("card_extras", &Value::from(req.account_id))
                .map_err(map_kit_err)?;
            let mut fields = Map::new();
            if existing.is_some() {
                if req.clear_full_number {
                    fields.insert("full_number".to_string(), Value::Null);
                } else if let Some(ref v) = new_num {
                    fields.insert("full_number".to_string(), Value::from(v.as_str()));
                }
                if req.clear_expiration {
                    fields.insert("expiration".to_string(), Value::Null);
                } else if let Some(ref v) = new_exp {
                    fields.insert("expiration".to_string(), Value::from(v.as_str()));
                }
                if req.clear_cvv {
                    fields.insert("cvv".to_string(), Value::Null);
                } else if let Some(ref v) = new_cvv {
                    fields.insert("cvv".to_string(), Value::from(v.as_str()));
                }
                if req.clear_pin {
                    fields.insert("pin".to_string(), Value::Null);
                } else if let Some(ref v) = new_pin {
                    fields.insert("pin".to_string(), Value::from(v.as_str()));
                }
            } else {
                fields.insert("account_id".to_string(), Value::from(req.account_id));
                fields.insert(
                    "full_number".to_string(),
                    if req.clear_full_number {
                        Value::Null
                    } else {
                        new_num.as_deref().map_or(Value::Null, Value::from)
                    },
                );
                fields.insert(
                    "expiration".to_string(),
                    if req.clear_expiration {
                        Value::Null
                    } else {
                        new_exp.as_deref().map_or(Value::Null, Value::from)
                    },
                );
                fields.insert(
                    "cvv".to_string(),
                    if req.clear_cvv {
                        Value::Null
                    } else {
                        new_cvv.as_deref().map_or(Value::Null, Value::from)
                    },
                );
                fields.insert(
                    "pin".to_string(),
                    if req.clear_pin {
                        Value::Null
                    } else {
                        new_pin.as_deref().map_or(Value::Null, Value::from)
                    },
                );
            }

            fields.insert(
                "network".to_string(),
                clean(&req.network).as_deref().map_or(Value::Null, Value::from),
            );
            fields.insert(
                "product".to_string(),
                clean(&req.product).as_deref().map_or(Value::Null, Value::from),
            );
            fields.insert(
                "annual_fee_due_on".to_string(),
                req.annual_fee_due_on
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            fields.insert(
                "promo_apr_ends_on".to_string(),
                req.promo_apr_ends_on
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            fields.insert(
                "payoff_payment_amount".to_string(),
                req.payoff_payment_amount.map_or(Value::Null, Value::from),
            );
            fields.insert(
                "payoff_cadence".to_string(),
                payoff_cadence.as_deref().map_or(Value::Null, Value::from),
            );
            fields.insert(
                "payoff_target_date".to_string(),
                req.payoff_target_date
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            fields.insert(
                "signup_bonus_status".to_string(),
                Value::from(req.signup_bonus_status.as_str()),
            );
            fields.insert(
                "signup_bonus_spend_required".to_string(),
                req.signup_bonus_spend_required
                    .map_or(Value::Null, Value::from),
            );
            fields.insert(
                "signup_bonus_spend_so_far".to_string(),
                req.signup_bonus_spend_so_far
                    .map_or(Value::Null, Value::from),
            );
            fields.insert(
                "signup_bonus_deadline".to_string(),
                req.signup_bonus_deadline
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            fields.insert(
                "signup_bonus_reward_text".to_string(),
                clean(&req.signup_bonus_reward_text)
                    .as_deref()
                    .map_or(Value::Null, Value::from),
            );
            fields.insert(
                "autopay_day".to_string(),
                req.autopay_day.map_or(Value::Null, Value::from),
            );
            fields.insert(
                "debit_draws_from_account_id".to_string(),
                req.debit_draws_from_account_id
                    .map_or(Value::Null, Value::from),
            );

            if existing.is_some() {
                tx.update("card_extras", &Value::from(req.account_id), fields)
                    .map_err(map_kit_err)?;
            } else {
                tx.insert("card_extras", fields).map_err(map_kit_err)?;
            }

            // Sync account.last4, account.autopay_kind, account.pay_from_account_id.
            let mut acc_patch = Map::new();
            if let Some(explicit) = clean(&req.last4) {
                acc_patch.insert("last4".to_string(), Value::from(explicit));
            } else if req.clear_full_number {
                acc_patch.insert("last4".to_string(), Value::Null);
            } else if let Some(ref num) = new_num {
                if let Some(l4) = derive_last4(num) {
                    acc_patch.insert("last4".to_string(), Value::from(l4));
                }
            }
            acc_patch.insert(
                "autopay_kind".to_string(),
                autopay_kind.as_deref().map_or(Value::Null, Value::from),
            );
            acc_patch.insert(
                "pay_from_account_id".to_string(),
                req.pay_from_account_id.map_or(Value::Null, Value::from),
            );
            tx.update("account", &Value::from(req.account_id), acc_patch)
                .map_err(map_kit_err)?;

            tx.commit().map_err(map_kit_err)?;
            self.list_cards(RegisterFilter {
                include_closed: true,
                include_entities: Some(true),
                ..Default::default()
            })?
            .into_iter()
            .find(|r| r.account.id == req.account_id)
            .ok_or_else(|| BookError::Other(format!("card {} missing after update", req.account_id)))
        }

        /// Replaces prior product history rows on a card account.
        pub fn set_card_prior_products(
            &mut self,
            account_id: i64,
            items: Vec<CardPriorProductInput>,
        ) -> Result<Vec<CardPriorProductRecord>, BookError> {
            for item in &items {
                if item.prior_name.trim().is_empty() {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
            }
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let acc = tx
                .get_by_pk("account", &Value::from(account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;
            if !is_card_kind(acc.values.get("kind").and_then(Value::as_str).unwrap_or_default()) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let old_ids: Vec<i64> = tx
                .all_rows("card_prior_product")
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| r.values.get("account_id").and_then(Value::as_i64) == Some(account_id))
                .filter_map(|r| r.values.get("id").and_then(Value::as_i64))
                .collect();
            for oid in old_ids {
                tx.delete("card_prior_product", &Value::from(oid))
                    .map_err(map_kit_err)?;
            }
            let mut out = Vec::with_capacity(items.len());
            for item in items {
                let prior_name = item.prior_name.trim().to_string();
                let mut row = Map::new();
                row.insert("account_id".to_string(), Value::from(account_id));
                row.insert("changed_on".to_string(), Value::from(item.changed_on.to_string()));
                row.insert("prior_name".to_string(), Value::from(prior_name.as_str()));
                let ins = tx.insert("card_prior_product", row).map_err(map_kit_err)?;
                let id = ins
                    .values
                    .get("id")
                    .and_then(Value::as_i64)
                    .ok_or_else(|| BookError::Other("card_prior_product.id missing".to_string()))?;
                out.push(CardPriorProductRecord {
                    id,
                    account_id,
                    changed_on: item.changed_on,
                    prior_name,
                });
            }
            tx.commit().map_err(map_kit_err)?;
            out.sort_by_key(|r| (r.changed_on, r.id));
            Ok(out)
        }

        /// Replaces authorized users on a card account cleanly in place.
        pub fn set_card_authorized_users(
            &mut self,
            account_id: i64,
            person_ids: Vec<i64>,
        ) -> Result<Vec<CardAuthorizedUserRecord>, BookError> {
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let acc = tx
                .get_by_pk("account", &Value::from(account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;
            if !is_card_kind(acc.values.get("kind").and_then(Value::as_str).unwrap_or_default()) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let people = load_people_names(&tx)?;
            let mut desired: HashSet<i64> = HashSet::new();
            for pid in person_ids {
                if !people.contains_key(&pid) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
                desired.insert(pid);
            }

            let mut out = Vec::new();
            for row in tx
                .all_rows("card_authorized_user")
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| r.values.get("account_id").and_then(Value::as_i64) == Some(account_id))
            {
                let (Some(id), Some(pid)) = (
                    row.values.get("id").and_then(Value::as_i64),
                    row.values.get("person_id").and_then(Value::as_i64),
                ) else {
                    continue;
                };
                if desired.remove(&pid) {
                    out.push(CardAuthorizedUserRecord {
                        id,
                        account_id,
                        person_id: pid,
                        person_name: people.get(&pid).cloned().unwrap_or_default(),
                    });
                } else {
                    tx.delete("card_authorized_user", &Value::from(id))
                        .map_err(map_kit_err)?;
                }
            }
            for pid in desired {
                let mut row = Map::new();
                row.insert("account_id".to_string(), Value::from(account_id));
                row.insert("person_id".to_string(), Value::from(pid));
                let ins = tx.insert("card_authorized_user", row).map_err(map_kit_err)?;
                let id = ins
                    .values
                    .get("id")
                    .and_then(Value::as_i64)
                    .ok_or_else(|| BookError::Other("card_authorized_user.id missing".to_string()))?;
                out.push(CardAuthorizedUserRecord {
                    id,
                    account_id,
                    person_id: pid,
                    person_name: people.get(&pid).cloned().unwrap_or_default(),
                });
            }
            tx.commit().map_err(map_kit_err)?;
            out.sort_by_cached_key(|a| (a.person_name.to_lowercase(), a.id));
            Ok(out)
        }

        /// Replaces structured reward rules on a card account.
        pub fn set_card_reward_rules(
            &mut self,
            account_id: i64,
            rules: Vec<CardRewardRuleInput>,
        ) -> Result<Vec<CardRewardRuleRecord>, BookError> {
            for r in &rules {
                if r.category.trim().is_empty()
                    || r.rate_bps < 0
                    || r.cap_amount.is_some_and(|c| c < 0)
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
            }
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let acc = tx
                .get_by_pk("account", &Value::from(account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;
            if !is_card_kind(acc.values.get("kind").and_then(Value::as_str).unwrap_or_default()) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let old_ids: Vec<i64> = tx
                .all_rows("card_reward_rule")
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| r.values.get("account_id").and_then(Value::as_i64) == Some(account_id))
                .filter_map(|r| r.values.get("id").and_then(Value::as_i64))
                .collect();
            for oid in old_ids {
                tx.delete("card_reward_rule", &Value::from(oid))
                    .map_err(map_kit_err)?;
            }
            let mut out = Vec::with_capacity(rules.len());
            for r in rules {
                let cat = r.category.trim().to_string();
                let mut row = Map::new();
                row.insert("account_id".to_string(), Value::from(account_id));
                row.insert("category".to_string(), Value::from(cat.as_str()));
                row.insert("rate_bps".to_string(), Value::from(r.rate_bps));
                row.insert(
                    "cap_amount".to_string(),
                    r.cap_amount.map_or(Value::Null, Value::from),
                );
                row.insert(
                    "ends_on".to_string(),
                    r.ends_on.map_or(Value::Null, |d| Value::from(d.to_string())),
                );
                let ins = tx.insert("card_reward_rule", row).map_err(map_kit_err)?;
                let id = ins
                    .values
                    .get("id")
                    .and_then(Value::as_i64)
                    .ok_or_else(|| BookError::Other("card_reward_rule.id missing".to_string()))?;
                out.push(CardRewardRuleRecord {
                    id,
                    account_id,
                    category: cat,
                    rate_bps: r.rate_bps,
                    cap_amount: r.cap_amount,
                    ends_on: r.ends_on,
                });
            }
            tx.commit().map_err(map_kit_err)?;
            out.sort_by_cached_key(|a| (a.category.to_lowercase(), a.id));
            Ok(out)
        }

        /// Lists credit and debit cards enriched with `card_extras`, prior products, authorized
        /// users, reward rules, and the 45-day signup-bonus urgent highlight check.
        pub fn list_cards(&self, mut filter: RegisterFilter) -> Result<Vec<CardRow>, BookError> {
            normalize_card_kinds(&mut filter);
            filter.validate("account")?;
            let today = self.today()?;
            let as_of = filter.as_of.unwrap_or(today);
            let (tx, ctx) = self.begin_read_with_row_context(as_of)?;
            let mut acc_names: HashMap<i64, String> = HashMap::new();
            let mut acc_autopay: HashMap<i64, (Option<String>, Option<i64>)> = HashMap::new();
            let (accounts, _) = collect_accounts_and_footer_in_txn(
                &tx,
                &ctx,
                &filter,
                as_of,
                true,
                false,
                |row| capture_card_account_meta(row, &mut acc_names, &mut acc_autopay),
            )?;
            enrich_cards_in_txn(&tx, &ctx, today, accounts, acc_names, acc_autopay)
        }

        /// Lists credit and debit cards alongside register footer and today's stored snapshot in
        /// ONE Kit read transaction with a single scan of `account` and `person`.
        pub fn cards_view_snapshot(
            &self,
            mut filter: RegisterFilter,
        ) -> Result<(Vec<CardRow>, Footer, Option<SnapshotDetail>), BookError> {
            normalize_card_kinds(&mut filter);
            filter.validate("account")?;
            let today = self.today()?;
            let as_of = filter.as_of.unwrap_or(today);
            let (tx, ctx) = self.begin_read_with_row_context(as_of)?;
            let mut acc_names: HashMap<i64, String> = HashMap::new();
            let mut acc_autopay: HashMap<i64, (Option<String>, Option<i64>)> = HashMap::new();
            let (accounts, footer) = collect_accounts_and_footer_in_txn(
                &tx,
                &ctx,
                &filter,
                as_of,
                true,
                true,
                |row| capture_card_account_meta(row, &mut acc_names, &mut acc_autopay),
            )?;
            let rows = enrich_cards_in_txn(&tx, &ctx, today, accounts, acc_names, acc_autopay)?;
            let snapshot = load_snapshot_in_txn(&tx, today)?;
            Ok((rows, footer, snapshot))
        }

        /// Sets or updates cash-account extras (`apy_bps`, encrypted `account_number`/`member_number`,
        /// non-secret `routing_number`, fee/overdraft/promo fields) on a cash account.
        pub fn set_cash_account_extras(
            &mut self,
            req: CashExtrasInput,
        ) -> Result<CashAccountRow, BookError> {
            for opt_amt in [
                req.apy_bps,
                req.min_balance_waive_fee,
                req.monthly_fee,
                req.overdraft_limit,
            ] {
                if opt_amt.is_some_and(|v| v < 0) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
            }

            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let acc = tx
                .get_by_pk("account", &Value::from(req.account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {} not found", req.account_id)))?;
            if !is_cash_kind(acc.values.get("kind").and_then(Value::as_str).unwrap_or_default()) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let clean = |s: &Option<String>| {
                s.as_deref()
                    .map(str::trim)
                    .filter(|v| !v.is_empty())
                    .map(ToOwned::to_owned)
            };
            let new_acc_num = clean(&req.account_number);
            let new_mbr_num = clean(&req.member_number);

            let existing = tx
                .get_by_pk("cash_account_extras", &Value::from(req.account_id))
                .map_err(map_kit_err)?;
            let mut fields = Map::new();
            if existing.is_some() {
                if req.clear_account_number {
                    fields.insert("account_number".to_string(), Value::Null);
                } else if let Some(ref v) = new_acc_num {
                    fields.insert("account_number".to_string(), Value::from(v.as_str()));
                }
                if req.clear_member_number {
                    fields.insert("member_number".to_string(), Value::Null);
                } else if let Some(ref v) = new_mbr_num {
                    fields.insert("member_number".to_string(), Value::from(v.as_str()));
                }
            } else {
                fields.insert("account_id".to_string(), Value::from(req.account_id));
                fields.insert(
                    "account_number".to_string(),
                    if req.clear_account_number {
                        Value::Null
                    } else {
                        new_acc_num.as_deref().map_or(Value::Null, Value::from)
                    },
                );
                fields.insert(
                    "member_number".to_string(),
                    if req.clear_member_number {
                        Value::Null
                    } else {
                        new_mbr_num.as_deref().map_or(Value::Null, Value::from)
                    },
                );
            }

            fields.insert("apy_bps".to_string(), req.apy_bps.map_or(Value::Null, Value::from));
            fields.insert(
                "routing_number".to_string(),
                clean(&req.routing_number)
                    .as_deref()
                    .map_or(Value::Null, Value::from),
            );
            fields.insert(
                "min_balance_waive_fee".to_string(),
                req.min_balance_waive_fee.map_or(Value::Null, Value::from),
            );
            fields.insert(
                "monthly_fee".to_string(),
                req.monthly_fee.map_or(Value::Null, Value::from),
            );
            fields.insert(
                "fee_waived_when".to_string(),
                clean(&req.fee_waived_when)
                    .as_deref()
                    .map_or(Value::Null, Value::from),
            );
            fields.insert(
                "direct_deposit_req".to_string(),
                clean(&req.direct_deposit_req)
                    .as_deref()
                    .map_or(Value::Null, Value::from),
            );
            fields.insert(
                "overdraft_limit".to_string(),
                req.overdraft_limit.map_or(Value::Null, Value::from),
            );
            fields.insert(
                "promo_text".to_string(),
                clean(&req.promo_text).as_deref().map_or(Value::Null, Value::from),
            );
            fields.insert(
                "promo_ends_on".to_string(),
                req.promo_ends_on
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            fields.insert(
                "atm_rebate".to_string(),
                clean(&req.atm_rebate).as_deref().map_or(Value::Null, Value::from),
            );

            if existing.is_some() {
                tx.update("cash_account_extras", &Value::from(req.account_id), fields)
                    .map_err(map_kit_err)?;
            } else {
                tx.insert("cash_account_extras", fields)
                    .map_err(map_kit_err)?;
            }

            let next_last4 = if let Some(explicit) = clean(&req.last4) {
                Some(Some(explicit))
            } else if req.clear_account_number {
                Some(None)
            } else {
                new_acc_num.as_deref().and_then(derive_last4).map(Some)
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
            self.list_cash_accounts(RegisterFilter {
                include_closed: true,
                include_entities: Some(true),
                ..Default::default()
            })?
            .into_iter()
            .find(|r| r.account.id == req.account_id)
            .ok_or_else(|| BookError::Other(format!("cash account {} missing", req.account_id)))
        }

        /// Lists cash accounts (`checking`, `savings`, `cash`, `gift_card`) enriched with
        /// `cash_account_extras`.
        pub fn list_cash_accounts(
            &self,
            mut filter: RegisterFilter,
        ) -> Result<Vec<CashAccountRow>, BookError> {
            normalize_cash_kinds(&mut filter);
            filter.validate("account")?;
            let today = self.today()?;
            let as_of = filter.as_of.unwrap_or(today);
            let (tx, ctx) = self.begin_read_with_row_context(as_of)?;
            let (accounts, _) =
                collect_accounts_and_footer_in_txn(&tx, &ctx, &filter, as_of, true, false, |_| {})?;
            enrich_cash_accounts_in_txn(&tx, accounts)
        }

        /// Lists cash accounts alongside register footer and today's stored snapshot in ONE Kit
        /// read transaction.
        pub fn cash_accounts_view_snapshot(
            &self,
            mut filter: RegisterFilter,
        ) -> Result<(Vec<CashAccountRow>, Footer, Option<SnapshotDetail>), BookError> {
            normalize_cash_kinds(&mut filter);
            filter.validate("account")?;
            let today = self.today()?;
            let as_of = filter.as_of.unwrap_or(today);
            let (tx, ctx) = self.begin_read_with_row_context(as_of)?;
            let (accounts, footer) =
                collect_accounts_and_footer_in_txn(&tx, &ctx, &filter, as_of, true, true, |_| {})?;
            let rows = enrich_cash_accounts_in_txn(&tx, accounts)?;
            let snapshot = load_snapshot_in_txn(&tx, today)?;
            Ok((rows, footer, snapshot))
        }
    }

    fn normalize_retirement_education_kinds(filter: &mut RegisterFilter) {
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
    }

    fn normalize_card_kinds(filter: &mut RegisterFilter) {
        let requested = filter.kinds.take();
        let effective_kinds: Vec<String> = match requested {
            None => CARD_KINDS.iter().map(|s| (*s).to_string()).collect(),
            Some(kinds) => kinds.into_iter().filter(|k| is_card_kind(k)).collect(),
        };
        filter.kinds = Some(effective_kinds);
    }

    fn normalize_cash_kinds(filter: &mut RegisterFilter) {
        let requested = filter.kinds.take();
        let effective_kinds: Vec<String> = match requested {
            None => CASH_KINDS.iter().map(|s| (*s).to_string()).collect(),
            Some(kinds) => kinds.into_iter().filter(|k| is_cash_kind(k)).collect(),
        };
        filter.kinds = Some(effective_kinds);
    }

    fn capture_card_account_meta(
        row: &Row,
        acc_names: &mut HashMap<i64, String>,
        acc_autopay: &mut HashMap<i64, (Option<String>, Option<i64>)>,
    ) {
        if let Some(id) = row.values.get("id").and_then(Value::as_i64) {
            if let Some(name) = row.values.get("name").and_then(Value::as_str) {
                acc_names.insert(id, name.to_string());
            }
            if row
                .values
                .get("kind")
                .and_then(Value::as_str)
                .is_some_and(is_card_kind)
            {
                acc_autopay.insert(
                    id,
                    (
                        row.values
                            .get("autopay_kind")
                            .and_then(Value::as_str)
                            .map(ToOwned::to_owned),
                        row.values
                            .get("pay_from_account_id")
                            .and_then(Value::as_i64),
                    ),
                );
            }
        }
    }

    fn capture_ret_edu_account_meta(
        row: &Row,
        ctx: &AccountRowContext,
        out: &mut Vec<(i64, String, Option<String>, Option<i64>)>,
    ) {
        let Some(kind) = row.values.get("kind").and_then(Value::as_str) else {
            return;
        };
        if !is_retirement_or_education_kind(kind) {
            return;
        }
        let Some(id) = row.values.get("id").and_then(Value::as_i64) else {
            return;
        };
        let subtype = row
            .values
            .get("subtype")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        let primary_owner_id = ctx
            .owners_map
            .get(&id)
            .and_then(|os| os.first())
            .map(|o| o.person_id);
        out.push((id, kind.to_string(), subtype, primary_owner_id));
    }

    fn enrich_retirement_education_in_txn(
        tx: &Transaction<'_>,
        ctx: &AccountRowContext,
        today: crate::time::Date,
        accounts: Vec<crate::AccountRow>,
        all_ret_edu: &[(i64, String, Option<String>, Option<i64>)],
    ) -> Result<Vec<RetirementEducationRow>, BookError> {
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
                    person_name: ctx
                        .people
                        .get(&pid)
                        .map(|p| p.preferred_name.clone())
                        .unwrap_or_default(),
                    percent_bps: row.values.get("percent_bps").and_then(Value::as_i64),
                });
        }
        for list in beneficiaries_by_acc.values_mut() {
            list.sort_by_cached_key(|a| (a.person_name.to_lowercase(), a.id));
        }

        let contrib_stats =
            crate::contributions::compute_account_contribution_stats_with_known_in_txn(
                tx,
                today.year(),
                all_ret_edu.iter().map(|(id, kind, subtype, primary_owner)| {
                    crate::contributions::KnownAccountForContrib {
                        id: *id,
                        kind: kind.as_str(),
                        subtype_code: subtype.as_deref(),
                        primary_owner_id: *primary_owner,
                    }
                }),
            )?;

        let mut out = Vec::with_capacity(accounts.len());
        for account in accounts {
            let subtype_meta = account
                .subtype
                .as_ref()
                .and_then(|code| subtypes.get(&(account.kind.clone(), code.clone())));
            let (has_account_number, custodian_person_id, accepts_employer_contributions) =
                details.get(&account.id).copied().unwrap_or((false, None, false));
            let custodian_name = custodian_person_id
                .and_then(|cid| ctx.people.get(&cid).map(|p| p.preferred_name.clone()));
            let beneficiaries = beneficiaries_by_acc
                .remove(&account.id)
                .unwrap_or_default();
            let stats = contrib_stats.get(&account.id);
            out.push(RetirementEducationRow {
                subtype_id: subtype_meta.map(|(id, _)| *id),
                subtype_label: subtype_meta.map(|(_, label)| label.clone()),
                has_account_number,
                custodian_person_id,
                custodian_name,
                accepts_employer_contributions,
                beneficiaries,
                ytd_employee_contributions_minor: stats
                    .map_or(0, |s| s.account_ytd_employee_minor),
                shared_owner_room_minor: stats.and_then(|s| s.shared_remaining_room_minor),
                account,
            });
        }
        Ok(out)
    }

    fn enrich_cards_in_txn(
        tx: &Transaction<'_>,
        ctx: &AccountRowContext,
        today: crate::time::Date,
        accounts: Vec<crate::AccountRow>,
        acc_names: HashMap<i64, String>,
        acc_autopay: HashMap<i64, (Option<String>, Option<i64>)>,
    ) -> Result<Vec<CardRow>, BookError> {
        let mut extras: HashMap<i64, Row> = HashMap::new();
        for row in tx.all_rows("card_extras").map_err(map_kit_err)? {
            if let Some(id) = row.values.get("account_id").and_then(Value::as_i64) {
                extras.insert(id, row);
            }
        }

        let mut priors_by_acc: HashMap<i64, Vec<CardPriorProductRecord>> = HashMap::new();
        for row in tx.all_rows("card_prior_product").map_err(map_kit_err)? {
            let (Some(id), Some(acc_id)) = (
                row.values.get("id").and_then(Value::as_i64),
                row.values.get("account_id").and_then(Value::as_i64),
            ) else {
                continue;
            };
            if let Some(changed_on) = parse_row_date(&row, "changed_on")? {
                priors_by_acc
                    .entry(acc_id)
                    .or_default()
                    .push(CardPriorProductRecord {
                        id,
                        account_id: acc_id,
                        changed_on,
                        prior_name: row
                            .values
                            .get("prior_name")
                            .and_then(Value::as_str)
                            .unwrap_or_default()
                            .to_string(),
                    });
            }
        }
        for list in priors_by_acc.values_mut() {
            list.sort_by_key(|r| (r.changed_on, r.id));
        }

        let mut auth_by_acc: HashMap<i64, Vec<CardAuthorizedUserRecord>> = HashMap::new();
        for row in tx.all_rows("card_authorized_user").map_err(map_kit_err)? {
            let (Some(id), Some(acc_id), Some(pid)) = (
                row.values.get("id").and_then(Value::as_i64),
                row.values.get("account_id").and_then(Value::as_i64),
                row.values.get("person_id").and_then(Value::as_i64),
            ) else {
                continue;
            };
            auth_by_acc
                .entry(acc_id)
                .or_default()
                .push(CardAuthorizedUserRecord {
                    id,
                    account_id: acc_id,
                    person_id: pid,
                    person_name: ctx
                        .people
                        .get(&pid)
                        .map(|p| p.preferred_name.clone())
                        .unwrap_or_default(),
                });
        }
        for list in auth_by_acc.values_mut() {
            list.sort_by_cached_key(|a| (a.person_name.to_lowercase(), a.id));
        }

        let mut rules_by_acc: HashMap<i64, Vec<CardRewardRuleRecord>> = HashMap::new();
        for row in tx.all_rows("card_reward_rule").map_err(map_kit_err)? {
            let (Some(id), Some(acc_id)) = (
                row.values.get("id").and_then(Value::as_i64),
                row.values.get("account_id").and_then(Value::as_i64),
            ) else {
                continue;
            };
            rules_by_acc
                .entry(acc_id)
                .or_default()
                .push(CardRewardRuleRecord {
                    id,
                    account_id: acc_id,
                    category: row
                        .values
                        .get("category")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string(),
                    rate_bps: row.values.get("rate_bps").and_then(Value::as_i64).unwrap_or(0),
                    cap_amount: row.values.get("cap_amount").and_then(Value::as_i64),
                    ends_on: parse_row_date(&row, "ends_on")?,
                });
        }
        for list in rules_by_acc.values_mut() {
            list.sort_by_cached_key(|a| (a.category.to_lowercase(), a.id));
        }

        let loyalty_by_acc = crate::loyalty::linked_loyalty_by_account_in_txn(tx)?;

        let mut out = Vec::with_capacity(accounts.len());
        for account in accounts {
            let (autopay_kind, pay_from_account_id) = acc_autopay
                .get(&account.id)
                .cloned()
                .unwrap_or((None, None));
            let pay_from_account_name =
                pay_from_account_id.and_then(|aid| acc_names.get(&aid).cloned());
            let loy = loyalty_by_acc.get(&account.id);
            let loyalty_program_id = loy.map(|l| l.program_id);
            let loyalty_program_name = loy.map(|l| l.program_name.clone());
            let loyalty_program_unit = loy.map(|l| l.unit.clone());
            let loyalty_points_balance = loy.and_then(|l| l.balance);
            let loyalty_program_version = loy.map(|l| l.version);

            if let Some(ex) = extras.get(&account.id) {
                let status = ex
                    .values
                    .get("signup_bonus_status")
                    .and_then(Value::as_str)
                    .unwrap_or("not_applicable")
                    .to_string();
                let deadline = parse_row_date(ex, "signup_bonus_deadline")?;
                let urgent = signup_bonus_highlight(&status, deadline, today);
                let days_left = deadline.map(|d| d.days_since(today));
                let debit_id = ex
                    .values
                    .get("debit_draws_from_account_id")
                    .and_then(Value::as_i64);
                out.push(CardRow {
                    has_full_number: ex
                        .values
                        .get("full_number")
                        .and_then(Value::as_str)
                        .is_some_and(|s| !s.is_empty()),
                    has_expiration: ex
                        .values
                        .get("expiration")
                        .and_then(Value::as_str)
                        .is_some_and(|s| !s.is_empty()),
                    has_cvv: ex
                        .values
                        .get("cvv")
                        .and_then(Value::as_str)
                        .is_some_and(|s| !s.is_empty()),
                    has_pin: ex
                        .values
                        .get("pin")
                        .and_then(Value::as_str)
                        .is_some_and(|s| !s.is_empty()),
                    network: ex
                        .values
                        .get("network")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned),
                    product: ex
                        .values
                        .get("product")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned),
                    annual_fee_due_on: parse_row_date(ex, "annual_fee_due_on")?,
                    promo_apr_ends_on: parse_row_date(ex, "promo_apr_ends_on")?,
                    payoff_payment_amount: ex
                        .values
                        .get("payoff_payment_amount")
                        .and_then(Value::as_i64),
                    payoff_cadence: ex
                        .values
                        .get("payoff_cadence")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned),
                    payoff_target_date: parse_row_date(ex, "payoff_target_date")?,
                    signup_bonus_status: status,
                    signup_bonus_spend_required: ex
                        .values
                        .get("signup_bonus_spend_required")
                        .and_then(Value::as_i64),
                    signup_bonus_spend_so_far: ex
                        .values
                        .get("signup_bonus_spend_so_far")
                        .and_then(Value::as_i64),
                    signup_bonus_deadline: deadline,
                    signup_bonus_reward_text: ex
                        .values
                        .get("signup_bonus_reward_text")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned),
                    signup_bonus_urgent: urgent,
                    signup_bonus_days_left: days_left,
                    autopay_kind,
                    autopay_day: ex.values.get("autopay_day").and_then(Value::as_i64),
                    pay_from_account_id,
                    pay_from_account_name,
                    debit_draws_from_account_name: debit_id
                        .and_then(|did| acc_names.get(&did).cloned()),
                    debit_draws_from_account_id: debit_id,
                    prior_products: priors_by_acc.remove(&account.id).unwrap_or_default(),
                    authorized_users: auth_by_acc.remove(&account.id).unwrap_or_default(),
                    reward_rules: rules_by_acc.remove(&account.id).unwrap_or_default(),
                    loyalty_program_id,
                    loyalty_program_name,
                    loyalty_program_unit,
                    loyalty_points_balance,
                    loyalty_program_version,
                    account,
                });
            } else {
                out.push(CardRow {
                    has_full_number: false,
                    has_expiration: false,
                    has_cvv: false,
                    has_pin: false,
                    network: None,
                    product: None,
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
                    signup_bonus_urgent: false,
                    signup_bonus_days_left: None,
                    autopay_kind,
                    autopay_day: None,
                    pay_from_account_id,
                    pay_from_account_name,
                    debit_draws_from_account_id: None,
                    debit_draws_from_account_name: None,
                    prior_products: priors_by_acc.remove(&account.id).unwrap_or_default(),
                    authorized_users: auth_by_acc.remove(&account.id).unwrap_or_default(),
                    reward_rules: rules_by_acc.remove(&account.id).unwrap_or_default(),
                    loyalty_program_id,
                    loyalty_program_name,
                    loyalty_program_unit,
                    loyalty_points_balance,
                    loyalty_program_version,
                    account,
                });
            }
        }
        Ok(out)
    }

    fn enrich_cash_accounts_in_txn(
        tx: &Transaction<'_>,
        accounts: Vec<crate::AccountRow>,
    ) -> Result<Vec<CashAccountRow>, BookError> {
        let mut extras: HashMap<i64, Row> = HashMap::new();
        for row in tx.all_rows("cash_account_extras").map_err(map_kit_err)? {
            if let Some(id) = row.values.get("account_id").and_then(Value::as_i64) {
                extras.insert(id, row);
            }
        }

        let mut out = Vec::with_capacity(accounts.len());
        for account in accounts {
            if let Some(ex) = extras.get(&account.id) {
                out.push(CashAccountRow {
                    apy_bps: ex.values.get("apy_bps").and_then(Value::as_i64),
                    has_account_number: ex
                        .values
                        .get("account_number")
                        .and_then(Value::as_str)
                        .is_some_and(|s| !s.is_empty()),
                    has_member_number: ex
                        .values
                        .get("member_number")
                        .and_then(Value::as_str)
                        .is_some_and(|s| !s.is_empty()),
                    routing_number: ex
                        .values
                        .get("routing_number")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned),
                    min_balance_waive_fee: ex
                        .values
                        .get("min_balance_waive_fee")
                        .and_then(Value::as_i64),
                    monthly_fee: ex.values.get("monthly_fee").and_then(Value::as_i64),
                    fee_waived_when: ex
                        .values
                        .get("fee_waived_when")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned),
                    direct_deposit_req: ex
                        .values
                        .get("direct_deposit_req")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned),
                    overdraft_limit: ex.values.get("overdraft_limit").and_then(Value::as_i64),
                    promo_text: ex
                        .values
                        .get("promo_text")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned),
                    promo_ends_on: parse_row_date(ex, "promo_ends_on")?,
                    atm_rebate: ex
                        .values
                        .get("atm_rebate")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned),
                    account,
                });
            } else {
                out.push(CashAccountRow {
                    account,
                    apy_bps: None,
                    has_account_number: false,
                    has_member_number: false,
                    routing_number: None,
                    min_balance_waive_fee: None,
                    monthly_fee: None,
                    fee_waived_when: None,
                    direct_deposit_req: None,
                    overdraft_limit: None,
                    promo_text: None,
                    promo_ends_on: None,
                    atm_rebate: None,
                });
            }
        }
        Ok(out)
    }
}

#[cfg(feature = "engine")]
pub(crate) use engine_accounts::seed_account_subtypes_in_txn;
