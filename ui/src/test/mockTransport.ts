import { normalizeHiddenNavScreens } from "@/hooks/appNav";
import { createClient, IpcClientError, type CaiShenClient, type IpcTransport } from "@/ipc/client";
import type {
  AboutInfoDto,
  AccountRowDto,
  AccountSubtypeDto,
  AccountsViewDto,
  AddAccountSubtypeReq,
  AddAttachmentReq,
  AddContributionEntryReq,
  AddCreditScoreReq,
  AddQuoteReq,
  AddTaxInstallmentReq,
  AddTaxPaymentReq,
  AddVehicleOdometerReq,
  AgendaItemDto,
  AgendaSettingsDto,
  AgendaViewDto,
  AttachmentMetaDto,
  AttachmentPayloadDto,
  AuditLogEntryDto,
  AuditLogFilterDto,
  BackupResultDto,
  BalanceObservationDto,
  BeneficiaryDto,
  BenefitsRecordDto,
  BookHealthReportDto,
  BookMode,
  BookSettingsSummaryDto,
  BookStatusDto,
  BudgetContributionFactDto,
  BudgetLineDto,
  BudgetLinkDto,
  BudgetViewDto,
  CardAuthorizedUserDto,
  CardPriorProductDto,
  CardRewardRuleDto,
  CardRowDto,
  CardsViewDto,
  CashAccountRowDto,
  CashAccountsViewDto,
  ConnectHostedReq,
  ConnectSavedHostedReq,
  ContributionAccountSummaryDto,
  ContributionEntryDto,
  ContributionLimitDto,
  ContributionRoomDto,
  ContributionsOverviewDto,
  CopyBudgetLineSourceReq,
  CopySecretDto,
  CreateAccountReq,
  CreateBenefitsRecordReq,
  CreateBookReq,
  CreateBudgetLineReq,
  CreateCustomColumnDefReq,
  CreateEmploymentReq,
  CreateIdentityDocumentReq,
  CreateIncomeLineReq,
  CreateLoyaltyProgramReq,
  CreatePersonReq,
  CreatePinnedLinkReq,
  CreatePolicyReq,
  CreatePropertyReq,
  CreateServiceReq,
  CreateTaxYearReq,
  CreateVehicleReq,
  CreditScoreDto,
  CurrencyDto,
  CustomColumnDefDto,
  CustomColumnValueDto,
  DeviceSettingsDto,
  DirectoryPickerMode,
  EducationCourseDto,
  EducationFundingCurrencyTotalsDto,
  EducationFundingDto,
  EducationOverviewDto,
  EducationPersonSummaryDto,
  EducationProfileDto,
  EmploymentDto,
  ExpectedInflowDetailDto,
  ExpectedInflowUpdateDto,
  ExportRegisterCsvDto,
  ExportRegisterCsvReq,
  ExportableRegistersDto,
  FooterDto,
  HostedBackupResultDto,
  HousingFactDto,
  IdentityDocumentDto,
  IncomeLineDto,
  InvestmentRowDto,
  InvestmentsViewDto,
  LoanRowDto,
  LoansViewDto,
  LoyaltyActivityDto,
  LoyaltyProgramDto,
  LoyaltyTransferResultDto,
  McpInfoDto,
  NavCountsDto,
  NeedsReviewDto,
  NetWorthFilterDto,
  NetWorthOverviewDto,
  NewEducationCourseInput,
  NewEducationFundingInput,
  NewEducationProfileInput,
  NewSignupBonusInput,
  NotificationSyncDto,
  OpenBookReq,
  PayrollSplitDto,
  PersonDetailDto,
  PersonDto,
  PinnedLinkDto,
  PolicyBeneficiaryDto,
  PolicyCoverageDto,
  PolicyRowDto,
  PropertiesViewDto,
  PropertyFilterDto,
  PropertyFooterDto,
  PropertyRowDto,
  QuoteDto,
  ReceivableDetailDto,
  RecordLoyaltyActivityReq,
  RegisterFilterDto,
  RetirementEducationDetailDto,
  RetirementEducationRowDto,
  RetirementEducationViewDto,
  SaveBalanceReq,
  SaveBalanceResponseDto,
  SaveLoyaltyBalanceReq,
  SavePolicyCashValueReq,
  SavePolicyCashValueResponseDto,
  SavePropertyValueReq,
  SavePropertyValueResponseDto,
  SaveVehicleValueReq,
  SaveVehicleValueResponseDto,
  SchemaMismatchDto,
  SearchHitDto,
  SecretFieldReq,
  SeedStarterLimitsDto,
  ServiceDto,
  SetAccountBeneficiariesReq,
  SetCardAuthorizedUsersReq,
  SetCardExtrasReq,
  SetCardPriorProductsReq,
  SetCardRewardRulesReq,
  SetCashAccountExtrasReq,
  SetCustomColumnValueReq,
  SetExpectedInflowDetailReq,
  SetLoanDetailReq,
  SetPayrollSplitsReq,
  SetPolicyBeneficiariesReq,
  SetPolicyCoveragesReq,
  SetReceivableDetailReq,
  SetRetirementEducationDetailReq,
  SetStatedAnnualIncomeReq,
  SetVehicleWarrantiesReq,
  SignupBonusRequirementViewDto,
  SignupBonusViewDto,
  SnapshotDto,
  StatedAnnualIncomeDto,
  TaxInstallmentDto,
  TaxPaymentDto,
  TaxYearDto,
  TransferLoyaltyPointsReq,
  UndoResponseDto,
  UpdateAccountPatch,
  UpdateAgendaSettingsReq,
  UpdateBenefitsRecordReq,
  UpdateBookSettingsPatch,
  UpdateBudgetLineReq,
  UpdateContributionEntryReq,
  UpdateCreditScoreReq,
  UpdateCustomColumnDefReq,
  UpdateEducationCoursePatch,
  UpdateEducationFundingPatch,
  UpdateEducationProfilePatch,
  UpdateEmploymentReq,
  UpdateIdentityDocumentReq,
  UpdateIncomeLineReq,
  UpdateLoyaltyProgramReq,
  UpdatePersonPatch,
  UpdatePinnedLinkReq,
  UpdatePolicyReq,
  UpdatePropertyReq,
  UpdateServiceReq,
  UpdateSignupBonusPatch,
  UpdateTaxInstallmentReq,
  UpdateTaxPaymentReq,
  UpdateVehicleReq,
  UpsertContributionLimitReq,
  UpsertCurrencyReq,
  UpsertSignupBonusRequirementInput,
  VehicleOdometerDto,
  VehicleRowDto,
  VehicleWarrantyDto,
} from "@/ipc/types";
import { isHttpUrl } from "@/components/formHelpers";
import { defaultCurrencyScale, parseSanitizedDecimalToMinor } from "@/i18n/format";
import {
  DEFAULT_SETTINGS,
  normalizeRecentBooks,
  normalizeIgnoredPersonIds,
  normalizeIgnoredPeopleByScreen,
  normalizeHostedUrl,
  recordRecentBookPath,
} from "@/hooks/appDefaults";

export interface MockCall {
  command: string;
  args?: Record<string, unknown>;
}

export interface MockBackendOptions {
  unlocked?: boolean;
  today?: string;
  bookPath?: string;
  idleMinutes?: number;
  autoClearSupported?: boolean;
  mode?: BookMode;
  isMobile?: boolean;
  hostUrl?: string | null;
  keychainHasToken?: boolean;
  keyringAvailable?: boolean;
  savedBookPassphrases?: Record<string, string>;
  savedHostedTokens?: Record<string, string>;
  disconnected?: boolean;
  schemaMismatch?: SchemaMismatchDto | null;
  people?: PersonDto[];
  accounts?: AccountRowDto[];
  balanceObservations?: BalanceObservationDto[];
  currencies?: CurrencyDto[];
  quotes?: QuoteDto[];
  receivables?: Record<number, string>;
  inflows?: Record<number, ExpectedInflowDetailDto>;
  subtypes?: AccountSubtypeDto[];
  benefits?: BenefitsRecordDto[];
  properties?: PropertyRowDto[];
  policies?: PolicyRowDto[];
  vehicles?: VehicleRowDto[];
  snapshots?: SnapshotDto[];
  defaultIncludeEntities?: boolean;
  sidebarLayout?: string[];
  secrets?: Record<string, string>;
  settings?: Partial<DeviceSettingsDto>;
  nonEmptyPaths?: string[];
  pickDirectoryResult?:
    | string
    | null
    | ((mode: DirectoryPickerMode, currentPath?: string | null) => string | null);
}

export function makeQaRow(overrides: Partial<AccountRowDto> = {}): AccountRowDto {
  return {
    id: 1,
    name: "qa-verify-card",
    kind: "credit_card",
    subtype: null,
    currency: "USD",
    currency_scale: 2,
    bucket: "liability",
    business: false,
    counts_toward_net_worth: true,
    opened_on: "2026-01-01",
    closed_on: null,
    last_checked: null,
    balance_minor: null,
    converted_balance_minor: null,
    staleness: "unknown",
    version: 1,
    last4: "1234",
    credit_limit_minor: "500000",
    pending_amount_minor: "0",
    annual_fee_minor: "10000",
    utilization: null,
    due_day: 15,
    statement_close_day: 20,
    login_id: 10,
    login_url: "https://example.test/qa-verify-login",
    login_username: "qa-verify-user",
    notes: "qa-verify ordinary note",
    has_secret_note: true,
    owner_ids: [1],
    owner_names: ["qa-verify-adult-1"],
    primary_owner_color: "#2D7FF9",
    is_joint: false,
    ...overrides,
  };
}

function parseExactDecimalToMinor(input: string, scale: number): string {
  const res = parseSanitizedDecimalToMinor(input, scale);
  if (!res.ok) {
    throw new IpcClientError(res.error === "overflow" ? "money_overflow" : "invalid_money");
  }
  return res.minorUnits;
}

function readAccountFilterField(row: AccountRowDto, field: string): unknown {
  if (Object.prototype.hasOwnProperty.call(row, field)) {
    return Reflect.get(row, field);
  }
  return undefined;
}

