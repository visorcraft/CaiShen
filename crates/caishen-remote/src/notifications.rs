// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

use std::collections::{HashSet, VecDeque};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use caishen_core::{AgendaItem, Uuid};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::settings::write_file_atomic_0600;

/// Sibling filename stored next to `settings.json` for persisted agenda notification fingerprints.
pub const AGENDA_NOTIFICATIONS_FILENAME: &str = "agenda_notifications.json";
/// Current on-disk schema version for `agenda_notifications.json`.
pub const AGENDA_NOTIFICATION_STATE_VERSION: u32 = 1;
/// Upper bound on `agenda_notifications.json` file size (512 KiB) to prevent unbounded allocation.
pub const MAX_NOTIFICATION_STATE_BYTES: usize = 512 * 1024;
/// Maximum number of salted SHA-256 notification fingerprints retained on disk (FIFO eviction).
pub const MAX_PERSISTED_NOTIFIED_KEYS: usize = 2048;
/// Maximum number of individual OS notifications dispatched in a single sync before coalescing.
pub const MAX_INDIVIDUAL_NOTIFICATIONS_PER_SYNC: usize = 3;
/// Synthetic item key used for anti-storm coalesced summary notifications.
pub const AGENDA_SUMMARY_ITEM_KEY: &str = "agenda_summary";

const FINGERPRINT_DOMAIN_PREFIX: &[u8] = b"caishen-agenda-notif-v1\0";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct PersistedNotificationState {
    version: u32,
    salt: String,
    notified: Vec<String>,
}

/// Computes the sibling `agenda_notifications.json` path next to `settings_path`.
pub fn notification_state_path_for_settings(settings_path: &Path) -> PathBuf {
    match settings_path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => {
            parent.join(AGENDA_NOTIFICATIONS_FILENAME)
        }
        _ => PathBuf::from(AGENDA_NOTIFICATIONS_FILENAME),
    }
}

