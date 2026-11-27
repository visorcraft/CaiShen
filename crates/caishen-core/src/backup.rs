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

/// Total number of MCP tools exposed by `caishen-mcp` (verified by `caishen-mcp` tests).
pub const MCP_TOOL_COUNT: usize = 169;

/// Total number of MCP resources exposed by `caishen-mcp` (verified by `caishen-mcp` tests).
pub const MCP_RESOURCE_COUNT: usize = 12;

/// Total number of MCP prompts exposed by `caishen-mcp` (verified by `caishen-mcp` tests).
pub const MCP_PROMPT_COUNT: usize = 5;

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
pub fn escape_csv_field(field: &str) -> String {
    if field.contains([',', '"', '\n', '\r']) {
        let mut out = String::with_capacity(field.len() + 2);
        push_csv_field(&mut out, field);
        out
    } else {
        field.to_string()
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

    use serde_json::Value;

    use crate::book::map_kit_err;
    use crate::custom::{
        list_custom_column_defs_in_txn, list_custom_column_values_for_defs_in_txn,
    };
    use crate::row_util::row_i64;
    use crate::schema::{book_schema, is_secret_column, REGISTER_NAMES};
    use crate::{Book, BookError, ConstraintKind};

    use super::{push_csv_field, BackupGate, BackupReport};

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

    fn copy_dir_filtered(
        src_root: &Path,
        src_dir: &Path,
        dst_dir: &Path,
        report: &mut BackupReport,
    ) -> Result<(), BookError> {
        fs::create_dir_all(dst_dir).map_err(|e| BookError::Other(e.to_string()))?;
        let entries = fs::read_dir(src_dir).map_err(|e| BookError::Other(e.to_string()))?;
        for entry in entries {
            let entry = entry.map_err(|e| BookError::Other(e.to_string()))?;
            let src_path = entry.path();
            let file_name = entry.file_name();
            let name_str = file_name.to_string_lossy();
            let rel_path = src_path
                .strip_prefix(src_root)
                .unwrap_or(src_path.as_path());
            if is_excluded_backup_entry(rel_path, &name_str) {
                continue;
            }
            let meta = fs::symlink_metadata(&src_path).map_err(|e| BookError::Other(e.to_string()))?;
            if meta.file_type().is_symlink() {
                continue;
            }
            let dst_path = dst_dir.join(&file_name);
            if meta.is_dir() {
                copy_dir_filtered(src_root, &src_path, &dst_path, report)?;
            } else if meta.is_file() {
                let bytes = fs::copy(&src_path, &dst_path)
                    .map_err(|e| BookError::Other(e.to_string()))?;
                report.files_copied += 1;
                report.bytes_copied = report.bytes_copied.saturating_add(bytes);
            }
        }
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
            Some(Value::String(s)) => push_csv_field(out, s),
            Some(other) => {
                let s = other.to_string();
                push_csv_field(out, &s);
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
            match fs::create_dir(dest) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                Err(e) => return Err(BookError::Other(e.to_string())),
            }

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
                    push_csv_field(&mut csv, &def.name);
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
                    push_csv_field(&mut csv, cell);
                }
                csv.push('\n');
            }

            Ok(csv)
        }
    }

    #[cfg(test)]
    mod tests {
        use super::canonicalize_backup_parent;
        use std::path::Path;

        #[test]
        fn canonicalize_backup_parent_resolves_single_component_relative_dest() {
            let cwd = std::fs::canonicalize(std::env::current_dir().unwrap()).unwrap();
            let resolved = canonicalize_backup_parent(Path::new("single-component-backup"))
                .unwrap()
                .expect("single-component relative path has empty parent -> cwd");
            assert_eq!(resolved, cwd);
        }
    }
}
