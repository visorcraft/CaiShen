use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::body::Bytes;
use axum::extract::{OriginalUri, Path as AxumPath, Query, State};
use axum::http::header::{CONTENT_TYPE, LOCATION};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{Html, IntoResponse, Response};
use axum::Json;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use caishen_mcp::{McpPermissions, ALL_MCP_SCOPES};
use serde::Deserialize;
use serde_json::{json, Value};
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

use crate::auth::{sha256_bytes, AuthPrincipal};
use crate::config::validate_oauth_token_ttl;
use crate::server::{oauth_rate_limited, HostState, OAUTH_AUTHORIZE_RATE_LIMIT_MESSAGE};

const MAX_OAUTH_CLIENTS: usize = 256;
const MAX_OAUTH_CODES: usize = 256;
const MAX_OAUTH_TOKENS: usize = 512;
const MAX_CSRF_NONCES: usize = 512;
const AUTH_CODE_TTL: Duration = Duration::from_secs(300);
const CSRF_TTL: Duration = Duration::from_secs(600);
pub const DEFAULT_OAUTH_TOKEN_TTL_SECS: u64 = 3600;

/// Configuration enabling self-hosted OAuth 2.1 + PKCE (`S256`) on `caishen host`.
///
/// The `admin_secret` authenticates consent approval on `/oauth/authorize` and MUST NEVER be
/// the book encryption passphrase.
pub struct OAuthConfig {
    pub issuer: String,
    pub admin_secret: Zeroizing<Vec<u8>>,
    pub token_ttl_secs: u64,
}

#[derive(Debug, Clone)]
struct RegisteredClient {
    client_name: String,
    redirect_uris: Vec<String>,
    created_at: Instant,
}

struct PendingAuthCode {
    client_id: String,
    redirect_uri: String,
    code_challenge: String,
    scopes: Vec<String>,
    expires_at: Instant,
}

struct IssuedAccessToken {
    token_id: String,
    permissions: McpPermissions,
    expires_at: Instant,
}

/// Self-hosted OAuth 2.1 + PKCE (`S256`) state mounted on `caishen host`.
pub struct OAuthState {
    issuer: String,
    issuer_url: reqwest::Url,
    admin_secret_hash: [u8; 32],
    token_ttl: Duration,
    clients: Mutex<HashMap<String, RegisteredClient>>,
    csrf_nonces: Mutex<HashMap<String, Instant>>,
    auth_codes: Mutex<HashMap<[u8; 32], PendingAuthCode>>,
    access_tokens: Mutex<HashMap<[u8; 32], IssuedAccessToken>>,
}

fn random_token_urlsafe(num_bytes: usize) -> Result<Zeroizing<String>, String> {
    let mut buf = Zeroizing::new(vec![0u8; num_bytes]);
    getrandom::fill(&mut buf).map_err(|e| format!("CSPRNG error: {e}"))?;
    Ok(Zeroizing::new(URL_SAFE_NO_PAD.encode(&*buf)))
}

fn is_valid_redirect_uri(uri: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(uri.trim()) else {
        return false;
    };
    if parsed.fragment().is_some() {
        return false;
    }
    match parsed.scheme() {
        "https" => parsed.host_str().is_some(),
        "http" => matches!(
            parsed.host_str(),
            Some("127.0.0.1") | Some("localhost") | Some("[::1]")
        ),
        _ => false,
    }
}

fn redirect_uri_csp_origin(uri: &str) -> Option<String> {
    let parsed = reqwest::Url::parse(uri.trim()).ok()?;
    let origin = parsed.origin().ascii_serialization();
    if origin == "null"
        || origin.is_empty()
        || origin
            .bytes()
            .any(|b| b <= b' ' || matches!(b, b';' | b',' | b'\'' | b'"'))
    {
        return None;
    }
    Some(origin)
}

fn html_escape(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#x27;"),
            other => out.push(other),
        }
    }
    out
}

fn percent_decode_form(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
        } else if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(b) = u8::from_str_radix(hex_str, 16) {
                    out.push(b);
                    i += 3;
                    continue;
                }
            }
            out.push(bytes[i]);
            i += 1;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_form_pairs(body: &[u8]) -> Vec<(String, String)> {
    let raw = String::from_utf8_lossy(body);
    let mut out = Vec::new();
    for pair in raw.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (k, v) = match pair.split_once('=') {
            Some((k, v)) => (k, v),
            None => (pair, ""),
        };
        out.push((percent_decode_form(k), percent_decode_form(v)));
    }
    out
}

