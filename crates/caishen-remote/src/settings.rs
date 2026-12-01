use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

/// Upper bound on `settings.json` file size (1 MiB) to prevent unbounded allocation on load.
pub const MAX_SETTINGS_BYTES: usize = 1024 * 1024;
/// Upper bound on distinct register layout entries persisted in `settings.json`.
pub const MAX_REGISTER_LAYOUT_ENTRIES: usize = 64;
/// Upper bound on recently opened or created book paths persisted in `settings.json`.
pub const MAX_RECENT_BOOKS: usize = 16;
/// Upper bound on character length for each persisted recent book path.
pub const MAX_RECENT_BOOK_CHARS: usize = 1024;
/// Upper bound on recently connected hosted server entries persisted in `settings.json`.
pub const MAX_RECENT_HOSTED_BOOKS: usize = 10;
/// Upper bound on optional pinned public certificate PEM stored per recent hosted entry (64 KiB).
pub const MAX_RECENT_CERT_PEM_BYTES: usize = 64 * 1024;
/// Valid values for `DeviceSettings::last_opened_mode`.
pub const LAST_OPENED_MODES: [&str; 2] = ["embedded", "hosted"];

/// Non-secret metadata for a recently connected hosted CaiShen server.
///
/// Never stores bearer tokens, passphrases, or private keys.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecentHostedBook {
    pub url: String,
    #[serde(default)]
    pub trust_public_roots: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trusted_cert_pem: Option<String>,
}

/// Validates and normalizes an HTTPS hosted endpoint URL for persistence in `settings.json`.
pub fn normalize_hosted_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.chars().count() > MAX_RECENT_BOOK_CHARS
        || trimmed.chars().any(char::is_control)
    {
        return None;
    }
    let parsed = url::Url::parse(trimmed).ok()?;
    if parsed.scheme() != "https" || parsed.host_str().is_none() {
        return None;
    }
    if !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return None;
    }
    Some(parsed.as_str().trim_end_matches('/').to_string())
}

/// Structured failure returned by [`write_file_atomic_0600`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AtomicWriteError {
    /// Destination path is an existing symlink or directory.
    InvalidTarget(String),
    /// Underlying filesystem error.
    Io(String),
}

impl std::fmt::Display for AtomicWriteError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            AtomicWriteError::InvalidTarget(msg) | AtomicWriteError::Io(msg) => f.write_str(msg),
        }
    }
}

/// Atomically writes `bytes` to `path` via an exclusively created sibling temp file
/// (`create_new(true)` + Unix mode `0o600` before writing any bytes) followed by atomic rename.
///
/// Refuses to overwrite existing symlink or directory targets. When `sync_to_disk` is `true`,
/// calls `File::sync_all()` before renaming (appropriate for wrapped keystore blobs; omit for
/// frequent UI layout preference saves).
pub fn write_file_atomic_0600(
    path: &Path,
    bytes: &[u8],
    sync_to_disk: bool,
) -> Result<(), AtomicWriteError> {
    if let Ok(meta) = fs::symlink_metadata(path) {
        if meta.file_type().is_symlink() || meta.is_dir() {
            return Err(AtomicWriteError::InvalidTarget(format!(
                "refusing to write through symlink or directory: {}",
                path.display()
            )));
        }
    }
    let parent = match path.parent() {
        Some(p) if !p.as_os_str().is_empty() => {
            fs::create_dir_all(p)
                .map_err(|e| AtomicWriteError::Io(format!("create parent dir failed: {e}")))?;
            p
        }
        _ => Path::new("."),
    };

    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let base_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("caishen");
    let tmp_path = parent.join(format!(
        ".{base_name}.{}.{}.{}.tmp",
        std::process::id(),
        stamp,
        seq
    ));

    let write_res = (|| -> Result<(), AtomicWriteError> {
        let mut opts = OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts
            .open(&tmp_path)
            .map_err(|e| AtomicWriteError::Io(format!("create temp file failed: {e}")))?;
        file.write_all(bytes)
            .map_err(|e| AtomicWriteError::Io(format!("write temp file failed: {e}")))?;
        if sync_to_disk {
            file.sync_all()
                .map_err(|e| AtomicWriteError::Io(format!("sync temp file failed: {e}")))?;
        }
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        // Enforce 0o600 explicitly in case process umask or filesystem defaults altered mode bits.
        fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600)).map_err(|e| {
            let _ = fs::remove_file(&tmp_path);
            AtomicWriteError::Io(format!("chmod 0600 temp file failed: {e}"))
        })?;
    }

    fs::rename(&tmp_path, path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        AtomicWriteError::Io(format!("rename temp file failed: {e}"))
    })?;
    Ok(())
}

