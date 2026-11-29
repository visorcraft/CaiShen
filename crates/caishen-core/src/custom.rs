use serde::{Deserialize, Serialize};

use crate::schema::{CUSTOM_COLUMN_TYPES, REGISTER_NAMES};
use crate::time::Date;
use crate::{BookError, ConstraintKind};

/// Input for defining a new custom column on a register (`SPEC.md` section 6).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewCustomColumnDef {
    pub register: String,
    pub name: String,
    pub col_type: String,
    pub sort_order: i64,
}

/// Input for renaming or reordering a custom column definition.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateCustomColumnDef {
    pub id: i64,
    pub expected_version: i64,
    pub name: String,
    pub sort_order: i64,
}

/// Stored custom column definition row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CustomColumnDefRow {
    pub id: i64,
    pub register: String,
    pub name: String,
    pub col_type: String,
    pub sort_order: i64,
    pub version: i64,
}

/// Input for setting or clearing one custom column cell (`value_text: None` clears the cell).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetCustomColumnValue {
    pub column_def_id: i64,
    pub record_id: i64,
    pub value_text: Option<String>,
}

/// Input for setting or clearing a custom column cell with optimistic concurrency checks
/// (`SPEC.md` section 6).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetCustomColumnValueChecked {
    pub column_def_id: i64,
    pub record_id: i64,
    pub value_text: Option<String>,
    /// Optional optimistic-concurrency check on the target parent record's `version` column.
    #[serde(default, alias = "expected_version")]
    pub expected_record_version: Option<i64>,
    /// Optional optimistic-concurrency check on the custom-column cell itself:
    /// `Some(None)` expects the cell not to exist yet; `Some(Some(v))` expects version `v`.
    #[serde(default)]
    pub expected_cell_version: Option<Option<i64>>,
}

/// Stored custom column cell value row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CustomColumnValueRow {
    pub id: i64,
    pub column_def_id: i64,
    pub record_id: i64,
    pub value_text: Option<String>,
    pub version: i64,
}

/// Input for storing a binary attachment on any register record (`SPEC.md` sections 5 & 19).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewAttachment {
    pub record_table: String,
    pub record_id: i64,
    pub filename: String,
    pub mime_type: String,
    pub bytes: Vec<u8>,
    pub notes: Option<String>,
}

/// Non-blob metadata for an attachment. Listing metadata NEVER reads `attachment_blob`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AttachmentMetaRow {
    pub id: i64,
    pub record_table: String,
    pub record_id: i64,
    pub filename: String,
    pub mime_type: String,
    pub byte_len: i64,
    pub created_at: i64,
    pub notes: Option<String>,
    pub version: i64,
}

/// Full attachment payload returned only by explicit single-item reads.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AttachmentPayload {
    pub meta: AttachmentMetaRow,
    pub bytes: Vec<u8>,
}

/// Validates a single attachment filename and trims outer whitespace.
pub fn validate_attachment_filename(name: &str) -> Result<String, BookError> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.len() > 255 || trimmed.ends_with('.')
        || trimmed.contains(['/', '\\']) || name.chars().any(char::is_control)
    {
        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
    }
    Ok(trimmed.to_owned())
}

