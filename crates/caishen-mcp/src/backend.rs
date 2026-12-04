use std::fmt;

use caishen_core::Uuid;
use caishen_remote::{Client, RemoteError};
use serde_json::{json, Value};

/// Per-call actor & session context propagated from MCP transport to backend audit logging and
/// progress notifications.
#[derive(Debug, Clone, Default)]
pub struct McpCallContext {
    /// Non-secret bearer token identifier recorded in `audit_log.actor_token_id`.
    pub actor_token_id: Option<String>,
    /// Opaque MCP session identifier recorded in `audit_log.mcp_session_id`.
    pub mcp_session_id: Option<String>,
    /// Client-supplied `_meta.progressToken` echoed back in progress notifications.
    pub progress_token: Option<Value>,
}

/// Result returned by [`McpBackend::call_rpc`].
#[derive(Debug, Clone)]
pub struct McpCallResult {
    /// JSON-RPC `result` payload forwarded to the MCP client.
    pub value: Value,
    /// Opaque undo token emitted by mutating RPCs, surfaced to the client as `undo_token`.
    pub undo_token: Option<Uuid>,
}

/// Sanitized backend error surfaced cleanly as an MCP error result (never leaking secrets).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct McpBackendError {
    /// HTTP-style status used to pick the JSON-RPC error code and MCP `isError` shape.
    pub status: u16,
    /// Stable machine-readable error code (snake_case).
    pub code: String,
    /// Human-readable, already-sanitized message.
    pub message: String,
}

impl McpBackendError {
    /// Builds an error with an explicit status, machine-readable code, and message.
    pub fn new(status: u16, code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            status,
            code: code.into(),
            message: message.into(),
        }
    }

    /// `400 Bad Request` (malformed arguments or a rejected request).
    pub fn bad_request(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new(400, code, message)
    }

    /// `403 Forbidden` (scope or policy denial).
    pub fn forbidden(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new(403, code, message)
    }

    /// `404 Not Found` (unknown entity, tool, or resource).
    pub fn not_found(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new(404, code, message)
    }

    /// `501 Not Implemented` (operation not available on this transport or backend).
    pub fn unsupported(message: impl Into<String>) -> Self {
        Self::new(501, "unsupported", message)
    }

    /// `500 Internal Server Error`.
    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(500, "internal", message)
    }

    /// Renders the `{ code, message }` payload embedded in MCP tool error results.
    pub fn to_json(&self) -> Value {
        json!({
            "code": self.code,
            "message": self.message,
        })
    }
}

impl fmt::Display for McpBackendError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for McpBackendError {}

/// Transport-agnostic ledger backend powering [`crate::McpServer`].
///
/// Implemented for both local/hosted `Book` handles (inside `caishen-host`) and remote HTTPS
/// `caishen_remote::Client` sessions ([`RemoteMcpBackend`]).
pub trait McpBackend: Send + Sync {
    /// Invokes any CaiShen host RPC method with JSON parameters.
    fn call_rpc(&self, method: &str, params: Value) -> Result<McpCallResult, McpBackendError>;

    /// Requests a server-side encrypted backup into the configured backup directory.
    /// Never accepts a client-supplied destination path.
    fn request_backup(&self) -> Result<Value, McpBackendError>;

    /// Lists encrypted backups in the configured backup directory.
    fn list_backups(&self) -> Result<Value, McpBackendError> {
        self.call_rpc("list_backups", Value::Null).map(|r| r.value)
    }

    /// Verifies an encrypted backup inside the configured backup directory (passphrase read
    /// strictly from file/env on local stdio, never plaintext wire args on hosted HTTP).
    fn verify_backup(&self, params: Value) -> Result<Value, McpBackendError> {
        self.call_rpc("verify_backup", params).map(|r| r.value)
    }

    /// Runs maintenance compaction on the open encrypted book.
    fn compact(&self) -> Result<Value, McpBackendError>;

    /// Previews a spreadsheet import (`.xlsx` or `.ods`) and stores the full unredacted plan in
    /// the bounded server-side zeroized import session store, returning `{ plan_id, plan, ... }`.
    fn preview_import(&self, params: Value) -> Result<Value, McpBackendError> {
        self.call_rpc("preview_import", params).map(|r| r.value)
    }

    /// Applies explicit kind / currency scale / drop / login conflict resolutions to a server-side
    /// import plan identified by `plan_id`.
    fn resolve_import_plan(&self, params: Value) -> Result<Value, McpBackendError> {
        self.call_rpc("resolve_import_plan", params)
            .map(|r| r.value)
    }

    /// Commits a server-side import plan identified by `plan_id` and zeroizes the stored plan.
    fn commit_import_plan(&self, params: Value) -> Result<Value, McpBackendError> {
        self.call_rpc("commit_import_plan", params).map(|r| r.value)
    }

    /// Cancels and zeroizes a server-side import plan identified by `plan_id`.
    fn cancel_import_plan(&self, plan_id: &str) -> Result<Value, McpBackendError> {
        self.call_rpc("cancel_import_plan", json!({ "plan_id": plan_id }))
            .map(|r| r.value)
    }

    /// Lists server-side undo history metadata (opaque tokens & account IDs, never secrets).
    fn list_undo_history(&self) -> Result<Value, McpBackendError> {
        self.call_rpc("list_undo_history", Value::Null)
            .map(|r| r.value)
    }

    /// Executes local-stdio-only book lifecycle operations (`list_recent_books`, `open_book`,
    /// `create_book`, `lock_book`, `rekey_book`), reading passphrases strictly from file or env.
    fn local_book_lifecycle(&self, action: &str, _params: Value) -> Result<Value, McpBackendError> {
        Err(McpBackendError::forbidden(
            "local_stdio_only",
            format!("book lifecycle action '{action}' is only supported in local stdio mode"),
        ))
    }

