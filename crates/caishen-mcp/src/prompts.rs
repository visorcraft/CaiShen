use caishen_core::{Date, REGISTER_NAMES};
use serde_json::{json, Value};

use crate::backend::{McpBackend, McpBackendError};
use crate::resources::{fetch_today, parse_date_value};

/// Static definition of a prompt argument.
#[derive(Debug, Clone, Copy)]
pub struct McpPromptArgDef {
    pub name: &'static str,
    pub description: &'static str,
    pub required: bool,
}

/// Static definition of an MCP prompt exposed by CaiShen.
#[derive(Debug, Clone, Copy)]
pub struct McpPromptDef {
    pub name: &'static str,
    pub description: &'static str,
    pub arguments: &'static [McpPromptArgDef],
}

const ACCOUNT_BALANCE_ARGS: &[McpPromptArgDef] = &[McpPromptArgDef {
    name: "account_name",
    description: "Optional account name, institution substring, or kind (for example 'checking' or 'savings').",
    required: false,
}];

const PERSON_FILTER_ARGS: &[McpPromptArgDef] = &[McpPromptArgDef {
    name: "person_name",
    description: "Optional household member preferred name to filter results.",
    required: false,
}];

const BUDGET_ARGS: &[McpPromptArgDef] = &[
    McpPromptArgDef {
        name: "year",
        description: "Optional four-digit year (defaults to book civil today).",
        required: false,
    },
    McpPromptArgDef {
        name: "month",
        description: "Optional month number 1..12 (defaults to book civil today).",
        required: false,
    },
];

const TAX_YEAR_ARGS: &[McpPromptArgDef] = &[
    McpPromptArgDef {
        name: "tax_year",
        description: "Optional four-digit tax year (defaults to current civil year).",
        required: false,
    },
    McpPromptArgDef {
        name: "person_name",
        description: "Optional household member preferred name.",
        required: false,
    },
];

const ONBOARD_ARGS: &[McpPromptArgDef] = &[McpPromptArgDef {
    name: "currency",
    description: "Primary household reporting currency code (for example USD, EUR, THB).",
    required: false,
}];

const IMPORT_ARGS: &[McpPromptArgDef] = &[McpPromptArgDef {
    name: "register",
    description: "Optional primary focus register (for example account, policy, budget_line).",
    required: false,
}];

const PROMPTS: &[McpPromptDef] = &[
    McpPromptDef {
        name: "account_balance_lookup",
        description: "Look up one or more account balances with staleness, currency formatting, and owner attribution.",
        arguments: ACCOUNT_BALANCE_ARGS,
    },
    McpPromptDef {
        name: "household_net_worth",
        description: "Summarize live household net worth across liquid, retirement, property, debt, and other buckets plus recent snapshot trends.",
        arguments: PERSON_FILTER_ARGS,
    },
    McpPromptDef {
        name: "needs_review_walkthrough",
        description: "Walk through every stale or unknown account in the Needs Review queue and guide balance updates or unchanged confirmations.",
        arguments: &[],
    },
    McpPromptDef {
        name: "monthly_budget_checkup",
        description: "Review monthly budget lines, prepaid skips, multi-job employments, income sources, housing facts, and net monthly cash flow.",
        arguments: BUDGET_ARGS,
    },
    McpPromptDef {
        name: "upcoming_agenda_review",
        description: "Review upcoming renewals, expiring documents, warranties, annual fees, sign-up bonus deadlines, tax installments, and contribution room milestones.",
        arguments: PERSON_FILTER_ARGS,
    },
    McpPromptDef {
        name: "onboard_household_guide",
        description: "Guide a first-time household setup and atomically create people, accounts, properties, vehicles, loyalty programs, and an initial snapshot.",
        arguments: ONBOARD_ARGS,
    },
    McpPromptDef {
        name: "tax_quarter_prep",
        description: "Prepare for an estimated quarterly tax payment by reviewing installments, unlinked payment credits, and pinned tax links.",
        arguments: TAX_YEAR_ARGS,
    },
    McpPromptDef {
        name: "year_end_contribution_check",
        description: "Audit remaining retirement and education contribution room (401k, IRA, HSA, 529) across household members before year end.",
        arguments: TAX_YEAR_ARGS,
    },
    McpPromptDef {
        name: "insurance_renewal_audit",
        description: "Review all insurance policies, upcoming renewals, coverage limits, linked properties/vehicles, beneficiaries, and cash values.",
        arguments: PERSON_FILTER_ARGS,
    },
    McpPromptDef {
        name: "import_spreadsheet_walkthrough",
        description: "Walk through previewing, resolving unclassified kinds/currencies/login conflicts, and committing an .xlsx or .ods spreadsheet import.",
        arguments: IMPORT_ARGS,
    },
    McpPromptDef {
        name: "credit_card_optimization",
        description: "Audit credit card utilization, annual fees, reward rules, card notes, and active sign-up bonus progress and deadlines.",
        arguments: PERSON_FILTER_ARGS,
    },
    McpPromptDef {
        name: "debt_payoff_review",
        description: "Review all loans and credit card balances, interest rates, due days, autopay configuration, and monthly payoff priorities.",
        arguments: PERSON_FILTER_ARGS,
    },
];

