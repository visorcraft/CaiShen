use caishen_core::{
    Date, LinkedAccountSummary, LoyaltyActivityInput, LoyaltyActivityRow, LoyaltyBalanceEdit,
    LoyaltyProgramRow, LoyaltyTransferInput, NewLoyaltyProgram, OwnerSummary, Staleness,
    UpdateLoyaltyProgram,
};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::commands::{
    map_book_error, parse_optional_date, parse_optional_minor_str, run_blocking, DesktopService,
    IpcError,
};

fn parse_required_i64_str(value: &str) -> Result<i64, IpcError> {
    value
        .trim()
        .parse::<i64>()
        .map_err(|_| IpcError::new("invalid_constraint"))
}

fn parse_required_date(value: &str) -> Result<Date, IpcError> {
    Date::parse_iso(value.trim()).ok_or_else(|| IpcError::new("invalid_constraint"))
}

fn staleness_str(s: Staleness) -> String {
    match s {
        Staleness::Fresh => "fresh",
        Staleness::Aging => "aging",
        Staleness::Stale => "stale",
        Staleness::Unknown => "unknown",
    }
    .to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LinkedAccountSummaryDto {
    pub account_id: i64,
    pub account_name: String,
    pub account_kind: String,
}

impl From<LinkedAccountSummary> for LinkedAccountSummaryDto {
    fn from(r: LinkedAccountSummary) -> Self {
        Self {
            account_id: r.account_id,
            account_name: r.account_name,
            account_kind: r.account_kind,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoyaltyProgramDto {
    pub id: i64,
    pub name: String,
    pub kind: String,
    pub unit: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub balance: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub balance_as_of: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_checked: Option<String>,
    pub staleness: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expiration_policy: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_expiration_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_expiration_amount: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub login_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub login_username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub login_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub version: i64,
    pub owner_ids: Vec<i64>,
    pub owners: Vec<OwnerSummary>,
    pub is_joint: bool,
    pub linked_accounts: Vec<LinkedAccountSummaryDto>,
}

impl From<LoyaltyProgramRow> for LoyaltyProgramDto {
    fn from(r: LoyaltyProgramRow) -> Self {
        Self {
            id: r.id,
            name: r.name,
            kind: r.kind,
            unit: r.unit,
            balance: r.balance.map(|v| v.to_string()),
            balance_as_of: r.balance_as_of.map(|d| d.to_string()),
            last_checked: r.last_checked.map(|d| d.to_string()),
            staleness: staleness_str(r.staleness),
            expiration_policy: r.expiration_policy,
            next_expiration_on: r.next_expiration_on.map(|d| d.to_string()),
            next_expiration_amount: r.next_expiration_amount.map(|v| v.to_string()),
            login_id: r.login_id,
            login_username: r.login_username,
            login_url: r.login_url,
            notes: r.notes,
            version: r.version,
            owner_ids: r.owner_ids,
            owners: r.owners,
            is_joint: r.is_joint,
            linked_accounts: r
                .linked_accounts
                .into_iter()
                .map(LinkedAccountSummaryDto::from)
                .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoyaltyActivityDto {
    pub id: i64,
    pub program_id: i64,
    pub program_name: String,
    pub activity_on: String,
    pub kind: String,
    pub delta_points: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub counterparty_program_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub counterparty_program_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
}

impl From<LoyaltyActivityRow> for LoyaltyActivityDto {
    fn from(r: LoyaltyActivityRow) -> Self {
        Self {
            id: r.id,
            program_id: r.program_id,
            program_name: r.program_name,
            activity_on: r.activity_on.to_string(),
            kind: r.kind,
            delta_points: r.delta_points.to_string(),
            counterparty_program_id: r.counterparty_program_id,
            counterparty_program_name: r.counterparty_program_name,
            notes: r.notes,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateLoyaltyProgramReq {
    pub name: String,
    pub kind: String,
    pub unit: String,
    pub primary_owner_id: i64,
    #[serde(default)]
    pub additional_owner_ids: Vec<i64>,
    #[serde(default)]
    pub linked_account_ids: Vec<i64>,
    #[serde(default)]
    pub expiration_policy: Option<String>,
    #[serde(default)]
    pub next_expiration_on: Option<String>,
    #[serde(default)]
    pub next_expiration_amount: Option<String>,
    #[serde(default)]
    pub login_url: Option<String>,
    #[serde(default)]
    pub login_username: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateLoyaltyProgramReq {
    pub id: i64,
    pub expected_version: i64,
    pub name: String,
    pub kind: String,
    pub unit: String,
    pub primary_owner_id: i64,
    #[serde(default)]
    pub additional_owner_ids: Vec<i64>,
    #[serde(default)]
    pub linked_account_ids: Vec<i64>,
    #[serde(default)]
    pub expiration_policy: Option<String>,
    #[serde(default)]
    pub next_expiration_on: Option<String>,
    #[serde(default)]
    pub next_expiration_amount: Option<String>,
    #[serde(default)]
    pub login_url: Option<String>,
    #[serde(default)]
    pub login_username: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SaveLoyaltyBalanceReq {
    pub program_id: i64,
    pub expected_version: i64,
    #[serde(default)]
    pub balance: Option<String>,
    #[serde(default)]
    pub as_of: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecordLoyaltyActivityReq {
    pub program_id: i64,
    pub expected_version: i64,
    pub activity_on: String,
    pub kind: String,
    pub delta_points: String,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransferLoyaltyPointsReq {
    pub from_program_id: i64,
    pub to_program_id: i64,
    pub activity_on: String,
    pub from_points: String,
    pub to_points: String,
    pub expected_from_version: i64,
    pub expected_to_version: i64,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoyaltyTransferResultDto {
    pub from_program: LoyaltyProgramDto,
    pub to_program: LoyaltyProgramDto,
}

impl DesktopService {
    pub fn list_loyalty_programs(&self) -> Result<Vec<LoyaltyProgramDto>, IpcError> {
        if let Some(res) = self.try_hosted("list_loyalty_programs", serde_json::Value::Null) {
            return res;
        }
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let rows = book.list_loyalty_programs().map_err(map_book_error)?;
        Ok(rows.into_iter().map(LoyaltyProgramDto::from).collect())
    }

    pub fn create_loyalty_program(
        &self,
        req: CreateLoyaltyProgramReq,
    ) -> Result<LoyaltyProgramDto, IpcError> {
        if let Some(res) = self.try_hosted("create_loyalty_program", serde_json::json!({ "req": &req })) {
            return res;
        }
        let next_expiration_on = parse_optional_date(req.next_expiration_on.as_deref())?;
        let next_expiration_amount =
            parse_optional_minor_str(req.next_expiration_amount.as_deref())?;
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .create_loyalty_program(NewLoyaltyProgram {
                name: req.name,
                kind: req.kind,
                unit: req.unit,
                primary_owner_id: req.primary_owner_id,
                additional_owner_ids: req.additional_owner_ids,
                linked_account_ids: req.linked_account_ids,
                expiration_policy: req.expiration_policy,
                next_expiration_on,
                next_expiration_amount,
                login_url: req.login_url,
                login_username: req.login_username,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(LoyaltyProgramDto::from(saved))
    }

    pub fn update_loyalty_program(
        &self,
        req: UpdateLoyaltyProgramReq,
    ) -> Result<LoyaltyProgramDto, IpcError> {
        if let Some(res) = self.try_hosted("update_loyalty_program", serde_json::json!({ "req": &req })) {
            return res;
        }
        let next_expiration_on = parse_optional_date(req.next_expiration_on.as_deref())?;
        let next_expiration_amount =
            parse_optional_minor_str(req.next_expiration_amount.as_deref())?;
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .update_loyalty_program(UpdateLoyaltyProgram {
                id: req.id,
                expected_version: req.expected_version,
                name: req.name,
                kind: req.kind,
                unit: req.unit,
                primary_owner_id: req.primary_owner_id,
                additional_owner_ids: req.additional_owner_ids,
                linked_account_ids: req.linked_account_ids,
                expiration_policy: req.expiration_policy,
                next_expiration_on,
                next_expiration_amount,
                login_url: req.login_url,
                login_username: req.login_username,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(LoyaltyProgramDto::from(saved))
    }

    pub fn delete_loyalty_program(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted("delete_loyalty_program", serde_json::json!({ "id": &id })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        book.delete_loyalty_program(id).map_err(map_book_error)
    }

    pub fn save_loyalty_balance(
        &self,
        req: SaveLoyaltyBalanceReq,
    ) -> Result<LoyaltyProgramDto, IpcError> {
        if let Some(res) = self.try_hosted("save_loyalty_balance", serde_json::json!({ "req": &req })) {
            return res;
        }
        let balance = parse_optional_minor_str(req.balance.as_deref())?;
        let as_of_opt = parse_optional_date(req.as_of.as_deref())?;
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let as_of = match as_of_opt {
            Some(d) => d,
            None => book.today().map_err(map_book_error)?,
        };
        let saved = book
            .save_loyalty_balance(LoyaltyBalanceEdit {
                program_id: req.program_id,
                expected_version: req.expected_version,
                balance,
                as_of,
            })
            .map_err(map_book_error)?;
        Ok(LoyaltyProgramDto::from(saved))
    }

    pub fn record_loyalty_activity(
        &self,
        req: RecordLoyaltyActivityReq,
    ) -> Result<LoyaltyProgramDto, IpcError> {
        if let Some(res) = self.try_hosted("record_loyalty_activity", serde_json::json!({ "req": &req })) {
            return res;
        }
        let activity_on = parse_required_date(&req.activity_on)?;
        let delta_points = parse_required_i64_str(&req.delta_points)?;
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .record_loyalty_activity(LoyaltyActivityInput {
                program_id: req.program_id,
                expected_version: req.expected_version,
                activity_on,
                kind: req.kind,
                delta_points,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(LoyaltyProgramDto::from(saved))
    }

    pub fn transfer_loyalty_points(
        &self,
        req: TransferLoyaltyPointsReq,
    ) -> Result<LoyaltyTransferResultDto, IpcError> {
        if let Some(res) = self.try_hosted("transfer_loyalty_points", serde_json::json!({ "req": &req })) {
            return res;
        }
        let activity_on = parse_required_date(&req.activity_on)?;
        let from_points = parse_required_i64_str(&req.from_points)?;
        let to_points = parse_required_i64_str(&req.to_points)?;
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let (from_program, to_program) = book
            .transfer_loyalty_points(LoyaltyTransferInput {
                from_program_id: req.from_program_id,
                to_program_id: req.to_program_id,
                activity_on,
                from_points,
                to_points,
                expected_from_version: req.expected_from_version,
                expected_to_version: req.expected_to_version,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(LoyaltyTransferResultDto {
            from_program: LoyaltyProgramDto::from(from_program),
            to_program: LoyaltyProgramDto::from(to_program),
        })
    }

    pub fn list_loyalty_activities(
        &self,
        program_id: Option<i64>,
    ) -> Result<Vec<LoyaltyActivityDto>, IpcError> {
        if let Some(res) = self.try_hosted("list_loyalty_activities", serde_json::json!({ "program_id": &program_id })) {
            return res;
        }
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let rows = book
            .list_loyalty_activities(program_id)
            .map_err(map_book_error)?;
        Ok(rows.into_iter().map(LoyaltyActivityDto::from).collect())
    }
}

#[tauri::command(rename_all = "snake_case")]
pub async fn list_loyalty_programs(
    state: State<'_, DesktopService>,
) -> Result<Vec<LoyaltyProgramDto>, IpcError> {
    run_blocking(state, |svc| svc.list_loyalty_programs()).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn create_loyalty_program(
    state: State<'_, DesktopService>,
    req: CreateLoyaltyProgramReq,
) -> Result<LoyaltyProgramDto, IpcError> {
    run_blocking(state, move |svc| svc.create_loyalty_program(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn update_loyalty_program(
    state: State<'_, DesktopService>,
    req: UpdateLoyaltyProgramReq,
) -> Result<LoyaltyProgramDto, IpcError> {
    run_blocking(state, move |svc| svc.update_loyalty_program(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn delete_loyalty_program(
    state: State<'_, DesktopService>,
    id: i64,
) -> Result<(), IpcError> {
    run_blocking(state, move |svc| svc.delete_loyalty_program(id)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn save_loyalty_balance(
    state: State<'_, DesktopService>,
    req: SaveLoyaltyBalanceReq,
) -> Result<LoyaltyProgramDto, IpcError> {
    run_blocking(state, move |svc| svc.save_loyalty_balance(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn record_loyalty_activity(
    state: State<'_, DesktopService>,
    req: RecordLoyaltyActivityReq,
) -> Result<LoyaltyProgramDto, IpcError> {
    run_blocking(state, move |svc| svc.record_loyalty_activity(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn transfer_loyalty_points(
    state: State<'_, DesktopService>,
    req: TransferLoyaltyPointsReq,
) -> Result<LoyaltyTransferResultDto, IpcError> {
    run_blocking(state, move |svc| svc.transfer_loyalty_points(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn list_loyalty_activities(
    state: State<'_, DesktopService>,
    program_id: Option<i64>,
) -> Result<Vec<LoyaltyActivityDto>, IpcError> {
    run_blocking(state, move |svc| svc.list_loyalty_activities(program_id)).await
}