/// All 13 Grexa theme identifiers supported by CaiShen (in Grexa selector order).
pub const GREXA_THEMES: &[&str] = &[
    "system",
    "light",
    "dark",
    "oled-black",
    "gentle-gecko",
    "black-knight",
    "diamond",
    "dreams",
    "paranoid",
    "red-velvet",
    "subspace",
    "tiefling",
    "vibes",
];

/// Supported register row density levels.
pub const DENSITIES: &[&str] = &["compact", "normal", "spacious"];

/// Supported presentation view modes (`boxes` cards vs dense `spreadsheet` tables).
pub const VIEW_MODES: &[&str] = &["boxes", "spreadsheet"];

/// Supported default start screens after unlocking a book.
pub const START_SCREENS: &[&str] = &[
    "needs-review",
    "net-worth",
    "register",
    "credit-cards",
    "bank-accounts",
    "investments",
    "retirement",
    "education",
    "benefits",
    "assets-property",
    "insurance",
    "budget",
    "contributions",
    "tax",
    "loyalty",
    "identity",
    "agenda",
];

/// Supported default account status filters.
pub const ACCOUNT_STATUS_FILTERS: &[&str] = &["open", "closed", "all"];

/// Supported date display formats.
pub const DATE_FORMATS: &[&str] = &["locale", "iso", "us", "eu"];

/// Supported Privacy Mode masking behaviors (`hover_peek` reveals on hover/focus; `no_peek` stays static).
pub const MASK_AMOUNTS_MODES: &[&str] = &["hover_peek", "no_peek"];

/// Default and validated bounds (seconds) for secret clipboard auto-clear.
pub const DEFAULT_CLIPBOARD_CLEAR_SECONDS: u32 = 20;
pub const MIN_CLIPBOARD_CLEAR_SECONDS: u32 = 5;
pub const MAX_CLIPBOARD_CLEAR_SECONDS: u32 = 300;

fn default_theme() -> String {
    "system".to_string()
}

fn default_language() -> String {
    "en".to_string()
}

fn default_density() -> String {
    "normal".to_string()
}

fn default_view_mode() -> String {
    "boxes".to_string()
}

fn default_start_screen() -> String {
    "needs-review".to_string()
}

fn default_account_status() -> String {
    "open".to_string()
}

fn default_date_format() -> String {
    "locale".to_string()
}

fn default_mask_amounts_mode() -> String {
    "hover_peek".to_string()
}

fn default_true() -> bool {
    true
}

fn default_clipboard_clear_seconds() -> u32 {
    DEFAULT_CLIPBOARD_CLEAR_SECONDS
}

/// Per-device preferences persisted outside the encrypted book in `settings.json`.
///
/// Never stores passphrases, connection tokens, balances, or secret field values.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DeviceSettings {
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_language")]
    pub language: String,
    #[serde(default)]
    pub high_contrast: bool,
    #[serde(default)]
    pub reduced_motion: bool,
    #[serde(default = "default_density")]
    pub density: String,
    #[serde(default)]
    pub register_layouts: BTreeMap<String, Value>,
    #[serde(default)]
    pub recent_books: Vec<String>,
    #[serde(default)]
    pub recent_hosted_books: Vec<RecentHostedBook>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_opened_mode: Option<String>,
    #[serde(default = "default_view_mode")]
    pub view_mode: String,
    #[serde(default = "default_start_screen")]
    pub default_start_screen: String,
    #[serde(default = "default_account_status")]
    pub default_account_status: String,
    #[serde(default = "default_true")]
    pub show_zero_balances: bool,
    #[serde(default = "default_true")]
    pub show_sidebar_counts: bool,
    #[serde(default)]
    pub hidden_nav_screens: Vec<String>,
    #[serde(default)]
    pub contributions_ignored_person_ids: Vec<i64>,
    #[serde(default)]
    pub ignored_person_ids_by_screen: BTreeMap<String, Vec<i64>>,
    #[serde(default)]
    pub auto_collapse_sidebar_in_spreadsheet: bool,
    #[serde(default)]
    pub auto_collapse_header_in_spreadsheet: bool,
    #[serde(default = "default_true")]
    pub confirm_before_delete: bool,
    #[serde(default = "default_true")]
    pub inline_quick_save_on_enter: bool,
    #[serde(default = "default_date_format")]
    pub date_format: String,
    #[serde(default)]
    pub mask_amounts: bool,
    #[serde(default = "default_mask_amounts_mode")]
    pub mask_amounts_mode: String,
    #[serde(default = "default_clipboard_clear_seconds")]
    pub clipboard_clear_seconds: u32,
}

