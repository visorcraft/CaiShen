use caishen_core::*;
use std::fs;
use std::path::Path;

fn assert_dir_excludes_bytes(dir: &Path, needle: &[u8]) {
    let mut visited_files = 0usize;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(current) = stack.pop() {
        for entry in fs::read_dir(&current).unwrap() {
            let entry = entry.unwrap();
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if path.is_file() {
                visited_files += 1;
                let bytes = fs::read(&path).unwrap();
                assert!(
                    !bytes.windows(needle.len()).any(|w| w == needle),
                    "passphrase bytes leaked into file {}",
                    path.display()
                );
            }
        }
    }
    assert!(
        visited_files > 0,
        "expected encrypted book directory to contain files"
    );
}

#[test]
fn create_open_round_trip_fails_closed() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("book");
    let schema = proof_schema();
    assert!(
        Book::create(&path, &schema, "correct-horse", "correct-horse", false, "America/Chicago")
            .is_err()
    );
    let mut book =
        Book::create(&path, &schema, "correct-horse", "correct-horse", true, "America/Chicago")
            .unwrap();
    book.insert_proof_note("qa-verify-roundtrip").unwrap();
    book.close().unwrap();

    assert_dir_excludes_bytes(&path, b"correct-horse");

    assert!(Book::open(&path, "wrong-passphrase-value").is_err());
    assert!(Book::open(&path, "").is_err());
    let book = Book::open(&path, "correct-horse").unwrap();
    assert_eq!(book.proof_note().unwrap(), "qa-verify-roundtrip");
}

#[test]
fn create_validates_passphrase_and_acknowledgement_before_touching_disk() {
    let dir = tempfile::tempdir().unwrap();
    let schema = proof_schema();

    let empty_path = dir.path().join("qa-verify-empty");
    assert_eq!(
        Book::create(&empty_path, &schema, "", "", true, "America/Chicago").err(),
        Some(BookError::Passphrase(PassphraseReject::Empty))
    );
    assert!(!empty_path.exists());

    let short_path = dir.path().join("qa-verify-short");
    assert_eq!(
        Book::create(
            &short_path,
            &schema,
            "too-sht",
            "too-sht",
            true,
            "America/Chicago"
        )
        .err(),
        Some(BookError::Passphrase(PassphraseReject::TooShort))
    );
    assert!(!short_path.exists());

    // Exactly 8 characters is accepted.
    let min_len_path = dir.path().join("qa-verify-min-len");
    let min_book = Book::create(
        &min_len_path,
        &schema,
        "pass1234",
        "pass1234",
        true,
        "America/Chicago",
    )
    .unwrap();
    min_book.close().unwrap();
    assert_dir_excludes_bytes(&min_len_path, b"pass1234");

    let mismatch_path = dir.path().join("qa-verify-mismatch");
    assert_eq!(
        Book::create(
            &mismatch_path,
            &schema,
            "correct-horse",
            "other-horse-1",
            true,
            "America/Chicago"
        )
        .err(),
        Some(BookError::Passphrase(PassphraseReject::Mismatch))
    );
    assert!(!mismatch_path.exists());

    let unack_path = dir.path().join("qa-verify-unack");
    assert_eq!(
        Book::create(
            &unack_path,
            &schema,
            "correct-horse",
            "correct-horse",
            false,
            "America/Chicago"
        )
        .err(),
        Some(BookError::LossNotAcknowledged)
    );
    assert!(!unack_path.exists());
}

#[test]
fn open_enforces_exclusive_lock_and_releases_on_close() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("qa-verify-lock");
    let schema = proof_schema();

    let mut book =
        Book::create(&path, &schema, "correct-horse", "correct-horse", true, "America/Chicago")
            .unwrap();
    book.insert_proof_note("qa-verify-locked-note").unwrap();
    book.checkpoint_for_backup().unwrap();

    // A second opener while open must fail with BookBusy.
    assert_eq!(
        Book::open(&path, "correct-horse").err(),
        Some(BookError::BookBusy)
    );

    // Closing must flush and drop the handle so a subsequent open succeeds.
    book.close().unwrap();

    // Wrong and empty passphrases fail closed with WrongPassphrase.
    assert_eq!(
        Book::open(&path, "wrong-passphrase-value").err(),
        Some(BookError::WrongPassphrase)
    );
    assert_eq!(
        Book::open(&path, "").err(),
        Some(BookError::WrongPassphrase)
    );

    let reopened = Book::open(&path, "correct-horse").unwrap();
    assert_eq!(reopened.proof_note().unwrap(), "qa-verify-locked-note");
    reopened.close().unwrap();
}

#[test]
fn create_validates_and_trims_time_zone_before_writing_the_book() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("qa-verify-time-zone");
    let create = |zone| {
        Book::create(
            &path,
            &book_schema(),
            "qa-verify-time-zone-pass",
            "qa-verify-time-zone-pass",
            true,
            zone,
        )
    };
    assert_eq!(
        create("qa-verify-invalid-zone").err(),
        Some(BookError::InvalidConstraint(ConstraintKind::Validation))
    );
    assert!(!path.exists());

    let mut book = create(" America/New_York ").unwrap();
    book.migrate().unwrap();
    book.close().unwrap();
    let reopened = Book::open(&path, "qa-verify-time-zone-pass").unwrap();
    assert_eq!(reopened.settings().unwrap().time_zone, "America/New_York");
}
