use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;

use caishen_core::{
    decode_base64, encode_base64, format_minor_units, parse_user_money_input, AccountRow,
    BookSettingsSummary, Bucket, Date, MoneyError, RegisterFilter, Uuid,
};
use serde_json::{json, Map, Value};
use zeroize::Zeroizing;

use crate::backend::{McpBackend, McpBackendError, McpCallContext};
use crate::catalog::{action_required_scope, McpToolDef, ToolKind};
use crate::permissions::{McpPermissions, McpScope, ToolsetProfile};
use crate::protocol::{tool_ok, tool_ok_with_content};
use crate::resources::{fetch_today, is_text_mime, MAX_MCP_ATTACHMENT_RESOURCE_BYTES};

/// Maximum attachment decoded size accepted for local-path uploads (10 MiB, matching host RPC).
const MAX_LOCAL_ATTACHMENT_BYTES: usize = 10 * 1024 * 1024;
/// Maximum UTF-8 characters returned inline for text/CSV/JSON attachment reads.
const MAX_INLINE_TEXT_PREVIEW_CHARS: usize = 64 * 1024;

/// Result of dispatching one MCP tool call, ready to wrap into an MCP JSON-RPC `tools/call` result.
pub enum DispatchResult {
    Standard {
        value: Value,
        undo_token: Option<Uuid>,
    },
    CustomContent {
        content: Vec<Value>,
        structured: Value,
    },
    SwitchToolset {
        profile: ToolsetProfile,
        tool_count: usize,
    },
}

impl DispatchResult {
    pub fn into_tool_result(self) -> Value {
        match self {
            DispatchResult::Standard { value, undo_token } => tool_ok(value, undo_token),
            DispatchResult::CustomContent {
                content,
                structured,
            } => tool_ok_with_content(content, structured),
            DispatchResult::SwitchToolset {
                profile,
                tool_count,
            } => tool_ok(
                json!({
                    "toolset": profile.as_str(),
                    "tool_count": tool_count,
                    "list_changed_notified": true
                }),
                None,
            ),
        }
    }
}

/// Complete list of `caishen_core::Date` struct-typed JSON field names across schema v1..=v18.
pub fn is_struct_date_key(key: &str) -> bool {
    matches!(
        key,
        "as_of"
            | "paid_on"
            | "due_date"
            | "hired_on"
            | "ended_on"
            | "acquired_on"
            | "closed_on"
            | "opened_on"
            | "last_checked"
            | "recorded_on"
            | "contributed_on"
            | "activity_on"
            | "changed_on"
            | "issued_on"
            | "expires_on"
            | "term_start"
            | "term_end"
            | "renewal_date"
            | "next_premium_on"
            | "next_due_on"
            | "payoff_target_date"
            | "annual_fee_due_on"
            | "promo_apr_ends_on"
            | "signup_bonus_deadline"
            | "promo_ends_on"
            | "started_on"
            | "deadline_on"
            | "received_on"
            | "completed_on"
            | "estimated_completion_on"
            | "rate_lock_ends_on"
            | "prepaid_through"
            | "next_expiration_on"
            | "end_date"
            | "ends_on"
            | "dob"
            | "value_as_of"
            | "odometer_as_of"
            | "balance_as_of"
    )
}

fn uses_iso_string_as_of(method: &str) -> bool {
    matches!(
        method,
        "snapshot_on"
            | "needs_review"
            | "needs_review_view"
            | "get_agenda"
            | "get_account"
            | "save_loyalty_balance"
            | "household_briefing"
            | "live_net_worth_as_of"
            | "insert_imported_snapshot"
    )
}

pub fn normalize_dates_and_buckets(val: &mut Value, keep_top_as_of_string: bool, depth: usize) {
    match val {
        Value::Object(map) => {
            for (k, v) in map.iter_mut() {
                if is_struct_date_key(k) {
                    if keep_top_as_of_string && depth == 0 && k == "as_of" {
                        continue;
                    }
                    if let Value::String(s) = v {
                        if let Some(d) = Date::parse_iso(s.trim()) {
                            if let Ok(struct_val) = serde_json::to_value(d) {
                                *v = struct_val;
                                continue;
                            }
                        }
                    }
                }
                if matches!(k.as_str(), "bucket" | "cash_value_bucket") {
                    if let Value::String(s) = v {
                        if let Some(bucket) = Bucket::from_str_name(s.trim()) {
                            if let Ok(enum_val) = serde_json::to_value(bucket) {
                                *v = enum_val;
                                continue;
                            }
                        }
                    }
                }
                normalize_dates_and_buckets(v, keep_top_as_of_string, depth + 1);
            }
        }
        Value::Array(items) => {
            for item in items.iter_mut() {
                normalize_dates_and_buckets(item, keep_top_as_of_string, depth + 1);
            }
        }
        _ => {}
    }
}

fn req_i64(args: &Value, keys: &[&str]) -> Result<i64, McpBackendError> {
    for k in keys {
        if let Some(v) = args.get(*k).and_then(Value::as_i64) {
            return Ok(v);
        }
    }
    Err(McpBackendError::bad_request(
        "invalid_params",
        format!("missing {}", keys.join(" or ")),
    ))
}

fn opt_i64(args: &Value, keys: &[&str]) -> Option<i64> {
    for k in keys {
        if let Some(v) = args.get(*k).and_then(Value::as_i64) {
            return Some(v);
        }
    }
    None
}

fn ensure_include_closed_default(body: &mut Map<String, Value>) {
    match body.get("include_closed") {
        None | Some(Value::Null) => {
            body.insert("include_closed".to_string(), Value::Bool(false));
        }
        _ => {}
    }
}

fn opt_str<'a>(args: &'a Value, keys: &[&str]) -> Option<&'a str> {
    for k in keys {
        if let Some(s) = args.get(*k).and_then(Value::as_str) {
            return Some(s);
        }
    }
    None
}

fn req_str<'a>(args: &'a Value, keys: &[&str]) -> Result<&'a str, McpBackendError> {
    opt_str(args, keys).ok_or_else(|| {
        McpBackendError::bad_request("invalid_params", format!("missing {}", keys.join(" or ")))
    })
}

fn fetch_settings<B: McpBackend>(backend: &B) -> Result<BookSettingsSummary, McpBackendError> {
    let val = backend.call_rpc("book_status", Value::Null)?.value;
    serde_json::from_value(val)
        .map_err(|e| McpBackendError::internal(format!("invalid book_status payload: {e}")))
}

fn fetch_account<B: McpBackend>(backend: &B, account_id: i64) -> Result<AccountRow, McpBackendError> {
    let val = backend
        .call_rpc("get_account", json!({ "account_id": account_id }))?
        .value;
    serde_json::from_value(val)
        .map_err(|e| McpBackendError::internal(format!("invalid account row: {e}")))
}

fn parse_money_str<B: McpBackend>(
    backend: &B,
    input: &str,
    currency_code: Option<&str>,
    scale: Option<u32>,
) -> Result<i64, McpBackendError> {
    let mut params = Map::new();
    params.insert("input".to_string(), Value::String(input.trim().to_string()));
    if let Some(code) = currency_code {
        params.insert("currency_code".to_string(), Value::String(code.to_string()));
    } else if let Some(s) = scale {
        params.insert("scale".to_string(), Value::from(s));
    } else {
        let settings = fetch_settings(backend)?;
        params.insert("scale".to_string(), Value::from(settings.reporting_scale));
    }
    let parsed = backend
        .call_rpc("parse_money_input", Value::Object(params))?
        .value;
    let minor_str = parsed
        .get("minor")
        .and_then(Value::as_str)
        .ok_or_else(|| McpBackendError::bad_request("invalid_money", "failed to parse amount_input"))?;
    minor_str.parse::<i64>().map_err(|_| {
        McpBackendError::bad_request("invalid_money", "parsed minor units out of i64 range")
    })
}

/// Resolves an optional `amount_input` or `amount_minor`/`amount` key on `obj`, inserting the
/// parsed integer into `target_key` if `input_key` was provided.
fn resolve_money_input_field<B: McpBackend>(
    backend: &B,
    obj: &mut Map<String, Value>,
    input_key: &str,
    target_key: &str,
    currency_code: Option<&str>,
    scale: Option<u32>,
) -> Result<(), McpBackendError> {
    if let Some(raw_val) = obj.remove(input_key) {
        if let Some(s) = raw_val.as_str() {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                obj.insert(target_key.to_string(), Value::Null);
            } else {
                let minor = parse_money_str(backend, trimmed, currency_code, scale)?;
                obj.insert(target_key.to_string(), Value::from(minor));
            }
        }
    }
    Ok(())
}

fn resolve_processor_fee_input<B: McpBackend>(
    backend: &B,
    body: &mut Map<String, Value>,
) -> Result<(), McpBackendError> {
    match body.remove("processor_fee_input") {
        None | Some(Value::Null) => Ok(()),
        Some(Value::String(input)) => {
            let input = input.trim();
            if input.is_empty() {
                return Err(McpBackendError::bad_request(
                    "invalid_money",
                    "processor_fee_input must not be blank",
                ));
            }
            let fee = parse_money_str(backend, input, None, None)?;
            body.insert("processor_fee".to_string(), Value::from(fee));
            Ok(())
        }
        Some(_) => Err(McpBackendError::bad_request(
            "invalid_params",
            "processor_fee_input must be a string",
        )),
    }
}

/// Strips `action` (and optionally extra helper keys) from an argument object.
fn strip_keys(args: &Value, keys: &[&str]) -> Map<String, Value> {
    let mut map = args.as_object().cloned().unwrap_or_default();
    for k in keys {
        map.remove(*k);
    }
    map
}

fn account_detail_patch(args: &Value, secret_fields: &[&str]) -> Result<Value, McpBackendError> {
    let account_id = req_i64(args, &["account_id"]).or_else(|err| {
        args.pointer("/account/id")
            .and_then(Value::as_i64)
            .ok_or(err)
    })?;
    let mut body = strip_keys(args, &["action", "account", "expected_version"]);
    body.insert("account_id".to_string(), Value::from(account_id));
    for field in secret_fields {
        if body.get(*field) == Some(&Value::Null) {
            body.insert(format!("clear_{field}"), Value::Bool(true));
        }
    }
    Ok(Value::Object(body))
}

/// Applies RFC 7396 merge patch semantics onto a base JSON object fetched from a list/get query:
/// omitted keys preserve base values, explicit `null` clears to `null`, non-null replaces.
fn merge_patch(base: &mut Map<String, Value>, patch: &Map<String, Value>) {
    for (k, v) in patch {
        base.insert(k.clone(), v.clone());
    }
}

/// Extracts `primary_owner_id` and `additional_owner_ids` from a row's `owner_ids` array when
/// constructing a legacy `Update*` payload from an existing row.
fn populate_owner_split_from_row(base: &mut Map<String, Value>) {
    if !base.contains_key("primary_owner_id") {
        let split = base.get("owner_ids").and_then(Value::as_array).and_then(|owner_ids| {
            let first = owner_ids.first().and_then(Value::as_i64)?;
            let rest: Vec<Value> = owner_ids.iter().skip(1).cloned().collect();
            Some((first, rest))
        });
        if let Some((first, rest)) = split {
            base.insert("primary_owner_id".to_string(), Value::from(first));
            base.insert("additional_owner_ids".to_string(), Value::Array(rest));
        }
    }
}

/// Writes `bytes` atomically to `path` with `0o600` permissions on Unix, refusing symlink or
/// directory targets. Strictly guarded by `allow_local_paths && backend.is_local_stdio()`.
fn write_file_atomic_0600(path: &Path, bytes: &[u8]) -> Result<(), McpBackendError> {
    if path.as_os_str().is_empty() {
        return Err(McpBackendError::bad_request(
            "invalid_params",
            "output_path must be non-empty",
        ));
    }
    if let Ok(meta) = fs::symlink_metadata(path) {
        if meta.file_type().is_symlink() || meta.is_dir() {
            return Err(McpBackendError::bad_request(
                "invalid_output_path",
                "output_path must not be a symlink or directory",
            ));
        }
    }
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let parent_meta = fs::symlink_metadata(parent).map_err(|e| {
        McpBackendError::bad_request(
            "invalid_output_path",
            format!("parent directory unavailable: {e}"),
        )
    })?;
    if parent_meta.file_type().is_symlink() || !parent_meta.is_dir() {
        return Err(McpBackendError::bad_request(
            "invalid_output_path",
            "output_path parent must be a real directory",
        ));
    }
    let tmp_name = format!(".caishen-tmp-{}.part", Uuid::new_v4());
    let tmp_path = parent.join(tmp_name);
    let write_res = (|| -> std::io::Result<()> {
        let mut opts = OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(&tmp_path)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        Ok(())
    })();
    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(McpBackendError::internal(format!(
            "failed writing file: {err}"
        )));
    }
    if let Err(err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(McpBackendError::internal(format!(
            "failed committing file: {err}"
        )));
    }
    Ok(())
}

fn read_local_file_bounded(
    path: &Path,
    max_bytes: usize,
) -> Result<Zeroizing<Vec<u8>>, McpBackendError> {
    let not_regular = || {
        McpBackendError::bad_request(
            "invalid_local_path",
            "local_path must point to a regular non-symlink file",
        )
    };
    let stat_error = |err| {
        McpBackendError::bad_request(
            "invalid_local_path",
            format!("cannot stat local_path: {err}"),
        )
    };
    let open_error = |err: std::io::Error| {
        #[cfg(unix)]
        if err.raw_os_error() == Some(libc::ELOOP) {
            return McpBackendError::bad_request(
                "invalid_local_path",
                "local_path must not be a symlink",
            );
        }
        McpBackendError::bad_request(
            "invalid_local_path",
            format!("cannot open local_path: {err}"),
        )
    };

    #[cfg(unix)]
    let mut file = {
        use std::os::unix::fs::OpenOptionsExt;

        OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(path)
            .map_err(open_error)?
    };
    #[cfg(not(unix))]
    let mut file = {
        if !fs::symlink_metadata(path).map_err(stat_error)?.is_file() {
            return Err(not_regular());
        }
        fs::File::open(path).map_err(open_error)?
    };
    let meta = file.metadata().map_err(stat_error)?;
    if !meta.is_file() {
        return Err(not_regular());
    }

    let too_large = || {
        McpBackendError::bad_request(
            "attachment_too_large",
            format!("file exceeds maximum size of {max_bytes} bytes"),
        )
    };
    if meta.len() > max_bytes as u64 {
        return Err(too_large());
    }
    let mut buf = Zeroizing::new(Vec::new());
    (&mut file)
        .take((max_bytes as u64).saturating_add(1))
        .read_to_end(&mut buf)
        .map_err(|err| McpBackendError::internal(format!("failed reading local_path: {err}")))?;
    if buf.len() > max_bytes {
        return Err(too_large());
    }
    Ok(buf)
}

fn require_local_paths<B: McpBackend>(
    backend: &B,
    perms: &McpPermissions,
) -> Result<(), McpBackendError> {
    if !backend.is_local_stdio() || !perms.allow_local_paths {
        return Err(McpBackendError::forbidden(
            "local_path_forbidden",
            "Local filesystem paths are disabled (requires local stdio with --allow-local-paths).",
        ));
    }
    Ok(())
}

fn call_normalized<B: McpBackend>(
    backend: &B,
    method: &str,
    mut params: Value,
) -> Result<(Value, Option<Uuid>), McpBackendError> {
    normalize_dates_and_buckets(&mut params, uses_iso_string_as_of(method), 0);
    let res = backend.call_rpc(method, params)?;
    Ok((res.value, res.undo_token))
}

