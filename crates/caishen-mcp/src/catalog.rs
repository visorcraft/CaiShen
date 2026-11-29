use std::sync::OnceLock;

use serde_json::{json, Map, Value};

use crate::backend::McpBackendError;
use crate::permissions::{McpPermissions, McpScope, ToolsetProfile};

/// Maps one action of a consolidated MCP tool to the permission scope it requires.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ActionScope {
    pub action: &'static str,
    pub scope: McpScope,
}

/// Dispatch classification for a tool in the consolidated catalog.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ToolKind {
    /// Action-routed domain-consolidated tool (23 tools).
    Domain,
    /// First-class ergonomic or composite top-level tool (15 tools).
    TopLevel,
}

/// Static definition of one MCP tool in CaiShen's consolidated 38-tool catalog.
#[derive(Debug, Clone)]
pub struct McpToolDef {
    pub name: &'static str,
    pub title: &'static str,
    pub description: &'static str,
    pub kind: ToolKind,
    /// Required scope for top-level single-purpose tools (`actions` is empty).
    pub required_scope: McpScope,
    /// Action-to-scope map for action-routed domain tools.
    pub actions: &'static [ActionScope],
    pub in_daily: bool,
    pub in_readonly: bool,
    pub idempotent_hint: bool,
    pub input_schema: Value,
    pub output_schema: Value,
}

const fn act(action: &'static str, scope: McpScope) -> ActionScope {
    ActionScope { action, scope }
}

const R: McpScope = McpScope::LedgerRead;
const W: McpScope = McpScope::LedgerWrite;
const D: McpScope = McpScope::LedgerDelete;
const S: McpScope = McpScope::LedgerSecrets;
const A: McpScope = McpScope::LedgerAdmin;

const PEOPLE_ACTIONS: &[ActionScope] = &[
    act("list", R),
    act("get", R),
    act("create", W),
    act("update", W),
    act("archive", W),
    act("unarchive", W),
    act("delete", D),
];

const ACCOUNTS_ACTIONS: &[ActionScope] = &[
    act("list", R),
    act("get", R),
    act("create", W),
    act("update", W),
    act("close", W),
    act("reopen", W),
    act("delete", D),
    act("update_notes", W),
    act("set_secret_note", W),
    act("move_secret_note_to_notes", S),
    act("delete_secret_note", D),
    act("list_observations", R),
    act("footer", R),
];

const SIGNUP_BONUS_ACTIONS: &[ActionScope] = &[
    act("list", R),
    act("get", R),
    act("create", W),
    act("update", W),
    act("delete", D),
    act("upsert_requirement", W),
    act("update_progress", W),
    act("delete_requirement", D),
];

const EDUCATION_ACTIONS: &[ActionScope] = &[
    act("overview", R),
    act("list_profiles", R),
    act("create_profile", W),
    act("update_profile", W),
    act("delete_profile", D),
    act("list_courses", R),
    act("create_course", W),
    act("update_course", W),
    act("delete_course", D),
    act("list_funding", R),
    act("create_funding", W),
    act("update_funding", W),
    act("delete_funding", D),
];

const CARDS_CASH_ACTIONS: &[ActionScope] = &[
    act("list_cards", R),
    act("set_card_extras", W),
    act("set_prior_products", W),
    act("set_authorized_users", W),
    act("set_reward_rules", W),
    act("list_cash", R),
    act("set_cash_extras", W),
];

const INVESTMENTS_QUOTES_ACTIONS: &[ActionScope] = &[
    act("list_investments", R),
    act("set_receivable", W),
    act("set_expected_inflow", W),
    act("list_currencies", R),
    act("upsert_currency", W),
    act("delete_currency", D),
    act("list_quotes", R),
    act("add_quote", W),
    act("delete_quote", D),
];

const RETIREMENT_BENEFITS_ACTIONS: &[ActionScope] = &[
    act("list_accounts", R),
    act("list_subtypes", R),
    act("add_subtype", W),
    act("update_subtype", W),
    act("delete_subtype", D),
    act("set_detail", W),
    act("set_beneficiaries", W),
    act("list_benefits", R),
    act("create_benefit", W),
    act("update_benefit", W),
    act("delete_benefit", D),
];

const LOANS_PROPERTIES_ACTIONS: &[ActionScope] = &[
    act("list_loans", R),
    act("set_loan_detail", W),
    act("list_properties", R),
    act("create_property", W),
    act("update_property", W),
    act("delete_property", D),
    act("save_property_value", W),
    act("list_property_values", R),
];

const POLICIES_ACTIONS: &[ActionScope] = &[
    act("list", R),
    act("create", W),
    act("update", W),
    act("delete", D),
    act("set_coverages", W),
    act("set_beneficiaries", W),
    act("save_cash_value", W),
    act("list_cash_values", R),
];

const VEHICLES_ACTIONS: &[ActionScope] = &[
    act("list", R),
    act("create", W),
    act("update", W),
    act("delete", D),
    act("add_odometer", W),
    act("list_odometers", R),
    act("save_value", W),
    act("list_values", R),
    act("set_warranties", W),
];

const BUDGET_ACTIONS: &[ActionScope] = &[
    act("view", R),
    act("set_stated_income", W),
    act("create_line", W),
    act("update_line", W),
    act("delete_line", D),
    act("copy_from_source", W),
    act("list_employments", R),
    act("create_employment", W),
    act("update_employment", W),
    act("delete_employment", D),
    act("set_payroll_splits", W),
    act("list_incomes", R),
    act("create_income", W),
    act("update_income", W),
    act("delete_income", D),
    act("list_services", R),
    act("create_service", W),
    act("update_service", W),
    act("delete_service", D),
];

const CONTRIBUTIONS_ACTIONS: &[ActionScope] = &[
    act("overview", R),
    act("seed_starter", W),
    act("ack_notice", W),
    act("upsert_limit", W),
    act("delete_limit", D),
    act("add_entry", W),
    act("update_entry", W),
    act("delete_entry", D),
];