impl OAuthState {
    pub fn new(cfg: OAuthConfig) -> Result<Self, String> {
        let issuer_url = reqwest::Url::parse(cfg.issuer.trim())
            .map_err(|_| "invalid OAuth issuer URL".to_string())?;
        if !(issuer_url.scheme() == "https"
            || (issuer_url.scheme() == "http" && issuer_url.host_str() == Some("127.0.0.1")))
            || issuer_url.host_str().is_none()
            || !issuer_url.username().is_empty()
            || issuer_url.password().is_some()
            || issuer_url.query().is_some()
            || issuer_url.fragment().is_some()
        {
            return Err(
                "OAuth issuer must be an HTTPS URL without credentials, query, or fragment (HTTP on 127.0.0.1 is allowed for local testing)"
                    .to_string(),
            );
        }
        let issuer = issuer_url.as_str().trim_end_matches('/').to_string();
        let token_ttl = Duration::from_secs(validate_oauth_token_ttl(cfg.token_ttl_secs)?);
        if cfg.admin_secret.is_empty() {
            return Err("OAuth admin secret must be non-empty".to_string());
        }
        let admin_secret_hash = sha256_bytes(&cfg.admin_secret);
        Ok(Self {
            issuer,
            issuer_url,
            admin_secret_hash,
            token_ttl,
            clients: Mutex::new(HashMap::new()),
            csrf_nonces: Mutex::new(HashMap::new()),
            auth_codes: Mutex::new(HashMap::new()),
            access_tokens: Mutex::new(HashMap::new()),
        })
    }

    pub fn issuer(&self) -> &str {
        &self.issuer
    }

    pub fn resource_metadata_url(&self) -> String {
        self.resource_metadata_url_for_path("")
    }

    fn issuer_path(&self) -> &str {
        self.issuer_url.path().trim_end_matches('/')
    }

    pub fn resource_metadata_url_for_path(&self, resource_path: &str) -> String {
        let origin = self.issuer_url.origin().ascii_serialization();
        let issuer_path = self.issuer_path();
        format!("{origin}/.well-known/oauth-protected-resource{issuer_path}{resource_path}")
    }

    pub fn www_authenticate_header(&self) -> String {
        format!(
            "Bearer resource_metadata=\"{}\"",
            self.resource_metadata_url()
        )
    }

    pub fn www_authenticate_header_for_path(&self, resource_path: Option<&str>) -> String {
        match resource_path {
            Some(path) => format!(
                "Bearer resource_metadata=\"{}\"",
                self.resource_metadata_url_for_path(path)
            ),
            None => self.www_authenticate_header(),
        }
    }

    pub fn verify_access_token(&self, digest: &[u8; 32]) -> Option<AuthPrincipal> {
        let now = Instant::now();
        let mut guard = self.access_tokens.lock().expect("oauth tokens lock poisoned");
        guard.retain(|_, v| now < v.expires_at);
        let mut matched = None;
        for (stored_hash, entry) in guard.iter() {
            if bool::from(digest.ct_eq(stored_hash)) && now < entry.expires_at {
                matched = Some(AuthPrincipal {
                    token_id: entry.token_id.clone(),
                    is_legacy_rpc_token: false,
                    allow_rpc: false,
                    mcp_permissions: entry.permissions.clone(),
                });
            }
        }
        matched
    }

    fn verify_admin_secret(&self, candidate: &str) -> bool {
        if candidate.is_empty() {
            return false;
        }
        let digest = sha256_bytes(candidate.as_bytes());
        bool::from(digest.ct_eq(&self.admin_secret_hash))
    }

    fn issue_csrf_nonce(&self) -> Result<String, String> {
        let nonce = random_token_urlsafe(24)?.to_string();
        let now = Instant::now();
        let mut guard = self.csrf_nonces.lock().expect("csrf lock poisoned");
        guard.retain(|_, exp| now < *exp);
        if guard.len() >= MAX_CSRF_NONCES {
            guard.clear();
        }
        guard.insert(nonce.clone(), now + CSRF_TTL);
        Ok(nonce)
    }

