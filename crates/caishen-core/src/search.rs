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
    use mongreldb_kit::Transaction;
    use serde_json::Value;

    use crate::book::map_kit_err;
    use crate::BookError;

    use super::SearchHit;

    /// Searches ONLY the four allowed non-secret sources across the book:
    /// 1. Names (`person.preferred_name`, `person.legal_name`, `account.name`)
    /// 2. Institution names (`institution.name`)
    /// 3. Ordinary notes (`account.notes`)
    /// 4. Non-secret `last4` handles (`account.last4`, `login.last4`)
    ///
    /// Encrypted columns (`person.dob`, `person.tax_id`, `login.password`, `login_secret.secret`)
    /// and `account.secret_note` are never read or matched.
    pub fn search_in_txn(tx: &Transaction<'_>, query: &str) -> Result<Vec<SearchHit>, BookError> {
        let needle = query.trim().to_lowercase();
        if needle.is_empty() {
            return Ok(Vec::new());
        }

        let mut hits = Vec::new();

        for row in tx.all_rows("person").map_err(map_kit_err)? {
            let id = row.values.get("id").and_then(Value::as_i64).unwrap_or(0);
            let label = row
                .values
                .get("preferred_name")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            for field in ["preferred_name", "legal_name"] {
                if let Some(val) = row.values.get(field).and_then(Value::as_str) {
                    if val.to_lowercase().contains(&needle) {
                        hits.push(SearchHit {
                            table: "person".to_string(),
                            record_id: id,
                            field: field.to_string(),
                            label: label.clone(),
                        });
                    }
                }
            }
        }

        for row in tx.all_rows("institution").map_err(map_kit_err)? {
            let id = row.values.get("id").and_then(Value::as_i64).unwrap_or(0);
            if let Some(name) = row.values.get("name").and_then(Value::as_str) {
                if name.to_lowercase().contains(&needle) {
                    hits.push(SearchHit {
                        table: "institution".to_string(),
                        record_id: id,
                        field: "name".to_string(),
                        label: name.to_string(),
                    });
                }
            }
        }

        for row in tx.all_rows("account").map_err(map_kit_err)? {
            let id = row.values.get("id").and_then(Value::as_i64).unwrap_or(0);
            let label = row
                .values
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            for field in ["name", "notes", "last4"] {
                if let Some(val) = row.values.get(field).and_then(Value::as_str) {
                    if val.to_lowercase().contains(&needle) {
                        hits.push(SearchHit {
                            table: "account".to_string(),
                            record_id: id,
                            field: field.to_string(),
                            label: label.clone(),
                        });
                    }
                }
            }
        }

        for row in tx.all_rows("login").map_err(map_kit_err)? {
            let id = row.values.get("id").and_then(Value::as_i64).unwrap_or(0);
            let label = row
                .values
                .get("username")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            if let Some(val) = row.values.get("last4").and_then(Value::as_str) {
                if val.to_lowercase().contains(&needle) {
                    hits.push(SearchHit {
                        table: "login".to_string(),
                        record_id: id,
                        field: "last4".to_string(),
                        label,
                    });
                }
            }
        }

        if let Ok(benefit_rows) = tx.all_rows("benefits_record") {
            for row in benefit_rows {
                let id = row.values.get("id").and_then(Value::as_i64).unwrap_or(0);
                let label = row
                    .values
                    .get("program_name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                for field in ["program_name", "notes"] {
                    if let Some(val) = row.values.get(field).and_then(Value::as_str) {
                        if val.to_lowercase().contains(&needle) {
                            hits.push(SearchHit {
                                table: "benefits_record".to_string(),
                                record_id: id,
                                field: field.to_string(),
                                label: label.clone(),
                            });
                        }
                    }
                }
            }
        }

        if let Ok(prop_rows) = tx.all_rows("property") {
            for row in prop_rows {
                let id = row.values.get("id").and_then(Value::as_i64).unwrap_or(0);
                let label = row
                    .values
                    .get("nickname")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                for field in ["nickname", "notes"] {
                    if let Some(val) = row.values.get(field).and_then(Value::as_str) {
                        if val.to_lowercase().contains(&needle) {
                            hits.push(SearchHit {
                                table: "property".to_string(),
                                record_id: id,
                                field: field.to_string(),
                                label: label.clone(),
                            });
                        }
                    }
                }
            }
        }

        if let Ok(pol_rows) = tx.all_rows("policy") {
            for row in pol_rows {
                let id = row.values.get("id").and_then(Value::as_i64).unwrap_or(0);
                let label = row
                    .values
                    .get("carrier_name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                for field in ["carrier_name", "policy_type", "notes", "last4"] {
                    if let Some(val) = row.values.get(field).and_then(Value::as_str) {
                        if val.to_lowercase().contains(&needle) {
                            hits.push(SearchHit {
                                table: "policy".to_string(),
                                record_id: id,
                                field: field.to_string(),
                                label: label.clone(),
                            });
                        }
                    }
                }
            }
        }

        if let Ok(veh_rows) = tx.all_rows("vehicle") {
            for row in veh_rows {
                let id = row.values.get("id").and_then(Value::as_i64).unwrap_or(0);
                let label = row
                    .values
                    .get("nickname")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                for field in ["nickname", "make", "model", "plate", "notes", "vin_last"] {
                    if let Some(val) = row.values.get(field).and_then(Value::as_str) {
                        if val.to_lowercase().contains(&needle) {
                            hits.push(SearchHit {
                                table: "vehicle".to_string(),
                                record_id: id,
                                field: field.to_string(),
                                label: label.clone(),
                            });
                        }
                    }
                }
            }
        }

        if let Ok(svc_rows) = tx.all_rows("service") {
            for row in svc_rows {
                let id = row.values.get("id").and_then(Value::as_i64).unwrap_or(0);
                let label = row
                    .values
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                for field in ["name", "provider_name", "notes", "last4"] {
                    if let Some(val) = row.values.get(field).and_then(Value::as_str) {
                        if val.to_lowercase().contains(&needle) {
                            hits.push(SearchHit {
                                table: "service".to_string(),
                                record_id: id,
                                field: field.to_string(),
                                label: label.clone(),
                            });
                        }
                    }
                }
            }
        }

        if let Ok(loy_rows) = tx.all_rows("loyalty_program") {
            for row in loy_rows {
                let id = row.values.get("id").and_then(Value::as_i64).unwrap_or(0);
                let label = row
                    .values
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                for field in ["name", "unit", "notes"] {
                    if let Some(val) = row.values.get(field).and_then(Value::as_str) {
                        if val.to_lowercase().contains(&needle) {
                            hits.push(SearchHit {
                                table: "loyalty_program".to_string(),
                                record_id: id,
                                field: field.to_string(),
                                label: label.clone(),
                            });
                        }
                    }
                }
            }
        }

        if let Ok(doc_rows) = tx.all_rows("identity_document") {
            for row in doc_rows {
                let id = row.values.get("id").and_then(Value::as_i64).unwrap_or(0);
                let label = row
                    .values
                    .get("doc_type")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                for field in [
                    "doc_type",
                    "issuing_region",
                    "name_on_document",
                    "notes",
                    "last4",
                ] {
                    if let Some(val) = row.values.get(field).and_then(Value::as_str) {
                        if val.to_lowercase().contains(&needle) {
                            hits.push(SearchHit {
                                table: "identity_document".to_string(),
                                record_id: id,
                                field: field.to_string(),
                                label: label.clone(),
                            });
                        }
                    }
                }
            }
        }

        hits.sort_by(|a, b| {
            (&a.table, a.record_id, &a.field).cmp(&(&b.table, b.record_id, &b.field))
        });
        Ok(hits)
    }
}

#[cfg(feature = "engine")]
pub use engine_search::search_in_txn;
