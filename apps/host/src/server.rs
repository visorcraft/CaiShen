use std::collections::VecDeque;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

use axum::extract::{DefaultBodyLimit, Path as AxumPath, Request, State};
use axum::http::header::HeaderName;
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use caishen_core::{
    about_info, BalanceEdit, Book, Date, SaveBalance, SaveOutcome, Session, SessionEdit,
    UndoOutcome, Uuid, MAX_UNDO_HISTORY, SCHEMA_VERSION,
};
use serde::Deserialize;
use serde_json::{json, Value};
use subtle::ConstantTimeEq;
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use zeroize::Zeroizing;

use crate::config::{
    open_or_create_and_migrate, validate_loopback_bind, HostConfig, LoadedSecrets, ENV_PASSPHRASE,
    ENV_PASSPHRASE_FILE, ENV_TOKEN, ENV_TOKEN_FILE,
};
use crate::mcp::{
    handle_mcp_delete, handle_mcp_get, handle_mcp_post, HostMcpBackend, McpSessionRegistry,
};
use crate::rpc::{dispatch_rpc, is_mutating_rpc, RpcError};

pub const HEADER_SCHEMA_VERSION: &str = "x-caishen-schema-version";
pub const HEADER_UNDO_TOKEN: &str = "x-caishen-undo-token";

pub const MAX_COMMAND_REQUEST_BYTES: usize = 64 * 1024;
pub const MAX_EMPTY_COMMAND_REQUEST_BYTES: usize = 16 * 1024;
pub const MAX_RPC_REQUEST_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_ATTACHMENT_REQUEST_BYTES: usize = 16 * 1024 * 1024;

#[derive(Clone)]
enum UndoEntry {
    Account(SessionEdit),
    SessionBacked {
        session: Arc<Session>,
        account_id: i64,
        previous_version: i64,
    },
}

/// Server-side bounded undo ledger issuing opaque [`Uuid`] tokens for host-committed edits.
///
/// Clients never construct or submit [`SessionEdit`] records; `undo_edit` accepts only an opaque
/// server-issued `undo_token` and replays the server-recorded edit.
#[derive(Default)]
pub struct UndoLedger {
    entries: Mutex<VecDeque<(Uuid, UndoEntry)>>,
}

impl UndoLedger {
    pub fn new() -> Self {
        Self {
            entries: Mutex::new(VecDeque::with_capacity(MAX_UNDO_HISTORY)),
        }
    }

    pub fn record(&self, edit: SessionEdit) -> Uuid {
        self.record_entry(UndoEntry::Account(edit))
    }

