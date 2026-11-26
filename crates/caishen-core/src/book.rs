use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use mongreldb_kit::{Database, KitError, Row, Transaction};
use serde_json::{Map, Value};

use crate::money::{split_joint, MoneyError};
use crate::passphrase::passphrase_accepted;
use crate::schema::{book_schema, migrations, PROOF_TABLE, REGISTER_NAMES};
pub use crate::schema::{proof_schema, KitSchema};
use crate::search::search_in_txn;
use crate::snapshot::{
    convert_to_reporting, is_debt_kind, latest_balance_as_of, load_currency_scales,
    load_observations, load_quotes, load_snapshot_in_txn, parse_row_date, replace_snapshot_in_txn,
    save_imported_snapshot_in_txn, Bucket, SnapshotDetail,
};
use crate::staleness::staleness;
use crate::time::{today_in_time_zone, Date};
pub use crate::{
    AccountRow, BalanceEdit, BookError, ConstraintKind, Footer, Observation, RegisterFilter,
    SaveBalance, SaveOutcome, SearchHit, Session, SessionEdit, UndoOutcome,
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

struct BookSettings {
    reporting_currency: String,
    fresh_days: i64,
    aging_days: i64,
    include_entities: bool,
}

fn load_settings_in_txn(tx: &Transaction<'_>) -> Result<BookSettings, BookError> {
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
        include_entities: row
            .values
            .get("include_entities")
            .and_then(Value::as_bool)
            .unwrap_or(true),
    })
}

