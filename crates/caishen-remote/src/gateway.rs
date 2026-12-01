use std::collections::HashMap;
use std::sync::Mutex;

use caishen_core::{
    about_info, is_card_kind, is_cash_kind, is_investment_kind, is_retirement_or_education_kind,
    AccountRow, AccountSubtypeRecord, AgendaView, BalanceEdit, BeneficiaryInput, BeneficiaryRecord,
    BenefitsRecord, BookError, Bucket, CardAuthorizedUserRecord, CardExtrasInput,
    CardPriorProductInput, CardPriorProductRecord, CardRewardRuleInput, CardRewardRuleRecord,
    CardRow, CashAccountRow, CashExtrasInput, CurrencyRecord, Date, ExpectedInflowDetail,
    ExpectedInflowStatus, Footer, InvestmentRow, LiveNetWorth, LoanDetailInput, LoanRow,
    MoneyError, NewAccount, NewBenefitsRecord, NewPerson, NewPolicy, NewProperty, NewQuote,
    NewVehicle, PassphraseReject, PersonRecord, PolicyBeneficiaryInput, PolicyBeneficiaryRecord,
    PolicyCashValueEdit, PolicyCoverageInput, PolicyCoverageRecord, PolicyRow, PropertyFooter,
    PropertyRow, PropertyValueEdit, QuoteEntry, ReceivableDetail, RegisterFilter,
    RetirementEducationDetailInput, RetirementEducationDetailRecord, RetirementEducationRow,
    SaveBalance, SaveOutcome, SearchHit, Session, SnapshotDetail, SnapshotOrigin, SortDirection,
    Staleness, UndoOutcome, UpdateBenefitsRecord, UpdatePolicy, UpdateProperty, UpdateVehicle,
    Uuid, VehicleOdometerInput, VehicleOdometerRecord, VehicleRow, VehicleValueEdit,
    VehicleWarrantyInput, VehicleWarrantyRecord, CARD_KINDS, CASH_KINDS, INVESTMENT_KINDS,
    RETIREMENT_EDUCATION_KINDS,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use zeroize::Zeroize;

pub use crate::notifications::{
    AgendaNotificationStore, AGENDA_NOTIFICATIONS_FILENAME, AGENDA_SUMMARY_ITEM_KEY,
    MAX_INDIVIDUAL_NOTIFICATIONS_PER_SYNC, MAX_NOTIFICATION_STATE_BYTES,
    MAX_PERSISTED_NOTIFIED_KEYS,
};
use crate::{Client, RemoteError};

/// Recursively zeroizes known secret string fields inside a JSON value in place so transient
/// IPC arguments and discarded hosted responses never leave plaintext credentials in freed heap
/// memory.
pub fn zeroize_secret_json_fields(val: &mut Value) {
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
                        | "portal_password"
                        | "password"
                        | "login_password"
                        | "secret"
                        | "dob"
                        | "tax_id"
                        | "bytes_base64"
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

/// RAII wrapper that guarantees [`zeroize_secret_json_fields`] runs on a JSON argument tree when
/// `gateway::dispatch` exits normally, via `?`, or on unwind.
pub(crate) struct ZeroizeJsonGuard(pub(crate) Value);

impl std::ops::Deref for ZeroizeJsonGuard {
    type Target = Value;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl Drop for ZeroizeJsonGuard {
    fn drop(&mut self) {
        zeroize_secret_json_fields(&mut self.0);
    }
}

/// Total tools in the consolidated `core` MCP catalog (23 domain-consolidated + 15 top-level).
pub const MCP_CONSOLIDATED_TOOL_COUNT: usize = 38;
/// Static MCP resources exposed by `caishen-mcp`.
pub const MCP_STATIC_RESOURCE_COUNT: usize = 12;
/// Dynamic MCP `resourceTemplates` exposed by `caishen-mcp`.
pub const MCP_RESOURCE_TEMPLATE_COUNT: usize = 12;
/// MCP prompts exposed by `caishen-mcp`.
pub const MCP_CONSOLIDATED_PROMPT_COUNT: usize = 12;
/// RFC 9728 OAuth 2.1 Protected Resource Metadata discovery path on `caishen host`.
pub const MCP_OAUTH_DISCOVERY_PATH: &str = "/.well-known/oauth-protected-resource";
/// Default safe MCP scopes enabled out of the box (read + write; no secret reveals or deletes).
pub const MCP_DEFAULT_SCOPES: &[&str] = &["ledger:read", "ledger:write"];
/// Opt-in MCP scopes requiring explicit user authorization.
pub const MCP_OPT_IN_SCOPES: &[&str] = &["ledger:secrets", "ledger:delete", "ledger:admin"];

/// Shared MCP capability metadata returned by `get_mcp_info` on desktop, mobile, and hosted shells.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct McpInfoDto {
    pub protocol_version: String,
    pub tool_count: usize,
    pub resource_count: usize,
    pub resource_template_count: usize,
    pub prompt_count: usize,
    pub remote_mcp_path: String,
    pub oauth_discovery_path: String,
    pub default_scopes: Vec<String>,
    pub opt_in_scopes: Vec<String>,
    pub stdio_command: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hosted_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remote_mcp_url: Option<String>,
}

/// Quotes one argument for a POSIX shell.
pub fn posix_shell_quote(arg: &str) -> String {
    format!("'{}'", arg.replace('\'', "'\\''"))
}

/// Builds the canonical [`McpInfoDto`] for local embedded or hosted remote sessions.
pub fn build_mcp_info(book_path: Option<&str>, hosted_url: Option<String>) -> McpInfoDto {
    let remote_mcp_url = hosted_url
        .as_deref()
        .map(|u| format!("{}{}", u.trim_end_matches('/'), caishen_core::MCP_REMOTE_PATH));
    let stdio_command = if let Some(path) = book_path {
        format!("caishen mcp --book {}", posix_shell_quote(path))
    } else if let Some(ref url) = hosted_url {
        format!("caishen mcp --url {}", posix_shell_quote(url))
    } else {
        "caishen mcp --book <path-to-book>".to_string()
    };
    McpInfoDto {
        protocol_version: caishen_core::MCP_PROTOCOL_VERSION.to_string(),
        tool_count: MCP_CONSOLIDATED_TOOL_COUNT,
        resource_count: MCP_STATIC_RESOURCE_COUNT,
        resource_template_count: MCP_RESOURCE_TEMPLATE_COUNT,
        prompt_count: MCP_CONSOLIDATED_PROMPT_COUNT,
        remote_mcp_path: caishen_core::MCP_REMOTE_PATH.to_string(),
        oauth_discovery_path: MCP_OAUTH_DISCOVERY_PATH.to_string(),
        default_scopes: MCP_DEFAULT_SCOPES
            .iter()
            .map(|s| (*s).to_string())
            .collect(),
        opt_in_scopes: MCP_OPT_IN_SCOPES.iter().map(|s| (*s).to_string()).collect(),
        stdio_command,
        hosted_url,
        remote_mcp_url,
    }
}

/// Structured IPC error payload identical to the desktop & mobile frontend contract (`#144`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RemoteIpcError {
    pub code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
}

impl RemoteIpcError {
    pub fn new(code: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            details: None,
        }
    }

    pub fn with_details(code: impl Into<String>, details: Value) -> Self {
        Self {
            code: code.into(),
            details: Some(details),
        }
    }
}

pub fn map_book_error(err: BookError) -> RemoteIpcError {
    match err {
        BookError::Passphrase(PassphraseReject::Empty) => RemoteIpcError::new("empty"),
        BookError::Passphrase(PassphraseReject::TooShort) => RemoteIpcError::new("too_short"),
        BookError::Passphrase(PassphraseReject::Mismatch) => RemoteIpcError::new("mismatch"),
        BookError::LossNotAcknowledged => RemoteIpcError::new("loss_not_acknowledged"),
        BookError::WrongPassphrase => RemoteIpcError::new("wrong_passphrase"),
        BookError::Locked => RemoteIpcError::new("locked"),
        BookError::BookBusy => RemoteIpcError::new("book_busy"),
        BookError::Conflict => RemoteIpcError::new("conflict"),
        BookError::PersonInUse => RemoteIpcError::new("person_in_use"),
        BookError::SecretFieldNotFilterable => RemoteIpcError::new("secret_field_not_filterable"),
        BookError::InvalidConstraint(kind) => {
            RemoteIpcError::with_details("invalid_constraint", json!({ "kind": format!("{kind:?}") }))
        }
        BookError::Migration(detail) => {
            RemoteIpcError::with_details("migration", json!({ "detail": detail }))
        }
        BookError::Money(MoneyError::Overflow) => RemoteIpcError::new("money_overflow"),
        BookError::Money(MoneyError::BadRatio) => RemoteIpcError::new("bad_ratio"),
        BookError::ImportBlockedUnclassified => RemoteIpcError::new("import_blocked_unclassified"),
        BookError::ImportBlockedConflict => RemoteIpcError::new("import_blocked_conflict"),
        BookError::ImportAlreadyPopulated => RemoteIpcError::new("import_already_populated"),
        BookError::ImportParse(detail) => {
            RemoteIpcError::with_details("import_parse", json!({ "detail": detail }))
        }
        BookError::Other(detail) => {
            if detail == "secrets_export_confirmation_required" {
                RemoteIpcError::new("secrets_export_confirmation_required")
            } else if detail.contains("not found") {
                RemoteIpcError::with_details("not_found", json!({ "detail": detail }))
            } else {
                RemoteIpcError::with_details("internal", json!({ "detail": detail }))
            }
        }
    }
}

pub fn map_remote_error(err: RemoteError) -> RemoteIpcError {
    match err {
        RemoteError::InsecureScheme => RemoteIpcError::new("insecure_scheme"),
        RemoteError::RedirectRefused => RemoteIpcError::new("redirect_rejected"),
        RemoteError::UntrustedCertificate => RemoteIpcError::new("certificate_rejected"),
        RemoteError::Unauthorized => RemoteIpcError::new("unauthorized"),
        RemoteError::RateLimited { retry_after_secs } => match retry_after_secs {
            Some(secs) => {
                RemoteIpcError::with_details("rate_limited", json!({ "retry_after_secs": secs }))
            }
            None => RemoteIpcError::new("rate_limited"),
        },
        RemoteError::Disconnected => RemoteIpcError::new("disconnected"),
        RemoteError::SchemaMismatch {
            client_version,
            book_version,
            upgrade_side,
        } => RemoteIpcError::with_details(
            "schema_mismatch",
            json!({
                "client_version": client_version,
                "book_version": book_version,
                "upgrade_side": upgrade_side,
            }),
        ),
        RemoteError::Book(book_err) => map_book_error(book_err),
        RemoteError::Transport(detail) => {
            RemoteIpcError::with_details("internal", json!({ "detail": detail }))
        }
    }
}

/// Formats an agenda notification title and body for desktop and mobile OS notifications,
/// preferring UI-supplied localized `labels` (`item_title:<item_key>` / `item_body:<item_key>` or
/// kind + suffix labels) before falling back to neutral defaults.
pub fn format_agenda_notification_text(
    item: &caishen_core::AgendaItem,
    labels: Option<&HashMap<String, String>>,
) -> (String, String) {
    use caishen_core::AgendaKind;

    if let Some(map) = labels {
        let title_key = format!("item_title:{}", item.item_key);
        let body_key = format!("item_body:{}", item.item_key);
        if let (Some(t), Some(b)) = (map.get(&title_key), map.get(&body_key)) {
            return (t.clone(), b.clone());
        }
    }
    let default_label = match item.kind {
        AgendaKind::DocumentExpiration => "Document expiration",
        AgendaKind::PolicyRenewal => "Policy renewal",
        AgendaKind::WarrantyDate => "Warranty expiration",
        AgendaKind::WarrantyMileage => "Warranty mileage",
        AgendaKind::PromoRateEnd => "Promo rate ending",
        AgendaKind::SignupBonusDeadline => "Signup bonus deadline",
        AgendaKind::AnnualFeeDue => "Annual fee due",
        AgendaKind::TaxInstallmentDue => "Estimated tax due",
        AgendaKind::RateLockEnd => "Utility rate lock ending",
        AgendaKind::ManualPremiumDue => "Manual premium due",
        AgendaKind::ContributionRoom90 => "Contribution room at 90%",
        AgendaKind::ContributionRoom100 => "Contribution room at 100%",
    };
    let label = labels
        .and_then(|m| m.get(item.kind.as_str()).map(String::as_str))
        .unwrap_or(default_label);
    let due_prefix = labels
        .and_then(|m| m.get("due_prefix").map(String::as_str))
        .unwrap_or("Due");
    let miles_suffix = labels
        .and_then(|m| m.get("miles_remaining").map(String::as_str))
        .unwrap_or("mi remaining");
    let percent_suffix = labels
        .and_then(|m| m.get("percent_used").map(String::as_str))
        .unwrap_or("% used");

    let title = format!("{label}: {}", item.title);
    let mut parts = Vec::new();
    if let Some(sub) = item.subtitle.as_deref() {
        parts.push(sub.to_string());
    }
    if let Some(due) = item.due_on {
        parts.push(format!("{due_prefix} {due}"));
    }
    if let Some(miles) = item.remaining_miles {
        if item.kind == AgendaKind::WarrantyMileage {
            parts.push(format!("{miles} {miles_suffix}"));
        }
    }
    if let Some(bps) = item.percent_used_bps {
        parts.push(format!("{}{percent_suffix}", bps / 100));
    }
    let body = if parts.is_empty() {
        item.title.clone()
    } else {
        parts.join(" · ")
    };
    (title, body)
}

