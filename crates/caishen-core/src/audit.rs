use serde::{Deserialize, Serialize};

use crate::schema::AUDIT_ACTIONS;
use crate::{BookError, ConstraintKind};

/// Default page size returned by [`Book::list_audit_log`](crate::Book::list_audit_log).
pub const DEFAULT_AUDIT_LOG_LIMIT: usize = 50;

/// Maximum page size allowed by [`Book::list_audit_log`](crate::Book::list_audit_log).
pub const MAX_AUDIT_LOG_LIMIT: usize = 500;

/// Maximum UTF-8 character length stored in `audit_log.summary`.
pub const MAX_AUDIT_SUMMARY_CHARS: usize = 1024;

/// Input for recording one encrypted audit event in `audit_log`.
///
/// Security invariant: callers must NEVER include passphrases, passwords, PINs, CVVs, tax IDs,
/// DOBs, full card/account numbers, or revealed secret content in `summary` or any other field.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewAuditEvent {
    #[serde(default)]
    pub actor_token_id: Option<String>,
    #[serde(default)]
    pub mcp_session_id: Option<String>,
    pub tool_name: String,
    pub entity_table: String,
    #[serde(default)]
    pub record_id: Option<String>,
    pub action: String,
    pub summary: String,
}

/// Stored encrypted audit log entry returned by [`Book::list_audit_log`](crate::Book::list_audit_log).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuditLogEntry {
    pub id: i64,
    pub recorded_at: String,
    pub actor_token_id: Option<String>,
    pub mcp_session_id: Option<String>,
    pub tool_name: String,
    pub entity_table: String,
    pub record_id: Option<String>,
    pub action: String,
    pub summary: String,
}

/// Filter parameters for [`Book::list_audit_log`](crate::Book::list_audit_log).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuditLogFilter {
    #[serde(default)]
    pub entity_table: Option<String>,
    #[serde(default)]
    pub action: Option<String>,
    #[serde(default)]
    pub actor_token_id: Option<String>,
    #[serde(default)]
    pub tool_name: Option<String>,
    #[serde(default)]
    pub record_id: Option<String>,
    #[serde(default)]
    pub mcp_session_id: Option<String>,
    /// Inclusive lower bound on `recorded_at` (ISO-8601 UTC timestamp or date prefix).
    #[serde(default)]
    pub since: Option<String>,
    /// Inclusive upper bound on `recorded_at` (ISO-8601 UTC timestamp or date prefix).
    #[serde(default)]
    pub until: Option<String>,
    /// Maximum number of entries to return (default 50, capped at 500).
    #[serde(default)]
    pub limit: Option<usize>,
}

/// Sanitizes an audit summary by collapsing control characters/newlines to spaces, trimming,
/// and bounding length to [`MAX_AUDIT_SUMMARY_CHARS`].
pub fn sanitize_audit_summary(raw: &str) -> Result<String, BookError> {
    let mut cleaned = String::with_capacity(raw.len().min(MAX_AUDIT_SUMMARY_CHARS));
    let mut last_was_space = false;
    let mut count = 0usize;
    for ch in raw.trim().chars() {
        if count >= MAX_AUDIT_SUMMARY_CHARS {
            break;
        }
        // Newlines and tabs are Unicode control characters, so `is_control` covers them.
        let mapped = if ch.is_control() { ' ' } else { ch };
        if mapped == ' ' {
            if !last_was_space && !cleaned.is_empty() {
                cleaned.push(' ');
                count += 1;
                last_was_space = true;
            }
        } else {
            cleaned.push(mapped);
            count += 1;
            last_was_space = false;
        }
    }
    let trimmed = cleaned.trim().to_string();
    if trimmed.is_empty() {
        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
    }
    Ok(trimmed)
}

/// Validates that `action` is one of [`AUDIT_ACTIONS`].
pub fn validate_audit_action(action: &str) -> Result<String, BookError> {
    let trimmed = action.trim();
    if AUDIT_ACTIONS.contains(&trimmed) {
        Ok(trimmed.to_string())
    } else {
        Err(BookError::InvalidConstraint(ConstraintKind::Validation))
    }
}

