use caishen_core::{decode_base64, Date};
use serde_json::{json, Value};
use zeroize::Zeroizing;

use crate::backend::{McpBackend, McpBackendError};

/// Maximum raw attachment size for an inline MCP response.
pub const MAX_MCP_ATTACHMENT_RESOURCE_BYTES: usize = 10 * 1024 * 1024;

/// Static definition of an MCP resource exposed by CaiShen.
#[derive(Debug, Clone, Copy)]
pub struct McpResourceDef {
    pub uri: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub mime_type: &'static str,
}

/// Static definition of a dynamic MCP URI template (`resources/templates/list`).
#[derive(Debug, Clone, Copy)]
pub struct McpResourceTemplateDef {
    pub uri_template: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub mime_type: &'static str,
}

const RESOURCES: &[McpResourceDef] = &[
    McpResourceDef {
        uri: "caishen://status",
        name: "Book Status",
        description: "Current CaiShen ledger settings, reporting currency, time zone, and civil today.",
        mime_type: "application/json",
    },
    McpResourceDef {
        uri: "caishen://about",
        name: "About CaiShen",
        description: "CaiShen product metadata, version, schema version, origin, and GPL-3.0-only license.",
        mime_type: "application/json",
    },
    McpResourceDef {
        uri: "caishen://people",
        name: "Household People",
        description: "All household members and entities registered in the ledger.",
        mime_type: "application/json",
    },
    McpResourceDef {
        uri: "caishen://accounts",
        name: "Accounts Register",
        description: "Full open accounts register with latest balances, staleness, owners, footer totals, and today's snapshot.",
        mime_type: "application/json",
    },
    McpResourceDef {
        uri: "caishen://needs-review",
        name: "Needs Review Queue",
        description: "Accounts with stale or unknown balances needing a balance update or unchanged confirmation.",
        mime_type: "application/json",
    },
    McpResourceDef {
        uri: "caishen://net-worth",
        name: "Net Worth Overview",
        description: "Live household net worth by bucket, historical snapshots, and entity inclusion setting.",
        mime_type: "application/json",
    },
    McpResourceDef {
        uri: "caishen://budget",
        name: "Current Month Budget",
        description: "Monthly budget lines, employments, income lines, housing facts, and totals for the book's civil month.",
        mime_type: "application/json",
    },
    McpResourceDef {
        uri: "caishen://agenda",
        name: "Upcoming Agenda",
        description: "Derived upcoming deadlines, renewals, warranties, annual fees, sign-up bonuses, tax installments, and contribution room milestones.",
        mime_type: "application/json",
    },
    McpResourceDef {
        uri: "caishen://contributions",
        name: "Current Year Contributions",
        description: "Retirement and education contribution limits, posted entries, and shared remaining employee room for the current civil year.",
        mime_type: "application/json",
    },
    McpResourceDef {
        uri: "caishen://tax",
        name: "Tax Years and Pinned Links",
        description: "Estimated tax years, quarterly installments, payment summaries, and pinned tax document links.",
        mime_type: "application/json",
    },
    McpResourceDef {
        uri: "caishen://loyalty",
        name: "Loyalty Programs",
        description: "Tracked points and miles programs, linked earner accounts, balances, and expiration dates.",
        mime_type: "application/json",
    },
    McpResourceDef {
        uri: "caishen://identity",
        name: "Identity Documents and Credit Scores",
        description: "Non-secret identity document metadata (with expiry countdowns) and latest credit scores by person and bureau.",
        mime_type: "application/json",
    },
];

