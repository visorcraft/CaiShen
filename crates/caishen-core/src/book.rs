use std::collections::HashSet;
use std::path::Path;

use mongreldb_kit::{Database, KitError, Transaction};
use serde_json::{Map, Value};

use crate::passphrase::passphrase_accepted;
use crate::schema::{book_schema, migrations, PROOF_TABLE, REGISTER_NAMES};
pub use crate::schema::{proof_schema, KitSchema};
pub use crate::{BookError, ConstraintKind};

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

/// An open, encrypted Cai Shen household book handle.
///
/// Intentionally not `Clone`: embedded mode has one writer per open directory.
pub struct Book {
    db: Option<Database>,
    time_zone: String,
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
        })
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
