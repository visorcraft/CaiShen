use std::fs;
use std::path::Path;
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::Duration;

use caishen_core::{
    about_info, book_schema, rekey_book, verify_backup, BalanceEdit, Book, BookError,
    Date, NewAccount, NewCustomColumnDef, NewIdentityDocument, NewPerson,
    RegisterFilter, SaveBalance, SetCustomColumnValue, Uuid, MCP_PROMPT_COUNT, MCP_RESOURCE_COUNT,
    MCP_RESOURCE_TEMPLATE_COUNT, MCP_TOOL_COUNT, SCHEMA_VERSION,
};
use serde_json::{Map, Value};

fn open_migrated_book(dir: &Path, passphrase: &str, today: Date) -> Book {
    let mut book = Book::create(
        dir,
        &book_schema(),
        passphrase,
        passphrase,
        true,
        "UTC",
    )
    .expect("create book");
    book.migrate().expect("migrate");
    book.set_today_override(Some(today));
    book
}

fn collect_all_files(root: &Path, out: &mut Vec<std::path::PathBuf>) {
    if let Ok(entries) = fs::read_dir(root) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                collect_all_files(&p, out);
            } else if p.is_file() {
                out.push(p);
            }
        }
    }
}

#[test]
fn backup_drains_in_flight_write_blocks_new_writes_and_compaction_and_opens_encrypted() {
    let tmp = tempfile::tempdir().unwrap();
    let src_dir = tmp.path().join("qa-verify-live-book");
    let backup_parent = tmp.path().join("qa-verify-backups");
    fs::create_dir_all(&backup_parent).unwrap();
    let backup_dir = backup_parent.join("qa-verify-copy-1");
    let passphrase = "qa-verify-backup-passphrase-9999";
    let today = Date::from_ymd(2026, 4, 1);

    let mut book = open_migrated_book(&src_dir, passphrase, today);
    let owner = book
        .create_person(NewPerson {
            legal_name: "QA Verify Backup Owner".to_string(),
            preferred_name: "qa-verify-backup".to_string(),
            kind: "adult".to_string(),
            color: Some("#2563eb".to_string()),
            relationship: None,
        })
        .unwrap();
    let acc = book
        .create_account(NewAccount {
            name: "qa-verify-checking".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit: None,
            annual_fee: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: Some("qa-verify-live-note".to_string()),
            secret_note: Some("qa-verify-secret-pin-4455".to_string()),
            last4: Some("1234".to_string()),
            business: Some(false),
        })
        .unwrap();

    // Channels to coordinate exact concurrency sequence across 4 real threads:
    // 1) Thread A enters save_balance and pauses in-flight before commit.
    // 2) Thread B starts backup_to_shared -> must wait for Thread A to drain BEFORE checkpoint.
    // 3) Thread A resumes & commits 100_000 -> Thread B checkpoints & enters copy hook.
    // 4) Thread C starts a new save_balance (200_000) AND Thread D starts compaction DURING copy
    //    -> both MUST wait until Thread B finishes copying!
    let (write_entered_tx, write_entered_rx) = mpsc::channel::<()>();
    let (write_release_tx, write_release_rx) = mpsc::channel::<()>();
    let (copy_entered_tx, copy_entered_rx) = mpsc::channel::<()>();
    let (copy_release_tx, copy_release_rx) = mpsc::channel::<()>();

    let write_release_rx = Arc::new(std::sync::Mutex::new(Some(write_release_rx)));
    book.set_in_flight_write_hook(Some(Arc::new(move || {
        let _ = write_entered_tx.send(());
        if let Some(rx) = write_release_rx.lock().unwrap().take() {
            let _ = rx.recv();
        }
    })));

    let copy_release_rx = Arc::new(std::sync::Mutex::new(Some(copy_release_rx)));
    book.set_backup_copy_hook(Some(Arc::new(move || {
        let _ = copy_entered_tx.send(());
        if let Some(rx) = copy_release_rx.lock().unwrap().take() {
            let _ = rx.recv();
        }
    })));

    let book = Arc::new(book);

    // Thread A: in-flight write (100_000) that begins BEFORE backup_to.
    let book_a = Arc::clone(&book);
    let acc_id = acc.id;
    let acc_v1 = acc.version;
    let thread_a = thread::spawn(move || {
        book_a.save_balance_shared(SaveBalance {
            account_id: acc_id,
            expected_version: acc_v1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(100_000),
                as_of: today,
            },
        })
    });

    // Wait until Thread A is paused inside save_balance (holding the write gate).
    write_entered_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("Thread A entered in-flight write");

    // Thread B: start backup while Thread A is in flight.
    let book_b = Arc::clone(&book);
    let backup_dir_b = backup_dir.clone();
    let thread_b = thread::spawn(move || book_b.backup_to_shared(&backup_dir_b));

    // Backup MUST NOT reach the copy phase while Thread A's write is still in flight!
    assert!(
        copy_entered_rx
            .recv_timeout(Duration::from_millis(200))
            .is_err(),
        "backup_to must drain in-flight save_balance BEFORE checkpoint and copy"
    );

    // Release Thread A so it commits 100_000 and clears the in-flight write hook for Thread C.
    book.set_in_flight_write_hook(None);
    write_release_tx.send(()).unwrap();
    let outcome_a = thread_a.join().unwrap().expect("Thread A save succeeded");
    assert!(matches!(outcome_a, caishen_core::SaveOutcome::Applied(_)));

    // Now Thread B drains Thread A, checkpoints, and pauses inside the directory copy hook.
    // MongrelDB 0.69 checkpoint persists every table's secondary indexes before
    // the directory copy. On a debug build of the full schema that step can
    // take longer than 5s; the 200ms assertion above still proves the copy
    // does not start while the in-flight write is open.
    copy_entered_rx
        .recv_timeout(Duration::from_secs(60))
        .expect("Thread B entered backup copy after draining write");

    // Thread C: start a NEW write (200_000) DURING the backup copy.
    let (write_c_done_tx, write_c_done_rx) = mpsc::channel::<()>();
    let book_c = Arc::clone(&book);
    let thread_c = thread::spawn(move || {
        let res = book_c.save_balance_shared(SaveBalance {
            account_id: acc_id,
            expected_version: acc_v1 + 1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(200_000),
                as_of: today,
            },
        });
        let _ = write_c_done_tx.send(());
        res
    });

    // Thread D: start compaction DURING the backup copy.
    let (compact_d_done_tx, compact_d_done_rx) = mpsc::channel::<()>();
    let book_d = Arc::clone(&book);
    let thread_d = thread::spawn(move || {
        let res = book_d.compact_for_maintenance();
        let _ = compact_d_done_tx.send(());
        res
    });

    // Neither new write nor compaction may complete while backup holds the exclusive gate!
    assert!(
        write_c_done_rx
            .recv_timeout(Duration::from_millis(200))
            .is_err(),
        "write started during backup copy must wait until copy returns"
    );
    assert!(
        compact_d_done_rx
            .recv_timeout(Duration::from_millis(200))
            .is_err(),
        "compaction started during backup copy must wait until copy returns"
    );

    // Release Thread B to finish the copy and drop the backup gate.
    copy_release_tx.send(()).unwrap();
    let report = thread_b.join().unwrap().expect("backup succeeded");
    assert!(report.files_copied > 0);

    // Both waiting threads now unblock and finish cleanly!
    write_c_done_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("Thread C unblocked after backup");
    compact_d_done_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("Thread D unblocked after backup");
    let outcome_c = thread_c.join().unwrap().expect("Thread C save succeeded");
    assert!(matches!(outcome_c, caishen_core::SaveOutcome::Applied(_)));
    thread_d.join().unwrap().expect("Thread D compaction succeeded");

    // Live book has Thread C's 200_000 balance.
    let live_rows = book.list_accounts(RegisterFilter::default()).unwrap();
    assert_eq!(live_rows[0].balance_minor, Some(200_000));

    // Verify NO lock/ephemeral files were copied and NO file inside or beside backup_dir contains
    // the passphrase bytes BEFORE opening backup_dir (opening creates its own _meta/.lock).
    let mut files = Vec::new();
    collect_all_files(&backup_parent, &mut files);
    assert!(!files.is_empty());
    for file in &files {
        let name = file.file_name().and_then(|n| n.to_str()).unwrap_or("");
        assert!(
            !name.ends_with(".lock"),
            "lock file must not be copied: {file:?}"
        );
        assert!(!file.components().any(|c| {
            let s = c.as_os_str().to_string_lossy();
            s == "_cache" || s == "_txn" || s == "backup-pins"
        }));
        let bytes = fs::read(file).unwrap();
        assert!(
            !bytes
                .windows(passphrase.len())
                .any(|w| w == passphrase.as_bytes()),
            "passphrase must never appear in or beside backup: {file:?}"
        );
    }

    // Verify backup copy opens cleanly with the SAME passphrase while the live book is still open!
    let backup_book = Book::open(&backup_dir, passphrase).expect("open encrypted backup copy");
    let backup_rows = backup_book
        .list_accounts(RegisterFilter::default())
        .unwrap();
    assert_eq!(backup_rows.len(), 1);
    // Backup MUST contain Thread A's drained 100_000 write and MUST NOT contain Thread C's 200_000 write!
    assert_eq!(backup_rows[0].balance_minor, Some(100_000));
    // Wrong passphrase still fails closed on the backup copy.
    backup_book.close().unwrap();
    assert_eq!(
        Book::open(&backup_dir, "wrong-passphrase-1234").err(),
        Some(BookError::WrongPassphrase)
    );

    // Verify direct &mut Book::backup_to signature and error guards (nested dest, non-empty dest).
    let mut owned_book = Arc::try_unwrap(book).expect("unique Arc<Book>");
    assert!(matches!(
        owned_book.backup_to(&src_dir.join("nested-backup")),
        Err(BookError::InvalidConstraint(_))
    ));
    assert!(matches!(
        owned_book.backup_to(&backup_dir),
        Err(BookError::InvalidConstraint(_))
    ));
    let backup_dir_2 = backup_parent.join("qa-verify-copy-2");
    owned_book.backup_to(&backup_dir_2).expect("second backup_to");
    let reopened_2 = Book::open(&backup_dir_2, passphrase).unwrap();
    assert_eq!(
        reopened_2
            .list_accounts(RegisterFilter::default())
            .unwrap()[0]
            .balance_minor,
        Some(200_000)
    );
    reopened_2.close().unwrap();

    owned_book.lock();
    assert_eq!(
        owned_book.backup_to(&backup_parent.join("qa-verify-locked")).err(),
        Some(BookError::Locked)
    );
}

