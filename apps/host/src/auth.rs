use std::cmp::Reverse;
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use caishen_mcp::{McpPermissions, ToolsetProfile};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

use crate::config::MAX_SECRET_FILE_BYTES;
use crate::oauth::OAuthState;

/// Authenticated caller identity attached to each request after bearer verification.
#[derive(Debug, Clone)]
pub struct AuthPrincipal {
    /// Human-readable token identifier recorded in `audit_log.actor_token_id` (NEVER the raw secret!).
    pub token_id: String,
    /// `true` only for the legacy desktop/mobile `CAISHEN_TOKEN` (grants `/api/v1/*` full RPC parity).
    pub is_legacy_rpc_token: bool,
    /// Grants direct access to desktop and mobile HTTP RPC routes.
    pub allow_rpc: bool,
    /// Effective MCP permissions enforced on `/mcp` and `/books/:alias/mcp`.
    pub mcp_permissions: McpPermissions,
}

#[derive(Debug, Clone, Deserialize)]
struct TokenFileRecord {
    id: String,
    sha256_hex: String,
    #[serde(default)]
    allow_rpc: bool,
    #[serde(default)]
    scopes: Option<Vec<String>>,
    #[serde(default)]
    allowed_toolsets: Option<Vec<String>>,
    #[serde(default)]
    expires_at: Option<String>,
}

#[derive(Debug, Clone)]
struct LoadedTokenEntry {
    id: String,
    sha256_bytes: [u8; 32],
    allow_rpc: bool,
    permissions: McpPermissions,
    expires_at: Option<DateTime<Utc>>,
}

