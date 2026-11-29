use std::collections::{HashMap, HashSet};
use std::fmt;

use serde::{Deserialize, Serialize};

use crate::money::{
    is_valid_currency_code, iso4217_currency_scale, parse_minor_units, MAX_CURRENCY_SCALE,
};
use crate::snapshot::Bucket;
use crate::time::Date;
use crate::{BookError, ConstraintKind};

fn default_scale_two() -> u32 {
    2
}

fn redacted_opt(opt: &Option<String>) -> &'static str {
    if opt.is_some() {
        "Some(\"[REDACTED]\")"
    } else {
        "None"
    }
}

/// Resolution chosen by the user when multiple imported rows share `(institution, username, owner)`
/// with disagreeing secrets (`SPEC.md` section 7, `PLAN.md` Task 10).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum LoginConflictResolution {
    KeepSeparateLogins,
    UsePassword { password: String },
}

impl fmt::Debug for LoginConflictResolution {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            LoginConflictResolution::KeepSeparateLogins => f.write_str("KeepSeparateLogins"),
            LoginConflictResolution::UsePassword { .. } => {
                f.write_str("UsePassword { password: \"[REDACTED]\" }")
            }
        }
    }
}

/// Classification/conflict state of one parsed row in an [`ImportPlan`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum ImportRowState {
    Mapped,
    NeedsKind {
        suggestion: Option<String>,
    },
    NeedsCurrencyScale {
        currency: String,
        reason: String,
    },
    Invalid {
        reason: String,
    },
    Conflict {
        conflict_key: String,
        detail: String,
        #[serde(skip_serializing, default)]
        resolution: Option<LoginConflictResolution>,
    },
    Dropped,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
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
    #[serde(skip_serializing, default)]
    pub full_number: Option<String>,
    pub last4: Option<String>,
    #[serde(skip_serializing, default)]
    pub expiration: Option<String>,
    #[serde(skip_serializing, default)]
    pub cvv: Option<String>,
    pub points_balance: Option<i64>,
    #[serde(skip_serializing, default)]
    pub score_secret_note: Option<String>,
    pub login_username: Option<String>,
    #[serde(skip_serializing, default)]
    pub login_password: Option<String>,
    pub login_url: Option<String>,
    pub business: bool,
    pub notes: Option<String>,
    pub login_conflict_key: Option<String>,
    #[serde(skip_serializing, default)]
    pub login_resolution: Option<LoginConflictResolution>,
}

