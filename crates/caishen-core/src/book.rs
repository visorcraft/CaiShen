use std::cell::Cell;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, RwLock};

use mongreldb_kit::{Database, Expr, KitError, Literal, Query, Row, Select, Transaction};
use serde_json::{Map, Value};

use crate::money::{format_minor_units, parse_minor_units, MoneyError};
use crate::passphrase::passphrase_accepted;
use crate::row_util::{
    clean_opt, derive_last4, load_owner_entries, load_owner_summaries_for_parent, next_version,
    now_unix_micros, owner_share_for_person, row_bool, row_bool_or, row_has_nonempty_str, row_i64,
    row_opt_str, row_parse_date as parse_row_date, row_req_i64, row_req_str, row_str,
    row_str_or_empty, OwnerEntriesByParent,
};
use crate::schema::{
    book_schema, migrations, ACCOUNT_KINDS, AUTOPAY_KINDS, CARD_KINDS, CASH_KINDS,
    INVESTMENT_KINDS, PERSON_KINDS, PROOF_TABLE, REGISTER_NAMES, TAX_ID_KINDS,
};
pub use crate::schema::{proof_schema, KitSchema};
use crate::search::search_in_txn;
use crate::snapshot::{
    convert_to_reporting_indexed, is_debt_kind, load_currency_scales, load_observations,
    load_snapshot_in_txn, replace_snapshot_in_txn_with_balances, save_imported_snapshot_in_txn,
    Bucket, ObservationCache, ObservationRecord, QuoteIndex, SnapshotDetail,
};
use crate::staleness::{needs_review_for_account, staleness};
use crate::time::{today_in_time_zone, Date};
pub use crate::{
    AccountOwnerInput, AccountRow, BalanceEdit, BalanceObservationRecord, BookError,
    BookSettingsSummary, ConstraintKind, CustomColumnFilter, CustomColumnMatch, Footer, NavCounts,
    NewAccount, NewPerson, Observation, OwnerSummary, Patch, PersonDetail, PersonRecord,
    RegisterFilter, SaveBalance, SaveOutcome, SearchHit, Session, SessionEdit, SortDirection,
    SortField, UndoOutcome, UpdateAccount, UpdateBookSettings, UpdatePerson,
};

pub(crate) fn map_kit_err(err: KitError) -> BookError {
    match err {
        KitError::DatabaseLocked(_) => BookError::BookBusy,
        KitError::Conflict(_) => BookError::Conflict,
        KitError::Validation(_) | KitError::TriggerValidation(_) => {
            BookError::InvalidConstraint(ConstraintKind::Validation)
        }
        KitError::Duplicate(_) => BookError::InvalidConstraint(ConstraintKind::Duplicate),
        KitError::ForeignKey(_) => BookError::InvalidConstraint(ConstraintKind::ForeignKey),
        KitError::Restrict(msg) => {
            if msg.contains("person") {
                BookError::PersonInUse
            } else {
                BookError::InvalidConstraint(ConstraintKind::Restrict)
            }
        }
        KitError::Migration(msg) => BookError::Migration(msg),
        other => BookError::Other(other.to_string()),
    }
}

pub(crate) fn map_open_err(err: KitError) -> BookError {
    match err {
        KitError::DatabaseLocked(_) => BookError::BookBusy,
        KitError::Integrity(_) | KitError::InvalidCredentials(_) => BookError::WrongPassphrase,
        KitError::Conflict(_) => BookError::Conflict,
        other => BookError::Other(other.to_string()),
    }
}

thread_local! {
    static BALANCE_OBSERVATION_TABLE_SCANS: Cell<u64> = const { Cell::new(0) };
}

/// Counts one application-level full read of `balance_observation`.
pub(crate) fn note_balance_observation_table_scan() {
    BALANCE_OBSERVATION_TABLE_SCANS.with(|cell| {
        cell.set(cell.get().saturating_add(1));
    });
}

pub(crate) fn balance_observation_table_scan_count() -> u64 {
    BALANCE_OBSERVATION_TABLE_SCANS.with(|cell| cell.get())
}

pub(crate) fn reset_balance_observation_table_scan_count() {
    BALANCE_OBSERVATION_TABLE_SCANS.with(|cell| cell.set(0));
}

pub(crate) struct BookSettings {
    pub(crate) reporting_currency: String,
    pub(crate) time_zone: String,
    pub(crate) fresh_days: i64,
    pub(crate) aging_days: i64,
    pub(crate) idle_minutes: i64,
    pub(crate) include_entities: bool,
}

pub(crate) fn load_settings_in_txn(tx: &Transaction<'_>) -> Result<BookSettings, BookError> {
    let row = tx
        .get_by_pk("book_settings", &Value::from(1))
        .map_err(map_kit_err)?
        .ok_or_else(|| BookError::Other("book_settings row missing".to_string()))?;
    Ok(BookSettings {
        reporting_currency: row_str(&row, "reporting_currency")
            .unwrap_or("USD")
            .to_string(),
        time_zone: row_str(&row, "time_zone").unwrap_or("UTC").to_string(),
        fresh_days: row_i64(&row, "fresh_days").unwrap_or(14),
        aging_days: row_i64(&row, "aging_days").unwrap_or(30),
        idle_minutes: row_i64(&row, "idle_minutes").unwrap_or(5),
        include_entities: row_bool_or(&row, "include_entities", true),
    })
}

fn load_sidebar_layout(tx: &Transaction<'_>) -> Result<Vec<String>, BookError> {
    let row = tx
        .get_by_pk("sidebar_layout", &Value::from(1))
        .map_err(map_kit_err)?;
    match row.as_ref().and_then(|row| row_str(row, "entries")) {
        Some(entries) => {
            serde_json::from_str(entries).map_err(|err| BookError::Other(err.to_string()))
        }
        None => Ok(Vec::new()),
    }
}

pub(crate) fn save_sidebar_layout(
    tx: &mut Transaction<'_>,
    entries: &[String],
) -> Result<(), BookError> {
    let mut seen = HashSet::new();
    if entries.len() > 64
        || entries
            .first()
            .is_some_and(|entry| !entry.starts_with("group-"))
        || entries.iter().any(|entry| {
            entry.is_empty()
                || entry.len() > 48
                || !entry
                    .bytes()
                    .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
                || !seen.insert(entry)
        })
    {
        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
    }
    let encoded =
        serde_json::to_string(entries).map_err(|err| BookError::Other(err.to_string()))?;
    let mut patch = Map::from_iter([("entries".to_string(), Value::from(encoded))]);
    let id = Value::from(1);
    if tx
        .get_by_pk("sidebar_layout", &id)
        .map_err(map_kit_err)?
        .is_some()
    {
        tx.update("sidebar_layout", &id, patch)
            .map_err(map_kit_err)?;
    } else {
        patch.insert("id".to_string(), id);
        tx.insert("sidebar_layout", patch).map_err(map_kit_err)?;
    }
    Ok(())
}

pub(crate) fn save_person_order(tx: &mut Transaction<'_>, order: &[i64]) -> Result<(), BookError> {
    let mut unique = HashSet::new();
    for id in order {
        if !unique.insert(*id)
            || tx
                .get_by_pk("person", &Value::from(*id))
                .map_err(map_kit_err)?
                .is_none()
        {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
    }
    let id = Value::from(1);
    let encoded = serde_json::to_string(order).map_err(|err| BookError::Other(err.to_string()))?;
    let mut fields = Map::from_iter([("entries".to_string(), Value::from(encoded))]);
    if tx
        .get_by_pk("person_order", &id)
        .map_err(map_kit_err)?
        .is_some()
    {
        tx.update("person_order", &id, fields)
            .map_err(map_kit_err)?;
    } else {
        fields.insert("id".to_string(), id);
        tx.insert("person_order", fields).map_err(map_kit_err)?;
    }
    Ok(())
}

/// Inserts a single balance observation row inside an open Kit transaction. Does not commit `tx`.
pub fn insert_observation_in_txn(
    tx: &mut Transaction<'_>,
    account_id: i64,
    amount: Option<i64>,
    as_of: Date,
    recorded_at: i64,
    new_version: i64,
) -> Result<Observation, BookError> {
    insert_observation_in_txn_with_id(
        tx,
        None,
        account_id,
        amount,
        as_of,
        recorded_at,
        new_version,
        None,
    )
}

/// Inserts a single balance observation row with optional validated `correction_of` lineage inside
/// an open Kit transaction. Does not commit `tx`.
pub fn insert_observation_with_correction_in_txn(
    tx: &mut Transaction<'_>,
    account_id: i64,
    amount: Option<i64>,
    as_of: Date,
    recorded_at: i64,
    new_version: i64,
    correction_of: Option<i64>,
) -> Result<Observation, BookError> {
    insert_observation_in_txn_with_id(
        tx,
        None,
        account_id,
        amount,
        as_of,
        recorded_at,
        new_version,
        correction_of,
    )
}

#[allow(clippy::too_many_arguments)]
fn insert_observation_in_txn_with_id(
    tx: &mut Transaction<'_>,
    preallocated_id: Option<i64>,
    account_id: i64,
    amount: Option<i64>,
    as_of: Date,
    recorded_at: i64,
    new_version: i64,
    correction_of: Option<i64>,
) -> Result<Observation, BookError> {
    if let Some(target_id) = correction_of {
        let target_row = tx
            .get_by_pk("balance_observation", &Value::from(target_id))
            .map_err(map_kit_err)?
            .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
        let target_account_id = row_i64(&target_row, "account_id");
        if target_account_id != Some(account_id) {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
    }

    let mut row = Map::new();
    if let Some(id) = preallocated_id {
        row.insert("id".to_string(), Value::from(id));
    }
    row.insert("account_id".to_string(), Value::from(account_id));
    row.insert(
        "amount".to_string(),
        amount.map_or(Value::Null, Value::from),
    );
    row.insert("as_of".to_string(), Value::from(as_of.to_string()));
    row.insert("recorded_at".to_string(), Value::from(recorded_at));
    row.insert("source".to_string(), Value::from("manual"));
    row.insert(
        "correction_of".to_string(),
        correction_of.map_or(Value::Null, Value::from),
    );

    let inserted = tx
        .insert("balance_observation", row)
        .map_err(map_kit_err)?;
    let id = row_req_i64(&inserted, "balance_observation", "id")?;

    Ok(Observation {
        id,
        account_id,
        amount,
        as_of,
        recorded_at,
        version: new_version,
        correction_of,
    })
}

/// Output of [`apply_balance_edit_in_txn`] before snapshot recomputation and commit.
#[derive(Debug, Clone)]
pub struct AppliedBalanceEdit {
    pub outcome: SaveOutcome,
    pub session_edit: Option<SessionEdit>,
    pub should_replace_today_snapshot: bool,
    pub edit_as_of: Option<Date>,
}

/// Performs the optimistic version check, observation insert (or `ConfirmUnchanged`), and account
/// update inside an open Kit transaction. Does not commit `tx` and does not write idempotency or
/// snapshot rows.
pub fn apply_balance_edit_in_txn(
    tx: &mut Transaction<'_>,
    cmd: &SaveBalance,
    today: Date,
) -> Result<AppliedBalanceEdit, BookError> {
    apply_balance_edit_in_txn_with_hints(tx, cmd, today, None, None)
}

pub(crate) fn apply_balance_edit_in_txn_with_hints(
    tx: &mut Transaction<'_>,
    cmd: &SaveBalance,
    today: Date,
    obs_cache: Option<&ObservationCache>,
    preallocated_obs_id: Option<i64>,
) -> Result<AppliedBalanceEdit, BookError> {
    let acc_row = tx
        .get_by_pk("account", &Value::from(cmd.account_id))
        .map_err(map_kit_err)?
        .ok_or_else(|| BookError::Other(format!("account {} not found", cmd.account_id)))?;

    let current_version = row_req_i64(&acc_row, "account", "version")?;
    if current_version != cmd.expected_version {
        return Ok(AppliedBalanceEdit {
            outcome: SaveOutcome::Conflict { current_version },
            session_edit: None,
            should_replace_today_snapshot: false,
            edit_as_of: None,
        });
    }

    let previous_last_checked = parse_row_date(&acc_row, "last_checked")?;
    let next_version = next_version(current_version)?;

    match cmd.edit {
        BalanceEdit::ConfirmUnchanged => {
            let mut patch = Map::new();
            patch.insert("version".to_string(), Value::from(next_version));
            patch.insert("last_checked".to_string(), Value::from(today.to_string()));
            tx.update("account", &Value::from(cmd.account_id), patch)
                .map_err(map_kit_err)?;

            Ok(AppliedBalanceEdit {
                outcome: SaveOutcome::Confirmed,
                session_edit: Some(SessionEdit {
                    account_id: cmd.account_id,
                    previous_version: current_version,
                    written_version: next_version,
                    previous_last_checked,
                    inserted_observation_id: None,
                    edit_as_of: None,
                    previous_notes: None,
                    previous_secret_note: None,
                }),
                should_replace_today_snapshot: false,
                edit_as_of: None,
            })
        }
        BalanceEdit::Set { amount, as_of } | BalanceEdit::Correct { amount, as_of, .. } => {
            let correction_of = match cmd.edit {
                BalanceEdit::Correct { correction_of, .. } => Some(correction_of),
                _ => None,
            };
            let recorded_at = if let Some(cache) = obs_cache {
                now_unix_micros().max(cache.max_recorded_at.saturating_add(1))
            } else {
                note_balance_observation_table_scan();
                let mut max_rec: i64 = 0;
                for row in tx.all_rows("balance_observation").map_err(map_kit_err)? {
                    if let Some(rec) = row_i64(&row, "recorded_at") {
                        if rec > max_rec {
                            max_rec = rec;
                        }
                    }
                }
                now_unix_micros().max(max_rec.saturating_add(1))
            };
            let obs = insert_observation_in_txn_with_id(
                tx,
                preallocated_obs_id,
                cmd.account_id,
                amount,
                as_of,
                recorded_at,
                next_version,
                correction_of,
            )?;

            // Because `latest_balance_as_of(..., today)` ignores observations with `as_of > today`,
            // any save dated `today` always updates today's active balance and snapshot.
            let changes_current_as_of_today = as_of == today;

            let mut patch = Map::new();
            patch.insert("version".to_string(), Value::from(next_version));
            if changes_current_as_of_today {
                patch.insert("last_checked".to_string(), Value::from(today.to_string()));
            }
            tx.update("account", &Value::from(cmd.account_id), patch)
                .map_err(map_kit_err)?;

            let obs_id = obs.id;
            Ok(AppliedBalanceEdit {
                outcome: SaveOutcome::Applied(obs),
                session_edit: Some(SessionEdit {
                    account_id: cmd.account_id,
                    previous_version: current_version,
                    written_version: next_version,
                    previous_last_checked,
                    inserted_observation_id: Some(obs_id),
                    edit_as_of: Some(as_of),
                    previous_notes: None,
                    previous_secret_note: None,
                }),
                should_replace_today_snapshot: changes_current_as_of_today,
                edit_as_of: Some(as_of),
            })
        }
    }
}

pub(crate) type OwnersByAccount = OwnerEntriesByParent;

pub(crate) fn load_owners_by_account(tx: &Transaction<'_>) -> Result<OwnersByAccount, BookError> {
    load_owner_entries(tx, "account_owner", "account_id")
}

pub(crate) struct PersonDisplay {
    pub(crate) preferred_name: String,
    pub(crate) color: Option<String>,
}

pub(crate) struct LoginDisplay {
    pub(crate) username: String,
    pub(crate) url: Option<String>,
    pub(crate) has_password: bool,
}

pub(crate) struct AccountRowContext {
    pub(crate) settings: BookSettings,
    pub(crate) scales: Arc<HashMap<String, u32>>,
    pub(crate) observations: Arc<ObservationCache>,
    pub(crate) quotes: QuoteIndex,
    pub(crate) owners_map: OwnersByAccount,
    pub(crate) people: HashMap<i64, PersonDisplay>,
    pub(crate) logins: HashMap<i64, LoginDisplay>,
}

pub(crate) fn load_row_context_with_obs(
    tx: &Transaction<'_>,
    observations: Arc<ObservationCache>,
    scales: Arc<HashMap<String, u32>>,
    as_of: Date,
) -> Result<AccountRowContext, BookError> {
    let settings = load_settings_in_txn(tx)?;
    let quotes = QuoteIndex::load_for_reporting(tx, &settings.reporting_currency, &scales, as_of)?;
    let owners_map = load_owners_by_account(tx)?;

    let mut people = HashMap::new();
    for row in tx.all_rows("person").map_err(map_kit_err)? {
        if let Some(id) = row_i64(&row, "id") {
            people.insert(
                id,
                PersonDisplay {
                    preferred_name: row_str_or_empty(&row, "preferred_name"),
                    color: row_opt_str(&row, "color"),
                },
            );
        }
    }

    let mut logins = HashMap::new();
    for row in tx.all_rows("login").map_err(map_kit_err)? {
        if let Some(id) = row_i64(&row, "id") {
            let has_password = row_has_nonempty_str(&row, "password");
            logins.insert(
                id,
                LoginDisplay {
                    username: row_str_or_empty(&row, "username"),
                    url: row_opt_str(&row, "url"),
                    has_password,
                },
            );
        }
    }

    Ok(AccountRowContext {
        settings,
        scales,
        observations,
        quotes,
        owners_map,
        people,
        logins,
    })
}

fn default_bucket_for_kind(kind: &str) -> Bucket {
    match kind {
        "checking" | "savings" | "cash" | "gift_card" | "debit_card" => Bucket::Cash,
        "credit_card" | "loan" => Bucket::Liability,
        "retirement" | "education" => Bucket::Retirement,
        _ => Bucket::Invested,
    }
}

pub(crate) fn build_account_row(
    acc: &Row,
    ctx: &AccountRowContext,
    as_of: Date,
) -> Result<AccountRow, BookError> {
    build_account_row_with_quotes(acc, ctx, &ctx.quotes, as_of)
}

#[allow(clippy::too_many_arguments)]
fn assemble_account_row(
    acc: &Row,
    id: i64,
    currency: String,
    currency_scale: u32,
    balance_minor: Option<i64>,
    converted_balance_minor: Option<i64>,
    settings: &BookSettings,
    login_id: Option<i64>,
    login_username: Option<String>,
    login_url: Option<String>,
    has_login_password: bool,
    owner_ids: Vec<i64>,
    owners: Vec<OwnerSummary>,
    is_joint: bool,
    as_of: Date,
) -> Result<AccountRow, BookError> {
    let name = row_str_or_empty(acc, "name");
    let kind = row_str_or_empty(acc, "kind");
    let subtype = row_opt_str(acc, "subtype");
    let bucket_str = row_str(acc, "bucket").unwrap_or("cash");
    let bucket = Bucket::from_str_name(bucket_str)
        .ok_or_else(|| BookError::Other(format!("invalid bucket: {bucket_str}")))?;
    let business = row_bool(acc, "business");
    let counts_toward_net_worth = if is_debt_kind(&kind) {
        true
    } else {
        row_bool_or(acc, "counts_toward_net_worth", true)
    };
    let opened_on = parse_row_date(acc, "opened_on")?;
    let closed_on = parse_row_date(acc, "closed_on")?;
    let last_checked = parse_row_date(acc, "last_checked")?;
    let version = row_i64(acc, "version").unwrap_or(1);
    let last4 = row_opt_str(acc, "last4");
    let credit_limit = row_i64(acc, "credit_limit");
    let pending_amount = row_i64(acc, "pending_amount");
    let annual_fee = row_i64(acc, "annual_fee");
    let due_day = row_i64(acc, "due_day");
    let statement_close_day = row_i64(acc, "statement_close_day");
    let notes = row_opt_str(acc, "notes");
    let has_secret_note = row_has_nonempty_str(acc, "secret_note");

    let days_since = last_checked.map(|checked| as_of.days_since(checked));
    let row_staleness = staleness(
        balance_minor.is_some(),
        days_since,
        settings.fresh_days,
        settings.aging_days,
    );

    Ok(AccountRow {
        id,
        name,
        kind,
        subtype,
        currency,
        currency_scale,
        bucket,
        business,
        counts_toward_net_worth,
        opened_on,
        closed_on,
        last_checked,
        balance_minor,
        converted_balance_minor,
        staleness: row_staleness,
        version,
        last4,
        credit_limit,
        pending_amount,
        annual_fee,
        due_day,
        statement_close_day,
        login_id,
        login_username,
        login_url,
        notes,
        has_secret_note,
        has_login_password,
        owner_ids,
        owners,
        is_joint,
    })
}

fn build_account_row_with_quotes(
    acc: &Row,
    ctx: &AccountRowContext,
    quotes: &QuoteIndex,
    as_of: Date,
) -> Result<AccountRow, BookError> {
    let id = row_req_i64(acc, "account", "id")?;
    let currency = row_str(acc, "currency").unwrap_or("USD").to_string();
    let currency_scale = ctx.scales.get(&currency).copied().unwrap_or(2);
    let login_id = row_i64(acc, "login_id");
    let login_display = login_id.and_then(|lid| ctx.logins.get(&lid));
    let login_username = login_display.map(|l| l.username.clone());
    let login_url = login_display.and_then(|l| l.url.clone());
    let has_login_password = login_display.is_some_and(|l| l.has_password);

    let balance_minor = ctx.observations.latest_balance_as_of(id, as_of);
    let converted_balance_minor = match balance_minor {
        None => None,
        Some(native) => convert_to_reporting_indexed(
            native,
            &currency,
            &ctx.settings.reporting_currency,
            &ctx.scales,
            quotes,
        )?
        .map(|(converted, _)| converted),
    };

    let owner_entries = ctx.owners_map.get(&id).map(Vec::as_slice).unwrap_or(&[]);
    let owner_ids: Vec<i64> = owner_entries.iter().map(|o| o.person_id).collect();
    let owners: Vec<OwnerSummary> = owner_entries
        .iter()
        .map(|o| {
            let p = ctx.people.get(&o.person_id);
            OwnerSummary {
                person_id: o.person_id,
                preferred_name: p.map(|d| d.preferred_name.clone()).unwrap_or_default(),
                color: p.and_then(|d| d.color.clone()),
                position: o.position,
                share_weight: o.share_weight,
            }
        })
        .collect();
    let is_joint = owner_ids.len() > 1;

    assemble_account_row(
        acc,
        id,
        currency,
        currency_scale,
        balance_minor,
        converted_balance_minor,
        &ctx.settings,
        login_id,
        login_username,
        login_url,
        has_login_password,
        owner_ids,
        owners,
        is_joint,
        as_of,
    )
}

/// Builds one [`AccountRow`] inside an open transaction without loading the entire book's
/// `person`, `login`, or `quote` tables (loading FX quotes lazily only when the account has a
/// known balance in a non-reporting currency).
pub(crate) fn build_single_account_row_in_txn(
    tx: &Transaction<'_>,
    acc: &Row,
    observations: &ObservationCache,
    scales: &HashMap<String, u32>,
    as_of: Date,
) -> Result<AccountRow, BookError> {
    let settings = load_settings_in_txn(tx)?;
    let id = row_req_i64(acc, "account", "id")?;
    let currency = row_str(acc, "currency").unwrap_or("USD").to_string();
    let currency_scale = scales.get(&currency).copied().unwrap_or(2);
    let login_id = row_i64(acc, "login_id");
    let (login_username, login_url, has_login_password) = match login_id {
        Some(lid) => match tx.get_by_pk("login", &Value::from(lid)).map_err(map_kit_err)? {
            Some(ref l) => (
                Some(row_str_or_empty(l, "username")),
                row_opt_str(l, "url"),
                row_has_nonempty_str(l, "password"),
            ),
            None => (None, None, false),
        },
        None => (None, None, false),
    };

    let balance_minor = observations.latest_balance_as_of(id, as_of);
    let converted_balance_minor = match balance_minor {
        None => None,
        Some(native) if currency == settings.reporting_currency => Some(native),
        Some(native) => {
            let quotes =
                QuoteIndex::load_for_reporting(tx, &settings.reporting_currency, scales, as_of)?;
            convert_to_reporting_indexed(
                native,
                &currency,
                &settings.reporting_currency,
                scales,
                &quotes,
            )?
            .map(|(converted, _)| converted)
        }
    };

    let (owner_ids, owners, is_joint) =
        load_owner_summaries_for_parent(tx, "account_owner", "account_id", id)?;

    assemble_account_row(
        acc,
        id,
        currency,
        currency_scale,
        balance_minor,
        converted_balance_minor,
        &settings,
        login_id,
        login_username,
        login_url,
        has_login_password,
        owner_ids,
        owners,
        is_joint,
        as_of,
    )
}

/// An open, encrypted CaiShen household book handle.
///
/// Intentionally not `Clone`: embedded mode has one writer per open directory.
pub struct Book {
    pub(crate) db: Option<Database>,
    pub(crate) book_path: std::path::PathBuf,
    time_zone: String,
    pub(crate) today_override: Option<Date>,
    fail_after_observation_insert: bool,
    fail_before_undo_commit: bool,
    pub(crate) fail_after_loyalty_transfer_debit: bool,
    pub(crate) fail_last_import_insert: bool,
    pub(crate) attachment_blob_reads: AtomicUsize,
    pub(crate) attachments_dirty_wal: AtomicBool,
    pub(crate) attachments_dirty_wal_bytes: AtomicUsize,
    pub(crate) backup_gate: Arc<crate::backup::BackupGate>,
    pub(crate) obs_cache: RwLock<Option<Arc<ObservationCache>>>,
    pub(crate) obs_cache_epoch: AtomicU64,
    pub(crate) in_flight_balance_writes: AtomicUsize,
    pub(crate) obs_id_pool: std::sync::Mutex<(i64, i64)>,
    pub(crate) currency_scales_cache: RwLock<Option<Arc<HashMap<String, u32>>>>,
    pub(crate) in_flight_write_hook:
        std::sync::Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
    pub(crate) backup_copy_hook:
        std::sync::Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
}

struct InFlightBalanceWriteGuard<'a> {
    counter: &'a AtomicUsize,
}

impl Drop for InFlightBalanceWriteGuard<'_> {
    fn drop(&mut self) {
        self.counter.fetch_sub(1, Ordering::AcqRel);
    }
}