const TAX_ACTIONS: &[ActionScope] = &[
    act("list_years", R),
    act("get_year", R),
    act("create_year", W),
    act("update_year", W),
    act("delete_year", D),
    act("create_installment", W),
    act("update_installment", W),
    act("delete_installment", D),
    act("create_payment", W),
    act("update_payment", W),
    act("delete_payment", D),
    act("list_links", R),
    act("create_link", W),
    act("update_link", W),
    act("delete_link", D),
];

const LOYALTY_ACTIONS: &[ActionScope] = &[
    act("list", R),
    act("get", R),
    act("create", W),
    act("update", W),
    act("delete", D),
    act("save_balance", W),
    act("list_observations", R),
    act("record_activity", W),
    act("transfer_points", W),
    act("list_activities", R),
    act("delete_activity", D),
];

const IDENTITY_SCORES_ACTIONS: &[ActionScope] = &[
    act("list_docs", R),
    act("create_doc", W),
    act("update_doc", W),
    act("delete_doc", D),
    act("list_scores", R),
    act("list_latest_scores", R),
    act("add_score", W),
    act("update_score", W),
    act("delete_score", D),
];

const AGENDA_ACTIONS: &[ActionScope] = &[
    act("get", R),
    act("get_settings", R),
    act("update_settings", W),
];

const LOGINS_ACTIONS: &[ActionScope] = &[
    act("list_institutions", R),
    act("upsert_institution", W),
    act("delete_institution", D),
    act("list_logins", R),
    act("get_login", R),
    act("upsert_login", W),
    act("delete_login", D),
    act("list_login_secrets", R),
    act("set_login_secret", W),
    act("delete_login_secret", D),
];

const CUSTOM_COLUMNS_ACTIONS: &[ActionScope] = &[
    act("list_defs", R),
    act("create_def", W),
    act("update_def", W),
    act("delete_def", D),
    act("list_values", R),
    act("set_value", W),
];

const ATTACHMENTS_ACTIONS: &[ActionScope] = &[
    act("list_meta", R),
    act("upload", W),
    act("read", R),
    act("update_meta", W),
    act("delete", D),
];

const SNAPSHOTS_ACTIONS: &[ActionScope] = &[
    act("list", R),
    act("get", R),
    act("live_net_worth", R),
    act("net_worth_overview", R),
    act("snapshot_now", W),
    act("snapshot_on", R),
    act("revise", W),
    act("delete", D),
    act("insert_imported", W),
];

const BOOK_ACTIONS: &[ActionScope] = &[
    act("status", R),
    act("about", R),
    act("today", R),
    act("update_settings", W),
    act("set_include_entities", W),
    act("backup", A),
    act("list_backups", R),
    act("verify_backup", A),
    act("compact", A),
    act("health_check", R),
    act("audit_log", R),
    act("license", R),
    act("mcp_info", R),
    act("validate_passphrase", R),
    act("list_recent_books", R),
    act("open_book", A),
    act("create_book", A),
    act("lock_book", A),
    act("rekey_book", A),
];

const IMPORT_ACTIONS: &[ActionScope] = &[
    act("preview", W),
    act("resolve", W),
    act("commit", W),
    act("cancel", W),
    act("list_reports", R),
];

const EXPORT_ACTIONS: &[ActionScope] = &[act("list_registers", R), act("export_csv", R)];

fn domain_schema(actions: &[ActionScope], extra_props: Value) -> Value {
    let action_names: Vec<Value> = actions
        .iter()
        .map(|a| Value::String(a.action.to_string()))
        .collect();
    let mut props = Map::new();
    props.insert(
        "action".to_string(),
        json!({ "type": "string", "enum": action_names }),
    );
    if let Value::Object(extra) = extra_props {
        for (k, v) in extra {
            props.insert(k, v);
        }
    }
    json!({
        "type": "object",
        "properties": Value::Object(props),
        "required": ["action"]
    })
}

fn generic_obj_output() -> Value {
    json!({ "type": "object" })
}

#[allow(clippy::too_many_arguments)]
fn domain_tool(
    name: &'static str,
    title: &'static str,
    description: &'static str,
    actions: &'static [ActionScope],
    in_daily: bool,
    in_readonly: bool,
    extra_props: Value,
) -> McpToolDef {
    McpToolDef {
        name,
        title,
        description,
        kind: ToolKind::Domain,
        required_scope: R,
        actions,
        in_daily,
        in_readonly,
        idempotent_hint: false,
        input_schema: domain_schema(actions, extra_props),
        output_schema: generic_obj_output(),
    }
}

#[allow(clippy::too_many_arguments)]
fn top_tool(
    name: &'static str,
    title: &'static str,
    description: &'static str,
    required_scope: McpScope,
    in_daily: bool,
    in_readonly: bool,
    idempotent_hint: bool,
    input_schema: Value,
    output_schema: Value,
) -> McpToolDef {
    McpToolDef {
        name,
        title,
        description,
        kind: ToolKind::TopLevel,
        required_scope,
        actions: &[],
        in_daily,
        in_readonly,
        idempotent_hint,
        input_schema,
        output_schema,
    }
}