#[test]
fn csv_omits_secrets_by_default_includes_when_requested_and_excludes_kit_tables() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-verify-csv-book");
    let today = Date::from_ymd(2026, 4, 1);
    let mut book = open_migrated_book(&dir, "qa-verify-csv-pass-1234", today);

    // Insert person with encrypted tax_id and dob.
    let owner = book
        .create_person(NewPerson {
            legal_name: "QA Verify, \"Csv\" Legal".to_string(),
            preferred_name: "qa-verify-csv".to_string(),
            kind: "adult".to_string(),
            color: Some("#2563eb".to_string()),
            relationship: None,
        })
        .unwrap();
    book.run_txn(|tx| {
        let mut patch = Map::new();
        patch.insert("tax_id".to_string(), Value::from("999-00-1234"));
        patch.insert("tax_id_kind".to_string(), Value::from("ssn"));
        patch.insert("dob".to_string(), Value::from("1985-05-15"));
        tx.update("person", &Value::from(owner.id), patch)?;
        Ok(())
    })
    .unwrap();

    // Insert account with ordinary notes (comma + quote for RFC 4180) and secret_note.
    let acc = book
        .create_account(NewAccount {
            name: "qa-verify-card".to_string(),
            kind: "credit_card".to_string(),
            subtype: None,
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit: Some(500_000),
            annual_fee: Some(9_500),
            due_day: Some(15),
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: Some("ordinary note, with \"quotes\"".to_string()),
            secret_note: Some("SECRET-PIN-7788-DO-NOT-LEAK".to_string()),
            last4: Some("4242".to_string()),
            business: Some(false),
        })
        .unwrap();

    // Add a custom column on account to verify SPEC §6 custom columns are exported in CSV!
    let cdef = book
        .create_custom_column_def(NewCustomColumnDef {
            register: "account".to_string(),
            name: "qa-verify-tier".to_string(),
            col_type: "text".to_string(),
            sort_order: 0,
        })
        .unwrap();
    book.set_custom_column_value(SetCustomColumnValue {
        column_def_id: cdef.id,
        record_id: acc.id,
        value_text: Some("Platinum".to_string()),
    })
    .unwrap();

    // Insert identity_document with encrypted document_number and ordinary last4.
    book.create_identity_document(NewIdentityDocument {
        person_id: owner.id,
        doc_type: "passport".to_string(),
        issuing_region: Some("US".to_string()),
        document_number: Some("PASS-SECRET-8899".to_string()),
        last4: None,
        license_class: None,
        endorsements: None,
        restrictions: None,
        issued_on: None,
        expires_on: Some(Date::from_ymd(2030, 1, 1)),
        name_on_document: None,
        notes: Some("qa-verify-doc-note".to_string()),
    })
    .unwrap();

    // 1. Exportable registers MUST omit all __kit_* and internal tables.
    let regs = book.exportable_registers().unwrap();
    assert!(!regs.iter().any(|r| r.starts_with("__kit_")));
    assert!(!regs.iter().any(|r| r == "proof_note"));
    assert!(!regs.iter().any(|r| r == "idempotency_key"));
    assert!(!regs.iter().any(|r| r == "attachment_blob"));
    assert!(regs.iter().any(|r| r == "account"));
    assert!(regs.iter().any(|r| r == "person"));
    assert!(regs.iter().any(|r| r == "identity_document"));

    // Exporting __kit_* or internal tables MUST fail cleanly.
    assert!(matches!(
        book.export_csv("__kit_schema_migrations", false),
        Err(BookError::InvalidConstraint(_))
    ));
    assert!(matches!(
        book.export_csv("attachment_blob", false),
        Err(BookError::InvalidConstraint(_))
    ));

    // 2. Account CSV: include_secrets=false omits secret_note, keeps ordinary notes + custom col.
    let acc_csv_safe = book.export_csv("account", false).unwrap();
    let acc_header_safe = acc_csv_safe.lines().next().unwrap();
    assert!(!acc_header_safe.split(',').any(|h| h == "secret_note"));
    assert!(!acc_csv_safe.contains("SECRET-PIN-7788-DO-NOT-LEAK"));
    assert!(acc_csv_safe.contains("\"ordinary note, with \"\"quotes\"\"\""));
    assert!(acc_csv_safe.contains("4242"));
    assert!(acc_header_safe.contains("qa-verify-tier"));
    assert!(acc_csv_safe.contains("Platinum"));

    // Account CSV: include_secrets=true includes secret_note.
    let acc_csv_full = book.export_csv("account", true).unwrap();
    let acc_header_full = acc_csv_full.lines().next().unwrap();
    assert!(acc_header_full.split(',').any(|h| h == "secret_note"));
    assert!(acc_csv_full.contains("SECRET-PIN-7788-DO-NOT-LEAK"));

    // 3. Person CSV: include_secrets=false omits tax_id & dob; true includes both.
    let person_safe = book.export_csv("person", false).unwrap();
    let person_header_safe = person_safe.lines().next().unwrap();
    assert!(!person_header_safe.split(',').any(|h| h == "tax_id" || h == "dob"));
    assert!(!person_safe.contains("999-00-1234"));
    assert!(!person_safe.contains("1985-05-15"));
    assert!(person_safe.contains("\"QA Verify, \"\"Csv\"\" Legal\""));

    let person_full = book.export_csv("person", true).unwrap();
    assert!(person_full.contains("999-00-1234"));
    assert!(person_full.contains("1985-05-15"));

    // 4. Identity document CSV: include_secrets=false omits document_number, keeps last4; true includes it.
    let doc_safe = book.export_csv("identity_document", false).unwrap();
    assert!(!doc_safe.contains("PASS-SECRET-8899"));
    assert!(doc_safe.contains("8899"));
    let doc_full = book.export_csv("identity_document", true).unwrap();
    assert!(doc_full.contains("PASS-SECRET-8899"));

    // 5. Locked book rejects export_csv and exportable_registers.
    book.lock();
    assert_eq!(book.exportable_registers().err(), Some(BookError::Locked));
    assert_eq!(book.export_csv("account", false).err(), Some(BookError::Locked));
}

