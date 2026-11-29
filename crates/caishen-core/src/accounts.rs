use std::fmt;

use serde::{Deserialize, Serialize};

use crate::contributions::{employee_room, Contribution, PersonId, SubtypeId};
use crate::schema::{CARD_KINDS, CASH_KINDS, RETIREMENT_EDUCATION_KINDS};
use crate::snapshot::Bucket;
use crate::time::Date;
use crate::{AccountRow, Patch};

/// Debug stand-in for an optional secret: `Some("[REDACTED]")` when present, `None` when absent.
fn redacted_secret(value: &Option<String>) -> Option<&'static str> {
    value.as_ref().map(|_| "[REDACTED]")
}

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
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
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

impl fmt::Debug for RetirementEducationDetailInput {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RetirementEducationDetailInput")
            .field("account_id", &self.account_id)
            .field("account_number", &redacted_secret(&self.account_number))
            .field("clear_account_number", &self.clear_account_number)
            .field("last4", &self.last4)
            .field("custodian_person_id", &self.custodian_person_id)
            .field(
                "accepts_employer_contributions",
                &self.accepts_employer_contributions,
            )
            .finish()
    }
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
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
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

impl fmt::Debug for CardExtrasInput {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CardExtrasInput")
            .field("account_id", &self.account_id)
            .field("full_number", &redacted_secret(&self.full_number))
            .field("clear_full_number", &self.clear_full_number)
            .field("expiration", &redacted_secret(&self.expiration))
            .field("clear_expiration", &self.clear_expiration)
            .field("cvv", &redacted_secret(&self.cvv))
            .field("clear_cvv", &self.clear_cvv)
            .field("pin", &redacted_secret(&self.pin))
            .field("clear_pin", &self.clear_pin)
            .field("last4", &self.last4)
            .field("network", &self.network)
            .field("product", &self.product)
            .field("annual_fee_due_on", &self.annual_fee_due_on)
            .field("promo_apr_ends_on", &self.promo_apr_ends_on)
            .field("payoff_payment_amount", &self.payoff_payment_amount)
            .field("payoff_cadence", &self.payoff_cadence)
            .field("payoff_target_date", &self.payoff_target_date)
            .field("signup_bonus_status", &self.signup_bonus_status)
            .field("signup_bonus_spend_required", &self.signup_bonus_spend_required)
            .field("signup_bonus_spend_so_far", &self.signup_bonus_spend_so_far)
            .field("signup_bonus_deadline", &self.signup_bonus_deadline)
            .field("signup_bonus_reward_text", &self.signup_bonus_reward_text)
            .field("autopay_kind", &self.autopay_kind)
            .field("autopay_day", &self.autopay_day)
            .field("pay_from_account_id", &self.pay_from_account_id)
            .field("debit_draws_from_account_id", &self.debit_draws_from_account_id)
            .finish()
    }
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
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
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

impl fmt::Debug for CashExtrasInput {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CashExtrasInput")
            .field("account_id", &self.account_id)
            .field("apy_bps", &self.apy_bps)
            .field("account_number", &redacted_secret(&self.account_number))
            .field("clear_account_number", &self.clear_account_number)
            .field("last4", &self.last4)
            .field("routing_number", &self.routing_number)
            .field("member_number", &redacted_secret(&self.member_number))
            .field("clear_member_number", &self.clear_member_number)
            .field("min_balance_waive_fee", &self.min_balance_waive_fee)
            .field("monthly_fee", &self.monthly_fee)
            .field("fee_waived_when", &self.fee_waived_when)
            .field("direct_deposit_req", &self.direct_deposit_req)
            .field("overdraft_limit", &self.overdraft_limit)
            .field("promo_text", &self.promo_text)
            .field("promo_ends_on", &self.promo_ends_on)
            .field("atm_rebate", &self.atm_rebate)
            .finish()
    }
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

/// Partial update of card extras. Omitted tri-state fields stay unchanged (`Patch::Keep`).
///
/// Secret columns are not tri-state: a non-empty `full_number` / `expiration` / `cvv` / `pin`
/// replaces that secret, and the matching `clear_*` flag wipes it. Both absent leaves the stored
/// secret untouched.
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PatchCardExtras {
    pub account_id: i64,
    #[serde(default)]
    pub full_number: Option<String>,
    #[serde(default)]
    pub clear_full_number: bool,
    #[serde(default)]
    pub expiration: Option<String>,
    #[serde(default)]
    pub clear_expiration: bool,
    #[serde(default)]
    pub cvv: Option<String>,
    #[serde(default)]
    pub clear_cvv: bool,
    #[serde(default)]
    pub pin: Option<String>,
    #[serde(default)]
    pub clear_pin: bool,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub last4: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub network: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub product: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub annual_fee_due_on: Patch<Date>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub promo_apr_ends_on: Patch<Date>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub payoff_payment_amount: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub payoff_cadence: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub payoff_target_date: Patch<Date>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub signup_bonus_status: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub signup_bonus_spend_required: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub signup_bonus_spend_so_far: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub signup_bonus_deadline: Patch<Date>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub signup_bonus_reward_text: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub autopay_kind: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub autopay_day: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub pay_from_account_id: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub debit_draws_from_account_id: Patch<i64>,
}

impl fmt::Debug for PatchCardExtras {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PatchCardExtras")
            .field("account_id", &self.account_id)
            .field("full_number", &redacted_secret(&self.full_number))
            .field("clear_full_number", &self.clear_full_number)
            .field("expiration", &redacted_secret(&self.expiration))
            .field("clear_expiration", &self.clear_expiration)
            .field("cvv", &redacted_secret(&self.cvv))
            .field("clear_cvv", &self.clear_cvv)
            .field("pin", &redacted_secret(&self.pin))
            .field("clear_pin", &self.clear_pin)
            .field("last4", &self.last4)
            .field("network", &self.network)
            .field("product", &self.product)
            .field("annual_fee_due_on", &self.annual_fee_due_on)
            .field("promo_apr_ends_on", &self.promo_apr_ends_on)
            .field("payoff_payment_amount", &self.payoff_payment_amount)
            .field("payoff_cadence", &self.payoff_cadence)
            .field("payoff_target_date", &self.payoff_target_date)
            .field("signup_bonus_status", &self.signup_bonus_status)
            .field(
                "signup_bonus_spend_required",
                &self.signup_bonus_spend_required,
            )
            .field("signup_bonus_spend_so_far", &self.signup_bonus_spend_so_far)
            .field("signup_bonus_deadline", &self.signup_bonus_deadline)
            .field("signup_bonus_reward_text", &self.signup_bonus_reward_text)
            .field("autopay_kind", &self.autopay_kind)
            .field("autopay_day", &self.autopay_day)
            .field("pay_from_account_id", &self.pay_from_account_id)
            .field(
                "debit_draws_from_account_id",
                &self.debit_draws_from_account_id,
            )
            .finish()
    }
}

/// Partial update of cash-account extras. Omitted tri-state fields stay unchanged.
///
/// `account_number` and `member_number` follow the same secret rules as [`PatchCardExtras`].
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PatchCashExtras {
    pub account_id: i64,
    #[serde(default)]
    pub account_number: Option<String>,
    #[serde(default)]
    pub clear_account_number: bool,
    #[serde(default)]
    pub member_number: Option<String>,
    #[serde(default)]
    pub clear_member_number: bool,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub apy_bps: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub last4: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub routing_number: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub min_balance_waive_fee: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub monthly_fee: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub fee_waived_when: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub direct_deposit_req: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub overdraft_limit: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub promo_text: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub promo_ends_on: Patch<Date>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub atm_rebate: Patch<String>,
}

impl fmt::Debug for PatchCashExtras {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PatchCashExtras")
            .field("account_id", &self.account_id)
            .field("account_number", &redacted_secret(&self.account_number))
            .field("clear_account_number", &self.clear_account_number)
            .field("member_number", &redacted_secret(&self.member_number))
            .field("clear_member_number", &self.clear_member_number)
            .field("apy_bps", &self.apy_bps)
            .field("last4", &self.last4)
            .field("routing_number", &self.routing_number)
            .field("min_balance_waive_fee", &self.min_balance_waive_fee)
            .field("monthly_fee", &self.monthly_fee)
            .field("fee_waived_when", &self.fee_waived_when)
            .field("direct_deposit_req", &self.direct_deposit_req)
            .field("overdraft_limit", &self.overdraft_limit)
            .field("promo_text", &self.promo_text)
            .field("promo_ends_on", &self.promo_ends_on)
            .field("atm_rebate", &self.atm_rebate)
            .finish()
    }
}

