use std::fmt;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::agenda::AgendaItem;
use crate::loyalty::LoyaltyProgramRow;
use crate::policies::VehicleRow;
use crate::property::PropertyRow;
use crate::quotes::CurrencyRecord;
use crate::signup_bonuses::SignupBonusView;
use crate::snapshot::{Bucket, LiveNetWorth, SnapshotDetail};
use crate::staleness::Staleness;
use crate::time::Date;
use crate::{
    AccountOwnerInput, AccountRow, BalanceEdit, PersonRecord, SaveOutcome, UpdateBookSettings,
};

/// Concise summary of an open account needing balance review.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StaleAccountSummary {
    pub account_id: i64,
    pub name: String,
    pub kind: String,
    pub currency: String,
    pub staleness: Staleness,
    pub last_checked: Option<Date>,
    pub balance_minor: Option<i64>,
    pub version: i64,
}

/// Concise per-person, per-subtype contribution room summary for executive briefings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContributionRoomBrief {
    pub person_id: i64,
    pub person_name: String,
    pub subtype_id: i64,
    pub subtype_label: String,
    pub tax_year: i32,
    pub limit_amount: Option<i64>,
    pub employee_used_minor: i64,
    pub remaining_room_minor: Option<i64>,
    pub percent_used_bps: Option<i64>,
    pub at_80_percent: bool,
    pub at_90_percent: bool,
    pub at_100_percent: bool,
    pub over_limit: bool,
}

/// One-call executive household dashboard returned by
/// [`Book::household_briefing`](crate::Book::household_briefing).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HouseholdBriefing {
    pub as_of: Date,
    pub reporting_currency: String,
    pub reporting_scale: u32,
    pub time_zone: String,
    pub include_entities: bool,
    pub live_net_worth: LiveNetWorth,
    pub prior_snapshot_as_of: Option<Date>,
    pub prior_snapshot_total_minor: Option<i64>,
    pub net_worth_delta_minor: Option<i64>,
    /// Percentage delta in basis points (`100` = `1.00%`), computed with exact integer rounding.
    pub net_worth_delta_bps: Option<i64>,
    pub needs_review_count: usize,
    pub top_stale_accounts: Vec<StaleAccountSummary>,
    pub overdue_agenda_items: Vec<AgendaItem>,
    pub upcoming_agenda_items: Vec<AgendaItem>,
    pub budget_year: i32,
    pub budget_month: u8,
    pub budget_income_monthly_minor: i64,
    pub budget_bills_monthly_minor: i64,
    pub budget_spending_monthly_minor: i64,
    pub budget_surplus_monthly_minor: i64,
    pub contribution_tax_year: i32,
    pub contribution_rooms_summary: Vec<ContributionRoomBrief>,
    pub contribution_alerts_80pct: Vec<ContributionRoomBrief>,
    #[serde(default)]
    pub active_signup_bonuses: Vec<SignupBonusView>,
}

/// One balance update or unchanged confirmation inside [`Book::batch_update_balances`](crate::Book::batch_update_balances).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BatchBalanceItem {
    pub account_id: i64,
    /// Optional optimistic concurrency check; when omitted, the current version is read inside the
    /// single atomic batch transaction.
    #[serde(default)]
    pub expected_version: Option<i64>,
    /// Optional per-item idempotency key for safe retries.
    #[serde(default)]
    pub idempotency_key: Option<Uuid>,
    pub edit: BalanceEdit,
}

/// Per-item outcome returned by [`Book::batch_update_balances`](crate::Book::batch_update_balances).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BatchBalanceItemOutcome {
    pub account_id: i64,
    pub outcome: SaveOutcome,
}

/// Result of [`Book::batch_update_balances`](crate::Book::batch_update_balances).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BatchBalanceResult {
    pub items: Vec<BatchBalanceItemOutcome>,
    pub applied_count: usize,
    pub confirmed_count: usize,
    pub replayed_count: usize,
    pub snapshot: Option<SnapshotDetail>,
}

/// Person specification for atomic household onboarding.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OnboardPersonInput {
    pub legal_name: String,
    pub preferred_name: String,
    pub kind: String,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub relationship: Option<String>,
    #[serde(default)]
    pub dob: Option<Date>,
    #[serde(default)]
    pub phone: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub address: Option<String>,
    #[serde(default)]
    pub tax_id: Option<String>,
    #[serde(default)]
    pub tax_id_kind: Option<String>,
}

impl fmt::Debug for OnboardPersonInput {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("OnboardPersonInput")
            .field("legal_name", &self.legal_name)
            .field("preferred_name", &self.preferred_name)
            .field("kind", &self.kind)
            .field("color", &self.color)
            .field("relationship", &self.relationship)
            .field("dob", &self.dob.as_ref().map(|_| "[REDACTED]"))
            .field("phone", &self.phone)
            .field("email", &self.email)
            .field("address", &self.address)
            .field("tax_id", &self.tax_id.as_ref().map(|_| "[REDACTED]"))
            .field("tax_id_kind", &self.tax_id_kind)
            .finish()
    }
}

/// Property specification with optional initial valuation for atomic household onboarding.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OnboardPropertyInput {
    pub nickname: String,
    pub kind: String,
    /// 0-based indices into `OnboardHouseholdRequest::people` (position 0 is primary owner).
    #[serde(default)]
    pub owner_indices: Vec<usize>,
    /// Existing persisted person IDs (appended after `owner_indices` if supplied).
    #[serde(default)]
    pub owner_person_ids: Vec<i64>,
    #[serde(default)]
    pub street: Option<String>,
    #[serde(default)]
    pub locality: Option<String>,
    #[serde(default)]
    pub region: Option<String>,
    #[serde(default)]
    pub postal_code: Option<String>,
    #[serde(default)]
    pub country: Option<String>,
    #[serde(default)]
    pub acquired_on: Option<Date>,
    #[serde(default)]
    pub value_basis: Option<String>,
    #[serde(default)]
    pub hoa_amount: Option<i64>,
    #[serde(default)]
    pub hoa_cadence: Option<String>,
    #[serde(default)]
    pub property_tax_amount: Option<i64>,
    #[serde(default)]
    pub property_tax_cadence: Option<String>,
    #[serde(default)]
    pub bucket: Option<Bucket>,
    #[serde(default)]
    pub counts_toward_net_worth: Option<bool>,
    #[serde(default)]
    pub business: Option<bool>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub initial_value_minor: Option<i64>,
    #[serde(default)]
    pub value_as_of: Option<Date>,
}

/// Vehicle specification with optional initial valuation & odometer for atomic onboarding.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OnboardVehicleInput {
    pub nickname: String,
    /// 0-based index into `OnboardHouseholdRequest::people`.
    #[serde(default)]
    pub owner_index: Option<usize>,
    /// Existing persisted person ID (used when `owner_index` is `None`).
    #[serde(default)]
    pub owner_person_id: Option<i64>,
    #[serde(default)]
    pub year: Option<i64>,
    #[serde(default)]
    pub make: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub plate: Option<String>,
    #[serde(default)]
    pub plate_region: Option<String>,
    #[serde(default)]
    pub bucket: Option<Bucket>,
    #[serde(default)]
    pub counts_toward_net_worth: Option<bool>,
    #[serde(default)]
    pub business: Option<bool>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub initial_value_minor: Option<i64>,
    #[serde(default)]
    pub value_as_of: Option<Date>,
    #[serde(default)]
    pub initial_odometer_miles: Option<i64>,
    #[serde(default)]
    pub odometer_as_of: Option<Date>,
}

/// Loyalty program specification with optional initial balance for atomic onboarding.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OnboardLoyaltyInput {
    pub name: String,
    pub kind: String,
    pub unit: String,
    #[serde(default)]
    pub owner_indices: Vec<usize>,
    #[serde(default)]
    pub owner_person_ids: Vec<i64>,
    #[serde(default)]
    pub expiration_policy: Option<String>,
    #[serde(default)]
    pub next_expiration_on: Option<Date>,
    #[serde(default)]
    pub next_expiration_amount: Option<i64>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub initial_balance: Option<i64>,
    #[serde(default)]
    pub balance_as_of: Option<Date>,
}

