use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, RwLock};

use caishen_core::{
    about_info, iso4217_currency_scale, license_text, parse_user_money_input, passphrase_accepted,
    AuditLogFilter, BatchBalanceItem, BeneficiaryInput, Book, BookError, Bucket,
    CardAuthorizedUserRecord, CardExtrasInput, CardPriorProductInput, CardRewardRuleInput,
    CashExtrasInput, ConstraintKind, Date, ExpectedInflowDetail, ImportPlan, LoanDetailInput,
    LoyaltyActivityInput, LoyaltyBalanceEdit, LoyaltyTransferInput, MoneyError, NewAccount,
    NewAttachment, NewBenefitsRecord, NewBudgetLine, NewContributionEntry, NewCreditScore,
    NewCustomColumnDef, NewEducationCourse, NewEducationFunding, NewEducationProfile,
    NewEmployment, NewIdentityDocument, NewIncomeLine, NewLoyaltyProgram, NewPerson, NewPinnedLink,
    NewPolicy, NewProperty, NewQuote, NewService, NewSignupBonus, NewTaxInstallment, NewTaxPayment,
    NewTaxYear, NewVehicle, OnboardHouseholdRequest, Patch, PatchCardExtras, PatchCashExtras,
    PatchLoanDetail, PatchRetirementEducationDetail, PayrollSplitInput, PolicyBeneficiaryInput,
    PolicyCashValueEdit, PolicyCoverageInput, PropertyValueEdit, RegisterFilter,
    RetirementEducationDetailInput, SaveBalance, Session, SetCustomColumnValueChecked,
    SnapshotDetail, UndoOutcome, UpdateAccount, UpdateAgendaSettings, UpdateBenefitsRecord,
    UpdateBookSettings, UpdateBudgetLine, UpdateContributionEntry, UpdateCreditScore,
    UpdateCustomColumnDef, UpdateEducationCourse, UpdateEducationFunding, UpdateEducationProfile,
    UpdateEmployment, UpdateIdentityDocument, UpdateIncomeLine, UpdateLoyaltyProgram, UpdatePerson,
    UpdatePinnedLink, UpdatePolicy, UpdateProperty, UpdateService, UpdateSignupBonus,
    UpdateTaxInstallment, UpdateTaxPayment, UpdateTaxYear, UpdateVehicle, UpsertContributionLimit,
    UpsertInstitution, UpsertLogin, UpsertLoginSecret, UpsertSignupBonusRequirement, Uuid,
    VehicleOdometerInput, VehicleValueEdit, VehicleWarrantyInput, INVESTMENT_KINDS,
    MCP_PROTOCOL_VERSION, MCP_REMOTE_PATH,
};
use caishen_mcp::{
    dispatch::normalize_dates_and_buckets, CORE_TOOL_COUNT, DEFAULT_MCP_SCOPES,
    OAUTH_DISCOVERY_PATH, OPT_IN_MCP_SCOPES, PROMPT_COUNT, RESOURCE_TEMPLATE_COUNT,
    STATIC_RESOURCE_COUNT,
};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};
use zeroize::Zeroize;

use crate::import_store::{ImportResolutionOp, ImportSessionStore};
use crate::server::{save_balance_and_record_undo, UndoLedger};

/// Recursively zeroizes all known secret string fields inside an incoming host RPC JSON tree so
/// plaintext credentials, PII, or binary attachment payloads do not linger in freed heap buffers.
pub(crate) fn zeroize_secret_json_fields(val: &mut Value) {
    match val {
        Value::Object(map) => {
            for (k, v) in map.iter_mut() {
                if matches!(
                    k.as_str(),
                    "secret_note"
                        | "policy_number"
                        | "vin"
                        | "full_number"
                        | "expiration"
                        | "cvv"
                        | "pin"
                        | "account_number"
                        | "member_number"
                        | "confirmation_number"
                        | "eft_number"
                        | "document_number"
                        | "passphrase"
                        | "old_passphrase"
                        | "new_passphrase"
                        | "confirmed"
                        | "token"
                        | "password"
                        | "login_password"
                        | "portal_password"
                        | "secret"
                        | "dob"
                        | "tax_id"
                        | "value"
                        | "csv"
                        | "bytes_base64"
                ) {
                    if let Value::String(s) = v {
                        s.zeroize();
                        continue;
                    }
                }
                if matches!(k.as_str(), "numbers" | "service_numbers") {
                    if let Value::Object(inner) = v {
                        for val in inner.values_mut() {
                            if let Value::String(s) = val {
                                s.zeroize();
                            }
                        }
                        continue;
                    }
                }
                zeroize_secret_json_fields(v);
            }
        }
        Value::Array(items) => {
            for item in items.iter_mut() {
                zeroize_secret_json_fields(item);
            }
        }
        _ => {}
    }
}

struct ZeroizeParamsGuard(Value);

impl std::ops::Deref for ZeroizeParamsGuard {
    type Target = Value;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl std::ops::DerefMut for ZeroizeParamsGuard {
    fn deref_mut(&mut self) -> &mut Self::Target {
        &mut self.0
    }
}

impl Drop for ZeroizeParamsGuard {
    fn drop(&mut self) {
        zeroize_secret_json_fields(&mut self.0);
    }
}

pub use caishen_core::MAX_CURRENCY_SCALE;
pub const MAX_ATTACHMENT_DECODED_BYTES: usize = 10 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct RpcError {
    pub status: u16,
    pub code: String,
    pub detail: Option<String>,
}

impl RpcError {
    pub fn bad_request(code: impl Into<String>, detail: impl Into<String>) -> Self {
        Self {
            status: 400,
            code: code.into(),
            detail: Some(detail.into()),
        }
    }

    pub fn from_book(err: BookError) -> Self {
        let (status, code, detail) = match err {
            BookError::Locked => (423, "locked", None),
            BookError::BookBusy => (423, "book_busy", None),
            BookError::Conflict => (409, "conflict", None),
            BookError::PersonInUse => (409, "person_in_use", None),
            BookError::SecretFieldNotFilterable => (400, "secret_field_not_filterable", None),
            BookError::InvalidConstraint(k) => (400, "invalid_constraint", Some(format!("{k:?}"))),
            BookError::Money(MoneyError::Overflow) => (400, "money_overflow", None),
            BookError::Money(MoneyError::BadRatio) => (400, "bad_ratio", None),
            BookError::ImportBlockedUnclassified => (409, "import_blocked_unclassified", None),
            BookError::ImportBlockedConflict => (409, "import_blocked_conflict", None),
            BookError::ImportAlreadyPopulated => (409, "import_already_populated", None),
            BookError::ImportParse(d) => (400, "import_parse", Some(d)),
            BookError::WrongPassphrase => (401, "wrong_passphrase", None),
            BookError::LossNotAcknowledged => (400, "loss_not_acknowledged", None),
            BookError::Passphrase(p) => (400, "passphrase_invalid", Some(p.to_string())),
            BookError::Migration(d) => (500, "migration", Some(d)),
            BookError::Other(d) => {
                if d.contains("not found") {
                    (404, "not_found", Some(d))
                } else {
                    (500, "internal", Some(d))
                }
            }
        };
        Self {
            status,
            code: code.to_string(),
            detail,
        }
    }

    pub fn to_json(&self) -> Value {
        match &self.detail {
            Some(d) => json!({ "code": self.code, "detail": d }),
            None => json!({ "code": self.code }),
        }
    }
}

pub fn is_mutating_rpc(method: &str) -> bool {
    !matches!(
        method,
        "get_about_info"
            | "get_license_text"
            | "get_mcp_info"
            | "validate_passphrase"
            | "book_status"
            | "today"
            | "snapshot_on"
            | "list_people"
            | "get_person"
            | "list_accounts"
            | "accounts_view"
            | "get_account"
            | "list_balance_observations"
            | "needs_review"
            | "needs_review_view"
            | "nav_counts"
            | "footer"
            | "parse_money_input"
            | "search_book"
            | "reveal_secret"
            | "list_currencies"
            | "list_quotes"
            | "list_investments"
            | "investments_view"
            | "list_account_subtypes"
            | "list_retirement_and_education"
            | "retirement_education_view"
            | "list_benefits_records"
            | "list_loans"
            | "loans_view"
            | "list_properties"
            | "properties_view"
            | "list_property_values"
            | "live_net_worth"
            | "live_net_worth_as_of"
            | "net_worth_overview"
            | "list_snapshots"
            | "list_policies"
            | "list_policy_cash_values"
            | "list_vehicles"
            | "list_vehicle_odometers"
            | "list_vehicle_values"
            | "list_cards"
            | "cards_view"
            | "list_cash_accounts"
            | "cash_accounts_view"
            | "get_budget_view"
            | "list_services"
            | "contributions_overview"
            | "list_tax_years"
            | "get_tax_year"
            | "list_pinned_links"
            | "list_loyalty_programs"
            | "get_loyalty_program"
            | "list_loyalty_activities"
            | "list_loyalty_observations"
            | "list_identity_documents"
            | "list_credit_scores"
            | "list_latest_credit_scores"
            | "get_agenda"
            | "get_agenda_settings"
            | "list_custom_column_defs"
            | "list_custom_column_values"
            | "get_attachment_meta"
            | "list_attachments_meta"
            | "read_attachment_bytes"
            | "exportable_registers"
            | "export_csv"
            | "list_import_reports"
            | "preview_import"
            | "resolve_import_plan"
            | "cancel_import_plan"
            | "list_institutions"
            | "list_logins"
            | "get_login"
            | "list_login_secrets"
            | "list_signup_bonuses"
            | "get_signup_bonus"
            | "get_education_overview"
            | "list_education_profiles"
            | "list_education_courses"
            | "list_education_funding"
            | "list_audit_log"
            | "book_health_check"
            | "household_briefing"
            | "monthly_reconciliation_report"
            | "list_undo_history"
            | "list_backups"
            | "verify_backup"
    )
}

fn parse_params<T: DeserializeOwned>(params: &Value) -> Result<T, RpcError> {
    T::deserialize(params).map_err(|e| RpcError::bad_request("invalid_params", e.to_string()))
}

fn parse_normalized_value<T: DeserializeOwned>(val: &Value) -> Result<T, RpcError> {
    let mut normalized = val.clone();
    normalize_dates_and_buckets(&mut normalized, false, 0);
    T::deserialize(&normalized).map_err(|e| RpcError::bad_request("invalid_params", e.to_string()))
}

fn parse_sub_field<T: DeserializeOwned>(params: &Value, key: &str) -> Result<T, RpcError> {
    T::deserialize(params.get(key).unwrap_or(&Value::Null))
        .map_err(|e| RpcError::bad_request("invalid_params", e.to_string()))
}

/// Parses a wrapped `{ <sub_key>: T }` object if present, or falls back to deserializing the
/// whole `params` object directly as `T` (handling both ISO dates and struct dates).
fn parse_wrapped_or_flat<T: DeserializeOwned>(
    params: &Value,
    sub_key: &str,
) -> Result<T, RpcError> {
    if let Some(sub) = params.get(sub_key) {
        if sub.is_object() {
            return parse_normalized_value(sub);
        }
    }
    parse_normalized_value(params)
}

fn parse_filter(params: &Value) -> Result<RegisterFilter, RpcError> {
    if params.is_null() {
        Ok(RegisterFilter::default())
    } else {
        parse_wrapped_or_flat(params, "filter")
    }
}

fn to_json<T: serde::Serialize>(val: T) -> Result<Value, RpcError> {
    serde_json::to_value(val).map_err(|e| RpcError {
        status: 500,
        code: "internal".to_string(),
        detail: Some(e.to_string()),
    })
}

fn opt_date(params: &Value, key: &str) -> Result<Option<Date>, RpcError> {
    match params.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                Ok(None)
            } else {
                Date::parse_iso(trimmed).map(Some).ok_or_else(|| {
                    RpcError::bad_request(
                        "invalid_constraint",
                        format!("invalid ISO date for {key}"),
                    )
                })
            }
        }
        Some(v @ Value::Object(_)) => serde_json::from_value::<Date>(v.clone())
            .map(Some)
            .map_err(|_| {
                RpcError::bad_request("invalid_constraint", format!("invalid date object for {key}"))
            }),
        Some(_) => Err(RpcError::bad_request(
            "invalid_constraint",
            format!("{key} must be an ISO date string"),
        )),
    }
}

fn req_date(params: &Value, key: &str) -> Result<Date, RpcError> {
    opt_date(params, key)?
        .ok_or_else(|| RpcError::bad_request("invalid_params", format!("missing {key}")))
}

/// Rejects base64 attachment payloads that clearly exceed `max_decoded_bytes` before allocating a
/// decoded buffer in `caishen_core::decode_base64`.
pub(crate) fn ensure_base64_within_limit(
    encoded: &str,
    max_decoded_bytes: usize,
) -> Result<(), RpcError> {
    let mut non_ws = 0usize;
    let mut padding = 0usize;
    for b in encoded.bytes() {
        if b.is_ascii_whitespace() {
            continue;
        }
        non_ws += 1;
        if b == b'=' {
            padding += 1;
        }
    }
    let rem = non_ws % 4;
    let decoded_bound = if rem == 0 {
        (non_ws / 4)
            .saturating_mul(3)
            .saturating_sub(padding.min(2))
    } else {
        let extra = if rem >= 2 { rem - 1 } else { 0 };
        (non_ws / 4).saturating_mul(3).saturating_add(extra)
    };
    if decoded_bound > max_decoded_bytes {
        return Err(RpcError::bad_request(
            "attachment_too_large",
            format!("decoded attachment exceeds maximum of {max_decoded_bytes} bytes"),
        ));
    }
    Ok(())
}