#[test]
fn about_info_matches_spec_section_2_and_license() {
    let info = about_info();
    assert_eq!(info.product_name, "CaiShen");
    assert_eq!(info.technical_id, "caishen");
    assert_eq!(info.pronunciation, "cash in");
    assert_eq!(info.license, "GPL-3.0-only");
    assert_eq!(info.schema_version, SCHEMA_VERSION);
    assert!(info.origin.contains("ไฉ่ซิงเอี๊ย"));
    assert!(info.origin.contains("เทพเจ้าแห่งโชคลาภ"));
    assert!(!info.origin.contains('\u{2014}'));
}

#[test]
fn export_csv_handles_colliding_custom_headers_multiline_cells_and_pk_ordering() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-verify-csv-custom");
    let today = Date::from_ymd(2026, 4, 1);
    let mut book = open_migrated_book(&dir, "qa-verify-csv-pass-1234", today);

    let owner = book
        .create_person(NewPerson {
            legal_name: "Alice".to_string(),
            preferred_name: "Alice".to_string(),
            kind: "adult".to_string(),
            color: None,
            relationship: None,
        })
        .unwrap();

    let acc1 = book
        .create_account(NewAccount {
            name: "First Account".to_string(),
            kind: "checking".to_string(),
            subtype: None,
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit: None,
            annual_fee: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: Some(false),
        })
        .unwrap();
    let acc2 = book
        .create_account(NewAccount {
            name: "Second Account".to_string(),
            kind: "savings".to_string(),
            subtype: None,
            primary_owner_id: owner.id,
            additional_owner_ids: vec![],
            currency: "USD".to_string(),
            bucket: None,
            credit_limit: None,
            annual_fee: None,
            due_day: None,
            statement_close_day: None,
            login_url: None,
            login_username: None,
            notes: None,
            secret_note: None,
            last4: None,
            business: Some(false),
        })
        .unwrap();

    // Custom column whose name collides with built-in `notes` must be exported as `custom:notes`.
    let colliding = book
        .create_custom_column_def(NewCustomColumnDef {
            register: "account".to_string(),
            name: "notes".to_string(),
            col_type: "text".to_string(),
            sort_order: 0,
        })
        .unwrap();
    book.set_custom_column_value(SetCustomColumnValue {
        column_def_id: colliding.id,
        record_id: acc1.id,
        value_text: Some("line1, \"quoted\"\nline2".to_string()),
    })
    .unwrap();
    book.set_custom_column_value(SetCustomColumnValue {
        column_def_id: colliding.id,
        record_id: acc2.id,
        value_text: Some("plain".to_string()),
    })
    .unwrap();

    let csv = book.export_csv("account", false).unwrap();
    let header = csv.lines().next().unwrap();
    assert!(header.ends_with(",custom:notes"), "header={header}");
    assert!(csv.contains("\"line1, \"\"quoted\"\"\nline2\""));
    let pos1 = csv.find("First Account").unwrap();
    let pos2 = csv.find("Second Account").unwrap();
    assert!(pos1 < pos2, "rows must be sorted deterministically by PK");
}

