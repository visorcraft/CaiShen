use std::sync::{Condvar, Mutex};

use serde::{Deserialize, Serialize};

use crate::schema::SCHEMA_VERSION;

/// Official product name (`SPEC.md` section 2).
pub const ABOUT_PRODUCT_NAME: &str = "CaiShen";

/// Technical identifier (`SPEC.md` header).
pub const ABOUT_TECHNICAL_ID: &str = "caishen";

/// English pronunciation shown on the About screen (`SPEC.md` section 2).
pub const ABOUT_PRONUNCIATION: &str = "cash in";

/// Exact one-line origin statement from `SPEC.md` section 2.
pub const ABOUT_ORIGIN: &str = "The name is the Chinese god of wealth. In Thai, via Teochew, he is ไฉ่ซิงเอี๊ย (Chai Sing Ia), and people call him เทพเจ้าแห่งโชคลาภ, the god of fortune.";

/// Open-source license identifier (`SPEC.md` section 5, `PLAN.md` Task 1).
pub const ABOUT_LICENSE: &str = "GPL-3.0-only";

/// Full verbatim GPL-3.0-only license text embedded from the repository root `LICENSE`.
pub const LICENSE_TEXT: &str = include_str!("../../../LICENSE");

/// Returns the full verbatim GPL-3.0-only license text.
pub fn license_text() -> &'static str {
    LICENSE_TEXT
}

/// Latest Model Context Protocol (MCP) revision advertised by CaiShen.
pub const MCP_PROTOCOL_VERSION: &str = "2025-03-26";

/// All MCP protocol revisions accepted during `initialize`.
pub const MCP_SUPPORTED_PROTOCOL_VERSIONS: &[&str] = &["2025-03-26", "2024-11-05"];

/// Streamable HTTP path mounted on `caishen host` behind TLS and Bearer authentication.
pub const MCP_REMOTE_PATH: &str = "/mcp";

/// Total number of MCP tools exposed by `caishen-mcp` (consolidated catalog).
pub const MCP_TOOL_COUNT: usize = 38;

/// Total number of MCP resources exposed by `caishen-mcp`.
pub const MCP_RESOURCE_COUNT: usize = 12;

/// Total number of MCP resource templates exposed by `caishen-mcp`.
pub const MCP_RESOURCE_TEMPLATE_COUNT: usize = 12;

/// Total number of MCP prompts exposed by `caishen-mcp`.
pub const MCP_PROMPT_COUNT: usize = 12;

/// Engine-free About metadata shared by desktop and mobile shells (`SPEC.md` section 2).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AboutInfo {
    pub product_name: String,
    pub technical_id: String,
    pub pronunciation: String,
    pub origin: String,
    pub license: String,
    pub version: String,
    pub schema_version: i64,
}

/// Returns the canonical About metadata for CaiShen.
pub fn about_info() -> AboutInfo {
    AboutInfo {
        product_name: ABOUT_PRODUCT_NAME.to_string(),
        technical_id: ABOUT_TECHNICAL_ID.to_string(),
        pronunciation: ABOUT_PRONUNCIATION.to_string(),
        origin: ABOUT_ORIGIN.to_string(),
        license: ABOUT_LICENSE.to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        schema_version: SCHEMA_VERSION,
    }
}

/// Summary returned after an encrypted backup copy finishes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupReport {
    pub files_copied: usize,
    pub bytes_copied: u64,
}

/// Integrity and diagnostic health report returned by [`Book::health_check`](crate::Book::health_check).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BookHealthReport {
    pub healthy: bool,
    pub schema_version: i64,
    pub expected_schema_version: i64,
    pub applied_migrations: Vec<i64>,
    pub internal_tables_ok: bool,
    pub check_issues: Vec<String>,
    pub dropped_corrupt_runs: Vec<u64>,
    pub table_row_counts: Vec<(String, usize)>,
    pub total_rows: usize,
}

/// Read-only verification report returned by [`verify_backup`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupVerificationReport {
    pub valid: bool,
    pub schema_version: i64,
    pub expected_schema_version: i64,
    pub applied_migrations: Vec<i64>,
    pub internal_tables_ok: bool,
    pub check_issues: Vec<String>,
    pub table_row_counts: Vec<(String, usize)>,
    pub total_rows: usize,
}

/// Metadata for one discovered encrypted book backup directory returned by [`list_backups`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupEntry {
    pub name: String,
    pub path: String,
    pub modified_unix_secs: i64,
    pub size_bytes: u64,
    pub file_count: usize,
}

/// Outcome report returned by [`rekey_book`] after logical passphrase rotation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RekeyReport {
    pub tables_copied: usize,
    pub rows_copied: usize,
    pub schema_version: i64,
    pub verified: bool,
}

#[derive(Debug, Default)]
struct GateState {
    active_writes: usize,
    active_compactions: usize,
    backup_waiting: bool,
    backup_active: bool,
}

/// Reusable write/compaction/backup concurrency gate shared by embedded desktop books and hosted
/// `caishen host` servers (`SPEC.md` section 19, `PLAN.md` Tasks 9 & 11).
///
/// Semantics:
/// - Writes and compactions enter concurrently when no backup is waiting or active.
/// - [`BackupGate::enter_backup`] immediately blocks *new* writes and compactions, drains every
///   write/compaction already in flight, and holds exclusive access until [`BackupGuard`] drops.
#[derive(Debug, Default)]
pub struct BackupGate {
    state: Mutex<GateState>,
    cv: Condvar,
}

/// RAII guard held while a book mutation is in flight.
pub struct WriteGuard<'a> {
    gate: &'a BackupGate,
}

impl Drop for WriteGuard<'_> {
    fn drop(&mut self) {
        let mut st = self.gate.state.lock().expect("backup gate lock poisoned");
        st.active_writes = st.active_writes.saturating_sub(1);
        if st.active_writes == 0 && st.active_compactions == 0 {
            self.gate.cv.notify_all();
        }
    }
}

/// RAII guard held while compaction is in flight.
pub struct CompactionGuard<'a> {
    gate: &'a BackupGate,
}

impl Drop for CompactionGuard<'_> {
    fn drop(&mut self) {
        let mut st = self.gate.state.lock().expect("backup gate lock poisoned");
        st.active_compactions = st.active_compactions.saturating_sub(1);
        if st.active_writes == 0 && st.active_compactions == 0 {
            self.gate.cv.notify_all();
        }
    }
}

/// RAII guard held exclusively during checkpoint + directory copy.
pub struct BackupGuard<'a> {
    gate: &'a BackupGate,
}

impl Drop for BackupGuard<'_> {
    fn drop(&mut self) {
        let mut st = self.gate.state.lock().expect("backup gate lock poisoned");
        st.backup_active = false;
        self.gate.cv.notify_all();
    }
}

impl BackupGate {
    pub fn new() -> Self {
        Self::default()
    }

