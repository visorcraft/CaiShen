use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

use mongreldb_kit::{Database, KitError, Row, Transaction};
use serde_json::{Map, Value};

use crate::money::{format_minor_units, parse_minor_units, split_joint, MoneyError};
use crate::passphrase::passphrase_accepted;
use crate::schema::{book_schema, migrations, PROOF_TABLE, REGISTER_NAMES};
pub use crate::schema::{proof_schema, KitSchema};
use crate::search::search_in_txn;
use crate::snapshot::{
    convert_to_reporting_indexed, is_debt_kind, load_currency_scales, load_observations,
    load_snapshot_in_txn, parse_row_date, replace_snapshot_in_txn_with_balances,
    save_imported_snapshot_in_txn, Bucket, ObservationCache, ObservationRecord, QuoteIndex,
    SnapshotDetail,
};
use crate::staleness::staleness;
use crate::time::{today_in_time_zone, Date};
pub use crate::{
    AccountRow, BalanceEdit, BookError, BookSettingsSummary, ConstraintKind, Footer, NewAccount,
    NewPerson, Observation, OwnerSummary, PersonRecord, RegisterFilter, SaveBalance, SaveOutcome,
    SearchHit, Session, SessionEdit, SortDirection, UndoOutcome,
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

fn map_open_err(err: KitError) -> BookError {
    match err {
        KitError::DatabaseLocked(_) => BookError::BookBusy,
        KitError::Integrity(_) | KitError::InvalidCredentials(_) => BookError::WrongPassphrase,
        KitError::Conflict(_) => BookError::Conflict,
        other => BookError::Other(other.to_string()),
    }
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
        reporting_currency: row
            .values
            .get("reporting_currency")
            .and_then(Value::as_str)
            .unwrap_or("USD")
            .to_string(),
        time_zone: row
            .values
            .get("time_zone")
            .and_then(Value::as_str)
            .unwrap_or("UTC")
            .to_string(),
        fresh_days: row
            .values
            .get("fresh_days")
            .and_then(Value::as_i64)
            .unwrap_or(14),
        aging_days: row
            .values
            .get("aging_days")
            .and_then(Value::as_i64)
            .unwrap_or(30),
        idle_minutes: row
            .values
            .get("idle_minutes")
            .and_then(Value::as_i64)
            .unwrap_or(5),
        include_entities: row
            .values
            .get("include_entities")
            .and_then(Value::as_bool)
            .unwrap_or(true),
    })
}

fn now_micros_i64() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_micros().min(i64::MAX as u128) as i64)
        .unwrap_or(0)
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
        let target_account_id = target_row.values.get("account_id").and_then(Value::as_i64);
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
    let id = inserted
        .values
        .get("id")
        .and_then(Value::as_i64)
        .ok_or_else(|| BookError::Other("balance_observation.id missing".to_string()))?;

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