/// Clamps an optional audit query limit into `0..=MAX_AUDIT_LOG_LIMIT` (defaulting to
/// [`DEFAULT_AUDIT_LOG_LIMIT`]).
pub fn effective_audit_limit(limit: Option<usize>) -> usize {
    match limit {
        Some(n) => n.min(MAX_AUDIT_LOG_LIMIT),
        None => DEFAULT_AUDIT_LOG_LIMIT,
    }
}

#[cfg(feature = "engine")]
mod engine_audit {
    use chrono::{DateTime, NaiveDate, SecondsFormat, Utc};
    use mongreldb_kit::Row;
    use serde_json::{Map, Value};

    use crate::book::map_kit_err;
    use crate::row_util::{clean_opt, row_i64, row_opt_str, row_req_i64, row_str_or_empty};
    use crate::{Book, BookError, ConstraintKind};

    use super::{
        effective_audit_limit, sanitize_audit_summary, validate_audit_action, AuditLogEntry,
        AuditLogFilter, NewAuditEvent,
    };

    /// Parses an audit query bound (`since` or `until`) into a UTC instant.
    ///
    /// Accepts either a full RFC 3339 timestamp (with `Z` or explicit offset, any fractional
    /// precision) or a date-only `YYYY-MM-DD` string (interpreted as UTC start-of-day
    /// `00:00:00Z` for `since` and UTC end-of-day `23:59:59.999999999Z` for `until`).
    /// Malformed values are rejected with `BookError::InvalidConstraint(ConstraintKind::Validation)`.
    fn parse_audit_bound(raw: &str, is_upper: bool) -> Result<DateTime<Utc>, BookError> {
        if let Ok(dt) = DateTime::parse_from_rfc3339(raw) {
            return Ok(dt.with_timezone(&Utc));
        }
        if raw.len() == 10 {
            if let Ok(date) = NaiveDate::parse_from_str(raw, "%Y-%m-%d") {
                let naive = if is_upper {
                    date.and_hms_nano_opt(23, 59, 59, 999_999_999)
                } else {
                    date.and_hms_opt(0, 0, 0)
                }
                .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
                return Ok(DateTime::<Utc>::from_naive_utc_and_offset(naive, Utc));
            }
        }
        Err(BookError::InvalidConstraint(ConstraintKind::Validation))
    }

    fn parse_recorded_at(raw: &str) -> Option<DateTime<Utc>> {
        DateTime::parse_from_rfc3339(raw)
            .ok()
            .map(|dt| dt.with_timezone(&Utc))
    }

    fn matches_time_bounds(
        entry_ts: Option<DateTime<Utc>>,
        since: Option<DateTime<Utc>>,
        until: Option<DateTime<Utc>>,
    ) -> bool {
        if since.is_none() && until.is_none() {
            return true;
        }
        let Some(ts) = entry_ts else {
            return false;
        };
        if let Some(s) = since {
            if ts < s {
                return false;
            }
        }
        if let Some(u) = until {
            if ts > u {
                return false;
            }
        }
        true
    }

    fn build_audit_entry(row: &Row) -> AuditLogEntry {
        AuditLogEntry {
            id: row_i64(row, "id").unwrap_or(0),
            recorded_at: row_str_or_empty(row, "recorded_at"),
            actor_token_id: row_opt_str(row, "actor_token_id"),
            mcp_session_id: row_opt_str(row, "mcp_session_id"),
            tool_name: row_str_or_empty(row, "tool_name"),
            entity_table: row_str_or_empty(row, "entity_table"),
            record_id: row_opt_str(row, "record_id"),
            action: row_str_or_empty(row, "action"),
            summary: row_str_or_empty(row, "summary"),
        }
    }

