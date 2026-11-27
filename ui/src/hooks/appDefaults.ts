import { localYearMonth } from "@/i18n/format";
import type {
  AccountsViewDto,
  AgendaSettingsDto,
  AgendaViewDto,
  BookStatusDto,
  BudgetViewDto,
  CardsViewDto,
  CashAccountsViewDto,
  ContributionsOverviewDto,
  DeviceSettingsDto,
  EducationOverviewDto,
  ExportableRegistersDto,
  FooterDto,
  InvestmentsViewDto,
  LoansViewDto,
  NeedsReviewDto,
  NetWorthFilterDto,
  NetWorthOverviewDto,
  PropertiesViewDto,
  PropertyFooterDto,
  RegisterFilterDto,
  RetirementEducationViewDto,
} from "@/ipc/types";

export type LockReason = "idle" | "manual" | "background";

export type ActiveScreen =
  | "needs-review"
  | "agenda"
  | "register"
  | "net-worth"
  | "investments"
  | "retirement"
  | "loans-property"
  | "insurance-vehicles"
  | "cards-cash"
  | "budget"
  | "contributions"
  | "tax"
  | "loyalty"
  | "identity"
  | "backup-export";

export type DataArea =
  | "core"
  | "needs-review"
  | "accounts"
  | "register-meta"
  | "agenda"
  | "net-worth"
  | "investments"
  | "retirement"
  | "loans-property"
  | "insurance-vehicles"
  | "cards-cash"
  | "budget"
  | "contributions"
  | "tax"
  | "loyalty"
  | "identity"
  | "backup-export";

export const ALL_DATA_AREAS: readonly DataArea[] = [
  "core",
  "needs-review",
  "accounts",
  "register-meta",
  "agenda",
  "net-worth",
  "investments",
  "retirement",
  "loans-property",
  "insurance-vehicles",
  "cards-cash",
  "budget",
  "contributions",
  "tax",
  "loyalty",
  "identity",
  "backup-export",
];

export const MAX_RECENT_BOOKS = 16;
export const MAX_RECENT_BOOK_PATH_LEN = 1024;

export function normalizeRecentBooks(raw?: readonly string[] | null): string[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") {
      continue;
    }
    const trimmed = entry.trim();
    if (!trimmed || trimmed.length > MAX_RECENT_BOOK_PATH_LEN) {
      continue;
    }
    if (seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= MAX_RECENT_BOOKS) {
      break;
    }
  }
  return out;
}

export function recordRecentBookPath(
  existing: readonly string[] | null | undefined,
  bookPath: string,
): string[] {
  const trimmed = bookPath.trim();
  if (!trimmed || trimmed.length > MAX_RECENT_BOOK_PATH_LEN) {
    return normalizeRecentBooks(existing);
  }
  return normalizeRecentBooks([trimmed, ...(existing ?? [])]);
}

export function areStringArraysEqual(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  const left = a ?? [];
  const right = b ?? [];
  if (left.length !== right.length) {
    return false;
  }
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) {
      return false;
    }
  }
  return true;
}

export const DEFAULT_SETTINGS: DeviceSettingsDto = {
  theme: "system",
  language: "en",
  high_contrast: false,
  reduced_motion: false,
  density: "normal",
  register_layouts: {},
  recent_books: [],
};

export const INITIAL_BOOK_STATUS: BookStatusDto = {
  unlocked: false,
  idle_minutes: 5,
  reporting_currency: "USD",
  mode: "embedded",
  is_mobile: false,
  disconnected: false,
  keychain_has_token: false,
};

export const INITIAL_REGISTER_FILTER: RegisterFilterDto = {
  include_closed: false,
  include_entities: true,
  sort_by: "name",
  sort_desc: false,
};

export const EMPTY_FOOTER: FooterDto = {
  visible_total_minor: "0",
  person_share_minor: null,
  household_total_minor: "0",
  visible_excluded_count: 0,
  household_excluded_count: 0,
  credit_limit_total_minor: "0",
  pending_total_minor: "0",
  annual_fee_total_minor: "0",
};

export const EMPTY_PROPERTY_FOOTER: PropertyFooterDto = {
  visible_value_total_minor: "0",
  visible_linked_loan_total_minor: "0",
  visible_equity_total_minor: "0",
  household_value_total_minor: "0",
  visible_excluded_count: 0,
  household_excluded_count: 0,
};

export const EMPTY_NET_WORTH: NetWorthOverviewDto = {
  live: {
    as_of: "",
    person_id: null,
    include_entities: true,
    buckets: [],
    total_minor: "0",
    gaps: [],
  },
  snapshots: [],
  default_include_entities: true,
};

export const DEFAULT_AGENDA_SETTINGS: AgendaSettingsDto = {
  document_expiry_days: 180,
  policy_renewal_days: 45,
  warranty_days: 60,
  warranty_miles: 1000,
  promo_rate_days: 45,
  signup_bonus_days: 45,
  annual_fee_days: 45,
  tax_installment_days: 21,
  rate_lock_days: 60,
  manual_premium_days: 21,
  notifications_enabled: true,
  version: 1,
};