fn build_catalog() -> Vec<McpToolDef> {
    vec![
        // ================= 23 Domain-Consolidated Tools =================
        domain_tool(
            "manage_people",
            "Manage People",
            "CRUD for household people/entities (partial-patch; dob/tax_id redacted). Delete requires ledger:delete.",
            PEOPLE_ACTIONS,
            false,
            true,
            json!({
                "id": { "type": "integer" },
                "legal_name": { "type": "string" },
                "preferred_name": { "type": "string" },
                "kind": { "type": "string", "enum": ["adult", "minor", "entity"] },
                "color": { "type": ["string", "null"] },
                "relationship": { "type": ["string", "null"] },
                "dob": { "type": ["string", "null"] },
                "tax_id": { "type": ["string", "null"] }
            }),
        ),
        domain_tool(
            "manage_accounts",
            "Manage Accounts",
            "CRUD, notes, secret_note, close/reopen, footer, and balance observations (auto-version, partial-patch). Deletes require ledger:delete.",
            ACCOUNTS_ACTIONS,
            false,
            true,
            json!({
                "account_id": { "type": "integer" },
                "name": { "type": "string" },
                "kind": { "type": "string" },
                "primary_owner_id": { "type": "integer" },
                "currency": { "type": "string" },
                "notes": { "type": ["string", "null"] },
                "secret_note": { "type": ["string", "null"] },
                "closed_on": { "type": ["string", "null"] },
                "include_closed": { "type": "boolean" },
                "person_id": { "type": ["integer", "null"] },
                "include_entities": { "type": ["boolean", "null"] },
                "kinds": { "type": "array" },
                "bucket": { "type": ["string", "null"] },
                "filter_field": { "type": "string" },
                "filter_value": { "type": "string" },
                "sort_by": { "type": "string" },
                "sort_dir": { "type": "string", "enum": ["asc", "desc"] },
                "limit": { "type": "integer" }
            }),
        ),
        domain_tool(
            "manage_signup_bonuses",
            "Manage Sign-Up Bonuses",
            "Single- and multi-requirement sign-up bonuses across cards, banks, brokerages, and retirement accounts. Deletes require ledger:delete.",
            SIGNUP_BONUS_ACTIONS,
            true,
            true,
            json!({
                "bonus_id": { "type": "integer" },
                "requirement_id": { "type": "integer" },
                "account_id": { "type": "integer" },
                "title": { "type": "string" },
                "status": { "type": "string", "enum": ["active", "met", "posted", "expired", "cancelled"] },
                "started_on": { "type": "string" },
                "window_days": { "type": ["integer", "null"] },
                "reward_kind": { "type": "string", "enum": ["cash", "points", "other"] },
                "requirements": { "type": "array" },
                "current_amount_minor": { "type": ["integer", "null"] },
                "current_count": { "type": ["integer", "null"] },
                "completed": { "type": ["boolean", "null"] }
            }),
        ),
        domain_tool(
            "manage_education",
            "Manage Education",
            "Academic school profiles (portal_password redacted), courses, and scholarships/529/funding. Deletes require ledger:delete.",
            EDUCATION_ACTIONS,
            false,
            true,
            json!({
                "id": { "type": "integer" },
                "person_id": { "type": "integer" },
                "profile_id": { "type": ["integer", "null"] },
                "school_name": { "type": "string" },
                "portal_password": { "type": ["string", "null"] },
                "course_name": { "type": "string" },
                "status": { "type": "string", "enum": ["planned", "in_progress", "completed", "dropped"] },
                "kind": { "type": "string", "enum": ["scholarship", "grant", "withdrawal_529", "out_of_pocket", "tuition"] },
                "title": { "type": "string" },
                "amount_minor": { "type": "integer" },
                "amount_input": { "type": "string" }
            }),
        ),
        domain_tool(
            "manage_cards_cash",
            "Manage Cards & Cash",
            "List cards/cash, apply atomic partial patches to extras, and set prior products, authorized users, and reward rules.",
            CARDS_CASH_ACTIONS,
            false,
            false,
            json!({
                "account_id": { "type": "integer" },
                "person_id": { "type": ["integer", "null"] },
                "include_closed": { "type": "boolean" },
                "prior_products": { "type": "array" },
                "person_ids": { "type": "array" },
                "rules": { "type": "array" },
                "network": { "type": ["string", "null"] },
                "product": { "type": ["string", "null"] },
                "last4": { "type": ["string", "null"] },
                "annual_fee_due_on": { "type": ["string", "null"] },
                "promo_apr_ends_on": { "type": ["string", "null"] },
                "signup_bonus_status": { "type": ["string", "null"] },
                "autopay_kind": { "type": ["string", "null"] },
                "routing_number": { "type": ["string", "null"] },
                "fee_waived_when": { "type": ["string", "null"] },
                "direct_deposit_req": { "type": ["string", "null"] },
                "promo_text": { "type": ["string", "null"] },
                "promo_ends_on": { "type": ["string", "null"] },
                "atm_rebate": { "type": ["string", "null"] },
                "full_number": { "type": "string" },
                "expiration": { "type": "string" },
                "cvv": { "type": "string" },
                "pin": { "type": "string" },
                "account_number": { "type": "string" },
                "member_number": { "type": "string" },
                "autopay_day": { "type": ["integer", "null"] },
                "pay_from_account_id": { "type": ["integer", "null"] },
                "debit_draws_from_account_id": { "type": ["integer", "null"] },
                "apy_bps": { "type": ["integer", "null"] },
                "min_balance_waive_fee": { "type": ["integer", "null"] },
                "monthly_fee": { "type": ["integer", "null"] },
                "overdraft_limit": { "type": ["integer", "null"] },
                "clear_full_number": { "type": "boolean" },
                "clear_expiration": { "type": "boolean" },
                "clear_cvv": { "type": "boolean" },
                "clear_pin": { "type": "boolean" },
                "clear_account_number": { "type": "boolean" },
                "clear_member_number": { "type": "boolean" }
            }),
        ),
        domain_tool(
            "manage_investments_quotes",
            "Manage Investments & FX",
            "List investments, set receivable/expected inflow details, manage currencies and FX quotes. Deletes require ledger:delete.",
            INVESTMENTS_QUOTES_ACTIONS,
            false,
            false,
            json!({
                "id": { "type": "integer" },
                "account_id": { "type": "integer" },
                "person_id": { "type": ["integer", "null"] },
                "include_closed": { "type": "boolean" },
                "code": { "type": "string" },
                "scale": { "type": "integer" },
                "base_code": { "type": "string" },
                "quote_currency": { "type": "string" },
                "numerator": { "type": "integer" },
                "denominator": { "type": "integer" },
                "as_of": { "type": "string" }
            }),
        ),
        domain_tool(
            "manage_retirement_benefits",
            "Manage Retirement & Benefits",
            "List retirement/education accounts, apply atomic partial patches to details, and manage subtypes, beneficiaries, and employee benefits.",
            RETIREMENT_BENEFITS_ACTIONS,
            false,
            false,
            json!({
                "id": { "type": "integer" },
                "account_id": { "type": "integer" },
                "person_id": { "type": ["integer", "null"] },
                "include_closed": { "type": "boolean" },
                "account_kind": { "type": "string" },
                "beneficiaries": { "type": "array" },
                "last4": { "type": ["string", "null"] },
                "custodian_person_id": { "type": ["integer", "null"] },
                "accepts_employer_contributions": { "type": "boolean" },
                "account_number": { "type": "string" },
                "clear_account_number": { "type": "boolean" }
            }),
        ),
        domain_tool(
            "manage_loans_properties",
            "Manage Loans & Properties",
            "List loans/properties, apply atomic partial patches to loan details, manage properties, and save/list property values.",
            LOANS_PROPERTIES_ACTIONS,
            false,
            false,
            json!({
                "id": { "type": "integer" },
                "account_id": { "type": "integer" },
                "property_id": { "type": "integer" },
                "person_id": { "type": ["integer", "null"] },
                "include_closed": { "type": "boolean" },
                "nickname": { "type": "string" },
                "amount": { "type": ["integer", "null"] },
                "amount_input": { "type": "string" },
                "as_of": { "type": "string" },
                "payment_cadence": { "type": ["string", "null"] },
                "next_due_on": { "type": ["string", "null"] },
                "payoff_cadence": { "type": ["string", "null"] },
                "payoff_target_date": { "type": ["string", "null"] },
                "interest_rate_bps": { "type": ["integer", "null"] },
                "payment_amount": { "type": ["integer", "null"] },
                "original_amount": { "type": ["integer", "null"] },
                "payoff_payment_amount": { "type": ["integer", "null"] },
                "linked_property_id": { "type": ["integer", "null"] },
                "linked_vehicle_id": { "type": ["integer", "null"] }
            }),
        ),
        domain_tool(
            "manage_policies",
            "Manage Policies",
            "CRUD insurance policies (partial-patch), set coverages/beneficiaries, save/list cash values. Delete requires ledger:delete.",
            POLICIES_ACTIONS,
            false,
            false,
            json!({
                "id": { "type": "integer" },
                "policy_id": { "type": "integer" },
                "coverages": { "type": "array" },
                "beneficiaries": { "type": "array" },
                "amount": { "type": ["integer", "null"] },
                "amount_input": { "type": "string" }
            }),
        ),
        domain_tool(
            "manage_vehicles",
            "Manage Vehicles",
            "CRUD vehicles (partial-patch), record/list odometers and valuations, set warranties. Delete requires ledger:delete.",
            VEHICLES_ACTIONS,
            false,
            false,
            json!({
                "id": { "type": "integer" },
                "vehicle_id": { "type": "integer" },
                "miles": { "type": "integer" },
                "amount": { "type": ["integer", "null"] },
                "amount_input": { "type": "string" },
                "warranties": { "type": "array" }
            }),
        ),
        domain_tool(
            "manage_budget",
            "Manage Budget & Jobs",
            "Budget view, stated income, lines, multi-job employments with payroll splits, incomes, and services. Deletes require ledger:delete.",
            BUDGET_ACTIONS,
            true,
            true,
            json!({
                "id": { "type": "integer" },
                "year": { "type": "integer" },
                "month": { "type": "integer" },
                "employment_id": { "type": "integer" },
                "name": { "type": "string" },
                "amount": { "type": "integer" },
                "amount_input": { "type": "string" },
                "splits": { "type": "array" }
            }),
        ),
        domain_tool(
            "manage_contributions",
            "Manage Contributions",
            "Tax-year contribution overview, seed US limits, custom per-person/subtype limits (e.g. 401k), and entries. Deletes require ledger:delete.",
            CONTRIBUTIONS_ACTIONS,
            false,
            false,
            json!({
                "id": { "type": "integer" },
                "tax_year": { "type": "integer" },
                "person_id": { "type": "integer" },
                "subtype_id": { "type": "integer" },
                "account_id": { "type": "integer" },
                "amount_input": { "type": "string" }
            }),
        ),
        domain_tool(
            "manage_tax",
            "Manage Taxes & Links",
            "CRUD tax years, quarterly installments, tax payments (secrets redacted), and pinned links. Deletes require ledger:delete.",
            TAX_ACTIONS,
            false,
            false,
            json!({
                "id": { "type": "integer" },
                "tax_year_id": { "type": "integer" },
                "year": { "type": "integer" },
                "amount": { "type": "integer" },
                "amount_input": { "type": "string" },
                "processor_fee": { "type": "integer" },
                "processor_fee_input": { "type": "string" }
            }),
        ),
        domain_tool(
            "manage_loyalty",
            "Manage Loyalty",
            "CRUD loyalty programs, save/list balances, record activities, and transfer points. Deletes require ledger:delete.",
            LOYALTY_ACTIONS,
            false,
            false,
            json!({
                "id": { "type": "integer" },
                "program_id": { "type": "integer" },
                "balance": { "type": ["integer", "null"] },
                "delta_points": { "type": "integer" }
            }),
        ),
        domain_tool(
            "manage_identity_scores",
            "Manage Identity & Scores",
            "CRUD identity document metadata (document_number redacted) and credit score history. Deletes require ledger:delete.",
            IDENTITY_SCORES_ACTIONS,
            false,
            false,
            json!({
                "id": { "type": "integer" },
                "person_id": { "type": ["integer", "null"] },
                "bureau": { "type": "string" },
                "score": { "type": "integer" }
            }),
        ),
        domain_tool(
            "manage_agenda",
            "Manage Agenda",
            "Get derived upcoming/overdue financial deadlines (incl. sign-up bonuses) and reminder lead-day settings.",
            AGENDA_ACTIONS,
            true,
            true,
            json!({
                "person_id": { "type": ["integer", "null"] },
                "as_of": { "type": ["string", "null"] }
            }),
        ),
        domain_tool(
            "manage_logins",
            "Manage Logins & Secrets",
            "CRUD institutions, shared logins (password redacted), and login_secret entries. Deletes require ledger:delete.",
            LOGINS_ACTIONS,
            false,
            false,
            json!({
                "id": { "type": "integer" },
                "institution_id": { "type": "integer" },
                "person_id": { "type": "integer" },
                "login_id": { "type": "integer" },
                "username": { "type": "string" },
                "password": { "type": ["string", "null"] },
                "secret": { "type": ["string", "null"] }
            }),
        ),
        domain_tool(
            "manage_custom_columns",
            "Manage Custom Columns",
            "CRUD custom column definitions and get/set cell values. Delete requires ledger:delete.",
            CUSTOM_COLUMNS_ACTIONS,
            false,
            false,
            json!({
                "id": { "type": "integer" },
                "register": { "type": "string" },
                "column_def_id": { "type": "integer" },
                "record_id": { "type": "integer" },
                "value_text": { "type": ["string", "null"] }
            }),
        ),
        domain_tool(
            "manage_attachments",
            "Manage Attachments",
            "List metadata, upload (base64 or opt-in local_path), read (native image/text/resource_link), update metadata, or delete (ledger:delete).",
            ATTACHMENTS_ACTIONS,
            false,
            false,
            json!({
                "attachment_id": { "type": "integer" },
                "record_table": { "type": "string" },
                "record_id": { "type": "integer" },
                "filename": { "type": "string" },
                "mime_type": { "type": "string" },
                "bytes_base64": { "type": "string" },
                "local_path": { "type": "string" },
                "output_path": { "type": "string" }
            }),
        ),
        domain_tool(
            "manage_snapshots",
            "Manage Snapshots",
            "List/get snapshots, live net worth (today or as_of), take/revise/import/delete snapshots. Delete requires ledger:delete.",
            SNAPSHOTS_ACTIONS,
            false,
            false,
            json!({
                "id": { "type": "integer" },
                "as_of": { "type": ["string", "null"] },
                "person_id": { "type": ["integer", "null"] },
                "include_entities": { "type": ["boolean", "null"] }
            }),
        ),
        domain_tool(
            "manage_book",
            "Manage Book & Admin",
            "Status, settings, health_check, audit_log, license, mcp_info, backups, and opt-in ledger:admin maintenance (backup/compact/local book lifecycle).",
            BOOK_ACTIONS,
            false,
            false,
            json!({
                "reporting_currency": { "type": "string" },
                "time_zone": { "type": "string" },
                "idle_minutes": { "type": "integer", "description": "0 (never auto-lock) or 1..=1440 minutes" },
                "include_entities": { "type": "boolean" },
                "backup_name": { "type": "string" },
                "limit": { "type": "integer" },
                "entity_table": { "type": "string" },
                "filter_action": { "type": "string" },
                "actor_token_id": { "type": "string" },
                "tool_name": { "type": "string" },
                "record_id": { "type": "string" },
                "mcp_session_id": { "type": "string" },
                "since": { "type": "string" },
                "until": { "type": "string" },
                "book_dir": { "type": "string" },
                "passphrase_file": { "type": "string" }
            }),
        ),
        domain_tool(
            "manage_import",
            "Manage Imports",
            "Stateful zeroized spreadsheet import: preview (.xlsx/.ods) -> resolve -> commit -> list_reports.",
            IMPORT_ACTIONS,
            false,
            false,
            json!({
                "plan_id": { "type": "string" },
                "extension": { "type": "string", "enum": ["xlsx", "ods"] },
                "bytes_base64": { "type": "string" },
                "path": { "type": "string" },
                "resolutions": { "type": "array" }
            }),
        ),
        domain_tool(
            "export_data",
            "Export Data",
            "List exportable registers or export CSV (include_secrets requires ledger:secrets + confirmation; output_path requires local --allow-local-paths).",
            EXPORT_ACTIONS,
            false,
            false,
            json!({
                "register": { "type": "string" },
                "include_secrets": { "type": "boolean" },
                "typed_book_name": { "type": "string" },
                "plaintext_confirmed": { "type": "boolean" },
                "output_path": { "type": "string" }
            }),
        ),
        // ================= 15 Top-Level Ergonomic & Composite Tools =================
        top_tool(
            "household_briefing",
            "Household Briefing",
            "One-call executive dashboard: live net worth + delta, needs-review, agenda, monthly budget, contribution alerts, and active sign-up bonuses.",
            R,
            true,
            true,
            true,
            json!({ "type": "object", "properties": { "as_of": { "type": ["string", "null"] } } }),
            generic_obj_output(),
        ),
        top_tool(
            "get_account_balance",
            "Get Account Balance",
            "Look up account balance(s) by account_id, name/last4 substring, kind, or person_id with formatted currency and integer minor units.",
            R,
            true,
            true,
            true,
            json!({
                "type": "object",
                "properties": {
                    "account_id": { "type": "integer" },
                    "name": { "type": "string" },
                    "kind": { "type": "string" },
                    "person_id": { "type": "integer" },
                    "include_closed": { "type": "boolean" }
                }
            }),
            generic_obj_output(),
        ),
        top_tool(
            "set_account_balance",
            "Set Account Balance",
            "Record a balance observation or correction (auto-resolves expected_version; accepts amount_input or amount_minor).",
            W,
            true,
            false,
            false,
            json!({
                "type": "object",
                "properties": {
                    "account_id": { "type": "integer" },
                    "amount_input": { "type": "string" },
                    "amount_minor": { "type": ["integer", "null"] },
                    "as_of": { "type": "string" },
                    "correction_of": { "type": "integer" },
                    "expected_version": { "type": "integer" }
                },
                "required": ["account_id"]
            }),
            generic_obj_output(),
        ),
        top_tool(
            "confirm_account_unchanged",
            "Confirm Unchanged",
            "Stamp an account's last_checked date to today without changing its balance (auto-resolves expected_version).",
            W,
            true,
            false,
            true,
            json!({
                "type": "object",
                "properties": {
                    "account_id": { "type": "integer" },
                    "expected_version": { "type": "integer" }
                },
                "required": ["account_id"]
            }),
            generic_obj_output(),
        ),
        top_tool(
            "batch_update_balances",
            "Batch Update Balances",
            "Atomically update N balances and/or confirm M accounts unchanged in one transaction with one snapshot recompute.",
            W,
            true,
            false,
            false,
            json!({
                "type": "object",
                "properties": { "items": { "type": "array" } },
                "required": ["items"]
            }),
            generic_obj_output(),
        ),
        top_tool(
            "onboard_household",
            "Onboard Household",
            "Single-transaction setup wizard: create currencies, settings, people, properties, vehicles, loyalty, accounts, balances, and initial snapshot.",
            W,
            false,
            false,
            false,
            json!({
                "type": "object",
                "properties": {
                    "people": { "type": "array" },
                    "accounts": { "type": "array" },
                    "properties": { "type": "array" },
                    "vehicles": { "type": "array" },
                    "loyalty_programs": { "type": "array" },
                    "create_initial_snapshot": { "type": "boolean" }
                }
            }),
            generic_obj_output(),
        ),
        top_tool(
            "monthly_reconciliation_report",
            "Monthly Reconciliation",
            "Audit linked budget drifts, stale/unknown balances, missing FX quotes, and expiring items within 60 days.",
            R,
            true,
            true,
            true,
            json!({
                "type": "object",
                "properties": {
                    "year": { "type": "integer" },
                    "month": { "type": "integer" }
                }
            }),
            generic_obj_output(),
        ),
        top_tool(
            "get_net_worth",
            "Get Net Worth",
            "Return live household net worth by bucket with formatted reporting currency total and historical snapshots.",
            R,
            true,
            true,
            true,
            json!({
                "type": "object",
                "properties": {
                    "person_id": { "type": ["integer", "null"] },
                    "include_entities": { "type": ["boolean", "null"] }
                }
            }),
            generic_obj_output(),
        ),
        top_tool(
            "needs_review",
            "Needs Review Queue",
            "List open accounts with stale or unknown balances needing balance updates or unchanged confirmation.",
            R,
            true,
            true,
            true,
            json!({ "type": "object", "properties": { "as_of": { "type": ["string", "null"] } } }),
            generic_obj_output(),
        ),
        top_tool(
            "search_book",
            "Search Ledger",
            "Search non-secret text across 19 ledger tables (secret columns are never scanned).",
            R,
            true,
            true,
            true,
            json!({
                "type": "object",
                "properties": { "query": { "type": "string" } },
                "required": ["query"]
            }),
            generic_obj_output(),
        ),
        top_tool(
            "reveal_secret",
            "Reveal Secret Field",
            "Decrypt one secret field on explicit user request. Requires opt-in ledger:secrets (--allow-secrets); audited without storing secret value.",
            S,
            false,
            false,
            true,
            json!({
                "type": "object",
                "properties": {
                    "entity": {
                        "type": "string",
                        "enum": [
                            "card_extras",
                            "cash_account_extras",
                            "person",
                            "login",
                            "login_secret",
                            "account",
                            "retirement_education_detail",
                            "policy",
                            "vehicle",
                            "service",
                            "identity_document",
                            "tax_payment",
                            "education_profile"
                        ]
                    },
                    "id": { "type": "integer" },
                    "field": { "type": "string" }
                },
                "required": ["entity", "id", "field"]
            }),
            generic_obj_output(),
        ),
        top_tool(
            "undo_edit",
            "Undo Edit",
            "Revert a reversible edit by opaque undo_token (or the most recent edit in this MCP session).",
            W,
            true,
            false,
            false,
            json!({ "type": "object", "properties": { "undo_token": { "type": "string" } } }),
            generic_obj_output(),
        ),
        top_tool(
            "list_undo_history",
            "List Undo History",
            "List recent reversible edits and opaque undo tokens recorded on this host/session.",
            R,
            true,
            true,
            true,
            json!({ "type": "object", "properties": {} }),
            generic_obj_output(),
        ),
        top_tool(
            "parse_money_input",
            "Parse Money Input",
            "Parse currency text (e.g. '$1,234.56') into exact minor units using currency_code or explicit scale.",
            R,
            true,
            true,
            true,
            json!({
                "type": "object",
                "properties": {
                    "input": { "type": "string" },
                    "currency_code": { "type": "string" },
                    "scale": { "type": "integer", "minimum": 0, "maximum": 18 }
                },
                "required": ["input"]
            }),
            generic_obj_output(),
        ),
        top_tool(
            "enable_toolset",
            "Switch Toolset",
            "Switch active MCP toolset profile (core, daily, readonly) and emit notifications/tools/list_changed.",
            R,
            true,
            false,
            true,
            json!({
                "type": "object",
                "properties": { "toolset": { "type": "string", "enum": ["core", "daily", "readonly"] } },
                "required": ["toolset"]
            }),
            generic_obj_output(),
        ),
    ]
}

