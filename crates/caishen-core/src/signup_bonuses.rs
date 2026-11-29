use serde::{Deserialize, Serialize};

use crate::time::Date;
use crate::Patch;

/// Minimal numeric progress fields for pure requirement progress and satisfaction helpers.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SignupBonusRequirementProgress {
    pub target_amount_minor: Option<i64>,
    pub current_amount_minor: i64,
    pub target_count: Option<i64>,
    pub current_count: i64,
    pub completed: bool,
}

/// Shared read-only view over the target/current/completed fields of a bonus requirement.
pub trait RequirementProgressMetrics {
    fn target_amount_minor(&self) -> Option<i64>;
    fn current_amount_minor(&self) -> i64;
    fn target_count(&self) -> Option<i64>;
    fn current_count(&self) -> i64;
    fn completed(&self) -> bool;
}

impl RequirementProgressMetrics for SignupBonusRequirementProgress {
    fn target_amount_minor(&self) -> Option<i64> {
        self.target_amount_minor
    }
    fn current_amount_minor(&self) -> i64 {
        self.current_amount_minor
    }
    fn target_count(&self) -> Option<i64> {
        self.target_count
    }
    fn current_count(&self) -> i64 {
        self.current_count
    }
    fn completed(&self) -> bool {
        self.completed
    }
}

/// Hydrated requirement row inside [`SignupBonusView`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SignupBonusRequirementView {
    pub id: i64,
    pub bonus_id: i64,
    pub sort_order: i64,
    pub kind: String,
    pub label: Option<String>,
    pub target_amount_minor: Option<i64>,
    pub current_amount_minor: i64,
    pub currency_code: Option<String>,
    pub target_count: Option<i64>,
    pub current_count: i64,
    pub unit_label: Option<String>,
    pub window_days: Option<i64>,
    pub deadline_on: Option<Date>,
    pub effective_deadline_on: Option<Date>,
    pub days_remaining: Option<i64>,
    pub progress_bps: i64,
    pub completed: bool,
    pub satisfied: bool,
    pub notes: Option<String>,
}

impl RequirementProgressMetrics for SignupBonusRequirementView {
    fn target_amount_minor(&self) -> Option<i64> {
        self.target_amount_minor
    }
    fn current_amount_minor(&self) -> i64 {
        self.current_amount_minor
    }
    fn target_count(&self) -> Option<i64> {
        self.target_count
    }
    fn current_count(&self) -> i64 {
        self.current_count
    }
    fn completed(&self) -> bool {
        self.completed
    }
}

/// Hydrated multi-requirement sign-up bonus view returned by `Book::list_signup_bonuses`,
/// `Book::get_signup_bonus`, and bonus mutation methods.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SignupBonusView {
    pub id: i64,
    pub account_id: i64,
    pub account_name: String,
    pub account_kind: String,
    pub account_currency: String,
    pub title: String,
    pub status: String,
    pub started_on: Date,
    pub window_days: Option<i64>,
    pub deadline_on: Option<Date>,
    pub effective_deadline_on: Option<Date>,
    pub days_remaining: Option<i64>,
    pub reward_kind: String,
    pub reward_cash_minor: Option<i64>,
    pub reward_currency: Option<String>,
    pub reward_points: Option<i64>,
    pub reward_unit: Option<String>,
    pub reward_text: Option<String>,
    pub received_on: Option<Date>,
    pub notes: Option<String>,
    pub version: i64,
    pub requirements: Vec<SignupBonusRequirementView>,
    pub all_requirements_met: bool,
    pub earliest_open_deadline: Option<Date>,
}

/// Input specification for one nested requirement inside [`NewSignupBonus`].
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewSignupBonusRequirement {
    #[serde(default)]
    pub sort_order: Option<i64>,
    pub kind: String,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub target_amount_minor: Option<i64>,
    #[serde(default)]
    pub current_amount_minor: Option<i64>,
    #[serde(default)]
    pub currency_code: Option<String>,
    #[serde(default)]
    pub target_count: Option<i64>,
    #[serde(default)]
    pub current_count: Option<i64>,
    #[serde(default)]
    pub unit_label: Option<String>,
    #[serde(default)]
    pub window_days: Option<i64>,
    #[serde(default)]
    pub deadline_on: Option<Date>,
    #[serde(default)]
    pub completed: Option<bool>,
    #[serde(default)]
    pub notes: Option<String>,
}

/// Input payload for atomically creating a sign-up bonus and its nested requirements.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewSignupBonus {
    pub account_id: i64,
    pub title: String,
    #[serde(default)]
    pub status: Option<String>,
    pub started_on: Date,
    #[serde(default)]
    pub window_days: Option<i64>,
    #[serde(default)]
    pub deadline_on: Option<Date>,
    pub reward_kind: String,
    #[serde(default)]
    pub reward_cash_minor: Option<i64>,
    #[serde(default)]
    pub reward_currency: Option<String>,
    #[serde(default)]
    pub reward_points: Option<i64>,
    #[serde(default)]
    pub reward_unit: Option<String>,
    #[serde(default)]
    pub reward_text: Option<String>,
    #[serde(default)]
    pub received_on: Option<Date>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub requirements: Vec<NewSignupBonusRequirement>,
}

/// Partial-patch input for updating a `signup_bonus` row with optional optimistic concurrency.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateSignupBonus {
    #[serde(default)]
    pub expected_version: Option<i64>,
    #[serde(default)]
    pub account_id: Option<i64>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub started_on: Option<Date>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub window_days: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub deadline_on: Patch<Date>,
    #[serde(default)]
    pub reward_kind: Option<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub reward_cash_minor: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub reward_currency: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub reward_points: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub reward_unit: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub reward_text: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub received_on: Patch<Date>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub notes: Patch<String>,
}

/// Input payload for creating (`id: None`) or updating (`id: Some(req_id)`) a requirement on an
/// existing sign-up bonus.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpsertSignupBonusRequirement {
    #[serde(default)]
    pub id: Option<i64>,
    #[serde(default)]
    pub sort_order: Option<i64>,
    pub kind: String,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub target_amount_minor: Option<i64>,
    #[serde(default)]
    pub current_amount_minor: Option<i64>,
    #[serde(default)]
    pub currency_code: Option<String>,
    #[serde(default)]
    pub target_count: Option<i64>,
    #[serde(default)]
    pub current_count: Option<i64>,
    #[serde(default)]
    pub unit_label: Option<String>,
    #[serde(default)]
    pub window_days: Option<i64>,
    #[serde(default)]
    pub deadline_on: Option<Date>,
    #[serde(default)]
    pub completed: Option<bool>,
    #[serde(default)]
    pub notes: Option<String>,
}