/// Computes the SHA-256 digest of a raw bearer token string.
pub fn sha256_bytes(raw: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(raw);
    let digest = hasher.finalize();
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

/// Computes lowercase hex-encoded SHA-256 of `raw` (convenience helper for tests & token generation).
pub fn sha256_hex(raw: &[u8]) -> String {
    hex::encode(sha256_bytes(raw))
}

fn parse_tokens_file(path: &Path) -> Result<Vec<LoadedTokenEntry>, String> {
    let file = File::open(path)
        .map_err(|e| format!("unable to open CAISHEN_TOKENS_FILE '{}': {e}", path.display()))?;
    let meta = file
        .metadata()
        .map_err(|e| format!("unable to stat CAISHEN_TOKENS_FILE: {e}"))?;
    if meta.is_dir() {
        return Err("CAISHEN_TOKENS_FILE points to a directory".to_string());
    }
    let mut raw = Zeroizing::new(Vec::new());
    file.take((MAX_SECRET_FILE_BYTES + 1) as u64)
        .read_to_end(&mut raw)
        .map_err(|e| format!("unable to read CAISHEN_TOKENS_FILE: {e}"))?;
    if raw.len() > MAX_SECRET_FILE_BYTES {
        return Err(format!(
            "CAISHEN_TOKENS_FILE exceeds maximum size of {MAX_SECRET_FILE_BYTES} bytes"
        ));
    }
    let records: Vec<TokenFileRecord> = serde_json::from_slice(&raw)
        .map_err(|e| format!("invalid JSON in CAISHEN_TOKENS_FILE: {e}"))?;

    let mut entries = Vec::with_capacity(records.len());
    let mut digests = HashSet::with_capacity(records.len());
    for rec in records {
        let id = rec.id.trim().to_string();
        if id.is_empty() {
            return Err("CAISHEN_TOKENS_FILE entry has empty id".to_string());
        }
        let hash_vec = hex::decode(rec.sha256_hex.trim())
            .map_err(|e| format!("invalid sha256_hex for token '{id}': {e}"))?;
        if hash_vec.len() != 32 {
            return Err(format!(
                "sha256_hex for token '{id}' must be 64 hex characters (32 bytes)"
            ));
        }
        let mut sha256_bytes = [0u8; 32];
        sha256_bytes.copy_from_slice(&hash_vec);
        if !digests.insert(sha256_bytes) {
            return Err(format!(
                "duplicate sha256_hex for token '{id}' in CAISHEN_TOKENS_FILE"
            ));
        }

        let mut permissions = match rec.scopes {
            Some(ref list) => McpPermissions::from_scope_strings(list)
                .map_err(|e| format!("invalid scopes for token '{id}': {e}"))?,
            None => McpPermissions::default_safe(),
        };
        // Hosted HTTP tokens NEVER allow server-side local filesystem paths!
        permissions.allow_local_paths = false;
        if let Some(ref ts_list) = rec.allowed_toolsets {
            let mut parsed = Vec::with_capacity(ts_list.len());
            for raw_ts in ts_list {
                parsed.push(
                    ToolsetProfile::parse(raw_ts)
                        .map_err(|e| format!("invalid allowed_toolsets for token '{id}': {e}"))?,
                );
            }
            if !parsed.is_empty() {
                permissions.allowed_toolsets = Some(parsed);
            }
        }

        let expires_at = match rec.expires_at.as_deref().map(str::trim) {
            Some(s) if !s.is_empty() => Some(
                DateTime::parse_from_rfc3339(s)
                    .map(|dt| dt.with_timezone(&Utc))
                    .map_err(|e| format!("invalid expires_at for token '{id}': {e}"))?,
            ),
            _ => None,
        };

        entries.push(LoadedTokenEntry {
            id,
            sha256_bytes,
            allow_rpc: rec.allow_rpc,
            permissions,
            expires_at,
        });
    }
    Ok(entries)
}

/// Multi-source Bearer token authenticator supporting:
/// 1. Legacy single `CAISHEN_TOKEN` / `CAISHEN_TOKEN_FILE` (full `/api/v1/*` desktop/mobile parity,
///    safe-by-default AI scopes on `/mcp` unless `CAISHEN_MCP_DEFAULT_SCOPES` opts in),
/// 2. Multi-token `CAISHEN_TOKENS_FILE` with per-token scopes, allowed toolsets, expiry, and
///    `SIGHUP` hot-reload on Unix, and
/// 3. Self-hosted OAuth 2.1 + PKCE issued short-lived scoped tokens.
pub struct TokenRegistry {
    legacy_token_hash: Option<[u8; 32]>,
    legacy_mcp_permissions: McpPermissions,
    tokens_file: Option<PathBuf>,
    multi_tokens: RwLock<Vec<LoadedTokenEntry>>,
    oauth: Option<Arc<OAuthState>>,
}

impl TokenRegistry {
    pub fn new(
        legacy_token: Option<Zeroizing<Vec<u8>>>,
        mut legacy_mcp_permissions: McpPermissions,
        tokens_file: Option<PathBuf>,
        oauth: Option<Arc<OAuthState>>,
    ) -> Result<Self, String> {
        // Hosted server NEVER permits local server filesystem paths over HTTP.
        legacy_mcp_permissions.allow_local_paths = false;
        let legacy_token_hash = legacy_token.as_ref().map(|raw| sha256_bytes(raw));
        let multi_entries = match &tokens_file {
            Some(path) => parse_tokens_file(path)?,
            None => Vec::new(),
        };
        if legacy_token_hash.is_none() && multi_entries.is_empty() && oauth.is_none() {
            return Err("no authentication source configured (token, tokens file, or OAuth)".to_string());
        }
        Ok(Self {
            legacy_token_hash,
            legacy_mcp_permissions,
            tokens_file,
            multi_tokens: RwLock::new(multi_entries),
            oauth,
        })
    }

    /// Hot-reloads `CAISHEN_TOKENS_FILE` from disk (called on `SIGHUP` on Unix).
    /// Retains the previous valid token set if the updated file cannot be parsed.
    pub fn reload_tokens_file(&self) -> Result<usize, String> {
        let Some(ref path) = self.tokens_file else {
            return Ok(0);
        };
        let fresh = parse_tokens_file(path)?;
        let count = fresh.len();
        *self
            .multi_tokens
            .write()
            .expect("multi_tokens lock poisoned") = fresh;
        Ok(count)
    }

    pub fn oauth(&self) -> Option<&Arc<OAuthState>> {
        self.oauth.as_ref()
    }

    /// Authenticates a raw Bearer token value using constant-time SHA-256 comparison across all
    /// configured token sources.
    pub fn authenticate(&self, raw_bearer: &str) -> Option<AuthPrincipal> {
        if raw_bearer.is_empty() {
            return None;
        }
        let digest = sha256_bytes(raw_bearer.as_bytes());
        let now = Utc::now();

        // 1. Check multi-token file entries (scan all entries in constant-time style to avoid timing leaks).
        {
            let guard = self.multi_tokens.read().expect("multi_tokens lock poisoned");
            let mut matched: Option<AuthPrincipal> = None;
            for entry in guard.iter() {
                let eq = bool::from(digest.ct_eq(&entry.sha256_bytes));
                if eq {
                    let expired = entry.expires_at.is_some_and(|exp| now >= exp);
                    if !expired {
                        matched = Some(AuthPrincipal {
                            token_id: entry.id.clone(),
                            is_legacy_rpc_token: false,
                            allow_rpc: entry.allow_rpc,
                            mcp_permissions: entry.permissions.clone(),
                        });
                    }
                }
            }
            if matched.is_some() {
                return matched;
            }
        }

        // 2. Check legacy single token.
        if let Some(ref legacy_hash) = self.legacy_token_hash {
            if bool::from(digest.ct_eq(legacy_hash)) {
                return Some(AuthPrincipal {
                    token_id: "legacy-host-token".to_string(),
                    is_legacy_rpc_token: true,
                    allow_rpc: true,
                    mcp_permissions: self.legacy_mcp_permissions.clone(),
                });
            }
        }

        // 3. Check OAuth 2.1 issued short-lived scoped tokens.
        if let Some(ref oauth) = self.oauth {
            if let Some(principal) = oauth.verify_access_token(&digest) {
                return Some(principal);
            }
        }

        None
    }
}

/// Token-bucket rate limiter settings for `caishen host`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RateLimitConfig {
    /// Max failed `401` auth attempts per IP before throttling (`429`).
    pub auth_fail_burst: u32,
    /// Seconds to refill one failed-auth token.
    pub auth_fail_refill_secs: u64,
    /// Max `reveal_secret` calls per principal per minute.
    pub reveal_secret_per_min: u32,
    /// Max `export_csv` calls per principal per minute.
    pub export_csv_per_min: u32,
    pub oauth_authorize_fail_burst: u32,
    pub oauth_authorize_fail_refill_secs: u64,
    pub oauth_register_per_min: u32,
    pub oauth_token_per_min: u32,
}