    fn consume_csrf_nonce(&self, nonce: &str) -> bool {
        let now = Instant::now();
        let mut guard = self.csrf_nonces.lock().expect("csrf lock poisoned");
        guard.retain(|_, exp| now < *exp);
        guard.remove(nonce).is_some_and(|exp| now < exp)
    }
}

/// `GET /.well-known/oauth-protected-resource` (RFC 9728)
pub async fn handle_protected_resource_metadata(State(state): State<Arc<HostState>>) -> Response {
    let Some(oauth) = state.oauth() else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "oauth_not_enabled" })),
        )
            .into_response();
    };
    protected_resource_metadata(oauth, caishen_core::MCP_REMOTE_PATH)
}

pub async fn handle_protected_resource_metadata_scoped(
    State(state): State<Arc<HostState>>,
    AxumPath(suffix): AxumPath<String>,
    OriginalUri(uri): OriginalUri,
) -> Response {
    let Some(oauth) = state.oauth() else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "oauth_not_enabled" })),
        )
            .into_response();
    };
    if !suffix
        .split('/')
        .any(|segment| matches!(segment, "" | ".." | "."))
    {
        // Use the original path for matching so encoded slashes cannot change route segments.
        if let Some(resource_path) = uri
            .path()
            .strip_prefix("/.well-known/oauth-protected-resource")
        {
            let scoped = resource_path
                .strip_prefix(oauth.issuer_path())
                .filter(|path| state.is_mcp_resource_path(path));
            if let Some(path) = scoped.or_else(|| {
                state
                    .is_mcp_resource_path(resource_path)
                    .then_some(resource_path)
            }) {
                return protected_resource_metadata(oauth, path);
            }
        }
    }
    (
        StatusCode::NOT_FOUND,
        Json(json!({ "error": "resource_not_found" })),
    )
        .into_response()
}

fn protected_resource_metadata(oauth: &OAuthState, path: &str) -> Response {
    let issuer = oauth.issuer();
    Json(json!({
        "resource": format!("{issuer}{path}"),
        "authorization_servers": [issuer],
        "scopes_supported": ALL_MCP_SCOPES,
        "bearer_methods_supported": ["header"],
    }))
    .into_response()
}

/// `GET /.well-known/oauth-authorization-server` (RFC 8414)
pub async fn handle_authorization_server_metadata(State(state): State<Arc<HostState>>) -> Response {
    let Some(oauth) = state.oauth() else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "oauth_not_enabled" })),
        )
            .into_response();
    };
    let issuer = oauth.issuer();
    (
        StatusCode::OK,
        Json(json!({
            "issuer": issuer,
            "authorization_endpoint": format!("{issuer}/oauth/authorize"),
            "token_endpoint": format!("{issuer}/oauth/token"),
            "registration_endpoint": format!("{issuer}/oauth/register"),
            "response_types_supported": ["code"],
            "grant_types_supported": ["authorization_code"],
            "code_challenge_methods_supported": ["S256"],
            "token_endpoint_auth_methods_supported": ["none"],
            "scopes_supported": ALL_MCP_SCOPES,
        })),
    )
        .into_response()
}

#[derive(Debug, Deserialize)]
pub struct RegisterClientRequest {
    #[serde(default)]
    client_name: Option<String>,
    redirect_uris: Vec<String>,
}