    /// Acquires shared write access, blocking if a backup is draining or actively copying.
    pub fn enter_write(&self) -> WriteGuard<'_> {
        let mut st = self.state.lock().expect("backup gate lock poisoned");
        while st.backup_waiting || st.backup_active {
            st = self.cv.wait(st).expect("backup gate condvar poisoned");
        }
        st.active_writes += 1;
        WriteGuard { gate: self }
    }

    /// Acquires shared compaction access, blocking if a backup is draining or actively copying.
    pub fn enter_compaction(&self) -> CompactionGuard<'_> {
        let mut st = self.state.lock().expect("backup gate lock poisoned");
        while st.backup_waiting || st.backup_active {
            st = self.cv.wait(st).expect("backup gate condvar poisoned");
        }
        st.active_compactions += 1;
        CompactionGuard { gate: self }
    }

    /// Blocks new writes and compactions, drains any currently in flight, and acquires exclusive
    /// backup access until the returned [`BackupGuard`] is dropped.
    pub fn enter_backup(&self) -> BackupGuard<'_> {
        let mut st = self.state.lock().expect("backup gate lock poisoned");
        while st.backup_waiting || st.backup_active {
            st = self.cv.wait(st).expect("backup gate condvar poisoned");
        }
        st.backup_waiting = true;
        while st.active_writes > 0 || st.active_compactions > 0 {
            st = self.cv.wait(st).expect("backup gate condvar poisoned");
        }
        st.backup_waiting = false;
        st.backup_active = true;
        BackupGuard { gate: self }
    }
}

/// Appends one RFC 4180 CSV cell directly into `out` without allocating a temporary `String`.
fn push_csv_field(out: &mut String, field: &str) {
    if field.contains([',', '"', '\n', '\r']) {
        out.push('"');
        for ch in field.chars() {
            if ch == '"' {
                out.push('"');
            }
            out.push(ch);
        }
        out.push('"');
    } else {
        out.push_str(field);
    }
}

/// Escapes one CSV cell per RFC 4180.
///
/// This helper does not neutralize formula injection. Export paths that write
/// untrusted text call [`push_formula_safe_csv_field`] instead.
pub fn escape_csv_field(field: &str) -> String {
    if field.contains([',', '"', '\n', '\r']) {
        let mut out = String::with_capacity(field.len() + 2);
        push_csv_field(&mut out, field);
        out
    } else {
        field.to_string()
    }
}

/// OWASP CSV injection: a leading tab or CR, or `=`, `+`, `-`, `@` after
/// leading ASCII whitespace and control characters.
#[cfg_attr(not(any(test, feature = "engine")), allow(dead_code))]
fn is_csv_formula_like(field: &str) -> bool {
    let bytes = field.as_bytes();
    if bytes.first().is_some_and(|b| matches!(b, b'\t' | b'\r')) {
        return true;
    }
    let mut index = 0;
    while index < bytes.len() {
        let byte = bytes[index];
        if byte == b' ' || byte == b'\t' || byte == b'\r' || byte == b'\n' || byte <= 0x1f {
            index += 1;
            continue;
        }
        break;
    }
    bytes
        .get(index)
        .is_some_and(|byte| matches!(byte, b'=' | b'+' | b'-' | b'@'))
}

/// Complete finite decimal literal: optional sign, digits, optional fraction.
///
/// A leading `-` plus a digit is not enough (`-1+1`, `-123abc` stay text).
#[cfg_attr(not(any(test, feature = "engine")), allow(dead_code))]
fn is_complete_decimal_literal(field: &str) -> bool {
    let bytes = field.as_bytes();
    let mut index = 0;
    if index < bytes.len() && matches!(bytes[index], b'+' | b'-') {
        index += 1;
    }
    if index >= bytes.len() || !bytes[index].is_ascii_digit() {
        return false;
    }
    while index < bytes.len() && bytes[index].is_ascii_digit() {
        index += 1;
    }
    if index < bytes.len() && bytes[index] == b'.' {
        index += 1;
        if index >= bytes.len() || !bytes[index].is_ascii_digit() {
            return false;
        }
        while index < bytes.len() && bytes[index].is_ascii_digit() {
            index += 1;
        }
    }
    index == bytes.len()
}

#[cfg_attr(not(any(test, feature = "engine")), allow(dead_code))]
fn is_numeric_custom_column(col_type: &str) -> bool {
    matches!(col_type, "number" | "money")
}

/// Prepends `'` to formula-like text, then writes an RFC 4180 cell.
#[cfg_attr(not(any(test, feature = "engine")), allow(dead_code))]
fn push_formula_safe_csv_field(out: &mut String, field: &str) {
    if is_csv_formula_like(field) {
        let mut prefixed = String::with_capacity(field.len() + 1);
        prefixed.push('\'');
        prefixed.push_str(field);
        push_csv_field(out, &prefixed);
    } else {
        push_csv_field(out, field);
    }
}

/// Writes a custom-column cell. Signed numeric columns that are a complete
/// decimal literal stay unprefixed. Every other text cell is neutralized.
#[cfg_attr(not(any(test, feature = "engine")), allow(dead_code))]
fn push_custom_csv_cell(out: &mut String, col_type: &str, cell: &str) {
    if is_numeric_custom_column(col_type) && is_complete_decimal_literal(cell) {
        push_csv_field(out, cell);
    } else {
        push_formula_safe_csv_field(out, cell);
    }
}

#[cfg(test)]
mod formula_and_catalog_tests {
    use super::{
        escape_csv_field, is_complete_decimal_literal, is_csv_formula_like,
        is_numeric_custom_column, push_custom_csv_cell, push_formula_safe_csv_field,
        MCP_PROMPT_COUNT, MCP_RESOURCE_COUNT, MCP_RESOURCE_TEMPLATE_COUNT, MCP_TOOL_COUNT,
    };

    #[test]
    fn mcp_catalog_counts_match_consolidated_server() {
        assert_eq!(MCP_TOOL_COUNT, 38);
        assert_eq!(MCP_RESOURCE_COUNT, 12);
        assert_eq!(MCP_RESOURCE_TEMPLATE_COUNT, 12);
        assert_eq!(MCP_PROMPT_COUNT, 12);
    }

    #[test]
    fn escape_csv_field_stays_pure_rfc4180() {
        assert_eq!(escape_csv_field("=1+1"), "=1+1");
        assert_eq!(escape_csv_field("+cmd"), "+cmd");
        assert_eq!(escape_csv_field("-42"), "-42");
        assert_eq!(escape_csv_field("@SUM(A1)"), "@SUM(A1)");
        assert_eq!(escape_csv_field("a,b"), "\"a,b\"");
        assert!(!escape_csv_field("=1+1").starts_with('\''));
    }