/// Account specification with optional initial balance for atomic onboarding.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OnboardAccountInput {
    pub name: String,
    pub kind: String,
    #[serde(default)]
    pub subtype: Option<String>,
    /// 0-based indices into `OnboardHouseholdRequest::people` (position 0 is primary owner).
    #[serde(default)]
    pub owner_indices: Vec<usize>,
    /// Optional explicit existing/weighted owners (used when `owner_indices` is empty or appended).
    #[serde(default)]
    pub owners: Vec<AccountOwnerInput>,
    #[serde(default = "default_usd")]
    pub currency: String,
    #[serde(default)]
    pub bucket: Option<Bucket>,
    #[serde(default)]
    pub counts_toward_net_worth: Option<bool>,
    #[serde(default)]
    pub opened_on: Option<Date>,
    #[serde(default)]
    pub credit_limit: Option<i64>,
    #[serde(default)]
    pub annual_fee: Option<i64>,
    #[serde(default)]
    pub due_day: Option<i64>,
    #[serde(default)]
    pub statement_close_day: Option<i64>,
    #[serde(default)]
    pub login_url: Option<String>,
    #[serde(default)]
    pub login_username: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub secret_note: Option<String>,
    #[serde(default)]
    pub last4: Option<String>,
    #[serde(default)]
    pub business: Option<bool>,
    #[serde(default)]
    pub initial_balance_minor: Option<i64>,
    #[serde(default)]
    pub balance_as_of: Option<Date>,
}

impl fmt::Debug for OnboardAccountInput {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("OnboardAccountInput")
            .field("name", &self.name)
            .field("kind", &self.kind)
            .field("subtype", &self.subtype)
            .field("owner_indices", &self.owner_indices)
            .field("owners", &self.owners)
            .field("currency", &self.currency)
            .field("bucket", &self.bucket)
            .field("initial_balance_minor", &self.initial_balance_minor)
            .field("secret_note", &self.secret_note.as_ref().map(|_| "[REDACTED]"))
            .finish()
    }
}

fn default_usd() -> String {
    "USD".to_string()
}

fn default_true() -> bool {
    true
}

/// Request payload for single-transaction Setup Wizard onboarding via
/// [`Book::onboard_household`](crate::Book::onboard_household).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct OnboardHouseholdRequest {
    #[serde(default)]
    pub currencies: Vec<CurrencyRecord>,
    #[serde(default)]
    pub settings: Option<UpdateBookSettings>,
    #[serde(default)]
    pub people: Vec<OnboardPersonInput>,
    #[serde(default)]
    pub properties: Vec<OnboardPropertyInput>,
    #[serde(default)]
    pub vehicles: Vec<OnboardVehicleInput>,
    #[serde(default)]
    pub loyalty_programs: Vec<OnboardLoyaltyInput>,
    #[serde(default)]
    pub accounts: Vec<OnboardAccountInput>,
    #[serde(default = "default_true")]
    pub create_initial_snapshot: bool,
}

/// Output of [`Book::onboard_household`](crate::Book::onboard_household).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OnboardHouseholdResult {
    pub people: Vec<PersonRecord>,
    pub properties: Vec<PropertyRow>,
    pub vehicles: Vec<VehicleRow>,
    pub loyalty_programs: Vec<LoyaltyProgramRow>,
    pub accounts: Vec<AccountRow>,
    pub snapshot: Option<SnapshotDetail>,
}

/// One budget line whose amount/cadence differs from its linked source record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BudgetSourceDrift {
    pub budget_line_id: i64,
    pub name: String,
    pub link_kind: Option<String>,
    pub source_label: Option<String>,
    pub budget_monthly_minor: i64,
    pub source_monthly_minor: Option<i64>,
    pub diff_minor: Option<i64>,
}

/// Active foreign currency missing an FX quote to the book's reporting currency.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MissingFxQuote {
    pub currency_code: String,
    pub reporting_currency: String,
    pub account_ids: Vec<i64>,
    pub account_names: Vec<String>,
}

/// Upcoming or overdue expiring document, warranty, promo, rate lock, or policy renewal within 60 days.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExpiringItem {
    pub kind: String,
    pub source_table: String,
    pub source_id: i64,
    pub title: String,
    pub expires_on: Date,
    pub days_remaining: i64,
    pub overdue: bool,
}

/// Comprehensive monthly reconciliation report returned by
/// [`Book::monthly_reconciliation_report`](crate::Book::monthly_reconciliation_report).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MonthlyReconciliationReport {
    pub year: i32,
    pub month: u8,
    pub as_of: Date,
    pub reporting_currency: String,
    pub budget_drifts: Vec<BudgetSourceDrift>,
    pub stale_accounts: Vec<StaleAccountSummary>,
    pub missing_fx_quotes: Vec<MissingFxQuote>,
    pub expiring_items_60d: Vec<ExpiringItem>,
    pub issue_count: usize,
    pub healthy: bool,
}

#[cfg(feature = "engine")]
mod engine_composite {
    use std::collections::{BTreeMap, HashMap, HashSet};

    use serde_json::{Map, Value};

    use crate::book::{
        apply_balance_edit_in_txn_with_hints, load_settings_in_txn, map_kit_err, save_person_order,
        save_sidebar_layout, Book,
    };
    use crate::money::{
        is_valid_currency_code, iso4217_currency_scale, round_half_away, MAX_CURRENCY_SCALE,
    };
    use crate::row_util::{
        clean_opt, load_owner_entries, row_i64, row_parse_date as parse_row_date, row_req_i64,
        row_req_str, row_str, row_str_or_empty, validate_opt_cadence, validate_opt_nonneg,
        RecordedAtSeq,
    };
    use crate::schema::{
        ACCOUNT_KINDS, LOYALTY_PROGRAM_KINDS, PERSON_KINDS, PROPERTY_KINDS, TAX_ID_KINDS,
    };
    use crate::signup_bonuses::{
        collect_active_signup_bonus_deadlines_in_txn, open_account_meta_in_txn,
    };
    use crate::snapshot::{
        find_prior_snapshot_summary_in_txn, is_debt_kind, load_observations,
        replace_snapshot_in_txn, replace_snapshot_in_txn_with_balances, Bucket, ObservationCache,
        ObservationRecord, PriorSnapshotSummary,
    };
    use crate::staleness::Staleness;
    use crate::time::Date;
    use crate::{
        AccountRow, BalanceEdit, BookError, ConstraintKind, LoyaltyProgramRow, PersonRecord,
        PropertyRow, SaveBalance, SaveOutcome, Uuid, VehicleRow,
    };

    use super::{
        BatchBalanceItem, BatchBalanceItemOutcome, BatchBalanceResult, BudgetSourceDrift,
        ContributionRoomBrief, ExpiringItem, HouseholdBriefing, MissingFxQuote,
        MonthlyReconciliationReport, OnboardHouseholdRequest, OnboardHouseholdResult,
        StaleAccountSummary,
    };

    fn stale_summary(row: &AccountRow) -> StaleAccountSummary {
        StaleAccountSummary {
            account_id: row.id,
            name: row.name.clone(),
            kind: row.kind.clone(),
            currency: row.currency.clone(),
            staleness: row.staleness,
            last_checked: row.last_checked,
            balance_minor: row.balance_minor,
            version: row.version,
        }
    }

    fn default_bucket_for_kind(kind: &str) -> Bucket {
        match kind {
            "checking" | "savings" | "cash" | "gift_card" | "debit_card" => Bucket::Cash,
            "credit_card" | "loan" => Bucket::Liability,
            "retirement" | "education" => Bucket::Retirement,
            _ => Bucket::Invested,
        }
    }