/// Parses user-entered money text into exact `i64` minor units using checked integer arithmetic.
pub fn parse_host_money_input(raw: &str, scale: u32) -> Result<i64, MoneyError> {
    parse_user_money_input(raw, scale)
}

fn book_display_name(book: &Book) -> String {
    book.book_path()
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "caishen".to_string())
}

fn with_read<T, F>(book_lock: &Arc<RwLock<Book>>, f: F) -> Result<Value, RpcError>
where
    T: serde::Serialize,
    F: FnOnce(&Book) -> Result<T, BookError>,
{
    let book = book_lock.read().expect("book lock poisoned");
    to_json(f(&book).map_err(RpcError::from_book)?)
}

fn with_write<T, F>(book_lock: &Arc<RwLock<Book>>, f: F) -> Result<Value, RpcError>
where
    T: serde::Serialize,
    F: FnOnce(&mut Book) -> Result<T, BookError>,
{
    let mut book = book_lock.write().expect("book lock poisoned");
    to_json(f(&mut book).map_err(RpcError::from_book)?)
}

fn write_parsed<P, T, F>(
    book_lock: &Arc<RwLock<Book>>,
    params: &Value,
    f: F,
) -> Result<Value, RpcError>
where
    P: DeserializeOwned,
    T: serde::Serialize,
    F: FnOnce(&mut Book, P) -> Result<T, BookError>,
{
    let req: P = parse_normalized_value(params)?;
    with_write(book_lock, |book| f(book, req))
}

fn delete_by_id<F>(
    book_lock: &Arc<RwLock<Book>>,
    params: &Value,
    keys: &[&str],
    f: F,
) -> Result<Value, RpcError>
where
    F: FnOnce(&mut Book, i64) -> Result<(), BookError>,
{
    let id = req_i64_any(params, keys)?;
    let mut book = book_lock.write().expect("book lock poisoned");
    f(&mut book, id).map_err(RpcError::from_book)?;
    Ok(Value::Null)
}

fn wants_numbers(params: &Value) -> bool {
    params
        .get("include_numbers")
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

fn attach_array_numbers(
    val: &mut Value,
    out_key: &str,
    numbers: &HashMap<i64, String>,
) {
    if let Value::Array(items) = val {
        for item in items.iter_mut() {
            if let Value::Object(map) = item {
                if let Some(id) = map.get("id").and_then(Value::as_i64) {
                    if let Some(num) = numbers.get(&id) {
                        map.insert(out_key.to_string(), Value::String(num.clone()));
                    }
                }
            }
        }
    }
}

fn attach_single_number(val: &mut Value, out_key: &str, number: Option<String>) {
    if let (Value::Object(map), Some(num)) = (val, number) {
        let trimmed = num.trim();
        if !trimmed.is_empty() {
            map.insert(out_key.to_string(), Value::String(trimmed.to_string()));
        }
    }
}

fn read_filter_view_with_numbers<R, Ftr, F, N>(
    book_lock: &Arc<RwLock<Book>>,
    params: &Value,
    f: F,
    read_numbers: N,
) -> Result<Value, RpcError>
where
    R: serde::Serialize,
    Ftr: serde::Serialize,
    F: FnOnce(&Book, RegisterFilter) -> Result<(Vec<R>, Ftr, Option<SnapshotDetail>), BookError>,
    N: FnOnce(&Book) -> Result<HashMap<i64, String>, BookError>,
{
    let filter = parse_filter(params)?;
    let include_numbers = wants_numbers(params);
    let book = book_lock.read().expect("book lock poisoned");
    let (rows, footer, snapshot) = f(&book, filter).map_err(RpcError::from_book)?;
    if include_numbers {
        let numbers = read_numbers(&book).map_err(RpcError::from_book)?;
        to_json(json!({
            "rows": rows,
            "footer": footer,
            "snapshot": snapshot,
            "numbers": numbers,
        }))
    } else {
        to_json(json!({ "rows": rows, "footer": footer, "snapshot": snapshot }))
    }
}

fn parse_opt_i64(params: &Value, key: &str) -> Result<Option<i64>, RpcError> {
    match params.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v.as_i64().map(Some).ok_or_else(|| {
            RpcError::bad_request("invalid_constraint", format!("{key} must be an integer"))
        }),
    }
}

fn parse_opt_usize(params: &Value, key: &str) -> Result<Option<usize>, RpcError> {
    match parse_opt_i64(params, key)? {
        None => Ok(None),
        Some(n) if n >= 0 => Ok(Some(n as usize)),
        Some(_) => Err(RpcError::bad_request(
            "invalid_constraint",
            format!("{key} must be non-negative"),
        )),
    }
}

fn opt_i64(params: &Value, key: &str) -> Option<i64> {
    params.get(key).and_then(Value::as_i64)
}

fn req_i64(params: &Value, key: &str) -> Result<i64, RpcError> {
    opt_i64(params, key)
        .ok_or_else(|| RpcError::bad_request("invalid_params", format!("missing {key}")))
}

fn req_i64_any(params: &Value, keys: &[&str]) -> Result<i64, RpcError> {
    for k in keys {
        if let Some(v) = opt_i64(params, k) {
            return Ok(v);
        }
    }
    Err(RpcError::bad_request(
        "invalid_params",
        format!("missing {}", keys.join(" or ")),
    ))
}

fn req_i32(params: &Value, key: &str) -> Result<i32, RpcError> {
    let raw = req_i64(params, key)?;
    i32::try_from(raw)
        .map_err(|_| RpcError::bad_request("invalid_constraint", format!("{key} out of i32 range")))
}

fn req_u8(params: &Value, key: &str) -> Result<u8, RpcError> {
    let raw = req_i64(params, key)?;
    u8::try_from(raw)
        .map_err(|_| RpcError::bad_request("invalid_constraint", format!("{key} out of u8 range")))
}

fn parse_scale_param(
    params: &Value,
    key: &str,
    default_if_absent: Option<u32>,
) -> Result<u32, RpcError> {
    match params.get(key) {
        None | Some(Value::Null) => default_if_absent
            .ok_or_else(|| RpcError::bad_request("invalid_params", format!("missing {key}"))),
        Some(v) => {
            let raw = v.as_i64().ok_or_else(|| {
                RpcError::bad_request("invalid_constraint", format!("{key} must be an integer"))
            })?;
            let scale = u32::try_from(raw).map_err(|_| {
                RpcError::bad_request(
                    "invalid_constraint",
                    format!("{key} must be between 0 and {MAX_CURRENCY_SCALE}"),
                )
            })?;
            if scale > MAX_CURRENCY_SCALE {
                return Err(RpcError::bad_request(
                    "invalid_constraint",
                    format!("{key} must be <= {MAX_CURRENCY_SCALE}"),
                ));
            }
            Ok(scale)
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct UndoEditParams {
    undo_token: Uuid,
    #[serde(default)]
    include_numbers: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ExportCsvParams {
    register: String,
    #[serde(default)]
    include_secrets: bool,
    #[serde(default)]
    typed_book_name: Option<String>,
    #[serde(default)]
    plaintext_confirmed: bool,
}

fn opt_bool(params: &Value, key: &str) -> Option<bool> {
    params.get(key).and_then(Value::as_bool)
}

fn opt_str<'a>(params: &'a Value, key: &str) -> Option<&'a str> {
    params.get(key).and_then(Value::as_str)
}

fn req_str<'a>(params: &'a Value, key: &str) -> Result<&'a str, RpcError> {
    opt_str(params, key)
        .ok_or_else(|| RpcError::bad_request("invalid_params", format!("missing {key}")))
}

/// Optional host-level context for RPC calls that access import sessions or backup directory metadata.
pub struct RpcContext<'a> {
    pub import_store: Option<&'a ImportSessionStore>,
    pub backup_dir: Option<&'a Path>,
}

/// Dispatches an authenticated RPC method against the hosted [`Book`] handle, returning the
/// JSON response payload plus an optional server-issued opaque `undo_token`.
pub fn dispatch_rpc(
    book_lock: &Arc<RwLock<Book>>,
    undo_ledger: &UndoLedger,
    method: &str,
    params: Value,
) -> Result<(Value, Option<Uuid>), RpcError> {
    dispatch_rpc_with_context(
        book_lock,
        undo_ledger,
        &RpcContext {
            import_store: None,
            backup_dir: None,
        },
        method,
        params,
    )
}

/// Dispatches an authenticated RPC method with access to server-side [`ImportSessionStore`] and
/// configured backup directory metadata.
pub fn dispatch_rpc_with_context(
    book_lock: &Arc<RwLock<Book>>,
    undo_ledger: &UndoLedger,
    ctx: &RpcContext<'_>,
    method: &str,
    params: Value,
) -> Result<(Value, Option<Uuid>), RpcError> {
    let params = ZeroizeParamsGuard(params);
    let mut undo_token = None;
    let value = dispatch_rpc_inner(book_lock, undo_ledger, ctx, method, &params, &mut undo_token)?;
    Ok((value, undo_token))
}

