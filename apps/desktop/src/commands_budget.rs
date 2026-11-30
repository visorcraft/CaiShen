use caishen_core::{
    BudgetContributionFactRow, BudgetLineRow, BudgetLinkItem, BudgetView, EmploymentRow,
    HousingFactRow, IncomeLineRow, NewBudgetLine, NewEmployment, NewIncomeLine, NewService,
    PayrollSplitInput, PayrollSplitRecord, ServiceRow, UpdateBudgetLine, UpdateEmployment,
    UpdateIncomeLine, UpdateService,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use zeroize::Zeroize;

use crate::commands::{
    desktop_commands, parse_optional_date, parse_optional_minor_str, parse_required_date,
    parse_required_minor_str, DesktopService, IpcError,
};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ServiceDto {
    pub id: i64,
    pub name: String,
    pub provider_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub institution_id: Option<i64>,
    pub has_account_number: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account_number: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last4: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub login_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub login_username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub login_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub service_address: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub property_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub property_nickname: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rate_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rate_detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rate_numeric_bps: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rate_lock_ends_on: Option<String>,
    pub autopay: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pay_from_account_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pay_from_account_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub autopay_day: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prepaid_through: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub version: i64,
}

impl From<ServiceRow> for ServiceDto {
    fn from(r: ServiceRow) -> Self {
        Self {
            id: r.id,
            name: r.name,
            provider_name: r.provider_name,
            institution_id: r.institution_id,
            has_account_number: r.has_account_number,
            account_number: None,
            last4: r.last4,
            login_id: r.login_id,
            login_username: r.login_username,
            login_url: r.login_url,
            service_address: r.service_address,
            property_id: r.property_id,
            property_nickname: r.property_nickname,
            started_on: r.started_on.map(|d| d.to_string()),
            rate_text: r.rate_text,
            rate_detail: r.rate_detail,
            rate_numeric_bps: r.rate_numeric_bps,
            rate_lock_ends_on: r.rate_lock_ends_on.map(|d| d.to_string()),
            autopay: r.autopay,
            pay_from_account_id: r.pay_from_account_id,
            pay_from_account_name: r.pay_from_account_name,
            autopay_day: r.autopay_day,
            prepaid_through: r.prepaid_through.map(|d| d.to_string()),
            url: r.url,
            notes: r.notes,
            version: r.version,
        }
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateServiceReq {
    pub name: String,
    pub provider_name: String,
    #[serde(default)]
    pub account_number: Option<String>,
    #[serde(default)]
    pub last4: Option<String>,
    #[serde(default)]
    pub login_url: Option<String>,
    #[serde(default)]
    pub login_username: Option<String>,
    #[serde(default)]
    pub service_address: Option<String>,
    #[serde(default)]
    pub property_id: Option<i64>,
    #[serde(default)]
    pub started_on: Option<String>,
    #[serde(default)]
    pub rate_text: Option<String>,
    #[serde(default)]
    pub rate_detail: Option<String>,
    #[serde(default)]
    pub rate_numeric_bps: Option<i64>,
    #[serde(default)]
    pub rate_lock_ends_on: Option<String>,
    #[serde(default)]
    pub autopay: bool,
    #[serde(default)]
    pub pay_from_account_id: Option<i64>,
    #[serde(default)]
    pub autopay_day: Option<i64>,
    #[serde(default)]
    pub prepaid_through: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

impl Drop for CreateServiceReq {
    fn drop(&mut self) {
        if let Some(ref mut v) = self.account_number {
            v.zeroize();
        }
    }
}

impl std::fmt::Debug for CreateServiceReq {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CreateServiceReq")
            .field("name", &self.name)
            .field("provider_name", &self.provider_name)
            .field(
                "account_number",
                &self.account_number.as_ref().map(|_| "[REDACTED]"),
            )
            .field("last4", &self.last4)
            .finish_non_exhaustive()
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateServiceReq {
    pub id: i64,
    pub expected_version: i64,
    pub name: String,
    pub provider_name: String,
    #[serde(default)]
    pub account_number: Option<String>,
    #[serde(default)]
    pub clear_account_number: bool,
    #[serde(default)]
    pub last4: Option<String>,
    #[serde(default)]
    pub login_url: Option<String>,
    #[serde(default)]
    pub login_username: Option<String>,
    #[serde(default)]
    pub service_address: Option<String>,
    #[serde(default)]
    pub property_id: Option<i64>,
    #[serde(default)]
    pub started_on: Option<String>,
    #[serde(default)]
    pub rate_text: Option<String>,
    #[serde(default)]
    pub rate_detail: Option<String>,
    #[serde(default)]
    pub rate_numeric_bps: Option<i64>,
    #[serde(default)]
    pub rate_lock_ends_on: Option<String>,
    #[serde(default)]
    pub autopay: bool,
    #[serde(default)]
    pub pay_from_account_id: Option<i64>,
    #[serde(default)]
    pub autopay_day: Option<i64>,
    #[serde(default)]
    pub prepaid_through: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

impl Drop for UpdateServiceReq {
    fn drop(&mut self) {
        if let Some(ref mut v) = self.account_number {
            v.zeroize();
        }
    }
}

impl std::fmt::Debug for UpdateServiceReq {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UpdateServiceReq")
            .field("id", &self.id)
            .field("expected_version", &self.expected_version)
            .field("name", &self.name)
            .field(
                "account_number",
                &self.account_number.as_ref().map(|_| "[REDACTED]"),
            )
            .field("last4", &self.last4)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BudgetLineDto {
    pub id: i64,
    pub name: String,
    pub amount_minor: String,
    pub amount_kind: String,
    pub cadence: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub times_per_year: Option<i64>,
    pub monthly_share_minor: String,
    pub effective_monthly_minor: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub due_rule_kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub due_day: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub due_date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pay_from_account_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pay_from_account_name: Option<String>,
    pub autopay: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    pub category: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tag: Option<String>,
    pub included: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prepaid_through: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effective_prepaid_through: Option<String>,
    pub prepaid_skips_this_month: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link_kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked_account_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked_property_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked_service_id: Option<i64>,
    pub linked_policy_ids: Vec<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked_tax_year: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_amount_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_cadence: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_monthly_minor: Option<String>,
    pub source_differs: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payoff_target_date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked_service_started_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked_service_rate_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked_service_rate_lock_ends_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tax_remaining_due_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tax_months_left: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub version: i64,
}

impl From<BudgetLineRow> for BudgetLineDto {
    fn from(r: BudgetLineRow) -> Self {
        Self {
            id: r.id,
            name: r.name,
            amount_minor: r.amount.to_string(),
            amount_kind: r.amount_kind,
            cadence: r.cadence,
            times_per_year: r.times_per_year,
            monthly_share_minor: r.monthly_share_minor.to_string(),
            effective_monthly_minor: r.effective_monthly_minor.to_string(),
            due_rule_kind: r.due_rule_kind,
            due_day: r.due_day,
            due_date: r.due_date.map(|d| d.to_string()),
            pay_from_account_id: r.pay_from_account_id,
            pay_from_account_name: r.pay_from_account_name,
            autopay: r.autopay,
            url: r.url,
            category: r.category,
            tag: r.tag,
            included: r.included,
            prepaid_through: r.prepaid_through.map(|d| d.to_string()),
            effective_prepaid_through: r.effective_prepaid_through.map(|d| d.to_string()),
            prepaid_skips_this_month: r.prepaid_skips_this_month,
            link_kind: r.link_kind,
            linked_account_id: r.linked_account_id,
            linked_property_id: r.linked_property_id,
            linked_service_id: r.linked_service_id,
            linked_policy_ids: r.linked_policy_ids,
            linked_tax_year: r.linked_tax_year,
            source_label: r.source_label,
            source_amount_minor: r.source_amount_minor.map(|v| v.to_string()),
            source_cadence: r.source_cadence,
            source_monthly_minor: r.source_monthly_minor.map(|v| v.to_string()),
            source_differs: r.source_differs,
            payoff_target_date: r.payoff_target_date.map(|d| d.to_string()),
            linked_service_started_on: r.linked_service_started_on.map(|d| d.to_string()),
            linked_service_rate_text: r.linked_service_rate_text,
            linked_service_rate_lock_ends_on: r
                .linked_service_rate_lock_ends_on
                .map(|d| d.to_string()),
            tax_remaining_due_minor: r.tax_remaining_due_minor.map(|v| v.to_string()),
            tax_months_left: r.tax_months_left,
            notes: r.notes,
            version: r.version,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateBudgetLineReq {
    pub name: String,
    pub amount_minor: String,
    pub amount_kind: String,
    pub cadence: String,
    #[serde(default)]
    pub times_per_year: Option<i64>,
    #[serde(default)]
    pub due_rule_kind: Option<String>,
    #[serde(default)]
    pub due_day: Option<i64>,
    #[serde(default)]
    pub due_date: Option<String>,
    #[serde(default)]
    pub pay_from_account_id: Option<i64>,
    #[serde(default)]
    pub autopay: bool,
    #[serde(default)]
    pub url: Option<String>,
    pub category: String,
    #[serde(default)]
    pub tag: Option<String>,
    #[serde(default = "default_true")]
    pub included: bool,
    #[serde(default)]
    pub prepaid_through: Option<String>,
    #[serde(default)]
    pub link_kind: Option<String>,
    #[serde(default)]
    pub linked_account_id: Option<i64>,
    #[serde(default)]
    pub linked_property_id: Option<i64>,
    #[serde(default)]
    pub linked_service_id: Option<i64>,
    #[serde(default)]
    pub linked_policy_ids: Vec<i64>,
    #[serde(default)]
    pub linked_tax_year: Option<i32>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateBudgetLineReq {
    pub id: i64,
    pub expected_version: i64,
    pub name: String,
    pub amount_minor: String,
    pub amount_kind: String,
    pub cadence: String,
    #[serde(default)]
    pub times_per_year: Option<i64>,
    #[serde(default)]
    pub due_rule_kind: Option<String>,
    #[serde(default)]
    pub due_day: Option<i64>,
    #[serde(default)]
    pub due_date: Option<String>,
    #[serde(default)]
    pub pay_from_account_id: Option<i64>,
    #[serde(default)]
    pub autopay: bool,
    #[serde(default)]
    pub url: Option<String>,
    pub category: String,
    #[serde(default)]
    pub tag: Option<String>,
    pub included: bool,
    #[serde(default)]
    pub prepaid_through: Option<String>,
    #[serde(default)]
    pub link_kind: Option<String>,
    #[serde(default)]
    pub linked_account_id: Option<i64>,
    #[serde(default)]
    pub linked_property_id: Option<i64>,
    #[serde(default)]
    pub linked_service_id: Option<i64>,
    #[serde(default)]
    pub linked_policy_ids: Vec<i64>,
    #[serde(default)]
    pub linked_tax_year: Option<i32>,
    #[serde(default)]
    pub notes: Option<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CopyBudgetLineSourceReq {
    pub id: i64,
    pub expected_version: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PayrollSplitInputDto {
    pub account_id: i64,
    pub split_kind: String,
    #[serde(default)]
    pub amount_or_bps: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PayrollSplitDto {
    pub id: i64,
    pub employment_id: i64,
    pub position: i64,
    pub account_id: i64,
    pub account_name: String,
    pub split_kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub amount_or_bps: Option<String>,
}

impl From<PayrollSplitRecord> for PayrollSplitDto {
    fn from(r: PayrollSplitRecord) -> Self {
        Self {
            id: r.id,
            employment_id: r.employment_id,
            position: r.position,
            account_id: r.account_id,
            account_name: r.account_name,
            split_kind: r.split_kind,
            amount_or_bps: r.amount_or_bps.map(|v| v.to_string()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetPayrollSplitsReq {
    pub employment_id: i64,
    pub splits: Vec<PayrollSplitInputDto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EmploymentDto {
    pub id: i64,
    pub person_id: i64,
    pub person_name: String,
    pub employer_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub job_title: Option<String>,
    pub hired_on: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ended_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub work_phone: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub work_address: Option<String>,
    pub pay_amount_minor: String,
    pub pay_cadence: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pay_times_per_year: Option<i64>,
    pub pay_basis: String,
    pub included: bool,
    pub monthly_share_minor: String,
    pub counts_this_month: bool,
    pub effective_monthly_minor: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payroll_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retirement_plan_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub employee_deferral_bps: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retirement_account_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retirement_account_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub match_description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub match_percent_bps: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub annual_match_cap_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub version: i64,
    pub splits: Vec<PayrollSplitDto>,
}

impl From<EmploymentRow> for EmploymentDto {
    fn from(r: EmploymentRow) -> Self {
        Self {
            id: r.id,
            person_id: r.person_id,
            person_name: r.person_name,
            employer_name: r.employer_name,
            job_title: r.job_title,
            hired_on: r.hired_on.to_string(),
            ended_on: r.ended_on.map(|d| d.to_string()),
            work_phone: r.work_phone,
            work_address: r.work_address,
            pay_amount_minor: r.pay_amount.to_string(),
            pay_cadence: r.pay_cadence,
            pay_times_per_year: r.pay_times_per_year,
            pay_basis: r.pay_basis,
            included: r.included,
            monthly_share_minor: r.monthly_share_minor.to_string(),
            counts_this_month: r.counts_this_month,
            effective_monthly_minor: r.effective_monthly_minor.to_string(),
            payroll_url: r.payroll_url,
            retirement_plan_url: r.retirement_plan_url,
            employee_deferral_bps: r.employee_deferral_bps,
            retirement_account_id: r.retirement_account_id,
            retirement_account_name: r.retirement_account_name,
            match_description: r.match_description,
            match_percent_bps: r.match_percent_bps,
            annual_match_cap_minor: r.annual_match_cap.map(|v| v.to_string()),
            notes: r.notes,
            version: r.version,
            splits: r.splits.into_iter().map(PayrollSplitDto::from).collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateEmploymentReq {
    pub person_id: i64,
    pub employer_name: String,
    #[serde(default)]
    pub job_title: Option<String>,
    pub hired_on: String,
    #[serde(default)]
    pub ended_on: Option<String>,
    #[serde(default)]
    pub work_phone: Option<String>,
    #[serde(default)]
    pub work_address: Option<String>,
    pub pay_amount_minor: String,
    pub pay_cadence: String,
    #[serde(default)]
    pub pay_times_per_year: Option<i64>,
    pub pay_basis: String,
    #[serde(default = "default_true")]
    pub included: bool,
    #[serde(default)]
    pub payroll_url: Option<String>,
    #[serde(default)]
    pub retirement_plan_url: Option<String>,
    #[serde(default)]
    pub employee_deferral_bps: Option<i64>,
    #[serde(default)]
    pub retirement_account_id: Option<i64>,
    #[serde(default)]
    pub match_description: Option<String>,
    #[serde(default)]
    pub match_percent_bps: Option<i64>,
    #[serde(default)]
    pub annual_match_cap_minor: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateEmploymentReq {
    pub id: i64,
    pub expected_version: i64,
    pub person_id: i64,
    pub employer_name: String,
    #[serde(default)]
    pub job_title: Option<String>,
    pub hired_on: String,
    #[serde(default)]
    pub ended_on: Option<String>,
    #[serde(default)]
    pub work_phone: Option<String>,
    #[serde(default)]
    pub work_address: Option<String>,
    pub pay_amount_minor: String,
    pub pay_cadence: String,
    #[serde(default)]
    pub pay_times_per_year: Option<i64>,
    pub pay_basis: String,
    pub included: bool,
    #[serde(default)]
    pub payroll_url: Option<String>,
    #[serde(default)]
    pub retirement_plan_url: Option<String>,
    #[serde(default)]
    pub employee_deferral_bps: Option<i64>,
    #[serde(default)]
    pub retirement_account_id: Option<i64>,
    #[serde(default)]
    pub match_description: Option<String>,
    #[serde(default)]
    pub match_percent_bps: Option<i64>,
    #[serde(default)]
    pub annual_match_cap_minor: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IncomeLineDto {
    pub id: i64,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub person_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub person_name: Option<String>,
    pub amount_minor: String,
    pub cadence: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub times_per_year: Option<i64>,
    pub included: bool,
    pub monthly_share_minor: String,
    pub effective_monthly_minor: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub version: i64,
}

impl From<IncomeLineRow> for IncomeLineDto {
    fn from(r: IncomeLineRow) -> Self {
        Self {
            id: r.id,
            name: r.name,
            person_id: r.person_id,
            person_name: r.person_name,
            amount_minor: r.amount.to_string(),
            cadence: r.cadence,
            times_per_year: r.times_per_year,
            included: r.included,
            monthly_share_minor: r.monthly_share_minor.to_string(),
            effective_monthly_minor: r.effective_monthly_minor.to_string(),
            notes: r.notes,
            version: r.version,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateIncomeLineReq {
    pub name: String,
    #[serde(default)]
    pub person_id: Option<i64>,
    pub amount_minor: String,
    pub cadence: String,
    #[serde(default)]
    pub times_per_year: Option<i64>,
    #[serde(default = "default_true")]
    pub included: bool,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateIncomeLineReq {
    pub id: i64,
    pub expected_version: i64,
    pub name: String,
    #[serde(default)]
    pub person_id: Option<i64>,
    pub amount_minor: String,
    pub cadence: String,
    #[serde(default)]
    pub times_per_year: Option<i64>,
    pub included: bool,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HousingFactDto {
    pub property_id: i64,
    pub nickname: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hoa_amount_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hoa_cadence: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hoa_monthly_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub property_tax_amount_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub property_tax_cadence: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub property_tax_monthly_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub home_policy_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub home_policy_carrier: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub home_policy_premium_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub home_policy_cadence: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub home_policy_monthly_minor: Option<String>,
}

impl From<HousingFactRow> for HousingFactDto {
    fn from(r: HousingFactRow) -> Self {
        Self {
            property_id: r.property_id,
            nickname: r.nickname,
            kind: r.kind,
            hoa_amount_minor: r.hoa_amount.map(|v| v.to_string()),
            hoa_cadence: r.hoa_cadence,
            hoa_monthly_minor: r.hoa_monthly_minor.map(|v| v.to_string()),
            property_tax_amount_minor: r.property_tax_amount.map(|v| v.to_string()),
            property_tax_cadence: r.property_tax_cadence,
            property_tax_monthly_minor: r.property_tax_monthly_minor.map(|v| v.to_string()),
            home_policy_id: r.home_policy_id,
            home_policy_carrier: r.home_policy_carrier,
            home_policy_premium_minor: r.home_policy_premium.map(|v| v.to_string()),
            home_policy_cadence: r.home_policy_cadence,
            home_policy_monthly_minor: r.home_policy_monthly_minor.map(|v| v.to_string()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BudgetContributionFactDto {
    pub account_id: i64,
    pub account_name: String,
    pub account_kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtype: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub primary_owner_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub primary_owner_name: Option<String>,
    pub planned_monthly_minor: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ytd_employee_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub annual_limit_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shared_remaining_room_minor: Option<String>,
    pub over_limit: bool,
}

impl From<BudgetContributionFactRow> for BudgetContributionFactDto {
    fn from(r: BudgetContributionFactRow) -> Self {
        Self {
            account_id: r.account_id,
            account_name: r.account_name,
            account_kind: r.account_kind,
            subtype: r.subtype,
            primary_owner_id: r.primary_owner_id,
            primary_owner_name: r.primary_owner_name,
            planned_monthly_minor: r.planned_monthly_minor.to_string(),
            ytd_employee_minor: r.ytd_employee_minor.map(|v| v.to_string()),
            annual_limit_minor: r.annual_limit_minor.map(|v| v.to_string()),
            shared_remaining_room_minor: r.shared_remaining_room_minor.map(|v| v.to_string()),
            over_limit: r.over_limit,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BudgetLinkDto {
    pub source_kind: String,
    pub source_id: i64,
    pub label: String,
    pub url: String,
}

impl From<BudgetLinkItem> for BudgetLinkDto {
    fn from(r: BudgetLinkItem) -> Self {
        Self {
            source_kind: r.source_kind,
            source_id: r.source_id,
            label: r.label,
            url: r.url,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BudgetViewDto {
    pub year: i32,
    pub month: u8,
    pub month_start: String,
    pub month_end: String,
    pub income_monthly_minor: String,
    pub bills_monthly_minor: String,
    pub after_bills_monthly_minor: String,
    pub spending_monthly_minor: String,
    pub after_spending_monthly_minor: String,
    pub annualized_income_minor: String,
    pub annualized_bills_minor: String,
    pub annualized_after_bills_minor: String,
    pub annualized_spending_minor: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stated_annual_after_tax_income_minor: Option<String>,
    pub budget_settings_version: i64,
    pub lines: Vec<BudgetLineDto>,
    pub employments: Vec<EmploymentDto>,
    pub income_lines: Vec<IncomeLineDto>,
    pub housing_facts: Vec<HousingFactDto>,
    pub services: Vec<ServiceDto>,
    pub contribution_facts: Vec<BudgetContributionFactDto>,
    pub links: Vec<BudgetLinkDto>,
}

impl From<BudgetView> for BudgetViewDto {
    fn from(v: BudgetView) -> Self {
        Self {
            year: v.year,
            month: v.month,
            month_start: v.month_start.to_string(),
            month_end: v.month_end.to_string(),
            income_monthly_minor: v.income_monthly_minor.to_string(),
            bills_monthly_minor: v.bills_monthly_minor.to_string(),
            after_bills_monthly_minor: v.after_bills_monthly_minor.to_string(),
            spending_monthly_minor: v.spending_monthly_minor.to_string(),
            after_spending_monthly_minor: v.after_spending_monthly_minor.to_string(),
            annualized_income_minor: v.annualized_income_minor.to_string(),
            annualized_bills_minor: v.annualized_bills_minor.to_string(),
            annualized_after_bills_minor: v.annualized_after_bills_minor.to_string(),
            annualized_spending_minor: v.annualized_spending_minor.to_string(),
            stated_annual_after_tax_income_minor: v
                .stated_annual_after_tax_income_minor
                .map(|x| x.to_string()),
            budget_settings_version: v.budget_settings_version,
            lines: v.lines.into_iter().map(BudgetLineDto::from).collect(),
            employments: v.employments.into_iter().map(EmploymentDto::from).collect(),
            income_lines: v
                .income_lines
                .into_iter()
                .map(IncomeLineDto::from)
                .collect(),
            housing_facts: v
                .housing_facts
                .into_iter()
                .map(HousingFactDto::from)
                .collect(),
            services: v.services.into_iter().map(ServiceDto::from).collect(),
            contribution_facts: v
                .contribution_facts
                .into_iter()
                .map(BudgetContributionFactDto::from)
                .collect(),
            links: v.links.into_iter().map(BudgetLinkDto::from).collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetStatedAnnualIncomeReq {
    #[serde(default)]
    pub amount_minor: Option<String>,
    pub expected_version: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StatedAnnualIncomeDto {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub amount_minor: Option<String>,
    pub version: i64,
}

impl DesktopService {
    pub fn get_budget_view(&self, year: i32, month: u8) -> Result<BudgetViewDto, IpcError> {
        if let Some(res) = self.try_hosted_with("get_budget_view", || {
            json!({ "year": &year, "month": &month })
        }) {
            return res;
        }
        let (view, numbers) = self.with_book_read(|book| {
            let view = book.budget_view(year, month)?;
            let numbers = book.service_account_numbers()?;
            Ok((view, numbers))
        })?;
        let mut dto = BudgetViewDto::from(view);
        for svc in &mut dto.services {
            svc.account_number = numbers.get(&svc.id).cloned();
        }
        Ok(dto)
    }

    pub fn set_stated_annual_after_tax_income(
        &self,
        req: SetStatedAnnualIncomeReq,
    ) -> Result<StatedAnnualIncomeDto, IpcError> {
        if let Some(res) = self.try_hosted_with("set_stated_annual_after_tax_income", || {
            json!({ "req": &req })
        }) {
            return res;
        }
        let amount = parse_optional_minor_str(req.amount_minor.as_deref())?;
        let (saved, version) = self.with_book_write(|book| {
            book.set_stated_annual_after_tax_income(amount, req.expected_version)
        })?;
        Ok(StatedAnnualIncomeDto {
            amount_minor: saved.map(|v| v.to_string()),
            version,
        })
    }

    pub fn create_budget_line(&self, req: CreateBudgetLineReq) -> Result<BudgetLineDto, IpcError> {
        if let Some(res) = self.try_hosted_with("create_budget_line", || json!({ "req": &req })) {
            return res;
        }
        let amount = parse_required_minor_str(&req.amount_minor)?;
        let due_date = parse_optional_date(req.due_date.as_deref())?;
        let prepaid_through = parse_optional_date(req.prepaid_through.as_deref())?;
        let created = self.with_book_write(|book| {
            book.create_budget_line(NewBudgetLine {
                name: req.name,
                amount,
                amount_kind: req.amount_kind,
                cadence: req.cadence,
                times_per_year: req.times_per_year,
                due_rule_kind: req.due_rule_kind,
                due_day: req.due_day,
                due_date,
                pay_from_account_id: req.pay_from_account_id,
                autopay: req.autopay,
                url: req.url,
                category: req.category,
                tag: req.tag,
                included: req.included,
                prepaid_through,
                link_kind: req.link_kind,
                linked_account_id: req.linked_account_id,
                linked_property_id: req.linked_property_id,
                linked_service_id: req.linked_service_id,
                linked_policy_ids: req.linked_policy_ids,
                linked_tax_year: req.linked_tax_year,
                notes: req.notes,
            })
        })?;
        Ok(BudgetLineDto::from(created))
    }

    pub fn update_budget_line(&self, req: UpdateBudgetLineReq) -> Result<BudgetLineDto, IpcError> {
        if let Some(res) = self.try_hosted_with("update_budget_line", || json!({ "req": &req })) {
            return res;
        }
        let amount = parse_required_minor_str(&req.amount_minor)?;
        let due_date = parse_optional_date(req.due_date.as_deref())?;
        let prepaid_through = parse_optional_date(req.prepaid_through.as_deref())?;
        let updated = self.with_book_write(|book| {
            book.update_budget_line(UpdateBudgetLine {
                id: req.id,
                expected_version: req.expected_version,
                name: req.name,
                amount,
                amount_kind: req.amount_kind,
                cadence: req.cadence,
                times_per_year: req.times_per_year,
                due_rule_kind: req.due_rule_kind,
                due_day: req.due_day,
                due_date,
                pay_from_account_id: req.pay_from_account_id,
                autopay: req.autopay,
                url: req.url,
                category: req.category,
                tag: req.tag,
                included: req.included,
                prepaid_through,
                link_kind: req.link_kind,
                linked_account_id: req.linked_account_id,
                linked_property_id: req.linked_property_id,
                linked_service_id: req.linked_service_id,
                linked_policy_ids: req.linked_policy_ids,
                linked_tax_year: req.linked_tax_year,
                notes: req.notes,
            })
        })?;
        Ok(BudgetLineDto::from(updated))
    }

    pub fn delete_budget_line(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted_with("delete_budget_line", || json!({ "id": &id })) {
            return res;
        }
        self.with_book_write(|book| book.delete_budget_line(id))
    }

    pub fn copy_budget_line_from_source(
        &self,
        req: CopyBudgetLineSourceReq,
    ) -> Result<BudgetLineDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("copy_budget_line_from_source", || json!({ "req": &req }))
        {
            return res;
        }
        let updated =
            self.with_book_write(|book| book.copy_budget_line_from_source(req.id, req.expected_version))?;
        Ok(BudgetLineDto::from(updated))
    }

    pub fn create_employment(&self, req: CreateEmploymentReq) -> Result<EmploymentDto, IpcError> {
        if let Some(res) = self.try_hosted_with("create_employment", || json!({ "req": &req })) {
            return res;
        }
        let hired_on = parse_required_date(&req.hired_on)?;
        let ended_on = parse_optional_date(req.ended_on.as_deref())?;
        let pay_amount = parse_required_minor_str(&req.pay_amount_minor)?;
        let annual_match_cap = parse_optional_minor_str(req.annual_match_cap_minor.as_deref())?;
        let created = self.with_book_write(|book| {
            book.create_employment(NewEmployment {
                person_id: req.person_id,
                employer_name: req.employer_name,
                job_title: req.job_title,
                hired_on,
                ended_on,
                work_phone: req.work_phone,
                work_address: req.work_address,
                pay_amount,
                pay_cadence: req.pay_cadence,
                pay_times_per_year: req.pay_times_per_year,
                pay_basis: req.pay_basis,
                included: req.included,
                payroll_url: req.payroll_url,
                retirement_plan_url: req.retirement_plan_url,
                employee_deferral_bps: req.employee_deferral_bps,
                retirement_account_id: req.retirement_account_id,
                match_description: req.match_description,
                match_percent_bps: req.match_percent_bps,
                annual_match_cap,
                notes: req.notes,
            })
        })?;
        Ok(EmploymentDto::from(created))
    }

    pub fn update_employment(&self, req: UpdateEmploymentReq) -> Result<EmploymentDto, IpcError> {
        if let Some(res) = self.try_hosted_with("update_employment", || json!({ "req": &req })) {
            return res;
        }
        let hired_on = parse_required_date(&req.hired_on)?;
        let ended_on = parse_optional_date(req.ended_on.as_deref())?;
        let pay_amount = parse_required_minor_str(&req.pay_amount_minor)?;
        let annual_match_cap = parse_optional_minor_str(req.annual_match_cap_minor.as_deref())?;
        let updated = self.with_book_write(|book| {
            book.update_employment(UpdateEmployment {
                id: req.id,
                expected_version: req.expected_version,
                person_id: req.person_id,
                employer_name: req.employer_name,
                job_title: req.job_title,
                hired_on,
                ended_on,
                work_phone: req.work_phone,
                work_address: req.work_address,
                pay_amount,
                pay_cadence: req.pay_cadence,
                pay_times_per_year: req.pay_times_per_year,
                pay_basis: req.pay_basis,
                included: req.included,
                payroll_url: req.payroll_url,
                retirement_plan_url: req.retirement_plan_url,
                employee_deferral_bps: req.employee_deferral_bps,
                retirement_account_id: req.retirement_account_id,
                match_description: req.match_description,
                match_percent_bps: req.match_percent_bps,
                annual_match_cap,
                notes: req.notes,
            })
        })?;
        Ok(EmploymentDto::from(updated))
    }

    pub fn delete_employment(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted_with("delete_employment", || json!({ "id": &id })) {
            return res;
        }
        self.with_book_write(|book| book.delete_employment(id))
    }

    pub fn set_payroll_splits(
        &self,
        req: SetPayrollSplitsReq,
    ) -> Result<Vec<PayrollSplitDto>, IpcError> {
        if let Some(res) = self.try_hosted_with("set_payroll_splits", || json!({ "req": &req })) {
            return res;
        }
        let mut splits = Vec::with_capacity(req.splits.len());
        for s in req.splits {
            splits.push(PayrollSplitInput {
                account_id: s.account_id,
                split_kind: s.split_kind,
                amount_or_bps: parse_optional_minor_str(s.amount_or_bps.as_deref())?,
            });
        }
        let saved =
            self.with_book_write(|book| book.set_payroll_splits(req.employment_id, splits))?;
        Ok(saved.into_iter().map(PayrollSplitDto::from).collect())
    }

    pub fn create_income_line(&self, req: CreateIncomeLineReq) -> Result<IncomeLineDto, IpcError> {
        if let Some(res) = self.try_hosted_with("create_income_line", || json!({ "req": &req })) {
            return res;
        }
        let amount = parse_required_minor_str(&req.amount_minor)?;
        let created = self.with_book_write(|book| {
            book.create_income_line(NewIncomeLine {
                name: req.name,
                person_id: req.person_id,
                amount,
                cadence: req.cadence,
                times_per_year: req.times_per_year,
                included: req.included,
                notes: req.notes,
            })
        })?;
        Ok(IncomeLineDto::from(created))
    }

    pub fn update_income_line(&self, req: UpdateIncomeLineReq) -> Result<IncomeLineDto, IpcError> {
        if let Some(res) = self.try_hosted_with("update_income_line", || json!({ "req": &req })) {
            return res;
        }
        let amount = parse_required_minor_str(&req.amount_minor)?;
        let updated = self.with_book_write(|book| {
            book.update_income_line(UpdateIncomeLine {
                id: req.id,
                expected_version: req.expected_version,
                name: req.name,
                person_id: req.person_id,
                amount,
                cadence: req.cadence,
                times_per_year: req.times_per_year,
                included: req.included,
                notes: req.notes,
            })
        })?;
        Ok(IncomeLineDto::from(updated))
    }

    pub fn delete_income_line(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted_with("delete_income_line", || json!({ "id": &id })) {
            return res;
        }
        self.with_book_write(|book| book.delete_income_line(id))
    }

    pub fn list_services(&self) -> Result<Vec<ServiceDto>, IpcError> {
        if let Some(res) = self.try_hosted_null("list_services") {
            return res;
        }
        let (rows, numbers) = self.with_book_read(|book| {
            let rows = book.list_services()?;
            let numbers = book.service_account_numbers()?;
            Ok((rows, numbers))
        })?;
        Ok(rows
            .into_iter()
            .map(|r| {
                let mut dto = ServiceDto::from(r);
                dto.account_number = numbers.get(&dto.id).cloned();
                dto
            })
            .collect())
    }

    pub fn create_service(&self, mut req: CreateServiceReq) -> Result<ServiceDto, IpcError> {
        if let Some(res) = self.try_hosted_with("create_service", || json!({ "req": &req })) {
            return res;
        }
        let started_on = parse_optional_date(req.started_on.as_deref())?;
        let rate_lock_ends_on = parse_optional_date(req.rate_lock_ends_on.as_deref())?;
        let prepaid_through = parse_optional_date(req.prepaid_through.as_deref())?;
        let (created, num) = self.with_book_write(|book| {
            let created = book.create_service(NewService {
                name: std::mem::take(&mut req.name),
                provider_name: std::mem::take(&mut req.provider_name),
                account_number: req.account_number.take(),
                last4: req.last4.take(),
                login_url: req.login_url.take(),
                login_username: req.login_username.take(),
                service_address: req.service_address.take(),
                property_id: req.property_id,
                started_on,
                rate_text: req.rate_text.take(),
                rate_detail: req.rate_detail.take(),
                rate_numeric_bps: req.rate_numeric_bps,
                rate_lock_ends_on,
                autopay: req.autopay,
                pay_from_account_id: req.pay_from_account_id,
                autopay_day: req.autopay_day,
                prepaid_through,
                url: req.url.take(),
                notes: req.notes.take(),
            })?;
            let num = book
                .reveal_secret("service", created.id, "account_number")
                .ok()
                .flatten();
            Ok((created, num))
        })?;
        let mut dto = ServiceDto::from(created);
        dto.account_number = num;
        Ok(dto)
    }

    pub fn update_service(&self, mut req: UpdateServiceReq) -> Result<ServiceDto, IpcError> {
        if let Some(res) = self.try_hosted_with("update_service", || json!({ "req": &req })) {
            return res;
        }
        let started_on = parse_optional_date(req.started_on.as_deref())?;
        let rate_lock_ends_on = parse_optional_date(req.rate_lock_ends_on.as_deref())?;
        let prepaid_through = parse_optional_date(req.prepaid_through.as_deref())?;
        let (updated, num) = self.with_book_write(|book| {
            let updated = book.update_service(UpdateService {
                id: req.id,
                expected_version: req.expected_version,
                name: std::mem::take(&mut req.name),
                provider_name: std::mem::take(&mut req.provider_name),
                account_number: req.account_number.take(),
                clear_account_number: req.clear_account_number,
                last4: req.last4.take(),
                login_url: req.login_url.take(),
                login_username: req.login_username.take(),
                service_address: req.service_address.take(),
                property_id: req.property_id,
                started_on,
                rate_text: req.rate_text.take(),
                rate_detail: req.rate_detail.take(),
                rate_numeric_bps: req.rate_numeric_bps,
                rate_lock_ends_on,
                autopay: req.autopay,
                pay_from_account_id: req.pay_from_account_id,
                autopay_day: req.autopay_day,
                prepaid_through,
                url: req.url.take(),
                notes: req.notes.take(),
            })?;
            let num = book
                .reveal_secret("service", updated.id, "account_number")
                .ok()
                .flatten();
            Ok((updated, num))
        })?;
        let mut dto = ServiceDto::from(updated);
        dto.account_number = num;
        Ok(dto)
    }

    pub fn delete_service(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted_with("delete_service", || json!({ "id": &id })) {
            return res;
        }
        self.with_book_write(|book| book.delete_service(id))
    }
}

desktop_commands! {
    get_budget_view(year: i32, month: u8) -> BudgetViewDto;
    set_stated_annual_after_tax_income(req: SetStatedAnnualIncomeReq) -> StatedAnnualIncomeDto;
    create_budget_line(req: CreateBudgetLineReq) -> BudgetLineDto;
    update_budget_line(req: UpdateBudgetLineReq) -> BudgetLineDto;
    delete_budget_line(id: i64) -> ();
    copy_budget_line_from_source(req: CopyBudgetLineSourceReq) -> BudgetLineDto;
    create_employment(req: CreateEmploymentReq) -> EmploymentDto;
    update_employment(req: UpdateEmploymentReq) -> EmploymentDto;
    delete_employment(id: i64) -> ();
    set_payroll_splits(req: SetPayrollSplitsReq) -> Vec<PayrollSplitDto>;
    create_income_line(req: CreateIncomeLineReq) -> IncomeLineDto;
    update_income_line(req: UpdateIncomeLineReq) -> IncomeLineDto;
    delete_income_line(id: i64) -> ();
    list_services() -> Vec<ServiceDto>;
    create_service(req: CreateServiceReq) -> ServiceDto;
    update_service(req: UpdateServiceReq) -> ServiceDto;
    delete_service(id: i64) -> ();
}
