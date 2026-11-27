use serde::{Deserialize, Serialize};

use crate::snapshot::Bucket;
use crate::time::Date;
use crate::{BookError, ConstraintKind};

/// Resolution chosen by the user when multiple imported rows share `(institution, username, owner)`
/// with disagreeing secrets (`SPEC.md` section 7, `PLAN.md` Task 10).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum LoginConflictResolution {
    KeepSeparateLogins,
    UsePassword { password: String },
}

/// Classification/conflict state of one parsed row in an [`ImportPlan`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum ImportRowState {
    Mapped,
    NeedsKind {
        suggestion: Option<String>,
    },
    Conflict {
        conflict_key: String,
        detail: String,
        resolution: Option<LoginConflictResolution>,
    },
    Dropped,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportCardPayload {
    pub name: String,
    pub institution: Option<String>,
    pub primary_owner: String,
    pub due_day: Option<i64>,
    pub credit_limit_minor: Option<i64>,
    pub balance_minor: Option<i64>,
    pub last_checked: Option<Date>,
    pub opened_on: Option<Date>,
    pub pending_minor: Option<i64>,
    pub annual_fee_minor: Option<i64>,
    pub autopay_kind: Option<String>,
    pub full_number: Option<String>,
    pub last4: Option<String>,
    pub expiration: Option<String>,
    pub cvv: Option<String>,
    pub points_balance: Option<i64>,
    pub score_secret_note: Option<String>,
    pub login_username: Option<String>,
    pub login_password: Option<String>,
    pub login_url: Option<String>,
    pub business: bool,
    pub notes: Option<String>,
    pub login_conflict_key: Option<String>,
    pub login_resolution: Option<LoginConflictResolution>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportCashPayload {
    pub name: String,
    pub kind: String,
    pub institution: Option<String>,
    pub primary_owner: String,
    pub currency: String,
    pub apy_bps: Option<i64>,
    pub balance_minor: Option<i64>,
    pub last_checked: Option<Date>,
    pub account_number: Option<String>,
    pub last4: Option<String>,
    pub routing_number: Option<String>,
    pub member_number: Option<String>,
    pub min_balance_waive_fee: Option<i64>,
    pub login_username: Option<String>,
    pub login_password: Option<String>,
    pub login_url: Option<String>,
    pub notes: Option<String>,
    pub login_conflict_key: Option<String>,
    pub login_resolution: Option<LoginConflictResolution>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportInvestmentPayload {
    pub name: String,
    pub kind: Option<String>,
    pub bucket: Option<Bucket>,
    pub institution: Option<String>,
    pub primary_owner: String,
    pub currency: String,
    pub balance_minor: Option<i64>,
    pub last_checked: Option<Date>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportRetirementPayload {
    pub name: String,
    pub kind: String,
    pub subtype: Option<String>,
    pub institution: Option<String>,
    pub primary_owner: String,
    pub balance_minor: Option<i64>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportPolicyPayload {
    pub policy_type: String,
    pub carrier_name: String,
    pub primary_owner: String,
    pub premium_amount_minor: Option<i64>,
    pub premium_cadence: Option<String>,
    pub renewal_date: Option<Date>,
    pub cash_value_minor: Option<i64>,
    pub cash_value_confirmed: bool,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportSnapshotPayload {
    pub as_of: Date,
    pub cash_minor: Option<i64>,
    pub invested_minor: Option<i64>,
    pub retirement_minor: Option<i64>,
    pub liability_minor: Option<i64>,
    pub other_asset_minor: Option<i64>,
    pub recorded_total_minor: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportBudgetPayload {
    pub name: String,
    pub amount_minor: i64,
    pub cadence: String,
    pub category: String,
    pub due_day: Option<i64>,
    pub autopay: bool,
    pub url: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportTaxPaymentPayload {
    pub year: i32,
    pub paid_on: Date,
    pub amount_minor: i64,
    pub processor_fee_minor: i64,
    pub processor_name: Option<String>,
    pub confirmation_number: Option<String>,
    pub eft_number: Option<String>,
    pub site_url: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportPinnedLinkPayload {
    pub year: Option<i32>,
    pub label: String,
    pub url: String,
    pub notes: Option<String>,
}

/// Strongly-typed target payload for one parsed workbook row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum ImportRowPayload {
    Card(ImportCardPayload),
    Cash(ImportCashPayload),
    Investment(ImportInvestmentPayload),
    Retirement(ImportRetirementPayload),
    Policy(ImportPolicyPayload),
    Snapshot(ImportSnapshotPayload),
    BudgetLine(ImportBudgetPayload),
    TaxPayment(ImportTaxPaymentPayload),
    PinnedLink(ImportPinnedLinkPayload),
}

/// One row parsed by [`Book::preview_import`](crate::Book::preview_import).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportRow {
    pub row_index: usize,
    pub sheet_name: String,
    pub source_row: usize,
    pub state: ImportRowState,
    pub payload: ImportRowPayload,
}

/// Reviewable import plan returned by [`Book::preview_import`](crate::Book::preview_import) and
/// consumed by [`Book::commit_import`](crate::Book::commit_import).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportPlan {
    pub source_file_name: String,
    pub rows: Vec<ImportRow>,
}

/// Per-snapshot unallocated summary persisted inside [`ImportReport`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SnapshotUnallocatedReport {
    pub as_of: Date,
    pub unallocated_minor: i64,
}

/// Summary report stored in `import_report` after a committed import (`SPEC.md` section 19).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportReport {
    pub id: i64,
    pub source_file_name: String,
    pub imported_at: i64,
    pub rows_imported: i64,
    pub rows_skipped: i64,
    pub unallocated_per_snapshot: Vec<SnapshotUnallocatedReport>,
}

impl ImportPlan {
    /// Explicitly assigns an account kind to an unclassified (`NeedsKind`) row and marks it
    /// `Mapped`. Suggestions are never applied automatically.
    pub fn assign_kind(&mut self, row_index: usize, kind: &str) -> Result<(), BookError> {
        let normalized = kind.trim().to_ascii_lowercase();
        let (target_kind, target_bucket) = match normalized.as_str() {
            "checking" | "savings" | "cash" | "gift_card" | "foreign_bank" | "bank" => {
                let k = if normalized == "foreign_bank" || normalized == "bank" {
                    "checking"
                } else {
                    normalized.as_str()
                };
                (k.to_string(), Bucket::Cash)
            }
            "brokerage" | "crypto_exchange" | "crypto_wallet" | "receivable"
            | "expected_inflow" => (normalized.clone(), Bucket::Invested),
            "other_asset" => ("other_asset".to_string(), Bucket::OtherAsset),
            "retirement" | "education" => (normalized.clone(), Bucket::Retirement),
            _ => return Err(BookError::InvalidConstraint(ConstraintKind::Validation)),
        };

        let row = self
            .rows
            .iter_mut()
            .find(|r| r.row_index == row_index)
            .ok_or_else(|| BookError::Other(format!("import row {row_index} not found")))?;
        match &mut row.payload {
            ImportRowPayload::Investment(inv) => {
                inv.kind = Some(target_kind);
                inv.bucket = Some(target_bucket);
                row.state = ImportRowState::Mapped;
                Ok(())
            }
            _ => Err(BookError::InvalidConstraint(ConstraintKind::Validation)),
        }
    }

    /// Explicitly drops a row from the import plan (`rows_skipped` will count it).
    pub fn drop_row(&mut self, row_index: usize) -> Result<(), BookError> {
        let row = self
            .rows
            .iter_mut()
            .find(|r| r.row_index == row_index)
            .ok_or_else(|| BookError::Other(format!("import row {row_index} not found")))?;
        row.state = ImportRowState::Dropped;
        Ok(())
    }

    /// Resolves all login conflict rows sharing `conflict_key` according to the user's choice.
    pub fn resolve_login_conflict(
        &mut self,
        conflict_key: &str,
        resolution: LoginConflictResolution,
    ) {
        for row in &mut self.rows {
            let matches_key = matches!(
                &row.state,
                ImportRowState::Conflict { conflict_key: k, .. } if k == conflict_key
            );
            if matches_key {
                match &mut row.payload {
                    ImportRowPayload::Card(c) => {
                        c.login_resolution = Some(resolution.clone());
                    }
                    ImportRowPayload::Cash(c) => {
                        c.login_resolution = Some(resolution.clone());
                    }
                    _ => {}
                }
                row.state = ImportRowState::Mapped;
            }
        }
    }
}

/// Parses an obvious `(bureau, score, recorded_on)` tuple from a card `Score` scratch cell
/// (`SPEC.md` sections 8, 17, 19).
///
/// Requires ALL three components:
/// 1. Explicit keyword `"FICO"`, `"Experian"`, `"Equifax"`, or `"TransUnion"`,
/// 2. A plausible credit score integer in `300..=850`, and
/// 3. An explicit civil date (`YYYY-MM-DD` or `M/D/YYYY`).
///
/// Never guesses PIN tokens or invents dates.
pub fn parse_obvious_credit_score(cell: &str) -> Option<(String, i64, Date)> {
    let trimmed = cell.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    let bureau = if lower.contains("fico") {
        "FICO"
    } else if lower.contains("experian") {
        "Experian"
    } else if lower.contains("equifax") {
        "Equifax"
    } else if lower.contains("transunion") {
        "TransUnion"
    } else {
        return None;
    };

    let mut found_date: Option<Date> = None;
    let mut found_score: Option<i64> = None;
    let mut saw_bureau = false;

    for raw_tok in trimmed.split(|c: char| {
        c.is_whitespace() || matches!(c, ';' | ',' | '(' | ')' | '[' | ']' | ':' | '|')
    }) {
        let tok = raw_tok.trim_matches(|c: char| matches!(c, '.' | '!' | '?'));
        if tok.is_empty() {
            continue;
        }
        let tl = tok.to_ascii_lowercase();
        if matches!(tl.as_str(), "fico" | "experian" | "equifax" | "transunion") {
            saw_bureau = true;
            continue;
        }
        if found_date.is_none() {
            if let Some(d) = parse_civil_date_str(tok) {
                found_date = Some(d);
                continue;
            }
        }
        if found_score.is_none() && tok.chars().all(|c| c.is_ascii_digit()) {
            if let Ok(n) = tok.parse::<i64>() {
                if (300..=850).contains(&n) && (saw_bureau || lower.contains(&tl)) {
                    found_score = Some(n);
                }
            }
        }
    }

    match (found_score, found_date) {
        (Some(score), Some(date)) => Some((bureau.to_string(), score, date)),
        _ => None,
    }
}

fn parse_civil_date_str(raw: &str) -> Option<Date> {
    let s = raw.trim();
    if let Some(d) = Date::parse_iso(s) {
        return Some(d);
    }
    let parts: Vec<&str> = s.split('/').collect();
    if parts.len() == 3 {
        let m: u8 = parts[0].parse().ok()?;
        let d: u8 = parts[1].parse().ok()?;
        let y: i32 = parts[2].parse().ok()?;
        return Date::try_from_ymd(y, m, d);
    }
    None
}

#[cfg(feature = "engine")]
mod engine_import {
    use std::collections::{HashMap, HashSet};
    use std::path::Path;
    use std::time::{SystemTime, UNIX_EPOCH};

    use calamine::{open_workbook_auto, Data, Reader};
    use mongreldb_kit::Transaction;
    use serde_json::{Map, Value};

    use crate::book::{insert_observation_in_txn, map_kit_err};
    use crate::money::parse_minor_units;
    use crate::schema::INVESTMENT_KINDS;
    use crate::snapshot::{save_imported_snapshot_in_txn, Bucket};
    use crate::tax::starter_us_tax_installments;
    use crate::time::Date;
    use crate::{Book, BookError};

    use super::{
        parse_civil_date_str, parse_obvious_credit_score, ImportBudgetPayload, ImportCardPayload,
        ImportCashPayload, ImportInvestmentPayload, ImportPinnedLinkPayload, ImportPlan,
        ImportPolicyPayload, ImportReport, ImportRetirementPayload, ImportRow, ImportRowPayload,
        ImportRowState, ImportSnapshotPayload, ImportTaxPaymentPayload, LoginConflictResolution,
        SnapshotUnallocatedReport,
    };

    fn is_valid_investment_kind(kind: &str) -> bool {
        INVESTMENT_KINDS.contains(&kind)
    }

    const OWNER_PALETTE: &[&str] = &[
        "#2D7FF9", "#16A34A", "#D97706", "#9333EA", "#DC2626", "#0891B2",
    ];

    const USER_DATA_TABLES: &[&str] = &[
        "import_report",
        "person",
        "account",
        "policy",
        "property",
        "vehicle",
        "budget_line",
        "employment",
        "income_line",
        "service",
        "tax_year",
        "loyalty_program",
        "identity_document",
        "credit_score",
        "benefits_record",
        "snapshot",
        "quote",
        "pinned_link",
        "contribution_entry",
        "institution",
        "login",
    ];

    fn now_unix_secs() -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs().min(i64::MAX as u64) as i64)
            .unwrap_or(0)
    }

    fn derive_last4(secret: &str) -> Option<String> {
        let trimmed = secret.trim();
        if trimmed.is_empty() {
            return None;
        }
        let chars: Vec<char> = trimmed.chars().collect();
        let start = chars.len().saturating_sub(4);
        Some(chars[start..].iter().collect())
    }

    fn cell_to_string(cell: &Data) -> String {
        match cell {
            Data::Empty => String::new(),
            Data::String(s) | Data::DateTimeIso(s) | Data::DurationIso(s) => s.clone(),
            Data::Int(i) => i.to_string(),
            Data::Float(f) => {
                if f.fract() == 0.0 && *f >= (i64::MIN as f64) && *f <= (i64::MAX as f64) {
                    (*f as i64).to_string()
                } else {
                    format!("{f}")
                }
            }
            Data::Bool(b) => b.to_string(),
            Data::DateTime(dt) => {
                // Convert Excel serial date (days since 1899-12-30) to civil ISO Date.
                let days = dt.as_f64().floor() as i64;
                if let Some(d) = excel_serial_to_date(days) {
                    d.to_string()
                } else {
                    String::new()
                }
            }
            Data::Error(_) => String::new(),
        }
    }

    fn excel_serial_to_date(serial_days: i64) -> Option<Date> {
        // 1899-12-30 is Unix epoch day -25569.
        let unix_days = serial_days - 25569;
        let z = unix_days + 719_468;
        let era = z.div_euclid(146_097);
        let doe = z.rem_euclid(146_097) as u64;
        let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
        let y = (yoe as i64) + era * 400;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let d = doy - (153 * mp + 2) / 5 + 1;
        let m = if mp < 10 { mp + 3 } else { mp - 9 };
        let year = (y + i64::from(m <= 2)) as i32;
        Date::try_from_ymd(year, m as u8, d as u8)
    }

    fn clean_cell(raw: &str) -> Option<String> {
        let t = raw.trim();
        if t.is_empty() {
            None
        } else {
            Some(t.to_string())
        }
    }

    fn is_blank_or_dash(raw: &str) -> bool {
        let t = raw.trim();
        t.is_empty() || matches!(t, "-" | "—" | "–" | "N/A" | "n/a")
    }

    fn parse_money_opt(raw: &str, scale: u32) -> Option<i64> {
        if is_blank_or_dash(raw) {
            return None;
        }
        let mut s = raw.trim().to_string();
        let mut negative = false;
        if s.starts_with('(') && s.ends_with(')') && s.len() >= 2 {
            negative = true;
            s = s[1..s.len() - 1].trim().to_string();
        }
        if let Some(rest) = s.strip_prefix('-') {
            negative = !negative;
            s = rest.trim().to_string();
        } else if let Some(rest) = s.strip_prefix('+') {
            s = rest.trim().to_string();
        }
        // Strip leading/trailing common currency symbols and thousands separators.
        s = s
            .trim_start_matches(['$', '€', '£', '¥', '฿'])
            .trim()
            .to_string();
        if let Some(rest) = s.strip_prefix('-') {
            negative = !negative;
            s = rest.trim().to_string();
        }
        s = s
            .trim_end_matches(['$', '€', '£', '¥', '฿'])
            .replace([',', ' '], "");
        if s.is_empty() {
            return None;
        }
        let canonical = if negative { format!("-{s}") } else { s };
        parse_minor_units(&canonical, scale).ok()
    }

    fn parse_percent_bps(raw: &str) -> Option<i64> {
        let t = raw.trim().trim_end_matches('%').trim();
        if t.is_empty() {
            return None;
        }
        parse_minor_units(t, 2).ok()
    }

    fn parse_bool_flag(raw: &str) -> bool {
        matches!(
            raw.trim().to_ascii_lowercase().as_str(),
            "y" | "yes" | "true" | "1" | "x" | "bus"
        )
    }

    fn parse_i64_opt(raw: &str) -> Option<i64> {
        let t: String = raw
            .trim()
            .chars()
            .filter(|c| !matches!(c, ',' | ' '))
            .collect();
        if t.is_empty() || matches!(t.as_str(), "-" | "—" | "–") {
            return None;
        }
        t.parse::<i64>().ok()
    }

    fn norm_header(raw: &str) -> String {
        raw.trim()
            .to_ascii_lowercase()
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '#')
            .collect()
    }

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    enum SheetKind {
        Cards,
        Cash,
        Investments,
        RetirementAndPolicies,
        NetWorthHistory,
        Budget,
        TaxPayments,
    }

    fn classify_sheet(name: &str, headers: &HashMap<String, usize>) -> Option<SheetKind> {
        let has = |k: &str| headers.contains_key(k);
        let nl = name.trim().to_ascii_lowercase();
        if has("providername") || (has("da") && has("limit")) || (has("fullnumber") && has("csv")) {
            return Some(SheetKind::Cards);
        }
        if has("bankname") || (has("acc#") && has("rt#")) {
            return Some(SheetKind::Cash);
        }
        if has("date") && has("total") && (has("cash") || has("invested") || has("loans")) {
            return Some(SheetKind::NetWorthHistory);
        }
        if has("year") && (has("paidon") || has("confirmation") || has("eft") || has("processor")) {
            return Some(SheetKind::TaxPayments);
        }
        if has("premium") || has("renewal") || has("cashvalueconfirmed") {
            return Some(SheetKind::RetirementAndPolicies);
        }
        if has("cadence") && has("category") && has("amount") {
            return Some(SheetKind::Budget);
        }
        if has("currency") && has("kind") && has("balance") {
            return Some(SheetKind::Investments);
        }
        if nl.contains("card") {
            Some(SheetKind::Cards)
        } else if nl.contains("cash") {
            Some(SheetKind::Cash)
        } else if nl.contains("invest") {
            Some(SheetKind::Investments)
        } else if nl.contains("retire") || nl.contains("polic") {
            Some(SheetKind::RetirementAndPolicies)
        } else if nl.contains("net worth") || nl.contains("networth") {
            Some(SheetKind::NetWorthHistory)
        } else if nl.contains("budget") {
            Some(SheetKind::Budget)
        } else if nl.contains("tax") {
            Some(SheetKind::TaxPayments)
        } else {
            None
        }
    }

    fn get_col<'a>(row: &'a [String], headers: &HashMap<String, usize>, keys: &[&str]) -> &'a str {
        for key in keys {
            if let Some(&idx) = headers.get(*key) {
                if let Some(val) = row.get(idx) {
                    return val.as_str();
                }
            }
        }
        ""
    }

    fn get_col_verbatim(row: &[String], headers: &HashMap<String, usize>, keys: &[&str]) -> Option<String> {
        let raw = get_col(row, headers, keys);
        if raw.is_empty() {
            None
        } else {
            Some(raw.to_string())
        }
    }

    fn login_key(inst: &Option<String>, user: &Option<String>, owner: &str) -> Option<String> {
        let u = user.as_deref()?.trim();
        if u.is_empty() {
            return None;
        }
        let i = inst.as_deref().unwrap_or("").trim();
        if i.is_empty() {
            return None;
        }
        Some(format!(
            "{}|{}|{}",
            i.to_ascii_lowercase(),
            u.to_ascii_lowercase(),
            owner.trim().to_ascii_lowercase()
        ))
    }

    fn book_has_existing_user_data_in_txn(tx: &Transaction<'_>) -> Result<bool, BookError> {
        for table in USER_DATA_TABLES {
            if let Ok(rows) = tx.all_rows(table) {
                if !rows.is_empty() {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    fn ensure_person_in_txn(
        tx: &mut Transaction<'_>,
        cache: &mut HashMap<String, i64>,
        name: &str,
    ) -> Result<i64, BookError> {
        let trimmed = name.trim();
        let effective = if trimmed.is_empty() {
            "Household"
        } else {
            trimmed
        };
        let key = effective.to_ascii_lowercase();
        if let Some(&id) = cache.get(&key) {
            return Ok(id);
        }
        let color = OWNER_PALETTE[cache.len() % OWNER_PALETTE.len()];
        let mut row = Map::new();
        row.insert("legal_name".to_string(), Value::from(effective));
        row.insert("preferred_name".to_string(), Value::from(effective));
        row.insert("kind".to_string(), Value::from("adult"));
        row.insert("color".to_string(), Value::from(color));
        row.insert("archived".to_string(), Value::from(false));
        let inserted = tx.insert("person", row).map_err(map_kit_err)?;
        let id = inserted
            .values
            .get("id")
            .and_then(Value::as_i64)
            .ok_or_else(|| BookError::Other("person.id missing".into()))?;
        cache.insert(key, id);
        Ok(id)
    }

    fn ensure_institution_in_txn(
        tx: &mut Transaction<'_>,
        cache: &mut HashMap<String, i64>,
        name: &str,
    ) -> Result<i64, BookError> {
        let trimmed = name.trim();
        let key = trimmed.to_ascii_lowercase();
        if let Some(&id) = cache.get(&key) {
            return Ok(id);
        }
        let mut row = Map::new();
        row.insert("name".to_string(), Value::from(trimmed));
        let inserted = tx.insert("institution", row).map_err(map_kit_err)?;
        let id = inserted
            .values
            .get("id")
            .and_then(Value::as_i64)
            .ok_or_else(|| BookError::Other("institution.id missing".into()))?;
        cache.insert(key, id);
        Ok(id)
    }

    fn ensure_currency_in_txn(tx: &mut Transaction<'_>, code: &str) -> Result<String, BookError> {
        let upper = code.trim().to_ascii_uppercase();
        let eff = if upper.is_empty() {
            "USD".to_string()
        } else {
            upper
        };
        if tx
            .get_by_pk("currency", &Value::from(eff.as_str()))
            .map_err(map_kit_err)?
            .is_none()
        {
            let mut rec = Map::new();
            rec.insert("code".to_string(), Value::from(eff.as_str()));
            rec.insert("scale".to_string(), Value::from(2));
            tx.insert("currency", rec).map_err(map_kit_err)?;
        }
        Ok(eff)
    }

    #[allow(clippy::too_many_arguments)]
    fn ensure_login_in_txn(
        tx: &mut Transaction<'_>,
        inst_cache: &mut HashMap<String, i64>,
        login_cache: &mut HashMap<String, i64>,
        institution: Option<&str>,
        owner_id: i64,
        owner_name: &str,
        username: Option<&str>,
        password: Option<&str>,
        url: Option<&str>,
        resolution: Option<&LoginConflictResolution>,
    ) -> Result<Option<i64>, BookError> {
        let Some(u) = username.map(str::trim).filter(|s| !s.is_empty()) else {
            return Ok(None);
        };
        let inst_name = institution
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Imported Institution");
        let inst_id = ensure_institution_in_txn(tx, inst_cache, inst_name)?;

        let merge_key = format!(
            "{}|{}|{}",
            inst_name.to_ascii_lowercase(),
            u.to_ascii_lowercase(),
            owner_name.trim().to_ascii_lowercase()
        );

        let keep_separate = matches!(resolution, Some(LoginConflictResolution::KeepSeparateLogins));
        let chosen_password = match resolution {
            Some(LoginConflictResolution::UsePassword { password: chosen }) => {
                Some(chosen.as_str())
            }
            _ => password.map(str::trim).filter(|s| !s.is_empty()),
        };

        if keep_separate {
            let sep_key = format!("{merge_key}|pwd:{}", chosen_password.unwrap_or(""));
            if let Some(&id) = login_cache.get(&sep_key) {
                return Ok(Some(id));
            }
            let mut row = Map::new();
            row.insert("institution_id".to_string(), Value::from(inst_id));
            row.insert("person_id".to_string(), Value::from(owner_id));
            row.insert("username".to_string(), Value::from(u));
            row.insert(
                "password".to_string(),
                chosen_password.map_or(Value::Null, Value::from),
            );
            row.insert(
                "url".to_string(),
                url.map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map_or(Value::Null, Value::from),
            );
            let inserted = tx.insert("login", row).map_err(map_kit_err)?;
            let id = inserted
                .values
                .get("id")
                .and_then(Value::as_i64)
                .ok_or_else(|| BookError::Other("login.id missing".into()))?;
            login_cache.insert(sep_key, id);
            return Ok(Some(id));
        }

        if let Some(&id) = login_cache.get(&merge_key) {
            return Ok(Some(id));
        }

        let mut row = Map::new();
        row.insert("institution_id".to_string(), Value::from(inst_id));
        row.insert("person_id".to_string(), Value::from(owner_id));
        row.insert("username".to_string(), Value::from(u));
        row.insert(
            "password".to_string(),
            chosen_password.map_or(Value::Null, Value::from),
        );
        row.insert(
            "url".to_string(),
            url.map(str::trim)
                .filter(|s| !s.is_empty())
                .map_or(Value::Null, Value::from),
        );
        let inserted = tx.insert("login", row).map_err(map_kit_err)?;
        let id = inserted
            .values
            .get("id")
            .and_then(Value::as_i64)
            .ok_or_else(|| BookError::Other("login.id missing".into()))?;
        login_cache.insert(merge_key, id);
        Ok(Some(id))
    }

    fn normalize_autopay_kind(raw: &str) -> Option<String> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "minimum" | "min" => Some("minimum".to_string()),
            "statement" | "full" => Some("statement".to_string()),
            "fixed" => Some("fixed".to_string()),
            "none" | "no" | "manual" => Some("none".to_string()),
            _ => None,
        }
    }

    fn normalize_cadence(raw: &str) -> String {
        match raw.trim().to_ascii_lowercase().as_str() {
            "weekly" => "weekly".to_string(),
            "biweekly" => "biweekly".to_string(),
            "semimonthly" => "semimonthly".to_string(),
            "quarterly" => "quarterly".to_string(),
            "annual" | "yearly" => "annual".to_string(),
            _ => "monthly".to_string(),
        }
    }

    impl Book {
        /// Reads an `.xlsx` or `.ods` workbook and builds a reviewable [`ImportPlan`] without
        /// writing anything to the book (`SPEC.md` section 19, `PLAN.md` Task 10).
        pub fn preview_import(&self, path: &Path) -> Result<ImportPlan, BookError> {
            let _ = self.db.as_ref().ok_or(BookError::Locked)?;
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(str::to_ascii_lowercase)
                .unwrap_or_default();
            if !matches!(ext.as_str(), "xlsx" | "ods") {
                return Err(BookError::ImportParse(format!(
                    "unsupported workbook extension: .{ext}"
                )));
            }

            let source_file_name = path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "workbook".to_string());

            let mut wb = open_workbook_auto(path)
                .map_err(|e| BookError::ImportParse(e.to_string()))?;
            let sheet_names = wb.sheet_names();

            let mut rows = Vec::new();
            let mut next_idx = 0usize;

            for sheet_name in sheet_names {
                let range = wb
                    .worksheet_range(&sheet_name)
                    .map_err(|e| BookError::ImportParse(e.to_string()))?;
                let mut iter = range.rows();
                let Some(header_row) = iter.next() else {
                    continue;
                };
                let mut headers: HashMap<String, usize> = HashMap::new();
                for (i, cell) in header_row.iter().enumerate() {
                    let key = norm_header(&cell_to_string(cell));
                    if !key.is_empty() {
                        headers.entry(key).or_insert(i);
                    }
                }
                let Some(sheet_kind) = classify_sheet(&sheet_name, &headers) else {
                    continue;
                };

                for (offset, data_row) in iter.enumerate() {
                    let source_row = offset + 2;
                    let str_row: Vec<String> = data_row.iter().map(cell_to_string).collect();
                    if str_row.iter().all(|s| s.trim().is_empty()) {
                        continue;
                    }

                    match sheet_kind {
                        SheetKind::Cards => {
                            let name = get_col(&str_row, &headers, &["providername", "name"]).trim();
                            if name.is_empty() {
                                continue;
                            }
                            let institution = clean_cell(get_col(&str_row, &headers, &["institution", "issuer"]));
                            let primary_owner = clean_cell(get_col(&str_row, &headers, &["primary", "owner"]))
                                .unwrap_or_else(|| "Household".to_string());
                            let full_number = clean_cell(get_col(&str_row, &headers, &["fullnumber", "cardnumber"]));
                            let last4 = clean_cell(get_col(&str_row, &headers, &["last4"]))
                                .or_else(|| full_number.as_deref().and_then(derive_last4));
                            let login_username = clean_cell(get_col(&str_row, &headers, &["username", "login"]));
                            let login_password = clean_cell(get_col(&str_row, &headers, &["password"]));
                            let login_url = clean_cell(get_col(&str_row, &headers, &["loginwebsite", "url"]));
                            let lkey = login_key(&institution, &login_username, &primary_owner);

                            rows.push(ImportRow {
                                row_index: next_idx,
                                sheet_name: sheet_name.clone(),
                                source_row,
                                state: ImportRowState::Mapped,
                                payload: ImportRowPayload::Card(ImportCardPayload {
                                    name: name.to_string(),
                                    institution,
                                    primary_owner,
                                    due_day: parse_i64_opt(get_col(&str_row, &headers, &["da", "dueday"])),
                                    credit_limit_minor: parse_money_opt(get_col(&str_row, &headers, &["limit", "creditlimit"]), 2),
                                    balance_minor: parse_money_opt(get_col(&str_row, &headers, &["balance"]), 2),
                                    last_checked: parse_civil_date_str(get_col(&str_row, &headers, &["checked", "lastchecked"])),
                                    opened_on: parse_civil_date_str(get_col(&str_row, &headers, &["opened", "openedon"])),
                                    pending_minor: parse_money_opt(get_col(&str_row, &headers, &["auth", "pending"]), 2),
                                    annual_fee_minor: parse_money_opt(get_col(&str_row, &headers, &["af", "annualfee"]), 2),
                                    autopay_kind: normalize_autopay_kind(get_col(&str_row, &headers, &["autopay"])),
                                    full_number,
                                    last4,
                                    expiration: clean_cell(get_col(&str_row, &headers, &["exp", "expiration"])),
                                    cvv: clean_cell(get_col(&str_row, &headers, &["csv", "cvv"])),
                                    points_balance: parse_i64_opt(get_col(&str_row, &headers, &["points"])),
                                    score_secret_note: get_col_verbatim(&str_row, &headers, &["score"]),
                                    login_username,
                                    login_password,
                                    login_url,
                                    business: parse_bool_flag(get_col(&str_row, &headers, &["bus", "business"])),
                                    notes: get_col_verbatim(&str_row, &headers, &["notes"]),
                                    login_conflict_key: lkey,
                                    login_resolution: None,
                                }),
                            });
                            next_idx += 1;
                        }
                        SheetKind::Cash => {
                            let name = get_col(&str_row, &headers, &["bankname", "name"]).trim();
                            if name.is_empty() {
                                continue;
                            }
                            let institution = clean_cell(get_col(&str_row, &headers, &["institution", "bank"]))
                                .or_else(|| Some(name.to_string()));
                            let primary_owner = clean_cell(get_col(&str_row, &headers, &["primary", "owner"]))
                                .unwrap_or_else(|| "Household".to_string());
                            let kind = if name.to_ascii_lowercase().contains("saving") {
                                "savings"
                            } else {
                                "checking"
                            };
                            let account_number = clean_cell(get_col(&str_row, &headers, &["acc#", "accountnumber"]));
                            let last4 = clean_cell(get_col(&str_row, &headers, &["last4"]))
                                .or_else(|| account_number.as_deref().and_then(derive_last4));
                            let min_raw = get_col(&str_row, &headers, &["minbalance", "minimumbalance"]).trim();
                            let min_balance_waive_fee = parse_money_opt(min_raw, 2);
                            let mut notes = get_col_verbatim(&str_row, &headers, &["notes"]);
                            if !min_raw.is_empty() && min_balance_waive_fee.is_none() {
                                let merged = match notes.take() {
                                    Some(prev) => format!("{prev} | {min_raw}"),
                                    None => min_raw.to_string(),
                                };
                                notes = Some(merged);
                            }
                            let login_username = clean_cell(get_col(&str_row, &headers, &["username", "login"]));
                            let login_password = clean_cell(get_col(&str_row, &headers, &["password"]));
                            let login_url = clean_cell(get_col(&str_row, &headers, &["loginwebsite", "url"]));
                            let lkey = login_key(&institution, &login_username, &primary_owner);

                            rows.push(ImportRow {
                                row_index: next_idx,
                                sheet_name: sheet_name.clone(),
                                source_row,
                                state: ImportRowState::Mapped,
                                payload: ImportRowPayload::Cash(ImportCashPayload {
                                    name: name.to_string(),
                                    kind: kind.to_string(),
                                    institution,
                                    primary_owner,
                                    currency: clean_cell(get_col(&str_row, &headers, &["currency"]))
                                        .unwrap_or_else(|| "USD".to_string()),
                                    apy_bps: parse_percent_bps(get_col(&str_row, &headers, &["rate", "apy"])),
                                    balance_minor: parse_money_opt(get_col(&str_row, &headers, &["balance"]), 2),
                                    last_checked: parse_civil_date_str(get_col(&str_row, &headers, &["checked", "lastchecked"])),
                                    account_number,
                                    last4,
                                    routing_number: clean_cell(get_col(&str_row, &headers, &["rt#", "routingnumber"])),
                                    member_number: clean_cell(get_col(&str_row, &headers, &["mbr#", "membernumber"])),
                                    min_balance_waive_fee,
                                    login_username,
                                    login_password,
                                    login_url,
                                    notes,
                                    login_conflict_key: lkey,
                                    login_resolution: None,
                                }),
                            });
                            next_idx += 1;
                        }
                        SheetKind::Investments => {
                            let name = get_col(&str_row, &headers, &["name"]).trim();
                            if name.is_empty() {
                                continue;
                            }
                            let institution = clean_cell(get_col(&str_row, &headers, &["institution"]));
                            let primary_owner = clean_cell(get_col(&str_row, &headers, &["primary", "owner"]))
                                .unwrap_or_else(|| "Household".to_string());
                            let currency = clean_cell(get_col(&str_row, &headers, &["currency"]))
                                .unwrap_or_else(|| "USD".to_string())
                                .to_ascii_uppercase();
                            let raw_kind = get_col(&str_row, &headers, &["kind", "type"])
                                .trim()
                                .to_ascii_lowercase();

                            let (state, mapped_kind, mapped_bucket) = match raw_kind.as_str() {
                                "foreign_bank" | "bank" | "checking" | "savings" => {
                                    let k = if raw_kind == "savings" {
                                        "savings"
                                    } else {
                                        "checking"
                                    };
                                    (ImportRowState::Mapped, Some(k.to_string()), Some(Bucket::Cash))
                                }
                                k if is_valid_investment_kind(k) => {
                                    let b = if k == "other_asset" {
                                        Bucket::OtherAsset
                                    } else {
                                        Bucket::Invested
                                    };
                                    (ImportRowState::Mapped, Some(k.to_string()), Some(b))
                                }
                                _ => {
                                    let suggestion = if currency != "USD" {
                                        Some("checking".to_string())
                                    } else {
                                        Some("brokerage".to_string())
                                    };
                                    (ImportRowState::NeedsKind { suggestion }, None, None)
                                }
                            };

                            rows.push(ImportRow {
                                row_index: next_idx,
                                sheet_name: sheet_name.clone(),
                                source_row,
                                state,
                                payload: ImportRowPayload::Investment(ImportInvestmentPayload {
                                    name: name.to_string(),
                                    kind: mapped_kind,
                                    bucket: mapped_bucket,
                                    institution,
                                    primary_owner,
                                    currency,
                                    balance_minor: parse_money_opt(get_col(&str_row, &headers, &["balance"]), 2),
                                    last_checked: parse_civil_date_str(get_col(&str_row, &headers, &["checked", "lastchecked"])),
                                    notes: get_col_verbatim(&str_row, &headers, &["notes"]),
                                }),
                            });
                            next_idx += 1;
                        }
                        SheetKind::RetirementAndPolicies => {
                            let name = get_col(&str_row, &headers, &["name"]).trim();
                            if name.is_empty() {
                                continue;
                            }
                            let raw_type = get_col(&str_row, &headers, &["type", "subtype"])
                                .trim()
                                .to_ascii_lowercase();
                            let primary_owner = clean_cell(get_col(&str_row, &headers, &["primary", "owner"]))
                                .unwrap_or_else(|| "Household".to_string());
                            let institution = clean_cell(get_col(&str_row, &headers, &["institution", "carrier"]));
                            let raw_balance = get_col(&str_row, &headers, &["balance"]).trim();
                            let balance_minor = parse_money_opt(raw_balance, 2);
                            let mut notes = get_col_verbatim(&str_row, &headers, &["notes"]);

                            if raw_type.contains("life") || raw_type.contains("policy") || raw_type.contains("insurance") {
                                let confirmed = parse_bool_flag(get_col(&str_row, &headers, &["cashvalueconfirmed"]));
                                if !confirmed && !is_blank_or_dash(raw_balance) {
                                    let extra = format!("Unconfirmed balance cell: {raw_balance}");
                                    notes = Some(match notes.take() {
                                        Some(prev) => format!("{prev} | {extra}"),
                                        None => extra,
                                    });
                                }
                                let ptype = if raw_type.contains("life") {
                                    "life"
                                } else {
                                    "other"
                                };
                                rows.push(ImportRow {
                                    row_index: next_idx,
                                    sheet_name: sheet_name.clone(),
                                    source_row,
                                    state: ImportRowState::Mapped,
                                    payload: ImportRowPayload::Policy(ImportPolicyPayload {
                                        policy_type: ptype.to_string(),
                                        carrier_name: institution.unwrap_or_else(|| name.to_string()),
                                        primary_owner,
                                        premium_amount_minor: parse_money_opt(get_col(&str_row, &headers, &["premium"]), 2),
                                        premium_cadence: clean_cell(get_col(&str_row, &headers, &["cadence"])).map(|c| normalize_cadence(&c)),
                                        renewal_date: parse_civil_date_str(get_col(&str_row, &headers, &["renewal", "renewaldate"])),
                                        cash_value_minor: if confirmed { balance_minor } else { None },
                                        cash_value_confirmed: confirmed,
                                        notes,
                                    }),
                                });
                            } else {
                                let (acc_kind, subtype) = if raw_type == "529" || raw_type == "prepaid_tuition" {
                                    ("education", Some(raw_type))
                                } else if raw_type.is_empty() {
                                    ("retirement", Some("other".to_string()))
                                } else {
                                    ("retirement", Some(raw_type))
                                };
                                rows.push(ImportRow {
                                    row_index: next_idx,
                                    sheet_name: sheet_name.clone(),
                                    source_row,
                                    state: ImportRowState::Mapped,
                                    payload: ImportRowPayload::Retirement(ImportRetirementPayload {
                                        name: name.to_string(),
                                        kind: acc_kind.to_string(),
                                        subtype,
                                        institution,
                                        primary_owner,
                                        balance_minor,
                                        notes,
                                    }),
                                });
                            }
                            next_idx += 1;
                        }
                        SheetKind::NetWorthHistory => {
                            let Some(as_of) = parse_civil_date_str(get_col(&str_row, &headers, &["date", "asof"])) else {
                                continue;
                            };
                            let Some(recorded_total_minor) = parse_money_opt(get_col(&str_row, &headers, &["total", "networth"]), 2) else {
                                continue;
                            };
                            rows.push(ImportRow {
                                row_index: next_idx,
                                sheet_name: sheet_name.clone(),
                                source_row,
                                state: ImportRowState::Mapped,
                                payload: ImportRowPayload::Snapshot(ImportSnapshotPayload {
                                    as_of,
                                    cash_minor: parse_money_opt(get_col(&str_row, &headers, &["cash"]), 2),
                                    invested_minor: parse_money_opt(get_col(&str_row, &headers, &["invested"]), 2),
                                    retirement_minor: parse_money_opt(get_col(&str_row, &headers, &["retirement"]), 2),
                                    liability_minor: parse_money_opt(get_col(&str_row, &headers, &["loans", "liability", "debt"]), 2),
                                    other_asset_minor: parse_money_opt(get_col(&str_row, &headers, &["otherasset"]), 2),
                                    recorded_total_minor,
                                }),
                            });
                            next_idx += 1;
                        }
                        SheetKind::Budget => {
                            let name = get_col(&str_row, &headers, &["name"]).trim();
                            if name.is_empty() {
                                continue;
                            }
                            let amount_minor = parse_money_opt(get_col(&str_row, &headers, &["amount"]), 2).unwrap_or(0);
                            rows.push(ImportRow {
                                row_index: next_idx,
                                sheet_name: sheet_name.clone(),
                                source_row,
                                state: ImportRowState::Mapped,
                                payload: ImportRowPayload::BudgetLine(ImportBudgetPayload {
                                    name: name.to_string(),
                                    amount_minor: amount_minor.max(0),
                                    cadence: normalize_cadence(get_col(&str_row, &headers, &["cadence"])),
                                    category: clean_cell(get_col(&str_row, &headers, &["category"]))
                                        .unwrap_or_else(|| "other".to_string()),
                                    due_day: parse_i64_opt(get_col(&str_row, &headers, &["dueday"])),
                                    autopay: parse_bool_flag(get_col(&str_row, &headers, &["autopay"])),
                                    url: clean_cell(get_col(&str_row, &headers, &["url"])),
                                    notes: get_col_verbatim(&str_row, &headers, &["notes"]),
                                }),
                            });
                            next_idx += 1;
                        }
                        SheetKind::TaxPayments => {
                            let year_opt = parse_i64_opt(get_col(&str_row, &headers, &["year"])).map(|y| y as i32);
                            let url = clean_cell(get_col(&str_row, &headers, &["url", "siteurl"]));
                            let link_label = clean_cell(get_col(&str_row, &headers, &["linklabel", "label"]));
                            let amount_opt = parse_money_opt(get_col(&str_row, &headers, &["amount"]), 2);
                            let paid_on_opt = parse_civil_date_str(get_col(&str_row, &headers, &["paidon", "date"]));

                            if let (Some(year), Some(paid_on), Some(amount_minor)) = (year_opt, paid_on_opt, amount_opt) {
                                if amount_minor > 0 {
                                    rows.push(ImportRow {
                                        row_index: next_idx,
                                        sheet_name: sheet_name.clone(),
                                        source_row,
                                        state: ImportRowState::Mapped,
                                        payload: ImportRowPayload::TaxPayment(ImportTaxPaymentPayload {
                                            year,
                                            paid_on,
                                            amount_minor,
                                            processor_fee_minor: parse_money_opt(get_col(&str_row, &headers, &["fee", "processorfee"]), 2)
                                                .unwrap_or(0)
                                                .max(0),
                                            processor_name: clean_cell(get_col(&str_row, &headers, &["processor"])),
                                            confirmation_number: clean_cell(get_col(&str_row, &headers, &["confirmation", "confirmationnumber"])),
                                            eft_number: clean_cell(get_col(&str_row, &headers, &["eft", "eftnumber"])),
                                            site_url: url,
                                            notes: get_col_verbatim(&str_row, &headers, &["notes"]),
                                        }),
                                    });
                                    next_idx += 1;
                                    continue;
                                }
                            }
                            if let (Some(label), Some(link_url)) = (link_label, url) {
                                rows.push(ImportRow {
                                    row_index: next_idx,
                                    sheet_name: sheet_name.clone(),
                                    source_row,
                                    state: ImportRowState::Mapped,
                                    payload: ImportRowPayload::PinnedLink(ImportPinnedLinkPayload {
                                        year: year_opt,
                                        label,
                                        url: link_url,
                                        notes: get_col_verbatim(&str_row, &headers, &["notes"]),
                                    }),
                                });
                                next_idx += 1;
                            }
                        }
                    }
                }
            }

            // Detect disagreeing login passwords across rows sharing (institution, username, owner).
            let mut passwords_by_key: HashMap<String, HashSet<String>> = HashMap::new();
            for row in &rows {
                let pair = match &row.payload {
                    ImportRowPayload::Card(c) => {
                        c.login_conflict_key.as_ref().zip(c.login_password.as_ref())
                    }
                    ImportRowPayload::Cash(c) => {
                        c.login_conflict_key.as_ref().zip(c.login_password.as_ref())
                    }
                    _ => None,
                };
                if let Some((k, pwd)) = pair {
                    passwords_by_key
                        .entry(k.clone())
                        .or_default()
                        .insert(pwd.clone());
                }
            }
            let conflicting_keys: HashSet<String> = passwords_by_key
                .into_iter()
                .filter(|(_, pwds)| pwds.len() > 1)
                .map(|(k, _)| k)
                .collect();

            for row in &mut rows {
                let maybe_key = match &row.payload {
                    ImportRowPayload::Card(c) => c.login_conflict_key.clone(),
                    ImportRowPayload::Cash(c) => c.login_conflict_key.clone(),
                    _ => None,
                };
                if let Some(k) = maybe_key {
                    if conflicting_keys.contains(&k) && row.state == ImportRowState::Mapped {
                        row.state = ImportRowState::Conflict {
                            conflict_key: k,
                            detail: "Disagreeing passwords for shared (institution, username, owner) login".to_string(),
                            resolution: None,
                        };
                    }
                }
            }

            Ok(ImportPlan {
                source_file_name,
                rows,
            })
        }

        /// Commits a confirmed [`ImportPlan`] inside ONE Kit transaction without calling
        /// `Book::save_balance` (`SPEC.md` section 19, `PLAN.md` Task 10).
        pub fn commit_import(&mut self, plan: ImportPlan) -> Result<ImportReport, BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;

            // Block before touching the book if any row is unclassified or has an unresolved conflict.
            if plan
                .rows
                .iter()
                .any(|row| matches!(row.state, ImportRowState::NeedsKind { .. }))
            {
                return Err(BookError::ImportBlockedUnclassified);
            }
            if plan.rows.iter().any(|row| {
                matches!(
                    row.state,
                    ImportRowState::Conflict {
                        resolution: None,
                        ..
                    }
                )
            }) {
                return Err(BookError::ImportBlockedConflict);
            }

            let mut tx = db.begin().map_err(map_kit_err)?;
            if book_has_existing_user_data_in_txn(&tx)? {
                drop(tx);
                return Err(BookError::ImportAlreadyPopulated);
            }

            let mut people_cache: HashMap<String, i64> = HashMap::new();
            let mut inst_cache: HashMap<String, i64> = HashMap::new();
            let mut login_cache: HashMap<String, i64> = HashMap::new();
            let mut tax_year_cache: HashMap<i32, i64> = HashMap::new();
            let mut subtype_by_kind_code: HashMap<(String, String), i64> = HashMap::new();
            for row in tx.all_rows("account_subtype").map_err(map_kit_err)? {
                if let (Some(id), Some(kind), Some(code)) = (
                    row.values.get("id").and_then(Value::as_i64),
                    row.values.get("account_kind").and_then(Value::as_str),
                    row.values.get("code").and_then(Value::as_str),
                ) {
                    subtype_by_kind_code
                        .insert((kind.to_string(), code.to_string()), id);
                }
            }

            let mut recorded_at_seq = now_unix_secs().saturating_mul(1_000_000);
            let mut next_rec_at = || -> i64 {
                recorded_at_seq = recorded_at_seq.saturating_add(1);
                recorded_at_seq
            };

            let mut rows_imported = 0i64;
            let mut rows_skipped = 0i64;
            let mut unallocated_per_snapshot: Vec<SnapshotUnallocatedReport> = Vec::new();

            for row in plan.rows {
                if row.state == ImportRowState::Dropped {
                    rows_skipped += 1;
                    continue;
                }

                match row.payload {
                    ImportRowPayload::Card(card) => {
                        let owner_id = ensure_person_in_txn(&mut tx, &mut people_cache, &card.primary_owner)?;
                        let inst_id = match card.institution.as_deref() {
                            Some(n) => Some(ensure_institution_in_txn(&mut tx, &mut inst_cache, n)?),
                            None => None,
                        };
                        let login_id = ensure_login_in_txn(
                            &mut tx,
                            &mut inst_cache,
                            &mut login_cache,
                            card.institution.as_deref(),
                            owner_id,
                            &card.primary_owner,
                            card.login_username.as_deref(),
                            card.login_password.as_deref(),
                            card.login_url.as_deref(),
                            card.login_resolution.as_ref(),
                        )?;

                        let mut acc = Map::new();
                        acc.insert("name".to_string(), Value::from(card.name.as_str()));
                        acc.insert("kind".to_string(), Value::from("credit_card"));
                        acc.insert("institution_id".to_string(), inst_id.map_or(Value::Null, Value::from));
                        acc.insert("login_id".to_string(), login_id.map_or(Value::Null, Value::from));
                        acc.insert("currency".to_string(), Value::from("USD"));
                        acc.insert(
                            "opened_on".to_string(),
                            card.opened_on.map_or(Value::Null, |d| Value::from(d.to_string())),
                        );
                        acc.insert(
                            "last_checked".to_string(),
                            card.last_checked.map_or(Value::Null, |d| Value::from(d.to_string())),
                        );
                        acc.insert("counts_toward_net_worth".to_string(), Value::from(true));
                        acc.insert("bucket".to_string(), Value::from("liability"));
                        acc.insert("business".to_string(), Value::from(card.business));
                        acc.insert("notes".to_string(), card.notes.as_deref().map_or(Value::Null, Value::from));
                        acc.insert(
                            "secret_note".to_string(),
                            card.score_secret_note.as_deref().map_or(Value::Null, Value::from),
                        );
                        acc.insert("version".to_string(), Value::from(1));
                        acc.insert("last4".to_string(), card.last4.as_deref().map_or(Value::Null, Value::from));
                        acc.insert("due_day".to_string(), card.due_day.map_or(Value::Null, Value::from));
                        acc.insert("credit_limit".to_string(), card.credit_limit_minor.map_or(Value::Null, Value::from));
                        acc.insert("pending_amount".to_string(), card.pending_minor.map_or(Value::Null, Value::from));
                        acc.insert("annual_fee".to_string(), card.annual_fee_minor.map_or(Value::Null, Value::from));
                        acc.insert(
                            "autopay_kind".to_string(),
                            card.autopay_kind.as_deref().map_or(Value::Null, Value::from),
                        );
                        let inserted_acc = tx.insert("account", acc).map_err(map_kit_err)?;
                        let acc_id = inserted_acc
                            .values
                            .get("id")
                            .and_then(Value::as_i64)
                            .ok_or_else(|| BookError::Other("account.id missing".into()))?;

                        let mut ao = Map::new();
                        ao.insert("account_id".to_string(), Value::from(acc_id));
                        ao.insert("person_id".to_string(), Value::from(owner_id));
                        ao.insert("position".to_string(), Value::from(0));
                        ao.insert("share_weight".to_string(), Value::from(1));
                        tx.insert("account_owner", ao).map_err(map_kit_err)?;

                        if let Some(bal) = card.balance_minor {
                            let as_of = card.last_checked.unwrap_or(today);
                            insert_observation_in_txn(&mut tx, acc_id, Some(bal), as_of, next_rec_at(), 1)?;
                        }

                        // Card extras: encrypted full_number / expiration / cvv; NEVER guess pin from Score!
                        let mut extras = Map::new();
                        extras.insert("account_id".to_string(), Value::from(acc_id));
                        extras.insert("full_number".to_string(), card.full_number.as_deref().map_or(Value::Null, Value::from));
                        extras.insert("expiration".to_string(), card.expiration.as_deref().map_or(Value::Null, Value::from));
                        extras.insert("cvv".to_string(), card.cvv.as_deref().map_or(Value::Null, Value::from));
                        extras.insert("pin".to_string(), Value::Null);
                        extras.insert("signup_bonus_status".to_string(), Value::from("not_applicable"));
                        tx.insert("card_extras", extras).map_err(map_kit_err)?;

                        // Obvious FICO/bureau pattern in Score cell ALSO creates a credit_score row.
                        if let Some(ref score_cell) = card.score_secret_note {
                            if let Some((bureau, score_val, rec_date)) = parse_obvious_credit_score(score_cell) {
                                let mut cs = Map::new();
                                cs.insert("person_id".to_string(), Value::from(owner_id));
                                cs.insert("bureau".to_string(), Value::from(bureau));
                                cs.insert("score".to_string(), Value::from(score_val));
                                cs.insert("recorded_on".to_string(), Value::from(rec_date.to_string()));
                                cs.insert("version".to_string(), Value::from(1));
                                tx.insert("credit_score", cs).map_err(map_kit_err)?;
                            }
                        }

                        // Card points become one loyalty program per card named after the card (`SPEC.md:273, 650`).
                        if let Some(pts) = card.points_balance {
                            if pts >= 0 {
                                let mut prog = Map::new();
                                prog.insert("name".to_string(), Value::from(card.name.as_str()));
                                prog.insert("kind".to_string(), Value::from("card_program"));
                                prog.insert("unit".to_string(), Value::from("points"));
                                prog.insert("login_id".to_string(), login_id.map_or(Value::Null, Value::from));
                                prog.insert(
                                    "last_checked".to_string(),
                                    card.last_checked.map_or(Value::Null, |d| Value::from(d.to_string())),
                                );
                                prog.insert("version".to_string(), Value::from(1));
                                let ins_prog = tx.insert("loyalty_program", prog).map_err(map_kit_err)?;
                                let prog_id = ins_prog
                                    .values
                                    .get("id")
                                    .and_then(Value::as_i64)
                                    .ok_or_else(|| BookError::Other("loyalty_program.id missing".into()))?;

                                let mut po = Map::new();
                                po.insert("program_id".to_string(), Value::from(prog_id));
                                po.insert("person_id".to_string(), Value::from(owner_id));
                                po.insert("position".to_string(), Value::from(0));
                                tx.insert("loyalty_program_owner", po).map_err(map_kit_err)?;

                                let mut cl = Map::new();
                                cl.insert("program_id".to_string(), Value::from(prog_id));
                                cl.insert("account_id".to_string(), Value::from(acc_id));
                                tx.insert("loyalty_card_link", cl).map_err(map_kit_err)?;

                                let mut lobs = Map::new();
                                lobs.insert("program_id".to_string(), Value::from(prog_id));
                                lobs.insert("balance".to_string(), Value::from(pts));
                                lobs.insert(
                                    "as_of".to_string(),
                                    Value::from(card.last_checked.unwrap_or(today).to_string()),
                                );
                                lobs.insert("recorded_at".to_string(), Value::from(next_rec_at()));
                                lobs.insert("source".to_string(), Value::from("manual"));
                                tx.insert("loyalty_observation", lobs).map_err(map_kit_err)?;
                            }
                        }

                        rows_imported += 1;
                    }
                    ImportRowPayload::Cash(cash) => {
                        let owner_id = ensure_person_in_txn(&mut tx, &mut people_cache, &cash.primary_owner)?;
                        let inst_id = match cash.institution.as_deref() {
                            Some(n) => Some(ensure_institution_in_txn(&mut tx, &mut inst_cache, n)?),
                            None => None,
                        };
                        let login_id = ensure_login_in_txn(
                            &mut tx,
                            &mut inst_cache,
                            &mut login_cache,
                            cash.institution.as_deref(),
                            owner_id,
                            &cash.primary_owner,
                            cash.login_username.as_deref(),
                            cash.login_password.as_deref(),
                            cash.login_url.as_deref(),
                            cash.login_resolution.as_ref(),
                        )?;
                        let currency = ensure_currency_in_txn(&mut tx, &cash.currency)?;

                        let mut acc = Map::new();
                        acc.insert("name".to_string(), Value::from(cash.name.as_str()));
                        acc.insert("kind".to_string(), Value::from(cash.kind.as_str()));
                        acc.insert("institution_id".to_string(), inst_id.map_or(Value::Null, Value::from));
                        acc.insert("login_id".to_string(), login_id.map_or(Value::Null, Value::from));
                        acc.insert("currency".to_string(), Value::from(currency));
                        acc.insert(
                            "last_checked".to_string(),
                            cash.last_checked.map_or(Value::Null, |d| Value::from(d.to_string())),
                        );
                        acc.insert("counts_toward_net_worth".to_string(), Value::from(true));
                        acc.insert("bucket".to_string(), Value::from("cash"));
                        acc.insert("business".to_string(), Value::from(false));
                        acc.insert("notes".to_string(), cash.notes.as_deref().map_or(Value::Null, Value::from));
                        acc.insert("version".to_string(), Value::from(1));
                        acc.insert("last4".to_string(), cash.last4.as_deref().map_or(Value::Null, Value::from));
                        let inserted_acc = tx.insert("account", acc).map_err(map_kit_err)?;
                        let acc_id = inserted_acc
                            .values
                            .get("id")
                            .and_then(Value::as_i64)
                            .ok_or_else(|| BookError::Other("account.id missing".into()))?;

                        let mut ao = Map::new();
                        ao.insert("account_id".to_string(), Value::from(acc_id));
                        ao.insert("person_id".to_string(), Value::from(owner_id));
                        ao.insert("position".to_string(), Value::from(0));
                        ao.insert("share_weight".to_string(), Value::from(1));
                        tx.insert("account_owner", ao).map_err(map_kit_err)?;

                        if let Some(bal) = cash.balance_minor {
                            let as_of = cash.last_checked.unwrap_or(today);
                            insert_observation_in_txn(&mut tx, acc_id, Some(bal), as_of, next_rec_at(), 1)?;
                        }

                        let mut extras = Map::new();
                        extras.insert("account_id".to_string(), Value::from(acc_id));
                        extras.insert("apy_bps".to_string(), cash.apy_bps.map_or(Value::Null, Value::from));
                        extras.insert("account_number".to_string(), cash.account_number.as_deref().map_or(Value::Null, Value::from));
                        extras.insert("routing_number".to_string(), cash.routing_number.as_deref().map_or(Value::Null, Value::from));
                        extras.insert("member_number".to_string(), cash.member_number.as_deref().map_or(Value::Null, Value::from));
                        extras.insert("min_balance_waive_fee".to_string(), cash.min_balance_waive_fee.map_or(Value::Null, Value::from));
                        tx.insert("cash_account_extras", extras).map_err(map_kit_err)?;

                        rows_imported += 1;
                    }
                    ImportRowPayload::Investment(inv) => {
                        let kind = inv
                            .kind
                            .ok_or(BookError::ImportBlockedUnclassified)?;
                        let bucket = inv.bucket.unwrap_or(Bucket::Invested);
                        let owner_id = ensure_person_in_txn(&mut tx, &mut people_cache, &inv.primary_owner)?;
                        let inst_id = match inv.institution.as_deref() {
                            Some(n) => Some(ensure_institution_in_txn(&mut tx, &mut inst_cache, n)?),
                            None => None,
                        };
                        let currency = ensure_currency_in_txn(&mut tx, &inv.currency)?;

                        let mut acc = Map::new();
                        acc.insert("name".to_string(), Value::from(inv.name.as_str()));
                        acc.insert("kind".to_string(), Value::from(kind.as_str()));
                        acc.insert("institution_id".to_string(), inst_id.map_or(Value::Null, Value::from));
                        acc.insert("currency".to_string(), Value::from(currency));
                        acc.insert(
                            "last_checked".to_string(),
                            inv.last_checked.map_or(Value::Null, |d| Value::from(d.to_string())),
                        );
                        acc.insert("counts_toward_net_worth".to_string(), Value::from(true));
                        acc.insert("bucket".to_string(), Value::from(bucket.as_str()));
                        acc.insert("business".to_string(), Value::from(false));
                        acc.insert("notes".to_string(), inv.notes.as_deref().map_or(Value::Null, Value::from));
                        acc.insert("version".to_string(), Value::from(1));
                        let inserted_acc = tx.insert("account", acc).map_err(map_kit_err)?;
                        let acc_id = inserted_acc
                            .values
                            .get("id")
                            .and_then(Value::as_i64)
                            .ok_or_else(|| BookError::Other("account.id missing".into()))?;

                        let mut ao = Map::new();
                        ao.insert("account_id".to_string(), Value::from(acc_id));
                        ao.insert("person_id".to_string(), Value::from(owner_id));
                        ao.insert("position".to_string(), Value::from(0));
                        ao.insert("share_weight".to_string(), Value::from(1));
                        tx.insert("account_owner", ao).map_err(map_kit_err)?;

                        if let Some(bal) = inv.balance_minor {
                            let as_of = inv.last_checked.unwrap_or(today);
                            insert_observation_in_txn(&mut tx, acc_id, Some(bal), as_of, next_rec_at(), 1)?;
                        }

                        rows_imported += 1;
                    }
                    ImportRowPayload::Retirement(ret) => {
                        let owner_id = ensure_person_in_txn(&mut tx, &mut people_cache, &ret.primary_owner)?;
                        let inst_id = match ret.institution.as_deref() {
                            Some(n) => Some(ensure_institution_in_txn(&mut tx, &mut inst_cache, n)?),
                            None => None,
                        };
                        let mut acc = Map::new();
                        acc.insert("name".to_string(), Value::from(ret.name.as_str()));
                        acc.insert("kind".to_string(), Value::from(ret.kind.as_str()));
                        acc.insert("subtype".to_string(), ret.subtype.as_deref().map_or(Value::Null, Value::from));
                        acc.insert("institution_id".to_string(), inst_id.map_or(Value::Null, Value::from));
                        acc.insert("currency".to_string(), Value::from("USD"));
                        acc.insert("counts_toward_net_worth".to_string(), Value::from(true));
                        acc.insert("bucket".to_string(), Value::from("retirement"));
                        acc.insert("business".to_string(), Value::from(false));
                        acc.insert("notes".to_string(), ret.notes.as_deref().map_or(Value::Null, Value::from));
                        acc.insert("version".to_string(), Value::from(1));
                        let inserted_acc = tx.insert("account", acc).map_err(map_kit_err)?;
                        let acc_id = inserted_acc
                            .values
                            .get("id")
                            .and_then(Value::as_i64)
                            .ok_or_else(|| BookError::Other("account.id missing".into()))?;

                        let mut ao = Map::new();
                        ao.insert("account_id".to_string(), Value::from(acc_id));
                        ao.insert("person_id".to_string(), Value::from(owner_id));
                        ao.insert("position".to_string(), Value::from(0));
                        ao.insert("share_weight".to_string(), Value::from(1));
                        tx.insert("account_owner", ao).map_err(map_kit_err)?;

                        if let Some(sub_code) = ret.subtype.as_deref() {
                            if let Some(&sub_id) = subtype_by_kind_code.get(&(ret.kind.clone(), sub_code.to_string())) {
                                let mut det = Map::new();
                                det.insert("account_id".to_string(), Value::from(acc_id));
                                det.insert("subtype_id".to_string(), Value::from(sub_id));
                                tx.insert("retirement_education_detail", det).map_err(map_kit_err)?;
                            }
                        }

                        if let Some(bal) = ret.balance_minor {
                            insert_observation_in_txn(&mut tx, acc_id, Some(bal), today, next_rec_at(), 1)?;
                        }
                        rows_imported += 1;
                    }
                    ImportRowPayload::Policy(pol) => {
                        let owner_id = ensure_person_in_txn(&mut tx, &mut people_cache, &pol.primary_owner)?;
                        let mut rec = Map::new();
                        rec.insert("policy_type".to_string(), Value::from(pol.policy_type.as_str()));
                        rec.insert("carrier_name".to_string(), Value::from(pol.carrier_name.as_str()));
                        rec.insert(
                            "renewal_date".to_string(),
                            pol.renewal_date.map_or(Value::Null, |d| Value::from(d.to_string())),
                        );
                        rec.insert(
                            "premium_amount".to_string(),
                            pol.premium_amount_minor.map_or(Value::Null, Value::from),
                        );
                        rec.insert(
                            "premium_cadence".to_string(),
                            pol.premium_cadence.as_deref().map_or(Value::Null, Value::from),
                        );
                        rec.insert("autopay".to_string(), Value::from(false));
                        rec.insert("cash_value_bucket".to_string(), Value::from("retirement"));
                        rec.insert(
                            "cash_value_counts_toward_net_worth".to_string(),
                            Value::from(pol.cash_value_confirmed && pol.cash_value_minor.is_some()),
                        );
                        rec.insert("no_autopay_warning".to_string(), Value::from(false));
                        rec.insert("business".to_string(), Value::from(false));
                        rec.insert("notes".to_string(), pol.notes.as_deref().map_or(Value::Null, Value::from));
                        rec.insert("version".to_string(), Value::from(1));
                        let inserted = tx.insert("policy", rec).map_err(map_kit_err)?;
                        let pol_id = inserted
                            .values
                            .get("id")
                            .and_then(Value::as_i64)
                            .ok_or_else(|| BookError::Other("policy.id missing".into()))?;

                        let mut po = Map::new();
                        po.insert("policy_id".to_string(), Value::from(pol_id));
                        po.insert("person_id".to_string(), Value::from(owner_id));
                        po.insert("position".to_string(), Value::from(0));
                        po.insert("share_weight".to_string(), Value::from(1));
                        tx.insert("policy_owner", po).map_err(map_kit_err)?;

                        if pol.cash_value_confirmed {
                            if let Some(cv) = pol.cash_value_minor {
                                let mut cvo = Map::new();
                                cvo.insert("policy_id".to_string(), Value::from(pol_id));
                                cvo.insert("amount".to_string(), Value::from(cv));
                                cvo.insert("as_of".to_string(), Value::from(today.to_string()));
                                cvo.insert("recorded_at".to_string(), Value::from(next_rec_at()));
                                cvo.insert("source".to_string(), Value::from("manual"));
                                tx.insert("policy_cash_value_observation", cvo).map_err(map_kit_err)?;
                            }
                        }
                        rows_imported += 1;
                    }
                    ImportRowPayload::Snapshot(snap) => {
                        let mut components = Vec::new();
                        if let Some(v) = snap.cash_minor {
                            components.push((Bucket::Cash, v));
                        }
                        if let Some(v) = snap.invested_minor {
                            components.push((Bucket::Invested, v));
                        }
                        if let Some(v) = snap.retirement_minor {
                            components.push((Bucket::Retirement, v));
                        }
                        if let Some(v) = snap.other_asset_minor {
                            components.push((Bucket::OtherAsset, v));
                        }
                        if let Some(v) = snap.liability_minor {
                            let signed = if v > 0 { -v } else { v };
                            components.push((Bucket::Liability, signed));
                        }
                        let detail = save_imported_snapshot_in_txn(
                            &mut tx,
                            snap.as_of,
                            true,
                            &components,
                            snap.recorded_total_minor,
                        )?;
                        unallocated_per_snapshot.push(SnapshotUnallocatedReport {
                            as_of: snap.as_of,
                            unallocated_minor: detail.unallocated,
                        });
                        rows_imported += 1;
                    }
                    ImportRowPayload::BudgetLine(b) => {
                        let mut rec = Map::new();
                        rec.insert("name".to_string(), Value::from(b.name.as_str()));
                        rec.insert("amount".to_string(), Value::from(b.amount_minor));
                        rec.insert("amount_kind".to_string(), Value::from("fixed"));
                        rec.insert("cadence".to_string(), Value::from(b.cadence.as_str()));
                        if let Some(dd) = b.due_day {
                            if (1..=31).contains(&dd) {
                                rec.insert("due_rule_kind".to_string(), Value::from("day_of_month"));
                                rec.insert("due_day".to_string(), Value::from(dd));
                            }
                        }
                        rec.insert("autopay".to_string(), Value::from(b.autopay));
                        rec.insert("url".to_string(), b.url.as_deref().map_or(Value::Null, Value::from));
                        rec.insert("category".to_string(), Value::from(b.category.as_str()));
                        rec.insert("included".to_string(), Value::from(true));
                        rec.insert("notes".to_string(), b.notes.as_deref().map_or(Value::Null, Value::from));
                        rec.insert("version".to_string(), Value::from(1));
                        tx.insert("budget_line", rec).map_err(map_kit_err)?;
                        rows_imported += 1;
                    }
                    ImportRowPayload::TaxPayment(tp) => {
                        let ty_id = if let Some(&id) = tax_year_cache.get(&tp.year) {
                            id
                        } else {
                            let mut ty = Map::new();
                            ty.insert("year".to_string(), Value::from(tp.year));
                            ty.insert("version".to_string(), Value::from(1));
                            let ins_ty = tx.insert("tax_year", ty).map_err(map_kit_err)?;
                            let id = ins_ty
                                .values
                                .get("id")
                                .and_then(Value::as_i64)
                                .ok_or_else(|| BookError::Other("tax_year.id missing".into()))?;
                            for (label, due) in starter_us_tax_installments(tp.year) {
                                let mut inst = Map::new();
                                inst.insert("tax_year_id".to_string(), Value::from(id));
                                inst.insert("period_label".to_string(), Value::from(label));
                                inst.insert("due_date".to_string(), Value::from(due.to_string()));
                                inst.insert("amount_due".to_string(), Value::Null);
                                inst.insert("version".to_string(), Value::from(1));
                                tx.insert("tax_installment", inst).map_err(map_kit_err)?;
                            }
                            tax_year_cache.insert(tp.year, id);
                            id
                        };

                        let mut pay = Map::new();
                        pay.insert("tax_year_id".to_string(), Value::from(ty_id));
                        pay.insert("paid_on".to_string(), Value::from(tp.paid_on.to_string()));
                        pay.insert("amount".to_string(), Value::from(tp.amount_minor));
                        pay.insert("processor_fee".to_string(), Value::from(tp.processor_fee_minor));
                        pay.insert(
                            "processor_name".to_string(),
                            tp.processor_name.as_deref().map_or(Value::Null, Value::from),
                        );
                        pay.insert(
                            "site_url".to_string(),
                            tp.site_url.as_deref().map_or(Value::Null, Value::from),
                        );
                        pay.insert(
                            "confirmation_number".to_string(),
                            tp.confirmation_number.as_deref().map_or(Value::Null, Value::from),
                        );
                        pay.insert(
                            "eft_number".to_string(),
                            tp.eft_number.as_deref().map_or(Value::Null, Value::from),
                        );
                        pay.insert("notes".to_string(), tp.notes.as_deref().map_or(Value::Null, Value::from));
                        pay.insert("version".to_string(), Value::from(1));
                        tx.insert("tax_payment", pay).map_err(map_kit_err)?;
                        rows_imported += 1;
                    }
                    ImportRowPayload::PinnedLink(pl) => {
                        let ty_id = pl.year.and_then(|y| tax_year_cache.get(&y).copied());
                        let mut rec = Map::new();
                        rec.insert("label".to_string(), Value::from(pl.label.as_str()));
                        rec.insert("url".to_string(), Value::from(pl.url.as_str()));
                        rec.insert("tax_year_id".to_string(), ty_id.map_or(Value::Null, Value::from));
                        rec.insert("notes".to_string(), pl.notes.as_deref().map_or(Value::Null, Value::from));
                        rec.insert("version".to_string(), Value::from(1));
                        tx.insert("pinned_link", rec).map_err(map_kit_err)?;
                        rows_imported += 1;
                    }
                }
            }

            let imported_at = now_unix_secs();
            let unallocated_json = serde_json::to_string(&unallocated_per_snapshot)
                .map_err(|e| BookError::Other(e.to_string()))?;
            let mut rep_row = Map::new();
            rep_row.insert(
                "source_file_name".to_string(),
                Value::from(plan.source_file_name.as_str()),
            );
            rep_row.insert("imported_at".to_string(), Value::from(imported_at));
            rep_row.insert("rows_imported".to_string(), Value::from(rows_imported));
            rep_row.insert("rows_skipped".to_string(), Value::from(rows_skipped));
            rep_row.insert("unallocated_json".to_string(), Value::from(unallocated_json));
            rep_row.insert("version".to_string(), Value::from(1));
            let inserted_report = tx.insert("import_report", rep_row).map_err(map_kit_err)?;
            let report_id = inserted_report
                .values
                .get("id")
                .and_then(Value::as_i64)
                .ok_or_else(|| BookError::Other("import_report.id missing".into()))?;

            // Injected test hook: abort the entire single transaction right after the final insert!
            if self.fail_last_import_insert {
                drop(tx);
                return Err(BookError::Other(
                    "injected failure on last import insert".to_string(),
                ));
            }

            tx.commit().map_err(map_kit_err)?;
            self.invalidate_obs_cache();
            Ok(ImportReport {
                id: report_id,
                source_file_name: plan.source_file_name,
                imported_at,
                rows_imported,
                rows_skipped,
                unallocated_per_snapshot,
            })
        }

        /// Lists all stored import mapping reports, newest first.
        pub fn list_import_reports(&self) -> Result<Vec<ImportReport>, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let tx = db.begin().map_err(map_kit_err)?;
            let mut out = Vec::new();
            for row in tx.all_rows("import_report").map_err(map_kit_err)? {
                let id = row.values.get("id").and_then(Value::as_i64).unwrap_or(0);
                let source_file_name = row
                    .values
                    .get("source_file_name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                let imported_at = row
                    .values
                    .get("imported_at")
                    .and_then(Value::as_i64)
                    .unwrap_or(0);
                let rows_imported = row
                    .values
                    .get("rows_imported")
                    .and_then(Value::as_i64)
                    .unwrap_or(0);
                let rows_skipped = row
                    .values
                    .get("rows_skipped")
                    .and_then(Value::as_i64)
                    .unwrap_or(0);
                let unallocated_per_snapshot: Vec<SnapshotUnallocatedReport> = row
                    .values
                    .get("unallocated_json")
                    .and_then(Value::as_str)
                    .and_then(|s| serde_json::from_str(s).ok())
                    .unwrap_or_default();
                out.push(ImportReport {
                    id,
                    source_file_name,
                    imported_at,
                    rows_imported,
                    rows_skipped,
                    unallocated_per_snapshot,
                });
            }
            out.sort_by(|a, b| b.imported_at.cmp(&a.imported_at).then_with(|| b.id.cmp(&a.id)));
            Ok(out)
        }
    }
}
