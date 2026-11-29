use std::collections::HashSet;
use std::fmt;
use std::fs::{self, File, OpenOptions};
use std::io::Read;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Component, Path, PathBuf};

#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt;

use caishen_core::{book_schema, Book, BookError};
use caishen_mcp::{McpPermissions, ToolsetProfile};
use serde::Deserialize;
use zeroize::Zeroizing;

use crate::auth::RateLimitConfig;

/// Upper bound on host secret file size (`CAISHEN_PASSPHRASE_FILE` / `CAISHEN_TOKEN_FILE` /
/// `CAISHEN_TOKENS_FILE` / `CAISHEN_OAUTH_ADMIN_SECRET_FILE`) to prevent unbounded memory
/// allocation if pointed at a large file or special device.
pub const MAX_SECRET_FILE_BYTES: usize = 64 * 1024;

pub const ENV_PASSPHRASE: &str = "CAISHEN_PASSPHRASE";
pub const ENV_TOKEN: &str = "CAISHEN_TOKEN";
pub const ENV_PASSPHRASE_FILE: &str = "CAISHEN_PASSPHRASE_FILE";
pub const ENV_TOKEN_FILE: &str = "CAISHEN_TOKEN_FILE";
pub const ENV_TOKENS_FILE: &str = "CAISHEN_TOKENS_FILE";
pub const ENV_MCP_DEFAULT_SCOPES: &str = "CAISHEN_MCP_DEFAULT_SCOPES";
pub const ENV_ALLOWED_ORIGINS: &str = "CAISHEN_ALLOWED_ORIGINS";
pub const ENV_SESSION_TTL_SECS: &str = "CAISHEN_SESSION_TTL_SECS";
pub const ENV_OAUTH_ISSUER: &str = "CAISHEN_OAUTH_ISSUER";
pub const ENV_OAUTH_ADMIN_SECRET_FILE: &str = "CAISHEN_OAUTH_ADMIN_SECRET_FILE";
pub const ENV_TRUST_PROXY_HEADERS: &str = "CAISHEN_TRUST_PROXY_HEADERS";
pub const ENV_OAUTH_TOKEN_TTL_SECS: &str = "CAISHEN_OAUTH_TOKEN_TTL_SECS";
pub const MIN_OAUTH_TOKEN_TTL_SECS: u64 = 60;
pub const MAX_OAUTH_TOKEN_TTL_SECS: u64 = 86_400;
pub const ENV_BOOKS_CONFIG: &str = "CAISHEN_BOOKS_CONFIG";
pub const ENV_BOOK_DIR: &str = "CAISHEN_BOOK_DIR";
pub const ENV_BACKUP_DIR: &str = "CAISHEN_BACKUP_DIR";
pub const ENV_BIND: &str = "CAISHEN_BIND";
pub const ENV_TIME_ZONE: &str = "CAISHEN_TIME_ZONE";
pub const ENV_CERT_FILE: &str = "CAISHEN_CERT_FILE";
pub const ENV_TEST_FAIL_MIGRATE: &str = "CAISHEN_TEST_FAIL_MIGRATE";

/// Default MCP Streamable HTTP session idle TTL (30 minutes).
pub const DEFAULT_MCP_SESSION_TTL_SECS: u64 = 30 * 60;

/// Parsed non-secret configuration for `caishen host`.
///
/// Secrets are never accepted as CLI arguments and never stored in this struct.
/// Field layout is kept stable for workspace test callers (`caishen-remote`, `caishen-desktop`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HostConfig {
    pub book_dir: PathBuf,
    pub backup_dir: Option<PathBuf>,
    pub bind_addr: SocketAddr,
    pub time_zone: String,
    pub fail_migrate_for_test: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum ProxyTrustPolicy {
    /// Ignore forwarded client IP headers.
    #[default]
    None,
    /// Trust a single X-Real-IP value overwritten by a trusted loopback proxy.
    XRealIp,
    /// Trust the rightmost X-Forwarded-For value written by a trusted loopback proxy.
    XForwardedForRightmost,
}

impl ProxyTrustPolicy {
    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "none" | "off" | "loopback" => Ok(Self::None),
            "x-real-ip" => Ok(Self::XRealIp),
            "x-forwarded-for" | "x-forwarded-for-rightmost" => Ok(Self::XForwardedForRightmost),
            _ => Err("proxy trust policy must be none, x-real-ip, or x-forwarded-for".to_string()),
        }
    }
}

pub(crate) fn validate_oauth_token_ttl(secs: u64) -> Result<u64, String> {
    if !(MIN_OAUTH_TOKEN_TTL_SECS..=MAX_OAUTH_TOKEN_TTL_SECS).contains(&secs) {
        return Err(format!(
            "OAuth token TTL must be between {MIN_OAUTH_TOKEN_TTL_SECS} and {MAX_OAUTH_TOKEN_TTL_SECS} seconds"
        ));
    }
    Ok(secs)
}

/// Additional non-secret Phase 3 runtime options for `caishen host` (multi-token auth,
/// safe default MCP scopes, Origin allowlist, session TTL, OAuth 2.1, multi-book aliases,
/// and rate limiting).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HostRuntimeOptions {
    pub tokens_file: Option<PathBuf>,
    pub mcp_default_permissions: McpPermissions,
    pub allowed_origins: Vec<String>,
    pub session_ttl_secs: u64,
    pub oauth_issuer: Option<String>,
    pub oauth_admin_secret_file: Option<PathBuf>,
    pub books_config: Option<PathBuf>,
    pub rate_limit: RateLimitConfig,
    pub proxy_trust: ProxyTrustPolicy,
    pub oauth_token_ttl_secs: u64,
}

