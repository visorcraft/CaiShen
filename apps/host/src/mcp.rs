use std::collections::{HashMap, VecDeque};
use std::convert::Infallible;
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::task::{Context, Poll};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use axum::body::Bytes;
use axum::extract::{Extension, Path as AxumPath, Query, State};
use axum::http::header::{ACCEPT, CONTENT_TYPE};
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use caishen_core::{
    book_schema, list_backups, rekey_book, verify_backup, Book, NewAuditEvent, Uuid,
    MCP_PROTOCOL_VERSION, MCP_SUPPORTED_PROTOCOL_VERSIONS,
};
use caishen_mcp::{
    read_bounded_line, serve_stdio, McpBackend, McpBackendError, McpCallContext, McpCallResult,
    McpServer, ToolsetProfile, ZeroizeJsonGuard, ERR_INTERNAL_ERROR, ERR_INVALID_REQUEST,
    ERR_PARSE_ERROR, MAX_JSONRPC_BATCH_SIZE, MAX_STDIO_LINE_BYTES,
};
use caishen_remote::MAX_RESPONSE_BYTES;
use futures_core::Stream;
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::{broadcast, watch};
use zeroize::{Zeroize, Zeroizing};

use crate::auth::AuthPrincipal;
use crate::config::{
    open_or_create_and_migrate, read_bounded_secret_file, HostConfig, McpLocalConfig,
    McpRemoteConfig, DEFAULT_MCP_SESSION_TTL_SECS, MAX_SECRET_FILE_BYTES,
};
use crate::import_store::ImportSessionStore;
use crate::rpc::{dispatch_rpc_with_context, RpcContext, RpcError};
use crate::server::{validate_backup_root_and_dest, HostState, UndoLedger};

/// Standard MCP Streamable HTTP session identifier header.
pub const HEADER_MCP_SESSION_ID: &str = "mcp-session-id";
/// Standard MCP Streamable HTTP protocol version header.
pub const HEADER_MCP_PROTOCOL_VERSION: &str = "mcp-protocol-version";
/// Client-supplied MCP toolset selector header (`core`, `daily`, `readonly`).
pub const HEADER_CAISHEN_TOOLSETS: &str = "x-caishen-toolsets";
/// Standard SSE resume header.
pub const HEADER_LAST_EVENT_ID: &str = "last-event-id";

/// Maximum concurrent MCP HTTP sessions retained per book instance (LRU evicted).
pub const MAX_MCP_SESSIONS: usize = 256;
/// Maximum buffered SSE events retained per session for `Last-Event-ID` replay.
const MAX_SSE_EVENT_BUFFER: usize = 128;

fn map_rpc_error(err: RpcError) -> McpBackendError {
    let msg = err.detail.unwrap_or_else(|| err.code.clone());
    McpBackendError::new(err.status, err.code, msg)
}

type ProgressSink = Arc<dyn Fn(Option<&str>, Value) + Send + Sync>;

/// [`McpBackend`] backed directly by an open encrypted [`Book`], [`UndoLedger`], and server-side
/// zeroized [`ImportSessionStore`].
pub struct HostMcpBackend {
    book: Arc<RwLock<Book>>,
    undo_ledger: Arc<UndoLedger>,
    import_store: Arc<ImportSessionStore>,
    backup_dir: Option<PathBuf>,
    backup_seq: Arc<AtomicU64>,
    is_local_stdio: bool,
    recent_books: Mutex<Vec<PathBuf>>,
    progress_sink: RwLock<Option<ProgressSink>>,
}

impl HostMcpBackend {
    pub fn new(
        book: Arc<RwLock<Book>>,
        undo_ledger: Arc<UndoLedger>,
        backup_dir: Option<PathBuf>,
        backup_seq: Arc<AtomicU64>,
        is_local_stdio: bool,
    ) -> Self {
        Self::with_import_store(
            book,
            undo_ledger,
            Arc::new(ImportSessionStore::new()),
            backup_dir,
            backup_seq,
            is_local_stdio,
        )
    }

    pub fn with_import_store(
        book: Arc<RwLock<Book>>,
        undo_ledger: Arc<UndoLedger>,
        import_store: Arc<ImportSessionStore>,
        backup_dir: Option<PathBuf>,
        backup_seq: Arc<AtomicU64>,
        is_local_stdio: bool,
    ) -> Self {
        let initial_path = book
            .read()
            .ok()
            .map(|b| b.book_path().to_path_buf())
            .into_iter()
            .collect();
        Self {
            book,
            undo_ledger,
            import_store,
            backup_dir,
            backup_seq,
            is_local_stdio,
            recent_books: Mutex::new(initial_path),
            progress_sink: RwLock::new(None),
        }
    }

    pub fn set_progress_sink(&self, sink: ProgressSink) {
        *self
            .progress_sink
            .write()
            .expect("progress sink lock poisoned") = Some(sink);
    }

    pub fn import_store(&self) -> &Arc<ImportSessionStore> {
        &self.import_store
    }

    fn read_passphrase_from_file_or_env(
        params: &Value,
        file_key: &str,
        env_key: &str,
        label: &str,
    ) -> Result<Zeroizing<String>, McpBackendError> {
        if let Some(p) = params
            .get(file_key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return read_bounded_secret_file(Path::new(p), file_key, label)
                .map_err(|e| McpBackendError::bad_request("invalid_passphrase_file", e));
        }
        if let Some(var) = params
            .get(env_key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let val = std::env::var(var).map_err(|_| {
                McpBackendError::bad_request(
                    "missing_passphrase_env",
                    format!("environment variable '{var}' is not set"),
                )
            })?;
            let z = Zeroizing::new(val);
            if z.trim().is_empty() {
                return Err(McpBackendError::bad_request(
                    "empty_passphrase",
                    format!("environment variable '{var}' is empty"),
                ));
            }
            return Ok(z);
        }
        Err(McpBackendError::bad_request(
            "missing_passphrase_source",
            format!("supply {file_key} or {env_key} (inline plaintext passphrases are forbidden)"),
        ))
    }
}

impl McpBackend for HostMcpBackend {
    fn call_rpc(&self, method: &str, params: Value) -> Result<McpCallResult, McpBackendError> {
        let ctx = RpcContext {
            import_store: Some(self.import_store.as_ref()),
            backup_dir: self.backup_dir.as_deref(),
        };
        let (value, undo_token) =
            dispatch_rpc_with_context(&self.book, &self.undo_ledger, &ctx, method, params)
                .map_err(map_rpc_error)?;
        Ok(McpCallResult { value, undo_token })
    }

    fn request_backup(&self) -> Result<Value, McpBackendError> {
        let Some(ref backup_root) = self.backup_dir else {
            return Err(McpBackendError::new(
                503,
                "backup_dir_not_configured",
                "backup directory is not configured on this host/session",
            ));
        };
        let ts_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let seq = self.backup_seq.fetch_add(1, Ordering::Relaxed);
        let backup_name = format!("backup-{ts_ms}-{seq}");
        let dest =
            validate_backup_root_and_dest(backup_root, &backup_name).map_err(map_rpc_error)?;
        let book = self.book.read().expect("book lock poisoned");
        let report = book
            .backup_to_shared(&dest)
            .map_err(|e| map_rpc_error(RpcError::from_book(e)))?;
        Ok(json!({
            "backup_name": backup_name,
            "dest_path": dest.to_string_lossy(),
            "files_copied": report.files_copied,
            "bytes_copied": report.bytes_copied,
        }))
    }