fn find_row_by_id(list: &Value, id: i64, label: &str) -> Result<Map<String, Value>, McpBackendError> {
    let rows = list
        .get("rows")
        .or_else(|| list.get("items"))
        .and_then(Value::as_array)
        .or_else(|| list.as_array().and_then(|arr| arr.first()).and_then(Value::as_array))
        .or_else(|| list.as_array());
    rows.and_then(|arr| {
        arr.iter()
            .find(|r| r.get("id").and_then(Value::as_i64) == Some(id))
            .and_then(Value::as_object)
            .cloned()
    })
    .ok_or_else(|| McpBackendError::not_found("not_found", format!("{label} {id} not found")))
}

fn audit_write_if_needed<B: McpBackend>(
    backend: &B,
    ctx: &McpCallContext,
    tool_name: &str,
    action_opt: Option<&str>,
    scope: McpScope,
    args: &Value,
    result_val: &Value,
) {
    if scope == McpScope::LedgerRead {
        return;
    }
    let audit_action = match (tool_name, action_opt, scope) {
        ("reveal_secret", _, _) => "reveal_secret",
        ("manage_accounts", Some("move_secret_note_to_notes"), _) => "reveal_secret",
        ("export_data", _, McpScope::LedgerSecrets) => "reveal_secret",
        ("undo_edit", _, _) => "undo",
        ("batch_update_balances", _, _) => "batch",
        ("onboard_household", _, _) => "batch",
        ("manage_import", Some("commit"), _) => "import",
        ("manage_import", _, _) => return,
        ("manage_book", Some("backup"), _) => "backup",
        ("manage_book", Some("compact"), _) => "compact",
        ("manage_book", Some("update_settings" | "set_include_entities"), _) => "settings",
        (_, _, McpScope::LedgerDelete) => "delete",
        (_, Some(a), _) if a.starts_with("create") || a.starts_with("add") || a == "upload" => {
            "create"
        }
        _ => "update",
    };

    let action = action_opt.unwrap_or("");
    let entity_table = match tool_name {
        "reveal_secret" => opt_str(args, &["entity"]).unwrap_or("secret"),
        "manage_people" => "person",
        "manage_accounts"
        | "set_account_balance"
        | "confirm_account_unchanged"
        | "batch_update_balances"
        | "undo_edit" => "account",
        "manage_signup_bonuses" => match action {
            "upsert_requirement" | "update_progress" | "delete_requirement" => {
                "signup_bonus_requirement"
            }
            _ => "signup_bonus",
        },
        "manage_education" => match action {
            a if a.contains("profile") => "education_profile",
            a if a.contains("course") => "education_course",
            a if a.contains("funding") => "education_funding",
            _ => "education_profile",
        },
        "manage_cards_cash" => match action {
            "set_card_extras" => "card_extras",
            "set_prior_products" => "card_prior_product",
            "set_authorized_users" => "card_authorized_user",
            "set_reward_rules" => "card_reward_rule",
            "set_cash_extras" => "cash_account_extras",
            _ => "account",
        },
        "manage_investments_quotes" => match action {
            "set_receivable" => "receivable_detail",
            "set_expected_inflow" => "expected_inflow_detail",
            "upsert_currency" | "delete_currency" => "currency",
            _ => "quote",
        },
        "manage_retirement_benefits" => match action {
            "add_subtype" | "update_subtype" | "delete_subtype" => "account_subtype",
            "set_beneficiaries" => "account_beneficiary",
            "create_benefit" | "update_benefit" | "delete_benefit" => "benefits_record",
            _ => "retirement_education_detail",
        },
        "manage_loans_properties" => match action {
            "set_loan_detail" => "loan_detail",
            "save_property_value" => "property_value",
            _ => "property",
        },
        "manage_policies" => match action {
            "set_coverages" => "policy_coverage",
            "set_beneficiaries" => "policy_beneficiary",
            "save_cash_value" => "policy_cash_value",
            _ => "policy",
        },
        "manage_vehicles" => match action {
            "add_odometer" => "vehicle_odometer",
            "save_value" => "vehicle_value",
            "set_warranties" => "vehicle_warranty",
            _ => "vehicle",
        },
        "manage_budget" => match action {
            "set_stated_income" => "budget_settings",
            "create_employment" | "update_employment" | "delete_employment" => "employment",
            "set_payroll_splits" => "payroll_split",
            "create_income" | "update_income" | "delete_income" => "income_line",
            "create_service" | "update_service" | "delete_service" => "service",
            _ => "budget_line",
        },
        "manage_contributions" => match action {
            "seed_starter" | "upsert_limit" | "delete_limit" => "contribution_limit",
            "ack_notice" => "contribution_starter_notice",
            _ => "contribution_entry",
        },
        "manage_tax" => match action {
            "create_installment" | "update_installment" | "delete_installment" => "tax_installment",
            "create_payment" | "update_payment" | "delete_payment" => "tax_payment",
            "create_link" | "update_link" | "delete_link" => "pinned_link",
            _ => "tax_year",
        },
        "manage_loyalty" => match action {
            "save_balance" => "loyalty_observation",
            "record_activity" | "transfer_points" | "delete_activity" => "loyalty_activity",
            _ => "loyalty_program",
        },
        "manage_identity_scores" => match action {
            "add_score" | "update_score" | "delete_score" => "credit_score",
            _ => "identity_document",
        },
        "manage_agenda" => "agenda_settings",
        "manage_logins" => match action {
            "upsert_institution" | "delete_institution" => "institution",
            "set_login_secret" | "delete_login_secret" => "login_secret",
            _ => "login",
        },
        "manage_custom_columns" => match action {
            "set_value" => "custom_column_value",
            _ => "custom_column_def",
        },
        "manage_attachments" => "attachment_meta",
        "manage_snapshots" => "snapshot",
        "manage_book" => match action {
            "backup" | "verify_backup" | "compact" | "open_book" | "create_book" | "lock_book"
            | "rekey_book" => "book",
            _ => "book_settings",
        },
        "manage_import" => "import_report",
        "export_data" => opt_str(args, &["register"]).unwrap_or("export"),
        "onboard_household" => "household",
        other => other,
    };

    let record_id: Option<String> = opt_i64(
        args,
        &[
            "id",
            "account_id",
            "person_id",
            "bonus_id",
            "requirement_id",
            "profile_id",
            "course_id",
            "funding_id",
            "property_id",
            "policy_id",
            "vehicle_id",
            "program_id",
            "tax_year_id",
            "employment_id",
            "attachment_id",
            "login_id",
            "institution_id",
            "column_def_id",
        ],
    )
    .or_else(|| args.pointer("/account/id").and_then(Value::as_i64))
    .or_else(|| result_val.get("id").and_then(Value::as_i64))
    .or_else(|| result_val.pointer("/row/id").and_then(Value::as_i64))
    .or_else(|| result_val.pointer("/account/id").and_then(Value::as_i64))
    .or_else(|| opt_i64(args, &["record_id"]))
    .map(|id| id.to_string());

    // Strictly zero secret values in summary!
    let summary = match (tool_name, action_opt) {
        ("reveal_secret", _) => {
            let field = opt_str(args, &["field"]).unwrap_or("unknown");
            format!("MCP reveal_secret on {entity_table}.{field}")
        }
        (_, Some(act)) => format!("MCP {tool_name}:{act}"),
        (_, None) => format!("MCP {tool_name}"),
    };

    backend.record_audit_event(
        ctx,
        tool_name,
        entity_table,
        record_id.as_deref(),
        audit_action,
        &summary,
    );
}

/// Dispatches any tool in CaiShen's 38-tool consolidated catalog with full scope enforcement,
/// auto-version resolution, partial-patch merging, money parsing, and audit recording.
pub fn dispatch_tool<B: McpBackend>(
    backend: &B,
    def: &McpToolDef,
    args: &Value,
    perms: &McpPermissions,
    ctx: &McpCallContext,
    pop_last_undo: impl FnOnce() -> Option<Uuid>,
    list_count_for: impl FnOnce(ToolsetProfile) -> usize,
) -> Result<DispatchResult, McpBackendError> {
    // 1. Permission gate BEFORE dispatch!
    let (action_opt, effective_scope) = match def.kind {
        ToolKind::TopLevel => {
            perms.check(def.required_scope)?;
            (None, def.required_scope)
        }
        ToolKind::Domain => {
            let action = req_str(args, &["action"])?;
            let Some(mut scope) = action_required_scope(def, action) else {
                // Even if an agent invents a delete* action name, give delete guidance when delete is off.
                if action.starts_with("delete") && !perms.has(McpScope::LedgerDelete) {
                    perms.check(McpScope::LedgerDelete)?;
                }
                return Err(McpBackendError::bad_request(
                    "invalid_action",
                    format!("unknown action '{action}' for tool '{}'", def.name),
                ));
            };
            perms.check(scope)?;
            if def.name == "manage_accounts" && action == "move_secret_note_to_notes" {
                perms.check(McpScope::LedgerWrite)?;
            }
            // `export_data(action: "export_csv", include_secrets: true)` ALSO requires `ledger:secrets`!
            if def.name == "export_data"
                && action == "export_csv"
                && args
                    .get("include_secrets")
                    .and_then(Value::as_bool)
                    .unwrap_or(false)
            {
                perms.check(McpScope::LedgerSecrets)?;
                scope = McpScope::LedgerSecrets;
            }
            (Some(action), scope)
        }
    };

    // 2. Dispatch
    let result = match def.name {
        // ---- Top-level ergonomic & composite tools ----
        "household_briefing" => {
            let as_of = opt_str(args, &["as_of"]).map(str::trim).filter(|s| !s.is_empty());
            let params = as_of.map_or(Value::Null, |d| json!({ "as_of": d }));
            let (value, undo_token) = call_normalized(backend, "household_briefing", params)?;
            DispatchResult::Standard { value, undo_token }
        }
        "get_account_balance" => DispatchResult::Standard {
            value: tool_get_account_balance(backend, args)?,
            undo_token: None,
        },
        "set_account_balance" => {
            let (value, undo_token) = tool_set_account_balance(backend, args)?;
            DispatchResult::Standard { value, undo_token }
        }
        "confirm_account_unchanged" => {
            let (value, undo_token) = tool_confirm_account_unchanged(backend, args)?;
            DispatchResult::Standard { value, undo_token }
        }
        "batch_update_balances" => {
            let (value, undo_token) = tool_batch_update_balances(backend, args)?;
            DispatchResult::Standard { value, undo_token }
        }
        "onboard_household" => {
            let (value, undo_token) = tool_onboard_household(backend, args)?;
            DispatchResult::Standard { value, undo_token }
        }
        "monthly_reconciliation_report" => {
            let today = fetch_today(backend)?;
            let year = opt_i64(args, &["year"]).unwrap_or_else(|| i64::from(today.year()));
            let month = opt_i64(args, &["month"]).unwrap_or_else(|| i64::from(today.month()));
            let (value, undo_token) = call_normalized(
                backend,
                "monthly_reconciliation_report",
                json!({ "year": year, "month": month }),
            )?;
            DispatchResult::Standard { value, undo_token }
        }
        "get_net_worth" => DispatchResult::Standard {
            value: tool_get_net_worth(backend, args)?,
            undo_token: None,
        },
        "needs_review" => {
            let as_of = opt_str(args, &["as_of"]).map(str::trim).filter(|s| !s.is_empty());
            let params = as_of.map_or(Value::Null, |d| json!({ "as_of": d }));
            let (value, undo_token) = call_normalized(backend, "needs_review_view", params)?;
            DispatchResult::Standard { value, undo_token }
        }
        "search_book" => {
            let q = req_str(args, &["query"])?;
            let (value, undo_token) =
                call_normalized(backend, "search_book", json!({ "query": q }))?;
            DispatchResult::Standard { value, undo_token }
        }
        "reveal_secret" => {
            let entity = req_str(args, &["entity"])?;
            let id = req_i64(args, &["id"])?;
            let field = req_str(args, &["field"])?;
            let (value, undo_token) = call_normalized(
                backend,
                "reveal_secret",
                json!({ "entity": entity, "id": id, "field": field }),
            )?;
            DispatchResult::Standard { value, undo_token }
        }
        "undo_edit" => {
            let token_str = match opt_str(args, &["undo_token"]).map(str::trim) {
                Some(s) if !s.is_empty() => s.to_string(),
                _ => match pop_last_undo() {
                    Some(tok) => tok.to_string(),
                    None => {
                        return Ok(DispatchResult::Standard {
                            value: json!({
                                "outcome": "Empty",
                                "message": "no undo token recorded in this MCP session"
                            }),
                            undo_token: None,
                        });
                    }
                },
            };
            let (value, undo_token) = call_normalized(
                backend,
                "undo_edit_full",
                json!({ "undo_token": token_str }),
            )?;
            DispatchResult::Standard { value, undo_token }
        }
        "list_undo_history" => DispatchResult::Standard {
            value: backend.list_undo_history()?,
            undo_token: None,
        },
        "parse_money_input" => {
            let input = req_str(args, &["input"])?;
            let mut params = Map::new();
            params.insert("input".to_string(), Value::String(input.to_string()));
            if let Some(code) = opt_str(args, &["currency_code"]) {
                params.insert("currency_code".to_string(), Value::String(code.to_string()));
            }
            if let Some(scale) = opt_i64(args, &["scale"]) {
                params.insert("scale".to_string(), Value::from(scale));
            }
            let (value, undo_token) =
                call_normalized(backend, "parse_money_input", Value::Object(params))?;
            DispatchResult::Standard { value, undo_token }
        }
        "enable_toolset" => {
            let raw = req_str(args, &["toolset"])?;
            let profile = ToolsetProfile::parse(raw)
                .map_err(|e| McpBackendError::bad_request("invalid_toolset", e))?;
            if !perms.allows_toolset(profile) {
                return Err(McpBackendError::forbidden(
                    "toolset_forbidden",
                    format!("token/session permissions do not allow toolset '{}'", profile.as_str()),
                ));
            }
            let count = list_count_for(profile);
            DispatchResult::SwitchToolset {
                profile,
                tool_count: count,
            }
        }
        // ---- 23 Domain-Consolidated Tools ----
        "manage_people" => dispatch_people(backend, action_opt.unwrap(), args)?,
        "manage_accounts" => dispatch_accounts(backend, action_opt.unwrap(), args)?,
        "manage_signup_bonuses" => dispatch_signup_bonuses(backend, action_opt.unwrap(), args)?,
        "manage_education" => dispatch_education(backend, action_opt.unwrap(), args)?,
        "manage_cards_cash" => dispatch_cards_cash(backend, action_opt.unwrap(), args)?,
        "manage_investments_quotes" => {
            dispatch_investments_quotes(backend, action_opt.unwrap(), args)?
        }
        "manage_retirement_benefits" => {
            dispatch_retirement_benefits(backend, action_opt.unwrap(), args)?
        }
        "manage_loans_properties" => dispatch_loans_properties(backend, action_opt.unwrap(), args)?,
        "manage_policies" => dispatch_policies(backend, action_opt.unwrap(), args)?,
        "manage_vehicles" => dispatch_vehicles(backend, action_opt.unwrap(), args)?,
        "manage_budget" => dispatch_budget(backend, action_opt.unwrap(), args)?,
        "manage_contributions" => dispatch_contributions(backend, action_opt.unwrap(), args)?,
        "manage_tax" => dispatch_tax(backend, action_opt.unwrap(), args)?,
        "manage_loyalty" => dispatch_loyalty(backend, action_opt.unwrap(), args)?,
        "manage_identity_scores" => dispatch_identity_scores(backend, action_opt.unwrap(), args)?,
        "manage_agenda" => dispatch_agenda(backend, action_opt.unwrap(), args)?,
        "manage_logins" => dispatch_logins(backend, action_opt.unwrap(), args)?,
        "manage_custom_columns" => dispatch_custom_columns(backend, action_opt.unwrap(), args)?,
        "manage_attachments" => dispatch_attachments(backend, action_opt.unwrap(), args, perms)?,
        "manage_snapshots" => dispatch_snapshots(backend, action_opt.unwrap(), args)?,
        "manage_book" => dispatch_book(backend, action_opt.unwrap(), args, ctx)?,
        "manage_import" => dispatch_import(backend, action_opt.unwrap(), args, perms, ctx)?,
        "export_data" => dispatch_export(backend, action_opt.unwrap(), args, perms)?,
        unknown => {
            return Err(McpBackendError::not_found(
                "unknown_tool",
                format!("unknown tool: {unknown}"),
            ));
        }
    };

    // 3. Record audit event on every write / delete / admin / reveal_secret!
    let result_val_ref = match &result {
        DispatchResult::Standard { value, .. } => value,
        DispatchResult::CustomContent { structured, .. } => structured,
        DispatchResult::SwitchToolset { .. } => &Value::Null,
    };
    audit_write_if_needed(
        backend,
        ctx,
        def.name,
        action_opt,
        effective_scope,
        args,
        result_val_ref,
    );

    Ok(result)
}

