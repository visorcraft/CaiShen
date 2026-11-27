use serde_json::{json, Value};

use crate::backend::McpBackendError;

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
        description: "Review monthly budget lines, prepaid skips, income sources, housing facts, and net monthly cash flow.",
        arguments: BUDGET_ARGS,
    },
    McpPromptDef {
        name: "upcoming_agenda_review",
        description: "Review upcoming renewals, expiring documents, warranties, annual fees, tax installments, and contribution room milestones.",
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
                    "Use the CaiShen `get_account_balance` tool with `name: \"{q}\"` (and fall back to `list_accounts` if no substring match is returned). Report the formatted balance, currency, last checked date, staleness status, and owners clearly without exposing any secret fields."
                ),
                None => "Use the CaiShen `get_account_balance` or `list_accounts` tool to display current account balances grouped by kind, noting each account's currency, last checked date, and staleness status.".to_string(),
            };
            (
                "Look up account balance(s) from the CaiShen ledger.",
                text,
            )
        }
        "household_net_worth" => {
            let person = opt_arg(args, "person_name");
            let text = match person {
                Some(p) => format!(
                    "First call `list_people` to find the person ID matching \"{p}\", then call `get_net_worth` with that `person_id`. Summarize each bucket (cash, investments, retirement, property, vehicles, other assets, debts), note any excluded unknown-balance or missing-quote accounts, and highlight changes versus the most recent snapshot."
                ),
                None => "Call `get_net_worth` and summarize live household net worth across all buckets, total assets, total liabilities, any excluded accounts (unknown balance or missing quote), and the trend across recent snapshots.".to_string(),
            };
            ("Summarize live household net worth and snapshot trends.", text)
        }
        "needs_review_walkthrough" => (
            "Guide a step-by-step Needs Review balance check-in.",
            "Call `needs_review_view` to fetch every account with a stale or unknown balance. Group them cleanly by staleness and account kind, show the last recorded balance and last checked date, and help me either update each balance with `set_account_balance` or confirm it unchanged with `confirm_account_unchanged`.".to_string(),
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
                    "Call `get_budget` {period} (passing explicit `year`/`month` if specified). Break down monthly income (employments and non-paycheck income lines), recurring bills (noting any prepaid lines skipped this month and any lines whose linked source differs), housing facts, contribution facts, and net monthly surplus or deficit."
                ),
            )
        }
        "upcoming_agenda_review" => {
            let person = opt_arg(args, "person_name");
            let text = match person {
                Some(p) => format!(
                    "Call `list_people` to find \"{p}\", then call `get_agenda` with that `person_id`. Highlight overdue items first, followed by upcoming document expirations, policy renewals, warranty limits, card annual fees, signup bonus deadlines, tax installments, and contribution room milestones."
                ),
                None => "Call `get_agenda` and present overdue items first, then upcoming deadlines sorted chronologically (document expirations, policy renewals, warranty date/mileage limits, annual fees, promo rates, signup bonuses, tax installments, and contribution room milestones).".to_string(),
            };
            ("Review upcoming financial deadlines and agenda reminders.", text)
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