#[test]
fn backup_gate_blocks_non_balance_mutations_while_backup_is_active() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-verify-gate-writers");
    let today = Date::from_ymd(2026, 4, 1);
    let mut book = open_migrated_book(&dir, "qa-verify-gate-pass-1234", today);
    let gate = book.backup_gate();

    // Acquire exclusive backup access on the main thread, then spawn a non-balance writer
    // (`upsert_currency`) and verify it waits until the backup guard drops.
    let backup_guard = gate.enter_backup();
    let (done_tx, done_rx) = mpsc::channel();
    let writer = thread::spawn(move || {
        let res = book.upsert_currency("EUR", 2);
        let _ = done_tx.send(res.is_ok());
        book
    });

    assert!(
        done_rx.recv_timeout(Duration::from_millis(80)).is_err(),
        "non-balance writer must block while BackupGuard is held"
    );

    drop(backup_guard);
    assert!(
        done_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("writer unblocked after BackupGuard dropped"),
        "upsert_currency succeeded once backup finished"
    );
    let book = writer.join().unwrap();
    assert!(book.list_currencies().unwrap().iter().any(|c| c.code == "EUR"));
}

fn qa_account(
    book: &mut Book,
    owner_id: i64,
    name: &str,
    notes: Option<&str>,
    secret_note: Option<&str>,
) -> i64 {
    book.create_account(NewAccount {
        name: name.to_string(),
        kind: "checking".to_string(),
        subtype: None,
        primary_owner_id: owner_id,
        additional_owner_ids: vec![],
        currency: "USD".to_string(),
        bucket: None,
        credit_limit: None,
        annual_fee: None,
        due_day: None,
        statement_close_day: None,
        login_url: None,
        login_username: None,
        notes: notes.map(str::to_string),
        secret_note: secret_note.map(str::to_string),
        last4: None,
        business: Some(false),
    })
    .unwrap()
    .id
}

