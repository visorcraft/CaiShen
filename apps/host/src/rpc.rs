use std::sync::{Arc, RwLock};

use caishen_core::{
    about_info, parse_minor_units, BeneficiaryInput, Book, BookError, CardAuthorizedUserRecord,
    CardExtrasInput, CardPriorProductInput, CardRewardRuleInput, CashExtrasInput, Date,
    ExpectedInflowDetail, ImportPlan, LoanDetailInput, LoyaltyActivityInput, LoyaltyBalanceEdit,
    LoyaltyTransferInput, MoneyError, NewAccount, NewAttachment, NewBenefitsRecord, NewBudgetLine,
    NewContributionEntry, NewCreditScore, NewCustomColumnDef, NewEmployment, NewIdentityDocument,
    NewIncomeLine, NewLoyaltyProgram, NewPerson, NewPinnedLink, NewPolicy, NewProperty, NewQuote,
    NewService, NewTaxInstallment, NewTaxPayment, NewTaxYear, NewVehicle, PayrollSplitInput,
    PolicyBeneficiaryInput, PolicyCashValueEdit, PolicyCoverageInput, PropertyValueEdit,
    RegisterFilter, RetirementEducationDetailInput, SaveBalance, Session,
    SetCustomColumnValueChecked, SnapshotDetail, UndoOutcome, UpdateAgendaSettings,
    UpdateBenefitsRecord, UpdateBudgetLine, UpdateContributionEntry, UpdateCreditScore,
    UpdateCustomColumnDef, UpdateEmployment, UpdateIdentityDocument, UpdateIncomeLine,
    UpdateLoyaltyProgram, UpdatePinnedLink, UpdatePolicy, UpdateProperty, UpdateService,
    UpdateTaxInstallment, UpdateTaxPayment, UpdateVehicle, UpsertContributionLimit, Uuid,
    VehicleOdometerInput, VehicleValueEdit, VehicleWarrantyInput, INVESTMENT_KINDS,
};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};
use zeroize::Zeroize;

use crate::server::{save_balance_and_record_undo, UndoLedger};

/// Recursively zeroizes known secret string fields inside an incoming host RPC JSON tree so
/// plaintext credentials do not linger in freed heap buffers after dispatch completes.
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
                        | "confirmed"
                        | "token"
                        | "value"
                        | "csv"
                ) {
                    if let Value::String(s) = v {
                        s.zeroize();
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
            | "book_status"
            | "today"
            | "snapshot_on"
            | "list_people"
            | "list_accounts"
            | "accounts_view"
            | "get_account"
            | "needs_review"
            | "needs_review_view"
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
            | "live_net_worth"
            | "net_worth_overview"
            | "list_snapshots"
            | "list_policies"
            | "list_vehicles"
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
            | "list_identity_documents"
            | "list_credit_scores"
            | "list_latest_credit_scores"
            | "get_agenda"
            | "get_agenda_settings"
            | "list_custom_column_defs"
            | "list_custom_column_values"
            | "list_attachments_meta"
            | "read_attachment_bytes"
            | "exportable_registers"
            | "export_csv"
            | "list_import_reports"
            | "preview_import"
    )
}

fn parse_params<T: DeserializeOwned>(params: &Value) -> Result<T, RpcError> {
    T::deserialize(params)
        .map_err(|e| RpcError::bad_request("invalid_params", e.to_string()))
}

fn parse_sub_field<T: DeserializeOwned>(params: &Value, key: &str) -> Result<T, RpcError> {
    T::deserialize(params.get(key).unwrap_or(&Value::Null))
        .map_err(|e| RpcError::bad_request("invalid_params", e.to_string()))
}

fn parse_filter(params: &Value) -> Result<RegisterFilter, RpcError> {
    if params.is_null() {
        Ok(RegisterFilter::default())
    } else {
        parse_params(params)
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
                    RpcError::bad_request("invalid_constraint", format!("invalid ISO date for {key}"))
                })
            }
        }
        Some(_) => Err(RpcError::bad_request(
            "invalid_constraint",
            format!("{key} must be an ISO date string"),
        )),
    }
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

