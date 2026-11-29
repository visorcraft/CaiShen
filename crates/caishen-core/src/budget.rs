use std::fmt;

use serde::{Deserialize, Serialize};

use crate::money::{monthly_share, Cadence, MoneyError};
use crate::time::Date;

/// Returns whether an employment counts for the selected month.
///
/// Counts at the full monthly share whenever `hired_on <= month_end` and `ended_on` is empty
/// or on or after `month_start` (no proration).
pub fn employment_counts(
    hired_on: Date,
    ended_on: Option<Date>,
    month_start: Date,
    month_end: Date,
) -> bool {
    hired_on <= month_end && ended_on.is_none_or(|end| end >= month_start)
}

/// Returns whether a budget line prepaid through `prepaid_through` drops out of the selected
/// month's bills total.
///
/// Drops out only when `prepaid_through` is on or after `month_end`.
pub fn prepaid_skips_month(prepaid_through: Date, month_end: Date) -> bool {
    prepaid_through >= month_end
}

/// Converts a stored cadence string (plus optional `times_per_year` for `"times_per_year"`) into a
/// [`Cadence`] value (`SPEC.md` section 13).
pub fn cadence_from_str(cadence: &str, times_per_year: Option<i64>) -> Option<Cadence> {
    match cadence {
        "weekly" => Some(Cadence::Weekly),
        "biweekly" => Some(Cadence::TimesPerYear(26)),
        "semimonthly" => Some(Cadence::TimesPerYear(24)),
        "monthly" => Some(Cadence::Monthly),
        "quarterly" => Some(Cadence::Quarterly),
        "yearly" | "annual" => Some(Cadence::Yearly),
        "times_per_year" => {
            let n = times_per_year?;
            if !(1..=366).contains(&n) {
                return None;
            }
            Some(Cadence::TimesPerYear(n as u32))
        }
        _ => None,
    }
}

/// Computes the monthly share of `amount_minor` for a named cadence string, rounded once half away
/// from zero (`SPEC.md` section 13).
pub fn cadence_monthly_share(
    amount_minor: i64,
    cadence: &str,
    times_per_year: Option<i64>,
) -> Result<i64, MoneyError> {
    let parsed = cadence_from_str(cadence, times_per_year).ok_or(MoneyError::BadRatio)?;
    monthly_share(amount_minor, parsed)
}

/// Input for creating a utility or subscription service record (`SPEC.md` section 13).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewService {
    pub name: String,
    pub provider_name: String,
    pub account_number: Option<String>,
    pub last4: Option<String>,
    pub login_url: Option<String>,
    pub login_username: Option<String>,
    pub service_address: Option<String>,
    pub property_id: Option<i64>,
    pub started_on: Option<Date>,
    pub rate_text: Option<String>,
    pub rate_detail: Option<String>,
    pub rate_numeric_bps: Option<i64>,
    pub rate_lock_ends_on: Option<Date>,
    pub autopay: bool,
    pub pay_from_account_id: Option<i64>,
    pub autopay_day: Option<i64>,
    pub prepaid_through: Option<Date>,
    pub url: Option<String>,
    pub notes: Option<String>,
}

impl fmt::Debug for NewService {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("NewService")
            .field("name", &self.name)
            .field("provider_name", &self.provider_name)
            .field(
                "account_number",
                &self.account_number.as_ref().map(|_| "[REDACTED]"),
            )
            .field("last4", &self.last4)
            .field("login_url", &self.login_url)
            .field("login_username", &self.login_username)
            .field("service_address", &self.service_address)
            .field("property_id", &self.property_id)
            .field("started_on", &self.started_on)
            .field("rate_text", &self.rate_text)
            .field("rate_detail", &self.rate_detail)
            .field("rate_numeric_bps", &self.rate_numeric_bps)
            .field("rate_lock_ends_on", &self.rate_lock_ends_on)
            .field("autopay", &self.autopay)
            .field("pay_from_account_id", &self.pay_from_account_id)
            .field("autopay_day", &self.autopay_day)
            .field("prepaid_through", &self.prepaid_through)
            .field("url", &self.url)
            .field("notes", &self.notes)
            .finish()
    }
}

/// Input for updating a service record with optimistic concurrency (`expected_version`).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateService {
    pub id: i64,
    pub expected_version: i64,
    pub name: String,
    pub provider_name: String,
    pub account_number: Option<String>,
    pub clear_account_number: bool,
    pub last4: Option<String>,
    pub login_url: Option<String>,
    pub login_username: Option<String>,
    pub service_address: Option<String>,
    pub property_id: Option<i64>,
    pub started_on: Option<Date>,
    pub rate_text: Option<String>,
    pub rate_detail: Option<String>,
    pub rate_numeric_bps: Option<i64>,
    pub rate_lock_ends_on: Option<Date>,
    pub autopay: bool,
    pub pay_from_account_id: Option<i64>,
    pub autopay_day: Option<i64>,
    pub prepaid_through: Option<Date>,
    pub url: Option<String>,
    pub notes: Option<String>,
}

impl fmt::Debug for UpdateService {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("UpdateService")
            .field("id", &self.id)
            .field("expected_version", &self.expected_version)
            .field("name", &self.name)
            .field("provider_name", &self.provider_name)
            .field(
                "account_number",
                &self.account_number.as_ref().map(|_| "[REDACTED]"),
            )
            .field("clear_account_number", &self.clear_account_number)
            .field("last4", &self.last4)
            .field("login_url", &self.login_url)
            .field("login_username", &self.login_username)
            .field("service_address", &self.service_address)
            .field("property_id", &self.property_id)
            .field("started_on", &self.started_on)
            .field("rate_text", &self.rate_text)
            .field("rate_detail", &self.rate_detail)
            .field("rate_numeric_bps", &self.rate_numeric_bps)
            .field("rate_lock_ends_on", &self.rate_lock_ends_on)
            .field("autopay", &self.autopay)
            .field("pay_from_account_id", &self.pay_from_account_id)
            .field("autopay_day", &self.autopay_day)
            .field("prepaid_through", &self.prepaid_through)
            .field("url", &self.url)
            .field("notes", &self.notes)
            .finish()
    }
}

/// Materialized non-secret row for a utility or subscription service (`SPEC.md` section 13).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ServiceRow {
    pub id: i64,
    pub name: String,
    pub provider_name: String,
    pub institution_id: Option<i64>,
    pub has_account_number: bool,
    pub last4: Option<String>,
    pub login_id: Option<i64>,
    pub login_username: Option<String>,
    pub login_url: Option<String>,
    pub service_address: Option<String>,
    pub property_id: Option<i64>,
    pub property_nickname: Option<String>,
    pub started_on: Option<Date>,
    pub rate_text: Option<String>,
    pub rate_detail: Option<String>,
    pub rate_numeric_bps: Option<i64>,
    pub rate_lock_ends_on: Option<Date>,
    pub autopay: bool,
    pub pay_from_account_id: Option<i64>,
    pub pay_from_account_name: Option<String>,
    pub autopay_day: Option<i64>,
    pub prepaid_through: Option<Date>,
    pub url: Option<String>,
    pub notes: Option<String>,
    pub version: i64,
}

/// Input for creating a budget line (`SPEC.md` section 13).
///
/// Notice this does NOT accept a `payoff_target_date`; card and loan payoff lines read the target
/// date live from the linked card or loan record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewBudgetLine {
    pub name: String,
    pub amount: i64,
    pub amount_kind: String,
    pub cadence: String,
    pub times_per_year: Option<i64>,
    pub due_rule_kind: Option<String>,
    pub due_day: Option<i64>,
    pub due_date: Option<Date>,
    pub pay_from_account_id: Option<i64>,
    pub autopay: bool,
    pub url: Option<String>,
    pub category: String,
    pub tag: Option<String>,
    pub included: bool,
    pub prepaid_through: Option<Date>,
    pub link_kind: Option<String>,
    pub linked_account_id: Option<i64>,
    pub linked_property_id: Option<i64>,
    pub linked_service_id: Option<i64>,
    pub linked_policy_ids: Vec<i64>,
    pub linked_tax_year: Option<i32>,
    pub notes: Option<String>,
}

/// Input for updating an existing budget line with optimistic concurrency (`expected_version`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateBudgetLine {
    pub id: i64,
    pub expected_version: i64,
    pub name: String,
    pub amount: i64,
    pub amount_kind: String,
    pub cadence: String,
    pub times_per_year: Option<i64>,
    pub due_rule_kind: Option<String>,
    pub due_day: Option<i64>,
    pub due_date: Option<Date>,
    pub pay_from_account_id: Option<i64>,
    pub autopay: bool,
    pub url: Option<String>,
    pub category: String,
    pub tag: Option<String>,
    pub included: bool,
    pub prepaid_through: Option<Date>,
    pub link_kind: Option<String>,
    pub linked_account_id: Option<i64>,
    pub linked_property_id: Option<i64>,
    pub linked_service_id: Option<i64>,
    pub linked_policy_ids: Vec<i64>,
    pub linked_tax_year: Option<i32>,
    pub notes: Option<String>,
}

/// Materialized row for the Budget bill grid, evaluated for a selected `(year, month)`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BudgetLineRow {
    pub id: i64,
    pub name: String,
    pub amount: i64,
    pub amount_kind: String,
    pub cadence: String,
    pub times_per_year: Option<i64>,
    pub monthly_share_minor: i64,
    pub effective_monthly_minor: i64,
    pub due_rule_kind: Option<String>,
    pub due_day: Option<i64>,
    pub due_date: Option<Date>,
    pub pay_from_account_id: Option<i64>,
    pub pay_from_account_name: Option<String>,
    pub autopay: bool,
    pub url: Option<String>,
    pub category: String,
    pub tag: Option<String>,
    pub included: bool,
    pub prepaid_through: Option<Date>,
    pub effective_prepaid_through: Option<Date>,
    pub prepaid_skips_this_month: bool,
    pub link_kind: Option<String>,
    pub linked_account_id: Option<i64>,
    pub linked_property_id: Option<i64>,
    pub linked_service_id: Option<i64>,
    pub linked_policy_ids: Vec<i64>,
    pub linked_tax_year: Option<i32>,
    pub source_label: Option<String>,
    pub source_amount_minor: Option<i64>,
    pub source_cadence: Option<String>,
    pub source_monthly_minor: Option<i64>,
    pub source_differs: bool,
    pub payoff_target_date: Option<Date>,
    pub linked_service_started_on: Option<Date>,
    pub linked_service_rate_text: Option<String>,
    pub linked_service_rate_lock_ends_on: Option<Date>,
    pub tax_remaining_due_minor: Option<i64>,
    pub tax_months_left: Option<i64>,
    pub notes: Option<String>,
    pub version: i64,
}

/// Input entry for an ordered payroll deposit split (`SPEC.md` section 13).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PayrollSplitInput {
    pub account_id: i64,
    pub split_kind: String,
    pub amount_or_bps: Option<i64>,
}

/// Stored ordered payroll deposit split row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PayrollSplitRecord {
    pub id: i64,
    pub employment_id: i64,
    pub position: i64,
    pub account_id: i64,
    pub account_name: String,
    pub split_kind: String,
    pub amount_or_bps: Option<i64>,
}

/// Input for creating an employment record (`SPEC.md` section 13).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewEmployment {
    pub person_id: i64,
    pub employer_name: String,
    pub job_title: Option<String>,
    pub hired_on: Date,
    pub ended_on: Option<Date>,
    pub work_phone: Option<String>,
    pub work_address: Option<String>,
    pub pay_amount: i64,
    pub pay_cadence: String,
    pub pay_times_per_year: Option<i64>,
    pub pay_basis: String,
    pub included: bool,
    pub payroll_url: Option<String>,
    pub retirement_plan_url: Option<String>,
    pub employee_deferral_bps: Option<i64>,
    pub retirement_account_id: Option<i64>,
    pub match_description: Option<String>,
    pub match_percent_bps: Option<i64>,
    pub annual_match_cap: Option<i64>,
    pub notes: Option<String>,
}

/// Input for updating an employment record with optimistic concurrency (`expected_version`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateEmployment {
    pub id: i64,
    pub expected_version: i64,
    pub person_id: i64,
    pub employer_name: String,
    pub job_title: Option<String>,
    pub hired_on: Date,
    pub ended_on: Option<Date>,
    pub work_phone: Option<String>,
    pub work_address: Option<String>,
    pub pay_amount: i64,
    pub pay_cadence: String,
    pub pay_times_per_year: Option<i64>,
    pub pay_basis: String,
    pub included: bool,
    pub payroll_url: Option<String>,
    pub retirement_plan_url: Option<String>,
    pub employee_deferral_bps: Option<i64>,
    pub retirement_account_id: Option<i64>,
    pub match_description: Option<String>,
    pub match_percent_bps: Option<i64>,
    pub annual_match_cap: Option<i64>,
    pub notes: Option<String>,
}