impl Default for RateLimitConfig {
    fn default() -> Self {
        Self {
            auth_fail_burst: 15,
            auth_fail_refill_secs: 4,
            reveal_secret_per_min: 30,
            export_csv_per_min: 20,
            oauth_authorize_fail_burst: 10,
            oauth_authorize_fail_refill_secs: 6,
            oauth_register_per_min: 10,
            oauth_token_per_min: 20,
        }
    }
}

struct TokenBucket {
    tokens: f64,
    last_refill: Instant,
}

impl TokenBucket {
    fn new(capacity: u32) -> Self {
        Self {
            tokens: f64::from(capacity),
            last_refill: Instant::now(),
        }
    }

    fn available_at(&self, now: Instant, refill_per_sec: f64) -> f64 {
        self.tokens
            + now
                .saturating_duration_since(self.last_refill)
                .as_secs_f64()
                * refill_per_sec
    }

    fn retry_after(&mut self, capacity: u32, refill_per_sec: f64) -> Option<u64> {
        let now = Instant::now();
        self.tokens = self
            .available_at(now, refill_per_sec)
            .min(f64::from(capacity));
        self.last_refill = now;
        if self.tokens < 1.0 {
            let needed = (1.0 - self.tokens) / refill_per_sec;
            Some(needed.ceil().max(1.0) as u64)
        } else {
            None
        }
    }
}