/// Computes the effective bonus deadline: uses `explicit_deadline` when present, otherwise
/// `started_on + window_days` (exact Gregorian calendar days matching `chrono::Duration::days`).
pub fn effective_bonus_deadline(
    started_on: Date,
    window_days: Option<i64>,
    explicit_deadline: Option<Date>,
) -> Option<Date> {
    if let Some(deadline) = explicit_deadline {
        return Some(deadline);
    }
    match window_days {
        Some(days) if days > 0 => started_on.add_days(days),
        _ => None,
    }
}

/// Computes the effective deadline for a single bonus requirement: uses `req_deadline` when
/// present, otherwise `bonus_started_on + req_window_days`, otherwise `bonus_effective_deadline`.
pub fn effective_requirement_deadline(
    bonus_started_on: Date,
    bonus_effective_deadline: Option<Date>,
    req_window_days: Option<i64>,
    req_deadline: Option<Date>,
) -> Option<Date> {
    if let Some(deadline) = req_deadline {
        return Some(deadline);
    }
    match req_window_days {
        Some(days) if days > 0 => bonus_started_on.add_days(days),
        _ => bonus_effective_deadline,
    }
}

fn component_progress_bps(current: i64, target: i64) -> i64 {
    if target <= 0 {
        return if current >= 0 { 10_000 } else { 0 };
    }
    if current <= 0 {
        return 0;
    }
    if current >= target {
        return 10_000;
    }
    ((i128::from(current) * 10_000) / i128::from(target)) as i64
}

/// Returns whether a requirement is satisfied: `true` if explicitly marked `completed`, or if at
/// least one target is configured and every configured target (`target_amount_minor` and/or
/// `target_count`) has been reached.
pub fn is_requirement_satisfied<R: RequirementProgressMetrics>(req: &R) -> bool {
    if req.completed() {
        return true;
    }
    let has_target = req.target_amount_minor().is_some() || req.target_count().is_some();
    if !has_target {
        return false;
    }
    let amount_ok = req
        .target_amount_minor()
        .is_none_or(|target| req.current_amount_minor() >= target);
    let count_ok = req
        .target_count()
        .is_none_or(|target| req.current_count() >= target);
    amount_ok && count_ok
}

/// Computes exact integer requirement progress in basis points (`0..=10_000`, where `10_000` is
/// `100.00%`), with zero floating-point arithmetic.
///
/// - If `completed` is `true`, returns `10_000`.
/// - Money-only target: `floor(current_amount_minor * 10_000 / target_amount_minor)` clamped to `0..=10_000`.
/// - Count-only target: `floor(current_count * 10_000 / target_count)` clamped to `0..=10_000`.
/// - Combined money + count target: exact integer mean `(amount_bps + count_bps) / 2`, reaching
///   `10_000` only when both targets are reached.
/// - Unconfigured checkbox requirement (`completed == false`, no targets): returns `0`.
pub fn requirement_progress_bps<R: RequirementProgressMetrics>(req: &R) -> i64 {
    if req.completed() {
        return 10_000;
    }
    match (req.target_amount_minor(), req.target_count()) {
        (Some(ta), Some(tc)) => {
            let amt_bps = component_progress_bps(req.current_amount_minor(), ta);
            let cnt_bps = component_progress_bps(req.current_count(), tc);
            (amt_bps + cnt_bps) / 2
        }
        (Some(ta), None) => component_progress_bps(req.current_amount_minor(), ta),
        (None, Some(tc)) => component_progress_bps(req.current_count(), tc),
        (None, None) => 0,
    }
}

#[cfg(feature = "engine")]
mod engine_signup_bonuses {
    use std::collections::{HashMap, HashSet};

    use mongreldb_kit::{Row, Transaction};
    use serde_json::{Map, Value};

    use crate::book::map_kit_err;
    use crate::money::{format_minor_units, iso4217_currency_scale};
    use crate::row_util::{
        clean_opt, next_version, put_opt_date, put_opt_i64, put_opt_str, row_bool, row_i64,
        row_opt_str, row_parse_date, row_req_i64, row_str, row_str_or_empty, validate_opt_nonneg,
        OwnerEntriesByParent,
    };
    use crate::schema::{
        SIGNUP_BONUS_OFFER_STATUSES, SIGNUP_BONUS_REQUIREMENT_KINDS, SIGNUP_BONUS_REWARD_KINDS,
    };
    use crate::snapshot::load_currency_scales;
    use crate::time::Date;
    use crate::{Book, BookError, ConstraintKind, Patch};

    use super::{
        effective_bonus_deadline, effective_requirement_deadline, is_requirement_satisfied,
        requirement_progress_bps, NewSignupBonus, NewSignupBonusRequirement,
        SignupBonusRequirementProgress, SignupBonusRequirementView, SignupBonusView,
        UpdateSignupBonus, UpsertSignupBonusRequirement,
    };

    struct AccountMeta {
        name: String,
        kind: String,
        currency: String,
    }

    pub(crate) struct ActiveBonusDeadlineEntry {
        pub bonus_id: i64,
        pub requirement_id: Option<i64>,
        pub account_name: String,
        pub bonus_title: String,
        pub requirement_label: Option<String>,
        pub reward_summary: Option<String>,
        pub due_on: Date,
        pub days_remaining: i64,
        pub amount_minor: Option<i64>,
        pub currency: Option<String>,
        pub owner_ids: Vec<i64>,
    }

    fn status_sort_rank(status: &str) -> u8 {
        match status {
            "active" => 0,
            "met" => 1,
            "posted" => 2,
            "expired" => 3,
            "cancelled" => 4,
            _ => 5,
        }
    }

    fn validate_opt_pos_days(days: Option<i64>) -> Result<(), BookError> {
        if let Some(d) = days {
            if d <= 0 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
        }
        Ok(())
    }

    fn validate_opt_currency_fk(
        tx: &Transaction<'_>,
        code: Option<String>,
    ) -> Result<Option<String>, BookError> {
        match clean_opt(code) {
            None => Ok(None),
            Some(raw) => {
                let norm = raw.to_uppercase();
                if tx
                    .get_by_pk("currency", &Value::from(norm.as_str()))
                    .map_err(map_kit_err)?
                    .is_none()
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
                Ok(Some(norm))
            }
        }
    }

    fn compute_targets_met(
        target_amount_minor: Option<i64>,
        current_amount_minor: i64,
        target_count: Option<i64>,
        current_count: i64,
    ) -> bool {
        let has_target = target_amount_minor.is_some() || target_count.is_some();
        if !has_target {
            return false;
        }
        target_amount_minor.is_none_or(|t| current_amount_minor >= t)
            && target_count.is_none_or(|t| current_count >= t)
    }

