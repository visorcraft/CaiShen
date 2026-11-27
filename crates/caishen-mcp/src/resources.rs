use caishen_core::Date;
use serde_json::{json, Value};

use crate::backend::{McpBackend, McpBackendError};

/// Static definition of an MCP resource exposed by CaiShen.
#[derive(Debug, Clone, Copy)]
pub struct McpResourceDef {
    pub uri: &'static str,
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
        description: "Derived upcoming deadlines, renewals, warranties, annual fees, tax installments, and contribution room milestones.",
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

pub fn all_resources() -> &'static [McpResourceDef] {
    RESOURCES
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

fn parse_date_value(val: &Value) -> Option<Date> {
    if let Some(s) = val.as_str() {
        return Date::parse_iso(s.trim());
    }
    serde_json::from_value::<Date>(val.clone()).ok()
}

fn fetch_today<B: McpBackend>(backend: &B) -> Result<Date, McpBackendError> {
    let val = backend.call_rpc("today", Value::Null)?.value;
    parse_date_value(&val)
        .ok_or_else(|| McpBackendError::internal("invalid today date returned by backend"))
}

pub fn read_resource<B: McpBackend>(backend: &B, uri: &str) -> Result<Value, McpBackendError> {
    let payload = match uri {
        "caishen://status" => {
            let status = backend.call_rpc("book_status", Value::Null)?.value;
            let today = fetch_today(backend)?;
            json!({ "book_status": status, "today": today.to_string() })
        }
        "caishen://about" => backend.call_rpc("get_about_info", Value::Null)?.value,
        "caishen://people" => {
            let people = backend.call_rpc("list_people", Value::Null)?.value;
            json!({ "people": people })
        }
        "caishen://accounts" => backend.call_rpc("accounts_view", Value::Null)?.value,
        "caishen://needs-review" => backend.call_rpc("needs_review_view", Value::Null)?.value,
        "caishen://net-worth" => backend.call_rpc("net_worth_overview", Value::Null)?.value,
        "caishen://budget" => {
            let today = fetch_today(backend)?;
            backend
                .call_rpc(
                    "get_budget_view",
                    json!({ "year": today.year(), "month": today.month() }),
                )?
                .value
        }
        "caishen://agenda" => backend.call_rpc("get_agenda", Value::Null)?.value,
        "caishen://contributions" => {
            let today = fetch_today(backend)?;
            backend
                .call_rpc("contributions_overview", json!({ "tax_year": today.year() }))?
                .value
        }
        "caishen://tax" => {
            let tax_years = backend.call_rpc("list_tax_years", Value::Null)?.value;
            let pinned_links = backend.call_rpc("list_pinned_links", Value::Null)?.value;
            json!({
                "tax_years": tax_years,
                "pinned_links": pinned_links,
            })
        }
        "caishen://loyalty" => {
            let programs = backend.call_rpc("list_loyalty_programs", Value::Null)?.value;
            json!({ "programs": programs })
        }
        "caishen://identity" => {
            let documents = backend
                .call_rpc("list_identity_documents", Value::Null)?
                .value;
            let latest_credit_scores = backend
                .call_rpc("list_latest_credit_scores", Value::Null)?
                .value;
            json!({
                "documents": documents,
                "latest_credit_scores": latest_credit_scores,
            })
        }
        _ => {
            return Err(McpBackendError::not_found(
                "resource_not_found",
                format!("unknown resource URI: {uri}"),
            ));
        }
    };

    let text = serde_json::to_string_pretty(&payload).unwrap_or_else(|_| "{}".to_string());
    Ok(json!({
        "contents": [
            {
                "uri": uri,
                "mimeType": "application/json",
                "text": text,
            }
        ]
    }))
}
