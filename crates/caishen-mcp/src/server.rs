use std::collections::VecDeque;
use std::sync::{Arc, Mutex, OnceLock, RwLock};

use caishen_core::{about_info, Uuid, MAX_UNDO_HISTORY};
use serde_json::{json, Map, Value};
use zeroize::Zeroizing;

use crate::backend::{McpBackend, McpCallContext};
use crate::catalog::{check_tool_call_policy, find_tool, list_tools_json_for_transport};
use crate::dispatch::{dispatch_tool, DispatchResult};
use crate::permissions::{McpPermissions, McpScope, ToolsetProfile};
use crate::prompts::{complete_argument, get_prompt, list_prompts_json};
use crate::protocol::{
    negotiate_protocol_version, tool_error, JsonRpcResponse, ZeroizeJsonGuard, ERR_INVALID_PARAMS,
    ERR_INVALID_REQUEST, ERR_METHOD_NOT_FOUND, ERR_PARSE_ERROR, ERR_RESOURCE_NOT_FOUND,
};
use crate::resources::{list_resource_templates_json, list_resources_json, read_resource};

pub const MAX_JSONRPC_BATCH_SIZE: usize = 64;

static EMPTY_OBJECT: OnceLock<Value> = OnceLock::new();

/// Stateful Model Context Protocol (MCP) JSON-RPC 2.0 server wrapping any [`McpBackend`].
///
/// Enforces [`McpPermissions`] on every `tools/list`, `tools/call`, `resources/read`, and
/// `completion/complete` call, and supports dynamic toolset switching (`enable_toolset`) emitting
/// `notifications/tools/list_changed`.
pub struct McpServer<B: McpBackend> {
    backend: Arc<B>,
    permissions: McpPermissions,
    active_toolset: RwLock<ToolsetProfile>,
    undo_tokens: Mutex<VecDeque<Uuid>>,
    pending_notifications: Mutex<Vec<Value>>,
}

impl<B: McpBackend> McpServer<B> {
    /// Creates an [`McpServer`] using the default `core` toolset and safe-by-default permissions
    /// (`ledger:read` + `ledger:write`; `ledger:secrets`, `ledger:delete`, and `ledger:admin` OFF).
    pub fn new(backend: Arc<B>) -> Self {
        Self::with_config(
            backend,
            ToolsetProfile::Core,
            McpPermissions::default_safe(),
        )
    }

    /// Creates an [`McpServer`] with explicit initial [`ToolsetProfile`] and [`McpPermissions`].
    pub fn with_config(
        backend: Arc<B>,
        initial_toolset: ToolsetProfile,
        permissions: McpPermissions,
    ) -> Self {
        let effective_toolset = if permissions.allows_toolset(initial_toolset) {
            initial_toolset
        } else if permissions.allows_toolset(ToolsetProfile::Readonly) {
            ToolsetProfile::Readonly
        } else if permissions.allows_toolset(ToolsetProfile::Daily) {
            ToolsetProfile::Daily
        } else {
            ToolsetProfile::Core
        };
        Self {
            backend,
            permissions,
            active_toolset: RwLock::new(effective_toolset),
            undo_tokens: Mutex::new(VecDeque::with_capacity(MAX_UNDO_HISTORY)),
            pending_notifications: Mutex::new(Vec::new()),
        }
    }

    pub fn backend(&self) -> &Arc<B> {
        &self.backend
    }

    pub fn permissions(&self) -> &McpPermissions {
        &self.permissions
    }

    pub fn active_toolset(&self) -> ToolsetProfile {
        *self
            .active_toolset
            .read()
            .expect("mcp active_toolset lock poisoned")
    }

    /// Drains any server-initiated JSON-RPC notifications queued during the last call (such as
    /// `notifications/tools/list_changed`).
    pub fn take_pending_notifications(&self) -> Vec<Value> {
        let mut guard = self
            .pending_notifications
            .lock()
            .expect("mcp notifications lock poisoned");
        std::mem::take(&mut *guard)
    }

    fn queue_notification(&self, notif: Value) {
        self.pending_notifications
            .lock()
            .expect("mcp notifications lock poisoned")
            .push(notif);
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
        let reply = ZeroizeJsonGuard(self.handle_value(parsed)?);
        serde_json::to_string(&*reply).ok()
    }