// ============================================================================
// Top-Level Ergonomic & Composite Tools
// ============================================================================

fn tool_get_account_balance<B: McpBackend>(
    backend: &B,
    args: &Value,
) -> Result<Value, McpBackendError> {
    let account_id = opt_i64(args, &["account_id"]);
    let name_query = opt_str(args, &["name"])
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_ascii_lowercase);
    let kind_filter = opt_str(args, &["kind"])
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let person_id = opt_i64(args, &["person_id"]);
    let include_closed = args
        .get("include_closed")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    let settings = fetch_settings(backend)?;
    let filter = RegisterFilter {
        person_id,
        include_closed,
        kinds: kind_filter.map(|k| vec![k]),
        ..Default::default()
    };
    let raw = backend
        .call_rpc(
            "list_accounts",
            serde_json::to_value(&filter).map_err(|e| McpBackendError::internal(e.to_string()))?,
        )?
        .value;
    let rows: Vec<AccountRow> = serde_json::from_value(
        raw.get("rows")
            .cloned()
            .unwrap_or_else(|| Value::Array(vec![])),
    )
    .map_err(|e| McpBackendError::internal(format!("invalid account rows: {e}")))?;

    let matched: Vec<Value> = rows
        .into_iter()
        .filter(|row| {
            if let Some(id) = account_id {
                if row.id != id {
                    return false;
                }
            }
            if let Some(ref q) = name_query {
                let name_hit = row.name.to_ascii_lowercase().contains(q);
                let last4_hit = row
                    .last4
                    .as_deref()
                    .is_some_and(|l| l.to_ascii_lowercase().contains(q));
                let kind_hit = row.kind.to_ascii_lowercase().contains(q);
                if !name_hit && !last4_hit && !kind_hit {
                    return false;
                }
            }
            true
        })
        .map(|row| {
            let balance_formatted = row.balance_minor.map(|m| {
                format!(
                    "{} {}",
                    row.currency,
                    format_minor_units(m, row.currency_scale)
                )
            });
            let converted_formatted = row.converted_balance_minor.map(|m| {
                format!(
                    "{} {}",
                    settings.reporting_currency,
                    format_minor_units(m, settings.reporting_scale)
                )
            });
            json!({
                "id": row.id,
                "name": row.name,
                "kind": row.kind,
                "subtype": row.subtype,
                "currency": row.currency,
                "currency_scale": row.currency_scale,
                "balance_minor": row.balance_minor,
                "balance_formatted": balance_formatted,
                "converted_balance_minor": row.converted_balance_minor,
                "converted_balance_formatted": converted_formatted,
                "reporting_currency": settings.reporting_currency,
                "last_checked": row.last_checked,
                "staleness": row.staleness,
                "last4": row.last4,
                "credit_limit": row.credit_limit,
                "version": row.version,
                "owners": row.owners,
                "is_joint": row.is_joint,
                "closed_on": row.closed_on,
                "notes": row.notes,
            })
        })
        .collect();

    Ok(json!({
        "reporting_currency": settings.reporting_currency,
        "reporting_scale": settings.reporting_scale,
        "count": matched.len(),
        "accounts": matched,
    }))
}

fn tool_set_account_balance<B: McpBackend>(
    backend: &B,
    args: &Value,
) -> Result<(Value, Option<Uuid>), McpBackendError> {
    let account_id = req_i64(args, &["account_id"])?;
    let account = fetch_account(backend, account_id)?;
    let expected_version = opt_i64(args, &["expected_version"]).unwrap_or(account.version);
    let idempotency_key = match opt_str(args, &["idempotency_key"]) {
        Some(s) => Uuid::parse_str(s.trim()).map_err(|_| {
            McpBackendError::bad_request("invalid_params", "idempotency_key must be a valid UUID")
        })?,
        None => Uuid::new_v4(),
    };
    let as_of = match opt_str(args, &["as_of"]) {
        Some(raw) if !raw.trim().is_empty() => Date::parse_iso(raw.trim()).ok_or_else(|| {
            McpBackendError::bad_request(
                "invalid_constraint",
                "as_of must be an ISO date string YYYY-MM-DD",
            )
        })?,
        _ => fetch_today(backend)?,
    };
    let amount_minor: Option<i64> = if let Some(input_str) = opt_str(args, &["amount_input"]) {
        let trimmed = input_str.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(parse_money_str(
                backend,
                trimmed,
                None,
                Some(account.currency_scale),
            )?)
        }
    } else {
        match args.get("amount_minor") {
            None | Some(Value::Null) => None,
            Some(v) => Some(v.as_i64().ok_or_else(|| {
                McpBackendError::bad_request(
                    "invalid_params",
                    "amount_minor must be an integer or null",
                )
            })?),
        }
    };
    let as_of_json =
        serde_json::to_value(as_of).map_err(|e| McpBackendError::internal(e.to_string()))?;
    let edit = if let Some(correction_of) = opt_i64(args, &["correction_of"]) {
        json!({ "Correct": { "amount": amount_minor, "as_of": as_of_json, "correction_of": correction_of } })
    } else {
        json!({ "Set": { "amount": amount_minor, "as_of": as_of_json } })
    };
    let res = backend.call_rpc(
        "save_balance_full",
        json!({
            "account_id": account_id,
            "expected_version": expected_version,
            "idempotency_key": idempotency_key.to_string(),
            "edit": edit,
        }),
    )?;
    Ok((res.value, res.undo_token))
}

fn tool_confirm_account_unchanged<B: McpBackend>(
    backend: &B,
    args: &Value,
) -> Result<(Value, Option<Uuid>), McpBackendError> {
    let account_id = req_i64(args, &["account_id"])?;
    let expected_version = match opt_i64(args, &["expected_version"]) {
        Some(v) => v,
        None => fetch_account(backend, account_id)?.version,
    };
    let idempotency_key = match opt_str(args, &["idempotency_key"]) {
        Some(s) => Uuid::parse_str(s.trim()).map_err(|_| {
            McpBackendError::bad_request("invalid_params", "idempotency_key must be a valid UUID")
        })?,
        None => Uuid::new_v4(),
    };
    let res = backend.call_rpc(
        "save_balance_full",
        json!({
            "account_id": account_id,
            "expected_version": expected_version,
            "idempotency_key": idempotency_key.to_string(),
            "edit": "ConfirmUnchanged",
        }),
    )?;
    Ok((res.value, res.undo_token))
}

fn tool_batch_update_balances<B: McpBackend>(
    backend: &B,
    args: &Value,
) -> Result<(Value, Option<Uuid>), McpBackendError> {
    let raw_items = args
        .get("items")
        .and_then(Value::as_array)
        .ok_or_else(|| McpBackendError::bad_request("invalid_params", "missing items array"))?;
    let scale_ids: HashSet<i64> = raw_items
        .iter()
        .filter(|item| {
            item.get("edit").is_none()
                && item.get("confirm_unchanged").and_then(Value::as_bool) != Some(true)
                && opt_str(item, &["amount_input"]).is_some_and(|input| !input.trim().is_empty())
        })
        .filter_map(|item| opt_i64(item, &["account_id"]))
        .collect();
    let mut account_scales = HashMap::with_capacity(scale_ids.len());
    if scale_ids.len() > 1 {
        let accounts = backend
            .call_rpc(
                "list_accounts",
                json!({ "include_closed": true, "include_entities": true }),
            )?
            .value;
        if let Some(rows) = accounts.get("rows").and_then(Value::as_array) {
            for row in rows {
                if let (Some(id), Some(scale)) = (
                    opt_i64(row, &["id"]),
                    row.get("currency_scale")
                        .and_then(Value::as_u64)
                        .and_then(|scale| u32::try_from(scale).ok()),
                ) {
                    if scale_ids.contains(&id) {
                        account_scales.insert(id, scale);
                    }
                }
            }
        }
    }
    for id in scale_ids {
        if let std::collections::hash_map::Entry::Vacant(entry) = account_scales.entry(id) {
            entry.insert(fetch_account(backend, id)?.currency_scale);
        }
    }

    let mut today = None;
    let mut normalized_items = Vec::with_capacity(raw_items.len());
    for item in raw_items {
        let account_id = req_i64(item, &["account_id"])?;
        let expected_version = opt_i64(item, &["expected_version"]);
        let idempotency_key = opt_str(item, &["idempotency_key"]).map(str::to_string);

        // Support already-structured `edit` OR ergonomic `confirm_unchanged` / `amount_input` / `amount_minor`.
        let edit = if let Some(existing_edit) = item.get("edit") {
            let mut e = existing_edit.clone();
            normalize_dates_and_buckets(&mut e, false, 1);
            e
        } else if item
            .get("confirm_unchanged")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            Value::String("ConfirmUnchanged".to_string())
        } else {
            let as_of = match opt_str(item, &["as_of"]) {
                Some(raw) if !raw.trim().is_empty() => {
                    Date::parse_iso(raw.trim()).ok_or_else(|| {
                        McpBackendError::bad_request(
                            "invalid_constraint",
                            "as_of must be YYYY-MM-DD",
                        )
                    })?
                }
                _ => match today {
                    Some(date) => date,
                    None => {
                        let date = fetch_today(backend)?;
                        today = Some(date);
                        date
                    }
                },
            };
            let amount_minor: Option<i64> =
                if let Some(input_str) = opt_str(item, &["amount_input"]) {
                    let trimmed = input_str.trim();
                    if trimmed.is_empty() {
                        None
                    } else {
                        Some(
                            parse_user_money_input(trimmed, account_scales[&account_id]).map_err(
                                |err| match err {
                                    MoneyError::Overflow => McpBackendError::bad_request(
                                        "money_overflow",
                                        "amount exceeds i64 range",
                                    ),
                                    MoneyError::BadRatio => McpBackendError::bad_request(
                                        "invalid_money",
                                        "invalid amount_input",
                                    ),
                                },
                            )?,
                        )
                    }
                } else {
                    item.get("amount_minor").and_then(Value::as_i64)
                };
            if let Some(corr) = opt_i64(item, &["correction_of"]) {
                json!({ "Correct": { "amount": amount_minor, "as_of": as_of, "correction_of": corr } })
            } else {
                json!({ "Set": { "amount": amount_minor, "as_of": as_of } })
            }
        };

        normalized_items.push(json!({
            "account_id": account_id,
            "expected_version": expected_version,
            "idempotency_key": idempotency_key,
            "edit": edit,
        }));
    }

    call_normalized(
        backend,
        "batch_update_balances",
        json!({ "items": normalized_items }),
    )
}

fn tool_onboard_household<B: McpBackend>(
    backend: &B,
    args: &Value,
) -> Result<(Value, Option<Uuid>), McpBackendError> {
    let mut payload = args.clone();
    if let Some(obj) = payload.as_object_mut() {
        let reporting_scale = fetch_settings(backend).map(|s| s.reporting_scale).unwrap_or(2);
        if let Some(accounts) = obj.get_mut("accounts").and_then(Value::as_array_mut) {
            for acc in accounts {
                if let Some(acc_obj) = acc.as_object_mut() {
                    let cur = acc_obj
                        .get("currency")
                        .and_then(Value::as_str)
                        .map(str::to_string);
                    resolve_money_input_field(
                        backend,
                        acc_obj,
                        "initial_balance_input",
                        "initial_balance_minor",
                        cur.as_deref(),
                        Some(reporting_scale),
                    )?;
                    resolve_money_input_field(
                        backend,
                        acc_obj,
                        "credit_limit_input",
                        "credit_limit",
                        cur.as_deref(),
                        Some(reporting_scale),
                    )?;
                }
            }
        }
        if let Some(props) = obj.get_mut("properties").and_then(Value::as_array_mut) {
            for p in props {
                if let Some(p_obj) = p.as_object_mut() {
                    resolve_money_input_field(
                        backend,
                        p_obj,
                        "initial_value_input",
                        "initial_value_minor",
                        None,
                        Some(reporting_scale),
                    )?;
                }
            }
        }
    }
    call_normalized(backend, "onboard_household", payload)
}

fn tool_get_net_worth<B: McpBackend>(
    backend: &B,
    args: &Value,
) -> Result<Value, McpBackendError> {
    let settings = fetch_settings(backend)?;
    let mut overview = backend
        .call_rpc("net_worth_overview", args.clone())?
        .value;
    let net_minor = overview.pointer("/live/total_minor").and_then(Value::as_i64);
    let formatted = net_minor.map(|m| {
        format!(
            "{} {}",
            settings.reporting_currency,
            format_minor_units(m, settings.reporting_scale)
        )
    });
    if let Value::Object(ref mut map) = overview {
        map.insert(
            "reporting_currency".to_string(),
            Value::String(settings.reporting_currency),
        );
        map.insert(
            "reporting_scale".to_string(),
            Value::from(settings.reporting_scale),
        );
        map.insert(
            "live_net_worth_formatted".to_string(),
            formatted.map_or(Value::Null, Value::String),
        );
    }
    Ok(overview)
}

// ============================================================================
// 23 Domain-Consolidated Dispatchers
// ============================================================================