/// Parses user-entered money text (with optional currency symbol before or after a single sign,
/// spaces, and thousands commas) into exact `i64` minor units using checked integer arithmetic.
///
/// Mirrors `caishen_remote::parse_user_money_input` so hosted RPC and embedded desktop stay in
/// exact parity.
pub fn parse_host_money_input(raw: &str, scale: u32) -> Result<i64, MoneyError> {
    if scale > MAX_CURRENCY_SCALE {
        return Err(MoneyError::BadRatio);
    }
    let mut s = raw.trim();
    if s.is_empty() {
        return Err(MoneyError::BadRatio);
    }
    let mut sign: Option<char> = None;
    if let Some(rest) = s.strip_prefix('-') {
        sign = Some('-');
        s = rest.trim_start();
    } else if let Some(rest) = s.strip_prefix('+') {
        sign = Some('+');
        s = rest.trim_start();
    }
    if let Some(rest) = s.strip_prefix(['$', '€', '£', '¥', '฿']) {
        s = rest.trim_start();
        if sign.is_none() {
            if let Some(r) = s.strip_prefix('-') {
                sign = Some('-');
                s = r.trim_start();
            } else if let Some(r) = s.strip_prefix('+') {
                sign = Some('+');
                s = r.trim_start();
            }
        }
    }
    if s.is_empty() || s.starts_with(['-', '+', '$', '€', '£', '¥', '฿']) {
        return Err(MoneyError::BadRatio);
    }
    if !s.contains([',', ' ']) {
        if sign == Some('-') {
            let mut buf = String::with_capacity(1 + s.len());
            buf.push('-');
            buf.push_str(s);
            return parse_minor_units(&buf, scale);
        }
        return parse_minor_units(s, scale);
    }
    let mut cleaned = String::with_capacity(s.len() + 1);
    if sign == Some('-') {
        cleaned.push('-');
    }
    for ch in s.chars() {
        if ch != ',' && ch != ' ' {
            cleaned.push(ch);
        }
    }
    parse_minor_units(&cleaned, scale)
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
    let req: P = parse_params(params)?;
    with_write(book_lock, |book| f(book, req))
}

fn delete_by_id<F>(
    book_lock: &Arc<RwLock<Book>>,
    params: &Value,
    key: &str,
    f: F,
) -> Result<Value, RpcError>
where
    F: FnOnce(&mut Book, i64) -> Result<(), BookError>,
{
    let id = req_i64(params, key)?;
    let mut book = book_lock.write().expect("book lock poisoned");
    f(&mut book, id).map_err(RpcError::from_book)?;
    Ok(Value::Null)
}

fn read_filter_view<R, Ftr, F>(
    book_lock: &Arc<RwLock<Book>>,
    params: &Value,
    f: F,
) -> Result<Value, RpcError>
where
    R: serde::Serialize,
    Ftr: serde::Serialize,
    F: FnOnce(&Book, RegisterFilter) -> Result<(Vec<R>, Ftr, Option<SnapshotDetail>), BookError>,
{
    let filter = parse_filter(params)?;
    let book = book_lock.read().expect("book lock poisoned");
    let (rows, footer, snapshot) = f(&book, filter).map_err(RpcError::from_book)?;
    to_json(json!({ "rows": rows, "footer": footer, "snapshot": snapshot }))
}

fn parse_opt_i64(params: &Value, key: &str) -> Result<Option<i64>, RpcError> {
    match params.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v
            .as_i64()
            .map(Some)
            .ok_or_else(|| RpcError::bad_request("invalid_constraint", format!("{key} must be an integer"))),
    }
}

fn opt_i64(params: &Value, key: &str) -> Option<i64> {
    params.get(key).and_then(Value::as_i64)
}

