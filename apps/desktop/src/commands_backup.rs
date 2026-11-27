use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use caishen_core::{about_info, AboutInfo};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::State;

use crate::commands::{desktop_commands, map_book_error, DesktopService, IpcError};

static EXPORT_TMP_SEQ: AtomicU64 = AtomicU64::new(0);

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

/// Atomically writes a plaintext CSV export to `path` with `0o600` permissions on Unix,
/// refusing directory or symlink targets so financial records and opt-in secret exports
/// are never left world-readable or redirected through a symlink.
fn write_csv_atomic_0600(path: &Path, bytes: &[u8]) -> Result<(), IpcError> {
    if let Ok(meta) = fs::symlink_metadata(path) {
        if meta.file_type().is_symlink() || meta.is_dir() {
            return Err(IpcError::new("invalid_constraint"));
        }
    }
    let parent = match path.parent() {
        Some(p) if !p.as_os_str().is_empty() => {
            fs::create_dir_all(p).map_err(|_| IpcError::new("internal"))?;
            p
        }
        _ => Path::new("."),
    };

    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = EXPORT_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_path = parent.join(format!(
        ".caishen-export.{}.{}.{}.tmp",
        std::process::id(),
        stamp,
        seq
    ));

    let write_res = (|| -> Result<(), IpcError> {
        let mut opts = OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts
            .open(&tmp_path)
            .map_err(|_| IpcError::new("internal"))?;
        file.write_all(bytes)
            .map_err(|_| IpcError::new("internal"))?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600)).is_err() {
            let _ = fs::remove_file(&tmp_path);
            return Err(IpcError::new("internal"));
        }
    }

    fs::rename(&tmp_path, path).map_err(|_| {
        let _ = fs::remove_file(&tmp_path);
        IpcError::new("internal")
    })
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
        if let Some(res) = self.try_hosted_with("export_register_csv", || json!({ "req": &req })) {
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
                write_csv_atomic_0600(Path::new(raw_path), csv.as_bytes())?;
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

desktop_commands! {
    backup_book(dest_path: String) -> BackupResultDto;
    list_exportable_registers() -> ExportableRegistersDto;
    export_register_csv(req: ExportRegisterCsvReq) -> ExportRegisterCsvDto;
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