export const EMPTY_AGENDA_VIEW: AgendaViewDto = {
  as_of: "",
  settings: DEFAULT_AGENDA_SETTINGS,
  items: [],
};

export const EMPTY_EXPORTABLE: ExportableRegistersDto = {
  book_name: "",
  registers: [],
};

export const EMPTY_EDUCATION_OVERVIEW: EducationOverviewDto = {
  person_id: null,
  profiles: [],
  courses: [],
  funding: [],
  per_person: [],
  total_courses_completed: 0,
  total_courses_in_progress: 0,
  total_courses_planned: 0,
  total_courses_dropped: 0,
  total_completed_credits_bps: 0,
  total_funding_by_currency: [],
};

export function emptyReviewData(): NeedsReviewDto {
  return {
    rows: [],
    footer: EMPTY_FOOTER,
    snapshot: null,
    today: "",
  };
}

export function emptyAccountsView(): AccountsViewDto {
  return {
    rows: [],
    footer: EMPTY_FOOTER,
    snapshot: null,
    filterable_fields: [],
  };
}

export function emptyInvestmentsView(): InvestmentsViewDto {
  return {
    rows: [],
    footer: EMPTY_FOOTER,
    snapshot: null,
  };
}

export function emptyRetirementView(): RetirementEducationViewDto {
  return {
    rows: [],
    footer: EMPTY_FOOTER,
    snapshot: null,
  };
}

export function emptyLoansView(): LoansViewDto {
  return {
    rows: [],
    footer: EMPTY_FOOTER,
    snapshot: null,
  };
}

export function emptyPropertiesView(): PropertiesViewDto {
  return {
    rows: [],
    footer: EMPTY_PROPERTY_FOOTER,
    snapshot: null,
  };
}

export function emptyCardsView(): CardsViewDto {
  return {
    rows: [],
    footer: EMPTY_FOOTER,
    snapshot: null,
  };
}

export function emptyCashView(): CashAccountsViewDto {
  return {
    rows: [],
    footer: EMPTY_FOOTER,
    snapshot: null,
  };
}

export function parseYearMonth(iso?: string | null): { year: number; month: number } {
  if (iso) {
    const match = /^(\d{4})-(\d{2})/.exec(iso.trim());
    if (match) {
      const y = Number(match[1]);
      const m = Number(match[2]);
      if (y >= 1970 && m >= 1 && m <= 12) {
        return { year: y, month: m };
      }
    }
  }
  return localYearMonth();
}

export function emptyBudgetView(year: number, month: number): BudgetViewDto {
  return {
    year,
    month,
    month_start: "",
    month_end: "",
    income_monthly_minor: "0",
    bills_monthly_minor: "0",
    after_bills_monthly_minor: "0",
    spending_monthly_minor: "0",
    after_spending_monthly_minor: "0",
    annualized_income_minor: "0",
    annualized_bills_minor: "0",
    annualized_after_bills_minor: "0",
    annualized_spending_minor: "0",
    stated_annual_after_tax_income_minor: null,
    budget_settings_version: 0,
    lines: [],
    employments: [],
    income_lines: [],
    housing_facts: [],
    services: [],
    contribution_facts: [],
    links: [],
  };
}

export function emptyContributionsOverview(taxYear: number): ContributionsOverviewDto {
  return {
    tax_year: taxYear,
    starter_notice_visible: false,
    rooms: [],
    limits: [],
    entries: [],
  };
}

export function serializeAccountsBackendFilter(f: RegisterFilterDto): string {
  return JSON.stringify([
    f.person_id ?? null,
    Boolean(f.include_closed),
    f.include_entities !== false,
    f.kinds ?? null,
    f.bucket ?? null,
    f.as_of ?? null,
    f.filter_field ?? null,
    f.filter_value ?? null,
  ]);
}

export function serializeNetWorthFilter(f: NetWorthFilterDto): string {
  return JSON.stringify([f.person_id ?? null, f.include_entities ?? null]);
}

/** Maps every backend `search_book` table identifier to its destination UI screen. */
export const SEARCH_TABLE_TO_SCREEN: Readonly<Record<string, ActiveScreen>> = {
  account: "register",
  person: "register",
  institution: "register",
  login: "register",
  benefits_record: "retirement",
  property: "loans-property",
  policy: "insurance-vehicles",
  vehicle: "insurance-vehicles",
  service: "budget",
  budget_line: "budget",
  income_line: "budget",
  employment: "budget",
  pinned_link: "tax",
  tax_year: "tax",
  loyalty_program: "loyalty",
  identity_document: "identity",
  signup_bonus: "cards-cash",
  education_profile: "retirement",
  education_course: "retirement",
};