fn req_i64(params: &Value, key: &str) -> Result<i64, RpcError> {
    opt_i64(params, key)
        .ok_or_else(|| RpcError::bad_request("invalid_params", format!("missing {key}")))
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

fn parse_scale_param(params: &Value, key: &str, default_if_absent: Option<u32>) -> Result<u32, RpcError> {
    match params.get(key) {
        None | Some(Value::Null) => default_if_absent
            .ok_or_else(|| RpcError::bad_request("invalid_params", format!("missing {key}"))),
        Some(v) => {
            let raw = v.as_i64().ok_or_else(|| {
                RpcError::bad_request("invalid_constraint", format!("{key} must be an integer"))
            })?;
            let scale = u32::try_from(raw).map_err(|_| {
                RpcError::bad_request("invalid_constraint", format!("{key} must be between 0 and {MAX_CURRENCY_SCALE}"))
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
    opt_str(params, key).ok_or_else(|| RpcError::bad_request("invalid_params", format!("missing {key}")))
}

/// Dispatches an authenticated RPC method against the hosted [`Book`] handle, returning the
/// JSON response payload plus an optional server-issued opaque `undo_token`.
pub fn dispatch_rpc(
    book_lock: &Arc<RwLock<Book>>,
    undo_ledger: &UndoLedger,
    method: &str,
    params: Value,
) -> Result<(Value, Option<Uuid>), RpcError> {
    let params = ZeroizeParamsGuard(params);
    let mut undo_token = None;
    let value = dispatch_rpc_inner(book_lock, undo_ledger, method, &params, &mut undo_token)?;
    Ok((value, undo_token))
}

fn dispatch_rpc_inner(
    book_lock: &Arc<RwLock<Book>>,
    undo_ledger: &UndoLedger,
    method: &str,
    params: &Value,
    undo_token_out: &mut Option<Uuid>,
) -> Result<Value, RpcError> {
    match method {
        // ---- Read-only queries (shared read lock) ----
        "get_about_info" => to_json(about_info()),
        "book_status" => with_read(book_lock, |book| book.settings()),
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
            // Strictly accept ONLY a server-issued opaque `undo_token`; never trust a client-forged `SessionEdit`.
            let req: UndoEditParams = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let outcome = undo_ledger.undo_token(req.undo_token, &mut book)?;
            to_json(outcome)
        }
        "undo_edit_full" => {
            let req: UndoEditParams = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let outcome = undo_ledger.undo_token(req.undo_token, &mut book)?;
            let (footer, snapshot) = match outcome {
                UndoOutcome::Undone(_) | UndoOutcome::VersionMismatch { .. } => {
                    let (footer, snapshot) = book
                        .footer_and_snapshot(RegisterFilter::default())
                        .map_err(RpcError::from_book)?;
                    (Some(footer), snapshot)
                }
                UndoOutcome::Empty => (None, None),
            };
            to_json(json!({
                "outcome": outcome,
                "footer": footer,
                "snapshot": snapshot,
            }))
        }
        "list_people" => with_read(book_lock, |book| book.list_people()),
        "list_accounts" => {
            let filter = parse_filter(params)?;
            let book = book_lock.read().expect("book lock poisoned");
            let rows = book
                .list_accounts(filter.clone())
                .map_err(RpcError::from_book)?;
            let footer = book.footer(filter).map_err(RpcError::from_book)?;
            to_json(json!({ "rows": rows, "footer": footer }))
        }
        "accounts_view" => read_filter_view(book_lock, params, Book::accounts_view_snapshot),
        "get_account" => {
            let account_id = req_i64(params, "account_id")?;
            let as_of_opt = opt_date(params, "as_of")?;
            with_read(book_lock, |book| {
                let as_of = match as_of_opt {
                    Some(d) => d,
                    None => book.today()?,
                };
                book.get_account_row(account_id, as_of)
            })
        }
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
            to_json(json!({
                "rows": rows,
                "footer": footer,
                "snapshot": snapshot,
                "today": today.to_string(),
            }))
        }
        "footer" => {
            let filter = parse_filter(params)?;
            with_read(book_lock, |book| book.footer(filter))
        }
        "parse_money_input" => {
            let raw = req_str(params, "input")?;
            let scale = parse_scale_param(params, "scale", Some(2))?;
            let minor = parse_host_money_input(raw, scale)
                .map_err(|e| RpcError::from_book(BookError::Money(e)))?;
            to_json(json!({ "minor": minor.to_string() }))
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
        "list_currencies" => with_read(book_lock, |book| book.list_currencies()),
        "list_quotes" => with_read(book_lock, |book| book.list_quotes()),
        "list_investments" => {
            let filter = parse_filter(params)?;
            with_read(book_lock, |book| book.list_investments(filter))
        }
        "investments_view" => read_filter_view(book_lock, params, Book::investments_view_snapshot),
        "list_account_subtypes" => {
            let kind = opt_str(params, "account_kind");
            with_read(book_lock, |book| book.list_account_subtypes(kind))
        }
        "list_retirement_and_education" => {
            let filter = parse_filter(params)?;
            with_read(book_lock, |book| book.list_retirement_and_education(filter))
        }
        "retirement_education_view" => {
            read_filter_view(book_lock, params, Book::retirement_and_education_view_snapshot)
        }
        "list_benefits_records" => {
            let person_id = opt_i64(params, "person_id");
            with_read(book_lock, |book| book.list_benefits_records(person_id))
        }
        "list_loans" => {
            let filter = parse_filter(params)?;
            with_read(book_lock, |book| book.list_loans(filter))
        }
        "loans_view" => read_filter_view(book_lock, params, Book::loans_view_snapshot),
        "list_properties" => {
            let person_id = opt_i64(params, "person_id");
            let include_closed = opt_bool(params, "include_closed").unwrap_or(false);
            let include_entities = opt_bool(params, "include_entities");
            with_read(book_lock, |book| {
                book.list_properties(person_id, include_closed, include_entities)
            })
        }
        "properties_view" => {
            let person_id = opt_i64(params, "person_id");
            let include_closed = opt_bool(params, "include_closed").unwrap_or(false);
            let include_entities = opt_bool(params, "include_entities");
            let book = book_lock.read().expect("book lock poisoned");
            let (rows, footer, snapshot) = book
                .properties_view_snapshot(person_id, include_closed, include_entities)
                .map_err(RpcError::from_book)?;
            to_json(json!({ "rows": rows, "footer": footer, "snapshot": snapshot }))
        }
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
        "net_worth_overview" => {
            let person_id = opt_i64(params, "person_id");
            let include_entities_opt = opt_bool(params, "include_entities");
            let book = book_lock.read().expect("book lock poisoned");
            let (live, snapshots, default_include_entities, account_labels, property_labels) = book
                .net_worth_overview_snapshot(person_id, include_entities_opt)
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
        "list_policies" => {
            let person_id = opt_i64(params, "person_id");
            let include_entities = opt_bool(params, "include_entities");
            with_read(book_lock, |book| book.list_policies(person_id, include_entities))
        }
        "list_vehicles" => {
            let person_id = opt_i64(params, "person_id");
            let include_entities = opt_bool(params, "include_entities");
            with_read(book_lock, |book| book.list_vehicles(person_id, include_entities))
        }
        "list_cards" => {
            let filter = parse_filter(params)?;
            with_read(book_lock, |book| book.list_cards(filter))
        }
        "cards_view" => read_filter_view(book_lock, params, Book::cards_view_snapshot),
        "list_cash_accounts" => {
            let filter = parse_filter(params)?;
            with_read(book_lock, |book| book.list_cash_accounts(filter))
        }
        "cash_accounts_view" => {
            read_filter_view(book_lock, params, Book::cash_accounts_view_snapshot)
        }
        "get_budget_view" => {
            let year = req_i32(params, "year")?;
            let month = req_u8(params, "month")?;
            with_read(book_lock, |book| book.budget_view(year, month))
        }
        "list_services" => with_read(book_lock, |book| book.list_services()),
        "contributions_overview" => {
            let tax_year = req_i32(params, "tax_year")?;
            with_read(book_lock, |book| book.contributions_overview(tax_year))
        }
        "list_tax_years" => with_read(book_lock, |book| book.list_tax_years()),
        "get_tax_year" => {
            let id = req_i64(params, "id")?;
            with_read(book_lock, |book| book.get_tax_year(id))
        }
        "list_pinned_links" => {
            let tax_year_id = opt_i64(params, "tax_year_id");
            with_read(book_lock, |book| book.list_pinned_links(tax_year_id))
        }
        "list_loyalty_programs" => with_read(book_lock, |book| book.list_loyalty_programs()),
        "get_loyalty_program" => {
            let id = req_i64(params, "id")?;
            with_read(book_lock, |book| book.get_loyalty_program(id))
        }
        "list_loyalty_activities" => {
            let program_id = opt_i64(params, "program_id");
            with_read(book_lock, |book| book.list_loyalty_activities(program_id))
        }
        "list_identity_documents" => {
            let person_id = opt_i64(params, "person_id");
            with_read(book_lock, |book| book.list_identity_documents(person_id))
        }
        "list_credit_scores" => {
            let person_id = opt_i64(params, "person_id");
            with_read(book_lock, |book| book.list_credit_scores(person_id))
        }
        "list_latest_credit_scores" => {
            let person_id = opt_i64(params, "person_id");
            with_read(book_lock, |book| book.list_latest_credit_scores(person_id))
        }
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
        "list_custom_column_defs" => {
            let reg = opt_str(params, "register");
            with_read(book_lock, |book| book.list_custom_column_defs(reg))
        }
        "list_custom_column_values" => {
            let reg = req_str(params, "register")?;
            let record_id = opt_i64(params, "record_id");
            with_read(book_lock, |book| book.list_custom_column_values(reg, record_id))
        }
        "list_attachments_meta" => {
            let record_table = opt_str(params, "record_table");
            let record_id = opt_i64(params, "record_id");
            with_read(book_lock, |book| {
                book.list_attachments_meta(record_table, record_id)
            })
        }
        "read_attachment_bytes" => {
            let attachment_id = req_i64(params, "attachment_id")?;
            let book = book_lock.read().expect("book lock poisoned");
            let payload = book
                .read_attachment_bytes(attachment_id)
                .map_err(RpcError::from_book)?;
            to_json(json!({
                "meta": payload.meta,
                "bytes_base64": caishen_core::encode_base64(&payload.bytes)
            }))
        }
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

        // ---- Concurrent balance save (shared read lock + BackupGate + server undo ledger) ----
        "save_balance" => {
            let cmd: SaveBalance = parse_params(params)?;
            let book = book_lock.read().expect("book lock poisoned");
            let (outcome, token) = save_balance_and_record_undo(&book, undo_ledger, cmd)
                .map_err(RpcError::from_book)?;
            *undo_token_out = token;
            to_json(outcome)
        }
        "save_balance_full" => {
            let cmd: SaveBalance = parse_params(params)?;
            let account_id = cmd.account_id;
            let book = book_lock.read().expect("book lock poisoned");
            let (outcome, token) = save_balance_and_record_undo(&book, undo_ledger, cmd)
                .map_err(RpcError::from_book)?;
            *undo_token_out = token;
            let (row, footer, snapshot) = book
                .account_row_footer_and_snapshot(account_id, RegisterFilter::default())
                .map_err(RpcError::from_book)?;
            to_json(json!({
                "outcome": outcome,
                "row": row,
                "footer": footer,
                "snapshot": snapshot,
            }))
        }

        // ---- Mutating register RPCs (write lock) ----
        "create_person" => write_parsed::<NewPerson, _, _>(book_lock, params, Book::create_person),
        "create_account" => {
            write_parsed::<NewAccount, _, _>(book_lock, params, Book::create_account)
        }
        "upsert_currency" => {
            let code = req_str(params, "code")?;
            let scale = parse_scale_param(params, "scale", None)?;
            with_write(book_lock, |book| book.upsert_currency(code, scale))
        }
        "add_quote" => write_parsed::<NewQuote, _, _>(book_lock, params, Book::add_quote),
        "delete_quote" => delete_by_id(book_lock, params, "id", Book::delete_quote),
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
            let req: ExpectedInflowDetail = parse_params(params)?;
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
        "add_account_subtype" => {
            let kind = req_str(params, "account_kind")?;
            let code = req_str(params, "code")?;
            let label = req_str(params, "label")?;
            with_write(book_lock, |book| book.add_account_subtype(kind, code, label))
        }
        "set_retirement_education_detail" => write_parsed::<RetirementEducationDetailInput, _, _>(
            book_lock,
            params,
            Book::set_retirement_education_detail,
        ),
        "set_account_beneficiaries" => {
            let account_id = req_i64(params, "account_id")?;
            let list: Vec<BeneficiaryInput> = parse_sub_field(params, "beneficiaries")?;
            with_write(book_lock, |book| {
                book.set_account_beneficiaries(account_id, list)
            })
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
            delete_by_id(book_lock, params, "id", Book::delete_benefits_record)
        }
        "set_loan_detail" => {
            write_parsed::<LoanDetailInput, _, _>(book_lock, params, Book::set_loan_detail)
        }
        "create_property" => {
            write_parsed::<NewProperty, _, _>(book_lock, params, Book::create_property)
        }
        "update_property" => {
            write_parsed::<UpdateProperty, _, _>(book_lock, params, Book::update_property)
        }
        "save_property_value" => {
            write_parsed::<PropertyValueEdit, _, _>(book_lock, params, Book::save_property_value)
        }
        "save_property_value_full" => {
            let req: PropertyValueEdit = parse_params(params)?;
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
        "snapshot_now" => with_write(book_lock, |book| book.snapshot_now()),
        "delete_snapshot" => delete_by_id(book_lock, params, "id", Book::delete_snapshot),
        "revise_snapshot" => {
            let as_of: Date = parse_sub_field(params, "as_of")?;
            with_write(book_lock, |book| book.revise_snapshot(as_of))
        }
        "set_include_entities" => {
            let include = opt_bool(params, "include")
                .ok_or_else(|| RpcError::bad_request("invalid_params", "missing include"))?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.set_include_entities(include)
                .map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "create_policy" => write_parsed::<NewPolicy, _, _>(book_lock, params, Book::create_policy),
        "update_policy" => {
            write_parsed::<UpdatePolicy, _, _>(book_lock, params, Book::update_policy)
        }
        "delete_policy" => delete_by_id(book_lock, params, "id", Book::delete_policy),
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
            let req: PolicyCashValueEdit = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let today = book.today().map_err(RpcError::from_book)?;
            let row = book
                .save_policy_cash_value(req)
                .map_err(RpcError::from_book)?;
            let snapshot = book.snapshot_on(today).map_err(RpcError::from_book)?;
            to_json(json!({
                "row": row,
                "snapshot": snapshot,
            }))
        }
        "create_vehicle" => {
            write_parsed::<NewVehicle, _, _>(book_lock, params, Book::create_vehicle)
        }
        "update_vehicle" => {
            write_parsed::<UpdateVehicle, _, _>(book_lock, params, Book::update_vehicle)
        }
        "delete_vehicle" => delete_by_id(book_lock, params, "id", Book::delete_vehicle),
        "add_vehicle_odometer" => write_parsed::<VehicleOdometerInput, _, _>(
            book_lock,
            params,
            Book::add_vehicle_odometer,
        ),
        "save_vehicle_value" => {
            write_parsed::<VehicleValueEdit, _, _>(book_lock, params, Book::save_vehicle_value)
        }
        "save_vehicle_value_full" => {
            let req: VehicleValueEdit = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let today = book.today().map_err(RpcError::from_book)?;
            let row = book
                .save_vehicle_value(req)
                .map_err(RpcError::from_book)?;
            let snapshot = book.snapshot_on(today).map_err(RpcError::from_book)?;
            to_json(json!({
                "row": row,
                "snapshot": snapshot,
            }))
        }
        "set_vehicle_warranties" => {
            let vehicle_id = req_i64(params, "vehicle_id")?;
            let w: Vec<VehicleWarrantyInput> = parse_sub_field(params, "warranties")?;
            with_write(book_lock, |book| book.set_vehicle_warranties(vehicle_id, w))
        }
        "set_card_extras" => {
            write_parsed::<CardExtrasInput, _, _>(book_lock, params, Book::set_card_extras)
        }
        "set_card_prior_products" => {
            let account_id = req_i64(params, "account_id")?;
            let list: Vec<CardPriorProductInput> = parse_sub_field(params, "prior_products")?;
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
        "set_cash_account_extras" => {
            write_parsed::<CashExtrasInput, _, _>(book_lock, params, Book::set_cash_account_extras)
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
        "delete_budget_line" => delete_by_id(book_lock, params, "id", Book::delete_budget_line),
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
        "delete_employment" => delete_by_id(book_lock, params, "id", Book::delete_employment),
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
        "delete_income_line" => delete_by_id(book_lock, params, "id", Book::delete_income_line),
        "create_service" => {
            write_parsed::<NewService, _, _>(book_lock, params, Book::create_service)
        }
        "update_service" => {
            write_parsed::<UpdateService, _, _>(book_lock, params, Book::update_service)
        }
        "delete_service" => delete_by_id(book_lock, params, "id", Book::delete_service),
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
            delete_by_id(book_lock, params, "id", Book::delete_contribution_limit)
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
            delete_by_id(book_lock, params, "id", Book::delete_contribution_entry)
        }
        "create_tax_year" => {
            write_parsed::<NewTaxYear, _, _>(book_lock, params, Book::create_tax_year)
        }
        "delete_tax_year" => delete_by_id(book_lock, params, "id", Book::delete_tax_year),
        "add_tax_installment" => {
            write_parsed::<NewTaxInstallment, _, _>(book_lock, params, Book::add_tax_installment)
        }
        "update_tax_installment" => write_parsed::<UpdateTaxInstallment, _, _>(
            book_lock,
            params,
            Book::update_tax_installment,
        ),
        "delete_tax_installment" => {
            delete_by_id(book_lock, params, "id", Book::delete_tax_installment)
        }
        "add_tax_payment" => {
            write_parsed::<NewTaxPayment, _, _>(book_lock, params, Book::add_tax_payment)
        }
        "update_tax_payment" => {
            write_parsed::<UpdateTaxPayment, _, _>(book_lock, params, Book::update_tax_payment)
        }
        "delete_tax_payment" => delete_by_id(book_lock, params, "id", Book::delete_tax_payment),
        "create_pinned_link" => {
            write_parsed::<NewPinnedLink, _, _>(book_lock, params, Book::create_pinned_link)
        }
        "update_pinned_link" => {
            write_parsed::<UpdatePinnedLink, _, _>(book_lock, params, Book::update_pinned_link)
        }
        "delete_pinned_link" => delete_by_id(book_lock, params, "id", Book::delete_pinned_link),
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
            delete_by_id(book_lock, params, "id", Book::delete_loyalty_program)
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
        "create_identity_document" => write_parsed::<NewIdentityDocument, _, _>(
            book_lock,
            params,
            Book::create_identity_document,
        ),
        "update_identity_document" => write_parsed::<UpdateIdentityDocument, _, _>(
            book_lock,
            params,
            Book::update_identity_document,
        ),
        "delete_identity_document" => {
            delete_by_id(book_lock, params, "id", Book::delete_identity_document)
        }
        "add_credit_score" => {
            write_parsed::<NewCreditScore, _, _>(book_lock, params, Book::add_credit_score)
        }
        "update_credit_score" => {
            write_parsed::<UpdateCreditScore, _, _>(book_lock, params, Book::update_credit_score)
        }
        "delete_credit_score" => delete_by_id(book_lock, params, "id", Book::delete_credit_score),
        "update_agenda_settings" => write_parsed::<UpdateAgendaSettings, _, _>(
            book_lock,
            params,
            Book::update_agenda_settings,
        ),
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
            delete_by_id(book_lock, params, "id", Book::delete_custom_column_def)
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
                *undo_token_out =
                    Some(undo_ledger.record_session_edit(session, record_id, prev_version));
            }
            to_json(saved)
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
        "delete_attachment" => {
            delete_by_id(book_lock, params, "attachment_id", Book::delete_attachment)
        }
        "update_account_notes" => {
            let account_id = req_i64(params, "account_id")?;
            let notes = opt_str(params, "notes");
            let mut book = book_lock.write().expect("book lock poisoned");
            let session = Session::new();
            book.update_account_notes(account_id, notes, Some(&session))
                .map_err(RpcError::from_book)?;
            if let Some(edit) = session.peek_last() {
                *undo_token_out = Some(undo_ledger.record(edit));
            }
            let today = book.today().map_err(RpcError::from_book)?;
            let row = book
                .get_account_row(account_id, today)
                .map_err(RpcError::from_book)?;
            to_json(row)
        }
        "move_secret_note_to_notes" => {
            let account_id = req_i64(params, "account_id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let session = Session::new();
            book.move_secret_note_to_notes(account_id, Some(&session))
                .map_err(RpcError::from_book)?;
            if let Some(edit) = session.peek_last() {
                *undo_token_out = Some(undo_ledger.record(edit));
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
                *undo_token_out = Some(undo_ledger.record(edit));
            }
            let today = book.today().map_err(RpcError::from_book)?;
            let row = book
                .get_account_row(account_id, today)
                .map_err(RpcError::from_book)?;
            to_json(row)
        }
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
            to_json(plan.redacted())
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
        // 3 decoded bytes == 4 base64 chars; exact boundary passes.
        assert!(ensure_base64_within_limit("QUJD", 3).is_ok());
        // 1 decoded byte == "QQ==" (4 chars with 2 padding bytes); exact boundary passes.
        assert!(ensure_base64_within_limit("QQ==", 1).is_ok());
        // 2 decoded bytes == "QUI=" exceeds max 1.
        let err = ensure_base64_within_limit("QUI=", 1).unwrap_err();
        assert_eq!(err.status, 400);
        assert_eq!(err.code, "attachment_too_large");

        // Bogus repeated '=' padding cannot bypass the size cap.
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

        for method in ["snapshot_on", "needs_review", "needs_review_view", "get_agenda"] {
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

        // Malformed non-integer amount_minor must fail 400 rather than clearing income to NULL.
        let err = dispatch_rpc(
            &book_lock,
            &ledger,
            "set_stated_annual_after_tax_income",
            json!({ "amount_minor": "not-an-int", "expected_version": 1 }),
        )
        .unwrap_err();
        assert_eq!(err.status, 400);
        assert_eq!(err.code, "invalid_constraint");

        // save_loyalty_balance rejects invalid as_of before acquiring write lock / mutating.
        let bad_loyalty = dispatch_rpc(
            &book_lock,
            &ledger,
            "save_loyalty_balance",
            json!({
                "program_id": 1,
                "expected_version": 1,
                "balance": 1000,
                "as_of": "not-a-date",
            }),
        )
        .unwrap_err();
        assert_eq!(bad_loyalty.status, 400);
        assert_eq!(bad_loyalty.code, "invalid_constraint");

        let mut payload = json!({
            "name": "Checking",
            "secret_note": "host-secret-value",
            "account_number": "1234567890",
            "nested": [{ "cvv": "321", "label": "ok" }]
        });
        zeroize_secret_json_fields(&mut payload);
        assert_eq!(payload["name"].as_str(), Some("Checking"));
        assert_eq!(payload["secret_note"].as_str(), Some(""));
        assert_eq!(payload["account_number"].as_str(), Some(""));
        assert_eq!(payload["nested"][0]["cvv"].as_str(), Some(""));
        assert_eq!(payload["nested"][0]["label"].as_str(), Some("ok"));
    }
}