export function createMockBackend(opts: MockBackendOptions = {}) {
  const calls: MockCall[] = [];
  let unlocked = opts.unlocked ?? true;
  const today = opts.today ?? "2026-11-26";
  let bookPath = opts.bookPath ?? "/tmp/qa-verify-book";
  let timeZone = "UTC";
  let bookReportingCurrency = "USD";
  let freshDays = 14;
  let agingDays = 30;
  let idleMinutes = opts.idleMinutes ?? 5;
  let autoClearSupported = opts.autoClearSupported ?? true;
  let forceNextConflict = false;
  let mode: BookMode = opts.mode ?? (opts.isMobile ? "hosted" : "embedded");
  const isMobile = Boolean(opts.isMobile);
  let hostUrl: string | null = opts.hostUrl ?? null;
  let keychainHasToken = Boolean(opts.keychainHasToken);
  const keyringAvailable = !isMobile && opts.keyringAvailable !== false;
  const savedBookPassphrases = new Map(Object.entries(opts.savedBookPassphrases ?? {}));
  const savedHostedTokens = new Map(Object.entries(opts.savedHostedTokens ?? {}));
  let disconnected = Boolean(opts.disconnected);
  let schemaMismatch: SchemaMismatchDto | null = opts.schemaMismatch ?? null;
  let pickDirectoryResult: MockBackendOptions["pickDirectoryResult"] = opts.pickDirectoryResult;

  const nonEmptyPaths = new Set((opts.nonEmptyPaths ?? []).map((p) => p.trim()));

  let clipboardClearCustomized = opts.settings?.clipboard_clear_seconds !== undefined;
  let settings: DeviceSettingsDto = {
    ...DEFAULT_SETTINGS,
    language: "en",
    register_layouts: {},
    ...opts.settings,
    recent_books: normalizeRecentBooks(opts.settings?.recent_books),
    recent_hosted_books: opts.settings?.recent_hosted_books ?? [],
    last_opened_mode: opts.settings?.last_opened_mode ?? null,
    hidden_nav_screens: normalizeHiddenNavScreens(opts.settings?.hidden_nav_screens),
    ignored_person_ids_by_screen: normalizeIgnoredPeopleByScreen(opts.settings?.ignored_person_ids_by_screen),
    contributions_ignored_person_ids: normalizeIgnoredPersonIds(opts.settings?.contributions_ignored_person_ids),
  };

  const people: PersonDto[] = opts.people
    ? [...opts.people]
    : [
        {
          id: 1,
          legal_name: "qa-verify-adult-1",
          preferred_name: "qa-verify-adult-1",
          kind: "adult",
          color: "#2D7FF9",
          relationship: null,
          archived: false,
        },
        {
          id: 2,
          legal_name: "qa-verify-adult-2",
          preferred_name: "qa-verify-adult-2",
          kind: "adult",
          color: "#00A878",
          relationship: "spouse",
          archived: false,
        },
      ];

  const accounts: AccountRowDto[] = opts.accounts
    ? opts.accounts.map((r) => ({ ...r }))
    : [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "1000000",
          converted_balance_minor: "1000000",
          last_checked: "2026-10-01",
          staleness: "stale",
          credit_limit_minor: null,
          annual_fee_minor: null,
          owner_ids: [1, 2],
          owner_names: ["qa-verify-adult-1", "qa-verify-adult-2"],
          primary_owner_color: "#2D7FF9",
          is_joint: true,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: null,
          converted_balance_minor: null,
          last_checked: null,
          staleness: "unknown",
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          primary_owner_color: "#2D7FF9",
          is_joint: false,
        }),
      ];

  const secrets: Record<string, string> = {
    "login:10:password": "qa-verify-secret-pw",
    "account:2:secret_note": "qa-verify-secret-note-value",
    "account:1:secret_note": "qa-verify-checking-secret",
    ...opts.secrets,
  };

  const undoStack: AccountRowDto[] = [];
  const balanceObservationsStore: BalanceObservationDto[] = opts.balanceObservations
    ? opts.balanceObservations.map((o) => ({ ...o }))
    : [];
  let nextBalanceObsId =
    balanceObservationsStore.reduce((acc, o) => Math.max(acc, o.id), 0) + 1;

  const currencies: CurrencyDto[] = opts.currencies
    ? opts.currencies.map((c) => ({ ...c }))
    : [
        { code: "USD", scale: 2 },
        { code: "THB", scale: 2 },
      ];

  const quotes: QuoteDto[] = opts.quotes ? opts.quotes.map((q) => ({ ...q })) : [];
  const receivables: Record<number, string> = { ...(opts.receivables ?? {}) };
  const inflows: Record<number, ExpectedInflowDetailDto> = { ...(opts.inflows ?? {}) };
  const subtypes: AccountSubtypeDto[] = opts.subtypes
    ? opts.subtypes.map((s) => ({ ...s }))
    : [
        { id: 1, account_kind: "retirement", code: "traditional_ira", label: "Traditional IRA", seeded: true },
        { id: 2, account_kind: "retirement", code: "roth_ira", label: "Roth IRA", seeded: true },
        { id: 3, account_kind: "retirement", code: "401k", label: "401(k)", seeded: true },
        { id: 4, account_kind: "education", code: "529", label: "529 Plan", seeded: true },
        { id: 5, account_kind: "education", code: "prepaid_tuition", label: "Prepaid Tuition", seeded: true },
      ];
  const retirementDetails: Record<
    number,
    {
      has_account_number: boolean;
      custodian_person_id: number | null;
      accepts_employer_contributions: boolean;
    }
  > = {};
  const beneficiariesByAccount: Record<number, BeneficiaryDto[]> = {};
  const benefits: BenefitsRecordDto[] = opts.benefits ? opts.benefits.map((b) => ({ ...b })) : [];
  const loanDetails: Record<number, Omit<SetLoanDetailReq, "account_id">> = {};
  const properties: PropertyRowDto[] = opts.properties
    ? opts.properties.map((p) => ({ ...p }))
    : [];
  const policies: PolicyRowDto[] = opts.policies
    ? opts.policies.map((p) => ({
        ...p,
        coverages: p.coverages.map((c) => ({ ...c })),
        beneficiaries: p.beneficiaries.map((b) => ({ ...b })),
      }))
    : [];
  const vehicles: VehicleRowDto[] = opts.vehicles
    ? opts.vehicles.map((v) => ({
        ...v,
        warranties: v.warranties.map((w) => ({ ...w })),
      }))
    : [];
  const cardExtrasByAccount: Record<number, Omit<SetCardExtrasReq, "account_id">> = {};
  const cardPriorProductsByAccount: Record<number, CardPriorProductDto[]> = {};
  const cardAuthorizedUsersByAccount: Record<number, CardAuthorizedUserDto[]> = {};
  const cardRewardRulesByAccount: Record<number, CardRewardRuleDto[]> = {};
  const cashExtrasByAccount: Record<number, Omit<SetCashAccountExtrasReq, "account_id">> = {};

  interface StoredSignupBonusRequirement {
    id: number;
    bonus_id: number;
    sort_order: number;
    kind: string;
    label: string | null;
    target_amount_minor: string | null;
    current_amount_minor: string;
    currency_code: string | null;
    target_count: number | null;
    current_count: number;
    unit_label: string | null;
    window_days: number | null;
    deadline_on: string | null;
    completed: boolean;
    notes: string | null;
  }

  interface StoredSignupBonus {
    id: number;
    account_id: number;
    title: string;
    status: string;
    started_on: string;
    window_days: number | null;
    deadline_on: string | null;
    reward_kind: string;
    reward_cash_minor: string | null;
    reward_currency: string | null;
    reward_points: string | null;
    reward_unit: string | null;
    reward_text: string | null;
    received_on: string | null;
    notes: string | null;
    version: number;
    requirements: StoredSignupBonusRequirement[];
  }

  const signupBonusesStore: StoredSignupBonus[] = [];
  let nextSignupBonusId = 1;
  let nextSignupBonusReqId = 1;

  interface StoredEducationProfile {
    id: number;
    person_id: number;
    school_name: string;
    student_id: string | null;
    current_grade: string | null;
    portal_url: string | null;
    portal_username: string | null;
    grade_schedule_notes: string | null;
    notes: string | null;
    version: number;
  }

  interface StoredEducationCourse {
    id: number;
    person_id: number;
    profile_id: number | null;
    grade_or_term: string | null;
    subject: string | null;
    course_name: string;
    status: string;
    estimated_completion_on: string | null;
    completed_on: string | null;
    credits_bps: number | null;
    grade_mark: string | null;
    notes: string | null;
    version: number;
  }

  interface StoredEducationFunding {
    id: number;
    person_id: number;
    recorded_on: string;
    academic_term: string | null;
    kind: string;
    title: string;
    source_or_institution: string | null;
    from_account_id: number | null;
    amount_minor: string;
    currency_code: string;
    confirmation_number: string | null;
    notes: string | null;
    version: number;
  }

  const educationProfilesStore: StoredEducationProfile[] = [];
  const educationCoursesStore: StoredEducationCourse[] = [];
  const educationFundingStore: StoredEducationFunding[] = [];
  const auditLogStore: AuditLogEntryDto[] = [];
  const personExtrasById: Record<
    number,
    { phone: string | null; email: string | null; address: string | null; tax_id_kind: string | null }
  > = {};

  function toMinorOpt(v: string | number | null | undefined): string | null {
    if (v === null || v === undefined || v === "") return null;
    return String(v);
  }

  function addCivilDays(iso: string, days: number): string | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
    if (!m) return null;
    const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
    if (Number.isNaN(dt.getTime())) return null;
    const y = dt.getUTCFullYear();
    const mo = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const da = String(dt.getUTCDate()).padStart(2, "0");
    return `${y}-${mo}-${da}`;
  }

  function componentProgressBps(current: bigint, target: bigint): number {
    if (target <= 0n) return current >= 0n ? 10000 : 0;
    if (current <= 0n) return 0;
    if (current >= target) return 10000;
    return Number((current * 10000n) / target);
  }

  function isSubReqSatisfied(r: StoredSignupBonusRequirement): boolean {
    if (r.completed) return true;
    const hasTarget = r.target_amount_minor !== null || r.target_count !== null;
    if (!hasTarget) return false;
    const amtOk =
      r.target_amount_minor === null ||
      BigInt(r.current_amount_minor) >= BigInt(r.target_amount_minor);
    const cntOk = r.target_count === null || r.current_count >= r.target_count;
    return amtOk && cntOk;
  }

  function computeSubReqProgressBps(r: StoredSignupBonusRequirement): number {
    if (r.completed) return 10000;
    const ta = r.target_amount_minor !== null ? BigInt(r.target_amount_minor) : null;
    const tc = r.target_count !== null ? BigInt(r.target_count) : null;
    if (ta !== null && tc !== null) {
      const aBps = componentProgressBps(BigInt(r.current_amount_minor), ta);
      const cBps = componentProgressBps(BigInt(r.current_count), tc);
      return Math.floor((aBps + cBps) / 2);
    }
    if (ta !== null) return componentProgressBps(BigInt(r.current_amount_minor), ta);
    if (tc !== null) return componentProgressBps(BigInt(r.current_count), tc);
    return 0;
  }

  function hydrateSignupBonus(b: StoredSignupBonus, asOfDate: string = today): SignupBonusViewDto {
    const acct = accounts.find((a) => a.id === b.account_id);
    const bonusEffectiveDeadline =
      b.deadline_on ??
      (b.window_days != null && b.window_days > 0 ? addCivilDays(b.started_on, b.window_days) : null);
    const bonusDaysRem = bonusEffectiveDeadline
      ? civilDaysDiff(bonusEffectiveDeadline, asOfDate)
      : null;

    const reqViews: SignupBonusRequirementViewDto[] = [...b.requirements]
      .sort((a, c) => a.sort_order - c.sort_order || a.id - c.id)
      .map((r) => {
        const effDl =
          r.deadline_on ??
          (r.window_days != null && r.window_days > 0
            ? addCivilDays(b.started_on, r.window_days)
            : bonusEffectiveDeadline);
        const daysRem = effDl ? civilDaysDiff(effDl, asOfDate) : null;
        return {
          id: r.id,
          bonus_id: r.bonus_id,
          sort_order: r.sort_order,
          kind: r.kind,
          label: r.label,
          target_amount_minor: r.target_amount_minor,
          current_amount_minor: r.current_amount_minor,
          currency_code: r.currency_code,
          target_count: r.target_count,
          current_count: r.current_count,
          unit_label: r.unit_label,
          window_days: r.window_days,
          deadline_on: r.deadline_on,
          effective_deadline_on: effDl,
          days_remaining: daysRem,
          progress_bps: computeSubReqProgressBps(r),
          completed: r.completed,
          satisfied: isSubReqSatisfied(r),
          notes: r.notes,
        };
      });

    const allMet = reqViews.length > 0 && reqViews.every((r) => r.satisfied);
    let earliestOpen: string | null = null;
    if (b.status === "active") {
      const candidates: string[] = [];
      for (const r of reqViews) {
        if (!r.satisfied && r.effective_deadline_on) {
          candidates.push(r.effective_deadline_on);
        }
      }
      if (candidates.length === 0 && bonusEffectiveDeadline) {
        candidates.push(bonusEffectiveDeadline);
      }
      candidates.sort();
      earliestOpen = candidates[0] ?? null;
    }

    return {
      id: b.id,
      account_id: b.account_id,
      account_name: acct?.name ?? `account-${b.account_id}`,
      account_kind: acct?.kind ?? "credit_card",
      account_currency: acct?.currency ?? "USD",
      title: b.title,
      status: b.status,
      started_on: b.started_on,
      window_days: b.window_days,
      deadline_on: b.deadline_on,
      effective_deadline_on: bonusEffectiveDeadline,
      days_remaining: bonusDaysRem,
      reward_kind: b.reward_kind,
      reward_cash_minor: b.reward_cash_minor,
      reward_currency: b.reward_currency,
      reward_points: b.reward_points,
      reward_unit: b.reward_unit,
      reward_text: b.reward_text,
      received_on: b.received_on,
      notes: b.notes,
      version: b.version,
      requirements: reqViews,
      all_requirements_met: allMet,
      earliest_open_deadline: earliestOpen,
    };
  }

  function hydrateEducationProfile(p: StoredEducationProfile): EducationProfileDto {
    return {
      id: p.id,
      person_id: p.person_id,
      person_name: people.find((x) => x.id === p.person_id)?.preferred_name ?? `person-${p.person_id}`,
      school_name: p.school_name,
      student_id: p.student_id,
      current_grade: p.current_grade,
      portal_url: p.portal_url,
      portal_username: p.portal_username,
      has_portal_password: Boolean(secrets[`education_profile:${p.id}:portal_password`]),
      grade_schedule_notes: p.grade_schedule_notes,
      notes: p.notes,
      version: p.version,
    };
  }

  function hydrateEducationCourse(c: StoredEducationCourse): EducationCourseDto {
    const prof = c.profile_id != null ? educationProfilesStore.find((p) => p.id === c.profile_id) : undefined;
    return {
      id: c.id,
      person_id: c.person_id,
      person_name: people.find((x) => x.id === c.person_id)?.preferred_name ?? `person-${c.person_id}`,
      profile_id: c.profile_id,
      school_name: prof?.school_name ?? null,
      grade_or_term: c.grade_or_term,
      subject: c.subject,
      course_name: c.course_name,
      status: c.status,
      estimated_completion_on: c.estimated_completion_on,
      completed_on: c.completed_on,
      credits_bps: c.credits_bps,
      grade_mark: c.grade_mark,
      notes: c.notes,
      version: c.version,
    };
  }

  function hydrateEducationFunding(f: StoredEducationFunding): EducationFundingDto {
    const acct = f.from_account_id != null ? accounts.find((a) => a.id === f.from_account_id) : undefined;
    return {
      id: f.id,
      person_id: f.person_id,
      person_name: people.find((x) => x.id === f.person_id)?.preferred_name ?? `person-${f.person_id}`,
      recorded_on: f.recorded_on,
      academic_term: f.academic_term,
      kind: f.kind,
      title: f.title,
      source_or_institution: f.source_or_institution,
      from_account_id: f.from_account_id,
      from_account_name: acct?.name ?? null,
      amount_minor: f.amount_minor,
      currency_code: f.currency_code,
      confirmation_number: f.confirmation_number,
      notes: f.notes,
      version: f.version,
    };
  }

  function rollupEducationFunding(items: StoredEducationFunding[]): EducationFundingCurrencyTotalsDto[] {
    const byCurr = new Map<
      string,
      { scholarship: bigint; grant: bigint; w529: bigint; oop: bigint; tuition: bigint }
    >();
    for (const f of items) {
      const code = f.currency_code.toUpperCase();
      const acc = byCurr.get(code) ?? {
        scholarship: 0n,
        grant: 0n,
        w529: 0n,
        oop: 0n,
        tuition: 0n,
      };
      const amt = BigInt(f.amount_minor);
      if (f.kind === "scholarship") acc.scholarship += amt;
      else if (f.kind === "grant") acc.grant += amt;
      else if (f.kind === "withdrawal_529") acc.w529 += amt;
      else if (f.kind === "out_of_pocket") acc.oop += amt;
      else if (f.kind === "tuition") acc.tuition += amt;
      byCurr.set(code, acc);
    }
    return [...byCurr.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([currency_code, acc]) => {
        const totalFunding = acc.scholarship + acc.grant + acc.w529 + acc.oop;
        const gap = acc.tuition - (acc.scholarship + acc.grant + acc.w529);
        return {
          currency_code,
          scholarship_minor: acc.scholarship.toString(),
          grant_minor: acc.grant.toString(),
          withdrawal_529_minor: acc.w529.toString(),
          out_of_pocket_minor: acc.oop.toString(),
          tuition_minor: acc.tuition.toString(),
          total_funding_minor: totalFunding.toString(),
          net_out_of_pocket_gap_minor: gap.toString(),
        };
      });
  }

  function buildPersonDetail(p: PersonDto): PersonDetailDto {
    const ex = personExtrasById[p.id];
    return {
      id: p.id,
      legal_name: p.legal_name,
      preferred_name: p.preferred_name,
      kind: p.kind,
      color: p.color ?? null,
      relationship: p.relationship ?? null,
      has_dob: Boolean(secrets[`person:${p.id}:dob`]),
      phone: ex?.phone ?? null,
      email: ex?.email ?? null,
      address: ex?.address ?? null,
      has_tax_id: Boolean(secrets[`person:${p.id}:tax_id`]),
      tax_id_kind: ex?.tax_id_kind ?? null,
      archived: p.archived,
    };
  }

  let statedAnnualAfterTaxIncomeMinor: string | null = null;
  let budgetSettingsVersion = 0;

  interface StoredBudgetLine {
    id: number;
    name: string;
    amount_minor: string;
    amount_kind: string;
    cadence: string;
    times_per_year: number | null;
    due_rule_kind: string | null;
    due_day: number | null;
    due_date: string | null;
    pay_from_account_id: number | null;
    autopay: boolean;
    url: string | null;
    category: string;
    tag: string | null;
    included: boolean;
    prepaid_through: string | null;
    link_kind: string | null;
    linked_account_id: number | null;
    linked_property_id: number | null;
    linked_service_id: number | null;
    linked_policy_ids: number[];
    linked_tax_year: number | null;
    notes: string | null;
    version: number;
  }

  interface StoredEmployment {
    id: number;
    person_id: number;
    employer_name: string;
    job_title: string | null;
    hired_on: string;
    ended_on: string | null;
    work_phone: string | null;
    work_address: string | null;
    pay_amount_minor: string;
    pay_cadence: string;
    pay_times_per_year: number | null;
    pay_basis: string;
    included: boolean;
    payroll_url: string | null;
    retirement_plan_url: string | null;
    employee_deferral_bps: number | null;
    retirement_account_id: number | null;
    match_description: string | null;
    match_percent_bps: number | null;
    annual_match_cap_minor: string | null;
    notes: string | null;
    version: number;
    splits: PayrollSplitDto[];
  }

  interface StoredIncomeLine {
    id: number;
    name: string;
    person_id: number | null;
    amount_minor: string;
    cadence: string;
    times_per_year: number | null;
    included: boolean;
    notes: string | null;
    version: number;
  }

  const budgetLines: StoredBudgetLine[] = [];
  const employments: StoredEmployment[] = [];
  const incomeLines: StoredIncomeLine[] = [];
  const services: ServiceDto[] = [];

  interface StoredContributionLimit {
    id: number;
    person_id: number;
    subtype_id: number;
    tax_year: number;
    limit_amount_minor: string;
    note: string | null;
    seeded: boolean;
    version: number;
  }

  interface StoredContributionEntry {
    id: number;
    account_id: number;
    contributed_on: string;
    tax_year: number;
    amount_minor: string;
    source: string;
    notes: string | null;
    version: number;
  }

  const contributionLimits: StoredContributionLimit[] = [];
  const contributionEntries: StoredContributionEntry[] = [];
  const starterNoticeVisibleByYear = new Map<number, boolean>();

  interface StoredTaxYear {
    id: number;
    year: number;
    person_id: number | null;
    label: string | null;
    notes: string | null;
    version: number;
  }

  interface StoredTaxInstallment {
    id: number;
    tax_year_id: number;
    period_label: string;
    due_date: string;
    amount_due_minor: string | null;
    notes: string | null;
    version: number;
  }

  interface StoredTaxPayment {
    id: number;
    tax_year_id: number;
    installment_id: number | null;
    paid_on: string;
    amount_minor: string;
    processor_fee_minor: string;
    method_account_id: number | null;
    processor_name: string | null;
    site_url: string | null;
    notes: string | null;
    version: number;
  }

  interface StoredPinnedLink {
    id: number;
    label: string;
    url: string;
    tax_year_id: number | null;
    person_id: number | null;
    notes: string | null;
    version: number;
  }

  const taxYearsStore: StoredTaxYear[] = [];
  const taxInstallmentsStore: StoredTaxInstallment[] = [];
  const taxPaymentsStore: StoredTaxPayment[] = [];
  const pinnedLinksStore: StoredPinnedLink[] = [];

  interface StoredLoyaltyProgram {
    id: number;
    name: string;
    kind: string;
    unit: string;
    balance: string | null;
    balance_as_of: string | null;
    last_checked: string | null;
    expiration_policy: string | null;
    next_expiration_on: string | null;
    next_expiration_amount: string | null;
    login_url: string | null;
    login_username: string | null;
    notes: string | null;
    version: number;
    owner_ids: number[];
    linked_account_ids: number[];
  }

  const loyaltyProgramsStore: StoredLoyaltyProgram[] = [];
  const loyaltyActivitiesStore: LoyaltyActivityDto[] = [];

  const identityDocsStore: IdentityDocumentDto[] = [];
  const creditScoresStore: CreditScoreDto[] = [];
  let agendaSettings: AgendaSettingsDto = {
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
  const dispatchedAgendaKeys = new Set<string>();
  const customColumnDefsStore: CustomColumnDefDto[] = [];
  const customColumnValuesStore: CustomColumnValueDto[] = [];
  const attachmentsMetaStore: AttachmentMetaDto[] = [];
  const attachmentBlobsStore = new Map<number, string>();
  const VALID_CUSTOM_REGISTERS = new Set([
    "account",
    "balance_observation",
    "benefits_record",
    "budget_line",
    "contribution_entry",
    "contribution_limit",
    "credit_score",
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
    "snapshot",
    "tax_installment",
    "tax_payment",
    "tax_year",
    "vehicle",
  ]);
  const VALID_CUSTOM_TYPES = new Set(["text", "money", "date", "url", "boolean"]);

  function validateCustomValue(colType: string, raw: string): string {
    const trimmed = raw.trim();
    if (colType === "text") return trimmed;
    if (colType === "money") {
      if (!/^[+-]?\d+$/.test(trimmed)) throw new IpcClientError("invalid_constraint");
      return BigInt(trimmed).toString();
    }
    if (colType === "date") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) throw new IpcClientError("invalid_constraint");
      return trimmed;
    }
    if (colType === "url") {
      if (
        (!trimmed.startsWith("https://") && !trimmed.startsWith("http://")) ||
        /\s/.test(trimmed)
      ) {
        throw new IpcClientError("invalid_constraint");
      }
      const rest = trimmed.replace(/^https?:\/\//, "");
      if (!rest.split("/")[0]) throw new IpcClientError("invalid_constraint");
      return trimmed;
    }
    if (colType === "boolean") {
      if (trimmed !== "true" && trimmed !== "false") {
        throw new IpcClientError("invalid_constraint");
      }
      return trimmed;
    }
    throw new IpcClientError("invalid_constraint");
  }

  function decodeBase64Len(b64: string): number {
    const cleaned = b64.replace(/\s+/g, "");
    if (!cleaned) return 0;
    if (cleaned.length % 4 !== 0) throw new IpcClientError("invalid_constraint");
    const pad = cleaned.endsWith("==") ? 2 : cleaned.endsWith("=") ? 1 : 0;
    return (cleaned.length / 4) * 3 - pad;
  }

  function deriveDocLast4(docNumber?: string | null): string | null {
    if (!docNumber) return null;
    const alnum = docNumber.replace(/[^a-zA-Z0-9]/g, "");
    if (!alnum) return null;
    return alnum.length <= 4 ? alnum : alnum.slice(-4);
  }

  function materializeLoyaltyProgram(p: StoredLoyaltyProgram): LoyaltyProgramDto {
    const staleness =
      p.balance == null || !p.last_checked
        ? "unknown"
        : p.last_checked >= today
          ? "fresh"
          : "aging";
    return {
      id: p.id,
      name: p.name,
      kind: p.kind,
      unit: p.unit,
      balance: p.balance,
      balance_as_of: p.balance_as_of,
      last_checked: p.last_checked,
      staleness,
      expiration_policy: p.expiration_policy,
      next_expiration_on: p.next_expiration_on,
      next_expiration_amount: p.next_expiration_amount,
      login_id: p.login_url || p.login_username ? 800 + p.id : null,
      login_username: p.login_username,
      login_url: p.login_url,
      notes: p.notes,
      version: p.version,
      owner_ids: [...p.owner_ids],
      owners: p.owner_ids.map((pid, idx) => {
        const per = people.find((x) => x.id === pid);
        return {
          person_id: pid,
          preferred_name: per?.preferred_name ?? `person-${pid}`,
          color: per?.color ?? "#2D7FF9",
          position: idx + 1,
          share_weight: 1,
        };
      }),
      is_joint: p.owner_ids.length > 1,
      linked_accounts: p.linked_account_ids
        .map((aid) => accounts.find((a) => a.id === aid))
        .filter((a): a is AccountRowDto => Boolean(a))
        .map((a) => ({
          account_id: a.id,
          account_name: a.name,
          account_kind: a.kind,
        })),
    };
  }

  function materializePinnedLink(lk: StoredPinnedLink): PinnedLinkDto {
    return {
      id: lk.id,
      label: lk.label,
      url: lk.url,
      tax_year_id: lk.tax_year_id,
      person_id: lk.person_id,
      person_name:
        lk.person_id != null
          ? (people.find((p) => p.id === lk.person_id)?.preferred_name ?? null)
          : null,
      notes: lk.notes,
      version: lk.version,
    };
  }

  function materializeTaxYear(ty: StoredTaxYear): TaxYearDto {
    const insts = taxInstallmentsStore
      .filter((i) => i.tax_year_id === ty.id)
      .sort((a, b) => a.due_date.localeCompare(b.due_date) || a.id - b.id);
    const pays = taxPaymentsStore
      .filter((p) => p.tax_year_id === ty.id)
      .sort((a, b) => a.paid_on.localeCompare(b.paid_on) || a.id - b.id);

    const linkedByInst = new Map<number, bigint>();
    let unlinkedPool = 0n;
    let totalGross = 0n;
    let totalFees = 0n;
    let totalNet = 0n;

    for (const p of pays) {
      const taxPaid = BigInt(p.amount_minor);
      const fee = BigInt(p.processor_fee_minor);
      const totalCharged = taxPaid + fee;
      totalGross += totalCharged;
      totalFees += fee;
      totalNet += taxPaid;
      if (p.installment_id != null) {
        linkedByInst.set(p.installment_id, (linkedByInst.get(p.installment_id) ?? 0n) + taxPaid);
      } else {
        unlinkedPool += taxPaid;
      }
    }

    let knownDue = 0n;
    let hasUnknown = false;
    let poolLeft = unlinkedPool;
    const instDtos: TaxInstallmentDto[] = insts.map((inst) => {
      const linked = linkedByInst.get(inst.id) ?? 0n;
      if (inst.amount_due_minor == null) {
        hasUnknown = true;
        return {
          id: inst.id,
          tax_year_id: inst.tax_year_id,
          period_label: inst.period_label,
          due_date: inst.due_date,
          amount_due_minor: null,
          linked_net_minor: linked.toString(),
          unlinked_applied_minor: "0",
          allocated_net_minor: linked.toString(),
          remainder_minor: null,
          settled: false,
          notes: inst.notes,
          version: inst.version,
        };
      }
      const due = BigInt(inst.amount_due_minor);
      knownDue += due;
      const needAfterLinked = due > linked ? due - linked : 0n;
      const applied = poolLeft < needAfterLinked ? poolLeft : needAfterLinked;
      poolLeft -= applied;
      const allocated = linked + applied;
      const remainder = due > allocated ? due - allocated : 0n;
      return {
        id: inst.id,
        tax_year_id: inst.tax_year_id,
        period_label: inst.period_label,
        due_date: inst.due_date,
        amount_due_minor: inst.amount_due_minor,
        linked_net_minor: linked.toString(),
        unlinked_applied_minor: applied.toString(),
        allocated_net_minor: allocated.toString(),
        remainder_minor: remainder.toString(),
        settled: remainder === 0n,
        notes: inst.notes,
        version: inst.version,
      };
    });

    const totalDue = hasUnknown ? null : knownDue.toString();
    const remainingDue = hasUnknown
      ? null
      : (knownDue > totalNet ? knownDue - totalNet : 0n).toString();
    const yearCredit = totalNet > knownDue ? totalNet - knownDue : 0n;

    // Months left until final installment (or Jan next year)
    const todayYear = Number(today.slice(0, 4)) || ty.year;
    const todayMonth = Number(today.slice(5, 7)) || 1;
    const endYear = ty.year + 1;
    const endMonth = 1;
    const monthsLeft = Math.max(0, (endYear - todayYear) * 12 + (endMonth - todayMonth));

    const payDtos: TaxPaymentDto[] = pays.map((p) => {
      const taxPaid = BigInt(p.amount_minor);
      const fee = BigInt(p.processor_fee_minor);
      const totalCharged = taxPaid + fee;
      return {
        id: p.id,
        tax_year_id: p.tax_year_id,
        installment_id: p.installment_id,
        installment_label:
          p.installment_id != null
            ? (insts.find((i) => i.id === p.installment_id)?.period_label ?? null)
            : null,
        paid_on: p.paid_on,
        amount_minor: p.amount_minor,
        processor_fee_minor: p.processor_fee_minor,
        net_minor: taxPaid.toString(),
        total_charged_minor: totalCharged.toString(),
        method_account_id: p.method_account_id,
        method_account_name:
          p.method_account_id != null
            ? (accounts.find((a) => a.id === p.method_account_id)?.name ?? null)
            : null,
        processor_name: p.processor_name,
        site_url: p.site_url,
        has_confirmation_number: Boolean(secrets[`tax_payment:${p.id}:confirmation_number`]),
        has_eft_number: Boolean(secrets[`tax_payment:${p.id}:eft_number`]),
        notes: p.notes,
        version: p.version,
      };
    });

    return {
      id: ty.id,
      year: ty.year,
      person_id: ty.person_id,
      person_name:
        ty.person_id != null
          ? (people.find((p) => p.id === ty.person_id)?.preferred_name ?? null)
          : null,
      label: ty.label,
      notes: ty.notes,
      version: ty.version,
      known_due_minor: knownDue.toString(),
      total_due_minor: totalDue,
      has_unknown_installments: hasUnknown,
      total_gross_paid_minor: totalGross.toString(),
      total_fees_minor: totalFees.toString(),
      total_net_paid_minor: totalNet.toString(),
      remaining_due_minor: remainingDue,
      year_credit_minor: yearCredit.toString(),
      months_left: monthsLeft,
      installments: instDtos,
      payments: payDtos,
      pinned_links: pinnedLinksStore
        .filter((lk) => lk.tax_year_id === ty.id)
        .map(materializePinnedLink),
    };
  }

  function accountSubtypeRecord(acct: AccountRowDto): AccountSubtypeDto | undefined {
    if (!acct.subtype) return undefined;
    return subtypes.find((s) => s.account_kind === acct.kind && s.code === acct.subtype);
  }

  function computeSharedRoomStats(personId: number, subtypeId: number, taxYear: number) {
    const limit = contributionLimits.find(
      (l) => l.person_id === personId && l.subtype_id === subtypeId && l.tax_year === taxYear,
    );
    const matchingAccounts = accounts.filter((a) => {
      if (a.kind !== "retirement" && a.kind !== "education") return false;
      const st = accountSubtypeRecord(a);
      return st?.id === subtypeId && a.owner_ids[0] === personId;
    });
    const acctIds = new Set(matchingAccounts.map((a) => a.id));
    let empUsed = 0n;
    let erTotal = 0n;
    let roTotal = 0n;
    const perAcct = new Map<number, { emp: bigint; er: bigint; ro: bigint }>();
    for (const a of matchingAccounts) {
      perAcct.set(a.id, { emp: 0n, er: 0n, ro: 0n });
    }
    for (const e of contributionEntries) {
      if (e.tax_year !== taxYear || !acctIds.has(e.account_id)) continue;
      const amt = BigInt(e.amount_minor);
      const slot = perAcct.get(e.account_id);
      if (e.source === "employee") {
        empUsed += amt;
        if (slot) slot.emp += amt;
      } else if (e.source === "employer") {
        erTotal += amt;
        if (slot) slot.er += amt;
      } else if (e.source === "rollover") {
        roTotal += amt;
        if (slot) slot.ro += amt;
      }
    }
    const limitMinor = limit ? BigInt(limit.limit_amount_minor) : null;
    const remainingMinor = limitMinor !== null ? limitMinor - empUsed : null;
    const percentUsedBps =
      limitMinor !== null && limitMinor > 0n
        ? Number((empUsed * 10000n) / limitMinor)
        : null;
    const overLimit = remainingMinor !== null && remainingMinor < 0n;
    const at100 = limitMinor !== null && limitMinor > 0n && empUsed >= limitMinor;
    const at90 = percentUsedBps !== null && percentUsedBps >= 9000;
    const accountSummaries: ContributionAccountSummaryDto[] = matchingAccounts.map((a) => {
      const s = perAcct.get(a.id) ?? { emp: 0n, er: 0n, ro: 0n };
      return {
        account_id: a.id,
        account_name: a.name,
        ytd_employee_minor: s.emp.toString(),
        ytd_employer_minor: s.er.toString(),
        ytd_rollover_minor: s.ro.toString(),
      };
    });
    return {
      limit,
      empUsed,
      erTotal,
      roTotal,
      remainingMinor,
      percentUsedBps,
      overLimit,
      at100,
      at90,
      accountSummaries,
    };
  }

  function materializeLimit(l: StoredContributionLimit): ContributionLimitDto {
    const person = people.find((p) => p.id === l.person_id);
    const st = subtypes.find((s) => s.id === l.subtype_id);
    return {
      id: l.id,
      person_id: l.person_id,
      person_name: person?.preferred_name ?? `person-${l.person_id}`,
      subtype_id: l.subtype_id,
      account_kind: st?.account_kind ?? "retirement",
      subtype_code: st?.code ?? "other",
      subtype_label: st?.label ?? "Other",
      tax_year: l.tax_year,
      limit_amount_minor: l.limit_amount_minor,
      note: l.note,
      seeded: l.seeded,
      version: l.version,
    };
  }

  function materializeContributionEntry(e: StoredContributionEntry): ContributionEntryDto {
    const acct = accounts.find((a) => a.id === e.account_id);
    const st = acct ? accountSubtypeRecord(acct) : undefined;
    const ownerId = acct?.owner_ids[0] ?? null;
    const ownerName = acct?.owner_names[0] ?? null;
    let overLimit = false;
    let remStr: string | null = null;
    if (ownerId != null && st) {
      const stats = computeSharedRoomStats(ownerId, st.id, e.tax_year);
      overLimit = stats.overLimit;
      remStr = stats.remainingMinor !== null ? stats.remainingMinor.toString() : null;
    }
    return {
      id: e.id,
      account_id: e.account_id,
      account_name: acct?.name ?? `account-${e.account_id}`,
      account_kind: acct?.kind ?? "retirement",
      subtype_id: st?.id ?? null,
      subtype_label: st?.label ?? acct?.subtype ?? null,
      primary_owner_id: ownerId,
      primary_owner_name: ownerName,
      contributed_on: e.contributed_on,
      tax_year: e.tax_year,
      amount_minor: e.amount_minor,
      source: e.source,
      notes: e.notes,
      over_limit: overLimit,
      shared_remaining_room_minor: remStr,
      version: e.version,
    };
  }

  function divRoundHalfUp(num: bigint, den: bigint): bigint {
    if (den === 0n) return 0n;
    const sign = num < 0n ? -1n : 1n;
    const abs = num < 0n ? -num : num;
    return sign * ((abs * 2n + den) / (2n * den));
  }

  function monthlyShareMinor(amountMinor: string, cadence: string, timesPerYear?: number | null): bigint {
    const amt = BigInt(amountMinor);
    switch (cadence) {
      case "weekly":
        return divRoundHalfUp(amt * 52n, 12n);
      case "biweekly":
        return divRoundHalfUp(amt * 26n, 12n);
      case "semimonthly":
        return amt * 2n;
      case "monthly":
        return amt;
      case "quarterly":
        return divRoundHalfUp(amt * 4n, 12n);
      case "yearly":
      case "annual":
        return divRoundHalfUp(amt, 12n);
      case "times_per_year":
        return divRoundHalfUp(amt * BigInt(timesPerYear ?? 1), 12n);
      default:
        return amt;
    }
  }

  function monthBounds(year: number, month: number): { start: string; end: string } {
    const pad = (n: number) => String(n).padStart(2, "0");
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return {
      start: `${year}-${pad(month)}-01`,
      end: `${year}-${pad(month)}-${pad(lastDay)}`,
    };
  }

  function resolveBudgetLineSource(line: StoredBudgetLine): {
    label: string | null;
    amountMinor: string | null;
    cadence: string | null;
    monthlyMinor: string | null;
    payoffTargetDate: string | null;
    svc: ServiceDto | null;
  } {
    if (line.link_kind === "card_payoff" && line.linked_account_id != null) {
      const acct = accounts.find((a) => a.id === line.linked_account_id);
      const ex = cardExtrasByAccount[line.linked_account_id];
      const srcAmt = ex?.payoff_payment_amount_minor ?? null;
      const srcCad = ex?.payoff_cadence ?? "monthly";
      return {
        label: acct?.name ?? null,
        amountMinor: srcAmt,
        cadence: srcAmt ? srcCad : null,
        monthlyMinor: srcAmt ? monthlyShareMinor(srcAmt, srcCad).toString() : null,
        payoffTargetDate: ex?.payoff_target_date ?? null,
        svc: null,
      };
    }
    if (line.link_kind === "loan" && line.linked_account_id != null) {
      const acct = accounts.find((a) => a.id === line.linked_account_id);
      const det = loanDetails[line.linked_account_id];
      const srcAmt = det?.payoff_payment_amount_minor ?? det?.payment_amount_minor ?? null;
      const srcCad = det?.payoff_cadence ?? det?.payment_cadence ?? "monthly";
      return {
        label: acct?.name ?? null,
        amountMinor: srcAmt,
        cadence: srcAmt ? srcCad : null,
        monthlyMinor: srcAmt ? monthlyShareMinor(srcAmt, srcCad).toString() : null,
        payoffTargetDate: det?.payoff_target_date ?? null,
        svc: null,
      };
    }
    if (line.link_kind === "property_hoa" && line.linked_property_id != null) {
      const prop = properties.find((p) => p.id === line.linked_property_id);
      const srcAmt = prop?.hoa_amount_minor ?? null;
      const srcCad = prop?.hoa_cadence ?? "monthly";
      return {
        label: prop?.nickname ?? null,
        amountMinor: srcAmt,
        cadence: srcAmt ? srcCad : null,
        monthlyMinor: srcAmt ? monthlyShareMinor(srcAmt, srcCad).toString() : null,
        payoffTargetDate: null,
        svc: null,
      };
    }
    if (line.link_kind === "property_tax" && line.linked_property_id != null) {
      const prop = properties.find((p) => p.id === line.linked_property_id);
      const srcAmt = prop?.property_tax_amount_minor ?? null;
      const srcCad = prop?.property_tax_cadence ?? "annual";
      return {
        label: prop?.nickname ?? null,
        amountMinor: srcAmt,
        cadence: srcAmt ? srcCad : null,
        monthlyMinor: srcAmt ? monthlyShareMinor(srcAmt, srcCad).toString() : null,
        payoffTargetDate: null,
        svc: null,
      };
    }
    if (line.link_kind === "service" && line.linked_service_id != null) {
      const svc = services.find((s) => s.id === line.linked_service_id) ?? null;
      return {
        label: svc?.name ?? null,
        amountMinor: null,
        cadence: null,
        monthlyMinor: null,
        payoffTargetDate: null,
        svc,
      };
    }
    return {
      label: null,
      amountMinor: null,
      cadence: null,
      monthlyMinor: null,
      payoffTargetDate: null,
      svc: null,
    };
  }

  function materializeBudgetLine(line: StoredBudgetLine, monthEnd: string): BudgetLineDto {
    const share = monthlyShareMinor(line.amount_minor, line.cadence, line.times_per_year);
    const src = resolveBudgetLineSource(line);
    const effPrepaid = line.prepaid_through ?? src.svc?.prepaid_through ?? null;
    const prepaidSkips = Boolean(effPrepaid && effPrepaid >= monthEnd);
    const effMonthly = !line.included || prepaidSkips ? 0n : share;
    const sourceDiffers = Boolean(
      src.monthlyMinor != null && BigInt(src.monthlyMinor) !== share,
    );
    let taxRemainingDue: string | null = null;
    let taxMonthsLeft: number | null = null;
    if (line.link_kind === "tax_year" && line.linked_tax_year != null) {
      const matchedTy = taxYearsStore.find((ty) => ty.year === line.linked_tax_year);
      if (matchedTy) {
        const mat = materializeTaxYear(matchedTy);
        taxRemainingDue = mat.remaining_due_minor ?? null;
        taxMonthsLeft = mat.months_left;
      }
    }
    return {
      id: line.id,
      name: line.name,
      amount_minor: line.amount_minor,
      amount_kind: line.amount_kind,
      cadence: line.cadence,
      times_per_year: line.times_per_year,
      monthly_share_minor: share.toString(),
      effective_monthly_minor: effMonthly.toString(),
      due_rule_kind: line.due_rule_kind,
      due_day: line.due_day,
      due_date: line.due_date,
      pay_from_account_id: line.pay_from_account_id,
      pay_from_account_name:
        line.pay_from_account_id != null
          ? (accounts.find((a) => a.id === line.pay_from_account_id)?.name ?? null)
          : null,
      autopay: line.autopay,
      url: line.url,
      category: line.category,
      tag: line.tag,
      included: line.included,
      prepaid_through: line.prepaid_through,
      effective_prepaid_through: effPrepaid,
      prepaid_skips_this_month: prepaidSkips,
      link_kind: line.link_kind,
      linked_account_id: line.linked_account_id,
      linked_property_id: line.linked_property_id,
      linked_service_id: line.linked_service_id,
      linked_policy_ids: [...line.linked_policy_ids],
      linked_tax_year: line.linked_tax_year,
      source_label: src.label,
      source_amount_minor: src.amountMinor,
      source_cadence: src.cadence,
      source_monthly_minor: src.monthlyMinor,
      source_differs: sourceDiffers,
      payoff_target_date: src.payoffTargetDate,
      linked_service_started_on: src.svc?.started_on ?? null,
      linked_service_rate_text: src.svc?.rate_text ?? null,
      linked_service_rate_lock_ends_on: src.svc?.rate_lock_ends_on ?? null,
      tax_remaining_due_minor: taxRemainingDue,
      tax_months_left: taxMonthsLeft,
      notes: line.notes,
      version: line.version,
    };
  }

  function materializeEmployment(emp: StoredEmployment, monthStart: string, monthEnd: string): EmploymentDto {
    const share = monthlyShareMinor(emp.pay_amount_minor, emp.pay_cadence, emp.pay_times_per_year);
    const activeInMonth = emp.hired_on <= monthEnd && (!emp.ended_on || emp.ended_on >= monthStart);
    const countsThisMonth = emp.included && activeInMonth;
    const eff = countsThisMonth ? share : 0n;
    return {
      id: emp.id,
      person_id: emp.person_id,
      person_name: people.find((p) => p.id === emp.person_id)?.preferred_name ?? `person-${emp.person_id}`,
      employer_name: emp.employer_name,
      job_title: emp.job_title,
      hired_on: emp.hired_on,
      ended_on: emp.ended_on,
      work_phone: emp.work_phone,
      work_address: emp.work_address,
      pay_amount_minor: emp.pay_amount_minor,
      pay_cadence: emp.pay_cadence,
      pay_times_per_year: emp.pay_times_per_year,
      pay_basis: emp.pay_basis,
      included: emp.included,
      monthly_share_minor: share.toString(),
      counts_this_month: countsThisMonth,
      effective_monthly_minor: eff.toString(),
      payroll_url: emp.payroll_url,
      retirement_plan_url: emp.retirement_plan_url,
      employee_deferral_bps: emp.employee_deferral_bps,
      retirement_account_id: emp.retirement_account_id,
      retirement_account_name:
        emp.retirement_account_id != null
          ? (accounts.find((a) => a.id === emp.retirement_account_id)?.name ?? null)
          : null,
      match_description: emp.match_description,
      match_percent_bps: emp.match_percent_bps,
      annual_match_cap_minor: emp.annual_match_cap_minor,
      notes: emp.notes,
      version: emp.version,
      splits: emp.splits.map((s) => ({ ...s })),
    };
  }

  function materializeIncomeLine(inc: StoredIncomeLine): IncomeLineDto {
    const share = monthlyShareMinor(inc.amount_minor, inc.cadence, inc.times_per_year);
    const eff = inc.included ? share : 0n;
    return {
      id: inc.id,
      name: inc.name,
      person_id: inc.person_id,
      person_name:
        inc.person_id != null
          ? (people.find((p) => p.id === inc.person_id)?.preferred_name ?? null)
          : null,
      amount_minor: inc.amount_minor,
      cadence: inc.cadence,
      times_per_year: inc.times_per_year,
      included: inc.included,
      monthly_share_minor: share.toString(),
      effective_monthly_minor: eff.toString(),
      notes: inc.notes,
      version: inc.version,
    };
  }

  function civilDaysDiff(targetIso: string, baseIso: string): number | null {
    const parseIso = (s: string): number | null => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
      if (!m) return null;
      return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000);
    };
    const t = parseIso(targetIso);
    const b = parseIso(baseIso);
    return t !== null && b !== null ? t - b : null;
  }

  function needsReviewForAccount(row: AccountRowDto, asOfDate: string): boolean {
    if (row.opened_on && row.opened_on > asOfDate) return false;
    if (row.closed_on && row.closed_on <= asOfDate) return false;
    if (row.staleness === "stale") return true;
    if (row.staleness === "unknown") {
      if (!row.last_checked) return true;
      const days = civilDaysDiff(asOfDate, row.last_checked);
      return days === null || days > agingDays;
    }
    return false;
  }

  function nextAnnualFeeAnniversary(openedOn: string, asOfDate: string): string | null {
    const om = /^(\d{4})-(\d{2})-(\d{2})$/.exec(openedOn);
    const tm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(asOfDate);
    if (!om || !tm) return null;
    const openedYear = Number(om[1]);
    const openedMonth = Number(om[2]);
    const openedDay = Number(om[3]);
    let year = Math.max(Number(tm[1]), openedYear);
    for (let i = 0; i < 4; i += 1) {
      const lastDay = new Date(Date.UTC(year, openedMonth, 0)).getUTCDate();
      const day = Math.min(openedDay, lastDay);
      const cand = `${year}-${String(openedMonth).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      if (cand >= asOfDate && cand > openedOn) {
        return cand;
      }
      year += 1;
    }
    return null;
  }

  function evaluateAgendaItems(asOfDate: string): AgendaItemDto[] {
    const items: AgendaItemDto[] = [];
    const reportingCurrency = "USD";

    // 1. Document expiration
    for (const doc of identityDocsStore) {
      if (doc.expires_on) {
        const days = civilDaysDiff(doc.expires_on, asOfDate);
        if (days !== null && days <= agendaSettings.document_expiry_days) {
          items.push({
            item_key: `document_expiration:${doc.id}`,
            kind: "document_expiration",
            title: doc.person_name,
            subtitle: doc.issuing_region ? `${doc.doc_type} (${doc.issuing_region})` : doc.doc_type,
            source_table: "identity_document",
            source_id: doc.id,
            person_id: doc.person_id,
            person_name: doc.person_name,
            owner_ids: [doc.person_id],
            due_on: doc.expires_on,
            days_remaining: days,
            remaining_miles: null,
            mileage_cap: null,
            current_odometer_miles: null,
            percent_used_bps: null,
            amount_minor: null,
            currency: null,
            overdue: days < 0,
          });
        }
      }
    }

    // 2. Policy renewal & manual premium (no_autopay_warning + non-empty next_premium_on)
    for (const policy of policies) {
      const primaryOwnerId = policy.owner_ids[0] ?? null;
      const primaryOwnerName = policy.owner_names[0] ?? null;
      if (policy.renewal_date) {
        const days = civilDaysDiff(policy.renewal_date, asOfDate);
        if (days !== null && days <= agendaSettings.policy_renewal_days) {
          items.push({
            item_key: `policy_renewal:${policy.id}`,
            kind: "policy_renewal",
            title: policy.carrier_name,
            subtitle: policy.policy_type,
            source_table: "policy",
            source_id: policy.id,
            person_id: primaryOwnerId,
            person_name: primaryOwnerName,
            owner_ids: [...policy.owner_ids],
            due_on: policy.renewal_date,
            days_remaining: days,
            remaining_miles: null,
            mileage_cap: null,
            current_odometer_miles: null,
            percent_used_bps: null,
            amount_minor: policy.premium_amount_minor ?? null,
            currency: policy.premium_amount_minor ? reportingCurrency : null,
            overdue: days < 0,
          });
        }
      }
      if (policy.no_autopay_warning && policy.next_premium_on) {
        const days = civilDaysDiff(policy.next_premium_on, asOfDate);
        if (days !== null && days <= agendaSettings.manual_premium_days) {
          items.push({
            item_key: `manual_premium_due:${policy.id}`,
            kind: "manual_premium_due",
            title: policy.carrier_name,
            subtitle: policy.policy_type,
            source_table: "policy",
            source_id: policy.id,
            person_id: primaryOwnerId,
            person_name: primaryOwnerName,
            owner_ids: [...policy.owner_ids],
            due_on: policy.next_premium_on,
            days_remaining: days,
            remaining_miles: null,
            mileage_cap: null,
            current_odometer_miles: null,
            percent_used_bps: null,
            amount_minor: policy.premium_amount_minor ?? null,
            currency: policy.premium_amount_minor ? reportingCurrency : null,
            overdue: days < 0,
          });
        }
      }
    }

    // 3. Vehicle warranty date & mileage
    for (const vehicle of vehicles) {
      for (const w of vehicle.warranties) {
        if (w.end_date) {
          const days = civilDaysDiff(w.end_date, asOfDate);
          if (days !== null && days <= agendaSettings.warranty_days) {
            items.push({
              item_key: `warranty_date:${w.id}`,
              kind: "warranty_date",
              title: vehicle.nickname,
              subtitle: w.name,
              source_table: "vehicle_warranty",
              source_id: w.id,
              person_id: vehicle.owner_person_id,
              person_name: vehicle.owner_name,
              owner_ids: [vehicle.owner_person_id],
              due_on: w.end_date,
              days_remaining: days,
              remaining_miles: w.remaining_miles ?? null,
              mileage_cap: w.mileage_cap ?? null,
              current_odometer_miles: vehicle.current_odometer_miles ?? null,
              percent_used_bps: null,
              amount_minor: null,
              currency: null,
              overdue: days < 0,
            });
          }
        }
        if (w.remaining_miles != null && w.remaining_miles < agendaSettings.warranty_miles) {
          items.push({
            item_key: `warranty_mileage:${w.id}`,
            kind: "warranty_mileage",
            title: vehicle.nickname,
            subtitle: w.name,
            source_table: "vehicle_warranty",
            source_id: w.id,
            person_id: vehicle.owner_person_id,
            person_name: vehicle.owner_name,
            owner_ids: [vehicle.owner_person_id],
            due_on: w.end_date ?? null,
            days_remaining: w.end_date ? civilDaysDiff(w.end_date, asOfDate) : null,
            remaining_miles: w.remaining_miles,
            mileage_cap: w.mileage_cap ?? null,
            current_odometer_miles: vehicle.current_odometer_miles ?? null,
            percent_used_bps: null,
            amount_minor: null,
            currency: null,
            overdue: w.remaining_miles <= 0,
          });
        }
      }
    }

    // 4. Cards: promo APR end, signup bonus deadline (in_progress), annual fee due
    for (const acct of accounts) {
      if (acct.closed_on && acct.closed_on <= asOfDate) continue;
      if (acct.kind === "credit_card") {
        const card = buildCardRow(acct);
        const primaryOwnerId = acct.owner_ids[0] ?? null;
        const primaryOwnerName = acct.owner_names[0] ?? null;
        if (card.promo_apr_ends_on) {
          const days = civilDaysDiff(card.promo_apr_ends_on, asOfDate);
          if (days !== null && days <= agendaSettings.promo_rate_days) {
            items.push({
              item_key: `promo_rate_end:${acct.id}`,
              kind: "promo_rate_end",
              title: acct.name,
              subtitle: card.network ?? card.product ?? null,
              source_table: "account",
              source_id: acct.id,
              person_id: primaryOwnerId,
              person_name: primaryOwnerName,
              owner_ids: [...acct.owner_ids],
              due_on: card.promo_apr_ends_on,
              days_remaining: days,
              remaining_miles: null,
              mileage_cap: null,
              current_odometer_miles: null,
              percent_used_bps: null,
              amount_minor: null,
              currency: acct.currency,
              overdue: days < 0,
            });
          }
        }
        if (card.signup_bonus_status === "in_progress" && card.signup_bonus_deadline) {
          const days = civilDaysDiff(card.signup_bonus_deadline, asOfDate);
          if (days !== null && days <= agendaSettings.signup_bonus_days) {
            items.push({
              item_key: `signup_bonus_deadline:${acct.id}`,
              kind: "signup_bonus_deadline",
              title: acct.name,
              subtitle: card.signup_bonus_reward_text ?? null,
              source_table: "account",
              source_id: acct.id,
              person_id: primaryOwnerId,
              person_name: primaryOwnerName,
              owner_ids: [...acct.owner_ids],
              due_on: card.signup_bonus_deadline,
              days_remaining: days,
              remaining_miles: null,
              mileage_cap: null,
              current_odometer_miles: null,
              percent_used_bps: null,
              amount_minor: card.signup_bonus_spend_required_minor ?? null,
              currency: acct.currency,
              overdue: days < 0,
            });
          }
        }
        const feeDate =
          card.annual_fee_due_on ??
          (acct.annual_fee_minor && BigInt(acct.annual_fee_minor) > 0n && acct.opened_on
            ? nextAnnualFeeAnniversary(acct.opened_on, asOfDate)
            : null);
        if (feeDate) {
          const days = civilDaysDiff(feeDate, asOfDate);
          if (days !== null && days <= agendaSettings.annual_fee_days) {
            items.push({
              item_key: `annual_fee_due:${acct.id}`,
              kind: "annual_fee_due",
              title: acct.name,
              subtitle: card.product ?? card.network ?? null,
              source_table: "account",
              source_id: acct.id,
              person_id: primaryOwnerId,
              person_name: primaryOwnerName,
              owner_ids: [...acct.owner_ids],
              due_on: feeDate,
              days_remaining: days,
              remaining_miles: null,
              mileage_cap: null,
              current_odometer_miles: null,
              percent_used_bps: null,
              amount_minor: acct.annual_fee_minor ?? null,
              currency: acct.currency,
              overdue: days < 0,
            });
          }
        }
      }

      // 5. Cash accounts: promo_ends_on
      if (
        acct.kind === "checking" ||
        acct.kind === "savings" ||
        acct.kind === "cash" ||
        acct.kind === "gift_card"
      ) {
        const cash = buildCashRow(acct);
        if (cash.promo_ends_on) {
          const days = civilDaysDiff(cash.promo_ends_on, asOfDate);
          if (days !== null && days <= agendaSettings.promo_rate_days) {
            items.push({
              item_key: `promo_rate_end:${acct.id}`,
              kind: "promo_rate_end",
              title: acct.name,
              subtitle: cash.promo_text ?? null,
              source_table: "account",
              source_id: acct.id,
              person_id: acct.owner_ids[0] ?? null,
              person_name: acct.owner_names[0] ?? null,
              owner_ids: [...acct.owner_ids],
              due_on: cash.promo_ends_on,
              days_remaining: days,
              remaining_miles: null,
              mileage_cap: null,
              current_odometer_miles: null,
              percent_used_bps: null,
              amount_minor: null,
              currency: acct.currency,
              overdue: days < 0,
            });
          }
        }
      }
    }

    // 6. Tax installments (unsettled)
    for (const storedTy of taxYearsStore) {
      const ty = materializeTaxYear(storedTy);
      const ownerIds = ty.person_id != null ? [ty.person_id] : [];
      for (const inst of ty.installments) {
        if (inst.settled) continue;
        const days = civilDaysDiff(inst.due_date, asOfDate);
        if (days !== null && days <= agendaSettings.tax_installment_days) {
          items.push({
            item_key: `tax_installment_due:${inst.id}`,
            kind: "tax_installment_due",
            title: ty.label ? `${ty.year} ${ty.label}` : String(ty.year),
            subtitle: inst.period_label,
            source_table: "tax_installment",
            source_id: inst.id,
            person_id: ty.person_id ?? null,
            person_name: ty.person_name ?? null,
            owner_ids: ownerIds,
            due_on: inst.due_date,
            days_remaining: days,
            remaining_miles: null,
            mileage_cap: null,
            current_odometer_miles: null,
            percent_used_bps: null,
            amount_minor: inst.remainder_minor ?? null,
            currency: reportingCurrency,
            overdue: days < 0,
          });
        }
      }
    }

    // 7. Utility service rate-lock end
    for (const svc of services) {
      if (svc.rate_lock_ends_on) {
        const days = civilDaysDiff(svc.rate_lock_ends_on, asOfDate);
        if (days !== null && days <= agendaSettings.rate_lock_days) {
          items.push({
            item_key: `rate_lock_end:${svc.id}`,
            kind: "rate_lock_end",
            title: svc.name,
            subtitle: svc.provider_name,
            source_table: "service",
            source_id: svc.id,
            person_id: null,
            person_name: null,
            owner_ids: [],
            due_on: svc.rate_lock_ends_on,
            days_remaining: days,
            remaining_miles: null,
            mileage_cap: null,
            current_odometer_miles: null,
            percent_used_bps: null,
            amount_minor: null,
            currency: null,
            overdue: days < 0,
          });
        }
      }
    }

    // 8. Contribution room at 90% and 100% for asOfDate year
    const asOfYear = Number(asOfDate.slice(0, 4)) || 2026;
    const roomKeys = new Set<string>();
    for (const lim of contributionLimits) {
      if (lim.tax_year === asOfYear) {
        roomKeys.add(`${lim.person_id}:${lim.subtype_id}`);
      }
    }
    for (const key of roomKeys) {
      const [pidStr, stIdStr] = key.split(":");
      const pid = Number(pidStr);
      const stId = Number(stIdStr);
      const stats = computeSharedRoomStats(pid, stId, asOfYear);
      if (!stats.limit || BigInt(stats.limit.limit_amount_minor) <= 0n) continue;
      const kind = stats.at100
        ? "contribution_room_100"
        : stats.at90
          ? "contribution_room_90"
          : null;
      if (!kind) continue;
      const personName = people.find((p) => p.id === pid)?.preferred_name ?? `person-${pid}`;
      const stLabel = subtypes.find((s) => s.id === stId)?.label ?? `subtype-${stId}`;
      items.push({
        item_key: `${kind}:${pid}:${stId}:${asOfYear}`,
        kind,
        title: personName,
        subtitle: `${stLabel} (${asOfYear})`,
        source_table: "contribution_limit",
        source_id: stats.limit.id,
        person_id: pid,
        person_name: personName,
        owner_ids: [pid],
        due_on: null,
        days_remaining: null,
        remaining_miles: null,
        mileage_cap: null,
        current_odometer_miles: null,
        percent_used_bps: stats.percentUsedBps,
        amount_minor: stats.remainingMinor !== null ? stats.remainingMinor.toString() : null,
        currency: reportingCurrency,
        overdue: stats.overLimit,
      });
    }

    // 9. Unified multi-requirement sign-up bonus & requirement deadlines
    for (const rawBonus of signupBonusesStore) {
      if (rawBonus.status !== "active") continue;
      const acct = accounts.find((a) => a.id === rawBonus.account_id);
      if (!acct || acct.closed_on) continue;
      const view = hydrateSignupBonus(rawBonus, asOfDate);
      const primaryOwnerId = acct.owner_ids[0] ?? null;
      const primaryOwnerName =
        primaryOwnerId != null
          ? (people.find((p) => p.id === primaryOwnerId)?.preferred_name ?? null)
          : null;
      const rewardSummary =
        view.reward_text ||
        (view.reward_points
          ? `${view.reward_points} ${view.reward_unit ?? "pts"}`
          : view.reward_cash_minor
            ? `${view.reward_cash_minor} ${view.reward_currency ?? acct.currency}`
            : null);

      const reqDeadlines = view.requirements.filter(
        (r) => !r.satisfied && r.effective_deadline_on != null && r.days_remaining != null,
      );
      let emittedReq = false;
      for (const r of reqDeadlines) {
        if (r.days_remaining! <= agendaSettings.signup_bonus_days) {
          emittedReq = true;
          items.push({
            item_key: `signup_bonus_requirement:${r.id}`,
            kind: "signup_bonus_deadline",
            title: `${acct.name}: ${view.title}`,
            subtitle: r.label ?? rewardSummary,
            source_table: "signup_bonus_requirement",
            source_id: r.id,
            person_id: primaryOwnerId,
            person_name: primaryOwnerName,
            owner_ids: [...acct.owner_ids],
            due_on: r.effective_deadline_on!,
            days_remaining: r.days_remaining!,
            remaining_miles: null,
            mileage_cap: null,
            current_odometer_miles: null,
            percent_used_bps: null,
            amount_minor: r.target_amount_minor ?? null,
            currency: r.currency_code ?? acct.currency,
            overdue: r.days_remaining! < 0,
          });
        }
      }
      if (
        !emittedReq &&
        view.effective_deadline_on != null &&
        view.days_remaining != null &&
        view.days_remaining <= agendaSettings.signup_bonus_days
      ) {
        items.push({
          item_key: `signup_bonus:${view.id}`,
          kind: "signup_bonus_deadline",
          title: `${acct.name}: ${view.title}`,
          subtitle: rewardSummary,
          source_table: "signup_bonus",
          source_id: view.id,
          person_id: primaryOwnerId,
          person_name: primaryOwnerName,
          owner_ids: [...acct.owner_ids],
          due_on: view.effective_deadline_on,
          days_remaining: view.days_remaining,
          remaining_miles: null,
          mileage_cap: null,
          current_odometer_miles: null,
          percent_used_bps: null,
          amount_minor: view.reward_cash_minor ?? null,
          currency: view.reward_currency ?? acct.currency,
          overdue: view.days_remaining < 0,
        });
      }
    }

    // Strictly excludes stale/unknown balances, loyalty expirations, and prose notes.
    items.sort((a, b) => {
      const aNoDate = a.due_on == null ? 1 : 0;
      const bNoDate = b.due_on == null ? 1 : 0;
      if (aNoDate !== bNoDate) return aNoDate - bNoDate;
      const aDays = a.days_remaining ?? Number.MAX_SAFE_INTEGER;
      const bDays = b.days_remaining ?? Number.MAX_SAFE_INTEGER;
      if (aDays !== bDays) return aDays - bDays;
      const aMiles = a.remaining_miles ?? Number.MAX_SAFE_INTEGER;
      const bMiles = b.remaining_miles ?? Number.MAX_SAFE_INTEGER;
      if (aMiles !== bMiles) return aMiles - bMiles;
      if (a.kind !== b.kind) return a.kind.localeCompare(b.kind);
      return a.item_key.localeCompare(b.item_key);
    });

    return items;
  }

  function buildCardRow(a: AccountRowDto): CardRowDto {
    const ex = cardExtrasByAccount[a.id];
    const status = ex?.signup_bonus_status ?? "not_applicable";
    const deadline = ex?.signup_bonus_deadline ?? null;
    const daysLeft = deadline ? civilDaysDiff(deadline, today) : null;
    const urgent = status === "in_progress" && daysLeft !== null && daysLeft >= 0 && daysLeft <= 45;
    const payFromId = ex?.pay_from_account_id ?? null;
    const debitFromId = ex?.debit_draws_from_account_id ?? null;
    return {
      account: { ...a },
      has_full_number: Boolean(secrets[`card_extras:${a.id}:full_number`]),
      has_expiration: Boolean(secrets[`card_extras:${a.id}:expiration`]),
      has_cvv: Boolean(secrets[`card_extras:${a.id}:cvv`]),
      has_pin: Boolean(secrets[`card_extras:${a.id}:pin`]),
      network: ex?.network ?? null,
      product: ex?.product ?? null,
      annual_fee_due_on: ex?.annual_fee_due_on ?? null,
      promo_apr_ends_on: ex?.promo_apr_ends_on ?? null,
      payoff_payment_amount_minor: ex?.payoff_payment_amount_minor ?? null,
      payoff_cadence: ex?.payoff_cadence ?? null,
      payoff_target_date: ex?.payoff_target_date ?? null,
      signup_bonus_status: status,
      signup_bonus_spend_required_minor: ex?.signup_bonus_spend_required_minor ?? null,
      signup_bonus_spend_so_far_minor: ex?.signup_bonus_spend_so_far_minor ?? null,
      signup_bonus_deadline: deadline,
      signup_bonus_reward_text: ex?.signup_bonus_reward_text ?? null,
      signup_bonus_urgent: urgent,
      signup_bonus_days_left: daysLeft,
      autopay_kind: ex?.autopay_kind ?? null,
      autopay_day: ex?.autopay_day ?? null,
      pay_from_account_id: payFromId,
      pay_from_account_name:
        payFromId != null ? (accounts.find((x) => x.id === payFromId)?.name ?? null) : null,
      debit_draws_from_account_id: debitFromId,
      debit_draws_from_account_name:
        debitFromId != null ? (accounts.find((x) => x.id === debitFromId)?.name ?? null) : null,
      prior_products: (cardPriorProductsByAccount[a.id] ?? []).map((p) => ({ ...p })),
      authorized_users: (cardAuthorizedUsersByAccount[a.id] ?? []).map((u) => ({ ...u })),
      reward_rules: (cardRewardRulesByAccount[a.id] ?? []).map((r) => ({ ...r })),
      ...(() => {
        const linkedProg = loyaltyProgramsStore.find((p) => p.linked_account_ids.includes(a.id));
        if (!linkedProg) return {};
        return {
          loyalty_program_id: linkedProg.id,
          loyalty_program_name: linkedProg.name,
          loyalty_program_unit: linkedProg.unit,
          loyalty_points_balance: linkedProg.balance,
          loyalty_program_version: linkedProg.version,
        };
      })(),
    };
  }

  function buildCashRow(a: AccountRowDto): CashAccountRowDto {
    const ex = cashExtrasByAccount[a.id];
    return {
      account: { ...a },
      apy_bps: ex?.apy_bps ?? null,
      has_account_number: Boolean(secrets[`cash_account_extras:${a.id}:account_number`]),
      has_member_number: Boolean(secrets[`cash_account_extras:${a.id}:member_number`]),
      routing_number: ex?.routing_number ?? null,
      min_balance_waive_fee_minor: ex?.min_balance_waive_fee_minor ?? null,
      monthly_fee_minor: ex?.monthly_fee_minor ?? null,
      fee_waived_when: ex?.fee_waived_when ?? null,
      direct_deposit_req: ex?.direct_deposit_req ?? null,
      overdraft_limit_minor: ex?.overdraft_limit_minor ?? null,
      promo_text: ex?.promo_text ?? null,
      promo_ends_on: ex?.promo_ends_on ?? null,
      atm_rebate: ex?.atm_rebate ?? null,
    };
  }
  let defaultIncludeEntities = opts.defaultIncludeEntities ?? true;
  const sidebarLayouts = new Map<string, string[]>();
  const personOrders = new Map<string, number[]>();
  const sidebarBookKey = () => (mode === "hosted" ? hostUrl : bookPath) ?? "";
  if (opts.sidebarLayout) sidebarLayouts.set(sidebarBookKey(), opts.sidebarLayout);
  const storedSnapshots: SnapshotDto[] = opts.snapshots
    ? opts.snapshots.map((s) => ({
        ...s,
        buckets: s.buckets.map((b) => ({ ...b })),
        gaps: s.gaps.map((g) => ({ ...g })),
      }))
    : [];

  function computeLiveNetWorth(personId?: number | null, includeEntities?: boolean | null, ignored: readonly number[] = []) {
    const incEnt = includeEntities ?? defaultIncludeEntities;
    const bucketTotals = new Map<string, bigint>();
    const gaps: SnapshotDto["gaps"] = [];
    let total = 0n;

    const addBucket = (bucket: string, delta: bigint) => {
      bucketTotals.set(bucket, (bucketTotals.get(bucket) ?? 0n) + delta);
      total += delta;
    };

    const splitShare = (signed: bigint, ownerIds: number[]): bigint => {
      if (personId == null) return signed;
      if (!ownerIds.includes(personId)) return 0n;
      const count = BigInt(Math.max(1, ownerIds.length));
      const base = signed / count;
      const leftover = signed - base * count;
      return ownerIds[0] === personId ? base + leftover : base;
    };

    for (const r of accounts) {
      if (r.business && !incEnt) continue;
      if (personId != null && !r.owner_ids.includes(personId)) continue;
      if (r.owner_ids.length && r.owner_ids.every((id) => ignored.includes(id))) continue;
      if (isReceivedInflow(r)) continue;
      if (r.balance_minor == null) {
        gaps.push({ account_id: r.id, property_id: null, reason: "unknown_balance", label: r.name });
        continue;
      }
      const { converted, missingQuote } = resolveConvertedMinor(r);
      if (missingQuote || converted == null) {
        gaps.push({ account_id: r.id, property_id: null, reason: "missing_quote", label: r.name });
        continue;
      }
      const signed = r.bucket === "liability" ? -BigInt(converted) : BigInt(converted);
      addBucket(r.bucket, splitShare(signed, r.owner_ids));
    }

    for (const p of properties) {
      if (!p.counts_toward_net_worth) continue;
      if (p.business && !incEnt) continue;
      if (personId != null && !p.owner_ids.includes(personId)) continue;
      if (p.owner_ids.length && p.owner_ids.every((id) => ignored.includes(id))) continue;
      if (p.value_minor == null) {
        gaps.push({
          account_id: null,
          property_id: p.id,
          reason: "unknown_balance",
          label: p.nickname,
        });
        continue;
      }
      addBucket(p.bucket, splitShare(BigInt(p.value_minor), p.owner_ids));
    }

    return {
      as_of: today,
      person_id: personId ?? null,
      include_entities: incEnt,
      buckets: Array.from(bucketTotals.entries()).map(([bucket, amt]) => ({
        bucket,
        total_minor: amt.toString(),
      })),
      total_minor: total.toString(),
      gaps,
    };
  }

  function upsertComputedSnapshot(asOf: string, explicitRevise: boolean): SnapshotDto {
    const live = computeLiveNetWorth(null, defaultIncludeEntities);
    const existingIdx = storedSnapshots.findIndex((s) => s.as_of === asOf);
    const id =
      existingIdx >= 0
        ? storedSnapshots[existingIdx]!.id
        : storedSnapshots.reduce((m, s) => Math.max(m, s.id), 0) + 1;
    const wasImportedOrExisting = existingIdx >= 0 && explicitRevise;
    const snap: SnapshotDto = {
      id,
      as_of: asOf,
      origin: "computed",
      revised: wasImportedOrExisting,
      include_entities: defaultIncludeEntities,
      unallocated_minor: "0",
      buckets: live.buckets,
      total_minor: live.total_minor,
      gaps: live.gaps,
    };
    if (existingIdx >= 0) {
      storedSnapshots[existingIdx] = snap;
    } else {
      storedSnapshots.push(snap);
    }
    return snap;
  }

  function enrichProperty(p: PropertyRowDto): PropertyRowDto {
    const linkedLoan = p.linked_loan_id != null
      ? accounts.find((a) => a.id === p.linked_loan_id)
      : undefined;
    const loanBal = linkedLoan?.balance_minor ?? null;
    let equity: string | null = null;
    if (p.value_minor != null) {
      const valBig = BigInt(p.value_minor);
      const loanBig = loanBal != null ? BigInt(loanBal) : 0n;
      equity = (valBig - loanBig).toString();
    }
    return {
      ...p,
      linked_loan_name: linkedLoan?.name ?? null,
      linked_loan_balance_minor: loanBal,
      equity_minor: equity,
    };
  }

  function isClosedRow(closedOn: string | null | undefined): boolean {
    if (!closedOn) return false;
    const trimmed = closedOn.trim();
    if (!trimmed) return false;
    return trimmed <= today;
  }

  function applyCommonRegisterFilters(
    source: AccountRowDto[],
    filter: RegisterFilterDto | null | undefined,
  ): AccountRowDto[] {
    let rows = [...source];
    if (!filter?.include_closed) {
      rows = rows.filter((r) => !isClosedRow(r.closed_on));
    }
    if (filter?.include_entities === false) {
      rows = rows.filter((r) => !r.business);
    }
    if (filter?.person_id != null) {
      rows = rows.filter((r) => r.owner_ids.includes(filter.person_id!));
    }
    return rows;
  }

  function computePropertyFooter(rows: PropertyRowDto[]): PropertyFooterDto {
    const sumSubset = (sub: PropertyRowDto[]) => {
      let valTotal = 0n;
      let loanTotal = 0n;
      let eqTotal = 0n;
      let excluded = 0;
      for (const raw of sub) {
        if (isClosedRow(raw.closed_on)) {
          continue;
        }
        const p = enrichProperty(raw);
        if (p.value_minor == null) {
          excluded += 1;
          continue;
        }
        const v = BigInt(p.value_minor);
        const l = p.linked_loan_balance_minor ? BigInt(p.linked_loan_balance_minor) : 0n;
        valTotal += v;
        loanTotal += l;
        eqTotal += v - l;
      }
      return { valTotal, loanTotal, eqTotal, excluded };
    };
    const vis = sumSubset(rows);
    const all = sumSubset(properties.filter((p) => !isClosedRow(p.closed_on)));
    return {
      visible_value_total_minor: vis.valTotal.toString(),
      visible_linked_loan_total_minor: vis.loanTotal.toString(),
      visible_equity_total_minor: vis.eqTotal.toString(),
      household_value_total_minor: all.valTotal.toString(),
      visible_excluded_count: vis.excluded,
      household_excluded_count: all.excluded,
    };
  }

  const INVESTMENT_KIND_SET = new Set([
    "brokerage",
    "crypto_exchange",
    "crypto_wallet",
    "receivable",
    "expected_inflow",
    "other_asset",
  ]);

  function latestQuoteFor(baseCode: string): QuoteDto | null {
    const matching = quotes
      .filter((q) => q.base_code === baseCode && q.quote_currency === "USD" && q.as_of <= today)
      .sort((a, b) => (b.as_of === a.as_of ? b.id - a.id : b.as_of.localeCompare(a.as_of)));
    return matching[0] ?? null;
  }

  function resolveConvertedMinor(r: AccountRowDto): { converted: string | null; missingQuote: boolean } {
    if (r.balance_minor === null || r.balance_minor === undefined) {
      return { converted: null, missingQuote: false };
    }
    if (r.currency === "USD") {
      return { converted: r.balance_minor, missingQuote: false };
    }
    const q = latestQuoteFor(r.currency);
    if (!q) {
      return { converted: null, missingQuote: true };
    }
    const baseScale = currencies.find((c) => c.code === r.currency)?.scale ?? r.currency_scale ?? 2;
    const quoteScale = 2;
    const nativeVal = BigInt(r.balance_minor);
    const num = BigInt(q.numerator) * 10n ** BigInt(quoteScale);
    const den = BigInt(q.denominator) * 10n ** BigInt(baseScale);
    const converted = (nativeVal * num) / den;
    return { converted: converted.toString(), missingQuote: false };
  }

  function isReceivedInflow(r: AccountRowDto): boolean {
    if (r.kind !== "expected_inflow") return false;
    return inflows[r.id]?.status === "received";
  }

  function computeFooterAndSnapshot(rows: AccountRowDto[], personId?: number | null): {
    footer: FooterDto;
    snapshot: SnapshotDto;
  } {
    const computeSum = (subset: AccountRowDto[]) => {
      let total = 0n;
      let excluded = 0;
      let cardLimit = 0n;
      let pending = 0n;
      let fee = 0n;
      let openCardBalance = 0n;
      let sawOpenCardBalance = false;
      for (const r of subset) {
        const closed = isClosedRow(r.closed_on);
        const isDebt = r.kind === "credit_card" || r.kind === "loan";
        if (r.kind === "credit_card" && !closed) {
          const limitVal = r.credit_limit_minor ? BigInt(r.credit_limit_minor) : 0n;
          if (limitVal > 0n) cardLimit += limitVal;
          if (r.pending_amount_minor) pending += BigInt(r.pending_amount_minor);
          if (r.annual_fee_minor) fee += BigInt(r.annual_fee_minor);
          if (
            limitVal > 0n &&
            r.converted_balance_minor != null &&
            r.converted_balance_minor.trim() !== ""
          ) {
            openCardBalance += BigInt(r.converted_balance_minor);
            sawOpenCardBalance = true;
          }
        }
        if (isReceivedInflow(r)) {
          continue;
        }
        const nativeBal =
          r.balance_minor !== null && r.balance_minor !== undefined
            ? BigInt(r.balance_minor)
            : null;
        if (closed && (!isDebt || nativeBal === 0n)) {
          continue;
        }
        if (nativeBal === null) {
          excluded += 1;
          continue;
        }
        const { converted, missingQuote } = resolveConvertedMinor(r);
        if (missingQuote || converted === null) {
          excluded += 1;
          continue;
        }
        const amt = BigInt(converted);
        total += r.bucket === "liability" ? -amt : amt;
      }
      return { total, excluded, cardLimit, pending, fee, openCardBalance, sawOpenCardBalance };
    };

    const vis = computeSum(rows);
    const all = computeSum(accounts);

    let personShare: string | null = null;
    if (personId !== null && personId !== undefined) {
      let shareSum = 0n;
      for (const r of rows) {
        const closed = isClosedRow(r.closed_on);
        const isDebt = r.kind === "credit_card" || r.kind === "loan";
        const nativeBal = r.balance_minor ? BigInt(r.balance_minor) : null;
        if (closed && (!isDebt || nativeBal === 0n)) continue;
        if (!r.owner_ids.includes(personId) || nativeBal === null) continue;
        const amt = nativeBal;
        const signed = r.bucket === "liability" ? -amt : amt;
        const count = BigInt(Math.max(1, r.owner_ids.length));
        const base = signed / count;
        const leftover = signed - base * count;
        shareSum += r.owner_ids[0] === personId ? base + leftover : base;
      }
      personShare = shareSum.toString();
    }

    const bucketTotals = new Map<string, bigint>();
    const gaps: SnapshotDto["gaps"] = [];
    for (const r of accounts) {
      const closed = isClosedRow(r.closed_on);
      const isDebt = r.kind === "credit_card" || r.kind === "loan";
      if (isReceivedInflow(r)) {
        continue;
      }
      const nativeBal =
        r.balance_minor !== null && r.balance_minor !== undefined
          ? BigInt(r.balance_minor)
          : null;
      if (closed && (!isDebt || nativeBal === 0n)) {
        continue;
      }
      if (nativeBal === null) {
        gaps.push({ account_id: r.id, property_id: null, reason: "unknown_balance" });
        continue;
      }
      const { converted, missingQuote } = resolveConvertedMinor(r);
      if (missingQuote || converted === null) {
        gaps.push({ account_id: r.id, property_id: null, reason: "missing_quote" });
        continue;
      }
      const amt = BigInt(converted);
      const signed = r.bucket === "liability" ? -amt : amt;
      bucketTotals.set(r.bucket, (bucketTotals.get(r.bucket) ?? 0n) + signed);
    }

    let propertyTotal = 0n;
    for (const prop of properties) {
      if (!prop.counts_toward_net_worth) continue;
      if (prop.acquired_on && prop.acquired_on > today) continue;
      if (prop.closed_on && prop.closed_on <= today) continue;
      if (prop.value_minor === null || prop.value_minor === undefined) {
        gaps.push({ account_id: null, property_id: prop.id, reason: "unknown_balance" });
        continue;
      }
      const val = BigInt(prop.value_minor);
      propertyTotal += val;
      bucketTotals.set(prop.bucket, (bucketTotals.get(prop.bucket) ?? 0n) + val);
    }

    const totalMinor = (all.total + propertyTotal).toString();

    return {
      footer: {
        visible_total_minor: vis.total.toString(),
        person_share_minor: personShare,
        household_total_minor: all.total.toString(),
        visible_excluded_count: vis.excluded,
        household_excluded_count: all.excluded,
        credit_limit_total_minor: vis.cardLimit.toString(),
        pending_total_minor: vis.pending.toString(),
        annual_fee_total_minor: vis.fee.toString(),
        open_card_balance_total_minor: vis.sawOpenCardBalance
          ? vis.openCardBalance.toString()
          : null,
      },
      snapshot: {
        id: 1,
        as_of: today,
        origin: "computed",
        revised: false,
        include_entities: true,
        unallocated_minor: "0",
        buckets: Array.from(bucketTotals.entries()).map(([bucket, val]) => ({
          bucket,
          total_minor: val.toString(),
        })),
        total_minor: totalMinor,
        gaps,
      },
    };
  }

  function ensureUnlocked() {
    if (!unlocked) {
      throw new IpcClientError("locked");
    }
  }

  const transport: IpcTransport = {
    async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
      calls.push({ command, args });

      switch (command) {
        case "get_device_settings":
          return {
            ...settings,
            recent_books: [...(settings.recent_books ?? [])],
            recent_hosted_books: settings.recent_hosted_books?.map((entry) => ({ ...entry })),
            hidden_nav_screens: [...(settings.hidden_nav_screens ?? [])],
            ignored_person_ids_by_screen: normalizeIgnoredPeopleByScreen(settings.ignored_person_ids_by_screen),
            contributions_ignored_person_ids: [...(settings.contributions_ignored_person_ids ?? [])],
          } as T;

        case "save_device_settings": {
          const next = args?.settings as DeviceSettingsDto;
          if (next.clipboard_clear_seconds !== undefined) {
            clipboardClearCustomized = true;
          }
          settings = {
            ...next,
            recent_books: normalizeRecentBooks(next.recent_books),
            hidden_nav_screens: normalizeHiddenNavScreens(next.hidden_nav_screens),
            ignored_person_ids_by_screen: normalizeIgnoredPeopleByScreen(next.ignored_person_ids_by_screen),
            contributions_ignored_person_ids: normalizeIgnoredPersonIds(next.contributions_ignored_person_ids),
            auto_collapse_sidebar_in_spreadsheet: next.auto_collapse_sidebar_in_spreadsheet ?? false,
            auto_collapse_header_in_spreadsheet: next.auto_collapse_header_in_spreadsheet ?? false,
          };
          return undefined as T;
        }

        case "validate_passphrase": {
          const first = String(args?.first ?? "");
          const second = String(args?.second ?? "");
          if (first.length === 0) return { ok: false, error: "empty" } as T;
          if (Array.from(first).length < 8) return { ok: false, error: "too_short" } as T;
          if (first !== second) return { ok: false, error: "mismatch" } as T;
          return { ok: true, error: null } as T;
        }

        case "create_book": {
          const req = args?.req as CreateBookReq;
          if (!req.acknowledged_loss) {
            throw new IpcClientError("loss_not_acknowledged");
          }
          if (Array.from(req.passphrase).length < 8) {
            throw new IpcClientError("too_short");
          }
          if (req.passphrase !== req.confirmed) {
            throw new IpcClientError("mismatch");
          }
          if (nonEmptyPaths.has(req.path.trim())) {
            throw new IpcClientError("directory_not_empty");
          }
          mode = "embedded";
          hostUrl = null;
          disconnected = false;
          unlocked = true;
          bookPath = req.path;
          timeZone = req.time_zone;
          settings = {
            ...settings,
            recent_books: recordRecentBookPath(settings.recent_books, req.path),
            last_opened_mode: "embedded",
          };
          if (opts.people === undefined) {
            people.length = 0;
          }
          if (opts.accounts === undefined) {
            accounts.length = 0;
          }
          return {
            unlocked: true,
            path: bookPath,
            mode,
            time_zone: timeZone,
            idle_minutes: idleMinutes,
            reporting_currency: bookReportingCurrency,
            reporting_scale: defaultCurrencyScale(bookReportingCurrency),
            today,
            fresh_days: freshDays,
            aging_days: agingDays,
            include_entities: defaultIncludeEntities,
            sidebar_layout: unlocked && !disconnected ? sidebarLayouts.get(sidebarBookKey()) : undefined,
          } satisfies BookStatusDto as T;
        }

        case "saved_credentials_status": {
          const paths = args?.paths as string[];
          const urls = args?.host_urls as string[];
          return {
            available: keyringAvailable,
            saved_book_paths: keyringAvailable
              ? [...new Set(paths.slice(0, 32).map((path) => path.trim()))]
                .filter((path) => savedBookPassphrases.has(path))
              : [],
            saved_host_urls: keyringAvailable
              ? [...new Set(urls.slice(0, 32).map(normalizeHostedUrl))]
                .filter((url) => savedHostedTokens.has(url))
              : [],
          } as T;
        }

        case "forget_saved_credential": {
          const target = String(args?.target ?? "");
          if (args?.kind === "local") {
            savedBookPassphrases.delete(target.trim());
          } else {
            savedHostedTokens.delete(normalizeHostedUrl(target));
          }
          return undefined as T;
        }

        case "open_book":
        case "unlock_saved_book": {
          let req: OpenBookReq;
          if (command === "unlock_saved_book") {
            const path = String(args?.path ?? "").trim();
            const passphrase = savedBookPassphrases.get(path);
            if (!keyringAvailable || passphrase === undefined) {
              throw new IpcClientError(keyringAvailable ? "not_found" : "keychain_unavailable");
            }
            req = { path, passphrase };
          } else {
            req = args?.req as OpenBookReq;
          }
          if (req.passphrase === "wrong-passphrase") {
            if (command === "unlock_saved_book") {
              savedBookPassphrases.delete(req.path.trim());
            }
            throw new IpcClientError("wrong_passphrase");
          }
          if (keyringAvailable && req.remember_passphrase === true) {
            savedBookPassphrases.set(req.path.trim(), req.passphrase);
          } else if (keyringAvailable && req.remember_passphrase === false) {
            savedBookPassphrases.delete(req.path.trim());
          }
          mode = "embedded";
          hostUrl = null;
          disconnected = false;
          unlocked = true;
          bookPath = req.path;
          settings = {
            ...settings,
            recent_books: recordRecentBookPath(settings.recent_books, req.path),
            last_opened_mode: "embedded",
          };
          return {
            unlocked: true,
            path: bookPath,
            mode,
            time_zone: timeZone,
            idle_minutes: idleMinutes,
            reporting_currency: bookReportingCurrency,
            reporting_scale: defaultCurrencyScale(bookReportingCurrency),
            today,
            fresh_days: freshDays,
            aging_days: agingDays,
            include_entities: defaultIncludeEntities,
            sidebar_layout: unlocked && !disconnected ? sidebarLayouts.get(sidebarBookKey()) : undefined,
          } satisfies BookStatusDto as T;
        }

        case "lock_book":
          unlocked = false;
          dispatchedAgendaKeys.clear();
          return undefined as T;

        case "book_status":
          return {
            unlocked: unlocked && !disconnected,
            path: unlocked && mode === "embedded" ? bookPath : null,
            time_zone: unlocked ? timeZone : null,
            idle_minutes: idleMinutes,
            reporting_currency: bookReportingCurrency,
            reporting_scale: defaultCurrencyScale(bookReportingCurrency),
            today: unlocked ? today : null,
            mode,
            host_url: hostUrl,
            schema_mismatch: schemaMismatch,
            disconnected,
            is_mobile: isMobile,
            keychain_has_token: keychainHasToken,
            fresh_days: freshDays,
            aging_days: agingDays,
            include_entities: defaultIncludeEntities,
            sidebar_layout: unlocked && !disconnected ? sidebarLayouts.get(sidebarBookKey()) : undefined,
          } satisfies BookStatusDto as T;

        case "connect_hosted":
        case "connect_saved_hosted": {
          let req: ConnectHostedReq;
          if (command === "connect_saved_hosted") {
            const savedReq = args?.req as ConnectSavedHostedReq;
            const token = savedHostedTokens.get(normalizeHostedUrl(savedReq.url));
            if (!keyringAvailable || token === undefined) {
              throw new IpcClientError(keyringAvailable ? "not_found" : "keychain_unavailable");
            }
            req = { ...savedReq, token };
          } else {
            req = args?.req as ConnectHostedReq;
          }
          const trimmedUrl = (req.url ?? "").trim();
          if (!/^https:\/\//i.test(trimmedUrl)) {
            throw new IpcClientError("insecure_scheme");
          }
          if (trimmedUrl.includes("redirect.test")) {
            throw new IpcClientError("redirect_rejected");
          }
          if ((req.trusted_cert_pem ?? "").includes("BAD_CERT")) {
            throw new IpcClientError("certificate_rejected");
          }
          if (!req.trust_public_roots && !(req.trusted_cert_pem ?? "").trim()) {
            throw new IpcClientError("certificate_rejected");
          }
          if (req.trust_public_roots && trimmedUrl.includes("private-ca.test")) {
            throw new IpcClientError("certificate_rejected");
          }
          const normalizedUrl = normalizeHostedUrl(trimmedUrl);
          if (req.token === "bad-token") {
            if (command === "connect_saved_hosted") {
              savedHostedTokens.delete(normalizedUrl);
            }
            throw new IpcClientError("unauthorized");
          }
          if (!isMobile) {
            settings = {
              ...settings,
              last_opened_mode: "hosted",
              recent_hosted_books: normalizedUrl ? [
                {
                  url: normalizedUrl,
                  trust_public_roots: Boolean(req.trust_public_roots),
                  trusted_cert_pem: req.trusted_cert_pem.trim() || null,
                },
                ...(settings.recent_hosted_books ?? []).filter((entry) => entry.url !== normalizedUrl),
              ].slice(0, 10) : settings.recent_hosted_books,
            };
          }
          if (keyringAvailable && normalizedUrl) {
            if (req.save_to_keychain === true) {
              savedHostedTokens.set(normalizedUrl, req.token);
            } else if (req.save_to_keychain === false) {
              savedHostedTokens.delete(normalizedUrl);
            }
          }
          mode = "hosted";
          hostUrl = trimmedUrl;
          unlocked = true;
          disconnected = false;
          if (isMobile && req.save_to_keychain) {
            keychainHasToken = true;
          }
          return {
            unlocked: true,
            path: null,
            time_zone: timeZone,
            idle_minutes: idleMinutes,
            reporting_currency: "USD",
            reporting_scale: 2,
            today,
            mode: "hosted",
            host_url: hostUrl,
            schema_mismatch: schemaMismatch,
            disconnected: false,
            is_mobile: isMobile,
            keychain_has_token: keychainHasToken,
            sidebar_layout: unlocked && !disconnected ? sidebarLayouts.get(sidebarBookKey()) : undefined,
          } satisfies BookStatusDto as T;
        }

        case "unlock_from_keychain": {
          if (args && "os_unlock_confirmed" in args) {
            throw new IpcClientError("invalid_constraint");
          }
          if (!keychainHasToken) {
            throw new IpcClientError("unauthorized");
          }
          if (disconnected) {
            unlocked = false;
            return {
              unlocked: false,
              path: null,
              time_zone: null,
              idle_minutes: idleMinutes,
              reporting_currency: "USD",
              reporting_scale: 2,
              today: null,
              mode: "hosted",
              host_url: hostUrl,
              schema_mismatch: schemaMismatch,
              disconnected: true,
              is_mobile: isMobile,
              keychain_has_token: keychainHasToken,
            } satisfies BookStatusDto as T;
          }
          mode = "hosted";
          unlocked = true;
          return {
            unlocked: true,
            path: null,
            time_zone: timeZone,
            idle_minutes: idleMinutes,
            reporting_currency: "USD",
            reporting_scale: 2,
            today,
            mode: "hosted",
            host_url: hostUrl,
            schema_mismatch: schemaMismatch,
            disconnected: false,
            is_mobile: isMobile,
            keychain_has_token: keychainHasToken,
            sidebar_layout: unlocked && !disconnected ? sidebarLayouts.get(sidebarBookKey()) : undefined,
          } satisfies BookStatusDto as T;
        }

        case "clear_mobile_keychain_token": {
          keychainHasToken = false;
          unlocked = false;
          return undefined as T;
        }

        case "hosted_request_backup": {
          ensureUnlocked();
          if (mode !== "hosted") {
            throw new IpcClientError("hosted_mode_unsupported");
          }
          if (schemaMismatch) {
            throw new IpcClientError("schema_mismatch");
          }
          return { backup_completed: true } satisfies HostedBackupResultDto as T;
        }

        case "list_people": {
          ensureUnlocked();
          const ranks = new Map(personOrders.get(sidebarBookKey())?.map((id, index) => [id, index]));
          return [...people].sort((a, b) =>
            (ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size),
          ) as T;
        }

        case "create_person": {
          ensureUnlocked();
          const req = args?.req as CreatePersonReq;
          const created: PersonDto = {
            id: people.length + 1,
            legal_name: req.legal_name,
            preferred_name: req.preferred_name,
            kind: req.kind,
            color: req.color,
            relationship: req.relationship ?? null,
            archived: false,
          };
          people.push(created);
          return created as T;
        }

        case "list_accounts": {
          ensureUnlocked();
          const filter = (args?.filter ?? {}) as RegisterFilterDto;
          let rows = applyCommonRegisterFilters(accounts, filter);
          if (filter.kinds && filter.kinds.length > 0) {
            rows = rows.filter((r) => filter.kinds!.includes(r.kind));
          }
          if (filter.filter_field && filter.filter_value) {
            const needle = filter.filter_value.toLowerCase();
            rows = rows.filter((r) => {
              const val = readAccountFilterField(r, filter.filter_field!);
              return val !== null && val !== undefined && String(val).toLowerCase().includes(needle);
            });
          }
          const { footer, snapshot } = computeFooterAndSnapshot(rows, filter.person_id);
          return {
            rows,
            footer,
            snapshot,
            filterable_fields: [
              "name",
              "kind",
              "bucket",
              "last_checked",
              "last4",
              "notes",
              "credit_limit",
              "annual_fee",
              "due_day",
            ],
          } satisfies AccountsViewDto as T;
        }

        case "create_account": {
          ensureUnlocked();
          const req = args?.req as CreateAccountReq;
          const ownerIds = [req.primary_owner_id, ...req.additional_owner_ids];
          const primary = people.find((p) => p.id === req.primary_owner_id);
          const ownerNames = ownerIds.map(
            (id) => people.find((p) => p.id === id)?.preferred_name ?? `person-${id}`,
          );
          const created = makeQaRow({
            id: accounts.length + 1,
            name: req.name,
            kind: req.kind,
            subtype: req.subtype ?? null,
            currency: req.currency,
            currency_scale: defaultCurrencyScale(req.currency),
            bucket: req.bucket ?? (req.kind === "credit_card" ? "liability" : "cash"),
            business: Boolean(req.business),
            credit_limit_minor: req.credit_limit_minor ?? null,
            annual_fee_minor: req.annual_fee_minor ?? null,
            due_day: req.due_day ?? null,
            statement_close_day: req.statement_close_day ?? null,
            last4: req.last4 ?? null,
            login_url: req.login_url ?? null,
            login_username: req.login_username ?? null,
            notes: req.notes ?? null,
            has_secret_note: Boolean(req.secret_note),
            owner_ids: ownerIds,
            owner_names: ownerNames,
            primary_owner_color: primary?.color ?? "#2D7FF9",
            is_joint: ownerIds.length > 1,
          });
          accounts.push(created);
          return created as T;
        }

        case "needs_review": {
          ensureUnlocked();
          const rows = accounts
            .filter((r) => needsReviewForAccount(r, today))
            .map((r) => ({ ...r }));
          const { footer, snapshot } = computeFooterAndSnapshot(rows);
          return {
            rows,
            footer,
            snapshot,
            today,
          } satisfies NeedsReviewDto as T;
        }

        case "get_nav_counts": {
          ensureUnlocked();
          let reviewCount = 0;
          let registerCount = 0;
          let creditCardsCount = 0;
          let bankAccountsCount = 0;
          let investmentsCount = 0;
          let retirementCount = 0;
          let educationAccountCount = 0;
          let assetsPropertyCount = 0;
          for (const r of accounts) {
            if (r.opened_on && r.opened_on > today) continue;
            if (isClosedRow(r.closed_on)) continue;
            if (needsReviewForAccount(r, today)) {
              reviewCount += 1;
            }
            if (r.business && !defaultIncludeEntities) continue;
            registerCount += 1;
            if (r.kind === "credit_card" || r.kind === "debit_card") {
              creditCardsCount += 1;
            }
            if (
              r.kind === "checking" ||
              r.kind === "savings" ||
              r.kind === "cash" ||
              r.kind === "gift_card"
            ) {
              bankAccountsCount += 1;
            }
            if (INVESTMENT_KIND_SET.has(r.kind)) {
              investmentsCount += 1;
            }
            if (r.kind === "retirement") {
              retirementCount += 1;
            }
            if (r.kind === "education") {
              educationAccountCount += 1;
            }
            if (r.kind === "loan") {
              assetsPropertyCount += 1;
            }
          }
          for (const p of properties) {
            if (p.acquired_on && p.acquired_on > today) continue;
            if (isClosedRow(p.closed_on)) continue;
            if (p.business && !defaultIncludeEntities) continue;
            assetsPropertyCount += 1;
          }
          assetsPropertyCount += vehicles.filter(
            (v) => !(v.business && !defaultIncludeEntities),
          ).length;
          const insuranceCount = policies.filter(
            (p) => !(p.business && !defaultIncludeEntities),
          ).length;
          const linkedServiceIds = new Set<number>();
          for (const bl of budgetLines) {
            if (bl.linked_service_id != null) {
              linkedServiceIds.add(bl.linked_service_id);
            }
          }
          const unlinkedServicesCount = services.filter((s) => !linkedServiceIds.has(s.id)).length;
          const currentYear = Number(today.slice(0, 4)) || 2026;
          const contributionsCount = contributionEntries.filter(
            (e) => e.tax_year === currentYear,
          ).length;
          const scoreKeys = new Set<string>();
          for (const s of creditScoresStore) {
            scoreKeys.add(`${s.person_id}:${s.bureau.trim().toLowerCase()}`);
          }
          return {
            review_count: reviewCount,
            agenda_count: evaluateAgendaItems(today).length,
            register_count: registerCount,
            credit_cards_count: creditCardsCount,
            bank_accounts_count: bankAccountsCount,
            investments_count: investmentsCount,
            retirement_count: retirementCount,
            education_count: educationAccountCount + educationCoursesStore.length,
            benefits_count: benefits.length,
            assets_property_count: assetsPropertyCount,
            insurance_count: insuranceCount,
            budget_count: budgetLines.length + unlinkedServicesCount,
            contributions_count: contributionsCount,
            tax_count: taxYearsStore.length,
            loyalty_count: loyaltyProgramsStore.length,
            identity_count: identityDocsStore.length + scoreKeys.size,
            net_worth_count: storedSnapshots.length,
          } satisfies NavCountsDto as T;
        }

        case "parse_money_input": {
          const input = String(args?.input ?? "");
          const currencyCode = String(args?.currency_code ?? "USD");
          return parseExactDecimalToMinor(input, defaultCurrencyScale(currencyCode)) as T;
        }

        case "save_balance": {
          ensureUnlocked();
          const req = args?.req as SaveBalanceReq;
          const idx = accounts.findIndex((a) => a.id === req.account_id);
          if (idx < 0) {
            throw new IpcClientError("not_found");
          }
          const existing = accounts[idx]!;
          if (forceNextConflict || req.expected_version !== existing.version) {
            forceNextConflict = false;
            existing.version += 1;
            const { footer, snapshot } = computeFooterAndSnapshot(accounts);
            return {
              outcome: "conflict",
              current_version: existing.version,
              row: { ...existing },
              footer,
              snapshot,
            } satisfies SaveBalanceResponseDto as T;
          }
          undoStack.push({ ...existing });

          if (req.edit.kind === "confirm_unchanged") {
            existing.last_checked = today;
            existing.staleness = existing.balance_minor !== null ? "fresh" : "unknown";
            existing.version += 1;
            const { footer, snapshot } = computeFooterAndSnapshot(accounts);
            return {
              outcome: "confirmed",
              row: { ...existing },
              footer,
              snapshot,
            } satisfies SaveBalanceResponseDto as T;
          }

          existing.balance_minor = req.edit.amount_minor;
          existing.converted_balance_minor = req.edit.amount_minor;
          existing.last_checked = today;
          existing.staleness = req.edit.amount_minor === null ? "unknown" : "fresh";
          existing.version += 1;
          balanceObservationsStore.push({
            id: nextBalanceObsId++,
            account_id: existing.id,
            amount_minor: req.edit.amount_minor,
            currency_code: existing.currency,
            as_of: req.edit.as_of,
            recorded_at: Math.floor(Date.now() / 1000) + nextBalanceObsId,
            source: "manual",
            correction_of: null,
          });
          const { footer, snapshot } = computeFooterAndSnapshot(accounts);
          return {
            outcome: "applied",
            row: { ...existing },
            footer,
            snapshot,
          } satisfies SaveBalanceResponseDto as T;
        }

        case "undo_last": {
          ensureUnlocked();
          const prev = undoStack.pop();
          if (!prev) {
            return { status: "refused", reason: "empty" } satisfies UndoResponseDto as T;
          }
          const idx = accounts.findIndex((a) => a.id === prev.id);
          if (idx >= 0) {
            accounts[idx] = { ...prev };
          }
          const { footer, snapshot } = computeFooterAndSnapshot(accounts);
          return {
            status: "undone",
            row: { ...prev },
            footer,
            snapshot,
          } satisfies UndoResponseDto as T;
        }

        case "search_book": {
          ensureUnlocked();
          const q = String(args?.query ?? "").trim().toLowerCase();
          if (!q) return [] as T;
          const hits: SearchHitDto[] = [];
          for (const a of accounts) {
            if (a.name.toLowerCase().includes(q)) {
              hits.push({ table: "account", record_id: a.id, field: "name", label: a.name });
            }
            if (a.notes && a.notes.toLowerCase().includes(q)) {
              hits.push({ table: "account", record_id: a.id, field: "notes", label: a.name });
            }
            if (a.last4 && a.last4.toLowerCase().includes(q)) {
              hits.push({ table: "account", record_id: a.id, field: "last4", label: a.name });
            }
          }
          return hits as T;
        }

        case "reveal_secret": {
          ensureUnlocked();
          const req = args?.req as SecretFieldReq;
          const key = `${req.entity}:${req.id}:${req.field}`;
          return { value: secrets[key] ?? null } as T;
        }

        case "copy_secret_to_clipboard": {
          ensureUnlocked();
          return {
            copied: true,
            auto_clear_supported: autoClearSupported,
            clear_after_seconds: clipboardClearCustomized
              ? (settings.clipboard_clear_seconds ?? 30)
              : 30,
          } satisfies CopySecretDto as T;
        }

        case "open_login_url": {
          const url = String(args?.url ?? "");
          if (!isHttpUrl(url)) {
            throw new IpcClientError("invalid_url");
          }
          return undefined as T;
        }

        case "list_currencies":
          ensureUnlocked();
          return currencies.map((c) => ({ ...c })) as T;

        case "upsert_currency": {
          ensureUnlocked();
          const req = args?.req as UpsertCurrencyReq;
          const code = req.code.trim().toUpperCase();
          const existing = currencies.find((c) => c.code === code);
          if (existing) {
            existing.scale = req.scale;
            return { ...existing } as T;
          }
          const created: CurrencyDto = { code, scale: req.scale };
          currencies.push(created);
          return { ...created } as T;
        }

        case "list_quotes":
          ensureUnlocked();
          return quotes.map((q) => ({ ...q })) as T;

        case "add_quote": {
          ensureUnlocked();
          const req = args?.req as AddQuoteReq;
          const nextId = quotes.reduce((m, q) => Math.max(m, q.id), 0) + 1;
          const created: QuoteDto = {
            id: nextId,
            base_code: req.base_code.trim().toUpperCase(),
            quote_currency: req.quote_currency.trim().toUpperCase(),
            numerator: req.numerator,
            denominator: req.denominator,
            as_of: req.as_of,
          };
          quotes.push(created);
          return { ...created } as T;
        }

        case "delete_quote": {
          ensureUnlocked();
          const id = Number(args?.quote_id);
          const idx = quotes.findIndex((q) => q.id === id);
          if (idx >= 0) {
            quotes.splice(idx, 1);
          }
          return undefined as T;
        }

        case "list_investments": {
          ensureUnlocked();
          const filter = (args?.filter ?? {}) as RegisterFilterDto;
          const invAccounts = applyCommonRegisterFilters(
            accounts.filter((a) => INVESTMENT_KIND_SET.has(a.kind)),
            filter,
          );
          const rows: InvestmentRowDto[] = invAccounts.map((a) => {
            const { converted, missingQuote } = resolveConvertedMinor(a);
            const inflow = inflows[a.id];
            return {
              account: {
                ...a,
                converted_balance_minor: converted,
              },
              counterparty_name: receivables[a.id] ?? null,
              inflow_reason: inflow?.reason ?? null,
              inflow_tax_year: inflow?.tax_year ?? null,
              inflow_status:
                a.kind === "expected_inflow" ? (inflow?.status ?? "open") : null,
              inflow_received_on: inflow?.received_on ?? null,
              missing_quote: missingQuote,
            };
          });
          const { footer, snapshot } = computeFooterAndSnapshot(invAccounts);
          return { rows, footer, snapshot } satisfies InvestmentsViewDto as T;
        }

        case "set_receivable_detail": {
          ensureUnlocked();
          const req = args?.req as SetReceivableDetailReq;
          receivables[req.account_id] = req.counterparty_name;
          return {
            account_id: req.account_id,
            counterparty_name: req.counterparty_name,
          } satisfies ReceivableDetailDto as T;
        }

        case "set_expected_inflow_detail": {
          ensureUnlocked();
          const req = args?.req as SetExpectedInflowDetailReq;
          const detail: ExpectedInflowDetailDto = {
            account_id: req.account_id,
            reason: req.reason ?? null,
            tax_year: req.tax_year ?? null,
            status: req.status,
            received_on: req.received_on ?? null,
          };
          inflows[req.account_id] = detail;
          const invAccounts = accounts.filter(
            (a) => !a.closed_on && INVESTMENT_KIND_SET.has(a.kind),
          );
          const { footer, snapshot } = computeFooterAndSnapshot(invAccounts);
          return { detail, footer, snapshot } satisfies ExpectedInflowUpdateDto as T;
        }

        case "list_account_subtypes": {
          ensureUnlocked();
          const kindFilter = args?.account_kind as string | null | undefined;
          return subtypes
            .filter((s) => !kindFilter || s.account_kind === kindFilter)
            .map((s) => ({ ...s })) as T;
        }

        case "add_account_subtype": {
          ensureUnlocked();
          const req = args?.req as AddAccountSubtypeReq;
          const nextId = subtypes.reduce((m, s) => Math.max(m, s.id), 0) + 1;
          const created: AccountSubtypeDto = {
            id: nextId,
            account_kind: req.account_kind,
            code: req.code.trim().toLowerCase(),
            label: req.label.trim(),
            seeded: false,
          };
          subtypes.push(created);
          return { ...created } as T;
        }

        case "list_retirement_and_education": {
          ensureUnlocked();
          const filter = (args?.filter ?? {}) as RegisterFilterDto;
          const retAccounts = applyCommonRegisterFilters(
            accounts.filter((a) => a.kind === "retirement" || a.kind === "education"),
            filter,
          );
          const rows: RetirementEducationRowDto[] = retAccounts.map((a) => {
            const det = retirementDetails[a.id];
            const custId = det?.custodian_person_id ?? null;
            const custName =
              custId != null
                ? (people.find((p) => p.id === custId)?.preferred_name ?? null)
                : null;
            const st = subtypes.find((s) => s.account_kind === a.kind && s.code === a.subtype);
            const currentYear = Number(today.slice(0, 4)) || 2026;
            const ytdEmp = contributionEntries
              .filter(
                (e) =>
                  e.account_id === a.id &&
                  e.tax_year === currentYear &&
                  e.source === "employee",
              )
              .reduce((acc, e) => acc + BigInt(e.amount_minor), 0n);
            const ownerId = a.owner_ids[0];
            const sharedStats =
              ownerId != null && st ? computeSharedRoomStats(ownerId, st.id, currentYear) : null;
            return {
              account: { ...a },
              subtype_id: st?.id ?? null,
              subtype_label: st?.label ?? a.subtype ?? null,
              has_account_number: Boolean(
                det?.has_account_number || secrets[`retirement_education_detail:${a.id}:account_number`],
              ),
              custodian_person_id: custId,
              custodian_name: custName,
              accepts_employer_contributions: Boolean(det?.accepts_employer_contributions),
              beneficiaries: (beneficiariesByAccount[a.id] ?? []).map((b) => ({ ...b })),
              ytd_employee_contributions_minor: ytdEmp.toString(),
              shared_owner_room_minor:
                sharedStats?.remainingMinor != null
                  ? sharedStats.remainingMinor.toString()
                  : null,
            };
          });
          const { footer, snapshot } = computeFooterAndSnapshot(retAccounts);
          return { rows, footer, snapshot } satisfies RetirementEducationViewDto as T;
        }

        case "set_retirement_education_detail": {
          ensureUnlocked();
          const req = args?.req as SetRetirementEducationDetailReq;
          const secretKey = `retirement_education_detail:${req.account_id}:account_number`;
          if (req.clear_account_number) {
            delete secrets[secretKey];
          } else if (req.account_number) {
            secrets[secretKey] = req.account_number;
          }
          const acct = accounts.find((a) => a.id === req.account_id);
          if (acct && req.last4 !== undefined) {
            acct.last4 = req.last4;
          }
          const hasNum = Boolean(secrets[secretKey]);
          retirementDetails[req.account_id] = {
            has_account_number: hasNum,
            custodian_person_id: req.custodian_person_id ?? null,
            accepts_employer_contributions: req.accepts_employer_contributions,
          };
          const custName =
            req.custodian_person_id != null
              ? (people.find((p) => p.id === req.custodian_person_id)?.preferred_name ?? null)
              : null;
          return {
            account_id: req.account_id,
            has_account_number: hasNum,
            custodian_person_id: req.custodian_person_id ?? null,
            custodian_name: custName,
            accepts_employer_contributions: req.accepts_employer_contributions,
          } satisfies RetirementEducationDetailDto as T;
        }

        case "set_account_beneficiaries": {
          ensureUnlocked();
          const req = args?.req as SetAccountBeneficiariesReq;
          const saved: BeneficiaryDto[] = req.beneficiaries.map((b, idx) => ({
            id: idx + 1,
            account_id: req.account_id,
            person_id: b.person_id,
            person_name:
              people.find((p) => p.id === b.person_id)?.preferred_name ?? `person-${b.person_id}`,
            percent_bps: b.percent_bps ?? null,
          }));
          beneficiariesByAccount[req.account_id] = saved;
          return saved.map((b) => ({ ...b })) as T;
        }

        case "list_benefits_records": {
          ensureUnlocked();
          const personId = args?.person_id as number | null | undefined;
          return benefits
            .filter((b) => personId == null || b.person_id === personId)
            .map((b) => ({ ...b })) as T;
        }

        case "create_benefits_record": {
          ensureUnlocked();
          const req = args?.req as CreateBenefitsRecordReq;
          const nextId = benefits.reduce((m, b) => Math.max(m, b.id), 0) + 1;
          const created: BenefitsRecordDto = {
            id: nextId,
            person_id: req.person_id,
            person_name:
              people.find((p) => p.id === req.person_id)?.preferred_name ??
              `person-${req.person_id}`,
            program_name: req.program_name,
            login_id: req.login_url || req.login_username ? 900 + nextId : null,
            login_username: req.login_username ?? null,
            login_url: req.login_url ?? null,
            notes: req.notes ?? null,
            version: 1,
          };
          benefits.push(created);
          return { ...created } as T;
        }

        case "update_benefits_record": {
          ensureUnlocked();
          const req = args?.req as UpdateBenefitsRecordReq;
          const existing = benefits.find((b) => b.id === req.id);
          if (!existing) {
            throw new IpcClientError("not_found");
          }
          existing.person_id = req.person_id;
          existing.person_name =
            people.find((p) => p.id === req.person_id)?.preferred_name ??
            `person-${req.person_id}`;
          existing.program_name = req.program_name;
          existing.login_url = req.login_url ?? null;
          existing.login_username = req.login_username ?? null;
          existing.notes = req.notes ?? null;
          existing.version += 1;
          return { ...existing } as T;
        }

        case "delete_benefits_record": {
          ensureUnlocked();
          const id = Number(args?.id);
          const idx = benefits.findIndex((b) => b.id === id);
          if (idx >= 0) {
            benefits.splice(idx, 1);
          }
          return undefined as T;
        }

        case "list_loans": {
          ensureUnlocked();
          const filter = (args?.filter ?? {}) as RegisterFilterDto;
          const loanAccounts = applyCommonRegisterFilters(
            accounts.filter((a) => a.kind === "loan"),
            filter,
          );
          const rows: LoanRowDto[] = loanAccounts.map((a) => {
            const det = loanDetails[a.id];
            const prop =
              det?.linked_property_id != null
                ? properties.find((p) => p.id === det.linked_property_id)
                : properties.find((p) => p.linked_loan_id === a.id);
            return {
              account: { ...a },
              interest_rate_bps: det?.interest_rate_bps ?? null,
              payment_amount_minor: det?.payment_amount_minor ?? null,
              payment_cadence: det?.payment_cadence ?? null,
              next_due_on: det?.next_due_on ?? null,
              original_amount_minor: det?.original_amount_minor ?? null,
              payoff_payment_amount_minor: det?.payoff_payment_amount_minor ?? null,
              payoff_cadence: det?.payoff_cadence ?? null,
              payoff_target_date: det?.payoff_target_date ?? null,
              linked_property_id: det?.linked_property_id ?? prop?.id ?? null,
              linked_property_nickname: prop?.nickname ?? null,
              linked_vehicle_id: det?.linked_vehicle_id ?? null,
            };
          });
          const { footer, snapshot } = computeFooterAndSnapshot(loanAccounts);
          return { rows, footer, snapshot } satisfies LoansViewDto as T;
        }

        case "set_loan_detail": {
          ensureUnlocked();
          const req = args?.req as SetLoanDetailReq;
          const { account_id, ...rest } = req;
          loanDetails[account_id] = rest;
          const acct = accounts.find((a) => a.id === account_id);
          if (!acct) throw new IpcClientError("not_found");
          const prop =
            rest.linked_property_id != null
              ? properties.find((p) => p.id === rest.linked_property_id)
              : undefined;
          return {
            account: { ...acct },
            interest_rate_bps: rest.interest_rate_bps ?? null,
            payment_amount_minor: rest.payment_amount_minor ?? null,
            payment_cadence: rest.payment_cadence ?? null,
            next_due_on: rest.next_due_on ?? null,
            original_amount_minor: rest.original_amount_minor ?? null,
            payoff_payment_amount_minor: rest.payoff_payment_amount_minor ?? null,
            payoff_cadence: rest.payoff_cadence ?? null,
            payoff_target_date: rest.payoff_target_date ?? null,
            linked_property_id: rest.linked_property_id ?? null,
            linked_property_nickname: prop?.nickname ?? null,
            linked_vehicle_id: rest.linked_vehicle_id ?? null,
          } satisfies LoanRowDto as T;
        }

        case "list_properties": {
          ensureUnlocked();
          const filter = (args?.filter ?? {}) as PropertyFilterDto;
          let visible = [...properties];
          if (!filter.include_closed) {
            visible = visible.filter((p) => !isClosedRow(p.closed_on));
          }
          if (filter.include_entities === false) {
            visible = visible.filter((p) => !p.business);
          }
          if (filter.person_id != null) {
            visible = visible.filter((p) => p.owner_ids.includes(filter.person_id!));
          }
          const rows = visible.map(enrichProperty);
          const footer = computePropertyFooter(visible);
          const { snapshot } = computeFooterAndSnapshot(accounts);
          return { rows, footer, snapshot } satisfies PropertiesViewDto as T;
        }

        case "create_property": {
          ensureUnlocked();
          const req = args?.req as CreatePropertyReq;
          const nextId = properties.reduce((m, p) => Math.max(m, p.id), 0) + 1;
          const ownerIds = [req.primary_owner_id, ...(req.additional_owner_ids ?? [])];
          const primary = people.find((p) => p.id === req.primary_owner_id);
          const ownerNames = ownerIds.map(
            (id) => people.find((p) => p.id === id)?.preferred_name ?? `person-${id}`,
          );
          const created: PropertyRowDto = {
            id: nextId,
            nickname: req.nickname,
            kind: req.kind,
            street: req.street ?? null,
            locality: req.locality ?? null,
            region: req.region ?? null,
            postal_code: req.postal_code ?? null,
            country: req.country ?? null,
            acquired_on: req.acquired_on ?? null,
            closed_on: req.closed_on ?? null,
            value_minor: null,
            value_as_of: null,
            value_basis: req.value_basis ?? null,
            hoa_amount_minor: req.hoa_amount_minor ?? null,
            hoa_cadence: req.hoa_cadence ?? null,
            property_tax_amount_minor: req.property_tax_amount_minor ?? null,
            property_tax_cadence: req.property_tax_cadence ?? null,
            linked_loan_id: req.linked_loan_id ?? null,
            linked_loan_name: null,
            linked_loan_balance_minor: null,
            linked_policy_id: req.linked_policy_id ?? null,
            equity_minor: null,
            bucket: req.bucket ?? "real_estate",
            counts_toward_net_worth: req.counts_toward_net_worth ?? true,
            business: Boolean(req.business),
            notes: req.notes ?? null,
            version: 1,
            owner_ids: ownerIds,
            owner_names: ownerNames,
            primary_owner_color: primary?.color ?? "#2D7FF9",
            is_joint: ownerIds.length > 1,
          };
          properties.push(created);
          return enrichProperty(created) as T;
        }

        case "update_property": {
          ensureUnlocked();
          const req = args?.req as UpdatePropertyReq;
          const existing = properties.find((p) => p.id === req.id);
          if (!existing) throw new IpcClientError("not_found");
          const ownerIds = [req.primary_owner_id, ...(req.additional_owner_ids ?? [])];
          existing.nickname = req.nickname;
          existing.kind = req.kind;
          existing.street = req.street ?? null;
          existing.locality = req.locality ?? null;
          existing.region = req.region ?? null;
          existing.postal_code = req.postal_code ?? null;
          existing.country = req.country ?? null;
          existing.acquired_on = req.acquired_on ?? null;
          existing.closed_on = req.closed_on ?? null;
          existing.value_basis = req.value_basis ?? null;
          existing.hoa_amount_minor = req.hoa_amount_minor ?? null;
          existing.hoa_cadence = req.hoa_cadence ?? null;
          existing.property_tax_amount_minor = req.property_tax_amount_minor ?? null;
          existing.property_tax_cadence = req.property_tax_cadence ?? null;
          existing.linked_loan_id = req.linked_loan_id ?? null;
          existing.bucket = req.bucket;
          existing.counts_toward_net_worth = req.counts_toward_net_worth;
          existing.business = req.business;
          existing.notes = req.notes ?? null;
          existing.owner_ids = ownerIds;
          existing.owner_names = ownerIds.map(
            (id) => people.find((p) => p.id === id)?.preferred_name ?? `person-${id}`,
          );
          existing.is_joint = ownerIds.length > 1;
          existing.version += 1;
          return enrichProperty(existing) as T;
        }

        case "save_property_value": {
          ensureUnlocked();
          const req = args?.req as SavePropertyValueReq;
          const existing = properties.find((p) => p.id === req.property_id);
          if (!existing) throw new IpcClientError("not_found");
          existing.value_minor = req.amount_minor ?? null;
          existing.value_as_of = req.as_of;
          existing.version += 1;
          const visible = properties.filter((p) => !p.closed_on);
          const footer = computePropertyFooter(visible);
          const { snapshot } = computeFooterAndSnapshot(accounts);
          return {
            row: enrichProperty(existing),
            footer,
            snapshot,
          } satisfies SavePropertyValueResponseDto as T;
        }

        case "net_worth_overview": {
          ensureUnlocked();
          const filter = (args?.filter ?? {}) as NetWorthFilterDto;
          const live = computeLiveNetWorth(filter.person_id, filter.include_entities, filter.ignored_person_ids);
          return {
            live,
            snapshots: storedSnapshots.map((s) => ({
              ...s,
              buckets: s.buckets.map((b) => ({ ...b })),
              gaps: s.gaps.map((g) => ({ ...g })),
            })),
            default_include_entities: defaultIncludeEntities,
          } satisfies NetWorthOverviewDto as T;
        }

        case "snapshot_now": {
          ensureUnlocked();
          return upsertComputedSnapshot(today, true) as T;
        }

        case "delete_snapshot": {
          ensureUnlocked();
          const id = Number(args?.snapshot_id);
          const idx = storedSnapshots.findIndex((s) => s.id === id);
          if (idx >= 0) {
            storedSnapshots.splice(idx, 1);
          }
          return undefined as T;
        }

        case "revise_snapshot": {
          ensureUnlocked();
          const asOf = String(args?.as_of ?? today);
          return upsertComputedSnapshot(asOf, true) as T;
        }

        case "set_include_entities": {
          ensureUnlocked();
          defaultIncludeEntities = Boolean(args?.include);
          return defaultIncludeEntities as T;
        }

        case "list_policies":
          ensureUnlocked();
          return policies.map((p) => ({
            ...p,
            coverages: p.coverages.map((c) => ({ ...c })),
            beneficiaries: p.beneficiaries.map((b) => ({ ...b })),
          })) as T;

        case "create_policy": {
          ensureUnlocked();
          const req = args?.req as CreatePolicyReq;
          const nextId = policies.reduce((m, p) => Math.max(m, p.id), 0) + 1;
          if (req.policy_number) {
            secrets[`policy:${nextId}:policy_number`] = req.policy_number;
          }
          const ownerIds = [req.primary_owner_id, ...(req.additional_owner_ids ?? [])];
          const primary = people.find((p) => p.id === req.primary_owner_id);
          const created: PolicyRowDto = {
            id: nextId,
            policy_type: req.policy_type,
            carrier_name: req.carrier_name,
            has_policy_number: Boolean(req.policy_number),
            last4: req.last4 ?? null,
            term_start: req.term_start ?? null,
            term_end: req.term_end ?? null,
            renewal_date: req.renewal_date ?? null,
            premium_amount_minor: req.premium_amount_minor ?? null,
            premium_cadence: req.premium_cadence ?? null,
            next_premium_on: req.next_premium_on ?? null,
            autopay: Boolean(req.autopay),
            pay_from_account_id: req.pay_from_account_id ?? null,
            pay_from_account_name: null,
            agent_name: req.agent_name ?? null,
            agent_email: req.agent_email ?? null,
            agent_phone: req.agent_phone ?? null,
            agent_company: req.agent_company ?? null,
            login_id: null,
            login_username: req.login_username ?? null,
            login_url: req.login_url ?? null,
            linked_property_id: req.linked_property_id ?? null,
            linked_property_nickname:
              properties.find((pr) => pr.id === req.linked_property_id)?.nickname ?? null,
            linked_vehicle_ids: req.linked_vehicle_ids ?? [],
            death_benefit_minor: req.death_benefit_minor ?? null,
            cash_value_minor: null,
            cash_value_as_of: null,
            cash_value_bucket: req.cash_value_bucket ?? "retirement",
            cash_value_counts_toward_net_worth: Boolean(req.cash_value_counts_toward_net_worth),
            no_autopay_warning: Boolean(req.no_autopay_warning),
            business: Boolean(req.business),
            notes: req.notes ?? null,
            version: 1,
            owner_ids: ownerIds,
            owner_names: ownerIds.map(
              (id) => people.find((p) => p.id === id)?.preferred_name ?? `person-${id}`,
            ),
            primary_owner_color: primary?.color ?? "#2D7FF9",
            is_joint: ownerIds.length > 1,
            coverages: [],
            beneficiaries: [],
          };
          policies.push(created);
          return { ...created } as T;
        }

        case "update_policy": {
          ensureUnlocked();
          const req = args?.req as UpdatePolicyReq;
          const existing = policies.find((p) => p.id === req.id);
          if (!existing) throw new IpcClientError("not_found");
          if (req.clear_policy_number) {
            delete secrets[`policy:${req.id}:policy_number`];
            existing.has_policy_number = false;
          } else if (req.policy_number) {
            secrets[`policy:${req.id}:policy_number`] = req.policy_number;
            existing.has_policy_number = true;
          }
          existing.policy_type = req.policy_type;
          existing.carrier_name = req.carrier_name;
          existing.last4 = req.last4 ?? null;
          existing.term_start = req.term_start ?? null;
          existing.term_end = req.term_end ?? null;
          existing.notes = req.notes ?? null;
          existing.renewal_date = req.renewal_date ?? null;
          existing.premium_amount_minor = req.premium_amount_minor ?? null;
          existing.premium_cadence = req.premium_cadence ?? null;
          existing.login_url = req.login_url?.trim() || null;
          existing.login_username = req.login_username?.trim() || null;
          existing.next_premium_on = req.next_premium_on ?? null;
          existing.autopay = Boolean(req.autopay);
          existing.no_autopay_warning = Boolean(req.no_autopay_warning);
          existing.death_benefit_minor = req.death_benefit_minor ?? null;
          existing.cash_value_bucket = req.cash_value_bucket;
          existing.cash_value_counts_toward_net_worth = req.cash_value_counts_toward_net_worth;
          existing.business = req.business;
          existing.version += 1;
          return { ...existing } as T;
        }

        case "delete_policy": {
          ensureUnlocked();
          const id = Number(args?.policy_id);
          const idx = policies.findIndex((p) => p.id === id);
          if (idx >= 0) policies.splice(idx, 1);
          return undefined as T;
        }

        case "set_policy_coverages": {
          ensureUnlocked();
          const req = args?.req as SetPolicyCoveragesReq;
          const p = policies.find((item) => item.id === req.policy_id);
          if (!p) throw new IpcClientError("not_found");
          const saved: PolicyCoverageDto[] = req.coverages.map((c, idx) => ({
            id: idx + 1,
            policy_id: req.policy_id,
            name: c.name,
            limit_amount_minor: c.limit_amount_minor ?? null,
            deductible_amount_minor: c.deductible_amount_minor ?? null,
            premium_allocation_minor: c.premium_allocation_minor ?? null,
            vehicle_id: c.vehicle_id ?? null,
            vehicle_nickname:
              vehicles.find((v) => v.id === c.vehicle_id)?.nickname ?? null,
          }));
          p.coverages = saved;
          return saved.map((c) => ({ ...c })) as T;
        }

        case "set_policy_beneficiaries": {
          ensureUnlocked();
          const req = args?.req as SetPolicyBeneficiariesReq;
          const p = policies.find((item) => item.id === req.policy_id);
          if (!p) throw new IpcClientError("not_found");
          const saved: PolicyBeneficiaryDto[] = req.beneficiaries.map((b, idx) => ({
            id: idx + 1,
            policy_id: req.policy_id,
            person_id: b.person_id,
            person_name:
              people.find((per) => per.id === b.person_id)?.preferred_name ??
              `person-${b.person_id}`,
            percent_bps: b.percent_bps ?? null,
          }));
          p.beneficiaries = saved;
          return saved.map((b) => ({ ...b })) as T;
        }

        case "save_policy_cash_value": {
          ensureUnlocked();
          const req = args?.req as SavePolicyCashValueReq;
          const p = policies.find((item) => item.id === req.policy_id);
          if (!p) throw new IpcClientError("not_found");
          p.cash_value_minor = req.amount_minor ?? null;
          p.cash_value_as_of = req.as_of;
          if (req.amount_minor != null) {
            p.cash_value_counts_toward_net_worth = true;
          }
          p.version += 1;
          const { snapshot } = computeFooterAndSnapshot(accounts);
          return { row: { ...p }, snapshot } satisfies SavePolicyCashValueResponseDto as T;
        }

        case "list_vehicles":
          ensureUnlocked();
          return vehicles.map((v) => ({
            ...v,
            warranties: v.warranties.map((w) => ({
              ...w,
              remaining_miles:
                w.mileage_cap != null && v.current_odometer_miles != null
                  ? w.mileage_cap - v.current_odometer_miles
                  : null,
            })),
          })) as T;

        case "create_vehicle": {
          ensureUnlocked();
          const req = args?.req as CreateVehicleReq;
          const nextId = vehicles.reduce((m, v) => Math.max(m, v.id), 0) + 1;
          if (req.vin) {
            secrets[`vehicle:${nextId}:vin`] = req.vin;
          }
          const owner = people.find((p) => p.id === req.owner_person_id);
          const created: VehicleRowDto = {
            id: nextId,
            nickname: req.nickname,
            year: req.year ?? null,
            make: req.make ?? null,
            model: req.model ?? null,
            has_vin: Boolean(req.vin),
            vin_last: req.vin_last ?? null,
            plate: req.plate ?? null,
            plate_region: req.plate_region ?? null,
            owner_person_id: req.owner_person_id,
            owner_name: owner?.preferred_name ?? `person-${req.owner_person_id}`,
            owner_color: owner?.color ?? "#2D7FF9",
            current_odometer_miles: null,
            current_odometer_as_of: null,
            value_minor: null,
            value_as_of: null,
            bucket: req.bucket ?? "other_asset",
            counts_toward_net_worth: Boolean(req.counts_toward_net_worth),
            business: Boolean(req.business),
            notes: req.notes ?? null,
            version: 1,
            linked_policy_ids: [],
            warranties: [],
          };
          vehicles.push(created);
          return { ...created } as T;
        }

        case "update_vehicle": {
          ensureUnlocked();
          const req = args?.req as UpdateVehicleReq;
          const existing = vehicles.find((v) => v.id === req.id);
          if (!existing) throw new IpcClientError("not_found");
          if (req.clear_vin) {
            delete secrets[`vehicle:${req.id}:vin`];
            existing.has_vin = false;
          } else if (req.vin) {
            secrets[`vehicle:${req.id}:vin`] = req.vin;
            existing.has_vin = true;
          }
          existing.nickname = req.nickname;
          existing.year = req.year ?? null;
          existing.make = req.make ?? null;
          existing.model = req.model ?? null;
          existing.vin_last = req.vin_last ?? null;
          existing.plate = req.plate ?? null;
          existing.plate_region = req.plate_region ?? null;
          existing.owner_person_id = req.owner_person_id;
          existing.bucket = req.bucket;
          existing.counts_toward_net_worth = req.counts_toward_net_worth;
          existing.business = req.business;
          existing.notes = req.notes ?? null;
          existing.version += 1;
          return { ...existing } as T;
        }

        case "delete_vehicle": {
          ensureUnlocked();
          const id = Number(args?.vehicle_id);
          const idx = vehicles.findIndex((v) => v.id === id);
          if (idx >= 0) vehicles.splice(idx, 1);
          return undefined as T;
        }

        case "add_vehicle_odometer": {
          ensureUnlocked();
          const req = args?.req as AddVehicleOdometerReq;
          const v = vehicles.find((item) => item.id === req.vehicle_id);
          if (!v) throw new IpcClientError("not_found");
          v.current_odometer_miles = req.miles;
          v.current_odometer_as_of = req.as_of;
          return {
            id: 1,
            vehicle_id: req.vehicle_id,
            miles: req.miles,
            as_of: req.as_of,
            recorded_at: 1,
          } satisfies VehicleOdometerDto as T;
        }

        case "save_vehicle_value": {
          ensureUnlocked();
          const req = args?.req as SaveVehicleValueReq;
          const v = vehicles.find((item) => item.id === req.vehicle_id);
          if (!v) throw new IpcClientError("not_found");
          v.value_minor = req.amount_minor ?? null;
          v.value_as_of = req.as_of;
          v.version += 1;
          const { snapshot } = computeFooterAndSnapshot(accounts);
          return { row: { ...v }, snapshot } satisfies SaveVehicleValueResponseDto as T;
        }

        case "set_vehicle_warranties": {
          ensureUnlocked();
          const req = args?.req as SetVehicleWarrantiesReq;
          const v = vehicles.find((item) => item.id === req.vehicle_id);
          if (!v) throw new IpcClientError("not_found");
          const saved: VehicleWarrantyDto[] = req.warranties.map((w, idx) => ({
            id: idx + 1,
            vehicle_id: req.vehicle_id,
            name: w.name,
            end_date: w.end_date ?? null,
            mileage_cap: w.mileage_cap ?? null,
            remaining_miles:
              w.mileage_cap != null && v.current_odometer_miles != null
                ? w.mileage_cap - v.current_odometer_miles
                : null,
            notes: w.notes ?? null,
          }));
          v.warranties = saved;
          return saved.map((w) => ({ ...w })) as T;
        }

        case "list_cards": {
          ensureUnlocked();
          const filter = (args?.filter ?? {}) as RegisterFilterDto;
          const cardAccounts = applyCommonRegisterFilters(
            accounts.filter((a) => a.kind === "credit_card" || a.kind === "debit_card"),
            filter,
          );
          const { footer, snapshot } = computeFooterAndSnapshot(cardAccounts, filter.person_id);
          return {
            rows: cardAccounts.map(buildCardRow),
            footer,
            snapshot,
          } satisfies CardsViewDto as T;
        }

        case "set_card_extras": {
          ensureUnlocked();
          const req = args?.req as SetCardExtrasReq;
          const acct = accounts.find((a) => a.id === req.account_id);
          if (!acct) throw new IpcClientError("not_found");
          const setOrClearSecret = (field: string, value: string | null | undefined, clear?: boolean) => {
            const key = `card_extras:${req.account_id}:${field}`;
            if (clear) {
              delete secrets[key];
            } else if (value) {
              secrets[key] = value;
            }
          };
          setOrClearSecret("full_number", req.full_number, req.clear_full_number);
          setOrClearSecret("expiration", req.expiration, req.clear_expiration);
          setOrClearSecret("cvv", req.cvv, req.clear_cvv);
          setOrClearSecret("pin", req.pin, req.clear_pin);
          if (req.last4) {
            acct.last4 = req.last4;
          } else if (req.clear_full_number) {
            acct.last4 = null;
          } else if (req.full_number) {
            const digits = req.full_number.replace(/\D/g, "");
            if (digits.length >= 4) acct.last4 = digits.slice(-4);
          }
          const { account_id, ...rest } = req;
          cardExtrasByAccount[account_id] = rest;
          return buildCardRow(acct) as T;
        }

        case "set_card_prior_products": {
          ensureUnlocked();
          const req = args?.req as SetCardPriorProductsReq;
          const saved: CardPriorProductDto[] = req.items.map((item, idx) => ({
            id: idx + 1,
            account_id: req.account_id,
            changed_on: item.changed_on,
            prior_name: item.prior_name,
          }));
          cardPriorProductsByAccount[req.account_id] = saved;
          return saved.map((p) => ({ ...p })) as T;
        }

        case "set_card_authorized_users": {
          ensureUnlocked();
          const req = args?.req as SetCardAuthorizedUsersReq;
          const uniqueIds = [...new Set(req.person_ids)];
          const saved: CardAuthorizedUserDto[] = uniqueIds.map((pid, idx) => ({
            id: idx + 1,
            account_id: req.account_id,
            person_id: pid,
            person_name:
              people.find((p) => p.id === pid)?.preferred_name ?? `person-${pid}`,
          }));
          cardAuthorizedUsersByAccount[req.account_id] = saved;
          return saved.map((u) => ({ ...u })) as T;
        }

        case "set_card_reward_rules": {
          ensureUnlocked();
          const req = args?.req as SetCardRewardRulesReq;
          const saved: CardRewardRuleDto[] = req.rules.map((r, idx) => ({
            id: idx + 1,
            account_id: req.account_id,
            category: r.category,
            rate_bps: r.rate_bps,
            cap_amount_minor: r.cap_amount_minor ?? null,
            ends_on: r.ends_on ?? null,
          }));
          cardRewardRulesByAccount[req.account_id] = saved;
          return saved.map((r) => ({ ...r })) as T;
        }

        case "list_cash_accounts": {
          ensureUnlocked();
          const filter = (args?.filter ?? {}) as RegisterFilterDto;
          const cashAccounts = applyCommonRegisterFilters(
            accounts.filter(
              (a) =>
                a.kind === "checking" ||
                a.kind === "savings" ||
                a.kind === "cash" ||
                a.kind === "gift_card",
            ),
            filter,
          );
          const { footer, snapshot } = computeFooterAndSnapshot(cashAccounts, filter.person_id);
          return {
            rows: cashAccounts.map(buildCashRow),
            footer,
            snapshot,
          } satisfies CashAccountsViewDto as T;
        }

        case "set_cash_account_extras": {
          ensureUnlocked();
          const req = args?.req as SetCashAccountExtrasReq;
          const acct = accounts.find((a) => a.id === req.account_id);
          if (!acct) throw new IpcClientError("not_found");
          if (req.clear_account_number) {
            delete secrets[`cash_account_extras:${req.account_id}:account_number`];
          } else if (req.account_number) {
            secrets[`cash_account_extras:${req.account_id}:account_number`] = req.account_number;
          }
          if (req.clear_member_number) {
            delete secrets[`cash_account_extras:${req.account_id}:member_number`];
          } else if (req.member_number) {
            secrets[`cash_account_extras:${req.account_id}:member_number`] = req.member_number;
          }
          if (req.last4) {
            acct.last4 = req.last4;
          } else if (req.clear_account_number) {
            acct.last4 = null;
          } else if (req.account_number) {
            const digits = req.account_number.replace(/\D/g, "");
            if (digits.length >= 4) acct.last4 = digits.slice(-4);
          }
          const { account_id, ...rest } = req;
          cashExtrasByAccount[account_id] = rest;
          return buildCashRow(acct) as T;
        }

        case "get_budget_view": {
          ensureUnlocked();
          const yr = Number(args?.year ?? 2026);
          const mo = Number(args?.month ?? 11);
          const { start, end } = monthBounds(yr, mo);
          const linesDto = budgetLines.map((l) => materializeBudgetLine(l, end));
          const empsDto = employments.map((e) => materializeEmployment(e, start, end));
          const incsDto = incomeLines.map(materializeIncomeLine);

          let incomeMonthly = 0n;
          for (const e of empsDto) incomeMonthly += BigInt(e.effective_monthly_minor);
          for (const i of incsDto) incomeMonthly += BigInt(i.effective_monthly_minor);

          let billsMonthly = 0n;
          let spendingMonthly = 0n;
          for (const l of linesDto) {
            const eff = BigInt(l.effective_monthly_minor);
            billsMonthly += eff;
            if (l.tag !== "debt_paydown" && l.tag !== "transfer") {
              spendingMonthly += eff;
            }
          }
          const afterBills = incomeMonthly - billsMonthly;
          const afterSpending = incomeMonthly - spendingMonthly;

          const housingFacts: HousingFactDto[] = properties
            .filter((p) => !p.closed_on)
            .map((p) => {
              const pol =
                p.linked_policy_id != null
                  ? policies.find((x) => x.id === p.linked_policy_id)
                  : policies.find((x) => x.linked_property_id === p.id);
              return {
                property_id: p.id,
                nickname: p.nickname,
                kind: p.kind,
                hoa_amount_minor: p.hoa_amount_minor ?? null,
                hoa_cadence: p.hoa_cadence ?? null,
                hoa_monthly_minor: p.hoa_amount_minor
                  ? monthlyShareMinor(p.hoa_amount_minor, p.hoa_cadence ?? "monthly").toString()
                  : null,
                property_tax_amount_minor: p.property_tax_amount_minor ?? null,
                property_tax_cadence: p.property_tax_cadence ?? null,
                property_tax_monthly_minor: p.property_tax_amount_minor
                  ? monthlyShareMinor(
                      p.property_tax_amount_minor,
                      p.property_tax_cadence ?? "annual",
                    ).toString()
                  : null,
                home_policy_id: pol?.id ?? null,
                home_policy_carrier: pol?.carrier_name ?? null,
                home_policy_premium_minor: pol?.premium_amount_minor ?? null,
                home_policy_cadence: pol?.premium_cadence ?? null,
                home_policy_monthly_minor: pol?.premium_amount_minor
                  ? monthlyShareMinor(
                      pol.premium_amount_minor,
                      pol.premium_cadence ?? "annual",
                    ).toString()
                  : null,
              };
            });

          const contributionFacts: BudgetContributionFactDto[] = accounts
            .filter((a) => !a.closed_on && (a.kind === "retirement" || a.kind === "education"))
            .map((a) => {
              let planned = 0n;
              for (const l of linesDto) {
                if (l.link_kind === "retirement_education" && l.linked_account_id === a.id) {
                  planned += BigInt(l.effective_monthly_minor);
                }
              }
              const st = accountSubtypeRecord(a);
              const ownerId = a.owner_ids[0] ?? null;
              const ytdEmp = contributionEntries
                .filter(
                  (e) =>
                    e.account_id === a.id && e.tax_year === yr && e.source === "employee",
                )
                .reduce((acc, e) => acc + BigInt(e.amount_minor), 0n);
              const stats =
                ownerId != null && st ? computeSharedRoomStats(ownerId, st.id, yr) : null;
              return {
                account_id: a.id,
                account_name: a.name,
                account_kind: a.kind,
                subtype: a.subtype ?? null,
                primary_owner_id: ownerId,
                primary_owner_name: a.owner_names[0] ?? null,
                planned_monthly_minor: planned.toString(),
                ytd_employee_minor: ytdEmp.toString(),
                annual_limit_minor: stats?.limit?.limit_amount_minor ?? null,
                shared_remaining_room_minor:
                  stats?.remainingMinor != null ? stats.remainingMinor.toString() : null,
                over_limit: Boolean(stats?.overLimit),
              };
            });

          const links: BudgetLinkDto[] = [];
          for (const l of linesDto) {
            if (l.url) {
              links.push({ source_kind: "budget_line", source_id: l.id, label: l.name, url: l.url });
            }
          }
          for (const e of empsDto) {
            if (e.payroll_url) {
              links.push({
                source_kind: "employment_payroll",
                source_id: e.id,
                label: e.employer_name,
                url: e.payroll_url,
              });
            }
            if (e.retirement_plan_url) {
              links.push({
                source_kind: "employment_retirement",
                source_id: e.id,
                label: e.employer_name,
                url: e.retirement_plan_url,
              });
            }
          }
          for (const s of services) {
            if (s.url) {
              links.push({ source_kind: "service", source_id: s.id, label: s.name, url: s.url });
            }
            if (s.login_url) {
              links.push({
                source_kind: "service_login",
                source_id: s.id,
                label: s.name,
                url: s.login_url,
              });
            }
          }
          for (const lk of pinnedLinksStore) {
            links.push({
              source_kind: "pinned_link",
              source_id: lk.id,
              label: lk.label,
              url: lk.url,
            });
          }

          return {
            year: yr,
            month: mo,
            month_start: start,
            month_end: end,
            income_monthly_minor: incomeMonthly.toString(),
            bills_monthly_minor: billsMonthly.toString(),
            after_bills_monthly_minor: afterBills.toString(),
            spending_monthly_minor: spendingMonthly.toString(),
            after_spending_monthly_minor: afterSpending.toString(),
            annualized_income_minor: (incomeMonthly * 12n).toString(),
            annualized_bills_minor: (billsMonthly * 12n).toString(),
            annualized_after_bills_minor: (afterBills * 12n).toString(),
            annualized_spending_minor: (spendingMonthly * 12n).toString(),
            stated_annual_after_tax_income_minor: statedAnnualAfterTaxIncomeMinor,
            budget_settings_version: budgetSettingsVersion,
            lines: linesDto,
            employments: empsDto,
            income_lines: incsDto,
            housing_facts: housingFacts,
            services: services.map((s) => ({ ...s })),
            contribution_facts: contributionFacts,
            links,
          } satisfies BudgetViewDto as T;
        }

        case "set_stated_annual_after_tax_income": {
          ensureUnlocked();
          const req = args?.req as SetStatedAnnualIncomeReq;
          statedAnnualAfterTaxIncomeMinor = req.amount_minor ?? null;
          budgetSettingsVersion += 1;
          return {
            amount_minor: statedAnnualAfterTaxIncomeMinor,
            version: budgetSettingsVersion,
          } satisfies StatedAnnualIncomeDto as T;
        }

        case "create_budget_line": {
          ensureUnlocked();
          const req = args?.req as CreateBudgetLineReq;
          const nextId = budgetLines.reduce((m, l) => Math.max(m, l.id), 0) + 1;
          const created: StoredBudgetLine = {
            id: nextId,
            name: req.name,
            amount_minor: req.amount_minor,
            amount_kind: req.amount_kind,
            cadence: req.cadence,
            times_per_year: req.times_per_year ?? null,
            due_rule_kind: req.due_rule_kind ?? null,
            due_day: req.due_day ?? null,
            due_date: req.due_date ?? null,
            pay_from_account_id: req.pay_from_account_id ?? null,
            autopay: Boolean(req.autopay),
            url: req.url ?? null,
            category: req.category,
            tag: req.tag ?? null,
            included: req.included ?? true,
            prepaid_through: req.prepaid_through ?? null,
            link_kind: req.link_kind ?? null,
            linked_account_id: req.linked_account_id ?? null,
            linked_property_id: req.linked_property_id ?? null,
            linked_service_id: req.linked_service_id ?? null,
            linked_policy_ids: req.linked_policy_ids ?? [],
            linked_tax_year: req.linked_tax_year ?? null,
            notes: req.notes ?? null,
            version: 1,
          };
          budgetLines.push(created);
          return materializeBudgetLine(created, today) as T;
        }

        case "update_budget_line": {
          ensureUnlocked();
          const req = args?.req as UpdateBudgetLineReq;
          const existing = budgetLines.find((l) => l.id === req.id);
          if (!existing) throw new IpcClientError("not_found");
          existing.name = req.name;
          existing.amount_minor = req.amount_minor;
          existing.amount_kind = req.amount_kind;
          existing.cadence = req.cadence;
          existing.times_per_year = req.times_per_year ?? null;
          existing.due_rule_kind = req.due_rule_kind ?? null;
          existing.due_day = req.due_day ?? null;
          existing.due_date = req.due_date ?? null;
          existing.pay_from_account_id = req.pay_from_account_id ?? null;
          existing.autopay = Boolean(req.autopay);
          existing.url = req.url ?? null;
          existing.category = req.category;
          existing.tag = req.tag ?? null;
          existing.included = req.included;
          existing.prepaid_through = req.prepaid_through ?? null;
          existing.link_kind = req.link_kind ?? null;
          existing.linked_account_id = req.linked_account_id ?? null;
          existing.linked_property_id = req.linked_property_id ?? null;
          existing.linked_service_id = req.linked_service_id ?? null;
          existing.linked_policy_ids = req.linked_policy_ids ?? [];
          existing.linked_tax_year = req.linked_tax_year ?? null;
          existing.notes = req.notes ?? null;
          existing.version += 1;
          return materializeBudgetLine(existing, today) as T;
        }

        case "delete_budget_line": {
          ensureUnlocked();
          const id = Number(args?.id);
          const idx = budgetLines.findIndex((l) => l.id === id);
          if (idx >= 0) budgetLines.splice(idx, 1);
          return undefined as T;
        }

        case "copy_budget_line_from_source": {
          ensureUnlocked();
          const req = args?.req as CopyBudgetLineSourceReq;
          const existing = budgetLines.find((l) => l.id === req.id);
          if (!existing) throw new IpcClientError("not_found");
          const src = resolveBudgetLineSource(existing);
          if (!src.amountMinor || !src.cadence) {
            throw new IpcClientError("invalid_constraint");
          }
          existing.amount_minor = src.amountMinor;
          existing.cadence = src.cadence;
          existing.times_per_year = null;
          existing.version += 1;
          return materializeBudgetLine(existing, today) as T;
        }

        case "create_employment": {
          ensureUnlocked();
          const req = args?.req as CreateEmploymentReq;
          const nextId = employments.reduce((m, e) => Math.max(m, e.id), 0) + 1;
          const created: StoredEmployment = {
            id: nextId,
            person_id: req.person_id,
            employer_name: req.employer_name,
            job_title: req.job_title ?? null,
            hired_on: req.hired_on,
            ended_on: req.ended_on ?? null,
            work_phone: req.work_phone ?? null,
            work_address: req.work_address ?? null,
            pay_amount_minor: req.pay_amount_minor,
            pay_cadence: req.pay_cadence,
            pay_times_per_year: req.pay_times_per_year ?? null,
            pay_basis: req.pay_basis,
            included: req.included ?? true,
            payroll_url: req.payroll_url ?? null,
            retirement_plan_url: req.retirement_plan_url ?? null,
            employee_deferral_bps: req.employee_deferral_bps ?? null,
            retirement_account_id: req.retirement_account_id ?? null,
            match_description: req.match_description ?? null,
            match_percent_bps: req.match_percent_bps ?? null,
            annual_match_cap_minor: req.annual_match_cap_minor ?? null,
            notes: req.notes ?? null,
            version: 1,
            splits: [],
          };
          employments.push(created);
          return materializeEmployment(created, today, today) as T;
        }

        case "update_employment": {
          ensureUnlocked();
          const req = args?.req as UpdateEmploymentReq;
          const existing = employments.find((e) => e.id === req.id);
          if (!existing) throw new IpcClientError("not_found");
          existing.person_id = req.person_id;
          existing.employer_name = req.employer_name;
          existing.job_title = req.job_title ?? null;
          existing.hired_on = req.hired_on;
          existing.ended_on = req.ended_on ?? null;
          existing.work_phone = req.work_phone ?? null;
          existing.work_address = req.work_address ?? null;
          existing.pay_amount_minor = req.pay_amount_minor;
          existing.pay_cadence = req.pay_cadence;
          existing.pay_times_per_year = req.pay_times_per_year ?? null;
          existing.pay_basis = req.pay_basis;
          existing.included = req.included;
          existing.payroll_url = req.payroll_url ?? null;
          existing.retirement_plan_url = req.retirement_plan_url ?? null;
          existing.employee_deferral_bps = req.employee_deferral_bps ?? null;
          existing.retirement_account_id = req.retirement_account_id ?? null;
          existing.match_description = req.match_description ?? null;
          existing.match_percent_bps = req.match_percent_bps ?? null;
          existing.annual_match_cap_minor = req.annual_match_cap_minor ?? null;
          existing.notes = req.notes ?? null;
          existing.version += 1;
          return materializeEmployment(existing, today, today) as T;
        }

        case "delete_employment": {
          ensureUnlocked();
          const id = Number(args?.id);
          const idx = employments.findIndex((e) => e.id === id);
          if (idx >= 0) employments.splice(idx, 1);
          return undefined as T;
        }

        case "set_payroll_splits": {
          ensureUnlocked();
          const req = args?.req as SetPayrollSplitsReq;
          const existing = employments.find((e) => e.id === req.employment_id);
          if (!existing) throw new IpcClientError("not_found");
          const cashKinds = new Set(["checking", "savings", "cash", "gift_card"]);
          for (const s of req.splits) {
            const acct = accounts.find((a) => a.id === s.account_id);
            if (!acct || !cashKinds.has(acct.kind)) {
              throw new IpcClientError("invalid_constraint");
            }
          }
          const saved: PayrollSplitDto[] = req.splits.map((s, idx) => ({
            id: idx + 1,
            employment_id: req.employment_id,
            position: idx + 1,
            account_id: s.account_id,
            account_name:
              accounts.find((a) => a.id === s.account_id)?.name ?? `account-${s.account_id}`,
            split_kind: s.split_kind,
            amount_or_bps: s.amount_or_bps ?? null,
          }));
          existing.splits = saved;
          return saved.map((s) => ({ ...s })) as T;
        }

        case "create_income_line": {
          ensureUnlocked();
          const req = args?.req as CreateIncomeLineReq;
          const nextId = incomeLines.reduce((m, i) => Math.max(m, i.id), 0) + 1;
          const created: StoredIncomeLine = {
            id: nextId,
            name: req.name,
            person_id: req.person_id ?? null,
            amount_minor: req.amount_minor,
            cadence: req.cadence,
            times_per_year: req.times_per_year ?? null,
            included: req.included ?? true,
            notes: req.notes ?? null,
            version: 1,
          };
          incomeLines.push(created);
          return materializeIncomeLine(created) as T;
        }

        case "update_income_line": {
          ensureUnlocked();
          const req = args?.req as UpdateIncomeLineReq;
          const existing = incomeLines.find((i) => i.id === req.id);
          if (!existing) throw new IpcClientError("not_found");
          existing.name = req.name;
          existing.person_id = req.person_id ?? null;
          existing.amount_minor = req.amount_minor;
          existing.cadence = req.cadence;
          existing.times_per_year = req.times_per_year ?? null;
          existing.included = req.included;
          existing.notes = req.notes ?? null;
          existing.version += 1;
          return materializeIncomeLine(existing) as T;
        }

        case "delete_income_line": {
          ensureUnlocked();
          const id = Number(args?.id);
          const idx = incomeLines.findIndex((i) => i.id === id);
          if (idx >= 0) incomeLines.splice(idx, 1);
          return undefined as T;
        }

        case "list_services":
          ensureUnlocked();
          return services.map((s) => ({ ...s })) as T;

        case "create_service": {
          ensureUnlocked();
          const req = args?.req as CreateServiceReq;
          const nextId = services.reduce((m, s) => Math.max(m, s.id), 0) + 1;
          if (req.account_number) {
            secrets[`service:${nextId}:account_number`] = req.account_number;
          }
          const created: ServiceDto = {
            id: nextId,
            name: req.name,
            provider_name: req.provider_name,
            institution_id: null,
            has_account_number: Boolean(req.account_number),
            last4:
              req.last4 ??
              (req.account_number && req.account_number.replace(/\D/g, "").length >= 4
                ? req.account_number.replace(/\D/g, "").slice(-4)
                : null),
            login_id: null,
            login_username: req.login_username ?? null,
            login_url: req.login_url ?? null,
            service_address: req.service_address ?? null,
            property_id: req.property_id ?? null,
            property_nickname:
              req.property_id != null
                ? (properties.find((p) => p.id === req.property_id)?.nickname ?? null)
                : null,
            started_on: req.started_on ?? null,
            rate_text: req.rate_text ?? null,
            rate_detail: req.rate_detail ?? null,
            rate_numeric_bps: req.rate_numeric_bps ?? null,
            rate_lock_ends_on: req.rate_lock_ends_on ?? null,
            autopay: Boolean(req.autopay),
            pay_from_account_id: req.pay_from_account_id ?? null,
            pay_from_account_name:
              req.pay_from_account_id != null
                ? (accounts.find((a) => a.id === req.pay_from_account_id)?.name ?? null)
                : null,
            autopay_day: req.autopay_day ?? null,
            prepaid_through: req.prepaid_through ?? null,
            url: req.url ?? null,
            notes: req.notes ?? null,
            version: 1,
          };
          services.push(created);
          return { ...created } as T;
        }

        case "update_service": {
          ensureUnlocked();
          const req = args?.req as UpdateServiceReq;
          const existing = services.find((s) => s.id === req.id);
          if (!existing) throw new IpcClientError("not_found");
          if (req.clear_account_number) {
            delete secrets[`service:${req.id}:account_number`];
            existing.has_account_number = false;
          } else if (req.account_number) {
            secrets[`service:${req.id}:account_number`] = req.account_number;
            existing.has_account_number = true;
          }
          existing.name = req.name;
          existing.provider_name = req.provider_name;
          existing.last4 = req.last4 ?? existing.last4 ?? null;
          existing.started_on = req.started_on ?? null;
          existing.rate_text = req.rate_text ?? null;
          existing.rate_lock_ends_on = req.rate_lock_ends_on ?? null;
          existing.prepaid_through = req.prepaid_through ?? null;
          existing.url = req.url ?? null;
          existing.autopay = Boolean(req.autopay);
          existing.autopay_day = req.autopay_day ?? null;
          existing.version += 1;
          return { ...existing } as T;
        }

        case "delete_service": {
          ensureUnlocked();
          const id = Number(args?.id);
          const idx = services.findIndex((s) => s.id === id);
          if (idx >= 0) services.splice(idx, 1);
          return undefined as T;
        }

        case "get_contributions_overview": {
          ensureUnlocked();
          const yr = Number(args?.tax_year ?? 2026);
          const pairSet = new Map<string, { personId: number; subtypeId: number }>();
          for (const l of contributionLimits) {
            if (l.tax_year === yr) {
              pairSet.set(`${l.person_id}:${l.subtype_id}`, {
                personId: l.person_id,
                subtypeId: l.subtype_id,
              });
            }
          }
          for (const a of accounts) {
            if (a.closed_on || (a.kind !== "retirement" && a.kind !== "education")) continue;
            const st = accountSubtypeRecord(a);
            const ownerId = a.owner_ids[0];
            if (st && ownerId != null) {
              pairSet.set(`${ownerId}:${st.id}`, { personId: ownerId, subtypeId: st.id });
            }
          }
          const rooms: ContributionRoomDto[] = [];
          for (const { personId, subtypeId } of pairSet.values()) {
            const person = people.find((p) => p.id === personId);
            const st = subtypes.find((s) => s.id === subtypeId);
            if (!person || !st) continue;
            const stats = computeSharedRoomStats(personId, subtypeId, yr);
            rooms.push({
              person_id: personId,
              person_name: person.preferred_name,
              subtype_id: subtypeId,
              account_kind: st.account_kind,
              subtype_code: st.code,
              subtype_label: st.label,
              tax_year: yr,
              limit_id: stats.limit?.id ?? null,
              limit_amount_minor: stats.limit?.limit_amount_minor ?? null,
              limit_note: stats.limit?.note ?? null,
              limit_seeded: Boolean(stats.limit?.seeded),
              employee_used_minor: stats.empUsed.toString(),
              employer_total_minor: stats.erTotal.toString(),
              rollover_total_minor: stats.roTotal.toString(),
              remaining_room_minor:
                stats.remainingMinor != null ? stats.remainingMinor.toString() : null,
              percent_used_bps: stats.percentUsedBps,
              at_90_percent: stats.at90,
              at_100_percent: stats.at100,
              over_limit: stats.overLimit,
              accounts: stats.accountSummaries,
            });
          }
          return {
            tax_year: yr,
            starter_notice_visible: Boolean(starterNoticeVisibleByYear.get(yr)),
            rooms,
            limits: contributionLimits.filter((l) => l.tax_year === yr).map(materializeLimit),
            entries: contributionEntries
              .filter((e) => e.tax_year === yr)
              .map(materializeContributionEntry),
          } satisfies ContributionsOverviewDto as T;
        }

        case "seed_starter_contribution_limits": {
          ensureUnlocked();
          const yr = Number(args?.tax_year ?? 2026);
          const starterByCode: Record<string, string> = {
            traditional_ira: "700000",
            roth_ira: "700000",
            "401k": "2350000",
          };
          let inserted = 0;
          for (const p of people.filter((x) => !x.archived && x.kind !== "entity")) {
            for (const st of subtypes) {
              const amt = starterByCode[st.code];
              if (!amt) continue;
              const exists = contributionLimits.some(
                (l) => l.person_id === p.id && l.subtype_id === st.id && l.tax_year === yr,
              );
              if (exists) continue;
              const nextId = contributionLimits.reduce((m, l) => Math.max(m, l.id), 0) + 1;
              contributionLimits.push({
                id: nextId,
                person_id: p.id,
                subtype_id: st.id,
                tax_year: yr,
                limit_amount_minor: amt,
                note: "Starter US reference limit",
                seeded: true,
                version: 1,
              });
              inserted += 1;
            }
          }
          if (inserted > 0 && !starterNoticeVisibleByYear.has(yr)) {
            starterNoticeVisibleByYear.set(yr, true);
          }
          return {
            tax_year: yr,
            inserted_count: inserted,
          } satisfies SeedStarterLimitsDto as T;
        }

        case "acknowledge_contribution_starter_notice": {
          ensureUnlocked();
          const yr = Number(args?.tax_year ?? 2026);
          starterNoticeVisibleByYear.set(yr, false);
          return undefined as T;
        }

        case "upsert_contribution_limit": {
          ensureUnlocked();
          const req = args?.req as UpsertContributionLimitReq;
          const person = people.find((p) => p.id === req.person_id);
          if (!person || person.kind === "entity") {
            throw new IpcClientError("invalid_constraint");
          }
          const existing = contributionLimits.find(
            (l) =>
              l.person_id === req.person_id &&
              l.subtype_id === req.subtype_id &&
              l.tax_year === req.tax_year,
          );
          if (existing) {
            existing.limit_amount_minor = req.limit_amount_minor;
            existing.note = req.note ?? null;
            existing.seeded = false;
            existing.version += 1;
            return materializeLimit(existing) as T;
          }
          const nextId = contributionLimits.reduce((m, l) => Math.max(m, l.id), 0) + 1;
          const created: StoredContributionLimit = {
            id: nextId,
            person_id: req.person_id,
            subtype_id: req.subtype_id,
            tax_year: req.tax_year,
            limit_amount_minor: req.limit_amount_minor,
            note: req.note ?? null,
            seeded: false,
            version: 1,
          };
          contributionLimits.push(created);
          return materializeLimit(created) as T;
        }

        case "delete_contribution_limit": {
          ensureUnlocked();
          const id = Number(args?.id);
          const idx = contributionLimits.findIndex((l) => l.id === id);
          if (idx >= 0) contributionLimits.splice(idx, 1);
          return undefined as T;
        }

        case "add_contribution_entry": {
          ensureUnlocked();
          const req = args?.req as AddContributionEntryReq;
          const acct = accounts.find((a) => a.id === req.account_id);
          if (!acct || (acct.kind !== "retirement" && acct.kind !== "education")) {
            throw new IpcClientError("invalid_constraint");
          }
          if (!["employee", "employer", "rollover"].includes(req.source)) {
            throw new IpcClientError("invalid_constraint");
          }
          const nextId = contributionEntries.reduce((m, e) => Math.max(m, e.id), 0) + 1;
          const created: StoredContributionEntry = {
            id: nextId,
            account_id: req.account_id,
            contributed_on: req.contributed_on,
            tax_year: req.tax_year,
            amount_minor: req.amount_minor,
            source: req.source,
            notes: req.notes ?? null,
            version: 1,
          };
          contributionEntries.push(created);
          return materializeContributionEntry(created) as T;
        }

        case "update_contribution_entry": {
          ensureUnlocked();
          const req = args?.req as UpdateContributionEntryReq;
          const existing = contributionEntries.find((e) => e.id === req.id);
          if (!existing) throw new IpcClientError("not_found");
          const acct = accounts.find((a) => a.id === req.account_id);
          if (!acct || (acct.kind !== "retirement" && acct.kind !== "education")) {
            throw new IpcClientError("invalid_constraint");
          }
          existing.account_id = req.account_id;
          existing.contributed_on = req.contributed_on;
          existing.tax_year = req.tax_year;
          existing.amount_minor = req.amount_minor;
          existing.source = req.source;
          existing.notes = req.notes ?? null;
          existing.version += 1;
          return materializeContributionEntry(existing) as T;
        }

        case "delete_contribution_entry": {
          ensureUnlocked();
          const id = Number(args?.id);
          const idx = contributionEntries.findIndex((e) => e.id === id);
          if (idx >= 0) contributionEntries.splice(idx, 1);
          return undefined as T;
        }

        case "list_tax_years":
          ensureUnlocked();
          return taxYearsStore.map(materializeTaxYear) as T;

        case "get_tax_year": {
          ensureUnlocked();
          const id = Number(args?.id);
          const found = taxYearsStore.find((y) => y.id === id);
          if (!found) throw new IpcClientError("not_found");
          return materializeTaxYear(found) as T;
        }

        case "create_tax_year": {
          ensureUnlocked();
          const req = args?.req as CreateTaxYearReq;
          const nextId = taxYearsStore.reduce((m, y) => Math.max(m, y.id), 0) + 1;
          const created: StoredTaxYear = {
            id: nextId,
            year: req.year,
            person_id: req.person_id ?? null,
            label: req.label ?? null,
            notes: req.notes ?? null,
            version: 1,
          };
          taxYearsStore.push(created);
          if (req.seed_us_quarterly !== false) {
            const quarters: Array<[string, string]> = [
              ["Q1", `${req.year}-04-15`],
              ["Q2", `${req.year}-06-15`],
              ["Q3", `${req.year}-09-15`],
              ["Q4", `${req.year + 1}-01-15`],
            ];
            for (const [label, dueDate] of quarters) {
              const instId = taxInstallmentsStore.reduce((m, i) => Math.max(m, i.id), 0) + 1;
              taxInstallmentsStore.push({
                id: instId,
                tax_year_id: nextId,
                period_label: label,
                due_date: dueDate,
                amount_due_minor: null,
                notes: null,
                version: 1,
              });
            }
          }
          return materializeTaxYear(created) as T;
        }

        case "delete_tax_year": {
          ensureUnlocked();
          const id = Number(args?.id);
          const idx = taxYearsStore.findIndex((y) => y.id === id);
          if (idx >= 0) taxYearsStore.splice(idx, 1);
          return undefined as T;
        }

        case "add_tax_installment": {
          ensureUnlocked();
          const req = args?.req as AddTaxInstallmentReq;
          const nextId = taxInstallmentsStore.reduce((m, i) => Math.max(m, i.id), 0) + 1;
          taxInstallmentsStore.push({
            id: nextId,
            tax_year_id: req.tax_year_id,
            period_label: req.period_label,
            due_date: req.due_date,
            amount_due_minor: req.amount_due_minor ?? null,
            notes: req.notes ?? null,
            version: 1,
          });
          const ty = taxYearsStore.find((y) => y.id === req.tax_year_id);
          if (!ty) throw new IpcClientError("not_found");
          const inst = materializeTaxYear(ty).installments.find((i) => i.id === nextId);
          return inst as T;
        }

        case "update_tax_installment": {
          ensureUnlocked();
          const req = args?.req as UpdateTaxInstallmentReq;
          const existing = taxInstallmentsStore.find((i) => i.id === req.id);
          if (!existing) throw new IpcClientError("not_found");
          existing.period_label = req.period_label;
          existing.due_date = req.due_date;
          existing.amount_due_minor = req.amount_due_minor ?? null;
          existing.notes = req.notes ?? null;
          existing.version += 1;
          const ty = taxYearsStore.find((y) => y.id === existing.tax_year_id);
          if (!ty) throw new IpcClientError("not_found");
          return materializeTaxYear(ty).installments.find((i) => i.id === req.id) as T;
        }

        case "delete_tax_installment": {
          ensureUnlocked();
          const id = Number(args?.id);
          const idx = taxInstallmentsStore.findIndex((i) => i.id === id);
          if (idx >= 0) taxInstallmentsStore.splice(idx, 1);
          return undefined as T;
        }

        case "add_tax_payment": {
          ensureUnlocked();
          const req = args?.req as AddTaxPaymentReq;
          if (req.method_account_id != null) {
            const mAcct = accounts.find((a) => a.id === req.method_account_id);
            const allowed = new Set([
              "checking",
              "savings",
              "cash",
              "gift_card",
              "credit_card",
              "debit_card",
            ]);
            if (!mAcct || !allowed.has(mAcct.kind)) {
              throw new IpcClientError("invalid_constraint");
            }
          }
          const nextId = taxPaymentsStore.reduce((m, p) => Math.max(m, p.id), 0) + 1;
          if (req.confirmation_number) {
            secrets[`tax_payment:${nextId}:confirmation_number`] = req.confirmation_number;
          }
          if (req.eft_number) {
            secrets[`tax_payment:${nextId}:eft_number`] = req.eft_number;
          }
          taxPaymentsStore.push({
            id: nextId,
            tax_year_id: req.tax_year_id,
            installment_id: req.installment_id ?? null,
            paid_on: req.paid_on,
            amount_minor: req.amount_minor,
            processor_fee_minor: req.processor_fee_minor ?? "0",
            method_account_id: req.method_account_id ?? null,
            processor_name: req.processor_name ?? null,
            site_url: req.site_url ?? null,
            notes: req.notes ?? null,
            version: 1,
          });
          const ty = taxYearsStore.find((y) => y.id === req.tax_year_id);
          if (!ty) throw new IpcClientError("not_found");
          return materializeTaxYear(ty).payments.find((p) => p.id === nextId) as T;
        }

        case "update_tax_payment": {
          ensureUnlocked();
          const req = args?.req as UpdateTaxPaymentReq;
          const existing = taxPaymentsStore.find((p) => p.id === req.id);
          if (!existing) throw new IpcClientError("not_found");
          if (req.clear_confirmation_number) {
            delete secrets[`tax_payment:${req.id}:confirmation_number`];
          } else if (req.confirmation_number) {
            secrets[`tax_payment:${req.id}:confirmation_number`] = req.confirmation_number;
          }
          if (req.clear_eft_number) {
            delete secrets[`tax_payment:${req.id}:eft_number`];
          } else if (req.eft_number) {
            secrets[`tax_payment:${req.id}:eft_number`] = req.eft_number;
          }
          existing.installment_id = req.installment_id ?? null;
          existing.paid_on = req.paid_on;
          existing.amount_minor = req.amount_minor;
          existing.processor_fee_minor = req.processor_fee_minor ?? "0";
          existing.method_account_id = req.method_account_id ?? null;
          existing.processor_name = req.processor_name ?? null;
          existing.site_url = req.site_url ?? null;
          existing.notes = req.notes ?? null;
          existing.version += 1;
          const ty = taxYearsStore.find((y) => y.id === existing.tax_year_id);
          if (!ty) throw new IpcClientError("not_found");
          return materializeTaxYear(ty).payments.find((p) => p.id === req.id) as T;
        }

        case "delete_tax_payment": {
          ensureUnlocked();
          const id = Number(args?.id);
          const idx = taxPaymentsStore.findIndex((p) => p.id === id);
          if (idx >= 0) taxPaymentsStore.splice(idx, 1);
          return undefined as T;
        }

        case "list_pinned_links": {
          ensureUnlocked();
          const tyId = args?.tax_year_id as number | null | undefined;
          return pinnedLinksStore
            .filter((lk) => tyId == null || lk.tax_year_id === tyId)
            .map(materializePinnedLink) as T;
        }

        case "create_pinned_link": {
          ensureUnlocked();
          const req = args?.req as CreatePinnedLinkReq;
          const nextId = pinnedLinksStore.reduce((m, lk) => Math.max(m, lk.id), 0) + 1;
          const created: StoredPinnedLink = {
            id: nextId,
            label: req.label,
            url: req.url,
            tax_year_id: req.tax_year_id ?? null,
            person_id: req.person_id ?? null,
            notes: req.notes ?? null,
            version: 1,
          };
          pinnedLinksStore.push(created);
          return materializePinnedLink(created) as T;
        }

        case "update_pinned_link": {
          ensureUnlocked();
          const req = args?.req as UpdatePinnedLinkReq;
          const existing = pinnedLinksStore.find((lk) => lk.id === req.id);
          if (!existing) throw new IpcClientError("not_found");
          existing.label = req.label;
          existing.url = req.url;
          existing.tax_year_id = req.tax_year_id ?? null;
          existing.person_id = req.person_id ?? null;
          existing.notes = req.notes ?? null;
          existing.version += 1;
          return materializePinnedLink(existing) as T;
        }

        case "delete_pinned_link": {
          ensureUnlocked();
          const id = Number(args?.id);
          const idx = pinnedLinksStore.findIndex((lk) => lk.id === id);
          if (idx >= 0) pinnedLinksStore.splice(idx, 1);
          return undefined as T;
        }

        case "list_loyalty_programs":
          ensureUnlocked();
          return loyaltyProgramsStore.map(materializeLoyaltyProgram) as T;

        case "create_loyalty_program": {
          ensureUnlocked();
          const req = args?.req as CreateLoyaltyProgramReq;
          const nextId = loyaltyProgramsStore.reduce((m, p) => Math.max(m, p.id), 0) + 1;
          const ownerIds = [req.primary_owner_id, ...(req.additional_owner_ids ?? [])];
          const created: StoredLoyaltyProgram = {
            id: nextId,
            name: req.name,
            kind: req.kind,
            unit: req.unit,
            balance: null,
            balance_as_of: null,
            last_checked: null,
            expiration_policy: req.expiration_policy ?? null,
            next_expiration_on: req.next_expiration_on ?? null,
            next_expiration_amount: req.next_expiration_amount ?? null,
            login_url: req.login_url ?? null,
            login_username: req.login_username ?? null,
            notes: req.notes ?? null,
            version: 1,
            owner_ids: ownerIds,
            linked_account_ids: [...(req.linked_account_ids ?? [])],
          };
          loyaltyProgramsStore.push(created);
          return materializeLoyaltyProgram(created) as T;
        }

        case "update_loyalty_program": {
          ensureUnlocked();
          const req = args?.req as UpdateLoyaltyProgramReq;
          const existing = loyaltyProgramsStore.find((p) => p.id === req.id);
          if (!existing) throw new IpcClientError("not_found");
          existing.name = req.name;
          existing.kind = req.kind;
          existing.unit = req.unit;
          existing.owner_ids = [req.primary_owner_id, ...(req.additional_owner_ids ?? [])];
          existing.linked_account_ids = [...(req.linked_account_ids ?? [])];
          existing.expiration_policy = req.expiration_policy ?? null;
          existing.next_expiration_on = req.next_expiration_on ?? null;
          existing.next_expiration_amount = req.next_expiration_amount ?? null;
          existing.login_url = req.login_url ?? null;
          existing.login_username = req.login_username ?? null;
          existing.notes = req.notes ?? null;
          existing.version += 1;
          return materializeLoyaltyProgram(existing) as T;
        }

        case "delete_loyalty_program": {
          ensureUnlocked();
          const id = Number(args?.id);
          const idx = loyaltyProgramsStore.findIndex((p) => p.id === id);
          if (idx >= 0) loyaltyProgramsStore.splice(idx, 1);
          return undefined as T;
        }

        case "save_loyalty_balance": {
          ensureUnlocked();
          const req = args?.req as SaveLoyaltyBalanceReq;
          const existing = loyaltyProgramsStore.find((p) => p.id === req.program_id);
          if (!existing) throw new IpcClientError("not_found");
          existing.balance = req.balance ?? null;
          existing.balance_as_of = req.balance != null ? (req.as_of ?? today) : null;
          existing.last_checked = req.balance != null ? (req.as_of ?? today) : null;
          existing.version += 1;
          return materializeLoyaltyProgram(existing) as T;
        }

        case "record_loyalty_activity": {
          ensureUnlocked();
          const req = args?.req as RecordLoyaltyActivityReq;
          const existing = loyaltyProgramsStore.find((p) => p.id === req.program_id);
          if (!existing) throw new IpcClientError("not_found");
          const cur = existing.balance != null ? BigInt(existing.balance) : 0n;
          const nextBal = cur + BigInt(req.delta_points);
          existing.balance = nextBal.toString();
          existing.balance_as_of = req.activity_on;
          existing.last_checked = req.activity_on;
          existing.version += 1;
          const nextActId = loyaltyActivitiesStore.reduce((m, a) => Math.max(m, a.id), 0) + 1;
          loyaltyActivitiesStore.push({
            id: nextActId,
            program_id: existing.id,
            program_name: existing.name,
            activity_on: req.activity_on,
            kind: req.kind,
            delta_points: req.delta_points,
            counterparty_program_id: null,
            counterparty_program_name: null,
            notes: req.notes ?? null,
          });
          return materializeLoyaltyProgram(existing) as T;
        }

        case "transfer_loyalty_points": {
          ensureUnlocked();
          const req = args?.req as TransferLoyaltyPointsReq;
          const fromProg = loyaltyProgramsStore.find((p) => p.id === req.from_program_id);
          const toProg = loyaltyProgramsStore.find((p) => p.id === req.to_program_id);
          if (!fromProg || !toProg || fromProg.id === toProg.id) {
            throw new IpcClientError("invalid_constraint");
          }
          const fp = BigInt(req.from_points);
          const tp = BigInt(req.to_points);
          fromProg.balance = ((fromProg.balance != null ? BigInt(fromProg.balance) : 0n) - fp).toString();
          toProg.balance = ((toProg.balance != null ? BigInt(toProg.balance) : 0n) + tp).toString();
          fromProg.balance_as_of = req.activity_on;
          fromProg.last_checked = req.activity_on;
          fromProg.version += 1;
          toProg.balance_as_of = req.activity_on;
          toProg.last_checked = req.activity_on;
          toProg.version += 1;
          const id1 = loyaltyActivitiesStore.reduce((m, a) => Math.max(m, a.id), 0) + 1;
          loyaltyActivitiesStore.push({
            id: id1,
            program_id: fromProg.id,
            program_name: fromProg.name,
            activity_on: req.activity_on,
            kind: "transfer_out",
            delta_points: (-fp).toString(),
            counterparty_program_id: toProg.id,
            counterparty_program_name: toProg.name,
            notes: req.notes ?? null,
          });
          loyaltyActivitiesStore.push({
            id: id1 + 1,
            program_id: toProg.id,
            program_name: toProg.name,
            activity_on: req.activity_on,
            kind: "transfer_in",
            delta_points: tp.toString(),
            counterparty_program_id: fromProg.id,
            counterparty_program_name: fromProg.name,
            notes: req.notes ?? null,
          });
          return {
            from_program: materializeLoyaltyProgram(fromProg),
            to_program: materializeLoyaltyProgram(toProg),
          } satisfies LoyaltyTransferResultDto as T;
        }

        case "list_loyalty_activities": {
          ensureUnlocked();
          const pid = args?.program_id as number | null | undefined;
          return loyaltyActivitiesStore
            .filter((a) => pid == null || a.program_id === pid)
            .map((a) => ({ ...a })) as T;
        }

        case "list_identity_documents": {
          ensureUnlocked();
          const pid = args?.person_id as number | null | undefined;
          return identityDocsStore
            .filter((d) => pid == null || d.person_id === pid)
            .map((d) => ({
              ...d,
              days_until_expiry: d.expires_on ? civilDaysDiff(d.expires_on, today) : null,
            })) as T;
        }

        case "create_identity_document": {
          ensureUnlocked();
          const req = args?.req as CreateIdentityDocumentReq;
          const nextId = identityDocsStore.reduce((m, d) => Math.max(m, d.id), 0) + 1;
          if (req.document_number) {
            secrets[`identity_document:${nextId}:document_number`] = req.document_number;
          }
          const created: IdentityDocumentDto = {
            id: nextId,
            person_id: req.person_id,
            person_name:
              people.find((p) => p.id === req.person_id)?.preferred_name ??
              `person-${req.person_id}`,
            doc_type: req.doc_type,
            issuing_region: req.issuing_region ?? null,
            has_document_number: Boolean(req.document_number),
            last4: req.last4 ?? deriveDocLast4(req.document_number),
            license_class: req.license_class ?? null,
            endorsements: req.endorsements ?? null,
            restrictions: req.restrictions ?? null,
            issued_on: req.issued_on ?? null,
            expires_on: req.expires_on ?? null,
            days_until_expiry: req.expires_on ? civilDaysDiff(req.expires_on, today) : null,
            name_on_document: req.name_on_document ?? null,
            notes: req.notes ?? null,
            version: 1,
          };
          identityDocsStore.push(created);
          return { ...created } as T;
        }

        case "update_identity_document": {
          ensureUnlocked();
          const req = args?.req as UpdateIdentityDocumentReq;
          const existing = identityDocsStore.find((d) => d.id === req.id);
          if (!existing) throw new IpcClientError("not_found");
          if (req.clear_document_number) {
            delete secrets[`identity_document:${req.id}:document_number`];
            existing.has_document_number = false;
            existing.last4 = req.last4 ?? null;
          } else if (req.document_number) {
            secrets[`identity_document:${req.id}:document_number`] = req.document_number;
            existing.has_document_number = true;
            existing.last4 = req.last4 ?? deriveDocLast4(req.document_number);
          } else if (req.last4 !== undefined) {
            existing.last4 = req.last4 ?? existing.last4 ?? null;
          }
          existing.person_id = req.person_id;
          existing.person_name =
            people.find((p) => p.id === req.person_id)?.preferred_name ??
            `person-${req.person_id}`;
          existing.doc_type = req.doc_type;
          existing.issuing_region = req.issuing_region ?? null;
          existing.license_class = req.license_class ?? null;
          existing.endorsements = req.endorsements ?? null;
          existing.restrictions = req.restrictions ?? null;
          existing.issued_on = req.issued_on ?? null;
          existing.expires_on = req.expires_on ?? null;
          existing.days_until_expiry = existing.expires_on
            ? civilDaysDiff(existing.expires_on, today)
            : null;
          existing.name_on_document = req.name_on_document ?? null;
          existing.notes = req.notes ?? null;
          existing.version += 1;
          return { ...existing } as T;
        }

        case "delete_identity_document": {
          ensureUnlocked();
          const id = Number(args?.id);
          const idx = identityDocsStore.findIndex((d) => d.id === id);
          if (idx >= 0) identityDocsStore.splice(idx, 1);
          return undefined as T;
        }

        case "list_credit_scores": {
          ensureUnlocked();
          const pid = args?.person_id as number | null | undefined;
          return creditScoresStore
            .filter((s) => pid == null || s.person_id === pid)
            .sort((a, b) => b.recorded_on.localeCompare(a.recorded_on) || b.id - a.id)
            .map((s) => ({ ...s })) as T;
        }

        case "list_latest_credit_scores": {
          ensureUnlocked();
          const pid = args?.person_id as number | null | undefined;
          const sorted = creditScoresStore
            .filter((s) => pid == null || s.person_id === pid)
            .sort((a, b) => b.recorded_on.localeCompare(a.recorded_on) || b.id - a.id);
          const seen = new Set<string>();
          const latest: CreditScoreDto[] = [];
          for (const s of sorted) {
            const key = `${s.person_id}:${s.bureau.toLowerCase()}`;
            if (!seen.has(key)) {
              seen.add(key);
              latest.push({ ...s });
            }
          }
          return latest as T;
        }

        case "add_credit_score": {
          ensureUnlocked();
          const req = args?.req as AddCreditScoreReq;
          if (!Number.isInteger(req.score) || req.score <= 0) {
            throw new IpcClientError("invalid_constraint");
          }
          const nextId = creditScoresStore.reduce((m, s) => Math.max(m, s.id), 0) + 1;
          const created: CreditScoreDto = {
            id: nextId,
            person_id: req.person_id,
            person_name:
              people.find((p) => p.id === req.person_id)?.preferred_name ??
              `person-${req.person_id}`,
            bureau: req.bureau,
            score: req.score,
            recorded_on: req.recorded_on,
            notes: req.notes ?? null,
            version: 1,
          };
          creditScoresStore.push(created);
          return { ...created } as T;
        }

        case "update_credit_score": {
          ensureUnlocked();
          const req = args?.req as UpdateCreditScoreReq;
          const existing = creditScoresStore.find((s) => s.id === req.id);
          if (!existing) throw new IpcClientError("not_found");
          existing.person_id = req.person_id;
          existing.person_name =
            people.find((p) => p.id === req.person_id)?.preferred_name ??
            `person-${req.person_id}`;
          existing.bureau = req.bureau;
          existing.score = req.score;
          existing.recorded_on = req.recorded_on;
          existing.notes = req.notes ?? null;
          existing.version += 1;
          return { ...existing } as T;
        }

        case "delete_credit_score": {
          ensureUnlocked();
          const id = Number(args?.id);
          const idx = creditScoresStore.findIndex((s) => s.id === id);
          if (idx >= 0) creditScoresStore.splice(idx, 1);
          return undefined as T;
        }

        case "get_agenda": {
          ensureUnlocked();
          const asOfDate = (args?.as_of as string | null | undefined) || today;
          const personId = args?.person_id as number | null | undefined;
          let items = evaluateAgendaItems(asOfDate);
          if (personId != null) {
            items = items.filter(
              (item) => item.person_id === personId || item.owner_ids.includes(personId),
            );
          }
          return {
            as_of: asOfDate,
            settings: { ...agendaSettings },
            items,
          } satisfies AgendaViewDto as T;
        }

        case "get_agenda_settings": {
          ensureUnlocked();
          return { ...agendaSettings } satisfies AgendaSettingsDto as T;
        }

        case "update_agenda_settings": {
          ensureUnlocked();
          const req = args?.req as UpdateAgendaSettingsReq;
          const vals = [
            req.document_expiry_days,
            req.policy_renewal_days,
            req.warranty_days,
            req.warranty_miles,
            req.promo_rate_days,
            req.signup_bonus_days,
            req.annual_fee_days,
            req.tax_installment_days,
            req.rate_lock_days,
            req.manual_premium_days,
          ];
          if (vals.some((v) => !Number.isInteger(v) || v < 0)) {
            throw new IpcClientError("invalid_constraint");
          }
          if (req.expected_version !== agendaSettings.version) {
            throw new IpcClientError("conflict");
          }
          agendaSettings = {
            document_expiry_days: req.document_expiry_days,
            policy_renewal_days: req.policy_renewal_days,
            warranty_days: req.warranty_days,
            warranty_miles: req.warranty_miles,
            promo_rate_days: req.promo_rate_days,
            signup_bonus_days: req.signup_bonus_days,
            annual_fee_days: req.annual_fee_days,
            tax_installment_days: req.tax_installment_days,
            rate_lock_days: req.rate_lock_days,
            manual_premium_days: req.manual_premium_days,
            notifications_enabled: Boolean(req.notifications_enabled),
            version: agendaSettings.version + 1,
          };
          dispatchedAgendaKeys.clear();
          return { ...agendaSettings } satisfies AgendaSettingsDto as T;
        }

        case "sync_agenda_notifications": {
          ensureUnlocked();
          const asOfDate = (args?.as_of as string | null | undefined) || today;
          const items = evaluateAgendaItems(asOfDate);
          if (!agendaSettings.notifications_enabled) {
            return {
              notifications_enabled: false,
              evaluated_count: items.length,
              dispatched_count: 0,
              dispatched_keys: [],
            } satisfies NotificationSyncDto as T;
          }
          const dispatchedKeys: string[] = [];
          for (const item of items) {
            if (dispatchedAgendaKeys.has(item.item_key)) continue;
            dispatchedAgendaKeys.add(item.item_key);
            dispatchedKeys.push(item.item_key);
          }
          return {
            notifications_enabled: true,
            evaluated_count: items.length,
            dispatched_count: dispatchedKeys.length,
            dispatched_keys: dispatchedKeys,
          } satisfies NotificationSyncDto as T;
        }

        case "list_custom_column_defs": {
          ensureUnlocked();
          const reg = args?.register as string | null | undefined;
          if (reg != null && !VALID_CUSTOM_REGISTERS.has(reg)) {
            throw new IpcClientError("invalid_constraint");
          }
          return customColumnDefsStore
            .filter((d) => reg == null || d.register === reg)
            .sort(
              (a, b) =>
                a.register.localeCompare(b.register) ||
                a.sort_order - b.sort_order ||
                a.name.localeCompare(b.name) ||
                a.id - b.id,
            )
            .map((d) => ({ ...d })) as T;
        }

        case "create_custom_column_def": {
          ensureUnlocked();
          const req = args?.req as CreateCustomColumnDefReq;
          const reg = req.register.trim();
          const name = req.name.trim();
          const sortOrder = req.sort_order ?? 0;
          if (
            !VALID_CUSTOM_REGISTERS.has(reg) ||
            !name ||
            !VALID_CUSTOM_TYPES.has(req.col_type) ||
            !Number.isInteger(sortOrder) ||
            sortOrder < 0
          ) {
            throw new IpcClientError("invalid_constraint");
          }
          const nextId = customColumnDefsStore.reduce((m, d) => Math.max(m, d.id), 0) + 1;
          const created: CustomColumnDefDto = {
            id: nextId,
            register: reg,
            name,
            col_type: req.col_type,
            sort_order: sortOrder,
            version: 1,
          };
          customColumnDefsStore.push(created);
          return { ...created } as T;
        }

        case "update_custom_column_def": {
          ensureUnlocked();
          const req = args?.req as UpdateCustomColumnDefReq;
          const existing = customColumnDefsStore.find((d) => d.id === req.id);
          if (!existing) throw new IpcClientError("not_found");
          if (existing.version !== req.expected_version) throw new IpcClientError("conflict");
          const name = req.name.trim();
          const sortOrder = req.sort_order ?? existing.sort_order;
          if (!name || !Number.isInteger(sortOrder) || sortOrder < 0) {
            throw new IpcClientError("invalid_constraint");
          }
          existing.name = name;
          existing.sort_order = sortOrder;
          existing.version += 1;
          return { ...existing } as T;
        }

        case "delete_custom_column_def": {
          ensureUnlocked();
          const id = Number(args?.id);
          for (let i = customColumnValuesStore.length - 1; i >= 0; i -= 1) {
            if (customColumnValuesStore[i]?.column_def_id === id) {
              customColumnValuesStore.splice(i, 1);
            }
          }
          const idx = customColumnDefsStore.findIndex((d) => d.id === id);
          if (idx >= 0) customColumnDefsStore.splice(idx, 1);
          return undefined as T;
        }

        case "list_custom_column_values": {
          ensureUnlocked();
          const reg = String(args?.register ?? "").trim();
          const recordId = args?.record_id as number | null | undefined;
          if (!VALID_CUSTOM_REGISTERS.has(reg)) {
            throw new IpcClientError("invalid_constraint");
          }
          const defIds = new Set(
            customColumnDefsStore.filter((d) => d.register === reg).map((d) => d.id),
          );
          return customColumnValuesStore
            .filter(
              (v) =>
                defIds.has(v.column_def_id) && (recordId == null || v.record_id === recordId),
            )
            .map((v) => ({ ...v })) as T;
        }

        case "set_custom_column_value": {
          ensureUnlocked();
          const req = args?.req as SetCustomColumnValueReq;
          if (!Number.isInteger(req.record_id) || req.record_id <= 0) {
            throw new IpcClientError("invalid_constraint");
          }
          const def = customColumnDefsStore.find((d) => d.id === req.column_def_id);
          if (!def) throw new IpcClientError("invalid_constraint");
          let accIdx = -1;
          if (def.register === "account") {
            accIdx = accounts.findIndex((a) => a.id === req.record_id);
            if (accIdx < 0) throw new IpcClientError("not_found");
            if (
              req.expected_version != null &&
              accounts[accIdx]!.version !== req.expected_version
            ) {
              throw new IpcClientError("conflict");
            }
          }
          const bumpParentVersion = () => {
            if (accIdx >= 0) {
              const prevAcc = accounts[accIdx]!;
              accounts[accIdx] = { ...prevAcc, version: prevAcc.version + 1 };
            }
          };
          const existingIdx = customColumnValuesStore.findIndex(
            (v) => v.column_def_id === req.column_def_id && v.record_id === req.record_id,
          );
          const cleaned = req.value_text?.trim() ?? "";
          if (!cleaned) {
            if (existingIdx >= 0) customColumnValuesStore.splice(existingIdx, 1);
            bumpParentVersion();
            return null as T;
          }
          const canonical = validateCustomValue(def.col_type, cleaned);
          if (existingIdx >= 0) {
            const existing = customColumnValuesStore[existingIdx]!;
            existing.value_text = canonical;
            existing.version += 1;
            bumpParentVersion();
            return { ...existing } as T;
          }
          const nextId = customColumnValuesStore.reduce((m, v) => Math.max(m, v.id), 0) + 1;
          const created: CustomColumnValueDto = {
            id: nextId,
            column_def_id: req.column_def_id,
            record_id: req.record_id,
            value_text: canonical,
            version: 1,
          };
          customColumnValuesStore.push(created);
          bumpParentVersion();
          return { ...created } as T;
        }

        case "list_attachments_meta": {
          ensureUnlocked();
          const table = args?.record_table as string | null | undefined;
          const recordId = args?.record_id as number | null | undefined;
          if (table != null && !VALID_CUSTOM_REGISTERS.has(table)) {
            throw new IpcClientError("invalid_constraint");
          }
          return attachmentsMetaStore
            .filter(
              (m) =>
                (table == null || m.record_table === table) &&
                (recordId == null || m.record_id === recordId),
            )
            .sort((a, b) => b.created_at - a.created_at || b.id - a.id)
            .map((m) => ({ ...m })) as T;
        }

        case "add_attachment": {
          ensureUnlocked();
          const req = args?.req as AddAttachmentReq;
          const table = req.record_table.trim();
          const filename = req.filename.trim();
          const mimeType = req.mime_type.trim();
          if (
            !VALID_CUSTOM_REGISTERS.has(table) ||
            !Number.isInteger(req.record_id) ||
            req.record_id <= 0 ||
            !filename ||
            !mimeType
          ) {
            throw new IpcClientError("invalid_constraint");
          }
          const byteLen = decodeBase64Len(req.bytes_base64);
          const nextId = attachmentsMetaStore.reduce((m, a) => Math.max(m, a.id), 0) + 1;
          const meta: AttachmentMetaDto = {
            id: nextId,
            record_table: table,
            record_id: req.record_id,
            filename,
            mime_type: mimeType,
            byte_len: byteLen,
            created_at: 1795700000 + nextId,
            notes: req.notes?.trim() || null,
            version: 1,
          };
          attachmentsMetaStore.push(meta);
          attachmentBlobsStore.set(nextId, req.bytes_base64);
          return { ...meta } as T;
        }

        case "read_attachment_bytes": {
          ensureUnlocked();
          const id = Number(args?.attachment_id);
          const meta = attachmentsMetaStore.find((m) => m.id === id);
          const bytesBase64 = attachmentBlobsStore.get(id);
          if (!meta || bytesBase64 === undefined) {
            throw new IpcClientError("not_found");
          }
          return {
            meta: { ...meta },
            bytes_base64: bytesBase64,
          } satisfies AttachmentPayloadDto as T;
        }

        case "delete_attachment": {
          ensureUnlocked();
          const id = Number(args?.attachment_id);
          attachmentBlobsStore.delete(id);
          const idx = attachmentsMetaStore.findIndex((m) => m.id === id);
          if (idx >= 0) attachmentsMetaStore.splice(idx, 1);
          return undefined as T;
        }

        case "pick_book_directory": {
          const pickerMode = String(args?.mode ?? "open") as DirectoryPickerMode;
          const currentPath =
            typeof args?.current_path === "string" ? args.current_path : null;
          if (typeof pickDirectoryResult === "function") {
            return pickDirectoryResult(pickerMode, currentPath) as T;
          }
          return (pickDirectoryResult ?? null) as T;
        }

        case "get_about_info": {
          // Available even while locked!
          return {
            product_name: "CaiShen",
            technical_id: "caishen",
            pronunciation: "cash in",
            origin:
              "The name is the Chinese god of wealth. In Thai, via Teochew, he is ไฉ่ซิงเอี๊ย (Chai Sing Ia), and people call him เทพเจ้าแห่งโชคลาภ, the god of fortune.",
            license: "GPL-3.0-only",
            version: "1.10.0",
            schema_version: 20,
          } satisfies AboutInfoDto as T;
        }

        case "get_mcp_info": {
          // Available even while locked!
          const remoteBase = hostUrl ? hostUrl.replace(/\/+$/, "") : null;
          const stdioCommand =
            mode === "hosted" && remoteBase
              ? `caishen mcp --url ${remoteBase}`
              : `caishen mcp --book ${bookPath || "/path/to/household.caishen"}`;
          return {
            protocol_version: "2025-03-26",
            tool_count: 38,
            resource_count: 12,
            resource_template_count: 12,
            prompt_count: 12,
            remote_mcp_path: "/mcp",
            oauth_discovery_path: "/.well-known/oauth-protected-resource",
            default_scopes: ["ledger:read", "ledger:write"],
            opt_in_scopes: ["ledger:secrets", "ledger:delete", "ledger:admin"],
            stdio_command: stdioCommand,
            ...(remoteBase
              ? {
                  hosted_url: remoteBase,
                  remote_mcp_url: `${remoteBase}/mcp`,
                }
              : {}),
          } satisfies McpInfoDto as T;
        }

        case "get_license_text": {
          // Available even while locked!
          return [
            "                    GNU GENERAL PUBLIC LICENSE",
            "                       Version 3, 29 June 2007",
            "",
            " Copyright (C) 2007 Free Software Foundation, Inc. <https://fsf.org/>",
            " Everyone is permitted to copy and distribute verbatim copies",
            " of this license document, but changing it is not allowed.",
            "",
            "CaiShen is free software licensed under GPL-3.0-only.",
          ].join("\n") as T;
        }

        case "backup_book": {
          ensureUnlocked();
          const destPath = String(args?.dest_path ?? "").trim();
          if (!destPath) throw new IpcClientError("invalid_constraint");
          return {
            dest_path: destPath,
            files_copied: 12,
            bytes_copied: 65536,
          } satisfies BackupResultDto as T;
        }

        case "list_exportable_registers": {
          ensureUnlocked();
          const baseName =
            bookPath
              .split(/[\\/]/)
              .filter((s) => s.length > 0)
              .pop() ?? "caishen";
          return {
            book_name: baseName,
            registers: Array.from(VALID_CUSTOM_REGISTERS),
          } satisfies ExportableRegistersDto as T;
        }

        case "export_register_csv": {
          ensureUnlocked();
          const req = args?.req as ExportRegisterCsvReq;
          const reg = req.register.trim();
          if (reg.startsWith("__kit_") || !VALID_CUSTOM_REGISTERS.has(reg)) {
            throw new IpcClientError("invalid_constraint");
          }
          const baseName =
            bookPath
              .split(/[\\/]/)
              .filter((s) => s.length > 0)
              .pop() ?? "caishen";
          if (req.include_secrets) {
            const typed = req.typed_book_name ?? "";
            if (!req.plaintext_confirmed || !typed || typed !== baseName) {
              throw new IpcClientError("secrets_export_confirmation_required");
            }
          }
          const csvEscape = (v: string) =>
            /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
          let csv = "";
          if (reg === "account") {
            const headers = req.include_secrets
              ? ["id", "name", "kind", "notes", "secret_note"]
              : ["id", "name", "kind", "notes"];
            const lines = [headers.join(",")];
            for (const a of accounts) {
              const cols = [String(a.id), a.name, a.kind, a.notes ?? ""];
              if (req.include_secrets) {
                cols.push(secrets[`account:${a.id}:secret_note`] ?? "");
              }
              lines.push(cols.map(csvEscape).join(","));
            }
            csv = `${lines.join("\r\n")}\r\n`;
          } else {
            csv = `id,register\r\n1,${csvEscape(reg)}\r\n`;
          }
          const trimmedOut = req.output_path?.trim() || null;
          return {
            register: reg,
            include_secrets: Boolean(req.include_secrets),
            csv,
            saved_path: trimmedOut,
          } satisfies ExportRegisterCsvDto as T;
        }

        case "update_account_notes": {
          ensureUnlocked();
          const accountId = Number(args?.account_id);
          const expectedVersion = Number(args?.expected_version);
          const idx = accounts.findIndex((a) => a.id === accountId);
          if (idx < 0) throw new IpcClientError("not_found");
          const acct = accounts[idx]!;
          if (acct.version !== expectedVersion) throw new IpcClientError("conflict");
          const rawNotes = args?.notes as string | null | undefined;
          const cleaned = rawNotes != null && rawNotes.trim().length > 0 ? rawNotes.trim() : null;
          const updated: AccountRowDto = {
            ...acct,
            notes: cleaned,
            version: acct.version + 1,
          };
          accounts[idx] = updated;
          return { ...updated } as T;
        }

        case "update_account": {
          ensureUnlocked();
          const accountId = Number(args?.account_id);
          const patch = (args?.patch ?? {}) as UpdateAccountPatch;
          const idx = accounts.findIndex((a) => a.id === accountId);
          if (idx < 0) throw new IpcClientError("not_found");
          const acct = accounts[idx]!;
          if (acct.version !== patch.expected_version) throw new IpcClientError("conflict");
          const updated: AccountRowDto = { ...acct, version: acct.version + 1 };
          if (patch.login_url !== undefined) {
            const url = patch.login_url?.trim() || null;
            if (url && !isHttpUrl(url)) throw new IpcClientError("invalid_constraint");
            updated.login_url = url;
          }
          if (patch.login_username !== undefined) {
            const username = patch.login_username?.trim() || null;
            if (username && /\p{Cc}/u.test(username)) throw new IpcClientError("invalid_constraint");
            updated.login_username = username;
          }
          if (patch.name !== undefined) updated.name = patch.name.trim();
          if (patch.kind !== undefined) updated.kind = patch.kind;
          if ("subtype" in patch) updated.subtype = patch.subtype ?? null;
          if (patch.currency !== undefined) updated.currency = patch.currency;
          if ("opened_on" in patch) updated.opened_on = patch.opened_on ?? null;
          if ("closed_on" in patch) updated.closed_on = patch.closed_on ?? null;
          if (patch.counts_toward_net_worth !== undefined) {
            updated.counts_toward_net_worth = patch.counts_toward_net_worth;
          }
          if (patch.bucket !== undefined) updated.bucket = patch.bucket;
          if (patch.business !== undefined) updated.business = patch.business;
          if ("notes" in patch) updated.notes = patch.notes ?? null;
          if ("last4" in patch) updated.last4 = patch.last4 ?? null;
          if ("account_number" in patch) {
            const number = patch.account_number?.trim() || null;
            updated.account_number = number;
            updated.last4 = number?.replace(/\s/g, "").slice(-4) ?? null;
          }
          if ("due_day" in patch) updated.due_day = patch.due_day ?? null;
          if ("statement_close_day" in patch) {
            updated.statement_close_day = patch.statement_close_day ?? null;
          }
          if ("credit_limit_minor" in patch) {
            updated.credit_limit_minor = toMinorOpt(patch.credit_limit_minor);
          }
          if ("pending_amount_minor" in patch) {
            updated.pending_amount_minor = toMinorOpt(patch.pending_amount_minor);
          }
          if ("annual_fee_minor" in patch) {
            updated.annual_fee_minor = toMinorOpt(patch.annual_fee_minor);
          }
          if (patch.owners && patch.owners.length > 0) {
            updated.owner_ids = patch.owners.map((o) => o.person_id);
            updated.owner_names = updated.owner_ids.map(
              (id) => people.find((p) => p.id === id)?.preferred_name ?? `person-${id}`,
            );
            updated.is_joint = updated.owner_ids.length > 1;
          }
          accounts[idx] = updated;
          return { ...updated } as T;
        }

        case "set_account_secret_note": {
          ensureUnlocked();
          const accountId = Number(args?.account_id);
          const expectedVersion = Number(args?.expected_version);
          const idx = accounts.findIndex((a) => a.id === accountId);
          if (idx < 0) throw new IpcClientError("not_found");
          const acct = accounts[idx]!;
          if (acct.version !== expectedVersion) throw new IpcClientError("conflict");
          const secretNote = args?.secret_note as string | null | undefined;
          const secretKey = `account:${accountId}:secret_note`;
          if (secretNote && secretNote.trim()) {
            secrets[secretKey] = secretNote.trim();
          } else {
            delete secrets[secretKey];
          }
          const updated: AccountRowDto = {
            ...acct,
            has_secret_note: Boolean(secrets[secretKey]),
            version: acct.version + 1,
          };
          accounts[idx] = updated;
          return { ...updated } as T;
        }

        case "close_account": {
          ensureUnlocked();
          const accountId = Number(args?.account_id);
          const closedOn = String(args?.closed_on ?? "");
          const expectedVersion = Number(args?.expected_version);
          const idx = accounts.findIndex((a) => a.id === accountId);
          if (idx < 0) throw new IpcClientError("not_found");
          const acct = accounts[idx]!;
          if (acct.version !== expectedVersion) throw new IpcClientError("conflict");
          const updated: AccountRowDto = { ...acct, closed_on: closedOn, version: acct.version + 1 };
          accounts[idx] = updated;
          return { ...updated } as T;
        }

        case "reopen_account": {
          ensureUnlocked();
          const accountId = Number(args?.account_id);
          const expectedVersion = Number(args?.expected_version);
          const idx = accounts.findIndex((a) => a.id === accountId);
          if (idx < 0) throw new IpcClientError("not_found");
          const acct = accounts[idx]!;
          if (acct.version !== expectedVersion) throw new IpcClientError("conflict");
          const updated: AccountRowDto = { ...acct, closed_on: null, version: acct.version + 1 };
          accounts[idx] = updated;
          return { ...updated } as T;
        }

        case "delete_account": {
          ensureUnlocked();
          const accountId = Number(args?.account_id);
          const expectedVersion = Number(args?.expected_version);
          const idx = accounts.findIndex((a) => a.id === accountId);
          if (idx < 0) throw new IpcClientError("not_found");
          if (accounts[idx]!.version !== expectedVersion) throw new IpcClientError("conflict");
          accounts.splice(idx, 1);
          for (let i = signupBonusesStore.length - 1; i >= 0; i -= 1) {
            if (signupBonusesStore[i]!.account_id === accountId) {
              signupBonusesStore.splice(i, 1);
            }
          }
          return undefined as T;
        }

        case "get_person": {
          ensureUnlocked();
          const personId = Number(args?.person_id);
          const p = people.find((x) => x.id === personId);
          if (!p) throw new IpcClientError("not_found");
          return buildPersonDetail(p) as T;
        }

        case "update_person": {
          ensureUnlocked();
          const personId = Number(args?.person_id);
          const patch = (args?.patch ?? {}) as UpdatePersonPatch;
          const p = people.find((x) => x.id === personId);
          if (!p) throw new IpcClientError("not_found");
          if (patch.legal_name !== undefined) p.legal_name = patch.legal_name.trim();
          if (patch.preferred_name !== undefined) p.preferred_name = patch.preferred_name.trim();
          if (patch.kind !== undefined) p.kind = patch.kind as PersonDto["kind"];
          if ("color" in patch) p.color = patch.color ?? "#2D7FF9";
          if ("relationship" in patch) p.relationship = patch.relationship ?? null;
          if (patch.archived !== undefined) p.archived = patch.archived;
          const ex = (personExtrasById[personId] ??= {
            phone: null,
            email: null,
            address: null,
            tax_id_kind: null,
          });
          if ("phone" in patch) ex.phone = patch.phone ?? null;
          if ("email" in patch) ex.email = patch.email ?? null;
          if ("address" in patch) ex.address = patch.address ?? null;
          if ("tax_id_kind" in patch) ex.tax_id_kind = patch.tax_id_kind ?? null;
          if ("dob" in patch) {
            if (patch.dob) secrets[`person:${personId}:dob`] = patch.dob;
            else delete secrets[`person:${personId}:dob`];
          }
          if ("tax_id" in patch) {
            if (patch.tax_id) secrets[`person:${personId}:tax_id`] = patch.tax_id;
            else delete secrets[`person:${personId}:tax_id`];
          }
          return buildPersonDetail(p) as T;
        }

        case "archive_person": {
          ensureUnlocked();
          const personId = Number(args?.person_id);
          const p = people.find((x) => x.id === personId);
          if (!p) throw new IpcClientError("not_found");
          p.archived = true;
          return buildPersonDetail(p) as T;
        }

        case "unarchive_person": {
          ensureUnlocked();
          const personId = Number(args?.person_id);
          const p = people.find((x) => x.id === personId);
          if (!p) throw new IpcClientError("not_found");
          p.archived = false;
          return buildPersonDetail(p) as T;
        }

        case "delete_person": {
          ensureUnlocked();
          const personId = Number(args?.person_id);
          const idx = people.findIndex((x) => x.id === personId);
          if (idx < 0) throw new IpcClientError("not_found");
          if (
            accounts.some((a) => a.owner_ids.includes(personId)) ||
            educationProfilesStore.some((ep) => ep.person_id === personId) ||
            educationCoursesStore.some((ec) => ec.person_id === personId) ||
            educationFundingStore.some((ef) => ef.person_id === personId)
          ) {
            throw new IpcClientError("person_in_use");
          }
          people.splice(idx, 1);
          return undefined as T;
        }

        case "list_signup_bonuses": {
          ensureUnlocked();
          const accountId = args?.account_id as number | null | undefined;
          const status = args?.status as string | null | undefined;
          return signupBonusesStore
            .filter(
              (b) =>
                (accountId == null || b.account_id === accountId) &&
                (status == null || b.status === status),
            )
            .map((b) => hydrateSignupBonus(b)) as T;
        }

        case "get_signup_bonus": {
          ensureUnlocked();
          const bonusId = Number(args?.bonus_id);
          const b = signupBonusesStore.find((x) => x.id === bonusId);
          if (!b) throw new IpcClientError("not_found");
          return hydrateSignupBonus(b) as T;
        }

        case "create_signup_bonus": {
          ensureUnlocked();
          const input = args?.input as NewSignupBonusInput;
          const acct = accounts.find((a) => a.id === input.account_id);
          if (!acct || !input.title?.trim() || !input.started_on?.trim()) {
            throw new IpcClientError("invalid_constraint");
          }
          const bonusId = nextSignupBonusId++;
          const reqs: StoredSignupBonusRequirement[] = (input.requirements ?? []).map((r, idx) => ({
            id: nextSignupBonusReqId++,
            bonus_id: bonusId,
            sort_order: r.sort_order ?? idx,
            kind: r.kind,
            label: r.label?.trim() || null,
            target_amount_minor: toMinorOpt(r.target_amount_minor),
            current_amount_minor: toMinorOpt(r.current_amount_minor) ?? "0",
            currency_code: r.currency_code?.trim() || null,
            target_count: r.target_count ?? null,
            current_count: r.current_count ?? 0,
            unit_label: r.unit_label?.trim() || null,
            window_days: r.window_days ?? null,
            deadline_on: r.deadline_on?.trim() || null,
            completed: Boolean(r.completed),
            notes: r.notes?.trim() || null,
          }));
          const created: StoredSignupBonus = {
            id: bonusId,
            account_id: input.account_id,
            title: input.title.trim(),
            status: input.status || "active",
            started_on: input.started_on.trim(),
            window_days: input.window_days ?? null,
            deadline_on: input.deadline_on?.trim() || null,
            reward_kind: input.reward_kind,
            reward_cash_minor: toMinorOpt(input.reward_cash_minor),
            reward_currency: input.reward_currency?.trim() || null,
            reward_points: toMinorOpt(input.reward_points),
            reward_unit: input.reward_unit?.trim() || null,
            reward_text: input.reward_text?.trim() || null,
            received_on: input.received_on?.trim() || null,
            notes: input.notes?.trim() || null,
            version: 1,
            requirements: reqs,
          };
          if (
            created.status === "active" &&
            created.requirements.length > 0 &&
            created.requirements.every(isSubReqSatisfied)
          ) {
            created.status = "met";
          }
          signupBonusesStore.push(created);
          return hydrateSignupBonus(created) as T;
        }

        case "update_signup_bonus": {
          ensureUnlocked();
          const bonusId = Number(args?.bonus_id);
          const patch = (args?.patch ?? {}) as UpdateSignupBonusPatch;
          const b = signupBonusesStore.find((x) => x.id === bonusId);
          if (!b) throw new IpcClientError("not_found");
          if (patch.expected_version != null && b.version !== patch.expected_version) {
            throw new IpcClientError("conflict");
          }
          if (patch.account_id !== undefined) b.account_id = patch.account_id;
          if (patch.title !== undefined) b.title = patch.title.trim();
          if (patch.status !== undefined) b.status = patch.status;
          if (patch.started_on !== undefined) b.started_on = patch.started_on;
          if ("window_days" in patch) b.window_days = patch.window_days ?? null;
          if ("deadline_on" in patch) b.deadline_on = patch.deadline_on ?? null;
          if (patch.reward_kind !== undefined) b.reward_kind = patch.reward_kind;
          if ("reward_cash_minor" in patch) {
            b.reward_cash_minor = toMinorOpt(patch.reward_cash_minor);
          }
          if ("reward_currency" in patch) b.reward_currency = patch.reward_currency ?? null;
          if ("reward_points" in patch) b.reward_points = toMinorOpt(patch.reward_points);
          if ("reward_unit" in patch) b.reward_unit = patch.reward_unit ?? null;
          if ("reward_text" in patch) b.reward_text = patch.reward_text ?? null;
          if ("received_on" in patch) b.received_on = patch.received_on ?? null;
          if ("notes" in patch) b.notes = patch.notes ?? null;
          b.version += 1;
          return hydrateSignupBonus(b) as T;
        }

        case "delete_signup_bonus": {
          ensureUnlocked();
          const bonusId = Number(args?.bonus_id);
          const idx = signupBonusesStore.findIndex((x) => x.id === bonusId);
          if (idx < 0) throw new IpcClientError("not_found");
          signupBonusesStore.splice(idx, 1);
          return undefined as T;
        }

        case "upsert_signup_bonus_requirement": {
          ensureUnlocked();
          const bonusId = Number(args?.bonus_id);
          const input = args?.input as UpsertSignupBonusRequirementInput;
          const b = signupBonusesStore.find((x) => x.id === bonusId);
          if (!b) throw new IpcClientError("not_found");
          if (input.id != null) {
            const existing = b.requirements.find((r) => r.id === input.id);
            if (!existing) throw new IpcClientError("not_found");
            existing.kind = input.kind;
            if (input.sort_order != null) existing.sort_order = input.sort_order;
            existing.label = input.label?.trim() || null;
            existing.target_amount_minor = toMinorOpt(input.target_amount_minor);
            if (input.current_amount_minor !== undefined) {
              existing.current_amount_minor = toMinorOpt(input.current_amount_minor) ?? "0";
            }
            existing.currency_code = input.currency_code?.trim() || null;
            existing.target_count = input.target_count ?? null;
            if (input.current_count !== undefined && input.current_count !== null) {
              existing.current_count = input.current_count;
            }
            existing.unit_label = input.unit_label?.trim() || null;
            existing.window_days = input.window_days ?? null;
            existing.deadline_on = input.deadline_on?.trim() || null;
            if (input.completed !== undefined && input.completed !== null) {
              existing.completed = input.completed;
            } else {
              // Mirror caishen-core build_requirement_map_in_txn: when `completed` is omitted,
              // recompute strictly from numeric targets (false for target-less custom requirements).
              const hasAmt = existing.target_amount_minor != null;
              const hasCnt = existing.target_count != null;
              const amtMet =
                !hasAmt || BigInt(existing.current_amount_minor) >= BigInt(existing.target_amount_minor!);
              const cntMet = !hasCnt || existing.current_count >= existing.target_count!;
              existing.completed = (hasAmt || hasCnt) && amtMet && cntMet;
            }
            existing.notes = input.notes?.trim() || null;
          } else {
            b.requirements.push({
              id: nextSignupBonusReqId++,
              bonus_id: bonusId,
              sort_order: input.sort_order ?? b.requirements.length,
              kind: input.kind,
              label: input.label?.trim() || null,
              target_amount_minor: toMinorOpt(input.target_amount_minor),
              current_amount_minor: toMinorOpt(input.current_amount_minor) ?? "0",
              currency_code: input.currency_code?.trim() || null,
              target_count: input.target_count ?? null,
              current_count: input.current_count ?? 0,
              unit_label: input.unit_label?.trim() || null,
              window_days: input.window_days ?? null,
              deadline_on: input.deadline_on?.trim() || null,
              completed: Boolean(input.completed),
              notes: input.notes?.trim() || null,
            });
          }
          if (
            b.status === "active" &&
            b.requirements.length > 0 &&
            b.requirements.every(isSubReqSatisfied)
          ) {
            b.status = "met";
          }
          b.version += 1;
          return hydrateSignupBonus(b) as T;
        }

        case "update_signup_bonus_requirement_progress": {
          ensureUnlocked();
          const reqId = Number(args?.requirement_id);
          const bonus = signupBonusesStore.find((b) => b.requirements.some((r) => r.id === reqId));
          if (!bonus) throw new IpcClientError("not_found");
          const req = bonus.requirements.find((r) => r.id === reqId)!;
          if (args?.current_amount_minor !== undefined && args?.current_amount_minor !== null) {
            req.current_amount_minor = String(args.current_amount_minor);
          }
          if (args?.current_count !== undefined && args?.current_count !== null) {
            req.current_count = Number(args.current_count);
          }
          if (args?.completed === false) {
            req.completed = false;
          } else if (args?.completed === true) {
            req.completed = true;
          } else {
            // Auto-evaluate completion against targets
            const hasTarget = req.target_amount_minor !== null || req.target_count !== null;
            if (hasTarget) {
              const amtOk =
                req.target_amount_minor === null ||
                BigInt(req.current_amount_minor) >= BigInt(req.target_amount_minor);
              const cntOk = req.target_count === null || req.current_count >= req.target_count;
              req.completed = amtOk && cntOk;
            }
          }
          if (
            bonus.status === "active" &&
            bonus.requirements.length > 0 &&
            bonus.requirements.every(isSubReqSatisfied)
          ) {
            bonus.status = "met";
          }
          bonus.version += 1;
          return hydrateSignupBonus(bonus) as T;
        }

        case "delete_signup_bonus_requirement": {
          ensureUnlocked();
          const reqId = Number(args?.requirement_id);
          const bonus = signupBonusesStore.find((b) => b.requirements.some((r) => r.id === reqId));
          if (!bonus) throw new IpcClientError("not_found");
          bonus.requirements = bonus.requirements.filter((r) => r.id !== reqId);
          bonus.version += 1;
          return hydrateSignupBonus(bonus) as T;
        }

        case "get_education_overview": {
          ensureUnlocked();
          const personId = args?.person_id as number | null | undefined;
          const profs = educationProfilesStore.filter(
            (p) => personId == null || p.person_id === personId,
          );
          const crses = educationCoursesStore.filter(
            (c) => personId == null || c.person_id === personId,
          );
          const fnds = educationFundingStore.filter(
            (f) => personId == null || f.person_id === personId,
          );
          const personIds = new Set<number>();
          for (const p of profs) personIds.add(p.person_id);
          for (const c of crses) personIds.add(c.person_id);
          for (const f of fnds) personIds.add(f.person_id);

          const perPerson: EducationPersonSummaryDto[] = [...personIds]
            .sort((a, b) => a - b)
            .map((pid) => {
              const pProfs = profs.filter((x) => x.person_id === pid);
              const pCrses = crses.filter((x) => x.person_id === pid);
              const pFnds = fnds.filter((x) => x.person_id === pid);
              return {
                person_id: pid,
                person_name: people.find((x) => x.id === pid)?.preferred_name ?? `person-${pid}`,
                profile_count: pProfs.length,
                courses_completed: pCrses.filter((x) => x.status === "completed").length,
                courses_in_progress: pCrses.filter((x) => x.status === "in_progress").length,
                courses_planned: pCrses.filter((x) => x.status === "planned").length,
                courses_dropped: pCrses.filter((x) => x.status === "dropped").length,
                completed_credits_bps: pCrses
                  .filter((x) => x.status === "completed")
                  .reduce((sum, x) => sum + (x.credits_bps ?? 0), 0),
                funding_by_currency: rollupEducationFunding(pFnds),
              };
            });

          return {
            person_id: personId ?? null,
            profiles: profs.map(hydrateEducationProfile),
            courses: crses.map(hydrateEducationCourse),
            funding: fnds.map(hydrateEducationFunding),
            per_person: perPerson,
            total_courses_completed: crses.filter((x) => x.status === "completed").length,
            total_courses_in_progress: crses.filter((x) => x.status === "in_progress").length,
            total_courses_planned: crses.filter((x) => x.status === "planned").length,
            total_courses_dropped: crses.filter((x) => x.status === "dropped").length,
            total_completed_credits_bps: crses
              .filter((x) => x.status === "completed")
              .reduce((sum, x) => sum + (x.credits_bps ?? 0), 0),
            total_funding_by_currency: rollupEducationFunding(fnds),
          } satisfies EducationOverviewDto as T;
        }

        case "list_education_profiles": {
          ensureUnlocked();
          const personId = args?.person_id as number | null | undefined;
          return educationProfilesStore
            .filter((p) => personId == null || p.person_id === personId)
            .map(hydrateEducationProfile) as T;
        }

        case "create_education_profile": {
          ensureUnlocked();
          const input = args?.input as NewEducationProfileInput;
          if (!input.school_name?.trim()) throw new IpcClientError("invalid_constraint");
          const nextId = educationProfilesStore.reduce((m, p) => Math.max(m, p.id), 0) + 1;
          if (input.portal_password && input.portal_password.length > 0) {
            secrets[`education_profile:${nextId}:portal_password`] = input.portal_password;
          }
          const created: StoredEducationProfile = {
            id: nextId,
            person_id: input.person_id,
            school_name: input.school_name.trim(),
            student_id: input.student_id?.trim() || null,
            current_grade: input.current_grade?.trim() || null,
            portal_url: input.portal_url?.trim() || null,
            portal_username: input.portal_username?.trim() || null,
            grade_schedule_notes: input.grade_schedule_notes?.trim() || null,
            notes: input.notes?.trim() || null,
            version: 1,
          };
          educationProfilesStore.push(created);
          return hydrateEducationProfile(created) as T;
        }

        case "update_education_profile": {
          ensureUnlocked();
          const profileId = Number(args?.profile_id);
          const patch = (args?.patch ?? {}) as UpdateEducationProfilePatch;
          const existing = educationProfilesStore.find((p) => p.id === profileId);
          if (!existing) throw new IpcClientError("not_found");
          if (patch.expected_version != null && existing.version !== patch.expected_version) {
            throw new IpcClientError("conflict");
          }
          if (patch.person_id !== undefined) existing.person_id = patch.person_id;
          if (patch.school_name !== undefined) existing.school_name = patch.school_name.trim();
          if ("student_id" in patch) existing.student_id = patch.student_id?.trim() || null;
          if ("current_grade" in patch) existing.current_grade = patch.current_grade?.trim() || null;
          if ("portal_url" in patch) existing.portal_url = patch.portal_url?.trim() || null;
          if ("portal_username" in patch) {
            existing.portal_username = patch.portal_username?.trim() || null;
          }
          if ("portal_password" in patch && patch.portal_password !== undefined) {
            const key = `education_profile:${profileId}:portal_password`;
            if (patch.portal_password && patch.portal_password.length > 0) {
              secrets[key] = patch.portal_password;
            } else {
              delete secrets[key];
            }
          }
          if ("grade_schedule_notes" in patch) {
            existing.grade_schedule_notes = patch.grade_schedule_notes?.trim() || null;
          }
          if ("notes" in patch) existing.notes = patch.notes?.trim() || null;
          existing.version += 1;
          return hydrateEducationProfile(existing) as T;
        }

        case "delete_education_profile": {
          ensureUnlocked();
          const profileId = Number(args?.profile_id);
          const idx = educationProfilesStore.findIndex((p) => p.id === profileId);
          if (idx < 0) throw new IpcClientError("not_found");
          educationProfilesStore.splice(idx, 1);
          delete secrets[`education_profile:${profileId}:portal_password`];
          for (const c of educationCoursesStore) {
            if (c.profile_id === profileId) c.profile_id = null;
          }
          return undefined as T;
        }

        case "list_education_courses": {
          ensureUnlocked();
          const personId = args?.person_id as number | null | undefined;
          const profileId = args?.profile_id as number | null | undefined;
          const status = args?.status as string | null | undefined;
          return educationCoursesStore
            .filter(
              (c) =>
                (personId == null || c.person_id === personId) &&
                (profileId == null || c.profile_id === profileId) &&
                (status == null || c.status === status),
            )
            .map(hydrateEducationCourse) as T;
        }

        case "create_education_course": {
          ensureUnlocked();
          const input = args?.input as NewEducationCourseInput;
          if (!input.course_name?.trim()) throw new IpcClientError("invalid_constraint");
          const nextId = educationCoursesStore.reduce((m, c) => Math.max(m, c.id), 0) + 1;
          const created: StoredEducationCourse = {
            id: nextId,
            person_id: input.person_id,
            profile_id: input.profile_id ?? null,
            grade_or_term: input.grade_or_term?.trim() || null,
            subject: input.subject?.trim() || null,
            course_name: input.course_name.trim(),
            status: input.status || "planned",
            estimated_completion_on: input.estimated_completion_on?.trim() || null,
            completed_on: input.completed_on?.trim() || null,
            credits_bps: input.credits_bps ?? null,
            grade_mark: input.grade_mark?.trim() || null,
            notes: input.notes?.trim() || null,
            version: 1,
          };
          educationCoursesStore.push(created);
          return hydrateEducationCourse(created) as T;
        }

        case "update_education_course": {
          ensureUnlocked();
          const courseId = Number(args?.course_id);
          const patch = (args?.patch ?? {}) as UpdateEducationCoursePatch;
          const existing = educationCoursesStore.find((c) => c.id === courseId);
          if (!existing) throw new IpcClientError("not_found");
          if (patch.expected_version != null && existing.version !== patch.expected_version) {
            throw new IpcClientError("conflict");
          }
          if (patch.person_id !== undefined) existing.person_id = patch.person_id;
          if ("profile_id" in patch) existing.profile_id = patch.profile_id ?? null;
          if ("grade_or_term" in patch) existing.grade_or_term = patch.grade_or_term?.trim() || null;
          if ("subject" in patch) existing.subject = patch.subject?.trim() || null;
          if (patch.course_name !== undefined) existing.course_name = patch.course_name.trim();
          if (patch.status !== undefined) existing.status = patch.status;
          if ("estimated_completion_on" in patch) {
            existing.estimated_completion_on = patch.estimated_completion_on?.trim() || null;
          }
          if ("completed_on" in patch) existing.completed_on = patch.completed_on?.trim() || null;
          if ("credits_bps" in patch) existing.credits_bps = patch.credits_bps ?? null;
          if ("grade_mark" in patch) existing.grade_mark = patch.grade_mark?.trim() || null;
          if ("notes" in patch) existing.notes = patch.notes?.trim() || null;
          existing.version += 1;
          return hydrateEducationCourse(existing) as T;
        }

        case "delete_education_course": {
          ensureUnlocked();
          const courseId = Number(args?.course_id);
          const idx = educationCoursesStore.findIndex((c) => c.id === courseId);
          if (idx < 0) throw new IpcClientError("not_found");
          educationCoursesStore.splice(idx, 1);
          return undefined as T;
        }

        case "list_education_funding": {
          ensureUnlocked();
          const personId = args?.person_id as number | null | undefined;
          const kind = args?.kind as string | null | undefined;
          return educationFundingStore
            .filter(
              (f) =>
                (personId == null || f.person_id === personId) &&
                (kind == null || f.kind === kind),
            )
            .map(hydrateEducationFunding) as T;
        }

        case "create_education_funding": {
          ensureUnlocked();
          const input = args?.input as NewEducationFundingInput;
          if (!input.title?.trim() || !input.recorded_on?.trim()) {
            throw new IpcClientError("invalid_constraint");
          }
          const nextId = educationFundingStore.reduce((m, f) => Math.max(m, f.id), 0) + 1;
          const created: StoredEducationFunding = {
            id: nextId,
            person_id: input.person_id,
            recorded_on: input.recorded_on.trim(),
            academic_term: input.academic_term?.trim() || null,
            kind: input.kind,
            title: input.title.trim(),
            source_or_institution: input.source_or_institution?.trim() || null,
            from_account_id: input.from_account_id ?? null,
            amount_minor: String(input.amount_minor),
            currency_code: input.currency_code.trim().toUpperCase() || "USD",
            confirmation_number: input.confirmation_number?.trim() || null,
            notes: input.notes?.trim() || null,
            version: 1,
          };
          educationFundingStore.push(created);
          return hydrateEducationFunding(created) as T;
        }

        case "update_education_funding": {
          ensureUnlocked();
          const fundingId = Number(args?.funding_id);
          const patch = (args?.patch ?? {}) as UpdateEducationFundingPatch;
          const existing = educationFundingStore.find((f) => f.id === fundingId);
          if (!existing) throw new IpcClientError("not_found");
          if (patch.expected_version != null && existing.version !== patch.expected_version) {
            throw new IpcClientError("conflict");
          }
          if (patch.person_id !== undefined) existing.person_id = patch.person_id;
          if (patch.recorded_on !== undefined) existing.recorded_on = patch.recorded_on.trim();
          if ("academic_term" in patch) existing.academic_term = patch.academic_term?.trim() || null;
          if (patch.kind !== undefined) existing.kind = patch.kind;
          if (patch.title !== undefined) existing.title = patch.title.trim();
          if ("source_or_institution" in patch) {
            existing.source_or_institution = patch.source_or_institution?.trim() || null;
          }
          if ("from_account_id" in patch) existing.from_account_id = patch.from_account_id ?? null;
          if (patch.amount_minor !== undefined) existing.amount_minor = String(patch.amount_minor);
          if (patch.currency_code !== undefined) {
            existing.currency_code = patch.currency_code.trim().toUpperCase();
          }
          if ("confirmation_number" in patch) {
            existing.confirmation_number = patch.confirmation_number?.trim() || null;
          }
          if ("notes" in patch) existing.notes = patch.notes?.trim() || null;
          existing.version += 1;
          return hydrateEducationFunding(existing) as T;
        }

        case "delete_education_funding": {
          ensureUnlocked();
          const fundingId = Number(args?.funding_id);
          const idx = educationFundingStore.findIndex((f) => f.id === fundingId);
          if (idx < 0) throw new IpcClientError("not_found");
          educationFundingStore.splice(idx, 1);
          return undefined as T;
        }

        case "update_book_settings": {
          ensureUnlocked();
          const patch = (args?.patch ?? {}) as UpdateBookSettingsPatch;
          if (patch.reporting_currency) {
            bookReportingCurrency = patch.reporting_currency.trim().toUpperCase();
          }
          if (patch.time_zone) timeZone = patch.time_zone.trim();
          if (patch.fresh_days != null) freshDays = patch.fresh_days;
          if (patch.aging_days != null) agingDays = patch.aging_days;
          if (patch.idle_minutes != null) {
            if (!Number.isInteger(patch.idle_minutes) || patch.idle_minutes < 0 || patch.idle_minutes > 1440) {
              throw new IpcClientError("invalid_constraint");
            }
            idleMinutes = patch.idle_minutes;
          }
          if (patch.include_entities != null) defaultIncludeEntities = patch.include_entities;
          if (patch.sidebar_layout) sidebarLayouts.set(sidebarBookKey(), [...patch.sidebar_layout]);
          if (patch.person_order) personOrders.set(sidebarBookKey(), [...patch.person_order]);
          auditLogStore.unshift({
            id: auditLogStore.reduce((m, e) => Math.max(m, e.id), 0) + 1,
            recorded_at: `${today}T12:00:00Z`,
            actor_token_id: null,
            mcp_session_id: null,
            tool_name: "update_book_settings",
            entity_table: "book_settings",
            record_id: "1",
            action: "update",
            summary: `Updated currency=${bookReportingCurrency}, tz=${timeZone}, idle=${idleMinutes}m`,
          });
          return {
            reporting_currency: bookReportingCurrency,
            reporting_scale: defaultCurrencyScale(bookReportingCurrency),
            time_zone: timeZone,
            fresh_days: freshDays,
            aging_days: agingDays,
            idle_minutes: idleMinutes,
            include_entities: defaultIncludeEntities,
            sidebar_layout: sidebarLayouts.get(sidebarBookKey()),
          } satisfies BookSettingsSummaryDto as T;
        }

        case "list_balance_observations": {
          ensureUnlocked();
          const accountId = Number(args?.account_id);
          const rawLimit = args?.limit;
          const limit =
            rawLimit === null || rawLimit === undefined ? null : Math.max(0, Number(rawLimit));
          const sorted = balanceObservationsStore
            .filter((o) => o.account_id === accountId)
            .sort(
              (a, b) =>
                b.as_of.localeCompare(a.as_of) ||
                b.recorded_at - a.recorded_at ||
                b.id - a.id,
            );
          const sliced = limit === null ? sorted : sorted.slice(0, limit);
          return sliced.map((o) => ({ ...o })) as T;
        }

        case "list_audit_log": {
          ensureUnlocked();
          const filter = (args?.filter ?? null) as AuditLogFilterDto | null;
          return auditLogStore
            .filter(
              (entry) =>
                (!filter?.entity_table || entry.entity_table === filter.entity_table) &&
                (!filter?.action || entry.action === filter.action) &&
                (!filter?.actor_token_id || entry.actor_token_id === filter.actor_token_id),
            )
            .slice(0, filter?.limit ?? 50)
            .map((e) => ({ ...e })) as T;
        }

        case "book_health_check": {
          ensureUnlocked();
          return {
            healthy: true,
            schema_version: 20,
            expected_schema_version: 20,
            applied_migrations: Array.from({ length: 18 }, (_, i) => i + 1),
            internal_tables_ok: true,
            check_issues: [],
            dropped_corrupt_runs: [],
            table_row_counts: [
              ["person", people.length],
              ["account", accounts.length],
              ["signup_bonus", signupBonusesStore.length],
              ["education_profile", educationProfilesStore.length],
              ["education_course", educationCoursesStore.length],
              ["education_funding", educationFundingStore.length],
            ],
            total_rows:
              people.length +
              accounts.length +
              signupBonusesStore.length +
              educationProfilesStore.length +
              educationCoursesStore.length +
              educationFundingStore.length,
          } satisfies BookHealthReportDto as T;
        }

        default:
          throw new IpcClientError("internal", { command });
      }
    },
  };

  const client: CaiShenClient = createClient(transport);

  return {
    client,
    calls,
    getSettings: () => settings,
    setAutoClearSupported: (val: boolean) => {
      autoClearSupported = val;
    },
    setForceNextConflict: (val: boolean) => {
      forceNextConflict = val;
    },
    setDisconnected: (val: boolean) => {
      disconnected = val;
    },
    setSchemaMismatch: (val: SchemaMismatchDto | null) => {
      schemaMismatch = val;
    },
    setPickDirectoryResult: (val: MockBackendOptions["pickDirectoryResult"]) => {
      pickDirectoryResult = val;
    },
    mutateAccountExternal: (
      accountId: number,
      patch: Partial<
        Pick<
          AccountRowDto,
          | "balance_minor"
          | "converted_balance_minor"
          | "version"
          | "staleness"
          | "currency"
          | "currency_scale"
          | "closed_on"
        >
      >,
    ) => {
      const idx = accounts.findIndex((a) => a.id === accountId);
      if (idx >= 0) {
        accounts[idx] = { ...accounts[idx]!, ...patch };
      }
    },
    transport,
  };
}
