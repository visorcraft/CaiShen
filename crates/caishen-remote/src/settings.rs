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

fn default_theme() -> String {
    "system".to_string()
}

fn default_language() -> String {
    "en".to_string()
}

fn default_density() -> String {
    "normal".to_string()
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
        }
    }
}

impl DeviceSettings {
    /// Validates theme, language, density, and register layout map bounds.
    pub fn validate(&self) -> Result<(), String> {
        if !GREXA_THEMES.contains(&self.theme.as_str()) {
            return Err(format!("unknown theme: {}", self.theme));
        }
        if !DENSITIES.contains(&self.density.as_str()) {
            return Err(format!("unknown density: {}", self.density));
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
    let parsed: DeviceSettings =
        serde_json::from_slice(&raw).map_err(|e| format!("parse settings failed: {e}"))?;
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
    let payload =
        serde_json::to_vec_pretty(settings).map_err(|e| format!("serialize settings: {e}"))?;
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

        // Validation rejects unknown theme, unknown density, empty or control-char language.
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
}