    impl Book {
        /// Appends one non-secret audit event to the encrypted `audit_log` table.
        ///
        /// Takes `&self` coordinated via [`BackupGate`](crate::BackupGate) so concurrent MCP and
        /// hosted RPC handlers can record audit entries cleanly without requiring `&mut Book`.
        pub fn record_audit_event(&self, event: NewAuditEvent) -> Result<AuditLogEntry, BookError> {
            let tool_name = event.tool_name.trim().to_string();
            let entity_table = event.entity_table.trim().to_string();
            if tool_name.is_empty() || entity_table.is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let action = validate_audit_action(&event.action)?;
            let summary = sanitize_audit_summary(&event.summary)?;
            let actor_token_id = clean_opt(event.actor_token_id);
            let mcp_session_id = clean_opt(event.mcp_session_id);
            let record_id = clean_opt(event.record_id);
            let recorded_at = Utc::now().to_rfc3339_opts(SecondsFormat::Micros, true);

            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let mut row = Map::new();
            row.insert("recorded_at".to_string(), Value::from(recorded_at.as_str()));
            row.insert(
                "actor_token_id".to_string(),
                actor_token_id.as_deref().map_or(Value::Null, Value::from),
            );
            row.insert(
                "mcp_session_id".to_string(),
                mcp_session_id.as_deref().map_or(Value::Null, Value::from),
            );
            row.insert("tool_name".to_string(), Value::from(tool_name.as_str()));
            row.insert(
                "entity_table".to_string(),
                Value::from(entity_table.as_str()),
            );
            row.insert(
                "record_id".to_string(),
                record_id.as_deref().map_or(Value::Null, Value::from),
            );
            row.insert("action".to_string(), Value::from(action.as_str()));
            row.insert("summary".to_string(), Value::from(summary.as_str()));

            let inserted = tx.insert("audit_log", row).map_err(map_kit_err)?;
            let id = row_req_i64(&inserted, "audit_log", "id")?;
            tx.commit().map_err(map_kit_err)?;

            Ok(AuditLogEntry {
                id,
                recorded_at,
                actor_token_id,
                mcp_session_id,
                tool_name,
                entity_table,
                record_id,
                action,
                summary,
            })
        }

        /// Lists audit log entries matching `filter`, ordered newest first, capped at 500 entries
        /// (default 50).
        pub fn list_audit_log(
            &self,
            filter: AuditLogFilter,
        ) -> Result<Vec<AuditLogEntry>, BookError> {
            let filter_action = match filter.action.as_deref() {
                Some(a) if !a.trim().is_empty() => Some(validate_audit_action(a)?),
                _ => None,
            };
            fn nonblank(value: &Option<String>) -> Option<&str> {
                value.as_deref().map(str::trim).filter(|s| !s.is_empty())
            }
            let entity_table = nonblank(&filter.entity_table);
            let actor_token_id = nonblank(&filter.actor_token_id);
            let tool_name = nonblank(&filter.tool_name);
            let record_id = nonblank(&filter.record_id);
            let mcp_session_id = nonblank(&filter.mcp_session_id);
            let since = match filter
                .since
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                Some(raw) => Some(parse_audit_bound(raw, false)?),
                None => None,
            };
            let until = match filter
                .until
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                Some(raw) => Some(parse_audit_bound(raw, true)?),
                None => None,
            };
            let limit = effective_audit_limit(filter.limit);