    fn list_backups(&self) -> Result<Value, McpBackendError> {
        let Some(ref backup_root) = self.backup_dir else {
            return Err(McpBackendError::new(
                503,
                "backup_dir_not_configured",
                "backup directory is not configured on this host/session",
            ));
        };
        let entries = list_backups(backup_root).map_err(|e| map_rpc_error(RpcError::from_book(e)))?;
        Ok(json!({ "backups": entries }))
    }

    fn verify_backup(&self, params: Value) -> Result<Value, McpBackendError> {
        if !self.is_local_stdio {
            return Err(McpBackendError::forbidden(
                "local_stdio_only",
                "verify_backup reads a passphrase from local file/env and is only supported in local stdio mode",
            ));
        }
        let Some(ref backup_root) = self.backup_dir else {
            return Err(McpBackendError::new(
                503,
                "backup_dir_not_configured",
                "backup directory is not configured on this host/session",
            ));
        };
        let name = params
            .get("backup_name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| {
                McpBackendError::bad_request("invalid_params", "missing backup_name")
            })?;
        // Single path segment check to prevent traversal outside backup_root.
        let mut comps = Path::new(name).components();
        let single_normal = matches!(
            (comps.next(), comps.next()),
            (Some(std::path::Component::Normal(_)), None)
        );
        if !single_normal || name.contains(['/', '\\']) {
            return Err(McpBackendError::bad_request(
                "invalid_backup_name",
                "backup_name must be a single path segment",
            ));
        }
        let pass = Self::read_passphrase_from_file_or_env(
            &params,
            "passphrase_file",
            "passphrase_env",
            "backup verification passphrase",
        )?;
        let target = backup_root.join(name);
        let report = verify_backup(&target, &pass)
            .map_err(|e| map_rpc_error(RpcError::from_book(e)))?;
        drop(pass);
        serde_json::to_value(report).map_err(|e| McpBackendError::internal(e.to_string()))
    }

    fn compact(&self) -> Result<Value, McpBackendError> {
        let book = self.book.read().expect("book lock poisoned");
        let (compacted, skipped) = book
            .compact_for_maintenance()
            .map_err(|e| map_rpc_error(RpcError::from_book(e)))?;
        Ok(json!({ "compacted": compacted, "skipped": skipped }))
    }

    fn preview_import(&self, params: Value) -> Result<Value, McpBackendError> {
        if let Some(path_str) = params.get("path").and_then(Value::as_str) {
            if !self.is_local_stdio {
                return Err(McpBackendError::forbidden(
                    "local_path_forbidden",
                    "hosted MCP sessions do not read server paths; pass bytes_base64 and extension instead",
                ));
            }
            let trimmed = path_str.trim();
            if trimmed.is_empty() {
                return Err(McpBackendError::bad_request(
                    "invalid_params",
                    "path must be non-empty",
                ));
            }
            let book = self.book.read().expect("book lock poisoned");
            let plan = book
                .preview_import(Path::new(trimmed))
                .map_err(|e| map_rpc_error(RpcError::from_book(e)))?;
            return Ok(self.import_store.insert(plan));
        }
        self.call_rpc("preview_import", params).map(|r| r.value)
    }

    fn local_book_lifecycle(&self, action: &str, params: Value) -> Result<Value, McpBackendError> {
        if !self.is_local_stdio {
            return Err(McpBackendError::forbidden(
                "local_stdio_only",
                format!("book lifecycle action '{action}' is only supported in local stdio mode"),
            ));
        }
        match action {
            "list_recent_books" => {
                let paths: Vec<String> = self
                    .recent_books
                    .lock()
                    .expect("recent_books lock poisoned")
                    .iter()
                    .map(|p| p.to_string_lossy().to_string())
                    .collect();
                Ok(json!({ "books": paths }))
            }
            "lock_book" => {
                let mut book = self.book.write().expect("book lock poisoned");
                book.lock();
                self.undo_ledger.clear();
                Ok(json!({ "locked": true }))
            }
            "open_book" => {
                let dir_str = params
                    .get("book_dir")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        McpBackendError::bad_request("invalid_params", "missing book_dir")
                    })?;
                let pass = Self::read_passphrase_from_file_or_env(
                    &params,
                    "passphrase_file",
                    "passphrase_env",
                    "book passphrase",
                )?;
                let target_dir = PathBuf::from(dir_str);
                let mut new_book = Book::open(&target_dir, &pass)
                    .map_err(|e| map_rpc_error(RpcError::from_book(e)))?;
                drop(pass);
                new_book
                    .migrate()
                    .map_err(|e| map_rpc_error(RpcError::from_book(e)))?;
                let settings = new_book
                    .settings()
                    .map_err(|e| map_rpc_error(RpcError::from_book(e)))?;
                {
                    let mut guard = self.book.write().expect("book lock poisoned");
                    guard.lock();
                    *guard = new_book;
                    self.undo_ledger.clear();
                }
                {
                    let mut recent = self.recent_books.lock().expect("recent_books lock poisoned");
                    if !recent.contains(&target_dir) {
                        recent.push(target_dir);
                    }
                }
                Ok(json!({ "opened": true, "book_dir": dir_str, "settings": settings }))
            }
            "create_book" => {
                let dir_str = params
                    .get("book_dir")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        McpBackendError::bad_request("invalid_params", "missing book_dir")
                    })?;
                let tz = params
                    .get("time_zone")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("UTC");
                let pass = Self::read_passphrase_from_file_or_env(
                    &params,
                    "passphrase_file",
                    "passphrase_env",
                    "new book passphrase",
                )?;
                let target_dir = PathBuf::from(dir_str);
                std::fs::create_dir_all(&target_dir)
                    .map_err(|e| McpBackendError::internal(format!("mkdir failed: {e}")))?;
                let mut new_book =
                    Book::create(&target_dir, &book_schema(), &pass, &pass, true, tz)
                        .map_err(|e| map_rpc_error(RpcError::from_book(e)))?;
                drop(pass);
                new_book
                    .migrate()
                    .map_err(|e| map_rpc_error(RpcError::from_book(e)))?;
                let settings = new_book
                    .settings()
                    .map_err(|e| map_rpc_error(RpcError::from_book(e)))?;
                {
                    let mut guard = self.book.write().expect("book lock poisoned");
                    guard.lock();
                    *guard = new_book;
                    self.undo_ledger.clear();
                }
                {
                    let mut recent = self.recent_books.lock().expect("recent_books lock poisoned");
                    if !recent.contains(&target_dir) {
                        recent.push(target_dir);
                    }
                }
                Ok(json!({ "created": true, "book_dir": dir_str, "settings": settings }))
            }
            "rekey_book" => {
                let old_pass = Self::read_passphrase_from_file_or_env(
                    &params,
                    "old_passphrase_file",
                    "old_passphrase_env",
                    "current passphrase",
                )?;
                let new_pass = Self::read_passphrase_from_file_or_env(
                    &params,
                    "new_passphrase_file",
                    "new_passphrase_env",
                    "new passphrase",
                )?;
                let mut guard = self.book.write().expect("book lock poisoned");
                let path = guard.book_path().to_path_buf();
                guard.lock();
                self.undo_ledger.clear();
                let report = rekey_book(&path, &old_pass, &new_pass)
                    .map_err(|e| map_rpc_error(RpcError::from_book(e)))?;
                drop(old_pass);
                let reopened = Book::open(&path, &new_pass)
                    .map_err(|e| map_rpc_error(RpcError::from_book(e)))?;
                drop(new_pass);
                *guard = reopened;
                serde_json::to_value(report).map_err(|e| McpBackendError::internal(e.to_string()))
            }
            other => Err(McpBackendError::bad_request(
                "invalid_action",
                format!("unknown book lifecycle action: {other}"),
            )),
        }
    }

    fn is_local_stdio(&self) -> bool {
        self.is_local_stdio
    }

    fn record_audit_event(
        &self,
        ctx: &McpCallContext,
        tool_name: &str,
        entity_table: &str,
        record_id: Option<&str>,
        action: &str,
        summary: &str,
    ) {
        if let Ok(book) = self.book.read() {
            let _ = book.record_audit_event(NewAuditEvent {
                actor_token_id: ctx.actor_token_id.clone(),
                mcp_session_id: ctx.mcp_session_id.clone(),
                tool_name: tool_name.to_string(),
                entity_table: entity_table.to_string(),
                record_id: record_id.map(str::to_string),
                action: action.to_string(),
                summary: summary.to_string(),
            });
        }
    }

    fn notify_progress(
        &self,
        ctx: &McpCallContext,
        progress: u64,
        total: Option<u64>,
        message: &str,
    ) {
        let sink = self
            .progress_sink
            .read()
            .expect("progress sink lock poisoned")
            .clone();
        if let Some(cb) = sink {
            let token = ctx
                .progress_token
                .clone()
                .unwrap_or_else(|| Value::String("caishen-progress".to_string()));
            let notif = json!({
                "jsonrpc": "2.0",
                "method": "notifications/progress",
                "params": {
                    "progressToken": token,
                    "progress": progress,
                    "total": total,
                    "message": message,
                }
            });
            cb(ctx.mcp_session_id.as_deref(), notif);
        }
    }
}