const RESOURCE_TEMPLATES: &[McpResourceTemplateDef] = &[
    McpResourceTemplateDef {
        uri_template: "caishen://accounts/{account_id}",
        name: "Account Detail",
        description: "Account detail row with balances, owners, notes, and active sign-up bonuses.",
        mime_type: "application/json",
    },
    McpResourceTemplateDef {
        uri_template: "caishen://accounts/{account_id}/observations",
        name: "Account Balance Observations",
        description: "Latest 100 balance observations for a single account, newest first. Use manage_accounts(action: \"list_observations\") with an explicit limit for deeper history.",
        mime_type: "application/json",
    },
    McpResourceTemplateDef {
        uri_template: "caishen://people/{person_id}",
        name: "Person Detail",
        description: "Redacted household member or entity detail (dob and tax_id omitted).",
        mime_type: "application/json",
    },
    McpResourceTemplateDef {
        uri_template: "caishen://properties/{property_id}",
        name: "Property Detail & Valuation History",
        description: "Real estate property metadata with equity and historical valuation observations.",
        mime_type: "application/json",
    },
    McpResourceTemplateDef {
        uri_template: "caishen://policies/{policy_id}",
        name: "Policy Detail & Cash Value History",
        description: "Insurance policy coverages, beneficiaries, and cash value observation history.",
        mime_type: "application/json",
    },
    McpResourceTemplateDef {
        uri_template: "caishen://vehicles/{vehicle_id}",
        name: "Vehicle Detail, Odometer & Values",
        description: "Vehicle metadata, warranties, odometer readings, and valuation history.",
        mime_type: "application/json",
    },
    McpResourceTemplateDef {
        uri_template: "caishen://budget/{year}/{month}",
        name: "Monthly Budget View",
        description: "Budget lines, employments, income lines, housing facts, and totals for a specific YYYY/M.",
        mime_type: "application/json",
    },
    McpResourceTemplateDef {
        uri_template: "caishen://contributions/{tax_year}",
        name: "Tax-Year Contributions Overview",
        description: "Retirement and education contribution limits, entries, and remaining room for a tax year.",
        mime_type: "application/json",
    },
    McpResourceTemplateDef {
        uri_template: "caishen://tax/{tax_year_id}",
        name: "Tax Year Detail",
        description: "Installments, payment credit allocation, and pinned links for one tax year.",
        mime_type: "application/json",
    },
    McpResourceTemplateDef {
        uri_template: "caishen://loyalty/{program_id}",
        name: "Loyalty Program Detail & History",
        description: "Loyalty program metadata, balance observations, and recent activity log.",
        mime_type: "application/json",
    },
    McpResourceTemplateDef {
        uri_template: "caishen://snapshots/{as_of}",
        name: "Snapshot On Date",
        description: "Stored net worth snapshot and live valuation as of an ISO date (YYYY-MM-DD).",
        mime_type: "application/json",
    },
    McpResourceTemplateDef {
        uri_template: "caishen://attachments/{attachment_id}",
        name: "Encrypted Attachment Content",
        description: "Native MCP text or binary blob payload for an encrypted ledger attachment.",
        mime_type: "application/octet-stream",
    },
];

pub fn all_resources() -> &'static [McpResourceDef] {
    RESOURCES
}

pub fn all_resource_templates() -> &'static [McpResourceTemplateDef] {
    RESOURCE_TEMPLATES
}

pub fn list_resources_json() -> Value {
    let items: Vec<Value> = RESOURCES
        .iter()
        .map(|r| {
            json!({
                "uri": r.uri,
                "name": r.name,
                "description": r.description,
                "mimeType": r.mime_type,
            })
        })
        .collect();
    json!({ "resources": items })
}

pub fn list_resource_templates_json() -> Value {
    let items: Vec<Value> = RESOURCE_TEMPLATES
        .iter()
        .map(|t| {
            json!({
                "uriTemplate": t.uri_template,
                "name": t.name,
                "description": t.description,
                "mimeType": t.mime_type,
            })
        })
        .collect();
    json!({ "resourceTemplates": items })
}

pub(crate) fn parse_date_value(val: &Value) -> Option<Date> {
    if let Some(s) = val.as_str() {
        return Date::parse_iso(s.trim());
    }
    serde_json::from_value::<Date>(val.clone()).ok()
}

pub(crate) fn fetch_today<B: McpBackend>(backend: &B) -> Result<Date, McpBackendError> {
    let val = backend.call_rpc("today", Value::Null)?.value;
    parse_date_value(&val)
        .ok_or_else(|| McpBackendError::internal("invalid today date returned by backend"))
}

fn parse_positive_id(raw: &str, label: &str) -> Result<i64, McpBackendError> {
    raw.parse::<i64>()
        .ok()
        .filter(|&v| v > 0)
        .ok_or_else(|| McpBackendError::bad_request("invalid_uri", format!("invalid {label}: {raw}")))
}