impl std::fmt::Debug for Book {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Book")
            .field("locked", &self.db.is_none())
            .field("time_zone", &self.time_zone)
            .finish()
    }
}

impl Book {
    /// Creates a new encrypted book at `path` after validating both passphrase entries and the
    /// user's acknowledgement that a lost passphrase cannot be recovered.
    pub fn create(
        path: &Path,
        schema: &KitSchema,
        passphrase: &str,
        confirmed: &str,
        acknowledged_loss: bool,
        time_zone: &str,
    ) -> Result<Self, BookError> {
        passphrase_accepted(passphrase, confirmed).map_err(BookError::Passphrase)?;
        if !acknowledged_loss {
            return Err(BookError::LossNotAcknowledged);
        }

        let time_zone = time_zone.trim();
        if time_zone.parse::<chrono_tz::Tz>().is_err() {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        let db =
            Database::create_encrypted(path, schema.clone(), passphrase).map_err(map_kit_err)?;
        Ok(Self {
            db: Some(db),
            book_path: path.to_path_buf(),
            time_zone: time_zone.to_string(),
            today_override: None,
            fail_after_observation_insert: false,
            fail_before_undo_commit: false,
            fail_after_loyalty_transfer_debit: false,
            fail_last_import_insert: false,
            attachment_blob_reads: AtomicUsize::new(0),
            attachments_dirty_wal: AtomicBool::new(false),
            attachments_dirty_wal_bytes: AtomicUsize::new(0),
            backup_gate: Arc::new(crate::backup::BackupGate::new()),
            obs_cache: RwLock::new(None),
            obs_cache_epoch: AtomicU64::new(0),
            in_flight_balance_writes: AtomicUsize::new(0),
            obs_id_pool: std::sync::Mutex::new((0, 0)),
            currency_scales_cache: RwLock::new(None),
            in_flight_write_hook: std::sync::Mutex::new(None),
            backup_copy_hook: std::sync::Mutex::new(None),
        })
    }

    /// Opens an existing encrypted book at `path`, failing closed on an empty or wrong passphrase.
    pub fn open(path: &Path, passphrase: &str) -> Result<Self, BookError> {
        if passphrase.is_empty() {
            return Err(BookError::WrongPassphrase);
        }

        let db = Database::open_encrypted(path, passphrase).map_err(map_open_err)?;
        let time_zone = load_time_zone(&db).unwrap_or_else(|| String::from("UTC"));
        Ok(Self {
            db: Some(db),
            book_path: path.to_path_buf(),
            time_zone,
            today_override: None,
            fail_after_observation_insert: false,
            fail_before_undo_commit: false,
            fail_after_loyalty_transfer_debit: false,
            fail_last_import_insert: false,
            attachment_blob_reads: AtomicUsize::new(0),
            attachments_dirty_wal: AtomicBool::new(false),
            attachments_dirty_wal_bytes: AtomicUsize::new(0),
            backup_gate: Arc::new(crate::backup::BackupGate::new()),
            obs_cache: RwLock::new(None),
            obs_cache_epoch: AtomicU64::new(0),
            in_flight_balance_writes: AtomicUsize::new(0),
            obs_id_pool: std::sync::Mutex::new((0, 0)),
            currency_scales_cache: RwLock::new(None),
            in_flight_write_hook: std::sync::Mutex::new(None),
            backup_copy_hook: std::sync::Mutex::new(None),
        })
    }

    pub(crate) fn invalidate_obs_cache(&self) {
        if let Ok(mut guard) = self.obs_cache.write() {
            self.obs_cache_epoch.fetch_add(1, Ordering::AcqRel);
            *guard = None;
        } else {
            self.obs_cache_epoch.fetch_add(1, Ordering::AcqRel);
        }
    }

    pub(crate) fn invalidate_currency_scales_cache(&self) {
        if let Ok(mut guard) = self.currency_scales_cache.write() {
            *guard = None;
        }
    }

    /// Returns cached currency scales without opening a Kit transaction when warm.
    pub(crate) fn cached_currency_scales(&self) -> Result<Arc<HashMap<String, u32>>, BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        if let Ok(guard) = self.currency_scales_cache.read() {
            if let Some(cached) = guard.as_ref() {
                return Ok(Arc::clone(cached));
            }
        }
        let tx = db.begin().map_err(map_kit_err)?;
        self.cached_currency_scales_in_txn(&tx)
    }

    /// Returns cached currency scales using an already-open Kit transaction on cold cache.
    pub(crate) fn cached_currency_scales_in_txn(
        &self,
        tx: &Transaction<'_>,
    ) -> Result<Arc<HashMap<String, u32>>, BookError> {
        if let Ok(guard) = self.currency_scales_cache.read() {
            if let Some(cached) = guard.as_ref() {
                return Ok(Arc::clone(cached));
            }
        }
        let built = Arc::new(load_currency_scales(tx)?);
        if let Ok(mut guard) = self.currency_scales_cache.write() {
            *guard = Some(Arc::clone(&built));
        }
        Ok(built)
    }

    /// Returns a snapshot-consistent [`ObservationCache`] inside a `&mut self` write transaction
    /// that has not mutated `balance_observation` (sound because `&mut self` excludes concurrent
    /// balance writers).
    pub(crate) fn cached_observations_in_exclusive_tx(
        &self,
        tx: &Transaction<'_>,
    ) -> Result<Arc<ObservationCache>, BookError> {
        let epoch = self.obs_cache_epoch.load(Ordering::Acquire);
        self.cached_observations_for_epoch(tx, epoch, 0)
    }

    fn next_obs_sequence_id(&self, db: &Database) -> Result<i64, BookError> {
        const OBS_SEQ_BATCH: i64 = 64;
        let mut pool = self
            .obs_id_pool
            .lock()
            .expect("obs_id_pool lock poisoned");
        if pool.0 < pool.1 {
            let id = pool.0;
            pool.0 += 1;
            return Ok(id);
        }
        let start = db
            .allocate_sequence("balance_observation_id", OBS_SEQ_BATCH)
            .map_err(map_kit_err)?;
        *pool = (start + 1, start + OBS_SEQ_BATCH);
        Ok(start)
    }

    fn cached_observations_for_epoch(
        &self,
        tx: &Transaction<'_>,
        epoch_before: u64,
        in_flight_before: usize,
    ) -> Result<Arc<ObservationCache>, BookError> {
        if in_flight_before > 0 || self.in_flight_balance_writes.load(Ordering::Acquire) > 0 {
            return Ok(Arc::new(ObservationCache::from_observations(
                load_observations(tx)?,
            )));
        }
        if let Ok(guard) = self.obs_cache.read() {
            if let Some(cached) = guard.as_ref() {
                if self.obs_cache_epoch.load(Ordering::Acquire) == epoch_before
                    && self.in_flight_balance_writes.load(Ordering::Acquire) == 0
                {
                    return Ok(Arc::clone(cached));
                }
            }
        }
        let built = Arc::new(ObservationCache::from_observations(load_observations(tx)?));
        if let Ok(mut guard) = self.obs_cache.write() {
            if guard.is_none()
                && self.in_flight_balance_writes.load(Ordering::Acquire) == 0
                && self.obs_cache_epoch.load(Ordering::Acquire) == epoch_before
            {
                *guard = Some(Arc::clone(&built));
            }
        }
        Ok(built)
    }

    /// Opens a read-only Kit transaction paired with a snapshot-consistent [`ObservationCache`].
    ///
    /// Captures `obs_cache_epoch` and `in_flight_balance_writes` before `db.begin()` so a cold
    /// reader racing with a concurrent `save_balance_shared` cannot install a pre-commit cache
    /// (preventing ABA cache poisoning).
    pub(crate) fn begin_read_with_obs_cache(
        &self,
    ) -> Result<(Transaction<'_>, Arc<ObservationCache>), BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let in_flight_before = self.in_flight_balance_writes.load(Ordering::Acquire);
        let epoch_before = self.obs_cache_epoch.load(Ordering::Acquire);
        let tx = db.begin().map_err(map_kit_err)?;
        let obs = self.cached_observations_for_epoch(&tx, epoch_before, in_flight_before)?;
        Ok((tx, obs))
    }

    pub(crate) fn begin_read_with_row_context(
        &self,
        as_of: Date,
    ) -> Result<(Transaction<'_>, AccountRowContext), BookError> {
        let (tx, obs) = self.begin_read_with_obs_cache()?;
        let scales = self.cached_currency_scales_in_txn(&tx)?;
        let ctx = load_row_context_with_obs(&tx, obs, scales, as_of)?;
        Ok((tx, ctx))
    }

    /// Number of `attachment_blob` payload reads performed on this open handle.
    pub fn attachment_blob_read_count(&self) -> usize {
        self.attachment_blob_reads
            .load(std::sync::atomic::Ordering::Relaxed)
    }

    /// Resets the `attachment_blob` read instrumentation counter to zero.
    pub fn reset_attachment_blob_read_count(&self) {
        self.attachment_blob_reads
            .store(0, std::sync::atomic::Ordering::Relaxed);
    }

    /// Number of application-level full reads of `balance_observation` on this thread.
    pub fn balance_observation_scan_count(&self) -> u64 {
        balance_observation_table_scan_count()
    }

    /// Resets the `balance_observation` scan instrumentation counter to zero.
    pub fn reset_balance_observation_scan_count(&self) {
        reset_balance_observation_table_scan_count();
    }

    /// Overrides the book's civil "today" for deterministic tests.
    pub fn set_today_override(&mut self, today: Option<Date>) {
        self.today_override = today;
    }

    /// Test-only failure hook: aborts `save_balance` after inserting the observation and before
    /// committing so callers can verify atomicity.
    pub fn set_fail_after_observation_insert(&mut self, fail: bool) {
        self.fail_after_observation_insert = fail;
    }

    /// Test-only failure hook: aborts `undo_last` before committing so callers can verify that
    /// the session undo stack is not popped on transactional failure.
    pub fn set_fail_before_undo_commit(&mut self, fail: bool) {
        self.fail_before_undo_commit = fail;
    }

    /// Test-only failure hook: aborts `transfer_loyalty_points` after writing the debit side and
    /// before committing so callers can verify transfer atomicity (`PLAN.md` Commit 10).
    pub fn set_fail_after_loyalty_transfer_debit(&mut self, fail: bool) {
        self.fail_after_loyalty_transfer_debit = fail;
    }

    /// Test-only failure hook: aborts `commit_import` right after the final insert inside the
    /// single import transaction so callers can verify rollback atomicity (`PLAN.md` Task 10).
    pub fn set_fail_last_import_insert(&mut self, fail: bool) {
        self.fail_last_import_insert = fail;
    }

    /// Returns the book's current civil date in its configured time zone (or test override).
    pub fn today(&self) -> Result<Date, BookError> {
        if let Some(today) = self.today_override {
            return Ok(today);
        }
        today_in_time_zone(&self.time_zone)
    }

    /// Applies any pending Kit schema migrations and idempotently seeds default rows (`USD`
    /// currency and `book_settings`).
    pub fn migrate(&mut self) -> Result<(), BookError> {
        let _write_guard = self.backup_gate.enter_write();
        let db = self.db.as_mut().ok_or(BookError::Locked)?;
        db.set_schema(book_schema());
        mongreldb_kit::migrate(db, &migrations()).map_err(map_kit_err)?;

        let mut tx = db.begin().map_err(map_kit_err)?;
        if tx
            .get_by_pk("currency", &Value::from("USD"))
            .map_err(map_kit_err)?
            .is_none()
        {
            let mut usd = Map::new();
            usd.insert("code".to_string(), Value::from("USD"));
            usd.insert("scale".to_string(), Value::from(2));
            tx.insert("currency", usd).map_err(map_kit_err)?;
        }

        let existing_settings = tx
            .get_by_pk("book_settings", &Value::from(1))
            .map_err(map_kit_err)?;
        if let Some(settings) = existing_settings {
            if let Some(tz) = row_str(&settings, "time_zone") {
                self.time_zone = tz.to_string();
            }
        } else {
            let mut settings = Map::new();
            settings.insert("id".to_string(), Value::from(1));
            settings.insert("reporting_currency".to_string(), Value::from("USD"));
            settings.insert("time_zone".to_string(), Value::from(self.time_zone.as_str()));
            settings.insert("fresh_days".to_string(), Value::from(14));
            settings.insert("aging_days".to_string(), Value::from(30));
            settings.insert("idle_minutes".to_string(), Value::from(5));
            settings.insert("include_entities".to_string(), Value::from(true));
            tx.insert("book_settings", settings).map_err(map_kit_err)?;
        }

        crate::accounts::seed_account_subtypes_in_txn(&mut tx)?;

        if tx
            .get_by_pk("budget_settings", &Value::from(1))
            .map_err(map_kit_err)?
            .is_none()
        {
            let mut bsettings = Map::new();
            bsettings.insert("id".to_string(), Value::from(1));
            bsettings.insert("version".to_string(), Value::from(1));
            tx.insert("budget_settings", bsettings)
                .map_err(map_kit_err)?;
        }

        if tx
            .get_by_pk("agenda_settings", &Value::from(1))
            .map_err(map_kit_err)?
            .is_none()
        {
            let defaults = crate::agenda::AgendaSettings::default();
            let mut asettings = Map::new();
            asettings.insert("id".to_string(), Value::from(1));
            asettings.insert(
                "document_expiry_days".to_string(),
                Value::from(defaults.document_expiry_days),
            );
            asettings.insert(
                "policy_renewal_days".to_string(),
                Value::from(defaults.policy_renewal_days),
            );
            asettings.insert(
                "warranty_days".to_string(),
                Value::from(defaults.warranty_days),
            );
            asettings.insert(
                "warranty_miles".to_string(),
                Value::from(defaults.warranty_miles),
            );
            asettings.insert(
                "promo_rate_days".to_string(),
                Value::from(defaults.promo_rate_days),
            );
            asettings.insert(
                "signup_bonus_days".to_string(),
                Value::from(defaults.signup_bonus_days),
            );
            asettings.insert(
                "annual_fee_days".to_string(),
                Value::from(defaults.annual_fee_days),
            );
            asettings.insert(
                "tax_installment_days".to_string(),
                Value::from(defaults.tax_installment_days),
            );
            asettings.insert(
                "rate_lock_days".to_string(),
                Value::from(defaults.rate_lock_days),
            );
            asettings.insert(
                "manual_premium_days".to_string(),
                Value::from(defaults.manual_premium_days),
            );
            asettings.insert(
                "notifications_enabled".to_string(),
                Value::from(defaults.notifications_enabled),
            );
            asettings.insert("version".to_string(), Value::from(1));
            tx.insert("agenda_settings", asettings)
                .map_err(map_kit_err)?;
        }

        tx.commit().map_err(map_kit_err)?;
        self.invalidate_obs_cache();
        self.invalidate_currency_scales_cache();
        Ok(())
    }