struct McpSessionEntry {
    server: Arc<McpServer<HostMcpBackend>>,
    principal_token_id: String,
    protocol_version: String,
    last_accessed: Instant,
    next_event_id: u64,
    event_buffer: VecDeque<(u64, String)>,
    event_tx: broadcast::Sender<(u64, String)>,
    close_tx: watch::Sender<bool>,
}

/// Bounded LRU + idle-TTL registry of active Streamable HTTP MCP sessions on `caishen host`,
/// supporting SSE event buffering (`Last-Event-ID` replay) and per-session `notifications/progress`
/// & `notifications/tools/list_changed` delivery.
pub struct McpSessionRegistry {
    backend: Arc<HostMcpBackend>,
    idle_ttl: Duration,
    sessions: Mutex<HashMap<String, McpSessionEntry>>,
}

impl McpSessionRegistry {
    pub fn new(backend: Arc<HostMcpBackend>) -> Self {
        Self::with_ttl(backend, Duration::from_secs(DEFAULT_MCP_SESSION_TTL_SECS))
    }

    pub fn with_ttl(backend: Arc<HostMcpBackend>, idle_ttl: Duration) -> Self {
        Self {
            backend,
            idle_ttl,
            sessions: Mutex::new(HashMap::new()),
        }
    }

    /// Wires this registry as the progress notification sink on its [`HostMcpBackend`].
    pub fn attach_progress_sink(self: &Arc<Self>) {
        let weak = Arc::downgrade(self);
        self.backend.set_progress_sink(Arc::new(move |sid_opt, notif| {
            if let (Some(reg), Some(sid)) = (weak.upgrade(), sid_opt) {
                reg.push_event(sid, &notif);
            }
        }));
    }

    fn evict_expired_and_lru(sessions: &mut HashMap<String, McpSessionEntry>, idle_ttl: Duration) {
        let now = Instant::now();
        let expired: Vec<String> = sessions
            .iter()
            .filter(|(_, e)| now.saturating_duration_since(e.last_accessed) > idle_ttl)
            .map(|(k, _)| k.clone())
            .collect();
        for sid in expired {
            if let Some(evicted) = sessions.remove(&sid) {
                let _ = evicted.close_tx.send(true);
            }
        }
        while sessions.len() >= MAX_MCP_SESSIONS {
            if let Some(lru_key) = sessions
                .iter()
                .min_by_key(|(_, e)| e.last_accessed)
                .map(|(k, _)| k.clone())
            {
                if let Some(evicted) = sessions.remove(&lru_key) {
                    let _ = evicted.close_tx.send(true);
                }
            } else {
                break;
            }
        }
    }

    pub fn create_session(
        &self,
        principal: &AuthPrincipal,
        initial_toolset: ToolsetProfile,
        protocol_version: &str,
    ) -> (String, Arc<McpServer<HostMcpBackend>>) {
        let id = Uuid::new_v4().to_string();
        let server = Arc::new(McpServer::with_config(
            Arc::clone(&self.backend),
            initial_toolset,
            principal.mcp_permissions.clone(),
        ));
        let (close_tx, _) = watch::channel(false);
        let (event_tx, _) = broadcast::channel(64);

        let mut sessions = self.sessions.lock().expect("mcp sessions lock poisoned");
        Self::evict_expired_and_lru(&mut sessions, self.idle_ttl);
        sessions.insert(
            id.clone(),
            McpSessionEntry {
                server: Arc::clone(&server),
                principal_token_id: principal.token_id.clone(),
                protocol_version: protocol_version.to_string(),
                last_accessed: Instant::now(),
                next_event_id: 1,
                event_buffer: VecDeque::with_capacity(MAX_SSE_EVENT_BUFFER),
                event_tx,
                close_tx,
            },
        );
        (id, server)
    }

    /// Retrieves a live non-expired session server, touching its LRU timestamp and verifying
    /// ownership against `principal.token_id`.
    pub fn get_server_for_principal(
        &self,
        session_id: &str,
        principal: &AuthPrincipal,
    ) -> Result<(Arc<McpServer<HostMcpBackend>>, String), StatusCode> {
        let mut sessions = self.sessions.lock().expect("mcp sessions lock poisoned");
        let now = Instant::now();
        let Some(entry) = sessions.get_mut(session_id) else {
            return Err(StatusCode::NOT_FOUND);
        };
        if now.saturating_duration_since(entry.last_accessed) > self.idle_ttl {
            if let Some(evicted) = sessions.remove(session_id) {
                let _ = evicted.close_tx.send(true);
            }
            return Err(StatusCode::NOT_FOUND);
        }
        if entry.principal_token_id != principal.token_id {
            return Err(StatusCode::FORBIDDEN);
        }
        entry.last_accessed = now;
        Ok((Arc::clone(&entry.server), entry.protocol_version.clone()))
    }

    /// Creates a one-shot stateless server configured with the caller's exact [`McpPermissions`].
    pub fn stateless_for(
        &self,
        principal: &AuthPrincipal,
        toolset: ToolsetProfile,
    ) -> Arc<McpServer<HostMcpBackend>> {
        Arc::new(McpServer::with_config(
            Arc::clone(&self.backend),
            toolset,
            principal.mcp_permissions.clone(),
        ))
    }

