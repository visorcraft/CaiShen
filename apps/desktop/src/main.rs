#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    caishen_desktop::build_app()
        .run(tauri::generate_context!())
        .expect("error while running Cai Shen desktop application");
}
