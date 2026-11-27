use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

use caishen_core::{
    about_info, format_minor_units, AccountRow, BookSettingsSummary, Bucket, Date, RegisterFilter,
    Uuid, MAX_UNDO_HISTORY,
};
use serde_json::{json, Map, Value};

use crate::backend::{McpBackend, McpBackendError};
use crate::catalog::{find_tool, list_tools_json, McpToolDef, ToolDispatchKind};
use crate::prompts::{get_prompt, list_prompts_json};
use crate::protocol::{
    negotiate_protocol_version, tool_error, tool_ok, zeroize_secret_json_fields, JsonRpcRequest,
    JsonRpcResponse, ERR_INVALID_PARAMS, ERR_INVALID_REQUEST, ERR_METHOD_NOT_FOUND,
    ERR_PARSE_ERROR, ERR_RESOURCE_NOT_FOUND,
};
use crate::resources::{list_resources_json, read_resource};

struct ZeroizeJsonGuard(Value);

impl Drop for ZeroizeJsonGuard {
    fn drop(&mut self) {
        zeroize_secret_json_fields(&mut self.0);
    }
}

/// Stateful Model Context Protocol (MCP) JSON-RPC 2.0 server wrapping any [`McpBackend`].
pub struct McpServer<B: McpBackend> {
    backend: Arc<B>,
    undo_tokens: Mutex<VecDeque<Uuid>>,
}

impl<B: McpBackend> McpServer<B> {
    pub fn new(backend: Arc<B>) -> Self {
        Self {
            backend,
            undo_tokens: Mutex::new(VecDeque::with_capacity(MAX_UNDO_HISTORY)),
        }
    }

    pub fn backend(&self) -> &Arc<B> {
        &self.backend
    }

    fn record_undo_token(&self, token: Uuid) {
        let mut guard = self
            .undo_tokens
            .lock()
            .expect("mcp undo token lock poisoned");
        while guard.len() >= MAX_UNDO_HISTORY {
            guard.pop_front();
        }
        guard.push_back(token);
    }

    fn pop_last_undo_token(&self) -> Option<Uuid> {
        self.undo_tokens
            .lock()
            .expect("mcp undo token lock poisoned")
            .pop_back()
    }

    /// Parses and handles one raw JSON-RPC 2.0 payload string (single object or batch array).
    ///
    /// Returns `None` when the payload consists solely of JSON-RPC notifications.
    pub fn handle_str(&self, raw: &str) -> Option<String> {
        let parsed: Value = match serde_json::from_str(raw) {
            Ok(v) => v,
            Err(_) => {
                let resp = JsonRpcResponse::err(
                    Value::Null,
                    ERR_PARSE_ERROR,
                    "invalid JSON payload",
                    None,
                );
                return serde_json::to_string(&resp).ok();
            }
        };
        let reply = self.handle_value(parsed)?;
        serde_json::to_string(&reply).ok()
    }

    /// Handles a parsed JSON-RPC 2.0 value (single request, notification, or batch array).
    ///
    /// Incoming secret fields are zeroized before this function returns.
    pub fn handle_value(&self, value: Value) -> Option<Value> {
        let guard = ZeroizeJsonGuard(value);
        match &guard.0 {
            Value::Array(items) => {
                if items.is_empty() {
                    return Some(
                        JsonRpcResponse::err(
                            Value::Null,
                            ERR_INVALID_REQUEST,
                            "empty JSON-RPC batch",
                            None,
                        )
                        .to_value(),
                    );
                }
                let mut responses = Vec::new();
                for item in items {
                    if let Some(resp) = self.handle_single(item) {
                        responses.push(resp.to_value());
                    }
                }
                if responses.is_empty() {
                    None
                } else {
                    Some(Value::Array(responses))
                }
            }
            Value::Object(_) => self.handle_single(&guard.0).map(|r| r.to_value()),
            _ => Some(
                JsonRpcResponse::err(
                    Value::Null,
                    ERR_INVALID_REQUEST,
                    "JSON-RPC payload must be an object or array",
                    None,
                )
                .to_value(),
            ),
        }
    }