    /// Pushes a server-initiated JSON-RPC notification into a session's SSE replay buffer and
    /// broadcasts it to any live `GET /mcp` SSE subscribers, returning its monotonic event ID.
    pub fn push_event(&self, session_id: &str, payload: &Value) -> Option<u64> {
        let encoded = Zeroizing::new(serde_json::to_string(payload).ok()?);
        self.push_encoded_event(session_id, &encoded)
    }

    fn push_encoded_event(&self, session_id: &str, encoded: &str) -> Option<u64> {
        let mut sessions = self.sessions.lock().expect("mcp sessions lock poisoned");
        let entry = sessions.get_mut(session_id)?;
        let seq = entry.next_event_id;
        entry.next_event_id += 1;
        while entry.event_buffer.len() >= MAX_SSE_EVENT_BUFFER {
            entry.event_buffer.pop_front();
        }
        entry.event_buffer.push_back((seq, encoded.to_owned()));
        let _ = entry.event_tx.send((seq, encoded.to_owned()));
        Some(seq)
    }

    /// Subscribes to a session's SSE stream, returning buffered events with `id > last_event_id`,
    /// the live broadcast receiver, close receiver, and negotiated protocol version.
    #[allow(clippy::type_complexity)]
    pub fn subscribe_sse(
        &self,
        session_id: &str,
        principal: &AuthPrincipal,
        last_event_id: Option<u64>,
    ) -> Result<
        (
            Vec<(u64, String)>,
            broadcast::Receiver<(u64, String)>,
            watch::Receiver<bool>,
            String,
        ),
        StatusCode,
    > {
        let mut sessions = self.sessions.lock().expect("mcp sessions lock poisoned");
        let now = Instant::now();
        let Some(entry) = sessions.get_mut(session_id) else {
            return Err(StatusCode::NOT_FOUND);
        };
        if now.saturating_duration_since(entry.last_accessed) > self.idle_ttl {
            if let Some(evicted) = sessions.remove(session_id) {
                let _ = evicted.close_tx.send(true);
            }
            return Err(StatusCode::NOT_FOUND);
        }
        if entry.principal_token_id != principal.token_id {
            return Err(StatusCode::FORBIDDEN);
        }
        entry.last_accessed = now;
        let replay = match last_event_id {
            Some(last_id) => entry
                .event_buffer
                .iter()
                .filter(|(id, _)| *id > last_id)
                .cloned()
                .collect(),
            None => Vec::new(),
        };
        Ok((
            replay,
            entry.event_tx.subscribe(),
            entry.close_tx.subscribe(),
            entry.protocol_version.clone(),
        ))
    }

    pub fn remove_session_for_principal(
        &self,
        session_id: &str,
        principal: &AuthPrincipal,
    ) -> Result<(), StatusCode> {
        let mut sessions = self.sessions.lock().expect("mcp sessions lock poisoned");
        let Some(entry) = sessions.get(session_id) else {
            return Err(StatusCode::NOT_FOUND);
        };
        if entry.principal_token_id != principal.token_id {
            return Err(StatusCode::FORBIDDEN);
        }
        if let Some(removed) = sessions.remove(session_id) {
            let _ = removed.close_tx.send(true);
        }
        Ok(())
    }

    pub fn session_count(&self) -> usize {
        self.sessions
            .lock()
            .expect("mcp sessions lock poisoned")
            .len()
    }

    pub fn close_all(&self) {
        let mut sessions = self.sessions.lock().expect("mcp sessions lock poisoned");
        for (_, entry) in sessions.drain() {
            let _ = entry.close_tx.send(true);
        }
    }
}

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get(name)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn is_initialize_payload(val: &Value) -> bool {
    match val {
        Value::Object(map) => map.get("method").and_then(Value::as_str) == Some("initialize"),
        Value::Array(items) => items
            .iter()
            .any(|v| v.get("method").and_then(Value::as_str) == Some("initialize")),
        _ => false,
    }
}

fn extract_init_protocol_version(val: &Value) -> &'static str {
    let requested = match val {
        Value::Object(_) => val
            .pointer("/params/protocolVersion")
            .and_then(Value::as_str),
        Value::Array(items) => items.iter().find_map(|v| {
            if v.get("method").and_then(Value::as_str) == Some("initialize") {
                v.pointer("/params/protocolVersion").and_then(Value::as_str)
            } else {
                None
            }
        }),
        _ => None,
    };
    caishen_mcp::negotiate_protocol_version(requested)
}

fn wants_sse_only(headers: &HeaderMap) -> bool {
    let Some(accept) = headers.get(ACCEPT).and_then(|v| v.to_str().ok()) else {
        return false;
    };
    let lower = accept.to_ascii_lowercase();
    lower.contains("text/event-stream")
        && !lower.contains("application/json")
        && !lower.contains("*/*")
}

fn attach_mcp_headers(resp: &mut Response, session_id: Option<&str>, protocol_version: &str) {
    if let Some(sid) = session_id {
        if let Ok(val) = HeaderValue::from_str(sid) {
            resp.headers_mut()
                .insert(HeaderName::from_static(HEADER_MCP_SESSION_ID), val);
        }
    }
    if let Ok(pv) = HeaderValue::from_str(protocol_version) {
        resp.headers_mut()
            .insert(HeaderName::from_static(HEADER_MCP_PROTOCOL_VERSION), pv);
    }
}

#[derive(Debug, Default, Deserialize)]
pub struct McpQueryParams {
    #[serde(default)]
    pub toolsets: Option<String>,
}

fn resolve_requested_toolset(
    headers: &HeaderMap,
    query: &McpQueryParams,
    principal: &AuthPrincipal,
) -> Result<ToolsetProfile, Box<Response>> {
    let raw = header_str(headers, HEADER_CAISHEN_TOOLSETS)
        .or_else(|| query.toolsets.as_deref().map(str::trim).filter(|s| !s.is_empty()));
    let requested = match raw {
        Some(s) => ToolsetProfile::parse(s).map_err(|e| {
            Box::new(
                (
                    StatusCode::BAD_REQUEST,
                    axum::Json(json!({ "code": "invalid_toolset", "detail": e })),
                )
                    .into_response(),
            )
        })?,
        None if principal.mcp_permissions.is_readonly() => ToolsetProfile::Readonly,
        None => ToolsetProfile::Core,
    };
    if !principal.mcp_permissions.allows_toolset(requested) {
        return Err(Box::new(
            (
                StatusCode::FORBIDDEN,
                axum::Json(json!({
                    "code": "toolset_forbidden",
                    "detail": format!("token is not permitted to use toolset '{}'", requested.as_str())
                })),
            )
                .into_response(),
        ));
    }
    Ok(requested)
}