fn dispatch_rpc_inner(
    book_lock: &Arc<RwLock<Book>>,
    undo_ledger: &UndoLedger,
    ctx: &RpcContext<'_>,
    method: &str,
    params: &Value,
    undo_token_out: &mut Option<Uuid>,
) -> Result<Value, RpcError> {
    match method {
        // ---- Metadata, Info, Diagnostics & Audit ----
        "get_about_info" => to_json(about_info()),
        "get_license_text" => to_json(json!({ "license_text": license_text() })),
        "get_mcp_info" => to_json(json!({
            "protocol_version": MCP_PROTOCOL_VERSION,
            "tool_count": CORE_TOOL_COUNT,
            "resource_count": STATIC_RESOURCE_COUNT,
            "resource_template_count": RESOURCE_TEMPLATE_COUNT,
            "prompt_count": PROMPT_COUNT,
            "remote_mcp_path": MCP_REMOTE_PATH,
            "oauth_discovery_path": OAUTH_DISCOVERY_PATH,
            "default_scopes": DEFAULT_MCP_SCOPES,
            "opt_in_scopes": OPT_IN_MCP_SCOPES,
            "stdio_command": "caishen mcp --book <path-to-book>",
        })),
        "validate_passphrase" => {
            let pass = opt_str(params, "passphrase").unwrap_or("");
            let confirmed = opt_str(params, "confirmed").unwrap_or(pass);
            match passphrase_accepted(pass, confirmed) {
                Ok(()) => to_json(json!({ "valid": true, "reason": null })),
                Err(reject) => to_json(json!({ "valid": false, "reason": reject.to_string() })),
            }
        }
        "book_status" => with_read(book_lock, |book| book.settings()),
        "update_book_settings" => {
            let patch: UpdateBookSettings = parse_wrapped_or_flat(params, "patch")?;
            with_write(book_lock, |book| book.update_book_settings(patch))
        }
        "book_health_check" => with_read(book_lock, |book| book.health_check()),
        "list_audit_log" => {
            let filter: AuditLogFilter = if params.is_null() {
                AuditLogFilter::default()
            } else {
                parse_wrapped_or_flat(params, "filter")?
            };
            with_read(book_lock, |book| book.list_audit_log(filter))
        }
        "list_undo_history" => to_json(json!({ "items": undo_ledger.list_history() })),
        "list_backups" => {
            let Some(root) = ctx.backup_dir else {
                return Err(RpcError {
                    status: 503,
                    code: "backup_dir_not_configured".to_string(),
                    detail: Some("backup directory is not configured on this host".to_string()),
                });
            };
            let entries = caishen_core::list_backups(root).map_err(RpcError::from_book)?;
            to_json(json!({ "backups": entries }))
        }
        "today" => with_read(book_lock, |book| book.today()),
        "snapshot_on" => {
            let as_of_opt = opt_date(params, "as_of")?;
            with_read(book_lock, |book| {
                let as_of = match as_of_opt {
                    Some(d) => d,
                    None => book.today()?,
                };
                book.snapshot_on(as_of)
            })
        }
        "undo_edit" => {
            let req: UndoEditParams = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let outcome = undo_ledger.undo_token(req.undo_token, &mut book)?;
            to_json(outcome)
        }
        "undo_edit_full" => {
            let req: UndoEditParams = parse_params(params)?;
            let include_numbers = req.include_numbers;
            let mut book = book_lock.write().expect("book lock poisoned");
            let outcome = undo_ledger.undo_token(req.undo_token, &mut book)?;
            let account_number = if include_numbers {
                match &outcome {
                    UndoOutcome::Undone(row) | UndoOutcome::VersionMismatch { current_row: row } => {
                        book.account_number_for(row.id).map_err(RpcError::from_book)?
                    }
                    UndoOutcome::Empty => None,
                }
            } else {
                None
            };
            let (footer, snapshot) = match outcome {
                UndoOutcome::Undone(_) | UndoOutcome::VersionMismatch { .. } => {
                    let (footer, snapshot) = book
                        .footer_and_snapshot(RegisterFilter::default())
                        .map_err(RpcError::from_book)?;
                    (Some(footer), snapshot)
                }
                UndoOutcome::Empty => (None, None),
            };
            let mut out = to_json(json!({
                "outcome": outcome,
                "footer": footer,
                "snapshot": snapshot,
            }))?;
            attach_single_number(&mut out, "account_number", account_number);
            Ok(out)
        }

        // ---- People CRUD ----
        "list_people" => with_read(book_lock, |book| book.list_people()),
        "get_person" => {
            let person_id = req_i64_any(params, &["person_id", "id"])?;
            with_read(book_lock, |book| book.get_person(person_id))
        }
        "create_person" => write_parsed::<NewPerson, _, _>(book_lock, params, Book::create_person),
        "update_person" => {
            let person_id = req_i64_any(params, &["person_id", "id"])?;
            let patch: UpdatePerson = parse_wrapped_or_flat(params, "patch")?;
            with_write(book_lock, |book| book.update_person(person_id, patch))
        }
        "archive_person" => {
            let person_id = req_i64_any(params, &["person_id", "id"])?;
            with_write(book_lock, |book| book.archive_person(person_id))
        }
        "unarchive_person" => {
            let person_id = req_i64_any(params, &["person_id", "id"])?;
            with_write(book_lock, |book| book.unarchive_person(person_id))
        }
        "delete_person" => delete_by_id(book_lock, params, &["person_id", "id"], Book::delete_person),

        // ---- Accounts CRUD, Lifecycle & Observations ----
        "list_accounts" => {
            let filter = parse_filter(params)?;
            let book = book_lock.read().expect("book lock poisoned");
            let rows = book
                .list_accounts(filter.clone())
                .map_err(RpcError::from_book)?;
            let footer = book.footer(filter).map_err(RpcError::from_book)?;
            to_json(json!({ "rows": rows, "footer": footer }))
        }
        "accounts_view" => read_filter_view_with_numbers(
            book_lock,
            params,
            Book::accounts_view_snapshot,
            Book::all_account_numbers,
        ),
        "get_account" => {
            let account_id = req_i64_any(params, &["account_id", "id"])?;
            let as_of_opt = opt_date(params, "as_of")?;
            with_read(book_lock, |book| {
                let as_of = match as_of_opt {
                    Some(d) => d,
                    None => book.today()?,
                };
                book.get_account_row(account_id, as_of)
            })
        }
        "create_account" => {
            write_parsed::<NewAccount, _, _>(book_lock, params, Book::create_account)
        }
        "update_account" => {
            let account_id = req_i64_any(params, &["account_id", "id"])?;
            let include_numbers = wants_numbers(params);
            let patch: UpdateAccount = parse_wrapped_or_flat(params, "patch")?;
            if !include_numbers && !patch.account_number.is_keep() {
                return Err(RpcError::bad_request(
                    "invalid_constraint",
                    "account number requires interactive UI",
                ));
            }
            let mut book = book_lock.write().expect("book lock poisoned");
            let row = book
                .update_account(account_id, patch)
                .map_err(RpcError::from_book)?;
            let num = if include_numbers {
                book.account_number_for(row.id).map_err(RpcError::from_book)?
            } else {
                None
            };
            let mut out = to_json(row)?;
            attach_single_number(&mut out, "account_number", num);
            Ok(out)
        }
        "set_account_secret_note" => {
            let account_id = req_i64_any(params, &["account_id", "id"])?;
            let include_numbers = wants_numbers(params);
            let expected_version = req_i64(params, "expected_version")?;
            let secret_note = opt_str(params, "secret_note").map(ToOwned::to_owned);
            let mut book = book_lock.write().expect("book lock poisoned");
            let row = book
                .set_account_secret_note(account_id, secret_note, expected_version)
                .map_err(RpcError::from_book)?;
            let num = if include_numbers {
                book.account_number_for(row.id).map_err(RpcError::from_book)?
            } else {
                None
            };
            let mut out = to_json(row)?;
            attach_single_number(&mut out, "account_number", num);
            Ok(out)
        }
        "close_account" => {
            let account_id = req_i64_any(params, &["account_id", "id"])?;
            let include_numbers = wants_numbers(params);
            let closed_on = req_date(params, "closed_on")?;
            let expected_version = req_i64(params, "expected_version")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let row = book
                .close_account(account_id, closed_on, expected_version)
                .map_err(RpcError::from_book)?;
            let num = if include_numbers {
                book.account_number_for(row.id).map_err(RpcError::from_book)?
            } else {
                None
            };
            let mut out = to_json(row)?;
            attach_single_number(&mut out, "account_number", num);
            Ok(out)
        }
        "reopen_account" => {
            let account_id = req_i64_any(params, &["account_id", "id"])?;
            let include_numbers = wants_numbers(params);
            let expected_version = req_i64(params, "expected_version")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let row = book
                .reopen_account(account_id, expected_version)
                .map_err(RpcError::from_book)?;
            let num = if include_numbers {
                book.account_number_for(row.id).map_err(RpcError::from_book)?
            } else {
                None
            };
            let mut out = to_json(row)?;
            attach_single_number(&mut out, "account_number", num);
            Ok(out)
        }
        "delete_account" => {
            let account_id = req_i64_any(params, &["account_id", "id"])?;
            let expected_version = req_i64(params, "expected_version")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_account(account_id, expected_version)
                .map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "list_balance_observations" => {
            let account_id = req_i64_any(params, &["account_id", "id"])?;
            let limit = parse_opt_usize(params, "limit")?;
            with_read(book_lock, |book| {
                book.list_balance_observations(account_id, limit)
            })
        }

        // ---- Sign-Up Bonuses (v18) ----
        "list_signup_bonuses" => {
            let account_id = parse_opt_i64(params, "account_id")?;
            let status = opt_str(params, "status");
            with_read(book_lock, |book| book.list_signup_bonuses(account_id, status))
        }
        "get_signup_bonus" => {
            let bonus_id = req_i64_any(params, &["bonus_id", "id"])?;
            with_read(book_lock, |book| book.get_signup_bonus(bonus_id))
        }
        "create_signup_bonus" => {
            let input: NewSignupBonus = parse_wrapped_or_flat(params, "input")?;
            with_write(book_lock, |book| book.create_signup_bonus(input))
        }
        "update_signup_bonus" => {
            let bonus_id = req_i64_any(params, &["bonus_id", "id"])?;
            let patch: UpdateSignupBonus = parse_wrapped_or_flat(params, "patch")?;
            with_write(book_lock, |book| book.update_signup_bonus(bonus_id, patch))
        }
        "delete_signup_bonus" => delete_by_id(
            book_lock,
            params,
            &["bonus_id", "id"],
            |b, id| b.delete_signup_bonus(id),
        ),
        "upsert_signup_bonus_requirement" => {
            let bonus_id = req_i64(params, "bonus_id")?;
            let input: UpsertSignupBonusRequirement = parse_wrapped_or_flat(params, "input")?;
            with_write(book_lock, |book| {
                book.upsert_signup_bonus_requirement(bonus_id, input)
            })
        }
        "update_signup_bonus_requirement_progress" => {
            let requirement_id = req_i64_any(params, &["requirement_id", "id"])?;
            let current_amount_minor = parse_opt_i64(params, "current_amount_minor")?;
            let current_count = parse_opt_i64(params, "current_count")?;
            let completed = opt_bool(params, "completed");
            with_write(book_lock, |book| {
                book.update_signup_bonus_requirement_progress(
                    requirement_id,
                    current_amount_minor,
                    current_count,
                    completed,
                )
            })
        }
        "delete_signup_bonus_requirement" => {
            let requirement_id = req_i64_any(params, &["requirement_id", "id"])?;
            with_write(book_lock, |book| {
                book.delete_signup_bonus_requirement(requirement_id)
            })
        }

        // ---- Education / School, Courses & Funding (v18) ----
        "get_education_overview" => {
            let person_id = parse_opt_i64(params, "person_id")?;
            with_read(book_lock, |book| book.get_education_overview(person_id))
        }
        "list_education_profiles" => {
            let person_id = parse_opt_i64(params, "person_id")?;
            with_read(book_lock, |book| book.list_education_profiles(person_id))
        }
        "create_education_profile" => {
            let input: NewEducationProfile = parse_wrapped_or_flat(params, "input")?;
            with_write(book_lock, |book| book.create_education_profile(input))
        }
        "update_education_profile" => {
            let profile_id = req_i64_any(params, &["profile_id", "id"])?;
            let patch: UpdateEducationProfile = parse_wrapped_or_flat(params, "patch")?;
            with_write(book_lock, |book| {
                book.update_education_profile(profile_id, patch)
            })
        }
        "delete_education_profile" => delete_by_id(
            book_lock,
            params,
            &["profile_id", "id"],
            |b, id| b.delete_education_profile(id),
        ),
        "list_education_courses" => {
            let person_id = parse_opt_i64(params, "person_id")?;
            let profile_id = parse_opt_i64(params, "profile_id")?;
            let status = opt_str(params, "status");
            with_read(book_lock, |book| {
                book.list_education_courses(person_id, profile_id, status)
            })
        }
        "create_education_course" => {
            let input: NewEducationCourse = parse_wrapped_or_flat(params, "input")?;
            with_write(book_lock, |book| book.create_education_course(input))
        }
        "update_education_course" => {
            let course_id = req_i64_any(params, &["course_id", "id"])?;
            let patch: UpdateEducationCourse = parse_wrapped_or_flat(params, "patch")?;
            with_write(book_lock, |book| {
                book.update_education_course(course_id, patch)
            })
        }
        "delete_education_course" => delete_by_id(
            book_lock,
            params,
            &["course_id", "id"],
            |b, id| b.delete_education_course(id),
        ),
        "list_education_funding" => {
            let person_id = parse_opt_i64(params, "person_id")?;
            let kind = opt_str(params, "kind");
            with_read(book_lock, |book| book.list_education_funding(person_id, kind))
        }
        "create_education_funding" => {
            let input: NewEducationFunding = parse_wrapped_or_flat(params, "input")?;
            with_write(book_lock, |book| book.create_education_funding(input))
        }
        "update_education_funding" => {
            let funding_id = req_i64_any(params, &["funding_id", "id"])?;
            let patch: UpdateEducationFunding = parse_wrapped_or_flat(params, "patch")?;
            with_write(book_lock, |book| {
                book.update_education_funding(funding_id, patch)
            })
        }
        "delete_education_funding" => delete_by_id(
            book_lock,
            params,
            &["funding_id", "id"],
            |b, id| b.delete_education_funding(id),
        ),

        // ---- Institutions, Logins & Login Secrets ----
        "list_institutions" => with_read(book_lock, |book| book.list_institutions()),
        "upsert_institution" => {
            write_parsed::<UpsertInstitution, _, _>(book_lock, params, Book::upsert_institution)
        }
        "delete_institution" => delete_by_id(
            book_lock,
            params,
            &["id", "institution_id"],
            Book::delete_institution,
        ),
        "list_logins" => with_read(book_lock, |book| book.list_logins()),
        "get_login" => {
            let id = req_i64_any(params, &["id", "login_id"])?;
            with_read(book_lock, |book| book.get_login(id))
        }
        "upsert_login" => write_parsed::<UpsertLogin, _, _>(book_lock, params, Book::upsert_login),
        "delete_login" => delete_by_id(book_lock, params, &["id", "login_id"], Book::delete_login),
        "list_login_secrets" => {
            let login_id = req_i64(params, "login_id")?;
            with_read(book_lock, |book| book.list_login_secrets(login_id))
        }
        "set_login_secret" => {
            write_parsed::<UpsertLoginSecret, _, _>(book_lock, params, Book::set_login_secret)
        }
        "delete_login_secret" => {
            delete_by_id(book_lock, params, &["id"], Book::delete_login_secret)
        }

        // ---- Composite Operations ----
        "household_briefing" => {
            let as_of_opt = opt_date(params, "as_of")?;
            with_read(book_lock, |book| book.household_briefing(as_of_opt))
        }
        "batch_update_balances" => {
            let raw_items = params.get("items").unwrap_or(params);
            let items: Vec<BatchBalanceItem> = parse_normalized_value(raw_items)?;
            with_write(book_lock, |book| book.batch_update_balances(items))
        }
        "onboard_household" => write_parsed::<OnboardHouseholdRequest, _, _>(
            book_lock,
            params,
            Book::onboard_household,
        ),
        "monthly_reconciliation_report" => {
            let year = req_i32(params, "year")?;
            let month = u32::from(req_u8(params, "month")?);
            with_read(book_lock, |book| {
                book.monthly_reconciliation_report(year, month)
            })
        }

        // ---- Needs Review, Footer, Money, Search, Reveal ----
        "needs_review" => {
            let as_of_opt = opt_date(params, "as_of")?;
            let book = book_lock.read().expect("book lock poisoned");
            let today = match as_of_opt {
                Some(d) => d,
                None => book.today().map_err(RpcError::from_book)?,
            };
            let rows = book.needs_review(today).map_err(RpcError::from_book)?;
            let footer = book
                .footer(RegisterFilter {
                    as_of: Some(today),
                    ..Default::default()
                })
                .map_err(RpcError::from_book)?;
            to_json(json!({ "rows": rows, "footer": footer }))
        }
        "needs_review_view" => {
            let as_of_opt = opt_date(params, "as_of")?;
            let include_numbers = wants_numbers(params);
            let book = book_lock.read().expect("book lock poisoned");
            let (rows, footer, snapshot, today) = if let Some(d) = as_of_opt {
                let rows = book.needs_review(d).map_err(RpcError::from_book)?;
                let footer = book
                    .footer(RegisterFilter {
                        as_of: Some(d),
                        ..Default::default()
                    })
                    .map_err(RpcError::from_book)?;
                let snapshot = book.snapshot_on(d).map_err(RpcError::from_book)?;
                (rows, footer, snapshot, d)
            } else {
                book.needs_review_view_snapshot()
                    .map_err(RpcError::from_book)?
            };
            if include_numbers {
                let numbers = book.all_account_numbers().map_err(RpcError::from_book)?;
                to_json(json!({
                    "rows": rows,
                    "footer": footer,
                    "snapshot": snapshot,
                    "today": today.to_string(),
                    "numbers": numbers,
                }))
            } else {
                to_json(json!({
                    "rows": rows,
                    "footer": footer,
                    "snapshot": snapshot,
                    "today": today.to_string(),
                }))
            }
        }
        "nav_counts" => with_read(book_lock, |book| book.nav_counts()),
        "footer" => {
            let filter = parse_filter(params)?;
            with_read(book_lock, |book| book.footer(filter))
        }
        "parse_money_input" => {
            let raw = req_str(params, "input")?;
            let scale = if let Some(code) = opt_str(params, "currency_code")
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                let upper = code.to_ascii_uppercase();
                let book = book_lock.read().expect("book lock poisoned");
                match book.currency_scale(&upper) {
                    Ok(s) => s,
                    Err(_) => iso4217_currency_scale(&upper).ok_or_else(|| {
                        RpcError::bad_request(
                            "unknown_currency",
                            format!("unknown currency_code '{upper}'"),
                        )
                    })?,
                }
            } else if params.get("scale").is_some() && !params["scale"].is_null() {
                parse_scale_param(params, "scale", None)?
            } else {
                let book = book_lock.read().expect("book lock poisoned");
                book.settings().map(|s| s.reporting_scale).unwrap_or(2)
            };
            let minor = parse_host_money_input(raw, scale)
                .map_err(|e| RpcError::from_book(BookError::Money(e)))?;
            to_json(json!({ "minor": minor.to_string(), "scale": scale }))
        }
        "search_book" => {
            let q = req_str(params, "query")?;
            with_read(book_lock, |book| book.search(q))
        }
        "reveal_secret" => {
            let entity = req_str(params, "entity")?;
            let id = req_i64(params, "id")?;
            let field = req_str(params, "field")?;
            let book = book_lock.read().expect("book lock poisoned");
            let value = book
                .reveal_secret(entity, id, field)
                .map_err(RpcError::from_book)?;
            to_json(json!({ "value": value }))
        }

        // ---- Currencies, Quotes, Investments ----
        "list_currencies" => with_read(book_lock, |book| book.list_currencies()),
        "upsert_currency" => {
            let code = req_str(params, "code")?;
            let scale = parse_scale_param(params, "scale", None)?;
            with_write(book_lock, |book| book.upsert_currency(code, scale))
        }
        "delete_currency" => {
            let code = req_str(params, "code")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_currency(code).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "list_quotes" => with_read(book_lock, |book| book.list_quotes()),
        "add_quote" => write_parsed::<NewQuote, _, _>(book_lock, params, Book::add_quote),
        "delete_quote" => delete_by_id(book_lock, params, &["id"], Book::delete_quote),
        "list_investments" => {
            let filter = parse_filter(params)?;
            with_read(book_lock, |book| book.list_investments(filter))
        }
        "investments_view" => read_filter_view_with_numbers(
            book_lock,
            params,
            Book::investments_view_snapshot,
            Book::all_account_numbers,
        ),
        "set_receivable_detail" => {
            let account_id = req_i64(params, "account_id")?;
            let counterparty_name = req_str(params, "counterparty_name")?;
            with_write(book_lock, |book| {
                book.set_receivable_detail(account_id, counterparty_name)
            })
        }
        "set_expected_inflow_detail" => write_parsed::<ExpectedInflowDetail, _, _>(
            book_lock,
            params,
            Book::set_expected_inflow_detail,
        ),
        "set_expected_inflow_detail_full" => {
            let req: ExpectedInflowDetail = parse_normalized_value(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let detail = book
                .set_expected_inflow_detail(req)
                .map_err(RpcError::from_book)?;
            let inv_filter = RegisterFilter {
                kinds: Some(INVESTMENT_KINDS.iter().map(|s| (*s).to_string()).collect()),
                ..Default::default()
            };
            let (footer, snapshot) = book
                .footer_and_snapshot(inv_filter)
                .map_err(RpcError::from_book)?;
            to_json(json!({
                "detail": detail,
                "footer": footer,
                "snapshot": snapshot,
            }))
        }

        // ---- Retirement, Subtypes & Benefits ----
        "list_account_subtypes" => {
            let kind = opt_str(params, "account_kind");
            with_read(book_lock, |book| book.list_account_subtypes(kind))
        }
        "add_account_subtype" => {
            let kind = req_str(params, "account_kind")?;
            let code = req_str(params, "code")?;
            let label = req_str(params, "label")?;
            with_write(book_lock, |book| book.add_account_subtype(kind, code, label))
        }
        "update_account_subtype" => {
            let id = req_i64(params, "id")?;
            let label = req_str(params, "label")?;
            with_write(book_lock, |book| book.update_account_subtype(id, label))
        }
        "delete_account_subtype" => {
            delete_by_id(book_lock, params, &["id"], Book::delete_account_subtype)
        }
        "list_retirement_and_education" => {
            let filter = parse_filter(params)?;
            with_read(book_lock, |book| book.list_retirement_and_education(filter))
        }
        "retirement_education_view" => read_filter_view_with_numbers(
            book_lock,
            params,
            Book::retirement_and_education_view_snapshot,
            Book::retirement_account_numbers,
        ),
        "patch_retirement_education_detail" => {
            write_parsed::<PatchRetirementEducationDetail, _, _>(
                book_lock,
                params,
                Book::patch_retirement_education_detail,
            )
        }
        "set_retirement_education_detail" => {
            let include_numbers = wants_numbers(params);
            let input: RetirementEducationDetailInput = parse_normalized_value(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let detail = book
                .set_retirement_education_detail(input)
                .map_err(RpcError::from_book)?;
            let num = if include_numbers {
                book.reveal_secret(
                    "retirement_education_detail",
                    detail.account_id,
                    "account_number",
                )
                .ok()
                .flatten()
            } else {
                None
            };
            let mut out = to_json(detail)?;
            attach_single_number(&mut out, "account_number", num);
            Ok(out)
        }
        "set_account_beneficiaries" => {
            let account_id = req_i64(params, "account_id")?;
            let list: Vec<BeneficiaryInput> = parse_sub_field(params, "beneficiaries")?;
            with_write(book_lock, |book| {
                book.set_account_beneficiaries(account_id, list)
            })
        }
        "list_benefits_records" => {
            let person_id = opt_i64(params, "person_id");
            with_read(book_lock, |book| book.list_benefits_records(person_id))
        }
        "create_benefits_record" => {
            write_parsed::<NewBenefitsRecord, _, _>(book_lock, params, Book::create_benefits_record)
        }
        "update_benefits_record" => write_parsed::<UpdateBenefitsRecord, _, _>(
            book_lock,
            params,
            Book::update_benefits_record,
        ),
        "delete_benefits_record" => {
            delete_by_id(book_lock, params, &["id"], Book::delete_benefits_record)
        }

        // ---- Loans & Properties ----
        "list_loans" => {
            let filter = parse_filter(params)?;
            with_read(book_lock, |book| book.list_loans(filter))
        }
        "loans_view" => read_filter_view_with_numbers(
            book_lock,
            params,
            Book::loans_view_snapshot,
            Book::all_account_numbers,
        ),
        "patch_loan_detail" => {
            write_parsed::<PatchLoanDetail, _, _>(book_lock, params, Book::patch_loan_detail)
        }
        "set_loan_detail" => {
            write_parsed::<LoanDetailInput, _, _>(book_lock, params, Book::set_loan_detail)
        }
        "list_properties" => {
            let f = params
                .get("filter")
                .filter(|v| v.is_object())
                .unwrap_or(params);
            let person_id = opt_i64(f, "person_id");
            let include_closed = opt_bool(f, "include_closed").unwrap_or(false);
            let include_entities = opt_bool(f, "include_entities");
            with_read(book_lock, |book| {
                book.list_properties(person_id, include_closed, include_entities)
            })
        }
        "properties_view" => {
            let f = params
                .get("filter")
                .filter(|v| v.is_object())
                .unwrap_or(params);
            let person_id = opt_i64(f, "person_id");
            let include_closed = opt_bool(f, "include_closed").unwrap_or(false);
            let include_entities = opt_bool(f, "include_entities");
            let book = book_lock.read().expect("book lock poisoned");
            let (rows, footer, snapshot) = book
                .properties_view_snapshot(person_id, include_closed, include_entities)
                .map_err(RpcError::from_book)?;
            to_json(json!({ "rows": rows, "footer": footer, "snapshot": snapshot }))
        }
        "create_property" => {
            write_parsed::<NewProperty, _, _>(book_lock, params, Book::create_property)
        }
        "update_property" => {
            write_parsed::<UpdateProperty, _, _>(book_lock, params, Book::update_property)
        }
        "delete_property" => {
            let id = req_i64_any(params, &["id", "property_id"])?;
            let expected_version = req_i64(params, "expected_version")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_property(id, expected_version)
                .map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "save_property_value" => {
            write_parsed::<PropertyValueEdit, _, _>(book_lock, params, Book::save_property_value)
        }
        "save_property_value_full" => {
            let req: PropertyValueEdit = parse_normalized_value(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let row = book
                .save_property_value(req)
                .map_err(RpcError::from_book)?;
            let (_, footer, snapshot) = book
                .properties_view_snapshot(None, false, None)
                .map_err(RpcError::from_book)?;
            to_json(json!({
                "row": row,
                "footer": footer,
                "snapshot": snapshot,
            }))
        }
        "list_property_values" => {
            let property_id = req_i64_any(params, &["property_id", "id"])?;
            let limit = parse_opt_usize(params, "limit")?;
            with_read(book_lock, |book| {
                book.list_property_values(property_id, limit)
            })
        }

        // ---- Net Worth & Snapshots ----
        "live_net_worth" => {
            let person_id = opt_i64(params, "person_id");
            let include_entities_opt = opt_bool(params, "include_entities");
            with_read(book_lock, |book| {
                let include_entities = match include_entities_opt {
                    Some(v) => v,
                    None => book.settings()?.include_entities,
                };
                book.live_net_worth(person_id, include_entities)
            })
        }
        "live_net_worth_as_of" => {
            let as_of = req_date(params, "as_of")?;
            let person_id = opt_i64(params, "person_id");
            let include_entities_opt = opt_bool(params, "include_entities");
            with_read(book_lock, |book| {
                let include_entities = match include_entities_opt {
                    Some(v) => v,
                    None => book.settings()?.include_entities,
                };
                book.live_net_worth_as_of(as_of, person_id, include_entities)
            })
        }
        "net_worth_overview" => {
            let person_id = opt_i64(params, "person_id");
            let include_entities_opt = opt_bool(params, "include_entities");
            let ignored_person_ids: Vec<i64> = params
                .get("ignored_person_ids")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_i64)
                .filter(|id| *id > 0)
                .take(256)
                .collect();
            let book = book_lock.read().expect("book lock poisoned");
            let (live, snapshots, default_include_entities, account_labels, property_labels) = book
                .net_worth_overview_excluding(person_id, include_entities_opt, &ignored_person_ids)
                .map_err(RpcError::from_book)?;
            to_json(json!({
                "live": live,
                "snapshots": snapshots,
                "default_include_entities": default_include_entities,
                "account_labels": account_labels,
                "property_labels": property_labels,
            }))
        }
        "list_snapshots" => with_read(book_lock, |book| book.list_snapshots()),
        "snapshot_now" => with_write(book_lock, |book| book.snapshot_now()),
        "delete_snapshot" => delete_by_id(book_lock, params, &["id"], Book::delete_snapshot),
        "revise_snapshot" => {
            let as_of = req_date(params, "as_of")?;
            with_write(book_lock, |book| book.revise_snapshot(as_of))
        }
        "insert_imported_snapshot" => {
            let as_of = req_date(params, "as_of")?;
            let include_entities = opt_bool(params, "include_entities").unwrap_or(false);
            let recorded_total = req_i64(params, "recorded_total")?;
            let raw_comps = params
                .get("components")
                .and_then(Value::as_array)
                .ok_or_else(|| RpcError::bad_request("invalid_params", "missing components array"))?;
            let mut comps: Vec<(Bucket, i64)> = Vec::with_capacity(raw_comps.len());
            for item in raw_comps {
                let bucket_val = item
                    .get("bucket")
                    .or_else(|| item.get(0))
                    .ok_or_else(|| RpcError::bad_request("invalid_params", "missing component bucket"))?;
                let bucket: Bucket = if let Some(s) = bucket_val.as_str() {
                    let trimmed = s.trim();
                    Bucket::from_str_name(trimmed)
                        .or_else(|| {
                            serde_json::from_value::<Bucket>(Value::String(trimmed.to_string()))
                                .ok()
                        })
                        .ok_or_else(|| {
                            RpcError::bad_request(
                                "invalid_constraint",
                                format!("invalid bucket '{s}'"),
                            )
                        })?
                } else {
                    serde_json::from_value(bucket_val.clone()).map_err(|_| {
                        RpcError::bad_request("invalid_constraint", "invalid bucket value")
                    })?
                };
                let amount = item
                    .get("amount_minor")
                    .or_else(|| item.get("amount"))
                    .or_else(|| item.get(1))
                    .and_then(Value::as_i64)
                    .ok_or_else(|| {
                        RpcError::bad_request("invalid_params", "missing component amount")
                    })?;
                comps.push((bucket, amount));
            }
            with_write(book_lock, |book| {
                book.insert_imported_snapshot(as_of, include_entities, &comps, recorded_total)
            })
        }
        "set_include_entities" => {
            let include = opt_bool(params, "include")
                .ok_or_else(|| RpcError::bad_request("invalid_params", "missing include"))?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.set_include_entities(include)
                .map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }

        // ---- Policies & Vehicles ----
        "list_policies" => {
            let person_id = opt_i64(params, "person_id");
            let include_entities = opt_bool(params, "include_entities");
            let include_numbers = wants_numbers(params);
            let book = book_lock.read().expect("book lock poisoned");
            let rows = book
                .list_policies(person_id, include_entities)
                .map_err(RpcError::from_book)?;
            let mut out = to_json(rows)?;
            if include_numbers {
                let nums = book.policy_numbers().map_err(RpcError::from_book)?;
                attach_array_numbers(&mut out, "policy_number", &nums);
            }
            Ok(out)
        }
        "create_policy" => {
            let include_numbers = wants_numbers(params);
            let input: NewPolicy = parse_normalized_value(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let row = book.create_policy(input).map_err(RpcError::from_book)?;
            let num = if include_numbers {
                book.reveal_secret("policy", row.id, "policy_number")
                    .ok()
                    .flatten()
            } else {
                None
            };
            let mut out = to_json(row)?;
            attach_single_number(&mut out, "policy_number", num);
            Ok(out)
        }
        "update_policy" => {
            let include_numbers = wants_numbers(params);
            let input: UpdatePolicy = parse_normalized_value(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let row = book.update_policy(input).map_err(RpcError::from_book)?;
            let num = if include_numbers {
                book.reveal_secret("policy", row.id, "policy_number")
                    .ok()
                    .flatten()
            } else {
                None
            };
            let mut out = to_json(row)?;
            attach_single_number(&mut out, "policy_number", num);
            Ok(out)
        }
        "delete_policy" => delete_by_id(book_lock, params, &["id"], Book::delete_policy),
        "set_policy_coverages" => {
            let policy_id = req_i64(params, "policy_id")?;
            let coverages: Vec<PolicyCoverageInput> = parse_sub_field(params, "coverages")?;
            with_write(book_lock, |book| {
                book.set_policy_coverages(policy_id, coverages)
            })
        }
        "set_policy_beneficiaries" => {
            let policy_id = req_i64(params, "policy_id")?;
            let bens: Vec<PolicyBeneficiaryInput> = parse_sub_field(params, "beneficiaries")?;
            with_write(book_lock, |book| {
                book.set_policy_beneficiaries(policy_id, bens)
            })
        }
        "save_policy_cash_value" => write_parsed::<PolicyCashValueEdit, _, _>(
            book_lock,
            params,
            Book::save_policy_cash_value,
        ),
        "save_policy_cash_value_full" => {
            let req: PolicyCashValueEdit = parse_normalized_value(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let today = book.today().map_err(RpcError::from_book)?;
            let row = book
                .save_policy_cash_value(req)
                .map_err(RpcError::from_book)?;
            let snapshot = book.snapshot_on(today).map_err(RpcError::from_book)?;
            to_json(json!({ "row": row, "snapshot": snapshot }))
        }
        "list_policy_cash_values" => {
            let policy_id = req_i64_any(params, &["policy_id", "id"])?;
            let limit = parse_opt_usize(params, "limit")?;
            with_read(book_lock, |book| {
                book.list_policy_cash_values(policy_id, limit)
            })
        }
        "list_vehicles" => {
            let person_id = opt_i64(params, "person_id");
            let include_entities = opt_bool(params, "include_entities");
            with_read(book_lock, |book| book.list_vehicles(person_id, include_entities))
        }
        "create_vehicle" => {
            write_parsed::<NewVehicle, _, _>(book_lock, params, Book::create_vehicle)
        }
        "update_vehicle" => {
            write_parsed::<UpdateVehicle, _, _>(book_lock, params, Book::update_vehicle)
        }
        "delete_vehicle" => delete_by_id(book_lock, params, &["id"], Book::delete_vehicle),
        "add_vehicle_odometer" => write_parsed::<VehicleOdometerInput, _, _>(
            book_lock,
            params,
            Book::add_vehicle_odometer,
        ),
        "list_vehicle_odometers" => {
            let vehicle_id = req_i64_any(params, &["vehicle_id", "id"])?;
            let limit = parse_opt_usize(params, "limit")?;
            with_read(book_lock, |book| {
                book.list_vehicle_odometers(vehicle_id, limit)
            })
        }
        "save_vehicle_value" => {
            write_parsed::<VehicleValueEdit, _, _>(book_lock, params, Book::save_vehicle_value)
        }
        "save_vehicle_value_full" => {
            let req: VehicleValueEdit = parse_normalized_value(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let today = book.today().map_err(RpcError::from_book)?;
            let row = book
                .save_vehicle_value(req)
                .map_err(RpcError::from_book)?;
            let snapshot = book.snapshot_on(today).map_err(RpcError::from_book)?;
            to_json(json!({ "row": row, "snapshot": snapshot }))
        }
        "list_vehicle_values" => {
            let vehicle_id = req_i64_any(params, &["vehicle_id", "id"])?;
            let limit = parse_opt_usize(params, "limit")?;
            with_read(book_lock, |book| {
                book.list_vehicle_values(vehicle_id, limit)
            })
        }
        "set_vehicle_warranties" => {
            let vehicle_id = req_i64(params, "vehicle_id")?;
            let w: Vec<VehicleWarrantyInput> =
                parse_normalized_value(params.get("warranties").unwrap_or(&Value::Null))?;
            with_write(book_lock, |book| book.set_vehicle_warranties(vehicle_id, w))
        }

        // ---- Cards & Cash ----
        "list_cards" => {
            let filter = parse_filter(params)?;
            with_read(book_lock, |book| book.list_cards(filter))
        }
        "cards_view" => read_filter_view_with_numbers(
            book_lock,
            params,
            Book::cards_view_snapshot,
            Book::card_full_numbers,
        ),
        "list_cash_accounts" => {
            let filter = parse_filter(params)?;
            with_read(book_lock, |book| book.list_cash_accounts(filter))
        }
        "cash_accounts_view" => read_filter_view_with_numbers(
            book_lock,
            params,
            Book::cash_accounts_view_snapshot,
            Book::cash_account_numbers,
        ),
        "patch_card_extras" => {
            write_parsed::<PatchCardExtras, _, _>(book_lock, params, Book::patch_card_extras)
        }
        "set_card_extras" => {
            let include_numbers = wants_numbers(params);
            let input: CardExtrasInput = parse_normalized_value(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let row = book.set_card_extras(input).map_err(RpcError::from_book)?;
            let num = if include_numbers {
                book.reveal_secret("card_extras", row.account.id, "full_number")
                    .ok()
                    .flatten()
            } else {
                None
            };
            let mut out = to_json(row)?;
            attach_single_number(&mut out, "full_number", num);
            Ok(out)
        }
        "set_card_prior_products" => {
            let account_id = req_i64(params, "account_id")?;
            let list: Vec<CardPriorProductInput> =
                parse_normalized_value(params.get("prior_products").unwrap_or(&Value::Null))?;
            with_write(book_lock, |book| {
                book.set_card_prior_products(account_id, list)
            })
        }
        "set_card_authorized_users" => {
            let account_id = req_i64(params, "account_id")?;
            let person_ids: Vec<i64> = parse_sub_field(params, "person_ids")?;
            with_write(book_lock, |book| -> Result<Vec<CardAuthorizedUserRecord>, _> {
                book.set_card_authorized_users(account_id, person_ids)
            })
        }
        "set_card_reward_rules" => {
            let account_id = req_i64(params, "account_id")?;
            let rules: Vec<CardRewardRuleInput> = parse_sub_field(params, "rules")?;
            with_write(book_lock, |book| {
                book.set_card_reward_rules(account_id, rules)
            })
        }
        "patch_cash_account_extras" => write_parsed::<PatchCashExtras, _, _>(
            book_lock,
            params,
            Book::patch_cash_account_extras,
        ),
        "set_cash_account_extras" => {
            let include_numbers = wants_numbers(params);
            let input: CashExtrasInput = parse_normalized_value(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let row = book
                .set_cash_account_extras(input)
                .map_err(RpcError::from_book)?;
            let num = if include_numbers {
                book.reveal_secret("cash_account_extras", row.account.id, "account_number")
                    .ok()
                    .flatten()
            } else {
                None
            };
            let mut out = to_json(row)?;
            attach_single_number(&mut out, "account_number", num);
            Ok(out)
        }

        // ---- Budget, Employments, Income, Services ----
        "get_budget_view" => {
            let year = req_i32(params, "year")?;
            let month = req_u8(params, "month")?;
            let include_numbers = wants_numbers(params);
            let book = book_lock.read().expect("book lock poisoned");
            let view = book.budget_view(year, month).map_err(RpcError::from_book)?;
            let mut out = to_json(view)?;
            if include_numbers {
                let nums = book
                    .service_account_numbers()
                    .map_err(RpcError::from_book)?;
                if let Value::Object(ref mut map) = out {
                    map.insert("service_numbers".to_string(), to_json(nums)?);
                }
            }
            Ok(out)
        }
        "list_services" => {
            let include_numbers = wants_numbers(params);
            let book = book_lock.read().expect("book lock poisoned");
            let rows = book.list_services().map_err(RpcError::from_book)?;
            let mut out = to_json(rows)?;
            if include_numbers {
                let nums = book
                    .service_account_numbers()
                    .map_err(RpcError::from_book)?;
                attach_array_numbers(&mut out, "account_number", &nums);
            }
            Ok(out)
        }
        "set_stated_annual_after_tax_income" => {
            let amount = parse_opt_i64(params, "amount_minor")?;
            let expected_version = req_i64(params, "expected_version")?;
            with_write(book_lock, |book| {
                book.set_stated_annual_after_tax_income(amount, expected_version)
            })
        }
        "create_budget_line" => {
            write_parsed::<NewBudgetLine, _, _>(book_lock, params, Book::create_budget_line)
        }
        "update_budget_line" => {
            write_parsed::<UpdateBudgetLine, _, _>(book_lock, params, Book::update_budget_line)
        }
        "delete_budget_line" => delete_by_id(book_lock, params, &["id"], Book::delete_budget_line),
        "copy_budget_line_from_source" => {
            let id = req_i64(params, "id")?;
            let expected_version = req_i64(params, "expected_version")?;
            with_write(book_lock, |book| {
                book.copy_budget_line_from_source(id, expected_version)
            })
        }
        "create_employment" => {
            write_parsed::<NewEmployment, _, _>(book_lock, params, Book::create_employment)
        }
        "update_employment" => {
            write_parsed::<UpdateEmployment, _, _>(book_lock, params, Book::update_employment)
        }
        "delete_employment" => delete_by_id(book_lock, params, &["id"], Book::delete_employment),
        "set_payroll_splits" => {
            let employment_id = req_i64(params, "employment_id")?;
            let splits: Vec<PayrollSplitInput> = parse_sub_field(params, "splits")?;
            with_write(book_lock, |book| {
                book.set_payroll_splits(employment_id, splits)
            })
        }
        "create_income_line" => {
            write_parsed::<NewIncomeLine, _, _>(book_lock, params, Book::create_income_line)
        }
        "update_income_line" => {
            write_parsed::<UpdateIncomeLine, _, _>(book_lock, params, Book::update_income_line)
        }
        "delete_income_line" => delete_by_id(book_lock, params, &["id"], Book::delete_income_line),
        "create_service" => {
            let include_numbers = wants_numbers(params);
            let input: NewService = parse_normalized_value(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let row = book.create_service(input).map_err(RpcError::from_book)?;
            let num = if include_numbers {
                book.reveal_secret("service", row.id, "account_number")
                    .ok()
                    .flatten()
            } else {
                None
            };
            let mut out = to_json(row)?;
            attach_single_number(&mut out, "account_number", num);
            Ok(out)
        }
        "update_service" => {
            let include_numbers = wants_numbers(params);
            let input: UpdateService = parse_normalized_value(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let row = book.update_service(input).map_err(RpcError::from_book)?;
            let num = if include_numbers {
                book.reveal_secret("service", row.id, "account_number")
                    .ok()
                    .flatten()
            } else {
                None
            };
            let mut out = to_json(row)?;
            attach_single_number(&mut out, "account_number", num);
            Ok(out)
        }
        "delete_service" => delete_by_id(book_lock, params, &["id"], Book::delete_service),

        // ---- Contributions ----
        "contributions_overview" => {
            let tax_year = req_i32(params, "tax_year")?;
            with_read(book_lock, |book| book.contributions_overview(tax_year))
        }
        "seed_starter_contribution_limits" => {
            let tax_year = req_i32(params, "tax_year")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let count = book
                .seed_starter_contribution_limits(tax_year)
                .map_err(RpcError::from_book)?;
            to_json(json!({ "seeded_count": count }))
        }
        "acknowledge_contribution_starter_notice" => {
            let tax_year = req_i32(params, "tax_year")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.acknowledge_contribution_starter_notice(tax_year)
                .map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "upsert_contribution_limit" => write_parsed::<UpsertContributionLimit, _, _>(
            book_lock,
            params,
            Book::upsert_contribution_limit,
        ),
        "delete_contribution_limit" => {
            delete_by_id(book_lock, params, &["id"], Book::delete_contribution_limit)
        }
        "add_contribution_entry" => write_parsed::<NewContributionEntry, _, _>(
            book_lock,
            params,
            Book::add_contribution_entry,
        ),
        "update_contribution_entry" => write_parsed::<UpdateContributionEntry, _, _>(
            book_lock,
            params,
            Book::update_contribution_entry,
        ),
        "delete_contribution_entry" => {
            delete_by_id(book_lock, params, &["id"], Book::delete_contribution_entry)
        }

        // ---- Taxes & Pinned Links ----
        "list_tax_years" => with_read(book_lock, |book| book.list_tax_years()),
        "get_tax_year" => {
            let id = req_i64(params, "id")?;
            with_read(book_lock, |book| book.get_tax_year(id))
        }
        "create_tax_year" => {
            write_parsed::<NewTaxYear, _, _>(book_lock, params, Book::create_tax_year)
        }
        "update_tax_year" => {
            write_parsed::<UpdateTaxYear, _, _>(book_lock, params, Book::update_tax_year)
        }
        "delete_tax_year" => delete_by_id(book_lock, params, &["id"], Book::delete_tax_year),
        "add_tax_installment" => {
            write_parsed::<NewTaxInstallment, _, _>(book_lock, params, Book::add_tax_installment)
        }
        "update_tax_installment" => write_parsed::<UpdateTaxInstallment, _, _>(
            book_lock,
            params,
            Book::update_tax_installment,
        ),
        "delete_tax_installment" => {
            delete_by_id(book_lock, params, &["id"], Book::delete_tax_installment)
        }
        "add_tax_payment" => {
            write_parsed::<NewTaxPayment, _, _>(book_lock, params, Book::add_tax_payment)
        }
        "update_tax_payment" => {
            write_parsed::<UpdateTaxPayment, _, _>(book_lock, params, Book::update_tax_payment)
        }
        "delete_tax_payment" => delete_by_id(book_lock, params, &["id"], Book::delete_tax_payment),
        "list_pinned_links" => {
            let tax_year_id = opt_i64(params, "tax_year_id");
            with_read(book_lock, |book| book.list_pinned_links(tax_year_id))
        }
        "create_pinned_link" => {
            write_parsed::<NewPinnedLink, _, _>(book_lock, params, Book::create_pinned_link)
        }
        "update_pinned_link" => {
            write_parsed::<UpdatePinnedLink, _, _>(book_lock, params, Book::update_pinned_link)
        }
        "delete_pinned_link" => delete_by_id(book_lock, params, &["id"], Book::delete_pinned_link),

        // ---- Loyalty ----
        "list_loyalty_programs" => with_read(book_lock, |book| book.list_loyalty_programs()),
        "get_loyalty_program" => {
            let id = req_i64(params, "id")?;
            with_read(book_lock, |book| book.get_loyalty_program(id))
        }
        "list_loyalty_activities" => {
            let program_id = opt_i64(params, "program_id");
            with_read(book_lock, |book| book.list_loyalty_activities(program_id))
        }
        "list_loyalty_observations" => {
            let program_id = req_i64_any(params, &["program_id", "id"])?;
            let limit = parse_opt_usize(params, "limit")?;
            with_read(book_lock, |book| {
                book.list_loyalty_observations(program_id, limit)
            })
        }
        "create_loyalty_program" => write_parsed::<NewLoyaltyProgram, _, _>(
            book_lock,
            params,
            Book::create_loyalty_program,
        ),
        "update_loyalty_program" => write_parsed::<UpdateLoyaltyProgram, _, _>(
            book_lock,
            params,
            Book::update_loyalty_program,
        ),
        "delete_loyalty_program" => {
            delete_by_id(book_lock, params, &["id"], Book::delete_loyalty_program)
        }
        "save_loyalty_balance" => {
            let as_of_opt = opt_date(params, "as_of")?;
            let program_id = req_i64(params, "program_id")?;
            let expected_version = req_i64(params, "expected_version")?;
            let balance = parse_opt_i64(params, "balance")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let as_of = match as_of_opt {
                Some(d) => d,
                None => book.today().map_err(RpcError::from_book)?,
            };
            let req = LoyaltyBalanceEdit {
                program_id,
                expected_version,
                balance,
                as_of,
            };
            to_json(book.save_loyalty_balance(req).map_err(RpcError::from_book)?)
        }
        "record_loyalty_activity" => write_parsed::<LoyaltyActivityInput, _, _>(
            book_lock,
            params,
            Book::record_loyalty_activity,
        ),
        "transfer_loyalty_points" => write_parsed::<LoyaltyTransferInput, _, _>(
            book_lock,
            params,
            Book::transfer_loyalty_points,
        ),
        "delete_loyalty_activity" => {
            delete_by_id(book_lock, params, &["id"], Book::delete_loyalty_activity)
        }

        // ---- Identity & Credit Scores ----
        "list_identity_documents" => {
            let person_id = opt_i64(params, "person_id");
            let include_numbers = wants_numbers(params);
            let book = book_lock.read().expect("book lock poisoned");
            let rows = book
                .list_identity_documents(person_id)
                .map_err(RpcError::from_book)?;
            let mut out = to_json(rows)?;
            if include_numbers {
                let nums = book
                    .identity_document_numbers()
                    .map_err(RpcError::from_book)?;
                attach_array_numbers(&mut out, "document_number", &nums);
            }
            Ok(out)
        }
        "create_identity_document" => {
            let include_numbers = wants_numbers(params);
            let input: NewIdentityDocument = parse_normalized_value(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let row = book
                .create_identity_document(input)
                .map_err(RpcError::from_book)?;
            let num = if include_numbers {
                book.reveal_secret("identity_document", row.id, "document_number")
                    .ok()
                    .flatten()
            } else {
                None
            };
            let mut out = to_json(row)?;
            attach_single_number(&mut out, "document_number", num);
            Ok(out)
        }
        "update_identity_document" => {
            let include_numbers = wants_numbers(params);
            let input: UpdateIdentityDocument = parse_normalized_value(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let row = book
                .update_identity_document(input)
                .map_err(RpcError::from_book)?;
            let num = if include_numbers {
                book.reveal_secret("identity_document", row.id, "document_number")
                    .ok()
                    .flatten()
            } else {
                None
            };
            let mut out = to_json(row)?;
            attach_single_number(&mut out, "document_number", num);
            Ok(out)
        }
        "delete_identity_document" => {
            delete_by_id(book_lock, params, &["id"], Book::delete_identity_document)
        }
        "list_credit_scores" => {
            let person_id = opt_i64(params, "person_id");
            with_read(book_lock, |book| book.list_credit_scores(person_id))
        }
        "list_latest_credit_scores" => {
            let person_id = opt_i64(params, "person_id");
            with_read(book_lock, |book| book.list_latest_credit_scores(person_id))
        }
        "add_credit_score" => {
            write_parsed::<NewCreditScore, _, _>(book_lock, params, Book::add_credit_score)
        }
        "update_credit_score" => {
            write_parsed::<UpdateCreditScore, _, _>(book_lock, params, Book::update_credit_score)
        }
        "delete_credit_score" => {
            delete_by_id(book_lock, params, &["id"], Book::delete_credit_score)
        }

        // ---- Agenda ----
        "get_agenda" => {
            let person_id = opt_i64(params, "person_id");
            let as_of_opt = opt_date(params, "as_of")?;
            let book = book_lock.read().expect("book lock poisoned");
            let today = match as_of_opt {
                Some(d) => d,
                None => book.today().map_err(RpcError::from_book)?,
            };
            let mut view = book.agenda_view(today).map_err(RpcError::from_book)?;
            if let Some(pid) = person_id {
                view.items
                    .retain(|i| i.person_id == Some(pid) || i.owner_ids.contains(&pid));
            }
            to_json(view)
        }
        "get_agenda_settings" => with_read(book_lock, |book| book.agenda_settings()),
        "update_agenda_settings" => write_parsed::<UpdateAgendaSettings, _, _>(
            book_lock,
            params,
            Book::update_agenda_settings,
        ),

        // ---- Custom Columns ----
        "list_custom_column_defs" => {
            let reg = opt_str(params, "register");
            with_read(book_lock, |book| book.list_custom_column_defs(reg))
        }
        "list_custom_column_values" => {
            let reg = req_str(params, "register")?;
            let record_id = opt_i64(params, "record_id");
            with_read(book_lock, |book| {
                book.list_custom_column_values(reg, record_id)
            })
        }
        "create_custom_column_def" => write_parsed::<NewCustomColumnDef, _, _>(
            book_lock,
            params,
            Book::create_custom_column_def,
        ),
        "update_custom_column_def" => write_parsed::<UpdateCustomColumnDef, _, _>(
            book_lock,
            params,
            Book::update_custom_column_def,
        ),
        "delete_custom_column_def" => {
            delete_by_id(book_lock, params, &["id"], Book::delete_custom_column_def)
        }
        "set_custom_column_value" => {
            let mut req: SetCustomColumnValueChecked = parse_params(params)?;
            if let Some(cell_val) = params.get("expected_cell_version") {
                req.expected_cell_version = match cell_val {
                    Value::Null => Some(None),
                    Value::Number(n) => {
                        let v = n.as_i64().ok_or_else(|| {
                            RpcError::bad_request(
                                "invalid_constraint",
                                "expected_cell_version must be an integer or null",
                            )
                        })?;
                        Some(Some(v))
                    }
                    _ => {
                        return Err(RpcError::bad_request(
                            "invalid_constraint",
                            "expected_cell_version must be an integer or null",
                        ));
                    }
                };
            }
            let record_id = req.record_id;
            let mut book = book_lock.write().expect("book lock poisoned");
            let session = Session::new();
            let saved = book
                .set_custom_column_value_checked(req, Some(&session))
                .map_err(RpcError::from_book)?;
            if let Some(prev_version) = session.peek_last_previous_version() {
                *undo_token_out = Some(undo_ledger.record_session_edit(
                    session,
                    record_id,
                    prev_version,
                    "set_custom_column_value",
                ));
            }
            to_json(saved)
        }

        // ---- Attachments ----
        "list_attachments_meta" => {
            let record_table = opt_str(params, "record_table");
            let record_id = opt_i64(params, "record_id");
            with_read(book_lock, |book| {
                book.list_attachments_meta(record_table, record_id)
            })
        }
        "get_attachment_meta" => {
            let attachment_id = req_i64(params, "attachment_id")?;
            with_read(book_lock, |book| book.get_attachment_meta(attachment_id))
        }
        "read_attachment_bytes" => {
            let attachment_id = req_i64(params, "attachment_id")?;
            let max_bytes = parse_opt_usize(params, "max_bytes")?;
            let book = book_lock.read().expect("book lock poisoned");
            let payload = match max_bytes {
                Some(cap) => book
                    .read_attachment_bytes_bounded(attachment_id, cap)
                    .map_err(|e| match e {
                        BookError::InvalidConstraint(ConstraintKind::Validation) => {
                            RpcError::bad_request(
                                "attachment_too_large",
                                format!("attachment exceeds maximum size of {cap} bytes"),
                            )
                        }
                        other => RpcError::from_book(other),
                    })?,
                None => book
                    .read_attachment_bytes(attachment_id)
                    .map_err(RpcError::from_book)?,
            };
            to_json(json!({
                "meta": payload.meta,
                "bytes_base64": caishen_core::encode_base64(&payload.bytes)
            }))
        }
        "add_attachment" => {
            let record_table = req_str(params, "record_table")?.to_string();
            let record_id = req_i64(params, "record_id")?;
            let filename = req_str(params, "filename")?.to_string();
            let mime_type = req_str(params, "mime_type")?.to_string();
            let bytes_b64 = req_str(params, "bytes_base64")?;
            ensure_base64_within_limit(bytes_b64, MAX_ATTACHMENT_DECODED_BYTES)?;
            let bytes = caishen_core::decode_base64(bytes_b64).map_err(RpcError::from_book)?;
            if bytes.len() > MAX_ATTACHMENT_DECODED_BYTES {
                return Err(RpcError::bad_request(
                    "attachment_too_large",
                    format!(
                        "decoded attachment exceeds maximum of {MAX_ATTACHMENT_DECODED_BYTES} bytes"
                    ),
                ));
            }
            let notes = opt_str(params, "notes").map(ToOwned::to_owned);
            let book = book_lock.read().expect("book lock poisoned");
            to_json(
                book.add_attachment_shared(NewAttachment {
                    record_table,
                    record_id,
                    filename,
                    mime_type,
                    bytes,
                    notes,
                })
                .map_err(RpcError::from_book)?,
            )
        }
        "update_attachment_meta" => {
            let id = req_i64_any(params, &["id", "attachment_id"])?;
            let filename = opt_str(params, "filename").map(ToOwned::to_owned);
            let notes: Patch<String> = match params.get("notes") {
                None => Patch::Keep,
                Some(Value::Null) => Patch::Clear,
                Some(Value::String(s)) => Patch::Set(s.clone()),
                Some(_) => {
                    return Err(RpcError::bad_request(
                        "invalid_params",
                        "notes must be string or null",
                    ));
                }
            };
            with_write(book_lock, |book| {
                book.update_attachment_meta(id, filename, notes)
            })
        }
        "delete_attachment" => delete_by_id(
            book_lock,
            params,
            &["attachment_id", "id"],
            Book::delete_attachment,
        ),

        // ---- CSV Export ----
        "exportable_registers" => {
            let book = book_lock.read().expect("book lock poisoned");
            let registers = book.exportable_registers().map_err(RpcError::from_book)?;
            to_json(json!({ "book_name": book_display_name(&book), "registers": registers }))
        }
        "export_csv" => {
            let req: ExportCsvParams = parse_params(params)?;
            let book = book_lock.read().expect("book lock poisoned");
            if req.include_secrets {
                let typed = req.typed_book_name.as_deref().unwrap_or("");
                let book_name = book_display_name(&book);
                if !req.plaintext_confirmed || typed.is_empty() || typed != book_name {
                    return Err(RpcError::bad_request(
                        "secrets_export_confirmation_required",
                        "typed book name and plaintext confirmation required",
                    ));
                }
            }
            let csv = book
                .export_csv(&req.register, req.include_secrets)
                .map_err(RpcError::from_book)?;
            to_json(json!({
                "register": req.register,
                "include_secrets": req.include_secrets,
                "csv": csv
            }))
        }

        // ---- Concurrent Balance Save & Account Notes ----
        "save_balance" => {
            let cmd: SaveBalance = parse_normalized_value(params)?;
            let book = book_lock.read().expect("book lock poisoned");
            let (outcome, token) = save_balance_and_record_undo(&book, undo_ledger, cmd)
                .map_err(RpcError::from_book)?;
            *undo_token_out = token;
            to_json(outcome)
        }
        "save_balance_full" => {
            let include_numbers = wants_numbers(params);
            let cmd: SaveBalance = parse_normalized_value(params)?;
            let account_id = cmd.account_id;
            let book = book_lock.read().expect("book lock poisoned");
            let (outcome, token) = save_balance_and_record_undo(&book, undo_ledger, cmd)
                .map_err(RpcError::from_book)?;
            *undo_token_out = token;
            let (row, footer, snapshot) = book
                .account_row_footer_and_snapshot(account_id, RegisterFilter::default())
                .map_err(RpcError::from_book)?;
            let account_number = if include_numbers {
                book.account_number_for(account_id)
                    .map_err(RpcError::from_book)?
            } else {
                None
            };
            let mut out = to_json(json!({
                "outcome": outcome,
                "row": row,
                "footer": footer,
                "snapshot": snapshot,
            }))?;
            attach_single_number(&mut out, "account_number", account_number);
            Ok(out)
        }
        "update_account_notes" => {
            let account_id = req_i64(params, "account_id")?;
            let include_numbers = wants_numbers(params);
            let notes = opt_str(params, "notes");
            let expected_version = parse_opt_i64(params, "expected_version")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            if let Some(exp_ver) = expected_version {
                let today = book.today().map_err(RpcError::from_book)?;
                let current = book
                    .get_account_row(account_id, today)
                    .map_err(RpcError::from_book)?;
                if current.version != exp_ver {
                    return Err(RpcError::from_book(BookError::Conflict));
                }
            }
            let session = Session::new();
            book.update_account_notes(account_id, notes, Some(&session))
                .map_err(RpcError::from_book)?;
            if let Some(edit) = session.peek_last() {
                *undo_token_out = Some(undo_ledger.record_with_desc(edit, "update_account_notes"));
            }
            let today = book.today().map_err(RpcError::from_book)?;
            let row = book
                .get_account_row(account_id, today)
                .map_err(RpcError::from_book)?;
            let num = if include_numbers {
                book.account_number_for(row.id).map_err(RpcError::from_book)?
            } else {
                None
            };
            let mut out = to_json(row)?;
            attach_single_number(&mut out, "account_number", num);
            Ok(out)
        }
        "move_secret_note_to_notes" => {
            let account_id = req_i64(params, "account_id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let session = Session::new();
            book.move_secret_note_to_notes(account_id, Some(&session))
                .map_err(RpcError::from_book)?;
            if let Some(edit) = session.peek_last() {
                *undo_token_out =
                    Some(undo_ledger.record_with_desc(edit, "move_secret_note_to_notes"));
            }
            let today = book.today().map_err(RpcError::from_book)?;
            let row = book
                .get_account_row(account_id, today)
                .map_err(RpcError::from_book)?;
            to_json(row)
        }
        "delete_secret_note" => {
            let account_id = req_i64(params, "account_id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let session = Session::new();
            book.delete_secret_note(account_id, Some(&session))
                .map_err(RpcError::from_book)?;
            if let Some(edit) = session.peek_last() {
                *undo_token_out = Some(undo_ledger.record_with_desc(edit, "delete_secret_note"));
            }
            let today = book.today().map_err(RpcError::from_book)?;
            let row = book
                .get_account_row(account_id, today)
                .map_err(RpcError::from_book)?;
            to_json(row)
        }

        // ---- Stateful Zeroized Spreadsheet Import ----
        "list_import_reports" => with_read(book_lock, |book| book.list_import_reports()),
        "preview_import" => {
            let ext = req_str(params, "extension")?.trim().to_ascii_lowercase();
            if !matches!(ext.as_str(), "xlsx" | "ods") {
                return Err(RpcError::bad_request(
                    "import_parse",
                    "extension must be 'xlsx' or 'ods'",
                ));
            }
            let bytes_b64 = req_str(params, "bytes_base64")?;
            ensure_base64_within_limit(bytes_b64, MAX_ATTACHMENT_DECODED_BYTES)?;
            let bytes = caishen_core::decode_base64(bytes_b64).map_err(RpcError::from_book)?;
            if bytes.len() > MAX_ATTACHMENT_DECODED_BYTES {
                return Err(RpcError::bad_request(
                    "attachment_too_large",
                    format!(
                        "decoded workbook exceeds maximum of {MAX_ATTACHMENT_DECODED_BYTES} bytes"
                    ),
                ));
            }
            let tmp_path =
                std::env::temp_dir().join(format!("caishen-import-{}.{ext}", Uuid::new_v4()));
            struct RemoveGuard(std::path::PathBuf);
            impl Drop for RemoveGuard {
                fn drop(&mut self) {
                    let _ = std::fs::remove_file(&self.0);
                }
            }
            {
                use std::io::Write;
                let mut opts = std::fs::OpenOptions::new();
                opts.write(true).create_new(true);
                #[cfg(unix)]
                {
                    use std::os::unix::fs::OpenOptionsExt;
                    opts.mode(0o600);
                }
                let mut f = opts.open(&tmp_path).map_err(|e| RpcError {
                    status: 500,
                    code: "internal".to_string(),
                    detail: Some(e.to_string()),
                })?;
                f.write_all(&bytes).map_err(|e| RpcError {
                    status: 500,
                    code: "internal".to_string(),
                    detail: Some(e.to_string()),
                })?;
            }
            let _cleanup = RemoveGuard(tmp_path.clone());
            let book = book_lock.read().expect("book lock poisoned");
            let plan = book.preview_import(&tmp_path).map_err(RpcError::from_book)?;
            if let Some(store) = ctx.import_store {
                Ok(store.insert(plan))
            } else {
                to_json(plan.redacted())
            }
        }
        "resolve_import_plan" => {
            let Some(store) = ctx.import_store else {
                return Err(RpcError::bad_request(
                    "unsupported",
                    "import session store is not available",
                ));
            };
            let plan_id_str = req_str(params, "plan_id")?;
            let plan_id = Uuid::parse_str(plan_id_str.trim())
                .map_err(|_| RpcError::bad_request("invalid_params", "invalid plan_id UUID"))?;
            let raw_res = params.get("resolutions").ok_or_else(|| {
                RpcError::bad_request("invalid_params", "missing resolutions array")
            })?;
            let ops: Vec<ImportResolutionOp> = parse_params(raw_res)?;
            store.resolve(plan_id, &ops)
        }
        "commit_import_plan" => {
            let Some(store) = ctx.import_store else {
                return Err(RpcError::bad_request(
                    "unsupported",
                    "import session store is not available",
                ));
            };
            let plan_id_str = req_str(params, "plan_id")?;
            let plan_id = Uuid::parse_str(plan_id_str.trim())
                .map_err(|_| RpcError::bad_request("invalid_params", "invalid plan_id UUID"))?;
            let mut plan = store.clone_for_commit(plan_id)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let commit_res = book.commit_import(plan.clone());
            crate::import_store::zeroize_import_plan(&mut plan);
            let report = commit_res.map_err(RpcError::from_book)?;
            store.remove(plan_id);
            to_json(report)
        }
        "cancel_import_plan" => {
            let Some(store) = ctx.import_store else {
                return Err(RpcError::bad_request(
                    "unsupported",
                    "import session store is not available",
                ));
            };
            let plan_id_str = req_str(params, "plan_id")?;
            let plan_id = Uuid::parse_str(plan_id_str.trim())
                .map_err(|_| RpcError::bad_request("invalid_params", "invalid plan_id UUID"))?;
            let removed = store.remove(plan_id);
            to_json(json!({ "cancelled": removed }))
        }
        "commit_import" => {
            write_parsed::<ImportPlan, _, _>(book_lock, params, Book::commit_import)
        }
        unknown => Err(RpcError {
            status: 404,
            code: "unknown_method".to_string(),
            detail: Some(format!("unknown RPC method: {unknown}")),
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use caishen_core::book_schema;

    #[test]
    fn opt_date_accepts_empty_and_valid_iso_and_rejects_malformed() {
        assert_eq!(opt_date(&Value::Null, "as_of").unwrap(), None);
        assert_eq!(opt_date(&json!({}), "as_of").unwrap(), None);
        assert_eq!(opt_date(&json!({ "as_of": null }), "as_of").unwrap(), None);
        assert_eq!(opt_date(&json!({ "as_of": "  " }), "as_of").unwrap(), None);
        assert_eq!(
            opt_date(&json!({ "as_of": "2026-06-15" }), "as_of").unwrap(),
            Some(Date::from_ymd(2026, 6, 15))
        );

        for bad in [
            json!({ "as_of": "not-a-date" }),
            json!({ "as_of": "2026-13-45" }),
            json!({ "as_of": 20260615 }),
        ] {
            let err = opt_date(&bad, "as_of").unwrap_err();
            assert_eq!(err.status, 400);
            assert_eq!(err.code, "invalid_constraint");
        }
    }

    #[test]
    fn ensure_base64_within_limit_blocks_oversized_before_decoding() {
        assert!(ensure_base64_within_limit("QUJD", 3).is_ok());
        assert!(ensure_base64_within_limit("QQ==", 1).is_ok());
        let err = ensure_base64_within_limit("QUI=", 1).unwrap_err();
        assert_eq!(err.status, 400);
        assert_eq!(err.code, "attachment_too_large");

        let spoofed = "=".repeat(16);
        let err = ensure_base64_within_limit(&spoofed, 6).unwrap_err();
        assert_eq!(err.code, "attachment_too_large");
    }

    #[test]
    fn dispatch_rpc_rejects_invalid_as_of_instead_of_falling_back_to_today() {
        let tmp = tempfile::tempdir().unwrap();
        let mut book = Book::create(
            tmp.path(),
            &book_schema(),
            "test-passphrase-1234",
            "test-passphrase-1234",
            true,
            "UTC",
        )
        .unwrap();
        book.migrate().unwrap();
        let book_lock = Arc::new(RwLock::new(book));
        let ledger = UndoLedger::new();

        for method in [
            "snapshot_on",
            "needs_review",
            "needs_review_view",
            "get_agenda",
        ] {
            let err = dispatch_rpc(
                &book_lock,
                &ledger,
                method,
                json!({ "as_of": "2026-99-99" }),
            )
            .unwrap_err();
            assert_eq!(err.status, 400, "method {method}");
            assert_eq!(err.code, "invalid_constraint", "method {method}");
        }
    }

    #[test]
    fn parse_host_money_input_handles_signed_currency_and_rejects_malformed() {
        assert_eq!(parse_host_money_input("$1,234.56", 2), Ok(123_456));
        assert_eq!(parse_host_money_input("-$1,234.56", 2), Ok(-123_456));
        assert_eq!(parse_host_money_input("$-1,234.56", 2), Ok(-123_456));
        assert_eq!(parse_host_money_input("€ 2 500.5", 2), Ok(250_050));
        assert_eq!(parse_host_money_input("+£50", 2), Ok(5_000));
        assert_eq!(parse_host_money_input("¥1,000", 0), Ok(1_000));

        for bad in [
            "",
            "   ",
            "$",
            "-",
            "--100",
            "-$-100",
            "+$+100",
            "$$10",
            "1.234",
        ] {
            assert_eq!(
                parse_host_money_input(bad, 2),
                Err(MoneyError::BadRatio),
                "expected BadRatio for {bad:?}"
            );
        }
        assert_eq!(
            parse_host_money_input("10", MAX_CURRENCY_SCALE + 1),
            Err(MoneyError::BadRatio)
        );
    }

    #[test]
    fn host_rpc_rejects_non_integer_optional_amount_and_zeroizes_secret_json() {
        let tmp = tempfile::tempdir().unwrap();
        let mut book = Book::create(
            tmp.path(),
            &book_schema(),
            "test-passphrase-1234",
            "test-passphrase-1234",
            true,
            "UTC",
        )
        .unwrap();
        book.migrate().unwrap();
        let book_lock = Arc::new(RwLock::new(book));
        let ledger = UndoLedger::new();

        let err = dispatch_rpc(
            &book_lock,
            &ledger,
            "set_stated_annual_after_tax_income",
            json!({ "amount_minor": "not-an-int", "expected_version": 1 }),
        )
        .unwrap_err();
        assert_eq!(err.status, 400);
        assert_eq!(err.code, "invalid_constraint");

        let mut secrets = json!({
            "password": "p1",
            "login_password": "p2",
            "portal_password": "p3",
            "secret": "s1",
            "dob": "1990-01-01",
            "tax_id": "123-45-6789",
            "bytes_base64": "QUJD",
            "safe": "visible"
        });
        zeroize_secret_json_fields(&mut secrets);
        for key in [
            "password",
            "login_password",
            "portal_password",
            "secret",
            "dob",
            "tax_id",
            "bytes_base64",
        ] {
            assert_eq!(secrets[key], json!(""), "expected {key} zeroized");
        }
        assert_eq!(secrets["safe"], json!("visible"));
    }

    #[test]
    fn host_rpc_include_closed_defaults_false_and_preserves_footer_invariants() {
        let tmp = tempfile::tempdir().unwrap();
        let today = Date::from_ymd(2026, 6, 15);
        let closed_on = today;
        let mut book = Book::create(
            tmp.path(),
            &book_schema(),
            "test-passphrase-1234",
            "test-passphrase-1234",
            true,
            "UTC",
        )
        .unwrap();
        book.migrate().unwrap();
        book.set_today_override(Some(today));

        let p1 = book
            .create_person(NewPerson {
                legal_name: "RPC Owner".to_string(),
                preferred_name: "Owner".to_string(),
                kind: "adult".to_string(),
                color: None,
                relationship: None,
            })
            .unwrap()
            .id;

        let mut add = |name: &str, kind: &str, limit: Option<i64>, bal: i64, closed: bool| {
            let acc = book
                .create_account(NewAccount {
                    name: name.to_string(),
                    kind: kind.to_string(),
                    subtype: None,
                    primary_owner_id: p1,
                    additional_owner_ids: vec![],
                    currency: "USD".to_string(),
                    bucket: None,
                    credit_limit: limit,
                    annual_fee: None,
                    due_day: None,
                    statement_close_day: None,
                    login_url: None,
                    login_username: None,
                    notes: None,
                    secret_note: None,
                    last4: None,
                    business: Some(false),
                })
                .unwrap();
            let outcome = book
                .save_balance(SaveBalance {
                    account_id: acc.id,
                    expected_version: acc.version,
                    idempotency_key: Uuid::new_v4(),
                    edit: caishen_core::BalanceEdit::Set {
                        amount: Some(bal),
                        as_of: Date::from_ymd(2026, 6, 1),
                    },
                })
                .unwrap();
            let ver = match outcome {
                caishen_core::SaveOutcome::Applied(obs) => obs.version,
                _ => acc.version,
            };
            if closed {
                book.close_account(acc.id, closed_on, ver).unwrap();
            }
        };

        add("Open Card", "credit_card", Some(500_000), 100_000, false);
        add("Closed Card", "credit_card", Some(1_000_000), 0, true);
        add("Open Cash", "checking", None, 200_000, false);
        add("Closed Cash", "savings", None, 900_000, true);
        add("Open Inv", "brokerage", None, 300_000, false);
        add("Closed Inv", "brokerage", None, 400_000, true);
        add("Open Ret", "retirement", None, 600_000, false);
        add("Closed Ret", "retirement", None, 700_000, true);
        add("Open Loan", "loan", None, 1_000_000, false);
        add("Closed Loan", "loan", None, 0, true);

        let open_p = book
            .create_property(NewProperty {
                nickname: "Open Home".to_string(),
                kind: "primary_residence".to_string(),
                street: None,
                locality: None,
                region: None,
                postal_code: None,
                country: None,
                primary_owner_id: p1,
                additional_owner_ids: vec![],
                acquired_on: None,
                closed_on: None,
                value_basis: None,
                hoa_amount: None,
                hoa_cadence: None,
                property_tax_amount: None,
                property_tax_cadence: None,
                linked_loan_id: None,
                linked_policy_id: None,
                bucket: None,
                counts_toward_net_worth: Some(true),
                business: Some(false),
                notes: None,
            })
            .unwrap();
        book.save_property_value(PropertyValueEdit {
            property_id: open_p.id,
            expected_version: open_p.version,
            amount: Some(50_000_000),
            as_of: today,
        })
        .unwrap();
        let closed_p = book
            .create_property(NewProperty {
                nickname: "Closed Lot".to_string(),
                kind: "land".to_string(),
                street: None,
                locality: None,
                region: None,
                postal_code: None,
                country: None,
                primary_owner_id: p1,
                additional_owner_ids: vec![],
                acquired_on: None,
                closed_on: Some(closed_on),
                value_basis: None,
                hoa_amount: None,
                hoa_cadence: None,
                property_tax_amount: None,
                property_tax_cadence: None,
                linked_loan_id: None,
                linked_policy_id: None,
                bucket: None,
                counts_toward_net_worth: Some(true),
                business: Some(false),
                notes: None,
            })
            .unwrap();
        book.save_property_value(PropertyValueEdit {
            property_id: closed_p.id,
            expected_version: closed_p.version,
            amount: Some(15_000_000),
            as_of: Date::from_ymd(2026, 4, 1),
        })
        .unwrap();

        let book_lock = Arc::new(RwLock::new(book));
        let ledger = UndoLedger::new();

        // All view endpoints accept {}, null, {include_closed: null}, {include_closed: false} -> open only,
        // and {include_closed: true} or {filter: {include_closed: true}} -> open + closed!
        for (method, open_n, all_n) in [
            ("accounts_view", 5usize, 10usize),
            ("cards_view", 1, 2),
            ("cash_accounts_view", 1, 2),
            ("investments_view", 1, 2),
            ("retirement_education_view", 1, 2),
            ("loans_view", 1, 2),
            ("properties_view", 1, 2),
        ] {
            for default_params in [
                Value::Null,
                json!({}),
                json!({ "include_closed": null }),
                json!({ "include_closed": false }),
            ] {
                let (v, _) = dispatch_rpc(&book_lock, &ledger, method, default_params).unwrap();
                assert_eq!(
                    v["rows"].as_array().unwrap().len(),
                    open_n,
                    "{method} default must return open-only rows"
                );
            }
            for all_params in [
                json!({ "include_closed": true }),
                json!({ "filter": { "include_closed": true } }),
            ] {
                let (v, _) = dispatch_rpc(&book_lock, &ledger, method, all_params).unwrap();
                assert_eq!(
                    v["rows"].as_array().unwrap().len(),
                    all_n,
                    "{method} with include_closed=true must return open + closed rows"
                );
            }
        }

        // Direct list_* RPCs also default include_closed=false on {} and return closed rows on true.
        for (method, open_n, all_n) in [
            ("list_cards", 1usize, 2usize),
            ("list_cash_accounts", 1, 2),
            ("list_investments", 1, 2),
            ("list_retirement_and_education", 1, 2),
            ("list_loans", 1, 2),
        ] {
            let (v_def, _) = dispatch_rpc(&book_lock, &ledger, method, json!({})).unwrap();
            let (v_all, _) =
                dispatch_rpc(&book_lock, &ledger, method, json!({ "include_closed": true }))
                    .unwrap();
            assert_eq!(v_def.as_array().unwrap().len(), open_n, "{method} default");
            assert_eq!(v_all.as_array().unwrap().len(), all_n, "{method} include_closed=true");
        }

        // Cards footer invariants via RPC: credit limit & open card balance exclude Closed Card!
        let (cards_open, _) = dispatch_rpc(&book_lock, &ledger, "cards_view", json!({})).unwrap();
        let (cards_all, _) =
            dispatch_rpc(&book_lock, &ledger, "cards_view", json!({ "include_closed": true }))
                .unwrap();
        assert_eq!(cards_open["footer"]["credit_limit_total_minor"], json!(500_000));
        assert_eq!(cards_all["footer"]["credit_limit_total_minor"], json!(500_000));
        assert_eq!(cards_open["footer"]["open_card_balance_total_minor"], json!(100_000));
        assert_eq!(cards_all["footer"]["open_card_balance_total_minor"], json!(100_000));

        // Properties footer invariants via RPC: closed property excluded from totals!
        let (props_open, _) =
            dispatch_rpc(&book_lock, &ledger, "properties_view", json!({})).unwrap();
        let (props_all, _) = dispatch_rpc(
            &book_lock,
            &ledger,
            "properties_view",
            json!({ "include_closed": true }),
        )
        .unwrap();
        assert_eq!(props_open["footer"], props_all["footer"]);
        assert_eq!(props_all["footer"]["visible_value_total_minor"], json!(50_000_000));

        // insert_imported_snapshot accepts both snake_case and PascalCase bucket names (MCP parity).
        let (imp_snap, _) = dispatch_rpc(
            &book_lock,
            &ledger,
            "insert_imported_snapshot",
            json!({
                "as_of": "2026-01-31",
                "include_entities": false,
                "recorded_total": 1_500_000,
                "components": [
                    { "bucket": "cash", "amount_minor": 400_000 },
                    { "bucket": "Invested", "amount_minor": 600_000 },
                    { "bucket": "RealEstate", "amount_minor": 500_000 }
                ]
            }),
        )
        .unwrap();
        assert_eq!(imp_snap["total_minor"], json!(1_500_000));
        let bad_bucket = dispatch_rpc(
            &book_lock,
            &ledger,
            "insert_imported_snapshot",
            json!({
                "as_of": "2026-02-28",
                "recorded_total": 100,
                "components": [{ "bucket": "not_a_bucket", "amount_minor": 100 }]
            }),
        )
        .unwrap_err();
        assert_eq!(bad_bucket.status, 400);
        assert_eq!(bad_bucket.code, "invalid_constraint");
    }

    #[test]
    fn host_rpc_include_numbers_is_opt_in_and_redacted_by_default() {
        let tmp = tempfile::tempdir().unwrap();
        let today = Date::from_ymd(2026, 6, 15);
        let mut book = Book::create(
            tmp.path(),
            &book_schema(),
            "test-passphrase-1234",
            "test-passphrase-1234",
            true,
            "UTC",
        )
        .unwrap();
        book.migrate().unwrap();
        book.set_today_override(Some(today));

        let p1 = book
            .create_person(NewPerson {
                legal_name: "qa-verify-owner".to_string(),
                preferred_name: "Owner".to_string(),
                kind: "adult".to_string(),
                color: None,
                relationship: None,
            })
            .unwrap()
            .id;

        let card = book
            .create_account(NewAccount {
                name: "qa-verify-card".to_string(),
                kind: "credit_card".to_string(),
                subtype: None,
                primary_owner_id: p1,
                additional_owner_ids: vec![],
                currency: "USD".to_string(),
                bucket: None,
                credit_limit: Some(500_000),
                annual_fee: None,
                due_day: None,
                statement_close_day: None,
                login_url: None,
                login_username: None,
                notes: None,
                secret_note: None,
                last4: Some("4455".to_string()),
                business: Some(false),
            })
            .unwrap();
        book.set_card_extras(CardExtrasInput {
            account_id: card.id,
            full_number: Some("4111-2222-3333-4455".to_string()),
            clear_full_number: false,
            expiration: None,
            clear_expiration: false,
            cvv: None,
            clear_cvv: false,
            pin: None,
            clear_pin: false,
            last4: Some("4455".to_string()),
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
            autopay_kind: None,
            autopay_day: None,
            pay_from_account_id: None,
            debit_draws_from_account_id: None,
        })
        .unwrap();

        let bank = book
            .create_account(NewAccount {
                name: "qa-verify-checking".to_string(),
                kind: "checking".to_string(),
                subtype: None,
                primary_owner_id: p1,
                additional_owner_ids: vec![],
                currency: "USD".to_string(),
                bucket: None,
                credit_limit: None,
                annual_fee: None,
                due_day: None,
                statement_close_day: None,
                login_url: None,
                login_username: None,
                notes: None,
                secret_note: None,
                last4: Some("9876".to_string()),
                business: Some(false),
            })
            .unwrap();
        book.set_cash_account_extras(CashExtrasInput {
            account_id: bank.id,
            apy_bps: None,
            account_number: Some("998877669876".to_string()),
            clear_account_number: false,
            last4: Some("9876".to_string()),
            routing_number: None,
            member_number: None,
            clear_member_number: false,
            min_balance_waive_fee: None,
            monthly_fee: None,
            fee_waived_when: None,
            direct_deposit_req: None,
            overdraft_limit: None,
            promo_text: None,
            promo_ends_on: None,
            atm_rebate: None,
        })
        .unwrap();

        let book_lock = Arc::new(RwLock::new(book));
        let ledger = UndoLedger::new();

        // Default RPC (MCP / unprivileged path): numbers are NEVER included.
        for method in ["accounts_view", "cards_view", "cash_accounts_view", "needs_review_view"] {
            let (val, _) = dispatch_rpc(&book_lock, &ledger, method, json!({})).unwrap();
            assert!(val.get("numbers").is_none(), "{method} must omit numbers by default");
            let serialized = val.to_string();
            assert!(!serialized.contains("4111-2222-3333-4455"), "{method} leaked card number");
            assert!(!serialized.contains("998877669876"), "{method} leaked bank number");
        }

        // Interactive UI gateway path (`include_numbers: true`): returns full numbers cleanly.
        let (acct_val, _) = dispatch_rpc(
            &book_lock,
            &ledger,
            "accounts_view",
            json!({ "include_numbers": true }),
        )
        .unwrap();
        assert_eq!(
            acct_val["numbers"][card.id.to_string()],
            json!("4111-2222-3333-4455")
        );
        assert_eq!(
            acct_val["numbers"][bank.id.to_string()],
            json!("998877669876")
        );

        let (mut cards_val, _) = dispatch_rpc(
            &book_lock,
            &ledger,
            "cards_view",
            json!({ "include_numbers": true }),
        )
        .unwrap();
        assert_eq!(
            cards_val["numbers"][card.id.to_string()],
            json!("4111-2222-3333-4455")
        );

        // Zeroizing secret JSON wipes the numbers map in memory.
        zeroize_secret_json_fields(&mut cards_val);
        assert!(
            !cards_val.to_string().contains("4111-2222-3333-4455"),
            "zeroize_secret_json_fields must wipe numbers map"
        );
    }
}