/// Partial update of retirement/education detail. Omitted tri-state fields stay unchanged.
///
/// `account_number` follows the same secret rules as [`PatchCardExtras`].
/// `accepts_employer_contributions` rejects explicit null (`Patch::Clear`).
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PatchRetirementEducationDetail {
    pub account_id: i64,
    #[serde(default)]
    pub account_number: Option<String>,
    #[serde(default)]
    pub clear_account_number: bool,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub last4: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub custodian_person_id: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub accepts_employer_contributions: Patch<bool>,
}

impl fmt::Debug for PatchRetirementEducationDetail {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PatchRetirementEducationDetail")
            .field("account_id", &self.account_id)
            .field("account_number", &redacted_secret(&self.account_number))
            .field("clear_account_number", &self.clear_account_number)
            .field("last4", &self.last4)
            .field("custodian_person_id", &self.custodian_person_id)
            .field(
                "accepts_employer_contributions",
                &self.accepts_employer_contributions,
            )
            .finish()
    }
}

#[cfg(feature = "engine")]
mod engine_accounts {
    use std::collections::{HashMap, HashSet};

    use mongreldb_kit::{Row, Transaction};
    use serde_json::{Map, Value};

    use crate::book::{
        build_single_account_row_in_txn, collect_accounts_and_footer_in_txn, map_kit_err,
        AccountRowContext, Book,
    };
    use crate::money::MoneyError;
    use crate::row_util::{
        clean_opt, clean_opt_ref, derive_last4, next_version, put_opt_date, put_opt_i64,
        put_opt_str, row_bool, row_has_nonempty_str, row_i64, row_opt_str,
        row_parse_date as parse_row_date, row_req_i64, row_str, row_str_or_empty,
        validate_opt_cadence, validate_opt_nonneg,
    };
    use crate::schema::{
        AUTOPAY_KINDS, CADENCE_NAMES, CARD_KINDS, CASH_KINDS, RETIREMENT_EDUCATION_KINDS,
        SEEDED_EDUCATION_SUBTYPES, SEEDED_RETIREMENT_SUBTYPES, SIGNUP_BONUS_STATUSES,
    };
    use crate::time::Date;
    use crate::Patch;
    use crate::snapshot::{load_snapshot_in_txn, SnapshotDetail};
    use crate::{BookError, ConstraintKind, Footer, RegisterFilter};

    use super::{
        is_card_kind, is_cash_kind, is_retirement_or_education_kind, signup_bonus_highlight,
        AccountSubtypeRecord, BeneficiaryInput, BeneficiaryRecord, BenefitsRecord,
        CardAuthorizedUserRecord, CardExtrasInput, CardPriorProductInput, CardPriorProductRecord,
        CardRewardRuleInput, CardRewardRuleRecord, CardRow, CashAccountRow, CashExtrasInput,
        NewBenefitsRecord, PatchCardExtras, PatchCashExtras, PatchRetirementEducationDetail,
        RetirementEducationDetailInput, RetirementEducationDetailRecord, RetirementEducationRow,
        UpdateBenefitsRecord,
    };

