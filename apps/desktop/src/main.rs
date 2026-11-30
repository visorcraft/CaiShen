// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "linux")]
fn set_linux_wayland_app_id() {
    #[link(name = "glib-2.0")]
    extern "C" {
        fn g_set_prgname(prgname: *const std::ffi::c_char);
        fn g_set_application_name(application_name: *const std::ffi::c_char);
    }

    // GTK3 on Wayland derives xdg_toplevel.app_id from g_get_prgname() rather than
    // GtkApplication's application_id when tao initializes GTK before creating GtkApplication.
    // Setting prgname to the reverse-DNS desktop entry ID lets Wayland compositors (KDE Plasma,
    // GNOME, Hyprland, Sway) match org.visorcraft.caishen.desktop and show the CaiShen icon
    // instead of the generic Wayland "W" placeholder.
    //
    // SAFETY: static NUL-terminated UTF-8/ASCII string literals; GLib copies both internally.
    unsafe {
        g_set_prgname(c"org.visorcraft.caishen".as_ptr());
        g_set_application_name(c"CaiShen".as_ptr());
    }
}

fn main() {
    #[cfg(target_os = "linux")]
    set_linux_wayland_app_id();

    caishen_desktop::build_app()
        .run(tauri::generate_context!())
        .expect("error while running CaiShen desktop application");
}