pub fn all_prompts() -> &'static [McpPromptDef] {
    PROMPTS
}

pub fn list_prompts_json() -> Value {
    let items: Vec<Value> = PROMPTS
        .iter()
        .map(|p| {
            let args: Vec<Value> = p
                .arguments
                .iter()
                .map(|a| {
                    json!({
                        "name": a.name,
                        "description": a.description,
                        "required": a.required,
                    })
                })
                .collect();
            json!({
                "name": p.name,
                "description": p.description,
                "arguments": args,
            })
        })
        .collect();
    json!({ "prompts": items })
}

fn opt_arg<'a>(args: Option<&'a Value>, key: &str) -> Option<&'a str> {
    args.and_then(|v| v.get(key))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

pub fn get_prompt(name: &str, args: Option<&Value>) -> Result<Value, McpBackendError> {
    let (description, prompt_text) = match name {
        "account_balance_lookup" => {
            let target = opt_arg(args, "account_name");
            let text = match target {
                Some(q) => format!(
                    "Use `get_account_balance` with `name: \"{q}\"` (and fall back to `manage_accounts(action: \"list\")` if no substring match is returned). Report formatted balance, currency, last checked date, staleness, and owners without revealing any secret fields."
                ),
                None => "Use `get_account_balance` or `manage_accounts(action: \"list\")` to display current account balances grouped by kind, noting currency, last checked date, and staleness.".to_string(),
            };
            ("Look up account balance(s) from the CaiShen ledger.", text)
        }
        "household_net_worth" => {
            let person = opt_arg(args, "person_name");
            let text = match person {
                Some(p) => format!(
                    "Call `manage_people(action: \"list\")` to find the person ID matching \"{p}\", then call `get_net_worth` with that `person_id`. Summarize each bucket (cash, investments, retirement, property, vehicles, other assets, debts), excluded accounts, and trend versus recent snapshots."
                ),
                None => "Call `get_net_worth` (or `household_briefing`) and summarize live household net worth across all buckets, total assets, total liabilities, excluded accounts, and trend across recent snapshots.".to_string(),
            };
            ("Summarize live household net worth and snapshot trends.", text)
        }
        "needs_review_walkthrough" => (
            "Guide a step-by-step Needs Review balance check-in.",
            "Call `needs_review` to fetch every stale or unknown account. Group them by staleness and account kind, show last recorded balance and last checked date, and guide updating balances with `batch_update_balances` (or `set_account_balance` / `confirm_account_unchanged`).".to_string(),
        ),
        "monthly_budget_checkup" => {
            let year = opt_arg(args, "year");
            let month = opt_arg(args, "month");
            let period = match (year, month) {
                (Some(y), Some(m)) => format!("for {y}-{m}"),
                (Some(y), None) => format!("for year {y}"),
                _ => "for the current civil month".to_string(),
            };
            (
                "Review monthly budget income, bills, and cash flow.",
                format!(
                    "Call `manage_budget(action: \"view\")` {period} and `monthly_reconciliation_report`. Break down monthly income (all jobs/employments and non-paycheck income lines), recurring bills (noting prepaid skips and linked source drifts), housing facts, and net monthly surplus or deficit."
                ),
            )
        }
        "upcoming_agenda_review" => {
            let person = opt_arg(args, "person_name");
            let text = match person {
                Some(p) => format!(
                    "Call `manage_people(action: \"list\")` to find \"{p}\", then call `manage_agenda(action: \"get\", person_id: ...)` and `manage_signup_bonuses(action: \"list\", status: \"active\")`. Present overdue items first, then chronological upcoming deadlines."
                ),
                None => "Call `manage_agenda(action: \"get\")` and `manage_signup_bonuses(action: \"list\", status: \"active\")`. Present overdue items first, then upcoming deadlines (document expirations, policy renewals, warranties, card annual fees, sign-up bonuses, tax installments, contribution milestones).".to_string(),
            };
            ("Review upcoming financial deadlines and agenda reminders.", text)
        }
        "onboard_household_guide" => {
            let currency = opt_arg(args, "currency").unwrap_or("USD");
            (
                "Guide atomic household onboarding into CaiShen.",
                format!(
                    "Ask the user for household members (adults, children, entities), primary reporting currency (suggested: {currency}), key accounts with starting balances, properties, vehicles, and loyalty programs. Once confirmed, submit everything in one atomic `onboard_household` call and finish with `household_briefing`."
                ),
            )
        }
        "tax_quarter_prep" => {
            let year = opt_arg(args, "tax_year");
            let person = opt_arg(args, "person_name");
            let scope = match (year, person) {
                (Some(y), Some(p)) => format!("for tax year {y} and person \"{p}\""),
                (Some(y), None) => format!("for tax year {y}"),
                (None, Some(p)) => format!("for the current tax year and person \"{p}\""),
                (None, None) => "for the current tax year".to_string(),
            };
            (
                "Prepare quarterly estimated tax payments.",
                format!(
                    "Call `manage_tax(action: \"list_years\")` and `manage_tax(action: \"list_links\")` {scope}. Inspect the matching tax year with `manage_tax(action: \"get_year\")`, highlight upcoming/unsettled quarterly installments, net payment credits, processor fees, and remind the user of remaining due amounts."
                ),
            )
        }
        "year_end_contribution_check" => {
            let year = opt_arg(args, "tax_year");
            let person = opt_arg(args, "person_name");
            let focus = match (year, person) {
                (Some(y), Some(p)) => format!("for tax year {y} focusing on \"{p}\""),
                (Some(y), None) => format!("for tax year {y}"),
                (None, Some(p)) => format!("for the current tax year focusing on \"{p}\""),
                (None, None) => "for the current tax year".to_string(),
            };
            (
                "Audit retirement and education contribution room.",
                format!(
                    "Call `manage_contributions(action: \"overview\")` and `manage_retirement_benefits(action: \"list_accounts\")` {focus}. Show each person's configured limits (including custom 401k limits), employee used amounts, employer matches, and exact remaining room."
                ),
            )
        }
        "insurance_renewal_audit" => {
            let person = opt_arg(args, "person_name");
            let extra = person
                .map(|p| format!(" Filter by \"{p}\" via `manage_people(action: \"list\")` first."))
                .unwrap_or_default();
            (
                "Audit insurance policies, renewals, coverages, and beneficiaries.",
                format!(
                    "Call `manage_policies(action: \"list\")` and `manage_agenda(action: \"get\")`.{extra} Summarize each policy's carrier, renewal date, premium/cadence, autopay status, linked properties/vehicles, coverages, beneficiaries, and latest cash value without revealing policy numbers."
                ),
            )
        }
        "import_spreadsheet_walkthrough" => {
            let reg = opt_arg(args, "register");
            let note = reg
                .map(|r| format!(" Pay special attention to rows targeting register `{r}`."))
                .unwrap_or_default();
            (
                "Walk through stateful spreadsheet import into CaiShen.",
                format!(
                    "Use `manage_import(action: \"preview\")` to parse the `.xlsx` or `.ods` workbook into a server-side `plan_id`. Review every `NeedsKind`, `NeedsCurrencyScale`, `Conflict`, and `Invalid` row with the user, apply explicit choices via `manage_import(action: \"resolve\", plan_id: ...)`, and commit only after confirmation via `manage_import(action: \"commit\", plan_id: ...)`.{note}"
                ),
            )
        }
        "credit_card_optimization" => {
            let person = opt_arg(args, "person_name");
            let extra = person
                .map(|p| format!(" Focus on \"{p}\" after looking up their person_id with `manage_people(action: \"list\")`."))
                .unwrap_or_default();
            (
                "Optimize credit cards, utilization, fees, rewards, and sign-up bonuses.",
                format!(
                    "Call `manage_cards_cash(action: \"list_cards\")` and `manage_signup_bonuses(action: \"list\")`.{extra} Summarize card balances, utilization ratios, annual fees and due dates, reward earning categories, account notes, and active sign-up bonus requirements and days remaining."
                ),
            )
        }
        "debt_payoff_review" => {
            let person = opt_arg(args, "person_name");
            let extra = person
                .map(|p| format!(" Focus on \"{p}\" via `manage_people(action: \"list\")`."))
                .unwrap_or_default();
            (
                "Review loans, credit card balances, and debt payoff priorities.",
                format!(
                    "Call `manage_loans_properties(action: \"list_loans\")`, `manage_cards_cash(action: \"list_cards\")`, and `manage_budget(action: \"view\")`.{extra} Rank liabilities by APR and balance, check autopay and due dates, compare against monthly surplus, and recommend a concrete payoff sequence."
                ),
            )
        }
        _ => {
            return Err(McpBackendError::not_found(
                "prompt_not_found",
                format!("unknown prompt: {name}"),
            ));
        }
    };

    Ok(json!({
        "description": description,
        "messages": [
            {
                "role": "user",
                "content": {
                    "type": "text",
                    "text": prompt_text,
                }
            }
        ]
    }))
}

