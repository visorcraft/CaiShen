use std::sync::OnceLock;

use caishen_core::{
    ACCOUNT_KINDS, BUDGET_AMOUNT_KINDS, BUDGET_CADENCE_NAMES, CONTRIBUTION_SOURCES,
    CUSTOM_COLUMN_TYPES, EXPECTED_INFLOW_STATUSES, LOYALTY_PROGRAM_KINDS, PAYROLL_SPLIT_KINDS,
    PAY_BASIS_KINDS, PERSON_KINDS, PROPERTY_KINDS,
};
use serde_json::{json, Value};

/// How an MCP tool routes into [`crate::McpBackend`] or [`crate::McpServer`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ToolDispatchKind {
    /// High-level ergonomic AI helper implemented in [`crate::McpServer`].
    Ergonomic,
    /// Direct CaiShen host RPC method routed via [`crate::McpBackend::call_rpc`].
    Rpc(&'static str),
    /// Server-side encrypted backup into configured backup directory (no client path).
    Backup,
    /// Maintenance compaction on the open encrypted book.
    Compact,
    /// Spreadsheet import preview (`.xlsx` / `.ods`).
    PreviewImport,
}

/// Complete MCP tool definition including JSON Schema and MCP 2025-03-26 annotations.
#[derive(Debug, Clone)]
pub struct McpToolDef {
    pub name: &'static str,
    pub description: &'static str,
    pub kind: ToolDispatchKind,
    pub read_only: bool,
    pub destructive: bool,
    pub idempotent: bool,
    pub input_schema: Value,
}

fn empty_schema() -> Value {
    json!({
        "type": "object",
        "properties": {},
        "additionalProperties": false
    })
}

fn id_schema(key: &str, desc: &str) -> Value {
    json!({
        "type": "object",
        "properties": {
            key: { "type": "integer", "description": desc }
        },
        "required": [key],
        "additionalProperties": false
    })
}

fn opt_person_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "person_id": { "type": ["integer", "null"], "description": "Optional person ID filter." }
        }
    })
}

fn opt_person_entities_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "person_id": { "type": ["integer", "null"], "description": "Optional person ID filter." },
            "include_entities": { "type": ["boolean", "null"], "description": "Optional override for including entities." }
        }
    })
}

fn register_filter_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "person_id": { "type": ["integer", "null"], "description": "Filter rows owned by this person ID." },
            "include_closed": { "type": "boolean", "description": "Include closed accounts (default false)." },
            "include_entities": { "type": ["boolean", "null"], "description": "Override book entity-inclusion toggle." },
            "kinds": { "type": ["array", "null"], "items": { "type": "string" }, "description": "Optional account kind whitelist." },
            "bucket": { "type": ["string", "null"], "description": "Optional net worth bucket filter." },
            "as_of": { "type": ["string", "null"], "description": "Optional ISO date YYYY-MM-DD." },
            "filter_field": { "type": ["string", "null"], "description": "Non-secret filterable column name." },
            "filter_value": { "type": ["string", "null"], "description": "Substring or value to match." },
            "sort_by": { "type": ["string", "null"], "description": "Non-secret sortable column name." },
            "sort_dir": { "type": "string", "enum": ["asc", "desc"], "description": "Sort direction." }
        }
    })
}

fn as_of_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "as_of": { "type": ["string", "null"], "description": "Optional ISO date YYYY-MM-DD (defaults to book civil today)." }
        }
    })
}

fn undo_token_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "undo_token": { "type": "string", "description": "Server-issued opaque UUID undo token returned by a previous edit." }
        },
        "required": ["undo_token"],
        "additionalProperties": false
    })
}

fn save_balance_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "account_id": { "type": "integer", "description": "Target account ID." },
            "expected_version": { "type": "integer", "description": "Current optimistic concurrency version of the account." },
            "idempotency_key": { "type": "string", "description": "Unique UUID v4 for idempotent retry safety." },
            "edit": {
                "description": "BalanceEdit enum: {\"Set\": {\"amount\": <i64|null>, \"as_of\": \"YYYY-MM-DD\"}}, {\"Correct\": {\"amount\": <i64|null>, \"as_of\": \"YYYY-MM-DD\", \"correction_of\": <obs_id>}}, or \"ConfirmUnchanged\"."
            }
        },
        "required": ["account_id", "expected_version", "idempotency_key", "edit"]
    })
}

fn new_property_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "nickname": { "type": "string" },
            "kind": { "type": "string", "enum": PROPERTY_KINDS, "description": "Property kind." },
            "street": { "type": ["string", "null"] },
            "locality": { "type": ["string", "null"] },
            "region": { "type": ["string", "null"] },
            "postal_code": { "type": ["string", "null"] },
            "country": { "type": ["string", "null"] },
            "primary_owner_id": { "type": "integer" },
            "additional_owner_ids": { "type": "array", "items": { "type": "integer" } },
            "acquired_on": { "type": ["string", "null"] },
            "closed_on": { "type": ["string", "null"] },
            "value_basis": { "type": ["string", "null"] },
            "hoa_amount": { "type": ["integer", "null"] },
            "hoa_cadence": { "type": ["string", "null"] },
            "property_tax_amount": { "type": ["integer", "null"] },
            "property_tax_cadence": { "type": ["string", "null"] },
            "linked_loan_id": { "type": ["integer", "null"] },
            "linked_policy_id": { "type": ["integer", "null"] },
            "bucket": { "type": ["string", "null"] },
            "counts_toward_net_worth": { "type": ["boolean", "null"] },
            "business": { "type": ["boolean", "null"] },
            "notes": { "type": ["string", "null"] }
        },
        "required": ["nickname", "kind", "primary_owner_id", "additional_owner_ids"]
    })
}

fn update_property_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "id": { "type": "integer" },
            "expected_version": { "type": "integer" },
            "nickname": { "type": "string" },
            "kind": { "type": "string" },
            "street": { "type": ["string", "null"] },
            "locality": { "type": ["string", "null"] },
            "region": { "type": ["string", "null"] },
            "postal_code": { "type": ["string", "null"] },
            "country": { "type": ["string", "null"] },
            "primary_owner_id": { "type": "integer" },
            "additional_owner_ids": { "type": "array", "items": { "type": "integer" } },
            "acquired_on": { "type": ["string", "null"] },
            "closed_on": { "type": ["string", "null"] },
            "value_basis": { "type": ["string", "null"] },
            "hoa_amount": { "type": ["integer", "null"] },
            "hoa_cadence": { "type": ["string", "null"] },
            "property_tax_amount": { "type": ["integer", "null"] },
            "property_tax_cadence": { "type": ["string", "null"] },
            "linked_loan_id": { "type": ["integer", "null"] },
            "linked_policy_id": { "type": ["integer", "null"] },
            "bucket": { "type": "string" },
            "counts_toward_net_worth": { "type": "boolean" },
            "business": { "type": "boolean" },
            "notes": { "type": ["string", "null"] }
        },
        "required": ["id", "expected_version", "nickname", "kind", "primary_owner_id", "additional_owner_ids", "bucket", "counts_toward_net_worth", "business"]
    })
}

fn dated_value_edit_schema(id_key: &str) -> Value {
    json!({
        "type": "object",
        "properties": {
            id_key: { "type": "integer" },
            "expected_version": { "type": "integer" },
            "amount": { "type": ["integer", "null"], "description": "Value in minor units, or null to record unknown." },
            "as_of": { "type": "string", "description": "ISO date YYYY-MM-DD." }
        },
        "required": [id_key, "expected_version", "as_of"]
    })
}

fn budget_line_schema(is_update: bool) -> Value {
    let mut required = vec![
        "name",
        "amount",
        "amount_kind",
        "cadence",
        "autopay",
        "category",
        "included",
        "linked_policy_ids",
    ];
    if is_update {
        required.insert(0, "expected_version");
        required.insert(0, "id");
    }
    let mut props = json!({
        "name": { "type": "string" },
        "amount": { "type": "integer", "description": "Amount in minor units." },
        "amount_kind": { "type": "string", "enum": BUDGET_AMOUNT_KINDS },
        "cadence": { "type": "string", "enum": BUDGET_CADENCE_NAMES },
        "times_per_year": { "type": ["integer", "null"] },
        "due_rule_kind": { "type": ["string", "null"] },
        "due_day": { "type": ["integer", "null"] },
        "due_date": { "type": ["string", "null"] },
        "pay_from_account_id": { "type": ["integer", "null"] },
        "autopay": { "type": "boolean" },
        "url": { "type": ["string", "null"] },
        "category": { "type": "string" },
        "tag": { "type": ["string", "null"] },
        "included": { "type": "boolean" },
        "prepaid_through": { "type": ["string", "null"] },
        "link_kind": { "type": ["string", "null"] },
        "linked_account_id": { "type": ["integer", "null"] },
        "linked_property_id": { "type": ["integer", "null"] },
        "linked_service_id": { "type": ["integer", "null"] },
        "linked_policy_ids": { "type": "array", "items": { "type": "integer" } },
        "linked_tax_year": { "type": ["integer", "null"] },
        "notes": { "type": ["string", "null"] }
    });
    if is_update {
        props["id"] = json!({ "type": "integer" });
        props["expected_version"] = json!({ "type": "integer" });
    }
    json!({
        "type": "object",
        "properties": props,
        "required": required
    })
}