fn encode_hex_lower(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn is_valid_sha256_hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// Engine-free, privacy-preserving persistent store of dispatched agenda notification fingerprints.
///
/// Persists ONLY a random device-local UUID v4 salt and salted lowercase hex SHA-256 digests to a
/// sibling `agenda_notifications.json` (`0o600` atomic write). Never writes plaintext book paths,
/// host URLs, item titles, item keys, dates, amounts, or secrets.
#[derive(Debug)]
pub struct AgendaNotificationStore {
    path: Option<PathBuf>,
    salt: String,
    notified_order: VecDeque<String>,
    notified_set: HashSet<String>,
    in_flight: HashSet<String>,
    persist_lock: Arc<Mutex<()>>,
}

impl AgendaNotificationStore {
    fn fresh(path: Option<PathBuf>) -> Self {
        Self {
            path,
            salt: Uuid::new_v4().to_string(),
            notified_order: VecDeque::new(),
            notified_set: HashSet::new(),
            in_flight: HashSet::new(),
            persist_lock: Arc::new(Mutex::new(())),
        }
    }

    /// Creates a purely in-memory store with no backing file (useful for isolated unit tests).
    pub fn in_memory() -> Self {
        Self::fresh(None)
    }

    /// Loads notification state from the sibling `agenda_notifications.json` next to `settings_path`.
    ///
    /// Missing, unreadable, oversized, symlinked, directory, or corrupted files gracefully fall
    /// back to a fresh empty store so unlocking a book never fails.
    pub fn load_for_settings_path(settings_path: &Path) -> Self {
        Self::load_from_path(notification_state_path_for_settings(settings_path))
    }

    /// Loads notification state directly from `path`, falling back to a fresh empty store on any
    /// error, symlink/directory target, oversize payload, or schema corruption.
    pub fn load_from_path(path: PathBuf) -> Self {
        let Ok(meta) = fs::symlink_metadata(&path) else {
            return Self::fresh(Some(path));
        };
        if meta.file_type().is_symlink() || meta.is_dir() {
            return Self::fresh(Some(path));
        }
        let Ok(file) = File::open(&path) else {
            return Self::fresh(Some(path));
        };
        let mut raw = Vec::new();
        if file
            .take((MAX_NOTIFICATION_STATE_BYTES + 1) as u64)
            .read_to_end(&mut raw)
            .is_err()
            || raw.len() > MAX_NOTIFICATION_STATE_BYTES
        {
            return Self::fresh(Some(path));
        }
        let Ok(parsed) = serde_json::from_slice::<PersistedNotificationState>(&raw) else {
            return Self::fresh(Some(path));
        };
        if parsed.version != AGENDA_NOTIFICATION_STATE_VERSION {
            return Self::fresh(Some(path));
        }
        if parsed.salt != parsed.salt.trim() || Uuid::parse_str(&parsed.salt).is_err() {
            return Self::fresh(Some(path));
        }

        let cap = parsed.notified.len().min(MAX_PERSISTED_NOTIFIED_KEYS);
        let mut notified_order = VecDeque::with_capacity(cap);
        let mut notified_set = HashSet::with_capacity(cap);
        for digest in parsed.notified {
            if !is_valid_sha256_hex(&digest) {
                return Self::fresh(Some(path));
            }
            if notified_set.insert(digest.clone()) {
                notified_order.push_back(digest);
                while notified_order.len() > MAX_PERSISTED_NOTIFIED_KEYS {
                    if let Some(evicted) = notified_order.pop_front() {
                        notified_set.remove(&evicted);
                    }
                }
            }
        }

        Self {
            path: Some(path),
            salt: parsed.salt,
            notified_order,
            notified_set,
            in_flight: HashSet::new(),
            persist_lock: Arc::new(Mutex::new(())),
        }
    }

    /// Returns the backing file path, if this store persists to disk.
    pub fn storage_path(&self) -> Option<&Path> {
        self.path.as_deref()
    }

    /// Returns the number of confirmed fingerprints currently stored.
    pub fn len(&self) -> usize {
        self.notified_order.len()
    }

    /// Returns `true` when no confirmed fingerprints are stored.
    pub fn is_empty(&self) -> bool {
        self.notified_order.is_empty()
    }

    /// Returns `true` if `fingerprint` is already recorded as confirmed.
    pub fn contains_fingerprint(&self, fingerprint: &str) -> bool {
        self.notified_set.contains(fingerprint)
    }

    /// Computes a deterministic salted lowercase-hex SHA-256 fingerprint for an agenda item within
    /// `book_scope`.
    ///
    /// Intentionally excludes daily-changing counters (`days_remaining`, `current_odometer_miles`)
    /// so reminders do not re-fire every day, while including `(book_scope, item_key, due_on,
    /// overdue, percent_used_bps, mileage_cap)` so due-date changes, upcoming-to-overdue
    /// transitions, and distinct books notify cleanly.
    pub fn fingerprint(&self, book_scope: &str, item: &AgendaItem) -> String {
        let mut hasher = Sha256::new();
        hasher.update(FINGERPRINT_DOMAIN_PREFIX);
        hasher.update(self.salt.as_bytes());
        hasher.update(b"\0");
        hasher.update(book_scope.as_bytes());
        hasher.update(b"\0");
        hasher.update(item.item_key.as_bytes());
        hasher.update(b"\0");
        if let Some(due_on) = item.due_on {
            hasher.update(due_on.to_string().as_bytes());
        }
        hasher.update(b"\0");
        hasher.update(if item.overdue { b"1" } else { b"0" });
        hasher.update(b"\0");
        if let Some(bps) = item.percent_used_bps {
            hasher.update(bps.to_string().as_bytes());
        }
        hasher.update(b"\0");
        if let Some(cap) = item.mileage_cap {
            hasher.update(cap.to_string().as_bytes());
        }
        encode_hex_lower(&hasher.finalize())
    }

    /// Marks every un-notified, non-in-flight item in `items` as in-flight and returns the pending
    /// `(item, fingerprint)` pairs in original order.
    pub(crate) fn claim_pending<'a>(
        &mut self,
        book_scope: &str,
        items: &'a [AgendaItem],
    ) -> Vec<(&'a AgendaItem, String)> {
        let mut pending = Vec::new();
        for item in items {
            let fp = self.fingerprint(book_scope, item);
            if self.notified_set.contains(&fp) || self.in_flight.contains(&fp) {
                continue;
            }
            self.in_flight.insert(fp.clone());
            pending.push((item, fp));
        }
        pending
    }

    /// Commits `confirmed` fingerprints (with FIFO cap eviction) and releases `rolled_back`
    /// fingerprints from in-flight tracking. Returns persist metadata if new fingerprints were
    /// confirmed and this store has a backing file path.
    pub(crate) fn finish_dispatch(
        &mut self,
        confirmed: Vec<String>,
        rolled_back: Vec<String>,
    ) -> Option<(PathBuf, Arc<Mutex<()>>)> {
        for fp in rolled_back {
            self.in_flight.remove(&fp);
        }
        let mut added_any = false;
        for fp in confirmed {
            self.in_flight.remove(&fp);
            if self.notified_set.insert(fp.clone()) {
                self.notified_order.push_back(fp);
                while self.notified_order.len() > MAX_PERSISTED_NOTIFIED_KEYS {
                    if let Some(evicted) = self.notified_order.pop_front() {
                        self.notified_set.remove(&evicted);
                    }
                }
                added_any = true;
            }
        }
        if added_any {
            self.path
                .clone()
                .map(|path| (path, Arc::clone(&self.persist_lock)))
        } else {
            None
        }
    }

    /// Snapshots the latest confirmed state under `store` (releasing `store` before serialization
    /// and disk I/O) and best-effort atomically writes `agenda_notifications.json` (`0o600`).
    pub(crate) fn persist_latest(store: &Mutex<Self>, path: &Path, persist_lock: &Mutex<()>) {
        let Ok(_io_guard) = persist_lock.lock() else {
            return;
        };
        let snapshot = {
            let Ok(guard) = store.lock() else {
                return;
            };
            PersistedNotificationState {
                version: AGENDA_NOTIFICATION_STATE_VERSION,
                salt: guard.salt.clone(),
                notified: guard.notified_order.iter().cloned().collect(),
            }
        };
        let Ok(payload) = serde_json::to_vec_pretty(&snapshot) else {
            return;
        };
        if payload.len() > MAX_NOTIFICATION_STATE_BYTES {
            return;
        }
        let _ = write_file_atomic_0600(path, &payload, false);
    }
}