    /// Updates `book_settings.include_entities` (used by live views and computed snapshots).
    pub fn set_include_entities(&mut self, include: bool) -> Result<(), BookError> {
        self.run_txn_no_cache_invalidation(|tx| {
            let mut patch = Map::new();
            patch.insert("include_entities".to_string(), Value::from(include));
            tx.update("book_settings", &Value::from(1), patch)?;
            Ok(())
        })
    }

    /// Applies partial updates to `book_settings` (`reporting_currency`, `time_zone`, `fresh_days`,
    /// `aging_days`, `idle_minutes`, `include_entities`, `sidebar_layout`) with domain validation.
    ///
    /// `idle_minutes` accepts `0` to disable idle auto-lock ("never") or `1..=1440` minutes.
    pub fn update_book_settings(
        &mut self,
        req: UpdateBookSettings,
    ) -> Result<BookSettingsSummary, BookError> {
        let _write_guard = self.backup_gate.enter_write();
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let mut tx = db.begin().map_err(map_kit_err)?;
        let current = load_settings_in_txn(&tx)?;

        let reporting_currency = match req.reporting_currency {
            Some(code) => {
                let norm = code.trim().to_uppercase();
                if norm.is_empty() {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                if tx
                    .get_by_pk("currency", &Value::from(norm.as_str()))
                    .map_err(map_kit_err)?
                    .is_none()
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
                norm
            }
            None => current.reporting_currency,
        };
        let time_zone = match req.time_zone {
            Some(tz) => {
                let trimmed = tz.trim().to_string();
                if trimmed.is_empty() || trimmed.parse::<chrono_tz::Tz>().is_err() {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                trimmed
            }
            None => current.time_zone,
        };
        let fresh_days = req.fresh_days.unwrap_or(current.fresh_days);
        let aging_days = req.aging_days.unwrap_or(current.aging_days);
        let idle_minutes = req.idle_minutes.unwrap_or(current.idle_minutes);
        let include_entities = req.include_entities.unwrap_or(current.include_entities);

        // `idle_minutes == 0` disables idle auto-lock ("never"); otherwise 1..=1440 minutes.
        if fresh_days < 1 || aging_days <= fresh_days || !(0..=1440).contains(&idle_minutes) {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }

        let mut patch = Map::new();
        patch.insert(
            "reporting_currency".to_string(),
            Value::from(reporting_currency.as_str()),
        );
        patch.insert("time_zone".to_string(), Value::from(time_zone.as_str()));
        patch.insert("fresh_days".to_string(), Value::from(fresh_days));
        patch.insert("aging_days".to_string(), Value::from(aging_days));
        patch.insert("idle_minutes".to_string(), Value::from(idle_minutes));
        patch.insert("include_entities".to_string(), Value::from(include_entities));

        tx.update("book_settings", &Value::from(1), patch)
            .map_err(map_kit_err)?;
        if let Some(order) = req.person_order {
            save_person_order(&mut tx, &order)?;
        }
        let sidebar_layout = match req.sidebar_layout {
            Some(entries) => {
                save_sidebar_layout(&mut tx, &entries)?;
                entries
            }
            None => load_sidebar_layout(&tx)?,
        };
        let scales = self.cached_currency_scales_in_txn(&tx)?;
        let reporting_scale = scales.get(&reporting_currency).copied().unwrap_or(2);
        tx.commit().map_err(map_kit_err)?;

        self.time_zone = time_zone.clone();
        Ok(BookSettingsSummary {
            reporting_currency,
            reporting_scale,
            time_zone,
            fresh_days,
            aging_days,
            idle_minutes,
            include_entities,
            sidebar_layout,
        })
    }

    /// Returns the sorted version numbers of all applied Kit migrations.
    pub fn applied_migration_versions(&self) -> Result<Vec<i64>, BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let mut versions: Vec<i64> = db
            .applied_migrations()
            .map_err(map_kit_err)?
            .into_iter()
            .map(|m| m.version)
            .collect();
        versions.sort_unstable();
        Ok(versions)
    }

    /// Returns the product register names available in this book.
    ///
    /// Never returns `__kit_*` internal tables, `proof_note`, or `idempotency_key`.
    pub fn register_names(&self) -> Result<Vec<String>, BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let existing: HashSet<String> = db.table_names().into_iter().collect();
        Ok(REGISTER_NAMES
            .iter()
            .copied()
            .filter(|name| existing.contains(*name))
            .map(ToOwned::to_owned)
            .collect())
    }

