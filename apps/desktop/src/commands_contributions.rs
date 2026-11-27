use caishen_core::{
    ContributionAccountSummary, ContributionEntryRow, ContributionLimitRow, ContributionRoomRow,
    ContributionsOverview, Date, NewContributionEntry, UpdateContributionEntry,
    UpsertContributionLimit,
};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::commands::{map_book_error, run_blocking, DesktopService, IpcError};

fn parse_required_minor_str(value: &str) -> Result<i64, IpcError> {
    value
        .trim()
        .parse::<i64>()
        .map_err(|_| IpcError::new("invalid_constraint"))
}

fn parse_required_date(value: &str) -> Result<Date, IpcError> {
    Date::parse_iso(value.trim()).ok_or_else(|| IpcError::new("invalid_constraint"))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContributionLimitDto {
    pub id: i64,
    pub person_id: i64,
    pub person_name: String,
    pub subtype_id: i64,
    pub account_kind: String,
    pub subtype_code: String,
    pub subtype_label: String,
    pub tax_year: i32,
    pub limit_amount_minor: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    pub seeded: bool,
    pub version: i64,
}

impl From<ContributionLimitRow> for ContributionLimitDto {
    fn from(r: ContributionLimitRow) -> Self {
        Self {
            id: r.id,
            person_id: r.person_id,
            person_name: r.person_name,
            subtype_id: r.subtype_id,
            account_kind: r.account_kind,
            subtype_code: r.subtype_code,
            subtype_label: r.subtype_label,
            tax_year: r.tax_year,
            limit_amount_minor: r.limit_amount.to_string(),
            note: r.note,
            seeded: r.seeded,
            version: r.version,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpsertContributionLimitReq {
    pub person_id: i64,
    pub subtype_id: i64,
    pub tax_year: i32,
    pub limit_amount_minor: String,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContributionEntryDto {
    pub id: i64,
    pub account_id: i64,
    pub account_name: String,
    pub account_kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtype_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtype_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub primary_owner_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub primary_owner_name: Option<String>,
    pub contributed_on: String,
    pub tax_year: i32,
    pub amount_minor: String,
    pub source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub over_limit: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shared_remaining_room_minor: Option<String>,
    pub version: i64,
}

impl From<ContributionEntryRow> for ContributionEntryDto {
    fn from(r: ContributionEntryRow) -> Self {
        Self {
            id: r.id,
            account_id: r.account_id,
            account_name: r.account_name,
            account_kind: r.account_kind,
            subtype_id: r.subtype_id,
            subtype_label: r.subtype_label,
            primary_owner_id: r.primary_owner_id,
            primary_owner_name: r.primary_owner_name,
            contributed_on: r.contributed_on.to_string(),
            tax_year: r.tax_year,
            amount_minor: r.amount.to_string(),
            source: r.source,
            notes: r.notes,
            over_limit: r.over_limit,
            shared_remaining_room_minor: r.shared_remaining_room_minor.map(|v| v.to_string()),
            version: r.version,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AddContributionEntryReq {
    pub account_id: i64,
    pub contributed_on: String,
    pub tax_year: i32,
    pub amount_minor: String,
    pub source: String,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateContributionEntryReq {
    pub id: i64,
    pub expected_version: i64,
    pub account_id: i64,
    pub contributed_on: String,
    pub tax_year: i32,
    pub amount_minor: String,
    pub source: String,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContributionAccountSummaryDto {
    pub account_id: i64,
    pub account_name: String,
    pub ytd_employee_minor: String,
    pub ytd_employer_minor: String,
    pub ytd_rollover_minor: String,
}

impl From<ContributionAccountSummary> for ContributionAccountSummaryDto {
    fn from(r: ContributionAccountSummary) -> Self {
        Self {
            account_id: r.account_id,
            account_name: r.account_name,
            ytd_employee_minor: r.ytd_employee_minor.to_string(),
            ytd_employer_minor: r.ytd_employer_minor.to_string(),
            ytd_rollover_minor: r.ytd_rollover_minor.to_string(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContributionRoomDto {
    pub person_id: i64,
    pub person_name: String,
    pub subtype_id: i64,
    pub account_kind: String,
    pub subtype_code: String,
    pub subtype_label: String,
    pub tax_year: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit_amount_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit_note: Option<String>,
    pub limit_seeded: bool,
    pub employee_used_minor: String,
    pub employer_total_minor: String,
    pub rollover_total_minor: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remaining_room_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub percent_used_bps: Option<i64>,
    pub at_90_percent: bool,
    pub at_100_percent: bool,
    pub over_limit: bool,
    pub accounts: Vec<ContributionAccountSummaryDto>,
}

impl From<ContributionRoomRow> for ContributionRoomDto {
    fn from(r: ContributionRoomRow) -> Self {
        Self {
            person_id: r.person_id,
            person_name: r.person_name,
            subtype_id: r.subtype_id,
            account_kind: r.account_kind,
            subtype_code: r.subtype_code,
            subtype_label: r.subtype_label,
            tax_year: r.tax_year,
            limit_id: r.limit_id,
            limit_amount_minor: r.limit_amount.map(|v| v.to_string()),
            limit_note: r.limit_note,
            limit_seeded: r.limit_seeded,
            employee_used_minor: r.employee_used_minor.to_string(),
            employer_total_minor: r.employer_total_minor.to_string(),
            rollover_total_minor: r.rollover_total_minor.to_string(),
            remaining_room_minor: r.remaining_room_minor.map(|v| v.to_string()),
            percent_used_bps: r.percent_used_bps,
            at_90_percent: r.at_90_percent,
            at_100_percent: r.at_100_percent,
            over_limit: r.over_limit,
            accounts: r
                .accounts
                .into_iter()
                .map(ContributionAccountSummaryDto::from)
                .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContributionsOverviewDto {
    pub tax_year: i32,
    pub starter_notice_visible: bool,
    pub rooms: Vec<ContributionRoomDto>,
    pub limits: Vec<ContributionLimitDto>,
    pub entries: Vec<ContributionEntryDto>,
}

impl From<ContributionsOverview> for ContributionsOverviewDto {
    fn from(v: ContributionsOverview) -> Self {
        Self {
            tax_year: v.tax_year,
            starter_notice_visible: v.starter_notice_visible,
            rooms: v.rooms.into_iter().map(ContributionRoomDto::from).collect(),
            limits: v
                .limits
                .into_iter()
                .map(ContributionLimitDto::from)
                .collect(),
            entries: v
                .entries
                .into_iter()
                .map(ContributionEntryDto::from)
                .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SeedStarterLimitsDto {
    pub tax_year: i32,
    pub inserted_count: usize,
}

impl DesktopService {
    pub fn get_contributions_overview(
        &self,
        tax_year: i32,
    ) -> Result<ContributionsOverviewDto, IpcError> {
        if let Some(res) = self.try_hosted("get_contributions_overview", serde_json::json!({ "tax_year": &tax_year })) {
            return res;
        }
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let overview = book
            .contributions_overview(tax_year)
            .map_err(map_book_error)?;
        Ok(ContributionsOverviewDto::from(overview))
    }

    pub fn seed_starter_contribution_limits(
        &self,
        tax_year: i32,
    ) -> Result<SeedStarterLimitsDto, IpcError> {
        if let Some(res) = self.try_hosted("seed_starter_contribution_limits", serde_json::json!({ "tax_year": &tax_year })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let inserted_count = book
            .seed_starter_contribution_limits(tax_year)
            .map_err(map_book_error)?;
        Ok(SeedStarterLimitsDto {
            tax_year,
            inserted_count,
        })
    }

    pub fn acknowledge_contribution_starter_notice(&self, tax_year: i32) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted("acknowledge_contribution_starter_notice", serde_json::json!({ "tax_year": &tax_year })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        book.acknowledge_contribution_starter_notice(tax_year)
            .map_err(map_book_error)
    }

    pub fn upsert_contribution_limit(
        &self,
        req: UpsertContributionLimitReq,
    ) -> Result<ContributionLimitDto, IpcError> {
        if let Some(res) = self.try_hosted("upsert_contribution_limit", serde_json::json!({ "req": &req })) {
            return res;
        }
        let limit_amount = parse_required_minor_str(&req.limit_amount_minor)?;
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .upsert_contribution_limit(UpsertContributionLimit {
                person_id: req.person_id,
                subtype_id: req.subtype_id,
                tax_year: req.tax_year,
                limit_amount,
                note: req.note,
            })
            .map_err(map_book_error)?;
        Ok(ContributionLimitDto::from(saved))
    }

    pub fn delete_contribution_limit(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted("delete_contribution_limit", serde_json::json!({ "id": &id })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        book.delete_contribution_limit(id).map_err(map_book_error)
    }

    pub fn add_contribution_entry(
        &self,
        req: AddContributionEntryReq,
    ) -> Result<ContributionEntryDto, IpcError> {
        if let Some(res) = self.try_hosted("add_contribution_entry", serde_json::json!({ "req": &req })) {
            return res;
        }
        let contributed_on = parse_required_date(&req.contributed_on)?;
        let amount = parse_required_minor_str(&req.amount_minor)?;
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .add_contribution_entry(NewContributionEntry {
                account_id: req.account_id,
                contributed_on,
                tax_year: req.tax_year,
                amount,
                source: req.source,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(ContributionEntryDto::from(saved))
    }

    pub fn update_contribution_entry(
        &self,
        req: UpdateContributionEntryReq,
    ) -> Result<ContributionEntryDto, IpcError> {
        if let Some(res) = self.try_hosted("update_contribution_entry", serde_json::json!({ "req": &req })) {
            return res;
        }
        let contributed_on = parse_required_date(&req.contributed_on)?;
        let amount = parse_required_minor_str(&req.amount_minor)?;
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .update_contribution_entry(UpdateContributionEntry {
                id: req.id,
                expected_version: req.expected_version,
                account_id: req.account_id,
                contributed_on,
                tax_year: req.tax_year,
                amount,
                source: req.source,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(ContributionEntryDto::from(saved))
    }

    pub fn delete_contribution_entry(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted("delete_contribution_entry", serde_json::json!({ "id": &id })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        book.delete_contribution_entry(id).map_err(map_book_error)
    }
}

#[tauri::command(rename_all = "snake_case")]
pub async fn get_contributions_overview(
    state: State<'_, DesktopService>,
    tax_year: i32,
) -> Result<ContributionsOverviewDto, IpcError> {
    run_blocking(state, move |svc| svc.get_contributions_overview(tax_year)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn seed_starter_contribution_limits(
    state: State<'_, DesktopService>,
    tax_year: i32,
) -> Result<SeedStarterLimitsDto, IpcError> {
    run_blocking(state, move |svc| {
        svc.seed_starter_contribution_limits(tax_year)
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn acknowledge_contribution_starter_notice(
    state: State<'_, DesktopService>,
    tax_year: i32,
) -> Result<(), IpcError> {
    run_blocking(state, move |svc| {
        svc.acknowledge_contribution_starter_notice(tax_year)
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn upsert_contribution_limit(
    state: State<'_, DesktopService>,
    req: UpsertContributionLimitReq,
) -> Result<ContributionLimitDto, IpcError> {
    run_blocking(state, move |svc| svc.upsert_contribution_limit(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn delete_contribution_limit(
    state: State<'_, DesktopService>,
    id: i64,
) -> Result<(), IpcError> {
    run_blocking(state, move |svc| svc.delete_contribution_limit(id)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn add_contribution_entry(
    state: State<'_, DesktopService>,
    req: AddContributionEntryReq,
) -> Result<ContributionEntryDto, IpcError> {
    run_blocking(state, move |svc| svc.add_contribution_entry(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn update_contribution_entry(
    state: State<'_, DesktopService>,
    req: UpdateContributionEntryReq,
) -> Result<ContributionEntryDto, IpcError> {
    run_blocking(state, move |svc| svc.update_contribution_entry(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn delete_contribution_entry(
    state: State<'_, DesktopService>,
    id: i64,
) -> Result<(), IpcError> {
    run_blocking(state, move |svc| svc.delete_contribution_entry(id)).await
}