impl Default for HostRuntimeOptions {
    fn default() -> Self {
        Self {
            tokens_file: None,
            mcp_default_permissions: McpPermissions::default_safe(),
            allowed_origins: Vec::new(),
            session_ttl_secs: DEFAULT_MCP_SESSION_TTL_SECS,
            oauth_issuer: None,
            oauth_admin_secret_file: None,
            books_config: None,
            rate_limit: RateLimitConfig::default(),
            proxy_trust: ProxyTrustPolicy::None,
            oauth_token_ttl_secs: crate::oauth::DEFAULT_OAUTH_TOKEN_TTL_SECS,
        }
    }
}

/// One entry in `--books-config <json>` for multi-book alias routing (`/books/{alias}/mcp`).
///
/// Each book is pre-unlocked at server startup via its own `passphrase_file` (never over the wire).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct BookAliasConfig {
    pub alias: String,
    pub book_dir: PathBuf,
    pub passphrase_file: PathBuf,
    #[serde(default)]
    pub backup_dir: Option<PathBuf>,
    #[serde(default = "default_utc")]
    pub time_zone: String,
}

fn default_utc() -> String {
    "UTC".to_string()
}

pub fn validate_book_alias(alias: &str) -> Result<String, String> {
    let trimmed = alias.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return Err(format!(
            "book alias '{alias}' must be between 1 and 64 characters"
        ));
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(format!(
            "book alias '{trimmed}' may only contain ASCII letters, digits, '-' and '_'"
        ));
    }
    Ok(trimmed.to_string())
}

pub fn load_books_config(path: &Path) -> Result<Vec<BookAliasConfig>, String> {
    let meta = fs::symlink_metadata(path)
        .map_err(|e| format!("unable to stat books config '{}': {e}", path.display()))?;
    if !meta.is_file() {
        return Err("books config must be a regular file, and symlinks are forbidden".to_string());
    }
    let mut open = OpenOptions::new();
    open.read(true);
    #[cfg(unix)]
    open.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    let file = open
        .open(path)
        .map_err(|e| format!("unable to open books config '{}': {e}", path.display()))?;
    if !file
        .metadata()
        .map_err(|e| format!("unable to stat books config: {e}"))?
        .is_file()
    {
        return Err("books config must be a regular file".to_string());
    }
    let mut raw = Vec::new();
    file.take((MAX_SECRET_FILE_BYTES + 1) as u64)
        .read_to_end(&mut raw)
        .map_err(|e| format!("unable to read books config: {e}"))?;
    if raw.len() > MAX_SECRET_FILE_BYTES {
        return Err(format!(
            "books config exceeds maximum size of {MAX_SECRET_FILE_BYTES} bytes"
        ));
    }
    let mut entries: Vec<BookAliasConfig> =
        serde_json::from_slice(&raw).map_err(|e| format!("invalid JSON in books config: {e}"))?;
    let mut aliases = HashSet::new();
    for entry in &mut entries {
        entry.alias = validate_book_alias(&entry.alias)?;
        if !aliases.insert(entry.alias.clone()) {
            return Err(format!("duplicate book alias '{}'", entry.alias));
        }
        if entry.time_zone.trim().is_empty() || entry.time_zone.chars().any(char::is_control) {
            return Err(format!(
                "invalid time zone for book alias '{}'",
                entry.alias
            ));
        }
        entry.time_zone = entry.time_zone.trim().to_string();
    }
    Ok(entries)
}

pub fn canonicalize_prospective_path(path: &Path) -> Result<PathBuf, String> {
    if path.as_os_str().is_empty() {
        return Err("book directory path is empty".to_string());
    }
    let absolute = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir()
            .map_err(|e| format!("unable to determine current directory: {e}"))?
            .join(path)
    };
    let mut normalized = PathBuf::new();
    let mut components = absolute
        .components()
        .filter(|part| !matches!(part, Component::CurDir))
        .peekable();
    while let Some(part) = components.next() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                if !normalized.pop() {
                    return Err(format!("book path '{}' escapes its root", path.display()));
                }
            }
            Component::Normal(_) => {
                normalized.push(part);
                match fs::symlink_metadata(&normalized) {
                    Ok(meta) if meta.file_type().is_symlink() => {
                        if components.peek().is_none() {
                            return Err(format!("symlink book path '{}'", normalized.display()));
                        }
                        normalized = fs::canonicalize(&normalized).map_err(|e| {
                            format!(
                                "unable to resolve book path '{}': {e}",
                                normalized.display()
                            )
                        })?;
                        if !normalized.is_dir() {
                            return Err(format!(
                                "book path '{}' is not a directory",
                                normalized.display()
                            ));
                        }
                    }
                    Ok(meta) if !meta.is_dir() => {
                        return Err(format!(
                            "book path '{}' is not a directory",
                            normalized.display()
                        ));
                    }
                    Ok(_) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(e) => {
                        return Err(format!(
                            "unable to stat book path '{}': {e}",
                            normalized.display()
                        ))
                    }
                }
            }
            Component::RootDir | Component::Prefix(_) => normalized.push(part),
        }
    }

    for ancestor in normalized.ancestors() {
        match fs::canonicalize(ancestor) {
            Ok(existing) => {
                let suffix = normalized
                    .strip_prefix(ancestor)
                    .expect("ancestor is a prefix");
                return Ok(if suffix.as_os_str().is_empty() {
                    existing
                } else {
                    existing.join(suffix)
                });
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => {
                return Err(format!(
                    "unable to resolve book path '{}': {e}",
                    ancestor.display()
                ))
            }
        }
    }
    Err(format!(
        "no existing ancestor for book path '{}'",
        path.display()
    ))
}