impl Default for DeviceSettings {
    fn default() -> Self {
        Self {
            theme: default_theme(),
            language: default_language(),
            high_contrast: false,
            reduced_motion: false,
            density: default_density(),
            register_layouts: BTreeMap::new(),
            recent_books: Vec::new(),
            recent_hosted_books: Vec::new(),
            last_opened_mode: None,
            view_mode: default_view_mode(),
            default_start_screen: default_start_screen(),
            default_account_status: default_account_status(),
            show_zero_balances: true,
            show_sidebar_counts: true,
            hidden_nav_screens: Vec::new(),
            contributions_ignored_person_ids: Vec::new(),
            ignored_person_ids_by_screen: BTreeMap::new(),
            auto_collapse_sidebar_in_spreadsheet: false,
            auto_collapse_header_in_spreadsheet: false,
            confirm_before_delete: true,
            inline_quick_save_on_enter: true,
            date_format: default_date_format(),
            mask_amounts: false,
            mask_amounts_mode: default_mask_amounts_mode(),
            clipboard_clear_seconds: default_clipboard_clear_seconds(),
        }
    }
}

impl DeviceSettings {
    fn normalize_contributions_ignored_person_ids(&mut self) {
        const MAX_IGNORED_PEOPLE: usize = 256;
        fn normalize(ids: &mut Vec<i64>) {
            let mut seen = std::collections::HashSet::new();
            ids.retain(|id| *id > 0 && seen.len() < MAX_IGNORED_PEOPLE && seen.insert(*id));
        }

        normalize(&mut self.contributions_ignored_person_ids);
        self.ignored_person_ids_by_screen.retain(|screen, ids| {
            if !matches!(
                screen.as_str(),
                "needs-review"
                    | "net-worth"
                    | "register"
                    | "credit-cards"
                    | "bank-accounts"
                    | "investments"
                    | "retirement"
                    | "education"
                    | "benefits"
                    | "assets-property"
                    | "insurance"
                    | "budget"
                    | "tax"
                    | "loyalty"
                    | "identity"
                    | "agenda"
            ) {
                return false;
            }
            normalize(ids);
            !ids.is_empty()
        });
    }

    fn normalize_hidden_nav_screens(&mut self) {
        const OPTIONAL_SCREENS: [&str; 7] = [
            "education",
            "benefits",
            "insurance",
            "contributions",
            "tax",
            "loyalty",
            "identity",
        ];
        self.hidden_nav_screens = OPTIONAL_SCREENS
            .into_iter()
            .filter(|screen| {
                self.hidden_nav_screens
                    .iter()
                    .any(|hidden| hidden == screen)
            })
            .map(str::to_owned)
            .collect();
    }

    /// Normalizes `recent_books` in place by trimming whitespace, dropping empty,
    /// control-character, or over-length (`> MAX_RECENT_BOOK_CHARS`) entries,
    /// deduplicating while preserving most-recent-first order, and capping at
    /// [`MAX_RECENT_BOOKS`].
    pub fn normalize_recent_books(&mut self) {
        let mut normalized = Vec::with_capacity(self.recent_books.len().min(MAX_RECENT_BOOKS));
        for raw in std::mem::take(&mut self.recent_books) {
            let trimmed = raw.trim();
            if trimmed.is_empty()
                || trimmed.chars().count() > MAX_RECENT_BOOK_CHARS
                || trimmed.chars().any(char::is_control)
            {
                continue;
            }
            if normalized.iter().any(|existing: &String| existing == trimmed) {
                continue;
            }
            normalized.push(trimmed.to_string());
            if normalized.len() >= MAX_RECENT_BOOKS {
                break;
            }
        }
        self.recent_books = normalized;
    }

    /// Moves `path` to the front of `recent_books`, deduplicates, and caps at
    /// [`MAX_RECENT_BOOKS`]. Ignores empty, control-character, or over-length paths.
    pub fn record_recent_book(&mut self, path: &str) {
        let trimmed = path.trim();
        if !trimmed.is_empty()
            && trimmed.chars().count() <= MAX_RECENT_BOOK_CHARS
            && !trimmed.chars().any(char::is_control)
        {
            self.recent_books.insert(0, trimmed.to_string());
        }
        self.normalize_recent_books();
    }