/// Formats a single coalesced OS summary notification when more than
/// [`MAX_INDIVIDUAL_NOTIFICATIONS_PER_SYNC`] un-notified agenda items enter at once.
pub fn format_coalesced_agenda_summary(
    items: &[&caishen_core::AgendaItem],
    labels: Option<&HashMap<String, String>>,
) -> (String, String) {
    let prefix = labels
        .and_then(|m| m.get("summary_title_prefix").map(String::as_str))
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("CaiShen reminders");
    let more = labels
        .and_then(|m| m.get("summary_more_suffix").map(String::as_str))
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("more");

    let count = items.len();
    let title = format!("{prefix} ({count})");
    let head: Vec<&str> = items
        .iter()
        .take(MAX_INDIVIDUAL_NOTIFICATIONS_PER_SYNC)
        .map(|item| item.title.as_str())
        .collect();
    let rest = count.saturating_sub(head.len());
    let body = if rest > 0 {
        format!("{} · +{rest} {more}", head.join(" · "))
    } else {
        head.join(" · ")
    };
    (title, body)
}

/// Summary returned by desktop and mobile agenda notification sync (`SPEC.md` section 18).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgendaNotificationSync {
    pub notifications_enabled: bool,
    pub evaluated_count: usize,
    pub dispatched_count: usize,
    pub dispatched_keys: Vec<String>,
}

/// Shared session-fenced, lock-free-send, persistently deduplicated agenda notification dispatcher
/// for desktop and mobile.
///
/// Deduplicates items across locks, restarts, and unrelated edits using salted SHA-256
/// fingerprints in `store`, releases `store` BEFORE calling `send_notification` or writing to
/// disk, coalesces bursts of more than [`MAX_INDIVIDUAL_NOTIFICATIONS_PER_SYNC`] items into one
/// summary OS notification, checks `is_same_session()` before and after each OS notification call,
/// and rolls back claimed fingerprints when delivery fails or a concurrent lock occurs.
pub fn dispatch_agenda_notifications<S, N>(
    view: &AgendaView,
    book_scope: &str,
    store: &Mutex<AgendaNotificationStore>,
    labels: Option<&HashMap<String, String>>,
    is_same_session: S,
    mut send_notification: N,
) -> AgendaNotificationSync
where
    S: Fn() -> bool,
    N: FnMut(&str, &str, &str) -> Result<(), String>,
{
    let evaluated_count = view.items.len();
    if !view.settings.notifications_enabled {
        return AgendaNotificationSync {
            notifications_enabled: false,
            evaluated_count,
            dispatched_count: 0,
            dispatched_keys: Vec::new(),
        };
    }

    if !is_same_session() {
        return AgendaNotificationSync {
            notifications_enabled: true,
            evaluated_count,
            dispatched_count: 0,
            dispatched_keys: Vec::new(),
        };
    }

    // Claim all un-notified fingerprints under the store mutex, then DROP it before any send.
    let pending = {
        let mut guard = store.lock().expect("agenda notification store lock poisoned");
        guard.claim_pending(book_scope, &view.items)
    };

    if pending.is_empty() {
        return AgendaNotificationSync {
            notifications_enabled: true,
            evaluated_count,
            dispatched_count: 0,
            dispatched_keys: Vec::new(),
        };
    }

    let mut confirmed_fps = Vec::with_capacity(pending.len());
    let mut rollback_fps = Vec::new();
    let mut dispatched_keys = Vec::with_capacity(pending.len());

    if pending.len() <= MAX_INDIVIDUAL_NOTIFICATIONS_PER_SYNC {
        let mut iter = pending.into_iter();
        while let Some((item, fp)) = iter.next() {
            if !is_same_session() {
                rollback_fps.push(fp);
                rollback_fps.extend(iter.map(|(_, rem_fp)| rem_fp));
                break;
            }
            let (title, body) = format_agenda_notification_text(item, labels);
            // ZERO locks held while calling OS notification backends.
            match send_notification(&item.item_key, &title, &body) {
                Ok(()) => {
                    if is_same_session() {
                        confirmed_fps.push(fp);
                        dispatched_keys.push(item.item_key.clone());
                    } else {
                        rollback_fps.push(fp);
                        rollback_fps.extend(iter.map(|(_, rem_fp)| rem_fp));
                        break;
                    }
                }
                Err(_) => {
                    rollback_fps.push(fp);
                }
            }
        }
    } else if !is_same_session() {
        rollback_fps.extend(pending.into_iter().map(|(_, fp)| fp));
    } else {
        let pending_items: Vec<&caishen_core::AgendaItem> =
            pending.iter().map(|(item, _)| *item).collect();
        let (title, body) = format_coalesced_agenda_summary(&pending_items, labels);
        // ZERO locks held while calling OS notification backends.
        match send_notification(AGENDA_SUMMARY_ITEM_KEY, &title, &body) {
            Ok(()) if is_same_session() => {
                for (item, fp) in pending {
                    confirmed_fps.push(fp);
                    dispatched_keys.push(item.item_key.clone());
                }
            }
            _ => {
                rollback_fps.extend(pending.into_iter().map(|(_, fp)| fp));
            }
        }
    }

    let persist_target = {
        let mut guard = store.lock().expect("agenda notification store lock poisoned");
        guard.finish_dispatch(confirmed_fps, rollback_fps)
    };

    if let Some((path, persist_lock)) = persist_target {
        // ZERO service state or store mutex held across disk I/O.
        AgendaNotificationStore::persist_latest(store, &path, &persist_lock);
    }

    AgendaNotificationSync {
        notifications_enabled: true,
        evaluated_count,
        dispatched_count: dispatched_keys.len(),
        dispatched_keys,
    }
}

/// Restricts a register filter's `kinds` list to either `defaults` (when unset) or the subset
/// matching `pred`, keeping desktop embedded and hosted register views in exact parity.
pub fn restrict_filter_kinds<F>(filter: &mut RegisterFilter, defaults: &[&str], pred: F)
where
    F: Fn(&str) -> bool,
{
    let effective: Vec<String> = match filter.kinds.take() {
        None => defaults.iter().map(|s| (*s).to_string()).collect(),
        Some(kinds) => kinds.into_iter().filter(|k| pred(k)).collect(),
    };
    filter.kinds = Some(effective);
}

pub fn to_ipc_value<T: Serialize>(value: T) -> Result<Value, RemoteIpcError> {
    serde_json::to_value(value).map_err(|e| {
        RemoteIpcError::with_details("internal", json!({ "detail": e.to_string() }))
    })
}

pub(crate) fn with_include_numbers<T: Serialize>(value: &T) -> Result<Value, RemoteIpcError> {
    let mut v = to_ipc_value(value)?;
    if let Value::Object(ref mut map) = v {
        map.insert("include_numbers".to_string(), Value::Bool(true));
    }
    Ok(v)
}

pub(crate) fn with_opt_number(mut obj: Value, key: &str, number: Option<&str>) -> Value {
    if let (Value::Object(ref mut map), Some(n)) = (&mut obj, number) {
        let trimmed = n.trim();
        if !trimmed.is_empty() {
            map.insert(key.to_string(), Value::String(trimmed.to_string()));
        }
    }
    obj
}

pub(crate) fn staleness_str(s: Staleness) -> &'static str {
    match s {
        Staleness::Unknown => "unknown",
        Staleness::Fresh => "fresh",
        Staleness::Aging => "aging",
        Staleness::Stale => "stale",
    }
}

pub(crate) fn opt_date_str(d: Option<Date>) -> Option<String> {
    d.map(|v| v.to_string())
}

pub(crate) fn opt_minor_str(v: Option<i64>) -> Option<String> {
    v.map(|n| n.to_string())
}

pub(crate) fn parse_opt_minor(v: &Value, key: &str) -> Result<Option<i64>, RemoteIpcError> {
    match v.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Number(n)) => n
            .as_i64()
            .map(Some)
            .ok_or_else(|| RemoteIpcError::new("invalid_money")),
        Some(Value::String(s)) => {
            let t = s.trim();
            if t.is_empty() {
                Ok(None)
            } else {
                t.parse::<i64>()
                    .map(Some)
                    .map_err(|_| RemoteIpcError::new("invalid_money"))
            }
        }
        _ => Err(RemoteIpcError::new("invalid_money")),
    }
}

pub(crate) fn parse_req_minor(v: &Value, key: &str) -> Result<i64, RemoteIpcError> {
    parse_opt_minor(v, key)?.ok_or_else(|| RemoteIpcError::new("invalid_money"))
}

pub(crate) fn parse_opt_date(v: &Value, key: &str) -> Result<Option<Date>, RemoteIpcError> {
    match v.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(raw)) => {
            let s = raw.trim();
            if s.is_empty() {
                Ok(None)
            } else {
                Date::parse_iso(s)
                    .map(Some)
                    .ok_or_else(|| RemoteIpcError::new("invalid_date"))
            }
        }
        Some(_) => Err(RemoteIpcError::new("invalid_date")),
    }
}

pub(crate) fn parse_req_date(v: &Value, key: &str) -> Result<Date, RemoteIpcError> {
    parse_opt_date(v, key)?.ok_or_else(|| RemoteIpcError::new("invalid_date"))
}

pub(crate) fn opt_str(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(Value::as_str).map(ToOwned::to_owned)
}

pub(crate) fn req_str(v: &Value, key: &str) -> Result<String, RemoteIpcError> {
    opt_str(v, key).ok_or_else(|| RemoteIpcError::new("invalid_constraint"))
}

pub(crate) fn opt_i64(v: &Value, key: &str) -> Option<i64> {
    v.get(key).and_then(Value::as_i64)
}

pub(crate) fn req_i64(v: &Value, key: &str) -> Result<i64, RemoteIpcError> {
    opt_i64(v, key).ok_or_else(|| RemoteIpcError::new("invalid_constraint"))
}

pub(crate) fn req_i32(v: &Value, key: &str) -> Result<i32, RemoteIpcError> {
    let raw = req_i64(v, key)?;
    i32::try_from(raw).map_err(|_| RemoteIpcError::new("invalid_constraint"))
}

pub(crate) fn opt_i32(v: &Value, key: &str) -> Result<Option<i32>, RemoteIpcError> {
    match v.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(val) => {
            let raw = val
                .as_i64()
                .ok_or_else(|| RemoteIpcError::new("invalid_constraint"))?;
            i32::try_from(raw)
                .map(Some)
                .map_err(|_| RemoteIpcError::new("invalid_constraint"))
        }
    }
}

pub(crate) fn req_u8(v: &Value, key: &str) -> Result<u8, RemoteIpcError> {
    let raw = req_i64(v, key)?;
    u8::try_from(raw).map_err(|_| RemoteIpcError::new("invalid_constraint"))
}

pub(crate) fn opt_bool(v: &Value, key: &str) -> Option<bool> {
    v.get(key).and_then(Value::as_bool)
}

pub(crate) fn opt_vec_i64(v: &Value, key: &str) -> Vec<i64> {
    v.get(key)
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(Value::as_i64).collect())
        .unwrap_or_default()
}