fn apply_balance_edit_in_txn_with_hints(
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

    let current_version = acc_row
        .values
        .get("version")
        .and_then(Value::as_i64)
        .ok_or_else(|| BookError::Other("account.version missing".to_string()))?;
    if current_version != cmd.expected_version {
        return Ok(AppliedBalanceEdit {
            outcome: SaveOutcome::Conflict { current_version },
            session_edit: None,
            should_replace_today_snapshot: false,
            edit_as_of: None,
        });
    }

    let previous_last_checked = parse_row_date(&acc_row, "last_checked")?;
    let next_version = current_version
        .checked_add(1)
        .ok_or(BookError::Money(MoneyError::Overflow))?;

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
        BalanceEdit::Set { amount, as_of } => {
            let (prev_max_as_of, recorded_at) = if let Some(cache) = obs_cache {
                (
                    cache.max_as_of(cmd.account_id),
                    now_micros_i64().max(cache.max_recorded_at.saturating_add(1)),
                )
            } else {
                let existing_obs = load_observations(tx)?;
                let prev_max = existing_obs
                    .iter()
                    .filter(|obs| obs.account_id == cmd.account_id)
                    .map(|obs| obs.as_of)
                    .max();
                let max_rec = existing_obs
                    .iter()
                    .map(|obs| obs.recorded_at)
                    .max()
                    .unwrap_or(0);
                let rec = now_micros_i64().max(max_rec.saturating_add(1));
                (prev_max, rec)
            };
            let obs = insert_observation_in_txn_with_id(
                tx,
                preallocated_obs_id,
                cmd.account_id,
                amount,
                as_of,
                recorded_at,
                next_version,
                None,
            )?;

            let changes_current_as_of_today =
                as_of == today && prev_max_as_of.is_none_or(|max_d| max_d <= today);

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
        BalanceEdit::Correct {
            amount,
            as_of,
            correction_of,
        } => {
            let (prev_max_as_of, recorded_at) = if let Some(cache) = obs_cache {
                (
                    cache.max_as_of(cmd.account_id),
                    now_micros_i64().max(cache.max_recorded_at.saturating_add(1)),
                )
            } else {
                let existing_obs = load_observations(tx)?;
                let prev_max = existing_obs
                    .iter()
                    .filter(|obs| obs.account_id == cmd.account_id)
                    .map(|obs| obs.as_of)
                    .max();
                let max_rec = existing_obs
                    .iter()
                    .map(|obs| obs.recorded_at)
                    .max()
                    .unwrap_or(0);
                let rec = now_micros_i64().max(max_rec.saturating_add(1));
                (prev_max, rec)
            };
            let obs = insert_observation_in_txn_with_id(
                tx,
                preallocated_obs_id,
                cmd.account_id,
                amount,
                as_of,
                recorded_at,
                next_version,
                Some(correction_of),
            )?;

            let changes_current_as_of_today =
                as_of == today && prev_max_as_of.is_none_or(|max_d| max_d <= today);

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

pub(crate) struct AccountOwnerEntry {
    pub(crate) position: i64,
    pub(crate) person_id: i64,
    pub(crate) share_weight: i64,
}

pub(crate) type OwnersByAccount = HashMap<i64, Vec<AccountOwnerEntry>>;

pub(crate) fn load_owners_by_account(tx: &Transaction<'_>) -> Result<OwnersByAccount, BookError> {
    let rows = tx.all_rows("account_owner").map_err(map_kit_err)?;
    let mut map: OwnersByAccount = HashMap::new();
    for row in rows {
        let Some(acc_id) = row.values.get("account_id").and_then(Value::as_i64) else {
            continue;
        };
        let Some(person_id) = row.values.get("person_id").and_then(Value::as_i64) else {
            continue;
        };
        let position = row
            .values
            .get("position")
            .and_then(Value::as_i64)
            .unwrap_or(0);
        let share_weight = row
            .values
            .get("share_weight")
            .and_then(Value::as_i64)
            .unwrap_or(1);
        map.entry(acc_id).or_default().push(AccountOwnerEntry {
            position,
            person_id,
            share_weight,
        });
    }
    for owners in map.values_mut() {
        owners.sort_by_key(|o| (o.position, o.person_id));
    }
    Ok(map)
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
    let quotes = QuoteIndex::load_for_reporting(tx, &settings.reporting_currency, as_of)?;
    let owners_map = load_owners_by_account(tx)?;

    let mut people = HashMap::new();
    for row in tx.all_rows("person").map_err(map_kit_err)? {
        if let Some(id) = row.values.get("id").and_then(Value::as_i64) {
            people.insert(
                id,
                PersonDisplay {
                    preferred_name: row
                        .values
                        .get("preferred_name")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string(),
                    color: row
                        .values
                        .get("color")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned),
                },
            );
        }
    }

    let mut logins = HashMap::new();
    for row in tx.all_rows("login").map_err(map_kit_err)? {
        if let Some(id) = row.values.get("id").and_then(Value::as_i64) {
            let has_password = row
                .values
                .get("password")
                .and_then(Value::as_str)
                .is_some_and(|s| !s.is_empty());
            logins.insert(
                id,
                LoginDisplay {
                    username: row
                        .values
                        .get("username")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string(),
                    url: row
                        .values
                        .get("url")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned),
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

fn build_account_row_with_quotes(
    acc: &Row,
    ctx: &AccountRowContext,
    quotes: &QuoteIndex,
    as_of: Date,
) -> Result<AccountRow, BookError> {
    let id = acc
        .values
        .get("id")
        .and_then(Value::as_i64)
        .ok_or_else(|| BookError::Other("account.id missing".to_string()))?;
    let name = acc
        .values
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let kind = acc
        .values
        .get("kind")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let subtype = acc
        .values
        .get("subtype")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);
    let currency = acc
        .values
        .get("currency")
        .and_then(Value::as_str)
        .unwrap_or("USD")
        .to_string();
    let currency_scale = ctx.scales.get(&currency).copied().unwrap_or(2);
    let bucket_str = acc
        .values
        .get("bucket")
        .and_then(Value::as_str)
        .unwrap_or("cash");
    let bucket = Bucket::from_str_name(bucket_str)
        .ok_or_else(|| BookError::Other(format!("invalid bucket: {bucket_str}")))?;
    let business = acc
        .values
        .get("business")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let counts_toward_net_worth = if is_debt_kind(&kind) {
        true
    } else {
        acc.values
            .get("counts_toward_net_worth")
            .and_then(Value::as_bool)
            .unwrap_or(true)
    };
    let opened_on = parse_row_date(acc, "opened_on")?;
    let closed_on = parse_row_date(acc, "closed_on")?;
    let last_checked = parse_row_date(acc, "last_checked")?;
    let version = acc
        .values
        .get("version")
        .and_then(Value::as_i64)
        .unwrap_or(1);
    let last4 = acc
        .values
        .get("last4")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);
    let credit_limit = acc.values.get("credit_limit").and_then(Value::as_i64);
    let pending_amount = acc.values.get("pending_amount").and_then(Value::as_i64);
    let annual_fee = acc.values.get("annual_fee").and_then(Value::as_i64);
    let due_day = acc.values.get("due_day").and_then(Value::as_i64);
    let statement_close_day = acc.values.get("statement_close_day").and_then(Value::as_i64);
    let login_id = acc.values.get("login_id").and_then(Value::as_i64);
    let login_display = login_id.and_then(|lid| ctx.logins.get(&lid));
    let login_username = login_display.map(|l| l.username.clone());
    let login_url = login_display.and_then(|l| l.url.clone());
    let has_login_password = login_display.is_some_and(|l| l.has_password);
    let notes = acc
        .values
        .get("notes")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);
    let has_secret_note = acc
        .values
        .get("secret_note")
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty());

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

    let days_since = last_checked.map(|checked| as_of.days_since(checked));
    let row_staleness = staleness(
        balance_minor.is_some(),
        days_since,
        ctx.settings.fresh_days,
        ctx.settings.aging_days,
    );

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

/// An open, encrypted Cai Shen household book handle.
///
/// Intentionally not `Clone`: embedded mode has one writer per open directory.
pub struct Book {
    pub(crate) db: Option<Database>,
    pub(crate) book_path: std::path::PathBuf,
    time_zone: String,
    today_override: Option<Date>,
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
            if let Some(tz) = settings.values.get("time_zone").and_then(Value::as_str) {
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
                    // account recomputing today's snapshot — retry to include both balances!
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
                        let current_version = acc_row
                            .values
                            .get("version")
                            .and_then(Value::as_i64)
                            .unwrap_or(cmd.expected_version);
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

        let current_version = acc_row
            .values
            .get("version")
            .and_then(Value::as_i64)
            .ok_or_else(|| BookError::Other("account.version missing".to_string()))?;

        if current_version != expected_written_version {
            let ctx = load_row_context_with_obs(&tx, obs_before, scales, today)?;
            let current_row = build_account_row(&acc_row, &ctx, today)?;
            drop(tx);
            // Pop superseded entry once version mismatch is confirmed.
            let _ = session.pop_last_entry();
            return Ok(UndoOutcome::VersionMismatch { current_row });
        }

        let next_version = current_version
            .checked_add(1)
            .ok_or(BookError::Money(MoneyError::Overflow))?;

        let mut deleted_obs: Option<(i64, i64)> = None;
        let mut obs_after = obs_before;

        let updated_acc = match &entry {
            crate::SessionEntry::Account(edit) => {
                if let Some(obs_id) = edit.inserted_observation_id {
                    let obs_row = tx
                        .get_by_pk("balance_observation", &Value::from(obs_id))
                        .map_err(map_kit_err)?
                        .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
                    let obs_account_id =
                        obs_row.values.get("account_id").and_then(Value::as_i64);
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

        let ctx = load_row_context_with_obs(&tx, Arc::clone(&obs_after), scales, today)?;
        let restored = build_account_row(&updated_acc, &ctx, today)?;
        tx.commit().map_err(map_kit_err)?;
        session.commit_pop_and_rechain(account_id, previous_version, next_version);
        if let Some((acc_id, obs_id)) = deleted_obs {
            drop(ctx);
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
            let today_quotes =
                QuoteIndex::load_for_reporting(&tx, &ctx.settings.reporting_currency, today)?;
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
            let opened_on = parse_row_date(&acc, "opened_on")?;
            if opened_on.is_some_and(|d| d > today) {
                continue;
            }
            let closed_on = parse_row_date(&acc, "closed_on")?;
            let is_closed = closed_on.is_some_and(|closed| closed <= today);
            if is_closed {
                continue;
            }

            let row = build_account_row(&acc, &ctx, today)?;

            let counts_for_footer = !(row.business && !include_entities)
                && !(row.kind == "expected_inflow" && received_inflows.contains(&row.id));
            if counts_for_footer {
                acc_footer.accumulate(&row, &ctx, false, true, true)?;
            }

            if matches!(
                row.staleness,
                crate::Staleness::Stale | crate::Staleness::Unknown
            ) {
                rows.push(row);
            }
        }
        rows.sort_by(|a, b| (&a.name, a.id).cmp(&(&b.name, b.id)));
        let snapshot = load_snapshot_in_txn(&tx, today)?;
        Ok((rows, acc_footer.finish(), snapshot, today))
    }

    /// Returns open accounts whose balance is [`Staleness::Stale`] or [`Staleness::Unknown`] as of
    /// `today`.
    pub fn needs_review(&self, today: Date) -> Result<Vec<AccountRow>, BookError> {
        let (tx, ctx) = self.begin_read_with_row_context(today)?;
        let accounts = tx.all_rows("account").map_err(map_kit_err)?;

        let mut rows = Vec::new();
        for acc in accounts {
            let opened_on = parse_row_date(&acc, "opened_on")?;
            if opened_on.is_some_and(|d| d > today) {
                continue;
            }
            let closed_on = parse_row_date(&acc, "closed_on")?;
            if closed_on.is_some_and(|closed| closed <= today) {
                continue;
            }
            let row = build_account_row(&acc, &ctx, today)?;
            if matches!(
                row.staleness,
                crate::Staleness::Stale | crate::Staleness::Unknown
            ) {
                rows.push(row);
            }
        }
        rows.sort_by(|a, b| (&a.name, a.id).cmp(&(&b.name, b.id)));
        Ok(rows)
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
        })
    }

    /// Returns the decimal scale for `currency_code` from the cached `currency` map.
    pub fn currency_scale(&self, currency_code: &str) -> Result<u32, BookError> {
        let scales = self.cached_currency_scales()?;
        scales
            .get(currency_code)
            .copied()
            .ok_or_else(|| BookError::Other(format!("unknown currency: {currency_code}")))
    }

    /// Lists all non-secret person rows sorted by preferred name, then id.
    pub fn list_people(&self) -> Result<Vec<PersonRecord>, BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let tx = db.begin().map_err(map_kit_err)?;
        let mut people: Vec<PersonRecord> = tx
            .all_rows("person")
            .map_err(map_kit_err)?
            .into_iter()
            .map(|row| PersonRecord {
                id: row.values.get("id").and_then(Value::as_i64).unwrap_or(0),
                legal_name: row
                    .values
                    .get("legal_name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
                preferred_name: row
                    .values
                    .get("preferred_name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
                kind: row
                    .values
                    .get("kind")
                    .and_then(Value::as_str)
                    .unwrap_or("adult")
                    .to_string(),
                color: row
                    .values
                    .get("color")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                relationship: row
                    .values
                    .get("relationship")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                archived: row
                    .values
                    .get("archived")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
            })
            .collect();
        people.sort_by_cached_key(|p| (p.preferred_name.to_lowercase(), p.id));
        Ok(people)
    }

    /// Inserts a new person row and returns its non-secret summary.
    pub fn create_person(&mut self, req: NewPerson) -> Result<PersonRecord, BookError> {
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
        let id = inserted
            .values
            .get("id")
            .and_then(Value::as_i64)
            .ok_or_else(|| BookError::Other("person.id missing".to_string()))?;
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

    /// Reads a single account row by id as of `as_of`.
    pub fn get_account_row(&self, account_id: i64, as_of: Date) -> Result<AccountRow, BookError> {
        let (tx, ctx) = self.begin_read_with_row_context(as_of)?;
        let acc = tx
            .get_by_pk("account", &Value::from(account_id))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;
        build_account_row(&acc, &ctx, as_of)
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
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        if req.name.trim().is_empty() {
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

        // Verify all owners exist and check whether any owner is an entity.
        let mut any_entity_owner = false;
        for &pid in &owner_ids {
            let person = tx
                .get_by_pk("person", &Value::from(pid))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
            if person.values.get("kind").and_then(Value::as_str) == Some("entity") {
                any_entity_owner = true;
            }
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
        let login_username = req
            .login_username
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);

        let (institution_id, login_id) = if login_url.is_some() || login_username.is_some() {
            let mut inst_row = Map::new();
            inst_row.insert("name".to_string(), Value::from(req.name.trim().to_string()));
            let inst = tx.insert("institution", inst_row).map_err(map_kit_err)?;
            let inst_id = inst
                .values
                .get("id")
                .and_then(Value::as_i64)
                .ok_or_else(|| BookError::Other("institution.id missing".to_string()))?;

            let mut login_row = Map::new();
            login_row.insert("institution_id".to_string(), Value::from(inst_id));
            login_row.insert("person_id".to_string(), Value::from(req.primary_owner_id));
            login_row.insert(
                "username".to_string(),
                Value::from(login_username.unwrap_or_default()),
            );
            login_row.insert("password".to_string(), Value::Null);
            login_row.insert(
                "url".to_string(),
                login_url.map_or(Value::Null, Value::from),
            );
            login_row.insert("last4".to_string(), Value::Null);
            let login = tx.insert("login", login_row).map_err(map_kit_err)?;
            let lid = login
                .values
                .get("id")
                .and_then(Value::as_i64)
                .ok_or_else(|| BookError::Other("login.id missing".to_string()))?;
            (Some(inst_id), Some(lid))
        } else {
            (None, None)
        };

        let mut acc_row = Map::new();
        acc_row.insert("name".to_string(), Value::from(req.name.trim().to_string()));
        acc_row.insert("kind".to_string(), Value::from(req.kind.clone()));
        acc_row.insert(
            "subtype".to_string(),
            req.subtype
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map_or(Value::Null, Value::from),
        );
        acc_row.insert(
            "institution_id".to_string(),
            institution_id.map_or(Value::Null, Value::from),
        );
        acc_row.insert(
            "login_id".to_string(),
            login_id.map_or(Value::Null, Value::from),
        );
        acc_row.insert("currency".to_string(), Value::from(req.currency.clone()));
        acc_row.insert("opened_on".to_string(), Value::from(today.to_string()));
        acc_row.insert("closed_on".to_string(), Value::Null);
        acc_row.insert("last_checked".to_string(), Value::Null);
        acc_row.insert("counts_toward_net_worth".to_string(), Value::from(true));
        acc_row.insert("bucket".to_string(), Value::from(bucket.as_str()));
        acc_row.insert("business".to_string(), Value::from(business));
        acc_row.insert(
            "notes".to_string(),
            req.notes
                .as_deref()
                .filter(|s| !s.is_empty())
                .map_or(Value::Null, Value::from),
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
            req.last4
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map_or(Value::Null, Value::from),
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
        let acc_id = inserted
            .values
            .get("id")
            .and_then(Value::as_i64)
            .ok_or_else(|| BookError::Other("account.id missing".to_string()))?;

        for (pos, pid) in owner_ids.into_iter().enumerate() {
            let mut owner_row = Map::new();
            owner_row.insert("account_id".to_string(), Value::from(acc_id));
            owner_row.insert("person_id".to_string(), Value::from(pid));
            owner_row.insert("position".to_string(), Value::from(pos as i64));
            owner_row.insert("share_weight".to_string(), Value::from(1));
            tx.insert("account_owner", owner_row).map_err(map_kit_err)?;
        }

        let obs = self.cached_observations_in_exclusive_tx(&tx)?;
        let scales = self.cached_currency_scales_in_txn(&tx)?;
        let ctx = load_row_context_with_obs(&tx, obs, scales, today)?;
        let row = build_account_row(&inserted, &ctx, today)?;
        tx.commit().map_err(map_kit_err)?;
        Ok(row)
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
            _ => return Err(BookError::InvalidConstraint(ConstraintKind::Validation)),
        };

        let tx = db.begin().map_err(map_kit_err)?;
        let row = tx
            .get_by_pk(table, &Value::from(id))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other(format!("{table} {id} not found")))?;
        Ok(row
            .values
            .get(col)
            .and_then(Value::as_str)
            .map(ToOwned::to_owned))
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
        let notes = row
            .values
            .get("notes")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        let secret_note = row
            .values
            .get("secret_note")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        Ok((notes, secret_note))
    }

    /// Moves `account.secret_note` into ordinary `account.notes`, clears `secret_note`, and bumps
    /// `version` so the moved text becomes findable by search (`SPEC.md` section 17).
    pub fn move_secret_note_to_notes(
        &mut self,
        account_id: i64,
        session: Option<&Session>,
    ) -> Result<(), BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let mut tx = db.begin().map_err(map_kit_err)?;
        let row = tx
            .get_by_pk("account", &Value::from(account_id))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;

        let prev_secret = row
            .values
            .get("secret_note")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        let Some(secret_text) = prev_secret.clone() else {
            return Ok(());
        };
        let prev_notes = row
            .values
            .get("notes")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        let prev_version = row
            .values
            .get("version")
            .and_then(Value::as_i64)
            .unwrap_or(1);
        let prev_last_checked = parse_row_date(&row, "last_checked")?;
        let next_version = prev_version
            .checked_add(1)
            .ok_or(BookError::Money(MoneyError::Overflow))?;

        let combined_notes = match prev_notes.as_deref() {
            Some(existing) if !existing.is_empty() => format!("{existing}\n{secret_text}"),
            _ => secret_text,
        };

        let mut patch = Map::new();
        patch.insert("notes".to_string(), Value::from(combined_notes));
        patch.insert("secret_note".to_string(), Value::Null);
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
                previous_notes: Some(prev_notes),
                previous_secret_note: Some(prev_secret),
            });
        }
        Ok(())
    }

    /// Deletes `account.secret_note` and bumps `version`.
    pub fn delete_secret_note(
        &mut self,
        account_id: i64,
        session: Option<&Session>,
    ) -> Result<(), BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let mut tx = db.begin().map_err(map_kit_err)?;
        let row = tx
            .get_by_pk("account", &Value::from(account_id))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;

        let prev_secret = row
            .values
            .get("secret_note")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        let prev_version = row
            .values
            .get("version")
            .and_then(Value::as_i64)
            .unwrap_or(1);
        let prev_last_checked = parse_row_date(&row, "last_checked")?;
        let next_version = prev_version
            .checked_add(1)
            .ok_or(BookError::Money(MoneyError::Overflow))?;

        let mut patch = Map::new();
        patch.insert("secret_note".to_string(), Value::Null);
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
                previous_notes: None,
                previous_secret_note: Some(prev_secret),
            });
        }
        Ok(())
    }

    /// Updates or clears ordinary `account.notes` and bumps `version`.
    pub fn update_account_notes(
        &mut self,
        account_id: i64,
        notes: Option<&str>,
        session: Option<&Session>,
    ) -> Result<(), BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let mut tx = db.begin().map_err(map_kit_err)?;
        let row = tx
            .get_by_pk("account", &Value::from(account_id))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;

        let prev_notes = row
            .values
            .get("notes")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        let prev_version = row
            .values
            .get("version")
            .and_then(Value::as_i64)
            .unwrap_or(1);
        let prev_last_checked = parse_row_date(&row, "last_checked")?;
        let next_version = prev_version
            .checked_add(1)
            .ok_or(BookError::Money(MoneyError::Overflow))?;

        let mut patch = Map::new();
        patch.insert(
            "notes".to_string(),
            notes.map_or(Value::Null, Value::from),
        );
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
                previous_notes: Some(prev_notes),
                previous_secret_note: None,
            });
        }
        Ok(())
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
        rows.sort_by_key(|row| row.values.get("id").and_then(Value::as_i64).unwrap_or(0));
        let latest = rows
            .pop()
            .ok_or_else(|| BookError::Other("no proof note found".to_string()))?;
        latest
            .values
            .get("note")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
            .ok_or_else(|| BookError::Other("proof note column missing".to_string()))
    }
}