    /// Normalizes `recent_hosted_books` in place by validating HTTPS URLs (rejecting non-HTTPS,
    /// userinfo, queries, fragments, and control characters), deduplicating most-recent-first,
    /// bounding optional public cert PEMs, and capping at [`MAX_RECENT_HOSTED_BOOKS`].
    pub fn normalize_recent_hosted_books(&mut self) {
        let mut normalized: Vec<RecentHostedBook> =
            Vec::with_capacity(self.recent_hosted_books.len().min(MAX_RECENT_HOSTED_BOOKS));
        for entry in std::mem::take(&mut self.recent_hosted_books) {
            let Some(url) = normalize_hosted_url(&entry.url) else {
                continue;
            };
            if normalized.iter().any(|existing| existing.url == url) {
                continue;
            }
            let trusted_cert_pem = entry.trusted_cert_pem.and_then(|pem| {
                let trimmed = pem.trim();
                if trimmed.is_empty() || trimmed.len() > MAX_RECENT_CERT_PEM_BYTES {
                    None
                } else {
                    Some(trimmed.to_string())
                }
            });
            normalized.push(RecentHostedBook {
                url,
                trust_public_roots: entry.trust_public_roots,
                trusted_cert_pem,
            });
            if normalized.len() >= MAX_RECENT_HOSTED_BOOKS {
                break;
            }
        }
        self.recent_hosted_books = normalized;
    }

    /// Moves a hosted server entry to the front of `recent_hosted_books`, deduplicates by
    /// normalized HTTPS URL, and caps at [`MAX_RECENT_HOSTED_BOOKS`]. Never stores tokens.
    pub fn record_recent_hosted_book(
        &mut self,
        url: &str,
        trust_public_roots: bool,
        trusted_cert_pem: Option<&str>,
    ) {
        if let Some(norm_url) = normalize_hosted_url(url) {
            let cert_opt = trusted_cert_pem.and_then(|pem| {
                let trimmed = pem.trim();
                if trimmed.is_empty() || trimmed.len() > MAX_RECENT_CERT_PEM_BYTES {
                    None
                } else {
                    Some(trimmed.to_string())
                }
            });
            self.recent_hosted_books.insert(
                0,
                RecentHostedBook {
                    url: norm_url,
                    trust_public_roots,
                    trusted_cert_pem: cert_opt,
                },
            );
        }
        self.normalize_recent_hosted_books();
    }

    pub fn normalize_last_opened_mode(&mut self) {
        self.last_opened_mode = self.last_opened_mode.as_deref().and_then(|m| {
            let trimmed = m.trim();
            if LAST_OPENED_MODES.contains(&trimmed) {
                Some(trimmed.to_string())
            } else {
                None
            }
        });
    }

    /// Validates theme, language, density, view/workflow preferences, register layout map bounds,
    /// and recent book paths.
    pub fn validate(&self) -> Result<(), String> {
        if !GREXA_THEMES.contains(&self.theme.as_str()) {
            return Err(format!("unknown theme: {}", self.theme));
        }
        if !DENSITIES.contains(&self.density.as_str()) {
            return Err(format!("unknown density: {}", self.density));
        }
        if !VIEW_MODES.contains(&self.view_mode.as_str()) {
            return Err(format!("unknown view_mode: {}", self.view_mode));
        }
        if !START_SCREENS.contains(&self.default_start_screen.as_str()) {
            return Err(format!(
                "unknown default_start_screen: {}",
                self.default_start_screen
            ));
        }
        if !ACCOUNT_STATUS_FILTERS.contains(&self.default_account_status.as_str()) {
            return Err(format!(
                "unknown default_account_status: {}",
                self.default_account_status
            ));
        }
        if !DATE_FORMATS.contains(&self.date_format.as_str()) {
            return Err(format!("unknown date_format: {}", self.date_format));
        }
        if !MASK_AMOUNTS_MODES.contains(&self.mask_amounts_mode.as_str()) {
            return Err(format!(
                "unknown mask_amounts_mode: {}",
                self.mask_amounts_mode
            ));
        }
        if !(MIN_CLIPBOARD_CLEAR_SECONDS..=MAX_CLIPBOARD_CLEAR_SECONDS)
            .contains(&self.clipboard_clear_seconds)
        {
            return Err(format!(
                "clipboard_clear_seconds must be within {MIN_CLIPBOARD_CLEAR_SECONDS}..={MAX_CLIPBOARD_CLEAR_SECONDS}"
            ));
        }
        let lang = self.language.trim();
        if lang.is_empty() || lang.len() > 64 || lang.chars().any(char::is_control) {
            return Err("language must be a non-empty locale tag".to_string());
        }
        if self.register_layouts.len() > MAX_REGISTER_LAYOUT_ENTRIES {
            return Err(format!(
                "register_layouts exceeds maximum of {MAX_REGISTER_LAYOUT_ENTRIES} entries"
            ));
        }
        for key in self.register_layouts.keys() {
            let trimmed = key.trim();
            if trimmed.is_empty() || key.len() > 64 || key.chars().any(char::is_control) {
                return Err("register layout key must be a valid non-empty identifier".to_string());
            }
        }
        if self.recent_books.len() > MAX_RECENT_BOOKS {
            return Err(format!(
                "recent_books exceeds maximum of {MAX_RECENT_BOOKS} entries"
            ));
        }
        for entry in &self.recent_books {
            let trimmed = entry.trim();
            if trimmed.is_empty()
                || entry.chars().count() > MAX_RECENT_BOOK_CHARS
                || entry.chars().any(char::is_control)
            {
                return Err(
                    "recent_books entry must be a valid non-empty path within length bounds"
                        .to_string(),
                );
            }
        }
        if self.recent_hosted_books.len() > MAX_RECENT_HOSTED_BOOKS {
            return Err(format!(
                "recent_hosted_books exceeds maximum of {MAX_RECENT_HOSTED_BOOKS} entries"
            ));
        }
        for entry in &self.recent_hosted_books {
            if normalize_hosted_url(&entry.url).is_none() {
                return Err(
                    "recent_hosted_books entry must be a valid https:// URL without credentials, query, or fragment"
                        .to_string(),
                );
            }
            if let Some(ref pem) = entry.trusted_cert_pem {
                if pem.len() > MAX_RECENT_CERT_PEM_BYTES {
                    return Err(format!(
                        "recent_hosted_books trusted_cert_pem exceeds {MAX_RECENT_CERT_PEM_BYTES} bytes"
                    ));
                }
            }
        }
        if let Some(ref mode) = self.last_opened_mode {
            if !LAST_OPENED_MODES.contains(&mode.as_str()) {
                return Err(format!("unknown last_opened_mode: {mode}"));
            }
        }
        Ok(())
    }
}