    fn handle_single(&self, raw: &Value) -> Option<JsonRpcResponse> {
        let req: JsonRpcRequest = match serde_json::from_value(raw.clone()) {
            Ok(r) => r,
            Err(_) => {
                let id = raw.get("id").cloned().unwrap_or(Value::Null);
                return Some(JsonRpcResponse::err(
                    id,
                    ERR_INVALID_REQUEST,
                    "invalid JSON-RPC 2.0 request object",
                    None,
                ));
            }
        };

        if req.jsonrpc != "2.0" {
            let id = req.id.unwrap_or(Value::Null);
            return Some(JsonRpcResponse::err(
                id,
                ERR_INVALID_REQUEST,
                "jsonrpc field must be \"2.0\"",
                None,
            ));
        }

        // JSON-RPC 2.0 notifications omit `id` and expect no response.
        let id = req.id?;

        let params = req.params.unwrap_or(Value::Null);
        match req.method.as_str() {
            "initialize" => Some(JsonRpcResponse::ok(id, self.handle_initialize(&params))),
            "ping" => Some(JsonRpcResponse::ok(id, json!({}))),
            "logging/setLevel" => Some(JsonRpcResponse::ok(id, json!({}))),
            "tools/list" => Some(JsonRpcResponse::ok(id, list_tools_json())),
            "tools/call" => Some(self.handle_tools_call(id, &params)),
            "resources/list" => Some(JsonRpcResponse::ok(id, list_resources_json())),
            "resources/templates/list" => {
                Some(JsonRpcResponse::ok(id, json!({ "resourceTemplates": [] })))
            }
            "resources/read" => Some(self.handle_resources_read(id, &params)),
            "prompts/list" => Some(JsonRpcResponse::ok(id, list_prompts_json())),
            "prompts/get" => Some(self.handle_prompts_get(id, &params)),
            unknown => Some(JsonRpcResponse::err(
                id,
                ERR_METHOD_NOT_FOUND,
                format!("unknown MCP method: {unknown}"),
                None,
            )),
        }
    }

    fn handle_initialize(&self, params: &Value) -> Value {
        let requested = params.get("protocolVersion").and_then(Value::as_str);
        let negotiated = negotiate_protocol_version(requested);
        let about = about_info();
        json!({
            "protocolVersion": negotiated,
            "capabilities": {
                "tools": { "listChanged": false },
                "resources": { "subscribe": false, "listChanged": false },
                "prompts": { "listChanged": false }
            },
            "serverInfo": {
                "name": about.technical_id,
                "version": about.version
            },
            "instructions": "CaiShen encrypted personal and household ledger. All stored monetary amounts are exact integer minor units (for example USD cents at scale 2). Use get_account_balance for quick balance lookups by name or ID, set_account_balance or confirm_account_unchanged for balance updates, and any domain tool for full ledger control."
        })
    }

    fn handle_resources_read(&self, id: Value, params: &Value) -> JsonRpcResponse {
        let Some(uri) = params.get("uri").and_then(Value::as_str) else {
            return JsonRpcResponse::err(id, ERR_INVALID_PARAMS, "missing resource uri", None);
        };
        match read_resource(self.backend.as_ref(), uri) {
            Ok(val) => JsonRpcResponse::ok(id, val),
            Err(err) if err.status == 404 => JsonRpcResponse::err(
                id,
                ERR_RESOURCE_NOT_FOUND,
                err.message,
                Some(json!({ "uri": uri })),
            ),
            Err(err) => {
                let data = err.to_json();
                JsonRpcResponse::err(id, ERR_INVALID_PARAMS, err.message, Some(data))
            }
        }
    }

    fn handle_prompts_get(&self, id: Value, params: &Value) -> JsonRpcResponse {
        let Some(name) = params.get("name").and_then(Value::as_str) else {
            return JsonRpcResponse::err(id, ERR_INVALID_PARAMS, "missing prompt name", None);
        };
        let prompt_args = params.get("arguments");
        match get_prompt(name, prompt_args) {
            Ok(val) => JsonRpcResponse::ok(id, val),
            Err(err) => {
                let data = err.to_json();
                JsonRpcResponse::err(id, ERR_INVALID_PARAMS, err.message, Some(data))
            }
        }
    }

