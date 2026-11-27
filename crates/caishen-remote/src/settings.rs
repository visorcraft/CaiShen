use std::collections::BTreeMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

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
    /// Validates theme, language, and density values.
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
        Ok(())
    }
}

/// Loads per-device settings from `path`, returning defaults if the file does not exist yet.
pub fn load_settings(path: &Path) -> Result<DeviceSettings, String> {
    if !path.exists() {
        return Ok(DeviceSettings::default());
    }
    let raw = fs::read_to_string(path).map_err(|e| format!("read settings failed: {e}"))?;
    let parsed: DeviceSettings =
        serde_json::from_str(&raw).map_err(|e| format!("parse settings failed: {e}"))?;
    parsed.validate()?;
    Ok(parsed)
}

/// Atomically writes `settings` to `path` via an exclusively created sibling temp file
/// (created with `0o600` permissions on Unix before writing any bytes) followed by atomic rename.
///
/// Omits `File::sync_all()` so UI layout/theme saves never stall on disk fsync while remaining
/// atomic across renames.
pub fn save_settings_atomic(path: &Path, settings: &DeviceSettings) -> Result<(), String> {
    settings.validate()?;
    let parent = path
        .parent()
        .ok_or_else(|| "settings path has no parent directory".to_string())?;
    fs::create_dir_all(parent).map_err(|e| format!("create settings dir failed: {e}"))?;

    let payload =
        serde_json::to_vec_pretty(settings).map_err(|e| format!("serialize settings: {e}"))?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_path = parent.join(format!(
        ".settings.{}.{}.{}.tmp",
        std::process::id(),
        stamp,
        seq
    ));

    let write_res = (|| -> Result<(), String> {
        let mut opts = OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts
            .open(&tmp_path)
            .map_err(|e| format!("create temp settings file: {e}"))?;
        file.write_all(&payload)
            .map_err(|e| format!("write temp settings file: {e}"))?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        // Enforce 0o600 explicitly in case process umask masked or altered anything unexpectedly.
        fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600)).map_err(|e| {
            let _ = fs::remove_file(&tmp_path);
            format!("chmod 0600 temp settings file: {e}")
        })?;
    }

    fs::rename(&tmp_path, path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("rename settings file: {e}")
    })?;
    Ok(())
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
    }
}