pub(crate) fn is_text_mime(lower: &str) -> bool {
    lower.starts_with("text/")
        || lower == "application/json"
        || lower == "application/xml"
        || lower == "application/csv"
        || lower.ends_with("+json")
        || lower.ends_with("+xml")
}

fn json_resource_response(uri: &str, payload: &Value) -> Value {
    let text = serde_json::to_string_pretty(payload).unwrap_or_else(|_| "{}".to_string());
    json!({
        "contents": [
            {
                "uri": uri,
                "mimeType": "application/json",
                "text": text,
            }
        ]
    })
}

pub fn read_resource<B: McpBackend>(backend: &B, uri: &str) -> Result<Value, McpBackendError> {
    // 1. Static resources (12)
    let static_payload = match uri {
        "caishen://status" => {
            let status = backend.call_rpc("book_status", Value::Null)?.value;
            let today = fetch_today(backend)?;
            Some(json!({ "book_status": status, "today": today.to_string() }))
        }
        "caishen://about" => Some(backend.call_rpc("get_about_info", Value::Null)?.value),
        "caishen://people" => {
            let people = backend.call_rpc("list_people", Value::Null)?.value;
            Some(json!({ "people": people }))
        }
        "caishen://accounts" => Some(backend.call_rpc("accounts_view", Value::Null)?.value),
        "caishen://needs-review" => Some(backend.call_rpc("needs_review_view", Value::Null)?.value),
        "caishen://net-worth" => Some(backend.call_rpc("net_worth_overview", Value::Null)?.value),
        "caishen://budget" => {
            let today = fetch_today(backend)?;
            Some(
                backend
                    .call_rpc(
                        "get_budget_view",
                        json!({ "year": today.year(), "month": today.month() }),
                    )?
                    .value,
            )
        }
        "caishen://agenda" => Some(backend.call_rpc("get_agenda", Value::Null)?.value),
        "caishen://contributions" => {
            let today = fetch_today(backend)?;
            Some(
                backend
                    .call_rpc("contributions_overview", json!({ "tax_year": today.year() }))?
                    .value,
            )
        }
        "caishen://tax" => {
            let tax_years = backend.call_rpc("list_tax_years", Value::Null)?.value;
            let pinned_links = backend.call_rpc("list_pinned_links", Value::Null)?.value;
            Some(json!({
                "tax_years": tax_years,
                "pinned_links": pinned_links,
            }))
        }
        "caishen://loyalty" => {
            let programs = backend.call_rpc("list_loyalty_programs", Value::Null)?.value;
            Some(json!({ "programs": programs }))
        }
        "caishen://identity" => {
            let documents = backend
                .call_rpc("list_identity_documents", Value::Null)?
                .value;
            let latest_credit_scores = backend
                .call_rpc("list_latest_credit_scores", Value::Null)?
                .value;
            Some(json!({
                "documents": documents,
                "latest_credit_scores": latest_credit_scores,
            }))
        }
        _ => None,
    };

    if let Some(payload) = static_payload {
        return Ok(json_resource_response(uri, &payload));
    }

    // 2. Dynamic URI templates (12)
    let Some(path) = uri.strip_prefix("caishen://") else {
        return Err(McpBackendError::not_found(
            "resource_not_found",
            format!("unknown resource URI: {uri}"),
        ));
    };
    let segments: Vec<&str> = path.split('/').collect();
    match segments.as_slice() {
        ["accounts", id_str] => {
            let account_id = parse_positive_id(id_str, "account_id")?;
            let account = backend
                .call_rpc("get_account", json!({ "account_id": account_id }))?
                .value;
            let signup_bonuses = backend
                .call_rpc("list_signup_bonuses", json!({ "account_id": account_id }))
                .map(|r| r.value)
                .unwrap_or_else(|_| json!([]));
            Ok(json_resource_response(
                uri,
                &json!({ "account": account, "signup_bonuses": signup_bonuses }),
            ))
        }
        ["accounts", id_str, "observations"] => {
            const LIMIT: usize = 100;
            let account_id = parse_positive_id(id_str, "account_id")?;
            let observations = backend
                .call_rpc(
                    "list_balance_observations",
                    json!({ "account_id": account_id, "limit": LIMIT + 1 }),
                )?
                .value;
            let Value::Array(mut rows) = observations else {
                return Err(McpBackendError::internal(
                    "invalid balance observations payload",
                ));
            };
            let truncated = rows.len() > LIMIT;
            rows.truncate(LIMIT);
            Ok(json_resource_response(
                uri,
                &json!({
                    "account_id": account_id,
                    "limit": LIMIT,
                    "count": rows.len(),
                    "truncated": truncated,
                    "observations": rows,
                }),
            ))
        }
        ["people", id_str] => {
            let person_id = parse_positive_id(id_str, "person_id")?;
            let person = backend
                .call_rpc("get_person", json!({ "person_id": person_id }))?
                .value;
            Ok(json_resource_response(uri, &person))
        }
        ["properties", id_str] => {
            let property_id = parse_positive_id(id_str, "property_id")?;
            let props = backend
                .call_rpc(
                    "list_properties",
                    json!({ "include_closed": true, "include_entities": true }),
                )?
                .value;
            let prop_rows = props
                .get("rows")
                .and_then(Value::as_array)
                .or_else(|| props.as_array().and_then(|a| a.first()).and_then(Value::as_array))
                .or_else(|| props.as_array());
            let property = prop_rows
                .and_then(|arr| arr.iter().find(|p| p.get("id").and_then(Value::as_i64) == Some(property_id)))
                .cloned()
                .ok_or_else(|| {
                    McpBackendError::not_found(
                        "resource_not_found",
                        format!("property {property_id} not found"),
                    )
                })?;
            let values = backend
                .call_rpc("list_property_values", json!({ "property_id": property_id }))?
                .value;
            Ok(json_resource_response(
                uri,
                &json!({ "property": property, "values": values }),
            ))
        }
        ["policies", id_str] => {
            let policy_id = parse_positive_id(id_str, "policy_id")?;
            let policies = backend
                .call_rpc("list_policies", json!({ "include_entities": true }))?
                .value;
            let policy = policies
                .as_array()
                .and_then(|arr| arr.iter().find(|p| p.get("id").and_then(Value::as_i64) == Some(policy_id)))
                .cloned()
                .ok_or_else(|| {
                    McpBackendError::not_found(
                        "resource_not_found",
                        format!("policy {policy_id} not found"),
                    )
                })?;
            let cash_values = backend
                .call_rpc("list_policy_cash_values", json!({ "policy_id": policy_id }))?
                .value;
            Ok(json_resource_response(
                uri,
                &json!({ "policy": policy, "cash_values": cash_values }),
            ))
        }
        ["vehicles", id_str] => {
            let vehicle_id = parse_positive_id(id_str, "vehicle_id")?;
            let vehicles = backend
                .call_rpc("list_vehicles", json!({ "include_entities": true }))?
                .value;
            let vehicle = vehicles
                .as_array()
                .and_then(|arr| arr.iter().find(|v| v.get("id").and_then(Value::as_i64) == Some(vehicle_id)))
                .cloned()
                .ok_or_else(|| {
                    McpBackendError::not_found(
                        "resource_not_found",
                        format!("vehicle {vehicle_id} not found"),
                    )
                })?;
            let odometers = backend
                .call_rpc("list_vehicle_odometers", json!({ "vehicle_id": vehicle_id }))?
                .value;
            let values = backend
                .call_rpc("list_vehicle_values", json!({ "vehicle_id": vehicle_id }))?
                .value;
            Ok(json_resource_response(
                uri,
                &json!({
                    "vehicle": vehicle,
                    "odometers": odometers,
                    "values": values,
                }),
            ))
        }
        ["budget", year_str, month_str] => {
            let year: i32 = year_str
                .parse()
                .map_err(|_| McpBackendError::bad_request("invalid_uri", format!("invalid year: {year_str}")))?;
            let month: u8 = month_str
                .parse()
                .ok()
                .filter(|&m| (1..=12).contains(&m))
                .ok_or_else(|| McpBackendError::bad_request("invalid_uri", format!("invalid month: {month_str}")))?;
            let budget = backend
                .call_rpc("get_budget_view", json!({ "year": year, "month": month }))?
                .value;
            Ok(json_resource_response(uri, &budget))
        }
        ["contributions", year_str] => {
            let tax_year: i32 = year_str
                .parse()
                .map_err(|_| McpBackendError::bad_request("invalid_uri", format!("invalid tax_year: {year_str}")))?;
            let overview = backend
                .call_rpc("contributions_overview", json!({ "tax_year": tax_year }))?
                .value;
            Ok(json_resource_response(uri, &overview))
        }
        ["tax", id_str] => {
            let tax_year_id = parse_positive_id(id_str, "tax_year_id")?;
            let tax_year = backend
                .call_rpc("get_tax_year", json!({ "id": tax_year_id }))?
                .value;
            let links = backend
                .call_rpc("list_pinned_links", json!({ "tax_year_id": tax_year_id }))?
                .value;
            Ok(json_resource_response(
                uri,
                &json!({ "tax_year": tax_year, "pinned_links": links }),
            ))
        }
        ["loyalty", id_str] => {
            let program_id = parse_positive_id(id_str, "program_id")?;
            let program = backend
                .call_rpc("get_loyalty_program", json!({ "id": program_id }))?
                .value;
            let observations = backend
                .call_rpc(
                    "list_loyalty_observations",
                    json!({ "program_id": program_id }),
                )?
                .value;
            let activities = backend
                .call_rpc(
                    "list_loyalty_activities",
                    json!({ "program_id": program_id }),
                )?
                .value;
            Ok(json_resource_response(
                uri,
                &json!({
                    "program": program,
                    "observations": observations,
                    "activities": activities,
                }),
            ))
        }
        ["snapshots", as_of_str] => {
            let as_of = Date::parse_iso(as_of_str).ok_or_else(|| {
                McpBackendError::bad_request(
                    "invalid_uri",
                    format!("snapshot date must be YYYY-MM-DD, got: {as_of_str}"),
                )
            })?;
            let snapshot = backend
                .call_rpc("snapshot_on", json!({ "as_of": as_of.to_string() }))?
                .value;
            let live = backend
                .call_rpc("live_net_worth_as_of", json!({ "as_of": as_of.to_string() }))
                .map(|r| r.value)
                .unwrap_or(Value::Null);
            Ok(json_resource_response(
                uri,
                &json!({
                    "as_of": as_of.to_string(),
                    "snapshot": snapshot,
                    "live_as_of": live,
                }),
            ))
        }
        ["attachments", id_str] => {
            let attachment_id = parse_positive_id(id_str, "attachment_id")?;
            let payload = backend
                .call_rpc(
                    "read_attachment_bytes",
                    json!({
                        "attachment_id": attachment_id,
                        "max_bytes": MAX_MCP_ATTACHMENT_RESOURCE_BYTES,
                    }),
                )?
                .value;
            let mime = payload
                .pointer("/meta/mime_type")
                .and_then(Value::as_str)
                .unwrap_or("application/octet-stream");
            let b64 = payload
                .get("bytes_base64")
                .and_then(Value::as_str)
                .ok_or_else(|| {
                    McpBackendError::internal("attachment payload missing bytes_base64")
                })?;
            let decoded = Zeroizing::new(decode_base64(b64).map_err(|_| {
                McpBackendError::internal("attachment payload contains invalid base64")
            })?);
            if is_text_mime(&mime.to_ascii_lowercase()) {
                if let Ok(utf8) = std::str::from_utf8(&decoded) {
                    return Ok(json!({
                        "contents": [
                            {
                                "uri": uri,
                                "mimeType": mime,
                                "text": utf8,
                            }
                        ]
                    }));
                }
            }
            Ok(json!({
                "contents": [
                    {
                        "uri": uri,
                        "mimeType": mime,
                        "blob": b64,
                    }
                ]
            }))
        }
        _ => Err(McpBackendError::not_found(
            "resource_not_found",
            format!("unknown resource URI: {uri}"),
        )),
    }
}
