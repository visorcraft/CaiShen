use std::borrow::Cow;
use std::collections::HashMap;
use std::time::{SystemTime, UNIX_EPOCH};

use mongreldb_kit::{Row, Transaction};
use serde_json::{Map, Value};

use crate::book::map_kit_err;
use crate::money::MoneyError;
use crate::time::Date;
use crate::BookError;

/// Borrows a string column value from a Kit row without allocating.
#[inline]
pub(crate) fn row_str<'a>(row: &'a Row, col: &str) -> Option<&'a str> {
    row.values.get(col).and_then(Value::as_str)
}

/// Extracts an owned `Option<String>` column value from a Kit row.
#[inline]
pub(crate) fn row_opt_str(row: &Row, col: &str) -> Option<String> {
    row_str(row, col).map(ToOwned::to_owned)
}

/// Extracts a string column value from a Kit row, defaulting to empty string if missing or null.
#[inline]
pub(crate) fn row_str_or_empty(row: &Row, col: &str) -> String {
    row_str(row, col).unwrap_or_default().to_string()
}

/// Extracts a required borrowed string column from a Kit row, returning a structured error if missing.
#[inline]
pub(crate) fn row_req_str<'a>(row: &'a Row, table: &str, col: &str) -> Result<&'a str, BookError> {
    row_str(row, col).ok_or_else(|| BookError::Other(format!("{table}.{col} missing")))
}

/// Returns `true` when `col` holds a non-empty string value, without copying the string to the heap.
///
/// Preferred for computing `has_*` flags on encrypted secret columns so decrypted secrets are never
/// unnecessarily cloned into temporary `String`s.
#[inline]
pub(crate) fn row_has_nonempty_str(row: &Row, col: &str) -> bool {
    row_str(row, col).is_some_and(|s| !s.is_empty())
}

/// Extracts an `Option<i64>` column value from a Kit row.
#[inline]
pub(crate) fn row_i64(row: &Row, col: &str) -> Option<i64> {
    row.values.get(col).and_then(Value::as_i64)
}

/// Extracts a required `i64` column value from a Kit row, returning a structured error if missing.
#[inline]
pub(crate) fn row_req_i64(row: &Row, table: &str, col: &str) -> Result<i64, BookError> {
    row_i64(row, col).ok_or_else(|| BookError::Other(format!("{table}.{col} missing")))
}

/// Extracts an `Option<bool>` column value from a Kit row.
#[inline]
pub(crate) fn row_opt_bool(row: &Row, col: &str) -> Option<bool> {
    row.values.get(col).and_then(Value::as_bool)
}

/// Extracts a `bool` column value from a Kit row, defaulting to `false`.
#[inline]
pub(crate) fn row_bool(row: &Row, col: &str) -> bool {
    row_opt_bool(row, col).unwrap_or(false)
}

/// Extracts a `bool` column value from a Kit row, defaulting to `default`.
#[inline]
pub(crate) fn row_bool_or(row: &Row, col: &str, default: bool) -> bool {
    row_opt_bool(row, col).unwrap_or(default)
}

/// Extracts an optional civil ISO date (`YYYY-MM-DD`) column, returning `None` if absent or malformed.
#[inline]
pub(crate) fn row_opt_date(row: &Row, col: &str) -> Option<Date> {
    row_str(row, col).and_then(Date::parse_iso)
}

/// Strictly parses an optional civil ISO date (`YYYY-MM-DD`) column, returning an error on
/// non-null malformed or non-string values.
pub(crate) fn row_parse_date(row: &Row, col: &str) -> Result<Option<Date>, BookError> {
    match row.values.get(col) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Date::parse_iso(s)
            .map(Some)
            .ok_or_else(|| BookError::Other(format!("invalid date in column {col}: {s}"))),
        _ => Err(BookError::Other(format!("non-string date in column {col}"))),
    }
}

/// Trims an optional owned string, converting blank strings to `None`.
pub(crate) fn clean_opt(value: Option<String>) -> Option<String> {
    value.and_then(|s| {
        let trimmed = s.trim();
        if trimmed.is_empty() {
            None
        } else if trimmed.len() == s.len() {
            Some(s)
        } else {
            Some(trimmed.to_string())
        }
    })
}

/// Trims an optional borrowed string slice, converting blank strings to `None`.
pub(crate) fn clean_opt_ref(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
}

/// Extracts the last 4 non-whitespace Unicode characters of `raw`, returning `None` if blank.
pub(crate) fn derive_last4(raw: &str) -> Option<String> {
    let mut rev_chars = ['\0'; 4];
    let mut count = 0usize;
    for ch in raw.chars().rev().filter(|c| !c.is_whitespace()) {
        rev_chars[count] = ch;
        count += 1;
        if count == 4 {
            break;
        }
    }
    if count == 0 {
        return None;
    }
    let mut out = String::with_capacity(count * 4);
    for ch in rev_chars[..count].iter().rev() {
        out.push(*ch);
    }
    Some(out)
}