/// Validates a HTTP(S) URL and preserves its trimmed spelling.
pub fn validate_http_url(raw: &str) -> Result<String, BookError> {
    let invalid = || BookError::InvalidConstraint(ConstraintKind::Validation);
    let trimmed = raw.trim();
    let (scheme, rest) = trimmed.split_once("://").ok_or_else(invalid)?;
    if !(scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https"))
        || trimmed.chars().any(|c| c.is_whitespace() || c.is_control() || matches!(c, '<' | '>'))
    {
        return Err(invalid());
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host_port = authority.rsplit('@').next().unwrap_or("");
    let port = if let Some(bracketed) = host_port.strip_prefix('[') {
        let (host, suffix) = bracketed.split_once(']').ok_or_else(invalid)?;
        host.parse::<std::net::Ipv6Addr>().map_err(|_| invalid())?;
        if suffix.is_empty() { None } else { Some(suffix.strip_prefix(':').ok_or_else(invalid)?) }
    } else {
        let (host, port) = host_port.split_once(':').map_or((host_port, None), |(h, p)| (h, Some(p)));
        if host.is_empty() || host.contains(['[', ']']) {
            return Err(invalid());
        }
        port
    };
    if port.is_some_and(|p| !p.bytes().all(|b| b.is_ascii_digit()) || p.parse::<u16>().is_err()) {
        return Err(invalid());
    }
    Ok(trimmed.to_owned())
}

#[cfg(feature = "engine")]
pub(crate) fn optional_http_url(raw: &str) -> Result<Option<String>, BookError> {
    if raw.trim().is_empty() { Ok(None) } else { validate_http_url(raw).map(Some) }
}

/// Validates and canonicalizes a custom column value according to its declared `col_type`.
///
/// - `text`: trimmed non-empty text
/// - `money`: exact `i64` integer minor units (no floats)
/// - `date`: civil ISO date (`YYYY-MM-DD`)
/// - `url`: `http://` or `https://` URL with non-empty host and no whitespace
/// - `boolean`: `"true"` or `"false"`
pub fn validate_custom_column_value(col_type: &str, raw: &str) -> Result<String, BookError> {
    let trimmed = raw.trim();
    match col_type {
        "text" => Ok(trimmed.to_string()),
        "money" => {
            let parsed: i64 = trimmed
                .parse()
                .map_err(|_| BookError::InvalidConstraint(ConstraintKind::Validation))?;
            Ok(parsed.to_string())
        }
        "date" => {
            let parsed = Date::parse_iso(trimmed)
                .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
            Ok(parsed.to_string())
        }
        "url" => validate_http_url(raw),
        "boolean" => match trimmed {
            "true" | "false" => Ok(trimmed.to_string()),
            _ => Err(BookError::InvalidConstraint(ConstraintKind::Validation)),
        },
        _ => Err(BookError::InvalidConstraint(ConstraintKind::Validation)),
    }
}

/// Validates that `register` is a known product register name.
pub fn validate_register_name(register: &str) -> Result<String, BookError> {
    let trimmed = register.trim();
    if REGISTER_NAMES.contains(&trimmed) {
        Ok(trimmed.to_string())
    } else {
        Err(BookError::InvalidConstraint(ConstraintKind::Validation))
    }
}

/// Validates that `col_type` is one of [`CUSTOM_COLUMN_TYPES`].
pub fn validate_custom_column_type(col_type: &str) -> Result<String, BookError> {
    let trimmed = col_type.trim();
    if CUSTOM_COLUMN_TYPES.contains(&trimmed) {
        Ok(trimmed.to_string())
    } else {
        Err(BookError::InvalidConstraint(ConstraintKind::Validation))
    }
}

const B64_TABLE: &[u8; 64] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// Standard RFC 4648 base64 encoder with `=` padding (dependency-free).
pub fn encode_base64(input: &[u8]) -> String {
    if input.is_empty() {
        return String::new();
    }
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(B64_TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(B64_TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(B64_TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(B64_TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

#[inline]
fn decode_base64_byte(b: u8) -> Option<u8> {
    match b {
        b'A'..=b'Z' => Some(b - b'A'),
        b'a'..=b'z' => Some(b - b'a' + 26),
        b'0'..=b'9' => Some(b - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

/// Streaming RFC 4648 base64 decoder that appends directly into `out` without allocating an
/// intermediate whitespace-stripped buffer.
fn decode_base64_into(input: &str, out: &mut Vec<u8>) -> Result<(), BookError> {
    let mut quartet = [0u8; 4];
    let mut len = 0usize;
    let mut saw_pad = false;

    for b in input.bytes() {
        if b.is_ascii_whitespace() {
            continue;
        }
        if saw_pad {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        quartet[len] = b;
        len += 1;
        if len == 4 {
            let pad1 = quartet[2] == b'=';
            let pad2 = quartet[3] == b'=';
            if pad1 && !pad2 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let v0 = decode_base64_byte(quartet[0])
                .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?
                as u32;
            let v1 = decode_base64_byte(quartet[1])
                .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?
                as u32;
            let v2 = if pad1 {
                0
            } else {
                decode_base64_byte(quartet[2])
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?
                    as u32
            };
            let v3 = if pad2 {
                0
            } else {
                decode_base64_byte(quartet[3])
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?
                    as u32
            };
            let triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
            out.push(((triple >> 16) & 0xFF) as u8);
            if !pad1 {
                out.push(((triple >> 8) & 0xFF) as u8);
            }
            if !pad2 {
                out.push((triple & 0xFF) as u8);
            }
            if pad1 || pad2 {
                saw_pad = true;
            }
            len = 0;
        }
    }

    if len != 0 {
        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
    }
    Ok(())
}

/// Standard RFC 4648 base64 decoder (ignores ASCII whitespace, validates length and padding).
pub fn decode_base64(input: &str) -> Result<Vec<u8>, BookError> {
    let mut out = Vec::with_capacity((input.len() / 4) * 3);
    decode_base64_into(input, &mut out)?;
    Ok(out)
}

#[cfg(feature = "engine")]
mod engine_custom {
    use std::collections::HashSet;
    use std::sync::atomic::Ordering;

    use mongreldb_kit::{Expr, Literal, Query, Row, Select, Transaction};
    use serde_json::{Map, Value};

    use crate::book::map_kit_err;
    use crate::row_util::{
        clean_opt, next_version, now_unix_secs, row_i64 as get_i64, row_opt_str as get_str,
    };
    use crate::{Book, BookError, ConstraintKind, CustomColumnSessionEdit, Session};

    use super::{
        decode_base64_into, encode_base64, validate_custom_column_type,
        validate_custom_column_value, validate_register_name, AttachmentMetaRow, AttachmentPayload,
        CustomColumnDefRow, CustomColumnValueRow, NewAttachment, NewCustomColumnDef,
        SetCustomColumnValue, SetCustomColumnValueChecked, UpdateCustomColumnDef,
    };

    /// Number of nullable `Bytes` payload columns (`p0..p31`) per `attachment_chunk` row.
    const CHUNK_COLS: usize = 32;
    /// Static column names for `attachment_chunk` payload cells, avoiding `format!("p{k}")` heap
    /// allocations on every chunk read/write.
    const CHUNK_COL_NAMES: [&str; CHUNK_COLS] = [
        "p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9", "p10", "p11", "p12", "p13",
        "p14", "p15", "p16", "p17", "p18", "p19", "p20", "p21", "p22", "p23", "p24", "p25", "p26",
        "p27", "p28", "p29", "p30", "p31",
    ];
    /// Maximum raw payload bytes encoded into one `p{k}` cell (512 B raw -> 684 B base64).
    /// Across MongrelDB's 65,536-row columnar page, each column stays <= 45 MiB (< 64 MiB limit)
    /// regardless of total attachment volume.
    const CHUNK_CELL_RAW_BYTES: usize = 512;
    /// Total raw payload bytes per `attachment_chunk` row (16 KiB).
    const CHUNK_ROW_RAW_BYTES: usize = CHUNK_COLS * CHUNK_CELL_RAW_BYTES;
    /// Cumulative uncheckpointed attachment payload threshold (128 KiB) before running an
    /// immediate WAL checkpoint in `add_attachment` (keeps WAL < 256 KiB for large attachments
    /// while skipping synchronous checkpoints on small attachments until `lock`/`close`/`backup`).
    const ATTACHMENT_WAL_CHECKPOINT_THRESHOLD_BYTES: usize = 128 * 1024;

    fn build_def_row(row: &Row) -> CustomColumnDefRow {
        CustomColumnDefRow {
            id: get_i64(row, "id").unwrap_or(0),
            register: get_str(row, "register").unwrap_or_default(),
            name: get_str(row, "name").unwrap_or_default(),
            col_type: get_str(row, "col_type").unwrap_or_default(),
            sort_order: get_i64(row, "sort_order").unwrap_or(0),
            version: get_i64(row, "version").unwrap_or(1),
        }
    }

    fn build_val_row(row: &Row) -> CustomColumnValueRow {
        CustomColumnValueRow {
            id: get_i64(row, "id").unwrap_or(0),
            column_def_id: get_i64(row, "column_def_id").unwrap_or(0),
            record_id: get_i64(row, "record_id").unwrap_or(0),
            value_text: get_str(row, "value_text"),
            version: get_i64(row, "version").unwrap_or(1),
        }
    }

    fn build_att_meta_row(row: &Row) -> AttachmentMetaRow {
        AttachmentMetaRow {
            id: get_i64(row, "id").unwrap_or(0),
            record_table: get_str(row, "record_table").unwrap_or_default(),
            record_id: get_i64(row, "record_id").unwrap_or(0),
            filename: get_str(row, "filename").unwrap_or_default(),
            mime_type: get_str(row, "mime_type").unwrap_or_default(),
            byte_len: get_i64(row, "byte_len").unwrap_or(0),
            created_at: get_i64(row, "created_at").unwrap_or(0),
            notes: get_str(row, "notes"),
            version: get_i64(row, "version").unwrap_or(1),
        }
    }

    fn json_value_to_bytes(value: &Value) -> Result<Vec<u8>, BookError> {
        let arr = value
            .as_array()
            .ok_or_else(|| BookError::Other("attachment_blob.bytes is not a byte array".into()))?;
        let mut out = Vec::with_capacity(arr.len());
        for v in arr {
            let b = v
                .as_u64()
                .and_then(|n| u8::try_from(n).ok())
                .ok_or_else(|| BookError::Other("malformed byte in attachment_blob".into()))?;
            out.push(b);
        }
        Ok(out)
    }

    fn decode_chunk_cell_into(value: &Value, out: &mut Vec<u8>) -> Result<(), BookError> {
        if let Some(s) = value.as_str() {
            return decode_base64_into(s, out);
        }
        let raw_ascii = json_value_to_bytes(value)?;
        let text = std::str::from_utf8(&raw_ascii)
            .map_err(|_| BookError::Other("attachment_chunk payload is not valid UTF-8".into()))?;
        decode_base64_into(text, out)
    }

    fn select_filtered_query(table: &str, filter: Option<Expr>, limit: Option<usize>) -> Query {
        Query::Select(Select {
            table: table.to_string(),
            columns: Vec::new(),
            filter,
            order_by: Vec::new(),
            limit,
            offset: None,
        })
    }

    fn eq_text(col: &str, val: &str) -> Expr {
        Expr::Eq(
            Box::new(Expr::Column(col.to_string())),
            Box::new(Expr::Literal(Literal::Text(val.to_string()))),
        )
    }

    fn eq_int(col: &str, val: i64) -> Expr {
        Expr::Eq(
            Box::new(Expr::Column(col.to_string())),
            Box::new(Expr::Literal(Literal::Int(val))),
        )
    }

    fn chunk_rows_for_attachment_query(attachment_id: i64) -> Query {
        select_filtered_query(
            "attachment_chunk",
            Some(eq_int("attachment_id", attachment_id)),
            None,
        )
    }

    fn delete_attachment_rows_in_txn(
        tx: &mut Transaction<'_>,
        attachment_id: i64,
    ) -> Result<(), BookError> {
        if tx
            .get_by_pk("attachment_blob", &Value::from(attachment_id))
            .map_err(map_kit_err)?
            .is_some()
        {
            tx.delete("attachment_blob", &Value::from(attachment_id))
                .map_err(map_kit_err)?;
        }
        let chunk_ids: Vec<String> = tx
            .select(&chunk_rows_for_attachment_query(attachment_id))
            .map_err(map_kit_err)?
            .into_iter()
            .filter_map(|r| get_str(&r, "chunk_id"))
            .collect();
        for chunk_id in chunk_ids {
            tx.delete("attachment_chunk", &Value::from(chunk_id))
                .map_err(map_kit_err)?;
        }
        tx.delete("attachment_meta", &Value::from(attachment_id))
            .map_err(map_kit_err)?;
        Ok(())
    }

    /// Deletes all attachment rows (`attachment_meta`, `attachment_blob`, `attachment_chunk`) and
    /// `custom_column_value` cells attached to `(record_table, record_id)` inside an open Kit
    /// transaction. Does not commit `tx`.
    pub(crate) fn delete_record_sidecars_in_txn(
        tx: &mut Transaction<'_>,
        record_table: &str,
        record_id: i64,
    ) -> Result<bool, BookError> {
        let att_filter = Expr::And(vec![
            eq_text("record_table", record_table),
            eq_int("record_id", record_id),
        ]);
        let att_ids: Vec<i64> = tx
            .select(&select_filtered_query(
                "attachment_meta",
                Some(att_filter),
                None,
            ))
            .map_err(map_kit_err)?
            .into_iter()
            .filter_map(|r| get_i64(&r, "id"))
            .collect();

        let deleted_any_attachment = !att_ids.is_empty();
        for att_id in att_ids {
            delete_attachment_rows_in_txn(tx, att_id)?;
        }

        let def_ids: HashSet<i64> = tx
            .select(&select_filtered_query(
                "custom_column_def",
                Some(eq_text("register", record_table)),
                None,
            ))
            .map_err(map_kit_err)?
            .into_iter()
            .filter_map(|r| get_i64(&r, "id"))
            .collect();
        if !def_ids.is_empty() {
            let val_ids: Vec<i64> = tx
                .select(&select_filtered_query(
                    "custom_column_value",
                    Some(eq_int("record_id", record_id)),
                    None,
                ))
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| get_i64(r, "column_def_id").is_some_and(|did| def_ids.contains(&did)))
                .filter_map(|r| get_i64(&r, "id"))
                .collect();
            for vid in val_ids {
                tx.delete("custom_column_value", &Value::from(vid))
                    .map_err(map_kit_err)?;
            }
        }

        Ok(deleted_any_attachment)
    }

    /// Restores a custom column cell for `(column_def_id, record_id)` inside an open transaction
    /// during [`Book::undo_last`]. Does not commit `tx`.
    pub(crate) fn restore_custom_column_value_in_txn(
        tx: &mut Transaction<'_>,
        column_def_id: i64,
        record_id: i64,
        previous_value: Option<&str>,
    ) -> Result<(), BookError> {
        let cell_filter = Expr::And(vec![
            eq_int("column_def_id", column_def_id),
            eq_int("record_id", record_id),
        ]);
        let existing = tx
            .select(&select_filtered_query(
                "custom_column_value",
                Some(cell_filter),
                Some(1),
            ))
            .map_err(map_kit_err)?
            .into_iter()
            .next();

        match previous_value {
            None => {
                if let Some(prev) = existing {
                    if let Some(prev_id) = get_i64(&prev, "id") {
                        tx.delete("custom_column_value", &Value::from(prev_id))
                            .map_err(map_kit_err)?;
                    }
                }
            }
            Some(val) => {
                if let Some(prev) = existing {
                    let prev_id = get_i64(&prev, "id")
                        .ok_or_else(|| BookError::Other("custom_column_value.id missing".into()))?;
                    let next_ver = next_version(get_i64(&prev, "version").unwrap_or(1))?;
                    let mut patch = Map::new();
                    patch.insert("value_text".to_string(), Value::from(val));
                    patch.insert("version".to_string(), Value::from(next_ver));
                    tx.update("custom_column_value", &Value::from(prev_id), patch)
                        .map_err(map_kit_err)?;
                } else {
                    let mut rec = Map::new();
                    rec.insert("column_def_id".to_string(), Value::from(column_def_id));
                    rec.insert("record_id".to_string(), Value::from(record_id));
                    rec.insert("value_text".to_string(), Value::from(val));
                    rec.insert("version".to_string(), Value::from(1));
                    tx.insert("custom_column_value", rec).map_err(map_kit_err)?;
                }
            }
        }
        Ok(())
    }

    /// Lists custom column definitions inside an open read transaction.
    pub(crate) fn list_custom_column_defs_in_txn(
        tx: &Transaction<'_>,
        filter_reg: Option<&str>,
    ) -> Result<Vec<CustomColumnDefRow>, BookError> {
        let rows = match filter_reg {
            Some(reg) => tx
                .select(&select_filtered_query(
                    "custom_column_def",
                    Some(eq_text("register", reg)),
                    None,
                ))
                .map_err(map_kit_err)?,
            None => tx.all_rows("custom_column_def").map_err(map_kit_err)?,
        };
        let mut out: Vec<CustomColumnDefRow> = rows.iter().map(build_def_row).collect();
        out.sort_by(|a, b| {
            (&a.register, a.sort_order, &a.name, a.id).cmp(&(
                &b.register,
                b.sort_order,
                &b.name,
                b.id,
            ))
        });
        Ok(out)
    }

    /// Lists custom column values for an already-resolved set of definition IDs inside an open
    /// read transaction.
    pub(crate) fn list_custom_column_values_for_defs_in_txn(
        tx: &Transaction<'_>,
        def_ids: &HashSet<i64>,
        record_id: Option<i64>,
    ) -> Result<Vec<CustomColumnValueRow>, BookError> {
        if def_ids.is_empty() {
            return Ok(Vec::new());
        }
        let val_rows = match record_id {
            Some(rid) => tx
                .select(&select_filtered_query(
                    "custom_column_value",
                    Some(eq_int("record_id", rid)),
                    None,
                ))
                .map_err(map_kit_err)?,
            None => tx.all_rows("custom_column_value").map_err(map_kit_err)?,
        };
        let mut out = Vec::new();
        for row in val_rows {
            if !get_i64(&row, "column_def_id").is_some_and(|did| def_ids.contains(&did)) {
                continue;
            }
            out.push(build_val_row(&row));
        }
        out.sort_by_key(|v| (v.record_id, v.column_def_id, v.id));
        Ok(out)
    }

    impl Book {
        /// Lists custom column definitions, optionally filtered by `register`.
        pub fn list_custom_column_defs(
            &self,
            register: Option<&str>,
        ) -> Result<Vec<CustomColumnDefRow>, BookError> {
            let filter_reg = match register {
                Some(r) => Some(validate_register_name(r)?),
                None => None,
            };
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let tx = db.begin().map_err(map_kit_err)?;
            list_custom_column_defs_in_txn(&tx, filter_reg.as_deref())
        }

        /// Creates a new custom column definition on a register without altering any register table.
        pub fn create_custom_column_def(
            &mut self,
            input: NewCustomColumnDef,
        ) -> Result<CustomColumnDefRow, BookError> {
            let register = validate_register_name(&input.register)?;
            let name = input.name.trim();
            if name.is_empty() || input.sort_order < 0 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let col_type = validate_custom_column_type(&input.col_type)?;

            let _write_guard = self.backup_gate.enter_write();
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let mut rec = Map::new();
            rec.insert("register".to_string(), Value::from(register));
            rec.insert("name".to_string(), Value::from(name));
            rec.insert("col_type".to_string(), Value::from(col_type));
            rec.insert("sort_order".to_string(), Value::from(input.sort_order));
            rec.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("custom_column_def", rec).map_err(map_kit_err)?;
            let out = build_def_row(&inserted);
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Renames or reorders a custom column definition with optimistic concurrency.
        pub fn update_custom_column_def(
            &mut self,
            input: UpdateCustomColumnDef,
        ) -> Result<CustomColumnDefRow, BookError> {
            let name = input.name.trim();
            if name.is_empty() || input.sort_order < 0 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let existing = tx
                .get_by_pk("custom_column_def", &Value::from(input.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| {
                    BookError::Other(format!("custom_column_def {} not found", input.id))
                })?;
            let current_version = get_i64(&existing, "version").unwrap_or(1);
            if current_version != input.expected_version {
                return Err(BookError::Conflict);
            }

            let next_ver = next_version(current_version)?;
            let mut patch = Map::new();
            patch.insert("name".to_string(), Value::from(name));
            patch.insert("sort_order".to_string(), Value::from(input.sort_order));
            patch.insert("version".to_string(), Value::from(next_ver));

            let updated = tx
                .update("custom_column_def", &Value::from(input.id), patch)
                .map_err(map_kit_err)?;
            let out = build_def_row(&updated);
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Deletes a custom column definition and all of its stored cell values in one transaction.
        pub fn delete_custom_column_def(&mut self, id: i64) -> Result<(), BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let value_ids: Vec<i64> = tx
                .select(&select_filtered_query(
                    "custom_column_value",
                    Some(eq_int("column_def_id", id)),
                    None,
                ))
                .map_err(map_kit_err)?
                .into_iter()
                .filter_map(|r| get_i64(&r, "id"))
                .collect();
            for vid in value_ids {
                tx.delete("custom_column_value", &Value::from(vid))
                    .map_err(map_kit_err)?;
            }
            tx.delete("custom_column_def", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Lists stored custom column values for a register, optionally filtered to one `record_id`.
        pub fn list_custom_column_values(
            &self,
            register: &str,
            record_id: Option<i64>,
        ) -> Result<Vec<CustomColumnValueRow>, BookError> {
            let reg = validate_register_name(register)?;
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let tx = db.begin().map_err(map_kit_err)?;
            let def_ids: HashSet<i64> = tx
                .select(&select_filtered_query(
                    "custom_column_def",
                    Some(eq_text("register", &reg)),
                    None,
                ))
                .map_err(map_kit_err)?
                .into_iter()
                .filter_map(|r| get_i64(&r, "id"))
                .collect();
            list_custom_column_values_for_defs_in_txn(&tx, &def_ids, record_id)
        }

        /// Sets or clears a typed custom column value cell.
        ///
        /// Passing `None` or whitespace clears (deletes) the cell row and returns `Ok(None)`.
        pub fn set_custom_column_value(
            &mut self,
            input: SetCustomColumnValue,
        ) -> Result<Option<CustomColumnValueRow>, BookError> {
            self.set_custom_column_value_checked(
                SetCustomColumnValueChecked {
                    column_def_id: input.column_def_id,
                    record_id: input.record_id,
                    value_text: input.value_text,
                    expected_record_version: None,
                    expected_cell_version: None,
                },
                None,
            )
        }

        /// Sets or clears a typed custom column value cell with optional optimistic-concurrency
        /// checks on the parent record and/or cell, and optional [`Session`] undo recording.
        ///
        /// Passing `None` or whitespace clears (deletes) the cell row and returns `Ok(None)`.
        pub fn set_custom_column_value_checked(
            &mut self,
            input: SetCustomColumnValueChecked,
            session: Option<&Session>,
        ) -> Result<Option<CustomColumnValueRow>, BookError> {
            if input.record_id <= 0 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let def_row = tx
                .get_by_pk("custom_column_def", &Value::from(input.column_def_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
            let register = get_str(&def_row, "register").unwrap_or_default();
            let col_type = get_str(&def_row, "col_type").unwrap_or_default();

            let parent_row = tx
                .get_by_pk(&register, &Value::from(input.record_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
            let parent_version = get_i64(&parent_row, "version");
            if let Some(expected_ver) = input.expected_record_version {
                match parent_version {
                    Some(actual) if actual == expected_ver => {}
                    Some(_) => return Err(BookError::Conflict),
                    None => return Err(BookError::InvalidConstraint(ConstraintKind::Validation)),
                }
            }

            let cell_filter = Expr::And(vec![
                eq_int("column_def_id", input.column_def_id),
                eq_int("record_id", input.record_id),
            ]);
            let existing = tx
                .select(&select_filtered_query(
                    "custom_column_value",
                    Some(cell_filter),
                    Some(1),
                ))
                .map_err(map_kit_err)?
                .into_iter()
                .next();
            let existing_cell_version = existing.as_ref().and_then(|r| get_i64(r, "version"));
            if let Some(expected_cell) = input.expected_cell_version {
                if existing_cell_version != expected_cell {
                    return Err(BookError::Conflict);
                }
            }
            let previous_value = existing.as_ref().and_then(|r| get_str(r, "value_text"));

            let cleaned = clean_opt(input.value_text);
            let out = if let Some(raw) = cleaned {
                let canonical = validate_custom_column_value(&col_type, &raw)?;
                let saved = if let Some(prev) = existing {
                    let prev_id = get_i64(&prev, "id").ok_or_else(|| {
                        BookError::Other("custom_column_value.id missing".into())
                    })?;
                    let next_ver = next_version(get_i64(&prev, "version").unwrap_or(1))?;
                    let mut patch = Map::new();
                    patch.insert("value_text".to_string(), Value::from(canonical));
                    patch.insert("version".to_string(), Value::from(next_ver));
                    tx.update("custom_column_value", &Value::from(prev_id), patch)
                        .map_err(map_kit_err)?
                } else {
                    let mut rec = Map::new();
                    rec.insert("column_def_id".to_string(), Value::from(input.column_def_id));
                    rec.insert("record_id".to_string(), Value::from(input.record_id));
                    rec.insert("value_text".to_string(), Value::from(canonical));
                    rec.insert("version".to_string(), Value::from(1));
                    tx.insert("custom_column_value", rec).map_err(map_kit_err)?
                };
                Some(build_val_row(&saved))
            } else {
                if let Some(prev) = existing {
                    if let Some(prev_id) = get_i64(&prev, "id") {
                        tx.delete("custom_column_value", &Value::from(prev_id))
                            .map_err(map_kit_err)?;
                    }
                }
                None
            };

            let should_bump_parent = parent_version.is_some()
                && (input.expected_record_version.is_some()
                    || (session.is_some() && register == "account"));
            let bumped_versions = if should_bump_parent {
                let prev_ver = parent_version.expect("parent version present");
                let next_ver = next_version(prev_ver)?;
                let mut patch = Map::new();
                patch.insert("version".to_string(), Value::from(next_ver));
                tx.update(&register, &Value::from(input.record_id), patch)
                    .map_err(map_kit_err)?;
                Some((prev_ver, next_ver))
            } else {
                None
            };

            tx.commit().map_err(map_kit_err)?;

            if let (Some(s), Some((prev_ver, next_ver))) = (session, bumped_versions) {
                if register == "account" {
                    s.note_custom_column_edit(CustomColumnSessionEdit {
                        account_id: input.record_id,
                        previous_version: prev_ver,
                        written_version: next_ver,
                        column_def_id: input.column_def_id,
                        previous_value,
                    });
                }
            }
            Ok(out)
        }

        /// Lists attachment metadata rows without ever touching `attachment_blob`.
        pub fn list_attachments_meta(
            &self,
            record_table: Option<&str>,
            record_id: Option<i64>,
        ) -> Result<Vec<AttachmentMetaRow>, BookError> {
            let filter_table = match record_table {
                Some(t) => Some(validate_register_name(t)?),
                None => None,
            };
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let tx = db.begin().map_err(map_kit_err)?;
            let rows = match (filter_table.as_deref(), record_id) {
                (Some(t), Some(rid)) => tx
                    .select(&select_filtered_query(
                        "attachment_meta",
                        Some(Expr::And(vec![
                            eq_text("record_table", t),
                            eq_int("record_id", rid),
                        ])),
                        None,
                    ))
                    .map_err(map_kit_err)?,
                (Some(t), None) => tx
                    .select(&select_filtered_query(
                        "attachment_meta",
                        Some(eq_text("record_table", t)),
                        None,
                    ))
                    .map_err(map_kit_err)?,
                (None, Some(rid)) => tx
                    .select(&select_filtered_query(
                        "attachment_meta",
                        Some(eq_int("record_id", rid)),
                        None,
                    ))
                    .map_err(map_kit_err)?,
                (None, None) => tx.all_rows("attachment_meta").map_err(map_kit_err)?,
            };
            let mut out: Vec<AttachmentMetaRow> = rows.iter().map(build_att_meta_row).collect();
            out.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| b.id.cmp(&a.id)));
            Ok(out)
        }

        /// Stores attachment metadata and binary payload atomically across `attachment_meta` and
        /// `attachment_chunk`, verifying the parent record exists. Defers WAL checkpointing for
        /// small attachments until clean `lock`/`close`/`checkpoint_for_backup`, and checkpoints
        /// immediately once cumulative uncheckpointed attachment bytes reach 128 KiB.
        pub fn add_attachment(
            &mut self,
            input: NewAttachment,
        ) -> Result<AttachmentMetaRow, BookError> {
            self.add_attachment_shared(input)
        }

        /// Concurrent `&self` variant of [`Book::add_attachment`] coordinated through
        /// [`BackupGate`] so callers (desktop/host) do not need an exclusive write lock across
        /// attachment writes or WAL checkpoints.
        pub fn add_attachment_shared(
            &self,
            input: NewAttachment,
        ) -> Result<AttachmentMetaRow, BookError> {
            let record_table = validate_register_name(&input.record_table)?;
            let filename = super::validate_attachment_filename(&input.filename)?;
            let mime_type = input.mime_type.trim();
            if input.record_id <= 0 || mime_type.is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let payload_len = input.bytes.len();
            let byte_len = i64::try_from(payload_len)
                .map_err(|_| BookError::InvalidConstraint(ConstraintKind::Validation))?;

            let (meta, should_checkpoint) = {
                let _write_guard = self.backup_gate.enter_write();
                let db = self.db.as_ref().ok_or(BookError::Locked)?;
                let mut tx = db.begin().map_err(map_kit_err)?;

                // Verify target parent record exists before inserting polymorphic attachment metadata.
                if tx
                    .get_by_pk(&record_table, &Value::from(input.record_id))
                    .map_err(map_kit_err)?
                    .is_none()
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }

                let mut meta_rec = Map::new();
                meta_rec.insert("record_table".to_string(), Value::from(record_table));
                meta_rec.insert("record_id".to_string(), Value::from(input.record_id));
                meta_rec.insert("filename".to_string(), Value::from(filename));
                meta_rec.insert("mime_type".to_string(), Value::from(mime_type));
                meta_rec.insert("byte_len".to_string(), Value::from(byte_len));
                meta_rec.insert("created_at".to_string(), Value::from(now_unix_secs()));
                meta_rec.insert(
                    "notes".to_string(),
                    clean_opt(input.notes).map_or(Value::Null, Value::from),
                );
                meta_rec.insert("version".to_string(), Value::from(1));

                let inserted_meta = tx.insert("attachment_meta", meta_rec).map_err(map_kit_err)?;
                let meta = build_att_meta_row(&inserted_meta);

                for (chunk_idx, row_slice) in input.bytes.chunks(CHUNK_ROW_RAW_BYTES).enumerate() {
                    let mut chunk_rec = Map::new();
                    chunk_rec.insert("attachment_id".to_string(), Value::from(meta.id));
                    chunk_rec.insert("chunk_index".to_string(), Value::from(chunk_idx as i64));
                    for (col_idx, cell_slice) in row_slice.chunks(CHUNK_CELL_RAW_BYTES).enumerate() {
                        chunk_rec.insert(
                            CHUNK_COL_NAMES[col_idx].to_string(),
                            Value::String(encode_base64(cell_slice)),
                        );
                    }
                    tx.insert("attachment_chunk", chunk_rec)
                        .map_err(map_kit_err)?;
                }

                tx.commit().map_err(map_kit_err)?;
                self.attachments_dirty_wal.store(true, Ordering::Release);
                let dirty_bytes = self
                    .attachments_dirty_wal_bytes
                    .fetch_add(payload_len, Ordering::AcqRel)
                    .saturating_add(payload_len);
                (
                    meta,
                    dirty_bytes >= ATTACHMENT_WAL_CHECKPOINT_THRESHOLD_BYTES,
                )
            };

            if should_checkpoint {
                // Flush large attachment payloads out of the shared WAL into SSTables so the WAL
                // stays bounded (< 256 KiB) and clean reopens never replay large attachment chunks.
                let _backup_guard = self.backup_gate.enter_backup();
                if let Some(db) = self.db.as_ref() {
                    db.checkpoint().map_err(map_kit_err)?;
                    self.attachments_dirty_wal.store(false, Ordering::Release);
                    self.attachments_dirty_wal_bytes.store(0, Ordering::Release);
                }
            }
            Ok(meta)
        }

        /// Fetches one `attachment_meta` row by primary key.
        ///
        /// Never reads `attachment_blob` or `attachment_chunk` and does not increment
        /// the blob-read instrumentation counter.
        pub fn get_attachment_meta(
            &self,
            attachment_id: i64,
        ) -> Result<AttachmentMetaRow, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let tx = db.begin().map_err(map_kit_err)?;
            let meta_row = tx
                .get_by_pk("attachment_meta", &Value::from(attachment_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| {
                    BookError::Other(format!("attachment_meta {attachment_id} not found"))
                })?;
            Ok(build_att_meta_row(&meta_row))
        }

        /// Reads one attachment's raw bytes from `attachment_blob` (legacy v14) or
        /// `attachment_chunk` (v16) and increments the blob-read instrumentation counter.
        pub fn read_attachment_bytes(
            &self,
            attachment_id: i64,
        ) -> Result<AttachmentPayload, BookError> {
            self.read_attachment_bytes_inner(attachment_id, None)
        }

        /// Reads one attachment's raw bytes, refusing with
        /// [`BookError::InvalidConstraint`] when `attachment_meta.byte_len` or a legacy
        /// `attachment_blob` exceeds `max_bytes`. The metadata cap is checked before any
        /// payload query and before the blob-read counter increments.
        pub fn read_attachment_bytes_bounded(
            &self,
            attachment_id: i64,
            max_bytes: usize,
        ) -> Result<AttachmentPayload, BookError> {
            self.read_attachment_bytes_inner(attachment_id, Some(max_bytes))
        }

        /// Shared payload read for [`Book::read_attachment_bytes`] (`max_bytes` is `None`)
        /// and [`Book::read_attachment_bytes_bounded`] (`max_bytes` is `Some`).
        fn read_attachment_bytes_inner(
            &self,
            attachment_id: i64,
            max_bytes: Option<usize>,
        ) -> Result<AttachmentPayload, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let tx = db.begin().map_err(map_kit_err)?;
            let meta_row = tx
                .get_by_pk("attachment_meta", &Value::from(attachment_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| {
                    BookError::Other(format!("attachment_meta {attachment_id} not found"))
                })?;
            let meta = build_att_meta_row(&meta_row);
            let expected_len = usize::try_from(meta.byte_len)
                .map_err(|_| BookError::Other("negative attachment_meta.byte_len".into()))?;
            // Reject an over-cap payload from metadata alone, before the blob-read
            // counter or any `attachment_blob` / `attachment_chunk` query.
            if max_bytes.is_some_and(|cap| expected_len > cap) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            self.attachment_blob_reads.fetch_add(1, Ordering::Relaxed);
            if let Some(blob_row) = tx
                .get_by_pk("attachment_blob", &Value::from(attachment_id))
                .map_err(map_kit_err)?
            {
                let bytes_val = blob_row
                    .values
                    .get("bytes")
                    .ok_or_else(|| BookError::Other("attachment_blob.bytes missing".into()))?;
                let bytes = json_value_to_bytes(bytes_val)?;
                if max_bytes.is_some_and(|cap| bytes.len() > cap) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                return Ok(AttachmentPayload { meta, bytes });
            }

            let mut chunk_rows = tx
                .select(&chunk_rows_for_attachment_query(attachment_id))
                .map_err(map_kit_err)?;
            if chunk_rows.is_empty() && expected_len > 0 {
                return Err(BookError::Other(format!(
                    "attachment payload {attachment_id} not found"
                )));
            }
            chunk_rows.sort_by_key(|r| get_i64(r, "chunk_index").unwrap_or(0));

            let mut bytes = Vec::with_capacity(expected_len);
            for row in &chunk_rows {
                for &key in &CHUNK_COL_NAMES {
                    match row.values.get(key) {
                        Some(Value::Null) | None => break,
                        Some(val) => decode_chunk_cell_into(val, &mut bytes)?,
                    }
                }
            }
            if bytes.len() != expected_len {
                return Err(BookError::Other(format!(
                    "attachment {attachment_id} byte length mismatch: expected {expected_len}, got {}",
                    bytes.len()
                )));
            }
            Ok(AttachmentPayload { meta, bytes })
        }

        /// Deletes an attachment's payload rows (`attachment_blob` / `attachment_chunk`) and
        /// metadata row atomically in one transaction under [`BackupGate`].
        pub fn delete_attachment(&mut self, attachment_id: i64) -> Result<(), BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            delete_attachment_rows_in_txn(&mut tx, attachment_id)?;
            tx.commit().map_err(map_kit_err)?;
            self.attachments_dirty_wal.store(true, Ordering::Release);
            Ok(())
        }

        /// Updates an attachment's `filename` and/or `notes` metadata without touching its binary
        /// payload (`attachment_blob` / `attachment_chunk`).
        pub fn update_attachment_meta(
            &mut self,
            id: i64,
            filename: Option<String>,
            notes: crate::Patch<String>,
        ) -> Result<AttachmentMetaRow, BookError> {
            let clean_filename = filename.as_deref().map(super::validate_attachment_filename).transpose()?;
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let existing = tx
                .get_by_pk("attachment_meta", &Value::from(id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("attachment_meta {id} not found")))?;
            let current_version = get_i64(&existing, "version").unwrap_or(1);
            let next_ver = next_version(current_version)?;

            let mut patch = Map::new();
            if let Some(name) = clean_filename {
                patch.insert("filename".to_string(), Value::from(name));
            }
            match notes {
                crate::Patch::Keep => {}
                crate::Patch::Clear => {
                    patch.insert("notes".to_string(), Value::Null);
                }
                crate::Patch::Set(val) => {
                    patch.insert(
                        "notes".to_string(),
                        clean_opt(Some(val)).map_or(Value::Null, Value::from),
                    );
                }
            }
            patch.insert("version".to_string(), Value::from(next_ver));
            let updated = tx
                .update("attachment_meta", &Value::from(id), patch)
                .map_err(map_kit_err)?;
            let out = build_att_meta_row(&updated);
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }
    }
}

#[cfg(feature = "engine")]
pub(crate) use engine_custom::{
    delete_record_sidecars_in_txn, list_custom_column_defs_in_txn,
    list_custom_column_values_for_defs_in_txn, restore_custom_column_value_in_txn,
};