fn snapshot_dates<B: McpBackend>(backend: &B) -> Vec<Date> {
    let Ok(res) = backend.call_rpc("list_snapshots", Value::Null) else {
        return Vec::new();
    };
    res.value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|row| row.get("as_of").and_then(parse_date_value))
        .collect()
}

/// Implements MCP `completion/complete` for prompt arguments and resource template variables.
pub fn complete_argument<B: McpBackend>(
    backend: &B,
    arg_name: &str,
    prefix: &str,
) -> Result<Value, McpBackendError> {
    let needle = prefix.trim().to_ascii_lowercase();
    let mut candidates: Vec<String> = match arg_name {
        "account_name" => {
            let raw = backend.call_rpc("list_accounts", json!({ "include_closed": false }))?.value;
            raw.get("rows")
                .and_then(Value::as_array)
                .map(|rows| {
                    rows.iter()
                        .filter_map(|r| r.get("name").and_then(Value::as_str).map(str::to_string))
                        .collect()
                })
                .unwrap_or_default()
        }
        "account_id" => {
            let raw = backend.call_rpc("list_accounts", json!({ "include_closed": true }))?.value;
            raw.get("rows")
                .and_then(Value::as_array)
                .map(|rows| {
                    rows.iter()
                        .filter_map(|r| r.get("id").and_then(Value::as_i64).map(|id| id.to_string()))
                        .collect()
                })
                .unwrap_or_default()
        }
        "person_name" => {
            let raw = backend.call_rpc("list_people", Value::Null)?.value;
            raw.as_array()
                .map(|rows| {
                    rows.iter()
                        .filter_map(|r| {
                            r.get("preferred_name")
                                .and_then(Value::as_str)
                                .map(str::to_string)
                        })
                        .collect()
                })
                .unwrap_or_default()
        }
        "person_id" => {
            let raw = backend.call_rpc("list_people", Value::Null)?.value;
            raw.as_array()
                .map(|rows| {
                    rows.iter()
                        .filter_map(|r| r.get("id").and_then(Value::as_i64).map(|id| id.to_string()))
                        .collect()
                })
                .unwrap_or_default()
        }
        "register" => REGISTER_NAMES.iter().map(|s| (*s).to_string()).collect(),
        "month" => (1..=12).map(|month| month.to_string()).collect(),
        "tax_year" | "year" => {
            let mut years = Vec::new();
            if let Ok(res) = backend.call_rpc("list_tax_years", Value::Null) {
                if let Some(rows) = res.value.as_array() {
                    years.extend(
                        rows.iter()
                            .filter_map(|row| row.get("year").and_then(Value::as_i64))
                            .map(|year| year.to_string()),
                    );
                }
            }
            if let Ok(today) = fetch_today(backend) {
                let year = i64::from(today.year());
                years.extend([year - 1, year, year + 1].map(|year| year.to_string()));
            }
            if arg_name == "year" {
                years.extend(
                    snapshot_dates(backend)
                        .into_iter()
                        .map(|date| date.year().to_string()),
                );
            }
            years
        }
        "as_of" => {
            let mut dates = snapshot_dates(backend);
            dates.extend(fetch_today(backend).ok());
            dates.into_iter().map(|date| date.to_string()).collect()
        }
        "currency" => {
            let raw = backend.call_rpc("list_currencies", Value::Null)?.value;
            raw.as_array()
                .map(|rows| {
                    rows.iter()
                        .filter_map(|r| r.get("code").and_then(Value::as_str).map(str::to_string))
                        .collect()
                })
                .unwrap_or_default()
        }
        "property_id" => {
            let raw = backend
                .call_rpc(
                    "list_properties",
                    json!({ "include_closed": true, "include_entities": true }),
                )?
                .value;
            raw.as_array()
                .and_then(|a| a.first())
                .and_then(Value::as_array)
                .or_else(|| raw.as_array())
                .map(|rows| rows.iter().filter_map(|r| r.get("id").and_then(Value::as_i64).map(|id| id.to_string())).collect())
                .unwrap_or_default()
        }
        "policy_id" => {
            let raw = backend.call_rpc("list_policies", json!({ "include_entities": true }))?.value;
            raw.as_array()
                .map(|rows| rows.iter().filter_map(|r| r.get("id").and_then(Value::as_i64).map(|id| id.to_string())).collect())
                .unwrap_or_default()
        }
        "vehicle_id" => {
            let raw = backend.call_rpc("list_vehicles", json!({ "include_entities": true }))?.value;
            raw.as_array()
                .map(|rows| rows.iter().filter_map(|r| r.get("id").and_then(Value::as_i64).map(|id| id.to_string())).collect())
                .unwrap_or_default()
        }
        "program_id" => {
            let raw = backend.call_rpc("list_loyalty_programs", Value::Null)?.value;
            raw.as_array()
                .map(|rows| rows.iter().filter_map(|r| r.get("id").and_then(Value::as_i64).map(|id| id.to_string())).collect())
                .unwrap_or_default()
        }
        "tax_year_id" => {
            let raw = backend.call_rpc("list_tax_years", Value::Null)?.value;
            raw.as_array()
                .map(|rows| rows.iter().filter_map(|r| r.get("id").and_then(Value::as_i64).map(|id| id.to_string())).collect())
                .unwrap_or_default()
        }
        "attachment_id" => {
            let raw = backend.call_rpc("list_attachments_meta", Value::Null)?.value;
            raw.as_array()
                .map(|rows| rows.iter().filter_map(|r| r.get("id").and_then(Value::as_i64).map(|id| id.to_string())).collect())
                .unwrap_or_default()
        }
        _ => Vec::new(),
    };

    candidates.retain(|c| needle.is_empty() || c.to_ascii_lowercase().contains(&needle));
    if arg_name != "month" {
        candidates.sort();
    }
    candidates.dedup();
    let total = candidates.len();
    let has_more = total > 100;
    candidates.truncate(100);

    Ok(json!({
        "completion": {
            "values": candidates,
            "total": total,
            "hasMore": has_more,
        }
    }))
}