/// `POST /oauth/register` (RFC 7591 Dynamic Client Registration)
pub async fn handle_oauth_register(
    State(state): State<Arc<HostState>>,
    Json(req): Json<RegisterClientRequest>,
) -> Response {
    let Some(oauth) = state.oauth() else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "oauth_not_enabled" })),
        )
            .into_response();
    };
    if req.redirect_uris.is_empty() || !req.redirect_uris.iter().all(|u| is_valid_redirect_uri(u)) {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({
                "error": "invalid_redirect_uri",
                "error_description": "redirect_uris must contain valid https:// or loopback redirect URIs without fragments"
            })),
        )
            .into_response();
    }
    let Ok(client_id_z) = random_token_urlsafe(18) else {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": "server_error" })),
        )
            .into_response();
    };
    let client_id = format!("caishen-client-{}", *client_id_z);
    let client_name = req
        .client_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("MCP Client")
        .chars()
        .take(120)
        .collect::<String>();

    let mut guard = oauth.clients.lock().expect("oauth clients lock poisoned");
    if guard.len() >= MAX_OAUTH_CLIENTS {
        if let Some(oldest_key) = guard
            .iter()
            .min_by_key(|(_, c)| c.created_at)
            .map(|(k, _)| k.clone())
        {
            guard.remove(&oldest_key);
        }
    }
    guard.insert(
        client_id.clone(),
        RegisteredClient {
            client_name: client_name.clone(),
            redirect_uris: req.redirect_uris.clone(),
            created_at: Instant::now(),
        },
    );

    (
        StatusCode::CREATED,
        Json(json!({
            "client_id": client_id,
            "client_name": client_name,
            "redirect_uris": req.redirect_uris,
            "token_endpoint_auth_method": "none",
            "grant_types": ["authorization_code"],
            "response_types": ["code"],
        })),
    )
        .into_response()
}

#[derive(Debug, Deserialize)]
pub struct AuthorizeQuery {
    response_type: Option<String>,
    client_id: Option<String>,
    redirect_uri: Option<String>,
    code_challenge: Option<String>,
    code_challenge_method: Option<String>,
    state: Option<String>,
    scope: Option<String>,
}

