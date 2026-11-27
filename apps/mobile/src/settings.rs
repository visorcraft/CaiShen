//! Per-device preferences shared with `caishen-desktop` via `caishen_remote::settings`.

pub use caishen_remote::settings::{
    load_settings, save_settings_atomic, DeviceSettings, ACCOUNT_STATUS_FILTERS, DATE_FORMATS,
    DEFAULT_CLIPBOARD_CLEAR_SECONDS, DENSITIES, GREXA_THEMES, MAX_CLIPBOARD_CLEAR_SECONDS,
    MAX_RECENT_BOOKS, MAX_RECENT_BOOK_CHARS, MIN_CLIPBOARD_CLEAR_SECONDS, START_SCREENS,
    VIEW_MODES,
};
