import type { StaticMessageId } from "./keys";

type StaticTranslate = (id: StaticMessageId) => string;

const FIELD_LABEL_MAP: Record<string, StaticMessageId> = {
  id: "field-id",
  name: "field-name",
  preferred_name: "dialog-person-preferred-name",
  legal_name: "dialog-person-legal-name",
  kind: "col-kind",
  subtype: "dialog-account-subtype",
  institution_id: "field-institution",
  login_id: "col-login",
  currency: "detail-currency",
  opened_on: "field-opened-on",
  closed_on: "field-closed-on",
  last_checked: "col-last-checked",
  counts_toward_net_worth: "field-counts-toward-net-worth",
  bucket: "col-bucket",
  business: "badge-business",
  notes: "col-notes",
  version: "detail-version",
  last4: "col-last4",
  due_day: "col-due-day",
  statement_close_day: "col-close-day",
  credit_limit: "col-credit-limit",
  credit_limit_minor: "col-credit-limit",
  pending_amount: "col-pending",
  pending_amount_minor: "col-pending",
  annual_fee: "col-annual-fee",
  annual_fee_minor: "col-annual-fee",
  autopay_kind: "field-autopay-kind",
  pay_from_account_id: "field-pay-from-account",
  balance: "col-balance",
  balance_minor: "col-balance",
  owner_names: "col-owners",
  staleness: "col-staleness",
  utilization: "col-utilization",
  program_name: "field-program-name",
  nickname: "field-nickname",
  carrier_name: "field-carrier-name",
  policy_type: "field-policy-type",
  make: "field-make",
  model: "field-model",
  plate: "field-plate",
  vin_last: "field-vin-last",
  provider_name: "field-provider-name",
  unit: "field-unit",
  doc_type: "field-doc-type",
  issuing_region: "field-issuing-region",
  name_on_document: "field-name-on-document",
  username: "detail-login-username",
  login_username: "detail-login-username",
  url: "detail-login-url",
  login_url: "detail-login-url",
  category: "bgt-line-category",
  employer_name: "bgt-emp-employer",
  job_title: "bgt-emp-job-title",
  label: "tax-link-label",
  title: "field-title",
  reward_text: "field-reward-text",
  school_name: "field-school-name",
  student_id: "field-student-id",
  course_name: "field-course-name",
  subject: "field-subject",
  grade_or_term: "field-grade-or-term",
  academic_term: "edu-funding-term",
  source_or_institution: "edu-funding-source",
  confirmation_number: "edu-funding-confirmation",
  processor_name: "tax-pay-processor",
  site_url: "tax-pay-site-url",
};

const SEARCH_TABLE_LABEL_MAP: Record<string, StaticMessageId> = {
  person: "search-table-person",
  institution: "search-table-institution",
  account: "search-table-account",
  login: "search-table-login",
  benefits_record: "bk-reg-benefits-record",
  property: "ccol-reg-property",
  policy: "ccol-reg-policy",
  vehicle: "ccol-reg-vehicle",
  service: "ccol-reg-service",
  budget_line: "ccol-reg-budget-line",
  income_line: "bk-reg-income-line",
  employment: "ccol-reg-employment",
  pinned_link: "bk-reg-pinned-link",
  tax_year: "ccol-reg-tax-year",
  loyalty_program: "ccol-reg-loyalty-program",
  identity_document: "ccol-reg-identity-document",
  signup_bonus: "search-table-signup-bonus",
  education_profile: "search-table-education-profile",
  education_course: "search-table-education-course",
  education_funding: "search-table-education-funding",
  tax_payment: "bk-reg-tax-payment",
};

export const KNOWN_FIELD_LABEL_KEYS: readonly string[] = Object.keys(FIELD_LABEL_MAP);
export const KNOWN_SEARCH_TABLE_KEYS: readonly string[] = Object.keys(SEARCH_TABLE_LABEL_MAP);

/**
 * Localizes any backend `snake_case` register filter or search hit field name.
 * For account register filters, `"name"` uses the account column label (`col-name`).
 */
export function localizeFieldName(
  field: string,
  t: StaticTranslate,
  context: "register" | "search" = "search",
): string {
  if (context === "register" && field === "name") {
    return t("col-name");
  }
  const key = FIELD_LABEL_MAP[field];
  if (key) {
    return t(key);
  }
  return field.replace(/_/g, " ");
}

/** Localizes a search hit table identifier. */
export function localizeSearchTableName(table: string, t: StaticTranslate): string {
  const key = SEARCH_TABLE_LABEL_MAP[table];
  if (key) {
    return t(key);
  }
  return table.replace(/_/g, " ");
}

/** Builds the localized label map passed to `sync_agenda_notifications` for OS notifications. */
export function buildAgendaNotificationLabels(t: StaticTranslate): Record<string, string> {
  return {
    document_expiration: t("ag-kind-document-expiration"),
    policy_renewal: t("ag-kind-policy-renewal"),
    warranty_date: t("ag-kind-warranty-date"),
    warranty_mileage: t("ag-kind-warranty-mileage"),
    promo_rate_end: t("ag-kind-promo-rate-end"),
    signup_bonus_deadline: t("ag-kind-signup-bonus-deadline"),
    annual_fee_due: t("ag-kind-annual-fee-due"),
    tax_installment_due: t("ag-kind-tax-installment-due"),
    rate_lock_end: t("ag-kind-rate-lock-end"),
    manual_premium_due: t("ag-kind-manual-premium-due"),
    contribution_room_90: t("ag-kind-contribution-room-90"),
    contribution_room_100: t("ag-kind-contribution-room-100"),
    due_prefix: t("ag-notif-due-prefix"),
    miles_remaining: t("ag-notif-miles-remaining"),
    percent_used: t("ag-notif-percent-used"),
    summary_title_prefix: t("ag-notif-summary-title-prefix"),
    summary_more_suffix: t("ag-notif-summary-more-suffix"),
  };
}
