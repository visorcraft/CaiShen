use serde::{Deserialize, Serialize};

/// Non-secret match returned by [`Book::search`](crate::Book::search).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SearchHit {
    pub table: String,
    pub record_id: i64,
    pub field: String,
    pub label: String,
}

#[cfg(feature = "engine")]
mod engine_search {
    use mongreldb_kit::{Row, Transaction};
    use serde_json::Value;

    use crate::book::{contains_ignore_case, map_kit_err};
    use crate::BookError;

    use super::SearchHit;

    struct SearchScanner {
        needle: String,
        needle_is_ascii: bool,
        scratch: String,
        hits: Vec<SearchHit>,
    }

    impl SearchScanner {
        fn new(needle: String) -> Self {
            let needle_is_ascii = needle.is_ascii();
            Self {
                needle,
                needle_is_ascii,
                scratch: String::new(),
                hits: Vec::new(),
            }
        }

        fn scan_table(&mut self, rows: Vec<Row>, table: &str, label_col: &str, fields: &[&str]) {
            for row in rows {
                let mut cached_label: Option<String> = None;
                let mut cached_id: Option<i64> = None;
                for &field in fields {
                    if let Some(val) = row.values.get(field).and_then(Value::as_str) {
                        if contains_ignore_case(
                            val,
                            &self.needle,
                            self.needle_is_ascii,
                            &mut self.scratch,
                        ) {
                            let id = *cached_id.get_or_insert_with(|| {
                                row.values.get("id").and_then(Value::as_i64).unwrap_or(0)
                            });
                            let label = cached_label.get_or_insert_with(|| {
                                row.values
                                    .get(label_col)
                                    .and_then(Value::as_str)
                                    .unwrap_or_default()
                                    .to_string()
                            });
                            self.hits.push(SearchHit {
                                table: table.to_string(),
                                record_id: id,
                                field: field.to_string(),
                                label: label.clone(),
                            });
                        }
                    }
                }
            }
        }
    }

    /// Searches ONLY the allowed non-secret sources across the book:
    /// 1. Names (`person.preferred_name`, `person.legal_name`, `account.name`, etc.)
    /// 2. Institution names (`institution.name`)
    /// 3. Ordinary notes (`account.notes`, etc.)
    /// 4. Non-secret `last4` handles (`account.last4`, `login.last4`, etc.)
    ///
    /// Encrypted columns (`person.dob`, `person.tax_id`, `login.password`, `login_secret.secret`)
    /// and `account.secret_note` are never read or matched.
    pub fn search_in_txn(tx: &Transaction<'_>, query: &str) -> Result<Vec<SearchHit>, BookError> {
        let needle = query.trim().to_lowercase();
        if needle.is_empty() {
            return Ok(Vec::new());
        }
        let mut scanner = SearchScanner::new(needle);

        scanner.scan_table(
            tx.all_rows("person").map_err(map_kit_err)?,
            "person",
            "preferred_name",
            &["preferred_name", "legal_name"],
        );
        scanner.scan_table(
            tx.all_rows("institution").map_err(map_kit_err)?,
            "institution",
            "name",
            &["name"],
        );
        scanner.scan_table(
            tx.all_rows("account").map_err(map_kit_err)?,
            "account",
            "name",
            &["name", "notes", "last4"],
        );
        scanner.scan_table(
            tx.all_rows("login").map_err(map_kit_err)?,
            "login",
            "username",
            &["last4"],
        );

        let optional_tables: &[(&str, &str, &[&str])] = &[
            ("benefits_record", "program_name", &["program_name", "notes"]),
            ("property", "nickname", &["nickname", "notes"]),
            (
                "policy",
                "carrier_name",
                &["carrier_name", "policy_type", "notes", "last4"],
            ),
            (
                "vehicle",
                "nickname",
                &["nickname", "make", "model", "plate", "notes", "vin_last"],
            ),
            (
                "service",
                "name",
                &["name", "provider_name", "notes", "last4"],
            ),
            ("loyalty_program", "name", &["name", "unit", "notes"]),
            (
                "identity_document",
                "doc_type",
                &[
                    "doc_type",
                    "issuing_region",
                    "name_on_document",
                    "notes",
                    "last4",
                ],
            ),
        ];

        for &(table, label_col, fields) in optional_tables {
            if let Ok(rows) = tx.all_rows(table) {
                scanner.scan_table(rows, table, label_col, fields);
            }
        }

        let mut hits = scanner.hits;
        hits.sort_by(|a, b| {
            (&a.table, a.record_id, &a.field).cmp(&(&b.table, b.record_id, &b.field))
        });
        Ok(hits)
    }
}

#[cfg(feature = "engine")]
pub use engine_search::search_in_txn;
