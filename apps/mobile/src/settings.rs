use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

use serde::{Deserialize, Serialize};
use serde_json::Value;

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

/// Per-device preferences stored outside the book. Never stores tokens, passphrases, or balances.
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
    pub fn validate(&self) -> Result<(), String> {
        if !GREXA_THEMES.contains(&self.theme.as_str()) {
            return Err(format!("unknown theme: {}", self.theme));
        }
        if !DENSITIES.contains(&self.density.as_str()) {
            return Err(format!("unknown density: {}", self.density));
        }
        if self.language.trim().is_empty() {
            return Err("language must not be empty".to_string());
        }
        Ok(())
    }
}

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

    {
        let mut file =
            File::create(&tmp_path).map_err(|e| format!("create temp settings file: {e}"))?;
        file.write_all(&payload)
            .map_err(|e| format!("write temp settings file: {e}"))?;
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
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