pub(crate) fn parse_opt_bucket(v: &Value, key: &str) -> Result<Option<Bucket>, RemoteIpcError> {
    match v.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(raw)) => {
            let s = raw.trim();
            if s.is_empty() {
                Ok(None)
            } else {
                Bucket::from_str_name(s)
                    .map(Some)
                    .ok_or_else(|| RemoteIpcError::new("invalid_constraint"))
            }
        }
        Some(_) => Err(RemoteIpcError::new("invalid_constraint")),
    }
}

pub(crate) fn parse_req_bucket(v: &Value, key: &str) -> Result<Bucket, RemoteIpcError> {
    parse_opt_bucket(v, key)?.ok_or_else(|| RemoteIpcError::new("invalid_constraint"))
}

pub(crate) fn parse_filter_dto(v: &Value) -> Result<RegisterFilter, RemoteIpcError> {
    if v.is_null() {
        return Ok(RegisterFilter::default());
    }
    let bucket = parse_opt_bucket(v, "bucket")?;
    let as_of = parse_opt_date(v, "as_of")?;
    let kinds = v.get("kinds").and_then(Value::as_array).map(|arr| {
        arr.iter()
            .filter_map(Value::as_str)
            .map(ToOwned::to_owned)
            .collect()
    });
    Ok(RegisterFilter {
        person_id: opt_i64(v, "person_id"),
        include_closed: opt_bool(v, "include_closed").unwrap_or(false),
        include_entities: opt_bool(v, "include_entities"),
        kinds,
        bucket,
        as_of,
        filter_field: opt_str(v, "filter_field"),
        filter_value: opt_str(v, "filter_value"),
        sort_by: opt_str(v, "sort_by"),
        sort_dir: if opt_bool(v, "sort_desc").unwrap_or(false) {
            SortDirection::Desc
        } else {
            SortDirection::Asc
        },
        ..Default::default()
    })
}

pub(crate) fn person_dto(p: PersonRecord) -> Value {
    json!({
        "id": p.id,
        "legal_name": p.legal_name,
        "preferred_name": p.preferred_name,
        "kind": p.kind,
        "color": p.color.unwrap_or_default(),
        "relationship": p.relationship,
        "archived": p.archived,
    })
}

pub(crate) fn account_row_dto(a: AccountRow) -> Value {
    let utilization = a.utilization();
    let mut owners = a.owners.into_iter();
    let mut owner_names = Vec::with_capacity(owners.len());
    let primary_owner_color = if let Some(first) = owners.next() {
        owner_names.push(first.preferred_name);
        first.color
    } else {
        None
    };
    owner_names.extend(owners.map(|o| o.preferred_name));
    json!({
        "id": a.id,
        "name": a.name,
        "kind": a.kind,
        "subtype": a.subtype,
        "currency": a.currency,
        "currency_scale": a.currency_scale,
        "bucket": a.bucket.as_str(),
        "business": a.business,
        "counts_toward_net_worth": a.counts_toward_net_worth,
        "opened_on": opt_date_str(a.opened_on),
        "closed_on": opt_date_str(a.closed_on),
        "last_checked": opt_date_str(a.last_checked),
        "balance_minor": opt_minor_str(a.balance_minor),
        "converted_balance_minor": opt_minor_str(a.converted_balance_minor),
        "staleness": staleness_str(a.staleness),
        "version": a.version,
        "last4": a.last4,
        "credit_limit_minor": opt_minor_str(a.credit_limit),
        "pending_amount_minor": opt_minor_str(a.pending_amount),
        "annual_fee_minor": opt_minor_str(a.annual_fee),
        "utilization": utilization,
        "due_day": a.due_day,
        "statement_close_day": a.statement_close_day,
        "login_id": a.login_id,
        "login_url": a.login_url,
        "login_username": a.login_username,
        "notes": a.notes,
        "has_secret_note": a.has_secret_note,
        "owner_ids": a.owner_ids,
        "owner_names": owner_names,
        "primary_owner_color": primary_owner_color,
        "is_joint": a.is_joint,
    })
}

pub(crate) fn footer_dto(f: Footer) -> Value {
    json!({
        "visible_total_minor": f.visible_total_minor.to_string(),
        "person_share_minor": opt_minor_str(f.person_share_minor),
        "household_total_minor": f.household_total_minor.to_string(),
        "visible_excluded_count": f.visible_excluded_count,
        "household_excluded_count": f.household_excluded_count,
        "credit_limit_total_minor": f.credit_limit_total_minor.to_string(),
        "pending_total_minor": f.pending_total_minor.to_string(),
        "annual_fee_total_minor": f.annual_fee_total_minor.to_string(),
        "open_card_balance_total_minor": f.open_card_balance_total_minor.to_string(),
    })
}

fn gap_dto(
    g: caishen_core::SnapshotGapRow,
    acc_labels: Option<&HashMap<i64, String>>,
    prop_labels: Option<&HashMap<i64, String>>,
) -> Value {
    let label = g
        .account_id
        .and_then(|id| acc_labels.and_then(|m| m.get(&id).map(String::as_str)))
        .or_else(|| {
            g.property_id
                .and_then(|id| prop_labels.and_then(|m| m.get(&id).map(String::as_str)))
        });
    match label {
        Some(lbl) => json!({
            "account_id": g.account_id,
            "property_id": g.property_id,
            "reason": g.reason,
            "label": lbl,
        }),
        None => json!({
            "account_id": g.account_id,
            "property_id": g.property_id,
            "reason": g.reason,
        }),
    }
}

pub(crate) fn snapshot_dto_with_labels(
    s: SnapshotDetail,
    acc_labels: Option<&HashMap<i64, String>>,
    prop_labels: Option<&HashMap<i64, String>>,
) -> Value {
    let origin = match s.origin {
        SnapshotOrigin::Computed => "computed",
        SnapshotOrigin::Imported => "imported",
    };
    let buckets: Vec<Value> = s
        .buckets
        .into_iter()
        .map(|(bucket, amount)| json!({ "bucket": bucket, "total_minor": amount.to_string() }))
        .collect();
    let gaps: Vec<Value> = s
        .gaps
        .into_iter()
        .map(|g| gap_dto(g, acc_labels, prop_labels))
        .collect();
    json!({
        "id": s.id,
        "as_of": s.as_of.to_string(),
        "origin": origin,
        "revised": s.revised,
        "include_entities": s.include_entities,
        "unallocated_minor": s.unallocated.to_string(),
        "buckets": buckets,
        "total_minor": s.total_minor.to_string(),
        "gaps": gaps,
    })
}

pub(crate) fn snapshot_dto(s: SnapshotDetail) -> Value {
    snapshot_dto_with_labels(s, None, None)
}

fn live_net_worth_dto_with_labels(
    l: LiveNetWorth,
    acc_labels: Option<&HashMap<i64, String>>,
    prop_labels: Option<&HashMap<i64, String>>,
) -> Value {
    let buckets: Vec<Value> = l
        .buckets
        .into_iter()
        .map(|(bucket, amount)| json!({ "bucket": bucket, "total_minor": amount.to_string() }))
        .collect();
    let gaps: Vec<Value> = l
        .gaps
        .into_iter()
        .map(|g| gap_dto(g, acc_labels, prop_labels))
        .collect();
    json!({
        "as_of": l.as_of.to_string(),
        "person_id": l.person_id,
        "include_entities": l.include_entities,
        "buckets": buckets,
        "total_minor": l.total_minor.to_string(),
        "gaps": gaps,
    })
}

fn quote_dto(q: QuoteEntry) -> Value {
    json!({
        "id": q.id,
        "base_code": q.base_code,
        "quote_currency": q.quote_currency,
        "numerator": q.numerator.to_string(),
        "denominator": q.denominator.to_string(),
        "as_of": q.as_of.to_string(),
    })
}

fn investment_row_dto(r: InvestmentRow) -> Value {
    let inflow_status = r.inflow_status.map(|s| match s {
        ExpectedInflowStatus::Open => "open",
        ExpectedInflowStatus::Received => "received",
    });
    json!({
        "account": account_row_dto(r.account),
        "counterparty_name": r.counterparty_name,
        "inflow_reason": r.inflow_reason,
        "inflow_tax_year": r.inflow_tax_year,
        "inflow_status": inflow_status,
        "inflow_received_on": opt_date_str(r.inflow_received_on),
        "missing_quote": r.missing_quote,
    })
}

fn beneficiary_dto(b: BeneficiaryRecord) -> Value {
    json!({
        "id": b.id,
        "account_id": b.account_id,
        "person_id": b.person_id,
        "person_name": b.person_name,
        "percent_bps": b.percent_bps,
    })
}

fn ret_ed_row_dto(r: RetirementEducationRow) -> Value {
    json!({
        "account": account_row_dto(r.account),
        "subtype_id": r.subtype_id,
        "subtype_label": r.subtype_label,
        "has_account_number": r.has_account_number,
        "custodian_person_id": r.custodian_person_id,
        "custodian_name": r.custodian_name,
        "accepts_employer_contributions": r.accepts_employer_contributions,
        "beneficiaries": r.beneficiaries.into_iter().map(beneficiary_dto).collect::<Vec<_>>(),
        "ytd_employee_contributions_minor": r.ytd_employee_contributions_minor.to_string(),
        "shared_owner_room_minor": opt_minor_str(r.shared_owner_room_minor),
    })
}

fn loan_row_dto(r: LoanRow) -> Value {
    json!({
        "account": account_row_dto(r.account),
        "interest_rate_bps": r.interest_rate_bps,
        "payment_amount_minor": opt_minor_str(r.payment_amount),
        "payment_cadence": r.payment_cadence,
        "next_due_on": opt_date_str(r.next_due_on),
        "original_amount_minor": opt_minor_str(r.original_amount),
        "payoff_payment_amount_minor": opt_minor_str(r.payoff_payment_amount),
        "payoff_cadence": r.payoff_cadence,
        "payoff_target_date": opt_date_str(r.payoff_target_date),
        "linked_property_id": r.linked_property_id,
        "linked_property_nickname": r.linked_property_nickname,
        "linked_vehicle_id": r.linked_vehicle_id,
    })
}

fn property_row_dto(p: PropertyRow) -> Value {
    let mut owners = p.owners.into_iter();
    let mut owner_names = Vec::with_capacity(owners.len());
    let primary_owner_color = if let Some(first) = owners.next() {
        owner_names.push(first.preferred_name);
        first.color
    } else {
        None
    };
    owner_names.extend(owners.map(|o| o.preferred_name));
    json!({
        "id": p.id,
        "nickname": p.nickname,
        "kind": p.kind,
        "street": p.street,
        "locality": p.locality,
        "region": p.region,
        "postal_code": p.postal_code,
        "country": p.country,
        "acquired_on": opt_date_str(p.acquired_on),
        "closed_on": opt_date_str(p.closed_on),
        "value_minor": opt_minor_str(p.value_minor),
        "value_as_of": opt_date_str(p.value_as_of),
        "value_basis": p.value_basis,
        "hoa_amount_minor": opt_minor_str(p.hoa_amount),
        "hoa_cadence": p.hoa_cadence,
        "property_tax_amount_minor": opt_minor_str(p.property_tax_amount),
        "property_tax_cadence": p.property_tax_cadence,
        "linked_loan_id": p.linked_loan_id,
        "linked_loan_name": p.linked_loan_name,
        "linked_loan_balance_minor": opt_minor_str(p.linked_loan_balance_minor),
        "linked_policy_id": p.linked_policy_id,
        "equity_minor": opt_minor_str(p.equity_minor),
        "bucket": p.bucket.as_str(),
        "counts_toward_net_worth": p.counts_toward_net_worth,
        "business": p.business,
        "notes": p.notes,
        "version": p.version,
        "owner_ids": p.owner_ids,
        "owner_names": owner_names,
        "primary_owner_color": primary_owner_color,
        "is_joint": p.is_joint,
    })
}

fn property_footer_dto(f: PropertyFooter) -> Value {
    json!({
        "visible_value_total_minor": f.visible_value_total_minor.to_string(),
        "visible_linked_loan_total_minor": f.visible_linked_loan_total_minor.to_string(),
        "visible_equity_total_minor": f.visible_equity_total_minor.to_string(),
        "household_value_total_minor": f.household_value_total_minor.to_string(),
        "visible_excluded_count": f.visible_excluded_count,
        "household_excluded_count": f.household_excluded_count,
    })
}