static CATALOG: OnceLock<Vec<McpToolDef>> = OnceLock::new();

pub fn all_tools() -> &'static [McpToolDef] {
    CATALOG.get_or_init(build_catalog).as_slice()
}

pub fn find_tool(name: &str) -> Option<&'static McpToolDef> {
    all_tools().iter().find(|t| t.name == name)
}

/// Returns the required [`McpScope`] for a domain tool action, or `None` if `action` is unknown.
pub fn action_required_scope(def: &McpToolDef, action: &str) -> Option<McpScope> {
    def.actions
        .iter()
        .find(|a| a.action == action)
        .map(|a| a.scope)
}

pub fn tool_in_profile(def: &McpToolDef, profile: ToolsetProfile) -> bool {
    match profile {
        ToolsetProfile::Core => true,
        ToolsetProfile::Daily => def.in_daily,
        ToolsetProfile::Readonly => def.in_readonly,
    }
}

pub fn is_local_stdio_only_action(tool_name: &str, action: &str) -> bool {
    tool_name == "manage_book"
        && matches!(
            action,
            "verify_backup"
                | "list_recent_books"
                | "open_book"
                | "create_book"
                | "lock_book"
                | "rekey_book"
        )
}

/// Checks the scopes, transport, and active toolset before dispatching a tool call.
pub fn check_tool_call_policy(
    def: &McpToolDef,
    active_profile: ToolsetProfile,
    args: &Value,
    perms: &McpPermissions,
    is_local_stdio: bool,
) -> Result<(), McpBackendError> {
    let check_profile = || {
        if tool_in_profile(def, active_profile) {
            Ok(())
        } else {
            Err(McpBackendError::forbidden(
                "tool_not_in_toolset",
                format!(
                    "tool '{}' is not enabled in active toolset '{}'; switch toolset via enable_toolset",
                    def.name,
                    active_profile.as_str()
                ),
            ))
        }
    };

    if def.kind == ToolKind::TopLevel {
        perms.check(def.required_scope)?;
        if def.name == "enable_toolset" && active_profile == ToolsetProfile::Readonly {
            return Ok(());
        }
        return check_profile();
    }

    let Some(action) = args.get("action").and_then(Value::as_str) else {
        return check_profile();
    };
    let Some(mut effective_scope) = action_required_scope(def, action) else {
        if action.starts_with("delete") {
            perms.check(D)?;
        }
        check_profile()?;
        return Err(McpBackendError::bad_request(
            "invalid_action",
            format!("unknown action '{action}' for tool '{}'", def.name),
        ));
    };

    perms.check(effective_scope)?;
    if def.name == "manage_accounts" && action == "move_secret_note_to_notes" {
        perms.check(W)?;
    }
    if def.name == "export_data"
        && action == "export_csv"
        && args.get("include_secrets").and_then(Value::as_bool) == Some(true)
    {
        perms.check(S)?;
        effective_scope = S;
    }
    if !is_local_stdio && is_local_stdio_only_action(def.name, action) {
        return Err(McpBackendError::forbidden(
            "local_stdio_only",
            format!(
                "action '{action}' on '{}' is only supported in local stdio mode",
                def.name
            ),
        ));
    }
    check_profile()?;
    if active_profile == ToolsetProfile::Readonly && effective_scope != R {
        return Err(McpBackendError::forbidden(
            "action_not_in_toolset",
            format!(
                "action '{action}' on tool '{}' is disabled in active toolset 'readonly'",
                def.name
            ),
        ));
    }
    Ok(())
}