    fn build_requirement_view(
        row: &Row,
        bonus_started_on: Date,
        bonus_effective_deadline: Option<Date>,
        today: Date,
    ) -> Result<SignupBonusRequirementView, BookError> {
        let id = row_req_i64(row, "signup_bonus_requirement", "id")?;
        let bonus_id = row_req_i64(row, "signup_bonus_requirement", "bonus_id")?;
        let sort_order = row_i64(row, "sort_order").unwrap_or(0);
        let kind = row_str_or_empty(row, "kind");
        let label = row_opt_str(row, "label");
        let target_amount_minor = row_i64(row, "target_amount_minor");
        let current_amount_minor = row_i64(row, "current_amount_minor").unwrap_or(0);
        let currency_code = row_opt_str(row, "currency_code");
        let target_count = row_i64(row, "target_count");
        let current_count = row_i64(row, "current_count").unwrap_or(0);
        let unit_label = row_opt_str(row, "unit_label");
        let window_days = row_i64(row, "window_days");
        let deadline_on = row_parse_date(row, "deadline_on")?;
        let completed = row_bool(row, "completed");
        let notes = row_opt_str(row, "notes");

        let effective_deadline_on = effective_requirement_deadline(
            bonus_started_on,
            bonus_effective_deadline,
            window_days,
            deadline_on,
        );
        let days_remaining = effective_deadline_on.map(|d| d.days_since(today));
        let metrics = SignupBonusRequirementProgress {
            target_amount_minor,
            current_amount_minor,
            target_count,
            current_count,
            completed,
        };
        let progress_bps = requirement_progress_bps(&metrics);
        let satisfied = is_requirement_satisfied(&metrics);

        Ok(SignupBonusRequirementView {
            id,
            bonus_id,
            sort_order,
            kind,
            label,
            target_amount_minor,
            current_amount_minor,
            currency_code,
            target_count,
            current_count,
            unit_label,
            window_days,
            deadline_on,
            effective_deadline_on,
            days_remaining,
            progress_bps,
            completed,
            satisfied,
            notes,
        })
    }

    fn build_bonus_view(
        row: &Row,
        account_meta: &AccountMeta,
        req_rows: &[Row],
        today: Date,
    ) -> Result<SignupBonusView, BookError> {
        let id = row_req_i64(row, "signup_bonus", "id")?;
        let account_id = row_req_i64(row, "signup_bonus", "account_id")?;
        let title = row_str_or_empty(row, "title");
        let status = row_str(row, "status").unwrap_or("active").to_string();
        let started_on = row_parse_date(row, "started_on")?
            .ok_or_else(|| BookError::Other("signup_bonus.started_on missing".to_string()))?;
        let window_days = row_i64(row, "window_days");
        let deadline_on = row_parse_date(row, "deadline_on")?;
        let effective_deadline_on = effective_bonus_deadline(started_on, window_days, deadline_on);
        let days_remaining = effective_deadline_on.map(|d| d.days_since(today));

        let mut requirements = Vec::with_capacity(req_rows.len());
        for rrow in req_rows {
            requirements.push(build_requirement_view(
                rrow,
                started_on,
                effective_deadline_on,
                today,
            )?);
        }
        requirements.sort_by_key(|r| (r.sort_order, r.id));

        let all_requirements_met = if requirements.is_empty() {
            matches!(status.as_str(), "met" | "posted")
        } else {
            requirements.iter().all(|r| r.satisfied)
        };

        let earliest_open_deadline = if status != "active" {
            None
        } else if requirements.is_empty() {
            effective_deadline_on
        } else {
            requirements
                .iter()
                .filter(|r| !r.satisfied)
                .filter_map(|r| r.effective_deadline_on)
                .min()
        };

        Ok(SignupBonusView {
            id,
            account_id,
            account_name: account_meta.name.clone(),
            account_kind: account_meta.kind.clone(),
            account_currency: account_meta.currency.clone(),
            title,
            status,
            started_on,
            window_days,
            deadline_on,
            effective_deadline_on,
            days_remaining,
            reward_kind: row_str_or_empty(row, "reward_kind"),
            reward_cash_minor: row_i64(row, "reward_cash_minor"),
            reward_currency: row_opt_str(row, "reward_currency"),
            reward_points: row_i64(row, "reward_points"),
            reward_unit: row_opt_str(row, "reward_unit"),
            reward_text: row_opt_str(row, "reward_text"),
            received_on: row_parse_date(row, "received_on")?,
            notes: row_opt_str(row, "notes"),
            version: row_i64(row, "version").unwrap_or(1),
            requirements,
            all_requirements_met,
            earliest_open_deadline,
        })
    }