fn sql_closed_book(dir: &Path, passphrase: &str, statement: &str) {
    let db = mongreldb_kit::Database::open_encrypted(dir, passphrase)
        .unwrap_or_else(|err| panic!("open for sql: {err}"));
    db.sql(statement)
        .unwrap_or_else(|err| panic!("sql `{statement}`: {err}"));
    db.checkpoint().unwrap();
    db.close().unwrap();
}

fn assert_no_rekey_leftovers(parent: &Path) {
    for entry in fs::read_dir(parent).unwrap().flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        assert!(
            !name.contains("caishen-rekey"),
            "rekey left {name} behind"
        );
    }
}

fn list_run_files(book_dir: &Path) -> Vec<std::path::PathBuf> {
    let mut runs = Vec::new();
    let tables = book_dir.join("tables");
    let Ok(tables) = fs::read_dir(&tables) else {
        return runs;
    };
    for table in tables.flatten() {
        let runs_dir = table.path().join("_runs");
        let Ok(entries) = fs::read_dir(&runs_dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|ext| ext.to_str()) == Some("sr") {
                runs.push(path);
            }
        }
    }
    runs.sort();
    runs
}

/// Flips one byte of a checkpointed run in place.
///
/// Open authenticates every manifest run, so the book must already be open.
/// `health_check` re-reads the file and must report it without quarantining.
fn flip_checkpointed_run_byte(book_dir: &Path) -> std::path::PathBuf {
    use std::io::{Read, Seek, SeekFrom, Write};
    let run = list_run_files(book_dir)
        .into_iter()
        .find(|path| fs::metadata(path).map(|meta| meta.len() >= 32).unwrap_or(false))
        .expect("checkpointed book has a run file");
    let mut file = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(&run)
        .unwrap_or_else(|err| panic!("open {} for corruption: {err}", run.display()));
    let len = file.metadata().unwrap().len();
    let at = len / 2;
    file.seek(SeekFrom::Start(at)).unwrap();
    let mut byte = [0u8; 1];
    file.read_exact(&mut byte).unwrap();
    byte[0] ^= 0xff;
    file.seek(SeekFrom::Start(at)).unwrap();
    file.write_all(&byte).unwrap();
    file.sync_all().unwrap();
    run
}