/// `GET /oauth/authorize` renders the self-hosted consent page with `ledger:read` and
/// `ledger:write` checked by default, and `ledger:secrets`, `ledger:delete`, and `ledger:admin`
/// explicitly UNCHECKED by default with clear security warnings.
pub async fn handle_oauth_authorize_get(
    State(state): State<Arc<HostState>>,
    Query(q): Query<AuthorizeQuery>,
) -> Response {
    let Some(oauth) = state.oauth() else {
        return (StatusCode::NOT_FOUND, "OAuth 2.1 is not enabled on this host").into_response();
    };
    if q.response_type.as_deref() != Some("code") {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "unsupported_response_type" })),
        )
            .into_response();
    }
    if q.code_challenge_method.as_deref() != Some("S256") {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({
                "error": "invalid_request",
                "error_description": "PKCE code_challenge_method=S256 is required"
            })),
        )
            .into_response();
    }
    let Some(code_challenge) = q.code_challenge.as_deref().filter(|s| s.len() >= 32 && s.len() <= 128) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "invalid_request", "error_description": "invalid code_challenge" })),
        )
            .into_response();
    };
    let Some(client_id) = q.client_id.as_deref() else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "invalid_client" }))).into_response();
    };
    let Some(redirect_uri) = q.redirect_uri.as_deref() else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "invalid_redirect_uri" }))).into_response();
    };

    let client_name = {
        let guard = oauth.clients.lock().expect("oauth clients lock poisoned");
        let Some(client) = guard.get(client_id) else {
            return (StatusCode::BAD_REQUEST, Json(json!({ "error": "invalid_client" }))).into_response();
        };
        if !client.redirect_uris.iter().any(|u| u == redirect_uri) {
            return (StatusCode::BAD_REQUEST, Json(json!({ "error": "invalid_redirect_uri" }))).into_response();
        }
        client.client_name.clone()
    };

    let Ok(csrf) = oauth.issue_csrf_nonce() else {
        return (StatusCode::INTERNAL_SERVER_ERROR, "CSRF generation error").into_response();
    };

    let state_param = q.state.as_deref().unwrap_or("");
    let requested_scope = q.scope.as_deref().unwrap_or("ledger:read ledger:write");

    let html = format!(
        r#"<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Authorize CaiShen MCP Client</title>
<style>
body {{ font-family: system-ui, -apple-system, sans-serif; max-width: 560px; margin: 2rem auto; padding: 1.5rem; background: #0f172a; color: #f8fafc; }}
.card {{ background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 1.5rem; }}
h1 {{ margin-top: 0; font-size: 1.35rem; }}
.scope {{ display: block; margin: 0.75rem 0; padding: 0.65rem; border-radius: 8px; background: #0f172a; border: 1px solid #334155; }}
.warn {{ border-color: #f59e0b; }}
.warn-text {{ color: #fbbf24; font-size: 0.85rem; display: block; margin-top: 0.25rem; }}
input[type=password] {{ width: 100%; box-sizing: border-box; padding: 0.6rem; margin: 0.5rem 0 1rem; border-radius: 6px; border: 1px solid #475569; background: #0f172a; color: #f8fafc; }}
button {{ background: #10b981; color: #052e16; font-weight: 600; border: none; padding: 0.7rem 1.25rem; border-radius: 8px; cursor: pointer; }}
</style>
</head>
<body>
<div class="card">
<h1>Authorize {client_name}</h1>
<p>Client <code>{client_id}</code> requests access to your CaiShen ledger (requested: <code>{req_scope}</code>).</p>
<p>Redirect URI: <code>{redirect_uri}</code></p>
<form method="POST" action="/oauth/authorize">
<input type="hidden" name="csrf_token" value="{csrf}">
<input type="hidden" name="client_id" value="{client_id}">
<input type="hidden" name="redirect_uri" value="{redirect_uri}">
<input type="hidden" name="code_challenge" value="{code_challenge}">
<input type="hidden" name="code_challenge_method" value="S256">
<input type="hidden" name="state" value="{state_val}">
<fieldset style="border:none;padding:0;margin:1rem 0;">
<legend><strong>Select Permitted Scopes</strong></legend>
<label class="scope"><input type="checkbox" name="scope" value="ledger:read" checked> <strong>ledger:read</strong> - Read balances, net worth, budget, agenda, sign-up bonuses, education, and non-secret metadata.</label>
<label class="scope"><input type="checkbox" name="scope" value="ledger:write" checked> <strong>ledger:write</strong> - Create and update balances, notes, sign-up bonuses, budget lines, and records.</label>
<label class="scope warn"><input type="checkbox" name="scope" value="ledger:delete"> <strong>ledger:delete</strong> (Opt-in)<span class="warn-text">Warning: Allows permanent deletion of accounts, people, bonuses, properties, and records. Unchecked by default.</span></label>
<label class="scope warn"><input type="checkbox" name="scope" value="ledger:secrets"> <strong>ledger:secrets</strong> (Opt-in)<span class="warn-text">Warning: Allows decrypting and revealing stored passwords, PINs, CVVs, SSNs, and secret notes. Unchecked by default.</span></label>
<label class="scope warn"><input type="checkbox" name="scope" value="ledger:admin"> <strong>ledger:admin</strong> (Opt-in)<span class="warn-text">Warning: Allows server backup, compaction, and book administration operations. Unchecked by default.</span></label>
</fieldset>
<label><strong>OAuth Admin Secret</strong> (from <code>--oauth-admin-secret-file</code>, NOT your book passphrase):
<input type="password" name="admin_secret" required autocomplete="off"></label>
<button type="submit">Approve &amp; Issue Scoped Token</button>
</form>
</div>
</body>
</html>"#,
        client_name = html_escape(&client_name),
        client_id = html_escape(client_id),
        req_scope = html_escape(requested_scope),
        redirect_uri = html_escape(redirect_uri),
        csrf = html_escape(&csrf),
        code_challenge = html_escape(code_challenge),
        state_val = html_escape(state_param),
    );

    let mut resp = Html(html).into_response();
    let form_action = match redirect_uri_csp_origin(redirect_uri) {
        Some(origin) => format!("'self' {origin}"),
        None => "'self'".to_string(),
    };
    let csp = format!(
        "default-src 'none'; style-src 'unsafe-inline'; form-action {form_action}; frame-ancestors 'none'"
    );
    if let Ok(v) = HeaderValue::from_str(&csp) {
        resp.headers_mut()
            .insert(axum::http::header::CONTENT_SECURITY_POLICY, v);
    }
    resp
}

/// `POST /oauth/authorize` validates CSRF + admin secret and redirects with a single-use PKCE code.
pub async fn handle_oauth_authorize_post(
    State(state): State<Arc<HostState>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let Some(oauth) = state.oauth() else {
        return (StatusCode::NOT_FOUND, "OAuth 2.1 is not enabled").into_response();
    };
    let ip_key = state.client_ip_key(&headers);
    if let Some(retry_after) = state.rate_limiter().is_oauth_authorize_throttled(&ip_key) {
        return oauth_rate_limited(retry_after, OAUTH_AUTHORIZE_RATE_LIMIT_MESSAGE);
    }
    let pairs = parse_form_pairs(&body);
    let mut csrf = String::new();
    let mut client_id = String::new();
    let mut redirect_uri = String::new();
    let mut code_challenge = String::new();
    let mut code_challenge_method = String::new();
    let mut state_param = String::new();
    let mut admin_secret = Zeroizing::new(String::new());
    let mut scopes: Vec<String> = Vec::new();

    for (k, v) in pairs {
        match k.as_str() {
            "csrf_token" => csrf = v,
            "client_id" => client_id = v,
            "redirect_uri" => redirect_uri = v,
            "code_challenge" => code_challenge = v,
            "code_challenge_method" => code_challenge_method = v,
            "state" => state_param = v,
            "admin_secret" => *admin_secret = v,
            "scope" => {
                for tok in v.split(|c: char| c.is_ascii_whitespace() || c == ',') {
                    let t = tok.trim();
                    if !t.is_empty() {
                        scopes.push(t.to_string());
                    }
                }
            }
            _ => {}
        }
    }

    if !oauth.consume_csrf_nonce(&csrf) {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "invalid_csrf", "error_description": "expired or invalid consent form nonce" })),
        )
            .into_response();
    }
    if !oauth.verify_admin_secret(&admin_secret) {
        if let Err(retry_after) = state.rate_limiter().record_oauth_authorize_failure(&ip_key) {
            return oauth_rate_limited(retry_after, OAUTH_AUTHORIZE_RATE_LIMIT_MESSAGE);
        }
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "access_denied", "error_description": "invalid OAuth admin secret" })),
        )
            .into_response();
    }
    drop(admin_secret);

    if code_challenge_method != "S256" || code_challenge.len() < 32 {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "invalid_request", "error_description": "PKCE S256 required" })),
        )
            .into_response();
    }
    {
        let guard = oauth.clients.lock().expect("oauth clients lock poisoned");
        let Some(client) = guard.get(&client_id) else {
            return (StatusCode::BAD_REQUEST, Json(json!({ "error": "invalid_client" }))).into_response();
        };
        if !client.redirect_uris.iter().any(|u| u == &redirect_uri) {
            return (StatusCode::BAD_REQUEST, Json(json!({ "error": "invalid_redirect_uri" }))).into_response();
        }
    }
    if scopes.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "invalid_scope", "error_description": "select at least one scope" })),
        )
            .into_response();
    }
    if McpPermissions::from_scope_strings(&scopes).is_err() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "invalid_scope" })),
        )
            .into_response();
    }

    let Ok(code_raw) = random_token_urlsafe(32) else {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": "server_error" }))).into_response();
    };
    let code_hash = sha256_bytes(code_raw.as_bytes());
    {
        let now = Instant::now();
        let mut guard = oauth.auth_codes.lock().expect("oauth codes lock poisoned");
        guard.retain(|_, v| now < v.expires_at);
        if guard.len() >= MAX_OAUTH_CODES {
            guard.clear();
        }
        guard.insert(
            code_hash,
            PendingAuthCode {
                client_id,
                redirect_uri: redirect_uri.clone(),
                code_challenge,
                scopes,
                expires_at: now + AUTH_CODE_TTL,
            },
        );
    }

    let Ok(mut dest) = reqwest::Url::parse(&redirect_uri) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "invalid_redirect_uri" }))).into_response();
    };
    {
        let mut qp = dest.query_pairs_mut();
        qp.append_pair("code", &code_raw);
        if !state_param.is_empty() {
            qp.append_pair("state", &state_param);
        }
    }
    let mut resp = StatusCode::FOUND.into_response();
    if let Ok(loc) = HeaderValue::from_str(dest.as_str()) {
        resp.headers_mut().insert(LOCATION, loc);
    }
    resp
}