pub fn preflight_books_config(
    primary_book_dir: &Path,
    books_config_path: &Path,
) -> Result<Vec<BookAliasConfig>, String> {
    let entries = load_books_config(books_config_path)?;
    let primary = canonicalize_prospective_path(primary_book_dir)?;
    let mut alias_paths = HashSet::new();
    for entry in &entries {
        let path = canonicalize_prospective_path(&entry.book_dir)?;
        if path == primary {
            return Err(format!(
                "primary/alias path collision for book alias '{}'",
                entry.alias
            ));
        }
        if !alias_paths.insert(path) {
            return Err(format!(
                "alias/alias path collision for book alias '{}'",
                entry.alias
            ));
        }
    }
    Ok(entries)
}

/// Parsed non-secret configuration for `caishen mcp --book <PATH>`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct McpLocalConfig {
    pub book_dir: PathBuf,
    pub backup_dir: Option<PathBuf>,
    pub time_zone: String,
    pub toolset: ToolsetProfile,
    pub permissions: McpPermissions,
}

/// Parsed non-secret configuration for `caishen mcp --url <HTTPS_URL>`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct McpRemoteConfig {
    pub url: String,
    pub cert_file: Option<PathBuf>,
    pub toolset: ToolsetProfile,
    pub permissions: McpPermissions,
}

/// Parsed top-level CLI subcommand (`caishen host` or `caishen mcp`).
#[allow(
    clippy::large_enum_variant,
    reason = "CLI is parsed once and callers receive options by value"
)]
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CliCommand {
    Help(String),
    Version(String),
    Host(HostConfig, HostRuntimeOptions),
    McpLocal(McpLocalConfig),
    McpRemote(McpRemoteConfig),
}

/// Source for loading host secrets (real process environment or isolated test inputs).
#[derive(Clone)]
pub enum SecretSource {
    ProcessEnv,
    ProcessEnvWithVars(Option<String>, Option<String>),
}

impl fmt::Debug for SecretSource {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SecretSource::ProcessEnv => f.write_str("SecretSource::ProcessEnv"),
            SecretSource::ProcessEnvWithVars(pass, tok) => f
                .debug_tuple("SecretSource::ProcessEnvWithVars")
                .field(&pass.as_ref().map(|_| "[REDACTED]"))
                .field(&tok.as_ref().map(|_| "[REDACTED]"))
                .finish(),
        }
    }
}

/// Zeroized book passphrase plus optional legacy bearer token loaded at `caishen host` startup.
pub type LoadedHostSecrets = (Zeroizing<String>, Option<Zeroizing<Vec<u8>>>);

/// Validated, zeroizing startup secrets loaded once before opening or creating the book.
pub struct LoadedSecrets {
    passphrase: Zeroizing<String>,
    token: Zeroizing<Vec<u8>>,
}

impl LoadedSecrets {
    /// Reads both passphrase and bearer token from `*_FILE` or env vars, validates both are
    /// present and nonempty, and immediately clears the secret env vars from the process.
    ///
    /// Must be called while the process is still single-threaded (before spawning Tokio workers).
    pub fn load_and_clear_env() -> Result<Self, String> {
        let pass = read_secret_from_env(ENV_PASSPHRASE_FILE, ENV_PASSPHRASE, "passphrase");
        let tok = read_secret_from_env(ENV_TOKEN_FILE, ENV_TOKEN, "token");

        clear_all_secret_env_vars();

        let passphrase = pass?;
        let token_str = tok?;
        let token = Zeroizing::new(token_str.as_bytes().to_vec());
        drop(token_str);
        Ok(Self { passphrase, token })
    }

    /// Reads passphrase (required) and optional legacy bearer token (allowed to be absent when
    /// `CAISHEN_TOKENS_FILE` or OAuth 2.1 is configured) and clears secret env vars.
    pub fn load_host_secrets_and_clear_env(
        allow_missing_legacy_token: bool,
    ) -> Result<LoadedHostSecrets, String> {
        let pass = read_secret_from_env(ENV_PASSPHRASE_FILE, ENV_PASSPHRASE, "passphrase");
        let tok = read_secret_from_env(ENV_TOKEN_FILE, ENV_TOKEN, "token");

        clear_all_secret_env_vars();

        let passphrase = pass?;
        let token_opt = match tok {
            Ok(t) => {
                let bytes = Zeroizing::new(t.as_bytes().to_vec());
                drop(t);
                Some(bytes)
            }
            Err(_) if allow_missing_legacy_token => None,
            Err(e) => return Err(e),
        };
        Ok((passphrase, token_opt))
    }

    /// Pure/testable secret loader validating non-empty passphrase and token.
    pub fn load_from_source(source: SecretSource) -> Result<Self, String> {
        match source {
            SecretSource::ProcessEnv => Self::load_and_clear_env(),
            SecretSource::ProcessEnvWithVars(pass, tok) => {
                let p = validate_nonempty_secret(pass.map(Zeroizing::new), "passphrase")?;
                let t = validate_nonempty_secret(tok.map(Zeroizing::new), "token")?;
                let token = Zeroizing::new(t.as_bytes().to_vec());
                drop(t);
                Ok(Self {
                    passphrase: p,
                    token,
                })
            }
        }
    }

    pub fn from_raw(passphrase: &str, token: &str) -> Result<Self, String> {
        Self::load_from_source(SecretSource::ProcessEnvWithVars(
            Some(passphrase.to_string()),
            Some(token.to_string()),
        ))
    }

    pub fn token_bytes(&self) -> &[u8] {
        &self.token
    }

    /// Splits into `(passphrase, token)` so the caller can drop/zeroize `passphrase` immediately
    /// after opening or creating the book while retaining only `token` for bearer auth.
    pub fn into_parts(self) -> (Zeroizing<String>, Zeroizing<Vec<u8>>) {
        (self.passphrase, self.token)
    }
}