    #[test]
    fn formula_detection_skips_leading_controls_and_rejects_partial_numbers() {
        assert!(is_csv_formula_like("=1+1"));
        assert!(is_csv_formula_like("+cmd"));
        assert!(is_csv_formula_like("-1+cmd"));
        assert!(is_csv_formula_like("@SUM(A1)"));
        assert!(is_csv_formula_like("\t+cmd"));
        assert!(is_csv_formula_like("\r=1"));
        assert!(is_csv_formula_like(" =1+1"));
        assert!(is_csv_formula_like("\n-1+1"));
        assert!(!is_csv_formula_like("plain"));
        assert!(!is_csv_formula_like("42"));
        assert!(is_complete_decimal_literal("-42"));
        assert!(is_complete_decimal_literal("+12.50"));
        assert!(is_complete_decimal_literal("0"));
        assert!(!is_complete_decimal_literal("-1+1"));
        assert!(!is_complete_decimal_literal("-123abc"));
        assert!(!is_complete_decimal_literal("-"));
        assert!(!is_complete_decimal_literal("12."));
        assert!(is_numeric_custom_column("money"));
        assert!(is_numeric_custom_column("number"));
        assert!(!is_numeric_custom_column("text"));

        let mut cell = String::new();
        push_custom_csv_cell(&mut cell, "money", "-42");
        assert_eq!(cell, "-42");
        cell.clear();
        push_custom_csv_cell(&mut cell, "text", "-42");
        assert_eq!(cell, "'-42");
        cell.clear();
        push_custom_csv_cell(&mut cell, "money", "-1+1");
        assert_eq!(cell, "'-1+1");
        cell.clear();
        push_formula_safe_csv_field(&mut cell, "=HEADER");
        assert_eq!(cell, "'=HEADER");
        cell.clear();
        push_formula_safe_csv_field(&mut cell, "plain");
        assert_eq!(cell, "plain");
        cell.clear();
        push_formula_safe_csv_field(&mut cell, "=cmd,\"hi\"\nline2");
        assert_eq!(cell, "\"'=cmd,\"\"hi\"\"\nline2\"");
    }
}

#[cfg(feature = "engine")]
mod engine_backup {
    use std::cmp::Ordering;
    use std::collections::{HashMap, HashSet};
    use std::fmt::Write as _;
    use std::fs;
    use std::path::{Component, Path, PathBuf};
    use std::sync::Arc;
    use std::time::UNIX_EPOCH;

    use mongreldb_kit::{AggFunc, Aggregate, AggregateQuery, Database, DefaultKind};
    use serde_json::Value;
    use uuid::Uuid;

    use crate::book::{map_kit_err, map_open_err};
    use crate::custom::{
        list_custom_column_defs_in_txn, list_custom_column_values_for_defs_in_txn,
    };
    use crate::passphrase::passphrase_accepted;
    use crate::row_util::row_i64;
    use crate::schema::{book_schema, is_secret_column, migrations, REGISTER_NAMES, SCHEMA_VERSION};
    use crate::{Book, BookError, ConstraintKind};

    use super::{
        push_csv_field, push_custom_csv_cell, push_formula_safe_csv_field, BackupEntry, BackupGate,
        BackupReport, BackupVerificationReport, BookHealthReport, RekeyReport,
    };

    fn normalize_lexical(path: &Path) -> PathBuf {
        let mut out = PathBuf::new();
        for comp in path.components() {
            match comp {
                Component::CurDir => {}
                Component::ParentDir => {
                    out.pop();
                }
                other => out.push(other.as_os_str()),
            }
        }
        out
    }

    fn reject_symlink_in_path(path: &Path) -> Result<(), BookError> {
        let mut cur = PathBuf::new();
        for comp in path.components() {
            match comp {
                Component::Prefix(p) => cur.push(p.as_os_str()),
                Component::RootDir => cur.push(comp.as_os_str()),
                Component::CurDir => {}
                Component::ParentDir => {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                Component::Normal(part) => {
                    cur.push(part);
                    match fs::symlink_metadata(&cur) {
                        Ok(meta) => {
                            if meta.file_type().is_symlink() {
                                // Allow OS root aliases on macOS (/var -> /private/var, /tmp -> /private/tmp).
                                #[cfg(target_os = "macos")]
                                if cur == Path::new("/var") || cur == Path::new("/tmp") {
                                    continue;
                                }
                                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                            }
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                        Err(e) => return Err(BookError::Other(e.to_string())),
                    }
                }
            }
        }
        Ok(())
    }

    fn ensure_parent_dirs_no_symlink(parent: &Path) -> Result<(), BookError> {
        if parent.as_os_str().is_empty() {
            return Ok(());
        }
        reject_symlink_in_path(parent)?;
        fs::create_dir_all(parent).map_err(|e| BookError::Other(e.to_string()))?;
        reject_symlink_in_path(parent)?;
        Ok(())
    }

    fn canonicalize_backup_parent(dest: &Path) -> Result<Option<PathBuf>, BookError> {
        let Some(parent) = dest.parent() else {
            return Ok(None);
        };
        let canon = if parent.as_os_str().is_empty() {
            let cwd = std::env::current_dir().map_err(|e| BookError::Other(e.to_string()))?;
            fs::canonicalize(cwd).map_err(|e| BookError::Other(e.to_string()))?
        } else {
            ensure_parent_dirs_no_symlink(parent)?;
            fs::canonicalize(parent).map_err(|e| BookError::Other(e.to_string()))?
        };
        Ok(Some(canon))
    }

    fn resolve_for_prefix_check(path: &Path) -> PathBuf {
        if let Ok(canon) = fs::canonicalize(path) {
            return canon;
        }
        if let (Some(parent), Some(name)) = (path.parent(), path.file_name()) {
            let parent_resolved = if parent.as_os_str().is_empty() {
                std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
            } else {
                resolve_for_prefix_check(parent)
            };
            return parent_resolved.join(name);
        }
        normalize_lexical(path)
    }

    fn is_excluded_backup_entry(rel_path: &Path, name: &str) -> bool {
        if name == "_cache"
            || name == "_txn"
            || name == "backup-pins"
            || name == ".lock"
            || name.ends_with(".lock")
        {
            return true;
        }
        rel_path.components().any(|c| {
            let s = c.as_os_str().to_string_lossy();
            s == "_cache" || s == "_txn" || s == "backup-pins"
        })
    }

    fn io_other(err: std::io::Error) -> BookError {
        BookError::Other(err.to_string())
    }

    /// Creates `path` exclusively. On Unix the directory mode is `0o700` even when
    /// the process umask would otherwise widen it. `AlreadyExists` stays a
    /// validation error so two backups cannot share a destination.
    fn create_exclusive_private_dir(path: &Path) -> Result<(), BookError> {
        let created = {
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                std::fs::DirBuilder::new().mode(0o700).create(path)
            }
            #[cfg(not(unix))]
            {
                fs::create_dir(path)
            }
        };
        match created {
            Ok(()) => {}
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            Err(err) => return Err(io_other(err)),
        }
        if let Err(err) = set_dir_mode_0700(path) {
            let _ = fs::remove_dir(path);
            return Err(err);
        }
        Ok(())
    }

    /// Creates `path` with owner-only `0o700` on Unix before `Database::create_encrypted`.
    ///
    /// `create_encrypted` starts with `create_dir_all`, which does not chmod an
    /// existing directory, so this closes the umask window.
    fn create_private_dir(path: &Path) -> Result<(), BookError> {
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            match std::fs::DirBuilder::new().mode(0o700).create(path) {
                Ok(()) => {}
                Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => {}
                Err(err) => return Err(io_other(err)),
            }
            set_dir_mode_0700(path)?;
        }
        #[cfg(not(unix))]
        {
            let _ = path;
        }
        Ok(())
    }