fn policy_coverage_dto(c: PolicyCoverageRecord) -> Value {
    json!({
        "id": c.id,
        "policy_id": c.policy_id,
        "name": c.name,
        "limit_amount_minor": opt_minor_str(c.limit_amount),
        "deductible_amount_minor": opt_minor_str(c.deductible_amount),
        "premium_allocation_minor": opt_minor_str(c.premium_allocation),
        "vehicle_id": c.vehicle_id,
        "vehicle_nickname": c.vehicle_nickname,
    })
}

fn policy_beneficiary_dto(b: PolicyBeneficiaryRecord) -> Value {
    json!({
        "id": b.id,
        "policy_id": b.policy_id,
        "person_id": b.person_id,
        "person_name": b.person_name,
        "percent_bps": b.percent_bps,
    })
}

fn policy_row_dto(p: PolicyRow) -> Value {
    let mut owners = p.owners.into_iter();
    let mut owner_names = Vec::with_capacity(owners.len());
    let primary_owner_color = if let Some(first) = owners.next() {
        owner_names.push(first.preferred_name);
        first.color
    } else {
        None
    };
    owner_names.extend(owners.map(|o| o.preferred_name));
    json!({
        "id": p.id,
        "policy_type": p.policy_type,
        "carrier_name": p.carrier_name,
        "has_policy_number": p.has_policy_number,
        "last4": p.last4,
        "term_start": opt_date_str(p.term_start),
        "term_end": opt_date_str(p.term_end),
        "renewal_date": opt_date_str(p.renewal_date),
        "premium_amount_minor": opt_minor_str(p.premium_amount),
        "premium_cadence": p.premium_cadence,
        "next_premium_on": opt_date_str(p.next_premium_on),
        "autopay": p.autopay,
        "pay_from_account_id": p.pay_from_account_id,
        "pay_from_account_name": p.pay_from_account_name,
        "agent_name": p.agent_name,
        "agent_email": p.agent_email,
        "agent_phone": p.agent_phone,
        "agent_company": p.agent_company,
        "login_id": p.login_id,
        "login_username": p.login_username,
        "login_url": p.login_url,
        "linked_property_id": p.linked_property_id,
        "linked_property_nickname": p.linked_property_nickname,
        "linked_vehicle_ids": p.linked_vehicle_ids,
        "death_benefit_minor": opt_minor_str(p.death_benefit),
        "cash_value_minor": opt_minor_str(p.cash_value_minor),
        "cash_value_as_of": opt_date_str(p.cash_value_as_of),
        "cash_value_bucket": p.cash_value_bucket.as_str(),
        "cash_value_counts_toward_net_worth": p.cash_value_counts_toward_net_worth,
        "no_autopay_warning": p.no_autopay_warning,
        "business": p.business,
        "notes": p.notes,
        "version": p.version,
        "owner_ids": p.owner_ids,
        "owner_names": owner_names,
        "primary_owner_color": primary_owner_color,
        "is_joint": p.is_joint,
        "coverages": p.coverages.into_iter().map(policy_coverage_dto).collect::<Vec<_>>(),
        "beneficiaries": p.beneficiaries.into_iter().map(policy_beneficiary_dto).collect::<Vec<_>>(),
    })
}

fn vehicle_warranty_dto(w: VehicleWarrantyRecord) -> Value {
    json!({
        "id": w.id,
        "vehicle_id": w.vehicle_id,
        "name": w.name,
        "end_date": opt_date_str(w.end_date),
        "mileage_cap": w.mileage_cap,
        "remaining_miles": w.remaining_miles,
        "notes": w.notes,
    })
}

fn vehicle_odometer_dto(o: VehicleOdometerRecord) -> Value {
    json!({
        "id": o.id,
        "vehicle_id": o.vehicle_id,
        "miles": o.miles,
        "as_of": o.as_of.to_string(),
        "recorded_at": o.recorded_at,
    })
}

fn vehicle_row_dto(v: VehicleRow) -> Value {
    json!({
        "id": v.id,
        "nickname": v.nickname,
        "year": v.year,
        "make": v.make,
        "model": v.model,
        "has_vin": v.has_vin,
        "vin_last": v.vin_last,
        "plate": v.plate,
        "plate_region": v.plate_region,
        "owner_person_id": v.owner_person_id,
        "owner_name": v.owner_name,
        "owner_color": v.owner_color,
        "current_odometer_miles": v.current_odometer_miles,
        "current_odometer_as_of": opt_date_str(v.current_odometer_as_of),
        "value_minor": opt_minor_str(v.value_minor),
        "value_as_of": opt_date_str(v.value_as_of),
        "bucket": v.bucket.as_str(),
        "counts_toward_net_worth": v.counts_toward_net_worth,
        "business": v.business,
        "notes": v.notes,
        "version": v.version,
        "linked_policy_ids": v.linked_policy_ids,
        "warranties": v.warranties.into_iter().map(vehicle_warranty_dto).collect::<Vec<_>>(),
    })
}

fn card_prior_dto(p: CardPriorProductRecord) -> Value {
    json!({
        "id": p.id,
        "account_id": p.account_id,
        "changed_on": p.changed_on.to_string(),
        "prior_name": p.prior_name,
    })
}

fn card_rule_dto(r: CardRewardRuleRecord) -> Value {
    json!({
        "id": r.id,
        "account_id": r.account_id,
        "category": r.category,
        "rate_bps": r.rate_bps,
        "cap_amount_minor": opt_minor_str(r.cap_amount),
        "ends_on": opt_date_str(r.ends_on),
    })
}

fn card_row_dto(c: CardRow) -> Value {
    json!({
        "account": account_row_dto(c.account),
        "has_full_number": c.has_full_number,
        "has_expiration": c.has_expiration,
        "has_cvv": c.has_cvv,
        "has_pin": c.has_pin,
        "network": c.network,
        "product": c.product,
        "annual_fee_due_on": opt_date_str(c.annual_fee_due_on),
        "promo_apr_ends_on": opt_date_str(c.promo_apr_ends_on),
        "payoff_payment_amount_minor": opt_minor_str(c.payoff_payment_amount),
        "payoff_cadence": c.payoff_cadence,
        "payoff_target_date": opt_date_str(c.payoff_target_date),
        "signup_bonus_status": c.signup_bonus_status,
        "signup_bonus_spend_required_minor": opt_minor_str(c.signup_bonus_spend_required),
        "signup_bonus_spend_so_far_minor": opt_minor_str(c.signup_bonus_spend_so_far),
        "signup_bonus_deadline": opt_date_str(c.signup_bonus_deadline),
        "signup_bonus_reward_text": c.signup_bonus_reward_text,
        "signup_bonus_urgent": c.signup_bonus_urgent,
        "signup_bonus_days_left": c.signup_bonus_days_left,
        "autopay_kind": c.autopay_kind,
        "autopay_day": c.autopay_day,
        "pay_from_account_id": c.pay_from_account_id,
        "pay_from_account_name": c.pay_from_account_name,
        "debit_draws_from_account_id": c.debit_draws_from_account_id,
        "debit_draws_from_account_name": c.debit_draws_from_account_name,
        "prior_products": c.prior_products.into_iter().map(card_prior_dto).collect::<Vec<_>>(),
        "authorized_users": c.authorized_users,
        "reward_rules": c.reward_rules.into_iter().map(card_rule_dto).collect::<Vec<_>>(),
        "loyalty_program_id": c.loyalty_program_id,
        "loyalty_program_name": c.loyalty_program_name,
        "loyalty_program_unit": c.loyalty_program_unit,
        "loyalty_points_balance": opt_minor_str(c.loyalty_points_balance),
        "loyalty_program_version": c.loyalty_program_version,
    })
}

fn cash_row_dto(c: CashAccountRow) -> Value {
    json!({
        "account": account_row_dto(c.account),
        "apy_bps": c.apy_bps,
        "has_account_number": c.has_account_number,
        "has_member_number": c.has_member_number,
        "routing_number": c.routing_number,
        "min_balance_waive_fee_minor": opt_minor_str(c.min_balance_waive_fee),
        "monthly_fee_minor": opt_minor_str(c.monthly_fee),
        "fee_waived_when": c.fee_waived_when,
        "direct_deposit_req": c.direct_deposit_req,
        "overdraft_limit_minor": opt_minor_str(c.overdraft_limit),
        "promo_text": c.promo_text,
        "promo_ends_on": opt_date_str(c.promo_ends_on),
        "atm_rebate": c.atm_rebate,
    })
}

/// Fetches the derived [`caishen_core::AgendaView`] from the remote host for client-side
/// OS notification mirroring (desktop and mobile shells).
pub fn fetch_agenda_view(
    client: &Client,
    as_of: Option<&str>,
) -> Result<caishen_core::AgendaView, RemoteIpcError> {
    client
        .rpc("get_agenda", json!({ "as_of": as_of }))
        .map_err(map_remote_error)
}

#[derive(Deserialize)]
struct AccountsViewRpc {
    rows: Vec<AccountRow>,
    footer: Footer,
    snapshot: Option<SnapshotDetail>,
    #[serde(default)]
    numbers: HashMap<i64, String>,
}

#[derive(Deserialize)]
struct NeedsReviewViewRpc {
    rows: Vec<AccountRow>,
    footer: Footer,
    snapshot: Option<SnapshotDetail>,
    today: String,
    #[serde(default)]
    numbers: HashMap<i64, String>,
}

#[derive(Deserialize)]
struct SaveBalanceFullRpc {
    outcome: SaveOutcome,
    row: AccountRow,
    footer: Footer,
    snapshot: Option<SnapshotDetail>,
    #[serde(default)]
    account_number: Option<String>,
}

#[derive(Deserialize)]
struct UndoEditFullRpc {
    outcome: UndoOutcome,
    footer: Option<Footer>,
    snapshot: Option<SnapshotDetail>,
    #[serde(default)]
    account_number: Option<String>,
}

#[derive(Deserialize)]
struct InvestmentsViewRpc {
    rows: Vec<InvestmentRow>,
    footer: Footer,
    snapshot: Option<SnapshotDetail>,
    #[serde(default)]
    numbers: HashMap<i64, String>,
}

#[derive(Deserialize)]
struct ExpectedInflowFullRpc {
    detail: ExpectedInflowDetail,
    footer: Footer,
    snapshot: Option<SnapshotDetail>,
}

#[derive(Deserialize)]
struct RetirementEducationViewRpc {
    rows: Vec<RetirementEducationRow>,
    footer: Footer,
    snapshot: Option<SnapshotDetail>,
    #[serde(default)]
    numbers: HashMap<i64, String>,
}

#[derive(Deserialize)]
struct LoansViewRpc {
    rows: Vec<LoanRow>,
    footer: Footer,
    snapshot: Option<SnapshotDetail>,
    #[serde(default)]
    numbers: HashMap<i64, String>,
}

#[derive(Deserialize)]
struct PropertiesViewRpc {
    rows: Vec<PropertyRow>,
    footer: PropertyFooter,
    snapshot: Option<SnapshotDetail>,
}

#[derive(Deserialize)]
struct SavePropertyValueFullRpc {
    row: PropertyRow,
    footer: PropertyFooter,
    snapshot: Option<SnapshotDetail>,
}

#[derive(Deserialize)]
struct NetWorthOverviewRpc {
    live: LiveNetWorth,
    snapshots: Vec<SnapshotDetail>,
    default_include_entities: bool,
    #[serde(default)]
    account_labels: HashMap<i64, String>,
    #[serde(default)]
    property_labels: HashMap<i64, String>,
}

#[derive(Deserialize)]
struct SavePolicyCashValueFullRpc {
    row: PolicyRow,
    snapshot: Option<SnapshotDetail>,
}

#[derive(Deserialize)]
struct SaveVehicleValueFullRpc {
    row: VehicleRow,
    snapshot: Option<SnapshotDetail>,
}

#[derive(Deserialize)]
struct CardsViewRpc {
    rows: Vec<CardRow>,
    footer: Footer,
    snapshot: Option<SnapshotDetail>,
    #[serde(default)]
    numbers: HashMap<i64, String>,
}