    pub fn record_session_edit(
        &self,
        session: Session,
        account_id: i64,
        previous_version: i64,
    ) -> Uuid {
        self.record_entry(UndoEntry::SessionBacked {
            session: Arc::new(session),
            account_id,
            previous_version,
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
        guard.iter().find(|(t, _)| *t == token).map(|(_, e)| e.clone())
    }

    pub fn undo_token(&self, token: Uuid, book: &mut Book) -> Result<UndoOutcome, RpcError> {
        let Some(entry) = self.peek_entry(token) else {
            return Err(RpcError::bad_request(
                "invalid_undo_token",
                "unknown or expired undo token",
            ));
        };
        let (outcome, account_id, previous_version) = match entry {
            UndoEntry::Account(edit) => {
                let session = Session::new();
                session.note_edit(edit.clone());
                let outcome = book.undo_last(&session).map_err(RpcError::from_book)?;
                (outcome, edit.account_id, edit.previous_version)
            }
            UndoEntry::SessionBacked {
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
        // Keep chained undo entries valid under monotonic version bumps after undo.
        for (_, entry) in guard.iter_mut() {
            match entry {
                UndoEntry::Account(edit) => {
                    if edit.account_id == account_id && edit.written_version == previous_version {
                        edit.written_version = new_version;
                    }
                }
                UndoEntry::SessionBacked {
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

pub struct HostState {
    book: Arc<RwLock<Book>>,
    token: Zeroizing<Vec<u8>>,
    backup_dir: Option<PathBuf>,
    backup_seq: Arc<AtomicU64>,
    undo_ledger: Arc<UndoLedger>,
    mcp_sessions: Arc<McpSessionRegistry>,
}

impl HostState {
    fn verify_bearer(&self, headers: &HeaderMap) -> bool {
        let Some(raw) = headers
            .get(axum::http::header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
        else {
            return false;
        };
        let Some(provided) = raw.strip_prefix("Bearer ") else {
            return false;
        };
        let a = provided.as_bytes();
        let b = self.token.as_slice();
        if a.len() != b.len() || a.is_empty() {
            return false;
        }
        bool::from(a.ct_eq(b))
    }

    pub fn undo_ledger(&self) -> &Arc<UndoLedger> {
        &self.undo_ledger
    }

    pub fn mcp_sessions(&self) -> &Arc<McpSessionRegistry> {
        &self.mcp_sessions
    }
}

fn bad_schema_header(code: &'static str) -> Response {
    (StatusCode::BAD_REQUEST, Json(json!({ "code": code }))).into_response()
}

/// Validates the required `X-Caishen-Schema-Version` header on every mutating route.
///
/// Absent, blank, duplicate, non-UTF-8, or non-integer values are rejected with `400`;
/// mismatched integer versions are rejected with `409 schema_mismatch`.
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

fn unauthorized() -> Response {
    (StatusCode::UNAUTHORIZED, Json(json!({ "code": "unauthorized" }))).into_response()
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

/// Middleware applying defense-in-depth HTTP security headers to every host API response so
/// balances and revealed secrets are never cached by intermediaries or MIME-sniffed.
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

/// Middleware enforcing bearer authentication BEFORE any request body extraction or buffering.
async fn require_bearer_auth(
    State(state): State<Arc<HostState>>,
    req: Request,
    next: Next,
) -> Response {
    if !state.verify_bearer(req.headers()) {
        return unauthorized();
    }
    next.run(req).await
}

/// Middleware enforcing `X-Caishen-Schema-Version` BEFORE body extraction on mutating commands.
async fn require_schema_version_mw(req: Request, next: Next) -> Response {
    if let Some(resp) = check_schema_version(req.headers()) {
        return resp;
    }
    next.run(req).await
}

/// Middleware enforcing `X-Caishen-Schema-Version` BEFORE body extraction on mutating RPC routes.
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

/// Strict command envelope forbidding client-supplied snapshot rows (`SPEC.md` §5, `PLAN.md` Task 11).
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
    // Hosted backup NEVER accepts a destination path from the client (`SPEC.md` §19, `PLAN.md` Task 11).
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
    let res = tokio::task::spawn_blocking(move || {
        dispatch_rpc(&book_lock, &undo_ledger, &method, params)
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
        .merge(commands_router)
        .merge(rpc_router)
        .layer(middleware::from_fn_with_state(
            Arc::clone(&state),
            require_bearer_auth,
        ));

    Router::new()
        .route(
            "/api/v1/health",
            get(handle_health).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .merge(authed_router)
        .layer(middleware::from_fn(security_headers_mw))
        .with_state(state)
}

/// Running host server handle returned by [`run_host_for_test`].
pub struct HostServerHandle {
    addr: SocketAddr,
    book: Arc<RwLock<Book>>,
    undo_ledger: Arc<UndoLedger>,
    shutdown_tx: Option<oneshot::Sender<()>>,
    join: Option<tokio::task::JoinHandle<()>>,
}

impl HostServerHandle {
    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    pub fn book(&self) -> &Arc<RwLock<Book>> {
        &self.book
    }

    pub fn undo_ledger(&self) -> &Arc<UndoLedger> {
        &self.undo_ledger
    }

    pub async fn shutdown(mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        if let Some(join) = self.join.take() {
            let _ = join.await;
        }
        if let Ok(mut book) = self.book.write() {
            book.lock();
        }
    }
}

struct BoundHostServer {
    listener: TcpListener,
    local_addr: SocketAddr,
    book: Arc<RwLock<Book>>,
    undo_ledger: Arc<UndoLedger>,
    mcp_sessions: Arc<McpSessionRegistry>,
    router: Router,
}

async fn bind_host_server(
    cfg: &HostConfig,
    book: Book,
    token: Zeroizing<Vec<u8>>,
) -> Result<BoundHostServer, String> {
    let bind_addr = validate_loopback_bind(cfg.bind_addr)?;
    let book = Arc::new(RwLock::new(book));
    let undo_ledger = Arc::new(UndoLedger::new());
    let backup_seq = Arc::new(AtomicU64::new(1));
    let mcp_backend = Arc::new(HostMcpBackend::new(
        Arc::clone(&book),
        Arc::clone(&undo_ledger),
        cfg.backup_dir.clone(),
        Arc::clone(&backup_seq),
        false,
    ));
    let mcp_sessions = Arc::new(McpSessionRegistry::new(mcp_backend));
    let state = Arc::new(HostState {
        book: Arc::clone(&book),
        token,
        backup_dir: cfg.backup_dir.clone(),
        backup_seq,
        undo_ledger: Arc::clone(&undo_ledger),
        mcp_sessions: Arc::clone(&mcp_sessions),
    });

    let listener = TcpListener::bind(bind_addr)
        .await
        .map_err(|e| format!("bind {bind_addr} failed: {e}"))?;
    let local_addr = listener.local_addr().map_err(|e| e.to_string())?;
    let router = build_router(state);
    Ok(BoundHostServer {
        listener,
        local_addr,
        book,
        undo_ledger,
        mcp_sessions,
        router,
    })
}

/// Starts `caishen host` on `127.0.0.1` for headless multi-threaded integration tests.
pub async fn run_host_for_test(
    cfg: HostConfig,
    passphrase: &str,
    token: &str,
    today_override: Option<Date>,
) -> Result<HostServerHandle, String> {
    let secrets = LoadedSecrets::from_raw(passphrase, token)?;
    let (pass_z, tok_z) = secrets.into_parts();
    let mut book = open_or_create_and_migrate(&cfg, pass_z)?;
    book.set_today_override(today_override);

    let bound = bind_host_server(&cfg, book, tok_z).await?;
    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
    let listener = bound.listener;
    let router = bound.router;
    let mcp_sessions = bound.mcp_sessions;
    let join = tokio::spawn(async move {
        let _ = axum::serve(listener, router)
            .with_graceful_shutdown(async move {
                let _ = shutdown_rx.await;
                mcp_sessions.close_all();
            })
            .await;
    });

    Ok(HostServerHandle {
        addr: bound.local_addr,
        book: bound.book,
        undo_ledger: bound.undo_ledger,
        shutdown_tx: Some(shutdown_tx),
        join: Some(join),
    })
}

/// Serves an already-opened, already-migrated [`Book`] on `127.0.0.1` until SIGINT/SIGTERM.
pub async fn serve_book(
    cfg: HostConfig,
    book: Book,
    token: Zeroizing<Vec<u8>>,
) -> Result<(), String> {
    let bound = bind_host_server(&cfg, book, token).await?;
    eprintln!(
        "caishen host listening on http://{} (loopback only)",
        bound.local_addr
    );

    let mcp_sessions = bound.mcp_sessions;
    axum::serve(bound.listener, bound.router)
        .with_graceful_shutdown(async move {
            shutdown_signal().await;
            mcp_sessions.close_all();
        })
        .await
        .map_err(|e| format!("server error: {e}"))?;

    if let Ok(mut b) = bound.book.write() {
        b.lock();
    }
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

        for bad_name in ["", ".", "..", "../escape", "nested/child", r"nested\child", "/abs"] {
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
    fn undo_ledger_bounds_history_and_chains_versions_on_undo() {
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
        assert!(ledger.peek_entry(first).is_none(), "oldest entry should be evicted");

        // Record two sequential edits on account 7 and verify complete_undone rewrites the chained version.
        let tok_a = ledger.record(make_edit(7, 1, 2));
        let tok_b = ledger.record(make_edit(7, 2, 3));
        ledger.complete_undone(tok_b, 7, 2, 4);
        assert!(ledger.peek_entry(tok_b).is_none());
        match ledger.peek_entry(tok_a).unwrap() {
            UndoEntry::Account(edit) => assert_eq!(edit.written_version, 4),
            UndoEntry::SessionBacked { .. } => panic!("expected Account entry"),
        }
    }
}
