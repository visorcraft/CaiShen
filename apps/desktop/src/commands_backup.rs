use std::path::{Path, PathBuf};

use caishen_core::{
    about_info, license_text, AboutInfo, MCP_PROMPT_COUNT, MCP_PROTOCOL_VERSION, MCP_REMOTE_PATH,
    MCP_RESOURCE_COUNT, MCP_TOOL_COUNT,
};
use caishen_remote::settings::{write_file_atomic_0600, AtomicWriteError};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::State;
use zeroize::Zeroize;

use crate::commands::{desktop_commands, map_book_error, DesktopService, IpcError};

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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct McpInfoDto {
    pub protocol_version: String,
    pub tool_count: usize,
    pub resource_count: usize,
    pub prompt_count: usize,
    pub remote_mcp_path: String,
    pub stdio_command: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hosted_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remote_mcp_url: Option<String>,
}

fn book_display_name(book_path: Option<&PathBuf>) -> String {
    book_path
        .and_then(|p| p.file_name())
        .map(|n| n.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "caishen".to_string())
}

/// Atomically writes a plaintext CSV export to `path` with `0o600` permissions on Unix,
/// refusing directory or symlink targets so financial records and opt-in secret exports
/// are never left world-readable or redirected through a symlink.
fn write_csv_atomic_0600(path: &Path, bytes: &[u8]) -> Result<(), IpcError> {
    write_file_atomic_0600(path, bytes, false).map_err(|err| match err {
        AtomicWriteError::InvalidTarget(_) => IpcError::new("invalid_constraint"),
        AtomicWriteError::Io(_) => IpcError::new("internal"),
    })
}

impl DesktopService {
    pub fn get_about_info(&self) -> AboutInfoDto {
        AboutInfoDto::from(about_info())
    }

    pub fn get_license_text(&self) -> String {
        license_text().to_string()
    }

    pub fn get_mcp_info(&self) -> McpInfoDto {
        let guard = self.state().read().expect("desktop state lock poisoned");
        let hosted_url = guard
            .remote
            .as_ref()
            .map(|c| c.url().to_string())
            .or_else(|| guard.host_url.clone());
        let remote_mcp_url = hosted_url
            .as_deref()
            .map(|u| format!("{}{}", u.trim_end_matches('/'), MCP_REMOTE_PATH));
        let stdio_command = if let Some(ref path) = guard.book_path {
            format!("caishen mcp --book {}", path.display())
        } else if let Some(ref url) = hosted_url {
            format!("caishen mcp --url {url}")
        } else {
            "caishen mcp --book <path-to-book>".to_string()
        };
        McpInfoDto {
            protocol_version: MCP_PROTOCOL_VERSION.to_string(),
            tool_count: MCP_TOOL_COUNT,
            resource_count: MCP_RESOURCE_COUNT,
            prompt_count: MCP_PROMPT_COUNT,
            remote_mcp_path: MCP_REMOTE_PATH.to_string(),
            stdio_command,
            hosted_url,
            remote_mcp_url,
        }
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
        if let Some(res) = self.try_hosted_null("list_exportable_registers") {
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
        let output_path = req
            .output_path
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        if let Some(res) = self.try_hosted_with::<ExportRegisterCsvDto, _>(
            "export_register_csv",
            || json!({ "req": &req }),
        ) {
            let mut dto = res?;
            if let Some(raw_path) = output_path {
                if let Err(err) = write_csv_atomic_0600(Path::new(&raw_path), dto.csv.as_bytes()) {
                    dto.csv.zeroize();
                    return Err(err);
                }
                dto.saved_path = Some(raw_path);
            }
            return Ok(dto);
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

        let mut csv = book
            .export_csv(&req.register, req.include_secrets)
            .map_err(map_book_error)?;

        let saved_path = match output_path {
            Some(raw_path) => {
                if let Err(err) = write_csv_atomic_0600(Path::new(&raw_path), csv.as_bytes()) {
                    csv.zeroize();
                    return Err(err);
                }
                Some(raw_path)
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
pub async fn get_license_text(state: State<'_, DesktopService>) -> Result<String, IpcError> {
    Ok(state.get_license_text())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn get_mcp_info(state: State<'_, DesktopService>) -> Result<McpInfoDto, IpcError> {
    Ok(state.get_mcp_info())
}

desktop_commands! {
    backup_book(dest_path: String) -> BackupResultDto;
    list_exportable_registers() -> ExportableRegistersDto;
    export_register_csv(req: ExportRegisterCsvReq) -> ExportRegisterCsvDto;
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn csv_atomic_export_sets_0600_and_refuses_symlinks_and_dirs() {
        let tmp = tempfile::tempdir().unwrap();
        let out = tmp.path().join("export.csv");
        write_csv_atomic_0600(&out, b"a,b\n1,2\n").unwrap();
        assert_eq!(fs::read_to_string(&out).unwrap(), "a,b\n1,2\n");

        #[cfg(unix)]
        {
            use std::os::unix::fs::{symlink, PermissionsExt};
            let mode = fs::metadata(&out).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);

            let link = tmp.path().join("link.csv");
            symlink(&out, &link).unwrap();
            assert_eq!(
                write_csv_atomic_0600(&link, b"overwritten").unwrap_err().code,
                "invalid_constraint"
            );
            assert_eq!(fs::read_to_string(&out).unwrap(), "a,b\n1,2\n");
        }

        assert_eq!(
            write_csv_atomic_0600(tmp.path(), b"dir").unwrap_err().code,
            "invalid_constraint"
        );
    }

    #[test]
    fn mcp_info_and_license_text_work_while_locked() {
        let tmp = tempfile::tempdir().unwrap();
        let svc = DesktopService::new(tmp.path().join("settings.json"));

        let license = svc.get_license_text();
        assert!(license.contains("GNU GENERAL PUBLIC LICENSE"));
        assert!(license.contains("Version 3, 29 June 2007"));

        let info = svc.get_mcp_info();
        assert_eq!(info.protocol_version, MCP_PROTOCOL_VERSION);
        assert_eq!(info.tool_count, MCP_TOOL_COUNT);
        assert_eq!(info.resource_count, MCP_RESOURCE_COUNT);
        assert_eq!(info.prompt_count, MCP_PROMPT_COUNT);
        assert_eq!(info.remote_mcp_path, "/mcp");
        assert!(info.stdio_command.starts_with("caishen mcp --book "));
        assert!(info.hosted_url.is_none());
        assert!(info.remote_mcp_url.is_none());
    }
}
