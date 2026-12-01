/// Current schema migration version implemented by `caishen-core`.
pub const SCHEMA_VERSION: i64 = 20;

/// Table name used by the Task 2 encryption proof and migration v1.
pub const PROOF_TABLE: &str = "proof_note";

/// Full set of account kinds from `SPEC.md` section 8.
pub const ACCOUNT_KINDS: &[&str] = &[
    "checking",
    "savings",
    "cash",
    "gift_card",
    "credit_card",
    "debit_card",
    "brokerage",
    "crypto_exchange",
    "crypto_wallet",
    "receivable",
    "expected_inflow",
    "other_asset",
    "retirement",
    "education",
    "loan",
];

/// Account net-worth bucket names from `SPEC.md` sections 8 and 10.
pub const BUCKET_NAMES: &[&str] = &[
    "cash",
    "invested",
    "retirement",
    "real_estate",
    "other_asset",
    "liability",
];

/// Snapshot bucket names including `unallocated` for imported historical snapshots.
pub const SNAPSHOT_BUCKET_NAMES: &[&str] = &[
    "cash",
    "invested",
    "retirement",
    "real_estate",
    "other_asset",
    "liability",
    "unallocated",
];

/// Person kinds from `SPEC.md` section 4.
pub const PERSON_KINDS: &[&str] = &["adult", "minor", "entity"];

/// Tax identifier kinds from `SPEC.md` section 4.
pub const TAX_ID_KINDS: &[&str] = &["ssn", "itin"];

/// Credit-card autopay kinds from `SPEC.md` section 8.
pub const AUTOPAY_KINDS: &[&str] = &["minimum", "statement", "fixed", "none"];

/// Balance observation sources from `SPEC.md` section 8.
pub const OBSERVATION_SOURCES: &[&str] = &["manual"];

/// Snapshot origins from `SPEC.md` section 10.
pub const SNAPSHOT_ORIGINS: &[&str] = &["computed", "imported"];

/// Snapshot gap reasons from `SPEC.md` section 10.
pub const SNAPSHOT_GAP_REASONS: &[&str] = &["unknown_balance", "missing_quote"];

/// Investment account kinds from `SPEC.md` section 8.
pub const INVESTMENT_KINDS: &[&str] = &[
    "brokerage",
    "crypto_exchange",
    "crypto_wallet",
    "receivable",
    "expected_inflow",
    "other_asset",
];

/// Expected-inflow status values from `SPEC.md` section 8.
pub const EXPECTED_INFLOW_STATUSES: &[&str] = &["open", "received"];

/// Retirement and education account kinds from `SPEC.md` section 8.
pub const RETIREMENT_EDUCATION_KINDS: &[&str] = &["retirement", "education"];

/// Seeded retirement subtypes (`SPEC.md` section 8), user-extensible via `account_subtype`.
pub const SEEDED_RETIREMENT_SUBTYPES: &[(&str, &str)] = &[
    ("traditional_ira", "Traditional IRA"),
    ("roth_ira", "Roth IRA"),
    ("401k", "401(k)"),
    ("403b", "403(b)"),
    ("pension", "Pension"),
    ("rollover", "Rollover IRA"),
    ("hsa", "HSA"),
    ("other", "Other Retirement"),
];

/// Seeded education subtypes (`SPEC.md` section 8), user-extensible via `account_subtype`.
pub const SEEDED_EDUCATION_SUBTYPES: &[(&str, &str)] = &[
    ("529", "529 Plan"),
    ("prepaid_tuition", "Prepaid Tuition"),
    ("other", "Other Education"),
];

/// Loan subtypes (`SPEC.md` section 8).
pub const LOAN_SUBTYPES: &[&str] = &["mortgage", "auto", "student", "personal", "other"];

/// Property kinds (`SPEC.md` section 9).
pub const PROPERTY_KINDS: &[&str] = &["primary_residence", "rental", "land", "other"];

/// Recurring cadence names (`SPEC.md` sections 8, 9, 13).
pub const CADENCE_NAMES: &[&str] = &[
    "weekly",
    "biweekly",
    "semimonthly",
    "monthly",
    "quarterly",
    "annual",
];

/// Seeded insurance policy types (`SPEC.md` section 11); user-extensible free text in storage.
pub const SEEDED_POLICY_TYPES: &[&str] = &["home", "auto", "umbrella", "life", "renters", "other"];

/// Credit-card signup bonus status values (`SPEC.md` section 8).
pub const SIGNUP_BONUS_STATUSES: &[&str] = &[
    "unknown",
    "in_progress",
    "met",
    "posted",
    "expired",
    "not_applicable",
];

/// Card account kinds (`SPEC.md` section 8).
pub const CARD_KINDS: &[&str] = &["credit_card", "debit_card"];

/// Cash account kinds (`SPEC.md` section 8).
pub const CASH_KINDS: &[&str] = &["checking", "savings", "cash", "gift_card"];

/// Budget line amount kinds (`SPEC.md` section 13).
pub const BUDGET_AMOUNT_KINDS: &[&str] = &["fixed", "average", "estimate"];

/// Budget, employment, and income cadences (`SPEC.md` section 13).
pub const BUDGET_CADENCE_NAMES: &[&str] = &[
    "weekly",
    "biweekly",
    "semimonthly",
    "monthly",
    "quarterly",
    "yearly",
    "annual",
    "times_per_year",
];

/// Budget line due rule kinds (`SPEC.md` section 13).
pub const BUDGET_DUE_RULE_KINDS: &[&str] = &["day_of_month", "date", "prepaid_through"];

/// Budget line spending-exclusion tags (`SPEC.md` section 13).
pub const BUDGET_LINE_TAGS: &[&str] = &["debt_paydown", "transfer"];

/// Seeded budget line category suggestions (`SPEC.md` section 13); user-extensible free text.
pub const BUDGET_LINE_CATEGORIES: &[&str] = &[
    "housing",
    "utility",
    "insurance",
    "tax",
    "food",
    "transport",
    "telecom",
    "debt",
    "other",
];

/// Budget line linked-source kinds (`SPEC.md` section 13).
pub const BUDGET_LINK_KINDS: &[&str] = &[
    "loan",
    "policy",
    "property_hoa",
    "property_tax",
    "service",
    "tax_year",
    "card_payoff",
    "retirement_education",
];

/// Employment pay basis kinds (`SPEC.md` section 13).
pub const PAY_BASIS_KINDS: &[&str] = &["gross", "net"];

/// Payroll deposit split kinds (`SPEC.md` section 13).
pub const PAYROLL_SPLIT_KINDS: &[&str] = &["percent", "fixed", "remainder"];

/// Contribution ledger entry sources (`SPEC.md` section 14).
pub const CONTRIBUTION_SOURCES: &[&str] = &["employee", "employer", "rollover"];

/// Loyalty program kinds (`SPEC.md` section 16).
pub const LOYALTY_PROGRAM_KINDS: &[&str] = &["card_program", "airline", "hotel", "other"];

/// Loyalty activity kinds (`SPEC.md` section 16).
pub const LOYALTY_ACTIVITY_KINDS: &[&str] = &[
    "earn",
    "redeem",
    "transfer_in",
    "transfer_out",
    "expire",
    "adjust",
];

/// Seeded identity document types (`SPEC.md` section 17); user-extensible free text in storage.
pub const SEEDED_DOCUMENT_TYPES: &[&str] = &[
    "driver_license",
    "passport",
    "passport_card",
    "global_entry",
    "other",
];

/// Seeded credit score bureau/model suggestions (`SPEC.md` section 17); user-extensible free text.
pub const SEEDED_CREDIT_BUREAUS: &[&str] = &["Experian", "Equifax", "TransUnion", "FICO"];

/// Custom column value types (`SPEC.md` section 6).
pub const CUSTOM_COLUMN_TYPES: &[&str] = &["text", "money", "date", "url", "boolean"];

/// Allowed audit log action names (`v17` encrypted audit trail).
pub const AUDIT_ACTIONS: &[&str] = &[
    "create",
    "update",
    "delete",
    "reveal_secret",
    "import",
    "backup",
    "compact",
    "settings",
    "batch",
    "undo",
];

/// Unified multi-requirement sign-up bonus status values (`v18`).
pub const SIGNUP_BONUS_OFFER_STATUSES: &[&str] = &[
    "active",
    "met",
    "posted",
    "expired",
    "cancelled",
];

/// Unified sign-up bonus reward kinds (`v18`).
pub const SIGNUP_BONUS_REWARD_KINDS: &[&str] = &["cash", "points", "other"];

/// Unified sign-up bonus requirement kinds (`v18`).
pub const SIGNUP_BONUS_REQUIREMENT_KINDS: &[&str] = &[
    "spend",
    "debit_transactions",
    "direct_deposit",
    "deposit_amount",
    "hold_balance",
    "bill_pay",
    "trades",
    "custom",
];

/// Education course completion status values (`v18`).
pub const EDUCATION_COURSE_STATUSES: &[&str] = &["planned", "in_progress", "completed", "dropped"];

/// Education funding entry kinds (`v18`).
pub const EDUCATION_FUNDING_KINDS: &[&str] = &[
    "scholarship",
    "grant",
    "withdrawal_529",
    "out_of_pocket",
    "tuition",
];

/// Product registers exposed by migrations (excludes `__kit_*`, `proof_note`, `idempotency_key`,
/// and internal settings/join tables).
pub const REGISTER_NAMES: &[&str] = &[
    "account",
    "balance_observation",
    "benefits_record",
    "budget_line",
    "contribution_entry",
    "contribution_limit",
    "credit_score",
    "education_course",
    "education_funding",
    "education_profile",
    "employment",
    "identity_document",
    "income_line",
    "institution",
    "login",
    "loyalty_activity",
    "loyalty_program",
    "person",
    "pinned_link",
    "policy",
    "property",
    "quote",
    "service",
    "signup_bonus",
    "snapshot",
    "tax_installment",
    "tax_payment",
    "tax_year",
    "vehicle",
];

