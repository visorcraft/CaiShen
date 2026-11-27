//! Per-device preferences shared with `caishen-mobile` via `caishen_remote::settings`.

pub use caishen_remote::settings::{
    load_settings, save_settings_atomic, DeviceSettings, DENSITIES, GREXA_THEMES,
};