    fn handle_tools_call(&self, id: Value, params: &Value) -> JsonRpcResponse {
        let Some(tool_name) = params.get("name").and_then(Value::as_str) else {
            return JsonRpcResponse::err(id, ERR_INVALID_PARAMS, "missing tool name", None);
        };
        let Some(def) = find_tool(tool_name) else {
            return JsonRpcResponse::err(
                id,
                ERR_INVALID_PARAMS,
                format!("unknown tool: {tool_name}"),
                None,
            );
        };
        let args = params
            .get("arguments")
            .cloned()
            .unwrap_or_else(|| Value::Object(Map::new()));
        if !args.is_object() && !args.is_null() {
            return JsonRpcResponse::err(
                id,
                ERR_INVALID_PARAMS,
                "tool arguments must be a JSON object",
                None,
            );
        }

        let outcome = match def.kind {
            ToolDispatchKind::Ergonomic => self.dispatch_ergonomic(def.name, &args),
            ToolDispatchKind::Rpc(method) => {
                let rpc_params = match &args {
                    Value::Object(map) if map.is_empty() => Value::Null,
                    other => normalize_rpc_args(def, method, other.clone()),
                };
                self.backend.call_rpc(method, rpc_params).map(|r| {
                    if let Some(tok) = r.undo_token {
                        self.record_undo_token(tok);
                    }
                    (r.value, r.undo_token)
                })
            }
            ToolDispatchKind::Backup => self.backend.request_backup().map(|v| (v, None)),
            ToolDispatchKind::Compact => self.backend.compact().map(|v| (v, None)),
            ToolDispatchKind::PreviewImport => {
                self.backend.preview_import(args).map(|v| (v, None))
            }
        };

        let result_payload = match outcome {
            Ok((val, undo_token)) => tool_ok(val, undo_token),
            Err(err) => tool_error(&err.code, &err.message),
        };
        JsonRpcResponse::ok(id, result_payload)
    }

    fn fetch_today(&self) -> Result<Date, McpBackendError> {
        let val = self.backend.call_rpc("today", Value::Null)?.value;
        if let Some(s) = val.as_str() {
            if let Some(d) = Date::parse_iso(s.trim()) {
                return Ok(d);
            }
        }
        serde_json::from_value::<Date>(val)
            .map_err(|_| McpBackendError::internal("invalid today date returned by backend"))
    }

    fn fetch_settings(&self) -> Result<BookSettingsSummary, McpBackendError> {
        let val = self.backend.call_rpc("book_status", Value::Null)?.value;
        serde_json::from_value(val)
            .map_err(|e| McpBackendError::internal(format!("invalid book_status payload: {e}")))
    }

    fn dispatch_ergonomic(
        &self,
        name: &str,
        args: &Value,
    ) -> Result<(Value, Option<Uuid>), McpBackendError> {
        match name {
            "get_account_balance" => self.tool_get_account_balance(args).map(|v| (v, None)),
            "set_account_balance" => self.tool_set_account_balance(args),
            "confirm_account_unchanged" => self.tool_confirm_account_unchanged(args),
            "get_book_status" => self.tool_get_book_status().map(|v| (v, None)),
            "get_net_worth" => self.tool_get_net_worth(args).map(|v| (v, None)),
            "get_budget" => self.tool_get_budget(args).map(|v| (v, None)),
            "get_contributions" => self.tool_get_contributions(args).map(|v| (v, None)),
            "undo_last_edit" => self.tool_undo_last_edit(args).map(|v| (v, None)),
            _ => Err(McpBackendError::not_found(
                "unknown_tool",
                format!("unknown ergonomic tool: {name}"),
            )),
        }
    }

    fn tool_get_account_balance(&self, args: &Value) -> Result<Value, McpBackendError> {
        let account_id = args.get("account_id").and_then(Value::as_i64);
        let name_query = args
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_ascii_lowercase);
        let kind_filter = args
            .get("kind")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let person_id = args.get("person_id").and_then(Value::as_i64);
        let include_closed = args
            .get("include_closed")
            .and_then(Value::as_bool)
            .unwrap_or(false);