    /// Runs an internal write closure that does not touch `balance_observation` or `currency`,
    /// avoiding unnecessary cache invalidation.
    fn run_txn_no_cache_invalidation<T, F>(&mut self, f: F) -> Result<T, BookError>
    where
        F: FnOnce(&mut Transaction<'_>) -> mongreldb_kit::Result<T>,
    {
        let _write_guard = self.backup_gate.enter_write();
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let mut tx = db.begin().map_err(map_kit_err)?;
        let output = f(&mut tx).map_err(map_kit_err)?;
        tx.commit().map_err(map_kit_err)?;
        Ok(output)
    }

    /// Runs a write closure inside one Kit transaction and commits atomically.
    pub fn run_txn<T, F>(&mut self, f: F) -> Result<T, BookError>
    where
        F: FnOnce(&mut Transaction<'_>) -> mongreldb_kit::Result<T>,
    {
        let _write_guard = self.backup_gate.enter_write();
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let mut tx = db.begin().map_err(map_kit_err)?;
        let output = f(&mut tx).map_err(map_kit_err)?;
        tx.commit().map_err(map_kit_err)?;
        self.invalidate_obs_cache();
        self.invalidate_currency_scales_cache();
        Ok(output)
    }

    /// Runs a read-only closure inside a Kit transaction snapshot.
    pub fn read_txn<T, F>(&self, f: F) -> Result<T, BookError>
    where
        F: FnOnce(&Transaction<'_>) -> mongreldb_kit::Result<T>,
    {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let tx = db.begin().map_err(map_kit_err)?;
        f(&tx).map_err(map_kit_err)
    }

    /// Saves a balance observation or confirms unchanged, updating today's snapshot in the same
    /// transaction when applicable.
    pub fn save_balance(&mut self, cmd: SaveBalance) -> Result<SaveOutcome, BookError> {
        self.save_balance_shared(cmd)
    }

    /// Concurrent `&self` variant of [`Book::save_balance`] coordinated through [`BackupGate`] for
    /// multi-threaded tests and `caishen host`.
    pub fn save_balance_shared(&self, cmd: SaveBalance) -> Result<SaveOutcome, BookError> {
        let (outcome, _) = self.save_balance_internal(cmd)?;
        Ok(outcome)
    }

    /// Concurrent `&self` variant of [`Book::save_balance`] that also returns the committed
    /// [`SessionEdit`] so server-side undo ledgers can track reversible edits without trusting
    /// client-supplied rollback payloads.
    pub fn save_balance_shared_with_edit(
        &self,
        cmd: SaveBalance,
    ) -> Result<(SaveOutcome, Option<SessionEdit>), BookError> {
        self.save_balance_internal(cmd)
    }

    /// Saves a balance edit and records reversible history in `session` when applied or confirmed.
    pub fn save_balance_in_session(
        &mut self,
        session: &Session,
        cmd: SaveBalance,
    ) -> Result<SaveOutcome, BookError> {
        let (outcome, session_edit) = self.save_balance_internal(cmd)?;
        if let Some(edit) = session_edit {
            session.note_edit(edit);
        }
        Ok(outcome)
    }

    fn save_balance_internal(
        &self,
        cmd: SaveBalance,
    ) -> Result<(SaveOutcome, Option<SessionEdit>), BookError> {
        let _write_guard = self.backup_gate.enter_write();
        let prev_in_flight = self.in_flight_balance_writes.fetch_add(1, Ordering::AcqRel);
        self.obs_cache_epoch.fetch_add(1, Ordering::AcqRel);
        let _in_flight_guard = InFlightBalanceWriteGuard {
            counter: &self.in_flight_balance_writes,
        };
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let today = self.today()?;
        let key_str = cmd.idempotency_key.to_string();

        const MAX_ATTEMPTS: usize = 8;
        let mut fired_hook = false;

        for attempt in 0..MAX_ATTEMPTS {
            let attempt_epoch = self.obs_cache_epoch.load(Ordering::Acquire);
            let mut tx = db.begin().map_err(map_kit_err)?;

            // Idempotency replay check before applying mutations.
            if let Some(existing) = tx
                .get_by_pk("idempotency_key", &Value::from(key_str.as_str()))
                .map_err(map_kit_err)?
            {
                return Ok((replay_from_row(&existing)?, None));
            }

            // Fast O(1) cache path is sound iff we were the sole active balance writer when
            // starting attempt 0 (so every prior commit has already updated or invalidated
            // `obs_cache` via the AcqRel edge on `in_flight_balance_writes`).
            let use_cache = prev_in_flight == 0 && attempt == 0;
            let cached_obs = if use_cache {
                let existing = self
                    .obs_cache
                    .read()
                    .ok()
                    .and_then(|g| g.as_ref().map(Arc::clone));
                if let Some(c) = existing {
                    Some(c)
                } else {
                    let built = Arc::new(ObservationCache::from_observations(
                        load_observations(&tx)?,
                    ));
                    if let Ok(mut g) = self.obs_cache.write() {
                        if g.is_none()
                            && self.in_flight_balance_writes.load(Ordering::Acquire) == 1
                            && self.obs_cache_epoch.load(Ordering::Acquire) == attempt_epoch
                        {
                            *g = Some(Arc::clone(&built));
                        }
                    }
                    Some(built)
                }
            } else {
                self.invalidate_obs_cache();
                None
            };

            let settings = load_settings_in_txn(&tx)?;
            let preallocated_obs_id = match cmd.edit {
                BalanceEdit::Set { .. } | BalanceEdit::Correct { .. } => {
                    Some(self.next_obs_sequence_id(db)?)
                }
                BalanceEdit::ConfirmUnchanged => None,
            };
            let applied = apply_balance_edit_in_txn_with_hints(
                &mut tx,
                &cmd,
                today,
                cached_obs.as_deref(),
                preallocated_obs_id,
            )?;
            if matches!(applied.outcome, SaveOutcome::Conflict { .. }) {
                drop(tx);
                return Ok((applied.outcome, None));
            }

            if self.fail_after_observation_insert {
                drop(tx);
                return Err(BookError::Other(
                    "injected failure after observation insert".to_string(),
                ));
            }

            let snap_res = if applied.should_replace_today_snapshot {
                let scales = self.cached_currency_scales_in_txn(&tx)?;
                let precomputed = cached_obs.as_deref().map(|cache| {
                    let mut map = cache.balances_as_of(today);
                    if let SaveOutcome::Applied(ref obs) = applied.outcome {
                        map.insert(obs.account_id, obs.amount);
                    }
                    map
                });
                replace_snapshot_in_txn_with_balances(
                    &mut tx,
                    Some(db),
                    today,
                    settings.include_entities,
                    false,
                    today,
                    applied.edit_as_of.unwrap_or(today),
                    precomputed.as_ref(),
                    Some(scales.as_ref()),
                )
                .map(|_| ())
            } else {
                Ok(())
            };

            let commit_res: Result<(), BookError> = match snap_res {
                Ok(()) => {
                    let result_json = serde_json::to_string(&applied.outcome)
                        .map_err(|e| BookError::Other(e.to_string()))?;
                    let mut idem_row = Map::new();
                    idem_row.insert("key".to_string(), Value::from(key_str.as_str()));
                    idem_row.insert("result_json".to_string(), Value::from(result_json));
                    match tx.insert("idempotency_key", idem_row) {
                        Ok(_) => {
                            if !fired_hook {
                                fired_hook = true;
                                let hook = self
                                    .in_flight_write_hook
                                    .lock()
                                    .expect("in_flight_write_hook lock poisoned")
                                    .clone();
                                if let Some(cb) = hook {
                                    cb();
                                }
                            }
                            tx.commit().map_err(map_kit_err)
                        }
                        Err(err) => Err(map_kit_err(err)),
                    }
                }
                Err(err) => {
                    drop(tx);
                    Err(err)
                }
            };

            match commit_res {
                Ok(()) => {
                    if use_cache && self.in_flight_balance_writes.load(Ordering::Acquire) == 1 {
                        drop(cached_obs);
                        if let Ok(mut guard) = self.obs_cache.write() {
                            self.obs_cache_epoch.fetch_add(1, Ordering::AcqRel);
                            if let SaveOutcome::Applied(ref obs) = applied.outcome {
                                if let Some(arc_cache) = guard.as_mut() {
                                    Arc::make_mut(arc_cache).record_committed(ObservationRecord {
                                        id: obs.id,
                                        account_id: obs.account_id,
                                        amount: obs.amount,
                                        as_of: obs.as_of,
                                        recorded_at: obs.recorded_at,
                                    });
                                }
                            }
                        } else {
                            self.obs_cache_epoch.fetch_add(1, Ordering::AcqRel);
                        }
                    } else {
                        self.invalidate_obs_cache();
                    }
                    return Ok((applied.outcome, applied.session_edit));
                }
                Err(BookError::Conflict | BookError::InvalidConstraint(ConstraintKind::Duplicate)) => {
                    self.invalidate_obs_cache();
                    // Check whether the idempotency key already committed, or whether the target
                    // account's version actually moved; if the account version is still
                    // `expected_version`, the conflict came from a concurrent save of a different
                    // account recomputing today's snapshot - retry to include both balances!
                    let check_tx = db.begin().map_err(map_kit_err)?;
                    if let Some(existing) = check_tx
                        .get_by_pk("idempotency_key", &Value::from(key_str.as_str()))
                        .map_err(map_kit_err)?
                    {
                        return Ok((replay_from_row(&existing)?, None));
                    }
                    if let Some(acc_row) = check_tx
                        .get_by_pk("account", &Value::from(cmd.account_id))
                        .map_err(map_kit_err)?
                    {
                        let current_version =
                            row_i64(&acc_row, "version").unwrap_or(cmd.expected_version);
                        if current_version != cmd.expected_version {
                            return Ok((SaveOutcome::Conflict { current_version }, None));
                        }
                    }
                    drop(check_tx);
                    if attempt + 1 < MAX_ATTEMPTS {
                        std::thread::sleep(std::time::Duration::from_millis(
                            (attempt as u64 + 1) * 5,
                        ));
                        continue;
                    }
                    return Err(BookError::Conflict);
                }
                Err(other) => return Err(other),
            }
        }
        Err(BookError::Conflict)
    }

    /// Undoes the most recent edit in `session` if the account's current version still matches the
    /// version written by this session. Otherwise refuses and returns the refreshed current row.
    ///
    /// Versions increment monotonically on undo (`current_version + 1`) to prevent ABA stale-save
    /// overwrites, and the undone entry is popped from `session` only after commit succeeds.
    pub fn undo_last(&mut self, session: &Session) -> Result<UndoOutcome, BookError> {
        let _write_guard = self.backup_gate.enter_write();
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let today = self.today()?;
        let Some(entry) = session.peek_last_entry() else {
            return Ok(UndoOutcome::Empty);
        };

        let account_id = entry.account_id();
        let expected_written_version = entry.written_version();
        let previous_version = entry.previous_version();

        let mut tx = db.begin().map_err(map_kit_err)?;
        let settings = load_settings_in_txn(&tx)?;
        let scales = self.cached_currency_scales_in_txn(&tx)?;
        let obs_before = self.cached_observations_in_exclusive_tx(&tx)?;
        let acc_row = tx
            .get_by_pk("account", &Value::from(account_id))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;

        let current_version = row_req_i64(&acc_row, "account", "version")?;

        if current_version != expected_written_version {
            let current_row =
                build_single_account_row_in_txn(&tx, &acc_row, &obs_before, &scales, today)?;
            drop(tx);
            // Pop superseded entry once version mismatch is confirmed.
            let _ = session.pop_last_entry();
            return Ok(UndoOutcome::VersionMismatch { current_row });
        }

        let next_version = next_version(current_version)?;

        let mut deleted_obs: Option<(i64, i64)> = None;
        let mut obs_after = obs_before;

        let updated_acc = match &entry {
            crate::SessionEntry::Account(edit) => {
                if let Some(obs_id) = edit.inserted_observation_id {
                    let obs_row = tx
                        .get_by_pk("balance_observation", &Value::from(obs_id))
                        .map_err(map_kit_err)?
                        .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
                    let obs_account_id = row_i64(&obs_row, "account_id");
                    if obs_account_id != Some(edit.account_id) {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                    tx.delete("balance_observation", &Value::from(obs_id))
                        .map_err(map_kit_err)?;
                    deleted_obs = Some((edit.account_id, obs_id));
                    Arc::make_mut(&mut obs_after).remove_observation(edit.account_id, obs_id);
                }

                let mut patch = Map::new();
                patch.insert("version".to_string(), Value::from(next_version));
                patch.insert(
                    "last_checked".to_string(),
                    edit.previous_last_checked
                        .map_or(Value::Null, |d| Value::from(d.to_string())),
                );
                if let Some(ref prev_notes) = edit.previous_notes {
                    patch.insert(
                        "notes".to_string(),
                        prev_notes.as_deref().map_or(Value::Null, Value::from),
                    );
                }
                if let Some(ref prev_secret_note) = edit.previous_secret_note {
                    patch.insert(
                        "secret_note".to_string(),
                        prev_secret_note.as_deref().map_or(Value::Null, Value::from),
                    );
                }
                let updated = tx
                    .update("account", &Value::from(edit.account_id), patch)
                    .map_err(map_kit_err)?;

                if edit.edit_as_of == Some(today) {
                    let precomputed = obs_after.balances_as_of(today);
                    replace_snapshot_in_txn_with_balances(
                        &mut tx,
                        Some(db),
                        today,
                        settings.include_entities,
                        false,
                        today,
                        today,
                        Some(&precomputed),
                        Some(scales.as_ref()),
                    )?;
                }
                updated
            }
            crate::SessionEntry::CustomColumn(cc_edit) => {
                crate::custom::restore_custom_column_value_in_txn(
                    &mut tx,
                    cc_edit.column_def_id,
                    cc_edit.account_id,
                    cc_edit.previous_value.as_deref(),
                )?;
                let mut patch = Map::new();
                patch.insert("version".to_string(), Value::from(next_version));
                tx.update("account", &Value::from(cc_edit.account_id), patch)
                    .map_err(map_kit_err)?
            }
        };

        if self.fail_before_undo_commit {
            drop(tx);
            return Err(BookError::Other(
                "injected failure before undo commit".to_string(),
            ));
        }

        let restored =
            build_single_account_row_in_txn(&tx, &updated_acc, &obs_after, &scales, today)?;
        tx.commit().map_err(map_kit_err)?;
        session.commit_pop_and_rechain(account_id, previous_version, next_version);
        if let Some((acc_id, obs_id)) = deleted_obs {
            drop(obs_after);
            if let Ok(mut guard) = self.obs_cache.write() {
                self.obs_cache_epoch.fetch_add(1, Ordering::AcqRel);
                if let Some(arc_cache) = guard.as_mut() {
                    Arc::make_mut(arc_cache).remove_observation(acc_id, obs_id);
                }
            } else {
                self.obs_cache_epoch.fetch_add(1, Ordering::AcqRel);
            }
        }
        Ok(UndoOutcome::Undone(restored))
    }

    /// Reads the stored snapshot on `as_of`, if any.
    pub fn snapshot_on(&self, as_of: Date) -> Result<Option<SnapshotDetail>, BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let tx = db.begin().map_err(map_kit_err)?;
        load_snapshot_in_txn(&tx, as_of)
    }

    /// Inserts an imported historical snapshot (frozen until explicitly revised).
    pub fn insert_imported_snapshot(
        &mut self,
        as_of: Date,
        include_entities: bool,
        components: &[(Bucket, i64)],
        recorded_total: i64,
    ) -> Result<SnapshotDetail, BookError> {
        let _write_guard = self.backup_gate.enter_write();
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let mut tx = db.begin().map_err(map_kit_err)?;
        let detail =
            save_imported_snapshot_in_txn(&mut tx, as_of, include_entities, components, recorded_total)?;
        tx.commit().map_err(map_kit_err)?;
        Ok(detail)
    }

    /// Explicitly recomputes and marks a snapshot on `as_of` as revised (`origin = computed`,
    /// `unallocated = 0`, buckets/gaps/quotes computed from accounts).
    pub fn revise_snapshot(&mut self, as_of: Date) -> Result<SnapshotDetail, BookError> {
        let _write_guard = self.backup_gate.enter_write();
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let today = self.today()?;
        let mut tx = db.begin().map_err(map_kit_err)?;
        let settings = load_settings_in_txn(&tx)?;
        let scales = self.cached_currency_scales_in_txn(&tx)?;
        let obs = self.cached_observations_in_exclusive_tx(&tx)?;
        let precomputed = obs.balances_as_of(as_of);
        let detail = replace_snapshot_in_txn_with_balances(
            &mut tx,
            Some(db),
            as_of,
            settings.include_entities,
            true,
            today,
            as_of,
            Some(&precomputed),
            Some(scales.as_ref()),
        )?
        .ok_or_else(|| BookError::Other("explicit revise unexpectedly kept frozen".to_string()))?;
        tx.commit().map_err(map_kit_err)?;
        Ok(detail)
    }

    /// Computes register footer totals for `filter`.
    pub fn footer(&self, filter: RegisterFilter) -> Result<Footer, BookError> {
        filter.validate("account")?;
        let today = self.today()?;
        let as_of = filter.as_of.unwrap_or(today);
        let (tx, ctx) = self.begin_read_with_row_context(as_of)?;
        let (_, footer) =
            collect_accounts_and_footer_in_txn(&tx, &ctx, &filter, as_of, false, true, |_| {})?;
        Ok(footer)
    }

    /// Computes register footer totals and today's stored snapshot in a single Kit read
    /// transaction.
    pub fn footer_and_snapshot(
        &self,
        filter: RegisterFilter,
    ) -> Result<(Footer, Option<SnapshotDetail>), BookError> {
        filter.validate("account")?;
        let today = self.today()?;
        let as_of = filter.as_of.unwrap_or(today);
        let (tx, ctx) = self.begin_read_with_row_context(as_of)?;
        let (_, footer) =
            collect_accounts_and_footer_in_txn(&tx, &ctx, &filter, as_of, false, true, |_| {})?;
        let snapshot = load_snapshot_in_txn(&tx, today)?;
        Ok((footer, snapshot))
    }

    /// Reads one [`AccountRow`] (as of `today`), register [`Footer`] for `filter`, and today's
    /// stored [`SnapshotDetail`] in a single Kit read transaction.
    pub fn account_row_footer_and_snapshot(
        &self,
        account_id: i64,
        filter: RegisterFilter,
    ) -> Result<(AccountRow, Footer, Option<SnapshotDetail>), BookError> {
        filter.validate("account")?;
        let today = self.today()?;
        let as_of = filter.as_of.unwrap_or(today);
        let (tx, ctx) = self.begin_read_with_row_context(as_of)?;
        let acc = tx
            .get_by_pk("account", &Value::from(account_id))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;
        let row = if as_of == today {
            build_account_row(&acc, &ctx, today)?
        } else {
            let today_quotes = QuoteIndex::load_for_reporting(
                &tx,
                &ctx.settings.reporting_currency,
                &ctx.scales,
                today,
            )?;
            build_account_row_with_quotes(&acc, &ctx, &today_quotes, today)?
        };
        let (_, footer) =
            collect_accounts_and_footer_in_txn(&tx, &ctx, &filter, as_of, false, true, |_| {})?;
        let snapshot = load_snapshot_in_txn(&tx, today)?;
        Ok((row, footer, snapshot))
    }

    /// Lists account rows, register footer totals, and today's stored snapshot in ONE Kit read
    /// transaction with a single scan of `account`.
    pub fn accounts_view_snapshot(
        &self,
        filter: RegisterFilter,
    ) -> Result<(Vec<AccountRow>, Footer, Option<SnapshotDetail>), BookError> {
        filter.validate("account")?;
        let today = self.today()?;
        let as_of = filter.as_of.unwrap_or(today);
        let (tx, ctx) = self.begin_read_with_row_context(as_of)?;
        let (rows, footer) =
            collect_accounts_and_footer_in_txn(&tx, &ctx, &filter, as_of, true, true, |_| {})?;
        let snapshot = load_snapshot_in_txn(&tx, today)?;
        Ok((rows, footer, snapshot))
    }

    /// Computes needs-review rows, default household footer, today's stored snapshot, and `today`
    /// in ONE Kit read transaction with a single scan of `account`.
    pub fn needs_review_view_snapshot(
        &self,
    ) -> Result<(Vec<AccountRow>, Footer, Option<SnapshotDetail>, Date), BookError> {
        let today = self.today()?;
        let (tx, ctx) = self.begin_read_with_row_context(today)?;
        let received_inflows = crate::quotes::load_received_inflow_ids(&tx, today)?;
        let include_entities = ctx.settings.include_entities;
        let accounts = tx.all_rows("account").map_err(map_kit_err)?;

        let mut rows = Vec::new();
        let mut acc_footer = FooterAccumulator::new(None);

        for acc in accounts {
            if parse_row_date(&acc, "opened_on")?.is_some_and(|d| d > today) {
                continue;
            }
            let is_closed = parse_row_date(&acc, "closed_on")?.is_some_and(|c| c <= today);
            let kind = row_str(&acc, "kind").unwrap_or_default();
            if is_closed && !is_debt_kind(kind) {
                continue;
            }

            let row = build_account_row(&acc, &ctx, today)?;

            let counts_for_footer = !(row.business && !include_entities)
                && !(row.kind == "expected_inflow" && received_inflows.contains(&row.id));
            if counts_for_footer {
                acc_footer.accumulate(&row, &ctx, is_closed, !is_closed)?;
            }

            let days_since = row.last_checked.map(|d| today.days_since(d));
            if !is_closed
                && needs_review_for_account(row.staleness, days_since, ctx.settings.aging_days)
            {
                rows.push(row);
            }
        }
        rows.sort_by(|a, b| (&a.name, a.id).cmp(&(&b.name, b.id)));
        let snapshot = load_snapshot_in_txn(&tx, today)?;
        Ok((rows, acc_footer.finish(), snapshot, today))
    }

    /// Returns open accounts needing balance review as of `today` (`Staleness::Stale`, or
    /// `Staleness::Unknown` when never checked or checked more than `aging_days` ago).
    pub fn needs_review(&self, today: Date) -> Result<Vec<AccountRow>, BookError> {
        let (tx, obs) = self.begin_read_with_obs_cache()?;
        let settings = load_settings_in_txn(&tx)?;

        let mut matching_raw = Vec::new();
        for acc in tx.all_rows("account").map_err(map_kit_err)? {
            if !account_is_open_on(&acc, today)? {
                continue;
            }
            let id = row_req_i64(&acc, "account", "id")?;
            let balance_known = obs.latest_balance_as_of(id, today).is_some();
            let last_checked = parse_row_date(&acc, "last_checked")?;
            let days_since = last_checked.map(|d| today.days_since(d));
            let row_staleness = staleness(
                balance_known,
                days_since,
                settings.fresh_days,
                settings.aging_days,
            );
            if needs_review_for_account(row_staleness, days_since, settings.aging_days) {
                matching_raw.push(acc);
            }
        }
        if matching_raw.is_empty() {
            return Ok(Vec::new());
        }

        let scales = self.cached_currency_scales_in_txn(&tx)?;
        let mut rows = Vec::with_capacity(matching_raw.len());
        if matching_raw.len() <= 2 {
            for acc in &matching_raw {
                rows.push(build_single_account_row_in_txn(&tx, acc, &obs, &scales, today)?);
            }
        } else {
            let ctx = load_row_context_with_obs(&tx, obs, scales, today)?;
            for acc in &matching_raw {
                rows.push(build_account_row(acc, &ctx, today)?);
            }
        }
        rows.sort_by(|a, b| (&a.name, a.id).cmp(&(&b.name, b.id)));
        Ok(rows)
    }

    /// Computes all 17 left-sidebar navigation counts in ONE lightweight Kit read transaction,
    /// matching each screen's default view counts without materializing full screen payloads.
    pub fn nav_counts(&self) -> Result<NavCounts, BookError> {
        let today = self.today()?;
        let (tx, obs) = self.begin_read_with_obs_cache()?;
        let settings = load_settings_in_txn(&tx)?;
        let include_entities = settings.include_entities;

        let mut counts = NavCounts::default();

        for acc in tx.all_rows("account").map_err(map_kit_err)? {
            if !account_is_open_on(&acc, today)? {
                continue;
            }
            let id = row_req_i64(&acc, "account", "id")?;
            let balance_known = obs.latest_balance_as_of(id, today).is_some();
            let last_checked = parse_row_date(&acc, "last_checked")?;
            let days_since = last_checked.map(|d| today.days_since(d));
            let row_staleness = staleness(
                balance_known,
                days_since,
                settings.fresh_days,
                settings.aging_days,
            );
            if needs_review_for_account(row_staleness, days_since, settings.aging_days) {
                counts.review_count += 1;
            }

            if row_bool(&acc, "business") && !include_entities {
                continue;
            }
            counts.register_count += 1;
            let kind = row_str(&acc, "kind").unwrap_or_default();
            if CARD_KINDS.contains(&kind) {
                counts.credit_cards_count += 1;
            }
            if CASH_KINDS.contains(&kind) {
                counts.bank_accounts_count += 1;
            }
            if INVESTMENT_KINDS.contains(&kind) {
                counts.investments_count += 1;
            }
            if kind == "retirement" {
                counts.retirement_count += 1;
            }
            if kind == "education" {
                counts.education_count += 1;
            }
            if kind == "loan" {
                counts.assets_property_count += 1;
            }
        }

        counts.education_count += tx
            .all_rows("education_course")
            .map_err(map_kit_err)?
            .len();
        counts.benefits_count = tx
            .all_rows("benefits_record")
            .map_err(map_kit_err)?
            .len();

        for prop in tx.all_rows("property").map_err(map_kit_err)? {
            if parse_row_date(&prop, "acquired_on")?.is_some_and(|a| a > today) {
                continue;
            }
            if parse_row_date(&prop, "closed_on")?.is_some_and(|c| c <= today) {
                continue;
            }
            if row_bool(&prop, "business") && !include_entities {
                continue;
            }
            counts.assets_property_count += 1;
        }

        for veh in tx.all_rows("vehicle").map_err(map_kit_err)? {
            if row_bool(&veh, "business") && !include_entities {
                continue;
            }
            counts.assets_property_count += 1;
        }

        for pol in tx.all_rows("policy").map_err(map_kit_err)? {
            if row_bool(&pol, "business") && !include_entities {
                continue;
            }
            counts.insurance_count += 1;
        }

        let budget_lines = tx.all_rows("budget_line").map_err(map_kit_err)?;
        let mut linked_service_ids: HashSet<i64> = HashSet::new();
        for line in &budget_lines {
            if let Some(svc_id) = row_i64(line, "linked_service_id") {
                linked_service_ids.insert(svc_id);
            }
        }
        let unlinked_services_count = tx
            .all_rows("service")
            .map_err(map_kit_err)?
            .into_iter()
            .filter(|svc| row_i64(svc, "id").is_none_or(|id| !linked_service_ids.contains(&id)))
            .count();
        counts.budget_count = budget_lines.len() + unlinked_services_count;

        let current_year = i64::from(today.year());
        for entry in tx.all_rows("contribution_entry").map_err(map_kit_err)? {
            let (Some(_), Some(_), Some(_), Some(ty), Some(_), Some(source_str)) = (
                row_i64(&entry, "id"),
                row_i64(&entry, "account_id"),
                parse_row_date(&entry, "contributed_on")?,
                row_i64(&entry, "tax_year"),
                row_i64(&entry, "amount"),
                row_str(&entry, "source"),
            ) else {
                continue;
            };
            if ty == current_year
                && crate::contributions::contribution_source_from_str(source_str).is_some()
            {
                counts.contributions_count += 1;
            }
        }

        counts.tax_count = tx.all_rows("tax_year").map_err(map_kit_err)?.len();
        counts.loyalty_count = tx.all_rows("loyalty_program").map_err(map_kit_err)?.len();

        let doc_count = tx
            .all_rows("identity_document")
            .map_err(map_kit_err)?
            .len();
        let mut latest_score_keys: HashSet<(i64, String)> = HashSet::new();
        for score in tx.all_rows("credit_score").map_err(map_kit_err)? {
            let row_pid = row_i64(&score, "person_id").unwrap_or(0);
            let bureau_key = row_str(&score, "bureau")
                .unwrap_or_default()
                .trim()
                .to_lowercase();
            latest_score_keys.insert((row_pid, bureau_key));
        }
        counts.identity_count = doc_count + latest_score_keys.len();

        counts.net_worth_count = tx.all_rows("snapshot").map_err(map_kit_err)?.len();
        counts.agenda_count = crate::agenda::agenda_view_in_txn(&tx, today)?.items.len();

        Ok(counts)
    }

    /// Returns book-level settings from `book_settings` plus the reporting currency scale.
    pub fn settings(&self) -> Result<BookSettingsSummary, BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let tx = db.begin().map_err(map_kit_err)?;
        let settings = load_settings_in_txn(&tx)?;
        let scales = self.cached_currency_scales_in_txn(&tx)?;
        let reporting_scale = scales
            .get(&settings.reporting_currency)
            .copied()
            .unwrap_or(2);
        Ok(BookSettingsSummary {
            reporting_currency: settings.reporting_currency,
            reporting_scale,
            time_zone: settings.time_zone,
            fresh_days: settings.fresh_days,
            aging_days: settings.aging_days,
            idle_minutes: settings.idle_minutes,
            include_entities: settings.include_entities,
            sidebar_layout: load_sidebar_layout(&tx)?,
        })
    }

    /// Returns the decimal scale for `currency_code` from the cached `currency` map.
    pub fn currency_scale(&self, currency_code: &str) -> Result<u32, BookError> {
        let scales = self.cached_currency_scales()?;
        scales
            .get(&currency_code.trim().to_ascii_uppercase())
            .copied()
            .ok_or_else(|| BookError::Other(format!("unknown currency: {currency_code}")))
    }

    /// Lists non-secret person rows in the saved order, with unranked people sorted by name and id.
    pub fn list_people(&self) -> Result<Vec<PersonRecord>, BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let tx = db.begin().map_err(map_kit_err)?;
        let mut people: Vec<PersonRecord> = tx
            .all_rows("person")
            .map_err(map_kit_err)?
            .into_iter()
            .map(|row| PersonRecord {
                id: row_i64(&row, "id").unwrap_or(0),
                legal_name: row_str_or_empty(&row, "legal_name"),
                preferred_name: row_str_or_empty(&row, "preferred_name"),
                kind: row_str(&row, "kind").unwrap_or("adult").to_string(),
                color: row_opt_str(&row, "color"),
                relationship: row_opt_str(&row, "relationship"),
                archived: row_bool(&row, "archived"),
            })
            .collect();
        let order = tx
            .get_by_pk("person_order", &Value::from(1))
            .map_err(map_kit_err)?;
        let ids: Vec<i64> = match order.as_ref().and_then(|row| row_str(row, "entries")) {
            Some(entries) => {
                serde_json::from_str(entries).map_err(|err| BookError::Other(err.to_string()))?
            }
            None => Vec::new(),
        };
        let ranks: HashMap<_, _> = ids
            .into_iter()
            .enumerate()
            .map(|(rank, id)| (id, rank))
            .collect();
        people.sort_by_cached_key(|p| {
            (
                ranks.get(&p.id).copied().unwrap_or(usize::MAX),
                p.preferred_name.to_lowercase(),
                p.id,
            )
        });
        Ok(people)
    }

    /// Inserts a new person row and returns its non-secret summary.
    pub fn create_person(&mut self, req: NewPerson) -> Result<PersonRecord, BookError> {
        let _write_guard = self.backup_gate.enter_write();
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        if req.legal_name.trim().is_empty() || req.preferred_name.trim().is_empty() {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        let mut tx = db.begin().map_err(map_kit_err)?;
        let mut row = Map::new();
        row.insert(
            "legal_name".to_string(),
            Value::from(req.legal_name.trim().to_string()),
        );
        row.insert(
            "preferred_name".to_string(),
            Value::from(req.preferred_name.trim().to_string()),
        );
        row.insert("kind".to_string(), Value::from(req.kind.clone()));
        row.insert(
            "color".to_string(),
            req.color
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map_or(Value::Null, Value::from),
        );
        row.insert(
            "relationship".to_string(),
            req.relationship
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map_or(Value::Null, Value::from),
        );
        row.insert("archived".to_string(), Value::from(false));

        let inserted = tx.insert("person", row).map_err(map_kit_err)?;
        let id = row_req_i64(&inserted, "person", "id")?;
        if req.kind != "entity" {
            let today = self.today()?;
            let _ = crate::contributions::seed_starter_limits_for_person_in_txn(
                &mut tx,
                id,
                today.year(),
            )?;
        }
        tx.commit().map_err(map_kit_err)?;

        Ok(PersonRecord {
            id,
            legal_name: req.legal_name.trim().to_string(),
            preferred_name: req.preferred_name.trim().to_string(),
            kind: req.kind,
            color: req
                .color
                .map(|c| c.trim().to_string())
                .filter(|s| !s.is_empty()),
            relationship: req
                .relationship
                .map(|r| r.trim().to_string())
                .filter(|s| !s.is_empty()),
            archived: false,
        })
    }

    /// Reads one redacted [`PersonDetail`] by id. NEVER returns plaintext `dob` or `tax_id`.
    pub fn get_person(&self, id: i64) -> Result<PersonDetail, BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let tx = db.begin().map_err(map_kit_err)?;
        let row = tx
            .get_by_pk("person", &Value::from(id))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other(format!("person {id} not found")))?;
        Ok(build_person_detail(&row))
    }