fn trim_secret_file_in_place(raw: &mut Zeroizing<String>) {
    while raw.ends_with(['\r', '\n']) {
        raw.pop();
    }
}

fn validate_nonempty_secret(
    raw: Option<Zeroizing<String>>,
    label: &str,
) -> Result<Zeroizing<String>, String> {
    let val = raw.ok_or_else(|| format!("missing required host {label}"))?;
    if val.trim().is_empty() {
        return Err(format!("empty host {label} is rejected"));
    }
    Ok(val)
}

/// Reads a bounded UTF-8 secret file (passphrase, token, or OAuth admin secret) and strips
/// trailing CR/LF characters in place without leaking to heap copies.
pub fn read_bounded_secret_file(
    path: &Path,
    file_var: &str,
    label: &str,
) -> Result<Zeroizing<String>, String> {
    let file =
        File::open(path).map_err(|e| format!("unable to read {file_var} ({label}): {e}"))?;
    let meta = file
        .metadata()
        .map_err(|e| format!("unable to stat {file_var} ({label}): {e}"))?;
    if meta.is_dir() {
        return Err(format!("{file_var} ({label}) points to a directory"));
    }
    let mut raw = Zeroizing::new(Vec::new());
    file.take((MAX_SECRET_FILE_BYTES + 1) as u64)
        .read_to_end(&mut raw)
        .map_err(|e| format!("unable to read {file_var} ({label}): {e}"))?;
    if raw.len() > MAX_SECRET_FILE_BYTES {
        return Err(format!(
            "{file_var} ({label}) exceeds maximum secret file size of {MAX_SECRET_FILE_BYTES} bytes"
        ));
    }
    let bytes = std::mem::take(&mut *raw);
    let mut content = Zeroizing::new(
        String::from_utf8(bytes)
            .map_err(|_| format!("{file_var} ({label}) is not valid UTF-8"))?,
    );
    trim_secret_file_in_place(&mut content);
    validate_nonempty_secret(Some(content), label)
}

fn read_secret_from_env(
    file_var: &str,
    env_var: &str,
    label: &str,
) -> Result<Zeroizing<String>, String> {
    if let Ok(path_str) = std::env::var(file_var) {
        let trimmed = path_str.trim();
        if trimmed.is_empty() {
            return Err(format!("empty {file_var} path for host {label}"));
        }
        return read_bounded_secret_file(Path::new(trimmed), file_var, label);
    }
    let env_val = std::env::var(env_var).ok().map(Zeroizing::new);
    validate_nonempty_secret(env_val, label)
}

fn clear_all_secret_env_vars() {
    // SAFETY: Called synchronously in `main()` before creating any multi-threaded runtime.
    unsafe {
        std::env::remove_var(ENV_PASSPHRASE);
        std::env::remove_var(ENV_TOKEN);
        std::env::remove_var(ENV_PASSPHRASE_FILE);
        std::env::remove_var(ENV_TOKEN_FILE);
    }
}

/// Reads the book passphrase for `caishen mcp --book` from `CAISHEN_PASSPHRASE_FILE` or
/// `CAISHEN_PASSPHRASE` and clears all secret env vars before returning.
pub fn load_passphrase_and_clear_env() -> Result<Zeroizing<String>, String> {
    let pass = read_secret_from_env(ENV_PASSPHRASE_FILE, ENV_PASSPHRASE, "passphrase");
    clear_all_secret_env_vars();
    pass
}

/// Reads the remote bearer token for `caishen mcp --url` from `CAISHEN_TOKEN_FILE` or
/// `CAISHEN_TOKEN` and clears all secret env vars before returning.
pub fn load_token_and_clear_env() -> Result<Zeroizing<String>, String> {
    let tok = read_secret_from_env(ENV_TOKEN_FILE, ENV_TOKEN, "token");
    clear_all_secret_env_vars();
    tok
}

/// Validates that `bind_addr` is strictly IPv4 loopback (`127.0.0.1`).
pub fn validate_loopback_bind(addr: SocketAddr) -> Result<SocketAddr, String> {
    if addr.ip() != IpAddr::V4(Ipv4Addr::LOCALHOST) {
        return Err(format!(
            "caishen host refuses non-loopback bind address {addr}; bind 127.0.0.1 only"
        ));
    }
    Ok(addr)
}

fn take_flag_value<'a>(
    items: &'a [String],
    idx: &mut usize,
    flag: &str,
    inline: Option<&'a str>,
) -> Result<&'a str, String> {
    let val = match inline {
        Some(v) => v,
        None => {
            *idx += 1;
            items
                .get(*idx)
                .map(String::as_str)
                .ok_or_else(|| format!("missing value for {flag}"))?
        }
    };
    if val.trim().is_empty() {
        return Err(format!("empty value for {flag}"));
    }
    Ok(val)
}

fn parse_origins_csv(raw: &str) -> Vec<String> {
    raw.split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.trim_end_matches('/').to_string())
        .collect()
}

