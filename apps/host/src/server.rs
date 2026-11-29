use std::collections::{HashMap, VecDeque};
use std::net::{IpAddr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::extract::{DefaultBodyLimit, Path as AxumPath, Request, State};
use axum::http::header::{
    HeaderName, ACCESS_CONTROL_ALLOW_HEADERS, ACCESS_CONTROL_ALLOW_METHODS,
    ACCESS_CONTROL_ALLOW_ORIGIN, ACCESS_CONTROL_EXPOSE_HEADERS, ORIGIN, RETRY_AFTER, VARY,
    WWW_AUTHENTICATE,
};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, options, post};
use axum::{Json, Router};
use caishen_core::{
    about_info, BalanceEdit, Book, Date, SaveBalance, SaveOutcome, Session, SessionEdit,
    UndoOutcome, Uuid, MAX_UNDO_HISTORY, SCHEMA_VERSION,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use zeroize::Zeroizing;

use crate::auth::{RateLimiter, TokenRegistry};
use crate::config::{
    open_or_create_and_migrate, preflight_books_config, read_bounded_secret_file,
    validate_loopback_bind, HostConfig, HostRuntimeOptions, LoadedSecrets, ProxyTrustPolicy,
    ENV_PASSPHRASE, ENV_PASSPHRASE_FILE, ENV_TOKEN, ENV_TOKEN_FILE,
};
use crate::import_store::ImportSessionStore;
use crate::mcp::{
    handle_alias_mcp_delete, handle_alias_mcp_get, handle_alias_mcp_post, handle_mcp_delete,
    handle_mcp_get, handle_mcp_options, handle_mcp_post, HostMcpBackend, McpSessionRegistry,
};
use crate::oauth::{
    handle_authorization_server_metadata, handle_oauth_authorize_get, handle_oauth_authorize_post,
    handle_oauth_register, handle_oauth_token, handle_protected_resource_metadata,
    handle_protected_resource_metadata_scoped, OAuthConfig, OAuthState,
};
use crate::rpc::{dispatch_rpc_with_context, is_mutating_rpc, RpcContext, RpcError};

pub const HEADER_SCHEMA_VERSION: &str = "x-caishen-schema-version";
pub const HEADER_UNDO_TOKEN: &str = "x-caishen-undo-token";

pub const MAX_COMMAND_REQUEST_BYTES: usize = 64 * 1024;
pub const MAX_EMPTY_COMMAND_REQUEST_BYTES: usize = 16 * 1024;
pub const MAX_RPC_REQUEST_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_ATTACHMENT_REQUEST_BYTES: usize = 16 * 1024 * 1024;

/// Non-secret summary of one reversible edit recorded in [`UndoLedger`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct UndoHistoryItem {
    pub undo_token: String,
    pub account_id: i64,
    pub previous_version: i64,
    pub description: String,
    pub recorded_unix_secs: i64,
}

#[derive(Clone)]
enum UndoEntryKind {
    Account(SessionEdit),
    SessionBacked {
        session: Arc<Session>,
        account_id: i64,
        previous_version: i64,
    },
}

#[derive(Clone)]
struct UndoEntry {
    kind: UndoEntryKind,
    description: String,
    recorded_unix_secs: i64,
}

/// Server-side bounded undo ledger issuing opaque [`Uuid`] tokens for host-committed edits.
#[derive(Default)]
pub struct UndoLedger {
    entries: Mutex<VecDeque<(Uuid, UndoEntry)>>,
}

fn unix_now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

impl UndoLedger {
    pub fn new() -> Self {
        Self {
            entries: Mutex::new(VecDeque::with_capacity(MAX_UNDO_HISTORY)),
        }
    }

    pub fn clear(&self) {
        let mut entries = self.entries.lock().expect("undo ledger lock poisoned");
        for (_, entry) in entries.drain(..) {
            if let UndoEntryKind::SessionBacked { session, .. } = entry.kind {
                session.clear();
            }
        }
    }

    pub fn record(&self, edit: SessionEdit) -> Uuid {
        self.record_with_desc(edit, "save_balance")
    }

    pub fn record_with_desc(&self, edit: SessionEdit, desc: &str) -> Uuid {
        self.record_entry(UndoEntry {
            kind: UndoEntryKind::Account(edit),
            description: desc.to_string(),
            recorded_unix_secs: unix_now_secs(),
        })
    }

    pub fn record_session_edit(
        &self,
        session: Session,
        account_id: i64,
        previous_version: i64,
        desc: &str,
    ) -> Uuid {
        self.record_entry(UndoEntry {
            kind: UndoEntryKind::SessionBacked {
                session: Arc::new(session),
                account_id,
                previous_version,
            },
            description: desc.to_string(),
            recorded_unix_secs: unix_now_secs(),
        })
    }

    fn record_entry(&self, entry: UndoEntry) -> Uuid {
        let token = Uuid::new_v4();
        let mut guard = self.entries.lock().expect("undo ledger lock poisoned");
        while guard.len() >= MAX_UNDO_HISTORY {
            guard.pop_front();
        }
        guard.push_back((token, entry));
        token
    }

    fn peek_entry(&self, token: Uuid) -> Option<UndoEntry> {
        let guard = self.entries.lock().expect("undo ledger lock poisoned");
        guard
            .iter()
            .find(|(t, _)| *t == token)
            .map(|(_, e)| e.clone())
    }

    /// Returns newest-first non-secret undo history items for `list_undo_history`.
    pub fn list_history(&self) -> Vec<UndoHistoryItem> {
        let guard = self.entries.lock().expect("undo ledger lock poisoned");
        guard
            .iter()
            .rev()
            .map(|(tok, e)| {
                let (account_id, previous_version) = match &e.kind {
                    UndoEntryKind::Account(edit) => (edit.account_id, edit.previous_version),
                    UndoEntryKind::SessionBacked {
                        account_id,
                        previous_version,
                        ..
                    } => (*account_id, *previous_version),
                };
                UndoHistoryItem {
                    undo_token: tok.to_string(),
                    account_id,
                    previous_version,
                    description: e.description.clone(),
                    recorded_unix_secs: e.recorded_unix_secs,
                }
            })
            .collect()
    }

