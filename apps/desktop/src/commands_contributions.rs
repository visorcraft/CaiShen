use caishen_core::{
    ContributionAccountSummary, ContributionEntryRow, ContributionLimitRow, ContributionRoomRow,
    ContributionsOverview, NewContributionEntry, UpdateContributionEntry, UpsertContributionLimit,
};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::commands::{
    desktop_commands, parse_required_date, parse_required_minor_str, DesktopService, IpcError,
};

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
        if let Some(res) = self.try_hosted_with("get_contributions_overview", || {
            json!({ "tax_year": &tax_year })
        }) {
            return res;
        }
        let overview = self.with_book_read(|book| book.contributions_overview(tax_year))?;
        Ok(ContributionsOverviewDto::from(overview))
    }

    pub fn seed_starter_contribution_limits(
        &self,
        tax_year: i32,
    ) -> Result<SeedStarterLimitsDto, IpcError> {
        if let Some(res) = self.try_hosted_with("seed_starter_contribution_limits", || {
            json!({ "tax_year": &tax_year })
        }) {
            return res;
        }
        let inserted_count =
            self.with_book_write(|book| book.seed_starter_contribution_limits(tax_year))?;
        Ok(SeedStarterLimitsDto {
            tax_year,
            inserted_count,
        })
    }

    pub fn acknowledge_contribution_starter_notice(&self, tax_year: i32) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted_with("acknowledge_contribution_starter_notice", || {
            json!({ "tax_year": &tax_year })
        }) {
            return res;
        }
        self.with_book_write(|book| book.acknowledge_contribution_starter_notice(tax_year))
    }

    pub fn upsert_contribution_limit(
        &self,
        req: UpsertContributionLimitReq,
    ) -> Result<ContributionLimitDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("upsert_contribution_limit", || json!({ "req": &req }))
        {
            return res;
        }
        let limit_amount = parse_required_minor_str(&req.limit_amount_minor)?;
        let saved = self.with_book_write(|book| {
            book.upsert_contribution_limit(UpsertContributionLimit {
                person_id: req.person_id,
                subtype_id: req.subtype_id,
                tax_year: req.tax_year,
                limit_amount,
                note: req.note,
            })
        })?;
        Ok(ContributionLimitDto::from(saved))
    }

    pub fn delete_contribution_limit(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) =
            self.try_hosted_with("delete_contribution_limit", || json!({ "id": &id }))
        {
            return res;
        }
        self.with_book_write(|book| book.delete_contribution_limit(id))
    }

    pub fn add_contribution_entry(
        &self,
        req: AddContributionEntryReq,
    ) -> Result<ContributionEntryDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("add_contribution_entry", || json!({ "req": &req }))
        {
            return res;
        }
        let contributed_on = parse_required_date(&req.contributed_on)?;
        let amount = parse_required_minor_str(&req.amount_minor)?;
        let saved = self.with_book_write(|book| {
            book.add_contribution_entry(NewContributionEntry {
                account_id: req.account_id,
                contributed_on,
                tax_year: req.tax_year,
                amount,
                source: req.source,
                notes: req.notes,
            })
        })?;
        Ok(ContributionEntryDto::from(saved))
    }

    pub fn update_contribution_entry(
        &self,
        req: UpdateContributionEntryReq,
    ) -> Result<ContributionEntryDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("update_contribution_entry", || json!({ "req": &req }))
        {
            return res;
        }
        let contributed_on = parse_required_date(&req.contributed_on)?;
        let amount = parse_required_minor_str(&req.amount_minor)?;
        let saved = self.with_book_write(|book| {
            book.update_contribution_entry(UpdateContributionEntry {
                id: req.id,
                expected_version: req.expected_version,
                account_id: req.account_id,
                contributed_on,
                tax_year: req.tax_year,
                amount,
                source: req.source,
                notes: req.notes,
            })
        })?;
        Ok(ContributionEntryDto::from(saved))
    }

    pub fn delete_contribution_entry(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) =
            self.try_hosted_with("delete_contribution_entry", || json!({ "id": &id }))
        {
            return res;
        }
        self.with_book_write(|book| book.delete_contribution_entry(id))
    }
}

desktop_commands! {
    get_contributions_overview(tax_year: i32) -> ContributionsOverviewDto;
    seed_starter_contribution_limits(tax_year: i32) -> SeedStarterLimitsDto;
    acknowledge_contribution_starter_notice(tax_year: i32) -> ();
    upsert_contribution_limit(req: UpsertContributionLimitReq) -> ContributionLimitDto;
    delete_contribution_limit(id: i64) -> ();
    add_contribution_entry(req: AddContributionEntryReq) -> ContributionEntryDto;
    update_contribution_entry(req: UpdateContributionEntryReq) -> ContributionEntryDto;
    delete_contribution_entry(id: i64) -> ();
}