    /// Returns `true` when backed by a local stdio process (as opposed to hosted HTTP or remote).
    fn is_local_stdio(&self) -> bool {
        false
    }

    /// Records a non-secret encrypted `audit_log` entry for an MCP write or `reveal_secret` call.
    fn record_audit_event(
        &self,
        _ctx: &McpCallContext,
        _tool_name: &str,
        _entity_table: &str,
        _record_id: Option<&str>,
        _action: &str,
        _summary: &str,
    ) {
    }

    /// Emits an optional progress notification during long-running operations (backup/compact/import).
    fn notify_progress(
        &self,
        _ctx: &McpCallContext,
        _progress: u64,
        _total: Option<u64>,
        _message: &str,
    ) {
    }
}

/// [`McpBackend`] backed by a connected HTTPS [`caishen_remote::Client`].
#[derive(Clone)]
pub struct RemoteMcpBackend {
    client: Client,
}

impl fmt::Debug for RemoteMcpBackend {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RemoteMcpBackend")
            .field("url", &self.client.url())
            .finish()
    }
}

impl RemoteMcpBackend {
    /// Wraps an already-connected HTTPS [`Client`].
    pub fn new(client: Client) -> Self {
        Self { client }
    }

    /// Borrows the underlying HTTPS client (used for transport-level capability checks).
    pub fn client(&self) -> &Client {
        &self.client
    }
}

/// Non-standard status used for a rejected server TLS certificate (nginx's "SSL Certificate
/// Error"), kept distinct from `400` so callers can tell pinning failures from bad requests.
const STATUS_UNTRUSTED_CERTIFICATE: u16 = 495;

fn map_remote_err(err: RemoteError) -> McpBackendError {
    match err {
        RemoteError::InsecureScheme => {
            McpBackendError::new(400, "insecure_scheme", "endpoint URL must use https")
        }
        RemoteError::UntrustedCertificate => McpBackendError::new(
            STATUS_UNTRUSTED_CERTIFICATE,
            "untrusted_certificate",
            "server TLS certificate is not trusted",
        ),
        RemoteError::RedirectRefused => {
            McpBackendError::new(400, "redirect_refused", "HTTP redirects are refused")
        }
        RemoteError::Unauthorized => {
            McpBackendError::new(401, "unauthorized", "bearer token rejected by host")
        }
        RemoteError::RateLimited { retry_after_secs } => McpBackendError::new(
            429,
            "rate_limited",
            match retry_after_secs {
                Some(secs) => format!("rate limit exceeded; retry after {secs}s"),
                None => "rate limit exceeded; try again later".to_string(),
            },
        ),
        RemoteError::Disconnected => {
            McpBackendError::new(503, "disconnected", "no route to household server")
        }
        RemoteError::SchemaMismatch {
            client_version,
            book_version,
            upgrade_side,
        } => McpBackendError::new(
            409,
            "schema_mismatch",
            format!(
                "schema mismatch: client v{client_version}, book v{book_version} (upgrade {upgrade_side:?})"
            ),
        ),
        RemoteError::Book(book_err) => {
            let msg = book_err.to_string();
            let (status, code) = match book_err {
                caishen_core::BookError::Locked => (423, "locked"),
                caishen_core::BookError::BookBusy => (423, "book_busy"),
                caishen_core::BookError::Conflict => (409, "conflict"),
                caishen_core::BookError::PersonInUse => (409, "person_in_use"),
                caishen_core::BookError::SecretFieldNotFilterable => {
                    (400, "secret_field_not_filterable")
                }
                caishen_core::BookError::InvalidConstraint(_) => (400, "invalid_constraint"),
                caishen_core::BookError::Money(_) => (400, "invalid_money"),
                caishen_core::BookError::ImportBlockedUnclassified => {
                    (409, "import_blocked_unclassified")
                }
                caishen_core::BookError::ImportBlockedConflict => (409, "import_blocked_conflict"),
                caishen_core::BookError::ImportAlreadyPopulated => {
                    (409, "import_already_populated")
                }
                caishen_core::BookError::ImportParse(_) => (400, "import_parse"),
                caishen_core::BookError::WrongPassphrase => (401, "wrong_passphrase"),
                caishen_core::BookError::LossNotAcknowledged => (400, "loss_not_acknowledged"),
                caishen_core::BookError::Passphrase(_) => (400, "passphrase_invalid"),
                caishen_core::BookError::Migration(_) => (500, "migration"),
                caishen_core::BookError::Other(ref d) if d.contains("not found") => {
                    (404, "not_found")
                }
                caishen_core::BookError::Other(_) => (500, "book_error"),
            };
            McpBackendError::new(status, code, msg)
        }
        RemoteError::Transport(detail) => McpBackendError::new(502, "transport_error", detail),
    }
}

impl McpBackend for RemoteMcpBackend {
    fn call_rpc(&self, method: &str, params: Value) -> Result<McpCallResult, McpBackendError> {
        let (value, undo_token) = self
            .client
            .rpc_with_undo::<Value>(method, params)
            .map_err(map_remote_err)?;
        Ok(McpCallResult { value, undo_token })
    }

    fn request_backup(&self) -> Result<Value, McpBackendError> {
        self.client.request_backup().map_err(map_remote_err)?;
        Ok(json!({ "backup_completed": true }))
    }

    fn compact(&self) -> Result<Value, McpBackendError> {
        self.client.request_compact().map_err(map_remote_err)
    }

    fn preview_import(&self, params: Value) -> Result<Value, McpBackendError> {
        self.call_rpc("preview_import", params).map(|r| r.value)
    }
}