    /// Partially updates any mutable column of a `person` row and returns a redacted
    /// [`PersonDetail`]. Plaintext secrets (`dob`, `tax_id`) are accepted on write and never
    /// returned in the response.
    pub fn update_person(&mut self, id: i64, req: UpdatePerson) -> Result<PersonDetail, BookError> {
        let _write_guard = self.backup_gate.enter_write();
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let mut tx = db.begin().map_err(map_kit_err)?;
        if tx
            .get_by_pk("person", &Value::from(id))
            .map_err(map_kit_err)?
            .is_none()
        {
            return Err(BookError::Other(format!("person {id} not found")));
        }

        let mut patch = Map::new();
        if let Some(legal_name) = req.legal_name {
            let trimmed = legal_name.trim().to_string();
            if trimmed.is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            patch.insert("legal_name".to_string(), Value::from(trimmed));
        }
        if let Some(preferred_name) = req.preferred_name {
            let trimmed = preferred_name.trim().to_string();
            if trimmed.is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            patch.insert("preferred_name".to_string(), Value::from(trimmed));
        }
        if let Some(kind) = req.kind {
            if !PERSON_KINDS.contains(&kind.as_str()) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            patch.insert("kind".to_string(), Value::from(kind));
        }
        apply_opt_str_patch(&mut patch, "color", req.color);
        apply_opt_str_patch(&mut patch, "relationship", req.relationship);
        match req.dob {
            Patch::Keep => {}
            Patch::Clear => {
                patch.insert("dob".to_string(), Value::Null);
            }
            Patch::Set(d) => {
                patch.insert("dob".to_string(), Value::from(d.to_string()));
            }
        }
        apply_opt_str_patch(&mut patch, "phone", req.phone);
        apply_opt_str_patch(&mut patch, "email", req.email);
        apply_opt_str_patch(&mut patch, "address", req.address);
        apply_opt_str_patch(&mut patch, "tax_id", req.tax_id);
        match req.tax_id_kind {
            Patch::Keep => {}
            Patch::Clear => {
                patch.insert("tax_id_kind".to_string(), Value::Null);
            }
            Patch::Set(kind) => match clean_opt(Some(kind)) {
                None => {
                    patch.insert("tax_id_kind".to_string(), Value::Null);
                }
                Some(cleaned) => {
                    if !TAX_ID_KINDS.contains(&cleaned.as_str()) {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                    patch.insert("tax_id_kind".to_string(), Value::from(cleaned));
                }
            },
        }
        if let Some(archived) = req.archived {
            patch.insert("archived".to_string(), Value::from(archived));
        }

        let updated = if patch.is_empty() {
            tx.get_by_pk("person", &Value::from(id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("person {id} not found")))?
        } else {
            tx.update("person", &Value::from(id), patch)
                .map_err(map_kit_err)?
        };
        let detail = build_person_detail(&updated);
        tx.commit().map_err(map_kit_err)?;
        Ok(detail)
    }

    /// Marks a person row as archived (`archived = true`).
    pub fn archive_person(&mut self, id: i64) -> Result<PersonDetail, BookError> {
        self.update_person(
            id,
            UpdatePerson {
                archived: Some(true),
                ..Default::default()
            },
        )
    }

    /// Restores an archived person row (`archived = false`).
    pub fn unarchive_person(&mut self, id: i64) -> Result<PersonDetail, BookError> {
        self.update_person(
            id,
            UpdatePerson {
                archived: Some(false),
                ..Default::default()
            },
        )
    }

    /// Deletes a person row if not referenced by any account, policy, property, vehicle,
    /// employment, income line, benefits record, login, loyalty program, tax year, pinned link,
    /// identity document, credit score, or user-defined contribution limit.
    ///
    /// Enforces [`BookError::PersonInUse`] whenever any domain record references the person.
    pub fn delete_person(&mut self, id: i64) -> Result<(), BookError> {
        let _write_guard = self.backup_gate.enter_write();
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let mut tx = db.begin().map_err(map_kit_err)?;
        if tx
            .get_by_pk("person", &Value::from(id))
            .map_err(map_kit_err)?
            .is_none()
        {
            return Err(BookError::Other(format!("person {id} not found")));
        }

        for (table, col) in [
            ("account_beneficiary", "person_id"),
            ("account_owner", "person_id"),
            ("benefits_record", "person_id"),
            ("card_authorized_user", "person_id"),
            ("credit_score", "person_id"),
            ("education_course", "person_id"),
            ("education_funding", "person_id"),
            ("education_profile", "person_id"),
            ("employment", "person_id"),
            ("identity_document", "person_id"),
            ("income_line", "person_id"),
            ("login", "person_id"),
            ("loyalty_program_owner", "person_id"),
            ("pinned_link", "person_id"),
            ("policy_beneficiary", "person_id"),
            ("policy_owner", "person_id"),
            ("property_owner", "person_id"),
            ("retirement_education_detail", "custodian_person_id"),
            ("tax_year", "person_id"),
            ("vehicle", "owner_person_id"),
        ] {
            if tx
                .all_rows(table)
                .map_err(map_kit_err)?
                .iter()
                .any(|r| row_i64(r, col) == Some(id))
            {
                return Err(BookError::PersonInUse);
            }
        }

        // `create_person` auto-seeds starter `contribution_limit` rows for non-entity people.
        // If any user-edited/non-seeded limit exists, treat the person as in use; otherwise remove
        // only auto-seeded starter limits so an unused newly created person can be deleted cleanly.
        let mut seeded_limit_ids = Vec::new();
        for row in tx.all_rows("contribution_limit").map_err(map_kit_err)? {
            if row_i64(&row, "person_id") != Some(id) {
                continue;
            }
            if !row_bool(&row, "seeded") {
                return Err(BookError::PersonInUse);
            }
            if let Some(lid) = row_i64(&row, "id") {
                seeded_limit_ids.push(lid);
            }
        }
        for lid in seeded_limit_ids {
            tx.delete("contribution_limit", &Value::from(lid))
                .map_err(map_kit_err)?;
        }

        crate::custom::delete_record_sidecars_in_txn(&mut tx, "person", id)?;
        tx.delete("person", &Value::from(id)).map_err(map_kit_err)?;
        tx.commit().map_err(map_kit_err)
    }

    /// Reads a single account row by id as of `as_of`.
    pub fn get_account_row(&self, account_id: i64, as_of: Date) -> Result<AccountRow, BookError> {
        let (tx, obs) = self.begin_read_with_obs_cache()?;
        let scales = self.cached_currency_scales_in_txn(&tx)?;
        let acc = tx
            .get_by_pk("account", &Value::from(account_id))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;
        build_single_account_row_in_txn(&tx, &acc, &obs, &scales, as_of)
    }

    /// Lists non-secret account rows matching `filter`, sorted by `filter.sort_by` with name
    /// tie-break (`SPEC.md` section 6). Secret columns are rejected.
    pub fn list_accounts(&self, filter: RegisterFilter) -> Result<Vec<AccountRow>, BookError> {
        filter.validate("account")?;
        let today = self.today()?;
        let as_of = filter.as_of.unwrap_or(today);
        let (tx, ctx) = self.begin_read_with_row_context(as_of)?;
        let (rows, _) =
            collect_accounts_and_footer_in_txn(&tx, &ctx, &filter, as_of, true, false, |_| {})?;
        Ok(rows)
    }

    /// Creates a new account/card row with owners and optional login credentials/URL.
    pub fn create_account(&mut self, req: NewAccount) -> Result<AccountRow, BookError> {
        let _write_guard = self.backup_gate.enter_write();
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let trimmed_name = req.name.trim().to_string();
        if trimmed_name.is_empty() {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        let today = self.today()?;
        let mut tx = db.begin().map_err(map_kit_err)?;

        // Collect unique owner list with primary at position 0.
        let mut owner_ids = vec![req.primary_owner_id];
        for id in req.additional_owner_ids {
            if !owner_ids.contains(&id) {
                owner_ids.push(id);
            }
        }

        // Verify all owners exist, check whether any owner is an entity, and capture owner display
        // metadata from the PK fetch so we can construct the returned `AccountRow` in O(1) without
        // scanning the whole book.
        let mut any_entity_owner = false;
        let mut owners = Vec::with_capacity(owner_ids.len());
        for (pos, &pid) in owner_ids.iter().enumerate() {
            let person = tx
                .get_by_pk("person", &Value::from(pid))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
            if row_str(&person, "kind") == Some("entity") {
                any_entity_owner = true;
            }
            owners.push(OwnerSummary {
                person_id: pid,
                preferred_name: row_str_or_empty(&person, "preferred_name"),
                color: row_opt_str(&person, "color"),
                position: pos as i64,
                share_weight: 1,
            });
        }

        let business = req.business.unwrap_or(any_entity_owner);
        let bucket = if is_debt_kind(&req.kind) {
            Bucket::Liability
        } else {
            req.bucket
                .unwrap_or_else(|| default_bucket_for_kind(&req.kind))
        };

        // Optional login creation when URL or username is supplied.
        let login_url = req
            .login_url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        let login_username_opt = req
            .login_username
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);

        let (institution_id, login_id, created_login_username) =
            if login_url.is_some() || login_username_opt.is_some() {
                let mut inst_row = Map::new();
                inst_row.insert("name".to_string(), Value::from(trimmed_name.as_str()));
                let inst = tx.insert("institution", inst_row).map_err(map_kit_err)?;
                let inst_id = row_req_i64(&inst, "institution", "id")?;

                let stored_username = login_username_opt.unwrap_or_default();
                let mut login_row = Map::new();
                login_row.insert("institution_id".to_string(), Value::from(inst_id));
                login_row.insert("person_id".to_string(), Value::from(req.primary_owner_id));
                login_row.insert("username".to_string(), Value::from(stored_username.as_str()));
                login_row.insert("password".to_string(), Value::Null);
                login_row.insert(
                    "url".to_string(),
                    login_url.as_deref().map_or(Value::Null, Value::from),
                );
                login_row.insert("last4".to_string(), Value::Null);
                let login = tx.insert("login", login_row).map_err(map_kit_err)?;
                let lid = row_req_i64(&login, "login", "id")?;
                (Some(inst_id), Some(lid), Some(stored_username))
            } else {
                (None, None, None)
            };

        let subtype = req
            .subtype
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        let notes = req.notes.filter(|s| !s.is_empty());
        let has_secret_note = req.secret_note.as_deref().is_some_and(|s| !s.is_empty());
        let last4 = req
            .last4
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);

        let mut acc_row = Map::new();
        acc_row.insert("name".to_string(), Value::from(trimmed_name.as_str()));
        acc_row.insert("kind".to_string(), Value::from(req.kind.as_str()));
        acc_row.insert(
            "subtype".to_string(),
            subtype.as_deref().map_or(Value::Null, Value::from),
        );
        acc_row.insert(
            "institution_id".to_string(),
            institution_id.map_or(Value::Null, Value::from),
        );
        acc_row.insert(
            "login_id".to_string(),
            login_id.map_or(Value::Null, Value::from),
        );
        let currency = req.currency.trim().to_ascii_uppercase();
        acc_row.insert("currency".to_string(), Value::from(currency.as_str()));
        acc_row.insert("opened_on".to_string(), Value::from(today.to_string()));
        acc_row.insert("closed_on".to_string(), Value::Null);
        acc_row.insert("last_checked".to_string(), Value::Null);
        acc_row.insert("counts_toward_net_worth".to_string(), Value::from(true));
        acc_row.insert("bucket".to_string(), Value::from(bucket.as_str()));
        acc_row.insert("business".to_string(), Value::from(business));
        acc_row.insert(
            "notes".to_string(),
            notes.as_deref().map_or(Value::Null, Value::from),
        );
        acc_row.insert(
            "secret_note".to_string(),
            req.secret_note
                .as_deref()
                .filter(|s| !s.is_empty())
                .map_or(Value::Null, Value::from),
        );
        acc_row.insert("version".to_string(), Value::from(1));
        acc_row.insert(
            "last4".to_string(),
            last4.as_deref().map_or(Value::Null, Value::from),
        );
        acc_row.insert(
            "due_day".to_string(),
            req.due_day.map_or(Value::Null, Value::from),
        );
        acc_row.insert(
            "statement_close_day".to_string(),
            req.statement_close_day.map_or(Value::Null, Value::from),
        );
        acc_row.insert(
            "credit_limit".to_string(),
            req.credit_limit.map_or(Value::Null, Value::from),
        );
        acc_row.insert("pending_amount".to_string(), Value::Null);
        acc_row.insert(
            "annual_fee".to_string(),
            req.annual_fee.map_or(Value::Null, Value::from),
        );
        acc_row.insert("autopay_kind".to_string(), Value::Null);
        acc_row.insert("pay_from_account_id".to_string(), Value::Null);

        let inserted = tx.insert("account", acc_row).map_err(map_kit_err)?;
        let acc_id = row_req_i64(&inserted, "account", "id")?;

        for (pos, &pid) in owner_ids.iter().enumerate() {
            let mut owner_row = Map::new();
            owner_row.insert("account_id".to_string(), Value::from(acc_id));
            owner_row.insert("person_id".to_string(), Value::from(pid));
            owner_row.insert("position".to_string(), Value::from(pos as i64));
            owner_row.insert("share_weight".to_string(), Value::from(1));
            tx.insert("account_owner", owner_row).map_err(map_kit_err)?;
        }

        let scales = self.cached_currency_scales_in_txn(&tx)?;
        let currency_scale = scales.get(&currency).copied().unwrap_or(2);
        tx.commit().map_err(map_kit_err)?;

        let is_joint = owner_ids.len() > 1;
        Ok(AccountRow {
            id: acc_id,
            name: trimmed_name,
            kind: req.kind,
            subtype,
            currency,
            currency_scale,
            bucket,
            business,
            counts_toward_net_worth: true,
            opened_on: Some(today),
            closed_on: None,
            last_checked: None,
            balance_minor: None,
            converted_balance_minor: None,
            staleness: crate::Staleness::Unknown,
            version: 1,
            last4,
            credit_limit: req.credit_limit,
            pending_amount: None,
            annual_fee: req.annual_fee,
            due_day: req.due_day,
            statement_close_day: req.statement_close_day,
            login_id,
            login_username: created_login_username,
            login_url,
            notes,
            has_secret_note,
            has_login_password: false,
            owner_ids,
            owners,
            is_joint,
        })
    }

    /// Partially updates account fields, the encrypted investment number, and/or owners on an `account`
    /// row with optimistic concurrency (`expected_version`). Refreshes today's computed snapshot
    /// if present.
    pub fn update_account(
        &mut self,
        id: i64,
        req: UpdateAccount,
    ) -> Result<AccountRow, BookError> {
        let _write_guard = self.backup_gate.enter_write();
        let today = self.today()?;
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let mut tx = db.begin().map_err(map_kit_err)?;

        let existing = tx
            .get_by_pk("account", &Value::from(id))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other(format!("account {id} not found")))?;
        let current_version = row_req_i64(&existing, "account", "version")?;
        if current_version != req.expected_version {
            return Err(BookError::Conflict);
        }

        let current_kind = row_str_or_empty(&existing, "kind");
        let eff_kind = match req.kind {
            Some(k) => {
                if !ACCOUNT_KINDS.contains(&k.as_str()) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                k
            }
            None => current_kind,
        };

        let mut patch = Map::new();
        let eff_name = if let Some(name) = req.name {
            let trimmed = name.trim().to_string();
            if trimmed.is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            patch.insert("name".to_string(), Value::from(trimmed.as_str()));
            trimmed
        } else {
            row_str_or_empty(&existing, "name")
        };
        patch.insert("kind".to_string(), Value::from(eff_kind.as_str()));
        apply_opt_str_patch(&mut patch, "subtype", req.subtype);

        let mut eff_inst_id = row_i64(&existing, "institution_id");
        match req.institution_id {
            Patch::Keep => {}
            Patch::Clear => {
                patch.insert("institution_id".to_string(), Value::Null);
                eff_inst_id = None;
            }
            Patch::Set(inst_id) => {
                if tx
                    .get_by_pk("institution", &Value::from(inst_id))
                    .map_err(map_kit_err)?
                    .is_none()
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
                patch.insert("institution_id".to_string(), Value::from(inst_id));
                eff_inst_id = Some(inst_id);
            }
        }
        let mut eff_login_id = row_i64(&existing, "login_id");
        match req.login_id {
            Patch::Keep => {}
            Patch::Clear => {
                patch.insert("login_id".to_string(), Value::Null);
                eff_login_id = None;
            }
            Patch::Set(lid) => {
                if tx
                    .get_by_pk("login", &Value::from(lid))
                    .map_err(map_kit_err)?
                    .is_none()
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
                patch.insert("login_id".to_string(), Value::from(lid));
                eff_login_id = Some(lid);
            }
        }