    fn load_single_bonus_view_in_txn(
        tx: &Transaction<'_>,
        bonus_id: i64,
        today: Date,
    ) -> Result<SignupBonusView, BookError> {
        let bonus_row = tx
            .get_by_pk("signup_bonus", &Value::from(bonus_id))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other(format!("signup_bonus {bonus_id} not found")))?;
        let account_id = row_req_i64(&bonus_row, "signup_bonus", "account_id")?;
        let acc_meta = match tx
            .get_by_pk("account", &Value::from(account_id))
            .map_err(map_kit_err)?
        {
            Some(acc) => AccountMeta {
                name: row_str_or_empty(&acc, "name"),
                kind: row_str_or_empty(&acc, "kind"),
                currency: row_str(&acc, "currency").unwrap_or("USD").to_string(),
            },
            None => AccountMeta {
                name: String::new(),
                kind: String::new(),
                currency: "USD".to_string(),
            },
        };
        let req_rows: Vec<Row> = tx
            .all_rows("signup_bonus_requirement")
            .map_err(map_kit_err)?
            .into_iter()
            .filter(|r| row_i64(r, "bonus_id") == Some(bonus_id))
            .collect();
        build_bonus_view(&bonus_row, &acc_meta, &req_rows, today)
    }

    fn maybe_auto_transition_bonus_to_met_in_txn(
        tx: &mut Transaction<'_>,
        bonus_id: i64,
    ) -> Result<(), BookError> {
        let bonus_row = tx
            .get_by_pk("signup_bonus", &Value::from(bonus_id))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other(format!("signup_bonus {bonus_id} not found")))?;
        if row_str(&bonus_row, "status") != Some("active") {
            return Ok(());
        }
        let reqs: Vec<Row> = tx
            .all_rows("signup_bonus_requirement")
            .map_err(map_kit_err)?
            .into_iter()
            .filter(|r| row_i64(r, "bonus_id") == Some(bonus_id))
            .collect();
        if reqs.is_empty() || !reqs.iter().all(|r| row_bool(r, "completed")) {
            return Ok(());
        }
        let current_version = row_i64(&bonus_row, "version").unwrap_or(1);
        let next_ver = next_version(current_version)?;
        let mut patch = Map::new();
        patch.insert("status".to_string(), Value::from("met"));
        patch.insert("version".to_string(), Value::from(next_ver));
        tx.update("signup_bonus", &Value::from(bonus_id), patch)
            .map_err(map_kit_err)?;
        Ok(())
    }

    fn build_requirement_map_in_txn(
        tx: &Transaction<'_>,
        bonus_id: i64,
        bonus_started_on: Date,
        sort_order: i64,
        req: NewSignupBonusRequirement,
    ) -> Result<Map<String, Value>, BookError> {
        let kind = req.kind.trim();
        if !SIGNUP_BONUS_REQUIREMENT_KINDS.contains(&kind) || sort_order < 0 {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        validate_opt_nonneg(req.target_amount_minor)?;
        let current_amount_minor = req.current_amount_minor.unwrap_or(0);
        if current_amount_minor < 0 {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        validate_opt_nonneg(req.target_count)?;
        let current_count = req.current_count.unwrap_or(0);
        if current_count < 0 {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        validate_opt_pos_days(req.window_days)?;
        let currency_code = validate_opt_currency_fk(tx, req.currency_code)?;

        let deadline_on = match (req.deadline_on, req.window_days) {
            (Some(d), _) => Some(d),
            (None, Some(days)) => bonus_started_on.add_days(days),
            (None, None) => None,
        };
        let completed = match req.completed {
            Some(c) => c,
            None => compute_targets_met(
                req.target_amount_minor,
                current_amount_minor,
                req.target_count,
                current_count,
            ),
        };

        let mut rec = Map::new();
        rec.insert("bonus_id".to_string(), Value::from(bonus_id));
        rec.insert("sort_order".to_string(), Value::from(sort_order));
        rec.insert("kind".to_string(), Value::from(kind));
        put_opt_str(&mut rec, "label", req.label);
        put_opt_i64(&mut rec, "target_amount_minor", req.target_amount_minor);
        rec.insert(
            "current_amount_minor".to_string(),
            Value::from(current_amount_minor),
        );
        put_opt_str(&mut rec, "currency_code", currency_code);
        put_opt_i64(&mut rec, "target_count", req.target_count);
        rec.insert("current_count".to_string(), Value::from(current_count));
        put_opt_str(&mut rec, "unit_label", req.unit_label);
        put_opt_i64(&mut rec, "window_days", req.window_days);
        put_opt_date(&mut rec, "deadline_on", deadline_on);
        rec.insert("completed".to_string(), Value::from(completed));
        put_opt_str(&mut rec, "notes", req.notes);
        Ok(rec)
    }

    fn reward_summary_from_row(
        row: &Row,
        currency: &str,
        scales: &HashMap<String, u32>,
    ) -> Option<String> {
        if let Some(txt) = row_opt_str(row, "reward_text") {
            return Some(txt);
        }
        match row_str(row, "reward_kind") {
            Some("points") => {
                let pts = row_i64(row, "reward_points")?;
                let unit = row_str(row, "reward_unit").unwrap_or("points");
                Some(format!("{pts} {unit}"))
            }
            Some("cash") => {
                let amt = row_i64(row, "reward_cash_minor")?;
                let scale = scales
                    .get(currency)
                    .copied()
                    .or_else(|| iso4217_currency_scale(currency))
                    .unwrap_or(2);
                Some(format!("{} {currency}", format_minor_units(amt, scale)))
            }
            _ => None,
        }
    }

    /// Scans active `signup_bonus` and incomplete `signup_bonus_requirement` deadlines for all
    /// open accounts in `open_accounts`. Shared by `agenda.rs` and `composite.rs`.
    pub(crate) fn collect_active_signup_bonus_deadlines_in_txn(
        tx: &Transaction<'_>,
        today: Date,
        open_account_meta: &HashMap<i64, (String, String)>,
        owners_by_acc: &OwnerEntriesByParent,
    ) -> Result<Vec<ActiveBonusDeadlineEntry>, BookError> {
        let bonus_rows = match tx.all_rows("signup_bonus") {
            Ok(rows) => rows,
            Err(_) => return Ok(Vec::new()),
        };
        if bonus_rows.is_empty() {
            return Ok(Vec::new());
        }

        let scales = load_currency_scales(tx)?;
        let mut reqs_by_bonus: HashMap<i64, Vec<Row>> = HashMap::new();
        for rrow in tx
            .all_rows("signup_bonus_requirement")
            .map_err(map_kit_err)?
        {
            if let Some(bid) = row_i64(&rrow, "bonus_id") {
                reqs_by_bonus.entry(bid).or_default().push(rrow);
            }
        }

        let mut out = Vec::new();
        for brow in bonus_rows {
            if row_str(&brow, "status") != Some("active") {
                continue;
            }
            let (Some(bonus_id), Some(account_id)) =
                (row_i64(&brow, "id"), row_i64(&brow, "account_id"))
            else {
                continue;
            };
            let Some((account_name, account_currency)) = open_account_meta.get(&account_id) else {
                continue;
            };
            let Some(started_on) = row_parse_date(&brow, "started_on")? else {
                continue;
            };
            let bonus_window_days = row_i64(&brow, "window_days");
            let bonus_deadline = row_parse_date(&brow, "deadline_on")?;
            let bonus_eff_deadline =
                effective_bonus_deadline(started_on, bonus_window_days, bonus_deadline);
            let bonus_title = row_str_or_empty(&brow, "title");
            let reward_cash_minor = row_i64(&brow, "reward_cash_minor");
            let reward_currency = row_opt_str(&brow, "reward_currency");
            let cash_currency = reward_currency.as_deref().unwrap_or(account_currency);
            let reward_summary = reward_summary_from_row(&brow, cash_currency, &scales);
            let owner_ids: Vec<i64> = owners_by_acc
                .get(&account_id)
                .map(|list| list.iter().map(|o| o.person_id).collect())
                .unwrap_or_default();

            let reqs = reqs_by_bonus
                .get(&bonus_id)
                .map(Vec::as_slice)
                .unwrap_or(&[]);

            if reqs.is_empty() {
                if let Some(due_on) = bonus_eff_deadline {
                    out.push(ActiveBonusDeadlineEntry {
                        bonus_id,
                        requirement_id: None,
                        account_name: account_name.clone(),
                        bonus_title,
                        requirement_label: None,
                        reward_summary,
                        due_on,
                        days_remaining: due_on.days_since(today),
                        amount_minor: reward_cash_minor,
                        currency: Some(cash_currency.to_string()),
                        owner_ids,
                    });
                }
                continue;
            }

            let mut needs_bonus_fallback = false;
            let mut fallback_amount: Option<i64> = None;
            let mut fallback_currency: Option<String> = None;

            for rrow in reqs {
                let req_id = match row_i64(rrow, "id") {
                    Some(id) => id,
                    None => continue,
                };
                let metrics = SignupBonusRequirementProgress {
                    target_amount_minor: row_i64(rrow, "target_amount_minor"),
                    current_amount_minor: row_i64(rrow, "current_amount_minor").unwrap_or(0),
                    target_count: row_i64(rrow, "target_count"),
                    current_count: row_i64(rrow, "current_count").unwrap_or(0),
                    completed: row_bool(rrow, "completed"),
                };
                if is_requirement_satisfied(&metrics) {
                    continue;
                }

                let req_window_days = row_i64(rrow, "window_days");
                let req_deadline = row_parse_date(rrow, "deadline_on")?;
                let has_own_deadline = req_deadline.is_some() || req_window_days.is_some();

                if has_own_deadline {
                    if let Some(due_on) = effective_requirement_deadline(
                        started_on,
                        bonus_eff_deadline,
                        req_window_days,
                        req_deadline,
                    ) {
                        let req_label = row_opt_str(rrow, "label")
                            .or_else(|| row_opt_str(rrow, "kind"));
                        out.push(ActiveBonusDeadlineEntry {
                            bonus_id,
                            requirement_id: Some(req_id),
                            account_name: account_name.clone(),
                            bonus_title: bonus_title.clone(),
                            requirement_label: req_label,
                            reward_summary: reward_summary.clone(),
                            due_on,
                            days_remaining: due_on.days_since(today),
                            amount_minor: metrics.target_amount_minor.or(reward_cash_minor),
                            currency: row_opt_str(rrow, "currency_code")
                                .or_else(|| reward_currency.clone())
                                .or_else(|| Some(account_currency.clone())),
                            owner_ids: owner_ids.clone(),
                        });
                    }
                } else {
                    needs_bonus_fallback = true;
                    if fallback_amount.is_none() {
                        fallback_amount = metrics.target_amount_minor;
                    }
                    if fallback_currency.is_none() {
                        fallback_currency = row_opt_str(rrow, "currency_code");
                    }
                }
            }

            if needs_bonus_fallback {
                if let Some(due_on) = bonus_eff_deadline {
                    out.push(ActiveBonusDeadlineEntry {
                        bonus_id,
                        requirement_id: None,
                        account_name: account_name.clone(),
                        bonus_title,
                        requirement_label: None,
                        reward_summary,
                        due_on,
                        days_remaining: due_on.days_since(today),
                        amount_minor: fallback_amount.or(reward_cash_minor),
                        currency: fallback_currency
                            .or(reward_currency)
                            .or_else(|| Some(account_currency.clone())),
                        owner_ids,
                    });
                }
            }
        }

        Ok(out)
    }

    impl Book {
        /// Lists unified multi-requirement sign-up bonuses optionally filtered by `account_id`
        /// and/or `status`, hydrated with account metadata and computed requirement progress.
        pub fn list_signup_bonuses(
            &self,
            account_id: Option<i64>,
            status: Option<&str>,
        ) -> Result<Vec<SignupBonusView>, BookError> {
            let today = self.today()?;
            self.list_signup_bonuses_as_of(today, account_id, status)
        }

        pub(crate) fn list_signup_bonuses_as_of(
            &self,
            as_of: Date,
            account_id: Option<i64>,
            status: Option<&str>,
        ) -> Result<Vec<SignupBonusView>, BookError> {
            let status_filter = match status.map(str::trim).filter(|s| !s.is_empty()) {
                Some(s) => {
                    if !SIGNUP_BONUS_OFFER_STATUSES.contains(&s) {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                    Some(s)
                }
                None => None,
            };

            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;

            let mut accounts: HashMap<i64, AccountMeta> = HashMap::new();
            for row in tx.all_rows("account").map_err(map_kit_err)? {
                if let Some(aid) = row_i64(&row, "id") {
                    accounts.insert(
                        aid,
                        AccountMeta {
                            name: row_str_or_empty(&row, "name"),
                            kind: row_str_or_empty(&row, "kind"),
                            currency: row_str(&row, "currency").unwrap_or("USD").to_string(),
                        },
                    );
                }
            }

            let mut reqs_by_bonus: HashMap<i64, Vec<Row>> = HashMap::new();
            for rrow in tx
                .all_rows("signup_bonus_requirement")
                .map_err(map_kit_err)?
            {
                if let Some(bid) = row_i64(&rrow, "bonus_id") {
                    reqs_by_bonus.entry(bid).or_default().push(rrow);
                }
            }

            let fallback_acc = AccountMeta {
                name: String::new(),
                kind: String::new(),
                currency: "USD".to_string(),
            };

            let mut out = Vec::new();
            for row in tx.all_rows("signup_bonus").map_err(map_kit_err)? {
                let acc_id = row_i64(&row, "account_id").unwrap_or(0);
                if let Some(filter_acc) = account_id {
                    if acc_id != filter_acc {
                        continue;
                    }
                }
                if let Some(filter_st) = status_filter {
                    if row_str(&row, "status") != Some(filter_st) {
                        continue;
                    }
                }
                let bid = row_req_i64(&row, "signup_bonus", "id")?;
                let acc_meta = accounts.get(&acc_id).unwrap_or(&fallback_acc);
                let req_rows = reqs_by_bonus
                    .get(&bid)
                    .map(Vec::as_slice)
                    .unwrap_or(&[]);
                out.push(build_bonus_view(&row, acc_meta, req_rows, as_of)?);
            }

            out.sort_by(|a, b| {
                (
                    status_sort_rank(&a.status),
                    a.earliest_open_deadline.is_none(),
                    a.earliest_open_deadline,
                    a.effective_deadline_on.is_none(),
                    a.effective_deadline_on,
                    std::cmp::Reverse(a.started_on),
                    a.id,
                )
                    .cmp(&(
                        status_sort_rank(&b.status),
                        b.earliest_open_deadline.is_none(),
                        b.earliest_open_deadline,
                        b.effective_deadline_on.is_none(),
                        b.effective_deadline_on,
                        std::cmp::Reverse(b.started_on),
                        b.id,
                    ))
            });

            Ok(out)
        }

        /// Reads a single hydrated [`SignupBonusView`] by primary key `id`.
        pub fn get_signup_bonus(&self, id: i64) -> Result<SignupBonusView, BookError> {
            let today = self.today()?;
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;
            load_single_bonus_view_in_txn(&tx, id, today)
        }

        /// Atomically creates a sign-up bonus and all nested requirements in ONE transaction.
        ///
        /// Auto-computes `deadline_on` as `started_on + window_days` when `window_days` is
        /// provided and `deadline_on` is omitted.
        pub fn create_signup_bonus(
            &self,
            input: NewSignupBonus,
        ) -> Result<SignupBonusView, BookError> {
            let title = input.title.trim().to_string();
            let status = input
                .status
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("active")
                .to_string();
            let reward_kind = input.reward_kind.trim().to_string();
            if title.is_empty()
                || !SIGNUP_BONUS_OFFER_STATUSES.contains(&status.as_str())
                || !SIGNUP_BONUS_REWARD_KINDS.contains(&reward_kind.as_str())
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            validate_opt_pos_days(input.window_days)?;
            validate_opt_nonneg(input.reward_cash_minor)?;
            validate_opt_nonneg(input.reward_points)?;

            let today = self.today()?;
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            if tx
                .get_by_pk("account", &Value::from(input.account_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
            }
            let reward_currency = validate_opt_currency_fk(&tx, input.reward_currency)?;
            let deadline_on =
                effective_bonus_deadline(input.started_on, input.window_days, input.deadline_on);

            let mut rec = Map::new();
            rec.insert("account_id".to_string(), Value::from(input.account_id));
            rec.insert("title".to_string(), Value::from(title.as_str()));
            rec.insert("status".to_string(), Value::from(status.as_str()));
            rec.insert(
                "started_on".to_string(),
                Value::from(input.started_on.to_string()),
            );
            put_opt_i64(&mut rec, "window_days", input.window_days);
            put_opt_date(&mut rec, "deadline_on", deadline_on);
            rec.insert("reward_kind".to_string(), Value::from(reward_kind.as_str()));
            put_opt_i64(&mut rec, "reward_cash_minor", input.reward_cash_minor);
            put_opt_str(&mut rec, "reward_currency", reward_currency);
            put_opt_i64(&mut rec, "reward_points", input.reward_points);
            put_opt_str(&mut rec, "reward_unit", input.reward_unit);
            put_opt_str(&mut rec, "reward_text", input.reward_text);
            put_opt_date(&mut rec, "received_on", input.received_on);
            put_opt_str(&mut rec, "notes", input.notes);
            rec.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("signup_bonus", rec).map_err(map_kit_err)?;
            let bonus_id = row_req_i64(&inserted, "signup_bonus", "id")?;

            for (idx, req) in input.requirements.into_iter().enumerate() {
                let sort_order = req.sort_order.unwrap_or(idx as i64);
                let req_map = build_requirement_map_in_txn(
                    &tx,
                    bonus_id,
                    input.started_on,
                    sort_order,
                    req,
                )?;
                tx.insert("signup_bonus_requirement", req_map)
                    .map_err(map_kit_err)?;
            }

            let view = load_single_bonus_view_in_txn(&tx, bonus_id, today)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(view)
        }

        /// Partially updates an existing `signup_bonus` row with optional optimistic concurrency.
        pub fn update_signup_bonus(
            &self,
            id: i64,
            patch: UpdateSignupBonus,
        ) -> Result<SignupBonusView, BookError> {
            let today = self.today()?;
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("signup_bonus", &Value::from(id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("signup_bonus {id} not found")))?;
            let current_version = row_i64(&existing, "version").unwrap_or(1);
            if let Some(ev) = patch.expected_version {
                if ev != current_version {
                    return Err(BookError::Conflict);
                }
            }

            let mut updates = Map::new();
            if let Some(account_id) = patch.account_id {
                if tx
                    .get_by_pk("account", &Value::from(account_id))
                    .map_err(map_kit_err)?
                    .is_none()
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
                updates.insert("account_id".to_string(), Value::from(account_id));
            }
            if let Some(raw_title) = patch.title {
                let title = raw_title.trim().to_string();
                if title.is_empty() {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                updates.insert("title".to_string(), Value::from(title));
            }
            if let Some(raw_status) = patch.status {
                let status = raw_status.trim();
                if !SIGNUP_BONUS_OFFER_STATUSES.contains(&status) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                updates.insert("status".to_string(), Value::from(status));
            }
            if let Some(started_on) = patch.started_on {
                updates.insert("started_on".to_string(), Value::from(started_on.to_string()));
            }
            match patch.window_days {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("window_days".to_string(), Value::Null);
                }
                Patch::Set(days) => {
                    validate_opt_pos_days(Some(days))?;
                    updates.insert("window_days".to_string(), Value::from(days));
                }
            }
            match patch.deadline_on {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("deadline_on".to_string(), Value::Null);
                }
                Patch::Set(d) => {
                    updates.insert("deadline_on".to_string(), Value::from(d.to_string()));
                }
            }
            if let Some(raw_rk) = patch.reward_kind {
                let rk = raw_rk.trim();
                if !SIGNUP_BONUS_REWARD_KINDS.contains(&rk) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                updates.insert("reward_kind".to_string(), Value::from(rk));
            }
            match patch.reward_cash_minor {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("reward_cash_minor".to_string(), Value::Null);
                }
                Patch::Set(amt) => {
                    validate_opt_nonneg(Some(amt))?;
                    updates.insert("reward_cash_minor".to_string(), Value::from(amt));
                }
            }
            match patch.reward_currency {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("reward_currency".to_string(), Value::Null);
                }
                Patch::Set(code) => {
                    let norm = validate_opt_currency_fk(&tx, Some(code))?;
                    put_opt_str(&mut updates, "reward_currency", norm);
                }
            }
            match patch.reward_points {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("reward_points".to_string(), Value::Null);
                }
                Patch::Set(pts) => {
                    validate_opt_nonneg(Some(pts))?;
                    updates.insert("reward_points".to_string(), Value::from(pts));
                }
            }
            match patch.reward_unit {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("reward_unit".to_string(), Value::Null);
                }
                Patch::Set(unit) => put_opt_str(&mut updates, "reward_unit", Some(unit)),
            }
            match patch.reward_text {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("reward_text".to_string(), Value::Null);
                }
                Patch::Set(txt) => put_opt_str(&mut updates, "reward_text", Some(txt)),
            }
            match patch.received_on {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("received_on".to_string(), Value::Null);
                }
                Patch::Set(d) => {
                    updates.insert("received_on".to_string(), Value::from(d.to_string()));
                }
            }
            match patch.notes {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("notes".to_string(), Value::Null);
                }
                Patch::Set(notes) => put_opt_str(&mut updates, "notes", Some(notes)),
            }

            let next_ver = next_version(current_version)?;
            updates.insert("version".to_string(), Value::from(next_ver));
            tx.update("signup_bonus", &Value::from(id), updates)
                .map_err(map_kit_err)?;

            let view = load_single_bonus_view_in_txn(&tx, id, today)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(view)
        }

        /// Deletes a sign-up bonus and all its child requirements atomically.
        pub fn delete_signup_bonus(&self, id: i64) -> Result<(), BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            if tx
                .get_by_pk("signup_bonus", &Value::from(id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("signup_bonus {id} not found")));
            }

            let req_ids: Vec<i64> = tx
                .all_rows("signup_bonus_requirement")
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| row_i64(r, "bonus_id") == Some(id))
                .filter_map(|r| row_i64(&r, "id"))
                .collect();
            for rid in req_ids {
                tx.delete("signup_bonus_requirement", &Value::from(rid))
                    .map_err(map_kit_err)?;
            }

            crate::custom::delete_record_sidecars_in_txn(&mut tx, "signup_bonus", id)?;
            tx.delete("signup_bonus", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Inserts or updates one requirement belonging to `bonus_id`, returning the refreshed
        /// [`SignupBonusView`]. Automatically transitions an `"active"` bonus to `"met"` if all
        /// requirements become completed.
        pub fn upsert_signup_bonus_requirement(
            &self,
            bonus_id: i64,
            input: UpsertSignupBonusRequirement,
        ) -> Result<SignupBonusView, BookError> {
            let today = self.today()?;
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let bonus_row = tx
                .get_by_pk("signup_bonus", &Value::from(bonus_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
            let bonus_started_on = row_parse_date(&bonus_row, "started_on")?
                .ok_or_else(|| BookError::Other("signup_bonus.started_on missing".to_string()))?;

            if let Some(req_id) = input.id {
                let existing = tx
                    .get_by_pk("signup_bonus_requirement", &Value::from(req_id))
                    .map_err(map_kit_err)?
                    .ok_or_else(|| {
                        BookError::Other(format!("signup_bonus_requirement {req_id} not found"))
                    })?;
                if row_i64(&existing, "bonus_id") != Some(bonus_id) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                let sort_order = input
                    .sort_order
                    .unwrap_or_else(|| row_i64(&existing, "sort_order").unwrap_or(0));
                let rec = build_requirement_map_in_txn(
                    &tx,
                    bonus_id,
                    bonus_started_on,
                    sort_order,
                    NewSignupBonusRequirement {
                        sort_order: Some(sort_order),
                        kind: input.kind,
                        label: input.label,
                        target_amount_minor: input.target_amount_minor,
                        current_amount_minor: input
                            .current_amount_minor
                            .or_else(|| row_i64(&existing, "current_amount_minor")),
                        currency_code: input.currency_code,
                        target_count: input.target_count,
                        current_count: input
                            .current_count
                            .or_else(|| row_i64(&existing, "current_count")),
                        unit_label: input.unit_label,
                        window_days: input.window_days,
                        deadline_on: input.deadline_on,
                        completed: input.completed,
                        notes: input.notes,
                    },
                )?;
                tx.update("signup_bonus_requirement", &Value::from(req_id), rec)
                    .map_err(map_kit_err)?;
            } else {
                let next_sort = match input.sort_order {
                    Some(s) => s,
                    None => tx
                        .all_rows("signup_bonus_requirement")
                        .map_err(map_kit_err)?
                        .into_iter()
                        .filter(|r| row_i64(r, "bonus_id") == Some(bonus_id))
                        .filter_map(|r| row_i64(&r, "sort_order"))
                        .max()
                        .map_or(0, |m| m.saturating_add(1)),
                };
                let rec = build_requirement_map_in_txn(
                    &tx,
                    bonus_id,
                    bonus_started_on,
                    next_sort,
                    NewSignupBonusRequirement {
                        sort_order: Some(next_sort),
                        kind: input.kind,
                        label: input.label,
                        target_amount_minor: input.target_amount_minor,
                        current_amount_minor: input.current_amount_minor,
                        currency_code: input.currency_code,
                        target_count: input.target_count,
                        current_count: input.current_count,
                        unit_label: input.unit_label,
                        window_days: input.window_days,
                        deadline_on: input.deadline_on,
                        completed: input.completed,
                        notes: input.notes,
                    },
                )?;
                tx.insert("signup_bonus_requirement", rec)
                    .map_err(map_kit_err)?;
            }

            maybe_auto_transition_bonus_to_met_in_txn(&mut tx, bonus_id)?;
            let view = load_single_bonus_view_in_txn(&tx, bonus_id, today)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(view)
        }

        /// Updates numeric progress (`current_amount_minor`, `current_count`) and/or `completed`
        /// on a single sign-up bonus requirement.
        ///
        /// Auto-marks `completed = true` when all configured targets are reached unless explicitly
        /// forced `Some(false)`, and auto-transitions an `"active"` parent bonus to `"met"` when
        /// all of its requirements are completed.
        pub fn update_signup_bonus_requirement_progress(
            &self,
            req_id: i64,
            current_amount_minor: Option<i64>,
            current_count: Option<i64>,
            completed: Option<bool>,
        ) -> Result<SignupBonusView, BookError> {
            validate_opt_nonneg(current_amount_minor)?;
            validate_opt_nonneg(current_count)?;

            let today = self.today()?;
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("signup_bonus_requirement", &Value::from(req_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| {
                    BookError::Other(format!("signup_bonus_requirement {req_id} not found"))
                })?;
            let bonus_id = row_req_i64(&existing, "signup_bonus_requirement", "bonus_id")?;
            let target_amount_minor = row_i64(&existing, "target_amount_minor");
            let target_count = row_i64(&existing, "target_count");
            let new_amount = current_amount_minor
                .unwrap_or_else(|| row_i64(&existing, "current_amount_minor").unwrap_or(0));
            let new_count =
                current_count.unwrap_or_else(|| row_i64(&existing, "current_count").unwrap_or(0));
            let existing_completed = row_bool(&existing, "completed");

            let targets_met =
                compute_targets_met(target_amount_minor, new_amount, target_count, new_count);
            let new_completed = match completed {
                Some(b) => b,
                None => {
                    if targets_met {
                        true
                    } else {
                        existing_completed
                    }
                }
            };

            let mut patch = Map::new();
            patch.insert(
                "current_amount_minor".to_string(),
                Value::from(new_amount),
            );
            patch.insert("current_count".to_string(), Value::from(new_count));
            patch.insert("completed".to_string(), Value::from(new_completed));
            tx.update("signup_bonus_requirement", &Value::from(req_id), patch)
                .map_err(map_kit_err)?;

            maybe_auto_transition_bonus_to_met_in_txn(&mut tx, bonus_id)?;
            let view = load_single_bonus_view_in_txn(&tx, bonus_id, today)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(view)
        }

        /// Deletes a single requirement by `req_id` and returns the refreshed [`SignupBonusView`].
        pub fn delete_signup_bonus_requirement(
            &self,
            req_id: i64,
        ) -> Result<SignupBonusView, BookError> {
            let today = self.today()?;
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("signup_bonus_requirement", &Value::from(req_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| {
                    BookError::Other(format!("signup_bonus_requirement {req_id} not found"))
                })?;
            let bonus_id = row_req_i64(&existing, "signup_bonus_requirement", "bonus_id")?;

            tx.delete("signup_bonus_requirement", &Value::from(req_id))
                .map_err(map_kit_err)?;
            maybe_auto_transition_bonus_to_met_in_txn(&mut tx, bonus_id)?;
            let view = load_single_bonus_view_in_txn(&tx, bonus_id, today)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(view)
        }
    }

    /// Builds open-account `(name, currency)` metadata from rows the caller already loaded.
    pub(crate) fn open_account_meta_from_rows(
        rows: &[Row],
        open_account_ids: &HashSet<i64>,
    ) -> HashMap<i64, (String, String)> {
        let mut out = HashMap::with_capacity(open_account_ids.len());
        for acc in rows {
            if let Some(id) = row_i64(acc, "id") {
                if open_account_ids.contains(&id) {
                    out.insert(
                        id,
                        (
                            row_str_or_empty(acc, "name"),
                            row_str(acc, "currency").unwrap_or("USD").to_string(),
                        ),
                    );
                }
            }
        }
        out
    }

    /// Scans `account` once and keeps rows whose ids are in `open_account_ids`.
    pub(crate) fn build_open_account_meta_map(
        tx: &Transaction<'_>,
        open_account_ids: &HashSet<i64>,
    ) -> Result<HashMap<i64, (String, String)>, BookError> {
        let rows = tx.all_rows("account").map_err(map_kit_err)?;
        Ok(open_account_meta_from_rows(&rows, open_account_ids))
    }

    /// Open-account `(name, currency)` pairs for `open_account_ids`.
    ///
    /// Pass the `account` rows the caller already loaded so this does not scan again.
    /// `None` scans `account` once.
    pub(crate) fn open_account_meta_in_txn(
        tx: &Transaction<'_>,
        preloaded_rows: Option<&[Row]>,
        open_account_ids: &HashSet<i64>,
    ) -> Result<HashMap<i64, (String, String)>, BookError> {
        if let Some(rows) = preloaded_rows {
            Ok(open_account_meta_from_rows(rows, open_account_ids))
        } else {
            build_open_account_meta_map(tx, open_account_ids)
        }
    }
}

#[cfg(feature = "engine")]
pub(crate) use engine_signup_bonuses::{
    collect_active_signup_bonus_deadlines_in_txn, open_account_meta_in_txn,
};

#[cfg(test)]
mod tests {
    use super::{
        effective_bonus_deadline, effective_requirement_deadline, is_requirement_satisfied,
        requirement_progress_bps, SignupBonusRequirementProgress,
    };
    use crate::time::Date;

    #[test]
    fn effective_deadlines_compute_exact_calendar_offsets_and_fallbacks() {
        let start = Date::from_ymd(2026, 1, 15);
        // Auto-computed from started_on + 90 days (2026 is not a leap year: Jan 16 + Feb 28 + Mar 31 + Apr 15 = 90).
        assert_eq!(
            effective_bonus_deadline(start, Some(90), None),
            Some(Date::from_ymd(2026, 4, 15))
        );
        // Leap year check: 2024-01-15 + 90 days = 2024-04-14.
        assert_eq!(
            effective_bonus_deadline(Date::from_ymd(2024, 1, 15), Some(90), None),
            Some(Date::from_ymd(2024, 4, 14))
        );
        // Explicit deadline overrides window_days.
        let explicit = Date::from_ymd(2026, 5, 1);
        assert_eq!(
            effective_bonus_deadline(start, Some(90), Some(explicit)),
            Some(explicit)
        );
        // Non-positive window_days yields None when explicit deadline is absent.
        assert_eq!(effective_bonus_deadline(start, Some(0), None), None);
        assert_eq!(effective_bonus_deadline(start, Some(-5), None), None);

        // Requirement deadline precedence: req_deadline > started_on + req_window > bonus_eff.
        let bonus_eff = Some(Date::from_ymd(2026, 4, 15));
        assert_eq!(
            effective_requirement_deadline(start, bonus_eff, Some(60), None),
            Some(Date::from_ymd(2026, 3, 16))
        );
        assert_eq!(
            effective_requirement_deadline(
                start,
                bonus_eff,
                Some(60),
                Some(Date::from_ymd(2026, 3, 20))
            ),
            Some(Date::from_ymd(2026, 3, 20))
        );
        assert_eq!(
            effective_requirement_deadline(start, bonus_eff, None, None),
            bonus_eff
        );
    }

    #[test]
    fn requirement_progress_and_satisfaction_exact_integer_math() {
        // Money target only: $2,000 / $4,000 = 5000 bps.
        let half_spend = SignupBonusRequirementProgress {
            target_amount_minor: Some(400_000),
            current_amount_minor: 200_000,
            ..Default::default()
        };
        assert_eq!(requirement_progress_bps(&half_spend), 5_000);
        assert!(!is_requirement_satisfied(&half_spend));

        // 1 cent short of $4,000 must stay strictly below 10_000 bps and unsatisfied.
        let almost_spend = SignupBonusRequirementProgress {
            target_amount_minor: Some(400_000),
            current_amount_minor: 399_999,
            ..Default::default()
        };
        assert_eq!(requirement_progress_bps(&almost_spend), 9_999);
        assert!(!is_requirement_satisfied(&almost_spend));

        // Reached / exceeded target caps at 10_000 bps and is satisfied.
        let full_spend = SignupBonusRequirementProgress {
            target_amount_minor: Some(400_000),
            current_amount_minor: 450_000,
            ..Default::default()
        };
        assert_eq!(requirement_progress_bps(&full_spend), 10_000);
        assert!(is_requirement_satisfied(&full_spend));

        // Count target only: 15 / 20 debit transactions = 7500 bps.
        let count_req = SignupBonusRequirementProgress {
            target_count: Some(20),
            current_count: 15,
            ..Default::default()
        };
        assert_eq!(requirement_progress_bps(&count_req), 7_500);
        assert!(!is_requirement_satisfied(&count_req));

        // Combined money + count target: money 100% + count 50% = 7500 bps, NOT satisfied until both met.
        let combined_partial = SignupBonusRequirementProgress {
            target_amount_minor: Some(2_500_000),
            current_amount_minor: 2_500_000,
            target_count: Some(90),
            current_count: 45,
            completed: false,
        };
        assert_eq!(requirement_progress_bps(&combined_partial), 7_500);
        assert!(!is_requirement_satisfied(&combined_partial));

        let combined_done = SignupBonusRequirementProgress {
            current_count: 90,
            ..combined_partial
        };
        assert_eq!(requirement_progress_bps(&combined_done), 10_000);
        assert!(is_requirement_satisfied(&combined_done));

        // Checkbox-only requirement (no targets) is unsatisfied until completed == true.
        let custom_open = SignupBonusRequirementProgress::default();
        assert_eq!(requirement_progress_bps(&custom_open), 0);
        assert!(!is_requirement_satisfied(&custom_open));

        let custom_done = SignupBonusRequirementProgress {
            completed: true,
            ..Default::default()
        };
        assert_eq!(requirement_progress_bps(&custom_done), 10_000);
        assert!(is_requirement_satisfied(&custom_done));
    }

    #[cfg(feature = "engine")]
    #[test]
    fn date_add_days_matches_chrono_duration_days_exactly() {
        use chrono::{Datelike, Duration, NaiveDate};

        let samples = [
            (2023, 12, 15, 30),
            (2024, 1, 15, 60),
            (2024, 1, 31, 90),
            (2024, 2, 29, 365),
            (2026, 4, 1, 90),
            (2026, 4, 1, 180),
            (2099, 11, 20, 120),
            (2000, 1, 1, 1000),
        ];
        for (y, m, d, offset) in samples {
            let pure = effective_bonus_deadline(Date::from_ymd(y, m, d), Some(offset), None)
                .expect("valid pure date");
            let nd = NaiveDate::from_ymd_opt(y, u32::from(m), u32::from(d)).unwrap()
                + Duration::days(offset);
            assert_eq!(
                pure,
                Date::from_ymd(nd.year(), nd.month() as u8, nd.day() as u8),
                "mismatch for {y}-{m:02}-{d:02} + {offset}d"
            );
        }
    }
}