    pub fn undo_token(&self, token: Uuid, book: &mut Book) -> Result<UndoOutcome, RpcError> {
        let Some(entry) = self.peek_entry(token) else {
            return Err(RpcError::bad_request(
                "invalid_undo_token",
                "unknown or expired undo token",
            ));
        };
        let (outcome, account_id, previous_version) = match entry.kind {
            UndoEntryKind::Account(edit) => {
                let session = Session::new();
                session.note_edit(edit.clone());
                let outcome = book.undo_last(&session).map_err(RpcError::from_book)?;
                (outcome, edit.account_id, edit.previous_version)
            }
            UndoEntryKind::SessionBacked {
                session,
                account_id,
                previous_version,
            } => {
                let outcome = book.undo_last(&session).map_err(RpcError::from_book)?;
                (outcome, account_id, previous_version)
            }
        };
        match &outcome {
            UndoOutcome::Undone(restored) => {
                self.complete_undone(token, account_id, previous_version, restored.version);
            }
            UndoOutcome::VersionMismatch { .. } | UndoOutcome::Empty => {
                self.remove(token);
            }
        }
        Ok(outcome)
    }

    pub fn complete_undone(
        &self,
        token: Uuid,
        account_id: i64,
        previous_version: i64,
        new_version: i64,
    ) {
        let mut guard = self.entries.lock().expect("undo ledger lock poisoned");
        if let Some(pos) = guard.iter().position(|(t, _)| *t == token) {
            guard.remove(pos);
        }
        for (_, entry) in guard.iter_mut() {
            match &mut entry.kind {
                UndoEntryKind::Account(edit) => {
                    if edit.account_id == account_id && edit.written_version == previous_version {
                        edit.written_version = new_version;
                    }
                }
                UndoEntryKind::SessionBacked {
                    session,
                    account_id: entry_acc_id,
                    ..
                } => {
                    if *entry_acc_id == account_id {
                        session.rechain_account_version(account_id, previous_version, new_version);
                    }
                }
            }
        }
    }

    pub fn remove(&self, token: Uuid) {
        let mut guard = self.entries.lock().expect("undo ledger lock poisoned");
        if let Some(pos) = guard.iter().position(|(t, _)| *t == token) {
            guard.remove(pos);
        }
    }