        if !req.login_url.is_keep() || !req.login_username.is_keep() {
            let url_change: Option<Option<String>> = match req.login_url {
                Patch::Keep => None,
                Patch::Clear => Some(None),
                Patch::Set(raw) => Some(crate::custom::optional_http_url(&raw)?),
            };
            let user_change: Option<Option<String>> = match req.login_username {
                Patch::Keep => None,
                Patch::Clear => Some(None),
                Patch::Set(raw) => {
                    let trimmed = raw.trim();
                    if trimmed.chars().any(char::is_control) {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                    if trimmed.is_empty() {
                        Some(None)
                    } else {
                        Some(Some(trimmed.to_string()))
                    }
                }
            };

            if let Some(lid) = eff_login_id {
                let mut lp = Map::new();
                if let Some(next_url) = url_change {
                    lp.insert("url".to_string(), next_url.map_or(Value::Null, Value::from));
                }
                if let Some(next_user) = user_change {
                    lp.insert(
                        "username".to_string(),
                        Value::from(next_user.unwrap_or_default()),
                    );
                }
                if !lp.is_empty() {
                    tx.update("login", &Value::from(lid), lp)
                        .map_err(map_kit_err)?;
                }
            } else {
                let next_url = url_change.flatten();
                let next_user = user_change.flatten();
                if next_url.is_some() || next_user.is_some() {
                    let inst_id = match eff_inst_id {
                        Some(iid) => iid,
                        None => {
                            let mut inst_row = Map::new();
                            inst_row.insert("name".to_string(), Value::from(eff_name.as_str()));
                            let inst = tx.insert("institution", inst_row).map_err(map_kit_err)?;
                            let iid = row_req_i64(&inst, "institution", "id")?;
                            patch.insert("institution_id".to_string(), Value::from(iid));
                            iid
                        }
                    };
                    let owner_person_id = if let Some(first_owner) =
                        req.owners.as_ref().and_then(|v| v.first())
                    {
                        first_owner.person_id
                    } else {
                        let existing_primary = tx
                            .all_rows("account_owner")
                            .map_err(map_kit_err)?
                            .into_iter()
                            .filter(|r| row_i64(r, "account_id") == Some(id))
                            .min_by_key(|r| row_i64(r, "position").unwrap_or(i64::MAX))
                            .and_then(|r| row_i64(&r, "person_id"));
                        match existing_primary {
                            Some(pid) => pid,
                            None => tx
                                .all_rows("person")
                                .map_err(map_kit_err)?
                                .into_iter()
                                .find_map(|r| row_i64(&r, "id"))
                                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?,
                        }
                    };
                    let mut login_row = Map::new();
                    login_row.insert("institution_id".to_string(), Value::from(inst_id));
                    login_row.insert("person_id".to_string(), Value::from(owner_person_id));
                    login_row.insert(
                        "username".to_string(),
                        Value::from(next_user.unwrap_or_default()),
                    );
                    login_row.insert("password".to_string(), Value::Null);
                    login_row.insert("url".to_string(), next_url.map_or(Value::Null, Value::from));
                    login_row.insert("last4".to_string(), Value::Null);
                    let login = tx.insert("login", login_row).map_err(map_kit_err)?;
                    let lid = row_req_i64(&login, "login", "id")?;
                    patch.insert("login_id".to_string(), Value::from(lid));
                }
            }
        }
        if let Some(currency) = req.currency {
            let norm = currency.trim().to_ascii_uppercase();
            if norm.is_empty()
                || tx
                    .get_by_pk("currency", &Value::from(norm.as_str()))
                    .map_err(map_kit_err)?
                    .is_none()
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
            }
            if row_str(&existing, "currency") != Some(norm.as_str()) {
                let query = Query::Select(Select {
                    table: "balance_observation".to_string(),
                    columns: vec![Expr::Column("id".to_string())],
                    filter: Some(Expr::Eq(
                        Box::new(Expr::Column("account_id".to_string())),
                        Box::new(Expr::Literal(Literal::Int(id))),
                    )),
                    order_by: Vec::new(),
                    limit: Some(1),
                    offset: None,
                });
                if !tx.select(&query).map_err(map_kit_err)?.is_empty() {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
            }
            patch.insert("currency".to_string(), Value::from(norm));
        }

        let eff_opened = match req.opened_on {
            Patch::Keep => parse_row_date(&existing, "opened_on")?,
            Patch::Clear => {
                patch.insert("opened_on".to_string(), Value::Null);
                None
            }
            Patch::Set(d) => {
                patch.insert("opened_on".to_string(), Value::from(d.to_string()));
                Some(d)
            }
        };
        let eff_closed = match req.closed_on {
            Patch::Keep => parse_row_date(&existing, "closed_on")?,
            Patch::Clear => {
                patch.insert("closed_on".to_string(), Value::Null);
                None
            }
            Patch::Set(d) => {
                patch.insert("closed_on".to_string(), Value::from(d.to_string()));
                Some(d)
            }
        };
        if let (Some(opened), Some(closed)) = (eff_opened, eff_closed) {
            if closed < opened {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
        }

        if is_debt_kind(&eff_kind) {
            patch.insert("bucket".to_string(), Value::from(Bucket::Liability.as_str()));
            patch.insert("counts_toward_net_worth".to_string(), Value::from(true));
        } else {
            if let Some(bucket) = req.bucket {
                patch.insert("bucket".to_string(), Value::from(bucket.as_str()));
            }
            if let Some(counts) = req.counts_toward_net_worth {
                patch.insert("counts_toward_net_worth".to_string(), Value::from(counts));
            }
        }
        if let Some(business) = req.business {
            patch.insert("business".to_string(), Value::from(business));
        }
        apply_opt_str_patch(&mut patch, "notes", req.notes);
        apply_opt_str_patch(&mut patch, "last4", req.last4);
        if !req.account_number.is_keep() {
            if !INVESTMENT_KINDS.contains(&eff_kind.as_str()) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let number = match req.account_number {
                Patch::Keep => unreachable!(),
                Patch::Clear => None,
                Patch::Set(raw) => {
                    let raw = zeroize::Zeroizing::new(raw);
                    let trimmed = raw.trim();
                    if trimmed.is_empty()
                        || trimmed.len() > 256
                        || trimmed.chars().any(char::is_control)
                    {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                    Some(zeroize::Zeroizing::new(trimmed.to_string()))
                }
            };
            let suffix = number.as_deref().and_then(|value| derive_last4(value));
            patch.insert("last4".to_string(), suffix.map_or(Value::Null, Value::from));
            let key = Value::from(id);
            let mut secret = Map::from_iter([(
                "account_number".to_string(),
                number
                    .as_deref()
                    .map_or(Value::Null, |value| Value::from(value.as_str())),
            )]);
            if tx
                .get_by_pk("investment_account_number", &key)
                .map_err(map_kit_err)?
                .is_some()
            {
                tx.update("investment_account_number", &key, secret)
                    .map_err(map_kit_err)?;
            } else {
                secret.insert("account_id".to_string(), key);
                tx.insert("investment_account_number", secret)
                    .map_err(map_kit_err)?;
            }
        }

        match req.due_day {
            Patch::Keep => {}
            Patch::Clear => {
                patch.insert("due_day".to_string(), Value::Null);
            }
            Patch::Set(d) => {
                if !(1..=31).contains(&d) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                patch.insert("due_day".to_string(), Value::from(d));
            }
        }
        match req.statement_close_day {
            Patch::Keep => {}
            Patch::Clear => {
                patch.insert("statement_close_day".to_string(), Value::Null);
            }
            Patch::Set(d) => {
                if !(1..=31).contains(&d) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                patch.insert("statement_close_day".to_string(), Value::from(d));
            }
        }
        match req.credit_limit {
            Patch::Keep => {}
            Patch::Clear => {
                patch.insert("credit_limit".to_string(), Value::Null);
            }
            Patch::Set(v) => {
                if v < 0 {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                patch.insert("credit_limit".to_string(), Value::from(v));
            }
        }
        match req.pending_amount {
            Patch::Keep => {}
            Patch::Clear => {
                patch.insert("pending_amount".to_string(), Value::Null);
            }
            Patch::Set(v) => {
                if v < 0 {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                patch.insert("pending_amount".to_string(), Value::from(v));
            }
        }
        match req.annual_fee {
            Patch::Keep => {}
            Patch::Clear => {
                patch.insert("annual_fee".to_string(), Value::Null);
            }
            Patch::Set(v) => {
                if v < 0 {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                patch.insert("annual_fee".to_string(), Value::from(v));
            }
        }
        match req.autopay_kind {
            Patch::Keep => {}
            Patch::Clear => {
                patch.insert("autopay_kind".to_string(), Value::Null);
            }
            Patch::Set(kind) => match clean_opt(Some(kind)) {
                None => {
                    patch.insert("autopay_kind".to_string(), Value::Null);
                }
                Some(cleaned) => {
                    if !AUTOPAY_KINDS.contains(&cleaned.as_str()) {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                    patch.insert("autopay_kind".to_string(), Value::from(cleaned));
                }
            },
        }
        match req.pay_from_account_id {
            Patch::Keep => {}
            Patch::Clear => {
                patch.insert("pay_from_account_id".to_string(), Value::Null);
            }
            Patch::Set(pay_id) => {
                if pay_id == id {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                if tx
                    .get_by_pk("account", &Value::from(pay_id))
                    .map_err(map_kit_err)?
                    .is_none()
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
                patch.insert("pay_from_account_id".to_string(), Value::from(pay_id));
            }
        }

        if let Some(owners) = req.owners {
            if owners.is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let mut seen = HashSet::with_capacity(owners.len());
            let mut total_weight: i128 = 0;
            let mut desired: HashMap<i64, (i64, i64)> = HashMap::with_capacity(owners.len());
            for (pos, owner) in owners.into_iter().enumerate() {
                if owner.share_weight <= 0 || !seen.insert(owner.person_id) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                total_weight += i128::from(owner.share_weight);
                if tx
                    .get_by_pk("person", &Value::from(owner.person_id))
                    .map_err(map_kit_err)?
                    .is_none()
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
                desired.insert(owner.person_id, (pos as i64, owner.share_weight));
            }
            if total_weight <= 0 || total_weight > i128::from(i64::MAX) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            // Reconcile `account_owner` in place to avoid unique-key self-collision within `tx`.
            let existing_owners: Vec<Row> = tx
                .all_rows("account_owner")
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| row_i64(r, "account_id") == Some(id))
                .collect();
            for row in existing_owners {
                let (Some(oid), Some(pid)) = (row_i64(&row, "id"), row_i64(&row, "person_id"))
                else {
                    continue;
                };
                if let Some((pos, weight)) = desired.remove(&pid) {
                    if row_i64(&row, "position") != Some(pos)
                        || row_i64(&row, "share_weight") != Some(weight)
                    {
                        let mut op = Map::new();
                        op.insert("position".to_string(), Value::from(pos));
                        op.insert("share_weight".to_string(), Value::from(weight));
                        tx.update("account_owner", &Value::from(oid), op)
                            .map_err(map_kit_err)?;
                    }
                } else {
                    tx.delete("account_owner", &Value::from(oid))
                        .map_err(map_kit_err)?;
                }
            }
            for (pid, (pos, weight)) in desired {
                let mut o = Map::new();
                o.insert("account_id".to_string(), Value::from(id));
                o.insert("person_id".to_string(), Value::from(pid));
                o.insert("position".to_string(), Value::from(pos));
                o.insert("share_weight".to_string(), Value::from(weight));
                tx.insert("account_owner", o).map_err(map_kit_err)?;
            }
        }

        let next_ver = next_version(current_version)?;
        patch.insert("version".to_string(), Value::from(next_ver));
        let updated = tx
            .update("account", &Value::from(id), patch)
            .map_err(map_kit_err)?;

        self.refresh_today_snapshot_if_present_in_txn(&mut tx, today)?;
        let obs = self.cached_observations_in_exclusive_tx(&tx)?;
        let scales = self.cached_currency_scales_in_txn(&tx)?;
        let row = build_single_account_row_in_txn(&tx, &updated, &obs, &scales, today)?;
        tx.commit().map_err(map_kit_err)?;
        Ok(row)
    }

    /// Sets, updates, or clears `account.secret_note` post-creation with optimistic concurrency
    /// (`expected_version`). Returns a redacted [`AccountRow`].
    pub fn set_account_secret_note(
        &mut self,
        id: i64,
        secret_note: Option<String>,
        expected_version: i64,
    ) -> Result<AccountRow, BookError> {
        let _write_guard = self.backup_gate.enter_write();
        let today = self.today()?;
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let mut tx = db.begin().map_err(map_kit_err)?;
        let existing = tx
            .get_by_pk("account", &Value::from(id))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other(format!("account {id} not found")))?;
        let current_version = row_req_i64(&existing, "account", "version")?;
        if current_version != expected_version {
            return Err(BookError::Conflict);
        }
        let next_ver = next_version(current_version)?;
        let mut patch = Map::new();
        patch.insert(
            "secret_note".to_string(),
            secret_note
                .as_deref()
                .filter(|s| !s.is_empty())
                .map_or(Value::Null, Value::from),
        );
        patch.insert("version".to_string(), Value::from(next_ver));
        let updated = tx
            .update("account", &Value::from(id), patch)
            .map_err(map_kit_err)?;
        let obs = self.cached_observations_in_exclusive_tx(&tx)?;
        let scales = self.cached_currency_scales_in_txn(&tx)?;
        let row = build_single_account_row_in_txn(&tx, &updated, &obs, &scales, today)?;
        tx.commit().map_err(map_kit_err)?;
        Ok(row)
    }

    /// Marks an account closed on `closed_on` with optimistic concurrency (`expected_version`).
    pub fn close_account(
        &mut self,
        id: i64,
        closed_on: Date,
        expected_version: i64,
    ) -> Result<AccountRow, BookError> {
        self.update_account(
            id,
            UpdateAccount {
                expected_version,
                closed_on: Patch::Set(closed_on),
                ..Default::default()
            },
        )
    }

    /// Reopens a closed account (`closed_on = NULL`) with optimistic concurrency (`expected_version`).
    pub fn reopen_account(
        &mut self,
        id: i64,
        expected_version: i64,
    ) -> Result<AccountRow, BookError> {
        self.update_account(
            id,
            UpdateAccount {
                expected_version,
                closed_on: Patch::Clear,
                ..Default::default()
            },
        )
    }

    /// Deletes an account and its owned child records with optimistic concurrency
    /// (`expected_version`), refusing with [`BookError::InvalidConstraint`] (`Restrict`) when
    /// another domain entity references the account (budget lines, payroll splits, employment,
    /// policies, properties, services, tax payments, or another card/account payment link).
    pub fn delete_account(&mut self, id: i64, expected_version: i64) -> Result<(), BookError> {
        let _write_guard = self.backup_gate.enter_write();
        let today = self.today()?;
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let mut tx = db.begin().map_err(map_kit_err)?;

        let existing = tx
            .get_by_pk("account", &Value::from(id))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other(format!("account {id} not found")))?;
        let current_version = row_req_i64(&existing, "account", "version")?;
        if current_version != expected_version {
            return Err(BookError::Conflict);
        }

        // Refuse if referenced by external domain records.
        for (table, col) in [
            ("budget_line", "linked_account_id"),
            ("budget_line", "pay_from_account_id"),
            ("education_funding", "from_account_id"),
            ("employment", "retirement_account_id"),
            ("payroll_split", "account_id"),
            ("policy", "pay_from_account_id"),
            ("property", "linked_loan_id"),
            ("service", "pay_from_account_id"),
            ("tax_payment", "method_account_id"),
        ] {
            if tx
                .all_rows(table)
                .map_err(map_kit_err)?
                .iter()
                .any(|r| row_i64(r, col) == Some(id))
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::Restrict));
            }
        }
        if tx
            .all_rows("card_extras")
            .map_err(map_kit_err)?
            .iter()
            .any(|r| {
                row_i64(r, "account_id") != Some(id)
                    && row_i64(r, "debit_draws_from_account_id") == Some(id)
            })
        {
            return Err(BookError::InvalidConstraint(ConstraintKind::Restrict));
        }
        if tx
            .all_rows("account")
            .map_err(map_kit_err)?
            .iter()
            .any(|r| row_i64(r, "id") != Some(id) && row_i64(r, "pay_from_account_id") == Some(id))
        {
            return Err(BookError::InvalidConstraint(ConstraintKind::Restrict));
        }

        // Delete 1:1 owned detail rows keyed by `account_id`.
        for pk_child in [
            "card_extras",
            "cash_account_extras",
            "expected_inflow_detail",
            "loan_detail",
            "receivable_detail",
            "retirement_education_detail",
            "investment_account_number",
        ] {
            if tx
                .get_by_pk(pk_child, &Value::from(id))
                .map_err(map_kit_err)?
                .is_some()
            {
                tx.delete(pk_child, &Value::from(id)).map_err(map_kit_err)?;
            }
        }

        // Delete 1:N owned child rows keyed by `id` referencing `account_id`.
        for seq_child in [
            "account_beneficiary",
            "account_owner",
            "balance_observation",
            "card_authorized_user",
            "card_prior_product",
            "card_reward_rule",
            "contribution_entry",
            "loyalty_card_link",
            "snapshot_gap",
        ] {
            let ids: Vec<i64> = tx
                .all_rows(seq_child)
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| row_i64(r, "account_id") == Some(id))
                .filter_map(|r| row_i64(&r, "id"))
                .collect();
            for cid in ids {
                if matches!(seq_child, "balance_observation" | "contribution_entry") {
                    crate::custom::delete_record_sidecars_in_txn(&mut tx, seq_child, cid)?;
                }
                tx.delete(seq_child, &Value::from(cid))
                    .map_err(map_kit_err)?;
            }
        }

        // Cascade-delete unified sign-up bonuses and their child requirements for this account.
        let bonus_ids: HashSet<i64> = tx
            .all_rows("signup_bonus")
            .map_err(map_kit_err)?
            .into_iter()
            .filter(|r| row_i64(r, "account_id") == Some(id))
            .filter_map(|r| row_i64(&r, "id"))
            .collect();
        if !bonus_ids.is_empty() {
            let req_ids: Vec<i64> = tx
                .all_rows("signup_bonus_requirement")
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| row_i64(r, "bonus_id").is_some_and(|bid| bonus_ids.contains(&bid)))
                .filter_map(|r| row_i64(&r, "id"))
                .collect();
            for rid in req_ids {
                tx.delete("signup_bonus_requirement", &Value::from(rid))
                    .map_err(map_kit_err)?;
            }
            for bid in bonus_ids {
                crate::custom::delete_record_sidecars_in_txn(&mut tx, "signup_bonus", bid)?;
                tx.delete("signup_bonus", &Value::from(bid))
                    .map_err(map_kit_err)?;
            }
        }