/// Parses CLI arguments for `caishen host` returning both [`HostConfig`] and [`HostRuntimeOptions`].
pub fn parse_host_cli_with_options<I, S>(args: I) -> Result<(HostConfig, HostRuntimeOptions), String>
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    let items: Vec<String> = args.into_iter().map(Into::into).collect();
    if items.len() < 2 || items[1] != "host" {
        return Err(HOST_USAGE.to_string());
    }

    let mut book_dir: Option<PathBuf> = std::env::var(ENV_BOOK_DIR)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from);
    let mut backup_dir: Option<PathBuf> = std::env::var(ENV_BACKUP_DIR)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from);
    let mut bind_str: String = std::env::var(ENV_BIND)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "127.0.0.1:8080".to_string());
    let mut time_zone: String = std::env::var(ENV_TIME_ZONE)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "UTC".to_string());

    reject_secret_flags(&items)?;
    let mut options = HostRuntimeOptions::default();
    let mut proxy_trust = std::env::var(ENV_TRUST_PROXY_HEADERS).ok();
    let mut oauth_token_ttl = std::env::var(ENV_OAUTH_TOKEN_TTL_SECS).ok();
    if let Ok(tf) = std::env::var(ENV_TOKENS_FILE) {
        if !tf.trim().is_empty() {
            options.tokens_file = Some(PathBuf::from(tf.trim()));
        }
    }
    if let Ok(sc) = std::env::var(ENV_MCP_DEFAULT_SCOPES) {
        if !sc.trim().is_empty() {
            options.mcp_default_permissions = McpPermissions::from_scopes_csv(&sc)?;
        }
    }
    if let Ok(orig) = std::env::var(ENV_ALLOWED_ORIGINS) {
        if !orig.trim().is_empty() {
            options.allowed_origins = parse_origins_csv(&orig);
        }
    }
    if let Ok(ttl_s) = std::env::var(ENV_SESSION_TTL_SECS) {
        if !ttl_s.trim().is_empty() {
            options.session_ttl_secs = ttl_s
                .trim()
                .parse::<u64>()
                .map_err(|_| format!("invalid {ENV_SESSION_TTL_SECS}"))?;
        }
    }
    if let Ok(iss) = std::env::var(ENV_OAUTH_ISSUER) {
        if !iss.trim().is_empty() {
            options.oauth_issuer = Some(iss.trim().to_string());
        }
    }
    if let Ok(sf) = std::env::var(ENV_OAUTH_ADMIN_SECRET_FILE) {
        if !sf.trim().is_empty() {
            options.oauth_admin_secret_file = Some(PathBuf::from(sf.trim()));
        }
    }
    if let Ok(bc) = std::env::var(ENV_BOOKS_CONFIG) {
        if !bc.trim().is_empty() {
            options.books_config = Some(PathBuf::from(bc.trim()));
        }
    }

    let mut idx = 2usize;
    while idx < items.len() {
        let arg = &items[idx];
        let (flag_name, inline_val) = match arg.split_once('=') {
            Some((k, v)) => (k, Some(v)),
            None => (arg.as_str(), None),
        };
        match flag_name {
            "--book-dir" => {
                let val = take_flag_value(&items, &mut idx, "--book-dir", inline_val)?;
                book_dir = Some(PathBuf::from(val));
            }
            "--backup-dir" => {
                let val = take_flag_value(&items, &mut idx, "--backup-dir", inline_val)?;
                backup_dir = Some(PathBuf::from(val));
            }
            "--bind" => {
                let val = take_flag_value(&items, &mut idx, "--bind", inline_val)?;
                bind_str = val.to_string();
            }
            "--time-zone" => {
                let val = take_flag_value(&items, &mut idx, "--time-zone", inline_val)?;
                time_zone = val.to_string();
            }
            "--tokens-file" => {
                let val = take_flag_value(&items, &mut idx, "--tokens-file", inline_val)?;
                options.tokens_file = Some(PathBuf::from(val));
            }
            "--mcp-default-scopes" => {
                let val = take_flag_value(&items, &mut idx, "--mcp-default-scopes", inline_val)?;
                options.mcp_default_permissions = McpPermissions::from_scopes_csv(val)?;
            }
            "--allowed-origins" => {
                let val = take_flag_value(&items, &mut idx, "--allowed-origins", inline_val)?;
                options.allowed_origins.extend(parse_origins_csv(val));
            }
            "--session-ttl-secs" => {
                let val = take_flag_value(&items, &mut idx, "--session-ttl-secs", inline_val)?;
                options.session_ttl_secs = val
                    .trim()
                    .parse::<u64>()
                    .map_err(|_| "invalid --session-ttl-secs integer".to_string())?;
            }
            "--trust-proxy-headers" => {
                proxy_trust =
                    Some(take_flag_value(&items, &mut idx, flag_name, inline_val)?.to_string());
            }
            "--oauth-token-ttl-secs" => {
                oauth_token_ttl =
                    Some(take_flag_value(&items, &mut idx, flag_name, inline_val)?.to_string());
            }
            "--oauth-issuer" => {
                let val = take_flag_value(&items, &mut idx, "--oauth-issuer", inline_val)?;
                options.oauth_issuer = Some(val.trim().to_string());
            }
            "--oauth-admin-secret-file" => {
                let val =
                    take_flag_value(&items, &mut idx, "--oauth-admin-secret-file", inline_val)?;
                options.oauth_admin_secret_file = Some(PathBuf::from(val));
            }
            "--books-config" => {
                let val = take_flag_value(&items, &mut idx, "--books-config", inline_val)?;
                options.books_config = Some(PathBuf::from(val));
            }
            _ => {
                return Err(format!("unknown argument: {arg}"));
            }
        }
        idx += 1;
    }

    if let Some(raw) = proxy_trust {
        options.proxy_trust = ProxyTrustPolicy::parse(&raw)?;
    }
    if let Some(raw) = oauth_token_ttl {
        let secs = raw
            .trim()
            .parse()
            .map_err(|_| "invalid OAuth token TTL integer".to_string())?;
        options.oauth_token_ttl_secs = validate_oauth_token_ttl(secs)?;
    }
    let book_dir = book_dir.ok_or_else(|| {
        "missing book directory; pass --book-dir <PATH> or set CAISHEN_BOOK_DIR".to_string()
    })?;
    let time_zone = time_zone.trim().to_string();
    if time_zone.is_empty() || time_zone.chars().any(char::is_control) {
        return Err("invalid time zone value".to_string());
    }
    let bind_trimmed = bind_str.trim();
    let parsed_addr: SocketAddr = bind_trimmed
        .parse()
        .map_err(|e| format!("invalid bind address '{bind_trimmed}': {e}"))?;
    let bind_addr = validate_loopback_bind(parsed_addr)?;
    let fail_migrate_for_test = std::env::var(ENV_TEST_FAIL_MIGRATE)
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);

    if options.oauth_issuer.is_some() != options.oauth_admin_secret_file.is_some() {
        return Err(
            "OAuth 2.1 requires BOTH --oauth-issuer and --oauth-admin-secret-file".to_string(),
        );
    }

    Ok((
        HostConfig {
            book_dir,
            backup_dir,
            bind_addr,
            time_zone,
            fail_migrate_for_test,
        },
        options,
    ))
}