            let db = self.db_ref()?;
            if limit == 0 || since.zip(until).is_some_and(|(start, end)| start > end) {
                return Ok(Vec::new());
            }
            let tx = db.begin().map_err(map_kit_err)?;
            let mut entries: Vec<(Option<DateTime<Utc>>, AuditLogEntry)> = Vec::new();
            for row in tx.all_rows("audit_log").map_err(map_kit_err)? {
                let entry = build_audit_entry(&row);
                if entity_table.is_some_and(|v| entry.entity_table != v)
                    || filter_action.as_ref().is_some_and(|v| &entry.action != v)
                    || actor_token_id.is_some_and(|v| entry.actor_token_id.as_deref() != Some(v))
                    || tool_name.is_some_and(|v| entry.tool_name != v)
                    || record_id.is_some_and(|v| entry.record_id.as_deref() != Some(v))
                    || mcp_session_id.is_some_and(|v| entry.mcp_session_id.as_deref() != Some(v))
                {
                    continue;
                }
                let entry_ts = parse_recorded_at(&entry.recorded_at);
                if !matches_time_bounds(entry_ts, since, until) {
                    continue;
                }
                entries.push((entry_ts, entry));
            }
            entries.sort_by(|(a_ts, a), (b_ts, b)| {
                b_ts.cmp(a_ts)
                    .then_with(|| b.recorded_at.cmp(&a.recorded_at))
                    .then_with(|| b.id.cmp(&a.id))
            });
            entries.truncate(limit);
            Ok(entries.into_iter().map(|(_, entry)| entry).collect())
        }
    }

    #[cfg(test)]
    mod engine_tests {
        use super::{matches_time_bounds, parse_audit_bound, parse_recorded_at};
        use crate::{BookError, ConstraintKind};

        #[test]
        fn rfc3339_bounds_compare_utc_instants_across_precision_and_offsets() {
            let entry_ts = parse_recorded_at("2026-11-27T16:00:00.500000Z");
            assert!(entry_ts.is_some());

            // Whole-second Z without fractional digits (ASCII '.' < 'Z' regression).
            let whole_sec_since = parse_audit_bound("2026-11-27T16:00:00Z", false).unwrap();
            let whole_sec_until = parse_audit_bound("2026-11-27T16:00:00Z", true).unwrap();
            assert!(matches_time_bounds(entry_ts, Some(whole_sec_since), None));
            assert!(!matches_time_bounds(entry_ts, None, Some(whole_sec_until)));

            // Single-digit fractional second `.5Z` equals `.500000Z`.
            let half_sec = parse_audit_bound("2026-11-27T16:00:00.5Z", false).unwrap();
            assert!(matches_time_bounds(entry_ts, Some(half_sec), Some(half_sec)));

            // Timezone offsets `-05:00` and `+02:00` normalize to UTC instants.
            let offset_before = parse_audit_bound("2026-11-27T11:00:00-05:00", false).unwrap();
            let offset_exact = parse_audit_bound("2026-11-27T18:00:00.5+02:00", true).unwrap();
            let offset_too_early = parse_audit_bound("2026-11-27T18:00:00+02:00", true).unwrap();
            assert!(matches_time_bounds(
                entry_ts,
                Some(offset_before),
                Some(offset_exact)
            ));
            assert!(!matches_time_bounds(entry_ts, None, Some(offset_too_early)));

            // Date-only bounds span [00:00:00Z, 23:59:59.999999999Z].
            let day_start = parse_audit_bound("2026-11-27", false).unwrap();
            let day_end = parse_audit_bound("2026-11-27", true).unwrap();
            let prev_day_end = parse_audit_bound("2026-11-26", true).unwrap();
            let next_day_start = parse_audit_bound("2026-11-28", false).unwrap();
            assert!(matches_time_bounds(entry_ts, Some(day_start), Some(day_end)));
            assert!(!matches_time_bounds(entry_ts, None, Some(prev_day_end)));
            assert!(!matches_time_bounds(entry_ts, Some(next_day_start), None));

            // Malformed timestamps are rejected.
            for bad in ["not-a-date", "2026-11-27 16:00:00", "2026-02-30", "2026-13-01"] {
                assert_eq!(
                    parse_audit_bound(bad, false).err(),
                    Some(BookError::InvalidConstraint(ConstraintKind::Validation))
                );
                assert_eq!(
                    parse_audit_bound(bad, true).err(),
                    Some(BookError::InvalidConstraint(ConstraintKind::Validation))
                );
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        effective_audit_limit, sanitize_audit_summary, validate_audit_action,
        DEFAULT_AUDIT_LOG_LIMIT, MAX_AUDIT_LOG_LIMIT, MAX_AUDIT_SUMMARY_CHARS,
    };

    #[test]
    fn pure_audit_helpers_validate_and_clamp() {
        assert_eq!(validate_audit_action("create").unwrap(), "create");
        assert_eq!(validate_audit_action("reveal_secret").unwrap(), "reveal_secret");
        assert!(validate_audit_action("unknown_action").is_err());
        assert_eq!(
            sanitize_audit_summary("  updated\naccount\t#42  ").unwrap(),
            "updated account #42"
        );
        assert!(sanitize_audit_summary("   \n\t ").is_err());
        let long = "a".repeat(MAX_AUDIT_SUMMARY_CHARS + 100);
        assert_eq!(
            sanitize_audit_summary(&long).unwrap().chars().count(),
            MAX_AUDIT_SUMMARY_CHARS
        );
        assert_eq!(effective_audit_limit(None), DEFAULT_AUDIT_LOG_LIMIT);
        assert_eq!(effective_audit_limit(Some(10_000)), MAX_AUDIT_LOG_LIMIT);
        assert_eq!(effective_audit_limit(Some(0)), 0);
    }
}