fn check_sensitive_rate_limits(
    state: &HostState,
    principal: &AuthPrincipal,
    payload: &Value,
) -> Option<Response> {
    let items: Vec<&Value> = match payload {
        Value::Array(arr) => arr.iter().collect(),
        other => vec![other],
    };
    for req in items {
        if req.get("method").and_then(Value::as_str) != Some("tools/call") {
            continue;
        }
        let tool = req.pointer("/params/name").and_then(Value::as_str);
        if tool == Some("reveal_secret") {
            if let Err(retry) = state.rate_limiter().check_reveal_secret(&principal.token_id) {
                let mut resp = (
                    StatusCode::TOO_MANY_REQUESTS,
                    axum::Json(json!({
                        "code": "rate_limited",
                        "detail": "reveal_secret rate limit exceeded",
                        "retry_after_secs": retry
                    })),
                )
                    .into_response();
                if let Ok(v) = HeaderValue::from_str(&retry.to_string()) {
                    resp.headers_mut().insert(axum::http::header::RETRY_AFTER, v);
                }
                return Some(resp);
            }
        } else if tool == Some("export_data")
            && req
                .pointer("/params/arguments/action")
                .and_then(Value::as_str)
                == Some("export_csv")
        {
            if let Err(retry) = state.rate_limiter().check_export_csv(&principal.token_id) {
                let mut resp = (
                    StatusCode::TOO_MANY_REQUESTS,
                    axum::Json(json!({
                        "code": "rate_limited",
                        "detail": "export_csv rate limit exceeded",
                        "retry_after_secs": retry
                    })),
                )
                    .into_response();
                if let Ok(v) = HeaderValue::from_str(&retry.to_string()) {
                    resp.headers_mut().insert(axum::http::header::RETRY_AFTER, v);
                }
                return Some(resp);
            }
        }
    }
    None
}

async fn handle_mcp_post_for_registry(
    state: Arc<HostState>,
    registry: Arc<McpSessionRegistry>,
    principal: AuthPrincipal,
    query: McpQueryParams,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    // Validate Mcp-Protocol-Version header if provided.
    if let Some(req_pv) = header_str(&headers, HEADER_MCP_PROTOCOL_VERSION) {
        if !MCP_SUPPORTED_PROTOCOL_VERSIONS.contains(&req_pv) {
            return (
                StatusCode::BAD_REQUEST,
                axum::Json(json!({
                    "code": "unsupported_protocol_version",
                    "detail": format!("unsupported Mcp-Protocol-Version '{req_pv}'")
                })),
            )
                .into_response();
        }
    }

    let payload: Value = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(_) => {
            return (
                StatusCode::BAD_REQUEST,
                axum::Json(json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": {
                        "code": ERR_PARSE_ERROR,
                        "message": "invalid JSON-RPC payload"
                    }
                })),
            )
                .into_response();
        }
    };

    let mut payload_guard = ZeroizeJsonGuard(payload);
    if payload_guard
        .as_array()
        .is_some_and(|items| items.len() > MAX_JSONRPC_BATCH_SIZE)
    {
        return (
            StatusCode::BAD_REQUEST,
            axum::Json(json!({
                "jsonrpc": "2.0",
                "id": Value::Null,
                "error": {
                    "code": ERR_INVALID_REQUEST,
                    "message": format!("JSON-RPC batch exceeds maximum of {MAX_JSONRPC_BATCH_SIZE} requests"),
                },
            })),
        )
        .into_response();
    }

    if let Some(rl_resp) = check_sensitive_rate_limits(&state, &principal, &payload_guard) {
        return rl_resp;
    }

    let incoming_sid = header_str(&headers, HEADER_MCP_SESSION_ID).map(str::to_string);
    let (session_id_out, server, protocol_version) = if is_initialize_payload(&payload_guard) {
        let toolset = match resolve_requested_toolset(&headers, &query, &principal) {
            Ok(t) => t,
            Err(r) => return *r,
        };
        let negotiated = extract_init_protocol_version(&payload_guard);
        let (sid, srv) = registry.create_session(&principal, toolset, negotiated);
        (Some(sid), srv, negotiated.to_string())
    } else if let Some(sid) = incoming_sid {
        match registry.get_server_for_principal(&sid, &principal) {
            Ok((srv, pv)) => (Some(sid), srv, pv),
            Err(StatusCode::FORBIDDEN) => {
                return (
                    StatusCode::FORBIDDEN,
                    axum::Json(json!({ "code": "mcp_session_forbidden" })),
                )
                    .into_response();
            }
            Err(_) => {
                return (
                    StatusCode::NOT_FOUND,
                    axum::Json(json!({ "code": "mcp_session_not_found" })),
                )
                    .into_response();
            }
        }
    } else {
        let toolset = match resolve_requested_toolset(&headers, &query, &principal) {
            Ok(t) => t,
            Err(r) => return *r,
        };
        (
            None,
            registry.stateless_for(&principal, toolset),
            MCP_PROTOCOL_VERSION.to_string(),
        )
    };

    let sse_only = wants_sse_only(&headers);
    let call_ctx = McpCallContext {
        actor_token_id: Some(principal.token_id.clone()),
        mcp_session_id: session_id_out.clone(),
        progress_token: None,
    };
    let server_bg = Arc::clone(&server);
    let result = tokio::task::spawn_blocking(move || {
        let payload = std::mem::take(&mut *payload_guard);
        server_bg.handle_value_with_context(payload, &call_ctx)
    })
    .await;
    let reply_opt = match result {
        Ok(v) => v,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                axum::Json(json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": { "code": ERR_INTERNAL_ERROR, "message": "internal MCP worker error" }
                })),
            )
                .into_response();
        }
    };

    // Push any server-initiated notifications (e.g. `notifications/tools/list_changed`) to SSE buffer.
    let pending_notifs = server.take_pending_notifications();
    let mut pushed_notifs: Vec<(Option<u64>, Value)> = Vec::with_capacity(pending_notifs.len());
    for notif in pending_notifs {
        let eid = session_id_out
            .as_deref()
            .and_then(|sid| registry.push_event(sid, &notif));
        pushed_notifs.push((eid, notif));
    }

    let mut resp = match reply_opt {
        None => StatusCode::ACCEPTED.into_response(),
        Some(reply_json) if sse_only => {
            let reply_guard = ZeroizeJsonGuard(reply_json);
            let Ok(encoded) = serde_json::to_string(&*reply_guard).map(Zeroizing::new) else {
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            };
            let mut sse_body = String::new();
            for (eid, notif) in &pushed_notifs {
                let id_line = eid.map(|id| format!("id: {id}\n")).unwrap_or_default();
                let enc = Zeroizing::new(
                    serde_json::to_string(notif).unwrap_or_else(|_| "{}".to_string()),
                );
                sse_body.push_str(&id_line);
                sse_body.push_str("event: message\ndata: ");
                sse_body.push_str(&enc);
                sse_body.push_str("\n\n");
            }
            let event_id_line = session_id_out
                .as_deref()
                .and_then(|sid| registry.push_encoded_event(sid, &encoded))
                .map(|id| format!("id: {id}\n"))
                .unwrap_or_default();
            sse_body.push_str(&event_id_line);
            sse_body.push_str("event: message\ndata: ");
            sse_body.push_str(&encoded);
            sse_body.push_str("\n\n");
            drop(encoded);
            drop(reply_guard);
            let body = Bytes::from_owner(Zeroizing::new(sse_body.into_bytes()));
            let mut r = (StatusCode::OK, body).into_response();
            r.headers_mut().insert(
                CONTENT_TYPE,
                HeaderValue::from_static("text/event-stream; charset=utf-8"),
            );
            r.headers_mut().insert(
                HeaderName::from_static("x-accel-buffering"),
                HeaderValue::from_static("no"),
            );
            r
        }
        Some(reply_json) => {
            let reply_guard = ZeroizeJsonGuard(reply_json);
            let encoded = serde_json::to_vec(&*reply_guard);
            drop(reply_guard);
            let Ok(encoded) = encoded else {
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            };
            let body = Bytes::from_owner(Zeroizing::new(encoded));
            (StatusCode::OK, [(CONTENT_TYPE, "application/json")], body).into_response()
        }
    };

    attach_mcp_headers(&mut resp, session_id_out.as_deref(), &protocol_version);
    resp
}