/// Parses CLI arguments for `caishen host`. Rejects `--passphrase`, `--token`, and unknown flags.
pub fn parse_cli_args<I, S>(args: I) -> Result<HostConfig, String>
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    parse_host_cli_with_options(args).map(|(cfg, _)| cfg)
}

const ROOT_USAGE: &str = "CaiShen command line\nUsage: caishen <host|mcp> [OPTIONS]";
const HOST_USAGE: &str = "Usage: caishen host --book-dir <PATH> [OPTIONS]\n\
  --backup-dir <PATH>\n\
  --bind 127.0.0.1:PORT\n\
  --time-zone <TZ>\n\
  --tokens-file <PATH>\n\
  --mcp-default-scopes <CSV>\n\
  --allowed-origins <CSV>\n\
  --session-ttl-secs <N>\n\
  --oauth-issuer <URL>\n\
  --oauth-admin-secret-file <PATH>\n\
  --oauth-token-ttl-secs <N> (60 to 86400)\n\
  --trust-proxy-headers <none|x-real-ip|x-forwarded-for>\n\
  --books-config <PATH>";
const MCP_USAGE: &str = "Usage: caishen mcp --book <PATH> [OPTIONS]\n\
       caishen mcp --url <HTTPS_URL> [OPTIONS]\n\
  Both modes: --toolsets <core|daily|readonly>, --readonly\n\
  Local only: --backup-dir <PATH>, --time-zone <TZ>, --scopes <CSV>,\n\
              --allow-secrets, --allow-delete, --allow-admin, --allow-local-paths\n\
  Remote only: --cert-file <PATH>";

fn reject_secret_flags(items: &[String]) -> Result<(), String> {
    for arg in items.iter().skip(1) {
        let flag = arg.split('=').next().unwrap_or_default();
        if matches!(flag, "--passphrase" | "--token" | "--oauth-admin-secret") {
            return Err(format!(
                "secret CLI flag '{flag}' is forbidden; use *_FILE or env vars"
            ));
        }
    }
    Ok(())
}

/// Parses commands and handles help and version before reading runtime configuration.
pub fn parse_cli_command<I, S>(args: I) -> Result<CliCommand, String>
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    let items: Vec<String> = args.into_iter().map(Into::into).collect();
    reject_secret_flags(&items)?;
    let Some(subcmd) = items.get(1).map(String::as_str) else {
        return Err(format!("{ROOT_USAGE}\nRun caishen --help for options."));
    };
    let (usage, flags) = match subcmd {
        "host" => (HOST_USAGE, &items[2..]),
        "mcp" => (MCP_USAGE, &items[2..]),
        _ => (ROOT_USAGE, &items[1..2]),
    };
    if flags
        .iter()
        .any(|arg| matches!(arg.as_str(), "-h" | "--help"))
    {
        let details = if usage == ROOT_USAGE {
            format!("{ROOT_USAGE}\n\n{HOST_USAGE}\n\n{MCP_USAGE}")
        } else {
            format!("CaiShen\n{usage}")
        };
        return Ok(CliCommand::Help(format!(
            "{details}\n\n  -h, --help     Show help\n  -V, --version  Show version\nSecrets are accepted through files or environment variables only."
        )));
    }
    if flags
        .iter()
        .any(|arg| matches!(arg.as_str(), "-V" | "--version"))
    {
        return Ok(CliCommand::Version(format!(
            "caishen {}",
            env!("CARGO_PKG_VERSION")
        )));
    }
    match subcmd {
        "host" => parse_host_cli_with_options(items).map(|(c, o)| CliCommand::Host(c, o)),
        "mcp" => parse_mcp_args(&items),
        other => Err(format!(
            "unknown subcommand '{other}'; expected 'host' or 'mcp'"
        )),
    }
}