    /// Idempotently seeds all `SPEC.md` section 8 retirement and education subtypes inside `tx`.
    pub(crate) fn seed_account_subtypes_in_txn(tx: &mut Transaction<'_>) -> Result<(), BookError> {
        let existing_rows = tx.all_rows("account_subtype").map_err(map_kit_err)?;
        let mut existing: HashMap<String, HashSet<String>> = HashMap::new();
        for row in existing_rows {
            if let (Some(kind), Some(code)) = (row_str(&row, "account_kind"), row_str(&row, "code"))
            {
                existing
                    .entry(kind.to_string())
                    .or_default()
                    .insert(code.to_string());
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
            if !existing
                .get(kind)
                .is_some_and(|codes| codes.contains(code))
            {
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
        let inst_id = row_req_i64(&inst, "institution", "id")?;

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
        let lid = row_req_i64(&login, "login", "id")?;
        Ok(Some(lid))
    }

    fn apply_secret_field(
        fields: &mut Map<String, Value>,
        col: &str,
        new_value: Option<&str>,
        clear: bool,
        is_update: bool,
    ) {
        if clear {
            fields.insert(col.to_string(), Value::Null);
        } else if let Some(v) = new_value {
            fields.insert(col.to_string(), Value::from(v));
        } else if !is_update {
            fields.insert(col.to_string(), Value::Null);
        }
    }

    fn validation_err() -> BookError {
        BookError::InvalidConstraint(ConstraintKind::Validation)
    }

    fn fk_err() -> BookError {
        BookError::InvalidConstraint(ConstraintKind::ForeignKey)
    }

    fn resolve_opt_text(patch: Patch<String>, existing: Option<String>) -> Option<String> {
        match patch {
            Patch::Keep => existing,
            Patch::Clear => None,
            Patch::Set(v) => clean_opt(Some(v)),
        }
    }

    fn resolve_opt_i64(patch: Patch<i64>, existing: Option<i64>) -> Option<i64> {
        match patch {
            Patch::Keep => existing,
            Patch::Clear => None,
            Patch::Set(v) => Some(v),
        }
    }

    fn resolve_opt_date(patch: Patch<Date>, existing: Option<Date>) -> Option<Date> {
        match patch {
            Patch::Keep => existing,
            Patch::Clear => None,
            Patch::Set(v) => Some(v),
        }
    }

    fn existing_text(row: Option<&Row>, col: &str) -> Option<String> {
        row.and_then(|r| row_opt_str(r, col))
    }

    fn existing_i64(row: Option<&Row>, col: &str) -> Option<i64> {
        row.and_then(|r| row_i64(r, col))
    }

    fn existing_date(row: Option<&Row>, col: &str) -> Result<Option<Date>, BookError> {
        match row {
            Some(r) => parse_row_date(r, col),
            None => Ok(None),
        }
    }

    /// `Some(next)` writes `account.last4` (`None` inside means SQL NULL).
    /// `None` leaves the stored `last4` untouched.
    fn resolve_account_last4(
        last4: Patch<String>,
        clear_secret: bool,
        new_secret: Option<&str>,
    ) -> Option<Option<String>> {
        match last4 {
            Patch::Clear => Some(None),
            Patch::Set(v) => Some(clean_opt(Some(v))),
            Patch::Keep => {
                if clear_secret {
                    Some(None)
                } else if let Some(secret) = new_secret {
                    derive_last4(secret).map(Some)
                } else {
                    None
                }
            }
        }
    }

    fn resolve_signup_bonus_status(
        patch: Patch<String>,
        existing: Option<&Row>,
    ) -> Result<String, BookError> {
        match patch {
            Patch::Clear => Err(validation_err()),
            Patch::Keep => Ok(existing
                .and_then(|r| row_str(r, "signup_bonus_status"))
                .map(ToOwned::to_owned)
                .unwrap_or_else(|| "unknown".to_string())),
            Patch::Set(v) => {
                if SIGNUP_BONUS_STATUSES.contains(&v.as_str()) {
                    Ok(v)
                } else {
                    Err(validation_err())
                }
            }
        }
    }

    fn resolve_required_bool(patch: Patch<bool>, existing: Option<bool>) -> Result<bool, BookError> {
        match patch {
            Patch::Clear => Err(validation_err()),
            Patch::Keep => Ok(existing.unwrap_or(false)),
            Patch::Set(v) => Ok(v),
        }
    }

    fn validate_autopay_kind(kind: &Option<String>) -> Result<(), BookError> {
        if let Some(k) = kind {
            if !AUTOPAY_KINDS.contains(&k.as_str()) {
                return Err(validation_err());
            }
        }
        Ok(())
    }

    fn validate_autopay_day(day: Option<i64>) -> Result<(), BookError> {
        if let Some(d) = day {
            if !(1..=31).contains(&d) {
                return Err(validation_err());
            }
        }
        Ok(())
    }

    fn validate_nonneg_all(vals: &[Option<i64>]) -> Result<(), BookError> {
        for v in vals {
            validate_opt_nonneg(*v)?;
        }
        Ok(())
    }

    fn fk_account_name(tx: &Transaction<'_>, id: i64) -> Result<Option<String>, BookError> {
        let row = tx
            .get_by_pk("account", &Value::from(id))
            .map_err(map_kit_err)?
            .ok_or_else(fk_err)?;
        Ok(row_opt_str(&row, "name"))
    }

    fn fk_person_name(tx: &Transaction<'_>, id: i64) -> Result<Option<String>, BookError> {
        let row = tx
            .get_by_pk("person", &Value::from(id))
            .map_err(map_kit_err)?
            .ok_or_else(fk_err)?;
        Ok(row_opt_str(&row, "preferred_name"))
    }

    fn write_account_last4(
        tx: &mut Transaction<'_>,
        account_id: i64,
        next_last4: Option<Option<String>>,
        acc: Row,
    ) -> Result<Row, BookError> {
        let Some(last4_opt) = next_last4 else {
            return Ok(acc);
        };
        let mut acc_patch = Map::new();
        acc_patch.insert(
            "last4".to_string(),
            last4_opt.as_deref().map_or(Value::Null, Value::from),
        );
        tx.update("account", &Value::from(account_id), acc_patch)
            .map_err(map_kit_err)
    }

    fn fetch_person_names_by_pk(
        tx: &Transaction<'_>,
        person_ids: impl IntoIterator<Item = i64>,
    ) -> Result<HashMap<i64, String>, BookError> {
        let mut names = HashMap::new();
        for pid in person_ids {
            if let std::collections::hash_map::Entry::Vacant(entry) = names.entry(pid) {
                let p = tx
                    .get_by_pk("person", &Value::from(pid))
                    .map_err(map_kit_err)?
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                entry.insert(row_str_or_empty(&p, "preferred_name"));
            }
        }
        Ok(names)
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
                let kind = row_str(&row, "account_kind").unwrap_or_default();
                if let Some(filter_kind) = account_kind {
                    if kind != filter_kind {
                        continue;
                    }
                }
                let id = row_i64(&row, "id").unwrap_or(0);
                let code = row_str_or_empty(&row, "code");
                let label = row_str_or_empty(&row, "label");
                let seeded = row_bool(&row, "seeded");
                out.push(AccountSubtypeRecord {
                    id,
                    account_kind: kind.to_string(),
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

            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let mut row = Map::new();
            row.insert("account_kind".to_string(), Value::from(account_kind));
            row.insert("code".to_string(), Value::from(clean_code.as_str()));
            row.insert("label".to_string(), Value::from(clean_label));
            row.insert("seeded".to_string(), Value::from(false));
            let inserted = tx.insert("account_subtype", row).map_err(map_kit_err)?;
            let id = row_req_i64(&inserted, "account_subtype", "id")?;
            tx.commit().map_err(map_kit_err)?;

            Ok(AccountSubtypeRecord {
                id,
                account_kind: account_kind.to_string(),
                code: clean_code,
                label: clean_label.to_string(),
                seeded: false,
            })
        }

        /// Renames the display label of an existing retirement or education subtype.
        pub fn update_account_subtype(
            &mut self,
            id: i64,
            label: &str,
        ) -> Result<AccountSubtypeRecord, BookError> {
            let clean_label = label.trim();
            if clean_label.is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let existing = tx
                .get_by_pk("account_subtype", &Value::from(id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account_subtype {id} not found")))?;
            let account_kind = row_str_or_empty(&existing, "account_kind");
            let code = row_str_or_empty(&existing, "code");
            let seeded = row_bool(&existing, "seeded");

            let mut patch = Map::new();
            patch.insert("label".to_string(), Value::from(clean_label));
            tx.update("account_subtype", &Value::from(id), patch)
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)?;

            Ok(AccountSubtypeRecord {
                id,
                account_kind,
                code,
                label: clean_label.to_string(),
                seeded,
            })
        }

        /// Deletes a user-added retirement or education subtype if it is not seeded and not
        /// referenced by any account or contribution limit.
        pub fn delete_account_subtype(&mut self, id: i64) -> Result<(), BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let existing = tx
                .get_by_pk("account_subtype", &Value::from(id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account_subtype {id} not found")))?;
            if row_bool(&existing, "seeded") {
                return Err(BookError::InvalidConstraint(ConstraintKind::Restrict));
            }
            let account_kind = row_str(&existing, "account_kind").unwrap_or_default();
            let code = row_str(&existing, "code").unwrap_or_default();
            for row in tx.all_rows("contribution_limit").map_err(map_kit_err)? {
                if row_i64(&row, "subtype_id") == Some(id) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Restrict));
                }
            }
            for acc in tx.all_rows("account").map_err(map_kit_err)? {
                if row_str(&acc, "kind") == Some(account_kind)
                    && row_str(&acc, "subtype") == Some(code)
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Restrict));
                }
            }
            tx.delete("account_subtype", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Sets or updates retirement/education detail fields (`account_number` encrypted,
        /// `custodian_person_id`, `accepts_employer_contributions`, and optional `account.last4`).
        pub fn set_retirement_education_detail(
            &mut self,
            req: RetirementEducationDetailInput,
        ) -> Result<RetirementEducationDetailRecord, BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let acc = tx
                .get_by_pk("account", &Value::from(req.account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {} not found", req.account_id)))?;
            let kind = row_str(&acc, "kind").unwrap_or_default();
            if !is_retirement_or_education_kind(kind) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let custodian_name = if let Some(cid) = req.custodian_person_id {
                let p = tx
                    .get_by_pk("person", &Value::from(cid))
                    .map_err(map_kit_err)?
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                row_opt_str(&p, "preferred_name")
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
                let had_secret = row_has_nonempty_str(&existing_row, "account_number");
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

        /// Atomically patches retirement/education detail inside one write transaction.
        ///
        /// Works for open, closed, and business accounts of kind `retirement` or `education`.
        /// `Patch::Clear` on `accepts_employer_contributions` is rejected. A missing detail row
        /// keeps that flag `false` and `account_number` empty until set.
        pub fn patch_retirement_education_detail(
            &mut self,
            req: PatchRetirementEducationDetail,
        ) -> Result<RetirementEducationDetailRecord, BookError> {
            let account_id = req.account_id;
            let clear_account_number = req.clear_account_number;
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let acc = tx
                .get_by_pk("account", &Value::from(account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;
            if !is_retirement_or_education_kind(row_str(&acc, "kind").unwrap_or_default()) {
                return Err(validation_err());
            }

            let existing = tx
                .get_by_pk("retirement_education_detail", &Value::from(account_id))
                .map_err(map_kit_err)?;
            let ex = existing.as_ref();
            let is_update = ex.is_some();

            let accepts_employer_contributions = resolve_required_bool(
                req.accepts_employer_contributions,
                ex.map(|r| row_bool(r, "accepts_employer_contributions")),
            )?;
            let custodian_person_id =
                resolve_opt_i64(req.custodian_person_id, existing_i64(ex, "custodian_person_id"));
            let custodian_name = match custodian_person_id {
                Some(cid) => fk_person_name(&tx, cid)?,
                None => None,
            };
            let new_secret = clean_opt(req.account_number);
            let next_last4 =
                resolve_account_last4(req.last4, clear_account_number, new_secret.as_deref());

            let mut fields = Map::new();
            if !is_update {
                fields.insert("account_id".to_string(), Value::from(account_id));
            }
            apply_secret_field(
                &mut fields,
                "account_number",
                new_secret.as_deref(),
                clear_account_number,
                is_update,
            );
            put_opt_i64(&mut fields, "custodian_person_id", custodian_person_id);
            fields.insert(
                "accepts_employer_contributions".to_string(),
                Value::from(accepts_employer_contributions),
            );
            let saved = if is_update {
                tx.update(
                    "retirement_education_detail",
                    &Value::from(account_id),
                    fields,
                )
                .map_err(map_kit_err)?
            } else {
                tx.insert("retirement_education_detail", fields)
                    .map_err(map_kit_err)?
            };
            let _acc = write_account_last4(&mut tx, account_id, next_last4, acc)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(RetirementEducationDetailRecord {
                account_id,
                has_account_number: row_has_nonempty_str(&saved, "account_number"),
                custodian_person_id,
                custodian_name,
                accepts_employer_contributions,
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

            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let acc = tx
                .get_by_pk("account", &Value::from(account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;
            let kind = row_str(&acc, "kind").unwrap_or_default();
            if !is_retirement_or_education_kind(kind) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let people =
                fetch_person_names_by_pk(&tx, beneficiaries.iter().map(|b| b.person_id))?;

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
                .filter(|r| row_i64(r, "account_id") == Some(account_id))
                .collect();
            let mut out = Vec::with_capacity(beneficiaries.len());
            for row in existing_rows {
                let (Some(id), Some(pid)) = (row_i64(&row, "id"), row_i64(&row, "person_id"))
                else {
                    continue;
                };
                if let Some(pct) = desired.remove(&pid) {
                    if row_i64(&row, "percent_bps") != pct {
                        let mut patch = Map::new();
                        patch.insert(
                            "percent_bps".to_string(),
                            pct.map_or(Value::Null, Value::from),
                        );
                        tx.update("account_beneficiary", &Value::from(id), patch)
                            .map_err(map_kit_err)?;
                    }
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
                let id = row_req_i64(&inserted, "account_beneficiary", "id")?;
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
            let mut people_cache: HashMap<i64, String> = HashMap::new();
            let mut login_cache: HashMap<i64, (Option<String>, Option<String>)> = HashMap::new();

            let mut out = Vec::new();
            for row in tx.all_rows("benefits_record").map_err(map_kit_err)? {
                let pid = row_i64(&row, "person_id").unwrap_or(0);
                if let Some(filter_pid) = person_id {
                    if pid != filter_pid {
                        continue;
                    }
                }
                let person_name = match people_cache.entry(pid) {
                    std::collections::hash_map::Entry::Occupied(e) => e.get().clone(),
                    std::collections::hash_map::Entry::Vacant(e) => {
                        let name = tx
                            .get_by_pk("person", &Value::from(pid))
                            .map_err(map_kit_err)?
                            .map(|p| row_str_or_empty(&p, "preferred_name"))
                            .unwrap_or_default();
                        e.insert(name).clone()
                    }
                };
                let login_id = row_i64(&row, "login_id");
                let (login_username, login_url) = match login_id {
                    Some(lid) => match login_cache.entry(lid) {
                        std::collections::hash_map::Entry::Occupied(e) => e.get().clone(),
                        std::collections::hash_map::Entry::Vacant(e) => {
                            let val = match tx
                                .get_by_pk("login", &Value::from(lid))
                                .map_err(map_kit_err)?
                            {
                                Some(ref l) => (
                                    row_str(l, "username")
                                        .filter(|s| !s.is_empty())
                                        .map(ToOwned::to_owned),
                                    row_str(l, "url")
                                        .filter(|s| !s.is_empty())
                                        .map(ToOwned::to_owned),
                                ),
                                None => (None, None),
                            };
                            e.insert(val).clone()
                        }
                    },
                    None => (None, None),
                };
                out.push(BenefitsRecord {
                    id: row_i64(&row, "id").unwrap_or(0),
                    person_id: pid,
                    person_name,
                    program_name: row_str_or_empty(&row, "program_name"),
                    login_id,
                    login_username,
                    login_url,
                    notes: row_opt_str(&row, "notes"),
                    version: row_i64(&row, "version").unwrap_or(1),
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
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let person = tx
                .get_by_pk("person", &Value::from(req.person_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
            let person_name = row_str_or_empty(&person, "preferred_name");

            let login_id = upsert_optional_login(
                &mut tx,
                None,
                req.person_id,
                program,
                req.login_url.as_deref(),
                req.login_username.as_deref(),
            )?;

            let notes = clean_opt_ref(req.notes.as_deref());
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
            let id = row_req_i64(&inserted, "benefits_record", "id")?;
            tx.commit().map_err(map_kit_err)?;

            Ok(BenefitsRecord {
                id,
                person_id: req.person_id,
                person_name,
                program_name: program.to_string(),
                login_id,
                login_username: clean_opt_ref(req.login_username.as_deref()),
                login_url: clean_opt_ref(req.login_url.as_deref()),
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
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let existing = tx
                .get_by_pk("benefits_record", &Value::from(req.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("benefits_record {} not found", req.id)))?;
            let current_version = row_i64(&existing, "version").unwrap_or(1);
            if current_version != req.expected_version {
                return Err(BookError::Conflict);
            }
            let next_ver = next_version(current_version)?;

            let person = tx
                .get_by_pk("person", &Value::from(req.person_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
            let person_name = row_str_or_empty(&person, "preferred_name");

            let existing_login_id = row_i64(&existing, "login_id");
            let login_id = upsert_optional_login(
                &mut tx,
                existing_login_id,
                req.person_id,
                program,
                req.login_url.as_deref(),
                req.login_username.as_deref(),
            )?;

            let notes = clean_opt_ref(req.notes.as_deref());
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
            patch.insert("version".to_string(), Value::from(next_ver));
            tx.update("benefits_record", &Value::from(req.id), patch)
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)?;

            Ok(BenefitsRecord {
                id: req.id,
                person_id: req.person_id,
                person_name,
                program_name: program.to_string(),
                login_id,
                login_username: clean_opt_ref(req.login_username.as_deref()),
                login_url: clean_opt_ref(req.login_url.as_deref()),
                notes,
                version: next_ver,
            })
        }

        /// Deletes a `benefits_record` by id.
        pub fn delete_benefits_record(&mut self, id: i64) -> Result<(), BookError> {
            let _write_guard = self.backup_gate.enter_write();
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

            let _write_guard = self.backup_gate.enter_write();
            let today = self.today()?;
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let acc = tx
                .get_by_pk("account", &Value::from(req.account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {} not found", req.account_id)))?;
            let kind = row_str(&acc, "kind").unwrap_or_default();
            if !is_card_kind(kind) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let pay_from_account_name = if let Some(aid) = req.pay_from_account_id {
                let ref_acc = tx
                    .get_by_pk("account", &Value::from(aid))
                    .map_err(map_kit_err)?
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                row_opt_str(&ref_acc, "name")
            } else {
                None
            };
            let debit_draws_from_account_name = if let Some(did) = req.debit_draws_from_account_id {
                let ref_acc = tx
                    .get_by_pk("account", &Value::from(did))
                    .map_err(map_kit_err)?
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                row_opt_str(&ref_acc, "name")
            } else {
                None
            };

            let new_num = clean_opt_ref(req.full_number.as_deref());
            let new_exp = clean_opt_ref(req.expiration.as_deref());
            let new_cvv = clean_opt_ref(req.cvv.as_deref());
            let new_pin = clean_opt_ref(req.pin.as_deref());
            let payoff_cadence = clean_opt_ref(req.payoff_cadence.as_deref());
            let autopay_kind = clean_opt_ref(req.autopay_kind.as_deref());

            let is_update = tx
                .get_by_pk("card_extras", &Value::from(req.account_id))
                .map_err(map_kit_err)?
                .is_some();
            let mut fields = Map::new();
            if !is_update {
                fields.insert("account_id".to_string(), Value::from(req.account_id));
            }
            apply_secret_field(&mut fields, "full_number", new_num.as_deref(), req.clear_full_number, is_update);
            apply_secret_field(&mut fields, "expiration", new_exp.as_deref(), req.clear_expiration, is_update);
            apply_secret_field(&mut fields, "cvv", new_cvv.as_deref(), req.clear_cvv, is_update);
            apply_secret_field(&mut fields, "pin", new_pin.as_deref(), req.clear_pin, is_update);

            fields.insert(
                "network".to_string(),
                clean_opt_ref(req.network.as_deref()).map_or(Value::Null, Value::from),
            );
            fields.insert(
                "product".to_string(),
                clean_opt_ref(req.product.as_deref()).map_or(Value::Null, Value::from),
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
                clean_opt_ref(req.signup_bonus_reward_text.as_deref())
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

            let saved_extras = if is_update {
                tx.update("card_extras", &Value::from(req.account_id), fields)
                    .map_err(map_kit_err)?
            } else {
                tx.insert("card_extras", fields).map_err(map_kit_err)?
            };

            // Sync account.last4, account.autopay_kind, account.pay_from_account_id.
            let mut acc_patch = Map::new();
            if let Some(explicit) = clean_opt_ref(req.last4.as_deref()) {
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
            let updated_acc = tx
                .update("account", &Value::from(req.account_id), acc_patch)
                .map_err(map_kit_err)?;

            let obs = self.cached_observations_in_exclusive_tx(&tx)?;
            let scales = self.cached_currency_scales_in_txn(&tx)?;
            let account_row =
                build_single_account_row_in_txn(&tx, &updated_acc, &obs, &scales, today)?;

            let mut prior_products = Vec::new();
            for row in tx.all_rows("card_prior_product").map_err(map_kit_err)? {
                if row_i64(&row, "account_id") != Some(req.account_id) {
                    continue;
                }
                if let (Some(id), Some(changed_on)) =
                    (row_i64(&row, "id"), parse_row_date(&row, "changed_on")?)
                {
                    prior_products.push(CardPriorProductRecord {
                        id,
                        account_id: req.account_id,
                        changed_on,
                        prior_name: row_str_or_empty(&row, "prior_name"),
                    });
                }
            }
            prior_products.sort_by_key(|r| (r.changed_on, r.id));

            let mut authorized_users = Vec::new();
            for row in tx.all_rows("card_authorized_user").map_err(map_kit_err)? {
                if row_i64(&row, "account_id") != Some(req.account_id) {
                    continue;
                }
                if let (Some(id), Some(pid)) = (row_i64(&row, "id"), row_i64(&row, "person_id")) {
                    let person_name = tx
                        .get_by_pk("person", &Value::from(pid))
                        .map_err(map_kit_err)?
                        .map(|p| row_str_or_empty(&p, "preferred_name"))
                        .unwrap_or_default();
                    authorized_users.push(CardAuthorizedUserRecord {
                        id,
                        account_id: req.account_id,
                        person_id: pid,
                        person_name,
                    });
                }
            }
            authorized_users.sort_by_cached_key(|a| (a.person_name.to_lowercase(), a.id));

            let mut reward_rules = Vec::new();
            for row in tx.all_rows("card_reward_rule").map_err(map_kit_err)? {
                if row_i64(&row, "account_id") != Some(req.account_id) {
                    continue;
                }
                if let Some(id) = row_i64(&row, "id") {
                    reward_rules.push(CardRewardRuleRecord {
                        id,
                        account_id: req.account_id,
                        category: row_str_or_empty(&row, "category"),
                        rate_bps: row_i64(&row, "rate_bps").unwrap_or(0),
                        cap_amount: row_i64(&row, "cap_amount"),
                        ends_on: parse_row_date(&row, "ends_on")?,
                    });
                }
            }
            reward_rules.sort_by_cached_key(|a| (a.category.to_lowercase(), a.id));

            let loyalty =
                crate::loyalty::linked_loyalty_for_account_in_txn(&tx, req.account_id, today)?;
            let card_row = build_card_row_from_parts(
                account_row,
                Some(&saved_extras),
                today,
                autopay_kind,
                req.pay_from_account_id,
                pay_from_account_name,
                debit_draws_from_account_name,
                prior_products,
                authorized_users,
                reward_rules,
                loyalty.as_ref(),
            )?;
            tx.commit().map_err(map_kit_err)?;
            Ok(card_row)
        }

        /// Atomically patches card extras inside one write transaction.
        ///
        /// Works for open, closed, and business `credit_card` and `debit_card` accounts.
        /// `Patch::Clear` on `signup_bonus_status` is rejected. A missing extras row keeps that
        /// status as `"unknown"` (never `"none"`).
        pub fn patch_card_extras(&mut self, req: PatchCardExtras) -> Result<CardRow, BookError> {
            let account_id = req.account_id;
            let clear_full_number = req.clear_full_number;
            let clear_expiration = req.clear_expiration;
            let clear_cvv = req.clear_cvv;
            let clear_pin = req.clear_pin;
            let _write_guard = self.backup_gate.enter_write();
            let today = self.today()?;
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let acc = tx
                .get_by_pk("account", &Value::from(account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;
            if !is_card_kind(row_str(&acc, "kind").unwrap_or_default()) {
                return Err(validation_err());
            }

            let existing = tx
                .get_by_pk("card_extras", &Value::from(account_id))
                .map_err(map_kit_err)?;
            let ex = existing.as_ref();
            let is_update = ex.is_some();

            let signup_bonus_status = resolve_signup_bonus_status(req.signup_bonus_status, ex)?;
            let network = resolve_opt_text(req.network, existing_text(ex, "network"));
            let product = resolve_opt_text(req.product, existing_text(ex, "product"));
            let annual_fee_due_on =
                resolve_opt_date(req.annual_fee_due_on, existing_date(ex, "annual_fee_due_on")?);
            let promo_apr_ends_on =
                resolve_opt_date(req.promo_apr_ends_on, existing_date(ex, "promo_apr_ends_on")?);
            let payoff_payment_amount = resolve_opt_i64(
                req.payoff_payment_amount,
                existing_i64(ex, "payoff_payment_amount"),
            );
            let payoff_cadence = validate_opt_cadence(
                resolve_opt_text(req.payoff_cadence, existing_text(ex, "payoff_cadence"))
                    .as_deref(),
            )?;
            let payoff_target_date = resolve_opt_date(
                req.payoff_target_date,
                existing_date(ex, "payoff_target_date")?,
            );
            let signup_bonus_spend_required = resolve_opt_i64(
                req.signup_bonus_spend_required,
                existing_i64(ex, "signup_bonus_spend_required"),
            );
            let signup_bonus_spend_so_far = resolve_opt_i64(
                req.signup_bonus_spend_so_far,
                existing_i64(ex, "signup_bonus_spend_so_far"),
            );
            let signup_bonus_deadline = resolve_opt_date(
                req.signup_bonus_deadline,
                existing_date(ex, "signup_bonus_deadline")?,
            );
            let signup_bonus_reward_text = resolve_opt_text(
                req.signup_bonus_reward_text,
                existing_text(ex, "signup_bonus_reward_text"),
            );
            let autopay_day = resolve_opt_i64(req.autopay_day, existing_i64(ex, "autopay_day"));
            let debit_draws_from_account_id = resolve_opt_i64(
                req.debit_draws_from_account_id,
                existing_i64(ex, "debit_draws_from_account_id"),
            );
            let autopay_kind = resolve_opt_text(req.autopay_kind, row_opt_str(&acc, "autopay_kind"));
            let pay_from_account_id =
                resolve_opt_i64(req.pay_from_account_id, row_i64(&acc, "pay_from_account_id"));

            validate_nonneg_all(&[
                payoff_payment_amount,
                signup_bonus_spend_required,
                signup_bonus_spend_so_far,
            ])?;
            validate_autopay_kind(&autopay_kind)?;
            validate_autopay_day(autopay_day)?;

            let pay_from_account_name = match pay_from_account_id {
                Some(aid) => fk_account_name(&tx, aid)?,
                None => None,
            };
            let debit_draws_from_account_name = match debit_draws_from_account_id {
                Some(did) => fk_account_name(&tx, did)?,
                None => None,
            };

            let new_num = clean_opt(req.full_number);
            let new_exp = clean_opt(req.expiration);
            let new_cvv = clean_opt(req.cvv);
            let new_pin = clean_opt(req.pin);
            let next_last4 =
                resolve_account_last4(req.last4, clear_full_number, new_num.as_deref());

            let mut fields = Map::new();
            if !is_update {
                fields.insert("account_id".to_string(), Value::from(account_id));
            }
            apply_secret_field(
                &mut fields,
                "full_number",
                new_num.as_deref(),
                clear_full_number,
                is_update,
            );
            apply_secret_field(
                &mut fields,
                "expiration",
                new_exp.as_deref(),
                clear_expiration,
                is_update,
            );
            apply_secret_field(&mut fields, "cvv", new_cvv.as_deref(), clear_cvv, is_update);
            apply_secret_field(&mut fields, "pin", new_pin.as_deref(), clear_pin, is_update);
            put_opt_str(&mut fields, "network", network);
            put_opt_str(&mut fields, "product", product);
            put_opt_date(&mut fields, "annual_fee_due_on", annual_fee_due_on);
            put_opt_date(&mut fields, "promo_apr_ends_on", promo_apr_ends_on);
            put_opt_i64(&mut fields, "payoff_payment_amount", payoff_payment_amount);
            put_opt_str(&mut fields, "payoff_cadence", payoff_cadence);
            put_opt_date(&mut fields, "payoff_target_date", payoff_target_date);
            fields.insert(
                "signup_bonus_status".to_string(),
                Value::from(signup_bonus_status.as_str()),
            );
            put_opt_i64(
                &mut fields,
                "signup_bonus_spend_required",
                signup_bonus_spend_required,
            );
            put_opt_i64(
                &mut fields,
                "signup_bonus_spend_so_far",
                signup_bonus_spend_so_far,
            );
            put_opt_date(&mut fields, "signup_bonus_deadline", signup_bonus_deadline);
            put_opt_str(
                &mut fields,
                "signup_bonus_reward_text",
                signup_bonus_reward_text,
            );
            put_opt_i64(&mut fields, "autopay_day", autopay_day);
            put_opt_i64(
                &mut fields,
                "debit_draws_from_account_id",
                debit_draws_from_account_id,
            );

            let saved_extras = if is_update {
                tx.update("card_extras", &Value::from(account_id), fields)
                    .map_err(map_kit_err)?
            } else {
                tx.insert("card_extras", fields).map_err(map_kit_err)?
            };

            let mut acc_patch = Map::new();
            if let Some(last4_opt) = next_last4 {
                acc_patch.insert(
                    "last4".to_string(),
                    last4_opt.as_deref().map_or(Value::Null, Value::from),
                );
            }
            acc_patch.insert(
                "autopay_kind".to_string(),
                autopay_kind.as_deref().map_or(Value::Null, Value::from),
            );
            acc_patch.insert(
                "pay_from_account_id".to_string(),
                pay_from_account_id.map_or(Value::Null, Value::from),
            );
            let updated_acc = tx
                .update("account", &Value::from(account_id), acc_patch)
                .map_err(map_kit_err)?;

            let obs = self.cached_observations_in_exclusive_tx(&tx)?;
            let scales = self.cached_currency_scales_in_txn(&tx)?;
            let account_row =
                build_single_account_row_in_txn(&tx, &updated_acc, &obs, &scales, today)?;
            let (prior_products, authorized_users, reward_rules) =
                load_card_children(&tx, account_id)?;
            let loyalty =
                crate::loyalty::linked_loyalty_for_account_in_txn(&tx, account_id, today)?;
            let card_row = build_card_row_from_parts(
                account_row,
                Some(&saved_extras),
                today,
                autopay_kind,
                pay_from_account_id,
                pay_from_account_name,
                debit_draws_from_account_name,
                prior_products,
                authorized_users,
                reward_rules,
                loyalty.as_ref(),
            )?;
            tx.commit().map_err(map_kit_err)?;
            Ok(card_row)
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
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let acc = tx
                .get_by_pk("account", &Value::from(account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;
            if !is_card_kind(row_str(&acc, "kind").unwrap_or_default()) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let old_ids: Vec<i64> = tx
                .all_rows("card_prior_product")
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| row_i64(r, "account_id") == Some(account_id))
                .filter_map(|r| row_i64(&r, "id"))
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
                let id = row_req_i64(&ins, "card_prior_product", "id")?;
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
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let acc = tx
                .get_by_pk("account", &Value::from(account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;
            if !is_card_kind(row_str(&acc, "kind").unwrap_or_default()) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let people = fetch_person_names_by_pk(&tx, person_ids.iter().copied())?;
            let mut desired: HashSet<i64> = person_ids.into_iter().collect();

            let mut out = Vec::new();
            for row in tx
                .all_rows("card_authorized_user")
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| row_i64(r, "account_id") == Some(account_id))
            {
                let (Some(id), Some(pid)) = (row_i64(&row, "id"), row_i64(&row, "person_id"))
                else {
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
                let id = row_req_i64(&ins, "card_authorized_user", "id")?;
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
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let acc = tx
                .get_by_pk("account", &Value::from(account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;
            if !is_card_kind(row_str(&acc, "kind").unwrap_or_default()) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let old_ids: Vec<i64> = tx
                .all_rows("card_reward_rule")
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| row_i64(r, "account_id") == Some(account_id))
                .filter_map(|r| row_i64(&r, "id"))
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
                let id = row_req_i64(&ins, "card_reward_rule", "id")?;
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
            enrich_cards_in_txn(&tx, &ctx, today, as_of, accounts, acc_names, acc_autopay)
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
            let rows =
                enrich_cards_in_txn(&tx, &ctx, today, as_of, accounts, acc_names, acc_autopay)?;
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

            let _write_guard = self.backup_gate.enter_write();
            let today = self.today()?;
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let acc = tx
                .get_by_pk("account", &Value::from(req.account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {} not found", req.account_id)))?;
            if !is_cash_kind(row_str(&acc, "kind").unwrap_or_default()) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let new_acc_num = clean_opt_ref(req.account_number.as_deref());
            let new_mbr_num = clean_opt_ref(req.member_number.as_deref());

            let is_update = tx
                .get_by_pk("cash_account_extras", &Value::from(req.account_id))
                .map_err(map_kit_err)?
                .is_some();
            let mut fields = Map::new();
            if !is_update {
                fields.insert("account_id".to_string(), Value::from(req.account_id));
            }
            apply_secret_field(
                &mut fields,
                "account_number",
                new_acc_num.as_deref(),
                req.clear_account_number,
                is_update,
            );
            apply_secret_field(
                &mut fields,
                "member_number",
                new_mbr_num.as_deref(),
                req.clear_member_number,
                is_update,
            );

            fields.insert("apy_bps".to_string(), req.apy_bps.map_or(Value::Null, Value::from));
            fields.insert(
                "routing_number".to_string(),
                clean_opt_ref(req.routing_number.as_deref()).map_or(Value::Null, Value::from),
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
                clean_opt_ref(req.fee_waived_when.as_deref()).map_or(Value::Null, Value::from),
            );
            fields.insert(
                "direct_deposit_req".to_string(),
                clean_opt_ref(req.direct_deposit_req.as_deref()).map_or(Value::Null, Value::from),
            );
            fields.insert(
                "overdraft_limit".to_string(),
                req.overdraft_limit.map_or(Value::Null, Value::from),
            );
            fields.insert(
                "promo_text".to_string(),
                clean_opt_ref(req.promo_text.as_deref()).map_or(Value::Null, Value::from),
            );
            fields.insert(
                "promo_ends_on".to_string(),
                req.promo_ends_on
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            fields.insert(
                "atm_rebate".to_string(),
                clean_opt_ref(req.atm_rebate.as_deref()).map_or(Value::Null, Value::from),
            );

            let saved_extras = if is_update {
                tx.update("cash_account_extras", &Value::from(req.account_id), fields)
                    .map_err(map_kit_err)?
            } else {
                tx.insert("cash_account_extras", fields)
                    .map_err(map_kit_err)?
            };

            let next_last4 = if let Some(explicit) = clean_opt_ref(req.last4.as_deref()) {
                Some(Some(explicit))
            } else if req.clear_account_number {
                Some(None)
            } else {
                new_acc_num.as_deref().and_then(derive_last4).map(Some)
            };
            let updated_acc = if let Some(last4_opt) = next_last4 {
                let mut acc_patch = Map::new();
                acc_patch.insert(
                    "last4".to_string(),
                    last4_opt.as_deref().map_or(Value::Null, Value::from),
                );
                tx.update("account", &Value::from(req.account_id), acc_patch)
                    .map_err(map_kit_err)?
            } else {
                acc
            };

            let obs = self.cached_observations_in_exclusive_tx(&tx)?;
            let scales = self.cached_currency_scales_in_txn(&tx)?;
            let account_row =
                build_single_account_row_in_txn(&tx, &updated_acc, &obs, &scales, today)?;
            let cash_row = build_cash_account_row_from_extras(account_row, Some(&saved_extras))?;
            tx.commit().map_err(map_kit_err)?;
            Ok(cash_row)
        }

        /// Atomically patches cash-account extras inside one write transaction.
        ///
        /// Works for open, closed, and business cash accounts (`checking`, `savings`, `cash`,
        /// `gift_card`).
        pub fn patch_cash_account_extras(
            &mut self,
            req: PatchCashExtras,
        ) -> Result<CashAccountRow, BookError> {
            let account_id = req.account_id;
            let clear_account_number = req.clear_account_number;
            let clear_member_number = req.clear_member_number;
            let _write_guard = self.backup_gate.enter_write();
            let today = self.today()?;
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let acc = tx
                .get_by_pk("account", &Value::from(account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;
            if !is_cash_kind(row_str(&acc, "kind").unwrap_or_default()) {
                return Err(validation_err());
            }

            let existing = tx
                .get_by_pk("cash_account_extras", &Value::from(account_id))
                .map_err(map_kit_err)?;
            let ex = existing.as_ref();
            let is_update = ex.is_some();

            let apy_bps = resolve_opt_i64(req.apy_bps, existing_i64(ex, "apy_bps"));
            let min_balance_waive_fee = resolve_opt_i64(
                req.min_balance_waive_fee,
                existing_i64(ex, "min_balance_waive_fee"),
            );
            let monthly_fee = resolve_opt_i64(req.monthly_fee, existing_i64(ex, "monthly_fee"));
            let overdraft_limit =
                resolve_opt_i64(req.overdraft_limit, existing_i64(ex, "overdraft_limit"));
            validate_nonneg_all(&[apy_bps, min_balance_waive_fee, monthly_fee, overdraft_limit])?;

            let routing_number =
                resolve_opt_text(req.routing_number, existing_text(ex, "routing_number"));
            let fee_waived_when =
                resolve_opt_text(req.fee_waived_when, existing_text(ex, "fee_waived_when"));
            let direct_deposit_req = resolve_opt_text(
                req.direct_deposit_req,
                existing_text(ex, "direct_deposit_req"),
            );
            let promo_text = resolve_opt_text(req.promo_text, existing_text(ex, "promo_text"));
            let promo_ends_on =
                resolve_opt_date(req.promo_ends_on, existing_date(ex, "promo_ends_on")?);
            let atm_rebate = resolve_opt_text(req.atm_rebate, existing_text(ex, "atm_rebate"));

            let new_acc_num = clean_opt(req.account_number);
            let new_mbr_num = clean_opt(req.member_number);
            let next_last4 =
                resolve_account_last4(req.last4, clear_account_number, new_acc_num.as_deref());

            let mut fields = Map::new();
            if !is_update {
                fields.insert("account_id".to_string(), Value::from(account_id));
            }
            apply_secret_field(
                &mut fields,
                "account_number",
                new_acc_num.as_deref(),
                clear_account_number,
                is_update,
            );
            apply_secret_field(
                &mut fields,
                "member_number",
                new_mbr_num.as_deref(),
                clear_member_number,
                is_update,
            );
            put_opt_i64(&mut fields, "apy_bps", apy_bps);
            put_opt_str(&mut fields, "routing_number", routing_number);
            put_opt_i64(&mut fields, "min_balance_waive_fee", min_balance_waive_fee);
            put_opt_i64(&mut fields, "monthly_fee", monthly_fee);
            put_opt_str(&mut fields, "fee_waived_when", fee_waived_when);
            put_opt_str(&mut fields, "direct_deposit_req", direct_deposit_req);
            put_opt_i64(&mut fields, "overdraft_limit", overdraft_limit);
            put_opt_str(&mut fields, "promo_text", promo_text);
            put_opt_date(&mut fields, "promo_ends_on", promo_ends_on);
            put_opt_str(&mut fields, "atm_rebate", atm_rebate);

            let saved_extras = if is_update {
                tx.update("cash_account_extras", &Value::from(account_id), fields)
                    .map_err(map_kit_err)?
            } else {
                tx.insert("cash_account_extras", fields)
                    .map_err(map_kit_err)?
            };
            let updated_acc = write_account_last4(&mut tx, account_id, next_last4, acc)?;

            let obs = self.cached_observations_in_exclusive_tx(&tx)?;
            let scales = self.cached_currency_scales_in_txn(&tx)?;
            let account_row =
                build_single_account_row_in_txn(&tx, &updated_acc, &obs, &scales, today)?;
            let cash_row = build_cash_account_row_from_extras(account_row, Some(&saved_extras))?;
            tx.commit().map_err(map_kit_err)?;
            Ok(cash_row)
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

    fn normalize_allowed_kinds(
        filter: &mut RegisterFilter,
        default_kinds: &[&str],
        is_allowed: impl Fn(&str) -> bool,
    ) {
        let effective_kinds: Vec<String> = match filter.kinds.take() {
            None => default_kinds.iter().map(|s| (*s).to_string()).collect(),
            Some(kinds) => kinds.into_iter().filter(|k| is_allowed(k)).collect(),
        };
        filter.kinds = Some(effective_kinds);
    }

    fn normalize_retirement_education_kinds(filter: &mut RegisterFilter) {
        normalize_allowed_kinds(
            filter,
            RETIREMENT_EDUCATION_KINDS,
            is_retirement_or_education_kind,
        );
    }

    fn normalize_card_kinds(filter: &mut RegisterFilter) {
        normalize_allowed_kinds(filter, CARD_KINDS, is_card_kind);
    }

    fn normalize_cash_kinds(filter: &mut RegisterFilter) {
        normalize_allowed_kinds(filter, CASH_KINDS, is_cash_kind);
    }

    fn capture_card_account_meta(
        row: &Row,
        acc_names: &mut HashMap<i64, String>,
        acc_autopay: &mut HashMap<i64, (Option<String>, Option<i64>)>,
    ) {
        if let Some(id) = row_i64(row, "id") {
            if let Some(name) = row_str(row, "name") {
                acc_names.insert(id, name.to_string());
            }
            if row_str(row, "kind").is_some_and(is_card_kind) {
                acc_autopay.insert(
                    id,
                    (row_opt_str(row, "autopay_kind"), row_i64(row, "pay_from_account_id")),
                );
            }
        }
    }

    fn capture_ret_edu_account_meta(
        row: &Row,
        ctx: &AccountRowContext,
        out: &mut Vec<(i64, String, Option<String>, Option<i64>)>,
    ) {
        let Some(kind) = row_str(row, "kind") else {
            return;
        };
        if !is_retirement_or_education_kind(kind) {
            return;
        }
        let Some(id) = row_i64(row, "id") else {
            return;
        };
        let subtype = row_opt_str(row, "subtype");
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
        let mut subtypes: HashMap<String, HashMap<String, (i64, String)>> = HashMap::new();
        for row in tx.all_rows("account_subtype").map_err(map_kit_err)? {
            if let (Some(id), Some(kind), Some(code), Some(label)) = (
                row_i64(&row, "id"),
                row_str(&row, "account_kind"),
                row_str(&row, "code"),
                row_str(&row, "label"),
            ) {
                subtypes
                    .entry(kind.to_string())
                    .or_default()
                    .insert(code.to_string(), (id, label.to_string()));
            }
        }

        let mut details: HashMap<i64, (bool, Option<i64>, bool)> = HashMap::new();
        for row in tx
            .all_rows("retirement_education_detail")
            .map_err(map_kit_err)?
        {
            let Some(acc_id) = row_i64(&row, "account_id") else {
                continue;
            };
            let has_num = row_has_nonempty_str(&row, "account_number");
            let custodian = row_i64(&row, "custodian_person_id");
            let accepts_emp = row_bool(&row, "accepts_employer_contributions");
            details.insert(acc_id, (has_num, custodian, accepts_emp));
        }

        let mut beneficiaries_by_acc: HashMap<i64, Vec<BeneficiaryRecord>> = HashMap::new();
        for row in tx.all_rows("account_beneficiary").map_err(map_kit_err)? {
            let (Some(id), Some(acc_id), Some(pid)) = (
                row_i64(&row, "id"),
                row_i64(&row, "account_id"),
                row_i64(&row, "person_id"),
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
                    percent_bps: row_i64(&row, "percent_bps"),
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
            let subtype_meta = account.subtype.as_deref().and_then(|code| {
                subtypes
                    .get(account.kind.as_str())
                    .and_then(|by_code| by_code.get(code))
            });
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

    type CardChildRecords = (
        Vec<CardPriorProductRecord>,
        Vec<CardAuthorizedUserRecord>,
        Vec<CardRewardRuleRecord>,
    );

    fn load_card_children(
        tx: &Transaction<'_>,
        account_id: i64,
    ) -> Result<CardChildRecords, BookError> {
        let mut prior_products = Vec::new();
        for row in tx.all_rows("card_prior_product").map_err(map_kit_err)? {
            if row_i64(&row, "account_id") != Some(account_id) {
                continue;
            }
            if let (Some(id), Some(changed_on)) =
                (row_i64(&row, "id"), parse_row_date(&row, "changed_on")?)
            {
                prior_products.push(CardPriorProductRecord {
                    id,
                    account_id,
                    changed_on,
                    prior_name: row_str_or_empty(&row, "prior_name"),
                });
            }
        }
        prior_products.sort_by_key(|r| (r.changed_on, r.id));

        let mut authorized_users = Vec::new();
        for row in tx.all_rows("card_authorized_user").map_err(map_kit_err)? {
            if row_i64(&row, "account_id") != Some(account_id) {
                continue;
            }
            if let (Some(id), Some(pid)) = (row_i64(&row, "id"), row_i64(&row, "person_id")) {
                let person_name = tx
                    .get_by_pk("person", &Value::from(pid))
                    .map_err(map_kit_err)?
                    .map(|p| row_str_or_empty(&p, "preferred_name"))
                    .unwrap_or_default();
                authorized_users.push(CardAuthorizedUserRecord {
                    id,
                    account_id,
                    person_id: pid,
                    person_name,
                });
            }
        }
        authorized_users.sort_by_cached_key(|a| (a.person_name.to_lowercase(), a.id));

        let mut reward_rules = Vec::new();
        for row in tx.all_rows("card_reward_rule").map_err(map_kit_err)? {
            if row_i64(&row, "account_id") != Some(account_id) {
                continue;
            }
            if let Some(id) = row_i64(&row, "id") {
                reward_rules.push(CardRewardRuleRecord {
                    id,
                    account_id,
                    category: row_str_or_empty(&row, "category"),
                    rate_bps: row_i64(&row, "rate_bps").unwrap_or(0),
                    cap_amount: row_i64(&row, "cap_amount"),
                    ends_on: parse_row_date(&row, "ends_on")?,
                });
            }
        }
        reward_rules.sort_by_cached_key(|a| (a.category.to_lowercase(), a.id));
        Ok((prior_products, authorized_users, reward_rules))
    }

    #[allow(clippy::too_many_arguments)]
    fn build_card_row_from_parts(
        account: crate::AccountRow,
        extras: Option<&Row>,
        today: crate::time::Date,
        autopay_kind: Option<String>,
        pay_from_account_id: Option<i64>,
        pay_from_account_name: Option<String>,
        debit_draws_from_account_name: Option<String>,
        prior_products: Vec<CardPriorProductRecord>,
        authorized_users: Vec<CardAuthorizedUserRecord>,
        reward_rules: Vec<CardRewardRuleRecord>,
        loyalty: Option<&crate::loyalty::CardLoyaltySummary>,
    ) -> Result<CardRow, BookError> {
        let loyalty_program_id = loyalty.map(|l| l.program_id);
        let loyalty_program_name = loyalty.map(|l| l.program_name.clone());
        let loyalty_program_unit = loyalty.map(|l| l.unit.clone());
        let loyalty_points_balance = loyalty.and_then(|l| l.balance);
        let loyalty_program_version = loyalty.map(|l| l.version);

        if let Some(ex) = extras {
            let status = row_str(ex, "signup_bonus_status")
                .unwrap_or("not_applicable")
                .to_string();
            let deadline = parse_row_date(ex, "signup_bonus_deadline")?;
            let urgent = signup_bonus_highlight(&status, deadline, today);
            let days_left = deadline.map(|d| d.days_since(today));
            let debit_id = row_i64(ex, "debit_draws_from_account_id");
            Ok(CardRow {
                has_full_number: row_has_nonempty_str(ex, "full_number"),
                has_expiration: row_has_nonempty_str(ex, "expiration"),
                has_cvv: row_has_nonempty_str(ex, "cvv"),
                has_pin: row_has_nonempty_str(ex, "pin"),
                network: row_opt_str(ex, "network"),
                product: row_opt_str(ex, "product"),
                annual_fee_due_on: parse_row_date(ex, "annual_fee_due_on")?,
                promo_apr_ends_on: parse_row_date(ex, "promo_apr_ends_on")?,
                payoff_payment_amount: row_i64(ex, "payoff_payment_amount"),
                payoff_cadence: row_opt_str(ex, "payoff_cadence"),
                payoff_target_date: parse_row_date(ex, "payoff_target_date")?,
                signup_bonus_status: status,
                signup_bonus_spend_required: row_i64(ex, "signup_bonus_spend_required"),
                signup_bonus_spend_so_far: row_i64(ex, "signup_bonus_spend_so_far"),
                signup_bonus_deadline: deadline,
                signup_bonus_reward_text: row_opt_str(ex, "signup_bonus_reward_text"),
                signup_bonus_urgent: urgent,
                signup_bonus_days_left: days_left,
                autopay_kind,
                autopay_day: row_i64(ex, "autopay_day"),
                pay_from_account_id,
                pay_from_account_name,
                debit_draws_from_account_id: debit_id,
                debit_draws_from_account_name,
                prior_products,
                authorized_users,
                reward_rules,
                loyalty_program_id,
                loyalty_program_name,
                loyalty_program_unit,
                loyalty_points_balance,
                loyalty_program_version,
                account,
            })
        } else {
            Ok(CardRow {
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
                prior_products,
                authorized_users,
                reward_rules,
                loyalty_program_id,
                loyalty_program_name,
                loyalty_program_unit,
                loyalty_points_balance,
                loyalty_program_version,
                account,
            })
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn enrich_cards_in_txn(
        tx: &Transaction<'_>,
        ctx: &AccountRowContext,
        today: crate::time::Date,
        as_of: crate::time::Date,
        accounts: Vec<crate::AccountRow>,
        acc_names: HashMap<i64, String>,
        mut acc_autopay: HashMap<i64, (Option<String>, Option<i64>)>,
    ) -> Result<Vec<CardRow>, BookError> {
        if accounts.is_empty() {
            return Ok(Vec::new());
        }
        let mut extras: HashMap<i64, Row> = HashMap::new();
        for row in tx.all_rows("card_extras").map_err(map_kit_err)? {
            if let Some(id) = row_i64(&row, "account_id") {
                extras.insert(id, row);
            }
        }

        let mut priors_by_acc: HashMap<i64, Vec<CardPriorProductRecord>> = HashMap::new();
        for row in tx.all_rows("card_prior_product").map_err(map_kit_err)? {
            let (Some(id), Some(acc_id)) = (row_i64(&row, "id"), row_i64(&row, "account_id"))
            else {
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
                        prior_name: row_str_or_empty(&row, "prior_name"),
                    });
            }
        }
        for list in priors_by_acc.values_mut() {
            list.sort_by_key(|r| (r.changed_on, r.id));
        }

        let mut auth_by_acc: HashMap<i64, Vec<CardAuthorizedUserRecord>> = HashMap::new();
        for row in tx.all_rows("card_authorized_user").map_err(map_kit_err)? {
            let (Some(id), Some(acc_id), Some(pid)) = (
                row_i64(&row, "id"),
                row_i64(&row, "account_id"),
                row_i64(&row, "person_id"),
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
            let (Some(id), Some(acc_id)) = (row_i64(&row, "id"), row_i64(&row, "account_id"))
            else {
                continue;
            };
            rules_by_acc
                .entry(acc_id)
                .or_default()
                .push(CardRewardRuleRecord {
                    id,
                    account_id: acc_id,
                    category: row_str_or_empty(&row, "category"),
                    rate_bps: row_i64(&row, "rate_bps").unwrap_or(0),
                    cap_amount: row_i64(&row, "cap_amount"),
                    ends_on: parse_row_date(&row, "ends_on")?,
                });
        }
        for list in rules_by_acc.values_mut() {
            list.sort_by_cached_key(|a| (a.category.to_lowercase(), a.id));
        }

        let loyalty_by_acc = crate::loyalty::linked_loyalty_by_account_in_txn(tx, as_of)?;

        let mut out = Vec::with_capacity(accounts.len());
        for account in accounts {
            let acc_id = account.id;
            let (autopay_kind, pay_from_account_id) =
                acc_autopay.remove(&acc_id).unwrap_or((None, None));
            let pay_from_account_name =
                pay_from_account_id.and_then(|aid| acc_names.get(&aid).cloned());
            let ex = extras.get(&acc_id);
            let debit_draws_from_account_name = ex
                .and_then(|r| row_i64(r, "debit_draws_from_account_id"))
                .and_then(|did| acc_names.get(&did).cloned());
            out.push(build_card_row_from_parts(
                account,
                ex,
                today,
                autopay_kind,
                pay_from_account_id,
                pay_from_account_name,
                debit_draws_from_account_name,
                priors_by_acc.remove(&acc_id).unwrap_or_default(),
                auth_by_acc.remove(&acc_id).unwrap_or_default(),
                rules_by_acc.remove(&acc_id).unwrap_or_default(),
                loyalty_by_acc.get(&acc_id),
            )?);
        }
        Ok(out)
    }

    fn build_cash_account_row_from_extras(
        account: crate::AccountRow,
        extras: Option<&Row>,
    ) -> Result<CashAccountRow, BookError> {
        if let Some(ex) = extras {
            Ok(CashAccountRow {
                apy_bps: row_i64(ex, "apy_bps"),
                has_account_number: row_has_nonempty_str(ex, "account_number"),
                has_member_number: row_has_nonempty_str(ex, "member_number"),
                routing_number: row_opt_str(ex, "routing_number"),
                min_balance_waive_fee: row_i64(ex, "min_balance_waive_fee"),
                monthly_fee: row_i64(ex, "monthly_fee"),
                fee_waived_when: row_opt_str(ex, "fee_waived_when"),
                direct_deposit_req: row_opt_str(ex, "direct_deposit_req"),
                overdraft_limit: row_i64(ex, "overdraft_limit"),
                promo_text: row_opt_str(ex, "promo_text"),
                promo_ends_on: parse_row_date(ex, "promo_ends_on")?,
                atm_rebate: row_opt_str(ex, "atm_rebate"),
                account,
            })
        } else {
            Ok(CashAccountRow {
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
            })
        }
    }

    fn enrich_cash_accounts_in_txn(
        tx: &Transaction<'_>,
        accounts: Vec<crate::AccountRow>,
    ) -> Result<Vec<CashAccountRow>, BookError> {
        if accounts.is_empty() {
            return Ok(Vec::new());
        }
        let mut extras: HashMap<i64, Row> = HashMap::new();
        for row in tx.all_rows("cash_account_extras").map_err(map_kit_err)? {
            if let Some(id) = row_i64(&row, "account_id") {
                extras.insert(id, row);
            }
        }

        let mut out = Vec::with_capacity(accounts.len());
        for account in accounts {
            let acc_id = account.id;
            out.push(build_cash_account_row_from_extras(account, extras.get(&acc_id))?);
        }
        Ok(out)
    }
}

#[cfg(feature = "engine")]
pub(crate) use engine_accounts::seed_account_subtypes_in_txn;