#[derive(Deserialize)]
struct CashAccountsViewRpc {
    rows: Vec<CashAccountRow>,
    footer: Footer,
    snapshot: Option<SnapshotDetail>,
    #[serde(default)]
    numbers: HashMap<i64, String>,
}

#[derive(Deserialize)]
struct PolicyRowRpc {
    #[serde(flatten)]
    row: PolicyRow,
    #[serde(default)]
    policy_number: Option<String>,
}

#[derive(Deserialize)]
struct CardRowRpc {
    #[serde(flatten)]
    row: CardRow,
    #[serde(default)]
    full_number: Option<String>,
}

#[derive(Deserialize)]
struct CashAccountRowRpc {
    #[serde(flatten)]
    row: CashAccountRow,
    #[serde(default)]
    account_number: Option<String>,
}

#[derive(Deserialize)]
struct RetEdDetailRpc {
    #[serde(flatten)]
    detail: RetirementEducationDetailRecord,
    #[serde(default)]
    account_number: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct AccountRowRpc {
    #[serde(flatten)]
    pub(crate) row: AccountRow,
    #[serde(default)]
    pub(crate) account_number: Option<String>,
}

/// Dispatches any UI IPC register/book command over an authenticated [`Client`], returning the
/// exact JSON DTO shape consumed by the shared CaiShen UI (`ui/src/ipc/types.ts`).
pub fn dispatch(
    client: &Client,
    _session: &Session,
    command: &str,
    args: Value,
) -> Result<Value, RemoteIpcError> {
    let args = ZeroizeJsonGuard(args);
    match command {
        "get_about_info" => to_ipc_value(about_info()),
        "get_mcp_info" => to_ipc_value(build_mcp_info(None, Some(client.url().to_string()))),
        "hosted_request_backup" => {
            client.request_backup().map_err(map_remote_error)?;
            Ok(json!({ "backup_completed": true }))
        }
        "list_people" => {
            let list: Vec<PersonRecord> =
                client.rpc("list_people", Value::Null).map_err(map_remote_error)?;
            Ok(Value::Array(list.into_iter().map(person_dto).collect()))
        }
        "create_person" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewPerson {
                legal_name: req_str(req, "legal_name")?,
                preferred_name: req_str(req, "preferred_name")?,
                kind: req_str(req, "kind")?,
                color: opt_str(req, "color"),
                relationship: opt_str(req, "relationship"),
            };
            let p: PersonRecord = client
                .rpc_typed("create_person", &input)
                .map_err(map_remote_error)?;
            Ok(person_dto(p))
        }
        "list_accounts" => {
            let filter = parse_filter_dto(args.get("filter").unwrap_or(&args))?;
            let params = with_include_numbers(&filter)?;
            let resp: AccountsViewRpc = client
                .rpc("accounts_view", params)
                .map_err(map_remote_error)?;
            let filterable_fields: Vec<String> = RegisterFilter::field_names("account")
                .iter()
                .map(|s| (*s).to_string())
                .collect();
            let numbers = resp.numbers;
            Ok(json!({
                "rows": resp.rows.into_iter().map(|r| {
                    let num = numbers.get(&r.id).map(String::as_str);
                    with_opt_number(account_row_dto(r), "account_number", num)
                }).collect::<Vec<_>>(),
                "footer": footer_dto(resp.footer),
                "snapshot": resp.snapshot.map(snapshot_dto),
                "filterable_fields": filterable_fields,
            }))
        }
        "create_account" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewAccount {
                name: req_str(req, "name")?,
                kind: req_str(req, "kind")?,
                subtype: opt_str(req, "subtype"),
                primary_owner_id: req_i64(req, "primary_owner_id")?,
                additional_owner_ids: opt_vec_i64(req, "additional_owner_ids"),
                currency: opt_str(req, "currency").unwrap_or_else(|| "USD".to_string()),
                bucket: parse_opt_bucket(req, "bucket")?,
                credit_limit: parse_opt_minor(req, "credit_limit_minor")?,
                annual_fee: parse_opt_minor(req, "annual_fee_minor")?,
                due_day: opt_i64(req, "due_day"),
                statement_close_day: opt_i64(req, "statement_close_day"),
                login_url: opt_str(req, "login_url"),
                login_username: opt_str(req, "login_username"),
                notes: opt_str(req, "notes"),
                secret_note: opt_str(req, "secret_note"),
                last4: opt_str(req, "last4"),
                business: opt_bool(req, "business"),
            };
            let acc: AccountRow = client
                .rpc_typed("create_account", &input)
                .map_err(map_remote_error)?;
            Ok(account_row_dto(acc))
        }
        "needs_review" => {
            let resp: NeedsReviewViewRpc = client
                .rpc("needs_review_view", json!({ "include_numbers": true }))
                .map_err(map_remote_error)?;
            let numbers = resp.numbers;
            Ok(json!({
                "rows": resp.rows.into_iter().map(|r| {
                    let num = numbers.get(&r.id).map(String::as_str);
                    with_opt_number(account_row_dto(r), "account_number", num)
                }).collect::<Vec<_>>(),
                "footer": footer_dto(resp.footer),
                "snapshot": resp.snapshot.map(snapshot_dto),
                "today": resp.today,
            }))
        }
        "get_nav_counts" => {
            let counts: caishen_core::NavCounts = client
                .rpc("nav_counts", Value::Null)
                .map_err(map_remote_error)?;
            to_ipc_value(counts)
        }
        "parse_money_input" => {
            let input = req_str(&args, "input")?;
            let code = opt_str(&args, "currency_code").unwrap_or_else(|| "USD".to_string());
            let scale = client.currency_scale(&code).map_err(map_remote_error)?;
            if scale > caishen_core::MAX_CURRENCY_SCALE {
                return Err(RemoteIpcError::new("invalid_constraint"));
            }
            let minor = crate::parse_user_money_input(&input, scale).map_err(|err| match err {
                MoneyError::Overflow => RemoteIpcError::new("money_overflow"),
                MoneyError::BadRatio => RemoteIpcError::new("invalid_money"),
            })?;
            Ok(Value::String(minor.to_string()))
        }
        "save_balance" => {
            let req = args.get("req").unwrap_or(&args);
            let account_id = req_i64(req, "account_id")?;
            let expected_version = req_i64(req, "expected_version")?;
            let key_str = req_str(req, "idempotency_key")?;
            let idempotency_key = Uuid::parse_str(&key_str)
                .map_err(|_| RemoteIpcError::new("invalid_constraint"))?;
            let edit_val = req
                .get("edit")
                .ok_or_else(|| RemoteIpcError::new("invalid_constraint"))?;
            let edit_kind = req_str(edit_val, "kind")?;
            let edit = match edit_kind.as_str() {
                "set" => {
                    let amount = parse_opt_minor(edit_val, "amount_minor")?;
                    let as_of = parse_req_date(edit_val, "as_of")?;
                    BalanceEdit::Set { amount, as_of }
                }
                "confirm_unchanged" => BalanceEdit::ConfirmUnchanged,
                _ => return Err(RemoteIpcError::new("invalid_constraint")),
            };

            let cmd = SaveBalance {
                account_id,
                expected_version,
                idempotency_key,
                edit,
            };
            // Composite 1-RTT RPC: saves balance, records server undo token header, and returns
            // the updated single row + footer + today's snapshot in one round-trip.
            let params = with_include_numbers(&cmd)?;
            let (resp, _): (SaveBalanceFullRpc, _) = client
                .rpc_typed_with_undo("save_balance_full", &params)
                .map_err(map_remote_error)?;

            let (outcome_str, current_version) = match resp.outcome {
                SaveOutcome::Applied(_) => ("applied", None),
                SaveOutcome::Confirmed => ("confirmed", None),
                SaveOutcome::Replay(_) => ("replay", None),
                SaveOutcome::Conflict { current_version } => ("conflict", Some(current_version)),
            };
            Ok(json!({
                "outcome": outcome_str,
                "current_version": current_version,
                "row": with_opt_number(
                    account_row_dto(resp.row),
                    "account_number",
                    resp.account_number.as_deref(),
                ),
                "footer": footer_dto(resp.footer),
                "snapshot": resp.snapshot.map(snapshot_dto),
            }))
        }
        "undo_last" => {
            let Some(undo_token) = client.peek_undo_token() else {
                return Ok(json!({
                    "status": "refused",
                    "reason": "empty",
                }));
            };
            let resp: UndoEditFullRpc = match client.rpc(
                "undo_edit_full",
                json!({ "undo_token": undo_token, "include_numbers": true }),
            ) {
                Ok(o) => o,
                Err(RemoteError::Transport(ref msg)) if msg.contains("invalid_undo_token") => {
                    client.remove_undo_token(undo_token);
                    return Ok(json!({ "status": "refused", "reason": "empty" }));
                }
                Err(err) => return Err(map_remote_error(err)),
            };
            client.remove_undo_token(undo_token);
            match resp.outcome {
                UndoOutcome::Undone(row) => Ok(json!({
                    "status": "undone",
                    "row": with_opt_number(
                        account_row_dto(row),
                        "account_number",
                        resp.account_number.as_deref(),
                    ),
                    "footer": resp.footer.map(footer_dto),
                    "snapshot": resp.snapshot.map(snapshot_dto),
                })),
                UndoOutcome::Empty => Ok(json!({ "status": "refused", "reason": "empty" })),
                UndoOutcome::VersionMismatch { current_row } => Ok(json!({
                    "status": "refused",
                    "reason": "version_mismatch",
                    "row": with_opt_number(
                        account_row_dto(current_row),
                        "account_number",
                        resp.account_number.as_deref(),
                    ),
                    "footer": resp.footer.map(footer_dto),
                    "snapshot": resp.snapshot.map(snapshot_dto),
                })),
            }
        }
        "search_book" => {
            let query = req_str(&args, "query")?;
            let hits: Vec<SearchHit> = client
                .rpc("search_book", json!({ "query": query }))
                .map_err(map_remote_error)?;
            to_ipc_value(hits)
        }
        "reveal_secret" => {
            let req = args.get("req").unwrap_or(&args);
            let res: Value = client
                .rpc(
                    "reveal_secret",
                    json!({
                        "entity": req_str(req, "entity")?,
                        "id": req_i64(req, "id")?,
                        "field": req_str(req, "field")?,
                    }),
                )
                .map_err(map_remote_error)?;
            Ok(res)
        }
        "list_currencies" => {
            let list: Vec<CurrencyRecord> = client
                .rpc("list_currencies", Value::Null)
                .map_err(map_remote_error)?;
            client.cache_currency_scales(&list);
            to_ipc_value(list)
        }
        "upsert_currency" => {
            let req = args.get("req").unwrap_or(&args);
            let cur: CurrencyRecord = client
                .rpc(
                    "upsert_currency",
                    json!({
                        "code": req_str(req, "code")?,
                        "scale": req_i64(req, "scale")?,
                    }),
                )
                .map_err(map_remote_error)?;
            to_ipc_value(cur)
        }
        "list_quotes" => {
            let list: Vec<QuoteEntry> =
                client.rpc("list_quotes", Value::Null).map_err(map_remote_error)?;
            Ok(Value::Array(list.into_iter().map(quote_dto).collect()))
        }
        "add_quote" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewQuote {
                base_code: req_str(req, "base_code")?,
                quote_currency: req_str(req, "quote_currency")?,
                numerator: parse_req_minor(req, "numerator")?,
                denominator: parse_req_minor(req, "denominator")?,
                as_of: parse_req_date(req, "as_of")?,
            };
            let q: QuoteEntry = client
                .rpc_typed("add_quote", &input)
                .map_err(map_remote_error)?;
            Ok(quote_dto(q))
        }
        "delete_quote" => {
            let id = opt_i64(&args, "quote_id")
                .or_else(|| opt_i64(&args, "id"))
                .ok_or_else(|| RemoteIpcError::new("invalid_constraint"))?;
            let _: Value = client
                .rpc("delete_quote", json!({ "id": id }))
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "list_investments" => {
            let mut filter = parse_filter_dto(args.get("filter").unwrap_or(&args))?;
            restrict_filter_kinds(&mut filter, INVESTMENT_KINDS, is_investment_kind);
            let params = with_include_numbers(&filter)?;
            let resp: InvestmentsViewRpc = client
                .rpc("investments_view", params)
                .map_err(map_remote_error)?;
            let numbers = resp.numbers;
            Ok(json!({
                "rows": resp.rows.into_iter().map(|r| {
                    let num = numbers.get(&r.account.id).map(String::as_str);
                    let mut dto = investment_row_dto(r);
                    if let (Some(n), Some(acc)) = (num, dto.get_mut("account")) {
                        *acc = with_opt_number(acc.take(), "account_number", Some(n));
                    }
                    dto
                }).collect::<Vec<_>>(),
                "footer": footer_dto(resp.footer),
                "snapshot": resp.snapshot.map(snapshot_dto),
            }))
        }
        "set_receivable_detail" => {
            let req = args.get("req").unwrap_or(&args);
            let d: ReceivableDetail = client
                .rpc(
                    "set_receivable_detail",
                    json!({
                        "account_id": req_i64(req, "account_id")?,
                        "counterparty_name": req_str(req, "counterparty_name")?,
                    }),
                )
                .map_err(map_remote_error)?;
            to_ipc_value(d)
        }
        "set_expected_inflow_detail" => {
            let req = args.get("req").unwrap_or(&args);
            let status = match req_str(req, "status")?.as_str() {
                "open" => ExpectedInflowStatus::Open,
                "received" => ExpectedInflowStatus::Received,
                _ => return Err(RemoteIpcError::new("invalid_constraint")),
            };
            let input = ExpectedInflowDetail {
                account_id: req_i64(req, "account_id")?,
                reason: opt_str(req, "reason"),
                tax_year: opt_i64(req, "tax_year"),
                status,
                received_on: parse_opt_date(req, "received_on")?,
            };
            let resp: ExpectedInflowFullRpc = client
                .rpc_typed("set_expected_inflow_detail_full", &input)
                .map_err(map_remote_error)?;
            let status_s = match resp.detail.status {
                ExpectedInflowStatus::Open => "open",
                ExpectedInflowStatus::Received => "received",
            };
            Ok(json!({
                "detail": {
                    "account_id": resp.detail.account_id,
                    "reason": resp.detail.reason,
                    "tax_year": resp.detail.tax_year,
                    "status": status_s,
                    "received_on": opt_date_str(resp.detail.received_on),
                },
                "footer": footer_dto(resp.footer),
                "snapshot": resp.snapshot.map(snapshot_dto),
            }))
        }
        "list_account_subtypes" => {
            let list: Vec<AccountSubtypeRecord> = client
                .rpc(
                    "list_account_subtypes",
                    json!({ "account_kind": opt_str(&args, "account_kind") }),
                )
                .map_err(map_remote_error)?;
            to_ipc_value(list)
        }
        "add_account_subtype" => {
            let req = args.get("req").unwrap_or(&args);
            let sub: AccountSubtypeRecord = client
                .rpc(
                    "add_account_subtype",
                    json!({
                        "account_kind": req_str(req, "account_kind")?,
                        "code": req_str(req, "code")?,
                        "label": req_str(req, "label")?,
                    }),
                )
                .map_err(map_remote_error)?;
            to_ipc_value(sub)
        }
        "list_retirement_and_education" => {
            let mut filter = parse_filter_dto(args.get("filter").unwrap_or(&args))?;
            restrict_filter_kinds(
                &mut filter,
                RETIREMENT_EDUCATION_KINDS,
                is_retirement_or_education_kind,
            );
            let params = with_include_numbers(&filter)?;
            let resp: RetirementEducationViewRpc = client
                .rpc("retirement_education_view", params)
                .map_err(map_remote_error)?;
            let numbers = resp.numbers;
            Ok(json!({
                "rows": resp.rows.into_iter().map(|r| {
                    let num = numbers.get(&r.account.id).map(String::as_str);
                    let mut dto = ret_ed_row_dto(r);
                    if let Some(n) = num {
                        dto = with_opt_number(dto, "account_number", Some(n));
                        if let Some(acc) = dto.get_mut("account") {
                            *acc = with_opt_number(acc.take(), "account_number", Some(n));
                        }
                    }
                    dto
                }).collect::<Vec<_>>(),
                "footer": footer_dto(resp.footer),
                "snapshot": resp.snapshot.map(snapshot_dto),
            }))
        }
        "set_retirement_education_detail" => {
            let req = args.get("req").unwrap_or(&args);
            let input = RetirementEducationDetailInput {
                account_id: req_i64(req, "account_id")?,
                account_number: opt_str(req, "account_number"),
                clear_account_number: opt_bool(req, "clear_account_number").unwrap_or(false),
                last4: opt_str(req, "last4"),
                custodian_person_id: opt_i64(req, "custodian_person_id"),
                accepts_employer_contributions: opt_bool(req, "accepts_employer_contributions")
                    .unwrap_or(false),
            };
            let params = with_include_numbers(&input)?;
            let res: RetEdDetailRpc = client
                .rpc("set_retirement_education_detail", params)
                .map_err(map_remote_error)?;
            Ok(with_opt_number(
                to_ipc_value(res.detail)?,
                "account_number",
                res.account_number.as_deref(),
            ))
        }
        "set_account_beneficiaries" => {
            let req = args.get("req").unwrap_or(&args);
            let account_id = req_i64(req, "account_id")?;
            let list: Vec<BeneficiaryInput> = match req.get("beneficiaries") {
                Some(v) => Vec::<BeneficiaryInput>::deserialize(v)
                    .map_err(|_| RemoteIpcError::new("invalid_constraint"))?,
                None => Vec::new(),
            };
            let res: Vec<BeneficiaryRecord> = client
                .rpc(
                    "set_account_beneficiaries",
                    json!({ "account_id": account_id, "beneficiaries": list }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Array(res.into_iter().map(beneficiary_dto).collect()))
        }
        "list_benefits_records" => {
            let res: Vec<BenefitsRecord> = client
                .rpc(
                    "list_benefits_records",
                    json!({ "person_id": opt_i64(&args, "person_id") }),
                )
                .map_err(map_remote_error)?;
            to_ipc_value(res)
        }
        "create_benefits_record" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewBenefitsRecord {
                person_id: req_i64(req, "person_id")?,
                program_name: req_str(req, "program_name")?,
                login_url: opt_str(req, "login_url"),
                login_username: opt_str(req, "login_username"),
                notes: opt_str(req, "notes"),
            };
            let res: BenefitsRecord = client
                .rpc_typed("create_benefits_record", &input)
                .map_err(map_remote_error)?;
            to_ipc_value(res)
        }
        "update_benefits_record" => {
            let req = args.get("req").unwrap_or(&args);
            let input = UpdateBenefitsRecord {
                id: req_i64(req, "id")?,
                expected_version: req_i64(req, "expected_version")?,
                person_id: req_i64(req, "person_id")?,
                program_name: req_str(req, "program_name")?,
                login_url: opt_str(req, "login_url"),
                login_username: opt_str(req, "login_username"),
                notes: opt_str(req, "notes"),
            };
            let res: BenefitsRecord = client
                .rpc_typed("update_benefits_record", &input)
                .map_err(map_remote_error)?;
            to_ipc_value(res)
        }
        "delete_benefits_record" => {
            let _: Value = client
                .rpc("delete_benefits_record", json!({ "id": req_i64(&args, "id")? }))
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "list_loans" => {
            let mut filter = parse_filter_dto(args.get("filter").unwrap_or(&args))?;
            filter.kinds = Some(vec!["loan".to_string()]);
            let params = with_include_numbers(&filter)?;
            let resp: LoansViewRpc = client
                .rpc("loans_view", params)
                .map_err(map_remote_error)?;
            let numbers = resp.numbers;
            Ok(json!({
                "rows": resp.rows.into_iter().map(|r| {
                    let num = numbers.get(&r.account.id).map(String::as_str);
                    let mut dto = loan_row_dto(r);
                    if let (Some(n), Some(acc)) = (num, dto.get_mut("account")) {
                        *acc = with_opt_number(acc.take(), "account_number", Some(n));
                    }
                    dto
                }).collect::<Vec<_>>(),
                "footer": footer_dto(resp.footer),
                "snapshot": resp.snapshot.map(snapshot_dto),
            }))
        }
        "set_loan_detail" => {
            let req = args.get("req").unwrap_or(&args);
            let input = LoanDetailInput {
                account_id: req_i64(req, "account_id")?,
                interest_rate_bps: opt_i64(req, "interest_rate_bps"),
                payment_amount: parse_opt_minor(req, "payment_amount_minor")?,
                payment_cadence: opt_str(req, "payment_cadence"),
                next_due_on: parse_opt_date(req, "next_due_on")?,
                original_amount: parse_opt_minor(req, "original_amount_minor")?,
                payoff_payment_amount: parse_opt_minor(req, "payoff_payment_amount_minor")?,
                payoff_cadence: opt_str(req, "payoff_cadence"),
                payoff_target_date: parse_opt_date(req, "payoff_target_date")?,
                linked_property_id: opt_i64(req, "linked_property_id"),
                linked_vehicle_id: opt_i64(req, "linked_vehicle_id"),
            };
            let res: LoanRow = client
                .rpc_typed("set_loan_detail", &input)
                .map_err(map_remote_error)?;
            Ok(loan_row_dto(res))
        }
        "list_properties" => {
            let f = args.get("filter").unwrap_or(&args);
            let rpc_params = json!({
                "person_id": opt_i64(f, "person_id"),
                "include_closed": opt_bool(f, "include_closed").unwrap_or(false),
                "include_entities": opt_bool(f, "include_entities"),
            });
            let resp: PropertiesViewRpc = client
                .rpc("properties_view", rpc_params)
                .map_err(map_remote_error)?;
            Ok(json!({
                "rows": resp.rows.into_iter().map(property_row_dto).collect::<Vec<_>>(),
                "footer": property_footer_dto(resp.footer),
                "snapshot": resp.snapshot.map(snapshot_dto),
            }))
        }
        "create_property" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewProperty {
                nickname: req_str(req, "nickname")?,
                kind: req_str(req, "kind")?,
                street: opt_str(req, "street"),
                locality: opt_str(req, "locality"),
                region: opt_str(req, "region"),
                postal_code: opt_str(req, "postal_code"),
                country: opt_str(req, "country"),
                primary_owner_id: req_i64(req, "primary_owner_id")?,
                additional_owner_ids: opt_vec_i64(req, "additional_owner_ids"),
                acquired_on: parse_opt_date(req, "acquired_on")?,
                closed_on: parse_opt_date(req, "closed_on")?,
                value_basis: opt_str(req, "value_basis"),
                hoa_amount: parse_opt_minor(req, "hoa_amount_minor")?,
                hoa_cadence: opt_str(req, "hoa_cadence"),
                property_tax_amount: parse_opt_minor(req, "property_tax_amount_minor")?,
                property_tax_cadence: opt_str(req, "property_tax_cadence"),
                linked_loan_id: opt_i64(req, "linked_loan_id"),
                linked_policy_id: opt_i64(req, "linked_policy_id"),
                bucket: parse_opt_bucket(req, "bucket")?,
                counts_toward_net_worth: opt_bool(req, "counts_toward_net_worth"),
                business: opt_bool(req, "business"),
                notes: opt_str(req, "notes"),
            };
            let res: PropertyRow = client
                .rpc_typed("create_property", &input)
                .map_err(map_remote_error)?;
            Ok(property_row_dto(res))
        }
        "update_property" => {
            let req = args.get("req").unwrap_or(&args);
            let input = UpdateProperty {
                id: req_i64(req, "id")?,
                expected_version: req_i64(req, "expected_version")?,
                nickname: req_str(req, "nickname")?,
                kind: req_str(req, "kind")?,
                street: opt_str(req, "street"),
                locality: opt_str(req, "locality"),
                region: opt_str(req, "region"),
                postal_code: opt_str(req, "postal_code"),
                country: opt_str(req, "country"),
                primary_owner_id: req_i64(req, "primary_owner_id")?,
                additional_owner_ids: opt_vec_i64(req, "additional_owner_ids"),
                acquired_on: parse_opt_date(req, "acquired_on")?,
                closed_on: parse_opt_date(req, "closed_on")?,
                value_basis: opt_str(req, "value_basis"),
                hoa_amount: parse_opt_minor(req, "hoa_amount_minor")?,
                hoa_cadence: opt_str(req, "hoa_cadence"),
                property_tax_amount: parse_opt_minor(req, "property_tax_amount_minor")?,
                property_tax_cadence: opt_str(req, "property_tax_cadence"),
                linked_loan_id: opt_i64(req, "linked_loan_id"),
                linked_policy_id: opt_i64(req, "linked_policy_id"),
                bucket: parse_req_bucket(req, "bucket")?,
                counts_toward_net_worth: opt_bool(req, "counts_toward_net_worth").unwrap_or(true),
                business: opt_bool(req, "business").unwrap_or(false),
                notes: opt_str(req, "notes"),
            };
            let res: PropertyRow = client
                .rpc_typed("update_property", &input)
                .map_err(map_remote_error)?;
            Ok(property_row_dto(res))
        }
        "save_property_value" => {
            let req = args.get("req").unwrap_or(&args);
            let input = PropertyValueEdit {
                property_id: req_i64(req, "property_id")?,
                expected_version: req_i64(req, "expected_version")?,
                amount: parse_opt_minor(req, "amount_minor")?,
                as_of: parse_req_date(req, "as_of")?,
            };
            let resp: SavePropertyValueFullRpc = client
                .rpc_typed("save_property_value_full", &input)
                .map_err(map_remote_error)?;
            Ok(json!({
                "row": property_row_dto(resp.row),
                "footer": property_footer_dto(resp.footer),
                "snapshot": resp.snapshot.map(snapshot_dto),
            }))
        }
        "net_worth_overview" => {
            let f = args.get("filter").unwrap_or(&Value::Null);
            let resp: NetWorthOverviewRpc = client
                .rpc(
                    "net_worth_overview",
                    json!({
                        "person_id": opt_i64(f, "person_id"),
                        "include_entities": opt_bool(f, "include_entities"),
                        "ignored_person_ids": f.get("ignored_person_ids"),
                    }),
                )
                .map_err(map_remote_error)?;
            let acc_labels = (!resp.account_labels.is_empty()).then_some(&resp.account_labels);
            let prop_labels = (!resp.property_labels.is_empty()).then_some(&resp.property_labels);
            Ok(json!({
                "live": live_net_worth_dto_with_labels(resp.live, acc_labels, prop_labels),
                "snapshots": resp
                    .snapshots
                    .into_iter()
                    .map(|s| snapshot_dto_with_labels(s, acc_labels, prop_labels))
                    .collect::<Vec<_>>(),
                "default_include_entities": resp.default_include_entities,
            }))
        }
        "snapshot_now" => {
            let s: SnapshotDetail = client
                .rpc("snapshot_now", Value::Null)
                .map_err(map_remote_error)?;
            Ok(snapshot_dto(s))
        }
        "delete_snapshot" => {
            let id = opt_i64(&args, "snapshot_id")
                .or_else(|| opt_i64(&args, "id"))
                .ok_or_else(|| RemoteIpcError::new("invalid_constraint"))?;
            let _: Value = client
                .rpc("delete_snapshot", json!({ "id": id }))
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "revise_snapshot" => {
            let as_of = parse_req_date(&args, "as_of")?;
            let s: SnapshotDetail = client
                .rpc("revise_snapshot", json!({ "as_of": as_of }))
                .map_err(map_remote_error)?;
            Ok(snapshot_dto(s))
        }
        "set_include_entities" => {
            let include = opt_bool(&args, "include")
                .ok_or_else(|| RemoteIpcError::new("invalid_constraint"))?;
            let _: Value = client
                .rpc("set_include_entities", json!({ "include": include }))
                .map_err(map_remote_error)?;
            client.update_cached_include_entities(include);
            Ok(Value::Bool(include))
        }
        "list_policies" => {
            let f = args.get("filter").unwrap_or(&Value::Null);
            let rows: Vec<PolicyRowRpc> = client
                .rpc(
                    "list_policies",
                    json!({
                        "person_id": opt_i64(f, "person_id"),
                        "include_entities": opt_bool(f, "include_entities"),
                        "include_numbers": true,
                    }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Array(
                rows.into_iter()
                    .map(|r| {
                        with_opt_number(
                            policy_row_dto(r.row),
                            "policy_number",
                            r.policy_number.as_deref(),
                        )
                    })
                    .collect(),
            ))
        }
        "create_policy" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewPolicy {
                policy_type: req_str(req, "policy_type")?,
                carrier_name: req_str(req, "carrier_name")?,
                policy_number: opt_str(req, "policy_number"),
                last4: opt_str(req, "last4"),
                primary_owner_id: req_i64(req, "primary_owner_id")?,
                additional_owner_ids: opt_vec_i64(req, "additional_owner_ids"),
                term_start: parse_opt_date(req, "term_start")?,
                term_end: parse_opt_date(req, "term_end")?,
                renewal_date: parse_opt_date(req, "renewal_date")?,
                premium_amount: parse_opt_minor(req, "premium_amount_minor")?,
                premium_cadence: opt_str(req, "premium_cadence"),
                next_premium_on: parse_opt_date(req, "next_premium_on")?,
                autopay: opt_bool(req, "autopay").unwrap_or(false),
                pay_from_account_id: opt_i64(req, "pay_from_account_id"),
                agent_name: opt_str(req, "agent_name"),
                agent_email: opt_str(req, "agent_email"),
                agent_phone: opt_str(req, "agent_phone"),
                agent_company: opt_str(req, "agent_company"),
                login_url: opt_str(req, "login_url"),
                login_username: opt_str(req, "login_username"),
                linked_property_id: opt_i64(req, "linked_property_id"),
                linked_vehicle_ids: opt_vec_i64(req, "linked_vehicle_ids"),
                death_benefit: parse_opt_minor(req, "death_benefit_minor")?,
                cash_value_bucket: parse_opt_bucket(req, "cash_value_bucket")?,
                cash_value_counts_toward_net_worth: opt_bool(
                    req,
                    "cash_value_counts_toward_net_worth",
                ),
                no_autopay_warning: opt_bool(req, "no_autopay_warning").unwrap_or(false),
                business: opt_bool(req, "business"),
                notes: opt_str(req, "notes"),
            };
            let params = with_include_numbers(&input)?;
            let resp: PolicyRowRpc = client
                .rpc("create_policy", params)
                .map_err(map_remote_error)?;
            Ok(with_opt_number(
                policy_row_dto(resp.row),
                "policy_number",
                resp.policy_number.as_deref(),
            ))
        }
        "update_policy" => {
            let req = args.get("req").unwrap_or(&args);
            let input = UpdatePolicy {
                id: req_i64(req, "id")?,
                expected_version: req_i64(req, "expected_version")?,
                policy_type: req_str(req, "policy_type")?,
                carrier_name: req_str(req, "carrier_name")?,
                policy_number: opt_str(req, "policy_number"),
                clear_policy_number: opt_bool(req, "clear_policy_number").unwrap_or(false),
                last4: opt_str(req, "last4"),
                primary_owner_id: req_i64(req, "primary_owner_id")?,
                additional_owner_ids: opt_vec_i64(req, "additional_owner_ids"),
                term_start: parse_opt_date(req, "term_start")?,
                term_end: parse_opt_date(req, "term_end")?,
                renewal_date: parse_opt_date(req, "renewal_date")?,
                premium_amount: parse_opt_minor(req, "premium_amount_minor")?,
                premium_cadence: opt_str(req, "premium_cadence"),
                next_premium_on: parse_opt_date(req, "next_premium_on")?,
                autopay: opt_bool(req, "autopay").unwrap_or(false),
                pay_from_account_id: opt_i64(req, "pay_from_account_id"),
                agent_name: opt_str(req, "agent_name"),
                agent_email: opt_str(req, "agent_email"),
                agent_phone: opt_str(req, "agent_phone"),
                agent_company: opt_str(req, "agent_company"),
                login_url: opt_str(req, "login_url"),
                login_username: opt_str(req, "login_username"),
                linked_property_id: opt_i64(req, "linked_property_id"),
                linked_vehicle_ids: opt_vec_i64(req, "linked_vehicle_ids"),
                death_benefit: parse_opt_minor(req, "death_benefit_minor")?,
                cash_value_bucket: parse_req_bucket(req, "cash_value_bucket")?,
                cash_value_counts_toward_net_worth: opt_bool(
                    req,
                    "cash_value_counts_toward_net_worth",
                )
                .unwrap_or(false),
                no_autopay_warning: opt_bool(req, "no_autopay_warning").unwrap_or(false),
                business: opt_bool(req, "business").unwrap_or(false),
                notes: opt_str(req, "notes"),
            };
            let params = with_include_numbers(&input)?;
            let resp: PolicyRowRpc = client
                .rpc("update_policy", params)
                .map_err(map_remote_error)?;
            Ok(with_opt_number(
                policy_row_dto(resp.row),
                "policy_number",
                resp.policy_number.as_deref(),
            ))
        }
        "delete_policy" => {
            let id = opt_i64(&args, "policy_id")
                .or_else(|| opt_i64(&args, "id"))
                .ok_or_else(|| RemoteIpcError::new("invalid_constraint"))?;
            let _: Value = client
                .rpc("delete_policy", json!({ "id": id }))
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "set_policy_coverages" => {
            let req = args.get("req").unwrap_or(&args);
            let policy_id = req_i64(req, "policy_id")?;
            let items = req
                .get("coverages")
                .and_then(Value::as_array)
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            let mut coverages = Vec::with_capacity(items.len());
            for item in items {
                coverages.push(PolicyCoverageInput {
                    name: req_str(item, "name")?,
                    limit_amount: parse_opt_minor(item, "limit_amount_minor")?,
                    deductible_amount: parse_opt_minor(item, "deductible_amount_minor")?,
                    premium_allocation: parse_opt_minor(item, "premium_allocation_minor")?,
                    vehicle_id: opt_i64(item, "vehicle_id"),
                });
            }
            let res: Vec<PolicyCoverageRecord> = client
                .rpc(
                    "set_policy_coverages",
                    json!({ "policy_id": policy_id, "coverages": coverages }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Array(res.into_iter().map(policy_coverage_dto).collect()))
        }
        "set_policy_beneficiaries" => {
            let req = args.get("req").unwrap_or(&args);
            let policy_id = req_i64(req, "policy_id")?;
            let bens: Vec<PolicyBeneficiaryInput> = match req.get("beneficiaries") {
                Some(v) => Vec::<PolicyBeneficiaryInput>::deserialize(v)
                    .map_err(|_| RemoteIpcError::new("invalid_constraint"))?,
                None => Vec::new(),
            };
            let res: Vec<PolicyBeneficiaryRecord> = client
                .rpc(
                    "set_policy_beneficiaries",
                    json!({ "policy_id": policy_id, "beneficiaries": bens }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Array(
                res.into_iter().map(policy_beneficiary_dto).collect(),
            ))
        }
        "save_policy_cash_value" => {
            let req = args.get("req").unwrap_or(&args);
            let input = PolicyCashValueEdit {
                policy_id: req_i64(req, "policy_id")?,
                expected_version: req_i64(req, "expected_version")?,
                amount: parse_opt_minor(req, "amount_minor")?,
                as_of: parse_req_date(req, "as_of")?,
            };
            let resp: SavePolicyCashValueFullRpc = client
                .rpc_typed("save_policy_cash_value_full", &input)
                .map_err(map_remote_error)?;
            Ok(json!({
                "row": policy_row_dto(resp.row),
                "snapshot": resp.snapshot.map(snapshot_dto),
            }))
        }
        "list_vehicles" => {
            let f = args.get("filter").unwrap_or(&Value::Null);
            let rows: Vec<VehicleRow> = client
                .rpc(
                    "list_vehicles",
                    json!({
                        "person_id": opt_i64(f, "person_id"),
                        "include_entities": opt_bool(f, "include_entities"),
                    }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Array(rows.into_iter().map(vehicle_row_dto).collect()))
        }
        "create_vehicle" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewVehicle {
                nickname: req_str(req, "nickname")?,
                year: opt_i64(req, "year"),
                make: opt_str(req, "make"),
                model: opt_str(req, "model"),
                vin: opt_str(req, "vin"),
                vin_last: opt_str(req, "vin_last"),
                plate: opt_str(req, "plate"),
                plate_region: opt_str(req, "plate_region"),
                owner_person_id: req_i64(req, "owner_person_id")?,
                bucket: parse_opt_bucket(req, "bucket")?,
                counts_toward_net_worth: opt_bool(req, "counts_toward_net_worth"),
                business: opt_bool(req, "business"),
                notes: opt_str(req, "notes"),
            };
            let row: VehicleRow = client
                .rpc_typed("create_vehicle", &input)
                .map_err(map_remote_error)?;
            Ok(vehicle_row_dto(row))
        }
        "update_vehicle" => {
            let req = args.get("req").unwrap_or(&args);
            let input = UpdateVehicle {
                id: req_i64(req, "id")?,
                expected_version: req_i64(req, "expected_version")?,
                nickname: req_str(req, "nickname")?,
                year: opt_i64(req, "year"),
                make: opt_str(req, "make"),
                model: opt_str(req, "model"),
                vin: opt_str(req, "vin"),
                clear_vin: opt_bool(req, "clear_vin").unwrap_or(false),
                vin_last: opt_str(req, "vin_last"),
                plate: opt_str(req, "plate"),
                plate_region: opt_str(req, "plate_region"),
                owner_person_id: req_i64(req, "owner_person_id")?,
                bucket: parse_req_bucket(req, "bucket")?,
                counts_toward_net_worth: opt_bool(req, "counts_toward_net_worth").unwrap_or(true),
                business: opt_bool(req, "business").unwrap_or(false),
                notes: opt_str(req, "notes"),
            };
            let row: VehicleRow = client
                .rpc_typed("update_vehicle", &input)
                .map_err(map_remote_error)?;
            Ok(vehicle_row_dto(row))
        }
        "delete_vehicle" => {
            let id = opt_i64(&args, "vehicle_id")
                .or_else(|| opt_i64(&args, "id"))
                .ok_or_else(|| RemoteIpcError::new("invalid_constraint"))?;
            let _: Value = client
                .rpc("delete_vehicle", json!({ "id": id }))
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "add_vehicle_odometer" => {
            let req = args.get("req").unwrap_or(&args);
            let input = VehicleOdometerInput {
                vehicle_id: req_i64(req, "vehicle_id")?,
                miles: req_i64(req, "miles")?,
                as_of: parse_req_date(req, "as_of")?,
            };
            let rec: VehicleOdometerRecord = client
                .rpc_typed("add_vehicle_odometer", &input)
                .map_err(map_remote_error)?;
            Ok(vehicle_odometer_dto(rec))
        }
        "save_vehicle_value" => {
            let req = args.get("req").unwrap_or(&args);
            let input = VehicleValueEdit {
                vehicle_id: req_i64(req, "vehicle_id")?,
                expected_version: req_i64(req, "expected_version")?,
                amount: parse_opt_minor(req, "amount_minor")?,
                as_of: parse_req_date(req, "as_of")?,
            };
            let resp: SaveVehicleValueFullRpc = client
                .rpc_typed("save_vehicle_value_full", &input)
                .map_err(map_remote_error)?;
            Ok(json!({
                "row": vehicle_row_dto(resp.row),
                "snapshot": resp.snapshot.map(snapshot_dto),
            }))
        }
        "set_vehicle_warranties" => {
            let req = args.get("req").unwrap_or(&args);
            let vehicle_id = req_i64(req, "vehicle_id")?;
            let raw_items = req
                .get("warranties")
                .and_then(Value::as_array)
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            let mut list = Vec::with_capacity(raw_items.len());
            for item in raw_items {
                list.push(VehicleWarrantyInput {
                    name: req_str(item, "name")?,
                    end_date: parse_opt_date(item, "end_date")?,
                    mileage_cap: opt_i64(item, "mileage_cap"),
                    notes: opt_str(item, "notes"),
                });
            }
            let res: Vec<VehicleWarrantyRecord> = client
                .rpc(
                    "set_vehicle_warranties",
                    json!({ "vehicle_id": vehicle_id, "warranties": list }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Array(
                res.into_iter().map(vehicle_warranty_dto).collect(),
            ))
        }
        "list_cards" => {
            let mut filter = parse_filter_dto(args.get("filter").unwrap_or(&args))?;
            restrict_filter_kinds(&mut filter, CARD_KINDS, is_card_kind);
            let params = with_include_numbers(&filter)?;
            let resp: CardsViewRpc = client
                .rpc("cards_view", params)
                .map_err(map_remote_error)?;
            let numbers = resp.numbers;
            Ok(json!({
                "rows": resp.rows.into_iter().map(|r| {
                    let num = numbers.get(&r.account.id).map(String::as_str);
                    let mut dto = card_row_dto(r);
                    if let Some(n) = num {
                        dto = with_opt_number(dto, "full_number", Some(n));
                        if let Some(acc) = dto.get_mut("account") {
                            *acc = with_opt_number(acc.take(), "account_number", Some(n));
                        }
                    }
                    dto
                }).collect::<Vec<_>>(),
                "footer": footer_dto(resp.footer),
                "snapshot": resp.snapshot.map(snapshot_dto),
            }))
        }
        "set_card_extras" => {
            let req = args.get("req").unwrap_or(&args);
            let input = CardExtrasInput {
                account_id: req_i64(req, "account_id")?,
                full_number: opt_str(req, "full_number"),
                clear_full_number: opt_bool(req, "clear_full_number").unwrap_or(false),
                expiration: opt_str(req, "expiration"),
                clear_expiration: opt_bool(req, "clear_expiration").unwrap_or(false),
                cvv: opt_str(req, "cvv"),
                clear_cvv: opt_bool(req, "clear_cvv").unwrap_or(false),
                pin: opt_str(req, "pin"),
                clear_pin: opt_bool(req, "clear_pin").unwrap_or(false),
                last4: opt_str(req, "last4"),
                network: opt_str(req, "network"),
                product: opt_str(req, "product"),
                annual_fee_due_on: parse_opt_date(req, "annual_fee_due_on")?,
                promo_apr_ends_on: parse_opt_date(req, "promo_apr_ends_on")?,
                payoff_payment_amount: parse_opt_minor(req, "payoff_payment_amount_minor")?,
                payoff_cadence: opt_str(req, "payoff_cadence"),
                payoff_target_date: parse_opt_date(req, "payoff_target_date")?,
                signup_bonus_status: opt_str(req, "signup_bonus_status")
                    .unwrap_or_else(|| "unknown".to_string()),
                signup_bonus_spend_required: parse_opt_minor(
                    req,
                    "signup_bonus_spend_required_minor",
                )?,
                signup_bonus_spend_so_far: parse_opt_minor(
                    req,
                    "signup_bonus_spend_so_far_minor",
                )?,
                signup_bonus_deadline: parse_opt_date(req, "signup_bonus_deadline")?,
                signup_bonus_reward_text: opt_str(req, "signup_bonus_reward_text"),
                autopay_kind: opt_str(req, "autopay_kind"),
                autopay_day: opt_i64(req, "autopay_day"),
                pay_from_account_id: opt_i64(req, "pay_from_account_id"),
                debit_draws_from_account_id: opt_i64(req, "debit_draws_from_account_id"),
            };
            let params = with_include_numbers(&input)?;
            let resp: CardRowRpc = client
                .rpc("set_card_extras", params)
                .map_err(map_remote_error)?;
            let mut dto = card_row_dto(resp.row);
            if let Some(n) = resp.full_number.as_deref() {
                dto = with_opt_number(dto, "full_number", Some(n));
                if let Some(acc) = dto.get_mut("account") {
                    *acc = with_opt_number(acc.take(), "account_number", Some(n));
                }
            }
            Ok(dto)
        }
        "set_card_prior_products" => {
            let req = args.get("req").unwrap_or(&args);
            let account_id = req_i64(req, "account_id")?;
            let raw_items = req
                .get("items")
                .and_then(Value::as_array)
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            let mut items = Vec::with_capacity(raw_items.len());
            for item in raw_items {
                items.push(CardPriorProductInput {
                    changed_on: parse_req_date(item, "changed_on")?,
                    prior_name: req_str(item, "prior_name")?,
                });
            }
            let res: Vec<CardPriorProductRecord> = client
                .rpc(
                    "set_card_prior_products",
                    json!({ "account_id": account_id, "prior_products": items }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Array(res.into_iter().map(card_prior_dto).collect()))
        }
        "set_card_authorized_users" => {
            let req = args.get("req").unwrap_or(&args);
            let account_id = req_i64(req, "account_id")?;
            let person_ids = opt_vec_i64(req, "person_ids");
            let res: Vec<CardAuthorizedUserRecord> = client
                .rpc(
                    "set_card_authorized_users",
                    json!({ "account_id": account_id, "person_ids": person_ids }),
                )
                .map_err(map_remote_error)?;
            to_ipc_value(res)
        }
        "set_card_reward_rules" => {
            let req = args.get("req").unwrap_or(&args);
            let account_id = req_i64(req, "account_id")?;
            let raw_items = req
                .get("rules")
                .and_then(Value::as_array)
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            let mut rules = Vec::with_capacity(raw_items.len());
            for item in raw_items {
                rules.push(CardRewardRuleInput {
                    category: req_str(item, "category")?,
                    rate_bps: req_i64(item, "rate_bps")?,
                    cap_amount: parse_opt_minor(item, "cap_amount_minor")?,
                    ends_on: parse_opt_date(item, "ends_on")?,
                });
            }
            let res: Vec<CardRewardRuleRecord> = client
                .rpc(
                    "set_card_reward_rules",
                    json!({ "account_id": account_id, "rules": rules }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Array(res.into_iter().map(card_rule_dto).collect()))
        }
        "list_cash_accounts" => {
            let mut filter = parse_filter_dto(args.get("filter").unwrap_or(&args))?;
            restrict_filter_kinds(&mut filter, CASH_KINDS, is_cash_kind);
            let params = with_include_numbers(&filter)?;
            let resp: CashAccountsViewRpc = client
                .rpc("cash_accounts_view", params)
                .map_err(map_remote_error)?;
            let numbers = resp.numbers;
            Ok(json!({
                "rows": resp.rows.into_iter().map(|r| {
                    let num = numbers.get(&r.account.id).map(String::as_str);
                    let mut dto = cash_row_dto(r);
                    if let Some(n) = num {
                        dto = with_opt_number(dto, "account_number", Some(n));
                        if let Some(acc) = dto.get_mut("account") {
                            *acc = with_opt_number(acc.take(), "account_number", Some(n));
                        }
                    }
                    dto
                }).collect::<Vec<_>>(),
                "footer": footer_dto(resp.footer),
                "snapshot": resp.snapshot.map(snapshot_dto),
            }))
        }
        "set_cash_account_extras" => {
            let req = args.get("req").unwrap_or(&args);
            let input = CashExtrasInput {
                account_id: req_i64(req, "account_id")?,
                apy_bps: opt_i64(req, "apy_bps"),
                account_number: opt_str(req, "account_number"),
                clear_account_number: opt_bool(req, "clear_account_number").unwrap_or(false),
                last4: opt_str(req, "last4"),
                routing_number: opt_str(req, "routing_number"),
                member_number: opt_str(req, "member_number"),
                clear_member_number: opt_bool(req, "clear_member_number").unwrap_or(false),
                min_balance_waive_fee: parse_opt_minor(req, "min_balance_waive_fee_minor")?,
                monthly_fee: parse_opt_minor(req, "monthly_fee_minor")?,
                fee_waived_when: opt_str(req, "fee_waived_when"),
                direct_deposit_req: opt_str(req, "direct_deposit_req"),
                overdraft_limit: parse_opt_minor(req, "overdraft_limit_minor")?,
                promo_text: opt_str(req, "promo_text"),
                promo_ends_on: parse_opt_date(req, "promo_ends_on")?,
                atm_rebate: opt_str(req, "atm_rebate"),
            };
            let params = with_include_numbers(&input)?;
            let resp: CashAccountRowRpc = client
                .rpc("set_cash_account_extras", params)
                .map_err(map_remote_error)?;
            let mut dto = cash_row_dto(resp.row);
            if let Some(n) = resp.account_number.as_deref() {
                dto = with_opt_number(dto, "account_number", Some(n));
                if let Some(acc) = dto.get_mut("account") {
                    *acc = with_opt_number(acc.take(), "account_number", Some(n));
                }
            }
            Ok(dto)
        }
        other => crate::gateway_ext::dispatch_ext(client, other, args),
    }
}