fn parse_mcp_args(items: &[String]) -> Result<CliCommand, String> {
    let mut book_dir: Option<PathBuf> = None;
    let mut backup_dir: Option<PathBuf> = std::env::var(ENV_BACKUP_DIR)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from);
    let mut time_zone: String = std::env::var(ENV_TIME_ZONE)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "UTC".to_string());
    let mut url: Option<String> = None;
    let mut cert_file: Option<PathBuf> = std::env::var(ENV_CERT_FILE)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from);

    let mut toolset_opt: Option<ToolsetProfile> = None;
    let mut explicit_scopes = None;
    let mut readonly_flag = false;
    let mut allow_secrets = false;
    let mut allow_delete = false;
    let mut allow_admin = false;
    let mut allow_local_paths = false;

    let mut idx = 2usize;
    while idx < items.len() {
        let arg = &items[idx];
        let (flag_name, inline_val) = match arg.split_once('=') {
            Some((k, v)) => (k, Some(v)),
            None => (arg.as_str(), None),
        };
        match flag_name {
            "--book" | "--book-dir" => {
                let val = take_flag_value(items, &mut idx, flag_name, inline_val)?;
                book_dir = Some(PathBuf::from(val));
            }
            "--backup-dir" => {
                let val = take_flag_value(items, &mut idx, "--backup-dir", inline_val)?;
                backup_dir = Some(PathBuf::from(val));
            }
            "--time-zone" => {
                let val = take_flag_value(items, &mut idx, "--time-zone", inline_val)?;
                time_zone = val.to_string();
            }
            "--url" => {
                let val = take_flag_value(items, &mut idx, "--url", inline_val)?;
                url = Some(val.trim().to_string());
            }
            "--cert-file" => {
                let val = take_flag_value(items, &mut idx, "--cert-file", inline_val)?;
                cert_file = Some(PathBuf::from(val));
            }
            "--toolsets" | "--toolset" => {
                let val = take_flag_value(items, &mut idx, flag_name, inline_val)?;
                toolset_opt = Some(ToolsetProfile::parse(val)?);
            }
            "--scopes" => {
                let val = take_flag_value(items, &mut idx, "--scopes", inline_val)?;
                explicit_scopes = Some(val);
            }
            "--readonly" => {
                readonly_flag = true;
            }
            "--allow-secrets" => {
                allow_secrets = true;
            }
            "--allow-delete" => {
                allow_delete = true;
            }
            "--allow-admin" => {
                allow_admin = true;
            }
            "--allow-local-paths" => {
                allow_local_paths = true;
            }
            _ => {
                return Err(format!("unknown argument for 'caishen mcp': {arg}"));
            }
        }
        idx += 1;
    }

    if book_dir.is_some() && url.is_some() {
        return Err("specify either --book <PATH> OR --url <HTTPS_URL>, not both".to_string());
    }

    if url.is_some() {
        if allow_local_paths {
            return Err("--allow-local-paths is forbidden with --url (remote MCP sessions never access local paths)".to_string());
        }
        if explicit_scopes.is_some() || allow_secrets || allow_delete || allow_admin {
            return Err("remote MCP scopes are governed by the server bearer token / OAuth grant; remove local scope flags and use --toolsets core|daily|readonly or --readonly".to_string());
        }
        if readonly_flag && toolset_opt.is_some_and(|t| t != ToolsetProfile::Readonly) {
            return Err(
                "--readonly conflicts with --toolsets core or daily when using --url".to_string(),
            );
        }
    }

    let has_explicit_scopes = explicit_scopes.is_some();
    let mut permissions = match explicit_scopes {
        Some(raw) => McpPermissions::from_scopes_csv(raw)?,
        None if readonly_flag => McpPermissions::readonly(),
        None => McpPermissions::default_safe(),
    };
    if allow_secrets {
        permissions.secrets = true;
    }
    if allow_delete {
        permissions.delete = true;
    }
    if allow_admin {
        permissions.admin = true;
    }
    if readonly_flag {
        permissions.write = false;
        permissions.delete = false;
        permissions.admin = false;
    }
    let toolset = match toolset_opt {
        Some(t) => t,
        None if readonly_flag => ToolsetProfile::Readonly,
        None => ToolsetProfile::Core,
    };
    if toolset == ToolsetProfile::Readonly
        && !has_explicit_scopes
        && !allow_secrets
        && !allow_delete
        && !allow_admin
    {
        permissions = McpPermissions::readonly();
    }

    if let Some(remote_url) = url {
        if !remote_url.starts_with("https://") {
            return Err("caishen mcp --url requires an https:// endpoint".to_string());
        }
        permissions.allow_local_paths = false;
        return Ok(CliCommand::McpRemote(McpRemoteConfig {
            url: remote_url,
            cert_file,
            toolset,
            permissions,
        }));
    }

    permissions.allow_local_paths = allow_local_paths;
    let resolved_book_dir = book_dir.or_else(|| {
        std::env::var(ENV_BOOK_DIR)
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
    });
    let Some(book_dir) = resolved_book_dir else {
        return Err(MCP_USAGE.to_string());
    };
    let time_zone = time_zone.trim().to_string();
    if time_zone.is_empty() || time_zone.chars().any(char::is_control) {
        return Err("invalid time zone value".to_string());
    }
    Ok(CliCommand::McpLocal(McpLocalConfig {
        book_dir,
        backup_dir,
        time_zone,
        toolset,
        permissions,
    }))
}

fn dir_has_existing_book(path: &Path) -> bool {
    path.join("_meta").exists() || path.join("kit_schema.json").exists()
}

fn dir_is_absent_or_empty(path: &Path) -> Result<bool, String> {
    if !path.exists() {
        return Ok(true);
    }
    if !path.is_dir() {
        return Err(format!("book path {} is not a directory", path.display()));
    }
    let mut entries = fs::read_dir(path).map_err(|e| e.to_string())?;
    Ok(entries.next().is_none())
}