    /// Handles a JSON-RPC payload and zeroizes the serialized reply when it is dropped.
    pub fn handle_str_zeroizing(&self, raw: &str) -> Option<Zeroizing<String>> {
        self.handle_str(raw).map(Zeroizing::new)
    }

    /// Handles a parsed JSON-RPC 2.0 value using an empty default [`McpCallContext`].
    pub fn handle_value(&self, value: Value) -> Option<Value> {
        self.handle_value_with_context(value, &McpCallContext::default())
    }

    /// Handles a parsed JSON-RPC 2.0 value with explicit actor/session [`McpCallContext`].
    ///
    /// Incoming secret fields are zeroized before this function returns.
    pub fn handle_value_with_context(&self, value: Value, ctx: &McpCallContext) -> Option<Value> {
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
                        .into_value(),
                    );
                }
                if items.len() > MAX_JSONRPC_BATCH_SIZE {
                    return Some(
                        JsonRpcResponse::err(
                            Value::Null,
                            ERR_INVALID_REQUEST,
                            format!("JSON-RPC batch exceeds maximum of {MAX_JSONRPC_BATCH_SIZE} requests"),
                            None,
                        )
                        .into_value(),
                    );
                }
                let mut responses = Vec::new();
                for item in items {
                    if let Some(resp) = self.handle_single(item, ctx) {
                        responses.push(resp.into_value());
                    }
                }
                if responses.is_empty() {
                    None
                } else {
                    Some(Value::Array(responses))
                }
            }
            Value::Object(_) => self
                .handle_single(&guard, ctx)
                .map(JsonRpcResponse::into_value),
            _ => Some(
                JsonRpcResponse::err(
                    Value::Null,
                    ERR_INVALID_REQUEST,
                    "JSON-RPC payload must be an object or array",
                    None,
                )
                .into_value(),
            ),
        }
    }

    fn handle_single(&self, raw: &Value, ctx: &McpCallContext) -> Option<JsonRpcResponse> {
        let Some(obj) = raw.as_object() else {
            return Some(JsonRpcResponse::err(
                Value::Null,
                ERR_INVALID_REQUEST,
                "invalid JSON-RPC 2.0 request object",
                None,
            ));
        };

        if obj.get("jsonrpc").and_then(Value::as_str) != Some("2.0") {
            return Some(JsonRpcResponse::err(
                obj.get("id").cloned().unwrap_or(Value::Null),
                ERR_INVALID_REQUEST,
                "jsonrpc field must be \"2.0\"",
                None,
            ));
        }

        let Some(method) = obj.get("method").and_then(Value::as_str) else {
            return Some(JsonRpcResponse::err(
                obj.get("id").cloned().unwrap_or(Value::Null),
                ERR_INVALID_REQUEST,
                "invalid JSON-RPC 2.0 request object",
                None,
            ));
        };

        // Preserve notification handling for both omitted and explicitly null IDs.
        let id = obj.get("id").filter(|v| !v.is_null()).cloned()?;
        let params = obj.get("params").unwrap_or(&Value::Null);
        let progress_token = params.pointer("/_meta/progressToken").cloned();
        let call_ctx = McpCallContext {
            actor_token_id: ctx.actor_token_id.clone(),
            mcp_session_id: ctx.mcp_session_id.clone(),
            progress_token,
        };

        match method {
            "initialize" => Some(JsonRpcResponse::ok(id, self.handle_initialize(params))),
            "ping" => Some(JsonRpcResponse::ok(id, json!({}))),
            "logging/setLevel" => Some(JsonRpcResponse::ok(id, json!({}))),
            "tools/list" => Some(JsonRpcResponse::ok(
                id,
                list_tools_json_for_transport(
                    self.active_toolset(),
                    &self.permissions,
                    self.backend.is_local_stdio(),
                ),
            )),
            "tools/call" => Some(self.handle_tools_call(id, params, &call_ctx)),
            "resources/list" => Some(JsonRpcResponse::ok(id, list_resources_json())),
            "resources/templates/list" => {
                Some(JsonRpcResponse::ok(id, list_resource_templates_json()))
            }
            "resources/read" => Some(self.handle_resources_read(id, params)),
            "prompts/list" => Some(JsonRpcResponse::ok(id, list_prompts_json())),
            "prompts/get" => Some(self.handle_prompts_get(id, params)),
            "completion/complete" => Some(self.handle_completion_complete(id, params)),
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
        let scopes = self.permissions.to_scope_strings().join(", ");
        json!({
            "protocolVersion": negotiated,
            "capabilities": {
                "tools": { "listChanged": true },
                "resources": { "subscribe": false, "listChanged": false },
                "prompts": { "listChanged": false },
                "completions": {}
            },
            "serverInfo": {
                "name": about.technical_id,
                "version": about.version
            },
            "instructions": format!(
                "CaiShen encrypted household ledger (active toolset: {}; granted scopes: {}). All stored monetary amounts are exact integer minor units; tools also accept human-friendly amount_input strings and ISO YYYY-MM-DD dates. Start with household_briefing or get_account_balance. Destructive deletes require ledger:delete and secret reveals require ledger:secrets.",
                self.active_toolset().as_str(),
                scopes,
            )
        })
    }

    fn handle_resources_read(&self, id: Value, params: &Value) -> JsonRpcResponse {
        if let Err(err) = self.permissions.check(McpScope::LedgerRead) {
            let data = err.to_json();
            return JsonRpcResponse::err(id, ERR_INVALID_REQUEST, err.message, Some(data));
        }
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

    fn handle_completion_complete(&self, id: Value, params: &Value) -> JsonRpcResponse {
        if let Err(err) = self.permissions.check(McpScope::LedgerRead) {
            let data = err.to_json();
            return JsonRpcResponse::err(id, ERR_INVALID_REQUEST, err.message, Some(data));
        }
        let Some(arg_obj) = params.get("argument").and_then(Value::as_object) else {
            return JsonRpcResponse::err(id, ERR_INVALID_PARAMS, "missing argument object", None);
        };
        let Some(arg_name) = arg_obj.get("name").and_then(Value::as_str) else {
            return JsonRpcResponse::err(id, ERR_INVALID_PARAMS, "missing argument.name", None);
        };
        let prefix = arg_obj.get("value").and_then(Value::as_str).unwrap_or("");
        match complete_argument(self.backend.as_ref(), arg_name, prefix) {
            Ok(val) => JsonRpcResponse::ok(id, val),
            Err(err) => {
                let data = err.to_json();
                JsonRpcResponse::err(id, ERR_INVALID_PARAMS, err.message, Some(data))
            }
        }
    }

    fn handle_tools_call(
        &self,
        id: Value,
        params: &Value,
        ctx: &McpCallContext,
    ) -> JsonRpcResponse {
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
        let args = match params.get("arguments") {
            None | Some(Value::Null) => EMPTY_OBJECT.get_or_init(|| Value::Object(Map::new())),
            Some(value @ Value::Object(_)) => value,
            Some(_) => {
                return JsonRpcResponse::err(
                    id,
                    ERR_INVALID_PARAMS,
                    "tool arguments must be a JSON object",
                    None,
                );
            }
        };

        let is_local_stdio = self.backend.is_local_stdio();
        if let Err(err) = check_tool_call_policy(
            def,
            self.active_toolset(),
            args,
            &self.permissions,
            is_local_stdio,
        ) {
            return JsonRpcResponse::ok(id, tool_error(&err.code, &err.message));
        }

        let outcome = dispatch_tool(
            self.backend.as_ref(),
            def,
            args,
            &self.permissions,
            ctx,
            || self.pop_last_undo_token(),
            |profile| {
                list_tools_json_for_transport(profile, &self.permissions, is_local_stdio)
                    .get("tools")
                    .and_then(Value::as_array)
                    .map_or(0, Vec::len)
            },
        );

        let result_payload = match outcome {
            Ok(DispatchResult::Standard { value, undo_token }) => {
                if let Some(tok) = undo_token {
                    self.record_undo_token(tok);
                }
                DispatchResult::Standard { value, undo_token }.into_tool_result()
            }
            Ok(DispatchResult::CustomContent {
                content,
                structured,
            }) => DispatchResult::CustomContent {
                content,
                structured,
            }
            .into_tool_result(),
            Ok(DispatchResult::SwitchToolset {
                profile,
                tool_count,
            }) => {
                *self
                    .active_toolset
                    .write()
                    .expect("mcp active_toolset lock poisoned") = profile;
                self.queue_notification(json!({
                    "jsonrpc": "2.0",
                    "method": "notifications/tools/list_changed"
                }));
                DispatchResult::SwitchToolset {
                    profile,
                    tool_count,
                }
                .into_tool_result()
            }
            Err(err) => tool_error(&err.code, &err.message),
        };
        JsonRpcResponse::ok(id, result_payload)
    }
}
