pub mod commands;
pub mod commands_accounts_people;
pub mod commands_agenda;
pub mod commands_backup;
pub mod commands_budget;
pub mod commands_cards;
pub mod commands_contributions;
pub mod commands_custom;
pub mod commands_education;
pub mod commands_identity;
pub mod commands_loyalty;
pub mod commands_policies;
pub mod commands_signup_bonuses;
pub mod commands_tax;
pub mod keychain;
pub mod settings;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};

use tauri::Manager;

use crate::commands::DesktopService;
use crate::settings::WindowState;

/// Remembers the main window's normal size and maximized flag, and allows close handling once.
pub struct DesktopWindowController {
    state: Mutex<WindowState>,
    state_path: PathBuf,
    closing: AtomicBool,
}

impl DesktopWindowController {
    pub fn new(state_path: PathBuf, initial: WindowState) -> Self {
        Self {
            state: Mutex::new(initial),
            state_path,
            closing: AtomicBool::new(false),
        }
    }

    /// Returns true on the first close request and false on every later call.
    pub fn begin_close(&self) -> bool {
        let was_closing = self.closing.swap(true, Ordering::AcqRel);
        !was_closing
    }

    pub fn record_resize(&self, logical_width: u32, logical_height: u32, is_maximized: bool) {
        self.lock_state()
            .record_resize(logical_width, logical_height, is_maximized);
    }

    /// Updates the maximized flag and leaves the saved normal width and height unchanged.
    pub fn set_maximized(&self, is_maximized: bool) {
        self.lock_state().maximized = is_maximized;
    }

    pub fn snapshot(&self) -> WindowState {
        *self.lock_state()
    }

    pub fn state_path(&self) -> &Path {
        &self.state_path
    }

    fn lock_state(&self) -> MutexGuard<'_, WindowState> {
        self.state.lock().unwrap_or_else(|err| err.into_inner())
    }
}

/// Saves window bounds, then locks the open book.
///
/// Saving window state is best-effort. `lock_book` always runs afterward so a disk failure
/// still checkpoints the attachment WAL, drops the database handle, bumps `session_gen`, and
/// clears the clipboard.
pub fn run_orderly_shutdown(
    svc: &DesktopService,
    window_state_path: &Path,
    window_state: &WindowState,
) {
    let _ = crate::settings::save_window_state_atomic(window_state_path, window_state);
    svc.lock_book();
}