/// Serializes the filtered `tools/list` response for local stdio.
pub fn list_tools_json_for(profile: ToolsetProfile, perms: &McpPermissions) -> Value {
    list_tools_json_for_transport(profile, perms, true)
}

/// Lists tools and actions available under the active toolset, scopes, and transport.
pub fn list_tools_json_for_transport(
    profile: ToolsetProfile,
    perms: &McpPermissions,
    is_local_stdio: bool,
) -> Value {
    let local_paths_enabled = is_local_stdio && perms.allow_local_paths;
    let mut items = Vec::new();
    for def in all_tools() {
        if !tool_in_profile(def, profile) {
            continue;
        }
        match def.kind {
            ToolKind::TopLevel => {
                if !perms.has(def.required_scope) {
                    continue;
                }
                let read_only = matches!(def.required_scope, R | S);
                let destructive = matches!(def.required_scope, D);
                items.push(json!({
                    "name": def.name,
                    "title": def.title,
                    "description": def.description,
                    "inputSchema": def.input_schema,
                    "outputSchema": def.output_schema,
                    "annotations": {
                        "readOnlyHint": read_only,
                        "destructiveHint": destructive,
                        "idempotentHint": def.idempotent_hint,
                        "openWorldHint": false
                    }
                }));
            }
            ToolKind::Domain => {
                let permitted: Vec<&ActionScope> = def
                    .actions
                    .iter()
                    .filter(|a| {
                        if !is_local_stdio && is_local_stdio_only_action(def.name, a.action) {
                            return false;
                        }
                        if profile == ToolsetProfile::Readonly && a.scope != R {
                            return false;
                        }
                        if !perms.has(a.scope) {
                            return false;
                        }
                        if def.name == "manage_accounts" && a.action == "move_secret_note_to_notes"
                        {
                            return perms.has(W);
                        }
                        true
                    })
                    .collect();
                if permitted.is_empty() {
                    continue;
                }
                let read_only = permitted.iter().all(|a| a.scope == R);
                let destructive = permitted.iter().any(|a| a.scope == D);
                let mut schema = def.input_schema.clone();
                if let Some(properties) =
                    schema.get_mut("properties").and_then(Value::as_object_mut)
                {
                    if let Some(action) =
                        properties.get_mut("action").and_then(Value::as_object_mut)
                    {
                        let allowed_enum =
                            permitted.iter().map(|a| Value::from(a.action)).collect();
                        action.insert("enum".to_string(), Value::Array(allowed_enum));
                    }
                    let hidden: &[&str] = match def.name {
                        "manage_attachments" if !local_paths_enabled => {
                            &["local_path", "output_path"]
                        }
                        "manage_import" if !local_paths_enabled => &["path"],
                        "export_data" if !local_paths_enabled => &["output_path"],
                        "manage_book" if !is_local_stdio => &["book_dir", "passphrase_file"],
                        _ => &[],
                    };
                    for key in hidden {
                        properties.remove(*key);
                    }
                }
                items.push(json!({
                    "name": def.name,
                    "title": def.title,
                    "description": def.description,
                    "inputSchema": schema,
                    "outputSchema": def.output_schema,
                    "annotations": {
                        "readOnlyHint": read_only,
                        "destructiveHint": destructive,
                        "idempotentHint": read_only,
                        "openWorldHint": false
                    }
                }));
            }
        }
    }
    json!({ "tools": items })
}