fn employment_schema(is_update: bool) -> Value {
    let mut required = vec![
        "person_id",
        "employer_name",
        "hired_on",
        "pay_amount",
        "pay_cadence",
        "pay_basis",
        "included",
    ];
    if is_update {
        required.insert(0, "expected_version");
        required.insert(0, "id");
    }
    let mut props = json!({
        "person_id": { "type": "integer" },
        "employer_name": { "type": "string" },
        "job_title": { "type": ["string", "null"] },
        "hired_on": { "type": "string", "description": "ISO date YYYY-MM-DD." },
        "ended_on": { "type": ["string", "null"] },
        "work_phone": { "type": ["string", "null"] },
        "work_address": { "type": ["string", "null"] },
        "pay_amount": { "type": "integer", "description": "Paycheck amount in minor units." },
        "pay_cadence": { "type": "string", "enum": BUDGET_CADENCE_NAMES },
        "pay_times_per_year": { "type": ["integer", "null"] },
        "pay_basis": { "type": "string", "enum": PAY_BASIS_KINDS },
        "included": { "type": "boolean" },
        "payroll_url": { "type": ["string", "null"] },
        "retirement_plan_url": { "type": ["string", "null"] },
        "employee_deferral_bps": { "type": ["integer", "null"] },
        "retirement_account_id": { "type": ["integer", "null"] },
        "match_description": { "type": ["string", "null"] },
        "match_percent_bps": { "type": ["integer", "null"] },
        "annual_match_cap": { "type": ["integer", "null"] },
        "notes": { "type": ["string", "null"] }
    });
    if is_update {
        props["id"] = json!({ "type": "integer" });
        props["expected_version"] = json!({ "type": "integer" });
    }
    json!({
        "type": "object",
        "properties": props,
        "required": required
    })
}

fn service_schema(is_update: bool) -> Value {
    let mut required = vec!["name", "provider_name", "autopay"];
    if is_update {
        required.push("clear_account_number");
        required.insert(0, "expected_version");
        required.insert(0, "id");
    }
    let mut props = json!({
        "name": { "type": "string" },
        "provider_name": { "type": "string" },
        "account_number": { "type": ["string", "null"], "description": "Encrypted secret account number." },
        "last4": { "type": ["string", "null"] },
        "login_url": { "type": ["string", "null"] },
        "login_username": { "type": ["string", "null"] },
        "service_address": { "type": ["string", "null"] },
        "property_id": { "type": ["integer", "null"] },
        "started_on": { "type": ["string", "null"] },
        "rate_text": { "type": ["string", "null"] },
        "rate_detail": { "type": ["string", "null"] },
        "rate_numeric_bps": { "type": ["integer", "null"] },
        "rate_lock_ends_on": { "type": ["string", "null"] },
        "autopay": { "type": "boolean" },
        "pay_from_account_id": { "type": ["integer", "null"] },
        "autopay_day": { "type": ["integer", "null"] },
        "prepaid_through": { "type": ["string", "null"] },
        "url": { "type": ["string", "null"] },
        "notes": { "type": ["string", "null"] }
    });
    if is_update {
        props["id"] = json!({ "type": "integer" });
        props["expected_version"] = json!({ "type": "integer" });
        props["clear_account_number"] = json!({ "type": "boolean" });
    }
    json!({
        "type": "object",
        "properties": props,
        "required": required
    })
}

fn policy_schema(is_update: bool) -> Value {
    let mut required = vec![
        "policy_type",
        "carrier_name",
        "primary_owner_id",
        "additional_owner_ids",
        "autopay",
        "linked_vehicle_ids",
        "no_autopay_warning",
    ];
    if is_update {
        required.push("clear_policy_number");
        required.push("cash_value_bucket");
        required.push("cash_value_counts_toward_net_worth");
        required.push("business");
        required.insert(0, "expected_version");
        required.insert(0, "id");
    }
    let mut props = json!({
        "policy_type": { "type": "string" },
        "carrier_name": { "type": "string" },
        "policy_number": { "type": ["string", "null"] },
        "last4": { "type": ["string", "null"] },
        "primary_owner_id": { "type": "integer" },
        "additional_owner_ids": { "type": "array", "items": { "type": "integer" } },
        "term_start": { "type": ["string", "null"] },
        "term_end": { "type": ["string", "null"] },
        "renewal_date": { "type": ["string", "null"] },
        "premium_amount": { "type": ["integer", "null"] },
        "premium_cadence": { "type": ["string", "null"] },
        "next_premium_on": { "type": ["string", "null"] },
        "autopay": { "type": "boolean" },
        "pay_from_account_id": { "type": ["integer", "null"] },
        "agent_name": { "type": ["string", "null"] },
        "agent_email": { "type": ["string", "null"] },
        "agent_phone": { "type": ["string", "null"] },
        "agent_company": { "type": ["string", "null"] },
        "login_url": { "type": ["string", "null"] },
        "login_username": { "type": ["string", "null"] },
        "linked_property_id": { "type": ["integer", "null"] },
        "linked_vehicle_ids": { "type": "array", "items": { "type": "integer" } },
        "death_benefit": { "type": ["integer", "null"] },
        "cash_value_bucket": { "type": ["string", "null"] },
        "cash_value_counts_toward_net_worth": { "type": ["boolean", "null"] },
        "no_autopay_warning": { "type": "boolean" },
        "business": { "type": ["boolean", "null"] },
        "notes": { "type": ["string", "null"] }
    });
    if is_update {
        props["id"] = json!({ "type": "integer" });
        props["expected_version"] = json!({ "type": "integer" });
        props["clear_policy_number"] = json!({ "type": "boolean" });
    }
    json!({
        "type": "object",
        "properties": props,
        "required": required
    })
}

fn vehicle_schema(is_update: bool) -> Value {
    let mut required = vec!["nickname", "owner_person_id"];
    if is_update {
        required.push("clear_vin");
        required.push("bucket");
        required.push("counts_toward_net_worth");
        required.push("business");
        required.insert(0, "expected_version");
        required.insert(0, "id");
    }
    let mut props = json!({
        "nickname": { "type": "string" },
        "year": { "type": ["integer", "null"] },
        "make": { "type": ["string", "null"] },
        "model": { "type": ["string", "null"] },
        "vin": { "type": ["string", "null"] },
        "vin_last": { "type": ["string", "null"] },
        "plate": { "type": ["string", "null"] },
        "plate_region": { "type": ["string", "null"] },
        "owner_person_id": { "type": "integer" },
        "bucket": { "type": ["string", "null"] },
        "counts_toward_net_worth": { "type": ["boolean", "null"] },
        "business": { "type": ["boolean", "null"] },
        "notes": { "type": ["string", "null"] }
    });
    if is_update {
        props["id"] = json!({ "type": "integer" });
        props["expected_version"] = json!({ "type": "integer" });
        props["clear_vin"] = json!({ "type": "boolean" });
    }
    json!({
        "type": "object",
        "properties": props,
        "required": required
    })
}

fn rpc_read(name: &'static str, description: &'static str, input_schema: Value) -> McpToolDef {
    McpToolDef {
        name,
        description,
        kind: ToolDispatchKind::Rpc(name),
        read_only: true,
        destructive: false,
        idempotent: true,
        input_schema,
    }
}

fn rpc_write(
    name: &'static str,
    description: &'static str,
    destructive: bool,
    idempotent: bool,
    input_schema: Value,
) -> McpToolDef {
    McpToolDef {
        name,
        description,
        kind: ToolDispatchKind::Rpc(name),
        read_only: false,
        destructive,
        idempotent,
        input_schema,
    }
}