/// Bounded in-memory token-bucket rate limiter for auth failures and sensitive MCP operations.
pub struct RateLimiter {
    cfg: RateLimitConfig,
    auth_fails: Mutex<HashMap<String, TokenBucket>>,
    oauth_authorize_fails: Mutex<HashMap<String, TokenBucket>>,
    oauth_register_buckets: Mutex<HashMap<String, TokenBucket>>,
    oauth_token_buckets: Mutex<HashMap<String, TokenBucket>>,
    reveal_buckets: Mutex<HashMap<String, TokenBucket>>,
    export_buckets: Mutex<HashMap<String, TokenBucket>>,
}

const MAX_RATE_KEYS: usize = 2048;

impl RateLimiter {
    pub fn new(cfg: RateLimitConfig) -> Self {
        Self {
            cfg,
            auth_fails: Mutex::new(HashMap::new()),
            oauth_authorize_fails: Mutex::new(HashMap::new()),
            oauth_register_buckets: Mutex::new(HashMap::new()),
            oauth_token_buckets: Mutex::new(HashMap::new()),
            reveal_buckets: Mutex::new(HashMap::new()),
            export_buckets: Mutex::new(HashMap::new()),
        }
    }

    fn check_bucket(
        map: &Mutex<HashMap<String, TokenBucket>>,
        key: &str,
        capacity: u32,
        refill_per_sec: f64,
    ) -> Result<(), u64> {
        let mut guard = map.lock().expect("rate limiter lock poisoned");
        if guard.len() >= MAX_RATE_KEYS && !guard.contains_key(key) {
            let cutoff = Duration::from_secs(600);
            let now = Instant::now();
            guard.retain(|_, b| {
                now.saturating_duration_since(b.last_refill) < cutoff
                    && b.available_at(now, refill_per_sec) < f64::from(capacity)
            });
            if guard.len() >= MAX_RATE_KEYS {
                let evict_key = guard
                    .iter()
                    .max_by_key(|(_, b)| {
                        (
                            b.available_at(now, refill_per_sec) >= 1.0,
                            Reverse(b.last_refill),
                        )
                    })
                    .map(|(key, _)| key.clone());
                if let Some(key) = evict_key {
                    guard.remove(&key);
                }
            }
        }
        let bucket = guard
            .entry(key.to_string())
            .or_insert_with(|| TokenBucket::new(capacity));
        if let Some(retry_after) = bucket.retry_after(capacity, refill_per_sec) {
            return Err(retry_after);
        }
        bucket.tokens -= 1.0;
        Ok(())
    }

    fn is_throttled(
        map: &Mutex<HashMap<String, TokenBucket>>,
        key: &str,
        capacity: u32,
        refill_per_sec: f64,
    ) -> Option<u64> {
        map.lock()
            .expect("rate limiter lock poisoned")
            .get_mut(key)?
            .retry_after(capacity, refill_per_sec)
    }

    /// Checks whether a client is currently locked out from prior bearer auth failures.
    pub fn is_auth_throttled(&self, client_key: &str) -> Option<u64> {
        let refill = 1.0 / (self.cfg.auth_fail_refill_secs.max(1) as f64);
        Self::is_throttled(
            &self.auth_fails,
            client_key,
            self.cfg.auth_fail_burst,
            refill,
        )
    }

    pub fn is_oauth_authorize_throttled(&self, client_key: &str) -> Option<u64> {
        let refill = 1.0 / (self.cfg.oauth_authorize_fail_refill_secs.max(1) as f64);
        Self::is_throttled(
            &self.oauth_authorize_fails,
            client_key,
            self.cfg.oauth_authorize_fail_burst,
            refill,
        )
    }