/// Opens an existing encrypted book or creates a new encrypted book in an empty directory,
/// zeroizes the passphrase immediately afterward, and runs `Book::migrate()` before returning.
///
/// Never calls `Database::create`.
pub fn open_or_create_and_migrate(
    cfg: &HostConfig,
    passphrase: Zeroizing<String>,
) -> Result<Book, String> {
    if passphrase.trim().is_empty() {
        return Err("empty passphrase rejected before open/create".to_string());
    }

    let mut book = if dir_has_existing_book(&cfg.book_dir) {
        Book::open(&cfg.book_dir, &passphrase).map_err(|e| format!("open_encrypted failed: {e}"))?
    } else if dir_is_absent_or_empty(&cfg.book_dir)? {
        if !cfg.book_dir.exists() {
            fs::create_dir_all(&cfg.book_dir)
                .map_err(|e| format!("failed to create book directory: {e}"))?;
        }
        Book::create(
            &cfg.book_dir,
            &book_schema(),
            &passphrase,
            &passphrase,
            true,
            &cfg.time_zone,
        )
        .map_err(|e| format!("create_encrypted failed: {e}"))?
    } else {
        Book::open(&cfg.book_dir, &passphrase).map_err(|e| format!("open_encrypted failed: {e}"))?
    };

    drop(passphrase);

    if cfg.fail_migrate_for_test {
        book.lock();
        return Err(
            BookError::Migration("injected test migration failure".to_string()).to_string(),
        );
    }

    if let Err(err) = book.migrate() {
        book.lock();
        return Err(format!("migration failed before listen: {err}"));
    }

    Ok(book)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounded_secret_file_reads_valid_and_rejects_oversized_empty_and_dir() {
        let tmp = tempfile::tempdir().unwrap();

        let ok_path = tmp.path().join("pass.txt");
        fs::write(&ok_path, "super-secret-passphrase\r\n").unwrap();
        let loaded =
            read_bounded_secret_file(&ok_path, ENV_PASSPHRASE_FILE, "passphrase").unwrap();
        assert_eq!(loaded.as_str(), "super-secret-passphrase");

        let huge_path = tmp.path().join("huge.txt");
        fs::write(&huge_path, vec![b'a'; MAX_SECRET_FILE_BYTES + 1]).unwrap();
        let err =
            read_bounded_secret_file(&huge_path, ENV_PASSPHRASE_FILE, "passphrase").unwrap_err();
        assert!(err.contains("exceeds maximum secret file size"), "{err}");

        let empty_path = tmp.path().join("empty.txt");
        fs::write(&empty_path, "   \n").unwrap();
        assert!(read_bounded_secret_file(&empty_path, ENV_TOKEN_FILE, "token").is_err());

        assert!(read_bounded_secret_file(tmp.path(), ENV_TOKEN_FILE, "token").is_err());
    }

    #[test]
    fn parse_cli_args_and_mcp_scope_flags_enforce_safe_defaults() {
        let (cfg, opts) = parse_host_cli_with_options([
            "caishen",
            "host",
            "--book-dir=/tmp/caishen-book",
            "--backup-dir=/tmp/caishen-backups",
            "--bind=127.0.0.1:9090",
            "--time-zone=America/Chicago",
            "--allowed-origins=https://assistant-a.example,https://assistant-b.example/",
            "--session-ttl-secs=900",
        ])
        .unwrap();
        assert_eq!(cfg.book_dir, PathBuf::from("/tmp/caishen-book"));
        assert_eq!(cfg.backup_dir, Some(PathBuf::from("/tmp/caishen-backups")));
        assert_eq!(cfg.bind_addr, "127.0.0.1:9090".parse::<SocketAddr>().unwrap());
        assert_eq!(cfg.time_zone, "America/Chicago");
        assert_eq!(
            opts.allowed_origins,
            vec!["https://assistant-a.example", "https://assistant-b.example"]
        );
        assert_eq!(opts.session_ttl_secs, 900);
        assert_eq!(opts.mcp_default_permissions, McpPermissions::default_safe());

        // Default local MCP: safe scopes (read + write; secrets/delete/admin/local_paths OFF)
        let local_default =
            parse_cli_command(["caishen", "mcp", "--book=/tmp/caishen-mcp-book"]).unwrap();
        match local_default {
            CliCommand::McpLocal(c) => {
                assert_eq!(c.toolset, ToolsetProfile::Core);
                assert!(c.permissions.read && c.permissions.write);
                assert!(!c.permissions.secrets);
                assert!(!c.permissions.delete);
                assert!(!c.permissions.admin);
                assert!(!c.permissions.allow_local_paths);
            }
            _ => panic!("expected McpLocal"),
        }

        // Explicit opt-in flags
        let local_optin = parse_cli_command([
            "caishen",
            "mcp",
            "--book=/tmp/b",
            "--toolsets=daily",
            "--allow-secrets",
            "--allow-delete",
            "--allow-admin",
            "--allow-local-paths",
        ])
        .unwrap();
        match local_optin {
            CliCommand::McpLocal(c) => {
                assert_eq!(c.toolset, ToolsetProfile::Daily);
                assert!(c.permissions.secrets && c.permissions.delete && c.permissions.admin);
                assert!(c.permissions.allow_local_paths);
            }
            _ => panic!("expected McpLocal"),
        }

        // Readonly mode
        let local_ro =
            parse_cli_command(["caishen", "mcp", "--book=/tmp/b", "--readonly"]).unwrap();
        match local_ro {
            CliCommand::McpLocal(c) => {
                assert_eq!(c.toolset, ToolsetProfile::Readonly);
                assert!(c.permissions.is_readonly());
            }
            _ => panic!("expected McpLocal"),
        }

        // Remote URL with toolsets
        let remote_cmd = parse_cli_command([
            "caishen",
            "mcp",
            "--url=https://ledger.example.invalid:8443",
            "--cert-file=/tmp/server.crt",
            "--toolsets=daily",
        ])
        .unwrap();
        match remote_cmd {
            CliCommand::McpRemote(c) => {
                assert_eq!(c.url, "https://ledger.example.invalid:8443");
                assert_eq!(c.toolset, ToolsetProfile::Daily);
                assert!(!c.permissions.allow_local_paths);
            }
            _ => panic!("expected McpRemote"),
        }

        assert!(parse_cli_command(["caishen", "mcp", "--passphrase=bad"]).is_err());
        assert!(parse_cli_command(["caishen", "mcp", "--token=bad"]).is_err());
    }
}
