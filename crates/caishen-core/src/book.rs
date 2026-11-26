use std::path::Path;

use mongreldb_kit::{Column, ColumnType, Database, DefaultKind, KitError, Schema, Table};
use serde_json::{Map, Value};

use crate::passphrase::passphrase_accepted;
pub use crate::BookError;

/// MongrelDB Kit schema type used when creating or migrating a book.
pub type KitSchema = Schema;

/// Table name used by the Task 2 encryption proof and migration v1.
pub const PROOF_TABLE: &str = "proof_note";

/// Builds the minimal schema for the encrypted-book round-trip proof (migration v1).
pub fn proof_schema() -> KitSchema {
    let mut id = Column::new(1, "id", ColumnType::Int64);
    id.primary_key = true;
    id.nullable = false;
    id.default = Some(DefaultKind::Sequence("proof_note_id".to_string()));

    let mut note = Column::new(2, "note", ColumnType::Text);
    note.nullable = false;

    let table = Table {
        id: 1,
        name: PROOF_TABLE.to_string(),
        columns: vec![id, note],
        primary_key: vec!["id".to_string()],
        indexes: Vec::new(),
        foreign_keys: Vec::new(),
        unique_constraints: Vec::new(),
        check_constraints: Vec::new(),
    };

    Schema::new(vec![table]).expect("valid proof schema")
}

fn map_kit_err(err: KitError) -> BookError {
    match err {
        KitError::DatabaseLocked(_) => BookError::BookBusy,
        KitError::Conflict(_) => BookError::Conflict,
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

        let db = Database::create_encrypted(path, schema.clone(), passphrase)
            .map_err(map_kit_err)?;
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
        Ok(Self {
            db: Some(db),
            time_zone: String::from("UTC"),
        })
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
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let mut tx = db.begin().map_err(map_kit_err)?;
        let mut row = Map::new();
        row.insert("note".to_string(), Value::String(note.to_string()));
        tx.insert(PROOF_TABLE, row).map_err(map_kit_err)?;
        tx.commit().map_err(map_kit_err)
    }

    /// Reads the latest note row from the Task 2 proof table.
    pub fn proof_note(&self) -> Result<String, BookError> {
        let db = self.db.as_ref().ok_or(BookError::Locked)?;
        let tx = db.begin().map_err(map_kit_err)?;
        let mut rows = tx.all_rows(PROOF_TABLE).map_err(map_kit_err)?;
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