        crate::custom::delete_record_sidecars_in_txn(&mut tx, "account", id)?;
        tx.delete("account", &Value::from(id)).map_err(map_kit_err)?;
        self.refresh_today_snapshot_if_present_in_txn(&mut tx, today)?;
        tx.commit().map_err(map_kit_err)?;
        self.invalidate_obs_cache();
        Ok(())
    }

    /// Lists historical balance observations for `account_id` ordered newest first (`as_of`,
    /// `recorded_at`, `id` descending), exposing observation IDs for `BalanceEdit::Correct`.
    pub fn list_balance_observations(
        &self,
        account_id: i64,
        limit: Option<usize>,
    ) -> Result<Vec<BalanceObservationRecord>, BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let tx = db.begin().map_err(map_kit_err)?;
        let acc = tx
            .get_by_pk("account", &Value::from(account_id))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;
        let currency_code = row_str(&acc, "currency").unwrap_or("USD").to_string();
        if limit == Some(0) {
            return Ok(Vec::new());
        }
        note_balance_observation_table_scan();
        let mut out = Vec::new();
        for row in tx.all_rows("balance_observation").map_err(map_kit_err)? {
            if row_i64(&row, "account_id") != Some(account_id) {
                continue;
            }
            let Some(as_of) = parse_row_date(&row, "as_of")? else {
                continue;
            };
            out.push(BalanceObservationRecord {
                id: row_i64(&row, "id").unwrap_or(0),
                account_id,
                amount_minor: row_i64(&row, "amount"),
                currency_code: currency_code.clone(),
                as_of,
                recorded_at: row_i64(&row, "recorded_at").unwrap_or(0),
                source: row_str(&row, "source").unwrap_or("manual").to_string(),
                correction_of: row_i64(&row, "correction_of"),
            });
        }
        out.sort_by(|a, b| {
            b.as_of
                .cmp(&a.as_of)
                .then_with(|| b.recorded_at.cmp(&a.recorded_at))
                .then_with(|| b.id.cmp(&a.id))
        });
        if let Some(lim) = limit {
            out.truncate(lim);
        }
        Ok(out)
    }

    /// Explicitly reveals a single secret field on demand (`SPEC.md` sections 3 and 17).
    ///
    /// Allowed targets: `("account", id, "secret_note")`, `("login", id, "password")`,
    /// `("login_secret", id, "secret")`, `("person", id, "dob" | "tax_id")`,
    /// `("retirement_education_detail", account_id, "account_number")`.
    pub fn reveal_secret(
        &self,
        entity: &str,
        id: i64,
        field: &str,
    ) -> Result<Option<String>, BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let (table, col) = match (entity, field) {
            ("account", "secret_note") => ("account", "secret_note"),
            ("login", "password") => ("login", "password"),
            ("login_secret", "secret") => ("login_secret", "secret"),
            ("person", "dob") => ("person", "dob"),
            ("person", "tax_id") => ("person", "tax_id"),
            ("retirement_education_detail", "account_number")
            | ("account", "account_number") => ("retirement_education_detail", "account_number"),
            ("policy", "policy_number") => ("policy", "policy_number"),
            ("vehicle", "vin") => ("vehicle", "vin"),
            ("card_extras", "full_number") => ("card_extras", "full_number"),
            ("card_extras", "expiration") => ("card_extras", "expiration"),
            ("card_extras", "cvv") => ("card_extras", "cvv"),
            ("card_extras", "pin") => ("card_extras", "pin"),
            ("cash_account_extras", "account_number") => ("cash_account_extras", "account_number"),
            ("cash_account_extras", "member_number") => ("cash_account_extras", "member_number"),
            ("service", "account_number") => ("service", "account_number"),
            ("tax_payment", "confirmation_number") => ("tax_payment", "confirmation_number"),
            ("tax_payment", "eft_number") => ("tax_payment", "eft_number"),
            ("identity_document", "document_number") => ("identity_document", "document_number"),
            ("education_profile", "portal_password") => ("education_profile", "portal_password"),
            _ => return Err(BookError::InvalidConstraint(ConstraintKind::Validation)),
        };

        let tx = db.begin().map_err(map_kit_err)?;
        let row = tx
            .get_by_pk(table, &Value::from(id))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other(format!("{table} {id} not found")))?;
        Ok(row_opt_str(&row, col))
    }

    fn read_secret_column_map(
        &self,
        specs: &[(&str, &str, &str)],
    ) -> Result<HashMap<i64, String>, BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let tx = db.begin().map_err(map_kit_err)?;
        let mut out = HashMap::new();
        for &(table, pk_col, secret_col) in specs {
            for row in tx.all_rows(table).map_err(map_kit_err)? {
                if let Some(id) = row_i64(&row, pk_col) {
                    if let Some(value) = row_str(&row, secret_col)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    {
                        out.insert(id, value.to_string());
                    } else if table == "investment_account_number" {
                        // An explicit clear takes precedence over a number from a previous account kind.
                        out.remove(&id);
                    }
                }
            }
        }
        Ok(out)
    }

    /// Batch-reads non-empty stored account/card numbers across `card_extras`,
    /// `cash_account_extras`, and `retirement_education_detail` in one read transaction.
    /// Intended strictly for authenticated interactive UI views (never exposed via `list_*`,
    /// `search`, or unprivileged MCP responses).
    pub fn all_account_numbers(&self) -> Result<HashMap<i64, String>, BookError> {
        self.read_secret_column_map(&[
            ("card_extras", "account_id", "full_number"),
            ("cash_account_extras", "account_id", "account_number"),
            (
                "retirement_education_detail",
                "account_id",
                "account_number",
            ),
            ("investment_account_number", "account_id", "account_number"),
        ])
    }

    /// Reads the stored full card or account number for a single `account_id`, if any.
    pub fn account_number_for(&self, account_id: i64) -> Result<Option<String>, BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let tx = db.begin().map_err(map_kit_err)?;
        let pk = Value::from(account_id);
        if let Some(row) = tx
            .get_by_pk("investment_account_number", &pk)
            .map_err(map_kit_err)?
        {
            return Ok(row_opt_str(&row, "account_number"));
        }
        for &(table, col) in &[
            ("card_extras", "full_number"),
            ("cash_account_extras", "account_number"),
            ("retirement_education_detail", "account_number"),
        ] {
            if let Some(row) = tx.get_by_pk(table, &pk).map_err(map_kit_err)? {
                if let Some(val) = row_opt_str(&row, col) {
                    let trimmed = val.trim();
                    if !trimmed.is_empty() {
                        return Ok(Some(trimmed.to_string()));
                    }
                }
            }
        }
        Ok(None)
    }

    /// Batch-reads stored `card_extras.full_number` values keyed by `account_id`.
    pub fn card_full_numbers(&self) -> Result<HashMap<i64, String>, BookError> {
        self.read_secret_column_map(&[("card_extras", "account_id", "full_number")])
    }

    /// Batch-reads stored `cash_account_extras.account_number` values keyed by `account_id`.
    pub fn cash_account_numbers(&self) -> Result<HashMap<i64, String>, BookError> {
        self.read_secret_column_map(&[("cash_account_extras", "account_id", "account_number")])
    }

    /// Batch-reads stored `retirement_education_detail.account_number` values keyed by `account_id`.
    pub fn retirement_account_numbers(&self) -> Result<HashMap<i64, String>, BookError> {
        self.read_secret_column_map(&[(
            "retirement_education_detail",
            "account_id",
            "account_number",
        )])
    }

    /// Batch-reads stored `policy.policy_number` values keyed by policy `id`.
    pub fn policy_numbers(&self) -> Result<HashMap<i64, String>, BookError> {
        self.read_secret_column_map(&[("policy", "id", "policy_number")])
    }

    /// Batch-reads stored `service.account_number` values keyed by service `id`.
    pub fn service_account_numbers(&self) -> Result<HashMap<i64, String>, BookError> {
        self.read_secret_column_map(&[("service", "id", "account_number")])
    }

    /// Batch-reads stored `identity_document.document_number` values keyed by document `id`.
    pub fn identity_document_numbers(&self) -> Result<HashMap<i64, String>, BookError> {
        self.read_secret_column_map(&[("identity_document", "id", "document_number")])
    }

    /// Searches non-secret text fields (names, institution names, ordinary notes, and `last4`).
    /// Secret columns and `secret_note` are never read or matched.
    pub fn search(&self, query: &str) -> Result<Vec<SearchHit>, BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let tx = db.begin().map_err(map_kit_err)?;
        search_in_txn(&tx, query)
    }

    /// Reads an account's `(notes, secret_note)` pair.
    pub fn account_notes(
        &self,
        account_id: i64,
    ) -> Result<(Option<String>, Option<String>), BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let tx = db.begin().map_err(map_kit_err)?;
        let row = tx
            .get_by_pk("account", &Value::from(account_id))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;
        Ok((row_opt_str(&row, "notes"), row_opt_str(&row, "secret_note")))
    }

    fn edit_account_note_fields(
        &mut self,
        account_id: i64,
        session: Option<&Session>,
        build_patch: impl FnOnce(
            &Row,
        ) -> Option<(
            Map<String, Value>,
            Option<Option<String>>,
            Option<Option<String>>,
        )>,
    ) -> Result<(), BookError> {
        let _write_guard = self.backup_gate.enter_write();
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let mut tx = db.begin().map_err(map_kit_err)?;
        let row = tx
            .get_by_pk("account", &Value::from(account_id))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;

        let Some((mut patch, previous_notes, previous_secret_note)) = build_patch(&row) else {
            return Ok(());
        };
        let prev_version = row_i64(&row, "version").unwrap_or(1);
        let prev_last_checked = parse_row_date(&row, "last_checked")?;
        let next_version = next_version(prev_version)?;

        patch.insert("version".to_string(), Value::from(next_version));
        tx.update("account", &Value::from(account_id), patch)
            .map_err(map_kit_err)?;
        tx.commit().map_err(map_kit_err)?;

        if let Some(s) = session {
            s.note_edit(SessionEdit {
                account_id,
                previous_version: prev_version,
                written_version: next_version,
                previous_last_checked: prev_last_checked,
                inserted_observation_id: None,
                edit_as_of: None,
                previous_notes,
                previous_secret_note,
            });
        }
        Ok(())
    }

    /// Moves `account.secret_note` into ordinary `account.notes`, clears `secret_note`, and bumps
    /// `version` so the moved text becomes findable by search (`SPEC.md` section 17).
    pub fn move_secret_note_to_notes(
        &mut self,
        account_id: i64,
        session: Option<&Session>,
    ) -> Result<(), BookError> {
        self.edit_account_note_fields(account_id, session, |row| {
            let prev_secret = row_opt_str(row, "secret_note");
            let secret_text = prev_secret.clone()?;
            let prev_notes = row_opt_str(row, "notes");
            let combined_notes = match prev_notes.as_deref() {
                Some(existing) if !existing.is_empty() => format!("{existing}\n{secret_text}"),
                _ => secret_text,
            };
            let mut patch = Map::new();
            patch.insert("notes".to_string(), Value::from(combined_notes));
            patch.insert("secret_note".to_string(), Value::Null);
            Some((patch, Some(prev_notes), Some(prev_secret)))
        })
    }

    /// Deletes `account.secret_note` and bumps `version`.
    pub fn delete_secret_note(
        &mut self,
        account_id: i64,
        session: Option<&Session>,
    ) -> Result<(), BookError> {
        self.edit_account_note_fields(account_id, session, |row| {
            let prev_secret = row_opt_str(row, "secret_note");
            let mut patch = Map::new();
            patch.insert("secret_note".to_string(), Value::Null);
            Some((patch, None, Some(prev_secret)))
        })
    }

    /// Updates or clears ordinary `account.notes` and bumps `version`.
    pub fn update_account_notes(
        &mut self,
        account_id: i64,
        notes: Option<&str>,
        session: Option<&Session>,
    ) -> Result<(), BookError> {
        self.edit_account_note_fields(account_id, session, |row| {
            let prev_notes = row_opt_str(row, "notes");
            let mut patch = Map::new();
            patch.insert("notes".to_string(), notes.map_or(Value::Null, Value::from));
            Some((patch, Some(prev_notes), None))
        })
    }

    /// Locks the book by checkpointing any dirty attachment WAL (best-effort), closing, and
    /// dropping the underlying Kit database handle so directory locks release immediately and no
    /// query can run until reopened.
    pub fn lock(&mut self) {
        if let Some(db) = self.db.take() {
            if self.attachments_dirty_wal.swap(false, Ordering::AcqRel) {
                self.attachments_dirty_wal_bytes.store(0, Ordering::Release);
                let _ = db.checkpoint();
            }
            let _ = db.close();
            drop(db);
        }
        self.invalidate_obs_cache();
        self.invalidate_currency_scales_cache();
        *self.obs_id_pool.lock().expect("obs_id_pool lock poisoned") = (0, 0);
        self.fail_after_observation_insert = false;
        self.fail_before_undo_commit = false;
        self.fail_last_import_insert = false;
        *self
            .in_flight_write_hook
            .lock()
            .expect("in_flight_write_hook lock poisoned") = None;
        *self
            .backup_copy_hook
            .lock()
            .expect("backup_copy_hook lock poisoned") = None;
    }

    /// Flushes all tables and rotates the WAL to a clean segment so a directory copy is stable.
    pub fn checkpoint_for_backup(&self) -> Result<(), BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        db.checkpoint().map_err(map_kit_err)?;
        self.attachments_dirty_wal.store(false, Ordering::Release);
        self.attachments_dirty_wal_bytes.store(0, Ordering::Release);
        Ok(())
    }

    /// Flushes and closes the underlying database, checkpointing any pending attachment WAL
    /// writes first and dropping the handle so directory locks release immediately.
    pub fn close(mut self) -> Result<(), BookError> {
        self.invalidate_obs_cache();
        self.invalidate_currency_scales_cache();
        *self.obs_id_pool.lock().expect("obs_id_pool lock poisoned") = (0, 0);
        let Some(db) = self.db.take() else {
            return Ok(());
        };
        if self.attachments_dirty_wal.swap(false, Ordering::AcqRel) {
            self.attachments_dirty_wal_bytes.store(0, Ordering::Release);
            db.checkpoint().map_err(map_kit_err)?;
        }
        let result = db.close().map_err(map_kit_err);
        drop(db);
        result
    }

    /// Returns the civil time zone identifier configured for this book session.
    pub fn time_zone(&self) -> &str {
        &self.time_zone
    }

    pub(crate) fn set_cached_time_zone(&mut self, time_zone: String) {
        self.time_zone = time_zone;
    }

    pub(crate) fn db_ref(&self) -> Result<&Database, BookError> {
        self.db.as_ref().ok_or(BookError::Locked)
    }

    #[allow(dead_code)]
    pub(crate) fn db_mut(&mut self) -> Result<&mut Database, BookError> {
        self.db.as_mut().ok_or(BookError::Locked)
    }

    /// Inserts a note row into the Task 2 proof table.
    pub fn insert_proof_note(&mut self, note: &str) -> Result<(), BookError> {
        self.run_txn_no_cache_invalidation(|tx| {
            let mut row = Map::new();
            row.insert("note".to_string(), Value::String(note.to_string()));
            tx.insert(PROOF_TABLE, row)?;
            Ok(())
        })
    }

    /// Reads the latest note row from the Task 2 proof table.
    pub fn proof_note(&self) -> Result<String, BookError> {
        let mut rows = self.read_txn(|tx| tx.all_rows(PROOF_TABLE))?;
        rows.sort_by_key(|row| row_i64(row, "id").unwrap_or(0));
        let latest = rows
            .pop()
            .ok_or_else(|| BookError::Other("no proof note found".to_string()))?;
        row_opt_str(&latest, "note")
            .ok_or_else(|| BookError::Other("proof note column missing".to_string()))
    }
}

fn account_is_open_on(acc: &Row, today: Date) -> Result<bool, BookError> {
    if parse_row_date(acc, "opened_on")?.is_some_and(|d| d > today) {
        return Ok(false);
    }
    if parse_row_date(acc, "closed_on")?.is_some_and(|closed| closed <= today) {
        return Ok(false);
    }
    Ok(true)
}

fn replay_from_row(row: &Row) -> Result<SaveOutcome, BookError> {
    let raw = row_req_str(row, "idempotency_key", "result_json")?;
    let stored: SaveOutcome =
        serde_json::from_str(raw).map_err(|e| BookError::Other(e.to_string()))?;
    Ok(match stored {
        SaveOutcome::Applied(obs) | SaveOutcome::Replay(obs) => SaveOutcome::Replay(obs),
        SaveOutcome::Confirmed => SaveOutcome::Confirmed,
        SaveOutcome::Conflict { current_version } => SaveOutcome::Conflict { current_version },
    })
}

struct CompiledFieldFilter<'a> {
    field: &'a str,
    needle: String,
    needle_is_ascii: bool,
    needle_i64: Option<i64>,
    needle_bool: Option<bool>,
    money_cleaned: String,
    money_scale2: Option<i64>,
}

impl<'a> CompiledFieldFilter<'a> {
    fn new(field: Option<&'a str>, raw_value: Option<&str>) -> Option<Self> {
        let field = field?;
        let needle = raw_value?.trim().to_lowercase();
        if needle.is_empty() {
            return None;
        }
        let needle_is_ascii = needle.is_ascii();
        let needle_i64 = needle
            .parse::<i64>()
            .ok()
            .filter(|v| v.to_string() == needle);
        let needle_bool = match needle.as_str() {
            "true" => Some(true),
            "false" => Some(false),
            _ => None,
        };
        let money_cleaned = if matches!(
            field,
            "credit_limit" | "pending_amount" | "annual_fee" | "balance"
        ) {
            needle
                .trim_start_matches(['$', '€', '£', '¥', '฿'])
                .trim_end_matches(['$', '€', '£', '¥', '฿'])
                .replace([',', ' '], "")
        } else {
            String::new()
        };
        let money_scale2 = if !money_cleaned.is_empty() {
            parse_minor_units(&money_cleaned, 2).ok()
        } else {
            None
        };
        Some(Self {
            field,
            needle,
            needle_is_ascii,
            needle_i64,
            needle_bool,
            money_cleaned,
            money_scale2,
        })
    }

    fn matches_money(&self, opt_minor: Option<i64>, scale: u32) -> bool {
        let Some(minor) = opt_minor else {
            return false;
        };
        if self.needle_i64 == Some(minor) {
            return true;
        }
        let parsed = if scale == 2 {
            self.money_scale2
        } else {
            parse_minor_units(&self.money_cleaned, scale).ok()
        };
        if parsed == Some(minor) {
            return true;
        }
        format_minor_units(minor, scale).contains(self.needle.as_str())
    }
}

fn date_contains_needle(d: Date, needle: &str) -> bool {
    let y = d.year();
    if (0..=9999).contains(&y) {
        let m = d.month();
        let day = d.day();
        let buf = [
            b'0' + ((y / 1000) % 10) as u8,
            b'0' + ((y / 100) % 10) as u8,
            b'0' + ((y / 10) % 10) as u8,
            b'0' + (y % 10) as u8,
            b'-',
            b'0' + (m / 10),
            b'0' + (m % 10),
            b'-',
            b'0' + (day / 10),
            b'0' + (day % 10),
        ];
        let iso = std::str::from_utf8(&buf).unwrap_or("");
        iso.contains(needle)
    } else {
        d.to_string().contains(needle)
    }
}

fn staleness_label(s: crate::Staleness) -> &'static str {
    match s {
        crate::Staleness::Unknown => "unknown",
        crate::Staleness::Stale => "stale",
        crate::Staleness::Aging => "aging",
        crate::Staleness::Fresh => "fresh",
    }
}

struct FooterAccumulator {
    person_id: Option<i64>,
    visible_total_minor: i64,
    person_share_total: i64,
    household_total_minor: i64,
    visible_excluded_count: usize,
    household_excluded_count: usize,
    credit_limit_total_minor: i64,
    pending_total_minor: i64,
    annual_fee_total_minor: i64,
    open_card_balance_total_minor: i64,
}

impl FooterAccumulator {
    fn new(person_id: Option<i64>) -> Self {
        Self {
            person_id,
            visible_total_minor: 0,
            person_share_total: 0,
            household_total_minor: 0,
            visible_excluded_count: 0,
            household_excluded_count: 0,
            credit_limit_total_minor: 0,
            pending_total_minor: 0,
            annual_fee_total_minor: 0,
            open_card_balance_total_minor: 0,
        }
    }

    fn accumulate(
        &mut self,
        row: &AccountRow,
        ctx: &AccountRowContext,
        is_closed: bool,
        row_visible: bool,
    ) -> Result<(), BookError> {
        // Per SPEC.md sections 6 & 8: closed non-debt accounts and closed debt with zero
        // balance leave totals even when `include_closed: true`. Closed debt with a known
        // non-zero balance still counts; closed debt with an unknown balance (or missing
        // quote on a known non-zero balance) counts as excluded.
        let closed_leaves_totals =
            is_closed && (!is_debt_kind(&row.kind) || row.balance_minor == Some(0));

        // Unfiltered household total counts every eligible account in this register once
        // (before person, column, or show-closed filters).
        if !closed_leaves_totals {
            match row.converted_balance_minor {
                Some(converted) => {
                    self.household_total_minor = self
                        .household_total_minor
                        .checked_add(converted)
                        .ok_or(MoneyError::Overflow)?;
                }
                None => {
                    self.household_excluded_count += 1;
                }
            }
        }

        if !row_visible {
            return Ok(());
        }

        if !closed_leaves_totals {
            match row.converted_balance_minor {
                Some(converted) => {
                    self.visible_total_minor = self
                        .visible_total_minor
                        .checked_add(converted)
                        .ok_or(MoneyError::Overflow)?;
                    if let Some(pid) = self.person_id {
                        let owners = ctx.owners_map.get(&row.id).map(Vec::as_slice).unwrap_or(&[]);
                        let share = owner_share_for_person(converted, owners, Some(pid))?;
                        self.person_share_total = self
                            .person_share_total
                            .checked_add(share)
                            .ok_or(MoneyError::Overflow)?;
                    }
                }
                None => {
                    self.visible_excluded_count += 1;
                }
            }
        }

        if row.kind == "credit_card" && !is_closed {
            // Pair `open_card_balance_total_minor` (utilization numerator) strictly with
            // `credit_limit_total_minor` (denominator): charge cards with no preset spending
            // limit (`None` / `<= 0`) or unconvertible limits must not inflate utilization.
            if let Some(limit) = row.credit_limit.filter(|&l| l > 0) {
                if let Some((converted_limit, _)) = convert_to_reporting_indexed(
                    limit,
                    &row.currency,
                    &ctx.settings.reporting_currency,
                    &ctx.scales,
                    &ctx.quotes,
                )? {
                    if converted_limit > 0 {
                        self.credit_limit_total_minor = self
                            .credit_limit_total_minor
                            .checked_add(converted_limit)
                            .ok_or(MoneyError::Overflow)?;
                        if let Some(converted_bal) = row.converted_balance_minor {
                            self.open_card_balance_total_minor = self
                                .open_card_balance_total_minor
                                .checked_add(converted_bal)
                                .ok_or(MoneyError::Overflow)?;
                        }
                    }
                }
            }
            if let Some(pending) = row.pending_amount {
                if let Some((converted, _)) = convert_to_reporting_indexed(
                    pending,
                    &row.currency,
                    &ctx.settings.reporting_currency,
                    &ctx.scales,
                    &ctx.quotes,
                )? {
                    self.pending_total_minor = self
                        .pending_total_minor
                        .checked_add(converted)
                        .ok_or(MoneyError::Overflow)?;
                }
            }
            if let Some(fee) = row.annual_fee {
                if let Some((converted, _)) = convert_to_reporting_indexed(
                    fee,
                    &row.currency,
                    &ctx.settings.reporting_currency,
                    &ctx.scales,
                    &ctx.quotes,
                )? {
                    self.annual_fee_total_minor = self
                        .annual_fee_total_minor
                        .checked_add(converted)
                        .ok_or(MoneyError::Overflow)?;
                }
            }
        }
        Ok(())
    }