/// Materialized employment row evaluated for a selected month.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EmploymentRow {
    pub id: i64,
    pub person_id: i64,
    pub person_name: String,
    pub employer_name: String,
    pub job_title: Option<String>,
    pub hired_on: Date,
    pub ended_on: Option<Date>,
    pub work_phone: Option<String>,
    pub work_address: Option<String>,
    pub pay_amount: i64,
    pub pay_cadence: String,
    pub pay_times_per_year: Option<i64>,
    pub pay_basis: String,
    pub included: bool,
    pub monthly_share_minor: i64,
    pub counts_this_month: bool,
    pub effective_monthly_minor: i64,
    pub payroll_url: Option<String>,
    pub retirement_plan_url: Option<String>,
    pub employee_deferral_bps: Option<i64>,
    pub retirement_account_id: Option<i64>,
    pub retirement_account_name: Option<String>,
    pub match_description: Option<String>,
    pub match_percent_bps: Option<i64>,
    pub annual_match_cap: Option<i64>,
    pub notes: Option<String>,
    pub version: i64,
    pub splits: Vec<PayrollSplitRecord>,
}

/// Input for creating a non-paycheck income line (`SPEC.md` section 13).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewIncomeLine {
    pub name: String,
    pub person_id: Option<i64>,
    pub amount: i64,
    pub cadence: String,
    pub times_per_year: Option<i64>,
    pub included: bool,
    pub notes: Option<String>,
}

/// Input for updating a non-paycheck income line with optimistic concurrency (`expected_version`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateIncomeLine {
    pub id: i64,
    pub expected_version: i64,
    pub name: String,
    pub person_id: Option<i64>,
    pub amount: i64,
    pub cadence: String,
    pub times_per_year: Option<i64>,
    pub included: bool,
    pub notes: Option<String>,
}

/// Materialized non-paycheck income line row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IncomeLineRow {
    pub id: i64,
    pub name: String,
    pub person_id: Option<i64>,
    pub person_name: Option<String>,
    pub amount: i64,
    pub cadence: String,
    pub times_per_year: Option<i64>,
    pub included: bool,
    pub monthly_share_minor: i64,
    pub effective_monthly_minor: i64,
    pub notes: Option<String>,
    pub version: i64,
}

/// Read-only housing fact panel row projected from `property` and linked home `policy`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HousingFactRow {
    pub property_id: i64,
    pub nickname: String,
    pub kind: String,
    pub hoa_amount: Option<i64>,
    pub hoa_cadence: Option<String>,
    pub hoa_monthly_minor: Option<i64>,
    pub property_tax_amount: Option<i64>,
    pub property_tax_cadence: Option<String>,
    pub property_tax_monthly_minor: Option<i64>,
    pub home_policy_id: Option<i64>,
    pub home_policy_carrier: Option<String>,
    pub home_policy_premium: Option<i64>,
    pub home_policy_cadence: Option<String>,
    pub home_policy_monthly_minor: Option<i64>,
}

/// Read-only tax-advantaged contribution fact panel row projected from retirement/education
/// accounts and linked budget lines (live YTD/limit/room fields populated by Commit 8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BudgetContributionFactRow {
    pub account_id: i64,
    pub account_name: String,
    pub account_kind: String,
    pub subtype: Option<String>,
    pub primary_owner_id: Option<i64>,
    pub primary_owner_name: Option<String>,
    pub planned_monthly_minor: i64,
    pub ytd_employee_minor: Option<i64>,
    pub annual_limit_minor: Option<i64>,
    pub shared_remaining_room_minor: Option<i64>,
    pub over_limit: bool,
}

/// One portal link gathered for the Budget links fact panel (`SPEC.md` section 13).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BudgetLinkItem {
    pub source_kind: String,
    pub source_id: i64,
    pub label: String,
    pub url: String,
}

/// Complete Budget screen view for a selected `(year, month)` (`SPEC.md` section 13).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BudgetView {
    pub year: i32,
    pub month: u8,
    pub month_start: Date,
    pub month_end: Date,
    pub income_monthly_minor: i64,
    pub bills_monthly_minor: i64,
    pub after_bills_monthly_minor: i64,
    pub spending_monthly_minor: i64,
    pub after_spending_monthly_minor: i64,
    pub annualized_income_minor: i64,
    pub annualized_bills_minor: i64,
    pub annualized_after_bills_minor: i64,
    pub annualized_spending_minor: i64,
    pub stated_annual_after_tax_income_minor: Option<i64>,
    pub budget_settings_version: i64,
    pub lines: Vec<BudgetLineRow>,
    pub employments: Vec<EmploymentRow>,
    pub income_lines: Vec<IncomeLineRow>,
    pub housing_facts: Vec<HousingFactRow>,
    pub services: Vec<ServiceRow>,
    pub contribution_facts: Vec<BudgetContributionFactRow>,
    pub links: Vec<BudgetLinkItem>,
}

#[cfg(feature = "engine")]
mod engine_budget {
    use std::collections::{BTreeSet, HashMap};

    use mongreldb_kit::{Row, Transaction};
    use serde_json::{Map, Value};

    use crate::accounts::{is_card_kind, is_cash_kind, is_retirement_or_education_kind};
    use crate::book::map_kit_err;
    use crate::money::round_half_away;
    use crate::row_util::{
        checked_i64, clean_opt, derive_last4, load_people_names, load_primary_owners, next_version,
        put_opt_date, put_opt_i64, put_opt_str, row_bool as get_bool, row_has_nonempty_str,
        row_i64 as get_i64, row_opt_date as get_date, row_opt_str as get_str, row_req_i64,
        row_str_or_empty, upsert_institution_by_name,
    };
    use crate::schema::{
        BUDGET_AMOUNT_KINDS, BUDGET_DUE_RULE_KINDS, BUDGET_LINE_TAGS, BUDGET_LINK_KINDS,
        PAYROLL_SPLIT_KINDS, PAY_BASIS_KINDS,
    };
    use crate::time::Date;
    use crate::{Book, BookError, ConstraintKind};

    use super::{
        cadence_from_str, cadence_monthly_share, employment_counts, prepaid_skips_month,
        BudgetContributionFactRow, BudgetLineRow, BudgetLinkItem, BudgetView, EmploymentRow,
        HousingFactRow, IncomeLineRow, NewBudgetLine, NewEmployment, NewIncomeLine, NewService,
        PayrollSplitInput, PayrollSplitRecord, ServiceRow, UpdateBudgetLine, UpdateEmployment,
        UpdateIncomeLine, UpdateService,
    };

    fn later_date(a: Option<Date>, b: Option<Date>) -> Option<Date> {
        match (a, b) {
            (Some(x), Some(y)) => Some(if x >= y { x } else { y }),
            (Some(x), None) => Some(x),
            (None, Some(y)) => Some(y),
            (None, None) => None,
        }
    }