/// Constructs the configured Tauri 2 desktop application builder with all CaiShen commands and
/// the system-browser opener plugin.
pub fn build_app() -> tauri::Builder<tauri::Wry> {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let config_dir = app
                .path()
                .app_config_dir()
                .map_err(|e| std::io::Error::other(e.to_string()))?;
            let settings_path = config_dir.join("settings.json");
            let window_state_path = settings::window_state_path_for_settings(&settings_path);
            let saved_state = settings::load_window_state(&window_state_path);
            app.manage(DesktopService::new(settings_path));
            let initial_window_state = if let Some(window) = app.get_webview_window("main") {
                if let Ok(icon) =
                    tauri::image::Image::from_bytes(include_bytes!("../icons/128x128.png"))
                {
                    let _ = window.set_icon(icon);
                }
                let monitor_logical = window
                    .current_monitor()
                    .ok()
                    .flatten()
                    .or_else(|| window.primary_monitor().ok().flatten())
                    .and_then(|monitor| {
                        settings::physical_to_logical_size(
                            monitor.size().width,
                            monitor.size().height,
                            monitor.scale_factor(),
                        )
                    });
                if let Some(saved) = saved_state {
                    let restored = saved.clamped_for_monitor(monitor_logical);
                    // Apply the normal size before maximize so unmaximizing returns to it.
                    let _ = window.set_size(tauri::LogicalSize::new(
                        f64::from(restored.width),
                        f64::from(restored.height),
                    ));
                    if restored.maximized {
                        let _ = window.maximize();
                    }
                    restored
                } else {
                    settings::WindowState::default()
                }
            } else {
                saved_state.unwrap_or_default()
            };
            app.manage(DesktopWindowController::new(
                window_state_path,
                initial_window_state,
            ));
            Ok(())
        })
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::Resized(size) => {
                if let Some(ctrl) = window.try_state::<DesktopWindowController>() {
                    let is_maximized = window.is_maximized().unwrap_or(false);
                    let scale = window.scale_factor().unwrap_or(1.0);
                    if let Some((width, height)) =
                        settings::physical_to_logical_size(size.width, size.height, scale)
                    {
                        ctrl.record_resize(width, height, is_maximized);
                    } else {
                        ctrl.set_maximized(is_maximized);
                    }
                }
            }
            tauri::WindowEvent::CloseRequested { api, .. } => {
                if let Some(ctrl) = window.try_state::<DesktopWindowController>() {
                    if !ctrl.begin_close() {
                        return;
                    }
                    api.prevent_close();
                    let is_maximized = window
                        .is_maximized()
                        .unwrap_or_else(|_| ctrl.snapshot().maximized);
                    let recorded = if !is_maximized {
                        window.inner_size().ok().and_then(|size| {
                            let scale = window.scale_factor().unwrap_or(1.0);
                            settings::physical_to_logical_size(size.width, size.height, scale)
                        })
                    } else {
                        None
                    };
                    if let Some((width, height)) = recorded {
                        ctrl.record_resize(width, height, false);
                    } else {
                        ctrl.set_maximized(is_maximized);
                    }
                    let svc = window.state::<DesktopService>().inner().clone();
                    let state_path = ctrl.state_path().to_path_buf();
                    let final_state = ctrl.snapshot();
                    let win = window.clone();
                    std::mem::drop(tauri::async_runtime::spawn_blocking(move || {
                        run_orderly_shutdown(&svc, &state_path, &final_state);
                        let _ = win.destroy();
                    }));
                } else {
                    api.prevent_close();
                    let svc = window.state::<DesktopService>().inner().clone();
                    let win = window.clone();
                    std::mem::drop(tauri::async_runtime::spawn_blocking(move || {
                        svc.lock_book();
                        let _ = win.destroy();
                    }));
                }
            }
            tauri::WindowEvent::Destroyed => {
                window.state::<DesktopService>().lock_book();
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_device_settings,
            commands::save_device_settings,
            commands::validate_passphrase,
            commands::pick_book_directory,
            commands::create_book,
            commands::open_book,
            commands::connect_hosted,
            commands::unlock_from_keychain,
            commands::clear_mobile_keychain_token,
            commands::saved_credentials_status,
            commands::unlock_saved_book,
            commands::connect_saved_hosted,
            commands::forget_saved_credential,
            commands::hosted_request_backup,
            commands::lock_book,
            commands::book_status,
            commands::list_people,
            commands::create_person,
            commands::list_accounts,
            commands::create_account,
            commands::needs_review,
            commands::get_nav_counts,
            commands::parse_money_input,
            commands::save_balance,
            commands::undo_last,
            commands::search_book,
            commands::reveal_secret,
            commands::copy_secret_to_clipboard,
            commands::open_login_url,
            commands::list_currencies,
            commands::upsert_currency,
            commands::list_quotes,
            commands::add_quote,
            commands::delete_quote,
            commands::list_investments,
            commands::set_receivable_detail,
            commands::set_expected_inflow_detail,
            commands::list_account_subtypes,
            commands::add_account_subtype,
            commands::list_retirement_and_education,
            commands::set_retirement_education_detail,
            commands::set_account_beneficiaries,
            commands::list_benefits_records,
            commands::create_benefits_record,
            commands::update_benefits_record,
            commands::delete_benefits_record,
            commands::list_loans,
            commands::set_loan_detail,
            commands::list_properties,
            commands::create_property,
            commands::update_property,
            commands::save_property_value,
            commands::net_worth_overview,
            commands::snapshot_now,
            commands::delete_snapshot,
            commands::revise_snapshot,
            commands::set_include_entities,
            commands_policies::list_policies,
            commands_policies::create_policy,
            commands_policies::update_policy,
            commands_policies::delete_policy,
            commands_policies::set_policy_coverages,
            commands_policies::set_policy_beneficiaries,
            commands_policies::save_policy_cash_value,
            commands_policies::list_vehicles,
            commands_policies::create_vehicle,
            commands_policies::update_vehicle,
            commands_policies::delete_vehicle,
            commands_policies::add_vehicle_odometer,
            commands_policies::save_vehicle_value,
            commands_policies::set_vehicle_warranties,
            commands_cards::list_cards,
            commands_cards::set_card_extras,
            commands_cards::set_card_prior_products,
            commands_cards::set_card_authorized_users,
            commands_cards::set_card_reward_rules,
            commands_cards::list_cash_accounts,
            commands_cards::set_cash_account_extras,
            commands_budget::get_budget_view,
            commands_budget::set_stated_annual_after_tax_income,
            commands_budget::create_budget_line,
            commands_budget::update_budget_line,
            commands_budget::delete_budget_line,
            commands_budget::copy_budget_line_from_source,
            commands_budget::create_employment,
            commands_budget::update_employment,
            commands_budget::delete_employment,
            commands_budget::set_payroll_splits,
            commands_budget::create_income_line,
            commands_budget::update_income_line,
            commands_budget::delete_income_line,
            commands_budget::list_services,
            commands_budget::create_service,
            commands_budget::update_service,
            commands_budget::delete_service,
            commands_contributions::get_contributions_overview,
            commands_contributions::seed_starter_contribution_limits,
            commands_contributions::acknowledge_contribution_starter_notice,
            commands_contributions::upsert_contribution_limit,
            commands_contributions::delete_contribution_limit,
            commands_contributions::add_contribution_entry,
            commands_contributions::update_contribution_entry,
            commands_contributions::delete_contribution_entry,
            commands_tax::list_tax_years,
            commands_tax::get_tax_year,
            commands_tax::create_tax_year,
            commands_tax::delete_tax_year,
            commands_tax::add_tax_installment,
            commands_tax::update_tax_installment,
            commands_tax::delete_tax_installment,
            commands_tax::add_tax_payment,
            commands_tax::update_tax_payment,
            commands_tax::delete_tax_payment,
            commands_tax::list_pinned_links,
            commands_tax::create_pinned_link,
            commands_tax::update_pinned_link,
            commands_tax::delete_pinned_link,
            commands_loyalty::list_loyalty_programs,
            commands_loyalty::create_loyalty_program,
            commands_loyalty::update_loyalty_program,
            commands_loyalty::delete_loyalty_program,
            commands_loyalty::save_loyalty_balance,
            commands_loyalty::record_loyalty_activity,
            commands_loyalty::transfer_loyalty_points,
            commands_loyalty::list_loyalty_activities,
            commands_identity::list_identity_documents,
            commands_identity::create_identity_document,
            commands_identity::update_identity_document,
            commands_identity::delete_identity_document,
            commands_identity::list_credit_scores,
            commands_identity::list_latest_credit_scores,
            commands_identity::add_credit_score,
            commands_identity::update_credit_score,
            commands_identity::delete_credit_score,
            commands_agenda::get_agenda,
            commands_agenda::get_agenda_settings,
            commands_agenda::update_agenda_settings,
            commands_agenda::sync_agenda_notifications,
            commands_custom::list_custom_column_defs,
            commands_custom::create_custom_column_def,
            commands_custom::update_custom_column_def,
            commands_custom::delete_custom_column_def,
            commands_custom::list_custom_column_values,
            commands_custom::set_custom_column_value,
            commands_custom::list_attachments_meta,
            commands_custom::add_attachment,
            commands_custom::read_attachment_bytes,
            commands_custom::delete_attachment,
            commands_backup::get_about_info,
            commands_backup::get_license_text,
            commands_backup::get_mcp_info,
            commands_backup::backup_book,
            commands_backup::list_exportable_registers,
            commands_backup::export_register_csv,
            commands_accounts_people::list_balance_observations,
            commands_accounts_people::update_account_notes,
            commands_accounts_people::update_account,
            commands_accounts_people::set_account_secret_note,
            commands_accounts_people::close_account,
            commands_accounts_people::reopen_account,
            commands_accounts_people::delete_account,
            commands_accounts_people::get_person,
            commands_accounts_people::update_person,
            commands_accounts_people::archive_person,
            commands_accounts_people::unarchive_person,
            commands_accounts_people::delete_person,
            commands_signup_bonuses::list_signup_bonuses,
            commands_signup_bonuses::get_signup_bonus,
            commands_signup_bonuses::create_signup_bonus,
            commands_signup_bonuses::update_signup_bonus,
            commands_signup_bonuses::delete_signup_bonus,
            commands_signup_bonuses::upsert_signup_bonus_requirement,
            commands_signup_bonuses::update_signup_bonus_requirement_progress,
            commands_signup_bonuses::delete_signup_bonus_requirement,
            commands_education::get_education_overview,
            commands_education::list_education_profiles,
            commands_education::create_education_profile,
            commands_education::update_education_profile,
            commands_education::delete_education_profile,
            commands_education::list_education_courses,
            commands_education::create_education_course,
            commands_education::update_education_course,
            commands_education::delete_education_course,
            commands_education::list_education_funding,
            commands_education::create_education_funding,
            commands_education::update_education_funding,
            commands_education::delete_education_funding,
            commands_backup::update_book_settings,
            commands_backup::list_audit_log,
            commands_backup::book_health_check,
        ])
}