#[cfg(unix)]
fn assert_private_tree(root: &Path) {
    use std::os::unix::fs::PermissionsExt;
    fn walk(dir: &Path) {
        let mode = fs::metadata(dir).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o700, "{}", dir.display());
        for entry in fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();
            let meta = fs::symlink_metadata(&path).unwrap();
            if meta.file_type().is_symlink() {
                continue;
            }
            if meta.is_dir() {
                walk(&path);
            } else if meta.is_file() {
                let mode = meta.permissions().mode() & 0o777;
                assert_eq!(mode, 0o600, "{}", path.display());
            }
        }
    }
    walk(root);
}

#[test]
fn health_check_reports_corrupt_run_without_quarantine() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-verify-corrupt-book");
    let passphrase = "qa-verify-corrupt-pass";
    let today = Date::from_ymd(2026, 4, 2);
    let mut book = open_migrated_book(&dir, passphrase, today);
    let owner = book
        .create_person(NewPerson {
            legal_name: "qa-verify-corrupt-legal".into(),
            preferred_name: "qa-verify-corrupt".into(),
            kind: "adult".into(),
            color: None,
            relationship: None,
        })
        .unwrap();
    qa_account(&mut book, owner.id, "qa-verify-corrupt-checking", None, None);
    book.checkpoint_for_backup().unwrap();
    assert!(!dir.join("_quarantine").exists());
    let run = flip_checkpointed_run_byte(&dir);
    let health = book.health_check().unwrap();
    assert!(!health.healthy, "{:?}", health.check_issues);
    assert!(
        health
            .check_issues
            .iter()
            .any(|issue| issue.contains("integrity") || issue.contains("run r-")),
        "{:?}",
        health.check_issues
    );
    assert!(health.dropped_corrupt_runs.is_empty());
    assert!(run.is_file(), "corrupt run must stay in place");
    assert!(!dir.join("_quarantine").exists());
    let table_dir = run.parent().and_then(|runs| runs.parent()).unwrap();
    assert!(table_dir.is_dir(), "table directory must stay in the catalog tree");
    book.close().unwrap();
}

#[test]
fn verify_backup_rejects_newer_and_empty_schema_history() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-verify-schema-src");
    let passphrase = "qa-verify-schema-pass";
    let today = Date::from_ymd(2026, 4, 3);
    let mut book = open_migrated_book(&dir, passphrase, today);
    let owner = book
        .create_person(NewPerson {
            legal_name: "qa-verify-schema-legal".into(),
            preferred_name: "qa-verify-schema".into(),
            kind: "adult".into(),
            color: None,
            relationship: None,
        })
        .unwrap();
    qa_account(&mut book, owner.id, "qa-verify-schema-checking", None, None);
    let newer = tmp.path().join("qa-verify-schema-newer");
    let empty = tmp.path().join("qa-verify-schema-empty");
    book.backup_to(&newer).unwrap();
    book.backup_to(&empty).unwrap();
    book.close().unwrap();

    let future = SCHEMA_VERSION + 1;
    sql_closed_book(
        &newer,
        passphrase,
        &format!(
            "INSERT INTO __kit_schema_migrations (version, name, checksum, applied_at, kit_version, status) VALUES ({future}, 'qa-verify-future', 'qa', '2026-01-01T00:00:00Z', '0.69.1', 'applied')"
        ),
    );
    let report = verify_backup(&newer, passphrase).unwrap();
    assert!(!report.valid);
    assert_eq!(report.schema_version, future);
    assert_eq!(report.expected_schema_version, SCHEMA_VERSION);
    assert!(report.applied_migrations.contains(&future));

    sql_closed_book(
        &empty,
        passphrase,
        "DELETE FROM __kit_schema_migrations WHERE version >= 1",
    );
    let empty_report = verify_backup(&empty, passphrase).unwrap();
    assert!(!empty_report.valid);
    assert_eq!(empty_report.schema_version, 0);
    assert!(empty_report.applied_migrations.is_empty());
    assert_eq!(empty_report.expected_schema_version, SCHEMA_VERSION);
}