/// Non-secret filterable and sortable column names for a register/table.
///
/// Explicitly omits every `encrypted` column and `secret_note` per `SPEC.md` sections 5, 6, 17.
pub fn filterable_columns(table: &str) -> &'static [&'static str] {
    match table {
        "person" => &[
            "id",
            "legal_name",
            "preferred_name",
            "kind",
            "color",
            "relationship",
            "phone",
            "email",
            "address",
            "tax_id_kind",
            "archived",
        ],
        "institution" => &["id", "name"],
        "login" => &["id", "institution_id", "person_id", "username", "url", "last4"],
        "login_secret" => &["id", "login_id", "label"],
        "account" => &[
            "id",
            "name",
            "kind",
            "subtype",
            "institution_id",
            "login_id",
            "currency",
            "opened_on",
            "closed_on",
            "last_checked",
            "counts_toward_net_worth",
            "bucket",
            "business",
            "notes",
            "version",
            "last4",
            "due_day",
            "statement_close_day",
            "credit_limit",
            "pending_amount",
            "annual_fee",
            "autopay_kind",
            "pay_from_account_id",
        ],
        "balance_observation" => &[
            "id",
            "account_id",
            "amount",
            "as_of",
            "recorded_at",
            "source",
            "correction_of",
        ],
        "quote" => &[
            "id",
            "base_code",
            "quote_currency",
            "numerator",
            "denominator",
            "as_of",
        ],
        "snapshot" => &[
            "id",
            "as_of",
            "origin",
            "revised",
            "include_entities",
            "unallocated",
        ],
        "expected_inflow_detail" => &[
            "account_id",
            "reason",
            "tax_year",
            "status",
            "received_on",
        ],
        "receivable_detail" => &["account_id", "counterparty_name"],
        "account_subtype" => &["id", "account_kind", "code", "label", "seeded"],
        "retirement_education_detail" => &[
            "account_id",
            "custodian_person_id",
            "accepts_employer_contributions",
        ],
        "account_beneficiary" => &["id", "account_id", "person_id", "percent_bps"],
        "benefits_record" => &["id", "person_id", "program_name", "login_id", "notes", "version"],
        "loan_detail" => &[
            "account_id",
            "interest_rate_bps",
            "payment_amount",
            "payment_cadence",
            "next_due_on",
            "original_amount",
            "payoff_payment_amount",
            "payoff_cadence",
            "payoff_target_date",
            "linked_property_id",
            "linked_vehicle_id",
        ],
        "property" => &[
            "id",
            "nickname",
            "kind",
            "street",
            "locality",
            "region",
            "postal_code",
            "country",
            "acquired_on",
            "closed_on",
            "value_basis",
            "hoa_amount",
            "hoa_cadence",
            "property_tax_amount",
            "property_tax_cadence",
            "linked_loan_id",
            "linked_policy_id",
            "bucket",
            "counts_toward_net_worth",
            "business",
            "notes",
            "version",
        ],
        "property_owner" => &["id", "property_id", "person_id", "position", "share_weight"],
        "property_value_observation" => &[
            "id",
            "property_id",
            "amount",
            "as_of",
            "recorded_at",
            "source",
        ],
        "policy" => &[
            "id",
            "policy_type",
            "carrier_name",
            "institution_id",
            "last4",
            "term_start",
            "term_end",
            "renewal_date",
            "premium_amount",
            "premium_cadence",
            "next_premium_on",
            "autopay",
            "pay_from_account_id",
            "agent_name",
            "agent_email",
            "agent_phone",
            "agent_company",
            "login_id",
            "linked_property_id",
            "death_benefit",
            "cash_value_bucket",
            "cash_value_counts_toward_net_worth",
            "no_autopay_warning",
            "business",
            "notes",
            "version",
        ],
        "policy_owner" => &["id", "policy_id", "person_id", "position", "share_weight"],
        "policy_coverage" => &[
            "id",
            "policy_id",
            "name",
            "limit_amount",
            "deductible_amount",
            "premium_allocation",
            "vehicle_id",
        ],
        "policy_beneficiary" => &["id", "policy_id", "person_id", "percent_bps"],
        "policy_cash_value_observation" => &[
            "id",
            "policy_id",
            "amount",
            "as_of",
            "recorded_at",
            "source",
        ],
        "vehicle" => &[
            "id",
            "nickname",
            "year",
            "make",
            "model",
            "vin_last",
            "plate",
            "plate_region",
            "owner_person_id",
            "bucket",
            "counts_toward_net_worth",
            "business",
            "notes",
            "version",
        ],
        "vehicle_odometer" => &["id", "vehicle_id", "miles", "as_of", "recorded_at"],
        "vehicle_value_observation" => &[
            "id",
            "vehicle_id",
            "amount",
            "as_of",
            "recorded_at",
            "source",
        ],
        "vehicle_warranty" => &["id", "vehicle_id", "name", "end_date", "mileage_cap", "notes"],
        "policy_vehicle_link" => &["id", "policy_id", "vehicle_id"],
        "card_extras" => &[
            "account_id",
            "network",
            "product",
            "annual_fee_due_on",
            "promo_apr_ends_on",
            "payoff_payment_amount",
            "payoff_cadence",
            "payoff_target_date",
            "signup_bonus_status",
            "signup_bonus_spend_required",
            "signup_bonus_spend_so_far",
            "signup_bonus_deadline",
            "signup_bonus_reward_text",
            "autopay_day",
            "debit_draws_from_account_id",
        ],
        "card_prior_product" => &["id", "account_id", "changed_on", "prior_name"],
        "card_authorized_user" => &["id", "account_id", "person_id"],
        "card_reward_rule" => &["id", "account_id", "category", "rate_bps", "cap_amount", "ends_on"],
        "cash_account_extras" => &[
            "account_id",
            "apy_bps",
            "routing_number",
            "min_balance_waive_fee",
            "monthly_fee",
            "fee_waived_when",
            "direct_deposit_req",
            "overdraft_limit",
            "promo_text",
            "promo_ends_on",
            "atm_rebate",
        ],
        "service" => &[
            "id",
            "name",
            "provider_name",
            "institution_id",
            "last4",
            "login_id",
            "service_address",
            "property_id",
            "started_on",
            "rate_text",
            "rate_detail",
            "rate_numeric_bps",
            "rate_lock_ends_on",
            "autopay",
            "pay_from_account_id",
            "autopay_day",
            "prepaid_through",
            "url",
            "notes",
            "version",
        ],
        "budget_line" => &[
            "id",
            "name",
            "amount",
            "amount_kind",
            "cadence",
            "times_per_year",
            "due_rule_kind",
            "due_day",
            "due_date",
            "pay_from_account_id",
            "autopay",
            "url",
            "category",
            "tag",
            "included",
            "prepaid_through",
            "link_kind",
            "linked_account_id",
            "linked_property_id",
            "linked_service_id",
            "linked_tax_year",
            "notes",
            "version",
        ],
        "budget_line_policy" => &["id", "budget_line_id", "policy_id"],
        "employment" => &[
            "id",
            "person_id",
            "employer_name",
            "job_title",
            "hired_on",
            "ended_on",
            "work_phone",
            "work_address",
            "pay_amount",
            "pay_cadence",
            "pay_times_per_year",
            "pay_basis",
            "included",
            "payroll_url",
            "retirement_plan_url",
            "employee_deferral_bps",
            "retirement_account_id",
            "match_description",
            "match_percent_bps",
            "annual_match_cap",
            "notes",
            "version",
        ],
        "payroll_split" => &[
            "id",
            "employment_id",
            "position",
            "account_id",
            "split_kind",
            "amount_or_bps",
        ],
        "income_line" => &[
            "id",
            "name",
            "person_id",
            "amount",
            "cadence",
            "times_per_year",
            "included",
            "notes",
            "version",
        ],
        "budget_settings" => &["id", "stated_annual_after_tax_income", "version"],
        "contribution_limit" => &[
            "id",
            "person_id",
            "subtype_id",
            "tax_year",
            "limit_amount",
            "note",
            "seeded",
            "version",
        ],
        "contribution_entry" => &[
            "id",
            "account_id",
            "contributed_on",
            "tax_year",
            "amount",
            "source",
            "notes",
            "version",
        ],
        "contribution_starter_notice" => &["tax_year", "acknowledged"],
        "tax_year" => &["id", "year", "person_id", "label", "notes", "version"],
        "tax_installment" => &[
            "id",
            "tax_year_id",
            "period_label",
            "due_date",
            "amount_due",
            "notes",
            "version",
        ],
        "tax_payment" => &[
            "id",
            "tax_year_id",
            "installment_id",
            "paid_on",
            "amount",
            "processor_fee",
            "method_account_id",
            "processor_name",
            "site_url",
            "notes",
            "version",
        ],
        "pinned_link" => &["id", "label", "url", "tax_year_id", "person_id", "notes", "version"],
        "loyalty_program" => &[
            "id",
            "name",
            "kind",
            "unit",
            "expiration_policy",
            "next_expiration_on",
            "next_expiration_amount",
            "login_id",
            "last_checked",
            "notes",
            "version",
        ],
        "loyalty_program_owner" => &["id", "program_id", "person_id", "position"],
        "loyalty_card_link" => &["id", "program_id", "account_id"],
        "loyalty_observation" => &["id", "program_id", "balance", "as_of", "recorded_at", "source"],
        "loyalty_activity" => &[
            "id",
            "program_id",
            "activity_on",
            "kind",
            "delta_points",
            "counterparty_program_id",
            "notes",
        ],
        "identity_document" => &[
            "id",
            "person_id",
            "doc_type",
            "issuing_region",
            "last4",
            "license_class",
            "endorsements",
            "restrictions",
            "issued_on",
            "expires_on",
            "name_on_document",
            "notes",
            "version",
        ],
        "credit_score" => &["id", "person_id", "bureau", "score", "recorded_on", "notes", "version"],
        "audit_log" => &[
            "id",
            "recorded_at",
            "actor_token_id",
            "mcp_session_id",
            "tool_name",
            "entity_table",
            "record_id",
            "action",
            "summary",
        ],
        "signup_bonus" => &[
            "id",
            "account_id",
            "title",
            "status",
            "started_on",
            "window_days",
            "deadline_on",
            "reward_kind",
            "reward_cash_minor",
            "reward_currency",
            "reward_points",
            "reward_unit",
            "reward_text",
            "received_on",
            "notes",
            "version",
        ],
        "signup_bonus_requirement" => &[
            "id",
            "bonus_id",
            "sort_order",
            "kind",
            "label",
            "target_amount_minor",
            "current_amount_minor",
            "currency_code",
            "target_count",
            "current_count",
            "unit_label",
            "window_days",
            "deadline_on",
            "completed",
            "notes",
        ],
        "education_profile" => &[
            "id",
            "person_id",
            "school_name",
            "student_id",
            "current_grade",
            "portal_url",
            "portal_username",
            "grade_schedule_notes",
            "notes",
            "version",
        ],
        "education_course" => &[
            "id",
            "person_id",
            "profile_id",
            "grade_or_term",
            "subject",
            "course_name",
            "status",
            "estimated_completion_on",
            "completed_on",
            "credits_bps",
            "grade_mark",
            "notes",
            "version",
        ],
        "education_funding" => &[
            "id",
            "person_id",
            "recorded_on",
            "academic_term",
            "kind",
            "title",
            "source_or_institution",
            "from_account_id",
            "amount_minor",
            "currency_code",
            "confirmation_number",
            "notes",
            "version",
        ],
        _ => &[],
    }
}

/// Returns `true` if `(table, column)` holds secret data (`encrypted: true`, never indexed,
/// never filtered, never sorted, never included in search or default CSV).
pub fn is_secret_column(table: &str, column: &str) -> bool {
    matches!(
        (table, column),
        ("person", "dob")
            | ("person", "tax_id")
            | ("login", "password")
            | ("login_secret", "secret")
            | ("account", "secret_note")
            | ("investment_account_number", "account_number")
            | ("retirement_education_detail", "account_number")
            | ("policy", "policy_number")
            | ("vehicle", "vin")
            | ("card_extras", "full_number")
            | ("card_extras", "expiration")
            | ("card_extras", "cvv")
            | ("card_extras", "pin")
            | ("cash_account_extras", "account_number")
            | ("cash_account_extras", "member_number")
            | ("service", "account_number")
            | ("tax_payment", "confirmation_number")
            | ("tax_payment", "eft_number")
            | ("identity_document", "document_number")
            | ("education_profile", "portal_password")
    )
}

#[cfg(feature = "engine")]
mod engine_schema {
    use mongreldb_kit::{
        CheckConstraint, Column, ColumnType, DefaultKind, ForeignKey, ForeignKeyAction, Index,
        IndexKind, Migration, MigrationOp, Schema, Table, UniqueConstraint,
    };
    use serde_json::Value;

    use super::{
        ACCOUNT_KINDS, AUDIT_ACTIONS, AUTOPAY_KINDS, BUCKET_NAMES, BUDGET_AMOUNT_KINDS,
        BUDGET_CADENCE_NAMES, BUDGET_DUE_RULE_KINDS, BUDGET_LINE_TAGS, BUDGET_LINK_KINDS,
        CADENCE_NAMES, CONTRIBUTION_SOURCES, CUSTOM_COLUMN_TYPES, EDUCATION_COURSE_STATUSES,
        EDUCATION_FUNDING_KINDS, EXPECTED_INFLOW_STATUSES, LOYALTY_ACTIVITY_KINDS,
        LOYALTY_PROGRAM_KINDS, OBSERVATION_SOURCES, PAYROLL_SPLIT_KINDS, PAY_BASIS_KINDS,
        PERSON_KINDS, PROOF_TABLE, PROPERTY_KINDS, RETIREMENT_EDUCATION_KINDS,
        SIGNUP_BONUS_OFFER_STATUSES, SIGNUP_BONUS_REQUIREMENT_KINDS, SIGNUP_BONUS_REWARD_KINDS,
        SIGNUP_BONUS_STATUSES, SNAPSHOT_BUCKET_NAMES, SNAPSHOT_GAP_REASONS, SNAPSHOT_ORIGINS,
        TAX_ID_KINDS,
    };

    /// MongrelDB Kit schema type used when creating or migrating a book.
    pub type KitSchema = Schema;

    fn strs(values: &[&str]) -> Vec<String> {
        values.iter().map(|s| (*s).to_string()).collect()
    }

    fn pk_seq_col(id: u32, name: &str, seq: &str) -> Column {
        let mut c = Column::new(id, name, ColumnType::Int64);
        c.primary_key = true;
        c.nullable = false;
        c.default = Some(DefaultKind::Sequence(seq.to_string()));
        c
    }

    fn col(id: u32, name: &str, ty: ColumnType) -> Column {
        Column::new(id, name, ty)
    }

    fn nullable_col(id: u32, name: &str, ty: ColumnType) -> Column {
        let mut c = Column::new(id, name, ty);
        c.nullable = true;
        c
    }

    fn secret_col(id: u32, name: &str, ty: ColumnType, nullable: bool) -> Column {
        let mut c = Column::new(id, name, ty);
        c.nullable = nullable;
        c.encrypted = true;
        c.encrypted_indexable = false;
        c
    }

    fn with_default(mut c: Column, val: Value) -> Column {
        c.default = Some(DefaultKind::Static(val));
        c
    }

    fn with_enum(mut c: Column, values: &[&str]) -> Column {
        c.enum_values = Some(strs(values));
        c
    }

    fn fk_restrict(name: &str, col_name: &str, ref_table: &str, ref_col: &str) -> ForeignKey {
        ForeignKey {
            name: name.to_string(),
            columns: vec![col_name.to_string()],
            references_table: ref_table.to_string(),
            references_columns: vec![ref_col.to_string()],
            on_delete: ForeignKeyAction::Restrict,
        }
    }

    fn check(name: &str, expr: &str) -> CheckConstraint {
        CheckConstraint {
            name: name.to_string(),
            expr: expr.to_string(),
        }
    }

    fn unique(name: &str, cols: &[&str]) -> UniqueConstraint {
        UniqueConstraint {
            name: name.to_string(),
            columns: strs(cols),
        }
    }

    fn bitmap_index(name: &str, col_name: &str) -> Index {
        Index {
            name: name.to_string(),
            columns: vec![col_name.to_string()],
            unique: false,
            kind: IndexKind::Bitmap,
            ..Default::default()
        }
    }