/// Handles Streamable HTTP `POST /mcp` on the primary book.
pub async fn handle_mcp_post(
    State(state): State<Arc<HostState>>,
    Extension(principal): Extension<AuthPrincipal>,
    Query(query): Query<McpQueryParams>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let registry = Arc::clone(state.mcp_sessions());
    handle_mcp_post_for_registry(state, registry, principal, query, headers, body).await
}

/// Handles Streamable HTTP `POST /books/{alias}/mcp` for multi-book hosting.
pub async fn handle_alias_mcp_post(
    State(state): State<Arc<HostState>>,
    AxumPath(alias): AxumPath<String>,
    Extension(principal): Extension<AuthPrincipal>,
    Query(query): Query<McpQueryParams>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let Some(registry) = state.mcp_sessions_for_alias(&alias) else {
        return (
            StatusCode::NOT_FOUND,
            axum::Json(json!({ "code": "book_alias_not_found", "alias": alias })),
        )
            .into_response();
    };
    handle_mcp_post_for_registry(state, registry, principal, query, headers, body).await
}

#[allow(clippy::type_complexity)]
struct McpSseStream {
    sent_ready: bool,
    replay: VecDeque<(u64, String)>,
    event_rx: Option<broadcast::Receiver<(u64, String)>>,
    close_rx: Option<watch::Receiver<bool>>,
    wait_fut: Option<
        Pin<
            Box<
                dyn std::future::Future<
                        Output = Option<(
                            (u64, String),
                            broadcast::Receiver<(u64, String)>,
                            watch::Receiver<bool>,
                        )>,
                    > + Send,
            >,
        >,
    >,
}

impl Stream for McpSseStream {
    type Item = Result<Event, Infallible>;

    fn poll_next(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let this = self.get_mut();
        if !this.sent_ready {
            this.sent_ready = true;
            return Poll::Ready(Some(Ok(Event::default().comment("caishen-mcp-ready"))));
        }
        if let Some((seq, data)) = this.replay.pop_front() {
            return Poll::Ready(Some(Ok(
                Event::default().id(seq.to_string()).event("message").data(data),
            )));
        }
        if this.wait_fut.is_none() {
            let maybe_rx = this.event_rx.take();
            let maybe_close = this.close_rx.take();
            this.wait_fut = Some(Box::pin(async move {
                match (maybe_rx, maybe_close) {
                    (Some(mut rx), Some(mut close_rx)) => {
                        if *close_rx.borrow() {
                            return None;
                        }
                        loop {
                            tokio::select! {
                                res = rx.recv() => {
                                    match res {
                                        Ok(item) => return Some((item, rx, close_rx)),
                                        Err(broadcast::error::RecvError::Lagged(_)) => continue,
                                        Err(broadcast::error::RecvError::Closed) => return None,
                                    }
                                }
                                changed = close_rx.changed() => {
                                    if changed.is_err() || *close_rx.borrow() {
                                        return None;
                                    }
                                }
                            }
                        }
                    }
                    _ => {
                        std::future::pending::<()>().await;
                        None
                    }
                }
            }));
        }
        if let Some(fut) = this.wait_fut.as_mut() {
            match fut.as_mut().poll(cx) {
                Poll::Ready(Some(((seq, data), rx, close_rx))) => {
                    this.wait_fut = None;
                    this.event_rx = Some(rx);
                    this.close_rx = Some(close_rx);
                    Poll::Ready(Some(Ok(
                        Event::default().id(seq.to_string()).event("message").data(data),
                    )))
                }
                Poll::Ready(None) => Poll::Ready(None),
                Poll::Pending => Poll::Pending,
            }
        } else {
            Poll::Ready(None)
        }
    }
}

async fn handle_mcp_get_for_registry(
    registry: Arc<McpSessionRegistry>,
    principal: AuthPrincipal,
    headers: HeaderMap,
) -> Response {
    let incoming_sid = header_str(&headers, HEADER_MCP_SESSION_ID).map(str::to_string);
    let last_event_id = header_str(&headers, HEADER_LAST_EVENT_ID)
        .and_then(|s| s.parse::<u64>().ok());

    let (replay, event_rx, close_rx, protocol_version) = if let Some(ref sid) = incoming_sid {
        match registry.subscribe_sse(sid, &principal, last_event_id) {
            Ok((rep, erx, crx, pv)) => (VecDeque::from(rep), Some(erx), Some(crx), pv),
            Err(StatusCode::FORBIDDEN) => {
                return (
                    StatusCode::FORBIDDEN,
                    axum::Json(json!({ "code": "mcp_session_forbidden" })),
                )
                    .into_response();
            }
            Err(_) => {
                return (
                    StatusCode::NOT_FOUND,
                    axum::Json(json!({ "code": "mcp_session_not_found" })),
                )
                    .into_response();
            }
        }
    } else {
        (VecDeque::new(), None, None, MCP_PROTOCOL_VERSION.to_string())
    };

    let stream = McpSseStream {
        sent_ready: false,
        replay,
        event_rx,
        close_rx,
        wait_fut: None,
    };
    let mut resp = Sse::new(stream)
        .keep_alive(KeepAlive::new().interval(Duration::from_secs(30)).text("keepalive"))
        .into_response();
    resp.headers_mut().insert(
        HeaderName::from_static("x-accel-buffering"),
        HeaderValue::from_static("no"),
    );
    attach_mcp_headers(&mut resp, incoming_sid.as_deref(), &protocol_version);
    resp
}

/// Handles Streamable HTTP `GET /mcp` SSE stream with `Last-Event-ID` replay.
pub async fn handle_mcp_get(
    State(state): State<Arc<HostState>>,
    Extension(principal): Extension<AuthPrincipal>,
    headers: HeaderMap,
) -> Response {
    handle_mcp_get_for_registry(Arc::clone(state.mcp_sessions()), principal, headers).await
}

/// Handles Streamable HTTP `GET /books/{alias}/mcp`.
pub async fn handle_alias_mcp_get(
    State(state): State<Arc<HostState>>,
    AxumPath(alias): AxumPath<String>,
    Extension(principal): Extension<AuthPrincipal>,
    headers: HeaderMap,
) -> Response {
    let Some(registry) = state.mcp_sessions_for_alias(&alias) else {
        return (
            StatusCode::NOT_FOUND,
            axum::Json(json!({ "code": "book_alias_not_found", "alias": alias })),
        )
            .into_response();
    };
    handle_mcp_get_for_registry(registry, principal, headers).await
}

