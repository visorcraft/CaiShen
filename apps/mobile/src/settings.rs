//! Per-device preferences shared with `caishen-desktop` via `caishen_remote::settings`.

pub use caishen_remote::settings::{
    load_settings, save_settings_atomic, DeviceSettings, DENSITIES, GREXA_THEMES,
    MAX_RECENT_BOOKS, MAX_RECENT_BOOK_CHARS,
};