    pub fn len(&self) -> usize {
        self.entries.lock().expect("undo ledger lock poisoned").len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

struct AliasBookSlot {
    book: Arc<RwLock<Book>>,
    undo_ledger: Arc<UndoLedger>,
    mcp_sessions: Arc<McpSessionRegistry>,
}

pub struct HostState {
    book: Arc<RwLock<Book>>,
    token_registry: Arc<TokenRegistry>,
    rate_limiter: Arc<RateLimiter>,
    proxy_trust: ProxyTrustPolicy,
    allowed_origins: Vec<String>,
    backup_dir: Option<PathBuf>,
    backup_seq: Arc<AtomicU64>,
    undo_ledger: Arc<UndoLedger>,
    import_store: Arc<ImportSessionStore>,
    mcp_sessions: Arc<McpSessionRegistry>,
    alias_books: HashMap<String, AliasBookSlot>,
}

impl HostState {
    pub fn undo_ledger(&self) -> &Arc<UndoLedger> {
        &self.undo_ledger
    }

    pub fn mcp_sessions(&self) -> &Arc<McpSessionRegistry> {
        &self.mcp_sessions
    }

    pub fn mcp_sessions_for_alias(&self, alias: &str) -> Option<Arc<McpSessionRegistry>> {
        self.alias_books
            .get(alias)
            .map(|slot| Arc::clone(&slot.mcp_sessions))
    }

    pub(crate) fn is_mcp_resource_path(&self, path: &str) -> bool {
        if path == caishen_core::MCP_REMOTE_PATH {
            return true;
        }
        path.strip_prefix("/books/")
            .and_then(|suffix| suffix.strip_suffix("/mcp"))
            .is_some_and(|alias| self.alias_books.contains_key(alias))
    }

    pub fn client_ip_key(&self, headers: &HeaderMap) -> String {
        extract_client_ip_key(headers, self.proxy_trust)
    }

    pub fn token_registry(&self) -> &Arc<TokenRegistry> {
        &self.token_registry
    }

    pub fn rate_limiter(&self) -> &Arc<RateLimiter> {
        &self.rate_limiter
    }

    pub fn oauth(&self) -> Option<&Arc<OAuthState>> {
        self.token_registry.oauth()
    }

    /// Checks whether an HTTP `Origin` header is allowed.
    ///
    /// - Absent `Origin` is always allowed (non-browser clients / native apps / stdio proxy).
    /// - When `--allowed-origins` is configured, exact origin match is required.
    /// - When `--allowed-origins` is empty, only loopback origins (`http://127.0.0.1*`,
    ///   `http://localhost*`, `https://localhost*`) are permitted to defend against DNS rebinding.
    pub fn is_origin_allowed(&self, origin: &str) -> bool {
        let normalized = origin.trim().trim_end_matches('/');
        if normalized.is_empty() {
            return false;
        }
        if !self.allowed_origins.is_empty() {
            return self
                .allowed_origins
                .iter()
                .any(|allowed| allowed.eq_ignore_ascii_case(normalized));
        }
        // Safe default when --allowed-origins is unset: loopback origins only.
        if let Ok(parsed) = reqwest::Url::parse(normalized) {
            matches!(
                parsed.host_str(),
                Some("127.0.0.1") | Some("localhost") | Some("[::1]")
            )
        } else {
            false
        }
    }

    pub fn attach_cors_headers(&self, resp: &mut Response, origin: Option<&str>) {
        let headers = resp.headers_mut();
        if let Some(orig) = origin {
            if self.is_origin_allowed(orig) {
                if let Ok(val) = HeaderValue::from_str(orig.trim()) {
                    headers.insert(ACCESS_CONTROL_ALLOW_ORIGIN, val);
                }
            }
        }
        headers.insert(
            ACCESS_CONTROL_ALLOW_METHODS,
            HeaderValue::from_static("GET, POST, DELETE, OPTIONS"),
        );
        headers.insert(
            ACCESS_CONTROL_ALLOW_HEADERS,
            HeaderValue::from_static(
                "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID, X-Caishen-Toolsets",
            ),
        );
        headers.insert(
            ACCESS_CONTROL_EXPOSE_HEADERS,
            HeaderValue::from_static("Mcp-Session-Id, Mcp-Protocol-Version"),
        );
        headers.insert(VARY, HeaderValue::from_static("Origin"));
    }

    fn close_all_sessions(&self) {
        self.mcp_sessions.close_all();
        for slot in self.alias_books.values() {
            slot.mcp_sessions.close_all();
        }
    }

    fn lock_all_books(&self) {
        {
            let mut book = self
                .book
                .write()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            book.lock();
            self.undo_ledger.clear();
        }
        for slot in self.alias_books.values() {
            let mut book = slot
                .book
                .write()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            book.lock();
            slot.undo_ledger.clear();
        }
    }
}

fn bad_schema_header(code: &'static str) -> Response {
    (StatusCode::BAD_REQUEST, Json(json!({ "code": code }))).into_response()
}

pub(crate) fn check_schema_version(headers: &HeaderMap) -> Option<Response> {
    let mut values = headers.get_all(HEADER_SCHEMA_VERSION).iter();
    let Some(first) = values.next() else {
        return Some(bad_schema_header("missing_schema_version_header"));
    };
    if values.next().is_some() {
        return Some(bad_schema_header("invalid_schema_version_header"));
    }
    let Ok(raw) = first.to_str() else {
        return Some(bad_schema_header("invalid_schema_version_header"));
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Some(bad_schema_header("invalid_schema_version_header"));
    }
    let client_version: i64 = match trimmed.parse() {
        Ok(v) => v,
        Err(_) => return Some(bad_schema_header("invalid_schema_version_header")),
    };
    if client_version != SCHEMA_VERSION {
        let upgrade_side = if client_version < SCHEMA_VERSION {
            "client"
        } else {
            "server"
        };
        return Some(
            (
                StatusCode::CONFLICT,
                Json(json!({
                    "code": "schema_mismatch",
                    "client_version": client_version,
                    "book_version": SCHEMA_VERSION,
                    "upgrade_side": upgrade_side,
                })),
            )
                .into_response(),
        );
    }
    None
}

fn unauthorized_response(state: &HostState, req_path: &str) -> Response {
    let mut resp = (
        StatusCode::UNAUTHORIZED,
        Json(json!({ "code": "unauthorized" })),
    )
        .into_response();
    if let Some(oauth) = state.oauth() {
        let path = state.is_mcp_resource_path(req_path).then_some(req_path);
        if let Ok(hdr) = HeaderValue::from_str(&oauth.www_authenticate_header_for_path(path)) {
            resp.headers_mut().insert(WWW_AUTHENTICATE, hdr);
        }
    }
    resp
}

impl IntoResponse for RpcError {
    fn into_response(self) -> Response {
        let status = StatusCode::from_u16(self.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        (status, Json(self.to_json())).into_response()
    }
}

fn internal_error_response() -> Response {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(json!({ "code": "internal" })),
    )
        .into_response()
}

fn blocking_response<T, F>(
    res: Result<Result<T, RpcError>, tokio::task::JoinError>,
    on_ok: F,
) -> Response
where
    F: FnOnce(T) -> Response,
{
    match res {
        Ok(Ok(val)) => on_ok(val),
        Ok(Err(rpc)) => rpc.into_response(),
        Err(_) => internal_error_response(),
    }
}

async fn security_headers_mw(req: Request, next: Next) -> Response {
    let mut resp = next.run(req).await;
    let headers = resp.headers_mut();
    headers.insert(
        axum::http::header::CACHE_CONTROL,
        HeaderValue::from_static("no-store"),
    );
    headers.insert(
        axum::http::header::PRAGMA,
        HeaderValue::from_static("no-cache"),
    );
    headers.insert(
        axum::http::header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        axum::http::header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    resp
}

/// Middleware enforcing `Origin` allowlist (`403` on mismatched `Origin`; absent `Origin` always
/// allowed) and attaching CORS headers on valid-Origin responses.
async fn origin_and_cors_mw(
    State(state): State<Arc<HostState>>,
    req: Request,
    next: Next,
) -> Response {
    let origin = req
        .headers()
        .get(ORIGIN)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    if let Some(ref orig) = origin {
        if !state.is_origin_allowed(orig) {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({
                    "code": "origin_forbidden",
                    "detail": "Origin header is not in allowed origins"
                })),
            )
                .into_response();
        }
    }
    let mut resp = next.run(req).await;
    if origin.is_some() {
        state.attach_cors_headers(&mut resp, origin.as_deref());
    }
    resp
}

pub fn extract_client_ip_key(headers: &HeaderMap, policy: ProxyTrustPolicy) -> String {
    let raw = match policy {
        ProxyTrustPolicy::None => None,
        ProxyTrustPolicy::XRealIp => {
            let mut values = headers.get_all("x-real-ip").iter();
            let first = values.next();
            if values.next().is_none() {
                first.and_then(|value| value.to_str().ok())
            } else {
                None
            }
        }
        ProxyTrustPolicy::XForwardedForRightmost => headers
            .get_all("x-forwarded-for")
            .iter()
            .next_back()
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.rsplit(',').next())
            .map(str::trim),
    };
    match raw.and_then(|value| value.parse::<IpAddr>().ok()) {
        Some(IpAddr::V6(ip)) => ip
            .to_ipv4_mapped()
            .map_or_else(|| ip.to_string(), |mapped| mapped.to_string()),
        Some(ip) => ip.to_string(),
        None => "loopback".to_string(),
    }
}

pub(crate) const OAUTH_AUTHORIZE_RATE_LIMIT_MESSAGE: &str =
    "too many failed OAuth authorization attempts";

pub(crate) fn oauth_rate_limited(retry_after: u64, description: &str) -> Response {
    (
        StatusCode::TOO_MANY_REQUESTS,
        [(RETRY_AFTER, retry_after.to_string())],
        Json(json!({
            "error": "too_many_requests",
            "error_description": description,
        })),
    )
        .into_response()
}