async fn handle_mcp_delete_for_registry(
    registry: Arc<McpSessionRegistry>,
    principal: AuthPrincipal,
    headers: HeaderMap,
) -> Response {
    if let Some(sid) = header_str(&headers, HEADER_MCP_SESSION_ID) {
        match registry.remove_session_for_principal(sid, &principal) {
            Ok(()) => {}
            Err(StatusCode::FORBIDDEN) => {
                return (
                    StatusCode::FORBIDDEN,
                    axum::Json(json!({ "code": "mcp_session_forbidden" })),
                )
                    .into_response();
            }
            Err(_) => {
                return (
                    StatusCode::NOT_FOUND,
                    axum::Json(json!({ "code": "mcp_session_not_found" })),
                )
                    .into_response();
            }
        }
    }
    StatusCode::NO_CONTENT.into_response()
}

/// Handles Streamable HTTP `DELETE /mcp` session termination.
pub async fn handle_mcp_delete(
    State(state): State<Arc<HostState>>,
    Extension(principal): Extension<AuthPrincipal>,
    headers: HeaderMap,
) -> Response {
    handle_mcp_delete_for_registry(Arc::clone(state.mcp_sessions()), principal, headers).await
}

/// Handles Streamable HTTP `DELETE /books/{alias}/mcp`.
pub async fn handle_alias_mcp_delete(
    State(state): State<Arc<HostState>>,
    AxumPath(alias): AxumPath<String>,
    Extension(principal): Extension<AuthPrincipal>,
    headers: HeaderMap,
) -> Response {
    let Some(registry) = state.mcp_sessions_for_alias(&alias) else {
        return (
            StatusCode::NOT_FOUND,
            axum::Json(json!({ "code": "book_alias_not_found", "alias": alias })),
        )
            .into_response();
    };
    handle_mcp_delete_for_registry(registry, principal, headers).await
}

/// Handles `OPTIONS /mcp` and `OPTIONS /books/{alias}/mcp` CORS preflight requests.
pub async fn handle_mcp_options(
    State(state): State<Arc<HostState>>,
    headers: HeaderMap,
) -> Response {
    let origin = header_str(&headers, "origin");
    if let Some(orig) = origin {
        if !state.is_origin_allowed(orig) {
            return (
                StatusCode::FORBIDDEN,
                axum::Json(json!({ "code": "origin_forbidden" })),
            )
                .into_response();
        }
    }
    let mut resp = StatusCode::NO_CONTENT.into_response();
    state.attach_cors_headers(&mut resp, origin);
    resp
}

/// Runs `caishen mcp --book <dir>` over stdin/stdout with diagnostics strictly on stderr.
pub fn run_mcp_local_stdio(
    cfg: McpLocalConfig,
    passphrase: Zeroizing<String>,
) -> Result<(), String> {
    let host_cfg = HostConfig {
        book_dir: cfg.book_dir,
        backup_dir: cfg.backup_dir.clone(),
        bind_addr: "127.0.0.1:0".parse().expect("loopback socket addr"),
        time_zone: cfg.time_zone,
        fail_migrate_for_test: false,
    };
    let book = open_or_create_and_migrate(&host_cfg, passphrase)?;
    let book_lock = Arc::new(RwLock::new(book));
    let undo_ledger = Arc::new(UndoLedger::new());
    let backend = Arc::new(HostMcpBackend::new(
        Arc::clone(&book_lock),
        undo_ledger,
        cfg.backup_dir,
        Arc::new(AtomicU64::new(1)),
        true,
    ));
    let server = McpServer::with_config(backend, cfg.toolset, cfg.permissions);

    let stdin = io::stdin();
    let stdout = io::stdout();
    let res = serve_stdio(&server, stdin.lock(), stdout.lock())
        .map_err(|e| format!("stdio transport error: {e}"));

    if let Ok(mut b) = book_lock.write() {
        b.lock();
    }
    res
}

fn read_bounded_cert_file(path: &Path) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let file =
        std::fs::File::open(path).map_err(|e| format!("unable to open cert file: {e}"))?;
    let meta = file
        .metadata()
        .map_err(|e| format!("unable to stat cert file: {e}"))?;
    if meta.is_dir() {
        return Err("cert file path points to a directory".to_string());
    }
    let mut bytes = Vec::new();
    file.take((MAX_SECRET_FILE_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("unable to read cert file: {e}"))?;
    if bytes.len() > MAX_SECRET_FILE_BYTES {
        return Err(format!(
            "cert file exceeds maximum size of {MAX_SECRET_FILE_BYTES} bytes"
        ));
    }
    if bytes.is_empty() {
        return Err("cert file is empty".to_string());
    }
    Ok(bytes)
}

fn build_remote_mcp_http_client(cert_file: Option<&Path>) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .tls_backend_rustls()
        .tls_version_min(reqwest::tls::Version::TLS_1_2)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(120));
    let roots = if let Some(path) = cert_file {
        let bytes = read_bounded_cert_file(path)?;
        match reqwest::Certificate::from_pem_bundle(&bytes) {
            Ok(certs) if !certs.is_empty() => certs,
            _ => vec![reqwest::Certificate::from_der(&bytes).map_err(|_| {
                "cert file must contain a PEM bundle or a DER certificate".to_string()
            })?],
        }
    } else {
        bundled_public_roots()?
    };
    // Trust ONLY these roots; the host OS trust store is never consulted.
    builder = builder.tls_certs_only(roots);
    builder
        .build()
        .map_err(|e| format!("TLS client init failed: {e}"))
}

/// Compiled-in Mozilla root certificates for remote MCP connections without an explicit
/// `--cert` file, so the host OS trust store (enterprise or locally installed CAs) can never
/// intercept traffic. Fails closed if any bundled root cannot be parsed.
fn bundled_public_roots() -> Result<Vec<reqwest::Certificate>, String> {
    let mut roots = Vec::with_capacity(webpki_root_certs::TLS_SERVER_ROOT_CERTS.len());
    for der in webpki_root_certs::TLS_SERVER_ROOT_CERTS {
        roots.push(
            reqwest::Certificate::from_der(der.as_ref())
                .map_err(|_| "bundled Mozilla root certificate failed to parse".to_string())?,
        );
    }
    Ok(roots)
}

fn normalize_remote_mcp_url(raw: &str) -> Result<reqwest::Url, String> {
    let mut url =
        reqwest::Url::parse(raw.trim()).map_err(|_| "invalid https endpoint URL".to_string())?;
    if url.scheme() != "https" || url.host_str().is_none() {
        return Err("caishen mcp --url requires an https:// endpoint".to_string());
    }
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("endpoint URL must not contain credentials, query, or fragment".to_string());
    }
    let trimmed = url.path().trim_end_matches('/');
    let path = if trimmed.ends_with("/mcp") {
        trimmed.to_string()
    } else {
        format!("{trimmed}/mcp")
    };
    url.set_path(&path);
    Ok(url)
}

/// Runs `caishen mcp --url <https://...>` over stdin/stdout forwarding securely over TLS.
///
/// Transmits `--toolsets` via `X-Caishen-Toolsets` when bridging to remote `/mcp`.
pub fn run_mcp_remote_stdio(cfg: McpRemoteConfig, token: Zeroizing<String>) -> Result<(), String> {
    let mcp_url = normalize_remote_mcp_url(&cfg.url)?;
    let http = build_remote_mcp_http_client(cfg.cert_file.as_deref())?;

    let auth_raw = Zeroizing::new(format!("Bearer {}", token.as_str()));
    drop(token);
    let mut auth_header = HeaderValue::from_str(&auth_raw)
        .map_err(|_| "invalid bearer token characters".to_string())?;
    auth_header.set_sensitive(true);
    drop(auth_raw);

    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| format!("runtime error: {e}"))?;

    let stdin = io::stdin();
    let stdout = io::stdout();
    proxy_stdio_to_remote_mcp(
        &rt,
        &http,
        &mcp_url,
        &auth_header,
        cfg.toolset,
        stdin.lock(),
        stdout.lock(),
    )
    .map_err(|e| format!("remote MCP stdio bridge error: {e}"))
}