fn build_catalog() -> Vec<McpToolDef> {
    vec![
        // ---- 1. Ergonomic High-Level AI Tools (8) ----
        McpToolDef {
            name: "get_account_balance",
            description: "Quickly look up one or more account balances by account ID, case-insensitive name/last4/kind substring, or owner person_id. Returns both exact integer minor units and human-formatted currency strings plus staleness and owner info.",
            kind: ToolDispatchKind::Ergonomic,
            read_only: true,
            destructive: false,
            idempotent: true,
            input_schema: json!({
                "type": "object",
                "properties": {
                    "account_id": { "type": "integer", "description": "Exact account ID to look up." },
                    "name": { "type": "string", "description": "Case-insensitive substring matched against account name, last4, or kind (for example 'checking', 'chase', '4242')." },
                    "kind": { "type": "string", "description": "Exact account kind filter (checking, savings, credit_card, brokerage, retirement, etc.)." },
                    "person_id": { "type": "integer", "description": "Optional owner person ID filter." },
                    "include_closed": { "type": "boolean", "description": "Include closed accounts (default false)." }
                }
            }),
        },
        McpToolDef {
            name: "set_account_balance",
            description: "Ergonomic balance update for an account. Accepts either exact integer amount_minor (or null for unknown) OR formatted string amount_input (for example '$1,234.56'). Defaults as_of to today, auto-resolves expected_version if omitted, and returns updated row, footer, snapshot, and undo_token.",
            kind: ToolDispatchKind::Ergonomic,
            read_only: false,
            destructive: false,
            idempotent: false,
            input_schema: json!({
                "type": "object",
                "properties": {
                    "account_id": { "type": "integer", "description": "Target account ID." },
                    "amount_minor": { "type": ["integer", "null"], "description": "Exact integer balance in minor units (null records unknown)." },
                    "amount_input": { "type": "string", "description": "Optional user-formatted amount string (for example '1234.56' or '$1,234.56'); parsed using the account currency scale." },
                    "as_of": { "type": "string", "description": "Optional ISO date YYYY-MM-DD (defaults to book civil today)." },
                    "correction_of": { "type": "integer", "description": "Optional existing observation ID if marking this save as a correction." },
                    "expected_version": { "type": "integer", "description": "Optional optimistic concurrency version (auto-fetched if omitted)." },
                    "idempotency_key": { "type": "string", "description": "Optional UUID v4 (auto-generated if omitted)." }
                },
                "required": ["account_id"]
            }),
        },
        McpToolDef {
            name: "confirm_account_unchanged",
            description: "Marks an account's balance as confirmed unchanged today (updates last_checked without writing a duplicate observation). Auto-resolves expected_version and idempotency_key when omitted.",
            kind: ToolDispatchKind::Ergonomic,
            read_only: false,
            destructive: false,
            idempotent: true,
            input_schema: json!({
                "type": "object",
                "properties": {
                    "account_id": { "type": "integer", "description": "Target account ID." },
                    "expected_version": { "type": "integer", "description": "Optional optimistic concurrency version (auto-fetched if omitted)." },
                    "idempotency_key": { "type": "string", "description": "Optional UUID v4 (auto-generated if omitted)." }
                },
                "required": ["account_id"]
            }),
        },
        McpToolDef {
            name: "get_book_status",
            description: "Returns combined ledger status (reporting currency, scale, time zone, staleness thresholds, include_entities), civil today date, and CaiShen product/schema metadata.",
            kind: ToolDispatchKind::Ergonomic,
            read_only: true,
            destructive: false,
            idempotent: true,
            input_schema: empty_schema(),
        },
        McpToolDef {
            name: "get_net_worth",
            description: "Returns live household net worth across all buckets, human-formatted reporting currency total, historical snapshots, and entity inclusion configuration.",
            kind: ToolDispatchKind::Ergonomic,
            read_only: true,
            destructive: false,
            idempotent: true,
            input_schema: opt_person_entities_schema(),
        },
        McpToolDef {
            name: "get_budget",
            description: "Returns the complete monthly Budget view (bills, employments, income lines, housing facts, contribution facts, and cash flow totals), defaulting year and month to the book's civil today.",
            kind: ToolDispatchKind::Ergonomic,
            read_only: true,
            destructive: false,
            idempotent: true,
            input_schema: json!({
                "type": "object",
                "properties": {
                    "year": { "type": "integer", "description": "Optional four-digit year (defaults to today's year)." },
                    "month": { "type": "integer", "minimum": 1, "maximum": 12, "description": "Optional month 1..12 (defaults to today's month)." }
                }
            }),
        },
        McpToolDef {
            name: "get_contributions",
            description: "Returns retirement and education contribution limits, posted entries, and shared remaining employee room, defaulting tax_year to the book's current civil year.",
            kind: ToolDispatchKind::Ergonomic,
            read_only: true,
            destructive: false,
            idempotent: true,
            input_schema: json!({
                "type": "object",
                "properties": {
                    "tax_year": { "type": "integer", "description": "Optional four-digit tax year (defaults to today's year)." }
                }
            }),
        },
        McpToolDef {
            name: "undo_last_edit",
            description: "Undoes the most recent reversible balance/account edit from this MCP session (or an explicit server-issued undo_token).",
            kind: ToolDispatchKind::Ergonomic,
            read_only: false,
            destructive: false,
            idempotent: false,
            input_schema: json!({
                "type": "object",
                "properties": {
                    "undo_token": { "type": "string", "description": "Optional explicit server-issued UUID undo token." }
                }
            }),
        },

        // ---- 2. Backend Maintenance & Import Preview Commands (3) ----
        McpToolDef {
            name: "request_backup",
            description: "Triggers an encrypted checkpointed backup into the host/server configured backup directory. Takes no destination path parameter.",
            kind: ToolDispatchKind::Backup,
            read_only: false,
            destructive: false,
            idempotent: false,
            input_schema: empty_schema(),
        },
        McpToolDef {
            name: "compact_book",
            description: "Runs maintenance compaction on the open encrypted CaiShen book under the write/backup gate.",
            kind: ToolDispatchKind::Compact,
            read_only: false,
            destructive: false,
            idempotent: true,
            input_schema: empty_schema(),
        },
        McpToolDef {
            name: "preview_import",
            description: "Builds a reviewable ImportPlan from an .xlsx or .ods spreadsheet without writing to the book. Local sessions accept a path; hosted sessions accept bytes_base64 plus extension ('xlsx' or 'ods').",
            kind: ToolDispatchKind::PreviewImport,
            read_only: true,
            destructive: false,
            idempotent: true,
            input_schema: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Local path to .xlsx or .ods workbook (local stdio sessions only)." },
                    "bytes_base64": { "type": "string", "description": "Base64-encoded .xlsx or .ods workbook payload (max 10 MiB decoded)." },
                    "extension": { "type": "string", "enum": ["xlsx", "ods"], "description": "Workbook file extension when using bytes_base64." }
                }
            }),
        },

        // ---- 3. Core / Book / Meta RPCs (7) ----
        rpc_read("get_about_info", "Returns CaiShen product identity, version, schema version, origin, and GPL-3.0-only license.", empty_schema()),
        rpc_read("book_status", "Returns BookSettingsSummary (reporting_currency, reporting_scale, time_zone, fresh_days, aging_days, idle_minutes, include_entities).", empty_schema()),
        rpc_read("today", "Returns the book's civil today date as ISO YYYY-MM-DD.", empty_schema()),
        rpc_read("snapshot_on", "Returns the net-worth snapshot on a specific ISO date as_of (defaults to today), or null if none exists.", as_of_schema()),
        rpc_read("parse_money_input", "Parses user-entered currency text (with optional symbol, sign, spaces, commas) into exact integer minor units.", json!({
            "type": "object",
            "properties": {
                "input": { "type": "string", "description": "Money string to parse (for example '$1,234.56')." },
                "scale": { "type": "integer", "minimum": 0, "maximum": 8, "description": "Decimal scale (default 2)." }
            },
            "required": ["input"]
        })),
        rpc_read("search_book", "Full-text non-secret search across people, accounts, properties, policies, vehicles, services, budget lines, loyalty programs, identity documents, and pinned links.", json!({
            "type": "object",
            "properties": {
                "query": { "type": "string", "description": "Search query string." }
            },
            "required": ["query"]
        })),
        rpc_read("reveal_secret", "Explicitly reveals one encrypted secret field on a specific entity and record ID.", json!({
            "type": "object",
            "properties": {
                "entity": { "type": "string", "description": "Entity table name (account, card_extras, cash_extras, retirement_education_detail, policy, vehicle, service, tax_payment, identity_document, login)." },
                "id": { "type": "integer", "description": "Record primary key ID." },
                "field": { "type": "string", "description": "Secret field name (secret_note, full_number, expiration, cvv, pin, account_number, member_number, policy_number, vin, confirmation_number, eft_number, document_number, password)." }
            },
            "required": ["entity", "id", "field"]
        })),

        // ---- 4. People (2) ----
        rpc_read("list_people", "Lists all household members and entities in the ledger.", empty_schema()),
        rpc_write("create_person", "Creates a household person or entity (kind: adult, minor, or entity).", false, false, json!({
            "type": "object",
            "properties": {
                "legal_name": { "type": "string" },
                "preferred_name": { "type": "string" },
                "kind": { "type": "string", "enum": PERSON_KINDS },
                "color": { "type": ["string", "null"] },
                "relationship": { "type": ["string", "null"] }
            },
            "required": ["legal_name", "preferred_name", "kind"]
        })),

        // ---- 5. Accounts, Balances & Undo (14) ----
        rpc_read("list_accounts", "Lists accounts matching an optional RegisterFilter along with footer totals.", register_filter_schema()),
        rpc_read("accounts_view", "Returns accounts rows, footer totals, and today's snapshot for an optional RegisterFilter.", register_filter_schema()),
        rpc_read("get_account", "Returns a single AccountRow by account_id as of optional ISO date as_of.", json!({
            "type": "object",
            "properties": {
                "account_id": { "type": "integer" },
                "as_of": { "type": ["string", "null"] }
            },
            "required": ["account_id"]
        })),
        rpc_write("create_account", "Creates a new account (checking, savings, cash, gift_card, credit_card, debit_card, brokerage, crypto_exchange, crypto_wallet, receivable, expected_inflow, other_asset, retirement, education, loan).", false, false, json!({
            "type": "object",
            "properties": {
                "name": { "type": "string" },
                "kind": { "type": "string", "enum": ACCOUNT_KINDS },
                "subtype": { "type": ["string", "null"] },
                "primary_owner_id": { "type": "integer" },
                "additional_owner_ids": { "type": "array", "items": { "type": "integer" } },
                "currency": { "type": "string", "description": "ISO 4217 code or registered custom unit (for example 'USD')." },
                "bucket": { "type": ["string", "null"] },
                "credit_limit": { "type": ["integer", "null"] },
                "annual_fee": { "type": ["integer", "null"] },
                "due_day": { "type": ["integer", "null"] },
                "statement_close_day": { "type": ["integer", "null"] },
                "login_url": { "type": ["string", "null"] },
                "login_username": { "type": ["string", "null"] },
                "notes": { "type": ["string", "null"] },
                "secret_note": { "type": ["string", "null"] },
                "last4": { "type": ["string", "null"] },
                "business": { "type": ["boolean", "null"] }
            },
            "required": ["name", "kind", "primary_owner_id", "additional_owner_ids", "currency"]
        })),
        rpc_write("save_balance", "Saves a balance observation (Set/Correct) or confirms unchanged with strict expected_version and idempotency_key.", false, true, save_balance_schema()),
        rpc_write("save_balance_full", "Saves a balance observation or confirms unchanged and returns outcome, refreshed row, footer, and snapshot.", false, true, save_balance_schema()),
        rpc_write("undo_edit", "Replays a server-issued opaque undo_token and returns UndoOutcome.", false, false, undo_token_schema()),
        rpc_write("undo_edit_full", "Replays a server-issued opaque undo_token and returns outcome, refreshed footer, and snapshot.", false, false, undo_token_schema()),
        rpc_write("update_account_notes", "Updates or clears ordinary non-secret notes on an account and records an undo token.", false, true, json!({
            "type": "object",
            "properties": {
                "account_id": { "type": "integer" },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["account_id"]
        })),
        rpc_write("move_secret_note_to_notes", "Moves an account's encrypted secret_note into ordinary searchable notes and clears secret_note.", false, false, id_schema("account_id", "Target account ID.")),
        rpc_write("delete_secret_note", "Deletes an account's encrypted secret_note.", true, true, id_schema("account_id", "Target account ID.")),
        rpc_read("needs_review", "Returns accounts needing balance review (stale or unknown) and household footer.", as_of_schema()),
        rpc_read("needs_review_view", "Returns needs-review rows, footer, today's snapshot, and civil today date.", as_of_schema()),
        rpc_read("footer", "Computes exact register footer totals (visible, household, person share, card limits/fees/utilization) for an optional RegisterFilter.", register_filter_schema()),

        // ---- 6. Currencies, Quotes & Investments (10) ----
        rpc_read("list_currencies", "Lists all registered currencies and custom units with decimal scales.", empty_schema()),
        rpc_write("upsert_currency", "Creates or updates a currency or custom unit code and decimal scale (0..=8).", false, true, json!({
            "type": "object",
            "properties": {
                "code": { "type": "string", "description": "Currency or unit ticker (for example USD, THB, BTC)." },
                "scale": { "type": "integer", "minimum": 0, "maximum": 8 }
            },
            "required": ["code", "scale"]
        })),
        rpc_read("list_quotes", "Lists all stored manual exchange-rate and unit-price quotes.", empty_schema()),
        rpc_write("add_quote", "Adds a manual rational exchange-rate or unit-price quote (numerator / denominator as of ISO date).", false, false, json!({
            "type": "object",
            "properties": {
                "base_code": { "type": "string" },
                "quote_currency": { "type": "string" },
                "numerator": { "type": "integer" },
                "denominator": { "type": "integer" },
                "as_of": { "type": "string", "description": "ISO date YYYY-MM-DD." }
            },
            "required": ["base_code", "quote_currency", "numerator", "denominator", "as_of"]
        })),
        rpc_write("delete_quote", "Deletes a quote entry by ID.", true, true, id_schema("id", "Quote ID to delete.")),
        rpc_read("list_investments", "Lists investment, receivable, and expected-inflow rows matching an optional RegisterFilter.", register_filter_schema()),
        rpc_read("investments_view", "Returns investment rows, footer, and snapshot for an optional RegisterFilter.", register_filter_schema()),
        rpc_write("set_receivable_detail", "Sets counterparty_name on a receivable account.", false, true, json!({
            "type": "object",
            "properties": {
                "account_id": { "type": "integer" },
                "counterparty_name": { "type": "string" }
            },
            "required": ["account_id", "counterparty_name"]
        })),
        rpc_write("set_expected_inflow_detail", "Sets detail fields (reason, tax_year, status: open|received, received_on) on an expected_inflow account.", false, true, json!({
            "type": "object",
            "properties": {
                "account_id": { "type": "integer" },
                "reason": { "type": ["string", "null"] },
                "tax_year": { "type": ["integer", "null"] },
                "status": { "type": "string", "enum": EXPECTED_INFLOW_STATUSES },
                "received_on": { "type": ["string", "null"] }
            },
            "required": ["account_id", "status"]
        })),
        rpc_write("set_expected_inflow_detail_full", "Sets expected_inflow detail and returns detail, refreshed investments footer, and snapshot.", false, true, json!({
            "type": "object",
            "properties": {
                "account_id": { "type": "integer" },
                "reason": { "type": ["string", "null"] },
                "tax_year": { "type": ["integer", "null"] },
                "status": { "type": "string", "enum": EXPECTED_INFLOW_STATUSES },
                "received_on": { "type": ["string", "null"] }
            },
            "required": ["account_id", "status"]
        })),

        // ---- 7. Retirement, Education & Benefits (10) ----
        rpc_read("list_account_subtypes", "Lists seeded and custom retirement/education account subtypes, optionally filtered by account_kind.", json!({
            "type": "object",
            "properties": {
                "account_kind": { "type": ["string", "null"], "description": "Optional account kind ('retirement' or 'education')." }
            }
        })),
        rpc_write("add_account_subtype", "Adds a custom subtype under retirement or education accounts.", false, false, json!({
            "type": "object",
            "properties": {
                "account_kind": { "type": "string" },
                "code": { "type": "string" },
                "label": { "type": "string" }
            },
            "required": ["account_kind", "code", "label"]
        })),
        rpc_read("list_retirement_and_education", "Lists retirement and education accounts with beneficiaries, YTD contributions, and shared owner room.", register_filter_schema()),
        rpc_read("retirement_education_view", "Returns retirement/education rows, footer, and snapshot.", register_filter_schema()),
        rpc_write("set_retirement_education_detail", "Updates account_number, custodian_person_id, last4, and accepts_employer_contributions on a retirement/education account.", false, true, json!({
            "type": "object",
            "properties": {
                "account_id": { "type": "integer" },
                "account_number": { "type": ["string", "null"] },
                "clear_account_number": { "type": "boolean" },
                "last4": { "type": ["string", "null"] },
                "custodian_person_id": { "type": ["integer", "null"] },
                "accepts_employer_contributions": { "type": "boolean" }
            },
            "required": ["account_id", "clear_account_number", "accepts_employer_contributions"]
        })),
        rpc_write("set_account_beneficiaries", "Replaces beneficiary list for a retirement or education account.", false, true, json!({
            "type": "object",
            "properties": {
                "account_id": { "type": "integer" },
                "beneficiaries": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "person_id": { "type": "integer" },
                            "percent_bps": { "type": ["integer", "null"] }
                        },
                        "required": ["person_id"]
                    }
                }
            },
            "required": ["account_id", "beneficiaries"]
        })),
        rpc_read("list_benefits_records", "Lists non-balance benefits records (such as Social Security), optionally filtered by person_id.", opt_person_schema()),
        rpc_write("create_benefits_record", "Creates a non-balance benefits record for a person.", false, false, json!({
            "type": "object",
            "properties": {
                "person_id": { "type": "integer" },
                "program_name": { "type": "string" },
                "login_url": { "type": ["string", "null"] },
                "login_username": { "type": ["string", "null"] },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["person_id", "program_name"]
        })),
        rpc_write("update_benefits_record", "Updates a benefits record with expected_version.", false, true, json!({
            "type": "object",
            "properties": {
                "id": { "type": "integer" },
                "expected_version": { "type": "integer" },
                "person_id": { "type": "integer" },
                "program_name": { "type": "string" },
                "login_url": { "type": ["string", "null"] },
                "login_username": { "type": ["string", "null"] },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["id", "expected_version", "person_id", "program_name"]
        })),
        rpc_write("delete_benefits_record", "Deletes a benefits record by ID.", true, true, id_schema("id", "Benefits record ID.")),

        // ---- 8. Loans & Property (9) ----
        rpc_read("list_loans", "Lists loan accounts with interest rates, payments, payoff plans, and linked property/vehicle.", register_filter_schema()),
        rpc_read("loans_view", "Returns loan rows, footer, and snapshot.", register_filter_schema()),
        rpc_write("set_loan_detail", "Updates interest rate, payment schedule, payoff plan, and linked property/vehicle on a loan account.", false, true, json!({
            "type": "object",
            "properties": {
                "account_id": { "type": "integer" },
                "interest_rate_bps": { "type": ["integer", "null"] },
                "payment_amount": { "type": ["integer", "null"] },
                "payment_cadence": { "type": ["string", "null"] },
                "next_due_on": { "type": ["string", "null"] },
                "original_amount": { "type": ["integer", "null"] },
                "payoff_payment_amount": { "type": ["integer", "null"] },
                "payoff_cadence": { "type": ["string", "null"] },
                "payoff_target_date": { "type": ["string", "null"] },
                "linked_property_id": { "type": ["integer", "null"] },
                "linked_vehicle_id": { "type": ["integer", "null"] }
            },
            "required": ["account_id"]
        })),
        rpc_read("list_properties", "Lists real estate properties with latest valuations, linked loans, and derived equity.", json!({
            "type": "object",
            "properties": {
                "person_id": { "type": ["integer", "null"] },
                "include_closed": { "type": "boolean" },
                "include_entities": { "type": ["boolean", "null"] }
            }
        })),
        rpc_read("properties_view", "Returns property rows, property footer (value/loan/equity totals), and today's snapshot.", json!({
            "type": "object",
            "properties": {
                "person_id": { "type": ["integer", "null"] },
                "include_closed": { "type": "boolean" },
                "include_entities": { "type": ["boolean", "null"] }
            }
        })),
        rpc_write("create_property", "Creates a real estate property record.", false, false, new_property_schema()),
        rpc_write("update_property", "Updates an existing property record with optimistic concurrency.", false, true, update_property_schema()),
        rpc_write("save_property_value", "Appends a dated valuation observation for a property (null records unknown).", false, false, dated_value_edit_schema("property_id")),
        rpc_write("save_property_value_full", "Appends a property valuation observation and returns row, property footer, and snapshot.", false, false, dated_value_edit_schema("property_id")),

        // ---- 9. Net Worth & Snapshots (7) ----
        rpc_read("live_net_worth", "Computes live net worth across all buckets without historical snapshot list.", opt_person_entities_schema()),
        rpc_read("net_worth_overview", "Returns live net worth, historical snapshots, default entity inclusion, and account/property label maps.", opt_person_entities_schema()),
        rpc_read("list_snapshots", "Lists all stored net-worth snapshots chronologically.", empty_schema()),
        rpc_write("snapshot_now", "Captures or updates today's net-worth snapshot from current live balances and valuations.", false, true, empty_schema()),
        rpc_write("delete_snapshot", "Deletes a stored net-worth snapshot by ID.", true, true, id_schema("id", "Snapshot ID to delete.")),
        rpc_write("revise_snapshot", "Recomputes and revises the net-worth snapshot for an ISO date as_of.", false, true, json!({
            "type": "object",
            "properties": { "as_of": { "type": "string", "description": "ISO date YYYY-MM-DD." } },
            "required": ["as_of"]
        })),
        rpc_write("set_include_entities", "Sets the book-level default for whether entities are included in net worth and registers.", false, true, json!({
            "type": "object",
            "properties": { "include": { "type": "boolean" } },
            "required": ["include"]
        })),

        // ---- 10. Insurance Policies (8) ----
        rpc_read("list_policies", "Lists insurance policies with coverages, beneficiaries, renewal dates, and cash values.", opt_person_entities_schema()),
        rpc_write("create_policy", "Creates an insurance policy record.", false, false, policy_schema(false)),
        rpc_write("update_policy", "Updates an insurance policy record with expected_version.", false, true, policy_schema(true)),
        rpc_write("delete_policy", "Deletes an insurance policy by ID.", true, true, id_schema("id", "Policy ID to delete.")),
        rpc_write("set_policy_coverages", "Replaces coverage line items for an insurance policy.", false, true, json!({
            "type": "object",
            "properties": {
                "policy_id": { "type": "integer" },
                "coverages": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "name": { "type": "string" },
                            "limit_amount": { "type": ["integer", "null"] },
                            "deductible_amount": { "type": ["integer", "null"] },
                            "premium_allocation": { "type": ["integer", "null"] },
                            "vehicle_id": { "type": ["integer", "null"] }
                        },
                        "required": ["name"]
                    }
                }
            },
            "required": ["policy_id", "coverages"]
        })),
        rpc_write("set_policy_beneficiaries", "Replaces beneficiaries on an insurance policy.", false, true, json!({
            "type": "object",
            "properties": {
                "policy_id": { "type": "integer" },
                "beneficiaries": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "person_id": { "type": "integer" },
                            "percent_bps": { "type": ["integer", "null"] }
                        },
                        "required": ["person_id"]
                    }
                }
            },
            "required": ["policy_id", "beneficiaries"]
        })),
        rpc_write("save_policy_cash_value", "Records a dated cash-value observation for a life insurance policy.", false, false, dated_value_edit_schema("policy_id")),
        rpc_write("save_policy_cash_value_full", "Records a policy cash-value observation and returns row plus refreshed snapshot.", false, false, dated_value_edit_schema("policy_id")),

        // ---- 11. Vehicles (8) ----
        rpc_read("list_vehicles", "Lists vehicles with valuations, odometer readings, and warranties.", opt_person_entities_schema()),
        rpc_write("create_vehicle", "Creates a vehicle record.", false, false, vehicle_schema(false)),
        rpc_write("update_vehicle", "Updates a vehicle record with expected_version.", false, true, vehicle_schema(true)),
        rpc_write("delete_vehicle", "Deletes a vehicle by ID.", true, true, id_schema("id", "Vehicle ID to delete.")),
        rpc_write("add_vehicle_odometer", "Records a dated odometer mileage reading for a vehicle.", false, false, json!({
            "type": "object",
            "properties": {
                "vehicle_id": { "type": "integer" },
                "miles": { "type": "integer" },
                "as_of": { "type": "string", "description": "ISO date YYYY-MM-DD." }
            },
            "required": ["vehicle_id", "miles", "as_of"]
        })),
        rpc_write("save_vehicle_value", "Records a dated valuation observation for a vehicle.", false, false, dated_value_edit_schema("vehicle_id")),
        rpc_write("save_vehicle_value_full", "Records a vehicle valuation observation and returns row plus refreshed snapshot.", false, false, dated_value_edit_schema("vehicle_id")),
        rpc_write("set_vehicle_warranties", "Replaces warranty coverage entries for a vehicle.", false, true, json!({
            "type": "object",
            "properties": {
                "vehicle_id": { "type": "integer" },
                "warranties": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "name": { "type": "string" },
                            "end_date": { "type": ["string", "null"] },
                            "mileage_cap": { "type": ["integer", "null"] },
                            "notes": { "type": ["string", "null"] }
                        },
                        "required": ["name"]
                    }
                }
            },
            "required": ["vehicle_id", "warranties"]
        })),

        // ---- 12. Cards & Cash Accounts (9) ----
        rpc_read("list_cards", "Lists credit and debit cards with extras, signup bonuses, reward rules, authorized users, and linked loyalty points.", register_filter_schema()),
        rpc_read("cards_view", "Returns card rows, footer, and snapshot.", register_filter_schema()),
        rpc_write("set_card_extras", "Updates credit/debit card details, autopay, payoff plan, signup bonus tracker, and encrypted card secrets.", false, true, json!({
            "type": "object",
            "properties": {
                "account_id": { "type": "integer" },
                "full_number": { "type": ["string", "null"] },
                "clear_full_number": { "type": "boolean" },
                "expiration": { "type": ["string", "null"] },
                "clear_expiration": { "type": "boolean" },
                "cvv": { "type": ["string", "null"] },
                "clear_cvv": { "type": "boolean" },
                "pin": { "type": ["string", "null"] },
                "clear_pin": { "type": "boolean" },
                "last4": { "type": ["string", "null"] },
                "network": { "type": ["string", "null"] },
                "product": { "type": ["string", "null"] },
                "annual_fee_due_on": { "type": ["string", "null"] },
                "promo_apr_ends_on": { "type": ["string", "null"] },
                "payoff_payment_amount": { "type": ["integer", "null"] },
                "payoff_cadence": { "type": ["string", "null"] },
                "payoff_target_date": { "type": ["string", "null"] },
                "signup_bonus_status": { "type": "string" },
                "signup_bonus_spend_required": { "type": ["integer", "null"] },
                "signup_bonus_spend_so_far": { "type": ["integer", "null"] },
                "signup_bonus_deadline": { "type": ["string", "null"] },
                "signup_bonus_reward_text": { "type": ["string", "null"] },
                "autopay_kind": { "type": ["string", "null"] },
                "autopay_day": { "type": ["integer", "null"] },
                "pay_from_account_id": { "type": ["integer", "null"] },
                "debit_draws_from_account_id": { "type": ["integer", "null"] }
            },
            "required": ["account_id", "clear_full_number", "clear_expiration", "clear_cvv", "clear_pin", "signup_bonus_status"]
        })),
        rpc_write("set_card_prior_products", "Replaces product-change history for a credit card.", false, true, json!({
            "type": "object",
            "properties": {
                "account_id": { "type": "integer" },
                "prior_products": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "changed_on": { "type": "string" },
                            "prior_name": { "type": "string" }
                        },
                        "required": ["changed_on", "prior_name"]
                    }
                }
            },
            "required": ["account_id", "prior_products"]
        })),
        rpc_write("set_card_authorized_users", "Replaces authorized user person IDs for a credit card.", false, true, json!({
            "type": "object",
            "properties": {
                "account_id": { "type": "integer" },
                "person_ids": { "type": "array", "items": { "type": "integer" } }
            },
            "required": ["account_id", "person_ids"]
        })),
        rpc_write("set_card_reward_rules", "Replaces earning reward rules for a credit card.", false, true, json!({
            "type": "object",
            "properties": {
                "account_id": { "type": "integer" },
                "rules": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "category": { "type": "string" },
                            "rate_bps": { "type": "integer" },
                            "cap_amount": { "type": ["integer", "null"] },
                            "ends_on": { "type": ["string", "null"] }
                        },
                        "required": ["category", "rate_bps"]
                    }
                }
            },
            "required": ["account_id", "rules"]
        })),
        rpc_read("list_cash_accounts", "Lists checking, savings, and cash accounts with APY, routing numbers, fee rules, and promos.", register_filter_schema()),
        rpc_read("cash_accounts_view", "Returns cash account rows, footer, and snapshot.", register_filter_schema()),
        rpc_write("set_cash_account_extras", "Updates APY, routing number, encrypted account/member numbers, fees, promos, and ATM rebates on a cash account.", false, true, json!({
            "type": "object",
            "properties": {
                "account_id": { "type": "integer" },
                "apy_bps": { "type": ["integer", "null"] },
                "account_number": { "type": ["string", "null"] },
                "clear_account_number": { "type": "boolean" },
                "last4": { "type": ["string", "null"] },
                "routing_number": { "type": ["string", "null"] },
                "member_number": { "type": ["string", "null"] },
                "clear_member_number": { "type": "boolean" },
                "min_balance_waive_fee": { "type": ["integer", "null"] },
                "monthly_fee": { "type": ["integer", "null"] },
                "fee_waived_when": { "type": ["string", "null"] },
                "direct_deposit_req": { "type": ["string", "null"] },
                "overdraft_limit": { "type": ["integer", "null"] },
                "promo_text": { "type": ["string", "null"] },
                "promo_ends_on": { "type": ["string", "null"] },
                "atm_rebate": { "type": ["string", "null"] }
            },
            "required": ["account_id", "clear_account_number", "clear_member_number"]
        })),

        // ---- 13. Budget, Income & Services (17) ----
        rpc_read("get_budget_view", "Returns the full BudgetView for a specific year and month (1..12).", json!({
            "type": "object",
            "properties": {
                "year": { "type": "integer" },
                "month": { "type": "integer", "minimum": 1, "maximum": 12 }
            },
            "required": ["year", "month"]
        })),
        rpc_write("set_stated_annual_after_tax_income", "Sets or clears the stated annual after-tax household income reference figure.", false, true, json!({
            "type": "object",
            "properties": {
                "amount_minor": { "type": ["integer", "null"] },
                "expected_version": { "type": "integer" }
            },
            "required": ["expected_version"]
        })),
        rpc_write("create_budget_line", "Creates a recurring bill or budget line.", false, false, budget_line_schema(false)),
        rpc_write("update_budget_line", "Updates a budget line with optimistic concurrency.", false, true, budget_line_schema(true)),
        rpc_write("delete_budget_line", "Deletes a budget line by ID.", true, true, id_schema("id", "Budget line ID.")),
        rpc_write("copy_budget_line_from_source", "Copies the current linked source amount/cadence into a budget line.", false, true, json!({
            "type": "object",
            "properties": {
                "id": { "type": "integer" },
                "expected_version": { "type": "integer" }
            },
            "required": ["id", "expected_version"]
        })),
        rpc_write("create_employment", "Creates a household employment and paycheck record.", false, false, employment_schema(false)),
        rpc_write("update_employment", "Updates an employment record with expected_version.", false, true, employment_schema(true)),
        rpc_write("delete_employment", "Deletes an employment record by ID.", true, true, id_schema("id", "Employment ID.")),
        rpc_write("set_payroll_splits", "Replaces ordered direct-deposit payroll splits for an employment.", false, true, json!({
            "type": "object",
            "properties": {
                "employment_id": { "type": "integer" },
                "splits": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "account_id": { "type": "integer" },
                            "split_kind": { "type": "string", "enum": PAYROLL_SPLIT_KINDS },
                            "amount_or_bps": { "type": ["integer", "null"] }
                        },
                        "required": ["account_id", "split_kind"]
                    }
                }
            },
            "required": ["employment_id", "splits"]
        })),
        rpc_write("create_income_line", "Creates a non-paycheck income line.", false, false, json!({
            "type": "object",
            "properties": {
                "name": { "type": "string" },
                "person_id": { "type": ["integer", "null"] },
                "amount": { "type": "integer" },
                "cadence": { "type": "string" },
                "times_per_year": { "type": ["integer", "null"] },
                "included": { "type": "boolean" },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["name", "amount", "cadence", "included"]
        })),
        rpc_write("update_income_line", "Updates a non-paycheck income line with expected_version.", false, true, json!({
            "type": "object",
            "properties": {
                "id": { "type": "integer" },
                "expected_version": { "type": "integer" },
                "name": { "type": "string" },
                "person_id": { "type": ["integer", "null"] },
                "amount": { "type": "integer" },
                "cadence": { "type": "string" },
                "times_per_year": { "type": ["integer", "null"] },
                "included": { "type": "boolean" },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["id", "expected_version", "name", "amount", "cadence", "included"]
        })),
        rpc_write("delete_income_line", "Deletes a non-paycheck income line by ID.", true, true, id_schema("id", "Income line ID.")),
        rpc_read("list_services", "Lists utility and subscription service records.", empty_schema()),
        rpc_write("create_service", "Creates a utility or subscription service record.", false, false, service_schema(false)),
        rpc_write("update_service", "Updates a service record with expected_version.", false, true, service_schema(true)),
        rpc_write("delete_service", "Deletes a service record by ID.", true, true, id_schema("id", "Service ID.")),

        // ---- 14. Contributions & Limits (8) ----
        rpc_read("contributions_overview", "Returns contribution limits, entries, and shared remaining employee room for tax_year.", id_schema("tax_year", "Four-digit tax year.")),
        rpc_write("seed_starter_contribution_limits", "Seeds editable US starter retirement/HSA limits for tax_year.", false, true, id_schema("tax_year", "Four-digit tax year.")),
        rpc_write("acknowledge_contribution_starter_notice", "Acknowledges the starter-limit informational notice for tax_year.", false, true, id_schema("tax_year", "Four-digit tax year.")),
        rpc_write("upsert_contribution_limit", "Creates or updates a per-person, per-subtype, per-tax-year contribution limit.", false, true, json!({
            "type": "object",
            "properties": {
                "person_id": { "type": "integer" },
                "subtype_id": { "type": "integer" },
                "tax_year": { "type": "integer" },
                "limit_amount": { "type": "integer" },
                "note": { "type": ["string", "null"] }
            },
            "required": ["person_id", "subtype_id", "tax_year", "limit_amount"]
        })),
        rpc_write("delete_contribution_limit", "Deletes a contribution limit by ID.", true, true, id_schema("id", "Contribution limit ID.")),
        rpc_write("add_contribution_entry", "Posts a contribution ledger entry (source: employee, employer, or rollover).", false, false, json!({
            "type": "object",
            "properties": {
                "account_id": { "type": "integer" },
                "contributed_on": { "type": "string", "description": "ISO date YYYY-MM-DD." },
                "tax_year": { "type": "integer" },
                "amount": { "type": "integer" },
                "source": { "type": "string", "enum": CONTRIBUTION_SOURCES },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["account_id", "contributed_on", "tax_year", "amount", "source"]
        })),
        rpc_write("update_contribution_entry", "Updates a contribution entry with expected_version.", false, true, json!({
            "type": "object",
            "properties": {
                "id": { "type": "integer" },
                "expected_version": { "type": "integer" },
                "account_id": { "type": "integer" },
                "contributed_on": { "type": "string" },
                "tax_year": { "type": "integer" },
                "amount": { "type": "integer" },
                "source": { "type": "string", "enum": CONTRIBUTION_SOURCES },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["id", "expected_version", "account_id", "contributed_on", "tax_year", "amount", "source"]
        })),
        rpc_write("delete_contribution_entry", "Deletes a contribution entry by ID.", true, true, id_schema("id", "Contribution entry ID.")),

        // ---- 15. Tax Years, Installments, Payments & Pinned Links (14) ----
        rpc_read("list_tax_years", "Lists all tracked estimated tax years.", empty_schema()),
        rpc_read("get_tax_year", "Returns full computed details, installments, payments, and credits for one tax year.", id_schema("id", "Tax year ID.")),
        rpc_write("create_tax_year", "Creates a tax year (optionally seeding US quarterly installment due dates).", false, false, json!({
            "type": "object",
            "properties": {
                "year": { "type": "integer" },
                "person_id": { "type": ["integer", "null"] },
                "label": { "type": ["string", "null"] },
                "seed_us_quarterly": { "type": "boolean" },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["year", "seed_us_quarterly"]
        })),
        rpc_write("delete_tax_year", "Deletes a tax year by ID.", true, true, id_schema("id", "Tax year ID.")),
        rpc_write("add_tax_installment", "Adds an estimated-tax installment to a tax year.", false, false, json!({
            "type": "object",
            "properties": {
                "tax_year_id": { "type": "integer" },
                "period_label": { "type": "string" },
                "due_date": { "type": "string" },
                "amount_due": { "type": ["integer", "null"] },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["tax_year_id", "period_label", "due_date"]
        })),
        rpc_write("update_tax_installment", "Updates an estimated-tax installment with expected_version.", false, true, json!({
            "type": "object",
            "properties": {
                "id": { "type": "integer" },
                "expected_version": { "type": "integer" },
                "period_label": { "type": "string" },
                "due_date": { "type": "string" },
                "amount_due": { "type": ["integer", "null"] },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["id", "expected_version", "period_label", "due_date"]
        })),
        rpc_write("delete_tax_installment", "Deletes an estimated-tax installment by ID.", true, true, id_schema("id", "Tax installment ID.")),
        rpc_write("add_tax_payment", "Records a tax payment (confirmation_number and eft_number are encrypted).", false, false, json!({
            "type": "object",
            "properties": {
                "tax_year_id": { "type": "integer" },
                "installment_id": { "type": ["integer", "null"] },
                "paid_on": { "type": "string" },
                "amount": { "type": "integer" },
                "processor_fee": { "type": "integer" },
                "method_account_id": { "type": ["integer", "null"] },
                "processor_name": { "type": ["string", "null"] },
                "site_url": { "type": ["string", "null"] },
                "confirmation_number": { "type": ["string", "null"] },
                "eft_number": { "type": ["string", "null"] },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["tax_year_id", "paid_on", "amount", "processor_fee"]
        })),
        rpc_write("update_tax_payment", "Updates a tax payment with expected_version.", false, true, json!({
            "type": "object",
            "properties": {
                "id": { "type": "integer" },
                "expected_version": { "type": "integer" },
                "installment_id": { "type": ["integer", "null"] },
                "paid_on": { "type": "string" },
                "amount": { "type": "integer" },
                "processor_fee": { "type": "integer" },
                "method_account_id": { "type": ["integer", "null"] },
                "processor_name": { "type": ["string", "null"] },
                "site_url": { "type": ["string", "null"] },
                "confirmation_number": { "type": ["string", "null"] },
                "clear_confirmation_number": { "type": "boolean" },
                "eft_number": { "type": ["string", "null"] },
                "clear_eft_number": { "type": "boolean" },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["id", "expected_version", "paid_on", "amount", "processor_fee", "clear_confirmation_number", "clear_eft_number"]
        })),
        rpc_write("delete_tax_payment", "Deletes a tax payment by ID.", true, true, id_schema("id", "Tax payment ID.")),
        rpc_read("list_pinned_links", "Lists pinned tax/portal links, optionally filtered by tax_year_id.", json!({
            "type": "object",
            "properties": { "tax_year_id": { "type": ["integer", "null"] } }
        })),
        rpc_write("create_pinned_link", "Creates a pinned link for tax portals or reference URLs.", false, false, json!({
            "type": "object",
            "properties": {
                "label": { "type": "string" },
                "url": { "type": "string" },
                "tax_year_id": { "type": ["integer", "null"] },
                "person_id": { "type": ["integer", "null"] },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["label", "url"]
        })),
        rpc_write("update_pinned_link", "Updates a pinned link with expected_version.", false, true, json!({
            "type": "object",
            "properties": {
                "id": { "type": "integer" },
                "expected_version": { "type": "integer" },
                "label": { "type": "string" },
                "url": { "type": "string" },
                "tax_year_id": { "type": ["integer", "null"] },
                "person_id": { "type": ["integer", "null"] },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["id", "expected_version", "label", "url"]
        })),
        rpc_write("delete_pinned_link", "Deletes a pinned link by ID.", true, true, id_schema("id", "Pinned link ID.")),

        // ---- 16. Loyalty Programs & Activities (9) ----
        rpc_read("list_loyalty_programs", "Lists all points and miles loyalty programs.", empty_schema()),
        rpc_read("get_loyalty_program", "Returns a single loyalty program by ID.", id_schema("id", "Loyalty program ID.")),
        rpc_write("create_loyalty_program", "Creates a loyalty points or miles program.", false, false, json!({
            "type": "object",
            "properties": {
                "name": { "type": "string" },
                "kind": { "type": "string", "enum": LOYALTY_PROGRAM_KINDS },
                "unit": { "type": "string", "description": "Points unit name (for example miles, points)." },
                "primary_owner_id": { "type": "integer" },
                "additional_owner_ids": { "type": "array", "items": { "type": "integer" } },
                "linked_account_ids": { "type": "array", "items": { "type": "integer" } },
                "expiration_policy": { "type": ["string", "null"] },
                "next_expiration_on": { "type": ["string", "null"] },
                "next_expiration_amount": { "type": ["integer", "null"] },
                "login_url": { "type": ["string", "null"] },
                "login_username": { "type": ["string", "null"] },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["name", "kind", "unit", "primary_owner_id", "additional_owner_ids", "linked_account_ids"]
        })),
        rpc_write("update_loyalty_program", "Updates a loyalty program with expected_version.", false, true, json!({
            "type": "object",
            "properties": {
                "id": { "type": "integer" },
                "expected_version": { "type": "integer" },
                "name": { "type": "string" },
                "kind": { "type": "string" },
                "unit": { "type": "string" },
                "primary_owner_id": { "type": "integer" },
                "additional_owner_ids": { "type": "array", "items": { "type": "integer" } },
                "linked_account_ids": { "type": "array", "items": { "type": "integer" } },
                "expiration_policy": { "type": ["string", "null"] },
                "next_expiration_on": { "type": ["string", "null"] },
                "next_expiration_amount": { "type": ["integer", "null"] },
                "login_url": { "type": ["string", "null"] },
                "login_username": { "type": ["string", "null"] },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["id", "expected_version", "name", "kind", "unit", "primary_owner_id", "additional_owner_ids", "linked_account_ids"]
        })),
        rpc_write("delete_loyalty_program", "Deletes a loyalty program by ID.", true, true, id_schema("id", "Loyalty program ID.")),
        rpc_write("save_loyalty_balance", "Records a points/miles balance observation for a loyalty program.", false, false, json!({
            "type": "object",
            "properties": {
                "program_id": { "type": "integer" },
                "expected_version": { "type": "integer" },
                "balance": { "type": ["integer", "null"] },
                "as_of": { "type": ["string", "null"], "description": "Optional ISO date YYYY-MM-DD (defaults to today)." }
            },
            "required": ["program_id", "expected_version"]
        })),
        rpc_write("record_loyalty_activity", "Records earn, redeem, expire, or adjust activity on a loyalty program.", false, false, json!({
            "type": "object",
            "properties": {
                "program_id": { "type": "integer" },
                "expected_version": { "type": "integer" },
                "activity_on": { "type": "string" },
                "kind": { "type": "string", "enum": ["earn", "redeem", "expire", "adjust"] },
                "delta_points": { "type": "integer" },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["program_id", "expected_version", "activity_on", "kind", "delta_points"]
        })),
        rpc_write("transfer_loyalty_points", "Atomically transfers points between two loyalty programs.", false, false, json!({
            "type": "object",
            "properties": {
                "from_program_id": { "type": "integer" },
                "to_program_id": { "type": "integer" },
                "activity_on": { "type": "string" },
                "from_points": { "type": "integer" },
                "to_points": { "type": "integer" },
                "expected_from_version": { "type": "integer" },
                "expected_to_version": { "type": "integer" },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["from_program_id", "to_program_id", "activity_on", "from_points", "to_points", "expected_from_version", "expected_to_version"]
        })),
        rpc_read("list_loyalty_activities", "Lists loyalty program activity entries, optionally filtered by program_id.", json!({
            "type": "object",
            "properties": { "program_id": { "type": ["integer", "null"] } }
        })),

        // ---- 17. Identity Documents & Credit Scores (9) ----
        rpc_read("list_identity_documents", "Lists non-secret identity document rows, optionally filtered by person_id.", opt_person_schema()),
        rpc_write("create_identity_document", "Creates an identity document (document_number is encrypted; last4 is derived if omitted).", false, false, json!({
            "type": "object",
            "properties": {
                "person_id": { "type": "integer" },
                "doc_type": { "type": "string" },
                "issuing_region": { "type": ["string", "null"] },
                "document_number": { "type": ["string", "null"] },
                "last4": { "type": ["string", "null"] },
                "license_class": { "type": ["string", "null"] },
                "endorsements": { "type": ["string", "null"] },
                "restrictions": { "type": ["string", "null"] },
                "issued_on": { "type": ["string", "null"] },
                "expires_on": { "type": ["string", "null"] },
                "name_on_document": { "type": ["string", "null"] },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["person_id", "doc_type"]
        })),
        rpc_write("update_identity_document", "Updates an identity document with expected_version.", false, true, json!({
            "type": "object",
            "properties": {
                "id": { "type": "integer" },
                "expected_version": { "type": "integer" },
                "person_id": { "type": "integer" },
                "doc_type": { "type": "string" },
                "issuing_region": { "type": ["string", "null"] },
                "document_number": { "type": ["string", "null"] },
                "clear_document_number": { "type": "boolean" },
                "last4": { "type": ["string", "null"] },
                "license_class": { "type": ["string", "null"] },
                "endorsements": { "type": ["string", "null"] },
                "restrictions": { "type": ["string", "null"] },
                "issued_on": { "type": ["string", "null"] },
                "expires_on": { "type": ["string", "null"] },
                "name_on_document": { "type": ["string", "null"] },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["id", "expected_version", "person_id", "doc_type", "clear_document_number"]
        })),
        rpc_write("delete_identity_document", "Deletes an identity document by ID.", true, true, id_schema("id", "Identity document ID.")),
        rpc_read("list_credit_scores", "Lists credit score history rows, optionally filtered by person_id.", opt_person_schema()),
        rpc_read("list_latest_credit_scores", "Lists the latest credit score per (person, bureau), optionally filtered by person_id.", opt_person_schema()),
        rpc_write("add_credit_score", "Records a dated credit score observation.", false, false, json!({
            "type": "object",
            "properties": {
                "person_id": { "type": "integer" },
                "bureau": { "type": "string" },
                "score": { "type": "integer" },
                "recorded_on": { "type": "string" },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["person_id", "bureau", "score", "recorded_on"]
        })),
        rpc_write("update_credit_score", "Updates a credit score observation with expected_version.", false, true, json!({
            "type": "object",
            "properties": {
                "id": { "type": "integer" },
                "expected_version": { "type": "integer" },
                "person_id": { "type": "integer" },
                "bureau": { "type": "string" },
                "score": { "type": "integer" },
                "recorded_on": { "type": "string" },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["id", "expected_version", "person_id", "bureau", "score", "recorded_on"]
        })),
        rpc_write("delete_credit_score", "Deletes a credit score observation by ID.", true, true, id_schema("id", "Credit score ID.")),

        // ---- 18. Agenda (3) ----
        rpc_read("get_agenda", "Evaluates upcoming agenda deadlines, renewals, warranties, annual fees, tax installments, and contribution room milestones.", json!({
            "type": "object",
            "properties": {
                "person_id": { "type": ["integer", "null"] },
                "as_of": { "type": ["string", "null"], "description": "Optional ISO date YYYY-MM-DD." }
            }
        })),
        rpc_read("get_agenda_settings", "Returns book-level agenda lead times and notification mirroring toggle.", empty_schema()),
        rpc_write("update_agenda_settings", "Updates agenda lead times and notification toggle with expected_version.", false, true, json!({
            "type": "object",
            "properties": {
                "expected_version": { "type": "integer" },
                "document_expiry_days": { "type": "integer" },
                "policy_renewal_days": { "type": "integer" },
                "warranty_days": { "type": "integer" },
                "warranty_miles": { "type": "integer" },
                "promo_rate_days": { "type": "integer" },
                "signup_bonus_days": { "type": "integer" },
                "annual_fee_days": { "type": "integer" },
                "tax_installment_days": { "type": "integer" },
                "rate_lock_days": { "type": "integer" },
                "manual_premium_days": { "type": "integer" },
                "notifications_enabled": { "type": "boolean" }
            },
            "required": [
                "expected_version",
                "document_expiry_days",
                "policy_renewal_days",
                "warranty_days",
                "warranty_miles",
                "promo_rate_days",
                "signup_bonus_days",
                "annual_fee_days",
                "tax_installment_days",
                "rate_lock_days",
                "manual_premium_days",
                "notifications_enabled"
            ]
        })),

        // ---- 19. Custom Columns & Attachments (10) ----
        rpc_read("list_custom_column_defs", "Lists custom column definitions, optionally filtered by register name.", json!({
            "type": "object",
            "properties": { "register": { "type": ["string", "null"] } }
        })),
        rpc_write("create_custom_column_def", "Creates a custom column definition (text, money, date, url, boolean) on a register.", false, false, json!({
            "type": "object",
            "properties": {
                "register": { "type": "string" },
                "name": { "type": "string" },
                "col_type": { "type": "string", "enum": CUSTOM_COLUMN_TYPES },
                "sort_order": { "type": "integer" }
            },
            "required": ["register", "name", "col_type", "sort_order"]
        })),
        rpc_write("update_custom_column_def", "Renames or reorders a custom column definition with expected_version.", false, true, json!({
            "type": "object",
            "properties": {
                "id": { "type": "integer" },
                "expected_version": { "type": "integer" },
                "name": { "type": "string" },
                "sort_order": { "type": "integer" }
            },
            "required": ["id", "expected_version", "name", "sort_order"]
        })),
        rpc_write("delete_custom_column_def", "Deletes a custom column definition and its values by ID.", true, true, id_schema("id", "Custom column definition ID.")),
        rpc_read("list_custom_column_values", "Lists stored custom column values for a register and optional record_id.", json!({
            "type": "object",
            "properties": {
                "register": { "type": "string" },
                "record_id": { "type": ["integer", "null"] }
            },
            "required": ["register"]
        })),
        rpc_write("set_custom_column_value", "Sets or clears one custom column cell with optional parent/cell concurrency checks.", false, true, json!({
            "type": "object",
            "properties": {
                "column_def_id": { "type": "integer" },
                "record_id": { "type": "integer" },
                "value_text": { "type": ["string", "null"] },
                "expected_record_version": { "type": ["integer", "null"] },
                "expected_cell_version": { "type": ["integer", "null"] }
            },
            "required": ["column_def_id", "record_id"]
        })),
        rpc_read("list_attachments_meta", "Lists attachment metadata without reading attachment blob bytes.", json!({
            "type": "object",
            "properties": {
                "record_table": { "type": ["string", "null"] },
                "record_id": { "type": ["integer", "null"] }
            }
        })),
        rpc_write("add_attachment", "Stores an encrypted binary attachment (base64, max 10 MiB decoded) attached to any register record.", false, false, json!({
            "type": "object",
            "properties": {
                "record_table": { "type": "string" },
                "record_id": { "type": "integer" },
                "filename": { "type": "string" },
                "mime_type": { "type": "string" },
                "bytes_base64": { "type": "string" },
                "notes": { "type": ["string", "null"] }
            },
            "required": ["record_table", "record_id", "filename", "mime_type", "bytes_base64"]
        })),
        rpc_read("read_attachment_bytes", "Reads a single attachment's metadata and base64-encoded binary payload.", id_schema("attachment_id", "Attachment ID.")),
        rpc_write("delete_attachment", "Deletes an attachment and its encrypted chunks by attachment_id.", true, true, id_schema("attachment_id", "Attachment ID.")),

        // ---- 20. Export & Import (4) ----
        rpc_read("exportable_registers", "Lists register names supported for CSV export along with the book display name.", empty_schema()),
        rpc_read("export_csv", "Exports a register to RFC 4180 CSV. Secret fields are omitted by default and require include_secrets=true, plaintext_confirmed=true, and exact typed_book_name.", json!({
            "type": "object",
            "properties": {
                "register": { "type": "string" },
                "include_secrets": { "type": "boolean" },
                "typed_book_name": { "type": ["string", "null"] },
                "plaintext_confirmed": { "type": "boolean" }
            },
            "required": ["register"]
        })),
        rpc_read("list_import_reports", "Lists historical spreadsheet import reports, newest first.", empty_schema()),
        rpc_write("commit_import", "Commits a fully classified, conflict-free ImportPlan into an empty book in a single transaction.", false, false, json!({
            "type": "object",
            "description": "Serialized ImportPlan object returned by preview_import after resolving all unclassified rows and conflicts."
        })),
    ]
}

static CATALOG: OnceLock<Vec<McpToolDef>> = OnceLock::new();

pub fn all_tools() -> &'static [McpToolDef] {
    CATALOG.get_or_init(build_catalog).as_slice()
}

pub fn find_tool(name: &str) -> Option<&'static McpToolDef> {
    all_tools().iter().find(|t| t.name == name)
}

pub fn list_tools_json() -> Value {
    let tools: Vec<Value> = all_tools()
        .iter()
        .map(|t| {
            json!({
                "name": t.name,
                "description": t.description,
                "inputSchema": t.input_schema,
                "annotations": {
                    "readOnlyHint": t.read_only,
                    "destructiveHint": t.destructive,
                    "idempotentHint": t.idempotent,
                    "openWorldHint": false
                }
            })
        })
        .collect();
    json!({ "tools": tools })
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use caishen_core::{MCP_PROMPT_COUNT, MCP_RESOURCE_COUNT, MCP_TOOL_COUNT};

    use super::*;
    use crate::prompts::all_prompts;
    use crate::resources::all_resources;

    #[test]
    fn catalog_counts_match_core_constants_and_hygiene() {
        let tools = all_tools();
        assert_eq!(
            tools.len(),
            MCP_TOOL_COUNT,
            "update caishen_core::MCP_TOOL_COUNT to match catalog"
        );
        assert_eq!(all_resources().len(), MCP_RESOURCE_COUNT);
        assert_eq!(all_prompts().len(), MCP_PROMPT_COUNT);

        let mut seen = HashSet::new();
        for tool in tools {
            assert!(
                seen.insert(tool.name),
                "duplicate MCP tool name: {}",
                tool.name
            );
            assert_eq!(
                tool.input_schema.get("type").and_then(Value::as_str),
                Some("object"),
                "tool {} schema must have type=object",
                tool.name
            );
            assert!(
                !tool.description.contains('\u{2014}'),
                "em-dash found in tool {}",
                tool.name
            );
        }
        for res in all_resources() {
            assert!(!res.description.contains('\u{2014}'));
        }
        for p in all_prompts() {
            assert!(!p.description.contains('\u{2014}'));
        }
    }
}