/// Loads per-device settings from `path`, returning defaults if the file does not exist yet.
///
/// Enforces a [`MAX_SETTINGS_BYTES`] read cap and refuses symlink or directory targets so
/// corrupted, redirected, or oversized files cannot exhaust memory on startup.
pub fn load_settings(path: &Path) -> Result<DeviceSettings, String> {
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(DeviceSettings::default());
        }
        Err(e) => return Err(format!("stat settings failed: {e}")),
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err("refusing to read settings through symlink".to_string());
            }
            if meta.is_dir() {
                return Err("settings path is a directory".to_string());
            }
        }
    }
    let file = match File::open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(DeviceSettings::default());
        }
        Err(e) => return Err(format!("read settings failed: {e}")),
    };
    let mut raw = Vec::new();
    file.take((MAX_SETTINGS_BYTES + 1) as u64)
        .read_to_end(&mut raw)
        .map_err(|e| format!("read settings failed: {e}"))?;
    if raw.len() > MAX_SETTINGS_BYTES {
        return Err(format!(
            "settings file exceeds maximum size of {MAX_SETTINGS_BYTES} bytes"
        ));
    }
    let mut parsed: DeviceSettings =
        serde_json::from_slice(&raw).map_err(|e| format!("parse settings failed: {e}"))?;
    parsed.normalize_recent_books();
    parsed.normalize_recent_hosted_books();
    parsed.normalize_last_opened_mode();
    parsed.normalize_hidden_nav_screens();
    parsed.normalize_contributions_ignored_person_ids();
    parsed.validate()?;
    Ok(parsed)
}