async fn require_oauth_rate_limit(
    State(state): State<Arc<HostState>>,
    req: Request,
    next: Next,
) -> Response {
    if req.method() == Method::POST && state.oauth().is_some() {
        let key = state.client_ip_key(req.headers());
        let limiter = state.rate_limiter();
        let (retry_after, message) = match req.uri().path() {
            "/oauth/register" => (
                limiter.check_oauth_register(&key).err(),
                "too many OAuth client registration attempts",
            ),
            "/oauth/token" => (
                limiter.check_oauth_token(&key).err(),
                "too many OAuth token requests",
            ),
            "/oauth/authorize" => (
                limiter.is_oauth_authorize_throttled(&key),
                OAUTH_AUTHORIZE_RATE_LIMIT_MESSAGE,
            ),
            _ => (None, ""),
        };
        if let Some(retry_after) = retry_after {
            return oauth_rate_limited(retry_after, message);
        }
    }
    next.run(req).await
}

/// Middleware enforcing multi-source Bearer authentication + per-IP `401` rate limiting BEFORE
/// any request body extraction or buffering.
async fn require_bearer_auth(
    State(state): State<Arc<HostState>>,
    mut req: Request,
    next: Next,
) -> Response {
    let ip_key = state.client_ip_key(req.headers());
    if let Some(retry_after) = state.rate_limiter.is_auth_throttled(&ip_key) {
        let mut resp = (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({
                "code": "auth_rate_limited",
                "retry_after_secs": retry_after
            })),
        )
            .into_response();
        if let Ok(v) = HeaderValue::from_str(&retry_after.to_string()) {
            resp.headers_mut().insert(RETRY_AFTER, v);
        }
        return resp;
    }

    let raw_bearer = req
        .headers()
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "));

    let principal = raw_bearer.and_then(|tok| state.token_registry.authenticate(tok));
    let Some(principal) = principal else {
        if let Err(retry_after) = state.rate_limiter.record_auth_failure(&ip_key) {
            let mut resp = (
                StatusCode::TOO_MANY_REQUESTS,
                Json(json!({
                    "code": "auth_rate_limited",
                    "retry_after_secs": retry_after
                })),
            )
                .into_response();
            if let Ok(v) = HeaderValue::from_str(&retry_after.to_string()) {
                resp.headers_mut().insert(RETRY_AFTER, v);
            }
            return resp;
        }
        return unauthorized_response(&state, req.uri().path());
    };

    // Direct RPC requires an explicit grant. A ledger:read scope also permits status.
    let path = req.uri().path();
    if path.starts_with("/api/v1/") && !principal.allow_rpc {
        let allowed = path == "/api/v1/status" && principal.mcp_permissions.read;
        if !allowed {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({
                    "code": "mcp_token_rpc_forbidden",
                    "detail": "scoped MCP/OAuth tokens must use /mcp (or /books/{alias}/mcp), not /api/v1/rpc/* or /api/v1/commands/*"
                })),
            )
                .into_response();
        }
    }

    req.extensions_mut().insert(principal);
    next.run(req).await
}

async fn require_schema_version_mw(req: Request, next: Next) -> Response {
    if let Some(resp) = check_schema_version(req.headers()) {
        return resp;
    }
    next.run(req).await
}

async fn require_schema_version_for_rpc_mw(req: Request, next: Next) -> Response {
    if let Some(method) = req.uri().path().strip_prefix("/api/v1/rpc/") {
        if is_mutating_rpc(method) {
            if let Some(resp) = check_schema_version(req.headers()) {
                return resp;
            }
        }
    }
    next.run(req).await
}

pub(crate) fn validate_backup_root_and_dest(
    backup_root: &Path,
    backup_name: &str,
) -> Result<PathBuf, RpcError> {
    let mut comps = Path::new(backup_name).components();
    let single_normal = matches!(
        (comps.next(), comps.next()),
        (Some(std::path::Component::Normal(_)), None)
    );
    if !single_normal || backup_name.contains(['/', '\\']) {
        return Err(RpcError::bad_request(
            "invalid_backup_name",
            "backup name must be a single path segment",
        ));
    }
    let root_meta = std::fs::symlink_metadata(backup_root).map_err(|e| RpcError {
        status: 503,
        code: "backup_dir_unavailable".to_string(),
        detail: Some(e.to_string()),
    })?;
    if root_meta.file_type().is_symlink() || !root_meta.is_dir() {
        return Err(RpcError::bad_request(
            "invalid_backup_root",
            "host backup directory must be a non-symlink directory",
        ));
    }
    let dest = backup_root.join(backup_name);
    match std::fs::symlink_metadata(&dest) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(dest),
        Ok(_) => Err(RpcError {
            status: 409,
            code: "backup_destination_exists".to_string(),
            detail: Some("backup destination path already exists".to_string()),
        }),
        Err(e) => Err(RpcError {
            status: 500,
            code: "internal".to_string(),
            detail: Some(e.to_string()),
        }),
    }
}

pub(crate) fn save_balance_and_record_undo(
    book: &Book,
    undo_ledger: &UndoLedger,
    cmd: SaveBalance,
) -> Result<(SaveOutcome, Option<Uuid>), caishen_core::BookError> {
    let (outcome, edit) = book.save_balance_shared_with_edit(cmd)?;
    let undo_token = edit.map(|e| undo_ledger.record(e));
    Ok((outcome, undo_token))
}