    fn finish(self) -> Footer {
        Footer {
            visible_total_minor: self.visible_total_minor,
            person_share_minor: self.person_id.map(|_| self.person_share_total),
            household_total_minor: self.household_total_minor,
            visible_excluded_count: self.visible_excluded_count,
            household_excluded_count: self.household_excluded_count,
            credit_limit_total_minor: self.credit_limit_total_minor,
            pending_total_minor: self.pending_total_minor,
            annual_fee_total_minor: self.annual_fee_total_minor,
            open_card_balance_total_minor: self.open_card_balance_total_minor,
        }
    }
}

/// Scans `account` ONCE inside an open read transaction, pre-filtering cheap raw columns
/// (`opened_on`, `closed_on`, `business`, `kind`, `bucket`, and `person_id` when footer is not
/// requested) BEFORE constructing [`AccountRow`]s, and optionally accumulating [`Footer`] totals
/// and invoking `on_raw_account` on every raw row.
#[allow(clippy::too_many_arguments)]
pub(crate) fn collect_accounts_and_footer_in_txn(
    tx: &Transaction<'_>,
    ctx: &AccountRowContext,
    filter: &RegisterFilter,
    as_of: Date,
    want_rows: bool,
    want_footer: bool,
    mut on_raw_account: impl FnMut(&Row),
) -> Result<(Vec<AccountRow>, Footer), BookError> {
    let include_entities = filter
        .include_entities
        .unwrap_or(ctx.settings.include_entities);
    let needs_inflows = want_footer
        && filter
            .kinds
            .as_ref()
            .is_none_or(|ks| ks.iter().any(|k| k == "expected_inflow"));
    let received_inflows = if needs_inflows {
        crate::quotes::load_received_inflow_ids(tx, as_of)?
    } else {
        HashSet::new()
    };

    let compiled_filter =
        CompiledFieldFilter::new(filter.filter_field.as_deref(), filter.filter_value.as_deref());
    let mut lower_buf = String::new();

    // Load custom column definitions and cell values ONLY when custom column filtering or sorting
    // is requested so standard queries pay zero extra I/O.
    let sort_custom_def_id = match filter.sort_field {
        Some(SortField::CustomColumn(def_id)) => Some(def_id),
        _ => None,
    };
    let custom_ctx = if !filter.custom_column_filters.is_empty() || sort_custom_def_id.is_some() {
        Some(load_account_custom_column_context(
            tx,
            &filter.custom_column_filters,
            sort_custom_def_id,
        )?)
    } else {
        None
    };

    let mut pairs: Vec<(Row, AccountRow, String)> = Vec::new();
    let mut footer_acc = FooterAccumulator::new(filter.person_id);

    for acc in tx.all_rows("account").map_err(map_kit_err)? {
        on_raw_account(&acc);

        // Pre-filter on cheap raw columns BEFORE `build_account_row`.
        let opened_on = parse_row_date(&acc, "opened_on")?;
        if opened_on.is_some_and(|d| d > as_of) {
            continue;
        }
        let closed_on = parse_row_date(&acc, "closed_on")?;
        let is_closed = closed_on.is_some_and(|closed| closed <= as_of);
        let kind = row_str(&acc, "kind").unwrap_or_default();
        let closed_hidden = is_closed && !filter.include_closed;
        if closed_hidden && (!want_footer || !is_debt_kind(kind)) {
            continue;
        }
        let business = row_bool(&acc, "business");
        if business && !include_entities {
            continue;
        }
        if let Some(ref kinds) = filter.kinds {
            if !kinds.iter().any(|k| k == kind) {
                continue;
            }
        }
        if let Some(filter_bucket) = filter.bucket {
            let bucket_str = row_str(&acc, "bucket").unwrap_or("cash");
            let bucket = Bucket::from_str_name(bucket_str)
                .ok_or_else(|| BookError::Other(format!("invalid bucket: {bucket_str}")))?;
            if bucket != filter_bucket {
                continue;
            }
        }
        if !want_footer {
            if let Some(pid) = filter.person_id {
                let id = row_req_i64(&acc, "account", "id")?;
                let has_owner = ctx
                    .owners_map
                    .get(&id)
                    .is_some_and(|os| os.iter().any(|o| o.person_id == pid));
                if !has_owner {
                    continue;
                }
            }
        }

        let row = build_account_row(&acc, ctx, as_of)?;
        let person_matches = filter
            .person_id
            .is_none_or(|pid| row.owner_ids.contains(&pid));
        let field_matches = match compiled_filter.as_ref() {
            Some(cf) => matches_field_filter_compiled(&acc, &row, cf, &mut lower_buf)?,
            None => true,
        };
        let custom_matches = match custom_ctx.as_ref() {
            Some(cc) => matches_custom_column_filters(
                row.id,
                &filter.custom_column_filters,
                cc,
                &mut lower_buf,
            ),
            None => true,
        };
        let row_visible = !closed_hidden && person_matches && field_matches && custom_matches;

        if want_footer && !(row.kind == "expected_inflow" && received_inflows.contains(&row.id)) {
            footer_acc.accumulate(&row, ctx, is_closed, row_visible)?;
        }

        if want_rows && row_visible {
            let name_lower = row.name.to_lowercase();
            pairs.push((acc, row, name_lower));
        }
    }

    let rows = if want_rows {
        let desc = filter.sort_dir == SortDirection::Desc;
        if let (Some(def_id), Some(cc)) = (sort_custom_def_id, custom_ctx.as_ref()) {
            let col_type = cc
                .def_types
                .get(&def_id)
                .map(String::as_str)
                .unwrap_or("text");
            pairs.sort_by(|(_, a, name_a), (_, b, name_b)| {
                let val_a = cc.cells.get(&(a.id, def_id)).map(String::as_str);
                let val_b = cc.cells.get(&(b.id, def_id)).map(String::as_str);
                let ord = compare_custom_column_cells(val_a, val_b, col_type);
                let directed = if desc { ord.reverse() } else { ord };
                directed
                    .then_with(|| name_a.cmp(name_b))
                    .then_with(|| a.id.cmp(&b.id))
            });
        } else {
            let sort_col = match filter.sort_field {
                Some(SortField::Column(ref col)) => col.as_str(),
                _ => filter.sort_by.as_deref().unwrap_or("name"),
            };
            pairs.sort_by(|(acc_a, a, name_a), (acc_b, b, name_b)| {
                let ord = compare_account_rows(acc_a, a, name_a, acc_b, b, name_b, sort_col);
                let directed = if desc { ord.reverse() } else { ord };
                directed
                    .then_with(|| name_a.cmp(name_b))
                    .then_with(|| a.id.cmp(&b.id))
            });
        }
        pairs.into_iter().map(|(_, row, _)| row).collect()
    } else {
        Vec::new()
    };

    Ok((rows, footer_acc.finish()))
}

pub(crate) fn contains_ignore_case(
    haystack: &str,
    needle_lower: &str,
    needle_is_ascii: bool,
    scratch: &mut String,
) -> bool {
    if needle_lower.is_empty() {
        return true;
    }
    if needle_is_ascii && haystack.is_ascii() {
        let h = haystack.as_bytes();
        let n = needle_lower.as_bytes();
        if n.len() > h.len() {
            return false;
        }
        let first = n[0];
        let first_upper = first.to_ascii_uppercase();
        let max_start = h.len() - n.len();
        let mut i = 0;
        while i <= max_start {
            let b = h[i];
            if (b == first || b == first_upper)
                && h[i..i + n.len()]
                    .iter()
                    .zip(n.iter())
                    .all(|(&hb, &nb)| hb.to_ascii_lowercase() == nb)
            {
                return true;
            }
            i += 1;
        }
        return false;
    }
    scratch.clear();
    for ch in haystack.chars() {
        for lc in ch.to_lowercase() {
            scratch.push(lc);
        }
    }
    scratch.contains(needle_lower)
}

fn matches_field_filter_compiled(
    acc: &Row,
    row: &AccountRow,
    cf: &CompiledFieldFilter<'_>,
    scratch: &mut String,
) -> Result<bool, BookError> {
    let needle = cf.needle.as_str();
    let ascii = cf.needle_is_ascii;
    let matched = match cf.field {
        "id" => cf.needle_i64 == Some(row.id),
        "name" => contains_ignore_case(&row.name, needle, ascii, scratch),
        "kind" => contains_ignore_case(&row.kind, needle, ascii, scratch),
        "subtype" => row
            .subtype
            .as_deref()
            .is_some_and(|s| contains_ignore_case(s, needle, ascii, scratch)),
        "institution_id" => cf.needle_i64.is_some() && row_i64(acc, "institution_id") == cf.needle_i64,
        "login_id" => cf.needle_i64.is_some() && row.login_id == cf.needle_i64,
        "currency" => contains_ignore_case(&row.currency, needle, ascii, scratch),
        "opened_on" => row.opened_on.is_some_and(|d| date_contains_needle(d, needle)),
        "closed_on" => row.closed_on.is_some_and(|d| date_contains_needle(d, needle)),
        "last_checked" => row
            .last_checked
            .is_some_and(|d| date_contains_needle(d, needle)),
        "counts_toward_net_worth" => cf.needle_bool == Some(row.counts_toward_net_worth),
        "bucket" => row.bucket.as_str().contains(needle),
        "business" => cf.needle_bool == Some(row.business),
        "notes" => row
            .notes
            .as_deref()
            .is_some_and(|s| contains_ignore_case(s, needle, ascii, scratch)),
        "version" => cf.needle_i64 == Some(row.version),
        "last4" => row
            .last4
            .as_deref()
            .is_some_and(|s| contains_ignore_case(s, needle, ascii, scratch)),
        "due_day" => cf.needle_i64.is_some() && row.due_day == cf.needle_i64,
        "statement_close_day" => {
            cf.needle_i64.is_some() && row.statement_close_day == cf.needle_i64
        }
        "credit_limit" => cf.matches_money(row.credit_limit, row.currency_scale),
        "pending_amount" => cf.matches_money(row.pending_amount, row.currency_scale),
        "annual_fee" => cf.matches_money(row.annual_fee, row.currency_scale),
        "autopay_kind" => row_str(acc, "autopay_kind")
            .is_some_and(|s| contains_ignore_case(s, needle, ascii, scratch)),
        "pay_from_account_id" => {
            cf.needle_i64.is_some() && row_i64(acc, "pay_from_account_id") == cf.needle_i64
        }
        "balance" => cf.matches_money(row.balance_minor, row.currency_scale),
        "staleness" => staleness_label(row.staleness).contains(needle),
        "utilization" => row.utilization().is_some_and(|u| {
            let pct = u * 100.0;
            format!("{pct:.1}%").contains(needle) || format!("{pct:.0}%").contains(needle)
        }),
        _ => return Err(BookError::InvalidConstraint(ConstraintKind::Validation)),
    };
    Ok(matched)
}

fn compare_account_rows(
    acc_a: &Row,
    a: &AccountRow,
    name_lower_a: &str,
    acc_b: &Row,
    b: &AccountRow,
    name_lower_b: &str,
    sort_col: &str,
) -> std::cmp::Ordering {
    match sort_col {
        "name" => name_lower_a.cmp(name_lower_b),
        "kind" => a.kind.cmp(&b.kind),
        "subtype" => a.subtype.cmp(&b.subtype),
        "institution_id" => row_i64(acc_a, "institution_id").cmp(&row_i64(acc_b, "institution_id")),
        "login_id" => a.login_id.cmp(&b.login_id),
        "currency" => a.currency.cmp(&b.currency),
        "bucket" => a.bucket.as_str().cmp(b.bucket.as_str()),
        "balance" => a.converted_balance_minor.cmp(&b.converted_balance_minor),
        "staleness" => staleness_rank(a.staleness).cmp(&staleness_rank(b.staleness)),
        "utilization" => match (a.utilization(), b.utilization()) {
            (None, None) => std::cmp::Ordering::Equal,
            (None, Some(_)) => std::cmp::Ordering::Less,
            (Some(_), None) => std::cmp::Ordering::Greater,
            (Some(ua), Some(ub)) => ua.total_cmp(&ub),
        },
        "last_checked" => a.last_checked.cmp(&b.last_checked),
        "opened_on" => a.opened_on.cmp(&b.opened_on),
        "closed_on" => a.closed_on.cmp(&b.closed_on),
        "counts_toward_net_worth" => a.counts_toward_net_worth.cmp(&b.counts_toward_net_worth),
        "notes" => a.notes.cmp(&b.notes),
        "credit_limit" => a.credit_limit.cmp(&b.credit_limit),
        "pending_amount" => a.pending_amount.cmp(&b.pending_amount),
        "annual_fee" => a.annual_fee.cmp(&b.annual_fee),
        "due_day" => a.due_day.cmp(&b.due_day),
        "statement_close_day" => a.statement_close_day.cmp(&b.statement_close_day),
        "autopay_kind" => row_str(acc_a, "autopay_kind").cmp(&row_str(acc_b, "autopay_kind")),
        "pay_from_account_id" => {
            row_i64(acc_a, "pay_from_account_id").cmp(&row_i64(acc_b, "pay_from_account_id"))
        }
        "last4" => a.last4.cmp(&b.last4),
        "version" => a.version.cmp(&b.version),
        "business" => a.business.cmp(&b.business),
        "id" => a.id.cmp(&b.id),
        _ => name_lower_a.cmp(name_lower_b),
    }
}

fn staleness_rank(s: crate::Staleness) -> u8 {
    match s {
        crate::Staleness::Unknown => 0,
        crate::Staleness::Stale => 1,
        crate::Staleness::Aging => 2,
        crate::Staleness::Fresh => 3,
    }
}

fn load_time_zone(db: &Database) -> Option<String> {
    if !db.table_names().iter().any(|name| name == "book_settings") {
        return None;
    }
    let tx = db.begin().ok()?;
    let row = tx.get_by_pk("book_settings", &Value::from(1)).ok()??;
    row_opt_str(&row, "time_zone")
}

fn build_person_detail(row: &Row) -> PersonDetail {
    PersonDetail {
        id: row_i64(row, "id").unwrap_or(0),
        legal_name: row_str_or_empty(row, "legal_name"),
        preferred_name: row_str_or_empty(row, "preferred_name"),
        kind: row_str(row, "kind").unwrap_or("adult").to_string(),
        color: row_opt_str(row, "color"),
        relationship: row_opt_str(row, "relationship"),
        has_dob: row_has_nonempty_str(row, "dob"),
        phone: row_opt_str(row, "phone"),
        email: row_opt_str(row, "email"),
        address: row_opt_str(row, "address"),
        has_tax_id: row_has_nonempty_str(row, "tax_id"),
        tax_id_kind: row_opt_str(row, "tax_id_kind"),
        archived: row_bool(row, "archived"),
    }
}

fn apply_opt_str_patch(patch: &mut Map<String, Value>, col: &str, value: Patch<String>) {
    match value {
        Patch::Keep => {}
        Patch::Clear => {
            patch.insert(col.to_string(), Value::Null);
        }
        Patch::Set(raw) => {
            patch.insert(
                col.to_string(),
                clean_opt(Some(raw)).map_or(Value::Null, Value::from),
            );
        }
    }
}

struct AccountCustomColumnContext {
    def_types: HashMap<i64, String>,
    cells: HashMap<(i64, i64), String>,
}

fn load_account_custom_column_context(
    tx: &Transaction<'_>,
    filters: &[CustomColumnFilter],
    sort_def_id: Option<i64>,
) -> Result<AccountCustomColumnContext, BookError> {
    let mut needed_defs: HashSet<i64> = HashSet::new();
    for cf in filters {
        if let CustomColumnMatch::NumberRange {
            min: Some(lo),
            max: Some(hi),
        } = cf.matcher
        {
            if lo > hi {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
        }
        needed_defs.insert(cf.def_id);
    }
    if let Some(did) = sort_def_id {
        needed_defs.insert(did);
    }

    let defs = crate::custom::list_custom_column_defs_in_txn(tx, Some("account"))?;
    let mut def_types = HashMap::with_capacity(needed_defs.len());
    for def in defs {
        if needed_defs.contains(&def.id) {
            def_types.insert(def.id, def.col_type);
        }
    }
    if def_types.len() != needed_defs.len() {
        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
    }

    let values = crate::custom::list_custom_column_values_for_defs_in_txn(tx, &needed_defs, None)?;
    let mut cells = HashMap::with_capacity(values.len());
    for v in values {
        if let Some(text) = v.value_text {
            cells.insert((v.record_id, v.column_def_id), text);
        }
    }
    Ok(AccountCustomColumnContext { def_types, cells })
}

fn matches_custom_column_filters(
    record_id: i64,
    filters: &[CustomColumnFilter],
    ctx: &AccountCustomColumnContext,
    scratch: &mut String,
) -> bool {
    for cf in filters {
        let cell = ctx.cells.get(&(record_id, cf.def_id)).map(String::as_str);
        let matched = match &cf.matcher {
            CustomColumnMatch::Contains(raw) => {
                let needle = raw.trim().to_lowercase();
                if needle.is_empty() {
                    true
                } else {
                    let is_ascii = needle.is_ascii();
                    cell.is_some_and(|v| contains_ignore_case(v, &needle, is_ascii, scratch))
                }
            }
            CustomColumnMatch::Exact(raw) => {
                let needle = raw.trim().to_lowercase();
                cell.is_some_and(|v| v.trim().to_lowercase() == needle)
            }
            CustomColumnMatch::Bool(expected) => {
                let target = if *expected { "true" } else { "false" };
                cell.is_some_and(|v| v.trim().eq_ignore_ascii_case(target))
            }
            CustomColumnMatch::Number(expected) => {
                cell.and_then(|v| v.trim().parse::<i64>().ok()) == Some(*expected)
            }
            CustomColumnMatch::NumberRange { min, max } => cell
                .and_then(|v| v.trim().parse::<i64>().ok())
                .is_some_and(|n| min.is_none_or(|lo| n >= lo) && max.is_none_or(|hi| n <= hi)),
        };
        if !matched {
            return false;
        }
    }
    true
}

fn compare_custom_column_cells(
    a: Option<&str>,
    b: Option<&str>,
    col_type: &str,
) -> std::cmp::Ordering {
    match col_type {
        "money" => {
            let pa = a.and_then(|s| s.trim().parse::<i64>().ok());
            let pb = b.and_then(|s| s.trim().parse::<i64>().ok());
            pa.cmp(&pb)
        }
        "boolean" => {
            let parse_b = |s: &str| match s.trim() {
                "true" => Some(true),
                "false" => Some(false),
                _ => None,
            };
            a.and_then(parse_b).cmp(&b.and_then(parse_b))
        }
        "date" => a.cmp(&b),
        _ => {
            let la = a.map(|s| s.to_lowercase());
            let lb = b.map(|s| s.to_lowercase());
            la.cmp(&lb)
        }
    }
}