impl fmt::Debug for ImportCardPayload {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ImportCardPayload")
            .field("name", &self.name)
            .field("institution", &self.institution)
            .field("primary_owner", &self.primary_owner)
            .field("due_day", &self.due_day)
            .field("credit_limit_minor", &self.credit_limit_minor)
            .field("balance_minor", &self.balance_minor)
            .field("last_checked", &self.last_checked)
            .field("opened_on", &self.opened_on)
            .field("pending_minor", &self.pending_minor)
            .field("annual_fee_minor", &self.annual_fee_minor)
            .field("autopay_kind", &self.autopay_kind)
            .field("full_number", &redacted_opt(&self.full_number))
            .field("last4", &self.last4)
            .field("expiration", &redacted_opt(&self.expiration))
            .field("cvv", &redacted_opt(&self.cvv))
            .field("points_balance", &self.points_balance)
            .field("score_secret_note", &redacted_opt(&self.score_secret_note))
            .field("login_username", &self.login_username)
            .field("login_password", &redacted_opt(&self.login_password))
            .field("login_url", &self.login_url)
            .field("business", &self.business)
            .field("notes", &self.notes)
            .field("login_conflict_key", &self.login_conflict_key)
            .field("login_resolution", &self.login_resolution)
            .finish()
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportCashPayload {
    pub name: String,
    pub kind: String,
    pub institution: Option<String>,
    pub primary_owner: String,
    pub currency: String,
    #[serde(default = "default_scale_two")]
    pub currency_scale: u32,
    pub apy_bps: Option<i64>,
    pub balance_minor: Option<i64>,
    #[serde(skip_serializing, default)]
    pub raw_balance: Option<String>,
    pub last_checked: Option<Date>,
    #[serde(skip_serializing, default)]
    pub account_number: Option<String>,
    pub last4: Option<String>,
    pub routing_number: Option<String>,
    #[serde(skip_serializing, default)]
    pub member_number: Option<String>,
    pub min_balance_waive_fee: Option<i64>,
    #[serde(skip_serializing, default)]
    pub raw_min_balance: Option<String>,
    pub login_username: Option<String>,
    #[serde(skip_serializing, default)]
    pub login_password: Option<String>,
    pub login_url: Option<String>,
    pub notes: Option<String>,
    pub login_conflict_key: Option<String>,
    #[serde(skip_serializing, default)]
    pub login_resolution: Option<LoginConflictResolution>,
}

impl fmt::Debug for ImportCashPayload {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ImportCashPayload")
            .field("name", &self.name)
            .field("kind", &self.kind)
            .field("institution", &self.institution)
            .field("primary_owner", &self.primary_owner)
            .field("currency", &self.currency)
            .field("currency_scale", &self.currency_scale)
            .field("apy_bps", &self.apy_bps)
            .field("balance_minor", &self.balance_minor)
            .field("last_checked", &self.last_checked)
            .field("account_number", &redacted_opt(&self.account_number))
            .field("last4", &self.last4)
            .field("routing_number", &self.routing_number)
            .field("member_number", &redacted_opt(&self.member_number))
            .field("min_balance_waive_fee", &self.min_balance_waive_fee)
            .field("login_username", &self.login_username)
            .field("login_password", &redacted_opt(&self.login_password))
            .field("login_url", &self.login_url)
            .field("notes", &self.notes)
            .field("login_conflict_key", &self.login_conflict_key)
            .field("login_resolution", &self.login_resolution)
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportInvestmentPayload {
    pub name: String,
    pub kind: Option<String>,
    pub bucket: Option<Bucket>,
    pub institution: Option<String>,
    pub primary_owner: String,
    pub currency: String,
    #[serde(default = "default_scale_two")]
    pub currency_scale: u32,
    pub balance_minor: Option<i64>,
    #[serde(skip_serializing, default)]
    pub raw_balance: Option<String>,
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

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportTaxPaymentPayload {
    pub year: i32,
    pub paid_on: Date,
    pub amount_minor: i64,
    pub processor_fee_minor: i64,
    pub processor_name: Option<String>,
    #[serde(skip_serializing, default)]
    pub confirmation_number: Option<String>,
    #[serde(skip_serializing, default)]
    pub eft_number: Option<String>,
    pub site_url: Option<String>,
    pub notes: Option<String>,
}

impl fmt::Debug for ImportTaxPaymentPayload {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ImportTaxPaymentPayload")
            .field("year", &self.year)
            .field("paid_on", &self.paid_on)
            .field("amount_minor", &self.amount_minor)
            .field("processor_fee_minor", &self.processor_fee_minor)
            .field("processor_name", &self.processor_name)
            .field(
                "confirmation_number",
                &redacted_opt(&self.confirmation_number),
            )
            .field("eft_number", &redacted_opt(&self.eft_number))
            .field("site_url", &self.site_url)
            .field("notes", &self.notes)
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportPinnedLinkPayload {
    pub year: Option<i32>,
    pub label: String,
    pub url: String,
    pub notes: Option<String>,
}

/// Non-secret summary payload for an unrecognized sheet row or invalid/incomplete row that
/// cannot be silently dropped (`SPEC.md` section 19).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportUnmappedPayload {
    pub summary: String,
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
    Unmapped(ImportUnmappedPayload),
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

fn is_blank_or_dash(raw: &str) -> bool {
    let t = raw.trim();
    t.is_empty() || matches!(t, "-" | "—" | "–" | "N/A" | "n/a")
}

/// Parses an optional money cell into exact `i64` minor units for `scale`.
///
/// Returns `Ok(None)` ONLY for blank or dash markers (`""`, `"-"`, `"—"`, `"–"`, `"N/A"`).
/// Any malformed, non-numeric, double-signed, badly grouped, or overflowing input returns
/// `Err(BookError::ImportParse)`.
fn parse_money_opt(raw: &str, scale: u32) -> Result<Option<i64>, BookError> {
    if is_blank_or_dash(raw) {
        return Ok(None);
    }
    let mut s = raw.trim();
    let mut negative = false;
    let mut has_sign = false;

    if let Some(inner) = s.strip_prefix('(').and_then(|t| t.strip_suffix(')')) {
        negative = true;
        has_sign = true;
        s = inner.trim();
    }
    if let Some(rest) = s.strip_prefix('-') {
        if has_sign {
            return Err(BookError::ImportParse(format!(
                "invalid money value '{raw}'"
            )));
        }
        negative = true;
        has_sign = true;
        s = rest.trim();
    } else if let Some(rest) = s.strip_prefix('+') {
        if has_sign {
            return Err(BookError::ImportParse(format!(
                "invalid money value '{raw}'"
            )));
        }
        has_sign = true;
        s = rest.trim();
    }

    let after_sym = s.trim_start_matches(['$', '€', '£', '¥', '฿']);
    let had_leading_sym = after_sym.len() != s.len();
    s = after_sym.trim();

    if let Some(rest) = s.strip_prefix('-') {
        if !had_leading_sym || has_sign {
            return Err(BookError::ImportParse(format!(
                "invalid money value '{raw}'"
            )));
        }
        negative = true;
        s = rest.trim();
    } else if let Some(rest) = s.strip_prefix('+') {
        if !had_leading_sym || has_sign {
            return Err(BookError::ImportParse(format!(
                "invalid money value '{raw}'"
            )));
        }
        s = rest.trim();
    }

    s = s.trim_end_matches(['$', '€', '£', '¥', '฿']).trim();
    if s.is_empty() || s.starts_with(['+', '-']) || s.chars().any(char::is_whitespace) {
        return Err(BookError::ImportParse(format!(
            "invalid money value '{raw}'"
        )));
    }

    let mut dot_parts = s.split('.');
    let int_part = dot_parts.next().unwrap_or("");
    let frac_part = dot_parts.next();
    if dot_parts.next().is_some() {
        return Err(BookError::ImportParse(format!(
            "invalid money value '{raw}'"
        )));
    }
    if let Some(frac) = frac_part {
        if frac.contains(',') || !frac.bytes().all(|b| b.is_ascii_digit()) {
            return Err(BookError::ImportParse(format!(
                "invalid money value '{raw}'"
            )));
        }
    }

    let has_commas = int_part.contains(',');
    if has_commas {
        let mut groups = int_part.split(',');
        let first = groups.next().unwrap_or("");
        if first.is_empty()
            || first.len() > 3
            || !first.bytes().all(|b| b.is_ascii_digit())
            || groups.any(|g| g.len() != 3 || !g.bytes().all(|b| b.is_ascii_digit()))
        {
            return Err(BookError::ImportParse(format!(
                "invalid thousands grouping in money value '{raw}'"
            )));
        }
    }

    if !negative && !has_commas {
        return parse_minor_units(s, scale).map(Some).map_err(|e| {
            BookError::ImportParse(format!("invalid money '{raw}' (scale {scale}): {e}"))
        });
    }

    let mut canonical = String::with_capacity(s.len() + usize::from(negative));
    if negative {
        canonical.push('-');
    }
    if has_commas {
        for group in int_part.split(',') {
            canonical.push_str(group);
        }
        if let Some(frac) = frac_part {
            canonical.push('.');
            canonical.push_str(frac);
        }
    } else {
        canonical.push_str(s);
    }

    parse_minor_units(&canonical, scale)
        .map(Some)
        .map_err(|e| BookError::ImportParse(format!("invalid money '{raw}' (scale {scale}): {e}")))
}

impl ImportPlan {
    /// Returns a clone of this import plan with all secret fields cleared, suitable for safe
    /// display or logging without exposing plaintext credentials or card numbers.
    pub fn redacted(&self) -> ImportPlan {
        let rows = self
            .rows
            .iter()
            .map(|r| {
                let state = match &r.state {
                    ImportRowState::Conflict {
                        conflict_key,
                        detail,
                        ..
                    } => ImportRowState::Conflict {
                        conflict_key: conflict_key.clone(),
                        detail: detail.clone(),
                        resolution: None,
                    },
                    other => other.clone(),
                };
                let payload = match &r.payload {
                    ImportRowPayload::Card(c) => {
                        let mut clean = c.clone();
                        clean.full_number = None;
                        clean.expiration = None;
                        clean.cvv = None;
                        clean.score_secret_note = None;
                        clean.login_password = None;
                        clean.login_resolution = None;
                        ImportRowPayload::Card(clean)
                    }
                    ImportRowPayload::Cash(c) => {
                        let mut clean = c.clone();
                        clean.account_number = None;
                        clean.member_number = None;
                        clean.login_password = None;
                        clean.login_resolution = None;
                        ImportRowPayload::Cash(clean)
                    }
                    ImportRowPayload::TaxPayment(t) => {
                        let mut clean = t.clone();
                        clean.confirmation_number = None;
                        clean.eft_number = None;
                        ImportRowPayload::TaxPayment(clean)
                    }
                    other => other.clone(),
                };
                ImportRow {
                    row_index: r.row_index,
                    sheet_name: r.sheet_name.clone(),
                    source_row: r.source_row,
                    state,
                    payload,
                }
            })
            .collect();
        ImportPlan {
            source_file_name: self.source_file_name.clone(),
            rows,
        }
    }

    /// Explicitly confirms the decimal scale for a custom currency/unit (e.g. `BTC` -> `8`)
    /// across all matching rows in this plan, re-parsing their raw money cells with `scale`.
    pub fn set_currency_scale(&mut self, currency: &str, scale: u32) -> Result<(), BookError> {
        let code = currency.trim().to_ascii_uppercase();
        if !is_valid_currency_code(&code) || scale > MAX_CURRENCY_SCALE {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        if let Some(canonical) = iso4217_currency_scale(&code) {
            if scale != canonical {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
        }

        for row in &mut self.rows {
            if row.state == ImportRowState::Dropped {
                continue;
            }
            match &mut row.payload {
                ImportRowPayload::Cash(cash) if cash.currency.eq_ignore_ascii_case(&code) => {
                    cash.currency_scale = scale;
                    if let Some(ref raw_bal) = cash.raw_balance {
                        match parse_money_opt(raw_bal, scale) {
                            Ok(val) => cash.balance_minor = val,
                            Err(err) => {
                                row.state = ImportRowState::Invalid {
                                    reason: err.to_string(),
                                };
                                continue;
                            }
                        }
                    }
                    if let Some(ref raw_min) = cash.raw_min_balance {
                        match parse_money_opt(raw_min, scale) {
                            Ok(val) => cash.min_balance_waive_fee = val,
                            Err(_) if raw_min.chars().any(char::is_alphabetic) => {
                                cash.min_balance_waive_fee = None;
                                if !cash
                                    .notes
                                    .as_deref()
                                    .is_some_and(|n| n.contains(raw_min.as_str()))
                                {
                                    cash.notes = Some(match cash.notes.take() {
                                        Some(prev) => format!("{prev} | {raw_min}"),
                                        None => raw_min.clone(),
                                    });
                                }
                            }
                            Err(err) => {
                                row.state = ImportRowState::Invalid {
                                    reason: err.to_string(),
                                };
                                continue;
                            }
                        }
                    }
                    if matches!(row.state, ImportRowState::NeedsCurrencyScale { .. }) {
                        row.state = ImportRowState::Mapped;
                    }
                }
                ImportRowPayload::Investment(inv) if inv.currency.eq_ignore_ascii_case(&code) => {
                    inv.currency_scale = scale;
                    if let Some(ref raw_bal) = inv.raw_balance {
                        match parse_money_opt(raw_bal, scale) {
                            Ok(val) => inv.balance_minor = val,
                            Err(err) => {
                                row.state = ImportRowState::Invalid {
                                    reason: err.to_string(),
                                };
                                continue;
                            }
                        }
                    }
                    if matches!(row.state, ImportRowState::NeedsCurrencyScale { .. }) {
                        if inv.kind.is_none() {
                            let suggestion = if inv.currency != "USD" {
                                Some("checking".to_string())
                            } else {
                                Some("brokerage".to_string())
                            };
                            row.state = ImportRowState::NeedsKind { suggestion };
                        } else {
                            row.state = ImportRowState::Mapped;
                        }
                    }
                }
                _ => {}
            }
        }
        self.refresh_login_conflicts();
        Ok(())
    }

    /// Scans non-dropped unresolved `Card`/`Cash` rows for disagreeing passwords sharing the same
    /// `(institution, username, owner)` conflict key and marks matching `Mapped` rows as
    /// [`ImportRowState::Conflict`].
    pub(crate) fn refresh_login_conflicts(&mut self) {
        let mut passwords_by_key: HashMap<&str, HashSet<&str>> = HashMap::new();
        for row in &self.rows {
            if row.state == ImportRowState::Dropped {
                continue;
            }
            let triple = match &row.payload {
                ImportRowPayload::Card(c) => (
                    c.login_conflict_key.as_deref(),
                    c.login_password.as_deref(),
                    c.login_resolution.is_some(),
                ),
                ImportRowPayload::Cash(c) => (
                    c.login_conflict_key.as_deref(),
                    c.login_password.as_deref(),
                    c.login_resolution.is_some(),
                ),
                _ => (None, None, false),
            };
            if triple.2 {
                continue;
            }
            if let (Some(k), Some(pwd)) = (
                triple.0,
                triple.1.map(str::trim).filter(|s| !s.is_empty()),
            ) {
                passwords_by_key.entry(k).or_default().insert(pwd);
            }
        }
        let conflicting_keys: HashSet<String> = passwords_by_key
            .into_iter()
            .filter(|(_, pwds)| pwds.len() > 1)
            .map(|(k, _)| k.to_string())
            .collect();
        if conflicting_keys.is_empty() {
            return;
        }
        for row in &mut self.rows {
            if row.state != ImportRowState::Mapped {
                continue;
            }
            let (maybe_key, resolved) = match &row.payload {
                ImportRowPayload::Card(c) => (
                    c.login_conflict_key.as_deref(),
                    c.login_resolution.is_some(),
                ),
                ImportRowPayload::Cash(c) => (
                    c.login_conflict_key.as_deref(),
                    c.login_resolution.is_some(),
                ),
                _ => (None, false),
            };
            if resolved {
                continue;
            }
            if let Some(k) = maybe_key {
                if conflicting_keys.contains(k) {
                    row.state = ImportRowState::Conflict {
                        conflict_key: k.to_string(),
                        detail: "Disagreeing passwords for shared (institution, username, owner) login"
                            .to_string(),
                        resolution: None,
                    };
                }
            }
        }
    }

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
                if matches!(row.state, ImportRowState::NeedsKind { .. }) {
                    row.state = ImportRowState::Mapped;
                }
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

    /// Resolves all non-dropped rows sharing `conflict_key` according to the user's choice,
    /// including rows still awaiting a currency scale so resolution order does not matter.
    pub fn resolve_login_conflict(
        &mut self,
        conflict_key: &str,
        resolution: LoginConflictResolution,
    ) {
        for row in &mut self.rows {
            if row.state == ImportRowState::Dropped {
                continue;
            }
            let matches_state = matches!(
                &row.state,
                ImportRowState::Conflict { conflict_key: k, .. } if k == conflict_key
            );
            let matches_payload_key = match &row.payload {
                ImportRowPayload::Card(c) => c.login_conflict_key.as_deref() == Some(conflict_key),
                ImportRowPayload::Cash(c) => c.login_conflict_key.as_deref() == Some(conflict_key),
                _ => false,
            };
            if matches_state || matches_payload_key {
                match &mut row.payload {
                    ImportRowPayload::Card(c) => {
                        c.login_resolution = Some(resolution.clone());
                    }
                    ImportRowPayload::Cash(c) => {
                        c.login_resolution = Some(resolution.clone());
                    }
                    _ => {}
                }
                if matches_state {
                    row.state = ImportRowState::Mapped;
                }
            }
        }
    }
}

/// Parses an obvious `(bureau, score, recorded_on)` tuple from a card `Score` scratch cell
/// (`SPEC.md` sections 8, 17, 19).
///
/// Requires ALL three components:
/// 1. Explicit standalone keyword `"FICO"`, `"Experian"`, `"Equifax"`, or `"TransUnion"`,
/// 2. A plausible credit score integer in `300..=850` immediately following that bureau keyword
///    (never promoting a PIN or preceding 3-digit token), and
/// 3. An explicit civil date (`YYYY-MM-DD` or `M/D/YYYY`).
///
/// Never guesses PIN tokens or invents dates.
pub fn parse_obvious_credit_score(cell: &str) -> Option<(String, i64, Date)> {
    let trimmed = cell.trim();
    if trimmed.is_empty() {
        return None;
    }

    let mut found_date: Option<Date> = None;
    let mut found_bureau_score: Option<(&'static str, i64)> = None;

    for clause in trimmed.split([';', '|', '\n']) {
        let mut active_bureau: Option<(&'static str, usize)> = None;

        for raw_tok in clause.split(|c: char| {
            c.is_whitespace() || matches!(c, ',' | '(' | ')' | '[' | ']' | ':' | '=')
        }) {
            let tok = raw_tok.trim_matches(|c: char| matches!(c, '.' | '!' | '?'));
            if tok.is_empty() {
                continue;
            }

            if let Some(canonical_bureau) = if tok.eq_ignore_ascii_case("fico") {
                Some("FICO")
            } else if tok.eq_ignore_ascii_case("experian") {
                Some("Experian")
            } else if tok.eq_ignore_ascii_case("equifax") {
                Some("Equifax")
            } else if tok.eq_ignore_ascii_case("transunion") {
                Some("TransUnion")
            } else {
                None
            } {
                active_bureau = Some((canonical_bureau, 0));
                continue;
            }

            if [
                "pin", "cvv", "csv", "code", "passcode", "last4", "min", "pay", "payment",
            ]
            .iter()
            .any(|kw| tok.eq_ignore_ascii_case(kw))
            {
                active_bureau = None;
                continue;
            }

            if found_date.is_none() {
                if let Some(d) = parse_civil_date_str(tok) {
                    found_date = Some(d);
                    continue;
                }
            }

            if let Some((bureau, dist)) = active_bureau {
                if found_bureau_score.is_none() && tok.chars().all(|c| c.is_ascii_digit()) {
                    if let Ok(n) = tok.parse::<i64>() {
                        if (300..=850).contains(&n) && dist <= 2 {
                            found_bureau_score = Some((bureau, n));
                            active_bureau = None;
                            continue;
                        }
                    }
                }
                if dist < 2 {
                    active_bureau = Some((bureau, dist + 1));
                } else {
                    active_bureau = None;
                }
            }
        }
    }

    match (found_bureau_score, found_date) {
        (Some((bureau, score)), Some(date)) => Some((bureau.to_string(), score, date)),
        _ => None,
    }
}

fn parse_civil_date_str(raw: &str) -> Option<Date> {
    let s = raw.trim();
    if let Some(d) = Date::parse_iso(s) {
        return Some(d);
    }
    let mut parts = s.split('/');
    let m_str = parts.next()?;
    let d_str = parts.next()?;
    let y_str = parts.next()?;
    if parts.next().is_some() {
        return None;
    }
    if m_str.is_empty()
        || d_str.is_empty()
        || y_str.len() != 4
        || !m_str.bytes().all(|b| b.is_ascii_digit())
        || !d_str.bytes().all(|b| b.is_ascii_digit())
        || !y_str.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let m: u8 = m_str.parse().ok()?;
    let d: u8 = d_str.parse().ok()?;
    let y: i32 = y_str.parse().ok()?;
    Date::try_from_ymd(y, m, d)
}

#[cfg(feature = "engine")]
mod engine_import {
    use std::collections::{HashMap, HashSet};
    use std::path::Path;

    use calamine::{open_workbook_auto, Data, Reader};
    use mongreldb_kit::Transaction;
    use serde_json::{Map, Value};

    use crate::book::{insert_observation_in_txn, load_settings_in_txn, map_kit_err};
    use crate::money::{
        is_valid_currency_code, iso4217_currency_scale, parse_minor_units, MAX_CURRENCY_SCALE,
    };
    use crate::row_util::{
        derive_last4, now_unix_secs, row_bool, row_i64, row_req_i64, row_str, row_str_or_empty,
    };
    use crate::schema::INVESTMENT_KINDS;
    use crate::snapshot::{load_currency_scales, save_imported_snapshot_in_txn, Bucket};
    use crate::tax::starter_us_tax_installments;
    use crate::time::Date;
    use crate::{Book, BookError, ConstraintKind};

    use super::{
        is_blank_or_dash, parse_civil_date_str, parse_money_opt, parse_obvious_credit_score,
        ImportBudgetPayload, ImportCardPayload, ImportCashPayload, ImportInvestmentPayload,
        ImportPinnedLinkPayload, ImportPlan, ImportPolicyPayload, ImportReport,
        ImportRetirementPayload, ImportRow, ImportRowPayload, ImportRowState,
        ImportSnapshotPayload, ImportTaxPaymentPayload, ImportUnmappedPayload,
        LoginConflictResolution, SnapshotUnallocatedReport,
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
        "contribution_limit",
        "institution",
        "login",
        "custom_column_def",
        "custom_column_value",
        "attachment_meta",
        "attachment_blob",
        "attachment_chunk",
    ];

    fn format_excel_float(f: f64) -> String {
        if !f.is_finite() {
            return "<invalid-float>".to_string();
        }
        // `i64::MAX as f64` rounds up to 2^63; strict `<` prevents silent saturation to `i64::MAX`.
        if f.fract() == 0.0 && f >= (i64::MIN as f64) && f < (i64::MAX as f64) {
            return (f as i64).to_string();
        }
        // Clean IEEE 754 representation artifacts from spreadsheet formulas (e.g. `=19.99 - 0.01`
        // stored as `19.979999999999997` or `=0.1 + 0.2` stored as `0.30000000000000004`) while
        // preserving every distinct 15-significant-digit decimal (4 * f64::EPSILON < 1e-15).
        let abs = f.abs();
        if abs > 0.0 && abs < 1e15 {
            const MAX_EXACT_SCALED: f64 = (1u64 << 52) as f64;
            let tol = abs * (4.0 * f64::EPSILON);
            let mut factor = 1.0_f64;
            for prec in 0usize..=10 {
                let scaled = f * factor;
                if scaled.abs() >= MAX_EXACT_SCALED {
                    break;
                }
                let rounded = scaled.round() / factor;
                if (rounded - f).abs() <= tol {
                    let mut s = format!("{rounded:.prec$}");
                    if prec > 0 {
                        while s.ends_with('0') {
                            s.pop();
                        }
                        if s.ends_with('.') {
                            s.pop();
                        }
                    }
                    if s == "-0" {
                        return "0".to_string();
                    }
                    return s;
                }
                factor *= 10.0;
            }
        }
        format!("{f}")
    }

    pub(super) fn cell_to_string(cell: &Data) -> String {
        match cell {
            Data::Empty => String::new(),
            Data::String(s) | Data::DateTimeIso(s) | Data::DurationIso(s) => s.clone(),
            Data::Int(i) => i.to_string(),
            Data::Float(f) => format_excel_float(*f),
            Data::Bool(b) => b.to_string(),
            Data::DateTime(dt) => {
                let raw = dt.as_f64();
                if dt.is_duration() || !raw.is_finite() || !(0.0..2_958_466.0).contains(&raw) {
                    return "<invalid-excel-date>".to_string();
                }
                // Respect workbook 1900 vs 1904 date epoch via calamine's epoch-aware decoder.
                // Reject `y < 1900` (1900-epoch serial `0.x` time-only cells decode as 1899-12-31)
                // and bogus 1900-02-29 (serial 60, rejected by `Date::try_from_ymd`).
                let (y, m, d, _, _, _, _) = dt.to_ymd_hms_milli();
                if y < 1900 {
                    return "<invalid-excel-date>".to_string();
                }
                match Date::try_from_ymd(i32::from(y), m, d) {
                    Some(date) => date.to_string(),
                    None => "<invalid-excel-date>".to_string(),
                }
            }
            Data::Error(e) => format!("<excel-error:{e:?}>"),
        }
    }

    fn clean_cell(raw: &str) -> Option<String> {
        let t = raw.trim();
        if t.is_empty() {
            None
        } else {
            Some(t.to_string())
        }
    }

    fn parse_civil_date_opt(raw: &str) -> Result<Option<Date>, BookError> {
        if is_blank_or_dash(raw) {
            return Ok(None);
        }
        parse_civil_date_str(raw)
            .map(Some)
            .ok_or_else(|| BookError::ImportParse(format!("invalid date value '{raw}'")))
    }

    pub(super) fn parse_percent_bps(raw: &str) -> Result<Option<i64>, BookError> {
        if is_blank_or_dash(raw) {
            return Ok(None);
        }
        let trimmed = raw.trim();
        let t = trimmed.strip_suffix('%').unwrap_or(trimmed).trim();
        if t.is_empty() {
            return Err(BookError::ImportParse(format!(
                "invalid percent value '{raw}'"
            )));
        }
        parse_minor_units(t, 2)
            .map(Some)
            .map_err(|e| BookError::ImportParse(format!("invalid percent '{raw}': {e}")))
    }

    fn parse_bool_flag(raw: &str) -> bool {
        let trimmed = raw.trim();
        ["y", "yes", "true", "1", "x", "bus"]
            .iter()
            .any(|kw| trimmed.eq_ignore_ascii_case(kw))
    }

    pub(super) fn parse_i64_opt(raw: &str) -> Result<Option<i64>, BookError> {
        if is_blank_or_dash(raw) {
            return Ok(None);
        }
        let trimmed = raw.trim();
        if !trimmed.contains(',') {
            return trimmed
                .parse::<i64>()
                .map(Some)
                .map_err(|_| BookError::ImportParse(format!("invalid integer value '{raw}'")));
        }
        let (sign, digits) = if let Some(rest) = trimmed.strip_prefix('-') {
            (Some('-'), rest)
        } else if let Some(rest) = trimmed.strip_prefix('+') {
            (None, rest)
        } else {
            (None, trimmed)
        };
        let mut groups = digits.split(',');
        let first = groups.next().unwrap_or("");
        if first.is_empty()
            || first.len() > 3
            || !first.bytes().all(|b| b.is_ascii_digit())
            || groups.any(|g| g.len() != 3 || !g.bytes().all(|b| b.is_ascii_digit()))
        {
            return Err(BookError::ImportParse(format!(
                "invalid integer grouping '{raw}'"
            )));
        }
        let mut clean = String::with_capacity(trimmed.len());
        if let Some(s) = sign {
            clean.push(s);
        }
        for group in digits.split(',') {
            clean.push_str(group);
        }
        clean
            .parse::<i64>()
            .map(Some)
            .map_err(|_| BookError::ImportParse(format!("invalid integer value '{raw}'")))
    }

    fn resolve_currency_scale(code: &str, book_scales: &HashMap<String, u32>) -> Option<u32> {
        let norm = code.trim().to_ascii_uppercase();
        let eff = if norm.is_empty() { "USD" } else { norm.as_str() };
        if let Some(&s) = book_scales.get(eff) {
            return Some(s);
        }
        iso4217_currency_scale(eff)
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

    fn login_key_parts(inst: Option<&str>, user: Option<&str>, owner: &str) -> Option<String> {
        let u = user?.trim();
        if u.is_empty() {
            return None;
        }
        let i = inst
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Imported Institution");
        Some(format!(
            "{}|{}|{}",
            i.to_ascii_lowercase(),
            u.to_ascii_lowercase(),
            owner.trim().to_ascii_lowercase()
        ))
    }

    fn login_key(inst: &Option<String>, user: &Option<String>, owner: &str) -> Option<String> {
        login_key_parts(inst.as_deref(), user.as_deref(), owner)
    }

    fn book_has_existing_user_data_in_txn(tx: &Transaction<'_>) -> Result<bool, BookError> {
        for table in USER_DATA_TABLES {
            let rows = tx.all_rows(table).map_err(map_kit_err)?;
            if !rows.is_empty() {
                return Ok(true);
            }
        }
        // Check user-added custom account subtypes (ignoring migration-seeded defaults).
        for row in tx.all_rows("account_subtype").map_err(map_kit_err)? {
            if !row_bool(&row, "seeded") {
                return Ok(true);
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
        let id = row_req_i64(&inserted, "person", "id")?;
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
        let id = row_req_i64(&inserted, "institution", "id")?;
        cache.insert(key, id);
        Ok(id)
    }

    fn ensure_currency_in_txn(
        tx: &mut Transaction<'_>,
        code: &str,
        scale: u32,
    ) -> Result<String, BookError> {
        if scale > MAX_CURRENCY_SCALE {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        let upper = code.trim().to_ascii_uppercase();
        let eff = if upper.is_empty() {
            "USD".to_string()
        } else if !is_valid_currency_code(&upper) {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        } else {
            upper
        };
        if let Some(existing) = tx
            .get_by_pk("currency", &Value::from(eff.as_str()))
            .map_err(map_kit_err)?
        {
            let existing_scale = row_i64(&existing, "scale")
                .and_then(|s| u32::try_from(s).ok())
                .ok_or_else(|| BookError::Other("currency.scale invalid".into()))?;
            if existing_scale != scale {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
        } else {
            let mut rec = Map::new();
            rec.insert("code".to_string(), Value::from(eff.as_str()));
            rec.insert("scale".to_string(), Value::from(i64::from(scale)));
            tx.insert("currency", rec).map_err(map_kit_err)?;
        }
        Ok(eff)
    }

    fn insert_login_row_in_txn(
        tx: &mut Transaction<'_>,
        inst_id: i64,
        owner_id: i64,
        username: &str,
        password: Option<&str>,
        url: Option<&str>,
    ) -> Result<i64, BookError> {
        let mut row = Map::new();
        row.insert("institution_id".to_string(), Value::from(inst_id));
        row.insert("person_id".to_string(), Value::from(owner_id));
        row.insert("username".to_string(), Value::from(username));
        row.insert(
            "password".to_string(),
            password.map_or(Value::Null, Value::from),
        );
        row.insert("url".to_string(), url.map_or(Value::Null, Value::from));
        let inserted = tx.insert("login", row).map_err(map_kit_err)?;
        row_req_i64(&inserted, "login", "id")
    }

    fn ensure_tax_year_in_txn(
        tx: &mut Transaction<'_>,
        tax_year_cache: &mut HashMap<i32, i64>,
        year: i32,
    ) -> Result<i64, BookError> {
        if let Some(&id) = tax_year_cache.get(&year) {
            return Ok(id);
        }
        let mut ty = Map::new();
        ty.insert("year".to_string(), Value::from(year));
        ty.insert("version".to_string(), Value::from(1));
        let ins_ty = tx.insert("tax_year", ty).map_err(map_kit_err)?;
        let id = row_req_i64(&ins_ty, "tax_year", "id")?;
        for (label, due) in starter_us_tax_installments(year) {
            let mut inst = Map::new();
            inst.insert("tax_year_id".to_string(), Value::from(id));
            inst.insert("period_label".to_string(), Value::from(label));
            inst.insert("due_date".to_string(), Value::from(due.to_string()));
            inst.insert("amount_due".to_string(), Value::Null);
            inst.insert("version".to_string(), Value::from(1));
            tx.insert("tax_installment", inst).map_err(map_kit_err)?;
        }
        tax_year_cache.insert(year, id);
        Ok(id)
    }

    struct LoginGroupDefaults {
        password: Option<String>,
        url: Option<String>,
    }

    /// Ensures a `login` row exists and returns `(login_id, differing_row_url)`.
    ///
    /// - Preserves URL-only rows even when `username` is blank.
    /// - Uses pre-resolved `group_defaults` so `[None, Some(pw)]` shared groups keep the password
    ///   regardless of row order.
    /// - When a row merges into a shared login whose stored URL differs from the row's own URL,
    ///   returns `differing_row_url = Some(row_url)` so the caller preserves it on the account.
    #[allow(clippy::too_many_arguments)]
    fn ensure_login_in_txn(
        tx: &mut Transaction<'_>,
        inst_cache: &mut HashMap<String, i64>,
        login_cache: &mut HashMap<String, (i64, Option<String>)>,
        group_defaults: &HashMap<String, LoginGroupDefaults>,
        institution: Option<&str>,
        owner_id: i64,
        owner_name: &str,
        username: Option<&str>,
        password: Option<&str>,
        url: Option<&str>,
        resolution: Option<&LoginConflictResolution>,
    ) -> Result<(Option<i64>, Option<String>), BookError> {
        let clean_user = username.map(str::trim).filter(|s| !s.is_empty());
        let clean_url = url.map(str::trim).filter(|s| !s.is_empty());
        let row_password = match resolution {
            Some(LoginConflictResolution::UsePassword { password: chosen }) => {
                Some(chosen.as_str())
            }
            _ => password.map(str::trim).filter(|s| !s.is_empty()),
        };

        if clean_user.is_none() && clean_url.is_none() && row_password.is_none() {
            return Ok((None, None));
        }

        let inst_name = institution
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Imported Institution");
        let inst_id = ensure_institution_in_txn(tx, inst_cache, inst_name)?;

        // URL-only or blank-username credentials are preserved as their own login row rather
        // than being silently dropped.
        let Some(u) = clean_user else {
            let id = insert_login_row_in_txn(tx, inst_id, owner_id, "", row_password, clean_url)?;
            return Ok((Some(id), None));
        };

        let merge_key = login_key_parts(Some(inst_name), Some(u), owner_name)
            .expect("non-empty username yields login key");

        let keep_separate = matches!(resolution, Some(LoginConflictResolution::KeepSeparateLogins));

        if keep_separate {
            let sep_key = format!("{merge_key}|pwd:{}", row_password.unwrap_or(""));
            if let Some((id, stored_url)) = login_cache.get(&sep_key) {
                let differing = clean_url
                    .filter(|u_row| stored_url.as_deref() != Some(*u_row))
                    .map(ToOwned::to_owned);
                return Ok((Some(*id), differing));
            }
            let id = insert_login_row_in_txn(tx, inst_id, owner_id, u, row_password, clean_url)?;
            login_cache.insert(sep_key, (id, clean_url.map(ToOwned::to_owned)));
            return Ok((Some(id), None));
        }

        if let Some((id, stored_url)) = login_cache.get(&merge_key) {
            let differing = clean_url
                .filter(|u_row| stored_url.as_deref() != Some(*u_row))
                .map(ToOwned::to_owned);
            return Ok((Some(*id), differing));
        }

        let defaults = group_defaults.get(&merge_key);
        let merged_password = row_password.or_else(|| defaults.and_then(|d| d.password.as_deref()));
        let merged_url = defaults.and_then(|d| d.url.as_deref()).or(clean_url);

        let id = insert_login_row_in_txn(tx, inst_id, owner_id, u, merged_password, merged_url)?;
        let stored_url_owned = merged_url.map(ToOwned::to_owned);
        let differing = clean_url
            .filter(|u_row| stored_url_owned.as_deref() != Some(*u_row))
            .map(ToOwned::to_owned);
        login_cache.insert(merge_key, (id, stored_url_owned));
        Ok((Some(id), differing))
    }

    fn append_differing_url_to_notes(
        notes: Option<String>,
        differing_url: Option<String>,
    ) -> Option<String> {
        let Some(url) = differing_url else {
            return notes;
        };
        let tag = format!("Login URL: {url}");
        match notes {
            Some(prev) if !prev.is_empty() => Some(format!("{prev} | {tag}")),
            _ => Some(tag),
        }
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

    fn push_invalid_row(
        rows: &mut Vec<ImportRow>,
        next_idx: &mut usize,
        sheet_name: &str,
        source_row: usize,
        reason: impl Into<String>,
        summary: impl Into<String>,
    ) {
        rows.push(ImportRow {
            row_index: *next_idx,
            sheet_name: sheet_name.to_string(),
            source_row,
            state: ImportRowState::Invalid {
                reason: reason.into(),
            },
            payload: ImportRowPayload::Unmapped(ImportUnmappedPayload {
                summary: summary.into(),
            }),
        });
        *next_idx += 1;
    }

    impl Book {
        /// Reads an `.xlsx` or `.ods` workbook and builds a reviewable [`ImportPlan`] without
        /// writing anything to the book (`SPEC.md` section 19, `PLAN.md` Task 10).
        pub fn preview_import(&self, path: &Path) -> Result<ImportPlan, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let (book_scales, reporting_currency, reporting_scale) = {
                let tx = db.begin().map_err(map_kit_err)?;
                let scales = load_currency_scales(&tx)?;
                let settings = load_settings_in_txn(&tx)?;
                let rep_scale = scales
                    .get(&settings.reporting_currency)
                    .copied()
                    .or_else(|| iso4217_currency_scale(&settings.reporting_currency))
                    .unwrap_or(2);
                (scales, settings.reporting_currency, rep_scale)
            };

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
                let header_strs: Vec<String> = header_row.iter().map(cell_to_string).collect();
                let mut headers: HashMap<String, usize> = HashMap::new();
                for (i, raw_h) in header_strs.iter().enumerate() {
                    let key = norm_header(raw_h);
                    if !key.is_empty() {
                        headers.entry(key).or_insert(i);
                    }
                }
                let Some(sheet_kind) = classify_sheet(&sheet_name, &headers) else {
                    // Never silently drop unrecognized sheets containing non-empty rows.
                    let mut emitted_any = false;
                    for (offset, data_row) in iter.enumerate() {
                        let source_row = offset + 2;
                        let str_row: Vec<String> = data_row.iter().map(cell_to_string).collect();
                        if str_row.iter().all(|s| s.trim().is_empty()) {
                            continue;
                        }
                        emitted_any = true;
                        push_invalid_row(
                            &mut rows,
                            &mut next_idx,
                            &sheet_name,
                            source_row,
                            format!("unrecognized sheet '{sheet_name}'"),
                            format!("{sheet_name} row {source_row} (unrecognized sheet)"),
                        );
                    }
                    if !emitted_any && header_strs.iter().any(|s| !s.trim().is_empty()) {
                        push_invalid_row(
                            &mut rows,
                            &mut next_idx,
                            &sheet_name,
                            1,
                            format!("unrecognized sheet '{sheet_name}'"),
                            format!("{sheet_name} row 1 (unrecognized sheet)"),
                        );
                    }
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
                                push_invalid_row(
                                    &mut rows,
                                    &mut next_idx,
                                    &sheet_name,
                                    source_row,
                                    "missing required card name",
                                    format!("{sheet_name} row {source_row}: missing name"),
                                );
                                continue;
                            }
                            let due_day = match parse_i64_opt(get_col(&str_row, &headers, &["da", "dueday"])) {
                                Ok(Some(dd)) if !(1..=31).contains(&dd) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("card '{name}' due_day '{dd}' must be between 1 and 31"),
                                        format!("card '{name}'"),
                                    );
                                    continue;
                                }
                                Ok(v) => v,
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("card '{name}' due_day: {e}"),
                                        format!("card '{name}'"),
                                    );
                                    continue;
                                }
                            };
                            let credit_limit_minor = match parse_money_opt(
                                get_col(&str_row, &headers, &["limit", "creditlimit"]),
                                reporting_scale,
                            ) {
                                Ok(v) => v,
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("card '{name}' credit_limit: {e}"),
                                        format!("card '{name}'"),
                                    );
                                    continue;
                                }
                            };
                            let balance_minor = match parse_money_opt(
                                get_col(&str_row, &headers, &["balance"]),
                                reporting_scale,
                            ) {
                                Ok(v) => v,
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("card '{name}' balance: {e}"),
                                        format!("card '{name}'"),
                                    );
                                    continue;
                                }
                            };
                            let last_checked = match parse_civil_date_opt(get_col(
                                &str_row,
                                &headers,
                                &["checked", "lastchecked"],
                            )) {
                                Ok(v) => v,
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("card '{name}' last_checked: {e}"),
                                        format!("card '{name}'"),
                                    );
                                    continue;
                                }
                            };
                            let opened_on = match parse_civil_date_opt(get_col(
                                &str_row,
                                &headers,
                                &["opened", "openedon"],
                            )) {
                                Ok(v) => v,
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("card '{name}' opened_on: {e}"),
                                        format!("card '{name}'"),
                                    );
                                    continue;
                                }
                            };
                            let pending_minor = match parse_money_opt(
                                get_col(&str_row, &headers, &["auth", "pending"]),
                                reporting_scale,
                            ) {
                                Ok(v) => v,
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("card '{name}' pending: {e}"),
                                        format!("card '{name}'"),
                                    );
                                    continue;
                                }
                            };
                            let annual_fee_minor = match parse_money_opt(
                                get_col(&str_row, &headers, &["af", "annualfee"]),
                                reporting_scale,
                            ) {
                                Ok(v) => v,
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("card '{name}' annual_fee: {e}"),
                                        format!("card '{name}'"),
                                    );
                                    continue;
                                }
                            };
                            let points_balance =
                                match parse_i64_opt(get_col(&str_row, &headers, &["points"])) {
                                    Ok(v) => v,
                                    Err(e) => {
                                        push_invalid_row(
                                            &mut rows,
                                            &mut next_idx,
                                            &sheet_name,
                                            source_row,
                                            format!("card '{name}' points: {e}"),
                                            format!("card '{name}'"),
                                        );
                                        continue;
                                    }
                                };

                            let institution =
                                clean_cell(get_col(&str_row, &headers, &["institution", "issuer"]));
                            let primary_owner =
                                clean_cell(get_col(&str_row, &headers, &["primary", "owner"]))
                                    .unwrap_or_else(|| "Household".to_string());
                            let full_number = clean_cell(get_col(
                                &str_row,
                                &headers,
                                &["fullnumber", "cardnumber"],
                            ));
                            let last4 = clean_cell(get_col(&str_row, &headers, &["last4"]))
                                .or_else(|| full_number.as_deref().and_then(derive_last4));
                            let login_username =
                                clean_cell(get_col(&str_row, &headers, &["username", "login"]));
                            let login_password =
                                clean_cell(get_col(&str_row, &headers, &["password"]));
                            let login_url =
                                clean_cell(get_col(&str_row, &headers, &["loginwebsite", "url"]));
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
                                    due_day,
                                    credit_limit_minor,
                                    balance_minor,
                                    last_checked,
                                    opened_on,
                                    pending_minor,
                                    annual_fee_minor,
                                    autopay_kind: normalize_autopay_kind(get_col(
                                        &str_row,
                                        &headers,
                                        &["autopay"],
                                    )),
                                    full_number,
                                    last4,
                                    expiration: clean_cell(get_col(
                                        &str_row,
                                        &headers,
                                        &["exp", "expiration"],
                                    )),
                                    cvv: clean_cell(get_col(&str_row, &headers, &["csv", "cvv"])),
                                    points_balance,
                                    score_secret_note: get_col_verbatim(
                                        &str_row,
                                        &headers,
                                        &["score"],
                                    ),
                                    login_username,
                                    login_password,
                                    login_url,
                                    business: parse_bool_flag(get_col(
                                        &str_row,
                                        &headers,
                                        &["bus", "business"],
                                    )),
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
                                push_invalid_row(
                                    &mut rows,
                                    &mut next_idx,
                                    &sheet_name,
                                    source_row,
                                    "missing required cash account name",
                                    format!("{sheet_name} row {source_row}: missing name"),
                                );
                                continue;
                            }
                            let currency = clean_cell(get_col(&str_row, &headers, &["currency"]))
                                .unwrap_or_else(|| reporting_currency.clone())
                                .to_ascii_uppercase();
                            let resolved_scale = resolve_currency_scale(&currency, &book_scales);

                            let apy_bps = match parse_percent_bps(get_col(
                                &str_row,
                                &headers,
                                &["rate", "apy"],
                            )) {
                                Ok(v) => v,
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("cash '{name}' rate: {e}"),
                                        format!("cash '{name}'"),
                                    );
                                    continue;
                                }
                            };
                            let last_checked = match parse_civil_date_opt(get_col(
                                &str_row,
                                &headers,
                                &["checked", "lastchecked"],
                            )) {
                                Ok(v) => v,
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("cash '{name}' last_checked: {e}"),
                                        format!("cash '{name}'"),
                                    );
                                    continue;
                                }
                            };

                            let raw_balance_str =
                                get_col(&str_row, &headers, &["balance"]).trim().to_string();
                            let raw_min_str = get_col(
                                &str_row,
                                &headers,
                                &["minbalance", "minimumbalance"],
                            )
                            .trim()
                            .to_string();
                            let mut notes = get_col_verbatim(&str_row, &headers, &["notes"]);

                            let (row_state, currency_scale, balance_minor, min_balance_waive_fee) =
                                match resolved_scale {
                                    Some(scale) => {
                                        let bal = match parse_money_opt(&raw_balance_str, scale) {
                                            Ok(v) => v,
                                            Err(e) => {
                                                push_invalid_row(
                                                    &mut rows,
                                                    &mut next_idx,
                                                    &sheet_name,
                                                    source_row,
                                                    format!("cash '{name}' balance: {e}"),
                                                    format!("cash '{name}'"),
                                                );
                                                continue;
                                            }
                                        };
                                        let min_bal = match parse_money_opt(&raw_min_str, scale) {
                                            Ok(v) => v,
                                            // Per SPEC.md section 8, prose fee-waiver requirements stay in notes.
                                            Err(_) if raw_min_str.chars().any(char::is_alphabetic) => {
                                                let merged = match notes.take() {
                                                    Some(prev) => format!("{prev} | {raw_min_str}"),
                                                    None => raw_min_str.clone(),
                                                };
                                                notes = Some(merged);
                                                None
                                            }
                                            Err(e) => {
                                                push_invalid_row(
                                                    &mut rows,
                                                    &mut next_idx,
                                                    &sheet_name,
                                                    source_row,
                                                    format!("cash '{name}' min_balance: {e}"),
                                                    format!("cash '{name}'"),
                                                );
                                                continue;
                                            }
                                        };
                                        (ImportRowState::Mapped, scale, bal, min_bal)
                                    }
                                    None => (
                                        ImportRowState::NeedsCurrencyScale {
                                            currency: currency.clone(),
                                            reason: format!(
                                                "unknown currency/unit '{currency}': confirm decimal scale before commit"
                                            ),
                                        },
                                        2,
                                        None,
                                        None,
                                    ),
                                };

                            let institution =
                                clean_cell(get_col(&str_row, &headers, &["institution", "bank"]))
                                    .or_else(|| Some(name.to_string()));
                            let primary_owner =
                                clean_cell(get_col(&str_row, &headers, &["primary", "owner"]))
                                    .unwrap_or_else(|| "Household".to_string());
                            let kind = if name.to_ascii_lowercase().contains("saving") {
                                "savings"
                            } else {
                                "checking"
                            };
                            let account_number = clean_cell(get_col(
                                &str_row,
                                &headers,
                                &["acc#", "accountnumber"],
                            ));
                            let last4 = clean_cell(get_col(&str_row, &headers, &["last4"]))
                                .or_else(|| account_number.as_deref().and_then(derive_last4));
                            let login_username =
                                clean_cell(get_col(&str_row, &headers, &["username", "login"]));
                            let login_password =
                                clean_cell(get_col(&str_row, &headers, &["password"]));
                            let login_url =
                                clean_cell(get_col(&str_row, &headers, &["loginwebsite", "url"]));
                            let lkey = login_key(&institution, &login_username, &primary_owner);

                            rows.push(ImportRow {
                                row_index: next_idx,
                                sheet_name: sheet_name.clone(),
                                source_row,
                                state: row_state,
                                payload: ImportRowPayload::Cash(ImportCashPayload {
                                    name: name.to_string(),
                                    kind: kind.to_string(),
                                    institution,
                                    primary_owner,
                                    currency,
                                    currency_scale,
                                    apy_bps,
                                    balance_minor,
                                    raw_balance: (!raw_balance_str.is_empty())
                                        .then_some(raw_balance_str),
                                    last_checked,
                                    account_number,
                                    last4,
                                    routing_number: clean_cell(get_col(
                                        &str_row,
                                        &headers,
                                        &["rt#", "routingnumber"],
                                    )),
                                    member_number: clean_cell(get_col(
                                        &str_row,
                                        &headers,
                                        &["mbr#", "membernumber"],
                                    )),
                                    min_balance_waive_fee,
                                    raw_min_balance: (!raw_min_str.is_empty())
                                        .then_some(raw_min_str),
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
                                push_invalid_row(
                                    &mut rows,
                                    &mut next_idx,
                                    &sheet_name,
                                    source_row,
                                    "missing required investment name",
                                    format!("{sheet_name} row {source_row}: missing name"),
                                );
                                continue;
                            }
                            let institution =
                                clean_cell(get_col(&str_row, &headers, &["institution"]));
                            let primary_owner =
                                clean_cell(get_col(&str_row, &headers, &["primary", "owner"]))
                                    .unwrap_or_else(|| "Household".to_string());
                            let currency = clean_cell(get_col(&str_row, &headers, &["currency"]))
                                .unwrap_or_else(|| reporting_currency.clone())
                                .to_ascii_uppercase();
                            let resolved_scale = resolve_currency_scale(&currency, &book_scales);

                            let last_checked = match parse_civil_date_opt(get_col(
                                &str_row,
                                &headers,
                                &["checked", "lastchecked"],
                            )) {
                                Ok(v) => v,
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("investment '{name}' last_checked: {e}"),
                                        format!("investment '{name}'"),
                                    );
                                    continue;
                                }
                            };

                            let raw_balance_str =
                                get_col(&str_row, &headers, &["balance"]).trim().to_string();
                            let raw_kind = get_col(&str_row, &headers, &["kind", "type"])
                                .trim()
                                .to_ascii_lowercase();

                            let (kind_state, mapped_kind, mapped_bucket) = match raw_kind.as_str() {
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
                                    let suggestion = if currency != reporting_currency {
                                        Some("checking".to_string())
                                    } else {
                                        Some("brokerage".to_string())
                                    };
                                    (ImportRowState::NeedsKind { suggestion }, None, None)
                                }
                            };

                            let (state, currency_scale, balance_minor) = match resolved_scale {
                                Some(scale) => {
                                    let bal = match parse_money_opt(&raw_balance_str, scale) {
                                        Ok(v) => v,
                                        Err(e) => {
                                            push_invalid_row(
                                                &mut rows,
                                                &mut next_idx,
                                                &sheet_name,
                                                source_row,
                                                format!("investment '{name}' balance: {e}"),
                                                format!("investment '{name}'"),
                                            );
                                            continue;
                                        }
                                    };
                                    (kind_state, scale, bal)
                                }
                                None => (
                                    ImportRowState::NeedsCurrencyScale {
                                        currency: currency.clone(),
                                        reason: format!(
                                            "unknown currency/unit '{currency}': confirm decimal scale before commit"
                                        ),
                                    },
                                    2,
                                    None,
                                ),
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
                                    currency_scale,
                                    balance_minor,
                                    raw_balance: (!raw_balance_str.is_empty())
                                        .then_some(raw_balance_str),
                                    last_checked,
                                    notes: get_col_verbatim(&str_row, &headers, &["notes"]),
                                }),
                            });
                            next_idx += 1;
                        }
                        SheetKind::RetirementAndPolicies => {
                            let name = get_col(&str_row, &headers, &["name"]).trim();
                            if name.is_empty() {
                                push_invalid_row(
                                    &mut rows,
                                    &mut next_idx,
                                    &sheet_name,
                                    source_row,
                                    "missing required retirement/policy name",
                                    format!("{sheet_name} row {source_row}: missing name"),
                                );
                                continue;
                            }
                            let raw_type = get_col(&str_row, &headers, &["type", "subtype"])
                                .trim()
                                .to_ascii_lowercase();
                            let primary_owner =
                                clean_cell(get_col(&str_row, &headers, &["primary", "owner"]))
                                    .unwrap_or_else(|| "Household".to_string());
                            let institution = clean_cell(get_col(
                                &str_row,
                                &headers,
                                &["institution", "carrier"],
                            ));
                            let raw_balance = get_col(&str_row, &headers, &["balance"]).trim();
                            let mut notes = get_col_verbatim(&str_row, &headers, &["notes"]);

                            if raw_type.contains("life")
                                || raw_type.contains("policy")
                                || raw_type.contains("insurance")
                            {
                                let confirmed = parse_bool_flag(get_col(
                                    &str_row,
                                    &headers,
                                    &["cashvalueconfirmed"],
                                ));
                                let cash_value_minor = if confirmed {
                                    match parse_money_opt(raw_balance, reporting_scale) {
                                        Ok(v) => v,
                                        Err(e) => {
                                            push_invalid_row(
                                                &mut rows,
                                                &mut next_idx,
                                                &sheet_name,
                                                source_row,
                                                format!("policy '{name}' cash value: {e}"),
                                                format!("policy '{name}'"),
                                            );
                                            continue;
                                        }
                                    }
                                } else {
                                    if !is_blank_or_dash(raw_balance) {
                                        let extra =
                                            format!("Unconfirmed balance cell: {raw_balance}");
                                        notes = Some(match notes.take() {
                                            Some(prev) => format!("{prev} | {extra}"),
                                            None => extra,
                                        });
                                    }
                                    None
                                };
                                let premium_amount_minor = match parse_money_opt(
                                    get_col(&str_row, &headers, &["premium"]),
                                    reporting_scale,
                                ) {
                                    Ok(v) => v,
                                    Err(e) => {
                                        push_invalid_row(
                                            &mut rows,
                                            &mut next_idx,
                                            &sheet_name,
                                            source_row,
                                            format!("policy '{name}' premium: {e}"),
                                            format!("policy '{name}'"),
                                        );
                                        continue;
                                    }
                                };
                                let renewal_date = match parse_civil_date_opt(get_col(
                                    &str_row,
                                    &headers,
                                    &["renewal", "renewaldate"],
                                )) {
                                    Ok(v) => v,
                                    Err(e) => {
                                        push_invalid_row(
                                            &mut rows,
                                            &mut next_idx,
                                            &sheet_name,
                                            source_row,
                                            format!("policy '{name}' renewal_date: {e}"),
                                            format!("policy '{name}'"),
                                        );
                                        continue;
                                    }
                                };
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
                                        carrier_name: institution
                                            .unwrap_or_else(|| name.to_string()),
                                        primary_owner,
                                        premium_amount_minor,
                                        premium_cadence: clean_cell(get_col(
                                            &str_row,
                                            &headers,
                                            &["cadence"],
                                        ))
                                        .map(|c| normalize_cadence(&c)),
                                        renewal_date,
                                        cash_value_minor,
                                        cash_value_confirmed: confirmed,
                                        notes,
                                    }),
                                });
                            } else {
                                let balance_minor =
                                    match parse_money_opt(raw_balance, reporting_scale) {
                                        Ok(v) => v,
                                        Err(e) => {
                                            push_invalid_row(
                                                &mut rows,
                                                &mut next_idx,
                                                &sheet_name,
                                                source_row,
                                                format!("retirement '{name}' balance: {e}"),
                                                format!("retirement '{name}'"),
                                            );
                                            continue;
                                        }
                                    };
                                let (acc_kind, subtype) =
                                    if raw_type == "529" || raw_type == "prepaid_tuition" {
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
                                    payload: ImportRowPayload::Retirement(
                                        ImportRetirementPayload {
                                            name: name.to_string(),
                                            kind: acc_kind.to_string(),
                                            subtype,
                                            institution,
                                            primary_owner,
                                            balance_minor,
                                            notes,
                                        },
                                    ),
                                });
                            }
                            next_idx += 1;
                        }
                        SheetKind::NetWorthHistory => {
                            let as_of = match parse_civil_date_opt(get_col(
                                &str_row,
                                &headers,
                                &["date", "asof"],
                            )) {
                                Ok(Some(d)) => d,
                                Ok(None) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        "missing required snapshot date",
                                        format!("{sheet_name} row {source_row}: missing date"),
                                    );
                                    continue;
                                }
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("snapshot date: {e}"),
                                        format!("{sheet_name} row {source_row}"),
                                    );
                                    continue;
                                }
                            };
                            let recorded_total_minor = match parse_money_opt(
                                get_col(&str_row, &headers, &["total", "networth"]),
                                reporting_scale,
                            ) {
                                Ok(Some(v)) => v,
                                Ok(None) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("snapshot {as_of} missing required total"),
                                        format!("snapshot {as_of}: missing total"),
                                    );
                                    continue;
                                }
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("snapshot {as_of} total: {e}"),
                                        format!("snapshot {as_of}"),
                                    );
                                    continue;
                                }
                            };
                            let cash_minor = match parse_money_opt(
                                get_col(&str_row, &headers, &["cash"]),
                                reporting_scale,
                            ) {
                                Ok(v) => v,
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("snapshot {as_of} cash: {e}"),
                                        format!("snapshot {as_of}"),
                                    );
                                    continue;
                                }
                            };
                            let invested_minor = match parse_money_opt(
                                get_col(&str_row, &headers, &["invested"]),
                                reporting_scale,
                            ) {
                                Ok(v) => v,
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("snapshot {as_of} invested: {e}"),
                                        format!("snapshot {as_of}"),
                                    );
                                    continue;
                                }
                            };
                            let retirement_minor = match parse_money_opt(
                                get_col(&str_row, &headers, &["retirement"]),
                                reporting_scale,
                            ) {
                                Ok(v) => v,
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("snapshot {as_of} retirement: {e}"),
                                        format!("snapshot {as_of}"),
                                    );
                                    continue;
                                }
                            };
                            let liability_minor = match parse_money_opt(
                                get_col(&str_row, &headers, &["loans", "liability", "debt"]),
                                reporting_scale,
                            ) {
                                Ok(v) => v,
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("snapshot {as_of} liability: {e}"),
                                        format!("snapshot {as_of}"),
                                    );
                                    continue;
                                }
                            };
                            let other_asset_minor = match parse_money_opt(
                                get_col(&str_row, &headers, &["otherasset"]),
                                reporting_scale,
                            ) {
                                Ok(v) => v,
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("snapshot {as_of} other_asset: {e}"),
                                        format!("snapshot {as_of}"),
                                    );
                                    continue;
                                }
                            };

                            rows.push(ImportRow {
                                row_index: next_idx,
                                sheet_name: sheet_name.clone(),
                                source_row,
                                state: ImportRowState::Mapped,
                                payload: ImportRowPayload::Snapshot(ImportSnapshotPayload {
                                    as_of,
                                    cash_minor,
                                    invested_minor,
                                    retirement_minor,
                                    liability_minor,
                                    other_asset_minor,
                                    recorded_total_minor,
                                }),
                            });
                            next_idx += 1;
                        }
                        SheetKind::Budget => {
                            let name = get_col(&str_row, &headers, &["name"]).trim();
                            if name.is_empty() {
                                push_invalid_row(
                                    &mut rows,
                                    &mut next_idx,
                                    &sheet_name,
                                    source_row,
                                    "missing required budget line name",
                                    format!("{sheet_name} row {source_row}: missing name"),
                                );
                                continue;
                            }
                            let amount_minor = match parse_money_opt(
                                get_col(&str_row, &headers, &["amount"]),
                                reporting_scale,
                            ) {
                                Ok(Some(v)) if v >= 0 => v,
                                Ok(Some(_)) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("budget '{name}' amount must not be negative"),
                                        format!("budget '{name}'"),
                                    );
                                    continue;
                                }
                                Ok(None) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("budget '{name}' missing required amount"),
                                        format!("budget '{name}'"),
                                    );
                                    continue;
                                }
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("budget '{name}' amount: {e}"),
                                        format!("budget '{name}'"),
                                    );
                                    continue;
                                }
                            };
                            let due_day =
                                match parse_i64_opt(get_col(&str_row, &headers, &["dueday"])) {
                                    Ok(Some(dd)) if !(1..=31).contains(&dd) => {
                                        push_invalid_row(
                                            &mut rows,
                                            &mut next_idx,
                                            &sheet_name,
                                            source_row,
                                            format!("budget '{name}' due_day '{dd}' must be between 1 and 31"),
                                            format!("budget '{name}'"),
                                        );
                                        continue;
                                    }
                                    Ok(v) => v,
                                    Err(e) => {
                                        push_invalid_row(
                                            &mut rows,
                                            &mut next_idx,
                                            &sheet_name,
                                            source_row,
                                            format!("budget '{name}' due_day: {e}"),
                                            format!("budget '{name}'"),
                                        );
                                        continue;
                                    }
                                };
                            rows.push(ImportRow {
                                row_index: next_idx,
                                sheet_name: sheet_name.clone(),
                                source_row,
                                state: ImportRowState::Mapped,
                                payload: ImportRowPayload::BudgetLine(ImportBudgetPayload {
                                    name: name.to_string(),
                                    amount_minor,
                                    cadence: normalize_cadence(get_col(
                                        &str_row,
                                        &headers,
                                        &["cadence"],
                                    )),
                                    category: clean_cell(get_col(
                                        &str_row,
                                        &headers,
                                        &["category"],
                                    ))
                                    .unwrap_or_else(|| "other".to_string()),
                                    due_day,
                                    autopay: parse_bool_flag(get_col(
                                        &str_row,
                                        &headers,
                                        &["autopay"],
                                    )),
                                    url: clean_cell(get_col(&str_row, &headers, &["url"])),
                                    notes: get_col_verbatim(&str_row, &headers, &["notes"]),
                                }),
                            });
                            next_idx += 1;
                        }
                        SheetKind::TaxPayments => {
                            let year_opt = match parse_i64_opt(get_col(&str_row, &headers, &["year"])) {
                                Ok(Some(y)) => match i32::try_from(y) {
                                    Ok(v) if (1900..=2200).contains(&v) => Some(v),
                                    _ => {
                                        push_invalid_row(
                                            &mut rows,
                                            &mut next_idx,
                                            &sheet_name,
                                            source_row,
                                            format!("tax row year '{y}' out of range"),
                                            format!("{sheet_name} row {source_row}"),
                                        );
                                        continue;
                                    }
                                },
                                Ok(None) => None,
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("tax row year: {e}"),
                                        format!("{sheet_name} row {source_row}"),
                                    );
                                    continue;
                                }
                            };
                            let url = clean_cell(get_col(&str_row, &headers, &["url", "siteurl"]));
                            let link_label =
                                clean_cell(get_col(&str_row, &headers, &["linklabel", "label"]));
                            let amount_opt = match parse_money_opt(
                                get_col(&str_row, &headers, &["amount"]),
                                reporting_scale,
                            ) {
                                Ok(v) => v,
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("tax payment amount: {e}"),
                                        format!("{sheet_name} row {source_row}"),
                                    );
                                    continue;
                                }
                            };
                            let paid_on_opt = match parse_civil_date_opt(get_col(
                                &str_row,
                                &headers,
                                &["paidon", "date"],
                            )) {
                                Ok(v) => v,
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("tax payment paid_on: {e}"),
                                        format!("{sheet_name} row {source_row}"),
                                    );
                                    continue;
                                }
                            };
                            let fee_opt = match parse_money_opt(
                                get_col(&str_row, &headers, &["fee", "processorfee"]),
                                reporting_scale,
                            ) {
                                Ok(v) => v,
                                Err(e) => {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        format!("tax payment processor_fee: {e}"),
                                        format!("{sheet_name} row {source_row}"),
                                    );
                                    continue;
                                }
                            };

                            if let (Some(year), Some(paid_on), Some(amount_minor)) =
                                (year_opt, paid_on_opt, amount_opt)
                            {
                                let processor_fee_minor = fee_opt.unwrap_or(0);
                                if amount_minor <= 0
                                    || processor_fee_minor < 0
                                    || (amount_minor as i128) + (processor_fee_minor as i128)
                                        > (i64::MAX as i128)
                                {
                                    push_invalid_row(
                                        &mut rows,
                                        &mut next_idx,
                                        &sheet_name,
                                        source_row,
                                        "tax payment amount/fee violates bounds",
                                        format!("{sheet_name} row {source_row}"),
                                    );
                                    continue;
                                }
                                rows.push(ImportRow {
                                    row_index: next_idx,
                                    sheet_name: sheet_name.clone(),
                                    source_row,
                                    state: ImportRowState::Mapped,
                                    payload: ImportRowPayload::TaxPayment(
                                        ImportTaxPaymentPayload {
                                            year,
                                            paid_on,
                                            amount_minor,
                                            processor_fee_minor,
                                            processor_name: clean_cell(get_col(
                                                &str_row,
                                                &headers,
                                                &["processor"],
                                            )),
                                            confirmation_number: clean_cell(get_col(
                                                &str_row,
                                                &headers,
                                                &["confirmation", "confirmationnumber"],
                                            )),
                                            eft_number: clean_cell(get_col(
                                                &str_row,
                                                &headers,
                                                &["eft", "eftnumber"],
                                            )),
                                            site_url: url,
                                            notes: get_col_verbatim(&str_row, &headers, &["notes"]),
                                        },
                                    ),
                                });
                                next_idx += 1;
                                continue;
                            }
                            if amount_opt.is_none() && paid_on_opt.is_none() {
                                if let (Some(label), Some(link_url)) = (link_label, url) {
                                    let Ok(link_url) = crate::validate_http_url(&link_url) else {
                                        push_invalid_row(
                                            &mut rows, &mut next_idx, &sheet_name, source_row,
                                            "invalid pinned link URL",
                                            format!("{sheet_name} row {source_row}: invalid pinned link URL"),
                                        );
                                        continue;
                                    };
                                    rows.push(ImportRow {
                                        row_index: next_idx,
                                        sheet_name: sheet_name.clone(),
                                        source_row,
                                        state: ImportRowState::Mapped,
                                        payload: ImportRowPayload::PinnedLink(
                                            ImportPinnedLinkPayload {
                                                year: year_opt,
                                                label,
                                                url: link_url,
                                                notes: get_col_verbatim(
                                                    &str_row,
                                                    &headers,
                                                    &["notes"],
                                                ),
                                            },
                                        ),
                                    });
                                    next_idx += 1;
                                    continue;
                                }
                            }
                            push_invalid_row(
                                &mut rows,
                                &mut next_idx,
                                &sheet_name,
                                source_row,
                                "incomplete tax payment or pinned link row",
                                format!("{sheet_name} row {source_row}: incomplete tax row"),
                            );
                        }
                    }
                }
            }

            // Detect disagreeing login passwords across rows sharing (institution, username, owner).
            let mut plan = ImportPlan {
                source_file_name,
                rows,
            };
            plan.refresh_login_conflicts();
            Ok(plan)
        }

        /// Commits a confirmed [`ImportPlan`] inside ONE Kit transaction without calling
        /// `Book::save_balance` (`SPEC.md` section 19, `PLAN.md` Task 10).
        pub fn commit_import(&mut self, plan: ImportPlan) -> Result<ImportReport, BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;

            // Block before touching the book if any row is unclassified, invalid, needs a currency
            // scale, or has an unresolved conflict.
            if plan.rows.iter().any(|row| {
                matches!(
                    row.state,
                    ImportRowState::NeedsKind { .. }
                        | ImportRowState::NeedsCurrencyScale { .. }
                        | ImportRowState::Invalid { .. }
                )
            }) {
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

            // Re-check for unresolved disagreeing passwords across non-dropped Card/Cash rows
            // (e.g. if a Cash row transitioned out of NeedsCurrencyScale after preview).
            let mut commit_pwds_by_key: HashMap<String, HashSet<String>> = HashMap::new();
            let mut group_defaults: HashMap<String, LoginGroupDefaults> = HashMap::new();
            for row in &plan.rows {
                if row.state == ImportRowState::Dropped {
                    continue;
                }
                let info = match &row.payload {
                    ImportRowPayload::Card(c) => Some((
                        c.institution.as_deref(),
                        c.login_username.as_deref(),
                        c.primary_owner.as_str(),
                        c.login_password.as_deref(),
                        c.login_url.as_deref(),
                        c.login_resolution.as_ref(),
                    )),
                    ImportRowPayload::Cash(c) => Some((
                        c.institution.as_deref(),
                        c.login_username.as_deref(),
                        c.primary_owner.as_str(),
                        c.login_password.as_deref(),
                        c.login_url.as_deref(),
                        c.login_resolution.as_ref(),
                    )),
                    _ => None,
                };
                let Some((inst, user, owner, pwd, url, res)) = info else {
                    continue;
                };
                let Some(key) = login_key_parts(inst, user, owner) else {
                    continue;
                };
                let clean_pwd = pwd.map(str::trim).filter(|s| !s.is_empty());
                let clean_url = url.map(str::trim).filter(|s| !s.is_empty());
                if res.is_none() {
                    if let Some(p) = clean_pwd {
                        commit_pwds_by_key
                            .entry(key.clone())
                            .or_default()
                            .insert(p.to_string());
                    }
                }
                if !matches!(res, Some(LoginConflictResolution::KeepSeparateLogins)) {
                    let entry = group_defaults.entry(key).or_insert(LoginGroupDefaults {
                        password: None,
                        url: None,
                    });
                    match res {
                        Some(LoginConflictResolution::UsePassword { password: chosen }) => {
                            entry.password = Some(chosen.clone());
                        }
                        _ => {
                            if entry.password.is_none() {
                                if let Some(p) = clean_pwd {
                                    entry.password = Some(p.to_string());
                                }
                            }
                        }
                    }
                    if entry.url.is_none() {
                        if let Some(u_str) = clean_url {
                            entry.url = Some(u_str.to_string());
                        }
                    }
                }
            }
            if commit_pwds_by_key.values().any(|s| s.len() > 1) {
                return Err(BookError::ImportBlockedConflict);
            }

            let mut tx = db.begin().map_err(map_kit_err)?;
            if book_has_existing_user_data_in_txn(&tx)? {
                drop(tx);
                return Err(BookError::ImportAlreadyPopulated);
            }
            let reporting_currency = load_settings_in_txn(&tx)?.reporting_currency;

            let mut people_cache: HashMap<String, i64> = HashMap::new();
            let mut inst_cache: HashMap<String, i64> = HashMap::new();
            let mut login_cache: HashMap<String, (i64, Option<String>)> = HashMap::new();
            let mut tax_year_cache: HashMap<i32, i64> = HashMap::new();
            let mut subtype_by_kind_code: HashMap<String, HashMap<String, i64>> = HashMap::new();
            for row in tx.all_rows("account_subtype").map_err(map_kit_err)? {
                if let (Some(id), Some(kind), Some(code)) = (
                    row_i64(&row, "id"),
                    row_str(&row, "account_kind"),
                    row_str(&row, "code"),
                ) {
                    subtype_by_kind_code
                        .entry(kind.to_string())
                        .or_default()
                        .insert(code.to_string(), id);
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
                        let (login_id, differing_url) = ensure_login_in_txn(
                            &mut tx,
                            &mut inst_cache,
                            &mut login_cache,
                            &group_defaults,
                            card.institution.as_deref(),
                            owner_id,
                            &card.primary_owner,
                            card.login_username.as_deref(),
                            card.login_password.as_deref(),
                            card.login_url.as_deref(),
                            card.login_resolution.as_ref(),
                        )?;
                        let effective_notes =
                            append_differing_url_to_notes(card.notes, differing_url);

                        let mut acc = Map::new();
                        acc.insert("name".to_string(), Value::from(card.name.as_str()));
                        acc.insert("kind".to_string(), Value::from("credit_card"));
                        acc.insert("institution_id".to_string(), inst_id.map_or(Value::Null, Value::from));
                        acc.insert("login_id".to_string(), login_id.map_or(Value::Null, Value::from));
                        acc.insert(
                            "currency".to_string(),
                            Value::from(reporting_currency.as_str()),
                        );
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
                        acc.insert("notes".to_string(), effective_notes.as_deref().map_or(Value::Null, Value::from));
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
                        let acc_id = row_req_i64(&inserted_acc, "account", "id")?;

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
                                let prog_id = row_req_i64(&ins_prog, "loyalty_program", "id")?;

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
                        let (login_id, differing_url) = ensure_login_in_txn(
                            &mut tx,
                            &mut inst_cache,
                            &mut login_cache,
                            &group_defaults,
                            cash.institution.as_deref(),
                            owner_id,
                            &cash.primary_owner,
                            cash.login_username.as_deref(),
                            cash.login_password.as_deref(),
                            cash.login_url.as_deref(),
                            cash.login_resolution.as_ref(),
                        )?;
                        let effective_notes =
                            append_differing_url_to_notes(cash.notes, differing_url);
                        let currency =
                            ensure_currency_in_txn(&mut tx, &cash.currency, cash.currency_scale)?;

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
                        acc.insert("notes".to_string(), effective_notes.as_deref().map_or(Value::Null, Value::from));
                        acc.insert("version".to_string(), Value::from(1));
                        acc.insert("last4".to_string(), cash.last4.as_deref().map_or(Value::Null, Value::from));
                        let inserted_acc = tx.insert("account", acc).map_err(map_kit_err)?;
                        let acc_id = row_req_i64(&inserted_acc, "account", "id")?;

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
                        let currency =
                            ensure_currency_in_txn(&mut tx, &inv.currency, inv.currency_scale)?;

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
                        let acc_id = row_req_i64(&inserted_acc, "account", "id")?;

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
                        acc.insert(
                            "currency".to_string(),
                            Value::from(reporting_currency.as_str()),
                        );
                        acc.insert("counts_toward_net_worth".to_string(), Value::from(true));
                        acc.insert("bucket".to_string(), Value::from("retirement"));
                        acc.insert("business".to_string(), Value::from(false));
                        acc.insert("notes".to_string(), ret.notes.as_deref().map_or(Value::Null, Value::from));
                        acc.insert("version".to_string(), Value::from(1));
                        let inserted_acc = tx.insert("account", acc).map_err(map_kit_err)?;
                        let acc_id = row_req_i64(&inserted_acc, "account", "id")?;

                        let mut ao = Map::new();
                        ao.insert("account_id".to_string(), Value::from(acc_id));
                        ao.insert("person_id".to_string(), Value::from(owner_id));
                        ao.insert("position".to_string(), Value::from(0));
                        ao.insert("share_weight".to_string(), Value::from(1));
                        tx.insert("account_owner", ao).map_err(map_kit_err)?;

                        if let Some(sub_code) = ret.subtype.as_deref() {
                            if let Some(&sub_id) = subtype_by_kind_code
                                .get(&ret.kind)
                                .and_then(|codes| codes.get(sub_code))
                            {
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
                        let pol_id = row_req_i64(&inserted, "policy", "id")?;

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
                        let ty_id = ensure_tax_year_in_txn(&mut tx, &mut tax_year_cache, tp.year)?;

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
                        let ty_id = match pl.year {
                            Some(y) => Some(ensure_tax_year_in_txn(&mut tx, &mut tax_year_cache, y)?),
                            None => None,
                        };
                        let mut rec = Map::new();
                        rec.insert("label".to_string(), Value::from(pl.label.as_str()));
                        rec.insert("url".to_string(), Value::from(crate::validate_http_url(&pl.url)?));
                        rec.insert("tax_year_id".to_string(), ty_id.map_or(Value::Null, Value::from));
                        rec.insert("notes".to_string(), pl.notes.as_deref().map_or(Value::Null, Value::from));
                        rec.insert("version".to_string(), Value::from(1));
                        tx.insert("pinned_link", rec).map_err(map_kit_err)?;
                        rows_imported += 1;
                    }
                    ImportRowPayload::Unmapped(_) => {
                        return Err(BookError::ImportBlockedUnclassified);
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
            let report_id = row_req_i64(&inserted_report, "import_report", "id")?;

            // Injected test hook: abort the entire single transaction right after the final insert!
            if self.fail_last_import_insert {
                drop(tx);
                return Err(BookError::Other(
                    "injected failure on last import insert".to_string(),
                ));
            }

            tx.commit().map_err(map_kit_err)?;
            self.invalidate_obs_cache();
            self.invalidate_currency_scales_cache();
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
                let id = row_i64(&row, "id").unwrap_or(0);
                let source_file_name = row_str_or_empty(&row, "source_file_name");
                let imported_at = row_i64(&row, "imported_at").unwrap_or(0);
                let rows_imported = row_i64(&row, "rows_imported").unwrap_or(0);
                let rows_skipped = row_i64(&row, "rows_skipped").unwrap_or(0);
                let unallocated_per_snapshot: Vec<SnapshotUnallocatedReport> =
                    row_str(&row, "unallocated_json")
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

#[cfg(test)]
mod tests {
    use super::{parse_money_opt, ImportPlan};
    use crate::{BookError, ConstraintKind};

    #[test]
    fn parse_money_opt_accepts_valid_signs_symbols_and_grouping() {
        assert_eq!(parse_money_opt("", 2).unwrap(), None);
        assert_eq!(parse_money_opt("  -  ", 2).unwrap(), None);
        assert_eq!(parse_money_opt("N/A", 2).unwrap(), None);

        assert_eq!(parse_money_opt("1234.56", 2).unwrap(), Some(123_456));
        assert_eq!(parse_money_opt("$1,234.56", 2).unwrap(), Some(123_456));
        assert_eq!(parse_money_opt("+1,234.56", 2).unwrap(), Some(123_456));
        assert_eq!(parse_money_opt("-$1,234.56", 2).unwrap(), Some(-123_456));
        assert_eq!(parse_money_opt("$-1,234.56", 2).unwrap(), Some(-123_456));
        assert_eq!(parse_money_opt("($1,234.56)", 2).unwrap(), Some(-123_456));
        assert_eq!(parse_money_opt("(100.00)", 2).unwrap(), Some(-10_000));
        assert_eq!(parse_money_opt("100€", 2).unwrap(), Some(10_000));
        assert_eq!(parse_money_opt("-100.50€", 2).unwrap(), Some(-10_050));
        assert_eq!(parse_money_opt("¥50,000", 0).unwrap(), Some(50_000));
    }

    #[test]
    fn parse_money_opt_rejects_double_or_contradictory_signs() {
        for bad in [
            "--100.00",
            "++100.00",
            "+-100.00",
            "-+100.00",
            "-$-100.00",
            "+$-100.00",
            "-$+100.00",
            "(-100.00)",
            "(+100.00)",
            "($-100.00)",
            "($+100.00)",
            "$--100.00",
            "$-+100.00",
            "($)",
            "()",
            "1,23.45",
            "1,234,56.78",
        ] {
            assert!(
                matches!(parse_money_opt(bad, 2), Err(BookError::ImportParse(_))),
                "expected ImportParse for {bad:?}"
            );
        }
    }

    #[test]
    fn set_currency_scale_validates_currency_code_format() {
        let mut plan = ImportPlan {
            source_file_name: "test.xlsx".to_string(),
            rows: Vec::new(),
        };
        assert!(plan.set_currency_scale("BTC", 8).is_ok());
        assert!(plan.set_currency_scale("MY_UNIT-1", 4).is_ok());
        for bad in ["", "   ", "USD$", "A B", "A/B", &"X".repeat(25)] {
            assert_eq!(
                plan.set_currency_scale(bad, 2).err(),
                Some(BookError::InvalidConstraint(ConstraintKind::Validation)),
                "expected Validation error for currency code {bad:?}"
            );
        }
    }

    #[test]
    fn parse_obvious_credit_score_handles_mixed_case_and_pin_guards() {
        use super::parse_obvious_credit_score;
        use crate::Date;

        assert_eq!(
            parse_obvious_credit_score("PIN 456; fIcO 792 on 2026-04-01"),
            Some(("FICO".to_string(), 792, Date::from_ymd(2026, 4, 1)))
        );
        assert_eq!(
            parse_obvious_credit_score("TRANSUNION: 810 (4/2/2026)"),
            Some(("TransUnion".to_string(), 810, Date::from_ymd(2026, 4, 2)))
        );
        assert_eq!(
            parse_obvious_credit_score("FICO PIN 712 2026-04-01"),
            None
        );
    }

    #[test]
    fn set_currency_scale_and_resolve_login_conflict_handle_both_orders() {
        use super::{
            ImportCardPayload, ImportCashPayload, ImportRow, ImportRowPayload, ImportRowState,
            LoginConflictResolution,
        };

        let conflict_key = "acme|alice|alex".to_string();
        let make_plan = || {
            let mut plan = ImportPlan {
                source_file_name: "mixed.xlsx".to_string(),
                rows: vec![
                    ImportRow {
                        row_index: 0,
                        sheet_name: "Cards".to_string(),
                        source_row: 2,
                        state: ImportRowState::Mapped,
                        payload: ImportRowPayload::Card(ImportCardPayload {
                            name: "Acme Card".to_string(),
                            institution: Some("Acme".to_string()),
                            primary_owner: "Alex".to_string(),
                            due_day: None,
                            credit_limit_minor: None,
                            balance_minor: Some(10_000),
                            last_checked: None,
                            opened_on: None,
                            pending_minor: None,
                            annual_fee_minor: None,
                            autopay_kind: None,
                            full_number: None,
                            last4: None,
                            expiration: None,
                            cvv: None,
                            points_balance: None,
                            score_secret_note: None,
                            login_username: Some("alice".to_string()),
                            login_password: Some("pass-one".to_string()),
                            login_url: None,
                            business: false,
                            notes: None,
                            login_conflict_key: Some(conflict_key.clone()),
                            login_resolution: None,
                        }),
                    },
                    ImportRow {
                        row_index: 1,
                        sheet_name: "Cash".to_string(),
                        source_row: 2,
                        state: ImportRowState::NeedsCurrencyScale {
                            currency: "BTC".to_string(),
                            reason: "confirm scale".to_string(),
                        },
                        payload: ImportRowPayload::Cash(ImportCashPayload {
                            name: "Acme BTC".to_string(),
                            kind: "checking".to_string(),
                            institution: Some("Acme".to_string()),
                            primary_owner: "Alex".to_string(),
                            currency: "BTC".to_string(),
                            currency_scale: 2,
                            apy_bps: None,
                            balance_minor: None,
                            raw_balance: Some("1.5".to_string()),
                            last_checked: None,
                            account_number: None,
                            last4: None,
                            routing_number: None,
                            member_number: None,
                            min_balance_waive_fee: None,
                            raw_min_balance: None,
                            login_username: Some("alice".to_string()),
                            login_password: Some("pass-two".to_string()),
                            login_url: None,
                            notes: None,
                            login_conflict_key: Some(conflict_key.clone()),
                            login_resolution: None,
                        }),
                    },
                ],
            };
            plan.refresh_login_conflicts();
            plan
        };

        // Order A: set_currency_scale BEFORE resolve_login_conflict must surface Conflict on row 1.
        let mut plan_a = make_plan();
        assert!(matches!(plan_a.rows[0].state, ImportRowState::Conflict { .. }));
        assert!(matches!(
            plan_a.rows[1].state,
            ImportRowState::NeedsCurrencyScale { .. }
        ));
        plan_a.set_currency_scale("BTC", 8).unwrap();
        assert!(matches!(
            plan_a.rows[1].state,
            ImportRowState::Conflict { ref conflict_key, .. } if conflict_key == "acme|alice|alex"
        ));
        plan_a.resolve_login_conflict(&conflict_key, LoginConflictResolution::KeepSeparateLogins);
        assert_eq!(plan_a.rows[0].state, ImportRowState::Mapped);
        assert_eq!(plan_a.rows[1].state, ImportRowState::Mapped);

        // Order B: resolve_login_conflict BEFORE set_currency_scale must propagate resolution to row 1.
        let mut plan_b = make_plan();
        plan_b.resolve_login_conflict(
            &conflict_key,
            LoginConflictResolution::UsePassword {
                password: "chosen-pass".to_string(),
            },
        );
        assert_eq!(plan_b.rows[0].state, ImportRowState::Mapped);
        assert!(matches!(
            plan_b.rows[1].state,
            ImportRowState::NeedsCurrencyScale { .. }
        ));
        plan_b.set_currency_scale("BTC", 8).unwrap();
        assert_eq!(plan_b.rows[1].state, ImportRowState::Mapped);
        match &plan_b.rows[1].payload {
            ImportRowPayload::Cash(c) => {
                assert_eq!(c.balance_minor, Some(150_000_000));
                assert_eq!(
                    c.login_resolution,
                    Some(LoginConflictResolution::UsePassword {
                        password: "chosen-pass".to_string(),
                    })
                );
            }
            other => panic!("expected Cash payload, got {other:?}"),
        }
    }

    #[cfg(feature = "engine")]
    #[test]
    fn parse_i64_and_percent_bps_harden_grouping_signs_and_suffix() {
        use super::engine_import::{parse_i64_opt, parse_percent_bps};

        assert_eq!(parse_i64_opt("1234").unwrap(), Some(1234));
        assert_eq!(parse_i64_opt("+1,234").unwrap(), Some(1234));
        assert_eq!(parse_i64_opt("-1,234,567").unwrap(), Some(-1_234_567));
        assert!(matches!(
            parse_i64_opt("1,23"),
            Err(BookError::ImportParse(_))
        ));
        assert!(matches!(
            parse_i64_opt("--1,234"),
            Err(BookError::ImportParse(_))
        ));

        assert_eq!(parse_percent_bps("4.50%").unwrap(), Some(450));
        assert_eq!(parse_percent_bps("4.5").unwrap(), Some(450));
        assert!(matches!(
            parse_percent_bps("4.5%%"),
            Err(BookError::ImportParse(_))
        ));
    }

    #[cfg(feature = "engine")]
    #[test]
    fn cell_to_string_cleans_float_noise_guards_i64_max_and_excel_dates() {
        use calamine::{Data, ExcelDateTime, ExcelDateTimeType};

        use super::engine_import::cell_to_string;

        // IEEE 754 arithmetic artifacts snap cleanly so scale-2 money parsing succeeds.
        let s1 = cell_to_string(&Data::Float(19.99_f64 - 0.01_f64));
        assert_eq!(s1, "19.98");
        assert_eq!(parse_money_opt(&s1, 2).unwrap(), Some(1_998));

        let s2 = cell_to_string(&Data::Float(0.1_f64 + 0.2_f64));
        assert_eq!(s2, "0.3");
        assert_eq!(parse_money_opt(&s2, 2).unwrap(), Some(30));

        assert_eq!(cell_to_string(&Data::Float(1000.0_f64 * 0.29_f64)), "290");
        assert_eq!(cell_to_string(&Data::Float(-19.99_f64 + 0.01_f64)), "-19.98");

        // Genuine extra precision is NOT silently rounded away, including 13-15 sig-fig decimals.
        assert_eq!(cell_to_string(&Data::Float(12.345)), "12.345");
        assert!(parse_money_opt("12.345", 2).is_err());
        assert_eq!(parse_money_opt("12.345", 3).unwrap(), Some(12_345));

        assert_eq!(
            cell_to_string(&Data::Float(123_456_789.000_1)),
            "123456789.0001"
        );
        assert_eq!(
            parse_money_opt("123456789.0001", 4).unwrap(),
            Some(1_234_567_890_001)
        );
        assert_eq!(
            cell_to_string(&Data::Float(1_000_000.000_000_01)),
            "1000000.00000001"
        );
        assert_eq!(
            parse_money_opt("1000000.00000001", 8).unwrap(),
            Some(100_000_000_000_001)
        );
        assert_eq!(
            cell_to_string(&Data::Float(1_000_000_000_000.5)),
            "1000000000000.5"
        );
        assert_eq!(
            parse_money_opt("1000000000000.5", 2).unwrap(),
            Some(100_000_000_000_050)
        );
        assert_eq!(
            cell_to_string(&Data::Float(9_999_999_999_999.99)),
            "9999999999999.99"
        );

        // 8-decimal precision (1 satoshi) is preserved intact.
        assert_eq!(cell_to_string(&Data::Float(0.00000001)), "0.00000001");
        assert_eq!(parse_money_opt("0.00000001", 8).unwrap(), Some(1));

        // `i64::MAX as f64` equals 2^63 and must NOT saturate to `i64::MAX`.
        let huge = cell_to_string(&Data::Float(i64::MAX as f64));
        assert_ne!(huge, i64::MAX.to_string());
        assert!(parse_money_opt(&huge, 0).is_err());

        // Bogus Excel 1900 leap day (serial 60) and time-only serial 0.x are rejected.
        let bogus_leap = ExcelDateTime::new(60.0, ExcelDateTimeType::DateTime, false);
        assert_eq!(cell_to_string(&Data::DateTime(bogus_leap)), "<invalid-excel-date>");

        let serial_zero_1900 = ExcelDateTime::new(0.0, ExcelDateTimeType::DateTime, false);
        assert_eq!(
            cell_to_string(&Data::DateTime(serial_zero_1900)),
            "<invalid-excel-date>"
        );
        let time_only_1900 = ExcelDateTime::new(0.5, ExcelDateTimeType::DateTime, false);
        assert_eq!(
            cell_to_string(&Data::DateTime(time_only_1900)),
            "<invalid-excel-date>"
        );

        // Valid 1900-epoch dates adjacent to serial 60 and 1904-epoch serial 0 decode accurately.
        let feb28 = ExcelDateTime::new(59.0, ExcelDateTimeType::DateTime, false);
        assert_eq!(cell_to_string(&Data::DateTime(feb28)), "1900-02-28");
        let mar01 = ExcelDateTime::new(61.0, ExcelDateTimeType::DateTime, false);
        assert_eq!(cell_to_string(&Data::DateTime(mar01)), "1900-03-01");
        let epoch_1904 = ExcelDateTime::new(0.0, ExcelDateTimeType::DateTime, true);
        assert_eq!(cell_to_string(&Data::DateTime(epoch_1904)), "1904-01-01");
    }
}