/// `POST /oauth/token` verifies PKCE `S256` (`BASE64URL(SHA256(code_verifier)) == code_challenge`),
/// burns the authorization code, and issues a short-lived scoped Bearer access token.
pub async fn handle_oauth_token(
    State(state): State<Arc<HostState>>,
    headers: axum::http::HeaderMap,
    body: Bytes,
) -> Response {
    let Some(oauth) = state.oauth() else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "oauth_not_enabled" })),
        )
            .into_response();
    };

    let is_json = headers
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|ct| ct.to_ascii_lowercase().contains("application/json"));

    let (grant_type, code, client_id, redirect_uri, code_verifier) = if is_json {
        let Ok(val) = serde_json::from_slice::<Value>(&body) else {
            return (StatusCode::BAD_REQUEST, Json(json!({ "error": "invalid_request" }))).into_response();
        };
        (
            val.get("grant_type").and_then(Value::as_str).unwrap_or("").to_string(),
            Zeroizing::new(val.get("code").and_then(Value::as_str).unwrap_or("").to_string()),
            val.get("client_id").and_then(Value::as_str).unwrap_or("").to_string(),
            val.get("redirect_uri").and_then(Value::as_str).unwrap_or("").to_string(),
            Zeroizing::new(val.get("code_verifier").and_then(Value::as_str).unwrap_or("").to_string()),
        )
    } else {
        let mut gt = String::new();
        let mut c = Zeroizing::new(String::new());
        let mut cid = String::new();
        let mut ruri = String::new();
        let mut cv = Zeroizing::new(String::new());
        for (k, v) in parse_form_pairs(&body) {
            match k.as_str() {
                "grant_type" => gt = v,
                "code" => *c = v,
                "client_id" => cid = v,
                "redirect_uri" => ruri = v,
                "code_verifier" => *cv = v,
                _ => {}
            }
        }
        (gt, c, cid, ruri, cv)
    };

    if grant_type != "authorization_code" {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "unsupported_grant_type" })),
        )
            .into_response();
    }
    if code.is_empty() || code_verifier.len() < 43 || code_verifier.len() > 128 {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "invalid_grant", "error_description": "missing code or invalid PKCE code_verifier" })),
        )
            .into_response();
    }

    let code_hash = sha256_bytes(code.as_bytes());
    let pending = {
        let now = Instant::now();
        let mut guard = oauth.auth_codes.lock().expect("oauth codes lock poisoned");
        guard.retain(|_, v| now < v.expires_at);
        guard.remove(&code_hash)
    };
    let Some(pending) = pending else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "invalid_grant", "error_description": "unknown, used, or expired authorization code" })),
        )
            .into_response();
    };
    if pending.client_id != client_id || pending.redirect_uri != redirect_uri {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "invalid_grant", "error_description": "client_id or redirect_uri mismatch" })),
        )
            .into_response();
    }

    // PKCE S256 verification: BASE64URL_NOPAD(SHA256(code_verifier)) == code_challenge
    let verifier_digest = sha256_bytes(code_verifier.as_bytes());
    let computed_challenge = URL_SAFE_NO_PAD.encode(verifier_digest);
    let challenge_ok = computed_challenge.len() == pending.code_challenge.len()
        && bool::from(computed_challenge.as_bytes().ct_eq(pending.code_challenge.as_bytes()));
    if !challenge_ok {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "invalid_grant", "error_description": "PKCE code_verifier verification failed" })),
        )
            .into_response();
    }

    let Ok(mut permissions) = McpPermissions::from_scope_strings(&pending.scopes) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "invalid_scope" }))).into_response();
    };
    permissions.allow_local_paths = false;

    let Ok(access_token) = random_token_urlsafe(32) else {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": "server_error" }))).into_response();
    };
    let token_hash = sha256_bytes(access_token.as_bytes());
    let token_id = format!("oauth:{}:{}", pending.client_id, hex::encode(&token_hash[..4]));
    let expires_in = oauth.token_ttl.as_secs();

    {
        let now = Instant::now();
        let mut guard = oauth.access_tokens.lock().expect("oauth tokens lock poisoned");
        guard.retain(|_, v| now < v.expires_at);
        if guard.len() >= MAX_OAUTH_TOKENS {
            if let Some(oldest) = guard
                .iter()
                .min_by_key(|(_, v)| v.expires_at)
                .map(|(k, _)| *k)
            {
                guard.remove(&oldest);
            }
        }
        guard.insert(
            token_hash,
            IssuedAccessToken {
                token_id,
                permissions,
                expires_at: now + oauth.token_ttl,
            },
        );
    }

    (
        StatusCode::OK,
        Json(json!({
            "access_token": &*access_token,
            "token_type": "Bearer",
            "expires_in": expires_in,
            "scope": pending.scopes.join(" "),
        })),
    )
        .into_response()
}