fn dispatch_people<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
) -> Result<DispatchResult, McpBackendError> {
    let (value, undo_token) = match action {
        "list" => call_normalized(backend, "list_people", Value::Null)?,
        "get" => {
            let person_id = req_i64(args, &["person_id", "id"])?;
            call_normalized(backend, "get_person", json!({ "person_id": person_id }))?
        }
        "create" => {
            let mut body = strip_keys(args, &["action"]);
            for nullable in ["color", "relationship"] {
                body.entry(nullable).or_insert(Value::Null);
            }
            call_normalized(backend, "create_person", Value::Object(body))?
        }
        "update" => {
            let person_id = req_i64(args, &["person_id", "id"])?;
            let patch = if let Some(p) = args.get("patch").filter(|v| v.is_object()) {
                p.clone()
            } else {
                Value::Object(strip_keys(args, &["action", "id", "person_id"]))
            };
            call_normalized(
                backend,
                "update_person",
                json!({ "person_id": person_id, "patch": patch }),
            )?
        }
        "archive" => {
            let person_id = req_i64(args, &["person_id", "id"])?;
            call_normalized(backend, "archive_person", json!({ "person_id": person_id }))?
        }
        "unarchive" => {
            let person_id = req_i64(args, &["person_id", "id"])?;
            call_normalized(
                backend,
                "unarchive_person",
                json!({ "person_id": person_id }),
            )?
        }
        "delete" => {
            let person_id = req_i64(args, &["person_id", "id"])?;
            call_normalized(backend, "delete_person", json!({ "person_id": person_id }))?
        }
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_accounts<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
) -> Result<DispatchResult, McpBackendError> {
    let (value, undo_token) = match action {
        "list" => {
            let mut body = strip_keys(args, &["action"]);
            ensure_include_closed_default(&mut body);
            call_normalized(backend, "accounts_view", Value::Object(body))?
        }
        "get" => {
            let account_id = req_i64(args, &["account_id", "id"])?;
            let mut p = json!({ "account_id": account_id });
            if let Some(as_of) = opt_str(args, &["as_of"]) {
                p["as_of"] = Value::String(as_of.to_string());
            }
            call_normalized(backend, "get_account", p)?
        }
        "create" => {
            let mut body = strip_keys(args, &["action"]);
            let cur = body
                .get("currency")
                .and_then(Value::as_str)
                .map(str::to_string);
            resolve_money_input_field(
                backend,
                &mut body,
                "credit_limit_input",
                "credit_limit",
                cur.as_deref(),
                None,
            )?;
            resolve_money_input_field(
                backend,
                &mut body,
                "annual_fee_input",
                "annual_fee",
                cur.as_deref(),
                None,
            )?;
            body.entry("additional_owner_ids")
                .or_insert_with(|| Value::Array(vec![]));
            for nullable in [
                "subtype",
                "bucket",
                "credit_limit",
                "annual_fee",
                "due_day",
                "statement_close_day",
                "login_url",
                "login_username",
                "notes",
                "secret_note",
                "last4",
                "business",
            ] {
                body.entry(nullable).or_insert(Value::Null);
            }
            call_normalized(backend, "create_account", Value::Object(body))?
        }
        "update" => {
            let account_id = req_i64(args, &["account_id", "id"])?;
            let mut patch = if let Some(p) = args.get("patch").and_then(Value::as_object) {
                p.clone()
            } else {
                strip_keys(args, &["action", "id", "account_id"])
            };
            if patch.contains_key("account_number") {
                return Err(McpBackendError::bad_request(
                    "invalid_constraint",
                    "Use the interactive ledger to change investment account numbers",
                ));
            }
            let acct = fetch_account(backend, account_id)?;
            if !patch.contains_key("expected_version") {
                patch.insert("expected_version".to_string(), Value::from(acct.version));
            }
            resolve_money_input_field(
                backend,
                &mut patch,
                "credit_limit_input",
                "credit_limit",
                None,
                Some(acct.currency_scale),
            )?;
            resolve_money_input_field(
                backend,
                &mut patch,
                "annual_fee_input",
                "annual_fee",
                None,
                Some(acct.currency_scale),
            )?;
            resolve_money_input_field(
                backend,
                &mut patch,
                "pending_amount_input",
                "pending_amount",
                None,
                Some(acct.currency_scale),
            )?;
            call_normalized(
                backend,
                "update_account",
                json!({ "account_id": account_id, "patch": Value::Object(patch) }),
            )?
        }
        "close" => {
            let account_id = req_i64(args, &["account_id", "id"])?;
            let expected_version = match opt_i64(args, &["expected_version"]) {
                Some(v) => v,
                None => fetch_account(backend, account_id)?.version,
            };
            let closed_on = match opt_str(args, &["closed_on"]) {
                Some(s) if !s.trim().is_empty() => s.trim().to_string(),
                _ => fetch_today(backend)?.to_string(),
            };
            call_normalized(
                backend,
                "close_account",
                json!({
                    "account_id": account_id,
                    "closed_on": closed_on,
                    "expected_version": expected_version,
                }),
            )?
        }
        "reopen" => {
            let account_id = req_i64(args, &["account_id", "id"])?;
            let expected_version = match opt_i64(args, &["expected_version"]) {
                Some(v) => v,
                None => fetch_account(backend, account_id)?.version,
            };
            call_normalized(
                backend,
                "reopen_account",
                json!({ "account_id": account_id, "expected_version": expected_version }),
            )?
        }
        "delete" => {
            let account_id = req_i64(args, &["account_id", "id"])?;
            let expected_version = match opt_i64(args, &["expected_version"]) {
                Some(v) => v,
                None => fetch_account(backend, account_id)?.version,
            };
            call_normalized(
                backend,
                "delete_account",
                json!({ "account_id": account_id, "expected_version": expected_version }),
            )?
        }
        "update_notes" => {
            let account_id = req_i64(args, &["account_id", "id"])?;
            let expected_version = opt_i64(args, &["expected_version"]);
            let notes = args.get("notes").cloned().unwrap_or(Value::Null);
            call_normalized(
                backend,
                "update_account_notes",
                json!({
                    "account_id": account_id,
                    "notes": notes,
                    "expected_version": expected_version,
                }),
            )?
        }
        "set_secret_note" => {
            let account_id = req_i64(args, &["account_id", "id"])?;
            let expected_version = match opt_i64(args, &["expected_version"]) {
                Some(v) => v,
                None => fetch_account(backend, account_id)?.version,
            };
            let secret_note = args.get("secret_note").cloned().unwrap_or(Value::Null);
            call_normalized(
                backend,
                "set_account_secret_note",
                json!({
                    "account_id": account_id,
                    "secret_note": secret_note,
                    "expected_version": expected_version,
                }),
            )?
        }
        "move_secret_note_to_notes" => {
            let account_id = req_i64(args, &["account_id", "id"])?;
            call_normalized(
                backend,
                "move_secret_note_to_notes",
                json!({ "account_id": account_id }),
            )?
        }
        "delete_secret_note" => {
            let account_id = req_i64(args, &["account_id", "id"])?;
            call_normalized(
                backend,
                "delete_secret_note",
                json!({ "account_id": account_id }),
            )?
        }
        "list_observations" => {
            let account_id = req_i64(args, &["account_id", "id"])?;
            let limit = opt_i64(args, &["limit"]);
            call_normalized(
                backend,
                "list_balance_observations",
                json!({ "account_id": account_id, "limit": limit }),
            )?
        }
        "footer" => {
            let mut body = strip_keys(args, &["action"]);
            ensure_include_closed_default(&mut body);
            call_normalized(backend, "footer", Value::Object(body))?
        }
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_signup_bonuses<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
) -> Result<DispatchResult, McpBackendError> {
    let (value, undo_token) = match action {
        "list" => call_normalized(
            backend,
            "list_signup_bonuses",
            json!({
                "account_id": opt_i64(args, &["account_id"]),
                "status": opt_str(args, &["status"]),
            }),
        )?,
        "get" => {
            let bonus_id = req_i64(args, &["bonus_id", "id"])?;
            call_normalized(backend, "get_signup_bonus", json!({ "bonus_id": bonus_id }))?
        }
        "create" => {
            let mut input = if let Some(inner) = args.get("input").and_then(Value::as_object) {
                inner.clone()
            } else {
                strip_keys(args, &["action"])
            };
            let reward_cur = input
                .get("reward_currency")
                .and_then(Value::as_str)
                .map(str::to_string);
            resolve_money_input_field(
                backend,
                &mut input,
                "reward_cash_input",
                "reward_cash_minor",
                reward_cur.as_deref(),
                None,
            )?;
            if !input.contains_key("started_on") {
                input.insert(
                    "started_on".to_string(),
                    Value::String(fetch_today(backend)?.to_string()),
                );
            }
            if let Some(reqs) = input.get_mut("requirements").and_then(Value::as_array_mut) {
                for req_item in reqs {
                    if let Some(req_obj) = req_item.as_object_mut() {
                        let c = req_obj
                            .get("currency_code")
                            .and_then(Value::as_str)
                            .map(str::to_string);
                        resolve_money_input_field(
                            backend,
                            req_obj,
                            "target_amount_input",
                            "target_amount_minor",
                            c.as_deref(),
                            None,
                        )?;
                        resolve_money_input_field(
                            backend,
                            req_obj,
                            "current_amount_input",
                            "current_amount_minor",
                            c.as_deref(),
                            None,
                        )?;
                    }
                }
            }
            call_normalized(
                backend,
                "create_signup_bonus",
                json!({ "input": Value::Object(input) }),
            )?
        }
        "update" => {
            let bonus_id = req_i64(args, &["bonus_id", "id"])?;
            let mut patch = if let Some(p) = args.get("patch").and_then(Value::as_object) {
                p.clone()
            } else {
                strip_keys(args, &["action", "bonus_id", "id"])
            };
            let reward_cur = patch
                .get("reward_currency")
                .and_then(Value::as_str)
                .map(str::to_string);
            resolve_money_input_field(
                backend,
                &mut patch,
                "reward_cash_input",
                "reward_cash_minor",
                reward_cur.as_deref(),
                None,
            )?;
            call_normalized(
                backend,
                "update_signup_bonus",
                json!({ "bonus_id": bonus_id, "patch": Value::Object(patch) }),
            )?
        }
        "delete" => {
            let bonus_id = req_i64(args, &["bonus_id", "id"])?;
            call_normalized(
                backend,
                "delete_signup_bonus",
                json!({ "bonus_id": bonus_id }),
            )?
        }
        "upsert_requirement" => {
            let bonus_id = req_i64(args, &["bonus_id"])?;
            let mut input = if let Some(inner) = args.get("input").and_then(Value::as_object) {
                inner.clone()
            } else {
                strip_keys(args, &["action", "bonus_id"])
            };
            if let Some(req_id) = input.remove("requirement_id") {
                input.entry("id").or_insert(req_id);
            }
            let cur = input
                .get("currency_code")
                .and_then(Value::as_str)
                .map(str::to_string);
            resolve_money_input_field(
                backend,
                &mut input,
                "target_amount_input",
                "target_amount_minor",
                cur.as_deref(),
                None,
            )?;
            resolve_money_input_field(
                backend,
                &mut input,
                "current_amount_input",
                "current_amount_minor",
                cur.as_deref(),
                None,
            )?;
            call_normalized(
                backend,
                "upsert_signup_bonus_requirement",
                json!({ "bonus_id": bonus_id, "input": Value::Object(input) }),
            )?
        }
        "update_progress" => {
            let requirement_id = req_i64(args, &["requirement_id", "id"])?;
            let mut body = strip_keys(args, &["action", "id"]);
            body.insert("requirement_id".to_string(), Value::from(requirement_id));
            let cur = body
                .get("currency_code")
                .and_then(Value::as_str)
                .map(str::to_string);
            resolve_money_input_field(
                backend,
                &mut body,
                "current_amount_input",
                "current_amount_minor",
                cur.as_deref(),
                None,
            )?;
            call_normalized(
                backend,
                "update_signup_bonus_requirement_progress",
                Value::Object(body),
            )?
        }
        "delete_requirement" => {
            let requirement_id = req_i64(args, &["requirement_id", "id"])?;
            call_normalized(
                backend,
                "delete_signup_bonus_requirement",
                json!({ "requirement_id": requirement_id }),
            )?
        }
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_education<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
) -> Result<DispatchResult, McpBackendError> {
    let (value, undo_token) = match action {
        "overview" => call_normalized(
            backend,
            "get_education_overview",
            json!({ "person_id": opt_i64(args, &["person_id"]) }),
        )?,
        "list_profiles" => call_normalized(
            backend,
            "list_education_profiles",
            json!({ "person_id": opt_i64(args, &["person_id"]) }),
        )?,
        "create_profile" => {
            let input = args
                .get("input")
                .cloned()
                .unwrap_or_else(|| Value::Object(strip_keys(args, &["action"])));
            call_normalized(backend, "create_education_profile", json!({ "input": input }))?
        }
        "update_profile" => {
            let profile_id = req_i64(args, &["profile_id", "id"])?;
            let patch = args.get("patch").cloned().unwrap_or_else(|| {
                Value::Object(strip_keys(args, &["action", "profile_id", "id"]))
            });
            call_normalized(
                backend,
                "update_education_profile",
                json!({ "profile_id": profile_id, "patch": patch }),
            )?
        }
        "delete_profile" => {
            let profile_id = req_i64(args, &["profile_id", "id"])?;
            call_normalized(
                backend,
                "delete_education_profile",
                json!({ "profile_id": profile_id }),
            )?
        }
        "list_courses" => call_normalized(
            backend,
            "list_education_courses",
            json!({
                "person_id": opt_i64(args, &["person_id"]),
                "profile_id": opt_i64(args, &["profile_id"]),
                "status": opt_str(args, &["status"]),
            }),
        )?,
        "create_course" => {
            let input = args
                .get("input")
                .cloned()
                .unwrap_or_else(|| Value::Object(strip_keys(args, &["action"])));
            call_normalized(backend, "create_education_course", json!({ "input": input }))?
        }
        "update_course" => {
            let course_id = req_i64(args, &["course_id", "id"])?;
            let patch = args.get("patch").cloned().unwrap_or_else(|| {
                Value::Object(strip_keys(args, &["action", "course_id", "id"]))
            });
            call_normalized(
                backend,
                "update_education_course",
                json!({ "course_id": course_id, "patch": patch }),
            )?
        }
        "delete_course" => {
            let course_id = req_i64(args, &["course_id", "id"])?;
            call_normalized(
                backend,
                "delete_education_course",
                json!({ "course_id": course_id }),
            )?
        }
        "list_funding" => call_normalized(
            backend,
            "list_education_funding",
            json!({
                "person_id": opt_i64(args, &["person_id"]),
                "kind": opt_str(args, &["kind"]),
            }),
        )?,
        "create_funding" => {
            let mut input = if let Some(inner) = args.get("input").and_then(Value::as_object) {
                inner.clone()
            } else {
                strip_keys(args, &["action"])
            };
            let cur = input
                .get("currency_code")
                .and_then(Value::as_str)
                .map(str::to_string);
            resolve_money_input_field(
                backend,
                &mut input,
                "amount_input",
                "amount_minor",
                cur.as_deref(),
                None,
            )?;
            if !input.contains_key("recorded_on") {
                input.insert(
                    "recorded_on".to_string(),
                    Value::String(fetch_today(backend)?.to_string()),
                );
            }
            if !input.contains_key("currency_code") {
                let settings = fetch_settings(backend)?;
                input.insert(
                    "currency_code".to_string(),
                    Value::String(settings.reporting_currency),
                );
            }
            call_normalized(
                backend,
                "create_education_funding",
                json!({ "input": Value::Object(input) }),
            )?
        }
        "update_funding" => {
            let funding_id = req_i64(args, &["funding_id", "id"])?;
            let mut patch = if let Some(p) = args.get("patch").and_then(Value::as_object) {
                p.clone()
            } else {
                strip_keys(args, &["action", "funding_id", "id"])
            };
            let cur = patch
                .get("currency_code")
                .and_then(Value::as_str)
                .map(str::to_string);
            resolve_money_input_field(
                backend,
                &mut patch,
                "amount_input",
                "amount_minor",
                cur.as_deref(),
                None,
            )?;
            call_normalized(
                backend,
                "update_education_funding",
                json!({ "funding_id": funding_id, "patch": Value::Object(patch) }),
            )?
        }
        "delete_funding" => {
            let funding_id = req_i64(args, &["funding_id", "id"])?;
            call_normalized(
                backend,
                "delete_education_funding",
                json!({ "funding_id": funding_id }),
            )?
        }
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_cards_cash<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
) -> Result<DispatchResult, McpBackendError> {
    let (value, undo_token) = match action {
        "list_cards" => {
            let mut body = strip_keys(args, &["action"]);
            ensure_include_closed_default(&mut body);
            call_normalized(backend, "cards_view", Value::Object(body))?
        }
        "set_card_extras" => call_normalized(
            backend,
            "patch_card_extras",
            account_detail_patch(args, &["full_number", "expiration", "cvv", "pin"])?,
        )?,
        "set_prior_products" => call_normalized(
            backend,
            "set_card_prior_products",
            Value::Object(strip_keys(args, &["action"])),
        )?,
        "set_authorized_users" => call_normalized(
            backend,
            "set_card_authorized_users",
            Value::Object(strip_keys(args, &["action"])),
        )?,
        "set_reward_rules" => call_normalized(
            backend,
            "set_card_reward_rules",
            Value::Object(strip_keys(args, &["action"])),
        )?,
        "list_cash" => {
            let mut body = strip_keys(args, &["action"]);
            ensure_include_closed_default(&mut body);
            call_normalized(backend, "cash_accounts_view", Value::Object(body))?
        }
        "set_cash_extras" => call_normalized(
            backend,
            "patch_cash_account_extras",
            account_detail_patch(args, &["account_number", "member_number"])?,
        )?,
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_investments_quotes<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
) -> Result<DispatchResult, McpBackendError> {
    let (value, undo_token) = match action {
        "list_investments" => {
            let mut body = strip_keys(args, &["action"]);
            ensure_include_closed_default(&mut body);
            call_normalized(backend, "investments_view", Value::Object(body))?
        }
        "set_receivable" => call_normalized(
            backend,
            "set_receivable_detail",
            Value::Object(strip_keys(args, &["action"])),
        )?,
        "set_expected_inflow" => {
            let mut body = strip_keys(args, &["action"]);
            body.entry("expected_on").or_insert(Value::Null);
            body.entry("notes").or_insert(Value::Null);
            call_normalized(backend, "set_expected_inflow_detail_full", Value::Object(body))?
        }
        "list_currencies" => call_normalized(backend, "list_currencies", Value::Null)?,
        "upsert_currency" => call_normalized(
            backend,
            "upsert_currency",
            Value::Object(strip_keys(args, &["action"])),
        )?,
        "delete_currency" => {
            let code = req_str(args, &["code"])?;
            call_normalized(backend, "delete_currency", json!({ "code": code }))?
        }
        "list_quotes" => call_normalized(backend, "list_quotes", Value::Null)?,
        "add_quote" => {
            let mut body = strip_keys(args, &["action"]);
            if !body.contains_key("as_of") {
                body.insert(
                    "as_of".to_string(),
                    Value::String(fetch_today(backend)?.to_string()),
                );
            }
            call_normalized(backend, "add_quote", Value::Object(body))?
        }
        "delete_quote" => {
            let id = req_i64(args, &["id"])?;
            call_normalized(backend, "delete_quote", json!({ "id": id }))?
        }
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_retirement_benefits<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
) -> Result<DispatchResult, McpBackendError> {
    let (value, undo_token) = match action {
        "list_accounts" => {
            let mut body = strip_keys(args, &["action"]);
            ensure_include_closed_default(&mut body);
            call_normalized(backend, "retirement_education_view", Value::Object(body))?
        }
        "list_subtypes" => call_normalized(
            backend,
            "list_account_subtypes",
            json!({ "account_kind": opt_str(args, &["account_kind"]) }),
        )?,
        "add_subtype" => call_normalized(
            backend,
            "add_account_subtype",
            Value::Object(strip_keys(args, &["action"])),
        )?,
        "update_subtype" => {
            let id = req_i64(args, &["id"])?;
            let label = req_str(args, &["label"])?;
            call_normalized(
                backend,
                "update_account_subtype",
                json!({ "id": id, "label": label }),
            )?
        }
        "delete_subtype" => {
            let id = req_i64(args, &["id"])?;
            call_normalized(backend, "delete_account_subtype", json!({ "id": id }))?
        }
        "set_detail" => call_normalized(
            backend,
            "patch_retirement_education_detail",
            account_detail_patch(args, &["account_number"])?,
        )?,
        "set_beneficiaries" => call_normalized(
            backend,
            "set_account_beneficiaries",
            Value::Object(strip_keys(args, &["action"])),
        )?,
        "list_benefits" => call_normalized(
            backend,
            "list_benefits_records",
            json!({ "person_id": opt_i64(args, &["person_id"]) }),
        )?,
        "create_benefit" => {
            let mut body = strip_keys(args, &["action"]);
            for nullable in ["login_url", "login_username", "notes"] {
                body.entry(nullable).or_insert(Value::Null);
            }
            call_normalized(backend, "create_benefits_record", Value::Object(body))?
        }
        "update_benefit" => {
            let id = req_i64(args, &["id"])?;
            let existing = find_row_by_id(
                &backend.call_rpc("list_benefits_records", Value::Null)?.value,
                id,
                "benefits_record",
            )?;
            let mut merged = existing.clone();
            merged.insert(
                "expected_version".to_string(),
                existing.get("version").cloned().unwrap_or(Value::from(1)),
            );
            merge_patch(&mut merged, &strip_keys(args, &["action"]));
            call_normalized(backend, "update_benefits_record", Value::Object(merged))?
        }
        "delete_benefit" => {
            let id = req_i64(args, &["id"])?;
            call_normalized(backend, "delete_benefits_record", json!({ "id": id }))?
        }
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_loans_properties<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
) -> Result<DispatchResult, McpBackendError> {
    let (value, undo_token) = match action {
        "list_loans" => {
            let mut body = strip_keys(args, &["action"]);
            ensure_include_closed_default(&mut body);
            call_normalized(backend, "loans_view", Value::Object(body))?
        }
        "set_loan_detail" => call_normalized(
            backend,
            "patch_loan_detail",
            account_detail_patch(args, &[])?,
        )?,
        "list_properties" => {
            let mut body = strip_keys(args, &["action"]);
            ensure_include_closed_default(&mut body);
            call_normalized(backend, "properties_view", Value::Object(body))?
        }
        "create_property" => {
            let mut body = strip_keys(args, &["action"]);
            body.entry("additional_owner_ids")
                .or_insert_with(|| Value::Array(vec![]));
            for nullable in [
                "street",
                "locality",
                "region",
                "postal_code",
                "country",
                "acquired_on",
                "closed_on",
                "value_basis",
                "hoa_amount",
                "hoa_cadence",
                "property_tax_amount",
                "property_tax_cadence",
                "linked_loan_id",
                "linked_policy_id",
                "bucket",
                "counts_toward_net_worth",
                "business",
                "notes",
            ] {
                body.entry(nullable).or_insert(Value::Null);
            }
            call_normalized(backend, "create_property", Value::Object(body))?
        }
        "update_property" => {
            let id = req_i64(args, &["id", "property_id"])?;
            let list = backend
                .call_rpc(
                    "list_properties",
                    json!({ "include_closed": true, "include_entities": true }),
                )?
                .value;
            let mut merged = find_row_by_id(&list, id, "property")?;
            populate_owner_split_from_row(&mut merged);
            merged.insert(
                "expected_version".to_string(),
                merged.get("version").cloned().unwrap_or(Value::from(1)),
            );
            merge_patch(&mut merged, &strip_keys(args, &["action", "property_id"]));
            merged.insert("id".to_string(), Value::from(id));
            call_normalized(backend, "update_property", Value::Object(merged))?
        }
        "delete_property" => {
            let id = req_i64(args, &["id", "property_id"])?;
            let expected_version = match opt_i64(args, &["expected_version"]) {
                Some(v) => v,
                None => {
                    let list = backend
                        .call_rpc(
                            "list_properties",
                            json!({ "include_closed": true, "include_entities": true }),
                        )?
                        .value;
                    find_row_by_id(&list, id, "property")?
                        .get("version")
                        .and_then(Value::as_i64)
                        .unwrap_or(1)
                }
            };
            call_normalized(
                backend,
                "delete_property",
                json!({ "id": id, "expected_version": expected_version }),
            )?
        }
        "save_property_value" => {
            let property_id = req_i64(args, &["property_id", "id"])?;
            let mut body = strip_keys(args, &["action", "id"]);
            body.insert("property_id".to_string(), Value::from(property_id));
            if !body.contains_key("expected_version") {
                let list = backend
                    .call_rpc(
                        "list_properties",
                        json!({ "include_closed": true, "include_entities": true }),
                    )?
                    .value;
                let ver = find_row_by_id(&list, property_id, "property")?
                    .get("version")
                    .and_then(Value::as_i64)
                    .unwrap_or(1);
                body.insert("expected_version".to_string(), Value::from(ver));
            }
            resolve_money_input_field(backend, &mut body, "amount_input", "amount", None, None)?;
            if !body.contains_key("as_of") {
                body.insert(
                    "as_of".to_string(),
                    Value::String(fetch_today(backend)?.to_string()),
                );
            }
            call_normalized(backend, "save_property_value_full", Value::Object(body))?
        }
        "list_property_values" => {
            let property_id = req_i64(args, &["property_id", "id"])?;
            call_normalized(
                backend,
                "list_property_values",
                json!({ "property_id": property_id, "limit": opt_i64(args, &["limit"]) }),
            )?
        }
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_policies<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
) -> Result<DispatchResult, McpBackendError> {
    let (value, undo_token) = match action {
        "list" => call_normalized(
            backend,
            "list_policies",
            Value::Object(strip_keys(args, &["action"])),
        )?,
        "create" => {
            let mut body = strip_keys(args, &["action"]);
            resolve_money_input_field(
                backend,
                &mut body,
                "premium_amount_input",
                "premium_amount",
                None,
                None,
            )?;
            body.entry("additional_owner_ids")
                .or_insert_with(|| Value::Array(vec![]));
            body.entry("linked_vehicle_ids")
                .or_insert_with(|| Value::Array(vec![]));
            body.entry("autopay").or_insert(Value::Bool(false));
            body.entry("cash_value_counts_toward_net_worth")
                .or_insert(Value::Bool(false));
            body.entry("no_autopay_warning").or_insert(Value::Bool(false));
            body.entry("business").or_insert(Value::Bool(false));
            for nullable in [
                "policy_number",
                "last4",
                "term_start",
                "term_end",
                "renewal_date",
                "premium_amount",
                "premium_cadence",
                "next_premium_on",
                "pay_from_account_id",
                "agent_name",
                "agent_email",
                "agent_phone",
                "agent_company",
                "login_url",
                "login_username",
                "linked_property_id",
                "death_benefit",
                "cash_value_bucket",
                "notes",
            ] {
                body.entry(nullable).or_insert(Value::Null);
            }
            call_normalized(backend, "create_policy", Value::Object(body))?
        }
        "update" => {
            let id = req_i64(args, &["id", "policy_id"])?;
            let list = backend
                .call_rpc("list_policies", json!({ "include_entities": true }))?
                .value;
            let mut merged = find_row_by_id(&list, id, "policy")?;
            populate_owner_split_from_row(&mut merged);
            merged.insert(
                "expected_version".to_string(),
                merged.get("version").cloned().unwrap_or(Value::from(1)),
            );
            merged
                .entry("clear_policy_number")
                .or_insert(Value::Bool(false));
            merged.entry("policy_number").or_insert(Value::Null);
            let patch = strip_keys(args, &["action", "policy_id"]);
            if patch.get("policy_number") == Some(&Value::Null) {
                merged.insert("clear_policy_number".to_string(), Value::Bool(true));
            }
            merge_patch(&mut merged, &patch);
            merged.insert("id".to_string(), Value::from(id));
            call_normalized(backend, "update_policy", Value::Object(merged))?
        }
        "delete" => {
            let id = req_i64(args, &["id", "policy_id"])?;
            call_normalized(backend, "delete_policy", json!({ "id": id }))?
        }
        "set_coverages" => call_normalized(
            backend,
            "set_policy_coverages",
            Value::Object(strip_keys(args, &["action"])),
        )?,
        "set_beneficiaries" => call_normalized(
            backend,
            "set_policy_beneficiaries",
            Value::Object(strip_keys(args, &["action"])),
        )?,
        "save_cash_value" => {
            let policy_id = req_i64(args, &["policy_id", "id"])?;
            let mut body = strip_keys(args, &["action", "id"]);
            body.insert("policy_id".to_string(), Value::from(policy_id));
            if !body.contains_key("expected_version") {
                let list = backend
                    .call_rpc("list_policies", json!({ "include_entities": true }))?
                    .value;
                let ver = find_row_by_id(&list, policy_id, "policy")?
                    .get("version")
                    .and_then(Value::as_i64)
                    .unwrap_or(1);
                body.insert("expected_version".to_string(), Value::from(ver));
            }
            resolve_money_input_field(backend, &mut body, "amount_input", "amount", None, None)?;
            if !body.contains_key("as_of") {
                body.insert(
                    "as_of".to_string(),
                    Value::String(fetch_today(backend)?.to_string()),
                );
            }
            call_normalized(backend, "save_policy_cash_value_full", Value::Object(body))?
        }
        "list_cash_values" => {
            let policy_id = req_i64(args, &["policy_id", "id"])?;
            call_normalized(
                backend,
                "list_policy_cash_values",
                json!({ "policy_id": policy_id, "limit": opt_i64(args, &["limit"]) }),
            )?
        }
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_vehicles<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
) -> Result<DispatchResult, McpBackendError> {
    let (value, undo_token) = match action {
        "list" => call_normalized(
            backend,
            "list_vehicles",
            Value::Object(strip_keys(args, &["action"])),
        )?,
        "create" => {
            let mut body = strip_keys(args, &["action"]);
            for nullable in [
                "year",
                "make",
                "model",
                "vin",
                "vin_last",
                "plate",
                "plate_region",
                "bucket",
                "counts_toward_net_worth",
                "business",
                "notes",
            ] {
                body.entry(nullable).or_insert(Value::Null);
            }
            call_normalized(backend, "create_vehicle", Value::Object(body))?
        }
        "update" => {
            let id = req_i64(args, &["id", "vehicle_id"])?;
            let list = backend
                .call_rpc("list_vehicles", json!({ "include_entities": true }))?
                .value;
            let mut merged = find_row_by_id(&list, id, "vehicle")?;
            merged.insert(
                "expected_version".to_string(),
                merged.get("version").cloned().unwrap_or(Value::from(1)),
            );
            merged.entry("clear_vin").or_insert(Value::Bool(false));
            merged.entry("vin").or_insert(Value::Null);
            let patch = strip_keys(args, &["action", "vehicle_id"]);
            if patch.get("vin") == Some(&Value::Null) {
                merged.insert("clear_vin".to_string(), Value::Bool(true));
            }
            merge_patch(&mut merged, &patch);
            merged.insert("id".to_string(), Value::from(id));
            call_normalized(backend, "update_vehicle", Value::Object(merged))?
        }
        "delete" => {
            let id = req_i64(args, &["id", "vehicle_id"])?;
            call_normalized(backend, "delete_vehicle", json!({ "id": id }))?
        }
        "add_odometer" => {
            let mut body = strip_keys(args, &["action"]);
            if !body.contains_key("as_of") {
                body.insert(
                    "as_of".to_string(),
                    Value::String(fetch_today(backend)?.to_string()),
                );
            }
            call_normalized(backend, "add_vehicle_odometer", Value::Object(body))?
        }
        "list_odometers" => {
            let vehicle_id = req_i64(args, &["vehicle_id", "id"])?;
            call_normalized(
                backend,
                "list_vehicle_odometers",
                json!({ "vehicle_id": vehicle_id, "limit": opt_i64(args, &["limit"]) }),
            )?
        }
        "save_value" => {
            let vehicle_id = req_i64(args, &["vehicle_id", "id"])?;
            let mut body = strip_keys(args, &["action", "id"]);
            body.insert("vehicle_id".to_string(), Value::from(vehicle_id));
            if !body.contains_key("expected_version") {
                let list = backend
                    .call_rpc("list_vehicles", json!({ "include_entities": true }))?
                    .value;
                let ver = find_row_by_id(&list, vehicle_id, "vehicle")?
                    .get("version")
                    .and_then(Value::as_i64)
                    .unwrap_or(1);
                body.insert("expected_version".to_string(), Value::from(ver));
            }
            resolve_money_input_field(backend, &mut body, "amount_input", "amount", None, None)?;
            if !body.contains_key("as_of") {
                body.insert(
                    "as_of".to_string(),
                    Value::String(fetch_today(backend)?.to_string()),
                );
            }
            call_normalized(backend, "save_vehicle_value_full", Value::Object(body))?
        }
        "list_values" => {
            let vehicle_id = req_i64(args, &["vehicle_id", "id"])?;
            call_normalized(
                backend,
                "list_vehicle_values",
                json!({ "vehicle_id": vehicle_id, "limit": opt_i64(args, &["limit"]) }),
            )?
        }
        "set_warranties" => call_normalized(
            backend,
            "set_vehicle_warranties",
            Value::Object(strip_keys(args, &["action"])),
        )?,
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_budget<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
) -> Result<DispatchResult, McpBackendError> {
    let today = fetch_today(backend)?;
    let (value, undo_token) = match action {
        "view" => {
            let year = opt_i64(args, &["year"]).unwrap_or_else(|| i64::from(today.year()));
            let month = opt_i64(args, &["month"]).unwrap_or_else(|| i64::from(today.month()));
            call_normalized(
                backend,
                "get_budget_view",
                json!({ "year": year, "month": month }),
            )?
        }
        "set_stated_income" => {
            let mut body = strip_keys(args, &["action"]);
            resolve_money_input_field(
                backend,
                &mut body,
                "amount_input",
                "amount_minor",
                None,
                None,
            )?;
            if !body.contains_key("expected_version") {
                let bv = backend
                    .call_rpc(
                        "get_budget_view",
                        json!({ "year": today.year(), "month": today.month() }),
                    )?
                    .value;
                let ver = bv
                    .get("stated_income_version")
                    .and_then(Value::as_i64)
                    .unwrap_or(1);
                body.insert("expected_version".to_string(), Value::from(ver));
            }
            call_normalized(
                backend,
                "set_stated_annual_after_tax_income",
                Value::Object(body),
            )?
        }
        "create_line" => {
            let mut body = strip_keys(args, &["action"]);
            resolve_money_input_field(backend, &mut body, "amount_input", "amount", None, None)?;
            body.entry("amount_kind")
                .or_insert_with(|| Value::String("fixed".to_string()));
            body.entry("autopay").or_insert(Value::Bool(false));
            body.entry("included").or_insert(Value::Bool(true));
            body.entry("linked_policy_ids")
                .or_insert_with(|| Value::Array(vec![]));
            for nullable in [
                "due_rule_kind",
                "due_day",
                "due_month",
                "due_day_of_year",
                "next_due_on",
                "pay_from_account_id",
                "prepaid_through",
                "tag",
                "url",
                "linked_service_id",
                "linked_account_id",
                "linked_property_id",
                "link_kind",
                "notes",
            ] {
                body.entry(nullable).or_insert(Value::Null);
            }
            call_normalized(backend, "create_budget_line", Value::Object(body))?
        }
        "update_line" => {
            let id = req_i64(args, &["id"])?;
            let bv = backend
                .call_rpc(
                    "get_budget_view",
                    json!({ "year": today.year(), "month": today.month() }),
                )?
                .value;
            let mut merged = find_row_by_id(
                bv.get("lines").unwrap_or(&Value::Null),
                id,
                "budget_line",
            )?;
            merged.insert(
                "expected_version".to_string(),
                merged.get("version").cloned().unwrap_or(Value::from(1)),
            );
            let mut patch = strip_keys(args, &["action"]);
            resolve_money_input_field(backend, &mut patch, "amount_input", "amount", None, None)?;
            merge_patch(&mut merged, &patch);
            call_normalized(backend, "update_budget_line", Value::Object(merged))?
        }
        "delete_line" => {
            let id = req_i64(args, &["id"])?;
            call_normalized(backend, "delete_budget_line", json!({ "id": id }))?
        }
        "copy_from_source" => {
            let id = req_i64(args, &["id"])?;
            let expected_version = match opt_i64(args, &["expected_version"]) {
                Some(v) => v,
                None => {
                    let bv = backend
                        .call_rpc(
                            "get_budget_view",
                            json!({ "year": today.year(), "month": today.month() }),
                        )?
                        .value;
                    find_row_by_id(bv.get("lines").unwrap_or(&Value::Null), id, "budget_line")?
                        .get("version")
                        .and_then(Value::as_i64)
                        .unwrap_or(1)
                }
            };
            call_normalized(
                backend,
                "copy_budget_line_from_source",
                json!({ "id": id, "expected_version": expected_version }),
            )?
        }
        "list_employments" => {
            let bv = backend
                .call_rpc(
                    "get_budget_view",
                    json!({ "year": today.year(), "month": today.month() }),
                )?
                .value;
            let emps = bv
                .get("employments")
                .cloned()
                .unwrap_or_else(|| Value::Array(vec![]));
            (emps, None)
        }
        "create_employment" => {
            let mut body = strip_keys(args, &["action"]);
            if let Some(t) = body.remove("title") {
                body.entry("job_title").or_insert(t);
            }
            resolve_money_input_field(backend, &mut body, "pay_amount_input", "pay_amount", None, None)?;
            resolve_money_input_field(backend, &mut body, "amount_input", "pay_amount", None, None)?;
            resolve_money_input_field(
                backend,
                &mut body,
                "annual_match_cap_input",
                "annual_match_cap",
                None,
                None,
            )?;
            body.entry("hired_on")
                .or_insert_with(|| Value::String(today.to_string()));
            body.entry("pay_cadence")
                .or_insert_with(|| Value::String("biweekly".to_string()));
            body.entry("pay_basis")
                .or_insert_with(|| Value::String("net".to_string()));
            body.entry("included").or_insert(Value::Bool(true));
            for nullable in [
                "job_title",
                "ended_on",
                "work_phone",
                "work_address",
                "pay_times_per_year",
                "payroll_url",
                "retirement_plan_url",
                "employee_deferral_bps",
                "retirement_account_id",
                "match_description",
                "match_percent_bps",
                "annual_match_cap",
                "notes",
            ] {
                body.entry(nullable).or_insert(Value::Null);
            }
            call_normalized(backend, "create_employment", Value::Object(body))?
        }
        "update_employment" => {
            let id = req_i64(args, &["id", "employment_id"])?;
            let bv = backend
                .call_rpc(
                    "get_budget_view",
                    json!({ "year": today.year(), "month": today.month() }),
                )?
                .value;
            let mut merged = find_row_by_id(
                bv.get("employments").unwrap_or(&Value::Null),
                id,
                "employment",
            )?;
            merged.insert(
                "expected_version".to_string(),
                merged.get("version").cloned().unwrap_or(Value::from(1)),
            );
            let mut patch = strip_keys(args, &["action", "employment_id"]);
            if let Some(t) = patch.remove("title") {
                patch.entry("job_title").or_insert(t);
            }
            resolve_money_input_field(backend, &mut patch, "pay_amount_input", "pay_amount", None, None)?;
            resolve_money_input_field(backend, &mut patch, "amount_input", "pay_amount", None, None)?;
            resolve_money_input_field(
                backend,
                &mut patch,
                "annual_match_cap_input",
                "annual_match_cap",
                None,
                None,
            )?;
            merge_patch(&mut merged, &patch);
            merged.insert("id".to_string(), Value::from(id));
            call_normalized(backend, "update_employment", Value::Object(merged))?
        }
        "delete_employment" => {
            let id = req_i64(args, &["id", "employment_id"])?;
            call_normalized(backend, "delete_employment", json!({ "id": id }))?
        }
        "set_payroll_splits" => call_normalized(
            backend,
            "set_payroll_splits",
            Value::Object(strip_keys(args, &["action"])),
        )?,
        "list_incomes" => {
            let bv = backend
                .call_rpc(
                    "get_budget_view",
                    json!({ "year": today.year(), "month": today.month() }),
                )?
                .value;
            let incomes = bv
                .get("income_lines")
                .cloned()
                .unwrap_or_else(|| Value::Array(vec![]));
            (incomes, None)
        }
        "create_income" => {
            let mut body = strip_keys(args, &["action"]);
            resolve_money_input_field(backend, &mut body, "amount_input", "amount", None, None)?;
            body.entry("included").or_insert(Value::Bool(true));
            for nullable in ["person_id", "times_per_year", "notes"] {
                body.entry(nullable).or_insert(Value::Null);
            }
            call_normalized(backend, "create_income_line", Value::Object(body))?
        }
        "update_income" => {
            let id = req_i64(args, &["id"])?;
            let bv = backend
                .call_rpc(
                    "get_budget_view",
                    json!({ "year": today.year(), "month": today.month() }),
                )?
                .value;
            let mut merged = find_row_by_id(
                bv.get("income_lines").unwrap_or(&Value::Null),
                id,
                "income_line",
            )?;
            merged.insert(
                "expected_version".to_string(),
                merged.get("version").cloned().unwrap_or(Value::from(1)),
            );
            let mut patch = strip_keys(args, &["action"]);
            resolve_money_input_field(backend, &mut patch, "amount_input", "amount", None, None)?;
            merge_patch(&mut merged, &patch);
            call_normalized(backend, "update_income_line", Value::Object(merged))?
        }
        "delete_income" => {
            let id = req_i64(args, &["id"])?;
            call_normalized(backend, "delete_income_line", json!({ "id": id }))?
        }
        "list_services" => call_normalized(backend, "list_services", Value::Null)?,
        "create_service" => {
            let mut body = strip_keys(args, &["action"]);
            body.entry("autopay").or_insert(Value::Bool(false));
            for nullable in [
                "account_number",
                "last4",
                "login_url",
                "login_username",
                "service_address",
                "property_id",
                "started_on",
                "rate_text",
                "rate_detail",
                "rate_numeric_bps",
                "rate_lock_ends_on",
                "pay_from_account_id",
                "autopay_day",
                "prepaid_through",
                "url",
                "notes",
            ] {
                body.entry(nullable).or_insert(Value::Null);
            }
            call_normalized(backend, "create_service", Value::Object(body))?
        }
        "update_service" => {
            let id = req_i64(args, &["id"])?;
            let list = backend.call_rpc("list_services", Value::Null)?.value;
            let mut merged = find_row_by_id(&list, id, "service")?;
            merged.insert(
                "expected_version".to_string(),
                merged.get("version").cloned().unwrap_or(Value::from(1)),
            );
            merged
                .entry("clear_account_number")
                .or_insert(Value::Bool(false));
            merged.entry("account_number").or_insert(Value::Null);
            let patch = strip_keys(args, &["action"]);
            if patch.get("account_number") == Some(&Value::Null) {
                merged.insert("clear_account_number".to_string(), Value::Bool(true));
            }
            merge_patch(&mut merged, &patch);
            call_normalized(backend, "update_service", Value::Object(merged))?
        }
        "delete_service" => {
            let id = req_i64(args, &["id"])?;
            call_normalized(backend, "delete_service", json!({ "id": id }))?
        }
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_contributions<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
) -> Result<DispatchResult, McpBackendError> {
    let today = fetch_today(backend)?;
    let (value, undo_token) = match action {
        "overview" => {
            let tax_year = opt_i64(args, &["tax_year"]).unwrap_or_else(|| i64::from(today.year()));
            call_normalized(
                backend,
                "contributions_overview",
                json!({ "tax_year": tax_year }),
            )?
        }
        "seed_starter" => {
            let tax_year = opt_i64(args, &["tax_year"]).unwrap_or_else(|| i64::from(today.year()));
            call_normalized(
                backend,
                "seed_starter_contribution_limits",
                json!({ "tax_year": tax_year }),
            )?
        }
        "ack_notice" => {
            let tax_year = opt_i64(args, &["tax_year"]).unwrap_or_else(|| i64::from(today.year()));
            call_normalized(
                backend,
                "acknowledge_contribution_starter_notice",
                json!({ "tax_year": tax_year }),
            )?
        }
        "upsert_limit" => {
            let mut body = strip_keys(args, &["action"]);
            resolve_money_input_field(
                backend,
                &mut body,
                "limit_amount_input",
                "limit_amount",
                None,
                None,
            )?;
            resolve_money_input_field(
                backend,
                &mut body,
                "amount_input",
                "limit_amount",
                None,
                None,
            )?;
            body.entry("tax_year")
                .or_insert_with(|| Value::from(today.year()));
            body.entry("notes").or_insert(Value::Null);
            call_normalized(backend, "upsert_contribution_limit", Value::Object(body))?
        }
        "delete_limit" => {
            let id = req_i64(args, &["id"])?;
            call_normalized(backend, "delete_contribution_limit", json!({ "id": id }))?
        }
        "add_entry" => {
            let mut body = strip_keys(args, &["action"]);
            resolve_money_input_field(backend, &mut body, "amount_input", "amount", None, None)?;
            body.entry("tax_year")
                .or_insert_with(|| Value::from(today.year()));
            body.entry("contributed_on")
                .or_insert_with(|| Value::String(today.to_string()));
            body.entry("notes").or_insert(Value::Null);
            call_normalized(backend, "add_contribution_entry", Value::Object(body))?
        }
        "update_entry" => {
            let id = req_i64(args, &["id"])?;
            let tax_year = opt_i64(args, &["tax_year"]).unwrap_or_else(|| i64::from(today.year()));
            let ov = backend
                .call_rpc("contributions_overview", json!({ "tax_year": tax_year }))?
                .value;
            let mut merged = find_row_by_id(
                ov.get("entries").unwrap_or(&Value::Null),
                id,
                "contribution_entry",
            )?;
            merged.insert(
                "expected_version".to_string(),
                merged.get("version").cloned().unwrap_or(Value::from(1)),
            );
            let mut patch = strip_keys(args, &["action"]);
            resolve_money_input_field(backend, &mut patch, "amount_input", "amount", None, None)?;
            merge_patch(&mut merged, &patch);
            call_normalized(backend, "update_contribution_entry", Value::Object(merged))?
        }
        "delete_entry" => {
            let id = req_i64(args, &["id"])?;
            call_normalized(backend, "delete_contribution_entry", json!({ "id": id }))?
        }
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_tax<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
) -> Result<DispatchResult, McpBackendError> {
    let (value, undo_token) = match action {
        "list_years" => call_normalized(backend, "list_tax_years", Value::Null)?,
        "get_year" => {
            let id = req_i64(args, &["id", "tax_year_id"])?;
            call_normalized(backend, "get_tax_year", json!({ "id": id }))?
        }
        "create_year" => {
            let mut body = strip_keys(args, &["action"]);
            body.entry("person_id").or_insert(Value::Null);
            body.entry("label").or_insert(Value::Null);
            body.entry("seed_us_quarterly")
                .or_insert(Value::Bool(false));
            call_normalized(backend, "create_tax_year", Value::Object(body))?
        }
        "update_year" => {
            let id = req_i64(args, &["id", "tax_year_id"])?;
            let mut merged = backend
                .call_rpc("get_tax_year", json!({ "id": id }))?
                .value
                .as_object()
                .cloned()
                .ok_or_else(|| McpBackendError::not_found("not_found", format!("tax_year {id} not found")))?;
            merged.insert(
                "expected_version".to_string(),
                merged.get("version").cloned().unwrap_or(Value::from(1)),
            );
            merge_patch(&mut merged, &strip_keys(args, &["action", "tax_year_id"]));
            merged.insert("id".to_string(), Value::from(id));
            call_normalized(backend, "update_tax_year", Value::Object(merged))?
        }
        "delete_year" => {
            let id = req_i64(args, &["id", "tax_year_id"])?;
            call_normalized(backend, "delete_tax_year", json!({ "id": id }))?
        }
        "create_installment" => {
            let mut body = strip_keys(args, &["action"]);
            resolve_money_input_field(
                backend,
                &mut body,
                "amount_input",
                "expected_amount",
                None,
                None,
            )?;
            body.entry("expected_amount").or_insert(Value::Null);
            body.entry("notes").or_insert(Value::Null);
            call_normalized(backend, "add_tax_installment", Value::Object(body))?
        }
        "update_installment" => {
            let id = req_i64(args, &["id"])?;
            let tax_year_id = req_i64(args, &["tax_year_id"])?;
            let ty = backend
                .call_rpc("get_tax_year", json!({ "id": tax_year_id }))?
                .value;
            let mut merged = find_row_by_id(
                ty.get("installments").unwrap_or(&Value::Null),
                id,
                "tax_installment",
            )?;
            merged.insert(
                "expected_version".to_string(),
                merged.get("version").cloned().unwrap_or(Value::from(1)),
            );
            let mut patch = strip_keys(args, &["action", "tax_year_id"]);
            resolve_money_input_field(
                backend,
                &mut patch,
                "amount_input",
                "expected_amount",
                None,
                None,
            )?;
            merge_patch(&mut merged, &patch);
            call_normalized(backend, "update_tax_installment", Value::Object(merged))?
        }
        "delete_installment" => {
            let id = req_i64(args, &["id"])?;
            call_normalized(backend, "delete_tax_installment", json!({ "id": id }))?
        }
        "create_payment" => {
            let mut body = strip_keys(args, &["action"]);
            resolve_money_input_field(backend, &mut body, "amount_input", "amount", None, None)?;
            resolve_processor_fee_input(backend, &mut body)?;
            body.entry("processor_fee").or_insert(Value::from(0));
            for nullable in [
                "installment_id",
                "method_account_id",
                "processor_name",
                "site_url",
                "confirmation_number",
                "eft_number",
                "notes",
            ] {
                body.entry(nullable).or_insert(Value::Null);
            }
            call_normalized(backend, "add_tax_payment", Value::Object(body))?
        }
        "update_payment" => {
            let id = req_i64(args, &["id"])?;
            let tax_year_id = req_i64(args, &["tax_year_id"])?;
            let ty = backend
                .call_rpc("get_tax_year", json!({ "id": tax_year_id }))?
                .value;
            let mut merged = find_row_by_id(
                ty.get("payments").unwrap_or(&Value::Null),
                id,
                "tax_payment",
            )?;
            merged.insert(
                "expected_version".to_string(),
                merged.get("version").cloned().unwrap_or(Value::from(1)),
            );
            merged
                .entry("clear_confirmation_number")
                .or_insert(Value::Bool(false));
            merged
                .entry("clear_eft_number")
                .or_insert(Value::Bool(false));
            merged.entry("confirmation_number").or_insert(Value::Null);
            merged.entry("eft_number").or_insert(Value::Null);
            let mut patch = strip_keys(args, &["action", "tax_year_id"]);
            resolve_money_input_field(backend, &mut patch, "amount_input", "amount", None, None)?;
            resolve_processor_fee_input(backend, &mut patch)?;
            if patch.get("confirmation_number") == Some(&Value::Null) {
                merged.insert("clear_confirmation_number".to_string(), Value::Bool(true));
            }
            if patch.get("eft_number") == Some(&Value::Null) {
                merged.insert("clear_eft_number".to_string(), Value::Bool(true));
            }
            merge_patch(&mut merged, &patch);
            call_normalized(backend, "update_tax_payment", Value::Object(merged))?
        }
        "delete_payment" => {
            let id = req_i64(args, &["id"])?;
            call_normalized(backend, "delete_tax_payment", json!({ "id": id }))?
        }
        "list_links" => call_normalized(
            backend,
            "list_pinned_links",
            json!({ "tax_year_id": opt_i64(args, &["tax_year_id"]) }),
        )?,
        "create_link" => {
            let mut body = strip_keys(args, &["action"]);
            for nullable in ["tax_year_id", "person_id", "notes"] {
                body.entry(nullable).or_insert(Value::Null);
            }
            call_normalized(backend, "create_pinned_link", Value::Object(body))?
        }
        "update_link" => {
            let id = req_i64(args, &["id"])?;
            let list = backend.call_rpc("list_pinned_links", Value::Null)?.value;
            let mut merged = find_row_by_id(&list, id, "pinned_link")?;
            merged.insert(
                "expected_version".to_string(),
                merged.get("version").cloned().unwrap_or(Value::from(1)),
            );
            merge_patch(&mut merged, &strip_keys(args, &["action"]));
            call_normalized(backend, "update_pinned_link", Value::Object(merged))?
        }
        "delete_link" => {
            let id = req_i64(args, &["id"])?;
            call_normalized(backend, "delete_pinned_link", json!({ "id": id }))?
        }
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_loyalty<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
) -> Result<DispatchResult, McpBackendError> {
    let (value, undo_token) = match action {
        "list" => call_normalized(backend, "list_loyalty_programs", Value::Null)?,
        "get" => {
            let id = req_i64(args, &["id", "program_id"])?;
            call_normalized(backend, "get_loyalty_program", json!({ "id": id }))?
        }
        "create" => {
            let mut body = strip_keys(args, &["action"]);
            body.entry("additional_owner_ids")
                .or_insert_with(|| Value::Array(vec![]));
            body.entry("linked_account_ids")
                .or_insert_with(|| Value::Array(vec![]));
            for nullable in [
                "expiration_policy",
                "next_expiration_on",
                "next_expiration_amount",
                "login_url",
                "login_username",
                "notes",
            ] {
                body.entry(nullable).or_insert(Value::Null);
            }
            call_normalized(backend, "create_loyalty_program", Value::Object(body))?
        }
        "update" => {
            let id = req_i64(args, &["id", "program_id"])?;
            let existing = backend
                .call_rpc("get_loyalty_program", json!({ "id": id }))?
                .value;
            let mut merged = existing.as_object().cloned().ok_or_else(|| {
                McpBackendError::not_found("not_found", format!("loyalty_program {id} not found"))
            })?;
            populate_owner_split_from_row(&mut merged);
            if !merged.contains_key("linked_account_ids") {
                let linked_ids: Vec<Value> = merged
                    .get("linked_accounts")
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|a| a.get("account_id").cloned())
                            .collect()
                    })
                    .unwrap_or_default();
                merged.insert("linked_account_ids".to_string(), Value::Array(linked_ids));
            }
            merged.insert(
                "expected_version".to_string(),
                merged.get("version").cloned().unwrap_or(Value::from(1)),
            );
            merge_patch(&mut merged, &strip_keys(args, &["action", "program_id"]));
            merged.insert("id".to_string(), Value::from(id));
            call_normalized(backend, "update_loyalty_program", Value::Object(merged))?
        }
        "delete" => {
            let id = req_i64(args, &["id", "program_id"])?;
            call_normalized(backend, "delete_loyalty_program", json!({ "id": id }))?
        }
        "save_balance" => {
            let program_id = req_i64(args, &["program_id", "id"])?;
            let mut body = strip_keys(args, &["action", "id"]);
            body.insert("program_id".to_string(), Value::from(program_id));
            if !body.contains_key("expected_version") {
                let prog = backend
                    .call_rpc("get_loyalty_program", json!({ "id": program_id }))?
                    .value;
                let ver = prog.get("version").and_then(Value::as_i64).unwrap_or(1);
                body.insert("expected_version".to_string(), Value::from(ver));
            }
            call_normalized(backend, "save_loyalty_balance", Value::Object(body))?
        }
        "list_observations" => {
            let program_id = req_i64(args, &["program_id", "id"])?;
            call_normalized(
                backend,
                "list_loyalty_observations",
                json!({ "program_id": program_id, "limit": opt_i64(args, &["limit"]) }),
            )?
        }
        "record_activity" => {
            let program_id = req_i64(args, &["program_id"])?;
            let mut body = strip_keys(args, &["action"]);
            if !body.contains_key("expected_version") {
                let prog = backend
                    .call_rpc("get_loyalty_program", json!({ "id": program_id }))?
                    .value;
                let ver = prog.get("version").and_then(Value::as_i64).unwrap_or(1);
                body.insert("expected_version".to_string(), Value::from(ver));
            }
            if !body.contains_key("activity_on") {
                body.insert(
                    "activity_on".to_string(),
                    Value::String(fetch_today(backend)?.to_string()),
                );
            }
            body.entry("notes").or_insert(Value::Null);
            call_normalized(backend, "record_loyalty_activity", Value::Object(body))?
        }
        "transfer_points" => {
            let from_id = req_i64(args, &["from_program_id"])?;
            let to_id = req_i64(args, &["to_program_id"])?;
            let mut body = strip_keys(args, &["action"]);
            if !body.contains_key("from_expected_version") {
                let prog = backend
                    .call_rpc("get_loyalty_program", json!({ "id": from_id }))?
                    .value;
                body.insert(
                    "from_expected_version".to_string(),
                    prog.get("version").cloned().unwrap_or(Value::from(1)),
                );
            }
            if !body.contains_key("to_expected_version") {
                let prog = backend
                    .call_rpc("get_loyalty_program", json!({ "id": to_id }))?
                    .value;
                body.insert(
                    "to_expected_version".to_string(),
                    prog.get("version").cloned().unwrap_or(Value::from(1)),
                );
            }
            if !body.contains_key("activity_on") {
                body.insert(
                    "activity_on".to_string(),
                    Value::String(fetch_today(backend)?.to_string()),
                );
            }
            body.entry("notes").or_insert(Value::Null);
            call_normalized(backend, "transfer_loyalty_points", Value::Object(body))?
        }
        "list_activities" => call_normalized(
            backend,
            "list_loyalty_activities",
            json!({ "program_id": opt_i64(args, &["program_id"]) }),
        )?,
        "delete_activity" => {
            let id = req_i64(args, &["id"])?;
            call_normalized(backend, "delete_loyalty_activity", json!({ "id": id }))?
        }
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_identity_scores<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
) -> Result<DispatchResult, McpBackendError> {
    let (value, undo_token) = match action {
        "list_docs" => call_normalized(
            backend,
            "list_identity_documents",
            json!({ "person_id": opt_i64(args, &["person_id"]) }),
        )?,
        "create_doc" => {
            let mut body = strip_keys(args, &["action"]);
            for nullable in [
                "country",
                "region",
                "document_number",
                "last4",
                "issued_on",
                "expires_on",
                "notes",
            ] {
                body.entry(nullable).or_insert(Value::Null);
            }
            call_normalized(backend, "create_identity_document", Value::Object(body))?
        }
        "update_doc" => {
            let id = req_i64(args, &["id"])?;
            let list = backend.call_rpc("list_identity_documents", Value::Null)?.value;
            let mut merged = find_row_by_id(&list, id, "identity_document")?;
            merged.insert(
                "expected_version".to_string(),
                merged.get("version").cloned().unwrap_or(Value::from(1)),
            );
            merged
                .entry("clear_document_number")
                .or_insert(Value::Bool(false));
            merged.entry("document_number").or_insert(Value::Null);
            let patch = strip_keys(args, &["action"]);
            if patch.get("document_number") == Some(&Value::Null) {
                merged.insert("clear_document_number".to_string(), Value::Bool(true));
            }
            merge_patch(&mut merged, &patch);
            call_normalized(backend, "update_identity_document", Value::Object(merged))?
        }
        "delete_doc" => {
            let id = req_i64(args, &["id"])?;
            call_normalized(backend, "delete_identity_document", json!({ "id": id }))?
        }
        "list_scores" => call_normalized(
            backend,
            "list_credit_scores",
            json!({ "person_id": opt_i64(args, &["person_id"]) }),
        )?,
        "list_latest_scores" => call_normalized(
            backend,
            "list_latest_credit_scores",
            json!({ "person_id": opt_i64(args, &["person_id"]) }),
        )?,
        "add_score" => {
            let mut body = strip_keys(args, &["action"]);
            if !body.contains_key("recorded_on") {
                body.insert(
                    "recorded_on".to_string(),
                    Value::String(fetch_today(backend)?.to_string()),
                );
            }
            for nullable in ["model", "source", "notes"] {
                body.entry(nullable).or_insert(Value::Null);
            }
            call_normalized(backend, "add_credit_score", Value::Object(body))?
        }
        "update_score" => {
            let id = req_i64(args, &["id"])?;
            let list = backend.call_rpc("list_credit_scores", Value::Null)?.value;
            let mut merged = find_row_by_id(&list, id, "credit_score")?;
            merged.insert(
                "expected_version".to_string(),
                merged.get("version").cloned().unwrap_or(Value::from(1)),
            );
            merge_patch(&mut merged, &strip_keys(args, &["action"]));
            call_normalized(backend, "update_credit_score", Value::Object(merged))?
        }
        "delete_score" => {
            let id = req_i64(args, &["id"])?;
            call_normalized(backend, "delete_credit_score", json!({ "id": id }))?
        }
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_agenda<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
) -> Result<DispatchResult, McpBackendError> {
    let (value, undo_token) = match action {
        "get" => call_normalized(
            backend,
            "get_agenda",
            Value::Object(strip_keys(args, &["action"])),
        )?,
        "get_settings" => call_normalized(backend, "get_agenda_settings", Value::Null)?,
        "update_settings" => {
            let current = backend.call_rpc("get_agenda_settings", Value::Null)?.value;
            let mut merged = current.as_object().cloned().unwrap_or_default();
            merge_patch(&mut merged, &strip_keys(args, &["action"]));
            call_normalized(backend, "update_agenda_settings", Value::Object(merged))?
        }
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_logins<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
) -> Result<DispatchResult, McpBackendError> {
    let (value, undo_token) = match action {
        "list_institutions" => call_normalized(backend, "list_institutions", Value::Null)?,
        "upsert_institution" => call_normalized(
            backend,
            "upsert_institution",
            Value::Object(strip_keys(args, &["action"])),
        )?,
        "delete_institution" => {
            let id = req_i64(args, &["id", "institution_id"])?;
            call_normalized(backend, "delete_institution", json!({ "id": id }))?
        }
        "list_logins" => call_normalized(backend, "list_logins", Value::Null)?,
        "get_login" => {
            let id = req_i64(args, &["id", "login_id"])?;
            call_normalized(backend, "get_login", json!({ "id": id }))?
        }
        "upsert_login" => call_normalized(
            backend,
            "upsert_login",
            Value::Object(strip_keys(args, &["action"])),
        )?,
        "delete_login" => {
            let id = req_i64(args, &["id", "login_id"])?;
            call_normalized(backend, "delete_login", json!({ "id": id }))?
        }
        "list_login_secrets" => {
            let login_id = req_i64(args, &["login_id"])?;
            call_normalized(
                backend,
                "list_login_secrets",
                json!({ "login_id": login_id }),
            )?
        }
        "set_login_secret" => call_normalized(
            backend,
            "set_login_secret",
            Value::Object(strip_keys(args, &["action"])),
        )?,
        "delete_login_secret" => {
            let id = req_i64(args, &["id"])?;
            call_normalized(backend, "delete_login_secret", json!({ "id": id }))?
        }
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_custom_columns<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
) -> Result<DispatchResult, McpBackendError> {
    let (value, undo_token) = match action {
        "list_defs" => call_normalized(
            backend,
            "list_custom_column_defs",
            json!({ "register": opt_str(args, &["register"]) }),
        )?,
        "create_def" => {
            let mut body = strip_keys(args, &["action"]);
            body.entry("sort_order").or_insert(Value::from(0));
            call_normalized(backend, "create_custom_column_def", Value::Object(body))?
        }
        "update_def" => {
            let id = req_i64(args, &["id"])?;
            let list = backend.call_rpc("list_custom_column_defs", Value::Null)?.value;
            let mut merged = find_row_by_id(&list, id, "custom_column_def")?;
            merged.insert(
                "expected_version".to_string(),
                merged.get("version").cloned().unwrap_or(Value::from(1)),
            );
            merge_patch(&mut merged, &strip_keys(args, &["action"]));
            call_normalized(backend, "update_custom_column_def", Value::Object(merged))?
        }
        "delete_def" => {
            let id = req_i64(args, &["id"])?;
            call_normalized(backend, "delete_custom_column_def", json!({ "id": id }))?
        }
        "list_values" => call_normalized(
            backend,
            "list_custom_column_values",
            Value::Object(strip_keys(args, &["action"])),
        )?,
        "set_value" => {
            let mut body = strip_keys(args, &["action"]);
            body.entry("value_text").or_insert(Value::Null);
            call_normalized(backend, "set_custom_column_value", Value::Object(body))?
        }
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_attachments<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
    perms: &McpPermissions,
) -> Result<DispatchResult, McpBackendError> {
    match action {
        "list_meta" => {
            let (value, undo_token) = call_normalized(
                backend,
                "list_attachments_meta",
                Value::Object(strip_keys(args, &["action"])),
            )?;
            Ok(DispatchResult::Standard { value, undo_token })
        }
        "upload" => {
            let mut body = strip_keys(args, &["action"]);
            if let Some(local_path_val) = body.remove("local_path") {
                require_local_paths(backend, perms)?;
                let path_str = local_path_val
                    .as_str()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        McpBackendError::bad_request("invalid_params", "local_path must be non-empty")
                    })?;
                let path = Path::new(path_str);
                let raw = read_local_file_bounded(path, MAX_LOCAL_ATTACHMENT_BYTES)?;
                body.insert("bytes_base64".to_string(), Value::String(encode_base64(&raw)));
                if !body.contains_key("filename") {
                    if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                        body.insert("filename".to_string(), Value::String(name.to_string()));
                    }
                }
            }
            body.entry("notes").or_insert(Value::Null);
            let (value, undo_token) =
                call_normalized(backend, "add_attachment", Value::Object(body))?;
            Ok(DispatchResult::Standard { value, undo_token })
        }
        "read" => {
            let attachment_id = req_i64(args, &["attachment_id", "id"])?;
            let output_path = opt_str(args, &["output_path"])
                .map(str::trim)
                .filter(|s| !s.is_empty());
            if output_path.is_some() {
                require_local_paths(backend, perms)?;
            }
            let meta = backend
                .call_rpc(
                    "get_attachment_meta",
                    json!({ "attachment_id": attachment_id }),
                )?
                .value;
            let mime = meta
                .get("mime_type")
                .and_then(Value::as_str)
                .unwrap_or("application/octet-stream");
            let filename = meta
                .get("filename")
                .and_then(Value::as_str)
                .unwrap_or("attachment");
            let mut byte_len = meta.get("byte_len").and_then(Value::as_u64).unwrap_or(0);
            let uri = format!("caishen://attachments/{attachment_id}");
            let lower_mime = mime.to_ascii_lowercase();
            let is_image = lower_mime.starts_with("image/");

            if output_path.is_some() || is_image || is_text_mime(&lower_mime) {
                let params = if output_path.is_some() {
                    json!({ "attachment_id": attachment_id })
                } else {
                    json!({
                        "attachment_id": attachment_id,
                        "max_bytes": MAX_MCP_ATTACHMENT_RESOURCE_BYTES,
                    })
                };
                let payload = backend.call_rpc("read_attachment_bytes", params)?.value;
                let b64 = payload
                    .get("bytes_base64")
                    .and_then(Value::as_str)
                    .ok_or_else(|| {
                        McpBackendError::internal("attachment payload missing bytes_base64")
                    })?;
                let decoded_bytes = Zeroizing::new(decode_base64(b64).map_err(|_| {
                    McpBackendError::internal("attachment payload contains invalid base64")
                })?);
                byte_len = decoded_bytes.len() as u64;

                if let Some(out_p) = output_path {
                    write_file_atomic_0600(Path::new(out_p), &decoded_bytes)?;
                    return Ok(DispatchResult::Standard {
                        value: json!({
                            "meta": meta,
                            "byte_len": byte_len,
                            "saved_path": out_p,
                        }),
                        undo_token: None,
                    });
                }

                if is_image {
                    let structured = json!({
                        "meta": meta,
                        "byte_len": byte_len,
                        "resource_uri": uri,
                        "delivery": "native_image_block",
                    });
                    let content = vec![
                        json!({
                            "type": "image",
                            "data": b64,
                            "mimeType": mime,
                        }),
                        json!({
                            "type": "text",
                            "text": format!("Image attachment #{attachment_id} ({filename}, {mime}, {byte_len} bytes). Resource URI: {uri}"),
                        }),
                    ];
                    return Ok(DispatchResult::CustomContent {
                        content,
                        structured,
                    });
                }

                if let Ok(utf8) = std::str::from_utf8(&decoded_bytes) {
                    let preview_end = utf8
                        .char_indices()
                        .nth(MAX_INLINE_TEXT_PREVIEW_CHARS)
                        .map(|(idx, _)| idx);
                    let structured = json!({
                        "meta": meta,
                        "byte_len": byte_len,
                        "resource_uri": uri,
                        "truncated": preview_end.is_some(),
                        "delivery": "text_preview",
                    });
                    let content = vec![json!({
                        "type": "text",
                        "text": &utf8[..preview_end.unwrap_or(utf8.len())],
                    })];
                    return Ok(DispatchResult::CustomContent {
                        content,
                        structured,
                    });
                }
            }

            let structured = json!({
                "meta": meta,
                "byte_len": byte_len,
                "resource_uri": uri,
                "delivery": "resource_link",
            });
            let content = vec![
                json!({
                    "type": "resource_link",
                    "uri": uri,
                    "name": filename,
                    "mimeType": mime,
                }),
                json!({
                    "type": "text",
                    "text": format!("Binary attachment #{attachment_id} ({filename}, {mime}, {byte_len} bytes). Read raw bytes via MCP resource URI {uri}."),
                }),
            ];
            Ok(DispatchResult::CustomContent {
                content,
                structured,
            })
        }
        "update_meta" => {
            let id = req_i64(args, &["attachment_id", "id"])?;
            let mut body = strip_keys(args, &["action", "attachment_id", "id"]);
            body.insert("id".to_string(), Value::from(id));
            let (value, undo_token) =
                call_normalized(backend, "update_attachment_meta", Value::Object(body))?;
            Ok(DispatchResult::Standard { value, undo_token })
        }
        "delete" => {
            let attachment_id = req_i64(args, &["attachment_id", "id"])?;
            let (value, undo_token) = call_normalized(
                backend,
                "delete_attachment",
                json!({ "attachment_id": attachment_id }),
            )?;
            Ok(DispatchResult::Standard { value, undo_token })
        }
        _ => unreachable!(),
    }
}

fn dispatch_snapshots<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
) -> Result<DispatchResult, McpBackendError> {
    let (value, undo_token) = match action {
        "list" => call_normalized(backend, "list_snapshots", Value::Null)?,
        "get" | "snapshot_on" => {
            let as_of = opt_str(args, &["as_of"]);
            call_normalized(backend, "snapshot_on", json!({ "as_of": as_of }))?
        }
        "live_net_worth" => {
            if let Some(as_of) = opt_str(args, &["as_of"]).filter(|s| !s.trim().is_empty()) {
                call_normalized(
                    backend,
                    "live_net_worth_as_of",
                    json!({
                        "as_of": as_of,
                        "person_id": opt_i64(args, &["person_id"]),
                        "include_entities": args.get("include_entities").and_then(Value::as_bool),
                    }),
                )?
            } else {
                call_normalized(
                    backend,
                    "live_net_worth",
                    Value::Object(strip_keys(args, &["action"])),
                )?
            }
        }
        "net_worth_overview" => (tool_get_net_worth(backend, args)?, None),
        "snapshot_now" => call_normalized(backend, "snapshot_now", Value::Null)?,
        "revise" => {
            let as_of = match opt_str(args, &["as_of"]) {
                Some(s) if !s.trim().is_empty() => s.trim().to_string(),
                _ => fetch_today(backend)?.to_string(),
            };
            call_normalized(backend, "revise_snapshot", json!({ "as_of": as_of }))?
        }
        "delete" => {
            let id = req_i64(args, &["id"])?;
            call_normalized(backend, "delete_snapshot", json!({ "id": id }))?
        }
        "insert_imported" => call_normalized(
            backend,
            "insert_imported_snapshot",
            Value::Object(strip_keys(args, &["action"])),
        )?,
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_book<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
    ctx: &McpCallContext,
) -> Result<DispatchResult, McpBackendError> {
    let (value, undo_token) = match action {
        "status" => {
            let status = backend.call_rpc("book_status", Value::Null)?.value;
            let today = fetch_today(backend)?;
            let about = backend.call_rpc("get_about_info", Value::Null)?.value;
            (
                json!({
                    "book_status": status,
                    "today": today.to_string(),
                    "about_info": about,
                }),
                None,
            )
        }
        "about" => call_normalized(backend, "get_about_info", Value::Null)?,
        "today" => call_normalized(backend, "today", Value::Null)?,
        "update_settings" => {
            let patch = args
                .get("patch")
                .cloned()
                .unwrap_or_else(|| Value::Object(strip_keys(args, &["action"])));
            call_normalized(backend, "update_book_settings", json!({ "patch": patch }))?
        }
        "set_include_entities" => {
            let include = args
                .get("include")
                .or_else(|| args.get("include_entities"))
                .and_then(Value::as_bool)
                .ok_or_else(|| {
                    McpBackendError::bad_request("invalid_params", "missing include boolean")
                })?;
            call_normalized(backend, "set_include_entities", json!({ "include": include }))?
        }
        "backup" => {
            backend.notify_progress(ctx, 0, Some(2), "starting encrypted backup");
            let val = backend.request_backup()?;
            backend.notify_progress(ctx, 2, Some(2), "encrypted backup complete");
            (val, None)
        }
        "list_backups" => (backend.list_backups()?, None),
        "verify_backup" => {
            // Never allow plaintext passphrase over MCP wire! Only passphrase_file / passphrase_env.
            if args.get("passphrase").is_some() {
                return Err(McpBackendError::bad_request(
                    "plaintext_passphrase_forbidden",
                    "passphrase must never be passed inline; use passphrase_file or passphrase_env",
                ));
            }
            (
                backend.verify_backup(Value::Object(strip_keys(args, &["action"])))?,
                None,
            )
        }
        "compact" => {
            backend.notify_progress(ctx, 0, Some(2), "starting book compaction");
            let val = backend.compact()?;
            backend.notify_progress(ctx, 2, Some(2), "book compaction complete");
            (val, None)
        }
        "health_check" => call_normalized(backend, "book_health_check", Value::Null)?,
        "audit_log" => {
            let mut filter = if let Some(f) = args.get("filter").and_then(Value::as_object) {
                f.clone()
            } else {
                strip_keys(args, &["action"])
            };
            if let Some(act) = filter.remove("filter_action") {
                filter.insert("action".to_string(), act);
            }
            call_normalized(
                backend,
                "list_audit_log",
                json!({ "filter": Value::Object(filter) }),
            )?
        }
        "license" => call_normalized(backend, "get_license_text", Value::Null)?,
        "mcp_info" => call_normalized(backend, "get_mcp_info", Value::Null)?,
        "validate_passphrase" => {
            // Never accept real book passphrases inline on remote host; local/policy check only accepts length/structure.
            call_normalized(
                backend,
                "validate_passphrase",
                Value::Object(strip_keys(args, &["action"])),
            )?
        }
        "list_recent_books" | "open_book" | "create_book" | "lock_book" | "rekey_book" => {
            // Strictly reject any plaintext passphrase wire arguments!
            for forbidden in ["passphrase", "old_passphrase", "new_passphrase", "confirmed"] {
                if args.get(forbidden).is_some() {
                    return Err(McpBackendError::bad_request(
                        "plaintext_passphrase_forbidden",
                        format!(
                            "'{forbidden}' must never be sent as a plaintext MCP argument; use *_file or *_env"
                        ),
                    ));
                }
            }
            (
                backend.local_book_lifecycle(action, Value::Object(strip_keys(args, &["action"])))?,
                None,
            )
        }
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_import<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
    perms: &McpPermissions,
    ctx: &McpCallContext,
) -> Result<DispatchResult, McpBackendError> {
    let (value, undo_token) = match action {
        "preview" => {
            if args.get("path").is_some() {
                require_local_paths(backend, perms)?;
            }
            backend.notify_progress(ctx, 0, Some(2), "parsing spreadsheet workbook");
            let val = backend.preview_import(Value::Object(strip_keys(args, &["action"])))?;
            backend.notify_progress(ctx, 2, Some(2), "spreadsheet import preview ready");
            (val, None)
        }
        "resolve" => (
            backend.resolve_import_plan(Value::Object(strip_keys(args, &["action"])))?,
            None,
        ),
        "commit" => {
            backend.notify_progress(ctx, 0, Some(2), "committing spreadsheet import");
            let val = backend.commit_import_plan(Value::Object(strip_keys(args, &["action"])))?;
            backend.notify_progress(ctx, 2, Some(2), "spreadsheet import committed");
            (val, None)
        }
        "cancel" => {
            let plan_id = req_str(args, &["plan_id"])?;
            (backend.cancel_import_plan(plan_id)?, None)
        }
        "list_reports" => call_normalized(backend, "list_import_reports", Value::Null)?,
        _ => unreachable!(),
    };
    Ok(DispatchResult::Standard { value, undo_token })
}

fn dispatch_export<B: McpBackend>(
    backend: &B,
    action: &str,
    args: &Value,
    perms: &McpPermissions,
) -> Result<DispatchResult, McpBackendError> {
    match action {
        "list_registers" => {
            let (value, undo_token) = call_normalized(backend, "exportable_registers", Value::Null)?;
            Ok(DispatchResult::Standard { value, undo_token })
        }
        "export_csv" => {
            let output_path = opt_str(args, &["output_path"])
                .map(str::trim)
                .filter(|s| !s.is_empty());
            if output_path.is_some() {
                require_local_paths(backend, perms)?;
            }
            let mut body = strip_keys(args, &["action", "output_path"]);
            body.entry("include_secrets").or_insert(Value::Bool(false));
            body.entry("plaintext_confirmed")
                .or_insert(Value::Bool(false));
            let (mut value, undo_token) =
                call_normalized(backend, "export_csv", Value::Object(body))?;
            if let Some(out_p) = output_path {
                let csv_bytes_len = {
                    let csv_str = value.get("csv").and_then(Value::as_str).unwrap_or("");
                    write_file_atomic_0600(Path::new(out_p), csv_str.as_bytes())?;
                    csv_str.len()
                };
                if let Value::Object(ref mut map) = value {
                    map.insert("saved_path".to_string(), Value::String(out_p.to_string()));
                    map.insert("byte_len".to_string(), Value::from(csv_bytes_len));
                    // Avoid echoing huge plaintext CSV if already written to disk!
                    map.remove("csv");
                }
            }
            Ok(DispatchResult::Standard { value, undo_token })
        }
        _ => unreachable!(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detail_patch_preserves_omissions_and_translates_secret_null() {
        let args = json!({
            "action": "set_card_extras",
            "account": { "id": 7 },
            "expected_version": 1,
            "network": "qa-verify-network",
            "pin": null,
            "clear_pin": false,
        });
        let patch =
            account_detail_patch(&args, &["full_number", "expiration", "cvv", "pin"]).unwrap();
        assert_eq!(
            patch,
            json!({
                "account_id": 7,
                "network": "qa-verify-network",
                "pin": null,
                "clear_pin": true,
            })
        );
    }

    #[test]
    fn local_attachment_read_checks_type_and_size() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("qa-verify-attachment.txt");
        fs::write(&path, b"test").unwrap();
        assert_eq!(
            read_local_file_bounded(&path, 4).unwrap().as_slice(),
            b"test"
        );
        assert_eq!(
            read_local_file_bounded(&path, 3).unwrap_err().code,
            "attachment_too_large"
        );
        assert_eq!(
            read_local_file_bounded(dir.path(), 4).unwrap_err().code,
            "invalid_local_path"
        );
        #[cfg(unix)]
        {
            let link = dir.path().join("qa-verify-link.txt");
            std::os::unix::fs::symlink(&path, &link).unwrap();
            assert_eq!(
                read_local_file_bounded(&link, 4).unwrap_err().message,
                "local_path must not be a symlink"
            );
        }
    }
}
