// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

//! Per-device preferences shared with `caishen-mobile` via `caishen_remote::settings`.

pub use caishen_remote::settings::{
    load_settings, save_settings_atomic, DeviceSettings, ACCOUNT_STATUS_FILTERS, DATE_FORMATS,
    DEFAULT_CLIPBOARD_CLEAR_SECONDS, DENSITIES, GREXA_THEMES, MAX_CLIPBOARD_CLEAR_SECONDS,
    MAX_RECENT_BOOKS, MAX_RECENT_BOOK_CHARS, MIN_CLIPBOARD_CLEAR_SECONDS, START_SCREENS,
    VIEW_MODES,
};

use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

pub const WINDOW_STATE_FILENAME: &str = "window_state.json";
pub const MAX_WINDOW_STATE_BYTES: usize = 8 * 1024;
pub const DEFAULT_WINDOW_WIDTH: u32 = 1280;
pub const DEFAULT_WINDOW_HEIGHT: u32 = 840;
pub const MIN_WINDOW_WIDTH: u32 = 900;
pub const MIN_WINDOW_HEIGHT: u32 = 600;
pub const MAX_WINDOW_DIMENSION: u32 = 16_384;

pub fn window_state_path_for_settings(settings_path: &Path) -> PathBuf {
    settings_path.with_file_name(WINDOW_STATE_FILENAME)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct WindowState {
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

impl Default for WindowState {
    fn default() -> Self {
        Self { width: DEFAULT_WINDOW_WIDTH, height: DEFAULT_WINDOW_HEIGHT, maximized: false }
    }
}

pub fn physical_to_logical_size(width: u32, height: u32, scale: f64) -> Option<(u32, u32)> {
    if !scale.is_finite() || scale <= 0.0 || width == 0 || height == 0 {
        return None;
    }
    let convert = |dimension| {
        let logical = (f64::from(dimension) / scale).round().max(1.0);
        (logical.is_finite() && logical <= f64::from(u32::MAX)).then_some(logical as u32)
    };
    Some((convert(width)?, convert(height)?))
}

impl WindowState {
    pub fn validate(&self) -> Result<(), String> {
        if !(1..=MAX_WINDOW_DIMENSION).contains(&self.width)
            || !(1..=MAX_WINDOW_DIMENSION).contains(&self.height) {
            return Err("invalid window dimensions".into());
        }
        Ok(())
    }

    pub fn clamped_for_monitor(mut self, monitor: Option<(u32, u32)>) -> Self {
        let (width, height) = monitor.unwrap_or((MAX_WINDOW_DIMENSION, MAX_WINDOW_DIMENSION));
        let width = width.clamp(1, MAX_WINDOW_DIMENSION);
        let height = height.clamp(1, MAX_WINDOW_DIMENSION);
        self.width = self.width.clamp(MIN_WINDOW_WIDTH.min(width), width);
        self.height = self.height.clamp(MIN_WINDOW_HEIGHT.min(height), height);
        self
    }

    pub fn record_resize(&mut self, width: u32, height: u32, is_maximized: bool) {
        self.maximized = is_maximized;
        if !is_maximized && (1..=MAX_WINDOW_DIMENSION).contains(&width)
            && (1..=MAX_WINDOW_DIMENSION).contains(&height) {
            self.width = width;
            self.height = height;
        }
    }
}

pub fn load_window_state(path: &Path) -> Option<WindowState> {
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.is_file() || meta.file_type().is_symlink() || meta.len() > MAX_WINDOW_STATE_BYTES as u64 {
        return None;
    }
    let mut payload = Vec::new();
    File::open(path).ok()?.take((MAX_WINDOW_STATE_BYTES + 1) as u64)
        .read_to_end(&mut payload).ok()?;
    if payload.len() > MAX_WINDOW_STATE_BYTES { return None; }
    let state: WindowState = serde_json::from_slice(&payload).ok()?;
    state.validate().ok()?;
    Some(state)
}

pub fn save_window_state_atomic(path: &Path, state: &WindowState) -> Result<(), String> {
    state.validate()?;
    let payload = serde_json::to_vec_pretty(state).map_err(|e| e.to_string())?;
    if payload.len() > MAX_WINDOW_STATE_BYTES { return Err("window state too large".into()); }
    caishen_remote::settings::write_file_atomic_0600(path, &payload, false)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_state_round_trip_and_invalid_files() {
        let tmp = tempfile::tempdir().unwrap();
        let path = window_state_path_for_settings(&tmp.path().join("settings.json"));
        assert_eq!(path, tmp.path().join(WINDOW_STATE_FILENAME));
        assert_eq!(load_window_state(&path), None);
        let state = WindowState { width: 800, height: 540, maximized: true };
        save_window_state_atomic(&path, &state).unwrap();
        assert_eq!(load_window_state(&path), Some(state));
        #[cfg(unix)] {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }
        for bytes in [b"corrupt".to_vec(), vec![b' '; MAX_WINDOW_STATE_BYTES + 1]] {
            fs::write(&path, bytes).unwrap();
            assert_eq!(load_window_state(&path), None);
        }
        for (width, height) in [(0, 840), (1280, 0), (16_385, 840), (1280, 16_385)] {
            let invalid = WindowState { width, height, maximized: false };
            fs::write(&path, serde_json::to_vec(&invalid).unwrap()).unwrap();
            assert_eq!(load_window_state(&path), None);
            assert!(save_window_state_atomic(&path, &invalid).is_err());
        }
        assert_eq!(load_window_state(tmp.path()), None);
        assert!(save_window_state_atomic(tmp.path(), &state).is_err());
        #[cfg(unix)] {
            let link = tmp.path().join("qa-verify-link");
            std::os::unix::fs::symlink(&path, &link).unwrap();
            assert_eq!(load_window_state(&link), None);
            assert!(save_window_state_atomic(&link, &state).is_err());
        }
    }

    #[test]
    fn logical_size_scaling_and_bounds() {
        for scale in [1.0, 1.25, 1.5, 2.0] {
            assert_eq!(physical_to_logical_size((800.0 * scale) as u32, (600.0 * scale) as u32, scale), Some((800, 600)));
        }
        assert_eq!(physical_to_logical_size(1, 1, 2.0), Some((1, 1)));
        assert_eq!(physical_to_logical_size(1001, 751, 1.5), Some((667, 501)));
        for scale in [0.0, -1.0, f64::NAN, f64::INFINITY, f64::MIN_POSITIVE] {
            assert_eq!(physical_to_logical_size(800, 600, scale), None);
        }
        assert_eq!(physical_to_logical_size(0, 600, 1.0), None);
        assert_eq!(physical_to_logical_size(800, 0, 1.0), None);
        for (monitor, expected) in [(Some((1920, 1080)), (1280, 840)), (Some((1024, 700)), (1024, 700)), (Some((800, 540)), (800, 540)), (None, (1280, 840))] {
            let state = WindowState::default().clamped_for_monitor(monitor);
            assert_eq!((state.width, state.height), expected);
        }
        let small = WindowState { width: 1, height: 1, maximized: false }.clamped_for_monitor(None);
        assert_eq!((small.width, small.height), (900, 600));
    }

    #[test]
    fn maximization_preserves_normal_size() {
        let mut state = WindowState::default();
        state.record_resize(1100, 700, false);
        state.record_resize(1920, 1080, true);
        assert_eq!(state, WindowState { width: 1100, height: 700, maximized: true });
        state.record_resize(0, 0, false);
        assert_eq!(state, WindowState { width: 1100, height: 700, maximized: false });
        state.record_resize(1200, 800, false);
        state.record_resize(16_385, 800, false);
        assert_eq!((state.width, state.height), (1200, 800));
    }
}