enum OutgoingFrameIds {
    NotificationOnly,
    Single(Value),
    Batch(Vec<Value>),
}

impl OutgoingFrameIds {
    fn is_valid_notification(map: &serde_json::Map<String, Value>) -> bool {
        !map.contains_key("id")
            && map.get("jsonrpc").and_then(Value::as_str) == Some("2.0")
            && map.get("method").and_then(Value::as_str).is_some()
    }

    fn from_payload(payload: &[u8]) -> Self {
        let Ok(frame) = serde_json::from_slice(payload).map(ZeroizeJsonGuard) else {
            return Self::Single(Value::Null);
        };
        match &*frame {
            Value::Object(map) => {
                if Self::is_valid_notification(map) {
                    Self::NotificationOnly
                } else {
                    Self::Single(map.get("id").cloned().unwrap_or(Value::Null))
                }
            }
            Value::Array(items) if !items.is_empty() => {
                let ids: Vec<_> = items
                    .iter()
                    .filter_map(|item| match item {
                        Value::Object(map) if Self::is_valid_notification(map) => None,
                        Value::Object(map) => Some(map.get("id").cloned().unwrap_or(Value::Null)),
                        _ => Some(Value::Null),
                    })
                    .collect();
                if ids.is_empty() {
                    Self::NotificationOnly
                } else {
                    Self::Batch(ids)
                }
            }
            _ => Self::Single(Value::Null),
        }
    }

    fn error_response(self, message: &str) -> Option<ZeroizeJsonGuard> {
        let build_error = |id| {
            json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": { "code": ERR_INTERNAL_ERROR, "message": message },
            })
        };
        match self {
            Self::NotificationOnly => None,
            Self::Single(id) => Some(ZeroizeJsonGuard(build_error(id))),
            Self::Batch(ids) => Some(ZeroizeJsonGuard(Value::Array(
                ids.into_iter().map(build_error).collect(),
            ))),
        }
    }
}

fn proxy_stdio_to_remote_mcp<R: BufRead, W: Write>(
    rt: &tokio::runtime::Runtime,
    http: &reqwest::Client,
    mcp_url: &reqwest::Url,
    auth_header: &HeaderValue,
    toolset: ToolsetProfile,
    mut reader: R,
    mut writer: W,
) -> io::Result<()> {
    let mut session_id: Option<String> = None;
    let mut raw_buf = Zeroizing::new(Vec::with_capacity(4096));
    while let Some(overflow) = read_bounded_line(&mut reader, &mut raw_buf, MAX_STDIO_LINE_BYTES)? {
        if overflow {
            let err_line = json!({
                "jsonrpc": "2.0",
                "id": Value::Null,
                "error": {
                    "code": ERR_INVALID_REQUEST,
                    "message": format!("request frame exceeds maximum size of {MAX_STDIO_LINE_BYTES} bytes")
                }
            });
            serde_json::to_writer(&mut writer, &err_line)?;
            writer.write_all(b"\n")?;
            writer.flush()?;
            continue;
        }
        let mut line = match String::from_utf8(std::mem::take(&mut *raw_buf)) {
            Ok(s) => s,
            Err(err) => {
                let mut bad_bytes = err.into_bytes();
                bad_bytes.zeroize();
                let err_line = json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": { "code": ERR_PARSE_ERROR, "message": "request frame is not valid UTF-8" }
                });
                serde_json::to_writer(&mut writer, &err_line)?;
                writer.write_all(b"\n")?;
                writer.flush()?;
                continue;
            }
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            line.zeroize();
            continue;
        }
        let frame_ids = OutgoingFrameIds::from_payload(trimmed.as_bytes());
        let payload_bytes = Bytes::from_owner(Zeroizing::new(trimmed.as_bytes().to_vec()));
        line.zeroize();

        let resp_res = rt.block_on(async {
            let mut req = http
                .post(mcp_url.clone())
                .header(reqwest::header::AUTHORIZATION, auth_header.clone())
                .header(
                    reqwest::header::CONTENT_TYPE,
                    HeaderValue::from_static("application/json"),
                )
                .header(
                    reqwest::header::ACCEPT,
                    HeaderValue::from_static("application/json"),
                )
                .header(HEADER_CAISHEN_TOOLSETS, toolset.as_str())
                .header(HEADER_MCP_PROTOCOL_VERSION, MCP_PROTOCOL_VERSION);
            if let Some(ref sid) = session_id {
                req = req.header(HEADER_MCP_SESSION_ID, sid.as_str());
            }
            let resp = req
                .body(payload_bytes)
                .send()
                .await
                .map_err(|e| format!("remote request failed: {e}"))?;
            let status = resp.status();
            let new_sid = resp
                .headers()
                .get(HEADER_MCP_SESSION_ID)
                .and_then(|v| v.to_str().ok())
                .map(str::to_string);
            if status.is_redirection() {
                return Err("remote MCP redirect refused".to_string());
            }
            if status == StatusCode::ACCEPTED || status == StatusCode::NO_CONTENT {
                return Ok::<_, String>((new_sid, None));
            }
            if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
                return Err("remote MCP server rejected bearer token".to_string());
            }
            if !status.is_success() {
                return Err(format!("remote MCP HTTP status {}", status.as_u16()));
            }
            let mut body_buf = Zeroizing::new(Vec::new());
            let mut resp = resp;
            while let Some(chunk) = resp
                .chunk()
                .await
                .map_err(|e| format!("failed reading remote response: {e}"))?
            {
                if body_buf.len().saturating_add(chunk.len()) > MAX_RESPONSE_BYTES {
                    return Err("remote MCP response exceeds size limit".to_string());
                }
                body_buf.extend_from_slice(&chunk);
            }
            let reply = serde_json::from_slice(&body_buf)
                .map(ZeroizeJsonGuard)
                .map_err(|_| "remote MCP response was not valid JSON".to_string())?;
            if !matches!(&*reply, Value::Object(_) | Value::Array(_)) {
                return Err("remote MCP response was not a JSON-RPC object or batch".to_string());
            }
            Ok((new_sid, Some(reply)))
        });

        let reply = match resp_res {
            Ok((new_sid, reply)) => {
                if new_sid.is_some() {
                    session_id = new_sid;
                }
                reply
            }
            Err(msg) => frame_ids.error_response(&msg),
        };
        if let Some(reply) = reply {
            serde_json::to_writer(&mut writer, &*reply)?;
            writer.write_all(b"\n")?;
            writer.flush()?;
        }
    }

    if let Some(sid) = session_id {
        rt.block_on(async {
            let _ = http
                .delete(mcp_url.clone())
                .header(reqwest::header::AUTHORIZATION, auth_header.clone())
                .header(HEADER_MCP_SESSION_ID, sid)
                .send()
                .await;
        });
    }
    Ok(())
}