/// Convenience helper listing the full `core` catalog under default safe permissions.
pub fn list_tools_json() -> Value {
    list_tools_json_for(ToolsetProfile::Core, &McpPermissions::default_safe())
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;
    use crate::permissions::{
        CORE_TOOL_COUNT, DAILY_TOOL_COUNT, PROMPT_COUNT, READONLY_TOOL_COUNT,
        RESOURCE_TEMPLATE_COUNT, STATIC_RESOURCE_COUNT,
    };
    use crate::prompts::all_prompts;
    use crate::resources::{all_resource_templates, all_resources};

    #[test]
    fn consolidated_catalog_counts_uniqueness_and_payload_budget() {
        let tools = all_tools();
        assert_eq!(tools.len(), CORE_TOOL_COUNT);

        let mut seen = HashSet::new();
        for t in tools {
            assert!(seen.insert(t.name), "duplicate tool name {}", t.name);
            assert!(!t.title.is_empty());
            assert!(!t.description.is_empty());
            assert_eq!(
                t.input_schema.get("type").and_then(Value::as_str),
                Some("object")
            );
            assert_eq!(
                t.output_schema.get("type").and_then(Value::as_str),
                Some("object")
            );
        }

        let full_perms = McpPermissions {
            allow_local_paths: true,
            ..McpPermissions::full_access()
        };
        let full_list = list_tools_json_for(ToolsetProfile::Core, &full_perms);
        assert_eq!(
            full_list["tools"].as_array().unwrap().len(),
            CORE_TOOL_COUNT
        );
        let compact = serde_json::to_string(&full_list).unwrap();
        assert!(
            compact.len() < 30_000,
            "tools/list compact JSON payload must be <30,000 bytes, got {} bytes",
            compact.len()
        );
        assert!(compact.len() < 29_500, "got {} bytes", compact.len());

        let safe_list = list_tools_json_for(ToolsetProfile::Core, &McpPermissions::default_safe());
        let safe_names: HashSet<&str> = safe_list["tools"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|t| t["name"].as_str())
            .collect();
        assert!(!safe_names.contains("reveal_secret"));
        assert_eq!(safe_names.len(), CORE_TOOL_COUNT - 1);

        let daily_list =
            list_tools_json_for(ToolsetProfile::Daily, &McpPermissions::default_safe());
        assert_eq!(DAILY_TOOL_COUNT, 16);
        assert_eq!(
            daily_list["tools"].as_array().unwrap().len(),
            DAILY_TOOL_COUNT
        );
        assert_eq!(READONLY_TOOL_COUNT, 14);

        assert_eq!(all_resources().len(), STATIC_RESOURCE_COUNT);
        assert_eq!(all_resource_templates().len(), RESOURCE_TEMPLATE_COUNT);
        assert_eq!(all_prompts().len(), PROMPT_COUNT);
    }

    #[test]
    fn readonly_catalog_only_advertises_read_actions() {
        for perms in [
            McpPermissions::readonly(),
            McpPermissions::default_safe(),
            McpPermissions::full_access(),
        ] {
            for is_local_stdio in [true, false] {
                let list =
                    list_tools_json_for_transport(ToolsetProfile::Readonly, &perms, is_local_stdio);
                let tools = list["tools"].as_array().unwrap();
                assert_eq!(tools.len(), READONLY_TOOL_COUNT);
                for tool in tools {
                    assert_eq!(tool["annotations"]["readOnlyHint"].as_bool(), Some(true));
                    assert_eq!(
                        tool["annotations"]["destructiveHint"].as_bool(),
                        Some(false)
                    );
                    let def = find_tool(tool["name"].as_str().unwrap()).unwrap();
                    if def.kind == ToolKind::Domain {
                        let actions = tool["inputSchema"]["properties"]["action"]["enum"]
                            .as_array()
                            .unwrap();
                        assert!(!actions.is_empty());
                        for action in actions {
                            assert_eq!(
                                action_required_scope(def, action.as_str().unwrap()),
                                Some(R)
                            );
                        }
                    } else {
                        assert_eq!(def.required_scope, R);
                    }
                }
            }
        }
    }

    #[test]
    fn catalog_hides_local_actions_and_paths_by_transport() {
        let perms = McpPermissions::full_access();
        let full_local = McpPermissions {
            allow_local_paths: true,
            ..perms.clone()
        };
        for (perms, is_local_stdio) in [(&full_local, false), (&perms, true), (&full_local, true)] {
            let list = list_tools_json_for_transport(ToolsetProfile::Core, perms, is_local_stdio);
            let tools = list["tools"].as_array().unwrap();
            let properties = |name: &str| {
                &tools.iter().find(|tool| tool["name"] == name).unwrap()["inputSchema"]
                    ["properties"]
            };
            let book = properties("manage_book");
            let actions = book["action"]["enum"].as_array().unwrap();
            for action in [
                "verify_backup",
                "list_recent_books",
                "open_book",
                "create_book",
                "lock_book",
                "rekey_book",
            ] {
                assert_eq!(
                    actions.iter().any(|a| a == action),
                    is_local_stdio,
                    "{action}"
                );
            }
            for key in ["book_dir", "passphrase_file"] {
                assert_eq!(book.get(key).is_some(), is_local_stdio, "{key}");
            }
            for (name, key) in [
                ("manage_attachments", "local_path"),
                ("manage_attachments", "output_path"),
                ("manage_import", "path"),
                ("export_data", "output_path"),
            ] {
                assert_eq!(
                    properties(name).get(key).is_some(),
                    perms.allow_local_paths && is_local_stdio,
                    "{name}.{key}"
                );
            }
        }
    }

    #[test]
    fn call_policy_checks_scope_before_toolset_and_transport() {
        let readonly = ToolsetProfile::Readonly;
        let full = McpPermissions::full_access();
        let safe = McpPermissions::default_safe();
        for (tool, profile, args, perms, local, code) in [
            (
                "confirm_account_unchanged",
                readonly,
                json!({}),
                &full,
                true,
                "tool_not_in_toolset",
            ),
            (
                "manage_accounts",
                readonly,
                json!({ "action": "close" }),
                &full,
                true,
                "action_not_in_toolset",
            ),
            (
                "manage_accounts",
                readonly,
                json!({ "action": "delete_unknown" }),
                &safe,
                true,
                "scope_denied_delete",
            ),
            (
                "manage_accounts",
                readonly,
                json!({ "action": "unknown" }),
                &safe,
                true,
                "invalid_action",
            ),
            (
                "manage_book",
                readonly,
                json!({ "action": "verify_backup" }),
                &safe,
                false,
                "scope_denied_admin",
            ),
            (
                "manage_book",
                readonly,
                json!({ "action": "verify_backup" }),
                &full,
                false,
                "local_stdio_only",
            ),
            (
                "export_data",
                ToolsetProfile::Core,
                json!({ "action": "export_csv", "include_secrets": true }),
                &safe,
                true,
                "scope_denied_secrets",
            ),
        ] {
            let def = find_tool(tool).unwrap();
            assert_eq!(
                check_tool_call_policy(def, profile, &args, perms, local)
                    .unwrap_err()
                    .code,
                code
            );
        }
        let switch = find_tool("enable_toolset").unwrap();
        assert!(check_tool_call_policy(switch, readonly, &json!({}), &safe, true).is_ok());
    }
}