    fn ensure_private_dir(path: &Path) -> Result<(), BookError> {
        if fs::symlink_metadata(path).is_err() {
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                std::fs::DirBuilder::new()
                    .mode(0o700)
                    .create(path)
                    .map_err(io_other)?;
            }
            #[cfg(not(unix))]
            {
                fs::create_dir(path).map_err(io_other)?;
            }
        }
        set_dir_mode_0700(path)
    }

    fn set_dir_mode_0700(path: &Path) -> Result<(), BookError> {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(path, fs::Permissions::from_mode(0o700)).map_err(io_other)?;
        }
        #[cfg(not(unix))]
        {
            let _ = path;
        }
        Ok(())
    }

    fn fsync_dir(path: &Path) -> Result<(), BookError> {
        #[cfg(unix)]
        {
            fs::File::open(path)
                .and_then(|file| file.sync_all())
                .map_err(io_other)?;
        }
        #[cfg(not(unix))]
        {
            let _ = path;
        }
        Ok(())
    }

    fn fsync_parent_dir(path: &Path) -> Result<(), BookError> {
        let Some(parent) = path.parent() else {
            return Ok(());
        };
        if parent.as_os_str().is_empty() {
            fsync_dir(Path::new("."))
        } else {
            fsync_dir(parent)
        }
    }

    /// Copies file bytes, forces owner-only `0o600` on Unix, and `sync_all`s the
    /// destination handle before the caller syncs the parent directory.
    fn copy_file_durable(src: &Path, dst: &Path) -> Result<u64, BookError> {
        let mut input = fs::File::open(src).map_err(io_other)?;
        let mut output = {
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                std::fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .mode(0o600)
                    .open(dst)
                    .map_err(io_other)?
            }
            #[cfg(not(unix))]
            {
                std::fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(dst)
                    .map_err(io_other)?
            }
        };
        let bytes = std::io::copy(&mut input, &mut output).map_err(io_other)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(dst, fs::Permissions::from_mode(0o600)).map_err(io_other)?;
        }
        output.sync_all().map_err(io_other)?;
        Ok(bytes)
    }

    fn copy_dir_filtered(
        src_root: &Path,
        src_dir: &Path,
        dst_dir: &Path,
        report: &mut BackupReport,
    ) -> Result<(), BookError> {
        ensure_private_dir(dst_dir)?;
        let entries = fs::read_dir(src_dir).map_err(io_other)?;
        for entry in entries {
            let entry = entry.map_err(io_other)?;
            let src_path = entry.path();
            let file_name = entry.file_name();
            let name_str = file_name.to_string_lossy();
            let rel_path = src_path
                .strip_prefix(src_root)
                .unwrap_or(src_path.as_path());
            if is_excluded_backup_entry(rel_path, &name_str) {
                continue;
            }
            let meta = fs::symlink_metadata(&src_path).map_err(io_other)?;
            if meta.file_type().is_symlink() {
                continue;
            }
            let dst_path = dst_dir.join(&file_name);
            if meta.is_dir() {
                copy_dir_filtered(src_root, &src_path, &dst_path, report)?;
            } else if meta.is_file() {
                let bytes = copy_file_durable(&src_path, &dst_path)?;
                report.files_copied += 1;
                report.bytes_copied = report.bytes_copied.saturating_add(bytes);
            }
        }
        fsync_dir(dst_dir)?;
        Ok(())
    }

    fn push_value_as_csv_cell(out: &mut String, value: Option<&Value>) {
        match value {
            None | Some(Value::Null) => {}
            Some(Value::Bool(true)) => out.push_str("true"),
            Some(Value::Bool(false)) => out.push_str("false"),
            Some(Value::Number(n)) => {
                let _ = write!(out, "{n}");
            }
            Some(Value::String(s)) => push_formula_safe_csv_field(out, s),
            Some(other) => {
                let s = other.to_string();
                push_formula_safe_csv_field(out, &s);
            }
        }
    }

    fn cmp_pk_value(a: Option<&Value>, b: Option<&Value>) -> Ordering {
        let kind = |v: Option<&Value>| -> u8 {
            match v {
                Some(Value::Number(n)) if n.as_i64().is_some() => 0,
                Some(Value::String(_)) => 1,
                _ => 2,
            }
        };
        kind(a).cmp(&kind(b)).then_with(|| match (a, b) {
            (Some(Value::Number(na)), Some(Value::Number(nb))) => na
                .as_i64()
                .unwrap_or(i64::MAX)
                .cmp(&nb.as_i64().unwrap_or(i64::MAX)),
            (Some(Value::String(sa)), Some(Value::String(sb))) => sa.cmp(sb),
            _ => Ordering::Equal,
        })
    }

    fn cmp_rows_by_pk(
        a: &mongreldb_kit::Row,
        b: &mongreldb_kit::Row,
        pk_cols: &[String],
    ) -> Ordering {
        for col in pk_cols {
            let ord = cmp_pk_value(a.values.get(col), b.values.get(col));
            if ord != Ordering::Equal {
                return ord;
            }
        }
        Ordering::Equal
    }

    impl Book {
        /// Returns the shared concurrency gate coordinating writes, compaction, and backups.
        pub fn backup_gate(&self) -> Arc<BackupGate> {
            Arc::clone(&self.backup_gate)
        }

        /// Returns the on-disk directory path of this book.
        pub fn book_path(&self) -> &Path {
            &self.book_path
        }

        /// Registers an optional test hook invoked inside `save_balance` while holding the write
        /// gate before committing.
        pub fn set_in_flight_write_hook(&self, hook: Option<Arc<dyn Fn() + Send + Sync>>) {
            *self
                .in_flight_write_hook
                .lock()
                .expect("in_flight_write_hook lock poisoned") = hook;
        }

        /// Registers an optional test hook invoked inside `backup_to` after checkpoint while
        /// holding the exclusive backup gate during the directory copy.
        pub fn set_backup_copy_hook(&self, hook: Option<Arc<dyn Fn() + Send + Sync>>) {
            *self
                .backup_copy_hook
                .lock()
                .expect("backup_copy_hook lock poisoned") = hook;
        }

        /// Runs database compaction under the shared [`BackupGate`] so maintenance compaction
        /// waits for any active backup copy to finish.
        pub fn compact_for_maintenance(&self) -> Result<(usize, usize), BookError> {
            let _guard = self.backup_gate.enter_compaction();
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            db.compact_all().map_err(map_kit_err)
        }

        /// Checkpoints the open encrypted book and writes an encrypted backup copy to `dest`,
        /// draining in-flight writes before checkpoint and holding the write/compaction gate until
        /// the copy finishes (`SPEC.md` section 19, `PLAN.md` Task 9).
        ///
        /// The passphrase is never written inside or beside `dest`.
        pub fn backup_to(&mut self, dest: &Path) -> Result<(), BookError> {
            self.backup_to_shared(dest).map(|_| ())
        }

        /// Concurrent `&self` variant of [`Book::backup_to`] returning [`BackupReport`] for
        /// multi-threaded tests and `caishen host`.
        pub fn backup_to_shared(&self, dest: &Path) -> Result<BackupReport, BookError> {
            if dest.as_os_str().is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            if self.db.is_none() {
                return Err(BookError::Locked);
            }

            // Acquire the exclusive backup gate BEFORE inspecting or creating `dest` so
            // concurrent backups to the same destination serialize cleanly and can never race
            // on existence checks or delete a completed sibling backup on error.
            let _backup_guard = self.backup_gate.enter_backup();
            if self.db.is_none() {
                return Err(BookError::Locked);
            }

            // Reject parent traversal (`..`) and any pre-existing symlink on `dest` or ancestors.
            reject_symlink_in_path(dest)?;

            let src_resolved = resolve_for_prefix_check(&self.book_path);
            let dst_resolved = resolve_for_prefix_check(dest);
            if dst_resolved == src_resolved || dst_resolved.starts_with(&src_resolved) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            // Refuse any pre-existing path at `dest` (file, symlink, or directory) and create
            // `dest` atomically via `create_dir` so two backups can never collide.
            if fs::symlink_metadata(dest).is_ok() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            if let Some(parent_canon) = canonicalize_backup_parent(dest)? {
                let candidate = match dest.file_name() {
                    Some(name) => parent_canon.join(name),
                    None => return Err(BookError::InvalidConstraint(ConstraintKind::Validation)),
                };
                if candidate == src_resolved || candidate.starts_with(&src_resolved) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
            }
            create_exclusive_private_dir(dest)?;

            let backup_res = (|| -> Result<BackupReport, BookError> {
                self.checkpoint_for_backup()?;

                let hook = self
                    .backup_copy_hook
                    .lock()
                    .expect("backup_copy_hook lock poisoned")
                    .clone();
                if let Some(cb) = hook {
                    cb();
                }

                let mut report = BackupReport {
                    files_copied: 0,
                    bytes_copied: 0,
                };
                copy_dir_filtered(&self.book_path, &self.book_path, dest, &mut report)?;
                fsync_parent_dir(dest)?;
                Ok(report)
            })();

            match backup_res {
                Ok(report) => Ok(report),
                Err(err) => {
                    // Safe to remove `dest` because THIS call exclusively created it above.
                    let _ = fs::remove_dir_all(dest);
                    Err(err)
                }
            }
        }

        /// Returns the product register names eligible for per-register CSV export.
        ///
        /// Excludes all `__kit_*`, `proof_note`, `idempotency_key`, `attachment_blob`, and
        /// internal settings/join tables (`SPEC.md` section 19, `PLAN.md` Task 9).
        pub fn exportable_registers(&self) -> Result<Vec<String>, BookError> {
            self.register_names()
        }

        /// Exports one product register as RFC 4180 CSV (`SPEC.md` sections 6 & 19).
        ///
        /// - Rejects locked books, `__kit_*` tables, and non-exportable internal tables.
        /// - When `include_secrets == false`, omits every encrypted secret column and `secret_note`.
        /// - When `include_secrets == true`, includes secret columns and `secret_note`.
        /// - Appends any custom columns defined on `register` (`SPEC.md` section 6).
        /// - Never reads `attachment_blob`.
        pub fn export_csv(
            &self,
            register: &str,
            include_secrets: bool,
        ) -> Result<String, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let reg = register.trim();
            if reg.starts_with("__kit_") || !REGISTER_NAMES.contains(&reg) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let schema = book_schema();
            let table = schema
                .table(reg)
                .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;

            let mut col_names: Vec<String> = Vec::new();
            for col in &table.columns {
                let is_secret =
                    col.encrypted || is_secret_column(reg, &col.name) || col.name == "secret_note";
                if !include_secrets && is_secret {
                    continue;
                }
                col_names.push(col.name.clone());
            }

            let tx = db.begin().map_err(map_kit_err)?;
            let mut rows = tx.all_rows(reg).map_err(map_kit_err)?;
            rows.sort_by(|a, b| cmp_rows_by_pk(a, b, &table.primary_key));

            // Load custom columns and values inside the SAME read transaction for snapshot consistency.
            let custom_defs = list_custom_column_defs_in_txn(&tx, Some(reg))?;
            let custom_values = if custom_defs.is_empty() {
                Vec::new()
            } else {
                let def_ids: HashSet<i64> = custom_defs.iter().map(|d| d.id).collect();
                list_custom_column_values_for_defs_in_txn(&tx, &def_ids, None)?
            };
            let mut custom_cell_map: HashMap<(i64, i64), String> =
                HashMap::with_capacity(custom_values.len());
            for cv in custom_values {
                if let Some(text) = cv.value_text {
                    custom_cell_map.insert((cv.record_id, cv.column_def_id), text);
                }
            }

            let builtin_set: HashSet<&str> = col_names.iter().map(String::as_str).collect();
            let mut csv = String::with_capacity((rows.len() + 1) * (col_names.len() + custom_defs.len()) * 12);
            for (idx, col) in col_names.iter().enumerate() {
                if idx > 0 {
                    csv.push(',');
                }
                push_csv_field(&mut csv, col);
            }
            for (idx, def) in custom_defs.iter().enumerate() {
                if idx > 0 || !col_names.is_empty() {
                    csv.push(',');
                }
                if builtin_set.contains(def.name.as_str()) {
                    let prefixed = format!("custom:{}", def.name);
                    push_csv_field(&mut csv, &prefixed);
                } else {
                    push_formula_safe_csv_field(&mut csv, &def.name);
                }
            }
            csv.push('\n');

            for row in &rows {
                let record_id = row_i64(row, "id");
                for (idx, col) in col_names.iter().enumerate() {
                    if idx > 0 {
                        csv.push(',');
                    }
                    push_value_as_csv_cell(&mut csv, row.values.get(col));
                }
                for def in &custom_defs {
                    csv.push(',');
                    let cell = record_id
                        .and_then(|rid| custom_cell_map.get(&(rid, def.id)))
                        .map(String::as_str)
                        .unwrap_or("");
                    push_custom_csv_cell(&mut csv, &def.col_type, cell);
                }
                csv.push('\n');
            }

            Ok(csv)
        }

        /// Runs read-only integrity checks (`Database::check()` and
        /// `Database::check_internal_tables()`), verifies applied migration
        /// versions, and summarizes table row counts.
        ///
        /// This never calls `Database::doctor()` and never quarantines or drops
        /// runs. `dropped_corrupt_runs` stays empty. Repair is deferred.
        ///
        /// A corrupt run is reported in `check_issues`. If reading migrations
        /// or row counts then fails on that same damage, the failure is added
        /// to the report instead of replacing it.
        pub fn health_check(&self) -> Result<BookHealthReport, BookError> {
            let _guard = self.backup_gate.enter_compaction();
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let internal_tables_ok = db.check_internal_tables().is_ok();
            let mut check_issues = format_check_issues(db.check());
            let dropped_corrupt_runs = Vec::new();
            let applied = match db.applied_migrations() {
                Ok(rows) => rows,
                Err(err) => {
                    check_issues.push(format!("migrations [error]: {}", map_kit_err(err)));
                    Vec::new()
                }
            };
            let mut applied_migrations: Vec<i64> = applied.into_iter().map(|m| m.version).collect();
            applied_migrations.sort_unstable();
            let schema_version = applied_migrations.last().copied().unwrap_or(0);
            let (table_row_counts, total_rows) = match collect_table_row_counts(db) {
                Ok(counts) => counts,
                Err(err) => {
                    check_issues.push(format!("row counts [error]: {err}"));
                    (Vec::new(), 0)
                }
            };
            let healthy = internal_tables_ok
                && check_issues.is_empty()
                && dropped_corrupt_runs.is_empty()
                && schema_version == SCHEMA_VERSION;

            Ok(BookHealthReport {
                healthy,
                schema_version,
                expected_schema_version: SCHEMA_VERSION,
                applied_migrations,
                internal_tables_ok,
                check_issues,
                dropped_corrupt_runs,
                table_row_counts,
                total_rows,
            })
        }
    }

    fn format_check_issues(raw: Vec<Value>) -> Vec<String> {
        raw.into_iter()
            .map(|item| {
                let table = item
                    .get("table_name")
                    .and_then(Value::as_str)
                    .unwrap_or("unknown");
                let severity = item
                    .get("severity")
                    .and_then(Value::as_str)
                    .unwrap_or("error");
                let desc = item
                    .get("description")
                    .and_then(Value::as_str)
                    .unwrap_or("integrity issue");
                format!("{table} [{severity}]: {desc}")
            })
            .collect()
    }

    fn collect_table_row_counts(db: &Database) -> Result<(Vec<(String, usize)>, usize), BookError> {
        let mut names = db.table_names();
        names.sort();
        let tx = db.begin().map_err(map_kit_err)?;
        let mut counts = Vec::with_capacity(names.len());
        let mut total_rows = 0usize;
        for name in names {
            // Unfiltered COUNT(*) (column: None) is served by survivor cardinality
            // and does not materialize rows or read payload pages.
            let rows = tx
                .aggregate(&AggregateQuery {
                    table: name.clone(),
                    filter: None,
                    group_by: Vec::new(),
                    aggregates: vec![Aggregate {
                        func: AggFunc::Count,
                        column: None,
                        alias: "row_count".to_string(),
                        distinct: false,
                    }],
                    having: None,
                })
                .map_err(map_kit_err)?;
            let n = rows
                .first()
                .and_then(|row| row.values.get("row_count"))
                .and_then(Value::as_u64)
                .ok_or_else(|| BookError::Other(format!("missing row_count for {name}")))?;
            let n = usize::try_from(n).map_err(|_| {
                BookError::Other(format!("row_count for {name} does not fit usize"))
            })?;
            total_rows = total_rows.saturating_add(n);
            counts.push((name, n));
        }
        Ok((counts, total_rows))
    }

    fn walk_dir_stats(dir: &Path) -> Result<(u64, usize, i64), BookError> {
        let mut total_bytes = 0u64;
        let mut total_files = 0usize;
        let mut max_mtime = fs::symlink_metadata(dir)
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs().min(i64::MAX as u64) as i64)
            .unwrap_or(0);

        let entries = fs::read_dir(dir).map_err(|e| BookError::Other(e.to_string()))?;
        for entry in entries {
            let entry = entry.map_err(|e| BookError::Other(e.to_string()))?;
            let path = entry.path();
            let meta = fs::symlink_metadata(&path).map_err(|e| BookError::Other(e.to_string()))?;
            if meta.file_type().is_symlink() {
                continue;
            }
            if let Ok(modified) = meta.modified() {
                if let Ok(dur) = modified.duration_since(UNIX_EPOCH) {
                    let secs = dur.as_secs().min(i64::MAX as u64) as i64;
                    if secs > max_mtime {
                        max_mtime = secs;
                    }
                }
            }
            if meta.is_dir() {
                let (b, f, m) = walk_dir_stats(&path)?;
                total_bytes = total_bytes.saturating_add(b);
                total_files = total_files.saturating_add(f);
                if m > max_mtime {
                    max_mtime = m;
                }
            } else if meta.is_file() {
                total_bytes = total_bytes.saturating_add(meta.len());
                total_files += 1;
            }
        }
        Ok((total_bytes, total_files, max_mtime))
    }

    /// Opens an encrypted backup directory read-only, verifies internal tables, checksums,
    /// schema migration history, and row counts, and closes/drops the handle cleanly without
    /// mutating the backup.
    ///
    /// `valid` requires a non-empty applied history whose versions all lie in
    /// `1..=SCHEMA_VERSION`. A newer or empty history is reported with `valid: false`.
    pub fn verify_backup(
        backup_dir: &Path,
        passphrase: &str,
    ) -> Result<BackupVerificationReport, BookError> {
        if backup_dir.as_os_str().is_empty() {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        if passphrase.is_empty() {
            return Err(BookError::WrongPassphrase);
        }
        reject_symlink_in_path(backup_dir)?;
        let meta = fs::symlink_metadata(backup_dir)
            .map_err(|e| BookError::Other(format!("backup directory unavailable: {e}")))?;
        if !meta.is_dir() {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }

        let db = Database::open_encrypted(backup_dir, passphrase).map_err(map_open_err)?;
        let result = (|| -> Result<BackupVerificationReport, BookError> {
            let internal_tables_ok = db.check_internal_tables().is_ok();
            let check_issues = format_check_issues(db.check());
            let mut applied_migrations: Vec<i64> = db
                .applied_migrations()
                .map_err(map_kit_err)?
                .into_iter()
                .map(|m| m.version)
                .collect();
            applied_migrations.sort_unstable();
            let schema_version = applied_migrations.last().copied().unwrap_or(0);
            let (table_row_counts, total_rows) = collect_table_row_counts(&db)?;
            let versions_in_range = applied_migrations
                .iter()
                .all(|version| (1..=SCHEMA_VERSION).contains(version));
            let valid = internal_tables_ok
                && check_issues.is_empty()
                && !applied_migrations.is_empty()
                && (1..=SCHEMA_VERSION).contains(&schema_version)
                && versions_in_range;
            Ok(BackupVerificationReport {
                valid,
                schema_version,
                expected_schema_version: SCHEMA_VERSION,
                applied_migrations,
                internal_tables_ok,
                check_issues,
                table_row_counts,
                total_rows,
            })
        })();

        let _ = db.close();
        drop(db);
        result
    }

    /// Lists valid encrypted book backup directories directly inside `root_dir`, rejecting path
    /// traversal and symlinks, sorted newest modified first.
    pub fn list_backups(root_dir: &Path) -> Result<Vec<BackupEntry>, BookError> {
        if root_dir.as_os_str().is_empty() {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        reject_symlink_in_path(root_dir)?;
        let meta = fs::symlink_metadata(root_dir)
            .map_err(|_| BookError::InvalidConstraint(ConstraintKind::Validation))?;
        if !meta.is_dir() {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }

        let canon_root = fs::canonicalize(root_dir).map_err(|e| BookError::Other(e.to_string()))?;
        let mut entries_out = Vec::new();
        for entry in fs::read_dir(&canon_root).map_err(|e| BookError::Other(e.to_string()))? {
            let entry = entry.map_err(|e| BookError::Other(e.to_string()))?;
            let file_name = entry.file_name();
            let name = file_name.to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let path = entry.path();
            let child_meta = match fs::symlink_metadata(&path) {
                Ok(m) => m,
                Err(_) => continue,
            };
            if !child_meta.is_dir() || child_meta.file_type().is_symlink() {
                continue;
            }
            // A valid MongrelDB Kit encrypted book backup contains `kit_schema.json`.
            let schema_marker = path.join("kit_schema.json");
            let has_schema_marker = fs::symlink_metadata(&schema_marker)
                .is_ok_and(|m| m.is_file() && !m.file_type().is_symlink());
            if !has_schema_marker {
                continue;
            }
            let (size_bytes, file_count, modified_unix_secs) = walk_dir_stats(&path)?;
            entries_out.push(BackupEntry {
                name,
                path: path.to_string_lossy().into_owned(),
                modified_unix_secs,
                size_bytes,
                file_count,
            });
        }
        entries_out.sort_by(|a, b| {
            b.modified_unix_secs
                .cmp(&a.modified_unix_secs)
                .then_with(|| b.name.cmp(&a.name))
        });
        Ok(entries_out)
    }

    /// Performs a logical passphrase rotation on a closed encrypted book directory at `source_dir`.
    ///
    /// 1. Validates `new_passphrase` (>= 8 characters) and opens `source_dir` with `old_passphrase`.
    /// 2. Requires the applied migration history to be exactly `1..=SCHEMA_VERSION` before any
    ///    staging directory is created. A mismatch returns [`BookError::Migration`].
    /// 3. Creates a sibling staging encrypted book with `new_passphrase` and full current schema.
    /// 4. Copies every table verbatim inside one atomic transaction in topological FK order,
    ///    preserving primary keys, versions, encrypted secret columns, attachments, and audit rows,
    ///    then advances all Kit sequences past copied maximum IDs.
    /// 5. Closes both handles, verifies the staging book via [`verify_backup`], and atomically
    ///    swaps staging into `source_dir` using a rollback safety copy on error.
    pub fn rekey_book(
        source_dir: &Path,
        old_passphrase: &str,
        new_passphrase: &str,
    ) -> Result<RekeyReport, BookError> {
        if source_dir.as_os_str().is_empty() {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        if old_passphrase.is_empty() {
            return Err(BookError::WrongPassphrase);
        }
        passphrase_accepted(new_passphrase, new_passphrase).map_err(BookError::Passphrase)?;
        reject_symlink_in_path(source_dir)?;
        let src_meta = fs::symlink_metadata(source_dir)
            .map_err(|e| BookError::Other(format!("source book unavailable: {e}")))?;
        if !src_meta.is_dir() {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }

        let parent_dir = canonicalize_backup_parent(source_dir)?
            .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
        let suffix = Uuid::new_v4().to_string();
        let staging_dir = parent_dir.join(format!(".caishen-rekey-staging-{suffix}"));
        let rollback_dir = parent_dir.join(format!(".caishen-rekey-rollback-{suffix}"));

        let copy_res = (|| -> Result<(usize, usize, HashMap<String, usize>), BookError> {
            let source_db =
                Database::open_encrypted(source_dir, old_passphrase).map_err(map_open_err)?;
            let copy_inner = (|| -> Result<(usize, usize, HashMap<String, usize>), BookError> {
                source_db.check_internal_tables().map_err(map_kit_err)?;
                let issues = format_check_issues(source_db.check());
                if !issues.is_empty() {
                    return Err(BookError::Other(format!(
                        "source book failed integrity check before rekey: {}",
                        issues.join("; ")
                    )));
                }

                let mut applied: Vec<i64> = source_db
                    .applied_migrations()
                    .map_err(map_kit_err)?
                    .into_iter()
                    .map(|migration| migration.version)
                    .collect();
                applied.sort_unstable();
                let expected: Vec<i64> = (1..=SCHEMA_VERSION).collect();
                if applied != expected {
                    return Err(BookError::Migration(format!(
                        "source book migration history does not match 1..={SCHEMA_VERSION}"
                    )));
                }

                let schema = book_schema();
                create_private_dir(&staging_dir)?;
                let mut staging_db =
                    Database::create_encrypted(&staging_dir, schema.clone(), new_passphrase)
                        .map_err(map_kit_err)?;
                let staging_inner =
                    (|| -> Result<(usize, usize, HashMap<String, usize>), BookError> {
                        mongreldb_kit::migrate(&mut staging_db, &migrations())
                            .map_err(map_kit_err)?;

                        let source_tables: HashSet<String> =
                            source_db.table_names().into_iter().collect();
                        let src_tx = source_db.begin().map_err(map_kit_err)?;
                        let mut dst_tx = staging_db.begin().map_err(map_kit_err)?;

                        let mut tables_copied = 0usize;
                        let mut rows_copied = 0usize;
                        let mut expected_counts: HashMap<String, usize> = HashMap::new();
                        let mut max_sequences: HashMap<String, i64> = HashMap::new();

                        for table in &schema.tables {
                            if !source_tables.contains(&table.name) {
                                expected_counts.insert(table.name.clone(), 0);
                                continue;
                            }
                            let seq_cols: Vec<(&str, &str)> = table
                                .columns
                                .iter()
                                .filter_map(|col| match &col.default {
                                    Some(DefaultKind::Sequence(seq_name)) => {
                                        Some((col.name.as_str(), seq_name.as_str()))
                                    }
                                    _ => None,
                                })
                                .collect();

                            let rows = src_tx.all_rows(&table.name).map_err(map_kit_err)?;
                            let row_count = rows.len();
                            for row in rows {
                                for &(col_name, seq_name) in &seq_cols {
                                    if let Some(id_val) = row_i64(&row, col_name) {
                                        let entry =
                                            max_sequences.entry(seq_name.to_string()).or_insert(0);
                                        if id_val > *entry {
                                            *entry = id_val;
                                        }
                                    }
                                }
                                dst_tx
                                    .insert(&table.name, row.values)
                                    .map_err(map_kit_err)?;
                            }
                            tables_copied += 1;
                            rows_copied = rows_copied.saturating_add(row_count);
                            expected_counts.insert(table.name.clone(), row_count);
                        }

                        dst_tx.commit().map_err(map_kit_err)?;
                        drop(src_tx);

                        // Advance all Kit sequences past copied max IDs so future inserts never collide.
                        for (seq_name, max_id) in max_sequences {
                            if max_id > 0 {
                                staging_db
                                    .allocate_sequence(&seq_name, max_id)
                                    .map_err(map_kit_err)?;
                            }
                        }
                        staging_db.checkpoint().map_err(map_kit_err)?;
                        Ok((tables_copied, rows_copied, expected_counts))
                    })();

                let close_staging = staging_db.close().map_err(map_kit_err);
                drop(staging_db);
                let out = staging_inner?;
                close_staging?;
                Ok(out)
            })();

            let close_src = source_db.close().map_err(map_kit_err);
            drop(source_db);
            let out = copy_inner?;
            close_src?;
            Ok(out)
        })();

        let (tables_copied, rows_copied, expected_counts) = match copy_res {
            Ok(v) => v,
            Err(err) => {
                let _ = fs::remove_dir_all(&staging_dir);
                return Err(err);
            }
        };

        // Verify staging book integrity and row count parity before touching `source_dir`.
        let verify_res = verify_backup(&staging_dir, new_passphrase);
        match verify_res {
            Ok(report) => {
                let counts_match = report.valid
                    && report.total_rows == rows_copied
                    && report.schema_version == SCHEMA_VERSION
                    && report.table_row_counts.iter().all(|(tbl, cnt)| {
                        expected_counts.get(tbl).copied().unwrap_or(0) == *cnt
                    });
                if !counts_match {
                    let _ = fs::remove_dir_all(&staging_dir);
                    return Err(BookError::Other(
                        "rekey staging verification failed row count or integrity check"
                            .to_string(),
                    ));
                }
            }
            Err(err) => {
                let _ = fs::remove_dir_all(&staging_dir);
                return Err(err);
            }
        }

        // Atomic swap with rollback safety copy.
        if let Err(err) = fs::rename(source_dir, &rollback_dir) {
            let _ = fs::remove_dir_all(&staging_dir);
            return Err(BookError::Other(format!(
                "failed to stage rollback copy during rekey: {err}"
            )));
        }
        if let Err(err) = fs::rename(&staging_dir, source_dir) {
            let _ = fs::rename(&rollback_dir, source_dir);
            let _ = fs::remove_dir_all(&staging_dir);
            return Err(BookError::Other(format!(
                "failed to swap rekeyed book into place (original restored): {err}"
            )));
        }

        // Final check on swapped destination before dropping rollback copy.
        match verify_backup(source_dir, new_passphrase) {
            Ok(final_report) if final_report.valid && final_report.total_rows == rows_copied => {
                let _ = fs::remove_dir_all(&rollback_dir);
                Ok(RekeyReport {
                    tables_copied,
                    rows_copied,
                    schema_version: SCHEMA_VERSION,
                    verified: true,
                })
            }
            Ok(_) | Err(_) => {
                let failed_swap = parent_dir.join(format!(".caishen-rekey-failed-{suffix}"));
                let _ = fs::rename(source_dir, &failed_swap);
                let _ = fs::rename(&rollback_dir, source_dir);
                let _ = fs::remove_dir_all(&failed_swap);
                Err(BookError::Other(
                    "post-swap rekey verification failed (original restored)".to_string(),
                ))
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use std::path::Path;

        use serde_json::{Map, Value};

        use super::canonicalize_backup_parent;
        use crate::schema::book_schema;
        use crate::{Book, Date, NewAccount, NewAttachment, NewPerson};

        #[test]
        fn canonicalize_backup_parent_resolves_single_component_relative_dest() {
            let cwd = std::fs::canonicalize(std::env::current_dir().unwrap()).unwrap();
            let resolved = canonicalize_backup_parent(Path::new("single-component-backup"))
                .unwrap()
                .expect("single-component relative path has empty parent -> cwd");
            assert_eq!(resolved, cwd);
        }

        #[test]
        fn collect_table_row_counts_reads_zero_attachment_payload_pages() {
            let tmp = tempfile::tempdir().unwrap();
            let path = tmp.path().join("qa-verify-count-pages");
            let passphrase = "qa-verify-count-pages-pass";
            let today = Date::from_ymd(2026, 4, 1);
            let mut book = Book::create(
                &path,
                &book_schema(),
                passphrase,
                passphrase,
                true,
                "UTC",
            )
            .unwrap();
            book.migrate().unwrap();
            book.set_today_override(Some(today));
            let owner = book
                .create_person(NewPerson {
                    legal_name: "qa-verify-count-legal".into(),
                    preferred_name: "qa-verify-count".into(),
                    kind: "adult".into(),
                    color: None,
                    relationship: None,
                })
                .unwrap();
            let account = book
                .create_account(NewAccount {
                    name: "qa-verify-count-checking".into(),
                    kind: "checking".into(),
                    subtype: None,
                    primary_owner_id: owner.id,
                    additional_owner_ids: vec![],
                    currency: "USD".into(),
                    bucket: None,
                    credit_limit: None,
                    annual_fee: None,
                    due_day: None,
                    statement_close_day: None,
                    login_url: None,
                    login_username: None,
                    notes: None,
                    secret_note: None,
                    last4: None,
                    business: Some(false),
                })
                .unwrap();
            let payload = vec![0xA5u8; 4096];
            let attachment = book
                .add_attachment(NewAttachment {
                    record_table: "account".into(),
                    record_id: account.id,
                    filename: "qa-verify-chunk.bin".into(),
                    mime_type: "application/octet-stream".into(),
                    bytes: payload,
                    notes: None,
                })
                .unwrap();
            book.checkpoint_for_backup().unwrap();
            book.close().unwrap();

            {
                let db = mongreldb_kit::Database::open_encrypted(&path, passphrase).unwrap();
                let mut tx = db.begin().unwrap();
                let mut rec = Map::new();
                rec.insert("attachment_id".to_string(), Value::from(attachment.id));
                rec.insert(
                    "bytes".to_string(),
                    Value::Array(vec![
                        Value::from(1),
                        Value::from(2),
                        Value::from(3),
                        Value::from(4),
                    ]),
                );
                tx.insert("attachment_blob", rec).unwrap();
                tx.commit().unwrap();
                db.checkpoint().unwrap();
                db.close().unwrap();
            }

            let db = mongreldb_kit::Database::open_encrypted(&path, passphrase).unwrap();
            let before_chunk = db.table_page_cache_stats("attachment_chunk").unwrap();
            let before_blob = db.table_page_cache_stats("attachment_blob").unwrap();
            let (counts, _) = super::collect_table_row_counts(&db).unwrap();
            let after_chunk = db.table_page_cache_stats("attachment_chunk").unwrap();
            let after_blob = db.table_page_cache_stats("attachment_blob").unwrap();
            let count_of = |name: &str| {
                counts
                    .iter()
                    .find(|(table, _)| table == name)
                    .map(|(_, n)| *n)
                    .unwrap_or(0)
            };
            assert_eq!(count_of("attachment_chunk"), 1);
            assert_eq!(count_of("attachment_blob"), 1);
            assert_eq!(
                after_chunk.hits - before_chunk.hits,
                0,
                "attachment_chunk page-cache hits changed"
            );
            assert_eq!(
                after_chunk.misses - before_chunk.misses,
                0,
                "attachment_chunk page-cache misses changed"
            );
            assert_eq!(after_blob.hits - before_blob.hits, 0);
            assert_eq!(after_blob.misses - before_blob.misses, 0);

            let tx = db.begin().unwrap();
            let _chunk_rows = tx.all_rows("attachment_chunk").unwrap();
            let _blob_rows = tx.all_rows("attachment_blob").unwrap();
            drop(tx);
            let read_chunk = db.table_page_cache_stats("attachment_chunk").unwrap();
            let read_blob = db.table_page_cache_stats("attachment_blob").unwrap();
            assert!(
                read_chunk.hits + read_chunk.misses > after_chunk.hits + after_chunk.misses,
                "reading attachment_chunk payloads should touch the page cache"
            );
            assert!(
                read_blob.hits + read_blob.misses > after_blob.hits + after_blob.misses,
                "reading attachment_blob payloads should touch the page cache"
            );
            db.close().unwrap();
            drop(db);

            let book = Book::open(&path, passphrase).unwrap();
            let health = book.health_check().unwrap();
            assert_eq!(book.attachment_blob_read_count(), 0);
            assert!(health
                .table_row_counts
                .iter()
                .any(|(name, n)| name == "attachment_chunk" && *n == 1));
            assert!(health
                .table_row_counts
                .iter()
                .any(|(name, n)| name == "attachment_blob" && *n == 1));
            assert_eq!(book.attachment_blob_read_count(), 0);
            book.close().unwrap();
        }
    }
}

#[cfg(feature = "engine")]
pub use engine_backup::{list_backups, rekey_book, verify_backup};