fn replay_from_row(row: &Row) -> Result<SaveOutcome, BookError> {
    let raw = row
        .values
        .get("result_json")
        .and_then(Value::as_str)
        .ok_or_else(|| BookError::Other("idempotency_key.result_json missing".to_string()))?;
    let stored: SaveOutcome =
        serde_json::from_str(raw).map_err(|e| BookError::Other(e.to_string()))?;
    Ok(match stored {
        SaveOutcome::Applied(obs) | SaveOutcome::Replay(obs) => SaveOutcome::Replay(obs),
        SaveOutcome::Confirmed => SaveOutcome::Confirmed,
        SaveOutcome::Conflict { current_version } => SaveOutcome::Conflict { current_version },
    })
}

fn matches_money_filter(opt_minor: Option<i64>, scale: u32, needle: &str) -> bool {
    let Some(minor) = opt_minor else {
        return false;
    };
    if minor.to_string() == needle {
        return true;
    }
    let formatted = format_minor_units(minor, scale);
    if formatted.contains(needle) {
        return true;
    }
    let cleaned: String = needle
        .trim_start_matches(['$', '€', '£', '¥', '฿'])
        .trim_end_matches(['$', '€', '£', '¥', '฿'])
        .replace([',', ' '], "");
    parse_minor_units(&cleaned, scale).ok() == Some(minor)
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
        field_matches: bool,
        person_matches: bool,
    ) -> Result<(), BookError> {
        // Per SPEC.md sections 6 & 8: closed non-debt accounts and closed debt with zero
        // balance leave totals even when `include_closed: true`. Closed debt with a known
        // non-zero balance still counts; closed debt with an unknown balance (or missing
        // quote on a known non-zero balance) counts as excluded.
        let closed_leaves_totals =
            is_closed && (!is_debt_kind(&row.kind) || row.balance_minor == Some(0));

        // Unfiltered household total counts every eligible account in this register once
        // (before person or column filters).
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

        if !field_matches || !person_matches {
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
                        let owners = ctx.owners_map.get(&row.id).expect("filtered owner exists");
                        let weights: Vec<i64> = owners.iter().map(|o| o.share_weight).collect();
                        let parts = split_joint(converted, &weights)?;
                        if let Some(idx) = owners.iter().position(|o| o.person_id == pid) {
                            self.person_share_total = self
                                .person_share_total
                                .checked_add(parts[idx])
                                .ok_or(MoneyError::Overflow)?;
                        }
                    }
                }
                None => {
                    self.visible_excluded_count += 1;
                }
            }
        }

        if row.kind == "credit_card" && !is_closed {
            if let Some(converted_bal) = row.converted_balance_minor {
                self.open_card_balance_total_minor = self
                    .open_card_balance_total_minor
                    .checked_add(converted_bal)
                    .ok_or(MoneyError::Overflow)?;
            }
            if let Some(limit) = row.credit_limit {
                if let Some((converted, _)) = convert_to_reporting_indexed(
                    limit,
                    &row.currency,
                    &ctx.settings.reporting_currency,
                    &ctx.scales,
                    &ctx.quotes,
                )? {
                    self.credit_limit_total_minor = self
                        .credit_limit_total_minor
                        .checked_add(converted)
                        .ok_or(MoneyError::Overflow)?;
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

    let needle_lower = match (filter.filter_field.as_deref(), filter.filter_value.as_deref()) {
        (Some(_), Some(raw_val)) => {
            let n = raw_val.trim().to_lowercase();
            if n.is_empty() {
                None
            } else {
                Some(n)
            }
        }
        _ => None,
    };
    let needle_is_ascii = needle_lower.as_deref().is_some_and(str::is_ascii);
    let mut lower_buf = String::new();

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
        if is_closed && !filter.include_closed {
            continue;
        }
        let business = acc
            .values
            .get("business")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        if business && !include_entities {
            continue;
        }
        let kind = acc
            .values
            .get("kind")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if let Some(ref kinds) = filter.kinds {
            if !kinds.iter().any(|k| k == kind) {
                continue;
            }
        }
        if let Some(filter_bucket) = filter.bucket {
            let bucket_str = acc
                .values
                .get("bucket")
                .and_then(Value::as_str)
                .unwrap_or("cash");
            let bucket = Bucket::from_str_name(bucket_str)
                .ok_or_else(|| BookError::Other(format!("invalid bucket: {bucket_str}")))?;
            if bucket != filter_bucket {
                continue;
            }
        }
        if !want_footer {
            if let Some(pid) = filter.person_id {
                let id = acc
                    .values
                    .get("id")
                    .and_then(Value::as_i64)
                    .ok_or_else(|| BookError::Other("account.id missing".to_string()))?;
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
        let field_matches = matches_field_filter_prelower(
            &acc,
            &row,
            filter.filter_field.as_deref(),
            needle_lower.as_deref(),
            needle_is_ascii,
            &mut lower_buf,
        )?;

        if want_footer && !(row.kind == "expected_inflow" && received_inflows.contains(&row.id)) {
            footer_acc.accumulate(&row, ctx, is_closed, field_matches, person_matches)?;
        }

        if want_rows && person_matches && field_matches {
            let name_lower = row.name.to_lowercase();
            pairs.push((acc, row, name_lower));
        }
    }

    let rows = if want_rows {
        let sort_col = filter.sort_by.as_deref().unwrap_or("name");
        let desc = filter.sort_dir == SortDirection::Desc;
        pairs.sort_by(|(acc_a, a, name_a), (acc_b, b, name_b)| {
            let ord = compare_account_rows(acc_a, a, name_a, acc_b, b, name_b, sort_col);
            let directed = if desc { ord.reverse() } else { ord };
            directed
                .then_with(|| name_a.cmp(name_b))
                .then_with(|| a.id.cmp(&b.id))
        });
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

fn matches_field_filter_prelower(
    acc: &Row,
    row: &AccountRow,
    field: Option<&str>,
    needle: Option<&str>,
    needle_is_ascii: bool,
    scratch: &mut String,
) -> Result<bool, BookError> {
    let (Some(field), Some(needle)) = (field, needle) else {
        return Ok(true);
    };
    let matched = match field {
        "id" => row.id.to_string() == needle,
        "name" => contains_ignore_case(&row.name, needle, needle_is_ascii, scratch),
        "kind" => contains_ignore_case(&row.kind, needle, needle_is_ascii, scratch),
        "subtype" => row
            .subtype
            .as_deref()
            .is_some_and(|s| contains_ignore_case(s, needle, needle_is_ascii, scratch)),
        "institution_id" => acc
            .values
            .get("institution_id")
            .and_then(Value::as_i64)
            .is_some_and(|v| v.to_string() == needle),
        "login_id" => row.login_id.is_some_and(|v| v.to_string() == needle),
        "currency" => contains_ignore_case(&row.currency, needle, needle_is_ascii, scratch),
        "opened_on" => row
            .opened_on
            .is_some_and(|d| d.to_string().contains(needle)),
        "closed_on" => row
            .closed_on
            .is_some_and(|d| d.to_string().contains(needle)),
        "last_checked" => row
            .last_checked
            .is_some_and(|d| d.to_string().contains(needle)),
        "counts_toward_net_worth" => row.counts_toward_net_worth.to_string() == needle,
        "bucket" => row.bucket.as_str().contains(needle),
        "business" => row.business.to_string() == needle,
        "notes" => row
            .notes
            .as_deref()
            .is_some_and(|s| contains_ignore_case(s, needle, needle_is_ascii, scratch)),
        "version" => row.version.to_string() == needle,
        "last4" => row
            .last4
            .as_deref()
            .is_some_and(|s| contains_ignore_case(s, needle, needle_is_ascii, scratch)),
        "due_day" => row.due_day.is_some_and(|v| v.to_string() == needle),
        "statement_close_day" => row
            .statement_close_day
            .is_some_and(|v| v.to_string() == needle),
        "credit_limit" => matches_money_filter(row.credit_limit, row.currency_scale, needle),
        "pending_amount" => matches_money_filter(row.pending_amount, row.currency_scale, needle),
        "annual_fee" => matches_money_filter(row.annual_fee, row.currency_scale, needle),
        "autopay_kind" => acc
            .values
            .get("autopay_kind")
            .and_then(Value::as_str)
            .is_some_and(|s| contains_ignore_case(s, needle, needle_is_ascii, scratch)),
        "pay_from_account_id" => acc
            .values
            .get("pay_from_account_id")
            .and_then(Value::as_i64)
            .is_some_and(|v| v.to_string() == needle),
        "balance" => matches_money_filter(row.balance_minor, row.currency_scale, needle),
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
        "institution_id" => acc_a
            .values
            .get("institution_id")
            .and_then(Value::as_i64)
            .cmp(&acc_b.values.get("institution_id").and_then(Value::as_i64)),
        "login_id" => a.login_id.cmp(&b.login_id),
        "currency" => a.currency.cmp(&b.currency),
        "bucket" => a.bucket.as_str().cmp(b.bucket.as_str()),
        "balance" => a.converted_balance_minor.cmp(&b.converted_balance_minor),
        "staleness" => staleness_rank(a.staleness).cmp(&staleness_rank(b.staleness)),
        "utilization" => a
            .utilization()
            .unwrap_or(-1.0)
            .total_cmp(&b.utilization().unwrap_or(-1.0)),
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
        "autopay_kind" => acc_a
            .values
            .get("autopay_kind")
            .and_then(Value::as_str)
            .cmp(&acc_b.values.get("autopay_kind").and_then(Value::as_str)),
        "pay_from_account_id" => acc_a
            .values
            .get("pay_from_account_id")
            .and_then(Value::as_i64)
            .cmp(&acc_b.values.get("pay_from_account_id").and_then(Value::as_i64)),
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
    row.values
        .get("time_zone")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned)
}