    pub fn record_oauth_authorize_failure(&self, client_key: &str) -> Result<(), u64> {
        let refill = 1.0 / (self.cfg.oauth_authorize_fail_refill_secs.max(1) as f64);
        Self::check_bucket(
            &self.oauth_authorize_fails,
            client_key,
            self.cfg.oauth_authorize_fail_burst,
            refill,
        )
    }

    pub fn check_oauth_register(&self, client_key: &str) -> Result<(), u64> {
        let cap = self.cfg.oauth_register_per_min.max(1);
        Self::check_bucket(
            &self.oauth_register_buckets,
            client_key,
            cap,
            f64::from(cap) / 60.0,
        )
    }

    pub fn check_oauth_token(&self, client_key: &str) -> Result<(), u64> {
        let cap = self.cfg.oauth_token_per_min.max(1);
        Self::check_bucket(
            &self.oauth_token_buckets,
            client_key,
            cap,
            f64::from(cap) / 60.0,
        )
    }

    /// Records one failed authentication attempt for `client_key`, returning `Err(retry_after_secs)`
    /// once the burst budget is exhausted.
    pub fn record_auth_failure(&self, client_key: &str) -> Result<(), u64> {
        let refill = 1.0 / (self.cfg.auth_fail_refill_secs.max(1) as f64);
        Self::check_bucket(&self.auth_fails, client_key, self.cfg.auth_fail_burst, refill)
    }

    /// Enforces rate limits on `reveal_secret` calls for `principal_key`.
    pub fn check_reveal_secret(&self, principal_key: &str) -> Result<(), u64> {
        let cap = self.cfg.reveal_secret_per_min.max(1);
        Self::check_bucket(&self.reveal_buckets, principal_key, cap, f64::from(cap) / 60.0)
    }

    /// Enforces rate limits on `export_csv` calls for `principal_key`.
    pub fn check_export_csv(&self, principal_key: &str) -> Result<(), u64> {
        let cap = self.cfg.export_csv_per_min.max(1);
        Self::check_bucket(&self.export_buckets, principal_key, cap, f64::from(cap) / 60.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn full_rate_bucket_map_evicts_one_available_key_before_throttled_keys() {
        let now = Instant::now();
        let mut entries = HashMap::new();
        for index in 0..MAX_RATE_KEYS {
            let tokens = if index == 0 { 1.0 } else { 0.0 };
            entries.insert(
                index.to_string(),
                TokenBucket {
                    tokens,
                    last_refill: now,
                },
            );
        }
        let map = Mutex::new(entries);
        assert_eq!(RateLimiter::check_bucket(&map, "new", 2, 0.000_001), Ok(()));
        let entries = map.lock().unwrap();
        assert_eq!(entries.len(), MAX_RATE_KEYS);
        assert!(!entries.contains_key("0"));
        assert!(entries.contains_key("new"));
        assert_eq!(entries["1"].tokens, 0.0);
    }

    #[test]
    fn full_rate_bucket_map_prunes_refilled_keys_before_evicting_active_keys() {
        let now = Instant::now();
        let mut entries = HashMap::new();
        for index in 0..MAX_RATE_KEYS {
            let last_refill = if index == 0 {
                now - Duration::from_secs(200)
            } else {
                now
            };
            entries.insert(
                index.to_string(),
                TokenBucket {
                    tokens: 0.0,
                    last_refill,
                },
            );
        }
        let map = Mutex::new(entries);
        assert_eq!(RateLimiter::check_bucket(&map, "new", 2, 0.02), Ok(()));
        let entries = map.lock().unwrap();
        assert_eq!(entries.len(), MAX_RATE_KEYS);
        assert!(!entries.contains_key("0"));
        assert_eq!(entries["1"].tokens, 0.0);
    }
}