#[test]
fn rekey_rejects_older_and_newer_history_before_staging() {
    let passphrase = "qa-verify-rekey-old-pass";
    let replacement = "qa-verify-rekey-new-pass";
    let today = Date::from_ymd(2026, 4, 4);

    let older_tmp = tempfile::tempdir().unwrap();
    let older_dir = older_tmp.path().join("qa-verify-rekey-older");
    let mut older = open_migrated_book(&older_dir, passphrase, today);
    let owner = older
        .create_person(NewPerson {
            legal_name: "qa-verify-rekey-older-legal".into(),
            preferred_name: "qa-verify-rekey-older".into(),
            kind: "adult".into(),
            color: None,
            relationship: None,
        })
        .unwrap();
    qa_account(&mut older, owner.id, "qa-verify-rekey-older-checking", None, None);
    older.close().unwrap();
    sql_closed_book(
        &older_dir,
        passphrase,
        &format!("DELETE FROM __kit_schema_migrations WHERE version = {SCHEMA_VERSION}"),
    );
    let err = rekey_book(&older_dir, passphrase, replacement).unwrap_err();
    assert!(matches!(err, BookError::Migration(_)), "{err:?}");
    assert_no_rekey_leftovers(older_tmp.path());
    let reopened = Book::open(&older_dir, passphrase).unwrap();
    assert_eq!(
        reopened.list_accounts(RegisterFilter::default()).unwrap().len(),
        1
    );
    reopened.close().unwrap();

    let newer_tmp = tempfile::tempdir().unwrap();
    let newer_dir = newer_tmp.path().join("qa-verify-rekey-newer");
    let mut newer = open_migrated_book(&newer_dir, passphrase, today);
    let owner = newer
        .create_person(NewPerson {
            legal_name: "qa-verify-rekey-newer-legal".into(),
            preferred_name: "qa-verify-rekey-newer".into(),
            kind: "adult".into(),
            color: None,
            relationship: None,
        })
        .unwrap();
    qa_account(&mut newer, owner.id, "qa-verify-rekey-newer-checking", None, None);
    newer.close().unwrap();
    let future = SCHEMA_VERSION + 1;
    sql_closed_book(
        &newer_dir,
        passphrase,
        &format!(
            "INSERT INTO __kit_schema_migrations (version, name, checksum, applied_at, kit_version, status) VALUES ({future}, 'qa-verify-future', 'qa', '2026-01-01T00:00:00Z', '0.69.1', 'applied')"
        ),
    );
    let err = rekey_book(&newer_dir, passphrase, replacement).unwrap_err();
    assert!(matches!(err, BookError::Migration(_)), "{err:?}");
    assert_no_rekey_leftovers(newer_tmp.path());
    let reopened = Book::open(&newer_dir, passphrase).unwrap();
    assert_eq!(
        reopened.list_accounts(RegisterFilter::default()).unwrap().len(),
        1
    );
    reopened.close().unwrap();
}

#[test]
fn backup_and_rekey_directories_are_owner_only_on_unix() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-verify-mode-book");
    let passphrase = "qa-verify-mode-old-pass";
    let today = Date::from_ymd(2026, 4, 5);
    let mut book = open_migrated_book(&dir, passphrase, today);
    let owner = book
        .create_person(NewPerson {
            legal_name: "qa-verify-mode-legal".into(),
            preferred_name: "qa-verify-mode".into(),
            kind: "adult".into(),
            color: None,
            relationship: None,
        })
        .unwrap();
    qa_account(&mut book, owner.id, "qa-verify-mode-checking", Some("qa-verify-note"), None);
    let dest = tmp.path().join("qa-verify-mode-backup");
    book.backup_to(&dest).unwrap();
    book.close().unwrap();

    #[cfg(unix)]
    assert_private_tree(&dest);

    let rekeyed = rekey_book(&dir, passphrase, "qa-verify-mode-new-pass").unwrap();
    assert!(rekeyed.verified);
    assert!(rekeyed.rows_copied > 0);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(&dir).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o700);
    }
    let opened = Book::open(&dir, "qa-verify-mode-new-pass").unwrap();
    assert_eq!(opened.list_accounts(RegisterFilter::default()).unwrap().len(), 1);
    opened.close().unwrap();
}

#[test]
fn mcp_catalog_counts_match_consolidated_server() {
    assert_eq!(MCP_TOOL_COUNT, 38);
    assert_eq!(MCP_RESOURCE_COUNT, 12);
    assert_eq!(MCP_RESOURCE_TEMPLATE_COUNT, 12);
    assert_eq!(MCP_PROMPT_COUNT, 12);
}