/// Inserts a trimmed optional string into a Kit JSON row map (`Value::Null` when blank/absent).
pub(crate) fn put_opt_str(map: &mut Map<String, Value>, key: &str, value: Option<String>) {
    match clean_opt(value) {
        Some(v) => {
            map.insert(key.to_string(), Value::from(v));
        }
        None => {
            map.insert(key.to_string(), Value::Null);
        }
    }
}

/// Inserts an optional `i64` into a Kit JSON row map (`Value::Null` when absent).
pub(crate) fn put_opt_i64(map: &mut Map<String, Value>, key: &str, value: Option<i64>) {
    match value {
        Some(v) => {
            map.insert(key.to_string(), Value::from(v));
        }
        None => {
            map.insert(key.to_string(), Value::Null);
        }
    }
}

/// Inserts an optional civil [`Date`] formatted as `YYYY-MM-DD` (`Value::Null` when absent).
pub(crate) fn put_opt_date(map: &mut Map<String, Value>, key: &str, value: Option<Date>) {
    match value {
        Some(d) => {
            map.insert(key.to_string(), Value::from(d.to_string()));
        }
        None => {
            map.insert(key.to_string(), Value::Null);
        }
    }
}

/// Converts an `i128` minor-unit total back into `i64`, returning [`MoneyError::Overflow`] on overflow.
#[inline]
pub(crate) fn checked_i64(val: i128) -> Result<i64, BookError> {
    i64::try_from(val).map_err(|_| BookError::Money(MoneyError::Overflow))
}

/// Returns current Unix timestamp in seconds, clamped to `i64::MAX`.
pub(crate) fn now_unix_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs().min(i64::MAX as u64) as i64)
        .unwrap_or(0)
}

/// Returns current Unix timestamp in milliseconds, clamped to `i64::MAX`.
pub(crate) fn now_unix_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis().min(i64::MAX as u128) as i64)
        .unwrap_or(0)
}

/// Returns current Unix timestamp in microseconds, clamped to `i64::MAX`.
pub(crate) fn now_unix_micros() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_micros().min(i64::MAX as u128) as i64)
        .unwrap_or(0)
}

/// Loads `person.id -> person.preferred_name` for every row in `person`.
pub(crate) fn load_people_names(tx: &Transaction<'_>) -> Result<HashMap<i64, String>, BookError> {
    let rows = tx.all_rows("person").map_err(map_kit_err)?;
    let mut map = HashMap::with_capacity(rows.len());
    for row in rows {
        if let Some(id) = row_i64(&row, "id") {
            map.insert(id, row_str_or_empty(&row, "preferred_name"));
        }
    }
    Ok(map)
}

/// Loads `person.id -> (person.preferred_name, person.color)` for every row in `person`.
pub(crate) fn load_people_display(
    tx: &Transaction<'_>,
) -> Result<HashMap<i64, (String, Option<String>)>, BookError> {
    let rows = tx.all_rows("person").map_err(map_kit_err)?;
    let mut map = HashMap::with_capacity(rows.len());
    for row in rows {
        if let Some(id) = row_i64(&row, "id") {
            map.insert(
                id,
                (
                    row_str_or_empty(&row, "preferred_name"),
                    row_opt_str(&row, "color"),
                ),
            );
        }
    }
    Ok(map)
}

/// Finds an existing `institution` row matching `name` case-insensitively (trimmed), or inserts a
/// new `institution` row and returns its primary key.
pub(crate) fn upsert_institution_by_name(
    tx: &mut Transaction<'_>,
    name: &str,
) -> Result<i64, BookError> {
    let trimmed = name.trim();
    let trimmed_is_ascii = trimmed.is_ascii();
    let needle_lower = (!trimmed_is_ascii).then(|| trimmed.to_lowercase());
    for row in tx.all_rows("institution").map_err(map_kit_err)? {
        if let Some(existing) = row_str(&row, "name") {
            let ex_trim = existing.trim();
            let matches = if trimmed_is_ascii && ex_trim.is_ascii() {
                ex_trim.eq_ignore_ascii_case(trimmed)
            } else {
                let needle = match needle_lower.as_deref() {
                    Some(s) => Cow::Borrowed(s),
                    None => Cow::Owned(trimmed.to_lowercase()),
                };
                ex_trim.to_lowercase() == needle.as_ref()
            };
            if matches {
                return Ok(row_i64(&row, "id").unwrap_or(0));
            }
        }
    }
    let mut rec = Map::new();
    rec.insert("name".to_string(), Value::from(trimmed));
    let inserted = tx.insert("institution", rec).map_err(map_kit_err)?;
    row_req_i64(&inserted, "institution", "id")
}