fn attach_undo_token(resp: &mut Response, undo_token: Option<Uuid>) {
    if let Some(tok) = undo_token {
        if let Ok(val) = HeaderValue::from_str(&tok.to_string()) {
            resp.headers_mut()
                .insert(HeaderName::from_static(HEADER_UNDO_TOKEN), val);
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct SaveBalancePayload {
    account_id: i64,
    expected_version: i64,
    idempotency_key: Uuid,
    edit: BalanceEdit,
}

async fn handle_health() -> impl IntoResponse {
    (StatusCode::OK, Json(json!({ "ok": true })))
}

async fn handle_status(State(state): State<Arc<HostState>>) -> Response {
    let book_lock = Arc::clone(&state.book);
    let res = tokio::task::spawn_blocking(move || {
        let book = book_lock.read().expect("book lock poisoned");
        let settings = book.settings().map_err(RpcError::from_book)?;
        let today = book.today().map_err(RpcError::from_book)?;
        Ok::<_, RpcError>((settings, today))
    })
    .await;

    let env_secrets_cleared = std::env::var(ENV_PASSPHRASE).is_err()
        && std::env::var(ENV_TOKEN).is_err()
        && std::env::var(ENV_PASSPHRASE_FILE).is_err()
        && std::env::var(ENV_TOKEN_FILE).is_err();

    blocking_response(res, |(settings, today)| {
        (
            StatusCode::OK,
            Json(json!({
                "schema_version": SCHEMA_VERSION,
                "book_status": settings,
                "about_info": about_info(),
                "env_secrets_cleared": env_secrets_cleared,
                "today": today.to_string(),
            })),
        )
            .into_response()
    })
}

async fn handle_save_balance(
    State(state): State<Arc<HostState>>,
    Json(payload): Json<SaveBalancePayload>,
) -> Response {
    let cmd = SaveBalance {
        account_id: payload.account_id,
        expected_version: payload.expected_version,
        idempotency_key: payload.idempotency_key,
        edit: payload.edit,
    };
    let book_lock = Arc::clone(&state.book);
    let undo_ledger = Arc::clone(&state.undo_ledger);
    let res = tokio::task::spawn_blocking(move || {
        let book = book_lock.read().expect("book lock poisoned");
        save_balance_and_record_undo(&book, &undo_ledger, cmd).map_err(RpcError::from_book)
    })
    .await;

    blocking_response(res, |(outcome, undo_token)| {
        let mut resp = (StatusCode::OK, Json(outcome)).into_response();
        attach_undo_token(&mut resp, undo_token);
        resp
    })
}

async fn handle_backup(
    State(state): State<Arc<HostState>>,
    body: axum::body::Bytes,
) -> Response {
    if !body.is_empty() {
        let parsed: Result<Value, _> = serde_json::from_slice(&body);
        match parsed {
            Ok(Value::Null) => {}
            Ok(Value::Object(map)) if map.is_empty() => {}
            _ => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({
                        "code": "client_backup_path_forbidden",
                        "detail": "backup command accepts no client parameters; destination is configured on the host"
                    })),
                )
                    .into_response();
            }
        }
    }

    let Some(backup_root) = state.backup_dir.clone() else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "code": "backup_dir_not_configured" })),
        )
            .into_response();
    };

    let ts_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let seq = state.backup_seq.fetch_add(1, Ordering::Relaxed);
    let backup_name = format!("backup-{ts_ms}-{seq}");

    let book_lock = Arc::clone(&state.book);
    let backup_name_bg = backup_name.clone();
    let res = tokio::task::spawn_blocking(move || {
        let dest = validate_backup_root_and_dest(&backup_root, &backup_name_bg)?;
        let book = book_lock.read().expect("book lock poisoned");
        let report = book.backup_to_shared(&dest).map_err(RpcError::from_book)?;
        Ok::<_, RpcError>((dest, report))
    })
    .await;

    blocking_response(res, |(dest, report)| {
        (
            StatusCode::OK,
            Json(json!({
                "backup_name": backup_name,
                "dest_path": dest.to_string_lossy(),
                "files_copied": report.files_copied,
                "bytes_copied": report.bytes_copied,
            })),
        )
            .into_response()
    })
}

async fn handle_compact(State(state): State<Arc<HostState>>) -> Response {
    let book_lock = Arc::clone(&state.book);
    let res = tokio::task::spawn_blocking(move || {
        let book = book_lock.read().expect("book lock poisoned");
        book.compact_for_maintenance().map_err(RpcError::from_book)
    })
    .await;

    blocking_response(res, |(compacted, skipped)| {
        (
            StatusCode::OK,
            Json(json!({ "compacted": compacted, "skipped": skipped })),
        )
            .into_response()
    })
}

async fn handle_rpc_inner(
    state: Arc<HostState>,
    method: String,
    body: axum::body::Bytes,
) -> Response {
    let params: Value = if body.is_empty() {
        Value::Null
    } else {
        match serde_json::from_slice(&body) {
            Ok(v) => v,
            Err(e) => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "code": "invalid_json", "detail": e.to_string() })),
                )
                    .into_response();
            }
        }
    };

    let book_lock = Arc::clone(&state.book);
    let undo_ledger = Arc::clone(&state.undo_ledger);
    let import_store = Arc::clone(&state.import_store);
    let backup_dir = state.backup_dir.clone();
    let res = tokio::task::spawn_blocking(move || {
        let ctx = RpcContext {
            import_store: Some(import_store.as_ref()),
            backup_dir: backup_dir.as_deref(),
        };
        dispatch_rpc_with_context(&book_lock, &undo_ledger, &ctx, &method, params)
    })
    .await;

    blocking_response(res, |(val, undo_token)| {
        let mut resp = (StatusCode::OK, Json(val)).into_response();
        attach_undo_token(&mut resp, undo_token);
        resp
    })
}

async fn handle_add_attachment_rpc(
    State(state): State<Arc<HostState>>,
    body: axum::body::Bytes,
) -> Response {
    handle_rpc_inner(state, "add_attachment".to_string(), body).await
}

async fn handle_rpc(
    State(state): State<Arc<HostState>>,
    AxumPath(method): AxumPath<String>,
    body: axum::body::Bytes,
) -> Response {
    handle_rpc_inner(state, method, body).await
}