#[test]
fn export_csv_neutralizes_formula_text_and_keeps_numbers() {
    use caishen_core::escape_csv_field;

    assert_eq!(escape_csv_field("=1+1"), "=1+1");
    assert_eq!(escape_csv_field("+cmd"), "+cmd");
    assert_eq!(escape_csv_field("a,\"b\""), "\"a,\"\"b\"\"\"");
    assert!(!escape_csv_field("=1+1").starts_with('\''));

    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("qa-verify-formula-book");
    let passphrase = "qa-verify-formula-pass";
    let today = Date::from_ymd(2026, 4, 6);
    let mut book = open_migrated_book(&dir, passphrase, today);
    let owner = book
        .create_person(NewPerson {
            legal_name: "qa-verify-formula-legal".into(),
            preferred_name: "qa-verify-formula".into(),
            kind: "adult".into(),
            color: None,
            relationship: None,
        })
        .unwrap();

    let samples = [
        ("qa-verify-eq", Some("=1+1"), Some("=SECRET")),
        ("qa-verify-plus", Some("+cmd|' /C calc'!A0"), None),
        ("qa-verify-minus", Some("-1+cmd"), None),
        ("qa-verify-at", Some("@SUM(A1)"), None),
        ("qa-verify-tab", Some("\t+cmd"), None),
        ("qa-verify-cr", Some("\r=1"), None),
        ("qa-verify-space", Some(" =1+1"), None),
        ("qa-verify-lf", Some("\n-1+1"), None),
        ("qa-verify-multi", Some("=cmd,\"hi\"\nline2"), None),
        ("qa-verify-plain", Some("qa-verify-plain"), None),
    ];
    let mut ids = Vec::new();
    for (name, notes, secret) in samples {
        ids.push(qa_account(&mut book, owner.id, name, notes, secret));
    }
    let money_id = qa_account(
        &mut book,
        owner.id,
        "qa-verify-money-acct",
        Some("qa-verify-plain-money"),
        None,
    );
    book.save_balance(SaveBalance {
        account_id: money_id,
        expected_version: 1,
        idempotency_key: Uuid::new_v4(),
        edit: BalanceEdit::Set {
            amount: Some(-10_000),
            as_of: today,
        },
    })
    .unwrap();

    let headers = [
        ("=HEADER", "text", "=SUM(A1)"),
        ("+COL", "text", "+1+1"),
        ("-COL", "text", "-1+1"),
        ("@COL", "text", "@SUM(A1)"),
        ("qa-money", "money", "-42"),
    ];
    for (index, (name, col_type, value)) in headers.iter().enumerate() {
        let def = book
            .create_custom_column_def(NewCustomColumnDef {
                register: "account".into(),
                name: (*name).to_string(),
                col_type: (*col_type).to_string(),
                sort_order: index as i64,
            })
            .unwrap();
        book.set_custom_column_value(SetCustomColumnValue {
            column_def_id: def.id,
            record_id: ids[0],
            value_text: Some((*value).to_string()),
        })
        .unwrap();
        if *name == "qa-money" {
            book.set_custom_column_value(SetCustomColumnValue {
                column_def_id: def.id,
                record_id: money_id,
                value_text: Some((*value).to_string()),
            })
            .unwrap();
        }
    }

    let safe = book.export_csv("account", false).unwrap();
    let header = safe.lines().next().unwrap();
    assert!(header.contains("'=HEADER"));
    assert!(header.contains("'+COL"));
    assert!(header.contains("'-COL"));
    assert!(header.contains("'@COL"));
    assert!(header.contains("qa-money"));
    assert!(!safe.contains("=SECRET"));
    assert!(safe.contains("'=1+1"));
    assert!(safe.contains("'+cmd|' /C calc'!A0"));
    assert!(safe.contains("'-1+cmd"));
    assert!(safe.contains("'@SUM(A1)"));
    assert!(safe.contains("'\t+cmd"));
    assert!(safe.contains("\"'\r=1\""));
    assert!(safe.contains("' =1+1"));
    assert!(safe.contains("\"'\n-1+1\""));
    assert!(safe.contains("\"'=cmd,\"\"hi\"\"\nline2\""));
    assert!(safe.contains("qa-verify-plain"));
    assert!(safe.contains("'-1+1"));
    assert!(safe.contains(",-42"));
    assert!(!safe.contains("'-42"));

    let full = book.export_csv("account", true).unwrap();
    assert!(full.contains("'=SECRET"));
    assert!(!full.contains(",=SECRET"));

    let balances = book.export_csv("balance_observation", false).unwrap();
    assert!(balances.contains("-10000"));
    assert!(!balances.contains("'-10000"));
    assert!(!balances.contains("'-10000"));
}