fn next_recorded_at(tx: &Transaction<'_>) -> Result<i64, BookError> {
    let now_micros = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_micros().min(i64::MAX as u128) as i64)
        .unwrap_or(0);
    let max_existing = tx
        .all_rows("balance_observation")
        .map_err(map_kit_err)?
        .into_iter()
        .filter_map(|row| row.values.get("recorded_at").and_then(Value::as_i64))
        .max()
        .unwrap_or(0);
    Ok(now_micros.max(max_existing.saturating_add(1)))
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
    let mut row = Map::new();
    row.insert("account_id".to_string(), Value::from(account_id));
    row.insert(
        "amount".to_string(),
        amount.map_or(Value::Null, Value::from),
    );
    row.insert("as_of".to_string(), Value::from(as_of.to_string()));
    row.insert("recorded_at".to_string(), Value::from(recorded_at));
    row.insert("source".to_string(), Value::from("manual"));
    row.insert("correction_of".to_string(), Value::Null);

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
            let existing_obs = load_observations(tx)?;
            let prev_max_as_of = existing_obs
                .iter()
                .filter(|obs| obs.account_id == cmd.account_id)
                .map(|obs| obs.as_of)
                .max();
            let recorded_at = next_recorded_at(tx)?;
            let obs = insert_observation_in_txn(
                tx,
                cmd.account_id,
                amount,
                as_of,
                recorded_at,
                next_version,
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

struct AccountOwnerEntry {
    position: i64,
    person_id: i64,
    share_weight: i64,
}

type OwnersByAccount = HashMap<i64, Vec<AccountOwnerEntry>>;

fn load_owners_by_account(tx: &Transaction<'_>) -> Result<OwnersByAccount, BookError> {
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

fn build_account_row(
    acc: &Row,
    settings: &BookSettings,
    scales: &HashMap<String, u32>,
    observations: &[crate::snapshot::ObservationRecord],
    quotes: &[crate::snapshot::QuoteRecord],
    owners_map: &OwnersByAccount,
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

    let balance_minor = latest_balance_as_of(observations, id, as_of);
    let converted_balance_minor = match balance_minor {
        None => None,
        Some(native) => convert_to_reporting(
            native,
            &currency,
            &settings.reporting_currency,
            scales,
            quotes,
            as_of,
        )?
        .map(|(converted, _)| converted),
    };

    let days_since = last_checked.map(|checked| as_of.days_since(checked));
    let row_staleness = staleness(
        balance_minor.is_some(),
        days_since,
        settings.fresh_days,
        settings.aging_days,
    );

    let owner_ids: Vec<i64> = owners_map
        .get(&id)
        .map(|list| list.iter().map(|o| o.person_id).collect())
        .unwrap_or_default();
    let is_joint = owner_ids.len() > 1;

    Ok(AccountRow {
        id,
        name,
        kind,
        subtype,
        currency,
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
        owner_ids,
        is_joint,
    })
}

/// An open, encrypted Cai Shen household book handle.
///
/// Intentionally not `Clone`: embedded mode has one writer per open directory.
pub struct Book {
    db: Option<Database>,
    time_zone: String,
    today_override: Option<Date>,
    fail_after_observation_insert: bool,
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
            time_zone: time_zone.to_string(),
            today_override: None,
            fail_after_observation_insert: false,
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
            time_zone,
            today_override: None,
            fail_after_observation_insert: false,
        })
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

        tx.commit().map_err(map_kit_err)
    }

    /// Updates `book_settings.include_entities` (used by live views and computed snapshots).
    pub fn set_include_entities(&mut self, include: bool) -> Result<(), BookError> {
        self.run_txn(|tx| {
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

    /// Runs a write closure inside one Kit transaction and commits atomically.
    pub fn run_txn<T, F>(&mut self, f: F) -> Result<T, BookError>
    where
        F: FnOnce(&mut Transaction<'_>) -> mongreldb_kit::Result<T>,
    {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let mut tx = db.begin().map_err(map_kit_err)?;
        let output = f(&mut tx).map_err(map_kit_err)?;
        tx.commit().map_err(map_kit_err)?;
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
        let (outcome, _) = self.save_balance_internal(cmd)?;
        Ok(outcome)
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
        &mut self,
        cmd: SaveBalance,
    ) -> Result<(SaveOutcome, Option<SessionEdit>), BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let today = self.today()?;
        let key_str = cmd.idempotency_key.to_string();

        let mut tx = db.begin().map_err(map_kit_err)?;

        // Idempotency replay check before applying mutations.
        if let Some(existing) = tx
            .get_by_pk("idempotency_key", &Value::from(key_str.as_str()))
            .map_err(map_kit_err)?
        {
            return Ok((replay_from_row(&existing)?, None));
        }

        let settings = load_settings_in_txn(&tx)?;
        let applied = apply_balance_edit_in_txn(&mut tx, &cmd, today)?;
        if matches!(applied.outcome, SaveOutcome::Conflict { .. }) {
            // Roll back on optimistic version conflict.
            drop(tx);
            return Ok((applied.outcome, None));
        }

        if self.fail_after_observation_insert {
            drop(tx);
            return Err(BookError::Other(
                "injected failure after observation insert".to_string(),
            ));
        }

        if applied.should_replace_today_snapshot {
            replace_snapshot_in_txn(
                &mut tx,
                today,
                settings.include_entities,
                false,
                today,
                applied.edit_as_of.unwrap_or(today),
            )?;
        }

        let result_json = serde_json::to_string(&applied.outcome)
            .map_err(|e| BookError::Other(e.to_string()))?;
        let mut idem_row = Map::new();
        idem_row.insert("key".to_string(), Value::from(key_str.as_str()));
        idem_row.insert("result_json".to_string(), Value::from(result_json));
        match tx.insert("idempotency_key", idem_row) {
            Ok(_) => {}
            Err(KitError::Duplicate(_)) => {
                drop(tx);
                let replay_tx = db.begin().map_err(map_kit_err)?;
                if let Some(existing) = replay_tx
                    .get_by_pk("idempotency_key", &Value::from(key_str.as_str()))
                    .map_err(map_kit_err)?
                {
                    return Ok((replay_from_row(&existing)?, None));
                }
                return Err(BookError::Conflict);
            }
            Err(other) => return Err(map_kit_err(other)),
        }

        match tx.commit() {
            Ok(()) => Ok((applied.outcome, applied.session_edit)),
            Err(KitError::Duplicate(_) | KitError::Conflict(_)) => {
                let replay_tx = db.begin().map_err(map_kit_err)?;
                if let Some(existing) = replay_tx
                    .get_by_pk("idempotency_key", &Value::from(key_str.as_str()))
                    .map_err(map_kit_err)?
                {
                    return Ok((replay_from_row(&existing)?, None));
                }
                Err(BookError::Conflict)
            }
            Err(other) => Err(map_kit_err(other)),
        }
    }

    /// Undoes the most recent edit in `session` if the account's current version still matches the
    /// version written by this session. Otherwise refuses and returns the refreshed current row.
    pub fn undo_last(&mut self, session: &Session) -> Result<UndoOutcome, BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let today = self.today()?;
        let Some(edit) = session.pop_last() else {
            return Ok(UndoOutcome::Empty);
        };

        let mut tx = db.begin().map_err(map_kit_err)?;
        let settings = load_settings_in_txn(&tx)?;
        let acc_row = tx
            .get_by_pk("account", &Value::from(edit.account_id))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other(format!("account {} not found", edit.account_id)))?;

        let current_version = acc_row
            .values
            .get("version")
            .and_then(Value::as_i64)
            .ok_or_else(|| BookError::Other("account.version missing".to_string()))?;

        if current_version != edit.written_version {
            let scales = load_currency_scales(&tx)?;
            let observations = load_observations(&tx)?;
            let quotes = load_quotes(&tx)?;
            let owners = load_owners_by_account(&tx)?;
            let current_row = build_account_row(
                &acc_row,
                &settings,
                &scales,
                &observations,
                &quotes,
                &owners,
                today,
            )?;
            drop(tx);
            return Ok(UndoOutcome::VersionMismatch { current_row });
        }

        if let Some(obs_id) = edit.inserted_observation_id {
            tx.delete("balance_observation", &Value::from(obs_id))
                .map_err(map_kit_err)?;
        }

        let mut patch = Map::new();
        patch.insert("version".to_string(), Value::from(edit.previous_version));
        patch.insert(
            "last_checked".to_string(),
            edit.previous_last_checked
                .map_or(Value::Null, |d| Value::from(d.to_string())),
        );
        if let Some(prev_notes) = edit.previous_notes {
            patch.insert(
                "notes".to_string(),
                prev_notes.map_or(Value::Null, Value::from),
            );
        }
        if let Some(prev_secret_note) = edit.previous_secret_note {
            patch.insert(
                "secret_note".to_string(),
                prev_secret_note.map_or(Value::Null, Value::from),
            );
        }
        let updated_acc = tx
            .update("account", &Value::from(edit.account_id), patch)
            .map_err(map_kit_err)?;

        if edit.edit_as_of == Some(today) {
            replace_snapshot_in_txn(&mut tx, today, settings.include_entities, false, today, today)?;
        }

        let scales = load_currency_scales(&tx)?;
        let observations = load_observations(&tx)?;
        let quotes = load_quotes(&tx)?;
        let owners = load_owners_by_account(&tx)?;
        let restored = build_account_row(
            &updated_acc,
            &settings,
            &scales,
            &observations,
            &quotes,
            &owners,
            today,
        )?;
        tx.commit().map_err(map_kit_err)?;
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
        let detail = replace_snapshot_in_txn(
            &mut tx,
            as_of,
            settings.include_entities,
            true,
            today,
            as_of,
        )?
        .ok_or_else(|| BookError::Other("explicit revise unexpectedly kept frozen".to_string()))?;
        tx.commit().map_err(map_kit_err)?;
        Ok(detail)
    }

    /// Computes register footer totals for `filter`.
    pub fn footer(&self, filter: RegisterFilter) -> Result<Footer, BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        filter.validate("account")?;
        let today = self.today()?;
        let as_of = filter.as_of.unwrap_or(today);
        let tx = db.begin().map_err(map_kit_err)?;
        let settings = load_settings_in_txn(&tx)?;
        let include_entities = filter.include_entities.unwrap_or(settings.include_entities);
        let scales = load_currency_scales(&tx)?;
        let observations = load_observations(&tx)?;
        let quotes = load_quotes(&tx)?;
        let owners_map = load_owners_by_account(&tx)?;
        let accounts = tx.all_rows("account").map_err(map_kit_err)?;

        let mut visible_total_minor = 0i64;
        let mut person_share_total = 0i64;
        let mut household_total_minor = 0i64;
        let mut visible_excluded_count = 0usize;
        let mut household_excluded_count = 0usize;
        let mut credit_limit_total_minor = 0i64;
        let mut pending_total_minor = 0i64;
        let mut annual_fee_total_minor = 0i64;

        for acc in accounts {
            let row = build_account_row(
                &acc,
                &settings,
                &scales,
                &observations,
                &quotes,
                &owners_map,
                as_of,
            )?;

            if let Some(opened_on) = row.opened_on {
                if opened_on > as_of {
                    continue;
                }
            }
            let is_closed = row.closed_on.is_some_and(|closed| closed <= as_of);
            if is_closed && !filter.include_closed {
                continue;
            }
            if row.business && !include_entities {
                continue;
            }
            if let Some(ref kinds) = filter.kinds {
                if !kinds.iter().any(|k| k == &row.kind) {
                    continue;
                }
            }
            if let Some(bucket) = filter.bucket {
                if row.bucket != bucket {
                    continue;
                }
            }

            // Unfiltered-by-person household total counts every matching account once.
            match row.converted_balance_minor {
                Some(converted) => {
                    household_total_minor = household_total_minor
                        .checked_add(converted)
                        .ok_or(MoneyError::Overflow)?;
                }
                None => {
                    household_excluded_count += 1;
                }
            }

            // Apply person filter for visible totals and attributed share.
            if let Some(pid) = filter.person_id {
                if !row.owner_ids.contains(&pid) {
                    continue;
                }
            }

            match row.converted_balance_minor {
                Some(converted) => {
                    visible_total_minor = visible_total_minor
                        .checked_add(converted)
                        .ok_or(MoneyError::Overflow)?;
                    if let Some(pid) = filter.person_id {
                        let owners = owners_map.get(&row.id).expect("filtered owner exists");
                        let weights: Vec<i64> = owners.iter().map(|o| o.share_weight).collect();
                        let parts = split_joint(converted, &weights)?;
                        if let Some(idx) = owners.iter().position(|o| o.person_id == pid)
                        {
                            person_share_total = person_share_total
                                .checked_add(parts[idx])
                                .ok_or(MoneyError::Overflow)?;
                        }
                    }
                }
                None => {
                    visible_excluded_count += 1;
                }
            }

            if row.kind == "credit_card" && !is_closed {
                if let Some(limit) = row.credit_limit {
                    if let Some((converted, _)) = convert_to_reporting(
                        limit,
                        &row.currency,
                        &settings.reporting_currency,
                        &scales,
                        &quotes,
                        as_of,
                    )? {
                        credit_limit_total_minor = credit_limit_total_minor
                            .checked_add(converted)
                            .ok_or(MoneyError::Overflow)?;
                    }
                }
                if let Some(pending) = row.pending_amount {
                    if let Some((converted, _)) = convert_to_reporting(
                        pending,
                        &row.currency,
                        &settings.reporting_currency,
                        &scales,
                        &quotes,
                        as_of,
                    )? {
                        pending_total_minor = pending_total_minor
                            .checked_add(converted)
                            .ok_or(MoneyError::Overflow)?;
                    }
                }
                if let Some(fee) = row.annual_fee {
                    if let Some((converted, _)) = convert_to_reporting(
                        fee,
                        &row.currency,
                        &settings.reporting_currency,
                        &scales,
                        &quotes,
                        as_of,
                    )? {
                        annual_fee_total_minor = annual_fee_total_minor
                            .checked_add(converted)
                            .ok_or(MoneyError::Overflow)?;
                    }
                }
            }
        }

        Ok(Footer {
            visible_total_minor,
            person_share_minor: filter.person_id.map(|_| person_share_total),
            household_total_minor,
            visible_excluded_count,
            household_excluded_count,
            credit_limit_total_minor,
            pending_total_minor,
            annual_fee_total_minor,
        })
    }

    /// Returns open accounts whose balance is [`Staleness::Stale`] or [`Staleness::Unknown`] as of
    /// `today`.
    pub fn needs_review(&self, today: Date) -> Result<Vec<AccountRow>, BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let tx = db.begin().map_err(map_kit_err)?;
        let settings = load_settings_in_txn(&tx)?;
        let scales = load_currency_scales(&tx)?;
        let observations = load_observations(&tx)?;
        let quotes = load_quotes(&tx)?;
        let owners_map = load_owners_by_account(&tx)?;
        let accounts = tx.all_rows("account").map_err(map_kit_err)?;

        let mut rows = Vec::new();
        for acc in accounts {
            let row = build_account_row(
                &acc,
                &settings,
                &scales,
                &observations,
                &quotes,
                &owners_map,
                today,
            )?;
            if let Some(opened_on) = row.opened_on {
                if opened_on > today {
                    continue;
                }
            }
            if row.closed_on.is_some_and(|closed| closed <= today) {
                continue;
            }
            if matches!(row.staleness, crate::Staleness::Stale | crate::Staleness::Unknown) {
                rows.push(row);
            }
        }
        rows.sort_by(|a, b| (&a.name, a.id).cmp(&(&b.name, b.id)));
        Ok(rows)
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

    /// Locks the book by closing (best-effort) and dropping the underlying Kit database handle so
    /// directory locks release immediately and no query can run until reopened.
    pub fn lock(&mut self) {
        if let Some(db) = self.db.take() {
            let _ = db.close();
            drop(db);
        }
        self.fail_after_observation_insert = false;
    }

    /// Flushes all tables and rotates the WAL to a clean segment so a directory copy is stable.
    pub fn checkpoint_for_backup(&self) -> Result<(), BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        db.checkpoint().map_err(map_kit_err)
    }

    /// Flushes and closes the underlying database, dropping the handle so directory locks release
    /// immediately.
    pub fn close(mut self) -> Result<(), BookError> {
        let Some(db) = self.db.take() else {
            return Ok(());
        };
        let result = db.close().map_err(map_kit_err);
        drop(db);
        result
    }

    /// Returns the civil time zone identifier configured for this book session.
    pub fn time_zone(&self) -> &str {
        &self.time_zone
    }

    /// Inserts a note row into the Task 2 proof table.
    pub fn insert_proof_note(&mut self, note: &str) -> Result<(), BookError> {
        self.run_txn(|tx| {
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