    fn resolve_owner_ids(
        indices: &[usize],
        explicit_ids: &[i64],
        created_people_ids: &[i64],
    ) -> Result<Vec<i64>, BookError> {
        let mut out = Vec::with_capacity(indices.len() + explicit_ids.len());
        for &idx in indices {
            let pid = *created_people_ids
                .get(idx)
                .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
            if !out.contains(&pid) {
                out.push(pid);
            }
        }
        for &pid in explicit_ids {
            if !out.contains(&pid) {
                out.push(pid);
            }
        }
        if out.is_empty() {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        Ok(out)
    }

    impl Book {
        /// Builds a one-call executive household briefing as of `as_of` (defaults to book civil
        /// today): settings, live net worth + delta vs prior snapshot, stale accounts queue,
        /// overdue and 14-day upcoming agenda items, current-month budget summary, and
        /// contribution room alerts (>= 80%).
        pub fn household_briefing(
            &self,
            as_of: Option<Date>,
        ) -> Result<HouseholdBriefing, BookError> {
            let eval_date = match as_of {
                Some(d) => d,
                None => self.today()?,
            };
            let settings = self.settings()?;
            let live_net_worth =
                self.live_net_worth_as_of(eval_date, None, settings.include_entities)?;

            // Latest prior snapshot with the same include_entities scope, header plus its buckets only.
            let prior: Option<PriorSnapshotSummary> = {
                let db = self.db_ref()?;
                let tx = db.begin().map_err(map_kit_err)?;
                find_prior_snapshot_summary_in_txn(&tx, eval_date, live_net_worth.include_entities)?
            };
            let prior_snapshot_as_of = prior.as_ref().map(|summary| summary.as_of);
            let prior_snapshot_total_minor = prior.as_ref().map(|summary| summary.total_minor);
            let net_worth_delta_minor = prior_snapshot_total_minor
                .and_then(|prior_total| live_net_worth.total_minor.checked_sub(prior_total));
            let net_worth_delta_bps = match (net_worth_delta_minor, prior_snapshot_total_minor) {
                (Some(delta), Some(prior_total)) if prior_total != 0 => {
                    let denom = i128::from(prior_total).abs();
                    let num = i128::from(delta) * 10_000;
                    round_half_away(num, denom).ok()
                }
                _ => None,
            };

            let mut review_rows = self.needs_review(eval_date)?;
            let needs_review_count = review_rows.len();
            review_rows.sort_by(|a, b| {
                let rank_a = match a.staleness {
                    Staleness::Unknown => 0u8,
                    Staleness::Stale => 1,
                    Staleness::Aging => 2,
                    Staleness::Fresh => 3,
                };
                let rank_b = match b.staleness {
                    Staleness::Unknown => 0u8,
                    Staleness::Stale => 1,
                    Staleness::Aging => 2,
                    Staleness::Fresh => 3,
                };
                rank_a
                    .cmp(&rank_b)
                    .then_with(|| a.last_checked.cmp(&b.last_checked))
                    .then_with(|| a.name.cmp(&b.name))
                    .then_with(|| a.id.cmp(&b.id))
            });
            let top_stale_accounts = review_rows.iter().take(10).map(stale_summary).collect();

            let agenda_items = self.agenda(eval_date)?;
            let mut overdue_agenda_items = Vec::new();
            let mut upcoming_agenda_items = Vec::new();
            for item in agenda_items {
                if item.overdue {
                    overdue_agenda_items.push(item);
                } else if item
                    .days_remaining
                    .is_some_and(|days| (0..=14).contains(&days))
                {
                    upcoming_agenda_items.push(item);
                }
            }

            let budget = self.budget_view(eval_date.year(), eval_date.month())?;
            let contrib = self.contributions_overview(eval_date.year())?;
            let mut contribution_rooms_summary = Vec::with_capacity(contrib.rooms.len());
            let mut contribution_alerts_80pct = Vec::new();
            for r in contrib.rooms {
                let at_80 = r.over_limit || r.percent_used_bps.is_some_and(|bps| bps >= 8000);
                let brief = ContributionRoomBrief {
                    person_id: r.person_id,
                    person_name: r.person_name,
                    subtype_id: r.subtype_id,
                    subtype_label: r.subtype_label,
                    tax_year: r.tax_year,
                    limit_amount: r.limit_amount,
                    employee_used_minor: r.employee_used_minor,
                    remaining_room_minor: r.remaining_room_minor,
                    percent_used_bps: r.percent_used_bps,
                    at_80_percent: at_80,
                    at_90_percent: r.at_90_percent,
                    at_100_percent: r.at_100_percent,
                    over_limit: r.over_limit,
                };
                if at_80 {
                    contribution_alerts_80pct.push(brief.clone());
                }
                contribution_rooms_summary.push(brief);
            }

            let active_signup_bonuses =
                self.list_signup_bonuses_as_of(eval_date, None, Some("active"))?;

            Ok(HouseholdBriefing {
                as_of: eval_date,
                reporting_currency: settings.reporting_currency,
                reporting_scale: settings.reporting_scale,
                time_zone: settings.time_zone,
                include_entities: settings.include_entities,
                live_net_worth,
                prior_snapshot_as_of,
                prior_snapshot_total_minor,
                net_worth_delta_minor,
                net_worth_delta_bps,
                needs_review_count,
                top_stale_accounts,
                overdue_agenda_items,
                upcoming_agenda_items,
                budget_year: budget.year,
                budget_month: budget.month,
                budget_income_monthly_minor: budget.income_monthly_minor,
                budget_bills_monthly_minor: budget.bills_monthly_minor,
                budget_spending_monthly_minor: budget.spending_monthly_minor,
                budget_surplus_monthly_minor: budget.after_bills_monthly_minor,
                contribution_tax_year: contrib.tax_year,
                contribution_rooms_summary,
                contribution_alerts_80pct,
                active_signup_bonuses,
            })
        }

        /// Atomically updates N account balances and/or confirms M accounts unchanged in ONE Kit
        /// transaction, recomputing today's household snapshot at most ONCE at the end.
        ///
        /// If any item fails validation, references a missing account, or fails its
        /// `expected_version` check, the entire batch rolls back cleanly with zero partial writes.
        pub fn batch_update_balances(
            &mut self,
            items: Vec<BatchBalanceItem>,
        ) -> Result<BatchBalanceResult, BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let today = self.today()?;

            if items.is_empty() {
                return Ok(BatchBalanceResult {
                    items: Vec::new(),
                    applied_count: 0,
                    confirmed_count: 0,
                    replayed_count: 0,
                    snapshot: None,
                });
            }

            let mut tx = db.begin().map_err(map_kit_err)?;
            let settings = load_settings_in_txn(&tx)?;

            let mut outcomes = Vec::with_capacity(items.len());
            let mut applied_count = 0usize;
            let mut confirmed_count = 0usize;
            let mut replayed_count = 0usize;
            let mut needs_snapshot_refresh = false;
            // Loaded on the first observation write and updated as staged edits commit in this txn.
            let mut obs_view: Option<ObservationCache> = None;

            for item in items {
                let key_str = item.idempotency_key.map(|k| k.to_string());
                if let Some(ref ks) = key_str {
                    if let Some(existing) = tx
                        .get_by_pk("idempotency_key", &Value::from(ks.as_str()))
                        .map_err(map_kit_err)?
                    {
                        let raw = row_req_str(&existing, "idempotency_key", "result_json")?;
                        let stored: SaveOutcome = serde_json::from_str(raw)
                            .map_err(|e| BookError::Other(e.to_string()))?;
                        let replayed = match stored {
                            SaveOutcome::Applied(obs) | SaveOutcome::Replay(obs) => {
                                SaveOutcome::Replay(obs)
                            }
                            other => other,
                        };
                        replayed_count += 1;
                        outcomes.push(BatchBalanceItemOutcome {
                            account_id: item.account_id,
                            outcome: replayed,
                        });
                        continue;
                    }
                }

                let acc_row = tx
                    .get_by_pk("account", &Value::from(item.account_id))
                    .map_err(map_kit_err)?
                    .ok_or_else(|| {
                        BookError::Other(format!("account {} not found", item.account_id))
                    })?;
                let current_version = row_req_i64(&acc_row, "account", "version")?;
                let expected_version = item.expected_version.unwrap_or(current_version);
                if expected_version != current_version {
                    drop(tx);
                    return Err(BookError::Conflict);
                }

                let writes_observation = matches!(
                    &item.edit,
                    BalanceEdit::Set { .. } | BalanceEdit::Correct { .. }
                );
                if writes_observation && obs_view.is_none() {
                    obs_view =
                        Some(ObservationCache::from_observations(load_observations(&tx)?));
                }
                let cmd = SaveBalance {
                    account_id: item.account_id,
                    expected_version,
                    idempotency_key: item.idempotency_key.unwrap_or_else(Uuid::new_v4),
                    edit: item.edit,
                };
                let applied = apply_balance_edit_in_txn_with_hints(
                    &mut tx,
                    &cmd,
                    today,
                    obs_view.as_ref(),
                    None,
                )?;
                if matches!(applied.outcome, SaveOutcome::Conflict { .. }) {
                    drop(tx);
                    return Err(BookError::Conflict);
                }
                if let SaveOutcome::Applied(ref obs) = applied.outcome {
                    if let Some(cache) = obs_view.as_mut() {
                        cache.record_committed(ObservationRecord {
                            id: obs.id,
                            account_id: obs.account_id,
                            amount: obs.amount,
                            as_of: obs.as_of,
                            recorded_at: obs.recorded_at,
                        });
                    }
                }
                if let Some(ref ks) = key_str {
                    let result_json = serde_json::to_string(&applied.outcome)
                        .map_err(|e| BookError::Other(e.to_string()))?;
                    let mut idem_row = Map::new();
                    idem_row.insert("key".to_string(), Value::from(ks.as_str()));
                    idem_row.insert("result_json".to_string(), Value::from(result_json));
                    tx.insert("idempotency_key", idem_row)
                        .map_err(map_kit_err)?;
                }

                match &applied.outcome {
                    SaveOutcome::Applied(_) => applied_count += 1,
                    SaveOutcome::Confirmed => confirmed_count += 1,
                    SaveOutcome::Replay(_) => replayed_count += 1,
                    SaveOutcome::Conflict { .. } => {
                        drop(tx);
                        return Err(BookError::Conflict);
                    }
                }
                if applied.should_replace_today_snapshot {
                    needs_snapshot_refresh = true;
                }
                outcomes.push(BatchBalanceItemOutcome {
                    account_id: item.account_id,
                    outcome: applied.outcome,
                });
            }

            if needs_snapshot_refresh && obs_view.is_none() {
                obs_view = Some(ObservationCache::from_observations(load_observations(&tx)?));
            }
            let precomputed = if needs_snapshot_refresh {
                Some(
                    obs_view
                        .as_ref()
                        .ok_or_else(|| {
                            BookError::Other(
                                "balance observation view missing before snapshot refresh"
                                    .to_string(),
                            )
                        })?
                        .balances_as_of(today),
                )
            } else {
                None
            };
            let snapshot = if let Some(ref map) = precomputed {
                let scales = self.cached_currency_scales_in_txn(&tx)?;
                replace_snapshot_in_txn_with_balances(
                    &mut tx,
                    Some(db),
                    today,
                    settings.include_entities,
                    false,
                    today,
                    today,
                    Some(map),
                    Some(scales.as_ref()),
                )?
            } else {
                None
            };

            tx.commit().map_err(map_kit_err)?;
            self.invalidate_obs_cache();

            Ok(BatchBalanceResult {
                items: outcomes,
                applied_count,
                confirmed_count,
                replayed_count,
                snapshot,
            })
        }

        /// Executes full Setup Wizard household onboarding in ONE atomic Kit transaction:
        /// registers optional currencies, updates optional book settings, creates people,
        /// properties + initial valuations, vehicles + initial valuations/odometers, loyalty
        /// programs + initial balances, accounts + initial balances, and an optional initial
        /// net-worth snapshot.
        pub fn onboard_household(
            &mut self,
            req: OnboardHouseholdRequest,
        ) -> Result<OnboardHouseholdResult, BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let mut today = self.today()?;
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            // 1. Register optional additional currencies.
            for cur in req.currencies {
                let normalized = cur.code.trim().to_uppercase();
                if !is_valid_currency_code(&normalized) || cur.scale > MAX_CURRENCY_SCALE {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                if let Some(existing) = tx
                    .get_by_pk("currency", &Value::from(normalized.as_str()))
                    .map_err(map_kit_err)?
                {
                    let existing_scale = row_i64(&existing, "scale")
                        .and_then(|s| u32::try_from(s).ok())
                        .ok_or_else(|| BookError::Other("currency.scale invalid".to_string()))?;
                    if existing_scale != cur.scale {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                } else {
                    if iso4217_currency_scale(&normalized)
                        .is_some_and(|canonical| cur.scale != canonical)
                    {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                    let mut row = Map::new();
                    row.insert("code".to_string(), Value::from(normalized.as_str()));
                    row.insert("scale".to_string(), Value::from(i64::from(cur.scale)));
                    tx.insert("currency", row).map_err(map_kit_err)?;
                }
            }

            // 2. Apply optional book settings.
            let mut new_tz: Option<String> = None;
            if let Some(sreq) = req.settings {
                let current = load_settings_in_txn(&tx)?;
                let reporting_currency = match sreq.reporting_currency {
                    Some(code) => {
                        let norm = code.trim().to_uppercase();
                        if norm.is_empty()
                            || tx
                                .get_by_pk("currency", &Value::from(norm.as_str()))
                                .map_err(map_kit_err)?
                                .is_none()
                        {
                            return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                        }
                        norm
                    }
                    None => current.reporting_currency,
                };
                let time_zone = match sreq.time_zone {
                    Some(tz) => {
                        let trimmed = tz.trim().to_string();
                        if trimmed.is_empty() || trimmed.parse::<chrono_tz::Tz>().is_err() {
                            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                        }
                        trimmed
                    }
                    None => current.time_zone,
                };
                let fresh_days = sreq.fresh_days.unwrap_or(current.fresh_days);
                let aging_days = sreq.aging_days.unwrap_or(current.aging_days);
                let idle_minutes = sreq.idle_minutes.unwrap_or(current.idle_minutes);
                let include_entities = sreq.include_entities.unwrap_or(current.include_entities);
                // `idle_minutes == 0` disables idle auto-lock ("never"); otherwise 1..=1440 minutes.
                if fresh_days < 1
                    || aging_days <= fresh_days
                    || !(0..=1440).contains(&idle_minutes)
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                let mut patch = Map::new();
                patch.insert(
                    "reporting_currency".to_string(),
                    Value::from(reporting_currency.as_str()),
                );
                patch.insert("time_zone".to_string(), Value::from(time_zone.as_str()));
                patch.insert("fresh_days".to_string(), Value::from(fresh_days));
                patch.insert("aging_days".to_string(), Value::from(aging_days));
                patch.insert("idle_minutes".to_string(), Value::from(idle_minutes));
                patch.insert("include_entities".to_string(), Value::from(include_entities));
                tx.update("book_settings", &Value::from(1), patch)
                    .map_err(map_kit_err)?;
                if let Some(order) = sreq.person_order {
                    save_person_order(&mut tx, &order)?;
                }
                if let Some(entries) = sreq.sidebar_layout {
                    save_sidebar_layout(&mut tx, &entries)?;
                }
                if self.today_override.is_none() {
                    today = crate::time::today_in_time_zone(&time_zone)?;
                }
                new_tz = Some(time_zone);
            }

            // 3. Create people.
            let mut created_people_ids = Vec::with_capacity(req.people.len());
            let mut created_people = Vec::with_capacity(req.people.len());
            for p in req.people {
                let legal_name = p.legal_name.trim().to_string();
                let preferred_name = p.preferred_name.trim().to_string();
                if legal_name.is_empty()
                    || preferred_name.is_empty()
                    || !PERSON_KINDS.contains(&p.kind.as_str())
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                let color = clean_opt(p.color);
                let relationship = clean_opt(p.relationship);
                let tax_id_kind = clean_opt(p.tax_id_kind);
                if let Some(ref tik) = tax_id_kind {
                    if !TAX_ID_KINDS.contains(&tik.as_str()) {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                }
                let mut row = Map::new();
                row.insert("legal_name".to_string(), Value::from(legal_name.as_str()));
                row.insert(
                    "preferred_name".to_string(),
                    Value::from(preferred_name.as_str()),
                );
                row.insert("kind".to_string(), Value::from(p.kind.as_str()));
                row.insert(
                    "color".to_string(),
                    color.as_deref().map_or(Value::Null, Value::from),
                );
                row.insert(
                    "relationship".to_string(),
                    relationship.as_deref().map_or(Value::Null, Value::from),
                );
                row.insert(
                    "dob".to_string(),
                    p.dob.map_or(Value::Null, |d| Value::from(d.to_string())),
                );
                row.insert(
                    "phone".to_string(),
                    clean_opt(p.phone).map_or(Value::Null, Value::from),
                );
                row.insert(
                    "email".to_string(),
                    clean_opt(p.email).map_or(Value::Null, Value::from),
                );
                row.insert(
                    "address".to_string(),
                    clean_opt(p.address).map_or(Value::Null, Value::from),
                );
                row.insert(
                    "tax_id".to_string(),
                    clean_opt(p.tax_id).map_or(Value::Null, Value::from),
                );
                row.insert(
                    "tax_id_kind".to_string(),
                    tax_id_kind.as_deref().map_or(Value::Null, Value::from),
                );
                row.insert("archived".to_string(), Value::from(false));

                let inserted = tx.insert("person", row).map_err(map_kit_err)?;
                let id = row_req_i64(&inserted, "person", "id")?;
                if p.kind != "entity" {
                    let _ = crate::contributions::seed_starter_limits_for_person_in_txn(
                        &mut tx,
                        id,
                        today.year(),
                    )?;
                }
                created_people_ids.push(id);
                created_people.push(PersonRecord {
                    id,
                    legal_name,
                    preferred_name,
                    kind: p.kind,
                    color,
                    relationship,
                    archived: false,
                });
            }

            // One recorded_at seed per touched observation table, then +1 per inserted row.
            let mut property_value_ts = RecordedAtSeq::new("property_value_observation");
            let mut vehicle_value_ts = RecordedAtSeq::new("vehicle_value_observation");
            let mut vehicle_odometer_ts = RecordedAtSeq::new("vehicle_odometer");
            let mut loyalty_ts = RecordedAtSeq::new("loyalty_observation");
            let mut balance_cache: Option<ObservationCache> = None;
            let mut balance_ts: Option<RecordedAtSeq> = None;

            // 4. Create properties + optional initial valuations.
            let mut created_property_ids = Vec::with_capacity(req.properties.len());
            for prop in req.properties {
                let nickname = prop.nickname.trim().to_string();
                if nickname.is_empty() || !PROPERTY_KINDS.contains(&prop.kind.as_str()) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                validate_opt_nonneg(prop.hoa_amount)?;
                validate_opt_nonneg(prop.property_tax_amount)?;
                validate_opt_nonneg(prop.initial_value_minor)?;
                let hoa_cadence = validate_opt_cadence(prop.hoa_cadence.as_deref())?;
                let tax_cadence = validate_opt_cadence(prop.property_tax_cadence.as_deref())?;

                let owner_ids = resolve_owner_ids(
                    &prop.owner_indices,
                    &prop.owner_person_ids,
                    &created_people_ids,
                )?;
                let mut any_entity_owner = false;
                for &pid in &owner_ids {
                    let p_row = tx
                        .get_by_pk("person", &Value::from(pid))
                        .map_err(map_kit_err)?
                        .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                    if row_str(&p_row, "kind") == Some("entity") {
                        any_entity_owner = true;
                    }
                }
                let bucket = prop.bucket.unwrap_or(Bucket::RealEstate);
                let mut row = Map::new();
                row.insert("nickname".to_string(), Value::from(nickname.as_str()));
                row.insert("kind".to_string(), Value::from(prop.kind.as_str()));
                row.insert(
                    "street".to_string(),
                    clean_opt(prop.street).map_or(Value::Null, Value::from),
                );
                row.insert(
                    "locality".to_string(),
                    clean_opt(prop.locality).map_or(Value::Null, Value::from),
                );
                row.insert(
                    "region".to_string(),
                    clean_opt(prop.region).map_or(Value::Null, Value::from),
                );
                row.insert(
                    "postal_code".to_string(),
                    clean_opt(prop.postal_code).map_or(Value::Null, Value::from),
                );
                row.insert(
                    "country".to_string(),
                    clean_opt(prop.country).map_or(Value::Null, Value::from),
                );
                row.insert(
                    "acquired_on".to_string(),
                    prop.acquired_on
                        .map_or(Value::Null, |d| Value::from(d.to_string())),
                );
                row.insert("closed_on".to_string(), Value::Null);
                row.insert(
                    "value_basis".to_string(),
                    clean_opt(prop.value_basis).map_or(Value::Null, Value::from),
                );
                row.insert(
                    "hoa_amount".to_string(),
                    prop.hoa_amount.map_or(Value::Null, Value::from),
                );
                row.insert(
                    "hoa_cadence".to_string(),
                    hoa_cadence.as_deref().map_or(Value::Null, Value::from),
                );
                row.insert(
                    "property_tax_amount".to_string(),
                    prop.property_tax_amount.map_or(Value::Null, Value::from),
                );
                row.insert(
                    "property_tax_cadence".to_string(),
                    tax_cadence.as_deref().map_or(Value::Null, Value::from),
                );
                row.insert("linked_loan_id".to_string(), Value::Null);
                row.insert("linked_policy_id".to_string(), Value::Null);
                row.insert("bucket".to_string(), Value::from(bucket.as_str()));
                row.insert(
                    "counts_toward_net_worth".to_string(),
                    Value::from(prop.counts_toward_net_worth.unwrap_or(true)),
                );
                row.insert(
                    "business".to_string(),
                    Value::from(prop.business.unwrap_or(any_entity_owner)),
                );
                row.insert(
                    "notes".to_string(),
                    clean_opt(prop.notes).map_or(Value::Null, Value::from),
                );
                row.insert("version".to_string(), Value::from(1));

                let ins = tx.insert("property", row).map_err(map_kit_err)?;
                let prop_id = row_req_i64(&ins, "property", "id")?;
                for (pos, pid) in owner_ids.into_iter().enumerate() {
                    let mut o = Map::new();
                    o.insert("property_id".to_string(), Value::from(prop_id));
                    o.insert("person_id".to_string(), Value::from(pid));
                    o.insert("position".to_string(), Value::from(pos as i64));
                    o.insert("share_weight".to_string(), Value::from(1));
                    tx.insert("property_owner", o).map_err(map_kit_err)?;
                }
                if let Some(val_minor) = prop.initial_value_minor {
                    let rec_at = property_value_ts.next(&tx)?;
                    let mut obs = Map::new();
                    obs.insert("property_id".to_string(), Value::from(prop_id));
                    obs.insert("amount".to_string(), Value::from(val_minor));
                    obs.insert(
                        "as_of".to_string(),
                        Value::from(prop.value_as_of.unwrap_or(today).to_string()),
                    );
                    obs.insert("recorded_at".to_string(), Value::from(rec_at));
                    obs.insert("source".to_string(), Value::from("manual"));
                    tx.insert("property_value_observation", obs)
                        .map_err(map_kit_err)?;
                }
                created_property_ids.push(prop_id);
            }

            // 5. Create vehicles + optional initial valuations & odometers.
            let mut created_vehicle_ids = Vec::with_capacity(req.vehicles.len());
            for veh in req.vehicles {
                let nickname = veh.nickname.trim().to_string();
                if nickname.is_empty() {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                validate_opt_nonneg(veh.initial_value_minor)?;
                validate_opt_nonneg(veh.initial_odometer_miles)?;
                if let Some(yr) = veh.year {
                    if !(1886..=2200).contains(&yr) {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                }
                let owner_id = match (veh.owner_index, veh.owner_person_id) {
                    (Some(idx), _) => *created_people_ids
                        .get(idx)
                        .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?,
                    (None, Some(pid)) => pid,
                    (None, None) => {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation))
                    }
                };
                let p_row = tx
                    .get_by_pk("person", &Value::from(owner_id))
                    .map_err(map_kit_err)?
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                let is_entity = row_str(&p_row, "kind") == Some("entity");
                let bucket = veh.bucket.unwrap_or(Bucket::OtherAsset);
                let mut row = Map::new();
                row.insert("nickname".to_string(), Value::from(nickname.as_str()));
                row.insert("year".to_string(), veh.year.map_or(Value::Null, Value::from));
                row.insert(
                    "make".to_string(),
                    clean_opt(veh.make).map_or(Value::Null, Value::from),
                );
                row.insert(
                    "model".to_string(),
                    clean_opt(veh.model).map_or(Value::Null, Value::from),
                );
                row.insert("vin".to_string(), Value::Null);
                row.insert("vin_last".to_string(), Value::Null);
                row.insert(
                    "plate".to_string(),
                    clean_opt(veh.plate).map_or(Value::Null, Value::from),
                );
                row.insert(
                    "plate_region".to_string(),
                    clean_opt(veh.plate_region).map_or(Value::Null, Value::from),
                );
                row.insert("owner_person_id".to_string(), Value::from(owner_id));
                row.insert("bucket".to_string(), Value::from(bucket.as_str()));
                row.insert(
                    "counts_toward_net_worth".to_string(),
                    Value::from(veh.counts_toward_net_worth.unwrap_or(false)),
                );
                row.insert(
                    "business".to_string(),
                    Value::from(veh.business.unwrap_or(is_entity)),
                );
                row.insert(
                    "notes".to_string(),
                    clean_opt(veh.notes).map_or(Value::Null, Value::from),
                );
                row.insert("version".to_string(), Value::from(1));

                let ins = tx.insert("vehicle", row).map_err(map_kit_err)?;
                let veh_id = row_req_i64(&ins, "vehicle", "id")?;
                if let Some(val_minor) = veh.initial_value_minor {
                    let rec_at = vehicle_value_ts.next(&tx)?;
                    let mut obs = Map::new();
                    obs.insert("vehicle_id".to_string(), Value::from(veh_id));
                    obs.insert("amount".to_string(), Value::from(val_minor));
                    obs.insert(
                        "as_of".to_string(),
                        Value::from(veh.value_as_of.unwrap_or(today).to_string()),
                    );
                    obs.insert("recorded_at".to_string(), Value::from(rec_at));
                    obs.insert("source".to_string(), Value::from("manual"));
                    tx.insert("vehicle_value_observation", obs)
                        .map_err(map_kit_err)?;
                }
                if let Some(miles) = veh.initial_odometer_miles {
                    let rec_at = vehicle_odometer_ts.next(&tx)?;
                    let mut odom = Map::new();
                    odom.insert("vehicle_id".to_string(), Value::from(veh_id));
                    odom.insert("miles".to_string(), Value::from(miles));
                    odom.insert(
                        "as_of".to_string(),
                        Value::from(veh.odometer_as_of.unwrap_or(today).to_string()),
                    );
                    odom.insert("recorded_at".to_string(), Value::from(rec_at));
                    tx.insert("vehicle_odometer", odom).map_err(map_kit_err)?;
                }
                created_vehicle_ids.push(veh_id);
            }

            // 6. Create loyalty programs + optional initial balances.
            let mut created_loyalty_ids = Vec::with_capacity(req.loyalty_programs.len());
            for lp in req.loyalty_programs {
                let name = lp.name.trim().to_string();
                let unit = lp.unit.trim().to_string();
                if name.is_empty()
                    || unit.is_empty()
                    || !LOYALTY_PROGRAM_KINDS.contains(&lp.kind.as_str())
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                validate_opt_nonneg(lp.next_expiration_amount)?;
                validate_opt_nonneg(lp.initial_balance)?;
                let owner_ids = resolve_owner_ids(
                    &lp.owner_indices,
                    &lp.owner_person_ids,
                    &created_people_ids,
                )?;
                for &pid in &owner_ids {
                    if tx
                        .get_by_pk("person", &Value::from(pid))
                        .map_err(map_kit_err)?
                        .is_none()
                    {
                        return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                    }
                }
                let bal_as_of = lp.balance_as_of.unwrap_or(today);
                let mut rec = Map::new();
                rec.insert("name".to_string(), Value::from(name.as_str()));
                rec.insert("kind".to_string(), Value::from(lp.kind.as_str()));
                rec.insert("unit".to_string(), Value::from(unit.as_str()));
                rec.insert(
                    "expiration_policy".to_string(),
                    clean_opt(lp.expiration_policy).map_or(Value::Null, Value::from),
                );
                rec.insert(
                    "next_expiration_on".to_string(),
                    lp.next_expiration_on
                        .map_or(Value::Null, |d| Value::from(d.to_string())),
                );
                rec.insert(
                    "next_expiration_amount".to_string(),
                    lp.next_expiration_amount.map_or(Value::Null, Value::from),
                );
                rec.insert("login_id".to_string(), Value::Null);
                rec.insert(
                    "last_checked".to_string(),
                    if lp.initial_balance.is_some() && bal_as_of == today {
                        Value::from(today.to_string())
                    } else {
                        Value::Null
                    },
                );
                rec.insert(
                    "notes".to_string(),
                    clean_opt(lp.notes).map_or(Value::Null, Value::from),
                );
                rec.insert("version".to_string(), Value::from(1));
                let ins = tx.insert("loyalty_program", rec).map_err(map_kit_err)?;
                let prog_id = row_req_i64(&ins, "loyalty_program", "id")?;
                for (pos, pid) in owner_ids.into_iter().enumerate() {
                    let mut o = Map::new();
                    o.insert("program_id".to_string(), Value::from(prog_id));
                    o.insert("person_id".to_string(), Value::from(pid));
                    o.insert("position".to_string(), Value::from(pos as i64));
                    tx.insert("loyalty_program_owner", o).map_err(map_kit_err)?;
                }
                if let Some(bal) = lp.initial_balance {
                    let rec_at = loyalty_ts.next(&tx)?;
                    let mut obs = Map::new();
                    obs.insert("program_id".to_string(), Value::from(prog_id));
                    obs.insert("balance".to_string(), Value::from(bal));
                    obs.insert("as_of".to_string(), Value::from(bal_as_of.to_string()));
                    obs.insert("recorded_at".to_string(), Value::from(rec_at));
                    obs.insert("source".to_string(), Value::from("manual"));
                    tx.insert("loyalty_observation", obs).map_err(map_kit_err)?;
                }
                created_loyalty_ids.push(prog_id);
            }

            // 7. Create accounts + optional initial balances.
            let mut created_account_ids = Vec::with_capacity(req.accounts.len());
            for acc in req.accounts {
                let name = acc.name.trim().to_string();
                if name.is_empty() || !ACCOUNT_KINDS.contains(&acc.kind.as_str()) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                if let Some(d) = acc.due_day {
                    if !(1..=31).contains(&d) {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                }
                if let Some(d) = acc.statement_close_day {
                    if !(1..=31).contains(&d) {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                }
                validate_opt_nonneg(acc.credit_limit)?;
                validate_opt_nonneg(acc.annual_fee)?;
                let currency = acc.currency.trim().to_uppercase();
                if currency.is_empty()
                    || tx
                        .get_by_pk("currency", &Value::from(currency.as_str()))
                        .map_err(map_kit_err)?
                        .is_none()
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }

                // Resolve owners from `owner_indices` + `owners` preserving weights.
                let mut resolved_owners: Vec<(i64, i64)> = Vec::new();
                let mut seen_owners: HashSet<i64> = HashSet::new();
                for idx in acc.owner_indices {
                    let pid = *created_people_ids
                        .get(idx)
                        .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
                    if seen_owners.insert(pid) {
                        resolved_owners.push((pid, 1));
                    }
                }
                for owner in acc.owners {
                    if owner.share_weight <= 0 {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                    if seen_owners.insert(owner.person_id) {
                        resolved_owners.push((owner.person_id, owner.share_weight));
                    }
                }
                if resolved_owners.is_empty() {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }

                let mut any_entity_owner = false;
                for &(pid, _) in &resolved_owners {
                    let p_row = tx
                        .get_by_pk("person", &Value::from(pid))
                        .map_err(map_kit_err)?
                        .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                    if row_str(&p_row, "kind") == Some("entity") {
                        any_entity_owner = true;
                    }
                }

                let business = acc.business.unwrap_or(any_entity_owner);
                let bucket = if is_debt_kind(&acc.kind) {
                    Bucket::Liability
                } else {
                    acc.bucket
                        .unwrap_or_else(|| default_bucket_for_kind(&acc.kind))
                };
                let counts_toward_net_worth = if is_debt_kind(&acc.kind) {
                    true
                } else {
                    acc.counts_toward_net_worth.unwrap_or(true)
                };

                let login_url = clean_opt(acc.login_url);
                let login_username = clean_opt(acc.login_username);
                let (institution_id, login_id) =
                    if login_url.is_some() || login_username.is_some() {
                        let mut inst_row = Map::new();
                        inst_row.insert("name".to_string(), Value::from(name.as_str()));
                        let inst = tx.insert("institution", inst_row).map_err(map_kit_err)?;
                        let inst_id = row_req_i64(&inst, "institution", "id")?;

                        let mut login_row = Map::new();
                        login_row.insert("institution_id".to_string(), Value::from(inst_id));
                        login_row
                            .insert("person_id".to_string(), Value::from(resolved_owners[0].0));
                        login_row.insert(
                            "username".to_string(),
                            Value::from(login_username.as_deref().unwrap_or_default()),
                        );
                        login_row.insert("password".to_string(), Value::Null);
                        login_row.insert(
                            "url".to_string(),
                            login_url.as_deref().map_or(Value::Null, Value::from),
                        );
                        login_row.insert("last4".to_string(), Value::Null);
                        let login = tx.insert("login", login_row).map_err(map_kit_err)?;
                        let lid = row_req_i64(&login, "login", "id")?;
                        (Some(inst_id), Some(lid))
                    } else {
                        (None, None)
                    };

                let bal_as_of = acc.balance_as_of.unwrap_or(today);
                let last_checked = if acc.initial_balance_minor.is_some() && bal_as_of == today {
                    Some(today)
                } else {
                    None
                };

                let mut acc_row = Map::new();
                acc_row.insert("name".to_string(), Value::from(name.as_str()));
                acc_row.insert("kind".to_string(), Value::from(acc.kind.as_str()));
                acc_row.insert(
                    "subtype".to_string(),
                    clean_opt(acc.subtype).map_or(Value::Null, Value::from),
                );
                acc_row.insert(
                    "institution_id".to_string(),
                    institution_id.map_or(Value::Null, Value::from),
                );
                acc_row.insert(
                    "login_id".to_string(),
                    login_id.map_or(Value::Null, Value::from),
                );
                acc_row.insert("currency".to_string(), Value::from(currency.as_str()));
                acc_row.insert(
                    "opened_on".to_string(),
                    Value::from(acc.opened_on.unwrap_or(today).to_string()),
                );
                acc_row.insert("closed_on".to_string(), Value::Null);
                acc_row.insert(
                    "last_checked".to_string(),
                    last_checked.map_or(Value::Null, |d| Value::from(d.to_string())),
                );
                acc_row.insert(
                    "counts_toward_net_worth".to_string(),
                    Value::from(counts_toward_net_worth),
                );
                acc_row.insert("bucket".to_string(), Value::from(bucket.as_str()));
                acc_row.insert("business".to_string(), Value::from(business));
                acc_row.insert(
                    "notes".to_string(),
                    acc.notes
                        .as_deref()
                        .filter(|s| !s.is_empty())
                        .map_or(Value::Null, Value::from),
                );
                acc_row.insert(
                    "secret_note".to_string(),
                    acc.secret_note
                        .as_deref()
                        .filter(|s| !s.is_empty())
                        .map_or(Value::Null, Value::from),
                );
                acc_row.insert("version".to_string(), Value::from(1));
                acc_row.insert(
                    "last4".to_string(),
                    clean_opt(acc.last4).map_or(Value::Null, Value::from),
                );
                acc_row.insert(
                    "due_day".to_string(),
                    acc.due_day.map_or(Value::Null, Value::from),
                );
                acc_row.insert(
                    "statement_close_day".to_string(),
                    acc.statement_close_day.map_or(Value::Null, Value::from),
                );
                acc_row.insert(
                    "credit_limit".to_string(),
                    acc.credit_limit.map_or(Value::Null, Value::from),
                );
                acc_row.insert("pending_amount".to_string(), Value::Null);
                acc_row.insert(
                    "annual_fee".to_string(),
                    acc.annual_fee.map_or(Value::Null, Value::from),
                );
                acc_row.insert("autopay_kind".to_string(), Value::Null);
                acc_row.insert("pay_from_account_id".to_string(), Value::Null);

                let inserted = tx.insert("account", acc_row).map_err(map_kit_err)?;
                let acc_id = row_req_i64(&inserted, "account", "id")?;

                for (pos, (pid, weight)) in resolved_owners.into_iter().enumerate() {
                    let mut owner_row = Map::new();
                    owner_row.insert("account_id".to_string(), Value::from(acc_id));
                    owner_row.insert("person_id".to_string(), Value::from(pid));
                    owner_row.insert("position".to_string(), Value::from(pos as i64));
                    owner_row.insert("share_weight".to_string(), Value::from(weight));
                    tx.insert("account_owner", owner_row).map_err(map_kit_err)?;
                }

                if let Some(bal) = acc.initial_balance_minor {
                    if balance_cache.is_none() {
                        let loaded =
                            ObservationCache::from_observations(load_observations(&tx)?);
                        balance_ts = Some(RecordedAtSeq::from_max_recorded_at(
                            "balance_observation",
                            loaded.max_recorded_at,
                        ));
                        balance_cache = Some(loaded);
                    }
                    let rec_at = {
                        let seq = balance_ts.as_mut().ok_or_else(|| {
                            BookError::Other(
                                "balance recorded_at cursor missing during onboarding".to_string(),
                            )
                        })?;
                        seq.next(&tx)?
                    };
                    let mut obs = Map::new();
                    obs.insert("account_id".to_string(), Value::from(acc_id));
                    obs.insert("amount".to_string(), Value::from(bal));
                    obs.insert("as_of".to_string(), Value::from(bal_as_of.to_string()));
                    obs.insert("recorded_at".to_string(), Value::from(rec_at));
                    obs.insert("source".to_string(), Value::from("manual"));
                    obs.insert("correction_of".to_string(), Value::Null);
                    let inserted_obs = tx.insert("balance_observation", obs).map_err(map_kit_err)?;
                    let obs_id = row_req_i64(&inserted_obs, "balance_observation", "id")?;
                    let cache = balance_cache.as_mut().ok_or_else(|| {
                        BookError::Other(
                            "balance observation view missing during onboarding".to_string(),
                        )
                    })?;
                    cache.record_committed(ObservationRecord {
                        id: obs_id,
                        account_id: acc_id,
                        amount: Some(bal),
                        as_of: bal_as_of,
                        recorded_at: rec_at,
                    });
                }

                created_account_ids.push(acc_id);
            }

            // 8. Optional initial household net-worth snapshot inside the same transaction.
            // Reuse the balance view seeded above so snapshot refresh does not scan again.
            let precomputed_balances = if req.create_initial_snapshot {
                balance_cache
                    .as_ref()
                    .map(|cache| cache.balances_as_of(today))
            } else {
                None
            };
            let snapshot = if req.create_initial_snapshot {
                let settings = load_settings_in_txn(&tx)?;
                if let Some(ref map) = precomputed_balances {
                    replace_snapshot_in_txn_with_balances(
                        &mut tx,
                        None,
                        today,
                        settings.include_entities,
                        false,
                        today,
                        today,
                        Some(map),
                        None,
                    )?
                } else {
                    replace_snapshot_in_txn(
                        &mut tx,
                        today,
                        settings.include_entities,
                        false,
                        today,
                        today,
                    )?
                }
            } else {
                None
            };

            tx.commit().map_err(map_kit_err)?;
            drop(_write_guard);
            if let Some(tz) = new_tz {
                self.set_cached_time_zone(tz);
            }
            self.invalidate_obs_cache();
            self.invalidate_currency_scales_cache();

            // Materialize rich domain rows for every created entity.
            let prop_set: HashSet<i64> = created_property_ids.into_iter().collect();
            let (all_props, _) = self.list_properties(None, true, Some(true))?;
            let properties: Vec<PropertyRow> = all_props
                .into_iter()
                .filter(|p| prop_set.contains(&p.id))
                .collect();

            let veh_set: HashSet<i64> = created_vehicle_ids.into_iter().collect();
            let vehicles: Vec<VehicleRow> = self
                .list_vehicles(None, Some(true))?
                .into_iter()
                .filter(|v| veh_set.contains(&v.id))
                .collect();

            let loy_set: HashSet<i64> = created_loyalty_ids.into_iter().collect();
            let loyalty_programs: Vec<LoyaltyProgramRow> = self
                .list_loyalty_programs()?
                .into_iter()
                .filter(|l| loy_set.contains(&l.id))
                .collect();

            let mut accounts = Vec::with_capacity(created_account_ids.len());
            for acc_id in created_account_ids {
                accounts.push(self.get_account_row(acc_id, today)?);
            }

            Ok(OnboardHouseholdResult {
                people: created_people,
                properties,
                vehicles,
                loyalty_programs,
                accounts,
                snapshot,
            })
        }

        /// Detects budget linked-source drifts, stale/unknown open accounts, missing FX quotes
        /// for active foreign currencies, and documents/warranties/promos/rate locks/policies
        /// expiring within 60 days.
        pub fn monthly_reconciliation_report(
            &self,
            year: i32,
            month: u32,
        ) -> Result<MonthlyReconciliationReport, BookError> {
            if !(1..=12).contains(&month) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let month_u8 = month as u8;
            if Date::month_bounds(year, month_u8).is_none() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let today = self.today()?;
            let settings = self.settings()?;

            // 1. Budget linked-source drifts.
            let budget = self.budget_view(year, month_u8)?;
            let mut budget_drifts = Vec::new();
            for line in budget.lines {
                if line.source_differs {
                    let diff_minor = line
                        .source_monthly_minor
                        .and_then(|src| line.monthly_share_minor.checked_sub(src));
                    budget_drifts.push(BudgetSourceDrift {
                        budget_line_id: line.id,
                        name: line.name,
                        link_kind: line.link_kind,
                        source_label: line.source_label,
                        budget_monthly_minor: line.monthly_share_minor,
                        source_monthly_minor: line.source_monthly_minor,
                        diff_minor,
                    });
                }
            }

            // 2. Stale / unknown account balances.
            let stale_accounts: Vec<StaleAccountSummary> = self
                .needs_review(today)?
                .iter()
                .map(stale_summary)
                .collect();

            // 3. Account-level missing_quote gaps from the live net-worth scope
            // (include_entities, debt, closed, blank vs zero, received inflows).
            let live_for_fx =
                self.live_net_worth_as_of(today, None, settings.include_entities)?;
            let mut missing_quote_ids: Vec<i64> = live_for_fx
                .gaps
                .iter()
                .filter(|gap| gap.reason == "missing_quote")
                .filter_map(|gap| gap.account_id)
                .collect();
            missing_quote_ids.sort_unstable();
            missing_quote_ids.dedup();
            let missing_quote_set: HashSet<i64> = missing_quote_ids.iter().copied().collect();

            // 4. Expiring documents, warranties, card/cash promos, rate locks, and policy renewals <= 60 days.
            const HORIZON_DAYS: i64 = 60;
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;
            let mut expiring_items_60d = Vec::new();

            let mut maybe_push_expiring =
                |kind: &str, source_table: &str, source_id: i64, title: String, expires_on: Date| {
                    let days_remaining = expires_on.days_since(today);
                    if days_remaining <= HORIZON_DAYS {
                        expiring_items_60d.push(ExpiringItem {
                            kind: kind.to_string(),
                            source_table: source_table.to_string(),
                            source_id,
                            title,
                            expires_on,
                            days_remaining,
                            overdue: days_remaining < 0,
                        });
                    }
                };

            let account_rows = tx.all_rows("account").map_err(map_kit_err)?;
            let mut account_names: BTreeMap<i64, String> = BTreeMap::new();
            let mut open_account_ids: HashSet<i64> = HashSet::new();
            let mut missing_by_id: HashMap<i64, (String, String)> = HashMap::new();
            for acc in &account_rows {
                if let Some(id) = row_i64(acc, "id") {
                    let name = row_str_or_empty(acc, "name");
                    account_names.insert(id, name.clone());
                    let is_closed =
                        parse_row_date(acc, "closed_on")?.is_some_and(|c| c <= today);
                    if !is_closed {
                        open_account_ids.insert(id);
                    }
                    if missing_quote_set.contains(&id) {
                        let currency = row_str(acc, "currency").unwrap_or("USD").to_string();
                        missing_by_id.insert(id, (currency, name));
                    }
                }
            }
            let open_account_meta =
                open_account_meta_in_txn(&tx, Some(account_rows.as_slice()), &open_account_ids)?;
            let mut grouped_missing_fx: BTreeMap<String, Vec<(i64, String)>> = BTreeMap::new();
            for id in &missing_quote_ids {
                if let Some((currency, name)) = missing_by_id.get(id) {
                    grouped_missing_fx
                        .entry(currency.clone())
                        .or_default()
                        .push((*id, name.clone()));
                }
            }
            let missing_fx_quotes: Vec<MissingFxQuote> = grouped_missing_fx
                .into_iter()
                .map(|(currency_code, mut pairs)| {
                    pairs.sort_by_key(|(id, _)| *id);
                    let (ids, names): (Vec<i64>, Vec<String>) = pairs.into_iter().unzip();
                    MissingFxQuote {
                        currency_code,
                        reporting_currency: settings.reporting_currency.clone(),
                        account_ids: ids,
                        account_names: names,
                    }
                })
                .collect();

            let mut vehicle_names: BTreeMap<i64, String> = BTreeMap::new();
            for v in tx.all_rows("vehicle").map_err(map_kit_err)? {
                if let Some(id) = row_i64(&v, "id") {
                    vehicle_names.insert(id, row_str_or_empty(&v, "nickname"));
                }
            }

            for doc in tx.all_rows("identity_document").map_err(map_kit_err)? {
                if let (Some(id), Some(exp)) =
                    (row_i64(&doc, "id"), parse_row_date(&doc, "expires_on")?)
                {
                    let doc_type = row_str_or_empty(&doc, "doc_type");
                    let region = row_str(&doc, "issuing_region").unwrap_or("");
                    let title = if region.is_empty() {
                        doc_type
                    } else {
                        format!("{doc_type} ({region})")
                    };
                    maybe_push_expiring(
                        "document_expiration",
                        "identity_document",
                        id,
                        title,
                        exp,
                    );
                }
            }

            for w in tx.all_rows("vehicle_warranty").map_err(map_kit_err)? {
                if let (Some(id), Some(end_date)) =
                    (row_i64(&w, "id"), parse_row_date(&w, "end_date")?)
                {
                    let vid = row_i64(&w, "vehicle_id").unwrap_or(0);
                    let wname = row_str_or_empty(&w, "name");
                    let title = match vehicle_names.get(&vid) {
                        Some(vn) if !vn.is_empty() => format!("{vn}: {wname}"),
                        _ => wname,
                    };
                    maybe_push_expiring("warranty_date", "vehicle_warranty", id, title, end_date);
                }
            }

            for ce in tx.all_rows("card_extras").map_err(map_kit_err)? {
                let Some(acc_id) = row_i64(&ce, "account_id") else {
                    continue;
                };
                if !open_account_ids.contains(&acc_id) {
                    continue;
                }
                let acc_name = account_names
                    .get(&acc_id)
                    .cloned()
                    .unwrap_or_else(|| format!("Account #{acc_id}"));
                if let Some(promo_end) = parse_row_date(&ce, "promo_apr_ends_on")? {
                    maybe_push_expiring(
                        "card_promo_apr",
                        "card_extras",
                        acc_id,
                        format!("{acc_name} promo APR"),
                        promo_end,
                    );
                }
                let bonus_status = row_str(&ce, "signup_bonus_status").unwrap_or("unknown");
                if matches!(bonus_status, "unknown" | "in_progress") {
                    if let Some(deadline) = parse_row_date(&ce, "signup_bonus_deadline")? {
                        maybe_push_expiring(
                            "signup_bonus_deadline",
                            "card_extras",
                            acc_id,
                            format!("{acc_name} signup bonus"),
                            deadline,
                        );
                    }
                }
            }

            for cash in tx.all_rows("cash_account_extras").map_err(map_kit_err)? {
                let Some(acc_id) = row_i64(&cash, "account_id") else {
                    continue;
                };
                if !open_account_ids.contains(&acc_id) {
                    continue;
                }
                if let Some(promo_end) = parse_row_date(&cash, "promo_ends_on")? {
                    let acc_name = account_names
                        .get(&acc_id)
                        .cloned()
                        .unwrap_or_else(|| format!("Account #{acc_id}"));
                    maybe_push_expiring(
                        "cash_promo_end",
                        "cash_account_extras",
                        acc_id,
                        format!("{acc_name} cash promo"),
                        promo_end,
                    );
                }
            }

            for svc in tx.all_rows("service").map_err(map_kit_err)? {
                if let (Some(id), Some(lock_end)) =
                    (row_i64(&svc, "id"), parse_row_date(&svc, "rate_lock_ends_on")?)
                {
                    let title = format!("{} rate lock", row_str_or_empty(&svc, "name"));
                    maybe_push_expiring("rate_lock_end", "service", id, title, lock_end);
                }
            }

            for pol in tx.all_rows("policy").map_err(map_kit_err)? {
                let Some(id) = row_i64(&pol, "id") else {
                    continue;
                };
                let renewal = parse_row_date(&pol, "renewal_date")?
                    .or(parse_row_date(&pol, "term_end")?);
                if let Some(date) = renewal {
                    let title = format!(
                        "{} ({})",
                        row_str_or_empty(&pol, "carrier_name"),
                        row_str_or_empty(&pol, "policy_type")
                    );
                    maybe_push_expiring("policy_renewal", "policy", id, title, date);
                }
            }

            let owners_by_acc = load_owner_entries(&tx, "account_owner", "account_id")?;
            for entry in collect_active_signup_bonus_deadlines_in_txn(
                &tx,
                today,
                &open_account_meta,
                &owners_by_acc,
            )? {
                let (source_table, source_id, title) = match entry.requirement_id {
                    Some(req_id) => {
                        let req_part = entry
                            .requirement_label
                            .as_deref()
                            .unwrap_or("requirement");
                        (
                            "signup_bonus_requirement",
                            req_id,
                            format!("{}: {} ({req_part})", entry.account_name, entry.bonus_title),
                        )
                    }
                    None => (
                        "signup_bonus",
                        entry.bonus_id,
                        format!("{}: {}", entry.account_name, entry.bonus_title),
                    ),
                };
                maybe_push_expiring(
                    "signup_bonus_deadline",
                    source_table,
                    source_id,
                    title,
                    entry.due_on,
                );
            }

            expiring_items_60d.sort_by(|a, b| {
                a.expires_on
                    .cmp(&b.expires_on)
                    .then_with(|| a.title.cmp(&b.title))
                    .then_with(|| a.source_id.cmp(&b.source_id))
            });

            let issue_count = budget_drifts.len()
                + stale_accounts.len()
                + missing_fx_quotes.len()
                + expiring_items_60d.len();

            Ok(MonthlyReconciliationReport {
                year,
                month: month_u8,
                as_of: today,
                reporting_currency: settings.reporting_currency,
                budget_drifts,
                stale_accounts,
                missing_fx_quotes,
                expiring_items_60d,
                issue_count,
                healthy: issue_count == 0,
            })
        }
    }
}
