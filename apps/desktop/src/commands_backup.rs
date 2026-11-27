use std::fs;
use std::path::PathBuf;

use caishen_core::{about_info, AboutInfo};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::commands::{map_book_error, run_blocking, DesktopService, IpcError};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AboutInfoDto {
    pub product_name: String,
    pub technical_id: String,
    pub pronunciation: String,
    pub origin: String,
    pub license: String,
    pub version: String,
    pub schema_version: i64,
}

impl From<AboutInfo> for AboutInfoDto {
    fn from(info: AboutInfo) -> Self {
        Self {
            product_name: info.product_name,
            technical_id: info.technical_id,
            pronunciation: info.pronunciation,
            origin: info.origin,
            license: info.license,
            version: info.version,
            schema_version: info.schema_version,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupResultDto {
    pub dest_path: String,
    pub files_copied: usize,
    pub bytes_copied: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExportableRegistersDto {
    pub book_name: String,
    pub registers: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExportRegisterCsvReq {
    pub register: String,
    #[serde(default)]
    pub include_secrets: bool,
    #[serde(default)]
    pub typed_book_name: Option<String>,
    #[serde(default)]
    pub plaintext_confirmed: bool,
    #[serde(default)]
    pub output_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExportRegisterCsvDto {
    pub register: String,
    pub include_secrets: bool,
    pub csv: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub saved_path: Option<String>,
}

fn book_display_name(book_path: Option<&PathBuf>) -> String {
    book_path
        .and_then(|p| p.file_name())
        .map(|n| n.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "caishen".to_string())
}

impl DesktopService {
    pub fn get_about_info(&self) -> AboutInfoDto {
        AboutInfoDto::from(about_info())
    }

    pub fn backup_book(&self, dest_path: String) -> Result<BackupResultDto, IpcError> {
        let trimmed = dest_path.trim();
        let guard = self.state().read().expect("desktop state lock poisoned");
        if guard.remote.is_some() || guard.disconnected {
            return Err(IpcError::new("hosted_mode_unsupported"));
        }
        if trimmed.is_empty() {
            return Err(IpcError::new("invalid_constraint"));
        }
        let dest = PathBuf::from(trimmed);
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let report = book.backup_to_shared(&dest).map_err(map_book_error)?;
        Ok(BackupResultDto {
            dest_path: trimmed.to_string(),
            files_copied: report.files_copied,
            bytes_copied: report.bytes_copied,
        })
    }

    pub fn list_exportable_registers(&self) -> Result<ExportableRegistersDto, IpcError> {
        if let Some(res) = self.try_hosted("list_exportable_registers", serde_json::Value::Null) {
            return res;
        }
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let registers = book.exportable_registers().map_err(map_book_error)?;
        let book_name = book_display_name(guard.book_path.as_ref());
        Ok(ExportableRegistersDto {
            book_name,
            registers,
        })
    }

    pub fn export_register_csv(
        &self,
        req: ExportRegisterCsvReq,
    ) -> Result<ExportRegisterCsvDto, IpcError> {
        if let Some(res) = self.try_hosted(
            "export_register_csv",
            serde_json::json!({ "req": req }),
        ) {
            return res;
        }
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let book_name = book_display_name(guard.book_path.as_ref());

        // Server-side defense-in-depth gate matching SPEC.md section 19 & PLAN.md Task 9:
        // including secrets requires both explicit plaintext confirmation AND exact untrimmed book name.
        if req.include_secrets {
            let typed = req.typed_book_name.as_deref().unwrap_or("");
            if !req.plaintext_confirmed || typed.is_empty() || typed != book_name {
                return Err(IpcError::new("secrets_export_confirmation_required"));
            }
        }

        let csv = book
            .export_csv(&req.register, req.include_secrets)
            .map_err(map_book_error)?;

        let saved_path = match req
            .output_path
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(raw_path) => {
                let path = PathBuf::from(raw_path);
                if path.is_dir() {
                    return Err(IpcError::new("invalid_constraint"));
                }
                if let Some(parent) = path.parent() {
                    if !parent.as_os_str().is_empty() {
                        fs::create_dir_all(parent)
                            .map_err(|_| IpcError::new("internal"))?;
                    }
                }
                fs::write(&path, csv.as_bytes()).map_err(|_| IpcError::new("internal"))?;
                Some(raw_path.to_string())
            }
            None => None,
        };

        Ok(ExportRegisterCsvDto {
            register: req.register,
            include_secrets: req.include_secrets,
            csv,
            saved_path,
        })
    }
}

#[tauri::command(rename_all = "snake_case")]
pub async fn get_about_info(state: State<'_, DesktopService>) -> Result<AboutInfoDto, IpcError> {
    Ok(state.get_about_info())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn backup_book(
    state: State<'_, DesktopService>,
    dest_path: String,
) -> Result<BackupResultDto, IpcError> {
    run_blocking(state, move |svc| svc.backup_book(dest_path)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn list_exportable_registers(
    state: State<'_, DesktopService>,
) -> Result<ExportableRegistersDto, IpcError> {
    run_blocking(state, |svc| svc.list_exportable_registers()).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn export_register_csv(
    state: State<'_, DesktopService>,
    req: ExportRegisterCsvReq,
) -> Result<ExportRegisterCsvDto, IpcError> {
    run_blocking(state, move |svc| svc.export_register_csv(req)).await
}