        let settings = self.fetch_settings()?;
        let filter = RegisterFilter {
            person_id,
            include_closed,
            kinds: kind_filter.map(|k| vec![k]),
            ..Default::default()
        };
        let raw = self
            .backend
            .call_rpc(
                "list_accounts",
                serde_json::to_value(&filter)
                    .map_err(|e| McpBackendError::internal(e.to_string()))?,
            )?
            .value;
        let rows: Vec<AccountRow> = serde_json::from_value(
            raw.get("rows").cloned().unwrap_or_else(|| Value::Array(vec![])),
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

    fn resolve_account_for_edit(&self, account_id: i64) -> Result<AccountRow, McpBackendError> {
        let val = self
            .backend
            .call_rpc("get_account", json!({ "account_id": account_id }))?
            .value;
        serde_json::from_value(val)
            .map_err(|e| McpBackendError::internal(format!("invalid account row: {e}")))
    }

    fn tool_set_account_balance(
        &self,
        args: &Value,
    ) -> Result<(Value, Option<Uuid>), McpBackendError> {
        let account_id = args
            .get("account_id")
            .and_then(Value::as_i64)
            .ok_or_else(|| McpBackendError::bad_request("invalid_params", "missing account_id"))?;
        let account = self.resolve_account_for_edit(account_id)?;

        let expected_version = args
            .get("expected_version")
            .and_then(Value::as_i64)
            .unwrap_or(account.version);

        let idempotency_key = match args.get("idempotency_key").and_then(Value::as_str) {
            Some(s) => Uuid::parse_str(s.trim()).map_err(|_| {
                McpBackendError::bad_request("invalid_params", "idempotency_key must be a valid UUID")
            })?,
            None => Uuid::new_v4(),
        };

        let as_of = match args.get("as_of").and_then(Value::as_str) {
            Some(raw) if !raw.trim().is_empty() => Date::parse_iso(raw.trim()).ok_or_else(|| {
                McpBackendError::bad_request(
                    "invalid_constraint",
                    "as_of must be an ISO date string YYYY-MM-DD",
                )
            })?,
            _ => self.fetch_today()?,
        };

        let amount_minor: Option<i64> = if let Some(input_str) =
            args.get("amount_input").and_then(Value::as_str)
        {
            let trimmed = input_str.trim();
            if trimmed.is_empty() {
                None
            } else {
                let parsed = self
                    .backend
                    .call_rpc(
                        "parse_money_input",
                        json!({ "input": trimmed, "scale": account.currency_scale }),
                    )?
                    .value;
                let minor_str = parsed.get("minor").and_then(Value::as_str).ok_or_else(|| {
                    McpBackendError::bad_request("invalid_money", "failed to parse amount_input")
                })?;
                let minor = minor_str.parse::<i64>().map_err(|_| {
                    McpBackendError::bad_request("invalid_money", "parsed minor units out of i64 range")
                })?;
                Some(minor)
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

        let as_of_json = serde_json::to_value(as_of)
            .map_err(|e| McpBackendError::internal(e.to_string()))?;
        let edit = if let Some(correction_of) = args.get("correction_of").and_then(Value::as_i64) {
            json!({
                "Correct": {
                    "amount": amount_minor,
                    "as_of": as_of_json,
                    "correction_of": correction_of,
                }
            })
        } else {
            json!({
                "Set": {
                    "amount": amount_minor,
                    "as_of": as_of_json,
                }
            })
        };

        let res = self.backend.call_rpc(
            "save_balance_full",
            json!({
                "account_id": account_id,
                "expected_version": expected_version,
                "idempotency_key": idempotency_key.to_string(),
                "edit": edit,
            }),
        )?;
        if let Some(tok) = res.undo_token {
            self.record_undo_token(tok);
        }
        Ok((res.value, res.undo_token))
    }

    fn tool_confirm_account_unchanged(
        &self,
        args: &Value,
    ) -> Result<(Value, Option<Uuid>), McpBackendError> {
        let account_id = args
            .get("account_id")
            .and_then(Value::as_i64)
            .ok_or_else(|| McpBackendError::bad_request("invalid_params", "missing account_id"))?;
        let expected_version = match args.get("expected_version").and_then(Value::as_i64) {
            Some(v) => v,
            None => self.resolve_account_for_edit(account_id)?.version,
        };
        let idempotency_key = match args.get("idempotency_key").and_then(Value::as_str) {
            Some(s) => Uuid::parse_str(s.trim()).map_err(|_| {
                McpBackendError::bad_request("invalid_params", "idempotency_key must be a valid UUID")
            })?,
            None => Uuid::new_v4(),
        };

        let res = self.backend.call_rpc(
            "save_balance_full",
            json!({
                "account_id": account_id,
                "expected_version": expected_version,
                "idempotency_key": idempotency_key.to_string(),
                "edit": "ConfirmUnchanged",
            }),
        )?;
        if let Some(tok) = res.undo_token {
            self.record_undo_token(tok);
        }
        Ok((res.value, res.undo_token))
    }

    fn tool_get_book_status(&self) -> Result<Value, McpBackendError> {
        let status = self.backend.call_rpc("book_status", Value::Null)?.value;
        let today = self.fetch_today()?;
        let about = self.backend.call_rpc("get_about_info", Value::Null)?.value;
        Ok(json!({
            "book_status": status,
            "today": today.to_string(),
            "about_info": about,
        }))
    }

    fn tool_get_net_worth(&self, args: &Value) -> Result<Value, McpBackendError> {
        let settings = self.fetch_settings()?;
        let mut overview = self
            .backend
            .call_rpc("net_worth_overview", args.clone())?
            .value;
        let net_minor = overview
            .pointer("/live/total_minor")
            .and_then(Value::as_i64);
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

    fn tool_get_budget(&self, args: &Value) -> Result<Value, McpBackendError> {
        let today = self.fetch_today()?;
        let year = args
            .get("year")
            .and_then(Value::as_i64)
            .unwrap_or_else(|| i64::from(today.year()));
        let month = args
            .get("month")
            .and_then(Value::as_i64)
            .unwrap_or_else(|| i64::from(today.month()));
        Ok(self
            .backend
            .call_rpc("get_budget_view", json!({ "year": year, "month": month }))?
            .value)
    }

    fn tool_get_contributions(&self, args: &Value) -> Result<Value, McpBackendError> {
        let today = self.fetch_today()?;
        let tax_year = args
            .get("tax_year")
            .and_then(Value::as_i64)
            .unwrap_or_else(|| i64::from(today.year()));
        Ok(self
            .backend
            .call_rpc("contributions_overview", json!({ "tax_year": tax_year }))?
            .value)
    }

    fn tool_undo_last_edit(&self, args: &Value) -> Result<Value, McpBackendError> {
        let token_str = match args.get("undo_token").and_then(Value::as_str) {
            Some(s) if !s.trim().is_empty() => s.trim().to_string(),
            _ => match self.pop_last_undo_token() {
                Some(tok) => tok.to_string(),
                None => {
                    return Ok(json!({
                        "outcome": "Empty",
                        "message": "no undo token recorded in this MCP session",
                    }));
                }
            },
        };
        Ok(self
            .backend
            .call_rpc("undo_edit_full", json!({ "undo_token": token_str }))?
            .value)
    }
}

fn schema_allows_null(prop_schema: &Value) -> bool {
    match prop_schema.get("type") {
        Some(Value::String(t)) => t == "null",
        Some(Value::Array(types)) => types.iter().any(|t| t.as_str() == Some("null")),
        _ => false,
    }
}

fn is_struct_date_key(key: &str) -> bool {
    matches!(
        key,
        "as_of"
            | "paid_on"
            | "due_date"
            | "hired_on"
            | "ended_on"
            | "acquired_on"
            | "closed_on"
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
            | "rate_lock_ends_on"
            | "prepaid_through"
            | "received_on"
            | "next_expiration_on"
            | "end_date"
            | "ends_on"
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
    )
}

fn normalize_dates_and_buckets(val: &mut Value, keep_top_as_of_string: bool, depth: usize) {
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

/// Normalizes MCP caller arguments before forwarding to `caishen-host` RPC deserialization:
/// - Fills omitted optional nullable schema properties with `null` (and omitted optional booleans
///   such as `RegisterFilter::include_closed` with `false`) so AI assistants never have to spell
///   out dozens of `null` fields.
/// - Converts ISO `YYYY-MM-DD` date strings into `caishen_core::Date` struct JSON for struct-typed
///   RPC parameters while keeping `opt_date`-parsed `as_of` parameters as ISO strings.
/// - Accepts both snake_case (`real_estate`) and PascalCase (`RealEstate`) bucket names.
fn normalize_rpc_args(def: &McpToolDef, method: &str, mut args: Value) -> Value {
    if let (Some(obj), Some(props)) = (
        args.as_object_mut(),
        def.input_schema.get("properties").and_then(Value::as_object),
    ) {
        let required: Vec<&str> = def
            .input_schema
            .get("required")
            .and_then(Value::as_array)
            .map(|arr| arr.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();

        for (key, prop_schema) in props {
            if obj.contains_key(key)
                || matches!(
                    key.as_str(),
                    "expected_cell_version" | "expected_record_version"
                )
            {
                continue;
            }
            if schema_allows_null(prop_schema) {
                obj.insert(key.clone(), Value::Null);
            } else if !required.contains(&key.as_str())
                && key == "include_closed"
                && prop_schema.get("type").and_then(Value::as_str) == Some("boolean")
            {
                obj.insert(key.clone(), Value::Bool(false));
            }
        }
    }
    normalize_dates_and_buckets(&mut args, uses_iso_string_as_of(method), 0);
    args
}