    /// Migration v1 table: minimal encrypted-book round-trip proof table.
    pub fn proof_table() -> Table {
        Table {
            id: 1,
            name: PROOF_TABLE.to_string(),
            columns: vec![
                pk_seq_col(1, "id", "proof_note_id"),
                col(2, "note", ColumnType::Text),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: Vec::new(),
            unique_constraints: Vec::new(),
            check_constraints: Vec::new(),
        }
    }

    /// Builds the minimal schema for the Task 2 encrypted-book proof (migration v1).
    pub fn proof_schema() -> KitSchema {
        Schema::new(vec![proof_table()]).expect("valid proof schema")
    }

    fn currency_table() -> Table {
        let mut code = col(1, "code", ColumnType::Text);
        code.primary_key = true;
        Table {
            id: 2,
            name: "currency".to_string(),
            columns: vec![code, col(2, "scale", ColumnType::Int64)],
            primary_key: vec!["code".to_string()],
            indexes: Vec::new(),
            foreign_keys: Vec::new(),
            unique_constraints: Vec::new(),
            check_constraints: vec![check("currency_scale_nonneg", "scale >= 0")],
        }
    }

    fn book_settings_table() -> Table {
        let mut id = with_default(col(1, "id", ColumnType::Int64), Value::from(1));
        id.primary_key = true;
        Table {
            id: 3,
            name: "book_settings".to_string(),
            columns: vec![
                id,
                with_default(
                    col(2, "reporting_currency", ColumnType::Text),
                    Value::from("USD"),
                ),
                with_default(col(3, "time_zone", ColumnType::Text), Value::from("UTC")),
                with_default(col(4, "fresh_days", ColumnType::Int64), Value::from(14)),
                with_default(col(5, "aging_days", ColumnType::Int64), Value::from(30)),
                with_default(col(6, "idle_minutes", ColumnType::Int64), Value::from(5)),
                with_default(
                    col(7, "include_entities", ColumnType::Bool),
                    Value::from(true),
                ),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_book_settings_reporting_currency",
                "reporting_currency",
                "currency",
                "code",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![check(
                "book_settings_nonneg",
                "fresh_days >= 0 AND aging_days >= 0 AND idle_minutes >= 0",
            )],
        }
    }

    fn person_table() -> Table {
        Table {
            id: 4,
            name: "person".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "person_id"),
                col(2, "legal_name", ColumnType::Text),
                col(3, "preferred_name", ColumnType::Text),
                with_enum(col(4, "kind", ColumnType::Text), PERSON_KINDS),
                nullable_col(5, "color", ColumnType::Text),
                nullable_col(6, "relationship", ColumnType::Text),
                secret_col(7, "dob", ColumnType::Date, true),
                nullable_col(8, "phone", ColumnType::Text),
                nullable_col(9, "email", ColumnType::Text),
                nullable_col(10, "address", ColumnType::Text),
                // One nullable encrypted tax_id column per person guarantees at most one tax id
                // per person without placing a searchable bitmap index on the secret.
                secret_col(11, "tax_id", ColumnType::Text, true),
                with_enum(nullable_col(12, "tax_id_kind", ColumnType::Text), TAX_ID_KINDS),
                with_default(col(13, "archived", ColumnType::Bool), Value::from(false)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: Vec::new(),
            unique_constraints: Vec::new(),
            check_constraints: Vec::new(),
        }
    }

    fn institution_table() -> Table {
        Table {
            id: 5,
            name: "institution".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "institution_id"),
                col(2, "name", ColumnType::Text),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: Vec::new(),
            unique_constraints: Vec::new(),
            check_constraints: Vec::new(),
        }
    }

    fn login_table() -> Table {
        Table {
            id: 6,
            name: "login".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "login_id"),
                col(2, "institution_id", ColumnType::Int64),
                col(3, "person_id", ColumnType::Int64),
                col(4, "username", ColumnType::Text),
                secret_col(5, "password", ColumnType::Text, true),
                nullable_col(6, "url", ColumnType::Text),
                nullable_col(7, "last4", ColumnType::Text),
            ],
            primary_key: vec!["id".to_string()],
            indexes: vec![bitmap_index("idx_login_last4", "last4")],
            foreign_keys: vec![
                fk_restrict("fk_login_institution", "institution_id", "institution", "id"),
                fk_restrict("fk_login_person", "person_id", "person", "id"),
            ],
            unique_constraints: Vec::new(),
            check_constraints: Vec::new(),
        }
    }

    fn login_secret_table() -> Table {
        Table {
            id: 7,
            name: "login_secret".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "login_secret_id"),
                col(2, "login_id", ColumnType::Int64),
                col(3, "label", ColumnType::Text),
                secret_col(4, "secret", ColumnType::Text, false),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_login_secret_login",
                "login_id",
                "login",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![check("login_secret_label_nonempty", "label != ''")],
        }
    }

    fn account_table() -> Table {
        Table {
            id: 8,
            name: "account".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "account_id"),
                col(2, "name", ColumnType::Text),
                with_enum(col(3, "kind", ColumnType::Text), ACCOUNT_KINDS),
                nullable_col(4, "subtype", ColumnType::Text),
                nullable_col(5, "institution_id", ColumnType::Int64),
                nullable_col(6, "login_id", ColumnType::Int64),
                with_default(col(7, "currency", ColumnType::Text), Value::from("USD")),
                nullable_col(8, "opened_on", ColumnType::Date),
                nullable_col(9, "closed_on", ColumnType::Date),
                nullable_col(10, "last_checked", ColumnType::Date),
                with_default(
                    col(11, "counts_toward_net_worth", ColumnType::Bool),
                    Value::from(true),
                ),
                with_enum(col(12, "bucket", ColumnType::Text), BUCKET_NAMES),
                with_default(col(13, "business", ColumnType::Bool), Value::from(false)),
                nullable_col(14, "notes", ColumnType::Text),
                secret_col(15, "secret_note", ColumnType::Text, true),
                with_default(col(16, "version", ColumnType::Int64), Value::from(1)),
                nullable_col(17, "last4", ColumnType::Text),
                nullable_col(18, "due_day", ColumnType::Int64),
                nullable_col(19, "statement_close_day", ColumnType::Int64),
                nullable_col(20, "credit_limit", ColumnType::Int64),
                nullable_col(21, "pending_amount", ColumnType::Int64),
                nullable_col(22, "annual_fee", ColumnType::Int64),
                with_enum(
                    nullable_col(23, "autopay_kind", ColumnType::Text),
                    AUTOPAY_KINDS,
                ),
                nullable_col(24, "pay_from_account_id", ColumnType::Int64),
            ],
            primary_key: vec!["id".to_string()],
            indexes: vec![bitmap_index("idx_account_last4", "last4")],
            foreign_keys: vec![
                fk_restrict(
                    "fk_account_institution",
                    "institution_id",
                    "institution",
                    "id",
                ),
                fk_restrict("fk_account_login", "login_id", "login", "id"),
                fk_restrict("fk_account_currency", "currency", "currency", "code"),
            ],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("account_credit_limit_nonneg", "credit_limit >= 0"),
                check("account_annual_fee_nonneg", "annual_fee >= 0"),
                check("account_pending_nonneg", "pending_amount >= 0"),
                check("account_due_day_range", "due_day >= 1 AND due_day <= 31"),
                check(
                    "account_close_day_range",
                    "statement_close_day >= 1 AND statement_close_day <= 31",
                ),
                check("account_version_positive", "version >= 1"),
            ],
        }
    }

    fn account_owner_table() -> Table {
        Table {
            id: 9,
            name: "account_owner".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "account_owner_id"),
                col(2, "account_id", ColumnType::Int64),
                col(3, "person_id", ColumnType::Int64),
                col(4, "position", ColumnType::Int64),
                with_default(col(5, "share_weight", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict("fk_account_owner_account", "account_id", "account", "id"),
                fk_restrict("fk_account_owner_person", "person_id", "person", "id"),
            ],
            unique_constraints: vec![unique(
                "uq_account_owner_account_person",
                &["account_id", "person_id"],
            )],
            check_constraints: vec![
                check("account_owner_position_nonneg", "position >= 0"),
                check("account_owner_weight_positive", "share_weight > 0"),
            ],
        }
    }

    fn balance_observation_table() -> Table {
        Table {
            id: 10,
            name: "balance_observation".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "balance_observation_id"),
                col(2, "account_id", ColumnType::Int64),
                nullable_col(3, "amount", ColumnType::Int64),
                col(4, "as_of", ColumnType::Date),
                col(5, "recorded_at", ColumnType::Int64),
                with_enum(
                    with_default(col(6, "source", ColumnType::Text), Value::from("manual")),
                    OBSERVATION_SOURCES,
                ),
                nullable_col(7, "correction_of", ColumnType::Int64),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_balance_observation_account",
                "account_id",
                "account",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![check(
                "balance_observation_recorded_at_nonneg",
                "recorded_at >= 0",
            )],
        }
    }

    fn quote_table() -> Table {
        Table {
            id: 11,
            name: "quote".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "quote_id"),
                col(2, "base_code", ColumnType::Text),
                col(3, "quote_currency", ColumnType::Text),
                col(4, "numerator", ColumnType::Int64),
                col(5, "denominator", ColumnType::Int64),
                col(6, "as_of", ColumnType::Date),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: Vec::new(),
            unique_constraints: Vec::new(),
            check_constraints: vec![check(
                "quote_ratio_valid",
                "numerator >= 0 AND denominator > 0",
            )],
        }
    }

    fn snapshot_table() -> Table {
        Table {
            id: 12,
            name: "snapshot".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "snapshot_id"),
                col(2, "as_of", ColumnType::Date),
                with_enum(col(3, "origin", ColumnType::Text), SNAPSHOT_ORIGINS),
                with_default(col(4, "revised", ColumnType::Bool), Value::from(false)),
                with_default(
                    col(5, "include_entities", ColumnType::Bool),
                    Value::from(true),
                ),
                with_default(col(6, "unallocated", ColumnType::Int64), Value::from(0)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: Vec::new(),
            unique_constraints: vec![unique("uq_snapshot_as_of", &["as_of"])],
            check_constraints: Vec::new(),
        }
    }

    fn snapshot_bucket_table() -> Table {
        Table {
            id: 13,
            name: "snapshot_bucket".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "snapshot_bucket_id"),
                col(2, "snapshot_id", ColumnType::Int64),
                with_enum(col(3, "bucket", ColumnType::Text), SNAPSHOT_BUCKET_NAMES),
                col(4, "amount", ColumnType::Int64),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_snapshot_bucket_snapshot",
                "snapshot_id",
                "snapshot",
                "id",
            )],
            unique_constraints: vec![unique(
                "uq_snapshot_bucket_pair",
                &["snapshot_id", "bucket"],
            )],
            check_constraints: Vec::new(),
        }
    }

    fn snapshot_gap_table() -> Table {
        Table {
            id: 14,
            name: "snapshot_gap".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "snapshot_gap_id"),
                col(2, "snapshot_id", ColumnType::Int64),
                nullable_col(3, "account_id", ColumnType::Int64),
                nullable_col(4, "property_id", ColumnType::Int64),
                with_enum(col(5, "reason", ColumnType::Text), SNAPSHOT_GAP_REASONS),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict("fk_snapshot_gap_snapshot", "snapshot_id", "snapshot", "id"),
                fk_restrict("fk_snapshot_gap_account", "account_id", "account", "id"),
            ],
            unique_constraints: Vec::new(),
            check_constraints: vec![check("snapshot_gap_snapshot_pos", "snapshot_id > 0")],
        }
    }

    fn snapshot_quote_table() -> Table {
        Table {
            id: 15,
            name: "snapshot_quote".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "snapshot_quote_id"),
                col(2, "snapshot_id", ColumnType::Int64),
                col(3, "base_code", ColumnType::Text),
                col(4, "quote_currency", ColumnType::Text),
                col(5, "numerator", ColumnType::Int64),
                col(6, "denominator", ColumnType::Int64),
                col(7, "quote_as_of", ColumnType::Date),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_snapshot_quote_snapshot",
                "snapshot_id",
                "snapshot",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![check(
                "snapshot_quote_ratio_valid",
                "numerator >= 0 AND denominator > 0",
            )],
        }
    }

    fn idempotency_key_table() -> Table {
        let mut key = col(1, "key", ColumnType::Text);
        key.primary_key = true;
        Table {
            id: 16,
            name: "idempotency_key".to_string(),
            columns: vec![key, col(2, "result_json", ColumnType::Text)],
            primary_key: vec!["key".to_string()],
            indexes: Vec::new(),
            foreign_keys: Vec::new(),
            unique_constraints: Vec::new(),
            check_constraints: vec![check("idempotency_key_nonempty", "key != ''")],
        }
    }

    fn expected_inflow_detail_table() -> Table {
        let mut account_id = col(1, "account_id", ColumnType::Int64);
        account_id.primary_key = true;
        Table {
            id: 17,
            name: "expected_inflow_detail".to_string(),
            columns: vec![
                account_id,
                nullable_col(2, "reason", ColumnType::Text),
                nullable_col(3, "tax_year", ColumnType::Int64),
                with_enum(
                    with_default(col(4, "status", ColumnType::Text), Value::from("open")),
                    EXPECTED_INFLOW_STATUSES,
                ),
                nullable_col(5, "received_on", ColumnType::Date),
            ],
            primary_key: vec!["account_id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_expected_inflow_account",
                "account_id",
                "account",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("expected_inflow_account_pos", "account_id > 0"),
                check(
                    "expected_inflow_tax_year_range",
                    "tax_year >= 1900 AND tax_year <= 9999",
                ),
            ],
        }
    }

    fn receivable_detail_table() -> Table {
        let mut account_id = col(1, "account_id", ColumnType::Int64);
        account_id.primary_key = true;
        Table {
            id: 18,
            name: "receivable_detail".to_string(),
            columns: vec![
                account_id,
                col(2, "counterparty_name", ColumnType::Text),
            ],
            primary_key: vec!["account_id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_receivable_account",
                "account_id",
                "account",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("receivable_account_pos", "account_id > 0"),
                check("receivable_counterparty_nonempty", "counterparty_name != ''"),
            ],
        }
    }

    fn account_subtype_table() -> Table {
        Table {
            id: 19,
            name: "account_subtype".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "account_subtype_id"),
                with_enum(
                    col(2, "account_kind", ColumnType::Text),
                    RETIREMENT_EDUCATION_KINDS,
                ),
                col(3, "code", ColumnType::Text),
                col(4, "label", ColumnType::Text),
                with_default(col(5, "seeded", ColumnType::Bool), Value::from(false)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: Vec::new(),
            unique_constraints: vec![unique(
                "uq_account_subtype_kind_code",
                &["account_kind", "code"],
            )],
            check_constraints: vec![check(
                "account_subtype_nonempty",
                "code != '' AND label != ''",
            )],
        }
    }

    fn retirement_education_detail_table() -> Table {
        let mut account_id = col(1, "account_id", ColumnType::Int64);
        account_id.primary_key = true;
        Table {
            id: 20,
            name: "retirement_education_detail".to_string(),
            columns: vec![
                account_id,
                secret_col(2, "account_number", ColumnType::Text, true),
                nullable_col(3, "custodian_person_id", ColumnType::Int64),
                with_default(
                    col(4, "accepts_employer_contributions", ColumnType::Bool),
                    Value::from(false),
                ),
            ],
            primary_key: vec!["account_id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict(
                    "fk_ret_edu_detail_account",
                    "account_id",
                    "account",
                    "id",
                ),
                fk_restrict(
                    "fk_ret_edu_detail_custodian_person",
                    "custodian_person_id",
                    "person",
                    "id",
                ),
            ],
            unique_constraints: Vec::new(),
            check_constraints: vec![check("ret_edu_detail_account_pos", "account_id > 0")],
        }
    }

    fn account_beneficiary_table() -> Table {
        Table {
            id: 21,
            name: "account_beneficiary".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "account_beneficiary_id"),
                col(2, "account_id", ColumnType::Int64),
                col(3, "person_id", ColumnType::Int64),
                nullable_col(4, "percent_bps", ColumnType::Int64),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict(
                    "fk_account_beneficiary_account",
                    "account_id",
                    "account",
                    "id",
                ),
                fk_restrict(
                    "fk_account_beneficiary_person",
                    "person_id",
                    "person",
                    "id",
                ),
            ],
            unique_constraints: vec![unique(
                "uq_account_beneficiary_pair",
                &["account_id", "person_id"],
            )],
            check_constraints: vec![
                check("account_beneficiary_account_pos", "account_id > 0"),
                check(
                    "account_beneficiary_percent_range",
                    "percent_bps >= 0 AND percent_bps <= 10000",
                ),
            ],
        }
    }

    fn benefits_record_table() -> Table {
        Table {
            id: 22,
            name: "benefits_record".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "benefits_record_id"),
                col(2, "person_id", ColumnType::Int64),
                col(3, "program_name", ColumnType::Text),
                nullable_col(4, "login_id", ColumnType::Int64),
                nullable_col(5, "notes", ColumnType::Text),
                with_default(col(6, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict("fk_benefits_record_person", "person_id", "person", "id"),
                fk_restrict("fk_benefits_record_login", "login_id", "login", "id"),
            ],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("benefits_record_program_nonempty", "program_name != ''"),
                check("benefits_record_version_pos", "version >= 1"),
            ],
        }
    }

    fn property_table() -> Table {
        Table {
            id: 23,
            name: "property".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "property_id"),
                col(2, "nickname", ColumnType::Text),
                with_enum(col(3, "kind", ColumnType::Text), PROPERTY_KINDS),
                nullable_col(4, "street", ColumnType::Text),
                nullable_col(5, "locality", ColumnType::Text),
                nullable_col(6, "region", ColumnType::Text),
                nullable_col(7, "postal_code", ColumnType::Text),
                nullable_col(8, "country", ColumnType::Text),
                nullable_col(9, "acquired_on", ColumnType::Date),
                nullable_col(10, "closed_on", ColumnType::Date),
                nullable_col(11, "value_basis", ColumnType::Text),
                nullable_col(12, "hoa_amount", ColumnType::Int64),
                with_enum(nullable_col(13, "hoa_cadence", ColumnType::Text), CADENCE_NAMES),
                nullable_col(14, "property_tax_amount", ColumnType::Int64),
                with_enum(
                    nullable_col(15, "property_tax_cadence", ColumnType::Text),
                    CADENCE_NAMES,
                ),
                nullable_col(16, "linked_loan_id", ColumnType::Int64),
                nullable_col(17, "linked_policy_id", ColumnType::Int64),
                with_enum(
                    with_default(col(18, "bucket", ColumnType::Text), Value::from("real_estate")),
                    BUCKET_NAMES,
                ),
                with_default(
                    col(19, "counts_toward_net_worth", ColumnType::Bool),
                    Value::from(true),
                ),
                with_default(col(20, "business", ColumnType::Bool), Value::from(false)),
                nullable_col(21, "notes", ColumnType::Text),
                with_default(col(22, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_property_linked_loan",
                "linked_loan_id",
                "account",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("property_nickname_nonempty", "nickname != ''"),
                check("property_hoa_nonneg", "hoa_amount >= 0"),
                check("property_tax_nonneg", "property_tax_amount >= 0"),
                check("property_version_pos", "version >= 1"),
            ],
        }
    }

    fn property_owner_table() -> Table {
        Table {
            id: 24,
            name: "property_owner".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "property_owner_id"),
                col(2, "property_id", ColumnType::Int64),
                col(3, "person_id", ColumnType::Int64),
                col(4, "position", ColumnType::Int64),
                with_default(col(5, "share_weight", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict(
                    "fk_property_owner_property",
                    "property_id",
                    "property",
                    "id",
                ),
                fk_restrict("fk_property_owner_person", "person_id", "person", "id"),
            ],
            unique_constraints: vec![unique(
                "uq_property_owner_pair",
                &["property_id", "person_id"],
            )],
            check_constraints: vec![
                check("property_owner_position_nonneg", "position >= 0"),
                check("property_owner_weight_pos", "share_weight > 0"),
            ],
        }
    }

    fn property_value_observation_table() -> Table {
        Table {
            id: 25,
            name: "property_value_observation".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "property_value_observation_id"),
                col(2, "property_id", ColumnType::Int64),
                nullable_col(3, "amount", ColumnType::Int64),
                col(4, "as_of", ColumnType::Date),
                col(5, "recorded_at", ColumnType::Int64),
                with_enum(
                    with_default(col(6, "source", ColumnType::Text), Value::from("manual")),
                    OBSERVATION_SOURCES,
                ),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_property_value_obs_property",
                "property_id",
                "property",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("property_value_obs_amount_nonneg", "amount >= 0"),
                check("property_value_obs_recorded_nonneg", "recorded_at >= 0"),
            ],
        }
    }

    fn loan_detail_table() -> Table {
        let mut account_id = col(1, "account_id", ColumnType::Int64);
        account_id.primary_key = true;
        Table {
            id: 26,
            name: "loan_detail".to_string(),
            columns: vec![
                account_id,
                nullable_col(2, "interest_rate_bps", ColumnType::Int64),
                nullable_col(3, "payment_amount", ColumnType::Int64),
                with_enum(
                    nullable_col(4, "payment_cadence", ColumnType::Text),
                    CADENCE_NAMES,
                ),
                nullable_col(5, "next_due_on", ColumnType::Date),
                nullable_col(6, "original_amount", ColumnType::Int64),
                nullable_col(7, "payoff_payment_amount", ColumnType::Int64),
                with_enum(
                    nullable_col(8, "payoff_cadence", ColumnType::Text),
                    CADENCE_NAMES,
                ),
                nullable_col(9, "payoff_target_date", ColumnType::Date),
                nullable_col(10, "linked_property_id", ColumnType::Int64),
                nullable_col(11, "linked_vehicle_id", ColumnType::Int64),
            ],
            primary_key: vec!["account_id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict("fk_loan_detail_account", "account_id", "account", "id"),
                fk_restrict(
                    "fk_loan_detail_property",
                    "linked_property_id",
                    "property",
                    "id",
                ),
            ],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("loan_detail_account_pos", "account_id > 0"),
                check("loan_detail_rate_nonneg", "interest_rate_bps >= 0"),
                check("loan_detail_payment_nonneg", "payment_amount >= 0"),
                check("loan_detail_original_nonneg", "original_amount >= 0"),
                check("loan_detail_payoff_nonneg", "payoff_payment_amount >= 0"),
            ],
        }
    }

    fn policy_table() -> Table {
        Table {
            id: 27,
            name: "policy".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "policy_id"),
                col(2, "policy_type", ColumnType::Text),
                col(3, "carrier_name", ColumnType::Text),
                nullable_col(4, "institution_id", ColumnType::Int64),
                secret_col(5, "policy_number", ColumnType::Text, true),
                nullable_col(6, "last4", ColumnType::Text),
                nullable_col(7, "term_start", ColumnType::Date),
                nullable_col(8, "term_end", ColumnType::Date),
                nullable_col(9, "renewal_date", ColumnType::Date),
                nullable_col(10, "premium_amount", ColumnType::Int64),
                with_enum(
                    nullable_col(11, "premium_cadence", ColumnType::Text),
                    CADENCE_NAMES,
                ),
                nullable_col(12, "next_premium_on", ColumnType::Date),
                with_default(col(13, "autopay", ColumnType::Bool), Value::from(false)),
                nullable_col(14, "pay_from_account_id", ColumnType::Int64),
                nullable_col(15, "agent_name", ColumnType::Text),
                nullable_col(16, "agent_email", ColumnType::Text),
                nullable_col(17, "agent_phone", ColumnType::Text),
                nullable_col(18, "agent_company", ColumnType::Text),
                nullable_col(19, "login_id", ColumnType::Int64),
                nullable_col(20, "linked_property_id", ColumnType::Int64),
                nullable_col(21, "death_benefit", ColumnType::Int64),
                with_enum(
                    with_default(
                        col(22, "cash_value_bucket", ColumnType::Text),
                        Value::from("retirement"),
                    ),
                    BUCKET_NAMES,
                ),
                with_default(
                    col(23, "cash_value_counts_toward_net_worth", ColumnType::Bool),
                    Value::from(false),
                ),
                with_default(
                    col(24, "no_autopay_warning", ColumnType::Bool),
                    Value::from(false),
                ),
                with_default(col(25, "business", ColumnType::Bool), Value::from(false)),
                nullable_col(26, "notes", ColumnType::Text),
                with_default(col(27, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: vec![bitmap_index("idx_policy_last4", "last4")],
            foreign_keys: vec![
                fk_restrict("fk_policy_institution", "institution_id", "institution", "id"),
                fk_restrict("fk_policy_pay_from", "pay_from_account_id", "account", "id"),
                fk_restrict("fk_policy_login", "login_id", "login", "id"),
                fk_restrict("fk_policy_property", "linked_property_id", "property", "id"),
            ],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("policy_type_nonempty", "policy_type != ''"),
                check("policy_carrier_nonempty", "carrier_name != ''"),
                check("policy_premium_nonneg", "premium_amount >= 0"),
                check("policy_death_benefit_nonneg", "death_benefit >= 0"),
                check("policy_version_pos", "version >= 1"),
            ],
        }
    }

    fn policy_owner_table() -> Table {
        Table {
            id: 28,
            name: "policy_owner".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "policy_owner_id"),
                col(2, "policy_id", ColumnType::Int64),
                col(3, "person_id", ColumnType::Int64),
                col(4, "position", ColumnType::Int64),
                with_default(col(5, "share_weight", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict("fk_policy_owner_policy", "policy_id", "policy", "id"),
                fk_restrict("fk_policy_owner_person", "person_id", "person", "id"),
            ],
            unique_constraints: vec![unique(
                "uq_policy_owner_pair",
                &["policy_id", "person_id"],
            )],
            check_constraints: vec![
                check("policy_owner_position_nonneg", "position >= 0"),
                check("policy_owner_weight_pos", "share_weight > 0"),
            ],
        }
    }

    fn vehicle_table() -> Table {
        Table {
            id: 29,
            name: "vehicle".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "vehicle_id"),
                col(2, "nickname", ColumnType::Text),
                nullable_col(3, "year", ColumnType::Int64),
                nullable_col(4, "make", ColumnType::Text),
                nullable_col(5, "model", ColumnType::Text),
                secret_col(6, "vin", ColumnType::Text, true),
                nullable_col(7, "vin_last", ColumnType::Text),
                nullable_col(8, "plate", ColumnType::Text),
                nullable_col(9, "plate_region", ColumnType::Text),
                col(10, "owner_person_id", ColumnType::Int64),
                with_enum(
                    with_default(col(11, "bucket", ColumnType::Text), Value::from("other_asset")),
                    BUCKET_NAMES,
                ),
                with_default(
                    col(12, "counts_toward_net_worth", ColumnType::Bool),
                    Value::from(false),
                ),
                with_default(col(13, "business", ColumnType::Bool), Value::from(false)),
                nullable_col(14, "notes", ColumnType::Text),
                with_default(col(15, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: vec![bitmap_index("idx_vehicle_vin_last", "vin_last")],
            foreign_keys: vec![fk_restrict(
                "fk_vehicle_owner_person",
                "owner_person_id",
                "person",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("vehicle_nickname_nonempty", "nickname != ''"),
                check("vehicle_year_range", "year >= 1886 AND year <= 2999"),
                check("vehicle_version_pos", "version >= 1"),
            ],
        }
    }

    fn policy_coverage_table() -> Table {
        Table {
            id: 30,
            name: "policy_coverage".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "policy_coverage_id"),
                col(2, "policy_id", ColumnType::Int64),
                col(3, "name", ColumnType::Text),
                nullable_col(4, "limit_amount", ColumnType::Int64),
                nullable_col(5, "deductible_amount", ColumnType::Int64),
                nullable_col(6, "premium_allocation", ColumnType::Int64),
                nullable_col(7, "vehicle_id", ColumnType::Int64),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict("fk_policy_coverage_policy", "policy_id", "policy", "id"),
                fk_restrict("fk_policy_coverage_vehicle", "vehicle_id", "vehicle", "id"),
            ],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("policy_coverage_name_nonempty", "name != ''"),
                check("policy_coverage_limit_nonneg", "limit_amount >= 0"),
                check("policy_coverage_deductible_nonneg", "deductible_amount >= 0"),
                check("policy_coverage_alloc_nonneg", "premium_allocation >= 0"),
            ],
        }
    }

    fn policy_beneficiary_table() -> Table {
        Table {
            id: 31,
            name: "policy_beneficiary".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "policy_beneficiary_id"),
                col(2, "policy_id", ColumnType::Int64),
                col(3, "person_id", ColumnType::Int64),
                nullable_col(4, "percent_bps", ColumnType::Int64),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict("fk_policy_beneficiary_policy", "policy_id", "policy", "id"),
                fk_restrict("fk_policy_beneficiary_person", "person_id", "person", "id"),
            ],
            unique_constraints: vec![unique(
                "uq_policy_beneficiary_pair",
                &["policy_id", "person_id"],
            )],
            check_constraints: vec![
                check("policy_beneficiary_policy_pos", "policy_id > 0"),
                check(
                    "policy_beneficiary_percent_range",
                    "percent_bps >= 0 AND percent_bps <= 10000",
                ),
            ],
        }
    }

    fn policy_cash_value_observation_table() -> Table {
        Table {
            id: 32,
            name: "policy_cash_value_observation".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "policy_cash_value_observation_id"),
                col(2, "policy_id", ColumnType::Int64),
                nullable_col(3, "amount", ColumnType::Int64),
                col(4, "as_of", ColumnType::Date),
                col(5, "recorded_at", ColumnType::Int64),
                with_enum(
                    with_default(col(6, "source", ColumnType::Text), Value::from("manual")),
                    OBSERVATION_SOURCES,
                ),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_policy_cash_val_obs_policy",
                "policy_id",
                "policy",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("policy_cash_val_amount_nonneg", "amount >= 0"),
                check("policy_cash_val_recorded_nonneg", "recorded_at >= 0"),
            ],
        }
    }

    fn vehicle_odometer_table() -> Table {
        Table {
            id: 33,
            name: "vehicle_odometer".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "vehicle_odometer_id"),
                col(2, "vehicle_id", ColumnType::Int64),
                col(3, "miles", ColumnType::Int64),
                col(4, "as_of", ColumnType::Date),
                col(5, "recorded_at", ColumnType::Int64),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_vehicle_odometer_vehicle",
                "vehicle_id",
                "vehicle",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("vehicle_odometer_miles_nonneg", "miles >= 0"),
                check("vehicle_odometer_recorded_nonneg", "recorded_at >= 0"),
            ],
        }
    }

    fn vehicle_value_observation_table() -> Table {
        Table {
            id: 34,
            name: "vehicle_value_observation".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "vehicle_value_observation_id"),
                col(2, "vehicle_id", ColumnType::Int64),
                nullable_col(3, "amount", ColumnType::Int64),
                col(4, "as_of", ColumnType::Date),
                col(5, "recorded_at", ColumnType::Int64),
                with_enum(
                    with_default(col(6, "source", ColumnType::Text), Value::from("manual")),
                    OBSERVATION_SOURCES,
                ),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_vehicle_value_obs_vehicle",
                "vehicle_id",
                "vehicle",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("vehicle_value_amount_nonneg", "amount >= 0"),
                check("vehicle_value_recorded_nonneg", "recorded_at >= 0"),
            ],
        }
    }

    fn vehicle_warranty_table() -> Table {
        Table {
            id: 35,
            name: "vehicle_warranty".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "vehicle_warranty_id"),
                col(2, "vehicle_id", ColumnType::Int64),
                col(3, "name", ColumnType::Text),
                nullable_col(4, "end_date", ColumnType::Date),
                nullable_col(5, "mileage_cap", ColumnType::Int64),
                nullable_col(6, "notes", ColumnType::Text),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_vehicle_warranty_vehicle",
                "vehicle_id",
                "vehicle",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("vehicle_warranty_name_nonempty", "name != ''"),
                check("vehicle_warranty_cap_nonneg", "mileage_cap >= 0"),
            ],
        }
    }

    fn policy_vehicle_link_table() -> Table {
        Table {
            id: 36,
            name: "policy_vehicle_link".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "policy_vehicle_link_id"),
                col(2, "policy_id", ColumnType::Int64),
                col(3, "vehicle_id", ColumnType::Int64),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict("fk_policy_vehicle_link_policy", "policy_id", "policy", "id"),
                fk_restrict("fk_policy_vehicle_link_vehicle", "vehicle_id", "vehicle", "id"),
            ],
            unique_constraints: vec![unique(
                "uq_policy_vehicle_link",
                &["policy_id", "vehicle_id"],
            )],
            check_constraints: vec![check(
                "policy_vehicle_link_pos",
                "policy_id > 0 AND vehicle_id > 0",
            )],
        }
    }

    fn card_extras_table() -> Table {
        let mut account_id = col(1, "account_id", ColumnType::Int64);
        account_id.primary_key = true;
        Table {
            id: 37,
            name: "card_extras".to_string(),
            columns: vec![
                account_id,
                secret_col(2, "full_number", ColumnType::Text, true),
                secret_col(3, "expiration", ColumnType::Text, true),
                secret_col(4, "cvv", ColumnType::Text, true),
                secret_col(5, "pin", ColumnType::Text, true),
                nullable_col(6, "network", ColumnType::Text),
                nullable_col(7, "product", ColumnType::Text),
                nullable_col(8, "annual_fee_due_on", ColumnType::Date),
                nullable_col(9, "promo_apr_ends_on", ColumnType::Date),
                nullable_col(10, "payoff_payment_amount", ColumnType::Int64),
                with_enum(
                    nullable_col(11, "payoff_cadence", ColumnType::Text),
                    CADENCE_NAMES,
                ),
                nullable_col(12, "payoff_target_date", ColumnType::Date),
                with_enum(
                    with_default(
                        col(13, "signup_bonus_status", ColumnType::Text),
                        Value::from("not_applicable"),
                    ),
                    SIGNUP_BONUS_STATUSES,
                ),
                nullable_col(14, "signup_bonus_spend_required", ColumnType::Int64),
                nullable_col(15, "signup_bonus_spend_so_far", ColumnType::Int64),
                nullable_col(16, "signup_bonus_deadline", ColumnType::Date),
                nullable_col(17, "signup_bonus_reward_text", ColumnType::Text),
                nullable_col(18, "autopay_day", ColumnType::Int64),
                nullable_col(19, "debit_draws_from_account_id", ColumnType::Int64),
            ],
            primary_key: vec!["account_id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict("fk_card_extras_account", "account_id", "account", "id"),
                fk_restrict(
                    "fk_card_extras_debit_draws",
                    "debit_draws_from_account_id",
                    "account",
                    "id",
                ),
            ],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("card_extras_account_pos", "account_id > 0"),
                check("card_extras_payoff_nonneg", "payoff_payment_amount >= 0"),
                check(
                    "card_extras_bonus_req_nonneg",
                    "signup_bonus_spend_required >= 0",
                ),
                check(
                    "card_extras_bonus_sofar_nonneg",
                    "signup_bonus_spend_so_far >= 0",
                ),
                check(
                    "card_extras_autopay_day_range",
                    "autopay_day >= 1 AND autopay_day <= 31",
                ),
            ],
        }
    }

    fn card_prior_product_table() -> Table {
        Table {
            id: 38,
            name: "card_prior_product".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "card_prior_product_id"),
                col(2, "account_id", ColumnType::Int64),
                col(3, "changed_on", ColumnType::Date),
                col(4, "prior_name", ColumnType::Text),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_card_prior_product_account",
                "account_id",
                "account",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("card_prior_product_account_pos", "account_id > 0"),
                check("card_prior_product_name_nonempty", "prior_name != ''"),
            ],
        }
    }

    fn card_authorized_user_table() -> Table {
        Table {
            id: 39,
            name: "card_authorized_user".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "card_authorized_user_id"),
                col(2, "account_id", ColumnType::Int64),
                col(3, "person_id", ColumnType::Int64),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict("fk_card_auth_user_account", "account_id", "account", "id"),
                fk_restrict("fk_card_auth_user_person", "person_id", "person", "id"),
            ],
            unique_constraints: vec![unique(
                "uq_card_authorized_user_pair",
                &["account_id", "person_id"],
            )],
            check_constraints: vec![check("card_auth_user_account_pos", "account_id > 0")],
        }
    }

    fn card_reward_rule_table() -> Table {
        Table {
            id: 40,
            name: "card_reward_rule".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "card_reward_rule_id"),
                col(2, "account_id", ColumnType::Int64),
                col(3, "category", ColumnType::Text),
                col(4, "rate_bps", ColumnType::Int64),
                nullable_col(5, "cap_amount", ColumnType::Int64),
                nullable_col(6, "ends_on", ColumnType::Date),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_card_reward_rule_account",
                "account_id",
                "account",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("card_reward_rule_cat_nonempty", "category != ''"),
                check("card_reward_rule_rate_nonneg", "rate_bps >= 0"),
                check("card_reward_rule_cap_nonneg", "cap_amount >= 0"),
            ],
        }
    }

    fn cash_account_extras_table() -> Table {
        let mut account_id = col(1, "account_id", ColumnType::Int64);
        account_id.primary_key = true;
        Table {
            id: 41,
            name: "cash_account_extras".to_string(),
            columns: vec![
                account_id,
                nullable_col(2, "apy_bps", ColumnType::Int64),
                secret_col(3, "account_number", ColumnType::Text, true),
                nullable_col(4, "routing_number", ColumnType::Text),
                secret_col(5, "member_number", ColumnType::Text, true),
                nullable_col(6, "min_balance_waive_fee", ColumnType::Int64),
                nullable_col(7, "monthly_fee", ColumnType::Int64),
                nullable_col(8, "fee_waived_when", ColumnType::Text),
                nullable_col(9, "direct_deposit_req", ColumnType::Text),
                nullable_col(10, "overdraft_limit", ColumnType::Int64),
                nullable_col(11, "promo_text", ColumnType::Text),
                nullable_col(12, "promo_ends_on", ColumnType::Date),
                nullable_col(13, "atm_rebate", ColumnType::Text),
            ],
            primary_key: vec!["account_id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_cash_extras_account",
                "account_id",
                "account",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("cash_extras_account_pos", "account_id > 0"),
                check("cash_extras_apy_nonneg", "apy_bps >= 0"),
                check("cash_extras_min_bal_nonneg", "min_balance_waive_fee >= 0"),
                check("cash_extras_monthly_fee_nonneg", "monthly_fee >= 0"),
                check("cash_extras_overdraft_nonneg", "overdraft_limit >= 0"),
            ],
        }
    }

    fn service_table() -> Table {
        Table {
            id: 42,
            name: "service".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "service_id"),
                col(2, "name", ColumnType::Text),
                col(3, "provider_name", ColumnType::Text),
                nullable_col(4, "institution_id", ColumnType::Int64),
                secret_col(5, "account_number", ColumnType::Text, true),
                nullable_col(6, "last4", ColumnType::Text),
                nullable_col(7, "login_id", ColumnType::Int64),
                nullable_col(8, "service_address", ColumnType::Text),
                nullable_col(9, "property_id", ColumnType::Int64),
                nullable_col(10, "started_on", ColumnType::Date),
                nullable_col(11, "rate_text", ColumnType::Text),
                nullable_col(12, "rate_detail", ColumnType::Text),
                nullable_col(13, "rate_numeric_bps", ColumnType::Int64),
                nullable_col(14, "rate_lock_ends_on", ColumnType::Date),
                with_default(col(15, "autopay", ColumnType::Bool), Value::from(false)),
                nullable_col(16, "pay_from_account_id", ColumnType::Int64),
                nullable_col(17, "autopay_day", ColumnType::Int64),
                nullable_col(18, "prepaid_through", ColumnType::Date),
                nullable_col(19, "url", ColumnType::Text),
                nullable_col(20, "notes", ColumnType::Text),
                with_default(col(21, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: vec![bitmap_index("idx_service_last4", "last4")],
            foreign_keys: vec![
                fk_restrict("fk_service_institution", "institution_id", "institution", "id"),
                fk_restrict("fk_service_login", "login_id", "login", "id"),
                fk_restrict("fk_service_property", "property_id", "property", "id"),
                fk_restrict("fk_service_pay_from", "pay_from_account_id", "account", "id"),
            ],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("service_name_nonempty", "name != ''"),
                check("service_provider_nonempty", "provider_name != ''"),
                check("service_rate_bps_nonneg", "rate_numeric_bps >= 0"),
                check(
                    "service_autopay_day_range",
                    "autopay_day >= 1 AND autopay_day <= 31",
                ),
                check("service_version_pos", "version >= 1"),
            ],
        }
    }

    fn budget_line_table() -> Table {
        Table {
            id: 43,
            name: "budget_line".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "budget_line_id"),
                col(2, "name", ColumnType::Text),
                col(3, "amount", ColumnType::Int64),
                with_enum(col(4, "amount_kind", ColumnType::Text), BUDGET_AMOUNT_KINDS),
                with_enum(col(5, "cadence", ColumnType::Text), BUDGET_CADENCE_NAMES),
                nullable_col(6, "times_per_year", ColumnType::Int64),
                with_enum(
                    nullable_col(7, "due_rule_kind", ColumnType::Text),
                    BUDGET_DUE_RULE_KINDS,
                ),
                nullable_col(8, "due_day", ColumnType::Int64),
                nullable_col(9, "due_date", ColumnType::Date),
                nullable_col(10, "pay_from_account_id", ColumnType::Int64),
                with_default(col(11, "autopay", ColumnType::Bool), Value::from(false)),
                nullable_col(12, "url", ColumnType::Text),
                col(13, "category", ColumnType::Text),
                with_enum(nullable_col(14, "tag", ColumnType::Text), BUDGET_LINE_TAGS),
                with_default(col(15, "included", ColumnType::Bool), Value::from(true)),
                nullable_col(16, "prepaid_through", ColumnType::Date),
                with_enum(
                    nullable_col(17, "link_kind", ColumnType::Text),
                    BUDGET_LINK_KINDS,
                ),
                nullable_col(18, "linked_account_id", ColumnType::Int64),
                nullable_col(19, "linked_property_id", ColumnType::Int64),
                nullable_col(20, "linked_service_id", ColumnType::Int64),
                nullable_col(21, "linked_tax_year", ColumnType::Int64),
                nullable_col(22, "notes", ColumnType::Text),
                with_default(col(23, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict(
                    "fk_budget_line_pay_from",
                    "pay_from_account_id",
                    "account",
                    "id",
                ),
                fk_restrict(
                    "fk_budget_line_account",
                    "linked_account_id",
                    "account",
                    "id",
                ),
                fk_restrict(
                    "fk_budget_line_property",
                    "linked_property_id",
                    "property",
                    "id",
                ),
                fk_restrict(
                    "fk_budget_line_service",
                    "linked_service_id",
                    "service",
                    "id",
                ),
            ],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("budget_line_name_nonempty", "name != ''"),
                check("budget_line_amount_nonneg", "amount >= 0"),
                check("budget_line_tpy_pos", "times_per_year >= 1"),
                check(
                    "budget_line_due_day_range",
                    "due_day >= 1 AND due_day <= 31",
                ),
                check("budget_line_cat_nonempty", "category != ''"),
                check("budget_line_version_pos", "version >= 1"),
            ],
        }
    }

    fn budget_line_policy_table() -> Table {
        Table {
            id: 44,
            name: "budget_line_policy".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "budget_line_policy_id"),
                col(2, "budget_line_id", ColumnType::Int64),
                col(3, "policy_id", ColumnType::Int64),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict(
                    "fk_blp_budget_line",
                    "budget_line_id",
                    "budget_line",
                    "id",
                ),
                fk_restrict("fk_blp_policy", "policy_id", "policy", "id"),
            ],
            unique_constraints: vec![unique(
                "uq_budget_line_policy_pair",
                &["budget_line_id", "policy_id"],
            )],
            check_constraints: vec![
                check("blp_line_pos", "budget_line_id > 0"),
                check("blp_policy_pos", "policy_id > 0"),
            ],
        }
    }

    fn employment_table() -> Table {
        Table {
            id: 45,
            name: "employment".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "employment_id"),
                col(2, "person_id", ColumnType::Int64),
                col(3, "employer_name", ColumnType::Text),
                nullable_col(4, "job_title", ColumnType::Text),
                col(5, "hired_on", ColumnType::Date),
                nullable_col(6, "ended_on", ColumnType::Date),
                nullable_col(7, "work_phone", ColumnType::Text),
                nullable_col(8, "work_address", ColumnType::Text),
                col(9, "pay_amount", ColumnType::Int64),
                with_enum(col(10, "pay_cadence", ColumnType::Text), BUDGET_CADENCE_NAMES),
                nullable_col(11, "pay_times_per_year", ColumnType::Int64),
                with_enum(col(12, "pay_basis", ColumnType::Text), PAY_BASIS_KINDS),
                with_default(col(13, "included", ColumnType::Bool), Value::from(true)),
                nullable_col(14, "payroll_url", ColumnType::Text),
                nullable_col(15, "retirement_plan_url", ColumnType::Text),
                nullable_col(16, "employee_deferral_bps", ColumnType::Int64),
                nullable_col(17, "retirement_account_id", ColumnType::Int64),
                nullable_col(18, "match_description", ColumnType::Text),
                nullable_col(19, "match_percent_bps", ColumnType::Int64),
                nullable_col(20, "annual_match_cap", ColumnType::Int64),
                nullable_col(21, "notes", ColumnType::Text),
                with_default(col(22, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict("fk_employment_person", "person_id", "person", "id"),
                fk_restrict(
                    "fk_employment_ret_account",
                    "retirement_account_id",
                    "account",
                    "id",
                ),
            ],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("employment_employer_nonempty", "employer_name != ''"),
                check("employment_pay_nonneg", "pay_amount >= 0"),
                check("employment_tpy_pos", "pay_times_per_year >= 1"),
                check(
                    "employment_deferral_range",
                    "employee_deferral_bps >= 0 AND employee_deferral_bps <= 10000",
                ),
                check("employment_match_pct_nonneg", "match_percent_bps >= 0"),
                check("employment_match_cap_nonneg", "annual_match_cap >= 0"),
                check("employment_version_pos", "version >= 1"),
            ],
        }
    }

    fn payroll_split_table() -> Table {
        Table {
            id: 46,
            name: "payroll_split".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "payroll_split_id"),
                col(2, "employment_id", ColumnType::Int64),
                col(3, "position", ColumnType::Int64),
                col(4, "account_id", ColumnType::Int64),
                with_enum(col(5, "split_kind", ColumnType::Text), PAYROLL_SPLIT_KINDS),
                nullable_col(6, "amount_or_bps", ColumnType::Int64),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict(
                    "fk_payroll_split_employment",
                    "employment_id",
                    "employment",
                    "id",
                ),
                fk_restrict("fk_payroll_split_account", "account_id", "account", "id"),
            ],
            unique_constraints: vec![unique(
                "uq_payroll_split_order",
                &["employment_id", "position"],
            )],
            check_constraints: vec![
                check("payroll_split_pos_nonneg", "position >= 0"),
                check("payroll_split_amt_nonneg", "amount_or_bps >= 0"),
            ],
        }
    }

    fn income_line_table() -> Table {
        Table {
            id: 47,
            name: "income_line".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "income_line_id"),
                col(2, "name", ColumnType::Text),
                nullable_col(3, "person_id", ColumnType::Int64),
                col(4, "amount", ColumnType::Int64),
                with_enum(col(5, "cadence", ColumnType::Text), BUDGET_CADENCE_NAMES),
                nullable_col(6, "times_per_year", ColumnType::Int64),
                with_default(col(7, "included", ColumnType::Bool), Value::from(true)),
                nullable_col(8, "notes", ColumnType::Text),
                with_default(col(9, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_income_line_person",
                "person_id",
                "person",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("income_line_name_nonempty", "name != ''"),
                check("income_line_amount_nonneg", "amount >= 0"),
                check("income_line_tpy_pos", "times_per_year >= 1"),
                check("income_line_version_pos", "version >= 1"),
            ],
        }
    }

    fn budget_settings_table() -> Table {
        let mut id = col(1, "id", ColumnType::Int64);
        id.primary_key = true;
        Table {
            id: 48,
            name: "budget_settings".to_string(),
            columns: vec![
                id,
                nullable_col(2, "stated_annual_after_tax_income", ColumnType::Int64),
                with_default(col(3, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: Vec::new(),
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("budget_settings_singleton", "id = 1"),
                check(
                    "budget_settings_income_nonneg",
                    "stated_annual_after_tax_income >= 0",
                ),
                check("budget_settings_version_pos", "version >= 1"),
            ],
        }
    }

    fn contribution_limit_table() -> Table {
        Table {
            id: 49,
            name: "contribution_limit".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "contribution_limit_id"),
                col(2, "person_id", ColumnType::Int64),
                col(3, "subtype_id", ColumnType::Int64),
                col(4, "tax_year", ColumnType::Int64),
                col(5, "limit_amount", ColumnType::Int64),
                nullable_col(6, "note", ColumnType::Text),
                with_default(col(7, "seeded", ColumnType::Bool), Value::from(false)),
                with_default(col(8, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict("fk_contrib_limit_person", "person_id", "person", "id"),
                fk_restrict(
                    "fk_contrib_limit_subtype",
                    "subtype_id",
                    "account_subtype",
                    "id",
                ),
            ],
            unique_constraints: vec![unique(
                "uq_contribution_limit_key",
                &["person_id", "subtype_id", "tax_year"],
            )],
            check_constraints: vec![
                check(
                    "contrib_limit_year_range",
                    "tax_year >= 1900 AND tax_year <= 2200",
                ),
                check("contrib_limit_amount_nonneg", "limit_amount >= 0"),
                check("contrib_limit_version_pos", "version >= 1"),
            ],
        }
    }

    fn contribution_entry_table() -> Table {
        Table {
            id: 50,
            name: "contribution_entry".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "contribution_entry_id"),
                col(2, "account_id", ColumnType::Int64),
                col(3, "contributed_on", ColumnType::Date),
                col(4, "tax_year", ColumnType::Int64),
                col(5, "amount", ColumnType::Int64),
                with_enum(col(6, "source", ColumnType::Text), CONTRIBUTION_SOURCES),
                nullable_col(7, "notes", ColumnType::Text),
                with_default(col(8, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_contrib_entry_account",
                "account_id",
                "account",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check(
                    "contrib_entry_year_range",
                    "tax_year >= 1900 AND tax_year <= 2200",
                ),
                check("contrib_entry_amount_pos", "amount > 0"),
                check("contrib_entry_version_pos", "version >= 1"),
            ],
        }
    }

    fn contribution_starter_notice_table() -> Table {
        let mut tax_year = col(1, "tax_year", ColumnType::Int64);
        tax_year.primary_key = true;
        Table {
            id: 51,
            name: "contribution_starter_notice".to_string(),
            columns: vec![
                tax_year,
                with_default(col(2, "acknowledged", ColumnType::Bool), Value::from(false)),
            ],
            primary_key: vec!["tax_year".to_string()],
            indexes: Vec::new(),
            foreign_keys: Vec::new(),
            unique_constraints: Vec::new(),
            check_constraints: vec![check(
                "contrib_notice_year_range",
                "tax_year >= 1900 AND tax_year <= 2200",
            )],
        }
    }

    fn tax_year_table() -> Table {
        Table {
            id: 52,
            name: "tax_year".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "tax_year_id"),
                col(2, "year", ColumnType::Int64),
                nullable_col(3, "person_id", ColumnType::Int64),
                nullable_col(4, "label", ColumnType::Text),
                nullable_col(5, "notes", ColumnType::Text),
                with_default(col(6, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_tax_year_person",
                "person_id",
                "person",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("tax_year_range", "year >= 1900 AND year <= 2200"),
                check("tax_year_version_pos", "version >= 1"),
            ],
        }
    }

    fn tax_installment_table() -> Table {
        Table {
            id: 53,
            name: "tax_installment".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "tax_installment_id"),
                col(2, "tax_year_id", ColumnType::Int64),
                col(3, "period_label", ColumnType::Text),
                col(4, "due_date", ColumnType::Date),
                nullable_col(5, "amount_due", ColumnType::Int64),
                nullable_col(6, "notes", ColumnType::Text),
                with_default(col(7, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_tax_installment_year",
                "tax_year_id",
                "tax_year",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("tax_inst_label_nonempty", "period_label != ''"),
                check("tax_inst_due_nonneg", "amount_due >= 0"),
                check("tax_inst_version_pos", "version >= 1"),
            ],
        }
    }

    fn tax_payment_table() -> Table {
        Table {
            id: 54,
            name: "tax_payment".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "tax_payment_id"),
                col(2, "tax_year_id", ColumnType::Int64),
                nullable_col(3, "installment_id", ColumnType::Int64),
                col(4, "paid_on", ColumnType::Date),
                col(5, "amount", ColumnType::Int64),
                with_default(col(6, "processor_fee", ColumnType::Int64), Value::from(0)),
                nullable_col(7, "method_account_id", ColumnType::Int64),
                nullable_col(8, "processor_name", ColumnType::Text),
                nullable_col(9, "site_url", ColumnType::Text),
                secret_col(10, "confirmation_number", ColumnType::Text, true),
                secret_col(11, "eft_number", ColumnType::Text, true),
                nullable_col(12, "notes", ColumnType::Text),
                with_default(col(13, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict("fk_tax_payment_year", "tax_year_id", "tax_year", "id"),
                fk_restrict(
                    "fk_tax_payment_installment",
                    "installment_id",
                    "tax_installment",
                    "id",
                ),
                fk_restrict(
                    "fk_tax_payment_account",
                    "method_account_id",
                    "account",
                    "id",
                ),
            ],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("tax_pay_amount_pos", "amount > 0"),
                check("tax_pay_fee_nonneg", "processor_fee >= 0"),
                check("tax_pay_version_pos", "version >= 1"),
            ],
        }
    }

    fn pinned_link_table() -> Table {
        Table {
            id: 55,
            name: "pinned_link".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "pinned_link_id"),
                col(2, "label", ColumnType::Text),
                col(3, "url", ColumnType::Text),
                nullable_col(4, "tax_year_id", ColumnType::Int64),
                nullable_col(5, "person_id", ColumnType::Int64),
                nullable_col(6, "notes", ColumnType::Text),
                with_default(col(7, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict("fk_pinned_link_tax_year", "tax_year_id", "tax_year", "id"),
                fk_restrict("fk_pinned_link_person", "person_id", "person", "id"),
            ],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("pinned_link_label_nonempty", "label != ''"),
                check("pinned_link_url_nonempty", "url != ''"),
                check("pinned_link_version_pos", "version >= 1"),
            ],
        }
    }

    fn loyalty_program_table() -> Table {
        Table {
            id: 56,
            name: "loyalty_program".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "loyalty_program_id"),
                col(2, "name", ColumnType::Text),
                with_enum(col(3, "kind", ColumnType::Text), LOYALTY_PROGRAM_KINDS),
                col(4, "unit", ColumnType::Text),
                nullable_col(5, "expiration_policy", ColumnType::Text),
                nullable_col(6, "next_expiration_on", ColumnType::Date),
                nullable_col(7, "next_expiration_amount", ColumnType::Int64),
                nullable_col(8, "login_id", ColumnType::Int64),
                nullable_col(9, "last_checked", ColumnType::Date),
                nullable_col(10, "notes", ColumnType::Text),
                with_default(col(11, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict("fk_loyalty_login", "login_id", "login", "id")],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("loyalty_name_nonempty", "name != ''"),
                check("loyalty_unit_nonempty", "unit != ''"),
                check("loyalty_next_exp_nonneg", "next_expiration_amount >= 0"),
                check("loyalty_version_pos", "version >= 1"),
            ],
        }
    }

    fn loyalty_program_owner_table() -> Table {
        Table {
            id: 57,
            name: "loyalty_program_owner".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "loyalty_program_owner_id"),
                col(2, "program_id", ColumnType::Int64),
                col(3, "person_id", ColumnType::Int64),
                col(4, "position", ColumnType::Int64),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict(
                    "fk_loyalty_owner_program",
                    "program_id",
                    "loyalty_program",
                    "id",
                ),
                fk_restrict("fk_loyalty_owner_person", "person_id", "person", "id"),
            ],
            unique_constraints: vec![unique(
                "uq_loyalty_owner_pair",
                &["program_id", "person_id"],
            )],
            check_constraints: vec![check("loyalty_owner_pos_nonneg", "position >= 0")],
        }
    }

    fn loyalty_card_link_table() -> Table {
        Table {
            id: 58,
            name: "loyalty_card_link".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "loyalty_card_link_id"),
                col(2, "program_id", ColumnType::Int64),
                col(3, "account_id", ColumnType::Int64),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict(
                    "fk_loyalty_card_program",
                    "program_id",
                    "loyalty_program",
                    "id",
                ),
                fk_restrict("fk_loyalty_card_account", "account_id", "account", "id"),
            ],
            unique_constraints: vec![unique("uq_loyalty_card_account", &["account_id"])],
            check_constraints: vec![
                check("loyalty_card_prog_pos", "program_id > 0"),
                check("loyalty_card_acc_pos", "account_id > 0"),
            ],
        }
    }

    fn loyalty_observation_table() -> Table {
        Table {
            id: 59,
            name: "loyalty_observation".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "loyalty_observation_id"),
                col(2, "program_id", ColumnType::Int64),
                nullable_col(3, "balance", ColumnType::Int64),
                col(4, "as_of", ColumnType::Date),
                col(5, "recorded_at", ColumnType::Int64),
                with_enum(col(6, "source", ColumnType::Text), OBSERVATION_SOURCES),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_loyalty_obs_program",
                "program_id",
                "loyalty_program",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("loyalty_obs_bal_nonneg", "balance >= 0"),
                check("loyalty_obs_recorded_nonneg", "recorded_at >= 0"),
            ],
        }
    }

    fn loyalty_activity_table() -> Table {
        Table {
            id: 60,
            name: "loyalty_activity".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "loyalty_activity_id"),
                col(2, "program_id", ColumnType::Int64),
                col(3, "activity_on", ColumnType::Date),
                with_enum(col(4, "kind", ColumnType::Text), LOYALTY_ACTIVITY_KINDS),
                col(5, "delta_points", ColumnType::Int64),
                nullable_col(6, "counterparty_program_id", ColumnType::Int64),
                nullable_col(7, "notes", ColumnType::Text),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict(
                    "fk_loyalty_act_program",
                    "program_id",
                    "loyalty_program",
                    "id",
                ),
                fk_restrict(
                    "fk_loyalty_act_counterparty",
                    "counterparty_program_id",
                    "loyalty_program",
                    "id",
                ),
            ],
            unique_constraints: Vec::new(),
            check_constraints: vec![check("loyalty_act_prog_pos", "program_id > 0")],
        }
    }

    fn identity_document_table() -> Table {
        Table {
            id: 61,
            name: "identity_document".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "identity_document_id"),
                col(2, "person_id", ColumnType::Int64),
                col(3, "doc_type", ColumnType::Text),
                nullable_col(4, "issuing_region", ColumnType::Text),
                secret_col(5, "document_number", ColumnType::Text, true),
                nullable_col(6, "last4", ColumnType::Text),
                nullable_col(7, "license_class", ColumnType::Text),
                nullable_col(8, "endorsements", ColumnType::Text),
                nullable_col(9, "restrictions", ColumnType::Text),
                nullable_col(10, "issued_on", ColumnType::Date),
                nullable_col(11, "expires_on", ColumnType::Date),
                nullable_col(12, "name_on_document", ColumnType::Text),
                nullable_col(13, "notes", ColumnType::Text),
                with_default(col(14, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: vec![bitmap_index("idx_identity_doc_last4", "last4")],
            foreign_keys: vec![fk_restrict(
                "fk_identity_doc_person",
                "person_id",
                "person",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("identity_doc_type_nonempty", "doc_type != ''"),
                check("identity_doc_version_pos", "version >= 1"),
            ],
        }
    }

    fn credit_score_table() -> Table {
        Table {
            id: 62,
            name: "credit_score".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "credit_score_id"),
                col(2, "person_id", ColumnType::Int64),
                col(3, "bureau", ColumnType::Text),
                col(4, "score", ColumnType::Int64),
                col(5, "recorded_on", ColumnType::Date),
                nullable_col(6, "notes", ColumnType::Text),
                with_default(col(7, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_credit_score_person",
                "person_id",
                "person",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("credit_score_bureau_nonempty", "bureau != ''"),
                check("credit_score_pos", "score > 0"),
                check("credit_score_version_pos", "version >= 1"),
            ],
        }
    }

    fn agenda_settings_table() -> Table {
        let mut id = col(1, "id", ColumnType::Int64);
        id.primary_key = true;
        Table {
            id: 63,
            name: "agenda_settings".to_string(),
            columns: vec![
                id,
                with_default(
                    col(2, "document_expiry_days", ColumnType::Int64),
                    Value::from(180),
                ),
                with_default(
                    col(3, "policy_renewal_days", ColumnType::Int64),
                    Value::from(45),
                ),
                with_default(col(4, "warranty_days", ColumnType::Int64), Value::from(60)),
                with_default(
                    col(5, "warranty_miles", ColumnType::Int64),
                    Value::from(1000),
                ),
                with_default(
                    col(6, "promo_rate_days", ColumnType::Int64),
                    Value::from(45),
                ),
                with_default(
                    col(7, "signup_bonus_days", ColumnType::Int64),
                    Value::from(45),
                ),
                with_default(
                    col(8, "annual_fee_days", ColumnType::Int64),
                    Value::from(45),
                ),
                with_default(
                    col(9, "tax_installment_days", ColumnType::Int64),
                    Value::from(21),
                ),
                with_default(
                    col(10, "rate_lock_days", ColumnType::Int64),
                    Value::from(60),
                ),
                with_default(
                    col(11, "manual_premium_days", ColumnType::Int64),
                    Value::from(21),
                ),
                with_default(
                    col(12, "notifications_enabled", ColumnType::Bool),
                    Value::from(true),
                ),
                with_default(col(13, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: Vec::new(),
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("agenda_settings_singleton", "id = 1"),
                check(
                    "agenda_settings_lead_times_nonneg",
                    "document_expiry_days >= 0 AND policy_renewal_days >= 0 AND warranty_days >= 0 AND warranty_miles >= 0 AND promo_rate_days >= 0 AND signup_bonus_days >= 0 AND annual_fee_days >= 0 AND tax_installment_days >= 0 AND rate_lock_days >= 0 AND manual_premium_days >= 0",
                ),
                check("agenda_settings_version_pos", "version >= 1"),
            ],
        }
    }

    fn custom_column_def_table() -> Table {
        Table {
            id: 64,
            name: "custom_column_def".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "custom_column_def_id"),
                col(2, "register", ColumnType::Text),
                col(3, "name", ColumnType::Text),
                with_enum(col(4, "col_type", ColumnType::Text), CUSTOM_COLUMN_TYPES),
                with_default(col(5, "sort_order", ColumnType::Int64), Value::from(0)),
                with_default(col(6, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: Vec::new(),
            unique_constraints: vec![unique(
                "uq_custom_col_def_reg_name",
                &["register", "name"],
            )],
            check_constraints: vec![
                check("custom_col_def_reg_nonempty", "register != ''"),
                check("custom_col_def_name_nonempty", "name != ''"),
                check("custom_col_def_sort_nonneg", "sort_order >= 0"),
                check("custom_col_def_version_pos", "version >= 1"),
            ],
        }
    }

    fn custom_column_value_table() -> Table {
        Table {
            id: 65,
            name: "custom_column_value".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "custom_column_value_id"),
                col(2, "column_def_id", ColumnType::Int64),
                col(3, "record_id", ColumnType::Int64),
                nullable_col(4, "value_text", ColumnType::Text),
                with_default(col(5, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_custom_col_val_def",
                "column_def_id",
                "custom_column_def",
                "id",
            )],
            unique_constraints: vec![unique(
                "uq_custom_col_val_cell",
                &["column_def_id", "record_id"],
            )],
            check_constraints: vec![
                check("custom_col_val_record_pos", "record_id > 0"),
                check("custom_col_val_version_pos", "version >= 1"),
            ],
        }
    }

    fn attachment_meta_table() -> Table {
        Table {
            id: 66,
            name: "attachment_meta".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "attachment_meta_id"),
                col(2, "record_table", ColumnType::Text),
                col(3, "record_id", ColumnType::Int64),
                col(4, "filename", ColumnType::Text),
                col(5, "mime_type", ColumnType::Text),
                col(6, "byte_len", ColumnType::Int64),
                col(7, "created_at", ColumnType::Int64),
                nullable_col(8, "notes", ColumnType::Text),
                with_default(col(9, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: Vec::new(),
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("att_meta_table_nonempty", "record_table != ''"),
                check("att_meta_record_pos", "record_id > 0"),
                check("att_meta_filename_nonempty", "filename != ''"),
                check("att_meta_mime_nonempty", "mime_type != ''"),
                check("att_meta_byte_len_nonneg", "byte_len >= 0"),
                check("att_meta_created_nonneg", "created_at >= 0"),
                check("att_meta_version_pos", "version >= 1"),
            ],
        }
    }

    fn attachment_blob_table() -> Table {
        let mut attachment_id = col(1, "attachment_id", ColumnType::Int64);
        attachment_id.primary_key = true;
        Table {
            id: 67,
            name: "attachment_blob".to_string(),
            columns: vec![attachment_id, col(2, "bytes", ColumnType::Bytes)],
            primary_key: vec!["attachment_id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_attachment_blob_meta",
                "attachment_id",
                "attachment_meta",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![check("att_blob_id_pos", "attachment_id > 0")],
        }
    }

    fn import_report_table() -> Table {
        Table {
            id: 68,
            name: "import_report".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "import_report_id"),
                col(2, "source_file_name", ColumnType::Text),
                col(3, "imported_at", ColumnType::Int64),
                col(4, "rows_imported", ColumnType::Int64),
                col(5, "rows_skipped", ColumnType::Int64),
                with_default(
                    col(6, "unallocated_json", ColumnType::Text),
                    Value::from("[]"),
                ),
                with_default(col(7, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: Vec::new(),
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("import_report_source_nonempty", "source_file_name != ''"),
                check("import_report_time_nonneg", "imported_at >= 0"),
                check(
                    "import_report_counts_nonneg",
                    "rows_imported >= 0 AND rows_skipped >= 0",
                ),
                check("import_report_version_pos", "version >= 1"),
            ],
        }
    }

    fn attachment_chunk_table() -> Table {
        let mut chunk_id = col(1, "chunk_id", ColumnType::Text);
        chunk_id.primary_key = true;
        chunk_id.default = Some(DefaultKind::Uuid);

        let mut columns = vec![
            chunk_id,
            col(2, "attachment_id", ColumnType::Int64),
            col(3, "chunk_index", ColumnType::Int64),
        ];
        for i in 0..32u32 {
            columns.push(nullable_col(4 + i, &format!("p{i}"), ColumnType::Bytes));
        }

        Table {
            id: 69,
            name: "attachment_chunk".to_string(),
            columns,
            primary_key: vec!["chunk_id".to_string()],
            indexes: vec![bitmap_index("idx_attachment_chunk_att_id", "attachment_id")],
            foreign_keys: vec![fk_restrict(
                "fk_attachment_chunk_meta",
                "attachment_id",
                "attachment_meta",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("att_chunk_att_id_pos", "attachment_id > 0"),
                check("att_chunk_index_nonneg", "chunk_index >= 0"),
            ],
        }
    }

    fn audit_log_table() -> Table {
        Table {
            id: 70,
            name: "audit_log".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "audit_log_id"),
                col(2, "recorded_at", ColumnType::Text),
                nullable_col(3, "actor_token_id", ColumnType::Text),
                nullable_col(4, "mcp_session_id", ColumnType::Text),
                col(5, "tool_name", ColumnType::Text),
                col(6, "entity_table", ColumnType::Text),
                nullable_col(7, "record_id", ColumnType::Text),
                with_enum(col(8, "action", ColumnType::Text), AUDIT_ACTIONS),
                col(9, "summary", ColumnType::Text),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: Vec::new(),
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("audit_log_recorded_at_nonempty", "recorded_at != ''"),
                check("audit_log_tool_name_nonempty", "tool_name != ''"),
                check("audit_log_entity_table_nonempty", "entity_table != ''"),
                check("audit_log_summary_nonempty", "summary != ''"),
            ],
        }
    }

    fn signup_bonus_table() -> Table {
        Table {
            id: 71,
            name: "signup_bonus".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "signup_bonus_id"),
                col(2, "account_id", ColumnType::Int64),
                col(3, "title", ColumnType::Text),
                with_default(
                    with_enum(
                        col(4, "status", ColumnType::Text),
                        SIGNUP_BONUS_OFFER_STATUSES,
                    ),
                    Value::from("active"),
                ),
                col(5, "started_on", ColumnType::Date),
                nullable_col(6, "window_days", ColumnType::Int64),
                nullable_col(7, "deadline_on", ColumnType::Date),
                with_enum(
                    col(8, "reward_kind", ColumnType::Text),
                    SIGNUP_BONUS_REWARD_KINDS,
                ),
                nullable_col(9, "reward_cash_minor", ColumnType::Int64),
                nullable_col(10, "reward_currency", ColumnType::Text),
                nullable_col(11, "reward_points", ColumnType::Int64),
                nullable_col(12, "reward_unit", ColumnType::Text),
                nullable_col(13, "reward_text", ColumnType::Text),
                nullable_col(14, "received_on", ColumnType::Date),
                nullable_col(15, "notes", ColumnType::Text),
                with_default(col(16, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict("fk_signup_bonus_account", "account_id", "account", "id"),
                fk_restrict(
                    "fk_signup_bonus_reward_currency",
                    "reward_currency",
                    "currency",
                    "code",
                ),
            ],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("signup_bonus_title_nonempty", "title != ''"),
                check("signup_bonus_window_days_pos", "window_days > 0"),
                check("signup_bonus_reward_cash_nonneg", "reward_cash_minor >= 0"),
                check("signup_bonus_reward_points_nonneg", "reward_points >= 0"),
                check("signup_bonus_version_pos", "version >= 1"),
            ],
        }
    }

    fn signup_bonus_requirement_table() -> Table {
        Table {
            id: 72,
            name: "signup_bonus_requirement".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "signup_bonus_requirement_id"),
                col(2, "bonus_id", ColumnType::Int64),
                with_default(col(3, "sort_order", ColumnType::Int64), Value::from(0)),
                with_enum(
                    col(4, "kind", ColumnType::Text),
                    SIGNUP_BONUS_REQUIREMENT_KINDS,
                ),
                nullable_col(5, "label", ColumnType::Text),
                nullable_col(6, "target_amount_minor", ColumnType::Int64),
                with_default(
                    col(7, "current_amount_minor", ColumnType::Int64),
                    Value::from(0),
                ),
                nullable_col(8, "currency_code", ColumnType::Text),
                nullable_col(9, "target_count", ColumnType::Int64),
                with_default(col(10, "current_count", ColumnType::Int64), Value::from(0)),
                nullable_col(11, "unit_label", ColumnType::Text),
                nullable_col(12, "window_days", ColumnType::Int64),
                nullable_col(13, "deadline_on", ColumnType::Date),
                with_default(col(14, "completed", ColumnType::Bool), Value::from(false)),
                nullable_col(15, "notes", ColumnType::Text),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict(
                    "fk_signup_bonus_req_bonus",
                    "bonus_id",
                    "signup_bonus",
                    "id",
                ),
                fk_restrict(
                    "fk_signup_bonus_req_currency",
                    "currency_code",
                    "currency",
                    "code",
                ),
            ],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("signup_bonus_req_sort_nonneg", "sort_order >= 0"),
                check(
                    "signup_bonus_req_target_amt_nonneg",
                    "target_amount_minor >= 0",
                ),
                check(
                    "signup_bonus_req_cur_amt_nonneg",
                    "current_amount_minor >= 0",
                ),
                check("signup_bonus_req_target_cnt_nonneg", "target_count >= 0"),
                check("signup_bonus_req_cur_cnt_nonneg", "current_count >= 0"),
                check("signup_bonus_req_window_pos", "window_days > 0"),
            ],
        }
    }

    fn education_profile_table() -> Table {
        Table {
            id: 73,
            name: "education_profile".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "education_profile_id"),
                col(2, "person_id", ColumnType::Int64),
                col(3, "school_name", ColumnType::Text),
                nullable_col(4, "student_id", ColumnType::Text),
                nullable_col(5, "current_grade", ColumnType::Text),
                nullable_col(6, "portal_url", ColumnType::Text),
                nullable_col(7, "portal_username", ColumnType::Text),
                secret_col(8, "portal_password", ColumnType::Text, true),
                nullable_col(9, "grade_schedule_notes", ColumnType::Text),
                nullable_col(10, "notes", ColumnType::Text),
                with_default(col(11, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_edu_profile_person",
                "person_id",
                "person",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("edu_profile_school_nonempty", "school_name != ''"),
                check("edu_profile_version_pos", "version >= 1"),
            ],
        }
    }

    fn education_course_table() -> Table {
        Table {
            id: 74,
            name: "education_course".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "education_course_id"),
                col(2, "person_id", ColumnType::Int64),
                nullable_col(3, "profile_id", ColumnType::Int64),
                nullable_col(4, "grade_or_term", ColumnType::Text),
                nullable_col(5, "subject", ColumnType::Text),
                col(6, "course_name", ColumnType::Text),
                with_default(
                    with_enum(
                        col(7, "status", ColumnType::Text),
                        EDUCATION_COURSE_STATUSES,
                    ),
                    Value::from("planned"),
                ),
                nullable_col(8, "estimated_completion_on", ColumnType::Date),
                nullable_col(9, "completed_on", ColumnType::Date),
                nullable_col(10, "credits_bps", ColumnType::Int64),
                nullable_col(11, "grade_mark", ColumnType::Text),
                nullable_col(12, "notes", ColumnType::Text),
                with_default(col(13, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict("fk_edu_course_person", "person_id", "person", "id"),
                fk_restrict(
                    "fk_edu_course_profile",
                    "profile_id",
                    "education_profile",
                    "id",
                ),
            ],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("edu_course_name_nonempty", "course_name != ''"),
                check("edu_course_credits_nonneg", "credits_bps >= 0"),
                check("edu_course_version_pos", "version >= 1"),
            ],
        }
    }

    fn education_funding_table() -> Table {
        Table {
            id: 75,
            name: "education_funding".to_string(),
            columns: vec![
                pk_seq_col(1, "id", "education_funding_id"),
                col(2, "person_id", ColumnType::Int64),
                col(3, "recorded_on", ColumnType::Date),
                nullable_col(4, "academic_term", ColumnType::Text),
                with_enum(col(5, "kind", ColumnType::Text), EDUCATION_FUNDING_KINDS),
                col(6, "title", ColumnType::Text),
                nullable_col(7, "source_or_institution", ColumnType::Text),
                nullable_col(8, "from_account_id", ColumnType::Int64),
                col(9, "amount_minor", ColumnType::Int64),
                col(10, "currency_code", ColumnType::Text),
                nullable_col(11, "confirmation_number", ColumnType::Text),
                nullable_col(12, "notes", ColumnType::Text),
                with_default(col(13, "version", ColumnType::Int64), Value::from(1)),
            ],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![
                fk_restrict("fk_edu_funding_person", "person_id", "person", "id"),
                fk_restrict(
                    "fk_edu_funding_account",
                    "from_account_id",
                    "account",
                    "id",
                ),
                fk_restrict(
                    "fk_edu_funding_currency",
                    "currency_code",
                    "currency",
                    "code",
                ),
            ],
            unique_constraints: Vec::new(),
            check_constraints: vec![
                check("edu_funding_title_nonempty", "title != ''"),
                check("edu_funding_amount_nonneg", "amount_minor >= 0"),
                check("edu_funding_version_pos", "version >= 1"),
            ],
        }
    }

    /// Builds the full schema in topological parent-before-child order.
    pub fn book_schema() -> KitSchema {
        Schema::new(vec![
            proof_table(),
            currency_table(),
            book_settings_table(),
            person_table(),
            institution_table(),
            login_table(),
            login_secret_table(),
            account_table(),
            account_owner_table(),
            balance_observation_table(),
            quote_table(),
            snapshot_table(),
            snapshot_bucket_table(),
            snapshot_gap_table(),
            snapshot_quote_table(),
            idempotency_key_table(),
            expected_inflow_detail_table(),
            receivable_detail_table(),
            account_subtype_table(),
            retirement_education_detail_table(),
            account_beneficiary_table(),
            benefits_record_table(),
            property_table(),
            property_owner_table(),
            property_value_observation_table(),
            loan_detail_table(),
            policy_table(),
            policy_owner_table(),
            vehicle_table(),
            policy_coverage_table(),
            policy_beneficiary_table(),
            policy_cash_value_observation_table(),
            vehicle_odometer_table(),
            vehicle_value_observation_table(),
            vehicle_warranty_table(),
            policy_vehicle_link_table(),
            card_extras_table(),
            card_prior_product_table(),
            card_authorized_user_table(),
            card_reward_rule_table(),
            cash_account_extras_table(),
            service_table(),
            budget_line_table(),
            budget_line_policy_table(),
            employment_table(),
            payroll_split_table(),
            income_line_table(),
            budget_settings_table(),
            contribution_limit_table(),
            contribution_entry_table(),
            contribution_starter_notice_table(),
            tax_year_table(),
            tax_installment_table(),
            tax_payment_table(),
            pinned_link_table(),
            loyalty_program_table(),
            loyalty_program_owner_table(),
            loyalty_card_link_table(),
            loyalty_observation_table(),
            loyalty_activity_table(),
            identity_document_table(),
            credit_score_table(),
            agenda_settings_table(),
            custom_column_def_table(),
            custom_column_value_table(),
            attachment_meta_table(),
            attachment_blob_table(),
            import_report_table(),
            attachment_chunk_table(),
            audit_log_table(),
            signup_bonus_table(),
            signup_bonus_requirement_table(),
            education_profile_table(),
            education_course_table(),
            education_funding_table(),
            sidebar_layout_table(),
            investment_account_number_table(),
            person_order_table(),
        ])
        .expect("valid book schema")
    }

    fn sidebar_layout_table() -> Table {
        let mut id = col(1, "id", ColumnType::Int64);
        id.primary_key = true;
        Table {
            id: 76,
            name: "sidebar_layout".to_string(),
            columns: vec![id, col(2, "entries", ColumnType::Text)],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: Vec::new(),
            unique_constraints: Vec::new(),
            check_constraints: Vec::new(),
        }
    }

    fn investment_account_number_table() -> Table {
        let mut account_id = col(1, "account_id", ColumnType::Int64);
        account_id.primary_key = true;
        Table {
            id: 77,
            name: "investment_account_number".to_string(),
            columns: vec![
                account_id,
                secret_col(2, "account_number", ColumnType::Text, true),
            ],
            primary_key: vec!["account_id".to_string()],
            indexes: Vec::new(),
            foreign_keys: vec![fk_restrict(
                "fk_investment_number_account",
                "account_id",
                "account",
                "id",
            )],
            unique_constraints: Vec::new(),
            check_constraints: Vec::new(),
        }
    }

    fn person_order_table() -> Table {
        let mut id = col(1, "id", ColumnType::Int64);
        id.primary_key = true;
        Table {
            id: 78,
            name: "person_order".to_string(),
            columns: vec![id, col(2, "entries", ColumnType::Text)],
            primary_key: vec!["id".to_string()],
            indexes: Vec::new(),
            foreign_keys: Vec::new(),
            unique_constraints: Vec::new(),
            check_constraints: Vec::new(),
        }
    }

    fn create_op(name: &str) -> MigrationOp {
        MigrationOp::CreateTable {
            name: name.to_string(),
        }
    }

    /// Ordered append-only Kit migrations for CaiShen.
    ///
    /// - Version 1: Task 2 `proof_note` table.
    /// - Version 2: Task 3 balance-check loop tables.
    /// - Version 3: Task 8 Commit 1 investments detail tables.
    /// - Version 4: Task 8 Commit 2 retirement, education, and benefits tables.
    /// - Version 5: Task 8 Commit 3 loans and property tables.
    /// - Version 6: Task 8 Commit 5 insurance and vehicles tables.
    /// - Version 7: Task 8 Commit 6 card extras and cash account extras tables.
    /// - Version 8: Task 8 Commit 7 budget, employment, income lines, and services tables.
    /// - Version 9: Task 8 Commit 8 contributions and limits tables.
    /// - Version 10: Task 8 Commit 9 tax payments and pinned links tables.
    /// - Version 11: Task 8 Commit 10 loyalty programs, links, observations, and activities tables.
    /// - Version 12: Task 8 Commit 11 identity documents and credit scores tables.
    /// - Version 13: Task 8 Commit 12 agenda lead-time and notification settings table.
    /// - Version 14: Task 8 Commit 13 custom columns and separated attachment metadata/blob tables.
    /// - Version 15: Task 10 workbook import report table.
    /// - Version 16: Task 13 chunked attachment storage table (`attachment_chunk`) for >64 MiB attachment sets.
    /// - Version 17: Encrypted audit log table (`audit_log`) for MCP and administrative operations.
    /// - Version 18: Unified multi-requirement sign-up bonuses (`signup_bonus`,
    ///   `signup_bonus_requirement`) and school/courses/funding tracking (`education_profile`,
    ///   `education_course`, `education_funding`).
    /// - Version 19: Book-specific sidebar layout.
    /// - Version 20: Encrypted investment account numbers and ledger-specific person ordering.
    pub fn migrations() -> Vec<Migration> {
        vec![
            Migration {
                version: 1,
                name: "proof_note".to_string(),
                ops: vec![create_op(PROOF_TABLE)],
            },
            Migration {
                version: 2,
                name: "balance_check_loop".to_string(),
                ops: vec![
                    create_op("currency"),
                    create_op("book_settings"),
                    create_op("person"),
                    create_op("institution"),
                    create_op("login"),
                    create_op("login_secret"),
                    create_op("account"),
                    create_op("account_owner"),
                    create_op("balance_observation"),
                    create_op("quote"),
                    create_op("snapshot"),
                    create_op("snapshot_bucket"),
                    create_op("snapshot_gap"),
                    create_op("snapshot_quote"),
                    create_op("idempotency_key"),
                ],
            },
            Migration {
                version: 3,
                name: "investments_and_quotes".to_string(),
                ops: vec![
                    create_op("expected_inflow_detail"),
                    create_op("receivable_detail"),
                ],
            },
            Migration {
                version: 4,
                name: "retirement_education_benefits".to_string(),
                ops: vec![
                    create_op("account_subtype"),
                    create_op("retirement_education_detail"),
                    create_op("account_beneficiary"),
                    create_op("benefits_record"),
                ],
            },
            Migration {
                version: 5,
                name: "loans_and_property".to_string(),
                ops: vec![
                    create_op("property"),
                    create_op("property_owner"),
                    create_op("property_value_observation"),
                    create_op("loan_detail"),
                ],
            },
            Migration {
                version: 6,
                name: "insurance_and_vehicles".to_string(),
                ops: vec![
                    create_op("policy"),
                    create_op("policy_owner"),
                    create_op("vehicle"),
                    create_op("policy_coverage"),
                    create_op("policy_beneficiary"),
                    create_op("policy_cash_value_observation"),
                    create_op("vehicle_odometer"),
                    create_op("vehicle_value_observation"),
                    create_op("vehicle_warranty"),
                    create_op("policy_vehicle_link"),
                ],
            },
            Migration {
                version: 7,
                name: "card_and_cash_extras".to_string(),
                ops: vec![
                    create_op("card_extras"),
                    create_op("card_prior_product"),
                    create_op("card_authorized_user"),
                    create_op("card_reward_rule"),
                    create_op("cash_account_extras"),
                ],
            },
            Migration {
                version: 8,
                name: "budget_and_services".to_string(),
                ops: vec![
                    create_op("service"),
                    create_op("budget_line"),
                    create_op("budget_line_policy"),
                    create_op("employment"),
                    create_op("payroll_split"),
                    create_op("income_line"),
                    create_op("budget_settings"),
                ],
            },
            Migration {
                version: 9,
                name: "contributions_and_limits".to_string(),
                ops: vec![
                    create_op("contribution_limit"),
                    create_op("contribution_entry"),
                    create_op("contribution_starter_notice"),
                ],
            },
            Migration {
                version: 10,
                name: "tax_payments_and_links".to_string(),
                ops: vec![
                    create_op("tax_year"),
                    create_op("tax_installment"),
                    create_op("tax_payment"),
                    create_op("pinned_link"),
                ],
            },
            Migration {
                version: 11,
                name: "loyalty_programs".to_string(),
                ops: vec![
                    create_op("loyalty_program"),
                    create_op("loyalty_program_owner"),
                    create_op("loyalty_card_link"),
                    create_op("loyalty_observation"),
                    create_op("loyalty_activity"),
                ],
            },
            Migration {
                version: 12,
                name: "identity_and_credit_scores".to_string(),
                ops: vec![create_op("identity_document"), create_op("credit_score")],
            },
            Migration {
                version: 13,
                name: "agenda_settings".to_string(),
                ops: vec![create_op("agenda_settings")],
            },
            Migration {
                version: 14,
                name: "custom_columns_and_attachments".to_string(),
                ops: vec![
                    create_op("custom_column_def"),
                    create_op("custom_column_value"),
                    create_op("attachment_meta"),
                    create_op("attachment_blob"),
                ],
            },
            Migration {
                version: 15,
                name: "import_reports".to_string(),
                ops: vec![create_op("import_report")],
            },
            Migration {
                version: 16,
                name: "attachment_chunks".to_string(),
                ops: vec![create_op("attachment_chunk")],
            },
            Migration {
                version: 17,
                name: "audit_log".to_string(),
                ops: vec![create_op("audit_log")],
            },
            Migration {
                version: 18,
                name: "signup_bonuses_and_education".to_string(),
                ops: vec![
                    create_op("signup_bonus"),
                    create_op("signup_bonus_requirement"),
                    create_op("education_profile"),
                    create_op("education_course"),
                    create_op("education_funding"),
                ],
            },
            Migration {
                version: 19,
                name: "sidebar_layout".to_string(),
                ops: vec![create_op("sidebar_layout")],
            },
            Migration {
                version: 20,
                name: "investment_account_numbers_and_person_order".to_string(),
                ops: vec![
                    create_op("investment_account_number"),
                    create_op("person_order"),
                ],
            },
        ]
    }
}

#[cfg(feature = "engine")]
pub use engine_schema::{book_schema, migrations, proof_schema, proof_table, KitSchema};