/// Atomically writes `settings` to `path` via an exclusively created sibling temp file
/// (created with `0o600` permissions on Unix before writing any bytes) followed by atomic rename.
///
/// Omits `File::sync_all()` so UI layout/theme saves never stall on disk fsync while remaining
/// atomic across renames. Enforces [`MAX_SETTINGS_BYTES`] before writing so saved files can
/// always be loaded back cleanly.
pub fn save_settings_atomic(path: &Path, settings: &DeviceSettings) -> Result<(), String> {
    settings.validate()?;
    if path.parent().is_none() {
        return Err("settings path has no parent directory".to_string());
    }
    let mut settings = settings.clone();
    settings.normalize_recent_hosted_books();
    settings.normalize_last_opened_mode();
    settings.normalize_hidden_nav_screens();
    settings.normalize_contributions_ignored_person_ids();
    let payload =
        serde_json::to_vec_pretty(&settings).map_err(|e| format!("serialize settings: {e}"))?;
    if payload.len() > MAX_SETTINGS_BYTES {
        return Err(format!(
            "serialized settings exceed maximum size of {MAX_SETTINGS_BYTES} bytes"
        ));
    }
    write_file_atomic_0600(path, &payload, false).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recent_hosted_books_and_last_opened_mode_roundtrip_and_sanitize() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("settings.json");
        let mut s = DeviceSettings::default();
        s.record_recent_hosted_book("https://ledger.example.com/", true, None);
        s.record_recent_hosted_book("http://insecure.example.com", true, None);
        s.record_recent_hosted_book("https://user:pass@ledger.example.com", true, None);
        s.record_recent_hosted_book(
            "https://caishen.local:8443/",
            false,
            Some("-----BEGIN CERTIFICATE-----\nQA\n-----END CERTIFICATE-----"),
        );
        s.record_recent_hosted_book("https://ledger.example.com", true, Some("   "));
        s.last_opened_mode = Some("hosted".to_string());
        save_settings_atomic(&path, &s).unwrap();

        let loaded = load_settings(&path).unwrap();
        assert_eq!(loaded.last_opened_mode.as_deref(), Some("hosted"));
        assert_eq!(loaded.recent_hosted_books.len(), 2);
        assert_eq!(loaded.recent_hosted_books[0].url, "https://ledger.example.com");
        assert!(loaded.recent_hosted_books[0].trust_public_roots);
        assert_eq!(loaded.recent_hosted_books[0].trusted_cert_pem, None);
        assert_eq!(loaded.recent_hosted_books[1].url, "https://caishen.local:8443");
        assert!(!loaded.recent_hosted_books[1].trust_public_roots);
        assert!(loaded.recent_hosted_books[1]
            .trusted_cert_pem
            .as_deref()
            .unwrap()
            .contains("BEGIN CERTIFICATE"));
    }

    #[test]
    fn sidebar_preferences_default_and_sanitize_on_load_and_save() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("settings.json");
        fs::write(&path, "{}").unwrap();
        assert_eq!(load_settings(&path).unwrap(), DeviceSettings::default());

        fs::write(
            &path,
            r#"{"hidden_nav_screens":["tax","register","tax","unknown"],"auto_collapse_sidebar_in_spreadsheet":true}"#,
        )
        .unwrap();
        let mut settings = load_settings(&path).unwrap();
        assert_eq!(settings.hidden_nav_screens, ["tax"]);
        assert!(settings.auto_collapse_sidebar_in_spreadsheet);
        assert!(!settings.auto_collapse_header_in_spreadsheet);

        settings
            .hidden_nav_screens
            .extend(["agenda".into(), "tax".into()]);
        save_settings_atomic(&path, &settings).unwrap();
        let saved: DeviceSettings = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(saved.hidden_nav_screens, ["tax"]);
        assert!(saved.auto_collapse_sidebar_in_spreadsheet);
    }

    #[test]
    fn settings_roundtrip_validation_and_unix_mode_0600() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("nested").join("settings.json");

        // Missing file loads defaults cleanly.
        assert_eq!(load_settings(&path).unwrap(), DeviceSettings::default());

        let mut custom = DeviceSettings {
            theme: "oled-black".to_string(),
            language: "th".to_string(),
            high_contrast: true,
            reduced_motion: true,
            density: "compact".to_string(),
            register_layouts: BTreeMap::new(),
            recent_books: vec!["/tmp/qa-verify-ledger/CaiShen".to_string()],
            recent_hosted_books: vec![RecentHostedBook {
                url: "https://ledger.example.com".to_string(),
                trust_public_roots: true,
                trusted_cert_pem: None,
            }],
            last_opened_mode: Some("hosted".to_string()),
            view_mode: "spreadsheet".to_string(),
            default_start_screen: "credit-cards".to_string(),
            default_account_status: "all".to_string(),
            show_zero_balances: false,
            show_sidebar_counts: false,
            hidden_nav_screens: vec!["education".to_owned(), "tax".to_owned()],
            contributions_ignored_person_ids: vec![3, 7],
            ignored_person_ids_by_screen: BTreeMap::from([
                ("bank-accounts".to_owned(), vec![7]),
                ("credit-cards".to_owned(), vec![3]),
            ]),
            auto_collapse_sidebar_in_spreadsheet: true,
            auto_collapse_header_in_spreadsheet: true,
            confirm_before_delete: false,
            inline_quick_save_on_enter: false,
            date_format: "iso".to_string(),
            mask_amounts: true,
            mask_amounts_mode: "no_peek".to_string(),
            clipboard_clear_seconds: 45,
        };
        custom
            .register_layouts
            .insert("accounts".to_string(), serde_json::json!({ "colWidth": 180 }));
        save_settings_atomic(&path, &custom).unwrap();
        assert_eq!(load_settings(&path).unwrap(), custom);

        // No stray .tmp files left behind.
        let entries: Vec<_> = fs::read_dir(path.parent().unwrap())
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(entries, vec!["settings.json".to_string()]);

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }

        // Validation rejects unknown theme, density, view_mode, start_screen, account_status,
        // date_format, out-of-range clipboard_clear_seconds, and empty or control-char language.
        let bad_theme = DeviceSettings {
            theme: "nonexistent".to_string(),
            ..Default::default()
        };
        assert!(bad_theme.validate().is_err());

        let bad_density = DeviceSettings {
            density: "ultra".to_string(),
            ..Default::default()
        };
        assert!(bad_density.validate().is_err());

        let bad_view_mode = DeviceSettings {
            view_mode: "kanban".to_string(),
            ..Default::default()
        };
        assert!(bad_view_mode.validate().is_err());

        let bad_start_screen = DeviceSettings {
            default_start_screen: "cards-cash".to_string(),
            ..Default::default()
        };
        assert!(bad_start_screen.validate().is_err());

        let bad_account_status = DeviceSettings {
            default_account_status: "archived".to_string(),
            ..Default::default()
        };
        assert!(bad_account_status.validate().is_err());

        let bad_date_format = DeviceSettings {
            date_format: "rfc2822".to_string(),
            ..Default::default()
        };
        assert!(bad_date_format.validate().is_err());

        let too_short_clip = DeviceSettings {
            clipboard_clear_seconds: 4,
            ..Default::default()
        };
        assert!(too_short_clip.validate().is_err());

        let too_long_clip = DeviceSettings {
            clipboard_clear_seconds: 301,
            ..Default::default()
        };
        assert!(too_long_clip.validate().is_err());

        let min_clip = DeviceSettings {
            clipboard_clear_seconds: 5,
            ..Default::default()
        };
        assert!(min_clip.validate().is_ok());

        let max_clip = DeviceSettings {
            clipboard_clear_seconds: 300,
            ..Default::default()
        };
        assert!(max_clip.validate().is_ok());

        let bad_lang = DeviceSettings {
            language: "en\nUS".to_string(),
            ..Default::default()
        };
        assert!(bad_lang.validate().is_err());

        // Bounded load rejects oversized settings files and directories.
        let huge = tmp.path().join("huge.json");
        fs::write(&huge, vec![b' '; MAX_SETTINGS_BYTES + 1]).unwrap();
        assert!(load_settings(&huge).is_err());
        assert!(load_settings(tmp.path()).is_err());

        // Atomic writer refuses directory and symlink targets.
        assert!(matches!(
            write_file_atomic_0600(tmp.path(), b"dir", false),
            Err(AtomicWriteError::InvalidTarget(_))
        ));
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let link = tmp.path().join("link.json");
            symlink(&path, &link).unwrap();
            assert!(matches!(
                write_file_atomic_0600(&link, b"nope", true),
                Err(AtomicWriteError::InvalidTarget(_))
            ));
            assert!(load_settings(&link).is_err());
        }

        // Validation rejects excessive or malformed register layout keys and >MAX_SETTINGS_BYTES payloads.
        let mut too_many = DeviceSettings::default();
        for idx in 0..=MAX_REGISTER_LAYOUT_ENTRIES {
            too_many
                .register_layouts
                .insert(format!("reg_{idx}"), Value::Null);
        }
        assert!(too_many.validate().is_err());

        let mut bad_key = DeviceSettings::default();
        bad_key
            .register_layouts
            .insert("bad\nkey".to_string(), Value::Null);
        assert!(bad_key.validate().is_err());

        let mut oversized_settings = DeviceSettings::default();
        oversized_settings.register_layouts.insert(
            "accounts".to_string(),
            Value::String("x".repeat(MAX_SETTINGS_BYTES + 16)),
        );
        assert!(save_settings_atomic(&tmp.path().join("too_big.json"), &oversized_settings).is_err());
    }

    #[test]
    fn recent_books_ordering_dedup_normalization_and_cap_at_16() {
        let mut settings = DeviceSettings::default();
        assert!(settings.recent_books.is_empty());

        // Ordering: most recently recorded path moves to index 0, whitespace trimmed.
        settings.record_recent_book("  /tmp/qa-verify-book-1/CaiShen  ");
        settings.record_recent_book("/tmp/qa-verify-book-2/CaiShen");
        settings.record_recent_book("/tmp/qa-verify-book-3/CaiShen");
        assert_eq!(
            settings.recent_books,
            vec![
                "/tmp/qa-verify-book-3/CaiShen",
                "/tmp/qa-verify-book-2/CaiShen",
                "/tmp/qa-verify-book-1/CaiShen",
            ]
        );

        // Deduplication: re-recording an earlier path moves it to front without duplicates.
        settings.record_recent_book(" /tmp/qa-verify-book-1/CaiShen ");
        assert_eq!(
            settings.recent_books,
            vec![
                "/tmp/qa-verify-book-1/CaiShen",
                "/tmp/qa-verify-book-3/CaiShen",
                "/tmp/qa-verify-book-2/CaiShen",
            ]
        );

        // Empty, whitespace-only, control-character, and >1024-char paths are ignored.
        settings.record_recent_book("");
        settings.record_recent_book("   \t  ");
        settings.record_recent_book("/tmp/qa-verify-bad\npath");
        settings.record_recent_book(&"x".repeat(MAX_RECENT_BOOK_CHARS + 1));
        assert_eq!(settings.recent_books.len(), 3);

        // Exactly 1024 chars is accepted.
        let max_len_path = "a".repeat(MAX_RECENT_BOOK_CHARS);
        settings.record_recent_book(&max_len_path);
        assert_eq!(settings.recent_books[0], max_len_path);
        assert!(settings.validate().is_ok());

        // Cap at MAX_RECENT_BOOKS (16), evicting the oldest entries.
        let mut capped = DeviceSettings::default();
        for idx in 0..20 {
            capped.record_recent_book(&format!("/tmp/qa-verify-book-{idx:02}/CaiShen"));
        }
        assert_eq!(capped.recent_books.len(), MAX_RECENT_BOOKS);
        assert_eq!(capped.recent_books[0], "/tmp/qa-verify-book-19/CaiShen");
        assert_eq!(
            capped.recent_books[MAX_RECENT_BOOKS - 1],
            "/tmp/qa-verify-book-04/CaiShen"
        );
        assert!(!capped
            .recent_books
            .iter()
            .any(|p| p == "/tmp/qa-verify-book-00/CaiShen"));

        // Re-recording an existing entry in a full list moves it to front without growing.
        capped.record_recent_book("/tmp/qa-verify-book-10/CaiShen");
        assert_eq!(capped.recent_books.len(), MAX_RECENT_BOOKS);
        assert_eq!(capped.recent_books[0], "/tmp/qa-verify-book-10/CaiShen");
        assert_eq!(
            capped
                .recent_books
                .iter()
                .filter(|p| p.as_str() == "/tmp/qa-verify-book-10/CaiShen")
                .count(),
            1
        );

        // Validation rejects raw unnormalized oversized, empty, control-char, and >16 lists.
        let too_many = DeviceSettings {
            recent_books: (0..=MAX_RECENT_BOOKS)
                .map(|i| format!("/tmp/qa-verify-r-{i}"))
                .collect(),
            ..Default::default()
        };
        assert!(too_many.validate().is_err());

        let blank_entry = DeviceSettings {
            recent_books: vec!["   ".to_string()],
            ..Default::default()
        };
        assert!(blank_entry.validate().is_err());

        let control_entry = DeviceSettings {
            recent_books: vec!["/tmp/qa-verify-bad\0path".to_string()],
            ..Default::default()
        };
        assert!(control_entry.validate().is_err());

        let overlong_entry = DeviceSettings {
            recent_books: vec!["p".repeat(MAX_RECENT_BOOK_CHARS + 1)],
            ..Default::default()
        };
        assert!(overlong_entry.validate().is_err());

        // Legacy settings.json without `recent_books` deserializes cleanly, and dirty lists
        // are normalized on load.
        let tmp = tempfile::tempdir().unwrap();
        let legacy_path = tmp.path().join("legacy_settings.json");
        fs::write(&legacy_path, r#"{"theme":"dark","language":"en"}"#).unwrap();
        let loaded_legacy = load_settings(&legacy_path).unwrap();
        assert_eq!(loaded_legacy.theme, "dark");
        assert!(loaded_legacy.recent_books.is_empty());

        let dirty_path = tmp.path().join("dirty_settings.json");
        fs::write(
            &dirty_path,
            serde_json::json!({
                "theme": "system",
                "language": "en",
                "recent_books": [
                    "  /tmp/qa-verify-a  ",
                    "",
                    "/tmp/qa-verify-b",
                    "/tmp/qa-verify-a",
                    "bad\npath"
                ]
            })
            .to_string(),
        )
        .unwrap();
        let loaded_dirty = load_settings(&dirty_path).unwrap();
        assert_eq!(
            loaded_dirty.recent_books,
            vec!["/tmp/qa-verify-a", "/tmp/qa-verify-b"]
        );
    }
}
