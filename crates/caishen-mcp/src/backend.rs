use std::fmt;

use caishen_core::Uuid;
use caishen_remote::{Client, RemoteError};
use serde_json::{json, Value};

/// Result returned by [`McpBackend::call_rpc`].
#[derive(Debug, Clone)]
pub struct McpCallResult {
    pub value: Value,
    pub undo_token: Option<Uuid>,
}

/// Sanitized backend error surfaced cleanly as an MCP error result (never leaking secrets).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct McpBackendError {
    pub status: u16,
    pub code: String,
    pub message: String,
}

impl McpBackendError {
    pub fn new(status: u16, code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            status,
            code: code.into(),
            message: message.into(),
        }
    }

    pub fn bad_request(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new(400, code, message)
    }

    pub fn not_found(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new(404, code, message)
    }

    pub fn unsupported(message: impl Into<String>) -> Self {
        Self::new(501, "unsupported", message)
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(500, "internal", message)
    }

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

    /// Runs maintenance compaction on the open encrypted book.
    fn compact(&self) -> Result<Value, McpBackendError>;

    /// Previews a spreadsheet import (`.xlsx` or `.ods`) from a local file path or base64 payload.
    fn preview_import(&self, params: Value) -> Result<Value, McpBackendError> {
        let _ = params;
        Err(McpBackendError::unsupported(
            "preview_import is not supported by this backend",
        ))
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
    pub fn new(client: Client) -> Self {
        Self { client }
    }

    pub fn client(&self) -> &Client {
        &self.client
    }
}

fn map_remote_err(err: RemoteError) -> McpBackendError {
    match err {
        RemoteError::InsecureScheme => {
            McpBackendError::new(400, "insecure_scheme", "endpoint URL must use https")
        }
        RemoteError::UntrustedCertificate => McpBackendError::new(
            495,
            "untrusted_certificate",
            "server TLS certificate is not trusted",
        ),
        RemoteError::RedirectRefused => {
            McpBackendError::new(400, "redirect_refused", "HTTP redirects are refused")
        }
        RemoteError::Unauthorized => {
            McpBackendError::new(401, "unauthorized", "bearer token rejected by host")
        }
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