pub fn build_router(state: Arc<HostState>) -> Router {
    let commands_router = Router::new()
        .route(
            "/api/v1/commands/save_balance",
            post(handle_save_balance).layer(DefaultBodyLimit::max(MAX_COMMAND_REQUEST_BYTES)),
        )
        .route(
            "/api/v1/commands/backup",
            post(handle_backup).layer(DefaultBodyLimit::max(MAX_EMPTY_COMMAND_REQUEST_BYTES)),
        )
        .route(
            "/api/v1/commands/compact",
            post(handle_compact).layer(DefaultBodyLimit::max(MAX_EMPTY_COMMAND_REQUEST_BYTES)),
        )
        .layer(middleware::from_fn(require_schema_version_mw));

    let rpc_router = Router::new()
        .route(
            "/api/v1/rpc/add_attachment",
            post(handle_add_attachment_rpc)
                .layer(DefaultBodyLimit::max(MAX_ATTACHMENT_REQUEST_BYTES)),
        )
        .route(
            "/api/v1/rpc/{method}",
            post(handle_rpc).layer(DefaultBodyLimit::max(MAX_RPC_REQUEST_BYTES)),
        )
        .layer(middleware::from_fn(require_schema_version_for_rpc_mw));

    let authed_router = Router::new()
        .route(
            "/api/v1/status",
            get(handle_status).layer(DefaultBodyLimit::max(MAX_EMPTY_COMMAND_REQUEST_BYTES)),
        )
        .route(
            caishen_core::MCP_REMOTE_PATH,
            post(handle_mcp_post)
                .get(handle_mcp_get)
                .delete(handle_mcp_delete)
                .layer(DefaultBodyLimit::max(MAX_ATTACHMENT_REQUEST_BYTES)),
        )
        .route(
            "/books/{alias}/mcp",
            post(handle_alias_mcp_post)
                .get(handle_alias_mcp_get)
                .delete(handle_alias_mcp_delete)
                .layer(DefaultBodyLimit::max(MAX_ATTACHMENT_REQUEST_BYTES)),
        )
        .merge(commands_router)
        .merge(rpc_router)
        .layer(middleware::from_fn_with_state(
            Arc::clone(&state),
            require_bearer_auth,
        ));

    let oauth_router = Router::new()
        .route(
            "/oauth/register",
            post(handle_oauth_register).layer(DefaultBodyLimit::max(32 * 1024)),
        )
        .route(
            "/oauth/authorize",
            get(handle_oauth_authorize_get)
                .post(handle_oauth_authorize_post)
                .layer(DefaultBodyLimit::max(32 * 1024)),
        )
        .route(
            "/oauth/token",
            post(handle_oauth_token).layer(DefaultBodyLimit::max(32 * 1024)),
        )
        .route_layer(middleware::from_fn_with_state(
            Arc::clone(&state),
            require_oauth_rate_limit,
        ));

    // Unauthenticated CORS preflight (`OPTIONS`) & OAuth 2.1 discovery / authorization endpoints.
    Router::new()
        .route(
            "/api/v1/health",
            get(handle_health).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(caishen_core::MCP_REMOTE_PATH, options(handle_mcp_options))
        .route("/books/{alias}/mcp", options(handle_mcp_options))
        .route(
            "/.well-known/oauth-protected-resource",
            get(handle_protected_resource_metadata),
        )
        .route(
            "/.well-known/oauth-protected-resource/{*resource_path}",
            get(handle_protected_resource_metadata_scoped),
        )
        .route(
            "/.well-known/oauth-authorization-server",
            get(handle_authorization_server_metadata),
        )
        .merge(oauth_router)
        .merge(authed_router)
        .layer(middleware::from_fn_with_state(
            Arc::clone(&state),
            origin_and_cors_mw,
        ))
        .layer(middleware::from_fn(security_headers_mw))
        .with_state(state)
}

/// Running host server handle returned by [`run_host_for_test`] and [`run_host_with_options_for_test`].
pub struct HostServerHandle {
    addr: SocketAddr,
    state: Arc<HostState>,
    shutdown_tx: Option<oneshot::Sender<()>>,
    join: Option<tokio::task::JoinHandle<()>>,
}

impl HostServerHandle {
    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    pub fn book(&self) -> &Arc<RwLock<Book>> {
        &self.state.book
    }

    pub fn undo_ledger(&self) -> &Arc<UndoLedger> {
        &self.state.undo_ledger
    }

    pub fn token_registry(&self) -> &Arc<TokenRegistry> {
        &self.state.token_registry
    }

    pub fn mcp_sessions(&self) -> &Arc<McpSessionRegistry> {
        &self.state.mcp_sessions
    }

    pub async fn shutdown(mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        if let Some(join) = self.join.take() {
            let _ = join.await;
        }
        self.state.lock_all_books();
    }
}

struct BoundHostServer {
    listener: TcpListener,
    local_addr: SocketAddr,
    state: Arc<HostState>,
    router: Router,
}

#[derive(Default)]
struct StartupBookGuard(Vec<Arc<RwLock<Book>>>);

impl StartupBookGuard {
    fn track(&mut self, book: Book) -> Arc<RwLock<Book>> {
        let book = Arc::new(RwLock::new(book));
        self.0.push(Arc::clone(&book));
        book
    }

    fn disarm(mut self) {
        self.0.clear();
    }
}

impl Drop for StartupBookGuard {
    fn drop(&mut self) {
        for book in &self.0 {
            book.write()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .lock();
        }
    }
}

async fn bind_host_server(
    cfg: &HostConfig,
    options: &HostRuntimeOptions,
    book: Book,
    legacy_token: Option<Zeroizing<Vec<u8>>>,
) -> Result<BoundHostServer, String> {
    let mut startup_books = StartupBookGuard::default();
    let book = startup_books.track(book);
    let bind_addr = validate_loopback_bind(cfg.bind_addr)?;
    let aliases = options
        .books_config
        .as_deref()
        .map(|path| preflight_books_config(&cfg.book_dir, path))
        .transpose()?
        .unwrap_or_default();

    // Optional OAuth 2.1 + PKCE state.
    let oauth_state = match (&options.oauth_issuer, &options.oauth_admin_secret_file) {
        (Some(issuer), Some(secret_path)) => {
            let secret_str = read_bounded_secret_file(
                secret_path,
                "CAISHEN_OAUTH_ADMIN_SECRET_FILE",
                "OAuth admin secret",
            )?;
            let admin_secret = Zeroizing::new(secret_str.as_bytes().to_vec());
            drop(secret_str);
            Some(Arc::new(OAuthState::new(OAuthConfig {
                issuer: issuer.clone(),
                admin_secret,
                token_ttl_secs: options.oauth_token_ttl_secs,
            })?))
        }
        (None, None) => None,
        _ => {
            return Err(
                "OAuth 2.1 requires BOTH --oauth-issuer and --oauth-admin-secret-file".to_string(),
            );
        }
    };

    let token_registry = Arc::new(TokenRegistry::new(
        legacy_token,
        options.mcp_default_permissions.clone(),
        options.tokens_file.clone(),
        oauth_state,
    )?);
    let rate_limiter = Arc::new(RateLimiter::new(options.rate_limit));
    let session_ttl = Duration::from_secs(options.session_ttl_secs.max(1));

    // Primary book setup.
    let undo_ledger = Arc::new(UndoLedger::new());
    let import_store = Arc::new(ImportSessionStore::new());
    let backup_seq = Arc::new(AtomicU64::new(1));
    let mcp_backend = Arc::new(HostMcpBackend::with_import_store(
        Arc::clone(&book),
        Arc::clone(&undo_ledger),
        Arc::clone(&import_store),
        cfg.backup_dir.clone(),
        Arc::clone(&backup_seq),
        false,
    ));
    let mcp_sessions = Arc::new(McpSessionRegistry::with_ttl(mcp_backend, session_ttl));
    mcp_sessions.attach_progress_sink();

    // Optional multi-book alias hosting (`--books-config <json>`).
    let mut alias_books = HashMap::new();
    for entry in aliases {
        let pass = read_bounded_secret_file(
            &entry.passphrase_file,
            "books_config.passphrase_file",
            &format!("book '{}' passphrase", entry.alias),
        )?;
        let alias_host_cfg = HostConfig {
            book_dir: entry.book_dir.clone(),
            backup_dir: entry.backup_dir.clone(),
            bind_addr,
            time_zone: entry.time_zone.clone(),
            fail_migrate_for_test: false,
        };
        let alias_book = open_or_create_and_migrate(&alias_host_cfg, pass)?;
        let alias_book_lock = startup_books.track(alias_book);
        let alias_undo = Arc::new(UndoLedger::new());
        let alias_import = Arc::new(ImportSessionStore::new());
        let alias_backend = Arc::new(HostMcpBackend::with_import_store(
            Arc::clone(&alias_book_lock),
            Arc::clone(&alias_undo),
            alias_import,
            entry.backup_dir.clone(),
            Arc::new(AtomicU64::new(1)),
            false,
        ));
        let alias_sessions = Arc::new(McpSessionRegistry::with_ttl(alias_backend, session_ttl));
        alias_sessions.attach_progress_sink();
        alias_books.insert(
            entry.alias,
            AliasBookSlot {
                book: alias_book_lock,
                undo_ledger: alias_undo,
                mcp_sessions: alias_sessions,
            },
        );
    }

    let state = Arc::new(HostState {
        book,
        token_registry,
        rate_limiter,
        proxy_trust: options.proxy_trust,
        allowed_origins: options.allowed_origins.clone(),
        backup_dir: cfg.backup_dir.clone(),
        backup_seq,
        undo_ledger,
        import_store,
        mcp_sessions,
        alias_books,
    });

    let listener = TcpListener::bind(bind_addr)
        .await
        .map_err(|e| format!("bind {bind_addr} failed: {e}"))?;
    let local_addr = listener.local_addr().map_err(|e| e.to_string())?;
    let router = build_router(Arc::clone(&state));
    startup_books.disarm();
    Ok(BoundHostServer {
        listener,
        local_addr,
        state,
        router,
    })
}

/// Starts `caishen host` on `127.0.0.1` with default runtime options for headless tests.
pub async fn run_host_for_test(
    cfg: HostConfig,
    passphrase: &str,
    token: &str,
    today_override: Option<Date>,
) -> Result<HostServerHandle, String> {
    run_host_with_options_for_test(
        cfg,
        HostRuntimeOptions::default(),
        passphrase,
        Some(token),
        today_override,
    )
    .await
}

/// Starts `caishen host` on `127.0.0.1` with explicit [`HostRuntimeOptions`] (multi-token,
/// OAuth 2.1, custom origins, session TTL, multi-book aliases, rate limits) for integration tests.
pub async fn run_host_with_options_for_test(
    cfg: HostConfig,
    options: HostRuntimeOptions,
    passphrase: &str,
    legacy_token: Option<&str>,
    today_override: Option<Date>,
) -> Result<HostServerHandle, String> {
    let pass_z = Zeroizing::new(passphrase.to_string());
    let tok_z = legacy_token.map(|t| Zeroizing::new(t.as_bytes().to_vec()));
    if let Some(t) = legacy_token {
        let _ = LoadedSecrets::from_raw(passphrase, t)?;
    }
    if let Some(ref path) = options.books_config {
        preflight_books_config(&cfg.book_dir, path)?;
    }
    let mut book = open_or_create_and_migrate(&cfg, pass_z)?;
    book.set_today_override(today_override);

    let bound = bind_host_server(&cfg, &options, book, tok_z).await?;
    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
    let listener = bound.listener;
    let router = bound.router;
    let state_shutdown = Arc::clone(&bound.state);
    let join = tokio::spawn(async move {
        let _ = axum::serve(listener, router)
            .with_graceful_shutdown(async move {
                let _ = shutdown_rx.await;
                state_shutdown.close_all_sessions();
            })
            .await;
    });

    Ok(HostServerHandle {
        addr: bound.local_addr,
        state: bound.state,
        shutdown_tx: Some(shutdown_tx),
        join: Some(join),
    })
}

/// Serves an already-opened, already-migrated [`Book`] on `127.0.0.1` with default options.
pub async fn serve_book(
    cfg: HostConfig,
    book: Book,
    token: Zeroizing<Vec<u8>>,
) -> Result<(), String> {
    serve_book_with_options(cfg, HostRuntimeOptions::default(), book, Some(token)).await
}

/// Serves an already-opened, already-migrated [`Book`] with full [`HostRuntimeOptions`] and
/// Unix `SIGHUP` hot-reload for `CAISHEN_TOKENS_FILE` until SIGINT/SIGTERM.
pub async fn serve_book_with_options(
    cfg: HostConfig,
    options: HostRuntimeOptions,
    book: Book,
    legacy_token: Option<Zeroizing<Vec<u8>>>,
) -> Result<(), String> {
    let bound = bind_host_server(&cfg, &options, book, legacy_token).await?;
    eprintln!(
        "caishen host listening on http://{} (loopback only)",
        bound.local_addr
    );

    #[cfg(unix)]
    let sighup_handle = {
        let token_registry = Arc::clone(&bound.state.token_registry);
        tokio::spawn(async move {
            if let Ok(mut sig) =
                tokio::signal::unix::signal(tokio::signal::unix::SignalKind::hangup())
            {
                while sig.recv().await.is_some() {
                    match token_registry.reload_tokens_file() {
                        Ok(n) => eprintln!("caishen host reloaded {n} token(s) on SIGHUP"),
                        Err(e) => eprintln!("caishen host SIGHUP token reload failed: {e}"),
                    }
                }
            }
        })
    };

    let state_shutdown = Arc::clone(&bound.state);
    axum::serve(bound.listener, bound.router)
        .with_graceful_shutdown(async move {
            shutdown_signal().await;
            state_shutdown.close_all_sessions();
        })
        .await
        .map_err(|e| format!("server error: {e}"))?;

    #[cfg(unix)]
    sighup_handle.abort();

    bound.state.lock_all_books();
    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sig.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{IpAddr, Ipv4Addr};

    #[tokio::test]
    async fn host_sets_no_store_and_nosniff_security_headers_on_all_responses() {
        let tmp = tempfile::tempdir().unwrap();
        let cfg = HostConfig {
            book_dir: tmp.path().join("book"),
            backup_dir: None,
            bind_addr: SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0),
            time_zone: "UTC".to_string(),
            fail_migrate_for_test: false,
        };
        let handle = run_host_for_test(cfg, "qa-verify-pass-1234", "qa-verify-tok-5678", None)
            .await
            .unwrap();
        let client = reqwest::Client::new();

        for (url, expected_status) in [
            (format!("http://{}/api/v1/health", handle.addr()), 200),
            (format!("http://{}/api/v1/status", handle.addr()), 401),
        ] {
            let resp = client.get(&url).send().await.unwrap();
            assert_eq!(resp.status().as_u16(), expected_status);
            assert_eq!(
                resp.headers()
                    .get("cache-control")
                    .and_then(|v| v.to_str().ok()),
                Some("no-store")
            );
            assert_eq!(
                resp.headers().get("pragma").and_then(|v| v.to_str().ok()),
                Some("no-cache")
            );
            assert_eq!(
                resp.headers()
                    .get("x-content-type-options")
                    .and_then(|v| v.to_str().ok()),
                Some("nosniff")
            );
            assert_eq!(
                resp.headers()
                    .get("referrer-policy")
                    .and_then(|v| v.to_str().ok()),
                Some("no-referrer")
            );
        }

        handle.shutdown().await;
    }

    #[test]
    fn validate_backup_root_and_dest_rejects_traversal_symlinks_and_collisions() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("backups");
        std::fs::create_dir(&root).unwrap();

        for bad_name in [
            "",
            ".",
            "..",
            "../escape",
            "nested/child",
            r"nested\child",
            "/abs",
        ] {
            let err = validate_backup_root_and_dest(&root, bad_name).unwrap_err();
            assert_eq!(err.status, 400, "bad_name={bad_name:?}");
            assert_eq!(err.code, "invalid_backup_name", "bad_name={bad_name:?}");
        }

        let existing = root.join("backup-1");
        std::fs::create_dir(&existing).unwrap();
        let collision = validate_backup_root_and_dest(&root, "backup-1").unwrap_err();
        assert_eq!(collision.status, 409);
        assert_eq!(collision.code, "backup_destination_exists");

        #[cfg(unix)]
        {
            let link_root = tmp.path().join("symlink-root");
            std::os::unix::fs::symlink(&root, &link_root).unwrap();
            let err = validate_backup_root_and_dest(&link_root, "backup-2").unwrap_err();
            assert_eq!(err.status, 400);
            assert_eq!(err.code, "invalid_backup_root");
        }

        let ok_dest = validate_backup_root_and_dest(&root, "backup-2").unwrap();
        assert_eq!(ok_dest, root.join("backup-2"));
    }

    #[test]
    fn check_schema_version_validates_missing_malformed_duplicate_and_mismatch() {
        let empty = HeaderMap::new();
        assert_eq!(
            check_schema_version(&empty).unwrap().status(),
            StatusCode::BAD_REQUEST
        );

        let mut dup = HeaderMap::new();
        dup.append(
            HEADER_SCHEMA_VERSION,
            HeaderValue::from_str(&SCHEMA_VERSION.to_string()).unwrap(),
        );
        dup.append(
            HEADER_SCHEMA_VERSION,
            HeaderValue::from_str(&SCHEMA_VERSION.to_string()).unwrap(),
        );
        assert_eq!(
            check_schema_version(&dup).unwrap().status(),
            StatusCode::BAD_REQUEST
        );

        for bad in ["", "   ", "abc", "16.5"] {
            let mut h = HeaderMap::new();
            h.insert(HEADER_SCHEMA_VERSION, HeaderValue::from_str(bad).unwrap());
            assert_eq!(
                check_schema_version(&h).unwrap().status(),
                StatusCode::BAD_REQUEST,
                "bad={bad:?}"
            );
        }

        let mut older = HeaderMap::new();
        older.insert(
            HEADER_SCHEMA_VERSION,
            HeaderValue::from_str(&(SCHEMA_VERSION - 1).to_string()).unwrap(),
        );
        assert_eq!(
            check_schema_version(&older).unwrap().status(),
            StatusCode::CONFLICT
        );

        let mut exact = HeaderMap::new();
        exact.insert(
            HEADER_SCHEMA_VERSION,
            HeaderValue::from_str(&SCHEMA_VERSION.to_string()).unwrap(),
        );
        assert!(check_schema_version(&exact).is_none());
    }

    #[test]
    fn undo_ledger_bounds_history_lists_items_and_chains_versions() {
        let ledger = UndoLedger::new();
        let make_edit = |account_id: i64, previous_version: i64, written_version: i64| SessionEdit {
            account_id,
            previous_version,
            written_version,
            previous_last_checked: Some(Date::from_ymd(2026, 6, 1)),
            inserted_observation_id: None,
            edit_as_of: Some(Date::from_ymd(2026, 6, 2)),
            previous_notes: None,
            previous_secret_note: None,
        };

        let first = ledger.record(make_edit(1, 1, 2));
        for v in 2..=(MAX_UNDO_HISTORY as i64 + 3) {
            ledger.record(make_edit(99, v, v + 1));
        }
        assert_eq!(ledger.len(), MAX_UNDO_HISTORY);
        assert!(ledger.peek_entry(first).is_none());
        assert_eq!(ledger.list_history().len(), MAX_UNDO_HISTORY);

        let tok_a = ledger.record(make_edit(7, 1, 2));
        let tok_b = ledger.record(make_edit(7, 2, 3));
        ledger.complete_undone(tok_b, 7, 2, 4);
        assert!(ledger.peek_entry(tok_b).is_none());
        match ledger.peek_entry(tok_a).unwrap().kind {
            UndoEntryKind::Account(edit) => assert_eq!(edit.written_version, 4),
            UndoEntryKind::SessionBacked { .. } => panic!("expected Account entry"),
        }
    }
}
