use std::error::Error;
use std::fmt;

use serde::{Deserialize, Serialize};

/// Minimum passphrase length in Unicode characters.
pub const MIN_PASSPHRASE_CHARS: usize = 12;

/// Reason a new book passphrase was rejected.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PassphraseReject {
    Empty,
    TooShort,
    Mismatch,
}

impl fmt::Display for PassphraseReject {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            PassphraseReject::Empty => write!(f, "passphrase must not be empty"),
            PassphraseReject::TooShort => {
                write!(
                    f,
                    "passphrase must be at least {} characters",
                    MIN_PASSPHRASE_CHARS
                )
            }
            PassphraseReject::Mismatch => write!(f, "passphrase entries do not match"),
        }
    }
}

impl Error for PassphraseReject {}

/// Validates a pair of passphrase entries when creating a book.
///
/// Rejects an empty passphrase before checking minimum length (12 characters),
/// and checks length before checking confirmation mismatch.
pub fn passphrase_accepted(first: &str, second: &str) -> Result<(), PassphraseReject> {
    if first.is_empty() {
        return Err(PassphraseReject::Empty);
    }
    if first.chars().count() < MIN_PASSPHRASE_CHARS {
        return Err(PassphraseReject::TooShort);
    }
    if first != second {
        return Err(PassphraseReject::Mismatch);
    }
    Ok(())
}