    fn default_person_id_for_service(
        tx: &Transaction<'_>,
        property_id: Option<i64>,
    ) -> Result<Option<i64>, BookError> {
        if let Some(pid) = property_id {
            let mut owners: Vec<(i64, i64)> = tx
                .all_rows("property_owner")
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| get_i64(r, "property_id") == Some(pid))
                .filter_map(|r| {
                    Some((
                        get_i64(&r, "position").unwrap_or(0),
                        get_i64(&r, "person_id")?,
                    ))
                })
                .collect();
            owners.sort_unstable();
            if let Some((_, person_id)) = owners.first() {
                return Ok(Some(*person_id));
            }
        }
        let mut ids: Vec<i64> = tx
            .all_rows("person")
            .map_err(map_kit_err)?
            .into_iter()
            .filter_map(|r| get_i64(&r, "id"))
            .collect();
        ids.sort_unstable();
        Ok(ids.first().copied())
    }

    fn upsert_service_login(
        tx: &mut Transaction<'_>,
        existing_login_id: Option<i64>,
        institution_id: i64,
        property_id: Option<i64>,
        login_url: Option<String>,
        login_username: Option<String>,
    ) -> Result<Option<i64>, BookError> {
        let url = clean_opt(login_url);
        let username = clean_opt(login_username);
        if url.is_none() && username.is_none() {
            return Ok(existing_login_id);
        }

        if let Some(lid) = existing_login_id {
            let mut patch = Map::new();
            patch.insert("institution_id".to_string(), Value::from(institution_id));
            if let Some(u) = username {
                patch.insert("username".to_string(), Value::from(u));
            }
            put_opt_str(&mut patch, "url", url);
            tx.update("login", &Value::from(lid), patch)
                .map_err(map_kit_err)?;
            return Ok(Some(lid));
        }

        let Some(person_id) = default_person_id_for_service(tx, property_id)? else {
            return Ok(None);
        };
        let mut row = Map::new();
        row.insert("institution_id".to_string(), Value::from(institution_id));
        row.insert("person_id".to_string(), Value::from(person_id));
        row.insert(
            "username".to_string(),
            Value::from(username.unwrap_or_default()),
        );
        put_opt_str(&mut row, "url", url);
        let inserted = tx.insert("login", row).map_err(map_kit_err)?;
        Ok(get_i64(&inserted, "id"))
    }

    struct AccountInfo {
        name: String,
        kind: String,
        subtype: Option<String>,
        login_id: Option<i64>,
    }

    struct CardPayoffInfo {
        payment_amount: Option<i64>,
        cadence: Option<String>,
        target_date: Option<Date>,
    }

    struct LoanInfo {
        payment_amount: Option<i64>,
        payment_cadence: Option<String>,
        payoff_payment_amount: Option<i64>,
        payoff_cadence: Option<String>,
        payoff_target_date: Option<Date>,
    }

    struct PropertyInfo {
        id: i64,
        nickname: String,
        kind: String,
        acquired_on: Option<Date>,
        closed_on: Option<Date>,
        hoa_amount: Option<i64>,
        hoa_cadence: Option<String>,
        property_tax_amount: Option<i64>,
        property_tax_cadence: Option<String>,
        linked_policy_id: Option<i64>,
    }

    struct PolicyInfo {
        id: i64,
        policy_type: String,
        carrier_name: String,
        premium_amount: Option<i64>,
        premium_cadence: Option<String>,
        linked_property_id: Option<i64>,
        login_id: Option<i64>,
    }

    struct LoginInfo {
        username: String,
        url: Option<String>,
    }

    struct BudgetContext {
        people: HashMap<i64, String>,
        accounts: HashMap<i64, AccountInfo>,
        primary_owner_by_account: HashMap<i64, i64>,
        logins: HashMap<i64, LoginInfo>,
        card_payoffs: HashMap<i64, CardPayoffInfo>,
        loans: HashMap<i64, LoanInfo>,
        properties: HashMap<i64, PropertyInfo>,
        policies: HashMap<i64, PolicyInfo>,
        services: HashMap<i64, ServiceRow>,
        line_policies: HashMap<i64, Vec<i64>>,
        splits_by_employment: HashMap<i64, Vec<PayrollSplitRecord>>,
    }

    fn build_service_row(
        row: &Row,
        logins: &HashMap<i64, LoginInfo>,
        properties: &HashMap<i64, PropertyInfo>,
        accounts: &HashMap<i64, AccountInfo>,
    ) -> ServiceRow {
        let id = get_i64(row, "id").unwrap_or(0);
        let has_account_number = row_has_nonempty_str(row, "account_number");
        let login_id = get_i64(row, "login_id");
        let (login_username, login_url) = login_id
            .and_then(|lid| logins.get(&lid))
            .map(|l| {
                let uname = if l.username.is_empty() {
                    None
                } else {
                    Some(l.username.clone())
                };
                (uname, l.url.clone())
            })
            .unwrap_or((None, None));
        let property_id = get_i64(row, "property_id");
        let property_nickname = property_id
            .and_then(|pid| properties.get(&pid))
            .map(|p| p.nickname.clone());
        let pay_from_account_id = get_i64(row, "pay_from_account_id");
        let pay_from_account_name = pay_from_account_id
            .and_then(|aid| accounts.get(&aid))
            .map(|a| a.name.clone());

        ServiceRow {
            id,
            name: get_str(row, "name").unwrap_or_default(),
            provider_name: get_str(row, "provider_name").unwrap_or_default(),
            institution_id: get_i64(row, "institution_id"),
            has_account_number,
            last4: get_str(row, "last4"),
            login_id,
            login_username,
            login_url,
            service_address: get_str(row, "service_address"),
            property_id,
            property_nickname,
            started_on: get_date(row, "started_on"),
            rate_text: get_str(row, "rate_text"),
            rate_detail: get_str(row, "rate_detail"),
            rate_numeric_bps: get_i64(row, "rate_numeric_bps"),
            rate_lock_ends_on: get_date(row, "rate_lock_ends_on"),
            autopay: get_bool(row, "autopay"),
            pay_from_account_id,
            pay_from_account_name,
            autopay_day: get_i64(row, "autopay_day"),
            prepaid_through: get_date(row, "prepaid_through"),
            url: get_str(row, "url"),
            notes: get_str(row, "notes"),
            version: get_i64(row, "version").unwrap_or(1),
        }
    }

    fn load_budget_context(tx: &Transaction<'_>) -> Result<BudgetContext, BookError> {
        let people = load_people_names(tx)?;

        let mut accounts = HashMap::new();
        for row in tx.all_rows("account").map_err(map_kit_err)? {
            if let Some(id) = get_i64(&row, "id") {
                accounts.insert(
                    id,
                    AccountInfo {
                        name: get_str(&row, "name").unwrap_or_default(),
                        kind: get_str(&row, "kind").unwrap_or_default(),
                        subtype: get_str(&row, "subtype"),
                        login_id: get_i64(&row, "login_id"),
                    },
                );
            }
        }

        let primary_owner_by_account = load_primary_owners(tx, "account_owner", "account_id")?;

        let mut logins = HashMap::new();
        for row in tx.all_rows("login").map_err(map_kit_err)? {
            if let Some(id) = get_i64(&row, "id") {
                logins.insert(
                    id,
                    LoginInfo {
                        username: get_str(&row, "username").unwrap_or_default(),
                        url: get_str(&row, "url"),
                    },
                );
            }
        }

        let mut card_payoffs = HashMap::new();
        for row in tx.all_rows("card_extras").map_err(map_kit_err)? {
            if let Some(acc_id) = get_i64(&row, "account_id") {
                card_payoffs.insert(
                    acc_id,
                    CardPayoffInfo {
                        payment_amount: get_i64(&row, "payoff_payment_amount"),
                        cadence: get_str(&row, "payoff_cadence"),
                        target_date: get_date(&row, "payoff_target_date"),
                    },
                );
            }
        }

        let mut loans = HashMap::new();
        for row in tx.all_rows("loan_detail").map_err(map_kit_err)? {
            if let Some(acc_id) = get_i64(&row, "account_id") {
                loans.insert(
                    acc_id,
                    LoanInfo {
                        payment_amount: get_i64(&row, "payment_amount"),
                        payment_cadence: get_str(&row, "payment_cadence"),
                        payoff_payment_amount: get_i64(&row, "payoff_payment_amount"),
                        payoff_cadence: get_str(&row, "payoff_cadence"),
                        payoff_target_date: get_date(&row, "payoff_target_date"),
                    },
                );
            }
        }

        let mut properties = HashMap::new();
        for row in tx.all_rows("property").map_err(map_kit_err)? {
            if let Some(id) = get_i64(&row, "id") {
                properties.insert(
                    id,
                    PropertyInfo {
                        id,
                        nickname: get_str(&row, "nickname").unwrap_or_default(),
                        kind: get_str(&row, "kind").unwrap_or_default(),
                        acquired_on: get_date(&row, "acquired_on"),
                        closed_on: get_date(&row, "closed_on"),
                        hoa_amount: get_i64(&row, "hoa_amount"),
                        hoa_cadence: get_str(&row, "hoa_cadence"),
                        property_tax_amount: get_i64(&row, "property_tax_amount"),
                        property_tax_cadence: get_str(&row, "property_tax_cadence"),
                        linked_policy_id: get_i64(&row, "linked_policy_id"),
                    },
                );
            }
        }

        let mut policies = HashMap::new();
        for row in tx.all_rows("policy").map_err(map_kit_err)? {
            if let Some(id) = get_i64(&row, "id") {
                policies.insert(
                    id,
                    PolicyInfo {
                        id,
                        policy_type: get_str(&row, "policy_type").unwrap_or_default(),
                        carrier_name: get_str(&row, "carrier_name").unwrap_or_default(),
                        premium_amount: get_i64(&row, "premium_amount"),
                        premium_cadence: get_str(&row, "premium_cadence"),
                        linked_property_id: get_i64(&row, "linked_property_id"),
                        login_id: get_i64(&row, "login_id"),
                    },
                );
            }
        }

        let mut services = HashMap::new();
        for row in tx.all_rows("service").map_err(map_kit_err)? {
            let srow = build_service_row(&row, &logins, &properties, &accounts);
            services.insert(srow.id, srow);
        }

        let mut line_policies: HashMap<i64, Vec<i64>> = HashMap::new();
        for row in tx.all_rows("budget_line_policy").map_err(map_kit_err)? {
            if let (Some(bl_id), Some(pol_id)) =
                (get_i64(&row, "budget_line_id"), get_i64(&row, "policy_id"))
            {
                line_policies.entry(bl_id).or_default().push(pol_id);
            }
        }
        for ids in line_policies.values_mut() {
            ids.sort_unstable();
        }

        let mut splits_by_employment: HashMap<i64, Vec<PayrollSplitRecord>> = HashMap::new();
        for row in tx.all_rows("payroll_split").map_err(map_kit_err)? {
            let id = get_i64(&row, "id").unwrap_or(0);
            let emp_id = get_i64(&row, "employment_id").unwrap_or(0);
            let position = get_i64(&row, "position").unwrap_or(0);
            let account_id = get_i64(&row, "account_id").unwrap_or(0);
            let account_name = accounts
                .get(&account_id)
                .map(|a| a.name.clone())
                .unwrap_or_default();
            splits_by_employment
                .entry(emp_id)
                .or_default()
                .push(PayrollSplitRecord {
                    id,
                    employment_id: emp_id,
                    position,
                    account_id,
                    account_name,
                    split_kind: get_str(&row, "split_kind").unwrap_or_default(),
                    amount_or_bps: get_i64(&row, "amount_or_bps"),
                });
        }
        for splits in splits_by_employment.values_mut() {
            splits.sort_by_key(|s| (s.position, s.id));
        }

        Ok(BudgetContext {
            people,
            accounts,
            primary_owner_by_account,
            logins,
            card_payoffs,
            loans,
            properties,
            policies,
            services,
            line_policies,
            splits_by_employment,
        })
    }

    struct ResolvedSource {
        label: Option<String>,
        amount_minor: Option<i64>,
        cadence: Option<String>,
        monthly_minor: Option<i64>,
        payoff_target_date: Option<Date>,
        service_prepaid_through: Option<Date>,
        service_started_on: Option<Date>,
        service_rate_text: Option<String>,
        service_rate_lock_ends_on: Option<Date>,
        tax_remaining_due_minor: Option<i64>,
        tax_months_left: Option<i64>,
    }

    impl ResolvedSource {
        fn empty() -> Self {
            Self {
                label: None,
                amount_minor: None,
                cadence: None,
                monthly_minor: None,
                payoff_target_date: None,
                service_prepaid_through: None,
                service_started_on: None,
                service_rate_text: None,
                service_rate_lock_ends_on: None,
                tax_remaining_due_minor: None,
                tax_months_left: None,
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn resolve_linked_source(
        tx: &Transaction<'_>,
        month_end: Date,
        link_kind: Option<&str>,
        linked_account_id: Option<i64>,
        linked_property_id: Option<i64>,
        linked_service_id: Option<i64>,
        linked_policy_ids: &[i64],
        linked_tax_year: Option<i32>,
        ctx: &BudgetContext,
        tax_ctx: &mut Option<crate::tax::TaxBudgetContext>,
    ) -> Result<ResolvedSource, BookError> {
        let mut out = ResolvedSource::empty();
        let Some(kind) = link_kind else {
            return Ok(out);
        };

        match kind {
            "card_payoff" => {
                if let Some(acc_id) = linked_account_id {
                    out.label = ctx.accounts.get(&acc_id).map(|a| a.name.clone());
                    if let Some(cp) = ctx.card_payoffs.get(&acc_id) {
                        out.payoff_target_date = cp.target_date;
                        out.amount_minor = cp.payment_amount;
                        out.cadence = cp.cadence.clone();
                        if let (Some(amt), Some(cad)) = (cp.payment_amount, cp.cadence.as_deref()) {
                            out.monthly_minor = Some(cadence_monthly_share(amt, cad, None)?);
                        }
                    }
                }
            }
            "loan" => {
                if let Some(acc_id) = linked_account_id {
                    out.label = ctx.accounts.get(&acc_id).map(|a| a.name.clone());
                    if let Some(loan) = ctx.loans.get(&acc_id) {
                        out.payoff_target_date = loan.payoff_target_date;
                        let (amt, cad) = match (loan.payoff_payment_amount, loan.payoff_cadence.as_ref()) {
                            (Some(a), Some(c)) => (Some(a), Some(c.clone())),
                            _ => (loan.payment_amount, loan.payment_cadence.clone()),
                        };
                        out.amount_minor = amt;
                        out.cadence = cad.clone();
                        if let (Some(a), Some(c)) = (amt, cad.as_deref()) {
                            out.monthly_minor = Some(cadence_monthly_share(a, c, None)?);
                        }
                    }
                }
            }
            "policy" => {
                let mut labels = Vec::new();
                let mut total_monthly: i128 = 0;
                let mut any_amount = false;
                let mut single_amt: Option<(i64, String)> = None;
                for &pol_id in linked_policy_ids {
                    if let Some(pol) = ctx.policies.get(&pol_id) {
                        labels.push(format!("{} ({})", pol.carrier_name, pol.policy_type));
                        if let (Some(amt), Some(cad)) =
                            (pol.premium_amount, pol.premium_cadence.as_deref())
                        {
                            let m = cadence_monthly_share(amt, cad, None)?;
                            total_monthly += m as i128;
                            any_amount = true;
                            if linked_policy_ids.len() == 1 {
                                single_amt = Some((amt, cad.to_string()));
                            }
                        }
                    }
                }
                if !labels.is_empty() {
                    out.label = Some(labels.join(", "));
                }
                if any_amount {
                    let monthly = checked_i64(total_monthly)?;
                    out.monthly_minor = Some(monthly);
                    if let Some((amt, cad)) = single_amt {
                        out.amount_minor = Some(amt);
                        out.cadence = Some(cad);
                    } else {
                        out.amount_minor = Some(monthly);
                        out.cadence = Some("monthly".to_string());
                    }
                }
            }
            "property_hoa" => {
                if let Some(prop_id) = linked_property_id {
                    if let Some(prop) = ctx.properties.get(&prop_id) {
                        out.label = Some(format!("{} HOA", prop.nickname));
                        out.amount_minor = prop.hoa_amount;
                        out.cadence = prop.hoa_cadence.clone();
                        if let (Some(amt), Some(cad)) =
                            (prop.hoa_amount, prop.hoa_cadence.as_deref())
                        {
                            out.monthly_minor = Some(cadence_monthly_share(amt, cad, None)?);
                        }
                    }
                }
            }
            "property_tax" => {
                if let Some(prop_id) = linked_property_id {
                    if let Some(prop) = ctx.properties.get(&prop_id) {
                        out.label = Some(format!("{} property tax", prop.nickname));
                        out.amount_minor = prop.property_tax_amount;
                        out.cadence = prop.property_tax_cadence.clone();
                        if let (Some(amt), Some(cad)) = (
                            prop.property_tax_amount,
                            prop.property_tax_cadence.as_deref(),
                        ) {
                            out.monthly_minor = Some(cadence_monthly_share(amt, cad, None)?);
                        }
                    }
                }
            }
            "service" => {
                if let Some(svc_id) = linked_service_id {
                    if let Some(svc) = ctx.services.get(&svc_id) {
                        out.label = Some(format!("{} ({})", svc.name, svc.provider_name));
                        out.service_prepaid_through = svc.prepaid_through;
                        out.service_started_on = svc.started_on;
                        out.service_rate_text = svc.rate_text.clone();
                        out.service_rate_lock_ends_on = svc.rate_lock_ends_on;
                    }
                }
            }
            "retirement_education" => {
                if let Some(acc_id) = linked_account_id {
                    out.label = ctx.accounts.get(&acc_id).map(|a| a.name.clone());
                }
            }
            "tax_year" => {
                if let Some(ty) = linked_tax_year {
                    out.label = Some(format!("Tax year {ty}"));
                    let loaded_tax = match tax_ctx.as_ref() {
                        Some(existing) => existing,
                        None => {
                            let loaded = crate::tax::load_tax_budget_context_in_txn(tx)?;
                            tax_ctx.insert(loaded)
                        }
                    };
                    if let Some(summary) = crate::tax::tax_year_budget_summary_from_ctx(
                        loaded_tax,
                        ty,
                        month_end.year(),
                        month_end.month(),
                    )? {
                        out.label = Some(summary.label);
                        out.tax_remaining_due_minor = summary.remaining_due_minor;
                        out.tax_months_left = Some(summary.months_left);
                        if let Some(rem) = summary.remaining_due_minor {
                            if summary.months_left > 0 {
                                let monthly = round_half_away(
                                    rem as i128,
                                    summary.months_left as i128,
                                )?;
                                out.amount_minor = Some(monthly);
                                out.cadence = Some("monthly".to_string());
                                out.monthly_minor = Some(monthly);
                            }
                        }
                    }
                }
            }
            _ => {}
        }

        Ok(out)
    }

    fn build_budget_line_row(
        tx: &Transaction<'_>,
        row: &Row,
        ctx: &BudgetContext,
        tax_ctx: &mut Option<crate::tax::TaxBudgetContext>,
        month_end: Date,
    ) -> Result<BudgetLineRow, BookError> {
        let id = get_i64(row, "id").unwrap_or(0);
        let amount = get_i64(row, "amount").unwrap_or(0);
        let cadence = get_str(row, "cadence").unwrap_or_else(|| "monthly".to_string());
        let times_per_year = get_i64(row, "times_per_year");
        let monthly_share_minor = cadence_monthly_share(amount, &cadence, times_per_year)?;

        let included = get_bool(row, "included");
        let line_prepaid = get_date(row, "prepaid_through");
        let link_kind = get_str(row, "link_kind");
        let linked_account_id = get_i64(row, "linked_account_id");
        let linked_property_id = get_i64(row, "linked_property_id");
        let linked_service_id = get_i64(row, "linked_service_id");
        let linked_policy_ids = ctx.line_policies.get(&id).cloned().unwrap_or_default();
        let linked_tax_year = get_i64(row, "linked_tax_year").map(|v| v as i32);

        let src = resolve_linked_source(
            tx,
            month_end,
            link_kind.as_deref(),
            linked_account_id,
            linked_property_id,
            linked_service_id,
            &linked_policy_ids,
            linked_tax_year,
            ctx,
            tax_ctx,
        )?;

        let effective_prepaid_through = later_date(line_prepaid, src.service_prepaid_through);
        let prepaid_skips_this_month =
            effective_prepaid_through.is_some_and(|d| prepaid_skips_month(d, month_end));
        let effective_monthly_minor = if !included || prepaid_skips_this_month {
            0
        } else {
            monthly_share_minor
        };
        let source_differs = src
            .monthly_minor
            .is_some_and(|source_monthly| source_monthly != monthly_share_minor);

        let pay_from_account_id = get_i64(row, "pay_from_account_id");
        let pay_from_account_name = pay_from_account_id
            .and_then(|aid| ctx.accounts.get(&aid))
            .map(|a| a.name.clone());

        Ok(BudgetLineRow {
            id,
            name: get_str(row, "name").unwrap_or_default(),
            amount,
            amount_kind: get_str(row, "amount_kind").unwrap_or_else(|| "fixed".to_string()),
            cadence,
            times_per_year,
            monthly_share_minor,
            effective_monthly_minor,
            due_rule_kind: get_str(row, "due_rule_kind"),
            due_day: get_i64(row, "due_day"),
            due_date: get_date(row, "due_date"),
            pay_from_account_id,
            pay_from_account_name,
            autopay: get_bool(row, "autopay"),
            url: get_str(row, "url"),
            category: get_str(row, "category").unwrap_or_else(|| "other".to_string()),
            tag: get_str(row, "tag"),
            included,
            prepaid_through: line_prepaid,
            effective_prepaid_through,
            prepaid_skips_this_month,
            link_kind,
            linked_account_id,
            linked_property_id,
            linked_service_id,
            linked_policy_ids,
            linked_tax_year,
            source_label: src.label,
            source_amount_minor: src.amount_minor,
            source_cadence: src.cadence,
            source_monthly_minor: src.monthly_minor,
            source_differs,
            payoff_target_date: src.payoff_target_date,
            linked_service_started_on: src.service_started_on,
            linked_service_rate_text: src.service_rate_text,
            linked_service_rate_lock_ends_on: src.service_rate_lock_ends_on,
            tax_remaining_due_minor: src.tax_remaining_due_minor,
            tax_months_left: src.tax_months_left,
            notes: get_str(row, "notes"),
            version: get_i64(row, "version").unwrap_or(1),
        })
    }

    fn build_employment_row(
        row: &Row,
        ctx: &BudgetContext,
        month_start: Date,
        month_end: Date,
    ) -> Result<EmploymentRow, BookError> {
        let id = get_i64(row, "id").unwrap_or(0);
        let person_id = get_i64(row, "person_id").unwrap_or(0);
        let person_name = ctx.people.get(&person_id).cloned().unwrap_or_default();
        let hired_on = get_date(row, "hired_on")
            .ok_or_else(|| BookError::Other("employment.hired_on missing".into()))?;
        let ended_on = get_date(row, "ended_on");
        let pay_amount = get_i64(row, "pay_amount").unwrap_or(0);
        let pay_cadence = get_str(row, "pay_cadence").unwrap_or_else(|| "monthly".to_string());
        let pay_times_per_year = get_i64(row, "pay_times_per_year");
        let included = get_bool(row, "included");
        let monthly_share_minor =
            cadence_monthly_share(pay_amount, &pay_cadence, pay_times_per_year)?;
        let counts_this_month =
            included && employment_counts(hired_on, ended_on, month_start, month_end);
        let effective_monthly_minor = if counts_this_month {
            monthly_share_minor
        } else {
            0
        };
        let retirement_account_id = get_i64(row, "retirement_account_id");
        let retirement_account_name = retirement_account_id
            .and_then(|aid| ctx.accounts.get(&aid))
            .map(|a| a.name.clone());
        let splits = ctx.splits_by_employment.get(&id).cloned().unwrap_or_default();

        Ok(EmploymentRow {
            id,
            person_id,
            person_name,
            employer_name: get_str(row, "employer_name").unwrap_or_default(),
            job_title: get_str(row, "job_title"),
            hired_on,
            ended_on,
            work_phone: get_str(row, "work_phone"),
            work_address: get_str(row, "work_address"),
            pay_amount,
            pay_cadence,
            pay_times_per_year,
            pay_basis: get_str(row, "pay_basis").unwrap_or_else(|| "net".to_string()),
            included,
            monthly_share_minor,
            counts_this_month,
            effective_monthly_minor,
            payroll_url: get_str(row, "payroll_url"),
            retirement_plan_url: get_str(row, "retirement_plan_url"),
            employee_deferral_bps: get_i64(row, "employee_deferral_bps"),
            retirement_account_id,
            retirement_account_name,
            match_description: get_str(row, "match_description"),
            match_percent_bps: get_i64(row, "match_percent_bps"),
            annual_match_cap: get_i64(row, "annual_match_cap"),
            notes: get_str(row, "notes"),
            version: get_i64(row, "version").unwrap_or(1),
            splits,
        })
    }

    fn build_income_line_row_with_name(
        row: &Row,
        person_name: Option<String>,
    ) -> Result<IncomeLineRow, BookError> {
        let id = get_i64(row, "id").unwrap_or(0);
        let person_id = get_i64(row, "person_id");
        let amount = get_i64(row, "amount").unwrap_or(0);
        let cadence = get_str(row, "cadence").unwrap_or_else(|| "monthly".to_string());
        let times_per_year = get_i64(row, "times_per_year");
        let included = get_bool(row, "included");
        let monthly_share_minor = cadence_monthly_share(amount, &cadence, times_per_year)?;
        let effective_monthly_minor = if included { monthly_share_minor } else { 0 };

        Ok(IncomeLineRow {
            id,
            name: get_str(row, "name").unwrap_or_default(),
            person_id,
            person_name,
            amount,
            cadence,
            times_per_year,
            included,
            monthly_share_minor,
            effective_monthly_minor,
            notes: get_str(row, "notes"),
            version: get_i64(row, "version").unwrap_or(1),
        })
    }

    fn build_income_line_row(row: &Row, ctx: &BudgetContext) -> Result<IncomeLineRow, BookError> {
        let person_name = get_i64(row, "person_id").and_then(|pid| ctx.people.get(&pid).cloned());
        build_income_line_row_with_name(row, person_name)
    }

    fn lookup_person_name_in_txn(
        tx: &Transaction<'_>,
        person_id: Option<i64>,
    ) -> Result<Option<String>, BookError> {
        let Some(pid) = person_id else {
            return Ok(None);
        };
        Ok(tx
            .get_by_pk("person", &Value::from(pid))
            .map_err(map_kit_err)?
            .map(|r| row_str_or_empty(&r, "preferred_name")))
    }

    fn lookup_account_name_in_txn(
        tx: &Transaction<'_>,
        account_id: Option<i64>,
    ) -> Result<Option<String>, BookError> {
        let Some(aid) = account_id else {
            return Ok(None);
        };
        Ok(tx
            .get_by_pk("account", &Value::from(aid))
            .map_err(map_kit_err)?
            .map(|r| row_str_or_empty(&r, "name")))
    }

    fn build_single_income_line_row_in_txn(
        tx: &Transaction<'_>,
        row: &Row,
    ) -> Result<IncomeLineRow, BookError> {
        let person_name = lookup_person_name_in_txn(tx, get_i64(row, "person_id"))?;
        build_income_line_row_with_name(row, person_name)
    }

    fn build_single_service_row_in_txn(
        tx: &Transaction<'_>,
        row: &Row,
    ) -> Result<ServiceRow, BookError> {
        let mut logins = HashMap::new();
        if let Some(lid) = get_i64(row, "login_id") {
            if let Some(lrow) = tx
                .get_by_pk("login", &Value::from(lid))
                .map_err(map_kit_err)?
            {
                logins.insert(
                    lid,
                    LoginInfo {
                        username: row_str_or_empty(&lrow, "username"),
                        url: get_str(&lrow, "url"),
                    },
                );
            }
        }
        let mut properties = HashMap::new();
        if let Some(pid) = get_i64(row, "property_id") {
            if let Some(prow) = tx
                .get_by_pk("property", &Value::from(pid))
                .map_err(map_kit_err)?
            {
                properties.insert(
                    pid,
                    PropertyInfo {
                        id: pid,
                        nickname: row_str_or_empty(&prow, "nickname"),
                        kind: String::new(),
                        acquired_on: None,
                        closed_on: None,
                        hoa_amount: None,
                        hoa_cadence: None,
                        property_tax_amount: None,
                        property_tax_cadence: None,
                        linked_policy_id: None,
                    },
                );
            }
        }
        let mut accounts = HashMap::new();
        if let Some(aid) = get_i64(row, "pay_from_account_id") {
            if let Some(name) = lookup_account_name_in_txn(tx, Some(aid))? {
                accounts.insert(
                    aid,
                    AccountInfo {
                        name,
                        kind: String::new(),
                        subtype: None,
                        login_id: None,
                    },
                );
            }
        }
        Ok(build_service_row(row, &logins, &properties, &accounts))
    }

    fn build_single_employment_row_in_txn(
        tx: &Transaction<'_>,
        row: &Row,
        load_splits: bool,
        month_start: Date,
        month_end: Date,
    ) -> Result<EmploymentRow, BookError> {
        let id = get_i64(row, "id").unwrap_or(0);
        let person_id = get_i64(row, "person_id").unwrap_or(0);
        let person_name = lookup_person_name_in_txn(tx, Some(person_id))?.unwrap_or_default();
        let hired_on = get_date(row, "hired_on")
            .ok_or_else(|| BookError::Other("employment.hired_on missing".into()))?;
        let ended_on = get_date(row, "ended_on");
        let pay_amount = get_i64(row, "pay_amount").unwrap_or(0);
        let pay_cadence = get_str(row, "pay_cadence").unwrap_or_else(|| "monthly".to_string());
        let pay_times_per_year = get_i64(row, "pay_times_per_year");
        let included = get_bool(row, "included");
        let monthly_share_minor =
            cadence_monthly_share(pay_amount, &pay_cadence, pay_times_per_year)?;
        let counts_this_month =
            included && employment_counts(hired_on, ended_on, month_start, month_end);
        let effective_monthly_minor = if counts_this_month {
            monthly_share_minor
        } else {
            0
        };
        let retirement_account_id = get_i64(row, "retirement_account_id");
        let retirement_account_name = lookup_account_name_in_txn(tx, retirement_account_id)?;

        let mut splits = Vec::new();
        if load_splits {
            let mut acc_names: HashMap<i64, String> = HashMap::new();
            for srow in tx.all_rows("payroll_split").map_err(map_kit_err)? {
                if get_i64(&srow, "employment_id") != Some(id) {
                    continue;
                }
                let account_id = get_i64(&srow, "account_id").unwrap_or(0);
                let account_name = if let Some(cached) = acc_names.get(&account_id) {
                    cached.clone()
                } else {
                    let name =
                        lookup_account_name_in_txn(tx, Some(account_id))?.unwrap_or_default();
                    acc_names.insert(account_id, name.clone());
                    name
                };
                splits.push(PayrollSplitRecord {
                    id: get_i64(&srow, "id").unwrap_or(0),
                    employment_id: id,
                    position: get_i64(&srow, "position").unwrap_or(0),
                    account_id,
                    account_name,
                    split_kind: get_str(&srow, "split_kind").unwrap_or_default(),
                    amount_or_bps: get_i64(&srow, "amount_or_bps"),
                });
            }
            splits.sort_by_key(|s| (s.position, s.id));
        }

        Ok(EmploymentRow {
            id,
            person_id,
            person_name,
            employer_name: get_str(row, "employer_name").unwrap_or_default(),
            job_title: get_str(row, "job_title"),
            hired_on,
            ended_on,
            work_phone: get_str(row, "work_phone"),
            work_address: get_str(row, "work_address"),
            pay_amount,
            pay_cadence,
            pay_times_per_year,
            pay_basis: get_str(row, "pay_basis").unwrap_or_else(|| "net".to_string()),
            included,
            monthly_share_minor,
            counts_this_month,
            effective_monthly_minor,
            payroll_url: get_str(row, "payroll_url"),
            retirement_plan_url: get_str(row, "retirement_plan_url"),
            employee_deferral_bps: get_i64(row, "employee_deferral_bps"),
            retirement_account_id,
            retirement_account_name,
            match_description: get_str(row, "match_description"),
            match_percent_bps: get_i64(row, "match_percent_bps"),
            annual_match_cap: get_i64(row, "annual_match_cap"),
            notes: get_str(row, "notes"),
            version: get_i64(row, "version").unwrap_or(1),
            splits,
        })
    }

    #[allow(clippy::too_many_arguments)]
    fn validate_employment_fields(
        employer_name: &str,
        pay_amount: i64,
        pay_basis: &str,
        pay_cadence: &str,
        tpy: Option<i64>,
        hired_on: Date,
        ended_on: Option<Date>,
        employee_deferral_bps: Option<i64>,
        match_percent_bps: Option<i64>,
        annual_match_cap: Option<i64>,
    ) -> Result<(), BookError> {
        if employer_name.trim().is_empty()
            || pay_amount < 0
            || !PAY_BASIS_KINDS.contains(&pay_basis)
            || cadence_from_str(pay_cadence, tpy).is_none()
        {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        if let Some(ended) = ended_on {
            if ended < hired_on {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
        }
        if let Some(bps) = employee_deferral_bps {
            if !(0..=10_000).contains(&bps) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
        }
        if let Some(bps) = match_percent_bps {
            if bps < 0 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
        }
        if let Some(cap) = annual_match_cap {
            if cap < 0 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
        }
        Ok(())
    }

    fn validate_service_fields(
        name: &str,
        provider_name: &str,
        autopay_day: Option<i64>,
        rate_numeric_bps: Option<i64>,
    ) -> Result<(), BookError> {
        if name.trim().is_empty() || provider_name.trim().is_empty() {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        if let Some(day) = autopay_day {
            if !(1..=31).contains(&day) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
        }
        if let Some(bps) = rate_numeric_bps {
            if bps < 0 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn validate_budget_line_fields(
        tx: &Transaction<'_>,
        name: &str,
        amount: i64,
        amount_kind: &str,
        cadence: &str,
        times_per_year: Option<i64>,
        due_rule_kind: Option<&str>,
        due_day: Option<i64>,
        category: &str,
        tag: Option<&str>,
        link_kind: Option<&str>,
        linked_account_id: Option<i64>,
        linked_property_id: Option<i64>,
        linked_service_id: Option<i64>,
        linked_policy_ids: &[i64],
        linked_tax_year: Option<i32>,
    ) -> Result<Vec<i64>, BookError> {
        if name.trim().is_empty() || category.trim().is_empty() || amount < 0 {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        if !BUDGET_AMOUNT_KINDS.contains(&amount_kind) {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        if cadence_from_str(cadence, times_per_year).is_none() {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        if let Some(drk) = due_rule_kind {
            if !BUDGET_DUE_RULE_KINDS.contains(&drk) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
        }
        if let Some(day) = due_day {
            if !(1..=31).contains(&day) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
        }
        if let Some(t) = tag {
            if !BUDGET_LINE_TAGS.contains(&t) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
        }

        let mut dedup_policies = Vec::new();
        if let Some(lk) = link_kind {
            if !BUDGET_LINK_KINDS.contains(&lk) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            match lk {
                "card_payoff" => {
                    let acc_id = linked_account_id
                        .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
                    let acc = tx
                        .get_by_pk("account", &Value::from(acc_id))
                        .map_err(map_kit_err)?
                        .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                    let acc_kind = get_str(&acc, "kind").unwrap_or_default();
                    if !is_card_kind(&acc_kind) {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                }
                "loan" => {
                    let acc_id = linked_account_id
                        .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
                    let acc = tx
                        .get_by_pk("account", &Value::from(acc_id))
                        .map_err(map_kit_err)?
                        .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                    if get_str(&acc, "kind").as_deref() != Some("loan") {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                }
                "retirement_education" => {
                    let acc_id = linked_account_id
                        .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
                    let acc = tx
                        .get_by_pk("account", &Value::from(acc_id))
                        .map_err(map_kit_err)?
                        .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                    let acc_kind = get_str(&acc, "kind").unwrap_or_default();
                    if !is_retirement_or_education_kind(&acc_kind) {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                }
                "property_hoa" | "property_tax" => {
                    let prop_id = linked_property_id
                        .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
                    if tx
                        .get_by_pk("property", &Value::from(prop_id))
                        .map_err(map_kit_err)?
                        .is_none()
                    {
                        return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                    }
                }
                "service" => {
                    let svc_id = linked_service_id
                        .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
                    if tx
                        .get_by_pk("service", &Value::from(svc_id))
                        .map_err(map_kit_err)?
                        .is_none()
                    {
                        return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                    }
                }
                "policy" => {
                    if linked_policy_ids.is_empty() {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                    let mut seen = BTreeSet::new();
                    for &pol_id in linked_policy_ids {
                        if seen.insert(pol_id) {
                            if tx
                                .get_by_pk("policy", &Value::from(pol_id))
                                .map_err(map_kit_err)?
                                .is_none()
                            {
                                return Err(BookError::InvalidConstraint(
                                    ConstraintKind::ForeignKey,
                                ));
                            }
                            dedup_policies.push(pol_id);
                        }
                    }
                }
                "tax_year" => {
                    let ty = linked_tax_year
                        .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
                    if !(1900..=2200).contains(&ty) {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                }
                _ => return Err(BookError::InvalidConstraint(ConstraintKind::Validation)),
            }
        }
        Ok(dedup_policies)
    }

    fn sync_budget_line_policies(
        tx: &mut Transaction<'_>,
        budget_line_id: i64,
        desired_policy_ids: &[i64],
    ) -> Result<(), BookError> {
        let desired: BTreeSet<i64> = desired_policy_ids.iter().copied().collect();
        let mut existing: HashMap<i64, i64> = HashMap::new();
        for row in tx.all_rows("budget_line_policy").map_err(map_kit_err)? {
            if get_i64(&row, "budget_line_id") == Some(budget_line_id) {
                if let (Some(id), Some(pol_id)) = (get_i64(&row, "id"), get_i64(&row, "policy_id"))
                {
                    existing.insert(pol_id, id);
                }
            }
        }
        for (&pol_id, &row_id) in &existing {
            if !desired.contains(&pol_id) {
                tx.delete("budget_line_policy", &Value::from(row_id))
                    .map_err(map_kit_err)?;
            }
        }
        for &pol_id in &desired {
            if !existing.contains_key(&pol_id) {
                let mut rec = Map::new();
                rec.insert("budget_line_id".to_string(), Value::from(budget_line_id));
                rec.insert("policy_id".to_string(), Value::from(pol_id));
                tx.insert("budget_line_policy", rec).map_err(map_kit_err)?;
            }
        }
        Ok(())
    }

    fn build_housing_facts(
        ctx: &BudgetContext,
        month_start: Date,
        month_end: Date,
    ) -> Result<Vec<HousingFactRow>, BookError> {
        let mut props: Vec<&PropertyInfo> = ctx
            .properties
            .values()
            .filter(|prop| {
                !prop.acquired_on.is_some_and(|a| a > month_end)
                    && !prop.closed_on.is_some_and(|c| c < month_start)
            })
            .collect();
        props.sort_by(|a, b| (&a.nickname, a.id).cmp(&(&b.nickname, b.id)));

        let mut facts = Vec::with_capacity(props.len());
        for prop in props {
            let hoa_monthly_minor = match (prop.hoa_amount, prop.hoa_cadence.as_deref()) {
                (Some(amt), Some(cad)) => Some(cadence_monthly_share(amt, cad, None)?),
                _ => None,
            };
            let property_tax_monthly_minor = match (
                prop.property_tax_amount,
                prop.property_tax_cadence.as_deref(),
            ) {
                (Some(amt), Some(cad)) => Some(cadence_monthly_share(amt, cad, None)?),
                _ => None,
            };

            let home_pol = prop
                .linked_policy_id
                .and_then(|pid| ctx.policies.get(&pid))
                .or_else(|| {
                    ctx.policies
                        .values()
                        .filter(|p| p.linked_property_id == Some(prop.id))
                        .min_by_key(|p| (if p.policy_type == "home" { 0 } else { 1 }, p.id))
                });

            let (home_policy_id, home_policy_carrier, home_policy_premium, home_policy_cadence, home_policy_monthly_minor) =
                if let Some(pol) = home_pol {
                    let monthly = match (pol.premium_amount, pol.premium_cadence.as_deref()) {
                        (Some(amt), Some(cad)) => Some(cadence_monthly_share(amt, cad, None)?),
                        _ => None,
                    };
                    (
                        Some(pol.id),
                        Some(pol.carrier_name.clone()),
                        pol.premium_amount,
                        pol.premium_cadence.clone(),
                        monthly,
                    )
                } else {
                    (None, None, None, None, None)
                };

            facts.push(HousingFactRow {
                property_id: prop.id,
                nickname: prop.nickname.clone(),
                kind: prop.kind.clone(),
                hoa_amount: prop.hoa_amount,
                hoa_cadence: prop.hoa_cadence.clone(),
                hoa_monthly_minor,
                property_tax_amount: prop.property_tax_amount,
                property_tax_cadence: prop.property_tax_cadence.clone(),
                property_tax_monthly_minor,
                home_policy_id,
                home_policy_carrier,
                home_policy_premium,
                home_policy_cadence,
                home_policy_monthly_minor,
            });
        }
        Ok(facts)
    }

    fn build_contribution_facts(
        tx: &Transaction<'_>,
        year: i32,
        ctx: &BudgetContext,
        lines: &[BudgetLineRow],
    ) -> Result<Vec<BudgetContributionFactRow>, BookError> {
        let contrib_stats =
            crate::contributions::compute_account_contribution_stats_with_known_in_txn(
                tx,
                year,
                ctx.accounts.iter().map(|(&id, a)| {
                    crate::contributions::KnownAccountForContrib {
                        id,
                        kind: a.kind.as_str(),
                        subtype_code: a.subtype.as_deref(),
                        primary_owner_id: ctx.primary_owner_by_account.get(&id).copied(),
                    }
                }),
            )?;
        let mut planned_by_account: HashMap<i64, i128> = HashMap::new();
        for line in lines {
            if line.link_kind.as_deref() == Some("retirement_education") {
                if let Some(acc_id) = line.linked_account_id {
                    *planned_by_account.entry(acc_id).or_default() +=
                        line.effective_monthly_minor as i128;
                }
            }
        }

        let mut accs: Vec<(i64, &AccountInfo)> = ctx
            .accounts
            .iter()
            .filter(|(_, a)| is_retirement_or_education_kind(&a.kind))
            .map(|(&id, a)| (id, a))
            .collect();
        accs.sort_by(|(id_a, a), (id_b, b)| (&a.name, id_a).cmp(&(&b.name, id_b)));

        let mut facts = Vec::with_capacity(accs.len());
        for (acc_id, acc) in accs {
            let primary_owner_id = ctx.primary_owner_by_account.get(&acc_id).copied();
            let primary_owner_name =
                primary_owner_id.and_then(|pid| ctx.people.get(&pid).cloned());
            let planned_monthly_minor =
                checked_i64(planned_by_account.get(&acc_id).copied().unwrap_or(0))?;
            let stats = contrib_stats.get(&acc_id);
            facts.push(BudgetContributionFactRow {
                account_id: acc_id,
                account_name: acc.name.clone(),
                account_kind: acc.kind.clone(),
                subtype: acc.subtype.clone(),
                primary_owner_id,
                primary_owner_name,
                planned_monthly_minor,
                ytd_employee_minor: stats.map(|s| s.account_ytd_employee_minor),
                annual_limit_minor: stats.and_then(|s| s.annual_limit_minor),
                shared_remaining_room_minor: stats.and_then(|s| s.shared_remaining_room_minor),
                over_limit: stats.is_some_and(|s| s.over_limit),
            });
        }
        Ok(facts)
    }

    fn build_links_panel(
        tx: &Transaction<'_>,
        ctx: &BudgetContext,
        lines: &[BudgetLineRow],
        employments: &[EmploymentRow],
        services: &[ServiceRow],
    ) -> Result<Vec<BudgetLinkItem>, BookError> {
        let mut links = Vec::new();
        let mut seen: BTreeSet<(&'static str, i64, String)> = BTreeSet::new();

        let mut push_link =
            |source_kind: &'static str, source_id: i64, label: String, url: &str| {
                let trimmed = url.trim();
                if trimmed.is_empty() {
                    return;
                }
                let trimmed_owned = trimmed.to_string();
                if seen.insert((source_kind, source_id, trimmed_owned.clone())) {
                    links.push(BudgetLinkItem {
                        source_kind: source_kind.to_string(),
                        source_id,
                        label,
                        url: trimmed_owned,
                    });
                }
            };

        for line in lines {
            if let Some(ref url) = line.url {
                push_link("budget_line", line.id, line.name.clone(), url);
            }
        }
        for emp in employments {
            if let Some(ref url) = emp.payroll_url {
                push_link(
                    "employment_payroll",
                    emp.id,
                    format!("{} payroll", emp.employer_name),
                    url,
                );
            }
            if let Some(ref url) = emp.retirement_plan_url {
                push_link(
                    "employment_retirement",
                    emp.id,
                    format!("{} retirement plan", emp.employer_name),
                    url,
                );
            }
        }
        for svc in services {
            if let Some(ref url) = svc.url {
                push_link("service", svc.id, svc.name.clone(), url);
            }
            if let Some(ref url) = svc.login_url {
                push_link(
                    "service_login",
                    svc.id,
                    format!("{} login", svc.name),
                    url,
                );
            }
        }
        for pol in ctx.policies.values() {
            if let Some(lid) = pol.login_id {
                if let Some(login) = ctx.logins.get(&lid) {
                    if let Some(ref url) = login.url {
                        push_link(
                            "policy_login",
                            pol.id,
                            format!("{} ({})", pol.carrier_name, pol.policy_type),
                            url,
                        );
                    }
                }
            }
        }
        for (&acc_id, acc) in &ctx.accounts {
            if let Some(lid) = acc.login_id {
                if let Some(login) = ctx.logins.get(&lid) {
                    if let Some(ref url) = login.url {
                        push_link("account_login", acc_id, acc.name.clone(), url);
                    }
                }
            }
        }
        for row in tx.all_rows("pinned_link").map_err(map_kit_err)? {
            if let (Some(id), Some(label), Some(url)) = (
                get_i64(&row, "id"),
                get_str(&row, "label"),
                get_str(&row, "url"),
            ) {
                push_link("pinned_link", id, label, &url);
            }
        }
        for row in tx.all_rows("tax_payment").map_err(map_kit_err)? {
            if let (Some(id), Some(url)) = (get_i64(&row, "id"), get_str(&row, "site_url")) {
                let label = get_str(&row, "processor_name")
                    .unwrap_or_else(|| "Tax payment portal".to_string());
                push_link("tax_payment", id, label, &url);
            }
        }

        links.sort_by(|a, b| {
            (&a.label, &a.source_kind, a.source_id, &a.url).cmp(&(
                &b.label,
                &b.source_kind,
                b.source_id,
                &b.url,
            ))
        });
        Ok(links)
    }

    impl Book {
        /// Computes the complete Budget screen view for a civil `(year, month)` (`SPEC.md` 13).
        pub fn budget_view(&self, year: i32, month: u8) -> Result<BudgetView, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let (month_start, month_end) = Date::month_bounds(year, month)
                .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
            let tx = db.begin().map_err(map_kit_err)?;
            let mut ctx = load_budget_context(&tx)?;

            let (stated_annual_after_tax_income_minor, budget_settings_version) = tx
                .get_by_pk("budget_settings", &Value::from(1))
                .map_err(map_kit_err)?
                .map(|r| {
                    (
                        get_i64(&r, "stated_annual_after_tax_income"),
                        get_i64(&r, "version").unwrap_or(1),
                    )
                })
                .unwrap_or((None, 1));

            let mut lines = Vec::new();
            let mut bills_sum: i128 = 0;
            let mut spending_sum: i128 = 0;
            let mut tax_ctx: Option<crate::tax::TaxBudgetContext> = None;
            for row in tx.all_rows("budget_line").map_err(map_kit_err)? {
                let line = build_budget_line_row(&tx, &row, &ctx, &mut tax_ctx, month_end)?;
                bills_sum += line.effective_monthly_minor as i128;
                let excluded_from_spending = matches!(
                    line.tag.as_deref(),
                    Some("debt_paydown") | Some("transfer")
                );
                if !excluded_from_spending {
                    spending_sum += line.effective_monthly_minor as i128;
                }
                lines.push(line);
            }
            lines.sort_by(|a, b| (&a.category, &a.name, a.id).cmp(&(&b.category, &b.name, b.id)));

            let mut employments = Vec::new();
            let mut income_sum: i128 = 0;
            for row in tx.all_rows("employment").map_err(map_kit_err)? {
                let emp = build_employment_row(&row, &ctx, month_start, month_end)?;
                income_sum += emp.effective_monthly_minor as i128;
                employments.push(emp);
            }
            employments.sort_by(|a, b| {
                (&a.person_name, &a.employer_name, a.id).cmp(&(
                    &b.person_name,
                    &b.employer_name,
                    b.id,
                ))
            });

            let mut income_lines = Vec::new();
            for row in tx.all_rows("income_line").map_err(map_kit_err)? {
                let inc = build_income_line_row(&row, &ctx)?;
                income_sum += inc.effective_monthly_minor as i128;
                income_lines.push(inc);
            }
            income_lines.sort_by(|a, b| (&a.name, a.id).cmp(&(&b.name, b.id)));

            let housing_facts = build_housing_facts(&ctx, month_start, month_end)?;
            let contribution_facts = build_contribution_facts(&tx, year, &ctx, &lines)?;
            let mut services: Vec<ServiceRow> =
                std::mem::take(&mut ctx.services).into_values().collect();
            services.sort_by(|a, b| {
                (&a.name, &a.provider_name, a.id).cmp(&(&b.name, &b.provider_name, b.id))
            });
            let links = build_links_panel(&tx, &ctx, &lines, &employments, &services)?;

            let income_monthly_minor = checked_i64(income_sum)?;
            let bills_monthly_minor = checked_i64(bills_sum)?;
            let spending_monthly_minor = checked_i64(spending_sum)?;
            let after_bills_monthly_minor = checked_i64(income_sum - bills_sum)?;
            let after_spending_monthly_minor = checked_i64(income_sum - spending_sum)?;

            let annualized_income_minor = checked_i64(income_sum * 12)?;
            let annualized_bills_minor = checked_i64(bills_sum * 12)?;
            let annualized_after_bills_minor = checked_i64((income_sum - bills_sum) * 12)?;
            let annualized_spending_minor = checked_i64(spending_sum * 12)?;

            Ok(BudgetView {
                year,
                month,
                month_start,
                month_end,
                income_monthly_minor,
                bills_monthly_minor,
                after_bills_monthly_minor,
                spending_monthly_minor,
                after_spending_monthly_minor,
                annualized_income_minor,
                annualized_bills_minor,
                annualized_after_bills_minor,
                annualized_spending_minor,
                stated_annual_after_tax_income_minor,
                budget_settings_version,
                lines,
                employments,
                income_lines,
                housing_facts,
                services,
                contribution_facts,
                links,
            })
        }

        /// Updates the optional user-typed stated annual after-tax income (`SPEC.md` section 13).
        /// Does NOT overwrite the computed annualized plan.
        pub fn set_stated_annual_after_tax_income(
            &mut self,
            amount_minor: Option<i64>,
            expected_version: i64,
        ) -> Result<(Option<i64>, i64), BookError> {
            if let Some(amt) = amount_minor {
                if amt < 0 {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
            }
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            let existing = tx
                .get_by_pk("budget_settings", &Value::from(1))
                .map_err(map_kit_err)?;
            let new_version = if let Some(row) = existing {
                let current_version = get_i64(&row, "version").unwrap_or(1);
                if current_version != expected_version {
                    return Err(BookError::Conflict);
                }
                let next_ver = next_version(current_version)?;
                let mut patch = Map::new();
                put_opt_i64(&mut patch, "stated_annual_after_tax_income", amount_minor);
                patch.insert("version".to_string(), Value::from(next_ver));
                tx.update("budget_settings", &Value::from(1), patch)
                    .map_err(map_kit_err)?;
                next_ver
            } else {
                if expected_version != 1 {
                    return Err(BookError::Conflict);
                }
                let mut rec = Map::new();
                rec.insert("id".to_string(), Value::from(1));
                put_opt_i64(&mut rec, "stated_annual_after_tax_income", amount_minor);
                rec.insert("version".to_string(), Value::from(2));
                tx.insert("budget_settings", rec).map_err(map_kit_err)?;
                2
            };
            tx.commit().map_err(map_kit_err)?;
            Ok((amount_minor, new_version))
        }

        /// Creates a new budget line and any linked policy join rows (`SPEC.md` section 13).
        pub fn create_budget_line(
            &mut self,
            input: NewBudgetLine,
        ) -> Result<BudgetLineRow, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let (_, month_end) = Date::month_bounds(today.year(), today.month())
                .ok_or_else(|| BookError::Other("invalid today".into()))?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;

            let tag = clean_opt(input.tag);
            let link_kind = clean_opt(input.link_kind);
            let due_rule_kind = clean_opt(input.due_rule_kind);
            let tpy = if input.cadence == "times_per_year" {
                input.times_per_year
            } else {
                None
            };

            let policy_ids = validate_budget_line_fields(
                &tx,
                &input.name,
                input.amount,
                &input.amount_kind,
                &input.cadence,
                tpy,
                due_rule_kind.as_deref(),
                input.due_day,
                &input.category,
                tag.as_deref(),
                link_kind.as_deref(),
                input.linked_account_id,
                input.linked_property_id,
                input.linked_service_id,
                &input.linked_policy_ids,
                input.linked_tax_year,
            )?;

            let mut rec = Map::new();
            rec.insert("name".to_string(), Value::from(input.name.trim()));
            rec.insert("amount".to_string(), Value::from(input.amount));
            rec.insert("amount_kind".to_string(), Value::from(input.amount_kind));
            rec.insert("cadence".to_string(), Value::from(input.cadence));
            put_opt_i64(&mut rec, "times_per_year", tpy);
            put_opt_str(&mut rec, "due_rule_kind", due_rule_kind);
            put_opt_i64(&mut rec, "due_day", input.due_day);
            put_opt_date(&mut rec, "due_date", input.due_date);
            put_opt_i64(&mut rec, "pay_from_account_id", input.pay_from_account_id);
            rec.insert("autopay".to_string(), Value::from(input.autopay));
            put_opt_str(&mut rec, "url", input.url);
            rec.insert("category".to_string(), Value::from(input.category.trim()));
            put_opt_str(&mut rec, "tag", tag);
            rec.insert("included".to_string(), Value::from(input.included));
            put_opt_date(&mut rec, "prepaid_through", input.prepaid_through);
            put_opt_str(&mut rec, "link_kind", link_kind.clone());
            put_opt_i64(
                &mut rec,
                "linked_account_id",
                if matches!(
                    link_kind.as_deref(),
                    Some("card_payoff" | "loan" | "retirement_education")
                ) {
                    input.linked_account_id
                } else {
                    None
                },
            );
            put_opt_i64(
                &mut rec,
                "linked_property_id",
                if matches!(
                    link_kind.as_deref(),
                    Some("property_hoa" | "property_tax")
                ) {
                    input.linked_property_id
                } else {
                    None
                },
            );
            put_opt_i64(
                &mut rec,
                "linked_service_id",
                if link_kind.as_deref() == Some("service") {
                    input.linked_service_id
                } else {
                    None
                },
            );
            put_opt_i64(
                &mut rec,
                "linked_tax_year",
                if link_kind.as_deref() == Some("tax_year") {
                    input.linked_tax_year.map(i64::from)
                } else {
                    None
                },
            );
            put_opt_str(&mut rec, "notes", input.notes);
            rec.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("budget_line", rec).map_err(map_kit_err)?;
            let id = get_i64(&inserted, "id")
                .ok_or_else(|| BookError::Other("budget_line id missing".into()))?;
            if link_kind.as_deref() == Some("policy") {
                sync_budget_line_policies(&mut tx, id, &policy_ids)?;
            }

            let ctx = load_budget_context(&tx)?;
            let mut tax_ctx = None;
            let row = build_budget_line_row(&tx, &inserted, &ctx, &mut tax_ctx, month_end)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(row)
        }

        /// Updates an existing budget line with optimistic concurrency (`expected_version`).
        pub fn update_budget_line(
            &mut self,
            input: UpdateBudgetLine,
        ) -> Result<BudgetLineRow, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let (_, month_end) = Date::month_bounds(today.year(), today.month())
                .ok_or_else(|| BookError::Other("invalid today".into()))?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("budget_line", &Value::from(input.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("budget_line {} not found", input.id)))?;
            let current_version = get_i64(&existing, "version").unwrap_or(1);
            if current_version != input.expected_version {
                return Err(BookError::Conflict);
            }

            let tag = clean_opt(input.tag);
            let link_kind = clean_opt(input.link_kind);
            let due_rule_kind = clean_opt(input.due_rule_kind);
            let tpy = if input.cadence == "times_per_year" {
                input.times_per_year
            } else {
                None
            };

            let policy_ids = validate_budget_line_fields(
                &tx,
                &input.name,
                input.amount,
                &input.amount_kind,
                &input.cadence,
                tpy,
                due_rule_kind.as_deref(),
                input.due_day,
                &input.category,
                tag.as_deref(),
                link_kind.as_deref(),
                input.linked_account_id,
                input.linked_property_id,
                input.linked_service_id,
                &input.linked_policy_ids,
                input.linked_tax_year,
            )?;

            let mut patch = Map::new();
            patch.insert("name".to_string(), Value::from(input.name.trim()));
            patch.insert("amount".to_string(), Value::from(input.amount));
            patch.insert("amount_kind".to_string(), Value::from(input.amount_kind));
            patch.insert("cadence".to_string(), Value::from(input.cadence));
            put_opt_i64(&mut patch, "times_per_year", tpy);
            put_opt_str(&mut patch, "due_rule_kind", due_rule_kind);
            put_opt_i64(&mut patch, "due_day", input.due_day);
            put_opt_date(&mut patch, "due_date", input.due_date);
            put_opt_i64(&mut patch, "pay_from_account_id", input.pay_from_account_id);
            patch.insert("autopay".to_string(), Value::from(input.autopay));
            put_opt_str(&mut patch, "url", input.url);
            patch.insert("category".to_string(), Value::from(input.category.trim()));
            put_opt_str(&mut patch, "tag", tag);
            patch.insert("included".to_string(), Value::from(input.included));
            put_opt_date(&mut patch, "prepaid_through", input.prepaid_through);
            put_opt_str(&mut patch, "link_kind", link_kind.clone());
            put_opt_i64(
                &mut patch,
                "linked_account_id",
                if matches!(
                    link_kind.as_deref(),
                    Some("card_payoff" | "loan" | "retirement_education")
                ) {
                    input.linked_account_id
                } else {
                    None
                },
            );
            put_opt_i64(
                &mut patch,
                "linked_property_id",
                if matches!(
                    link_kind.as_deref(),
                    Some("property_hoa" | "property_tax")
                ) {
                    input.linked_property_id
                } else {
                    None
                },
            );
            put_opt_i64(
                &mut patch,
                "linked_service_id",
                if link_kind.as_deref() == Some("service") {
                    input.linked_service_id
                } else {
                    None
                },
            );
            put_opt_i64(
                &mut patch,
                "linked_tax_year",
                if link_kind.as_deref() == Some("tax_year") {
                    input.linked_tax_year.map(i64::from)
                } else {
                    None
                },
            );
            put_opt_str(&mut patch, "notes", input.notes);
            patch.insert(
                "version".to_string(),
                Value::from(next_version(current_version)?),
            );

            let updated = tx
                .update("budget_line", &Value::from(input.id), patch)
                .map_err(map_kit_err)?;
            sync_budget_line_policies(
                &mut tx,
                input.id,
                if link_kind.as_deref() == Some("policy") {
                    &policy_ids
                } else {
                    &[]
                },
            )?;

            let ctx = load_budget_context(&tx)?;
            let mut tax_ctx = None;
            let row = build_budget_line_row(&tx, &updated, &ctx, &mut tax_ctx, month_end)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(row)
        }

        /// Deletes a budget line and any policy link rows.
        pub fn delete_budget_line(&mut self, id: i64) -> Result<(), BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            sync_budget_line_policies(&mut tx, id, &[])?;
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "budget_line", id)?;
            tx.delete("budget_line", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Explicitly copies the linked source's amount & cadence onto `budget_line` (`SPEC.md` 13).
        ///
        /// The app NEVER overwrites `budget_line.amount` automatically when a linked record edits;
        /// this explicit user action copies the source amount across.
        pub fn copy_budget_line_from_source(
            &mut self,
            id: i64,
            expected_version: i64,
        ) -> Result<BudgetLineRow, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let (_, month_end) = Date::month_bounds(today.year(), today.month())
                .ok_or_else(|| BookError::Other("invalid today".into()))?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("budget_line", &Value::from(id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("budget_line {id} not found")))?;
            let current_version = get_i64(&existing, "version").unwrap_or(1);
            if current_version != expected_version {
                return Err(BookError::Conflict);
            }

            let ctx = load_budget_context(&tx)?;
            let mut tax_ctx = None;
            let current_row =
                build_budget_line_row(&tx, &existing, &ctx, &mut tax_ctx, month_end)?;
            let (new_amount, new_cadence) =
                match (current_row.source_amount_minor, current_row.source_cadence) {
                    (Some(amt), Some(cad)) => (amt, cad),
                    (None, _) | (_, None) => {
                        let monthly = current_row
                            .source_monthly_minor
                            .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
                        (monthly, "monthly".to_string())
                    }
                };

            let mut patch = Map::new();
            patch.insert("amount".to_string(), Value::from(new_amount));
            patch.insert("cadence".to_string(), Value::from(new_cadence));
            patch.insert("times_per_year".to_string(), Value::Null);
            patch.insert(
                "version".to_string(),
                Value::from(next_version(current_version)?),
            );

            let updated = tx
                .update("budget_line", &Value::from(id), patch)
                .map_err(map_kit_err)?;
            let refreshed = build_budget_line_row(&tx, &updated, &ctx, &mut tax_ctx, month_end)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(refreshed)
        }

        /// Creates a new employment record (`SPEC.md` section 13).
        pub fn create_employment(
            &mut self,
            input: NewEmployment,
        ) -> Result<EmploymentRow, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let (month_start, month_end) = Date::month_bounds(today.year(), today.month())
                .ok_or_else(|| BookError::Other("invalid today".into()))?;
            let tpy = if input.pay_cadence == "times_per_year" {
                input.pay_times_per_year
            } else {
                None
            };
            validate_employment_fields(
                &input.employer_name,
                input.pay_amount,
                &input.pay_basis,
                &input.pay_cadence,
                tpy,
                input.hired_on,
                input.ended_on,
                input.employee_deferral_bps,
                input.match_percent_bps,
                input.annual_match_cap,
            )?;

            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            let mut rec = Map::new();
            rec.insert("person_id".to_string(), Value::from(input.person_id));
            rec.insert(
                "employer_name".to_string(),
                Value::from(input.employer_name.trim()),
            );
            put_opt_str(&mut rec, "job_title", input.job_title);
            rec.insert(
                "hired_on".to_string(),
                Value::from(input.hired_on.to_string()),
            );
            put_opt_date(&mut rec, "ended_on", input.ended_on);
            put_opt_str(&mut rec, "work_phone", input.work_phone);
            put_opt_str(&mut rec, "work_address", input.work_address);
            rec.insert("pay_amount".to_string(), Value::from(input.pay_amount));
            rec.insert("pay_cadence".to_string(), Value::from(input.pay_cadence));
            put_opt_i64(&mut rec, "pay_times_per_year", tpy);
            rec.insert("pay_basis".to_string(), Value::from(input.pay_basis));
            rec.insert("included".to_string(), Value::from(input.included));
            put_opt_str(&mut rec, "payroll_url", input.payroll_url);
            put_opt_str(&mut rec, "retirement_plan_url", input.retirement_plan_url);
            put_opt_i64(&mut rec, "employee_deferral_bps", input.employee_deferral_bps);
            put_opt_i64(&mut rec, "retirement_account_id", input.retirement_account_id);
            put_opt_str(&mut rec, "match_description", input.match_description);
            put_opt_i64(&mut rec, "match_percent_bps", input.match_percent_bps);
            put_opt_i64(&mut rec, "annual_match_cap", input.annual_match_cap);
            put_opt_str(&mut rec, "notes", input.notes);
            rec.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("employment", rec).map_err(map_kit_err)?;
            let row =
                build_single_employment_row_in_txn(&tx, &inserted, false, month_start, month_end)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(row)
        }

        /// Updates an existing employment record with optimistic concurrency (`expected_version`).
        pub fn update_employment(
            &mut self,
            input: UpdateEmployment,
        ) -> Result<EmploymentRow, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let (month_start, month_end) = Date::month_bounds(today.year(), today.month())
                .ok_or_else(|| BookError::Other("invalid today".into()))?;
            let tpy = if input.pay_cadence == "times_per_year" {
                input.pay_times_per_year
            } else {
                None
            };
            validate_employment_fields(
                &input.employer_name,
                input.pay_amount,
                &input.pay_basis,
                &input.pay_cadence,
                tpy,
                input.hired_on,
                input.ended_on,
                input.employee_deferral_bps,
                input.match_percent_bps,
                input.annual_match_cap,
            )?;

            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            let existing = tx
                .get_by_pk("employment", &Value::from(input.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("employment {} not found", input.id)))?;
            let current_version = get_i64(&existing, "version").unwrap_or(1);
            if current_version != input.expected_version {
                return Err(BookError::Conflict);
            }

            let mut patch = Map::new();
            patch.insert("person_id".to_string(), Value::from(input.person_id));
            patch.insert(
                "employer_name".to_string(),
                Value::from(input.employer_name.trim()),
            );
            put_opt_str(&mut patch, "job_title", input.job_title);
            patch.insert(
                "hired_on".to_string(),
                Value::from(input.hired_on.to_string()),
            );
            put_opt_date(&mut patch, "ended_on", input.ended_on);
            put_opt_str(&mut patch, "work_phone", input.work_phone);
            put_opt_str(&mut patch, "work_address", input.work_address);
            patch.insert("pay_amount".to_string(), Value::from(input.pay_amount));
            patch.insert("pay_cadence".to_string(), Value::from(input.pay_cadence));
            put_opt_i64(&mut patch, "pay_times_per_year", tpy);
            patch.insert("pay_basis".to_string(), Value::from(input.pay_basis));
            patch.insert("included".to_string(), Value::from(input.included));
            put_opt_str(&mut patch, "payroll_url", input.payroll_url);
            put_opt_str(&mut patch, "retirement_plan_url", input.retirement_plan_url);
            put_opt_i64(
                &mut patch,
                "employee_deferral_bps",
                input.employee_deferral_bps,
            );
            put_opt_i64(
                &mut patch,
                "retirement_account_id",
                input.retirement_account_id,
            );
            put_opt_str(&mut patch, "match_description", input.match_description);
            put_opt_i64(&mut patch, "match_percent_bps", input.match_percent_bps);
            put_opt_i64(&mut patch, "annual_match_cap", input.annual_match_cap);
            put_opt_str(&mut patch, "notes", input.notes);
            patch.insert(
                "version".to_string(),
                Value::from(next_version(current_version)?),
            );

            let updated = tx
                .update("employment", &Value::from(input.id), patch)
                .map_err(map_kit_err)?;
            let row =
                build_single_employment_row_in_txn(&tx, &updated, true, month_start, month_end)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(row)
        }

        /// Deletes an employment record and its ordered payroll splits.
        pub fn delete_employment(&mut self, id: i64) -> Result<(), BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            for row in tx.all_rows("payroll_split").map_err(map_kit_err)? {
                if get_i64(&row, "employment_id") == Some(id) {
                    if let Some(split_id) = get_i64(&row, "id") {
                        tx.delete("payroll_split", &Value::from(split_id))
                            .map_err(map_kit_err)?;
                    }
                }
            }
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "employment", id)?;
            tx.delete("employment", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Replaces the ordered payroll deposit splits for `employment_id` (`SPEC.md` section 13).
        ///
        /// Allows at most ONE `"remainder"` ("deposit the rest") row, validates every target
        /// account is a cash account, and reconciles positions in place to avoid Kit unique-index
        /// self-collision.
        pub fn set_payroll_splits(
            &mut self,
            employment_id: i64,
            splits: Vec<PayrollSplitInput>,
        ) -> Result<Vec<PayrollSplitRecord>, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;

            if tx
                .get_by_pk("employment", &Value::from(employment_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
            }

            let mut remainder_count = 0usize;
            let mut total_percent_bps: i128 = 0;
            let mut acc_names: HashMap<i64, String> = HashMap::with_capacity(splits.len());
            for split in &splits {
                if !PAYROLL_SPLIT_KINDS.contains(&split.split_kind.as_str()) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                if let std::collections::hash_map::Entry::Vacant(e) =
                    acc_names.entry(split.account_id)
                {
                    let acc = tx
                        .get_by_pk("account", &Value::from(split.account_id))
                        .map_err(map_kit_err)?
                        .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                    let acc_kind = get_str(&acc, "kind").unwrap_or_default();
                    if !is_cash_kind(&acc_kind) {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                    e.insert(row_str_or_empty(&acc, "name"));
                }
                match split.split_kind.as_str() {
                    "percent" => {
                        let bps = split
                            .amount_or_bps
                            .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
                        if !(1..=10_000).contains(&bps) {
                            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                        }
                        total_percent_bps += bps as i128;
                    }
                    "fixed" => {
                        let amt = split
                            .amount_or_bps
                            .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
                        if amt <= 0 {
                            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                        }
                    }
                    "remainder" => {
                        remainder_count += 1;
                        if remainder_count > 1 || split.amount_or_bps.is_some() {
                            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                        }
                    }
                    _ => return Err(BookError::InvalidConstraint(ConstraintKind::Validation)),
                }
            }
            if total_percent_bps > 10_000 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            // Reconcile in place by position (`uq_payroll_split_order` on `(employment_id, position)`).
            let mut existing_by_pos: HashMap<i64, i64> = HashMap::new();
            for row in tx.all_rows("payroll_split").map_err(map_kit_err)? {
                if get_i64(&row, "employment_id") == Some(employment_id) {
                    if let (Some(pos), Some(id)) = (get_i64(&row, "position"), get_i64(&row, "id"))
                    {
                        existing_by_pos.insert(pos, id);
                    }
                }
            }

            let new_len = splits.len() as i64;
            for (&pos, &row_id) in &existing_by_pos {
                if pos >= new_len {
                    tx.delete("payroll_split", &Value::from(row_id))
                        .map_err(map_kit_err)?;
                }
            }

            let mut saved = Vec::with_capacity(splits.len());
            for (idx, split) in splits.into_iter().enumerate() {
                let pos = idx as i64;
                let account_name = acc_names
                    .get(&split.account_id)
                    .cloned()
                    .unwrap_or_default();
                let id = if let Some(&row_id) = existing_by_pos.get(&pos) {
                    let mut patch = Map::new();
                    patch.insert("account_id".to_string(), Value::from(split.account_id));
                    patch.insert(
                        "split_kind".to_string(),
                        Value::from(split.split_kind.as_str()),
                    );
                    put_opt_i64(&mut patch, "amount_or_bps", split.amount_or_bps);
                    tx.update("payroll_split", &Value::from(row_id), patch)
                        .map_err(map_kit_err)?;
                    row_id
                } else {
                    let mut rec = Map::new();
                    rec.insert("employment_id".to_string(), Value::from(employment_id));
                    rec.insert("position".to_string(), Value::from(pos));
                    rec.insert("account_id".to_string(), Value::from(split.account_id));
                    rec.insert(
                        "split_kind".to_string(),
                        Value::from(split.split_kind.as_str()),
                    );
                    put_opt_i64(&mut rec, "amount_or_bps", split.amount_or_bps);
                    let ins = tx.insert("payroll_split", rec).map_err(map_kit_err)?;
                    row_req_i64(&ins, "payroll_split", "id")?
                };
                saved.push(PayrollSplitRecord {
                    id,
                    employment_id,
                    position: pos,
                    account_id: split.account_id,
                    account_name,
                    split_kind: split.split_kind,
                    amount_or_bps: split.amount_or_bps,
                });
            }

            tx.commit().map_err(map_kit_err)?;
            Ok(saved)
        }

        /// Creates a non-paycheck income line (`SPEC.md` section 13).
        pub fn create_income_line(
            &mut self,
            input: NewIncomeLine,
        ) -> Result<IncomeLineRow, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let tpy = if input.cadence == "times_per_year" {
                input.times_per_year
            } else {
                None
            };
            if input.name.trim().is_empty()
                || input.amount < 0
                || cadence_from_str(&input.cadence, tpy).is_none()
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            let mut rec = Map::new();
            rec.insert("name".to_string(), Value::from(input.name.trim()));
            put_opt_i64(&mut rec, "person_id", input.person_id);
            rec.insert("amount".to_string(), Value::from(input.amount));
            rec.insert("cadence".to_string(), Value::from(input.cadence));
            put_opt_i64(&mut rec, "times_per_year", tpy);
            rec.insert("included".to_string(), Value::from(input.included));
            put_opt_str(&mut rec, "notes", input.notes);
            rec.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("income_line", rec).map_err(map_kit_err)?;
            let row = build_single_income_line_row_in_txn(&tx, &inserted)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(row)
        }

        /// Updates a non-paycheck income line with optimistic concurrency (`expected_version`).
        pub fn update_income_line(
            &mut self,
            input: UpdateIncomeLine,
        ) -> Result<IncomeLineRow, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let tpy = if input.cadence == "times_per_year" {
                input.times_per_year
            } else {
                None
            };
            if input.name.trim().is_empty()
                || input.amount < 0
                || cadence_from_str(&input.cadence, tpy).is_none()
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            let existing = tx
                .get_by_pk("income_line", &Value::from(input.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("income_line {} not found", input.id)))?;
            let current_version = get_i64(&existing, "version").unwrap_or(1);
            if current_version != input.expected_version {
                return Err(BookError::Conflict);
            }

            let mut patch = Map::new();
            patch.insert("name".to_string(), Value::from(input.name.trim()));
            put_opt_i64(&mut patch, "person_id", input.person_id);
            patch.insert("amount".to_string(), Value::from(input.amount));
            patch.insert("cadence".to_string(), Value::from(input.cadence));
            put_opt_i64(&mut patch, "times_per_year", tpy);
            patch.insert("included".to_string(), Value::from(input.included));
            put_opt_str(&mut patch, "notes", input.notes);
            patch.insert(
                "version".to_string(),
                Value::from(next_version(current_version)?),
            );

            let updated = tx
                .update("income_line", &Value::from(input.id), patch)
                .map_err(map_kit_err)?;
            let row = build_single_income_line_row_in_txn(&tx, &updated)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(row)
        }

        /// Deletes a non-paycheck income line.
        pub fn delete_income_line(&mut self, id: i64) -> Result<(), BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "income_line", id)?;
            tx.delete("income_line", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Creates a utility or subscription service record (`SPEC.md` section 13).
        pub fn create_service(&mut self, input: NewService) -> Result<ServiceRow, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            validate_service_fields(
                &input.name,
                &input.provider_name,
                input.autopay_day,
                input.rate_numeric_bps,
            )?;

            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            let institution_id = upsert_institution_by_name(&mut tx, &input.provider_name)?;
            let login_id = upsert_service_login(
                &mut tx,
                None,
                institution_id,
                input.property_id,
                input.login_url,
                input.login_username,
            )?;

            let secret_num = clean_opt(input.account_number);
            let derived_last4 = clean_opt(input.last4)
                .or_else(|| secret_num.as_deref().and_then(derive_last4));

            let mut rec = Map::new();
            rec.insert("name".to_string(), Value::from(input.name.trim()));
            rec.insert(
                "provider_name".to_string(),
                Value::from(input.provider_name.trim()),
            );
            rec.insert("institution_id".to_string(), Value::from(institution_id));
            put_opt_str(&mut rec, "account_number", secret_num);
            put_opt_str(&mut rec, "last4", derived_last4);
            put_opt_i64(&mut rec, "login_id", login_id);
            put_opt_str(&mut rec, "service_address", input.service_address);
            put_opt_i64(&mut rec, "property_id", input.property_id);
            put_opt_date(&mut rec, "started_on", input.started_on);
            put_opt_str(&mut rec, "rate_text", input.rate_text);
            put_opt_str(&mut rec, "rate_detail", input.rate_detail);
            put_opt_i64(&mut rec, "rate_numeric_bps", input.rate_numeric_bps);
            put_opt_date(&mut rec, "rate_lock_ends_on", input.rate_lock_ends_on);
            rec.insert("autopay".to_string(), Value::from(input.autopay));
            put_opt_i64(&mut rec, "pay_from_account_id", input.pay_from_account_id);
            put_opt_i64(&mut rec, "autopay_day", input.autopay_day);
            put_opt_date(&mut rec, "prepaid_through", input.prepaid_through);
            put_opt_str(&mut rec, "url", input.url);
            put_opt_str(&mut rec, "notes", input.notes);
            rec.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("service", rec).map_err(map_kit_err)?;
            let row = build_single_service_row_in_txn(&tx, &inserted)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(row)
        }

        /// Updates an existing utility or subscription service record with optimistic concurrency.
        pub fn update_service(&mut self, input: UpdateService) -> Result<ServiceRow, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            validate_service_fields(
                &input.name,
                &input.provider_name,
                input.autopay_day,
                input.rate_numeric_bps,
            )?;

            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            let existing = tx
                .get_by_pk("service", &Value::from(input.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("service {} not found", input.id)))?;
            let current_version = get_i64(&existing, "version").unwrap_or(1);
            if current_version != input.expected_version {
                return Err(BookError::Conflict);
            }

            let institution_id = upsert_institution_by_name(&mut tx, &input.provider_name)?;
            let login_id = upsert_service_login(
                &mut tx,
                get_i64(&existing, "login_id"),
                institution_id,
                input.property_id,
                input.login_url,
                input.login_username,
            )?;

            let mut patch = Map::new();
            patch.insert("name".to_string(), Value::from(input.name.trim()));
            patch.insert(
                "provider_name".to_string(),
                Value::from(input.provider_name.trim()),
            );
            patch.insert("institution_id".to_string(), Value::from(institution_id));
            if input.clear_account_number {
                patch.insert("account_number".to_string(), Value::Null);
                patch.insert("last4".to_string(), Value::Null);
            } else if let Some(acct_num) = clean_opt(input.account_number) {
                let l4 = clean_opt(input.last4).or_else(|| derive_last4(&acct_num));
                patch.insert("account_number".to_string(), Value::from(acct_num));
                put_opt_str(&mut patch, "last4", l4);
            } else if let Some(l4) = clean_opt(input.last4) {
                patch.insert("last4".to_string(), Value::from(l4));
            }
            put_opt_i64(&mut patch, "login_id", login_id);
            put_opt_str(&mut patch, "service_address", input.service_address);
            put_opt_i64(&mut patch, "property_id", input.property_id);
            put_opt_date(&mut patch, "started_on", input.started_on);
            put_opt_str(&mut patch, "rate_text", input.rate_text);
            put_opt_str(&mut patch, "rate_detail", input.rate_detail);
            put_opt_i64(&mut patch, "rate_numeric_bps", input.rate_numeric_bps);
            put_opt_date(&mut patch, "rate_lock_ends_on", input.rate_lock_ends_on);
            patch.insert("autopay".to_string(), Value::from(input.autopay));
            put_opt_i64(&mut patch, "pay_from_account_id", input.pay_from_account_id);
            put_opt_i64(&mut patch, "autopay_day", input.autopay_day);
            put_opt_date(&mut patch, "prepaid_through", input.prepaid_through);
            put_opt_str(&mut patch, "url", input.url);
            put_opt_str(&mut patch, "notes", input.notes);
            patch.insert(
                "version".to_string(),
                Value::from(next_version(current_version)?),
            );

            let updated = tx
                .update("service", &Value::from(input.id), patch)
                .map_err(map_kit_err)?;
            let row = build_single_service_row_in_txn(&tx, &updated)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(row)
        }

        /// Deletes a utility/subscription service (refused by FK if referenced by a budget line).
        pub fn delete_service(&mut self, id: i64) -> Result<(), BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "service", id)?;
            tx.delete("service", &Value::from(id)).map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Lists all non-secret service rows ordered by name, provider, and id.
        pub fn list_services(&self) -> Result<Vec<ServiceRow>, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let tx = db.begin().map_err(map_kit_err)?;
            let raw_services = tx.all_rows("service").map_err(map_kit_err)?;
            let mut logins: HashMap<i64, LoginInfo> = HashMap::new();
            let mut properties: HashMap<i64, PropertyInfo> = HashMap::new();
            let mut accounts: HashMap<i64, AccountInfo> = HashMap::new();
            let mut services = Vec::with_capacity(raw_services.len());
            for row in raw_services {
                if let Some(lid) = get_i64(&row, "login_id") {
                    if let std::collections::hash_map::Entry::Vacant(e) = logins.entry(lid) {
                        if let Some(lrow) = tx
                            .get_by_pk("login", &Value::from(lid))
                            .map_err(map_kit_err)?
                        {
                            e.insert(LoginInfo {
                                username: row_str_or_empty(&lrow, "username"),
                                url: get_str(&lrow, "url"),
                            });
                        }
                    }
                }
                if let Some(pid) = get_i64(&row, "property_id") {
                    if let std::collections::hash_map::Entry::Vacant(e) = properties.entry(pid) {
                        if let Some(prow) = tx
                            .get_by_pk("property", &Value::from(pid))
                            .map_err(map_kit_err)?
                        {
                            e.insert(PropertyInfo {
                                id: pid,
                                nickname: row_str_or_empty(&prow, "nickname"),
                                kind: String::new(),
                                acquired_on: None,
                                closed_on: None,
                                hoa_amount: None,
                                hoa_cadence: None,
                                property_tax_amount: None,
                                property_tax_cadence: None,
                                linked_policy_id: None,
                            });
                        }
                    }
                }
                if let Some(aid) = get_i64(&row, "pay_from_account_id") {
                    if let std::collections::hash_map::Entry::Vacant(e) = accounts.entry(aid) {
                        if let Some(name) = lookup_account_name_in_txn(&tx, Some(aid))? {
                            e.insert(AccountInfo {
                                name,
                                kind: String::new(),
                                subtype: None,
                                login_id: None,
                            });
                        }
                    }
                }
                services.push(build_service_row(&row, &logins, &properties, &accounts));
            }
            services.sort_by(|a, b| {
                (&a.name, &a.provider_name, a.id).cmp(&(&b.name, &b.provider_name, b.id))
            });
            Ok(services)
        }
    }
}
